"""Read-only token usage statistics for the webui usage page."""

from __future__ import annotations

import asyncio

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from jw.codex_runtime.usage_stats import (
    DEFAULT_DAYS,
    MAX_DAYS,
    MIN_DAYS,
    build_usage_stats,
)


async def get_usage_stats(request: Request) -> JSONResponse:
    try:
        days = int(request.query_params.get("days", DEFAULT_DAYS))
    except ValueError:
        days = DEFAULT_DAYS
    days = max(MIN_DAYS, min(MAX_DAYS, days))
    tz = request.query_params.get("tz") or None
    payload = await asyncio.to_thread(build_usage_stats, days=days, tz=tz)
    return JSONResponse(payload, headers={"Cache-Control": "no-store"})


USAGE_STATS_ROUTES = [
    Route("/api/codex/usage/stats", get_usage_stats, methods=["GET"]),
]
