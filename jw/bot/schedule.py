"""Interpret only complete scheduling requests from the current human bot turn."""

from __future__ import annotations

import os
import re
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from jw.codex_runtime import cron_scheduler as cron, reminders
from jw.tasks.service import TaskError

_KIND = r"(?P<kind>(?:自定义)?提醒|定时任务)"
_LIST = re.compile(
    rf"(?:(?:查看|列出|查询)(?:我的)?{_KIND}|我的(?:提醒|定时任务)有哪些)[？?。]?"
)
_CANCEL = re.compile(
    rf"(?:取消|停止)(?:我的)?{_KIND}\s*[：:#]?\s*(?P<id>[0-9a-f]{{32}})[。！!]?"
)
_NUMBER = r"(?:[0-9]{1,2}|[零一二两三四五六七八九十]{1,3})"
_CREATE = re.compile(
    r"(?:(?:创建|设置)(?:一个)?(?P<label>定时任务|提醒)\s*[：:]?\s*)?"
    r"(?:(?P<zone>北京时间|UTC|[A-Za-z_]+(?:/[A-Za-z0-9_+\-]+)+)\s*)?"
    r"(?P<day>今天|明天|后天|[0-9]{4}-[0-9]{2}-[0-9]{2}|每天|每周[一二三四五六日天])\s*"
    r"(?P<period>早上|上午|中午|下午|晚上|凌晨)?\s*"
    rf"(?P<hour>{_NUMBER})(?:[：:](?P<minute>[0-9]{{2}})|点(?:(?P<half>半)|(?P<mins>{_NUMBER})分?)?)"
    r"\s*[,，]?\s*(?P<action>提醒我|自动运行|自动执行|运行|执行)\s*(?P<colon>[：:]?)\s*(?P<content>.+)"
)
_HELP = (
    "请单独说明日期、时间和内容，例如“明天下午三点提醒我检查观测数据”或"
    "“每周一上午九点提醒我整理周报”。文字提醒只进消息，不执行。"
    "需要无人值守运行请明确说“每天上午九点自动运行：整理日报”。"
    "也可说“查看提醒”“查看定时任务”，或“取消提醒/定时任务 完整编号”。"
)


def schedule_intent(text: str) -> bool:
    return bool(
        re.search(
            r"提醒我|定时任务|自动(?:运行|执行)|(?:查看|取消|停止|查询|列出|我的|设置|创建).{0,8}提醒",
            text,
        )
    )


def _number(value: str) -> int:
    if value.isascii():
        return int(value)
    digits = "零一二三四五六七八九"
    value = value.replace("两", "二")
    if value in digits and len(value) == 1:
        return digits.index(value)
    if re.fullmatch(r"[二三四五]?十[一二三四五六七八九]?", value):
        tens, ones = value.split("十")
        return digits.index(tens or "一") * 10 + digits.index(ones or "零")
    raise ValueError


def _clock(match: re.Match) -> tuple[int, int]:
    hour = _number(match["hour"])
    minute = 30 if match["half"] else _number(match["minute"] or match["mins"] or "0")
    period = match["period"]
    if period in {"下午", "晚上"} and 1 <= hour <= 11:
        hour += 12
    elif period == "中午" and hour in (11, 12, 1):
        hour = 13 if hour == 1 else hour
    elif period in {"早上", "上午", "凌晨"} and 0 <= hour < 12:
        pass
    elif period or hour > 23 or (1 <= hour <= 12 and not match["minute"]):
        raise ValueError
    if minute > 59:
        raise ValueError
    return hour, minute


def _when(
    match: re.Match, timezone: str, requested_at: datetime
) -> tuple[str | None, str]:
    try:
        zone = ZoneInfo(timezone)
    except (ZoneInfoNotFoundError, ValueError):
        raise TaskError(
            "validation_error", "时区无效，请在日期前注明北京时间、UTC 或 IANA 时区。"
        ) from None
    day = match["day"]
    now = cron._utcnow()
    try:
        hour, minute = _clock(match)
        if day.startswith("每"):
            weekday = (
                "*"
                if day == "每天"
                else str("日一二三四五六".index(day[-1].replace("天", "日")))
            )
            schedule = f"{minute} {hour} * * {weekday}"
            fire = cron.compute_next_run_at(
                {"schedule": schedule, "timezone": timezone}, after=now
            )
            if not fire:
                raise ValueError
            return schedule, fire
        if day.endswith("天"):
            date = requested_at.astimezone(zone).date() + timedelta(
                days=("今天", "明天", "后天").index(day)
            )
        else:
            date = datetime.fromisoformat(day).date()
        local = datetime(date.year, date.month, date.day, hour, minute, tzinfo=zone)
        if (
            local.utcoffset() != local.replace(fold=1).utcoffset()
            or local.astimezone(UTC) <= now
        ):
            raise ValueError
        return None, cron._iso(local)
    except (ValueError, OverflowError):
        raise TaskError(
            "validation_error",
            "时间已过、无效或有歧义，请指定未来的明确时间（如明天 15:00）。",
        ) from None


def _check_background_model(turn: dict, config) -> None:
    from jw.codex_runtime.service import UnsupportedCodexModelError, map_jw_model

    try:
        current = map_jw_model(turn.get("model_provider"), turn.get("model"))
        default = map_jw_model(config.provider, config.model)
        if current and default and current[0] == default[0]:
            return
    except UnsupportedCodexModelError:
        pass
    raise TaskError(
        "model_unavailable",
        "当前会话不支持用默认账号后台运行。请在定时任务面板核实账号后设置，未创建任务。",
        403,
    )


def _item(row: dict) -> dict:
    due = row["nextRunAt"]
    return {
        "id": row.get("id") or row["jobId"],
        "content": row.get("content") or row["prompt"],
        "timezone": row["timezone"],
        "schedule": row["schedule"],
        "nextRunAt": due,
        "nextLocal": datetime.fromisoformat(due)
        .astimezone(ZoneInfo(row["timezone"]) if row["timezone"] else None)
        .isoformat()
        if due
        else None,
    }


def _manage(text: str, owner: str) -> dict | None:
    match = _LIST.fullmatch(text) or _CANCEL.fullmatch(text)
    if not match:
        return None
    running = "定时任务" in text
    kind = "cron" if running else "reminder"
    target = match.groupdict().get("id")
    if not target:
        rows = (
            [
                job
                for job in cron.list_jobs(bot_owner=owner)
                if job["enabled"] and not job["archived"]
            ]
            if running
            else reminders.list_reminders(owner)
        )
        return {"kind": kind, "action": "list", "items": [_item(row) for row in rows]}
    try:
        if running:
            cron.update_job(
                target, {"enabled": False, "archived": True}, bot_owner=owner
            )
        elif not reminders.cancel_reminder(owner, target):
            raise KeyError(target)
    except KeyError:
        raise TaskError(
            "not_found", "未找到可取消的项目，请先查看本 bot 创建的提醒或定时任务。"
        ) from None
    return {"kind": kind, "action": "cancel", "id": target}


def handle_schedule(owner: str, turn: dict | None, wake: dict | None) -> dict:
    from jw.config import get_effective_config

    scope = (turn or {}).get("scope") or {}
    if (
        wake is not None
        or scope.get("mode") != "schedule"
        or not scope.get("scope_id")
        or scope.get("thread_id") != owner
        or turn.get("thread_id") != owner
        or turn.get("question") != scope.get("request")
        or turn.get("uploads")
    ):
        raise TaskError(
            "user_confirmation_required", "仅接受本轮用户直接发送的完整定时请求。", 403
        )
    text = re.sub(r"^(?:请(?:帮我)?|帮我|麻烦你?)\s*", "", scope["request"].strip())
    if len(text) > 600 or re.search(r"[\r\n\x00]", text):
        raise TaskError("validation_error", _HELP)
    if result := _manage(text, owner):
        return result
    if re.search(
        r"[?？]|(?:吗|么|呢|行不行|好不好|可以不)[。！!]*$|这句话|什么意思|举(?:个)?例|示例|暂不|先别|等我确认|只(?:是|做)测试|"
        r"(?:不(?:要|用|必|需(?:要)?)?|别|勿|无需|禁止)(?:再|真的|实际)?(?:创建|设置|添加|提醒|运行|执行|启动)",
        text,
    ):
        raise TaskError("user_confirmation_required", _HELP)
    match = _CREATE.fullmatch(text)
    if (
        not match
        or not (content := match["content"].strip())
        or content.startswith(("：", ":"))
        or not re.search(r"\w", content)
    ):
        raise TaskError("validation_error", _HELP)
    running = match["action"] != "提醒我"
    if running and (
        match["label"] == "提醒"
        or not match["colon"]
        or not (match["action"].startswith("自动") or match["label"] == "定时任务")
        or not match["day"].startswith("每")
        or re.search(
            r"提醒|swarm|研究集群|并行验证|派发|先审|待确认|只讨论|等我|确认后|先给我|如何|怎么|[<>@]|金乌任务动态",
            content,
            re.I,
        )
    ):
        raise TaskError("user_confirmation_required", _HELP)
    config = get_effective_config()
    if (
        not getattr(config, "enable_scheduler", True)
        or os.getenv("JW_CRON_SCHEDULER", "1") != "1"
    ):
        raise TaskError("scheduler_disabled", "定时功能已停用，未创建。")
    timezone = match["zone"] or getattr(config, "scheduler_default_timezone", "")
    if timezone == "北京时间":
        timezone = "Asia/Shanghai"
    if not timezone:
        from tzlocal import get_localzone_name

        timezone = get_localzone_name() or "UTC"
    schedule, due = _when(
        match, timezone, datetime.fromisoformat(scope["requested_at"])
    )
    if running:
        _check_background_model(turn, config)
        try:
            job = cron.create_job(
                name=content[:60],
                prompt=content,
                schedule=schedule,
                timezone=timezone,
                bot_owner=owner,
                request_id=scope["scope_id"],
            )
        except ValueError as exc:
            raise TaskError("schedule_conflict", f"未创建任务：{exc}", 409) from None
        return {"kind": "cron", "action": "create", **_item(job)}
    reminder = reminders.create_reminder(
        owner=owner,
        request_id=scope["scope_id"],
        content=content,
        schedule=schedule,
        timezone=timezone,
        next_run_at=due,
    )
    return {"kind": "reminder", "action": "create", **_item(reminder)}
