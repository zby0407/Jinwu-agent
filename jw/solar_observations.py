"""Agent-facing SolarMonitor observation snapshots and safe image materialization."""

from __future__ import annotations

import json
import math
import os
import re
import tempfile
import urllib.parse
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from jw.solarmonitor import (
    _FILE_RE,
    _SUB_RE,
    SOLARMONITOR_BASE,
    TELEMETRY_INSTRUMENTS,
    NotFoundError,
    _guess_media_type,
    date_path,
    fetch_asset,
    fetch_events,
    fetch_manifest,
    fetch_telemetry,
)

SNAPSHOT_SCHEMA_VERSION = "jw.solarmonitor.snapshot.v1"
MATERIALIZE_SCHEMA_VERSION = "jw.solarmonitor.materialize_images.v1"
MAX_MATERIALIZE_FILES = 12

_IMAGE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".gif")
_FLARE_CLASS_RE = re.compile(r"\b([ABCMX])(\d+(?:\.\d+)?)\b", re.IGNORECASE)
_OUTPUT_PART_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$")
_FETCH_EXCEPTIONS = (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError)

_KIND_ORDER = {
    "full_disk": 0,
    "coronal_hole": 1,
    "flare_probability": 2,
    "fits": 3,
    "thumbnail": 4,
    "full_disk_panel": 5,
    "region": 10,
    "region_thumbnail": 11,
    "region_probability": 12,
    "region_probability_thumbnail": 13,
    "region_panel": 14,
}

_KIND_ALIASES = {
    "fd": "full_disk",
    "full_disk": "full_disk",
    "ch": "coronal_hole",
    "chimera": "coronal_hole",
    "coronal_hole": "coronal_hole",
    "pr": "flare_probability",
    "probability": "flare_probability",
    "flare_probability": "flare_probability",
    "ar": "region",
    "region": "region",
    "observation": "region",
    "region_observation": "region",
    "ap": "region_probability",
    "region_probability": "region_probability",
    "fits": "fits",
}

_KIND_OUTPUT_DIRS = {
    "full_disk": "full-disk",
    "coronal_hole": "coronal-hole",
    "flare_probability": "flare-probability",
}


def _error(code: str, message: str, **extra: Any) -> dict[str, Any]:
    return {"code": code, "message": message, **extra}


def _json_safe(value: Any) -> Any:
    if value is None or isinstance(value, (str, bool, int)):
        return value
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, (list, tuple)):
        return [_json_safe(item) for item in value]
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    return str(value)


def _rows(value: Any) -> list[Any]:
    return value if isinstance(value, list) else []


def _table_section(value: Any) -> dict[str, Any]:
    rows = _rows(value)
    return {
        "available": isinstance(value, list),
        "count": len(rows),
        "rows": [_json_safe(row) for row in rows],
    }


def _empty_events(requested: bool) -> dict[str, Any]:
    return {
        "requested": requested,
        "available": False,
        "created": None,
        "count": 0,
        "counts_by_type": {},
        "max_flare_class": None,
        "max_flare": None,
        "source_url": None,
        "items": [],
        "error": None,
    }


def _empty_snapshot() -> dict[str, Any]:
    return {
        "schema_version": SNAPSHOT_SCHEMA_VERSION,
        "status": "error",
        "date": None,
        "utc_today": None,
        "has_data": False,
        "issue_time": None,
        "warning": None,
        "source_urls": {"manifest": None, "events": None, "telemetry": {}},
        "errors": [],
        "active_regions": {"available": False, "count": 0, "rows": []},
        "coronal_holes": {"available": False, "count": 0, "rows": []},
        "flare_forecast": {"available": False, "count": 0, "rows": []},
        "events": _empty_events(True),
        "asset_index": {"count": 0, "counts_by_kind": {}, "items": []},
        "telemetry": {
            "requested": [],
            "available_instruments": sorted(TELEMETRY_INSTRUMENTS),
            "items": {},
            "errors": [],
        },
    }


def _type_key(value: str) -> str:
    """Match SolarMonitor's four-letter instrument/five-digit band key shape."""
    return f"{value[:4]}_{value[5:10]}"


def _asset_record(
    date: str,
    *,
    kind: str,
    type_key: str,
    region: str | None,
    folder: str,
    sub: str,
    filename: str,
) -> dict[str, Any] | None:
    if folder not in {"pngs", "fits"}:
        return None
    if not type_key or not _SUB_RE.fullmatch(sub or ""):
        return None
    if not _FILE_RE.fullmatch(filename or "") or ".." in filename:
        return None
    quoted_sub = urllib.parse.quote(sub, safe="")
    quoted_file = urllib.parse.quote(filename, safe="")
    return {
        "kind": kind,
        "type": type_key,
        "region": region,
        "folder": folder,
        "sub": sub,
        "filename": filename,
        "api_path": (
            f"/api/solarmonitor/asset/{date}/{folder}/{quoted_sub}/{quoted_file}"
        ),
        "source_url": (
            f"{SOLARMONITOR_BASE}/data/{date_path(date)}/{folder}/"
            f"{quoted_sub}/{quoted_file}"
        ),
        "media_type": _guess_media_type(filename, None),
    }


def _add_mapping_assets(
    add: Any,
    mapping: Any,
    *,
    kind: str,
    region: str | None = None,
    folder: str = "pngs",
) -> None:
    if not isinstance(mapping, dict):
        return
    for raw_type, filename in mapping.items():
        if not isinstance(filename, str):
            continue
        type_key = str(raw_type)
        add(kind, type_key, region, folder, type_key[:4], filename)


def _add_panel_assets(
    add: Any,
    panels: Any,
    *,
    kind: str,
    region: str | None = None,
) -> None:
    if not isinstance(panels, dict):
        return
    for entries in panels.values():
        if not isinstance(entries, list):
            continue
        for panel in entries:
            if not isinstance(panel, dict) or panel.get("state") != "img":
                continue
            filename = panel.get("file")
            sub = panel.get("inst")
            type_key = str(panel.get("type") or "")
            if isinstance(filename, str) and isinstance(sub, str):
                add(kind, type_key, region, "pngs", sub, filename)


def _thumbnail_type(filename: str) -> str:
    return re.sub(
        r"_thumb(?:_small(?:60|140))?\.(?:png|jpe?g|gif)$",
        "",
        filename,
        flags=re.IGNORECASE,
    )


def build_asset_index(date: str, manifest: dict[str, Any]) -> dict[str, Any]:
    """Build a deterministic binary-free index of assets represented by a manifest."""
    records: list[dict[str, Any]] = []
    seen: set[tuple[str, str, str, str]] = set()

    def add(
        kind: str,
        type_key: str,
        region: str | None,
        folder: str,
        sub: str,
        filename: str,
    ) -> None:
        record = _asset_record(
            date,
            kind=kind,
            type_key=type_key,
            region=region,
            folder=folder,
            sub=sub,
            filename=filename,
        )
        if record is None:
            return
        identity = (folder, sub, filename, region or "")
        if identity in seen:
            return
        seen.add(identity)
        records.append(record)

    _add_mapping_assets(add, manifest.get("fd"), kind="full_disk")
    _add_mapping_assets(add, manifest.get("ch"), kind="coronal_hole")
    _add_mapping_assets(add, manifest.get("pr"), kind="flare_probability")
    _add_mapping_assets(add, manifest.get("fits"), kind="fits", folder="fits")

    thumbnails = manifest.get("thmb")
    if isinstance(thumbnails, list):
        for filename in thumbnails:
            if isinstance(filename, str):
                add(
                    "thumbnail",
                    _thumbnail_type(filename),
                    None,
                    "pngs",
                    "thmb",
                    filename,
                )

    _add_panel_assets(add, manifest.get("fd_panels"), kind="full_disk_panel")

    regions = manifest.get("regions")
    if isinstance(regions, dict):
        region_asset_kinds = (
            ("ar", "region"),
            ("ar_small", "region_thumbnail"),
            ("ap", "region_probability"),
            ("ap_small", "region_probability_thumbnail"),
        )
        for raw_region, assets in regions.items():
            if not isinstance(assets, dict):
                continue
            region = str(raw_region)
            for key, kind in region_asset_kinds:
                _add_mapping_assets(add, assets.get(key), kind=kind, region=region)
            _add_panel_assets(
                add,
                assets.get("panels"),
                kind="region_panel",
                region=region,
            )

    records.sort(
        key=lambda item: (
            _KIND_ORDER.get(str(item["kind"]), 99),
            str(item["type"]),
            str(item.get("region") or ""),
            str(item["filename"]),
        )
    )
    counts: dict[str, int] = {}
    for item in records:
        kind = str(item["kind"])
        counts[kind] = counts.get(kind, 0) + 1
    return {
        "count": len(records),
        "counts_by_kind": dict(sorted(counts.items())),
        "items": records,
    }


def _flare_score(letter: str, magnitude: float) -> tuple[int, float]:
    order = {"A": 0, "B": 1, "C": 2, "M": 3, "X": 4}
    return order[letter], magnitude


def _events_section(payload: dict[str, Any], requested: bool) -> dict[str, Any]:
    section = _empty_events(requested)
    if not requested:
        return section
    events = _rows(payload.get("events"))
    counts: dict[str, int] = {}
    best: dict[str, Any] | None = None
    best_score = (-1, 0.0)
    for event in events:
        if not isinstance(event, dict):
            continue
        event_type = str(event.get("type") or "UNKNOWN")
        counts[event_type] = counts.get(event_type, 0) + 1
        match = _FLARE_CLASS_RE.search(str(event.get("particulars") or ""))
        if match is None:
            continue
        letter = match.group(1).upper()
        magnitude = float(match.group(2))
        score = _flare_score(letter, magnitude)
        if score > best_score:
            best_score = score
            best = {
                "class": f"{letter}{match.group(2)}",
                "category": letter,
                "magnitude": magnitude,
                "event_id": event.get("event_id"),
                "type": event_type,
            }
    section.update(
        {
            "available": bool(payload.get("available")),
            "created": payload.get("created"),
            "count": len(events),
            "counts_by_type": dict(sorted(counts.items())),
            "max_flare_class": best["class"] if best else None,
            "max_flare": best,
            "source_url": payload.get("source_url"),
            "items": [_json_safe(event) for event in events],
        }
    )
    return section


def _iso_ms(ms: int | float) -> str:
    return (
        datetime.fromtimestamp(float(ms) / 1000, tz=UTC)
        .isoformat()
        .replace("+00:00", "Z")
    )


def _telemetry_summary(payload: dict[str, Any]) -> dict[str, Any]:
    live = payload.get("live") if isinstance(payload.get("live"), dict) else None
    raw_series = live.get("series") if live is not None else []
    series_rows = raw_series if isinstance(raw_series, list) else []
    point_counts: dict[str, int] = {}
    latest_values: dict[str, Any] = {}
    total_points = 0
    start_ms: int | float | None = None
    end_ms: int | float | None = None
    series_count = 0

    for index, series in enumerate(series_rows):
        if not isinstance(series, dict):
            continue
        series_count += 1
        series_id = str(series.get("id") or f"series_{index}")
        if series_id in point_counts:
            series_id = f"{series_id}:{index}"
        points = series.get("points")
        rows = points if isinstance(points, list) else []
        count = 0
        latest: tuple[int | float, int | float] | None = None
        for point in rows:
            if not isinstance(point, (list, tuple)) or len(point) < 2:
                continue
            stamp, value = point[0], point[1]
            if not isinstance(stamp, (int, float)) or not math.isfinite(stamp):
                continue
            count += 1
            start_ms = stamp if start_ms is None else min(start_ms, stamp)
            end_ms = stamp if end_ms is None else max(end_ms, stamp)
            if isinstance(value, (int, float)) and math.isfinite(value):
                if latest is None or stamp >= latest[0]:
                    latest = (stamp, value)
        point_counts[series_id] = count
        total_points += count
        if latest is not None:
            latest_values[series_id] = {
                "time_ms": latest[0],
                "time": _iso_ms(latest[0]),
                "value": latest[1],
            }

    time_range = {
        "start_ms": start_ms,
        "end_ms": end_ms,
        "start": _iso_ms(start_ms) if start_ms is not None else None,
        "end": _iso_ms(end_ms) if end_ms is not None else None,
    }
    archive_metadata = bool(payload.get("archive_plot_path"))
    live_available = live is not None
    return {
        "instrument": payload.get("instrument"),
        "label": payload.get("label"),
        "date": payload.get("date"),
        "is_recent": payload.get("is_recent"),
        "available": live_available or archive_metadata,
        "availability": {
            "live": live_available,
            "archive_plot_metadata": archive_metadata,
        },
        "scale": live.get("scale") if live else None,
        "unit": live.get("unit") if live else None,
        "secondary_unit": live.get("secondary_unit") if live else None,
        "series_count": series_count,
        "point_counts": point_counts,
        "total_points": total_points,
        "time_range": time_range,
        "latest_values": latest_values,
        "live_error": payload.get("live_error"),
        "live_source_url": live.get("source_url") if live else None,
        "archive_plot_path": payload.get("archive_plot_path"),
        "archive_source_url": payload.get("archive_source_url"),
        "external_live_url": payload.get("external_live_url"),
        "caption": payload.get("caption"),
    }


def _fetch_error_code(exc: BaseException, *, date_sensitive: bool = False) -> str:
    if date_sensitive and isinstance(exc, ValueError) and "date" in str(exc).lower():
        return "invalid_date"
    if isinstance(exc, NotFoundError):
        return "not_found"
    if isinstance(exc, ValueError):
        return "invalid_data"
    return "upstream_error"


def _exception_error(
    exc: BaseException, code: str, message: str, **extra: Any
) -> dict[str, Any]:
    detail = str(exc) or type(exc).__name__
    return _error(
        code,
        message,
        error_type=type(exc).__name__,
        detail=detail,
        **extra,
    )


def build_snapshot(
    date: str | None = None,
    include_events: bool = True,
    telemetry_instruments: list[str] | None = None,
) -> dict[str, Any]:
    """Compose cached SolarMonitor state into ``jw.solarmonitor.snapshot.v1``."""
    input_errors: list[dict[str, Any]] = []
    if date is not None and not isinstance(date, str):
        input_errors.append(
            _error("invalid_input", "date must be a string", field="date")
        )
    if not isinstance(include_events, bool):
        input_errors.append(
            _error(
                "invalid_input",
                "include_events must be a boolean",
                field="include_events",
            )
        )
    requested_instruments: list[str] = []
    if telemetry_instruments is not None:
        if not isinstance(telemetry_instruments, list) or any(
            not isinstance(item, str) or not item.strip()
            for item in telemetry_instruments
        ):
            input_errors.append(
                _error(
                    "invalid_input",
                    "telemetry_instruments must be a list of instrument strings",
                    field="telemetry_instruments",
                )
            )
        else:
            requested_instruments = list(dict.fromkeys(telemetry_instruments))
            unknown = [
                item
                for item in requested_instruments
                if item not in TELEMETRY_INSTRUMENTS
            ]
            for instrument in unknown:
                input_errors.append(
                    _error(
                        "unknown_telemetry_instrument",
                        f"unknown telemetry instrument: {instrument}",
                        field="telemetry_instruments",
                        instrument=instrument,
                        available_instruments=sorted(TELEMETRY_INSTRUMENTS),
                    )
                )
    if input_errors:
        snapshot = _empty_snapshot()
        snapshot["errors"] = input_errors
        snapshot["telemetry"]["requested"] = requested_instruments
        return _json_safe(snapshot)

    try:
        manifest = fetch_manifest(date or None, prewarm=False)
    except _FETCH_EXCEPTIONS as exc:
        snapshot = _empty_snapshot()
        snapshot["errors"] = [
            _exception_error(
                exc,
                _fetch_error_code(exc, date_sensitive=True),
                "SolarMonitor manifest could not be loaded",
                field="date" if isinstance(exc, ValueError) else None,
            )
        ]
        return _json_safe(snapshot)

    resolved = str(manifest.get("date") or "")
    errors: list[dict[str, Any]] = []
    events_section = _empty_events(include_events)
    if include_events:
        try:
            events_payload = fetch_events(resolved)
            events_section = _events_section(events_payload, True)
        except _FETCH_EXCEPTIONS as exc:
            error = _exception_error(
                exc,
                _fetch_error_code(exc),
                "SWPC edited events could not be loaded",
                section="events",
            )
            events_section["error"] = error
            errors.append(error)

    telemetry_items: dict[str, Any] = {}
    telemetry_errors: list[dict[str, Any]] = []
    telemetry_source_urls: dict[str, str] = {}
    for instrument in requested_instruments:
        try:
            payload = fetch_telemetry(instrument, resolved)
            telemetry_items[instrument] = _telemetry_summary(payload)
            if payload.get("archive_source_url"):
                telemetry_source_urls[instrument] = str(payload["archive_source_url"])
        except _FETCH_EXCEPTIONS as exc:
            error = _exception_error(
                exc,
                _fetch_error_code(exc),
                f"telemetry for {instrument} could not be loaded",
                section="telemetry",
                instrument=instrument,
            )
            telemetry_errors.append(error)
            telemetry_items[instrument] = {
                "instrument": instrument,
                "available": False,
                "availability": {"live": False, "archive_plot_metadata": False},
                "series_count": 0,
                "point_counts": {},
                "total_points": 0,
                "time_range": {
                    "start_ms": None,
                    "end_ms": None,
                    "start": None,
                    "end": None,
                },
                "latest_values": {},
                "error": error,
            }
    errors.extend(telemetry_errors)

    snapshot = _empty_snapshot()
    snapshot.update(
        {
            "status": "partial" if errors else "ok",
            "date": resolved,
            "utc_today": manifest.get("utc_today"),
            "has_data": bool(manifest.get("has_data")),
            "issue_time": _json_safe(manifest.get("issue_time")),
            "warning": manifest.get("warning"),
            "source_urls": {
                "manifest": manifest.get("source_url"),
                "events": events_section.get("source_url"),
                "telemetry": telemetry_source_urls,
            },
            "errors": errors,
            "active_regions": _table_section(manifest.get("ar_summary")),
            "coronal_holes": _table_section(manifest.get("ch_summary")),
            "flare_forecast": _table_section(manifest.get("forecast")),
            "events": events_section,
            "asset_index": build_asset_index(resolved, manifest),
            "telemetry": {
                "requested": requested_instruments,
                "available_instruments": sorted(TELEMETRY_INSTRUMENTS),
                "items": telemetry_items,
                "errors": telemetry_errors,
            },
        }
    )
    return _json_safe(snapshot)


def _validate_output_subdir(raw: str) -> Path:
    value = raw.strip()
    if not value:
        raise ValueError("output_subdir must not be empty")
    if value.startswith("/") or "\\" in value or "\x00" in value:
        raise ValueError("output_subdir must be a relative workspace path")
    parts = value.split("/")
    if any(
        part in {"", ".", ".."} or _OUTPUT_PART_RE.fullmatch(part) is None
        for part in parts
    ):
        raise ValueError("output_subdir contains an unsafe path component")
    return Path(*parts)


def _inside(root: Path, path: Path) -> bool:
    try:
        path.relative_to(root)
    except ValueError:
        return False
    return True


def _confined_path(workspace: Path, relative: Path) -> Path:
    if relative.is_absolute() or ".." in relative.parts:
        raise ValueError("path escapes the task workspace")
    candidate = (workspace / relative).resolve(strict=False)
    if not _inside(workspace, candidate):
        raise ValueError("path escapes the task workspace")
    return candidate


def _write_workspace_bytes(workspace: Path, relative: Path, data: bytes) -> Path:
    destination = _confined_path(workspace, relative)
    parent = destination.parent
    if not _inside(workspace, parent.resolve(strict=False)):
        raise ValueError("output directory escapes the task workspace")
    parent.mkdir(parents=True, exist_ok=True)
    resolved_parent = parent.resolve(strict=False)
    if not _inside(workspace, resolved_parent) or not resolved_parent.is_dir():
        raise ValueError("output directory escapes the task workspace")

    descriptor, temporary_name = tempfile.mkstemp(
        prefix=f".{destination.name}.", suffix=".tmp", dir=resolved_parent
    )
    temporary = Path(temporary_name)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, destination)
    finally:
        temporary.unlink(missing_ok=True)
    if not _inside(workspace, destination.resolve(strict=False)):
        raise ValueError("output file escapes the task workspace")
    return destination


def _safe_output_filename(filename: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", Path(filename).name)
    cleaned = cleaned[:128].strip(".")
    return cleaned or "observation-image"


def _find_region_key(regions: Any, query: str) -> str | None:
    if not isinstance(regions, dict):
        return None
    raw = query.strip()
    if raw in regions and raw.isdigit():
        return raw
    digits = re.sub(r"[^0-9]", "", raw)
    if not digits:
        return None
    for key in regions:
        key_text = str(key)
        if key_text.isdigit() and int(key_text) == int(digits):
            return key_text
    if len(digits) == 4:
        prefixed = f"1{digits}"
        if prefixed in regions:
            return prefixed
    return None


def _parse_image_spec(raw: str) -> tuple[str | None, str, dict[str, Any] | None]:
    if ":" not in raw:
        return None, raw.strip(), None
    prefix, type_part = raw.split(":", 1)
    normalized = prefix.strip().lower().replace("-", "_")
    kind = _KIND_ALIASES.get(normalized)
    type_name = type_part.strip()
    if kind is None or not type_name:
        return (
            None,
            type_name,
            _error(
                "invalid_image_type",
                f"unknown image kind prefix in {raw!r}",
                image_type=raw,
            ),
        )
    return kind, type_name, None


def _type_candidates(type_name: str) -> list[str]:
    raw = type_name.strip()
    lower = raw.lower()
    candidates = [raw, lower, _type_key(raw), _type_key(lower)]
    return list(dict.fromkeys(candidate for candidate in candidates if candidate))


def _select_image_asset(
    assets: list[dict[str, Any]],
    *,
    type_name: str,
    explicit_kind: str | None,
    region_key: str | None,
) -> dict[str, Any] | None:
    if explicit_kind == "fits":
        return None
    region_kinds = {"region", "region_probability"}
    if explicit_kind is not None:
        kinds = [explicit_kind]
    elif region_key is not None:
        kinds = ["region", "region_probability"]
    else:
        kinds = ["full_disk", "coronal_hole", "flare_probability"]
    candidates = _type_candidates(type_name)
    for kind in kinds:
        expected_region = region_key if kind in region_kinds else None
        if kind in region_kinds and region_key is None:
            continue
        for candidate in candidates:
            for asset in assets:
                if asset.get("kind") != kind or asset.get("type") != candidate:
                    continue
                if asset.get("region") != expected_region:
                    continue
                return asset
    return None


def _materialize_base(
    workspace_root: Path,
    output_subdir: str,
    requested_count: int,
) -> dict[str, Any]:
    return {
        "schema_version": MATERIALIZE_SCHEMA_VERSION,
        "status": "error",
        "date": None,
        "workspace": str(workspace_root),
        "output_dir": None,
        "output_dir_relative": None,
        "output_subdir": output_subdir,
        "cap": MAX_MATERIALIZE_FILES,
        "requested_count": requested_count,
        "file_count": 0,
        "files": [],
        "errors": [],
    }


def _finish_materialization(result: dict[str, Any]) -> dict[str, Any]:
    files = result["files"]
    errors = result["errors"]
    result["file_count"] = len(files)
    if files and errors:
        result["status"] = "partial"
    elif files:
        result["status"] = "ok"
    else:
        result["status"] = "error"
    return _json_safe(result)


def _materialize_input_error(
    errors: list[dict[str, Any]],
    workspace_root: Path,
    output_subdir: str,
    requested_count: int,
) -> dict[str, Any]:
    result = _materialize_base(workspace_root, output_subdir, requested_count)
    result["errors"] = errors
    return _finish_materialization(result)


def materialize_images(
    date: str | None,
    image_types: list[str],
    region: str = "",
    output_subdir: str = "solar_observations",
    workspace_root: Path | str = Path("."),
) -> dict[str, Any]:
    """Fetch selected manifest images and write them inside a task workspace."""
    workspace = Path(workspace_root).expanduser().resolve()
    requested_count = len(image_types) if isinstance(image_types, list) else 0
    input_errors: list[dict[str, Any]] = []
    if date is not None and not isinstance(date, str):
        input_errors.append(
            _error("invalid_input", "date must be a string", field="date")
        )
    if not isinstance(image_types, list) or not image_types:
        input_errors.append(
            _error(
                "invalid_input",
                "image_types must be a nonempty list of strings",
                field="image_types",
            )
        )
    elif any(not isinstance(item, str) or not item.strip() for item in image_types):
        input_errors.append(
            _error(
                "invalid_input",
                "image_types must contain only nonempty strings",
                field="image_types",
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
    if input_errors:
        return _materialize_input_error(
            input_errors, workspace, str(output_subdir), requested_count
        )

    try:
        output_relative = _validate_output_subdir(output_subdir)
        output_root = _confined_path(workspace, output_relative)
    except ValueError as exc:
        return _materialize_input_error(
            [_error("invalid_output_subdir", str(exc), field="output_subdir")],
            workspace,
            output_subdir,
            requested_count,
        )

    try:
        manifest = fetch_manifest(date or None, prewarm=False)
    except _FETCH_EXCEPTIONS as exc:
        result = _materialize_base(workspace, output_subdir, requested_count)
        result["errors"] = [
            _exception_error(
                exc,
                _fetch_error_code(exc, date_sensitive=True),
                "SolarMonitor manifest could not be loaded",
                field="date" if isinstance(exc, ValueError) else None,
            )
        ]
        return _finish_materialization(result)

    resolved = str(manifest.get("date") or "")
    result = _materialize_base(workspace, output_subdir, requested_count)
    result.update(
        {
            "date": resolved,
            "output_dir": str(output_root),
            "output_dir_relative": output_relative.as_posix(),
        }
    )
    errors: list[dict[str, Any]] = result["errors"]
    files: list[dict[str, Any]] = result["files"]

    region_key: str | None = None
    if region.strip():
        region_key = _find_region_key(manifest.get("regions"), region)
        if region_key is None:
            errors.append(
                _error(
                    "region_not_found",
                    f"region {region!r} is not present in the {resolved} manifest",
                    field="region",
                    region=region,
                )
            )
            return _finish_materialization(result)

    assets = build_asset_index(resolved, manifest)["items"]
    specs = list(dict.fromkeys(item.strip() for item in image_types))
    result["requested_count"] = len(specs)
    for spec in specs:
        explicit_kind, type_name, parse_error = _parse_image_spec(spec)
        if parse_error is not None:
            errors.append(parse_error)
            continue
        if explicit_kind == "fits":
            errors.append(
                _error(
                    "unsupported_asset_type",
                    "FITS assets are indexed but not materialized in this slice",
                    image_type=spec,
                )
            )
            continue
        asset = _select_image_asset(
            assets,
            type_name=type_name,
            explicit_kind=explicit_kind,
            region_key=region_key,
        )
        if asset is None:
            errors.append(
                _error(
                    "asset_unavailable",
                    f"no manifest image asset matches {spec!r}",
                    image_type=spec,
                    region=region_key,
                )
            )
            continue
        filename = str(asset["filename"])
        if not filename.lower().endswith(_IMAGE_EXTENSIONS):
            errors.append(
                _error(
                    "unsupported_asset_type",
                    "only PNG, JPG, and GIF image assets are materialized in this slice",
                    image_type=spec,
                    asset={key: asset[key] for key in ("kind", "type", "filename")},
                )
            )
            continue
        if len(files) >= MAX_MATERIALIZE_FILES:
            errors.append(
                _error(
                    "cap_exceeded",
                    f"at most {MAX_MATERIALIZE_FILES} files can be materialized per call",
                    image_type=spec,
                )
            )
            continue

        item_meta = {
            "image_type": spec,
            "kind": asset["kind"],
            "type": asset["type"],
            "region": asset.get("region"),
            "folder": asset["folder"],
            "sub": asset["sub"],
            "filename": filename,
            "api_path": asset["api_path"],
            "source_url": asset["source_url"],
        }
        try:
            fetched = fetch_asset(
                resolved,
                str(asset["folder"]),
                str(asset["sub"]),
                filename,
            )
            data = fetched.get("bytes")
            media_type = str(fetched.get("media_type") or "")
            if not isinstance(data, bytes):
                raise ValueError("asset payload did not contain bytes")
            if media_type not in {"image/png", "image/jpeg", "image/gif"}:
                raise ValueError(f"unsupported fetched media type: {media_type}")

            kind = str(asset["kind"])
            asset_region = asset.get("region")
            if isinstance(asset_region, str) and asset_region:
                mode = "probability" if kind == "region_probability" else "observations"
                relative = (
                    output_relative
                    / resolved
                    / "regions"
                    / asset_region
                    / mode
                    / _safe_output_filename(filename)
                )
            else:
                relative = (
                    output_relative
                    / resolved
                    / _KIND_OUTPUT_DIRS.get(kind, kind.replace("_", "-"))
                    / _safe_output_filename(filename)
                )
            destination = _write_workspace_bytes(workspace, relative, data)
            workspace_path = destination.relative_to(workspace).as_posix()
            files.append(
                {
                    "status": "ok",
                    **item_meta,
                    "workspace_path": workspace_path,
                    "absolute_path": str(destination),
                    "media_type": media_type,
                    "bytes": len(data),
                    "byte_count": len(data),
                }
            )
        except Exception as exc:
            if isinstance(exc, NotFoundError):
                code, message = "not_found", "asset is unavailable upstream"
            elif isinstance(exc, ValueError):
                code, message = "invalid_asset", "asset metadata or payload is invalid"
            elif isinstance(exc, OSError):
                code, message = (
                    "upstream_error",
                    "asset could not be fetched or written",
                )
            else:
                code, message = (
                    "materialization_error",
                    "asset could not be materialized",
                )
            errors.append(_exception_error(exc, code, message, **item_meta))
    return _finish_materialization(result)
