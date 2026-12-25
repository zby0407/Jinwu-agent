"""Standalone HTTP server for the Codex agent runtime."""

from __future__ import annotations

import argparse
import os
import re
from pathlib import Path
from typing import Any

import uvicorn
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, PlainTextResponse

from jw.http_api.http import app as jw_api_app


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


LOCAL_ORIGIN_PATTERN = (
    r"^https?://((([a-z0-9-]+\.)*localhost)|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$"
)
LOCAL_ORIGIN = re.compile(LOCAL_ORIGIN_PATTERN)


def _allow_local_browser(
    response: PlainTextResponse | JSONResponse, scope: dict[str, Any]
) -> None:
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


# ``langgraph dev`` historically supplied /ok and /info outside the custom
# Starlette app. In the standalone runtime there is no LangGraph host, so the
# outer application owns those two endpoints and delegates every other path to
# the same API surface. A tiny wrapper is clearer than mounting at "".
async def codex_root_app(scope: dict[str, Any], receive: Any, send: Any) -> None:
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
    await jw_api_app(scope, receive, send)


cors_api_app = CORSMiddleware(
    jw_api_app,
    allow_origin_regex=LOCAL_ORIGIN_PATTERN,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Api-Key"],
)


def create_app():
    return codex_root_app


def main() -> None:
    # This module is the packaged runtime entry point. Daily refresh is
    # opt-out here, while direct ASGI app imports in tests stay inert.
    os.environ.setdefault("JW_UPDATE_SCHEDULER", "1")
    os.environ.setdefault("JW_CRON_SCHEDULER", "1")
    os.environ.setdefault("JW_DAILY_PAPERS_SCHEDULER", "1")
    parser = argparse.ArgumentParser(description="JW Codex runtime HTTP server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, required=True)
    args = parser.parse_args()
    os.environ.setdefault("JW_AGENT_RUNTIME", "codex")
    from jw.config import apply_config_to_env, get_effective_config

    apply_config_to_env(get_effective_config())
    workspace_dir = os.environ.get("JW_WORKSPACE_DIR")
    if workspace_dir:
        from jw.codex_runtime.host import _write_workspace_sidecar

        _write_workspace_sidecar(
            Path(workspace_dir).expanduser().resolve(), os.getpid()
        )
    uvicorn.run(
        codex_root_app,
        host=args.host,
        port=args.port,
        log_level=os.environ.get("JW_LOG_LEVEL", "info").lower(),
        access_log=False,
    )


if __name__ == "__main__":
    main()
