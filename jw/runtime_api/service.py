"""Runtime facade that hides LangGraph/DeepAgents stream details from clients."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import AsyncGenerator, Callable
from typing import Any

from jw.runtime_api.translator import RuntimeEventTranslator


class RuntimeService:
    """Start turns and yield stable runtime events for any registered agent."""

    def __init__(
        self, *, agent_factory: Callable[[], Any], stream_events: Callable[..., Any]
    ) -> None:
        self._agent_factory = agent_factory
        self._stream_events = stream_events

    async def stream_turn(
        self,
        *,
        message: Any,
        thread_id: str | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> AsyncGenerator[dict[str, Any], None]:
        thread = thread_id or uuid.uuid4().hex
        turn = uuid.uuid4().hex
        translator = RuntimeEventTranslator(thread_id=thread, turn_id=turn)
        for event in translator.start():
            yield event.as_dict()
        response = ""
        try:
            agent = await asyncio.to_thread(self._agent_factory)
            async for event in self._stream_events(
                agent,
                message,
                thread,
                metadata=metadata,
            ):
                if event.get("type") == "done":
                    response = str(event.get("response") or event.get("content") or "")
                for runtime_event in translator.process(event):
                    yield runtime_event.as_dict()
            for event in translator.finish(response=response):
                yield event.as_dict()
        except Exception as exc:
            for event in translator.fail(exc):
                yield event.as_dict()


__all__ = ["RuntimeService"]
