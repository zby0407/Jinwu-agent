"""Bind a native expert's one task profile to the child returned by Codex."""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path

from . import agent_settings as settings
from .research_control import _control_path, _read_control

_HEADER = re.compile(r"^JINWU_SPECIALIST:([^\s]+)[ \t]*(?:\r?\n|$)")
# The coordinator can always choose an exact profile. These fallbacks cover
# direct assignments where it supplies just the expert name and the task.
_HINTS = {
    "research-agent": [
        (
            "research-influence",
            r"科研影响力|论文影响力|引文分析|引用偏差|citation (?:impact|bias)",
        ),
        (
            "writing-agent",
            r"(撰写|写一|起草|润色|改写|编写).{0,12}(论文|报告|综述|手稿)|(?:write|draft) (?:a |the )?(?:report|paper|manuscript)",
        ),
        (
            "solar-knowledge",
            r"(太阳|黑子|耀斑|solar).{0,15}(知识库|知识缺口|wiki)|solar-knowledge",
        ),
    ],
    "data-analysis-agent": [
        ("solar-data", r"太阳周期|黑子数|silso|solar cycle|stage=data\b"),
        (
            "scientific-data",
            r"采集|多源整合|数据整合|收集.{0,16}数据|获取.{0,16}数据|数据包|光变曲线|(?:collect|acquire|integrate) .{0,40}data|light curve",
        ),
    ],
    "planner-agent": [
        (
            "solar-planner",
            r"太阳周期|太阳物理|太阳活动|太阳黑子|solar (?:cycle|physics)|stage=planning\b",
        )
    ],
    "code-agent": [
        ("debug-agent", r"调试|修复|排查|报错|debug|fix (?:a |the )?bug"),
        (
            "solar-experiment",
            r"预注册|自动实验|太阳周期实验|stage=experiment_(?:design|result)\b",
        ),
    ],
    "critic-agent": [("solar-evidence", r"review_mode=\w+|\[EVIDENCE_REVIEW_V2\]")],
}


def select(args: dict, *, blind: bool = False) -> tuple[str, str]:
    """Translate legacy calls, while preventing cross-expert profile selection."""
    target = str(args.get("agent_type") or "")
    owner = settings.OWNER.get(target, target)
    if owner not in settings.MODES:
        return owner, owner
    if blind and owner == "critic-agent":
        return owner, owner
    if target != owner:
        return owner, target
    message = str(args.get("message") or "")
    header = _HEADER.match(message)
    if header:
        mode = header[1]
        if mode not in settings.MODES[owner]:
            raise ValueError(
                "所选分工不属于该专家。请按 jw_subagents_list 返回的分工指派。"
            )
        return owner, mode
    for mode, pattern in _HINTS.get(owner, []):
        if re.search(pattern, message, re.I):
            return owner, mode
    return owner, owner


def scoped_input(args: dict, profile: str) -> dict:
    """Supply the original task contract to the research control plane."""
    message = _HEADER.sub("", str(args.get("message") or ""), count=1)
    return {
        **args,
        "agent_type": profile,
        "message": f"JINWU_SPECIALIST:{profile}\n{message}",
    }


def _path(payload: dict, kind: str, identity: str) -> Path | None:
    root = os.environ.get("JW_CODEX_RUNTIME_STATE_DIR")
    session = payload.get("session_id")
    if not root or not session or not identity or not payload.get("cwd"):
        return None
    return _control_path(
        Path(root), Path(payload["cwd"]), kind, f"{session}:{identity}"
    )


def spawn_options(owner: str, profile: str) -> dict:
    home = os.environ.get("CODEX_HOME")
    if owner == profile or not home:
        return {}
    roles = _read_control(Path(home) / "jw-agents.json").get("roles", {})
    info = roles.get(owner, {}).get("profiles", {}).get(profile, {})
    if info.get("accountConflict"):
        raise ValueError(
            f"{settings.PROFILES[profile][0]}原先使用不同模型账号。请在子 Agent 设置中为{settings.BUILTINS[owner][0]}选择统一的模型后重试。"
        )
    return {key: info[key] for key in ("model", "reasoning_effort") if key in info}


def dispatch(payload: dict, args: dict, profile: str) -> dict:
    """Bind the registered owner. Do not infer authority from child text."""
    from jw.workspaces import _atomic_write_json

    owner = settings.OWNER[profile]
    updated = {**args, "agent_type": owner}
    if len(settings.MODES[owner]) == 1:
        return updated
    path = _path(payload, "expert-call", str(payload.get("tool_use_id") or ""))
    if path:
        _atomic_write_json(path, {"owner": owner, "profile": profile})
    return updated


def bind_child(payload: dict) -> None:
    """Associate a successful spawn receipt with its exact pre-tool decision."""
    from jw.workspaces import _atomic_write_json

    decision = _path(payload, "expert-call", str(payload.get("tool_use_id") or ""))
    if not decision or not decision.is_file():
        return
    response = payload.get("tool_response")
    if isinstance(response, str):
        try:
            response = json.loads(response)
        except ValueError:
            return
    child = response.get("agent_id") if isinstance(response, dict) else None
    if isinstance(child, str) and child:
        destination = _path(payload, "expert-child", child)
        if destination:
            _atomic_write_json(destination, _read_control(decision), create_only=True)
    decision.unlink(missing_ok=True)


def bound_profile(root: Path, thread: dict, child_id: str) -> str:
    """Look up the actual assignment for model budgets, including implicit dispatch."""
    session, cwd = thread.get("codexThreadId"), thread.get("cwd")
    if not session or not cwd:
        return ""
    path = _control_path(root, Path(cwd), "expert-child", f"{session}:{child_id}")
    decision = _read_control(path)
    profile = decision.get("profile")
    return profile if profile in settings.MODES.get(decision.get("owner"), ()) else ""


def child_input(payload: dict) -> dict:
    """Bind the same scope for context, tools, guardrails and completion receipts."""
    owner = payload.get("agent_type")
    if len(settings.MODES.get(owner, ())) < 2:
        return payload
    path = _path(payload, "expert-child", str(payload.get("agent_id") or ""))
    if not path:
        return payload
    # The native child's startup can race the parent's post-tool hook.
    if payload.get("hook_event_name") == "SubagentStart":
        for _ in range(40):
            if path.exists():
                break
            time.sleep(0.025)
    decision = _read_control(path)
    mode = decision.get("profile")
    if decision.get("owner") != owner or mode not in settings.MODES[owner]:
        raise ValueError("缺少该专家的派发回执，无法确认本次分工。")
    if mode not in settings.enabled_profiles(settings.read_settings()):
        raise ValueError("该专家或分工已停用。")
    return {**payload, "agent_type": mode}
