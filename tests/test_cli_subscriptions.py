"""Exercise real stdio framing with an offline vendor CLI double."""

import asyncio
import json
import sys
from dataclasses import replace
from unittest.mock import AsyncMock

import httpx
import pytest
from starlette.applications import Starlette

from jw.codex_runtime import subscriptions
from jw.codex_runtime.chatgpt import LOCAL_CHAT, SubscriptionError
from jw.codex_runtime.service import CodexRuntimeService, UnsupportedCodexModelError
from jw.http_api import codex_api

URLS = {
    "grok-sub": "https://auth.x.ai/device",
    "kimi-code-sub": "https://www.kimi.com/code/authorize?user_code=ABCD-1234",
    "opencode-go-sub": "https://opencode.ai/console/device",
    "copilot-sub": "https://github.com/login/device",
}

CLI = """
import sys, json, os, time
from pathlib import Path
home=Path.home()
assert os.environ['HOME']==str(home)
assert not any(k in os.environ for k in ['OPENAI_API_KEY','GH_TOKEN','KIMI_API_KEY','XAI_API_KEY','GITHUB_TOKEN','OPENCODE_API_KEY'])
if 'login' in sys.argv:
    print('Login: '+URL, flush=True)
    print('Enter code: ABCD-1234', flush=True)
    while not (home/'authorize').exists():
        time.sleep(0.01)
    print('private-token')
    sys.exit(0)

def send(value):
    print(json.dumps(dict(jsonrpc='2.0',**value)),flush=True)
def event(text):
    send(dict(method='session/update',params=dict(sessionId='native',update=dict(
        sessionUpdate='agent_message_chunk',content=dict(type='text',text=text)))))
def settings(current):
    return [dict(id="model",category="model",currentValue=current,
        options=[dict(value="opencode/free"),dict(value=MODEL)])]

for line in sys.stdin:
    req=json.loads(line)
    method=req['method']
    params=req['params']
    with (home/'calls').open('a') as calls:
        print(method,file=calls)
    if method=='initialize':
        result=dict(protocolVersion=1)
    elif method in ('session/new','session/load'):
        if method=='session/load':
            assert params['sessionId']=='native'
            event('not replayed')
        result=dict(sessionId='native',configOptions=settings('opencode/free'))
    elif method=='session/set_config_option':
        assert params['value']==MODEL
        result=dict(configOptions=settings(MODEL))
    elif method=='session/prompt':
        msg=params['prompt'][0]['text']
        if msg=='fail':
            send(dict(id=req['id'],error={'message':'quota private-token'}))
            continue
        if msg=='wait':
            time.sleep(10)
        if msg=='approve':
            send(dict(id=91,method='session/request_permission',params=dict(
                sessionId='native',toolCall=dict(title='inspect'),
                options=[dict(kind='allow_always',optionId='all'),dict(kind='allow_once',optionId='once')])))
            response=json.loads(next(sys.stdin))
            assert response['result']['outcome']['optionId']=='once'
        event("hello ")
        event("金乌")
        result=dict(stopReason='end_turn')
    else:
        raise ValueError(method)
    send(dict(id=req['id'],result=result))
"""


@pytest.fixture
def runtime(monkeypatch, tmp_path):
    for name in (
        "OPENAI_API_KEY",
        "GH_TOKEN",
        "KIMI_API_KEY",
        "XAI_API_KEY",
        "GITHUB_TOKEN",
        "OPENCODE_API_KEY",
    ):
        monkeypatch.setenv(name, "private-token")
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    service = CodexRuntimeService(tmp_path / "state")
    service.state_dir.mkdir(parents=True, exist_ok=True)
    service._ensure_client = AsyncMock(side_effect=AssertionError("API fallback"))
    service._schedule_workspace_git_checkpoint = lambda *_: None
    monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: service)
    # Use the active interpreter directly so the CLI double also runs on Windows.
    monkeypatch.setattr(subscriptions, "executable", lambda *_: sys.executable)
    for key, account in service.subscriptions.items():
        spec = account.spec
        script = tmp_path / f"{spec.cli}.py"
        script.write_text(
            f'URL={URLS[key]!r}\nMODEL="opencode-go/kimi-k3"\n' + CLI,
            encoding="utf-8",
        )
        account.spec = replace(
            spec, login=(str(script), *spec.login), agent=(str(script), *spec.agent)
        )
    return service


async def wait_until(check):
    async with asyncio.timeout(6):
        while not check():
            await asyncio.sleep(0.01)


@pytest.mark.asyncio
@pytest.mark.parametrize("provider", URLS)
async def test_login_send_resume_and_disconnect(runtime, tmp_path, provider):
    proof = "e" * 64
    (runtime.state_dir / "chat-bridge").write_text(proof)
    account = runtime.subscriptions[provider]
    route = f"/api/codex/subscriptions/{provider}"
    app = Starlette(routes=codex_api.CODEX_ROUTES)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost"
    ) as api:
        assert (await api.post(route, json={"action": "start"})).status_code == 403
        api.headers["x-jw-chat-bridge"] = proof

        async def manage(action):
            r = await api.post(route, json={"action": action})
            assert r.status_code == 200, r.text
            assert r.headers["cache-control"] == "no-store"
            assert "private-token" not in r.text
            return r.json()

        assert (await manage("status"))["state"] == "disconnected"
        await manage("start")
        await wait_until(lambda: account.challenge)
        assert (await manage("status")) == {
            "state": "pending",
            "authUrl": URLS[provider],
            "userCode": "ABCD-1234",
        }
        assert (await manage("cancel"))["state"] == "disconnected"
        await manage("start")
        (account.profile / "authorize").touch()
        await wait_until(lambda: account.pending.done())
        models = (await manage("status"))["models"]
        if provider == "opencode-go-sub":
            assert models == ["opencode-go/kimi-k3"]
        assert (await manage("refresh"))["models"] == models
        params = {
            "threadId": "jw1",
            "provider": provider,
            "model": models[-1],
            "cwd": str(tmp_path),
        }
        result = await api.post("/api/codex/threads", json=params)
        assert result.status_code == 200, result.text
        assert result.json()["thread"]["modelOverride"]["model_provider"] == provider
        for msg in ("first", "second", "fail", "approve", "wait"):
            response = await api.post("/api/codex/turns", json={**params, "text": msg})
            assert response.status_code == 200, response.text
            if msg == "approve":
                await wait_until(lambda: runtime._pending_approvals)
                res = await api.post(
                    "/api/codex/approvals",
                    json={
                        "approvalId": next(iter(runtime._pending_approvals)),
                        "decision": "accept",
                    },
                )
                assert res.status_code == 200
            if msg == "wait":
                assert (
                    await api.post(route, json={"action": "logout"})
                ).status_code == 409
                runtime._handle_connection_closed()
                assert "jw1" in runtime._active_turns
                res = await api.post("/api/codex/interrupt", json={"threadId": "jw1"})
                assert res.json()["interrupted"]
            await wait_until(lambda: "jw1" not in runtime._active_turns)
            completed = [
                e for e in runtime._events["jw1"] if e["type"] == "turn.completed"
            ][-1]
            assert completed["status"] == {"fail": "failed", "wait": "interrupted"}.get(
                msg, "completed"
            ), completed
        assert (account.profile / "calls").read_text().count("session/load") >= 3
        assert [
            m["content"] for m in runtime._messages["jw1"] if m["type"] == "ai"
        ] == ["hello 金乌"] * 3
        assert "private-token" not in json.dumps(runtime.snapshot("jw1"))
        assert (await manage("logout"))["state"] == "disconnected"
        assert not account.profile.exists()
        assert (
            await api.post("/api/codex/turns", json={**params, "text": "blocked"})
        ).status_code == 400
        runtime._ensure_client.assert_not_awaited()
        if runtime._save_task:
            await runtime._save_task


@pytest.mark.asyncio
async def test_existing_threads_cannot_cross_accounts(runtime, tmp_path):
    provider = "kimi-code-sub"
    account = runtime.subscriptions[provider]
    account.profile.mkdir(parents=True)
    account.marker.write_text(json.dumps({"id": "me", "models": ["kimi"]}))
    with pytest.raises(SubscriptionError):
        await runtime.ensure_thread("new", str(tmp_path), "kimi", provider)
    token = LOCAL_CHAT.set(asyncio.current_task())
    try:
        await runtime.ensure_thread("new", str(tmp_path), "kimi", provider)
        for other in ["chatgpt", "grok-sub", "openai"]:
            with pytest.raises(UnsupportedCodexModelError):
                await runtime.ensure_thread("new", str(tmp_path), "kimi", other)
        with pytest.raises(SubscriptionError):
            await runtime.ensure_thread("new", str(tmp_path), "unlisted", provider)
        account.marker.write_text(
            json.dumps({"id": "someone-else", "models": ["kimi"]})
        )
        with pytest.raises(SubscriptionError):
            await runtime.ensure_thread("new", str(tmp_path), "kimi", provider)
        if runtime._save_task:
            await runtime._save_task
    finally:
        LOCAL_CHAT.reset(token)


def test_challenge_rejects_untrusted_urls_and_private_codes():
    for link in [
        "https://auth.x.ai.invalid/device",
        "https://auth.x.ai@evil.com/device",
        "http://auth.x.ai/",
        "https://auth.x.ai/device?device_code=secret",
    ]:
        assert not subscriptions.challenge(subscriptions.PROVIDERS["grok-sub"], link)


@pytest.mark.asyncio
async def test_agent_model_protocol_variants(tmp_path):
    from jw.codex_runtime.acp import Agent

    agent = Agent(None)
    models = {
        "currentModelId": "grok-a",
        "availableModels": [{"modelId": "grok-a"}, {"modelId": "grok-b"}],
    }
    agent.call = AsyncMock(
        side_effect=[
            {"protocolVersion": 1, "_meta": {"modelState": models}},
            {"sessionId": "native"},
            {},
        ]
    )
    await agent.open(tmp_path)
    assert agent.models == ["grok-a", "grok-b"]
    await agent.select("grok-b")
    agent.call.assert_awaited_with(
        "session/set_model", {"sessionId": "native", "modelId": "grok-b"}
    )

    agent = Agent(None)
    agent.call = AsyncMock(
        side_effect=[
            {"protocolVersion": 1},
            {
                "configOptions": [
                    {
                        "category": "model",
                        "id": "selected-model",
                        "currentValue": "a",
                        "options": [
                            {
                                "group": "test",
                                "options": [{"value": "a"}, {"value": "b"}],
                            }
                        ],
                    }
                ]
            },
            {"configOptions": [{"id": "selected-model", "currentValue": "a"}]},
        ]
    )
    await agent.open(tmp_path, "native")
    assert agent.models == ["a", "b"]
    with pytest.raises(SubscriptionError, match="未确认"):
        await agent.select("b")


@pytest.mark.asyncio
async def test_go_login_rejects_only_free_or_metered_models(runtime, monkeypatch):
    account = runtime.subscriptions["opencode-go-sub"]
    account.profile.mkdir(parents=True)

    class FreeOnly:
        models = ["opencode/free", "other/opencode-go/paid", "opencode/paid"]

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def open(self, *args):
            pass

    monkeypatch.setattr(subscriptions, "Agent", lambda *_: FreeOnly())
    with pytest.raises(SubscriptionError, match="Go 套餐"):
        await account.catalog("account")
    assert not account.account()
