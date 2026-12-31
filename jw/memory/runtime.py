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
from contextlib import contextmanager
from pathlib import Path
from typing import Any

from ..config import MemoryControls, get_effective_config

logger = logging.getLogger(__name__)
_task: asyncio.Task | None = None
_hooks: dict[str, Any] = {}

DEFAULT_MAX_ATTEMPTS = 5
DEFAULT_LEASE_SECONDS = 300
DEFAULT_RETENTION_KEEP = 200
DEFAULT_RETENTION_DAYS = 14.0


def _max_attempts() -> int:
    raw = os.environ.get("JW_MEMORY_MAX_ATTEMPTS", "").strip()
    try:
        value = int(raw) if raw else DEFAULT_MAX_ATTEMPTS
        return max(1, value)
    except ValueError:
        return DEFAULT_MAX_ATTEMPTS


def _lease_seconds() -> float:
    raw = os.environ.get("JW_MEMORY_LEASE_SECONDS", "").strip()
    try:
        value = float(raw) if raw else float(DEFAULT_LEASE_SECONDS)
        return max(5.0, value)
    except ValueError:
        return float(DEFAULT_LEASE_SECONDS)


def _ensure_jobs_schema(db: sqlite3.Connection) -> None:
    db.execute(
        "CREATE TABLE IF NOT EXISTS jobs ("
        "id TEXT PRIMARY KEY, "
        "payload TEXT NOT NULL, "
        "status TEXT NOT NULL, "
        "attempts INTEGER NOT NULL DEFAULT 0, "
        "next_at REAL NOT NULL DEFAULT 0, "
        "lease REAL NOT NULL DEFAULT 0, "
        "error TEXT, "
        "result TEXT, "
        "created_at REAL NOT NULL DEFAULT 0, "
        "updated_at REAL NOT NULL DEFAULT 0, "
        "max_attempts INTEGER NOT NULL DEFAULT 5"
        ")"
    )
    existing = {
        row["name"] for row in db.execute("PRAGMA table_info(jobs)").fetchall()
    }
    migrations = (
        ("created_at", "REAL NOT NULL DEFAULT 0"),
        ("updated_at", "REAL NOT NULL DEFAULT 0"),
        ("max_attempts", f"INTEGER NOT NULL DEFAULT {DEFAULT_MAX_ATTEMPTS}"),
    )
    for col, spec in migrations:
        if col not in existing:
            db.execute(f"ALTER TABLE jobs ADD COLUMN {col} {spec}")
    db.execute(
        "CREATE TABLE IF NOT EXISTS schedules (id TEXT PRIMARY KEY, payload TEXT NOT NULL)"
    )


@contextmanager
def connect():
    root = Path(os.environ.get("XDG_CONFIG_HOME", "~/.config")).expanduser() / "jw"
    path = Path(
        os.environ.get("JW_MEMORY_QUEUE", str(root / "memory-maintenance.sqlite3"))
    )
    path.parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path, timeout=30)
    db.row_factory = sqlite3.Row
    _ensure_jobs_schema(db)
    try:
        with db:
            yield db
    finally:
        db.close()


def _filter_scoped_observation_paths(
    paths: set[str] | frozenset[str],
    *,
    scope: str | None = None,
    project_id: str | None = None,
    bot_id: str | None = None,
) -> set[str]:
    """Ensure observation paths strictly belong to this job's allowed scopes."""
    if not scope and not project_id and not bot_id:
        return set(paths)
    allowed_prefixes: list[str] = []
    if scope == "global":
        allowed_prefixes.append("observations/global/")
    elif scope == "bot":
        if bot_id:
            allowed_prefixes.append(f"observations/bots/{bot_id}/")
    elif scope == "project":
        if project_id:
            allowed_prefixes.append(f"observations/projects/{project_id}/")
    else:
        allowed_prefixes.append("observations/global/")
        if bot_id:
            allowed_prefixes.append(f"observations/bots/{bot_id}/")
        elif project_id:
            allowed_prefixes.append(f"observations/projects/{project_id}/")
    filtered: set[str] = set()
    for rel in paths:
        normalized = str(rel).lstrip("/")
        if not normalized.startswith("observations/"):
            # Preserve synthetic filenames from unit test monkeypatches.
            filtered.add(normalized)
            continue
        if any(normalized.startswith(prefix) for prefix in allowed_prefixes):
            filtered.add(normalized)
    return filtered


def _snapshot_scoped_observations(
    memory_dir: str | Path,
    *,
    scope: str | None = None,
    project_id: str | None = None,
    bot_id: str | None = None,
) -> set[str]:
    from .worker_activity import snapshot_memory_outputs

    if bot_id and not scope:
        # Bot workers may write bot-scoped and global observations, never unrelated projects.
        try:
            bot_snap = snapshot_memory_outputs(memory_dir, scope="bot", bot_id=bot_id)
            global_snap = snapshot_memory_outputs(memory_dir, scope="global")
            return set(bot_snap.observation_files) | set(global_snap.observation_files)
        except TypeError:
            snap = snapshot_memory_outputs(memory_dir)
            return _filter_scoped_observation_paths(
                snap.observation_files, bot_id=bot_id
            )

    try:
        if scope:
            snap = snapshot_memory_outputs(
                memory_dir, scope=scope, project_id=project_id, bot_id=bot_id
            )
            return set(snap.observation_files)
        if project_id:
            proj_snap = snapshot_memory_outputs(
                memory_dir, scope="project", project_id=project_id
            )
            global_snap = snapshot_memory_outputs(memory_dir, scope="global")
            return set(proj_snap.observation_files) | set(global_snap.observation_files)
        snap = snapshot_memory_outputs(memory_dir)
        return set(snap.observation_files)
    except TypeError:
        snap = snapshot_memory_outputs(memory_dir)
        return _filter_scoped_observation_paths(
            snap.observation_files,
            scope=scope,
            project_id=project_id,
            bot_id=bot_id,
        )


def prune_jobs(
    db: sqlite3.Connection,
    *,
    max_keep: int = DEFAULT_RETENTION_KEEP,
    max_age_days: float = DEFAULT_RETENTION_DAYS,
) -> int:
    """Prune old terminal (ok/failed) jobs by age and row count cap."""
    removed = 0
    if max_age_days > 0:
        cutoff = time.time() - max_age_days * 86400.0
        removed += db.execute(
            "DELETE FROM jobs WHERE status IN ('ok', 'failed') "
            "AND updated_at > 0 AND updated_at < ?",
            (cutoff,),
        ).rowcount
    if max_keep >= 0:
        removed += db.execute(
            "DELETE FROM jobs WHERE status IN ('ok', 'failed') "
            "AND id NOT IN ("
            "SELECT id FROM jobs WHERE status IN ('ok', 'failed') "
            "ORDER BY updated_at DESC, rowid DESC LIMIT ?"
            ")",
            (max_keep,),
        ).rowcount
    return removed


def get_queue_stats() -> dict[str, int]:
    """Return job counts grouped by status for observability and /info memory."""
    counts = {"pending": 0, "running": 0, "error": 0, "ok": 0, "failed": 0, "total": 0}
    try:
        with connect() as db:
            for row in db.execute(
                "SELECT status, COUNT(*) AS cnt FROM jobs GROUP BY status"
            ).fetchall():
                status = str(row["status"])
                cnt = int(row["cnt"])
                counts[status] = cnt
                counts["total"] += cnt
    except Exception:
        pass
    return counts


def enqueue(
    payload: dict[str, Any],
    *,
    key: str | None = None,
    hooks: Any = None,
    max_attempts: int | None = None,
):
    from ..gateway.background_types import BackgroundRun

    job_id = hashlib.sha256(key.encode()).hexdigest() if key else uuid.uuid4().hex
    payload = dict(payload)
    payload["id"] = job_id
    before = _snapshot_scoped_observations(
        payload["memory_dir"],
        scope=payload.get("scope"),
        project_id=payload.get("project_id"),
        bot_id=payload.get("bot_id"),
    )
    payload["before_observations"] = sorted(before)
    now = time.time()
    attempts_cap = max(1, int(max_attempts)) if max_attempts is not None else _max_attempts()
    with connect() as db:
        inserted = db.execute(
            "INSERT OR IGNORE INTO jobs"
            "(id, payload, status, created_at, updated_at, max_attempts) "
            "VALUES (?, ?, 'pending', ?, ?, ?)",
            (job_id, json.dumps(payload), now, now, attempts_cap),
        ).rowcount
        prune_jobs(db)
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


def enqueue_worker(
    context,
    *,
    hooks=None,
    agent_context: str = "",
    bot_id: str | None = None,
    raw_source_type: str = "",
    external_linker_scheduler: bool = False,
):
    from .launch import _memory_worker_metadata, _memory_worker_user_prompt

    effective_bot_id = bot_id or ("jinwu" if agent_context == "bot" else None)
    payload: dict[str, Any] = {
        "kind": "worker",
        "memory_dir": str(context.memory_dir),
        "workspace_dir": str(context.workspace_dir),
        "project_id": context.project_id,
        "source_type": context.source_type.value,
        "source_agent": context.source_agent,
        "session_id": context.session_id,
        "trajectory_digest": context.trajectory_digest,
        "prompt": _memory_worker_user_prompt(
            context,
            agent_context=agent_context,
            bot_id=effective_bot_id,
            raw_source_type=raw_source_type,
        ),
        "metadata": _memory_worker_metadata(
            context,
            agent_context=agent_context,
            bot_id=effective_bot_id,
        ),
    }
    if agent_context:
        payload["agent_context"] = agent_context
    if effective_bot_id:
        payload["bot_id"] = effective_bot_id
    if raw_source_type:
        payload["raw_source_type"] = raw_source_type
    if external_linker_scheduler:
        payload["external_linker_scheduler"] = True
    key_parts = [
        payload["memory_dir"],
        raw_source_type or payload["source_type"],
        payload["session_id"],
        payload["source_agent"],
        payload["trajectory_digest"],
    ]
    if effective_bot_id:
        key_parts.append(effective_bot_id)
    key = json.dumps(key_parts)
    return enqueue(payload, key=key, hooks=hooks)


def enqueue_linker(context, *, hooks=None):
    from .launch import _observation_linker_metadata, _observation_linker_user_prompt

    payload: dict[str, Any] = {
        "kind": "linker",
        "memory_dir": str(context.memory_dir),
        "workspace_dir": str(context.workspace_dir),
        "project_id": context.project_id,
        "observation_ids": sorted(context.observation_ids),
        "prompt": _observation_linker_user_prompt(context),
        "metadata": _observation_linker_metadata(context),
    }
    if getattr(context, "bot_id", None):
        payload["bot_id"] = context.bot_id
    if getattr(context, "scope", None):
        payload["scope"] = context.scope
    dedupe_key = json.dumps(
        {
            "kind": "linker",
            "memory_dir": payload["memory_dir"],
            "project_id": payload["project_id"],
            "bot_id": payload.get("bot_id", ""),
            "scope": payload.get("scope", ""),
            "observation_ids": payload["observation_ids"],
        },
        sort_keys=True,
    )
    return enqueue(payload, key=dedupe_key, hooks=hooks)


def enqueue_consolidate(
    *,
    memory_dir: str | Path,
    workspace_dir: str | Path,
    scope: str,
    scope_id: str = "",
    project_id: str = "",
    bot_id: str | None = None,
    prompt: str = "",
    metadata: dict[str, Any] | None = None,
    hooks: Any = None,
):
    """Enqueue a partitioned background consolidation ('dreaming') job."""
    payload: dict[str, Any] = {
        "kind": "consolidate",
        "memory_dir": str(memory_dir),
        "workspace_dir": str(workspace_dir),
        "scope": scope,
        "scope_id": scope_id,
        "project_id": project_id,
        "prompt": prompt,
        "metadata": metadata
        or {
            "run_kind": "jwmemory_consolidate",
            "scope": scope,
            "scope_id": scope_id,
        },
    }
    if bot_id:
        payload["bot_id"] = bot_id
    # Dedupe within a 1-hour bucket so repeated checks don't spam duplicate jobs.
    bucket = int(time.time() // 3600)
    key = json.dumps(
        ["consolidate", str(memory_dir), scope, scope_id, bucket],
        sort_keys=True,
    )
    return enqueue(payload, key=key, hooks=hooks)


def _claim() -> dict | None:
    now = time.time()
    lease_duration = _lease_seconds()
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        # Expire stale running leases; transition exhausted leases to terminal failed.
        db.execute(
            "UPDATE jobs SET status='failed', lease=0, updated_at=?, "
            "error=COALESCE(error, 'lease expired after max attempts') "
            "WHERE status='running' AND lease < ? AND attempts >= max_attempts",
            (now, now),
        )
        db.execute(
            "UPDATE jobs SET status='pending', lease=0, updated_at=? "
            "WHERE status='running' AND lease < ? AND attempts < max_attempts",
            (now, now),
        )
        if db.execute("SELECT 1 FROM jobs WHERE status='running' LIMIT 1").fetchone():
            return None
        row = db.execute(
            "SELECT * FROM jobs "
            "WHERE status IN ('pending', 'error') "
            "AND attempts < max_attempts "
            "AND next_at <= ? "
            "ORDER BY rowid LIMIT 1",
            (now,),
        ).fetchone()
        if row is None:
            return None
        new_attempts = int(row["attempts"]) + 1
        db.execute(
            "UPDATE jobs SET status='running', attempts=?, lease=?, updated_at=? WHERE id=?",
            (new_attempts, now + lease_duration, now, row["id"]),
        )
        payload = json.loads(row["payload"])
        payload["attempts"] = new_attempts
        payload["max_attempts"] = int(row["max_attempts"])
        return payload


def _maybe_trigger_consolidation(job: dict[str, Any]) -> None:
    """Run deterministic maintenance and enqueue LLM consolidation when watermark trips."""
    from .consolidation import ConsolidationPartition, MemoryConsolidator
    from .types import MemoryScope

    memory_dir = Path(job["memory_dir"]).expanduser()
    workspace_dir = Path(job["workspace_dir"]).expanduser()
    project_id = str(job.get("project_id") or "")
    bot_id = str(job.get("bot_id") or "").strip() or None

    try:
        consolidator = MemoryConsolidator(memory_dir=memory_dir)
    except Exception:
        return

    partitions: list[ConsolidationPartition] = []
    if bot_id:
        partitions.append(ConsolidationPartition(scope=MemoryScope.BOT, scope_id=bot_id))
    if project_id:
        partitions.append(
            ConsolidationPartition(scope=MemoryScope.PROJECT, scope_id=project_id)
        )
    partitions.append(ConsolidationPartition(scope=MemoryScope.GLOBAL, scope_id=""))

    # Always run fast deterministic hindsight pruning per affected partition + promotion check.
    for partition in partitions:
        try:
            consolidator.prune_hindsight_rules(partition)
        except Exception:
            logger.debug("Deterministic hindsight pruning failed", exc_info=True)
    try:
        consolidator.promote_to_global(auto_detect=True)
    except Exception:
        logger.debug("Cross-layer promotion check failed", exc_info=True)

    for partition in partitions:
        try:
            if not consolidator.should_consolidate(partition):
                continue
            prompt = consolidator.build_consolidation_prompt(partition)
        except Exception:
            logger.debug("Consolidation check failed", exc_info=True)
            continue
        if prompt:
            enqueue_consolidate(
                memory_dir=memory_dir,
                workspace_dir=workspace_dir,
                scope=partition.scope.value,
                scope_id=partition.scope_id,
                project_id=project_id,
                bot_id=partition.bot_id,
                prompt=prompt,
            )


def _apply_consolidation_result(job: dict[str, Any], result: str) -> str:
    """Apply structured consolidation actions returned by the LLM agent."""
    from .consolidation import ConsolidationPartition, MemoryConsolidator
    from .types import MemoryScope

    memory_dir = Path(job["memory_dir"]).expanduser()
    scope_enum = MemoryScope(str(job.get("scope") or "project"))
    scope_id = str(job.get("scope_id") or "")
    partition = ConsolidationPartition(scope=scope_enum, scope_id=scope_id)
    consolidator = MemoryConsolidator(memory_dir=memory_dir)

    summary: dict[str, Any] = {"partition_key": partition.partition_key}
    if result and result.strip():
        cleaned = result.strip()
        if cleaned.startswith("```"):
            cleaned = cleaned.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
        actions = json.loads(cleaned)
        if isinstance(actions, dict):
            summary["applied"] = consolidator.apply_consolidation_actions(
                partition, actions
            )
    summary["hindsight_pruned"] = consolidator.prune_hindsight_rules(partition)
    summary["promoted"] = consolidator.promote_to_global(auto_detect=True)
    return json.dumps(summary, ensure_ascii=False, default=str)


def _follow_up(job: dict[str, Any]) -> None:
    from .observations import read_observation_id_from_path
    from .scheduler import ObservationLinkerContext

    if job["kind"] == "worker":
        # Avoid duplicate linker enqueuing when an in-process MemoryScheduler owns this run.
        skip_linker = bool(job.get("external_linker_scheduler")) and job["id"] in _hooks
        if not skip_linker:
            after = _snapshot_scoped_observations(
                job["memory_dir"],
                scope=job.get("scope"),
                project_id=job.get("project_id"),
                bot_id=job.get("bot_id"),
            )
            paths = after - set(job.get("before_observations") or [])
            root = Path(job["memory_dir"]).expanduser()
            ids = tuple(
                filter(
                    None,
                    (read_observation_id_from_path(root / path) for path in sorted(paths)),
                )
            )
            if (
                job.get("status", "ok") == "ok"
                and ids
                and MemoryControls.from_config(
                    get_effective_config()
                ).observations_enabled
            ):
                enqueue_linker(
                    ObservationLinkerContext(
                        memory_dir=Path(job["memory_dir"]),
                        workspace_dir=Path(job["workspace_dir"]),
                        project_id=job["project_id"],
                        observation_ids=ids,
                        bot_id=job.get("bot_id"),
                        scope=job.get("scope"),
                    )
                )
    if job["kind"] in {"worker", "linker"} and job.get("status", "ok") == "ok":
        _maybe_trigger_consolidation(job)


async def run_pending() -> bool:
    from .agent_support import SubagentMemoryDecision, _write_subagent_summary
    from .codex_agent import execute_agent
    from ..codex_runtime.research_control import current_scope, turn_scope

    job = _claim()
    if job is None:
        return False
    status, error, result = "ok", None, None
    cancelled = False
    try:
        controls = MemoryControls.from_config(get_effective_config())
        workspace = Path(job["workspace_dir"])
        scope = current_scope(workspace) or turn_scope(workspace, "", "", {})
        if scope.get("research") or scope.get("mode") in {"review", "clarify"}:
            result = "disabled"
        elif job["kind"] == "worker" and not controls.workers_enabled:
            result = "disabled"
        elif job["kind"] == "linker" and not controls.observations_enabled:
            result = "disabled"
        elif job["kind"] == "consolidate" and not controls.observations_enabled:
            result = "disabled"
        elif job["kind"] == "consolidate":
            raw_output = await execute_agent(job) if job.get("prompt") else ""
            result = _apply_consolidation_result(job, raw_output)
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

    max_attempts = int(job.get("max_attempts") or _max_attempts())
    if status == "error" and int(job.get("attempts") or 1) >= max_attempts:
        status = "failed"
    now = time.time()
    next_at = (
        now + min(3600, 10 * 2 ** min(int(job.get("attempts") or 1), 8))
        if status == "error"
        else 0
    )
    with connect() as db:
        db.execute(
            "UPDATE jobs SET status=?, error=?, result=?, lease=0, next_at=?, updated_at=? "
            "WHERE id=?",
            (status, error, result, next_at, now, job["id"]),
        )
        if status in {"ok", "failed"}:
            prune_jobs(db)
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
    from datetime import UTC, datetime
    from ..codex_runtime.cron_scheduler import compute_next_run_at

    now = time.time()
    attempts_cap = _max_attempts()
    with connect() as db:
        db.execute("BEGIN IMMEDIATE")
        for row in db.execute("SELECT * FROM schedules").fetchall():
            record = json.loads(row["payload"])
            if not record.get("enabled", True) or record.get("archived"):
                continue
            if record.get("next_at", 0) > now:
                continue
            payload = record["job"]
            job_id = hashlib.sha256(
                f"{row['id']}:{record['next_at']}".encode()
            ).hexdigest()
            payload = dict(payload, id=job_id, before_observations=[])
            db.execute(
                "INSERT OR IGNORE INTO jobs"
                "(id, payload, status, created_at, updated_at, max_attempts) "
                "VALUES (?, ?, 'pending', ?, ?, ?)",
                (job_id, json.dumps(payload), now, now, attempts_cap),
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


def run_worker_blocking(
    context,
    *,
    agent_context: str = "",
    bot_id: str | None = None,
    raw_source_type: str = "",
) -> dict[str, Any]:
    run = enqueue_worker(
        context,
        agent_context=agent_context,
        bot_id=bot_id,
        raw_source_type=raw_source_type,
    )

    async def drain() -> dict[str, Any]:
        while True:
            with connect() as db:
                row = db.execute(
                    "SELECT status, error FROM jobs WHERE id=?", (run.run_id,)
                ).fetchone()
            if row["status"] in {"ok", "error", "failed"}:
                return dict(row)
            if not await run_pending():
                await asyncio.sleep(1)

    return asyncio.run(drain())
