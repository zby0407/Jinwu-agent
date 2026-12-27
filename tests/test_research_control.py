import json
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from jw.codex_runtime import hook, service
from jw.codex_runtime.research_control import (
    current_scope,
    save_scope,
    scope_context,
    tool_denial,
    turn_scope,
)
from jw.tasks.service import TaskService
from jw.workspaces import ensure_thread_workspace


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path / "runtime"))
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
