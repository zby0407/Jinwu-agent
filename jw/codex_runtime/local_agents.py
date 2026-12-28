"""Interactive, ephemeral CLI sessions. No model registry or dispatcher entry."""

from __future__ import annotations

import asyncio
import codecs
import json
import os
import re
import secrets
import shutil
import signal
import tempfile
from asyncio.subprocess import DEVNULL, PIPE
from pathlib import Path

from .chatgpt import require_local_chat

COMMANDS = {
    "kimi": ("kimi", "acp"),
    "copilot": ("copilot", "--acp", "--stdio"),
    "qwen": (
        "qwen",
        "--acp",
        "--auth-type",
        "qwen-subscription",
        "--approval-mode",
        "default",
    ),
    "grok": ("grok", "agent", "stdio"),
    "go": ("opencode", "acp"),
    "claude": ("claude",),
}
EXPIRED = "会话已结束，请重新连接。"
LOGIN = "请先在专用目录完成官方订阅登录，再重新连接。"
FAILED = "客户端异常退出或协议不兼容，请检查版本、登录与网络。"


class AgentError(Exception):
    pass


def profile(source):
    return Path.home() / ".jw-subscriptions" / source


def environment(source):
    env = {
        "HOME": str(profile(source)),
        "PATH": os.environ["PATH"],
        "LANG": "en_US.UTF-8",
        "TERM": "xterm-256color",
    }
    if source == "go":
        env["OPENCODE_CONFIG_CONTENT"] = json.dumps(
            {
                "enabled_providers": ["opencode-go"],
                "permission": "ask",
                "autoupdate": False,
            }
        )
    return env


def current_model(result):
    for option in result.get("configOptions", []):
        if option.get("id") == "model":
            return option.get("currentValue", "")
    return (result.get("models") or {}).get("currentModelId", "")


def check_model(source, model):
    if source == "go" and not re.fullmatch(r"opencode-go/[A-Za-z0-9._-]+", model):
        raise AgentError("未确认 OpenCode Go 模型，已停止。请检查 Go 订阅与 /connect。")
    if source == "qwen" and not re.search(r"(^|[|(])qwen-subscription([|)]|$)", model):
        raise AgentError("未确认 Qwen 付费订阅通道，请升级 Qwen Code 并重新登录。")
    if source == "grok" and not re.match(r"^(?:xai/)?grok(?:-|$)", model, re.I):
        raise AgentError("请在 Grok Build 中选用第一方 grok 模型，再重新连接。")


async def login_state(source):
    """Use only published, non-secret status output. Never parse auth files."""
    commands = {
        "kimi": ("kimi", "provider", "list"),
        "claude": ("claude", "auth", "status"),
        "grok": ("grok", "whoami", "--format", "json"),
    }
    if source not in commands or not profile(source).is_dir():
        return "unknown"
    with tempfile.TemporaryDirectory(prefix="jw-status-") as cwd:
        probe = await asyncio.create_subprocess_exec(
            *commands[source],
            cwd=cwd,
            env=environment(source),
            stdout=PIPE,
            stderr=DEVNULL,
            stdin=DEVNULL,
            start_new_session=True,
        )
        try:
            async with asyncio.timeout(12):
                out, _ = await probe.communicate()
            if source == "kimi":
                # --json would include raw provider configuration. Use plain list.
                providers = out.split(b"\n\n")[0].strip().splitlines()
                if (
                    not probe.returncode
                    and len(providers) == 1
                    and providers[0].startswith(b"managed:kimi-code  ")
                    and providers[0].endswith(b"source=oauth")
                ):
                    return "oauth"
                return "unverified"
            data = json.loads(out)
            if source == "claude":
                if data.get("loggedIn") is True:
                    return "oauth" if data.get("authMethod") == "claude.ai" else "other"
                return "signedOut" if data.get("loggedIn") is False else "unknown"
            return {True: "signedIn", False: "signedOut"}.get(
                data.get("isAuthenticated"), "unknown"
            )
        except (TimeoutError, ValueError, AttributeError):
            return "unknown"
        finally:
            if probe.returncode is None:
                probe.kill()
                await probe.wait()


def check_mode(mode):
    if re.search("yolo|auto|bypass|accept.?edits|full.?access", mode, re.I):
        raise AgentError("请在官方客户端关闭自动批准后重试。")


class Session:
    def __init__(self, source):
        self.source = source
        self.token = secrets.token_urlsafe()
        self.events = asyncio.Queue(maxsize=512)
        self.pending = {}
        self.sid = None
        self.turn = None
        self.seq = 0
        self.proc = self.master = self.worker = self.timer = None
        self.directory = tempfile.TemporaryDirectory(prefix="jw-chat-")
        self.cwd = self.directory.name

    def touch(self, seconds=45):
        if self.timer:
            self.timer.cancel()
        self.timer = asyncio.get_running_loop().call_later(seconds, self.expire)

    def expire(self):
        if sessions.pop(self.token, None):
            asyncio.create_task(self.close())

    def terminate(self):
        if self.proc.returncode is None:
            try:
                os.killpg(self.proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass

    async def close(self):
        sessions.pop(self.token, None)
        if self.timer:
            self.timer.cancel()
        if self.worker:
            self.worker.cancel()
            await asyncio.gather(self.worker, return_exceptions=True)
        if self.master is not None:
            os.close(self.master)
            self.master = None
        if self.proc:
            self.terminate()
            # Drain pending stdio, including a full pipe after a burst of updates.
            await self.proc.communicate()
        self.directory.cleanup()

    async def start(self):
        source = self.source
        profile(source).mkdir(parents=True, mode=0o700, exist_ok=True)
        command = COMMANDS[source]
        opts = dict(cwd=self.cwd, env=environment(source), start_new_session=True)
        if source == "claude":
            import pty
            import termios

            self.master, slave = pty.openpty()
            try:
                termios.tcsetwinsize(slave, (26, 90))
                os.set_blocking(self.master, False)
                self.proc = await asyncio.create_subprocess_exec(
                    *command, stdin=slave, stdout=slave, stderr=slave, **opts
                )
            finally:
                os.close(slave)
            self.worker = asyncio.create_task(self.run())
            return {"terminal": True}
        if (
            source == "copilot"
            and (profile(source) / ".copilot/providers.json").exists()
        ):
            raise AgentError(
                "专用目录存在自定义 Copilot 提供商，请使用仅含订阅的配置。"
            )
        if source == "kimi":
            if await login_state(source) != "oauth":
                raise AgentError(
                    "请只用 kimi login 登录 Kimi Code，不能混用自定义或 API 提供商。"
                )
        self.proc = await asyncio.create_subprocess_exec(
            *command,
            stdin=PIPE,
            stdout=PIPE,
            stderr=DEVNULL,
            limit=4 * 1024 * 1024,
            **opts,
        )
        init = await self.request(
            "initialize",
            {
                "protocolVersion": 1,
                "clientCapabilities": {},
                "clientInfo": {"name": "jw", "version": "1"},
            },
        )
        if init.get("protocolVersion") != 1:
            raise AgentError(FAILED)
        result = await self.request("session/new", {"cwd": self.cwd, "mcpServers": []})
        self.sid = result["sessionId"]
        if not isinstance(self.sid, str) or not self.sid:
            raise AgentError(FAILED)
        mode = (result.get("modes") or {}).get("currentModeId", "")
        check_mode(mode)
        for option in result.get("configOptions", []):
            if option.get("id") == "mode":
                check_mode(option.get("currentValue", ""))
        model = current_model(result)
        if source == "go":
            options = next(
                (
                    x["options"]
                    for x in result.get("configOptions", [])
                    if x["id"] == "model"
                ),
                [],
            )
            models = [
                x["value"]
                for x in options
                if x.get("value", "").startswith("opencode-go/")
            ]
            if not models:
                raise AgentError(
                    "没有可用的 Go 模型。请在官方 /connect 登录并检查 Go 权益。"
                )
            selected = model if model in models else models[0]
            check_model(source, selected)
            confirmed = await self.request(
                "session/set_config_option",
                {"sessionId": self.sid, "configId": "model", "value": selected},
            )
            model = current_model(confirmed)
            if model != selected:
                raise AgentError("Go 模型切换未确认，已停止。")
        check_model(source, model)
        self.worker = asyncio.create_task(self.run())
        return {"model": model}

    def write(self, **fields):
        self.proc.stdin.write(
            (json.dumps({"jsonrpc": "2.0", **fields}) + "\n").encode()
        )

    def send(self, method, params):
        self.seq += 1
        self.write(id=self.seq, method=method, params=params)
        return self.seq

    async def read(self):
        line = await self.proc.stdout.readline()
        if not line:
            raise AgentError(FAILED)
        return json.loads(line)

    async def request(self, method, params):
        expected = self.send(method, params)
        while True:
            msg = await self.read()
            if "method" in msg:
                self.receive(msg)
            elif msg.get("id") == expected:
                return self.result(msg)

    @staticmethod
    def result(msg):
        if "error" in msg:
            error = msg["error"]
            if error.get("code") == -32000 or re.search(
                "401|auth|login", str(error), re.I
            ):
                raise AgentError(LOGIN)
            if re.search("429|quota|limit|credit", str(error), re.I):
                raise AgentError("额度不足或请求受限，请检查官方用量。")
            raise AgentError("官方客户端拒绝请求，请检查账号、模型权限和网络。")
        return msg["result"]

    def emit(self, kind, **data):
        self.events.put_nowait({"type": kind, **data})

    def receive(self, msg):
        params = msg.get("params", {})
        method = msg.get("method")
        ours = self.sid and params.get("sessionId") == self.sid
        if method == "session/request_permission" and "id" in msg:
            options = [
                o for o in params.get("options", []) if o["kind"] == "allow_once"
            ]
            if (
                not ours
                or self.turn is None
                or len(options) != 1
                or len(self.pending) >= 16
            ):
                self.write(id=msg["id"], result={"outcome": {"outcome": "cancelled"}})
                return
            key = secrets.token_urlsafe()
            self.pending[key] = (msg["id"], options[0]["optionId"])
            tool = params["toolCall"]
            self.emit(
                "permission",
                key=key,
                title=tool.get("title") or "工具调用",
                detail=json.dumps(
                    tool.get("rawInput", tool.get("locations", [])), ensure_ascii=False
                ),
                option=options[0]["name"],
            )
        elif method and "id" in msg:
            self.write(id=msg["id"], error={"code": -32601, "message": "Unsupported"})
        elif ours and method == "session/update":
            u = params["update"]
            kind = u["sessionUpdate"]
            if kind == "current_mode_update":
                check_mode(u["currentModeId"])
            if kind == "config_option_update":
                for option in u["configOptions"]:
                    if option.get("id") == "mode":
                        check_mode(option.get("currentValue", ""))
                    if option.get("id") == "model":
                        check_model(self.source, option.get("currentValue", ""))
            if self.turn is None:
                return
            if kind == "agent_message_chunk" and u["content"]["type"] == "text":
                self.emit("text", text=u["content"]["text"])
            elif kind == "tool_call":
                self.emit("tool", text=u.get("title", "工具调用"))
        elif not method and self.turn is not None and msg.get("id") == self.turn:
            self.turn = None
            self.pending.clear()
            self.emit("done", reason=self.result(msg)["stopReason"])

    async def run(self):
        try:
            if self.master is not None:
                await self.terminal()
            else:
                while True:
                    self.receive(await self.read())
        except Exception as exc:
            self.terminate()
            self.pending.clear()
            self.turn = None
            await self.events.put(
                {
                    "type": "error",
                    "text": str(exc) if isinstance(exc, AgentError) else FAILED,
                }
            )

    async def terminal(self):
        decoder = codecs.getincrementaldecoder("utf8")("replace")
        loop = asyncio.get_running_loop()
        ready = asyncio.Event()
        while True:
            loop.add_reader(self.master, ready.set)
            try:
                await ready.wait()
            finally:
                loop.remove_reader(self.master)
            ready.clear()
            try:
                data = os.read(self.master, 16384)
            except OSError:
                data = b""
            if not data:
                self.emit("error", text="Claude Code 已退出，请检查终端提示。")
                return
            await self.events.put({"type": "terminal", "text": decoder.decode(data)})

    async def handle(self, action, body):
        if action == "poll":
            self.touch()
            try:
                first = await asyncio.wait_for(self.events.get(), 5)
            except TimeoutError:
                return {"events": []}
            return {
                "events": [first]
                + [
                    self.events.get_nowait()
                    for _ in range(min(31, self.events.qsize()))
                ]
            }
        if self.worker.done() or self.proc.returncode is not None:
            raise AgentError(EXPIRED)
        value = body.get("text")
        if self.master is not None:
            if action == "resize":
                import termios

                rows, cols = body.get("rows"), body.get("cols")
                if (
                    isinstance(rows, int)
                    and isinstance(cols, int)
                    and 2 <= rows <= 500
                    and 10 <= cols <= 500
                ):
                    termios.tcsetwinsize(self.master, (rows, cols))
                    return {}
            if action == "input" and isinstance(value, str) and 0 < len(value) <= 4096:
                data = value.encode()
                if os.write(self.master, data) != len(data):
                    raise AgentError("输入过长，请关闭并重新连接。")
                return {}
        elif (
            action == "prompt"
            and isinstance(value, str)
            and 0 < len(value.strip()) <= 32000
            and self.turn is None
        ):
            if value.lstrip().startswith(("/", "!")):
                raise AgentError("订阅对话只支持普通文本，请在官方终端修改配置。")
            self.turn = self.send(
                "session/prompt",
                {"sessionId": self.sid, "prompt": [{"type": "text", "text": value}]},
            )
            return {}
        elif (
            action == "approve"
            and isinstance(body.get("key"), str)
            and body["key"] in self.pending
        ):
            rpc_id, option = self.pending.pop(body["key"])
            outcome = (
                {"outcome": "selected", "optionId": option}
                if body.get("allow") is True
                else {"outcome": "cancelled"}
            )
            self.write(id=rpc_id, result={"outcome": outcome})
            return {}
        raise AgentError("无效操作、对话仍在进行或审批已过期。")


sessions: dict[str, Session] = {}


async def close_sessions():
    await asyncio.gather(
        *(s.close() for s in list(sessions.values())), return_exceptions=True
    )


async def local_action(body):
    require_local_chat()
    action = body.get("action")
    source = body.get("source")
    if not isinstance(source, str) or source not in COMMANDS:
        raise AgentError("未知订阅来源。")
    installed = bool(shutil.which(COMMANDS[source][0]))
    if action == "status":
        return {
            "installed": installed,
            "supported": os.name == "posix",
            "login": await login_state(source)
            if installed and os.name == "posix"
            else "unknown",
        }
    if action == "open":
        if os.name != "posix" or not installed or body.get("confirmed") is not True:
            raise AgentError("请先安装客户端，并确认订阅和计费设置。")
        if len(sessions) >= 6:
            raise AgentError("请先关闭不用的订阅窗口。")
        session = Session(source)
        sessions[session.token] = session
        try:
            async with asyncio.timeout(45):
                info = await session.start()
            session.touch()
            return {"token": session.token, **info}
        except BaseException:
            await session.close()
            raise
    token = body.get("token")
    session = sessions.get(token) if isinstance(token, str) else None
    if not session or session.source != source:
        raise AgentError(EXPIRED)
    if action == "close":
        if session.turn is not None and session.proc.returncode is None:
            try:
                session.write(
                    method="session/cancel", params={"sessionId": session.sid}
                )
                await asyncio.wait_for(session.proc.stdin.drain(), 0.3)
            except (TimeoutError, OSError):
                pass
        await session.close()
        return {}
    return await session.handle(action, body)
