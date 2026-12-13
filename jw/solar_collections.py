"""Persistent solar observation bookmarks, structured annotations, and user datasets."""

from __future__ import annotations

import copy
import csv
import io
import json
import os
import re
import shutil
import threading
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal, TypedDict

SolarRecordType = Literal[
    "full_disk",
    "active_region",
    "coronal_hole",
    "swpc_event",
    "telemetry",
    "daily_snapshot",
]

SolarAnnotationCategory = Literal[
    "observation",
    "hypothesis",
    "anomaly",
    "measurement",
    "todo",
]

SOLAR_RECORD_TYPES: tuple[SolarRecordType, ...] = (
    "full_disk",
    "active_region",
    "coronal_hole",
    "swpc_event",
    "telemetry",
    "daily_snapshot",
)

SOLAR_ANNOTATION_CATEGORIES: tuple[SolarAnnotationCategory, ...] = (
    "observation",
    "hypothesis",
    "anomaly",
    "measurement",
    "todo",
)

DATASET_SCHEMA_VERSION = "jw.solar_user_dataset.v1"
ANNOTATIONS_SCHEMA_VERSION = "jw.solar_user_dataset_annotations.v1"

DATASET_FILES: dict[str, str] = {
    "manifest": "dataset.json",
    "records_jsonl": "records.jsonl",
    "records_csv": "records.csv",
    "annotations": "annotations.json",
    "readme": "README.md",
}

CSV_COLUMNS: tuple[str, ...] = (
    "id",
    "record_key",
    "record_type",
    "date",
    "title",
    "region",
    "instrument",
    "coronal_hole",
    "event_id",
    "note",
    "tags",
    "annotation_count",
    "annotations_summary",
    "metadata_json",
    "created_at",
    "updated_at",
)

_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_COMPACT_DATE_RE = re.compile(r"^(\d{4})-?(\d{2})-?(\d{2})$")
_LOCK = threading.RLock()


class SolarCollectionError(Exception):
    """Base error for solar collection storage and validation."""


class ValidationError(ValueError, SolarCollectionError):
    """Raised when input identifiers, schemas, or paths fail validation."""


class NotFoundError(LookupError, SolarCollectionError):
    """Raised when a requested bookmark, annotation, or dataset does not exist."""


class ConflictError(SolarCollectionError):
    """Raised when creating an entity with an already-existing explicit ID."""


class SolarAnnotation(TypedDict):
    id: str
    text: str
    category: str
    tags: list[str]
    created_at: str
    updated_at: str


class SolarObservationBookmark(TypedDict):
    id: str
    record_key: str
    record_type: str
    date: str
    title: str
    region: str | None
    instrument: str | None
    coronal_hole: str | None
    event_id: str | None
    asset: dict[str, Any] | None
    metadata: dict[str, Any]
    note: str
    tags: list[str]
    annotations: list[SolarAnnotation]
    created_at: str
    updated_at: str


class SolarDatasetDateRange(TypedDict):
    start: str | None
    end: str | None


class SolarDatasetFiles(TypedDict):
    manifest: str
    records_jsonl: str
    records_csv: str
    annotations: str
    readme: str


class SolarResearchDataset(TypedDict):
    id: str
    schema_version: str
    name: str
    description: str
    research_goal: str
    tags: list[str]
    bookmark_ids: list[str]
    record_count: int
    annotation_count: int
    date_range: SolarDatasetDateRange
    regions: list[str]
    record_type_counts: dict[str, int]
    dataset_dir: str
    files: SolarDatasetFiles
    created_at: str
    updated_at: str


class SolarResearchDatasetDetail(SolarResearchDataset):
    records: list[SolarObservationBookmark]


def data_dir() -> Path:
    """Resolve the active Jinwu data directory dynamically from ``$JW_DATA_DIR``."""
    override = (os.getenv("JW_DATA_DIR") or "").strip()
    base = Path(override).expanduser() if override else Path.home() / ".jw"
    return base.resolve()


def collections_dir() -> Path:
    return data_dir() / "solar_collections"


def bookmarks_index_path() -> Path:
    return collections_dir() / "bookmarks.json"


def datasets_index_path() -> Path:
    return collections_dir() / "datasets.json"


def datasets_root_dir() -> Path:
    return data_dir() / "solar_datasets"


def validate_id(value: Any, label: str = "id") -> str:
    """Validate an entity identifier against ``^[A-Za-z0-9_-]{1,64}$``."""
    if not isinstance(value, str) or not _ID_RE.fullmatch(value):
        raise ValidationError(f"invalid {label}: must match ^[A-Za-z0-9_-]{{1,64}}$")
    return value


def _ensure_contained(
    root: Path,
    candidate: Path,
    *,
    allow_equal: bool = False,
) -> Path:
    resolved_root = root.resolve()
    resolved_candidate = candidate.resolve()
    if not resolved_candidate.is_relative_to(resolved_root):
        raise ValidationError("path escapes allowed storage directory")
    if not allow_equal and resolved_candidate == resolved_root:
        raise ValidationError("path must point inside storage directory")
    return resolved_candidate


def dataset_dir_path(dataset_id: str) -> Path:
    clean_id = validate_id(dataset_id, "dataset_id")
    root = datasets_root_dir()
    return _ensure_contained(root, root / clean_id)


def _utc_now() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{uuid.uuid4().hex[:8]}.tmp")
    try:
        tmp.write_text(content, encoding="utf-8")
        tmp.replace(path)
    except Exception:
        tmp.unlink(missing_ok=True)
        raise


def _atomic_write_json(path: Path, payload: Any) -> None:
    _atomic_write_text(path, json.dumps(payload, ensure_ascii=False, indent=2) + "\n")


def _read_index(path: Path, key: str) -> list[dict[str, Any]]:
    if not path.is_file():
        return []
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        items = raw.get(key)
        if isinstance(items, list):
            return [copy.deepcopy(item) for item in items if isinstance(item, dict)]
    if isinstance(raw, list):
        return [copy.deepcopy(item) for item in raw if isinstance(item, dict)]
    raise SolarCollectionError(f"corrupt index file: {path}")


def _write_index(path: Path, key: str, items: list[dict[str, Any]]) -> None:
    _atomic_write_json(path, {key: items, "updated_at": _utc_now()})


def _normalize_req_str(value: Any, label: str) -> str:
    if not isinstance(value, str):
        raise ValidationError(f"{label} must be a non-empty string")
    cleaned = value.strip()
    if not cleaned:
        raise ValidationError(f"{label} must be a non-empty string")
    if "\x00" in cleaned:
        raise ValidationError(f"{label} contains null byte")
    return cleaned


def _normalize_opt_str(value: Any, label: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise ValidationError(f"{label} must be a string or null")
    cleaned = value.strip()
    if "\x00" in cleaned:
        raise ValidationError(f"{label} contains null byte")
    return cleaned or None


def _normalize_note(value: Any, label: str = "note") -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise ValidationError(f"{label} must be a string")
    if "\x00" in value:
        raise ValidationError(f"{label} contains null byte")
    return value.strip()


def _normalize_tags(value: Any, label: str = "tags") -> list[str]:
    if value is None:
        return []
    if not isinstance(value, (list, tuple)):
        raise ValidationError(f"{label} must be a list of strings")
    seen: set[str] = set()
    result: list[str] = []
    for item in value:
        if not isinstance(item, str):
            raise ValidationError(f"each entry in {label} must be a string")
        cleaned = item.strip()
        if cleaned and cleaned not in seen:
            seen.add(cleaned)
            result.append(cleaned)
    return result


def _merge_tags(existing: list[str], incoming: list[str]) -> list[str]:
    seen = set(existing)
    merged = list(existing)
    for tag in incoming:
        if tag not in seen:
            seen.add(tag)
            merged.append(tag)
    return merged


def _normalize_dict(
    value: Any,
    label: str,
    *,
    allow_none: bool = False,
) -> dict[str, Any] | None:
    if value is None:
        if allow_none:
            return None
        return {}
    if not isinstance(value, dict):
        raise ValidationError(f"{label} must be an object")
    return copy.deepcopy(value)


def _normalize_id_list(value: Any, label: str) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, (list, tuple)):
        raise ValidationError(f"{label} must be a list of IDs")
    seen: set[str] = set()
    result: list[str] = []
    for item in value:
        clean_id = validate_id(item, label)
        if clean_id not in seen:
            seen.add(clean_id)
            result.append(clean_id)
    return result


def _compact_date_if_possible(value: str) -> str:
    match = _COMPACT_DATE_RE.fullmatch(value.strip())
    if not match:
        return value.strip()
    return f"{match.group(1)}{match.group(2)}{match.group(3)}"


def canonical_record_key(
    *,
    record_type: str,
    date: str,
    region: str | None = None,
    instrument: str | None = None,
    coronal_hole: str | None = None,
    event_id: str | None = None,
    record_key: str | None = None,
) -> str:
    """Validate record type/date and compute or normalize ``record_key``."""
    if record_type not in SOLAR_RECORD_TYPES:
        allowed = ", ".join(SOLAR_RECORD_TYPES)
        raise ValidationError(
            f"invalid record_type {record_type!r}; expected one of: {allowed}"
        )
    raw_date = _normalize_req_str(date, "date")
    clean_date = _compact_date_if_possible(raw_date)

    if record_key is not None:
        if not isinstance(record_key, str):
            raise ValidationError("record_key must be a string")
        cleaned_key = record_key.strip()
        if "\x00" in cleaned_key or "\n" in cleaned_key or "\r" in cleaned_key:
            raise ValidationError("record_key contains invalid control characters")
        if cleaned_key:
            prefix = f"{record_type}:{raw_date}:"
            if cleaned_key.startswith(prefix):
                return f"{record_type}:{clean_date}:{cleaned_key.removeprefix(prefix)}"
            return cleaned_key

    if record_type == "full_disk":
        if not instrument:
            raise ValidationError(
                "instrument is required to build full_disk record_key"
            )
        return f"full_disk:{clean_date}:{instrument}"
    if record_type == "active_region":
        if not region:
            raise ValidationError(
                "region is required to build active_region record_key"
            )
        return f"active_region:{clean_date}:{region}:{instrument or 'summary'}"
    if record_type == "coronal_hole":
        if not coronal_hole:
            raise ValidationError(
                "coronal_hole is required to build coronal_hole record_key"
            )
        return f"coronal_hole:{clean_date}:{coronal_hole}"
    if record_type == "swpc_event":
        if not event_id:
            raise ValidationError("event_id is required to build swpc_event record_key")
        return f"swpc_event:{clean_date}:{event_id}"
    if record_type == "telemetry":
        if not instrument:
            raise ValidationError(
                "instrument is required to build telemetry record_key"
            )
        return f"telemetry:{clean_date}:{instrument}"
    return f"daily_snapshot:{clean_date}:all"


def _default_title(
    *,
    record_type: str,
    date: str,
    region: str | None,
    instrument: str | None,
    coronal_hole: str | None,
    event_id: str | None,
    record_key: str,
) -> str:
    if record_type == "active_region" and region:
        suffix = f" ({instrument})" if instrument else ""
        return f"AR {region} on {date}{suffix}"
    if record_type == "full_disk" and instrument:
        return f"Full Disk {instrument} on {date}"
    if record_type == "coronal_hole" and coronal_hole:
        return f"Coronal Hole {coronal_hole} on {date}"
    if record_type == "swpc_event" and event_id:
        return f"SWPC Event {event_id} on {date}"
    if record_type == "telemetry" and instrument:
        return f"Telemetry {instrument} on {date}"
    if record_type == "daily_snapshot":
        return f"Daily Solar Snapshot on {date}"
    return record_key


def _sort_bookmarks(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return sorted(
        items,
        key=lambda item: (
            str(item.get("updated_at") or ""),
            str(item.get("created_at") or ""),
            str(item.get("id") or ""),
        ),
        reverse=True,
    )


def _matches_bookmark_filters(
    item: dict[str, Any],
    *,
    date: str | None = None,
    record_type: str | None = None,
    region: str | None = None,
    tag: str | None = None,
    q: str | None = None,
) -> bool:
    if date:
        q_date = date.strip()
        b_date = str(item.get("date") or "").strip()
        if b_date != q_date and _compact_date_if_possible(
            b_date
        ) != _compact_date_if_possible(q_date):
            return False
    if record_type:
        if str(item.get("record_type") or "") != record_type.strip():
            return False
    if region:
        q_region = region.strip().lower()
        b_region = str(item.get("region") or "").strip().lower()
        if b_region != q_region:
            return False
    if tag:
        q_tag = tag.strip()
        tags = [str(t) for t in (item.get("tags") or [])]
        if q_tag not in tags:
            return False
    if q:
        needle = q.strip().lower()
        if needle:
            haystacks = [
                str(item.get("title") or ""),
                str(item.get("note") or ""),
                str(item.get("record_key") or ""),
                str(item.get("record_type") or ""),
                str(item.get("date") or ""),
                str(item.get("region") or ""),
                str(item.get("instrument") or ""),
                str(item.get("coronal_hole") or ""),
                str(item.get("event_id") or ""),
                " ".join(str(t) for t in (item.get("tags") or [])),
            ]
            for ann in item.get("annotations") or []:
                if isinstance(ann, dict):
                    haystacks.append(str(ann.get("text") or ""))
                    haystacks.append(str(ann.get("category") or ""))
                    haystacks.append(" ".join(str(t) for t in (ann.get("tags") or [])))
            combined = "\n".join(haystacks).lower()
            if needle not in combined:
                return False
    return True


def list_bookmarks(
    *,
    date: str | None = None,
    record_type: str | None = None,
    region: str | None = None,
    tag: str | None = None,
    q: str | None = None,
) -> list[SolarObservationBookmark]:
    """List saved solar observation bookmarks matching optional filters."""
    with _LOCK:
        items = _read_index(bookmarks_index_path(), "bookmarks")
    filtered = [
        item
        for item in items
        if _matches_bookmark_filters(
            item,
            date=date,
            record_type=record_type,
            region=region,
            tag=tag,
            q=q,
        )
    ]
    return _sort_bookmarks(filtered)  # type: ignore[return-value]


def get_bookmark(bookmark_id: str) -> SolarObservationBookmark:
    """Fetch a single bookmark by ID."""
    clean_id = validate_id(bookmark_id, "bookmark_id")
    with _LOCK:
        items = _read_index(bookmarks_index_path(), "bookmarks")
    for item in items:
        if item.get("id") == clean_id:
            return item  # type: ignore[return-value]
    raise NotFoundError(f"bookmark not found: {clean_id}")


def upsert_bookmark(
    payload: dict[str, Any],
) -> tuple[bool, SolarObservationBookmark]:
    """Create or upsert a solar observation bookmark keyed by ``record_key``."""
    if not isinstance(payload, dict):
        raise ValidationError("bookmark payload must be an object")

    record_type = _normalize_req_str(payload.get("record_type"), "record_type")
    date = _normalize_req_str(payload.get("date"), "date")
    region = _normalize_opt_str(payload.get("region"), "region")
    instrument = _normalize_opt_str(payload.get("instrument"), "instrument")
    coronal_hole = _normalize_opt_str(payload.get("coronal_hole"), "coronal_hole")
    event_id = _normalize_opt_str(payload.get("event_id"), "event_id")
    key = canonical_record_key(
        record_type=record_type,
        date=date,
        region=region,
        instrument=instrument,
        coronal_hole=coronal_hole,
        event_id=event_id,
        record_key=payload.get("record_key"),
    )

    raw_title = _normalize_opt_str(payload.get("title"), "title")
    note = _normalize_note(payload.get("note"), "note")
    tags = _normalize_tags(payload.get("tags"), "tags")
    metadata = _normalize_dict(payload.get("metadata"), "metadata") or {}
    asset = _normalize_dict(payload.get("asset"), "asset", allow_none=True)

    now = _utc_now()
    with _LOCK:
        path = bookmarks_index_path()
        items = _read_index(path, "bookmarks")
        existing_idx = next(
            (idx for idx, item in enumerate(items) if item.get("record_key") == key),
            None,
        )

        if existing_idx is not None:
            existing = copy.deepcopy(items[existing_idx])
            existing["tags"] = _merge_tags(
                _normalize_tags(existing.get("tags"), "tags"),
                tags,
            )
            if note:
                existing["note"] = note
            if metadata:
                existing["metadata"] = {
                    **(existing.get("metadata") or {}),
                    **metadata,
                }
            if asset is not None:
                existing_asset = existing.get("asset")
                if isinstance(existing_asset, dict):
                    existing["asset"] = {**existing_asset, **asset}
                else:
                    existing["asset"] = asset
            if raw_title:
                existing["title"] = raw_title
            if region is not None:
                existing["region"] = region
            if instrument is not None:
                existing["instrument"] = instrument
            if coronal_hole is not None:
                existing["coronal_hole"] = coronal_hole
            if event_id is not None:
                existing["event_id"] = event_id
            existing["updated_at"] = now
            items[existing_idx] = existing
            _write_index(path, "bookmarks", items)
            return False, copy.deepcopy(existing)  # type: ignore[return-value]

        explicit_id = payload.get("id")
        if explicit_id is not None:
            bookmark_id = validate_id(explicit_id, "id")
            if any(item.get("id") == bookmark_id for item in items):
                raise ConflictError(f"bookmark id already exists: {bookmark_id}")
        else:
            bookmark_id = f"bm_{uuid.uuid4().hex[:12]}"

        title = raw_title or _default_title(
            record_type=record_type,
            date=date,
            region=region,
            instrument=instrument,
            coronal_hole=coronal_hole,
            event_id=event_id,
            record_key=key,
        )
        bookmark: SolarObservationBookmark = {
            "id": bookmark_id,
            "record_key": key,
            "record_type": record_type,
            "date": date,
            "title": title,
            "region": region,
            "instrument": instrument,
            "coronal_hole": coronal_hole,
            "event_id": event_id,
            "asset": asset,
            "metadata": metadata,
            "note": note,
            "tags": tags,
            "annotations": [],
            "created_at": now,
            "updated_at": now,
        }
        items.append(dict(bookmark))
        _write_index(path, "bookmarks", items)
        return True, copy.deepcopy(bookmark)


def update_bookmark(
    bookmark_id: str,
    payload: dict[str, Any],
) -> SolarObservationBookmark:
    """Patch mutable fields (``title``, ``note``, ``tags``, ``metadata``, ``asset``)."""
    clean_id = validate_id(bookmark_id, "bookmark_id")
    if not isinstance(payload, dict):
        raise ValidationError("patch payload must be an object")

    with _LOCK:
        path = bookmarks_index_path()
        items = _read_index(path, "bookmarks")
        idx = next(
            (i for i, item in enumerate(items) if item.get("id") == clean_id),
            None,
        )
        if idx is None:
            raise NotFoundError(f"bookmark not found: {clean_id}")

        bookmark = copy.deepcopy(items[idx])
        if "title" in payload:
            bookmark["title"] = _normalize_req_str(payload["title"], "title")
        if "note" in payload:
            bookmark["note"] = _normalize_note(payload["note"], "note")
        if "tags" in payload:
            bookmark["tags"] = _normalize_tags(payload["tags"], "tags")
        if "metadata" in payload:
            bookmark["metadata"] = (
                _normalize_dict(payload["metadata"], "metadata") or {}
            )
        if "asset" in payload:
            bookmark["asset"] = _normalize_dict(
                payload["asset"], "asset", allow_none=True
            )
        bookmark["updated_at"] = _utc_now()
        items[idx] = bookmark
        _write_index(path, "bookmarks", items)
        return copy.deepcopy(bookmark)  # type: ignore[return-value]


def delete_bookmark(bookmark_id: str) -> bool:
    """Remove a bookmark from ``bookmarks.json`` without touching dataset snapshots."""
    clean_id = validate_id(bookmark_id, "bookmark_id")
    with _LOCK:
        path = bookmarks_index_path()
        items = _read_index(path, "bookmarks")
        remaining = [item for item in items if item.get("id") != clean_id]
        if len(remaining) == len(items):
            raise NotFoundError(f"bookmark not found: {clean_id}")
        _write_index(path, "bookmarks", remaining)
    return True


def _validate_annotation_category(value: Any) -> str:
    if value is None:
        return "observation"
    if not isinstance(value, str) or value not in SOLAR_ANNOTATION_CATEGORIES:
        allowed = ", ".join(SOLAR_ANNOTATION_CATEGORIES)
        raise ValidationError(
            f"invalid annotation category {value!r}; expected one of: {allowed}"
        )
    return value


def add_annotation(
    bookmark_id: str,
    payload: dict[str, Any],
) -> tuple[SolarAnnotation, SolarObservationBookmark]:
    """Attach a structured annotation to an existing bookmark."""
    clean_bookmark_id = validate_id(bookmark_id, "bookmark_id")
    if not isinstance(payload, dict):
        raise ValidationError("annotation payload must be an object")

    text = _normalize_req_str(payload.get("text"), "text")
    category = _validate_annotation_category(payload.get("category"))
    tags = _normalize_tags(payload.get("tags"), "tags")
    now = _utc_now()

    with _LOCK:
        path = bookmarks_index_path()
        items = _read_index(path, "bookmarks")
        idx = next(
            (i for i, item in enumerate(items) if item.get("id") == clean_bookmark_id),
            None,
        )
        if idx is None:
            raise NotFoundError(f"bookmark not found: {clean_bookmark_id}")

        bookmark = copy.deepcopy(items[idx])
        annotations = list(bookmark.get("annotations") or [])
        explicit_id = payload.get("id")
        if explicit_id is not None:
            ann_id = validate_id(explicit_id, "annotation_id")
            if any(isinstance(a, dict) and a.get("id") == ann_id for a in annotations):
                raise ConflictError(f"annotation id already exists: {ann_id}")
        else:
            ann_id = f"ann_{uuid.uuid4().hex[:12]}"

        annotation: SolarAnnotation = {
            "id": ann_id,
            "text": text,
            "category": category,
            "tags": tags,
            "created_at": now,
            "updated_at": now,
        }
        annotations.append(dict(annotation))
        bookmark["annotations"] = annotations
        bookmark["updated_at"] = now
        items[idx] = bookmark
        _write_index(path, "bookmarks", items)
        return copy.deepcopy(annotation), copy.deepcopy(bookmark)  # type: ignore[return-value]


def update_annotation(
    bookmark_id: str,
    annotation_id: str,
    payload: dict[str, Any],
) -> tuple[SolarAnnotation, SolarObservationBookmark]:
    """Update ``text``, ``category``, or ``tags`` on an existing annotation."""
    clean_bookmark_id = validate_id(bookmark_id, "bookmark_id")
    clean_annotation_id = validate_id(annotation_id, "annotation_id")
    if not isinstance(payload, dict):
        raise ValidationError("annotation patch payload must be an object")

    with _LOCK:
        path = bookmarks_index_path()
        items = _read_index(path, "bookmarks")
        b_idx = next(
            (i for i, item in enumerate(items) if item.get("id") == clean_bookmark_id),
            None,
        )
        if b_idx is None:
            raise NotFoundError(f"bookmark not found: {clean_bookmark_id}")

        bookmark = copy.deepcopy(items[b_idx])
        annotations = list(bookmark.get("annotations") or [])
        a_idx = next(
            (
                i
                for i, ann in enumerate(annotations)
                if isinstance(ann, dict) and ann.get("id") == clean_annotation_id
            ),
            None,
        )
        if a_idx is None:
            raise NotFoundError(f"annotation not found: {clean_annotation_id}")

        ann = copy.deepcopy(annotations[a_idx])
        if "text" in payload:
            ann["text"] = _normalize_req_str(payload["text"], "text")
        if "category" in payload:
            ann["category"] = _validate_annotation_category(payload["category"])
        if "tags" in payload:
            ann["tags"] = _normalize_tags(payload["tags"], "tags")
        now = _utc_now()
        ann["updated_at"] = now
        annotations[a_idx] = ann
        bookmark["annotations"] = annotations
        bookmark["updated_at"] = now
        items[b_idx] = bookmark
        _write_index(path, "bookmarks", items)
        return copy.deepcopy(ann), copy.deepcopy(bookmark)  # type: ignore[return-value]


def delete_annotation(
    bookmark_id: str,
    annotation_id: str,
) -> SolarObservationBookmark:
    """Delete an annotation from a bookmark."""
    clean_bookmark_id = validate_id(bookmark_id, "bookmark_id")
    clean_annotation_id = validate_id(annotation_id, "annotation_id")

    with _LOCK:
        path = bookmarks_index_path()
        items = _read_index(path, "bookmarks")
        b_idx = next(
            (i for i, item in enumerate(items) if item.get("id") == clean_bookmark_id),
            None,
        )
        if b_idx is None:
            raise NotFoundError(f"bookmark not found: {clean_bookmark_id}")

        bookmark = copy.deepcopy(items[b_idx])
        annotations = list(bookmark.get("annotations") or [])
        remaining = [
            ann
            for ann in annotations
            if not (isinstance(ann, dict) and ann.get("id") == clean_annotation_id)
        ]
        if len(remaining) == len(annotations):
            raise NotFoundError(f"annotation not found: {clean_annotation_id}")

        bookmark["annotations"] = remaining
        bookmark["updated_at"] = _utc_now()
        items[b_idx] = bookmark
        _write_index(path, "bookmarks", items)
        return copy.deepcopy(bookmark)  # type: ignore[return-value]


def _compute_dataset_stats(
    records: list[dict[str, Any]],
) -> tuple[
    int,
    SolarDatasetDateRange,
    list[str],
    dict[str, int],
]:
    annotation_count = 0
    date_pairs: list[tuple[str, str]] = []
    regions_set: set[str] = set()
    type_counts: dict[str, int] = {}

    for rec in records:
        anns = rec.get("annotations")
        if isinstance(anns, list):
            annotation_count += len(anns)
        date_val = str(rec.get("date") or "").strip()
        if date_val:
            date_pairs.append((_compact_date_if_possible(date_val), date_val))
        reg = rec.get("region")
        if isinstance(reg, str) and reg.strip():
            regions_set.add(reg.strip())
        rtype = str(rec.get("record_type") or "").strip()
        if rtype:
            type_counts[rtype] = type_counts.get(rtype, 0) + 1

    if date_pairs:
        date_pairs.sort(key=lambda pair: (pair[0], pair[1]))
        date_range: SolarDatasetDateRange = {
            "start": date_pairs[0][1],
            "end": date_pairs[-1][1],
        }
    else:
        date_range = {"start": None, "end": None}

    return (
        annotation_count,
        date_range,
        sorted(regions_set),
        dict(sorted(type_counts.items())),
    )


def _render_records_jsonl(records: list[dict[str, Any]]) -> str:
    if not records:
        return ""
    return "".join(json.dumps(rec, ensure_ascii=False) + "\n" for rec in records)


def _render_records_csv(records: list[dict[str, Any]]) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(CSV_COLUMNS)
    for rec in records:
        anns = [a for a in (rec.get("annotations") or []) if isinstance(a, dict)]
        ann_summary = " | ".join(
            f"[{a.get('category', 'observation')}] {a.get('text', '')}" for a in anns
        )
        tags_str = ", ".join(str(t) for t in (rec.get("tags") or []))
        metadata_json = json.dumps(
            rec.get("metadata") or {},
            ensure_ascii=False,
            sort_keys=True,
        )
        writer.writerow(
            [
                rec.get("id") or "",
                rec.get("record_key") or "",
                rec.get("record_type") or "",
                rec.get("date") or "",
                rec.get("title") or "",
                rec.get("region") or "",
                rec.get("instrument") or "",
                rec.get("coronal_hole") or "",
                rec.get("event_id") or "",
                rec.get("note") or "",
                tags_str,
                len(anns),
                ann_summary,
                metadata_json,
                rec.get("created_at") or "",
                rec.get("updated_at") or "",
            ]
        )
    return buf.getvalue()


def _build_annotations_index(
    detail: SolarResearchDatasetDetail,
) -> dict[str, Any]:
    entries: list[dict[str, Any]] = []
    category_counts: dict[str, int] = {}
    for rec in detail["records"]:
        for ann in rec.get("annotations") or []:
            if not isinstance(ann, dict):
                continue
            category = str(ann.get("category") or "observation")
            category_counts[category] = category_counts.get(category, 0) + 1
            entries.append(
                {
                    "id": ann.get("id"),
                    "bookmark_id": rec.get("id"),
                    "record_key": rec.get("record_key"),
                    "record_type": rec.get("record_type"),
                    "date": rec.get("date"),
                    "region": rec.get("region"),
                    "instrument": rec.get("instrument"),
                    "category": category,
                    "text": ann.get("text") or "",
                    "tags": list(ann.get("tags") or []),
                    "created_at": ann.get("created_at"),
                    "updated_at": ann.get("updated_at"),
                }
            )
    return {
        "schema_version": ANNOTATIONS_SCHEMA_VERSION,
        "dataset_id": detail["id"],
        "dataset_name": detail["name"],
        "total_annotations": len(entries),
        "category_counts": dict(sorted(category_counts.items())),
        "annotations": entries,
    }


def _render_readme(detail: SolarResearchDatasetDetail) -> str:
    start = detail["date_range"]["start"] or "N/A"
    end = detail["date_range"]["end"] or "N/A"
    regions_str = ", ".join(detail["regions"]) if detail["regions"] else "None"
    tags_str = ", ".join(detail["tags"]) if detail["tags"] else "None"

    lines: list[str] = [
        f"# {detail['name']}",
        "",
        f"- **Dataset ID**: `{detail['id']}`",
        f"- **Schema Version**: `{detail['schema_version']}`",
        f"- **Date Range**: `{start}` to `{end}`",
        f"- **Records**: {detail['record_count']}",
        f"- **Annotations**: {detail['annotation_count']}",
        f"- **Regions**: {regions_str}",
        f"- **Tags**: {tags_str}",
        f"- **Updated At**: `{detail['updated_at']}`",
        "",
        "## Research Goal",
        "",
        detail["research_goal"] or "_No research goal specified._",
        "",
        "## Description",
        "",
        detail["description"] or "_No description provided._",
        "",
        "## Record Type Counts",
        "",
    ]

    if detail["record_type_counts"]:
        for rtype, count in detail["record_type_counts"].items():
            lines.append(f"- `{rtype}`: {count}")
    else:
        lines.append("- _No records._")

    lines.extend(["", "## Records & Annotations Overview", ""])
    if not detail["records"]:
        lines.append("_No observation records in this dataset._")
    else:
        for idx, rec in enumerate(detail["records"], start=1):
            lines.append(
                f"### {idx}. {rec.get('title') or rec.get('record_key')} (`{rec.get('record_key')}`)"
            )
            lines.append("")
            meta_parts = [
                f"Type: `{rec.get('record_type')}`",
                f"Date: `{rec.get('date')}`",
            ]
            if rec.get("region"):
                meta_parts.append(f"Region: `{rec['region']}`")
            if rec.get("instrument"):
                meta_parts.append(f"Instrument: `{rec['instrument']}`")
            if rec.get("coronal_hole"):
                meta_parts.append(f"Coronal Hole: `{rec['coronal_hole']}`")
            if rec.get("event_id"):
                meta_parts.append(f"Event ID: `{rec['event_id']}`")
            lines.append("- " + " | ".join(meta_parts))
            if rec.get("tags"):
                lines.append("- Tags: " + ", ".join(f"`{t}`" for t in rec["tags"]))
            if rec.get("note"):
                lines.append(f"- Note: {rec['note']}")
            anns = [a for a in (rec.get("annotations") or []) if isinstance(a, dict)]
            if anns:
                lines.append(f"- Annotations ({len(anns)}):")
                for ann in anns:
                    ann_tags = f" ({', '.join(ann['tags'])})" if ann.get("tags") else ""
                    lines.append(
                        f"  - `[{ann.get('category', 'observation')}]` {ann.get('text', '')}{ann_tags}"
                    )
            lines.append("")

    return "\n".join(lines).rstrip() + "\n"


def _materialize_dataset(detail: SolarResearchDatasetDetail) -> None:
    ds_dir = dataset_dir_path(detail["id"])
    ds_dir.mkdir(parents=True, exist_ok=True)
    detail["dataset_dir"] = str(ds_dir)

    manifest_path = _ensure_contained(ds_dir, ds_dir / DATASET_FILES["manifest"])
    jsonl_path = _ensure_contained(ds_dir, ds_dir / DATASET_FILES["records_jsonl"])
    csv_path = _ensure_contained(ds_dir, ds_dir / DATASET_FILES["records_csv"])
    annotations_path = _ensure_contained(ds_dir, ds_dir / DATASET_FILES["annotations"])
    readme_path = _ensure_contained(ds_dir, ds_dir / DATASET_FILES["readme"])

    _atomic_write_json(manifest_path, detail)
    _atomic_write_text(jsonl_path, _render_records_jsonl(detail["records"]))
    _atomic_write_text(csv_path, _render_records_csv(detail["records"]))
    _atomic_write_json(annotations_path, _build_annotations_index(detail))
    _atomic_write_text(readme_path, _render_readme(detail))


def _dataset_summary_from_detail(
    detail: SolarResearchDatasetDetail,
) -> SolarResearchDataset:
    summary = copy.deepcopy(dict(detail))
    summary.pop("records", None)
    return summary  # type: ignore[return-value]


def _build_dataset_detail(
    *,
    dataset_id: str,
    name: str,
    description: str,
    research_goal: str,
    tags: list[str],
    records: list[dict[str, Any]],
    created_at: str,
    updated_at: str,
) -> SolarResearchDatasetDetail:
    ds_dir = dataset_dir_path(dataset_id)
    ann_count, date_range, regions, type_counts = _compute_dataset_stats(records)
    copied_records = [copy.deepcopy(rec) for rec in records]
    bookmark_ids = [str(rec["id"]) for rec in copied_records]

    return {
        "id": dataset_id,
        "schema_version": DATASET_SCHEMA_VERSION,
        "name": name,
        "description": description,
        "research_goal": research_goal,
        "tags": list(tags),
        "bookmark_ids": bookmark_ids,
        "record_count": len(copied_records),
        "annotation_count": ann_count,
        "date_range": date_range,
        "regions": regions,
        "record_type_counts": type_counts,
        "dataset_dir": str(ds_dir),
        "files": dict(DATASET_FILES),  # type: ignore[typeddict-item]
        "created_at": created_at,
        "updated_at": updated_at,
        "records": copied_records,  # type: ignore[typeddict-item]
    }


def _matches_dataset_filters(
    item: dict[str, Any],
    *,
    tag: str | None = None,
    q: str | None = None,
) -> bool:
    if tag:
        q_tag = tag.strip()
        if q_tag not in [str(t) for t in (item.get("tags") or [])]:
            return False
    if q:
        needle = q.strip().lower()
        if needle:
            haystack = "\n".join(
                [
                    str(item.get("id") or ""),
                    str(item.get("name") or ""),
                    str(item.get("description") or ""),
                    str(item.get("research_goal") or ""),
                    " ".join(str(t) for t in (item.get("tags") or [])),
                    " ".join(str(r) for r in (item.get("regions") or [])),
                ]
            ).lower()
            if needle not in haystack:
                return False
    return True


def list_datasets(
    *,
    tag: str | None = None,
    q: str | None = None,
) -> list[SolarResearchDataset]:
    """List user solar research dataset summaries."""
    with _LOCK:
        items = _read_index(datasets_index_path(), "datasets")
    filtered = [item for item in items if _matches_dataset_filters(item, tag=tag, q=q)]
    return sorted(
        filtered,
        key=lambda item: (
            str(item.get("updated_at") or ""),
            str(item.get("created_at") or ""),
            str(item.get("id") or ""),
        ),
        reverse=True,
    )  # type: ignore[return-value]


def _load_dataset_detail_unlocked(dataset_id: str) -> SolarResearchDatasetDetail:
    clean_id = validate_id(dataset_id, "dataset_id")
    datasets = _read_index(datasets_index_path(), "datasets")
    summary = next((d for d in datasets if d.get("id") == clean_id), None)
    if summary is None:
        raise NotFoundError(f"dataset not found: {clean_id}")

    ds_dir = dataset_dir_path(clean_id)
    manifest_path = _ensure_contained(ds_dir, ds_dir / DATASET_FILES["manifest"])
    if manifest_path.is_file():
        raw = json.loads(manifest_path.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return copy.deepcopy(raw)  # type: ignore[return-value]

    # Fallback if manifest missing on disk: reconstruct from summary with empty records.
    detail = copy.deepcopy(summary)
    detail.setdefault("records", [])
    return detail  # type: ignore[return-value]


def get_dataset(dataset_id: str) -> SolarResearchDatasetDetail:
    """Return full dataset metadata and embedded observation records snapshot."""
    with _LOCK:
        return _load_dataset_detail_unlocked(dataset_id)


def create_dataset(payload: dict[str, Any]) -> SolarResearchDatasetDetail:
    """Create a user solar research dataset and materialize its 5 files on disk."""
    if not isinstance(payload, dict):
        raise ValidationError("dataset payload must be an object")

    name = _normalize_req_str(payload.get("name"), "name")
    description = _normalize_note(payload.get("description"), "description")
    research_goal = _normalize_note(payload.get("research_goal"), "research_goal")
    tags = _normalize_tags(payload.get("tags"), "tags")
    bookmark_ids = _normalize_id_list(payload.get("bookmark_ids"), "bookmark_ids")

    with _LOCK:
        ds_index_path = datasets_index_path()
        datasets = _read_index(ds_index_path, "datasets")

        explicit_id = payload.get("id")
        if explicit_id is not None:
            dataset_id = validate_id(explicit_id, "dataset_id")
            if any(d.get("id") == dataset_id for d in datasets):
                raise ConflictError(f"dataset id already exists: {dataset_id}")
        else:
            dataset_id = f"ds_{uuid.uuid4().hex[:12]}"

        bookmarks = _read_index(bookmarks_index_path(), "bookmarks")
        bookmarks_by_id = {
            str(b["id"]): b for b in bookmarks if isinstance(b.get("id"), str)
        }
        records: list[dict[str, Any]] = []
        for bid in bookmark_ids:
            bm = bookmarks_by_id.get(bid)
            if bm is None:
                raise NotFoundError(f"bookmark not found: {bid}")
            records.append(copy.deepcopy(bm))

        now = _utc_now()
        detail = _build_dataset_detail(
            dataset_id=dataset_id,
            name=name,
            description=description,
            research_goal=research_goal,
            tags=tags,
            records=records,
            created_at=now,
            updated_at=now,
        )
        _materialize_dataset(detail)
        datasets.append(dict(_dataset_summary_from_detail(detail)))
        _write_index(ds_index_path, "datasets", datasets)
        return copy.deepcopy(detail)


def update_dataset(
    dataset_id: str,
    payload: dict[str, Any],
) -> SolarResearchDatasetDetail:
    """Update dataset metadata and/or membership and re-materialize files on disk."""
    clean_id = validate_id(dataset_id, "dataset_id")
    if not isinstance(payload, dict):
        raise ValidationError("dataset patch payload must be an object")

    has_replace = "bookmark_ids" in payload
    has_delta = "add_bookmark_ids" in payload or "remove_bookmark_ids" in payload
    if has_replace and has_delta:
        raise ValidationError(
            "bookmark_ids cannot be combined with add_bookmark_ids or remove_bookmark_ids"
        )

    with _LOCK:
        ds_index_path = datasets_index_path()
        datasets = _read_index(ds_index_path, "datasets")
        idx = next(
            (i for i, d in enumerate(datasets) if d.get("id") == clean_id),
            None,
        )
        if idx is None:
            raise NotFoundError(f"dataset not found: {clean_id}")

        existing_detail = _load_dataset_detail_unlocked(clean_id)
        name = (
            _normalize_req_str(payload["name"], "name")
            if "name" in payload
            else str(existing_detail["name"])
        )
        description = (
            _normalize_note(payload["description"], "description")
            if "description" in payload
            else str(existing_detail.get("description") or "")
        )
        research_goal = (
            _normalize_note(payload["research_goal"], "research_goal")
            if "research_goal" in payload
            else str(existing_detail.get("research_goal") or "")
        )
        tags = (
            _normalize_tags(payload["tags"], "tags")
            if "tags" in payload
            else list(existing_detail.get("tags") or [])
        )

        existing_records = [
            copy.deepcopy(rec)
            for rec in (existing_detail.get("records") or [])
            if isinstance(rec, dict)
        ]
        existing_records_by_id = {
            str(rec["id"]): rec
            for rec in existing_records
            if isinstance(rec.get("id"), str)
        }

        if has_replace or has_delta:
            bookmarks = _read_index(bookmarks_index_path(), "bookmarks")
            bookmarks_by_id = {
                str(b["id"]): b for b in bookmarks if isinstance(b.get("id"), str)
            }
            if has_replace:
                target_ids = _normalize_id_list(payload["bookmark_ids"], "bookmark_ids")
                records: list[dict[str, Any]] = []
                for bid in target_ids:
                    bm = existing_records_by_id.get(bid) or bookmarks_by_id.get(bid)
                    if bm is None:
                        raise NotFoundError(f"bookmark not found: {bid}")
                    records.append(copy.deepcopy(bm))
            else:
                add_ids = _normalize_id_list(
                    payload.get("add_bookmark_ids"), "add_bookmark_ids"
                )
                remove_ids = set(
                    _normalize_id_list(
                        payload.get("remove_bookmark_ids"), "remove_bookmark_ids"
                    )
                )
                current_ids = [
                    str(bid)
                    for bid in (existing_detail.get("bookmark_ids") or [])
                    if str(bid) not in remove_ids
                ]
                seen_ids = set(current_ids)
                for bid in add_ids:
                    if bid not in bookmarks_by_id:
                        raise NotFoundError(f"bookmark not found: {bid}")
                    if bid not in seen_ids:
                        seen_ids.add(bid)
                        current_ids.append(bid)
                records = []
                for bid in current_ids:
                    bm = existing_records_by_id.get(bid) or bookmarks_by_id.get(bid)
                    if bm is not None:
                        records.append(copy.deepcopy(bm))
        else:
            records = existing_records

        detail = _build_dataset_detail(
            dataset_id=clean_id,
            name=name,
            description=description,
            research_goal=research_goal,
            tags=tags,
            records=records,
            created_at=str(existing_detail.get("created_at") or _utc_now()),
            updated_at=_utc_now(),
        )
        _materialize_dataset(detail)
        datasets[idx] = dict(_dataset_summary_from_detail(detail))
        _write_index(ds_index_path, "datasets", datasets)
        return copy.deepcopy(detail)


def delete_dataset(dataset_id: str) -> bool:
    """Delete a dataset from the index and remove its directory on disk."""
    clean_id = validate_id(dataset_id, "dataset_id")
    with _LOCK:
        ds_index_path = datasets_index_path()
        datasets = _read_index(ds_index_path, "datasets")
        remaining = [d for d in datasets if d.get("id") != clean_id]
        if len(remaining) == len(datasets):
            raise NotFoundError(f"dataset not found: {clean_id}")
        ds_dir = dataset_dir_path(clean_id)
        if ds_dir.exists():
            shutil.rmtree(ds_dir)
        _write_index(ds_index_path, "datasets", remaining)
    return True


_EXPORT_SPECS: dict[str, tuple[str, str, str]] = {
    "csv": ("records_csv", "text/csv; charset=utf-8", "{id}_records.csv"),
    "json": ("manifest", "application/json; charset=utf-8", "{id}.json"),
    "jsonl": (
        "records_jsonl",
        "application/x-ndjson; charset=utf-8",
        "{id}_records.jsonl",
    ),
    "readme": ("readme", "text/markdown; charset=utf-8", "{id}_README.md"),
}


def export_dataset(dataset_id: str, fmt: str = "json") -> dict[str, Any]:
    """Read a materialized dataset export file for HTTP download."""
    clean_id = validate_id(dataset_id, "dataset_id")
    clean_fmt = (fmt or "json").strip().lower()
    if clean_fmt not in _EXPORT_SPECS:
        allowed = ", ".join(sorted(_EXPORT_SPECS))
        raise ValidationError(
            f"unsupported export format {fmt!r}; expected one of: {allowed}"
        )
    file_key, media_type, filename_tpl = _EXPORT_SPECS[clean_fmt]

    with _LOCK:
        detail = _load_dataset_detail_unlocked(clean_id)
        ds_dir = dataset_dir_path(clean_id)
        rel_name = DATASET_FILES[file_key]
        target = _ensure_contained(ds_dir, ds_dir / rel_name)
        if not target.is_file():
            _materialize_dataset(detail)
        data = target.read_bytes()

    return {
        "format": clean_fmt,
        "media_type": media_type,
        "filename": filename_tpl.format(id=clean_id),
        "bytes": data,
    }


__all__ = [
    "ANNOTATIONS_SCHEMA_VERSION",
    "CSV_COLUMNS",
    "ConflictError",
    "DATASET_FILES",
    "DATASET_SCHEMA_VERSION",
    "NotFoundError",
    "SOLAR_ANNOTATION_CATEGORIES",
    "SOLAR_RECORD_TYPES",
    "SolarAnnotation",
    "SolarAnnotationCategory",
    "SolarCollectionError",
    "SolarDatasetDateRange",
    "SolarDatasetFiles",
    "SolarObservationBookmark",
    "SolarRecordType",
    "SolarResearchDataset",
    "SolarResearchDatasetDetail",
    "ValidationError",
    "add_annotation",
    "bookmarks_index_path",
    "canonical_record_key",
    "collections_dir",
    "create_dataset",
    "data_dir",
    "dataset_dir_path",
    "datasets_index_path",
    "datasets_root_dir",
    "delete_annotation",
    "delete_bookmark",
    "delete_dataset",
    "export_dataset",
    "get_bookmark",
    "get_dataset",
    "list_bookmarks",
    "list_datasets",
    "update_annotation",
    "update_bookmark",
    "update_dataset",
    "upsert_bookmark",
    "validate_id",
]
