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
import logging
import json
import os
import time
import uuid
from datetime import UTC, datetime
from functools import wraps
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from filelock import FileLock

from jw.cron_expression import CronExpression, CronExpressionError

_STORE_LOCK = asyncio.Lock()
_MAX_RUNS = 500
_RUN_TIMEOUT_SECONDS = 60 * 60  # a wedged turn must not pin a run forever
_TICK_SECONDS = 20.0

_log = logging.getLogger(__name__)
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


def _load_store(*, strict: bool = False) -> dict[str, Any]:
    path = store_path()
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {"jobs": [], "runs": []}
    except (OSError, json.JSONDecodeError):
        if strict:
            raise
        return {"jobs": [], "runs": []}
    if strict and (
        not isinstance(raw, dict)
        or not isinstance(raw.get("jobs"), list)
        or not isinstance(raw.get("runs"), list)
    ):
        raise ValueError("定时任务存储格式异常，未创建。")
    if not isinstance(raw, dict):
        return {"jobs": [], "runs": []}
    jobs = raw.get("jobs") if isinstance(raw.get("jobs"), list) else []
    runs = raw.get("runs") if isinstance(raw.get("runs"), list) else []
    return {**raw, "jobs": jobs, "runs": runs}


def _save_store(store: dict[str, Any]) -> None:
    path = store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(store, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _locked_write(fn):
    """Serialize read-modify-write across the MCP bridge and runtime process."""

    @wraps(fn)
    def write(*args, **kwargs):
        with FileLock(str(store_path()) + ".lock", timeout=2):
            return fn(*args, **kwargs)

    return write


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
        cron = CronExpression(str(job.get("cron_expr") or job.get("schedule") or ""))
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


def _visible(row: dict) -> bool:
    from jw.bot.service import bot_thread_id
    from jw.paths import WORKSPACE_ROOT

    return not row.get("botOwner") or row["botOwner"] == bot_thread_id(WORKSPACE_ROOT)


def list_jobs(*, bot_owner: str | None = None) -> list[dict[str, Any]]:
    store = _load_store()
    jobs = [
        job
        for job in store["jobs"]
        if isinstance(job, dict) and job.get("jobId") and _visible(job)
    ]
    if bot_owner is not None:
        jobs = [job for job in jobs if job.get("botOwner") == bot_owner]
    jobs.sort(key=lambda job: str(job.get("createdAt") or ""))
    return [_public_job(job) for job in jobs]


def get_job(job_id: str) -> dict[str, Any] | None:
    for job in _load_store()["jobs"]:
        if isinstance(job, dict) and job.get("jobId") == job_id and _visible(job):
            return job
    return None


@_locked_write
def create_job(
    *,
    name: str,
    prompt: str,
    schedule: str,
    timezone: str = "",
    bot_owner: str | None = None,
    request_id: str | None = None,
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
    store = _load_store(strict=bool(bot_owner))
    if bot_owner:
        if not request_id or not job["nextRunAt"]:
            raise ValueError("无法确认本轮授权或下次运行时间。")
        if request_id in store.get("deletedBotRequests", ()):
            raise ValueError("该任务已被用户删除，不能重试创建。")
        for current in store["jobs"]:
            if not isinstance(current, dict) or current.get("botOwner") != bot_owner:
                continue
            if (
                current.get("enabled")
                and not current.get("archived")
                and all(
                    current.get(k) == job[k] for k in ("schedule", "timezone", "prompt")
                )
            ):
                return _public_job(current)
            if current.get("botRequestId") == request_id:
                raise ValueError("用户已修改或停止该任务，不能重试覆盖。")
        job.update(botOwner=bot_owner, botRequestId=request_id)
    store["jobs"].append(job)
    _save_store(store)
    return _public_job(job)


@_locked_write
def update_job(
    job_id: str, patch: dict[str, Any], *, bot_owner: str | None = None
) -> dict[str, Any]:
    store = _load_store()
    for job in store["jobs"]:
        if not isinstance(job, dict) or job.get("jobId") != job_id:
            continue
        if not _visible(job) or (
            bot_owner is not None and job.get("botOwner") != bot_owner
        ):
            raise KeyError(job_id)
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


@_locked_write
def delete_job(job_id: str) -> None:
    store = _load_store()
    remaining = [
        job
        for job in store["jobs"]
        if not isinstance(job, dict) or job.get("jobId") != job_id or not _visible(job)
    ]
    if len(remaining) == len(store["jobs"]):
        raise KeyError(job_id)
    for job in store["jobs"]:
        if (
            isinstance(job, dict)
            and job.get("jobId") == job_id
            and job.get("botRequestId")
        ):
            deleted = store.setdefault("deletedBotRequests", [])
            deleted.append(job["botRequestId"])
            del deleted[:-_MAX_RUNS]
    store["jobs"] = remaining
    # Runs stay behind on purpose: the panel surfaces them as unassigned
    # records so users keep access to past output after deleting a task.
    _save_store(store)


def list_runs(
    job_id: str | None = None, *, offset: int = 0, limit: int = 20
) -> dict[str, Any]:
    store = _load_store()
    runs = [
        run
        for run in store["runs"]
        if isinstance(run, dict) and run.get("runId") and _visible(run)
    ]
    if job_id is not None:
        runs = [run for run in runs if run.get("jobId") == job_id]
    runs.sort(key=lambda run: str(run.get("startedAt") or ""), reverse=True)
    page = runs[offset : offset + limit]
    return {
        "records": [_public_run(run) for run in page],
        "hasMore": len(runs) > offset + limit,
    }


@_locked_write
def _append_run(run: dict[str, Any]) -> None:
    store = _load_store()
    store["runs"].append(run)
    del store["runs"][:-_MAX_RUNS]
    _save_store(store)


@_locked_write
def _update_run(run_id: str, patch: dict[str, Any]) -> None:
    store = _load_store()
    for run in store["runs"]:
        if isinstance(run, dict) and run.get("runId") == run_id:
            run.update(patch)
            _save_store(store)
            return


def _final_feedback(snapshot: dict[str, Any], turn_id: str | None = None) -> str:
    if turn_id and snapshot.get("items"):
        for item in reversed(snapshot["items"]):
            if item.get("turnId") == turn_id and item.get("type") == "agentMessage":
                content = str(item.get("text") or "").strip()
                if content:
                    return content[:2000]
        return ""
    for message in reversed(snapshot.get("messages") or []):
        if not isinstance(message, dict) or message.get("type") != "ai":
            continue
        content = str(message.get("content") or "").strip()
        if content:
            return content[:2000]
    return ""


def _turn_terminal_status(
    events: list[dict[str, Any]], turn_id: str | None = None
) -> tuple[str, str] | None:
    for event in reversed(events):
        if not isinstance(event, dict) or event.get("type") != "turn.completed":
            continue
        # Events are retained across runs of the same thread, so a completion
        # is only terminal for this run when it belongs to this run's turn;
        # otherwise a previous run's completion would settle us instantly.
        if turn_id and event.get("turnId") not in {turn_id, None}:
            continue
        error = event.get("error")
        detail = ""
        if isinstance(error, dict):
            detail = str(error.get("message") or "")
        elif isinstance(error, str):
            detail = error
        if error or event.get("status") == "failed":
            return "error", detail
        if event.get("status") in {"interrupted", "cancelled", "canceled"}:
            return "interrupted", detail
        return "completed", detail
    return None


# ---------------------------------------------------------------------------
# Deliverable archiving
#
# Run workspaces are reused and reset between executions, so files must be
# snapshotted when a run finishes or the next run wipes them. The archive is
# the durable record backing the workbench message inbox.
# ---------------------------------------------------------------------------

_ARCHIVE_FILE_CAP_BYTES = 10 * 1024 * 1024
_ARCHIVE_TOTAL_CAP_BYTES = 50 * 1024 * 1024
_ARCHIVE_FILE_COUNT_CAP = 50
_METADATA_FILES = {"task.json", "input_manifest.json", "context_snapshot.json"}


def deliverables_archive_dir(run_id: str) -> Path:
    return store_path().parent / "deliverables" / run_id


def workspace_deliverables(workspace: Path) -> list[Path]:
    """User-facing files a run produced, mirroring the inbox scan rules."""
    deliverables = workspace / "deliverables"
    if deliverables.is_dir() and not deliverables.is_symlink():
        files = [
            path
            for path in sorted(deliverables.rglob("*"))
            if not path.is_symlink()
            and path.is_file()
            and not path.name.startswith(".")
        ]
        if files:
            return files
    if workspace.is_dir():
        return [
            path
            for path in sorted(workspace.iterdir())
            if not path.is_symlink()
            and path.is_file()
            and not path.name.startswith(".")
            and path.name not in _METADATA_FILES
        ]
    return []


def archive_run_deliverables(thread_id: str, run_id: str) -> None:
    """Snapshot the run's deliverable files into the durable archive."""
    import shutil

    from jw.paths import WORKSPACE_ROOT
    from jw.workspaces import read_binding

    try:
        base = Path(WORKSPACE_ROOT).expanduser().resolve()
        binding = read_binding(thread_id, base)
        if binding is None:
            return
        workspace = Path(binding.workspace).expanduser().resolve()
        if workspace != base and base not in workspace.parents:
            return
        if not workspace.is_dir():
            return
        files = workspace_deliverables(workspace)
        if not files:
            return
        target = deliverables_archive_dir(run_id)
        total = 0
        copied = 0
        for source in files[:_ARCHIVE_FILE_COUNT_CAP]:
            try:
                size = source.stat().st_size
                if size > _ARCHIVE_FILE_CAP_BYTES:
                    continue
                if total + size > _ARCHIVE_TOTAL_CAP_BYTES:
                    break
                relative = source.relative_to(workspace).as_posix()
                destination = target / relative
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, destination)
                total += size
                copied += 1
            except OSError:
                continue
        if copied == 0 and target.exists():
            shutil.rmtree(target, ignore_errors=True)
    except Exception:
        _log.warning("failed to archive deliverables for run %s", run_id)


async def _watch_run(
    run_id: str, thread_id: str, started_monotonic: float, turn_id: str | None = None
) -> None:
    """Track a fired turn to completion and settle the run record."""
    from jw.codex_runtime.service import codex_runtime_service

    service = codex_runtime_service()
    while True:
        await asyncio.sleep(_WATCH_POLL_SECONDS)
        try:
            snapshot = service.snapshot(thread_id)
        except Exception:
            continue
        terminal = _turn_terminal_status(snapshot.get("events") or [], turn_id)
        finished = terminal is not None and (
            turn_id is not None or not snapshot.get("activeTurnId")
        )
        if finished:
            status, detail = terminal
            feedback = _final_feedback(snapshot, turn_id)
            if status == "completed":
                final = "success" if feedback else "error"
                if not feedback:
                    feedback = detail or "运行完成，但没有产出文字回复。"
            elif status == "interrupted":
                final = "error"
                feedback = detail or "运行被中断。"
            else:
                final = "error"
                feedback = detail or feedback or "运行失败。"
            archive_run_deliverables(thread_id, run_id)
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
        "botOwner": job.get("botOwner"),
        "taskKey": job["taskKey"],
        "trigger": trigger,
        "threadId": thread_id,
        "startedAt": _iso(_utcnow()),
        "completedAt": None,
        "status": "running",
        "feedback": "",
    }
    _append_run(run)

    turn_id: str | None = None

    async def fire() -> None:
        import logging

        _log = logging.getLogger(__name__)
        nonlocal turn_id
        try:
            base = Path(WORKSPACE_ROOT).expanduser().resolve()
            binding = await asyncio.to_thread(
                ensure_thread_workspace,
                thread_id,
                base,
                project_id="default",
                first_request=str(job["prompt"]),
            )
            cwd = str(Path(binding.workspace).expanduser().resolve())
            service = codex_runtime_service()
            # Unattended runs have no client to supply the model: fall back to
            # the same user configuration the chat API uses, otherwise Codex
            # defaults to direct OpenAI which is unreachable in many deployments.
            from jw.config import get_effective_config

            cfg = await asyncio.to_thread(get_effective_config)
            started = await service.start_turn(
                thread_id,
                str(job["prompt"]),
                cwd,
                getattr(cfg, "model", None),
                getattr(cfg, "provider", None),
                approval_mode="auto",
            )
            turn_id = str(started.get("turnId") or "") or None
            _log.warning("cron run %s: start_turn returned", run_id[:8])
            try:
                service.update_thread_metadata(
                    thread_id,
                    {"title": f"定时任务：{job['name']}", "kind": "cron"},
                )
            except Exception:
                pass
        except Exception as exc:
            _log.warning("cron run %s: fire failed: %r", run_id[:8], exc)
            _update_run(
                run_id,
                {
                    "status": "error",
                    "feedback": f"运行启动失败：{type(exc).__name__}: {exc}",
                    "completedAt": _iso(_utcnow()),
                },
            )
            return
        await _watch_run(run_id, thread_id, time.monotonic(), turn_id)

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


@_locked_write
def _claim_due(now: datetime) -> list[dict[str, Any]]:
    store = _load_store()
    claimed = []
    changed = False
    for job in list(store["jobs"]):
        if not isinstance(job, dict) or not job.get("jobId"):
            continue
        if not job.get("enabled", True) or job.get("archived"):
            continue
        if not _visible(job):
            continue
        due = _parse_iso(job.get("nextRunAt"))
        if due is None:
            # Never computed (e.g. created while disabled) — arm it.
            nxt = compute_next_run_at(job, after=now)
            if nxt:
                job["nextRunAt"] = nxt
                changed = True
            continue
        if due > now:
            continue
        # Advance the schedule BEFORE firing so a crash or slow turn can
        # never double-fire the same instant.
        job["nextRunAt"] = compute_next_run_at(job, after=now)
        changed = True
        busy = any(
            isinstance(run, dict)
            and run.get("jobId") == job["jobId"]
            and run.get("status") == "running"
            for run in store.get("runs", [])
        )
        if not busy:
            claimed.append(job)
    if changed:
        _save_store(store)
    return claimed


async def _tick() -> None:
    from jw.codex_runtime.reminders import deliver_due

    now = _utcnow()
    try:
        await asyncio.to_thread(deliver_due, now)
    except Exception:
        _log.exception("Failed to deliver reminders")
    for job in _claim_due(now):
        try:
            await execute_run(job, trigger="scheduled")
        except Exception:
            pass


@_locked_write
def reconcile_orphaned_runs() -> None:
    """Settle run records left in 'running' by a previous backend process.

    Watchers are in-memory asyncio tasks, so a backend restart orphans every
    in-flight record: nothing will ever update it again. Mark them
    interrupted instead of letting them hang in the panel forever.
    """
    store = _load_store()
    orphans = [
        run
        for run in store.get("runs", [])
        if isinstance(run, dict) and run.get("status") == "running" and _visible(run)
    ]
    if not orphans:
        return
    for run in orphans:
        run["status"] = "error"
        run["feedback"] = "后端服务重启，这次运行的跟踪中断。"
        run["completedAt"] = _iso(_utcnow())
    _save_store(store)


async def run_cron_scheduler(*, tick_seconds: float = _TICK_SECONDS) -> None:
    """Lifespan background loop: fire due jobs until cancelled."""
    reconcile_orphaned_runs()
    while True:
        try:
            async with _STORE_LOCK:
                await _tick()
        except asyncio.CancelledError:
            raise
        except Exception:
            pass
        await asyncio.sleep(tick_seconds)
