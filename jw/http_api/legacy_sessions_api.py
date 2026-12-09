"""Read-only compatibility endpoints for historical LangGraph sessions.

The standalone Codex server does not run a LangGraph checkpointer.  These
endpoints expose the subset of the old session API needed to browse existing
checkpoint history.  They intentionally open ``sessions.db`` in SQLite
read-only mode and never call the checkpointer setup or pruning paths.
"""

from __future__ import annotations

import json
import os
import sqlite3
from collections.abc import Mapping
from datetime import datetime
from pathlib import Path
from typing import Any

import aiosqlite
from langchain_core.messages import BaseMessage, message_to_dict
from langgraph.checkpoint.serde.jsonplus import JsonPlusSerializer
from langgraph.checkpoint.sqlite.aio import AsyncSqliteSaver
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from jw.sessions import (
    AGENT_NAME,
    _load_checkpoint_messages,
    _unwrap_messages_seed,
)
from jw.workspaces import read_binding

DEFAULT_SESSION_LIMIT = 50
MAX_SESSION_LIMIT = 100
MAX_HISTORY_LIMIT = 500
MAX_ID_LENGTH = 200


class _LegacySessionUnavailable(Exception):
    """The legacy store exists but cannot be decoded safely."""


class _ReadOnlyAsyncSqliteSaver(AsyncSqliteSaver):
    """AsyncSqliteSaver whose connection and schema are strictly read-only."""

    async def setup(self) -> None:
        # ``AsyncSqliteSaver.aget_tuple`` calls setup(), which normally creates
        # tables and indexes.  The connection below uses mode=ro as a second
        # guard against accidental writes.
        self.is_setup = True


def _workspace_root() -> Path | None:
    value = os.environ.get("JW_WORKSPACE_DIR", "").strip()
    if not value:
        return None
    try:
        return Path(value).expanduser().resolve()
    except OSError:
        return None


def _database_path() -> Path:
    override = os.environ.get("JW_DATA_DIR", "").strip()
    if override:
        return Path(override).expanduser() / "sessions.db"
    from jw.paths import DATA_DIR

    return DATA_DIR / "sessions.db"


def _read_only_uri(path: Path) -> str:
    return f"{path.resolve().as_uri()}?mode=ro"


async def _open_store() -> tuple[aiosqlite.Connection, _ReadOnlyAsyncSqliteSaver]:
    path = _database_path()
    if not path.is_file():
        raise FileNotFoundError(path)
    conn = await aiosqlite.connect(_read_only_uri(path), uri=True, timeout=30.0)
    try:
        saver = _ReadOnlyAsyncSqliteSaver(conn, serde=JsonPlusSerializer())
        if not await _table_exists(conn, "checkpoints"):
            await conn.close()
            raise FileNotFoundError("checkpoints table")
        return conn, saver
    except Exception:
        await conn.close()
        raise


async def _table_exists(conn: aiosqlite.Connection, table: str) -> bool:
    async with conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)
    ) as cursor:
        return await cursor.fetchone() is not None


def _parse_metadata(value: Any) -> dict[str, Any]:
    if value is None:
        return {}
    if isinstance(value, dict):
        return value
    try:
        parsed = json.loads(value)
    except (TypeError, ValueError) as exc:
        raise _LegacySessionUnavailable("invalid checkpoint metadata") from exc
    if not isinstance(parsed, dict):
        raise _LegacySessionUnavailable("checkpoint metadata is not an object")
    return parsed


def _is_main_metadata(metadata: Mapping[str, Any]) -> bool:
    return metadata.get("agent_name") == AGENT_NAME and metadata.get("graph_id") in (
        None,
        AGENT_NAME,
    )


def _resolved_path(value: Any) -> Path | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return Path(value).expanduser().resolve()
    except OSError:
        return None


def _workspace_matches(
    metadata: Mapping[str, Any], thread_id: str, workspace: Path
) -> bool:
    for key in ("workspace_dir", "base_workspace_dir"):
        candidate = _resolved_path(metadata.get(key))
        if candidate == workspace:
            return True

    relative = metadata.get("workspace_path")
    if not isinstance(relative, str) or not relative:
        return False
    owner = metadata.get("workspace_scope_thread_id") or thread_id
    if not isinstance(owner, str):
        return False
    try:
        binding = read_binding(owner, workspace)
    except (OSError, ValueError):
        return False
    if binding is None:
        return False
    candidate = _resolved_path(binding.workspace)
    return candidate is not None and (
        candidate == workspace or workspace in candidate.parents
    )


def _valid_id(value: Any) -> bool:
    return (
        isinstance(value, str)
        and 0 < len(value) <= MAX_ID_LENGTH
        and "\x00" not in value
    )


def _limit(request: Request, maximum: int, default: int) -> int:
    raw = request.query_params.get("limit")
    if raw is None or raw == "":
        return default
    try:
        value = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError("limit must be an integer") from exc
    if value < 1 or value > maximum:
        raise ValueError(f"limit must be between 1 and {maximum}")
    return value


def _error(message: str, status: int) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


def _jsonable(value: Any) -> Any:
    if isinstance(value, BaseMessage):
        return message_to_dict(value)
    if isinstance(value, Mapping):
        return {str(key): _jsonable(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_jsonable(item) for item in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    if isinstance(value, datetime):
        return value.isoformat()
    inner = getattr(value, "value", None)
    if isinstance(inner, (list, tuple, Mapping)):
        return _jsonable(inner)
    try:
        json.dumps(value)
    except (TypeError, ValueError):
        return str(value)
    return value


def _checkpoint_created_at(checkpoint: Mapping[str, Any]) -> str | None:
    value = checkpoint.get("ts") or checkpoint.get("created_at")
    return value if isinstance(value, str) else None


async def _thread_rows(
    conn: aiosqlite.Connection,
    thread_id: str | None = None,
    workspace: Path | None = None,
) -> list[dict[str, Any]]:
    query = (
        "SELECT rowid, thread_id, checkpoint_id, parent_checkpoint_id, "
        "type, checkpoint, metadata FROM checkpoints WHERE checkpoint_ns = ''"
    )
    params: tuple[Any, ...] = ()
    if thread_id is not None:
        query += " AND thread_id = ?"
        params = (thread_id,)
    query += " ORDER BY rowid ASC"
    async with conn.execute(query, params) as cursor:
        raw_rows = await cursor.fetchall()

    rows: list[dict[str, Any]] = []
    serde = JsonPlusSerializer()
    for rowid, tid, cid, parent, blob_type, blob, metadata_blob in raw_rows:
        metadata = _parse_metadata(metadata_blob)
        if not _is_main_metadata(metadata):
            continue
        if not _valid_id(tid) or not _valid_id(cid):
            continue
        if workspace is not None and not _workspace_matches(metadata, tid, workspace):
            continue
        try:
            checkpoint = serde.loads_typed((blob_type, blob))
        except Exception as exc:
            raise _LegacySessionUnavailable("checkpoint cannot be decoded") from exc
        if not isinstance(checkpoint, Mapping):
            raise _LegacySessionUnavailable("checkpoint is not an object")
        rows.append(
            {
                "rowid": rowid,
                "thread_id": tid,
                "checkpoint_id": cid,
                "parent_checkpoint_id": parent,
                "metadata": metadata,
                "checkpoint": checkpoint,
                "type": blob_type,
            }
        )
    return rows


def _metadata_response(row: Mapping[str, Any]) -> dict[str, Any]:
    checkpoint = row["checkpoint"]
    return {
        "checkpoint_id": row["checkpoint_id"],
        "parent_checkpoint_id": row["parent_checkpoint_id"],
        "created_at": _checkpoint_created_at(checkpoint),
        "metadata": _jsonable(row["metadata"]),
    }


def _state_values(checkpoint: Mapping[str, Any], messages: list[Any]) -> dict[str, Any]:
    channel_values = checkpoint.get("channel_values") or {}
    values = _jsonable(channel_values)
    if not isinstance(values, dict):
        values = {}
    values["messages"] = _jsonable(messages)
    return values


async def _checkpoint_id_exists(
    conn: aiosqlite.Connection, thread_id: str, checkpoint_id: str
) -> bool:
    async with conn.execute(
        "SELECT 1 FROM checkpoints WHERE thread_id = ? AND checkpoint_id = ? LIMIT 1",
        (thread_id, checkpoint_id),
    ) as cursor:
        return await cursor.fetchone() is not None


async def _verify_parent_chain(
    conn: aiosqlite.Connection,
    rows: list[dict[str, Any]],
    thread_id: str,
    target_id: str,
) -> None:
    by_id = {row["checkpoint_id"]: row for row in rows}
    current = target_id
    seen: set[str] = set()
    has_seed = False
    while current:
        if current in seen:
            raise _LegacySessionUnavailable("checkpoint parent cycle")
        seen.add(current)
        row = by_id.get(current)
        if row is None:
            if await _checkpoint_id_exists(conn, thread_id, current):
                raise _LegacySessionUnavailable("checkpoint parent is out of scope")
            if has_seed:
                return
            raise _LegacySessionUnavailable("checkpoint parent missing")
        channel_values = row["checkpoint"].get("channel_values") or {}
        if isinstance(channel_values, Mapping):
            has_seed = (
                has_seed
                or _unwrap_messages_seed(channel_values.get("messages")) is not None
            )
        current = row["parent_checkpoint_id"]


async def get_legacy_sessions(request: Request) -> JSONResponse:
    workspace = _workspace_root()
    if workspace is None or not workspace.is_dir():
        return JSONResponse({"sessions": []}, headers={"Cache-Control": "no-store"})
    try:
        limit = _limit(request, MAX_SESSION_LIMIT, DEFAULT_SESSION_LIMIT)
    except ValueError as exc:
        return _error(str(exc), 400)
    conn: aiosqlite.Connection | None = None
    try:
        conn, _saver = await _open_store()
        rows = await _thread_rows(conn, workspace=workspace)
        sessions: dict[str, dict[str, Any]] = {}
        for row in rows:
            item = sessions.setdefault(
                row["thread_id"],
                {
                    "thread_id": row["thread_id"],
                    "updated_at": None,
                    "workspace_dir": str(workspace),
                },
            )
            updated = row["metadata"].get("updated_at")
            if isinstance(updated, str) and (
                item["updated_at"] is None or updated > item["updated_at"]
            ):
                item["updated_at"] = updated
        result = sorted(
            sessions.values(),
            key=lambda item: item["updated_at"] or "",
            reverse=True,
        )[:limit]
        return JSONResponse({"sessions": result}, headers={"Cache-Control": "no-store"})
    except FileNotFoundError:
        return JSONResponse({"sessions": []}, headers={"Cache-Control": "no-store"})
    except (sqlite3.Error, OSError, _LegacySessionUnavailable, ValueError):
        return _error("legacy_session_unavailable", 503)
    finally:
        if conn is not None:
            await conn.close()


async def get_legacy_session_history(request: Request) -> JSONResponse:
    thread_id = request.path_params.get("thread_id")
    workspace = _workspace_root()
    if not _valid_id(thread_id):
        return _error("invalid_thread_id", 400)
    if workspace is None or not workspace.is_dir():
        return JSONResponse({"checkpoints": []}, headers={"Cache-Control": "no-store"})
    conn: aiosqlite.Connection | None = None
    try:
        conn, _saver = await _open_store()
        rows = await _thread_rows(conn, thread_id, workspace)
        if not rows:
            return _error("not_found", 404)
        rows.sort(key=lambda row: row["rowid"])
        try:
            limit = _limit(request, MAX_HISTORY_LIMIT, MAX_HISTORY_LIMIT)
        except ValueError as exc:
            return _error(str(exc), 400)
        return JSONResponse(
            {"checkpoints": [_metadata_response(row) for row in rows[-limit:]]},
            headers={"Cache-Control": "no-store"},
        )
    except FileNotFoundError:
        return JSONResponse({"checkpoints": []}, headers={"Cache-Control": "no-store"})
    except (sqlite3.Error, OSError, _LegacySessionUnavailable, ValueError):
        return _error("legacy_session_unavailable", 503)
    finally:
        if conn is not None:
            await conn.close()


async def get_legacy_session_state(request: Request) -> JSONResponse:
    thread_id = request.path_params.get("thread_id")
    checkpoint_id = request.query_params.get("checkpointId")
    workspace = _workspace_root()
    if not _valid_id(thread_id):
        return _error("invalid_thread_id", 400)
    if not _valid_id(checkpoint_id):
        return _error("invalid_checkpoint_id", 400)
    if workspace is None or not workspace.is_dir():
        return _error("not_found", 404)
    conn: aiosqlite.Connection | None = None
    try:
        conn, saver = await _open_store()
        rows = await _thread_rows(conn, thread_id, workspace)
        selected = next(
            (row for row in rows if row["checkpoint_id"] == checkpoint_id), None
        )
        if selected is None:
            return _error("not_found", 404)
        await _verify_parent_chain(conn, rows, thread_id, checkpoint_id)
        target = await saver.aget_tuple(
            {
                "configurable": {
                    "thread_id": thread_id,
                    "checkpoint_ns": "",
                    "checkpoint_id": checkpoint_id,
                }
            }
        )
        if target is None:
            return _error("not_found", 404)
        messages = await _load_checkpoint_messages(
            saver, thread_id, checkpoint_id=checkpoint_id
        )
        checkpoint = target.checkpoint
        return JSONResponse(
            {
                "thread_id": thread_id,
                "checkpoint_id": checkpoint_id,
                "parent_checkpoint_id": selected["parent_checkpoint_id"],
                "created_at": _checkpoint_created_at(checkpoint),
                "metadata": _jsonable(target.metadata),
                "values": _state_values(checkpoint, messages),
            },
            headers={"Cache-Control": "no-store"},
        )
    except FileNotFoundError:
        return _error("not_found", 404)
    except (sqlite3.Error, OSError, _LegacySessionUnavailable, ValueError, TypeError):
        return _error("legacy_session_unavailable", 503)
    finally:
        if conn is not None:
            await conn.close()


LEGACY_SESSION_ROUTES = [
    Route("/api/legacy/sessions", get_legacy_sessions, methods=["GET"]),
    Route(
        "/api/legacy/sessions/{thread_id}/history",
        get_legacy_session_history,
        methods=["GET"],
    ),
    Route(
        "/api/legacy/sessions/{thread_id}/state",
        get_legacy_session_state,
        methods=["GET"],
    ),
]
