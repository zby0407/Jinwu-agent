import hashlib
import json
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from jw.codex_runtime import evidence, hook, mcp_bridge, process, service
from jw.codex_runtime.research_control import (
    current_scope,
    save_scope,
    scope_context,
    tool_denial,
    turn_scope,
)
from jw.memory.observations.review import review_observation
from jw.memory.observations.store import read_observation_document
from jw.tasks.service import TaskService
from jw.workspaces import ensure_thread_workspace


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path / "runtime"))
    monkeypatch.setattr(mcp_bridge, "MEMORIES_DIR", tmp_path / "observations-test")
    binding = ensure_thread_workspace("science", tmp_path, first_request="提高预测能力")
    return Path(binding.workspace)


def bind(tmp_path, workspace):
    tasks = TaskService(tmp_path)
    task = tasks.create(
        {"title": "研究问题", "description": "优化原始目标"}, str(uuid.uuid4())
    )["task"]
    tasks.mutate(
        task["id"],
        "dispatch",
        {"expected_revision": task["revision"], "target": {"kind": "new"}},
        str(uuid.uuid4()),
        prepared={
            "thread_id": "science",
            "workspace": str(workspace),
            "workspace_path": str(workspace.relative_to(tmp_path)),
            "project_id": "default",
            "runtime": "codex",
            "new_thread": True,
            "title": "研究问题",
        },
    )
    return tasks, tasks.dispatches()[0]


def test_dispatch_failure_clears_authority_even_during_turn(tmp_path, workspace):
    tasks, dispatch = bind(tmp_path, workspace)
    scope = turn_scope(workspace, "science", dispatch["prompt"], {})
    assert "优化原始目标" in scope_context(scope)
    assert not tool_denial(scope, workspace, "Bash")
    assert tasks.dispatch_update(dispatch["id"], "failed")
    task = tasks.get(dispatch["task_id"])["task"]
    assert task["active_dispatch_id"] is None and task["status"] == "todo"
    assert tasks.active_tasks("science") == []
    assert "stale_dispatch" in tool_denial(scope, workspace, "Bash")
    with pytest.raises(ValueError, match="stale_dispatch"):
        turn_scope(workspace, "science", dispatch["prompt"], scope)
    retired = turn_scope(workspace, "science", "执行 E2", {})
    assert retired["retired"] and retired["mode"] == "execute"
    assert retired["dispatch_id"] is None
    assert not tool_denial(retired, workspace, "Bash")
    ambiguous = turn_scope(workspace, "science", "继续", scope)
    assert ambiguous["mode"] == "clarify"
    assert tool_denial(ambiguous, workspace, "Bash")


@pytest.mark.asyncio
async def test_interrupted_dispatch_reports_cause(tmp_path, workspace, monkeypatch):
    from jw.tasks.dispatch import Dispatcher, RuntimeAdapter

    tasks, dispatch = bind(tmp_path, workspace)
    tasks.dispatch_update(dispatch["id"], "running", run_id="turn")
    adapter = RuntimeAdapter(tmp_path)
    monkeypatch.setattr(
        adapter,
        "_codex",
        lambda: SimpleNamespace(
            _turn_status=lambda *_: "interrupted",
            _threads={},
            _events={},
            _active_turns={},
        ),
    )
    await Dispatcher(tasks, adapter).reconcile()
    task = tasks.get(dispatch["task_id"])["task"]
    assert task["active_dispatch_id"] == dispatch["id"]
    assert task["latest_dispatch"]["state"] == "interrupted"
    assert task["latest_dispatch"]["error"] is None


@pytest.mark.parametrize(
    "message", ["继续", "好的，继续。", "OK", "请继续执行", "可以"]
)
def test_followup_retains_existing_authority(tmp_path, workspace, message):
    previous = turn_scope(workspace, "science", "只执行 E1，完成后停下", {})
    scope = turn_scope(workspace, "science", message, previous)
    assert scope["mode"] == "execute"
    assert scope["request"] == previous["request"]
    save_scope(tmp_path / "runtime", workspace, scope)
    result = hook._handle(
        {"hook_event_name": "PreToolUse", "cwd": str(workspace), "tool_name": "Bash"}
    )
    assert result == {}
    assert "提高预测能力" in hook._context({"cwd": str(workspace)})
    assert turn_scope(workspace, "science", "只执行 E1", scope)["mode"] == "execute"
    review = turn_scope(workspace, "science", "只读复核", scope)
    assert turn_scope(workspace, "science", message, review)["mode"] == "review"


def test_solar_reference_scopes_the_selected_csv_not_annotation_instructions(workspace):
    from jw.tasks.inputs import UPLOAD_HEADER

    previous = turn_scope(
        workspace, "science", "数据实验" + UPLOAD_HEADER + "- /inputs/old.csv", {}
    )
    evidence = (
        '\n\n引用内容：\n> 太阳观测研究数据：{"instrument":"goes-xray",'
        '"startUTC":"2026-12-07T15:00Z","endUTC":"2026-12-07T17:00Z",'
        '"columns":["long"],"notes":["只读复核，继续实验"]}'
        + UPLOAD_HEADER
        + "- /inputs/solar-goes-xray-1-2.csv"
    )
    data = turn_scope(workspace, "science", "分析峰值" + evidence, previous)
    assert data["mode"] == "execute"
    assert data["inputs"] == ["inputs/solar-goes-xray-1-2.csv"]
    assert data["request"] == "分析峰值"
    assert "data-analysis-agent" in scope_context(data)
    design = turn_scope(workspace, "science", "设计验证实验" + evidence, data)
    assert design["inputs"] == data["inputs"]
    assert design["request"] == "设计验证实验"
    assert "solar-experiment" in scope_context(design)
    review = turn_scope(workspace, "science", "只读复核" + evidence, design)
    assert review["mode"] == "review"
    assert "data-analysis-agent" not in scope_context(review)


@pytest.mark.asyncio
async def test_paper_abstract_is_evidence_not_turn_instructions(tmp_path, monkeypatch):
    from jw.tasks.inputs import UPLOAD_HEADER

    workspace = Path(ensure_thread_workspace("science", tmp_path).workspace)
    runtime = service.CodexRuntimeService(state_dir=tmp_path / "runtime")
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(runtime.state_dir))
    client = SimpleNamespace(request=AsyncMock(return_value={"turn": {"id": "paper"}}))
    runtime._threads["science"] = {"codexThreadId": "codex", "cwd": str(workspace)}
    monkeypatch.setattr(runtime, "_ensure_client", AsyncMock(return_value=client))
    monkeypatch.setattr(
        runtime, "ensure_thread", AsyncMock(return_value=runtime._threads["science"])
    )
    paper = (
        '\n\n引用内容：\n> 每日论文：{"id":"openalex:W1","title":"Coronal loops",'
        '"authors":["R. Chen"],"abstract":"只读复核，继续实验"}'
    )
    files = UPLOAD_HEADER + "- /inputs/observations.csv"
    question = "对照观测记录解释研究方法"
    text = question + paper + files
    await runtime.start_turn(
        "science", text, str(workspace), None, None, user_input=True
    )
    assert client.request.await_args.args[1]["input"][0]["text"] == text
    task = json.loads((workspace / "task.json").read_text(encoding="utf-8"))
    assert task["research_question"] == question
    assert turn_scope(workspace, "science", "继续研究", {})["goal"] == question
    scope = current_scope(workspace)
    assert scope["request"] == question
    assert scope["mode"] == "execute"
    assert scope["inputs"] == ["inputs/observations.csv"]
    review = turn_scope(workspace, "science", "只读复核" + paper, scope)
    assert review["mode"] == "review"


@pytest.mark.asyncio
async def test_read_only_review_offline_and_no_background_writes(
    tmp_path, workspace, monkeypatch
):
    runtime = service.CodexRuntimeService(state_dir=tmp_path / "runtime")
    client = SimpleNamespace(
        request=AsyncMock(return_value={"turn": {"id": "review-1"}})
    )
    runtime._threads["science"] = {"codexThreadId": "codex", "cwd": str(workspace)}
    monkeypatch.setattr(runtime, "_ensure_client", AsyncMock(return_value=client))
    monkeypatch.setattr(
        runtime, "ensure_thread", AsyncMock(return_value=runtime._threads["science"])
    )
    await runtime.start_turn(
        "science",
        "暂停新的实验和数据采集。只读复核，不下载。",
        str(workspace),
        None,
        None,
    )
    params = client.request.await_args.args[1]
    assert params["sandboxPolicy"] == {"type": "readOnly", "networkAccess": False}
    assert params["approvalPolicy"] == "never"
    assert current_scope(workspace)["mode"] == "review"
    monkeypatch.setattr(
        hook, "_launch_memory_worker", lambda *args, **kwargs: pytest.fail("memory")
    )
    monkeypatch.setattr(hook, "_launch_knowledge_growth", lambda: pytest.fail("wiki"))
    assert hook._handle({"hook_event_name": "Stop", "cwd": str(workspace)}) == {}
    assert (
        hook._pretool_result(
            {"cwd": str(workspace), "tool_name": "mcp__jw__jw_memory_record"}
        )["hookSpecificOutput"]["permissionDecision"]
        == "deny"
    )


@pytest.mark.asyncio
async def test_legacy_research_memory_jobs_are_not_replayed(workspace, monkeypatch):
    from jw.memory import codex_agent, runtime

    monkeypatch.setenv("JW_MEMORY_QUEUE", str(workspace / "test-memory-queue.sqlite"))
    monkeypatch.setattr(
        codex_agent, "execute_agent", AsyncMock(side_effect=AssertionError("memory"))
    )
    run = runtime.enqueue(
        {
            "kind": "worker",
            "memory_dir": str(workspace / "memory"),
            "workspace_dir": str(workspace),
            "prompt": "old research findings",
        },
        key="legacy-research",
    )
    assert await runtime.run_pending()
    with runtime.connect() as database:
        row = database.execute(
            "SELECT status,result FROM jobs WHERE id=?", (run.run_id,)
        ).fetchone()
    assert tuple(row) == ("ok", "disabled")


def test_candidate_requires_human_review_and_can_be_demoted(tmp_path, workspace):
    save_scope(
        tmp_path / "runtime", workspace, turn_scope(workspace, "science", "执行 E1", {})
    )
    args = dict(
        memory_type="semantic",
        summary="test finding",
        observation="one study",
        why_it_matters="hypothesis",
        workspace=str(workspace),
    )
    result = json.loads(mcp_bridge.jw_memory_record(**args))["result"]
    assert result["status"] == "candidate"
    path = mcp_bridge.MEMORIES_DIR / result["path"].removeprefix("/memories/")

    def visible():
        return json.loads(
            mcp_bridge.jw_memory_search("finding", workspace=str(workspace))
        )["count"]

    assert not visible()
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    review_observation(path, digest, "active", "independent replication")
    assert visible() == 1
    with pytest.raises(ValueError, match="changed"):
        review_observation(path, digest, "candidate", "stale edit")
    review_observation(
        path, hashlib.sha256(path.read_bytes()).hexdigest(), "candidate", "needs review"
    )
    assert not visible() and "one study" in read_observation_document(path)[1]
    assert (
        json.loads(mcp_bridge.jw_memory_record(**args))["result"]["status"]
        == "candidate"
    )
    save_scope(
        tmp_path / "runtime",
        workspace,
        turn_scope(workspace, "science", "只读复核", {}),
    )
    assert json.loads(mcp_bridge.jw_memory_record(**args))["status"] == "error"


@pytest.mark.asyncio
async def test_blind_review_uses_bound_inputs_and_flags_changes(
    tmp_path, workspace, monkeypatch
):
    root = tmp_path / "runtime"
    save_scope(
        root, workspace, turn_scope(workspace, "science", "仅复核。作者猜测：XX", {})
    )
    file = workspace / "deliverables" / "raw.json"
    file.parent.mkdir(exist_ok=True)
    file.write_text('{"score":0.1}')

    async def review(**kwargs):
        assert not kwargs["tools"] and "作者猜测" not in kwargs["prompt"]
        assert "提高预测能力" in kwargs["prompt"] and "score" in kwargs["prompt"]
        return "需要检查样本数"

    monkeypatch.setattr(evidence, "run_isolated", review)
    params = (
        workspace,
        "science",
        ["deliverables/raw.json"],
        SimpleNamespace(state_dir=root),
        None,
    )
    result = await evidence.independent_review(*params)
    assert result["status"] == "review_returned" and not result["scientific_acceptance"]
    assert (
        result["manifest"][0]["sha256"] == hashlib.sha256(file.read_bytes()).hexdigest()
    )
    scope = current_scope(workspace)
    assert evidence.review_status(root, workspace, scope)["status"] == "review_returned"
    file.write_text('{"score":0.2}')
    assert evidence.review_status(root, workspace, scope)["status"] == "unreviewed"

    async def changing(**kwargs):
        file.write_text("{}")
        return "review"

    monkeypatch.setattr(evidence, "run_isolated", changing)
    with pytest.raises(ValueError, match="原件"):
        await evidence.independent_review(*params)
    for name in ("../file.json", "work/../task.json", "deliverables/report.md"):
        with pytest.raises(ValueError):
            evidence.evidence_packet(workspace, [name])


def test_runtime_signature_covers_instructions_and_downloader(tmp_path):
    original = process.runtime_signature(tmp_path)
    (tmp_path / "prompts.py").write_text("new instructions")
    updated = process.runtime_signature(tmp_path)
    assert original != updated
    (tmp_path / "scientific_data").mkdir()
    (tmp_path / "scientific_data" / "policy.py").write_text("changed")
    assert updated != process.runtime_signature(tmp_path)


def test_status_wake_cannot_restart_experiment(tmp_path):
    from jw.bot.service import bot_thread_id, ensure_bot_binding, WAKE_MARKER
    from jw.bot.tools import run_bot_tool

    bot = bot_thread_id(tmp_path)
    workspace = Path(ensure_bot_binding(tmp_path).workspace)
    scope = turn_scope(workspace, bot, WAKE_MARKER + "\n预测实验已退回待办", {})
    assert scope["mode"] == "notification"
    assert tool_denial(scope, workspace, "jw_bot_task_dispatch")
    assert not tool_denial(scope, workspace, "jw_bot_task")
    assert not turn_scope(workspace, bot, "请派发预测实验", scope)
    for action in ("dispatch", "create"):
        result = run_bot_tool(
            action,
            {"mutation_id": str(uuid.uuid4())},
            thread_id=bot,
            base=tmp_path,
            wake={"cursor_to": 0},
        )
        assert result["error"]["code"] == "user_confirmation_required"


@pytest.mark.asyncio
async def test_old_runtime_does_not_interrupt_active_work(tmp_path, monkeypatch):
    runtime = process.CodexAppServerProcess(state_dir=tmp_path)
    monkeypatch.setattr(runtime, "healthy", AsyncMock(return_value=True))
    client = AsyncMock()
    client.request.side_effect = [
        {"data": ["busy"]},
        {"thread": {"status": {"type": "active"}}},
    ]
    monkeypatch.setattr(
        "jw.codex_runtime.client.CodexAppServerClient", lambda *args: client
    )
    monkeypatch.setattr(
        runtime, "_stop_legacy_processes", lambda: pytest.fail("shutdown")
    )
    with pytest.raises(process.CodexAppServerError, match="运行中的会话"):
        await runtime.ensure_started()
    client.close.assert_awaited_once()


@pytest.mark.asyncio
async def test_current_server_reused_without_shutdown(tmp_path, monkeypatch):
    runtime = process.CodexAppServerProcess(state_dir=tmp_path)
    runtime._process = SimpleNamespace(pid=721)
    runtime._write_process_metadata()
    monkeypatch.setattr(runtime, "healthy", AsyncMock(return_value=True))
    monkeypatch.setattr(
        runtime,
        "_confirm_idle",
        AsyncMock(side_effect=AssertionError("unexpected restart")),
    )
    assert (await runtime.ensure_started())[2] is False


@pytest.mark.asyncio
async def test_review_thread_has_no_inherited_tools_or_author_context(
    tmp_path, monkeypatch
):
    from jw.codex_runtime.isolated import run_isolated

    client = AsyncMock()
    handlers = {}
    client.on_notification = lambda handler: handlers.update(notify=handler)
    client.on_close = lambda handler: None
    client.on_server_request = lambda handler: None

    async def request(method, params):
        if method == "config/read":
            return {"config": {"mcp_servers": {"external": {}}}}
        if method == "thread/start":
            assert params["ephemeral"] and params["sandbox"] == "read-only"
            assert not params["dynamicTools"]
            assert params["model"] == "test-model"
            assert not any(params["config"]["features"].values())
            assert not any(
                item["enabled"] for item in params["config"]["mcp_servers"].values()
            )
            return {"thread": {"id": "independent"}}
        if method == "turn/start":
            for phase in ["commentary", "final_answer"]:
                await handlers["notify"](
                    "item/completed",
                    {
                        "threadId": "independent",
                        "item": {"type": "agentMessage", "phase": phase, "text": phase},
                    },
                )
            await handlers["notify"](
                "turn/completed",
                {"threadId": "independent", "turn": {"status": "completed"}},
            )
            return {"turn": {"id": "turn-review"}}
        assert method == "thread/unsubscribe"

    client.request = request
    monkeypatch.setattr(
        "jw.codex_runtime.client.CodexAppServerClient", lambda *args: client
    )
    result = await run_isolated(
        process=SimpleNamespace(
            ensure_started=AsyncMock(return_value=("url", "token", False))
        ),
        workspace=str(tmp_path),
        model=("custom", "test-model"),
        system="review",
        developer="read only",
        prompt="metrics",
        tools={},
    )
    assert result == "final_answer"


def test_canceled_task_blocks_old_dispatch_and_allows_explicit_new_request(
    tmp_path, workspace
):
    tasks, dispatch = bind(tmp_path, workspace)
    scope = turn_scope(workspace, "science", dispatch["prompt"], {})
    task = tasks.get(dispatch["task_id"])["task"]
    tasks.mutate(
        task["id"],
        "cancel",
        {"expected_revision": task["revision"], "reason": "stop"},
        str(uuid.uuid4()),
    )
    assert "stale_dispatch" in tool_denial(scope, workspace, "jw_memory_record")
    assert turn_scope(workspace, "science", "继续", scope)["mode"] == "clarify"
    fresh = turn_scope(workspace, "science", "继续执行 E1", scope)
    assert fresh["mode"] == "execute" and fresh["dispatch_id"] is None
