"""Starlette routes for SolarMonitor.org observatory views."""

from __future__ import annotations

import asyncio

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from jw.solarmonitor import (
    TELEMETRY_INSTRUMENTS,
    NotFoundError,
    fetch_asset,
    fetch_events,
    fetch_manifest,
    fetch_plot,
    fetch_telemetry,
    lookup_region,
)


async def solarmonitor_manifest(request: Request) -> JSONResponse:
    date = request.query_params.get("date")
    try:
        result = await asyncio.to_thread(fetch_manifest, date)
    except ValueError as exc:
        return JSONResponse(
            {"error": str(exc), "code": "invalid_date"}, status_code=400
        )
    except OSError as exc:
        return JSONResponse(
            {"error": str(exc), "code": "upstream_error"}, status_code=502
        )
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


async def solarmonitor_regions_lookup(request: Request) -> JSONResponse:
    query = request.query_params.get("q", "")
    try:
        result = await asyncio.to_thread(lookup_region, query)
    except (OSError, ValueError) as exc:
        return JSONResponse(
            {"error": str(exc), "code": "upstream_error"}, status_code=502
        )
    return JSONResponse(result, headers={"Cache-Control": "private, max-age=300"})


async def solarmonitor_asset(request: Request) -> Response:
    date = request.path_params["date"]
    folder = request.path_params["folder"]
    sub = request.path_params["sub"]
    filename = request.path_params["filename"]
    download = request.query_params.get("download") in {"1", "true"}
    try:
        asset = await asyncio.to_thread(fetch_asset, date, folder, sub, filename)
    except NotFoundError as exc:
        return JSONResponse({"error": str(exc), "code": "not_found"}, status_code=404)
    except ValueError as exc:
        return JSONResponse(
            {"error": str(exc), "code": "invalid_asset"}, status_code=400
        )
    except OSError as exc:
        return JSONResponse(
            {"error": str(exc), "code": "upstream_error"}, status_code=502
        )

    immutable = bool(asset.get("immutable"))
    etag = asset.get("etag")
    cache_control = (
        "public, max-age=604800, immutable"
        if immutable
        else "private, max-age=300, stale-while-revalidate=600"
    )
    headers = {
        "Cache-Control": cache_control,
        "X-Content-Type-Options": "nosniff",
    }
    if etag:
        headers["ETag"] = etag
    if download:
        headers["Content-Disposition"] = f'attachment; filename="{asset["filename"]}"'
    elif etag and request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(asset["bytes"], media_type=asset["media_type"], headers=headers)


async def solarmonitor_events(request: Request) -> JSONResponse:
    date = request.path_params["date"]
    try:
        result = await asyncio.to_thread(fetch_events, date)
    except ValueError as exc:
        return JSONResponse(
            {"error": str(exc), "code": "invalid_date"}, status_code=400
        )
    except OSError as exc:
        return JSONResponse(
            {"error": str(exc), "code": "upstream_error"}, status_code=502
        )
    return JSONResponse(result, headers={"Cache-Control": "private, max-age=120"})


async def solarmonitor_telemetry(request: Request) -> JSONResponse:
    instrument = request.path_params["instrument"]
    date = request.query_params.get("date")
    if instrument not in TELEMETRY_INSTRUMENTS:
        return JSONResponse(
            {"error": f"unknown telemetry instrument: {instrument}"}, status_code=404
        )
    window = request.query_params.get("window")
    if window is not None and (window != "7d" or not instrument.startswith("goes-")):
        return JSONResponse(
            {"error": "unsupported telemetry window", "code": "invalid_window"},
            status_code=400,
        )
    try:
        result = await asyncio.to_thread(
            fetch_telemetry, instrument, date, week=window == "7d"
        )
    except ValueError as exc:
        return JSONResponse(
            {"error": str(exc), "code": "invalid_date"}, status_code=400
        )
    except OSError as exc:
        return JSONResponse(
            {"error": str(exc), "code": "upstream_error"}, status_code=502
        )
    return JSONResponse(result, headers={"Cache-Control": "no-store"})


async def solarmonitor_plot(request: Request) -> Response:
    instrument = request.path_params["instrument"]
    date = request.path_params["date"]
    if instrument not in TELEMETRY_INSTRUMENTS:
        return JSONResponse(
            {"error": f"unknown telemetry instrument: {instrument}"}, status_code=404
        )
    try:
        asset = await asyncio.to_thread(fetch_plot, instrument, date)
    except NotFoundError as exc:
        return JSONResponse({"error": str(exc), "code": "not_found"}, status_code=404)
    except ValueError as exc:
        return JSONResponse(
            {"error": str(exc), "code": "invalid_date"}, status_code=400
        )
    except OSError as exc:
        return JSONResponse(
            {"error": str(exc), "code": "upstream_error"}, status_code=502
        )
    immutable = bool(asset.get("immutable"))
    etag = asset.get("etag")
    headers = {
        "Cache-Control": (
            "public, max-age=604800, immutable"
            if immutable
            else "private, max-age=300, stale-while-revalidate=600"
        ),
        "X-Content-Type-Options": "nosniff",
    }
    if etag:
        headers["ETag"] = etag
        if request.headers.get("if-none-match") == etag:
            return Response(status_code=304, headers=headers)
    return Response(
        asset["bytes"],
        media_type=asset["media_type"],
        headers=headers,
    )


SOLARMONITOR_ROUTES = [
    Route("/api/solarmonitor/manifest", solarmonitor_manifest, methods=["GET"]),
    Route(
        "/api/solarmonitor/regions/lookup", solarmonitor_regions_lookup, methods=["GET"]
    ),
    Route(
        "/api/solarmonitor/asset/{date}/{folder}/{sub}/{filename}",
        solarmonitor_asset,
        methods=["GET"],
    ),
    Route("/api/solarmonitor/events/{date}", solarmonitor_events, methods=["GET"]),
    Route(
        "/api/solarmonitor/telemetry/{instrument}",
        solarmonitor_telemetry,
        methods=["GET"],
    ),
    Route(
        "/api/solarmonitor/plot/{instrument}/{date}",
        solarmonitor_plot,
        methods=["GET"],
    ),
]
