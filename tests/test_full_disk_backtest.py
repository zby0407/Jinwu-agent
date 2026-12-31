import csv
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

SCRIPTS = (
    Path(__file__).resolve().parents[1]
    / "jw/subagents/solar/skills/solar-flare-forecasting/scripts"
)


@pytest.fixture
def replay(monkeypatch):
    monkeypatch.syspath_prepend(str(SCRIPTS))
    import full_disk_data as data
    import run_full_disk_backtest as runner
    import verify_full_disk_backtest as verifier

    return data, runner, verifier


def test_full_disk_checks_entire_prediction_window_and_latest_input(replay):
    data, _, _ = replay
    rows = [
        {"split": "val", "issue_time": data.utc(0), "available": data.utc(-1)},
        {"split": "calib", "issue_time": data.utc(360), "available": data.utc(360)},
    ]
    result = data.validate_rows(
        rows, group_column=None, availability_column="available"
    )
    assert any("overlap" in issue for issue in result["issues"])
    assert any("not available" in issue for issue in result["issues"])
    rows[1]["issue_time"] = data.utc(1440)
    assert (
        data.validate_rows(rows, group_column=None, availability_column="available")[
            "status"
        ]
        == "ok"
    )
    assert data.validate_rows(rows + rows, group_column=None)["status"] == "error"
    assert data.validate_rows(rows)["status"] == "error"


def test_onset_is_not_a_known_peak_and_right_edge_is_exclusive(replay):
    data, _, _ = replay
    events = pd.DataFrame(
        {
            "start_time": [-30, -17, -5, 0, 1440],
            "time": [-29, -15, 10, 12, 1441],
            "strength": [1, 12, 20, 2, 100],
        }
    )
    features, labels = data.event_features(events, np.array([0]), 15)
    assert features.count_c_1d.item() == 1
    assert features.count_m_1d.item() == 0
    assert features.max_c.item() == 1
    assert labels.iloc[0].tolist() == [1, 0]


def test_year_end_flare_and_precision_loss(replay, tmp_path):
    data, _, _ = replay
    csv_path = tmp_path / "sci_xrsf-l2-flrpt_geo_y1999_v1-0-1.csv"
    header = "start_time,time,flare_id,flare_class\n"
    row = "1999-12-31 23:56:00,2000-01-01 00:08:00,199912312356,C2.4\n"
    csv_path.write_text(header + row)
    events = data.read_catalog([csv_path])
    assert (events.time - events.start_time).item() == 12
    csv_path.write_text(
        header + row.replace("2000-01-01 00:08:00", "1999-12-31 23:56:00")
    )
    with pytest.raises(ValueError, match="precision"):
        data.read_catalog([csv_path])


def test_future_flux_cannot_change_predictors(replay):
    data, _, _ = replay
    raw = np.linspace(-8, -4, 3000, dtype=np.float32)
    ix = np.array([1500])
    a, b, c = data.flux_features(raw, ix, 15)
    raw[1485:] = np.nan
    d, e, f = data.flux_features(raw, ix, 15)
    assert b.shape == (1, 1440)
    np.testing.assert_allclose(a, d)
    np.testing.assert_allclose(b, e)
    assert c.item() == 1 and f.item() == 0
    raw[:] = np.nan
    a, b, _ = data.flux_features(raw, ix, 15)
    assert a[0, -1] == 0 and np.isnan(b).all()


def test_threshold_reproduction_preserves_equal_scores_and_obeys_cap(replay):
    _, runner, verifier = replay
    y = np.array([1, 1, 0, 0, 0, 0])
    p = np.array([0.9, 0.5, 0.5, 0.5, 0.3, 0.1])
    assert runner.lock_threshold(y, p, 0.25) == 0.9
    assert verifier.development_threshold(list(zip(p, y)), 0.25) == 0.9
    with pytest.raises(ValueError, match="no attainable"):
        runner.lock_threshold(y, np.ones(len(y)), 0.1)
    with pytest.raises(ValueError, match="both outcomes"):
        runner.lock_threshold(np.zeros(len(y)), p, 0.1)


def test_end_to_end_replay_and_independent_refusal(replay, tmp_path):
    nc = pytest.importorskip("netCDF4")
    data, runner, verifier = replay
    inputs = tmp_path / "inputs"
    (inputs / "catalog").mkdir(parents=True)
    (inputs / "xrs").mkdir()
    catalog = inputs / "catalog/sci_xrsf-l2-flrpt_geo_y2014_v1-0-1.csv"
    clock = data.minute("2014-01-01")
    with catalog.open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["start_time", "time", "flare_id", "flare_class"])
        for d in range(0, 128, 3):
            onset = clock + d * 1440 + 5
            writer.writerow(
                [
                    data.utc(onset),
                    data.utc(onset + 6),
                    d,
                    "M1.3" if d % 2 == 0 else "C4.2",
                ]
            )
    file = inputs / "xrs/sci_xrsf-l2-avg1m_g15_y2014_v2-3-0.nc"
    with nc.Dataset(file, "w") as dataset:
        n = 128 * 1440
        dataset.createDimension("time", n)
        t = dataset.createVariable("time", "f8", ("time",))
        t.units = "seconds since 2000-01-01 12:00:00 UTC"
        t[:] = (clock + np.arange(n)) * 60 - 946728000
        flux = dataset.createVariable("xrsb_flux", "f4", ("time",))
        flux.units = "W/m2"
        flux[:] = 1e-7
        flag = dataset.createVariable("xrsb_flag", "u2", ("time",))
        flag.flag_meanings = "good_data bad_data"
        flag[:] = 0
        flag[-1440:] = 1
    output = tmp_path / "replay"
    dates = ["2014-04-02", "2014-04-11", "2014-04-20", "2014-04-29", "2014-05-09"]
    receipt = runner.run(inputs, output, dates, 15, 0.1)
    report = verifier.audit(inputs, output)
    assert report["status"] == "verified"
    assert report["m"]["flux"]["n"] < receipt["splits"]["test"]["total"]
    with pytest.raises(FileExistsError):
        runner.run(inputs, output, dates, 15, 0.1)
    receipt_path = output / "receipt.json"
    original = receipt_path.read_bytes()
    changed = json.loads(original)
    changed["scores"]["m"]["flux"]["threshold_metrics"]["threshold"] = 0.0
    receipt_path.write_text(json.dumps(changed))
    with pytest.raises(ValueError, match="threshold not reproduced"):
        verifier.audit(inputs, output)
    changed = json.loads(original)
    changed["scores"]["c"]["sequence"]["probability_metrics"]["brier_score"] = 0.99
    receipt_path.write_text(json.dumps(changed))
    with pytest.raises(ValueError, match="brier_score mismatch"):
        verifier.audit(inputs, output)
    receipt_path.write_bytes(original)
    predictions = output / "predictions.csv"
    rows = pd.read_csv(predictions, float_precision="round_trip")
    assert rows.iloc[-1].isna()["y_m"]
    rows.loc[0, ["sequence_c", "sequence_m"]] = [0.2, 0.9]
    rows.to_csv(predictions, index=False, float_format="%.17g")
    with pytest.raises(ValueError, match="hash mismatch"):
        verifier.audit(inputs, output)
    receipt["predictions_sha256"] = verifier.sha(predictions)
    (output / "receipt.json").write_text(json.dumps(receipt))
    with pytest.raises(ValueError, match="nested"):
        verifier.audit(inputs, output)
