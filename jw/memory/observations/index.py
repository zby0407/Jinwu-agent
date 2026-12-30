"""Prompt-facing observation memory indexes ordered by salience and layer priority."""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import datetime
from pathlib import Path

from ..scoring import parse_timestamp, priority_score_for_index
from ..types import MemoryKind, MemoryScope, MemoryType, ObservationSearchDocument
from .store import list_observation_documents

DEFAULT_MAX_INLINE_OBSERVATION_INDEX_CHARS = 12_000

DEFAULT_SCOPE_PRIORITY: tuple[MemoryScope, ...] = (
    MemoryScope.PROJECT,
    MemoryScope.BOT,
    MemoryScope.GLOBAL,
)

BOT_SCOPE_PRIORITY: tuple[MemoryScope, ...] = (
    MemoryScope.BOT,
    MemoryScope.PROJECT,
    MemoryScope.GLOBAL,
)


def _priority_sort_key(
    document: ObservationSearchDocument,
    *,
    scope_rank: dict[MemoryScope, int],
    now: datetime | None = None,
) -> tuple[int, int, int, float, float, str]:
    """Sort key: pinned > scope priority > hindsight_rule > retention*confidence > recency > id."""
    pinned_rank = 0 if document.pinned else 1
    s_rank = scope_rank.get(document.scope, len(scope_rank))
    kind_rank = 0 if document.kind == MemoryKind.HINDSIGHT_RULE else 1
    salience = priority_score_for_index(document, now=now)
    created_dt = parse_timestamp(document.valid_at or document.created_at)
    created_ts = created_dt.timestamp() if created_dt is not None else 0.0
    return (
        pinned_rank,
        s_rank,
        kind_rank,
        -salience,
        -created_ts,
        document.observation_id,
    )


def build_observation_index_context(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    bot_id: str | None = None,
    scopes: Sequence[MemoryScope] | None = None,
    scope_priority: Sequence[MemoryScope] = DEFAULT_SCOPE_PRIORITY,
    group_by_layer: bool = False,
    max_inline_chars: int = DEFAULT_MAX_INLINE_OBSERVATION_INDEX_CHARS,
    now: datetime | None = None,
) -> str:
    """Build a compact priority-ranked observation-memory index for prompts."""
    return _format_observation_index_context(
        _observation_documents(
            memory_dir=memory_dir,
            project_id=project_id,
            bot_id=bot_id,
            scopes=scopes,
            scope_priority=scope_priority,
            now=now,
        ),
        include_counts=True,
        include_paths=True,
        include_search_hints=True,
        empty_context=True,
        include_bot_hint=bool(bot_id),
        group_by_layer=group_by_layer,
        scope_priority=scope_priority,
        intro="Indexed observations (priority-ranked):",
        max_inline_chars=max_inline_chars,
    )


def build_observation_linker_index_context(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    bot_id: str | None = None,
    exclude_ids: Iterable[str] = (),
    scopes: Sequence[MemoryScope] | None = None,
    scope_priority: Sequence[MemoryScope] = DEFAULT_SCOPE_PRIORITY,
    max_inline_chars: int = DEFAULT_MAX_INLINE_OBSERVATION_INDEX_CHARS,
    now: datetime | None = None,
) -> str:
    """Build the existing-observation index included in linker launches."""
    return _format_observation_index_context(
        _observation_documents(
            memory_dir=memory_dir,
            project_id=project_id,
            bot_id=bot_id,
            exclude_ids=exclude_ids,
            scopes=scopes,
            scope_priority=scope_priority,
            now=now,
        ),
        include_counts=False,
        include_paths=False,
        include_search_hints=False,
        empty_context=False,
        include_bot_hint=bool(bot_id),
        group_by_layer=False,
        scope_priority=scope_priority,
        intro=(
            "Stored observation snapshot excluding the current batch "
            "(id [type/scope]: summary). Read before linking when needed."
        ),
        max_inline_chars=max_inline_chars,
    )


def _observation_documents(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    bot_id: str | None = None,
    exclude_ids: Iterable[str] = (),
    scopes: Sequence[MemoryScope] | None = None,
    scope_priority: Sequence[MemoryScope] = DEFAULT_SCOPE_PRIORITY,
    now: datetime | None = None,
) -> list[ObservationSearchDocument]:
    excluded = set(exclude_ids)
    scope_rank = {scope: idx for idx, scope in enumerate(scope_priority)}
    docs = [
        document
        for document in list_observation_documents(
            memory_dir=memory_dir,
            project_id=project_id,
            bot_id=bot_id,
            scopes=scopes,
        )
        if document.observation_id not in excluded
    ]
    return sorted(
        docs,
        key=lambda document: _priority_sort_key(
            document,
            scope_rank=scope_rank,
            now=now,
        ),
    )


def _layer_label(scope: MemoryScope) -> str:
    if scope == MemoryScope.BOT:
        return "### Bot Memory"
    if scope == MemoryScope.PROJECT:
        return "### Project Memory"
    return "### Global Memory"


def _render_lines(
    documents: Sequence[ObservationSearchDocument],
    *,
    include_paths: bool,
    group_by_layer: bool,
    scope_priority: Sequence[MemoryScope],
) -> list[str]:
    if not group_by_layer:
        return [
            _observation_index_line(document, include_paths=include_paths)
            for document in documents
        ]
    grouped: dict[MemoryScope, list[ObservationSearchDocument]] = {}
    for doc in documents:
        grouped.setdefault(doc.scope, []).append(doc)
    lines: list[str] = []
    for scope in scope_priority:
        items = grouped.get(scope)
        if not items:
            continue
        lines.append(_layer_label(scope))
        for doc in items:
            lines.append(_observation_index_line(doc, include_paths=include_paths))
    return lines


def _format_observation_index_context(
    documents: Sequence[ObservationSearchDocument],
    *,
    include_counts: bool = True,
    include_paths: bool = True,
    include_search_hints: bool = True,
    empty_context: bool = True,
    include_bot_hint: bool = False,
    group_by_layer: bool = False,
    scope_priority: Sequence[MemoryScope] = DEFAULT_SCOPE_PRIORITY,
    intro: str = "Indexed observations:",
    max_inline_chars: int = DEFAULT_MAX_INLINE_OBSERVATION_INDEX_CHARS,
) -> str:
    """Format parsed observation documents as a prompt index."""
    if not documents and not empty_context:
        return ""

    has_bot_docs = include_bot_hint or any(
        doc.scope == MemoryScope.BOT for doc in documents
    )
    header = ["<observation_memory>"]
    if include_counts:
        header.append(
            _observation_index_count_line(documents, include_bot=has_bot_docs)
        )

    footer = (
        [_observation_search_hints(include_bot=has_bot_docs)]
        if include_search_hints
        else []
    )
    if not documents:
        return "\n".join([*header, *footer, "</observation_memory>"])

    lines = _render_lines(
        documents,
        include_paths=include_paths,
        group_by_layer=group_by_layer,
        scope_priority=scope_priority,
    )
    full = "\n".join(
        [
            *header,
            intro,
            *lines,
            *footer,
            "</observation_memory>",
        ]
    )
    if len(full) <= max_inline_chars:
        return full

    return _truncated_observation_index_context(
        header=header,
        intro=intro,
        lines=lines,
        footer=footer,
        max_inline_chars=max_inline_chars,
    )


def _truncated_observation_index_context(
    *,
    header: Sequence[str],
    intro: str,
    lines: Sequence[str],
    footer: Sequence[str],
    max_inline_chars: int,
) -> str:
    prefix = [
        *header,
        "Observation index truncated to entries that fit.",
        intro,
    ]
    suffix = [*footer, "</observation_memory>"]
    selected: list[str] = []
    for line in lines:
        candidate = "\n".join([*prefix, *selected, line, *suffix])
        if len(candidate) <= max_inline_chars:
            selected.append(line)
    # Remove any trailing orphan section heading if its entries didn't fit.
    while selected and selected[-1].startswith("### "):
        selected.pop()
    if selected:
        return "\n".join([*prefix, *selected, *suffix])

    return "\n".join(
        [
            *header,
            "Observation summaries are too large to inline; search on demand.",
            *footer,
            "</observation_memory>",
        ]
    )


def _observation_index_line(
    document: ObservationSearchDocument,
    *,
    include_paths: bool,
) -> str:
    tags = [document.memory_type.value, document.scope.value]
    if document.kind != MemoryKind.OBSERVATION:
        tags.append(document.kind.value)
    if document.pinned:
        tags.append("pinned")
    typed_scope = f"[{'/'.join(tags)}]"
    if include_paths:
        return (
            f"- {document.observation_id} {typed_scope} "
            f"{document.path}: {document.summary}"
        )
    return f"- {document.observation_id} {typed_scope}: {document.summary}"


def _observation_index_count_line(
    documents: Sequence[ObservationSearchDocument],
    *,
    include_bot: bool = False,
) -> str:
    """Return compact observation counts by scope and memory type."""
    scope_counts = dict.fromkeys(MemoryScope, 0)
    type_counts = dict.fromkeys(MemoryType, 0)
    for document in documents:
        scope_counts[document.scope] += 1
        type_counts[document.memory_type] += 1
    scope_part = (
        f"scope global={scope_counts[MemoryScope.GLOBAL]}, "
        f"project={scope_counts[MemoryScope.PROJECT]}"
    )
    if include_bot or scope_counts[MemoryScope.BOT] > 0:
        scope_part += f", bot={scope_counts[MemoryScope.BOT]}"
    return (
        f"Counts: total={len(documents)}; "
        f"{scope_part}; "
        f"type semantic={type_counts[MemoryType.SEMANTIC]}, "
        f"procedural={type_counts[MemoryType.PROCEDURAL]}, "
        f"episodic={type_counts[MemoryType.EPISODIC]}."
    )


def _observation_search_hints(*, include_bot: bool = False) -> str:
    """Return stable search hints for observation memory."""
    scope_hint = (
        "- Filter by scope when appropriate: `scope: bot`, `scope: project`, or `scope: global`."
        if include_bot
        else "- Filter by scope when appropriate: `scope: project` or `scope: global`."
    )
    return "\n".join(
        [
            "Search hints:",
            "- Each line gives id, type/scope, path, and summary.",
            (
                "- Use `search_observations` for ranked keyword search "
                "and `read_memory` for known observation IDs."
            ),
            "- Use `mode=regex` only when exact grep-like matching is required.",
            "- Search by id when you already know it from the index.",
            (
                "- Filter by type when appropriate: "
                "`memory_type: procedural`, `memory_type: semantic`, or "
                "`memory_type: episodic`."
            ),
            scope_hint,
            (
                "- Search with a few distinctive words or phrases from "
                "the current work that describe the issue, constraint, "
                "procedure, or prior result to find."
            ),
        ]
    )
