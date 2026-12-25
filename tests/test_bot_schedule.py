"""Bot scheduling through the real host authorization and in-memory MCP transport."""

import asyncio
import json
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from jw.bot.research import swarm_command
from jw.bot.service import WAKE_MARKER, bot_thread_id, ensure_bot_binding
from jw.bot.tools import run_bot_tool
from jw.codex_runtime import cron_scheduler as cron, reminders
from jw.codex_runtime.research_control import tool_denial, turn_scope


@pytest.fixture
def env(tmp_path, monkeypatch):
    base = tmp_path / "workspace"
    base.mkdir()
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(base))
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(tmp_path / "bindings"))
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path / "runtime"))
    monkeypatch.setenv("JW_CRON_STORE", str(tmp_path / "db" / "cron.json"))
    monkeypatch.delenv("JW_CRON_SCHEDULER", raising=False)
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setattr("jw.paths.WORKSPACE_ROOT", base)
    monkeypatch.setattr("jw.codex_runtime.mcp_bridge.WORKSPACE_ROOT", base)
    config = SimpleNamespace(
        enable_scheduler=True,
        scheduler_default_timezone="Asia/Shanghai",
        reasoning_effort="high",
        provider="openai",
        model="mock-bot",
    )
    monkeypatch.setattr("jw.config.get_effective_config", lambda: config)
    monkeypatch.setattr(
        cron, "execute_run", AsyncMock(side_effect=AssertionError("unexpected run"))
    )
    env = SimpleNamespace(
        base=base,
        bot=bot_thread_id(base),
        cwd=Path(ensure_bot_binding(base).workspace),
        config=config,
        now=datetime.fromisoformat("2026-12-22T04:00:00Z"),
    )
    monkeypatch.setattr(cron, "_utcnow", lambda: env.now)
    return env


def _turn(env, text, *, user_input=True):
    scope = turn_scope(
        env.cwd,
        env.bot,
        text,
        {},
        user_input=user_input,
        command=swarm_command(text) if user_input else None,
    )
    return {
        "scope": scope,
        "question": text,
        "thread_id": env.bot,
        "uploads": [],
        "model_provider": env.config.provider,
        "model": env.config.model,
    }


def _ask(env, text):
    return run_bot_tool(
        "schedule", {}, thread_id=env.bot, base=env.base, turn=_turn(env, text)
    )


async def test_bot_user_turn_to_mcp_and_inbox(env, monkeypatch):
    import httpx
    from mcp.shared.memory import create_connected_server_and_client_session
    from starlette.applications import Starlette

    from jw.codex_runtime import hook, mcp_bridge
    from jw.codex_runtime.service import CodexRuntimeService
    from jw.http_api.cron_api import CRON_ROUTES

    runtime = CodexRuntimeService()
    monkeypatch.setattr("jw.codex_runtime.service._service", runtime)
    runtime._messages["prior"] = [{"type": "ai", "content": "x" * 530_000}]
    runtime._save_state()
    monkeypatch.setattr(
        "jw.codex_runtime.service.ensure_workspace_git", lambda *_: None
    )
    text = "明天下午三点提醒我检查观测数据"
    native = "native-bot"

    class FakeClient:
        async def request(self, method, params, timeout):
            if method == "thread/start":
                assert "jw_bot_schedule" in params["developerInstructions"]
                return {"thread": {"id": native}, "modelProvider": "openai"}
            assert method == "turn/start"
            assert params["sandboxPolicy"] == {
                "type": "readOnly",
                "networkAccess": False,
            }
            return {"turn": {"id": "mock-turn"}}

    monkeypatch.setattr(runtime, "_ensure_client", AsyncMock(return_value=FakeClient()))
    await runtime.start_turn(
        env.bot, text, str(env.cwd), "mock-bot", "openai", user_input=True
    )
    payload = {"session_id": native, "cwd": str(env.cwd)}
    context = hook._handle(
        dict(payload, hook_event_name="UserPromptSubmit", prompt=text)
    )
    assert "jw_bot_schedule" in context["hookSpecificOutput"]["additionalContext"]
    for name in (
        "jw_bot_task_dispatch",
        "jw_bot_swarm_launch",
        "Bash",
        "jw_bot_schedule",
    ):
        pre = hook._handle(
            dict(
                payload,
                hook_event_name="PreToolUse",
                tool_name="mcp__jw__" + name,
                tool_input={},
            )
        )
        assert (
            pre.get("hookSpecificOutput", {}).get("permissionDecision") == "deny"
        ) == (name != "jw_bot_schedule")
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as mcp:

        async def call(tool="jw_bot_schedule", thread=native, **params):
            reply = await mcp.call_tool(tool, params, meta={"threadId": thread})
            return json.loads(reply.content[0].text)

        assert "error" in await call(thread="worker")
        assert "error" in await call(
            "jw_bot_task_create", title="fake", mutation_id=str(uuid.uuid4())
        )
        result = await call()
        assert result["nextRunAt"] == "2026-12-23T07:00:00Z"
        assert result["nextLocal"] == "2026-12-23T15:00:00+08:00"
        assert result["kind"] == "reminder"
        assert await call() == result
        runtime._active_turns.clear()
        runtime._save_state()
        if runtime._save_task:
            await runtime._save_task
        assert "error" in await call()
    assert _ask(env, "查看我的提醒")["items"][0]["id"] == result["id"]
    assert not cron.list_jobs()
    with pytest.raises(KeyError):
        await cron.run_job_now(result["id"])
    await cron._tick()
    assert not reminders.list_reminder_messages(20)
    env.now = datetime.fromisoformat("2026-12-23T07:00:00.120Z")
    await asyncio.gather(cron._tick(), cron._tick())
    (message,) = reminders.list_reminder_messages(20)
    assert message == {
        "jobId": result["id"],
        "jobName": "自定义提醒",
        "jobArchived": False,
        "runId": message["runId"],
        "trigger": "reminder",
        "status": "completed",
        "startedAt": "2026-12-23T07:00:00.120000Z",
        "completedAt": "2026-12-23T07:00:00.120000Z",
        "feedback": "检查观测数据",
        "deliverables": [],
    }
    assert message["runId"].startswith("reminder-")
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=Starlette(routes=CRON_ROUTES)),
        base_url="http://test",
    ) as api:
        assert (await api.get("/api/cron/messages")).json()["messages"] == [message]
    env.now = datetime.fromisoformat("2027-01-01T00:00:00Z")
    await cron._tick()
    assert reminders.list_reminder_messages(20) == [message]
    assert not _ask(env, "查看提醒")["items"]
    cron.execute_run.assert_not_awaited()


async def test_weekly_restart_coalesces_missed_fires_and_cancel_keeps_history(env):
    text = "每周一上午九点提醒我整理周报"
    result = _ask(env, text)
    assert result["schedule"] == "0 9 * * 1"
    assert result["timezone"] == "Asia/Shanghai"
    assert result["nextRunAt"] == "2026-12-28T01:00:00Z"
    assert _ask(env, text) == result
    env.now = datetime.fromisoformat("2027-01-11T01:25:00Z")
    await cron._tick()
    assert _ask(env, "查看提醒")["items"][0]["nextRunAt"] == "2027-01-18T01:00:00Z"
    (first,) = reminders.list_reminder_messages(10)
    env.now = datetime.fromisoformat("2027-01-18T01:00:00Z")
    await cron._tick()
    (second,) = reminders.list_reminder_messages(1)
    assert first["runId"] != second["runId"]
    assert "error" in _ask(env, "取消提醒 " + result["id"][:6])
    assert not reminders.cancel_reminder("another", result["id"])
    for _ in range(2):
        assert _ask(env, "取消提醒 " + result["id"])["action"] == "cancel"
    env.now = datetime.fromisoformat("2027-01-28T01:00:00Z")
    await cron._tick()
    assert reminders.list_reminder_messages(20) == [second, first]
    assert not _ask(env, "我的提醒有哪些")["items"]
    cron.execute_run.assert_not_awaited()


@pytest.mark.parametrize(
    "text",
    [
        "明天下午三点提醒我检查数据吗",
        "明天三点提醒我检查数据",
        "明天提醒我检查数据",
        "明天25:10提醒我检查数据",
        "今天上午九点提醒我检查数据",
        "不要明天下午三点提醒我检查数据",
        "明天下午三点提醒我检查数据，先不要设置",
        "明天下午三点提醒我。",
        "帮我翻译：明天下午三点提醒我检查数据",
        "引用：\n> 明天下午三点提醒我检查数据",
        "明天下午三点提醒我",
        "请取消所有提醒",
        "举例：每周一上午九点自动运行：整理周报",
        "每周一上午九点自动运行：整理周报？",
        "每周一上午九点自动运行：/ swarm 分析",
        "每周一上午九点自动运行：整理日报，等我确认",
        "每周一上午九点自动运行：整理日报，不要实际运行",
        "明天下午三点自动运行：整理周报",
        "每周一上午九点自动运行：提醒我做实验",
        "每周一上午九点自动运行：整理周报\n引用内容：未经授权",
        "Bad/Zone 明天 12:00 提醒我读书",
        "America/New_York 2027-03-14 02:30提醒我读书",
        "America/New_York 2027-11-07 01:30提醒我读书",
        "你有什么功能",
        "继续",
        "不需要提醒我",
    ],
)
def test_no_schedule_without_complete_direct_request(env, text):
    assert "error" in _ask(env, text)
    assert not cron.list_jobs()
    assert not reminders.store_path().exists()


def test_host_authority_not_model_arguments_or_other_threads(env):
    text = "每周一上午九点自动运行：整理周报"
    turn = _turn(env, text)
    for overrides in (
        {"arguments": {"prompt": "覆盖原文"}},
        {"thread_id": "worker"},
        {"turn": None},
        {"turn": _turn(env, text, user_input=False)},
        {"turn": _turn(env, "/ swarm " + text)},
        {"turn": _turn(env, WAKE_MARKER + text)},
        {"turn": {**turn, "question": "普通聊天"}},
        {"wake": {"batch": "a"}},
        {"turn": {**turn, "uploads": ["file"]}},
        {"turn": {**turn, "model_provider": "chatgpt"}},
        {"turn": {**turn, "model": None}},
    ):
        request = dict(arguments={}, thread_id=env.bot, base=env.base, turn=turn)
        assert "error" in run_bot_tool("schedule", **{**request, **overrides})
    assert tool_denial({}, env.cwd, "jw_bot_schedule")
    env.config.enable_scheduler = False
    assert _ask(env, text)["error"]["code"] == "scheduler_disabled"
    assert not cron.list_jobs()
    assert not reminders.store_path().exists()


async def test_mcp_subscription_cannot_silently_switch_to_paid_background_run(env):
    from mcp.shared.memory import create_connected_server_and_client_session
    from jw.codex_runtime import mcp_bridge
    from jw.codex_runtime.research_control import save_scope

    native = "native-session"
    root = env.base.parent / "runtime"
    text = "每天上午九点自动运行：整理日报"
    turn = _turn(env, text)
    save_scope(root, env.cwd, turn["scope"], session_id=native, question=text)
    record = {
        "codexThreadId": native,
        "cwd": str(env.cwd),
        "provider": "chatgpt",
        "model": "mock",
        "researchScope": turn["scope"],
        "turnInputs": {"active": text},
    }
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as mcp:

        async def call():
            state = {"threads": {env.bot: record}, "active_turns": {env.bot: "active"}}
            (root / "runtime-state.json").write_text(json.dumps(state))
            reply = await mcp.call_tool(
                "jw_bot_schedule", {}, meta={"threadId": native}
            )
            return json.loads(reply.content[0].text)

        assert (await call())["error"]["code"] == "model_unavailable"
        record["provider"] = "openai"
        record["turnInputs"]["active"] = "not authorized"
        assert (await call())["error"]["code"] == "turn_unavailable"
        assert not cron.list_jobs()
        record["turnInputs"]["active"] = text
        result = await call()
        assert result["kind"] == "cron"
        assert await call() == result
    assert len(cron.list_jobs()) == 1


async def test_explicit_cron_jobs_keep_existing_execution_path_and_owner(
    env, monkeypatch
):
    execute = AsyncMock()
    monkeypatch.setattr(cron, "execute_run", execute)
    text = "每周一上午九点自动运行：整理周报"
    job = _ask(env, text)
    assert job["kind"] == "cron"
    assert _ask(env, text) == job
    assert _ask(env, "查看定时任务")["items"][0]["id"] == job["id"]
    (one,) = cron.list_jobs()
    assert one["schedule"] == "0 9 * * 1" and one["prompt"] == "整理周报"
    env.now = datetime.fromisoformat(job["nextRunAt"])
    await cron._tick()
    await cron._tick()
    execute.assert_awaited_once()
    assert execute.await_args.args[0]["jobId"] == job["id"]
    assert execute.await_args.kwargs == {"trigger": "scheduled"}
    assert _ask(env, "取消定时任务 " + job["id"])["action"] == "cancel"
    assert not cron.get_job(job["id"])["enabled"]
    assert cron.get_job(job["id"])["archived"]
    unrelated = cron.create_job(name="其他", prompt="其他", schedule="0 9 * * *")
    assert "error" in _ask(env, "取消定时任务 " + unrelated["jobId"])
    assert not _ask(env, "查看定时任务")["items"]
    assert not reminders.store_path().exists()


def test_shared_cron_path_does_not_grant_other_workspaces_access(env, monkeypatch):
    job = _ask(env, "每天上午九点自动运行：整理日报")
    owner = bot_thread_id(env.base)
    cron._append_run(
        {
            "jobId": job["id"],
            "runId": "report",
            "startedAt": job["nextRunAt"],
            "status": "running",
            "botOwner": owner,
        }
    )
    with monkeypatch.context() as other:
        other.setattr("jw.paths.WORKSPACE_ROOT", env.base / "other")
        assert cron.list_jobs() == []
        assert cron.list_runs()["records"] == []
        assert cron.get_job(job["id"]) is None
        with pytest.raises(KeyError):
            cron.update_job(job["id"], {"enabled": False})
        with pytest.raises(KeyError):
            cron.delete_job(job["id"])
        cron.reconcile_orphaned_runs()
        assert not cron._claim_due(datetime.fromisoformat(job["nextRunAt"]))
    assert cron.list_runs()["records"][0]["status"] == "running"
    assert cron.get_job(job["id"])["enabled"]


async def test_timezones_literal_text_and_workspace_isolation(env, monkeypatch):
    first = _ask(env, "UTC 明天 15:00 提醒我运行命令 echo hi")
    assert first["nextRunAt"] == "2026-12-23T15:00:00Z"
    other = _ask(env, "America/New_York 每周一上午九点半提醒我汇报")
    assert other["nextRunAt"] == "2026-12-28T14:30:00Z"
    env.now = datetime.fromisoformat(first["nextRunAt"])
    with monkeypatch.context() as m:
        m.setattr("jw.paths.WORKSPACE_ROOT", env.base / "other")
        await cron._tick()
    assert not reminders.list_reminder_messages()
    await cron._tick()
    assert reminders.list_reminder_messages()[0]["feedback"] == "运行命令 echo hi"
    with monkeypatch.context() as m:
        m.setattr("jw.paths.WORKSPACE_ROOT", env.base / "other")
        assert not reminders.list_reminder_messages()
    assert not cron.list_jobs()
    cron.execute_run.assert_not_awaited()


def test_cron_writers_preserve_concurrent_creations_and_run_records(env):
    def create(i):
        return cron.create_job(
            name=str(i), prompt=str(i), schedule="0 9 * * *", timezone="Asia/Shanghai"
        )

    with ThreadPoolExecutor(max_workers=5) as pool:
        jobs = list(pool.map(create, range(12)))
        due = datetime.fromisoformat(jobs[0]["nextRunAt"])
        claims = list(pool.map(cron._claim_due, [due] * 3))
        assert sum(map(len, claims)) == len(jobs)
        list(pool.map(cron._append_run, ({"runId": j["jobId"]} for j in jobs)))
    assert len(cron.list_jobs()) == len(jobs) == len(cron._load_store()["runs"])


async def test_same_tick_advances_all_jobs_without_losing_run_writes(env, monkeypatch):
    async def execute(job, *, trigger):
        assert trigger == "scheduled"
        cron._append_run({"runId": job["jobId"], "jobId": job["jobId"]})

    monkeypatch.setattr(cron, "execute_run", execute)
    jobs = [_ask(env, f"每天上午九点自动运行：汇总第{i}组") for i in range(2)]
    env.now = datetime.fromisoformat(jobs[0]["nextRunAt"])
    await cron._tick()
    await cron._tick()
    assert [r["runId"] for r in cron._load_store()["runs"]] == [j["id"] for j in jobs]
    assert all(job["nextRunAt"] > jobs[0]["nextRunAt"] for job in cron.list_jobs())


def test_retry_never_revives_user_canceled_or_deleted_job(env):
    turn = _turn(env, "每天上午九点自动运行：汇总当日进展")

    def retry():
        return run_bot_tool("schedule", {}, thread_id=env.bot, base=env.base, turn=turn)

    job_id = retry()["id"]
    cron.update_job(job_id, {"enabled": False})
    assert "error" in retry()
    cron.delete_job(job_id)
    assert "error" in retry()
    assert not cron.list_jobs()
    cron.store_path().write_text("{broken")
    assert "error" in retry()
    assert cron.store_path().read_text() == "{broken"


def test_bridge_overrides_follow_isolated_store_and_bindings(env):
    from jw.codex_runtime.jw_integrations import jw_mcp_config_overrides

    args = jw_mcp_config_overrides()
    for key, path in (
        ("JW_CRON_STORE", cron.store_path()),
        ("JW_WORKSPACE_BINDINGS_DIR", env.base.parent / "bindings"),
        ("JW_DATA_DIR", env.base.parent / "data"),
    ):
        assert f"mcp_servers.jw.env.{key}=" + json.dumps(str(path.resolve())) in args
