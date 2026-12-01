"""Stable thread/turn/item runtime API tests."""

import json

import pytest

from starlette.testclient import TestClient

from jw.langgraph_dev.http import app
from jw.runtime_api import RuntimeService
from jw.runtime_api.translator import RuntimeEventTranslator


@pytest.fixture(autouse=True)
def deepagents_runtime(monkeypatch):
    monkeypatch.setenv("JW_AGENT_RUNTIME", "deepagents")


def test_translator_normalizes_text_and_tool_lifecycle():
    translator = RuntimeEventTranslator(thread_id="thread-1", turn_id="turn-1")
    events = list(translator.start())
    events += translator.process({"type": "text", "content": "hello"})
    events += translator.process(
        {"type": "tool_call", "id": "call-1", "name": "execute", "args": {"cmd": "pwd"}}
    )
    events += translator.process(
        {
            "type": "tool_result",
            "id": "call-1",
            "name": "execute",
            "content": "/tmp",
            "success": True,
        }
    )
    events += translator.finish(response="hello")

    shapes = [(event.type, event.item_id) for event in events]
    assert shapes == [
        ("thread.started", None),
        ("turn.started", None),
        ("item.started", "agent-message"),
        ("item.delta", "agent-message"),
        ("item.started", "tool:call-1"),
        ("item.completed", "tool:call-1"),
        ("item.completed", "agent-message"),
        ("turn.completed", None),
    ]
    assert events[-1].data["response"] == "hello"


async def test_runtime_service_streams_stable_events():
    async def fake_stream(agent, message, thread_id, metadata=None):
        assert agent == "agent"
        assert message == "question"
        assert thread_id == "thread-1"
        yield {"type": "text", "content": "answer"}
        yield {"type": "done", "response": "answer"}

    service = RuntimeService(agent_factory=lambda: "agent", stream_events=fake_stream)
    events = [
        event
        async for event in service.stream_turn(message="question", thread_id="thread-1")
    ]

    assert events[0]["type"] == "thread.started"
    assert events[-1]["type"] == "turn.completed"
    assert events[-1]["data"]["response"] == "answer"
    assert {event["schema_version"] for event in events} == {"jw.runtime.v1"}


def test_runtime_schema_endpoint():
    response = TestClient(app).get("/api/runtime/schema")

    assert response.status_code == 200
    assert response.json()["schema_version"] == "jw.runtime.v1"
    assert "turn.completed" in response.json()["event_types"]


def test_runtime_turn_endpoint_streams_ndjson(monkeypatch):
    async def fake_stream(agent, message, thread_id, metadata=None):
        yield {"type": "text", "content": " streamed "}
        yield {"type": "done", "response": "streamed"}

    monkeypatch.setattr("jw.langgraph_dev.http._main_agent", lambda: object())
    monkeypatch.setattr("jw.langgraph_dev.http._stream_agent_events", fake_stream)

    response = TestClient(app).post(
        "/api/runtime/turns",
        json={"thread_id": "thread-test", "message": "hello"},
    )

    assert response.status_code == 200
    events = [json.loads(line) for line in response.text.splitlines() if line]
    assert events[0]["thread_id"] == "thread-test"
    assert any(event["type"] == "item.delta" for event in events)
    assert events[-1]["type"] == "turn.completed"
    assert events[-1]["data"]["response"] == "streamed"


def test_runtime_turn_endpoint_rejects_empty_message():
    response = TestClient(app).post("/api/runtime/turns", json={"message": " "})

    assert response.status_code == 400
