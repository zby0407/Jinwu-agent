"""Hybrid retrieval scoring, CJK-safe FTS5 tokenization, and 2-factor retention."""

from __future__ import annotations

import math
import re
import struct
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from .types import (
    DEFAULT_DECAY_K_BY_KIND,
    DEFAULT_DECAY_K_BY_TYPE,
    MemoryKind,
    MemoryScope,
    MemoryType,
    ObservationSearchDocument,
)

# CJK Unified Ideographs + Extension A + Compatibility Ideographs
_CJK_RUN_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+")
# ASCII / alphanumeric tokens preserving short technical tokens like M+, AR, X1, C++, 24h
_TOKEN_RUN_RE = re.compile(
    r"[A-Za-z0-9][A-Za-z0-9_.-]*[+#]*|[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+"
)

DEFAULT_SEMANTIC_FLOOR = 0.15
DEFAULT_ENTITY_BOOST_WEIGHT = 0.5
DEFAULT_LINK_BOOST_STEP = 0.25
STALE_EXPIRED_PENALTY = 0.5


def _encode_special_token(token: str) -> str:
    """Encode ``+`` and ``#`` so SQLite FTS5 preserves tokens like ``M+`` and ``C++``."""
    lowered = token.casefold()
    if "+" in lowered:
        lowered = lowered.replace("+", "_plus_")
    if "#" in lowered:
        lowered = lowered.replace("#", "_sharp_")
    return lowered


def tokenize_fts_list(text: str) -> list[str]:
    """Tokenize CJK (overlapping bigrams + single chars) and ASCII/technical tokens.

    Preserves short technical terms such as ``M+``, ``AR``, ``X1``, ``v2``, and
    produces overlapping bigrams for CJK sequences (matching ``src/knowledge_base/fts.py``).
    """
    tokens: list[str] = []
    for match in _TOKEN_RUN_RE.finditer(text or ""):
        chunk = match.group(0)
        if _CJK_RUN_RE.fullmatch(chunk):
            if len(chunk) == 1:
                tokens.append(chunk)
            else:
                tokens.extend(chunk[i : i + 2] for i in range(len(chunk) - 1))
        else:
            encoded = _encode_special_token(chunk)
            # Split dotted/hyphenated compound tokens into both full & sub-tokens
            # so "silent-failure" matches "silent" and "failure" as well as "silent-failure".
            if "-" in encoded or "." in encoded:
                parts = [p for p in re.split(r"[-.]+", encoded) if p]
                for part in parts:
                    tokens.append(part)
            else:
                tokens.append(encoded)
    return tokens


def tokenize_fts(text: str) -> str:
    """Return space-separated FTS5 index tokens for ``text``."""
    return " ".join(tokenize_fts_list(text))


def build_fts5_match_query(query: str) -> tuple[str, int]:
    """Build a safe SQLite FTS5 MATCH expression and return ``(expr, unique_term_count)``.

    Never raises FTS5 syntax errors on punctuation such as ``?``, ``:``, ``-``,
    ``+``, quotes, brackets, or boolean keywords.
    """
    raw_tokens = tokenize_fts_list(query.replace("|", " "))
    if not raw_tokens:
        return "", 0
    seen: set[str] = set()
    parts: list[str] = []
    for token in raw_tokens:
        if not token or token in seen:
            continue
        seen.add(token)
        escaped = token.replace('"', '""')
        parts.append(f'"{escaped}"')
    return " OR ".join(parts), len(parts)


def normalize_bm25(raw_rank: float, query_term_count: int) -> float:
    """Normalize SQLite FTS5 BM25 rank to ``(0, 1)`` via query-length-adaptive sigmoid.

    SQLite FTS5 returns negative BM25 scores (more negative = better match).
    Because BM25 magnitudes scale with query term count, shifting the sigmoid
    midpoint prevents long queries from saturating at ``1.0``.
    """
    raw_score = -raw_rank if raw_rank < 0 else float(raw_rank)
    terms = max(1, int(query_term_count))
    if terms <= 3:
        midpoint, steepness = 5.0, 0.7
    elif terms <= 6:
        midpoint, steepness = 7.0, 0.6
    elif terms <= 9:
        midpoint, steepness = 9.0, 0.5
    elif terms <= 15:
        midpoint, steepness = 10.0, 0.5
    else:
        midpoint, steepness = 12.0, 0.5

    exponent = -steepness * (raw_score - midpoint)
    exponent = max(-60.0, min(60.0, exponent))
    return 1.0 / (1.0 + math.exp(exponent))


def effective_decay_k(
    memory_type: MemoryType,
    kind: MemoryKind = MemoryKind.OBSERVATION,
    explicit_decay_k: float | None = None,
) -> float:
    """Return the effective exponential decay constant for one memory item."""
    if explicit_decay_k is not None:
        return max(0.0, float(explicit_decay_k))
    if kind in DEFAULT_DECAY_K_BY_KIND:
        return DEFAULT_DECAY_K_BY_KIND[kind]
    return DEFAULT_DECAY_K_BY_TYPE.get(memory_type, 0.02)


def parse_timestamp(value: str | None) -> datetime | None:
    """Parse an ISO-8601 timestamp string into an aware UTC datetime."""
    if not value or not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def compute_age_days(
    created_at: str | None,
    *,
    now: datetime | None = None,
) -> float:
    """Return non-negative age in days for a memory timestamp."""
    parsed = parse_timestamp(created_at)
    if parsed is None:
        return 0.0
    reference = now.astimezone(UTC) if now is not None else datetime.now(UTC)
    delta_seconds = (reference - parsed).total_seconds()
    return max(0.0, delta_seconds / 86_400.0)


def compute_retention(
    age_days: float,
    decay_k: float,
    confirmation_count: int = 0,
    *,
    pinned: bool = False,
    expired: bool = False,
) -> float:
    """Compute 2-factor retention (exponential age decay × log confirmation boost).

    Pinned memories bypass exponential decay completely (``retention = 1.0``).
    Stale memories with ``expired_at`` set incur a retrieval penalty unless pinned.
    """
    if pinned:
        return 1.0
    age_decay = math.exp(-max(0.0, float(decay_k)) * max(0.0, float(age_days)))
    confirmation_boost = min(
        1.8,
        1.0 + math.log1p(max(0, int(confirmation_count))) * 0.08,
    )
    retention = age_decay * confirmation_boost
    if expired:
        retention *= STALE_EXPIRED_PENALTY
    return retention


def pack_embedding(vector: Sequence[float]) -> bytes:
    """Pack a float vector into a little-endian float32 BLOB."""
    floats = [float(v) for v in vector]
    return struct.pack(f"<{len(floats)}f", *floats)


def unpack_embedding(blob: bytes | bytearray | memoryview | None) -> tuple[float, ...]:
    """Unpack a float32 BLOB, auto-detecting dimension from ``len(blob) // 4``."""
    if not blob:
        return ()
    raw = bytes(blob)
    if len(raw) % 4 != 0:
        return ()
    dim = len(raw) // 4
    if dim == 0:
        return ()
    return struct.unpack(f"<{dim}f", raw)


def cosine_similarity(a: Sequence[float], b: Sequence[float]) -> float:
    """Compute pure-Python cosine similarity safely."""
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = 0.0
    norm_a = 0.0
    norm_b = 0.0
    for x, y in zip(a, b):
        fx = float(x)
        fy = float(y)
        dot += fx * fy
        norm_a += fx * fx
        norm_b += fy * fy
    if norm_a <= 0.0 or norm_b <= 0.0:
        return 0.0
    return dot / math.sqrt(norm_a * norm_b)


@dataclass(frozen=True)
class ScoredCandidate:
    """Unified scored retrieval candidate preserving full memory metadata."""

    key: str
    document: ObservationSearchDocument
    bm25_score: float
    vector_score: float
    link_boost: float
    combined_score: float
    retention: float
    final_score: float


def compute_link_boosts(
    documents_by_id: Mapping[str, ObservationSearchDocument],
    seed_ids: Sequence[str],
    *,
    step: float = DEFAULT_LINK_BOOST_STEP,
    cap: float = DEFAULT_ENTITY_BOOST_WEIGHT,
) -> dict[str, float]:
    """Accumulate 1-hop linked-memory boosts strictly within ``documents_by_id``."""
    boosts: dict[str, float] = {}
    for seed_id in seed_ids:
        doc = documents_by_id.get(seed_id)
        if doc is None:
            continue
        for rel in doc.related_observations:
            target_id = rel["observation_id"]
            if target_id == seed_id or target_id not in documents_by_id:
                continue
            boosts[target_id] = min(cap, boosts.get(target_id, 0.0) + step)
    return boosts


def fuse_and_rerank(
    *,
    documents_by_key: Mapping[str, ObservationSearchDocument],
    bm25_scores: Mapping[str, float],
    vector_scores: Mapping[str, float] | None = None,
    link_boosts_by_id: Mapping[str, float] | None = None,
    now: datetime | None = None,
    semantic_floor: float = DEFAULT_SEMANTIC_FLOOR,
    entity_boost_weight: float = DEFAULT_ENTITY_BOOST_WEIGHT,
    limit: int = 8,
    layer_quotas: Mapping[MemoryScope, int] | None = None,
) -> list[ScoredCandidate]:
    """Fuse parallel FTS5 + dense vector UNION with 1-hop links and 2-factor retention.

    Fixes DeepMem Bugs #1, #2, and #7:
    - Parallel UNION of FTS5 and vector candidates (never FTS5 hard-gating, and
      graceful FTS5-only mode when no vector scores are present).
    - Full metadata (``created_at``, ``decay_k``, ``confirmation_count``,
      ``confidence``, ``pinned``, ``expired_at``) preserved through fusion so
      retention × confidence reranking genuinely governs ranking.
    - Optional per-layer reserved quotas guarantee large Global memory cannot
      crowd out Project or Bot hits when searching across layers.
    """
    vec_map = vector_scores or {}
    link_map = link_boosts_by_id or {}

    candidate_keys: set[str] = set()
    for key, score in bm25_scores.items():
        if score > 0.0 and key in documents_by_key:
            candidate_keys.add(key)
    for key, score in vec_map.items():
        if score >= semantic_floor and key in documents_by_key:
            candidate_keys.add(key)

    # Also allow 1-hop linked neighbors inside the allowed scope set to enter
    # when they have a positive link boost (ranked below strong direct hits).
    if link_map:
        for key, doc in documents_by_key.items():
            if doc.observation_id in link_map and link_map[doc.observation_id] > 0.0:
                candidate_keys.add(key)

    scored: list[ScoredCandidate] = []
    for key in candidate_keys:
        doc = documents_by_key[key]
        bm25 = max(0.0, float(bm25_scores.get(key, 0.0)))
        raw_vec = float(vec_map.get(key, 0.0))
        vec = raw_vec if raw_vec >= semantic_floor else 0.0
        link = max(0.0, min(entity_boost_weight, float(link_map.get(doc.observation_id, 0.0))))

        has_bm25 = bm25 > 0.0
        has_vec = vec > 0.0
        if not has_bm25 and not has_vec and link <= 0.0:
            continue

        if has_bm25 and has_vec:
            base = (bm25 + vec) / 1.6
        elif has_bm25:
            base = bm25
        elif has_vec:
            base = vec
        else:
            base = 0.0

        combined = min(1.0, base + link * 0.35)

        age_days = compute_age_days(doc.valid_at or doc.created_at, now=now)
        decay_k = effective_decay_k(doc.memory_type, doc.kind, doc.decay_k)
        retention = compute_retention(
            age_days=age_days,
            decay_k=decay_k,
            confirmation_count=doc.confirmation_count,
            pinned=doc.pinned,
            expired=bool(doc.expired_at),
        )
        confidence = max(0.05, min(1.0, float(doc.confidence)))
        final_score = combined * retention * confidence

        scored.append(
            ScoredCandidate(
                key=key,
                document=doc,
                bm25_score=bm25,
                vector_score=vec,
                link_boost=link,
                combined_score=combined,
                retention=retention,
                final_score=final_score,
            )
        )

    scored.sort(
        key=lambda item: (
            -item.final_score,
            -item.combined_score,
            0 if item.document.pinned else 1,
            item.document.observation_id,
        )
    )

    if limit <= 0:
        return []
    if not layer_quotas or len(scored) <= limit:
        return scored[:limit]

    # Reserve per-layer top-K slots first, then fill remaining slots by final_score.
    selected: list[ScoredCandidate] = []
    selected_keys: set[str] = set()
    by_scope: dict[MemoryScope, list[ScoredCandidate]] = {}
    for item in scored:
        by_scope.setdefault(item.document.scope, []).append(item)

    for scope, quota in layer_quotas.items():
        if quota <= 0:
            continue
        for item in by_scope.get(scope, [])[:quota]:
            if len(selected) >= limit:
                break
            if item.key not in selected_keys:
                selected.append(item)
                selected_keys.add(item.key)

    for item in scored:
        if len(selected) >= limit:
            break
        if item.key not in selected_keys:
            selected.append(item)
            selected_keys.add(item.key)

    selected.sort(
        key=lambda item: (
            -item.final_score,
            -item.combined_score,
            0 if item.document.pinned else 1,
            item.document.observation_id,
        )
    )
    return selected[:limit]


def priority_score_for_index(
    document: ObservationSearchDocument,
    *,
    now: datetime | None = None,
) -> float:
    """Compute salience priority score (retention × confidence) for index ordering."""
    age_days = compute_age_days(document.valid_at or document.created_at, now=now)
    decay_k = effective_decay_k(document.memory_type, document.kind, document.decay_k)
    retention = compute_retention(
        age_days=age_days,
        decay_k=decay_k,
        confirmation_count=document.confirmation_count,
        pinned=document.pinned,
        expired=bool(document.expired_at),
    )
    confidence = max(0.05, min(1.0, float(document.confidence)))
    return retention * confidence
