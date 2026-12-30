"""Partitioned memory consolidation ("dreaming"), hindsight pruning, and cross-layer promotion.

All consolidation operations run strictly partitioned by ``(scope, scope_id)``
so unrelated projects or bots are never mixed inside one consolidation prompt
or conflict resolution step. Every API is pure synchronous Python (fixing
DeepMem's sync/async mismatch bug) and records full audit history.
"""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from .index_db import EmbedderFn, MemoryIndexDB, partition_key_for
from .observations.relations import link_observation_files
from .observations.store import (
    _parse_body_sections,
    invalidate_observation_file,
    list_observation_documents,
    record_observation_file,
    update_observation_file,
)
from .scoring import (
    compute_age_days,
    cosine_similarity,
    parse_timestamp,
    tokenize_fts_list,
    unpack_embedding,
)
from .types import (
    MemoryKind,
    MemoryScope,
    MemorySourceType,
    MemoryType,
    ObservationRelation,
    ObservationSearchDocument,
    sanitize_bot_id,
)


@dataclass(frozen=True)
class ConsolidationConfig:
    """Thresholds governing dual-gate consolidation, pruning, and promotion."""

    min_new_memories: int = 10
    min_elapsed_hours: float = 4.0
    max_memories_per_partition: int = 50
    induction_min_memories: int = 4
    hindsight_min_injections: int = 30
    hindsight_min_hit_rate: float = 0.05
    hindsight_stale_days: float = 30.0
    promotion_min_sources: int = 2
    deduction_decay_k: float = 0.001
    hindsight_decay_k: float = 0.0005
    induction_decay_k: float = 0.001


@dataclass(frozen=True)
class ConsolidationPartition:
    """Strict isolation key for one consolidation unit: ``(scope, scope_id)``."""

    scope: MemoryScope
    scope_id: str = ""

    def __post_init__(self) -> None:
        if self.scope == MemoryScope.BOT:
            object.__setattr__(self, "scope_id", sanitize_bot_id(self.scope_id))
        elif self.scope == MemoryScope.GLOBAL:
            object.__setattr__(self, "scope_id", "")

    @property
    def partition_key(self) -> str:
        return partition_key_for(self.scope, self.scope_id)

    @property
    def project_id(self) -> str:
        return self.scope_id if self.scope == MemoryScope.PROJECT else ""

    @property
    def bot_id(self) -> str | None:
        return self.scope_id if self.scope == MemoryScope.BOT else None


def _utc_now(now: datetime | None = None) -> datetime:
    if now is None:
        return datetime.now(UTC)
    return now.astimezone(UTC) if now.tzinfo is not None else now.replace(tzinfo=UTC)


def _utc_iso(now: datetime | None = None) -> str:
    return _utc_now(now).strftime("%Y-%m-%dT%H:%M:%SZ")


def _map_induction_memory_type(raw_type: str | None) -> MemoryType:
    lowered = (raw_type or "").strip().casefold()
    if lowered in {"procedural", "habit", "preference", "workflow", "rule"}:
        return MemoryType.PROCEDURAL
    if lowered in {"episodic", "event"}:
        return MemoryType.EPISODIC
    return MemoryType.SEMANTIC


def _extract_observation_text(document: ObservationSearchDocument) -> str:
    sections = _parse_body_sections(document.body)
    return sections.get("Observation", document.summary).strip()


def _extract_why_text(document: ObservationSearchDocument) -> str:
    sections = _parse_body_sections(document.body)
    return sections.get("Why It Matters", f"Confirmed across multiple contexts: {document.summary}").strip()


def _text_similarity(
    a_text: str,
    b_text: str,
    *,
    a_emb: Sequence[float] | None = None,
    b_emb: Sequence[float] | None = None,
) -> float:
    if a_emb and b_emb and len(a_emb) == len(b_emb):
        return cosine_similarity(a_emb, b_emb)
    a_tokens = set(tokenize_fts_list(a_text))
    b_tokens = set(tokenize_fts_list(b_text))
    if not a_tokens or not b_tokens:
        return 0.0
    return len(a_tokens & b_tokens) / len(a_tokens | b_tokens)


class MemoryConsolidator:
    """Partitioned consolidation engine (Deduction, Induction, Hindsight Pruning, Promotion)."""

    def __init__(
        self,
        memory_dir: str | Path,
        *,
        config: ConsolidationConfig | None = None,
    ) -> None:
        self.memory_dir = Path(memory_dir).expanduser()
        self.config = config or ConsolidationConfig()
        self.db = MemoryIndexDB(self.memory_dir)

    def _partition_documents(
        self,
        partition: ConsolidationPartition,
        *,
        limit: int | None = None,
    ) -> list[ObservationSearchDocument]:
        docs = list_observation_documents(
            memory_dir=self.memory_dir,
            project_id=partition.project_id or None,
            bot_id=partition.bot_id,
            scope=partition.scope,
            include_invalidated=False,
        )
        # Most recent first, deterministic tiebreak by ID.
        docs.sort(
            key=lambda d: (
                -(parse_timestamp(d.updated_at or d.created_at) or datetime.min.replace(tzinfo=UTC)).timestamp(),
                d.observation_id,
            )
        )
        if limit is not None:
            return docs[: max(0, int(limit))]
        return docs

    def should_consolidate(
        self,
        partition: ConsolidationPartition,
        *,
        force: bool = False,
        now: datetime | None = None,
    ) -> bool:
        """Check dual-gate watermark: ``new_memories >= N AND elapsed_hours >= T``."""
        if force:
            return True
        state = self.db.get_consolidation_state(partition.scope, partition.scope_id)
        new_count = int(state["memories_since_last"])
        if new_count < self.config.min_new_memories:
            return False

        reference = _utc_now(now)
        last_ts = parse_timestamp(state["last_consolidated_at"])
        if last_ts is None:
            # Never consolidated before: measure elapsed time from earliest active memory
            # in this partition so a burst within a few minutes waits for the window.
            docs = self._partition_documents(partition)
            timestamps = [
                ts
                for doc in docs
                if (ts := parse_timestamp(doc.created_at)) is not None
            ]
            if not timestamps:
                return False
            last_ts = min(timestamps)

        elapsed_hours = max(0.0, (reference - last_ts).total_seconds() / 3600.0)
        return elapsed_hours >= self.config.min_elapsed_hours

    def prune_hindsight_rules(
        self,
        partition: ConsolidationPartition,
        *,
        now: datetime | None = None,
        actor: str = "consolidator",
    ) -> dict[str, Any]:
        """Deterministically retire low-hit-rate or stale unused hindsight rules.

        Rules:
        1. Low hit rate: ``injected_count >= 30`` AND ``hit_count / injected_count < 0.05``
        2. Stale unused: ``age_days > 30`` AND ``hit_count == 0``
        Pinned hindsight rules are NEVER pruned.
        """
        reference = _utc_now(now)
        docs = [
            doc
            for doc in self._partition_documents(partition)
            if doc.kind == MemoryKind.HINDSIGHT_RULE
        ]
        pruned_ids: list[str] = []
        skipped_pinned: list[str] = []

        for doc in docs:
            if doc.pinned:
                skipped_pinned.append(doc.observation_id)
                continue

            reason: str | None = None
            if doc.injected_count >= self.config.hindsight_min_injections:
                hit_rate = doc.hit_count / max(1, doc.injected_count)
                if hit_rate < self.config.hindsight_min_hit_rate:
                    reason = (
                        f"Low hindsight hit rate: {doc.hit_count}/{doc.injected_count} "
                        f"({hit_rate:.3f} < {self.config.hindsight_min_hit_rate})"
                    )
            if reason is None:
                age_days = compute_age_days(doc.valid_at or doc.created_at, now=reference)
                if age_days > self.config.hindsight_stale_days and doc.hit_count == 0:
                    reason = (
                        f"Stale unused hindsight rule: age={age_days:.1f}d > "
                        f"{self.config.hindsight_stale_days}d with 0 hits"
                    )

            if reason is not None:
                res = invalidate_observation_file(
                    memory_dir=self.memory_dir,
                    project_id=partition.project_id or None,
                    bot_id=partition.bot_id,
                    observation_id=doc.observation_id,
                    reason=reason,
                    actor=actor,
                    event="HINDSIGHT_PRUNE",
                )
                if res.get("invalidated"):
                    pruned_ids.append(doc.observation_id)

        return {
            "partition_key": partition.partition_key,
            "evaluated": len(docs),
            "pruned_ids": pruned_ids,
            "skipped_pinned": skipped_pinned,
        }

    def detect_promotion_candidates(
        self,
        *,
        min_sources: int | None = None,
        similarity_threshold: float = 0.78,
        embedder: EmbedderFn | None = None,
    ) -> list[dict[str, Any]]:
        """Detect patterns confirmed across ``>= 2`` projects or ``>= 2`` bots for global promotion."""
        threshold_sources = min_sources or self.config.promotion_min_sources
        self.db.sync_from_disk(embedder=embedder)

        embeddings_by_key: dict[str, tuple[float, ...]] = {}
        with self.db.connect() as conn:
            rows = conn.execute(
                """
                SELECT key, scope, scope_id, id, summary, body, memory_type,
                       confidence, confirmation_count, embedding
                FROM memories
                WHERE status = 'active' AND invalid_at IS NULL
                ORDER BY scope, scope_id, id
                """
            ).fetchall()

        global_entries: list[tuple[str, tuple[float, ...] | None]] = []
        scoped_by_layer: dict[str, list[dict[str, Any]]] = {
            MemoryScope.PROJECT.value: [],
            MemoryScope.BOT.value: [],
        }

        for row in rows:
            emb = unpack_embedding(row["embedding"]) if row["embedding"] else None
            if emb:
                embeddings_by_key[row["key"]] = emb
            sections = _parse_body_sections(row["body"])
            obs_text = sections.get("Observation", row["summary"]).strip()
            why_text = sections.get("Why It Matters", "").strip()
            if row["scope"] == MemoryScope.GLOBAL.value:
                global_entries.append((f"{row['summary']}\n{obs_text}", emb))
                continue
            if row["scope"] in scoped_by_layer and row["scope_id"]:
                scoped_by_layer[row["scope"]].append(
                    {
                        "key": row["key"],
                        "id": row["id"],
                        "scope": row["scope"],
                        "scope_id": row["scope_id"],
                        "summary": row["summary"],
                        "observation": obs_text,
                        "why_it_matters": why_text,
                        "memory_type": MemoryType(row["memory_type"]),
                        "confidence": float(row["confidence"]),
                        "confirmation_count": int(row["confirmation_count"]),
                        "embedding": emb,
                        "match_text": f"{row['summary']}\n{obs_text}",
                    }
                )

        candidates: list[dict[str, Any]] = []
        for layer_scope, items in scoped_by_layer.items():
            clusters: list[list[dict[str, Any]]] = []
            for item in items:
                placed = False
                for cluster in clusters:
                    rep = cluster[0]
                    sim = _text_similarity(
                        item["match_text"],
                        rep["match_text"],
                        a_emb=item["embedding"],
                        b_emb=rep["embedding"],
                    )
                    if sim >= similarity_threshold:
                        cluster.append(item)
                        placed = True
                        break
                if not placed:
                    clusters.append([item])

            for cluster in clusters:
                distinct_sources = sorted({entry["scope_id"] for entry in cluster})
                if len(distinct_sources) < threshold_sources:
                    continue
                rep = max(
                    cluster,
                    key=lambda e: (e["confirmation_count"], e["confidence"], len(e["observation"])),
                )
                # Skip if already present in global memory.
                already_global = any(
                    _text_similarity(
                        rep["match_text"],
                        g_text,
                        a_emb=rep["embedding"],
                        b_emb=g_emb,
                    )
                    >= similarity_threshold
                    for g_text, g_emb in global_entries
                )
                if already_global:
                    continue

                evidence_ids = sorted({entry["id"] for entry in cluster})
                confidence = min(0.92, 0.5 + 0.08 * len(evidence_ids))
                candidates.append(
                    {
                        "source_layer": layer_scope,
                        "source_partitions": distinct_sources,
                        "source_count": len(distinct_sources),
                        "evidence_ids": evidence_ids,
                        "memory_type": rep["memory_type"].value,
                        "summary": rep["summary"],
                        "observation": rep["observation"],
                        "why_it_matters": (
                            rep["why_it_matters"]
                            or f"Recurring pattern confirmed across {len(distinct_sources)} {layer_scope}s."
                        ),
                        "confidence": round(confidence, 4),
                    }
                )

        return candidates

    def promote_to_global(
        self,
        candidates: Sequence[Mapping[str, Any]] | None = None,
        *,
        auto_detect: bool = True,
        min_sources: int | None = None,
        similarity_threshold: float = 0.78,
        embedder: EmbedderFn | None = None,
        actor: str = "consolidator",
        session_id: str = "consolidation",
    ) -> dict[str, Any]:
        """Promote cross-project/cross-bot confirmed patterns to Global memory with ``PROMOTE`` history."""
        work_items: list[Mapping[str, Any]] = (
            list(candidates)
            if candidates is not None
            else (
                self.detect_promotion_candidates(
                    min_sources=min_sources,
                    similarity_threshold=similarity_threshold,
                    embedder=embedder,
                )
                if auto_detect
                else []
            )
        )
        promoted_ids: list[str] = []
        reinforced_ids: list[str] = []

        for item in work_items:
            evidence_ids = [
                str(eid).strip()
                for eid in (item.get("evidence_ids") or [])
                if str(eid).strip()
            ]
            sources = [str(s) for s in (item.get("source_partitions") or [])]
            evidence_str = (
                f"Promoted from {item.get('source_layer', 'scoped')} partitions "
                f"{', '.join(sources)}; evidence_ids={', '.join(evidence_ids)}"
            )
            mem_type = _map_induction_memory_type(str(item.get("memory_type") or "semantic"))
            confidence = min(
                0.92,
                float(item.get("confidence") or (0.5 + 0.08 * max(2, len(evidence_ids)))),
            )
            res = record_observation_file(
                memory_dir=self.memory_dir,
                project_id="",
                memory_type=mem_type,
                summary=str(item["summary"]).strip(),
                observation=str(item["observation"]).strip(),
                why_it_matters=str(item.get("why_it_matters") or item["summary"]).strip(),
                evidence=evidence_str,
                scope=MemoryScope.GLOBAL,
                source_type=MemorySourceType.CONSOLIDATION,
                source_session_id=session_id,
                source_agent=actor,
                kind=MemoryKind.INDUCTION,
                confidence=confidence,
                decay_k=self.config.induction_decay_k,
                embedder=embedder,
            )
            obs_id = res["observation_id"]
            if res["created"]:
                if len(evidence_ids) > 0:
                    update_observation_file(
                        memory_dir=self.memory_dir,
                        project_id="",
                        observation_id=obs_id,
                        confirmation_count=len(evidence_ids),
                        reason="seed confirmation_count from cross-layer evidence",
                        actor=actor,
                    )
                self.db.record_history(
                    memory_id=obs_id,
                    scope=MemoryScope.GLOBAL,
                    scope_id="",
                    event="PROMOTE",
                    old_content=json.dumps(
                        {"evidence_ids": evidence_ids, "source_partitions": sources},
                        ensure_ascii=False,
                    ),
                    new_content=str(item["summary"]).strip(),
                    reason=f"Cross-layer promotion from {len(sources) or len(evidence_ids)} sources",
                    actor=actor,
                )
                promoted_ids.append(obs_id)
            else:
                reinforced_ids.append(obs_id)

        return {
            "promoted_ids": promoted_ids,
            "reinforced_ids": reinforced_ids,
            "candidate_count": len(work_items),
        }

    def _serialize_partition_for_prompt(
        self,
        partition: ConsolidationPartition,
        *,
        limit: int | None = None,
    ) -> list[dict[str, Any]]:
        docs = self._partition_documents(
            partition,
            limit=limit or self.config.max_memories_per_partition,
        )
        return [
            {
                "id": doc.observation_id,
                "memory_type": doc.memory_type.value,
                "kind": doc.kind.value,
                "summary": doc.summary,
                "observation": _extract_observation_text(doc),
                "created_at": doc.created_at,
                "valid_at": doc.valid_at,
                "confidence": doc.confidence,
                "confirmation_count": doc.confirmation_count,
                "pinned": doc.pinned,
                "injected_count": doc.injected_count,
                "hit_count": doc.hit_count,
            }
            for doc in docs
        ]

    def build_deduction_prompt(
        self,
        partition: ConsolidationPartition,
        *,
        limit: int | None = None,
    ) -> str:
        """Build a JSON-escaped deduction prompt strictly scoped to ``partition``."""
        payload = self._serialize_partition_for_prompt(partition, limit=limit)
        if len(payload) < 2:
            return ""
        return (
            f"You are performing memory deduction for partition "
            f"{json.dumps(partition.partition_key)}.\n"
            "Analyze ONLY the active memories in this partition (JSON below) and return "
            "a single JSON object with keys:\n"
            "- `conflicts`: list of `{keep_id, invalidate_id, reason}` where `keep_id` "
            "explicitly supersedes or contradicts `invalidate_id`.\n"
            "- `stale`: list of `{memory_id, reason}` for memories whose time-bound context "
            "has expired.\n"
            "- `deductions`: list of `{summary, observation, why_it_matters, confidence, "
            "memory_type, evidence_ids}` for non-obvious derived insights supported by "
            "multiple memories.\n"
            "- `hindsight_rules`: list of `{summary, observation, why_it_matters, "
            "evidence_ids}` for concise operational reflection rules to always keep in mind.\n\n"
            "Active partition memories (JSON):\n"
            f"{json.dumps(payload, ensure_ascii=False, indent=2)}\n"
        )

    def build_induction_prompt(
        self,
        partition: ConsolidationPartition,
        *,
        limit: int | None = None,
    ) -> str:
        """Build a JSON-escaped induction prompt strictly scoped to ``partition``."""
        payload = self._serialize_partition_for_prompt(partition, limit=limit)
        if len(payload) < self.config.induction_min_memories:
            return ""
        return (
            f"You are performing cross-memory pattern induction for partition "
            f"{json.dumps(partition.partition_key)}.\n"
            "Identify recurring habits, preferences, conventions, or relationships "
            "supported by AT LEAST 2 distinct memories (`len(evidence_ids) >= 2`).\n"
            "Return a JSON object with key `inductions`: list of "
            "`{summary, observation, why_it_matters, memory_type, evidence_ids}` "
            "where `memory_type` is one of `habit`, `preference`, `relationship`, "
            "`procedural`, or `semantic`.\n\n"
            "Active partition memories (JSON):\n"
            f"{json.dumps(payload, ensure_ascii=False, indent=2)}\n"
        )

    def build_consolidation_prompt(
        self,
        partition: ConsolidationPartition,
        *,
        limit: int | None = None,
    ) -> str:
        """Build a unified single-pass deduction + induction prompt for one partition."""
        payload = self._serialize_partition_for_prompt(partition, limit=limit)
        if len(payload) < 2:
            return ""
        return (
            f"You are running background memory consolidation (dreaming) for partition "
            f"{json.dumps(partition.partition_key)}.\n"
            "Inspect ONLY the memories below and emit strict JSON with keys:\n"
            "- `conflicts`: `[{keep_id, invalidate_id, reason}]`\n"
            "- `stale`: `[{memory_id, reason}]`\n"
            "- `deductions`: `[{summary, observation, why_it_matters, confidence, memory_type, evidence_ids}]`\n"
            "- `hindsight_rules`: `[{summary, observation, why_it_matters, evidence_ids}]`\n"
            "- `inductions`: `[{summary, observation, why_it_matters, memory_type, evidence_ids}]` "
            "(strictly require >= 2 evidence_ids per induction)\n"
            "Never reference IDs outside this partition.\n\n"
            "Active partition memories (JSON):\n"
            f"{json.dumps(payload, ensure_ascii=False, indent=2)}\n"
        )

    def apply_consolidation_actions(
        self,
        partition: ConsolidationPartition,
        actions: Mapping[str, Any],
        *,
        actor: str = "consolidator",
        session_id: str = "consolidation",
        embedder: EmbedderFn | None = None,
        now: datetime | None = None,
    ) -> dict[str, Any]:
        """Apply explicit typed consolidation actions strictly within ``partition``."""
        reference = _utc_now(now)
        now_iso = _utc_iso(reference)
        docs = self._partition_documents(partition)
        valid_ids = {doc.observation_id for doc in docs}

        invalidated_conflicts: list[str] = []
        marked_stale: list[str] = []
        created_deductions: list[str] = []
        created_hindsight_rules: list[str] = []
        created_inductions: list[str] = []
        skipped_invalid_inductions = 0

        # 1. Conflicts -> soft-invalidate with CONSOLIDATE_INVALIDATE + superseded_by
        for item in actions.get("conflicts") or []:
            if not isinstance(item, Mapping):
                continue
            keep_id = str(item.get("keep_id") or "").strip()
            invalidate_id = str(item.get("invalidate_id") or "").strip()
            reason = str(item.get("reason") or "consolidation conflict").strip()
            if (
                not keep_id
                or not invalidate_id
                or keep_id == invalidate_id
                or keep_id not in valid_ids
                or invalidate_id not in valid_ids
            ):
                continue
            inv = invalidate_observation_file(
                memory_dir=self.memory_dir,
                project_id=partition.project_id or None,
                bot_id=partition.bot_id,
                observation_id=invalidate_id,
                reason=reason,
                superseded_by=keep_id,
                actor=actor,
                event="CONSOLIDATE_INVALIDATE",
            )
            if inv.get("invalidated"):
                invalidated_conflicts.append(invalidate_id)
                link_observation_files(
                    memory_dir=self.memory_dir,
                    project_id=partition.project_id or None,
                    bot_id=partition.bot_id,
                    source_observation_id=keep_id,
                    target_observation_id=invalidate_id,
                    relation=ObservationRelation.SUPERSEDES,
                    reason=reason,
                    bidirectional=False,
                    actor=actor,
                )

        # 2. Stale -> mark expired_at (applies staleness penalty without deleting)
        for item in actions.get("stale") or []:
            if not isinstance(item, Mapping):
                continue
            mem_id = str(item.get("memory_id") or "").strip()
            reason = str(item.get("reason") or "marked stale during consolidation").strip()
            if not mem_id or mem_id not in valid_ids:
                continue
            res = update_observation_file(
                memory_dir=self.memory_dir,
                project_id=partition.project_id or None,
                bot_id=partition.bot_id,
                observation_id=mem_id,
                expired_at=now_iso,
                reason=reason,
                actor=actor,
            )
            if res.get("updated"):
                marked_stale.append(mem_id)

        # 3. Deductions -> kind="deduction", decay_k=0.001, clamped confidence <= 0.9
        raw_deductions = list(actions.get("deductions") or []) + list(
            actions.get("new_deductions") or []
        )
        for item in raw_deductions:
            if not isinstance(item, Mapping):
                continue
            obs_text = str(item.get("observation") or item.get("content") or "").strip()
            if not obs_text:
                continue
            summary = str(item.get("summary") or obs_text[:120]).strip()
            why = str(
                item.get("why_it_matters")
                or "Derived insight consolidated from partition observations."
            ).strip()
            evidence_ids = [
                str(eid).strip()
                for eid in (item.get("evidence_ids") or [])
                if str(eid).strip() in valid_ids
            ]
            conf = max(0.0, min(0.9, float(item.get("confidence", 0.75))))
            mem_type = _map_induction_memory_type(str(item.get("memory_type") or "semantic"))
            rec = record_observation_file(
                memory_dir=self.memory_dir,
                project_id=partition.project_id,
                bot_id=partition.bot_id,
                memory_type=mem_type,
                summary=summary,
                observation=obs_text,
                why_it_matters=why,
                evidence=(
                    f"Consolidated from evidence_ids: {', '.join(evidence_ids)}"
                    if evidence_ids
                    else None
                ),
                scope=partition.scope,
                source_type=MemorySourceType.CONSOLIDATION,
                source_session_id=session_id,
                source_agent=actor,
                kind=MemoryKind.DEDUCTION,
                confidence=conf,
                decay_k=self.config.deduction_decay_k,
                embedder=embedder,
            )
            if rec["created"]:
                created_deductions.append(rec["observation_id"])
                for eid in evidence_ids:
                    link_observation_files(
                        memory_dir=self.memory_dir,
                        project_id=partition.project_id or None,
                        bot_id=partition.bot_id,
                        source_observation_id=rec["observation_id"],
                        target_observation_id=eid,
                        relation=ObservationRelation.COMPLEMENTS,
                        reason="Derived deduction supported by evidence observation.",
                        bidirectional=False,
                        actor=actor,
                    )

        # 4. Hindsight rules -> kind="hindsight_rule", procedural, confidence=0.8, decay_k=0.0005
        for item in actions.get("hindsight_rules") or []:
            if not isinstance(item, Mapping):
                continue
            obs_text = str(item.get("observation") or item.get("content") or "").strip()
            if not obs_text:
                continue
            summary = str(item.get("summary") or obs_text[:120]).strip()
            why = str(
                item.get("why_it_matters")
                or "Operational reflection rule derived during consolidation."
            ).strip()
            evidence_ids = [
                str(eid).strip()
                for eid in (item.get("evidence_ids") or [])
                if str(eid).strip() in valid_ids
            ]
            rec = record_observation_file(
                memory_dir=self.memory_dir,
                project_id=partition.project_id,
                bot_id=partition.bot_id,
                memory_type=MemoryType.PROCEDURAL,
                summary=summary,
                observation=obs_text,
                why_it_matters=why,
                evidence=(
                    f"Hindsight rule evidence_ids: {', '.join(evidence_ids)}"
                    if evidence_ids
                    else None
                ),
                scope=partition.scope,
                source_type=MemorySourceType.CONSOLIDATION,
                source_session_id=session_id,
                source_agent=actor,
                kind=MemoryKind.HINDSIGHT_RULE,
                confidence=0.8,
                decay_k=self.config.hindsight_decay_k,
                embedder=embedder,
            )
            if rec["created"]:
                created_hindsight_rules.append(rec["observation_id"])
                for eid in evidence_ids:
                    link_observation_files(
                        memory_dir=self.memory_dir,
                        project_id=partition.project_id or None,
                        bot_id=partition.bot_id,
                        source_observation_id=rec["observation_id"],
                        target_observation_id=eid,
                        relation=ObservationRelation.COMPLEMENTS,
                        reason="Hindsight rule grounded in evidence observation.",
                        bidirectional=False,
                        actor=actor,
                    )

        # 5. Inductions -> require len(evidence_ids) >= 2, evidence-scaled confidence, seeded confirmation_count
        for item in actions.get("inductions") or []:
            if not isinstance(item, Mapping):
                continue
            obs_text = str(item.get("observation") or item.get("content") or "").strip()
            if not obs_text:
                continue
            raw_evidence = [
                str(eid).strip()
                for eid in (item.get("evidence_ids") or [])
                if str(eid).strip() in valid_ids
            ]
            evidence_ids = list(dict.fromkeys(raw_evidence))
            if len(evidence_ids) < 2:
                skipped_invalid_inductions += 1
                continue
            summary = str(item.get("summary") or obs_text[:120]).strip()
            why = str(
                item.get("why_it_matters")
                or f"Pattern induced from {len(evidence_ids)} observations."
            ).strip()
            mem_type = _map_induction_memory_type(str(item.get("memory_type") or "procedural"))
            scaled_conf = min(0.92, 0.5 + 0.08 * len(evidence_ids))
            rec = record_observation_file(
                memory_dir=self.memory_dir,
                project_id=partition.project_id,
                bot_id=partition.bot_id,
                memory_type=mem_type,
                summary=summary,
                observation=obs_text,
                why_it_matters=why,
                evidence=f"Induced from evidence_ids: {', '.join(evidence_ids)}",
                scope=partition.scope,
                source_type=MemorySourceType.CONSOLIDATION,
                source_session_id=session_id,
                source_agent=actor,
                kind=MemoryKind.INDUCTION,
                confidence=scaled_conf,
                decay_k=self.config.induction_decay_k,
                embedder=embedder,
            )
            if rec["created"]:
                update_observation_file(
                    memory_dir=self.memory_dir,
                    project_id=partition.project_id or None,
                    bot_id=partition.bot_id,
                    observation_id=rec["observation_id"],
                    confirmation_count=len(evidence_ids),
                    reason="seed confirmation_count from induction evidence",
                    actor=actor,
                )
                created_inductions.append(rec["observation_id"])
                for eid in evidence_ids:
                    link_observation_files(
                        memory_dir=self.memory_dir,
                        project_id=partition.project_id or None,
                        bot_id=partition.bot_id,
                        source_observation_id=rec["observation_id"],
                        target_observation_id=eid,
                        relation=ObservationRelation.COMPLEMENTS,
                        reason="Induced pattern grounded in evidence observation.",
                        bidirectional=False,
                        actor=actor,
                    )

        summary_payload = {
            "partition_key": partition.partition_key,
            "invalidated_conflicts": invalidated_conflicts,
            "marked_stale": marked_stale,
            "created_deductions": created_deductions,
            "created_hindsight_rules": created_hindsight_rules,
            "created_inductions": created_inductions,
            "skipped_invalid_inductions": skipped_invalid_inductions,
        }
        self.db.update_consolidation_state(
            partition.scope,
            partition.scope_id,
            last_consolidated_at=now_iso,
            memories_since_last=0,
            last_run_summary=json.dumps(summary_payload, ensure_ascii=False),
        )
        return summary_payload

    def run_deterministic_maintenance(
        self,
        partition: ConsolidationPartition,
        *,
        force: bool = False,
        promote: bool = False,
        now: datetime | None = None,
        embedder: EmbedderFn | None = None,
        actor: str = "consolidator",
    ) -> dict[str, Any]:
        """Run deterministic maintenance (hindsight pruning + optional global promotion)."""
        if not self.should_consolidate(partition, force=force, now=now):
            return {
                "ran": False,
                "partition_key": partition.partition_key,
                "reason": "watermark_not_reached",
            }
        pruning = self.prune_hindsight_rules(partition, now=now, actor=actor)
        promotion = (
            self.promote_to_global(embedder=embedder, actor=actor)
            if promote
            else None
        )
        summary = {
            "ran": True,
            "partition_key": partition.partition_key,
            "pruning": pruning,
            "promotion": promotion,
        }
        self.db.update_consolidation_state(
            partition.scope,
            partition.scope_id,
            last_consolidated_at=_utc_iso(now),
            memories_since_last=0,
            last_run_summary=json.dumps(summary, ensure_ascii=False),
        )
        return summary
