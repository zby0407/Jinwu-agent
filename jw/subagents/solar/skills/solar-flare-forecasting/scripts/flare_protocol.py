"""Recalculate a frozen full-disk replay and optionally test one extra input."""

import argparse
import csv
import json
from pathlib import Path

import numpy as np
from threadpoolctl import threadpool_limits

import full_disk_data as data
import run_full_disk_backtest as runner
import verify_full_disk_backtest as verifier
from flare_diagnostics import paired_months, slices

EXTRA = "flux_recent"
LEVELS = data.TARGETS


def development_profile(schedule, events, coverage, first_year):
    profile = {}
    issues = []
    for split in ("train", "calibration", "threshold"):
        mask = (schedule.split.to_numpy() == split) & (coverage >= 0.9)
        times = schedule.t.to_numpy()[mask]
        incomplete = int(
            (times - 90 * data.DAY < data.minute(f"{first_year}-01-01")).sum()
        )
        label = {"train": "训练段", "calibration": "校准段", "threshold": "选阈段"}[
            split
        ]
        if incomplete:
            issues.append(f"{label}有 {incomplete} 窗缺少完整 90 天目录历史")
        stats = {"eligible": len(times), "incomplete_history": incomplete}
        for level, floor in (("c", 1), ("m", 10)):
            starts = events.start_time[events.strength >= floor].to_numpy()
            lo = np.searchsorted(starts, times)
            hi = np.searchsorted(starts, times + data.DAY)
            positive = int((hi > lo).sum())
            clusters = np.cumsum(np.diff(starts) > 3 * data.DAY)
            ids = np.r_[0, clusters][lo[hi > lo]]
            n = len(np.unique(ids))
            stats[level] = {"positive": positive, "clusters": n}
            if n < 2 or positive == len(times):
                reason = f"只有 {n} 个事件簇" if n < 2 else "没有负窗"
                issues.append(
                    f"{label} {level.upper()}+ 正窗 {positive}/{len(times)}，{reason}"
                )
        profile[split] = stats
    return profile, issues


def raw_inputs(inputs, receipt, legacy):
    dates = receipt["boundaries_utc"]
    bounds = [data.minute(s) for s in dates]
    if (
        not data.minute("1970-01-01")
        <= bounds[0]
        < bounds[-1]
        <= data.minute("2021-01-01")
    ):
        raise ValueError("仅支持已查看的历史回放，不打开预留期文件")
    lag = receipt["lag_minutes"]
    schedule = data.schedule(bounds, lag)
    first_year = int(data.utc(bounds[0] - (0 if legacy else 90 * data.DAY))[:4])
    last_year = int(data.utc(bounds[-1] - 1)[:4])
    calendar = verifier.read_events(inputs, receipt, first_year, last_year)
    files = [inputs / name for name in sorted(receipt["input_sha256"])]
    events = data.read_catalog([p for p in files if p.suffix == ".csv"])
    for boundary in bounds[1:-1]:
        if (
            (events.start_time < boundary - data.DAY) & (events.time + lag >= boundary)
        ).any():
            raise ValueError("unavailable development label at boundary")
    first = bounds[0] - data.DAY - lag
    flux = data.read_flux([p for p in files if p.suffix == ".nc"], first, bounds[-1])
    offsets = schedule.t.to_numpy() - first
    available = np.r_[0, np.cumsum(np.isfinite(flux))]
    coverage = (available[offsets + data.DAY] - available[offsets]) / data.DAY
    past = (available[offsets - lag] - available[offsets - lag - data.DAY]) / data.DAY
    profile, issues = development_profile(schedule, events, coverage, first_year)
    for name, group in schedule.groupby("split"):
        if receipt["splits"][name] != {
            "first": group.issue_time.iloc[0],
            "last": group.issue_time.iloc[-1],
            "total": len(group),
            "scored_eligible": int((coverage[group.index] >= 0.9).sum()),
        }:
            raise ValueError(f"raw coverage mismatch for {name}")
    return calendar, profile, issues, schedule, events, coverage, past, flux, offsets


def legacy_scores(score):
    return {
        "sample": {
            "count": score["count"],
            "event_count": score["event_count"],
            "event_rate": round(score["event_rate"], 8),
        },
        "probability_metrics": {
            "brier_score": score["brier"],
            "baseline_brier_score": score["baseline_brier"],
            "brier_skill_score": score["brier_skill"],
        },
        "threshold_metrics": score,
        "development_pofd": score["development_pofd"],
        "test_within_cap": score["test_within_cap"],
    }


def contrast(rows, receipt, schedule, events, coverage, flux, offsets):
    lag = receipt["lag_minutes"]
    history, labels = data.event_features(events, schedule.t.to_numpy(), lag)
    summary, _, _ = data.flux_features(flux, offsets, lag)
    train, calibration = [
        (schedule.split.to_numpy() == split) & (coverage >= 0.9)
        for split in ("train", "calibration")
    ]
    evaluate = schedule.split.isin(["threshold", "test"]).to_numpy()
    dev = (schedule.split.to_numpy()[evaluate] == "threshold") & (
        coverage[evaluate] >= 0.9
    )
    for name in ("flux", EXTRA):
        for level in LEVELS:
            x = summary
            if name == EXTRA:
                recent = history[f"count_{level}_1d"].to_numpy() > 0
                x = np.column_stack([summary, recent])
            y = labels[level].to_numpy()
            with threadpool_limits(limits=1):
                p = runner.fit_probabilities(x, y, train, calibration, evaluate)
            if level == "m":
                p = np.minimum(p, [float(r[f"{name}_c"]) for r in rows])
            if name == "flux":
                if not np.allclose(
                    p, [float(r[f"flux_{level}"]) for r in rows], atol=1e-10, rtol=0
                ):
                    raise ValueError("父实验通量基线未复现，停止追加对照")
                continue
            threshold = runner.lock_threshold(
                y[evaluate][dev], p[dev], receipt["pofd_cap"]
            )
            for row, prob in zip(rows, p, strict=True):
                row[f"{name}_{level}"] = repr(float(prob))
            test = [r for r in rows if r["split"] == "test" and r[f"y_{level}"]]
            score = runner.verify(
                test,
                probability_column=f"{name}_{level}",
                outcome_column=f"y_{level}",
                baseline_column=f"climate_{level}",
                threshold=threshold,
            )
            negatives = dev & (y[evaluate] == 0)
            score["development_pofd"] = float((p[negatives] >= threshold).mean())
            score["test_within_cap"] = bool(
                (
                    p[(~dev) & (coverage[evaluate] >= 0.9) & (y[evaluate] == 0)]
                    >= threshold
                ).mean()
                <= receipt["pofd_cap"]
            )
            verifier.check_scores(rows, level, name, score, receipt["pofd_cap"])
            receipt["scores"][level][name] = score


def analyze(inputs, replay, *, add_recent=False, legacy=False, output=None):
    prefix = "xrs_ablation_" if legacy else ""
    receipt_path = replay / f"{prefix}receipt.json"
    pred_path = replay / f"{prefix}predictions.csv"
    raw = receipt_path.read_bytes()
    receipt = json.loads(raw)
    mode = (
        "exploratory_xrs_information_ablation_backtest"
        if legacy
        else "exploratory_backtest"
    )
    if (
        receipt["mode"] != mode
        or receipt["embargo_hours"] != 24
        or receipt["min_label_coverage"] != 0.9
        or not 0 <= receipt["pofd_cap"] <= 1
    ):
        raise ValueError("unknown replay policy")
    if verifier.sha(pred_path) != receipt["predictions_sha256"]:
        raise ValueError("prediction hash mismatch")
    with pred_path.open(newline="", encoding="utf-8-sig") as stream:
        rows = list(csv.DictReader(stream))
    scores = receipt["scores"]
    if legacy:
        for row in rows:
            for level in LEVELS:
                key = f"y_{level}"
                if row[key] in {"0.0", "1.0"}:
                    row[key] = row[key][0]
        for level in LEVELS:
            scores[level] = {
                name: legacy_scores(s) for name, s in scores[level].items()
            }
    calendar, profile, issues, schedule, events, coverage, past, flux, offsets = (
        raw_inputs(inputs, receipt, legacy)
    )
    verifier.check_rows(rows, receipt, calendar)
    mask = schedule.split.isin(["threshold", "test"]).to_numpy()
    for row, cov, valid in zip(rows, coverage[mask], past[mask], strict=True):
        if (
            abs(float(row["label_coverage"]) - cov) > 1e-8
            or abs(float(row["input_coverage"]) - valid) > 1e-8
        ):
            raise ValueError("per-window XRS coverage mismatch")
    models = verifier.MODELS
    test = [r for r in rows if r["split"] == "test"]
    for level in LEVELS:
        first = verifier.episodes(test, calendar[level], level, scores[level])
        if first["fully_covered"] < 2:
            issues.append(f"{level.upper()}+ 完整覆盖首发不足两次")
        train = profile["train"]
        if (
            not train["eligible"]
            or abs(
                float(rows[0][f"climate_{level}"])
                - train[level]["positive"] / train["eligible"]
            )
            > 1e-8
        ):
            raise ValueError("training climate does not match raw events")
        for name in models:
            verifier.check_scores(
                rows, level, name, scores[level][name], receipt["pofd_cap"]
            )
    if legacy:
        issues.append("旧版脚本仅复算，不用于追加训练")
    else:
        for script in (
            "full_disk_data.py",
            "run_full_disk_backtest.py",
            "verify_probabilistic_forecast.py",
            "validate_forecast_split.py",
        ):
            if receipt["code_sha256"].get(script) != verifier.sha(
                Path(__file__).with_name(script)
            ):
                issues.append(f"父实验脚本版本不一致：{script}")
    if add_recent:
        if issues:
            raise ValueError("；".join(issues))
        contrast(rows, receipt, schedule, events, coverage, flux, offsets)
        models = (*models, EXTRA)
    candidate = EXTRA if add_recent else "sequence"
    diagnostics = {}
    for level in LEVELS:
        group = slices(rows, scores[level], level, models)
        group["episodes"] = verifier.episodes(
            test, calendar[level], level, scores[level], models
        )
        group["paired_vs_flux"] = paired_months(
            rows, scores[level], level, candidate, "flux"
        )
        group["thresholds"] = {
            m: scores[level][m]["threshold_metrics"]["threshold"] for m in models
        }
        for r in rows:
            for m, th in group["thresholds"].items():
                r[f"alarm_{m}_{level}"] = int(float(r[f"{m}_{level}"]) >= th)
        diagnostics[level] = group
    if (
        receipt_path.read_bytes() != raw
        or verifier.sha(pred_path) != receipt["predictions_sha256"]
        or any(
            verifier.sha(inputs / k) != v for k, v in receipt["input_sha256"].items()
        )
    ):
        raise ValueError("input changed during replay")
    report = {
        "status": "limited" if issues else "ok",
        "limitations": issues,
        "parent_sha256": verifier.sha(receipt_path),
        "parent_predictions_sha256": receipt["predictions_sha256"],
        "input_sha256": receipt["input_sha256"],
        "parent_code_sha256": receipt["code_sha256"],
        "code_sha256": {
            p: verifier.sha(Path(__file__).with_name(p))
            for p in (
                "flare_protocol.py",
                "flare_diagnostics.py",
                "verify_full_disk_backtest.py",
                "full_disk_data.py",
                "validate_forecast_split.py",
                "run_full_disk_backtest.py",
                "verify_probabilistic_forecast.py",
            )
        },
        "versions": {
            "numpy": np.__version__,
            "pandas": runner.pd.__version__,
            "sklearn": runner.sklearn.__version__,
        },
        "candidate": candidate,
        "reference": "flux",
        "boundaries_utc": receipt["boundaries_utc"],
        "lag_minutes": receipt["lag_minutes"],
        "pofd_cap": receipt["pofd_cap"],
        "development": profile,
        "diagnostics": diagnostics,
        "scientific_acceptance": False,
    }
    if output is not None:
        output.mkdir()
        with (output / "predictions.csv").open(
            "w", newline="", encoding="utf-8"
        ) as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)
        report["predictions_sha256"] = verifier.sha(output / "predictions.csv")
        (output / "diagnostics.json").write_text(
            json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2),
            encoding="utf-8",
        )
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path)
    parser.add_argument("replay", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--add-recent", action="store_true")
    parser.add_argument("--legacy", action="store_true")
    args = parser.parse_args()
    result = analyze(
        args.inputs,
        args.replay,
        add_recent=args.add_recent,
        legacy=args.legacy,
        output=args.output,
    )
    print(json.dumps(result, ensure_ascii=False, allow_nan=False))
