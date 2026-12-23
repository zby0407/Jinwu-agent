import json
import sqlite3
from pathlib import Path

import pytest
import yaml

from jw.codex_runtime.hook import _wiki_context
from jw.tools import knowledge_base
from knowledge_base import service
from knowledge_base.context import _load_bundle_entry_ids, build_knowledge_context
from knowledge_base.export import export_path
from knowledge_base.seed import _seed_entries, builtin_wiki_dir, ensure_builtin_wiki
from knowledge_base.store import KnowledgeStore
from knowledge_base.topics import _normalize, match_topics
from research_planner.harness import build_natural_planner_request, build_planning_brief


@pytest.fixture
def wiki(tmp_path: Path, monkeypatch):
    root = tmp_path / "wiki"
    meta = root / "_meta"
    meta.mkdir(parents=True)
    monkeypatch.setenv("JW_BUILTIN_WIKI_DIR", str(root))
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "export"))
    monkeypatch.setenv("JW_KB_AUTO_SEED", "1")
    monkeypatch.setattr(knowledge_base, "_STORE", None)
    catalog, bundles, topics = [], {}, []
    for name, aliases in (
        ("waves", ["横波", "kink wave"]),
        ("thermal", ["发射量", "DEM"]),
    ):
        ids, files = [], []
        for kind in ("concept", "mechanism", "data_source", "experiment_paradigm"):
            stem = f"{kind}_{name}"
            key = f"kb_{stem}_001"
            path = f"{stem}.md"
            ids.append(key)
            files.append(path)
            catalog.append({"id": key, "path": path})
            (root / path).write_text(
                f"---\nid: {key}\ntype: {kind}\ntitle: {stem}\n"
                f"source_ref: test:{stem}\nvalid_range: {name}\n---\n"
                f"{aliases[0]}研究设计与局限。",
                encoding="utf-8",
            )
        bundles[name] = {"seed_entries": files}
        topics.append(
            {
                "id": name,
                "entry_ids": ids,
                "aliases": aliases,
                "questions": ["unrelated example"],
            }
        )
    (meta / "research_topics.json").write_text(json.dumps(topics), encoding="utf-8")
    for path, data in (
        ("manifest.yaml", {"task_bundles": bundles}),
        ("entry_catalog.yaml", {"entries": catalog}),
    ):
        (meta / path).write_text(
            yaml.safe_dump(data, sort_keys=False), encoding="utf-8"
        )
    yield tmp_path
    if knowledge_base._STORE:
        knowledge_base._STORE.close()


def test_aliases_are_terms_not_example_questions_or_substrings(wiki):
    assert not match_topics("unrelated example")
    assert not match_topics("demographic model")
    assert set(match_topics("Exclude DEM; how about kink–waves?")) == {"waves"}
    assert set(match_topics("只考虑发射量，不研究横波")) == {"thermal"}
    assert set(match_topics("横波会影响ＤＥＭ吗？")) == {"thermal", "waves"}


def test_tools_and_cold_planning_brief_use_live_pages(wiki):
    request = build_natural_planner_request("Are kink waves resolved?")
    brief = build_planning_brief(request)
    first = brief["related_candidates"][0]
    assert first["id"] == "kb_concept_waves_001"
    assert first["source_ref"] == "test:concept_waves"
    store = knowledge_base._get_store()
    service.deprecate(store, first["id"], reason="example withdrawn")
    entry = store.get_entry("kb_experiment_paradigm_waves_001")
    entry["provenance"]["grounding_blocked"] = True
    store.update_entry(entry, changed_by="human_reviewer", reason="pending review")
    results = json.loads(
        knowledge_base._query_knowledge_base("kink waves", type="data_source")
    )
    assert [r["id"] for r in results["results"]] == ["kb_data_source_waves_001"]
    assert not service.search(store, "kink waves", valid_range="unavailable")["results"]
    packet = build_knowledge_context(store, "kink waves", stage="planning")
    assert {e["id"] for e in packet["entries"]} == {
        "kb_data_source_waves_001",
        "kb_mechanism_waves_001",
    }
    assert not packet["benchmark_anchors"]
    assert ensure_builtin_wiki(store)["skipped"] == 8
    assert store.get_entry(first["id"])["status"] == "deprecated"


def test_no_implicit_import_when_disabled(wiki, monkeypatch):
    monkeypatch.setenv("JW_KB_AUTO_SEED", "0")
    brief = build_planning_brief(build_natural_planner_request("Can we recover DEM?"))
    assert not brief["related_candidates"]
    assert not knowledge_base._get_store().search()


def test_cross_topic_packet_has_live_designs_and_data_not_forecast_defaults(wiki):
    query = "How can DEM test kink waves in active region magnetograms?"
    (wiki / "task.json").write_text(
        json.dumps({"research_question": query, "thread_id": "joint"}), encoding="utf-8"
    )
    packet = json.loads(_wiki_context(wiki, "solar-planner").splitlines()[1])
    ids = {e["id"] for e in packet["entries"]}
    assert len(ids) == 6
    assert not packet["benchmark_anchors"]
    store = knowledge_base._get_store()
    assert ids == {row["entry_id"] for row in store.provenance_for_run("joint")}
    for topic in ("thermal", "waves"):
        for kind in ("experiment_paradigm", "data_source", "mechanism"):
            assert f"kb_{kind}_{topic}_001" in ids
    for stage, kind in (("data", "data_source"), ("hypothesis", "mechanism")):
        plan = build_knowledge_context(store, query, stage=stage, limit=2)
        assert {e["type"] for e in plan["entries"]} == {kind}
    results = service.search(store, query, limit=2)["results"]
    assert {e["valid_range"] for e in results} == {"waves", "thermal"}


def test_batch_seed_preserves_page_index_and_version_receipts(wiki):
    with KnowledgeStore() as store:
        trace = []
        store._conn.set_trace_callback(trace.append)
        assert ensure_builtin_wiki(store)["inserted"] == 8
        assert trace.count("COMMIT") == 1
        assert ensure_builtin_wiki(store)["skipped"] == 8
        log = (store.export_dir / "log.md").read_text(encoding="utf-8")
        index = (store.export_dir / "index.md").read_text(encoding="utf-8")
        for entry in store.search():
            assert log.count(f"<!-- {entry['id']}:v1 -->") == 1
            assert entry["id"] in index


def test_failed_batch_rolls_back_rows_fts_and_versions(wiki):
    with KnowledgeStore() as store:
        first = _seed_entries(wiki / "wiki")[0]
        with pytest.raises(sqlite3.IntegrityError):
            store.create_entries(
                [first, first], changed_by="builtin_seed", reason="test"
            )
        assert not store.get_entry(first["id"])
        assert not store.list_versions(first["id"])
        assert not store._conn.execute("SELECT id FROM entries_fts").fetchall()
        assert ensure_builtin_wiki(store)["inserted"] == 8


def test_sync_preserves_edited_export_and_rejects_unreviewed_replacement(wiki):
    with KnowledgeStore() as store:
        ensure_builtin_wiki(store)
        concept = store.get_entry("kb_concept_thermal_001")
        page = export_path(concept, store.export_dir)
        page.write_text(
            page.read_text(encoding="utf-8") + "编辑批注\n", encoding="utf-8"
        )
        source = wiki / "wiki" / "concept_thermal.md"
        source.write_text(
            source.read_text(encoding="utf-8") + "修改\n", encoding="utf-8"
        )
        proposal = wiki / "wiki" / "mechanism_thermal.md"
        proposal.write_text(
            proposal.read_text(encoding="utf-8").replace(
                "type: mechanism", "type: mechanism\nstatus: candidate"
            )
            + "待核结论\n",
            encoding="utf-8",
        )
        assert ensure_builtin_wiki(store)["skipped"] == 8
        assert page.read_text(encoding="utf-8").endswith("编辑批注\n")
        assert store.get_entry(concept["id"]) == concept
        assert store.get_entry("kb_mechanism_thermal_001")["version"] == 1


def test_cold_seed_does_not_overwrite_a_standalone_user_page(wiki):
    with KnowledgeStore() as store:
        entry = _seed_entries(wiki / "wiki")[0]
        path = export_path(entry, store.export_dir)
        path.parent.mkdir(parents=True)
        path.write_text("尚未同步的修订", encoding="utf-8")
        stats = ensure_builtin_wiki(store)
        assert stats["inserted"] == 7 and stats["status"] == "partial"
        assert [e["id"] for e in stats["errors"]] == [entry["id"]]
        assert not store.get_entry(entry["id"])
        assert path.read_text(encoding="utf-8") == "尚未同步的修订"


def test_published_research_topics_cover_real_evidence_pages():
    root = builtin_wiki_dir()
    meta = root / "_meta"
    topics = json.loads((meta / "research_topics.json").read_text(encoding="utf-8"))
    sources = json.loads(
        (meta / "sources" / "discipline_sources.json").read_text(encoding="utf-8")
    )
    bundles = _load_bundle_entry_ids(str(root))
    entries = _seed_entries(root)
    pages = {entry["id"]: entry for entry in entries}
    assert len(pages) == len(entries)
    assert len(topics) == len({topic["id"] for topic in topics}) == 19
    terms = {}
    ids = set()
    for topic in topics:
        group = set(topic["entry_ids"])
        assert group == bundles[topic["id"]]
        assert len(topic["layers"]) == 6
        assert all(topic["layers"].values())
        assert set().union(*topic["layers"].values()) == group
        for alias in topic["aliases"]:
            term = _normalize(alias)
            assert term and term not in terms, (term, terms.get(term), topic["id"])
            terms[term] = topic["id"]
        ids.update(group)
    assert len(ids) == 319
    assert len(sources) == len({s["id"] for s in sources}) == 522
    support = {key: set() for key in ids}
    for source in sources:
        assert source["locator"] and source["use"]
        assert source["url"] or source["doi"]
        assert source["level"] in {"metadata", "abstract", "section", "full"}
        for key in source["entry_ids"]:
            assert key in ids
            if source["level"] != "metadata":
                support[key].add(source["work_id"])
    for key in ids:
        page = pages[key]
        assert page["status"] == "canonical" and page["valid_range"]
        assert len(support[key]) >= 2, key
        assert set(page["related_ids"]) <= pages.keys()
        assert key not in page["related_ids"]


def test_default_planner_routes_cross_discipline_questions(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "exports"))
    monkeypatch.setenv("JW_KB_AUTO_SEED", "1")
    monkeypatch.setattr(knowledge_base, "_STORE", None)
    bundles = _load_bundle_entry_ids(str(builtin_wiki_dir()))
    cases = [
        (
            "用 IRIS 观测针状体，怎么区分多普勒位移和非热展宽？",
            ["instruments_space", "atmosphere_spicules", "diagnostics_lines"],
        ),
        (
            "Can a Bayesian inversion of differential emission measure resolve two temperature components?",
            ["methods_inverse", "diagnostics_dem"],
        ),
        (
            "Can line-of-sight magnetograms distinguish flux emergence from projection?",
            ["interior_flux"],
        ),
        (
            "用日冕环振荡的小波分析估计阻尼，怎样区分加热与配准误差？",
            ["atmosphere_loops", "methods_sampling"],
        ),
    ]
    with knowledge_base._get_store():
        for query, expected in cases:
            packet = json.loads(
                _wiki_context(tmp_path, "solar-planner", query).splitlines()[1]
            )
            hits = json.loads(knowledge_base._query_knowledge_base(query, limit=6))
            assert not packet["benchmark_anchors"]
            assert 1 <= len(packet["entries"]) <= 6
            for name in expected:
                assert any(e["id"] in bundles[name] for e in packet["entries"])
                assert any(e["id"] in bundles[name] for e in hits["results"])
            assert any(e["type"] == "experiment_paradigm" for e in packet["entries"])
