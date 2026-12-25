"""Durable text-only reminders. Delivery and advancement share one transaction."""

from __future__ import annotations

import logging
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime
from pathlib import Path

from jw.codex_runtime import cron_scheduler as cron


def store_path() -> Path:
    return cron.store_path().with_suffix(".reminders.sqlite3")


def _owner() -> str:
    from jw.bot.service import bot_thread_id
    from jw.paths import WORKSPACE_ROOT

    return bot_thread_id(WORKSPACE_ROOT)


@contextmanager
def _store():
    path = store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path, timeout=2)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN IMMEDIATE")
        db.execute(
            "CREATE TABLE IF NOT EXISTS reminders ("
            "id TEXT PRIMARY KEY, owner TEXT NOT NULL, content TEXT NOT NULL, "
            "schedule TEXT, timezone TEXT NOT NULL, nextRunAt TEXT, canceled INTEGER DEFAULT 0)"
        )
        db.execute(
            "CREATE TABLE IF NOT EXISTS messages ("
            "runId TEXT PRIMARY KEY, jobId TEXT NOT NULL, completedAt TEXT NOT NULL)"
        )
        yield db


def create_reminder(
    *,
    owner: str,
    request_id: str,
    content: str,
    schedule: str | None,
    timezone: str,
    next_run_at: str,
) -> dict:
    with _store() as db:
        existing = db.execute(
            "SELECT * FROM reminders WHERE owner=? AND "
            "(id=? OR (content=? AND schedule IS ? AND timezone=? AND nextRunAt=?))",
            (owner, request_id, content, schedule, timezone, next_run_at),
        ).fetchone()
        if existing:
            return dict(existing)
        db.execute(
            "INSERT INTO reminders(id,owner,content,schedule,timezone,nextRunAt) "
            "VALUES(?,?,?,?,?,?)",
            (request_id, owner, content, schedule, timezone, next_run_at),
        )
        return dict(
            db.execute("SELECT * FROM reminders WHERE id=?", (request_id,)).fetchone()
        )


def list_reminders(owner: str) -> list[dict]:
    if not store_path().exists():
        return []
    with _store() as db:
        return [
            dict(row)
            for row in db.execute(
                "SELECT * FROM reminders WHERE owner=? AND nextRunAt IS NOT NULL "
                "ORDER BY nextRunAt, id",
                (owner,),
            )
        ]


def cancel_reminder(owner: str, reminder_id: str) -> bool:
    if not store_path().exists():
        return False
    with _store() as db:
        return bool(
            db.execute(
                "UPDATE reminders SET nextRunAt=NULL,canceled=1 WHERE owner=? AND id=? "
                "AND (nextRunAt IS NOT NULL OR canceled=1)",
                (owner, reminder_id),
            ).rowcount
        )


def deliver_due(now: datetime) -> None:
    if not store_path().exists():
        return
    owner = _owner()
    with _store() as db:
        due = db.execute(
            "SELECT * FROM reminders WHERE owner=? AND nextRunAt<=? ORDER BY nextRunAt",
            (owner, cron._iso(now.replace(microsecond=0))),
        ).fetchall()
        for row in due:
            run_id = f"reminder-{row['id']}-{int(datetime.fromisoformat(row['nextRunAt']).timestamp())}"
            db.execute(
                "INSERT INTO messages VALUES(?,?,?)",
                (run_id, row["id"], cron._iso(now)),
            )
            following = (
                cron.compute_next_run_at(dict(row), after=now)
                if row["schedule"]
                else None
            )
            db.execute(
                "UPDATE reminders SET nextRunAt=? WHERE id=?", (following, row["id"])
            )
        if due:
            db.execute(
                "DELETE FROM messages WHERE rowid IN ("
                "SELECT m.rowid FROM messages m JOIN reminders r ON r.id=m.jobId "
                "WHERE r.owner=? ORDER BY m.rowid DESC LIMIT -1 OFFSET 500)",
                (owner,),
            )


def list_reminder_messages(limit: int = 20) -> list[dict]:
    if limit <= 0 or not store_path().is_file():
        return []
    try:
        with closing(
            sqlite3.connect(
                store_path().resolve().as_uri() + "?mode=ro", uri=True, timeout=1
            )
        ) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute(
                "SELECT m.*, r.content FROM messages m JOIN reminders r ON r.id=m.jobId "
                "WHERE r.owner=? ORDER BY m.rowid DESC LIMIT ?",
                (_owner(), limit),
            )
            return [
                {
                    "runId": row["runId"],
                    "jobId": row["jobId"],
                    "jobName": "自定义提醒",
                    "jobArchived": False,
                    "trigger": "reminder",
                    "status": "completed",
                    "startedAt": row["completedAt"],
                    "completedAt": row["completedAt"],
                    "feedback": row["content"],
                    "deliverables": [],
                }
                for row in rows
            ]
    except sqlite3.Error:
        logging.getLogger(__name__).warning(
            "Failed to read reminder inbox", exc_info=True
        )
        return []
