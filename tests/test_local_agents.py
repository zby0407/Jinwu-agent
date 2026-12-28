"""Exercise the real local bridge and subprocess protocol without model calls."""

import asyncio
import os
from types import SimpleNamespace

import httpx
import pytest
from starlette.applications import Starlette

from jw.codex_runtime import local_agents as agents
from jw.codex_runtime.chatgpt import LOCAL_CHAT, SubscriptionError
from jw.http_api import codex_api

pytestmark = [
    pytest.mark.asyncio,
    pytest.mark.skipif(os.name != "posix", reason="POSIX PTY"),
]

FAKE = r"""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path

name=Path(sys.argv[0]).name
assert "OPENAI_API_KEY" not in os.environ and "GH_TOKEN" not in os.environ
assert Path.home().name==("go" if name=="opencode" else name)
if name=="claude" and "status" in sys.argv:
    print(json.dumps({"loggedIn":True,"authMethod":"claude.ai","email":"private"}))
    sys.exit()
if name=="claude":
    assert sys.stdin.isatty()
    print("official terminal",flush=True)
    print("received: "+input(),flush=True)
    sys.exit()
if name=="kimi" and sys.argv[1]=="provider":
    print("managed:kimi-code  type=kimi  models=1  source=oauth")
    sys.exit()
if name=="qwen":
    assert "qwen-subscription" in sys.argv
if name=="opencode":
    assert json.loads(os.environ["OPENCODE_CONFIG_CONTENT"])["enabled_providers"]==["opencode-go"]

def emit(**data):
    print(json.dumps(dict(jsonrpc="2.0",**data)),flush=True)
def config(model):
    return dict(configOptions=[dict(id="model",currentValue=model,options=[dict(value="opencode/zen"),dict(value="opencode-go/test")])])
def update(text):
    emit(method="session/update",params=dict(sessionId="s",update=dict(sessionUpdate="agent_message_chunk",content=dict(type="text",text=text))))
for line in sys.stdin:
    msg=json.loads(line)
    method=msg["method"]
    params=msg["params"]
    if method=="initialize":
        result={"protocolVersion":1}
    if method=="session/new":
        assert params["mcpServers"]==[] and params["cwd"]==os.getcwd()
        result=dict(sessionId="s",**config({"grok":"grok-build","qwen":"$runtime|qwen-subscription|test"}.get(name,"opencode/zen")))
    if method=="session/set_config_option":
        assert params["value"]=="opencode-go/test"
        result=config(params["value"])
    if method=="session/prompt":
        text=params["prompt"][0]["text"]
        if text=="error":
            emit(id=msg["id"],error=dict(code=429,message="private details"))
            continue
        update("first")
        emit(id=32,method="session/request_permission",params=dict(sessionId="s",toolCall=dict(title="write",rawInput={"path":"test"}),options=[dict(kind="allow_always",optionId="bad",name="always"),dict(kind="allow_once",optionId="once",name="once")]))
        answer=json.loads(sys.stdin.readline())
        if answer.get("method")=="session/cancel":sys.exit()
        outcome=answer["result"]["outcome"]
        assert outcome==({"outcome":"selected","optionId":"once"} if text=="yes" else {"outcome":"cancelled"})
        update("second")
        result={"stopReason":"end_turn"}
    emit(id=msg["id"],result=result)
"""


@pytest.fixture
def app(monkeypatch, tmp_path):
    for cmd in agents.COMMANDS.values():
        script = tmp_path / cmd[0]
        script.write_text(FAKE)
        script.chmod(0o700)
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("PATH", str(tmp_path) + ":" + os.environ["PATH"])
    monkeypatch.setenv("OPENAI_API_KEY", "forbidden")
    monkeypatch.setenv("GH_TOKEN", "forbidden")
    monkeypatch.setattr(
        codex_api, "codex_runtime_service", lambda: SimpleNamespace(state_dir=tmp_path)
    )
    (tmp_path / "chat-bridge").write_text("a" * 64)
    return Starlette(routes=codex_api.CODEX_ROUTES)


def client(app, peer="127.0.0.1"):
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, client=(peer, 1234)),
        base_url="http://localhost",
        headers={"x-jw-chat-bridge": "a" * 64},
    )


async def post(api, source, action, token=None, status=200, **kw):
    res = await api.post(
        "/api/codex/local-agent",
        json=dict(action=action, source=source, token=token, **kw),
    )
    assert res.status_code == status, res.text
    return res.json()


async def test_local_only(app):
    async with client(app, "192.0.2.44") as api:
        await post(api, "go", "status", status=403)
    async with client(app) as api:
        await post(api, "kimi", "open", status=409)
        await post(api, "shell", "open", confirmed=True, status=409)
        api.headers.clear()
        await post(api, "kimi", "open", confirmed=True, status=403)
    tok = LOCAL_CHAT.set(asyncio.current_task())
    try:
        with pytest.raises(SubscriptionError):
            await asyncio.create_task(
                agents.local_action({"action": "status", "source": "go"})
            )
    finally:
        LOCAL_CHAT.reset(tok)


async def until(api, source, token, kind):
    events = []
    async with asyncio.timeout(6):
        while not any(e["type"] == kind for e in events):
            events.extend((await post(api, source, "poll", token))["events"])
            assert kind == "error" or not any(e["type"] == "error" for e in events), (
                events
            )
    return events


@pytest.mark.parametrize("source", ["kimi", "copilot", "go", "qwen", "grok"])
async def test_turns(app, source):
    async with client(app) as api:
        result = await post(api, source, "open", confirmed=True)
        if source == "go":
            assert result["model"] == "opencode-go/test"
        token = result["token"]
        session = agents.sessions[token]
        try:
            await post(api, "claude", "input", token, text="a", status=409)
            await post(api, source, "prompt", token, text="/model", status=409)
            for text in ("yes", "no", "stop"):
                await post(api, source, "prompt", token, text=text)
                events = await until(api, source, token, "permission")
                assert events[0]["text"] == "first"
                key = events[-1]["key"]
                if text == "stop":
                    break
                await post(api, source, "approve", token, key=key, allow=text == "yes")
                await post(
                    api, source, "approve", token, key=key, allow=True, status=409
                )
                assert (await until(api, source, token, "done"))[0]["text"] == "second"
        finally:
            await post(api, source, "close", token)
        assert session.proc.returncode is not None
        await post(api, source, "poll", token, status=409)


async def test_safe_errors(app):
    async with client(app) as api:
        token = (await post(api, "go", "open", confirmed=True))["token"]
        await post(api, "go", "prompt", token, text="error")
        error = str(await until(api, "go", token, "error"))
        assert "额度" in error and "private" not in error
        await post(api, "go", "close", token)
    for source, model in [
        ("go", "opencode/zen"),
        ("qwen", "qwen-oauth"),
        ("grok", "other"),
    ]:
        with pytest.raises(agents.AgentError):
            agents.check_model(source, model)


async def test_direct_terminal(app):
    async with client(app) as api:
        token = (await post(api, "claude", "open", confirmed=True))["token"]
        try:
            assert "official terminal" in str(
                await until(api, "claude", token, "terminal")
            )
            await post(api, "claude", "resize", token, rows=22, cols=88)
            await post(api, "claude", "input", token, text="hello\r")
            assert "received: hello" in str(await until(api, "claude", token, "error"))
        finally:
            await post(api, "claude", "close", token)


async def test_account_status_never_returns_identity_or_providers(app):
    async with client(app) as api:
        agents.profile("claude").mkdir(parents=True)
        status = await post(api, "claude", "status")
        assert status == {"installed": True, "supported": True, "login": "oauth"}
        directory = agents.profile("copilot") / ".copilot"
        directory.mkdir(parents=True)
        (directory / "providers.json").write_text("{}")
        await post(api, "copilot", "open", confirmed=True, status=409)


async def test_no_persistent_grant_or_automatic_mode(app):
    async with client(app) as api:
        token = (await post(api, "go", "open", confirmed=True))["token"]
        session = agents.sessions[token]
        try:
            session.turn = 123
            writes = []
            session.write = lambda **kw: writes.append(kw)
            session.receive(
                {
                    "method": "session/request_permission",
                    "id": 8,
                    "params": {
                        "sessionId": "s",
                        "options": [{"kind": "allow_always", "optionId": "yes"}],
                    },
                }
            )
            assert writes == [
                {"id": 8, "result": {"outcome": {"outcome": "cancelled"}}}
            ]
            assert not session.pending
            with pytest.raises(agents.AgentError):
                session.receive(
                    {
                        "method": "session/update",
                        "params": {
                            "sessionId": "s",
                            "update": {
                                "sessionUpdate": "current_mode_update",
                                "currentModeId": "bypassPermissions",
                            },
                        },
                    }
                )
            session.touch(0.01)
            async with asyncio.timeout(3):
                await session.proc.wait()
            assert token not in agents.sessions
        finally:
            await agents.close_sessions()
