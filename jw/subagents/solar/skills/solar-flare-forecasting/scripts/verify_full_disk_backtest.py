"""Independently check a replay against raw Flare Report CSVs using the stdlib."""

import argparse
import csv
import hashlib
import json
import math
import re
from bisect import bisect_left, bisect_right
from datetime import UTC, datetime, timedelta
from itertools import groupby
from pathlib import Path
from statistics import median

DAY = timedelta(days=1)
STEP = timedelta(hours=6)
MODELS = ("climate", "persistence", "history", "flux", "sequence")


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def timestamp(text):
    time = datetime.fromisoformat(text)
    if time.tzinfo is None:
        time = time.replace(tzinfo=UTC)
    return time.astimezone(UTC)


def catalog_events(inputs, receipt):
    begin, *_, end = map(timestamp, receipt["boundaries_utc"])
    return read_events(inputs, receipt, (begin - 90 * DAY).year, (end - DAY).year)


def read_events(inputs, receipt, first_year, last_year):
    events = {"c": [], "m": []}
    ids = set()
    needed = {
        (folder, year)
        for folder in ("catalog", "xrs")
        for year in range(first_year, last_year + 1)
    }
    for relative, expected in receipt["input_sha256"].items():
        path = inputs / relative
        match = re.fullmatch(
            r"(catalog/sci_xrsf-l2-flrpt_geo|xrs/sci_xrsf-l2-avg1m_g\d+)_y(\d{4})_v[\d-]+\.(csv|nc)",
            relative,
        )
        if not match or (relative.startswith("catalog/") != relative.endswith(".csv")):
            raise ValueError("unexpected input name")
        key = (path.parent.name, int(match[2]))
        if key not in needed:
            raise ValueError("duplicate or out-of-period input")
        needed.remove(key)
        if not path.resolve().is_relative_to(inputs.resolve()) or sha(path) != expected:
            raise ValueError(f"changed or invalid input: {relative}")
        if path.parent != inputs / "catalog":
            continue
        with path.open(encoding="utf-8-sig", newline="") as stream:
            for event in csv.DictReader(stream):
                start, peak = timestamp(event["start_time"]), timestamp(event["time"])
                if peak <= start or event["flare_id"] in ids:
                    raise ValueError(f"invalid event: {event['flare_id']}")
                ids.add(event["flare_id"])
                cls = event["flare_class"]
                strength = 10 ** ("ABCMX".index(cls[0]) - 2) * float(cls[1:])
                for level, minimum in (("c", 1), ("m", 10)):
                    if strength >= minimum:
                        events[level].append((start, peak))
    if needed:
        raise ValueError("missing annual inputs")
    return {level: sorted(group) for level, group in events.items()}


def check_rows(rows, receipt, events):
    dates = list(map(timestamp, receipt["boundaries_utc"]))
    lag = timedelta(minutes=receipt["lag_minutes"])
    if len(dates) != 5 or dates != sorted(set(dates)) or not timedelta(0) < lag < DAY:
        raise ValueError("invalid dates or delay")
    expected = []
    for name, begin, end in (
        ("threshold", dates[2], dates[3] - DAY),
        ("test", dates[3], dates[4]),
    ):
        while begin + DAY <= end:
            expected.append((name, begin))
            begin += STEP
    if len(rows) != len(expected):
        raise ValueError("missing or extra prediction windows")
    for name in ("threshold", "test"):
        group = [r for r in rows if r["split"] == name]
        if not group or receipt["splits"][name] != {
            "first": group[0]["issue_time"],
            "last": group[-1]["issue_time"],
            "total": len(group),
            "scored_eligible": sum(float(r["label_coverage"]) >= 0.9 for r in group),
        }:
            raise ValueError(f"invalid {name} coverage or split metadata")
    starts = {k: [s for s, _ in v] for k, v in events.items()}
    for row, (split, t) in zip(rows, expected, strict=True):
        if (row["split"], timestamp(row["issue_time"]), timestamp(row["cutoff"])) != (
            split,
            t,
            t - lag,
        ):
            raise ValueError(f"split, time or delay mismatch at {t}")
        coverage = float(row["label_coverage"])
        if not 0 <= coverage <= 1 or not 0 <= float(row["input_coverage"]) <= 1:
            raise ValueError(f"invalid coverage at {t}")
        for k, times in starts.items():
            lo = bisect_left(times, t)
            y = int(bisect_left(times, t + DAY) > lo)
            if row[f"y_{k}"] != (str(y) if coverage >= 0.9 else ""):
                raise ValueError(f"catalog or coverage mismatch for {k} at {t}")
            previous = events[k][bisect_left(times, t - DAY) : lo]
            prior = any(peak < t - lag for _, peak in previous)
            if float(row[f"persistence_{k}"]) != int(prior):
                raise ValueError(f"history cutoff mismatch for {k} at {t}")
        for model in MODELS:
            if not 0 <= float(row[f"{model}_m"]) <= float(row[f"{model}_c"]) <= 1:
                raise ValueError(f"invalid nested probabilities for {model} at {t}")


def development_threshold(pairs, cap):
    positives = sum(y for _, y in pairs)
    negatives = len(pairs) - positives
    if not positives or not negatives:
        raise ValueError("both outcomes required for an operating point")
    candidates = []
    tp = fp = 0
    if max(p for p, _ in pairs) < 1:
        candidates.append((0.0, 1.0))
    for threshold, group in groupby(
        sorted(pairs, reverse=True), key=lambda pair: pair[0]
    ):
        for _, y in group:
            tp += y
            fp += 1 - y
        if fp / negatives > cap:
            break
        candidates.append((tp / positives - fp / negatives, threshold))
    if not candidates:
        raise ValueError("POFD constraint infeasible")
    return max(candidates)[1]


def check_scores(rows, level, model, score, cap):
    threshold = score["threshold_metrics"]["threshold"]
    if not 0 <= threshold <= 1:
        raise ValueError("invalid probability threshold")
    test, development = [], []
    for row in rows:
        if not row[f"y_{level}"]:
            continue
        p = float(row[f"{model}_{level}"])
        y = int(row[f"y_{level}"])
        if row["split"] == "test":
            test.append((p, y))
        else:
            development.append((p, y))
    locked = (
        0.5
        if model in ("climate", "persistence")
        else development_threshold(development, cap)
    )
    if threshold != locked:
        raise ValueError(
            f"threshold not reproduced on calibrated development scores for {model}_{level}"
        )
    negative = [p for p, y in development if not y]
    dev_pofd = sum(p >= threshold for p in negative) / len(negative)
    if dev_pofd != score["development_pofd"] or (
        model not in ("climate", "persistence") and dev_pofd > cap
    ):
        raise ValueError(f"POFD constraint mismatch for {model}_{level}")
    tp = sum(p >= threshold and y == 1 for p, y in test)
    fp = sum(p >= threshold and y == 0 for p, y in test)
    positives = sum(y for _, y in test)
    negatives = len(test) - positives
    if score["sample"] != {
        "count": len(test),
        "event_count": positives,
        "event_rate": round(positives / len(test), 8),
    }:
        raise ValueError("event count or rate mismatch")
    bs = math.fsum((p - y) ** 2 for p, y in test) / len(test)
    climate = float(rows[0][f"climate_{level}"])
    if any(float(r[f"climate_{level}"]) != climate for r in rows):
        raise ValueError("training climatology changed between rows")
    reference = math.fsum((climate - y) ** 2 for _, y in test) / len(test)
    for field, value in (
        ("brier_score", bs),
        ("baseline_brier_score", reference),
        ("brier_skill_score", 1 - bs / reference),
    ):
        if not math.isclose(value, score["probability_metrics"][field], abs_tol=1e-8):
            raise ValueError(f"{field} mismatch")
    stats = {
        "tp": tp,
        "fp": fp,
        "fn": positives - tp,
        "tn": negatives - fp,
        "tss": tp / positives - fp / negatives,
        "pofd": fp / negatives,
        "pod": tp / positives,
        "accuracy": (tp + negatives - fp) / len(test),
    }
    if any(
        not math.isclose(score["threshold_metrics"][k], value, abs_tol=1e-8)
        for k, value in stats.items()
    ):
        raise ValueError(f"confusion matrix or metric mismatch for {model}_{level}")
    if score["test_within_cap"] != (fp / negatives <= cap):
        raise ValueError("misreported test POFD")
    far = fp / (tp + fp) if tp + fp else None
    if score["threshold_metrics"]["far"] != (
        round(far, 8) if far is not None else None
    ):
        raise ValueError("misreported false alarm ratio")
    return {
        "n": len(test),
        "tss": round(stats["tss"], 6),
        "brier": round(bs, 6),
        "pofd": round(fp / negatives, 6),
    }


def episode_windows(rows, events, level):
    """Keep the original six-hour grid even when a diagnostic excludes windows."""
    times = [timestamp(row["issue_time"]) for row in rows]
    for previous, current in zip(events, events[1:]):
        start = current[0]
        if (
            start - previous[0] <= 3 * DAY
            or not times[0] + DAY <= start < times[-1] + STEP
        ):
            continue
        stop = bisect_right(times, start)
        group = rows[stop - 4 : stop]
        yield start, group if all(row[f"y_{level}"] for row in group) else None


def episodes(rows, events, level, scores, models=MODELS):
    leads = {model: [] for model in models}
    total = covered = 0
    for start, group in episode_windows(rows, events, level):
        total += 1
        if group is None:
            continue
        covered += 1
        for model in models:
            threshold = scores[model]["threshold_metrics"]["threshold"]
            for row in group:
                if float(row[f"{model}_{level}"]) >= threshold:
                    leads[model].append(
                        (start - timestamp(row["issue_time"])).total_seconds() / 3600
                    )
                    break
    return {
        "total": total,
        "fully_covered": covered,
        "models": {
            name: {
                "hits": len(vals),
                "hits_12h": sum(v >= 12 for v in vals),
                "median_lead_hours_if_hit": median(vals) if vals else None,
            }
            for name, vals in leads.items()
        },
    }


def audit(inputs: Path, output: Path):
    receipt = json.loads((output / "receipt.json").read_text(encoding="utf-8"))
    if (
        receipt["mode"] != "exploratory_backtest"
        or not 0 <= receipt["pofd_cap"] <= 1
        or receipt["min_label_coverage"] != 0.9
        or receipt["embargo_hours"] != 24
    ):
        raise ValueError("invalid verification policy")
    predictions = output / "predictions.csv"
    if sha(predictions) != receipt["predictions_sha256"]:
        raise ValueError("prediction hash mismatch")
    with predictions.open(encoding="utf-8", newline="") as stream:
        rows = list(csv.DictReader(stream))
    events = catalog_events(inputs, receipt)
    check_rows(rows, receipt, events)
    report = {
        "status": "verified",
        "scope": "input hashes, labels, persistence, probabilities and scores; not a model refit",
    }
    for level in ("c", "m"):
        scores = receipt["scores"][level]
        report[level] = {
            name: check_scores(rows, level, name, scores[name], receipt["pofd_cap"])
            for name in MODELS
        }
        report[level]["episodes"] = episodes(
            [r for r in rows if r["split"] == "test"], events[level], level, scores
        )
    return report


def record_replay(inputs: Path, output: Path):
    from jw.experiment_ledger import append_entry
    from jw.workspaces import record_derived_lineage, verify_derived_lineage

    root = Path.cwd().resolve()
    task = json.loads((root / "task.json").read_text(encoding="utf-8"))
    shared = root.parent.parent / "shared"
    if (
        root.parent.name != "runs"
        or task.get("run_id") != root.name
        or not shared.is_dir()
        or shared.is_symlink()
        or not inputs.resolve().is_relative_to(root / "inputs")
        or not any(
            output.resolve().is_relative_to(root / directory)
            for directory in ("work", "deliverables")
        )
    ):
        raise ValueError(
            "expected the bound project run with inputs and derived outputs"
        )
    path = output / "receipt.json"
    receipt_hash = sha(path)
    receipt = json.loads(path.read_text(encoding="utf-8"))
    report = audit(inputs, output)
    if sha(path) != receipt_hash:
        raise ValueError("receipt changed during verification")
    sources = [
        {
            "path": (inputs.resolve() / relative).relative_to(root).as_posix(),
            "sha256": expected,
        }
        for relative, expected in receipt["input_sha256"].items()
    ]
    records = []
    for product, expected in [
        (output / "predictions.csv", receipt["predictions_sha256"]),
        (path, receipt_hash),
    ]:
        if product.is_symlink():
            raise ValueError("symbolic output is not allowed")
        relative = product.resolve().relative_to(root).as_posix()
        record = record_derived_lineage(
            shared,
            run_id=root.name,
            run_root=root,
            thread_id=task["thread_id"],
            output_path=relative,
            output_sha256=expected,
            sources=sources,
            transformation="Full-disk C+/M+ 24h exploratory replay",
        )
        records.append(record["record_id"])
        sources = [{"path": relative, "sha256": expected, "kind": "derived"}]
    if verify_derived_lineage(shared, run_id=root.name)["status"] != "valid":
        raise ValueError("invalid experiment lineage")
    append_entry(
        shared,
        "flare_replay_verified",
        run_id=root.name,
        thread_id=task["thread_id"],
        lineage=records,
        receipt_sha256=receipt_hash,
        summary="Exploratory 24h replay: verified archived labels and scores, not live skill",
    )
    return {**report, "lineage": records}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("inputs", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument(
        "--record",
        action="store_true",
        help="Register verified artifacts in an M3 project run",
    )
    args = parser.parse_args()
    operation = record_replay if args.record else audit
    print(json.dumps(operation(args.inputs, args.output), allow_nan=False))
