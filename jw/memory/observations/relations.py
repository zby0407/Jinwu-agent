"""Frontmatter-native links between observation memory files."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

from ..index_db import MemoryIndexDB
from ..types import MemoryScope, ObservationRelation, sanitize_bot_id
from .store import (
    ObservationFrontmatter,
    RelatedObservationEntry,
    memory_file_lock,
    observation_document_by_id,
    related_observation_entries,
    write_observation_document,
)


def _relation_value(value: ObservationRelation | str) -> str:
    try:
        return ObservationRelation(value).value
    except ValueError as exc:
        allowed = ", ".join(relation.value for relation in ObservationRelation)
        raise ValueError(f"relation must be one of: {allowed}") from exc


def _can_write_reverse_relation(relation: str) -> bool:
    return relation != ObservationRelation.SUPERSEDES.value


def _scope_id_for_metadata(metadata: ObservationFrontmatter) -> str:
    if metadata.scope == MemoryScope.PROJECT:
        return metadata.project_id or ""
    if metadata.scope == MemoryScope.BOT:
        return sanitize_bot_id(metadata.bot_id)
    return ""


def _upsert_related_observation(
    metadata: ObservationFrontmatter,
    *,
    target_observation_id: str,
    relation: str,
    reason: str,
    linked_at: str,
) -> bool:
    entries = related_observation_entries(metadata)
    new_entry = RelatedObservationEntry(
        id=target_observation_id,
        relation=ObservationRelation(relation),
        reason=reason,
        linked_at=linked_at,
    )
    for index, entry in enumerate(entries):
        if entry.id != target_observation_id:
            continue
        if (
            entry.id == new_entry.id
            and entry.relation == new_entry.relation
            and entry.reason == new_entry.reason
        ):
            return False
        entries[index] = new_entry
        metadata.related_observations = entries
        return True

    entries.append(new_entry)
    metadata.related_observations = entries
    return True


def link_observation_files(
    *,
    memory_dir: str | Path,
    project_id: str | None = None,
    source_observation_id: str,
    target_observation_id: str,
    reason: str,
    relation: ObservationRelation = ObservationRelation.COMPLEMENTS,
    bidirectional: bool = True,
    bot_id: str | None = None,
    actor: str = "linker",
) -> dict[str, object]:
    """Link two observations by amending their frontmatter metadata.

    When ``relation == ObservationRelation.SUPERSEDES``, linking remains
    directional (no reverse ``related_observations`` entry on the target) AND
    soft-invalidates the superseded target (``status="invalidated"``,
    ``invalid_at``, ``expired_at``, ``superseded_by=source_id``) while logging
    a ``SUPERSEDE`` event in ``memory_history``.
    """
    source_id = source_observation_id.strip()
    target_id = target_observation_id.strip()
    reason_text = reason.strip()
    relation_text = _relation_value(relation)
    if not source_id:
        raise ValueError("source_observation_id must not be empty")
    if not target_id:
        raise ValueError("target_observation_id must not be empty")
    if source_id == target_id:
        raise ValueError("source_observation_id and target_observation_id must differ")
    if not reason_text:
        raise ValueError("reason must not be empty")

    root = Path(memory_dir).expanduser()
    db = MemoryIndexDB(root)

    with memory_file_lock(root):
        source_document = observation_document_by_id(
            memory_dir=root,
            project_id=project_id,
            bot_id=bot_id,
            observation_id=source_id,
            include_invalidated=False,
        )
        # Allow idempotent superseding check even if target was already superseded by source.
        target_document = observation_document_by_id(
            memory_dir=root,
            project_id=project_id,
            bot_id=bot_id,
            observation_id=target_id,
            include_invalidated=(relation_text == ObservationRelation.SUPERSEDES.value),
        )
        missing = [
            observation_id
            for observation_id, document in (
                (source_id, source_document),
                (target_id, target_document),
            )
            if document is None
        ]
        if missing:
            return {
                "linked": False,
                "source_observation_id": source_id,
                "target_observation_id": target_id,
                "relation": relation_text,
                "updated_observation_ids": [],
                "missing_observation_ids": missing,
            }

        linked_at = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
        updates: list[tuple[str, Path, ObservationFrontmatter, str]] = []
        assert source_document is not None
        assert target_document is not None
        source_path, source_metadata, source_body = source_document
        target_path, target_metadata, target_body = target_document

        if _upsert_related_observation(
            source_metadata,
            target_observation_id=target_id,
            relation=relation_text,
            reason=reason_text,
            linked_at=linked_at,
        ):
            updates.append((source_id, source_path, source_metadata, source_body))

        target_invalidated = False
        if relation_text == ObservationRelation.SUPERSEDES.value:
            already_superseded = (
                target_metadata.status == "invalidated"
                and target_metadata.superseded_by == source_id
                and target_metadata.invalid_at is not None
            )
            if not already_superseded:
                target_metadata.status = "invalidated"
                target_metadata.invalid_at = target_metadata.invalid_at or linked_at
                target_metadata.expired_at = target_metadata.expired_at or linked_at
                target_metadata.superseded_by = source_id
                target_metadata.updated_at = linked_at
                updates.append((target_id, target_path, target_metadata, target_body))
                target_invalidated = True
        elif bidirectional and _can_write_reverse_relation(relation_text):
            if _upsert_related_observation(
                target_metadata,
                target_observation_id=source_id,
                relation=relation_text,
                reason=reason_text,
                linked_at=linked_at,
            ):
                updates.append((target_id, target_path, target_metadata, target_body))

        for _observation_id, path, metadata, body in updates:
            write_observation_document(path, metadata=metadata, body=body)
            db.upsert_file(path)

        if target_invalidated:
            db.record_history(
                memory_id=target_id,
                scope=target_metadata.scope,
                scope_id=_scope_id_for_metadata(target_metadata),
                event="SUPERSEDE",
                old_content=target_metadata.summary,
                new_content=source_metadata.summary,
                reason=reason_text,
                actor=actor,
                created_at=linked_at,
            )

        result: dict[str, object] = {
            "linked": bool(updates),
            "source_observation_id": source_id,
            "target_observation_id": target_id,
            "relation": relation_text,
            "updated_observation_ids": [
                observation_id for observation_id, *_ in updates
            ],
            "missing_observation_ids": [],
        }
        if target_invalidated:
            result["invalidated_observation_ids"] = [target_id]
        return result
