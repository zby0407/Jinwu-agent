"""Durable queue and lifecycle for Codex memory maintenance."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import sqlite3
import time
import uuid
from pathlib import Path
from typing import Any
from contextlib import contextmanager

from ..config import MemoryControls, get_effective_config

logger = logging.getLogger(__name__)
_task: asyncio.Task | None = None
_hooks: dict[str, Any] = {}


@contextmanager
def connect():
    root = Path(os.environ.get("XDG_CONFIG_HOME", "~/.config")).expanduser() / "jw"
    path = Path(
        os.environ.get("JW_MEMORY_QUEUE", str(root / "memory-maintenance.sqlite3"))
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=30)
    db.row_factory = sqlite3.Row
    db.execute(
        "CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, payload TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_at REAL NOT NULL DEFAULT 0, lease REAL NOT NULL DEFAULT 0, error TEXT, result TEXT)"
    )
    db.execute(
        "CREATE TABLE IF NOT EXISTS schedules (id TEXT PRIMARY KEY, payload TEXT NOT NULL)"
    )
    try:
        with db:
            yield db
    finally:
        db.close()


def enqueue(payload: dict[str, Any], *, key: str | None = None, hooks: Any = None):
    from ..gateway.background_runs import BackgroundRun
    from .worker_activity import snapshot_memory_outputs

    job_id = hashlib.sha256(key.encode()).hexdigest() if key else uuid.uuid4().hex
    payload = dict(payload)
    payload["id"] = job_id
    before = snapshot_memory_outputs(payload["memory_dir"])
    payload["before_observations"] = sorted(before.observation_files)
    with connect() as db:
        inserted = db.execute(
            "INSERT OR IGNORE INTO jobs(id,payload,status) VALUES (?,?, 'pending')",
            (job_id, json.dumps(payload)),
        ).rowcount
    run = BackgroundRun(
        name="JWMemory " + payload["kind"],
        url="codex://memory",
        graph_id=payload["kind"],
        thread_id=job_id,
        run_id=job_id,
        assistant_id=payload["kind"],
        metadata=payload.get("metadata", {}),
    )
    if inserted and hooks:
        _hooks[job_id] = (hooks, run)
        if hooks.on_before_run:
            hooks.on_before_run(job_id)
        if hooks.on_started:
            hooks.on_started(run)
    return run


def enqueue_worker(context, *, hooks=None):
    from .launch import _memory_worker_metadata, _memory_worker_user_prompt

    payload = {
        "kind": "worker",
        "memory_dir": str(context.memory_dir),
        "workspace_dir": str(context.workspace_dir),
        "project_id": context.project_id,
        "source_type": context.source_type.value,
        "source_agent": context.source_agent,
        "session_id": context.session_id,
        "trajectory_digest": context.trajectory_digest,
        "prompt": _memory_worker_user_prompt(context),
        "metadata": _memory_worker_metadata(context),
    }
    key = json.dumps(
        [
            payload[k]
            for k in (
                "memory_dir",
                "source_type",
                "session_id",
                "source_agent",
                "trajectory_digest",
            )
        ]
    )
    return enqueue(payload, key=key, hooks=hooks)


def enqueue_linker(context, *, hooks=None):
    from .launch import _observation_linker_metadata, _observation_linker_user_prompt

    payload = {
        "kind": "linker",
        "memory_dir": str(context.memory_dir),
        "workspace_dir": str(context.workspace_dir),
        "project_id": context.project_id,
        "observation_ids": sorted(context.observation_ids),
        "prompt": _observation_linker_user_prompt(context),
        "metadata": _observation_linker_metadata(context),
    }
    return enqueue(payload, key=json.dumps(payload, sort_keys=True), hooks=hooks)


def _claim() -> dict | None:
    now = time.time()
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        # The lease permits a second backend process to recover abandoned work.
        db.execute(
            "UPDATE jobs SET status='pending' WHERE status='running' AND lease < ?",
            (now,),
        )
        if db.execute("SELECT 1 FROM jobs WHERE status='running' LIMIT 1").fetchone():
            return None
        row = db.execute(
            "SELECT * FROM jobs WHERE status IN ('pending','error') AND next_at <= ? ORDER BY rowid LIMIT 1",
            (now,),
        ).fetchone()
        if row is None:
            return None
        db.execute(
            "UPDATE jobs SET status='running', attempts=attempts+1, lease=? WHERE id=?",
            (now + 3700, row["id"]),
        )
        payload = json.loads(row["payload"])
        payload["attempts"] = row["attempts"] + 1
        return payload


def _follow_up(job: dict[str, Any]) -> None:
    from .observations import read_observation_id_from_path
    from .scheduler import ObservationLinkerContext
    from .worker_activity import snapshot_memory_outputs

    if job["kind"] != "worker":
        return
    after = snapshot_memory_outputs(job["memory_dir"])
    paths = set(after.observation_files) - set(job["before_observations"])
    root = Path(job["memory_dir"]).expanduser()
    ids = tuple(
        filter(
            None,
            (read_observation_id_from_path(root / path) for path in paths),
        )
    )
    if (
        job.get("status", "ok") == "ok"
        and ids
        and MemoryControls.from_config(get_effective_config()).observations_enabled
    ):
        enqueue_linker(
            ObservationLinkerContext(
                memory_dir=Path(job["memory_dir"]),
                workspace_dir=Path(job["workspace_dir"]),
                project_id=job["project_id"],
                observation_ids=ids,
            )
        )


async def run_pending() -> bool:
    from .codex_agent import execute_agent
    from .agents.memory_worker import SubagentMemoryDecision, _write_subagent_summary

    job = _claim()
    if job is None:
        return False
    status, error, result = "ok", None, None
    cancelled = False
    try:
        controls = MemoryControls.from_config(get_effective_config())
        if job["kind"] == "worker" and not controls.workers_enabled:
            result = "disabled"
        elif job["kind"] == "linker" and not controls.observations_enabled:
            result = "disabled"
        else:
            result = await execute_agent(job)
            if job["kind"] == "worker" and job["source_type"] == "subagent":
                decision = SubagentMemoryDecision.model_validate_json(result)
                _write_subagent_summary(
                    memory_dir=job["memory_dir"],
                    session_id=job["session_id"],
                    source_agent=job["source_agent"],
                    project_id=job["project_id"],
                    summary=decision.summary,
                    trajectory_digest=job["trajectory_digest"],
                )
    except asyncio.CancelledError:
        status, cancelled = "pending", True
    except Exception as exc:
        status, error = "error", f"{type(exc).__name__}: {exc}"
        logger.exception("Memory maintenance %s failed", job["id"])
    try:
        # Follow-up insertion precedes completion so interruption can safely retry it.
        if status == "ok" and result != "disabled":
            job["status"] = status
            _follow_up(job)
    except Exception as exc:
        status, error = "error", f"Follow-up failed: {exc}"
        logger.exception("Memory follow-up failed")
    with connect() as db:
        db.execute(
            "UPDATE jobs SET status=?,error=?,result=?,lease=0,next_at=? WHERE id=?",
            (
                status,
                error,
                result,
                time.time() + min(3600, 10 * 2 ** min(job["attempts"], 8))
                if status == "error"
                else 0,
                job["id"],
            ),
        )
    callback = _hooks.pop(job["id"], None)
    if callback:
        hooks, run = callback
        function = hooks.on_finished if status == "ok" else hooks.on_aborted
        if function:
            function(run)
    if cancelled:
        raise asyncio.CancelledError
    return True


def _tick_schedules() -> None:
    from datetime import datetime, UTC
    from ..codex_runtime.cron_scheduler import compute_next_run_at

    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        for row in db.execute("SELECT * FROM schedules").fetchall():
            record = json.loads(row["payload"])
            if not record.get("enabled", True) or record.get("archived"):
                continue
            if record.get("next_at", 0) > time.time():
                continue
            payload = record["job"]
            job_id = hashlib.sha256(
                f"{row['id']}:{record['next_at']}".encode()
            ).hexdigest()
            payload = dict(payload, id=job_id, before_observations=[])
            db.execute(
                "INSERT OR IGNORE INTO jobs(id,payload,status) VALUES (?,?,'pending')",
                (job_id, json.dumps(payload)),
            )
            next_at = compute_next_run_at(record, after=datetime.now(UTC))
            if next_at is None:
                record["enabled"] = False
                db.execute(
                    "UPDATE schedules SET payload=? WHERE id=?",
                    (json.dumps(record), row["id"]),
                )
                continue
            record["next_at"] = datetime.fromisoformat(next_at).timestamp()
            db.execute(
                "UPDATE schedules SET payload=? WHERE id=?",
                (json.dumps(record), row["id"]),
            )


async def _loop() -> None:
    while True:
        try:
            _tick_schedules()
            if await run_pending():
                continue
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Memory maintenance loop failed")
        await asyncio.sleep(20)


async def start_memory_maintenance() -> None:
    global _task
    if _task is None or _task.done():
        _task = asyncio.create_task(_loop(), name="jw-memory-maintenance")


async def stop_memory_maintenance() -> None:
    global _task
    if _task:
        _task.cancel()
        try:
            await _task
        except asyncio.CancelledError:
            pass
        _task = None


def run_worker_blocking(context) -> dict[str, Any]:
    run = enqueue_worker(context)

    async def drain() -> dict[str, Any]:
        while True:
            with connect() as db:
                row = db.execute(
                    "SELECT status,error FROM jobs WHERE id=?", (run.run_id,)
                ).fetchone()
            if row["status"] in {"ok", "error"}:
                return dict(row)
            if not await run_pending():
                await asyncio.sleep(1)

    return asyncio.run(drain())
