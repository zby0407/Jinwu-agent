"""Tests for 3-layer Codex runtime memory integration, hooks, queue, MCP tools, and bot memory."""

from __future__ import annotations

import json
import time
import uuid
from pathlib import Path
from types import SimpleNamespace

import pytest

from jw.bot import swarm as bot_swarm, tools as bot_tools
from jw.bot.service import bot_actor, bot_thread_id
from jw.codex_runtime import hook, mcp_bridge, memory_worker_runner, research_control
from jw.codex_runtime.jw_integrations import sync_jw_hooks
from jw.codex_runtime.service import CodexRuntimeService
from jw.memory import codex_agent, runtime, scheduler
from jw.workspaces import ensure_thread_workspace


@pytest.fixture(autouse=True)
def _isolate_memory_env(tmp_path, monkeypatch):
    mem_dir = tmp_path / "memories"
    queue_path = tmp_path / "memory-maintenance.sqlite3"
    worker_state = tmp_path / "worker-state"
    monkeypatch.setenv("JW_MEMORIES_DIR", str(mem_dir))
    monkeypatch.setenv("JW_MEMORY_QUEUE", str(queue_path))
    monkeypatch.setattr(mcp_bridge, "MEMORIES_DIR", mem_dir)
    monkeypatch.setattr(memory_worker_runner, "_STATE_DIR", worker_state)
    return mem_dir


# ---------------------------------------------------------------------------
# 1. BUG-01: codex_agent thread/start MCP server config regression tests
# ---------------------------------------------------------------------------


def test_disabled_mcp_servers_preserves_transport_and_drops_invalid_entries():
    inherited = {
        "config": {
            "mcp_servers": {
                "jw": {
                    "command": "/usr/bin/python3",
                    "args": ["-m", "jw.codex_runtime.mcp_bridge"],
                    "url": None,
                    "enabled": True,
                },
                "remote": {
                    "url": "https://mcp.example.test",
                    "command": None,
                },
                "broken_no_transport": {"enabled": True},
                "empty_dict": {},
            }
        }
    }
    disabled = codex_agent._disabled_mcp_servers(inherited)
    assert disabled == {
        "jw": {
            "command": "/usr/bin/python3",
            "args": ["-m", "jw.codex_runtime.mcp_bridge"],
            "enabled": False,
        },
        "remote": {
            "url": "https://mcp.example.test",
            "enabled": False,
        },
    }
    assert "broken_no_transport" not in disabled
    assert "empty_dict" not in disabled
    assert codex_agent._disabled_mcp_servers({"config": {"mcp_servers": {}}}) == {}


@pytest.mark.asyncio
async def test_execute_agent_omits_mcp_servers_when_none_have_valid_transport(
    monkeypatch, tmp_path
):
    captured_requests: list[tuple[str, dict]] = []

    class _EmptyConfigClient:
        def __init__(self, *_args):
            self.notification = None
            self.server_request = None
            self.close_handler = None

        def on_notification(self, cb):
            self.notification = cb

        def on_server_request(self, cb):
            self.server_request = cb

        def on_close(self, cb):
            self.close_handler = cb

        async def connect(self):
            return None

        async def close(self):
            return None

        async def request(self, method, params):
            captured_requests.append((method, params))
            if method == "config/read":
                return {"config": {"mcp_servers": {"jw": {}}}}
            if method == "thread/start":
                return {"thread": {"id": "t-1"}}
            if method == "turn/start":
                await self.notification(
                    "item/completed",
                    {
                        "threadId": "t-1",
                        "item": {"type": "agentMessage", "text": "ok"},
                    },
                )
                await self.notification(
                    "turn/completed",
                    {
                        "threadId": "t-1",
                        "turn": {"id": "turn-1", "status": "completed"},
                    },
                )
                return {"turn": {"id": "turn-1"}}
            return {}

    monkeypatch.setattr(codex_agent, "build_agent", lambda _job: ("sys", {}, None))
    monkeypatch.setattr(
        codex_agent,
        "get_effective_config",
        lambda: SimpleNamespace(
            auxiliary_provider=None,
            auxiliary_model=None,
            provider="openai",
            model="test",
        ),
    )
    monkeypatch.setattr(
        "jw.codex_runtime.client.CodexAppServerClient", _EmptyConfigClient
    )

    class _Proc:
        async def ensure_started(self):
            return "ws://local", "tok", False

    monkeypatch.setattr(
        "jw.codex_runtime.service.codex_runtime_service",
        lambda: SimpleNamespace(process=_Proc()),
    )
    monkeypatch.setattr("jw.codex_runtime.service.map_jw_model", lambda *_a: None)

    out = await codex_agent.execute_agent(
        {"workspace_dir": str(tmp_path), "prompt": "p"}
    )
    assert out == "ok"
    start_params = dict(captured_requests)["thread/start"]
    assert "mcp_servers" not in start_params["config"]


# ---------------------------------------------------------------------------
# 2. BUG-05: Incremental rollout slicing & injected XML block stripping
# ---------------------------------------------------------------------------


def _jsonl_msg(role: str, text: str) -> str:
    return json.dumps(
        {
            "type": "response_item",
            "payload": {
                "type": "message",
                "role": role,
                "content": [{"type": "input_text", "text": text}],
            },
        },
        ensure_ascii=False,
    )


def test_memory_worker_runner_strips_injected_tags_and_slices_incrementally(
    tmp_path, monkeypatch
):
    transcript = tmp_path / "rollout.jsonl"
    turn1_lines = [
        _jsonl_msg(
            "user",
            "<runtime_context>\nsecret runtime boilerplate\n</runtime_context>\n"
            "<memory_instructions>instructions</memory_instructions>\n"
            "<observation_memory>obs index</observation_memory>\n"
            "<profile_memory>profile data</profile_memory>\n"
            "<memory-context>recalled fence</memory-context>\n"
            '<knowledge_context>{"entries":[]}</knowledge_context>\n'
            "第一轮真实用户问题：请用 AR-disjoint 划分验证耀斑模型。",
        ),
        _jsonl_msg("assistant", "好的，第一轮已采用 AR-disjoint 划分。"),
    ]
    transcript.write_text("\n".join(turn1_lines) + "\n", encoding="utf-8")

    captured_runs: list[dict] = []

    def fake_run_blocking(context, **kwargs):
        captured_runs.append(
            {
                "trajectory": list(context.trajectory),
                "kwargs": dict(kwargs),
                "source_agent": context.source_agent,
            }
        )
        return {"status": "ok", "error": None}

    monkeypatch.setattr("jw.memory.runtime.run_worker_blocking", fake_run_blocking)

    res1 = memory_worker_runner.run_memory_worker(
        transcript_path=str(transcript),
        workspace=str(tmp_path),
        source_type="turn",
        source_agent="jinwu-bot",
        session_id="sess-inc-1",
        agent_context="bot",
        bot_id="jinwu",
    )
    assert res1["status"] == "ok"
    assert len(captured_runs) == 1
    first_texts = [m["content"] for m in captured_runs[0]["trajectory"]]
    assert any("第一轮真实用户问题" in t for t in first_texts)
    for forbidden in (
        "<runtime_context>",
        "<memory_instructions>",
        "<observation_memory>",
        "<profile_memory>",
        "<memory-context>",
        "<knowledge_context>",
    ):
        assert all(forbidden not in t for t in first_texts)
    assert captured_runs[0]["kwargs"]["agent_context"] == "bot"
    assert captured_runs[0]["kwargs"]["bot_id"] == "jinwu"

    # Append Turn 2 -> runner must process ONLY Turn 2 (incremental cursor), never Turn 1!
    turn2_lines = [
        _jsonl_msg("user", "第二轮新需求：以后优先采用 SWE-2.1 执行实验。"),
        _jsonl_msg("assistant", "已记住，后续实验默认使用 SWE-2.1。"),
    ]
    with transcript.open("a", encoding="utf-8") as handle:
        handle.write("\n".join(turn2_lines) + "\n")

    res2 = memory_worker_runner.run_memory_worker(
        transcript_path=str(transcript),
        workspace=str(tmp_path),
        source_type="turn",
        source_agent="jinwu-bot",
        session_id="sess-inc-1",
        agent_context="bot",
        bot_id="jinwu",
    )
    assert res2["status"] == "ok"
    assert len(captured_runs) == 2
    second_texts = [m["content"] for m in captured_runs[1]["trajectory"]]
    assert any("第二轮新需求" in t for t in second_texts)
    assert all("第一轮真实用户问题" not in t for t in second_texts)


def test_parse_codex_transcript_without_cursor_slices_only_latest_turn(tmp_path):
    transcript = tmp_path / "long-rollout.jsonl"
    lines = [
        _jsonl_msg("user", "Turn 1 ancient message"),
        _jsonl_msg("assistant", "Turn 1 ancient reply"),
        _jsonl_msg("user", "Turn 2 middle message"),
        _jsonl_msg("assistant", "Turn 2 middle reply"),
        _jsonl_msg("user", "Turn 3 latest user request"),
        _jsonl_msg("assistant", "Turn 3 latest reply"),
    ]
    transcript.write_text("\n".join(lines) + "\n", encoding="utf-8")

    traj = memory_worker_runner.parse_codex_transcript(transcript, source_type="turn")
    joined = "\n".join(item.get("content", "") for item in traj)
    assert "Turn 3 latest user request" in joined
    assert "Turn 3 latest reply" in joined
    assert "Turn 1 ancient message" not in joined
    assert "Turn 2 middle message" not in joined


# ---------------------------------------------------------------------------
# 3. Queue reliability: max_attempts, lease recovery, pruning, scoped linker
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_runtime_queue_enforces_max_attempts_and_terminal_failed(
    tmp_path, monkeypatch
):
    monkeypatch.setenv("JW_MEMORY_MAX_ATTEMPTS", "2")

    async def always_fail(_job):
        raise RuntimeError("boom")

    monkeypatch.setattr(codex_agent, "execute_agent", always_fail)
    run = runtime.enqueue(
        {
            "kind": "worker",
            "memory_dir": str(tmp_path / "memories"),
            "workspace_dir": str(tmp_path),
            "project_id": "P-test",
            "source_type": "turn",
            "source_agent": "JW",
            "session_id": "s1",
            "trajectory_digest": "d1",
            "prompt": "test",
        },
        key="retry-cap-test",
        max_attempts=2,
    )

    # Attempt 1 -> status='error', backoff set
    assert await runtime.run_pending() is True
    with runtime.connect() as db:
        row1 = dict(
            db.execute("SELECT * FROM jobs WHERE id=?", (run.run_id,)).fetchone()
        )
        assert row1["status"] == "error"
        assert row1["attempts"] == 1
        assert row1["next_at"] > time.time() - 1
        # Fast-forward backoff to run attempt 2 immediately
        db.execute("UPDATE jobs SET next_at=0 WHERE id=?", (run.run_id,))

    # Attempt 2 -> terminal status='failed'
    assert await runtime.run_pending() is True
    with runtime.connect() as db:
        row2 = dict(
            db.execute("SELECT * FROM jobs WHERE id=?", (run.run_id,)).fetchone()
        )
        assert row2["status"] == "failed"
        assert row2["attempts"] == 2
        assert row2["next_at"] == 0

    # No further retries!
    assert await runtime.run_pending() is False
    stats = runtime.get_queue_stats()
    assert stats["failed"] == 1
    assert stats["pending"] == 0


def test_runtime_queue_lease_recovery_and_pruning(tmp_path):
    mem_dir = tmp_path / "memories"
    now = time.time()
    with runtime.connect() as db:
        # Stale running job with expired lease -> must recover to pending
        db.execute(
            "INSERT INTO jobs(id,payload,status,attempts,next_at,lease,created_at,updated_at,max_attempts) "
            "VALUES (?,?,?,?,?,?,?,?,?)",
            (
                "stale-1",
                json.dumps(
                    {
                        "id": "stale-1",
                        "kind": "worker",
                        "memory_dir": str(mem_dir),
                        "workspace_dir": str(tmp_path),
                    }
                ),
                "running",
                1,
                0,
                now - 10,
                now - 400,
                now - 400,
                5,
            ),
        )
        # Old completed jobs beyond max_keep
        for idx in range(5):
            db.execute(
                "INSERT INTO jobs(id,payload,status,attempts,next_at,lease,created_at,updated_at,max_attempts) "
                "VALUES (?,?,?,?,?,?,?,?,?)",
                (
                    f"done-{idx}",
                    json.dumps({"id": f"done-{idx}", "kind": "worker"}),
                    "ok",
                    1,
                    0,
                    0,
                    now - 100 + idx,
                    now - 100 + idx,
                    5,
                ),
            )
        removed = runtime.prune_jobs(db, max_keep=2, max_age_days=14.0)
        assert removed == 3
        remaining_ok = [
            r["id"]
            for r in db.execute(
                "SELECT id FROM jobs WHERE status='ok' ORDER BY updated_at"
            ).fetchall()
        ]
        assert remaining_ok == ["done-3", "done-4"]

    claimed = runtime._claim()
    assert claimed is not None
    assert claimed["id"] == "stale-1"
    assert claimed["attempts"] == 2
    with runtime.connect() as db:
        row = db.execute("SELECT lease FROM jobs WHERE id='stale-1'").fetchone()
        # Default lease is 300s (not 3700s!)
        assert row["lease"] - time.time() <= 310


def test_runtime_scoped_follow_up_ignores_other_project_observations(
    tmp_path, monkeypatch
):
    mem_dir = tmp_path / "memories"
    proj_a_dir = mem_dir / "observations" / "projects" / "P-proj-a"
    proj_b_dir = mem_dir / "observations" / "projects" / "P-proj-b"
    proj_a_dir.mkdir(parents=True)
    proj_b_dir.mkdir(parents=True)

    def write_obs(folder: Path, obs_id: str, proj: str) -> None:
        (folder / f"{obs_id}.md").write_text(
            f"---\nid: {obs_id}\ncreated_at: 2026-12-30T00:00:00Z\n"
            f"summary: obs {obs_id}\nmemory_type: procedural\nscope: project\n"
            f"project_id: {proj}\nsource:\n  type: turn\n  session_id: s\n  agent: JW\n"
            "---\n\n## Observation\n\nBody.\n\n## Why It Matters\n\nMatters.\n",
            encoding="utf-8",
        )

    # Snapshot before job A runs (empty)
    before = runtime._snapshot_scoped_observations(mem_dir, project_id="P-proj-a")
    assert before == set()

    # While job A runs, both Project A and unrelated Project B write observations
    write_obs(proj_a_dir, "O-aaaaaaaaaaaaaaaa", "P-proj-a")
    write_obs(proj_b_dir, "O-bbbbbbbbbbbbbbbb", "P-proj-b")

    linked_batches: list[scheduler.ObservationLinkerContext] = []
    monkeypatch.setattr(
        runtime, "enqueue_linker", lambda ctx, **kw: linked_batches.append(ctx)
    )
    monkeypatch.setattr(runtime, "_maybe_trigger_consolidation", lambda _job: None)

    runtime._follow_up(
        {
            "id": "job-a",
            "kind": "worker",
            "status": "ok",
            "memory_dir": str(mem_dir),
            "workspace_dir": str(tmp_path),
            "project_id": "P-proj-a",
            "before_observations": sorted(before),
        }
    )

    assert len(linked_batches) == 1
    assert linked_batches[0].project_id == "P-proj-a"
    assert linked_batches[0].observation_ids == ("O-aaaaaaaaaaaaaaaa",)


def test_runtime_avoids_duplicate_linker_when_scheduler_owns_hook(
    tmp_path, monkeypatch
):
    mem_dir = tmp_path / "memories"
    proj_dir = mem_dir / "observations" / "projects" / "P-proj-dup"
    proj_dir.mkdir(parents=True)
    (proj_dir / "O-1111111111111111.md").write_text(
        "---\nid: O-1111111111111111\ncreated_at: 2026-12-30T00:00:00Z\n"
        "summary: test\nmemory_type: procedural\nscope: project\n"
        "project_id: P-proj-dup\nsource:\n  type: turn\n  session_id: s\n  agent: JW\n"
        "---\n\n## Observation\n\nBody.\n\n## Why It Matters\n\nMatters.\n",
        encoding="utf-8",
    )

    linked: list = []
    monkeypatch.setattr(runtime, "enqueue_linker", lambda ctx, **kw: linked.append(ctx))
    monkeypatch.setattr(runtime, "_maybe_trigger_consolidation", lambda _job: None)

    job_id = "job-with-scheduler"
    runtime._hooks[job_id] = (
        SimpleNamespace(on_finished=lambda _r: None),
        SimpleNamespace(),
    )
    try:
        runtime._follow_up(
            {
                "id": job_id,
                "kind": "worker",
                "status": "ok",
                "memory_dir": str(mem_dir),
                "workspace_dir": str(tmp_path),
                "project_id": "P-proj-dup",
                "before_observations": [],
                "external_linker_scheduler": True,
            }
        )
    finally:
        runtime._hooks.pop(job_id, None)

    assert linked == []


# ---------------------------------------------------------------------------
# 4. Hooks: additionalContextLimit=24000, 金乌 bot, specialists, review/clarify
# ---------------------------------------------------------------------------


def test_sync_jw_hooks_reserves_space_for_expert_contract(tmp_path):
    hooks_path = sync_jw_hooks(tmp_path)
    data = json.loads(hooks_path.read_text(encoding="utf-8"))
    for event_name in ("SessionStart", "UserPromptSubmit", "SubagentStart"):
        entries = data["hooks"][event_name]
        expected = 100000 if event_name == "SubagentStart" else 24000
        assert entries[0]["hooks"][0]["additionalContextLimit"] == expected


def test_bot_hooks_allow_memory_injection_tools_notification_and_stop(
    tmp_path, monkeypatch
):
    state_dir = tmp_path / "runtime-state"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    bot_tid = bot_thread_id(tmp_path)
    binding = ensure_thread_workspace(bot_tid, tmp_path, first_request="金乌 bot")
    ws = Path(binding.workspace)

    # Seed Global profile + Bot profile
    mem_dir = Path(mcp_bridge.MEMORIES_DIR)
    (mem_dir / "profile").mkdir(parents=True, exist_ok=True)
    (mem_dir / "profile" / "USER_PROFILE.md").write_text(
        "# User Profile\n- Prefer SWE-2.1 for flare experiments\n", encoding="utf-8"
    )
    (mem_dir / "profile" / "bots" / "jinwu").mkdir(parents=True, exist_ok=True)
    (mem_dir / "profile" / "bots" / "jinwu" / "BOT_MEMORY.md").write_text(
        "# 金乌 Bot Memory\n- Always verify AR-disjoint split in swarm proposals\n",
        encoding="utf-8",
    )

    # Normal bot user turn
    research_control.save_scope(
        state_dir, ws, {}, thread_id=bot_tid, session_id="bot-sess-1"
    )
    ctx = hook._handle(
        {
            "hook_event_name": "UserPromptSubmit",
            "cwd": str(ws),
            "session_id": "bot-sess-1",
            "prompt": "帮我发起耀斑研究集群",
        }
    )["hookSpecificOutput"]["additionalContext"]
    assert "<jinwu_bot_role>" in ctx
    assert "<memory_instructions>" in ctx
    assert 'scope="bot"' in ctx
    assert "SWE-2.1" in ctx or "BOT_MEMORY" in ctx

    # PreToolUse allows jw_memory_* for bot, still denies Bash
    for tool_name in (
        "mcp__jw__jw_memory_search",
        "mcp__jw__jw_memory_record",
        "mcp__jw__jw_memory_update",
        "mcp__jw__jw_memory_invalidate",
        "mcp__jw__jw_memory_history",
        "mcp__jw__jw_memory_profile_read",
        "mcp__jw__jw_memory_profile_update",
    ):
        res = hook._pretool_result(
            {
                "cwd": str(ws),
                "session_id": "bot-sess-1",
                "tool_name": tool_name,
                "tool_input": {"query": "test"} if "search" in tool_name else {},
            }
        )
        out = res["hookSpecificOutput"]
        assert out["permissionDecision"] == "allow", tool_name
        assert out["updatedInput"]["bot_id"] == "jinwu"
        if tool_name == "mcp__jw__jw_memory_record":
            assert out["updatedInput"]["agent_context"] == "bot"
            assert out["updatedInput"]["scope"] == "bot"

    bash_res = hook._pretool_result(
        {
            "cwd": str(ws),
            "session_id": "bot-sess-1",
            "tool_name": "Bash",
            "tool_input": {"command": "echo hi"},
        }
    )
    assert bash_res["hookSpecificOutput"]["permissionDecision"] == "deny"

    # Stop launches memory worker for normal bot turn with agent_context="bot"
    launched: list[dict] = []
    monkeypatch.setattr(
        hook,
        "_launch_memory_worker",
        lambda payload, **kw: launched.append({"payload": payload, **kw}),
    )
    hook._handle(
        {
            "hook_event_name": "Stop",
            "cwd": str(ws),
            "session_id": "bot-sess-1",
            "transcript_path": str(tmp_path / "t.jsonl"),
        }
    )

    # Notification wake turn STILL allows jw_memory_* for bot AND launches Stop worker!
    notif_scope = {"mode": "notification", "thread_id": bot_tid, "research": False}
    research_control.save_scope(
        state_dir, ws, notif_scope, thread_id=bot_tid, session_id="bot-sess-notif"
    )
    notif_rec = hook._pretool_result(
        {
            "cwd": str(ws),
            "session_id": "bot-sess-notif",
            "tool_name": "mcp__jw__jw_memory_record",
            "tool_input": {"summary": "lesson"},
        }
    )
    assert notif_rec["hookSpecificOutput"]["permissionDecision"] == "allow"

    hook._handle(
        {
            "hook_event_name": "Stop",
            "cwd": str(ws),
            "session_id": "bot-sess-notif",
            "transcript_path": str(tmp_path / "t2.jsonl"),
        }
    )
    assert len(launched) == 2
    assert all(
        item["agent_context"] == "bot" and item["bot_id"] == "jinwu"
        for item in launched
    )


def test_review_and_clarify_inject_readonly_memory_and_gate_writes(
    tmp_path, monkeypatch
):
    state_dir = tmp_path / "runtime-state"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    binding = ensure_thread_workspace(
        "rev-thread", tmp_path, first_request="只读复核实验"
    )
    ws = Path(binding.workspace)

    mem_dir = Path(mcp_bridge.MEMORIES_DIR)
    (mem_dir / "profile").mkdir(parents=True, exist_ok=True)
    (mem_dir / "profile" / "RESEARCH_TASTE.md").write_text(
        "# Research Taste\n- Always verify leakage-free chronological split\n",
        encoding="utf-8",
    )

    for mode in ("clarify", "review"):
        scope = {
            "mode": mode,
            "thread_id": f"{mode}-thread",
            "research": True,
            "goal": "复核耀斑结果",
            "request": "只读复核",
            "inputs": [],
        }
        sid = f"sess-{mode}"
        research_control.save_scope(
            state_dir, ws, scope, thread_id=f"{mode}-thread", session_id=sid
        )
        ctx = hook._handle(
            {
                "hook_event_name": "UserPromptSubmit",
                "cwd": str(ws),
                "session_id": sid,
                "prompt": "只读复核耀斑模型",
            }
        )["hookSpecificOutput"]["additionalContext"]
        assert "<memory_instructions>" in ctx
        assert "READ-ONLY" in ctx

    # In review mode: jw_memory_search allowed, jw_memory_record denied!
    rev_read = hook._pretool_result(
        {
            "cwd": str(ws),
            "session_id": "sess-review",
            "tool_name": "mcp__jw__jw_memory_search",
            "tool_input": {"query": "leakage"},
        }
    )
    assert rev_read["hookSpecificOutput"]["permissionDecision"] == "allow"

    rev_write = hook._pretool_result(
        {
            "cwd": str(ws),
            "session_id": "sess-review",
            "tool_name": "mcp__jw__jw_memory_record",
            "tool_input": {"summary": "no writes"},
        }
    )
    assert rev_write["hookSpecificOutput"]["permissionDecision"] == "deny"

    # In clarify mode: all tools remain denied
    clarify_read = hook._pretool_result(
        {
            "cwd": str(ws),
            "session_id": "sess-clarify",
            "tool_name": "mcp__jw__jw_memory_search",
            "tool_input": {"query": "leakage"},
        }
    )
    assert clarify_read["hookSpecificOutput"]["permissionDecision"] == "deny"


def test_subagent_guardrails_block_bot_scope_and_allow_producer_specialists(tmp_path):
    # Producer solar specialist can read & record project memory
    solar_rec = hook._pretool_result(
        {
            "agent_type": "solar-data",
            "cwd": str(tmp_path),
            "tool_name": "mcp__jw__jw_memory_record",
            "tool_input": {"summary": "feature alignment rule"},
        }
    )
    assert solar_rec["hookSpecificOutput"]["permissionDecision"] == "allow"
    assert (
        solar_rec["hookSpecificOutput"]["updatedInput"]["agent_context"] == "subagent"
    )
    assert solar_rec["hookSpecificOutput"]["updatedInput"]["scope"] == "project"

    # Subagent attempting scope="bot" is hard-denied by PreToolUse guardrail
    bot_write = hook._pretool_result(
        {
            "agent_type": "solar-data",
            "cwd": str(tmp_path),
            "tool_name": "mcp__jw__jw_memory_record",
            "tool_input": {"summary": "sneaky bot write", "scope": "bot"},
        }
    )
    assert bot_write["hookSpecificOutput"]["permissionDecision"] == "deny"

    # Read-only solar-evidence allows jw_memory_history, denies jw_memory_record
    ev_read = hook._pretool_result(
        {
            "agent_type": "solar-evidence",
            "cwd": str(tmp_path),
            "tool_name": "mcp__jw__jw_memory_history",
            "tool_input": {},
        }
    )
    assert ev_read["hookSpecificOutput"]["permissionDecision"] == "allow"
    ev_write = hook._pretool_result(
        {
            "agent_type": "solar-evidence",
            "cwd": str(tmp_path),
            "tool_name": "mcp__jw__jw_memory_record",
            "tool_input": {"summary": "x"},
        }
    )
    assert ev_write["hookSpecificOutput"]["permissionDecision"] == "deny"

    # critic-agent receives empty memory context (closed-contract blind audit)
    assert hook._memory_context(tmp_path, "critic-agent", "audit", "subagent") == ""


# ---------------------------------------------------------------------------
# 5. Pre-compaction flush & /info memory (service.py)
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_compact_thread_flushes_pre_compaction_memory_before_rpc(
    tmp_path, monkeypatch
):
    service = CodexRuntimeService(state_dir=tmp_path / "codex-state")
    ws = tmp_path / "proj"
    ws.mkdir()
    tid = "thread-compact-1"
    service._threads[tid] = {
        "codexThreadId": "codex-t-1",
        "cwd": str(ws),
        "kind": "bot",
    }
    service._loaded_codex_threads.add("codex-t-1")
    service._messages[tid] = [
        {"type": "human", "content": "以后所有耀斑任务先验证数据泄漏再训练"},
        {"type": "ai", "content": "收到，我会在派发前写入防泄漏检查要求。"},
    ]

    rpc_calls: list[tuple[str, dict]] = []

    class _FakeClient:
        async def request(self, method, params, timeout=30):
            rpc_calls.append((method, params))
            return {"ok": True}

    async def fake_ensure_client():
        return _FakeClient()

    monkeypatch.setattr(service, "_ensure_client", fake_ensure_client)

    result = await service.compact_thread(tid)
    assert result["started"] is True
    assert result["memoryFlushed"] is True
    assert rpc_calls == [("thread/compact/start", {"threadId": "codex-t-1"})]

    with runtime.connect() as db:
        rows = [dict(r) for r in db.execute("SELECT * FROM jobs").fetchall()]
    assert len(rows) == 1
    payload = json.loads(rows[0]["payload"])
    assert payload["kind"] == "worker"
    assert payload["agent_context"] == "pre_compress"
    assert payload["raw_source_type"] == "pre_compress"
    assert payload["bot_id"] == "jinwu"
    assert "验证数据泄漏" in payload["prompt"]


@pytest.mark.asyncio
async def test_read_info_memory_reports_jinwu_three_layer_stats(tmp_path, monkeypatch):
    service = CodexRuntimeService(state_dir=tmp_path / "codex-state")
    ws = tmp_path / "workspace"
    ws.mkdir()
    service._threads["t-info"] = {"codexThreadId": "c-info", "cwd": str(ws)}

    class _FakeClient:
        async def request(self, method, params, timeout=20):
            assert method == "memory/status"
            return {"v2Ready": True, "v2ConsolidatedThreads": 3}

    async def fake_ensure_client():
        return _FakeClient()

    monkeypatch.setattr(service, "_ensure_client", fake_ensure_client)

    info = await service.read_info("memory", thread_id="t-info")
    assert info["kind"] == "memory"
    assert info["title"] == "记忆状态"
    assert "金乌三层记忆系统" in info["text"]
    assert "Layer 1 · Bot 记忆" in info["text"]
    assert "Layer 2 · 项目记忆" in info["text"]
    assert "Layer 3 · 全局记忆" in info["text"]
    assert "维护队列" in info["text"]
    assert "v2Ready=True" in info["text"]


# ---------------------------------------------------------------------------
# 6. MCP bridge MemoryControls enforcement & guardrails
# ---------------------------------------------------------------------------


def test_mcp_memory_record_respects_controls_and_enqueues_linker(tmp_path, monkeypatch):
    from jw.config.settings import MemoryObservationWriter

    ws = tmp_path / "ws"
    ws.mkdir()
    # Disable agent writes via MemoryControls
    monkeypatch.setattr(
        "jw.config.get_effective_config",
        lambda: SimpleNamespace(
            memory_profile_enabled=True,
            memory_observations_enabled=True,
            memory_observation_writer=MemoryObservationWriter.WORKER,
            memory_workers_enabled=True,
        ),
    )
    blocked = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="procedural",
            summary="should be blocked",
            observation="obs",
            why_it_matters="why",
            workspace=str(ws),
        )
    )
    assert blocked["status"] == "error"
    assert "MemoryControls" in blocked["error"]

    # Re-enable agent writes -> succeeds AND enqueues linker job in isolated queue
    monkeypatch.setattr(
        "jw.config.get_effective_config",
        lambda: SimpleNamespace(
            memory_profile_enabled=True,
            memory_observations_enabled=True,
            memory_observation_writer=MemoryObservationWriter.ALL,
            memory_workers_enabled=True,
        ),
    )
    ok = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="procedural",
            summary="Use AR-disjoint validation for flare models",
            observation="Always group samples by active region ID before splitting.",
            why_it_matters="Prevents temporal and spatial data leakage.",
            workspace=str(ws),
        )
    )
    assert ok["status"] == "ok"
    assert ok["result"]["created"] is True
    with runtime.connect() as db:
        linker_jobs = [
            json.loads(r["payload"])
            for r in db.execute("SELECT payload FROM jobs").fetchall()
        ]
    assert any(
        j["kind"] == "linker" and ok["result"]["observation_id"] in j["observation_ids"]
        for j in linker_jobs
    )

    # Subagent attempting scope="bot" is rejected at MCP layer too
    denied = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="episodic",
            summary="subagent bot attempt",
            observation="should not write bot memory",
            why_it_matters="isolation",
            scope="bot",
            agent_context="subagent",
            workspace=str(ws),
        )
    )
    assert denied["status"] == "error"
    assert "only write to project memory" in denied["error"]


# ---------------------------------------------------------------------------
# 7. codex_agent: BUG-06, BUG-11, bot profile editing & kind="consolidate"
# ---------------------------------------------------------------------------


def test_codex_agent_honors_job_scope_includes_index_and_injects_runtime_all_tools(
    tmp_path,
):
    from jw.memory import (
        MemoryKind,
        MemoryScope,
        MemorySourceType,
        MemoryType,
        record_observation_file,
    )

    mem_dir = Path(mcp_bridge.MEMORIES_DIR)
    ws = tmp_path / "unrelated-dir"
    ws.mkdir()

    # Seed one bot observation and one project observation under explicit IDs
    bot_obs = record_observation_file(
        memory_dir=mem_dir,
        project_id="P-explicit-proj",
        bot_id="jinwu",
        memory_type=MemoryType.PROCEDURAL,
        summary="Bot swarm proposals must cite at least two distinct R# papers",
        observation="Enforce >=2 distinct literature refs in every swarm proposal batch.",
        why_it_matters="Prevents single-paper echo chambers in multi-branch research.",
        scope=MemoryScope.BOT,
        source_type=MemorySourceType.TURN,
        source_session_id="s-seed",
        source_agent="jinwu-bot",
        kind=MemoryKind.HINDSIGHT_RULE,
    )

    job = {
        "kind": "worker",
        "memory_dir": str(mem_dir),
        "workspace_dir": str(ws),
        "project_id": "P-explicit-proj",
        "bot_id": "jinwu",
        "agent_context": "bot",
        "source_type": "turn",
        "source_agent": "jinwu-bot",
        "session_id": "bot-session-42",
        "trajectory_digest": "abc123",
        "prompt": "review bot turn",
    }
    prompt, tools, schema = codex_agent.build_agent(job)
    assert schema is None
    # BUG-11: worker prompt MUST include the priority-ranked observation index!
    assert bot_obs["observation_id"] in prompt
    assert "BOT_MEMORY.md" in prompt

    # All observation & profile tools exist and receive injected runtime scope
    expected_tools = {
        "search_observations",
        "read_memory",
        "record_observation",
        "update_observation",
        "invalidate_observation",
        "memory_history",
        "read_profile",
        "update_profile",
    }
    assert expected_tools.issubset(set(tools.keys()))

    for name in expected_tools:
        prepared = codex_agent._tool_arguments(tools[name], {}, job)
        assert "runtime" in prepared, f"{name} missing runtime injection"
        cfg = prepared["runtime"].config["configurable"]
        assert cfg["jwmemory_project_id"] == "P-explicit-proj"
        assert cfg["jwmemory_bot_id"] == "jinwu"
        assert cfg["jwmemory_agent_context"] == "bot"
        assert cfg["jwmemory_source_session_id"] == "bot-session-42"

    # Bot worker can update BOT_MEMORY.md lazily via update_profile tool
    up_args = codex_agent._tool_arguments(
        tools["update_profile"],
        {
            "scope": "bot",
            "content": "- Always check GPU memory before launching 4+ swarm branches.",
            "mode": "append",
            "reason": "bot operational lesson",
        },
        job,
    )
    up_res = json.loads(tools["update_profile"].invoke(up_args))
    assert up_res["updated"] is True
    bot_profile = mem_dir / "profile" / "bots" / "jinwu" / "BOT_MEMORY.md"
    assert bot_profile.is_file()
    assert "GPU memory" in bot_profile.read_text(encoding="utf-8")

    # Linker tools also honor job["project_id"] and job["bot_id"]
    linker_job = {
        "kind": "linker",
        "memory_dir": str(mem_dir),
        "workspace_dir": str(ws),
        "project_id": "P-explicit-proj",
        "bot_id": "jinwu",
        "observation_ids": [bot_obs["observation_id"]],
        "prompt": "link",
    }
    _lprompt, ltools, _lschema = codex_agent.build_agent(linker_job)
    assert {"search_observations", "read_memory", "link_observations"}.issubset(
        set(ltools.keys())
    )
    l_args = codex_agent._tool_arguments(ltools["link_observations"], {}, linker_job)
    assert (
        l_args["runtime"].config["configurable"]["jwmemory_project_id"]
        == "P-explicit-proj"
    )
    assert l_args["runtime"].config["configurable"]["jwmemory_bot_id"] == "jinwu"


@pytest.mark.asyncio
async def test_consolidation_dreaming_job_executes_and_applies_explicit_ops(
    tmp_path, monkeypatch
):
    from jw.memory import (
        MemoryScope,
        MemorySourceType,
        MemoryType,
        get_memory_history,
        read_observation_file,
        record_observation_file,
    )

    mem_dir = Path(mcp_bridge.MEMORIES_DIR)
    ws = tmp_path / "proj"
    ws.mkdir()
    pid = "P-dream-test"

    o1 = record_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        memory_type=MemoryType.PROCEDURAL,
        summary="Legacy batch size 64 for Swin-B",
        observation="Run Swin-B training with batch size 64 on single GPU.",
        why_it_matters="Initial training config.",
        scope=MemoryScope.PROJECT,
        source_type=MemorySourceType.TURN,
        source_session_id="s1",
        source_agent="JW",
    )
    o2 = record_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        memory_type=MemoryType.PROCEDURAL,
        summary="Batch size 16 required to avoid OOM on Swin-B",
        observation="Swin-B OOMs at batch size 64; always use batch size 16 with grad accum 4.",
        why_it_matters="Prevents GPU OOM crashes.",
        scope=MemoryScope.PROJECT,
        source_type=MemorySourceType.TURN,
        source_session_id="s2",
        source_agent="JW",
    )
    o3 = record_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        memory_type=MemoryType.EPISODIC,
        summary="Temporary scratch folder check",
        observation="Checked work/tmp_run_01 during debugging.",
        why_it_matters="One-off debug note.",
        scope=MemoryScope.PROJECT,
        source_type=MemorySourceType.TURN,
        source_session_id="s3",
        source_agent="JW",
    )

    # Verify build_agent builds structured ConsolidationDecision schema
    consolidate_prompt, consolidate_tools, consolidate_schema = codex_agent.build_agent(
        {
            "kind": "consolidate",
            "memory_dir": str(mem_dir),
            "workspace_dir": str(ws),
            "scope": "project",
            "scope_id": pid,
            "project_id": pid,
            "prompt": "dream",
        }
    )
    assert "dreaming" in consolidate_prompt.lower()
    assert consolidate_schema is not None
    assert "conflicts" in consolidate_schema["properties"]
    assert "hindsight_rules" in consolidate_schema["properties"]
    assert "inductions" in consolidate_schema["properties"]
    assert "read_memory" in consolidate_tools

    # Mock execute_agent returning explicit structured ConsolidationDecision JSON
    async def fake_execute(job):
        assert job["kind"] == "consolidate"
        return json.dumps(
            {
                "conflicts": [
                    {
                        "keep_id": o2["observation_id"],
                        "invalidate_id": o1["observation_id"],
                        "reason": "batch size 16 supersedes OOM-prone batch size 64",
                    }
                ],
                "stale": [
                    {
                        "memory_id": o3["observation_id"],
                        "reason": "one-off debug check expired",
                    }
                ],
                "deductions": [
                    {
                        "summary": "Memory-bounded GPU training discipline for Swin-B",
                        "observation": "Gradient accumulation at batch size 16 preserves effective batch size 64 without OOM.",
                        "why_it_matters": "Ensures reproducible training stability.",
                        "memory_type": "semantic",
                        "confidence": 0.85,
                        "evidence_ids": [o1["observation_id"], o2["observation_id"]],
                    }
                ],
                "hindsight_rules": [
                    {
                        "summary": "Check VRAM headroom and cap Swin-B micro-batch at 16",
                        "observation": "Before launching Swin-B runs, enforce micro-batch <= 16 with grad accumulation.",
                        "why_it_matters": "Eliminates repeated GPU OOM failures.",
                        "evidence_ids": [o2["observation_id"]],
                    }
                ],
                "inductions": [
                    {
                        "summary": "Recurring GPU memory safety pattern across Swin-B runs",
                        "observation": "Always validate micro-batch size against GPU VRAM before multi-fold training.",
                        "why_it_matters": "Recurring procedural lesson across runs.",
                        "memory_type": "procedural",
                        "evidence_ids": [o1["observation_id"], o2["observation_id"]],
                    }
                ],
            },
            ensure_ascii=False,
        )

    monkeypatch.setattr(codex_agent, "execute_agent", fake_execute)
    runtime.enqueue_consolidate(
        memory_dir=mem_dir,
        workspace_dir=ws,
        scope="project",
        scope_id=pid,
        project_id=pid,
        prompt="Consolidate project memories.",
    )
    assert await runtime.run_pending() is True

    # o1 should now be soft-invalidated!
    assert (
        read_observation_file(
            memory_dir=mem_dir, project_id=pid, observation_id=o1["observation_id"]
        )
        is None
    )
    o1_inv = read_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        observation_id=o1["observation_id"],
        include_invalidated=True,
    )
    assert o1_inv is not None
    assert o1_inv["status"] == "invalidated"
    assert o1_inv["superseded_by"] == o2["observation_id"]

    # History contains CONSOLIDATE_INVALIDATE and ADD for derived memories
    history = get_memory_history(
        memory_dir=mem_dir, scope="project", scope_id=pid, limit=50
    )
    events = {h["event"] for h in history}
    assert "CONSOLIDATE_INVALIDATE" in events


# ---------------------------------------------------------------------------
# 8. Two-channel injection with hindsight injected_count tracking
# ---------------------------------------------------------------------------


def test_hook_two_channel_injection_tracks_hindsight_injected_count(
    tmp_path, monkeypatch
):
    from jw.memory import (
        MemoryKind,
        MemoryScope,
        MemorySourceType,
        MemoryType,
        read_observation_file,
        record_observation_file,
    )
    from jw.memory.project import resolve_project_id

    mem_dir = Path(mcp_bridge.MEMORIES_DIR)
    ws = tmp_path / "projects" / "flare-proj" / "runs" / "run-01"
    ws.mkdir(parents=True)
    (tmp_path / "projects" / "flare-proj" / "project.json").write_text(
        json.dumps({"id": "flare-proj", "display_name": "耀斑预报"}), encoding="utf-8"
    )
    pid = resolve_project_id(ws)

    rule = record_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        memory_type=MemoryType.PROCEDURAL,
        summary="严禁在耀斑预报中使用未来窗口泄漏特征",
        observation="特征工程必须严格按观测截止时间截断，禁止中心平滑。",
        why_it_matters="防止样本外回测虚高。",
        scope=MemoryScope.PROJECT,
        source_type=MemorySourceType.TURN,
        source_session_id="s-hr",
        source_agent="JW",
        kind=MemoryKind.HINDSIGHT_RULE,
    )

    out = hook._handle(
        {
            "hook_event_name": "UserPromptSubmit",
            "cwd": str(ws),
            "session_id": "s-turn-1",
            "prompt": "帮我检查耀斑预报特征泄漏问题",
        }
    )
    ctx = out["hookSpecificOutput"]["additionalContext"]
    assert "<memory-context>" in ctx
    assert rule["observation_id"] in ctx
    assert len(ctx) <= 22_000

    # Hindsight rule's injected_count must have been incremented!
    refreshed = read_observation_file(
        memory_dir=mem_dir, project_id=pid, observation_id=rule["observation_id"]
    )
    assert refreshed is not None
    assert refreshed.get("injected_count", 0) >= 1


# ---------------------------------------------------------------------------
# 9. Full MCP memory tool suite roundtrip (3 layers, CJK, CRUD, history, profiles)
# ---------------------------------------------------------------------------


def test_mcp_all_memory_tools_three_layer_roundtrip(tmp_path):
    proj_root = tmp_path / "projects" / "solar-v4"
    run_ws = proj_root / "runs" / "r1"
    run_ws.mkdir(parents=True)
    (proj_root / "project.json").write_text(
        json.dumps({"id": "solar-v4", "display_name": "Solar V4"}), encoding="utf-8"
    )

    # 1. Record across all 3 layers (bot, project, global)
    bot_rec = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="procedural",
            summary="金乌 bot 派发研究集群前须检查数据硬边界",
            observation="派发前在 constraints 字段写明禁止使用 GOES/SHARP 外部特征。",
            why_it_matters="保证所有分支严格合规。",
            scope="bot",
            bot_id="jinwu",
            kind="hindsight_rule",
            pinned=True,
            confidence=0.9,
            agent="jinwu-bot",
            agent_context="bot",
            workspace=str(run_ws),
        )
    )
    assert bot_rec["status"] == "ok"
    bot_obs_id = bot_rec["result"]["observation_id"]

    proj_rec = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="semantic",
            summary="M+ 耀斑验证采用按活动区 AR 分组切分",
            observation="所有 M+ 耀斑回测均按 AR-disjoint 切分验证集与测试集。",
            why_it_matters="杜绝同活动区跨折泄漏。",
            scope="project",
            workspace=str(run_ws),
        )
    )
    assert proj_rec["status"] == "ok"
    proj_obs_id = proj_rec["result"]["observation_id"]

    glob_rec = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="semantic",
            summary="用户偏好简洁中文科研汇报并附置信区间",
            observation="最终交付物需用中文总结并报告 95% bootstrap 置信区间。",
            why_it_matters="满足用户的跨项目科研品味。",
            scope="global",
            workspace=str(run_ws),
        )
    )
    assert glob_rec["status"] == "ok"
    glob_obs_id = glob_rec["result"]["observation_id"]

    # 2. CJK + short-token ("M+", "AR") search across scopes
    cjk_all = json.loads(
        mcp_bridge.jw_memory_search(
            query="耀斑 M+ AR",
            scope="all",
            bot_id="jinwu",
            workspace=str(run_ws),
        )
    )
    assert cjk_all["status"] == "ok"
    assert any(h["observation_id"] == proj_obs_id for h in cjk_all["hits"])

    bot_only = json.loads(
        mcp_bridge.jw_memory_search(
            query="研究集群 硬边界",
            scope="bot",
            bot_id="jinwu",
            workspace=str(run_ws),
        )
    )
    assert bot_only["status"] == "ok"
    assert [h["observation_id"] for h in bot_only["hits"]] == [bot_obs_id]

    # 3. jw_memory_update
    upd = json.loads(
        mcp_bridge.jw_memory_update(
            observation_id=proj_obs_id,
            summary="M+ 耀斑验证严格采用 AR-disjoint 分组切分（已确认）",
            pinned=True,
            confidence=0.95,
            reason="verified in review",
            workspace=str(run_ws),
        )
    )
    assert upd["status"] == "ok"
    assert upd["result"]["pinned"] is True

    # 4. jw_memory_invalidate soft-invalidates and removes from active search
    inv = json.loads(
        mcp_bridge.jw_memory_invalidate(
            observation_id=glob_obs_id,
            reason="replaced by updated preference",
            workspace=str(run_ws),
        )
    )
    assert inv["status"] == "ok"
    assert inv["result"]["invalidated"] is True
    assert (
        json.loads(mcp_bridge.jw_memory_read(glob_obs_id, workspace=str(run_ws)))[
            "status"
        ]
        == "error"
    )
    read_inv = json.loads(
        mcp_bridge.jw_memory_read(
            glob_obs_id, workspace=str(run_ws), include_invalidated=True
        )
    )
    assert read_inv["status"] == "ok"
    assert read_inv["observation"]["status"] == "invalidated"

    # 5. jw_memory_profile_update & jw_memory_profile_read
    prof_up = json.loads(
        mcp_bridge.jw_memory_profile_update(
            target="bot",
            content="- 集群汇总后自动保留负结果与失败分支统计。",
            mode="append",
            bot_id="jinwu",
            agent="jinwu-bot",
            agent_context="bot",
            workspace=str(run_ws),
        )
    )
    assert prof_up["status"] == "ok"

    # Subagent attempting to update bot profile is blocked
    prof_denied = json.loads(
        mcp_bridge.jw_memory_profile_update(
            target="bot",
            content="hijack",
            agent="solar-data",
            agent_context="subagent",
            workspace=str(run_ws),
        )
    )
    assert prof_denied["status"] == "error"

    prof_read = json.loads(
        mcp_bridge.jw_memory_profile_read(
            target="bot", bot_id="jinwu", workspace=str(run_ws)
        )
    )
    assert prof_read["status"] == "ok"
    assert prof_read["profile"]["exists"] is True
    assert "负结果" in prof_read["profile"]["content"]

    all_profs = json.loads(
        mcp_bridge.jw_memory_profile_read(
            target="all", bot_id="jinwu", workspace=str(run_ws)
        )
    )
    assert all_profs["status"] == "ok"
    assert {"bot", "project", "user", "research_taste", "soul"} == set(
        all_profs["profiles"].keys()
    )

    # 6. jw_memory_history reflects ADD, UPDATE, INVALIDATE, PROFILE_UPDATE
    hist = json.loads(mcp_bridge.jw_memory_history(workspace=str(run_ws), limit=50))
    assert hist["status"] == "ok"
    event_types = {e["event"] for e in hist["events"]}
    assert {"ADD", "UPDATE", "INVALIDATE", "PROFILE_UPDATE"}.issubset(event_types)


# ---------------------------------------------------------------------------
# 10. Bot on_delegation hooks (close task + synthesize swarm -> Bot & Project memory)
# ---------------------------------------------------------------------------


def test_bot_delegation_hooks_harvest_into_bot_and_project_memory(
    tmp_path, monkeypatch
):
    from jw.memory import MemoryScope, list_observation_documents
    from jw.memory.project import resolve_project_id
    from jw.tasks.service import TaskService

    base = tmp_path / "base"
    base.mkdir()
    monkeypatch.setattr("jw.paths.WORKSPACE_ROOT", str(base))
    monkeypatch.setattr(mcp_bridge, "WORKSPACE_ROOT", str(base))

    service = TaskService(base)
    bot_tid = bot_thread_id(base)
    worker_tid = str(uuid.uuid4())
    binding = ensure_thread_workspace(worker_tid, base, first_request="测试委托收获")
    ws = Path(binding.workspace)
    (ws / "deliverables").mkdir(exist_ok=True)
    (ws / "deliverables" / "metrics.json").write_text(
        '{"pauc10": 0.52}', encoding="utf-8"
    )

    created = bot_tools.run_bot_tool(
        "create",
        {"title": "年份留一折基线复算", "mutation_id": str(uuid.uuid4())},
        thread_id=bot_tid,
        base=base,
    )["task"]
    # Simulate dispatched worker run metadata
    service.mutate(
        created["id"],
        "comments",
        {"body": "运行完成"},
        str(uuid.uuid4()),
    )
    # Close task via bot tool -> triggers on_delegation memory harvest!
    fresh = service.get(created["id"])["task"]
    closed = bot_tools.run_bot_tool(
        "close",
        {
            "task_id": created["id"],
            "expected_revision": fresh["revision"],
            "conclusion": "年份留一折复算验证 pAUC10=0.52，无泄漏。",
            "artifacts": [
                {"thread_id": worker_tid, "path": "deliverables/metrics.json"}
            ],
            "mutation_id": str(uuid.uuid4()),
        },
        thread_id=bot_tid,
        base=base,
    )
    assert closed["task"]["status"] == "done"

    mem_dir = Path(mcp_bridge.MEMORIES_DIR)
    bot_docs = list_observation_documents(
        memory_dir=mem_dir, bot_id="jinwu", scope=MemoryScope.BOT
    )
    assert any("年份留一折基线复算" in d.summary for d in bot_docs)

    # Also test swarm synthesis delegation harvest into BOTH Bot and Project memory!
    actor = bot_actor(base)
    s_doc = bot_swarm.survey_swarm(
        service,
        {
            "title": "耀斑损失函数对比集群",
            "goal": "对比 BCE 与 Top-Push 在低误报区的表现",
            "allow_network": False,
        },
        actor=actor,
        store_factory=lambda: None,
    )["swarm"]
    bot_swarm.propose_swarm(
        service,
        {
            "swarm_id": s_doc["id"],
            "mode": "manual",
            "proposals": [
                {
                    "branch_key": "bce_ctrl",
                    "title": "纯 BCE 基线",
                    "literature_refs": [],
                    "evidence_gap": "离线验证",
                    "hypothesis": "纯 BCE 在 FPR10 区保持基线水平。",
                    "method": "同架构同种子训练纯 BCE 分类器并 Platt 校准。",
                    "success_criteria": "作为对照组输出 pAUC10。",
                    "boundary_check": "仅本地数据。",
                },
                {
                    "branch_key": "top_push",
                    "title": "Top-Push 排序损失",
                    "literature_refs": [],
                    "evidence_gap": "离线验证",
                    "hypothesis": "Top-Push 提升低误报区 pAUC10 至少 0.005。",
                    "method": "在同架构上加入 Top-Push 排序惩罚项训练。",
                    "success_criteria": "validation pAUC10 优于纯 BCE。",
                    "boundary_check": "仅本地数据。",
                },
            ],
        },
        actor=actor,
    )
    launched = bot_swarm.launch_swarm(
        service,
        {"swarm_id": s_doc["id"], "mutation_id": str(uuid.uuid4())},
        actor=actor,
    )
    for br in launched["branches"]:
        t = service.get(br["task_id"])["task"]
        service.mutate(
            br["task_id"],
            "complete",
            {
                "expected_revision": t["revision"],
                "conclusion": f"{br['branch_key']} 完成",
            },
            str(uuid.uuid4()),
            actor=actor,
        )
    synth = bot_swarm.synthesize_swarm(
        service,
        {
            "swarm_id": s_doc["id"],
            "mutation_id": str(uuid.uuid4()),
            "summary": "Top-Push 在低误报区提升明显，建议进入复核。",
            "recommended_branch": "top_push",
            "negative_results": ["无显著退化"],
        },
        actor=actor,
    )
    assert synth["swarm"]["status"] == "completed"

    bot_docs_after = list_observation_documents(
        memory_dir=mem_dir, bot_id="jinwu", scope=MemoryScope.BOT
    )
    assert any("耀斑损失函数对比集群" in d.summary for d in bot_docs_after)

    from jw.bot.service import resolve_task_project_workspace

    branch_task = service.get(launched["branches"][0]["task_id"])["task"]
    branch_ws = resolve_task_project_workspace(service, branch_task)
    assert branch_ws is not None
    proj_id = resolve_project_id(branch_ws)
    proj_docs = list_observation_documents(
        memory_dir=mem_dir, project_id=proj_id, scope=MemoryScope.PROJECT
    )
    assert any("耀斑损失函数对比集群" in d.summary for d in proj_docs)
    assert any("年份留一折基线复算" in d.summary for d in proj_docs)


@pytest.mark.asyncio
async def test_read_info_memory_reports_exact_counts_across_layers_and_queue(
    tmp_path, monkeypatch
):
    from jw.memory import (
        MemoryKind,
        MemoryScope,
        MemorySourceType,
        MemoryType,
        invalidate_observation_file,
        record_observation_file,
    )
    from jw.memory.project import resolve_project_id

    mem_dir = Path(mcp_bridge.MEMORIES_DIR)
    ws = tmp_path / "projects" / "info-proj" / "runs" / "r1"
    ws.mkdir(parents=True)
    (tmp_path / "projects" / "info-proj" / "project.json").write_text(
        json.dumps({"id": "info-proj", "display_name": "Info Proj"}), encoding="utf-8"
    )
    pid = resolve_project_id(ws)

    record_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        bot_id="jinwu",
        memory_type=MemoryType.PROCEDURAL,
        summary="Bot hindsight rule",
        observation="Check budget before swarm launch.",
        why_it_matters="Avoid runaway launches.",
        scope=MemoryScope.BOT,
        source_type=MemorySourceType.TURN,
        source_session_id="s1",
        source_agent="jinwu-bot",
        kind=MemoryKind.HINDSIGHT_RULE,
    )
    p_obs = record_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        memory_type=MemoryType.SEMANTIC,
        summary="Project fact to invalidate",
        observation="Old fact.",
        why_it_matters="Will be invalidated.",
        scope=MemoryScope.PROJECT,
        source_type=MemorySourceType.TURN,
        source_session_id="s2",
        source_agent="JW",
    )
    invalidate_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        observation_id=p_obs["observation_id"],
        reason="outdated",
    )
    record_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        memory_type=MemoryType.SEMANTIC,
        summary="Global preference",
        observation="Prefer Chinese reports.",
        why_it_matters="User preference.",
        scope=MemoryScope.GLOBAL,
        source_type=MemorySourceType.TURN,
        source_session_id="s3",
        source_agent="JW",
    )
    runtime.enqueue(
        {
            "kind": "worker",
            "memory_dir": str(mem_dir),
            "workspace_dir": str(ws),
            "project_id": pid,
            "prompt": "pending job",
        },
        key="info-pending-job",
    )

    service = CodexRuntimeService(state_dir=tmp_path / "codex-state")
    service._threads["t-stats"] = {"codexThreadId": "c-stats", "cwd": str(ws)}

    class _FakeClient:
        async def request(self, method, params, timeout=20):
            return {"v2Ready": True, "v2ConsolidatedThreads": 1}

    async def fake_ensure_client():
        return _FakeClient()

    monkeypatch.setattr(service, "_ensure_client", fake_ensure_client)
    info = await service.read_info("memory", thread_id="t-stats")
    text = info["text"]
    assert "Layer 1 · Bot 记忆 (jinwu): 活跃 1 / 已失效 0 / 反思规则 1" in text
    assert f"Layer 2 · 项目记忆 ({pid}): 当前项目活跃 0 / 已失效 1" in text
    assert "Layer 3 · 全局记忆 (global): 活跃 1 / 已失效 0" in text
    assert "活跃 2，已失效 1，活跃反思规则 1" in text
    assert "待处理 1" in text


# ---------------------------------------------------------------------------
# 11. Regression tests for auditor findings (#14)
# ---------------------------------------------------------------------------


def test_mcp_memory_search_with_kind_string_returns_hindsight_rules(tmp_path):
    ws = tmp_path / "ws-kind"
    ws.mkdir()
    rec_rule = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="procedural",
            summary="Always check chronological split before flare backtest",
            observation="Never mix future AR windows into training folds.",
            why_it_matters="Prevents temporal leakage.",
            scope="project",
            kind="hindsight_rule",
            workspace=str(ws),
        )
    )
    assert rec_rule["status"] == "ok"
    rec_plain = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="procedural",
            summary="Chronological split helper script path",
            observation="Use work/split_ar.py to split folds.",
            why_it_matters="Convenient helper.",
            scope="project",
            kind="observation",
            workspace=str(ws),
        )
    )
    assert rec_plain["status"] == "ok"

    hits = json.loads(
        mcp_bridge.jw_memory_search(
            query="chronological split",
            kind="hindsight_rule",
            workspace=str(ws),
        )
    )
    assert hits["status"] == "ok"
    assert [h["observation_id"] for h in hits["hits"]] == [
        rec_rule["result"]["observation_id"]
    ]


def test_agent_context_guardrails_block_subagent_and_cron_across_all_write_tools(
    tmp_path, monkeypatch
):
    ws = tmp_path / "ws-guard"
    ws.mkdir()

    bot_obs = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="procedural",
            summary="Bot private operational note",
            observation="Bot keeps swarm count <= 4.",
            why_it_matters="Avoid overload.",
            scope="bot",
            bot_id="jinwu",
            agent="jinwu-bot",
            agent_context="bot",
            workspace=str(ws),
        )
    )["result"]["observation_id"]
    global_obs = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="semantic",
            summary="Global user formatting rule",
            observation="User prefers concise Chinese summaries.",
            why_it_matters="Global preference.",
            scope="global",
            agent="JW",
            agent_context="primary",
            workspace=str(ws),
        )
    )["result"]["observation_id"]
    proj_obs = json.loads(
        mcp_bridge.jw_memory_record(
            memory_type="procedural",
            summary="Project build recipe",
            observation="Run pytest with PYTHONPATH=.",
            why_it_matters="Project test convention.",
            scope="project",
            agent="JW",
            agent_context="primary",
            workspace=str(ws),
        )
    )["result"]["observation_id"]

    for actor_ctx in ("subagent", "cron"):
        # 1. jw_memory_record blocked for both bot & global
        for forbidden_scope in ("bot", "global"):
            res = json.loads(
                mcp_bridge.jw_memory_record(
                    memory_type="semantic",
                    summary=f"{actor_ctx} {forbidden_scope} write",
                    observation="should fail",
                    why_it_matters="guardrail",
                    scope=forbidden_scope,
                    agent_context=actor_ctx,
                    workspace=str(ws),
                )
            )
            assert res["status"] == "error", (actor_ctx, forbidden_scope)

        # 2. jw_memory_update & jw_memory_invalidate blocked on bot & global obs
        for target_id in (bot_obs, global_obs):
            upd = json.loads(
                mcp_bridge.jw_memory_update(
                    observation_id=target_id,
                    summary="tampered",
                    bot_id="jinwu",
                    agent_context=actor_ctx,
                    workspace=str(ws),
                )
            )
            assert upd["status"] == "error", (actor_ctx, target_id)

            inv = json.loads(
                mcp_bridge.jw_memory_invalidate(
                    observation_id=target_id,
                    reason="tampered",
                    bot_id="jinwu",
                    agent_context=actor_ctx,
                    workspace=str(ws),
                )
            )
            assert inv["status"] == "error", (actor_ctx, target_id)

        # 3. jw_memory_profile_update blocked for all targets != "project"
        for target in ("bot", "user", "research_taste", "soul"):
            prof = json.loads(
                mcp_bridge.jw_memory_profile_update(
                    target=target,
                    content="tampered",
                    agent_context=actor_ctx,
                    workspace=str(ws),
                )
            )
            assert prof["status"] == "error", (actor_ctx, target)

    # Project-scoped update still succeeds for subagent
    ok_upd = json.loads(
        mcp_bridge.jw_memory_update(
            observation_id=proj_obs,
            summary="Project build recipe (verified)",
            agent_context="subagent",
            workspace=str(ws),
        )
    )
    assert ok_upd["status"] == "ok"

    # Hook PreToolUse blocks solar-data writing scope="global"
    solar_global = hook._pretool_result(
        {
            "agent_type": "solar-data",
            "cwd": str(ws),
            "tool_name": "mcp__jw__jw_memory_record",
            "tool_input": {"summary": "leak", "scope": "global"},
        }
    )
    assert solar_global["hookSpecificOutput"]["permissionDecision"] == "deny"

    # Hook detects cronjob-* thread across _build_context, PreToolUse, _rewritten_input, Stop
    state_dir = tmp_path / "cron-state"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    cron_tid = "cronjob-daily-flare"
    binding = ensure_thread_workspace(cron_tid, tmp_path, first_request="定时巡检")
    cron_ws = Path(binding.workspace)
    research_control.save_scope(
        state_dir, cron_ws, {}, thread_id=cron_tid, session_id="cron-sess-1"
    )

    cron_global_deny = hook._pretool_result(
        {
            "cwd": str(cron_ws),
            "session_id": "cron-sess-1",
            "tool_name": "mcp__jw__jw_memory_record",
            "tool_input": {"summary": "cron global", "scope": "global"},
        }
    )
    assert cron_global_deny["hookSpecificOutput"]["permissionDecision"] == "deny"

    cron_proj_allow = hook._pretool_result(
        {
            "cwd": str(cron_ws),
            "session_id": "cron-sess-1",
            "tool_name": "mcp__jw__jw_memory_record",
            "tool_input": {"summary": "cron project note"},
        }
    )
    assert cron_proj_allow["hookSpecificOutput"]["permissionDecision"] == "allow"
    assert (
        cron_proj_allow["hookSpecificOutput"]["updatedInput"]["agent_context"] == "cron"
    )
    assert cron_proj_allow["hookSpecificOutput"]["updatedInput"]["scope"] == "project"

    cron_launches: list[dict] = []
    monkeypatch.setattr(
        hook,
        "_launch_memory_worker",
        lambda payload, **kw: cron_launches.append(kw),
    )
    hook._handle(
        {
            "hook_event_name": "Stop",
            "cwd": str(cron_ws),
            "session_id": "cron-sess-1",
            "transcript_path": str(tmp_path / "cron.jsonl"),
        }
    )
    assert len(cron_launches) == 1
    assert cron_launches[0]["agent_context"] == "cron"


@pytest.mark.asyncio
async def test_service_scrubs_echoed_memory_context_from_deltas_and_completed_items(
    tmp_path,
):
    service = CodexRuntimeService(state_dir=tmp_path / "codex-scrub-state")
    service._threads["jw-t1"] = {"codexThreadId": "codex-t1", "cwd": str(tmp_path)}

    chunks = [
        "Visible lead-in.\n",
        "<memory-",
        "context>\n[System note: internal]\n",
        "SECRET RECALLED FACT\n",
        "</memory-con",
        "text>\n",
        "Visible conclusion.",
    ]
    for chunk in chunks:
        await service._handle_notification(
            "item/agentMessage/delta",
            {
                "threadId": "codex-t1",
                "turnId": "turn-1",
                "itemId": "msg-1",
                "delta": chunk,
            },
        )

    delta_events = [
        ev["delta"]
        for ev in service._events.get("jw-t1", [])
        if ev.get("type") == "message.delta"
    ]
    streamed = "".join(delta_events)
    assert "Visible lead-in." in streamed
    assert "Visible conclusion." in streamed
    assert "SECRET RECALLED FACT" not in streamed
    assert "<memory-context>" not in streamed

    await service._handle_notification(
        "item/completed",
        {
            "threadId": "codex-t1",
            "turnId": "turn-1",
            "item": {
                "id": "msg-1",
                "type": "agentMessage",
                "text": (
                    "Visible lead-in.\n"
                    "<memory-context>\nSECRET RECALLED FACT\n</memory-context>\n"
                    "Visible conclusion."
                ),
            },
        },
    )
    assert ("jw-t1", "msg-1") not in service._message_scrubbers
    final_msg = service._messages["jw-t1"][-1]["content"]
    assert "Visible lead-in." in final_msg
    assert "Visible conclusion." in final_msg
    assert "SECRET RECALLED FACT" not in final_msg
    assert "<memory-context>" not in final_msg

    # Verify turn/completed cleans up any lingering scrubbers
    await service._handle_notification(
        "item/agentMessage/delta",
        {
            "threadId": "codex-t1",
            "turnId": "turn-1",
            "itemId": "msg-orphan",
            "delta": "partial",
        },
    )
    assert ("jw-t1", "msg-orphan") in service._message_scrubbers
    await service._handle_notification(
        "turn/completed",
        {"threadId": "codex-t1", "turn": {"id": "turn-1", "status": "completed"}},
    )
    assert not any(k[0] == "jw-t1" for k in service._message_scrubbers)


def test_consolidation_checks_both_bot_and_project_partitions_when_both_set(
    tmp_path, monkeypatch
):
    from jw.memory import consolidation

    checked_partitions: list[tuple[str, str]] = []

    class _SpyConsolidator:
        def __init__(self, *, memory_dir):
            self.memory_dir = memory_dir

        def prune_hindsight_rules(self, partition):
            checked_partitions.append((partition.scope.value, partition.scope_id))
            return {}

        def promote_to_global(self, auto_detect=True):
            return {}

        def should_consolidate(self, partition):
            return False

    monkeypatch.setattr(consolidation, "MemoryConsolidator", _SpyConsolidator)
    runtime._maybe_trigger_consolidation(
        {
            "kind": "worker",
            "memory_dir": str(tmp_path / "memories"),
            "workspace_dir": str(tmp_path),
            "project_id": "P-both-123",
            "bot_id": "jinwu",
        }
    )
    assert ("bot", "jinwu") in checked_partitions
    assert ("project", "P-both-123") in checked_partitions
    assert ("global", "") in checked_partitions


def test_hindsight_hit_attribution_credits_referenced_rules_on_stop_and_worker(
    tmp_path, monkeypatch
):
    from jw.memory import (
        MemoryKind,
        MemoryScope,
        MemorySourceType,
        MemoryType,
        read_observation_file,
        record_observation_file,
    )
    from jw.memory.project import resolve_project_id

    mem_dir = Path(mcp_bridge.MEMORIES_DIR)
    ws = tmp_path / "ws-hit"
    ws.mkdir()
    pid = resolve_project_id(ws)

    rule = record_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        memory_type=MemoryType.PROCEDURAL,
        summary="Verify AR split before computing pAUC10",
        observation="Always verify AR-disjoint folds before evaluating pAUC10.",
        why_it_matters="Prevents inflated metrics.",
        scope=MemoryScope.PROJECT,
        source_type=MemorySourceType.TURN,
        source_session_id="s-seed",
        source_agent="JW",
        kind=MemoryKind.HINDSIGHT_RULE,
    )
    rule_id = rule["observation_id"]

    # 1. Stop hook credits hindsight rule referenced in last_assistant_message
    launched: list[dict] = []
    monkeypatch.setattr(
        hook, "_launch_memory_worker", lambda payload, **kw: launched.append(kw)
    )
    hook._handle(
        {
            "hook_event_name": "Stop",
            "cwd": str(ws),
            "session_id": "s-hit-1",
            "transcript_path": str(tmp_path / "t.jsonl"),
            "last_assistant_message": f"Applied hindsight rule {rule_id} to verify AR-disjoint splits.",
        }
    )
    assert launched and launched[0]["hindsight_credited"] is True
    after_stop = read_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        observation_id=rule_id,
        track_hindsight_hit=False,
    )
    assert after_stop is not None
    assert after_stop.get("hit_count", 0) == 1
    hits_after_stop = after_stop["hit_count"]

    # 2. Standalone memory_worker_runner also credits hindsight rule cited in AI transcript
    transcript = tmp_path / "worker-hit.jsonl"
    transcript.write_text(
        _jsonl_msg("user", "Run evaluation")
        + "\n"
        + _jsonl_msg("assistant", f"Followed {rule_id} before reporting pAUC10.")
        + "\n",
        encoding="utf-8",
    )
    monkeypatch.setattr(
        "jw.memory.runtime.run_worker_blocking", lambda *_a, **_kw: {"status": "ok"}
    )
    res = memory_worker_runner.run_memory_worker(
        transcript_path=str(transcript),
        workspace=str(ws),
        source_type="turn",
        source_agent="JW",
        session_id="s-worker-hit",
    )
    assert res["status"] == "ok"
    after_worker = read_observation_file(
        memory_dir=mem_dir,
        project_id=pid,
        observation_id=rule_id,
        track_hindsight_hit=False,
    )
    assert after_worker is not None
    assert after_worker["hit_count"] == hits_after_stop + 1
