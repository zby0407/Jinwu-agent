"""Codex-managed, subscription-only authentication for local interactive chats."""

from __future__ import annotations

import asyncio
import os
import re
import time
from contextvars import ContextVar
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from .client import CodexAppServerClient, CodexRpcError
from .jw_integrations import (
    jw_custom_agent_config_overrides,
    jw_developer_instruction_overrides,
    jw_mcp_config_overrides,
    sync_jw_agent_instructions,
    sync_jw_agents,
    sync_jw_hook_trust,
    sync_jw_hooks,
    sync_jw_skills,
)

CHATGPT = "chatgpt"
LOCAL_CHAT: ContextVar[asyncio.Task | None] = ContextVar("local_chat", default=None)
LOGIN_REQUIRED = "请在模型与 API 中重新登录 ChatGPT，未切换到 API 计费。"
LIMIT_REACHED = "ChatGPT 套餐内 Codex 额度不足，请等待重置。未切换到 API 计费。"
UNAVAILABLE = "无法连接 ChatGPT，请检查网络和 Codex 版本后重试。未切换到 API 计费。"


class SubscriptionError(RuntimeError):
    pass


def require_local_chat() -> None:
    if LOCAL_CHAT.get() is None or LOCAL_CHAT.get() is not asyncio.current_task():
        raise SubscriptionError("仅支持在本机金乌中使用 ChatGPT。")


def friendly_error(error: object) -> str:
    text = str(error).lower()
    if any(term in text for term in ("429", "limit", "quota", "credits")):
        return LIMIT_REACHED
    if any(term in text for term in ("401", "auth", "expired", "sign in", "login")):
        return LOGIN_REQUIRED
    return UNAVAILABLE


class _Stdio:
    def __init__(self, process: asyncio.subprocess.Process):
        self.process = process

    def __aiter__(self):
        return self.process.stdout.__aiter__()

    async def send(self, data: str):
        self.process.stdin.write(data.encode() + b"\n")
        await self.process.stdin.drain()

    async def close(self):
        self.process.stdin.close()
        try:
            await asyncio.wait_for(self.process.wait(), 3)
        except TimeoutError:
            self.process.kill()
            await self.process.wait()


class SubscriptionClient(CodexAppServerClient):
    def __init__(self, binary: str, state: Path):
        super().__init__("stdio://", "")
        self.binary = binary
        self.state = state.resolve()
        self.home = self.state / "chatgpt-home"
        self.started = False

    def _prepare(self):
        self.home.mkdir(parents=True, mode=0o700, exist_ok=True)
        if self.home.is_symlink():
            raise SubscriptionError(UNAVAILABLE)
        self.home.chmod(0o700)
        sync_jw_skills(self.home)
        sync_jw_agent_instructions(self.home)
        sync_jw_agents(self.home, inherit_model=True)
        sync_jw_hooks(self.home, interactive_only=True)
        return [
            self.binary,
            "app-server",
            "--stdio",
            "-c",
            'cli_auth_credentials_store="file"',
            "-c",
            'forced_login_method="chatgpt"',
            "-c",
            'model_provider="openai"',
            "-c",
            "allow_login_shell=false",
            *jw_mcp_config_overrides(state_dir=self.state),
            "-c",
            'mcp_servers.jw.disabled_tools=["jw_subagent_start","jw_bot_task_dispatch","jw_bot_swarm_launch"]',
            *jw_custom_agent_config_overrides(self.home),
            *jw_developer_instruction_overrides(),
        ]

    def _environment(self):
        env = {
            key: os.environ[key]
            for key in (
                "PATH",
                "HOME",
                "USERPROFILE",
                "SYSTEMROOT",
                "TMPDIR",
                "TEMP",
                "TMP",
                "LANG",
                "LC_ALL",
                "XDG_CONFIG_HOME",
                "JW_WORKSPACE_DIR",
                "JW_DATA_DIR",
            )
            if key in os.environ
        }
        return {
            **env,
            "CODEX_HOME": str(self.home),
            "JW_CODEX_RUNTIME_STATE_DIR": str(self.state),
        }

    async def _open_transport(self):
        if self.started:
            raise SubscriptionError(UNAVAILABLE)
        self.started = True
        args = await asyncio.to_thread(self._prepare)
        process = await asyncio.create_subprocess_exec(
            *args,
            cwd=self.home,
            env=self._environment(),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
            limit=32 * 1024 * 1024,
        )
        return _Stdio(process)

    async def request(self, method, params=None, timeout=30):
        try:
            return await super().request(method, params, timeout)
        except Exception as exc:
            raise CodexRpcError({"message": friendly_error(exc)}) from None


class ChatGPTSession:
    def __init__(self, service):
        self.service = service
        self.client: SubscriptionClient | None = None
        self.lock = asyncio.Lock()
        self.pending: str | None = None
        self.deadline = 0.0
        self.failed = False

    async def _notification(self, method, params):
        if method == "account/login/completed":
            if self.pending and params.get("loginId") == self.pending:
                self.pending = None
                self.failed = params.get("success") is not True
            return
        if method.startswith("account/"):
            return
        if method in ("warning", "error"):
            params = {
                "threadId": params.get("threadId"),
                "turnId": params.get("turnId"),
                "message": friendly_error(params),
            }
        if method == "turn/completed" and (params.get("turn") or {}).get("error"):
            turn = params["turn"]
            params = {
                **params,
                "turn": {**turn, "error": {"message": friendly_error(turn["error"])}},
            }
        await self.service._handle_notification(method, params)

    def _closed(self):
        self.client = None
        self.failed = bool(self.pending)
        self.pending = None
        self.service._handle_connection_closed(subscription=True)

    async def _check_config(self, client, cwd=None):
        config = (await client.request("config/read", {"cwd": cwd}))["config"]
        if (
            config.get("model_provider") != "openai"
            or config.get("cli_auth_credentials_store") != "file"
            or config.get("forced_login_method") != CHATGPT
            or config.get("openai_base_url")
            or "openai" in (config.get("model_providers") or {})
            or (config.get("chatgpt_base_url") or "").rstrip("/")
            != "https://chatgpt.com/backend-api"
        ):
            raise SubscriptionError("Codex 未确认官方 ChatGPT 配置，已停止请求。")

    async def _connect(self):
        if not self.client:
            client = SubscriptionClient(
                self.service.process.binary, self.service.state_dir
            )
            if client.home.resolve() == self.service.process.codex_home.resolve():
                raise SubscriptionError(UNAVAILABLE)
            client.on_notification(self._notification)
            client.on_server_request(self.service._handle_server_request)
            client.on_close(self._closed)
            try:
                await client.connect()
                await client.initialized()
                if (client.initialize_result or {}).get("codexHome") != str(
                    client.home
                ):
                    raise SubscriptionError(UNAVAILABLE)
                await self._check_config(client)
                inventory = await client.request("hooks/list", {})
                hooks = [
                    hook
                    for group in inventory["data"]
                    for hook in group["hooks"]
                    if hook.get("trustStatus") != "trusted"
                ]
                if hooks:
                    await asyncio.to_thread(sync_jw_hook_trust, client.home, hooks)
            except Exception:
                await client.close()
                raise SubscriptionError(UNAVAILABLE) from None
            self.client = client
        return self.client

    async def close(self):
        if self.client:
            await self.client.close()
            self._closed()

    async def _account(self, client):
        data = await client.request("account/read", {"refreshToken": False}, timeout=12)
        account = data.get("account") or {}
        return account if account.get("type") == CHATGPT else None

    async def _catalog(self, client):
        models = []
        params = {"modelProvider": "openai", "includeHidden": False}
        while True:
            page = await client.request("model/list", params, timeout=15)
            for item in page["data"]:
                name = item.get("model")
                if (
                    not item.get("hidden")
                    and isinstance(name, str)
                    and re.fullmatch(r"[\w.-]{1,128}", name)
                ):
                    models.append(name)
            if not page.get("nextCursor"):
                break
            params["cursor"] = page["nextCursor"]
        return models

    async def _limits(self, client):
        try:
            data = await client.request("account/rateLimits/read", {}, timeout=6)
        except CodexRpcError as exc:
            if str(exc) in (LOGIN_REQUIRED, LIMIT_REACHED):
                raise SubscriptionError(str(exc)) from None
            return {}
        result: dict[str, Any] = {}
        if isinstance(data.get("ordinaryUsageAllowed"), bool):
            result["available"] = data["ordinaryUsageAllowed"]
        window = (data.get("rateLimits") or {}).get("primary") or {}
        if isinstance(window.get("resetsAt"), int):
            result["resetsAt"] = window["resetsAt"]
        return result

    async def for_chat(self, model: str | None = None, cwd: str | None = None):
        require_local_chat()
        async with self.lock:
            client = await self._connect()
            if not await self._account(client):
                raise SubscriptionError(LOGIN_REQUIRED)
            if model:
                await self._check_config(client, cwd)
                if model not in await self._catalog(client):
                    raise SubscriptionError("该 ChatGPT 模型不可用，请重新选择。")
                if (await self._limits(client)).get("available") is False:
                    raise SubscriptionError(LIMIT_REACHED)
            return client

    async def manage(self, action: str):
        require_local_chat()
        async with self.lock:
            if (
                action == "status"
                and not self.client
                and not (self.service.state_dir / "chatgpt-home").exists()
            ):
                return {"state": "disconnected"}
            client = await self._connect()
            if action in ("logout", "start") and self.service.has_active_turns():
                raise SubscriptionError("请等待当前回复结束后再更改 ChatGPT 登录。")
            if action == "logout":
                if self.pending:
                    await client.request(
                        "account/login/cancel", {"loginId": self.pending}
                    )
                await client.request("account/logout")
                self.failed = False
                await self.close()
                return {"state": "disconnected"}
            if self.pending and (
                action == "cancel" or time.monotonic() >= self.deadline
            ):
                await client.request("account/login/cancel", {"loginId": self.pending})
                self.pending = None
                self.failed = action != "cancel"
            if self.pending:
                return {"state": "pending"}
            try:
                account = await self._account(client)
            except CodexRpcError as exc:
                return {"state": "unavailable", "error": str(exc)}
            if account:
                status: dict[str, Any] = {"state": "connected", "models": []}
                plan = account.get("planType")
                if isinstance(plan, str) and re.fullmatch(r"[a-z_]{1,32}", plan):
                    status["plan"] = plan
                try:
                    status["models"] = await self._catalog(client)
                    status.update(await self._limits(client))
                except (CodexRpcError, SubscriptionError) as exc:
                    status["error"] = str(exc)
                return status
            if action != "start":
                return {"state": "failed" if self.failed else "disconnected"}
            result = await client.request("account/login/start", {"type": CHATGPT})
            self.pending = result.get("loginId")
            self.deadline = time.monotonic() + 300
            self.failed = False
            url = result.get("authUrl") or ""
            parsed = urlsplit(url)
            if (
                not self.pending
                or result.get("type") != CHATGPT
                or parsed.scheme != "https"
                or parsed.netloc != "auth.openai.com"
                or parsed.path != "/oauth/authorize"
            ):
                await self.close()
                raise SubscriptionError(UNAVAILABLE)
            return {"state": "pending", "authUrl": url}
