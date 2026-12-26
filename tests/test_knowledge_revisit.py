"""Local replays with synthetic summaries, not verbatim publications or real forecasts."""

import json
import sqlite3
from pathlib import Path

import pytest

from jw.codex_runtime import hook
from jw.tools import knowledge_base as tools
from knowledge_base import literature
from knowledge_base.context import render_knowledge_context
from knowledge_base.contracts import ContractError
from knowledge_base.distill_pipeline import prioritize_distill_queue
from knowledge_base.growth import run_growth_cycle
from knowledge_base.scope import project_scope
from knowledge_base.store import KnowledgeStore
from research_planner.harness import build_natural_planner_request, build_planning_brief

FLARE = "JW-FD 的 24h M1.0 基准成绩能直接用于 V2 比较吗？"
POLAR = "极区场前兆预测下一活动周峰值能否优于历史均值？"
DATA = "kb_data_source_jw_fd_v2_001"
PRECURSOR = "kb_mechanism_polar_precursor_001"

JOURNAL = {
    "source_id": "fixture:journal",
    "doi": "10.3390/universe12090281",
    "title": "JW-FD",
    "source_version": "journal",
    "abstract": "The JW-FD dataset covers 3,064 active regions.",
}
RELEASE = {
    "source_id": "fixture:ScienceDB",
    "doi": "10.57760/sciencedb.019mg",
    "title": "JW-FD_V2",
    "source_version": "V2",
    "abstract": "JW-FD_V2 covers 3,083 active regions. We updated labels and rebuilt the splits.",
}
COUNTER = {
    "source_id": "fixture:synthetic-hindcast",
    "title": "Polar field precursor at fixed lead time",
    "abstract": "In a synthetic cycle hindcast the polar field did not beat the historical mean at issue time.",
}


@pytest.fixture
def wiki(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "wiki"))
    monkeypatch.setattr(hook, "_memory_context", lambda *_: "")
    with project_scope(tmp_path), KnowledgeStore() as store:
        monkeypatch.setattr(tools, "_STORE", store)
        run_growth_cycle(store)
        yield store


def ask(workspace, query):
    packet = json.loads(
        hook._wiki_context(workspace, "solar-planner", query).splitlines()[1]
    )
    brief = build_planning_brief(build_natural_planner_request(query))
    pending = [
        item for item in packet["constraints"] if item["kind"] == "pending_evidence"
    ]
    assert brief["pending_evidence"] == pending
    assert brief["request"]["research_question"] == query
    rendered = render_knowledge_context(packet)
    main = hook._context({"cwd": str(workspace), "prompt": query}, prompt=query)
    for item in pending:
        assert item["status"] == "proposed"
        assert item["source_id"] in rendered and item["source_id"] in main
        assert "待核" in item["text"]
    return packet, "\n".join(c["text"] for c in pending)


@pytest.fixture
def single_edition(wiki):
    page = wiki.get_entry(DATA)
    page["title"] = "JW-FD_V2 十五年多模态太阳耀斑预测数据集与官方基线"
    page["content"]["collection_method"] = (
        "- **规模**：3,083 个独立 NOAA 活动区，2,003,969 帧时空配准的 600×600 像素磁图裁剪，关联 18,986 条 NOAA XRA 耀斑记录。"
    )
    page["version"] += 1
    wiki.update_entry(
        page, changed_by="fixture", reason="Freeze the single-edition b10851773 Wiki"
    )


@pytest.mark.usefixtures("single_edition")
def test_same_flare_question_before_after_and_recheck(wiki, tmp_path):
    original = wiki.get_entry(DATA)
    pages = wiki._conn.execute(
        "SELECT id,version,status FROM entries ORDER BY id"
    ).fetchall()
    before, warnings = ask(tmp_path, FLARE)
    assert not warnings
    assert before["benchmark_anchors"][0]["tier2_strong_baselines"][0]["metrics"]
    wiki.upsert_lit_source(JOURNAL)
    cycle = run_growth_cycle(wiki)
    assert all(j["status"] == "already_done" for j in cycle["jobs"])
    first = cycle["revisited"][0]["reviews"][0]
    assert first["outcome"] == "pending_difference"
    assert "3,083" in first["prior"] and "3,064" in first["quote"]
    wiki.upsert_lit_source(COUNTER)
    wiki.upsert_lit_source(RELEASE)
    reread = run_growth_cycle(wiki, distill_limit=1)["revisited"]
    assert len(reread) == 1 and reread[0]["source_id"] == RELEASE["source_id"]
    count, protocol = reread[0]["reviews"]
    assert count["rechecks"] == [first["impact_id"]]
    assert count["entry_id"] != protocol["entry_id"]
    assert protocol["outcome"] == "pending_scope"
    after, warnings = ask(tmp_path, FLARE)
    assert before["digest"] != after["digest"]
    for term in (
        "3,064",
        "3,083",
        JOURNAL["doi"],
        RELEASE["doi"],
        "不能跨版本移用成绩",
        "样本",
        "标签",
        "训练/验证/测试划分",
    ):
        assert term in warnings
    assert after["benchmark_anchors"]
    for anchor in after["benchmark_anchors"]:
        assert anchor["pending_evidence"]
        assert not any(b["metrics"] for b in anchor["tier2_strong_baselines"])
    audit = json.loads(
        tools.kb_benchmark_audit.invoke(
            {"dataset": "JW-FD", "task": "M1.0", "reported_metrics": {"tss": 0.99}}
        )
    )
    assert audit["verdict"] == "downgrade_required"
    assert audit["pending_evidence"] and not audit["metric_gaps"]
    assert "0.9248" not in json.dumps(audit)
    assert json.loads(tools.kb_read.invoke({"entry_id": DATA}))["pending_evidence"]
    assert wiki.get_entry(DATA) == original
    assert (
        wiki._conn.execute(
            "SELECT id,version,status FROM entries ORDER BY id"
        ).fetchall()
        == pages
    )
    assert not ask(tmp_path, "SWAN-SF 的活动区 24h 耀斑基线是什么？")[1]
    assert not ask(tmp_path, POLAR)[1]


def test_same_polar_question_synthetic_counterexample(wiki, tmp_path):
    original = wiki.get_entry(PRECURSOR)
    before, warnings = ask(tmp_path, POLAR)
    assert not warnings
    assert PRECURSOR in [e["id"] for e in before["entries"]]
    wiki.upsert_lit_source(
        {**COUNTER, "abstract": "Polar field precursor data are available."}
    )
    assert (
        run_growth_cycle(wiki)["revisited"][0]["reviews"][0]["outcome"]
        == "insufficient_evidence"
    )
    assert not ask(tmp_path, POLAR)[1]
    wiki.upsert_lit_source(COUNTER)
    run_growth_cycle(wiki)
    after, warnings = ask(tmp_path, POLAR)
    assert after["digest"] != before["digest"]
    for term in (
        "synthetic",
        "did not beat",
        "签发日",
        "提前量",
        "向前留出",
        "极小期",
        "不能据此否定",
    ):
        assert term in warnings
    assert not ask(tmp_path, FLARE)[1]
    assert wiki.get_entry(PRECURSOR) == original
    wiki.upsert_lit_source({**COUNTER, "url": "https://example.org/metadata"})
    assert run_growth_cycle(wiki)["revisited"] == []
    wiki.upsert_lit_source({**COUNTER, "source_version": "2"})
    assert (
        run_growth_cycle(wiki)["revisited"][0]["reviews"][0]["outcome"] == "no_change"
    )
    assert len(wiki.list_lit_entry_impacts()) == 1
    wiki.upsert_lit_source({**COUNTER, "source_version": "2", "is_retracted": True})
    assert not ask(tmp_path, POLAR)[1]
    assert wiki.get_entry(PRECURSOR) == original


def distill(store, source):
    return literature.distill_literature(
        store,
        source["source_id"],
        "mechanism",
        "Polar field precursor",
        {
            "claim": {
                "text": source["abstract"],
                "quote": source["abstract"],
                "location": "abstract",
            }
        },
        focus="polar field precursor",
        research_question="How does the polar field precursor perform?",
    )


def test_revision_identity_history_replay_and_nonpreferred(wiki, tmp_path):
    old = {**COUNTER, "source_version": "1", "is_refereed": True}
    new = {
        **old,
        "source_version": "2",
        "abstract": "The polar field precursor was informative at minimum.",
    }
    wiki.upsert_lit_source(old)
    first = distill(wiki, old)
    assert distill(wiki, old)["idempotent"]
    original_file = literature.fetch_literature(
        wiki, old["source_id"], literature_dir=tmp_path
    )
    assert not prioritize_distill_queue(wiki)
    assert wiki.upsert_lit_source(new)["delta_types"] == ["new_version"]
    assert prioritize_distill_queue(wiki)[0]["source_version"] == "2"
    new_file = literature.fetch_literature(
        wiki, new["source_id"], literature_dir=tmp_path
    )
    assert old["abstract"] in Path(original_file["path"]).read_text()
    assert new["abstract"] in Path(new_file["path"]).read_text()
    second = distill(wiki, new)
    assert first["entry_id"] != second["entry_id"]
    assert second["entry"]["status"] == "candidate"
    assert (
        first["entry"]["provenance"]["lit_revision"]
        != second["entry"]["provenance"]["lit_revision"]
    )
    assert wiki.upsert_lit_source(old)["ignored_replay"]
    assert distill(wiki, new)["entry_id"] == second["entry_id"]
    corrected = {**new, "abstract": "The polar field precursor was weak at minimum."}
    row = wiki.upsert_lit_source(corrected)
    assert prioritize_distill_queue(wiki)
    assert distill(wiki, corrected)["entry_id"] != second["entry_id"]
    assert wiki.upsert_lit_source(new)["ignored_replay"]
    preprint = {
        **old,
        "family_id": row["family_id"],
        "source_id": "fixture:preprint",
        "is_refereed": False,
        "source_version": "3",
    }
    assert not wiki.upsert_lit_source(preprint)["is_preferred"]
    assert prioritize_distill_queue(wiki)[0]["source_id"] == preprint["source_id"]
    assert distill(wiki, preprint)["source_id"] == preprint["source_id"]
    reviews = run_growth_cycle(wiki)["revisited"]
    assert len(reviews) == 4
    assert any(
        r["outcome"] == "pending_locator" and r["entry_id"] == first["entry_id"]
        for snapshot in reviews
        for r in snapshot["reviews"]
    )
    assert not run_growth_cycle(wiki)["revisited"]
    assert not wiki._conn.execute("PRAGMA foreign_key_check").fetchall()


def test_legacy_same_focus_migration(tmp_path):
    path = tmp_path / "kb.db"
    with KnowledgeStore(path, export_dir=tmp_path) as store:
        store.upsert_lit_source(COUNTER)
        old_id = distill(store, COUNTER)["entry_id"]
    with sqlite3.connect(path) as conn:
        conn.executescript("""
        ALTER TABLE lit_distillations RENAME TO saved;
        CREATE TABLE lit_distillations (
          source_id TEXT, family_id TEXT, focus_key TEXT, focus TEXT, research_question TEXT,
          research_request_sha256 TEXT, entry_id TEXT UNIQUE, relevance TEXT, created_at TEXT,
          PRIMARY KEY(source_id, focus_key), UNIQUE(family_id, focus_key));
        INSERT INTO lit_distillations SELECT source_id, family_id, focus_key, focus,
          research_question, research_request_sha256, entry_id, relevance, created_at FROM saved;
        DROP TABLE saved;
        DROP TABLE lit_revisions;
        ALTER TABLE lit_sources DROP COLUMN revision;
        """)
    with KnowledgeStore(path, export_dir=tmp_path) as store:
        assert distill(store, COUNTER)["entry_id"] == old_id
        new = {**COUNTER, "source_version": "2"}
        store.upsert_lit_source(new)
        new_id = distill(store, new)["entry_id"]
        assert old_id != new_id
    with KnowledgeStore(path, export_dir=tmp_path) as store:
        assert distill(store, new)["entry_id"] == new_id
        assert store.get_entry(old_id)


def test_grounded_followup_outside_builtin_questions(wiki, tmp_path):
    from jw.codex_runtime.mcp_bridge import jw_lit_impact_record

    entry = "kb_data_source_hmi_sharp_001"
    quote = "A synthetic mask drift appeared during calibration."
    wiki.upsert_lit_source({"source_id": "fixture:other", "abstract": quote})
    args = dict(
        source_id="fixture:other",
        entry_id=entry,
        relation="qualifies",
        affected_fields=["valid_range"],
        location="abstract",
        rationale="检查掩膜变化。",
        scope={
            "question": "掩膜是否变化？",
            "watch_phrase": "synthetic mask drift",
            "next_check": "对照标定版本和掩膜边界。",
        },
    )
    with pytest.raises(ContractError):
        literature.record_literature_entry_impact(wiki, **args, quote="fabricated")
    args.pop("location")
    scope = args.pop("scope")
    impact = json.loads(jw_lit_impact_record(**args, **scope, quote=quote))["impact"]
    run_growth_cycle(wiki)
    wiki.upsert_lit_source(
        {
            "source_id": "fixture:update",
            "abstract": "We audited synthetic mask drift in observations.",
        }
    )
    review = run_growth_cycle(wiki)["revisited"][0]["reviews"][0]
    assert review["rechecks"] == [impact["id"]]
    _, text = ask(tmp_path, "Is synthetic mask drift relevant?")
    assert "fixture:update" in text and "掩膜边界" in text
    assert not ask(tmp_path, POLAR)[1]
