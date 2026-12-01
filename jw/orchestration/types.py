"""Typed control-plane objects for deterministic research orchestration."""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any

ACTION_KINDS = frozenset(
    {"producer", "review", "prepare_release", "released", "terminal"}
)


@dataclass(frozen=True, slots=True)
class ResearchAction:
    """The single deterministic action permitted by the research state machine."""

    kind: str
    stage: str | None = None
    producer: str | None = None
    review_mode: str | None = None
    phase: str | None = None
    payload: Mapping[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.kind not in ACTION_KINDS:
            raise ValueError(f"unsupported research action kind: {self.kind}")
        object.__setattr__(self, "payload", MappingProxyType(dict(self.payload)))

    @classmethod
    def from_payload(cls, payload: Mapping[str, Any]) -> ResearchAction:
        known = {"kind", "stage", "producer", "review_mode", "phase"}
        return cls(
            kind=str(payload["kind"]),
            stage=payload.get("stage"),
            producer=payload.get("producer"),
            review_mode=payload.get("review_mode"),
            phase=payload.get("phase"),
            payload={key: value for key, value in payload.items() if key not in known},
        )

    def as_payload(self) -> dict[str, Any]:
        payload = dict(self.payload)
        payload["kind"] = self.kind
        for key in ("stage", "producer", "review_mode", "phase"):
            value = getattr(self, key)
            if value is not None:
                payload[key] = value
        return payload


@dataclass(frozen=True, slots=True)
class ResearchWorkflowPlan:
    """Static description of the workflow plus its current deterministic action."""

    mode: str
    stages: tuple[str, ...]
    dependencies: Mapping[str, tuple[str, ...]]
    action: ResearchAction
