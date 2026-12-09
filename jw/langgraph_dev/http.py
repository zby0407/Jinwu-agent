"""Custom HTTP routes mounted alongside the langgraph dev server.

The langgraph-api host supports a top-level ``http`` key in
``langgraph.json`` that names an ASGI app to mount on the same
process as the graph. We use it to surface the registry the WebUI's
``/model`` picker needs.

Why this lives here and not as a separate sidecar: the WebUI talks to
``jw deploy``'s langgraph endpoint anyway, so one origin keeps the
WebUI's fetch logic simple — no CORS dance, no extra port to configure.

Why Starlette and not FastAPI: ``langgraph_api`` already depends on
Starlette; adding FastAPI would pull in pydantic v1-vs-v2 reconciliation
the deploy doesn't need. The one route here has no input model, just a
JSON body, so the lower-level surface is sufficient.

Lightweight by design — module-level imports stick to ``config``,
``llm.models`` (registry only; no chat-model construction), and
Starlette itself. Nothing on this surface should pull the agent into
memory.
"""

from __future__ import annotations

import os
import re
from pathlib import Path

import asyncio
import json
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from starlette.middleware.cors import CORSMiddleware
from starlette.responses import PlainTextResponse, Response
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse
from starlette.routing import Route

from jw.coding_plan_usage import collect_coding_plan_usage
from jw.config import get_effective_config
from jw.langgraph_dev.codex_api import CODEX_ROUTES
from jw.langgraph_dev.data_sources_api import DATA_SOURCE_ROUTES
from jw.langgraph_dev.daily_papers_api import DAILY_PAPERS_ROUTES
from jw.langgraph_dev.knowledge_api import KB_ROUTES
from jw.langgraph_dev.literature_credentials_api import LITERATURE_CREDENTIAL_ROUTES
from jw.langgraph_dev.maintenance import (
    DesktopMaintenanceMiddleware,
    desktop_maintenance,
)
from jw.langgraph_dev.cron_api import CRON_ROUTES
from jw.langgraph_dev.mcp_connections_api import MCP_CONNECTION_ROUTES
from jw.langgraph_dev.resource_monitor import (
    RESOURCE_MONITOR_PATH,
    get_resource_monitor,
)
from jw.langgraph_dev.runtime import runtime_status
from jw.langgraph_dev.tasks_api import TASK_ROUTES, run_task_dispatcher
from jw.langgraph_dev.scientific_data_interfaces_api import (
    SCIENTIFIC_DATA_INTERFACE_ROUTES,
)
from jw.langgraph_dev.solar_activity_api import SOLAR_ACTIVITY_ROUTES
from jw.langgraph_dev.solar_live_api import SOLAR_LIVE_ROUTES
from jw.langgraph_dev.solarmonitor_api import SOLARMONITOR_ROUTES
from jw.langgraph_dev.thread_title_api import THREAD_TITLE_ROUTES
from jw.langgraph_dev.workspace_git_api import WORKSPACE_GIT_ROUTES
from jw.runtime_api import RuntimeService
from jw.update_center import (
    UPDATE_KINDS,
    run_update_scheduler,
    update_center,
    update_scheduler_enabled,
)


async def list_model_picker_entries(*args, **kwargs):
    from jw.llm.models import list_model_picker_entries as entries

    return await entries(*args, **kwargs)


def _codex_runtime_active() -> bool:
    import os

    return os.environ.get("JW_AGENT_RUNTIME", "codex") == "codex"


def cron_scheduler_enabled() -> bool:
    import os

    return os.environ.get("JW_CRON_SCHEDULER", "") == "1" and _codex_runtime_active()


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
        include_codex=_codex_runtime_active(),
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
    from jw.desktop_setup import SetupError, configure_from_payload

    if _codex_runtime_active():
        from jw.codex_runtime.service import codex_runtime_service

        service = codex_runtime_service()
        if service.has_active_turns():
            return JSONResponse(
                {
                    "ok": False,
                    "error": "有正在运行的会话轮次，请完成或停止后再保存模型配置。",
                },
                status_code=409,
                headers={"Cache-Control": "no-store"},
            )
    else:
        service = None

    try:
        payload = await request.json()
    except ValueError:
        return JSONResponse(
            {"ok": False, "error": "请求内容不是有效 JSON。"},
            status_code=400,
            headers={"Cache-Control": "no-store"},
        )
    try:
        result = await asyncio.to_thread(configure_from_payload, payload)
    except SetupError as exc:
        return JSONResponse(
            {"ok": False, "error": str(exc)},
            status_code=400,
            headers={"Cache-Control": "no-store"},
        )
    if service is not None:
        await service.restart_for_configuration()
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
    if status.get("agentRuntime") == "codex":
        from jw.codex_runtime.service import codex_runtime_service

        service = codex_runtime_service()
        ready = await service.ensure_ready()
        status["backendReady"] = ready
        status["canSend"] = ready
        status["agent"] = {"state": "ready" if ready else "failed", "elapsedMs": 0}
        if not ready:
            status["agent"]["message"] = (
                "Codex app-server 未就绪，请检查 Codex CLI 和后台日志。"
            )
    return JSONResponse(status, headers={"Cache-Control": "no-store"})


async def post_runtime_retry(_request: Request) -> JSONResponse:
    """Retry lazy main-graph construction after an initialization failure.

    The failed graph is never cached, so calling the factory again is a real
    retry rather than a state reset. The response deliberately reports only
    the secret-free runtime status; provider SDK exception text stays in the
    backend log because it may contain request details.
    """
    if _codex_runtime_active():
        from jw.codex_runtime.service import codex_runtime_service

        ready = await codex_runtime_service().ensure_ready()
        status = runtime_status()
        status["backendReady"] = ready
        status["canSend"] = ready
        status["agent"] = {"state": "ready" if ready else "failed", "elapsedMs": 0}
        return JSONResponse(
            {"ok": ready, **status},
            headers={"Cache-Control": "no-store"},
        )

    from .main_graph import jw_agent

    try:
        await asyncio.to_thread(jw_agent)
    except Exception:
        pass
    status = runtime_status()
    return JSONResponse(
        {"ok": bool(status.get("canSend")), **status},
        headers={"Cache-Control": "no-store"},
    )


@asynccontextmanager
async def lifespan(_app):
    async def warm_main():
        import os

        if os.environ.get("JW_AGENT_RUNTIME", "codex") == "codex":
            return
        from .main_graph import jw_agent

        try:
            await asyncio.to_thread(jw_agent)
        except Exception:
            # Failure is reported by runtime-status; configuration remains usable.
            pass

    task = asyncio.create_task(warm_main())
    dispatch_task = asyncio.create_task(run_task_dispatcher())
    update_task = None
    if update_scheduler_enabled():
        update_task = asyncio.create_task(run_update_scheduler())
    cron_task = None
    if cron_scheduler_enabled():
        from jw.codex_runtime.cron_scheduler import run_cron_scheduler

        cron_task = asyncio.create_task(run_cron_scheduler())
    try:
        yield
    finally:
        dispatch_task.cancel()
        tasks = [task, dispatch_task]
        if update_task is not None:
            update_task.cancel()
            tasks.append(update_task)
        if cron_task is not None:
            cron_task.cancel()
            tasks.append(cron_task)
        await asyncio.gather(
            *(item for item in tasks if item is not None), return_exceptions=True
        )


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
    ``find_dotenv(usecwd=True)`` which invokes ``os.getcwd()`` — a
    blocking syscall that langgraph-dev's ``blockbuster`` middleware
    refuses to allow on the async event loop (would surface as a 500).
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


def _main_agent():
    from .main_graph import jw_agent

    return jw_agent()


async def _stream_agent_events(*args, **kwargs):
    from jw.stream.events import stream_agent_events

    async for event in stream_agent_events(*args, **kwargs):
        yield event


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


async def post_runtime_turn(request: Request) -> StreamingResponse | JSONResponse:
    if _codex_runtime_active():
        return JSONResponse(
            {
                "error": "legacy_deepagents_runtime_disabled",
                "message": "Use /api/codex/turns.",
            },
            status_code=410,
        )
    try:
        payload = await request.json()
    except json.JSONDecodeError:
        return JSONResponse(
            {"error": "request body must be valid JSON"}, status_code=400
        )
    if not isinstance(payload, dict):
        return JSONResponse(
            {"error": "request body must be a JSON object"}, status_code=400
        )
    message = payload.get("message", payload.get("input"))
    if not isinstance(message, str) or not message.strip():
        return JSONResponse(
            {"error": "message must be a non-empty string"}, status_code=400
        )
    thread_id = payload.get("thread_id")
    if thread_id is not None and not isinstance(thread_id, str):
        return JSONResponse({"error": "thread_id must be a string"}, status_code=400)
    metadata = payload.get("metadata")
    if metadata is not None and not isinstance(metadata, dict):
        return JSONResponse({"error": "metadata must be an object"}, status_code=400)

    service = RuntimeService(
        agent_factory=_main_agent,
        stream_events=_stream_agent_events,
    )

    async def ndjson() -> AsyncGenerator[str, None]:
        async for event in service.stream_turn(
            message=message,
            thread_id=thread_id,
            metadata=metadata,
        ):
            yield json.dumps(event, ensure_ascii=False) + "\n"

    return StreamingResponse(
        ndjson(),
        media_type="application/x-ndjson",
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
        *TASK_ROUTES,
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
        *THREAD_TITLE_ROUTES,
        # Read-only git graph & commit diff for task workspaces.
        *WORKSPACE_GIT_ROUTES,
    ],
)


# ---------------------------------------------------------------------------
# Application composition: CORS + host endpoints.
#
# This wrapper is part of the application itself — not of any single launcher
# — so that EVERY way of serving ``jw.langgraph_dev.http:app`` (uvicorn CLI,
# ``jw.codex_runtime.server``, tests) yields the same complete behavior.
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
