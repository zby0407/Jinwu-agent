from jw.research_mode import evidence_level


def _report(verdict: str, grade: str, status: str = "confirmed") -> dict:
    return {
        "verdict": verdict,
        "evidence_grade": grade,
        "claim_checks": [
            {
                "source_refs": ["measurements.csv"],
                "recomputed_value": 9.0,
                "status": status,
            }
        ],
    }


def test_limited_support_with_caveats_is_not_counterevidence() -> None:
    report = _report("pass_with_limits", "B")
    report["counterevidence"] = ["Small sample limits population-level inference."]

    assert evidence_level(report) == "初步支持"


def test_only_failure_or_contradicted_claims_map_to_counterevidence() -> None:
    assert evidence_level(_report("fail", "A")) == "存在反证"
    assert evidence_level(_report("pass", "A", "contradicted")) == "存在反证"


def test_unassessable_or_missing_evidence_maps_to_insufficient() -> None:
    assert evidence_level(_report("not_assessable", "insufficient")) == "证据不足"
    assert evidence_level({"verdict": "pass", "evidence_grade": "B"}) == "证据不足"
    assert evidence_level(_report("pass", "insufficient")) == "证据不足"


def test_supported_grade_maps_to_exploratory_or_preliminary() -> None:
    assert evidence_level(_report("pass", "A")) == "初步支持"
    assert evidence_level(_report("pass", "B")) == "初步支持"
    assert evidence_level(_report("pass", "C")) == "探索性"
    assert evidence_level(_report("pass_with_limits", "D")) == "探索性"


def test_robust_review_requires_complete_isolated_reproduction() -> None:
    recalculation = {
        "return_code": 0,
        "input_unchanged": True,
        "sandbox_discarded": True,
        "input_sha256_before": "same",
        "input_sha256_after": "same",
    }

    assert (
        evidence_level(_report("pass", "A", "confirmed"), [recalculation]) == "稳健复核"
    )
    assert (
        evidence_level(_report("pass_with_limits", "A"), [recalculation]) == "初步支持"
    )
