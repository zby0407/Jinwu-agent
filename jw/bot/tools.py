"""金乌 bot tool operations for the Codex MCP bridge."""

from __future__ import annotations

import logging
import sqlite3
from pathlib import Path
from typing import Any

from jw.tasks.service import TaskError, TaskService, choice, fields, text

logger = logging.getLogger(__name__)

OPERATIONS = (
    "schedule",
    "tasks",
    "task",
    "conversations",
    "dispatch_models",
    "create",
    "dispatch",
    "comment",
    "close",
    "cancel",
    "lit_search",
    "swarms",
    "swarm_status",
    "swarm_survey",
    "swarm_propose",
    "swarm_launch",
    "swarm_synthesize",
    "swarm_cancel",
)


def _uuid(value: Any, name: str) -> str:
    import uuid

    try:
        if isinstance(value, str) and str(uuid.UUID(value)) == value:
            return value
    except ValueError:
        pass
    raise TaskError("validation_error", f"{name} 必须是小写 UUID")


def _integer(value: Any, name: str, low: int, high: int) -> int:
    if (
        isinstance(value, bool)
        or not isinstance(value, int)
        or not low <= value <= high
    ):
        raise TaskError("validation_error", f"{name} 必须在 {low} 到 {high} 之间")
    return value


def run_bot_tool(
    operation: str,
    arguments: dict[str, Any],
    *,
    thread_id: str | None,
    base: str | Path,
    wake: dict[str, Any] | None = None,
    turn: dict | None = None,
) -> dict[str, Any]:
    """Run one 金乌 bot tool call and return its payload or error envelope.

    ``thread_id`` is the caller's JW thread resolved from the MCP
    ``_meta.threadId``; research conversations only get scoped swarm actions.
    ``wake`` is the server-resolved batch attribution for the caller's turn
    and gates autonomous decision writes against later user changes.
    """

    try:
        if operation not in OPERATIONS:
            raise TaskError("validation_error", "未知 bot 工具操作")
        root = Path(base).expanduser().resolve()
        from jw.bot.research import COMMAND_OPERATIONS, authorize_swarm
        from jw.bot.service import bot_actor, bot_thread_id
        from jw.codex_runtime.network import public_searches

        service = TaskService(root)
        actor = bot_actor(root)
        if wake is not None and operation in {
            "swarm_survey",
            "swarm_propose",
            "swarm_launch",
            "swarm_cancel",
        }:
            raise TaskError(
                "user_confirmation_required",
                "任务动态不是执行授权，请等待用户明确要求。",
                409,
            )
        if thread_id != bot_thread_id(root) or operation in COMMAND_OPERATIONS:
            if not operation.startswith("swarm"):
                raise TaskError(
                    "workspace_mismatch", "只有金乌 bot 会话可用此工具", 403
                )
            actor = authorize_swarm(
                service, thread_id, turn, operation, arguments, wake
            )
            if operation == "swarm_survey" and not public_searches(
                turn, arguments.get("queries")
            ):
                arguments = {**arguments, "allow_network": False}
        if operation == "schedule":
            from jw.bot.schedule import handle_schedule

            fields(arguments, ())
            return handle_schedule(thread_id, turn, wake)
        if operation.startswith("swarm") and arguments.get("swarm_id"):
            from jw.bot.swarm import _load_swarm_row

            with service.store.transaction(write=False) as conn:
                if (
                    _load_swarm_row(conn, arguments["swarm_id"]).get("created_by")
                    != actor
                ):
                    raise TaskError("workspace_mismatch", "集群不属于当前研究会话", 403)
        if operation == "dispatch_models":
            from jw.tasks.dispatch import dispatch_models

            return dispatch_models()
        if operation == "tasks":
            filters = {
                key: arguments[key]
                for key in ("status", "priority", "assignee_thread_id", "q")
                if key in arguments
            }
            return service.list(
                filters,
                _integer(arguments.get("limit", 50), "limit", 1, 100),
                exclude_research=True,
            )
        if operation == "task":
            task_id = _uuid(arguments.get("task_id"), "task_id")
            detail = service.get(task_id)
            detail["comments"] = service.records(task_id, "comments", limit=20)
            return detail
        if operation == "conversations":
            from jw.tasks.dispatch import Dispatcher, RuntimeAdapter
            from jw.codex_runtime.service import runtime_thread_rows

            dispatcher = Dispatcher(
                service, RuntimeAdapter(root, thread_rows=runtime_thread_rows)
            )
            import asyncio

            query = text(arguments.get("q", "") or "", "q", maximum=240)
            return asyncio.run(
                dispatcher.conversations(
                    query,
                    _integer(arguments.get("limit", 50), "limit", 1, 100),
                    None,
                )
            )
        if operation == "lit_search":
            from jw.bot.swarm import search_literature_for_bot

            queries = arguments.get("queries")
            if not queries:
                single = str(arguments.get("query") or "").strip()
                queries = [single] if single else []
            return search_literature_for_bot(
                queries,
                source=str(arguments.get("source") or "all"),
                limit_per_query=_integer(arguments.get("limit", 6), "limit", 1, 15),
                from_year=int(arguments.get("from_year") or 0),
                to_year=int(arguments.get("to_year") or 0),
                sort=str(arguments.get("sort") or "recent"),
                include_kb=bool(arguments.get("include_kb", True)),
                allow_network=(
                    arguments.get("allow_network", True) is True
                    and not wake
                    and public_searches(turn or {}, queries)
                ),
                kb_query_text=str(arguments.get("query") or ""),
            )
        if operation == "swarms":
            from jw.bot.swarm import list_swarms

            return list_swarms(
                service,
                owner=actor,
                status=str(arguments.get("status") or ""),
                limit=_integer(arguments.get("limit", 20), "limit", 1, 100),
            )
        if operation == "swarm_status":
            from jw.bot.swarm import swarm_status

            return swarm_status(service, _uuid(arguments.get("swarm_id"), "swarm_id"))
        if operation == "swarm_survey":
            from jw.bot.swarm import survey_swarm

            return survey_swarm(service, arguments, actor=actor, wake=wake)
        if operation == "swarm_propose":
            from jw.bot.swarm import propose_swarm

            return propose_swarm(service, arguments, actor=actor, wake=wake)
        if operation == "swarm_launch":
            from jw.bot.swarm import launch_swarm

            launched = launch_swarm(
                service, arguments, actor=actor, wake=wake, bot_turn=turn
            )
            if actor["kind"] != "bot":
                return launched
            # Keep every actual assignment in the model's tool result. The full
            # survey and proposals can otherwise exhaust its output budget before
            # the first task code. Full records remain available via swarm_status.
            return {
                "branches": [
                    {
                        key: branch[key]
                        for key in (
                            "task_code",
                            "task_id",
                            "title",
                            "branch_key",
                            "thread_id",
                            "dispatch_id",
                            "angle",
                            "success_criteria",
                        )
                    }
                    for branch in launched["branches"]
                ],
                "swarm": {
                    key: launched["swarm"].get(key)
                    for key in (
                        "id",
                        "code",
                        "title",
                        "status",
                        "parent_task_id",
                        "parent_task_code",
                    )
                },
                "workspace_revision": launched["workspace_revision"],
            }
        if operation == "swarm_synthesize":
            from jw.bot.swarm import synthesize_swarm

            return synthesize_swarm(service, arguments, actor=actor, wake=wake)
        if operation == "swarm_cancel":
            from jw.bot.swarm import cancel_swarm

            return cancel_swarm(service, arguments, actor=actor, wake=wake)
        mutation_id = _uuid(arguments.get("mutation_id"), "mutation_id")
        if wake is not None and operation in {"create", "dispatch"}:
            raise TaskError(
                "user_confirmation_required",
                "任务动态不是执行授权，请等待用户明确要求创建或派发。",
                409,
            )
        if operation == "create":
            body = {"title": arguments.get("title")}
            if arguments.get("description") is not None:
                body["description"] = arguments["description"]
            if arguments.get("priority") is not None:
                body["priority"] = choice(
                    arguments["priority"],
                    ("urgent", "high", "normal", "low"),
                    "priority",
                )
            fields(body, ("title", "description", "priority"), ("title",))
            return service.create(body, mutation_id, actor=actor)
        task_id = _uuid(arguments.get("task_id"), "task_id")
        if operation == "dispatch":
            body = {
                "expected_revision": arguments.get("expected_revision"),
                "target": arguments.get("target"),
            }
            for field in ("instructions", "model", "model_provider"):
                if arguments.get(field) is not None:
                    body[field] = arguments[field]
            from jw.tasks.dispatch import Dispatcher, RuntimeAdapter
            from jw.codex_runtime.service import runtime_thread_rows

            dispatcher = Dispatcher(
                service, RuntimeAdapter(root, thread_rows=runtime_thread_rows)
            )
            import asyncio

            return asyncio.run(
                dispatcher.dispatch(
                    task_id, body, mutation_id, actor=actor, wake=wake, bot_turn=turn
                )
            )
        if operation == "comment":
            body: dict[str, Any] = {"body": arguments.get("body") or ""}
            if arguments.get("artifacts") is not None:
                body["artifacts"] = arguments["artifacts"]
            return service.mutate(task_id, "comments", body, mutation_id, actor=actor)
        body = {
            "expected_revision": arguments.get("expected_revision"),
            "conclusion": arguments.get("conclusion") or "",
        }
        if arguments.get("artifacts") is not None:
            body["artifacts"] = arguments["artifacts"]
        if operation == "close":
            fields(body, ("expected_revision", "conclusion", "artifacts"))
            closed = service.mutate(
                task_id,
                "complete",
                body,
                mutation_id,
                actor=actor,
                wake=wake,
            )
            try:
                from jw.bot.service import (
                    record_delegation_memory,
                    resolve_task_project_workspace,
                )

                task_doc = closed.get("task") if isinstance(closed, dict) else None
                if isinstance(task_doc, dict) and task_doc.get("status") == "done":
                    project_ws = resolve_task_project_workspace(service, task_doc)
                    conclusion_text = str(
                        (task_doc.get("result") or {}).get("conclusion")
                        or body.get("conclusion")
                        or ""
                    ).strip()
                    artifacts = (task_doc.get("result") or {}).get("artifacts") or []
                    if project_ws is None:
                        for art in artifacts:
                            if isinstance(art, dict) and art.get("thread_id"):
                                from jw.workspaces import read_binding

                                binding = read_binding(
                                    str(art["thread_id"]), service.base
                                )
                                if binding and binding.workspace:
                                    project_ws = Path(binding.workspace).resolve()
                                    break
                    art_paths = ", ".join(
                        str(a.get("path") or a.get("filename") or "")
                        for a in artifacts[:5]
                        if isinstance(a, dict)
                    )
                    if conclusion_text or art_paths:
                        record_delegation_memory(
                            root,
                            summary=f"委托任务 {task_doc.get('code') or task_id[:8]} 完成：{task_doc.get('title', '')}"[
                                :200
                            ],
                            observation=(
                                f"任务 {task_doc.get('code') or task_id}（{task_doc.get('title', '')}）已验收关闭。"
                                + (
                                    f"\n结论：{conclusion_text}"
                                    if conclusion_text
                                    else ""
                                )
                                + (f"\n产物：{art_paths}" if art_paths else "")
                            ),
                            why_it_matters="记录委托任务交付结果与关键产物，供金乌 bot 后续派发和项目内其他会话复用。",
                            evidence=f"task:{task_doc.get('code') or task_id}"
                            + (f" artifacts:[{art_paths}]" if art_paths else ""),
                            project_workspace=project_ws,
                        )
            except Exception:
                logger.debug("Delegation close memory harvest skipped", exc_info=True)
            return closed
        body = {
            "expected_revision": arguments.get("expected_revision"),
            "reason": arguments.get("reason") or "",
        }
        fields(body, ("expected_revision", "reason"))
        return service.mutate(
            task_id, "cancel", body, mutation_id, actor=actor, wake=wake
        )
    except TaskError as exc:
        return exc.response()
    except (sqlite3.Error, OSError):
        logger.exception("Task store unavailable for bot tool")
        return TaskError("task_store_unavailable", "任务存储暂时不可用", 503).response()
    except Exception:
        logger.exception("金乌 bot tool failed")
        return TaskError("internal_error", "任务服务暂时发生错误", 500).response()
