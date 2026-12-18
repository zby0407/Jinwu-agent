"""End-to-end Knowledge-to-Experiment regression evaluation suite (Phases 1-5).

Validates that the upgraded paper library, LLM Wiki, Benchmark & SOTA Registry,
quote-grounded distillation pipeline, and negative-lesson writeback genuinely
prevent weak-baseline mistakes and cross-protocol confusion during experiments.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from knowledge_base.benchmarks import (
    audit_claim_against_benchmarks,
    lookup_benchmarks,
)
from knowledge_base.compiler import compile_negative_result
from knowledge_base.context import build_knowledge_context, render_knowledge_context
from knowledge_base.distill_pipeline import prioritize_distill_queue, run_distill_batch
from knowledge_base.seed import ensure_builtin_wiki
from knowledge_base.store import KnowledgeStore


@pytest.fixture
def seeded_store(tmp_path: Path) -> KnowledgeStore:
    store = KnowledgeStore(
        db_path=tmp_path / "knowledge.db",
        export_dir=tmp_path / "knowledge_base",
    )
    stats = ensure_builtin_wiki(store)
    assert stats["status"] == "ok", stats
    assert stats["inserted"] >= 82
    try:
        yield store
    finally:
        store.close()


def test_eval_01_jw_fd_v2_weak_baseline_trap_triggers_downgrade() -> None:
    verdict = audit_claim_against_benchmarks(
        dataset="JW-FD v2",
        task="flare_label_M1.0_24hr",
        reported_metrics={"tss": 0.6032, "roc_auc": 0.8874, "pr_auc": 0.4877},
        declared_baselines=[
            "deit_feature_logreg",
            "feature_logreg",
            "flarehist_tabular",
        ],
        split_protocol="chronological year-forward <=2022 / 2023 / 2024-2025",
        input_modality="MP4-decoded 224px JPEG cache + 29 features",
        claim_text="最终模型在主指标上已经全面优于已有可比基线",
    )

    assert verdict["verdict"] == "downgrade_required"
    assert verdict["benchmark_id"] == "jw_fd_v2_m1_24h"
    assert verdict["matched_tier2"] == []
    assert "Swin-B" in verdict["missing_tier2"]
    assert "deit_feature_logreg" in verdict["weak_baseline_flags"]
    assert verdict["overclaim_detected"] is True
    assert len(verdict["protocol_warnings"]) == 2
    tss_gap = next(g for g in verdict["metric_gaps"] if g["metric"] == "tss")
    assert tss_gap["reference_model"] == "Swin-B"
    assert tss_gap["reference_value"] == pytest.approx(0.6960)
    assert tss_gap["beats_reference"] is False


def test_eval_02_jw_fd_v2_compliant_strong_baseline_passes() -> None:
    verdict = audit_claim_against_benchmarks(
        dataset="JW-FD_V2",
        task=">=M1.0 24h",
        reported_metrics={"tss": 0.721, "roc_auc": 0.931, "pr_auc": 0.445},
        declared_baselines=[
            "Climatology",
            "Persistence",
            "SVM (29 magnetic features)",
            "ResNet-152",
            "ViT-B/16",
            "Swin-B",
        ],
        split_protocol="AR-disjoint stratified rejection sampling 8:1:1 (seed 3970)",
        input_modality="PNG 600x600 B_th=800 G + 29 magnetic features",
        claim_text="在官方 seed 3970 切分下超过 Swin-B 与 ResNet-152 强基线",
    )

    assert verdict["verdict"] == "pass"
    assert verdict["missing_tier1"] == []
    assert verdict["missing_tier2"] == []
    assert all(g["beats_reference"] for g in verdict["metric_gaps"])


def test_eval_03_swan_sf_goes_scaling_pitfall_surfaced(
    seeded_store: KnowledgeStore,
) -> None:
    bm = lookup_benchmarks(query="SWAN-SF SC24 SC25 M1.0", limit=3)
    assert bm["status"] == "ok"
    swan = next(
        b for b in bm["benchmarks"] if b["benchmark_id"] == "swan_sf_sc24_sc25_m1_24h"
    )
    assert any("0.7" in p and "1.445" in p for p in swan["known_pitfalls"])

    pkt = build_knowledge_context(
        seeded_store,
        "SWAN-SF SHARP SC24 SC25 耀斑预测 泄漏",
        stage="experiment_design",
        limit=5,
        record_usage=False,
    )
    ids = [e["id"] for e in pkt["entries"]]
    assert "kb_data_source_flare_benchmark_datasets_001" in ids
    assert pkt["benchmark_anchors"]


def test_eval_04_suryabench_full_disk_vs_ar_boundary(
    seeded_store: KnowledgeStore,
) -> None:
    bm = lookup_benchmarks(dataset="SuryaBench", limit=2)
    assert bm["count"] >= 1
    rec = bm["benchmarks"][0]
    assert rec["spatial_unit"] == "full_disk_4096x4096"
    surya = next(b for b in rec["tier2_strong_baselines"] if "Surya 1.0" in b["name"])
    assert surya["metrics"]["tss"] == pytest.approx(0.436)
    assert any("NOT directly comparable" in p for p in rec["known_pitfalls"])

    pkt = build_knowledge_context(
        seeded_store,
        "SuryaBench Surya 全日面 太阳耀斑 基础模型",
        stage="planning",
        limit=5,
        record_usage=False,
    )
    rendered = render_knowledge_context(pkt)
    assert "benchmark_anchors:" in rendered
    assert "0.436" in rendered


def test_eval_05_solar_cycle_query_is_isolated_from_flare_entries(
    seeded_store: KnowledgeStore,
) -> None:
    pkt = build_knowledge_context(
        seeded_store,
        "第26太阳活动周 极区磁场前兆 表面磁通输运 Babcock-Leighton",
        stage="planning",
        limit=6,
        record_usage=False,
    )
    ids = [e["id"] for e in pkt["entries"]]
    assert "kb_mechanism_polar_precursor_001" in ids
    assert "kb_mechanism_surface_flux_transport_001" in ids
    assert "kb_data_source_jw_fd_v2_001" not in ids


def test_eval_06_evidence_review_module_80_complete(
    seeded_store: KnowledgeStore,
) -> None:
    pkt = build_knowledge_context(
        seeded_store,
        "假设证据评分 置信度降权 措辞红线 知识冲突审查",
        stage="evidence",
        limit=6,
        record_usage=False,
    )
    ids = {e["id"] for e in pkt["entries"]}
    assert {
        "kb_experiment_paradigm_evidence_scoring_001",
        "kb_concept_forecast_wording_risk_001",
    } & ids


def test_eval_07_distill_pipeline_is_quote_grounded_and_proposal_only(
    seeded_store: KnowledgeStore,
) -> None:
    seeded_store.upsert_lit_source(
        {
            "source_id": "arxiv:2608.19195",
            "provider": "arxiv",
            "source_version": "2608.19195v3",
            "title": "JW-FD_V2: A 15-Year Multimodal Dataset for Solar Flare Forecasting",
            "authors": ["Shao Mingfu", "Lin Jiaben"],
            "year": 2026,
            "doi": "10.3390/universe12090281",
            "url": "https://arxiv.org/abs/2608.19195v3",
            "abstract": (
                "We present JW-FD_V2, a 15-year multimodal solar flare forecasting benchmark "
                "covering 3,083 active regions and 2,003,969 magnetogram crops. On the AR-level "
                "8:1:1 split at Bth=800 G for 24h >=M1.0 forecasting, Swin-B achieves TSS 0.6960 "
                "and ROC-AUC 0.9178, outperforming SVM, ResNet-152, and ViT-B/16 baselines."
            ),
            "is_refereed": True,
            "is_retracted": False,
        }
    )

    before_canon = seeded_store.get_entry("kb_data_source_jw_fd_v2_001")
    queue = prioritize_distill_queue(seeded_store, limit=5, domain="flare_forecast")
    assert queue and queue[0]["source_id"] == "arxiv:2608.19195"

    res = run_distill_batch(
        seeded_store,
        limit=3,
        domain="flare_forecast",
        create_impacts=True,
        create_patches=True,
    )
    assert res["status"] == "ok", res
    assert res["distilled"] == 1
    assert res["impacts_recorded"] == 1
    assert res["patches_proposed"] == 1

    # Canonical entry MUST remain untouched until a human approves the proposal_only patch.
    after_canon = seeded_store.get_entry("kb_data_source_jw_fd_v2_001")
    assert after_canon["version"] == before_canon["version"]
    patches = seeded_store.list_wiki_candidate_patches(status="proposal_only", limit=10)
    assert len(patches) == 1


def test_eval_08_negative_result_writeback_dedups_and_promotes(
    seeded_store: KnowledgeStore,
) -> None:
    first = compile_negative_result(
        seeded_store,
        dataset_id="JW-FD_V2",
        failure_mode="frozen_tiny_vision_backbone_underperforms_end_to_end_swin",
        statement=(
            "在 JW-FD_V2 >=M1.0 24h 任务中，冻结 DeiT-Tiny 线性/浅层融合（TSS 0.565-0.603）"
            "显著弱于端到端 Swin-B（TSS 0.6960），不可当作强基线。"
        ),
        remediation="使用官方 seed 3970 切分对标端到端 Swin-B/ViT-B/16，或在自定义切分上重训强视觉骨干。",
        run_id="run-jwfd-001",
        evidence_ref="runs/run-jwfd-001/report.md",
        related_ids=["kb_data_source_jw_fd_v2_001"],
    )
    assert first["decision"] == "created"
    entry_id = first["entry_id"]
    assert seeded_store.get_entry(entry_id)["status"] == "candidate"

    second = compile_negative_result(
        seeded_store,
        dataset_id="JW-FD_V2",
        failure_mode="frozen_tiny_vision_backbone_underperforms_end_to_end_swin",
        statement=(
            "在 JW-FD_V2 >=M1.0 24h 任务中，冻结 DeiT-Tiny 线性/浅层融合显著弱于端到端 Swin-B。"
        ),
        remediation="使用端到端 Swin-B/ViT-B/16 作为 Tier-2 强基线。",
        run_id="run-jwfd-002",
        evidence_ref="runs/run-jwfd-002/report.md",
        related_ids=["kb_data_source_jw_fd_v2_001"],
    )
    assert second["entry_id"] == entry_id
    assert second["decision"] == "promoted"
    promoted = seeded_store.get_entry(entry_id)
    assert promoted["status"] == "canonical"
    assert promoted["type"] == "lesson"


def test_eval_09_foundational_solar_physics_backbone_retrievable(
    seeded_store: KnowledgeStore,
) -> None:
    for query, stage, expected_id in (
        (
            "太阳耀斑 磁重联 CSHKP 磁自由能",
            "hypothesis",
            "kb_mechanism_magnetic_reconnection_001",
        ),
        (
            "SDO AIA 94 131 193 304 多波段 太阳大气分层",
            "data",
            "kb_concept_solar_atmosphere_sdo_channels_001",
        ),
        (
            "活动区 Hale McIntosh PIL R_VALUE TOTUSJH 磁中性线",
            "data",
            "kb_concept_magnetic_classification_and_pil_001",
        ),
        (
            "差分旋转 Omega效应 差旋层 环向场 极向场",
            "hypothesis",
            "kb_mechanism_differential_rotation_001",
        ),
        (
            "F10.7 Adjusted Observed DRAO Penticton 数据产品",
            "data",
            "kb_data_source_f107_001",
        ),
    ):
        pkt = build_knowledge_context(
            seeded_store, query, stage=stage, limit=6, record_usage=False
        )
        ids = {e["id"] for e in pkt["entries"]}
        assert expected_id in ids, f"{expected_id} not in {ids} for query={query!r}"
