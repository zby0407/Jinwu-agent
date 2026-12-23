"""Task operations exposed to the LangGraph agent and Codex MCP bridge."""

import json
import logging
import sqlite3
import uuid
from pathlib import Path
from typing import Any

from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool

from jw.tasks.service import TaskError, TaskService

logger = logging.getLogger(__name__)

_OPERATIONS = {"get": None, "comment": "comments", "complete": "complete"}


def _uuid(value: Any, name: str) -> str:
    try:
        if isinstance(value, str) and str(uuid.UUID(value)) == value:
            return value
    except ValueError:
        pass
    raise TaskError("validation_error", f"{name} 必须是小写 UUID")


def _base(workspace: Path, base: str | None) -> Path:
    if base:
        return Path(base).expanduser().resolve()
    for candidate in (workspace, *workspace.parents):
        if (
            candidate.parent.name == "runs"
            and candidate.parent.parent.parent.name == "projects"
        ):
            return candidate.parent.parent.parent.parent
    return workspace


def run_task_tool(
    operation: str,
    arguments: dict[str, Any],
    *,
    runtime: str,
    thread_id: str | None = None,
    base: str | None = None,
) -> dict[str, Any]:
    """Run one Agent task tool call and return its payload or error envelope."""

    try:
        task_id = _uuid(arguments.get("task_id"), "task_id")
        dispatch_id = _uuid(arguments.get("dispatch_id"), "dispatch_id")
        raw_workspace = arguments.get("workspace")
        if not isinstance(raw_workspace, str) or not Path(raw_workspace).is_absolute():
            raise TaskError("validation_error", "workspace 必须是绝对路径")
        workspace = Path(raw_workspace).expanduser().resolve()
        root = _base(workspace, base)
        if not (root / ".jw-tasks" / "tasks.sqlite3").is_file():
            raise TaskError("stale_dispatch", "本次派发已失效", 409)
        service = TaskService(root)
        context = {
            "dispatch_id": dispatch_id,
            "workspace": str(workspace),
            "thread_id": thread_id,
            "runtime": runtime,
        }
        if operation == "get":
            return service.agent_get(task_id, context)
        mutation_id = _uuid(arguments.get("mutation_id"), "mutation_id")
        name = "body" if operation == "comment" else "conclusion"
        payload = {name: arguments.get(name) or ""}
        if operation == "comment" and arguments.get("blocked"):
            payload["blocked"] = arguments["blocked"]
        if arguments.get("artifacts") is not None:
            payload["artifacts"] = arguments["artifacts"]
        return service.mutate(
            task_id, _OPERATIONS[operation], payload, mutation_id, context=context
        )
    except TaskError as exc:
        return exc.response()
    except (sqlite3.Error, OSError):
        logger.exception("Task store unavailable for agent tool")
        return TaskError("task_store_unavailable", "任务存储暂时不可用", 503).response()
    except Exception:
        logger.exception("Agent task tool failed")
        return TaskError("internal_error", "任务服务暂时发生错误", 500).response()


def active_task_context(base: str | Path | None, thread_id: str | None) -> str:
    """Describe tasks currently dispatched to one conversation for prompt context."""

    if not base or not thread_id:
        return ""
    root = Path(base).expanduser().resolve()
    if not (root / ".jw-tasks" / "tasks.sqlite3").is_file():
        return ""
    try:
        rows = TaskService(root).active_tasks(thread_id)
    except Exception:
        logger.debug("Task context unavailable", exc_info=True)
        return ""
    if not rows:
        return ""
    lines = [
        "",
        "Tasks dispatched to this conversation (call jw_task_get for the latest "
        "description; finish with jw_task_complete):",
    ]
    for row in rows:
        lines.append(
            "- "
            + json.dumps(
                {
                    "code": row["code"],
                    "title": row["title"],
                    "task_id": row["task_id"],
                    "dispatch_id": row["dispatch_id"],
                    "workspace": row["workspace"],
                    "status": row["status"],
                    "dispatch_state": row["dispatch_state"],
                },
                ensure_ascii=False,
            )
        )
    return "\n".join(lines)


def workspace_base(workspace: str | Path) -> Path:
    return _base(Path(workspace).expanduser().resolve(), None)


def _dump(payload: dict[str, Any]) -> str:
    return json.dumps(payload, ensure_ascii=False)


async def _langgraph_call(
    operation: str, arguments: dict[str, Any], config: RunnableConfig
) -> str:
    import asyncio

    from jw.workspaces import scope_thread_id

    thread_id = scope_thread_id(config)
    if not thread_id:
        return _dump(
            TaskError("workspace_mismatch", "无法确认当前会话", 403).response()
        )
    configurable = config.get("configurable") or {}
    base = configurable.get("base_workspace_dir")
    return _dump(
        await asyncio.to_thread(
            run_task_tool,
            operation,
            arguments,
            runtime="langgraph",
            thread_id=thread_id,
            base=base if isinstance(base, str) and base.strip() else None,
        )
    )


@tool
async def jw_task_get(
    task_id: str, dispatch_id: str, workspace: str, config: RunnableConfig
) -> str:
    """Read the latest state of the task dispatched to this conversation.

    Args:
        task_id: Task UUID from the dispatch message.
        dispatch_id: Dispatch UUID from the dispatch message.
        workspace: Absolute workspace path from the dispatch message.
    """
    return await _langgraph_call(
        "get",
        {"task_id": task_id, "dispatch_id": dispatch_id, "workspace": workspace},
        config,
    )


@tool
async def jw_task_comment(
    task_id: str,
    dispatch_id: str,
    workspace: str,
    mutation_id: str,
    config: RunnableConfig,
    body: str = "",
    artifacts: list[dict[str, str]] | None = None,
) -> str:
    """Post progress, a blocker, or files to the task dispatched to this conversation.

    Args:
        task_id: Task UUID from the dispatch message.
        dispatch_id: Dispatch UUID from the dispatch message.
        workspace: Absolute workspace path from the dispatch message.
        mutation_id: New UUID per write; reuse it only to retry the same write.
        body: Comment text.
        artifacts: Files as {"path": workspace-relative path, "label": optional name}.
    """
    return await _langgraph_call(
        "comment",
        {
            "task_id": task_id,
            "dispatch_id": dispatch_id,
            "workspace": workspace,
            "mutation_id": mutation_id,
            "body": body,
            "artifacts": artifacts,
        },
        config,
    )


@tool
async def jw_task_complete(
    task_id: str,
    dispatch_id: str,
    workspace: str,
    mutation_id: str,
    config: RunnableConfig,
    conclusion: str = "",
    artifacts: list[dict[str, str]] | None = None,
) -> str:
    """Mark the dispatched task Done with a conclusion, files, or both.

    Args:
        task_id: Task UUID from the dispatch message.
        dispatch_id: Dispatch UUID from the dispatch message.
        workspace: Absolute workspace path from the dispatch message.
        mutation_id: New UUID per write; reuse it only to retry the same write.
        conclusion: Final conclusion; required unless files are provided.
        artifacts: Files as {"path": workspace-relative path, "label": optional name}.
    """
    return await _langgraph_call(
        "complete",
        {
            "task_id": task_id,
            "dispatch_id": dispatch_id,
            "workspace": workspace,
            "mutation_id": mutation_id,
            "conclusion": conclusion,
            "artifacts": artifacts,
        },
        config,
    )


TASK_AGENT_TOOLS = [jw_task_get, jw_task_comment, jw_task_complete]
