import json
import re
from pathlib import Path

import pytest

from jw.codex_runtime import hook, research_control
from jw.codex_runtime.jw_integrations import jw_developer_instructions
from jw.prompts import EXPERIMENT_WORKFLOW, RESEARCH_GENUI_GUIDANCE


def test_research_genui_contract_reaches_both_runtimes():
    assert RESEARCH_GENUI_GUIDANCE in jw_developer_instructions()
    assert RESEARCH_GENUI_GUIDANCE in EXPERIMENT_WORKFLOW
    skill = Path(__file__).parents[1] / "jw/subagents/core/skills/genui/SKILL.md"
    research, diagram = re.findall(
        r"^```genui\n(.*?)^```$", skill.read_text(encoding="utf-8"), re.M | re.S
    )
    block = json.loads(research)
    assert block["type"] == "research"
    assert block["scope"] == "exploratory"
    assert len(block["hypotheses"]) >= 2
    for item in [
        block["diagnosis"],
        *block["hypotheses"],
        block["lineage"],
        block["decision"],
    ]:
        assert item["summary"] and item["detail"]
    assert "<style>" in diagram


@pytest.mark.parametrize(
    "mode,agent,prompt,disabled,expected",
    [
        ("review", "", "只读复核已有实验", False, True),
        ("execute", "", "比较下一轮预测方案", False, True),
        ("execute", "solar-data", "整理数据", False, False),
        ("execute", "", "预测未来24小时太阳耀斑", False, False),
        ("execute", "", "比较下一轮预测方案", True, False),
        ("clarify", "", "继续", False, False),
    ],
)
def test_research_genui_turn_context(
    monkeypatch, tmp_path, mode, agent, prompt, disabled, expected
):
    scope = {"mode": mode, "research": True, "goal": "全日面预测", "request": prompt}
    monkeypatch.setattr(research_control, "current_scope", lambda _: scope)
    monkeypatch.setattr(
        "jw.skill_settings.disabled_skill_names",
        lambda: {"genui"} if disabled else set(),
    )
    for name in ("_runtime_context", "_memory_context", "_wiki_context"):
        monkeypatch.setattr(hook, name, lambda *_: "")
    text = hook._context({"cwd": str(tmp_path)}, agent_type=agent, prompt=prompt)
    assert (RESEARCH_GENUI_GUIDANCE in text) is expected
    if "未来24小时" in prompt:
        assert "jw_flare_forecast_24h" in text
