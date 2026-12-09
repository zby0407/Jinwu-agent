"""Lazy HTTP adapter for the legacy graph runtime."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncGenerator

from starlette.requests import Request
from starlette.responses import JSONResponse, StreamingResponse

from jw.runtime_api import RuntimeService


def main_agent():
    from .main_graph import jw_agent

    return jw_agent()


async def warm_main() -> None:
    try:
        await asyncio.to_thread(main_agent)
    except Exception:
        pass


async def stream_agent_events(*args, **kwargs):
    from jw.stream.events import stream_agent_events as events

    async for event in events(*args, **kwargs):
        yield event


async def post_runtime_turn(
    request: Request, *, agent_factory, stream_events
) -> StreamingResponse | JSONResponse:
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
        agent_factory=agent_factory,
        stream_events=stream_events,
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
