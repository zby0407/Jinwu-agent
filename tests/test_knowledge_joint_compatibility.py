"""Compatibility assertions for the two revised Wiki branches together."""

import pytest

from knowledge_base.literature import record_literature_entry_impact
from knowledge_base.revisit import revisit_evidence
from knowledge_base.scope import project_scope
from knowledge_base.seed import ensure_builtin_wiki
from knowledge_base.store import KnowledgeStore, default_db_path, default_export_dir
from research_planner.harness import build_natural_planner_request, build_planning_brief


@pytest.fixture
def project(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.setenv("JW_KB_EXPORT_DIR", str(tmp_path / "export"))
    monkeypatch.setenv("JW_KB_AUTO_SEED", "1")
    return tmp_path / "projects" / "alpha" / "runs" / "write"


def test_published_jwfd_populations_are_scoped_to_the_named_edition(project):
    with project_scope(project), KnowledgeStore() as store:
        ensure_builtin_wiki(store)
        entry = store.get_entry("kb_data_source_jw_fd_v2_001")
        text = entry["content"]["collection_method"]
        assert "期刊摘要：3,064 区" in text
        assert "ScienceDB 的 JW-FD_V2：3,083 区" in text
        for i, (doi, edition, count, expected) in enumerate(
            (
                ("10.3390/universe12090281", "journal", "3,064", "same_observation"),
                ("10.57760/sciencedb.019mg", "V2", "3,083", "same_observation"),
                ("10.57760/sciencedb.019mg", "V2", "3,064", "pending_difference"),
                ("10.3390/universe12090281", "journal", "3,083", "pending_difference"),
                ("", "", "3,083", "pending_scope"),
                ("10.3390/universe12090281", "V2", "3,064", "pending_scope"),
            )
        ):
            store.upsert_lit_source(
                {
                    "source_id": f"fixture:scope-{i}",
                    "doi": doi,
                    "source_version": edition,
                    "title": "JW-FD",
                    "abstract": f"JW-FD covers {count} active regions.",
                }
            )
            review = revisit_evidence(store)[0]["reviews"][0]
            assert review["outcome"] == expected, review
            if expected == "pending_difference":
                assert ("3,083" if edition == "V2" else "3,064") in review["prior"]
            if expected.startswith("pending"):
                assert review["impact_id"]
        assert store.get_entry(entry["id"]) == entry


def test_unclassified_followup_is_project_only_without_search_or_bootstrap(project):
    phrase = "synthetic calibration ribbon"
    request = build_natural_planner_request(f"Is {phrase} relevant?")
    empty = {"related_candidates": [], "open_conflicts": [], "pending_evidence": []}

    def brief():
        result = build_planning_brief(request)
        return {key: result[key] for key in empty}

    with project_scope(project), KnowledgeStore() as store:
        ensure_builtin_wiki(store)
        quote = "A synthetic calibration ribbon changed the mask."
        store.upsert_lit_source({"source_id": "fixture:alpha", "abstract": quote})
        record_literature_entry_impact(
            store,
            source_id="fixture:alpha",
            entry_id="kb_data_source_hmi_sharp_001",
            relation="qualifies",
            affected_fields=["valid_range"],
            location="abstract",
            rationale="Inspect mask calibration.",
            quote=quote,
            scope={
                "question": "Does the mask require calibration?",
                "watch_phrase": phrase,
                "next_check": "Recheck pixel scale.",
            },
        )
    with project_scope(project.with_name("new-session")):
        before = default_db_path().stat().st_mtime_ns
        result = brief()
        assert not result["related_candidates"] and not result["open_conflicts"]
        assert [c["source_id"] for c in result["pending_evidence"]] == ["fixture:alpha"]
        assert default_db_path().stat().st_mtime_ns == before
    with project_scope(project.parents[2] / "beta" / "runs" / "other"):
        assert brief() == empty
        assert not default_db_path().exists() and not default_export_dir().exists()
    assert brief() == empty
