from __future__ import annotations

import asyncio

import pytest

from jw.gateway.codex import CodexGateway
from jw.gateway.types import GraphTarget, RunRequest


class _Service:
    def __init__(self, events: list[dict]) -> None:
        self._events = events
        self._threads = {}
        self.approvals = []
        self.started = []
        self.interruptions = []

    def snapshot(self, thread_id: str) -> dict:
        return {"events": [], "messages": []}

    async def ensure_thread(self, *args) -> dict:
        self._threads[args[0]] = {}
        return {}

    async def start_turn(self, thread_id: str, *args) -> dict:
        self.started.append((thread_id, args))
        return {"turnId": "turn-1"}

    async def decide_approval(self, *args, **kwargs) -> dict:
        self.approvals.append((args, kwargs))
        return {}

    async def interrupt_turn(self, *args) -> dict:
        self.interruptions.append(args)
        return {}

    async def events(self, thread_id: str, after: int = 0):
        for event in self._events:
            yield event


@pytest.mark.asyncio
async def test_codex_stream_translates_text_tool_lifecycle_and_completion():
    service = _Service(
        [
            {
                "type": "message.delta",
                "seq": 1,
                "turnId": "turn-1",
                "delta": "hello",
            },
            {
                "type": "item.started",
                "seq": 2,
                "turnId": "turn-1",
                "item": {
                    "type": "commandExecution",
                    "id": "cmd-1",
                    "command": "pwd",
                },
            },
            {
                "type": "item.completed",
                "seq": 3,
                "turnId": "turn-1",
                "item": {
                    "type": "commandExecution",
                    "id": "cmd-1",
                    "command": "pwd",
                    "status": "failed",
                    "aggregatedOutput": "denied",
                },
            },
            {
                "type": "thread.tokenUsage",
                "seq": 4,
                "turnId": "turn-1",
                "tokenUsage": {"inputTokens": 9, "outputTokens": 3},
            },
            {
                "type": "turn.completed",
                "seq": 5,
                "turnId": "turn-1",
                "status": "completed",
            },
        ]
    )
    gateway = CodexGateway(service=service)

    events = [
        event
        async for event in gateway.stream_events(
            RunRequest(
                message="hello",
                thread_id="thread-1",
                metadata={"model": "gpt", "provider": "openai"},
                target=GraphTarget(workspace_dir="/tmp/work"),
            )
        )
    ]

    assert [event["type"] for event in events] == [
        "text",
        "tool_call",
        "tool_result",
        "usage_stats",
        "done",
    ]
    assert events[1]["args"] == {"command": "pwd"}
    assert events[2]["success"] is False
    assert events[3]["input_tokens"] == 9
    assert events[-1]["content"] == "hello"


@pytest.mark.asyncio
async def test_codex_stream_interruption_cancels_active_turn():
    class WaitingService(_Service):
        async def events(self, thread_id: str, after: int = 0):
            await asyncio.Event().wait()
            yield {}

    service = WaitingService([])
    gateway = CodexGateway(service=service)
    task = asyncio.create_task(
        _collect(
            gateway.stream_events(
                RunRequest(
                    message="hello",
                    thread_id="thread-1",
                    metadata={"model": "gpt", "provider": "openai"},
                    target=GraphTarget(workspace_dir="/tmp/work"),
                )
            )
        )
    )
    await asyncio.sleep(0)
    task.cancel()

    with pytest.raises(asyncio.CancelledError):
        await task

    assert service.interruptions == [("thread-1", "turn-1")]


@pytest.mark.asyncio
async def test_codex_stream_resolves_pending_approval_and_continues():
    service = _Service(
        [
            {
                "type": "turn.completed",
                "seq": 4,
                "turnId": "turn-1",
                "status": "completed",
            }
        ]
    )
    gateway = CodexGateway(service=service)
    approval_event = {
        "seq": 3,
        "turnId": "turn-1",
        "approval": {"params": {}},
    }
    gateway._pending["thread-1"] = ("approval-1", 3, approval_event)

    events = [
        event
        async for event in gateway.stream_events(
            RunRequest(
                message={"resume": {"decisions": [{"type": "reject"}]}},
                thread_id="thread-1",
            )
        )
    ]

    assert service.approvals == [(("approval-1", "decline"), {"answers": {}})]
    assert events == [{"type": "done", "content": "", "response": ""}]


async def _collect(events):
    return [event async for event in events]
