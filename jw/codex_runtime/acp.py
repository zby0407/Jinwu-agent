"""One stdio Agent Client Protocol connection. No shell, token reads or API fallback."""

from __future__ import annotations

import asyncio
import json
import os
import re
import signal
from contextlib import suppress

from .chatgpt import SubscriptionError


async def stop_process(process):
    if process.returncode is not None:
        return

    def terminate(force):
        with suppress(ProcessLookupError):
            if os.name == "posix":
                os.killpg(process.pid, signal.SIGKILL if force else signal.SIGTERM)
            elif force:
                process.kill()
            else:
                process.terminate()

    terminate(False)
    try:
        await asyncio.wait_for(process.wait(), 2)
    except TimeoutError:
        terminate(True)
        await process.wait()


def agent_error(error):
    # CLI errors may include credentials, paths, account names or request headers.
    text = str(error).lower()
    if any(s in text for s in ("429", "quota", "credits", "rate limit", "usage limit")):
        return SubscriptionError("订阅额度不足或请求过于频繁，请检查套餐后重试。")
    if any(
        s in text
        for s in ("401", "auth", "sign in", "login", "expired", "unauthorized")
    ):
        return SubscriptionError("订阅授权失效，请在模型与 API 中重新登录。")
    return SubscriptionError("订阅客户端未完成请求，请检查网络、模型权限和客户端版本。")


def choices(options):
    for option in options:
        if isinstance(option, dict):
            if isinstance(option.get("options"), list):
                yield from choices(option["options"])
            elif isinstance(option.get("value"), str):
                yield option["value"]


class Agent:
    """A single sequential ACP session. Only session/prompt can request permission."""

    def __init__(self, spawn):
        self.spawn = spawn
        self.number = 0
        self.session = None
        self.models = []
        self.option = None
        self.current = None

    async def __aenter__(self):
        self.process = await self.spawn()
        return self

    async def __aexit__(self, *_):
        await stop_process(self.process)

    async def send(self, payload):
        self.process.stdin.write(
            (json.dumps({"jsonrpc": "2.0", **payload}) + "\n").encode()
        )
        await self.process.stdin.drain()

    async def call(self, method, params, turn=None):
        self.number += 1
        await self.send({"id": self.number, "method": method, "params": params})
        async for line in self.process.stdout:
            if not line.startswith(b"{"):
                continue
            packet = json.loads(line)
            if "method" not in packet:
                if packet.get("id") != self.number:
                    continue
                if "error" in packet:
                    raise agent_error(packet["error"])
                return packet["result"]
            request = packet.get("params") or {}
            active = turn and request.get("sessionId") == self.session
            if "id" in packet:
                if packet["method"] == "session/request_permission":
                    result = (
                        await turn.permission(request)
                        if active
                        else {"outcome": {"outcome": "cancelled"}}
                    )
                    await self.send({"id": packet["id"], "result": result})
                else:
                    await self.send(
                        {
                            "id": packet["id"],
                            "error": {"code": -32601, "message": "Unsupported method"},
                        }
                    )
            elif active and packet["method"] == "session/update":
                await turn.update(request["update"])
        raise SubscriptionError("订阅客户端已退出，请检查登录状态后重试。")

    async def open(self, cwd, session=None):
        # Ignore historical update notifications replayed during session/load.
        async with asyncio.timeout(45):
            info = await self.call(
                "initialize",
                {
                    "protocolVersion": 1,
                    "clientCapabilities": {},
                    "clientInfo": {"name": "jw", "title": "金乌", "version": "1.0.0"},
                },
            )
            if info.get("protocolVersion") != 1:
                raise SubscriptionError("客户端不支持所需的 ACP 协议版本。")
            params = {"cwd": str(cwd), "mcpServers": []}
            if session:
                state = await self.call(
                    "session/load", {**params, "sessionId": session}
                )
                self.session = session
            else:
                state = await self.call("session/new", params)
                self.session = state["sessionId"]
            if not isinstance(self.session, str) or not self.session:
                raise SubscriptionError("未能创建订阅会话。")
            config = next(
                (
                    x
                    for x in state.get("configOptions") or []
                    if x.get("category") == "model" or x.get("id") == "model"
                ),
                None,
            )
            if config and config.get("options"):
                self.option = config["id"]
                self.current = config.get("currentValue")
                names = choices(config["options"])
            else:
                models = (
                    state.get("models")
                    or (info.get("_meta") or {}).get("modelState")
                    or {}
                )
                self.current = models.get("currentModelId")
                names = (x.get("modelId") for x in models.get("availableModels") or [])
            self.models = list(
                dict.fromkeys(
                    x
                    for x in names
                    if isinstance(x, str) and re.fullmatch(r"[\w.:/@+~-]{1,200}", x)
                )
            )

    async def select(self, model):
        if model not in self.models:
            raise SubscriptionError("该模型当前不可用，请刷新订阅账号模型列表。")
        if model == self.current:
            return
        async with asyncio.timeout(15):
            if self.option:
                result = await self.call(
                    "session/set_config_option",
                    {
                        "sessionId": self.session,
                        "configId": self.option,
                        "value": model,
                    },
                )
                if not any(
                    x.get("id") == self.option and x.get("currentValue") == model
                    for x in result.get("configOptions", [])
                ):
                    raise SubscriptionError("客户端未确认所选模型，已停止请求。")
            else:
                await self.call(
                    "session/set_model", {"sessionId": self.session, "modelId": model}
                )

    async def prompt(self, text, turn):
        try:
            return await self.call(
                "session/prompt",
                {"sessionId": self.session, "prompt": [{"type": "text", "text": text}]},
                turn,
            )
        except asyncio.CancelledError:
            with suppress(Exception):
                async with asyncio.timeout(1):
                    await self.send(
                        {
                            "method": "session/cancel",
                            "params": {"sessionId": self.session},
                        }
                    )
            raise
