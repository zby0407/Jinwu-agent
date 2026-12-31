import json
from types import SimpleNamespace

import pytest

from jw.codex_runtime import flare_replay, mcp_bridge
from jw.codex_runtime.jw_integrations import jw_developer_instructions
from jw.prompts import EXPERIMENT_WORKFLOW
from tests.test_flare_replay import grant, synthetic as synthetic, work as work


def test_concepts_and_research_have_no_compulsory_presentation():
    for instructions in (jw_developer_instructions(), EXPERIMENT_WORKFLOW):
        assert "GenUI is optional" in instructions
        assert "research JSON format" not in instructions
        assert "Do not skip the ```` ```genui" not in instructions
        assert "research_genui is already rendered" not in instructions
    for scope in (
        {"flare_reuse": True},
        {"flare_investigate": True},
        {"flare_swarm": True, "flare_investigate": True},
    ):
        directive = flare_replay.directive(scope, None)
        assert "已有程序" not in directive and "research_genui" not in directive


@pytest.mark.asyncio
async def test_chat_replay_keeps_evidence_without_inserting_a_card(
    work, synthetic, monkeypatch
):
    root, cwd = work
    grant(work, "只读复核全日面耀斑预测")
    (root / "runtime-state.json").write_text(
        json.dumps({"threads": {"a": {"cwd": str(cwd), "codexThreadId": "native"}}})
    )
    ctx = SimpleNamespace(
        request_context=SimpleNamespace(
            meta=SimpleNamespace(model_dump=lambda: {"threadId": "native"})
        )
    )

    def no_card(*args, **kwargs):
        pytest.fail("chat should not generate an automatic annotation")

    monkeypatch.setattr(flare_replay, "annotation", no_card)
    data = json.loads(await mcp_bridge.jw_flare_replay(ctx, action="diagnose"))
    assert data["status"] == "ok"
    assert data["diagnostics"]["m"]["episodes"]["fully_covered"] > 0
    assert len(data["receipt_sha256"]) == 64
    assert "research_genui" not in data
    assert "scientific_acceptance" not in data
