"""Adapters for ordinary, persistent conversation runs."""

from __future__ import annotations

import asyncio
import logging
import os
from datetime import datetime, timezone
from pathlib import Path

from jw.tasks.service import (
    OPEN_STATUSES,
    UNSETTLED,
    TaskError,
    TaskService,
    fields,
    new_id,
    page,
    text,
)
from jw.workspaces import create_legacy_binding, ensure_thread_workspace, read_binding


logger = logging.getLogger(__name__)


class RuntimeAdapter:
    def __init__(self, base):
        self.base = base
        runtime = os.getenv("JW_AGENT_RUNTIME", "codex")
        self.runtime = "codex" if runtime == "codex" else "langgraph"

    def _codex(self):
        from jw.codex_runtime.service import codex_runtime_service

        return codex_runtime_service()

    async def _langgraph(self):
        from jw.langgraph_dev.sdk import (
            configured_langgraph_dev_url,
            get_langgraph_async_client,
        )

        url = await asyncio.to_thread(configured_langgraph_dev_url)
        return get_langgraph_async_client(url=url)

    async def conversations(self):
        if self.runtime == "codex":
            rows = self._codex().list_threads(limit=1000000)
        else:
            client = await self._langgraph()
            rows = []
            offset = 0
            while True:
                batch = await client.threads.search(
                    limit=100, offset=offset, sort_by="updated_at", sort_order="desc"
                )
                rows.extend(batch)
                if len(batch) < 100:
                    break
                offset += len(batch)
        return await asyncio.to_thread(self._conversations, rows)

    def _conversations(self, rows):
        result = []
        for row in rows:
            thread_id = row.get("id") or row.get("thread_id")
            binding = read_binding(thread_id, self.base)
            if binding is None:
                cwd = row.get("cwd")
                if self.runtime == "codex" and cwd:
                    if Path(cwd).resolve() == self.base:
                        binding = create_legacy_binding(thread_id, self.base)
                if binding is None:
                    continue
            metadata = row.get("metadata") or {}
            if metadata.get("kind") == "cron":
                continue
            status = row.get("status", "idle")
            if status not in ("idle", "busy", "interrupted", "error"):
                status = "idle"
            updated = (
                row.get("updatedAt") or row.get("updated_at") or binding.created_at
            )
            if isinstance(updated, (int, float)):
                updated = datetime.fromtimestamp(
                    updated / 1000 if updated > 1e12 else updated, timezone.utc
                ).isoformat()
            result.append(
                {
                    "thread_id": thread_id,
                    "title": row.get("title") or metadata.get("title") or thread_id,
                    "runtime": self.runtime,
                    "status": status,
                    "workspace_path": binding.workspace_path,
                    "updated_at": str(updated),
                    "dispatchable": status != "busy",
                    "unavailable_reason": "thread_busy" if status == "busy" else None,
                }
            )
        return result

    async def prepare(self, target, task):
        if not isinstance(target, dict):
            raise TaskError("validation_error", "target 必须为对象")
        kind = target.get("kind")
        if kind == "new":
            fields(target, ("kind",), ("kind",))
            thread_id = new_id()
            binding = await asyncio.to_thread(
                ensure_thread_workspace,
                thread_id,
                self.base,
                project_id="default",
                first_request=task["title"],
            )
        elif kind == "existing":
            fields(target, ("kind", "thread_id"), ("kind", "thread_id"))
            thread_id = text(
                target["thread_id"], "thread_id", required=True, maximum=240
            )
            conversations = await self.conversations()
            candidate = next(
                (c for c in conversations if c["thread_id"] == thread_id), None
            )
            if candidate is None:
                raise TaskError("thread_not_found", "当前工作区中找不到此会话", 404)
            if not candidate["dispatchable"]:
                raise TaskError("thread_busy", "会话正在运行，请稍后重试", 409)
            binding = await asyncio.to_thread(read_binding, thread_id, self.base)
            if binding is None:
                raise TaskError("thread_not_found", "当前工作区中找不到此会话", 404)
            if self.runtime == "codex":
                row = next(
                    (
                        r
                        for r in self._codex().list_threads(limit=1000000)
                        if r["id"] == thread_id
                    ),
                    {},
                )
                cwd = row.get("cwd")
                if (
                    cwd
                    and Path(cwd).expanduser().resolve()
                    != Path(binding.workspace).resolve()
                ):
                    raise TaskError(
                        "workspace_mismatch", "会话工作区与当前绑定不一致", 403
                    )
        else:
            raise TaskError("validation_error", "target.kind 不合法")
        return {
            "thread_id": thread_id,
            "runtime": self.runtime,
            "workspace_path": binding.workspace_path,
            "workspace": str(binding.workspace),
            "project_id": binding.project_id,
            "new_thread": kind == "new",
            "title": f"{task['code']} {task['title']}",
        }

    async def start(self, dispatch):
        if dispatch["runtime"] != self.runtime:
            raise TaskError("runtime_mismatch", "部署运行时已改变", 409)
        if self.runtime == "codex":
            return await self._start_codex(dispatch)
        return await self._start_langgraph(dispatch)

    async def _start_codex(self, dispatch):
        from jw.codex_runtime.service import CodexRuntimeError
        from jw.config import get_effective_config

        service = self._codex()
        cfg = await asyncio.to_thread(get_effective_config)
        record = next(
            (
                row
                for row in service.list_threads(limit=1000000)
                if row["id"] == dispatch["thread_id"]
            ),
            {},
        )
        override = record.get("modelOverride") or {}
        model = override.get("model") or cfg.model
        provider = override.get("model_provider") or cfg.provider
        try:
            response = await service.start_turn(
                dispatch["thread_id"],
                dispatch["prompt"],
                dispatch["workspace"],
                model,
                provider,
                "manual",
            )
        except CodexRuntimeError as exc:
            if "active turn" in str(exc):
                raise TaskError(
                    "thread_busy", "会话正在运行，请稍后重试", 409
                ) from None
            raise
        if dispatch["new_thread"]:
            service.update_thread_metadata(
                dispatch["thread_id"], {"title": dispatch["title"]}
            )
        return response["turnId"]

    async def _start_langgraph(self, dispatch):
        from jw.langgraph_dev.sdk import messages_input

        client = await self._langgraph()
        metadata = {"task_id": dispatch["task_id"], "dispatch_id": dispatch["id"]}
        project_id = dispatch.get("project_id") or "default"
        if dispatch["new_thread"]:
            await client.threads.create(
                thread_id=dispatch["thread_id"],
                graph_id="JW",
                if_exists="do_nothing",
                metadata={
                    "title": dispatch["title"],
                    "project_id": project_id,
                    "graph_id": "JW",
                    "assistant_id": "JW",
                },
            )
        thread = await client.threads.get(dispatch["thread_id"])
        thread_metadata = thread.get("metadata") or {}
        binding = await asyncio.to_thread(
            read_binding, dispatch["thread_id"], self.base
        )
        if binding is None or str(binding.workspace) != dispatch["workspace"]:
            raise TaskError("workspace_mismatch", "会话工作区不匹配", 403)
        configurable = {
            "project_id": project_id,
            "thread_id": dispatch["thread_id"],
            "base_workspace_dir": str(self.base),
            **metadata,
        }
        override = thread_metadata.get("model_override")
        if (
            isinstance(override, dict)
            and isinstance(override.get("model"), str)
            and override["model"]
        ):
            configurable["model"] = override["model"]
            if (
                isinstance(override.get("model_provider"), str)
                and override["model_provider"]
            ):
                configurable["model_provider"] = override["model_provider"]
        run = await client.runs.create(
            dispatch["thread_id"],
            "JW",
            input=messages_input(dispatch["prompt"]),
            config={"configurable": configurable},
            metadata=metadata,
            multitask_strategy="reject",
        )
        return run["run_id"]

    async def status(self, dispatch):
        if dispatch["runtime"] != self.runtime:
            return "unknown", dispatch["run_id"]
        if self.runtime == "codex":
            service = self._codex()
            thread_id = dispatch["thread_id"]
            run_id = dispatch["run_id"]
            if not run_id:
                inputs = (service._threads.get(thread_id) or {}).get("turnInputs") or {}
                run_id = next(
                    (
                        key
                        for key, value in inputs.items()
                        if value == dispatch["prompt"]
                    ),
                    None,
                )
            if not run_id:
                return "unknown", None
            status = service._turn_status(thread_id, run_id)
            if status is not None:
                return ("finished" if status == "completed" else "failed"), run_id
            if service._active_turns.get(thread_id) == run_id:
                return "running", run_id
            return "unknown", run_id
        client = await self._langgraph()
        run_id = dispatch["run_id"]
        if run_id:
            run = await client.runs.get(dispatch["thread_id"], run_id)
        else:
            runs = await client.runs.list(dispatch["thread_id"], limit=100)
            run = next(
                (
                    r
                    for r in runs
                    if (r.get("metadata") or {}).get("dispatch_id") == dispatch["id"]
                ),
                None,
            )
        if run is None:
            return "unknown", None
        state = {
            "success": "finished",
            "error": "failed",
            "timeout": "failed",
            "interrupted": "failed",
        }.get(run["status"], "running")
        return state, run["run_id"]


def _unavailable(exc):
    if isinstance(exc, TaskError):
        return exc
    logger.exception("Task runtime unavailable")
    return TaskError("runtime_unavailable", "会话运行时暂时不可用", 503)


class Dispatcher:
    def __init__(self, service: TaskService, adapter=None):
        self.service = service
        self.adapter = adapter or RuntimeAdapter(service.base)
        self.in_flight = set()

    async def dispatch(self, task_id, body, key):
        fields(
            body,
            ("expected_revision", "target", "instructions"),
            ("expected_revision", "target"),
        )
        text(body.get("instructions", ""), "instructions", maximum=10000)
        replay = await asyncio.to_thread(
            self.service.replay, task_id, "dispatch", body, key
        )
        if replay is not None:
            return replay
        task = (await asyncio.to_thread(self.service.get, task_id))["task"]
        self.service._revision(task, body)
        if task["status"] not in OPEN_STATUSES:
            raise TaskError("invalid_transition", "请先重开任务", 409)
        latest = task["latest_dispatch"]
        if latest and latest["state"] in UNSETTLED:
            raise TaskError("dispatch_active", "任务已有未决派发", 409)
        try:
            prepared = await self.adapter.prepare(body["target"], task)
        except Exception as exc:
            raise _unavailable(exc) from None
        return await asyncio.to_thread(
            self.service.mutate, task_id, "dispatch", body, key, prepared=prepared
        )

    async def conversations(self, query, limit, cursor):
        query = text(query, "q", maximum=240).casefold()
        try:
            rows = await self.adapter.conversations()
        except Exception as exc:
            raise _unavailable(exc) from None
        rows = [r for r in rows if query in f"{r['title']} {r['thread_id']}".casefold()]
        rows.sort(key=lambda r: (r["updated_at"], r["thread_id"]), reverse=True)
        revision = (await asyncio.to_thread(self.service.revision))["revision"]
        return page(
            rows,
            limit,
            cursor,
            fingerprint=f"conversations/{query}",
            key=lambda r: [r["updated_at"], r["thread_id"]],
            revision=revision,
        )

    async def launch(self, dispatch):
        dispatch_id = dispatch["id"]
        if dispatch_id in self.in_flight:
            return
        self.in_flight.add(dispatch_id)
        try:
            claimed = await asyncio.to_thread(
                self.service.dispatch_update,
                dispatch_id,
                "starting",
                expected=("pending",),
            )
            if not claimed:
                return
            run_id = await self.adapter.start(dispatch)
            await asyncio.to_thread(
                self.service.dispatch_update,
                dispatch_id,
                "running",
                expected=("starting",),
                run_id=run_id,
            )
        except asyncio.CancelledError:
            await asyncio.shield(
                asyncio.to_thread(
                    self.service.dispatch_update,
                    dispatch_id,
                    "unknown",
                    expected=("starting",),
                )
            )
            raise
        except TaskError as exc:
            await asyncio.to_thread(
                self.service.dispatch_update,
                dispatch_id,
                "failed",
                expected=("starting",),
                error={"code": exc.code, "message": str(exc)},
            )
        except Exception as exc:
            logger.exception("Task dispatch start failed")
            status = getattr(getattr(exc, "response", None), "status_code", None)
            definite = status in (400, 404, 409, 422)
            await asyncio.to_thread(
                self.service.dispatch_update,
                dispatch_id,
                "failed" if definite else "unknown",
                expected=("starting",),
                error={
                    "code": "runtime_unavailable",
                    "message": "运行启动失败"
                    if definite
                    else "运行启动状态未知，请先检查会话",
                },
            )
        finally:
            self.in_flight.discard(dispatch_id)

    async def reconcile(self):
        dispatches = await asyncio.to_thread(self.service.dispatches)
        for dispatch in dispatches:
            if dispatch["id"] in self.in_flight:
                continue
            if dispatch["state"] == "pending":
                await self.launch(dispatch)
            elif dispatch["state"] in ("starting", "running", "unknown"):
                try:
                    state, run_id = await self.adapter.status(dispatch)
                except Exception:
                    logger.debug("Task dispatch status check failed", exc_info=True)
                    continue
                if state == "unknown" and dispatch["state"] == "running":
                    continue
                await asyncio.to_thread(
                    self.service.dispatch_update,
                    dispatch["id"],
                    state,
                    expected=("starting", "running", "unknown"),
                    run_id=run_id,
                )
