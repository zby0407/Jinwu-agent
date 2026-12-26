"""Async JSON-RPC client for Codex app-server WebSocket connections."""

from __future__ import annotations

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable
from typing import Any

import websockets

logger = logging.getLogger(__name__)

NotificationHandler = Callable[[str, dict[str, Any]], Awaitable[None]]
ServerRequestHandler = Callable[[Any, str, dict[str, Any]], Awaitable[dict[str, Any]]]
CloseHandler = Callable[[], None]


class CodexRpcError(RuntimeError):
    def __init__(self, error: dict[str, Any]):
        self.error = error
        super().__init__(str(error.get("message") or error))


class CodexAppServerClient:
    def __init__(self, url: str, token: str):
        self.url = url
        self.token = token
        self._ws: Any = None
        self._reader: asyncio.Task[None] | None = None
        self._send_lock = asyncio.Lock()
        self._connect_lock = asyncio.Lock()
        self._next_id = 0
        self._pending: dict[int, asyncio.Future[Any]] = {}
        self._notification_handler: NotificationHandler | None = None
        self._server_request_handler: ServerRequestHandler | None = None
        self._close_handler: CloseHandler | None = None
        self.initialize_result: dict[str, Any] | None = None

    def on_notification(self, handler: NotificationHandler) -> None:
        self._notification_handler = handler

    def on_server_request(self, handler: ServerRequestHandler) -> None:
        self._server_request_handler = handler

    def on_close(self, handler: CloseHandler) -> None:
        self._close_handler = handler

    async def _open_transport(self) -> Any:
        return await websockets.connect(
            self.url,
            additional_headers={"Authorization": f"Bearer {self.token}"},
            ping_interval=30,
            ping_timeout=120,
            max_size=32 * 1024 * 1024,
        )

    async def connect(self) -> None:
        async with self._connect_lock:
            if self._ws is not None:
                return
            ws = await self._open_transport()
            self._ws = ws
            self._reader = asyncio.create_task(self._read_loop(ws))
            result = await self.request(
                "initialize",
                {
                    "clientInfo": {"name": "jw", "version": "0.1"},
                    "capabilities": {
                        "experimentalApi": True,
                        "requiredHumanApproval": True,
                    },
                },
            )
            if not isinstance(result, dict) or not isinstance(
                result.get("userAgent"), str
            ):
                raise CodexRpcError(
                    {
                        "message": "Codex app-server initialize returned an unsupported protocol response"
                    }
                )
            self.initialize_result = result

    async def initialized(self) -> None:
        async with self._send_lock:
            await self._ws.send(json.dumps({"method": "initialized"}))

    async def close(self) -> None:
        ws = self._ws
        self._ws = None
        if self._reader is not None:
            self._reader.cancel()
            self._reader = None
        if ws is not None:
            await ws.close()

    async def request(
        self, method: str, params: dict[str, Any] | None = None, timeout: float = 30
    ) -> Any:
        await self.connect() if self._ws is None else None
        if self._ws is None:
            raise CodexRpcError({"message": "Codex app-server is not connected"})
        self._next_id += 1
        request_id = self._next_id
        loop = asyncio.get_running_loop()
        future: asyncio.Future[Any] = loop.create_future()
        self._pending[request_id] = future
        payload = {"id": request_id, "method": method, "params": params or {}}
        try:
            async with self._send_lock:
                await self._ws.send(json.dumps(payload, ensure_ascii=False))
            return await asyncio.wait_for(future, timeout)
        finally:
            self._pending.pop(request_id, None)

    async def refresh_tool_menu(self, thread_id: str) -> None:
        response = await self.request(
            "mcpServer/tool/call",
            {
                "threadId": thread_id,
                "server": "jw",
                "tool": "jw_load_tools",
                "arguments": {"group": "current"},
            },
            timeout=20,
        )
        if response.get("isError"):
            raise CodexRpcError(
                {"message": "无法绑定本轮金乌工具目录，请检查工作区与运行时版本。"}
            )

    async def respond(self, request_id: Any, result: dict[str, Any]) -> None:
        if self._ws is None:
            return
        async with self._send_lock:
            await self._ws.send(
                json.dumps({"id": request_id, "result": result}, ensure_ascii=False)
            )

    async def _read_loop(self, ws: Any) -> None:
        try:
            async for raw in ws:
                try:
                    message = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                if "method" in message and "id" in message:
                    asyncio.create_task(self._handle_server_request(message))
                elif "method" in message:
                    if self._notification_handler is not None:
                        params = message.get("params")
                        try:
                            await self._notification_handler(
                                message["method"],
                                params if isinstance(params, dict) else {},
                            )
                        except Exception:
                            logger.exception(
                                "failed to handle Codex notification %s",
                                message.get("method"),
                            )
                elif "id" in message and isinstance(message.get("id"), int):
                    future = self._pending.get(message["id"])
                    if future is not None and not future.done():
                        if "error" in message:
                            future.set_exception(CodexRpcError(message["error"]))
                        else:
                            future.set_result(message.get("result"))
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Codex app-server connection closed: %s", exc)
        finally:
            unexpected_close = self._ws is ws
            if unexpected_close:
                self._ws = None
            for future in list(self._pending.values()):
                if not future.done():
                    future.set_exception(
                        CodexRpcError({"message": "Codex app-server connection closed"})
                    )
            if unexpected_close and self._close_handler is not None:
                try:
                    self._close_handler()
                except Exception:
                    logger.exception("Codex close handler failed")

    async def _handle_server_request(self, message: dict[str, Any]) -> None:
        request_id = message.get("id")
        method = str(message.get("method") or "")
        params = message.get("params")
        if self._server_request_handler is None:
            result: dict[str, Any] = {"decision": "decline"}
        else:
            try:
                result = await self._server_request_handler(
                    request_id, method, params if isinstance(params, dict) else {}
                )
            except Exception:
                logger.exception("failed to handle Codex server request %s", method)
                result = {"decision": "decline"}
        try:
            await self.respond(request_id, result)
        except Exception:
            logger.exception("failed to respond to Codex server request %s", method)
