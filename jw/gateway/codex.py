"""Codex app-server gateway for CLI and channel stream consumers."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from ..codex_runtime.service import CodexRuntimeService, codex_runtime_service
from .types import (
    GraphEvent,
    GraphStateValues,
    GraphTarget,
    RunRequest,
    ThreadResolution,
)


def _event_seq(event: dict[str, Any]) -> int:
    value = event.get("seq")
    return value if isinstance(value, int) else 0


def _tool_details(item: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    item_type = item.get("type")
    if item_type == "commandExecution":
        return "execute", {"command": item.get("command", "")}
    if item_type == "mcpToolCall":
        return (
            f"{item.get('server') or 'mcp'}.{item.get('tool') or 'tool'}",
            item.get("arguments") or item.get("input") or {},
        )
    if item_type == "collabAgentToolCall":
        return "spawn_agent", {
            "prompt": item.get("prompt", ""),
            "description": item.get("description", ""),
        }
    return str(item.get("name") or item_type or "tool"), item.get("arguments") or {}


def _display_questions(questions: list[Any]) -> list[Any]:
    displayed: list[Any] = []
    for question in questions:
        if not isinstance(question, dict):
            continue
        item = dict(question)
        options = item.get("options")
        if isinstance(options, list):
            item["options"] = [
                option.get("label", "") if isinstance(option, dict) else str(option)
                for option in options
            ]
        displayed.append(item)
    return displayed


@dataclass(frozen=True)
class GatewayMessage:
    type: str
    id: str
    content: Any


@dataclass
class CodexGateway:
    """Adapts native Codex threads to the normalized CLI stream contract."""

    service: CodexRuntimeService = field(default_factory=codex_runtime_service)
    _pending: dict[str, tuple[str, int, dict[str, Any]]] = field(default_factory=dict)
    _metadata: dict[str, dict[str, Any]] = field(default_factory=dict)

    async def create_thread(
        self,
        target: GraphTarget | None = None,
        *,
        metadata: dict[str, Any] | None = None,
    ) -> str:
        thread_id = str(uuid.uuid4())
        values = dict(metadata or {})
        if target and target.workspace_dir:
            values["workspace_dir"] = target.workspace_dir
        self._metadata[thread_id] = values
        return thread_id

    async def list_threads(
        self,
        *,
        limit: int = 20,
        include_message_count: bool = False,
        include_preview: bool = False,
        target: GraphTarget | None = None,
    ) -> list[dict[str, Any]]:
        rows = self.service.list_threads(limit=limit or 1_000_000)
        for row in rows:
            row["thread_id"] = row["id"]
            row["updated_at"] = datetime.fromtimestamp(
                float(row.get("updatedAt") or 0), UTC
            ).isoformat()
            record = self.service._threads.get(row["id"], {})
            row["model"] = record.get("model") or ""
            if include_message_count:
                row["message_count"] = len(self.service.snapshot(row["id"])["messages"])
            if include_preview:
                messages = self.service.snapshot(row["id"])["messages"]
                row["preview"] = (
                    str(messages[-1].get("content") or "") if messages else ""
                )
        return rows

    async def resolve_thread(
        self, thread_id_or_prefix: str, target: GraphTarget | None = None
    ) -> ThreadResolution:
        if await self.thread_exists(thread_id_or_prefix):
            return ThreadResolution(thread_id_or_prefix)
        matches = [
            thread_id
            for thread_id in self.service._threads.keys() | self._metadata.keys()
            if thread_id.startswith(thread_id_or_prefix)
        ]
        if len(matches) == 1:
            return ThreadResolution(matches[0])
        return ThreadResolution(None, tuple(matches))

    async def get_thread_metadata(
        self, thread_id: str, target: GraphTarget | None = None
    ) -> dict[str, Any] | None:
        record = self.service._threads.get(thread_id)
        if record is None and thread_id not in self._metadata:
            return None
        values = dict(self._metadata.get(thread_id, {}))
        if record:
            values.update(
                {
                    "workspace_dir": record.get("cwd"),
                    "model": record.get("model"),
                    "provider": record.get("provider"),
                }
            )
        return values

    async def get_thread_messages(
        self, thread_id: str, target: GraphTarget | None = None
    ) -> list[Any]:
        return [
            GatewayMessage(
                type=str(message.get("type") or ""),
                id=str(message.get("id") or ""),
                content=message.get("content") or "",
            )
            for message in self.service.snapshot(thread_id)["messages"]
        ]

    async def thread_exists(
        self, thread_id: str, target: GraphTarget | None = None
    ) -> bool:
        return thread_id in self.service._threads or thread_id in self._metadata

    async def delete_thread(
        self, thread_id: str, target: GraphTarget | None = None
    ) -> bool:
        exists = await self.thread_exists(thread_id)
        if exists:
            await self.service.delete_thread(thread_id)
            self._metadata.pop(thread_id, None)
        return exists

    async def clone_thread(
        self,
        source_thread_id: str,
        *,
        metadata: dict[str, Any] | None = None,
        target: GraphTarget | None = None,
    ) -> str:
        raise NotImplementedError("Codex thread cloning is not available in the CLI.")

    def stream_events(self, request: RunRequest) -> AsyncIterator[GraphEvent]:
        return self._stream_events(request)

    async def _stream_events(self, request: RunRequest) -> AsyncIterator[GraphEvent]:
        thread_id = request.thread_id
        metadata = dict(request.metadata or {})
        target = request.target
        handle = target.local_graph if target else None
        config = getattr(handle, "config", None)
        if config is not None:
            metadata.setdefault("model", config.model)
            metadata.setdefault("provider", config.provider)
            metadata.setdefault(
                "approval_mode", "auto" if config.dangerous_mode else "manual"
            )
        cwd = str(
            (target.workspace_dir if target else None)
            or metadata.get("workspace_dir")
            or self._metadata.get(thread_id, {}).get("workspace_dir")
            or "."
        )
        model = metadata.get("model")
        provider = metadata.get("provider")
        if not model or not provider:
            from ..config import get_effective_config

            config = get_effective_config()
            model = model or config.model
            provider = provider or config.provider
        approval_mode = str(metadata.get("approval_mode") or "manual")
        pending = self._pending.get(thread_id)
        if pending is not None:
            approval_id, after, approval_event = pending
            resume = (
                request.message.get("resume")
                if isinstance(request.message, dict)
                else getattr(request.message, "resume", None)
            )
            resume_data = resume if isinstance(resume, dict) else {}
            answers = resume_data.get("answers")
            decisions = resume_data.get("decisions") or []
            decision = (
                "accept"
                if decisions and decisions[0].get("type") == "approve"
                else "decline"
            )
            if resume_data.get("status") == "cancelled":
                decision = "decline"
            approval_params = approval_event.get("approval", {}).get("params", {})
            questions = approval_params.get("questions", [])
            if isinstance(answers, list):
                answers = {
                    str(question.get("id") or index): {
                        "answers": [answer] if answer else []
                    }
                    for index, (question, answer) in enumerate(zip(questions, answers))
                    if isinstance(question, dict)
                }
            await self.service.decide_approval(
                approval_id,
                decision,
                answers=answers if isinstance(answers, dict) else {},
            )
            self._pending.pop(thread_id, None)
            turn_id = approval_event.get("turnId")
        else:
            if not isinstance(request.message, str):
                raise RuntimeError("Codex stream resume has no pending approval.")
            await self.service.ensure_thread(
                thread_id, cwd, model, provider, approval_mode
            )
            after = max(
                (
                    _event_seq(event)
                    for event in self.service.snapshot(thread_id)["events"]
                ),
                default=0,
            )
            message = request.message
            if request.media:
                message += "\n\n" + "\n".join(f"@{path}" for path in request.media)
            started = await self.service.start_turn(
                thread_id,
                message,
                cwd,
                model,
                provider,
                approval_mode,
            )
            turn_id = started["turnId"]

        output = ""
        try:
            async for event in self.service.events(thread_id, after):
                event_turn = event.get("turnId")
                if event_turn and turn_id and event_turn != turn_id:
                    continue
                event_type = event.get("type")
                if event_type == "message.delta":
                    delta = str(event.get("delta") or "")
                    output += delta
                    yield {"type": "text", "content": delta}
                elif event_type == "item.reasoningDelta":
                    yield {"type": "thinking", "content": str(event.get("delta") or "")}
                elif event_type == "thread.tokenUsage":
                    usage = event.get("tokenUsage") or {}
                    yield {
                        "type": "usage_stats",
                        "input_tokens": int(usage.get("inputTokens") or 0),
                        "output_tokens": int(usage.get("outputTokens") or 0),
                    }
                elif event_type in {"item.started", "item.completed"}:
                    item = event.get("item")
                    if not isinstance(item, dict):
                        continue
                    item_type = item.get("type")
                    if item_type == "agentMessage":
                        continue
                    if item_type in {"reasoning", "plan", "fileChange"}:
                        continue
                    name, args = _tool_details(item)
                    item_id = str(item.get("id") or "")
                    if event_type == "item.started":
                        yield {
                            "type": "tool_call",
                            "id": item_id,
                            "name": name,
                            "args": args,
                        }
                    else:
                        status = str(item.get("status") or "completed")
                        content = (
                            item.get("aggregatedOutput")
                            or item.get("output")
                            or item.get("error")
                            or ""
                        )
                        yield {
                            "type": "tool_result",
                            "id": item_id,
                            "name": name,
                            "content": str(content),
                            "success": status not in {"failed", "error"},
                        }
                elif event_type == "approval.requested":
                    approval = event.get("approval") or {}
                    approval_id = str(approval.get("approvalId") or "")
                    params = approval.get("params") or {}
                    if approval.get("method") == "item/tool/requestUserInput":
                        questions = _display_questions(params.get("questions") or [])
                        self._pending[thread_id] = (
                            approval_id,
                            _event_seq(event),
                            event,
                        )
                        yield {"type": "ask_user", "questions": questions}
                    else:
                        command = params.get("command") or params.get("cmd") or ""
                        actions = [
                            {
                                "name": "execute",
                                "args": {"command": command},
                            }
                        ]
                        self._pending[thread_id] = (
                            approval_id,
                            _event_seq(event),
                            event,
                        )
                        yield {"type": "interrupt", "action_requests": actions}
                    return
                elif event_type == "turn.completed":
                    status = str(event.get("status") or "")
                    if status in {"failed", "error"}:
                        yield {
                            "type": "error",
                            "message": str(event.get("error") or "Codex turn failed"),
                        }
                    else:
                        yield {"type": "done", "content": output, "response": output}
                    return
                elif event_type == "runtime.error":
                    payload = event.get("payload") or {}
                    yield {
                        "type": "error",
                        "message": str(payload.get("message") or payload),
                    }
        except asyncio.CancelledError:
            try:
                await self.service.interrupt_turn(thread_id, turn_id)
            except Exception:
                pass
            raise

    async def get_state_values(
        self, target: GraphTarget, thread_id: str
    ) -> GraphStateValues:
        snapshot = self.service.snapshot(thread_id)
        return {"messages": snapshot["messages"], "items": snapshot["items"]}

    async def update_state_values(
        self, target: GraphTarget, thread_id: str, values: GraphStateValues
    ) -> None:
        raise NotImplementedError("Codex snapshots are updated by Codex turns.")
