"""Starlette REST API for solar observation bookmarks, annotations, and datasets."""

from __future__ import annotations

import asyncio
from typing import Any

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from jw.solar_collections import (
    ConflictError,
    NotFoundError,
    SolarCollectionError,
    ValidationError,
    add_annotation,
    create_dataset,
    delete_annotation,
    delete_bookmark,
    delete_dataset,
    export_dataset,
    get_bookmark,
    get_dataset,
    list_bookmarks,
    list_datasets,
    update_annotation,
    update_bookmark,
    update_dataset,
    upsert_bookmark,
)

_NO_STORE = {"Cache-Control": "no-store"}


def _json(payload: Any, *, status_code: int = 200) -> JSONResponse:
    return JSONResponse(payload, status_code=status_code, headers=_NO_STORE)


def _error_response(exc: Exception) -> JSONResponse:
    if isinstance(exc, NotFoundError):
        return _json(
            {"status": "error", "code": "not_found", "error": str(exc)},
            status_code=404,
        )
    if isinstance(exc, ConflictError):
        return _json(
            {"status": "error", "code": "conflict", "error": str(exc)},
            status_code=409,
        )
    if isinstance(exc, (ValidationError, ValueError)):
        return _json(
            {"status": "error", "code": "invalid_request", "error": str(exc)},
            status_code=400,
        )
    if isinstance(exc, SolarCollectionError):
        return _json(
            {"status": "error", "code": "storage_error", "error": str(exc)},
            status_code=500,
        )
    return _json(
        {"status": "error", "code": "internal_error", "error": str(exc)},
        status_code=500,
    )


async def _read_json_body(request: Request) -> dict[str, Any]:
    try:
        payload = await request.json()
    except (ValueError, UnicodeDecodeError):
        raise ValidationError("request body must be valid JSON") from None
    if not isinstance(payload, dict):
        raise ValidationError("request body must be a JSON object")
    return payload


async def bookmarks_collection(request: Request) -> JSONResponse:
    if request.method == "GET":
        params = request.query_params
        try:
            bookmarks = await asyncio.to_thread(
                list_bookmarks,
                date=params.get("date"),
                record_type=params.get("record_type"),
                region=params.get("region"),
                tag=params.get("tag"),
                q=params.get("q"),
            )
        except Exception as exc:
            return _error_response(exc)
        return _json(
            {
                "status": "ok",
                "bookmarks": bookmarks,
                "total": len(bookmarks),
            }
        )

    try:
        payload = await _read_json_body(request)
        created, bookmark = await asyncio.to_thread(upsert_bookmark, payload)
    except Exception as exc:
        return _error_response(exc)
    return _json(
        {"status": "ok", "created": created, "bookmark": bookmark},
        status_code=201 if created else 200,
    )


async def bookmark_item(request: Request) -> JSONResponse:
    bookmark_id = str(request.path_params["bookmark_id"])
    if request.method == "GET":
        try:
            bookmark = await asyncio.to_thread(get_bookmark, bookmark_id)
        except Exception as exc:
            return _error_response(exc)
        return _json({"status": "ok", "bookmark": bookmark})

    if request.method == "PATCH":
        try:
            payload = await _read_json_body(request)
            bookmark = await asyncio.to_thread(update_bookmark, bookmark_id, payload)
        except Exception as exc:
            return _error_response(exc)
        return _json({"status": "ok", "bookmark": bookmark})

    try:
        await asyncio.to_thread(delete_bookmark, bookmark_id)
    except Exception as exc:
        return _error_response(exc)
    return _json({"status": "ok", "deleted": True, "id": bookmark_id})


async def bookmark_annotations_collection(request: Request) -> JSONResponse:
    bookmark_id = str(request.path_params["bookmark_id"])
    try:
        payload = await _read_json_body(request)
        annotation, bookmark = await asyncio.to_thread(
            add_annotation, bookmark_id, payload
        )
    except Exception as exc:
        return _error_response(exc)
    return _json(
        {"status": "ok", "annotation": annotation, "bookmark": bookmark},
        status_code=201,
    )


async def bookmark_annotation_item(request: Request) -> JSONResponse:
    bookmark_id = str(request.path_params["bookmark_id"])
    annotation_id = str(request.path_params["annotation_id"])
    if request.method == "PATCH":
        try:
            payload = await _read_json_body(request)
            annotation, bookmark = await asyncio.to_thread(
                update_annotation, bookmark_id, annotation_id, payload
            )
        except Exception as exc:
            return _error_response(exc)
        return _json({"status": "ok", "annotation": annotation, "bookmark": bookmark})

    try:
        bookmark = await asyncio.to_thread(
            delete_annotation, bookmark_id, annotation_id
        )
    except Exception as exc:
        return _error_response(exc)
    return _json({"status": "ok", "deleted": True, "bookmark": bookmark})


async def datasets_collection(request: Request) -> JSONResponse:
    if request.method == "GET":
        params = request.query_params
        try:
            datasets = await asyncio.to_thread(
                list_datasets,
                tag=params.get("tag"),
                q=params.get("q"),
            )
        except Exception as exc:
            return _error_response(exc)
        return _json(
            {
                "status": "ok",
                "datasets": datasets,
                "total": len(datasets),
            }
        )

    try:
        payload = await _read_json_body(request)
        detail = await asyncio.to_thread(create_dataset, payload)
    except Exception as exc:
        return _error_response(exc)
    return _json({"status": "ok", "dataset": detail}, status_code=201)


async def dataset_item(request: Request) -> JSONResponse:
    dataset_id = str(request.path_params["dataset_id"])
    if request.method == "GET":
        try:
            detail = await asyncio.to_thread(get_dataset, dataset_id)
        except Exception as exc:
            return _error_response(exc)
        return _json({"status": "ok", "dataset": detail})

    if request.method == "PATCH":
        try:
            payload = await _read_json_body(request)
            detail = await asyncio.to_thread(update_dataset, dataset_id, payload)
        except Exception as exc:
            return _error_response(exc)
        return _json({"status": "ok", "dataset": detail})

    try:
        await asyncio.to_thread(delete_dataset, dataset_id)
    except Exception as exc:
        return _error_response(exc)
    return _json({"status": "ok", "deleted": True, "id": dataset_id})


async def dataset_export(request: Request) -> Response:
    dataset_id = str(request.path_params["dataset_id"])
    fmt = request.query_params.get("format", "json")
    try:
        exported = await asyncio.to_thread(export_dataset, dataset_id, fmt)
    except Exception as exc:
        return _error_response(exc)
    headers = {
        "Cache-Control": "no-store",
        "Content-Disposition": f'attachment; filename="{exported["filename"]}"',
        "X-Content-Type-Options": "nosniff",
    }
    return Response(
        exported["bytes"],
        media_type=exported["media_type"],
        headers=headers,
    )


SOLAR_COLLECTIONS_ROUTES = [
    Route(
        "/api/solarmonitor/bookmarks",
        bookmarks_collection,
        methods=["GET", "POST"],
    ),
    Route(
        "/api/solarmonitor/bookmarks/{bookmark_id}",
        bookmark_item,
        methods=["GET", "PATCH", "DELETE"],
    ),
    Route(
        "/api/solarmonitor/bookmarks/{bookmark_id}/annotations",
        bookmark_annotations_collection,
        methods=["POST"],
    ),
    Route(
        "/api/solarmonitor/bookmarks/{bookmark_id}/annotations/{annotation_id}",
        bookmark_annotation_item,
        methods=["PATCH", "DELETE"],
    ),
    Route(
        "/api/solarmonitor/datasets",
        datasets_collection,
        methods=["GET", "POST"],
    ),
    Route(
        "/api/solarmonitor/datasets/{dataset_id}",
        dataset_item,
        methods=["GET", "PATCH", "DELETE"],
    ),
    Route(
        "/api/solarmonitor/datasets/{dataset_id}/export",
        dataset_export,
        methods=["GET"],
    ),
]
