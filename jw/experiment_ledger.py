"""Project-shared append-only experiment ledger."""

from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def ledger_path(project_shared: str | Path) -> Path:
    shared = Path(project_shared).expanduser().resolve()
    shared.mkdir(parents=True, exist_ok=True)
    return shared / "ledger.jsonl"


def append_entry(
    project_shared: str | Path, event: str, **fields: Any
) -> dict[str, Any]:
    entry = {
        "schema_version": 1,
        "event": event,
        "recorded_at": datetime.now(timezone.utc).isoformat(),
        **{key: value for key, value in fields.items() if value is not None},
    }
    path = ledger_path(project_shared)
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(entry, ensure_ascii=False, default=str) + "\n")
        handle.flush()
        os.fsync(handle.fileno())
    return entry


def read_entries(project_shared: str | Path, limit: int = 100) -> list[dict[str, Any]]:
    path = ledger_path(project_shared)
    entries: list[dict[str, Any]] = []
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return entries
    for line in reversed(lines):
        try:
            value = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(value, dict):
            entries.append(value)
            if len(entries) >= max(1, min(limit, 500)):
                break
    return entries


def summary(entries: list[dict[str, Any]], limit: int = 8) -> str:
    lines = []
    for item in entries[:limit]:
        experiment = str(item.get("name") or item.get("branch") or "experiment")
        status = str(item.get("status") or item.get("event") or "recorded")
        detail = str(item.get("hypothesis") or item.get("reason") or "").strip()
        lines.append(f"{experiment} [{status}]" + (f": {detail}" if detail else ""))
    return "\n".join(lines)
