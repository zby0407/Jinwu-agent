"""金乌 bot follow-up: durable outbox wakes driven by task activity."""

from __future__ import annotations

import asyncio
import json
import logging
from pathlib import Path
from typing import Any

from jw.bot.service import (
    DELIVERED,
    FAILED,
    QUEUED,
    WAKE_MARKER,
    bot_thread_id,
    enqueue_wake,
    ensure_bot_binding,
    init_task_cursors,
    pending_activity,
    queued_wake,
    read_bot_state,
    settle_wake,
    count_wake_attempt,
    write_bot_state,
)
from jw.tasks.service import TaskService, now

logger = logging.getLogger(__name__)

_LOOP_SECONDS = 3.0
_MAX_ATTEMPTS = 20
_WAKE_COOLDOWN_SECONDS = 60.0
_KEEP_SETTLED = 50

_services: dict[str, TaskService] = {}


def _service(base: str) -> TaskService:
    if base not in _services:
        _services.setdefault(base, TaskService(base))
    return _services[base]


def _harvest_swarm_settled_memory(
    service: TaskService, summary: dict[str, Any]
) -> None:
    """Record a concise delegation observation when a research swarm settles."""
    try:
        from jw.bot.service import (
            record_delegation_memory,
            resolve_task_project_workspace,
        )

        code = str(summary.get("code") or summary.get("swarm_id") or "")
        title = str(summary.get("title") or "")
        progress = summary.get("progress") or {}
        branches = summary.get("branches") or []
        branch_notes = []
        project_ws = None
        for br in branches[:8]:
            if not isinstance(br, dict):
                continue
            b_key = br.get("branch_key") or ""
            b_state = br.get("branch_state") or ""
            concl = str(br.get("conclusion") or "").strip()[:160]
            line = f"- {b_key} [{b_state}]" + (f": {concl}" if concl else "")
            branch_notes.append(line)
            if project_ws is None and br.get("task_id"):
                try:
                    t_doc = service.get(br["task_id"])["task"]
                    project_ws = resolve_task_project_workspace(service, t_doc)
                except Exception:
                    pass
        record_delegation_memory(
            service.base,
            summary=f"研究集群 {code} 全部并行分支已收敛：{title}"[:200],
            observation=(
                f"研究集群 {code}（{title}）共 {progress.get('total', len(branches))} 个分支全部收敛"
                f"（done={progress.get('done', 0)}, failed={progress.get('failed', 0)}, "
                f"interrupted={progress.get('interrupted', 0)}）。\n"
                + "\n".join(branch_notes)
            ),
            why_it_matters="记录并行研究集群各分支收敛状态与关键结果，便于金乌 bot 汇总复盘与跨轮记忆。",
            evidence=f"swarm:{code}",
            project_workspace=project_ws,
        )
    except Exception:
        logger.debug("Swarm settled memory harvest skipped", exc_info=True)


def _harvest_task_completed_memory(
    service: TaskService, task: dict[str, Any], rows: list[dict[str, Any]]
) -> None:
    """Record delegation outcome when follow-up observes a completed worker task."""
    try:
        completed_event = any(
            str(r.get("type") or "") in {"completed", "dispatch_finished"} for r in rows
        )
        if not completed_event and task.get("status") != "done":
            return
        from jw.bot.service import (
            record_delegation_memory,
            resolve_task_project_workspace,
        )

        project_ws = resolve_task_project_workspace(service, task)
        conclusion = str((task.get("result") or {}).get("conclusion") or "").strip()
        if not conclusion and task.get("status") != "done":
            return
        record_delegation_memory(
            service.base,
            summary=f"委托任务 {task.get('code') or task.get('id', '')[:8]} 交付完成：{task.get('title', '')}"[
                :200
            ],
            observation=(
                f"任务 {task.get('code') or task.get('id')}（{task.get('title', '')}）执行完成。"
                + (f"\n交付结论：{conclusion[:1000]}" if conclusion else "")
            ),
            why_it_matters="记录派发任务的执行结果，供金乌 bot 和同项目后续会话检索复用。",
            evidence=f"task:{task.get('code') or task.get('id')}",
            project_workspace=project_ws,
        )
    except Exception:
        logger.debug("Task completed follow-up memory harvest skipped", exc_info=True)


def _swarm_wake_message(summary: dict[str, Any], *, research: bool = False) -> str:
    payload = {
        **summary,
        "instruction": (
            "全部并行分支已收敛。请调用 jw_bot_swarms（传 swarm_id）读取完整结论、指标与产物，"
            + (
                ""
                if research
                else "仅对尚未关闭且交付有效的分支按需调用 jw_bot_task_close，"
            )
            + "调用 jw_bot_swarm_synthesize 存档对比报告，"
            + (
                "并向用户输出一份统一的综合实验报告。"
                if research
                else "回到原对话，首句带上本次通知的 code（SWARM-数字）直接说结论，"
                "每个分支的结果旁写出派发时的 task_code（TASK-数字，自动链接）。"
                "明确区分有效交付、失败、中断和取消，说明报告路径与局限。"
            )
        ),
    }
    return f"{WAKE_MARKER}\n" + json.dumps(payload, ensure_ascii=False)


def _wake_message(task: dict[str, Any], rows: list[dict[str, Any]]) -> str:
    events = [
        {
            "seq": row["seq"],
            "type": row["type"],
            "actor": row["actor"],
            "data": row["data"],
        }
        for row in rows[-10:]
    ]
    payload = {
        "task_id": task["id"],
        "code": task["code"],
        "title": task["title"],
        "revision": task["revision"],
        "events": events,
    }
    return f"{WAKE_MARKER}\n" + json.dumps(payload, ensure_ascii=False)


def _prune_settled(service: TaskService) -> None:
    with service.store.transaction() as conn:
        conn.execute(
            "DELETE FROM bot_outbox WHERE state IN (?,?) AND batch NOT IN ("
            "SELECT batch FROM bot_outbox WHERE state IN (?,?) "
            "ORDER BY updated_at DESC LIMIT ?)",
            (DELIVERED, FAILED, DELIVERED, FAILED, _KEEP_SETTLED),
        )


def _message_delivered(codex, bot_id: str, message: str) -> bool:
    record = codex._threads.get(bot_id) or {}
    for value in (record.get("turnInputs") or {}).values():
        if value == message:
            return True
    for item in codex._messages.get(bot_id, []):
        if item.get("type") == "human" and str(item.get("content") or "") == message:
            return True
    return False


def _task_in_cooldown(service: TaskService, task_id: str) -> bool:
    """True when this task was woken too recently to justify another turn."""

    from datetime import datetime

    from jw.tasks.service import now as task_now

    with service.store.transaction(write=False) as conn:
        row = conn.execute(
            "SELECT updated_at FROM bot_outbox WHERE task_id=? AND state=? "
            "ORDER BY updated_at DESC LIMIT 1",
            (task_id, DELIVERED),
        ).fetchone()
    if row is None or not isinstance(row["updated_at"], str):
        return False
    try:
        last = datetime.fromisoformat(row["updated_at"].replace("Z", "+00:00"))
        current = datetime.fromisoformat(task_now().replace("Z", "+00:00"))
    except ValueError:
        return False
    return (current - last).total_seconds() < _WAKE_COOLDOWN_SECONDS


def _queue_settled(
    service: TaskService, swarm_id: str, recipient: str | None = None
) -> bool:
    from jw.bot.swarm import (
        SWARM_WAKE_PREFIX,
        is_swarm_settled,
        mark_swarm_awaiting_synthesis,
        swarm_branch_activity_bounds,
    )

    settled, summary = is_swarm_settled(service, swarm_id)
    if not settled:
        return False
    start, end, _ = swarm_branch_activity_bounds(service, swarm_id)
    if not end:
        return False
    _harvest_swarm_settled_memory(service, summary)
    enqueue_wake(
        service,
        f"{SWARM_WAKE_PREFIX}{swarm_id}",
        start,
        end,
        _swarm_wake_message(summary, research=bool(recipient)),
        now=now(),
        recipient=recipient,
    )
    mark_swarm_awaiting_synthesis(service, swarm_id)
    return True


def _research_pass(service: TaskService, codex) -> dict[str, Any] | None:
    from jw.bot.swarm import SWARM_WAKE_PREFIX
    from jw.workspaces import read_binding

    with service.store.transaction(write=False) as conn:
        running = conn.execute(
            "SELECT id, json_extract(document,'$.created_by.thread_id') FROM bot_swarms "
            "WHERE status='running' AND json_extract(document,'$.created_by.kind')='research'"
        ).fetchall()
    for swarm_id, thread_id in running:
        _queue_settled(service, swarm_id, thread_id)
    with service.store.transaction(write=False) as conn:
        rows = conn.execute(
            "SELECT o.*, s.status, json_extract(s.document,'$.created_by.project_id') AS project_id "
            "FROM bot_outbox o LEFT JOIN bot_swarms s ON o.task_id=? || s.id "
            "AND o.recipient=json_extract(s.document,'$.created_by.thread_id') "
            "WHERE o.state=? AND o.recipient IS NOT NULL ORDER BY o.created_at",
            (SWARM_WAKE_PREFIX, QUEUED),
        ).fetchall()
    for row in rows:
        thread = row["recipient"]
        record = codex._threads.get(thread) or {}
        binding = read_binding(thread, service.base)
        if (
            row["status"] != "awaiting_synthesis"
            or not binding
            or binding.legacy
            or binding.project_id != row["project_id"]
            or not record.get("cwd")
            or record.get("kind", "chat") != "chat"
            or Path(record["cwd"]).resolve() != Path(binding.workspace).resolve()
        ):
            settle_wake(service, row["batch"], turn_id=None, failed=True)
            continue
        if _message_delivered(codex, thread, row["message"]):
            settle_wake(service, row["batch"], turn_id=None)
            continue
        if codex._thread_status(thread) == "idle":
            return {**row, "workspace": binding.workspace}
    return None


def _plan_pass(service: TaskService, codex, bot_id: str) -> dict[str, Any] | None:
    """Resolve pause/resume and hand back the next wake to deliver."""

    state = read_bot_state(service)
    record = codex._threads.get(bot_id)
    present = record is not None
    if present != bool(state["record_present"]):
        if not present and state["materialized"]:
            # Edge-triggered deletion latch: the record existed on the
            # previous pass and is gone now. Stop recreating the conversation
            # and stop spending model calls until the user explicitly comes
            # back (POST /api/bot/enable, or speaking in the bot chat).
            write_bot_state(service, paused=1, record_present=0)
            logger.info("金乌 bot conversation deleted; follow-up paused")
            return None
        write_bot_state(service, record_present=1 if present else 0)
        state = read_bot_state(service)
    if present and not state["materialized"]:
        # The bot conversation exists (typically the user's own first
        # message materialized it): a later deletion must be able to pause,
        # so materialization latches the moment the loop observes it.
        write_bot_state(service, materialized=1)
        state = read_bot_state(service)
    if state["paused"] and present:
        # The user came back: a new record exists only because they spoke in
        # the bot conversation again.
        write_bot_state(service, paused=0)
        state = read_bot_state(service)
    if state["paused"]:
        return None
    if not state["initialized"]:
        # Baseline: never replay task history that predates the bot.
        init_task_cursors(service)
        return None
    _prune_settled(service)
    row = queued_wake(service)
    if row is not None:
        if _message_delivered(codex, bot_id, row["message"]):
            # A previous process already started this turn; never re-run the
            # same batch (at-least-once delivery stops at exactly-once turns).
            settle_wake(service, row["batch"], turn_id=None)
            return None
        from jw.bot.swarm import (
            mark_swarm_awaiting_synthesis,
            swarm_branch_activity_bounds,
            swarm_id_from_batch_target,
        )

        swarm_id = swarm_id_from_batch_target(row["task_id"])
        if swarm_id:
            # The user may have reopened a branch, canceled the group or
            # requested a manual report while the bot was busy.
            with service.store.transaction(write=False) as conn:
                swarm = conn.execute(
                    "SELECT status FROM bot_swarms WHERE id=?", (swarm_id,)
                ).fetchone()
            if (
                swarm
                and swarm["status"] == "running"
                and swarm_branch_activity_bounds(service, swarm_id)[1]
                == row["cursor_to"]
            ):
                # Recover a crash between enqueue_wake and the status update.
                mark_swarm_awaiting_synthesis(service, swarm_id)
            elif not swarm or swarm["status"] != "awaiting_synthesis":
                settle_wake(service, row["batch"], turn_id=None, failed=True)
                return None
        return row
    # Check the task board independently of the activity cursor. A fast
    # branch can finish before launch registers the whole group, or while
    # the bot is busy and its event window contains only older activity.
    with service.store.transaction(write=False) as conn:
        running = conn.execute(
            "SELECT id FROM bot_swarms WHERE status='running' "
            "AND json_extract(document,'$.created_by.kind')='bot' ORDER BY created_at"
        ).fetchall()
    for (swarm_id,) in running:
        if _queue_settled(service, swarm_id):
            return queued_wake(service)

    rows = pending_activity(service)
    for task_id in dict.fromkeys(row["task_id"] for row in rows):
        if _task_in_cooldown(service, task_id):
            continue
        group = [row for row in rows if row["task_id"] == task_id]
        task = service.get(task_id)["task"]
        _harvest_task_completed_memory(service, task, group)
        cursor_to = group[-1]["rowid"]
        message = _wake_message(task, group)
        enqueue_wake(service, task_id, group[0]["rowid"], cursor_to, message, now=now())
        return queued_wake(service)
    return None


async def _start_wake_turn(
    base: str, codex, thread_id: str, row: dict[str, Any]
) -> dict:
    from jw.config import get_effective_config

    if row["recipient"]:
        workspace = row["workspace"]
        record = codex._threads[thread_id]
    else:
        workspace = (await asyncio.to_thread(ensure_bot_binding, base)).workspace
        record = codex._threads.get(thread_id) or {}
    override = record.get("modelOverride") or {}
    cfg = await asyncio.to_thread(get_effective_config)
    return await codex.start_turn(
        thread_id,
        row["message"],
        str(workspace),
        override.get("model")
        or (row["recipient"] and record.get("model"))
        or getattr(cfg, "model", None),
        override.get("model_provider")
        or (row["recipient"] and record.get("provider"))
        or getattr(cfg, "provider", None),
        "manual",
    )


async def deliver_pending_wake() -> None:
    """Research settlement is independent of the bot's lifecycle and queue."""

    from jw.paths import WORKSPACE_ROOT

    base = str(Path(WORKSPACE_ROOT).expanduser().resolve())
    codex = _runtime_service()
    service = _service(base)
    bot_id = bot_thread_id(base)
    row = await asyncio.to_thread(_plan_pass, service, codex, bot_id)
    if row:
        await _deliver(service, codex, bot_id, row)
    row = await asyncio.to_thread(_research_pass, service, codex)
    if row:
        await _deliver(service, codex, row["recipient"], row)


async def _deliver(service: TaskService, codex, thread_id: str, row: dict) -> None:
    if not await codex.ensure_ready():
        return
    from jw.codex_runtime.service import CodexRuntimeError

    try:
        started = await _start_wake_turn(str(service.base), codex, thread_id, row)
    except CodexRuntimeError as exc:
        if "active turn" in str(exc):
            return
        attempts = await asyncio.to_thread(count_wake_attempt, service, row["batch"])
        logger.warning("金乌 bot wake start failed (attempt %s): %s", attempts, exc)
        if attempts >= _MAX_ATTEMPTS:
            await asyncio.to_thread(
                settle_wake, service, row["batch"], turn_id=None, failed=True
            )
        return
    except asyncio.CancelledError:
        raise
    except Exception:
        attempts = await asyncio.to_thread(count_wake_attempt, service, row["batch"])
        logger.exception("金乌 bot wake start failed (attempt %s)", attempts)
        if attempts >= _MAX_ATTEMPTS:
            await asyncio.to_thread(
                settle_wake, service, row["batch"], turn_id=None, failed=True
            )
        return
    await asyncio.to_thread(
        settle_wake, service, row["batch"], turn_id=started.get("turnId")
    )
    if not row["recipient"]:
        await asyncio.to_thread(_mark_bot_record, codex, thread_id)


def _mark_bot_record(codex, bot_id: str) -> None:
    record = codex._threads.get(bot_id)
    if record is None:
        return
    patch = {}
    if record.get("kind") != "bot":
        patch["kind"] = "bot"
    if not record.get("title"):
        patch["title"] = "金乌 bot"
    if patch:
        try:
            codex.update_thread_metadata(bot_id, patch)
        except Exception:
            logger.debug("Failed to mark bot thread metadata", exc_info=True)


def _runtime_service():
    from jw.codex_runtime.service import codex_runtime_service

    return codex_runtime_service()


async def run_bot_followup(*, interval: float = _LOOP_SECONDS) -> None:
    """Lifespan loop: deliver pending wakes until cancelled."""

    while True:
        try:
            await deliver_pending_wake()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("金乌 bot follow-up pass failed")
        await asyncio.sleep(interval)
