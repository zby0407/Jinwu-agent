"""Formatting helpers for native conversation metadata."""

from datetime import UTC, datetime


def short_thread_id(thread_id: str) -> str:
    return thread_id[:8]


def _format_relative_time(iso_ts: str | None) -> str:
    if not iso_ts:
        return ""
    try:
        moment = datetime.fromisoformat(iso_ts)
        if moment.tzinfo is None:
            moment = moment.replace(tzinfo=UTC)
        seconds = int((datetime.now(UTC) - moment).total_seconds())
        if seconds < 60:
            return "just now"
        minutes = seconds // 60
        if minutes < 60:
            return f"{minutes} min ago"
        hours = minutes // 60
        if hours < 24:
            return f"{hours} hour{'s' if hours != 1 else ''} ago"
        days = hours // 24
        if days < 30:
            return f"{days} day{'s' if days != 1 else ''} ago"
        return f"{days // 30} month{'s' if days // 30 != 1 else ''} ago"
    except (ValueError, TypeError):
        return ""
