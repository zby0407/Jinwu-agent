"""Deterministic research routing policy.

This module owns route taxonomy, fallback classification, continuation recovery,
and protocol specialization. ``ResearchRouterMiddleware`` is only the model-loop
adapter that invokes and enforces this policy.
"""

from __future__ import annotations

import hashlib
import re
from collections.abc import Mapping, Sequence
from typing import Any, Literal

from langchain_core.messages import HumanMessage, ToolMessage

from jw.research_protocols import (
    B1_FLARE_CASE_PROTOCOL,
    SILSO_CYCLE_ASSOCIATIONS_PROTOCOL,
    SILSO_CYCLE_DESCRIPTIVE_PROTOCOL,
    SILSO_CYCLE_MORPHOLOGY_PROTOCOL,
    SILSO_CYCLE_PHASE_PROTOCOL,
    SILSO_CYCLE_REPRODUCTION_PROTOCOL,
    SILSO_CYCLE_SENSITIVITY_PROTOCOL,
    SILSO_GNBB2_ANNUAL_PROTOCOL,
    SOLAR_CYCLE_26_FORECAST_BACKTEST_PROTOCOL,
    SOLAR_CYCLE_26_READINESS_PROTOCOL,
    SOLAR_POLAR_PRECURSOR_PROTOCOL,
    detect_analysis_protocol,
    is_literature_only_request,
    routing_request_text,
)

ResearchMode = Literal["fast_answer", "verified_analysis", "full_research"]


SourceMode = Literal["none", "local", "external", "mixed"]


TaskIntent = Literal[
    "general",
    "data_integration",
    "research_planning",
    "data_preparation",
    "hypothesis_generation",
    "hypothesis_comparison",
    "hypothesis_update",
    "experiment_design",
    "experiment_run",
]


RequiredSpecialist = Literal[
    "none",
    "scientific-data",
    "solar-planner",
    "solar-data",
    "solar-hypothesis",
    "solar-experiment",
]


_ROUTE_SCHEMA: dict[str, Any] = {
    "title": "ResearchRoute",
    "description": "Select the smallest sufficient research workflow.",
    "type": "object",
    "properties": {
        "mode": {
            "type": "string",
            "enum": ["fast_answer", "verified_analysis", "full_research"],
            "description": (
                "fast_answer for stable conversational or conceptual answers; "
                "verified_analysis when claims depend on files, sources, data, "
                "or computation; full_research only for an end-to-end research "
                "deliverable spanning planning, hypotheses, experiments, and report."
            ),
        },
        "source_mode": {
            "type": "string",
            "enum": ["none", "local", "external", "mixed"],
            "description": (
                "Where evidence must come from. local means user/workspace files; "
                "external means literature or official online sources; mixed means both."
            ),
        },
        "needs_computation": {
            "type": "boolean",
            "description": (
                "Whether answering requires executing a calculation, model, "
                "transformation, statistical test, or reproducible code."
            ),
        },
        "task_intent": {
            "type": "string",
            "enum": [
                "general",
                "data_integration",
                "research_planning",
                "data_preparation",
                "hypothesis_generation",
                "hypothesis_comparison",
                "hypothesis_update",
                "experiment_design",
                "experiment_run",
            ],
            "description": (
                "The bounded professional intent for planning, data, hypotheses, "
                "or experiment design/execution; otherwise select general."
            ),
        },
        "required_specialist": {
            "type": "string",
            "enum": [
                "none",
                "scientific-data",
                "solar-planner",
                "solar-data",
                "solar-hypothesis",
                "solar-experiment",
            ],
            "description": (
                "The specialist matching the bounded intent. Use none for general "
                "requests and full_research, whose graph owns its stages."
            ),
        },
        "reason": {
            "type": "string",
            "description": "One short operational reason for the selected mode.",
        },
    },
    "required": [
        "mode",
        "source_mode",
        "needs_computation",
        "task_intent",
        "required_specialist",
        "reason",
    ],
    "additionalProperties": False,
}


_ROUTER_PROMPT = """You are the routing node for a scientific research assistant.
Choose the smallest workflow that can truthfully satisfy the latest user request.

Routes:
- fast_answer: stable conceptual explanation, conversation, editing, or a simple
  answer that does not depend on checking a source, local file, dataset, current
  fact, or calculation.
- verified_analysis: any bounded task whose answer depends on inspecting local
  files, retrieving an official/literature source, reading data, or executing a
  reproducible calculation. Difficulty alone does not make it full research.
- full_research: only an explicitly end-to-end research deliverable, or a request
  that genuinely requires the complete chain of research brief/planning,
  competing hypotheses, experiment/validation, and final research report.

Professional intents:
- data_integration: find, download, parse and merge scientific data from multiple
  sources into reusable tables with provenance and quality checks. Use the
  scientific-data specialist, including solar observations such as SILSO and
  NOAA monthly series. This route can begin without preloaded files. It is not
  the solar-data research stage, which consumes already bound research inputs.
- research_planning: produce or revise a bounded research plan.
- data_preparation: inspect, clean, align, or feature-engineer a bounded dataset.
  solar-data is only the producer stage for an already bound solar research
  workflow. Cross-domain source acquisition/verification and report feedback
  requiring new scientific verification remain scientific-data/data_integration. Use earlier
  user context to resolve references, while the current request takes precedence;
  pure copying/saving, path correction, formatting, or exact edits to an existing
  text artifact using supplied editorial decisions are general, even when the
  artifact discusses research. Do not re-delegate scientific research for such
  mechanical file operations, and never route them to solar-data.
- hypothesis_generation: generate or formulate scientific hypotheses.
- hypothesis_comparison: compare, rank, or review competing hypotheses.
- hypothesis_update: revise or update hypotheses using new evidence.
- experiment_design: design a bounded experiment without claiming execution.
- experiment_run: execute or resume a bounded accepted experiment.
Each is a bounded verified_analysis request with its matching specialist.
Conceptual hypothesis generation remains bounded.  A hypothesis question that
asks the system to decide an empirical relation from observations, data, a
prediction test, or a reproducible calculation requires full_research even when
the user does not know or name the internal stages.  Use task_intent=general and
required_specialist=none for full_research because that route owns its fixed
specialist graph.

Classify the actual evidence dependency, not the phrasing style. A short question
about a named dataset is verified_analysis. A long conceptual explanation may
still be fast_answer. If the user requests local and external evidence, choose
source_mode=mixed. Set needs_computation only when code or calculation is part of
the requested result."""


_FULL_RESEARCH_STAGES = (
    "solar-planner",
    "solar-data",
    "solar-hypothesis",
    "solar-experiment",
    "solar-evidence",
)


_RECEIPT_SPECIALISTS = set(_FULL_RESEARCH_STAGES)


_BOUNDED_STAGE_BY_SPECIALIST_INTENT = {
    ("solar-planner", "research_planning"): "planning",
    ("solar-data", "data_preparation"): "data",
    ("solar-hypothesis", "hypothesis_generation"): "hypothesis",
    ("solar-hypothesis", "hypothesis_comparison"): "hypothesis",
    ("solar-hypothesis", "hypothesis_update"): "hypothesis",
    ("solar-experiment", "experiment_design"): "experiment_design",
    ("solar-experiment", "experiment_run"): "experiment_result",
}


_BOUNDED_ROUTE_BY_STAGE = {
    "planning": ("solar-planner", "research_planning"),
    "data": ("solar-data", "data_preparation"),
    "hypothesis": ("solar-hypothesis", "hypothesis_update"),
    "experiment_design": ("solar-experiment", "experiment_design"),
    "experiment_result": ("solar-experiment", "experiment_run"),
}


_RESEARCH_CONTINUATION_ACTION = re.compile(
    r"(?:继续|恢复|接着|resume|continue)", re.IGNORECASE
)


_TERSE_RESEARCH_CONTINUATION = re.compile(
    r"^\s*(?:继续(?:吧|执行)?|恢复|接着|resume|continue)\s*[。.!\uFF01]?\s*$",
    re.IGNORECASE,
)


_RESEARCH_CONTINUATION_CONTEXT = re.compile(
    r"(?:科研闭环|研究闭环|状态机|审查|返修|独立复核|独立审查|"
    r"next[_ -]?action|research\s+(?:loop|review)|revision|review)",
    re.IGNORECASE,
)


_LOCAL_DISCOVERY_TOOLS = ("ls", "glob")


_LOCAL_READ_TOOLS = ("read_file",)


_EXTERNAL_EVIDENCE_TOOLS = (
    "tavily_search",
    "lit_search",
    "research_planner_search_literature",
    "web_search",
)


_LITERATURE_TOOL_PREFIXES = ("lit_",)


_LITERATURE_ARTIFACT_TOOLS = (
    "literature_sources_list",
    "literature_source_read",
    "literature_report_save",
)


_LITERATURE_ONLY_REASON = (
    "literature-only request takes precedence over topic protocol and data stages"
)


_COMPUTE_TOOLS = ("execute",)


_SOLAR_PRECURSOR_TABLE_TOOL = "prepare_solar_precursor_cycle_table"


_DATA_FALLBACK = re.compile(
    r"(?:数据|文件|表格|本地|workspace|dataset|data|file|csv|tsv|parquet|"
    r"json|fits?|计算|预测|回归|检验|calculate|predict|regression|test)",
    re.IGNORECASE,
)


_SNIA = re.compile(
    r"(?:[i1\N{ROMAN NUMERAL ONE}]a\s*型?\s*超新星|\b(?:type\s+)?ia\s+supernova\w*|\bsn\s+ia\b)",
    re.IGNORECASE,
)
_LIGHT_CURVE = re.compile(r"光变曲线|\blight[\s-]*curves?\b", re.IGNORECASE)
_CONCEPT_ONLY = re.compile(
    r"什么是|是什么|定义|基本概念|简单解释|只(?:想|需|要)?(?:讲|了解)?(?:概念|原理)|"
    r"(?:不用|不需要|无需|不要|不必)[^。；，,;\n]{0,12}(?:数据|查询|查找|联网|检索|观测)|"
    r"\b(?:what (?:is|are)|define|concept(?:ual)? only)\b|"
    r"\b(?:without|no)\s+(?:external\s+)?(?:data|search|lookup)\b",
    re.IGNORECASE,
)


_DOWNSTREAM_STATISTICS_REQUEST = re.compile(
    r"(?:下游统计|统计分析|相关分析|pearson|spearman|bootstrap|留一|"
    r"generate\s+(?:csv|markdown|png)|直接读取上传|已验证.*(?:csv|table))",
    re.IGNORECASE | re.DOTALL,
)


_FULL_FALLBACK = re.compile(
    r"(?:完整研究|完整科研|科研闭环|端到端研究|系统(?:性)?研究|研究包|"
    r"可供[^\n。.!?]{0,16}(?:同行|专家)[^\n。.!?]{0,8}(?:初审|审查)|"
    r"end-to-end research|full research|research package|review-ready research)",
    re.IGNORECASE,
)


_CURRENT_OBSERVATION_HYPOTHESIS = re.compile(
    r"(?=.*(?:当前|目前|最新|现有|current|present|latest))"
    r"(?=.*(?:观测|信号|数据|observation|signal|data))"
    r"(?=.*(?:假设|机制|hypothes|mechanism))"
    r"(?=.*(?:证据|支持|趋势|evidence|support|trend))",
    re.IGNORECASE | re.DOTALL,
)


_NEGATED_FULL_FALLBACK = re.compile(
    r"(?:"
    r"(?:不要|无需|不需要|不必|不用|避免|跳过|禁止|不(?:启动|执行|做|运行|开展|恢复|继续))"
    r"[^，,\n。.!?]{0,20}(?:完整研究|完整科研|科研闭环|研究闭环|端到端研究|系统(?:性)?研究|研究包)"
    r"|(?:no|not|without|skip|avoid|don't|do not)"
    r"(?:\s+[\w'-]+){0,5}\s+(?:full|end-to-end)\s+research"
    r")",
    re.IGNORECASE,
)


_HYPOTHESIS_INTENT_PATTERNS: tuple[tuple[TaskIntent, re.Pattern[str]], ...] = (
    (
        "hypothesis_update",
        re.compile(
            r"(?:"
            r"(?:更新|修订|修改|完善|校准|重估|重排|迭代)[^\n。.!?]{0,24}(?:科学)?假设"
            r"|(?:科学)?假设[^\n。.!?]{0,24}(?:更新|修订|修改|完善|校准|重估|重排|迭代)"
            r"|(?:update|revise|refine|reassess|re-rank|iterate)"
            r"(?:\s+[\w-]+){0,5}\s+hypoth(?:esis|eses)"
            r"|hypoth(?:esis|eses)(?:\s+[\w-]+){0,5}\s+"
            r"(?:update|revision|refinement|reassessment)"
            r")",
            re.IGNORECASE,
        ),
    ),
    (
        "hypothesis_comparison",
        re.compile(
            r"(?:"
            r"(?:比较|对比|排序|评估|评审|审查|筛选|复核)[^\n。.!?]{0,24}(?:科学)?假设"
            r"|(?:科学)?假设[^\n。.!?]{0,24}(?:比较|对比|排序|评估|评审|审查|筛选|复核)"
            r"|(?:compare|rank|evaluate|review|assess)"
            r"(?:\s+[\w-]+){0,5}\s+hypoth(?:esis|eses)"
            r"|hypoth(?:esis|eses)(?:\s+[\w-]+){0,5}\s+"
            r"(?:comparison|ranking|evaluation|review|assessment)"
            r")",
            re.IGNORECASE,
        ),
    ),
    (
        "hypothesis_generation",
        re.compile(
            r"(?:"
            r"(?:生成|形成|提出|构建|制定|设计|列出|撰写)[^\n。.!?]{0,24}(?:科学)?假设"
            r"|(?:科学)?假设[^\n。.!?]{0,24}(?:生成|形成|提出|构建|制定|设计)"
            r"|(?:generate|formulate|propose|develop|create|draft)"
            r"(?:\s+[\w-]+){0,5}\s+hypoth(?:esis|eses)"
            r"|hypoth(?:esis|eses)\s+(?:generation|formulation|development)"
            r")",
            re.IGNORECASE,
        ),
    ),
)


_BOUNDED_FALLBACK_PATTERNS = (
    (
        "research_planning",
        "solar-planner",
        re.compile(
            r"(?:制定|生成|修订|完善).{0,16}(?:研究计划|研究规划|实验路线)",
            re.IGNORECASE,
        ),
    ),
    (
        "data_preparation",
        "solar-data",
        re.compile(
            r"(?:清洗|对齐|准备|构建|提取).{0,16}(?:数据|特征|dataset|features?)",
            re.IGNORECASE,
        ),
    ),
    (
        "experiment_run",
        "solar-experiment",
        re.compile(
            r"(?:运行|执行|重跑|恢复|继续).{0,16}(?:实验|回测|experiment|backtest)",
            re.IGNORECASE,
        ),
    ),
    (
        "experiment_design",
        "solar-experiment",
        re.compile(
            r"(?:设计|制定|审查|完善).{0,16}(?:实验|回测|experiment|backtest)",
            re.IGNORECASE,
        ),
    ),
)


def _message_text(message: object) -> str:
    content = (
        message.get("content", "")
        if isinstance(message, Mapping)
        else getattr(message, "content", "")
    )
    if isinstance(content, str):
        return content
    if isinstance(content, Sequence) and not isinstance(content, (str, bytes)):
        return "\n".join(
            str(part.get("text", "")) if isinstance(part, Mapping) else str(part)
            for part in content
        )
    return str(content)


def _message_role(message: object) -> str:
    if isinstance(message, Mapping):
        return str(message.get("type") or message.get("role") or "")
    return str(getattr(message, "type", "") or getattr(message, "role", ""))


def _latest_human(messages: Sequence[object]) -> tuple[int, object] | None:
    for index in range(len(messages) - 1, -1, -1):
        message = messages[index]
        if isinstance(message, HumanMessage) or _message_role(message) in {
            "human",
            "user",
        }:
            return index, message
    return None


def _turn_key(message: object) -> str:
    message_id = (
        message.get("id")
        if isinstance(message, Mapping)
        else getattr(message, "id", None)
    )
    if isinstance(message_id, str) and message_id:
        return message_id
    return hashlib.sha256(_message_text(message).encode("utf-8")).hexdigest()


def _is_research_continuation_request(text: str) -> bool:
    """Recognize an explicit request to advance the persisted research graph."""
    return bool(
        _RESEARCH_CONTINUATION_ACTION.search(text)
        and _RESEARCH_CONTINUATION_CONTEXT.search(text)
        and not _NEGATED_FULL_FALLBACK.search(text)
    )


def _continuation_route(state: Mapping[str, Any], text: str) -> dict[str, Any] | None:
    """Preserve a v2 workflow route across a terse continuation turn.

    Older checkpoints may already have overwritten their useful route with a
    generic one.  For those only, recover the last explicit graph node from the
    same thread's trace.  Do not read a workspace here: ``before_agent`` may run
    before task-workspace binding, which would risk cross-run state leakage.
    """
    explicit_continuation = _is_research_continuation_request(text)
    terse_continuation = bool(_TERSE_RESEARCH_CONTINUATION.fullmatch(text))
    if not explicit_continuation and not terse_continuation:
        return None
    prior = state.get("research_route")
    if isinstance(prior, Mapping):
        mode = prior.get("mode")
        prior_reason = str(prior.get("reason") or "")
        bounded_stage = _BOUNDED_STAGE_BY_SPECIALIST_INTENT.get(
            (
                str(prior.get("required_specialist")),
                str(prior.get("task_intent")),
            )
        )
        derived_continuation_route = prior_reason.startswith(
            ("recovered ", "explicit continuation ")
        )
        if mode == "full_research" or (
            explicit_continuation
            and bounded_stage is not None
            and not derived_continuation_route
        ):
            resumed = dict(prior)
            resumed["reason"] = "explicit continuation of persisted research graph"
            return resumed

    if not explicit_continuation:
        return None

    messages = list(state.get("messages", []))
    latest = _latest_human(messages)
    history = messages[: latest[0]] if latest is not None else messages
    for message in reversed(history):
        if (
            (
                isinstance(message, HumanMessage)
                or _message_role(message) in {"human", "user"}
            )
            and not _is_research_continuation_request(_message_text(message))
            and _explicit_full_research(_message_text(message))
        ):
            return {
                "mode": "full_research",
                "source_mode": "mixed",
                "needs_computation": True,
                "task_intent": "general",
                "required_specialist": "none",
                "reason": "recovered full research graph from same-thread trace",
            }

    specialist_to_stage = {
        "solar-planner": "planning",
        "solar-data": "data",
        "solar-hypothesis": "hypothesis",
        "solar-experiment": "experiment_result",
    }
    blocked_call_ids = {
        str(
            message.get("tool_call_id")
            if isinstance(message, Mapping)
            else getattr(message, "tool_call_id", "")
        )
        for message in history
        if (isinstance(message, ToolMessage) or _message_role(message) == "tool")
        and _message_text(message).lstrip().startswith("[RESEARCH REVIEW BLOCKED]")
    }
    stage = ""
    for message in reversed(history):
        raw_calls = (
            message.get("tool_calls", [])
            if isinstance(message, Mapping)
            else getattr(message, "tool_calls", [])
        )
        if not isinstance(raw_calls, Sequence) or isinstance(raw_calls, (str, bytes)):
            continue
        for call in reversed(raw_calls):
            if not isinstance(call, Mapping):
                continue
            if str(call.get("id") or "") in blocked_call_ids:
                continue
            if call.get("name") == "research_release_prepare":
                stage = "final_release"
                break
            args = call.get("args")
            if call.get("name") == "task" and isinstance(args, Mapping):
                stage = specialist_to_stage.get(
                    str(args.get("subagent_type") or ""), ""
                )
                if stage:
                    break
        if stage:
            break

    if stage in {"integration", "final_release"}:
        return {
            "mode": "full_research",
            "source_mode": "mixed",
            "needs_computation": True,
            "task_intent": "general",
            "required_specialist": "none",
            "reason": "recovered full research graph from same-thread trace",
        }
    bounded = _BOUNDED_ROUTE_BY_STAGE.get(stage)
    if bounded is None:
        return None
    specialist, intent = bounded
    return {
        "mode": "verified_analysis",
        "source_mode": "local",
        "needs_computation": stage == "experiment_result",
        "task_intent": intent,
        "required_specialist": specialist,
        "reason": f"recovered bounded {stage} graph from same-thread trace",
    }


def _hypothesis_intent(text: str) -> TaskIntent | None:
    """Return an explicit bounded hypothesis intent, if present."""

    for intent, pattern in _HYPOTHESIS_INTENT_PATTERNS:
        if pattern.search(text):
            return intent
    return None


def _final_release_generation_messages(messages: Sequence[object]) -> list[object]:
    """Keep the scientific question and current request for release synthesis."""

    latest = _latest_human(messages)
    if latest is None:
        return list(messages)
    latest_index, latest_message = latest
    original = next(
        (
            message
            for message in messages[:latest_index]
            if (
                isinstance(message, HumanMessage)
                or _message_role(message) in {"human", "user"}
            )
            and not _is_research_continuation_request(_message_text(message))
        ),
        None,
    )
    return [latest_message] if original is None else [original, latest_message]


def _explicit_full_research(text: str) -> bool:
    return bool(_FULL_FALLBACK.search(text) and not _NEGATED_FULL_FALLBACK.search(text))


def _specialize_hypothesis_route(
    route: Mapping[str, Any],
    *,
    text: str,
) -> dict[str, Any]:
    """Normalize bounded hypothesis work to its deterministic specialist route."""

    normalized = dict(route)
    if normalized.get("mode") == "full_research" and _explicit_full_research(text):
        normalized["task_intent"] = "general"
        normalized["required_specialist"] = "none"
        return normalized

    if normalized.get("task_intent") == "data_integration":
        normalized.update(
            mode="verified_analysis", required_specialist="scientific-data"
        )
        return normalized

    text_intent = _hypothesis_intent(text)
    routed_intent = normalized.get("task_intent")
    required_specialist = normalized.get("required_specialist")
    if text_intent is not None:
        routed_intent = text_intent
    elif (required_specialist, routed_intent) in _BOUNDED_STAGE_BY_SPECIALIST_INTENT:
        return normalized
    elif (
        routed_intent
        not in {
            "hypothesis_generation",
            "hypothesis_comparison",
            "hypothesis_update",
        }
        and required_specialist != "solar-hypothesis"
    ):
        normalized["task_intent"] = "general"
        normalized["required_specialist"] = "none"
        return normalized

    if routed_intent not in {
        "hypothesis_generation",
        "hypothesis_comparison",
        "hypothesis_update",
    }:
        routed_intent = "hypothesis_generation"
    normalized.update(
        {
            "mode": "verified_analysis",
            "task_intent": routed_intent,
            "required_specialist": "solar-hypothesis",
        }
    )
    if normalized.get("source_mode") == "none":
        normalized["source_mode"] = "mixed"
    return normalized


def _with_analysis_protocol(
    route: Mapping[str, Any],
    *,
    text: str,
) -> dict[str, Any]:
    """Attach narrow scientific obligations independently of model routing."""

    normalized = dict(route)
    if is_literature_only_request(text):
        normalized.pop("required_analysis_protocol", None)
        normalized.pop("preliminary_stages", None)
        normalized.update(
            {
                "mode": "verified_analysis",
                "source_mode": "external",
                "needs_computation": False,
                "task_intent": "general",
                "required_specialist": "none",
                "literature_only": True,
                "reason": _LITERATURE_ONLY_REASON,
            }
        )
        return normalized
    request = routing_request_text(text)
    if (
        _SNIA.search(request)
        and _LIGHT_CURVE.search(request)
        and not _CONCEPT_ONLY.search(request)
        and not _explicit_full_research(request)
    ):
        normalized.update(
            mode="verified_analysis",
            source_mode="external"
            if normalized.get("source_mode") in {"none", None}
            else normalized["source_mode"],
            needs_computation=True,
            task_intent="data_integration",
            required_specialist="scientific-data",
            data_domain="snia_light_curve",
            reason="Type Ia light-curve requests use traceable photometric observations.",
        )
        return normalized
    protocol = detect_analysis_protocol(text)
    bounded_hypothesis = (
        normalized.get("mode") == "verified_analysis"
        and normalized.get("required_specialist") == "solar-hypothesis"
        and normalized.get("task_intent")
        in {
            "hypothesis_generation",
            "hypothesis_comparison",
            "hypothesis_update",
        }
    )
    if bounded_hypothesis and _CURRENT_OBSERVATION_HYPOTHESIS.search(text):
        normalized.update(
            {
                "source_mode": "mixed",
                "needs_computation": True,
                "preliminary_stages": ["data"],
                "reason": (
                    "Current observational evidence must be prepared before "
                    "hypothesis generation and independent Evidence review"
                ),
            }
        )
    if protocol == "none":
        return normalized
    normalized["required_analysis_protocol"] = protocol
    if protocol == B1_FLARE_CASE_PROTOCOL:
        affirmative = routing_request_text(text, affirmative_only=True)
        # An explicit case protocol must reach its Data tool even when the
        # classifier is unavailable. Only a positive hypothesis request adds
        # Hypothesis; source quotes and negated instructions cannot add stages.
        if _explicit_full_research(affirmative):
            normalized.update(
                mode="full_research",
                source_mode="mixed",
                needs_computation=True,
                task_intent="general",
                required_specialist="none",
                reason="Explicit full research using the bounded B1 case protocol",
            )
            normalized.pop("preliminary_stages", None)
            return normalized
        hypothesis_intent = _hypothesis_intent(affirmative)
        normalized.update(
            mode="verified_analysis",
            source_mode="local",
            needs_computation=True,
            task_intent=hypothesis_intent or "data_preparation",
            required_specialist="solar-hypothesis"
            if hypothesis_intent
            else "solar-data",
            reason="Explicit B1 case uses bound inputs, computation and independent review",
        )
        if hypothesis_intent:
            normalized["preliminary_stages"] = ["data"]
        else:
            normalized.pop("preliminary_stages", None)
        return normalized
    if protocol in {
        SILSO_CYCLE_DESCRIPTIVE_PROTOCOL,
        SILSO_CYCLE_PHASE_PROTOCOL,
        SILSO_GNBB2_ANNUAL_PROTOCOL,
        SILSO_CYCLE_SENSITIVITY_PROTOCOL,
        SILSO_CYCLE_ASSOCIATIONS_PROTOCOL,
    }:
        # This product computes declared descriptive metrics, not the legacy
        # morphology correlations/bootstrap. Keep the normal Data review gate.
        normalized.update(
            mode="verified_analysis",
            source_mode="local",
            needs_computation=True,
            task_intent="data_preparation",
            required_specialist="solar-data",
            reason="Bounded cycle descriptors require hash-bound parameters, real computation and Data review",
        )
        normalized.pop("preliminary_stages", None)
        return normalized
    if protocol in {
        SILSO_CYCLE_MORPHOLOGY_PROTOCOL,
        SOLAR_CYCLE_26_FORECAST_BACKTEST_PROTOCOL,
    } or (
        protocol == SOLAR_POLAR_PRECURSOR_PROTOCOL
        and _DOWNSTREAM_STATISTICS_REQUEST.search(text)
    ):
        normalized.update(
            {
                "mode": "full_research",
                "source_mode": "mixed",
                "needs_computation": True,
                "task_intent": "general",
                "required_specialist": "none",
                "reason": (
                    "The requested statistical deliverables require the full "
                    "reviewed research loop, not a deterministic Data-only stop"
                ),
            }
        )
        normalized.pop("preliminary_stages", None)
        return normalized
    empirical_hypothesis = bounded_hypothesis and bool(
        _CURRENT_OBSERVATION_HYPOTHESIS.search(text) or _DATA_FALLBACK.search(text)
    )
    if empirical_hypothesis and not _NEGATED_FULL_FALLBACK.search(text):
        normalized.update(
            {
                "mode": "full_research",
                "source_mode": "mixed",
                "needs_computation": True,
                "task_intent": "general",
                "required_specialist": "none",
                "reason": (
                    "The empirical hypothesis must be resolved through verified "
                    "data, literature, real computation, post-result hypothesis "
                    "update, and reviewed release"
                ),
            }
        )
        normalized.pop("preliminary_stages", None)
        return normalized
    if (
        protocol
        in {
            SILSO_CYCLE_REPRODUCTION_PROTOCOL,
            SOLAR_CYCLE_26_READINESS_PROTOCOL,
            SOLAR_POLAR_PRECURSOR_PROTOCOL,
        }
        and normalized.get("mode") != "full_research"
    ):
        if bounded_hypothesis:
            normalized.update(
                {
                    "source_mode": "mixed",
                    "needs_computation": True,
                    "preliminary_stages": ["data"],
                }
            )
            return normalized
        normalized.update(
            {
                "mode": "verified_analysis",
                "source_mode": (
                    "mixed"
                    if normalized.get("source_mode") in {None, "none"}
                    else normalized["source_mode"]
                ),
                "needs_computation": True,
                "task_intent": "data_preparation",
                "required_specialist": "solar-data",
                "reason": (
                    "The selected solar Data protocol requires registered "
                    "authoritative inputs and deterministic computation"
                ),
            }
        )
        return normalized
    if normalized.get("mode") == "fast_answer":
        normalized["mode"] = "verified_analysis"
        normalized["source_mode"] = (
            "mixed"
            if normalized.get("source_mode") == "none"
            else normalized["source_mode"]
        )
        normalized["needs_computation"] = True
        normalized["reason"] = (
            "deterministic scientific protocol requires verified data and computation"
        )
    return normalized


def _fallback_route(text: str) -> dict[str, Any]:
    """Fail conservatively if the auxiliary routing call is unavailable."""

    if is_literature_only_request(text):
        return _with_analysis_protocol({}, text=text)
    text = routing_request_text(text)
    affirmative_text = routing_request_text(text, affirmative_only=True)
    if _explicit_full_research(text):
        return {
            "mode": "full_research",
            "source_mode": "mixed",
            "needs_computation": True,
            "task_intent": "general",
            "required_specialist": "none",
            "reason": "router unavailable; explicit full-research intent preserved",
        }
    hypothesis_intent = _hypothesis_intent(text)
    if hypothesis_intent is not None:
        return {
            "mode": "verified_analysis",
            "source_mode": "mixed",
            "needs_computation": False,
            "task_intent": hypothesis_intent,
            "required_specialist": "solar-hypothesis",
            "reason": "router unavailable; explicit hypothesis intent kept specialized",
        }
    for intent, specialist, pattern in _BOUNDED_FALLBACK_PATTERNS:
        if pattern.search(text):
            return {
                "mode": "verified_analysis",
                "source_mode": "mixed",
                "needs_computation": intent == "experiment_run",
                "task_intent": intent,
                "required_specialist": specialist,
                "reason": "router unavailable; explicit bounded specialist intent preserved",
            }
    if _DATA_FALLBACK.search(text):
        local = bool(re.search(r"(?:本地|现有|已有|workspace|local|provided)", text))
        return {
            "mode": "verified_analysis",
            "source_mode": "local" if local else "mixed",
            "needs_computation": bool(
                re.search(
                    r"(?:计算|预测|回归|检验|拟合|calculate|predict|regression|test|fit)",
                    affirmative_text,
                    re.IGNORECASE,
                )
            ),
            "task_intent": "general",
            "required_specialist": "none",
            "reason": "router unavailable; evidence-dependent request kept verified",
        }
    return {
        "mode": "fast_answer",
        "source_mode": "none",
        "needs_computation": False,
        "task_intent": "general",
        "required_specialist": "none",
        "reason": "router unavailable; no explicit evidence dependency detected",
    }


def _validated_route(value: object, *, fallback_text: str) -> dict[str, Any]:
    if not isinstance(value, Mapping):
        return _fallback_route(fallback_text)
    mode = value.get("mode")
    source_mode = value.get("source_mode")
    needs_computation = value.get("needs_computation")
    task_intent = value.get("task_intent", "general")
    required_specialist = value.get("required_specialist", "none")
    reason = value.get("reason")
    if (
        mode not in {"fast_answer", "verified_analysis", "full_research"}
        or source_mode not in {"none", "local", "external", "mixed"}
        or not isinstance(needs_computation, bool)
        or task_intent
        not in {
            "general",
            "data_integration",
            "research_planning",
            "data_preparation",
            "hypothesis_generation",
            "hypothesis_comparison",
            "hypothesis_update",
            "experiment_design",
            "experiment_run",
        }
        or required_specialist
        not in {
            "none",
            "scientific-data",
            "solar-planner",
            "solar-data",
            "solar-hypothesis",
            "solar-experiment",
        }
        or not isinstance(reason, str)
    ):
        return _fallback_route(fallback_text)
    if mode == "full_research" and source_mode == "none":
        source_mode = "mixed"
    route = {
        "mode": mode,
        "source_mode": source_mode,
        "needs_computation": needs_computation,
        "task_intent": task_intent,
        "required_specialist": required_specialist,
        "reason": reason[:300],
    }
    return _specialize_hypothesis_route(route, text=fallback_text)
