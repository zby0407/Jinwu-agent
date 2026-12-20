"""金乌 bot HTTP surface: pinned entry info and the delivery overview."""

from __future__ import annotations

import asyncio
import json

from starlette.routing import Route

from jw.bot.service import (
    BOT_KIND,
    BOT_TITLE,
    bot_actor,
    bot_thread_id,
    read_bot_state,
    write_bot_state,
)
from jw.codex_runtime.service import codex_runtime_service
from jw.http_api.tasks_api import endpoint, get_dispatcher, response
from jw.tasks.service import TaskService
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


BOT_ROUTES = [
    Route("/api/bot/overview", bot_overview, methods=["GET"]),
    Route("/api/bot/enable", bot_enable, methods=["POST"]),
    Route("/api/bot/swarms/{swarm_id}", bot_swarm_detail, methods=["GET"]),
    Route("/api/bot/swarms", bot_swarms, methods=["GET"]),
    Route("/api/bot", bot_info, methods=["GET"]),
]
