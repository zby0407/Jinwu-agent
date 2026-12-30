"""金乌 bot backend: identity, tools, follow-up outbox, and HTTP surface."""

import asyncio
import json
import uuid
from pathlib import Path

import pytest
from starlette.applications import Starlette
from starlette.testclient import TestClient

from jw.bot import followup, service as bot_service, tools as bot_tools
from jw.bot.service import (
    QUEUED,
    WAKE_MARKER,
    bot_thread_id,
    pending_activity,
    read_bot_state,
    wake_context_for_turn,
)
from jw.http_api import bot_api, tasks_api
from jw.tasks.dispatch import Dispatcher, RuntimeAdapter
from jw.tasks.service import TaskService
from jw.workspaces import ensure_thread_workspace


def key():
    return str(uuid.uuid4())


@pytest.fixture
def base(tmp_path, monkeypatch):
    root = tmp_path / "base"
    root.mkdir()
    monkeypatch.setenv("JW_MEMORIES_DIR", str(tmp_path / "memories"))
    monkeypatch.setenv("JW_MEMORY_QUEUE", str(tmp_path / "memory-queue.sqlite3"))
    monkeypatch.setattr("jw.paths.WORKSPACE_ROOT", str(root))
    monkeypatch.setattr(
        "jw.codex_runtime.mcp_bridge.WORKSPACE_ROOT", str(root), raising=False
    )
    return root


@pytest.fixture
def service(base):
    return TaskService(base)


@pytest.fixture
def thread(base):
    thread_id = str(uuid.uuid4())
    binding = ensure_thread_workspace(thread_id, base)
    Path(binding.workspace, "deliverables").mkdir(exist_ok=True)
    return binding


def create(service, title="Investigate"):
    return service.create({"title": title}, key())["task"]


def user_comment(service, task, body="进度更新"):
    return service.mutate(task["id"], "comments", {"body": body}, key())


def rowid_of(service, index=-1):
    if index == -1:
        return bot_service.max_activity_rowid(service)
    return pending_activity(service, 0)[index]["rowid"]


class FakeBotCodex:
    def __init__(self, base):
        self.base = base
        self.bot_id = bot_thread_id(base)
        self._threads = {}
        self._messages = {}
        self.turns = []
        self.start_error = None
        self.ready = True

    async def ensure_ready(self):
        return self.ready

    async def start_turn(self, thread_id, text, cwd, model, provider, mode="manual"):
        if self.start_error is not None:
            raise self.start_error
        turn_id = f"turn-{len(self.turns) + 1}"
        self.turns.append({"thread_id": thread_id, "text": text, "cwd": cwd})
        record = self._threads.setdefault(
            thread_id, {"kind": "bot", "title": "金乌 bot", "createdAt": 1.0}
        )
        record.setdefault("turnInputs", {})[turn_id] = text
        self._messages.setdefault(thread_id, []).append(
            {"type": "human", "content": text}
        )
        return {"threadId": thread_id, "turnId": turn_id}

    def _thread_status(self, thread_id):
        return "busy" if thread_id in self._threads and self.turns else "idle"

    def update_thread_metadata(self, thread_id, patch):
        self._threads.setdefault(thread_id, {}).update(patch)


@pytest.fixture
def codex(base):
    return FakeBotCodex(base)


@pytest.fixture
def patched_followup(service, codex, monkeypatch):
    monkeypatch.setattr(followup, "_runtime_service", lambda: codex)

    class Config:
        model = None
        provider = None

    monkeypatch.setattr("jw.config.get_effective_config", lambda: Config())
    return codex


# ---------------------------------------------------------------------------
# Identity and bot tools
# ---------------------------------------------------------------------------


def test_bot_thread_id_is_deterministic(base, tmp_path):
    other = tmp_path / "other-base"
    other.mkdir()
    assert bot_thread_id(base) == bot_thread_id(str(base))
    assert bot_thread_id(base) != bot_thread_id(other)


def test_bot_tool_requires_bot_thread(service, thread):
    payload = bot_tools.run_bot_tool(
        "create",
        {"title": "x", "mutation_id": key()},
        thread_id=thread.thread_id,
        base=service.base,
    )
    assert payload["error"]["code"] == "workspace_mismatch"


def test_bot_create_records_bot_actor(service):
    mutation = key()
    task = bot_tools.run_bot_tool(
        "create",
        {"title": "整理数据", "mutation_id": mutation, "description": "每周汇总"},
        thread_id=bot_thread_id(service.base),
        base=service.base,
    )["task"]
    assert task["created_by"]["kind"] == "bot"
    assert task["created_by"]["thread_id"] == bot_thread_id(service.base)
    replayed = bot_tools.run_bot_tool(
        "create",
        {"title": "整理数据", "mutation_id": mutation, "description": "每周汇总"},
        thread_id=bot_thread_id(service.base),
        base=service.base,
    )
    assert replayed["task"]["id"] == task["id"]
    conflict = bot_tools.run_bot_tool(
        "create",
        {"title": "换内容", "mutation_id": mutation, "description": "每周汇总"},
        thread_id=bot_thread_id(service.base),
        base=service.base,
    )
    assert conflict["error"]["code"] == "idempotency_conflict"


def test_bot_comment_close_and_cancel(service, thread):
    bot_id = bot_thread_id(service.base)
    task = bot_tools.run_bot_tool(
        "create",
        {"title": "分析", "mutation_id": key()},
        thread_id=bot_id,
        base=service.base,
    )["task"]
    comment = bot_tools.run_bot_tool(
        "comment",
        {"task_id": task["id"], "body": "已安排", "mutation_id": key()},
        thread_id=bot_id,
        base=service.base,
    )
    assert comment["comment"]["author"]["kind"] == "bot"
    assert comment["task"]["comment_count"] == 1

    Path(thread.workspace, "deliverables", "a.txt").write_bytes(b"hello")
    closed = bot_tools.run_bot_tool(
        "close",
        {
            "task_id": task["id"],
            "expected_revision": comment["task"]["revision"],
            "conclusion": "已完成",
            "artifacts": [
                {"thread_id": thread.thread_id, "path": "deliverables/a.txt"}
            ],
            "mutation_id": key(),
        },
        thread_id=bot_id,
        base=service.base,
    )
    assert closed["task"]["status"] == "done"
    assert closed["task"]["result"]["author"]["kind"] == "bot"
    assert closed["task"]["result"]["artifacts"][0]["filename"] == "a.txt"

    task2 = bot_tools.run_bot_tool(
        "create",
        {"title": "另一件", "mutation_id": key()},
        thread_id=bot_id,
        base=service.base,
    )["task"]
    canceled = bot_tools.run_bot_tool(
        "cancel",
        {
            "task_id": task2["id"],
            "expected_revision": task2["revision"],
            "reason": "用户要求停止",
            "mutation_id": key(),
        },
        thread_id=bot_id,
        base=service.base,
    )
    assert canceled["task"]["status"] == "canceled"


def test_bot_close_needs_conclusion_or_artifacts(service):
    bot_id = bot_thread_id(service.base)
    task = bot_tools.run_bot_tool(
        "create",
        {"title": "空交付", "mutation_id": key()},
        thread_id=bot_id,
        base=service.base,
    )["task"]
    payload = bot_tools.run_bot_tool(
        "close",
        {
            "task_id": task["id"],
            "expected_revision": task["revision"],
            "mutation_id": key(),
        },
        thread_id=bot_id,
        base=service.base,
    )
    assert payload["error"]["code"] == "completion_required"


def test_bot_cannot_touch_user_terminal_task(service):
    bot_id = bot_thread_id(service.base)
    task = create(service)
    service.mutate(
        task["id"],
        "complete",
        {"expected_revision": task["revision"], "conclusion": "用户确认"},
        key(),
    )
    fresh = service.get(task["id"])["task"]
    payload = bot_tools.run_bot_tool(
        "close",
        {
            "task_id": task["id"],
            "expected_revision": fresh["revision"],
            "conclusion": "bot 关闭",
            "mutation_id": key(),
        },
        thread_id=bot_id,
        base=service.base,
        wake={"cursor_to": rowid_of(service)},
    )
    assert payload["error"]["code"] == "invalid_transition"
    payload = bot_tools.run_bot_tool(
        "cancel",
        {
            "task_id": task["id"],
            "expected_revision": fresh["revision"],
            "reason": "bot 取消",
            "mutation_id": key(),
        },
        thread_id=bot_id,
        base=service.base,
        wake={"cursor_to": rowid_of(service)},
    )
    assert payload["error"]["code"] == "invalid_transition"


def test_wake_close_respects_later_user_changes(service):
    bot_id = bot_thread_id(service.base)
    task = bot_tools.run_bot_tool(
        "create",
        {"title": "跟随", "mutation_id": key()},
        thread_id=bot_id,
        base=service.base,
    )["task"]
    wake = {
        "batch": f"{task['id']}:0",
        "task_id": task["id"],
        "cursor_to": rowid_of(service),
    }
    user_comment(service, task)
    fresh = service.get(task["id"])["task"]
    blocked = bot_tools.run_bot_tool(
        "close",
        {
            "task_id": task["id"],
            "expected_revision": fresh["revision"],
            "conclusion": "可以交付",
            "mutation_id": key(),
        },
        thread_id=bot_id,
        base=service.base,
        wake=wake,
    )
    assert blocked["error"]["code"] == "user_override"
    commented = bot_tools.run_bot_tool(
        "comment",
        {"task_id": task["id"], "body": "已看到你的修改", "mutation_id": key()},
        thread_id=bot_id,
        base=service.base,
        wake=wake,
    )
    assert commented["task"]["comment_count"] == 2
    fresh_wake = {
        "batch": f"{task['id']}:1",
        "task_id": task["id"],
        "cursor_to": rowid_of(service),
    }
    closed = bot_tools.run_bot_tool(
        "close",
        {
            "task_id": task["id"],
            "expected_revision": commented["task"]["revision"],
            "conclusion": "可以交付",
            "mutation_id": key(),
        },
        thread_id=bot_id,
        base=service.base,
        wake=fresh_wake,
    )
    assert closed["task"]["status"] == "done"


def test_wake_guard_ignores_agent_activity(service, thread):
    bot_id = bot_thread_id(service.base)
    task = create(service)
    dispatch(service, task, thread)
    task = service.get(task["id"])["task"]
    wake = {
        "batch": f"{task['id']}:0",
        "task_id": task["id"],
        "cursor_to": rowid_of(service),
    }
    service.mutate(
        task["id"],
        "comments",
        {"body": "worker 进展"},
        key(),
        context={
            "dispatch_id": task["active_dispatch_id"],
            "workspace": str(thread.workspace),
            "thread_id": thread.thread_id,
            "runtime": "codex",
        },
    )
    fresh = service.get(task["id"])["task"]
    closed = bot_tools.run_bot_tool(
        "close",
        {
            "task_id": task["id"],
            "expected_revision": fresh["revision"],
            "conclusion": "验证通过",
            "mutation_id": key(),
        },
        thread_id=bot_id,
        base=service.base,
        wake=wake,
    )
    assert closed["task"]["status"] == "done"


class FakeAdapter:
    def __init__(self, binding):
        self.binding = binding

    async def prepare(self, target, task):
        return {
            "thread_id": self.binding.thread_id,
            "runtime": "codex",
            "workspace_path": self.binding.workspace_path,
            "workspace": str(self.binding.workspace),
            "project_id": self.binding.project_id,
            "new_thread": False,
            "title": f"TASK {task['title']}",
        }

    async def conversations(self):
        return [
            {
                "thread_id": self.binding.thread_id,
                "title": "worker",
                "runtime": "codex",
                "status": "idle",
                "workspace_path": self.binding.workspace_path,
                "updated_at": "2026-12-11T00:00:00Z",
                "dispatchable": True,
                "unavailable_reason": None,
            }
        ]


def dispatch(service, task, binding, runtime="codex"):
    body = {
        "expected_revision": task["revision"],
        "target": {"kind": "existing", "thread_id": binding.thread_id},
    }
    return asyncio.run(
        Dispatcher(service, FakeAdapter(binding)).dispatch(task["id"], body, key())
    )


def test_bot_dispatch_targets_new_conversation(service):
    bot_id = bot_thread_id(service.base)
    task = bot_tools.run_bot_tool(
        "create",
        {"title": "派发", "mutation_id": key()},
        thread_id=bot_id,
        base=service.base,
    )["task"]
    result = bot_tools.run_bot_tool(
        "dispatch",
        {
            "task_id": task["id"],
            "target": {"kind": "new"},
            "expected_revision": task["revision"],
            "instructions": "请尽快开始",
            "mutation_id": key(),
        },
        thread_id=bot_id,
        base=service.base,
    )
    assert result["dispatch"]["state"] == "pending"
    assert result["dispatch"]["thread_id"] != bot_id
    activity = service.records(task["id"], "activity")["items"]
    assert activity[-1]["actor"]["kind"] == "bot"
    binding = ensure_thread_workspace(result["dispatch"]["thread_id"], service.base)
    assert binding.workspace.startswith(str(service.base))


def test_bot_conversations_exclude_bot_and_cron(service, thread, monkeypatch):
    adapter = RuntimeAdapter(service.base)
    bot_id = bot_thread_id(service.base)
    cron_id = str(uuid.uuid4())
    ensure_thread_workspace(cron_id, service.base)

    def rows():
        return [
            {
                "id": thread.thread_id,
                "status": "idle",
                "kind": "chat",
                "cwd": str(thread.workspace),
                "updatedAt": 1,
            },
            {
                "id": bot_id,
                "status": "idle",
                "kind": "bot",
                "cwd": str(service.base),
                "updatedAt": 2,
            },
            {
                "id": cron_id,
                "status": "idle",
                "kind": "cron",
                "cwd": str(thread.workspace),
                "updatedAt": 3,
            },
        ]

    adapter._thread_rows = rows
    conversations = asyncio.run(adapter.conversations())
    assert [c["thread_id"] for c in conversations] == [thread.thread_id]


# ---------------------------------------------------------------------------
# Follow-up outbox
# ---------------------------------------------------------------------------


async def test_followup_baseline_skips_history(service, patched_followup):
    task = create(service)
    user_comment(service, task)
    await followup.deliver_pending_wake()
    # The first pass baselines every task at its newest activity row.
    assert read_bot_state(service)["initialized"] == 1
    assert bot_service.task_cursor(service, task["id"]) == rowid_of(service)
    assert patched_followup.turns == []


async def test_followup_delivers_once_and_advances(service, patched_followup):
    task = create(service)
    user_comment(service, task)
    await followup.deliver_pending_wake()  # baseline pass consumes history
    user_comment(service, task, "唤醒事件")
    await followup.deliver_pending_wake()
    assert len(patched_followup.turns) == 1
    message = patched_followup.turns[0]["text"]
    assert message.startswith(WAKE_MARKER)
    assert task["code"] in message
    assert "commented" in message
    assert bot_service.task_cursor(service, task["id"]) == rowid_of(service)
    assert read_bot_state(service)["materialized"] == 1
    await followup.deliver_pending_wake()
    assert len(patched_followup.turns) == 1
    from jw.bot.service import queued_wake

    assert queued_wake(service) is None


async def test_followup_ignores_bot_activity(service, patched_followup):
    await followup.deliver_pending_wake()  # baseline pass
    bot_id = bot_thread_id(service.base)
    task = bot_tools.run_bot_tool(
        "create",
        {"title": "自嗨", "mutation_id": key()},
        thread_id=bot_id,
        base=service.base,
    )["task"]
    bot_tools.run_bot_tool(
        "comment",
        {"task_id": task["id"], "body": "bot 评论", "mutation_id": key()},
        thread_id=bot_id,
        base=service.base,
    )
    await followup.deliver_pending_wake()
    # Bot-authored rows never wake and never create a delivery cursor.
    assert bot_service.task_cursor(service, task["id"]) == 0
    assert patched_followup.turns == []


async def test_followup_busy_freezes_batch_boundary(
    service, patched_followup, monkeypatch
):
    from jw.codex_runtime.service import CodexRuntimeError

    monkeypatch.setattr(followup, "_WAKE_COOLDOWN_SECONDS", 0.0)
    task = create(service)
    await followup.deliver_pending_wake()  # baseline pass
    user_comment(service, task, "第一条")
    first_id = service.records(task["id"], "comments")["items"][-1]["id"]
    patched_followup.start_error = CodexRuntimeError(
        "This thread already has an active turn."
    )
    await followup.deliver_pending_wake()
    assert patched_followup.turns == []
    user_comment(service, task, "第二条")
    second_id = service.records(task["id"], "comments")["items"][-1]["id"]
    await followup.deliver_pending_wake()
    assert patched_followup.turns == []
    row = bot_service.queued_wake(service)
    assert row is not None and first_id in row["message"]
    assert second_id not in row["message"]

    patched_followup.start_error = None
    await followup.deliver_pending_wake()
    assert len(patched_followup.turns) == 1
    assert patched_followup.turns[0]["text"] == row["message"]
    await followup.deliver_pending_wake()
    assert len(patched_followup.turns) == 2
    assert second_id in patched_followup.turns[1]["text"]


async def test_followup_crash_before_settle_never_replays(
    service, codex, patched_followup
):
    task = create(service)
    await followup.deliver_pending_wake()  # baseline pass
    user_comment(service, task)
    row = followup._plan_pass(service, codex, codex.bot_id)
    assert row is not None and row["state"] == QUEUED
    await followup._start_wake_turn(str(service.base), codex, codex.bot_id, row)
    # Crash before the settle write: the next pass must settle the batch
    # instead of starting a second turn for the same events.
    await followup.deliver_pending_wake()
    assert len(codex.turns) == 1
    assert bot_service.queued_wake(service) is None
    assert bot_service.task_cursor(service, task["id"]) == row["cursor_to"]


async def test_followup_pause_on_delete_and_enable(
    service, codex, patched_followup, monkeypatch
):
    monkeypatch.setattr(followup, "_WAKE_COOLDOWN_SECONDS", 0.0)
    task = create(service)
    await followup.deliver_pending_wake()  # baseline pass
    user_comment(service, task)
    await followup.deliver_pending_wake()
    assert len(codex.turns) == 1
    # A quiet pass records that the bot conversation exists, as the 3s loop
    # would between the wake and any later deletion.
    await followup.deliver_pending_wake()
    assert read_bot_state(service)["record_present"] == 1
    codex._threads.pop(codex.bot_id, None)
    codex._messages.clear()
    user_comment(service, task, "删除后的事件")
    backlog_id = service.records(task["id"], "comments")["items"][-1]["id"]
    await followup.deliver_pending_wake()
    assert read_bot_state(service)["paused"] == 1
    assert len(codex.turns) == 1

    # A fresh process keeps the pause until the user comes back.
    fresh_service = TaskService(service.base)
    assert read_bot_state(fresh_service)["paused"] == 1
    await followup.deliver_pending_wake()
    assert len(codex.turns) == 1
    await followup.deliver_pending_wake()
    assert read_bot_state(service)["paused"] == 1

    # POST /api/bot/enable: the backlog is delivered and the bot conversation
    # is materialized again; the latch must not re-fire without a record.
    bot_service.write_bot_state(service, paused=0)
    await followup.deliver_pending_wake()
    assert read_bot_state(service)["paused"] == 0
    assert len(codex.turns) == 2
    assert backlog_id in codex.turns[1]["text"]
    await followup.deliver_pending_wake()
    assert read_bot_state(service)["paused"] == 0
    assert len(codex.turns) == 2


async def test_followup_pause_on_delete_and_resume_by_message(
    service, codex, patched_followup, monkeypatch
):
    monkeypatch.setattr(followup, "_WAKE_COOLDOWN_SECONDS", 0.0)
    task = create(service)
    await followup.deliver_pending_wake()  # baseline pass
    user_comment(service, task)
    await followup.deliver_pending_wake()
    assert len(codex.turns) == 1
    await followup.deliver_pending_wake()
    assert read_bot_state(service)["record_present"] == 1
    codex._threads.pop(codex.bot_id, None)
    codex._messages.clear()
    user_comment(service, task, "删除后的事件")
    backlog_id = service.records(task["id"], "comments")["items"][-1]["id"]
    await followup.deliver_pending_wake()
    assert read_bot_state(service)["paused"] == 1

    # The user re-opens the bot conversation by sending a message.
    codex._threads[codex.bot_id] = {"kind": "bot", "title": "金乌 bot"}
    await followup.deliver_pending_wake()
    assert read_bot_state(service)["paused"] == 0
    assert len(codex.turns) == 2
    assert backlog_id in codex.turns[1]["text"]


async def test_followup_gives_up_after_attempts(service, patched_followup):
    from jw.codex_runtime.service import CodexRuntimeError

    task = create(service)
    await followup.deliver_pending_wake()  # baseline pass
    user_comment(service, task)
    patched_followup.start_error = CodexRuntimeError("runtime exploded")
    for _ in range(followup._MAX_ATTEMPTS):
        await followup.deliver_pending_wake()
    row = bot_service.queued_wake(service)
    assert row is None
    with service.store.transaction(write=False) as conn:
        states = [r[0] for r in conn.execute("SELECT state FROM bot_outbox")]
    assert states == ["failed"]
    assert bot_service.task_cursor(service, task["id"]) == rowid_of(service)
    patched_followup.start_error = None
    user_comment(service, task, "之后的新事件")
    fresh_id = service.records(task["id"], "comments")["items"][-1]["id"]
    await followup.deliver_pending_wake()
    assert len(patched_followup.turns) == 1
    assert fresh_id in patched_followup.turns[0]["text"]


def test_wake_context_attribution(service):
    bot_id = bot_thread_id(service.base)
    assert wake_context_for_turn(service, bot_id, "turn-9") is None
    bot_service.enqueue_wake(
        service, str(uuid.uuid4()), 1, 5, "m", now="2026-12-11T00:00:00Z"
    )
    row = bot_service.queued_wake(service)
    context = wake_context_for_turn(service, bot_id, "turn-1")
    assert context is not None and context["cursor_to"] == 5
    bot_service.settle_wake(service, row["batch"], turn_id="turn-2")
    assert wake_context_for_turn(service, bot_id, "turn-2")["cursor_to"] == 5
    assert wake_context_for_turn(service, bot_id, "turn-1") is None
    assert (
        wake_context_for_turn(service, bot_id, None, completed_turns={"turn-2"}) is None
    )


def test_wake_context_fallback_when_active_turn_snapshot_lags(service):
    """P2 fix: deferred runtime-state saves must not skip user-override."""

    bot_id = bot_thread_id(service.base)
    bot_service.enqueue_wake(
        service, str(uuid.uuid4()), 1, 5, "m", now="2026-12-11T00:00:00Z"
    )
    row = bot_service.queued_wake(service)
    bot_service.settle_wake(service, row["batch"], turn_id="turn-7")
    # The persisted snapshot lags the running turn: no active turn recorded
    # and the wake turn has not completed. Attribution falls back to the
    # durable delivered outbox row.
    context = wake_context_for_turn(service, bot_id, None)
    assert context is not None and context["cursor_to"] == 5
    # Once the snapshot records the wake turn as completed, later turns
    # (e.g. a user-initiated one) are no longer attributed.
    context = wake_context_for_turn(service, bot_id, None, completed_turns={"turn-7"})
    assert context is None


def test_bot_execution_uses_outbox_when_snapshot_lags(service, monkeypatch):
    from jw.codex_runtime import mcp_bridge

    bot_id = bot_thread_id(service.base)
    bot_service.enqueue_wake(
        service, str(uuid.uuid4()), 1, 5, "m", now="2026-12-11T00:00:00Z"
    )
    row = bot_service.queued_wake(service)
    bot_service.settle_wake(service, row["batch"], turn_id="turn-7")
    state_dir = service.base / "lagged-runtime"
    state_dir.mkdir()
    (state_dir / "runtime-state.json").write_text(
        json.dumps({"threads": {bot_id: {"completedTurns": {}}}}),
        encoding="utf-8",
    )
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    monkeypatch.setattr("jw.codex_runtime.mcp_bridge.WORKSPACE_ROOT", str(service.base))
    base, wake = mcp_bridge._bot_execution(bot_id)
    assert str(base) == str(Path(service.base).resolve())
    assert wake is not None and wake["cursor_to"] == 5
    (state_dir / "runtime-state.json").write_text(
        json.dumps({"threads": {bot_id: {"completedTurns": {"turn-7": "completed"}}}}),
        encoding="utf-8",
    )
    _base, wake = mcp_bridge._bot_execution(bot_id)
    assert wake is None


async def test_followup_observed_user_thread_materializes_and_pauses(
    service, codex, patched_followup
):
    """P2 fix: a user-materialized bot thread must pause on deletion."""

    await followup.deliver_pending_wake()  # baseline pass
    # The user's own first message materializes the thread before any wake.
    codex._threads[codex.bot_id] = {"kind": "bot", "title": "金乌 bot"}
    await followup.deliver_pending_wake()
    state = read_bot_state(service)
    assert state["materialized"] == 1 and state["record_present"] == 1

    task = create(service)
    user_comment(service, task)
    codex._threads.pop(codex.bot_id, None)
    await followup.deliver_pending_wake()
    assert read_bot_state(service)["paused"] == 1
    assert codex.turns == []

    # POST /api/bot/enable delivers the backlog without a user message.
    bot_service.write_bot_state(service, paused=0)
    await followup.deliver_pending_wake()
    assert read_bot_state(service)["paused"] == 0
    assert len(codex.turns) == 1
    assert task["code"] in codex.turns[0]["text"]


# ---------------------------------------------------------------------------
# HTTP surface
# ---------------------------------------------------------------------------


@pytest.fixture
def client(service, thread, monkeypatch):
    dispatcher = Dispatcher(service)

    async def get_dispatcher():
        return dispatcher

    monkeypatch.setattr(tasks_api, "get_dispatcher", get_dispatcher)
    fake = FakeBotCodex(service.base)
    monkeypatch.setattr(bot_api, "codex_runtime_service", lambda: fake)
    app = Starlette(routes=bot_api.BOT_ROUTES)
    return TestClient(app), fake


def test_bot_http_contract(client, service, thread):
    http, fake = client
    info = http.get("/api/bot")
    assert info.status_code == 200
    assert info.headers["cache-control"] == "no-store"
    bot = info.json()["bot"]
    assert bot["thread_id"] == bot_thread_id(service.base)
    assert bot["kind"] == "bot"
    assert bot["title"] == "金乌 bot"
    assert bot["status"] == "idle"
    assert bot["has_conversation"] is False
    assert bot["paused"] is False

    fake._threads[fake.bot_id] = {"kind": "bot", "title": "金乌 bot", "createdAt": 2.0}
    bot = http.get("/api/bot").json()["bot"]
    assert bot["has_conversation"] is True

    task = create(service)
    service.mutate(
        task["id"],
        "complete",
        {"expected_revision": task["revision"], "conclusion": "已完成"},
        key(),
    )
    overview = http.get("/api/bot/overview").json()
    assert overview["workspace_revision"] >= 1
    assert overview["tasks"][0]["id"] == task["id"]
    assert overview["deliverables"][0]["code"] == task["code"]
    assert overview["deliverables"][0]["result"]["conclusion"] == "已完成"
    assert overview["bot"]["thread_id"] == bot_thread_id(service.base)

    enabled = http.post("/api/bot/enable")
    assert enabled.status_code == 200
    assert enabled.json()["bot"]["paused"] is False


def test_bot_overview_deliverables_only_with_results(client, service):
    http, _ = client
    create(service)
    deliverables = http.get("/api/bot/overview").json()["deliverables"]
    assert deliverables == []


def test_bot_conversation_history_new_activate_and_delete(client, service):
    http, fake = client
    bot_id = fake.bot_id

    # Seed an active bot conversation with user + assistant messages
    fake._threads[bot_id] = {
        "threadId": bot_id,
        "kind": "bot",
        "title": "金乌 bot",
        "createdAt": 100.0,
        "updatedAt": 105.0,
    }
    fake._messages[bot_id] = [
        {"type": "human", "content": "整理本周耀斑观测任务"},
        {"type": "ai", "content": "好的，已经整理好 3 项任务。"},
    ]
    bot_service.write_bot_state(service, materialized=1, record_present=1, paused=0)

    listed = http.get("/api/bot/conversations")
    assert listed.status_code == 200
    body = listed.json()
    assert body["active_thread_id"] == bot_id
    assert len(body["conversations"]) == 1
    assert body["conversations"][0]["is_current"] is True
    assert body["conversations"][0]["title"] == "整理本周耀斑观测任务"
    assert body["conversations"][0]["message_count"] == 2

    # Starting a new conversation archives the current one without pausing the bot
    created = http.post("/api/bot/conversations/new")
    assert created.status_code == 200
    created_body = created.json()
    assert created_body["bot"]["has_conversation"] is False
    assert created_body["bot"]["paused"] is False
    archived = created_body["archived"]
    assert archived is not None
    assert archived["thread_id"] != bot_id
    assert archived["is_current"] is False
    assert archived["title"] == "整理本周耀斑观测任务"
    assert fake._messages[archived["thread_id"]][0]["content"] == "整理本周耀斑观测任务"
    assert bot_id not in fake._threads
    state = bot_service.read_bot_state(service)
    assert state["paused"] == 0
    assert state["materialized"] == 0
    assert state["record_present"] == 0

    # Follow-up pass must NOT interpret the reset as user deletion / pause
    assert followup._plan_pass(service, fake, bot_id) is None
    assert bot_service.read_bot_state(service)["paused"] == 0

    # Seed a second conversation, then activate the first archived one
    fake._threads[bot_id] = {
        "threadId": bot_id,
        "kind": "bot",
        "title": "金乌 bot",
        "createdAt": 200.0,
        "updatedAt": 205.0,
    }
    fake._messages[bot_id] = [{"type": "human", "content": "第二轮讨论"}]
    activated = http.post(f"/api/bot/conversations/{archived['thread_id']}/activate")
    assert activated.status_code == 200
    assert fake._messages[bot_id][0]["content"] == "整理本周耀斑观测任务"
    convs = activated.json()["conversations"]
    assert len(convs) == 2
    assert convs[0]["is_current"] is True
    assert convs[0]["title"] == "整理本周耀斑观测任务"
    second_archived = convs[1]
    assert second_archived["is_current"] is False
    assert second_archived["title"] == "第二轮讨论"

    # Cannot delete the active bot conversation via the history delete endpoint
    bad_del = http.delete(f"/api/bot/conversations/{bot_id}")
    assert bad_del.status_code == 400

    # Deleting an archived bot conversation removes it cleanly without pausing
    ok_del = http.delete(f"/api/bot/conversations/{second_archived['thread_id']}")
    assert ok_del.status_code == 200
    assert ok_del.json()["deleted"] is True
    assert len(ok_del.json()["conversations"]) == 1
    assert bot_service.read_bot_state(service)["paused"] == 0


# ---------------------------------------------------------------------------
# Runtime integration points
# ---------------------------------------------------------------------------


def test_thread_list_rows_expose_kind(tmp_path):
    from jw.codex_runtime.service import CodexRuntimeService

    runtime = CodexRuntimeService(state_dir=tmp_path / "state")
    runtime._threads["a"] = {"codexThreadId": "x", "createdAt": 1.0}
    runtime._threads["b"] = {
        "codexThreadId": "y",
        "kind": "bot",
        "title": "金乌 bot",
        "createdAt": 2.0,
    }
    runtime._threads["c"] = {"codexThreadId": "z", "kind": "cron", "createdAt": 3.0}
    rows = runtime.list_threads(limit=10)
    by_id = {row["id"]: row for row in rows}
    assert by_id["a"]["kind"] == "chat"
    assert by_id["b"]["kind"] == "bot"
    assert "c" not in by_id
    runtime._save_state()
    payload = json.loads((tmp_path / "state" / "runtime-state.json").read_text())
    assert payload["active_turns"] == {}


def test_runtime_thread_rows_from_file(tmp_path, monkeypatch):
    from jw.codex_runtime.service import CodexRuntimeService, runtime_thread_rows

    state_dir = tmp_path / "state"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    runtime = CodexRuntimeService(state_dir=state_dir)
    runtime._threads["chat-1"] = {
        "codexThreadId": "x",
        "cwd": "/tmp/w",
        "createdAt": 1.0,
    }
    runtime._threads["bot-1"] = {
        "codexThreadId": "y",
        "kind": "bot",
        "cwd": "/tmp/b",
        "createdAt": 2.0,
    }
    runtime._threads["cron-1"] = {
        "codexThreadId": "z",
        "kind": "cron",
        "createdAt": 3.0,
    }
    runtime._active_turns["bot-1"] = "t1"
    runtime._save_state()
    rows = runtime_thread_rows(state_dir)
    by_id = {row["id"]: row for row in rows}
    assert by_id["chat-1"]["status"] == "idle"
    assert by_id["bot-1"]["status"] == "busy"
    assert "cron-1" not in by_id
    assert by_id["chat-1"]["kind"] == "chat"


def test_bot_role_context_injected_for_bot_thread(base, service):
    from jw.codex_runtime.hook import _runtime_context

    binding = bot_service.ensure_bot_binding(service.base)
    text = _runtime_context(Path(binding.workspace))
    assert "jinwu_bot_role" in text
    assert "jw_bot_task_create" in text
    assert "[金乌任务动态]" in text
    other = ensure_thread_workspace(str(uuid.uuid4()), service.base)
    assert "jinwu_bot_role" not in _runtime_context(Path(other.workspace))


async def test_bot_mcp_tools_bound_to_bot_thread(service, thread, monkeypatch):
    from mcp.shared.memory import create_connected_server_and_client_session

    from jw.codex_runtime import mcp_bridge
    from jw.codex_runtime.service import CodexRuntimeService

    tools = await mcp_bridge.mcp.list_tools()
    names = {tool.name for tool in tools}
    expected = {
        "jw_bot_tasks",
        "jw_bot_task",
        "jw_bot_conversations",
        "jw_bot_task_create",
        "jw_bot_task_dispatch",
        "jw_bot_task_comment",
        "jw_bot_task_close",
        "jw_bot_task_cancel",
    }
    assert expected <= names
    for tool in tools:
        if tool.name.startswith("jw_bot_"):
            assert "ctx" not in tool.inputSchema["properties"]

    state_dir = Path(service.base) / "runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    runtime = CodexRuntimeService(state_dir=state_dir)
    bot_id = bot_thread_id(service.base)
    runtime._threads[bot_id] = {"codexThreadId": "native-bot"}
    runtime._threads[thread.thread_id] = {"codexThreadId": "native-worker"}
    runtime._save_state()
    monkeypatch.setattr("jw.codex_runtime.mcp_bridge.WORKSPACE_ROOT", str(service.base))

    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
        arguments = {
            "title": "桥接任务",
            "mutation_id": key(),
            "description": "",
            "priority": "normal",
        }
        for meta in (None, {}, {"threadId": "native-worker"}, {"threadId": "x"}):
            response = await client.call_tool(
                "jw_bot_task_create", arguments, meta=meta
            )
            payload = json.loads(response.content[0].text)
            assert payload["error"]["code"] == "workspace_mismatch"
        response = await client.call_tool(
            "jw_bot_task_create", arguments, meta={"threadId": "native-bot"}
        )
        payload = json.loads(response.content[0].text)
        assert payload["task"]["created_by"]["kind"] == "bot"
        task_id = payload["task"]["id"]

        listed = await client.call_tool(
            "jw_bot_tasks", {}, meta={"threadId": "native-bot"}
        )
        items = json.loads(listed.content[0].text)["items"]
        assert [t["id"] for t in items] == [task_id]
        detail = await client.call_tool(
            "jw_bot_task", {"task_id": task_id}, meta={"threadId": "native-bot"}
        )
        assert json.loads(detail.content[0].text)["task"]["id"] == task_id
    assert service.get(task_id)["task"]["created_by"]["thread_id"] == bot_id


async def test_followup_wake_cooldown_per_task(service, patched_followup, monkeypatch):
    task = create(service)
    await followup.deliver_pending_wake()  # baseline pass
    user_comment(service, task, "第一次")
    await followup.deliver_pending_wake()
    assert len(patched_followup.turns) == 1
    user_comment(service, task, "紧接着的新事件")
    await followup.deliver_pending_wake()
    # The task was woken seconds ago: hold the new events, no second turn.
    assert len(patched_followup.turns) == 1
    other = create(service, "另一个任务")
    user_comment(service, other, "别的任务不受冷却影响")
    await followup.deliver_pending_wake()
    assert len(patched_followup.turns) == 2
    assert other["code"] in patched_followup.turns[1]["text"]

    monkeypatch.setattr(followup, "_WAKE_COOLDOWN_SECONDS", 0.0)
    await followup.deliver_pending_wake()
    assert len(patched_followup.turns) == 3
    assert task["code"] in patched_followup.turns[2]["text"]


def test_codex_service_honors_runtime_state_dir(tmp_path, monkeypatch):
    from jw.codex_runtime.service import CodexRuntimeService

    isolated = tmp_path / "isolated-runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(isolated))
    runtime = CodexRuntimeService()
    assert runtime.state_dir == isolated
    explicit = tmp_path / "explicit"
    assert CodexRuntimeService(state_dir=explicit).state_dir == explicit


def test_mcp_overrides_pass_workspace_root_to_bridge(tmp_path, monkeypatch):
    from jw.codex_runtime.jw_integrations import jw_mcp_config_overrides

    workspace = tmp_path / "ws"
    workspace.mkdir()
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(workspace))
    overrides = jw_mcp_config_overrides(state_dir=tmp_path / "state")
    joined = " ".join(overrides)
    assert (
        "mcp_servers.jw.env.JW_WORKSPACE_DIR=" + json.dumps(str(workspace.resolve()))
        in joined
    )
    monkeypatch.delenv("JW_WORKSPACE_DIR")
    overrides = jw_mcp_config_overrides(state_dir=tmp_path / "state")
    joined = " ".join(overrides)
    assert 'mcp_servers.jw.env.JW_WORKSPACE_DIR="' in joined
