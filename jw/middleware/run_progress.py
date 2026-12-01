"""Secret-free progress events for long model and tool phases.

The events are intentionally small: phase, status, elapsed time, model or tool
name, and a tool-call correlation id.  Tool arguments never enter the stream;
for ``task`` only the selected sub-agent type is exposed.
"""

from __future__ import annotations

import asyncio
import contextlib
import contextvars
import logging
import threading
import time
from collections.abc import Awaitable, Callable
from typing import TYPE_CHECKING, Any

from langchain.agents.middleware.types import AgentMiddleware
from langchain_core.messages import ToolMessage
from langgraph.config import get_stream_writer
from langgraph.types import Command

if TYPE_CHECKING:
    from langchain.agents.middleware.types import (
        ModelRequest,
        ModelResponse,
        ToolCallRequest,
    )
    from langgraph.types import StreamWriter

logger = logging.getLogger(__name__)

PROGRESS_EVENT_TYPE = "jw.run_progress"
PROGRESS_SCHEMA_VERSION = 1
DEFAULT_HEARTBEAT_INTERVAL_SECONDS = 10.0


def _elapsed_ms(started_at: float) -> int:
    return max(0, int((time.monotonic() - started_at) * 1000))


def _emitted_at_ms() -> int:
    return int(time.time() * 1000)


def _safe_writer() -> StreamWriter | None:
    try:
        return get_stream_writer()
    except Exception:
        # Progress is observability, not graph control flow. Direct unit calls
        # and unusual embedding contexts may not have a runnable stream writer.
        return None


def _emit(writer: StreamWriter, payload: dict[str, Any]) -> bool:
    try:
        writer(payload)
    except Exception:
        logger.debug("Run progress event could not be emitted.", exc_info=True)
        return False
    return True


def _model_name(request: ModelRequest) -> str | None:
    value = str(
        getattr(request.model, "model_name", None)
        or getattr(request.model, "model", "")
    ).strip()
    return value[:200] if value else None


def _tool_details(request: ToolCallRequest) -> tuple[str, str | None, str | None]:
    call = request.tool_call if isinstance(request.tool_call, dict) else {}
    raw_name = call.get("name")
    name = str(raw_name)[:120] if isinstance(raw_name, str) and raw_name else "tool"
    raw_call_id = call.get("id")
    call_id = (
        str(raw_call_id)[:160] if isinstance(raw_call_id, str) and raw_call_id else None
    )

    subagent_type = None
    args = call.get("args")
    if name == "task" and isinstance(args, dict):
        raw_subagent = args.get("subagent_type")
        if isinstance(raw_subagent, str) and raw_subagent:
            subagent_type = raw_subagent[:120]
    return name, call_id, subagent_type


def _base_payload(
    *,
    phase: str,
    status: str,
    operation_id: str,
    started_at: float,
) -> dict[str, Any]:
    return {
        "type": PROGRESS_EVENT_TYPE,
        "schema": PROGRESS_SCHEMA_VERSION,
        "phase": phase,
        "status": status,
        "operation_id": operation_id,
        "elapsed_ms": _elapsed_ms(started_at),
        "emitted_at_ms": _emitted_at_ms(),
    }


def _model_payload(
    *,
    status: str,
    started_at: float,
    model_name: str | None,
) -> dict[str, Any]:
    payload = _base_payload(
        phase="model",
        status=status,
        operation_id="model",
        started_at=started_at,
    )
    if model_name:
        payload["model_name"] = model_name
    return payload


def _tool_payload(
    *,
    status: str,
    started_at: float,
    tool_name: str,
    tool_call_id: str | None,
    subagent_type: str | None,
) -> dict[str, Any]:
    payload = _base_payload(
        phase="tool",
        status=status,
        operation_id=tool_call_id or tool_name,
        started_at=started_at,
    )
    payload["tool_name"] = tool_name
    if tool_call_id:
        payload["tool_call_id"] = tool_call_id
    if subagent_type:
        payload["subagent_type"] = subagent_type
    return payload


def _tool_result_failed(result: ToolMessage | Command[Any]) -> bool:
    if isinstance(result, ToolMessage):
        return result.status == "error"
    if isinstance(result, Command):
        update = result.update
        messages = update.get("messages") if isinstance(update, dict) else None
        if isinstance(messages, list):
            return any(
                isinstance(message, ToolMessage) and message.status == "error"
                for message in messages
            )
    return False


class RunProgressMiddleware(AgentMiddleware):
    """Emit start, heartbeat, and terminal progress for model/tool execution."""

    name = "jw_run_progress"

    def __init__(
        self,
        *,
        heartbeat_interval_seconds: float = DEFAULT_HEARTBEAT_INTERVAL_SECONDS,
    ) -> None:
        super().__init__()
        self._heartbeat_interval_seconds = max(0.1, heartbeat_interval_seconds)

    def _start_sync_heartbeat(
        self,
        writer: StreamWriter,
        payload_factory: Callable[[], dict[str, Any]],
    ) -> Callable[[], None]:
        stop = threading.Event()
        runnable_context = contextvars.copy_context()

        def heartbeat_loop() -> None:
            while not stop.wait(self._heartbeat_interval_seconds):
                try:
                    emitted = runnable_context.run(_emit, writer, payload_factory())
                except Exception:
                    logger.debug(
                        "Run progress heartbeat lost its runnable context.",
                        exc_info=True,
                    )
                    break
                if not emitted:
                    break

        thread = threading.Thread(
            target=heartbeat_loop,
            name="jw-run-progress-heartbeat",
            daemon=True,
        )
        try:
            thread.start()
        except Exception:
            logger.debug("Run progress heartbeat could not be started.", exc_info=True)
            return lambda: None

        def stop_heartbeat() -> None:
            stop.set()
            thread.join(timeout=1.0)

        return stop_heartbeat

    async def _emit_async_heartbeats(
        self,
        writer: StreamWriter,
        payload_factory: Callable[[], dict[str, Any]],
    ) -> None:
        while True:
            await asyncio.sleep(self._heartbeat_interval_seconds)
            if not _emit(writer, payload_factory()):
                break

    def wrap_model_call(
        self,
        request: ModelRequest,
        handler: Callable[[ModelRequest], ModelResponse],
    ) -> ModelResponse:
        writer = _safe_writer()
        started_at = time.monotonic()
        model_name = _model_name(request)
        if writer is None:
            return handler(request)

        def payload(status: str) -> dict[str, Any]:
            return _model_payload(
                status=status,
                started_at=started_at,
                model_name=model_name,
            )

        _emit(writer, payload("started"))
        stop_heartbeat = self._start_sync_heartbeat(
            writer,
            lambda: payload("heartbeat"),
        )
        outcome = "completed"
        try:
            return handler(request)
        except BaseException:
            outcome = "failed"
            raise
        finally:
            stop_heartbeat()
            _emit(writer, payload(outcome))

    async def awrap_model_call(
        self,
        request: ModelRequest,
        handler: Callable[[ModelRequest], Awaitable[ModelResponse]],
    ) -> ModelResponse:
        writer = _safe_writer()
        started_at = time.monotonic()
        model_name = _model_name(request)
        if writer is None:
            return await handler(request)

        def payload(status: str) -> dict[str, Any]:
            return _model_payload(
                status=status,
                started_at=started_at,
                model_name=model_name,
            )

        _emit(writer, payload("started"))
        heartbeat = asyncio.create_task(
            self._emit_async_heartbeats(writer, lambda: payload("heartbeat"))
        )
        outcome = "completed"
        try:
            return await handler(request)
        except BaseException:
            outcome = "failed"
            raise
        finally:
            heartbeat.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await heartbeat
            _emit(writer, payload(outcome))

    def wrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], ToolMessage | Command[Any]],
    ) -> ToolMessage | Command[Any]:
        writer = _safe_writer()
        if writer is None:
            return handler(request)
        started_at = time.monotonic()
        tool_name, tool_call_id, subagent_type = _tool_details(request)

        def payload(status: str) -> dict[str, Any]:
            return _tool_payload(
                status=status,
                started_at=started_at,
                tool_name=tool_name,
                tool_call_id=tool_call_id,
                subagent_type=subagent_type,
            )

        _emit(writer, payload("started"))
        stop_heartbeat = self._start_sync_heartbeat(
            writer,
            lambda: payload("heartbeat"),
        )
        outcome = "completed"
        try:
            result = handler(request)
            if _tool_result_failed(result):
                outcome = "failed"
            return result
        except BaseException:
            outcome = "failed"
            raise
        finally:
            stop_heartbeat()
            _emit(writer, payload(outcome))

    async def awrap_tool_call(
        self,
        request: ToolCallRequest,
        handler: Callable[[ToolCallRequest], Awaitable[ToolMessage | Command[Any]]],
    ) -> ToolMessage | Command[Any]:
        writer = _safe_writer()
        if writer is None:
            return await handler(request)
        started_at = time.monotonic()
        tool_name, tool_call_id, subagent_type = _tool_details(request)

        def payload(status: str) -> dict[str, Any]:
            return _tool_payload(
                status=status,
                started_at=started_at,
                tool_name=tool_name,
                tool_call_id=tool_call_id,
                subagent_type=subagent_type,
            )

        _emit(writer, payload("started"))
        heartbeat = asyncio.create_task(
            self._emit_async_heartbeats(writer, lambda: payload("heartbeat"))
        )
        outcome = "completed"
        try:
            result = await handler(request)
            if _tool_result_failed(result):
                outcome = "failed"
            return result
        except BaseException:
            outcome = "failed"
            raise
        finally:
            heartbeat.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await heartbeat
            _emit(writer, payload(outcome))
