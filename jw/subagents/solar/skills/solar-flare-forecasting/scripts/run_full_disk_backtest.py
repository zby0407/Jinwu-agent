"""Exploratory 6-hourly, 24-hour full-disk C+/M+ information ablation."""

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd
import sklearn
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

from full_disk_data import (
    DAY,
    TARGETS,
    annual_files,
    event_features,
    flux_features,
    minute,
    read_catalog,
    read_flux,
    schedule,
)
from verify_probabilistic_forecast import verify


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def lock_threshold(y, p, cap):
    if y.shape != p.shape or not np.isin(y, [0, 1]).all():
        raise ValueError("expected one binary outcome per forecast")
    if not 0 <= cap <= 1 or not np.isfinite(p).all() or (p < 0).any() or (p > 1).any():
        raise ValueError("invalid calibrated probabilities or POFD cap")
    positive, negative = np.sort(p[y == 1]), np.sort(p[y == 0])
    if not len(positive) or not len(negative):
        raise ValueError("both outcomes required in threshold period")
    thresholds = np.unique(np.r_[p, 1.0])[::-1]
    pod = (len(positive) - np.searchsorted(positive, thresholds)) / len(positive)
    pofd = (len(negative) - np.searchsorted(negative, thresholds)) / len(negative)
    allowed = np.flatnonzero(pofd <= cap)
    if not len(allowed):
        raise ValueError("no attainable threshold satisfies POFD cap")
    best = allowed[np.argmax((pod - pofd)[allowed])]
    return float(thresholds[best])


def fit_probabilities(x, y, train, calibration, evaluate):
    model = HistGradientBoostingClassifier(
        max_iter=80,
        learning_rate=0.07,
        max_leaf_nodes=15,
        min_samples_leaf=80,
        early_stopping=False,
        random_state=42,
    ).fit(x[train], y[train])
    calibrator = LogisticRegression().fit(
        model.decision_function(x[calibration])[:, None], y[calibration]
    )
    scores = model.decision_function(x[evaluate])[:, None]
    return calibrator.predict_proba(scores)[:, 1]


def evaluate_models(rows, labels, history, summary, sequence, coverage, cap):
    usable = coverage >= 0.90
    masks = {
        name: (rows.split.to_numpy() == name) & usable for name in rows.split.unique()
    }
    for name in ("train", "calibration", "threshold"):
        mask = masks[name]
        if (labels.loc[mask].nunique() != 2).any():
            raise ValueError(f"missing coverage or one outcome in {name}")
    evaluate = rows.split.isin(["threshold", "test"]).to_numpy()
    out = rows.loc[evaluate, ["issue_time", "cutoff", "split"]].copy()
    out["label_coverage"] = coverage[evaluate]
    out["input_coverage"] = summary[evaluate, -1]
    dev, test = masks["threshold"][evaluate], masks["test"][evaluate]
    models = {
        "history": history.to_numpy(),
        "flux": summary,
        "sequence": np.column_stack([summary.astype(np.float32), sequence]),
    }
    for level in TARGETS:
        y = labels[level].to_numpy()
        out[f"y_{level}"] = labels[level].where(usable).astype("Int64")
        out[f"persistence_{level}"] = (history[f"count_{level}_1d"] > 0).astype(int)
        out[f"climate_{level}"] = y[masks["train"]].mean()
        for name, x in models.items():
            p = fit_probabilities(x, y, masks["train"], masks["calibration"], evaluate)
            if level == "m":
                p = np.minimum(p, out[f"{name}_c"].to_numpy())
            out[f"{name}_{level}"] = p

    thresholds = {}
    for level in TARGETS:
        for name in models:
            thresholds[name, level] = lock_threshold(
                labels[level].to_numpy()[masks["threshold"]],
                out[f"{name}_{level}"].to_numpy()[dev],
                cap,
            )

    report = {}
    for level in TARGETS:
        y = labels[level].to_numpy()[evaluate]
        if len(np.unique(y[test])) != 2:
            raise ValueError(f"test period lacks both outcomes for {level}")
        baseline = out[f"climate_{level}"].to_numpy()
        report[level] = {}
        for name in ["climate", "persistence", *models]:
            p = out[f"{name}_{level}"].to_numpy()
            threshold = thresholds.get((name, level), 0.5)
            result = verify(
                pd.DataFrame(
                    {
                        "probability": p[test],
                        "outcome": y[test],
                        "baseline_probability": baseline[test],
                    }
                ).to_dict("records"),
                threshold=threshold,
            )
            if result["status"] != "ok":
                raise ValueError(result["issues"])
            result["development_pofd"] = float((p[dev & (y == 0)] >= threshold).mean())
            result["test_within_cap"] = (
                float((p[test & (y == 0)] >= threshold).mean()) <= cap
            )
            report[level][name] = result
    return out, report


def run(inputs: Path, output: Path, dates: list[str], lag: int, cap: float):
    if not 0 <= cap <= 1:
        raise ValueError("invalid POFD cap")
    if output.resolve().is_relative_to(inputs.resolve()):
        raise ValueError("outputs cannot be stored in the input snapshot")
    if output.exists():
        raise FileExistsError("use a new output directory for each experiment")
    boundaries = [minute(s) for s in dates]
    rows = schedule(boundaries, lag)
    catalog, xrs = annual_files(inputs, boundaries[0], boundaries[-1])
    files = catalog + xrs
    hashes = {path.relative_to(inputs).as_posix(): digest(path) for path in files}
    events = read_catalog(catalog)
    for boundary in boundaries[1:-1]:
        if (
            (events.start_time < boundary - DAY) & (events.time + lag >= boundary)
        ).any():
            raise ValueError("a development label is not available by the next period")
    times = rows.t.to_numpy()
    history, labels = event_features(events, times, lag)
    first = boundaries[0] - DAY - lag
    flux = read_flux(xrs, first, boundaries[-1])
    summary, sequence, coverage = flux_features(flux, times - first, lag)
    with threadpool_limits(limits=1):
        predictions, scores = evaluate_models(
            rows, labels, history, summary, sequence, coverage, cap
        )
    if any(digest(p) != hashes[p.relative_to(inputs).as_posix()] for p in files):
        raise ValueError("input changed during backtest")
    receipt = {
        "mode": "exploratory_backtest",
        "boundaries_utc": dates,
        "lag_minutes": lag,
        "pofd_cap": cap,
        "min_label_coverage": 0.9,
        "embargo_hours": 24,
        "splits": {
            split: {
                "first": part.issue_time.iloc[0],
                "last": part.issue_time.iloc[-1],
                "total": len(part),
                "scored_eligible": int((coverage[part.index] >= 0.9).sum()),
            }
            for split, part in rows.groupby("split", sort=False)
        },
        "input_sha256": hashes,
        "code_sha256": {
            name: digest(Path(__file__).with_name(name))
            for name in (
                "full_disk_data.py",
                "run_full_disk_backtest.py",
                "verify_probabilistic_forecast.py",
                "validate_forecast_split.py",
            )
        },
        "versions": {
            "sklearn": sklearn.__version__,
            "pandas": pd.__version__,
            "numpy": np.__version__,
        },
        "scores": scores,
    }
    output.mkdir(parents=True)
    predictions.to_csv(output / "predictions.csv", index=False)
    receipt["predictions_sha256"] = digest(output / "predictions.csv")
    (output / "receipt.json").write_text(
        json.dumps(receipt, indent=2, allow_nan=False), encoding="utf-8"
    )
    return receipt


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--dates",
        nargs=5,
        required=True,
        metavar=("TRAIN", "CALIBRATION", "THRESHOLD", "TEST", "END"),
    )
    parser.add_argument("--lag-minutes", type=int, required=True)
    parser.add_argument("--pofd-cap", type=float, required=True)
    args = parser.parse_args()
    result = run(args.inputs, args.output, args.dates, args.lag_minutes, args.pofd_cap)
    print(json.dumps(result["splits"]))
