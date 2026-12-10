import json
from pathlib import Path

from jw.codex_runtime.usage_stats import build_usage_stats, collect_usage_events


def _write_rollout(
    directory: Path,
    name: str,
    *,
    session_id: str,
    source,
    model: str,
    records: list[dict],
) -> Path:
    day_dir = directory / "sessions" / "2026" / "12" / "09"
    day_dir.mkdir(parents=True, exist_ok=True)
    path = day_dir / f"rollout-{name}.jsonl"
    lines = [
        {
            "timestamp": "2026-12-09T10:00:00.000Z",
            "type": "session_meta",
            "payload": {
                "session_id": session_id,
                "id": session_id,
                "source": source,
            },
        },
    ]
    turn_ids: list[str] = []
    for record in records:
        turn_id = str(record["payload"].get("turn_id") or "")
        if turn_id and turn_id not in turn_ids:
            turn_ids.append(turn_id)
            lines.append(
                {
                    "timestamp": "2026-12-09T10:00:01.000Z",
                    "type": "turn_context",
                    "payload": {"turn_id": turn_id, "model": model},
                }
            )
    lines.extend(records)
    path.write_text(
        "\n".join(json.dumps(line) for line in lines) + "\n", encoding="utf-8"
    )
    return path


def _usage_record(
    ts: str, turn_id: str, *, input_tokens: int, output_tokens: int
) -> dict:
    return {
        "timestamp": ts,
        "type": "token_usage_record",
        "payload": {
            "thread_id": "s1",
            "turn_id": turn_id,
            "session_id": "s1",
            "usage": {
                "input_tokens": input_tokens,
                "cached_input_tokens": 0,
                "cache_write_input_tokens": 0,
                "output_tokens": output_tokens,
                "reasoning_output_tokens": 0,
                "total_tokens": input_tokens + output_tokens,
            },
        },
    }


def test_collect_events_classifies_chat_cron_and_subagent(tmp_path):
    registry = {
        "cron-thread-1": {
            "threadId": "jw-cron",
            "codexThreadId": "cron-thread-1",
            "kind": "cron",
            "title": "定时任务：日巡检",
        }
    }
    _write_rollout(
        tmp_path,
        "chat",
        session_id="chat-1",
        source="vscode",
        model="test/model-a",
        records=[
            _usage_record(
                "2026-12-09T02:30:00.000Z", "turn-1", input_tokens=100, output_tokens=10
            )
        ],
    )
    _write_rollout(
        tmp_path,
        "cron",
        session_id="cron-thread-1",
        source="vscode",
        model="test/model-a",
        records=[
            _usage_record(
                "2026-12-09T03:30:00.000Z", "turn-9", input_tokens=50, output_tokens=5
            )
        ],
    )
    _write_rollout(
        tmp_path,
        "subagent",
        session_id="sub-1",
        source={
            "subagent": {
                "thread_spawn": {
                    "parent_thread_id": "chat-1",
                    "depth": 1,
                    "agent_nickname": "Laplace",
                    "agent_role": "scientific-data",
                }
            }
        },
        model="test/model-b",
        records=[
            _usage_record(
                "2026-12-09T04:30:00.000Z", "turn-2", input_tokens=200, output_tokens=20
            )
        ],
    )

    events = collect_usage_events(tmp_path, registry=registry)
    by_source = {(event.source, event.source_label): event for event in events}
    assert ("chat", "对话") in by_source
    assert ("cron", "定时任务：日巡检") in by_source
    assert ("subagent", "子代理 · Laplace · scientific-data") in by_source


def test_build_usage_stats_aggregates_models_days_and_cost(tmp_path):
    registry: dict[str, dict] = {}
    # 2026-12-09 10:30 local (UTC+8) -> 02:30Z; 2026-12-08 20:00 local -> 12-08T12:00Z
    _write_rollout(
        tmp_path,
        "a",
        session_id="chat-1",
        source="vscode",
        model="test/model-a",
        records=[
            _usage_record(
                "2026-12-09T02:30:00.000Z",
                "turn-1",
                input_tokens=1_000_000,
                output_tokens=500_000,
            ),
            _usage_record(
                "2026-12-08T12:00:00.000Z",
                "turn-2",
                input_tokens=1_000_000,
                output_tokens=500_000,
            ),
            _usage_record(
                "2026-12-09T02:35:00.000Z",
                "turn-1",
                input_tokens=10,
                output_tokens=5,
            ),
        ],
    )
    _write_rollout(
        tmp_path,
        "b",
        session_id="chat-2",
        source="vscode",
        model="test/model-b",
        records=[
            _usage_record(
                "2026-12-09T06:00:00.000Z", "turn-1", input_tokens=100, output_tokens=50
            )
        ],
    )

    stats = build_usage_stats(
        days=7,
        tz="Asia/Shanghai",
        codex_home=tmp_path,
        registry=registry,
        price_table={
            "test/model-a": {
                "inputUsdPerMTokens": 1.0,
                "outputUsdPerMTokens": 4.0,
            }
        },
        # 2026-12-10 12:00 local (Asia/Shanghai).
        now=1_796_875_200,
    )

    assert stats["rangeStart"] == "2026-12-04"
    assert stats["rangeEnd"] == "2026-12-10"
    # model-a: 2M input + 1M output = $6; model-b unpriced, so the totals keep
    # the priced subtotal while the unpriced model is reported separately.
    assert stats["totals"]["totalTokens"] == 3_000_165
    assert stats["totals"]["requests"] == 4
    assert stats["totals"]["turns"] == 3
    assert stats["totals"]["unpricedModels"] == ["test/model-b"]
    assert round(stats["totals"]["costUsd"], 4) == 6.0

    model_a = next(row for row in stats["byModel"] if row["model"] == "test/model-a")
    assert model_a["totalTokens"] == 3_000_015
    assert round(model_a["costUsd"], 4) == 6.0
    model_b = next(row for row in stats["byModel"] if row["model"] == "test/model-b")
    assert model_b["costUsd"] is None
    assert model_b["priced"] is False

    # The chat source mixes priced and unpriced models: keep the priced
    # subtotal and flag the row as incomplete instead of hiding the $6.
    chat_source = next(row for row in stats["bySource"] if row["kind"] == "chat")
    assert round(chat_source["costUsd"], 4) == 6.0
    assert chat_source["priced"] is False

    by_date = {day["date"]: day for day in stats["daily"]}
    assert by_date["2026-12-09"]["totalTokens"] == 1_500_165
    assert by_date["2026-12-08"]["totalTokens"] == 1_500_000
    assert by_date["2026-12-04"]["totalTokens"] == 0
    # Mixed day: priced subtotal kept, priced flag marks incompleteness.
    assert round(by_date["2026-12-09"]["costUsd"], 4) == 3.0
    assert by_date["2026-12-09"]["priced"] is False
    assert by_date["2026-12-08"]["costUsd"] == 3.0
    assert by_date["2026-12-08"]["priced"] is True
    assert by_date["2026-12-04"]["costUsd"] is None
    assert by_date["2026-12-09"]["byModel"] == {
        "test/model-a": 1_500_015,
        "test/model-b": 150,
    }
    # Per-day per-model cost drives the USD trend chart; unpriced models stay absent.
    assert by_date["2026-12-08"]["byModelCost"] == {"test/model-a": 3.0}
    assert round(by_date["2026-12-09"]["byModelCost"]["test/model-a"], 5) == 3.00003
    assert "test/model-b" not in by_date["2026-12-09"]["byModelCost"]

    heat_by_date = {row["date"]: row["hours"] for row in stats["heatmap"]}
    assert heat_by_date["2026-12-09"][10] == 1_500_015
    assert heat_by_date["2026-12-08"][20] == 1_500_000
    assert heat_by_date["2026-12-09"][0] is None

    summary = stats["summary"]
    assert summary["peakHour"] == 10
    assert summary["activeHourFrom"] == 10
    assert summary["activeHourTo"] == 20
    assert summary["activeDays"] == 2
    assert summary["longestStreakDays"] == 2
    assert summary["threads"] == 2
    # Slots = (date, hour) cells: 12-08 20:00, 12-09 10:00, 12-09 14:00.
    assert summary["totalSlots"] == 7 * 24
    assert summary["activeSlots"] == 3
    assert summary["avgTokensPerActiveSlot"] == round(3_000_165 / 3)
    assert summary["peakSlot"] == {
        "date": "2026-12-09",
        "hour": 10,
        "tokens": 1_500_015,
    }
    assert summary["longestStreakSlots"] == 1

    hourly = {(row["date"], row["hour"]): row for row in stats["hourly"]}
    assert len(stats["hourly"]) == 7 * 24
    assert hourly[("2026-12-09", 14)]["byModel"] == {"test/model-b": 150}
    assert hourly[("2026-12-09", 14)]["byModelCost"] == {}
    assert hourly[("2026-12-08", 20)]["byModelCost"] == {"test/model-a": 3.0}


def test_build_usage_stats_empty_home(tmp_path):
    stats = build_usage_stats(
        days=7,
        tz="Asia/Shanghai",
        codex_home=tmp_path,
        registry={},
        price_table={},
        now=1765348800,
    )
    assert stats["ok"] is True
    assert stats["totals"]["totalTokens"] == 0
    assert stats["summary"]["longestStreakDays"] == 0
    assert stats["summary"]["peakHour"] is None
    assert stats["byModel"] == []
    assert len(stats["daily"]) == 7


def test_collect_usage_events_deduplicates_inherited_fork_records(tmp_path):
    # A forked thread can copy its parent's history into a second rollout.
    # The same record then appears twice and must count once.
    record = _usage_record(
        "2026-12-09T02:30:00.000Z", "turn-1", input_tokens=1_000, output_tokens=100
    )
    _write_rollout(
        tmp_path,
        "parent",
        session_id="parent-1",
        source="vscode",
        model="test/model-a",
        records=[record],
    )
    _write_rollout(
        tmp_path,
        "fork",
        session_id="fork-1",
        source="vscode",
        model="test/model-a",
        records=[record],
    )

    events = collect_usage_events(tmp_path, registry={})
    assert len(events) == 1
    assert events[0].total_tokens == 1_100


def test_build_usage_stats_reports_undecodable_compressed_rollouts(tmp_path):
    _write_rollout(
        tmp_path,
        "plain",
        session_id="chat-1",
        source="vscode",
        model="test/model-a",
        records=[
            _usage_record(
                "2026-12-09T02:30:00.000Z",
                "turn-1",
                input_tokens=100,
                output_tokens=10,
            )
        ],
    )
    # An unreadable compressed rollout must be surfaced, not silently dropped.
    day_dir = tmp_path / "sessions" / "2026" / "12" / "09"
    (day_dir / "rollout-cold.jsonl.zst").write_bytes(b"not a zstd stream")

    stats = build_usage_stats(
        days=7,
        tz="Asia/Shanghai",
        codex_home=tmp_path,
        registry={},
        price_table={},
        now=1_796_875_200,
    )
    assert stats["skippedCompressedRollouts"] == 1
    assert stats["totals"]["requests"] == 1
