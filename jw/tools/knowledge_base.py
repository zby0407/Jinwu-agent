"""LangChain tool wrappers for the knowledge base (LLM Wiki) subsystem.

These tools expose the knowledge service to the JW agent. They
wrap deterministic contract validation, storage, retrieval, provenance
logging, and the promotion review gate implemented in
``src/knowledge_base``.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Any

from jw.domain import ensure_domain_source_path
from jw.runtime_layout import PROJECT_ROOT

ensure_domain_source_path()

_PROJECT_ROOT = PROJECT_ROOT

from langchain_core.runnables import RunnableConfig  # noqa: E402
from langchain_core.tools import tool  # noqa: E402
from langgraph.config import get_config  # noqa: E402

from jw.tools.registry import register_tool_bundle  # noqa: E402
from jw.workspaces import (
    binding_from_config,
    scope_thread_id,
    workspace_root_from_config,
)  # noqa: E402
from knowledge_base import benchmarks  # noqa: E402
from knowledge_base import context as knowledge_context  # noqa: E402
from knowledge_base import growth, literature, probes, service  # noqa: E402
from knowledge_base.contracts import ContractError  # noqa: E402
from knowledge_base.seed import auto_seed_enabled, ensure_builtin_wiki  # noqa: E402
from knowledge_base.scope import project_key, project_scope, read_only, workspace  # noqa: E402
from knowledge_base.store import KnowledgeStore, default_db_path, default_export_dir  # noqa: E402

logger = logging.getLogger(__name__)

_STORE: KnowledgeStore | None = None
_STORE_LOCK = threading.Lock()
_DISTILL_BINDINGS: dict[str, dict[str, Any]] = {}
_ACTIVE_DISTILL_BINDINGS: dict[str, str] = {}


def _bound_workspace() -> Path | None:
    if workspace() or read_only():
        return workspace()
    try:
        config = get_config()
    except RuntimeError:
        return None
    binding = binding_from_config(config)
    if binding:
        return Path(binding.workspace)
    if scope_thread_id(config) and os.getenv("JW_CODEX_RUNTIME_STATE_DIR"):
        raise PermissionError("Missing Wiki project binding")
    return None


def _get_store() -> KnowledgeStore:
    """Share writable connections only inside one project's storage roots."""
    if read_only():
        if workspace() is None:
            raise PermissionError("Missing Wiki project binding")
        return KnowledgeStore()
    if _STORE is not None:
        return _STORE
    with project_scope(_bound_workspace()), _STORE_LOCK:
        return _project_store(default_db_path(), default_export_dir())


@lru_cache(maxsize=16)
def _project_store(database: Path, exports: Path) -> KnowledgeStore:
    store = KnowledgeStore(db_path=database, export_dir=exports)
    if auto_seed_enabled():
        try:
            stats = ensure_builtin_wiki(store)
            if stats["inserted"] or stats["errors"]:
                logger.info(
                    "Built-in Wiki seed: inserted=%s skipped=%s errors=%s",
                    stats["inserted"],
                    stats["skipped"],
                    stats["errors"],
                )
        except Exception:
            logger.warning("Built-in Wiki seed failed", exc_info=True)
    return store


def _ok(result: dict[str, Any]) -> str:
    return json.dumps(result, ensure_ascii=False, default=str)


def _err(message: str) -> str:
    return json.dumps(
        {"status": "error", "error": message}, ensure_ascii=False, default=str
    )


def _contract_err(exc: ContractError) -> str:
    """Contract failures carry repair metadata; agents self-correct on codes."""

    return json.dumps(
        {
            "status": "error",
            "error": str(exc),
            "error_code": exc.error_code,
            "field_path": exc.field_path or "",
            "suggestion": exc.suggestion or "",
        },
        ensure_ascii=False,
        default=str,
    )


def _run_context(config: RunnableConfig | None) -> tuple[str, str]:
    """Best-effort ``(agent, run_id)`` extracted from the LangGraph run config.

    Callers (main agent, sub-agents) often omit explicit attribution; fall
    back to the thread id and graph/node metadata so provenance logging
    never silently degrades to empty strings.
    """

    if not config or not isinstance(config, dict):
        return "", ""
    configurable = config.get("configurable") or {}
    metadata = config.get("metadata") or {}
    run_id = str(configurable.get("thread_id") or "")
    agent = str(
        metadata.get("agent_name")
        or metadata.get("langgraph_node")
        or configurable.get("agent_name")
        or ""
    )
    return agent, run_id


def _binding_context_key(config: RunnableConfig | None) -> str:
    agent, run_id = _run_context(config)
    return _binding_key(run_id or agent or "__default__")


def _binding_key(value: str) -> str:
    with project_scope(_bound_workspace()):
        key = project_key()
    return f"{key}:{value}" if key else value


def _query_knowledge_base(
    query: str,
    *,
    type: str = "",
    status: str = "",
    confidence: str = "",
    valid_range: str = "",
    limit: int = 8,
) -> str:
    """Shared deterministic search implementation for KB query tools."""

    try:
        return _ok(
            service.search(
                _get_store(),
                query,
                entry_type=type,
                status=status,
                confidence=confidence,
                valid_range=valid_range,
                limit=limit,
            )
        )
    except Exception as exc:
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_query(
    query: str,
    type: str = "",
    status: str = "",
    confidence: str = "",
    valid_range: str = "",
    limit: int = 8,
) -> str:
    """Query knowledge-entry metadata without creating or changing entries.

    Query results are discovery records, not the full evidence content. Call
    ``kb_read`` for every entry that will be used to ground a claim.

    Args:
        query: Keyword query (Chinese and English supported); empty lists all.
        type: Optional entry type filter (concept/mechanism/data_source/
            experiment_paradigm/hypothesis_template/finding/counterexample/lesson).
        status: Optional status filter (candidate/canonical/deprecated/superseded).
        confidence: Optional confidence filter (high/medium/low).
        valid_range: Optional substring filter on the entry's valid range.
        limit: Maximum number of results (1-50, default 8).

    Returns:
        JSON string with ranked entry metadata and provenance fields.
    """
    return _query_knowledge_base(
        query,
        type=type,
        status=status,
        confidence=confidence,
        valid_range=valid_range,
        limit=limit,
    )


@tool(parse_docstring=True)
def kb_context(
    stage: str,
    query: str = "",
    valid_range: str = "",
    limit: int = 6,
    config: RunnableConfig = None,
) -> str:
    """Build the smallest stage-relevant Wiki context for the current task.

    This is the preferred entry point for a research stage. It returns a
    bounded packet instead of a raw search list: canonical entries are ranked
    ahead of candidates, entry types are prioritised for the stage, unresolved
    counterexamples mark canonical entries as contested, and every selected
    entry carries its applicability range and a knowledge-usage receipt.

    Wiki context constrains terminology and scope; it is not observational or
    experimental evidence. Use ``kb_read`` only when the full entry text is
    genuinely needed.

    Args:
        stage: One of planning, data, hypothesis, experiment_design,
            experiment_result, evidence.
        query: Exact research question or focused stage question.
        valid_range: Optional applicability substring (e.g. "SC21-SC25").
        limit: Maximum number of entries (1-10, default 6).

    Returns:
        JSON string with a frozen ``knowledge-context-v1`` packet.
    """
    try:
        ctx_agent, ctx_run_id = _run_context(config)
        return _ok(
            knowledge_context.build_knowledge_context(
                _get_store(),
                query,
                stage=stage,
                valid_range=valid_range,
                limit=limit,
                agent=ctx_agent,
                run_id=ctx_run_id,
                record_usage=True,
            )
        )
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_search(
    query: str,
    type: str = "",
    status: str = "",
    confidence: str = "",
    valid_range: str = "",
    limit: int = 8,
) -> str:
    """Search the knowledge base with FTS5 keywords plus structured filters.

    By default only canonical and candidate entries are returned;
    deprecated/superseded entries are excluded unless ``status`` explicitly
    asks for them.

    Args:
        query: Keyword query (Chinese and English supported); empty lists all.
        type: Optional entry type filter (concept/mechanism/data_source/
            experiment_paradigm/hypothesis_template/finding/counterexample/lesson).
        status: Optional status filter (candidate/canonical/deprecated/superseded).
        confidence: Optional confidence filter (high/medium/low).
        valid_range: Optional substring filter on the entry's valid range.
        limit: Maximum number of results (1-50, default 8).

    Returns:
        JSON string with ranked matching entries and their provenance fields.
    """
    return _query_knowledge_base(
        query,
        type=type,
        status=status,
        confidence=confidence,
        valid_range=valid_range,
        limit=limit,
    )


@tool(parse_docstring=True)
def kb_read(
    entry_id: str,
    agent: str = "",
    run_id: str = "",
    purpose: str = "",
    config: RunnableConfig = None,
) -> str:
    """Read one knowledge entry in full; the read is logged to provenance_log.

    Args:
        entry_id: Entry id such as ``kb_concept_sunspot_cycle_001``.
        agent: Calling agent name recorded in the provenance log.
        run_id: Current research run id recorded in the provenance log.
        purpose: Why the entry is being used (grounding, review, ...).

    Returns:
        JSON string with the full entry including content and provenance.
    """
    try:
        from knowledge_base.revisit import review_constraints

        ctx_agent, ctx_run_id = _run_context(config)
        store = _get_store()
        result = service.read(
            store,
            entry_id,
            agent=agent or ctx_agent,
            run_id=run_id or ctx_run_id,
            purpose=purpose,
        )
        result["pending_evidence"] = review_constraints(
            store, entry_id, [result["entry"]]
        )
        return _ok(result)
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_propose(
    type: str,
    title: str,
    content: dict[str, Any],
    source_type: str,
    source_ref: str,
    confidence: str,
    valid_range: str = "",
    related_ids: list[str] | None = None,
    agent: str = "",
    run_id: str = "",
    config: RunnableConfig = None,
) -> str:
    """Propose a new knowledge entry. Always stored as status=candidate.

    Content is schema-validated per entry type. If a counterexample names a
    canonical entry in ``related_ids``, a conflict review item is queued
    (the write is not blocked and never overwrites canonical knowledge).

    Args:
        type: Entry type (concept/mechanism/data_source/experiment_paradigm/
            hypothesis_template/finding/counterexample/lesson).
        title: One-sentence title.
        content: Structured content object with the per-type sub-fields
            (e.g. concept requires ``definition``; finding requires
            ``statement`` and ``run_id``).
        source_type: literature/textbook/dataset_doc/historical_run/expert/derived.
        source_ref: Traceable source: DOI, URL, run_id, reviewer, or book page.
        confidence: high/medium/low.
        valid_range: Applicability range, e.g. "SC21–SC25".
        related_ids: Related entry ids.
        agent: Proposing agent name.
        run_id: Research run that produced this candidate.

    Returns:
        JSON string with the created entry (status=candidate) and any
        queued conflict warnings.
    """
    try:
        ctx_agent, ctx_run_id = _run_context(config)
        return _ok(
            service.propose(
                _get_store(),
                entry_type=type,
                title=title,
                content=content,
                source_type=source_type,
                source_ref=source_ref,
                confidence=confidence,
                valid_range=valid_range,
                related_ids=related_ids,
                agent=agent or ctx_agent,
                run_id=run_id or ctx_run_id,
            )
        )
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_record_reproduction(
    entry_id: str,
    run_id: str,
    evidence_ref: str,
    method: str = "",
    scope: str = "",
    config: RunnableConfig = None,
) -> str:
    """Attach one independent run's evidence to a candidate entry.

    Reading an entry is usage, not reproduction. Only records created here can
    satisfy the promotion gate, and each record needs a traceable evidence
    locator (report, artifact, result file, or hash-bound receipt).

    Args:
        entry_id: Candidate entry id.
        run_id: Independent research run that produced the evidence.
        evidence_ref: Traceable report/artifact/result locator.
        method: Optional method or analysis fingerprint.
        scope: Optional sample or applicability scope.

    Returns:
        JSON string with the recorded reproduction evidence or an error.
    """
    try:
        ctx_agent, _ = _run_context(config)
        return _ok(
            service.record_reproduction(
                _get_store(),
                entry_id,
                run_id=run_id,
                evidence_ref=evidence_ref,
                method=method,
                scope=scope,
                recorded_by=ctx_agent,
            )
        )
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_promote(
    entry_id: str,
    reason: str,
    config: RunnableConfig = None,
) -> str:
    """Run the explicit cross-run evidence gate for a candidate entry.

    Promotes to canonical only when at least two distinct runs have been
    recorded with traceable evidence via ``kb_record_reproduction``. Reads are
    never reproduction evidence. An unresolved conflict blocks promotion.

    Args:
        entry_id: Candidate entry id to promote.
        reason: Promotion justification based on cross-run reproduction.

    Returns:
        JSON string with the gate decision (promoted, promotion_not_ready, or
        promotion_blocked_by_conflict).
    """
    try:
        return _ok(service.promote(_get_store(), entry_id, reason=reason))
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_deprecate(entry_id: str, reason: str, superseded_by: str = "") -> str:
    """Mark an entry deprecated or superseded; never deletes, keeps versions.

    Args:
        entry_id: Entry id to deprecate.
        reason: Why the entry is retired (contradicting evidence, data
            recalibration, weakened theory).
        superseded_by: Optional replacement entry id; when given the status
            becomes ``superseded`` instead of ``deprecated``.

    Returns:
        JSON string with the updated entry status and version.
    """
    try:
        return _ok(
            service.deprecate(
                _get_store(), entry_id, reason=reason, superseded_by=superseded_by
            )
        )
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_conflicts(entry_id: str = "") -> str:
    """List unresolved evidence conflicts (counterexample vs canonical).

    Args:
        entry_id: Optional entry id to filter conflicts involving it.

    Returns:
        JSON string with unresolved conflict records, each carrying any
        adjudications already recorded for the pair.
    """
    try:
        return _ok(service.conflicts(_get_store(), entry_id=entry_id))
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_adjudicate_conflict(
    candidate_id: str,
    canonical_id: str,
    decision: str,
    rationale: str,
    evidence_ref: str = "",
    config: RunnableConfig = None,
) -> str:
    """Resolve one counterexample-vs-canonical conflict.

    Args:
        candidate_id: The counterexample entry id from kb_conflicts.
        canonical_id: The canonical entry id it contradicts.
        decision: uphold_canonical / overturn_canonical / defer.
        rationale: Why this decision is justified (required).
        evidence_ref: Optional traceable locator supporting the decision.

    Returns:
        JSON string with the recorded decision and the retired entry id.
    """
    try:
        agent, run_id = _run_context(config)
        store = _get_store()
        result = service.adjudicate_conflict(
            store,
            candidate_id=candidate_id,
            canonical_id=canonical_id,
            decision=decision,
            rationale=rationale,
            judge_run_id=run_id,
            evidence_ref=evidence_ref,
            agent=agent or "main",
        )
        if result.get("retired_entry_id"):
            store.log_provenance(
                run_id=run_id,
                agent=agent or "main",
                entry_id=str(result["retired_entry_id"]),
                purpose=f"conflict_adjudication:{decision}",
            )
        return _ok(result)
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_log(run_id: str) -> str:
    """Knowledge usage report for one research run.

    Args:
        run_id: Research run id.

    Returns:
        JSON string listing entries read (from provenance_log) and
        candidate entries proposed during that run.
    """
    try:
        return _ok(service.usage_log(_get_store(), run_id))
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_growth(action: str = "cycle", feed_id: str = "", limit: int = 10) -> str:
    """Run or inspect the deterministic Wiki growth queue.

    Growth is job-based, idempotent, and auditable — never a free-form agent
    rewrite. ``cycle`` enqueues and runs today's maintenance sweep (seed sync,
    health check, distill-queue refresh); repeating it the same day skips
    finished jobs. ``feed_sync`` additionally refreshes one literature feed
    (network). ``compile`` backfills the post-run claim compiler over already
    finalized experiment runs, merging run-scoped orphans into claim-keyed
    entries and accumulating cross-run reproduction evidence. ``status`` returns
    the recent job dashboard.

    Args:
        action: ``cycle`` (default), ``status``, ``feed_sync``, or ``compile``.
        feed_id: Literature feed id, required for ``feed_sync``.
        limit: Distill-queue size for ``cycle`` (1-50), or the number of runs
            to replay for ``compile`` (1-200).

    Returns:
        JSON string with per-job outcomes, or the queue dashboard.
    """
    try:
        store = _get_store()
        normalized = str(action or "cycle").strip().lower()
        if normalized == "status":
            return _ok(growth.growth_status(store, limit=max(1, min(limit, 100))))
        if normalized == "cycle":
            return _ok(growth.run_growth_cycle(store, distill_limit=limit))
        if normalized == "feed_sync":
            if not feed_id.strip():
                return _err("feed_sync requires feed_id")
            return _ok(
                growth.run_growth_cycle(
                    store,
                    feed_ids=[feed_id.strip()],
                    run_feed_sync=True,
                )
            )
        if normalized == "compile":
            return _ok(
                growth.run_growth_cycle(
                    store,
                    compile_limit=max(1, min(limit, 200)),
                    run_compile_runs=True,
                )
            )
        return _err(
            f"unknown kb_growth action {action!r}; "
            "expected cycle/status/feed_sync/compile"
        )
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_import(path: str = "") -> str:
    """Re-import exported (possibly hand-edited) markdown entries.

    Existing ids are updated with version + 1 and a new snapshot; new ids
    are created as version 1. All content is contract-validated.

    Args:
        path: A markdown file or a directory of markdown files; empty uses
            the active ``<workspace>/knowledge_base/`` export directory.

    Returns:
        JSON string with imported/updated id lists and per-file errors.
    """
    try:
        store = _get_store()
        target = path or str(store.export_dir)
        if _bound_workspace() and not Path(target).resolve().is_relative_to(
            store.export_dir.resolve()
        ):
            return _err("只能从当前项目的 Wiki 导出目录导入。")
        return _ok(service.import_markdown(store, target))
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


_EXECUTION_LEDGER_LOCK = threading.Lock()


def _execution_workspace_root(config: RunnableConfig | None) -> Path | None:
    """Task workspace for sandboxed execution; ``None`` when unbound.

    Only a thread-bound task invocation gets a workspace (and therefore a
    project-ledger receipt and OS write denial): unbound CLI/test calls run
    self-contained probes and inline samples without one, and ``input_paths``
    then fails loudly with ``workspace_not_bound`` instead of silently
    touching a default directory.
    """

    if not scope_thread_id(config):
        return None
    try:
        return workspace_root_from_config(config)
    except Exception:
        return None


def _record_execution_event(
    workspace_root: Path | None,
    event: str,
    **fields: Any,
) -> None:
    """Append one knowledge-execution receipt to the project ledger.

    The ledger is an observability side channel: a missing or unwritable
    shared directory must never block the tool result itself.
    """

    if workspace_root is None:
        return
    try:
        shared = (
            workspace_root.parent.parent / "shared"
            if workspace_root.parent.name == "runs"
            else workspace_root.parent / "shared"
        )
        from jw.experiment_ledger import append_entry

        with _EXECUTION_LEDGER_LOCK:
            append_entry(shared, event, **fields)
    except Exception:
        logger.debug("knowledge execution ledger append failed", exc_info=True)


@tool(parse_docstring=True)
def kb_probe_run(
    entry_id: str,
    argv: list[str] | None = None,
    stdin: str = "",
    input_paths: list[str] | None = None,
    timeout_seconds: int = 120,
    agent: str = "",
    run_id: str = "",
    config: RunnableConfig = None,
) -> str:
    """Run a verifier_probe knowledge entry in an isolated sandbox.

    The probe script is copied to a disposable sandbox (writes to the task
    workspace are denied where the OS supports it); listed inputs are copied
    in and hashed before and after. This is *usage*, never reproduction
    evidence: the promotion gate does not open from a probe run.

    Args:
        entry_id: The verifier_probe entry id (kb_verifier_probe_*).
        argv: Arguments passed to the probe script.
        stdin: Optional string piped to the probe's stdin.
        input_paths: Workspace-relative input files/dirs copied into the
            sandbox (at most 32, no absolute paths or ``..``).
        timeout_seconds: Execution budget; capped at 600.
        agent: Calling agent name; falls back to the run config.
        run_id: Calling research run; falls back to the run config.

    Returns:
        JSON string with return_code, stdout/stderr, isolation mode, and
        an input-integrity receipt.
    """
    try:
        ctx_agent, ctx_run_id = _run_context(config)
        resolved_agent = agent or ctx_agent
        resolved_run = run_id or ctx_run_id
        workspace_root = _execution_workspace_root(config)
        result = probes.run_verifier_probe(
            _get_store(),
            entry_id,
            argv=argv,
            stdin=stdin,
            input_paths=input_paths,
            timeout_seconds=timeout_seconds,
            workspace_root=workspace_root,
            agent=resolved_agent,
            run_id=resolved_run,
        )
        _record_execution_event(
            workspace_root,
            "kb_probe_run",
            thread_id=resolved_run or None,
            run_id=resolved_run or None,
            agent=resolved_agent or None,
            entry_id=entry_id,
            status=str(result.get("status") or ""),
            return_code=result.get("return_code"),
        )
        return _ok(result)
    except ContractError as exc:
        return _contract_err(exc)
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_probe_self_test(
    entry_id: str,
    timeout_seconds: int = 60,
    agent: str = "",
    run_id: str = "",
    config: RunnableConfig = None,
) -> str:
    """Run a verifier_probe's stored minimal self-test sample.

    The pre-flight any agent should run before relying on a probe: the
    stored argv/stdin/inline sample files execute and must match the stored
    expectations. Execution is *usage*, never reproduction evidence.

    Args:
        entry_id: The verifier_probe entry id (kb_verifier_probe_*).
        timeout_seconds: Execution budget; capped at 600.
        agent: Calling agent name; falls back to the run config.
        run_id: Calling research run; falls back to the run config.

    Returns:
        JSON string with self_test pass/fail, stdout/stderr, and the
        expectations the sample was graded against.
    """

    try:
        ctx_agent, ctx_run_id = _run_context(config)
        result = probes.run_probe_self_test(
            _get_store(),
            entry_id,
            timeout_seconds=timeout_seconds,
            agent=agent or ctx_agent,
            run_id=run_id or ctx_run_id,
        )
        _record_execution_event(
            _execution_workspace_root(config),
            "kb_probe_self_test",
            thread_id=(run_id or ctx_run_id) or None,
            agent=(agent or ctx_agent) or None,
            entry_id=entry_id,
            self_test=str(result.get("self_test") or ""),
        )
        return _ok(result)
    except ContractError as exc:
        return _contract_err(exc)
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_benchmark_run(
    entry_id: str,
    argv: list[str] | None = None,
    stdin: str = "",
    input_paths: list[str] | None = None,
    timeout_seconds: int = 180,
    agent: str = "",
    run_id: str = "",
    config: RunnableConfig = None,
) -> str:
    """Execute a benchmark_suite entry under its frozen 口径.

    The stored SHA-256 fingerprint is recomputed first; a mismatch means the
    suite was edited outside the contract path and the run refuses to start.
    The current suite definition is written into the sandbox as
    ``suite.json``. Execution is *usage*, never reproduction evidence.

    Args:
        entry_id: The benchmark_suite entry id (kb_benchmark_suite_*).
        argv: Arguments passed to the scoring script.
        stdin: Optional string piped to the scoring script's stdin.
        input_paths: Workspace-relative input files/dirs copied into the
            sandbox (at most 32, no absolute paths or ``..``).
        timeout_seconds: Execution budget; capped at 600.
        agent: Calling agent name; falls back to the run config.
        run_id: Calling research run; falls back to the run config.

    Returns:
        JSON string with return_code, stdout/stderr, the suite fingerprint,
        and how many caliber changes the entry has recorded.
    """
    try:
        ctx_agent, ctx_run_id = _run_context(config)
        resolved_agent = agent or ctx_agent
        resolved_run = run_id or ctx_run_id
        workspace_root = _execution_workspace_root(config)
        result = probes.run_benchmark_suite(
            _get_store(),
            entry_id,
            argv=argv,
            stdin=stdin,
            input_paths=input_paths,
            timeout_seconds=timeout_seconds,
            workspace_root=workspace_root,
            agent=resolved_agent,
            run_id=resolved_run,
        )
        _record_execution_event(
            workspace_root,
            "kb_benchmark_run",
            thread_id=resolved_run or None,
            run_id=resolved_run or None,
            agent=resolved_agent or None,
            entry_id=entry_id,
            status=str(result.get("status") or ""),
            fingerprint=str(result.get("suite_fingerprint") or ""),
            return_code=result.get("return_code"),
        )
        return _ok(result)
    except ContractError as exc:
        return _contract_err(exc)
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_repro_check(
    entry_id: str,
    timeout_seconds: int = 60,
    agent: str = "",
    run_id: str = "",
    config: RunnableConfig = None,
) -> str:
    """Quick-check a counterexample's minimal reproduction attachment.

    Runs the stored repro script with the stored data slice in a disposable
    sandbox and reports whether the failure still reproduces. A
    non-reproducing counterexample weakens its own claim. This is *usage*,
    never reproduction evidence: the promotion gate does not open from it.

    Args:
        entry_id: The counterexample entry id (kb_counterexample_*).
        timeout_seconds: Execution budget; capped at 600.
        agent: Calling agent name; falls back to the run config.
        run_id: Calling research run; falls back to the run config.

    Returns:
        JSON string with quick_check reproduced/not_reproduced/timeout,
        return_code, and stdout/stderr.
    """
    try:
        ctx_agent, ctx_run_id = _run_context(config)
        result = probes.check_counterexample(
            _get_store(),
            entry_id,
            timeout_seconds=timeout_seconds,
            workspace_root=_execution_workspace_root(config),
            agent=agent or ctx_agent,
            run_id=run_id or ctx_run_id,
        )
        _record_execution_event(
            _execution_workspace_root(config),
            "kb_repro_check",
            thread_id=(run_id or ctx_run_id) or None,
            agent=(agent or ctx_agent) or None,
            entry_id=entry_id,
            quick_check=str(result.get("quick_check") or ""),
            return_code=result.get("return_code"),
        )
        return _ok(result)
    except ContractError as exc:
        return _contract_err(exc)
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_caliber_log(entry_id: str) -> str:
    """Read one benchmark_suite entry's 口径变更记录.

    Each recorded change keeps both books: the old and new suite
    definitions, the old and new SHA-256 fingerprints, whether the ruler
    changed (measure) or only the implementation (method), and the reason.

    Args:
        entry_id: The benchmark_suite entry id (kb_benchmark_suite_*).

    Returns:
        JSON string with the entry's current fingerprint and its full
        caliber-change history, oldest first.
    """
    try:
        return _ok(service.caliber_log(_get_store(), entry_id))
    except ContractError as exc:
        return _contract_err(exc)
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_caliber_change(
    entry_id: str,
    change_kind: str,
    reason: str,
    new_suite: dict[str, Any],
    new_script: str = "",
    changed_by: str = "",
    run_id: str = "",
    config: RunnableConfig = None,
) -> str:
    """Rebook a benchmark_suite's 口径, keeping the old book intact.

    ``measure`` changes the ruler: the suite definition must change, so a new
    SHA-256 fingerprint is issued. ``method`` re-implements the computation:
    the suite must stay identical and only the scoring script may change.
    Either way the full change — old and new suite, old and new fingerprint,
    kind, reason — is appended to the caliber log; nothing is overwritten.

    Args:
        entry_id: The benchmark_suite entry id (kb_benchmark_suite_*).
        change_kind: measure (改尺子) or method (改方法).
        reason: Why the caliber changed; the core of the record.
        new_suite: The (possibly identical) canonical suite definition.
        new_script: Replacement scoring script (method changes only).
        changed_by: Who rebooked the caliber.
        run_id: Calling research run; falls back to the run config.

    Returns:
        JSON string with change_kind, old/new fingerprints, the rebooked
        entry, and the appended caliber log row.
    """
    try:
        ctx_agent, ctx_run_id = _run_context(config)
        resolved_run = run_id or ctx_run_id
        result = service.record_caliber_change(
            _get_store(),
            entry_id,
            change_kind=change_kind,
            reason=reason,
            new_suite=new_suite,
            new_script=new_script,
            changed_by=changed_by or ctx_agent or "unknown",
            run_id=resolved_run,
        )
        _record_execution_event(
            _execution_workspace_root(config),
            "kb_caliber_change",
            thread_id=resolved_run or None,
            run_id=resolved_run or None,
            agent=changed_by or ctx_agent or None,
            entry_id=entry_id,
            change_kind=str(result.get("change_kind") or ""),
            old_fingerprint=str(result.get("old_fingerprint") or ""),
            new_fingerprint=str(result.get("new_fingerprint") or ""),
        )
        return _ok(result)
    except ContractError as exc:
        return _contract_err(exc)
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def lit_bind_task(
    research_question: str,
    distill_focus: str,
    run_id: str = "",
    config: RunnableConfig = None,
) -> str:
    """Bind the task-owned research question and focus before literature work.

    The focus must preserve distinctive terms from the research question. For
    cross-language literature, keep the task's original core term and append
    its source-language equivalent, for example ``极区磁场 / polar field``.
    The returned binding id is required by ``lit_distill`` and prevents an
    agent from silently changing topic between search and distillation.

    Args:
        research_question: Exact research question supplied by the parent task.
        distill_focus: Exact bounded sub-question this literature pass must answer.
        run_id: Optional research run id; runtime thread id is used when omitted.

    Returns:
        JSON string containing an immutable binding id and normalized focus.
    """
    try:
        _, ctx_run_id = _run_context(config)
        binding = literature.bind_distill_task(
            research_question,
            distill_focus,
            run_id=run_id or ctx_run_id,
        )
        binding_id = str(binding["binding_id"])
        _DISTILL_BINDINGS[_binding_key(binding_id)] = binding
        _ACTIVE_DISTILL_BINDINGS[_binding_context_key(config)] = binding_id
        return _ok({"status": "ok", **binding})
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def lit_bundle_build(
    research_question: str,
    focus: str,
    feed_ids: list[str] | None = None,
    limit: int = 3,
    config: RunnableConfig = None,
) -> str:
    """Build a frozen, task-bound bundle of cached metadata and abstracts only.

    This tool never searches the network and returns at most five directly
    relevant, non-retracted abstract snapshots, never article full text.
    It is safe for the hypothesis
    agent's read-only capability.

    Args:
        research_question: Exact research question already bound for this task.
        focus: Bounded bilingual focus preserving the question's distinctive term.
        feed_ids: Optional configured feed ids used to restrict the cached pool.
        limit: Number of sources to return, from one to five (default three).

    Returns:
        JSON string with an immutable bundle id and cached source snapshots.
    """
    try:
        _, run_id = _run_context(config)
        return _ok(
            literature.build_literature_task_bundle(
                _get_store(),
                research_question,
                focus,
                feed_ids=feed_ids or [],
                limit=limit,
                run_id=run_id,
            )
        )
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def lit_bundle_read(bundle_id: str) -> str:
    """Read a frozen metadata/abstract bundle, never article full text.

    Args:
        bundle_id: Bundle id returned by ``lit_bundle_build``.

    Returns:
        JSON string containing the exact frozen source snapshots.
    """
    try:
        return _ok(literature.read_literature_task_bundle(_get_store(), bundle_id))
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def lit_delta_list(
    event_type: str = "",
    feed_id: str = "",
    source_id: str = "",
    include_baseline: bool = False,
    limit: int = 50,
) -> str:
    """List immutable literature changes since the cached baseline.

    Args:
        event_type: Optional delta type filter.
        feed_id: Optional literature feed id filter.
        source_id: Optional source id filter.
        include_baseline: Include historical baseline_source events when true.
        limit: Maximum number of events, from one to 1000.

    Returns:
        JSON string with source/version/retraction/feed delta events.
    """
    try:
        store = _get_store()
        events = store.list_lit_delta_events(
            event_type=event_type,
            feed_id=feed_id,
            source_id=source_id,
            include_baseline=include_baseline,
            limit=limit,
        )
        return _ok({"status": "ok", "count": len(events), "events": events})
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def lit_impact_record(
    source_id: str,
    entry_id: str,
    relation: str,
    affected_fields: list[str],
    quote: str,
    rationale: str,
    scope: dict[str, Any] | None = None,
    location: str = "abstract",
    confidence: str = "low",
) -> str:
    """Record how one cached source affects an existing Wiki entry.

    The quote must occur verbatim in the cached abstract and the operation
    never edits the Wiki.

    Args:
        source_id: Cached literature source id.
        entry_id: Existing Wiki entry id.
        relation: supports, contradicts, qualifies, extends, needs_check or no_change.
        affected_fields: Existing content fields, optionally valid_range.
        quote: Verbatim abstract quote of at most 40 words.
        rationale: Why the quote bears on the named fields.
        scope: Optional applicability constraints from the source.
        location: Quote location, normally abstract.
        confidence: low or medium; single-source impacts cannot be high.

    Returns:
        JSON string with the proposed impact ledger row.
    """
    try:
        return _ok(
            literature.record_literature_entry_impact(
                _get_store(),
                source_id=source_id,
                entry_id=entry_id,
                relation=relation,
                affected_fields=affected_fields,
                scope=scope,
                quote=quote,
                location=location,
                rationale=rationale,
                confidence=confidence,
            )
        )
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def lit_patch_propose(
    impact_id: int,
    field_updates: dict[str, Any],
    rationale: str,
    valid_range: str = "",
) -> str:
    """Turn a recorded literature impact into a review-only Wiki patch.

    Args:
        impact_id: Impact id returned by ``lit_impact_record``.
        field_updates: Partial mapping of affected Wiki content fields.
        rationale: Why these exact changes follow from the recorded impact.
        valid_range: Optional replacement range when the impact declared it.

    Returns:
        JSON string with a pending candidate patch and review queue id.
    """
    try:
        return _ok(
            service.propose_literature_patch(
                _get_store(),
                impact_id,
                field_updates=field_updates,
                valid_range=valid_range,
                rationale=rationale,
            )
        )
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def lit_feed_catalog() -> str:
    """List configured solar-research subscriptions and their latest receipts.

    This is a discovery/maintenance surface only. Feed hits remain raw sources
    and cannot become Wiki claims without the task-bound fetch/distill/review
    workflow.

    Returns:
        JSON string with feed definitions, provider choices, and latest runs.
    """
    try:
        catalog = literature.load_literature_feeds()
        store = _get_store()
        feeds = [
            {
                **feed,
                "source_count": store.count_lit_feed_sources(feed["id"]),
                "latest_run": store.latest_lit_feed_run(feed["id"]),
            }
            for feed in catalog["feeds"]
        ]
        return _ok(
            {
                "status": "ok",
                **catalog,
                "feeds": feeds,
                "total_sources": len(
                    {
                        (
                            str(source.get("title_key") or "").strip()
                            or str(source["source_id"])
                        )
                        for feed in catalog["feeds"]
                        for source in store.list_lit_feed_sources(feed["id"])
                    }
                ),
            }
        )
    except Exception as exc:
        return _err(str(exc))


@tool(parse_docstring=True)
def lit_feed_sync(feed_id: str, limit: int = 0) -> str:
    """Refresh one bounded solar-research subscription.

    Each provider is queried independently so a missing ADS/OpenAlex credential
    or temporary outage produces a partial receipt instead of fabricated
    references. Results are family-deduplicated and stored only in the raw
    source layer.

    Args:
        feed_id: Feed id returned by ``lit_feed_catalog``.
        limit: Optional per-provider result cap (1-50); 0 uses feed default.

    Returns:
        JSON string with new-source counts, deduplicated hits, diagnostics,
        and an auditable sync receipt.
    """
    try:
        return _ok(
            literature.sync_literature_feed(
                _get_store(),
                feed_id,
                limit=limit,
            )
        )
    except Exception as exc:
        return _err(str(exc))


@tool(parse_docstring=True)
def lit_search(
    query: str,
    source: str = "all",
    limit: int = 5,
    from_year: int = 0,
    to_year: int = 0,
    sort: str = "relevance",
) -> str:
    """Search external literature and cache hits.

    Every hit refreshes its provider-version row and is grouped with preprint,
    journal, or updated-review relatives. Results expose only the preferred
    family version. ``all`` queries NASA ADS, OpenAlex, arXiv, and Crossref,
    tolerating
    a partial provider outage without fabricating references.

    Args:
        query: Search keywords (English works best).
        source: ``all``, ``ads``, ``openalex``, ``arxiv``, or ``crossref``.
        limit: Maximum number of results (1-50, default 5).
        from_year: Earliest publication year (0 means no filter).
        to_year: Latest publication year (0 means no filter).
        sort: ``relevance`` (default) or ``recent``.

    Returns:
        JSON string with matched literature metadata and cache flags.
    """
    try:
        return _ok(
            literature.search_literature(
                _get_store(),
                query,
                source=source,
                limit=limit,
                from_year=from_year,
                to_year=to_year,
                sort=sort,
            )
        )
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


def _task_literature_directory(config: RunnableConfig | None) -> Path | None:
    """Use the standard thread workspace; unbound library callers retain defaults."""
    _, run_id = _run_context(config)
    return workspace_root_from_config(config) / "literature" if run_id else None


def _assert_literature_cache_path(path: Path, root: Path) -> None:
    """Check a native cache path before the library can follow or overwrite it."""
    try:
        relative = path.absolute().relative_to(root.absolute())
        path.resolve().relative_to(root.resolve())
    except ValueError as exc:
        raise PermissionError(
            "Literature cache escaped its current task scope"
        ) from exc
    cursor = root
    for part in (None, *relative.parts):
        if part is not None:
            cursor /= part
        is_junction = getattr(cursor, "is_junction", None)
        if cursor.is_symlink() or (callable(is_junction) and is_junction()):
            raise PermissionError("Task literature cache cannot use linked paths")


@tool(parse_docstring=True)
def lit_fetch(source_id: str, config: RunnableConfig = None) -> str:
    """Export cached metadata and abstract; this does not retrieve article full text.

    Task-bound calls write to the current workspace's literature directory.
    Library calls without a thread use the existing default export directory.

    Args:
        source_id: Cached source id from lit_search, such as openalex:W123.
        config: Runtime-injected current task configuration.

    Returns:
        Export path, length and explicit abstract-only reading scope.
    """
    try:
        store = _get_store()
        directory = _task_literature_directory(config)
        if directory is None:
            return _ok(literature.fetch_literature(store, source_id))
        _assert_literature_cache_path(directory, directory.parent)
        return _ok(
            literature.fetch_literature(
                store,
                source_id,
                literature_dir=directory,
                check_path=_assert_literature_cache_path,
            )
        )
    except Exception as exc:
        return _err(str(exc))


@tool(parse_docstring=True)
def lit_fetch_full_text(
    source_id: str,
    article_url: str = "",
    binding_id: str = "",
    config: RunnableConfig = None,
) -> str:
    """Retrieve one bounded public original article into the current bound task.

    Requires lit_bind_task and a source_id from the literature search
    cache. Uses an explicit article URL or the cached source URL. HTTP(S)
    public addresses only: no credentials, private networks, paywall bypass,
    authenticated session, cookies, archive restoration or automatic retries.
    At most 5 MiB, five redirects and a 20 second network deadline. HTML/plain
    text or extractable PDF must match the cached title/DOI and show an article
    body with sections and references. Landing/abstract pages fail honestly.
    Retrieval is not source review or scientific support. Read the resulting
    text and preserve its extraction/completeness limits and exact locations.

    Args:
        source_id: Non-retracted source id from this task's lit_search results.
        article_url: Optional explicit public article/full-text URL; otherwise cached URL.
        binding_id: Current lit_bind_task binding; active task binding when omitted.

    Returns:
        Task-local raw/text paths, source/redirect provenance and SHA hashes,
        or an unavailable receipt with the full-text evidence gap retained.
    """
    try:
        from jw.literature_full_text import (
            fetch_article_full_text,
            register_successful_full_text,
        )

        directory = _task_literature_directory(config)
        if directory is None:
            raise PermissionError(
                "Public article retrieval requires an explicit current bound task"
            )
        store = _get_store()
        selected_id = binding_id or _ACTIVE_DISTILL_BINDINGS.get(
            _binding_context_key(config), ""
        )
        binding = _DISTILL_BINDINGS.get(_binding_key(selected_id))
        _, run_id = _run_context(config)
        if not binding or str(binding.get("run_id") or "") != run_id:
            raise PermissionError(
                "Bind the current task with lit_bind_task before public article retrieval"
            )
        source = store.resolve_lit_source(source_id)
        if source is None or source.get("is_retracted"):
            raise ValueError("A current cached non-retracted source_id is required")
        url = (
            article_url or str(source.get("url") or "") or str(source.get("doi") or "")
        )
        if url.startswith("10."):
            url = "https://doi.org/" + url
        if (
            not article_url
            and str(source.get("provider")) == "arxiv"
            and "/abs/" in url
        ):
            url = url.replace("/abs/", "/pdf/", 1)
        target = directory / "full_text"
        _assert_literature_cache_path(target, directory.parent)
        result = fetch_article_full_text(
            source,
            article_url=url,
            directory=target,
            binding_id=selected_id,
            task_workspace=workspace_root_from_config(config),
            task_thread_id=run_id,
        )
        for key in ("path", "raw_path", "receipt_path"):
            if key in result:
                _assert_literature_cache_path(Path(result[key]), target)
        if result.get("status") == "ok":
            result.update(
                register_successful_full_text(
                    workspace_root_from_config(config), Path(result["receipt_path"])
                )
            )
        return _ok(result)
    except Exception as exc:  # noqa: BLE001
        # No URL or exception body is echoed, because it might carry credentials.
        return _err(
            "Public article retrieval input or task boundary rejected: "
            + type(exc).__name__
        )


@tool(parse_docstring=True)
def lit_read_full_text(
    receipt_path: str,
    start_line: int = 1,
    max_lines: int = 80,
    max_chars: int = 12000,
    config: RunnableConfig = None,
) -> str:
    """Read a bounded, located excerpt from this task's retrieved article text.

    Use the exact receipt_path from lit_fetch_full_text. Requires the same
    live task binding and successful host registration; checks receipt, raw
    and extracted-text hashes on every read. No arbitrary files, prior task
    cache, changed source or fabricated full-text reading status is accepted.
    This returns only the requested text range, never a scientific assessment.

    Args:
        receipt_path: Exact successful receipt path returned by lit_fetch_full_text.
        start_line: One-based first extracted-text line to read.
        max_lines: Maximum lines to return, between one and 200.
        max_chars: Maximum excerpt characters, between one and 20000.

    Returns:
        Actual text excerpt, source/line range, reading-scope receipt and
        verified source hashes; completeness is stated for this call only.
    """
    try:
        from jw.literature_full_text import verified_full_text_sources

        if any(
            type(value) is not int for value in [start_line, max_lines, max_chars]
        ) or not (
            start_line >= 1 and 1 <= max_lines <= 200 and 1 <= max_chars <= 20000
        ):
            raise ValueError("Invalid bounded article read range")
        directory = _task_literature_directory(config)
        if directory is None:
            raise PermissionError("Article reads require the current bound task")
        path = Path(receipt_path)
        target = directory / "full_text"
        _assert_literature_cache_path(path, target)
        relative = path.absolute().relative_to(target.absolute())
        if (
            len(relative.parts) != 2
            or path.name != "receipt.json"
            or not relative.parts[0].startswith("article_")
        ):
            raise PermissionError(
                "Only a successful current article receipt can be read"
            )
        sources = verified_full_text_sources(workspace_root_from_config(config))
        if path.resolve() not in sources:
            raise PermissionError("Article receipt is not registered")
        expected = hashlib.sha256(path.read_bytes()).hexdigest()
        receipt = json.loads(path.read_text(encoding="utf-8"))
        selected_id = _ACTIVE_DISTILL_BINDINGS.get(_binding_context_key(config), "")
        binding = _DISTILL_BINDINGS.get(_binding_key(selected_id))
        _, run_id = _run_context(config)
        if (
            not binding
            or binding.get("run_id") != run_id
            or receipt.get("binding_id") != selected_id
        ):
            raise PermissionError(
                "Article receipt belongs to a different literature task binding"
            )
        if (
            receipt.get("status") != "ok"
            or receipt.get("full_text_retrieved") is not True
        ):
            raise PermissionError(
                "Unavailable article receipts cannot be read as full text"
            )
        for key, sha_key in [("raw_path", "raw_sha256"), ("path", "text_sha256")]:
            source_path = Path(receipt[key])
            _assert_literature_cache_path(source_path, path.parent)
            if (
                source_path.parent != path.parent
                or hashlib.sha256(source_path.read_bytes()).hexdigest()
                != receipt[sha_key]
            ):
                raise PermissionError(
                    "The registered article source or extracted text changed"
                )
        text = Path(receipt["path"]).read_text(encoding="utf-8")
        lines = text.splitlines(keepends=True)
        if start_line > len(lines):
            raise ValueError("Article read start_line exceeds extracted text")
        chosen = lines[start_line - 1 : start_line - 1 + max_lines]
        full_range = "".join(chosen)
        excerpt = full_range[:max_chars]
        returned_lines = len(excerpt.splitlines())
        end_line = start_line + returned_lines - 1
        truncated_last_line = len(excerpt) < len(full_range) and not excerpt.endswith(
            ("\n", "\r")
        )
        result = {
            "status": "ok",
            "source_id": receipt["source_id"],
            "binding_id": selected_id,
            "receipt_path": str(path),
            "receipt_sha256": expected,
            "raw_sha256": receipt["raw_sha256"],
            "text_sha256": receipt["text_sha256"],
            "source_url": receipt["final_url"],
            "text": excerpt,
            "source_ref": receipt["path"],
            "start_line": start_line,
            "end_line": end_line,
            "last_line_partial": truncated_last_line,
            "total_lines": len(lines),
            "returned_chars": len(excerpt),
            "full_text_retrieved": True,
            "complete_extracted_text_returned": start_line == 1 and excerpt == text,
            "reading_level": "extracted_article_excerpt_returned",
            "scientific_assessment_performed": False,
            "extraction_limits": receipt["extraction_limits"],
        }
        read_path = path.parent / "reads" / ("read_" + uuid.uuid4().hex[:12] + ".json")
        _assert_literature_cache_path(read_path, path.parent)
        read_path.parent.mkdir(parents=True, exist_ok=True)
        reading_receipt = {key: value for key, value in result.items() if key != "text"}
        reading_receipt["excerpt_sha256"] = hashlib.sha256(
            excerpt.encode("utf-8")
        ).hexdigest()
        with read_path.open("x", encoding="utf-8") as handle:
            json.dump(reading_receipt, handle, ensure_ascii=False, indent=2)
        result["reading_receipt_path"] = str(read_path)
        return _ok(result)
    except Exception as exc:  # noqa: BLE001
        return _err("Article text read rejected: " + type(exc).__name__)


@tool(parse_docstring=True)
def lit_distill(
    source_id: str,
    entry_type: str,
    title: str,
    content: dict[str, Any],
    binding_id: str = "",
    agent: str = "",
    confidence: str = "low",
    config: RunnableConfig = None,
) -> str:
    """Distill a cached literature source into a candidate knowledge entry.

    Anti-hallucination contract: every evidence-bearing content field must be
    ``{"text": ..., "quote": ..., "location": ...}`` where ``quote`` is a
    verbatim passage (<=40 words) that hits the cached source text; fields
    without textual support must be ``"evidence_gap"``. Quotes that do not
    hit are rejected (``quote_not_grounded``). A prior ``lit_bind_task`` call
    is mandatory; idempotency is enforced per family, evidence revision and normalized
    focus. Single-source abstract distillation defaults to low confidence and
    cannot exceed medium. ``source_ref`` is auto-filled from DOI/URL.

    Args:
        source_id: Cached source id (from ``lit_search``).
        entry_type: Entry type (concept/mechanism/data_source/
            experiment_paradigm/hypothesis_template/finding/counterexample/lesson).
        title: One-sentence title for the distilled entry.
        content: Mapping of content fields to evidence objects or
            ``"evidence_gap"``.
        binding_id: Binding id returned by ``lit_bind_task``; active binding is
            used when omitted in the same runtime thread.
        agent: Distilling agent name.
        confidence: medium/low (default low); high is rejected.

    Returns:
        JSON string with the new candidate entry id and verified quote count.
    """
    try:
        selected_id = binding_id or _ACTIVE_DISTILL_BINDINGS.get(
            _binding_context_key(config), ""
        )
        binding = _DISTILL_BINDINGS.get(_binding_key(selected_id))
        if not binding:
            raise ValueError(
                "No bound literature task. Call lit_bind_task first and pass its binding_id."
            )
        ctx_agent, ctx_run_id = _run_context(config)
        return _ok(
            literature.distill_literature(
                _get_store(),
                source_id,
                entry_type,
                title,
                content,
                focus=str(binding["distill_focus"]),
                research_question=str(binding["research_question"]),
                research_request_sha256=selected_id,
                run_id=str(binding.get("run_id") or ctx_run_id),
                agent=agent or ctx_agent,
                confidence=confidence,
            )
        )
    except Exception as exc:  # noqa: BLE001
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_benchmark_lookup(
    query: str = "",
    dataset: str = "",
    task: str = "",
    domain: str = "",
    limit: int = 6,
) -> str:
    """Look up registered published benchmarks, Tier-1/Tier-2 SOTA baselines, and known pitfalls.

    Use before designing an experiment or auditing results so you never compare
    only against weak internal baselines when stronger published references exist.

    Args:
        query: Free-text keywords (dataset, task, metric, or model names).
        dataset: Optional dataset filter (e.g. 'JW-FD_V2', 'SWAN-SF', 'SuryaBench').
        task: Optional task filter (e.g. '>=M1.0 24h', '>=X1.0 24h').
        domain: Optional domain filter ('flare_forecast', 'cycle26_prediction').
        limit: Maximum number of benchmark records to return (1-25, default 6).

    Returns:
        JSON string containing structured Tier-1/Tier-2 baselines, split rules,
        source citations, and known pitfalls.
    """
    try:
        return _ok(
            benchmarks.lookup_benchmarks(
                store=_get_store(),
                query=query,
                dataset=dataset,
                task=task,
                domain=domain,
                limit=limit,
            )
        )
    except Exception as exc:
        return _err(str(exc))


@tool(parse_docstring=True)
def kb_benchmark_audit(
    dataset: str,
    task: str = "",
    reported_metrics: dict[str, float] | None = None,
    declared_baselines: list[str] | None = None,
    split_protocol: str = "",
    input_modality: str = "",
    claim_text: str = "",
) -> str:
    """Audit reported metrics, baselines, and claim wording against registered SOTA benchmarks.

    Deterministically flags missing Tier-1/Tier-2 baselines, weak-baseline traps
    (such as claiming SOTA by beating only a frozen tiny backbone linear probe),
    split/modality mismatches, and overclaims.

    Args:
        dataset: Target benchmark dataset name (e.g. 'JW-FD_V2', 'SWAN-SF', 'SuryaBench').
        task: Task/threshold identifier (e.g. '>=M1.0 24h').
        reported_metrics: Mapping of metric names to numeric values (e.g. {'tss': 0.6032, 'roc_auc': 0.8874}).
        declared_baselines: List of baseline model names actually evaluated in the experiment.
        split_protocol: Split protocol used by the experiment (e.g. 'chronological year-forward').
        input_modality: Input data modality/fidelity used (e.g. 'MP4-decoded 224px JPEG').
        claim_text: Draft headline claim to check for overstatement.

    Returns:
        JSON verdict ('pass' | 'downgrade_required' | 'protocol_mismatch_warning'
        | 'unregistered_benchmark') with metric gaps, warnings, and wording caps.
    """
    try:
        return _ok(
            benchmarks.audit_claim_against_benchmarks(
                store=_get_store(),
                dataset=dataset,
                task=task,
                reported_metrics=reported_metrics,
                declared_baselines=declared_baselines,
                split_protocol=split_protocol,
                input_modality=input_modality,
                claim_text=claim_text,
            )
        )
    except Exception as exc:
        return _err(str(exc))


KB_TOOLS = [
    kb_search,
    kb_context,
    kb_read,
    kb_propose,
    kb_record_reproduction,
    kb_promote,
    kb_deprecate,
    kb_conflicts,
    kb_adjudicate_conflict,
    kb_log,
    kb_growth,
    kb_import,
    kb_caliber_change,
    lit_feed_catalog,
    lit_feed_sync,
    lit_delta_list,
    lit_bind_task,
    lit_bundle_build,
    lit_bundle_read,
    lit_search,
    lit_fetch,
    lit_fetch_full_text,
    lit_read_full_text,
    lit_distill,
    lit_impact_record,
    lit_patch_propose,
]

KB_READONLY_TOOLS = [
    kb_query,
    kb_context,
    kb_read,
    kb_benchmark_lookup,
    kb_benchmark_audit,
    lit_bundle_build,
    lit_bundle_read,
]
KB_INSPECTION_TOOLS = [
    kb_query,
    kb_context,
    kb_read,
    kb_benchmark_lookup,
    kb_benchmark_audit,
    lit_bundle_read,
]
KB_LITERATURE_TOOLS = [
    lit_bind_task,
    lit_search,
    lit_fetch,
    lit_fetch_full_text,
    lit_read_full_text,
    lit_bundle_build,
    lit_bundle_read,
]
KB_CONTEXT_TOOLS = [
    kb_context,
    kb_log,
]
# Sandbox execution of executable knowledge objects. Read-only for the
# caller: runs touch no knowledge rows and open no promotion path, so the
# critic-agent gets this bundle without the propose/caliber write tools.
KB_EXEC_TOOLS = [
    kb_probe_run,
    kb_probe_self_test,
    kb_benchmark_run,
    kb_repro_check,
    kb_caliber_log,
]

register_tool_bundle("knowledge-base", KB_TOOLS)
register_tool_bundle(
    "knowledge-exec",
    KB_EXEC_TOOLS,
)
register_tool_bundle(
    "knowledge-base-readonly",
    KB_READONLY_TOOLS,
    include_in_main=False,
)
register_tool_bundle(
    "knowledge-base-inspection",
    KB_INSPECTION_TOOLS,
    include_in_main=False,
)
register_tool_bundle(
    "knowledge-base-literature",
    KB_LITERATURE_TOOLS,
    include_in_main=False,
)
register_tool_bundle(
    "knowledge-base-context",
    KB_CONTEXT_TOOLS,
    include_in_main=False,
)

__all__ = [
    "KB_CONTEXT_TOOLS",
    "KB_EXEC_TOOLS",
    "KB_INSPECTION_TOOLS",
    "KB_LITERATURE_TOOLS",
    "KB_READONLY_TOOLS",
    "KB_TOOLS",
] + [
    t.name
    for t in (
        *KB_TOOLS,
        *KB_READONLY_TOOLS,
        *KB_INSPECTION_TOOLS,
        *KB_CONTEXT_TOOLS,
        *KB_EXEC_TOOLS,
    )
]
