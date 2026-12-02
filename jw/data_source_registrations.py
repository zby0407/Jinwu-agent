"""Latest provenance receipts for curated observational datasets."""

from __future__ import annotations

import json
from typing import Any

from jw.paths import WORKSPACE_ROOT


def latest_registrations() -> dict[str, dict[str, Any]]:
    """Map dataset_id -> newest project-data-provenance-v1 receipt."""

    registrations: dict[str, dict[str, Any]] = {}
    projects_root = WORKSPACE_ROOT / "projects"
    if not projects_root.is_dir():
        return registrations
    for provenance_path in projects_root.glob("*/shared/data/**/*.provenance.json"):
        try:
            payload = json.loads(provenance_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if not isinstance(payload, dict):
            continue
        if payload.get("schema_version") != "project-data-provenance-v1":
            continue
        dataset_id = str(payload.get("dataset_id") or "").strip()
        if not dataset_id:
            continue
        previous = registrations.get(dataset_id)
        registered_at = str(payload.get("registered_at") or "")
        if previous is not None and str(previous.get("registered_at") or "") >= (
            registered_at
        ):
            continue
        provenance = payload.get("provenance")
        provenance = provenance if isinstance(provenance, dict) else {}
        validation = provenance.get("validation")
        validation = validation if isinstance(validation, dict) else {}
        coverage_end = validation.get("coverage_end") or validation.get(
            "latest_valid_observation"
        )
        try:
            project = provenance_path.relative_to(projects_root).parts[0]
        except (ValueError, IndexError):
            project = None
        registrations[dataset_id] = {
            "registered_at": registered_at or None,
            "retrieved_at": provenance.get("retrieved_at"),
            "data_path": payload.get("data_path"),
            "data_sha256": payload.get("data_sha256"),
            "bytes": payload.get("bytes"),
            "project": project,
            "coverage_start": validation.get("coverage_start"),
            "coverage_end": coverage_end,
            "row_count": validation.get("row_count"),
        }
    return registrations
