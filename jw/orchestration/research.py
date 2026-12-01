"""Canonical control plane for deterministic research workflows.

``ResearchReviewStore`` owns persistence and transition rules. This orchestrator
is the narrow API that execution adapters (currently middleware, later explicit
graph nodes) use to ask what may run next. It deliberately does not call models
or tools; execution remains outside the control plane.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from jw.orchestration.review_store import (
    REVIEW_SEQUENCE,
    STAGE_DEPENDENCIES,
    ResearchReviewStore,
    store_from_config,
)
from jw.orchestration.types import ResearchAction, ResearchWorkflowPlan


class ResearchOrchestrator:
    """Expose typed research actions while delegating persistence to the store."""

    def __init__(self, store: ResearchReviewStore) -> None:
        self.store = store

    @classmethod
    def from_config(cls, config: object) -> ResearchOrchestrator:
        return cls(store_from_config(config))

    def state(self) -> dict[str, Any]:
        return self.store.load_state()

    def next_action(self) -> ResearchAction:
        return ResearchAction.from_payload(self.store.next_action())

    def bounded_stage_action(self, stage: str) -> ResearchAction:
        return ResearchAction.from_payload(self.store.bounded_stage_action(stage))

    def bounded_sequence_action(self, stages: Sequence[str]) -> ResearchAction:
        return ResearchAction.from_payload(self.store.bounded_sequence_action(stages))

    def bounded_hypothesis_action(self) -> ResearchAction:
        return ResearchAction.from_payload(self.store.bounded_hypothesis_action())

    def plan(self, *, mode: str = "full_research") -> ResearchWorkflowPlan:
        action = self.next_action()
        state = self.state()
        dependencies = {
            stage: tuple(deps)
            for stage, deps in (
                state.get("dependency_graph", {}).get("stage_dependencies")
                or STAGE_DEPENDENCIES
            ).items()
        }
        return ResearchWorkflowPlan(
            mode=mode,
            stages=tuple(REVIEW_SEQUENCE),
            dependencies=dependencies,
            action=action,
        )

    def reserve_action(
        self, action: ResearchAction | Mapping[str, Any]
    ) -> dict[str, Any]:
        payload = action.as_payload() if isinstance(action, ResearchAction) else action
        return self.store.reserve_action(payload)


def orchestrator_from_config(config: object) -> ResearchOrchestrator:
    return ResearchOrchestrator.from_config(config)


__all__ = [
    "ResearchOrchestrator",
    "orchestrator_from_config",
]
