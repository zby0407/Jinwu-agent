"""Shared HTTP routes and ASGI composition for runtime hosts."""

from __future__ import annotations

import asyncio
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path

from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, PlainTextResponse, Response
from starlette.routing import Route

from jw import background as _background
from jw.coding_plan_usage import collect_coding_plan_usage
from jw.config import get_effective_config
from jw.http_api.bot_api import BOT_ROUTES
from jw.http_api.codex_api import CODEX_ROUTES
from jw.http_api.cron_api import CRON_ROUTES
from jw.http_api.daily_papers_api import DAILY_PAPERS_ROUTES
from jw.http_api.data_sources_api import DATA_SOURCE_ROUTES
from jw.http_api.knowledge_api import KB_ROUTES
from jw.http_api.literature_credentials_api import LITERATURE_CREDENTIAL_ROUTES
from jw.http_api.maintenance import (
    DesktopMaintenanceMiddleware,
    desktop_maintenance,
)
from jw.http_api.mcp_connections_api import MCP_CONNECTION_ROUTES
from jw.http_api.projects_api import PROJECT_ROUTES
from jw.http_api.resource_monitor import (
    RESOURCE_MONITOR_PATH,
    get_resource_monitor,
)
from jw.http_api.runtime import runtime_status
from jw.http_api.scientific_data_interfaces_api import (
    SCIENTIFIC_DATA_INTERFACE_ROUTES,
)
from jw.http_api.solar_activity_api import SOLAR_ACTIVITY_ROUTES
from jw.http_api.solar_collections_api import SOLAR_COLLECTIONS_ROUTES
from jw.http_api.solar_live_api import SOLAR_LIVE_ROUTES
from jw.http_api.solarmonitor_api import SOLARMONITOR_ROUTES
from jw.http_api.tasks_api import TASK_ROUTES, run_task_dispatcher
from jw.http_api.thread_title_api import THREAD_TITLE_ROUTES
from jw.http_api.usage_stats_api import USAGE_STATS_ROUTES
from jw.http_api.workspace_git_api import WORKSPACE_GIT_ROUTES
from jw.update_center import (
    UPDATE_KINDS,
    run_update_scheduler,
    update_center,
    update_scheduler_enabled,
)


async def list_model_picker_entries(*args, **kwargs):
    from jw.llm.models import list_model_picker_entries as entries

    return await entries(*args, **kwargs)


def cron_scheduler_enabled() -> bool:
    import os

    return os.environ.get("JW_CRON_SCHEDULER", "") == "1"


async def get_update_center_status(_request: Request) -> JSONResponse:
    snapshot = await asyncio.to_thread(update_center().snapshot)
    return JSONResponse(
        snapshot,
        headers={"Cache-Control": "no-store"},
    )


async def start_update_center_refresh(request: Request) -> JSONResponse:
    kind = str(request.path_params["kind"])
    try:
        body = await request.json()
    except Exception:
        body = {}
    if body is None:
        body = {}
    if not isinstance(body, dict):
        return JSONResponse(
            {"status": "error", "error": "request body must be a JSON object"},
            status_code=400,
        )
    key = "dataset_ids" if kind == "data" else "feed_ids"
    item_ids = body.get(key)
    if item_ids is None:
        singular = "dataset_id" if kind == "data" else "feed_id"
        item_ids = body.get(singular)
    if item_ids is None:
        item_ids = body.get("ids")
    try:
        outcome, snapshot = await update_center().start_update(
            kind, trigger="manual", item_ids=item_ids
        )
    except ValueError as exc:
        return JSONResponse(
            {"status": "error", "error": str(exc)},
            status_code=400 if kind in UPDATE_KINDS else 404,
        )
    return JSONResponse(
        {"status": "ok", "outcome": outcome, "update": snapshot},
        status_code=202 if outcome == "started" else 200,
        headers={"Cache-Control": "no-store"},
    )


async def get_coding_plan_usage(request: Request) -> JSONResponse:
    """Return normalized, credential-free Coding Plan quota snapshots."""
    refresh = request.query_params.get("refresh") in {"1", "true", "yes"}
    provider = request.query_params.get("provider")
    if provider is not None and len(provider) > 100:
        provider = provider[:100]
    model = request.query_params.get("model")
    if model is not None and len(model) > 200:
        model = model[:200]
    payload = await collect_coding_plan_usage(
        include_codex=True,
        active_provider=provider,
        active_model=model,
        refresh=refresh,
    )
    return JSONResponse(payload, headers={"Cache-Control": "no-store"})


async def get_model_config(_request: Request) -> JSONResponse:
    """Return the backend's secret-free model configuration for non-desktop WebUI."""
    from jw.desktop_setup import configuration_status

    try:
        payload = await asyncio.to_thread(configuration_status)
    except Exception:
        return JSONResponse(
            {"ok": False, "available": False, "error": "读取模型配置失败。"},
            status_code=500,
            headers={"Cache-Control": "no-store"},
        )
    return JSONResponse(
        {"ok": True, "available": True, **payload},
        headers={"Cache-Control": "no-store"},
    )


async def post_model_config(request: Request) -> JSONResponse:
    """Save model configuration in non-desktop deployments, then recycle Codex."""
    from jw.codex_runtime.service import codex_runtime_service
    from jw.desktop_setup import SetupError, configure_from_payload

    try:
        payload = await request.json()
    except ValueError:
        return JSONResponse(
            {"ok": False, "error": "请求内容不是有效 JSON。"},
            status_code=400,
            headers={"Cache-Control": "no-store"},
        )
    service = codex_runtime_service()
    if service.has_active_turns() or getattr(service, "configuring", False):
        return JSONResponse(
            {
                "ok": False,
                "error": "有正在运行的会话轮次，请完成或停止后再保存模型配置。",
            },
            status_code=409,
            headers={"Cache-Control": "no-store"},
        )

    service.configuring = True
    try:
        result = await asyncio.to_thread(configure_from_payload, payload)
        await service.restart_for_configuration()
    except SetupError as exc:
        return JSONResponse(
            {"ok": False, "error": str(exc)},
            status_code=400,
            headers={"Cache-Control": "no-store"},
        )
    finally:
        service.configuring = False
    return JSONResponse(
        {"ok": True, "available": True, **result},
        headers={"Cache-Control": "no-store"},
    )


async def post_model_config_models(request: Request) -> JSONResponse:
    """List provider models through the backend without exposing saved credentials."""
    from jw.desktop_setup import SetupError, list_provider_models

    try:
        payload = await request.json()
    except ValueError:
        return JSONResponse(
            {"ok": False, "error": "请求内容不是有效 JSON。"},
            status_code=400,
            headers={"Cache-Control": "no-store"},
        )
    try:
        result = await asyncio.to_thread(list_provider_models, payload)
    except SetupError as exc:
        return JSONResponse(
            {"ok": False, "error": str(exc)},
            status_code=400,
            headers={"Cache-Control": "no-store"},
        )
    return JSONResponse(
        {"ok": True, **result},
        headers={"Cache-Control": "no-store"},
    )


async def get_runtime_status(_request: Request) -> JSONResponse:
    status = runtime_status()
    from jw.codex_runtime.service import codex_runtime_service

    service = codex_runtime_service()
    ready = await service.ensure_ready()
    status["backendReady"] = ready
    status["canSend"] = ready and not status["maintenance"]
    status["agent"] = {"state": "ready" if ready else "failed", "elapsedMs": 0}
    if not ready:
        status["agent"]["message"] = (
            "Codex app-server 未就绪，请检查 Codex CLI 和后台日志。"
        )
    return JSONResponse(status, headers={"Cache-Control": "no-store"})


async def post_runtime_retry(_request: Request) -> JSONResponse:
    """Retry Codex runtime initialization and return its secret-free status."""
    from jw.codex_runtime.service import codex_runtime_service

    ready = await codex_runtime_service().ensure_ready()
    status = runtime_status()
    status["backendReady"] = ready
    status["canSend"] = ready and not status["maintenance"]
    status["agent"] = {"state": "ready" if ready else "failed", "elapsedMs": 0}
    return JSONResponse(
        {"ok": ready, **status},
        headers={"Cache-Control": "no-store"},
    )


@asynccontextmanager
async def lifespan(_app):
    from jw.memory.runtime import (
        start_memory_maintenance,
        stop_memory_maintenance,
    )

    tasks = []
    try:
        await start_memory_maintenance()
        tasks.append(asyncio.create_task(run_task_dispatcher()))
        from jw.codex_runtime.research_jobs import run_monitor

        tasks.append(asyncio.create_task(run_monitor()))
        from jw.bot.followup import run_bot_followup

        tasks.append(asyncio.create_task(run_bot_followup()))
        from jw import daily_papers

        if daily_papers.scheduler_enabled():
            tasks.append(asyncio.create_task(daily_papers.run_scheduler()))
        if update_scheduler_enabled():
            tasks.append(asyncio.create_task(run_update_scheduler()))
        if cron_scheduler_enabled():
            from jw.codex_runtime.cron_scheduler import run_cron_scheduler

            tasks.append(asyncio.create_task(run_cron_scheduler()))
        yield
    finally:
        for task in tasks:
            task.cancel()
        try:
            await asyncio.gather(*tasks, return_exceptions=True)
        finally:
            from jw.codex_runtime.service import close_chatgpt_session

            try:
                await close_chatgpt_session()
            finally:
                await stop_memory_maintenance()


async def get_models(_request: Request) -> JSONResponse:
    """Return the model registry as ``{entries, default}``.

    ``entries`` preserves the registry order so the WebUI picker can
    rank providers per short name the same way the backend would.
    Mirrors the TUI ``/model`` picker by appending locally-pulled
    Ollama models when ``ollama_base_url`` is configured — same
    ``discover_ollama_models()`` call, same 1.5-s timeout, same
    fail-soft semantics (the probe returns ``[]`` on any error, never
    raises). The TUI's "Custom Ollama model…" sentinel is intentionally
    omitted: that's a widget-specific input affordance, not part of
    the registry surface.

    ``default`` reflects the deployment's currently-configured fallback
    (``config.yaml``'s ``model`` / ``provider`` — what ``/model reset``
    would land on). Returned even when the configured pair isn't in
    the registry, so the picker can still label it.

    Uses ``get_effective_config()`` (not ``load_config()``) so env-var
    overrides like ``OLLAMA_BASE_URL`` from ``_ENV_MAPPINGS`` are
    honored — matching the deploy's actual model-building behavior.
    Offloaded to a thread because ``get_effective_config()`` calls
    ``find_dotenv(usecwd=True)`` which invokes ``os.getcwd()``.
    """
    cfg = await asyncio.to_thread(get_effective_config)
    entries = [
        {"name": name, "model_id": model_id, "provider": provider}
        for name, model_id, provider in await list_model_picker_entries(
            getattr(cfg, "ollama_base_url", None),
            include_custom_ollama=False,
        )
    ]
    return JSONResponse(
        {
            "entries": entries,
            "default": {"name": cfg.model, "provider": cfg.provider},
        }
    )


async def get_runtime_schema(_request: Request) -> JSONResponse:
    return JSONResponse(
        {
            "schema_version": "jw.runtime.v1",
            "entities": ["thread", "turn", "item", "event"],
            "event_types": [
                "thread.started",
                "turn.started",
                "item.started",
                "item.delta",
                "item.completed",
                "turn.completed",
                "turn.failed",
            ],
        },
        headers={"Cache-Control": "no-store"},
    )


async def post_runtime_turn(_request: Request) -> JSONResponse:
    return JSONResponse(
        {
            "error": "legacy_deepagents_runtime_disabled",
            "message": "Use /api/codex/turns.",
        },
        status_code=410,
    )


def _parse_tail_bytes(raw: str | None, *, default: int, maximum: int) -> int:
    if raw is None or not raw.strip():
        return default
    try:
        value = int(raw.strip())
    except ValueError:
        return default
    return max(0, min(value, maximum))


def _parse_pids_param(raw: str | None) -> list[int]:
    if not raw:
        return []
    pids: list[int] = []
    for token in raw.split(","):
        token = token.strip()
        if not token:
            continue
        try:
            pid = int(token)
        except ValueError:
            continue
        if pid > 0:
            pids.append(pid)
        if len(pids) >= 32:
            break
    return pids


async def get_background_processes(request: Request) -> JSONResponse:
    thread_id = (request.query_params.get("thread_id") or "").strip() or None
    include_all_raw = (request.query_params.get("all") or "").strip().lower()
    include_all = include_all_raw in {"1", "true", "yes"} or thread_id is None
    tail_bytes = _parse_tail_bytes(
        request.query_params.get("tail_bytes"),
        default=4000,
        maximum=32768,
    )
    pids = _parse_pids_param(request.query_params.get("pids"))
    items = await asyncio.to_thread(
        _background.snapshot_all,
        thread_id,
        include_all=include_all,
        tail_bytes=tail_bytes,
    )
    pid_alive: dict[str, bool] = {}
    if pids:
        pid_alive = await asyncio.to_thread(_background.check_pids_alive, pids)
    return JSONResponse(
        {"processes": items, "pid_alive": pid_alive},
        headers={"Cache-Control": "no-store"},
    )


async def get_background_process(request: Request) -> JSONResponse:
    process_id = request.path_params["process_id"]
    tail_bytes = _parse_tail_bytes(
        request.query_params.get("tail_bytes"),
        default=8000,
        maximum=65536,
    )
    item = await asyncio.to_thread(
        _background.snapshot_one,
        process_id,
        tail_bytes=tail_bytes,
    )
    if item is None:
        return JSONResponse(
            {
                "error": "not_found",
                "message": f"No such background process: {process_id}",
            },
            status_code=404,
            headers={"Cache-Control": "no-store"},
        )
    return JSONResponse(
        {"process": item},
        headers={"Cache-Control": "no-store"},
    )


async def post_stop_background_process(request: Request) -> JSONResponse:
    process_id = request.path_params["process_id"]
    existing = await asyncio.to_thread(
        _background.snapshot_one,
        process_id,
        tail_bytes=0,
    )
    if existing is None:
        return JSONResponse(
            {
                "error": "not_found",
                "message": f"No such background process: {process_id}",
            },
            status_code=404,
            headers={"Cache-Control": "no-store"},
        )
    message = await asyncio.to_thread(_background.stop, process_id)
    updated = await asyncio.to_thread(
        _background.snapshot_one,
        process_id,
        tail_bytes=4000,
    )
    return JSONResponse(
        {"process": updated, "message": message},
        headers={"Cache-Control": "no-store"},
    )


app = Starlette(
    lifespan=lifespan,
    middleware=[Middleware(DesktopMaintenanceMiddleware)],
    routes=[
        Route("/api/runtime-status", get_runtime_status, methods=["GET"]),
        Route(RESOURCE_MONITOR_PATH, get_resource_monitor, methods=["GET"]),
        Route("/api/runtime/retry", post_runtime_retry, methods=["POST"]),
        Route("/api/runtime/schema", get_runtime_schema, methods=["GET"]),
        Route("/api/runtime/turns", post_runtime_turn, methods=["POST"]),
        Route("/api/background-processes", get_background_processes, methods=["GET"]),
        Route(
            "/api/background-processes/{process_id}",
            get_background_process,
            methods=["GET"],
        ),
        Route(
            "/api/background-processes/{process_id}/stop",
            post_stop_background_process,
            methods=["POST"],
        ),
        Route("/api/desktop-maintenance", desktop_maintenance, methods=["POST"]),
        Route("/api/models", get_models, methods=["GET"]),
        Route(
            "/api/model-config",
            get_model_config,
            methods=["GET"],
        ),
        Route(
            "/api/model-config",
            post_model_config,
            methods=["POST"],
        ),
        Route(
            "/api/model-config/models",
            post_model_config_models,
            methods=["POST"],
        ),
        Route("/api/coding-plan-usage", get_coding_plan_usage, methods=["GET"]),
        Route("/api/update-center/status", get_update_center_status, methods=["GET"]),
        Route(
            "/api/update-center/{kind}/refresh",
            start_update_center_refresh,
            methods=["POST"],
        ),
        *CODEX_ROUTES,
        *PROJECT_ROUTES,
        *TASK_ROUTES,
        *BOT_ROUTES,
        # Read-only knowledge-base surface (see knowledge_api.py).
        *DAILY_PAPERS_ROUTES,
        *KB_ROUTES,
        # Observational data-source status and toggles (see data_sources_api.py).
        *DATA_SOURCE_ROUTES,
        # Literature-source credential status and local saves.
        *LITERATURE_CREDENTIAL_ROUTES,
        # Curated MCP connection catalog and user server management.
        *MCP_CONNECTION_ROUTES,
        *CRON_ROUTES,
        # PDF/chart/discovery interface settings (see
        # scientific_data_interfaces_api.py).
        *SCIENTIFIC_DATA_INTERFACE_ROUTES,
        # Solar-activity overview assembled from curated data sources.
        *SOLAR_ACTIVITY_ROUTES,
        # Live NOAA/NASA observations for the solar dashboard (solar_live.py).
        *SOLAR_LIVE_ROUTES,
        # SolarMonitor.org full observatory routes (solarmonitor.py).
        *SOLARMONITOR_ROUTES,
        # Solar observation bookmarks, annotations, and user datasets.
        *SOLAR_COLLECTIONS_ROUTES,
        *THREAD_TITLE_ROUTES,
        # Read-only git graph & commit diff for task workspaces.
        *WORKSPACE_GIT_ROUTES,
        # Token usage statistics for the webui usage page.
        *USAGE_STATS_ROUTES,
    ],
)


# ---------------------------------------------------------------------------
# Application composition: CORS + host endpoints.
#
# Shared by the standalone server and the legacy HTTP import path.
# Previously the CORS layer lived only in the packaged server entry point,
# and directly served instances silently lacked it: browser preflight
# returned 405 and the frontend showed "backend not connected" while
# server-side proxied traffic kept working.
# ---------------------------------------------------------------------------

LOCAL_ORIGIN_PATTERN = (
    r"^https?://((([a-z0-9-]+\.)*localhost)|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$"
)
LOCAL_ORIGIN = re.compile(LOCAL_ORIGIN_PATTERN)


def _allow_local_browser(response: Response, scope: dict) -> None:
    origin = next(
        (
            value.decode("latin-1")
            for name, value in scope.get("headers", [])
            if name == b"origin"
        ),
        "",
    )
    if LOCAL_ORIGIN.fullmatch(origin):
        response.headers["access-control-allow-origin"] = origin
        response.headers["vary"] = "Origin"


async def get_info(_request: Request) -> JSONResponse:
    payload = {
        "version": "codex-runtime/1",
        "runtime": "codex",
        "flags": {"experimentalAppServer": True},
    }
    workspace_dir = os.environ.get("JW_WORKSPACE_DIR")
    if workspace_dir:
        payload["workspaceDir"] = str(Path(workspace_dir).expanduser().resolve())
    return JSONResponse(payload, headers={"Cache-Control": "no-store"})


_inner_api_app = app


async def app(scope, receive, send):  # type: ignore[no-redef]
    """Complete ASGI app: owns /ok and /info, delegates the rest with CORS."""
    if scope.get("type") == "http" and scope.get("path") == "/ok":
        response = PlainTextResponse("ok")
        _allow_local_browser(response, scope)
        await response(scope, receive, send)
        return
    if scope.get("type") == "http" and scope.get("path") == "/info":
        request = Request(scope, receive)
        response = await get_info(request)
        _allow_local_browser(response, scope)
        await response(scope, receive, send)
        return
    await _cors_api_app(scope, receive, send)


_cors_api_app = CORSMiddleware(
    _inner_api_app,
    allow_origin_regex=LOCAL_ORIGIN_PATTERN,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Api-Key"],
)
