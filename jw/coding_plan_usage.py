"""Secret-free Coding Plan quota snapshots for the local WebUI.

Provider keys never leave the Python backend. This module performs the small,
provider-specific upstream reads, normalizes wildly different payload shapes
into one window model, and returns only display-safe data (no credentials,
raw response bodies, or account identifiers).

Several of these quota endpoints are vendor-console/CLI surfaces rather than
stable public APIs. The parsers therefore prefer explicit window semantics
(``unit``/field names) over array position and report "no readable quota"
instead of inventing zeroes.
"""

from __future__ import annotations

import asyncio
import copy
import hashlib
import json
import re
import time
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlparse

import httpx

REQUEST_TIMEOUT = httpx.Timeout(7.0, connect=3.0)
CACHE_TTL_S = 90.0
_cache: dict[str, tuple[float, dict[str, Any]]] = {}

PLAN_LABELS = {
    "codex": "Codex",
    "kimi-coding": "Kimi Coding Plan",
    "zhipu-code": "智谱 CodePlan",
    "dashscope-code": "阿里云 Coding Plan",
}

NATIVE_PLAN_KEY_FIELDS = {
    "kimi-coding": "kimi_api_key",
    "zhipu-code": "zhipu_api_key",
    "dashscope-code": "dashscope_api_key",
}


class QuotaFetchError(RuntimeError):
    """A classified upstream read failure safe to present in the local UI."""

    def __init__(self, kind: str, message: str):
        super().__init__(message)
        self.kind = kind
        self.message = message


def _utc_now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        number = float(value)
    elif isinstance(value, str) and value.strip():
        try:
            number = float(value.strip().replace(",", ""))
        except ValueError:
            return None
    else:
        return None
    return (
        number
        if number == number and number not in {float("inf"), float("-inf")}
        else None
    )


def _integerish(value: float | None) -> int | float | None:
    if value is None:
        return None
    return int(value) if value.is_integer() else round(value, 2)


def _iso_timestamp(value: Any) -> str | None:
    """Normalize epoch seconds/ms or ISO-like strings to UTC ISO 8601."""
    if value in (None, ""):
        return None
    number = _number(value)
    if number is not None:
        if number <= 0:
            return None
        seconds = number / 1000 if number >= 1_000_000_000_000 else number
        try:
            return (
                datetime.fromtimestamp(seconds, tz=UTC)
                .isoformat()
                .replace("+00:00", "Z")
            )
        except (OverflowError, OSError, ValueError):
            return None
    if not isinstance(value, str):
        return None
    text = value.strip()
    if not text:
        return None
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%d"):
            try:
                parsed = datetime.strptime(text, fmt).replace(tzinfo=UTC)
                break
            except ValueError:
                continue
        else:
            return text[:40]
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _percent(
    used: float | None,
    limit: float | None,
    remaining: float | None,
    reported: Any = None,
) -> float | None:
    value: float | None = None
    if used is not None and limit is not None and limit > 0:
        value = used / limit * 100
    elif remaining is not None and limit is not None and limit > 0:
        value = (limit - remaining) / limit * 100
    else:
        value = _number(reported)
    if value is None:
        return None
    return round(max(0.0, value), 1)


def _window(
    window_id: str,
    label: str,
    *,
    used: Any = None,
    limit: Any = None,
    remaining: Any = None,
    percent: Any = None,
    reset_at: Any = None,
    unit: str = "unknown",
) -> dict[str, Any] | None:
    used_n = _number(used)
    limit_n = _number(limit)
    remaining_n = _number(remaining)
    if used_n is None and limit_n is not None and remaining_n is not None:
        used_n = max(0.0, limit_n - remaining_n)
    if remaining_n is None and limit_n is not None and used_n is not None:
        remaining_n = max(0.0, limit_n - used_n)
    percent_n = _percent(used_n, limit_n, remaining_n, percent)
    if used_n is None and limit_n is None and remaining_n is None and percent_n is None:
        return None
    return {
        "id": window_id,
        "label": label,
        "used": _integerish(used_n),
        "limit": _integerish(limit_n),
        "remaining": _integerish(remaining_n),
        "percent": percent_n,
        "resetAt": _iso_timestamp(reset_at),
        "unit": unit,
    }


def _base_plan(plan_id: str, *, active: bool) -> dict[str, Any]:
    return {
        "id": plan_id,
        "label": PLAN_LABELS.get(plan_id, plan_id),
        "connected": True,
        "active": active,
        "status": "ok",
        "planType": None,
        "windows": [],
        "metadata": {},
        "error": None,
        "errorKind": None,
    }


def _error_plan(
    plan_id: str, *, active: bool, kind: str, message: str, status: str = "error"
) -> dict[str, Any]:
    plan = _base_plan(plan_id, active=active)
    plan.update({"status": status, "errorKind": kind, "error": message[:220]})
    return plan


def _safe_upstream_message(value: Any, fallback: str) -> str:
    text = str(value or fallback).strip() or fallback
    return text[:180]


def normalize_kimi_usage(payload: dict[str, Any], *, active: bool) -> dict[str, Any]:
    plan = _base_plan("kimi-coding", active=active)
    windows: list[dict[str, Any]] = []

    limits = payload.get("limits") if isinstance(payload.get("limits"), list) else []
    for index, item in enumerate(limits):
        if not isinstance(item, dict) or not isinstance(item.get("detail"), dict):
            continue
        detail = item["detail"]
        window_info = item.get("window") if isinstance(item.get("window"), dict) else {}
        duration = _number(window_info.get("duration"))
        time_unit = str(window_info.get("timeUnit") or "").upper()
        minutes = duration if "MINUTE" in time_unit else None
        is_five_hour = minutes == 300
        if is_five_hour:
            label = "5 小时滚动窗口"
            window_id = "fiveHour"
        elif minutes:
            label = f"{int(minutes)} 分钟窗口"
            window_id = f"rolling{int(minutes)}m"
        else:
            label = str(detail.get("name") or "滚动窗口")
            window_id = f"rollingWindow{index}"
        entry = _window(
            window_id,
            label,
            used=detail.get("used"),
            limit=detail.get("limit"),
            remaining=detail.get("remaining"),
            reset_at=detail.get("resetTime") or detail.get("reset_at"),
            unit="requests",
        )
        if entry:
            windows.append(entry)

    usage = payload.get("usage") if isinstance(payload.get("usage"), dict) else {}
    if usage:
        name = str(usage.get("name") or "")
        entry = _window(
            "weekly",
            name or "每周额度",
            used=usage.get("used"),
            limit=usage.get("limit"),
            remaining=usage.get("remaining"),
            reset_at=usage.get("resetTime") or usage.get("reset_at"),
            unit="requests",
        )
        if entry:
            windows.append(entry)

    # Newer Kimi plans expose ratio-only buckets under `usages`; fill only
    # windows not already present from the older count-based shape.
    ratio_windows = {
        "limit_5h": ("fiveHour", "5 小时滚动窗口"),
        "limit_7d": ("weekly", "每周额度"),
        "limit_month_total": ("monthlyTotal", "月度总额度"),
        "limit_month_code": ("monthlyCode", "月度编程额度"),
    }
    usages = payload.get("usages") if isinstance(payload.get("usages"), dict) else {}
    existing = {entry["id"] for entry in windows}
    for field, (window_id, label) in ratio_windows.items():
        if window_id in existing or not isinstance(usages.get(field), dict):
            continue
        raw_ratio = _number(usages[field].get("used_ratio"))
        if raw_ratio is None:
            continue
        entry = _window(
            window_id,
            label,
            percent=raw_ratio * 100 if 0 <= raw_ratio <= 1 else raw_ratio,
            reset_at=usages[field].get("reset_time") or usages[field].get("resetTime"),
            unit="requests",
        )
        if entry:
            windows.append(entry)
            existing.add(window_id)

    membership = (
        payload.get("user", {}).get("membership", {})
        if isinstance(payload.get("user"), dict)
        else {}
    )
    level = membership.get("level") if isinstance(membership, dict) else None
    if isinstance(level, str) and level:
        plan["planType"] = level.removeprefix("LEVEL_").lower()
    parallel = (
        payload.get("parallel") if isinstance(payload.get("parallel"), dict) else {}
    )
    parallel_limit = _number(parallel.get("limit"))
    if parallel_limit is not None:
        plan["metadata"]["parallelLimit"] = _integerish(parallel_limit)

    if not windows:
        return _error_plan(
            "kimi-coding",
            active=active,
            kind="no-plan",
            status="no-plan",
            message="该 Key 没有可读的 Kimi Coding Plan 额度。",
        )
    plan["windows"] = windows
    return plan


def _zhipu_no_plan(payload: dict[str, Any]) -> bool:
    if payload.get("success") is not False:
        return False
    message = str(payload.get("msg") or payload.get("message") or "").lower()
    compact = message.replace(" ", "").replace("_", "").replace("-", "")
    return "codingplan" in compact and (
        "无codingplan" in compact
        or any(
            marker in message or marker in compact
            for marker in (
                "不存在",
                "没有",
                "未开通",
                "未购买",
                "未订阅",
                "not exist",
                "not found",
                "not have",
                "no coding plan",
                "not subscribed",
            )
        )
    )


def normalize_zhipu_usage(payload: dict[str, Any], *, active: bool) -> dict[str, Any]:
    if payload.get("success") is False:
        message = _safe_upstream_message(
            payload.get("msg") or payload.get("message"), "智谱额度接口返回失败。"
        )
        code = _number(payload.get("code"))
        kind = (
            "no-plan"
            if _zhipu_no_plan(payload)
            else "auth"
            if code in {401, 403} or "令牌" in message or "token" in message.lower()
            else "upstream"
        )
        return _error_plan(
            "zhipu-code",
            active=active,
            kind=kind,
            status="no-plan" if kind == "no-plan" else "error",
            message=message,
        )
    data = payload.get("data") if isinstance(payload.get("data"), dict) else None
    if data is None:
        return _error_plan(
            "zhipu-code",
            active=active,
            kind="shape",
            message="智谱额度接口未返回 data。",
        )

    rows = (
        [item for item in data.get("limits", []) if isinstance(item, dict)]
        if isinstance(data.get("limits"), list)
        else []
    )
    usage_rows = [
        item
        for item in rows
        if str(item.get("type") or "").upper() in {"TOKENS_LIMIT", "CREDIT_LIMIT"}
    ]
    grouped: dict[str, list[dict[str, Any]]] = {"fiveHour": [], "weekly": []}
    for row in usage_rows:
        unit = int(_number(row.get("unit")) or -1)
        if unit == 3:
            grouped["fiveHour"].append(row)
        elif unit == 6:
            grouped["weekly"].append(row)
    # Duplicate rows for one window are ambiguous. Refusing to guess is safer
    # than accidentally displaying a model- or tool-specific bucket as plan quota.
    classified = {
        key: rows_for_key[0]
        for key, rows_for_key in grouped.items()
        if len(rows_for_key) == 1
    }

    windows: list[dict[str, Any]] = []
    tool_usage: list[dict[str, Any]] = []
    for window_id, label in (("fiveHour", "5 小时滚动窗口"), ("weekly", "每周额度")):
        row = classified.get(window_id)
        if not row:
            continue
        row_type = str(row.get("type") or "").upper()
        entry = _window(
            window_id,
            label,
            used=row.get("currentValue"),
            limit=row.get("usage") or row.get("total"),
            remaining=row.get("remaining"),
            percent=row.get("percentage"),
            reset_at=row.get("nextResetTime"),
            unit="credits" if row_type == "CREDIT_LIMIT" else "tokens",
        )
        if entry:
            windows.append(entry)

    tool_rows = [
        row
        for row in rows
        if str(row.get("type") or "").upper() == "TIME_LIMIT"
        and int(_number(row.get("unit")) or -1) == 5
    ]
    for row in tool_rows if len(tool_rows) == 1 else []:
        entry = _window(
            "monthlyTools",
            "月度工具额度",
            used=row.get("currentValue"),
            limit=row.get("usage") or row.get("total"),
            remaining=row.get("remaining"),
            percent=row.get("percentage"),
            reset_at=row.get("nextResetTime"),
            unit="requests",
        )
        if entry:
            windows.append(entry)
        details = (
            row.get("usageDetails") if isinstance(row.get("usageDetails"), list) else []
        )
        if details:
            for tool in details:
                if isinstance(tool, dict):
                    tool_usage.append(
                        {
                            "id": str(tool.get("modelCode") or "unknown"),
                            "used": _integerish(_number(tool.get("usage"))) or 0,
                        }
                    )

    plan = _base_plan("zhipu-code", active=active)
    if isinstance(data.get("level"), str) and data.get("level"):
        plan["planType"] = data["level"]
    if tool_usage:
        plan["metadata"]["toolUsage"] = tool_usage
    if not windows:
        return _error_plan(
            "zhipu-code",
            active=active,
            kind="no-plan",
            status="no-plan",
            message="该 API Key 没有可读的智谱 Coding Plan 额度。",
        )
    plan["windows"] = windows
    return plan


def _expand_nested_json(value: Any, depth: int = 0) -> Any:
    if depth > 5:
        return value
    if isinstance(value, str):
        text = value.strip()
        if len(text) > 1 and text[0] in "[{":
            try:
                return _expand_nested_json(json.loads(text), depth + 1)
            except (json.JSONDecodeError, ValueError):
                return value
        return value
    if isinstance(value, list):
        return [_expand_nested_json(item, depth + 1) for item in value]
    if isinstance(value, dict):
        return {
            key: _expand_nested_json(item, depth + 1) for key, item in value.items()
        }
    return value


def _find_key(value: Any, wanted: str) -> Any:
    if isinstance(value, dict):
        if wanted in value:
            return value[wanted]
        for child in value.values():
            found = _find_key(child, wanted)
            if found is not None:
                return found
    elif isinstance(value, list):
        for child in value:
            found = _find_key(child, wanted)
            if found is not None:
                return found
    return None


def _walk_dicts(value: Any):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from _walk_dicts(child)
    elif isinstance(value, list):
        for child in value:
            yield from _walk_dicts(child)


def _first_value(value: Any, names: tuple[str, ...] | list[str]) -> Any:
    for obj in _walk_dicts(value):
        for name in names:
            if name in obj and obj[name] is not None:
                return obj[name]
    return None


def _first_string(value: Any, names: tuple[str, ...] | list[str]) -> str:
    raw = _first_value(value, names)
    if raw is None:
        return ""
    return str(raw)


def _has_false_success(value: Any) -> bool:
    for obj in _walk_dicts(value):
        for name in ("success", "successResponse", "Success"):
            if obj.get(name) is False:
                return True
    return False


def _timestamp_seconds(value: Any) -> float | None:
    number = _number(value)
    if number is not None:
        if number <= 0:
            return None
        return number / 1000 if number >= 1_000_000_000_000 else number
    iso = _iso_timestamp(value)
    if not iso:
        return None
    try:
        return datetime.fromisoformat(iso).timestamp()
    except ValueError:
        return None


def normalize_alibaba_usage(payload: dict[str, Any], *, active: bool) -> dict[str, Any]:
    expanded = _expand_nested_json(payload)
    if not isinstance(expanded, dict):
        return _error_plan(
            "dashscope-code",
            active=active,
            kind="shape",
            message="阿里云额度接口返回了无法识别的内容。",
        )

    message = _first_string(
        expanded,
        ("statusMessage", "status_msg", "errorMsg", "message", "Message", "msg"),
    )
    code_text = _first_string(
        expanded, ("errorCode", "code", "Code", "status", "statusCode", "status_code")
    )
    numeric_status = _number(
        _first_value(expanded, ("statusCode", "status_code", "code"))
    )
    said = f"{code_text} {message}".lower()
    if numeric_status is not None and numeric_status not in {0, 200}:
        kind = (
            "auth"
            if numeric_status in {401, 403} or "unauthor" in said or "forbidden" in said
            else "upstream"
        )
        return _error_plan(
            "dashscope-code",
            active=active,
            kind=kind,
            message="API Key 无效、已过期或不属于该区域。"
            if kind == "auth"
            else _safe_upstream_message(message, "阿里云额度接口返回失败。"),
        )
    if any(
        marker in said
        for marker in ("needlogin", "login", "log in", "tokenerror", "请求已经过期")
    ):
        return _error_plan(
            "dashscope-code",
            active=active,
            kind="unsupported",
            message="阿里云控制台要求浏览器会话，暂不能仅通过 API Key 读取额度。",
        )
    if _has_false_success(expanded):
        kind = (
            "auth"
            if "unauthor" in said or "forbidden" in said or "access denied" in said
            else "upstream"
        )
        return _error_plan(
            "dashscope-code",
            active=active,
            kind=kind,
            message="API Key 无效、已过期或不属于该区域。"
            if kind == "auth"
            else _safe_upstream_message(message, "阿里云额度接口返回失败。"),
        )

    instances = _first_value(
        expanded, ("codingPlanInstanceInfos", "coding_plan_instance_infos")
    )
    if not isinstance(instances, list) or not instances:
        return _error_plan(
            "dashscope-code",
            active=active,
            kind="no-plan",
            status="no-plan",
            message="该账号没有可读的阿里云 Coding Plan。",
        )

    now_seconds = time.time()

    def activity(instance: Any) -> int:
        if not isinstance(instance, dict):
            return -1
        status = str(
            instance.get("status") or instance.get("instanceStatus") or ""
        ).upper()
        if status in {"VALID", "ACTIVE"}:
            return 3
        if status in {
            "EXPIRED",
            "INVALID",
            "INACTIVE",
            "DISABLED",
            "TERMINATED",
            "STOPPED",
        }:
            return -1
        if isinstance(instance.get("isActive"), bool):
            return 3 if instance["isActive"] else -1
        if isinstance(instance.get("active"), bool):
            return 3 if instance["active"] else -1
        end = _timestamp_seconds(
            instance.get("instanceEndTime")
            or instance.get("endTime")
            or instance.get("periodEndTime")
            or instance.get("expireTime")
            or instance.get("expirationTime")
        )
        if end is not None:
            return 1 if end > now_seconds else -1
        return 0

    candidates = [item for item in instances if isinstance(item, dict)]
    if not candidates:
        return _error_plan(
            "dashscope-code",
            active=active,
            kind="shape",
            message="阿里云额度接口返回了无法识别的套餐实例。",
        )
    best = max(candidates, key=activity)
    if activity(best) < 0:
        return _error_plan(
            "dashscope-code",
            active=active,
            kind="no-plan",
            status="no-plan",
            message="该账号的阿里云 Coding Plan 已过期或停用。",
        )
    instance = best

    quota_keys = {
        "per5HourUsedQuota",
        "per5HourTotalQuota",
        "perFiveHourUsedQuota",
        "perFiveHourTotalQuota",
        "perWeekUsedQuota",
        "perWeekTotalQuota",
        "perBillMonthUsedQuota",
        "perBillMonthTotalQuota",
        "perMonthUsedQuota",
        "perMonthTotalQuota",
    }

    def quota_info(value: Any) -> dict[str, Any] | None:
        named = _first_value(value, ("codingPlanQuotaInfo", "coding_plan_quota_info"))
        if isinstance(named, dict):
            return named
        for obj in _walk_dicts(value):
            if not quota_keys.isdisjoint(obj.keys()):
                return obj
        return None

    quota = quota_info(instance) or quota_info(expanded) or {}

    specs = (
        (
            "fiveHour",
            "5 小时滚动窗口",
            ("per5HourUsedQuota", "perFiveHourUsedQuota"),
            ("per5HourTotalQuota", "perFiveHourTotalQuota"),
            ("per5HourQuotaNextRefreshTime", "perFiveHourQuotaNextRefreshTime"),
        ),
        (
            "weekly",
            "每周额度",
            ("perWeekUsedQuota",),
            ("perWeekTotalQuota",),
            ("perWeekQuotaNextRefreshTime",),
        ),
        (
            "monthly",
            "订阅月额度",
            ("perBillMonthUsedQuota", "perMonthUsedQuota"),
            ("perBillMonthTotalQuota", "perMonthTotalQuota"),
            ("perBillMonthQuotaNextRefreshTime", "perMonthQuotaNextRefreshTime"),
        ),
    )

    def first(keys: tuple[str, ...]) -> Any:
        for key in keys:
            if key in quota:
                return quota[key]
        return None

    windows = []
    for window_id, label, used_keys, total_keys, reset_keys in specs:
        used_value = first(used_keys)
        total_value = first(total_keys)
        used_n = _number(used_value)
        total_n = _number(total_value)
        # The console sometimes omits a window entirely. Missing or non-positive
        # totals must stay unknown; rendering them as zero usage would be a lie.
        if used_n is None or total_n is None or used_n < 0 or total_n <= 0:
            continue
        reset_value = first(reset_keys)
        reset_seconds = _timestamp_seconds(reset_value)
        entry = _window(
            window_id,
            label,
            used=used_value,
            limit=total_value,
            reset_at=reset_value
            if reset_seconds is None or reset_seconds > now_seconds
            else None,
            unit="requests",
        )
        if entry:
            windows.append(entry)

    if not windows:
        return _error_plan(
            "dashscope-code",
            active=active,
            kind="no-plan",
            status="no-plan",
            message="阿里云 Coding Plan 没有返回可读的额度窗口。",
        )
    plan = _base_plan("dashscope-code", active=active)
    for key in (
        "planName",
        "plan_name",
        "instanceName",
        "instance_name",
        "packageName",
        "package_name",
    ):
        if isinstance(instance.get(key), str) and instance[key]:
            plan["planType"] = instance[key]
            break
    if not plan["planType"]:
        tree_plan = _first_value(
            expanded, ("planName", "plan_name", "packageName", "package_name")
        )
        if isinstance(tree_plan, str) and tree_plan:
            plan["planType"] = tree_plan
    end_at = _iso_timestamp(
        instance.get("instanceEndTime")
        or instance.get("endTime")
        or instance.get("periodEndTime")
        or instance.get("expireTime")
        or instance.get("expirationTime")
    )
    if end_at:
        plan["metadata"]["endsAt"] = end_at
    plan["windows"] = windows
    return plan


def normalize_codex_usage(
    rate_limits: dict[str, Any], usage: dict[str, Any], *, active: bool
) -> dict[str, Any]:
    plan = _base_plan("codex", active=active)
    legacy = (
        rate_limits.get("rateLimits")
        if isinstance(rate_limits.get("rateLimits"), dict)
        else {}
    )
    by_limit = (
        rate_limits.get("rateLimitsByLimitId")
        if isinstance(rate_limits.get("rateLimitsByLimitId"), dict)
        else {}
    )
    # Current Codex clients prefer the explicit `codex` metered bucket; the
    # top-level `rateLimits` object is only the backward-compatible projection.
    snapshot = (
        by_limit.get("codex") if isinstance(by_limit.get("codex"), dict) else legacy
    )
    windows: list[dict[str, Any]] = []
    for slot in ("primary", "secondary"):
        raw = snapshot.get(slot) if isinstance(snapshot.get(slot), dict) else None
        if not raw:
            continue
        minutes = _number(raw.get("windowDurationMins"))
        if minutes == 300:
            window_id, label = "fiveHour", "5 小时滚动窗口"
        elif minutes == 10080:
            window_id, label = "weekly", "每周额度"
        else:
            window_id, label = (
                f"{slot}Window",
                f"{int(minutes) if minutes else '?'} 分钟窗口",
            )
        entry = _window(
            window_id,
            label,
            percent=raw.get("usedPercent"),
            reset_at=raw.get("resetsAt"),
            unit="requests",
        )
        if entry:
            windows.append(entry)
    plan_type = snapshot.get("planType") or legacy.get("planType")
    if isinstance(plan_type, str) and plan_type:
        plan["planType"] = plan_type
    credits = (
        snapshot.get("credits") if isinstance(snapshot.get("credits"), dict) else {}
    )
    if (
        credits.get("hasCredits")
        and not credits.get("unlimited")
        and credits.get("balance") not in (None, "")
    ):
        plan["metadata"]["creditsBalance"] = str(credits.get("balance"))
    summary = usage.get("summary") if isinstance(usage.get("summary"), dict) else {}
    lifetime = _number(summary.get("lifetimeTokens"))
    if lifetime is not None:
        plan["metadata"]["lifetimeTokens"] = _integerish(lifetime)
    if not windows:
        return _error_plan(
            "codex",
            active=active,
            kind="no-plan",
            status="no-plan",
            message="Codex 账户没有返回可读的速率限制。",
        )
    plan["windows"] = windows
    return plan


async def _request_json(
    client: httpx.AsyncClient, method: str, url: str, **kwargs: Any
) -> dict[str, Any]:
    try:
        response = await client.request(method, url, **kwargs)
    except httpx.TimeoutException as exc:
        raise QuotaFetchError("network", "额度接口请求超时。") from exc
    except httpx.TransportError as exc:
        raise QuotaFetchError("network", "无法连接额度接口。") from exc
    if response.status_code in {401, 403}:
        raise QuotaFetchError("auth", "API Key 无效、已过期或不属于该区域。")
    if response.status_code == 404:
        raise QuotaFetchError("not-found", "该服务商当前没有可用的额度接口。")
    if response.status_code >= 400:
        raise QuotaFetchError(
            "upstream", f"额度接口暂时不可用（HTTP {response.status_code}）。"
        )
    try:
        payload = response.json()
    except ValueError as exc:
        raise QuotaFetchError("shape", "额度接口返回了非 JSON 内容。") from exc
    if not isinstance(payload, dict):
        raise QuotaFetchError("shape", "额度接口返回了无法识别的内容。")
    return payload


def _host_of(base_url: str) -> str:
    text = base_url.strip() or "https://"
    if "://" not in text:
        text = f"https://{text}"
    return urlparse(text).netloc.lower().split(":", 1)[0]


def classify_coding_endpoint(base_url: str) -> str | None:
    """Recognize coding-plan-only inference endpoints in custom providers."""
    host = _host_of(base_url)
    path = urlparse(
        base_url if "://" in base_url else f"https://{base_url}"
    ).path.lower()
    if host in {"api.kimi.com", "api.kimi.ai"} and path.startswith("/coding"):
        return "kimi-coding"
    if (
        host == "open.bigmodel.cn"
        or host.endswith(".bigmodel.cn")
        or host == "api.z.ai"
    ) and path.startswith("/api/coding"):
        return "zhipu-code"
    if host in {"coding.dashscope.aliyuncs.com", "coding-intl.dashscope.aliyuncs.com"}:
        return "dashscope-code"
    return None


_NAMED_CUSTOM_OPENAI_RE = re.compile(r"^custom-openai-[0-9a-f]{32}$")
_PROVIDER_ALIASES = {"openai-compatible": "custom-openai", "custom": "custom-openai"}


def _normalize_provider_id(provider: str | None) -> str:
    raw = str(provider or "").strip()
    return _PROVIDER_ALIASES.get(raw, raw)


def _loopback_host(base_url: str) -> bool:
    return _host_of(base_url) in {"127.0.0.1", "localhost", "::1"}


def _resolve_custom_openai_accounts(config: Any) -> dict[str, dict[str, str]]:
    """Read legacy and named custom OpenAI accounts without requiring model_accounts."""
    result: dict[str, dict[str, str]] = {}
    legacy_url = str(getattr(config, "custom_openai_base_url", "") or "").strip()
    legacy_key = str(getattr(config, "custom_openai_api_key", "") or "")
    if legacy_url:
        result["custom-openai"] = {
            "id": "custom-openai",
            "baseUrl": legacy_url,
            "key": legacy_key,
            "model": str(getattr(config, "custom_openai_model", "") or ""),
        }
    named = getattr(config, "custom_openai_accounts", None)
    if isinstance(named, dict):
        for account_id, entry in named.items():
            if (
                not isinstance(account_id, str)
                or not _NAMED_CUSTOM_OPENAI_RE.match(account_id)
                or not isinstance(entry, dict)
            ):
                continue
            base_url = str(entry.get("base_url") or "").strip()
            if not base_url:
                continue
            result[account_id] = {
                "id": account_id,
                "baseUrl": base_url,
                "key": str(entry.get("api_key") or ""),
                "model": str(entry.get("model") or ""),
            }
    return result


def active_coding_plan(
    config: Any, active_provider: str | None = None
) -> dict[str, str] | None:
    """Return the coding plan consumed by the active/default model, if any."""
    provider = _normalize_provider_id(
        active_provider or getattr(config, "provider", "")
    )
    if provider in NATIVE_PLAN_KEY_FIELDS:
        field = NATIVE_PLAN_KEY_FIELDS[provider]
        return {
            "id": provider,
            "key": str(getattr(config, field, "") or ""),
            "baseUrl": "",
            "source": "provider",
        }
    if provider == "custom-openai" or _NAMED_CUSTOM_OPENAI_RE.match(provider):
        account = _resolve_custom_openai_accounts(config).get(provider)
        if account:
            base_url = account["baseUrl"]
            kind = classify_coding_endpoint(base_url)
            if kind:
                return {
                    "id": kind,
                    "key": account["key"],
                    "baseUrl": base_url,
                    "source": provider,
                }
    if provider == "custom-anthropic":
        base_url = str(getattr(config, "custom_anthropic_base_url", "") or "")
        kind = classify_coding_endpoint(base_url)
        if kind:
            return {
                "id": kind,
                "key": str(getattr(config, "custom_anthropic_api_key", "") or ""),
                "baseUrl": base_url,
                "source": "custom-anthropic",
            }
    return None


def _configured_coding_plans(
    config: Any, effective_active_provider: str
) -> list[tuple[dict[str, str], bool]]:
    """Collect active, default, and named custom coding-plan accounts (no PAYG keys)."""
    configured_provider = _normalize_provider_id(getattr(config, "provider", ""))
    normalized_active = _normalize_provider_id(effective_active_provider)
    items: list[tuple[dict[str, str], bool]] = []
    seen: set[tuple[str, str, str]] = set()

    def add(candidate: dict[str, str] | None, *, active: bool) -> None:
        if candidate is None:
            return
        dedup = (
            candidate["id"],
            candidate.get("baseUrl") or "",
            candidate.get("key") or "",
        )
        if dedup in seen:
            return
        seen.add(dedup)
        items.append((candidate, active))

    add(active_coding_plan(config, normalized_active), active=True)
    add(
        active_coding_plan(config, configured_provider),
        active=(normalized_active == configured_provider),
    )
    for account_id, account in _resolve_custom_openai_accounts(config).items():
        if not _NAMED_CUSTOM_OPENAI_RE.match(account_id):
            continue
        kind = classify_coding_endpoint(account["baseUrl"])
        if kind:
            add(
                {
                    "id": kind,
                    "key": account["key"],
                    "baseUrl": account["baseUrl"],
                    "source": account_id,
                },
                active=(account_id == normalized_active),
            )
    return items


def _magpie_context(
    config: Any,
    active_model: str | None = None,
    active_provider: str | None = None,
) -> dict[str, str] | None:
    """Return Magpie quota-routing context for active or local-proxy accounts."""
    normalized_active = _normalize_provider_id(
        active_provider or getattr(config, "provider", "")
    )
    model = str(active_model or getattr(config, "model", "") or "").strip()
    custom_accounts = _resolve_custom_openai_accounts(config)

    def _build_ctx(base_url: str, *, account_active: bool) -> dict[str, str] | None:
        if not base_url or classify_coding_endpoint(base_url) is not None:
            return None
        parsed = urlparse(base_url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            return None
        owner, separator, _rest = model.partition("/")
        owner = owner.strip() if separator else ""
        return {
            "owner": owner,
            "model": model,
            "baseUrl": base_url,
            "quotaUrl": f"{parsed.scheme}://{parsed.netloc}/v1/magpie/quotas",
            "accountActive": "1" if account_active else "0",
        }

    # 1. Check the currently active custom provider/account first.
    active_base_url = ""
    if normalized_active == "custom-openai" or _NAMED_CUSTOM_OPENAI_RE.match(
        normalized_active
    ):
        entry = custom_accounts.get(normalized_active)
        if entry:
            active_base_url = entry["baseUrl"]
    elif normalized_active == "custom-anthropic":
        active_base_url = str(getattr(config, "custom_anthropic_base_url", "") or "")

    if active_base_url and ("/" in model or _loopback_host(active_base_url)):
        ctx = _build_ctx(active_base_url, account_active=True)
        if ctx is not None:
            return ctx

    # 2. Fall back to any configured loopback proxy (e.g. local Magpie on 127.0.0.1)
    #    so switching a chat to a different named account does not hide local quotas.
    for entry in custom_accounts.values():
        if _loopback_host(entry["baseUrl"]):
            ctx = _build_ctx(entry["baseUrl"], account_active=False)
            if ctx is not None:
                return ctx
    anthropic_url = str(getattr(config, "custom_anthropic_base_url", "") or "")
    if anthropic_url and _loopback_host(anthropic_url):
        ctx = _build_ctx(anthropic_url, account_active=False)
        if ctx is not None:
            return ctx
    return None


def normalize_magpie_quota(
    payload: dict[str, Any], owner: str, *, active: bool = True
) -> dict[str, Any] | None:
    """Normalize Magpie's aggregate quota snapshot for one routed model owner."""
    rows = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        return None
    row = next(
        (
            item
            for item in rows
            if isinstance(item, dict) and str(item.get("provider") or "") == owner
        ),
        None,
    )
    if not isinstance(row, dict):
        return None
    if str(row.get("kind") or "") != "subscription":
        return None
    windows: list[dict[str, Any]] = []
    raw_windows = row.get("windows")
    if isinstance(raw_windows, list):
        for index, item in enumerate(raw_windows):
            if not isinstance(item, dict):
                continue
            if item.get("text") is True:
                continue
            amount = _number(item.get("amount"))
            limit = _number(item.get("limit"))
            percent = _number(item.get("used"))
            label = str(item.get("name") or f"窗口 {index + 1}")
            reset_at = (
                item.get("resetsAt") if isinstance(item.get("resetsAt"), str) else None
            )
            if (
                amount is None
                and limit is None
                and (percent is None or item.get("balance") is not None)
            ):
                continue
            entry = _window(
                f"magpieWindow{index + 1}",
                label,
                used=amount,
                limit=limit,
                percent=percent,
                reset_at=reset_at,
                unit=item.get("unit") if isinstance(item.get("unit"), str) else "积分",
            )
            if entry is not None:
                if isinstance(item.get("display"), str) and item["display"]:
                    entry["display"] = item["display"]
                windows.append(entry)
    if not windows:
        return None
    plan_type = row.get("plan") if isinstance(row.get("plan"), str) else row.get("kind")
    metadata = {
        "provider": owner,
        "kind": row.get("kind"),
        "balance": row.get("balance"),
        "creditsBalance": row.get("balance"),
        "source": "magpie",
    }
    return {
        "id": f"magpie-{owner}",
        "label": str(row.get("name") or f"{owner} Coding Plan"),
        "connected": True,
        "active": active,
        "status": "ok",
        "planType": str(plan_type or "subscription"),
        "windows": windows,
        "metadata": metadata,
        "error": None,
        "errorKind": None,
    }


def normalize_magpie_quotas(
    payload: dict[str, Any], preferred_owner: str = "", *, active: bool = True
) -> list[dict[str, Any]]:
    """Normalize all subscription rows from Magpie's aggregate quota snapshot."""
    rows = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(rows, list):
        return []
    plans: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for item in rows:
        if not isinstance(item, dict):
            continue
        owner = str(item.get("provider") or "").strip()
        if not owner:
            continue
        is_preferred = bool(preferred_owner) and owner == preferred_owner
        normalized = normalize_magpie_quota(
            payload, owner, active=(active and is_preferred)
        )
        if normalized is None or normalized["id"] in seen_ids:
            continue
        seen_ids.add(normalized["id"])
        plans.append(normalized)
    return plans


async def _fetch_magpie_plan(
    client: httpx.AsyncClient, context: dict[str, str], active: bool
) -> list[dict[str, Any]] | None:
    try:
        response = await client.get(
            context["quotaUrl"], headers={"Accept": "application/json"}
        )
        if response.status_code >= 400:
            return None
        payload = response.json()
    except Exception:
        return None
    if not isinstance(payload, dict):
        return None
    plans = normalize_magpie_quotas(payload, context.get("owner") or "", active=active)
    return plans or None


async def _fetch_kimi(
    client: httpx.AsyncClient, key: str, base_url: str, active: bool
) -> dict[str, Any]:
    try:
        host = "api.kimi.ai" if _host_of(base_url) == "api.kimi.ai" else "api.kimi.com"
        payload = await _request_json(
            client,
            "GET",
            f"https://{host}/coding/v1/usages",
            headers={"Authorization": f"Bearer {key}", "Accept": "application/json"},
        )
        return normalize_kimi_usage(payload, active=active)
    except QuotaFetchError as exc:
        return _error_plan(
            "kimi-coding", active=active, kind=exc.kind, message=exc.message
        )


async def _fetch_zhipu(
    client: httpx.AsyncClient, key: str, base_url: str, active: bool
) -> dict[str, Any]:
    host = (
        "open.bigmodel.cn"
        if _host_of(base_url).endswith("bigmodel.cn") or not base_url
        else "api.z.ai"
    )
    url = f"https://{host}/api/monitor/usage/quota/limit"
    headers = {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    }
    try:
        bearer_attempted = False
        try:
            # Vendor tooling sends the raw key; the service also accepts Bearer
            # on both regions, so retry that spelling only after an auth denial.
            payload = await _request_json(
                client, "GET", url, headers={**headers, "Authorization": key}
            )
        except QuotaFetchError as first:
            if first.kind != "auth":
                raise
            bearer_attempted = True
            payload = await _request_json(
                client,
                "GET",
                url,
                headers={**headers, "Authorization": f"Bearer {key}"},
            )
        plan = normalize_zhipu_usage(payload, active=active)
        if (
            not bearer_attempted
            and plan.get("errorKind") == "auth"
            and plan.get("status") != "ok"
        ):
            retry_payload = await _request_json(
                client,
                "GET",
                url,
                headers={**headers, "Authorization": f"Bearer {key}"},
            )
            retry_plan = normalize_zhipu_usage(retry_payload, active=active)
            if (
                retry_plan.get("status") == "ok"
                or retry_plan.get("errorKind") != "auth"
            ):
                return retry_plan
        return plan
    except QuotaFetchError as exc:
        return _error_plan(
            "zhipu-code", active=active, kind=exc.kind, message=exc.message
        )


_ALIBABA_SITES = {
    "cn": {
        "origin": "https://bailian.console.aliyun.com",
        "region": "cn-beijing",
        "commodity": "sfm_codingplan_public_cn",
    },
    "intl": {
        "origin": "https://modelstudio.console.alibabacloud.com",
        "region": "ap-southeast-1",
        "commodity": "sfm_codingplan_public_intl",
    },
}


async def _fetch_alibaba_once(
    client: httpx.AsyncClient, key: str, site: dict[str, str], active: bool
) -> dict[str, Any]:
    origin = site["origin"]
    region = site["region"]
    path = (
        "/data/api.json?action=zeldaEasy.broadscope-bailian.codingPlan.queryCodingPlanInstanceInfoV2"
        f"&product=broadscope-bailian&api=queryCodingPlanInstanceInfoV2&currentRegionId={region}"
    )
    payload = await _request_json(
        client,
        "POST",
        f"{origin}{path}",
        headers={
            "Authorization": f"Bearer {key}",
            "x-api-key": key,
            "X-DashScope-API-Key": key,
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Origin": origin,
            "Referer": f"{origin}/{region}/?tab=coding-plan",
        },
        json={
            "queryCodingPlanInstanceInfoRequest": {"commodityCode": site["commodity"]}
        },
    )
    return normalize_alibaba_usage(payload, active=active)


async def _fetch_alibaba(
    client: httpx.AsyncClient, key: str, base_url: str, active: bool
) -> dict[str, Any]:
    order = ("intl", "cn") if "intl" in _host_of(base_url) else ("cn", "intl")
    results: list[dict[str, Any]] = []
    for site_key in order:
        try:
            result = await _fetch_alibaba_once(
                client, key, _ALIBABA_SITES[site_key], active
            )
        except QuotaFetchError as exc:
            result = _error_plan(
                "dashscope-code", active=active, kind=exc.kind, message=exc.message
            )
        if result["status"] == "ok":
            return result
        # ConsoleNeedLogin is account/route-shaped rather than region-shaped;
        # the other console will demand the same browser session.
        if result.get("errorKind") == "unsupported":
            return result
        results.append(result)
    if not results:
        return _error_plan(
            "dashscope-code",
            active=active,
            kind="upstream",
            message="无法读取阿里云 Coding Plan 额度。",
        )
    # A site that accepted the key and found no plan is more informative than
    # the other regional console merely refusing a region-bound key.
    for result in results:
        if result.get("status") == "no-plan":
            return result
    return results[0]


async def _fetch_codex(active: bool) -> dict[str, Any]:
    try:
        from jw.codex_runtime.service import codex_runtime_service

        snapshot = await codex_runtime_service().read_usage_snapshot()
        return normalize_codex_usage(
            snapshot.get("rateLimits")
            if isinstance(snapshot.get("rateLimits"), dict)
            else {},
            snapshot.get("usage") if isinstance(snapshot.get("usage"), dict) else {},
            active=active,
        )
    except Exception as exc:
        message = str(exc) or "无法读取 Codex 账户用量。"
        lowered = message.lower()
        kind = (
            "auth"
            if "auth" in lowered or "login" in lowered or "sign" in lowered
            else "upstream"
        )
        return _error_plan(
            "codex",
            active=active,
            kind=kind,
            message="Codex 账户未登录或用量接口不可用。"
            if kind == "auth"
            else "无法读取 Codex 账户用量。",
        )


def _redact_secret(value: Any, secret: str) -> Any:
    if not secret:
        return value
    if isinstance(value, str):
        return value.replace(secret, "[redacted]")
    if isinstance(value, list):
        return [_redact_secret(item, secret) for item in value]
    if isinstance(value, dict):
        return {key: _redact_secret(item, secret) for key, item in value.items()}
    return value


async def _fetch_active_plan(
    client: httpx.AsyncClient, candidate: dict[str, str], active: bool
) -> dict[str, Any]:
    plan_id = candidate["id"]
    key = candidate.get("key") or ""
    base_url = candidate.get("baseUrl") or ""
    if not key:
        return _error_plan(
            plan_id, active=active, kind="auth", message="该 Coding Plan 缺少 API Key。"
        )
    if plan_id == "kimi-coding":
        result = await _fetch_kimi(client, key, base_url, active)
    elif plan_id == "zhipu-code":
        result = await _fetch_zhipu(client, key, base_url, active)
    elif plan_id == "dashscope-code":
        result = await _fetch_alibaba(client, key, base_url, active)
    else:
        result = _error_plan(
            plan_id,
            active=active,
            kind="unsupported",
            message="暂不支持读取该 Coding Plan。",
        )
    return _redact_secret(result, key)


def _cache_key(
    candidates: list[tuple[dict[str, str], bool]],
    include_codex: bool,
    active_provider: str,
    active_model: str,
    magpie_context: dict[str, str] | None,
) -> str:
    material = {
        "candidates": [
            {
                "id": candidate["id"],
                "baseUrl": candidate.get("baseUrl") or "",
                "source": candidate.get("source") or "",
                "active": is_active,
                "keyHash": hashlib.sha256(
                    (candidate.get("key") or "").encode()
                ).hexdigest(),
            }
            for candidate, is_active in candidates
        ],
        "codex": include_codex,
        "activeProvider": active_provider,
        "activeModel": active_model,
        "magpie": None
        if magpie_context is None
        else {
            "owner": magpie_context["owner"],
            "quotaUrl": magpie_context["quotaUrl"],
            "accountActive": magpie_context.get("accountActive", "1"),
        },
    }
    return hashlib.sha256(json.dumps(material, sort_keys=True).encode()).hexdigest()


async def collect_coding_plan_usage(
    *,
    include_codex: bool,
    active_provider: str | None = None,
    active_model: str | None = None,
    refresh: bool = False,
) -> dict[str, Any]:
    """Collect all locally relevant coding-plan snapshots.

    "Relevant" intentionally means the active/configured coding-plan accounts
    (including named custom OpenAI accounts and local Magpie proxies) plus the
    Codex account when this deployment runs the Codex runtime. Ordinary
    pay-as-you-go keys for Kimi/Zhipu/Aliyun are never probed.
    """
    from jw.config import get_effective_config

    config = await asyncio.to_thread(get_effective_config)
    configured_provider = _normalize_provider_id(getattr(config, "provider", ""))
    effective_active_provider = (
        _normalize_provider_id(active_provider) or configured_provider
    )
    effective_active_model = str(
        active_model or getattr(config, "model", "") or ""
    ).strip()
    candidates = _configured_coding_plans(config, effective_active_provider)
    magpie_context = _magpie_context(
        config, effective_active_model, effective_active_provider
    )
    key = _cache_key(
        candidates,
        include_codex,
        effective_active_provider,
        effective_active_model,
        magpie_context,
    )
    now = time.monotonic()
    if not refresh and key in _cache and now - _cache[key][0] < CACHE_TTL_S:
        return copy.deepcopy(_cache[key][1])

    tasks: list[tuple[str, Any]] = []
    for candidate, is_active in candidates:
        tasks.append((candidate["id"], ("active", (candidate, is_active))))
    if magpie_context is not None:
        magpie_id = (
            f"magpie-{magpie_context['owner']}"
            if magpie_context.get("owner")
            else "magpie"
        )
        tasks.append((magpie_id, ("magpie", magpie_context)))
    if include_codex:
        tasks.append(("codex", ("codex", None)))
    if not tasks:
        payload = {
            "ok": True,
            "generatedAt": _utc_now_iso(),
            "activeProvider": effective_active_provider,
            "plans": [],
        }
        _cache[key] = (now, copy.deepcopy(payload))
        return payload

    async with httpx.AsyncClient(
        timeout=REQUEST_TIMEOUT, follow_redirects=False
    ) as client:

        async def run(
            kind: str, spec: Any
        ) -> dict[str, Any] | list[dict[str, Any]] | None:
            if kind == "codex":
                active = effective_active_provider in {"openai", "codex"}
                return await _fetch_codex(active)
            spec_kind, spec_value = spec
            if spec_kind == "magpie":
                return await _fetch_magpie_plan(
                    client,
                    spec_value,
                    active=(spec_value.get("accountActive", "1") == "1"),
                )
            candidate_spec, is_active = spec_value
            return await _fetch_active_plan(client, candidate_spec, active=is_active)

        results = await asyncio.gather(
            *(run(kind, spec) for kind, spec in tasks), return_exceptions=True
        )

    plans: list[dict[str, Any]] = []
    for (plan_id, _), result in zip(tasks, results, strict=True):
        if isinstance(result, Exception):
            plans.append(
                _error_plan(
                    plan_id,
                    active=plan_id != "codex",
                    kind="upstream",
                    message="读取额度时发生本地错误。",
                )
            )
        elif isinstance(result, list):
            for entry in result:
                if isinstance(entry, dict):
                    plans.append(entry)
        elif isinstance(result, dict):
            plans.append(result)
    order = {"codex": 0, "kimi-coding": 1, "zhipu-code": 2, "dashscope-code": 3}
    plans.sort(
        key=lambda plan: (
            not bool(plan.get("active")),
            order.get(str(plan.get("id")), 99),
        )
    )
    payload = {
        "ok": True,
        "generatedAt": _utc_now_iso(),
        "activeProvider": effective_active_provider,
        "plans": plans,
    }
    _cache[key] = (time.monotonic(), copy.deepcopy(payload))
    return payload
