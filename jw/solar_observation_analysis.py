"""Deterministic evidence digest for a staged SolarMonitor observation bundle."""

from __future__ import annotations

import hashlib
import io
import json
import math
import re
import statistics
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from jw.solar_live import flare_class
from jw.solar_observation_bundle import BUNDLE_SCHEMA_VERSION, _json_bytes
from jw.solar_observations import (
    _error,
    _exception_error,
    _FLARE_CLASS_RE,
    _flare_score,
    _iso_ms,
    _json_safe,
    _write_workspace_bytes,
)

ANALYSIS_SCHEMA_VERSION = "jw.solarmonitor.observation_analysis.v1"
ANALYSIS_RESPONSE_SCHEMA_VERSION = "jw.solarmonitor.observation_analysis_response.v1"
DEFAULT_MAX_PLOT_POINTS = 5000
HARD_MAX_PLOT_POINTS = 20_000
LARGE_GAP_FACTOR = 3.0
GOES_THRESHOLDS = {"C": 1e-6, "M": 1e-5, "X": 1e-4}
COMPACT_INTERVAL_LIMIT = 12
COMPACT_IMAGE_LIMIT = 0
COMPACT_REGION_LIMIT = 3
COMPACT_ISSUE_LIMIT = 0
COMPACT_INSTRUMENT_LIMIT = 8
COMPACT_SERIES_ENTRY_LIMIT = 0
COMPACT_PLOT_LIMIT = 8
COMPACT_LIMITATION_LIMIT = 8
COMPACT_FACT_ISSUE_LIMIT = 5
COMPACT_RESPONSE_CHARACTER_LIMIT = 6000
PLOT_CJK_FONT_CANDIDATES = (
    "PingFang SC",
    "Hiragino Sans GB",
    "Arial Unicode MS",
    "Noto Sans CJK SC",
    "Microsoft YaHei",
    "SimHei",
    "WenQuanYi Micro Hei",
)
PLOT_FALLBACK_FONT = "DejaVu Sans"

_GAP_RULE = (
    "A large sampling gap is each interval between consecutive unique finite "
    "time_ms samples in one series whose duration is strictly greater than "
    "3.0 times the median positive sampling interval for that series."
)
_DOWNSAMPLE_RULE = (
    "If a series has more valid numeric samples than max_plot_points, samples "
    "are selected as rows[::ceil(count/max_plot_points)] after time sorting; "
    "no values are interpolated or fabricated."
)
_INTERVAL_RULE = (
    "Intervals are bounded by exact valid samples at or above the threshold. "
    "A below-threshold, missing, or invalid sample or a gap larger than the "
    "documented 3x median-cadence rule starts a new interval; endpoints are not interpolated."
)
_GAP_RULE_ZH = (
    "大采样间隔是指同一序列中相邻两个唯一且有限 time_ms 样本之间的间隔，"
    "其时长严格大于该序列正采样间隔中位数的 3.0 倍。"
)
_ANALYSIS_LIMITATION_SUMMARIES = {
    "deterministic_descriptive_slice": ("Descriptive only."),
    "no_numeric_archive_reconstruction": ("Numeric gaps not reconstructed."),
    "no_image_interpretation": "Images not interpreted.",
    "exact_region_number_matching_only": ("Exact region numbers only."),
    "threshold_exceedance_not_flare_detection": (
        "GOES thresholds are not flare detections."
    ),
}


_ANALYSIS_LIMITATION_MESSAGES_ZH = {
    "deterministic_descriptive_slice": (
        "该分析仅为描述性整理；不声称发现、确认、科学意义或最终研究结论。"
    ),
    "no_numeric_archive_reconstruction": (
        "归档数值遥测缺口仍然是缺口；归档绘图图像不会被数字化，也不会被当作数值样本。"
    ),
    "no_image_interpretation": (
        "图像文件仅按时间顺序建立索引；本确定性切片不对其做视觉解释。"
    ),
    "exact_region_number_matching_only": (
        "NOAA 事件中的活动区标识不与清单活动区编号做模糊匹配；"
        "只有完全相同的字符串才可追踪关联。"
    ),
    "threshold_exceedance_not_flare_detection": (
        "GOES 通量阈值区间只是以样本为边界的描述性超出，不是已确认的耀斑事件。"
    ),
}


def _inside(root: Path, path: Path) -> bool:
    try:
        path.relative_to(root)
    except ValueError:
        return False
    return True


def _resolve_workspace_path(workspace: Path, raw: str) -> Path:
    if not isinstance(raw, str) or not raw.strip() or "\x00" in raw:
        raise ValueError("path must be a nonempty string")
    candidate = Path(raw).expanduser()
    if not candidate.is_absolute():
        candidate = workspace / candidate
    resolved = candidate.resolve(strict=False)
    if not _inside(workspace, resolved):
        raise ValueError("path escapes the task workspace")
    return resolved


def _relative(workspace: Path, path: Path | None) -> str | None:
    if path is None or not _inside(workspace, path):
        return None
    return path.relative_to(workspace).as_posix()


def _safe_bundle_path(workspace: Path, bundle_root: Path, path: Path) -> Path:
    resolved = path.resolve(strict=False)
    if not _inside(workspace, resolved) or not _inside(bundle_root, resolved):
        raise ValueError("bundle path escapes the bundle or task workspace")
    return resolved


def _finite_number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value) if math.isfinite(value) else None


def _finite_time(value: Any) -> float | None:
    return _finite_number(value)


def _safe_iso_ms(value: Any) -> str | None:
    try:
        return _iso_ms(value)
    except (OverflowError, OSError, ValueError):
        return None


def _finite_mean(values: list[float]) -> float | None:
    try:
        mean = statistics.fmean(values)
    except OverflowError:
        mean = 0.0
        for index, value in enumerate(values, 1):
            mean += (value - mean) / index
    return mean if math.isfinite(mean) else None


def _read_jsonl(
    path: Path,
    *,
    workspace: Path,
    bundle_root: Path,
    source_path: str,
    modality: str,
    errors: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], bool]:
    try:
        resolved = _safe_bundle_path(workspace, bundle_root, path)
    except ValueError as exc:
        errors.append(
            _error(
                "unsafe_input_file_path",
                str(exc),
                modality=modality,
                path=source_path,
            )
        )
        return [], False
    if not resolved.exists():
        return [], False
    if not resolved.is_file():
        errors.append(
            _error(
                "invalid_input_file",
                "expected a JSONL file",
                modality=modality,
                path=source_path,
            )
        )
        return [], False
    try:
        text = resolved.read_text(encoding="utf-8")
    except Exception as exc:
        errors.append(
            _exception_error(
                exc,
                "input_read_error",
                "input JSONL file could not be read",
                modality=modality,
                path=source_path,
            )
        )
        return [], True
    rows: list[dict[str, Any]] = []
    for line_number, line in enumerate(text.splitlines(), 1):
        if not line.strip():
            continue
        try:
            row = json.loads(line)
        except json.JSONDecodeError as exc:
            errors.append(
                _error(
                    "malformed_jsonl_row",
                    str(exc),
                    modality=modality,
                    path=source_path,
                    line=line_number,
                    source_ref=f"{source_path}:L{line_number}",
                )
            )
            continue
        if not isinstance(row, dict):
            errors.append(
                _error(
                    "invalid_jsonl_row",
                    "JSONL row is not an object",
                    modality=modality,
                    path=source_path,
                    line=line_number,
                    source_ref=f"{source_path}:L{line_number}",
                )
            )
            continue
        rows.append({"row": row, "line": line_number, "source_path": source_path})
    return rows, True


def _input_file_audit(
    manifest_files: Any,
    *,
    workspace: Path,
    bundle_root: Path,
    errors: list[dict[str, Any]],
) -> dict[str, Any]:
    if isinstance(manifest_files, list):
        entries = [item for item in manifest_files if isinstance(item, dict)]
        invalid_entries = len(manifest_files) - len(entries)
    else:
        entries = []
        invalid_entries = 1
    if invalid_entries:
        errors.append(
            _error(
                "invalid_manifest_section",
                "bundle.json files must be a list of file objects",
                modality="manifest",
                invalid_entries=invalid_entries,
            )
        )
    existing = 0
    missing: list[str] = []
    unsafe: list[str] = []
    for item in entries:
        raw_path = item.get("path")
        if not isinstance(raw_path, str) or not raw_path:
            unsafe.append(str(raw_path))
            errors.append(
                _error(
                    "invalid_input_file_path",
                    "bundle manifest file path must be a nonempty string",
                    modality=item.get("modality"),
                    path=raw_path,
                )
            )
            continue
        try:
            resolved = _resolve_workspace_path(workspace, raw_path)
            if not _inside(bundle_root, resolved):
                raise ValueError("bundle file path escapes the bundle directory")
        except ValueError:
            unsafe.append(raw_path)
            errors.append(
                _error(
                    "unsafe_input_file_path",
                    "bundle manifest file path is absolute, unsafe, or escapes the bundle/workspace",
                    modality=item.get("modality"),
                    path=raw_path,
                )
            )
            continue
        if resolved.is_file():
            existing += 1
        else:
            missing.append(raw_path)
            errors.append(
                _error(
                    "missing_input_file",
                    "file listed in bundle.json is missing",
                    modality=item.get("modality"),
                    path=raw_path,
                )
            )
    return {
        "listed_count": len(entries),
        "invalid_entry_count": invalid_entries,
        "existing_count": existing,
        "missing_count": len(missing),
        "unsafe_count": len(unsafe),
        "missing_paths": sorted(missing),
        "unsafe_paths": sorted(unsafe),
    }


def _source_ref(entry: dict[str, Any]) -> str:
    return f"{entry['source_path']}:L{entry['line']}"


def _analyze_events(
    entries: list[dict[str, Any]], *, source_path: str, file_present: bool
) -> dict[str, Any]:
    counts_by_day: dict[str, dict[str, Any]] = {}
    counts_by_type: dict[str, int] = {}
    flare_row_count = 0
    best: dict[str, Any] | None = None
    best_score = (-1, 0.0)

    for entry in entries:
        row = entry["row"]
        day = str(row.get("date") or "unknown")
        event_type = str(row.get("type") or "UNKNOWN")
        day_counts = counts_by_day.setdefault(day, {"total": 0, "counts_by_type": {}})
        day_counts["total"] += 1
        day_counts["counts_by_type"][event_type] = (
            day_counts["counts_by_type"].get(event_type, 0) + 1
        )
        counts_by_type[event_type] = counts_by_type.get(event_type, 0) + 1
        if event_type.upper() != "XRA":
            continue
        match = _FLARE_CLASS_RE.search(str(row.get("particulars") or ""))
        if match is None:
            continue
        flare_row_count += 1
        letter = match.group(1).upper()
        magnitude = float(match.group(2))
        score = _flare_score(letter, magnitude)
        if score > best_score:
            best_score = score
            best = {
                "class": f"{letter}{match.group(2)}",
                "category": letter,
                "magnitude": magnitude,
                "event_type": event_type,
                "source_path": source_path,
                "source_line": entry["line"],
                "source_ref": _source_ref(entry),
                "row": _json_safe(dict(row)),
            }

    for day_counts in counts_by_day.values():
        day_counts["counts_by_type"] = dict(
            sorted(day_counts["counts_by_type"].items())
        )
    return {
        "file_present": file_present,
        "source_path": source_path,
        "row_count": len(entries),
        "counts_by_type": dict(sorted(counts_by_type.items())),
        "counts_by_day": dict(sorted(counts_by_day.items())),
        "xra_rows_with_flare_class": flare_row_count,
        "max_flare_class": best["class"] if best else None,
        "max_flare": best,
        "association_note": "Flare classes are extracted only from the exact NOAA XRA row text; no physical event associations are inferred.",
    }


def _bundle_days(manifest: dict[str, Any]) -> list[str]:
    coverage = manifest.get("coverage")
    days = coverage.get("days") if isinstance(coverage, dict) else None
    if isinstance(days, dict) and days:
        return sorted(str(day) for day in days)
    start = manifest.get("start_date")
    end = manifest.get("end_date")
    if not (
        isinstance(start, str)
        and isinstance(end, str)
        and re.fullmatch(r"\d{8}", start)
        and re.fullmatch(r"\d{8}", end)
    ):
        return []
    try:
        first = datetime.strptime(start, "%Y%m%d").replace(tzinfo=UTC)
        last = datetime.strptime(end, "%Y%m%d").replace(tzinfo=UTC)
    except ValueError:
        return []
    if last < first:
        return []
    count = (last - first).days + 1
    return [
        datetime.fromtimestamp(first.timestamp() + index * 86400, tz=UTC).strftime(
            "%Y%m%d"
        )
        for index in range(count)
    ]


def _analyze_active_regions(
    entries: list[dict[str, Any]],
    *,
    source_path: str,
    file_present: bool,
    days: list[str],
) -> dict[str, Any]:
    rows_per_day: dict[str, int] = {}
    grouped: dict[str, list[dict[str, Any]]] = {}
    missing_number_rows = 0
    for entry in entries:
        row = entry["row"]
        day = str(row.get("date") or "unknown")
        rows_per_day[day] = rows_per_day.get(day, 0) + 1
        raw_number = row.get("number")
        if raw_number is None:
            raw_number = row.get("region")
        if raw_number is None:
            raw_number = row.get("id")
        if raw_number is None or str(raw_number) == "":
            missing_number_rows += 1
            continue
        number = str(raw_number)
        grouped.setdefault(number, []).append(
            {
                "date": day,
                "position": _json_safe(row.get("position")),
                "source_ref": _source_ref(entry),
                "line": entry["line"],
            }
        )

    day_index = {day: index for index, day in enumerate(days)}
    regions: dict[str, Any] = {}
    for number in sorted(grouped):
        rows = sorted(grouped[number], key=lambda item: (item["date"], item["line"]))
        seen_days = sorted({str(item["date"]) for item in rows})
        first_day = seen_days[0]
        last_day = seen_days[-1]
        if first_day in day_index and last_day in day_index:
            span_days = days[day_index[first_day] : day_index[last_day] + 1]
        else:
            span_days = seen_days
        seen_set = set(seen_days)
        missing_in_span = [day for day in span_days if day not in seen_set]
        missing_bundle_days = [day for day in days if day not in seen_set]
        regions[number] = {
            "row_count": len(rows),
            "days_seen": seen_days,
            "day_count": len(seen_days),
            "first_day": first_day,
            "last_day": last_day,
            "first_last_span_day_count": len(span_days),
            "missing_days_within_first_last_span": missing_in_span,
            "continuous_within_first_last_span": not missing_in_span,
            "missing_bundle_days": missing_bundle_days,
            "positions": [
                {
                    "date": item["date"],
                    "position": item["position"],
                    "source_ref": item["source_ref"],
                }
                for item in rows
            ],
        }
    return {
        "file_present": file_present,
        "source_path": source_path,
        "row_count": len(entries),
        "rows_per_day": dict(sorted(rows_per_day.items())),
        "distinct_exact_region_numbers": sorted(grouped),
        "distinct_exact_region_count": len(grouped),
        "rows_missing_number": missing_number_rows,
        "regions": regions,
        "matching_note": "Region continuity is grouped only by exact manifest region-number strings; NOAA event region identifiers are not fuzzy-matched.",
    }


def _time_coverage(times: list[float]) -> dict[str, Any]:
    if not times:
        return {"start_ms": None, "end_ms": None, "start": None, "end": None}
    start = min(times)
    end = max(times)
    return {
        "start_ms": start,
        "end_ms": end,
        "start": _safe_iso_ms(start),
        "end": _safe_iso_ms(end),
    }


def _is_goes_long_series(instrument: str, series_id: str, units: list[str]) -> bool:
    return (
        instrument == "goes-xray"
        and series_id == "long"
        and any(unit in {"W/m²", "W/m^2", "W/m2"} for unit in units)
    )


def _row_time(row: dict[str, Any]) -> Any:
    if row.get("time") is not None:
        return row.get("time")
    time_ms = _finite_time(row.get("time_ms"))
    return _safe_iso_ms(time_ms) if time_ms is not None else None


def _point_ref(
    entry: dict[str, Any], *, series_id: str, goes_class: bool
) -> dict[str, Any]:
    row = entry["row"]
    value = row.get("value")
    result = {
        "series_id": series_id,
        "time_ms": row.get("time_ms"),
        "time": _row_time(row),
        "value": value,
        "unit": row.get("unit"),
        "source_path": entry["source_path"],
        "source_line": entry["line"],
        "source_ref": _source_ref(entry),
    }
    numeric = _finite_number(value)
    if goes_class and numeric is not None:
        result["goes_class"] = flare_class(numeric)
    return _json_safe(result)


def _interval_close(
    current: dict[str, Any], label: str, threshold: float
) -> dict[str, Any]:
    peak = current["peak_entry"]
    start = current["start_entry"]
    end = current["end_entry"]
    peak_value = float(peak["row"]["value"])
    return _json_safe(
        {
            "threshold_class": label,
            "threshold_flux_w_m2": threshold,
            "start_time_ms": start["row"].get("time_ms"),
            "start_time": _row_time(start["row"]),
            "end_time_ms": end["row"].get("time_ms"),
            "end_time": _row_time(end["row"]),
            "duration_ms": float(end["time_value"]) - float(start["time_value"]),
            "sample_count": current["sample_count"],
            "peak_value": peak_value,
            "peak_time_ms": peak["row"].get("time_ms"),
            "peak_time": _row_time(peak["row"]),
            "peak_goes_class": flare_class(peak_value),
            "start_source_ref": _source_ref(start),
            "end_source_ref": _source_ref(end),
            "peak_source_ref": _source_ref(peak),
            "semantics": "sample-bounded threshold exceedance; not a confirmed flare event",
        }
    )


def _threshold_intervals(
    timed_samples: list[dict[str, Any]], median_interval: float | None
) -> list[dict[str, Any]]:
    output: list[dict[str, Any]] = []
    positive_median = (
        median_interval if median_interval is not None and median_interval > 0 else None
    )
    for label, threshold in GOES_THRESHOLDS.items():
        current: dict[str, Any] | None = None
        previous_valid_time: float | None = None
        for sample in timed_samples:
            time_value = float(sample["time_value"])
            numeric = _finite_number(sample["row"].get("value"))
            if numeric is None:
                if current is not None:
                    output.append(_interval_close(current, label, threshold))
                    current = None
                previous_valid_time = None
                continue
            above = numeric >= threshold
            if above:
                disconnected = (
                    current is not None
                    and positive_median is not None
                    and previous_valid_time is not None
                    and time_value - previous_valid_time
                    > LARGE_GAP_FACTOR * positive_median
                )
                if current is None or disconnected:
                    if current is not None:
                        output.append(_interval_close(current, label, threshold))
                    current = {
                        "start_entry": sample,
                        "end_entry": sample,
                        "peak_entry": sample,
                        "sample_count": 1,
                    }
                else:
                    current["end_entry"] = sample
                    current["sample_count"] += 1
                    if numeric > float(current["peak_entry"]["row"]["value"]):
                        current["peak_entry"] = sample
                previous_valid_time = time_value
            else:
                if current is not None:
                    output.append(_interval_close(current, label, threshold))
                    current = None
                previous_valid_time = time_value
        if current is not None:
            output.append(_interval_close(current, label, threshold))
    return output


def _series_analysis(
    entries: list[dict[str, Any]],
    *,
    instrument: str,
    series_id: str,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    timed = []
    for entry in entries:
        time_value = _finite_time(entry["row"].get("time_ms"))
        if time_value is not None:
            timed.append({**entry, "time_value": time_value})
    timed.sort(key=lambda item: (float(item["time_value"]), int(item["line"])))

    values = []
    valid = []
    null_count = 0
    non_null_count = 0
    invalid_numeric_count = 0
    for entry in entries:
        raw_value = entry["row"].get("value")
        if raw_value is not None:
            non_null_count += 1
        else:
            null_count += 1
        if raw_value is not None and _finite_number(raw_value) is None:
            invalid_numeric_count += 1
    for entry in timed:
        numeric = _finite_number(entry["row"].get("value"))
        if numeric is None:
            continue
        values.append(numeric)
        valid.append(entry)

    unique_times = sorted({float(item["time_value"]) for item in timed})
    deltas = [
        unique_times[index] - unique_times[index - 1]
        for index in range(1, len(unique_times))
        if unique_times[index] > unique_times[index - 1]
    ]
    median_interval = statistics.median(deltas) if deltas else None
    large_gaps = []
    if median_interval is not None and median_interval > 0:
        by_time: dict[float, dict[str, Any]] = {}
        for entry in timed:
            by_time.setdefault(float(entry["time_value"]), entry)
        ordered_times = sorted(by_time)
        for index in range(1, len(ordered_times)):
            start_time = ordered_times[index - 1]
            end_time = ordered_times[index]
            duration = end_time - start_time
            if duration > LARGE_GAP_FACTOR * median_interval:
                before = by_time[start_time]
                after = by_time[end_time]
                large_gaps.append(
                    _json_safe(
                        {
                            "start_time_ms": before["row"].get("time_ms"),
                            "start_time": _row_time(before["row"]),
                            "end_time_ms": after["row"].get("time_ms"),
                            "end_time": _row_time(after["row"]),
                            "duration_ms": duration,
                            "median_interval_ms": median_interval,
                            "median_multiple": duration / median_interval,
                            "start_source_ref": _source_ref(before),
                            "end_source_ref": _source_ref(after),
                        }
                    )
                )

    stats: dict[str, Any] = {
        "min": None,
        "max": None,
        "mean": None,
        "median": None,
    }
    first_point = None
    latest_point = None
    max_point = None
    labels = sorted(
        {
            str(entry["row"].get("series_label"))
            for entry in entries
            if entry["row"].get("series_label") is not None
        }
    )
    units = sorted(
        {
            str(entry["row"].get("unit"))
            for entry in entries
            if entry["row"].get("unit") is not None
        }
    )
    scales = sorted(
        {
            str(entry["row"].get("scale"))
            for entry in entries
            if entry["row"].get("scale") is not None
        }
    )
    goes = _is_goes_long_series(instrument, series_id, units)
    if values:
        stats = {
            "min": min(values),
            "max": max(values),
            "mean": _finite_mean(values),
            "median": statistics.median(values),
        }
        first_entry = valid[0]
        latest_entry = valid[-1]
        max_entry = valid[0]
        for entry in valid[1:]:
            if float(entry["row"]["value"]) > float(max_entry["row"]["value"]):
                max_entry = entry
        first_point = _point_ref(first_entry, series_id=series_id, goes_class=goes)
        latest_point = _point_ref(latest_entry, series_id=series_id, goes_class=goes)
        max_point = _point_ref(max_entry, series_id=series_id, goes_class=goes)

    result: dict[str, Any] = {
        "series_id": series_id,
        "series_labels": labels,
        "row_count": len(entries),
        "timed_row_count": len(timed),
        "non_null_count": non_null_count,
        "null_count": null_count,
        "valid_numeric_count": len(valid),
        "invalid_numeric_count": invalid_numeric_count,
        "valid_definition": "finite numeric time_ms and finite numeric value",
        "units": units,
        "scales": scales,
        "time_coverage": _time_coverage([float(item["time_value"]) for item in timed]),
        "stats": _json_safe(stats),
        "first_point": first_point,
        "latest_point": latest_point,
        "max_point": max_point,
        "median_sampling_interval_ms": median_interval,
        "large_gap_rule": _GAP_RULE,
        "large_sampling_gap_count": len(large_gaps),
        "large_sampling_gaps": large_gaps,
    }
    if goes:
        result["threshold_exceedance_intervals"] = _threshold_intervals(
            timed, median_interval
        )
        result["threshold_exceedance_rule"] = _INTERVAL_RULE
        result["threshold_exceedance_note"] = (
            "These are descriptive flux-threshold intervals only, not confirmed flare events."
        )
    return _json_safe(result), valid


def _analyze_telemetry(
    *,
    workspace: Path,
    bundle_root: Path,
    bundle_relative: Path,
    errors: list[dict[str, Any]],
) -> tuple[dict[str, Any], dict[str, dict[str, list[dict[str, Any]]]]]:
    telemetry_rel = bundle_relative / "telemetry"
    telemetry_dir = bundle_root / "telemetry"
    instruments: dict[str, Any] = {}
    plot_series: dict[str, dict[str, list[dict[str, Any]]]] = {}
    total_rows = 0
    directory_present = telemetry_dir.exists()
    if directory_present:
        try:
            _safe_bundle_path(workspace, bundle_root, telemetry_dir)
        except ValueError as exc:
            errors.append(
                _error(
                    "unsafe_input_file_path",
                    str(exc),
                    modality="telemetry",
                    path=telemetry_rel.as_posix(),
                )
            )
            directory_present = False
    files: list[Path] = []
    if directory_present and telemetry_dir.is_dir():
        try:
            files = sorted(
                (path for path in telemetry_dir.iterdir() if path.suffix == ".jsonl"),
                key=lambda path: path.name,
            )
        except OSError as exc:
            errors.append(
                _exception_error(
                    exc,
                    "input_read_error",
                    "telemetry directory could not be listed",
                    modality="telemetry",
                    path=telemetry_rel.as_posix(),
                )
            )
    for path in files:
        instrument = path.stem
        source_path = (telemetry_rel / path.name).as_posix()
        entries, present = _read_jsonl(
            path,
            workspace=workspace,
            bundle_root=bundle_root,
            source_path=source_path,
            modality="telemetry",
            errors=errors,
        )
        if not present:
            continue
        total_rows += len(entries)
        grouped: dict[str, list[dict[str, Any]]] = {}
        for entry in entries:
            series_id = str(entry["row"].get("series_id") or "unknown")
            grouped.setdefault(series_id, []).append(entry)
        series_results: dict[str, Any] = {}
        plot_series[instrument] = {}
        instrument_times: list[float] = []
        units: set[str] = set()
        scales: set[str] = set()
        labels: set[str] = set()
        for series_id in sorted(grouped):
            series_result, valid = _series_analysis(
                grouped[series_id], instrument=instrument, series_id=series_id
            )
            series_results[series_id] = series_result
            plot_series[instrument][series_id] = valid
            for entry in entries:
                time_value = _finite_time(entry["row"].get("time_ms"))
                if time_value is not None:
                    instrument_times.append(time_value)
                for target, key in (
                    (units, "unit"),
                    (scales, "scale"),
                    (labels, "series_label"),
                ):
                    if entry["row"].get(key) is not None:
                        target.add(str(entry["row"][key]))
        instruments[instrument] = {
            "source_path": source_path,
            "file_present": True,
            "row_count": len(entries),
            "series_count": len(series_results),
            "time_coverage": _time_coverage(instrument_times),
            "units": sorted(units),
            "scales": sorted(scales),
            "series_labels": sorted(labels),
            "series": series_results,
        }
    return (
        _json_safe(
            {
                "directory_present": directory_present,
                "source_path": telemetry_rel.as_posix(),
                "instrument_count": len(instruments),
                "row_count": total_rows,
                "large_gap_rule": _GAP_RULE,
                "instruments": instruments,
            }
        ),
        plot_series,
    )


def _analyze_images(manifest_files: Any) -> dict[str, Any]:
    entries = (
        [item for item in manifest_files if isinstance(item, dict)]
        if isinstance(manifest_files, list)
        else []
    )
    images = []
    for item in entries:
        if item.get("modality") != "images":
            continue
        images.append(
            _json_safe(
                {
                    "date": item.get("date"),
                    "kind": item.get("kind"),
                    "type": item.get("type"),
                    "region": item.get("region"),
                    "source": item.get("source_url") or item.get("source"),
                    "path": item.get("path") or item.get("workspace_path"),
                    "bytes": item.get("bytes")
                    if isinstance(item.get("bytes"), int)
                    else item.get("byte_count"),
                }
            )
        )
    images.sort(
        key=lambda item: (
            str(item.get("date") or ""),
            str(item.get("path") or ""),
            str(item.get("kind") or ""),
            str(item.get("type") or ""),
            str(item.get("region") or ""),
        )
    )
    return {
        "count": len(images),
        "items": images,
        "interpretation": "not performed in this deterministic slice",
    }


def _safe_plot_filename(instrument: str, used: set[str]) -> str:
    base = re.sub(r"[^A-Za-z0-9._-]", "_", instrument).strip(".") or "instrument"
    name = base
    index = 2
    while name in used:
        name = f"{base}_{index}"
        index += 1
    used.add(name)
    return name


def _select_plot_font_family(font_names: Iterable[str]) -> dict[str, Any]:
    """Choose a deterministic plot font stack from the fonts matplotlib knows."""
    available = {str(name) for name in font_names}
    for candidate in PLOT_CJK_FONT_CANDIDATES:
        if candidate in available:
            return {
                "family": candidate,
                "cjk_capable": True,
                "fallback_family": PLOT_FALLBACK_FONT,
            }
    return {
        "family": PLOT_FALLBACK_FONT,
        "cjk_capable": False,
        "fallback_family": PLOT_FALLBACK_FONT,
    }


def _matplotlib_plot_font_selection() -> dict[str, Any]:
    try:
        from matplotlib import font_manager

        return _select_plot_font_family(
            font.name for font in font_manager.fontManager.ttflist
        )
    except Exception:
        return _select_plot_font_family(())


def _contains_cjk(text: str) -> bool:
    return any(
        "\u2e80" <= char <= "\u9fff"
        or "\uf900" <= char <= "\ufaff"
        or "\U00020000" <= char <= "\U0002fa1f"
        for char in text
    )


def _ascii_safe_fallback(fallback: str) -> str:
    if fallback and fallback.isascii():
        return fallback
    cleaned = "".join(char if 32 <= ord(char) < 127 else "_" for char in fallback)
    cleaned = re.sub(r"_+", "_", cleaned).strip("_")
    return cleaned or "series"


def _plot_text(text: Any, fallback: str, *, cjk_capable: bool) -> str:
    rendered = str(text)
    if cjk_capable or not _contains_cjk(rendered):
        return rendered
    return _ascii_safe_fallback(fallback)


def _write_plots(
    *,
    workspace: Path,
    analysis_relative: Path,
    plot_series: dict[str, dict[str, list[dict[str, Any]]]],
    include_plots: bool,
    max_plot_points: int,
    errors: list[dict[str, Any]],
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    metadata: dict[str, Any] = {
        "requested": include_plots,
        "max_plot_points_per_series": max_plot_points,
        "hard_max_plot_points": HARD_MAX_PLOT_POINTS,
        "downsampling_rule": _DOWNSAMPLE_RULE,
        "rendering_rule": "scatter markers only; missing/null values are omitted and no samples are interpolated",
        "items": [],
    }
    files: list[dict[str, Any]] = []
    if not include_plots:
        metadata["status"] = "skipped"
        return metadata, files

    try:
        import matplotlib

        matplotlib.use("Agg", force=True)
        import matplotlib.pyplot as plt

        font_selection = _matplotlib_plot_font_selection()
        font_stack = [str(font_selection["family"])]
        fallback_font = str(font_selection["fallback_family"])
        if fallback_font not in font_stack:
            font_stack.append(fallback_font)
        plt.rcParams["font.family"] = "sans-serif"
        plt.rcParams["font.sans-serif"] = font_stack
        plt.rcParams["axes.unicode_minus"] = False
    except Exception as exc:
        errors.append(
            _exception_error(
                exc,
                "plot_import_error",
                "matplotlib Agg backend could not be initialized",
                modality="analysis_plots",
            )
        )
        metadata["status"] = "error"
        return _json_safe(metadata), files

    used_names: set[str] = set()
    metadata["status"] = "ok"
    error_count_before_plots = len(errors)
    for instrument in sorted(plot_series):
        series_map = plot_series[instrument]
        if not any(series_map[series_id] for series_id in series_map):
            continue
        filename = _safe_plot_filename(instrument, used_names)
        relative = analysis_relative / "plots" / f"{filename}.png"
        try:
            figure, axis = plt.subplots(figsize=(9.5, 4.8))
            series_metadata = []
            scales: set[str] = set()
            units: set[str] = set()
            for series_id in sorted(series_map):
                samples = sorted(
                    series_map[series_id],
                    key=lambda item: (float(item["time_value"]), int(item["line"])),
                )
                if not samples:
                    continue
                stride = (
                    math.ceil(len(samples) / max_plot_points)
                    if len(samples) > max_plot_points
                    else 1
                )
                plotted = samples[::stride]
                times = [
                    datetime.fromtimestamp(float(item["time_value"]) / 1000, tz=UTC)
                    for item in plotted
                ]
                values = [float(item["row"]["value"]) for item in plotted]
                label = str(samples[0]["row"].get("series_label") or series_id)
                plot_label = _plot_text(
                    label,
                    series_id,
                    cjk_capable=bool(font_selection["cjk_capable"]),
                )
                axis.scatter(times, values, s=4, label=plot_label, alpha=0.85)
                for item in samples:
                    if item["row"].get("scale") is not None:
                        scales.add(str(item["row"]["scale"]))
                    if item["row"].get("unit") is not None:
                        units.add(str(item["row"]["unit"]))
                series_metadata.append(
                    {
                        "series_id": series_id,
                        "series_label": label,
                        "valid_numeric_points": len(samples),
                        "plotted_points": len(plotted),
                        "stride": stride,
                        "downsampled": stride > 1,
                    }
                )
            if scales == {"log"}:
                axis.set_yscale("log")
            axis.set_title(f"{instrument} telemetry (valid samples only)")
            axis.set_xlabel("UTC time")
            rendered_units = [
                _plot_text(
                    unit,
                    "value",
                    cjk_capable=bool(font_selection["cjk_capable"]),
                )
                for unit in sorted(units)
            ]
            axis.set_ylabel("/".join(rendered_units) if rendered_units else "value")
            axis.grid(True, alpha=0.25)
            if len(series_metadata) > 1:
                axis.legend(loc="best", fontsize="small")
            figure.autofmt_xdate()
            figure.tight_layout()
            buffer = io.BytesIO()
            figure.savefig(
                buffer,
                format="png",
                dpi=120,
                metadata={"Creation Time": None, "Software": ANALYSIS_SCHEMA_VERSION},
            )
            plt.close(figure)
            data = buffer.getvalue()
            destination = _write_workspace_bytes(workspace, relative, data)
            record = {
                "path": relative.as_posix(),
                "modality": "analysis_plot",
                "instrument": instrument,
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
                "absolute_path": str(destination),
            }
            files.append(record)
            metadata["items"].append(
                {
                    "instrument": instrument,
                    "path": relative.as_posix(),
                    "bytes": len(data),
                    "sha256": record["sha256"],
                    "scale": "log" if scales == {"log"} else "linear",
                    "scale_metadata": sorted(scales),
                    "series": series_metadata,
                }
            )
        except Exception as exc:
            errors.append(
                _exception_error(
                    exc,
                    "plot_write_error",
                    "telemetry plot could not be written",
                    modality="analysis_plots",
                    instrument=instrument,
                    path=relative.as_posix(),
                )
            )
    if len(errors) > error_count_before_plots:
        metadata["status"] = "partial"
    return _json_safe(metadata), files


def _yes(value: bool, language: str) -> str:
    return ("有" if value else "无") if language == "zh" else ("yes" if value else "no")


def _fmt(value: Any) -> str:
    if value is None:
        return "—"
    if isinstance(value, float):
        return str(int(value)) if value.is_integer() else f"{value:.6g}"
    return str(value)


def _compact(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def _format_position_atom(value: Any) -> str:
    if value is None:
        return "—"
    if isinstance(value, dict):
        parts = []
        for key in sorted(value):
            parts.append(f"{key}={_format_position_atom(value[key])}")
        return ", ".join(parts) if parts else "—"
    if isinstance(value, (list, tuple)):
        parts = [_format_position_atom(item) for item in value]
        parts = [part for part in parts if part != "—"]
        return " ".join(parts) if parts else "—"
    text = str(value).strip()
    if not text:
        return "—"
    text = re.sub(r"\s+", " ", text)
    return re.sub(r"\s*,\s*", ",", text)


def _format_region_position_summary(position_entries: Any) -> str:
    if not isinstance(position_entries, list) or not position_entries:
        return "—"

    def position_of(entry: Any) -> Any:
        return entry.get("position") if isinstance(entry, dict) else entry

    first = _format_position_atom(position_of(position_entries[0]))
    last = _format_position_atom(position_of(position_entries[-1]))
    if first == last or len(position_entries) == 1:
        return first
    return f"{first} → {last}"


def _limitation_message(limitation: dict[str, Any], language: str) -> str:
    if language == "zh":
        translated = _ANALYSIS_LIMITATION_MESSAGES_ZH.get(str(limitation.get("code")))
        if translated is not None:
            return translated
    return str(limitation.get("message") or _compact(limitation))


def _digest_markdown(payload: dict[str, Any], language: str) -> str:
    analysis = payload["analysis"]
    events = analysis["events"]
    regions = analysis["active_regions"]
    telemetry = analysis["telemetry"]
    images = analysis["images"]
    coverage = analysis["coverage"]
    modalities = coverage["modalities_present"]
    gaps = payload.get("coverage_gaps") or []
    limitations = payload.get("limitations") or []
    input_errors = payload.get("input_errors") or []
    errors = payload.get("errors") or []
    zh = language == "zh"

    lines: list[str] = []
    if zh:
        lines += [
            "# SolarMonitor 观测证据摘要（确定性）",
            "",
            "> 范围：这是证据优先的描述性整理，不是研究论文或科学结论；不推断物理机制，不确认耀斑事件，不做图像视觉解释，不插补或重建缺失样本。",
            "",
            "## 输入与覆盖",
            f"- 输入 bundle：`{payload['bundle_dir']}`；workspace 相对路径：`{payload['bundle_dir_relative']}`",
            f"- 输入 `bundle.json` SHA256：`{payload['input_manifest_sha256']}`",
            f"- 请求时间范围：`{coverage.get('start_date')}` 至 `{coverage.get('end_date')}`（{coverage.get('day_count')} 天）；bundle 状态：`{coverage.get('bundle_status')}`",
            "- 模态："
            + "，".join(
                f"{name}={_yes(bool(modalities.get(name)), 'zh')}"
                for name in sorted(modalities)
            ),
            f"- 输入文件/行数：文件 {payload.get('input_file_counts', {}).get('total', 0)} 个；事件 {events['row_count']} 行；活动区 {regions['row_count']} 行；遥测 {telemetry['row_count']} 行；图像 {images['count']} 个。",
            "- 数值遥测只统计 bundle 中已有 JSONL 样本；归档图像不被当作数值序列，也不声称具有数值归档覆盖。",
            "",
            "## 数据缺口与限制",
        ]
    else:
        lines += [
            "# SolarMonitor Observational Evidence Digest (deterministic)",
            "",
            "> Scope: this is an evidence-first descriptive digest, not a research paper or scientific conclusion. It infers no physical mechanism, confirms no flare event, performs no visual image interpretation, and does not interpolate or reconstruct missing samples.",
            "",
            "## Input and coverage",
            f"- Input bundle: `{payload['bundle_dir']}`; workspace-relative: `{payload['bundle_dir_relative']}`",
            f"- Input `bundle.json` SHA256: `{payload['input_manifest_sha256']}`",
            f"- Requested range: `{coverage.get('start_date')}` through `{coverage.get('end_date')}` ({coverage.get('day_count')} days); bundle status: `{coverage.get('bundle_status')}`",
            "- Modalities: "
            + ", ".join(
                f"{name}={_yes(bool(modalities.get(name)), 'en')}"
                for name in sorted(modalities)
            ),
            f"- Input files/rows: {payload.get('input_file_counts', {}).get('total', 0)} files; {events['row_count']} event rows; {regions['row_count']} active-region rows; {telemetry['row_count']} telemetry rows; {images['count']} images.",
            "- Numeric telemetry statistics use only the JSONL samples already present in the bundle; archive images are not numeric series and no numeric archive coverage is claimed.",
            "",
            "## Explicit data gaps and limitations",
        ]
    if gaps:
        for gap in gaps:
            lines.append(
                f"- `{gap.get('code')}` `{gap.get('date') or ''}` `{gap.get('modality') or ''}` {gap.get('message') or _compact(gap)}"
            )
    else:
        lines.append(
            "- bundle 清单未记录覆盖缺口；这不等于数据完整。"
            if zh
            else "- The bundle manifest records no coverage gaps; this does not prove completeness."
        )
    for limitation in limitations:
        lines.append(
            f"- `{limitation.get('code')}` {_limitation_message(limitation, language)}"
        )

    if zh:
        lines += ["", "## NOAA 事件表（逐行证据）"]
    else:
        lines += ["", "## NOAA event table (row-level evidence)"]
    counts_type = _compact(events["counts_by_type"])
    counts_day = _compact(events["counts_by_day"])
    if zh:
        lines += [
            f"- 文件：`{events['source_path']}`；总行数 {events['row_count']}；类型计数 `{counts_type}`；按天计数 `{counts_day}`。",
        ]
        if events.get("max_flare"):
            maximum = events["max_flare"]
            lines.append(
                f"- 最大 NOAA XRA 级别：{maximum['class']}，来源 `{maximum['source_ref']}`；该行原始字段已保存在 `analysis.json`，未做跨表物理关联。"
            )
        else:
            lines.append("- 未在 NOAA XRA `particulars` 中提取到 GOES 级别。")
    else:
        lines += [
            f"- File: `{events['source_path']}`; total rows {events['row_count']}; counts by type `{counts_type}`; counts by day `{counts_day}`.",
        ]
        if events.get("max_flare"):
            maximum = events["max_flare"]
            lines.append(
                f"- Maximum NOAA XRA class: {maximum['class']} at `{maximum['source_ref']}`; exact row fields are preserved in `analysis.json`, with no cross-table physical association."
            )
        else:
            lines.append(
                "- No GOES class was extracted from NOAA XRA `particulars` rows."
            )

    if zh:
        lines += ["", "## 活动区连续性（严格精确编号）"]
    else:
        lines += ["", "## Active-region continuity (exact numbers only)"]
    if zh:
        lines.append(
            f"- 文件：`{regions['source_path']}`；总行数 {regions['row_count']}；精确编号数 {regions['distinct_exact_region_count']}。编号不做模糊匹配。"
        )
        lines.append(
            "| 精确编号 | 首日 | 末日 | 出现天数 | 首末窗口缺失天数 | 位置（首→末） | 首/末行 |"
        )
        lines.append("|---|---:|---:|---:|---:|---|---|---|")
    else:
        lines.append(
            f"- File: `{regions['source_path']}`; total rows {regions['row_count']}; exact distinct numbers {regions['distinct_exact_region_count']}. Numbers are not fuzzy-matched."
        )
        lines.append(
            "| Exact number | First day | Last day | Days seen | Missing in first-last span | Positions (first→last) | First/last rows |"
        )
        lines.append("|---|---:|---:|---:|---:|---|---|---|")
    for number, item in regions["regions"].items():
        positions = _format_region_position_summary(item["positions"])
        first_ref = item["positions"][0]["source_ref"]
        last_ref = item["positions"][-1]["source_ref"]
        lines.append(
            f"| `{number}` | `{item['first_day']}` | `{item['last_day']}` | {item['day_count']} | {len(item['missing_days_within_first_last_span'])} | `{positions}` | `{first_ref}` / `{last_ref}` |"
        )
    if not regions["regions"]:
        lines.append("| — | — | — | 0 | 0 | — | — |")

    if zh:
        lines += ["", "## 遥测描述统计", "", f"采样大间隔规则：{_GAP_RULE_ZH}", ""]
        lines.append(
            "| 仪器/序列 | 行数/有效/非空 | 时间覆盖 | 最小/最大/均值/中位数 | 中位采样间隔 | 大间隔 |"
        )
        lines.append("|---|---:|---|---|---:|---:|")
    else:
        lines += [
            "",
            "## Telemetry descriptive statistics",
            "",
            f"Large-gap rule: {_GAP_RULE}",
            "",
        ]
        lines.append(
            "| Instrument/series | rows/valid/non-null | Time coverage | min/max/mean/median | Median cadence | Large gaps |"
        )
        lines.append("|---|---:|---|---|---:|---:|")
    for instrument, item in telemetry["instruments"].items():
        for series_id, series in item["series"].items():
            stats = series["stats"]
            coverage_text = (
                f"{series['time_coverage']['start']} — {series['time_coverage']['end']}"
            )
            stat_text = "/".join(
                _fmt(stats[key]) for key in ("min", "max", "mean", "median")
            )
            lines.append(
                f"| `{instrument}/{series_id}` | {series['row_count']}/{series['valid_numeric_count']}/{series['non_null_count']} | `{coverage_text}` | {stat_text} | {_fmt(series['median_sampling_interval_ms'])} ms | {series['large_sampling_gap_count']} |"
            )
            if series.get("max_point"):
                goes_suffix = (
                    f" (GOES {series['max_point'].get('goes_class')})"
                    if series["max_point"].get("goes_class")
                    else ""
                )
                if zh:
                    lines.append(
                        f"  - 最大值 `{_fmt(series['max_point']['value'])}`，来源 `{series['max_point']['source_ref']}`{goes_suffix}。"
                    )
                else:
                    lines.append(
                        f"  - max `{_fmt(series['max_point']['value'])}` at `{series['max_point']['source_ref']}`"
                        + goes_suffix
                    )
            for gap in series.get("large_sampling_gaps", [])[:3]:
                if zh:
                    lines.append(
                        f"  - 采样缺口 `{gap['start_time']}` — `{gap['end_time']}`（{_fmt(gap['duration_ms'])} ms），端点 `{gap['start_source_ref']}` / `{gap['end_source_ref']}`。"
                    )
                else:
                    lines.append(
                        f"  - Sampling gap `{gap['start_time']}` — `{gap['end_time']}` ({_fmt(gap['duration_ms'])} ms), endpoints `{gap['start_source_ref']}` / `{gap['end_source_ref']}`."
                    )
            if series.get("large_sampling_gap_count", 0) > 3:
                remaining = series["large_sampling_gap_count"] - 3
                lines.append(
                    f"  - 另有 {remaining} 个采样缺口，详见 `analysis.json`。"
                    if zh
                    else f"  - {remaining} additional sampling gaps are detailed in `analysis.json`."
                )
            intervals = series.get("threshold_exceedance_intervals")
            if intervals is not None:
                counts = {
                    label: sum(
                        1
                        for interval in intervals
                        if interval["threshold_class"] == label
                    )
                    for label in GOES_THRESHOLDS
                }
                if zh:
                    lines.append(
                        f"  - GOES 阈值超出区间（仅为阈值超出样本区间，非确认耀斑）：C={counts['C']}，M={counts['M']}，X={counts['X']}。"
                    )
                else:
                    lines.append(
                        f"  - threshold_exceedance_intervals (sample-threshold intervals only, not confirmed flares): C={counts['C']}, M={counts['M']}, X={counts['X']}."
                    )
                for interval in intervals[:6]:
                    if zh:
                        lines.append(
                            f"    - {interval['threshold_class']}：`{interval['start_time']}` — `{interval['end_time']}`，峰值 `{_fmt(interval['peak_value'])}`（{interval['peak_goes_class']}），峰值来源 `{interval['peak_source_ref']}`"
                        )
                    else:
                        lines.append(
                            f"    - {interval['threshold_class']}: `{interval['start_time']}` — `{interval['end_time']}`, peak `{_fmt(interval['peak_value'])}` ({interval['peak_goes_class']}) at `{interval['peak_source_ref']}`"
                        )
    if not telemetry["instruments"]:
        lines.append("| — | 0/0/0 | — | — | — | 0 |")

    if zh:
        lines += ["", "## 图像文件索引（未做视觉解释）"]
    else:
        lines += ["", "## Image file index (no visual interpretation)"]
    for item in images["items"][:30]:
        if zh:
            lines.append(
                f"- 日期 `{item.get('date')}`；类别 `{item.get('kind')}`；类型 `{item.get('type')}`；活动区 `{item.get('region')}`；路径 `{item.get('path')}`；字节数 {_fmt(item.get('bytes'))}；来源 `{item.get('source')}`"
            )
        else:
            lines.append(
                f"- `{item.get('date')}` `{item.get('kind')}` `{item.get('type')}` region=`{item.get('region')}` path=`{item.get('path')}` bytes={_fmt(item.get('bytes'))} source=`{item.get('source')}`"
            )
    if images["count"] > 30:
        lines.append(
            f"- 其余 {images['count'] - 30} 个图像条目见 `analysis.json`。"
            if zh
            else f"- The remaining {images['count'] - 30} image entries are in `analysis.json`."
        )
    if not images["items"]:
        lines.append("- 无图像文件。" if zh else "- No image files.")

    if zh:
        lines += ["", "## 结构化错误"]
    else:
        lines += ["", "## Structured errors"]
    if input_errors or errors:
        input_label = "输入" if zh else "input"
        analysis_label = "分析" if zh else "analysis"
        for error in input_errors:
            lines.append(
                f"- {input_label} `{error.get('code')}` {error.get('message') or _compact(error)}"
            )
        for error in errors:
            lines.append(
                f"- {analysis_label} `{error.get('code')}` {error.get('message') or _compact(error)}"
            )
    else:
        lines.append("- 无。" if zh else "- None.")
    if zh:
        lines += [
            "",
            "## 产物",
            f"- 结构化分析：`{payload['analysis_json_path_relative']}`",
            f"- 本摘要：`{payload['digest_path_relative']}`",
        ]
        plots = analysis["plots"]["items"]
        if plots:
            lines.append(
                "- 遥测图：" + "；".join(f"`{item['path']}`" for item in plots)
            )
    else:
        lines += [
            "",
            "## Artifacts",
            f"- Structured analysis: `{payload['analysis_json_path_relative']}`",
            f"- This digest: `{payload['digest_path_relative']}`",
        ]
        plots = analysis["plots"]["items"]
        if plots:
            lines.append(
                "- Telemetry plots: " + "; ".join(f"`{item['path']}`" for item in plots)
            )
    return "\n".join(lines) + "\n"


def _empty_analysis_payload() -> dict[str, Any]:
    return {
        "coverage": {"modalities_present": {}},
        "input_file_audit": {},
        "events": {},
        "active_regions": {},
        "telemetry": {"instruments": {}, "row_count": 0},
        "images": {"count": 0, "items": []},
        "plots": {"items": []},
    }


def _base_result(
    *,
    workspace: Path | None,
    bundle_dir: Any,
    include_plots: Any,
    max_plot_points: Any,
    language: Any,
) -> dict[str, Any]:
    workspace_text = str(workspace) if workspace is not None else None
    return {
        "schema_version": ANALYSIS_SCHEMA_VERSION,
        "status": "error",
        "created_at": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "workspace": workspace_text,
        "bundle_dir": None,
        "bundle_dir_relative": None,
        "manifest_path": None,
        "manifest_path_relative": None,
        "input_manifest_sha256": None,
        "requested_parameters": _json_safe(
            {
                "bundle_dir": bundle_dir,
                "workspace_root": workspace_text,
                "include_plots": include_plots,
                "max_plot_points": max_plot_points,
                "language": language,
            }
        ),
        "normalized_parameters": {
            "include_plots": include_plots if isinstance(include_plots, bool) else None,
            "max_plot_points": max_plot_points,
            "language": language,
        },
        "analysis_dir": None,
        "analysis_dir_relative": None,
        "analysis_json_path": None,
        "analysis_json_path_relative": None,
        "digest_path": None,
        "digest_path_relative": None,
        "plot_dir": None,
        "plot_dir_relative": None,
        "input_files": [],
        "input_file_counts": {},
        "input_counts": {},
        "input_errors": [],
        "files": [],
        "file_counts": {"analysis_json": 0, "digest": 0, "plots": 0, "total": 0},
        "coverage": {},
        "coverage_gaps": [],
        "limitations": [],
        "errors": [],
        "counts": {"errors": 0, "input_errors": 0, "plots": 0},
        "analysis": _empty_analysis_payload(),
    }


def _input_error_result(
    errors: list[dict[str, Any]],
    *,
    workspace: Path | None,
    bundle_dir: Any,
    include_plots: Any,
    max_plot_points: Any,
    language: Any,
) -> dict[str, Any]:
    result = _base_result(
        workspace=workspace,
        bundle_dir=bundle_dir,
        include_plots=include_plots,
        max_plot_points=max_plot_points,
        language=language,
    )
    result["errors"] = _json_safe(errors)
    result["counts"]["errors"] = len(errors)
    return _json_safe(result)


def _copy_list(value: Any) -> list[Any]:
    return _json_safe(list(value)) if isinstance(value, list) else []


def _copy_dict(value: Any) -> dict[str, Any]:
    return _json_safe(dict(value)) if isinstance(value, dict) else {}


def _as_dict(value: Any) -> dict[str, Any]:
    return value if isinstance(value, dict) else {}


def _as_list(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _bounded_items(value: Any, limit: int) -> tuple[list[Any], int, bool]:
    items = _as_list(value)
    returned = items[:limit]
    omitted = max(len(items) - len(returned), 0)
    return returned, omitted, omitted > 0


def _path_is_file(value: Any) -> bool:
    if not isinstance(value, str) or not value:
        return False
    try:
        return Path(value).is_file()
    except (OSError, TypeError, ValueError):
        return False


def _noaa_event_time(day: Any, hhmm: Any) -> str | None:
    day_text = str(day or "")
    hhmm_text = str(hhmm or "")
    if not re.fullmatch(r"\d{8}", day_text) or not re.fullmatch(r"\d{4}", hhmm_text):
        return None
    hour = int(hhmm_text[:2])
    minute = int(hhmm_text[2:])
    if hour > 23 or minute > 59:
        return None
    try:
        stamp = datetime(
            int(day_text[:4]),
            int(day_text[4:6]),
            int(day_text[6:8]),
            hour,
            minute,
            tzinfo=UTC,
        )
    except ValueError:
        return None
    return stamp.isoformat().replace("+00:00", "Z")


def _compact_max_noaa_xra(events: object) -> object:
    events_item = _as_dict(events)
    maximum = _as_dict(events_item.get("max_flare"))
    if not maximum:
        return None
    row = _as_dict(maximum.get("row"))
    day = row.get("date")
    begin_time = _noaa_event_time(day, row.get("begin"))
    max_time = _noaa_event_time(day, row.get("max"))
    end_time = _noaa_event_time(day, row.get("end"))
    if max_time is not None:
        time = max_time
        time_field = "max"
    elif begin_time is not None:
        time = begin_time
        time_field = "begin"
    else:
        time = end_time
        time_field = "end" if end_time is not None else None
    return {
        "class": maximum.get("class") or events_item.get("max_flare_class"),
        "category": maximum.get("category"),
        "value": maximum.get("magnitude"),
        "time": time,
        "time_field": time_field,
        "source_ref": maximum.get("source_ref"),
        "event_id": row.get("event_id"),
        "region": row.get("region"),
    }


def _compact_point(point: object) -> object:
    item = _as_dict(point)
    if not item:
        return None
    compact = {
        "time": item.get("time"),
        "value": item.get("value"),
        "unit": item.get("unit"),
        "source_ref": item.get("source_ref"),
    }
    if item.get("goes_class") is not None:
        compact["goes_class"] = item.get("goes_class")
    return compact


def _goes_max_long_point(telemetry: object) -> object:
    instruments = _as_dict(_as_dict(telemetry).get("instruments"))
    for instrument_name in sorted(instruments):
        series_map = _as_dict(_as_dict(instruments[instrument_name]).get("series"))
        for series_id in sorted(series_map):
            series = _as_dict(series_map[series_id])
            units = [str(unit) for unit in _as_list(series.get("units"))]
            if _is_goes_long_series(instrument_name, series_id, units):
                return _compact_point(series.get("max_point"))
    return None


def _compact_interval(interval: object) -> dict[str, object]:
    item = _as_dict(interval)
    return {
        "threshold_class": item.get("threshold_class"),
        "start_time": item.get("start_time"),
        "end_time": item.get("end_time"),
        "peak_class": item.get("peak_goes_class"),
        "peak_value": item.get("peak_value"),
        "peak_time": item.get("peak_time"),
        "peak_source_ref": item.get("peak_source_ref"),
    }


def _goes_threshold_counts(intervals: list[dict[str, object]]) -> dict[str, int]:
    counts = {"C": 0, "M": 0, "X": 0}
    for interval in intervals:
        threshold_class = interval.get("threshold_class")
        if isinstance(threshold_class, str) and threshold_class in counts:
            counts[threshold_class] += 1
    return counts


def _threshold_interval_facts(telemetry: object) -> dict[str, object]:
    intervals: list[dict[str, object]] = []
    instruments = _as_dict(_as_dict(telemetry).get("instruments"))
    for instrument_name in sorted(instruments):
        series_map = _as_dict(_as_dict(instruments[instrument_name]).get("series"))
        for series_id in sorted(series_map):
            intervals.extend(
                _as_dict(item)
                for item in _as_list(
                    _as_dict(series_map[series_id]).get(
                        "threshold_exceedance_intervals"
                    )
                )
                if _as_dict(item)
            )
    counts = _goes_threshold_counts(intervals)
    returned, omitted, truncated = _bounded_items(
        [_compact_interval(item) for item in intervals], COMPACT_INTERVAL_LIMIT
    )
    return {
        "counts_by_class": counts,
        "total_count": len(intervals),
        "returned_count": len(returned),
        "omitted": omitted,
        "truncated": truncated,
        "intervals": returned,
    }


def _compact_regions(active_regions: object) -> dict[str, object]:
    regions = _as_dict(_as_dict(active_regions).get("regions"))
    items: list[dict[str, object]] = []
    for number in sorted(regions):
        region = _as_dict(regions[number])
        items.append(
            {
                "region": number,
                "rows": region.get("row_count"),
                "first_day": region.get("first_day"),
                "last_day": region.get("last_day"),
                "days": region.get("day_count"),
                "missing_in_span": len(
                    _as_list(region.get("missing_days_within_first_last_span"))
                ),
                "missing_bundle": len(_as_list(region.get("missing_bundle_days"))),
            }
        )
    returned, omitted, truncated = _bounded_items(items, COMPACT_REGION_LIMIT)
    return {
        "count": len(items),
        "row_count": _as_dict(active_regions).get("row_count", 0),
        "omitted": omitted,
        "truncated": truncated,
        "items": returned,
    }


def _compact_series(
    series: object, *, omit_max_point: bool = False
) -> dict[str, object]:
    series_item = _as_dict(series)
    coverage = _as_dict(series_item.get("time_coverage"))
    stats = _as_dict(series_item.get("stats"))
    compact = {
        "series": series_item.get("series_id"),
        "rows": series_item.get("row_count"),
        "valid": series_item.get("valid_numeric_count"),
        "start": coverage.get("start"),
        "end": coverage.get("end"),
        "min": stats.get("min"),
        "max": stats.get("max"),
        "mean": stats.get("mean"),
        "median": stats.get("median"),
        "cadence_ms": series_item.get("median_sampling_interval_ms"),
        "gaps": series_item.get("large_sampling_gap_count"),
    }
    if not omit_max_point:
        compact["max_point"] = _compact_point(series_item.get("max_point"))
    return compact


def _compact_telemetry(telemetry: object) -> dict[str, object]:
    telemetry_item = _as_dict(telemetry)
    instruments = _as_dict(telemetry_item.get("instruments"))
    compacted_instruments: list[dict[str, object]] = []
    total_series_count = sum(
        len(_as_dict(_as_dict(instruments[name]).get("series"))) for name in instruments
    )
    returned_series_count = 0
    instrument_names = sorted(instruments)
    returned_instrument_names, omitted_instruments, instruments_truncated = (
        _bounded_items(instrument_names, COMPACT_INSTRUMENT_LIMIT)
    )
    series_budget = COMPACT_SERIES_ENTRY_LIMIT
    for instrument_name in returned_instrument_names:
        instrument = _as_dict(instruments[instrument_name])
        series_map = _as_dict(instrument.get("series"))
        compacted_series: list[dict[str, object]] = []
        for series_id in sorted(series_map)[: max(series_budget, 0)]:
            series = _as_dict(series_map[series_id])
            units = [str(unit) for unit in _as_list(series.get("units"))]
            compacted_series.append(
                _compact_series(
                    series,
                    omit_max_point=_is_goes_long_series(
                        instrument_name, series_id, units
                    ),
                )
            )
        if series_budget >= 0:
            series_budget = max(series_budget - len(compacted_series), 0)
        returned_series_count += len(compacted_series)
        instrument_summary: dict[str, object] = {
            "instrument": instrument_name,
            "rows": instrument.get("row_count"),
            "series_count": len(series_map),
            "series_truncated": len(compacted_series) < len(series_map),
        }
        if compacted_series:
            instrument_summary["series"] = compacted_series
        compacted_instruments.append(instrument_summary)
    omitted_series = max(total_series_count - returned_series_count, 0)
    return {
        "rows": telemetry_item.get("row_count", 0),
        "instrument_count": len(instruments),
        "series_count": total_series_count,
        "omitted_instruments": omitted_instruments,
        "omitted_series": omitted_series,
        "truncated": instruments_truncated or omitted_series > 0,
        "instruments": compacted_instruments,
    }


def _compact_images(images: object) -> dict[str, object]:
    image_items = _as_dict(images).get("items")
    items: list[dict[str, object]] = []
    for image in _as_list(image_items):
        item = _as_dict(image)
        compact = {
            "date": item.get("date"),
            "kind": item.get("kind"),
            "type": item.get("type"),
            "path": item.get("path"),
        }
        if item.get("region") is not None:
            compact["region"] = item.get("region")
        items.append(compact)
    returned, omitted, truncated = _bounded_items(items, COMPACT_IMAGE_LIMIT)
    return {
        "count": _as_dict(images).get("count", len(items)),
        "omitted": omitted,
        "truncated": truncated,
        "items": returned,
    }


def _compact_plots(plots: object) -> dict[str, object]:
    plot_items = _as_list(_as_dict(plots).get("items"))
    compacted = [
        {
            "instrument": _as_dict(item).get("instrument"),
            "path": _as_dict(item).get("path"),
        }
        for item in plot_items
    ]
    returned, omitted, truncated = _bounded_items(compacted, COMPACT_PLOT_LIMIT)
    return {
        "count": len(compacted),
        "omitted": omitted,
        "truncated": truncated,
        "path_base": "workspace_root",
        "items": returned,
    }


def _compact_response_characters(response: dict[str, object]) -> int:
    return len(json.dumps(response, ensure_ascii=False, separators=(",", ":")))


def _fit_plots_to_compact_response_budget(response: dict[str, object]) -> None:
    plots = _as_dict(response.get("plots"))
    items = list(_as_list(plots.get("items")))
    if not items:
        return
    count = plots.get("count")
    if not isinstance(count, int) or count < len(items):
        count = len(items)
    while (
        items
        and _compact_response_characters(response) > COMPACT_RESPONSE_CHARACTER_LIMIT
    ):
        items.pop()
        plots["items"] = items
        plots["omitted"] = max(count - len(items), 0)
        plots["truncated"] = True


def _short_text(value: object, limit: int = 120) -> object:
    if not isinstance(value, str) or len(value) <= limit:
        return value
    return value[: max(limit - 1, 0)] + "…"


def _compact_issue(issue: object) -> dict[str, object]:
    item = _as_dict(issue)
    if not item:
        return {"message": _short_text(str(issue))}
    compact: dict[str, object] = {}
    for key in (
        "code",
        "message",
        "detail",
        "error_type",
        "modality",
        "date",
        "instrument",
        "image_type",
        "region",
        "omitted_points",
        "field",
        "path",
        "source_ref",
    ):
        if item.get(key) is not None:
            compact[key] = _short_text(item[key])
    return compact or {"message": "structured issue"}


def _compact_issue_section(items: object) -> dict[str, object]:
    compacted = [_compact_issue(item) for item in _as_list(items)]
    if not compacted:
        return {"count": 0}
    returned, omitted, truncated = _bounded_items(compacted, COMPACT_ISSUE_LIMIT)
    section: dict[str, object] = {
        "count": len(compacted),
        "truncated": truncated,
        "items": returned,
    }
    if truncated:
        section["omitted"] = omitted
    return section


def _fact_issue_summaries(items: object) -> tuple[list[dict[str, object]], int, bool]:
    compacted = [_compact_issue(item) for item in _as_list(items)]
    return _bounded_items(compacted, COMPACT_FACT_ISSUE_LIMIT)


def _limitation_summaries(
    limitations: object,
) -> tuple[list[dict[str, object]], int, bool]:
    canonical_priority = {
        code: index for index, code in enumerate(_ANALYSIS_LIMITATION_SUMMARIES)
    }
    items: list[dict[str, object]] = []
    for limitation in _as_list(limitations):
        item = _as_dict(limitation)
        code = item.get("code")
        if isinstance(code, str) and code in _ANALYSIS_LIMITATION_SUMMARIES:
            summary = _ANALYSIS_LIMITATION_SUMMARIES[code]
        else:
            summary = _short_text(item.get("message", limitation), 120)
        items.append({"code": code, "summary": summary})

    canonical_items: dict[str, dict[str, object]] = {}
    upstream_items: list[dict[str, object]] = []
    for item in items:
        code = item.get("code")
        if isinstance(code, str) and code in canonical_priority:
            canonical_items.setdefault(code, item)
        else:
            upstream_items.append(item)
    prioritized = [
        canonical_items[code]
        for code in _ANALYSIS_LIMITATION_SUMMARIES
        if code in canonical_items
    ] + upstream_items
    returned, omitted, truncated = _bounded_items(prioritized, COMPACT_LIMITATION_LIMIT)
    return returned, omitted, truncated


def compact_analysis_response(result: dict[str, object]) -> dict[str, object]:
    """Project the full analysis artifact into a bounded reporting-first MCP response."""

    analysis = _as_dict(result.get("analysis"))
    counts = _as_dict(result.get("counts"))
    input_file_counts = _as_dict(result.get("input_file_counts"))
    file_counts = _as_dict(result.get("file_counts"))
    events = _as_dict(analysis.get("events"))
    active_regions = _compact_regions(analysis.get("active_regions"))
    telemetry = _compact_telemetry(analysis.get("telemetry"))
    images = _compact_images(analysis.get("images"))
    plots = _compact_plots(analysis.get("plots"))
    intervals = _threshold_interval_facts(analysis.get("telemetry"))
    coverage_gaps = _compact_issue_section(result.get("coverage_gaps"))
    input_errors = _compact_issue_section(result.get("input_errors"))
    errors = _compact_issue_section(result.get("errors"))
    limitation_items, omitted_limitations, limitations_truncated = (
        _limitation_summaries(result.get("limitations"))
    )
    coverage_gap_summaries, omitted_coverage_gap_summaries, coverage_gaps_truncated = (
        _fact_issue_summaries(result.get("coverage_gaps"))
    )
    input_error_summaries, omitted_input_error_summaries, input_errors_truncated = (
        _fact_issue_summaries(result.get("input_errors"))
    )
    error_summaries, omitted_error_summaries, errors_truncated = _fact_issue_summaries(
        result.get("errors")
    )

    for section in (active_regions, images, plots):
        if section.get("omitted") == 0:
            section.pop("omitted", None)
    if telemetry.get("omitted_instruments") == 0:
        telemetry.pop("omitted_instruments", None)
    if telemetry.get("omitted_series") == 0:
        telemetry.pop("omitted_series", None)

    compact_counts = {
        "event_rows": counts.get("event_rows", events.get("row_count", 0)),
        "xra_rows_with_flare_class": events.get("xra_rows_with_flare_class", 0),
        "active_region_rows": counts.get(
            "active_region_rows", active_regions.get("row_count", 0)
        ),
        "distinct_active_regions": active_regions.get("count", 0),
        "telemetry_rows": counts.get("telemetry_rows", telemetry.get("rows", 0)),
        "image_files": counts.get("image_files", images.get("count", 0)),
        "input_files": input_file_counts.get("total", 0),
        "plot_files": file_counts.get("plots", plots.get("count", 0)),
        "coverage_gaps": coverage_gaps.get("count", 0),
        "input_errors": input_errors.get("count", 0),
        "errors": errors.get("count", 0),
        "limitations": len(_as_list(result.get("limitations"))),
    }
    threshold_counts = _as_dict(intervals.get("counts_by_class"))
    reporting_facts = {
        "note": (
            "These are all headline fields needed for final reporting; do not use "
            "response_detail='full' or shell merely to inspect these fields."
        ),
        "counts": compact_counts,
        "max_noaa_xra": _compact_max_noaa_xra(events),
        "goes_max_long_point": _goes_max_long_point(analysis.get("telemetry")),
        "goes_threshold_exceedance_counts": {
            "C": threshold_counts.get("C", 0),
            "M": threshold_counts.get("M", 0),
            "X": threshold_counts.get("X", 0),
            "total": intervals.get("total_count", 0),
        },
        "goes_threshold_interval_count": intervals.get("total_count", 0),
        "goes_threshold_intervals": intervals.get("intervals", []),
        "goes_threshold_intervals_truncated": intervals.get("truncated", False),
        "limitation_count": len(_as_list(result.get("limitations"))),
        "limitation_summaries": limitation_items,
        "limitations_truncated": limitations_truncated,
        "coverage_gap_count": coverage_gaps.get("count", 0),
        "coverage_gap_summaries": coverage_gap_summaries,
        "input_error_count": input_errors.get("count", 0),
        "input_error_summaries": input_error_summaries,
        "error_count": errors.get("count", 0),
        "error_summaries": error_summaries,
    }

    if intervals.get("truncated"):
        reporting_facts["goes_threshold_intervals_omitted_count"] = intervals.get(
            "omitted", 0
        )
    if coverage_gaps_truncated:
        reporting_facts["coverage_gap_summaries_omitted_count"] = (
            omitted_coverage_gap_summaries
        )
    if input_errors_truncated:
        reporting_facts["input_error_summaries_omitted_count"] = (
            omitted_input_error_summaries
        )
    if errors_truncated:
        reporting_facts["error_summaries_omitted_count"] = omitted_error_summaries
    if limitations_truncated:
        reporting_facts["limitations_omitted_count"] = omitted_limitations

    response: dict[str, object] = {
        "schema_version": ANALYSIS_RESPONSE_SCHEMA_VERSION,
        "artifact_schema_version": result.get("schema_version"),
        "response_detail": "compact",
        "status": result.get("status"),
        "full_artifact_on_disk": _path_is_file(result.get("analysis_json_path")),
        "paths": {
            "workspace_absolute": result.get("workspace"),
            "relative": {
                "bundle": result.get("bundle_dir_relative"),
                "analysis_json": result.get("analysis_json_path_relative"),
                "digest": result.get("digest_path_relative"),
                "plot_dir": result.get("plot_dir_relative"),
            },
        },
        "reporting_facts": reporting_facts,
        "input_manifest_sha256": result.get("input_manifest_sha256"),
        "events": {
            "row_count": events.get("row_count", 0),
            "counts_by_type": _as_dict(events.get("counts_by_type")),
            "counts_by_day": _as_dict(events.get("counts_by_day")),
        },
        "active_regions": active_regions,
        "telemetry": telemetry,
        "images": images,
        "plots": plots,
        "coverage_gaps": coverage_gaps,
        "input_errors": input_errors,
        "errors": errors,
    }
    _fit_plots_to_compact_response_budget(response)
    return response


def analyze_observation_bundle(
    bundle_dir: str,
    workspace_root: Path | str,
    include_plots: bool = True,
    max_plot_points: int = DEFAULT_MAX_PLOT_POINTS,
    language: str = "zh",
) -> dict[str, Any]:
    """Analyze a staged observation bundle and write a versioned derivative digest."""
    input_errors: list[dict[str, Any]] = []
    workspace: Path | None = None
    if not isinstance(bundle_dir, str) or not bundle_dir.strip():
        input_errors.append(
            _error(
                "invalid_input",
                "bundle_dir must be a nonempty string",
                field="bundle_dir",
            )
        )
    if not isinstance(workspace_root, (str, Path)) or (
        isinstance(workspace_root, str) and not workspace_root.strip()
    ):
        input_errors.append(
            _error(
                "invalid_input",
                "workspace_root must be a nonempty string or Path",
                field="workspace_root",
            )
        )
    else:
        try:
            workspace = Path(workspace_root).expanduser().resolve(strict=False)
            if not workspace.is_dir():
                input_errors.append(
                    _error(
                        "invalid_workspace",
                        "workspace_root is not an existing directory",
                        field="workspace_root",
                    )
                )
        except Exception as exc:
            input_errors.append(
                _exception_error(
                    exc,
                    "invalid_workspace",
                    "workspace_root could not be resolved",
                    field="workspace_root",
                )
            )
    if not isinstance(include_plots, bool):
        input_errors.append(
            _error(
                "invalid_input",
                "include_plots must be a boolean",
                field="include_plots",
            )
        )
    if (
        isinstance(max_plot_points, bool)
        or not isinstance(max_plot_points, int)
        or not 1 <= max_plot_points <= HARD_MAX_PLOT_POINTS
    ):
        input_errors.append(
            _error(
                "invalid_cap",
                f"max_plot_points must be an integer from 1 through {HARD_MAX_PLOT_POINTS}",
                field="max_plot_points",
                value=max_plot_points,
                hard_max=HARD_MAX_PLOT_POINTS,
            )
        )
    if not isinstance(language, str) or language not in {"zh", "en"}:
        input_errors.append(
            _error(
                "invalid_language",
                "language must be exactly 'zh' or 'en'",
                field="language",
                value=language,
                supported=["zh", "en"],
            )
        )
    if input_errors or workspace is None:
        return _input_error_result(
            input_errors,
            workspace=workspace,
            bundle_dir=bundle_dir,
            include_plots=include_plots,
            max_plot_points=max_plot_points,
            language=language,
        )

    try:
        bundle_root = _resolve_workspace_path(workspace, bundle_dir)
    except ValueError as exc:
        input_errors.append(
            _error("path_escape", str(exc), field="bundle_dir", path=bundle_dir)
        )
        return _input_error_result(
            input_errors,
            workspace=workspace,
            bundle_dir=bundle_dir,
            include_plots=include_plots,
            max_plot_points=max_plot_points,
            language=language,
        )

    result = _base_result(
        workspace=workspace,
        bundle_dir=bundle_dir,
        include_plots=include_plots,
        max_plot_points=max_plot_points,
        language=language,
    )
    bundle_relative = Path(_relative(workspace, bundle_root) or ".")
    manifest_path = bundle_root / "bundle.json"
    manifest_relative = bundle_relative / "bundle.json"
    analysis_relative = bundle_relative / "analysis"
    analysis_json_relative = analysis_relative / "analysis.json"
    digest_relative = analysis_relative / "digest.md"
    plots_relative = analysis_relative / "plots"
    analysis_dir = bundle_root / "analysis"
    result.update(
        {
            "bundle_dir": str(bundle_root),
            "bundle_dir_relative": bundle_relative.as_posix(),
            "manifest_path": str(manifest_path),
            "manifest_path_relative": manifest_relative.as_posix(),
            "analysis_dir": str(analysis_dir),
            "analysis_dir_relative": analysis_relative.as_posix(),
            "analysis_json_path": str(bundle_root / "analysis" / "analysis.json"),
            "analysis_json_path_relative": analysis_json_relative.as_posix(),
            "digest_path": str(bundle_root / "analysis" / "digest.md"),
            "digest_path_relative": digest_relative.as_posix(),
            "plot_dir": str(bundle_root / "analysis" / "plots"),
            "plot_dir_relative": plots_relative.as_posix(),
        }
    )
    errors: list[dict[str, Any]] = result["errors"]

    try:
        resolved_manifest = _safe_bundle_path(workspace, bundle_root, manifest_path)
        if not resolved_manifest.is_file():
            raise FileNotFoundError("bundle.json is missing")
        manifest_bytes = resolved_manifest.read_bytes()
    except Exception as exc:
        errors.append(
            _exception_error(
                exc,
                "invalid_bundle",
                "bundle_dir does not contain a readable bundle.json inside the workspace",
                path=manifest_relative.as_posix(),
            )
        )
        result["counts"]["errors"] = len(errors)
        return _json_safe(result)
    result["input_manifest_sha256"] = hashlib.sha256(manifest_bytes).hexdigest()
    try:
        manifest = json.loads(manifest_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        errors.append(
            _exception_error(
                exc, "invalid_bundle_json", "bundle.json is not valid UTF-8 JSON"
            )
        )
        result["counts"]["errors"] = len(errors)
        return _json_safe(result)
    if (
        not isinstance(manifest, dict)
        or manifest.get("schema_version") != BUNDLE_SCHEMA_VERSION
    ):
        errors.append(
            _error(
                "unexpected_bundle_schema",
                f"bundle.json schema_version must be {BUNDLE_SCHEMA_VERSION}",
                expected=BUNDLE_SCHEMA_VERSION,
                actual=manifest.get("schema_version")
                if isinstance(manifest, dict)
                else None,
            )
        )
        result["counts"]["errors"] = len(errors)
        return _json_safe(result)

    input_files = _copy_list(manifest.get("files"))
    input_file_counts = _copy_dict(manifest.get("file_counts"))
    input_counts = _copy_dict(manifest.get("counts"))
    input_errors_existing = _copy_list(manifest.get("errors"))
    coverage_gaps = _copy_list(manifest.get("coverage_gaps"))
    input_limitations = _copy_list(manifest.get("limitations"))
    result["input_files"] = input_files
    result["input_file_counts"] = input_file_counts
    result["input_counts"] = input_counts
    result["input_errors"] = input_errors_existing
    result["coverage_gaps"] = coverage_gaps

    file_audit = _input_file_audit(
        input_files,
        workspace=workspace,
        bundle_root=bundle_root,
        errors=errors,
    )
    days = _bundle_days(manifest)

    events_rel = bundle_relative / "events.jsonl"
    events_entries, events_present = _read_jsonl(
        bundle_root / "events.jsonl",
        workspace=workspace,
        bundle_root=bundle_root,
        source_path=events_rel.as_posix(),
        modality="events",
        errors=errors,
    )
    events = _analyze_events(
        events_entries, source_path=events_rel.as_posix(), file_present=events_present
    )

    regions_rel = bundle_relative / "active_regions.jsonl"
    region_entries, regions_present = _read_jsonl(
        bundle_root / "active_regions.jsonl",
        workspace=workspace,
        bundle_root=bundle_root,
        source_path=regions_rel.as_posix(),
        modality="active_regions",
        errors=errors,
    )
    active_regions = _analyze_active_regions(
        region_entries,
        source_path=regions_rel.as_posix(),
        file_present=regions_present,
        days=days,
    )

    telemetry, plot_series = _analyze_telemetry(
        workspace=workspace,
        bundle_root=bundle_root,
        bundle_relative=bundle_relative,
        errors=errors,
    )
    images = _analyze_images(input_files)
    modalities = {
        "snapshots": bool((input_file_counts or {}).get("snapshots")),
        "events": events_present,
        "active_regions": regions_present,
        "telemetry": bool(telemetry.get("instrument_count")),
        "images": bool(images.get("count")),
        "manifest": True,
    }
    coverage = {
        "input_schema_version": manifest.get("schema_version"),
        "start_date": manifest.get("start_date"),
        "end_date": manifest.get("end_date"),
        "day_count": manifest.get("day_count"),
        "bundle_status": manifest.get("status"),
        "days": days,
        "input": _copy_dict(manifest.get("coverage")),
        "modalities_present": modalities,
    }
    analysis_limitations = [
        {
            "code": "deterministic_descriptive_slice",
            "message": "This analysis is descriptive only; it does not claim discovery, confirmation, scientific significance, or a final research conclusion.",
        },
        {
            "code": "no_numeric_archive_reconstruction",
            "message": "Archive numeric telemetry gaps remain gaps; archive plot images are not digitized or treated as numeric samples.",
        },
        {
            "code": "no_image_interpretation",
            "message": "Image files are indexed chronologically but are not visually interpreted in this deterministic slice.",
        },
        {
            "code": "exact_region_number_matching_only",
            "message": "NOAA event region identifiers are not fuzzy-matched to manifest active-region numbers; exact string matches only are traceable.",
        },
        {
            "code": "threshold_exceedance_not_flare_detection",
            "message": "GOES flux-threshold intervals are sample-bounded descriptive exceedances, not confirmed flare events.",
        },
    ]
    result["limitations"] = input_limitations + _json_safe(analysis_limitations)
    result["coverage"] = _json_safe(coverage)

    plots_metadata, plot_files = _write_plots(
        workspace=workspace,
        analysis_relative=analysis_relative,
        plot_series=plot_series,
        include_plots=include_plots,
        max_plot_points=max_plot_points,
        errors=errors,
    )
    analysis_payload = {
        "coverage": coverage,
        "input_file_audit": file_audit,
        "events": events,
        "active_regions": active_regions,
        "telemetry": telemetry,
        "images": images,
        "plots": plots_metadata,
    }
    result["analysis"] = _json_safe(analysis_payload)

    derivative_files: list[dict[str, Any]] = list(plot_files)
    digest = _digest_markdown(result, language)
    digest_bytes = digest.encode("utf-8")
    try:
        digest_destination = _write_workspace_bytes(
            workspace, digest_relative, digest_bytes
        )
        derivative_files.append(
            {
                "path": digest_relative.as_posix(),
                "modality": "analysis_digest",
                "bytes": len(digest_bytes),
                "sha256": hashlib.sha256(digest_bytes).hexdigest(),
                "absolute_path": str(digest_destination),
            }
        )
    except Exception as exc:
        errors.append(
            _exception_error(
                exc,
                "digest_write_error",
                "analysis digest could not be written inside the task workspace",
                modality="analysis",
                path=digest_relative.as_posix(),
            )
        )

    derivative_files.append(
        {
            "path": analysis_json_relative.as_posix(),
            "modality": "analysis_json",
            "bytes": None,
            "sha256": None,
            "self_describing": True,
            "absolute_path": str(bundle_root / "analysis" / "analysis.json"),
        }
    )
    derivative_files.sort(key=lambda item: str(item.get("path") or ""))
    result["files"] = _json_safe(derivative_files)
    result["file_counts"] = {
        "analysis_json": 1,
        "digest": sum(
            1 for item in derivative_files if item.get("modality") == "analysis_digest"
        ),
        "plots": sum(
            1 for item in derivative_files if item.get("modality") == "analysis_plot"
        ),
        "total": len(derivative_files),
    }
    result["counts"] = {
        "errors": len(errors),
        "input_errors": len(input_errors_existing),
        "coverage_gaps": len(coverage_gaps),
        "plots": result["file_counts"]["plots"],
        "event_rows": events.get("row_count", 0),
        "active_region_rows": active_regions.get("row_count", 0),
        "telemetry_rows": telemetry.get("row_count", 0),
        "image_files": images.get("count", 0),
    }
    write_failure = any(
        str(error.get("code") or "").endswith("write_error") for error in errors
    )
    if write_failure and result["file_counts"]["digest"] == 0:
        result["status"] = "error"
    elif errors or input_errors_existing or coverage_gaps:
        result["status"] = "partial"
    else:
        result["status"] = "ok"

    safe_result = _json_safe(result)
    try:
        _write_workspace_bytes(
            workspace, analysis_json_relative, _json_bytes(safe_result)
        )
    except Exception as exc:
        safe_result["errors"].append(
            _exception_error(
                exc,
                "analysis_write_error",
                "analysis.json could not be written inside the task workspace",
                modality="analysis",
                path=analysis_json_relative.as_posix(),
            )
        )
        safe_result["status"] = "error"
        safe_result["counts"]["errors"] = len(safe_result["errors"])
    return _json_safe(safe_result)


__all__ = [
    "ANALYSIS_RESPONSE_SCHEMA_VERSION",
    "ANALYSIS_SCHEMA_VERSION",
    "DEFAULT_MAX_PLOT_POINTS",
    "HARD_MAX_PLOT_POINTS",
    "analyze_observation_bundle",
    "compact_analysis_response",
]
