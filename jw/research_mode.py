"""Per-turn research review receipts shared by the runtime and lifecycle hooks."""

from __future__ import annotations

import json
import os
import uuid
from pathlib import Path
from typing import Any


def read_review(workspace: str | Path, session_id: str) -> dict[str, Any]:
    root = Path(workspace) / ".research-reviews"
    path = root / f"{Path(session_id).name}.json"
    candidates = [path] if path.is_file() else root.glob("*.json")
    for candidate in candidates:
        try:
            value = json.loads(candidate.read_text(encoding="utf-8"))
            if isinstance(value, dict) and session_id in (
                value.get("session_id"),
                value.get("critic_id"),
            ):
                return value
        except (OSError, ValueError):
            continue
    return {}


def write_review(workspace: str | Path, value: dict[str, Any]) -> None:
    path = (
        Path(workspace) / ".research-reviews" / f"{Path(value['session_id']).name}.json"
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(f".{uuid.uuid4().hex}.tmp")
    temporary.write_text(
        json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    os.replace(temporary, path)


def evidence_level(
    report: dict[str, Any], recalculations: list[dict[str, Any]] | None = None
) -> str:
    """Apply conservative product semantics to the critic's original fields."""
    verdict = report.get("verdict")
    checks = report.get("claim_checks")
    if verdict == "fail" or any(
        isinstance(check, dict)
        and check.get("status") in ("fail", "contradicted", "refuted")
        for check in (checks if isinstance(checks, list) else [])
    ):
        return "存在反证"
    if verdict == "not_assessable" or not isinstance(checks, list) or not checks:
        return "证据不足"
    grade = report.get("evidence_grade")
    if grade not in ("A", "B", "C", "D"):
        return "证据不足"
    if verdict not in ("pass", "pass_with_limits"):
        return "证据不足"
    reproduced = any(
        isinstance(item, dict)
        and item.get("return_code") == 0
        and item.get("input_unchanged") is True
        and item.get("sandbox_discarded") is True
        and item.get("input_sha256_before")
        and item.get("input_sha256_before") == item.get("input_sha256_after")
        for item in recalculations or []
    )
    if (
        grade == "A"
        and verdict == "pass"
        and reproduced
        and all(
            isinstance(check, dict)
            and check.get("source_refs")
            and check.get("recomputed_value") is not None
            and check.get("status") in ("pass", "supported", "match", "confirmed")
            for check in checks
        )
    ):
        return "稳健复核"
    if grade in ("A", "B"):
        return "初步支持"
    return "探索性"
