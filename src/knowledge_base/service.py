"""Business logic for the knowledge base (plan §5.2).

Implements the hard rules R1-R5: candidates first (R2), automatic
provenance logging on read (R4), cross-run reproduction as the promotion
gate, and explicit conflict surfacing (R5). A DOI proves identity, not
scientific support, so single-source literature entries remain candidates.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from pathlib import Path
from typing import Any

from .contracts import (
    CALIBER_CHANGE_KINDS,
    ContractError,
    check_status_transition,
    normalize_content,
    parse_entry_id,
    parse_suite,
    suite_fingerprint,
    validate_entry,
)
from .export import export_entry, import_entry_file
from .store import KnowledgeStore, utc_now
from .topics import discover

_SLUG_STRIP = re.compile(r"[^a-z0-9_-]+")


def _slugify(title: str) -> str:
    """ASCII slug for entry ids; non-ASCII titles fall back to 'entry'."""

    slug = _SLUG_STRIP.sub("-", (title or "").lower()).strip("-_")
    slug = re.sub(r"-{2,}", "-", slug)
    return slug[:48].strip("-") or "entry"


def _new_entry_id(store: KnowledgeStore, entry_type: str, title: str) -> str:
    prefix = f"kb_{entry_type}_{_slugify(title)}_"
    return f"{prefix}{store.next_seq(prefix):03d}"


def _export(store: KnowledgeStore, entry: dict[str, Any]) -> str:
    return str(export_entry(entry, store.export_dir))


# ----------------------------------------------------------------------
# search / read
# ----------------------------------------------------------------------
def search(
    store: KnowledgeStore,
    query: str = "",
    *,
    entry_type: str = "",
    status: str = "",
    confidence: str = "",
    valid_range: str = "",
    limit: int = 8,
) -> dict[str, Any]:
    """FTS5 + structured-filter search; deprecated hidden unless requested."""

    limit = max(1, min(int(limit), 50))
    results = discover(
        store,
        query,
        entry_type=entry_type,
        status=status,
        confidence=confidence,
        valid_range=valid_range,
        limit=limit,
    )
    return {"status": "ok", "query": query, "count": len(results), "results": results}


def read(
    store: KnowledgeStore,
    entry_id: str,
    *,
    agent: str = "",
    run_id: str = "",
    purpose: str = "",
) -> dict[str, Any]:
    """Read one entry; every read is written to provenance_log (R4)."""

    entry = store.get_entry(entry_id)
    if entry is None:
        raise ContractError(
            f"entry not found: {entry_id!r}",
            error_code="entry_not_found",
            field_path="entry_id",
            suggestion="先用 kb_search 检索有效条目 id。",
        )
    if entry.get("provenance", {}).get("grounding_blocked") and purpose != "audit":
        raise ContractError(
            f"knowledge entry requires fresh task-bound ingestion: {entry_id!r}",
            error_code="knowledge_entry_grounding_blocked",
            field_path="entry_id",
            suggestion="该条目不可用于科研 grounding；请按当前研究问题重新摄取有效来源。",
        )
    store.log_provenance(run_id=run_id, agent=agent, entry_id=entry_id, purpose=purpose)
    return {"status": "ok", "entry": entry}


# ----------------------------------------------------------------------
# propose / conflict detection (R2, R5)
# ----------------------------------------------------------------------
def propose(
    store: KnowledgeStore,
    *,
    entry_type: str,
    title: str,
    content: dict[str, Any],
    source_type: str,
    source_ref: str,
    confidence: str,
    valid_range: str = "",
    related_ids: list[str] | None = None,
    agent: str = "",
    run_id: str = "",
    created_by: str = "",
    provenance_extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Insert a new entry. Always ``status=candidate`` — no backdoors (R2)."""

    related_ids = [str(item) for item in (related_ids or [])]
    now = utc_now()
    provenance: dict[str, Any] = dict(provenance_extra or {})
    if run_id:
        provenance["run_id"] = run_id
    if agent:
        provenance["agent"] = agent
    # Id allocation and insert are one atomic step: two worker threads
    # proposing the same title must never read the same ``next_seq``.
    with store.locked():
        entry = {
            "id": _new_entry_id(store, entry_type, title),
            "type": entry_type,
            "title": title,
            "content": normalize_content(entry_type, content),
            "source_type": source_type,
            "source_ref": source_ref,
            "confidence": confidence,
            "status": "candidate",
            "valid_range": valid_range,
            "related_ids": related_ids,
            "provenance": provenance,
            "version": 1,
            "created_at": now,
            "updated_at": now,
            "created_by": created_by or agent or "unknown",
        }
        entry = validate_entry(entry)
        store.create_entry(entry, changed_by=entry["created_by"], reason="propose")
    entry["export_path"] = _export(store, entry)

    conflicts = _detect_conflicts(store, entry)
    result: dict[str, Any] = {"status": "ok", "entry": entry}
    if conflicts:
        result["conflicts"] = conflicts
        result["warning"] = (
            "candidate conflicts with existing canonical entries; "
            "promotion remains blocked until new evidence resolves the conflict"
        )
    return result


def _detect_conflicts(
    store: KnowledgeStore, entry: dict[str, Any]
) -> list[dict[str, Any]]:
    """Surface a counterexample against a canonical entry without merging it."""

    if entry["type"] != "counterexample":
        return []
    conflicts: list[dict[str, Any]] = []
    for related_id in entry.get("related_ids", []):
        target = store.get_entry(related_id)
        if target is None or target.get("status") != "canonical":
            continue
        conflicts.append(
            {
                "candidate_id": entry["id"],
                "canonical_id": target["id"],
                "status": "unresolved",
                "reason": "new evidence is required before either claim can be promoted",
            }
        )
    return conflicts


# ----------------------------------------------------------------------
# promote (explicit cross-run reproduction gate, §4.9.6)
# ----------------------------------------------------------------------
def record_reproduction(
    store: KnowledgeStore,
    entry_id: str,
    *,
    run_id: str,
    evidence_ref: str,
    method: str = "",
    scope: str = "",
    recorded_by: str = "",
) -> dict[str, Any]:
    """Attach one independent run's evidence to a candidate entry.

    ``kb_read``/``provenance_log`` records usage, never reproduction. Only
    records in ``entry_reproduction_evidence`` can support promotion, and each
    record must name both the producing run and a traceable evidence locator.
    Recording is idempotent per ``(entry_id, run_id)``.
    """

    entry = store.get_entry(entry_id)
    if entry is None:
        raise ContractError(
            f"entry not found: {entry_id!r}",
            error_code="entry_not_found",
            field_path="entry_id",
            suggestion="先用 kb_search 检索有效条目 id。",
        )
    if entry["status"] != "candidate":
        raise ContractError(
            f"reproduction evidence can only be attached to candidates "
            f"(current: {entry['status']})",
            error_code="reproduction_requires_candidate",
            field_path="entry_id",
            suggestion="只有 candidate 需要积累复现证据；canonical 变更走审核/废弃流程。",
        )
    normalized_run_id = " ".join(str(run_id or "").split())
    normalized_evidence_ref = " ".join(str(evidence_ref or "").split())
    if not normalized_run_id:
        raise ContractError(
            "run_id is required",
            error_code="reproduction_run_id_missing",
            field_path="run_id",
            suggestion="提供产生该证据的独立研究运行 id。",
        )
    if not normalized_evidence_ref:
        raise ContractError(
            "evidence_ref is required",
            error_code="reproduction_evidence_ref_missing",
            field_path="evidence_ref",
            suggestion="提供可定位证据：运行报告、artifact 路径、结果文件或带哈希的回执。",
        )
    normalized_method = " ".join(str(method or "").split())[:1_000]
    normalized_scope = " ".join(str(scope or "").split())[:1_000]
    existing = next(
        (
            row
            for row in store.list_reproduction_evidence(entry_id)
            if row["run_id"] == normalized_run_id
        ),
        None,
    )
    if existing is not None:
        return {
            "status": "ok",
            "decision": "already_recorded",
            "entry_id": entry_id,
            "reproduction": existing,
        }
    record = store.add_reproduction_evidence(
        entry_id=entry_id,
        run_id=normalized_run_id,
        evidence_ref=normalized_evidence_ref[:2_000],
        method=normalized_method,
        scope=normalized_scope,
        recorded_by=str(recorded_by or "")[:200],
    )
    return {
        "status": "ok",
        "decision": "recorded",
        "entry_id": entry_id,
        "reproduction": record,
    }


def _reproduction_evidence(
    store: KnowledgeStore, entry_id: str
) -> tuple[list[str], list[dict[str, Any]]]:
    records = [
        record
        for record in store.list_reproduction_evidence(entry_id)
        if str(record.get("run_id") or "").strip()
        and str(record.get("evidence_ref") or "").strip()
    ]
    run_ids = store.distinct_reproduction_run_ids(entry_id)
    return run_ids, records


def _auto_rule(run_ids: list[str]) -> str | None:
    """The §4.9.6 auto rule satisfied by explicit reproduction evidence."""

    return "cross_run_reproduction" if len(run_ids) >= 2 else None


def promote(
    store: KnowledgeStore,
    entry_id: str,
    *,
    reason: str,
) -> dict[str, Any]:
    """Run the promotion gate for a candidate.

    Promotion requires at least two distinct runs recorded in
    ``entry_reproduction_evidence``, each with a traceable evidence locator.
    Reads are not evidence. Any unresolved conflict involving the entry blocks
    promotion until it is adjudicated.
    """

    entry = store.get_entry(entry_id)
    if entry is None:
        raise ContractError(
            f"entry not found: {entry_id!r}",
            error_code="entry_not_found",
            field_path="entry_id",
            suggestion="先用 kb_search 检索有效条目 id。",
        )
    if entry["status"] != "candidate":
        raise ContractError(
            f"only candidate entries can be promoted (current: {entry['status']})",
            error_code="promote_requires_candidate",
            field_path="entry_id",
            suggestion="晋升门只接受 candidate；deprecated/superseded 条目不可复活。",
        )
    if not reason.strip():
        raise ContractError(
            "promotion reason is required",
            error_code="promote_reason_missing",
            field_path="reason",
            suggestion="说明晋升理由（跨运行复现证据及其可追溯来源）。",
        )

    unresolved = conflicts(store, entry_id=entry_id)["conflicts"]
    run_ids, evidence = _reproduction_evidence(store, entry_id)
    if unresolved:
        return {
            "status": "ok",
            "decision": "promotion_blocked_by_conflict",
            "entry_id": entry_id,
            "entry_status": "candidate",
            "reason": "unresolved_conflict",
            "conflicts": unresolved,
            "supporting_run_ids": run_ids,
            "evidence_count": len(evidence),
        }

    rule = _auto_rule(run_ids)
    if rule is None:
        return {
            "status": "ok",
            "decision": "promotion_not_ready",
            "entry_id": entry_id,
            "entry_status": "candidate",
            "reason": "insufficient_reproduction_evidence",
            "supporting_run_ids": run_ids,
            "evidence_count": len(evidence),
            "required_run_count": 2,
        }

    check_status_transition(entry["status"], "canonical")
    now = utc_now()
    entry["status"] = "canonical"
    entry["version"] = int(entry["version"]) + 1
    entry["updated_at"] = now
    entry["provenance"] = {
        **entry.get("provenance", {}),
        "promote_reason": reason,
        "auto_rule": rule,
        "supporting_run_ids": run_ids,
        "reproduction_evidence": [
            {
                "run_id": record["run_id"],
                "evidence_ref": record["evidence_ref"],
                "method": record["method"],
                "scope": record["scope"],
            }
            for record in evidence
        ],
        "promoted_at": now,
    }
    store.update_entry(entry, changed_by="cross-run-evidence-gate", reason="promote")
    entry["export_path"] = _export(store, entry)
    return {
        "status": "ok",
        "decision": "promoted",
        "auto_rule": rule,
        "entry_id": entry_id,
        "entry_status": "canonical",
        "supporting_run_ids": run_ids,
        "evidence_count": len(evidence),
        "entry": entry,
    }


# ----------------------------------------------------------------------
# deprecate / supersede
# ----------------------------------------------------------------------
def deprecate(
    store: KnowledgeStore,
    entry_id: str,
    *,
    reason: str,
    superseded_by: str = "",
    agent: str = "",
) -> dict[str, Any]:
    """Mark an entry deprecated (or superseded when ``superseded_by`` given).

    Never deletes; a version snapshot is written so the change is
    traceable and rollback-able via entry_versions.
    """

    entry = store.get_entry(entry_id)
    if entry is None:
        raise ContractError(
            f"entry not found: {entry_id!r}",
            error_code="entry_not_found",
            field_path="entry_id",
            suggestion="先用 kb_search 检索有效条目 id。",
        )
    if not reason.strip():
        raise ContractError(
            "deprecation reason is required",
            error_code="deprecate_reason_missing",
            field_path="reason",
            suggestion="说明废弃原因（新证据矛盾 / 数据源校正 / 理论被削弱）。",
        )
    target_status = "superseded" if superseded_by else "deprecated"
    if superseded_by:
        replacement = store.get_entry(superseded_by)
        if replacement is None or parse_entry_id(superseded_by) is None:
            raise ContractError(
                f"superseded_by entry not found: {superseded_by!r}",
                error_code="superseded_by_not_found",
                field_path="superseded_by",
                suggestion="superseded_by 必须指向库中已存在的替代条目 id。",
            )
    check_status_transition(entry["status"], target_status)
    now = utc_now()
    entry["status"] = target_status
    entry["version"] = int(entry["version"]) + 1
    entry["updated_at"] = now
    entry["provenance"] = {
        **entry.get("provenance", {}),
        "deprecate_reason": reason,
        "superseded_by": superseded_by,
        "deprecated_at": now,
        "deprecated_by": agent,
    }
    store.update_entry(
        entry, changed_by=agent or entry.get("created_by", ""), reason="deprecate"
    )
    entry["export_path"] = _export(store, entry)
    return {
        "status": "ok",
        "entry_id": entry_id,
        "entry_status": target_status,
        "superseded_by": superseded_by,
        "version": entry["version"],
        "entry": entry,
    }


# ----------------------------------------------------------------------
# benchmark caliber changes (新旧口径双记账)
# ----------------------------------------------------------------------
def record_caliber_change(
    store: KnowledgeStore,
    entry_id: str,
    *,
    change_kind: str,
    reason: str,
    new_suite: Any,
    new_script: str = "",
    changed_by: str = "",
    run_id: str = "",
) -> dict[str, Any]:
    """Rebook a benchmark suite's 口径, keeping the old book intact.

    ``measure`` swaps the ruler: the suite definition must change, so a new
    SHA-256 fingerprint is issued and results recorded under the old
    fingerprint stay attributable to the old book. ``method`` re-implements
    the computation without touching the ruler: the suite must be identical
    and only the scoring script may change. Either way the full change —
    old and new suite, old and new fingerprint, kind, reason — is appended
    to the caliber log; nothing is overwritten.
    """

    kind = str(change_kind or "").strip().lower()
    if kind not in CALIBER_CHANGE_KINDS:
        raise ContractError(
            f"unknown caliber change kind: {change_kind!r}",
            error_code="unknown_caliber_change_kind",
            field_path="change_kind",
            suggestion="口径变更必须区分改方法（method）与改尺子（measure）。",
        )
    if not str(reason or "").strip():
        raise ContractError(
            "caliber change reason is required",
            error_code="caliber_reason_missing",
            field_path="reason",
            suggestion="说明为什么改方法或改尺子；这是口径变更记录的核心字段。",
        )
    with store.locked():
        entry = store.get_entry(entry_id)
        if entry is None:
            raise ContractError(
                f"entry not found: {entry_id!r}",
                error_code="entry_not_found",
                field_path="entry_id",
                suggestion="先用 kb_search 检索有效条目 id。",
            )
        if entry.get("type") != "benchmark_suite":
            raise ContractError(
                f"entry {entry_id!r} is {entry.get('type')!r}, not 'benchmark_suite'",
                error_code="entry_type_not_benchmark_suite",
                field_path="entry_id",
                suggestion="口径变更只适用于 benchmark_suite 条目。",
            )
        if entry.get("status") in {"deprecated", "superseded"}:
            raise ContractError(
                f"retired entries cannot be rebooked: {entry_id!r} is "
                f"{entry.get('status')!r}",
                error_code="entry_retired_not_writable",
                field_path="entry_id",
                suggestion="废弃 suite 不再记账；请为新口径 propose 新条目。",
            )
        old_suite = parse_suite(entry.get("content", {}).get("suite"))
        new_suite_canonical = parse_suite(new_suite)
        old_fingerprint = suite_fingerprint(old_suite)
        new_fingerprint = suite_fingerprint(new_suite_canonical)
        if kind == "measure" and new_fingerprint == old_fingerprint:
            raise ContractError(
                "measure (改尺子) must change the suite definition; the "
                "fingerprint is unchanged",
                error_code="caliber_measure_requires_new_fingerprint",
                field_path="new_suite",
                suggestion="若只是换了计算实现，请用 method；改尺子必须给出新的口径定义。",
            )
        if kind == "method" and new_suite_canonical != old_suite:
            raise ContractError(
                "method (改方法) must not change the suite definition (the "
                "ruler); use measure for that",
                error_code="caliber_method_requires_unchanged_suite",
                field_path="new_suite",
                suggestion="改方法时 new_suite 必须与当前口径一致；需要换尺子时用 measure。",
            )
        now = utc_now()
        content = dict(entry.get("content", {}))
        content["suite"] = new_suite_canonical
        content["fingerprint"] = new_fingerprint
        if str(new_script or "").strip():
            content["script"] = str(new_script)
        entry = dict(entry)
        entry["content"] = content
        entry["version"] = int(entry.get("version", 1)) + 1
        entry["updated_at"] = now
        entry["provenance"] = {
            **entry.get("provenance", {}),
            "last_caliber_change": {
                "kind": kind,
                "reason": str(reason).strip(),
                "at": now,
                "by": changed_by,
            },
        }
        entry = validate_entry(entry)
        try:
            change = store.apply_caliber_change(
                entry,
                change_kind=kind,
                reason=str(reason).strip(),
                old_fingerprint=old_fingerprint,
                new_fingerprint=new_fingerprint,
                old_suite=old_suite,
                new_suite=new_suite_canonical,
                changed_by=changed_by,
                run_id=run_id,
            )
        except sqlite3.IntegrityError as exc:
            raise ContractError(
                f"concurrent caliber change won the race for {entry_id!r}",
                error_code="caliber_change_conflict",
                field_path="entry_id",
                suggestion="另一条口径变更已先入账；请重读条目后重试。",
            ) from exc
    entry["export_path"] = _export(store, entry)
    return {
        "status": "ok",
        "entry_id": entry_id,
        "change_kind": kind,
        "old_fingerprint": old_fingerprint,
        "new_fingerprint": new_fingerprint,
        "version": entry["version"],
        "entry": entry,
        "change": change,
        "caliber_log": store.list_caliber_changes(entry_id),
    }


def caliber_log(store: KnowledgeStore, entry_id: str) -> dict[str, Any]:
    """Return the 口径变更记录 (both books) for one benchmark suite."""

    entry = store.get_entry(entry_id)
    if entry is None:
        raise ContractError(
            f"entry not found: {entry_id!r}",
            error_code="entry_not_found",
            field_path="entry_id",
            suggestion="先用 kb_search 检索有效条目 id。",
        )
    if entry.get("type") != "benchmark_suite":
        raise ContractError(
            f"entry {entry_id!r} is {entry.get('type')!r}, not 'benchmark_suite'",
            error_code="entry_type_not_benchmark_suite",
            field_path="entry_id",
            suggestion="口径变更记录只存在于 benchmark_suite 条目上。",
        )
    return {
        "status": "ok",
        "entry_id": entry_id,
        "version": entry.get("version", 1),
        "fingerprint": entry.get("content", {}).get("fingerprint", ""),
        "changes": store.list_caliber_changes(entry_id),
    }


# ----------------------------------------------------------------------
# unresolved evidence conflicts (R5)
# ----------------------------------------------------------------------
def conflicts(store: KnowledgeStore, entry_id: str = "") -> dict[str, Any]:
    """List counterexamples linked to canonical entries.

    Each item carries any adjudications already recorded for the pair, so a
    reviewer can see that a conflict was examined even while it is still
    unresolved (``defer`` does not clear it).
    """

    items: list[dict[str, Any]] = []
    for candidate in store.search(
        entry_type="counterexample", status="candidate", limit=500
    ):
        for related_id in candidate.get("related_ids", []):
            target = store.get_entry(str(related_id))
            if target is None or target.get("status") != "canonical":
                continue
            if entry_id and entry_id not in {candidate["id"], target["id"]}:
                continue
            items.append(
                {
                    "candidate_id": candidate["id"],
                    "canonical_id": target["id"],
                    "status": "unresolved",
                    "reason": "new evidence is required before either claim can be promoted",
                    "adjudications": store.list_conflict_adjudications(
                        candidate_id=candidate["id"],
                        canonical_id=target["id"],
                    ),
                }
            )
    return {"status": "ok", "count": len(items), "conflicts": items}


CONFLICT_DECISIONS = ("uphold_canonical", "overturn_canonical", "defer")


def adjudicate_conflict(
    store: KnowledgeStore,
    *,
    candidate_id: str,
    canonical_id: str,
    decision: str,
    rationale: str,
    judge_run_id: str = "",
    evidence_ref: str = "",
    agent: str = "",
) -> dict[str, Any]:
    """Resolve one counterexample-vs-canonical conflict.

    ``uphold_canonical`` keeps the established claim and retires the
    counterexample; ``overturn_canonical`` retires the canonical claim so the
    counterexample can go through the normal reproduction gate; ``defer`` only
    records that the pair was reviewed and leaves it unresolved.

    Nothing is deleted and no claim is promoted directly: adjudication only
    changes *which* claim is still standing, and promotion keeps requiring
    cross-run reproduction evidence.
    """

    if decision not in CONFLICT_DECISIONS:
        raise ContractError(
            f"unsupported conflict decision: {decision!r}",
            error_code="conflict_decision_invalid",
            field_path="decision",
            suggestion="decision 取 uphold_canonical / overturn_canonical / defer。",
        )
    if not rationale.strip():
        raise ContractError(
            "conflict adjudication rationale is required",
            error_code="conflict_rationale_missing",
            field_path="rationale",
            suggestion="说明依据（新证据、统计口径差异、样本不足等）。",
        )
    candidate = store.get_entry(candidate_id)
    if candidate is None:
        raise ContractError(
            f"entry not found: {candidate_id!r}",
            error_code="entry_not_found",
            field_path="candidate_id",
            suggestion="先用 kb_conflicts 获取有效的冲突对。",
        )
    canonical = store.get_entry(canonical_id)
    if canonical is None:
        raise ContractError(
            f"entry not found: {canonical_id!r}",
            error_code="entry_not_found",
            field_path="canonical_id",
            suggestion="先用 kb_conflicts 获取有效的冲突对。",
        )
    if candidate["type"] != "counterexample":
        raise ContractError(
            f"{candidate_id} is not a counterexample",
            error_code="conflict_candidate_invalid",
            field_path="candidate_id",
            suggestion="只有 counterexample 类型可以裁决冲突。",
        )
    if canonical.get("status") != "canonical":
        raise ContractError(
            f"{canonical_id} is not canonical",
            error_code="conflict_canonical_invalid",
            field_path="canonical_id",
            suggestion="冲突对另一端必须是 canonical 条目。",
        )
    if canonical_id not in {str(item) for item in candidate.get("related_ids", [])}:
        raise ContractError(
            f"{candidate_id} does not reference {canonical_id}",
            error_code="conflict_pair_invalid",
            field_path="canonical_id",
            suggestion="两条目之间必须已存在 related_ids 关联。",
        )

    record = store.record_conflict_adjudication(
        candidate_id=candidate_id,
        canonical_id=canonical_id,
        decision=decision,
        rationale=rationale.strip(),
        judge_run_id=judge_run_id,
        evidence_ref=evidence_ref,
        created_by=agent,
    )

    retired = ""
    if decision == "uphold_canonical":
        deprecate(
            store,
            candidate_id,
            reason=f"conflict adjudicated against counterexample: {rationale.strip()}",
            agent=agent,
        )
        retired = candidate_id
    elif decision == "overturn_canonical":
        deprecate(
            store,
            canonical_id,
            reason=f"conflict adjudicated against canonical claim: {rationale.strip()}",
            agent=agent,
        )
        retired = canonical_id

    return {
        "status": "ok",
        "decision": decision,
        "candidate_id": candidate_id,
        "canonical_id": canonical_id,
        "retired_entry_id": retired,
        "conflict_resolved": decision != "defer",
        "adjudication_id": record.get("adjudication_id", ""),
    }


def propose_literature_patch(
    store: KnowledgeStore,
    impact_id: int,
    *,
    field_updates: dict[str, Any],
    valid_range: str = "",
    rationale: str = "",
) -> dict[str, Any]:
    """Create a non-applying Wiki patch proposal from a grounded impact."""

    impact = store.get_lit_entry_impact(int(impact_id))
    if impact is None:
        raise ContractError(
            f"literature impact not found: {impact_id}",
            error_code="lit_impact_not_found",
            field_path="impact_id",
            suggestion="impact_id 使用 lit_impact_record 返回的 id。",
        )
    if impact["status"] in {"rejected", "source_retracted"}:
        raise ContractError(
            f"literature impact {impact_id} is {impact['status']}",
            error_code="lit_impact_not_patchable",
            field_path="impact_id",
            suggestion="先处理来源撤稿/影响复核，再提出 Wiki 补丁。",
        )
    entry = store.get_entry(str(impact["entry_id"]))
    if entry is None:
        raise ContractError(
            f"Wiki entry not found: {impact['entry_id']}",
            error_code="entry_not_found",
            field_path="impact_id",
            suggestion="目标 Wiki 条目已不存在，请放弃该影响记录。",
        )
    if not isinstance(field_updates, dict) or (
        not field_updates and not valid_range.strip()
    ):
        raise ContractError(
            "field_updates must be a non-empty mapping",
            error_code="wiki_patch_empty",
            field_path="field_updates",
            suggestion="只传需要更新的 content 字段。",
        )
    affected = set(impact.get("affected_fields") or [])
    invalid = sorted(set(field_updates) - set(entry.get("content", {})))
    outside_impact = sorted(set(field_updates) - affected)
    if invalid or outside_impact:
        raise ContractError(
            f"patch fields are invalid or outside the recorded impact: "
            f"invalid={invalid}, outside_impact={outside_impact}",
            error_code="wiki_patch_fields_invalid",
            field_path="field_updates",
            suggestion=f"只能更新影响记录中的字段：{sorted(affected)}。",
        )
    if valid_range and "valid_range" not in affected:
        raise ContractError(
            "valid_range was not declared in affected_fields",
            error_code="wiki_patch_scope_not_declared",
            field_path="valid_range",
            suggestion="先在 lit_impact_record 的 affected_fields 中声明 valid_range。",
        )
    merged_content = {**entry.get("content", {}), **field_updates}
    normalized_content = normalize_content(entry["type"], merged_content)
    normalized_updates = {
        key: normalized_content[key]
        for key in field_updates
        if key in normalized_content
    }
    normalized_rationale = " ".join(str(rationale or "").split())
    if not normalized_rationale:
        raise ContractError(
            "patch rationale is required",
            error_code="wiki_patch_rationale_missing",
            field_path="rationale",
            suggestion="说明补丁如何由已登记的文献影响推出。",
        )
    patch = {
        "content": normalized_updates,
        "valid_range": " ".join(str(valid_range).split()) if valid_range else None,
        "rationale": normalized_rationale,
    }
    canonical = json.dumps(
        {"base_version": int(entry["version"]), "patch": patch},
        ensure_ascii=False,
        sort_keys=True,
        separators=(",", ":"),
    ).encode("utf-8")
    patch_sha256 = hashlib.sha256(canonical).hexdigest()
    patch_identity = f"{entry['id']}:{impact['family_id']}:{patch_sha256}".encode(
        "utf-8"
    )
    patch_id = f"wikipatch_{hashlib.sha256(patch_identity).hexdigest()[:32]}"
    candidate = store.create_wiki_candidate_patch(
        patch_id=patch_id,
        target_entry_id=entry["id"],
        base_version=int(entry["version"]),
        source_id=str(impact["source_id"]),
        family_id=str(impact["family_id"]),
        impact_id=int(impact["id"]),
        relation=str(impact["relation"]),
        patch=patch,
        patch_sha256=patch_sha256,
    )
    return {
        "status": "proposal_only",
        "patch": candidate,
        "wiki_changed": False,
        "notice": "候选补丁只作为证据化提案保存，不会进入运行时审批或自动修改 Wiki。",
    }


# grounding gate (R3, warning mode; plan §5.4 #2/#3)
# ----------------------------------------------------------------------
def grounding_warnings(
    store: KnowledgeStore, subjects: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """R3 warning-mode check shared by the hypothesis/experiment gates.

    Each subject is ``{"id": str, "evidence_ids": [str], "knowledge_gap":
    bool}``: it passes when at least one cited id starts with ``kb_`` and
    exists in the store, or when it explicitly declares a knowledge gap.
    Returns one warning row per failing subject; never raises on missing
    entries (a cited-but-absent kb id simply does not count).
    """

    missing: list[dict[str, Any]] = []
    for subject in subjects:
        if subject.get("knowledge_gap"):
            continue
        evidence_ids = [str(item) for item in subject.get("evidence_ids", [])]
        cited = [item for item in evidence_ids if item.startswith("kb_")]
        valid = []
        blocked = []
        for item in cited:
            entry = store.get_entry(item)
            if entry is None:
                continue
            if entry.get("provenance", {}).get("grounding_blocked"):
                blocked.append(item)
                continue
            valid.append(item)
        if not valid:
            missing.append(
                {
                    "id": str(subject.get("id", "")),
                    "kb_ids_cited": cited,
                    "blocked_kb_ids": blocked,
                    "reason": (
                        "no valid kb entry id cited in evidence/grounding fields "
                        "and no explicit knowledge_gap declaration (R3, warning mode)"
                    ),
                }
            )
    return missing


# ----------------------------------------------------------------------
# usage log (R4)
# ----------------------------------------------------------------------
def usage_log(store: KnowledgeStore, run_id: str) -> dict[str, Any]:
    """Knowledge usage report for one research run: entries read + proposed."""

    if not run_id.strip():
        raise ContractError(
            "run_id is required",
            error_code="run_id_missing",
            field_path="run_id",
            suggestion="提供研究运行的 run_id。",
        )
    reads = store.provenance_for_run(run_id)
    proposed = store.entries_proposed_by_run(run_id)
    return {
        "status": "ok",
        "run_id": run_id,
        "entries_used": reads,
        "entries_proposed": [
            {
                "id": entry["id"],
                "type": entry["type"],
                "title": entry["title"],
                "status": entry["status"],
                "confidence": entry["confidence"],
            }
            for entry in proposed
        ],
        "used_count": len(reads),
        "proposed_count": len(proposed),
    }


# ----------------------------------------------------------------------
# markdown re-import
# ----------------------------------------------------------------------
def import_markdown(
    store: KnowledgeStore,
    path: str | Path,
    *,
    changed_by: str = "kb_import",
) -> dict[str, Any]:
    """Re-import exported (possibly hand-edited) markdown files.

    Existing entries are updated in place with version + 1 and a fresh
    snapshot; new ids are created as version 1. Status changes go through
    the same state-machine check.
    """

    root = Path(path)
    if not root.exists():
        raise ContractError(
            f"import path not found: {root}",
            error_code="import_path_not_found",
            field_path="path",
            suggestion="提供 knowledge_base/<type>/<id>.md 文件或包含 .md 的目录。",
        )
    files = sorted(root.rglob("*.md")) if root.is_dir() else [root]
    # LLM-Wiki root documents are navigation/configuration, not entry pages.
    # Only files carrying the stable ``kb_`` naming contract are importable
    # when a whole Wiki directory is supplied.
    if root.is_dir():
        files = [file_path for file_path in files if file_path.stem.startswith("kb_")]
    imported: list[str] = []
    updated: list[str] = []
    errors: list[dict[str, str]] = []
    for file_path in files:
        try:
            parsed = import_entry_file(file_path)
            existing = store.get_entry(parsed["id"])
            now = utc_now()
            if existing is None:
                parsed.setdefault("created_at", now)
                parsed["created_at"] = parsed.get("created_at") or now
                parsed["updated_at"] = now
                parsed["version"] = 1
                parsed["created_by"] = parsed.get("created_by") or changed_by
                parsed = validate_entry(parsed)
                store.create_entry(
                    parsed, changed_by=changed_by, reason="markdown import"
                )
                _export(store, parsed)
                imported.append(parsed["id"])
            else:
                new_status = parsed.get("status", existing["status"])
                if new_status != existing["status"]:
                    check_status_transition(existing["status"], new_status)
                if existing.get("type") == "benchmark_suite":
                    old_suite = parse_suite(existing.get("content", {}).get("suite"))
                    incoming_suite = (parsed.get("content") or {}).get(
                        "suite", old_suite
                    )
                    script_changed = (parsed.get("content") or {}).get(
                        "script", ""
                    ) != existing["content"].get("script", "")
                    if parse_suite(incoming_suite) != old_suite or script_changed:
                        raise ContractError(
                            f"benchmark_suite 口径不允许直接改写: {parsed['id']!r}",
                            error_code="benchmark_suite_requires_caliber_change",
                            field_path="content.script"
                            if script_changed
                            else "content.suite",
                            suggestion=(
                                "新旧口径必须双记账：用 kb_caliber_change 记录 "
                                "method/measure 变更，旧口径与旧指纹会一并保留。"
                            ),
                        )
                merged = dict(existing)
                for key in (
                    "title",
                    "content",
                    "source_type",
                    "source_ref",
                    "confidence",
                    "valid_range",
                    "related_ids",
                ):
                    if key in parsed:
                        merged[key] = parsed[key]
                merged["status"] = new_status
                merged["version"] = int(existing["version"]) + 1
                merged["updated_at"] = now
                merged = validate_entry(merged)
                store.update_entry(
                    merged, changed_by=changed_by, reason="markdown import"
                )
                _export(store, merged)
                updated.append(parsed["id"])
        except ContractError as exc:
            errors.append(
                {
                    "path": str(file_path),
                    "error": str(exc),
                    "error_code": exc.error_code,
                }
            )
    return {
        "status": "ok" if not errors else "partial",
        "imported": imported,
        "updated": updated,
        "errors": errors,
        "files_seen": len(files),
    }
