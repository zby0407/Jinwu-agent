#!/usr/bin/env python3
"""Audit chronological and group isolation in a forecast-instance CSV."""

from __future__ import annotations

import argparse
import csv
import json
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from itertools import pairwise
from pathlib import Path
from typing import Any

SPLIT_ORDER = {
    "train": 0,
    "validation": 1,
    "calibration": 2,
    "threshold": 3,
    "test": 4,
}
ALIASES = {"val": "validation", "calib": "calibration"}


def _time(value: str) -> datetime:
    text = value.strip()
    if text.endswith("Z"):
        text = f"{text[:-1]}+00:00"
    parsed = datetime.fromisoformat(text)
    if parsed.tzinfo is None:
        raise ValueError("timestamp has no timezone")
    return parsed.astimezone(UTC)


def validate_rows(
    rows: list[dict[str, str]],
    *,
    split_column: str = "split",
    time_column: str = "issue_time",
    group_column: str | None = "region_id",
    horizon_hours: int = 24,
    availability_column: str | None = None,
) -> dict[str, Any]:
    issues: list[str] = []
    required = {split_column, time_column}
    if group_column:
        required.add(group_column)
    if availability_column:
        required.add(availability_column)
    if horizon_hours <= 0:
        return {"status": "error", "issues": ["horizon_hours must be positive"]}
    if not rows:
        return {"status": "error", "issues": ["forecast table is empty"]}
    missing = required - set(rows[0])
    if missing:
        return {
            "status": "error",
            "issues": [f"missing required columns: {sorted(missing)}"],
        }

    split_times: dict[str, list[datetime]] = defaultdict(list)
    group_splits: dict[str, set[str]] = defaultdict(set)
    for index, row in enumerate(rows, start=2):
        split = (row.get(split_column) or "").strip()
        split = ALIASES.get(split, split)
        if split not in SPLIT_ORDER:
            issues.append(f"row {index}: invalid split {split!r}")
            continue
        try:
            parsed = _time(row.get(time_column) or "")
            if (
                availability_column
                and _time(row.get(availability_column) or "") >= parsed
            ):
                issues.append(f"row {index}: feature not available before issue_time")
        except (TypeError, ValueError) as exc:
            issues.append(f"row {index}: invalid {time_column}: {exc}")
            continue
        split_times[split].append(parsed)
        if group_column is None:
            continue
        group = (row.get(group_column) or "").strip()
        if not group:
            issues.append(f"row {index}: empty {group_column}")
            continue
        group_splits[group].add(split)

    for group, splits in sorted(group_splits.items()):
        if len(splits) > 1:
            issues.append(
                f"group {group!r} spans splits {sorted(splits, key=SPLIT_ORDER.get)}"
            )

    present = sorted(split_times, key=SPLIT_ORDER.get)
    if group_column is None:
        for split, times in split_times.items():
            if len(times) != len(set(times)):
                issues.append(f"{split} contains duplicate full-disk issue times")
    for earlier, later in pairwise(present):
        if split_times[earlier] and split_times[later]:
            if max(split_times[earlier]) >= min(split_times[later]):
                issues.append(
                    f"{earlier} issue times overlap or follow {later} issue times"
                )
            elif max(split_times[earlier]) + timedelta(hours=horizon_hours) > min(
                split_times[later]
            ):
                issues.append(f"{earlier} prediction windows overlap {later}")

    return {
        "status": "ok" if not issues else "error",
        "row_count": len(rows),
        "split_counts": {key: len(value) for key, value in sorted(split_times.items())},
        "group_count": len(group_splits),
        "issues": issues,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("table", type=Path)
    parser.add_argument("--split-column", default="split")
    parser.add_argument("--time-column", default="issue_time")
    parser.add_argument("--group-column", default="region_id")
    parser.add_argument("--full-disk", action="store_true")
    parser.add_argument("--horizon-hours", type=int, default=24)
    parser.add_argument("--availability-column")
    args = parser.parse_args()
    with args.table.open(newline="", encoding="utf-8-sig") as handle:
        rows = list(csv.DictReader(handle))
    result = validate_rows(
        rows,
        split_column=args.split_column,
        time_column=args.time_column,
        group_column=None if args.full_disk else args.group_column,
        horizon_hours=args.horizon_hours,
        availability_column=args.availability_column,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["status"] == "ok" else 1


if __name__ == "__main__":
    raise SystemExit(main())
