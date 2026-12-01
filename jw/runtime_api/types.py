"""Stable runtime objects exposed to CLI, WebUI, Desktop, and future clients."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

RUNTIME_SCHEMA_VERSION = "jw.runtime.v1"


@dataclass(frozen=True, slots=True)
class RuntimeThread:
    thread_id: str
    status: str = "active"
    metadata: dict[str, Any] = field(default_factory=dict)

    def as_dict(self) -> dict[str, Any]:
        return {
            "thread_id": self.thread_id,
            "status": self.status,
            "metadata": self.metadata,
        }


@dataclass(frozen=True, slots=True)
class RuntimeTurn:
    turn_id: str
    thread_id: str
    status: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "turn_id": self.turn_id,
            "thread_id": self.thread_id,
            "status": self.status,
        }


@dataclass(frozen=True, slots=True)
class RuntimeItem:
    item_id: str
    turn_id: str
    kind: str
    status: str

    def as_dict(self) -> dict[str, Any]:
        return {
            "item_id": self.item_id,
            "turn_id": self.turn_id,
            "kind": self.kind,
            "status": self.status,
        }


@dataclass(frozen=True, slots=True)
class RuntimeEvent:
    event_id: str
    type: str
    thread_id: str
    turn_id: str
    item_id: str | None = None
    data: dict[str, Any] = field(default_factory=dict)
    schema_version: str = RUNTIME_SCHEMA_VERSION

    def as_dict(self) -> dict[str, Any]:
        return {
            "schema_version": self.schema_version,
            "event_id": self.event_id,
            "type": self.type,
            "thread_id": self.thread_id,
            "turn_id": self.turn_id,
            "item_id": self.item_id,
            "data": self.data,
        }
