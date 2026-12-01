"""Translate legacy JW stream events into stable thread/turn/item events."""

from __future__ import annotations

import re
from collections.abc import Mapping
from typing import Any

from jw.runtime_api.types import RuntimeEvent, RuntimeItem, RuntimeThread, RuntimeTurn


def _safe_id(value: object, fallback: str) -> str:
    text = str(value or "").strip()
    text = re.sub(r"[^A-Za-z0-9_.:-]+", "-", text).strip("-")
    return text or fallback


class RuntimeEventTranslator:
    """Stateful translator for one turn.

    Input events remain available in ``data.legacy`` where useful, but consumers
    no longer need to know LangGraph, DeepAgents, Pi, or middleware event shapes.
    """

    def __init__(self, *, thread_id: str, turn_id: str) -> None:
        self.thread_id = thread_id
        self.turn_id = turn_id
        self._sequence = 0
        self._started_items: set[str] = set()
        self._open_text_items: set[str] = set()
        self._closed = False
        self._anonymous = 0

    def start(self) -> list[RuntimeEvent]:
        return [
            self._event(
                "thread.started",
                data={
                    "status": "active",
                    "thread": RuntimeThread(self.thread_id).as_dict(),
                },
            ),
            self._event(
                "turn.started",
                data={
                    "status": "in_progress",
                    "turn": RuntimeTurn(
                        self.turn_id, self.thread_id, "in_progress"
                    ).as_dict(),
                },
            ),
        ]

    def process(self, event: Mapping[str, Any]) -> list[RuntimeEvent]:
        if self._closed:
            return []
        event_type = str(event.get("type") or "unknown")
        if event_type == "text":
            item = "agent-message"
            events = self._ensure_started(item, "agent_message")
            self._open_text_items.add(item)
            events.append(self._delta(item, str(event.get("content") or "")))
            return events
        if event_type == "thinking":
            item = "reasoning"
            events = self._ensure_started(item, "reasoning")
            self._open_text_items.add(item)
            events.append(self._delta(item, str(event.get("content") or "")))
            return events
        if event_type == "tool_call":
            item = self._tool_item_id(str(event.get("id") or ""))
            return [
                self._item_started(
                    item,
                    "tool_call",
                    name=event.get("name"),
                    input=event.get("args") or {},
                )
            ]
        if event_type == "tool_result":
            item = self._tool_item_id(str(event.get("id") or ""))
            events = []
            if item not in self._started_items:
                events.append(
                    self._item_started(item, "tool_call", name=event.get("name"))
                )
            events.append(
                self._item_completed(
                    item,
                    status="succeeded" if event.get("success", True) else "failed",
                    output=event.get("content") or "",
                    name=event.get("name"),
                )
            )
            return events
        if event_type == "subagent_start":
            item = self._subagent_item_id(
                str(event.get("instance_id") or event.get("name") or "")
            )
            return [
                self._item_started(
                    item,
                    "subagent",
                    name=event.get("name"),
                    input={"description": event.get("description") or ""},
                )
            ]
        if event_type == "subagent_end":
            item = self._subagent_item_id(
                str(event.get("instance_id") or event.get("name") or "")
            )
            events = []
            if item not in self._started_items:
                events.append(
                    self._item_started(item, "subagent", name=event.get("name"))
                )
            events.append(
                self._item_completed(item, status="succeeded", name=event.get("name"))
            )
            return events
        if event_type == "subagent_text":
            base = self._subagent_item_id(
                str(event.get("instance_id") or event.get("subagent") or "")
            )
            item = base + ":message"
            events = self._ensure_started(
                item, "subagent_message", subagent=event.get("subagent")
            )
            self._open_text_items.add(item)
            events.append(self._delta(item, str(event.get("content") or "")))
            return events
        if event_type in {"subagent_tool_call", "subagent_tool_result"}:
            return self._nested_tool(event)
        if event_type in {"interrupt", "ask_user"}:
            kind = "approval" if event_type == "interrupt" else "input_request"
            return [
                self._item_started(
                    self._named_item(kind),
                    kind,
                    status="waiting",
                    payload=dict(event),
                )
            ]
        if event_type == "error":
            self._closed = True
            return [
                self._event(
                    "turn.failed",
                    data={
                        "status": "failed",
                        "error": str(event.get("message") or "unknown error"),
                    },
                )
            ]
        if event_type == "done":
            return []
        item = self._named_item("diagnostic")
        return [
            self._item_started(item, "diagnostic"),
            self._item_completed(
                item,
                status="succeeded",
                output=dict(event),
            ),
        ]

    def finish(self, *, response: str = "") -> list[RuntimeEvent]:
        if self._closed:
            return []
        self._closed = True
        events: list[RuntimeEvent] = []
        for item in sorted(self._open_text_items):
            events.append(self._item_completed(item, status="succeeded"))
        events.append(
            self._event(
                "turn.completed",
                data={"status": "completed", "response": response},
            )
        )
        return events

    def fail(self, error: BaseException) -> list[RuntimeEvent]:
        if self._closed:
            return []
        self._closed = True
        return [
            self._event(
                "turn.failed",
                data={
                    "status": "failed",
                    "error": str(error),
                    "error_type": type(error).__name__,
                },
            )
        ]

    def _event(
        self,
        event_type: str,
        *,
        item_id: str | None = None,
        data: dict[str, Any] | None = None,
    ) -> RuntimeEvent:
        self._sequence += 1
        return RuntimeEvent(
            event_id=f"evt-{self._sequence:06d}",
            type=event_type,
            thread_id=self.thread_id,
            turn_id=self.turn_id,
            item_id=item_id,
            data=data or {},
        )

    def _item_started(
        self, item_id: str, kind: str, *, status: str = "in_progress", **data: Any
    ) -> RuntimeEvent:
        self._started_items.add(item_id)
        return self._event(
            "item.started",
            item_id=item_id,
            data={
                "kind": kind,
                "status": status,
                "item": RuntimeItem(item_id, self.turn_id, kind, status).as_dict(),
                **data,
            },
        )

    def _item_completed(
        self, item_id: str, *, status: str, **data: Any
    ) -> RuntimeEvent:
        return self._event(
            "item.completed",
            item_id=item_id,
            data={"status": status, **data},
        )

    def _delta(self, item_id: str, content: str) -> RuntimeEvent:
        return self._event("item.delta", item_id=item_id, data={"delta": content})

    def _ensure_started(
        self, item_id: str, kind: str, **data: Any
    ) -> list[RuntimeEvent]:
        if item_id in self._started_items:
            return []
        return [self._item_started(item_id, kind, **data)]

    def _tool_item_id(self, raw: str) -> str:
        if not raw:
            self._anonymous += 1
            raw = f"anonymous-{self._anonymous}"
        return "tool:" + _safe_id(raw, f"anonymous-{self._anonymous}")

    def _subagent_item_id(self, raw: str) -> str:
        if not raw:
            self._anonymous += 1
            raw = f"anonymous-{self._anonymous}"
        return "subagent:" + _safe_id(raw, f"anonymous-{self._anonymous}")

    def _named_item(self, kind: str) -> str:
        self._anonymous += 1
        return f"{kind}:{self._anonymous}"

    def _nested_tool(self, event: Mapping[str, Any]) -> list[RuntimeEvent]:
        event_type = str(event.get("type"))
        raw = f"{event.get('instance_id') or event.get('subagent') or 'subagent'}:{event.get('id') or self._anonymous}"
        item = self._tool_item_id(raw)
        if event_type == "subagent_tool_call":
            return [
                self._item_started(
                    item,
                    "tool_call",
                    name=event.get("name"),
                    subagent=event.get("subagent"),
                    input=event.get("args") or {},
                )
            ]
        events = []
        if item not in self._started_items:
            events.append(
                self._item_started(
                    item,
                    "tool_call",
                    name=event.get("name"),
                    subagent=event.get("subagent"),
                )
            )
        events.append(
            self._item_completed(
                item,
                status="succeeded" if event.get("success", True) else "failed",
                output=event.get("content") or "",
                name=event.get("name"),
                subagent=event.get("subagent"),
            )
        )
        return events
