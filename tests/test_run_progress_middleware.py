"""Tests for run progress stream events."""

import asyncio
import time
from typing import TypedDict
from unittest.mock import MagicMock

import pytest
from langchain_core.messages import ToolMessage
from langgraph.graph import END, START, StateGraph

from jw.middleware.run_progress import RunProgressMiddleware


def _capture_writer(monkeypatch):
    events = []
    monkeypatch.setattr(
        "jw.middleware.run_progress.get_stream_writer",
        lambda: events.append,
    )
    return events


def _model_request():
    request = MagicMock()
    request.model = MagicMock(model_name="test-model")
    return request


def _tool_request(name="task", call_id="call-1", args=None):
    request = MagicMock()
    request.tool_call = {
        "id": call_id,
        "name": name,
        "args": args if args is not None else {},
    }
    return request


def test_sync_model_call_emits_heartbeat_without_arguments(monkeypatch):
    events = _capture_writer(monkeypatch)
    middleware = RunProgressMiddleware(heartbeat_interval_seconds=0.02)

    def handler(request):
        time.sleep(0.15)
        return "response"

    assert middleware.wrap_model_call(_model_request(), handler) == "response"
    statuses = [event["status"] for event in events]
    assert statuses[0] == "started"
    assert "heartbeat" in statuses
    assert statuses[-1] == "completed"
    assert all(event["type"] == "jw.run_progress" for event in events)
    assert all(event["phase"] == "model" for event in events)
    assert events[0]["model_name"] == "test-model"
    assert "args" not in events[0]


def test_sync_tool_call_emits_task_identity_but_not_description(monkeypatch):
    events = _capture_writer(monkeypatch)
    middleware = RunProgressMiddleware(heartbeat_interval_seconds=0.02)
    request = _tool_request(
        args={
            "subagent_type": "solar-evidence",
            "description": "private user prompt must not stream",
        }
    )

    def handler(req):
        time.sleep(0.15)
        return ToolMessage(content="ok", tool_call_id="call-1", name="task")

    result = middleware.wrap_tool_call(request, handler)

    assert isinstance(result, ToolMessage)
    statuses = [event["status"] for event in events]
    assert statuses[0] == "started"
    assert "heartbeat" in statuses
    assert statuses[-1] == "completed"
    assert events[0]["phase"] == "tool"
    assert events[0]["tool_name"] == "task"
    assert events[0]["tool_call_id"] == "call-1"
    assert events[0]["subagent_type"] == "solar-evidence"
    assert all("description" not in event for event in events)
    assert all("private user prompt" not in str(event) for event in events)


def test_sync_tool_error_result_emits_failed_terminal_event(monkeypatch):
    events = _capture_writer(monkeypatch)
    middleware = RunProgressMiddleware(heartbeat_interval_seconds=1)
    request = _tool_request(name="execute", call_id="call-error")

    def handler(req):
        return ToolMessage(
            content="failed",
            tool_call_id="call-error",
            name="execute",
            status="error",
        )

    middleware.wrap_tool_call(request, handler)

    assert [event["status"] for event in events] == ["started", "failed"]


async def test_async_model_call_emits_heartbeat(monkeypatch):
    events = _capture_writer(monkeypatch)
    middleware = RunProgressMiddleware(heartbeat_interval_seconds=0.02)

    async def handler(request):
        await asyncio.sleep(0.15)
        return "response"

    assert await middleware.awrap_model_call(_model_request(), handler) == "response"
    statuses = [event["status"] for event in events]
    assert statuses[0] == "started"
    assert "heartbeat" in statuses
    assert statuses[-1] == "completed"


async def test_async_tool_exception_emits_failed_and_reraises(monkeypatch):
    events = _capture_writer(monkeypatch)
    middleware = RunProgressMiddleware(heartbeat_interval_seconds=1)
    request = _tool_request(name="read_file", call_id="call-read")

    async def handler(req):
        raise RuntimeError("boom")

    with pytest.raises(RuntimeError, match="boom"):
        await middleware.awrap_tool_call(request, handler)

    assert [event["status"] for event in events] == ["started", "failed"]


class _ProgressState(TypedDict, total=False):
    done: bool


def test_sync_context_is_available_to_heartbeat_thread_inside_langgraph():
    middleware = RunProgressMiddleware(heartbeat_interval_seconds=0.02)

    def node(state: _ProgressState):
        def handler(request):
            time.sleep(0.15)
            return "response"

        middleware.wrap_model_call(_model_request(), handler)
        return {"done": True}

    graph = StateGraph(_ProgressState)
    graph.add_node("progress", node)
    graph.add_edge(START, "progress")
    graph.add_edge("progress", END)
    events = list(graph.compile().stream({}, stream_mode="custom"))

    assert [event["status"] for event in events] == [
        "started",
        "heartbeat",
        "completed",
    ]
    assert all(event["type"] == "jw.run_progress" for event in events)


async def test_async_context_is_available_inside_langgraph_astream():
    middleware = RunProgressMiddleware(heartbeat_interval_seconds=0.02)

    async def node(state: _ProgressState):
        async def handler(request):
            await asyncio.sleep(0.15)
            return "response"

        await middleware.awrap_model_call(_model_request(), handler)
        return {"done": True}

    graph = StateGraph(_ProgressState)
    graph.add_node("progress", node)
    graph.add_edge(START, "progress")
    graph.add_edge("progress", END)
    events = [
        event
        async for event in graph.compile().astream({}, stream_mode="custom")
    ]

    assert [event["status"] for event in events] == [
        "started",
        "heartbeat",
        "completed",
    ]


def test_subgraph_progress_events_reach_the_parent_custom_stream():
    middleware = RunProgressMiddleware(heartbeat_interval_seconds=0.02)

    def child_node(state: _ProgressState):
        def handler(request):
            time.sleep(0.12)
            return "response"

        middleware.wrap_model_call(_model_request(), handler)
        return {"done": True}

    child_graph = StateGraph(_ProgressState)
    child_graph.add_node("child", child_node)
    child_graph.add_edge(START, "child")
    child_graph.add_edge("child", END)
    child = child_graph.compile()

    def parent_node(state: _ProgressState):
        child.invoke({})
        return {"done": True}

    parent_graph = StateGraph(_ProgressState)
    parent_graph.add_node("parent", parent_node)
    parent_graph.add_edge(START, "parent")
    parent_graph.add_edge("parent", END)
    events = list(
        parent_graph.compile().stream({}, stream_mode="custom", subgraphs=True)
    )

    assert events
    assert all(isinstance(event, tuple) and len(event) == 2 for event in events)
    assert events[0][1]["status"] == "started"
    assert "heartbeat" in [event[1]["status"] for event in events]
    assert events[-1][1]["status"] == "completed"
