"""Scheduled tasks (cron) for the Codex runtime.

Replaces the langgraph-dev cron backend with a self-contained implementation:
jobs persist in the user config directory, a lifespan task inside the runtime
server fires due jobs, and each run executes the task prompt as an unattended
Codex turn in the job's own task workspace. One Codex thread per job keeps
context continuity across runs ("append to the daily summary") while the run
registry keeps per-fire status and feedback for the WebUI panel.
"""

from __future__ import annotations

import asyncio
import json
import os
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from jw.cron_expression import CronExpression, CronExpressionError

_STORE_LOCK = asyncio.Lock()
_MAX_RUNS = 500
_RUN_TIMEOUT_SECONDS = 60 * 60  # a wedged turn must not pin a run forever
_TICK_SECONDS = 20.0
_WATCH_POLL_SECONDS = 5.0


def _config_dir() -> Path:
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg).expanduser() if xdg else Path.home() / ".config"
    return base / "jw"


def store_path() -> Path:
    override = os.environ.get("JW_CRON_STORE")
    if override:
        return Path(override).expanduser()
    return _config_dir() / "scheduled-tasks.json"


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _iso(moment: datetime) -> str:
    return moment.astimezone(UTC).isoformat().replace("+00:00", "Z")


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def _load_store() -> dict[str, Any]:
    path = store_path()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {"jobs": [], "runs": []}
    if not isinstance(raw, dict):
        return {"jobs": [], "runs": []}
    jobs = raw.get("jobs") if isinstance(raw.get("jobs"), list) else []
    runs = raw.get("runs") if isinstance(raw.get("runs"), list) else []
    return {"jobs": jobs, "runs": runs}


def _save_store(store: dict[str, Any]) -> None:
    path = store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(store, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _job_zone(job: dict[str, Any]) -> ZoneInfo:
    name = str(job.get("timezone") or "").strip()
    if name:
        try:
            return ZoneInfo(name)
        except ZoneInfoNotFoundError:
            pass
    return datetime.now().astimezone().tzinfo or UTC  # type: ignore[return-value]


def compute_next_run_at(
    job: dict[str, Any], *, after: datetime | None = None
) -> str | None:
    """Compute the next fire instant for a job, stored as a UTC ISO string."""
    if not job.get("enabled", True) or job.get("archived"):
        return None
    try:
        cron = CronExpression(str(job.get("schedule") or ""))
    except CronExpressionError:
        return None
    moment = after or _utcnow()
    zone = _job_zone(job)
    local = moment.astimezone(zone)
    try:
        fire_local = cron.next_after(local)
    except CronExpressionError:
        return None
    return _iso(fire_local)


def _public_job(job: dict[str, Any]) -> dict[str, Any]:
    return {
        "jobId": job["jobId"],
        "taskKey": job["taskKey"],
        "name": job["name"],
        "prompt": job["prompt"],
        "schedule": job["schedule"],
        "timezone": job.get("timezone") or "",
        "enabled": job.get("enabled", True),
        "archived": job.get("archived") is True,
        "threadId": job.get("threadId"),
        "nextRunAt": job.get("nextRunAt"),
        "createdAt": job["createdAt"],
        "updatedAt": job["updatedAt"],
    }


def _public_run(run: dict[str, Any]) -> dict[str, Any]:
    return {
        "runId": run["runId"],
        "jobId": run["jobId"],
        "taskKey": run.get("taskKey"),
        "trigger": run.get("trigger") or "unknown",
        "threadId": run.get("threadId"),
        "startedAt": run["startedAt"],
        "completedAt": run.get("completedAt"),
        "status": run.get("status") or "error",
        "feedback": run.get("feedback") or "",
    }


def list_jobs() -> list[dict[str, Any]]:
    store = _load_store()
    jobs = [job for job in store["jobs"] if isinstance(job, dict) and job.get("jobId")]
    jobs.sort(key=lambda job: str(job.get("createdAt") or ""))
    return [_public_job(job) for job in jobs]


def get_job(job_id: str) -> dict[str, Any] | None:
    for job in _load_store()["jobs"]:
        if isinstance(job, dict) and job.get("jobId") == job_id:
            return job
    return None


def create_job(
    *, name: str, prompt: str, schedule: str, timezone: str = ""
) -> dict[str, Any]:
    name = name.strip()
    prompt = prompt.strip()
    if not name:
        raise ValueError("任务名称不能为空。")
    if not prompt:
        raise ValueError("任务指令不能为空。")
    try:
        CronExpression(schedule)
    except CronExpressionError as exc:
        raise ValueError(f"cron 表达式无效：{exc}") from exc
    if timezone:
        try:
            ZoneInfo(timezone)
        except ZoneInfoNotFoundError as exc:
            raise ValueError(f"时区无效：{timezone}") from exc
    now = _iso(_utcnow())
    job_id = uuid.uuid4().hex
    job = {
        "jobId": job_id,
        "taskKey": uuid.uuid4().hex[:12],
        "name": name,
        "prompt": prompt,
        "schedule": schedule.strip(),
        "timezone": timezone.strip(),
        "enabled": True,
        "archived": False,
        "threadId": f"cronjob-{job_id[:12]}",
        "createdAt": now,
        "updatedAt": now,
    }
    job["nextRunAt"] = compute_next_run_at(job)
    store = _load_store()
    store["jobs"].append(job)
    _save_store(store)
    return _public_job(job)


def update_job(job_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    store = _load_store()
    for job in store["jobs"]:
        if not isinstance(job, dict) or job.get("jobId") != job_id:
            continue
        if "name" in patch:
            name = str(patch["name"] or "").strip()
            if not name:
                raise ValueError("任务名称不能为空。")
            job["name"] = name
        if "prompt" in patch:
            prompt = str(patch["prompt"] or "").strip()
            if not prompt:
                raise ValueError("任务指令不能为空。")
            job["prompt"] = prompt
        if "schedule" in patch:
            schedule = str(patch["schedule"] or "").strip()
            try:
                CronExpression(schedule)
            except CronExpressionError as exc:
                raise ValueError(f"cron 表达式无效：{exc}") from exc
            job["schedule"] = schedule
        if "timezone" in patch:
            timezone = str(patch["timezone"] or "").strip()
            if timezone:
                try:
                    ZoneInfo(timezone)
                except ZoneInfoNotFoundError as exc:
                    raise ValueError(f"时区无效：{timezone}") from exc
            job["timezone"] = timezone
        if "enabled" in patch:
            job["enabled"] = bool(patch["enabled"])
        if "archived" in patch:
            job["archived"] = bool(patch["archived"])
        job["updatedAt"] = _iso(_utcnow())
        job["nextRunAt"] = compute_next_run_at(job)
        _save_store(store)
        return _public_job(job)
    raise KeyError(job_id)


def delete_job(job_id: str) -> None:
    store = _load_store()
    remaining = [
        job
        for job in store["jobs"]
        if isinstance(job, dict) and job.get("jobId") != job_id
    ]
    if len(remaining) == len(store["jobs"]):
        raise KeyError(job_id)
    store["jobs"] = remaining
    # Runs stay behind on purpose: the panel surfaces them as unassigned
    # records so users keep access to past output after deleting a task.
    _save_store(store)


def list_runs(
    job_id: str | None = None, *, offset: int = 0, limit: int = 20
) -> dict[str, Any]:
    store = _load_store()
    runs = [run for run in store["runs"] if isinstance(run, dict) and run.get("runId")]
    if job_id is not None:
        runs = [run for run in runs if run.get("jobId") == job_id]
    runs.sort(key=lambda run: str(run.get("startedAt") or ""), reverse=True)
    page = runs[offset : offset + limit]
    return {
        "records": [_public_run(run) for run in page],
        "hasMore": len(runs) > offset + limit,
    }


def _append_run(run: dict[str, Any]) -> None:
    store = _load_store()
    store["runs"].append(run)
    del store["runs"][:-_MAX_RUNS]
    _save_store(store)


def _update_run(run_id: str, patch: dict[str, Any]) -> None:
    store = _load_store()
    for run in store["runs"]:
        if isinstance(run, dict) and run.get("runId") == run_id:
            run.update(patch)
            _save_store(store)
            return


def _final_feedback(snapshot: dict[str, Any]) -> str:
    for message in reversed(snapshot.get("messages") or []):
        if not isinstance(message, dict) or message.get("type") != "ai":
            continue
        content = str(message.get("content") or "").strip()
        if content:
            return content[:2000]
    return ""


def _turn_terminal_status(events: list[dict[str, Any]]) -> str | None:
    for event in reversed(events):
        if not isinstance(event, dict) or event.get("type") != "turn.completed":
            continue
        if event.get("error"):
            return "error"
        if event.get("status") == "interrupted":
            return "interrupted"
        return "completed"
    return None


async def _watch_run(run_id: str, thread_id: str, started_monotonic: float) -> None:
    """Track a fired turn to completion and settle the run record."""
    from jw.codex_runtime.service import codex_runtime_service

    service = codex_runtime_service()
    while True:
        await asyncio.sleep(_WATCH_POLL_SECONDS)
        try:
            snapshot = service.snapshot(thread_id)
        except Exception:
            continue
        status = _turn_terminal_status(snapshot.get("events") or [])
        finished = status is not None and not snapshot.get("activeTurnId")
        if finished:
            feedback = _final_feedback(snapshot)
            if status == "completed":
                final = "success" if feedback else "error"
                if not feedback:
                    feedback = "运行完成，但没有产出文字回复。"
            elif status == "interrupted":
                final = "error"
                feedback = feedback or "运行被中断。"
            else:
                final = "error"
                feedback = feedback or "运行失败。"
            _update_run(
                run_id,
                {
                    "status": final,
                    "feedback": feedback,
                    "completedAt": _iso(_utcnow()),
                },
            )
            return
        if time.monotonic() - started_monotonic > _RUN_TIMEOUT_SECONDS:
            _update_run(
                run_id,
                {
                    "status": "error",
                    "feedback": "运行超时，已被调度器放弃跟踪。",
                    "completedAt": _iso(_utcnow()),
                },
            )
            try:
                await service.interrupt_turn(thread_id)
            except Exception:
                pass
            return


async def execute_run(job: dict[str, Any], *, trigger: str) -> dict[str, Any]:
    """Fire one run of a job: workspace + unattended Codex turn + watcher."""
    from jw.codex_runtime.service import codex_runtime_service
    from jw.paths import WORKSPACE_ROOT
    from jw.workspaces import ensure_thread_workspace

    thread_id = str(job.get("threadId") or f"cronjob-{job['jobId'][:12]}")
    run_id = uuid.uuid4().hex
    run = {
        "runId": run_id,
        "jobId": job["jobId"],
        "taskKey": job["taskKey"],
        "trigger": trigger,
        "threadId": thread_id,
        "startedAt": _iso(_utcnow()),
        "completedAt": None,
        "status": "running",
        "feedback": "",
    }
    _append_run(run)

    async def fire() -> None:
        try:
            base = Path(WORKSPACE_ROOT).expanduser().resolve()
            binding = await asyncio.to_thread(
                ensure_thread_workspace,
                thread_id,
                base,
                project_id="default",
                first_request=str(job["prompt"]),
            )
            cwd = str(Path(binding.workspace_path).expanduser().resolve())
            service = codex_runtime_service()
            # Unattended runs have no client to supply the model: fall back to
            # the same user configuration the chat API uses, otherwise Codex
            # defaults to direct OpenAI which is unreachable in many deployments.
            from jw.config import get_effective_config

            cfg = await asyncio.to_thread(get_effective_config)
            await service.start_turn(
                thread_id,
                str(job["prompt"]),
                cwd,
                getattr(cfg, "model", None),
                getattr(cfg, "provider", None),
                approval_mode="auto",
            )
            try:
                service.update_thread_metadata(
                    thread_id,
                    {"title": f"定时任务：{job['name']}", "kind": "cron"},
                )
            except Exception:
                pass
        except Exception as exc:
            _update_run(
                run_id,
                {
                    "status": "error",
                    "feedback": f"运行启动失败：{type(exc).__name__}: {exc}",
                    "completedAt": _iso(_utcnow()),
                },
            )
            return
        await _watch_run(run_id, thread_id, time.monotonic())

    task = asyncio.create_task(fire())
    _inflight.add(task)
    task.add_done_callback(_inflight.discard)
    return _public_run(run)


async def run_job_now(job_id: str) -> dict[str, Any]:
    job = get_job(job_id)
    if job is None:
        raise KeyError(job_id)
    return await execute_run(job, trigger="manual")


_inflight: set[asyncio.Task] = set()


async def _tick() -> None:
    now = _utcnow()
    store = _load_store()
    for job in list(store["jobs"]):
        if not isinstance(job, dict) or not job.get("jobId"):
            continue
        if not job.get("enabled", True) or job.get("archived"):
            continue
        due = _parse_iso(job.get("nextRunAt"))
        if due is None:
            # Never computed (e.g. created while disabled) — arm it.
            nxt = compute_next_run_at(job)
            if nxt:
                update_job(job["jobId"], {})
            continue
        if due > now:
            continue
        # Advance the schedule BEFORE firing so a crash or slow turn can
        # never double-fire the same instant.
        job["nextRunAt"] = compute_next_run_at(job, after=now)
        _save_store(store)
        busy = any(
            isinstance(run, dict)
            and run.get("jobId") == job["jobId"]
            and run.get("status") == "running"
            for run in store.get("runs", [])
        )
        if busy:
            continue
        try:
            await execute_run(job, trigger="scheduled")
        except Exception:
            pass


async def run_cron_scheduler(*, tick_seconds: float = _TICK_SECONDS) -> None:
    """Lifespan background loop: fire due jobs until cancelled."""
    while True:
        try:
            async with _STORE_LOCK:
                await _tick()
        except asyncio.CancelledError:
            raise
        except Exception:
            pass
        await asyncio.sleep(tick_seconds)
