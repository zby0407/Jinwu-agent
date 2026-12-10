"""Framework-independent research handoff helpers for Codex lifecycle hooks."""

from __future__ import annotations

import json
import re
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import TYPE_CHECKING, Any

if TYPE_CHECKING:
    from jw.orchestration.review_store import ResearchReviewStore


_CANONICAL_CHECKPOINT_DIRECTIVE = {
    "planning": (
        "This is an explicit publication request and requires a frozen "
        "research-plan-v1 artifact. Call research_planner_get_brief first. For a "
        "fresh quantitative or observational plan, call "
        "research_planner_create_empirical_plan once: supply the question-specific "
        "scope, subquestions, evidence gaps, dataset needs, stage methods, and "
        "evaluation focus; the host supplies only the standard reviewed route and "
        "lifecycle fields. Use research_planner_submit_complete_draft only when the "
        "task is not an empirical full-route study. Resume a previously interrupted "
        "partial draft from draft_checkpoint.next_section with "
        "research_planner_update_draft. Once all sections exist, use "
        "research_planner_apply_revision_patch for every small cross-section repair. "
        "For a large repair, stage replacements with "
        "research_planner_stage_revision_section and atomically finish with "
        "research_planner_commit_revision_candidate; never rewrite active complete "
        "sections sequentially. A successful compact or complete submission already "
        "performed full validation; after plan_ready call "
        "research_planner_freeze_plan before returning. Missing data must be "
        "recorded as a gap or stop condition, never used to skip freezing. Return "
        "the real planner/runs/<run_id>/research_plan.json path. The first bound "
        "request is immutable. A full empirical research_route must use an explicit "
        "data -> hypothesis_generation -> experiment_design -> experiment_result -> "
        "hypothesis_update dependency path; never collapse experiment_design into "
        "experiment or experiment_result. If a planner tool returns must_stop=true, stop the "
        "specialist attempt immediately and preserve its saved checkpoint."
    ),
    "data": (
        "The Supervisor has already called solar_data_open_context exactly once; "
        "do not open or rediscover the context again. Use only the supplied "
        "deterministic_data_context eligible_inputs. If it reports "
        "input_missing/must_stop, return that hash-bound blocker immediately "
        "without guessing paths. If produced_data_receipt_ref is present, that "
        "Supervisor-derived receipt is the canonical bounded Data result: inspect "
        "its stated status and return the exact receipt path without making "
        "another tool call or inventing missing observations. Otherwise persist "
        "the inspected dataset semantics and transformations in the task-local "
        "data session or receipts/datasets; return exact paths and hashes. Prose "
        "without a canonical data artifact cannot enter review."
    ),
    "hypothesis": (
        "Persist the complete candidate set with scientific_hypothesis_update_draft "
        "and call scientific_hypothesis_get_draft to obtain the current candidate "
        "pool and review guide. Then call scientific_hypothesis_review_tail and "
        "repair any reported violation against the live draft. Only after that "
        "review is current, call scientific_hypothesis_checkpoint_draft. Finish "
        "with scientific_hypothesis_get_draft so the checkpoint, its evidence "
        "binding, and the current tail review are persisted together in "
        "work/scientific_hypothesis_state.json as the canonical review source."
    ),
    "experiment_design": (
        "Validate and persist automatic-experiment-design-v1 under the exact run; "
        "stop before execution and return experiment/runs/<run_id>/design.json. "
        "For an Evidence revision (phase experiment_design_revision_from_experiment_design), "
        "call automatic_experiment_bind_request first. The service inherits the prior "
        "validated request and creates one immutable revision run. Capture its returned "
        "run_id and use the returned run_id for every subsequent experiment tool call. "
        "If binding reports RESEARCH_EXPERIMENT_SCOPE_ALREADY_BOUND, resume the run_id "
        "in that response. Inspect that revision run's inputs before creating or "
        "validating its replacement design. Never write to or validate against an "
        "earlier design run. "
        "Bind input_refs to the accepted upstream data artifact's produced files "
        "(e.g. work/solar_data/solar_precursor_cycle_features.csv and receipts "
        "under receipts/datasets/), not to the planning artifact's originally "
        "declared source paths, which are provenance records rather than "
        "task-local readable inputs."
        " When the design tests a registered hypothesis, predeclare a typed "
        "result item named hypothesis_relation with one of supports, opposes, "
        "null_result, or uncertain. Its decision rule must combine the planned "
        "effect interval, genuine out-of-sample comparison, metric agreement, "
        "influence analysis, and independent-sample adequacy."
        " Predictive or interaction designs must also predeclare the applicable "
        "diagnostics from primary_interval_low, primary_interval_high, "
        "candidate_mae, baseline_mae, candidate_rmse, baseline_rmse, "
        "out_of_sample_complete, leave_one_unit_direction_stable, "
        "independent_sample_adequate, and influential_unit_changes_conclusion."
        " After design_invalid, repair and resubmit under the same run_id; never "
        "bind a fresh run to change the preregistered sample or analysis rules. "
        "If the validation response says must_stop=true, stop immediately and "
        "preserve the run."
    ),
    "experiment_result": (
        "Execute only the accepted design, verify the real result, and finalize the "
        "run. Return experiment/runs/<run_id>/record.json and report.md; a plan or "
        "unverified preview is not an experiment result.\n"
        "For experiment_result, resume the exact accepted run_id supplied first in "
        "accepted_upstream. Do not bind a new request or create a fresh run: the "
        "accepted run already contains the reviewed "
        "request, staged input snapshot, and design. Do not call "
        "automatic_experiment_create_single_stage_design or "
        "automatic_experiment_validate_design in this phase.\n"
        "If inspect_inputs or finalize reports a terminal state, return the existing "
        "record.json and report.md immediately; do not prepare, execute, verify, bind, "
        "redesign, or finalize again after that terminal response.\n"
        "The run wall budget is short and every rejected prepare_attempt burns it, so "
        "submit worker code that passes CodePolicy on the first attempt: define "
        "run_experiment(context) and return one automatic-experiment-worker-result-v1 "
        "object with exactly the fields schema_version, execution_completed, "
        "measurements, result_items, artifacts, warnings, endpoint_results, "
        "scientific_payload. Never import os or any module outside the advertised "
        "sandbox; derive every file path from context['input_path_by_id'], "
        "context['input_files'][...][index], context['artifact_path_by_id'], or "
        "context['output_dir'] joined with the / operator (they are pathlib.Path "
        "objects), never from string literals or os.path. Each measurement and "
        "result_item must carry name/id, value, unit, role (primary|secondary|"
        "diagnostic), and source_artifact (an exact artifact-path string literal, "
        "a module-level or function-local string constant assigned that literal, "
        "or null; no computed path). Call prepare_attempt once with files as a JSON "
        "array. measurement values must be finite numeric values; never emit null, "
        "NaN, infinity, or a sentinel for an unavailable measurement. If a planned "
        "quantity is unavailable, preserve that fact in a typed result or warning "
        "and repair the parser or design instead of populating the measurement with "
        "a placeholder. In scientific_payload, estimate must be a finite number or null; "
        "interval and equivalence_bounds must each be [low, high] or null; "
        "sensitivity must be text or null; "
        "uncertainty_reasons must be an array of strings. Do not put explanatory "
        "prose into numeric or array fields. Then "
        "call execute_attempt on the attempt id that prepare returned; do "
        "not re-prepare after a successful prepare, and do not call execute before a "
        "prepare succeeds. Before automatic_experiment_prepare_attempt, call "
        "automatic_experiment_inspect_inputs once for the accepted run and copy the "
        "already-snapshotted response's required_worker_outputs exactly. Use its exact "
        "measurement names, result ids, endpoint ids, artifact paths, and JSON "
        "traceability keys; do not infer or rename them from prose. Inspect the "
        "actual raw delimiter and header of every declared input before authoring "
        "its parser, and add parser self-checks against factual anchors in the "
        "accepted upstream inventory. A non-empty source that yields zero relevant "
        "rows, a parser result that contradicts the accepted upstream inventory, or "
        "a required text result whose value is empty is a technical failure: raise "
        "it before emitting a scientific result. Every text-valued result_item must "
        "contain non-empty text. Inventory anchors validate the parser but never "
        "replace computation from the immutable raw inputs."
        " For a hypothesis test, return the predeclared hypothesis_relation "
        "result item from the computed decision rule; never choose its value to "
        "preserve the incoming hypothesis."
    ),
}


def _bound_research_question(store: ResearchReviewStore) -> str:
    """Return the exact task-bound user question for producer dispatch."""

    try:
        payload = json.loads((store.workspace_root / "task.json").read_text("utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError):
        return ""
    question = (
        payload.get("research_question") if isinstance(payload, Mapping) else None
    )
    return question.strip() if isinstance(question, str) else ""


def _upstream_context(store: ResearchReviewStore, stage: str) -> str:
    rows: list[dict[str, Any]] = []
    for artifact in store.accepted_artifacts():
        if artifact["stage"] == stage:
            continue
        verdict = store.matching_verdict(
            artifact["stage"], [store.artifact_ref(artifact)]
        )
        rows.append(
            {
                "artifact_id": artifact["artifact_id"],
                "stage": artifact["stage"],
                "version": artifact["version"],
                "artifact_sha256": artifact["artifact_sha256"],
                "payload": artifact["payload"],
                "limitations": artifact["limitations"],
                "review_decision": verdict["decision"] if verdict else None,
                "accepted_claims": verdict["accepted_claims"] if verdict else [],
                "carry_forward_limits": (
                    verdict["carry_forward_limits"] if verdict else []
                ),
                "interpretation": (
                    "The upstream artifact and its data/provenance boundary were "
                    "accepted. Preserve the carried limits. Do not describe it as "
                    "absent, unreviewed, or requiring regeneration. Acceptance does "
                    "not establish predictive skill or causal support for this stage."
                ),
            }
        )
    if stage == "experiment_result":
        design_artifact = None
        for artifact in store.accepted_artifacts():
            if artifact["stage"] == "experiment_design":
                design_artifact = artifact
                break
        if design_artifact is not None:
            payload = design_artifact.get("payload") or {}
            run_id = None
            for source_ref in payload.get("canonical_source_refs") or []:
                if not isinstance(source_ref, str):
                    continue
                match = re.fullmatch(
                    r"experiment/runs/([^/]+)/design\.json", source_ref
                )
                if match is not None:
                    run_id = match.group(1)
                    break
            producer_result = payload.get("producer_result", "")
            if run_id is None and isinstance(producer_result, str):
                match = re.search(
                    r"\b(question_[a-f0-9]+-[0-9]+T[0-9]+Z-[a-f0-9]+)\b",
                    producer_result,
                )
                if match is not None:
                    run_id = match.group(1)
            if run_id is not None:
                rows.insert(
                    0,
                    {
                        "artifact_id": "experiment_design-run-id",
                        "stage": "experiment_design",
                        "version": design_artifact["version"],
                        "artifact_sha256": design_artifact["artifact_sha256"],
                        "payload": {"run_id": run_id},
                        "limitations": [],
                        "instruction": (
                            "Resume this exact accepted run. Do not bind or create "
                            "another experiment run."
                        ),
                    },
                )
    encoded = json.dumps(rows, ensure_ascii=False)
    return encoded[:30_000]


def _open_data_context_preflight(
    config: object,
    *,
    route_kind: str,
    analysis_protocol: str = "none",
) -> dict[str, Any]:
    """Refresh task-bound project inputs and open the canonical Data context.

    The tool is idempotent by content hash. Running it at the orchestration
    boundary prevents a provider from returning prose before performing the
    mandatory first data action.
    """

    from jw.research_protocols import (
        SILSO_CYCLE_MORPHOLOGY_PROTOCOL,
        SILSO_CYCLE_REPRODUCTION_PROTOCOL,
        SOLAR_CYCLE_26_FORECAST_BACKTEST_PROTOCOL,
        SOLAR_CYCLE_26_READINESS_PROTOCOL,
        SOLAR_POLAR_PRECURSOR_PROTOCOL,
        required_dataset_ids_for_protocol,
    )
    from jw.tools.solar_feature import (
        _eligible_input_records,
        open_bounded_solar_data_context,
        solar_data_open_context,
    )
    from jw.workspaces import binding_from_config, ensure_thread_workspace

    binding = binding_from_config(config)  # type: ignore[arg-type]
    if binding is not None and not binding.legacy:
        ensure_thread_workspace(
            binding.thread_id,
            binding.base_workspace,
            project_id=binding.project_id,
        )

    def open_context() -> dict[str, Any]:
        if route_kind == "full":
            raw = solar_data_open_context.func(
                analysis_protocol=analysis_protocol, config=config
            )
            opened = json.loads(raw)
        else:
            opened = open_bounded_solar_data_context(
                config, analysis_protocol=analysis_protocol
            )
        if not isinstance(opened, dict):
            raise RuntimeError("solar_data_open_context returned a non-object payload")
        return opened

    supported_protocols = {
        SILSO_CYCLE_REPRODUCTION_PROTOCOL,
        SILSO_CYCLE_MORPHOLOGY_PROTOCOL,
        SOLAR_CYCLE_26_READINESS_PROTOCOL,
        SOLAR_CYCLE_26_FORECAST_BACKTEST_PROTOCOL,
        SOLAR_POLAR_PRECURSOR_PROTOCOL,
    }
    if (
        binding is not None
        and not binding.legacy
        and analysis_protocol in supported_protocols
    ):
        available_ids = {
            str(item.get("dataset_id"))
            for item in _eligible_input_records(config)  # type: ignore[arg-type]
            if isinstance(item.get("dataset_id"), str)
        }
        missing_ids = [
            dataset_id
            for dataset_id in required_dataset_ids_for_protocol(analysis_protocol)
            if dataset_id not in available_ids
        ]
        if missing_ids:
            from jw.solar_data_catalog import acquire_authoritative_solar_data

            try:
                acquire_authoritative_solar_data(
                    binding.base_workspace,
                    project_id=binding.project_id,
                    dataset_ids=missing_ids,
                )
            except (OSError, ValueError, RuntimeError) as exc:
                detail = " ".join(str(exc).split())[:500]
                raise RuntimeError(
                    "authoritative solar data acquisition failed before Data dispatch: "
                    f"{detail}"
                ) from exc
            ensure_thread_workspace(
                binding.thread_id,
                binding.base_workspace,
                project_id=binding.project_id,
            )
    payload = open_context()
    if not isinstance(payload, dict):
        raise RuntimeError("solar_data_open_context returned a non-object payload")
    if payload.get("status") == "error":
        raise RuntimeError(
            str(payload.get("error_message") or "solar data context preflight failed")
        )
    if payload.get("schema_version") != "solar-data-context-v1":
        raise RuntimeError("solar data context preflight returned an invalid schema")
    return payload


def _data_context_projection(payload: Mapping[str, Any]) -> dict[str, Any]:
    """Return the bounded context fields safe to place in a task description."""

    eligible = payload.get("eligible_inputs")
    return {
        "status": payload.get("status"),
        "context_mode": payload.get("context_mode"),
        "analysis_protocol": payload.get("analysis_protocol"),
        "required_data_product": payload.get("required_data_product"),
        "must_stop": bool(payload.get("must_stop")),
        "receipt_ref": payload.get("receipt_ref"),
        "context_sha256": payload.get("context_sha256"),
        "required_dataset_ids": payload.get("required_dataset_ids", []),
        "missing_required_dataset_ids": payload.get("missing_required_dataset_ids", []),
        "eligible_inputs": eligible if isinstance(eligible, list) else [],
        "instruction": payload.get("instruction"),
        "produced_data_receipt_ref": payload.get("produced_data_receipt_ref"),
    }


_PORTFOLIO_RANKING_CAPSULE_FIELDS = (
    "scientific_support",
    "research_priority",
    "strongest_null",
    "next_experiment",
    "release_boundary",
)


_PORTFOLIO_RANKING_CONSUMER_STAGES = {
    "experiment_design",
    "integration",
    "final_release",
}


_PORTFOLIO_RANKING_PATHS = (
    "work/research_quality/hypothesis_portfolio_ranking.json",
    "work/scientific_hypothesis_state.json",
    "work/scientific_hypothesis_checkpoint.json",
)


def _minimal_portfolio_ranking_capsule(
    payload: Mapping[str, Any],
) -> dict[str, Any]:
    """Keep only the five fields consumed after Hypothesis."""

    missing = [
        field for field in _PORTFOLIO_RANKING_CAPSULE_FIELDS if field not in payload
    ]
    if missing:
        raise ValueError(
            "portfolio ranking capsule is missing required fields: "
            + ", ".join(missing)
        )
    return {field: payload[field] for field in _PORTFOLIO_RANKING_CAPSULE_FIELDS}


def _portfolio_ranking_capsule_projection(
    ranking: Mapping[str, Any],
) -> dict[str, Any]:
    """Project a validated portfolio-ranking-v2 result into a small A2A capsule."""

    if all(field in ranking for field in _PORTFOLIO_RANKING_CAPSULE_FIELDS):
        return _minimal_portfolio_ranking_capsule(ranking)

    if ranking.get("schema_version") != "scientific-hypothesis-portfolio-ranking-v2":
        raise ValueError(
            "persisted portfolio ranking has an unsupported schema_version"
        )
    ranked_hypotheses = ranking.get("ranked_hypotheses")
    selected_next_experiment = ranking.get("selected_next_experiment")
    if not isinstance(ranked_hypotheses, list) or not isinstance(
        selected_next_experiment, Mapping
    ):
        raise ValueError(
            "persisted portfolio ranking must contain ranked_hypotheses and "
            "selected_next_experiment"
        )
    if not ranked_hypotheses or not all(
        isinstance(row, Mapping) for row in ranked_hypotheses
    ):
        raise ValueError("persisted ranked_hypotheses must be a non-empty object list")

    rows = [dict(row) for row in ranked_hypotheses]
    hypothesis_groups = ranking.get("hypothesis_groups")
    normalized_statements = (
        {
            str(group.get("hypothesis_id") or ""): str(
                group.get("normalized_statement") or ""
            )
            for group in hypothesis_groups
            if isinstance(group, Mapping)
        }
        if isinstance(hypothesis_groups, list)
        else {}
    )

    def ordered(rank_key: str) -> list[dict[str, Any]]:
        try:
            return sorted(rows, key=lambda row: int(row[rank_key]))
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(
                f"persisted portfolio ranking has an invalid {rank_key}"
            ) from exc

    support_rows = ordered("support_rank")
    priority_rows = ordered("research_priority_rank")

    def bounded_forecast_receipt_ref(value: object) -> str | None:
        if not isinstance(value, str):
            return None
        normalized = value.strip().replace("\\", "/")
        path = Path(normalized)
        if (
            not normalized.startswith("experiment/runs/")
            or path.is_absolute()
            or ".." in path.parts
            or path.name != "forecast_experiment_receipt.json"
        ):
            return None
        return normalized

    def ranked_axis(
        ordered_rows: Sequence[Mapping[str, Any]],
        *,
        rank_key: str,
        value_key: str,
    ) -> list[dict[str, Any]]:
        projected: list[dict[str, Any]] = []
        for row in ordered_rows:
            value = row.get(value_key)
            if not isinstance(value, Mapping):
                raise ValueError(
                    f"persisted portfolio ranking has an invalid {value_key}"
                )
            projected.append(
                {
                    "hypothesis_id": row.get("hypothesis_id"),
                    "claim": normalized_statements.get(
                        str(row.get("hypothesis_id") or ""), ""
                    ),
                    "claim_type": row.get("claim_type"),
                    "evidence_status": row.get("current_evidence_status"),
                    "rank": row.get(rank_key),
                    "level": value.get("level"),
                    "rationale": value.get("rationale"),
                    "supporting_evidence": row.get("support_evidence", []),
                    "opposing_evidence": row.get("opposing_evidence", []),
                    "uncertainty": {
                        "effect": row.get("effect_uncertainty"),
                        "sensitivity": row.get("sensitivity"),
                        "limitations": row.get("key_limitations", []),
                    },
                    "falsifiability": row.get("falsifiability"),
                    "portfolio_role": row.get("portfolio_role", "challenger"),
                    "portfolio_status": row.get("portfolio_status", "challenger_pool"),
                    "forecast_origin": row.get("forecast_origin", "not_applicable"),
                    "forecast_receipt_ref": bounded_forecast_receipt_ref(
                        row.get("forecast_receipt_ref")
                    ),
                }
            )
        return projected

    return _minimal_portfolio_ranking_capsule(
        {
            "scientific_support": ranked_axis(
                support_rows,
                rank_key="support_rank",
                value_key="scientific_support",
            ),
            "research_priority": ranked_axis(
                priority_rows,
                rank_key="research_priority_rank",
                value_key="research_priority",
            ),
            "strongest_null": [
                {
                    "hypothesis_id": row.get("hypothesis_id"),
                    "statement": row.get("strongest_null_hypothesis"),
                }
                for row in support_rows
            ],
            "next_experiment": dict(selected_next_experiment),
            "release_boundary": [
                {
                    "hypothesis_id": row.get("hypothesis_id"),
                    "boundary": row.get("release_boundary"),
                }
                for row in support_rows
            ],
        }
    )


def _load_portfolio_ranking_capsule(
    workspace_root: Path, stage: str
) -> dict[str, Any] | None:
    """Load the persisted Hypothesis ranking for its downstream consumers."""

    if stage not in _PORTFOLIO_RANKING_CONSUMER_STAGES:
        return None
    for relative_path in _PORTFOLIO_RANKING_PATHS:
        path = workspace_root / relative_path
        if not path.is_file():
            continue
        payload = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(payload, Mapping):
            raise ValueError(f"{relative_path} must contain a JSON object")
        if relative_path.endswith("scientific_hypothesis_state.json"):
            tail_review = payload.get("tail_review")
            if not isinstance(tail_review, Mapping):
                continue
            if payload.get(
                "portfolio_ranking_candidate_pool_sha256"
            ) != tail_review.get("selected_candidate_pool_sha256") or payload.get(
                "portfolio_ranking_evidence_sha256"
            ) != tail_review.get("evidence_sha256"):
                continue
        ranking = payload.get("portfolio_ranking")
        if ranking is None and relative_path.endswith(
            "hypothesis_portfolio_ranking.json"
        ):
            ranking = payload
        if ranking is None:
            continue
        if not isinstance(ranking, Mapping):
            raise ValueError(f"{relative_path}.portfolio_ranking must be an object")
        return _portfolio_ranking_capsule_projection(ranking)
    return None
