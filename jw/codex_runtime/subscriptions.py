"""Local, interactive subscription accounts backed by the vendors' own CLIs."""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import uuid
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from .acp import Agent, stop_process
from .chatgpt import CHATGPT, SubscriptionError, require_local_chat


@dataclass(frozen=True)
class Provider:
    name: str
    cli: str
    login: tuple[str, ...]
    agent: tuple[str, ...]
    hosts: tuple[str, ...]


PROVIDERS = {
    "grok-sub": Provider(
        "Grok",
        "grok",
        ("login", "--device-auth"),
        ("agent", "--no-leader", "stdio"),
        ("auth.x.ai", "accounts.x.ai", "x.ai", "grok.com", "www.grok.com"),
    ),
    "kimi-code-sub": Provider(
        "Kimi Code",
        "kimi",
        ("login", "--region", "mainland-cn"),
        ("acp",),
        (
            "www.kimi.com",
            "kimi.com",
            "auth.kimi.com",
            "www.kimi.ai",
            "kimi.ai",
            "auth.kimi.ai",
        ),
    ),
    "opencode-go-sub": Provider(
        "OpenCode Go",
        "opencode",
        ("--standalone", "auth", "login", "opencode", "--method", "device"),
        ("acp",),
        ("opencode.ai", "www.opencode.ai", "auth.opencode.ai"),
    ),
    "copilot-sub": Provider(
        "GitHub Copilot",
        "copilot",
        ("login", "--device-code"),
        ("--acp",),
        ("github.com",),
    ),
}
SUBSCRIPTIONS = frozenset((CHATGPT, *PROVIDERS))
ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
CODE = re.compile(
    r"\b[A-Z0-9]{4}[- ][A-Z0-9]{4}\b|(?i:(?:code|enter|输入)\s*[:：]?\s*)\b([A-Z0-9-]{5,16})\b"
)


def challenge(spec, text):
    text = ANSI.sub("", text)
    result = {}
    for link in re.findall(r"https://[^\s\x00-\x1f<>\"']+", text):
        link = link.rstrip(".,)。，")
        parsed = urlsplit(link)
        if parsed.netloc not in spec.hosts or len(link) > 2048 or "\\" in link:
            continue
        if spec.cli == "copilot" and parsed.path.rstrip("/") != "/login/device":
            continue
        if any(
            k.lower()
            in ("token", "access_token", "refresh_token", "device_code", "api_key")
            for k in parse_qs(parsed.query)
        ):
            continue
        result["authUrl"] = link
        break
    match = CODE.search(text)
    if match:
        result["userCode"] = match[1] or match[0]
    if spec.cli == "copilot" and result.get("userCode"):
        result["authUrl"] = "https://github.com/login/device"
    return result


def executable(state, cli):
    ext = ".exe" if os.name == "nt" else ""
    name = cli + ext
    locations = [
        state / "subscription-clients" / "node_modules" / ".bin" / name,
        Path.home() / ".local" / "bin" / name,
        Path.home() / ".kimi-code" / "bin" / name,
        Path.home() / ".opencode" / "bin" / name,
        Path.home() / ".grok" / "bin" / name,
        Path("/opt/homebrew/bin") / name,
        Path("/usr/local/bin") / name,
    ]
    return next(
        (str(p) for p in locations if p.is_file() and os.access(p, os.X_OK)),
        shutil.which(cli),
    )


def environment(home):
    # Never inherit API keys, unrelated CLI config, alternate endpoints or user plugins.
    env = {
        k: os.environ[k]
        for k in (
            "PATH",
            "SYSTEMROOT",
            "LANG",
            "LC_ALL",
            "TMPDIR",
            "TMP",
            "TEMP",
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "ALL_PROXY",
            "NO_PROXY",
            "http_proxy",
            "https_proxy",
            "all_proxy",
            "no_proxy",
            "SSL_CERT_FILE",
            "NODE_EXTRA_CA_CERTS",
        )
        if k in os.environ
    }
    env.update(
        HOME=str(home),
        USERPROFILE=str(home),
        XDG_CONFIG_HOME=str(home / "config"),
        XDG_DATA_HOME=str(home / "data"),
        XDG_CACHE_HOME=str(home / "cache"),
        XDG_STATE_HOME=str(home / "state"),
        GROK_HOME=str(home / ".grok"),
        KIMI_CODE_HOME=str(home / ".kimi-code"),
        COPILOT_HOME=str(home / ".copilot"),
        GH_CONFIG_DIR=str(home / ".config" / "gh"),
        OPENCODE_DISABLE_AUTOUPDATE="1",
        NO_COLOR="1",
        BROWSER="/usr/bin/false" if os.name == "posix" else "",
    )
    return env


class Subscription:
    def __init__(self, service, provider):
        self.service = service
        self.provider = provider
        self.spec = PROVIDERS[provider]
        self.root = service.state_dir / "subscriptions" / provider
        self.profile = self.root / "profile"
        self.marker = self.root / "connected.json"
        self.lock = asyncio.Lock()
        self.pending = None
        self.challenge = {}
        self.failure = None
        self.turns = {}

    def account(self):
        try:
            data = json.loads(self.marker.read_text())
            if (
                self.profile.is_dir()
                and not self.profile.is_symlink()
                and isinstance(data["models"], list)
                and data["id"]
            ):
                return data
        except (OSError, ValueError, KeyError, TypeError):
            pass
        return None

    def _binary(self):
        binary = executable(self.service.state_dir, self.spec.cli)
        if not binary:
            raise SubscriptionError(
                f"未找到 {self.spec.name} 官方客户端，请安装后刷新。"
            )
        return binary

    async def spawn(self, login=False, region=None):
        args = self.spec.login if login else self.spec.agent
        if login and self.spec.cli == "kimi" and region == "global":
            args = (*args[:-1], region)
        if (
            self.root.parent.is_symlink()
            or self.root.is_symlink()
            or self.profile.is_symlink()
            or not self.profile.is_dir()
        ):
            raise SubscriptionError("订阅账号目录无效，请重新登录。")
        return await asyncio.create_subprocess_exec(
            self._binary(),
            *args,
            cwd=self.profile,
            env=environment(self.profile),
            stdin=asyncio.subprocess.DEVNULL if login else asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT if login else asyncio.subprocess.DEVNULL,
            start_new_session=os.name == "posix",
            limit=16 * 1024 * 1024,
        )

    async def catalog(self, identity):
        # Ask the client for its actual choices. No prompts and no static model fallbacks.
        async with Agent(self.spawn) as agent:
            probe = self.profile / "catalog"
            probe.mkdir(exist_ok=True, mode=0o700)
            await agent.open(probe.resolve())
            models = agent.models
            if self.spec.cli == "opencode":
                models = [x for x in models if x.startswith("opencode-go/")]
                if not models:
                    raise SubscriptionError(
                        "未找到 Go 套餐模型，请确认所选工作区订阅了 OpenCode Go。"
                    )
            if not models:
                raise SubscriptionError(
                    "客户端没有返回可用模型，请检查订阅并更新客户端。"
                )
        temp = self.marker.with_suffix(".tmp")
        temp.write_text(json.dumps({"id": identity, "models": models}))
        temp.replace(self.marker)

    async def _login(self, region):
        try:
            async with asyncio.timeout(600):
                process = await self.spawn(login=True, region=region)
                try:
                    output = b""
                    while chunk := await process.stdout.read(4096):
                        output = (output + chunk)[-16384:]
                        if b"\n" in output:
                            lines = output.rsplit(b"\n", 1)[0].decode("utf-8", "ignore")
                            self.challenge.update(challenge(self.spec, lines))
                    if await process.wait() != 0 or not self.challenge.get("authUrl"):
                        raise SubscriptionError(
                            f"{self.spec.name} 授权未完成，请检查网络或客户端版本后重试。"
                        )
                finally:
                    await stop_process(process)
                self.challenge = {}
                await self.catalog(uuid.uuid4().hex)
        except TimeoutError:
            self.failure = "登录超时，请重新授权。"
        except SubscriptionError as exc:
            self.failure = str(exc)
        except Exception:
            self.failure = f"无法启动 {self.spec.name} 或读取订阅模型，请检查客户端。"
        finally:
            self.challenge = {}

    async def cancel(self):
        if self.pending:
            self.pending.cancel()
            await asyncio.gather(self.pending, return_exceptions=True)
            self.pending = None
        self.challenge = {}
        self.failure = None

    async def _clear(self):
        self.marker.unlink(missing_ok=True)
        if self.profile.is_symlink():
            raise SubscriptionError("订阅目录无效。")
        if self.profile.exists():
            await asyncio.to_thread(shutil.rmtree, self.profile)

    async def manage(self, action, region=None):
        require_local_chat()
        async with self.lock:
            if self.root.is_symlink() or self.root.parent.is_symlink():
                raise SubscriptionError("订阅目录无效。")
            if action in ("logout", "start") and (
                self.turns
                or any(
                    self.service._threads.get(t, {}).get("provider") == self.provider
                    for t in self.service._starting_turns
                )
            ):
                raise SubscriptionError("请等待当前回复结束后再更改登录。")
            pending = self.pending and not self.pending.done()
            if action == "logout" or (action == "cancel" and pending):
                await self.cancel()
                await self._clear()
                return {"state": "disconnected"}
            if pending:
                return {"state": "pending", **self.challenge}
            account = self.account()
            if account:
                if action == "refresh":
                    await self.catalog(account["id"])
                    account = self.account()
                return {"state": "connected", "models": account["models"]}
            if action == "start":
                self._binary()
                self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
                await self._clear()
                self.profile.mkdir(mode=0o700)
                self.failure = None
                self.pending = asyncio.create_task(self._login(region))
                return {"state": "pending"}
            if self.failure:
                return {"state": "failed", "error": self.failure}
            if not executable(self.service.state_dir, self.spec.cli):
                return {
                    "state": "unavailable",
                    "error": f"未找到 {self.spec.name} 官方客户端，请安装后刷新。",
                }
            return {"state": "disconnected"}

    def validate(self, model, record=None):
        require_local_chat()
        account = self.account()
        if not account:
            raise SubscriptionError(f"请先在模型与 API 中登录 {self.spec.name}。")
        if record and record.get("subscriptionId") != account["id"]:
            raise SubscriptionError("登录已变化，请新建会话。")
        if model not in account["models"]:
            raise SubscriptionError("请选择已登录订阅账号的可用模型。")
        return account["id"]

    async def close(self):
        await self.cancel()
        tasks = list(self.turns.values())
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    async def start(self, record, text):
        from jw.file_mentions import resolve_file_mentions

        self.validate(record["model"], record)
        display, prompt, warnings = resolve_file_mentions(text, record["cwd"])
        turn = Turn(self, record)
        thread = record["threadId"]
        self.service._active_turns[thread] = turn.id
        self.service._append_event(thread, {"type": "turn.started", "turnId": turn.id})
        await turn.emit(
            "item/completed",
            item={
                "type": "userMessage",
                "id": uuid.uuid4().hex,
                "content": [{"type": "text", "text": display}],
            },
        )
        self.service._save_state()
        self.turns[thread] = asyncio.create_task(turn.run(prompt))
        return {
            "threadId": thread,
            "turnId": turn.id,
            "codexThreadId": record["codexThreadId"],
            "mentionWarnings": warnings,
        }

    async def interrupt(self, thread, turn_id=None):
        require_local_chat()
        task = self.turns.get(thread)
        active = self.service._active_turns.get(thread)
        if not task or (turn_id and turn_id != active):
            return {"threadId": thread, "interrupted": False}
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)
        # A task cancelled before its first instruction never enters its finally.
        if self.turns.get(thread) is task:
            self.turns.pop(thread)
            await self.service._handle_notification(
                "turn/completed",
                {
                    "threadId": self.service._threads[thread]["codexThreadId"],
                    "turn": {"id": active, "status": "interrupted"},
                },
            )
        return {"threadId": thread, "turnId": active, "interrupted": True}


class Turn:
    def __init__(self, account, record):
        self.account = account
        self.service = account.service
        self.record = record
        self.model = record["model"]
        self.id = uuid.uuid4().hex
        self.message_id = uuid.uuid4().hex
        self.content = []
        self.tools = {}

    async def emit(self, method, **payload):
        await self.service._handle_notification(
            method,
            {"threadId": self.record["codexThreadId"], "turnId": self.id, **payload},
        )

    async def permission(self, request):
        options = request.get("options", [])
        tool = request.get("toolCall") or {}
        once = next((o for o in options if o.get("kind") == "allow_once"), None)
        if once:
            result = await self.service._handle_server_request(
                None,
                "item/commandExecution/requestApproval",
                {
                    "threadId": self.record["codexThreadId"],
                    "turnId": self.id,
                    "command": str(tool.get("title") or tool.get("kind") or "订阅工具"),
                    "cwd": self.record["cwd"],
                    "reason": f"{self.account.spec.name} 请求执行一次工具操作",
                    "arguments": tool.get("rawInput", {}),
                },
            )
            if result.get("decision") == "accept":
                return {
                    "outcome": {"outcome": "selected", "optionId": once["optionId"]}
                }
        return {"outcome": {"outcome": "cancelled"}}

    async def update(self, update):
        kind = update.get("sessionUpdate")
        if kind == "agent_message_chunk":
            block = update.get("content") or {}
            delta = block.get("text")
            if block.get("type") == "text" and isinstance(delta, str) and delta:
                self.content.append(delta)
                await self.emit(
                    "item/agentMessage/delta", itemId=self.message_id, delta=delta
                )
        elif kind in ("tool_call", "tool_call_update") and update.get("toolCallId"):
            key = update["toolCallId"]
            item = self.tools.setdefault(
                key,
                {
                    "id": uuid.uuid4().hex,
                    "type": "mcpToolCall",
                    "server": self.account.spec.name,
                    "tool": update.get("title") or "工具",
                    "arguments": {},
                },
            )
            status = update.get("status", "in_progress")
            done = status in ("completed", "failed")
            item["status"] = status if done else "inProgress"
            await self.emit(
                "item/completed" if done else "item/started", item=dict(item)
            )

    async def run(self, prompt):
        result = {"id": self.id, "status": "completed"}
        try:
            async with Agent(self.account.spawn) as agent:
                await agent.open(
                    Path(self.record["cwd"]).resolve(),
                    self.record.get("agentSessionId"),
                )
                await agent.select(self.model)
                self.record["agentSessionId"] = agent.session
                self.service._save_state()
                response = await agent.prompt(prompt, self)
                reason = response.get("stopReason")
                if reason == "cancelled":
                    result["status"] = "interrupted"
                elif reason != "end_turn" or not (self.content or self.tools):
                    raise SubscriptionError(
                        "订阅客户端未完成回复，请检查模型权限或剩余额度。"
                    )
        except asyncio.CancelledError:
            result["status"] = "interrupted"
        except Exception as exc:
            message = (
                str(exc)
                if isinstance(exc, SubscriptionError)
                else "订阅客户端连接中断，请检查客户端和网络。"
            )
            result.update(status="failed", error={"message": message})
        finally:
            self.account.turns.pop(self.record["threadId"], None)
            if self.content:
                await self.emit(
                    "item/completed",
                    item={
                        "id": self.message_id,
                        "type": "agentMessage",
                        "text": "".join(self.content),
                    },
                )
            await self.emit("turn/completed", turn=result)
            self.service._save_state()
