"""Shared types for JWMemory 3-layer observation storage, search, and lifecycle."""

from __future__ import annotations

import re
from dataclasses import dataclass
from enum import StrEnum
from typing import NotRequired, TypedDict

DEFAULT_BOT_ID = "jinwu"

_SAFE_BOT_ID_RE = re.compile(r"[^A-Za-z0-9._-]+")


def sanitize_bot_id(bot_id: str | None = None) -> str:
    """Return a filesystem-safe path segment for a bot memory namespace."""
    if not bot_id or not isinstance(bot_id, str):
        return DEFAULT_BOT_ID
    cleaned = _SAFE_BOT_ID_RE.sub("-", bot_id.strip()).strip(".-_")
    if not cleaned or cleaned in {".", ".."} or ".." in cleaned:
        return DEFAULT_BOT_ID
    return cleaned[:64]


class MemoryType(StrEnum):
    """Cognitive categories of reusable memory an observation can represent."""

    SEMANTIC = "semantic"
    PROCEDURAL = "procedural"
    EPISODIC = "episodic"


class MemoryScope(StrEnum):
    """Visibility layer of a memory item: bot-private, project-shared, or global."""

    BOT = "bot"
    GLOBAL = "global"
    PROJECT = "project"


class MemoryKind(StrEnum):
    """Structural/lifecycle origin of a stored memory item."""

    OBSERVATION = "observation"
    HINDSIGHT_RULE = "hindsight_rule"
    DEDUCTION = "deduction"
    INDUCTION = "induction"


class AgentMemoryContext(StrEnum):
    """Execution context governing layer permissions and prompt budgets."""

    PRIMARY = "primary"
    BOT = "bot"
    SUBAGENT = "subagent"
    CRON = "cron"
    PRE_COMPRESS = "pre_compress"


class MemorySourceType(StrEnum):
    """Where a memory observation originated."""

    SUBAGENT = "subagent"
    TURN = "turn"
    PRE_COMPRESS = "pre_compress"
    CONSOLIDATION = "consolidation"
    DELEGATION = "delegation"


class ObservationSearchMode(StrEnum):
    """Search modes supported by `search_observations`."""

    RANKED = "ranked"
    REGEX = "regex"


class ObservationRelation(StrEnum):
    """Allowed relationship labels between observations."""

    COMPLEMENTS = "complements"
    CONTRADICTS = "contradicts"
    SUPERSEDES = "supersedes"


DEFAULT_DECAY_K_BY_TYPE: dict[MemoryType, float] = {
    MemoryType.SEMANTIC: 0.001,
    MemoryType.PROCEDURAL: 0.005,
    MemoryType.EPISODIC: 0.02,
}

DEFAULT_DECAY_K_BY_KIND: dict[MemoryKind, float] = {
    MemoryKind.HINDSIGHT_RULE: 0.0005,
    MemoryKind.DEDUCTION: 0.001,
    MemoryKind.INDUCTION: 0.001,
}


class ObservationRecordResult(TypedDict):
    """Result returned by `record_observation`."""

    observation_id: str
    path: str
    created: bool
    memory_type: MemoryType
    scope: MemoryScope
    project_id: NotRequired[str]
    status: NotRequired[str]
    bot_id: NotRequired[str]
    kind: NotRequired[MemoryKind]
    reinforced: NotRequired[bool]
    action: NotRequired[str]
    superseded_id: NotRequired[str]
    confirmation_count: NotRequired[int]
    confidence: NotRequired[float]
    pinned: NotRequired[bool]


class RelatedObservationResult(TypedDict):
    """One resolved observation relationship exposed to memory tools."""

    observation_id: str
    path: str
    memory_type: MemoryType
    scope: MemoryScope
    summary: str
    relation: NotRequired[ObservationRelation]
    reason: NotRequired[str]
    project_id: NotRequired[str]
    bot_id: NotRequired[str]


@dataclass(frozen=True)
class ObservationSearchDocument:
    """Parsed observation document ready for search, scoring, and indexing."""

    observation_id: str
    path: str
    memory_type: MemoryType
    scope: MemoryScope
    summary: str
    body: str
    text: str
    related_observations: tuple[RelatedObservationResult, ...] = ()
    project_id: str | None = None
    bot_id: str | None = None
    kind: MemoryKind = MemoryKind.OBSERVATION
    status: str = "active"
    created_at: str | None = None
    updated_at: str | None = None
    valid_at: str | None = None
    invalid_at: str | None = None
    expired_at: str | None = None
    superseded_by: str | None = None
    confidence: float = 0.7
    confirmation_count: int = 0
    decay_k: float | None = None
    pinned: bool = False
    content_hash: str | None = None
    injected_count: int = 0
    hit_count: int = 0
    source_bot_id: str | None = None


class ObservationSearchHit(TypedDict):
    """One result returned by `search_observations`."""

    observation_id: str
    path: str
    memory_type: MemoryType
    scope: MemoryScope
    summary: str
    matches: list[str]
    related_observations: NotRequired[list[RelatedObservationResult]]
    score: NotRequired[float]
    project_id: NotRequired[str]
    bot_id: NotRequired[str]
    kind: NotRequired[MemoryKind]
    confidence: NotRequired[float]
    confirmation_count: NotRequired[int]
    pinned: NotRequired[bool]
    created_at: NotRequired[str]
    retention: NotRequired[float]
    bm25_score: NotRequired[float]
    vector_score: NotRequired[float]
    link_boost: NotRequired[float]


class ObservationReadResult(TypedDict):
    """Full observation document returned by `read_memory`."""

    observation_id: str
    path: str
    memory_type: MemoryType
    scope: MemoryScope
    summary: str
    text: str
    related_observations: NotRequired[list[RelatedObservationResult]]
    project_id: NotRequired[str]
    bot_id: NotRequired[str]
    kind: NotRequired[MemoryKind]
    status: NotRequired[str]
    confidence: NotRequired[float]
    confirmation_count: NotRequired[int]
    pinned: NotRequired[bool]
    superseded_by: NotRequired[str]
    injected_count: NotRequired[int]
    hit_count: NotRequired[int]


class MemoryHistoryEntry(TypedDict):
    """One append-only audit history record from `.index.sqlite3`."""

    id: str
    memory_id: str
    scope: str
    scope_id: str
    event: str
    old_content: str | None
    new_content: str | None
    reason: str | None
    actor: str | None
    created_at: str
