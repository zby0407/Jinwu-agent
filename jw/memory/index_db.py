"""SQLite WAL index, CJK-bigram FTS5 search, optional vector store, and audit history.

Derived index stored at ``<memory_dir>/.index.sqlite3``. Markdown files on disk
remain the human-inspectable source of truth; ``sync_from_disk()`` reconciles
file ``(mtime_ns, file_size)`` deltas automatically so direct disk or WebUI
edits are always reflected on the next search, stats, or consolidation call.
"""

from __future__ import annotations

import json
import logging
import os
import sqlite3
import uuid
from collections.abc import Callable, Iterable, Mapping, Sequence
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import yaml

from .scoring import (
    build_fts5_match_query,
    cosine_similarity,
    pack_embedding,
    tokenize_fts,
    unpack_embedding,
)
from .types import (
    DEFAULT_BOT_ID,
    MemoryHistoryEntry,
    MemoryKind,
    MemoryScope,
    MemoryType,
    ObservationRelation,
    ObservationSearchDocument,
    sanitize_bot_id,
)

logger = logging.getLogger(__name__)

INDEX_DB_FILENAME = ".index.sqlite3"
EmbedderFn = Callable[[str], Sequence[float] | None]


def memory_composite_key(scope: MemoryScope | str, scope_id: str, memory_id: str) -> str:
    """Return a globally unique composite key ``{scope}:{scope_id}:{id}``."""
    scope_val = scope.value if isinstance(scope, MemoryScope) else str(scope)
    return f"{scope_val}:{scope_id}:{memory_id}"


def partition_key_for(scope: MemoryScope | str, scope_id: str = "") -> str:
    """Return the consolidation partition key ``{scope}:{scope_id}``."""
    scope_val = scope.value if isinstance(scope, MemoryScope) else str(scope)
    return f"{scope_val}:{scope_id}"


def _utc_now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _coerce_timestamp_str(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            return value.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        return value.strftime("%Y-%m-%dT%H:%M:%S")
    if hasattr(value, "isoformat") and not isinstance(value, str):
        return str(value.isoformat())
    text = str(value).strip()
    return text or None


def _parse_observation_file_raw(
    root: Path,
    path: Path,
) -> dict[str, Any] | None:
    """Parse one observation markdown file into an indexable row dict."""
    try:
        stat_info = path.stat()
        text = path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    if not text.startswith("---\n"):
        return None
    try:
        frontmatter_str, body = text.removeprefix("---\n").split("\n---\n", 1)
        raw = yaml.safe_load(frontmatter_str)
    except (ValueError, yaml.YAMLError):
        return None
    if not isinstance(raw, dict):
        return None

    mem_id = str(raw.get("id") or "").strip()
    summary = str(raw.get("summary") or "").strip()
    if not mem_id or not summary:
        return None

    try:
        memory_type = MemoryType(str(raw.get("memory_type") or ""))
        scope = MemoryScope(str(raw.get("scope") or ""))
    except ValueError:
        return None

    raw_kind = str(raw.get("kind") or MemoryKind.OBSERVATION.value).strip()
    try:
        kind = MemoryKind(raw_kind)
    except ValueError:
        kind = MemoryKind.OBSERVATION

    status = str(raw.get("status") or "active").strip()
    if status not in {"active", "invalidated"}:
        return None

    try:
        rel_path = path.relative_to(root).as_posix()
    except ValueError:
        return None

    # Validate related_observations strictly so malformed entries do not crash sync
    raw_related = raw.get("related_observations")
    related_list: list[dict[str, str]] = []
    if raw_related is not None:
        if not isinstance(raw_related, list):
            return None
        for entry in raw_related:
            if not isinstance(entry, dict):
                return None
            r_id = str(entry.get("id") or "").strip()
            r_reason = str(entry.get("reason") or "").strip()
            r_linked = _coerce_timestamp_str(entry.get("linked_at")) or ""
            try:
                r_rel = ObservationRelation(str(entry.get("relation") or ""))
            except ValueError:
                return None
            if not r_id or not r_reason or not r_linked:
                return None
            related_list.append(
                {
                    "id": r_id,
                    "relation": r_rel.value,
                    "reason": r_reason,
                    "linked_at": r_linked,
                }
            )

    project_id_raw = raw.get("project_id")
    project_id = str(project_id_raw).strip() if project_id_raw is not None else None
    if project_id == "":
        project_id = None

    bot_id_raw = raw.get("bot_id")
    bot_id = sanitize_bot_id(str(bot_id_raw)) if bot_id_raw is not None else None

    # Derive scope_id from frontmatter or directory structure.
    parts = Path(rel_path).parts
    if scope == MemoryScope.PROJECT:
        if not project_id and len(parts) >= 4 and parts[1] == "projects":
            project_id = parts[2]
        scope_id = project_id or ""
    elif scope == MemoryScope.BOT:
        if not bot_id:
            if len(parts) >= 4 and parts[1] == "bots":
                bot_id = sanitize_bot_id(parts[2])
            else:
                bot_id = DEFAULT_BOT_ID
        scope_id = bot_id
    else:
        scope_id = ""

    created_at = _coerce_timestamp_str(raw.get("created_at"))
    updated_at = _coerce_timestamp_str(raw.get("updated_at"))
    valid_at = _coerce_timestamp_str(raw.get("valid_at")) or created_at
    invalid_at = _coerce_timestamp_str(raw.get("invalid_at"))
    expired_at = _coerce_timestamp_str(raw.get("expired_at"))
    if invalid_at is not None:
        status = "invalidated"

    superseded_by_raw = raw.get("superseded_by")
    superseded_by = str(superseded_by_raw).strip() if superseded_by_raw else None

    try:
        confidence = float(raw.get("confidence", 0.7))
    except (TypeError, ValueError):
        confidence = 0.7
    confidence = max(0.0, min(1.0, confidence))

    try:
        confirmation_count = max(0, int(raw.get("confirmation_count", 0)))
    except (TypeError, ValueError):
        confirmation_count = 0

    decay_k_raw = raw.get("decay_k")
    try:
        decay_k = float(decay_k_raw) if decay_k_raw is not None else None
    except (TypeError, ValueError):
        decay_k = None

    pinned = bool(raw.get("pinned", False))
    content_hash_raw = raw.get("content_hash")
    content_hash = str(content_hash_raw).strip() if content_hash_raw else None

    try:
        injected_count = max(0, int(raw.get("injected_count", 0)))
    except (TypeError, ValueError):
        injected_count = 0
    try:
        hit_count = max(0, int(raw.get("hit_count", 0)))
    except (TypeError, ValueError):
        hit_count = 0

    source_bot_id_raw = raw.get("source_bot_id")
    source_bot_id = (
        sanitize_bot_id(str(source_bot_id_raw)) if source_bot_id_raw else None
    )

    source_raw = raw.get("source")
    source_json = json.dumps(source_raw, ensure_ascii=False) if isinstance(source_raw, dict) else None

    return {
        "key": memory_composite_key(scope, scope_id, mem_id),
        "id": mem_id,
        "scope": scope.value,
        "scope_id": scope_id,
        "project_id": project_id,
        "bot_id": bot_id,
        "memory_type": memory_type.value,
        "kind": kind.value,
        "status": status,
        "summary": summary,
        "body": body,
        "raw_text": text,
        "path": f"/memories/{rel_path}",
        "file_path": rel_path,
        "mtime_ns": int(stat_info.st_mtime_ns),
        "file_size": int(stat_info.st_size),
        "created_at": created_at,
        "updated_at": updated_at,
        "valid_at": valid_at,
        "invalid_at": invalid_at,
        "expired_at": expired_at,
        "superseded_by": superseded_by,
        "confidence": confidence,
        "confirmation_count": confirmation_count,
        "decay_k": decay_k,
        "pinned": 1 if pinned else 0,
        "content_hash": content_hash,
        "injected_count": injected_count,
        "hit_count": hit_count,
        "source_bot_id": source_bot_id,
        "source_json": source_json,
        "related_json": json.dumps(related_list, ensure_ascii=False),
    }


def _row_to_document(
    row: sqlite3.Row,
) -> tuple[ObservationSearchDocument, list[dict[str, str]]]:
    related_raw = json.loads(row["related_json"] or "[]")
    doc = ObservationSearchDocument(
        observation_id=row["id"],
        path=row["path"],
        memory_type=MemoryType(row["memory_type"]),
        scope=MemoryScope(row["scope"]),
        summary=row["summary"],
        body=row["body"],
        text=row["raw_text"],
        project_id=row["project_id"],
        bot_id=row["bot_id"],
        kind=MemoryKind(row["kind"] or MemoryKind.OBSERVATION.value),
        status=row["status"] or "active",
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        valid_at=row["valid_at"],
        invalid_at=row["invalid_at"],
        expired_at=row["expired_at"],
        superseded_by=row["superseded_by"],
        confidence=float(row["confidence"]),
        confirmation_count=int(row["confirmation_count"]),
        decay_k=float(row["decay_k"]) if row["decay_k"] is not None else None,
        pinned=bool(row["pinned"]),
        content_hash=row["content_hash"],
        injected_count=int(row["injected_count"]),
        hit_count=int(row["hit_count"]),
        source_bot_id=row["source_bot_id"],
    )
    return doc, related_raw


class MemoryIndexDB:
    """SQLite WAL index + CJK-bigram FTS5 + optional vectors + audit history."""

    def __init__(self, memory_dir: str | Path) -> None:
        self.memory_dir = Path(memory_dir).expanduser()
        self.db_path = self.memory_dir / INDEX_DB_FILENAME

    @contextmanager
    def connect(self):
        self.memory_dir.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=30.0)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA synchronous=NORMAL")
            conn.execute("PRAGMA busy_timeout=10000")
            self._ensure_schema(conn)
            with conn:
                yield conn
        finally:
            conn.close()

    def _ensure_schema(self, conn: sqlite3.Connection) -> None:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS memories (
                key TEXT PRIMARY KEY,
                id TEXT NOT NULL,
                scope TEXT NOT NULL,
                scope_id TEXT NOT NULL DEFAULT '',
                project_id TEXT,
                bot_id TEXT,
                memory_type TEXT NOT NULL,
                kind TEXT NOT NULL DEFAULT 'observation',
                status TEXT NOT NULL DEFAULT 'active',
                summary TEXT NOT NULL,
                body TEXT NOT NULL,
                raw_text TEXT NOT NULL,
                path TEXT NOT NULL,
                file_path TEXT NOT NULL UNIQUE,
                mtime_ns INTEGER NOT NULL,
                file_size INTEGER NOT NULL,
                created_at TEXT,
                updated_at TEXT,
                valid_at TEXT,
                invalid_at TEXT,
                expired_at TEXT,
                superseded_by TEXT,
                confidence REAL NOT NULL DEFAULT 0.7,
                confirmation_count INTEGER NOT NULL DEFAULT 0,
                decay_k REAL,
                pinned INTEGER NOT NULL DEFAULT 0,
                content_hash TEXT,
                injected_count INTEGER NOT NULL DEFAULT 0,
                hit_count INTEGER NOT NULL DEFAULT 0,
                source_bot_id TEXT,
                source_json TEXT,
                related_json TEXT NOT NULL DEFAULT '[]',
                embedding BLOB
            );

            CREATE INDEX IF NOT EXISTS idx_memories_scope
                ON memories(scope, scope_id, status);
            CREATE INDEX IF NOT EXISTS idx_memories_id
                ON memories(id);
            CREATE INDEX IF NOT EXISTS idx_memories_kind
                ON memories(kind, status);
            CREATE INDEX IF NOT EXISTS idx_memories_hash
                ON memories(scope, scope_id, content_hash);

            CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
                memory_key UNINDEXED,
                scope UNINDEXED,
                scope_id UNINDEXED,
                id_tokens,
                summary_tokens,
                body_tokens,
                meta_tokens,
                tokenize="unicode61 tokenchars '_'"
            );

            CREATE TABLE IF NOT EXISTS memory_history (
                id TEXT PRIMARY KEY,
                memory_id TEXT NOT NULL,
                scope TEXT NOT NULL,
                scope_id TEXT NOT NULL DEFAULT '',
                event TEXT NOT NULL,
                old_content TEXT,
                new_content TEXT,
                reason TEXT,
                actor TEXT,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_history_memory_id
                ON memory_history(memory_id, created_at);
            CREATE INDEX IF NOT EXISTS idx_history_created_at
                ON memory_history(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_history_scope
                ON memory_history(scope, scope_id, created_at DESC);

            CREATE TABLE IF NOT EXISTS consolidation_state (
                partition_key TEXT PRIMARY KEY,
                last_consolidated_at TEXT,
                memories_since_last INTEGER NOT NULL DEFAULT 0,
                last_run_summary TEXT
            );
            """
        )

    def _upsert_row(
        self,
        conn: sqlite3.Connection,
        row: dict[str, Any],
        *,
        embedding_blob: bytes | None = None,
    ) -> None:
        existing = conn.execute(
            "SELECT key, content_hash, embedding FROM memories WHERE file_path = ?",
            (row["file_path"],),
        ).fetchone()
        if existing is not None and existing["key"] != row["key"]:
            conn.execute(
                "DELETE FROM memories_fts WHERE memory_key = ?", (existing["key"],)
            )
            conn.execute("DELETE FROM memories WHERE key = ?", (existing["key"],))

        kept_embedding = embedding_blob
        if kept_embedding is None and existing is not None:
            if existing["content_hash"] == row["content_hash"]:
                kept_embedding = existing["embedding"]

        conn.execute(
            """
            INSERT INTO memories (
                key, id, scope, scope_id, project_id, bot_id, memory_type, kind,
                status, summary, body, raw_text, path, file_path, mtime_ns,
                file_size, created_at, updated_at, valid_at, invalid_at,
                expired_at, superseded_by, confidence, confirmation_count,
                decay_k, pinned, content_hash, injected_count, hit_count,
                source_bot_id, source_json, related_json, embedding
            ) VALUES (
                :key, :id, :scope, :scope_id, :project_id, :bot_id, :memory_type,
                :kind, :status, :summary, :body, :raw_text, :path, :file_path,
                :mtime_ns, :file_size, :created_at, :updated_at, :valid_at,
                :invalid_at, :expired_at, :superseded_by, :confidence,
                :confirmation_count, :decay_k, :pinned, :content_hash,
                :injected_count, :hit_count, :source_bot_id, :source_json,
                :related_json, :embedding
            )
            ON CONFLICT(key) DO UPDATE SET
                id=excluded.id,
                scope=excluded.scope,
                scope_id=excluded.scope_id,
                project_id=excluded.project_id,
                bot_id=excluded.bot_id,
                memory_type=excluded.memory_type,
                kind=excluded.kind,
                status=excluded.status,
                summary=excluded.summary,
                body=excluded.body,
                raw_text=excluded.raw_text,
                path=excluded.path,
                file_path=excluded.file_path,
                mtime_ns=excluded.mtime_ns,
                file_size=excluded.file_size,
                created_at=excluded.created_at,
                updated_at=excluded.updated_at,
                valid_at=excluded.valid_at,
                invalid_at=excluded.invalid_at,
                expired_at=excluded.expired_at,
                superseded_by=excluded.superseded_by,
                confidence=excluded.confidence,
                confirmation_count=excluded.confirmation_count,
                decay_k=excluded.decay_k,
                pinned=excluded.pinned,
                content_hash=excluded.content_hash,
                injected_count=excluded.injected_count,
                hit_count=excluded.hit_count,
                source_bot_id=excluded.source_bot_id,
                source_json=excluded.source_json,
                related_json=excluded.related_json,
                embedding=excluded.embedding
            """,
            {**row, "embedding": kept_embedding},
        )
        conn.execute(
            "DELETE FROM memories_fts WHERE memory_key = ?", (row["key"],)
        )
        conn.execute(
            """
            INSERT INTO memories_fts (
                memory_key, scope, scope_id,
                id_tokens, summary_tokens, body_tokens, meta_tokens
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                row["key"],
                row["scope"],
                row["scope_id"],
                tokenize_fts(row["id"]),
                tokenize_fts(row["summary"]),
                tokenize_fts(row["body"]),
                tokenize_fts(f"{row['memory_type']} {row['scope']} {row['kind']}"),
            ),
        )

    def sync_from_disk(self, *, embedder: EmbedderFn | None = None) -> dict[str, int]:
        """Synchronize all observation markdown files on disk into SQLite WAL."""
        obs_root = self.memory_dir / "observations"
        disk_files: dict[str, tuple[Path, int, int]] = {}
        if obs_root.is_dir():
            for path in sorted(obs_root.rglob("*.md")):
                if not path.is_file():
                    continue
                try:
                    st = path.stat()
                    rel = path.relative_to(self.memory_dir).as_posix()
                except (OSError, ValueError):
                    continue
                disk_files[rel] = (path, int(st.st_mtime_ns), int(st.st_size))

        upserted = 0
        deleted = 0
        with self.connect() as conn:
            cached = {
                row["file_path"]: (
                    row["key"],
                    int(row["mtime_ns"]),
                    int(row["file_size"]),
                    row["embedding"] is not None,
                )
                for row in conn.execute(
                    "SELECT key, file_path, mtime_ns, file_size, embedding FROM memories"
                ).fetchall()
            }

            stale_files = set(cached) - set(disk_files)
            for rel in stale_files:
                key = cached[rel][0]
                conn.execute("DELETE FROM memories_fts WHERE memory_key = ?", (key,))
                conn.execute("DELETE FROM memories WHERE key = ?", (key,))
                deleted += 1

            for rel, (path, mtime_ns, file_size) in disk_files.items():
                cached_entry = cached.get(rel)
                needs_parse = (
                    cached_entry is None
                    or cached_entry[1] != mtime_ns
                    or cached_entry[2] != file_size
                )
                if not needs_parse:
                    if embedder is not None and not cached_entry[3]:
                        row_data = conn.execute(
                            "SELECT key, summary, body FROM memories WHERE key = ?",
                            (cached_entry[0],),
                        ).fetchone()
                        if row_data is not None:
                            vec = self._safe_embed(
                                embedder, f"{row_data['summary']}\n{row_data['body']}"
                            )
                            if vec is not None:
                                conn.execute(
                                    "UPDATE memories SET embedding = ? WHERE key = ?",
                                    (pack_embedding(vec), cached_entry[0]),
                                )
                    continue

                parsed = _parse_observation_file_raw(self.memory_dir, path)
                if parsed is None:
                    # Malformed file: remove stale cached row if it existed before.
                    if cached_entry is not None:
                        conn.execute(
                            "DELETE FROM memories_fts WHERE memory_key = ?",
                            (cached_entry[0],),
                        )
                        conn.execute(
                            "DELETE FROM memories WHERE key = ?",
                            (cached_entry[0],),
                        )
                        deleted += 1
                    continue

                emb_blob = None
                if embedder is not None:
                    vec = self._safe_embed(
                        embedder, f"{parsed['summary']}\n{parsed['body']}"
                    )
                    if vec is not None:
                        emb_blob = pack_embedding(vec)
                self._upsert_row(conn, parsed, embedding_blob=emb_blob)
                upserted += 1

        return {"upserted": upserted, "deleted": deleted, "total_disk": len(disk_files)}

    @staticmethod
    def _safe_embed(embedder: EmbedderFn, text: str) -> Sequence[float] | None:
        try:
            vec = embedder(text)
            if vec and len(vec) > 0:
                return vec
        except Exception as exc:
            logger.debug("Embedding call failed gracefully: %s", exc)
        return None

    def upsert_file(
        self,
        path: str | Path,
        *,
        embedding: Sequence[float] | None = None,
    ) -> bool:
        """Immediately upsert one observation file into SQLite."""
        parsed = _parse_observation_file_raw(self.memory_dir, Path(path).expanduser())
        if parsed is None:
            return False
        emb_blob = pack_embedding(embedding) if embedding else None
        with self.connect() as conn:
            self._upsert_row(conn, parsed, embedding_blob=emb_blob)
        return True

    def set_embedding(
        self,
        *,
        scope: MemoryScope | str,
        scope_id: str,
        memory_id: str,
        embedding: Sequence[float],
    ) -> bool:
        """Store or replace the float32 embedding BLOB for one indexed memory."""
        key = memory_composite_key(scope, scope_id, memory_id)
        blob = pack_embedding(embedding)
        with self.connect() as conn:
            cur = conn.execute(
                "UPDATE memories SET embedding = ? WHERE key = ?", (blob, key)
            )
            return cur.rowcount > 0

    def _scope_filter_sql(
        self,
        allowed_scopes: Sequence[tuple[MemoryScope | str, str]],
    ) -> tuple[str, list[Any]]:
        if not allowed_scopes:
            return "1 = 0", []
        clauses: list[str] = []
        params: list[Any] = []
        for scope, scope_id in allowed_scopes:
            scope_val = scope.value if isinstance(scope, MemoryScope) else str(scope)
            clauses.append("(m.scope = ? AND m.scope_id = ?)")
            params.extend([scope_val, scope_id])
        return "(" + " OR ".join(clauses) + ")", params

    def fetch_documents(
        self,
        *,
        allowed_scopes: Sequence[tuple[MemoryScope | str, str]],
        memory_type: MemoryType | str | None = None,
        kind: MemoryKind | str | None = None,
        include_invalidated: bool = False,
        sync: bool = True,
    ) -> dict[str, tuple[ObservationSearchDocument, list[dict[str, str]]]]:
        """Return indexed documents keyed by composite key strictly within ``allowed_scopes``."""
        if sync:
            self.sync_from_disk()
        scope_sql, params = self._scope_filter_sql(allowed_scopes)
        where_parts = [scope_sql]
        if not include_invalidated:
            where_parts.append("m.status = 'active' AND m.invalid_at IS NULL")
        if memory_type is not None:
            where_parts.append("m.memory_type = ?")
            params.append(MemoryType(memory_type).value)
        if kind is not None:
            where_parts.append("m.kind = ?")
            params.append(MemoryKind(kind).value)
        sql = f"SELECT m.* FROM memories m WHERE {' AND '.join(where_parts)} ORDER BY m.file_path"
        result: dict[str, tuple[ObservationSearchDocument, list[dict[str, str]]]] = {}
        with self.connect() as conn:
            for row in conn.execute(sql, params).fetchall():
                result[row["key"]] = _row_to_document(row)
        return result

    def fts_search(
        self,
        query: str,
        *,
        allowed_scopes: Sequence[tuple[MemoryScope | str, str]],
        memory_type: MemoryType | str | None = None,
        kind: MemoryKind | str | None = None,
        include_invalidated: bool = False,
        limit: int = 32,
        sync: bool = True,
    ) -> tuple[list[tuple[str, float]], int]:
        """Run CJK-bigram FTS5 weighted BM25 search strictly within ``allowed_scopes``.

        Returns ``([(memory_key, raw_bm25_rank), ...], query_term_count)``.
        """
        match_expr, term_count = build_fts5_match_query(query)
        if not match_expr:
            return [], 0
        if sync:
            self.sync_from_disk()
        scope_sql, scope_params = self._scope_filter_sql(allowed_scopes)
        where_parts = ["memories_fts MATCH ?", scope_sql]
        params: list[Any] = [match_expr, *scope_params]
        if not include_invalidated:
            where_parts.append("m.status = 'active' AND m.invalid_at IS NULL")
        if memory_type is not None:
            where_parts.append("m.memory_type = ?")
            params.append(MemoryType(memory_type).value)
        if kind is not None:
            where_parts.append("m.kind = ?")
            params.append(MemoryKind(kind).value)
        params.append(max(1, int(limit)))

        sql = (
            "SELECT m.key, "
            "bm25(memories_fts, 0.0, 0.0, 0.0, 5.0, 3.0, 1.0, 0.5) AS rank "
            "FROM memories_fts "
            "JOIN memories m ON m.key = memories_fts.memory_key "
            f"WHERE {' AND '.join(where_parts)} "
            "ORDER BY rank ASC "
            "LIMIT ?"
        )
        try:
            with self.connect() as conn:
                rows = conn.execute(sql, params).fetchall()
            return [(row["key"], float(row["rank"])) for row in rows], term_count
        except sqlite3.OperationalError as exc:
            logger.debug("FTS5 search error for query %r: %s", query, exc)
            return [], term_count

    def vector_search(
        self,
        query_embedding: Sequence[float],
        *,
        allowed_scopes: Sequence[tuple[MemoryScope | str, str]],
        memory_type: MemoryType | str | None = None,
        kind: MemoryKind | str | None = None,
        include_invalidated: bool = False,
        semantic_floor: float = 0.15,
        limit: int = 32,
        sync: bool = False,
    ) -> dict[str, float]:
        """Run pure-Python dense cosine search across ALL embedded active rows in scope.

        Never gated by FTS5 hits: runs in parallel for true hybrid UNION recall.
        """
        if not query_embedding:
            return {}
        if sync:
            self.sync_from_disk()
        scope_sql, params = self._scope_filter_sql(allowed_scopes)
        where_parts = [scope_sql, "m.embedding IS NOT NULL"]
        if not include_invalidated:
            where_parts.append("m.status = 'active' AND m.invalid_at IS NULL")
        if memory_type is not None:
            where_parts.append("m.memory_type = ?")
            params.append(MemoryType(memory_type).value)
        if kind is not None:
            where_parts.append("m.kind = ?")
            params.append(MemoryKind(kind).value)
        sql = f"SELECT m.key, m.embedding FROM memories m WHERE {' AND '.join(where_parts)}"
        scored: list[tuple[float, str]] = []
        with self.connect() as conn:
            for row in conn.execute(sql, params).fetchall():
                vec = unpack_embedding(row["embedding"])
                if not vec or len(vec) != len(query_embedding):
                    continue
                sim = cosine_similarity(query_embedding, vec)
                if sim >= semantic_floor:
                    scored.append((sim, row["key"]))
        scored.sort(key=lambda item: -item[0])
        return {key: sim for sim, key in scored[: max(1, int(limit))]}

    def record_history(
        self,
        *,
        memory_id: str,
        scope: MemoryScope | str,
        scope_id: str = "",
        event: str,
        old_content: str | None = None,
        new_content: str | None = None,
        reason: str | None = None,
        actor: str | None = None,
        created_at: str | None = None,
    ) -> MemoryHistoryEntry:
        """Append one immutable audit event to ``memory_history``."""
        entry_id = uuid.uuid4().hex
        scope_val = scope.value if isinstance(scope, MemoryScope) else str(scope)
        timestamp = created_at or _utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO memory_history (
                    id, memory_id, scope, scope_id, event,
                    old_content, new_content, reason, actor, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    entry_id,
                    memory_id,
                    scope_val,
                    scope_id,
                    event,
                    old_content,
                    new_content,
                    reason,
                    actor,
                    timestamp,
                ),
            )
        return {
            "id": entry_id,
            "memory_id": memory_id,
            "scope": scope_val,
            "scope_id": scope_id,
            "event": event,
            "old_content": old_content,
            "new_content": new_content,
            "reason": reason,
            "actor": actor,
            "created_at": timestamp,
        }

    def get_history(
        self,
        *,
        memory_id: str | None = None,
        scope: MemoryScope | str | None = None,
        scope_id: str | None = None,
        limit: int = 50,
    ) -> list[MemoryHistoryEntry]:
        """Query append-only audit history entries (most recent first)."""
        clauses: list[str] = []
        params: list[Any] = []
        if memory_id:
            clauses.append("memory_id = ?")
            params.append(memory_id)
        if scope is not None:
            scope_val = scope.value if isinstance(scope, MemoryScope) else str(scope)
            clauses.append("scope = ?")
            params.append(scope_val)
        if scope_id is not None:
            clauses.append("scope_id = ?")
            params.append(scope_id)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(max(1, int(limit)))
        sql = (
            "SELECT id, memory_id, scope, scope_id, event, old_content, "
            f"new_content, reason, actor, created_at FROM memory_history {where} "
            "ORDER BY created_at DESC, rowid DESC LIMIT ?"
        )
        with self.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [
            {
                "id": row["id"],
                "memory_id": row["memory_id"],
                "scope": row["scope"],
                "scope_id": row["scope_id"],
                "event": row["event"],
                "old_content": row["old_content"],
                "new_content": row["new_content"],
                "reason": row["reason"],
                "actor": row["actor"],
                "created_at": row["created_at"],
            }
            for row in rows
        ]

    def increment_partition_counter(
        self,
        scope: MemoryScope | str,
        scope_id: str = "",
        *,
        delta: int = 1,
    ) -> int:
        """Increment ``memories_since_last`` watermark for a consolidation partition."""
        pkey = partition_key_for(scope, scope_id)
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO consolidation_state (
                    partition_key, last_consolidated_at, memories_since_last, last_run_summary
                ) VALUES (?, NULL, ?, NULL)
                ON CONFLICT(partition_key) DO UPDATE SET
                    memories_since_last = memories_since_last + excluded.memories_since_last
                """,
                (pkey, max(0, int(delta))),
            )
            row = conn.execute(
                "SELECT memories_since_last FROM consolidation_state WHERE partition_key = ?",
                (pkey,),
            ).fetchone()
        return int(row["memories_since_last"]) if row else 0

    def get_consolidation_state(
        self,
        scope: MemoryScope | str,
        scope_id: str = "",
    ) -> dict[str, Any]:
        """Read consolidation watermark state for one partition."""
        pkey = partition_key_for(scope, scope_id)
        with self.connect() as conn:
            row = conn.execute(
                """
                SELECT partition_key, last_consolidated_at, memories_since_last, last_run_summary
                FROM consolidation_state
                WHERE partition_key = ?
                """,
                (pkey,),
            ).fetchone()
        if row is None:
            return {
                "partition_key": pkey,
                "last_consolidated_at": None,
                "memories_since_last": 0,
                "last_run_summary": None,
            }
        return {
            "partition_key": row["partition_key"],
            "last_consolidated_at": row["last_consolidated_at"],
            "memories_since_last": int(row["memories_since_last"]),
            "last_run_summary": row["last_run_summary"],
        }

    def update_consolidation_state(
        self,
        scope: MemoryScope | str,
        scope_id: str = "",
        *,
        last_consolidated_at: str | None = None,
        memories_since_last: int = 0,
        last_run_summary: str | None = None,
    ) -> None:
        """Persist updated consolidation watermark state for one partition."""
        pkey = partition_key_for(scope, scope_id)
        timestamp = last_consolidated_at or _utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO consolidation_state (
                    partition_key, last_consolidated_at, memories_since_last, last_run_summary
                ) VALUES (?, ?, ?, ?)
                ON CONFLICT(partition_key) DO UPDATE SET
                    last_consolidated_at = excluded.last_consolidated_at,
                    memories_since_last = excluded.memories_since_last,
                    last_run_summary = excluded.last_run_summary
                """,
                (pkey, timestamp, max(0, int(memories_since_last)), last_run_summary),
            )

    def list_partitions(self) -> list[tuple[MemoryScope, str]]:
        """List all distinct ``(scope, scope_id)`` partitions with active memories."""
        self.sync_from_disk()
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT DISTINCT scope, scope_id
                FROM memories
                WHERE status = 'active' AND invalid_at IS NULL
                ORDER BY scope, scope_id
                """
            ).fetchall()
        partitions: list[tuple[MemoryScope, str]] = []
        for row in rows:
            try:
                partitions.append((MemoryScope(row["scope"]), str(row["scope_id"])))
            except ValueError:
                continue
        return partitions

    def stats(
        self,
        *,
        project_id: str | None = None,
        bot_id: str | None = None,
        sync: bool = True,
    ) -> dict[str, Any]:
        """Compute per-layer memory counts, hindsight metrics, and history total."""
        if sync:
            self.sync_from_disk()
        by_scope: dict[str, dict[str, int]] = {
            MemoryScope.BOT.value: {"active": 0, "invalidated": 0, "hindsight_rules": 0},
            MemoryScope.PROJECT.value: {"active": 0, "invalidated": 0, "hindsight_rules": 0},
            MemoryScope.GLOBAL.value: {"active": 0, "invalidated": 0, "hindsight_rules": 0},
        }
        total_active = 0
        total_invalidated = 0
        hindsight_active = 0
        hindsight_retired = 0
        pinned_count = 0
        current_project_active = 0
        current_project_invalidated = 0
        current_bot_active = 0
        current_bot_invalidated = 0
        resolved_bot_id = sanitize_bot_id(bot_id) if bot_id else DEFAULT_BOT_ID

        with self.connect() as conn:
            rows = conn.execute(
                "SELECT scope, scope_id, status, invalid_at, kind, pinned FROM memories"
            ).fetchall()
            history_row = conn.execute("SELECT COUNT(*) AS cnt FROM memory_history").fetchone()
            history_count = int(history_row["cnt"]) if history_row else 0

        for row in rows:
            scope = row["scope"]
            scope_id = row["scope_id"]
            is_active = row["status"] == "active" and row["invalid_at"] is None
            is_hindsight = row["kind"] == MemoryKind.HINDSIGHT_RULE.value
            bucket = by_scope.setdefault(
                scope, {"active": 0, "invalidated": 0, "hindsight_rules": 0}
            )
            if is_active:
                total_active += 1
                bucket["active"] += 1
                if row["pinned"]:
                    pinned_count += 1
                if is_hindsight:
                    hindsight_active += 1
                    bucket["hindsight_rules"] += 1
            else:
                total_invalidated += 1
                bucket["invalidated"] += 1
                if is_hindsight:
                    hindsight_retired += 1

            if project_id and scope == MemoryScope.PROJECT.value and scope_id == project_id:
                if is_active:
                    current_project_active += 1
                else:
                    current_project_invalidated += 1
            if scope == MemoryScope.BOT.value and scope_id == resolved_bot_id:
                if is_active:
                    current_bot_active += 1
                else:
                    current_bot_invalidated += 1

        profile_root = self.memory_dir / "profile"
        has_project_profile = bool(
            project_id and (profile_root / "projects" / project_id / "PROJECT_PROFILE.md").is_file()
        )
        has_bot_profile = (profile_root / "bots" / resolved_bot_id / "BOT_MEMORY.md").is_file()

        return {
            "total_active": total_active,
            "total_invalidated": total_invalidated,
            "by_scope": by_scope,
            "hindsight_rules": {
                "active": hindsight_active,
                "retired": hindsight_retired,
            },
            "pinned_count": pinned_count,
            "history_count": history_count,
            "current_project": {
                "project_id": project_id,
                "active": current_project_active,
                "invalidated": current_project_invalidated,
                "has_profile": has_project_profile,
            },
            "current_bot": {
                "bot_id": resolved_bot_id,
                "active": current_bot_active,
                "invalidated": current_bot_invalidated,
                "has_profile": has_bot_profile,
            },
        }
