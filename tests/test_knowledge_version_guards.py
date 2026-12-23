"""Offline regression cases for versioned populations and registered dependencies."""

import json

import pytest

from jw.tools import knowledge_base as tools
from knowledge_base.literature import record_literature_entry_impact
from knowledge_base.revisit import review_constraints, revisit_evidence
from knowledge_base.seed import ensure_builtin_wiki
from knowledge_base.store import KnowledgeStore

DATA = "kb_data_source_jw_fd_v2_001"
SHARP = "kb_data_source_hmi_sharp_001"
LANDSCAPE = "kb_concept_flare_forecasting_sota_landscape_001"
BASELINES = "kb_experiment_paradigm_flare_baselines_001"


@pytest.fixture
def wiki(tmp_path, monkeypatch):
    with KnowledgeStore(tmp_path / "kb.db", export_dir=tmp_path / "wiki") as store:
        monkeypatch.setattr(tools, "_STORE", store)
        ensure_builtin_wiki(store)
        yield store


def _impact(wiki, entry_id, name, relation="qualifies"):
    quote = "A synthetic mask drift appeared during calibration."
    source = {"source_id": name, "abstract": quote}
    wiki.upsert_lit_source(source)
    record_literature_entry_impact(
        wiki,
        source_id=name,
        entry_id=entry_id,
        relation=relation,
        affected_fields=["valid_range"],
        rationale="检查掩膜变化。",
        scope={
            "question": "掩膜是否变化？",
            "watch_phrase": "synthetic mask drift",
            "next_check": "核对标定版本和掩膜边界。",
        },
        quote=quote,
        location="abstract",
    )
    return source


def _lookup(dataset):
    result = json.loads(
        tools.kb_benchmark_lookup.invoke({"dataset": dataset, "task": "M1.0"})
    )
    return result["benchmarks"][0]


def test_swan_dependency_precedes_watch_phrase_and_display_limits(wiki):
    claim = {
        "dataset": "SWAN-SF",
        "task": "M1.0",
        "declared_baselines": ["Climatology", "Persistence", "HGB", "SolarFlareNet"],
        "reported_metrics": {"tss": 0.99},
    }
    assert json.loads(tools.kb_benchmark_audit.invoke(claim))["verdict"] == "pass"
    sources = [_impact(wiki, SHARP, f"fixture:{i}") for i in range(14)]
    _impact(wiki, SHARP, "fixture:support", "supports")
    audit = json.loads(tools.kb_benchmark_audit.invoke(claim))
    assert audit["verdict"] == "downgrade_required"
    assert not audit["metric_gaps"]
    record = _lookup("SWAN-SF")
    assert record["pending_evidence"] == audit["pending_evidence"]
    assert {c["source_id"] for c in record["pending_evidence"]} == {
        source["source_id"] for source in sources
    }
    assert all("掩膜边界" in c["text"] for c in record["pending_evidence"])
    assert "0.72" not in json.dumps(record)
    assert "0.72" not in json.dumps(audit)
    assert review_constraints(wiki, "SWAN-SF 的基准？", []) == audit["pending_evidence"]
    page = json.loads(tools.kb_read.invoke({"entry_id": LANDSCAPE}))
    assert page["pending_evidence"] == audit["pending_evidence"]
    assert not _lookup("JW-FD").get("pending_evidence")
    assert not _lookup("SuryaBench").get("pending_evidence")
    assert not review_constraints(wiki, "日冕环加热", [wiki.get_entry(SHARP)])
    for source in sources:
        wiki.upsert_lit_source({**source, "is_retracted": True})
    assert json.loads(tools.kb_benchmark_audit.invoke(claim))["verdict"] == "pass"


def test_linked_scores_carry_checks_without_cross_dataset_contamination(wiki):
    _impact(wiki, DATA, "fixture:release")
    for page_id in (DATA, BASELINES, LANDSCAPE):
        page = json.loads(tools.kb_read.invoke({"entry_id": page_id}))
        assert "0.6125" in str(page["entry"])
        assert [c["entry_id"] for c in page["pending_evidence"]] == [DATA]
    assert not json.loads(tools.kb_read.invoke({"entry_id": SHARP}))["pending_evidence"]
    assert not _lookup("SWAN-SF").get("pending_evidence")
    assert not review_constraints(
        wiki, "不研究 JW-FD，讨论日冕环加热。", [wiki.get_entry(DATA)]
    )


def test_populations_match_edition_not_order_or_sample_size(wiki):
    entry = wiki.get_entry(DATA)
    entry["content"]["collection_method"] = (
        "训练集 220 区，验证集 40 区。ScienceDB 的 JW-FD_V2：327 区、123,456 帧。"
        "增 17 区至训练集。Universe 期刊摘要：310 区、113,456 帧。"
    )
    entry["version"] += 1
    wiki.update_entry(entry, changed_by="fixture", reason="independent counts")
    cases = [
        (
            {"doi": "10.3390/universe12090281"},
            "310 active regions.",
            "same_observation",
        ),
        ({"source_version": "V2"}, "327 active regions.", "same_observation"),
        ({"doi": "10.57760/sciencedb.019mg"}, "310 ARs.", "pending_difference"),
        ({"source_version": "V2"}, "期刊 310 区；V2 327 区。", "same_observation"),
        (
            {"source_version": "2"},
            "The test set contains 40 active regions. We have 327 total active regions.",
            "same_observation",
        ),
        ({}, "327 active regions.", "pending_scope"),
        ({"source_version": "V2"}, "310 ARs or 327 ARs.", "pending_scope"),
        ({"source_version": "V2"}, "期刊 310 区。", "pending_scope"),
        ({"source_version": "V3"}, "327 active regions.", "pending_scope"),
        (
            {"doi": "10.3390/universe12090281", "source_version": "V2"},
            "327 active regions.",
            "pending_scope",
        ),
        ({"source_version": "V2"}, "40 ARs in the test set.", "insufficient_evidence"),
        ({"source_version": "V2"}, "增 17 区至训练集。", "insufficient_evidence"),
    ]
    for i, (attrs, abstract, outcome) in enumerate(cases):
        wiki.upsert_lit_source(
            {
                "source_id": f"fixture:{i}",
                "title": "JW-FD",
                "abstract": abstract,
                **attrs,
            }
        )
        review = revisit_evidence(wiki)[0]["reviews"][0]
        assert review["outcome"] == outcome, review
        if outcome == "pending_difference":
            assert "327 区" in review["prior"]
        if outcome == "pending_scope":
            assert review["impact_id"]
