"""Project native tool schemas without changing the YAML execution whitelist."""

from __future__ import annotations

from typing import Any

PRESETS = ("silso_morphology", "sc26_forecast", "polar_forecast")
_STAGES = {
    "automatic_experiment_create_preset_design": "Create a preregistered design after inspection.",
    "automatic_experiment_prepare_preset_attempt": "Prepare the accepted preset's immutable attempt.",
}
_LEGACY = {
    name.replace("_preset_", f"_{preset}_"): (name, preset)
    for name in _STAGES
    for preset in PRESETS
}

_SOLAR_DATA = {
    "sources": (
        "list_curated_",
        "download_curated_",
        "register_retained_",
        "bind_f107_",
    ),
    "cycles": ("reproduce_silso_", "run_silso_"),
    "forecast": ("prepare_solar_", "run_solar_", "run_b1_"),
    "literature": ("lit_",),
    "wiki": ("kb_",),
}
_GROUPS = {
    "solar-data": _SOLAR_DATA,
    "data-analysis-agent": _SOLAR_DATA,
    "scientific-data": {
        "acquisition": (
            "sci_data_discover",
            "sci_data_acquire_only",
            "sci_data_inspect",
        ),
        "integration": ("sci_data_run", "sci_data_digitise", "sci_data_package"),
        "review": ("sci_data_status", "sci_data_issues", "sci_data_answer"),
        "astronomy": ("sci_data_solar_monthly", "sci_astronomy_query"),
    },
    "solar-planner": {
        "draft": (
            "research_planner_create_",
            "research_planner_submit_",
            "research_planner_update_",
            "research_planner_get_draft_",
            "research_planner_get_section",
        ),
        "revision": (
            "research_planner_apply_",
            "research_planner_stage_",
            "research_planner_commit_",
        ),
        "validation": (
            "research_planner_validate_",
            "research_planner_freeze_",
            "research_quality_",
        ),
    },
    "solar-hypothesis": {
        "references": (
            "kb_benchmark_",
            "lit_",
            "scientific_hypothesis_build_",
            "scientific_hypothesis_bind_literature_",
        ),
        "draft": (
            "scientific_hypothesis_update_",
            "scientific_hypothesis_get_",
            "scientific_hypothesis_checkpoint_",
        ),
        "validation": (
            "scientific_hypothesis_review_",
            "scientific_hypothesis_rank_",
            "scientific_hypothesis_validate_",
            "scientific_hypothesis_freeze",
            "research_quality_",
        ),
    },
    "solar-experiment": {
        "execution": ("automatic_experiment_prepare_", "automatic_experiment_execute_"),
        "validation": (
            "automatic_experiment_verify_",
            "automatic_experiment_finalize",
            "research_quality_",
        ),
        "wiki": ("kb_",),
    },
    "solar-evidence": {"references": ("kb_", "lit_", "tavily_")},
    "research-influence": {
        "papers": ("infl_enrich_", "infl_fetch_", "infl_parse_", "infl_acquisition_"),
        "analysis": (
            "infl_run",
            "infl_status",
            "infl_bias",
            "infl_explain",
            "infl_network",
        ),
        "delivery": ("infl_report", "infl_package"),
    },
}


def specialist_groups(spec: dict) -> dict[str, list[str]]:
    groups = _GROUPS.get(spec.get("name"), {})
    result = {"start": []}
    for tool in native_tools(spec, schemas=False):
        name = tool["name"]
        group = next(
            (
                key
                for key, prefixes in groups.items()
                if any(
                    name.startswith(p) if p.endswith("_") else name == p
                    for p in prefixes
                )
            ),
            "start",
        )
        result.setdefault(group, []).append(name)
    return result


def resolve_tool(name: str, arguments: dict) -> tuple[str, dict]:
    if name not in _STAGES:
        return name, arguments
    arguments = dict(arguments)
    preset = arguments.pop("preset", None)
    if preset not in PRESETS:
        raise ValueError(f"preset must be one of {', '.join(PRESETS)}")
    return name.replace("_preset_", f"_{preset}_"), arguments


def native_prompt(text: str) -> str:
    for legacy, (name, preset) in _LEGACY.items():
        text = text.replace(legacy, f'{name}（preset="{preset}"）')
    return text


def _arguments(tool: Any) -> dict:
    args = getattr(tool, "args", {}) or {}
    if not tool.name.startswith("sci_"):
        return args
    from langchain_core.utils.json_schema import dereference_refs

    schema = dereference_refs(tool.args_schema.model_json_schema())
    return {
        name: value
        for name, value in schema["properties"].items()
        if not name.endswith("_json")
        or (name.removesuffix("_json") not in args and name != "contract_json")
    }


def native_tool_name(name: str) -> str:
    return _LEGACY[name][0] if name in _LEGACY else name


def native_tools(
    spec: dict, *, schemas: bool = True, selected: list[str] | None = None
) -> list[dict]:
    tools = spec.get("tools") or []
    names = {tool.name for tool in tools}
    result = []
    emitted = set()
    for tool in tools:
        name = native_tool_name(tool.name)
        if selected is not None and name not in selected:
            continue
        if name == "think_tool" and not spec.get("_restrict_tools"):
            continue
        description = str(tool.description or "")
        args = _arguments(tool) if schemas else {}
        if tool.name in _LEGACY:
            if name in emitted:
                continue
            emitted.add(name)
            presets = [
                p
                for old, (alias, p) in _LEGACY.items()
                if alias == name and old in names
            ]
            description = f"{_STAGES[name]} Required preset: {', '.join(presets)}."
            if schemas:
                args = {**args, "preset": {"type": "string", "enum": presets}}
        result.append(
            {"name": name, "description": native_prompt(description), "args": args}
        )
    return result
