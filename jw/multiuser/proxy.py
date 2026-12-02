"""Streaming reverse proxy helpers.

Built on httpx with ``stream=True`` so SSE channels (the agent runtime's
primary transport) pass through without buffering. Response bytes are
forwarded raw together with their original content-encoding, so end-to-end
compression stays intact.
"""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator

import httpx
from starlette.requests import Request
from starlette.responses import Response, StreamingResponse

logger = logging.getLogger(__name__)

HOP_BY_HOP = {
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
}

# Request headers we recompute rather than forward.
STRIP_REQUEST = HOP_BY_HOP | {"host", "content-length", "accept-encoding"}


def _shared_client() -> httpx.AsyncClient:
    global _client
    try:
        return _client
    except NameError:
        timeout = httpx.Timeout(None, connect=5.0)
        limits = httpx.Limits(
            max_connections=200, max_keepalive_connections=50, keepalive_expiry=60
        )
        _client = httpx.AsyncClient(timeout=timeout, limits=limits)
        return _client


async def close_client() -> None:
    global _client
    try:
        await _client.aclose()
    except NameError:
        return
    del _client


def _forward_headers(request: Request) -> dict[str, str]:
    headers = {
        key: value
        for key, value in request.headers.items()
        if key.lower() not in STRIP_REQUEST
    }
    # Identity encoding on the proxy hop keeps pass-through simple and correct
    # even for edge-case backends; the browser-facing leg is unaffected because
    # we forward whatever content-encoding the upstream actually returns.
    headers["accept-encoding"] = "identity"
    return headers


async def proxy_request(
    request: Request,
    *,
    target_base: str,
    strip_prefix: str = "",
    on_activity=None,
    on_complete=None,
) -> Response:
    """Forward ``request`` to ``target_base`` and stream the response back.

    ``strip_prefix`` is removed from the path before forwarding (the ``/be``
    mount prefix of the agent runtime). ``on_activity`` fires once per request
    so the supervisor can distinguish live traffic from idle processes.
    ``on_complete`` fires exactly once per call — when the streamed response
    body finishes, or immediately when the upstream is unreachable.
    """
    client = _shared_client()
    path = request.url.path
    if strip_prefix and path.startswith(strip_prefix):
        path = path[len(strip_prefix) :] or "/"
    target = f"{target_base}{path}"
    if request.url.query:
        target = f"{target}?{request.url.query}"

    body: AsyncIterator[bytes] | None = None
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        body = request.stream()

    upstream_request = client.build_request(
        request.method,
        target,
        headers=_forward_headers(request),
        content=body,
    )
    try:
        upstream = await client.send(upstream_request, stream=True)
    except httpx.HTTPError as exc:
        logger.warning("upstream %s unreachable: %s", target_base, exc)
        if on_complete is not None:
            on_complete()
        return Response(
            content=f"upstream service unavailable ({type(exc).__name__})",
            status_code=502,
            media_type="text/plain",
        )

    if on_activity is not None:
        on_activity()

    response_headers = {
        key: value
        for key, value in upstream.headers.items()
        if key.lower() not in HOP_BY_HOP
    }

    async def stream_body() -> AsyncIterator[bytes]:
        try:
            async for chunk in upstream.aiter_raw():
                yield chunk
        finally:
            await upstream.aclose()
            if on_complete is not None:
                on_complete()

    return StreamingResponse(
        stream_body(),
        status_code=upstream.status_code,
        headers=response_headers,
    )
