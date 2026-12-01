"""Regression tests for long-running research execution liveness."""

from __future__ import annotations

import time
from datetime import UTC, datetime
from types import SimpleNamespace

from langchain_core.messages import ToolMessage

from jw.orchestration import review_driver as driver_module
from jw.orchestration.review_driver import ResearchReviewDriver
from research_review.execution_state import ExecutionStateStore


def _parse_timestamp(value: str) -> datetime:
    return datetime.fromisoformat(value).astimezone(UTC)


def _request() -> SimpleNamespace:
    return SimpleNamespace(
        runtime=SimpleNamespace(config={}),
        tool_call={"id": "call-1", "name": "task", "args": {}},
    )


def test_model_wait_refreshes_execution_heartbeat(monkeypatch, tmp_path):
    store = SimpleNamespace(
        execution_state=ExecutionStateStore(tmp_path / "execution_state.json")
    )
    monkeypatch.setattr(driver_module, "store_from_config", lambda _config: store)
    store.execution_state.start(stage="data", owner="solar-data")
    before = store.execution_state.snapshot(stale_after_seconds=float("inf"))
    middleware = ResearchReviewDriver(execution_heartbeat_interval_seconds=0.02)
    observed_actions: list[str] = []

    def handler(_request):
        deadline = time.monotonic() + 0.5
        while time.monotonic() < deadline:
            latest = store.execution_state.snapshot(stale_after_seconds=float("inf"))
            if latest and latest["action"] == "model_wait":
                observed_actions.append(str(latest["action"]))
                return object()
            time.sleep(0.005)
        raise AssertionError("model heartbeat did not refresh execution state")

    middleware.wrap_model_call(_request(), handler)

    after = store.execution_state.snapshot(stale_after_seconds=float("inf"))
    assert observed_actions == ["model_wait"]
    assert after is not None
    assert _parse_timestamp(str(after["updated_at"])) >= _parse_timestamp(
        str(before["updated_at"])
    )


def test_delegated_tool_wait_stays_fresh_and_still_finishes(monkeypatch, tmp_path):
    store = SimpleNamespace(
        execution_state=ExecutionStateStore(tmp_path / "execution_state.json")
    )
    monkeypatch.setattr(driver_module, "store_from_config", lambda _config: store)
    store.execution_state.start(stage="data", owner="solar-data")
    middleware = ResearchReviewDriver(execution_heartbeat_interval_seconds=0.02)
    action = {"kind": "producer", "stage": "data"}
    monkeypatch.setattr(middleware, "_prepare", lambda request: (request, action, None))
    monkeypatch.setattr(middleware, "_after", lambda _request, _action, result: result)
    heartbeat_seen: list[str] = []

    def handler(_request):
        deadline = time.monotonic() + 0.5
        while time.monotonic() < deadline:
            latest = store.execution_state.snapshot(stale_after_seconds=float("inf"))
            if (
                latest
                and latest["status"] == "waiting_for_tool"
                and latest["reason"] == "delegated_tool_call"
            ):
                initial = str(latest["updated_at"])
                time.sleep(0.06)
                refreshed = store.execution_state.snapshot(
                    stale_after_seconds=float("inf")
                )
                if refreshed and str(refreshed["updated_at"]) != initial:
                    heartbeat_seen.append(str(refreshed["updated_at"]))
                    return ToolMessage(
                        content="done",
                        tool_call_id="call-1",
                        name="task",
                    )
            time.sleep(0.005)
        raise AssertionError("tool heartbeat did not refresh execution state")

    result = middleware.wrap_tool_call(_request(), handler)

    assert heartbeat_seen
    assert result.status != "error"
    final = store.execution_state.snapshot(stale_after_seconds=float("inf"))
    assert final is not None
    assert final["status"] == "stopped"
    assert final["reason"] == "action_completed"
