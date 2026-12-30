"""Search helpers for 3-layer observation memory (CJK + FTS5 + hybrid scoring)."""

from __future__ import annotations

import math
import re
from collections import Counter
from collections.abc import Mapping, Sequence
from datetime import datetime

from .scoring import (
    ScoredCandidate,
    compute_link_boosts,
    fuse_and_rerank,
    normalize_bm25,
    tokenize_fts_list,
)
from .types import (
    MemoryScope,
    ObservationSearchDocument,
    ObservationSearchHit,
    ObservationSearchMode,
)

ID_MATCH_WEIGHT = 5.0
SUMMARY_MATCH_WEIGHT = 3.0
BODY_MATCH_WEIGHT = 1.0
METADATA_MATCH_WEIGHT = 0.5
IDF_SMOOTHING = 0.5
IDF_OFFSET = 1.0
DEFAULT_MATCH_LINES = 3
DEFAULT_MATCH_CHARS = 240


def _compile_query_pattern(query: str) -> re.Pattern[str]:
    """Compile a case-insensitive regex, falling back to literal matching."""
    try:
        return re.compile(query, flags=re.IGNORECASE)
    except re.error:
        return re.compile(re.escape(query), flags=re.IGNORECASE)


def _tokens(text: str) -> list[str]:
    """Return CJK-bigram + ASCII/short-token search tokens (preserving M+, AR, X1)."""
    return tokenize_fts_list(text)


def _document_tokens(document: ObservationSearchDocument) -> set[str]:
    """Return unique tokens used for smoothed IDF calculation."""
    return set(
        _tokens(
            " ".join(
                [
                    document.observation_id,
                    document.summary,
                    str(document.memory_type),
                    str(document.scope),
                    str(document.kind),
                    document.body,
                ]
            )
        )
    )


def _token_idf(documents: Sequence[ObservationSearchDocument]) -> dict[str, float]:
    """Compute smoothed IDF over the current observation corpus."""
    document_frequency: Counter[str] = Counter()
    for document in documents:
        document_frequency.update(_document_tokens(document))
    document_count = len(documents)
    return {
        token: math.log((document_count + 1) / (count + IDF_SMOOTHING)) + IDF_OFFSET
        for token, count in document_frequency.items()
    }


def _lexical_weighted_score(
    *,
    query_tokens: set[str],
    document: ObservationSearchDocument,
    idf: dict[str, float],
) -> float:
    """Compute field-weighted smoothed-IDF lexical relevance score."""
    id_tokens = set(_tokens(document.observation_id))
    summary_tokens = set(_tokens(document.summary))
    body_tokens = set(_tokens(document.body))
    metadata_tokens = set(
        _tokens(f"{document.memory_type} {document.scope} {document.kind}")
    )

    score = 0.0
    for token in query_tokens:
        token_weight = idf.get(token, 0.0)
        if token_weight <= 0.0:
            continue
        if token in id_tokens:
            score += ID_MATCH_WEIGHT * token_weight
        if token in summary_tokens:
            score += SUMMARY_MATCH_WEIGHT * token_weight
        if token in body_tokens:
            score += BODY_MATCH_WEIGHT * token_weight
        elif token in metadata_tokens:
            score += METADATA_MATCH_WEIGHT * token_weight
    return score


def _match_snippet(
    text: str,
    match: re.Match[str],
    *,
    max_chars: int,
) -> str:
    """Return compact context around a regex match."""
    context = max_chars // 3
    start = max(0, match.start() - context)
    end = min(len(text), match.end() + (max_chars - context))
    return " ".join(text[start:end].split())[:max_chars]


def _regex_matching_lines(
    *,
    body: str,
    summary: str,
    pattern: re.Pattern[str],
    max_lines: int = DEFAULT_MATCH_LINES,
    max_chars: int = DEFAULT_MATCH_CHARS,
) -> list[str]:
    """Return compact grep-like matching lines."""
    matches: list[str] = []
    if pattern.search(summary):
        matches.append(summary[:max_chars])
    candidates = [line.strip() for line in body.splitlines() if line.strip()]
    for line in candidates:
        if pattern.search(line):
            matches.append(line[:max_chars])
            if len(matches) >= max_lines:
                return matches
    body_match = pattern.search(body)
    if body_match and len(matches) < max_lines:
        matches.append(_match_snippet(body, body_match, max_chars=max_chars))
    if matches:
        return matches
    if summary:
        return [summary[:max_chars]]
    return [(candidates[0] if candidates else "")[:max_chars]]


def _ranked_matching_lines(
    *,
    body: str,
    query_tokens: set[str],
    max_lines: int = DEFAULT_MATCH_LINES,
    max_chars: int = DEFAULT_MATCH_CHARS,
) -> list[str]:
    """Return compact lines that explain a ranked match (CJK + ASCII aware)."""
    matches: list[str] = []

    scored_lines: list[tuple[int, int, str]] = []
    heading_lines: list[tuple[int, int, str]] = []
    for index, line in enumerate(raw_line.strip() for raw_line in body.splitlines()):
        if not line:
            continue
        overlap = len(query_tokens & set(_tokens(line)))
        if not overlap:
            continue
        entry = (-overlap, index, line[:max_chars])
        if line.startswith("#"):
            heading_lines.append(entry)
        else:
            scored_lines.append(entry)

    for _, _, line in sorted(scored_lines) + sorted(heading_lines):
        if line not in matches:
            matches.append(line)
        if len(matches) >= max_lines:
            return matches

    return matches[:max_lines]


def _observation_haystack(document: ObservationSearchDocument) -> str:
    """Return searchable text for regex search."""
    return "\n".join(
        [
            document.observation_id,
            document.summary,
            str(document.memory_type),
            str(document.scope),
            str(document.kind),
            document.body,
        ]
    )


def _doc_key(document: ObservationSearchDocument) -> str:
    scope_id = (
        document.project_id
        if document.scope == MemoryScope.PROJECT
        else (document.bot_id or "")
        if document.scope == MemoryScope.BOT
        else ""
    )
    return f"{document.scope.value}:{scope_id or ''}:{document.observation_id}"


def candidate_to_hit(
    candidate: ScoredCandidate,
    *,
    query_tokens: set[str],
) -> ObservationSearchHit:
    """Convert a scored candidate into an ``ObservationSearchHit`` dict."""
    document = candidate.document
    matches = _ranked_matching_lines(body=document.body, query_tokens=query_tokens)
    if not matches and document.summary:
        matches = [document.summary[:DEFAULT_MATCH_CHARS]]
    hit: ObservationSearchHit = {
        "observation_id": document.observation_id,
        "path": document.path,
        "memory_type": document.memory_type,
        "scope": document.scope,
        "summary": document.summary,
        "matches": matches,
        "score": round(candidate.final_score, 4),
    }
    if document.related_observations:
        hit["related_observations"] = list(document.related_observations)
    if document.project_id:
        hit["project_id"] = document.project_id
    if document.bot_id:
        hit["bot_id"] = document.bot_id
    if document.kind:
        hit["kind"] = document.kind
    hit["confidence"] = document.confidence
    hit["confirmation_count"] = document.confirmation_count
    if document.pinned:
        hit["pinned"] = True
    if document.created_at:
        hit["created_at"] = document.created_at
    hit["retention"] = round(candidate.retention, 4)
    if candidate.bm25_score > 0:
        hit["bm25_score"] = round(candidate.bm25_score, 4)
    if candidate.vector_score > 0:
        hit["vector_score"] = round(candidate.vector_score, 4)
    if candidate.link_boost > 0:
        hit["link_boost"] = round(candidate.link_boost, 4)
    return hit


def _regex_search_documents(
    *,
    documents: Sequence[ObservationSearchDocument],
    query: str,
    limit: int,
) -> list[ObservationSearchHit]:
    """Search observations with grep-like regex semantics."""
    pattern = _compile_query_pattern(query)
    hits: list[ObservationSearchHit] = []
    for document in documents:
        if pattern.search(_observation_haystack(document)) is None:
            continue
        hit: ObservationSearchHit = {
            "observation_id": document.observation_id,
            "path": document.path,
            "memory_type": document.memory_type,
            "scope": document.scope,
            "summary": document.summary,
            "matches": _regex_matching_lines(
                body=document.body,
                summary=document.summary,
                pattern=pattern,
            ),
        }
        if document.related_observations:
            hit["related_observations"] = list(document.related_observations)
        if document.project_id:
            hit["project_id"] = document.project_id
        if document.bot_id:
            hit["bot_id"] = document.bot_id
        if document.kind:
            hit["kind"] = document.kind
        hits.append(hit)
        if len(hits) >= limit:
            break
    return hits


def _ranked_search_documents(
    *,
    documents: Sequence[ObservationSearchDocument],
    query: str,
    limit: int,
    fts_raw_ranks: Mapping[str, float] | None = None,
    vector_scores: Mapping[str, float] | None = None,
    layer_quotas: Mapping[MemoryScope, int] | None = None,
    now: datetime | None = None,
) -> list[ObservationSearchHit]:
    """Search observations using CJK-safe BM25 + optional dense vector UNION + retention."""
    if not documents:
        return []
    query_tokens = set(_tokens(query.replace("|", " ")))
    if not query_tokens and not vector_scores:
        return _regex_search_documents(documents=documents, query=query, limit=limit)

    docs_by_key = {_doc_key(doc): doc for doc in documents}
    docs_by_id = {doc.observation_id: doc for doc in documents}
    idf = _token_idf(documents) if query_tokens else {}
    term_count = max(1, len(query_tokens))

    bm25_scores: dict[str, float] = {}
    for key, doc in docs_by_key.items():
        raw_fts = fts_raw_ranks.get(key) if fts_raw_ranks is not None else None
        lex_score = (
            _lexical_weighted_score(query_tokens=query_tokens, document=doc, idf=idf)
            if query_tokens
            else 0.0
        )
        if raw_fts is not None:
            raw_mag = -raw_fts if raw_fts < 0 else float(raw_fts)
            effective_raw = max(raw_mag, lex_score)
            bm25_scores[key] = normalize_bm25(effective_raw, term_count)
        elif fts_raw_ranks is None and lex_score > 0.0:
            # In-memory fallback when called directly without SQLite FTS5 ranks.
            bm25_scores[key] = normalize_bm25(lex_score, term_count)

    # Seed 1-hop link expansion strictly from hits inside the allowed document set.
    seed_ids: list[str] = []
    for key, score in bm25_scores.items():
        if score > 0.0 and key in docs_by_key:
            seed_ids.append(docs_by_key[key].observation_id)
    if vector_scores:
        for key, score in vector_scores.items():
            if score >= 0.15 and key in docs_by_key:
                obs_id = docs_by_key[key].observation_id
                if obs_id not in seed_ids:
                    seed_ids.append(obs_id)

    link_boosts = compute_link_boosts(docs_by_id, seed_ids)

    candidates = fuse_and_rerank(
        documents_by_key=docs_by_key,
        bm25_scores=bm25_scores,
        vector_scores=vector_scores,
        link_boosts_by_id=link_boosts,
        now=now,
        limit=limit,
        layer_quotas=layer_quotas,
    )
    return [
        candidate_to_hit(candidate, query_tokens=query_tokens)
        for candidate in candidates
    ]


def search_documents(
    *,
    documents: Sequence[ObservationSearchDocument],
    query: str,
    limit: int,
    mode: ObservationSearchMode,
    fts_raw_ranks: Mapping[str, float] | None = None,
    vector_scores: Mapping[str, float] | None = None,
    layer_quotas: Mapping[MemoryScope, int] | None = None,
    now: datetime | None = None,
) -> list[ObservationSearchHit]:
    """Search parsed observation documents."""
    if mode == ObservationSearchMode.REGEX:
        return _regex_search_documents(documents=documents, query=query, limit=limit)
    return _ranked_search_documents(
        documents=documents,
        query=query,
        limit=limit,
        fts_raw_ranks=fts_raw_ranks,
        vector_scores=vector_scores,
        layer_quotas=layer_quotas,
        now=now,
    )
