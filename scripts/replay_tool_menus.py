"""Offline JW discovery replay. No tool calls, model requests or prompt exports."""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from jw.codex_runtime.mcp_bridge import mcp
from jw.codex_runtime.tool_menu import SPECIALIST, turn_menu

ALIASES = {
    "jw_bot_task": "jw_bot_tasks",
    "jw_bot_swarm_status": "jw_bot_swarms",
    "jw_solar_get_user_dataset": "jw_solar_list_user_datasets",
}


def recorded_menu(context: str, prompt: str):
    """Approximate the original host stage for analysis only, never authorization."""
    scope = {}
    if "任务状态通知仅用于跟进" in context:
        scope["mode"] = "notification"
        if "jw_bot_swarm_synthesize" in context and "swarm_settled" in prompt:
            scope["swarm_id"] = "recorded"
    elif "只读离线复核已有材料" in context:
        scope["mode"] = "review"
    elif "Tasks dispatched to this conversation" in context:
        scope.update(mode="execute", dispatch_id="recorded")
    elif "本轮只有定时管理权限" in context:
        scope["mode"] = "schedule"
    if any(
        marker in context
        for marker in (
            "只用 jw_flare_replay",
            "只允许 jw_flare_replay",
            "仅允许 jw_flare_replay",
        )
    ):
        scope["flare_investigate"] = True
    return turn_menu(
        scope,
        bot="<jinwu_bot_role>" in context,
        subscription=False,
        prompt=prompt,
        live="<flare_forecast_directive>" in context,
    )


def receipt(payload):
    try:
        data = json.loads(payload["tool_response"]["content"][0]["text"])
    except (KeyError, IndexError, TypeError, ValueError):
        return False, ""
    if not isinstance(data, dict):
        return False, ""
    error = data.get("error")
    code = error.get("code") if isinstance(error, dict) else None
    failed = bool(error) or data.get("status") in {
        "error",
        "timeout",
        "blocked",
        "unreviewed",
        "failed",
    }
    return failed, code if code in {"workspace_mismatch", "stale_dispatch"} else ""


def replay(runtime: Path) -> dict:
    known = {tool.name for tool in asyncio.run(mcp.list_tools())}
    sessions = runtime / "codex-home" / "sessions"
    menus = {}
    turns = defaultdict(list)
    counts = Counter()
    misses = Counter()
    with (runtime / "hook-events.jsonl").open(encoding="utf-8") as stream:
        for line in stream:
            try:
                event = json.loads(line)
            except ValueError:
                counts["invalid_records"] += 1
                continue
            payload = event.get("payload") or {}
            if not Path(payload.get("transcript_path") or "").is_relative_to(sessions):
                continue
            key = (payload.get("session_id"), payload.get("turn_id"))
            output = (event.get("result") or {}).get("hookSpecificOutput") or {}
            if event.get("event") == "UserPromptSubmit":
                menus[key] = recorded_menu(
                    output.get("additionalContext") or "", payload.get("prompt") or ""
                )
                continue
            original = payload.get("tool_name") or ""
            name = original.removeprefix("mcp__jw__")
            if name not in known:
                if event.get("event") == "PostToolUse" and original.startswith(
                    ("mcp__jw__", "jw_", "exp_branch_")
                ):
                    counts["unregistered_receipts"] += 1
                continue
            if event.get("event") == "PreToolUse":
                counts["historical_denials"] += (
                    output.get("permissionDecision") == "deny"
                )
            if event.get("event") != "PostToolUse":
                continue
            failed, code = receipt(payload)
            target = (
                (payload.get("tool_input") or {}).get("tool_name")
                if name == "jw_specialist_tool_call"
                else name
            )
            turns[key].append((ALIASES.get(name, name), target, failed, code))

    for key, calls in turns.items():
        if key not in menus:
            counts["missing_context"] += len(calls)
            continue
        initial, groups = menus[key]
        visible = set(initial)
        last_failure = None
        for name, target, failed, code in calls:
            counts["receipts"] += 1
            counts["historical_errors"] += failed
            counts["after_same_target_error"] += bool(target and target == last_failure)
            last_failure = target if failed else None
            counts["initially_visible"] += name in initial
            if name not in visible:
                group = next(
                    (values for values in groups.values() if name in values), ()
                )
                if not group:
                    misses[
                        (name, code or ("error" if failed else "no_error_flag"))
                    ] += 1
                    continue
                visible.update(group)
                counts["simulated_group_loads"] += 1
            if name == "jw_subagent_spec" and not failed:
                visible.update(SPECIALIST)
            counts["reachable"] += 1
    return {
        "sessions": len({key[0] for key in turns}),
        "turns": len(turns),
        **counts,
        "unreachable": [
            {"name": name, "historical_result": status, "count": n}
            for (name, status), n in sorted(misses.items())
        ],
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--runtime", type=Path, default=Path.home() / ".config/jw/codex_runtime"
    )
    print(json.dumps(replay(parser.parse_args().runtime.resolve()), indent=2))
