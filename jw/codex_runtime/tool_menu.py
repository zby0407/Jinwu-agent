"""JW tool discovery. The bridge and turn hooks still enforce permissions."""

from __future__ import annotations

import json
import os
import re

RESEARCH = (
    "jw_memory_search",
    "jw_memory_read",
    "jw_kb_query",
    "jw_kb_read",
    "jw_lit_search",
    "jw_lit_fetch",
    "jw_subagents_list",
    "jw_subagent_spec",
)
BOT = (
    "jw_bot_tasks",
    "jw_bot_task_create",
    "jw_bot_task_dispatch",
    "jw_bot_task_comment",
    "jw_bot_task_close",
    "jw_bot_task_cancel",
    "jw_bot_lit_search",
)
MANAGEMENT = (
    *BOT,
    "jw_bot_dispatch_models",
    "jw_bot_conversations",
    "jw_bot_task",
    "jw_bot_schedule",
)
SWARM = (
    "jw_bot_swarms",
    "jw_bot_swarm_survey",
    "jw_bot_swarm_propose",
    "jw_bot_swarm_launch",
    "jw_bot_swarm_cancel",
    "jw_bot_swarm_synthesize",
)
WORKER = ("jw_task_get", "jw_task_comment", "jw_task_complete")
SPECIALIST = ("jw_subagent_spec", "jw_specialist_tool_call", "jw_agent_context")
COMPAT = (
    "jw_bot_task",
    "jw_bot_swarm_status",
    "jw_solar_get_user_dataset",
    "jw_subagent_start",
    "jw_subagent_wait",
    "jw_subagent_status",
)
SUBSCRIPTION_BLOCKED = (
    "jw_subagent_start",
    "jw_bot_task_dispatch",
    "jw_bot_swarm_launch",
)


def menu_mode() -> str:
    if os.getenv("JW_MCP_COMPAT_TOOLS") == "1":
        return "compat"
    return "static" if os.getenv("JW_MCP_STATIC_TOOLS") == "1" else "progressive"


def disabled_tools(*, subscription: bool) -> list[str]:
    hidden = set() if menu_mode() == "compat" else set(COMPAT)
    if subscription:
        hidden.update(SUBSCRIPTION_BLOCKED)
    return sorted(hidden)


def progressive_enabled() -> bool:
    return menu_mode() == "progressive"


def thread_tools(
    *, bot: bool, subscription: bool, thread_id: str = "", workspace: str = ""
) -> dict:
    config = {}
    if thread_id and workspace and progressive_enabled():
        config = {
            "features.mcp_tool_list_changed": True,
            "features.mcp_connection_sharing": False,
            "mcp_servers.jw.env.JW_MCP_MENU": json.dumps(
                [thread_id, workspace, bot, subscription]
            ),
        }
    if bot:
        names = [*MANAGEMENT, *SWARM, "jw_bot_swarm_status", "jw_reference_read"]
        if config:
            names.append("jw_load_tools")
        return {**config, "mcp_servers.jw.enabled_tools": names}
    hidden = set(disabled_tools(subscription=subscription))
    return {**config, "mcp_servers.jw.disabled_tools": sorted(hidden.union(MANAGEMENT))}


WHITEBOARD = ("jw_whiteboard_read", "jw_whiteboard_edit")
WHITEBOARD_AGENT = "excalidraw-agent"

RESEARCH_GROUPS = {
    "whiteboard": WHITEBOARD,
    "memory": (
        "jw_memory_record",
        "jw_memory_update",
        "jw_memory_invalidate",
        "jw_memory_history",
        "jw_memory_profile_read",
        "jw_memory_profile_update",
    ),
    "wiki": (
        "jw_kb_context",
        "jw_kb_propose",
        "jw_kb_caliber_log",
        "jw_kb_caliber_change",
    ),
    "benchmark": (
        "jw_kb_probe_run",
        "jw_kb_probe_self_test",
        "jw_kb_benchmark_run",
        "jw_kb_repro_check",
        "jw_kb_benchmark_lookup",
        "jw_kb_benchmark_audit",
    ),
    "literature": (
        "jw_lit_inquire",
        "jw_lit_compare",
        "jw_lit_impact_record",
        "jw_lit_bind_task",
        "jw_lit_bundle_build",
        "jw_lit_bundle_read",
        "jw_lit_distill",
    ),
    "data": (
        "jw_data_sources_list",
        "jw_data_source_query",
        "jw_data_acquire_solar",
        "jw_curated_solar_sources",
    ),
    "solar": (
        "jw_solar_list_bookmarks",
        "jw_solar_list_user_datasets",
        "jw_solarmonitor_snapshot",
        "jw_solarmonitor_materialize_images",
        "jw_solarmonitor_build_bundle",
        "jw_solarmonitor_analyze_bundle",
    ),
    "flare": ("jw_flare_forecast_24h", "jw_flare_table_audit", "jw_flare_replay"),
    "evidence": ("jw_evidence_review",),
    "experiment": (
        "jw_experiment_watch",
        "jw_experiment_compare",
        "jw_research_study",
        "jw_research_revalidate",
        "jw_research_history",
        "jw_research_package",
        "jw_prediction_watch",
        "jw_research_results",
    ),
    "release": ("jw_research_release_prepare", "jw_research_release_get_accepted"),
    "branches": (
        "exp_branch_start",
        "exp_branch_snapshot",
        "exp_branch_compare",
        "exp_branch_promote",
        "exp_branch_archive",
    ),
    "specialist": SPECIALIST[1:],
}


def turn_menu(
    scope: dict,
    *,
    bot: bool,
    subscription: bool,
    prompt: str = "",
    live: bool = False,
    references: bool = False,
) -> tuple[set[str], dict[str, tuple[str, ...]]]:
    preferred = preferred_tools(scope, bot=bot, prompt=prompt, live=live)
    if scope.get("mode") == "followup":
        return {"jw_load_tools", *preferred}, {}
    groups = {}
    if scope.get("mode") not in {
        "review",
        "clarify",
        "notification",
        "schedule",
    } and not scope.get("flare_investigate"):
        if bot:
            groups["dispatch"] = ("jw_bot_dispatch_models", "jw_bot_conversations")
            groups["swarm"] = ("jw_bot_swarms",)
        else:
            groups.update(RESEARCH_GROUPS)
            if live:
                groups["lookup"] = RESEARCH
        if scope.get("swarm_action"):
            groups["swarm"] = tuple(name for name in preferred if name in SWARM)
        if not bot and scope.get("dispatch_id") and not scope.get("retired"):
            groups["worker"] = WORKER
        if not bot and not live:
            preferred = (*preferred, *RESEARCH)
            if (
                scope.get("flare_reuse")
                or scope.get("flare_contrast")
                or scope.get("flare_resume")
            ):
                preferred = (*preferred, "jw_flare_replay")
    if bot:
        preferred = tuple(name for name in preferred if name.startswith("jw_bot_"))
    visible = {"jw_load_tools", *preferred}
    if (
        references
        and scope.get("mode") in (None, "execute", "review")
        and not scope.get("flare_investigate")
    ):
        visible.add("jw_reference_read")
    if subscription:
        visible.difference_update(SUBSCRIPTION_BLOCKED)
        groups = {
            k: tuple(n for n in v if n not in SUBSCRIPTION_BLOCKED)
            for k, v in groups.items()
        }
    return visible, groups


def preferred_tools(
    scope: dict,
    *,
    bot: bool = False,
    agent: str = "",
    prompt: str = "",
    live: bool = False,
) -> tuple[str, ...]:
    from jw.bot.research import allowed
    from jw.codex_runtime.research_control import forecast_table_request

    mode = scope.get("mode")
    if mode == "followup":
        if bot:
            return ()
        return (
            "jw_research_results",
            *(WORKER if scope.get("dispatch_id") else ()),
            *(("jw_evidence_review",) if scope.get("allow_review") else ()),
        )
    if mode == "schedule":
        return ("jw_bot_schedule",) if bot else ()
    if mode == "clarify":
        return ()
    if mode == "notification":
        followup = (
            ("jw_bot_tasks", "jw_bot_task_comment", "jw_bot_task_close") if bot else ()
        )
        if not scope.get("swarm_id") and not scope.get("swarm_action"):
            return followup
        return (*followup, "jw_bot_swarms", "jw_bot_swarm_synthesize")
    if scope.get("flare_investigate"):
        return ("jw_flare_replay",)
    if forecast_table_request(scope):
        return ("jw_flare_table_audit",)
    if mode == "review":
        return ("jw_evidence_review", "jw_flare_replay", "jw_flare_table_audit")
    if agent == WHITEBOARD_AGENT:
        return ("jw_subagent_spec", *WHITEBOARD)
    if agent:
        return SPECIALIST
    if scope.get("swarm_action"):
        return tuple(
            name for name in SWARM if allowed(scope, name.removeprefix("jw_bot_"))
        )
    if bot:
        choices = list(BOT)
        if re.search(r"模型|model|gpt-|claude|gemini|qwen|deepseek", prompt, re.I):
            choices.append("jw_bot_dispatch_models")
        if re.search(r"会话|对话|派回|thread", prompt, re.I):
            choices.append("jw_bot_conversations")
        return tuple(choices)
    tools = WORKER if scope.get("dispatch_id") and not scope.get("retired") else ()
    if re.search(r"白板|画板|exc[ae]lidraw|whiteboard", prompt, re.I):
        tools = (*tools, *WHITEBOARD)
    if live:
        return (*tools, "jw_flare_forecast_24h")
    if scope.get("research") and mode == "execute":
        return (
            *tools,
            *RESEARCH,
            "jw_experiment_watch",
            "jw_experiment_compare",
            "jw_evidence_review",
            "jw_research_results",
        )
    return (*tools, *RESEARCH)
