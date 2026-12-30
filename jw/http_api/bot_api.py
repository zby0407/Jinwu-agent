"""金乌 bot HTTP surface: pinned entry info, conversation history, and delivery overview."""

from __future__ import annotations

import asyncio
import json
import time
import uuid
from pathlib import Path
from typing import Any

from starlette.routing import Route

from jw.bot.service import (
    BOT_KIND,
    BOT_TITLE,
    WAKE_MARKER,
    bot_actor,
    bot_thread_id,
    read_bot_state,
    write_bot_state,
)
from jw.codex_runtime.service import codex_runtime_service
from jw.http_api.tasks_api import endpoint, get_dispatcher, response
from jw.tasks.service import TaskError, TaskService
from jw.tasks.store import TaskStore


def _thread_info(codex, bot_id: str) -> dict:
    record = codex._threads.get(bot_id)
    status = codex._thread_status(bot_id) if record is not None else "idle"
    updated = None
    if record is not None:
        updated = record.get("updatedAt") or record.get("createdAt")
        updated = float(updated) if isinstance(updated, (int, float)) else None
    return {
        "thread_id": bot_id,
        "title": (record or {}).get("title") or BOT_TITLE,
        "kind": BOT_KIND,
        "status": status,
        "updated_at": updated,
        "has_conversation": record is not None,
    }


def _extract_item_text(item: dict[str, Any]) -> str:
    if item.get("type") == "userMessage":
        parts = []
        for entry in item.get("content") or []:
            if isinstance(entry, dict) and entry.get("type") == "text":
                parts.append(str(entry.get("text") or ""))
        return "".join(parts).strip()
    if item.get("type") == "agentMessage":
        return str(item.get("text") or "").strip()
    return ""


def _clean_snippet(text: str, limit: int) -> str:
    compact = " ".join(text.split())
    if len(compact) <= limit:
        return compact
    return compact[: max(1, limit - 1)].rstrip() + "…"


def _conversation_summary(
    codex, bot_id: str, thread_id: str, record: dict[str, Any]
) -> dict[str, Any]:
    items = getattr(codex, "_items", {}).get(thread_id) or []
    messages = getattr(codex, "_messages", {}).get(thread_id) or []
    first_user = ""
    last_preview = ""
    saw_wake = False
    message_count = 0

    if items:
        for item in items:
            if not isinstance(item, dict):
                continue
            kind = item.get("type")
            if kind == "userMessage":
                text = _extract_item_text(item)
                if not text:
                    continue
                message_count += 1
                if text.startswith(WAKE_MARKER):
                    saw_wake = True
                else:
                    if not first_user:
                        first_user = text
                    last_preview = text
            elif kind == "agentMessage":
                text = _extract_item_text(item)
                if text:
                    message_count += 1
                    last_preview = text
    else:
        for msg in messages:
            if not isinstance(msg, dict):
                continue
            mtype = msg.get("type")
            text = str(msg.get("content") or "").strip()
            if not text:
                continue
            if mtype == "human":
                message_count += 1
                if text.startswith(WAKE_MARKER):
                    saw_wake = True
                else:
                    if not first_user:
                        first_user = text
                    last_preview = text
            elif mtype == "ai":
                message_count += 1
                last_preview = text

    raw_title = str(record.get("title") or "").strip()
    if raw_title and raw_title != BOT_TITLE:
        title = raw_title
    elif first_user:
        title = _clean_snippet(first_user, 42)
    elif saw_wake:
        title = "任务动态跟进"
    else:
        title = BOT_TITLE

    created = record.get("createdAt")
    updated = record.get("updatedAt") or record.get("archivedAt") or created
    archived = record.get("archivedAt")
    return {
        "thread_id": thread_id,
        "title": title,
        "preview": _clean_snippet(last_preview, 84) if last_preview else "",
        "message_count": message_count,
        "created_at": float(created) if isinstance(created, (int, float)) else None,
        "updated_at": float(updated) if isinstance(updated, (int, float)) else None,
        "archived_at": float(archived) if isinstance(archived, (int, float)) else None,
        "is_current": thread_id == bot_id,
        "status": codex._thread_status(thread_id),
    }


def _list_bot_conversations(codex, bot_id: str) -> list[dict[str, Any]]:
    rows = []
    for tid, record in list(codex._threads.items()):
        if not isinstance(record, dict):
            continue
        if tid != bot_id and record.get("kind") != BOT_KIND:
            continue
        rows.append(_conversation_summary(codex, bot_id, tid, record))
    rows.sort(
        key=lambda item: (
            1 if item["is_current"] else 0,
            item["updated_at"] or item["archived_at"] or item["created_at"] or 0.0,
        ),
        reverse=True,
    )
    return rows


def _copy_workspace_binding(base: str | Path, source_id: str, target_id: str) -> None:
    try:
        from jw.workspaces import binding_path

        src = binding_path(source_id, base)
        dst = binding_path(target_id, base)
        if not src.exists() or dst.exists():
            return
        payload = json.loads(src.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            return
        payload["thread_id"] = target_id
        dst.parent.mkdir(parents=True, exist_ok=True)
        dst.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
        )
    except Exception:
        pass


def _move_thread_storage(codex, source_id: str, target_id: str) -> None:
    for attr in ("_messages", "_items", "_events", "_token_usage"):
        store = getattr(codex, attr, None)
        if isinstance(store, dict) and source_id in store:
            store[target_id] = store.pop(source_id)


def _clear_thread_storage(codex, thread_id: str) -> None:
    for attr in (
        "_threads",
        "_messages",
        "_items",
        "_events",
        "_active_turns",
        "_token_usage",
        "_inbox",
    ):
        store = getattr(codex, attr, None)
        if isinstance(store, dict):
            store.pop(thread_id, None)


def _save_codex_state(codex) -> None:
    saver = getattr(codex, "_save_state", None)
    if callable(saver):
        saver()


def _archive_current_bot(
    service: TaskService, codex, bot_id: str
) -> dict[str, Any] | None:
    record = codex._threads.get(bot_id)
    if record is None:
        write_bot_state(service, paused=0, materialized=0, record_present=0)
        return None
    if codex._thread_status(bot_id) == "busy":
        raise TaskError("bot_busy", "金乌 bot 正在回复中，请稍后再新建对话", 409)

    summary = _conversation_summary(codex, bot_id, bot_id, record)
    archived_summary = None
    if summary["message_count"] > 0:
        archive_id = str(uuid.uuid4())
        now_ts = time.time()
        archived_record = {
            **record,
            "threadId": archive_id,
            "kind": BOT_KIND,
            "title": summary["title"],
            "botArchived": True,
            "archivedAt": now_ts,
            "updatedAt": record.get("updatedAt") or now_ts,
        }
        codex._threads[archive_id] = archived_record
        _move_thread_storage(codex, bot_id, archive_id)
        _copy_workspace_binding(service.base, bot_id, archive_id)
        archived_summary = _conversation_summary(
            codex, bot_id, archive_id, archived_record
        )

    _clear_thread_storage(codex, bot_id)
    _save_codex_state(codex)
    write_bot_state(service, paused=0, materialized=0, record_present=0)
    return archived_summary


def _activate_bot_conversation(
    service: TaskService, codex, bot_id: str, thread_id: str
) -> None:
    if thread_id == bot_id:
        write_bot_state(service, paused=0)
        return
    target = codex._threads.get(thread_id)
    if not isinstance(target, dict) or target.get("kind") != BOT_KIND:
        raise TaskError("conversation_not_found", "未找到该金乌 bot 历史对话", 404)
    if (
        codex._thread_status(bot_id) == "busy"
        or codex._thread_status(thread_id) == "busy"
    ):
        raise TaskError("bot_busy", "金乌 bot 正在回复中，请稍后再切换对话", 409)

    _archive_current_bot(service, codex, bot_id)
    restored = {
        **target,
        "threadId": bot_id,
        "kind": BOT_KIND,
        "updatedAt": time.time(),
    }
    restored.pop("botArchived", None)
    restored.pop("archivedAt", None)
    codex._threads[bot_id] = restored
    _move_thread_storage(codex, thread_id, bot_id)
    _clear_thread_storage(codex, thread_id)
    _save_codex_state(codex)
    write_bot_state(service, paused=0, materialized=1, record_present=1)


def _mark_record(codex, bot_id: str) -> None:
    record = codex._threads.get(bot_id)
    if record is None:
        return
    patch = {}
    if record.get("kind") != BOT_KIND:
        patch["kind"] = BOT_KIND
    if not record.get("title"):
        patch["title"] = BOT_TITLE
    if patch:
        try:
            codex.update_thread_metadata(bot_id, patch)
        except Exception:
            pass


def _latch_materialized(service: TaskService, codex, bot_id: str) -> bool:
    if codex._threads.get(bot_id) is None:
        return False
    with service.store.transaction() as conn:
        TaskStore.set_value(conn, "bot_materialized", 1)
        TaskStore.set_value(conn, "bot_record_present", 1)
    return True


@endpoint
async def bot_info(_request):
    dispatcher = await get_dispatcher()
    service = dispatcher.service
    bot_id = bot_thread_id(service.base)
    codex = codex_runtime_service()

    def work():
        _mark_record(codex, bot_id)
        _latch_materialized(service, codex, bot_id)
        return read_bot_state(service)["paused"]

    paused = await asyncio.to_thread(work)
    return response({"bot": {**_thread_info(codex, bot_id), "paused": bool(paused)}})


@endpoint
async def bot_enable(_request):
    dispatcher = await get_dispatcher()
    service = dispatcher.service
    bot_id = bot_thread_id(service.base)
    codex = codex_runtime_service()

    def work():
        write_bot_state(service, paused=0)

    await asyncio.to_thread(work)
    return response({"bot": {**_thread_info(codex, bot_id), "paused": False}})


def _deliverables(service: TaskService, limit: int = 20) -> list[dict]:
    rows = []
    with service.store.transaction(write=False) as conn:
        for row in conn.execute("SELECT document FROM tasks"):
            task = json.loads(row[0])
            result = task.get("result")
            if not isinstance(result, dict) or task["created_by"]["kind"] == "research":
                continue
            rows.append(
                {
                    "task_id": task["id"],
                    "code": task["code"],
                    "title": task["title"],
                    "status": task["status"],
                    "result": result,
                    "completed_at": task.get("completed_at"),
                }
            )
    rows.sort(
        key=lambda item: (item["completed_at"] or "", item["task_id"]), reverse=True
    )
    return rows[:limit]


@endpoint
async def bot_swarms(request):
    dispatcher = await get_dispatcher()
    service = dispatcher.service
    from jw.bot.swarm import list_swarms

    status = str(request.query_params.get("status") or "").strip()
    try:
        limit = int(request.query_params.get("limit") or "20")
    except ValueError:
        limit = 20
    result = await asyncio.to_thread(
        list_swarms, service, status=status, limit=limit, owner=bot_actor(service.base)
    )
    return response(result)


@endpoint
async def bot_swarm_detail(request):
    dispatcher = await get_dispatcher()
    service = dispatcher.service
    from jw.bot.swarm import swarm_status

    swarm_id = request.path_params["swarm_id"]
    result = await asyncio.to_thread(swarm_status, service, swarm_id)
    if result["swarm"]["created_by"] != bot_actor(service.base):
        from jw.tasks.service import TaskError

        raise TaskError("swarm_not_found", "研究集群不存在", 404)
    return response(result)


@endpoint
async def bot_overview(_request):
    dispatcher = await get_dispatcher()
    service = dispatcher.service
    bot_id = bot_thread_id(service.base)
    codex = codex_runtime_service()

    def work():
        from jw.bot.swarm import list_swarms

        _mark_record(codex, bot_id)
        _latch_materialized(service, codex, bot_id)
        tasks = service.list({}, 50, exclude_research=True)
        swarms = list_swarms(service, limit=20, owner=bot_actor(service.base))["items"]
        return tasks, read_bot_state(service)["paused"], swarms

    tasks, paused, swarms = await asyncio.to_thread(work)
    deliverables = await asyncio.to_thread(_deliverables, service)
    return response(
        {
            "bot": {**_thread_info(codex, bot_id), "paused": bool(paused)},
            "workspace_revision": tasks["workspace_revision"],
            "tasks": tasks["items"],
            "deliverables": deliverables,
            "swarms": swarms,
        }
    )


@endpoint
async def bot_conversations(_request):
    dispatcher = await get_dispatcher()
    service = dispatcher.service
    bot_id = bot_thread_id(service.base)
    codex = codex_runtime_service()

    def work():
        _mark_record(codex, bot_id)
        return _list_bot_conversations(codex, bot_id)

    conversations = await asyncio.to_thread(work)
    return response({"active_thread_id": bot_id, "conversations": conversations})


@endpoint
async def bot_new_conversation(_request):
    dispatcher = await get_dispatcher()
    service = dispatcher.service
    bot_id = bot_thread_id(service.base)
    codex = codex_runtime_service()

    def work():
        archived = _archive_current_bot(service, codex, bot_id)
        return archived, _list_bot_conversations(codex, bot_id)

    archived, conversations = await asyncio.to_thread(work)
    return response(
        {
            "bot": {**_thread_info(codex, bot_id), "paused": False},
            "archived": archived,
            "conversations": conversations,
        }
    )


@endpoint
async def bot_activate_conversation(request):
    dispatcher = await get_dispatcher()
    service = dispatcher.service
    bot_id = bot_thread_id(service.base)
    thread_id = request.path_params["thread_id"]
    codex = codex_runtime_service()

    def work():
        _activate_bot_conversation(service, codex, bot_id, thread_id)
        return _list_bot_conversations(codex, bot_id)

    conversations = await asyncio.to_thread(work)
    return response(
        {
            "bot": {**_thread_info(codex, bot_id), "paused": False},
            "conversations": conversations,
        }
    )


@endpoint
async def bot_delete_conversation(request):
    dispatcher = await get_dispatcher()
    service = dispatcher.service
    bot_id = bot_thread_id(service.base)
    thread_id = request.path_params["thread_id"]
    codex = codex_runtime_service()

    if thread_id == bot_id:
        raise TaskError("cannot_delete_active", "当前活跃对话请使用新建对话归档", 400)
    record = codex._threads.get(thread_id)
    if not isinstance(record, dict) or record.get("kind") != BOT_KIND:
        raise TaskError("conversation_not_found", "未找到该金乌 bot 历史对话", 404)
    if codex._thread_status(thread_id) == "busy":
        raise TaskError("bot_busy", "该对话仍在运行中，请稍后再删除", 409)

    deleter = getattr(codex, "delete_thread", None)
    if callable(deleter):
        await deleter(thread_id)
    else:
        _clear_thread_storage(codex, thread_id)
        _save_codex_state(codex)
    conversations = await asyncio.to_thread(_list_bot_conversations, codex, bot_id)
    return response(
        {
            "deleted": True,
            "thread_id": thread_id,
            "conversations": conversations,
        }
    )


BOT_ROUTES = [
    Route("/api/bot/overview", bot_overview, methods=["GET"]),
    Route("/api/bot/enable", bot_enable, methods=["POST"]),
    Route("/api/bot/conversations/new", bot_new_conversation, methods=["POST"]),
    Route(
        "/api/bot/conversations/{thread_id}/activate",
        bot_activate_conversation,
        methods=["POST"],
    ),
    Route(
        "/api/bot/conversations/{thread_id}",
        bot_delete_conversation,
        methods=["DELETE"],
    ),
    Route("/api/bot/conversations", bot_conversations, methods=["GET"]),
    Route("/api/bot/swarms/{swarm_id}", bot_swarm_detail, methods=["GET"]),
    Route("/api/bot/swarms", bot_swarms, methods=["GET"]),
    Route("/api/bot", bot_info, methods=["GET"]),
]
