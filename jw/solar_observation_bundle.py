"""Bounded time-range SolarMonitor observation bundle builder."""

from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import jw.solar_observations as observation_service
from jw.solar_observations import (
    MAX_MATERIALIZE_FILES,
    _confined_path,
    _empty_snapshot,
    _error,
    _exception_error,
    _iso_ms,
    _json_safe,
    _validate_output_subdir,
    _write_workspace_bytes,
    build_snapshot,
    materialize_images,
)
from jw.solarmonitor import TELEMETRY_INSTRUMENTS, validate_date

BUNDLE_SCHEMA_VERSION = "jw.solarmonitor.observation_bundle.v1"
DEFAULT_DATE_SPAN_DAYS = 31
MAX_DATE_SPAN_DAYS = 31
DEFAULT_IMAGE_CAP = 24
HARD_IMAGE_CAP = 96
DEFAULT_TELEMETRY_POINT_CAP = 50_000
HARD_TELEMETRY_POINT_CAP = 200_000


@dataclass(frozen=True)
class _BundleContext:
    workspace: Path
    bundle_relative: Path
    days: list[str]
    include_events: bool
    instruments: list[str]
    image_specs: list[str]
    region: str
    start_ms: int
    end_ms_exclusive: int
    max_images: int
    max_telemetry_points: int


def fetch_telemetry(instrument: str, date: str) -> dict[str, Any]:
    """Delegate through the stage-1 module so tests can patch either seam."""
    return observation_service.fetch_telemetry(instrument, date)


_EVENT_KEYS = (
    "event_id",
    "marker",
    "begin",
    "max",
    "end",
    "obs",
    "quality",
    "type",
    "loc_frq",
    "particulars",
    "region",
)


def _day_ms(day: str) -> int:
    parsed = datetime.strptime(day, "%Y%m%d").replace(tzinfo=UTC)
    return int(parsed.timestamp() * 1000)


def _day_for_ms(ms: int | float) -> str:
    return datetime.fromtimestamp(float(ms) / 1000, tz=UTC).strftime("%Y%m%d")


def _days_between(start: str, end: str) -> list[str]:
    first = datetime.strptime(start, "%Y%m%d").replace(tzinfo=UTC)
    last = datetime.strptime(end, "%Y%m%d").replace(tzinfo=UTC)
    count = (last - first).days + 1
    return [
        (first + timedelta(days=index)).strftime("%Y%m%d") for index in range(count)
    ]


def _json_bytes(payload: Any) -> bytes:
    text = json.dumps(
        payload,
        ensure_ascii=False,
        allow_nan=False,
        sort_keys=True,
        indent=2,
    )
    return f"{text}\n".encode()


def _jsonl_bytes(rows: list[dict[str, Any]]) -> bytes:
    lines = [
        json.dumps(row, ensure_ascii=False, allow_nan=False, sort_keys=True)
        for row in rows
    ]
    return ("\n".join(lines) + ("\n" if lines else "")).encode("utf-8")


def _write_payload_file(
    workspace: Path,
    relative: Path,
    data: bytes,
    *,
    modality: str,
    extra: dict[str, Any] | None = None,
) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
    try:
        _write_workspace_bytes(workspace, relative, data)
    except Exception as exc:
        return None, _exception_error(
            exc,
            "write_error",
            "bundle file could not be written inside the task workspace",
            modality=modality,
            path=relative.as_posix(),
        )
    record = {
        "path": relative.as_posix(),
        "modality": modality,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    if extra:
        record.update(extra)
    return record, None


def _requested_parameters(
    start_date: Any,
    end_date: Any,
    include_events: Any,
    image_types: Any,
    telemetry_instruments: Any,
    region: Any,
    output_subdir: Any,
    workspace_root: Any,
    max_date_span_days: Any,
    max_images: Any,
    max_telemetry_points: Any,
) -> dict[str, Any]:
    return _json_safe(
        {
            "start_date": start_date,
            "end_date": end_date,
            "include_events": include_events,
            "image_types": image_types,
            "telemetry_instruments": telemetry_instruments,
            "region": region,
            "output_subdir": output_subdir,
            "workspace_root": workspace_root,
            "max_date_span_days": max_date_span_days,
            "max_images": max_images,
            "max_telemetry_points": max_telemetry_points,
        }
    )


def _base_result(
    *,
    workspace: Path,
    start_date: str | None,
    end_date: str | None,
    output_subdir: str,
    bundle_relative: Path | None,
    requested: dict[str, Any],
    normalized: dict[str, Any],
) -> dict[str, Any]:
    bundle_root = (
        (workspace / bundle_relative).resolve(strict=False)
        if bundle_relative is not None
        else None
    )
    manifest_relative = (
        bundle_relative / "bundle.json" if bundle_relative is not None else None
    )
    return {
        "schema_version": BUNDLE_SCHEMA_VERSION,
        "status": "error",
        "created_at": datetime.now(UTC).isoformat().replace("+00:00", "Z"),
        "start_date": start_date,
        "end_date": end_date,
        "day_count": 0,
        "workspace": str(workspace),
        "output_subdir": output_subdir,
        "bundle_dir": str(bundle_root) if bundle_root is not None else None,
        "bundle_dir_relative": (
            bundle_relative.as_posix() if bundle_relative is not None else None
        ),
        "manifest_path": (
            str(workspace / manifest_relative)
            if manifest_relative is not None
            else None
        ),
        "manifest_path_relative": (
            manifest_relative.as_posix() if manifest_relative is not None else None
        ),
        "requested_parameters": requested,
        "normalized_parameters": normalized,
        "file_list_scope": "all generated files; bundle.json omits its own byte count and hash because it is self-describing",
        "files": [],
        "file_counts": {
            "snapshots": 0,
            "events": 0,
            "active_regions": 0,
            "telemetry": 0,
            "images": 0,
            "manifest": 0,
            "total": 0,
        },
        "counts": {
            "files": 0,
            "snapshot_files": 0,
            "event_rows": 0,
            "active_region_rows": 0,
            "telemetry_rows": 0,
            "telemetry_duplicate_points": 0,
            "telemetry_omitted_points": 0,
            "image_files": 0,
            "coverage_gaps": 0,
            "errors": 0,
        },
        "coverage": {"days": {}, "summary": {}},
        "coverage_gaps": [],
        "limitations": [],
        "errors": [],
    }


def _copy_error(error: Any, *, date: str, modality: str) -> dict[str, Any]:
    copied = (
        dict(error)
        if isinstance(error, dict)
        else {"code": "error", "message": str(error)}
    )
    copied.setdefault("date", date)
    copied.setdefault("modality", modality)
    return _json_safe(copied)


def _coverage_gap(
    code: str,
    message: str,
    *,
    modality: str,
    date: str,
    **extra: Any,
) -> dict[str, Any]:
    return _json_safe(
        {"code": code, "message": message, "modality": modality, "date": date, **extra}
    )


def _normalized_event(
    day: str, event: dict[str, Any], section: dict[str, Any]
) -> dict[str, Any]:
    row = {
        "date": day,
        "source": "noaa_swpc_edited_events",
        "source_url": section.get("source_url"),
        "bulletin_created": section.get("created"),
    }
    for key in _EVENT_KEYS:
        row[key] = event.get(key)
    return _json_safe(row)


def _normalized_active_region(
    day: str, row: dict[str, Any], source_url: Any
) -> dict[str, Any]:
    number = row.get("number") or row.get("region") or row.get("id")
    if number is not None:
        number = str(number)
    return _json_safe(
        {
            "date": day,
            "number": number,
            "region": number,
            "position": row.get("pos"),
            "source": "solarmonitor_manifest.ar_summary",
            "source_url": source_url,
            "raw": row,
        }
    )


def _point_ms(value: Any) -> int | float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if not math.isfinite(value):
        return None
    return int(value) if float(value).is_integer() else float(value)


def _point_value(value: Any) -> float | int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value if math.isfinite(value) else None


def _telemetry_rows_from_payload(
    payload: dict[str, Any],
    *,
    instrument: str,
    request_date: str,
    start_ms: int,
    end_ms_exclusive: int,
) -> list[dict[str, Any]]:
    live = payload.get("live") if isinstance(payload.get("live"), dict) else None
    if live is None:
        return []
    rows: list[dict[str, Any]] = []
    raw_series = live.get("series")
    series_rows = raw_series if isinstance(raw_series, list) else []
    seen_series_ids: set[str] = set()
    for index, series in enumerate(series_rows):
        if not isinstance(series, dict):
            continue
        series_id = str(series.get("id") or f"series_{index}")
        if series_id in seen_series_ids:
            series_id = f"{series_id}:{index}"
        seen_series_ids.add(series_id)
        label = str(series.get("label") or series_id)
        axis = series.get("axis")
        unit = live.get("unit")
        if axis == "secondary" and live.get("secondary_unit"):
            unit = live.get("secondary_unit")
        points = series.get("points")
        for point in points if isinstance(points, list) else []:
            if not isinstance(point, (list, tuple)) or len(point) < 2:
                continue
            ms = _point_ms(point[0])
            if ms is None or ms < start_ms or ms >= end_ms_exclusive:
                continue
            row = {
                "instrument": instrument,
                "series_id": series_id,
                "series_label": label,
                "time_ms": ms,
                "time": _iso_ms(ms),
                "value": _point_value(point[1]),
                "unit": unit,
                "scale": live.get("scale"),
                "source": "noaa_swpc_live_json",
                "source_url": live.get("source_url"),
                "request_date": request_date,
            }
            if axis:
                row["axis"] = axis
            rows.append(_json_safe(row))
    return rows


def _telemetry_day_gap(
    payload: dict[str, Any] | None,
    fetch_error: dict[str, Any] | None,
    *,
    instrument: str,
    day: str,
    omitted_points: int = 0,
) -> dict[str, Any]:
    if omitted_points:
        return _coverage_gap(
            "telemetry_point_cap_truncated",
            "Telemetry samples for this date were omitted because the bundle point cap was reached.",
            modality="telemetry",
            date=day,
            instrument=instrument,
            omitted_points=omitted_points,
        )
    if fetch_error is not None:
        return _coverage_gap(
            "telemetry_fetch_error",
            f"telemetry for {instrument} could not be loaded for {day}",
            modality="telemetry",
            date=day,
            instrument=instrument,
            error=fetch_error,
        )
    data = payload or {}
    archive_metadata = bool(
        data.get("archive_plot_path") or data.get("archive_source_url")
    )
    is_recent = bool(data.get("is_recent"))
    live = data.get("live") if isinstance(data.get("live"), dict) else None
    if archive_metadata and not is_recent:
        return _coverage_gap(
            "archive_numeric_telemetry_unavailable",
            "Only archive plot metadata is available for this date; numeric archive telemetry is not fabricated.",
            modality="telemetry",
            date=day,
            instrument=instrument,
            archive_plot_path=data.get("archive_plot_path"),
            archive_source_url=data.get("archive_source_url"),
            live_error=data.get("live_error"),
        )
    if live is not None:
        return _coverage_gap(
            "live_window_no_coverage",
            "The live telemetry window contains no samples on this UTC date.",
            modality="telemetry",
            date=day,
            instrument=instrument,
            source_url=live.get("source_url"),
        )
    if archive_metadata:
        return _coverage_gap(
            "numeric_telemetry_unavailable",
            "The current adapter exposes plot metadata but no numeric telemetry series for this instrument and date.",
            modality="telemetry",
            date=day,
            instrument=instrument,
            archive_plot_path=data.get("archive_plot_path"),
            archive_source_url=data.get("archive_source_url"),
            live_error=data.get("live_error"),
        )
    return _coverage_gap(
        "telemetry_unavailable",
        "No numeric telemetry or archive plot metadata is available for this date.",
        modality="telemetry",
        date=day,
        instrument=instrument,
    )


def _valid_string_list(value: Any) -> bool:
    return isinstance(value, list) and all(
        isinstance(item, str) and item.strip() for item in value
    )


def _write_snapshot_files(
    ctx: _BundleContext, result: dict[str, Any]
) -> dict[str, dict[str, Any]]:
    days = ctx.days
    include_events = ctx.include_events
    instruments = ctx.instruments
    workspace = ctx.workspace
    bundle_relative = ctx.bundle_relative
    files: list[dict[str, Any]] = result["files"]
    errors: list[dict[str, Any]] = result["errors"]
    coverage_gaps: list[dict[str, Any]] = result["coverage_gaps"]
    coverage_days: dict[str, Any] = result["coverage"]["days"]

    snapshots: dict[str, dict[str, Any]] = {}

    for day in days:
        try:
            snapshot = build_snapshot(
                day,
                include_events=include_events,
                telemetry_instruments=instruments,
            )
        except Exception as exc:
            error = _exception_error(
                exc,
                "snapshot_error",
                "daily snapshot could not be built",
                modality="snapshots",
                date=day,
            )
            errors.append(error)
            snapshot = _empty_snapshot()
            snapshot["date"] = day
            snapshot["errors"] = [error]
        snapshots[day] = snapshot
        relative = bundle_relative / "snapshots" / f"{day}.json"
        record, write_error = _write_payload_file(
            workspace,
            relative,
            _json_bytes(_json_safe(snapshot)),
            modality="snapshots",
            extra={"date": day},
        )
        day_coverage = coverage_days[day]
        if record is not None:
            files.append(record)
            day_coverage["snapshot"].update(
                {
                    "written": True,
                    "status": snapshot.get("status"),
                    "path": record["path"],
                }
            )
        else:
            errors.append(_copy_error(write_error, date=day, modality="snapshots"))
        for raw_error in snapshot.get("errors") or []:
            modality = (
                str(raw_error.get("section"))
                if isinstance(raw_error, dict) and raw_error.get("section")
                else "snapshots"
            )
            if modality == "telemetry":
                continue
            errors.append(_copy_error(raw_error, date=day, modality=modality))
        if snapshot.get("status") == "error":
            coverage_gaps.append(
                _coverage_gap(
                    "snapshot_unavailable",
                    "The daily snapshot could not be built.",
                    modality="snapshots",
                    date=day,
                )
            )
        elif not bool(snapshot.get("has_data")):
            coverage_gaps.append(
                _coverage_gap(
                    "manifest_no_data",
                    "SolarMonitor has no manifest data for this date.",
                    modality="snapshots",
                    date=day,
                )
            )
    return snapshots


def _write_normalized_table_files(
    ctx: _BundleContext,
    result: dict[str, Any],
    snapshots: dict[str, dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    days = ctx.days
    include_events = ctx.include_events
    workspace = ctx.workspace
    bundle_relative = ctx.bundle_relative
    files: list[dict[str, Any]] = result["files"]
    errors: list[dict[str, Any]] = result["errors"]
    coverage_gaps: list[dict[str, Any]] = result["coverage_gaps"]
    coverage_days: dict[str, Any] = result["coverage"]["days"]

    event_rows: list[dict[str, Any]] = []
    active_region_rows: list[dict[str, Any]] = []
    for day in days:
        snapshot = snapshots[day]
        day_coverage = coverage_days[day]
        events = (
            snapshot.get("events") if isinstance(snapshot.get("events"), dict) else {}
        )
        event_items = (
            events.get("items") if isinstance(events.get("items"), list) else []
        )
        if include_events:
            day_coverage["events"].update(
                {"available": bool(events.get("available")), "count": len(event_items)}
            )
            if events.get("available"):
                for event in event_items:
                    if isinstance(event, dict):
                        event_rows.append(_normalized_event(day, event, events))
            else:
                code = (
                    "event_bulletin_error"
                    if events.get("error")
                    else "event_bulletin_unavailable"
                )
                coverage_gaps.append(
                    _coverage_gap(
                        code,
                        "The SWPC edited-event bulletin is unavailable for this date.",
                        modality="events",
                        date=day,
                        source_url=events.get("source_url"),
                        error=events.get("error"),
                    )
                )

        regions = (
            snapshot.get("active_regions")
            if isinstance(snapshot.get("active_regions"), dict)
            else {}
        )
        region_items = (
            regions.get("rows") if isinstance(regions.get("rows"), list) else []
        )
        day_coverage["active_regions"].update(
            {"available": bool(regions.get("available")), "count": len(region_items)}
        )
        if regions.get("available"):
            source_url = (
                snapshot.get("source_urls", {}).get("manifest")
                if isinstance(snapshot.get("source_urls"), dict)
                else None
            )
            for row in region_items:
                if isinstance(row, dict):
                    active_region_rows.append(
                        _normalized_active_region(day, row, source_url)
                    )
        else:
            coverage_gaps.append(
                _coverage_gap(
                    "active_regions_unavailable",
                    "Active-region summary rows are unavailable for this date.",
                    modality="active_regions",
                    date=day,
                )
            )

    if include_events:
        record, write_error = _write_payload_file(
            workspace,
            bundle_relative / "events.jsonl",
            _jsonl_bytes(event_rows),
            modality="events",
            extra={"row_count": len(event_rows)},
        )
        if record is not None:
            files.append(record)
        else:
            errors.append(_copy_error(write_error, date=days[0], modality="events"))

    record, write_error = _write_payload_file(
        workspace,
        bundle_relative / "active_regions.jsonl",
        _jsonl_bytes(active_region_rows),
        modality="active_regions",
        extra={"row_count": len(active_region_rows)},
    )
    if record is not None:
        files.append(record)
    else:
        errors.append(_copy_error(write_error, date=days[0], modality="active_regions"))
    return event_rows, active_region_rows


def _write_telemetry_files(
    ctx: _BundleContext, result: dict[str, Any]
) -> tuple[dict[str, list[dict[str, Any]]], int, int]:
    days = ctx.days
    instruments = ctx.instruments
    workspace = ctx.workspace
    bundle_relative = ctx.bundle_relative
    start_ms = ctx.start_ms
    end_ms_exclusive = ctx.end_ms_exclusive
    max_telemetry_points = ctx.max_telemetry_points
    files: list[dict[str, Any]] = result["files"]
    errors: list[dict[str, Any]] = result["errors"]
    coverage_gaps: list[dict[str, Any]] = result["coverage_gaps"]
    limitations: list[dict[str, Any]] = result["limitations"]
    coverage_days: dict[str, Any] = result["coverage"]["days"]

    telemetry_rows: dict[str, list[dict[str, Any]]] = {
        instrument: [] for instrument in instruments
    }
    telemetry_payloads: dict[tuple[str, str], dict[str, Any] | None] = {}
    telemetry_fetch_errors: dict[tuple[str, str], dict[str, Any]] = {}
    telemetry_seen: set[tuple[str, str, int | float]] = set()
    omitted_by_day: dict[tuple[str, str], int] = {}
    duplicate_points = 0
    omitted_points = 0
    written_points = 0
    if instruments:
        limitations.append(
            {
                "code": "live_window_numeric_telemetry_only",
                "message": "Numeric telemetry rows are limited to samples present in current live NOAA JSON feeds; archive plot images are metadata, not numeric series.",
                "modality": "telemetry",
            }
        )
    for instrument in instruments:
        for day in days:
            key = (day, instrument)
            try:
                payload = fetch_telemetry(instrument, day)
            except Exception as exc:
                error = _exception_error(
                    exc,
                    "telemetry_fetch_error",
                    f"telemetry for {instrument} could not be loaded",
                    modality="telemetry",
                    date=day,
                    instrument=instrument,
                )
                errors.append(error)
                telemetry_payloads[key] = None
                telemetry_fetch_errors[key] = error
                continue
            telemetry_payloads[key] = payload if isinstance(payload, dict) else None
            if not isinstance(payload, dict):
                error = _error(
                    "invalid_telemetry_payload",
                    f"telemetry for {instrument} did not return an object",
                    modality="telemetry",
                    date=day,
                    instrument=instrument,
                )
                errors.append(error)
                telemetry_fetch_errors[key] = error
                continue
            if payload.get("live_error"):
                errors.append(
                    _error(
                        "live_telemetry_error",
                        str(payload.get("live_error")),
                        modality="telemetry",
                        date=day,
                        instrument=instrument,
                        source_url=(
                            payload.get("live", {}).get("source_url")
                            if isinstance(payload.get("live"), dict)
                            else None
                        ),
                    )
                )
            for row in _telemetry_rows_from_payload(
                payload,
                instrument=instrument,
                request_date=day,
                start_ms=start_ms,
                end_ms_exclusive=end_ms_exclusive,
            ):
                identity = (instrument, str(row["series_id"]), row["time_ms"])
                if identity in telemetry_seen:
                    duplicate_points += 1
                    continue
                telemetry_seen.add(identity)
                if written_points >= max_telemetry_points:
                    omitted_points += 1
                    omitted_key = (_day_for_ms(row["time_ms"]), instrument)
                    omitted_by_day[omitted_key] = omitted_by_day.get(omitted_key, 0) + 1
                    continue
                telemetry_rows[instrument].append(row)
                written_points += 1

    rows_by_instrument_day: dict[str, dict[str, int]] = {}
    for instrument, rows in telemetry_rows.items():
        rows.sort(key=lambda row: (row["time_ms"], str(row["series_id"])))
        by_day: dict[str, int] = {}
        for row in rows:
            row_day = _day_for_ms(row["time_ms"])
            by_day[row_day] = by_day.get(row_day, 0) + 1
        rows_by_instrument_day[instrument] = by_day
        record, write_error = _write_payload_file(
            workspace,
            bundle_relative / "telemetry" / f"{instrument}.jsonl",
            _jsonl_bytes(rows),
            modality="telemetry",
            extra={"instrument": instrument, "row_count": len(rows)},
        )
        if record is not None:
            files.append(record)
        else:
            errors.append(_copy_error(write_error, date=days[0], modality="telemetry"))

    for instrument in instruments:
        for day in days:
            row_count = rows_by_instrument_day.get(instrument, {}).get(day, 0)
            payload = telemetry_payloads.get((day, instrument))
            fetch_error = telemetry_fetch_errors.get((day, instrument))
            omitted_for_day = omitted_by_day.get((day, instrument), 0)
            coverage_days[day]["telemetry"]["instruments"][instrument] = {
                "rows": row_count,
                "omitted_points": omitted_for_day,
                "live": bool(payload and isinstance(payload.get("live"), dict)),
                "archive_plot_metadata": bool(
                    payload
                    and (
                        payload.get("archive_plot_path")
                        or payload.get("archive_source_url")
                    )
                ),
                "fetch_error": fetch_error is not None,
            }
            coverage_days[day]["telemetry"]["rows"] += row_count
            if row_count == 0 or omitted_for_day:
                coverage_gaps.append(
                    _telemetry_day_gap(
                        payload,
                        fetch_error,
                        instrument=instrument,
                        day=day,
                        omitted_points=omitted_for_day,
                    )
                )

    if omitted_points:
        errors.append(
            _error(
                "cap_exceeded",
                "requested telemetry exceeds the bundle point cap; output was truncated deterministically",
                modality="telemetry",
                start_date=days[0],
                end_date=days[-1],
                cap=max_telemetry_points,
                hard_max=HARD_TELEMETRY_POINT_CAP,
                omitted_points=omitted_points,
            )
        )
        limitations.append(
            {
                "code": "telemetry_point_cap",
                "message": f"Telemetry output is capped at {max_telemetry_points} points for this bundle.",
                "modality": "telemetry",
                "cap": max_telemetry_points,
                "omitted_points": omitted_points,
            }
        )
    return telemetry_rows, duplicate_points, omitted_points


def _write_image_files(
    ctx: _BundleContext, result: dict[str, Any]
) -> list[dict[str, Any]]:
    days = ctx.days
    image_specs = ctx.image_specs
    region = ctx.region
    workspace = ctx.workspace
    bundle_relative = ctx.bundle_relative
    max_images = ctx.max_images
    files: list[dict[str, Any]] = result["files"]
    errors: list[dict[str, Any]] = result["errors"]
    limitations: list[dict[str, Any]] = result["limitations"]
    coverage_days: dict[str, Any] = result["coverage"]["days"]

    image_file_entries: list[dict[str, Any]] = []
    seen_image_paths: set[tuple[str, str]] = set()
    if image_specs:
        total_image_slots = len(days) * len(image_specs)
        selected_by_day = {day: [] for day in days}
        remaining_images = max_images
        omitted_images = 0
        for day in days:
            for spec in image_specs:
                if remaining_images > 0:
                    selected_by_day[day].append(spec)
                    remaining_images -= 1
                else:
                    omitted_images += 1
                    coverage_days[day]["images"]["omitted_due_cap"] += 1
        for day, specs in selected_by_day.items():
            coverage_days[day]["images"]["selected"] = len(specs)
        if omitted_images:
            errors.append(
                _error(
                    "cap_exceeded",
                    "requested image slots exceed the bundle image cap; output was truncated deterministically",
                    modality="images",
                    start_date=days[0],
                    end_date=days[-1],
                    cap=max_images,
                    hard_max=HARD_IMAGE_CAP,
                    requested_count=total_image_slots,
                    omitted_count=omitted_images,
                )
            )
            limitations.append(
                {
                    "code": "image_cap",
                    "message": f"Image materialization is capped at {max_images} files for this bundle.",
                    "modality": "images",
                    "cap": max_images,
                    "omitted_count": omitted_images,
                }
            )
        images_output = (bundle_relative / "images").as_posix()
        for day in days:
            specs = selected_by_day[day]
            for offset in range(0, len(specs), MAX_MATERIALIZE_FILES):
                chunk = specs[offset : offset + MAX_MATERIALIZE_FILES]
                if not chunk:
                    continue
                try:
                    materialized = materialize_images(
                        day,
                        chunk,
                        region=region,
                        output_subdir=images_output,
                        workspace_root=workspace,
                    )
                except Exception as exc:
                    materialized = {
                        "files": [],
                        "errors": [
                            _exception_error(
                                exc,
                                "materialization_error",
                                "image materialization failed",
                                modality="images",
                                date=day,
                            )
                        ],
                    }
                if not isinstance(materialized, dict):
                    materialized = {
                        "files": [],
                        "errors": [
                            _error(
                                "invalid_materialization_result",
                                "image materialization did not return an object",
                                modality="images",
                                date=day,
                            )
                        ],
                    }
                materialized_errors = materialized.get("errors")
                for raw_error in (
                    materialized_errors if isinstance(materialized_errors, list) else []
                ):
                    copied = _copy_error(raw_error, date=day, modality="images")
                    errors.append(copied)
                    coverage_days[day]["images"]["errors"] += 1
                materialized_files = materialized.get("files")
                for item in (
                    materialized_files if isinstance(materialized_files, list) else []
                ):
                    if not isinstance(item, dict):
                        continue
                    entry = _json_safe(dict(item))
                    entry["date"] = day
                    entry["modality"] = "images"
                    entry["path"] = entry.get("workspace_path")
                    entry["bytes"] = entry.get("byte_count", entry.get("bytes"))
                    image_path_key = (day, str(entry.get("path") or ""))
                    if image_path_key in seen_image_paths:
                        continue
                    seen_image_paths.add(image_path_key)
                    image_file_entries.append(entry)
                    files.append(entry)
                    coverage_days[day]["images"]["written"] += 1
    return image_file_entries


def build_observation_bundle(
    start_date: str,
    end_date: str,
    include_events: bool = True,
    image_types: list[str] | None = None,
    telemetry_instruments: list[str] | None = None,
    region: str = "",
    output_subdir: str = "solar_observation_bundles",
    workspace_root: Path | str = Path("."),
    *,
    max_date_span_days: int = DEFAULT_DATE_SPAN_DAYS,
    max_images: int = DEFAULT_IMAGE_CAP,
    max_telemetry_points: int = DEFAULT_TELEMETRY_POINT_CAP,
) -> dict[str, Any]:
    """Build a versioned multimodal SolarMonitor bundle inside a task workspace."""
    requested = _requested_parameters(
        start_date,
        end_date,
        include_events,
        image_types,
        telemetry_instruments,
        region,
        output_subdir,
        workspace_root,
        max_date_span_days,
        max_images,
        max_telemetry_points,
    )
    input_errors: list[dict[str, Any]] = []
    resolved_start: str | None = None
    resolved_end: str | None = None

    for field, value in (("start_date", start_date), ("end_date", end_date)):
        if not isinstance(value, str) or not value.strip():
            input_errors.append(
                _error(
                    "invalid_input", f"{field} must be a nonempty string", field=field
                )
            )
            continue
        try:
            resolved = validate_date(value)
        except ValueError as exc:
            input_errors.append(
                _error("invalid_date", str(exc), field=field, value=value)
            )
        else:
            if field == "start_date":
                resolved_start = resolved
            else:
                resolved_end = resolved

    day_count = 0
    if resolved_start is not None and resolved_end is not None:
        start_ms = _day_ms(resolved_start)
        end_ms = _day_ms(resolved_end)
        if end_ms < start_ms:
            input_errors.append(
                _error(
                    "invalid_date_order",
                    "end_date must be the same as or later than start_date",
                    field="end_date",
                    start_date=resolved_start,
                    end_date=resolved_end,
                )
            )
        else:
            day_count = (end_ms - start_ms) // 86_400_000 + 1
            span_cap_valid = (
                isinstance(max_date_span_days, int)
                and not isinstance(max_date_span_days, bool)
                and 1 <= max_date_span_days <= MAX_DATE_SPAN_DAYS
            )
            if span_cap_valid and day_count > max_date_span_days:
                input_errors.append(
                    _error(
                        "date_span_exceeded",
                        f"date span must be at most {max_date_span_days} inclusive days",
                        field="end_date",
                        start_date=resolved_start,
                        end_date=resolved_end,
                        day_count=day_count,
                        maximum_days=max_date_span_days,
                        hard_max=MAX_DATE_SPAN_DAYS,
                    )
                )

    if not isinstance(include_events, bool):
        input_errors.append(
            _error(
                "invalid_input",
                "include_events must be a boolean",
                field="include_events",
            )
        )
    if image_types is not None and not _valid_string_list(image_types):
        input_errors.append(
            _error(
                "invalid_input",
                "image_types must be None or a list of nonempty strings",
                field="image_types",
            )
        )
    if telemetry_instruments is not None and not _valid_string_list(
        telemetry_instruments
    ):
        input_errors.append(
            _error(
                "invalid_input",
                "telemetry_instruments must be None or a list of nonempty strings",
                field="telemetry_instruments",
            )
        )
    instruments = (
        list(dict.fromkeys(item.strip() for item in telemetry_instruments))
        if _valid_string_list(telemetry_instruments)
        else []
    )
    for instrument in instruments:
        if instrument not in TELEMETRY_INSTRUMENTS:
            input_errors.append(
                _error(
                    "unknown_telemetry_instrument",
                    f"unknown telemetry instrument: {instrument}",
                    field="telemetry_instruments",
                    instrument=instrument,
                    available_instruments=sorted(TELEMETRY_INSTRUMENTS),
                )
            )
    if not isinstance(region, str):
        input_errors.append(
            _error("invalid_input", "region must be a string", field="region")
        )
    if not isinstance(output_subdir, str):
        input_errors.append(
            _error(
                "invalid_input",
                "output_subdir must be a string",
                field="output_subdir",
            )
        )
    if not isinstance(workspace_root, (str, Path)):
        input_errors.append(
            _error(
                "invalid_input",
                "workspace_root must be a string or Path",
                field="workspace_root",
            )
        )
    for field, value, hard_cap in (
        ("max_date_span_days", max_date_span_days, MAX_DATE_SPAN_DAYS),
        ("max_images", max_images, HARD_IMAGE_CAP),
        ("max_telemetry_points", max_telemetry_points, HARD_TELEMETRY_POINT_CAP),
    ):
        if (
            isinstance(value, bool)
            or not isinstance(value, int)
            or not 1 <= value <= hard_cap
        ):
            input_errors.append(
                _error(
                    "invalid_cap",
                    f"{field} must be an integer from 1 through {hard_cap}",
                    field=field,
                    value=value,
                    hard_max=hard_cap,
                )
            )

    try:
        workspace = Path(workspace_root).expanduser().resolve()
    except Exception:
        workspace = Path.cwd()
        input_errors.append(
            _error(
                "invalid_input",
                "workspace_root could not be resolved",
                field="workspace_root",
            )
        )

    bundle_relative: Path | None = None
    output_relative: Path | None = None
    if not input_errors:
        try:
            output_relative = _validate_output_subdir(output_subdir)
            bundle_relative = output_relative / f"{resolved_start}_{resolved_end}"
            _confined_path(workspace, bundle_relative)
        except ValueError as exc:
            input_errors.append(
                _error("invalid_output_subdir", str(exc), field="output_subdir")
            )
            bundle_relative = None
            output_relative = None

    image_specs = (
        list(dict.fromkeys(item.strip() for item in image_types))
        if _valid_string_list(image_types)
        else []
    )
    normalized = _json_safe(
        {
            "start_date": resolved_start,
            "end_date": resolved_end,
            "include_events": include_events
            if isinstance(include_events, bool)
            else None,
            "image_types": image_specs,
            "telemetry_instruments": instruments,
            "region": region if isinstance(region, str) else None,
            "output_subdir": output_subdir if isinstance(output_subdir, str) else None,
            "max_date_span_days": max_date_span_days,
            "max_images": max_images,
            "max_telemetry_points": max_telemetry_points,
        }
    )
    result = _base_result(
        workspace=workspace,
        start_date=resolved_start,
        end_date=resolved_end,
        output_subdir=output_subdir if isinstance(output_subdir, str) else "",
        bundle_relative=bundle_relative,
        requested=requested,
        normalized=normalized,
    )
    if input_errors:
        result["errors"] = _json_safe(input_errors)
        result["counts"]["errors"] = len(input_errors)
        return _json_safe(result)

    assert resolved_start is not None
    assert resolved_end is not None
    assert bundle_relative is not None
    assert output_relative is not None
    days = _days_between(resolved_start, resolved_end)
    day_count = len(days)
    result["day_count"] = day_count
    files: list[dict[str, Any]] = result["files"]
    errors: list[dict[str, Any]] = result["errors"]
    coverage_gaps: list[dict[str, Any]] = result["coverage_gaps"]
    coverage_days: dict[str, Any] = result["coverage"]["days"]
    for day in days:
        coverage_days[day] = {
            "date": day,
            "snapshot": {"written": False, "status": None, "path": None},
            "events": {"requested": include_events, "available": False, "count": 0},
            "active_regions": {"available": False, "count": 0},
            "telemetry": {"instruments": {}, "rows": 0},
            "images": {
                "requested": len(image_specs),
                "selected": 0,
                "written": 0,
                "errors": 0,
                "omitted_due_cap": 0,
            },
        }

    start_ms = _day_ms(resolved_start)
    end_ms_exclusive = _day_ms(resolved_end) + 86_400_000
    ctx = _BundleContext(
        workspace=workspace,
        bundle_relative=bundle_relative,
        days=days,
        include_events=include_events,
        instruments=instruments,
        image_specs=image_specs,
        region=region,
        start_ms=start_ms,
        end_ms_exclusive=end_ms_exclusive,
        max_images=max_images,
        max_telemetry_points=max_telemetry_points,
    )
    snapshots = _write_snapshot_files(ctx, result)
    event_rows, active_region_rows = _write_normalized_table_files(
        ctx, result, snapshots
    )
    telemetry_rows, duplicate_points, omitted_points = _write_telemetry_files(
        ctx, result
    )
    image_file_entries = _write_image_files(ctx, result)

    files.append(
        {
            "path": result["manifest_path_relative"],
            "modality": "manifest",
            "bytes": None,
            "sha256": None,
            "self_describing": True,
        }
    )
    files.sort(key=lambda item: str(item.get("path") or ""))
    file_counts = {
        "snapshots": sum(1 for item in files if item.get("modality") == "snapshots"),
        "events": sum(1 for item in files if item.get("modality") == "events"),
        "active_regions": sum(
            1 for item in files if item.get("modality") == "active_regions"
        ),
        "telemetry": sum(1 for item in files if item.get("modality") == "telemetry"),
        "images": len(image_file_entries),
        "manifest": sum(1 for item in files if item.get("modality") == "manifest"),
        "total": len(files),
    }
    result["file_counts"] = file_counts
    telemetry_total = sum(len(rows) for rows in telemetry_rows.values())
    result["counts"] = {
        "files": len(files),
        "snapshot_files": file_counts["snapshots"],
        "event_rows": len(event_rows),
        "active_region_rows": len(active_region_rows),
        "telemetry_rows": telemetry_total,
        "telemetry_duplicate_points": duplicate_points,
        "telemetry_omitted_points": omitted_points,
        "image_files": len(image_file_entries),
        "coverage_gaps": len(coverage_gaps),
        "errors": len(errors),
    }
    result["coverage"]["summary"] = {
        "days_with_snapshot_file": sum(
            1 for day in days if coverage_days[day]["snapshot"]["written"]
        ),
        "days_with_event_data": sum(
            1 for day in days if coverage_days[day]["events"]["available"]
        ),
        "days_with_active_region_data": sum(
            1 for day in days if coverage_days[day]["active_regions"]["available"]
        ),
        "days_with_telemetry_rows": sum(
            1 for day in days if coverage_days[day]["telemetry"]["rows"] > 0
        ),
        "days_with_images": sum(
            1 for day in days if coverage_days[day]["images"]["written"] > 0
        ),
    }
    result["status"] = "partial" if errors or coverage_gaps else "ok"

    safe_result = _json_safe(result)
    manifest_data = _json_bytes(safe_result)
    _, manifest_error = _write_payload_file(
        workspace,
        bundle_relative / "bundle.json",
        manifest_data,
        modality="manifest",
    )
    if manifest_error is not None:
        safe_result["status"] = "error"
        safe_result["errors"].append(
            _copy_error(manifest_error, date=resolved_start, modality="manifest")
        )
        safe_result["counts"]["errors"] = len(safe_result["errors"])
    return _json_safe(safe_result)
