"""Task HTTP surface shared by the conversation runtimes."""

from __future__ import annotations

import asyncio
import json
import logging
import sqlite3
from functools import wraps

from starlette.background import BackgroundTask
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

from jw.tasks.dispatch import Dispatcher, dispatch_models
from jw.tasks.service import TaskError, TaskService, fields

logger = logging.getLogger(__name__)
_dispatchers: dict[str, Dispatcher] = {}


async def get_dispatcher():
    from jw.paths import WORKSPACE_ROOT

    base = str(WORKSPACE_ROOT)
    if base not in _dispatchers:
        service = await asyncio.to_thread(TaskService, base)
        _dispatchers.setdefault(base, Dispatcher(service))
    return _dispatchers[base]


async def run_task_dispatcher():
    while True:
        try:
            dispatcher = await get_dispatcher()
            await dispatcher.reconcile()
        except Exception:
            logger.exception("Task dispatch reconciliation failed")
        await asyncio.sleep(3)


def endpoint(handler):
    @wraps(handler)
    async def wrapped(request):
        try:
            return await handler(request)
        except TaskError as exc:
            error = exc
        except (sqlite3.Error, OSError):
            logger.exception("Task storage unavailable")
            error = TaskError("task_store_unavailable", "任务存储暂时不可用", 503)
        except Exception:
            logger.exception("Task request failed")
            error = TaskError("internal_error", "任务服务暂时发生错误", 500)
        return response(error.response(), error.status)

    return wrapped


def response(value, status=200, background=None):
    return JSONResponse(
        value,
        status_code=status,
        headers={"Cache-Control": "no-store"},
        background=background,
    )


async def body(request):
    try:
        value = await request.json()
    except (json.JSONDecodeError, UnicodeError):
        raise TaskError("invalid_json", "请求必须为合法 JSON") from None
    if not isinstance(value, dict):
        raise TaskError("validation_error", "请求必须为 JSON object")
    return value


def key(request):
    value = request.headers.get("Idempotency-Key")
    if not value or not value.strip():
        raise TaskError("idempotency_key_required", "请提供 Idempotency-Key")
    return value


def integer(value, name):
    try:
        return int(value)
    except (ValueError, TypeError):
        raise TaskError("validation_error", f"{name} 必须为整数") from None


def query(request, allowed):
    params = dict(request.query_params)
    fields(params, allowed)
    return params


@endpoint
async def tasks(request):
    dispatcher = await get_dispatcher()
    if request.method == "POST":
        result = await asyncio.to_thread(
            dispatcher.service.create, await body(request), key(request)
        )
        return response(result, 201)
    params = query(
        request,
        (
            "status",
            "priority",
            "assignee_thread_id",
            "conversation_thread_id",
            "q",
            "limit",
            "cursor",
        ),
    )
    limit = integer(params.pop("limit", "50"), "limit")
    cursor = params.pop("cursor", None)
    return response(
        await asyncio.to_thread(dispatcher.service.list, params, limit, cursor)
    )


@endpoint
async def changes(request):
    params = query(request, ("since",))
    dispatcher = await get_dispatcher()
    return response(
        await asyncio.to_thread(
            dispatcher.service.revision, integer(params.get("since", "0"), "since")
        )
    )


@endpoint
async def models(request):
    return response(await asyncio.to_thread(dispatch_models))


@endpoint
async def conversations(request):
    params = query(request, ("q", "limit", "cursor"))
    dispatcher = await get_dispatcher()
    return response(
        await dispatcher.conversations(
            params.get("q", ""),
            integer(params.get("limit", "50"), "limit"),
            params.get("cursor"),
        )
    )


@endpoint
async def task(request):
    dispatcher = await get_dispatcher()
    task_id = request.path_params["task_id"]
    if request.method == "PATCH":
        return response(
            await asyncio.to_thread(
                dispatcher.service.update, task_id, await body(request)
            )
        )
    return response(await asyncio.to_thread(dispatcher.service.get, task_id))


@endpoint
async def records(request):
    dispatcher = await get_dispatcher()
    task_id = request.path_params["task_id"]
    kind = request.url.path.rsplit("/", 1)[-1]
    if request.method == "POST":
        result = await asyncio.to_thread(
            dispatcher.service.mutate,
            task_id,
            "comments",
            await body(request),
            key(request),
        )
        return response(result, 201)
    params = query(request, ("limit", "cursor"))
    return response(
        await asyncio.to_thread(
            dispatcher.service.records,
            task_id,
            kind,
            integer(params.get("limit", "50"), "limit"),
            params.get("cursor"),
        )
    )


@endpoint
async def mutation(request):
    dispatcher = await get_dispatcher()
    task_id = request.path_params["task_id"]
    operation = request.url.path.rsplit("/", 1)[-1]
    payload = await body(request)
    mutation_key = key(request)
    if operation == "dispatch":
        result = await dispatcher.dispatch(task_id, payload, mutation_key)
        dispatch = next(
            (
                d
                for d in await asyncio.to_thread(dispatcher.service.dispatches)
                if d["id"] == result["dispatch"]["id"]
            ),
            None,
        )
        background = (
            BackgroundTask(dispatcher.launch, dispatch)
            if dispatch and dispatch["state"] == "pending"
            else None
        )
        return response(result, 202, background)
    return response(
        await asyncio.to_thread(
            dispatcher.service.mutate, task_id, operation, payload, mutation_key
        )
    )


@endpoint
async def artifact(request):
    dispatcher = await get_dispatcher()
    info, source = await asyncio.to_thread(
        dispatcher.service.artifact,
        request.path_params["task_id"],
        request.path_params["artifact_id"],
    )

    def chunks():
        with source:
            yield from iter(lambda: source.read(1024 * 1024), b"")

    from urllib.parse import quote

    return StreamingResponse(
        chunks(),
        media_type=info["media_type"],
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(info['filename'], safe='')}",
            "Content-Length": str(info["size_bytes"]),
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
            "Content-Security-Policy": "sandbox",
        },
        background=BackgroundTask(source.close),
    )


TASK_ROUTES = [
    Route("/api/tasks", tasks, methods=["GET", "POST"]),
    Route("/api/tasks/changes", changes, methods=["GET"]),
    Route("/api/tasks/dispatch-models", models, methods=["GET"]),
    Route("/api/tasks/conversations", conversations, methods=["GET"]),
    Route("/api/tasks/{task_id}", task, methods=["GET", "PATCH"]),
    Route("/api/tasks/{task_id}/comments", records, methods=["GET", "POST"]),
    Route("/api/tasks/{task_id}/activity", records, methods=["GET"]),
    Route("/api/tasks/{task_id}/results", records, methods=["GET"]),
    Route("/api/tasks/{task_id}/artifacts/{artifact_id}", artifact, methods=["GET"]),
    *[
        Route(f"/api/tasks/{{task_id}}/{operation}", mutation, methods=["POST"])
        for operation in ("dispatch", "complete", "cancel", "reopen")
    ],
]
