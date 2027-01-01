"""Adapters for ordinary, persistent conversation runs."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from pathlib import Path

from jw.tasks.service import (
    DISPATCH_FIELDS,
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


def dispatch_models():
    """Return only provider-native IDs the configured Codex worker can route."""
    from jw.codex_runtime.service import UnsupportedCodexModelError, map_jw_model
    from jw.config import get_effective_config
    from jw.desktop_setup import (
        MAX_MODEL_CHARS,
        SetupError,
        is_configured,
        list_provider_models,
    )
    from jw.model_accounts import CUSTOM, is_named

    cfg = get_effective_config()
    named = is_named(cfg.provider)
    if not is_configured(cfg) or (not named and cfg.provider not in ("openai", CUSTOM)):
        raise TaskError("model_unavailable", "请先配置 Codex 支持的模型提供方")
    payload = (
        {"provider": CUSTOM, "account_id": cfg.provider}
        if named
        else {"provider": cfg.provider}
    )
    try:
        names = list_provider_models(payload)["models"]
    except SetupError:
        raise TaskError(
            "model_unavailable", "无法获取可用执行模型，请检查模型配置后重试", 503
        ) from None
    models = []
    for name in names:
        if not name or len(name) > MAX_MODEL_CHARS:
            continue
        try:
            map_jw_model(cfg.provider, name)
        except UnsupportedCodexModelError:
            continue
        models.append(name)
    return {"model_provider": cfg.provider, "models": models}


def _dispatch_model(body):
    from jw.desktop_setup import MAX_MODEL_CHARS

    model = text(body.get("model"), "model", required=True, maximum=MAX_MODEL_CHARS)
    provider = None
    if "model_provider" in body:
        provider = text(
            body["model_provider"], "model_provider", required=True, maximum=80
        )
    catalog = dispatch_models()
    if (
        provider not in (None, catalog["model_provider"])
        or model not in catalog["models"]
    ):
        raise TaskError("model_unavailable", "指定的执行模型不可用，请重新选择")
    return {"model": model, "model_provider": catalog["model_provider"]}


class RuntimeAdapter:
    def __init__(self, base, thread_rows=None):
        self.base = base
        self.runtime = "codex"
        self._thread_rows = thread_rows

    def _codex(self):
        from jw.codex_runtime.service import codex_runtime_service

        return codex_runtime_service()

    def _rows(self):
        if self._thread_rows is not None:
            return self._thread_rows()
        return self._codex().list_threads(limit=1000000)

    async def conversations(self):
        rows = self._rows()
        return await asyncio.to_thread(self._conversations, rows)

    def _conversations(self, rows):
        from jw.bot.service import BOT_KIND, bot_thread_id

        bot_id = bot_thread_id(self.base)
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
            if (
                (row.get("metadata") or {}).get("kind") == "cron"
                or (row.get("modelOverride") or {}).get("model_provider") == "chatgpt"
                or row.get("kind") in ("cron", BOT_KIND)
                or thread_id == bot_id
            ):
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
                    "title": row.get("title")
                    or (row.get("metadata") or {}).get("title")
                    or thread_id,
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
        latest = task.get("latest_dispatch")
        if (
            latest
            and latest["state"] == "interrupted"
            and any(
                (row.get("id") or row.get("thread_id")) == latest["thread_id"]
                and row.get("status") == "busy"
                for row in self._rows()
            )
        ):
            raise TaskError("thread_busy", "原会话正在运行，请先检查会话", 409)
        if kind == "new":
            fields(target, ("kind",), ("kind",))
            thread_id = new_id()
            binding = await asyncio.to_thread(
                ensure_thread_workspace,
                thread_id,
                self.base,
                project_id=task.get("source_project", "default"),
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
                    (r for r in self._rows() if r["id"] == thread_id),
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
        from jw.tasks.inputs import stage_inputs

        await asyncio.to_thread(stage_inputs, self.base, dispatch)
        return await self._start_codex(dispatch)

    async def _start_codex(self, dispatch):
        from jw.codex_runtime.service import (
            CodexRuntimeError,
            DatasetReadError,
            ReferenceReadError,
        )
        from jw.config import get_effective_config

        service = self._codex()
        if "model" in dispatch:
            model, provider = dispatch["model"], dispatch["model_provider"]
        elif "source_model" in dispatch:
            model, provider = dispatch["source_model"], dispatch["source_provider"]
        else:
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
        except ReferenceReadError as exc:
            raise TaskError("reference_unavailable", str(exc), 422) from None
        except DatasetReadError as exc:
            raise TaskError("dataset_unavailable", str(exc), 422) from None
        except CodexRuntimeError as exc:
            if "stale_dispatch" in str(exc):
                raise TaskError("stale_dispatch", "本次派发已失效", 409) from None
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

    @staticmethod
    def _turn_state(service, thread_id, run_id):
        status = service._turn_status(thread_id, run_id)
        if status in {"interrupted", "cancelled", "canceled"}:
            for event in reversed(service._events.get(thread_id, [])):
                if (
                    event.get("type") == "turn.completed"
                    and event.get("turnId") == run_id
                ):
                    if event.get("error"):
                        return "failed"
                    break
            return "interrupted"
        if status is not None:
            return "finished" if status == "completed" else "failed"
        return (
            "running" if service._active_turns.get(thread_id) == run_id else "unknown"
        )

    async def status(self, dispatch):
        if dispatch["runtime"] != "codex":
            return "unknown", dispatch["run_id"]
        service = self._codex()
        thread_id = dispatch["thread_id"]
        run_id = dispatch["run_id"]
        if dispatch.get("state") == "interrupted":
            state = "interrupted"
        elif run_id:
            state = self._turn_state(service, thread_id, run_id)
            if state != "interrupted":
                return state, run_id
        else:
            state = "unknown"
        inputs = (service._threads.get(thread_id) or {}).get("turnInputs") or {}
        for candidate in reversed(inputs):
            if candidate == run_id:
                break
            if inputs[candidate] != dispatch["prompt"]:
                continue
            if (
                run_id
                and run_id not in inputs
                and service._active_turns.get(thread_id) != candidate
            ):
                break
            candidate_state = self._turn_state(service, thread_id, candidate)
            if candidate_state == "unknown" and run_id:
                break
            return candidate_state, candidate
        return state, run_id


def project_dispatch_context(base: str | Path, project_id: str | None) -> dict:
    """Build stable project charter + pinned ground truth metadata for dispatch."""
    pid = str(project_id or "").strip()
    if not pid:
        return {}
    try:
        from jw.project_workspace import build_project_system_prefix

        result = build_project_system_prefix(base, pid)
    except Exception:
        return {}
    if not result.text:
        return {}
    return {
        "project_context_digest": result.digest,
        "project_context_truncated": result.truncated,
    }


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

    async def dispatch(
        self, task_id, body, key, *, actor=None, wake=None, bot_turn=None
    ):
        if wake is not None:
            raise TaskError(
                "user_confirmation_required",
                "任务通知不能启动派发，请等待用户明确确认。",
                409,
            )
        fields(
            body,
            DISPATCH_FIELDS,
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
        if wake is not None and latest and latest["state"] == "interrupted":
            raise TaskError("user_confirmation_required", "请等待用户确认重跑", 409)
        try:
            selection = {}
            owner = task["created_by"]
            if owner["kind"] == "research":
                selection["source_project"] = owner["project_id"]
                selection["source_thread_id"] = owner["thread_id"]
            if "model" in body or "model_provider" in body:
                selection.update(await asyncio.to_thread(_dispatch_model, body))
            if bot_turn:
                from jw.bot.service import bot_actor
                from jw.tasks.inputs import dispatch_inputs

                research = (
                    actor
                    and actor.get("kind") == "research"
                    and owner == actor
                    and task["swarm_role"] == "branch"
                    and body["target"] == {"kind": "new"}
                )
                if (
                    not (research or actor == bot_actor(self.service.base))
                    or bot_turn.get("thread_id") != actor["thread_id"]
                ):
                    raise TaskError("workspace_mismatch", "派发会话身份不符", 403)
                selection["network"] = bool(bot_turn.get("network"))
                if refs := bot_turn.get("references"):
                    # Forward only validated selectors and required reads. The
                    # worker must independently resolve and read its originals.
                    selection["reference_sources"] = {
                        source: refs["required"].get(source, [])
                        for source in refs["sources"]
                    }
                if bot_turn.get("dataset_files"):
                    # Pass only server-verified IDs and hashes. The worker resolves
                    # the current local originals again before starting its turn.
                    selection["dataset_versions"] = {
                        key: info["sha256"]
                        for key, info in bot_turn["dataset_files"].items()
                    }
                if research and "model" not in selection and bot_turn.get("model"):
                    selection.update(
                        source_model=bot_turn["model"],
                        source_provider=bot_turn["model_provider"],
                    )
                if research or bot_turn.get("uploads"):
                    selection.update(
                        await asyncio.to_thread(
                            dispatch_inputs, self.service.base, bot_turn
                        )
                    )
                    if research and selection["source_project"] != actor["project_id"]:
                        raise TaskError(
                            "workspace_mismatch", "发起会话的项目已改变", 403
                        )
            if selection.get("source_project"):
                task = {**task, "source_project": selection["source_project"]}
            prepared = await self.adapter.prepare(body["target"], task)
            if (
                selection.get("source_project")
                and prepared["project_id"] != selection["source_project"]
            ):
                raise TaskError("workspace_mismatch", "请在原项目内派发", 403)
            project_ctx = await asyncio.to_thread(
                project_dispatch_context, self.service.base, prepared.get("project_id")
            )
        except Exception as exc:
            raise _unavailable(exc) from None
        return await asyncio.to_thread(
            self.service.mutate,
            task_id,
            "dispatch",
            body,
            key,
            prepared={**prepared, **selection, **project_ctx},
            actor=actor,
            wake=wake,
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
            if "model" in dispatch or "model_provider" in dispatch:
                try:
                    await asyncio.to_thread(_dispatch_model, dispatch)
                except Exception as exc:
                    error = _unavailable(exc)
                    await asyncio.to_thread(
                        self.service.dispatch_update,
                        dispatch_id,
                        "failed",
                        expected=("pending",),
                        error={"code": error.code, "message": str(error)},
                    )
                    return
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
        pending = [
            dispatch
            for dispatch in dispatches
            if dispatch["id"] not in self.in_flight and dispatch["state"] == "pending"
        ]
        if pending:
            semaphore = asyncio.Semaphore(6)

            async def launch_bounded(item):
                async with semaphore:
                    await self.launch(item)

            outcomes = await asyncio.gather(
                *(launch_bounded(item) for item in pending),
                return_exceptions=True,
            )
            for outcome in outcomes:
                if isinstance(outcome, BaseException):
                    logger.warning(
                        "Concurrent dispatch launch failed", exc_info=outcome
                    )
        for dispatch in dispatches:
            if dispatch["id"] in self.in_flight:
                continue
            previous = dispatch["state"]
            if previous == "pending":
                continue
            legacy_failure = (
                previous == "failed" and dispatch["run_id"] and not dispatch["error"]
            )
            if previous not in (*UNSETTLED, "interrupted") and not legacy_failure:
                continue
            try:
                state, run_id = await self.adapter.status(dispatch)
            except Exception:
                logger.debug("Task dispatch status check failed", exc_info=True)
                continue
            if state == "unknown" and previous != "starting":
                continue
            if run_id == dispatch["run_id"] and (
                previous == state or legacy_failure and state != "interrupted"
            ):
                continue
            error = None
            if state == "failed":
                error = {
                    "code": "turn_failed",
                    "message": "本轮执行失败，请查看会话中的错误详情。",
                }
            await asyncio.to_thread(
                self.service.dispatch_update,
                dispatch["id"],
                state,
                expected=(previous,),
                expected_run_id=dispatch["run_id"],
                run_id=run_id,
                error=error,
            )
