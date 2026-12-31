import asyncio
import json
import sys
import tomllib
from pathlib import Path

import pytest
from langchain_core.runnables import RunnableConfig

from jw.codex_runtime.jw_integrations import (
    discover_jw_skill_dirs,
    jw_custom_agent_config_overrides,
    jw_developer_instruction_overrides,
    jw_mcp_config_overrides,
    sync_jw_agent_instructions,
    sync_jw_agents,
    sync_jw_skills,
)


@pytest.fixture(autouse=True)
def _isolate_memories_and_queue(tmp_path, monkeypatch):
    """Prevent integration tests from polluting live ~/.jw/memories or queue SQLite."""
    import jw.codex_runtime.mcp_bridge as bridge

    mem_dir = tmp_path / "_isolated_memories"
    queue_path = tmp_path / "_isolated_memory_queue.sqlite3"
    monkeypatch.setenv("JW_MEMORIES_DIR", str(mem_dir))
    monkeypatch.setenv("JW_MEMORY_QUEUE", str(queue_path))
    monkeypatch.setattr(bridge, "MEMORIES_DIR", mem_dir)


def test_sync_jw_skills_links_all_bundle_skills(tmp_path):
    home = tmp_path / "codex-home"

    result = sync_jw_skills(home)

    expected = discover_jw_skill_dirs()
    assert result["count"] == len(expected) >= 23
    target_root = home / "skills"
    for source in expected:
        target = target_root / source.name
        assert target.exists()
        assert (target / "SKILL.md").is_file()


def test_sync_jw_skills_preserves_user_owned_conflicting_directory(tmp_path):
    home = tmp_path / "codex-home"
    conflict = home / "skills" / "scientific-writing"
    conflict.mkdir(parents=True)
    (conflict / "SKILL.md").write_text("custom", encoding="utf-8")

    result = sync_jw_skills(home)

    assert "scientific-writing" in result["skipped"]
    assert (conflict / "SKILL.md").read_text(encoding="utf-8") == "custom"


def test_sync_jw_agent_instructions_writes_global_agents_md(tmp_path):
    path = sync_jw_agent_instructions(tmp_path)

    text = path.read_text(encoding="utf-8")
    assert path == tmp_path / "AGENTS.md"
    assert "scientific-data" in text
    assert "jw_subagent_start" in text


def test_sync_jw_agents_generates_native_roles_and_registration_overrides(tmp_path):
    home = tmp_path / "codex-home"
    sync_jw_skills(home)

    result = sync_jw_agents(home)

    from jw.codex_runtime import agent_settings
    from jw.codex_runtime.jw_integrations import specialist_instructions

    assert result["count"] == 7
    assert set(result["agents"]) == set(agent_settings.MODES)
    assert not (home / "agents/scientific-data.toml").exists()
    role = tomllib.loads(
        (home / "agents/data-analysis-agent.toml").read_text(encoding="utf-8")
    )
    assert role["name"] == "data-analysis-agent"
    assert "jw_specialist_tool_call" in role["developer_instructions"]
    assert role["skills"]["config"]
    profiles = agent_settings.active_specs(agent_settings.read_settings(tmp_path))
    scientific = profiles["scientific-data"]
    assert scientific["_restrict_tools"] is True
    assert "sci_data_run" in specialist_instructions(scientific)
    assert "within 24 model inference calls" in specialist_instructions(scientific)
    assert (
        result["roles"]["data-analysis-agent"]["profiles"]["scientific-data"][
            "modelCallLimit"
        ]
        == 24
    )
    assert (
        result["roles"]["planner-agent"]["profiles"]["solar-planner"]["modelCallLimit"]
        == 48
    )
    research = tomllib.loads(
        (home / "agents/research-agent.toml").read_text(encoding="utf-8")
    )
    assert "features" not in research
    assert "tavily_search" in specialist_instructions(profiles["research-agent"])
    overrides = "\n".join(jw_custom_agent_config_overrides(home))
    assert "agents.data-analysis-agent.config_file=" in overrides
    assert "agents.research-agent.description=" in overrides
    assert "agents.scientific-data." not in overrides


def test_sync_jw_agents_excludes_scheduler(tmp_path):
    home = tmp_path / "codex-home"

    result = sync_jw_agents(home)

    assert "scheduler" not in result["agents"]
    assert not (home / "agents" / "scheduler.toml").exists()


def test_jw_mcp_overrides_point_to_bridge_without_user_config(monkeypatch):
    monkeypatch.delenv("JW_CODEX_APPSERVER_PORT", raising=False)
    overrides = jw_mcp_config_overrides()
    joined = "\n".join(overrides)

    assert "mcp_servers={}" not in joined
    assert "mcp_servers.jw.command=" in joined
    assert 'mcp_servers.jw.args=["-m","jw.codex_runtime.mcp_bridge"]' in joined
    assert "mcp_servers.jw.transport=" not in joined
    assert "mcp_servers.jw.cwd=" in joined
    assert 'mcp_servers.jw.default_tools_approval_mode="approve"' in joined
    assert "mcp_servers.jw.tool_timeout_sec=600" in overrides
    assert "JW_CODEX_APPSERVER_PORT" not in joined
    monkeypatch.setenv("JW_CODEX_APPSERVER_PORT", "5931")
    assert (
        'mcp_servers.jw.env.JW_CODEX_APPSERVER_PORT="5931"' in jw_mcp_config_overrides()
    )


def test_developer_instructions_route_research_work_to_builtin_subagents():
    overrides = jw_developer_instruction_overrides()
    joined = "\n".join(overrides)

    assert overrides[0] == "-c"
    assert "developer_instructions=" in joined
    assert "scientific-data" in joined
    assert "solar-data" in joined
    assert "jw_subagent_start" in joined
    assert "bounded direct-dispatch compatibility path" in joined
    assert "Do not call the legacy jw_subagent_start" not in joined
    assert "Do not delegate trivial shell commands" in joined
    assert (
        "agent_type=data-analysis-agent" in joined
        and "JINWU_SPECIALIST:scientific-data" in joined
    )


def test_mcp_bridge_lists_builtin_workflow_and_domain_subagents():
    from jw.codex_runtime.mcp_bridge import jw_subagents_list

    payload = json.loads(jw_subagents_list())

    assert payload["status"] == "ok"
    names = [agent["name"] for agent in payload["agents"]]
    assert names == [
        "planner-agent",
        "research-agent",
        "data-analysis-agent",
        "solar-hypothesis",
        "code-agent",
        "critic-agent",
        "excalidraw-agent",
    ]
    assert {mode for item in payload["agents"] for mode in item["profiles"]} == {
        *names,
        "writing-agent",
        "debug-agent",
        "scientific-data",
        "research-influence",
        "solar-planner",
        "solar-data",
        "solar-experiment",
        "solar-evidence",
        "solar-knowledge",
    }
    assert "scheduler" not in names
    assert all(agent["available"] for agent in payload["agents"])


def test_mcp_bridge_memory_record_search_read_roundtrip(tmp_path, monkeypatch):
    import jw.codex_runtime.mcp_bridge as bridge
    from jw.codex_runtime.mcp_bridge import (
        jw_memory_read,
        jw_memory_record,
        jw_memory_search,
    )

    isolated_memories = tmp_path / "memories"
    monkeypatch.setenv("JW_MEMORIES_DIR", str(isolated_memories))
    monkeypatch.setenv("JW_MEMORY_QUEUE", str(tmp_path / "queue.sqlite3"))
    monkeypatch.setattr(bridge, "MEMORIES_DIR", isolated_memories)

    recorded = json.loads(
        jw_memory_record(
            memory_type="procedural",
            summary="Codex MCP integration verification memory",
            observation="The JW MCP bridge can round-trip memory records in integration tests.",
            why_it_matters="Verifies the embedded Codex runtime can access Jinwu memory.",
            scope="project",
            workspace=str(tmp_path),
        )
    )
    assert recorded["status"] == "ok"
    observation_id = recorded["result"]["observation_id"]
    assert any(isolated_memories.rglob(f"{observation_id}.md"))

    hits = json.loads(
        jw_memory_search("MCP integration verification", workspace=str(tmp_path))
    )
    assert hits["status"] == "ok"
    assert any(hit["observation_id"] == observation_id for hit in hits["hits"])

    read = json.loads(jw_memory_read(observation_id, workspace=str(tmp_path)))
    assert read["status"] == "ok"
    assert read["observation"]["observation_id"] == observation_id


@pytest.mark.asyncio
async def test_mcp_bridge_subagent_wait_reports_unknown_job():
    from jw.codex_runtime.mcp_bridge import jw_subagent_wait

    payload = json.loads(await jw_subagent_wait("missing-job", timeout_seconds=1))

    assert payload["status"] == "error"
    assert "unknown job id" in payload["error"]


@pytest.mark.asyncio
async def test_specialist_tool_call_enforces_yaml_whitelist(tmp_path):
    from jw.codex_runtime.mcp_bridge import jw_specialist_tool_call

    rejected = json.loads(
        await jw_specialist_tool_call(
            "research-agent",
            "sci_data_run",
            {},
            workspace=str(tmp_path),
        )
    )
    assert rejected["status"] == "error"
    assert "not whitelisted" in rejected["error"]
    assert "think_tool" in rejected["available"]

    accepted = await jw_specialist_tool_call(
        "research-agent",
        "think_tool",
        {"reflection": "whitelist integration test"},
        workspace=str(tmp_path),
    )
    assert "Reflection recorded" in accepted


@pytest.mark.asyncio
async def test_specialist_tool_invocation_supports_async_langchain_tools(tmp_path):
    from jw.codex_runtime.mcp_bridge import _invoke_specialist_tool_async

    class AsyncProbe:
        coroutine = True

        async def ainvoke(self, arguments, config=None):
            return f"async:{arguments['value']}"

    result = await _invoke_specialist_tool_async(
        AsyncProbe(), {"value": "ok"}, str(tmp_path)
    )

    assert result == "async:ok"


@pytest.mark.parametrize("synchronous", [False, True])
@pytest.mark.parametrize("bound_task", [False, True])
@pytest.mark.asyncio
async def test_specialist_tool_calls_run_concurrently_with_isolated_path_context(
    tmp_path,
    monkeypatch,
    synchronous,
    bound_task,
):
    from jw import paths
    from jw.codex_runtime import mcp_bridge
    from langchain_core.tools import tool

    workspace_a = tmp_path / "workspace-a"
    workspace_b = tmp_path / "workspace-b"
    workspace_a.mkdir()
    workspace_b.mkdir()
    if bound_task:
        from jw.workspaces import ensure_thread_workspace

        workspace_a = Path(
            ensure_thread_workspace("same-thread", workspace_a).workspace
        )
        workspace_b = Path(
            ensure_thread_workspace("same-thread", workspace_b).workspace
        )
    entered = {"a": asyncio.Event(), "b": asyncio.Event()}
    original = (paths.workspace_root(), paths.active_workspace())

    def write_probe(key, config):
        from jw.workspaces import workspace_root_from_config

        expected = workspace_a if key == "a" else workspace_b
        assert paths.active_workspace() == expected
        base = tmp_path / ("workspace-a" if key == "a" else "workspace-b")
        assert paths.workspace_root() == base
        assert workspace_root_from_config(config) == expected
        target = paths.resolve_virtual_path("/probe.txt")
        target.write_text(key)
        return str(target)

    @tool
    async def concurrent_probe(key: str, config: RunnableConfig) -> str:
        """Write a marker after both workspace calls enter."""
        entered[key].set()
        await asyncio.wait_for(
            asyncio.gather(*(event.wait() for event in entered.values())), timeout=3
        )
        return write_probe(key, config)

    if synchronous:
        import threading

        barrier = threading.Barrier(2, timeout=3)

        @tool
        def concurrent_probe(key: str, config: RunnableConfig) -> str:
            """Write a marker after both worker threads enter."""
            barrier.wait()
            return write_probe(key, config)

    monkeypatch.setattr(
        mcp_bridge,
        "_load_native_subagent_spec",
        lambda _: {"tools": [concurrent_probe]},
    )

    results = await asyncio.gather(
        mcp_bridge.jw_specialist_tool_call(
            "research-agent", "concurrent_probe", {"key": "a"}, str(workspace_a)
        ),
        mcp_bridge.jw_specialist_tool_call(
            "research-agent", "concurrent_probe", {"key": "b"}, str(workspace_b)
        ),
    )

    assert results == [
        str(workspace_a / "probe.txt"),
        str(workspace_b / "probe.txt"),
    ]
    assert (workspace_a / "probe.txt").read_text() == "a"
    assert (workspace_b / "probe.txt").read_text() == "b"
    assert (paths.workspace_root(), paths.active_workspace()) == original


@pytest.mark.asyncio
async def test_specialist_context_restored_after_failure_and_cancellation(tmp_path):
    from jw import paths
    from jw.codex_runtime import mcp_bridge

    class FailingProbe:
        coroutine = True

        async def ainvoke(self, arguments, config=None):
            assert paths.active_workspace() == tmp_path
            if arguments["cancel"]:
                raise asyncio.CancelledError
            raise ValueError("probe failure")

    with paths.workspace_context(tmp_path / "outer", active=tmp_path / "active"):
        result = await mcp_bridge._invoke_specialist_tool_async(
            FailingProbe(), {"cancel": False}, str(tmp_path)
        )
        assert json.loads(result)["error"] == "ValueError: probe failure"
        with pytest.raises(asyncio.CancelledError):
            await mcp_bridge._invoke_specialist_tool_async(
                FailingProbe(), {"cancel": True}, str(tmp_path)
            )
        assert paths.workspace_root() == tmp_path / "outer"
        assert paths.active_workspace() == tmp_path / "active"


@pytest.mark.asyncio
async def test_experiment_bridge_forwards_context_and_json_result(
    monkeypatch, tmp_path
):
    import jw
    from jw.codex_runtime import mcp_bridge

    captured = {}

    def exp_branch_start(workspace, name, hypothesis="", metrics=None):
        from jw import paths

        captured.update(
            workspace=workspace, name=name, hypothesis=hypothesis, metrics=metrics
        )
        assert paths.workspace_root() == tmp_path
        return '{"status": "ok", "branch": "experiment-a"}'

    monkeypatch.setattr(
        jw,
        "workspace_git",
        type("WorkspaceGit", (), {"exp_branch_start": exp_branch_start}),
        raising=False,
    )
    raw = await mcp_bridge.exp_branch_start(
        project="project-a",
        thread="thread-a",
        workspace=str(tmp_path),
        name="experiment-a",
        hypothesis="test hypothesis",
        metrics={"score": 0.7},
        context={"request_id": "req-1"},
    )

    assert json.loads(raw) == {"status": "ok", "branch": "experiment-a"}
    assert raw == '{"status": "ok", "branch": "experiment-a"}'
    assert captured == {
        "workspace": str(tmp_path),
        "name": "experiment-a",
        "hypothesis": "test hypothesis",
        "metrics": {"score": 0.7},
    }


def test_specialist_bridge_serializes_structured_values_for_json_string_parameters():
    from jw.codex_runtime.mcp_bridge import _serialized_json_string_arguments
    from jw.tools import critic_isolated_recalculate
    from jw.tools.scientific_data import sci_data_acquire_only

    updated, normalized = _serialized_json_string_arguments(
        sci_data_acquire_only,
        {
            "request_json": {"research_goal": "locate data"},
            "urls_json": [{"url": "https://example.org/data.csv"}],
            "allow_network": False,
        },
    )

    assert normalized == ["request_json", "urls_json"]
    assert json.loads(updated["request_json"]) == {"research_goal": "locate data"}
    assert json.loads(updated["urls_json"]) == [{"url": "https://example.org/data.csv"}]
    assert updated["allow_network"] is False

    critic_arguments, critic_normalized = _serialized_json_string_arguments(
        critic_isolated_recalculate,
        {"command": "python -c 'print(1)'", "input_paths": ["data.csv"]},
    )
    assert critic_normalized == []
    assert critic_arguments["input_paths"] == ["data.csv"]


@pytest.mark.asyncio
async def test_specialist_bridge_returns_actionable_error_for_observed_bad_contract_payload(
    tmp_path,
):
    from jw.codex_runtime.mcp_bridge import jw_specialist_tool_call
    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        "scientific-data-validation-test",
        tmp_path,
        first_request="Validate scientific-data request errors without network access.",
    )
    raw = await jw_specialist_tool_call(
        "scientific-data",
        "sci_data_acquire_only",
        {
            "request_json": {
                "research_goal": "Locate exact SN2011fe photometry.",
                "domain": "astronomy",
                "observables": ["mjd", "band", "magnitude", "mag_err"],
                "coverage_window": "any",
                "budget": "small",
            },
            "urls_json": [{"url": "https://example.org/data.csv"}],
            "allow_network": False,
        },
        workspace=binding.workspace,
    )

    payload = json.loads(raw)
    assert payload["status"] == "error"
    assert "request_json.budget must be a JSON object" in payload["error"]
    assert "dictionary update sequence element" not in payload["error"]
    assert payload["bridge_argument_normalization"]["fields"] == [
        "request_json",
        "urls_json",
    ]


def test_pretool_hook_enforces_restricted_boundary_and_rewrites_workspace():
    from jw.codex_runtime.hook import _pretool_result

    # solar-knowledge is read-only: read-only memory search allowed, writes & Bash denied.
    readonly_mem = _pretool_result(
        {
            "agent_type": "solar-knowledge",
            "cwd": "/tmp/task-workspace",
            "tool_name": "mcp__jw__jw_memory_search",
            "tool_input": {"query": "solar"},
        }
    )
    assert readonly_mem["hookSpecificOutput"]["permissionDecision"] == "allow"
    assert (
        readonly_mem["hookSpecificOutput"]["updatedInput"]["workspace"]
        == "/tmp/task-workspace"
    )

    write_denied = _pretool_result(
        {
            "agent_type": "solar-knowledge",
            "cwd": "/tmp/task-workspace",
            "tool_name": "mcp__jw__jw_memory_record",
            "tool_input": {"summary": "s"},
        }
    )
    assert write_denied["hookSpecificOutput"]["permissionDecision"] == "deny"

    bash_denied = _pretool_result(
        {
            "agent_type": "solar-knowledge",
            "cwd": "/tmp/task-workspace",
            "tool_name": "Bash",
            "tool_input": {"command": "ls"},
        }
    )
    assert bash_denied["hookSpecificOutput"]["permissionDecision"] == "deny"

    # critic-agent is a closed blind audit: all memory access remains denied.
    critic_denied = _pretool_result(
        {
            "agent_type": "critic-agent",
            "cwd": "/tmp/task-workspace",
            "tool_name": "mcp__jw__jw_memory_search",
            "tool_input": {"query": "solar"},
        }
    )
    assert critic_denied["hookSpecificOutput"]["permissionDecision"] == "deny"

    allowed = _pretool_result(
        {
            "agent_type": "solar-knowledge",
            "cwd": "/tmp/task-workspace",
            "tool_name": "mcp__jw__jw_specialist_tool_call",
            "tool_input": {
                "agent": "solar-knowledge",
                "tool_name": "kb_query",
                "arguments": {"query": "solar"},
            },
        }
    )
    allowed_output = allowed["hookSpecificOutput"]
    assert allowed_output["permissionDecision"] == "allow"
    assert allowed_output["updatedInput"]["workspace"] == "/tmp/task-workspace"


def test_pretool_hook_rewrites_solarmonitor_workspace_to_task_cwd():
    from jw.codex_runtime.hook import _pretool_result

    for tool_name in (
        "mcp__jw__jw_solarmonitor_snapshot",
        "mcp__jw__jw_solarmonitor_materialize_images",
        "mcp__jw__jw_solarmonitor_build_bundle",
        "mcp__jw__jw_solarmonitor_analyze_bundle",
    ):
        result = _pretool_result(
            {
                "cwd": "/tmp/task-workspace",
                "tool_name": tool_name,
                "tool_input": {},
            }
        )

        output = result["hookSpecificOutput"]
        assert output["permissionDecision"] == "allow"
        assert output["updatedInput"]["workspace"] == "/tmp/task-workspace"


def test_pretool_hook_rejects_cross_agent_specialist_impersonation():
    from jw.codex_runtime.hook import _pretool_result

    result = _pretool_result(
        {
            "agent_type": "research-agent",
            "cwd": "/tmp/task-workspace",
            "tool_name": "mcp__jw__jw_specialist_tool_call",
            "tool_input": {
                "agent": "solar-data",
                "tool_name": "kb_query",
                "arguments": {"query": "solar"},
            },
        }
    )

    assert result["hookSpecificOutput"]["permissionDecision"] == "deny"


def _append_specialist_attempt(
    transcript: Path,
    call_id: str,
    arguments: dict,
    *,
    failed: bool,
    tool_name: str = "sci_data_acquire_only",
) -> None:
    outer = {
        "agent": "scientific-data",
        "tool_name": tool_name,
        "arguments": arguments,
    }
    status = "error" if failed else "ok"
    records = [
        {
            "payload": {
                "type": "function_call",
                "name": "jw_specialist_tool_call",
                "call_id": call_id,
                "arguments": json.dumps(outer),
            }
        },
        {
            "payload": {
                "type": "function_call_output",
                "call_id": call_id,
                "output": json.dumps({"result": json.dumps({"status": status})}),
            }
        },
    ]
    with transcript.open("a", encoding="utf-8") as handle:
        for record in records:
            handle.write(json.dumps(record) + "\n")


def test_pretool_loop_guard_blocks_identical_repeated_specialist_failure(tmp_path):
    from jw.codex_runtime.hook import _pretool_result

    transcript = tmp_path / "rollout.jsonl"
    transcript.write_text("", encoding="utf-8")
    arguments = {
        "request_json": json.dumps(
            {
                "research_goal": "locate SN2011fe photometry",
                "coverage_window": "any",
                "budget": "small",
            }
        )
    }
    for index in range(2):
        _append_specialist_attempt(transcript, f"call-{index}", arguments, failed=True)

    result = _pretool_result(
        {
            "agent_type": "scientific-data",
            "cwd": str(tmp_path),
            "transcript_path": str(transcript),
            "tool_name": "mcp__jw__jw_specialist_tool_call",
            "tool_input": {
                "agent": "scientific-data",
                "tool_name": "sci_data_acquire_only",
                "arguments": arguments,
            },
        }
    )

    output = result["hookSpecificOutput"]
    assert output["permissionDecision"] == "deny"
    assert "identical arguments" in output["permissionDecisionReason"]


def test_pretool_loop_guard_resets_after_success_but_bounds_same_tool_failures(
    tmp_path,
):
    from jw.codex_runtime.hook import _pretool_result

    transcript = tmp_path / "rollout.jsonl"
    transcript.write_text("", encoding="utf-8")
    arguments = {"request_json": json.dumps({"research_goal": "locate data"})}
    _append_specialist_attempt(transcript, "failed-0", arguments, failed=True)
    _append_specialist_attempt(transcript, "success", arguments, failed=False)

    allowed = _pretool_result(
        {
            "agent_type": "scientific-data",
            "cwd": str(tmp_path),
            "transcript_path": str(transcript),
            "tool_name": "mcp__jw__jw_specialist_tool_call",
            "tool_input": {
                "agent": "scientific-data",
                "tool_name": "sci_data_acquire_only",
                "arguments": arguments,
            },
        }
    )
    assert allowed["hookSpecificOutput"]["permissionDecision"] == "allow"

    for index in range(4):
        varied = dict(arguments)
        varied["urls_json"] = json.dumps([{"url": f"https://example.org/{index}"}])
        _append_specialist_attempt(transcript, f"varied-{index}", varied, failed=True)
    blocked = _pretool_result(
        {
            "agent_type": "scientific-data",
            "cwd": str(tmp_path),
            "transcript_path": str(transcript),
            "tool_name": "mcp__jw__jw_specialist_tool_call",
            "tool_input": {
                "agent": "scientific-data",
                "tool_name": "sci_data_acquire_only",
                "arguments": dict(
                    arguments, urls_json='[{"url":"https://example.org/next"}]'
                ),
            },
        }
    )
    output = blocked["hookSpecificOutput"]
    assert output["permissionDecision"] == "deny"
    assert "failed 4 consecutive times" in output["permissionDecisionReason"]


def test_memory_record_preserves_native_agent_and_thread_provenance(
    tmp_path, monkeypatch
):
    import jw.codex_runtime.mcp_bridge as bridge
    from jw.codex_runtime.mcp_bridge import jw_memory_record
    from jw.workspaces import ensure_thread_workspace

    memory_dir = tmp_path / "memories"
    monkeypatch.setattr(bridge, "MEMORIES_DIR", memory_dir)
    binding = ensure_thread_workspace(
        "memory-provenance-test",
        tmp_path,
        first_request="memory provenance test",
    )
    recorded = json.loads(
        jw_memory_record(
            memory_type="procedural",
            summary="Native agent provenance integration test",
            observation="A native specialist memory must preserve agent and thread provenance.",
            why_it_matters="Verifies memory lifecycle attribution.",
            workspace=binding.workspace,
            agent="research-agent",
            source_type="subagent",
        )
    )

    assert recorded["status"] == "ok"
    result = recorded["result"]
    memory_file = memory_dir / str(result["path"]).removeprefix("/memories/").lstrip(
        "/"
    )
    text = memory_file.read_text(encoding="utf-8")
    import yaml

    frontmatter_raw = text.split("---", 2)[1]
    frontmatter = yaml.safe_load(frontmatter_raw)
    assert frontmatter["source"]["agent"] == "research-agent"
    assert frontmatter["source"]["type"] == "subagent"
    assert frontmatter["source"]["session_id"] == "memory-provenance-test"


def test_curated_acquisition_authorization_is_task_bound_and_bounded(tmp_path):
    from jw.codex_runtime.mcp_bridge import (
        _curated_acquisition_authorization,
        _task_execution_context,
    )
    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        "curated-authorization-test",
        tmp_path,
        first_request="solar acquisition test",
    )
    _, base, config = _task_execution_context("solar-data", binding.workspace)
    authorization = _curated_acquisition_authorization(
        "download_curated_solar_data",
        {"dataset_ids": ["silso-data-policy-v1"]},
        base,
        config,
    )

    assert authorization is not None
    assert authorization["base_workspace"] == str(base)
    assert authorization["project_id"].startswith("codex-acq-")
    assert authorization["dataset_ids"] == ["silso-data-policy-v1"]
    assert authorization["retries"] == 0
    assert "base_workspace" not in authorization.get("dataset_ids", [])


def test_data_acquisition_requires_a_bound_task_workspace(tmp_path):
    from jw.codex_runtime.mcp_bridge import jw_data_acquire_solar

    result = json.loads(
        jw_data_acquire_solar(
            ["silso-monthly-total-v2"],
            workspace=str(tmp_path),
        )
    )

    assert result["status"] == "error"
    assert "bound task workspace" in result["error"]


def _solarmonitor_mcp_manifest() -> dict:
    return {
        "status": "ok",
        "date": "20261207",
        "utc_today": "20261207",
        "has_data": True,
        "warning": None,
        "source_url": "https://solarmonitor.org/generated/2026/12/07/manifest.json",
        "issue_time": ["7-Dec-2026 00:30 UT", "7-Dec-2026 08:30 UT"],
        "ar_summary": [],
        "ch_summary": [],
        "forecast": [],
        "fd": {"shmi_maglc": "shmi_maglc_fd_20261207_065830.png"},
        "ch": {"saia_chimr": "saia_chimr_ch_20261207_065830.png"},
        "pr": {"shmi_maglc": "shmi_maglc_pr_20261207_065830.png"},
        "fits": {},
        "thmb": [],
        "fd_panels": {},
        "regions": {
            "14587": {
                "ar": {"shmi_maglc": "shmi_maglc_ar_14587_20261207_065830.png"},
                "ar_small": {},
                "ap": {"shmi_maglc": "shmi_maglc_ap_14587_20261207_065830.png"},
                "ap_small": {},
                "panels": {},
            }
        },
    }


def test_mcp_solarmonitor_snapshot_returns_json_and_structured_errors(
    tmp_path, monkeypatch
):
    import jw.solar_observations as obs
    from jw.codex_runtime.mcp_bridge import jw_solarmonitor_snapshot

    monkeypatch.setattr(
        obs,
        "fetch_manifest",
        lambda date=None, **kwargs: _solarmonitor_mcp_manifest(),
    )
    raw = jw_solarmonitor_snapshot(
        date="20261207",
        include_events=False,
        workspace=str(tmp_path),
    )
    payload = json.loads(raw)

    assert payload["schema_version"] == "jw.solarmonitor.snapshot.v1"
    assert payload["status"] == "ok"
    assert payload["date"] == "20261207"
    assert payload["events"]["requested"] is False
    assert payload["asset_index"]["count"] >= 4

    bad = json.loads(
        jw_solarmonitor_snapshot(
            date="20261207",
            telemetry_instruments=["not-an-instrument"],
            workspace=str(tmp_path),
        )
    )
    assert bad["status"] == "error"
    assert bad["errors"][0]["code"] == "unknown_telemetry_instrument"


def test_mcp_solarmonitor_materialize_images_writes_inside_bound_workspace(
    tmp_path, monkeypatch
):
    import jw.solar_observations as obs
    from jw.codex_runtime.mcp_bridge import jw_solarmonitor_materialize_images
    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        "solarmonitor-materialize-test",
        tmp_path,
        first_request="materialize SolarMonitor observation images",
    )
    monkeypatch.setattr(
        obs,
        "fetch_manifest",
        lambda date=None, **kwargs: _solarmonitor_mcp_manifest(),
    )
    png_bytes = b"\x89PNG\r\n\x1a\nagent-image"

    def fake_asset(date, folder, sub, filename):
        assert folder == "pngs"
        assert sub in {"shmi", "saia"}
        return {
            "bytes": png_bytes,
            "media_type": "image/png",
            "filename": filename,
            "source_url": f"https://solarmonitor.org/example/{filename}",
        }

    monkeypatch.setattr(obs, "fetch_asset", fake_asset)
    raw = jw_solarmonitor_materialize_images(
        image_types=[
            "shmi_maglc",
            "ap:shmi_maglc",
            "pr:shmi_maglc",
            "ch:saia_chimr",
        ],
        date="20261207",
        region="4587",
        workspace=binding.workspace,
    )
    payload = json.loads(raw)

    assert payload["status"] == "ok"
    assert payload["file_count"] == 4
    assert {item["kind"] for item in payload["files"]} == {
        "region",
        "region_probability",
        "coronal_hole",
        "flare_probability",
    }
    region_files = [item for item in payload["files"] if item["region"]]
    assert {item["region"] for item in region_files} == {"14587"}
    assert payload["errors"] == []

    workspace_root = Path(binding.workspace).resolve()
    for item in payload["files"]:
        absolute = Path(item["absolute_path"])
        assert absolute.is_file()
        assert absolute.read_bytes() == png_bytes
        assert absolute.is_relative_to(workspace_root)
        assert not Path(item["workspace_path"]).is_absolute()
        assert ".." not in Path(item["workspace_path"]).parts
        assert item["media_type"] == "image/png"
        assert item["bytes"] == len(png_bytes)

    full_disk = json.loads(
        jw_solarmonitor_materialize_images(
            image_types=["shmi_maglc", "pr:shmi_maglc", "ch:saia_chimr"],
            date="20261207",
            workspace=binding.workspace,
        )
    )
    assert full_disk["status"] == "ok"
    assert full_disk["file_count"] == 3
    assert {item["kind"] for item in full_disk["files"]} == {
        "full_disk",
        "coronal_hole",
        "flare_probability",
    }

    missing = json.loads(
        jw_solarmonitor_materialize_images(
            image_types=["missing_type"],
            date="20261207",
            workspace=binding.workspace,
        )
    )
    assert missing["status"] == "error"
    assert missing["errors"][0]["code"] == "asset_unavailable"


def test_mcp_solarmonitor_materialize_images_caps_files_per_call(tmp_path, monkeypatch):
    import jw.solar_observations as obs
    from jw.codex_runtime.mcp_bridge import jw_solarmonitor_materialize_images
    from jw.workspaces import ensure_thread_workspace

    type_names = [f"saia_000{index:02d}" for index in range(13)]
    manifest = _solarmonitor_mcp_manifest()
    manifest["fd"] = {
        type_name: f"{type_name}_fd_20261207_065830.png" for type_name in type_names
    }
    binding = ensure_thread_workspace(
        "solarmonitor-materialize-cap-test",
        tmp_path,
        first_request="verify SolarMonitor materialization cap",
    )
    monkeypatch.setattr(obs, "fetch_manifest", lambda date=None, **kwargs: manifest)
    monkeypatch.setattr(
        obs,
        "fetch_asset",
        lambda date, folder, sub, filename: {
            "bytes": b"png",
            "media_type": "image/png",
            "filename": filename,
            "source_url": f"https://solarmonitor.org/example/{filename}",
        },
    )

    payload = json.loads(
        jw_solarmonitor_materialize_images(
            image_types=type_names,
            date="20261207",
            workspace=binding.workspace,
        )
    )

    assert payload["status"] == "partial"
    assert payload["file_count"] == 12
    assert len(payload["files"]) == 12
    assert payload["errors"][-1]["code"] == "cap_exceeded"


def test_sync_jw_hook_trust_updates_only_matching_hook_sections(tmp_path):
    from jw.codex_runtime.jw_integrations import sync_jw_hook_trust

    home = tmp_path / "codex-home"
    home.mkdir()
    key = str(home / "hooks.json") + ":pre_tool_use:0:0"
    (home / "config.toml").write_text(
        'model_reasoning_effort = "high"\n\n'
        f"[hooks.state.{json.dumps(key)}]\n"
        'trusted_hash = "sha256:old"\n\n'
        '[projects."/tmp/example"]\n'
        'trust_level = "trusted"\n',
        encoding="utf-8",
    )

    changed = sync_jw_hook_trust(
        home,
        [
            {
                "key": key,
                "currentHash": "sha256:new",
                "sourcePath": str(home / "hooks.json"),
                "trustStatus": "untrusted",
            }
        ],
    )

    text = (home / "config.toml").read_text(encoding="utf-8")
    assert changed == [key]
    assert 'trusted_hash = "sha256:new"' in text
    assert "sha256:old" not in text
    assert '[projects."/tmp/example"]' in text
    assert 'model_reasoning_effort = "high"' in text


def test_posttool_hook_marks_automatic_experiment_terminal_state(tmp_path, monkeypatch):
    import jw.codex_runtime.hook as hook

    monkeypatch.setattr(hook, "_HOOK_LOG", tmp_path / "hook-events.jsonl")
    result = hook._posttool_result(
        {
            "agent_type": "solar-experiment",
            "agent_id": "child-1",
            "tool_name": "mcp__jw__jw_specialist_tool_call",
            "tool_input": {"tool_name": "automatic_experiment_verify_result"},
            "tool_response": {
                "output": json.dumps(
                    {
                        "must_stop": True,
                        "run_id": "run-1",
                        "status": "completed",
                        "outcome": "validated",
                    }
                )
            },
        }
    )

    assert result["decision"] == "block"
    assert "do not execute another attempt" in result["reason"]
    assert hook._terminal_guard_path("child-1").exists()
    followup = hook._pretool_result(
        {
            "agent_type": "solar-experiment",
            "agent_id": "child-1",
            "tool_name": "mcp__jw__jw_specialist_tool_call",
            "tool_input": {
                "agent": "solar-experiment",
                "tool_name": "automatic_experiment_execute_attempt",
            },
        }
    )
    assert followup["hookSpecificOutput"]["permissionDecision"] == "deny"


def test_all_six_solar_profiles_carry_prompt_skills_and_contracts(tmp_path):
    from jw.tools import get_builtin_tool_registry, get_tool_bundles
    from jw.utils import load_subagents

    home = tmp_path / "codex-home"
    sync_jw_skills(home)
    sync_jw_agents(home)
    specs = load_subagents(
        Path("jw/subagents"),
        tool_registry=get_builtin_tool_registry(),
        tool_bundles=get_tool_bundles(),
    )
    solar_specs = {
        spec["name"]: spec for spec in specs if spec["name"].startswith("solar-")
    }

    assert set(solar_specs) == {
        "solar-planner",
        "solar-data",
        "solar-hypothesis",
        "solar-experiment",
        "solar-evidence",
        "solar-knowledge",
    }
    from jw.codex_runtime.agent_settings import OWNER
    from jw.codex_runtime.jw_integrations import specialist_instructions

    for role, spec in solar_specs.items():
        path = home / "agents" / f"{OWNER[role]}.toml"
        assert path.is_file(), role
        parsed = tomllib.loads(path.read_text(encoding="utf-8"))
        instructions = specialist_instructions(spec)
        assert str(spec.get("system_prompt") or "").strip() in instructions
        assert "Jinwu native specialist adaptation contract" in instructions
        assert "jw_specialist_tool_call" in instructions
        disabled = {
            Path(entry["path"]).parent.name
            for entry in parsed.get("skills", {}).get("config", [])
            if entry.get("enabled") is False
        }
        assigned = {entry.removeprefix("/skills/") for entry in spec.get("skills", [])}
        assert not (assigned & disabled)
        if spec.get("_restrict_tools"):
            assert "capability-restricted" in instructions
        if OWNER[role] in ("critic-agent", "solar-hypothesis"):
            assert parsed["features"]["shell_tool"] is False
    for key in ("solar-planner", "solar-hypothesis"):
        assert "48 model inference calls" in specialist_instructions(solar_specs[key])


def test_spawn_rewrite_injects_research_orchestration_contract(tmp_path):
    from jw.codex_runtime.hook import _pretool_result
    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        "spawn-orchestration-test",
        tmp_path,
        first_request="solar research orchestration test",
    )
    result = _pretool_result(
        {
            "cwd": binding.workspace,
            "tool_name": "spawn_agent",
            "tool_input": {
                "agent_type": "solar-planner",
                "message": "JINWU_SPECIALIST:solar-planner\nCreate the research plan.",
            },
        }
    )

    output = result["hookSpecificOutput"]
    assert output["permissionDecision"] == "allow"
    message = output["updatedInput"]["message"]
    assert "<research_orchestration>" in message
    assert '"stage": "planning"' in message
    assert "research_planner_get_brief" in message


def test_transcript_orchestration_payload_extraction(tmp_path):
    from jw.codex_runtime.hook import _orchestration_payload, _transcript_messages

    def message(role: str, text: str) -> str:
        return json.dumps(
            {
                "type": "response_item",
                "payload": {
                    "type": "message",
                    "role": role,
                    "content": [{"type": "input_text", "text": text}],
                },
            }
        )

    transcript = tmp_path / "rollout.jsonl"
    orchestration = '{"global_next_action":{"kind":"producer"},"bounded_stage_action":{"stage":"planning","phase":"bounded_planning"}}'
    transcript.write_text(
        message(
            "user",
            "task\n<research_orchestration>\n"
            + orchestration
            + "\n</research_orchestration>",
        )
        + "\n"
        + message("assistant", "final")
        + "\n",
        encoding="utf-8",
    )

    messages = _transcript_messages(str(transcript))
    assert messages[-1] == ("assistant", "final")
    parsed = _orchestration_payload(messages)
    assert parsed["bounded_stage_action"]["stage"] == "planning"
    assert parsed["bounded_stage_action"]["phase"] == "bounded_planning"


def test_subagent_stop_producer_checkpoint_failure_is_recorded(tmp_path, monkeypatch):
    import jw.codex_runtime.hook as hook
    from jw.workspaces import ensure_thread_workspace

    monkeypatch.setattr(hook, "_HOOK_LOG", tmp_path / "hook-events.jsonl")
    binding = ensure_thread_workspace(
        "producer-checkpoint-test",
        tmp_path,
        first_request="solar research",
    )
    transcript = tmp_path / "rollout.jsonl"

    def message(role: str, text: str) -> str:
        return json.dumps(
            {
                "type": "response_item",
                "payload": {
                    "type": "message",
                    "role": role,
                    "content": [{"type": "input_text", "text": text}],
                },
            }
        )

    orchestration = '{"global_next_action":{"kind":"producer"},"bounded_stage_action":{"stage":"planning","phase":"bounded_planning"}}'
    transcript.write_text(
        message(
            "user",
            "<research_orchestration>\n"
            + orchestration
            + "\n</research_orchestration>",
        )
        + "\n"
        + message("assistant", "planner returned without a canonical artifact")
        + "\n",
        encoding="utf-8",
    )

    hook._checkpoint_native_producer(
        {
            "agent_type": "solar-planner",
            "agent_id": "child-checkpoint-test",
            "cwd": binding.workspace,
            "transcript_path": str(transcript),
        }
    )

    receipt_path = tmp_path / "research-orchestration" / "child-checkpoint-test.json"
    receipt = json.loads(receipt_path.read_text(encoding="utf-8"))
    assert receipt["status"] == "error"
    assert receipt["stage"] == "planning"
    assert receipt["phase"] == "bounded_planning"


def test_posttool_delegation_injects_deterministic_next_action(tmp_path):
    from jw.codex_runtime.hook import _posttool_result
    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        "post-delegation-routing-test",
        tmp_path,
        first_request="solar research",
    )
    result = _posttool_result(
        {
            "cwd": binding.workspace,
            "tool_name": "multi_agent_v1wait_agent",
            "tool_input": {},
            "tool_response": {},
        }
    )

    text = result["hookSpecificOutput"]["additionalContext"]
    assert "<research_routing>" in text
    assert '"stage": "planning"' in text
    assert '"producer": "solar-planner"' in text


@pytest.mark.asyncio
async def test_native_producer_checkpoint_advances_review_store_with_real_planner_artifact(
    tmp_path, monkeypatch
):
    import jw.codex_runtime.hook as hook
    from jw.codex_runtime.mcp_bridge import (
        _task_execution_context,
        jw_specialist_tool_call,
    )
    from jw.orchestration.review_store import store_from_config
    from jw.workspaces import ensure_thread_workspace

    monkeypatch.setattr(hook, "_HOOK_LOG", tmp_path / "hook-events.jsonl")
    binding = ensure_thread_workspace(
        "native-producer-checkpoint-e2e",
        tmp_path,
        first_request="Validate an offline synthetic planning contract; no scientific execution.",
    )
    workspace = binding.workspace

    async def call(tool, arguments):
        raw = await jw_specialist_tool_call(
            "solar-planner", tool, arguments, workspace=workspace
        )
        return json.loads(raw)

    brief = await call(
        "research_planner_get_brief",
        {
            "request_input": "Validate an offline synthetic planning contract; no scientific execution."
        },
    )
    compact = {
        "scope": {
            "objective": "Validate a synthetic authoring contract without scientific conclusions.",
            "population_or_period": "Only a two-row synthetic technical fixture.",
            "boundaries": ["No external data or scientific execution."],
            "non_goals": ["No empirical claim or real candidate hypothesis."],
        },
        "subquestions": [
            {
                "question": "Are synthetic declared fields consistently documented?",
                "purpose": "Exercise the authoring contract.",
                "completion_evidence": "A field inventory with explicit unresolved semantics.",
            }
        ],
        "evidence_gaps": [
            "Synthetic units require confirmation; no real evidence is claimed."
        ],
        "datasets": [
            {
                "name": "synthetic-two-row-observations",
                "purpose": "Exercise field semantics without acquiring data.",
                "required_variables": ["synthetic_time", "synthetic_value"],
                "time_coverage_needed": "Two declared fixture rows only.",
                "cadence_needed": "Synthetic fixed interval.",
                "quality_requirements": [
                    "Document the synthetic source and unresolved unit."
                ],
            }
        ],
        "stage_methods": {
            "data": "Inspect only authorized synthetic artifacts; stop if inputs are missing.",
            "hypothesis_generation": "Do not create a real hypothesis in this synthetic validation.",
            "experiment_design": "Stop before real experiment design.",
            "experiment_result": "Stop before real experiment execution.",
            "hypothesis_update": "Stop before scientific updating.",
        },
        "evaluation_focus": ["Preserve declared input and artifact traceability."],
    }
    submitted = await call(
        "research_planner_create_empirical_plan",
        {"compact_plan_json": compact, "request_sha256": brief["request_sha256"]},
    )
    assert submitted["status"] == "plan_ready", submitted
    frozen = await call(
        "research_planner_freeze_plan", {"request_sha256": brief["request_sha256"]}
    )
    assert frozen["status"] == "frozen_and_valid", frozen
    plan_files = list(
        (Path(workspace) / "planner" / "runs").glob("*/research_plan.json")
    )
    assert len(plan_files) == 1
    rel_plan = plan_files[0].relative_to(workspace).as_posix()

    def message(role: str, text: str) -> str:
        return json.dumps(
            {
                "type": "response_item",
                "payload": {
                    "type": "message",
                    "role": role,
                    "content": [{"type": "input_text", "text": text}],
                },
            }
        )

    orchestration = '{"global_next_action":{"kind":"producer"},"bounded_stage_action":{"stage":"planning","phase":"bounded_planning"}}'
    transcript = tmp_path / "child-rollout.jsonl"
    transcript.write_text(
        message(
            "user",
            "<research_orchestration>\n"
            + orchestration
            + "\n</research_orchestration>",
        )
        + "\n"
        + message(
            "assistant",
            f"Plan frozen at {rel_plan}. Limitations: synthetic validation only.",
        )
        + "\n",
        encoding="utf-8",
    )
    hook._checkpoint_native_producer(
        {
            "agent_type": "solar-planner",
            "agent_id": "child-native-e2e",
            "cwd": workspace,
            "transcript_path": str(transcript),
        }
    )

    receipt = json.loads(
        (tmp_path / "research-orchestration" / "child-native-e2e.json").read_text(
            encoding="utf-8"
        )
    )
    assert receipt["status"] == "ok", receipt
    _, _, config = _task_execution_context("solar-planner", workspace)
    store = store_from_config(config)
    state = store.load_state()
    assert state["stage_status"]["planning"] == "produced"
    assert store.next_action()["kind"] == "review"
    review_action, review_error = hook._spawn_research_action(
        {"cwd": workspace},
        {"agent_type": "solar-evidence", "message": "review planning"},
    )
    assert review_action is not None or "deterministic Evidence verdict" in review_error


def test_spawn_action_reservation_enforces_budget(tmp_path, monkeypatch):
    from jw.codex_runtime.hook import _spawn_research_action
    from jw.workspaces import ensure_thread_workspace

    monkeypatch.setenv("JW_RESEARCH_BUDGET_MULTIPLIER", "1")
    binding = ensure_thread_workspace(
        "research-action-budget-test",
        tmp_path,
        first_request="solar research",
    )
    for _ in range(17):
        action, error = _spawn_research_action(
            {"cwd": binding.workspace},
            {"agent_type": "solar-planner", "message": "planning"},
        )
        assert action is not None
        assert error == ""
    action, error = _spawn_research_action(
        {"cwd": binding.workspace},
        {"agent_type": "solar-planner", "message": "planning"},
    )
    assert action is None
    assert "terminal" in error or "RESEARCH_ACTION_BUDGET_EXHAUSTED" in error


def test_posttool_timed_out_delegation_does_not_request_duplicate_spawn(tmp_path):
    import json

    from jw.codex_runtime.hook import _posttool_result
    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        "post-delegation-timeout-test",
        tmp_path,
        first_request="solar research",
    )
    result = _posttool_result(
        {
            "cwd": binding.workspace,
            "tool_name": "multi_agent_v1wait_agent",
            "tool_input": {"targets": ["child-1"], "timeout_ms": 1},
            "tool_response": json.dumps({"status": {}, "timed_out": True}),
        }
    )
    text = result["hookSpecificOutput"]["additionalContext"]
    assert "still running" in text
    assert "Do not spawn a duplicate" in text
    assert "child-1" in text


def test_runtime_context_includes_project_and_direct_inputs(tmp_path):
    import json

    from jw.codex_runtime.hook import _runtime_context

    workspace = tmp_path / "run"
    workspace.mkdir()
    (workspace / "input_manifest.json").write_text(
        json.dumps(
            {
                "project_inputs": [
                    {"path": "/project/input.csv", "role": "primary_data"}
                ],
                "inputs": [{"path": "/task/extra.csv", "role": "supplement"}],
            }
        ),
        encoding="utf-8",
    )
    text = _runtime_context(workspace)
    assert "/project/input.csv" in text
    assert "/task/extra.csv" in text


def test_runtime_context_maps_project_inputs_to_codex_host_paths(tmp_path):
    import json

    from jw.codex_runtime.hook import _runtime_context

    shared = tmp_path / "projects" / "default" / "shared"
    workspace = tmp_path / "projects" / "default" / "runs" / "run-1"
    (shared / "data").mkdir(parents=True)
    workspace.mkdir(parents=True)
    (workspace / "input_manifest.json").write_text(
        json.dumps(
            {
                "project_inputs": [
                    {"path": "/project/data/input.csv", "role": "primary_data"}
                ],
                "inputs": [{"path": "/inputs/extra.csv", "role": "supplement"}],
            }
        ),
        encoding="utf-8",
    )

    text = _runtime_context(workspace)

    assert f"Project shared data root (read-only host path): {shared.resolve()}" in text
    assert (
        f"/project/data/input.csv [primary_data] → {shared.resolve() / 'data' / 'input.csv'}"
        in text
    )
    assert (
        f"/inputs/extra.csv [supplement] → {workspace / 'inputs' / 'extra.csv'}" in text
    )


def test_stop_launches_detached_knowledge_growth_once(tmp_path, monkeypatch):
    import jw.codex_runtime.hook as hook

    monkeypatch.setattr(hook, "_HOOK_LOG", tmp_path / "hook-events.jsonl")
    monkeypatch.setenv("JW_KB_AUTO_GROWTH", "1")
    monkeypatch.setenv("JW_KB_AUTO_GROWTH_INTERVAL", "3600")
    launched = []

    class Process:
        pass

    def popen(*args, **kwargs):
        launched.append((args, kwargs))
        return Process()

    monkeypatch.setattr(hook.subprocess, "Popen", popen)
    hook._handle(
        {
            "hook_event_name": "Stop",
            "cwd": str(tmp_path),
            "transcript_path": "",
            "session_id": "s",
        }
    )
    hook._handle(
        {
            "hook_event_name": "Stop",
            "cwd": str(tmp_path),
            "transcript_path": "",
            "session_id": "s",
        }
    )
    assert len(launched) == 1
    assert "knowledge_growth_runner.py" in str(launched[0][0][0][1])
    assert launched[0][1]["start_new_session"] is True


def test_live_flare_request_injects_bounded_native_forecast_directive(tmp_path):
    from jw.codex_runtime.hook import _context

    text = _context(
        {"cwd": str(tmp_path)},
        prompt="请给我当前未来24小时耀斑预报",
    )
    assert "<flare_forecast_directive>" in text
    assert "jw_flare_forecast_24h" in text
    assert "exactly once" in text


def _flare_pretool_payload(tmp_path, records, *, tool_use_id="current-call"):
    transcript = tmp_path / "transcript.jsonl"
    transcript.write_text(
        "".join(json.dumps(record) + "\n" for record in records),
        encoding="utf-8",
    )
    return {
        "cwd": str(tmp_path),
        "transcript_path": str(transcript),
        "turn_id": "current-turn",
        "tool_use_id": tool_use_id,
        "tool_name": "mcp__jw__jw_flare_forecast_24h",
        "tool_input": {},
    }


def _flare_turn(turn_id, *items):
    return [
        {"type": "event_msg", "payload": {"type": "task_started", "turn_id": turn_id}},
        *({"type": "response_item", "payload": item} for item in items),
    ]


def _flare_call(call_id):
    return {
        "type": "function_call",
        "name": "jw_flare_forecast_24h",
        "call_id": call_id,
        "arguments": "{}",
    }


def test_flare_pretool_ignores_prompt_mentions_and_the_current_pending_call(tmp_path):
    from jw.codex_runtime.hook import _pretool_result

    records = _flare_turn(
        "current-turn",
        {
            "type": "message",
            "role": "assistant",
            "content": [
                {
                    "type": "output_text",
                    "text": "Call jw_flare_forecast_24h exactly once",
                }
            ],
        },
        _flare_call("current-call"),
    )

    result = _pretool_result(_flare_pretool_payload(tmp_path, records))

    assert result.get("hookSpecificOutput", {}).get("permissionDecision") != "deny"


def test_flare_pretool_allows_recovery_after_its_legacy_pre_execution_denial(
    tmp_path,
):
    from jw.codex_runtime.hook import (
        _FLARE_FORECAST_LEGACY_DENIAL,
        _pretool_result,
    )

    records = _flare_turn(
        "current-turn",
        _flare_call("rejected-call"),
        {
            "type": "function_call_output",
            "call_id": "rejected-call",
            "output": _FLARE_FORECAST_LEGACY_DENIAL,
        },
        _flare_call("current-call"),
    )

    result = _pretool_result(_flare_pretool_payload(tmp_path, records))

    assert result.get("hookSpecificOutput", {}).get("permissionDecision") != "deny"


@pytest.mark.parametrize(
    ("prior_output", "expected_reason"),
    [
        ('{"status":"ok","forecast":{"status":"completed"}}', "already ran"),
        (None, "execution state is unknown"),
        ("Permission denied by runtime", "already ran"),
    ],
)
def test_flare_pretool_blocks_prior_execution_or_ambiguous_state(
    tmp_path, prior_output, expected_reason
):
    from jw.codex_runtime.hook import _pretool_result

    records = _flare_turn("current-turn", _flare_call("prior-call"))
    if prior_output is not None:
        records.append(
            {
                "type": "response_item",
                "payload": {
                    "type": "function_call_output",
                    "call_id": "prior-call",
                    "output": prior_output,
                },
            }
        )
    records.append({"type": "response_item", "payload": _flare_call("current-call")})

    result = _pretool_result(_flare_pretool_payload(tmp_path, records))

    output = result["hookSpecificOutput"]
    assert output["permissionDecision"] == "deny"
    assert expected_reason in output["permissionDecisionReason"]


def test_flare_pretool_scopes_prior_call_guard_to_current_turn(tmp_path):
    from jw.codex_runtime.hook import _pretool_result

    records = _flare_turn(
        "previous-turn",
        _flare_call("previous-call"),
        {
            "type": "function_call_output",
            "call_id": "previous-call",
            "output": '{"status":"ok","forecast":{"status":"completed"}}',
        },
    )
    records.extend(_flare_turn("current-turn", _flare_call("current-call")))

    result = _pretool_result(_flare_pretool_payload(tmp_path, records))

    assert result.get("hookSpecificOutput", {}).get("permissionDecision") != "deny"


def test_flare_posttool_distinguishes_verified_delivery_from_failure(tmp_path):
    import json

    from jw.codex_runtime.hook import _posttool_result

    completed_response = json.dumps(
        {
            "status": "ok",
            "forecast": {"status": "completed"},
            "delivery_markdown": "forecast",
        }
    )
    completed = _posttool_result(
        {
            "cwd": str(tmp_path),
            "tool_name": "mcp__jw__jw_flare_forecast_24h",
            "tool_response": {
                "content": [{"type": "text", "text": completed_response}],
                "isError": False,
            },
        }
    )
    completed_text = completed["hookSpecificOutput"]["additionalContext"]
    assert "validated the receipt's artifact hashes and byte lengths" in completed_text
    assert "delivery_markdown" in completed_text
    direct_completed = _posttool_result(
        {
            "cwd": str(tmp_path),
            "tool_name": "mcp__jw__jw_flare_forecast_24h",
            "tool_response": completed_response,
        }
    )
    assert (
        "validated the receipt's artifact hashes"
        in direct_completed["hookSpecificOutput"]["additionalContext"]
    )

    failure = _posttool_result(
        {
            "cwd": str(tmp_path),
            "tool_name": "mcp__jw__jw_flare_forecast_24h",
            "tool_response": json.dumps(
                {
                    "status": "ok",
                    "forecast": {
                        "status": "not_issued",
                        "message": "input was not eligible",
                    },
                    "delivery_markdown": "explicit failure",
                }
            ),
        }
    )
    failure_text = failure["hookSpecificOutput"]["additionalContext"]
    assert "No validated completed forecast" in failure_text
    assert "Do not claim a forecast was issued" in failure_text

    bridge_error = _posttool_result(
        {
            "cwd": str(tmp_path),
            "tool_name": "mcp__jw__jw_flare_forecast_24h",
            "tool_response": {
                "content": [
                    {
                        "type": "text",
                        "text": json.dumps(
                            {"status": "error", "error": "bridge unavailable"}
                        ),
                    }
                ],
                "isError": False,
            },
        }
    )
    assert (
        "No validated completed forecast"
        in bridge_error["hookSpecificOutput"]["additionalContext"]
    )


def test_sync_user_mcp_servers_writes_stdio_config_and_removes_disabled(
    tmp_path, monkeypatch
):
    from jw.codex_runtime.jw_integrations import sync_user_mcp_servers

    home = tmp_path / "codex-home"
    home.mkdir()
    config_path = home / "config.toml"
    config_path.write_text(
        '# Managed by JW.\n\n[mcp_servers.manual]\ncommand = "keep-me"\n',
        encoding="utf-8",
    )
    configured = {
        "nasa-ads": {
            "transport": "stdio",
            "command": "npx",
            "args": ["-y", "scix-mcp"],
            "env": {"SCIX_API_TOKEN": "secret-token"},
            "tools": ["search", "citation_metrics"],
        },
        "wildcard": {
            "transport": "stdio",
            "command": "uvx",
            "args": ["example"],
            "tools": ["search_*"],
        },
        "remote-sse": {"transport": "sse", "url": "https://example.test/mcp"},
    }
    monkeypatch.setattr("jw.mcp.client.load_mcp_config", lambda: configured)

    result = sync_user_mcp_servers(home)

    assert result["synced"] == ["nasa-ads"]
    assert result["skipped"] == [
        {"name": "remote-sse", "reason": "unsupported-transport"},
        {"name": "wildcard", "reason": "unsupported-tool-filter"},
    ]
    parsed = tomllib.loads(config_path.read_text(encoding="utf-8"))
    assert parsed["mcp_servers"]["manual"]["command"] == "keep-me"
    assert parsed["mcp_servers"]["nasa-ads"]["command"] == "npx"
    assert parsed["mcp_servers"]["nasa-ads"]["args"] == ["-y", "scix-mcp"]
    assert parsed["mcp_servers"]["nasa-ads"]["env"]["SCIX_API_TOKEN"] == "secret-token"
    assert parsed["mcp_servers"]["nasa-ads"]["default_tools_approval_mode"] == "writes"
    assert parsed["mcp_servers"]["nasa-ads"]["enabled_tools"] == [
        "search",
        "citation_metrics",
    ]
    assert "wildcard" not in parsed["mcp_servers"]
    assert "secret-token" not in str(result)
    if sys.platform != "win32":
        assert oct(config_path.stat().st_mode & 0o777) == "0o600"

    configured["nasa-ads"]["enabled"] = False
    result = sync_user_mcp_servers(home)

    assert result["synced"] == []
    parsed = tomllib.loads(config_path.read_text(encoding="utf-8"))
    assert "nasa-ads" not in parsed["mcp_servers"]
    assert parsed["mcp_servers"]["manual"]["command"] == "keep-me"


BRIDGE_PROBE_CONTENT = {
    "purpose": "pretty-print a JSON file given as argv[1]",
    "script": (
        "import json, sys\n"
        "from pathlib import Path\n"
        "data = json.loads(Path(sys.argv[1]).read_text())\n"
        "print(json.dumps(data, sort_keys=True))\n"
    ),
    "self_test": {
        "argv": ["sample.json"],
        "files": {"sample.json": '{"b": 2, "a": 1}'},
        "expect_exit_code": 0,
        "expect_stdout_contains": '"a": 1',
    },
}
BRIDGE_SUITE_DEF = {
    "metric": "heidke_skill_score",
    "dataset": {"name": "fixed", "days": 4},
    "cases": [
        {"date": "d1", "flare_m1_next_day": True, "baseline_predicts_m1": True},
        {"date": "d2", "flare_m1_next_day": True, "baseline_predicts_m1": False},
        {"date": "d3", "flare_m1_next_day": False, "baseline_predicts_m1": True},
        {"date": "d4", "flare_m1_next_day": False, "baseline_predicts_m1": False},
    ],
}
BRIDGE_BENCH_SCRIPT = (
    "import json\n"
    "from pathlib import Path\n"
    "suite = json.loads(Path('suite.json').read_text())\n"
    "tp = fn = fp = tn = 0\n"
    "for case in suite['cases']:\n"
    "    observed, predicted = case['flare_m1_next_day'], case['baseline_predicts_m1']\n"
    "    if observed and predicted: tp += 1\n"
    "    elif observed and not predicted: fn += 1\n"
    "    elif predicted and not observed: fp += 1\n"
    "    else: tn += 1\n"
    "print(json.dumps({'tp': tp, 'fn': fn, 'fp': fp, 'tn': tn}))\n"
)


def test_mcp_bridge_executes_knowledge_objects_end_to_end(tmp_path, monkeypatch):
    """Execution agents reach probe/suite/counterexample tools through the bridge."""
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "knowledge_base"))
    monkeypatch.setenv("JW_KB_AUTO_SEED", "0")
    import jw.tools.knowledge_base as kb_tools

    monkeypatch.setattr(kb_tools, "_STORE", None)

    from jw.codex_runtime.mcp_bridge import (
        jw_kb_benchmark_run,
        jw_kb_caliber_change,
        jw_kb_caliber_log,
        jw_kb_probe_self_test,
        jw_kb_propose,
        jw_kb_repro_check,
    )

    probe = json.loads(
        jw_kb_propose(
            type="verifier_probe",
            title="bridge probe",
            content=BRIDGE_PROBE_CONTENT,
            source_type="derived",
            source_ref="test",
            confidence="high",
            workspace=str(tmp_path),
        )
    )
    assert probe["entry"]["status"] == "candidate"
    probe_id = probe["entry"]["id"]

    self_test = json.loads(jw_kb_probe_self_test(probe_id, workspace=str(tmp_path)))
    assert self_test["status"] == "ok"
    assert self_test["self_test"] == "pass"

    suite = json.loads(
        jw_kb_propose(
            type="benchmark_suite",
            title="bridge suite",
            content={
                "purpose": "hss",
                "suite": BRIDGE_SUITE_DEF,
                "script": BRIDGE_BENCH_SCRIPT,
            },
            source_type="derived",
            source_ref="test",
            confidence="high",
            workspace=str(tmp_path),
        )
    )
    suite_id = suite["entry"]["id"]

    run = json.loads(jw_kb_benchmark_run(suite_id, workspace=str(tmp_path)))
    assert run["status"] == "ok"
    assert '"tp": 1' in run["stdout"]

    counter = json.loads(
        jw_kb_propose(
            type="counterexample",
            title="bridge counterexample",
            content={
                "statement": "claim fails on the stored slice",
                "run_id": "run-0",
                "repro_script": (
                    "import json\n"
                    "from pathlib import Path\n"
                    "data = json.loads(Path('slice.json').read_text())\n"
                    "assert data['mode'] == 'failing'\n"
                ),
                "repro_data": {"slice.json": '{"mode": "failing"}'},
            },
            source_type="historical_run",
            source_ref="run-0",
            confidence="high",
            workspace=str(tmp_path),
        )
    )
    counter_id = counter["entry"]["id"]

    repro = json.loads(jw_kb_repro_check(counter_id, workspace=str(tmp_path)))
    assert repro["status"] == "ok"
    assert repro["quick_check"] == "reproduced"
    assert repro["reproduced"] is True

    changed = json.loads(
        jw_kb_caliber_change(
            suite_id,
            change_kind="method",
            reason="bridge rebook keeps the frozen suite",
            new_suite=BRIDGE_SUITE_DEF,
            new_script=BRIDGE_BENCH_SCRIPT,
            workspace=str(tmp_path),
        )
    )
    assert changed["status"] == "ok"
    assert changed["change_kind"] == "method"

    log = json.loads(jw_kb_caliber_log(suite_id))
    assert log["status"] == "ok"
    assert len(log["changes"]) == 1

    rejected = json.loads(
        jw_kb_caliber_change(
            suite_id,
            change_kind="measure",
            reason="no-op rebook",
            new_suite=BRIDGE_SUITE_DEF,
            workspace=str(tmp_path),
        )
    )
    assert rejected["status"] == "error"
    assert rejected["error_code"] == "caliber_measure_requires_new_fingerprint"


def test_pretool_hook_injects_workspace_for_knowledge_execution_tools():
    """The pretool hook binds every knowledge-execution call to the task cwd."""
    from jw.codex_runtime.hook import _pretool_result

    for tool_name in (
        "mcp__jw__jw_kb_probe_run",
        "mcp__jw__jw_kb_probe_self_test",
        "mcp__jw__jw_kb_benchmark_run",
        "mcp__jw__jw_kb_repro_check",
        "mcp__jw__jw_kb_caliber_change",
    ):
        result = _pretool_result(
            {
                "cwd": "/tmp/task-workspace",
                "tool_name": tool_name,
                "tool_input": {},
            }
        )

        output = result["hookSpecificOutput"]
        assert output["permissionDecision"] == "allow"
        assert output["updatedInput"]["workspace"] == "/tmp/task-workspace"


def test_sync_user_mcp_servers_writes_streamable_http_config(tmp_path, monkeypatch):
    from jw.codex_runtime.jw_integrations import sync_user_mcp_servers

    home = tmp_path / "codex-home"
    home.mkdir()
    configured = {
        "github": {
            "transport": "streamable_http",
            "url": "https://api.githubcopilot.com/mcp/",
            "headers": {"Authorization": "Bearer secret-token"},
        },
    }
    monkeypatch.setattr("jw.mcp.client.load_mcp_config", lambda: configured)

    result = sync_user_mcp_servers(home)

    assert result["synced"] == ["github"]
    parsed = tomllib.loads((home / "config.toml").read_text(encoding="utf-8"))
    server = parsed["mcp_servers"]["github"]
    assert server["url"] == "https://api.githubcopilot.com/mcp/"
    assert "command" not in server
    assert server["http_headers"]["Authorization"] == "Bearer secret-token"
    assert server["default_tools_approval_mode"] == "writes"
    assert "secret-token" not in str(result)
    if sys.platform != "win32":
        assert oct((home / "config.toml").stat().st_mode & 0o777) == "0o600"
