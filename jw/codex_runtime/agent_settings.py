"""Per-installation overrides for the native JW specialists, shared by chat and MCP."""

from __future__ import annotations

import json
import os
import re
import uuid
from pathlib import Path

from .specialist_menu import native_tool_name, native_tools
from .tool_menu import WHITEBOARD, WHITEBOARD_AGENT

# Workflow IDs are stable. The internal cron scheduler isn't a callable specialist.
PROFILES = {
    "planner-agent": ("规划", "拆解问题，设计研究路线", "planner"),
    "research-agent": ("文献", "检索论文，核对证据与基线", "literature"),
    "code-agent": ("实验", "编写代码，运行对照实验", "experiment"),
    "debug-agent": ("调试", "复现和修复代码、数值与逻辑问题", "debug"),
    "data-analysis-agent": ("数据", "检查数据质量，分析样本和特征", "data"),
    "writing-agent": ("写作", "依据研究证据撰写报告，区分探索和验证结果", "writing"),
    "critic-agent": ("独审", "独立复核方法、指标和结论", "critic"),
    WHITEBOARD_AGENT: (
        "Excelidraw",
        "共绘项目白板，沿已有图形续画，把改动、进度与结果接到对应分支",
        "excalidraw",
    ),
    "scientific-data": (
        "科学数据",
        "发现和整合多源科学数据，核查质量与来源",
        "scientific-data",
    ),
    "research-influence": ("科研影响力", "分析论文影响力，审查预测偏差", "influence"),
    "solar-planner": ("太阳研究规划", "制定和校验太阳物理研究计划", "solar-planner"),
    "solar-data": ("太阳数据", "获取太阳活动数据，分析周期与预测基线", "solar-data"),
    "solar-hypothesis": ("假设", "提出可检验的假设和反例", "hypothesis"),
    "solar-experiment": (
        "太阳实验",
        "准备、执行和验证太阳物理实验",
        "solar-experiment",
    ),
    "solar-evidence": ("证据审查", "核查太阳物理研究的证据与结论", "solar-evidence"),
    "solar-knowledge": (
        "太阳知识",
        "检索知识库，识别证据冲突与知识缺口",
        "solar-knowledge",
    ),
}
# Only these identities are registered with Codex. The old YAML keys
# identify task contracts, including the default contract of each expert.
MODES = {
    "planner-agent": ("planner-agent", "solar-planner"),
    "research-agent": (
        "research-agent",
        "writing-agent",
        "research-influence",
        "solar-knowledge",
    ),
    "data-analysis-agent": ("data-analysis-agent", "scientific-data", "solar-data"),
    "solar-hypothesis": ("solar-hypothesis",),
    "code-agent": ("code-agent", "debug-agent", "solar-experiment"),
    "critic-agent": ("critic-agent", "solar-evidence"),
    WHITEBOARD_AGENT: (WHITEBOARD_AGENT,),
}
OWNER = {mode: key for key, modes in MODES.items() for mode in modes}
BUILTINS = {
    "planner-agent": ("规划", "拆解问题，制定通用和太阳物理研究计划", "planner"),
    "research-agent": (
        "文献",
        "检索文献与知识库，分析科研影响力，撰写论文和报告",
        "literature",
    ),
    "data-analysis-agent": (
        "数据",
        "采集、整合和分析科学数据，核查来源、质量与太阳周期",
        "data",
    ),
    "solar-hypothesis": PROFILES["solar-hypothesis"],
    "code-agent": ("实验", "编写和调试代码，设计、执行并验证实验", "experiment"),
    "critic-agent": ("独审", "独立盲审与复算，审查研究各阶段的证据和结论", "critic"),
    WHITEBOARD_AGENT: PROFILES[WHITEBOARD_AGENT],
}
BUILTIN_NAMES = tuple(MODES)
DEFAULT_MENTIONS = BUILTIN_NAMES
# Identity-bound permissions cannot be copied to a custom agent.
TEMPLATES = {
    key
    for key in PROFILES
    if key not in {"critic-agent", WHITEBOARD_AGENT} and not key.startswith("solar-")
}
_CUSTOM_ID = re.compile(r"custom-[0-9a-f]{16}")
_FIELDS = {
    "enabled",
    "mention",
    "autoInvite",
    "description",
    "prompt",
    "limit",
    "effort",
    "model",
    "tools",
    "skills",
}


class Conflict(ValueError):
    pass


def state_root() -> Path:
    from .process import default_runtime_state_dir

    value = os.environ.get("JW_CODEX_RUNTIME_STATE_DIR")
    return Path(value).expanduser() if value else default_runtime_state_dir()


def read_settings(root: Path | None = None) -> dict:
    path = (root or state_root()) / "subagents.json"
    try:
        data = json.loads(path.read_text("utf-8"))
    except FileNotFoundError:
        return {"revision": "", "agents": {}}
    if (
        not isinstance(data, dict)
        or not isinstance(data.get("agents"), dict)
        or not isinstance(data.get("revision"), str)
    ):
        raise ValueError("子 Agent 配置文件损坏，请检查 subagents.json。")
    for key, entry in data["agents"].items():
        if not isinstance(entry, dict) or (
            key not in PROFILES and not _CUSTOM_ID.fullmatch(key)
        ):
            raise ValueError("无效的子 Agent 配置。")
    return data


def public_ids(data: dict) -> list[str]:
    return [*BUILTINS, *(key for key in data["agents"] if key not in PROFILES)]


def enabled_ids(data: dict) -> list[str]:
    return [
        key
        for key in public_ids(data)
        if data["agents"].get(key, {}).get("enabled", True)
    ]


def enabled_profiles(data: dict) -> list[str]:
    return [
        mode
        for owner in enabled_ids(data)
        for mode in MODES.get(owner, (owner,))
        if data["agents"].get(mode, {}).get("enabled", True)
    ]


def description(key: str, entries: dict) -> str:
    return entries.get(key, {}).get("description") or BUILTINS[key][1]


def roster(data: dict, *, automatic: bool = False) -> list[dict]:
    items = []
    for key in enabled_ids(data):
        entry = data["agents"].get(key, {})
        if not entry.get("autoInvite" if automatic else "mention", True):
            continue
        name, _, alias = BUILTINS[key] if key in BUILTINS else (entry["name"], "", key)
        items.append(
            {
                "id": key,
                "name": name,
                "alias": alias,
                "description": description(key, data["agents"])[:120],
            }
        )
    return items


def _bases(repo_root: Path | None = None) -> dict:
    from jw.tools import get_builtin_tool_registry, get_tool_bundles
    from jw.utils import load_subagents

    specs = load_subagents(
        (repo_root or Path(__file__).resolve().parents[2]) / "jw" / "subagents",
        tool_registry=get_builtin_tool_registry(),
        tool_bundles=get_tool_bundles(),
    )
    return {spec["name"]: spec for spec in specs if spec["name"] in PROFILES}


def _base(bases: dict, key: str, entry: dict) -> dict:
    if key in PROFILES:
        return bases[key]
    template = entry.get("template")
    if not template:
        return {"tools": [], "skills": [], "_restrict_tools": True}
    if template not in TEMPLATES:
        raise ValueError("请选择可用的能力模板。")
    return bases[template]


def _resolve(base: dict, key: str, entry: dict) -> dict:
    spec = {**base, "name": key, "_settings": entry}
    for field, dest in (
        ("description", "description"),
        ("prompt", "system_prompt"),
        ("limit", "_model_call_limit"),
    ):
        if field in entry:
            spec[dest] = entry[field]
    if "tools" in entry:
        spec["tools"] = [
            tool
            for tool in base["tools"]
            if native_tool_name(tool.name) in entry["tools"]
        ]
    if "skills" in entry:
        spec["skills"] = [s for s in base["skills"] if s in entry["skills"]]
    return spec


def active_specs(data: dict, repo_root: Path | None = None) -> dict:
    bases = _bases(repo_root)
    result = {}
    for key in enabled_profiles(data):
        if key in PROFILES and key not in bases:
            continue
        entry = data["agents"].get(key, {})
        owner = OWNER.get(key, key)
        if owner != key:
            # A setting on the expert overrides the historical per-task default.
            parent = data["agents"].get(owner, {})
            entry = {
                **entry,
                **{
                    field: parent[field]
                    for field in ("limit", "model", "effort")
                    if field in parent
                },
            }
        result[key] = _resolve(_base(bases, key, entry), key, entry)
    return result


def direct_tools(spec: dict) -> tuple[str, ...]:
    """Board calls require the original MCP caller and can return image blocks."""
    if spec.get("name") != WHITEBOARD_AGENT:
        return ()
    selected = spec.get("_settings", {}).get("tools", WHITEBOARD)
    return tuple(name for name in WHITEBOARD if name in selected)


def _tools(base: dict) -> list[str]:
    return [item["name"] for item in native_tools(base, schemas=False)] + list(
        direct_tools(base)
    )


def catalog(data: dict) -> dict:
    from jw.config import get_effective_config
    from jw.llm.patches import resolve_agent_model_route
    from .jw_integrations import _native_subagent_model_call_limit

    config = get_effective_config()
    bases = _bases()
    agents = []
    entries = data["agents"]

    def capability(key):
        entry = entries.get(key, {})
        base = _base(bases, key, entry)
        spec = _resolve(base, key, entry)
        return {
            "id": key,
            "name": PROFILES[key][0] if key in PROFILES else entry["name"],
            "enabled": entry.get("enabled", True),
            "description": spec["description"],
            "prompt": spec["system_prompt"],
            "restricted": bool(spec.get("_restrict_tools")),
            "tools": _tools(spec),
            "skills": spec.get("skills") or [],
            "availableTools": _tools(base),
            "availableSkills": base.get("skills") or [],
            "defaultLimit": _native_subagent_model_call_limit(base, config),
            "effectiveLimit": _native_subagent_model_call_limit(spec, config),
        }

    for key in public_ids(data):
        entry = entries.get(key, {})
        builtin = key in BUILTINS
        modes = MODES.get(key, (key,))
        route = resolve_agent_model_route(config, key)
        primary = capability(key)
        extra = [capability(mode) for mode in modes[1:]]
        active = [primary, *(mode for mode in extra if mode["enabled"])]
        agents.append(
            {
                **primary,
                "builtin": builtin,
                "modified": builtin and any(entries.get(mode) for mode in modes),
                "template": key if builtin else entry.get("template", ""),
                "canCopy": key in TEMPLATES or not builtin,
                "mention": entry.get("mention", True),
                "autoInvite": entry.get("autoInvite", True),
                "summary": description(key, entries),
                "limit": entry.get("limit"),
                "model": entry.get("model"),
                "defaultModel": route.model if route.model != config.model else None,
                "effort": entry.get("effort", ""),
                "modes": extra,
                "toolCount": len({item for mode in active for item in mode["tools"]}),
                "skillCount": len({item for mode in active for item in mode["skills"]}),
            }
        )
    return {
        "revision": data["revision"],
        "agents": agents,
        "templates": [
            {
                field: value
                for field, value in capability(key).items()
                if field not in ("description", "prompt")
            }
            for key in PROFILES
            if key in TEMPLATES
        ],
        "mentions": roster(data),
        "hardLimit": getattr(config, "subagent_model_call_hard_limit", None) or None,
    }


def _validate_model(model: dict) -> None:
    from jw.config import get_effective_config
    from jw.model_accounts import accounts
    from .service import UnsupportedCodexModelError, map_jw_model

    if (
        not isinstance(model, dict)
        or set(model) != {"provider", "name"}
        or not all(
            isinstance(v, str) and 0 < len(v) <= 256 and v.isprintable()
            for v in model.values()
        )
    ):
        raise ValueError("请选择有效的模型。")
    config = get_effective_config()
    if model["provider"] not in {config.provider, *accounts(config)}:
        raise ValueError("该模型账号不可用，请检查模型管理。")
    try:
        map_jw_model(model["provider"], model["name"])
    except UnsupportedCodexModelError as exc:
        raise ValueError("该模型无法用于当前账号，请检查模型管理。") from exc


def _validated(key: str, updates: dict, entries: dict, bases: dict) -> dict:
    old = entries.get(key, {})
    builtin = key in PROFILES
    fields = _FIELDS if builtin else _FIELDS | {"name", "template"}
    if not isinstance(updates, dict) or not updates or updates.keys() - fields:
        raise ValueError("无效的子 Agent 配置项。")
    entry = {**old, **updates}
    if not builtin:
        name = entry.get("name")
        if not isinstance(name, str) or not re.fullmatch(
            r"[A-Za-z\u4e00-\u9fff][A-Za-z0-9_\u4e00-\u9fff-]{0,23}", name
        ):
            raise ValueError(
                "名称需以中文或字母开头，限 24 个中文、字母、数字、下划线或短横线。"
            )
        taken = [label for label, _, _ in BUILTINS.values()] + [
            item["name"]
            for other, item in entries.items()
            if other != key and other not in PROFILES
        ]
        if name.casefold() in {label.casefold() for label in taken}:
            raise ValueError("这个名称已被使用，请换一个。")
        if not isinstance(entry.get("template", ""), str):
            raise ValueError("请选择可用的能力模板。")
        if old and entry.get("template", "") != old.get("template", ""):
            # Never carry grants over from an unrelated template.
            for field in ("tools", "skills"):
                if field not in updates:
                    entry[field] = []
    base = _base(bases, key, entry)
    for field, default in (
        ("enabled", True),
        ("mention", True),
        ("autoInvite", True),
    ):
        if type(entry.get(field, default)) is not bool:
            raise ValueError("启用、自动邀请及点名选项必须为布尔值。")
        if entry.get(field) == default:
            entry.pop(field)
    for field, dest, limit in (
        ("description", "description", 1000),
        ("prompt", "system_prompt", 60000),
    ):
        value = entry.get(field, base.get(dest) if builtin else None)
        if (
            not isinstance(value, str)
            or not value.strip()
            or len(value) > limit
            or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]", value)
        ):
            raise ValueError(
                f"请填写{'职责描述' if field == 'description' else '系统提示词'}，最多 {limit} 字。"
            )
        if builtin and value == base[dest]:
            entry.pop(field, None)
    for field, choices in (
        ("tools", _tools(base)),
        ("skills", base.get("skills") or []),
    ):
        if field not in entry:
            continue
        selected = entry[field]
        if not isinstance(selected, list) or any(
            not isinstance(s, str) or s not in choices for s in selected
        ):
            raise ValueError("所选工具或技能超出了模板的可用范围。")
        entry[field] = [item for item in choices if item in selected]
        if entry[field] == choices:
            entry.pop(field)
    if entry.get("limit") is None:
        entry.pop("limit", None)
    elif type(entry["limit"]) is not int or not 1 <= entry["limit"] <= 1000:
        raise ValueError("模型调用预算应为 1 至 1000 次。")
    if entry.get("effort", "") not in (
        "",
        "none",
        "minimal",
        "low",
        "medium",
        "high",
        "xhigh",
    ):
        raise ValueError("推理强度无效。")
    if not entry.get("effort"):
        entry.pop("effort", None)
    if entry.get("model") is None:
        entry.pop("model", None)
    elif entry["model"] != old.get("model"):
        _validate_model(entry["model"])
    return entry


def prepare_change(root: Path, body: dict) -> dict:
    data = read_settings(root)
    if body.get("revision") != data["revision"]:
        raise Conflict("配置已在其他窗口更新，请刷新后重试。")
    entries = data["agents"]
    action = body.get("action")
    key = body.get("id")
    if action == "create":
        key = "custom-" + uuid.uuid4().hex[:16]
    elif not isinstance(key, str) or key not in public_ids(data):
        raise ValueError("找不到该子 Agent。")
    if action in ("create", "update"):
        bases = _bases()
        changes = body.get("changes")
        if not isinstance(changes, dict) or not changes:
            raise ValueError("无效的子 Agent 配置项。")
        changes = changes.copy()
        modes = changes.pop("modes", {})
        if not isinstance(modes, dict) or not set(modes).issubset(
            MODES.get(key, ())[1:]
        ):
            raise ValueError("无效的专家分工。")
        for mode, update in modes.items():
            if not isinstance(update, dict) or set(update) - {
                "enabled",
                "prompt",
                "description",
                "tools",
                "skills",
            }:
                raise ValueError("无效的分工配置。")
        if changes or action == "create":
            modes[key] = changes
        for profile, update in modes.items():
            entry = _validated(profile, update, entries, bases)
            if entry:
                entries[profile] = entry
            else:
                entries.pop(profile, None)
    elif action == "reset" and key in BUILTINS:
        for mode in MODES[key]:
            entries.pop(mode, None)
    elif action == "delete" and key not in BUILTINS:
        entries.pop(key, None)
    else:
        raise ValueError("内置子 Agent 可停用或恢复默认，只有自建项可删除。")
    return {"revision": uuid.uuid4().hex, "agents": entries}


def commit_change(root: Path, revision: str, data: dict) -> None:
    from filelock import FileLock
    from jw.workspaces import _atomic_write_json

    root.mkdir(parents=True, exist_ok=True)
    with FileLock(str(root / "subagents.json.lock"), timeout=5):
        if read_settings(root)["revision"] != revision:
            raise Conflict("配置已在其他窗口更新，请刷新后重试。")
        _atomic_write_json(root / "subagents.json", data)
