"""File-backed 3-layer observation and profile memory storage.

Observations are markdown files under `/memories/observations/`:
- `/memories/observations/global/O-<hash>.md`
- `/memories/observations/projects/{project_id}/O-<hash>.md`
- `/memories/observations/bots/{bot_id}/O-<hash>.md`

All mutations use atomic writes (`mkstemp` + `os.replace`), cross-process file
locking (`fcntl.flock` + thread `RLock`), SQLite WAL indexing (`.index.sqlite3`),
and append-only audit logging (`memory_history`).
"""

from __future__ import annotations

import hashlib
import os
import re
import tempfile
import threading
from collections.abc import Mapping, Sequence
from contextlib import contextmanager
from dataclasses import replace
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Literal

import yaml
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from ..index_db import EmbedderFn, MemoryIndexDB
from ..project import write_project_meta_if_needed
from ..scoring import cosine_similarity, tokenize_fts_list, unpack_embedding
from ..search import search_documents
from ..types import (
    MemoryHistoryEntry,
    MemoryKind,
    MemoryScope,
    MemorySourceType,
    MemoryType,
    ObservationReadResult,
    ObservationRecordResult,
    ObservationRelation,
    ObservationSearchDocument,
    ObservationSearchHit,
    ObservationSearchMode,
    RelatedObservationResult,
    sanitize_bot_id,
)

try:
    import fcntl
except ImportError:  # pragma: no cover - Windows fallback
    fcntl = None  # type: ignore[assignment]

OBSERVATION_DIR = "/observations"
GLOBAL_PROFILE_FILENAMES = frozenset(
    {"SOUL.md", "USER_PROFILE.md", "RESEARCH_TASTE.md"}
)

ObservationFrontmatterValue = (
    str | int | float | bool | dict[str, str] | list[dict[str, str]]
)
ObservationFrontmatterPayload = dict[str, ObservationFrontmatterValue]

_THREAD_LOCKS_GUARD = threading.Lock()
_THREAD_LOCKS: dict[str, threading.RLock] = {}
_THREAD_LOCK_STATE = threading.local()
_NUM_CODE_TOKEN_RE = re.compile(r"\b[A-Za-z]*\d+[A-Za-z0-9._+-]*\b")


def _utc_now_iso() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _thread_lock_for(lock_key: str) -> threading.RLock:
    with _THREAD_LOCKS_GUARD:
        lock = _THREAD_LOCKS.get(lock_key)
        if lock is None:
            lock = threading.RLock()
            _THREAD_LOCKS[lock_key] = lock
        return lock


@contextmanager
def memory_file_lock(memory_dir: str | Path, lock_name: str = ".memory.lock"):
    """Acquire a reentrant in-process RLock plus cross-process ``fcntl.flock`` lock.

    Tracks per-thread reentrancy depth so nested calls on the same thread (e.g.,
    ``record_observation_file(supersedes_id=...)`` -> ``link_observation_files``)
    do not open a second file descriptor and self-deadlock on BSD/macOS ``flock``.
    """
    root = Path(memory_dir).expanduser()
    lock_dir = root / ".locks"
    lock_dir.mkdir(parents=True, exist_ok=True)
    lock_path = (lock_dir / lock_name).resolve()
    lock_key = str(lock_path)
    tlock = _thread_lock_for(lock_key)
    with tlock:
        depths: dict[str, int] | None = getattr(_THREAD_LOCK_STATE, "depths", None)
        if depths is None:
            depths = {}
            _THREAD_LOCK_STATE.depths = depths
        depth = depths.get(lock_key, 0)
        depths[lock_key] = depth + 1
        try:
            if fcntl is None or depth > 0:
                yield
                return
            with lock_path.open("a+b") as handle:
                fcntl.flock(handle.fileno(), fcntl.LOCK_EX)
                try:
                    yield
                finally:
                    fcntl.flock(handle.fileno(), fcntl.LOCK_UN)
        finally:
            remaining = depths.get(lock_key, 1) - 1
            if remaining <= 0:
                depths.pop(lock_key, None)
            else:
                depths[lock_key] = remaining


def atomic_write_text(path: str | Path, content: str) -> None:
    """Atomically write UTF-8 text via ``mkstemp`` + ``os.replace``."""
    target = Path(path).expanduser()
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{target.name}.", suffix=".tmp", dir=target.parent
    )
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(content)
        os.replace(tmp_path, target)
    except OSError:
        tmp_path.unlink(missing_ok=True)
        raise


class RelatedObservationEntry(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, strict=True)
    relation: ObservationRelation
    reason: str = Field(min_length=1, strict=True)
    linked_at: str = Field(min_length=1, strict=True)

    @field_validator("id", "reason", "linked_at")
    @classmethod
    def _non_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("must not be blank")
        return value

    def to_frontmatter_dict(self) -> dict[str, str]:
        return {
            "id": self.id,
            "relation": self.relation.value,
            "reason": self.reason,
            "linked_at": self.linked_at,
        }


class ObservationSourceFrontmatter(BaseModel):
    model_config = ConfigDict(extra="ignore")

    type: MemorySourceType
    agent: str = Field(min_length=1, strict=True)
    session_id: str | None = Field(default=None, min_length=1, strict=True)

    @field_validator("agent", "session_id")
    @classmethod
    def _non_blank(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("must not be blank")
        return value

    def to_frontmatter_dict(self) -> dict[str, str]:
        payload = {
            "type": self.type.value,
            "agent": self.agent,
        }
        if self.session_id is not None:
            payload["session_id"] = self.session_id
        return payload


class ObservationFrontmatter(BaseModel):
    model_config = ConfigDict(extra="ignore", validate_assignment=True)

    id: str = Field(min_length=1, strict=True)
    created_at: str | None = Field(default=None, min_length=1, strict=True)
    updated_at: str | None = Field(default=None, min_length=1, strict=True)
    summary: str = Field(min_length=1, strict=True)
    memory_type: MemoryType
    scope: MemoryScope
    status: Literal["active", "candidate", "invalidated"] = "active"
    review_note: str | None = None
    project_id: str | None = Field(default=None, min_length=1, strict=True)
    bot_id: str | None = Field(default=None, min_length=1, strict=True)
    kind: MemoryKind = MemoryKind.OBSERVATION
    valid_at: str | None = Field(default=None, min_length=1, strict=True)
    invalid_at: str | None = Field(default=None, min_length=1, strict=True)
    expired_at: str | None = Field(default=None, min_length=1, strict=True)
    superseded_by: str | None = Field(default=None, min_length=1, strict=True)
    confidence: float = Field(default=0.7, ge=0.0, le=1.0)
    confirmation_count: int = Field(default=0, ge=0)
    decay_k: float | None = Field(default=None, ge=0.0)
    pinned: bool = False
    content_hash: str | None = Field(default=None, min_length=1, strict=True)
    injected_count: int = Field(default=0, ge=0)
    hit_count: int = Field(default=0, ge=0)
    source_bot_id: str | None = Field(default=None, min_length=1, strict=True)
    source: ObservationSourceFrontmatter | None = None
    related_observations: list[RelatedObservationEntry] = Field(default_factory=list)

    @field_validator(
        "id",
        "summary",
        "created_at",
        "updated_at",
        "project_id",
        "bot_id",
        "valid_at",
        "invalid_at",
        "expired_at",
        "superseded_by",
        "content_hash",
        "source_bot_id",
    )
    @classmethod
    def _non_blank(cls, value: str | None) -> str | None:
        if value is not None and not value.strip():
            raise ValueError("must not be blank")
        return value

    @field_validator(
        "created_at", "updated_at", "valid_at", "invalid_at", "expired_at", mode="before"
    )
    @classmethod
    def _coerce_yaml_timestamp(cls, value: object) -> object:
        if isinstance(value, datetime):
            if value.tzinfo is not None:
                value = value.astimezone(UTC)
                return value.strftime("%Y-%m-%dT%H:%M:%SZ")
            return value.strftime("%Y-%m-%dT%H:%M:%S")
        if isinstance(value, date):
            return value.isoformat()
        return value

    def to_frontmatter_dict(self) -> ObservationFrontmatterPayload:
        payload: ObservationFrontmatterPayload = {
            "id": self.id,
        }
        if self.created_at is not None:
            payload["created_at"] = self.created_at
        if self.updated_at is not None:
            payload["updated_at"] = self.updated_at
        payload["summary"] = self.summary
        payload["memory_type"] = self.memory_type.value
        payload["scope"] = self.scope.value
        if self.status != "active":
            payload["status"] = self.status
        if self.review_note:
            payload["review_note"] = self.review_note
        if self.project_id is not None:
            payload["project_id"] = self.project_id
        if self.bot_id is not None:
            payload["bot_id"] = self.bot_id
        if self.kind != MemoryKind.OBSERVATION:
            payload["kind"] = self.kind.value
        if self.valid_at is not None:
            payload["valid_at"] = self.valid_at
        if self.invalid_at is not None:
            payload["invalid_at"] = self.invalid_at
        if self.expired_at is not None:
            payload["expired_at"] = self.expired_at
        if self.superseded_by is not None:
            payload["superseded_by"] = self.superseded_by
        if abs(self.confidence - 0.7) > 1e-9:
            payload["confidence"] = round(float(self.confidence), 4)
        if self.confirmation_count > 0:
            payload["confirmation_count"] = int(self.confirmation_count)
        if self.decay_k is not None:
            payload["decay_k"] = float(self.decay_k)
        if self.pinned:
            payload["pinned"] = True
        if self.content_hash is not None:
            payload["content_hash"] = self.content_hash
        if self.injected_count > 0:
            payload["injected_count"] = int(self.injected_count)
        if self.hit_count > 0:
            payload["hit_count"] = int(self.hit_count)
        if self.source_bot_id is not None:
            payload["source_bot_id"] = self.source_bot_id
        if self.source is not None:
            payload["source"] = self.source.to_frontmatter_dict()
        if self.related_observations:
            payload["related_observations"] = [
                entry.to_frontmatter_dict() for entry in self.related_observations
            ]
        return payload


def _is_active_metadata(metadata: ObservationFrontmatter) -> bool:
    return metadata.status == "active" and metadata.invalid_at is None


def _normalize(text: str) -> str:
    """Collapse whitespace before deriving dedupe hashes."""
    return " ".join(text.strip().split())


def compute_content_hash(observation: str, why_it_matters: str) -> str:
    """Compute a normalized SHA-256 content hash for exact deduplication."""
    key = f"{_normalize(observation).casefold()}\n{_normalize(why_it_matters).casefold()}"
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:24]


def _scope_id_for(
    scope: MemoryScope,
    *,
    project_id: str | None = None,
    bot_id: str | None = None,
) -> str:
    if scope == MemoryScope.PROJECT:
        return (project_id or "").strip()
    if scope == MemoryScope.BOT:
        return sanitize_bot_id(bot_id)
    return ""


def _observation_id(
    *,
    memory_type: MemoryType,
    scope: MemoryScope,
    observation: str,
    why_it_matters: str,
    project_id: str | None = None,
    bot_id: str | None = None,
) -> str:
    """Return a deterministic scope-isolated id so projects/bots never collide."""
    scope_id = _scope_id_for(scope, project_id=project_id, bot_id=bot_id)
    parts = [
        memory_type.value,
        scope.value,
    ]
    if scope_id:
        parts.append(scope_id)
    parts.extend(
        [
            _normalize(observation).casefold(),
            _normalize(why_it_matters).casefold(),
        ]
    )
    digest = hashlib.sha256("\n".join(parts).encode("utf-8")).hexdigest()[:16]
    return f"O-{digest}"


def _agent_path(memory_path: str) -> str:
    """Translate a memory-relative path to the virtual path agents see."""
    return f"/memories{memory_path}"


def _memory_path(
    *,
    observation_id: str,
    scope: MemoryScope,
    project_id: str = "",
    bot_id: str | None = None,
) -> str:
    """Return the memory-relative path for an observation id."""
    if scope == MemoryScope.PROJECT:
        return f"{OBSERVATION_DIR}/projects/{project_id}/{observation_id}.md"
    if scope == MemoryScope.BOT:
        safe_bot = sanitize_bot_id(bot_id)
        return f"{OBSERVATION_DIR}/bots/{safe_bot}/{observation_id}.md"
    return f"{OBSERVATION_DIR}/global/{observation_id}.md"


def _read_observation_document_with_text(
    path: str | Path,
) -> tuple[ObservationFrontmatter, str, str] | None:
    """Read an observation markdown document, body, and original text."""
    document_path = Path(path).expanduser()
    try:
        text = document_path.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError):
        return None
    if not text.startswith("---\n"):
        return None
    try:
        frontmatter, body = text.removeprefix("---\n").split("\n---\n", 1)
        metadata = ObservationFrontmatter.model_validate(yaml.safe_load(frontmatter))
    except (ValueError, ValidationError, yaml.YAMLError):
        return None
    return metadata, body, text


def read_observation_document(
    path: str | Path,
) -> tuple[ObservationFrontmatter, str] | None:
    """Read an observation markdown document and parse its frontmatter."""
    document = _read_observation_document_with_text(path)
    if document is None:
        return None
    metadata, body, _text = document
    return metadata, body


def write_observation_document(
    path: str | Path,
    *,
    metadata: ObservationFrontmatter,
    body: str,
) -> None:
    """Atomically write an observation markdown document with frontmatter."""
    frontmatter = yaml.safe_dump(
        metadata.to_frontmatter_dict(),
        allow_unicode=True,
        sort_keys=False,
    )
    atomic_write_text(path, f"---\n{frontmatter}---\n{body}")


def read_observation_id_from_path(path: str | Path) -> str | None:
    """Read an observation id from a concrete markdown file path."""
    document = read_observation_document(path)
    if document is None:
        return None
    metadata, _body = document
    return metadata.id.strip()


def related_observation_entries(
    metadata: ObservationFrontmatter,
) -> list[RelatedObservationEntry]:
    """Return related-observation frontmatter entries."""
    return list(metadata.related_observations)


def _allowed_scope_pairs(
    *,
    project_id: str | None = None,
    bot_id: str | None = None,
    scope: MemoryScope | Literal["all"] | None = None,
    scopes: Sequence[MemoryScope] | None = None,
) -> list[tuple[MemoryScope, str]]:
    """Build the ordered list of allowed ``(scope, scope_id)`` namespaces."""
    if scopes is not None:
        requested = list(scopes)
    elif scope is None or scope == "all":
        requested = [MemoryScope.GLOBAL]
        if project_id:
            requested.append(MemoryScope.PROJECT)
        if bot_id:
            requested.append(MemoryScope.BOT)
    else:
        requested = [MemoryScope(scope)]

    pairs: list[tuple[MemoryScope, str]] = []
    seen: set[tuple[MemoryScope, str]] = set()
    for item in requested:
        if item == MemoryScope.GLOBAL:
            pair = (MemoryScope.GLOBAL, "")
        elif item == MemoryScope.PROJECT:
            if not project_id:
                continue
            pair = (MemoryScope.PROJECT, project_id)
        elif item == MemoryScope.BOT:
            pair = (MemoryScope.BOT, sanitize_bot_id(bot_id))
        else:
            continue
        if pair not in seen:
            seen.add(pair)
            pairs.append(pair)
    return pairs


def _observation_files(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    bot_id: str | None = None,
    scope: MemoryScope | Literal["all"] | None = None,
    scopes: Sequence[MemoryScope] | None = None,
) -> list[Path]:
    """Return candidate observation files strictly within allowed scopes."""
    root = Path(memory_dir).expanduser()
    memory_paths: list[str] = []
    for item_scope, scope_id in _allowed_scope_pairs(
        project_id=project_id,
        bot_id=bot_id,
        scope=scope,
        scopes=scopes,
    ):
        if item_scope == MemoryScope.GLOBAL:
            memory_paths.append(f"{OBSERVATION_DIR}/global")
        elif item_scope == MemoryScope.PROJECT:
            memory_paths.append(f"{OBSERVATION_DIR}/projects/{scope_id}")
        elif item_scope == MemoryScope.BOT:
            memory_paths.append(f"{OBSERVATION_DIR}/bots/{scope_id}")

    paths: list[Path] = []
    for memory_path in memory_paths:
        directory = root / memory_path.lstrip("/")
        try:
            paths.extend(sorted(directory.glob("*.md")))
        except OSError:
            continue
    return paths


def _resolve_related_observations(
    entries: Sequence[RelatedObservationEntry] | Sequence[Mapping[str, Any]],
    *,
    documents_by_id: Mapping[str, ObservationSearchDocument],
) -> tuple[RelatedObservationResult, ...]:
    related_observations: list[RelatedObservationResult] = []
    for entry in entries:
        if isinstance(entry, RelatedObservationEntry):
            related_id = entry.id
            relation = entry.relation
            reason = entry.reason
        else:
            related_id = str(entry.get("id") or "")
            relation = ObservationRelation(str(entry.get("relation") or "complements"))
            reason = str(entry.get("reason") or "")
        if related_id not in documents_by_id:
            continue
        target = documents_by_id[related_id]
        related: RelatedObservationResult = {
            "observation_id": target.observation_id,
            "path": target.path,
            "memory_type": target.memory_type,
            "scope": target.scope,
            "summary": target.summary,
            "relation": relation,
            "reason": reason,
        }
        if target.project_id:
            related["project_id"] = target.project_id
        if target.bot_id:
            related["bot_id"] = target.bot_id
        related_observations.append(related)
    return tuple(related_observations)


def _parse_observation_search_document(
    *,
    root: Path,
    path: Path,
    include_invalidated: bool = False,
) -> tuple[ObservationSearchDocument, list[RelatedObservationEntry]] | None:
    document = _read_observation_document_with_text(path)
    if document is None:
        return None
    metadata, body, text = document
    if not include_invalidated and not _is_active_metadata(metadata):
        return None
    try:
        memory_path = "/" + path.relative_to(root).as_posix()
    except ValueError:
        return None

    return (
        ObservationSearchDocument(
            observation_id=metadata.id,
            path=_agent_path(memory_path),
            memory_type=metadata.memory_type,
            scope=metadata.scope,
            summary=metadata.summary,
            body=body,
            text=text,
            project_id=metadata.project_id,
            bot_id=metadata.bot_id,
            kind=metadata.kind,
            status=metadata.status,
            created_at=metadata.created_at,
            updated_at=metadata.updated_at,
            valid_at=metadata.valid_at or metadata.created_at,
            invalid_at=metadata.invalid_at,
            expired_at=metadata.expired_at,
            superseded_by=metadata.superseded_by,
            confidence=metadata.confidence,
            confirmation_count=metadata.confirmation_count,
            decay_k=metadata.decay_k,
            pinned=metadata.pinned,
            content_hash=metadata.content_hash,
            injected_count=metadata.injected_count,
            hit_count=metadata.hit_count,
            source_bot_id=metadata.source_bot_id,
        ),
        related_observation_entries(metadata),
    )


def _resolve_document_links(
    parsed: list[tuple[ObservationSearchDocument, list[RelatedObservationEntry]]],
    *,
    allowed_lookup: Mapping[str, ObservationSearchDocument] | None = None,
) -> list[ObservationSearchDocument]:
    """Resolve related links STRICTLY within the caller's allowed scope set.

    Never scans unrelated project or bot directories.
    """
    documents_by_id: dict[str, ObservationSearchDocument] = dict(allowed_lookup or {})
    for document, _entries in parsed:
        documents_by_id.setdefault(document.observation_id, document)

    return [
        replace(
            document,
            related_observations=_resolve_related_observations(
                entries,
                documents_by_id=documents_by_id,
            ),
        )
        for document, entries in parsed
    ]


def list_observation_documents(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    bot_id: str | None = None,
    scope: MemoryScope | Literal["all"] | None = None,
    scopes: Sequence[MemoryScope] | None = None,
    memory_type: MemoryType | str | None = None,
    kind: MemoryKind | str | None = None,
    include_invalidated: bool = False,
) -> list[ObservationSearchDocument]:
    """Read candidate observations strictly within the caller's allowed scopes."""
    memory_type_enum = MemoryType(memory_type) if memory_type is not None else None
    kind_enum = MemoryKind(kind) if kind is not None else None
    root = Path(memory_dir).expanduser()
    parsed: list[tuple[ObservationSearchDocument, list[RelatedObservationEntry]]] = []
    for path in _observation_files(
        memory_dir=root,
        project_id=project_id,
        bot_id=bot_id,
        scope=scope,
        scopes=scopes,
    ):
        parsed_document = _parse_observation_search_document(
            root=root,
            path=path,
            include_invalidated=include_invalidated,
        )
        if parsed_document is not None:
            parsed.append(parsed_document)

    # Also allow resolving links across the caller's active allowed namespaces
    # even when the caller filtered to a single scope (e.g. scope=PROJECT
    # linking to a GLOBAL observation), while NEVER crossing into other projects
    # or other bots.
    allowed_lookup: dict[str, ObservationSearchDocument] = {
        doc.observation_id: doc for doc, _ in parsed
    }
    if scope is not None and scope != "all":
        for path in _observation_files(
            memory_dir=root,
            project_id=project_id,
            bot_id=bot_id,
            scope="all",
        ):
            extra = _parse_observation_search_document(
                root=root,
                path=path,
                include_invalidated=include_invalidated,
            )
            if extra is not None:
                allowed_lookup.setdefault(extra[0].observation_id, extra[0])

    documents = _resolve_document_links(parsed, allowed_lookup=allowed_lookup)
    if memory_type_enum is not None:
        documents = [doc for doc in documents if doc.memory_type == memory_type_enum]
    if kind_enum is not None:
        documents = [doc for doc in documents if doc.kind == kind_enum]
    return documents


def search_observation_files(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    query: str,
    scope: MemoryScope | Literal["all"] | None = None,
    scopes: Sequence[MemoryScope] | None = None,
    bot_id: str | None = None,
    memory_type: MemoryType | str | None = None,
    kind: MemoryKind | str | None = None,
    limit: int = 8,
    mode: ObservationSearchMode = ObservationSearchMode.RANKED,
    include_invalidated: bool = False,
    embedder: EmbedderFn | None = None,
    query_embedding: Sequence[float] | None = None,
    layer_quotas: Mapping[MemoryScope, int] | None = None,
    now: datetime | None = None,
) -> list[ObservationSearchHit]:
    """Search allowed observation layers via SQLite CJK-FTS5 + optional vectors + retention."""
    query_text = query.strip()
    if not query_text:
        return []
    search_mode = ObservationSearchMode(mode)
    memory_type_enum = MemoryType(memory_type) if memory_type is not None else None
    kind_enum = MemoryKind(kind) if kind is not None else None

    if search_mode == ObservationSearchMode.REGEX:
        documents = list_observation_documents(
            memory_dir=memory_dir,
            project_id=project_id,
            bot_id=bot_id,
            scope=scope,
            scopes=scopes,
            memory_type=memory_type_enum,
            kind=kind_enum,
            include_invalidated=include_invalidated,
        )
        return search_documents(
            documents=documents,
            query=query_text,
            limit=limit,
            mode=search_mode,
        )

    allowed_pairs = _allowed_scope_pairs(
        project_id=project_id,
        bot_id=bot_id,
        scope=scope,
        scopes=scopes,
    )
    if not allowed_pairs:
        return []

    db = MemoryIndexDB(memory_dir)
    db.sync_from_disk(embedder=embedder)

    # Fetch allowed docs (before memory_type/kind filter for link resolution).
    full_allowed_pairs = _allowed_scope_pairs(
        project_id=project_id,
        bot_id=bot_id,
        scope="all",
    )
    all_allowed_rows = db.fetch_documents(
        allowed_scopes=full_allowed_pairs,
        include_invalidated=include_invalidated,
        sync=False,
    )
    allowed_lookup = {
        doc.observation_id: doc for doc, _rel in all_allowed_rows.values()
    }

    scoped_rows = db.fetch_documents(
        allowed_scopes=allowed_pairs,
        memory_type=memory_type_enum,
        kind=kind_enum,
        include_invalidated=include_invalidated,
        sync=False,
    )
    if not scoped_rows:
        return []

    documents = [
        replace(
            doc,
            related_observations=_resolve_related_observations(
                rel_entries,
                documents_by_id=allowed_lookup,
            ),
        )
        for doc, rel_entries in scoped_rows.values()
    ]

    fetch_limit = max(limit * 4, 24)
    fts_pairs, _term_count = db.fts_search(
        query_text,
        allowed_scopes=allowed_pairs,
        memory_type=memory_type_enum,
        kind=kind_enum,
        include_invalidated=include_invalidated,
        limit=fetch_limit,
        sync=False,
    )
    fts_raw_ranks = dict(fts_pairs)

    q_vec = query_embedding
    if q_vec is None and embedder is not None:
        q_vec = db._safe_embed(embedder, query_text)
    vector_scores: dict[str, float] = {}
    if q_vec:
        vector_scores = db.vector_search(
            q_vec,
            allowed_scopes=allowed_pairs,
            memory_type=memory_type_enum,
            kind=kind_enum,
            include_invalidated=include_invalidated,
            limit=fetch_limit,
            sync=False,
        )

    effective_quotas = layer_quotas
    if effective_quotas is None and (scope is None or scope == "all") and len(allowed_pairs) > 1 and limit >= 3:
        # Reserve balanced per-layer slots when searching across multiple layers.
        present_scopes = [pair[0] for pair in allowed_pairs]
        per_layer = max(1, limit // len(present_scopes))
        effective_quotas = {sc: per_layer for sc in present_scopes}

    return search_documents(
        documents=documents,
        query=query_text,
        limit=limit,
        mode=ObservationSearchMode.RANKED,
        fts_raw_ranks=fts_raw_ranks,
        vector_scores=vector_scores,
        layer_quotas=effective_quotas,
        now=now,
    )


def read_observation_file(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    observation_id: str,
    bot_id: str | None = None,
    include_invalidated: bool = False,
    track_hindsight_hit: bool = True,
) -> ObservationReadResult | None:
    """Read a full observation document by frontmatter id within allowed scopes.

    When reading an active ``hindsight_rule`` with ``track_hindsight_hit=True``,
    automatically credits ``hit_count += 1`` so the closed-loop hindsight
    effectiveness tracker stays accurate.
    """
    requested_id = observation_id.strip()
    if not requested_id:
        return None

    root = Path(memory_dir).expanduser()
    for document in list_observation_documents(
        memory_dir=root,
        project_id=project_id,
        bot_id=bot_id,
        scope="all",
        include_invalidated=include_invalidated,
    ):
        if document.observation_id != requested_id:
            continue
        hit_count = document.hit_count
        text = document.text
        if (
            track_hindsight_hit
            and document.kind == MemoryKind.HINDSIGHT_RULE
            and document.status == "active"
            and document.invalid_at is None
        ):
            if record_hindsight_hit(
                memory_dir=root,
                project_id=project_id,
                bot_id=bot_id,
                observation_id=document.observation_id,
            ):
                hit_count += 1
                disk_path = root / document.path.removeprefix("/memories/")
                try:
                    text = disk_path.read_text(encoding="utf-8")
                except (OSError, UnicodeDecodeError):
                    pass

        result: ObservationReadResult = {
            "observation_id": document.observation_id,
            "path": document.path,
            "memory_type": document.memory_type,
            "scope": document.scope,
            "summary": document.summary,
            "text": text,
        }
        if document.related_observations:
            result["related_observations"] = list(document.related_observations)
        if document.project_id:
            result["project_id"] = document.project_id
        if document.bot_id:
            result["bot_id"] = document.bot_id
        if document.kind != MemoryKind.OBSERVATION:
            result["kind"] = document.kind
        if document.status != "active":
            result["status"] = document.status
        if document.superseded_by:
            result["superseded_by"] = document.superseded_by
        if document.pinned:
            result["pinned"] = True
        if document.confirmation_count:
            result["confirmation_count"] = document.confirmation_count
        if document.injected_count:
            result["injected_count"] = document.injected_count
        if hit_count:
            result["hit_count"] = hit_count
        return result
    return None


def observation_document_by_id(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    observation_id: str,
    bot_id: str | None = None,
    scope: MemoryScope | Literal["all"] | None = None,
    include_invalidated: bool = False,
) -> tuple[Path, ObservationFrontmatter, str] | None:
    """Return ``(path, metadata, body)`` for one observation id strictly within allowed scopes."""
    requested_id = observation_id.strip()
    if not requested_id:
        return None

    root = Path(memory_dir).expanduser()
    for path in _observation_files(
        memory_dir=root,
        project_id=project_id,
        bot_id=bot_id,
        scope=scope if scope is not None else "all",
    ):
        document = read_observation_document(path)
        if document is None:
            continue
        metadata, body = document
        if metadata.id != requested_id:
            continue
        if not include_invalidated and not _is_active_metadata(metadata):
            continue
        return path, metadata, body
    return None


def _render_body(
    *,
    observation: str,
    why_it_matters: str,
    evidence: str | None = None,
) -> str:
    body = (
        "\n## Observation\n\n"
        f"{observation.strip()}\n\n"
        "## Why It Matters\n\n"
        f"{why_it_matters.strip()}\n"
    )
    if evidence and evidence.strip():
        body += f"\n## Evidence\n\n{evidence.strip()}\n"
    return body


def _parse_body_sections(body: str) -> dict[str, str]:
    matches = list(re.finditer(r"^## (?P<title>.+)$", body, flags=re.MULTILINE))
    sections: dict[str, str] = {}
    for index, match in enumerate(matches):
        start = match.end()
        end = matches[index + 1].start() if index + 1 < len(matches) else len(body)
        sections[match.group("title").strip()] = body[start:end].strip()
    return sections


def _is_high_similarity_duplicate(
    *,
    candidate_obs: str,
    candidate_why: str,
    candidate_embedding: Sequence[float] | None,
    existing_body: str,
    existing_embedding: Sequence[float] | None,
    similarity_threshold: float,
) -> bool:
    """Stage-3 high-similarity check guarding against false numeric-label merges."""
    cand_nums = set(_NUM_CODE_TOKEN_RE.findall(candidate_obs))
    sections = _parse_body_sections(existing_body)
    existing_obs = sections.get("Observation", existing_body).strip()
    existing_nums = set(_NUM_CODE_TOKEN_RE.findall(existing_obs))

    # Never collapse two observations carrying distinct numeric/identifier values
    # (e.g., "target 0" vs "target 1", "M+" vs "X1", "port 8000" vs "port 9000").
    if cand_nums != existing_nums:
        return False

    if candidate_embedding and existing_embedding and len(candidate_embedding) == len(existing_embedding):
        return cosine_similarity(candidate_embedding, existing_embedding) >= similarity_threshold

    cand_tokens = set(tokenize_fts_list(candidate_obs))
    exist_tokens = set(tokenize_fts_list(existing_obs))
    if len(cand_tokens) < 6 or len(exist_tokens) < 6:
        return False
    union = cand_tokens | exist_tokens
    if not union:
        return False
    jaccard = len(cand_tokens & exist_tokens) / len(union)
    return jaccard >= max(0.90, similarity_threshold)


def _find_similar_active_observation(
    *,
    memory_dir: Path,
    scope: MemoryScope,
    scope_id: str,
    content_hash: str,
    observation_text: str,
    why_text: str,
    candidate_embedding: Sequence[float] | None,
    similarity_threshold: float,
) -> tuple[Path, ObservationFrontmatter, str] | None:
    """Find an exact content-hash or high-similarity active match in the same partition."""
    project_id = scope_id if scope == MemoryScope.PROJECT else None
    bot_id = scope_id if scope == MemoryScope.BOT else None
    db = MemoryIndexDB(memory_dir)

    # Check cached embeddings if available
    embeddings_by_id: dict[str, tuple[float, ...]] = {}
    if candidate_embedding:
        db.sync_from_disk()
        with db.connect() as conn:
            for row in conn.execute(
                """
                SELECT id, embedding FROM memories
                WHERE scope = ? AND scope_id = ? AND status = 'active'
                  AND invalid_at IS NULL AND embedding IS NOT NULL
                """,
                (scope.value, scope_id),
            ).fetchall():
                vec = unpack_embedding(row["embedding"])
                if vec:
                    embeddings_by_id[row["id"]] = vec

    for path in _observation_files(
        memory_dir=memory_dir,
        project_id=project_id,
        bot_id=bot_id,
        scope=scope,
    ):
        doc = read_observation_document(path)
        if doc is None:
            continue
        metadata, body = doc
        if not _is_active_metadata(metadata):
            continue
        sections = _parse_body_sections(body)
        existing_hash = metadata.content_hash or compute_content_hash(
            sections.get("Observation", body),
            sections.get("Why It Matters", ""),
        )
        if existing_hash == content_hash:
            return path, metadata, body
        if _is_high_similarity_duplicate(
            candidate_obs=observation_text,
            candidate_why=why_text,
            candidate_embedding=candidate_embedding,
            existing_body=body,
            existing_embedding=embeddings_by_id.get(metadata.id),
            similarity_threshold=similarity_threshold,
        ):
            return path, metadata, body
    return None


def record_observation_file(
    *,
    memory_dir: str | Path,
    project_id: str,
    memory_type: MemoryType,
    summary: str,
    observation: str,
    why_it_matters: str,
    scope: MemoryScope,
    source_type: MemorySourceType,
    source_session_id: str,
    source_agent: str,
    evidence: str | None = None,
    candidate: bool = False,
    bot_id: str | None = None,
    kind: MemoryKind = MemoryKind.OBSERVATION,
    confidence: float = 0.7,
    decay_k: float | None = None,
    pinned: bool = False,
    valid_at: str | None = None,
    source_bot_id: str | None = None,
    supersedes_id: str | None = None,
    reinforce_id: str | None = None,
    workspace_dir: str | Path | None = None,
    embedder: EmbedderFn | None = None,
    similarity_threshold: float = 0.90,
) -> ObservationRecordResult:
    """Create, reinforce, or supersede a 3-layer observation markdown file.

    Implements 3-stage deduplication:
    1. Explicit ``reinforce_id`` directly reinforces the named observation.
    2. Exact deterministic ID / normalized content-hash match reinforces the
       existing active observation (``confirmation_count += 1`` + ``REINFORCE``
       audit history event).
    3. High-similarity match (embedding cosine >= ``similarity_threshold`` or
       high token Jaccard with identical numeric tokens) reinforces the existing
       observation instead of creating a duplicate.
    """
    summary_text = summary.strip()
    observation_text = observation.strip()
    why_text = why_it_matters.strip()
    if not summary_text:
        raise ValueError("summary must not be empty")
    if not observation_text:
        raise ValueError("observation must not be empty")
    if not why_text:
        raise ValueError("why_it_matters must not be empty")
    if not source_session_id.strip():
        raise ValueError("source_session_id must not be empty")

    scope_enum = MemoryScope(scope)
    kind_enum = MemoryKind(kind)
    memory_type_enum = MemoryType(memory_type)
    source_type_enum = MemorySourceType(source_type)
    resolved_bot_id = sanitize_bot_id(bot_id) if scope_enum == MemoryScope.BOT else (
        sanitize_bot_id(bot_id) if bot_id else None
    )
    scope_id = _scope_id_for(
        scope_enum, project_id=project_id, bot_id=resolved_bot_id
    )
    root = Path(memory_dir).expanduser()
    db = MemoryIndexDB(root)
    now_iso = _utc_now_iso()
    content_hash = compute_content_hash(observation_text, why_text)

    candidate_embedding = (
        db._safe_embed(embedder, f"{summary_text}\n{observation_text}\n{why_text}")
        if embedder is not None
        else None
    )

    with memory_file_lock(root):
        # Stage 0: explicit reinforce_id
        if not candidate and reinforce_id and reinforce_id.strip():
            target = observation_document_by_id(
                memory_dir=root,
                project_id=project_id,
                bot_id=resolved_bot_id,
                observation_id=reinforce_id.strip(),
                include_invalidated=False,
            )
            if target is not None:
                t_path, t_meta, t_body = target
                old_summary = t_meta.summary
                t_meta.confirmation_count += 1
                if t_meta.kind == MemoryKind.HINDSIGHT_RULE:
                    t_meta.hit_count += 1
                t_meta.updated_at = now_iso
                t_meta.confidence = min(0.98, max(t_meta.confidence, float(confidence)))
                if pinned:
                    t_meta.pinned = True
                write_observation_document(t_path, metadata=t_meta, body=t_body)
                db.upsert_file(t_path)
                t_scope_id = _scope_id_for(
                    t_meta.scope, project_id=t_meta.project_id, bot_id=t_meta.bot_id
                )
                db.record_history(
                    memory_id=t_meta.id,
                    scope=t_meta.scope,
                    scope_id=t_scope_id,
                    event="REINFORCE",
                    old_content=old_summary,
                    new_content=summary_text,
                    reason="explicit reinforce_id",
                    actor=source_agent,
                    created_at=now_iso,
                )
                rel = "/" + t_path.relative_to(root).as_posix()
                res: ObservationRecordResult = {
                    "observation_id": t_meta.id,
                    "path": _agent_path(rel),
                    "created": False,
                    "memory_type": t_meta.memory_type,
                    "scope": t_meta.scope,
                    "reinforced": True,
                    "action": "reinforce",
                    "confirmation_count": t_meta.confirmation_count,
                }
                if t_meta.project_id:
                    res["project_id"] = t_meta.project_id
                if t_meta.bot_id:
                    res["bot_id"] = t_meta.bot_id
                return res

        observation_id = _observation_id(
            memory_type=memory_type_enum,
            scope=scope_enum,
            observation=observation_text,
            why_it_matters=why_text,
            project_id=project_id,
            bot_id=resolved_bot_id,
        )
        memory_path = _memory_path(
            observation_id=observation_id,
            scope=scope_enum,
            project_id=project_id,
            bot_id=resolved_bot_id,
        )
        path = root / memory_path.lstrip("/")

        # Stage 1 & 2: Exact ID check + normalized hash / high-similarity dedup
        existing_match: tuple[Path, ObservationFrontmatter, str] | None = None
        if path.exists():
            parsed_existing = read_observation_document(path)
            if parsed_existing and (
                candidate
                or parsed_existing[0].status == "candidate"
                or (
                    parsed_existing[0].status == "invalidated"
                    and parsed_existing[0].review_note
                )
            ):
                existing = parsed_existing[0]
                prior: ObservationRecordResult = {
                    "observation_id": existing.id,
                    "path": _agent_path(memory_path),
                    "created": False,
                    "memory_type": existing.memory_type,
                    "scope": existing.scope,
                    "status": existing.status,
                }
                if existing.project_id:
                    prior["project_id"] = existing.project_id
                if existing.bot_id:
                    prior["bot_id"] = existing.bot_id
                return prior
            if parsed_existing is not None and _is_active_metadata(parsed_existing[0]):
                existing_match = (path, parsed_existing[0], parsed_existing[1])

        if not candidate and existing_match is None:
            existing_match = _find_similar_active_observation(
                memory_dir=root,
                scope=scope_enum,
                scope_id=scope_id,
                content_hash=content_hash,
                observation_text=observation_text,
                why_text=why_text,
                candidate_embedding=candidate_embedding,
                similarity_threshold=similarity_threshold,
            )

        if existing_match is not None:
            ex_path, ex_meta, ex_body = existing_match
            old_summary = ex_meta.summary
            ex_meta.confirmation_count += 1
            if ex_meta.kind == MemoryKind.HINDSIGHT_RULE:
                ex_meta.hit_count += 1
            ex_meta.updated_at = now_iso
            if pinned and not ex_meta.pinned:
                ex_meta.pinned = True
            write_observation_document(ex_path, metadata=ex_meta, body=ex_body)
            db.upsert_file(ex_path)
            db.record_history(
                memory_id=ex_meta.id,
                scope=ex_meta.scope,
                scope_id=scope_id,
                event="REINFORCE",
                old_content=old_summary,
                new_content=summary_text,
                reason="deduplicated reinforcement",
                actor=source_agent,
                created_at=now_iso,
            )
            rel_path = "/" + ex_path.relative_to(root).as_posix()
            result: ObservationRecordResult = {
                "observation_id": ex_meta.id,
                "path": _agent_path(rel_path),
                "created": False,
                "memory_type": ex_meta.memory_type,
                "scope": ex_meta.scope,
                "reinforced": True,
                "action": "reinforce",
                "confirmation_count": ex_meta.confirmation_count,
            }
            if ex_meta.scope == MemoryScope.PROJECT and ex_meta.project_id:
                result["project_id"] = ex_meta.project_id
            if ex_meta.scope == MemoryScope.BOT and ex_meta.bot_id:
                result["bot_id"] = ex_meta.bot_id
            if ex_meta.kind != MemoryKind.OBSERVATION:
                result["kind"] = ex_meta.kind
            return result

        # Create brand-new observation (or reactivate previously invalidated exact path)
        metadata = ObservationFrontmatter(
            id=observation_id,
            created_at=now_iso,
            summary=summary_text,
            memory_type=memory_type_enum,
            scope=scope_enum,
            status="candidate" if candidate else "active",
            project_id=project_id if scope_enum == MemoryScope.PROJECT else None,
            bot_id=resolved_bot_id if scope_enum == MemoryScope.BOT else None,
            kind=kind_enum,
            valid_at=valid_at,
            confidence=max(0.0, min(1.0, float(confidence))),
            confirmation_count=0,
            decay_k=decay_k,
            pinned=bool(pinned),
            source_bot_id=sanitize_bot_id(source_bot_id) if source_bot_id else None,
            source=ObservationSourceFrontmatter(
                type=source_type_enum,
                agent=source_agent,
                session_id=source_session_id.strip(),
            ),
        )
        body = _render_body(
            observation=observation_text,
            why_it_matters=why_text,
            evidence=evidence.strip() if evidence else None,
        )
        write_observation_document(path, metadata=metadata, body=body)
        if scope_enum == MemoryScope.PROJECT and workspace_dir is not None:
            write_project_meta_if_needed(root, project_id, workspace=workspace_dir)

        db.upsert_file(path, embedding=candidate_embedding)
        db.record_history(
            memory_id=observation_id,
            scope=scope_enum,
            scope_id=scope_id,
            event="ADD",
            old_content=None,
            new_content=summary_text,
            reason=f"recorded by {source_agent}",
            actor=source_agent,
            created_at=now_iso,
        )
        db.increment_partition_counter(scope_enum, scope_id, delta=1)

        superseded_target_id: str | None = None
        if (
            not candidate
            and supersedes_id
            and supersedes_id.strip()
            and supersedes_id.strip() != observation_id
        ):
            from .relations import link_observation_files

            link_res = link_observation_files(
                memory_dir=root,
                project_id=project_id,
                bot_id=resolved_bot_id,
                source_observation_id=observation_id,
                target_observation_id=supersedes_id.strip(),
                relation=ObservationRelation.SUPERSEDES,
                reason=f"Superseded by {observation_id}: {summary_text}",
                bidirectional=False,
                actor=source_agent,
            )
            if link_res.get("linked"):
                superseded_target_id = supersedes_id.strip()

        result = {
            "observation_id": observation_id,
            "path": _agent_path(memory_path),
            "created": True,
            "memory_type": memory_type_enum,
            "scope": scope_enum,
        }
        if scope_enum == MemoryScope.PROJECT:
            result["project_id"] = project_id
        if scope_enum == MemoryScope.BOT and resolved_bot_id:
            result["bot_id"] = resolved_bot_id
        if kind_enum != MemoryKind.OBSERVATION:
            result["kind"] = kind_enum
        if candidate:
            result["status"] = "candidate"
        if superseded_target_id:
            result["superseded_id"] = superseded_target_id
        if pinned:
            result["pinned"] = True
        return result


def update_observation_file(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    observation_id: str,
    bot_id: str | None = None,
    summary: str | None = None,
    observation: str | None = None,
    why_it_matters: str | None = None,
    evidence: str | None = None,
    confidence: float | None = None,
    pinned: bool | None = None,
    kind: MemoryKind | None = None,
    decay_k: float | None = None,
    expired_at: str | None = None,
    confirmation_count: int | None = None,
    reason: str = "",
    actor: str = "agent",
    embedder: EmbedderFn | None = None,
    include_invalidated: bool = False,
) -> dict[str, Any]:
    """Update frontmatter and/or body fields of an observation with audit logging."""
    root = Path(memory_dir).expanduser()
    db = MemoryIndexDB(root)
    now_iso = _utc_now_iso()

    with memory_file_lock(root):
        found = observation_document_by_id(
            memory_dir=root,
            project_id=project_id,
            bot_id=bot_id,
            observation_id=observation_id,
            include_invalidated=include_invalidated,
        )
        if found is None:
            return {
                "updated": False,
                "observation_id": observation_id.strip(),
                "error": "Observation not found in allowed scopes.",
            }
        path, metadata, body = found
        old_summary = metadata.summary
        sections = _parse_body_sections(body)
        body_changed = False

        if summary is not None:
            clean_summary = summary.strip()
            if not clean_summary:
                raise ValueError("summary must not be empty")
            metadata.summary = clean_summary
        if observation is not None:
            clean_obs = observation.strip()
            if not clean_obs:
                raise ValueError("observation must not be empty")
            sections["Observation"] = clean_obs
            body_changed = True
        if why_it_matters is not None:
            clean_why = why_it_matters.strip()
            if not clean_why:
                raise ValueError("why_it_matters must not be empty")
            sections["Why It Matters"] = clean_why
            body_changed = True
        if evidence is not None:
            sections["Evidence"] = evidence.strip()
            body_changed = True
        if confidence is not None:
            metadata.confidence = max(0.0, min(1.0, float(confidence)))
        if pinned is not None:
            metadata.pinned = bool(pinned)
        if kind is not None:
            metadata.kind = MemoryKind(kind)
        if decay_k is not None:
            metadata.decay_k = max(0.0, float(decay_k))
        if expired_at is not None:
            metadata.expired_at = expired_at.strip() or None
        if confirmation_count is not None:
            metadata.confirmation_count = max(0, int(confirmation_count))

        if body_changed:
            body = _render_body(
                observation=sections.get("Observation", ""),
                why_it_matters=sections.get("Why It Matters", ""),
                evidence=sections.get("Evidence") or None,
            )
            metadata.content_hash = compute_content_hash(
                sections.get("Observation", ""),
                sections.get("Why It Matters", ""),
            )

        metadata.updated_at = now_iso
        write_observation_document(path, metadata=metadata, body=body)

        new_emb = (
            db._safe_embed(embedder, f"{metadata.summary}\n{body}")
            if embedder is not None
            else None
        )
        db.upsert_file(path, embedding=new_emb)
        scope_id = _scope_id_for(
            metadata.scope, project_id=metadata.project_id, bot_id=metadata.bot_id
        )
        db.record_history(
            memory_id=metadata.id,
            scope=metadata.scope,
            scope_id=scope_id,
            event="UPDATE",
            old_content=old_summary,
            new_content=metadata.summary,
            reason=reason.strip() or "updated",
            actor=actor,
            created_at=now_iso,
        )
        rel = "/" + path.relative_to(root).as_posix()
        return {
            "updated": True,
            "observation_id": metadata.id,
            "path": _agent_path(rel),
            "summary": metadata.summary,
            "pinned": metadata.pinned,
            "confidence": metadata.confidence,
            "confirmation_count": metadata.confirmation_count,
        }


def invalidate_observation_file(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    observation_id: str,
    bot_id: str | None = None,
    reason: str = "",
    superseded_by: str | None = None,
    actor: str = "agent",
    event: str = "INVALIDATE",
) -> dict[str, Any]:
    """Soft-invalidate an observation (never hard-deletes) and record audit history."""
    root = Path(memory_dir).expanduser()
    db = MemoryIndexDB(root)
    now_iso = _utc_now_iso()

    with memory_file_lock(root):
        found = observation_document_by_id(
            memory_dir=root,
            project_id=project_id,
            bot_id=bot_id,
            observation_id=observation_id,
            include_invalidated=True,
        )
        if found is None:
            return {
                "invalidated": False,
                "observation_id": observation_id.strip(),
                "error": "Observation not found in allowed scopes.",
            }
        path, metadata, body = found
        already_invalidated = not _is_active_metadata(metadata)
        old_summary = metadata.summary
        metadata.status = "invalidated"
        metadata.invalid_at = metadata.invalid_at or now_iso
        metadata.expired_at = metadata.expired_at or now_iso
        metadata.updated_at = now_iso
        if superseded_by and superseded_by.strip():
            metadata.superseded_by = superseded_by.strip()
        write_observation_document(path, metadata=metadata, body=body)
        db.upsert_file(path)

        scope_id = _scope_id_for(
            metadata.scope, project_id=metadata.project_id, bot_id=metadata.bot_id
        )
        if not already_invalidated:
            db.record_history(
                memory_id=metadata.id,
                scope=metadata.scope,
                scope_id=scope_id,
                event=event,
                old_content=old_summary,
                new_content=None,
                reason=reason.strip() or event.lower(),
                actor=actor,
                created_at=now_iso,
            )
        rel = "/" + path.relative_to(root).as_posix()
        return {
            "invalidated": not already_invalidated,
            "already_invalidated": already_invalidated,
            "observation_id": metadata.id,
            "path": _agent_path(rel),
            "superseded_by": metadata.superseded_by,
            "invalid_at": metadata.invalid_at,
        }


def restore_observation_file(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    observation_id: str,
    bot_id: str | None = None,
    reason: str = "",
    actor: str = "agent",
) -> dict[str, Any]:
    """Restore a soft-invalidated observation back to active status."""
    root = Path(memory_dir).expanduser()
    db = MemoryIndexDB(root)
    now_iso = _utc_now_iso()

    with memory_file_lock(root):
        found = observation_document_by_id(
            memory_dir=root,
            project_id=project_id,
            bot_id=bot_id,
            observation_id=observation_id,
            include_invalidated=True,
        )
        if found is None:
            return {
                "restored": False,
                "observation_id": observation_id.strip(),
                "error": "Observation not found in allowed scopes.",
            }
        path, metadata, body = found
        metadata.status = "active"
        metadata.invalid_at = None
        metadata.expired_at = None
        metadata.superseded_by = None
        metadata.updated_at = now_iso
        write_observation_document(path, metadata=metadata, body=body)
        db.upsert_file(path)

        scope_id = _scope_id_for(
            metadata.scope, project_id=metadata.project_id, bot_id=metadata.bot_id
        )
        db.record_history(
            memory_id=metadata.id,
            scope=metadata.scope,
            scope_id=scope_id,
            event="RESTORE",
            old_content=None,
            new_content=metadata.summary,
            reason=reason.strip() or "restored",
            actor=actor,
            created_at=now_iso,
        )
        rel = "/" + path.relative_to(root).as_posix()
        return {
            "restored": True,
            "observation_id": metadata.id,
            "path": _agent_path(rel),
        }


def get_memory_history(
    *,
    memory_dir: str | Path,
    memory_id: str | None = None,
    scope: MemoryScope | str | None = None,
    scope_id: str | None = None,
    limit: int = 50,
) -> list[MemoryHistoryEntry]:
    """Read audit history from ``.index.sqlite3``."""
    return MemoryIndexDB(memory_dir).get_history(
        memory_id=memory_id,
        scope=scope,
        scope_id=scope_id,
        limit=limit,
    )


def _profile_target_path(
    *,
    memory_dir: Path,
    scope: MemoryScope,
    project_id: str | None = None,
    bot_id: str | None = None,
    filename: str | None = None,
) -> tuple[Path, str, str, str]:
    """Return ``(disk_path, memory_rel_path, scope_id, template_text)``."""
    from ..context import BOT_MEMORY_TEMPLATE, PROFILE_TEMPLATES

    if scope == MemoryScope.GLOBAL:
        name = (filename or "USER_PROFILE.md").strip()
        if name not in GLOBAL_PROFILE_FILENAMES:
            allowed = ", ".join(sorted(GLOBAL_PROFILE_FILENAMES))
            raise ValueError(f"Global profile filename must be one of: {allowed}")
        rel = f"/profile/{name}"
        return memory_dir / rel.lstrip("/"), rel, "", PROFILE_TEMPLATES[rel]
    if scope == MemoryScope.PROJECT:
        if not project_id or not project_id.strip():
            raise ValueError("project_id is required for project profile")
        pid = project_id.strip()
        rel = f"/profile/projects/{pid}/PROJECT_PROFILE.md"
        template = PROFILE_TEMPLATES["/profile/projects/{project_id}/PROJECT_PROFILE.md"]
        return memory_dir / rel.lstrip("/"), rel, pid, template
    if scope == MemoryScope.BOT:
        safe_bot = sanitize_bot_id(bot_id)
        rel = f"/profile/bots/{safe_bot}/BOT_MEMORY.md"
        return memory_dir / rel.lstrip("/"), rel, safe_bot, BOT_MEMORY_TEMPLATE
    raise ValueError(f"Unsupported profile scope: {scope}")


def read_profile_file(
    *,
    memory_dir: str | Path,
    scope: MemoryScope | str,
    project_id: str | None = None,
    bot_id: str | None = None,
    filename: str | None = None,
) -> dict[str, Any]:
    """Read a profile markdown file lazily without creating missing files on disk."""
    root = Path(memory_dir).expanduser()
    scope_enum = MemoryScope(scope)
    disk_path, rel_path, scope_id, template = _profile_target_path(
        memory_dir=root,
        scope=scope_enum,
        project_id=project_id,
        bot_id=bot_id,
        filename=filename,
    )
    exists = disk_path.is_file()
    content = ""
    if exists:
        try:
            content = disk_path.read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            exists = False
    return {
        "scope": scope_enum.value,
        "scope_id": scope_id,
        "path": _agent_path(rel_path),
        "file_path": rel_path.lstrip("/"),
        "exists": exists,
        "content": content,
        "template": template,
    }


def update_profile_file(
    *,
    memory_dir: str | Path,
    scope: MemoryScope | str,
    content: str,
    project_id: str | None = None,
    bot_id: str | None = None,
    filename: str | None = None,
    mode: Literal["replace", "append"] = "replace",
    reason: str = "",
    actor: str = "agent",
    workspace_dir: str | Path | None = None,
) -> dict[str, Any]:
    """Lazily create/update a profile markdown file atomically with audit history."""
    root = Path(memory_dir).expanduser()
    scope_enum = MemoryScope(scope)
    disk_path, rel_path, scope_id, template = _profile_target_path(
        memory_dir=root,
        scope=scope_enum,
        project_id=project_id,
        bot_id=bot_id,
        filename=filename,
    )
    db = MemoryIndexDB(root)
    now_iso = _utc_now_iso()

    with memory_file_lock(root):
        old_content = (
            disk_path.read_text(encoding="utf-8") if disk_path.is_file() else None
        )
        if mode == "append":
            base = old_content if old_content is not None else template
            addition = content.strip()
            if not addition:
                new_content = base
            elif addition in base:
                new_content = base
            else:
                new_content = base.rstrip() + "\n\n" + addition + "\n"
        else:
            new_content = content

        atomic_write_text(disk_path, new_content)
        if scope_enum == MemoryScope.PROJECT and workspace_dir is not None and project_id:
            write_project_meta_if_needed(root, project_id, workspace=workspace_dir)

        db.record_history(
            memory_id=rel_path.lstrip("/"),
            scope=scope_enum,
            scope_id=scope_id,
            event="PROFILE_UPDATE",
            old_content=old_content,
            new_content=new_content,
            reason=reason.strip() or f"profile {mode}",
            actor=actor,
            created_at=now_iso,
        )
        return {
            "updated": True,
            "scope": scope_enum.value,
            "scope_id": scope_id,
            "path": _agent_path(rel_path),
            "created": old_content is None,
        }


def get_memory_stats(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    bot_id: str | None = None,
) -> dict[str, Any]:
    """Return 3-layer memory statistics (bot/project/global, active/invalidated, hindsight)."""
    return MemoryIndexDB(memory_dir).stats(
        project_id=project_id,
        bot_id=bot_id,
        sync=True,
    )


def record_hindsight_injection(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    observation_ids: Sequence[str],
    bot_id: str | None = None,
) -> int:
    """Increment ``injected_count`` on active hindsight rules that were injected into prompt."""
    root = Path(memory_dir).expanduser()
    db = MemoryIndexDB(root)
    updated = 0
    unique_ids = [oid.strip() for oid in dict.fromkeys(observation_ids) if oid and oid.strip()]
    if not unique_ids:
        return 0

    with memory_file_lock(root):
        for obs_id in unique_ids:
            found = observation_document_by_id(
                memory_dir=root,
                project_id=project_id,
                bot_id=bot_id,
                observation_id=obs_id,
                include_invalidated=False,
            )
            if found is None:
                continue
            path, metadata, body = found
            if metadata.kind != MemoryKind.HINDSIGHT_RULE:
                continue
            metadata.injected_count += 1
            write_observation_document(path, metadata=metadata, body=body)
            db.upsert_file(path)
            updated += 1
    return updated


def record_hindsight_hit(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    observation_id: str,
    bot_id: str | None = None,
) -> bool:
    """Increment ``hit_count`` on an active hindsight rule when it proves useful."""
    root = Path(memory_dir).expanduser()
    db = MemoryIndexDB(root)

    with memory_file_lock(root):
        found = observation_document_by_id(
            memory_dir=root,
            project_id=project_id,
            bot_id=bot_id,
            observation_id=observation_id,
            include_invalidated=False,
        )
        if found is None:
            return False
        path, metadata, body = found
        if metadata.kind != MemoryKind.HINDSIGHT_RULE:
            return False
        metadata.hit_count += 1
        metadata.updated_at = _utc_now_iso()
        write_observation_document(path, metadata=metadata, body=body)
        db.upsert_file(path)
        return True
