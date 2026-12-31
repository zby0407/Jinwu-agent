"""金乌 bot identity, actor, and durable bot state on the task store."""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any

from jw.tasks.store import TaskStore

BOT_KIND = "bot"
BOT_TITLE = "金乌 bot"
WAKE_MARKER = "[金乌任务动态]"
FIRST_REQUEST = "金乌 bot 任务管家"

INITIALIZED_KEY = "bot_initialized"
MATERIALIZED_KEY = "bot_materialized"
PAUSED_KEY = "bot_paused"
RECORD_PRESENT_KEY = "bot_record_present"

QUEUED = "queued"
DELIVERED = "delivered"
FAILED = "failed"


def bot_thread_id(base: str | Path) -> str:
    """Deterministic bot conversation id, stable across restarts per base."""

    root = Path(base).expanduser().resolve()
    return str(uuid.uuid5(uuid.NAMESPACE_URL, f"jinwu-bot:{root}"))


def bot_actor(base: str | Path) -> dict[str, Any]:
    return {"kind": BOT_KIND, "thread_id": bot_thread_id(base)}


def ensure_bot_binding(base: str | Path):
    """Create (or return) the bot conversation's ordinary run workspace."""

    from jw.workspaces import ensure_thread_workspace

    return ensure_thread_workspace(
        bot_thread_id(base), base, first_request=FIRST_REQUEST
    )


def read_bot_state(service) -> dict[str, int]:
    with service.store.transaction(write=False) as conn:
        return {
            "initialized": TaskStore.get_value(conn, INITIALIZED_KEY, 0),
            "materialized": TaskStore.get_value(conn, MATERIALIZED_KEY, 0),
            "paused": TaskStore.get_value(conn, PAUSED_KEY, 0),
            "record_present": TaskStore.get_value(conn, RECORD_PRESENT_KEY, 0),
        }


_STATE_ALIASES = {
    "initialized": INITIALIZED_KEY,
    "materialized": MATERIALIZED_KEY,
    "paused": PAUSED_KEY,
    "record_present": RECORD_PRESENT_KEY,
}


def write_bot_state(service, **values: int) -> None:
    unknown = set(values) - set(_STATE_ALIASES)
    if unknown:
        raise ValueError(f"Unknown bot state keys: {sorted(unknown)}")
    with service.store.transaction() as conn:
        for name, value in values.items():
            TaskStore.set_value(conn, _STATE_ALIASES[name], value)


def init_task_cursors(service) -> None:
    """Baseline: never replay task history that predates the bot.

    Every task that already has activity settles at its newest row; tasks
    created later start with no cursor row and wake from their first event.
    """

    with service.store.transaction() as conn:
        conn.execute(
            "INSERT OR IGNORE INTO bot_task_cursor(task_id, cursor) "
            "SELECT task_id, MAX(rowid) FROM records "
            "WHERE kind='activity' GROUP BY task_id"
        )
        TaskStore.set_value(conn, INITIALIZED_KEY, 1)


def task_cursor(service, task_id: str) -> int:
    with service.store.transaction(write=False) as conn:
        row = conn.execute(
            "SELECT cursor FROM bot_task_cursor WHERE task_id=?", (task_id,)
        ).fetchone()
        return row[0] if row is not None else 0


def advance_task_cursor(service, task_id: str, cursor_to: int) -> None:
    with service.store.transaction() as conn:
        conn.execute(
            "INSERT INTO bot_task_cursor(task_id,cursor) VALUES(?,?) "
            "ON CONFLICT(task_id) DO UPDATE SET cursor=excluded.cursor",
            (task_id, cursor_to),
        )


def enqueue_wake(
    service,
    task_id: str,
    cursor_from: int,
    cursor_to: int,
    message: str,
    *,
    now: str,
    recipient: str | None = None,
) -> dict[str, Any]:
    """Persist one wake batch before any turn is started (crash-safe outbox)."""

    batch = f"{task_id}:{cursor_to}"
    with service.store.transaction() as conn:
        existing = conn.execute(
            "SELECT batch FROM bot_outbox WHERE batch=?", (batch,)
        ).fetchone()
        if existing is not None:
            return {"batch": batch, "already_queued": True}
        conn.execute(
            "INSERT INTO bot_outbox VALUES (?,?,?,?,?,?,?,?,?,?,?)",
            (
                batch,
                task_id,
                cursor_from,
                cursor_to,
                QUEUED,
                None,
                0,
                message,
                now,
                now,
                recipient,
            ),
        )
        return {"batch": batch, "already_queued": False}


def queued_wake(service) -> dict[str, Any] | None:
    with service.store.transaction(write=False) as conn:
        row = conn.execute(
            "SELECT * FROM bot_outbox WHERE state=? AND recipient IS NULL ORDER BY created_at LIMIT 1",
            (QUEUED,),
        ).fetchone()
        return dict(row) if row is not None else None


def settle_wake(service, batch: str, *, turn_id: str | None, failed: bool = False):
    """Mark a wake delivered/failed and advance the task's delivery cursor."""

    with service.store.transaction() as conn:
        row = conn.execute(
            "SELECT task_id,cursor_to,recipient FROM bot_outbox WHERE batch=?", (batch,)
        ).fetchone()
        if row is None:
            return
        from jw.tasks.service import now as task_now

        conn.execute(
            "UPDATE bot_outbox SET state=?, turn_id=?, updated_at=? WHERE batch=?",
            (FAILED if failed else DELIVERED, turn_id, task_now(), batch),
        )
        conn.execute(
            "INSERT INTO bot_task_cursor(task_id,cursor) VALUES(?,?) "
            "ON CONFLICT(task_id) DO UPDATE SET cursor=excluded.cursor",
            (row["task_id"], row["cursor_to"]),
        )
        from jw.bot.swarm import swarm_id_from_batch_target

        swarm_id = swarm_id_from_batch_target(row["task_id"])
        if swarm_id:
            branch_rows = conn.execute(
                "SELECT task_id FROM bot_swarm_branches WHERE swarm_id=? AND task_id IS NOT NULL",
                (swarm_id,),
            ).fetchall()
            for branch in branch_rows:
                conn.execute(
                    "INSERT INTO bot_task_cursor(task_id,cursor) VALUES(?,?) "
                    "ON CONFLICT(task_id) DO UPDATE SET cursor=MAX(cursor, excluded.cursor)",
                    (branch["task_id"], row["cursor_to"]),
                )
        if not failed and row["recipient"] is None:
            TaskStore.set_value(conn, MATERIALIZED_KEY, 1)


def count_wake_attempt(service, batch: str) -> int:
    from jw.tasks.service import now as task_now

    with service.store.transaction() as conn:
        conn.execute(
            "UPDATE bot_outbox SET attempts=attempts+1, updated_at=? WHERE batch=?",
            (task_now(), batch),
        )
        return conn.execute(
            "SELECT attempts FROM bot_outbox WHERE batch=?", (batch,)
        ).fetchone()[0]


def wake_context_for_turn(
    service,
    thread_id: str,
    active_turn: str | None,
    *,
    completed_turns: set[str] | frozenset[str] = frozenset(),
):
    """Resolve the wake batch behind the caller's turn, or None.

    Attribution is bound to the durable outbox, never guessed from the
    conversation alone: a delivered row matches the active turn id; while a
    turn is still being registered the single in-flight queued row is the
    only possible wake delivery for the bot thread. When the persisted
    active-turn snapshot lags the running turn (``_save_state`` defers
    writes for large state files), fall back to the newest delivered wake
    whose turn the snapshot has not recorded as completed: the outbox
    settle is synchronous, so it is the ledger of which wake is live.
    Over-attribution merely applies the user-override guard; missing
    attribution would silently skip it.
    """

    def _wake_payload(row_data) -> dict[str, Any]:
        payload = {
            "batch": row_data["batch"],
            "task_id": row_data["task_id"],
            "cursor_to": row_data["cursor_to"],
        }
        from jw.bot.swarm import swarm_id_from_batch_target

        swarm_id = swarm_id_from_batch_target(row_data["task_id"])
        if swarm_id:
            payload["swarm_id"] = swarm_id
        return payload

    recipient = None if thread_id == bot_thread_id(service.base) else thread_id
    if active_turn is not None:
        with service.store.transaction(write=False) as conn:
            row = conn.execute(
                "SELECT batch,task_id,cursor_to FROM bot_outbox "
                "WHERE state=? AND turn_id=? AND recipient IS ? ORDER BY updated_at DESC LIMIT 1",
                (DELIVERED, active_turn, recipient),
            ).fetchone()
            if row is not None:
                return _wake_payload(row)
            queued = conn.execute(
                "SELECT batch,task_id,cursor_to FROM bot_outbox WHERE state=? AND recipient IS ?",
                (QUEUED, recipient),
            ).fetchall()
            if len(queued) == 1:
                return _wake_payload(queued[0])
        return None
    with service.store.transaction(write=False) as conn:
        row = conn.execute(
            "SELECT batch,task_id,cursor_to,turn_id FROM bot_outbox "
            "WHERE state=? AND turn_id IS NOT NULL AND recipient IS ? "
            "ORDER BY updated_at DESC LIMIT 1",
            (DELIVERED, recipient),
        ).fetchone()
    if row is None or row["turn_id"] in completed_turns:
        return None
    return _wake_payload(row)


def pending_activity(service, limit: int = 500) -> list[dict[str, Any]]:
    """Individual wakes only. Branch progress is handled by swarm settlement.

    Filter before LIMIT so held progress cannot hide a user's comment. After
    a worker submits its result, the runtime can still report a final state
    change for the same run. That is not another delivery.
    """

    with service.store.transaction(write=False) as conn:
        rows = conn.execute(
            """
            SELECT r.rowid AS rid, r.task_id, r.document
            FROM records r JOIN tasks t ON t.id=r.task_id
            LEFT JOIN bot_task_cursor c ON c.task_id=r.task_id
            LEFT JOIN bot_swarms s ON s.id=json_extract(t.document,'$.swarm_id')
            WHERE r.kind='activity' AND r.rowid > COALESCE(c.cursor, 0)
              AND json_extract(t.document,'$.created_by.kind') IS NOT 'research'
              AND json_extract(r.document,'$.actor.kind') IS NOT ?
              AND (json_extract(r.document,'$.actor.kind')='user'
                OR json_extract(t.document,'$.swarm_role') IS NOT 'branch'
                OR (COALESCE(s.status, '') NOT IN ('proposed', 'running')
                    AND NOT (json_extract(r.document,'$.type')='dispatch_updated'
                             AND json_extract(t.document,'$.status') IN ('done','canceled'))))
            ORDER BY r.rowid LIMIT ?
            """,
            (BOT_KIND, limit),
        ).fetchall()
    result = []
    for row in rows:
        document = json.loads(row["document"])
        result.append(
            {
                "rowid": row["rid"],
                "task_id": row["task_id"],
                "type": document.get("type"),
                "actor": document.get("actor"),
                "data": document.get("data"),
                "seq": document.get("seq"),
            }
        )
    return result


def max_activity_rowid(service) -> int:
    with service.store.transaction(write=False) as conn:
        row = conn.execute(
            "SELECT COALESCE(MAX(rowid), 0) FROM records WHERE kind='activity'"
        ).fetchone()
        return row[0]


def resolve_task_project_workspace(
    service, task_doc: dict[str, Any] | None
) -> Path | None:
    """Resolve the absolute run/project workspace for a dispatched task."""
    if not isinstance(task_doc, dict):
        return None
    latest = task_doc.get("latest_dispatch") or {}
    if isinstance(latest, dict):
        raw_ws = str(latest.get("workspace") or "").strip()
        if raw_ws:
            return Path(raw_ws).expanduser().resolve()
        ws_rel = str(latest.get("workspace_path") or "").strip()
        if ws_rel:
            candidate = Path(ws_rel)
            if not candidate.is_absolute():
                candidate = Path(service.base) / ws_rel
            return candidate.resolve()
        tid = str(latest.get("thread_id") or "").strip()
    else:
        tid = ""
    if not tid:
        tid = str(task_doc.get("assigned_thread_id") or "").strip()
    if tid:
        try:
            from jw.workspaces import read_binding

            binding = read_binding(tid, service.base)
            if binding and binding.workspace:
                return Path(binding.workspace).expanduser().resolve()
        except Exception:
            pass
    return None


def _resolve_bot_memories_dir() -> Path:
    import os

    env_dir = (
        os.environ.get("JW_MEMORIES_DIR", "").strip()
        or os.environ.get("JW_MEMORY_DIR", "").strip()
    )
    if env_dir:
        return Path(env_dir).expanduser()
    from jw.paths import MEMORIES_DIR

    return Path(MEMORIES_DIR).expanduser()


def record_delegation_memory(
    base: str | Path,
    *,
    summary: str,
    observation: str,
    why_it_matters: str,
    evidence: str = "",
    project_workspace: str | Path | None = None,
    bot_id: str = "jinwu",
    memory_type: str = "episodic",
    memory_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Record a concise delegation/swarm outcome into Bot memory and Project memory.

    Best-effort: never raises on memory store issues so task/swarm operations
    remain rock-solid.
    """
    import logging

    logger = logging.getLogger(__name__)
    clean_summary = " ".join((summary or "").split())[:220]
    clean_obs = (observation or "").strip()[:3000]
    clean_why = (why_it_matters or "").strip()[:1000]
    if not clean_summary or not clean_obs or not clean_why:
        return {}
    try:
        from jw.config import MemoryControls, get_effective_config

        controls = MemoryControls.from_config(get_effective_config())
        if not controls.observations_enabled:
            return {}
    except Exception:
        pass

    try:
        from jw.memory import (
            MemoryScope,
            MemorySourceType,
            MemoryType,
            record_observation_file,
        )
        from jw.memory.project import resolve_project_id
    except Exception:
        return {}

    target_dir = (
        Path(memory_dir).expanduser()
        if memory_dir is not None
        else _resolve_bot_memories_dir()
    )
    session_id = bot_thread_id(base)
    mem_type = MemoryType(memory_type)
    results: dict[str, Any] = {}

    def _call_record(**kwargs: Any) -> dict[str, Any]:
        try:
            return record_observation_file(**kwargs)
        except TypeError:
            # Backward-compatible fallback if optional kwargs are not yet present.
            fallback = {
                k: v
                for k, v in kwargs.items()
                if k not in {"bot_id", "source_bot_id", "kind"}
            }
            return record_observation_file(**fallback)

    # 1. Layer 1 — Bot memory (金乌 bot's own orchestration/delegation history)
    source_type_delegation = getattr(
        MemorySourceType, "DELEGATION", MemorySourceType.TURN
    )
    bot_scope = getattr(MemoryScope, "BOT", None)
    if bot_scope is not None:
        try:
            results["bot"] = _call_record(
                memory_dir=target_dir,
                project_id=resolve_project_id(project_workspace or base),
                bot_id=bot_id,
                source_bot_id=bot_id,
                memory_type=mem_type,
                summary=clean_summary,
                observation=clean_obs,
                why_it_matters=clean_why,
                scope=bot_scope,
                source_type=source_type_delegation,
                source_session_id=session_id,
                source_agent="jinwu-bot",
                evidence=evidence or None,
            )
        except Exception:
            logger.debug("Delegation bot memory harvest failed", exc_info=True)

    # 2. Layer 2 — Project memory (shared across all tasks/threads in the project)
    if project_workspace is not None:
        try:
            proj_path = Path(project_workspace).expanduser()
            proj_id = resolve_project_id(proj_path)
            results["project"] = _call_record(
                memory_dir=target_dir,
                project_id=proj_id,
                source_bot_id=bot_id,
                memory_type=mem_type,
                summary=clean_summary,
                observation=clean_obs,
                why_it_matters=clean_why,
                scope=MemoryScope.PROJECT,
                source_type=source_type_delegation,
                source_session_id=session_id,
                source_agent="jinwu-bot",
                evidence=evidence or None,
                workspace_dir=proj_path,
            )
        except Exception:
            logger.debug("Delegation project memory harvest failed", exc_info=True)

    return results
