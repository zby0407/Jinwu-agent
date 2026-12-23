import json
from pathlib import Path

import pytest

from jw.codex_runtime.hook import _wiki_context
from jw.tools import knowledge_base
from knowledge_base import service
from knowledge_base.context import build_knowledge_context
from knowledge_base.seed import ensure_builtin_wiki
from knowledge_base.store import KnowledgeStore


@pytest.fixture
def store(tmp_path: Path, monkeypatch):
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "exports"))
    monkeypatch.setenv("JW_KB_AUTO_SEED", "1")
    monkeypatch.setattr(knowledge_base, "_STORE", None)
    with knowledge_base._get_store() as store:
        yield store


@pytest.mark.parametrize(
    ("query", "tasks"),
    [
        ("日冕物质抛射擦过地球时如何检验到达偏差？", ["cme_arrival"]),
        ("Can a halo CME miss Earth?", ["cme_arrival"]),
        ("冕洞预测高速流，如何对比前一转？", ["solar_wind_recurrence"]),
        ("How reliable is solar wind recurrence?", ["solar_wind_recurrence"]),
        ("GOES 高能质子通量达标前能预警吗？", ["sep_warning"]),
        ("Are flare-triggered SEP forecasts timely?", ["sep_warning"]),
        ("上游观测对地磁暴能有多少提前量？", ["geomagnetic_response"]),
        ("Can Kp predict the Dst minimum?", ["geomagnetic_response"]),
        (
            "CME 在太阳风中传播时，SEP 和磁暴都要发生吗？",
            [
                "cme_arrival",
                "solar_wind_recurrence",
                "sep_warning",
                "geomagnetic_response",
            ],
        ),
    ],
)
def test_planner_receives_relevant_research_designs(
    store: KnowledgeStore, tmp_path: Path, query, tasks
):
    (tmp_path / "task.json").write_text(
        json.dumps({"thread_id": "sun-earth", "research_question": query}),
        encoding="utf-8",
    )
    context = _wiki_context(tmp_path, "solar-planner")
    packet = json.loads(context.splitlines()[1])
    entries = {e["id"]: e for e in packet["entries"]}
    assert packet["query"] == query
    assert packet["stage"] == "planning"
    assert not packet["benchmark_anchors"]
    assert not any("flare" in key for key in entries)
    if len(tasks) > 1:
        assert "kb_concept_sun_earth_events_001" in entries
    assert {row["entry_id"] for row in store.provenance_for_run("sun-earth")} == set(
        entries
    )
    for task in tasks:
        entry = entries[f"kb_experiment_paradigm_{task}_001"]
        assert entry["status"] == "canonical"
        assert "doi:" in entry["source_ref"]
        assert "签发" in entry["excerpt"]["design"]
        assert all(store.get_entry(key) for key in entry["related_ids"])


@pytest.mark.parametrize(
    ("query", "expected"),
    [
        ("耀斑是否伴随 CME？", "flare_cme_association"),
        ("GOES XRS flare forecast HSS for Sep 2017", "flare"),
        ("GOES 预报耀斑，不考虑质子事件", "flare"),
        ("Does magnetogram Bz help forecast flares?", "flare"),
        ("怀柔磁场与第26活动周预测", "polar_precursor"),
    ],
)
def test_related_terms_do_not_switch_the_task(store: KnowledgeStore, query, expected):
    packet = build_knowledge_context(store, query, stage="planning")
    assert any(expected in e["id"] for e in packet["entries"])
    assert not any(
        e["id"].endswith(
            (
                "_cme_arrival_001",
                "_solar_wind_recurrence_001",
                "_sep_warning_001",
                "_geomagnetic_response_001",
            )
        )
        for e in packet["entries"]
    )


def test_bundle_recall_respects_live_eligibility_and_feedback(store: KnowledgeStore):
    task = "kb_experiment_paradigm_sep_warning_001"
    source = "kb_data_source_goes_protons_001"
    service.deprecate(store, task, reason="withdrawn")
    entry = store.get_entry(source)
    entry["provenance"]["grounding_blocked"] = True
    store.update_entry(entry, changed_by="human_reviewer", reason="pending review")
    stats = ensure_builtin_wiki(store)
    assert not stats["errors"]
    assert stats["inserted"] == stats["updated"] == 0
    candidate = service.propose(
        store,
        entry_type="counterexample",
        title="SEP onset counterexample",
        content={"statement": "SEP onset differs.", "run_id": "synthetic"},
        source_type="historical_run",
        source_ref="synthetic",
        confidence="low",
        related_ids=["kb_concept_sep_thresholds_001"],
    )["entry"]
    packet = build_knowledge_context(store, "SEP", stage="planning")
    roles = {e["id"]: e["usage_role"] for e in packet["entries"]}
    assert not {task, source}.intersection(roles)
    assert roles[candidate["id"]] == "candidate"
    assert roles["kb_concept_sep_thresholds_001"] == "contested_canonical"
    filtered = build_knowledge_context(
        store, "SEP", stage="data", valid_range="no-such-range"
    )
    assert not filtered["entries"]
