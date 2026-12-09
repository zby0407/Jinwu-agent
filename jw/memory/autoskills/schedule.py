"""Durable local schedules for JWMemory AutoSkills."""

from __future__ import annotations

import json
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

from ...config import JWConfig
from ..runtime import connect, enqueue

AUTOSKILL_GRAPH_ID = "jwmemory-autoskills"
AUTOSKILL_RUN_KIND = "jwmemory_autoskills"
AUTOSKILL_SCHEDULE_SEARCH_LIMIT = 100


def autoskill_cron(cadence: str, time_hhmm: str) -> str:
    hour_text, minute_text = time_hhmm.split(":", 1)
    hour, minute = int(hour_text), int(minute_text)
    cadence_value = str(getattr(cadence, "value", cadence)).strip().lower()
    if cadence_value == "nightly":
        return f"{minute} {hour} * * *"
    if cadence_value == "weekly":
        return f"{minute} {hour} * * 0"
    if cadence_value == "monthly":
        return f"{minute} {hour} 1 * *"
    raise ValueError(f"Unsupported AutoSkills cadence: {cadence!r}")


def _autoskill_input() -> dict[str, Any]:
    return {
        "messages": [
            {
                "role": "user",
                "content": "Run JWMemory AutoSkills maintenance. Inspect candidate observation clusters, then propose at most a small number of high-confidence skills.",
            }
        ]
    }


def _autoskill_metadata(
    *, config: JWConfig, workspace_dir: str | Path, schedule: str
) -> dict[str, str]:
    return {
        "run_kind": AUTOSKILL_RUN_KIND,
        "name": "JWMemory AutoSkills",
        "workspace_dir": str(Path(workspace_dir).expanduser().resolve()),
        "mode": config.memory_skill_synthesis_mode.value,
        "cadence": config.memory_skill_synthesis_cadence.value,
        "time": config.memory_skill_synthesis_time,
        "schedule": schedule,
    }


def _job(config: JWConfig, workspace_dir: str | Path, schedule: str) -> dict[str, Any]:
    from ...paths import MEMORIES_DIR
    from ..project import resolve_project_id

    workspace = Path(workspace_dir).expanduser().resolve()
    return {
        "kind": "autoskills",
        "memory_dir": str(Path(MEMORIES_DIR).expanduser()),
        "workspace_dir": str(workspace),
        "project_id": resolve_project_id(workspace),
        "prompt": _autoskill_input()["messages"][0]["content"],
        "metadata": _autoskill_metadata(
            config=config, workspace_dir=workspace, schedule=schedule
        ),
    }


def list_autoskill_schedules(
    config: JWConfig, *, limit: int = AUTOSKILL_SCHEDULE_SEARCH_LIMIT
) -> list[dict[str, Any]]:
    with connect() as db:
        rows = db.execute(
            "SELECT payload FROM schedules ORDER BY rowid LIMIT ?", (max(0, limit),)
        ).fetchall()
    return [json.loads(row["payload"]) for row in rows]


async def alist_autoskill_schedules(
    config: JWConfig, *, limit: int = AUTOSKILL_SCHEDULE_SEARCH_LIMIT
) -> list[dict[str, Any]]:
    return list_autoskill_schedules(config, limit=limit)


def migrate_legacy_autoskill_schedules(
    config: JWConfig, *, host_running: bool | None = None
) -> int:
    from ...codex_runtime.cron_scheduler import compute_next_run_at
    from ...langgraph_dev.manager import is_langgraph_dev_running
    from ...langgraph_dev.sdk import langgraph_dev_url

    if host_running is None:
        host_running = is_langgraph_dev_running(base_url=langgraph_dev_url(config))
    if not host_running:
        return 0
    from ...langgraph_dev.sdk import get_langgraph_sync_client, langgraph_dev_url

    client = get_langgraph_sync_client(url=langgraph_dev_url(config))
    rows = list(
        client.crons.search(
            metadata={"run_kind": AUTOSKILL_RUN_KIND},
            limit=AUTOSKILL_SCHEDULE_SEARCH_LIMIT,
        )
    )
    with connect() as db:
        db.execute(
            "CREATE TABLE IF NOT EXISTS legacy_autoskills(id TEXT PRIMARY KEY,payload TEXT NOT NULL,migrated INTEGER NOT NULL DEFAULT 0)"
        )
        db.executemany(
            "INSERT OR IGNORE INTO legacy_autoskills(id,payload) VALUES (?,?)",
            [(str(row["cron_id"]), json.dumps(row)) for row in rows],
        )
        pending = db.execute(
            "SELECT payload FROM legacy_autoskills WHERE migrated=0"
        ).fetchall()
    current_ids = {str(row["cron_id"]) for row in rows}
    rows = [json.loads(row["payload"]) for row in pending]
    for row in rows:
        cron_id = str(row["cron_id"])
        metadata = row.get("metadata") or {}
        workspace = metadata.get("workspace_dir")
        if not workspace:
            raise ValueError(f"Legacy AutoSkills schedule {cron_id} has no workspace")
        record = dict(row)
        record["legacy_record"] = row
        record["enabled"] = row.get("enabled", True)
        record["job"] = _job(config, workspace, str(row["schedule"]))
        record["job"]["metadata"] = dict(metadata)
        next_run = compute_next_run_at(dict(record, enabled=True))
        if next_run is None:
            raise ValueError(f"Invalid legacy AutoSkills schedule {cron_id}")
        record["next_at"] = datetime.fromisoformat(next_run).timestamp()
        if cron_id in current_ids:
            client.crons.delete(cron_id)
        with connect() as db:
            db.execute(
                "INSERT OR IGNORE INTO schedules(id,payload) VALUES (?,?)",
                (cron_id, json.dumps(record)),
            )
            db.execute(
                "UPDATE legacy_autoskills SET migrated=1 WHERE id=?",
                (cron_id,),
            )
    return len(rows)


def reconcile_autoskill_schedule(
    config: JWConfig,
    *,
    workspace_dir: str | Path,
    is_langgraph_dev_running: bool | None = None,
) -> dict[str, Any]:
    from ...codex_runtime.cron_scheduler import compute_next_run_at

    migrate_legacy_autoskill_schedules(config, host_running=is_langgraph_dev_running)
    schedule = autoskill_cron(
        config.memory_skill_synthesis_cadence, config.memory_skill_synthesis_time
    )
    job = _job(config, workspace_dir, schedule)
    timezone = str(getattr(config, "scheduler_default_timezone", "") or "")
    if not timezone:
        try:
            from tzlocal import get_localzone_name

            timezone = get_localzone_name() or ""
        except Exception:
            timezone = ""
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        rows = [
            row
            for row in db.execute("SELECT * FROM schedules").fetchall()
            if json.loads(row["payload"]).get("metadata", {}).get("workspace_dir")
            == job["workspace_dir"]
        ]
        if not config.memory_skill_synthesis_enabled:
            db.executemany(
                "DELETE FROM schedules WHERE id=?", [(row["id"],) for row in rows]
            )
            result = {"status": "disabled", "deleted": len(rows)}
            return result
        if len(rows) == 1:
            previous = json.loads(rows[0]["payload"])
            if (
                all(
                    previous.get("metadata", {}).get(key) == value
                    for key, value in job["metadata"].items()
                )
                and previous.get("timezone", "") == timezone
                and previous.get("enabled", True)
            ):
                return {"status": "unchanged", "cron_id": previous["cron_id"]}
        record = {
            "cron_id": rows[0]["id"] if rows else uuid.uuid4().hex,
            "assistant_id": AUTOSKILL_GRAPH_ID,
            "schedule": schedule,
            "schedule_type": "cron",
            "cron_expr": schedule,
            "timezone": timezone,
            "enabled": True,
            "input": _autoskill_input(),
            "metadata": {
                **(json.loads(rows[0]["payload"]).get("metadata", {}) if rows else {}),
                **job["metadata"],
            },
            "job": job,
            "legacy_records": [json.loads(row["payload"]) for row in rows],
        }
        next_run = compute_next_run_at(record)
        if next_run is None:
            raise ValueError("Invalid AutoSkills schedule")
        record["next_at"] = datetime.fromisoformat(next_run).timestamp()
        db.executemany(
            "DELETE FROM schedules WHERE id=?", [(row["id"],) for row in rows]
        )
        db.execute(
            "INSERT INTO schedules(id,payload) VALUES (?,?)",
            (record["cron_id"], json.dumps(record)),
        )
    return {"status": "created", "cron_id": record["cron_id"], "schedule": schedule}


def run_autoskill_now(config: JWConfig, *, workspace_dir: str | Path) -> dict[str, Any]:
    run = enqueue(_job(config, workspace_dir, "manual"))
    return {"thread_id": run.thread_id, "run_id": run.run_id}


async def arun_autoskill_now(
    config: JWConfig, *, workspace_dir: str | Path
) -> dict[str, Any]:
    return run_autoskill_now(config, workspace_dir=workspace_dir)
