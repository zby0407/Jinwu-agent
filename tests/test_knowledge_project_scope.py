import json
from pathlib import Path

import pytest
from mcp.shared.memory import create_connected_server_and_client_session

from automatic_experiment.state import task_workspace
from jw.codex_runtime import hook, knowledge_growth_runner, mcp_bridge
from jw.codex_runtime.research_control import save_scope
from jw.tools import knowledge_base as tools
from knowledge_base import compiler
from knowledge_base.growth import run_growth_cycle
from knowledge_base.scope import project_scope
from knowledge_base.seed import ensure_builtin_wiki
from knowledge_base.store import (
    KnowledgeStore,
    default_db_path,
    default_export_dir,
    planning_store,
)
from research_planner.harness import build_natural_planner_request, build_planning_brief

QUESTION = "Does coronal loop damping depend on oscillation amplitude?"
PRIVATE = "Synthetic-Cohort-Quince"


@pytest.fixture
def bind(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path))
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "exports"))
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.setenv("JW_KB_AUTO_SEED", "0")
    monkeypatch.setattr(hook, "_memory_context", lambda *_: "")
    records = {"threads": {}, "active_turns": {}}

    def register(project, thread, mode="execute"):
        root = tmp_path / "projects" / project / "runs" / thread
        root.mkdir(parents=True)
        (root / "task.json").write_text(
            json.dumps(
                {
                    "thread_id": thread,
                    "project_id": "same-for-all",
                    "research_question": QUESTION,
                }
            )
        )
        session = f"native-{thread}"
        scope = dict(
            thread_id=thread,
            mode=mode,
            research=True,
            goal=QUESTION,
            request=QUESTION,
            inputs=[],
        )
        save_scope(tmp_path, root, scope, session_id=session, question=QUESTION)
        records["threads"][thread] = {"cwd": str(root), "codexThreadId": session}
        records["active_turns"][thread] = "turn-" + thread
        (tmp_path / "runtime-state.json").write_text(json.dumps(records))
        return {"cwd": str(root), "session_id": session}

    return register


def _record(store):
    result = compiler.compile_run_claim(
        store,
        entry_type="counterexample",
        title="Coronal loop damping " + PRIVATE,
        statement=f"Observed a null result in {PRIVATE}.",
        substance={"primary_question": QUESTION, "primary_estimand": "damping"},
        run_id="private-run",
        evidence_ref="run://private-run/measurement.json",
    )
    store.upsert_lit_source(
        {"source_id": "fixture:private", "title": PRIVATE, "abstract": PRIVATE}
    )
    return result["entry_id"]


def _views(payload):
    main = hook._handle(
        dict(payload, hook_event_name="UserPromptSubmit", prompt=QUESTION)
    )
    planner = hook._handle(
        dict(payload, hook_event_name="SubagentStart", agent_type="solar-planner")
    )
    with project_scope(payload["cwd"]):
        brief = build_planning_brief(build_natural_planner_request(QUESTION))
    return [str(main), str(planner), str(brief)]


def test_project_reuse_after_reopen_and_unbound_history_is_private(bind):
    a, later, other = bind("A", "first"), bind("A", "second"), bind("B", "third")
    with task_workspace(a["cwd"]), KnowledgeStore() as store:
        entry_id = _record(store)
        exports = store.export_dir
        database = store.db_path
    knowledge_growth_runner.main(a["cwd"])
    assert all(PRIVATE in view for view in _views(later))
    assert not any(PRIVATE in view for view in _views(other))
    with project_scope(other["cwd"]):
        assert default_db_path() != database and default_export_dir() != exports
        store = tools._get_store()
        assert not store.get_entry(entry_id)
        assert not store.entries_proposed_by_run("private-run")
        assert not store.get_lit_source("fixture:private")
    with project_scope(later["cwd"]):
        assert default_db_path() == database and default_export_dir() == exports
        assert tools._get_store().get_entry(entry_id)
    with KnowledgeStore() as legacy:
        _record(legacy)
        run_growth_cycle(legacy)
    assert PRIVATE not in str(
        build_planning_brief(build_natural_planner_request(QUESTION))
    )
    assert not any(PRIVATE in view for view in _views(other))
    stale = dict(
        a, session_id="invalid", hook_event_name="UserPromptSubmit", prompt=QUESTION
    )
    assert PRIVATE not in str(hook._handle(stale))


@pytest.mark.asyncio
async def test_mcp_uses_host_binding_for_topic_id_and_write_access(bind):
    a, later, other = bind("A", "first"), bind("A", "second"), bind("B", "third")
    with project_scope(a["cwd"]):
        store = tools._get_store()
        entry_id = _record(store)
        [qid] = run_growth_cycle(store)["new_inquiries"]
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:

        async def call(payload, name, **args):
            result = await client.call_tool(
                name, args, meta={"threadId": payload["session_id"]}
            )
            assert not result.isError, result.content
            return result.content[0].text

        for name, args in (
            ("jw_kb_read", {"entry_id": entry_id}),
            ("jw_kb_query", {"query": "Coronal loop damping"}),
            ("jw_lit_inquire", {"inquiry_id": qid}),
            ("jw_agent_context", {"agent_type": "solar-planner", "prompt": QUESTION}),
        ):
            assert PRIVATE in await call(later, name, **args)
            assert PRIVATE not in await call(other, name, **args)
        assert "blocked" in await call(
            other, "jw_kb_read", entry_id=entry_id, workspace=a["cwd"]
        )
        assert "blocked" in await call(
            {"session_id": "unknown"}, "jw_kb_query", query=QUESTION
        )
        assert "blocked" in await call(
            other,
            "jw_lit_compare",
            round_id=1,
            readings=[],
            comparison="No evidence",
            judgment="Unresolved",
            next_check="Check the instrument.",
        )
        assert not store._conn.execute(
            "SELECT assessment FROM lit_inquiry_rounds WHERE assessment IS NOT NULL AND assessment!=''"
        ).fetchall()


@pytest.mark.parametrize("prefix", ["", "@文献 "], ids=["automatic", "manual"])
async def test_invited_expert_reads_only_its_active_project_and_profile(
    bind, tmp_path, prefix
):
    from jw.codex_runtime import project_experts
    from jw.codex_runtime.research_control import session_state

    parent = bind("A", "first")
    other = bind("B", "second")
    work = Path(parent["cwd"])
    with project_scope(work):
        key = _record(tools._get_store())
    question = prefix + "现在太阳耀斑的预测最好效果是多少？"
    scope = session_state(work, parent["session_id"])["scope"]
    spec = project_experts.collaboration(
        work,
        "first",
        question,
        scope,
        {"agents": {}},
        {"mode": "explore", "review_id": "round"},
    )
    save_scope(tmp_path, work, scope, session_id=parent["session_id"], experts=spec)
    event = {
        **parent,
        "turn_id": "turn-first",
        "tool_use_id": "invite",
        "tool_name": "spawn_agent",
        "tool_input": {"agent_type": "research-agent", "message": question},
    }
    project_experts.start_context(
        work, session_state(work, parent["session_id"]), event
    )
    pre = hook._handle({**event, "hook_event_name": "PreToolUse"})
    task = pre["hookSpecificOutput"]["updatedInput"]
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:

        async def call(name, **args):
            reply = await client.call_tool(name, args, meta={"threadId": "child"})
            assert not reply.isError, reply.content
            return reply.content[0].text

        assert "blocked" in await call("jw_kb_read", entry_id=key)
        hook._handle(
            {
                **event,
                "hook_event_name": "PostToolUse",
                "tool_input": task,
                "tool_response": {"agent_id": "child"},
            }
        )
        assert PRIVATE in await call("jw_kb_read", entry_id=key)
        assert "blocked" in await call(
            "jw_kb_read", entry_id=key, workspace=other["cwd"]
        )
        read = {"tool_name": "kb_read", "arguments": {"entry_id": key}}
        assert PRIVATE in await call(
            "jw_specialist_tool_call", agent="research-agent", **read
        )
        assert "blocked" in await call(
            "jw_specialist_tool_call", agent="solar-knowledge", **read
        )
        assert "blocked" in await call(
            "jw_agent_context", agent_type="planner-agent", workspace=str(work)
        )
        assert "blocked" in await call("jw_lit_search", query="flare forecasting")

        path = tmp_path / "runtime-state.json"
        original = path.read_text()
        changed = json.loads(original)
        changed["active_turns"]["first"] = "different-turn"
        path.write_text(json.dumps(changed))
        assert "blocked" in await call("jw_kb_read", entry_id=key)
        path.write_text(original)
        hook._handle(
            {
                **parent,
                "turn_id": "turn-first",
                "hook_event_name": "PostToolUse",
                "tool_name": "multi_agent_v1wait_agent",
                "tool_response": {"status": {"child": {"completed": "ok"}}},
            }
        )
        assert "blocked" in await call("jw_kb_read", entry_id=key)


async def test_loaded_literature_tools_stay_bound_to_the_offline_session(bind):
    a, other = bind("A", "first"), bind("B", "second")
    server = mcp_bridge.SessionBridge("test")
    server.bind_menu("first", a["cwd"], False, False)
    server.add_tool(mcp_bridge.jw_lit_inquire)
    server.add_tool(mcp_bridge.jw_lit_search)
    async with create_connected_server_and_client_session(server) as client:
        meta = {"threadId": a["session_id"]}
        args = {
            "question": QUESTION,
            "prior": "Unknown",
            "focus": "coronal loop damping",
        }
        assert (await client.call_tool("jw_lit_inquire", args, meta=meta)).isError
        await client.call_tool("jw_load_tools", {"group": "literature"}, meta=meta)
        result = await client.call_tool("jw_lit_inquire", args, meta=meta)
        assert json.loads(result.content[0].text)["lookup"] == "local_only"
        wrong = await client.call_tool(
            "jw_lit_inquire", args, meta={"threadId": other["session_id"]}
        )
        assert json.loads(wrong.content[0].text)["status"] == "blocked"
        search = await client.call_tool(
            "jw_lit_search", {"query": "coronal loop damping"}, meta=meta
        )
        assert json.loads(search.content[0].text)["status"] == "blocked"


def test_review_never_creates_or_mutates_a_wiki(bind, monkeypatch):
    monkeypatch.setenv("JW_KB_AUTO_SEED", "1")
    review = bind("A", "review", mode="review")
    with project_scope(review["cwd"]):
        db, exports = default_db_path(), default_export_dir()
    payload = dict(review, hook_event_name="UserPromptSubmit", prompt=QUESTION)
    hook._handle(payload)
    assert not db.parent.exists() and not exports.exists()
    with project_scope(review["cwd"]), KnowledgeStore() as store:
        _record(store)
        run_growth_cycle(store)

    def snapshot():
        return {
            p: (p.stat().st_mtime_ns, p.read_bytes())
            for root in (db.parent, exports)
            for p in Path(root).rglob("*")
            if p.is_file()
        }

    before = snapshot()
    assert PRIVATE in str(hook._handle(payload))
    assert snapshot() == before


def test_unbound_review_only_projects_published_public_seeds(bind, monkeypatch):
    db = default_db_path()
    request = build_natural_planner_request(QUESTION)
    assert not build_planning_brief(request, read_only=True)["related_candidates"]
    assert not db.parent.exists() and not default_export_dir().exists()
    with KnowledgeStore() as legacy:
        ensure_builtin_wiki(legacy)
        private_id = _record(legacy)
        run_growth_cycle(legacy)
        edited = legacy.get_entry("kb_data_source_hmi_sharp_001")
        edited["version"] += 1
        edited["title"] = PRIVATE
        legacy.update_entry(edited, changed_by="human", reason="project notes")
        assert PRIVATE not in str(build_planning_brief(request))
        assert PRIVATE not in str(build_planning_brief(request, read_only=True))
    files = [db.parent, default_export_dir()]

    def snapshot():
        return {
            p: (p.stat().st_mtime_ns, p.stat().st_size)
            for root in files
            for p in root.rglob("*")
            if p.is_file()
        }

    before = snapshot()
    with planning_store(read_only=True) as store:
        assert store.read_only
        assert store.get_entry("kb_data_source_jw_fd_v2_001")
        assert not store.get_entry(private_id)
        assert not store.get_entry(edited["id"])
        assert not store.get_lit_source("fixture:private")
        assert not store._conn.execute("SELECT 1 FROM lit_inquiries").fetchone()
        assert store._conn.execute("PRAGMA query_only").fetchone()[0] == 1
    monkeypatch.delenv("JW_CODEX_RUNTIME_STATE_DIR")
    for readonly in (False, True):
        brief = build_planning_brief(request, read_only=readonly)
        assert PRIVATE not in str(brief)
        assert not brief["pending_evidence"]
    assert snapshot() == before
