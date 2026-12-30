import hashlib
import json
import uuid
from pathlib import Path

import pytest

from jw.bot.service import bot_thread_id
from jw.bot.tools import run_bot_tool
from jw.codex_runtime import hook
from jw.codex_runtime.research_control import (
    current_scope,
    save_scope,
    session_state,
    turn_scope,
)
from jw.codex_runtime.service import _user_requested_network_access
from jw.tasks.inputs import UPLOAD_HEADER, stage_inputs, uploaded_paths
from jw.tasks.service import TaskError, TaskService
from jw.workspaces import ensure_thread_workspace


def upload(workspace, files):
    path = workspace / "input_manifest.json"
    manifest = json.loads(path.read_text())
    for name, data in files.items():
        file = workspace / "inputs" / name
        file.write_bytes(data)
        manifest["inputs"].append(
            dict(path=f"inputs/{name}", sha256=hashlib.sha256(data).hexdigest())
        )
    path.write_text(json.dumps(manifest))


@pytest.fixture
def runtime(tmp_path, monkeypatch):
    root = tmp_path / "runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(root))
    monkeypatch.setenv("JW_MEMORIES_DIR", str(tmp_path / "memories"))
    monkeypatch.setenv("JW_MEMORY_QUEUE", str(tmp_path / "memory-queue.sqlite3"))
    return root


@pytest.mark.parametrize("bot_first", [True, False])
def test_same_project_has_per_conversation_role_and_scope(
    tmp_path, runtime, bot_first, monkeypatch
):
    bot = bot_thread_id(tmp_path)
    ids = [bot, "reviewer", "runner"]
    if not bot_first:
        ids.reverse()
    for thread_id in ids:
        work = Path(
            ensure_thread_workspace(
                thread_id, tmp_path, shared=True, first_request="早先的错误目标"
            ).workspace
        )
    upload(work, {"new.csv": b"new", "other.csv": b"other"})
    monkeypatch.setattr(hook, "_memory_context", lambda *_: "")
    monkeypatch.setattr(hook, "_wiki_context", lambda *_: "")
    for t, msg in [
        (bot, "帮我派发"),
        ("reviewer", "只复核之前的研究"),
        ("runner", "新研究任务"),
    ]:
        scope = turn_scope(work, t, msg, {})
        save_scope(
            runtime,
            work,
            scope,
            thread_id=t,
            session_id="session-" + t,
            question=msg,
            uploads=["inputs/new.csv"] if t == bot else [],
        )

    def call(t, tool=None):
        payload = dict(cwd=str(work), session_id="session-" + t, prompt="当前消息")
        if tool:
            return hook._handle(
                dict(payload, hook_event_name="PreToolUse", tool_name=tool)
            )
        return hook._handle(dict(payload, hook_event_name="UserPromptSubmit"))[
            "hookSpecificOutput"
        ]["additionalContext"]

    assert "jinwu_bot_role" in call(bot) and "new.csv" in call(bot)
    assert "other.csv" not in call(bot)
    assert "jinwu_bot_role" not in call("runner")
    assert "jinwu_bot_role" not in call("unbound")
    assert "早先的错误目标" not in call("runner") + call(bot) + call("unbound")
    assert "新研究任务" in call("runner") and "新研究任务" not in call("reviewer")
    assert not current_scope(work)
    assert current_scope(work, "reviewer")["mode"] == "review"
    assert current_scope(work, "runner")["mode"] == "execute"
    assert call(bot, "Bash")["hookSpecificOutput"]["permissionDecision"] == "deny"
    assert not call(bot, "mcp__jw__jw_bot_task_create")
    assert (
        call("reviewer", "apply_patch")["hookSpecificOutput"]["permissionDecision"]
        == "deny"
    )
    assert not call("runner", "mcp__jw__jw_task_get")


def test_online_request_preserves_explicit_offline_constraints():
    assert _user_requested_network_access(
        "只用当前工作区里的数据和公开来源，不要访问上级目录。"
    )
    assert not _user_requested_network_access("只用附件，不要联网查公开来源")
    assert not _user_requested_network_access("禁止使用公开来源")
    assert not _user_requested_network_access(
        "只做回测" + UPLOAD_HEADER + "- /inputs/download.csv"
    )
    assert not uploaded_paths("test" + UPLOAD_HEADER + "- /inputs/../secrets")


@pytest.fixture
def dispatch(tmp_path, runtime):
    bot = bot_thread_id(tmp_path)
    source = Path(ensure_thread_workspace(bot, tmp_path, shared=True).workspace)
    upload(source, {"old.csv": b"old", "forecast.csv": b"data", "events.csv": b"event"})
    msg = (
        "全日面耀斑 SHAP 预报复核"
        + UPLOAD_HEADER
        + "- /inputs/forecast.csv\n- /inputs/events.csv"
    )
    save_scope(
        runtime,
        source,
        {},
        thread_id=bot,
        session_id="session",
        uploads=uploaded_paths(msg),
        network=False,
    )

    def operation(name, **params):
        result = run_bot_tool(
            name,
            dict(**params, mutation_id=str(uuid.uuid4())),
            thread_id=bot,
            base=tmp_path,
            turn=session_state(source, "session"),
        )
        assert not result.get("error"), result
        return result["task"]

    task = operation(
        "create",
        title="全日面耀斑 SHAP 预报复核",
        description="不要下载其他材料，只用本轮表格",
    )
    operation(
        "dispatch",
        task_id=task["id"],
        target={"kind": "new"},
        expected_revision=task["revision"],
    )
    return source, TaskService(tmp_path).dispatches()[0]


def test_round_trip_task_prompt_carries_selected_attachments(
    tmp_path, dispatch, runtime
):
    source, record = dispatch
    dest = Path(record["workspace"])
    assert dest != source
    assert not _user_requested_network_access(record["prompt"])
    stage_inputs(tmp_path, record)
    stage_inputs(tmp_path, record)
    assert (dest / "inputs/forecast.csv").read_bytes() == b"data"
    assert not (dest / "inputs/old.csv").exists()
    assert len(json.loads((dest / "input_manifest.json").read_text())["inputs"]) == 2
    scope = turn_scope(dest, record["thread_id"], record["prompt"], {})
    assert scope["inputs"] == ["inputs/forecast.csv", "inputs/events.csv"]
    save_scope(runtime, dest, scope, session_id="worker", uploads=scope["inputs"])
    text = hook._context(
        dict(session_id="worker", cwd=str(dest)), prompt=record["prompt"]
    )
    assert "jw_flare_table_audit" in text and "jw_flare_replay" not in text
    assert "jinwu_bot_role" not in text
    assert "old.csv" not in text


@pytest.mark.parametrize("kind", ["changed", "link", "collision"])
def test_attachment_error_does_not_overwrite_or_leave_partial_copy(
    tmp_path, dispatch, kind
):
    source, record = dispatch
    first = Path(record["workspace"]) / "inputs/forecast.csv"
    target = first.with_name("events.csv")
    original = source / "inputs/events.csv"
    if kind == "changed":
        original.write_bytes(b"different")
    elif kind == "link":
        original.unlink()
        try:
            original.symlink_to(source / "inputs/forecast.csv")
        except OSError:
            pytest.skip("File symlinks are unavailable")
    else:
        target.write_bytes(b"keep me")
    with pytest.raises(TaskError, match="附件交接失败"):
        stage_inputs(tmp_path, record)
    assert not first.exists()
    if kind == "collision":
        assert target.read_bytes() == b"keep me"


def test_followup_adds_events_only_for_the_same_worker(tmp_path, runtime):
    worker = Path(ensure_thread_workspace("worker", tmp_path, shared=True).workspace)
    previous = turn_scope(
        worker,
        "worker",
        "耀斑 SHAP 预报复核" + UPLOAD_HEADER + "- /inputs/forecast.csv",
        {},
    )
    addition = UPLOAD_HEADER + "- /inputs/events.csv"
    assert turn_scope(worker, "worker", "再核一下原报告" + addition, previous)[
        "inputs"
    ] == ["inputs/events.csv", "inputs/forecast.csv"]
    assert turn_scope(worker, "worker", "只用本轮附件" + addition, previous)[
        "inputs"
    ] == ["inputs/events.csv"]
    assert turn_scope(worker, "another", "耀斑预报复核" + addition, previous)[
        "inputs"
    ] == ["inputs/events.csv"]


def test_unrelated_flare_csv_does_not_route_to_mplus_audit(tmp_path, runtime):
    from jw.codex_runtime.research_control import forecast_table_request

    work = Path(ensure_thread_workspace("other", tmp_path, shared=True).workspace)
    scope = turn_scope(
        work,
        "other",
        "全日面耀斑的 C 级预报复核" + UPLOAD_HEADER + "- /inputs/C.csv",
        {},
    )
    assert not forecast_table_request(scope)


def test_dispatch_rejects_modified_permission_and_project(tmp_path, dispatch):
    _, record = dispatch
    dest = Path(record["workspace"])
    altered = record["prompt"].replace('"network": false', '"network": true')
    assert altered != record["prompt"]
    with pytest.raises(ValueError, match="stale_dispatch"):
        turn_scope(dest, record["thread_id"], altered, {})
    with pytest.raises(TaskError, match="同一项目"):
        stage_inputs(tmp_path, {**record, "source_project": "unrelated"})
    assert not (dest / "inputs/forecast.csv").exists()
