import asyncio
import json
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from starlette.applications import Starlette

from jw import paths
from jw.bot.service import bot_actor, bot_thread_id
from jw.codex_runtime import cron_scheduler, mcp_bridge, service
from jw.http_api.cron_api import CRON_ROUTES, push_workbench_notification
from jw.tasks.service import TaskService
from jw.workspaces import ensure_thread_workspace, read_binding


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
def runtime(tmp_path, monkeypatch):
    base = tmp_path / "workspace"
    base.mkdir()
    monkeypatch.setattr(paths, "WORKSPACE_ROOT", base)
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(tmp_path / "bindings"))
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("JW_CRON_STORE", str(tmp_path / "cron.json"))
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path / "state"))
    instance = service.CodexRuntimeService()
    monkeypatch.setattr(service, "_service", instance)
    monkeypatch.setattr(instance, "_schedule_workspace_git_checkpoint", lambda *_: None)
    return instance


def bind(runtime, thread="research", project="sun"):
    binding = ensure_thread_workspace(thread, paths.WORKSPACE_ROOT, project_id=project)
    runtime._threads[thread] = {
        "codexThreadId": f"native-{thread}",
        "cwd": str(binding.workspace),
        "title": "日面观测",
    }
    return binding


async def messages(limit=50):
    app = Starlette(routes=CRON_ROUTES)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.get("/api/cron/messages", params={"limit": limit})
        response.raise_for_status()
        return response.json()["messages"]


async def notify(runtime, method, thread="research", **payload):
    await runtime._handle_notification(
        method, {"threadId": f"native-{thread}", **payload}
    )


@pytest.mark.anyio
async def test_background_approval_then_turn_completion_survives_restart(
    runtime, monkeypatch
):
    bind(runtime)
    await notify(runtime, "turn/started", turn={"id": "one"})
    for kind in ("mcpToolCall", "agentMessage"):
        await notify(
            runtime,
            "item/completed",
            turnId="one",
            item={"id": kind, "type": kind, "text": "对齐了时间戳"},
        )
    assert await messages() == []
    waiting = asyncio.create_task(
        runtime._handle_server_request(
            1,
            "item/tool/requestUserInput",
            {
                "threadId": "native-research",
                "turnId": "one",
                "itemId": "q1",
                "questions": [{"question": "请确认观测时区。"}],
            },
        )
    )
    await asyncio.sleep(0)
    (blocked,) = await messages()
    assert blocked["status"] == "blocked" and blocked["feedback"] == "请确认观测时区。"
    assert runtime.list_threads()[0]["needsUserInput"]
    await runtime.decide_approval(next(iter(runtime._pending_approvals)), "accept")
    await waiting
    for _ in range(2):
        await notify(
            runtime, "turn/completed", turn={"id": "one", "status": "completed"}
        )
    result = await messages()
    assert [m["status"] for m in result] == ["completed", "resolved"]
    assert (
        result[0]["threadId"] == "research" and result[0]["feedback"] == "对齐了时间戳"
    )
    assert (await messages(1)) == result[:1]
    monkeypatch.setattr(service, "_service", service.CodexRuntimeService())
    assert await messages() == result


@pytest.mark.anyio
async def test_goal_transition_dedup_and_resume(runtime):
    bind(runtime)

    async def goal(state):
        await notify(
            runtime,
            "thread/goal/updated",
            goal={"objective": "检验基线", "status": state},
        )

    await notify(runtime, "turn/started", turn={"id": "t1"})
    await goal("active")
    await goal("blocked")
    await goal("blocked")
    await notify(runtime, "turn/completed", turn={"id": "t1", "status": "completed"})
    (blocked,) = await messages()
    assert blocked["status"] == "blocked" and blocked["jobName"] == "检验基线"
    await goal("active")
    await notify(runtime, "turn/started", turn={"id": "t2"})
    await goal("complete")
    await goal("complete")
    await notify(runtime, "turn/completed", turn={"id": "t2", "status": "completed"})
    assert [m["status"] for m in await messages()] == ["completed", "resolved"]


@pytest.mark.anyio
async def test_messages_respect_bindings_cron_and_bot(runtime, tmp_path):
    for thread in ("foreign", "cronjob-abc", bot_thread_id(paths.WORKSPACE_ROOT)):
        bind(runtime, thread)
        if thread == "foreign":
            runtime._threads[thread]["cwd"] = str(tmp_path / "other")
        await notify(
            runtime,
            "turn/completed",
            thread,
            turn={"id": "turn", "status": "completed"},
        )
    assert await messages() == []
    push_workbench_notification(title="知识入库", feedback="完成")
    job = cron_scheduler.create_job(name="日报", prompt="整理", schedule="0 7 * * *")
    cron_scheduler._append_run(
        {
            "jobId": job["jobId"],
            "runId": "daily",
            "threadId": "cronjob-abc",
            "startedAt": "2025-01-01T00:00:00Z",
            "completedAt": "2025-01-01T00:01:00Z",
            "status": "error",
            "feedback": "超过时间限制。",
            "trigger": "scheduled",
        }
    )
    assert [m["trigger"] for m in await messages()] == ["upload", "scheduled"]
    bind(runtime)
    runtime._active_turns["research"] = "lost"
    runtime._handle_connection_closed()
    assert (await messages())[0]["status"] == "failed"


@pytest.mark.anyio
async def test_bot_dispatch_agent_blocker_and_result_share_one_source(runtime):
    from mcp.shared.memory import create_connected_server_and_client_session

    binding = bind(runtime)
    tasks = TaskService(paths.WORKSPACE_ROOT)
    actor = bot_actor(tasks.base)
    task = tasks.create({"title": "标记观测缺口"}, str(uuid4()), actor=actor)["task"]
    prepared = {
        "thread_id": "research",
        "runtime": "codex",
        "workspace_path": binding.workspace_path,
        "workspace": str(binding.workspace),
        "project_id": binding.project_id,
        "new_thread": False,
        "title": task["title"],
    }
    result = tasks.mutate(
        task["id"],
        "dispatch",
        {
            "expected_revision": task["revision"],
            "target": {"kind": "existing", "thread_id": "research"},
        },
        str(uuid4()),
        prepared=prepared,
        actor=actor,
    )
    dispatch_id = result["dispatch"]["id"]
    runtime._threads["research"]["researchScope"] = {"dispatch_id": dispatch_id}
    runtime._save_state()
    tasks.dispatch_update(dispatch_id, "running", run_id="turn-1")
    args = {
        "workspace": str(Path(binding.workspace)),
        "task_id": task["id"],
        "dispatch_id": dispatch_id,
    }
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:

        async def call(tool, payload, thread="research"):
            response = await client.call_tool(
                tool, {**args, **payload}, meta={"threadId": f"native-{thread}"}
            )
            return json.loads(response.content[0].text)

        progress = {"mutation_id": str(uuid4()), "body": "已扫描时间轴"}
        await call("jw_task_comment", progress)
        blocker = {
            "mutation_id": str(uuid4()),
            "blocked": True,
            "body": "请补充 8 月观测表。",
        }
        assert "error" in await call("jw_task_comment", blocker, "other")
        assert await messages() == []
        for _ in range(2):
            await call("jw_task_comment", blocker)
        await notify(
            runtime, "turn/completed", turn={"id": "turn-1", "status": "completed"}
        )
        tasks.dispatch_update(dispatch_id, "finished")
        (blocked,) = await messages()
        assert blocked["status"] == "blocked" and blocked["feedback"] == blocker["body"]
        complete = {"mutation_id": str(uuid4()), "conclusion": "已标记 3 处缺口。"}
        for _ in range(2):
            await call("jw_task_complete", complete)
        await notify(
            runtime, "turn/completed", turn={"id": "turn-2", "status": "completed"}
        )
    result = await messages()
    assert [m["status"] for m in result] == ["completed", "resolved"]
    assert all(m["taskId"] == task["id"] for m in result)
    assert result[0]["feedback"] == complete["conclusion"]


@pytest.mark.anyio
async def test_dispatch_retry_clears_blocker_without_turn_claiming_completion(runtime):
    binding = bind(runtime)
    tasks = TaskService(paths.WORKSPACE_ROOT)
    task = tasks.create({"title": "计算误差"}, str(uuid4()))["task"]
    result = tasks.mutate(
        task["id"],
        "dispatch",
        {
            "expected_revision": task["revision"],
            "target": {"kind": "existing", "thread_id": "research"},
        },
        str(uuid4()),
        prepared={
            "thread_id": "research",
            "runtime": "codex",
            "workspace_path": binding.workspace_path,
            "workspace": binding.workspace,
            "project_id": binding.project_id,
            "new_thread": False,
            "title": task["title"],
        },
    )
    dispatch_id = result["dispatch"]["id"]
    tasks.dispatch_update(dispatch_id, "running", run_id="first")
    assert tasks.dispatch_update(dispatch_id, "interrupted")
    assert not tasks.dispatch_update(dispatch_id, "interrupted")
    (blocked,) = await messages()
    assert blocked["status"] == "blocked" and "重新派发" in blocked["feedback"]
    tasks.dispatch_update(dispatch_id, "running", run_id="retry")
    tasks.dispatch_update(dispatch_id, "finished")
    assert await messages() == [{**blocked, "status": "resolved"}]
    current = tasks.get(task["id"])["task"]
    tasks.mutate(
        task["id"],
        "complete",
        {"expected_revision": current["revision"], "conclusion": "已核对"},
        str(uuid4()),
    )
    assert [row["status"] for row in await messages()] == ["completed", "resolved"]


@pytest.mark.anyio
async def test_same_tick_runs_report_once_with_scoped_files_and_current_feedback(
    runtime, monkeypatch
):
    monkeypatch.setattr("jw.config.get_effective_config", lambda: SimpleNamespace())
    monkeypatch.setattr(cron_scheduler, "_WATCH_POLL_SECONDS", 0)
    now = datetime(2026, 12, 21, 0, 59, tzinfo=UTC)
    monkeypatch.setattr(cron_scheduler, "_utcnow", lambda: now)
    for name in ("观测日报", "磁场整理"):
        cron_scheduler.create_job(
            name=name, prompt=name, schedule="0 9 * * *", timezone="Asia/Shanghai"
        )

    async def start(thread, prompt, cwd, *args, **kwargs):
        assert cwd == read_binding(thread, paths.WORKSPACE_ROOT).workspace
        runtime._threads[thread] = {"codexThreadId": f"native-{thread}", "cwd": cwd}
        await notify(
            runtime,
            "item/completed",
            thread,
            turnId="old",
            item={"type": "agentMessage", "id": "old", "text": "上次结果"},
        )
        if prompt == "观测日报":
            dest = Path(cwd, "deliverables", "report.md")
            dest.parent.mkdir(exist_ok=True)
            dest.write_text("# 今日观测", encoding="utf-8")
            await notify(
                runtime,
                "item/completed",
                thread,
                turnId="new",
                item={"type": "agentMessage", "id": "new", "text": "已归档日报"},
            )
        await notify(
            runtime,
            "turn/completed",
            thread,
            turn={
                "id": "new",
                "status": "completed" if prompt == "观测日报" else "failed",
            },
        )
        return {"turnId": "new"}

    monkeypatch.setattr(runtime, "start_turn", start)
    now = now.replace(hour=1, minute=0)
    await cron_scheduler._tick()
    await asyncio.gather(*cron_scheduler._inflight)
    await cron_scheduler._tick()
    rows = await messages()
    assert len(rows) == 2
    daily = next(row for row in rows if row["jobName"] == "观测日报")
    assert daily["feedback"] == "已归档日报"
    assert daily["deliverables"][0]["name"] == "deliverables/report.md"
    failure = next(row for row in rows if row["jobName"] == "磁场整理")
    assert failure["status"] == "failed" and failure["feedback"] == "运行失败。"
    assert not failure["deliverables"]
