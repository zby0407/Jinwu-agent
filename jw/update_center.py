"""Coordinated automatic and manual refresh of built-in data and literature.

The runtime HTTP process owns this module's singleton.  Update executions are
small, auditable background jobs rather than agent actions: every run keeps a
live in-memory progress snapshot while it is active and appends a persistent
receipt when it finishes.  Data payloads remain immutable on disk; a changed
upstream release is registered under a digest-qualified path instead of
overwriting the input a previous research run may have hash-bound.
"""

from __future__ import annotations

import asyncio
import copy
import hashlib
import json
import logging
import os
import tempfile
import threading
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from filelock import FileLock, Timeout

from jw import solar_data_catalog
from jw.data_source_registrations import latest_registrations
from jw.data_source_settings import load_source_settings
from jw.paths import DATA_DIR, WORKSPACE_ROOT
from jw.solar_data_catalog import SOLAR_DATASETS
from jw.workspaces import register_project_data_file

logger = logging.getLogger(__name__)

UPDATE_KINDS = ("data", "literature")
_SCHEMA_VERSION = "jw-update-center-v1"
_HISTORY_LIMIT = 10


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


def _parse_time(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def _flag(name: str, default: bool = True) -> bool:
    fallback = "1" if default else "0"
    return os.getenv(name, fallback).strip().lower() not in {
        "0",
        "false",
        "no",
        "off",
    }


def update_scheduler_enabled() -> bool:
    """Whether this process should own the periodic update loop."""

    return _flag("JW_UPDATE_SCHEDULER", False)


def auto_update_enabled(kind: str) -> bool:
    if kind == "data":
        return _flag("JW_DATA_AUTO_UPDATE", True)
    if kind == "literature":
        return _flag("JW_LITERATURE_AUTO_UPDATE", True)
    return False


def auto_update_hour() -> int:
    try:
        return max(0, min(int(os.getenv("JW_UPDATE_HOUR_UTC", "3")), 23))
    except ValueError:
        return 3


def _state_dir() -> Path:
    return DATA_DIR / "update_center"


def _workspace_key() -> str:
    try:
        resolved = str(WORKSPACE_ROOT.resolve())
    except OSError:
        resolved = str(WORKSPACE_ROOT)
    return hashlib.sha256(resolved.encode("utf-8")).hexdigest()[:16]


def _state_path(kind: str) -> Path:
    if kind == "data":
        return _state_dir() / f"data-{_workspace_key()}.json"
    return _state_dir() / f"{kind}.json"


def _lock_path(kind: str) -> Path:
    if kind == "data":
        return _state_dir() / f"data-{_workspace_key()}.lock"
    return _state_dir() / f"{kind}.lock"


def _empty_state(kind: str) -> dict[str, Any]:
    return {
        "schema_version": _SCHEMA_VERSION,
        "kind": kind,
        "last_run": None,
        "history": [],
    }


def _read_state(kind: str) -> dict[str, Any]:
    path = _state_path(kind)
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return _empty_state(kind)
    if not isinstance(payload, dict):
        return _empty_state(kind)
    state = _empty_state(kind)
    if isinstance(payload.get("last_run"), dict):
        state["last_run"] = payload["last_run"]
    if isinstance(payload.get("history"), list):
        state["history"] = [
            item for item in payload["history"] if isinstance(item, dict)
        ][:_HISTORY_LIMIT]
    return state


def _write_state(kind: str, state: dict[str, Any]) -> None:
    path = _state_path(kind)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f".{path.name}.{os.getpid()}.tmp")
    temporary.write_text(
        json.dumps(state, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    os.replace(temporary, path)


def _record_finished_run(kind: str, run: dict[str, Any]) -> None:
    state = _read_state(kind)
    history = [run]
    history.extend(
        item
        for item in state.get("history", [])
        if isinstance(item, dict) and item.get("run_id") != run.get("run_id")
    )
    state["last_run"] = run
    state["history"] = history[:_HISTORY_LIMIT]
    try:
        _write_state(kind, state)
    except OSError:
        logger.warning("could not persist %s update receipt", kind, exc_info=True)


def _last_run_time(state: dict[str, Any]) -> datetime | None:
    last = state.get("last_run")
    if not isinstance(last, dict):
        return None
    return _parse_time(last.get("finished_at")) or _parse_time(last.get("started_at"))


def _daily_gate(now: datetime) -> datetime:
    return now.replace(hour=auto_update_hour(), minute=0, second=0, microsecond=0)


def _due_and_next(
    kind: str,
    state: dict[str, Any],
    *,
    running: bool,
    now: datetime | None = None,
) -> tuple[bool, str | None]:
    """Calendar-day update rule, in UTC.

    A never-refreshed service is due immediately after backend startup.  After
    that, one successful or attempted check per UTC day is enough; the check
    fires at/after ``JW_UPDATE_HOUR_UTC`` (default 03:00).  A manual refresh
    on the same UTC day counts as that day's refresh.
    """

    now = (now or datetime.now(UTC)).astimezone(UTC)
    if not auto_update_enabled(kind) or running:
        return False, None
    gate = _daily_gate(now)
    last = _last_run_time(state)
    if last is None:
        return True, now.isoformat()
    if last.date() == now.date():
        next_due = gate + timedelta(days=1)
        return False, next_due.isoformat()
    if now >= gate:
        return True, now.isoformat()
    return False, gate.isoformat()


def _bounded_ids(value: Any) -> list[str]:
    if value in (None, ""):
        return []
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        raise ValueError("item ids must be a list of strings")
    result: list[str] = []
    for item in value:
        if not isinstance(item, str) or not item.strip():
            raise ValueError("item ids must be non-empty strings")
        normalized = item.strip()
        if normalized not in result:
            result.append(normalized)
    return result[:50]


def _safe_error(exc: BaseException) -> str:
    return f"{type(exc).__name__}: {str(exc)[:280]}"


def _versioned_data_relative(relative: str, digest: str, retrieved_at: str) -> str:
    del retrieved_at  # the retrieval timestamp belongs in provenance, not identity
    source = Path(relative)
    return (source.parent / "updates" / digest[:16] / source.name).as_posix()


def _register_data_release(
    staged: Path,
    dataset_id: str,
    relative: str,
    digest: str,
    retrieved_at: str,
    provenance: dict[str, Any],
) -> tuple[dict[str, Any], bool]:
    """Register at the stable path when bytes are identical, else version.

    ``register_project_data_file`` deliberately forbids overwriting different
    bytes.  Reusing the canonical path for an identical upstream file is still
    immutable and keeps long-running research instructions stable; only a real
    upstream change needs the digest-qualified fallback.
    """

    try:
        return (
            register_project_data_file(
                WORKSPACE_ROOT,
                staged,
                relative,
                dataset_id=dataset_id,
                provenance=provenance,
                project_id="default",
            ),
            False,
        )
    except FileExistsError:
        return (
            register_project_data_file(
                WORKSPACE_ROOT,
                staged,
                _versioned_data_relative(relative, digest, retrieved_at),
                dataset_id=dataset_id,
                provenance=provenance,
                project_id="default",
            ),
            True,
        )


def _validation_summary(provenance: dict[str, Any]) -> dict[str, Any]:
    validation = provenance.get("validation")
    validation = validation if isinstance(validation, dict) else {}
    return {
        "coverage_start": validation.get("coverage_start"),
        "coverage_end": validation.get("coverage_end")
        or validation.get("latest_valid_observation"),
        "row_count": validation.get("row_count"),
    }


def _finish_counts(items: list[dict[str, Any]]) -> dict[str, int]:
    counts: dict[str, int] = {
        "total_items": len(items),
        "updated_count": 0,
        "unchanged_count": 0,
        "failed_count": 0,
        "skipped_count": 0,
        "ok_count": 0,
        "partial_count": 0,
        "result_count": 0,
        "new_source_count": 0,
        "new_family_count": 0,
    }
    for item in items:
        status = str(item.get("status") or "")
        if status == "updated":
            counts["updated_count"] += 1
        elif status == "unchanged":
            counts["unchanged_count"] += 1
        elif status == "failed":
            counts["failed_count"] += 1
        elif status == "skipped":
            counts["skipped_count"] += 1
        elif status == "ok":
            counts["ok_count"] += 1
        elif status == "partial":
            counts["partial_count"] += 1
        for key in ("result_count", "new_source_count", "new_family_count"):
            try:
                counts[key] += int(item.get(key) or 0)
            except (TypeError, ValueError):
                pass
    return counts


def _overall_status(items: list[dict[str, Any]]) -> str:
    if not items:
        return "ok"
    statuses = {str(item.get("status") or "") for item in items}
    failures = bool(statuses & {"failed"})
    successes = bool(statuses & {"updated", "unchanged", "ok", "partial"})
    if failures and successes:
        return "partial"
    if failures and not successes:
        return "error"
    if "partial" in statuses:
        return "partial"
    return "ok"


class UpdateCenter:
    """Process-local coordinator with persistent completion receipts."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._running: dict[str, dict[str, Any]] = {}
        self._tasks: set[asyncio.Task[None]] = set()

    def _plan(self, kind: str, item_ids: list[str]) -> list[dict[str, Any]]:
        if kind == "data":
            by_id = {str(item["id"]): item for item in SOLAR_DATASETS}
            unknown = [item_id for item_id in item_ids if item_id not in by_id]
            if unknown:
                raise ValueError("unknown built-in dataset id: " + ", ".join(unknown))
            enabled = load_source_settings()
            selected = item_ids or [
                dataset_id for dataset_id in by_id if enabled.get(dataset_id, True)
            ]
            return [
                {
                    "id": dataset_id,
                    "title": str(by_id[dataset_id].get("title_zh") or dataset_id),
                    "status": "pending",
                }
                for dataset_id in selected
            ]
        if kind == "literature":
            from jw.domain import ensure_domain_source_path

            ensure_domain_source_path()
            from knowledge_base.literature import load_literature_feeds

            catalog = load_literature_feeds()
            by_id = {str(item["id"]): item for item in catalog["feeds"]}
            unknown = [item_id for item_id in item_ids if item_id not in by_id]
            if unknown:
                raise ValueError("unknown literature feed id: " + ", ".join(unknown))
            selected = item_ids or [
                feed_id for feed_id, feed in by_id.items() if feed.get("enabled", True)
            ]
            return [
                {
                    "id": feed_id,
                    "title": str(by_id[feed_id].get("title_zh") or feed_id),
                    "status": "pending",
                }
                for feed_id in selected
            ]
        raise ValueError(f"unknown update kind: {kind}")

    async def start_update(
        self,
        kind: str,
        *,
        trigger: str = "manual",
        item_ids: list[str] | None = None,
    ) -> tuple[str, dict[str, Any]]:
        if kind not in UPDATE_KINDS:
            raise ValueError(f"unknown update kind: {kind}")
        ids = _bounded_ids(item_ids)
        items = await asyncio.to_thread(self._plan, kind, ids)
        with self._lock:
            outcome = "started"
            if self._running.get(kind) is not None:
                outcome = "already_running"
            else:
                run_id = uuid.uuid4().hex
                started_at = utc_now()
                self._running[kind] = {
                    "run_id": run_id,
                    "kind": kind,
                    "trigger": trigger,
                    "started_at": started_at,
                    "current_item": None,
                    "completed_items": 0,
                    "total_items": len(items),
                    "items": copy.deepcopy(items),
                    "message": "已排队，等待更新 worker 启动",
                }
                task = asyncio.create_task(
                    self._execute_run(kind, run_id, trigger, items)
                )
                self._tasks.add(task)
                task.add_done_callback(self._tasks.discard)
        # State snapshots touch JSON receipts on disk; keep that blocking IO
        # off the event loop for langgraph-dev's blockbuster enforcement.
        return outcome, await asyncio.to_thread(self.snapshot_kind, kind)

    def _progress(
        self,
        kind: str,
        run_id: str,
        phase: str,
        item_id: str,
        patch: dict[str, Any] | None = None,
    ) -> None:
        with self._lock:
            running = self._running.get(kind)
            if running is None or running.get("run_id") != run_id:
                return
            item = next(
                (entry for entry in running["items"] if entry.get("id") == item_id),
                None,
            )
            if item is None:
                return
            if phase == "start":
                running["current_item"] = item_id
                running["message"] = f"正在更新 {item.get('title') or item_id}"
                item["status"] = "running"
                item["started_at"] = utc_now()
                return
            if patch:
                item.update(patch)
            item["finished_at"] = utc_now()
            running["completed_items"] = int(running.get("completed_items") or 0) + 1
            running["current_item"] = None
            running["message"] = (
                f"已完成 {running['completed_items']} / {running['total_items']} 项"
            )

    async def _execute_run(
        self,
        kind: str,
        run_id: str,
        trigger: str,
        planned_items: list[dict[str, Any]],
    ) -> None:
        try:
            result = await asyncio.to_thread(
                self._run_blocking, kind, run_id, trigger, planned_items
            )
        except Exception as exc:  # defensive final boundary
            logger.exception("%s update worker failed", kind)
            result = {
                "status": "error",
                "summary": {"message": _safe_error(exc)},
            }
        await asyncio.to_thread(self._finish_run, kind, run_id, trigger, result)

    def _run_blocking(
        self,
        kind: str,
        run_id: str,
        trigger: str,
        planned_items: list[dict[str, Any]],
    ) -> dict[str, Any]:
        lock_path = _lock_path(kind)
        lock_path.parent.mkdir(parents=True, exist_ok=True)
        lock = FileLock(str(lock_path), timeout=0)
        try:
            with lock:
                if kind == "data":
                    return self._execute_data_update(run_id, trigger, planned_items)
                return self._execute_literature_update(run_id, trigger, planned_items)
        except Timeout:
            for item in planned_items:
                self._progress(
                    kind,
                    run_id,
                    "finish",
                    str(item["id"]),
                    {
                        "status": "skipped",
                        "message": "另一个后端进程正在执行同类更新",
                    },
                )
            return {
                "status": "busy",
                "summary": {"message": "另一个后端进程正在执行同类更新"},
            }

    def _execute_data_update(
        self,
        run_id: str,
        trigger: str,
        planned_items: list[dict[str, Any]],
    ) -> dict[str, Any]:
        specifications = {str(item["id"]): item for item in SOLAR_DATASETS}
        registrations = latest_registrations()
        enabled_state = load_source_settings()
        retrieved_at = utc_now()
        with tempfile.TemporaryDirectory(prefix="jinwu-data-update-") as temp_dir:
            temporary_root = Path(temp_dir)
            for planned in planned_items:
                dataset_id = str(planned["id"])
                dataset = specifications[dataset_id]
                self._progress("data", run_id, "start", dataset_id)
                if not enabled_state.get(dataset_id, True):
                    self._progress(
                        "data",
                        run_id,
                        "finish",
                        dataset_id,
                        {"status": "skipped", "message": "数据源已停用"},
                    )
                    continue
                try:
                    acquire = getattr(solar_data_catalog, str(dataset["acquire"]))
                    payload, provenance = acquire()
                    digest = hashlib.sha256(payload).hexdigest()
                    prior = registrations.get(dataset_id) or {}
                    unchanged = str(prior.get("data_sha256") or "") == digest
                    provenance = dict(provenance)
                    provenance.update(
                        retrieved_at=retrieved_at,
                        update_run_id=run_id,
                        update_trigger=trigger,
                        refresh_policy="daily_authoritative_source_check",
                    )
                    relative = str(dataset["relative"])
                    staged = temporary_root / f"{dataset_id}-{digest[:12]}"
                    staged.write_bytes(payload)
                    record, versioned_path = _register_data_release(
                        staged,
                        dataset_id,
                        relative,
                        digest,
                        retrieved_at,
                        provenance,
                    )
                    validation = _validation_summary(provenance)
                    patch = {
                        "status": "unchanged" if unchanged else "updated",
                        "message": (
                            "上游内容未变化，已重新校验"
                            if unchanged
                            else "检测到上游变化并登记新版本"
                        ),
                        "sha256": digest,
                        "bytes": record.get("bytes"),
                        "data_path": record.get("path"),
                        "versioned_path": versioned_path,
                        "retrieved_at": retrieved_at,
                        **validation,
                    }
                    registrations[dataset_id] = {
                        **prior,
                        "data_sha256": digest,
                        "data_path": record.get("path"),
                    }
                    self._progress("data", run_id, "finish", dataset_id, patch)
                except Exception as exc:  # continue independent datasets
                    logger.warning(
                        "built-in data update failed for %s", dataset_id, exc_info=True
                    )
                    self._progress(
                        "data",
                        run_id,
                        "finish",
                        dataset_id,
                        {"status": "failed", "message": _safe_error(exc)},
                    )
        return {"status": "", "summary": {}}

    def _execute_literature_update(
        self,
        run_id: str,
        trigger: str,
        planned_items: list[dict[str, Any]],
    ) -> dict[str, Any]:
        del trigger  # receipts already distinguish feed syncs by timestamp/id
        from jw.domain import ensure_domain_source_path

        ensure_domain_source_path()
        from knowledge_base.literature import (
            load_literature_feeds,
            sync_literature_feed,
        )
        from knowledge_base.store import KnowledgeStore

        catalog = load_literature_feeds()
        feeds = {str(item["id"]): item for item in catalog["feeds"]}
        with KnowledgeStore() as store:
            for planned in planned_items:
                feed_id = str(planned["id"])
                feed = feeds.get(feed_id)
                self._progress("literature", run_id, "start", feed_id)
                if feed is None:
                    self._progress(
                        "literature",
                        run_id,
                        "finish",
                        feed_id,
                        {"status": "failed", "message": "订阅目录中不存在"},
                    )
                    continue
                if not feed.get("enabled", True):
                    self._progress(
                        "literature",
                        run_id,
                        "finish",
                        feed_id,
                        {"status": "skipped", "message": "订阅已停用"},
                    )
                    continue
                try:
                    receipt = sync_literature_feed(store, feed_id)
                    remote_status = str(receipt.get("status") or "ok")
                    status = {
                        "ok": "ok",
                        "partial": "partial",
                        "unavailable": "failed",
                    }.get(remote_status, "partial")
                    diagnostics = receipt.get("provider_diagnostics") or {}
                    diagnostic_text = ""
                    if isinstance(diagnostics, dict) and diagnostics:
                        diagnostic_text = "；" + "; ".join(
                            f"{provider}: {str(diagnostic)[:120]}"
                            for provider, diagnostic in list(diagnostics.items())[:4]
                        )
                    patch = {
                        "status": status,
                        "remote_status": remote_status,
                        "message": (
                            f"候选 {receipt.get('count', 0)} 篇，新增来源 "
                            f"{receipt.get('new_source_count', 0)} 篇"
                            f"{diagnostic_text}"
                        ),
                        "result_count": receipt.get("count") or 0,
                        "new_source_count": receipt.get("new_source_count") or 0,
                        "new_family_count": receipt.get("new_family_count") or 0,
                        "provider_diagnostics": receipt.get("provider_diagnostics")
                        or {},
                    }
                    self._progress("literature", run_id, "finish", feed_id, patch)
                except Exception as exc:  # continue independent feeds
                    logger.warning(
                        "literature feed update failed for %s", feed_id, exc_info=True
                    )
                    self._progress(
                        "literature",
                        run_id,
                        "finish",
                        feed_id,
                        {"status": "failed", "message": _safe_error(exc)},
                    )
        return {"status": "", "summary": {}}

    def _finish_run(
        self,
        kind: str,
        run_id: str,
        trigger: str,
        result: dict[str, Any],
    ) -> None:
        with self._lock:
            running = self._running.get(kind)
        if running is None or running.get("run_id") != run_id:
            return
        items = copy.deepcopy(running.get("items") or [])
        catastrophic = result.get("status") == "error" and result.get(
            "summary", {}
        ).get("message")
        for item in items:
            if item.get("status") in {"pending", "running"}:
                item["status"] = "failed" if catastrophic else "skipped"
                item["message"] = str(catastrophic or "更新未完成（后端可能已重启）")
                item["finished_at"] = utc_now()
        counts = _finish_counts(items)
        status = str(result.get("status") or "") or _overall_status(items)
        summary = {
            **counts,
            **dict(result.get("summary") or {}),
        }
        if not summary.get("message"):
            if status == "ok":
                summary["message"] = "更新完成"
            elif status == "partial":
                summary["message"] = "部分项目更新失败或来源不可用"
            elif status == "busy":
                summary["message"] = "另一个后端进程正在执行同类更新"
            else:
                summary["message"] = "更新失败"
        run = {
            "run_id": run_id,
            "kind": kind,
            "trigger": trigger,
            "started_at": running.get("started_at"),
            "finished_at": utc_now(),
            "status": status,
            "summary": summary,
            "items": items,
        }
        try:
            # Keep the run visible as running until its receipt is durable.
            # Otherwise a snapshot can briefly report both ``is_running=False``
            # and ``last_run=None``; slower Windows filesystems made that race
            # visible in CI.
            _record_finished_run(kind, run)
        finally:
            with self._lock:
                current = self._running.get(kind)
                if current is not None and current.get("run_id") == run_id:
                    self._running.pop(kind, None)

    def snapshot_kind(self, kind: str) -> dict[str, Any]:
        state = _read_state(kind)
        with self._lock:
            running = copy.deepcopy(self._running.get(kind))
        due, next_due = _due_and_next(kind, state, running=running is not None)
        return {
            "kind": kind,
            "is_running": running is not None,
            "running": running,
            "last_run": state.get("last_run"),
            "history": state.get("history") or [],
            "auto_update": {
                "enabled": auto_update_enabled(kind),
                "scheduler_enabled": update_scheduler_enabled(),
                "frequency": "daily",
                "hour_utc": auto_update_hour(),
                "due_now": due,
                "next_due_at": next_due,
            },
        }

    def snapshot(self) -> dict[str, Any]:
        return {
            "status": "ok",
            "schema_version": _SCHEMA_VERSION,
            "generated_at": utc_now(),
            "data": self.snapshot_kind("data"),
            "literature": self.snapshot_kind("literature"),
        }

    def due(self, kind: str) -> bool:
        with self._lock:
            running = kind in self._running
        due, _next = _due_and_next(kind, _read_state(kind), running=running)
        return due


_CENTER = UpdateCenter()


def update_center() -> UpdateCenter:
    return _CENTER


async def run_update_scheduler(*, initial_delay: float = 8.0) -> None:
    """Run due daily refreshes while the runtime HTTP process is alive."""

    center = update_center()
    await asyncio.sleep(initial_delay)
    while True:
        for kind in UPDATE_KINDS:
            try:
                if await asyncio.to_thread(center.due, kind):
                    status, _snapshot = await center.start_update(
                        kind, trigger="automatic"
                    )
                    if status == "started":
                        logger.info("started automatic %s update", kind)
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("automatic %s update could not be started", kind)
        await asyncio.sleep(300)


__all__ = [
    "UPDATE_KINDS",
    "UpdateCenter",
    "auto_update_enabled",
    "run_update_scheduler",
    "update_center",
    "update_scheduler_enabled",
]
