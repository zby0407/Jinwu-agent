"""REST API for Codex-runtime scheduled tasks.

The WebUI scheduled-tasks panel used to talk to langgraph-dev's cron/threads
surface. These endpoints expose the same concepts (jobs, manual triggers, run
history) backed by ``jw.codex_runtime.cron_scheduler`` instead. Field names in
responses intentionally mirror the panel's existing TypeScript interfaces so
the frontend migration stays inside the data-access hook.
"""

from __future__ import annotations

from typing import Any

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from jw.codex_runtime import cron_scheduler


def _error(exc: Exception, status: int = 400) -> JSONResponse:
    return JSONResponse({"detail": str(exc)}, status_code=status)


async def _json_body(request: Request) -> dict[str, Any] | JSONResponse:
    try:
        body = await request.json()
    except Exception:
        return JSONResponse({"detail": "请求体必须是 JSON。"}, status_code=400)
    if not isinstance(body, dict):
        return JSONResponse({"detail": "请求体必须是 JSON 对象。"}, status_code=400)
    return body


def _job_payload(job: dict[str, Any]) -> dict[str, Any]:
    """Map the store shape onto the panel's ``ScheduledTask`` interface."""
    return {
        "cron_id": job["jobId"],
        "task_key": job["taskKey"],
        "name": job["name"],
        "prompt": job["prompt"],
        "schedule": job["schedule"],
        "timezone": job.get("timezone") or "",
        "enabled": job.get("enabled", True),
        "on_run_completed": "keep",
        "archived": job.get("archived") is True,
        "next_run_date": job.get("nextRunAt"),
        "created_at": job.get("createdAt"),
        "updated_at": job.get("updatedAt"),
    }


def _display_status(status: str | None) -> str:
    """Translate store vocabulary into the panel's DisplayRunStatus values."""
    return {
        "success": "completed",
        "error": "failed",
        "running": "running",
    }.get(status or "", "unknown")


def _run_payload(run: dict[str, Any]) -> dict[str, Any]:
    """Map the store shape onto the panel's ``ScheduledTaskRun`` interface."""
    return {
        "run_id": run["runId"],
        "thread_id": run.get("threadId") or "",
        "job_id": run.get("jobId"),
        "task_key": run.get("taskKey"),
        "trigger": run.get("trigger") or "unknown",
        "started_at": run.get("startedAt"),
        "completed_at": run.get("completedAt"),
        "status": _display_status(run.get("status")),
        "feedback": run.get("feedback") or "",
    }


async def list_cron_jobs(_request: Request) -> JSONResponse:
    jobs = [_job_payload(job) for job in cron_scheduler.list_jobs()]
    return JSONResponse({"jobs": jobs}, headers={"Cache-Control": "no-store"})


async def create_cron_job(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    try:
        job = cron_scheduler.create_job(
            name=str(body.get("name") or ""),
            prompt=str(body.get("prompt") or ""),
            schedule=str(body.get("schedule") or ""),
            timezone=str(body.get("timezone") or ""),
        )
    except ValueError as exc:
        return _error(exc)
    return JSONResponse({"job": _job_payload(job)}, status_code=201)


async def patch_cron_job(request: Request) -> JSONResponse:
    body = await _json_body(request)
    if isinstance(body, JSONResponse):
        return body
    patch = {
        key: body[key]
        for key in ("name", "prompt", "schedule", "timezone", "enabled", "archived")
        if key in body
    }
    try:
        job = cron_scheduler.update_job(request.path_params["job_id"], patch)
    except KeyError:
        return JSONResponse({"detail": "定时任务不存在。"}, status_code=404)
    except ValueError as exc:
        return _error(exc)
    return JSONResponse({"job": _job_payload(job)})


async def delete_cron_job(request: Request) -> JSONResponse:
    job = cron_scheduler.get_job(request.path_params["job_id"])
    if job is None:
        return JSONResponse({"detail": "定时任务不存在。"}, status_code=404)
    if job.get("enabled", True) and not job.get("archived"):
        return JSONResponse({"detail": "请先停止这项定时任务。"}, status_code=409)
    try:
        cron_scheduler.delete_job(request.path_params["job_id"])
    except KeyError:
        return JSONResponse({"detail": "定时任务不存在。"}, status_code=404)
    return JSONResponse({"ok": True})


async def run_cron_job_now(request: Request) -> JSONResponse:
    try:
        run = await cron_scheduler.run_job_now(request.path_params["job_id"])
    except KeyError:
        return JSONResponse({"detail": "定时任务不存在。"}, status_code=404)
    return JSONResponse(
        {"run_id": run["runId"], "thread_id": run.get("threadId") or ""},
        status_code=202,
    )


def _paging(request: Request) -> tuple[int, int]:
    try:
        offset = max(0, int(request.query_params.get("offset", "0") or 0))
        limit = max(1, min(100, int(request.query_params.get("limit", "20") or 20)))
    except ValueError:
        return 0, 20
    return offset, limit


async def list_cron_job_runs(request: Request) -> JSONResponse:
    offset, limit = _paging(request)
    page = cron_scheduler.list_runs(
        request.path_params["job_id"], offset=offset, limit=limit
    )
    return JSONResponse(
        {
            "records": [_run_payload(run) for run in page["records"]],
            "hasMore": page["hasMore"],
        },
        headers={"Cache-Control": "no-store"},
    )


async def list_all_cron_runs(request: Request) -> JSONResponse:
    offset, limit = _paging(request)
    page = cron_scheduler.list_runs(None, offset=offset, limit=limit)
    return JSONResponse(
        {
            "records": [_run_payload(run) for run in page["records"]],
            "hasMore": page["hasMore"],
        },
        headers={"Cache-Control": "no-store"},
    )


CRON_ROUTES = [
    Route("/api/cron/jobs", list_cron_jobs, methods=["GET"]),
    Route("/api/cron/jobs", create_cron_job, methods=["POST"]),
    Route("/api/cron/jobs/{job_id}", patch_cron_job, methods=["PATCH"]),
    Route("/api/cron/jobs/{job_id}", delete_cron_job, methods=["DELETE"]),
    Route("/api/cron/jobs/{job_id}/run", run_cron_job_now, methods=["POST"]),
    Route("/api/cron/jobs/{job_id}/runs", list_cron_job_runs, methods=["GET"]),
    Route("/api/cron/runs", list_all_cron_runs, methods=["GET"]),
]
