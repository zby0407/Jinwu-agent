import csv
import importlib.util
import json
from io import StringIO
from pathlib import Path

import pytest

SCRIPT = (
    Path(__file__).resolve().parents[1]
    / "jw/subagents/solar/skills/solar-flare-forecasting/scripts/flare_diagnostics.py"
)
spec = importlib.util.spec_from_file_location("flare_diagnostics", SCRIPT)
assert spec is not None
assert spec.loader is not None
diagnostics = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diagnostics)

SCORES = {
    "history": {"threshold_metrics": {"threshold": 0.8}},
    "climate": {"threshold_metrics": {"threshold": 0.5}},
}
MODELS = ("history", "climate")


def test_summary_preserves_threshold_precision_and_averages_tied_ranks():
    rows = list(
        csv.DictReader(
            StringIO(
                "y_c,history_c,climate_c\n"
                "1.0,0.8,0.3\n"
                "0.0,0.8,0.3\n"
                "1,0.7999999999999999,0.3\n"
                "0,0.4,0.3\n"
                "0,0.1,0.3\n"
                ",,\n"
            )
        )
    )
    report = diagnostics.summarize(rows, SCORES, "c", MODELS)
    assert report["history"] == {
        "n": 5,
        "positive": 2,
        "mean_p": pytest.approx(0.58),
        "rate": 2 / 5,
        "auc": 0.75,
        "brier": pytest.approx(0.178),
        "tp": 1,
        "fp": 1,
        "tn": 2,
        "fn": 1,
        "pod": 1 / 2,
        "pofd": 1 / 3,
        "far": 1 / 2,
        "tss": 1 / 2 - 1 / 3,
        "accuracy": 3 / 5,
    }
    assert report["climate"]["auc"] == 0.5
    assert report["climate"]["far"] is None
    assert report["climate"]["tss"] == 0


def test_empty_summary_has_only_zero_counts_and_null_metrics():
    report = diagnostics.summarize([{"y_m": ""}], SCORES, "m", MODELS)
    counts = {"n", "positive", "tp", "fp", "tn", "fn"}
    for stats in report.values():
        for key, value in stats.items():
            assert value == 0 if key in counts else value is None


@pytest.mark.parametrize(("label", "probability"), [("nan", "0"), ("0", "nan")])
def test_invalid_scored_windows_are_not_silently_dropped(label, probability):
    rows = [{"y_m": label, "history_m": probability}]
    with pytest.raises(ValueError, match="expected"):
        diagnostics.summarize(rows, SCORES, "m", ("history",))


def test_slices_use_issue_year_and_prior_activity_not_future_outcomes():
    rows = list(
        csv.DictReader(
            StringIO(
                "issue_time,split,y_m,persistence_m,history_m,climate_m\n"
                "2019-12-01T00:00:00Z,threshold,1,0,0.7,0.5\n"
                "2020-12-31T18:00:00Z,test,0,1,0.7,0.5\n"
                "2021-01-01T00:00:00Z,test,1,0,0.8,0.5\n"
                "2021-01-01T06:00:00Z,test,0,1,0.9,0.5\n"
                "2021-01-01T12:00:00Z,test,,0,0.2,0.5\n"
            )
        )
    )
    report = diagnostics.slices(rows, SCORES, "m", MODELS)
    assert report["threshold"]["history"]["fn"] == 1
    assert report["test"]["history"]["n"] == 3
    assert report["test"]["history"]["tss"] == 0.5
    assert report["test"]["climate"]["tss"] == 0
    assert set(report["years"]) == {"2020", "2021"}
    assert report["years"]["2020"]["history"]["tn"] == 1
    assert report["years"]["2021"]["climate"]["fp"] == 1
    recent = report["recent"]["history"]
    quiet = report["quiet"]["history"]
    assert recent["pofd"] == 0.5
    assert recent["pod"] is recent["auc"] is recent["tss"] is None
    assert quiet["pod"] == 1
    assert quiet["pofd"] is quiet["auc"] is quiet["tss"] is None
    json.dumps(report, allow_nan=False)


def test_bootstrap_pools_paired_months_with_unequal_window_counts():
    """The 95% range is 3–9 longer months out of 12, or 50–90% of windows."""
    rows = []
    for year, days, p_negative, q_negative in [
        (2020, 3, "0.6", "1"),
        (2021, 1, "0.8", "0"),
    ]:
        for month in range(1, 7):
            for day in range(1, days + 1):
                for y in ("0", "1"):
                    rows.append(
                        {
                            "issue_time": f"{year}-{month:02}-{day:02}T0{6 * int(y)}:00:00Z",
                            "split": "test",
                            "y_c": y,
                            "history_c": "1" if y == "1" else p_negative,
                            "climate_c": "1" if y == "1" else q_negative,
                        }
                    )
    result = diagnostics.paired_months(rows, SCORES, "c", *MODELS)
    assert result["months"] == 12
    assert result["tss"] == pytest.approx([0, 0.8])
    assert result["brier"] == pytest.approx([-0.256, 0])
    assert diagnostics.paired_months(rows[::-1], SCORES, "c", *MODELS) == result


def test_bootstrap_requires_scored_test_months_and_enough_defined_draws():
    rows = [
        {
            "issue_time": f"2020-{month:02}-01T00:00:00Z",
            "split": "test",
            "y_m": "0",
            "history_m": "0.6",
            "climate_m": "0.6",
        }
        for month in range(1, 13)
    ]
    rows[0]["y_m"] = ""
    rows.append(
        {**rows[-1], "split": "threshold", "issue_time": "2019-12-01T00:00:00Z"}
    )
    assert diagnostics.paired_months(rows, SCORES, "m", *MODELS) == {
        "months": 11,
        "tss": None,
        "brier": None,
    }
    rows[0]["y_m"] = "1"
    assert diagnostics.paired_months(rows, SCORES, "m", *MODELS) == {
        "months": 12,
        "tss": None,
        "brier": [0, 0],
    }
