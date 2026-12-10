"""Token usage statistics aggregated from local Codex rollout transcripts.

The Codex app-server persists one JSONL rollout per thread under
``<codex-home>/sessions/YYYY/MM/DD/``. Three record types matter here:

- ``session_meta`` — thread identity plus the creator surface. JW spawns
  sub-agents with a structured ``source`` payload carrying the parent thread
  and the agent's nickname/role; ordinary threads report a plain client name.
- ``turn_context`` — the model that served each turn.
- ``token_usage_record`` — one per model response, with that response's own
  incremental usage under ``usage`` (the ``turn_token_usage`` and
  ``thread_token_usage`` rollups are cumulative and ignored here).

JW thread records classify threads further: cron-scheduler threads carry
``kind: "cron"`` in the runtime state. Everything else that was not spawned as
a sub-agent counts as a webui chat thread.

Prices are not recorded anywhere in the system, so cost estimation reads an
optional local price table (``usage_prices.json`` in the JW config directory).
Models without a price entry are reported as unpriced instead of guessing.
"""

from __future__ import annotations

import io
import json
import os
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, TextIO
from zoneinfo import ZoneInfo

from jw.codex_runtime.process import (
    default_runtime_state_dir,
    isolated_codex_home,
)

DEFAULT_DAYS = 7
MIN_DAYS = 1
MAX_DAYS = 90

# USD per 1M tokens. Missing sub-rates fall back to the plain input rate so a
# one-line price entry is enough for approximate cost.
PRICE_INPUT_FIELD = "inputUsdPerMTokens"
PRICE_FIELDS = (
    "inputUsdPerMTokens",
    "cachedInputUsdPerMTokens",
    "cacheWriteUsdPerMTokens",
    "outputUsdPerMTokens",
)
PRICE_FILE_NAME = "usage_prices.json"

SOURCE_CHAT = "chat"
SOURCE_CRON = "cron"
SOURCE_SUBAGENT = "subagent"
SOURCE_LABELS = {
    SOURCE_CHAT: "对话",
    SOURCE_CRON: "定时任务",
    SOURCE_SUBAGENT: "子代理",
}


def _jw_config_dir() -> Path:
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg).expanduser() if xdg else Path.home() / ".config"
    return base / "jw"


def price_table_path() -> Path:
    return _jw_config_dir() / PRICE_FILE_NAME


def load_price_table() -> dict[str, dict[str, float]]:
    """Read the optional per-model price table written by the local user."""
    try:
        raw = json.loads(price_table_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    table: dict[str, dict[str, float]] = {}
    for model, rates in raw.items():
        if not isinstance(model, str) or not isinstance(rates, dict):
            continue
        entry: dict[str, float] = {}
        for field in PRICE_FIELDS:
            value = rates.get(field)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                if value >= 0:
                    entry[field] = float(value)
        if PRICE_INPUT_FIELD in entry or "outputUsdPerMTokens" in entry:
            table[model] = entry
    return table


def _model_cost(
    entry: dict[str, float] | None,
    *,
    input_tokens: int,
    cached_input_tokens: int,
    cache_write_input_tokens: int,
    output_tokens: int,
) -> float | None:
    if entry is None:
        return None
    input_rate = entry.get(PRICE_INPUT_FIELD)
    output_rate = entry.get("outputUsdPerMTokens")
    if input_rate is None and output_rate is None:
        return None
    if input_rate is None:
        input_rate = 0.0
    cached_rate = entry.get("cachedInputUsdPerMTokens", input_rate)
    cache_write_rate = entry.get("cacheWriteUsdPerMTokens", input_rate)
    if output_rate is None:
        output_rate = 0.0
    billed_input = max(0, input_tokens - cached_input_tokens - cache_write_input_tokens)
    return (
        billed_input * input_rate
        + cached_input_tokens * cached_rate
        + cache_write_input_tokens * cache_write_rate
        + output_tokens * output_rate
    ) / 1_000_000


@dataclass
class UsageEvent:
    ts: float
    session_id: str
    turn_id: str
    model: str
    input_tokens: int
    cached_input_tokens: int
    cache_write_input_tokens: int
    output_tokens: int
    reasoning_output_tokens: int
    total_tokens: int
    source: str
    source_label: str


def _int(value: Any) -> int:
    if isinstance(value, bool) or value is None:
        return 0
    if isinstance(value, (int, float)):
        return max(0, int(value))
    return 0


def _subagent_label(source: Any) -> str | None:
    """Return a display label for a sub-agent spawn, or None if not one."""
    if not isinstance(source, dict):
        return None
    spawn = source.get("subagent")
    if not isinstance(spawn, dict):
        return None
    info = spawn.get("thread_spawn")
    if not isinstance(info, dict):
        return None
    nickname = str(info.get("agent_nickname") or "").strip()
    role = str(info.get("agent_role") or info.get("agent_path") or "").strip()
    parts = [part for part in (nickname, role) if part]
    if not parts:
        return "子代理"
    return f"子代理 · {' · '.join(parts)}"


def _thread_registry() -> dict[str, dict[str, Any]]:
    """Map codex thread id → JW thread record, live when possible."""
    try:
        from jw.codex_runtime.service import codex_runtime_service

        threads = codex_runtime_service()._threads
    except Exception:
        threads = _persisted_threads()
    registry: dict[str, dict[str, Any]] = {}
    for record in threads.values():
        if not isinstance(record, dict):
            continue
        codex_id = record.get("codexThreadId")
        if isinstance(codex_id, str) and codex_id:
            registry[_codex_id_key(codex_id)] = record
    return registry


def _codex_id_key(codex_thread_id: str) -> str:
    return codex_thread_id.strip().lower()


def _persisted_threads() -> dict[str, dict[str, Any]]:
    state_path = default_runtime_state_dir() / "runtime-state.json"
    try:
        raw = json.loads(state_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    threads = raw.get("threads")
    return threads if isinstance(threads, dict) else {}


def _classify_source(
    source: Any, registry: dict[str, dict[str, Any]], codex_thread_id: str
) -> tuple[str, str]:
    subagent = _subagent_label(source)
    if subagent:
        return SOURCE_SUBAGENT, subagent
    record = registry.get(_codex_id_key(codex_thread_id))
    if record and record.get("kind") == "cron":
        title = str(record.get("title") or "").strip()
        return SOURCE_CRON, title or SOURCE_LABELS[SOURCE_CRON]
    return SOURCE_CHAT, SOURCE_LABELS[SOURCE_CHAT]


def _usage_event_from_payload(payload: dict[str, Any]) -> dict[str, int] | None:
    usage = payload.get("usage")
    if not isinstance(usage, dict):
        return None
    fields = {
        "input_tokens": _int(usage.get("input_tokens")),
        "cached_input_tokens": _int(usage.get("cached_input_tokens")),
        "cache_write_input_tokens": _int(usage.get("cache_write_input_tokens")),
        "output_tokens": _int(usage.get("output_tokens")),
        "reasoning_output_tokens": _int(usage.get("reasoning_output_tokens")),
        "total_tokens": _int(usage.get("total_tokens")),
    }
    if not any(fields.values()):
        return None
    if not fields["total_tokens"]:
        fields["total_tokens"] = fields["input_tokens"] + fields["output_tokens"]
    return fields


def collect_usage_events(
    codex_home: Path | None = None,
    *,
    registry: dict[str, dict[str, Any]] | None = None,
    skipped_compressed: list[Path] | None = None,
) -> list[UsageEvent]:
    """Parse every local rollout transcript into per-response usage events.

    Compressed (``.jsonl.zst``) rollouts are decoded when a zstd library is
    available; otherwise they are counted through ``skipped_compressed`` so
    the caller can surface the omission instead of silently dropping usage.
    """
    home = codex_home or isolated_codex_home(default_runtime_state_dir())
    sessions_dir = home / "sessions"
    if registry is None:
        registry = _thread_registry()
    events: list[UsageEvent] = []
    if not sessions_dir.is_dir():
        return events
    paths = sorted(sessions_dir.rglob("rollout-*.jsonl")) + sorted(
        sessions_dir.rglob("rollout-*.jsonl.zst")
    )
    # Forked threads can carry a copy of their parent's history; the same
    # record then appears in more than one rollout. Identity = the record's
    # own turn/timestamp/usage, so copies collapse while genuine retries
    # (which get fresh timestamps) stay distinct.
    seen_records: set[tuple[Any, ...]] = set()
    for path in paths:
        try:
            file_events = _parse_rollout(path, registry, seen_records)
        except Exception:
            file_events = None
        if file_events is None:
            if skipped_compressed is not None:
                skipped_compressed.append(path)
            continue
        events.extend(file_events)
    return events


def _open_rollout_text(path: Path) -> TextIO | None:
    if path.suffix != ".zst":
        return path.open("r", encoding="utf-8", errors="replace")
    try:
        import zstandard  # type: ignore[import-not-found]
    except ImportError:
        try:
            from compression import zstd  # type: ignore[import-not-found]
        except ImportError:
            return None
        return io.TextIOWrapper(
            io.BufferedReader(zstd.ZstdFile(path, "rb")),  # type: ignore[attr-defined]
            encoding="utf-8",
            errors="replace",
        )
    reader = zstandard.ZstdDecompressor().stream_reader(path.open("rb"))
    return io.TextIOWrapper(reader, encoding="utf-8", errors="replace")


def _parse_rollout(
    path: Path,
    registry: dict[str, dict[str, Any]],
    seen_records: set[tuple[Any, ...]] | None = None,
) -> list[UsageEvent] | None:
    session_id = ""
    codex_thread_id = ""
    source: Any = None
    source_resolved: tuple[str, str] | None = None
    turn_models: dict[str, str] = {}
    events: list[UsageEvent] = []
    try:
        handle = _open_rollout_text(path)
    except OSError:
        return events
    if handle is None:
        return None
    with handle:
        for line in handle:
            try:
                record = json.loads(line)
            except ValueError:
                continue
            if not isinstance(record, dict):
                continue
            kind = record.get("type")
            payload = record.get("payload")
            if not isinstance(payload, dict):
                continue
            if kind == "session_meta":
                session_id = str(payload.get("session_id") or "")
                codex_thread_id = str(payload.get("id") or session_id)
                source = payload.get("source")
                source_resolved = _classify_source(source, registry, codex_thread_id)
            elif kind == "turn_context":
                model = str(payload.get("model") or "").strip()
                turn_id = str(payload.get("turn_id") or "")
                if model and turn_id:
                    turn_models[turn_id] = model
            elif kind == "token_usage_record":
                fields = _usage_event_from_payload(payload)
                if fields is None:
                    continue
                if source_resolved is None:
                    source_resolved = _classify_source(
                        source, registry, codex_thread_id or session_id
                    )
                turn_id = str(payload.get("turn_id") or "")
                timestamp = record.get("timestamp")
                ts = _parse_timestamp(timestamp)
                if ts is None:
                    continue
                if seen_records is not None:
                    record_key = (
                        turn_id,
                        timestamp,
                        fields["input_tokens"],
                        fields["cached_input_tokens"],
                        fields["cache_write_input_tokens"],
                        fields["output_tokens"],
                        fields["total_tokens"],
                    )
                    if record_key in seen_records:
                        continue
                    seen_records.add(record_key)
                events.append(
                    UsageEvent(
                        ts=ts,
                        session_id=session_id or str(payload.get("session_id") or ""),
                        turn_id=turn_id,
                        model=turn_models.get(turn_id, "未知模型"),
                        source=source_resolved[0],
                        source_label=source_resolved[1],
                        **fields,
                    )
                )
    return events


def _parse_timestamp(value: Any) -> float | None:
    if not isinstance(value, str) or not value:
        return None
    text = value.strip()
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        try:
            parsed = datetime.fromtimestamp(float(text))
        except (TypeError, ValueError, OSError):
            return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=ZoneInfo("UTC"))
    return parsed.timestamp()


def _resolve_timezone(name: str | None) -> ZoneInfo:
    if name:
        try:
            return ZoneInfo(name)
        except Exception:
            pass
    return datetime.now().astimezone().tzinfo or ZoneInfo("UTC")  # type: ignore[return-value]


def _source_row(source: str, label: str) -> dict[str, Any]:
    return {
        # Unique per row: two cron threads with different titles share a kind.
        "id": f"{source}:{label}",
        "label": label or SOURCE_LABELS.get(source, source),
        "kind": source,
        "requests": 0,
        "turns": set(),
        "totalTokens": 0,
        "inputTokens": 0,
        "outputTokens": 0,
        "costUsd": 0.0,
        # False once any event lacks a price (row is then incomplete), while
        # costUsd keeps the priced subtotal so known charges stay visible.
        "priced": True,
        "pricedSeen": False,
    }


def build_usage_stats(
    *,
    days: int = DEFAULT_DAYS,
    tz: str | None = None,
    codex_home: Path | None = None,
    registry: dict[str, dict[str, Any]] | None = None,
    price_table: dict[str, dict[str, float]] | None = None,
    now: float | None = None,
) -> dict[str, Any]:
    """Aggregate usage events into the payload consumed by the stats page."""
    days = max(MIN_DAYS, min(MAX_DAYS, int(days)))
    timezone = _resolve_timezone(tz)
    prices = price_table if price_table is not None else load_price_table()
    skipped_compressed: list[Path] = []
    events = collect_usage_events(
        codex_home, registry=registry, skipped_compressed=skipped_compressed
    )

    now_ts = now if now is not None else time.time()
    now_local = datetime.fromtimestamp(now_ts, timezone)
    start_date = (now_local - timedelta(days=days - 1)).date()
    dates = [
        (start_date + timedelta(days=offset)).isoformat() for offset in range(days)
    ]

    totals = {
        "requests": 0,
        "inputTokens": 0,
        "cachedInputTokens": 0,
        "cacheWriteInputTokens": 0,
        "outputTokens": 0,
        "reasoningOutputTokens": 0,
        "totalTokens": 0,
    }
    turns: set[tuple[str, str]] = set()
    threads: set[str] = set()
    by_model: dict[str, dict[str, Any]] = {}
    by_source: dict[tuple[str, str], dict[str, Any]] = {}
    daily: dict[str, dict[str, Any]] = {
        date: {
            "date": date,
            "requests": 0,
            "totalTokens": 0,
            "inputTokens": 0,
            "outputTokens": 0,
            "costUsd": 0.0,
            "priced": True,
            "pricedSeen": False,
            "byModel": {},
            "byModelCost": {},
        }
        for date in dates
    }
    heat: dict[str, list[float | None]] = {date: [None] * 24 for date in dates}
    # Per-hour, per-model tokens for the trend chart: {date: [{model: n}] * 24}.
    hourly_models: dict[str, list[dict[str, int]]] = {
        date: [{} for _ in range(24)] for date in dates
    }
    hourly_model_cost: dict[str, list[dict[str, float]]] = {
        date: [{} for _ in range(24)] for date in dates
    }
    hours_seen: set[int] = set()
    hour_totals: dict[int, int] = {}
    cost_total = 0.0
    cost_priced = False
    unpriced_models: set[str] = set()

    for event in events:
        local = datetime.fromtimestamp(event.ts, timezone)
        date_key = local.date().isoformat()
        day = daily.get(date_key)
        if day is None:
            continue
        hour = local.hour
        tokens = event.total_tokens
        model_row = by_model.setdefault(
            event.model,
            {
                "model": event.model,
                "requests": 0,
                "turns": set(),
                "inputTokens": 0,
                "outputTokens": 0,
                "totalTokens": 0,
                "costUsd": 0.0,
                "priced": True,
                "pricedSeen": False,
            },
        )
        source_key = (event.source, event.source_label)
        source_row = by_source.setdefault(source_key, _source_row(*source_key))

        cost = _model_cost(
            prices.get(event.model),
            input_tokens=event.input_tokens,
            cached_input_tokens=event.cached_input_tokens,
            cache_write_input_tokens=event.cache_write_input_tokens,
            output_tokens=event.output_tokens,
        )

        totals["requests"] += 1
        totals["inputTokens"] += event.input_tokens
        totals["cachedInputTokens"] += event.cached_input_tokens
        totals["cacheWriteInputTokens"] += event.cache_write_input_tokens
        totals["outputTokens"] += event.output_tokens
        totals["reasoningOutputTokens"] += event.reasoning_output_tokens
        totals["totalTokens"] += tokens
        turns.add((event.session_id, event.turn_id))
        threads.add(event.session_id)

        model_row["requests"] += 1
        model_row["turns"].add((event.session_id, event.turn_id))
        model_row["inputTokens"] += event.input_tokens
        model_row["outputTokens"] += event.output_tokens
        model_row["totalTokens"] += tokens
        source_row["requests"] += 1
        source_row["turns"].add((event.session_id, event.turn_id))
        source_row["inputTokens"] += event.input_tokens
        source_row["outputTokens"] += event.output_tokens
        source_row["totalTokens"] += tokens

        day["requests"] += 1
        day["totalTokens"] += tokens
        day["inputTokens"] += event.input_tokens
        day["outputTokens"] += event.output_tokens
        day["byModel"][event.model] = day["byModel"].get(event.model, 0) + tokens

        if heat[date_key][hour] is None:
            heat[date_key][hour] = 0
        heat[date_key][hour] += tokens  # type: ignore[operator]
        bucket = hourly_models[date_key][hour]
        bucket[event.model] = bucket.get(event.model, 0) + tokens
        if cost is not None:
            cost_bucket = hourly_model_cost[date_key][hour]
            cost_bucket[event.model] = cost_bucket.get(event.model, 0.0) + cost
        hours_seen.add(hour)
        hour_totals[hour] = hour_totals.get(hour, 0) + tokens

        if cost is None:
            unpriced_models.add(event.model)
            model_row["priced"] = False
            source_row["priced"] = False
            day["priced"] = False
        else:
            cost_total += cost
            cost_priced = True
            model_row["costUsd"] += cost
            model_row["pricedSeen"] = True
            source_row["costUsd"] += cost
            source_row["pricedSeen"] = True
            day["costUsd"] += cost
            day["pricedSeen"] = True
            day["byModelCost"][event.model] = (
                day["byModelCost"].get(event.model, 0.0) + cost
            )

    model_rows = []
    for row in by_model.values():
        row["turns"] = len(row.pop("turns"))
        row["costUsd"] = round(row["costUsd"], 4) if row.pop("pricedSeen") else None
        model_rows.append(row)
    model_rows.sort(key=lambda row: row["totalTokens"], reverse=True)

    source_rows = []
    for row in by_source.values():
        row["turns"] = len(row.pop("turns"))
        # Keep the priced subtotal for mixed rows; `priced` marks incompleteness.
        row["costUsd"] = round(row["costUsd"], 4) if row.pop("pricedSeen") else None
        source_rows.append(row)
    source_rows.sort(key=lambda row: row["totalTokens"], reverse=True)

    for day in daily.values():
        day["costUsd"] = round(day["costUsd"], 4) if day.pop("pricedSeen") else None

    active_dates = [date for date in dates if daily[date]["totalTokens"] > 0]
    streak = _longest_streak(active_dates)
    peak_hour = (
        max(hour_totals, key=lambda hour: hour_totals[hour]) if hour_totals else None
    )
    # Slot = one (date, hour) cell. Peak/active/streak counted over the
    # chronological sequence of all slots in range, like the reference card.
    slot_values = [
        (date, hour, heat[date][hour] or 0) for date in dates for hour in range(24)
    ]
    active_slots = sum(1 for _, _, value in slot_values if value > 0)
    peak_slot = max(slot_values, key=lambda slot: slot[2]) if active_slots else None
    slot_streak = 0
    run = 0
    for _, _, value in slot_values:
        run = run + 1 if value > 0 else 0
        slot_streak = max(slot_streak, run)

    summary = {
        "totalTokens": totals["totalTokens"],
        "requests": totals["requests"],
        "turns": len(turns),
        "threads": len(threads),
        "avgTokensPerTurn": (round(totals["totalTokens"] / len(turns)) if turns else 0),
        "peakHour": peak_hour,
        "peakHourTokens": hour_totals.get(peak_hour) if peak_hour is not None else None,
        "activeHourFrom": min(hours_seen) if hours_seen else None,
        "activeHourTo": max(hours_seen) if hours_seen else None,
        "activeHours": len(hours_seen),
        "activeDays": len(active_dates),
        "longestStreakDays": streak,
        "totalSlots": len(slot_values),
        "activeSlots": active_slots,
        "avgTokensPerActiveSlot": (
            round(totals["totalTokens"] / active_slots) if active_slots else 0
        ),
        "peakSlot": (
            {"date": peak_slot[0], "hour": peak_slot[1], "tokens": peak_slot[2]}
            if peak_slot
            else None
        ),
        "longestStreakSlots": slot_streak,
    }

    return {
        "ok": True,
        "generatedAt": datetime.now().astimezone().isoformat(),
        "days": days,
        "tz": str(timezone),
        "rangeStart": dates[0],
        "rangeEnd": dates[-1],
        "totals": {
            **totals,
            "turns": len(turns),
            "threads": len(threads),
            # Priced subtotal; None only when nothing at all could be priced.
            "costUsd": round(cost_total, 4) if cost_priced else None,
            "unpricedModels": sorted(unpriced_models),
        },
        "summary": summary,
        "byModel": model_rows,
        "bySource": source_rows,
        "daily": [daily[date] for date in dates],
        "heatmap": [{"date": date, "hours": heat[date]} for date in dates],
        "hourly": [
            {
                "date": date,
                "hour": hour,
                "byModel": hourly_models[date][hour],
                "byModelCost": {
                    model: round(value, 6)
                    for model, value in hourly_model_cost[date][hour].items()
                },
            }
            for date in dates
            for hour in range(24)
        ],
        "prices": {
            "file": str(price_table_path()),
            "configuredModels": sorted(prices),
        },
        # Compressed rollouts we could not decode (no zstd library available).
        "skippedCompressedRollouts": len(skipped_compressed),
    }


def _longest_streak(dates: list[str]) -> int:
    if not dates:
        return 0
    streak = 1
    best = 1
    previous: datetime | None = None
    for value in dates:
        current = datetime.strptime(value, "%Y-%m-%d")
        if previous is not None and (current - previous).days == 1:
            streak += 1
        else:
            streak = 1
        best = max(best, streak)
        previous = current
    return best
