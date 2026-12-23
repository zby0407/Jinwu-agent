import json
import sqlite3
from pathlib import Path

import pytest
import yaml

from jw.codex_runtime.hook import _wiki_context
from jw.tools import knowledge_base
from knowledge_base import export, seed, service
from knowledge_base.context import (
    _detect_domain_bundles,
    _load_bundle_entry_ids,
    build_knowledge_context,
)
from knowledge_base.export import export_path, render_markdown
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


def test_review_brief_does_not_initialize_or_repair_the_wiki(wiki, monkeypatch):
    request = build_natural_planner_request("Can we recover DEM?")
    for question in (
        "仅复核 DEM 数据",
        "只读模式：复核 JW-FD",
        "Read-only review of DEM",
    ):
        brief = build_planning_brief(build_natural_planner_request(question))
        assert brief["related_candidates"] == brief["open_conflicts"] == []
    assert not build_planning_brief(request, read_only=True)["related_candidates"]
    assert not (wiki / "knowledge.db").exists()
    assert not (wiki / "export").exists()
    with KnowledgeStore() as store:
        ensure_builtin_wiki(store)
        (store.export_dir / "index.md").unlink()
        assert build_planning_brief(request, read_only=True)["related_candidates"]
    before = {p: p.stat().st_mtime_ns for p in wiki.rglob("*") if p.is_file()}
    assert build_planning_brief(request, read_only=True)["related_candidates"]
    monkeypatch.setenv("JW_KB_AUTO_SEED", "off")
    assert build_planning_brief(request)["related_candidates"]
    assert before == {p: p.stat().st_mtime_ns for p in wiki.rglob("*") if p.is_file()}
    with KnowledgeStore(read_only=True) as store:
        with pytest.raises(sqlite3.OperationalError):
            store._conn.execute("DELETE FROM entries")


def test_brief_uses_included_question_not_task_label_or_unrelated_conflicts(
    wiki, monkeypatch
):
    def brief(question):
        request = build_natural_planner_request(question)
        request["task_name"] = "DEM_test"
        return build_planning_brief(request)

    assert not brief("讨论研究设计与局限")["related_candidates"]
    assert not (wiki / "knowledge.db").exists()
    monkeypatch.setattr(
        service,
        "conflicts",
        lambda store: {
            "conflicts": [
                {"canonical_id": f"kb_concept_{topic}_001", "candidate_id": "test"}
                for topic in ("thermal", "waves")
            ]
        },
    )
    hits = brief("别用之前的横波结论，研究发射量")
    assert hits["related_candidates"][0]["id"] == "kb_concept_thermal_001"
    assert all(row["valid_range"] == "thermal" for row in hits["related_candidates"])
    assert len(hits["open_conflicts"]) == 1
    for question in ("别用之前的横波结论，讨论研究设计与局限", "园艺研究设计与局限"):
        result = brief(question)
        assert result["related_candidates"] == result["open_conflicts"] == []


def test_legacy_planning_brief_bootstraps_without_a_new_topic(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "export"))
    monkeypatch.setenv("JW_KB_AUTO_SEED", "1")
    request = build_natural_planner_request("如何划分 JW-FD 的时间窗口？")
    assert not match_topics(request["research_question"])
    assert "kb_data_source_jw_fd_v2_001" in {
        hit["id"] for hit in build_planning_brief(request)["related_candidates"]
    }
    assert "flare_forecast" not in _detect_domain_bundles("活动区磁图的投影效应")
    assert "flare_forecast" in _detect_domain_bundles("用活动区磁图预报耀斑")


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


@pytest.mark.parametrize("target", ["page", "index.md", "overview.md", "log.md"])
def test_restart_finishes_only_unpublished_files(wiki, monkeypatch, target):
    publish = export._publish
    root = wiki / "export"
    written = []

    def interrupt(path, *args, **kwargs):
        if path.name == target or (
            target == "page" and path.name == "kb_concept_waves_001.md"
        ):
            raise OSError("disk full")
        publish(path, *args, **kwargs)
        written.append(path)

    monkeypatch.setattr(export, "_publish", interrupt)
    with KnowledgeStore() as store:
        result = ensure_builtin_wiki(store)
        assert result["inserted"] == 8 and result["status"] == "partial"
    with KnowledgeStore() as store:
        assert ensure_builtin_wiki(store)["status"] == "partial"
    good_pages = {path for path in written if path.parent != root}
    written.clear()
    target = None
    with KnowledgeStore() as store:
        result = ensure_builtin_wiki(store)
        assert result["status"] == "ok" and result["skipped"] == 8
        assert good_pages.isdisjoint(written)
        assert store._conn.total_changes == 0
        assert "- Pages: 8" in (root / "overview.md").read_text(encoding="utf-8")
        index = (root / "index.md").read_text(encoding="utf-8")
        log = (root / "log.md").read_text(encoding="utf-8")
        for entry in store.search():
            assert entry["id"] in index
            assert log.count(f"<!-- {entry['id']}:v1 -->") == 1
            assert len(store.list_versions(entry["id"])) == 1
            assert export_path(entry, root).read_text(
                encoding="utf-8"
            ) == render_markdown(entry)
        written.clear()
        assert ensure_builtin_wiki(store)["status"] == "ok"
        assert not written


def test_missing_page_with_old_receipt_does_not_rewrite_the_catalog(wiki):
    with KnowledgeStore() as store:
        ensure_builtin_wiki(store)
        root = store.export_dir
        entry = store.search()[0]
        path = export_path(entry, root)
        path.unlink()
        before = {p: p.stat().st_mtime_ns for p in root.rglob("*.md")}
    with KnowledgeStore() as store:
        assert ensure_builtin_wiki(store)["status"] == "ok"
        assert path.read_text(encoding="utf-8") == render_markdown(entry)
        assert all(p.stat().st_mtime_ns == t for p, t in before.items())
        assert store._conn.total_changes == 0


def test_repair_keeps_human_navigation_and_candidate_lifecycle(wiki):
    source = wiki / "wiki" / "concept_thermal.md"
    source.write_text(
        source.read_text(encoding="utf-8").replace(
            "type: concept", "type: concept\nstatus: candidate"
        ),
        encoding="utf-8",
    )
    root = wiki / "export"
    root.mkdir()
    for name in ("purpose.md", "schema.md", "index.md"):
        (root / name).write_text("手工索引", encoding="utf-8")
    with KnowledgeStore() as store:
        assert ensure_builtin_wiki(store)["status"] == "partial"
        entry = store.get_entry("kb_concept_thermal_001")
        assert entry["status"] == "candidate"
        path = export_path(entry, root)
        path.unlink()
        assert ensure_builtin_wiki(store)["status"] == "partial"
        assert path.read_text(encoding="utf-8") == render_markdown(entry)
        assert store.get_entry(entry["id"]) == entry
        for name in ("purpose.md", "schema.md", "index.md"):
            assert (root / name).read_text(encoding="utf-8") == "手工索引"
        (root / "index.md").unlink()
        assert ensure_builtin_wiki(store)["status"] == "ok"
        assert (root / "log.md").read_text(encoding="utf-8").count("<!--") == 8


@pytest.mark.parametrize("failure", ["page", "catalog", "edited"])
def test_interrupted_upgrade_preserves_snapshots_and_manual_edits(
    wiki, monkeypatch, failure
):
    key = "kb_concept_waves_001"
    with KnowledgeStore() as store:
        ensure_builtin_wiki(store)
        path = export_path(store.get_entry(key), store.export_dir)
        source = wiki / "wiki" / "concept_waves.md"
        source.write_text(source.read_text(encoding="utf-8") + "修订", encoding="utf-8")

        def fail(*args, **kwargs):
            raise OSError("interrupted")

        with monkeypatch.context() as patch:
            patch.setattr(
                seed,
                "refresh_wiki_catalog" if failure == "catalog" else "write_entry_page",
                fail,
            )
            result = ensure_builtin_wiki(store)
            assert result["updated"] == 1 and result["status"] == "partial"
    if failure == "edited":
        path.write_text("人工修改", encoding="utf-8")
    with KnowledgeStore() as store:
        result = ensure_builtin_wiki(store)
        assert result["updated"] == 0 and result["inserted"] == 0
        assert [v["changed_by"] for v in store.list_versions(key)] == [
            "builtin_seed",
            "builtin_seed_sync",
        ]
        log = (store.export_dir / "log.md").read_text(encoding="utf-8")
        assert log.count(f"<!-- {key}:v1 -->") == 1
        if failure == "edited":
            assert path.read_text(encoding="utf-8") == "人工修改"
            assert result["status"] == "partial" and f"{key}:v2" not in log
        else:
            assert result["status"] == "ok"
            assert path.read_text(encoding="utf-8") == render_markdown(
                store.get_entry(key)
            )
            assert log.count(f"<!-- {key}:v2 -->") == 1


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
