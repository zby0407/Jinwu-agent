"""Built-in Wiki seed must be imported idempotently without lifecycle drift."""

from __future__ import annotations

from pathlib import Path

import yaml

from knowledge_base import service
from knowledge_base.seed import builtin_wiki_dir, ensure_builtin_wiki
from knowledge_base.store import KnowledgeStore


def _catalog_seeded_ids() -> list[str]:
    wiki_dir = builtin_wiki_dir()
    assert wiki_dir is not None
    catalog = yaml.safe_load(
        (wiki_dir / "_meta" / "entry_catalog.yaml").read_text(encoding="utf-8")
    )
    return [
        str(entry["id"])
        for entry in catalog["entries"]
        if entry.get("state") == "seeded"
    ]


def test_builtin_seed_import_is_idempotent_and_complete(tmp_path: Path) -> None:
    store = KnowledgeStore(
        db_path=tmp_path / "knowledge.db",
        export_dir=tmp_path / "knowledge_base",
    )
    try:
        first = ensure_builtin_wiki(store)
        assert first["status"] == "ok", first
        assert first["inserted"] == 424
        assert first["errors"] == []

        seeded_ids = _catalog_seeded_ids()
        assert len(seeded_ids) == len(set(seeded_ids)) == 419
        assert {
            "kb_data_source_jw_fd_v2_001",
            "kb_data_source_flare_benchmark_datasets_001",
            "kb_concept_flare_forecasting_sota_landscape_001",
            "kb_experiment_paradigm_flare_sota_benchmark_protocol_001",
            "kb_experiment_paradigm_evidence_scoring_001",
            "kb_concept_forecast_wording_risk_001",
            "kb_mechanism_polar_precursor_001",
            "kb_mechanism_surface_flux_transport_001",
            "kb_concept_solar_active_region_001",
            "kb_concept_solar_flare_001",
            "kb_mechanism_magnetic_reconnection_001",
            "kb_concept_magnetic_classification_and_pil_001",
            "kb_concept_solar_atmosphere_sdo_channels_001",
            "kb_experiment_paradigm_cme_arrival_001",
            "kb_experiment_paradigm_solar_wind_recurrence_001",
            "kb_experiment_paradigm_sep_warning_001",
            "kb_experiment_paradigm_geomagnetic_response_001",
            "kb_concept_sun_earth_events_001",
            "kb_experiment_paradigm_interior_recovery_001",
            "kb_experiment_paradigm_atmosphere_hotfraction_001",
            "kb_experiment_paradigm_diagnostics_dem_hot_001",
            "kb_experiment_paradigm_instruments_eve_gap_001",
            "kb_experiment_paradigm_methods_dem_test_001",
        }.issubset(seeded_ids)
        for entry_id in seeded_ids:
            entry = store.get_entry(entry_id)
            assert entry is not None, entry_id
            assert entry["status"] == "canonical", entry_id
            assert entry["content"], entry_id
            assert entry["provenance"]["imported_by"] == "builtin_seed"

        second = ensure_builtin_wiki(store)
        assert second["inserted"] == 0
        assert second["skipped"] == first["inserted"]
        assert second["errors"] == []
    finally:
        store.close()


def test_builtin_seed_does_not_resurrect_deprecated_entries(
    tmp_path: Path,
) -> None:
    store = KnowledgeStore(
        db_path=tmp_path / "knowledge.db",
        export_dir=tmp_path / "knowledge_base",
    )
    try:
        ensure_builtin_wiki(store)
        entry_id = "kb_concept_sunspot_cycle_001"
        service.deprecate(store, entry_id, reason="测试生命周期不被 seed 覆盖")

        stats = ensure_builtin_wiki(store)

        assert stats["inserted"] == 0
        assert stats["updated"] == 0
        assert store.get_entry(entry_id)["status"] == "deprecated"
    finally:
        store.close()


def test_builtin_seed_updates_unmodified_canonical_and_protects_manual_edits(
    tmp_path: Path,
) -> None:
    wiki = tmp_path / "wiki"
    wiki.mkdir()
    seed_a = wiki / "experiment_paradigm_demo_a.md"
    seed_b = wiki / "experiment_paradigm_demo_b.md"
    seed_a.write_text(
        """---
id: kb_experiment_paradigm_demo_a_001
type: experiment_paradigm
title: Demo Baseline Rule v1
source_type: literature
source_ref: arXiv:2608.19195
confidence: high
status: canonical
valid_range: demo
related_ids: []
---

Original baseline guidance.
""",
        encoding="utf-8",
    )
    seed_b.write_text(
        """---
id: kb_experiment_paradigm_demo_b_001
type: experiment_paradigm
title: Demo Human Edited Rule
source_type: literature
source_ref: arXiv:2508.14112
confidence: high
status: canonical
valid_range: demo
related_ids: []
---

Initial body.
""",
        encoding="utf-8",
    )

    store = KnowledgeStore(
        db_path=tmp_path / "knowledge.db",
        export_dir=tmp_path / "knowledge_base",
    )
    try:
        first = ensure_builtin_wiki(store, wiki_dir=wiki)
        assert first["inserted"] == 2
        assert first["updated"] == 0

        # Simulate a human edit on demo_b — seed sync must never overwrite it.
        entry_b = dict(store.get_entry("kb_experiment_paradigm_demo_b_001"))
        entry_b["content"] = {"design": "Human-reviewed custom override."}
        entry_b["version"] = int(entry_b["version"]) + 1
        store.update_entry(
            entry_b,
            changed_by="human_reviewer",
            reason="manual curation",
        )

        # Update both seed files in the repository.
        seed_a.write_text(
            seed_a.read_text(encoding="utf-8").replace(
                "Original baseline guidance.",
                "Upgraded dual-tier SOTA baseline guidance.",
            ),
            encoding="utf-8",
        )
        seed_b.write_text(
            seed_b.read_text(encoding="utf-8").replace(
                "Initial body.",
                "Upstream change that must not overwrite manual edit.",
            ),
            encoding="utf-8",
        )

        second = ensure_builtin_wiki(store, wiki_dir=wiki)
        assert second["inserted"] == 0
        assert second["updated"] == 1
        assert second["skipped"] == 1

        updated_a = store.get_entry("kb_experiment_paradigm_demo_a_001")
        assert updated_a["version"] == 2
        assert "dual-tier SOTA" in updated_a["content"]["design"]
        assert store.list_versions(updated_a["id"])[-1]["changed_by"] == (
            "builtin_seed_sync"
        )

        preserved_b = store.get_entry("kb_experiment_paradigm_demo_b_001")
        assert preserved_b["content"]["design"] == "Human-reviewed custom override."

        # Third run is completely idempotent.
        third = ensure_builtin_wiki(store, wiki_dir=wiki)
        assert third["inserted"] == 0
        assert third["updated"] == 0
        assert third["skipped"] == 2
    finally:
        store.close()
