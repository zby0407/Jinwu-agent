"""REST API for Codex-runtime scheduled tasks.

The WebUI scheduled-tasks panel used to talk to langgraph-dev's cron/threads
surface. These endpoints expose the same concepts (jobs, manual triggers, run
history) backed by ``jw.codex_runtime.cron_scheduler`` instead. Field names in
responses intentionally mirror the panel's existing TypeScript interfaces so
the frontend migration stays inside the data-access hook.
"""

from __future__ import annotations

import asyncio
import json
import os
from datetime import datetime
from pathlib import Path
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


# ---------------------------------------------------------------------------
# Message inbox: cron run outcomes with direct deliverable access.
#
# Scheduled work used to be invisible unless the user opened the schedule
# panel. These endpoints aggregate run records into a message feed for the
# workbench home and serve the files each run produced, so a user can read a
# deliverable straight from the home page.
# ---------------------------------------------------------------------------


def _run_workspace(run: dict[str, Any]) -> Path | None:
    """Resolve the run's workspace root through its thread binding."""
    from jw.paths import WORKSPACE_ROOT
    from jw.workspaces import read_binding

    thread_id = str(run.get("threadId") or "")
    if not thread_id:
        return None
    base = Path(WORKSPACE_ROOT).expanduser().resolve()
    try:
        binding = read_binding(thread_id, base)
    except Exception:
        return None
    if binding is None:
        return None
    workspace = Path(binding.workspace).expanduser().resolve()
    base_resolved = base.resolve()
    # The binding file is user-writable state; never serve outside the
    # workspace root no matter what it says.
    if workspace != base_resolved and base_resolved not in workspace.parents:
        return None
    return workspace if workspace.is_dir() else None


def _deliverable_files(workspace: Path) -> list[dict[str, Any]]:
    """List user-facing files a run produced.

    The workspace contract puts deliverables in ``deliverables/``. When the
    agent dropped files at the run root instead (a common deviation), those
    are still user-facing work products and surface as a fallback.
    """
    from datetime import UTC, datetime

    def describe(path) -> dict[str, Any]:
        stat = path.stat()
        return {
            "name": path.relative_to(workspace).as_posix(),
            "size": stat.st_size,
            "modifiedAt": datetime.fromtimestamp(stat.st_mtime, UTC)
            .isoformat()
            .replace("+00:00", "Z"),
        }

    return [
        describe(path) for path in cron_scheduler.workspace_deliverables(workspace)[:50]
    ]


def _archived_deliverables(run_id: str) -> list[dict[str, Any]] | None:
    """Files snapshotted at run completion; ``None`` when nothing archived."""
    from datetime import UTC, datetime

    archive = cron_scheduler.deliverables_archive_dir(run_id)
    if not archive.is_dir():
        return None
    files = []
    for path in sorted(archive.rglob("*")):
        if not path.is_file() or path.name.startswith("."):
            continue
        stat = path.stat()
        files.append(
            {
                "name": path.relative_to(archive).as_posix(),
                "size": stat.st_size,
                "modifiedAt": datetime.fromtimestamp(stat.st_mtime, UTC)
                .isoformat()
                .replace("+00:00", "Z"),
            }
        )
    return files


def _safe_run_file(workspace: Path, name: str) -> Path | None:
    """Resolve a deliverable name inside the workspace, rejecting traversal."""
    candidate = (workspace / name).resolve()
    if candidate != workspace and workspace not in candidate.parents:
        return None
    return candidate if candidate.is_file() else None


def _notifications_path() -> Path:
    override = os.getenv("JW_DATA_DIR")
    base = Path(override).expanduser() if override else Path.home() / ".jw"
    return base / "workbench_notifications.json"


def push_workbench_notification(
    *,
    title: str,
    feedback: str,
    status: str = "completed",
    job_id: str = "kb-upload",
    trigger: str = "upload",
) -> dict[str, Any]:
    """Append a notification that surfaces in the workbench Messages feed."""
    from datetime import datetime, timezone
    import uuid

    now = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    item: dict[str, Any] = {
        "runId": f"notif-{uuid.uuid4().hex[:12]}",
        "jobId": job_id,
        "jobName": title,
        "jobArchived": False,
        "trigger": trigger,
        "status": status,
        "startedAt": now,
        "completedAt": now,
        "feedback": feedback,
        "deliverables": [],
    }
    path = _notifications_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        existing: list[dict[str, Any]] = []
        if path.is_file():
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, list):
                existing = raw
        existing.insert(0, item)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(
            json.dumps(existing[:50], ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        tmp.replace(path)
    except Exception:
        pass
    return item


def _load_workbench_notifications() -> list[dict[str, Any]]:
    from jw.daily_papers import workbench_messages

    try:
        messages = workbench_messages()
    except (OSError, ValueError, TypeError, AttributeError, KeyError):
        messages = []
    path = _notifications_path()
    if not path.is_file():
        return messages
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(raw, list):
            messages.extend(raw)
    except Exception:
        pass
    return messages


def _message_time(message):
    stamp = message.get("completedAt") or message.get("startedAt")
    try:
        return datetime.fromisoformat(stamp).timestamp()
    except (TypeError, ValueError, OverflowError):
        return 0


def _collect_messages(base, snapshot, pending, tasks, limit):
    from jw.codex_runtime.inbox import agent_messages
    from jw.codex_runtime.reminders import list_reminder_messages

    jobs = {job["jobId"]: job for job in cron_scheduler.list_jobs()}
    records = cron_scheduler.list_runs(None, offset=0, limit=500)["records"]
    messages = _load_workbench_notifications()
    messages.extend(list_reminder_messages(limit))
    messages.extend(agent_messages(base, snapshot, pending))
    if tasks:
        messages.extend(tasks.inbox_messages(limit))
    runs = {}
    for run in records:
        if run.get("status") == "running":
            continue
        job = jobs.get(str(run.get("jobId") or "")) or {}
        runs[run["runId"]] = run
        messages.append(
            {
                "runId": run["runId"],
                "jobId": run.get("jobId"),
                "jobName": str(job.get("name") or "已删除的任务"),
                "jobArchived": bool(job.get("archived")),
                "trigger": run.get("trigger") or "unknown",
                "status": _display_status(run.get("status")),
                "startedAt": run.get("startedAt"),
                "completedAt": run.get("completedAt"),
                "feedback": run.get("feedback") or "",
                "deliverables": [],
            }
        )
    messages.sort(key=_message_time, reverse=True)
    page = messages[:limit]
    for message in page:
        run = runs.get(message["runId"])
        if run:
            files = _archived_deliverables(run["runId"])
            if files is None:
                workspace = _run_workspace(run)
                files = _deliverable_files(workspace) if workspace else []
            message["deliverables"] = files
    return page


async def list_cron_messages(request: Request) -> JSONResponse:
    """Aggregate durable task, thread, reminder and scheduled run outcomes."""
    from jw.codex_runtime.service import codex_runtime_service
    from jw.http_api.tasks_api import get_dispatcher
    from jw.paths import WORKSPACE_ROOT

    try:
        limit = max(1, min(int(request.query_params.get("limit", "20")), 50))
    except ValueError:
        limit = 20
    base = Path(WORKSPACE_ROOT).expanduser().resolve()
    tasks = (
        (await get_dispatcher()).service
        if (base / ".jw-tasks/tasks.sqlite3").is_file()
        else None
    )
    snapshot, pending = codex_runtime_service().inbox_snapshot()
    messages = await asyncio.to_thread(
        _collect_messages, base, snapshot, pending, tasks, limit
    )
    return JSONResponse({"messages": messages}, headers={"Cache-Control": "no-store"})


_CONTENT_TYPES = {
    ".md": "text/markdown; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".csv": "text/csv; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
}


async def get_cron_run_file(request: Request) -> JSONResponse:
    """Serve one deliverable of a run for inline preview or download."""
    from starlette.responses import Response

    run_id = request.path_params["run_id"]
    name = request.query_params.get("path", "")
    if not name or "\x00" in name:
        return JSONResponse({"detail": "缺少文件路径。"}, status_code=400)
    runs = cron_scheduler.list_runs(None, offset=0, limit=500)["records"]
    run = next((entry for entry in runs if entry.get("runId") == run_id), None)
    if run is None:
        return JSONResponse({"detail": "未找到该运行记录。"}, status_code=404)
    archive = cron_scheduler.deliverables_archive_dir(run_id)
    target = _safe_run_file(archive, name) if archive.is_dir() else None
    if target is None:
        workspace = _run_workspace(run)
        if workspace is not None:
            target = _safe_run_file(workspace, name)
    if target is None:
        return JSONResponse({"detail": "未找到该文件。"}, status_code=404)
    content_type = _CONTENT_TYPES.get(target.suffix.lower(), "application/octet-stream")
    data = target.read_bytes()
    download = request.query_params.get("download") == "1"
    headers = {"Cache-Control": "no-store"}
    if download:
        from urllib.parse import quote

        headers["Content-Disposition"] = (
            f"attachment; filename*=UTF-8''{quote(target.name)}"
        )
    return Response(data, media_type=content_type, headers=headers)


CRON_ROUTES = [
    Route("/api/cron/jobs", list_cron_jobs, methods=["GET"]),
    Route("/api/cron/jobs", create_cron_job, methods=["POST"]),
    Route("/api/cron/jobs/{job_id}", patch_cron_job, methods=["PATCH"]),
    Route("/api/cron/jobs/{job_id}", delete_cron_job, methods=["DELETE"]),
    Route("/api/cron/jobs/{job_id}/run", run_cron_job_now, methods=["POST"]),
    Route("/api/cron/jobs/{job_id}/runs", list_cron_job_runs, methods=["GET"]),
    Route("/api/cron/runs", list_all_cron_runs, methods=["GET"]),
    Route("/api/cron/messages", list_cron_messages, methods=["GET"]),
    Route("/api/cron/runs/{run_id}/file", get_cron_run_file, methods=["GET"]),
]
