"""Contract tests for the six generic core sub-agent specs."""

from __future__ import annotations

from pathlib import Path

import yaml

from jw.codex_runtime import agent_settings
from jw.codex_runtime.jw_integrations import specialist_instructions, sync_jw_agents

ROOT = Path(__file__).resolve().parents[1]
CORE = ROOT / "jw" / "subagents" / "core"

CORE_FILES = {
    "planner-agent": "planner.yaml",
    "research-agent": "research.yaml",
    "code-agent": "code.yaml",
    "debug-agent": "debug.yaml",
    "data-analysis-agent": "data_analysis.yaml",
    "writing-agent": "writing.yaml",
}

LEGACY_MARKERS = (
    "/artifacts/",
    "/experiment_log.md",
    "<=7b",
    "2-3 searches",
    "5 searches",
    "stop after 5",
    "langgraph",
    "asyncsubagent",
    "async: true",
)


def _raw(name: str) -> str:
    return (CORE / CORE_FILES[name]).read_text(encoding="utf-8")


def _prompt(name: str) -> str:
    data = yaml.safe_load(_raw(name))
    return str(data[name]["system_prompt"])


def test_core_specs_remove_legacy_paths_and_share_workspace_contract() -> None:
    for name in CORE_FILES:
        raw = _raw(name).casefold()
        for marker in LEGACY_MARKERS:
            assert marker not in raw, f"{name} still contains {marker!r}"

        prompt = _prompt(name).casefold()
        for path in ("inputs/", "work/", "deliverables/"):
            assert path in prompt, f"{name} does not mention {path!r}"


def test_core_specs_encode_the_required_specialist_contracts() -> None:
    planner = _prompt("planner-agent").casefold()
    for token in (
        "hypothesis tree",
        "multi-branch",
        "experiment matrix",
        "variable changed",
        "expected signal",
        "falsification condition",
        "explore",
        "confirm",
        "exp_branch_start",
        "exp_branch_compare",
        "exp_branch_promote",
        "exp_branch_archive",
    ):
        assert token in planner, f"planner-agent is missing {token!r}"

    research_raw = _raw("research-agent")
    research = _prompt("research-agent").casefold()
    assert "knowledge-base-inspection" in research_raw
    for token in (
        "information gain",
        "kb_query",
        "kb_read",
        "mainstream methods",
        "counterexamples and failure modes",
        "evaluation protocols",
    ):
        assert token in research, f"research-agent is missing {token!r}"

    code = _prompt("code-agent").casefold()
    for token in (
        "full programming and shell access",
        "self-check probe",
        "before rerunning",
        "exp_branch_start",
        "exp_branch_compare",
        "exp_branch_promote",
        "exp_branch_archive",
    ):
        assert token in code, f"code-agent is missing {token!r}"

    debug = _prompt("debug-agent").casefold()
    for token in (
        "data leakage",
        "dimension or index misalignment",
        "seed sensitivity",
        "smallest deterministic reproduction",
        "regression probe",
    ):
        assert token in debug, f"debug-agent is missing {token!r}"

    analysis = _prompt("data-analysis-agent").casefold()
    for token in (
        "independent unit level",
        "paired bootstrap",
        "dual accounting",
        "old protocol",
        "new protocol",
    ):
        assert token in analysis, f"data-analysis-agent is missing {token!r}"

    writing = _prompt("writing-agent").casefold()
    for token in (
        "task.json",
        "input_manifest.json",
        "independently verified",
        "data fingerprint",
        "commit",
    ):
        assert token in writing, f"writing-agent is missing {token!r}"


def test_research_agent_exposes_local_wiki_tools() -> None:
    from jw.tools import get_builtin_tool_registry, get_tool_bundles
    from jw.utils import load_subagents

    specs = load_subagents(
        ROOT / "jw" / "subagents",
        tool_registry=get_builtin_tool_registry(),
        tool_bundles=get_tool_bundles(),
    )
    research = next(spec for spec in specs if spec["name"] == "research-agent")
    tool_names = {tool.name for tool in research["tools"]}

    assert {"kb_query", "kb_read"} <= tool_names
    assert "tavily_search" in tool_names


def test_sync_jw_agents_emits_updated_core_contracts(tmp_path: Path) -> None:
    home = tmp_path / "codex-home"

    result = sync_jw_agents(home)

    assert set(result["agents"]) == set(agent_settings.MODES)
    specs = agent_settings.active_specs(agent_settings.read_settings(tmp_path))
    expected = {
        "planner-agent": "hypothesis tree",
        "research-agent": "kb_query",
        "code-agent": "self-check probe",
        "debug-agent": "regression probe",
        "data-analysis-agent": "independent unit level",
        "writing-agent": "independently verified",
    }
    for name, token in expected.items():
        owner = agent_settings.OWNER[name]
        assert name in result["roles"][owner]["profiles"]
        instructions = specialist_instructions(specs[name])
        assert token in instructions.casefold(), (
            f"{name} generated role is missing {token!r}"
        )
        assert "/artifacts/" not in instructions
