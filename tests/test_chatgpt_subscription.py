import asyncio
import os
from unittest.mock import AsyncMock

import httpx
import pytest
from starlette.applications import Starlette

from jw.codex_runtime.chatgpt import (
    CHATGPT,
    LIMIT_REACHED,
    LOCAL_CHAT,
    LOGIN_REQUIRED,
    SubscriptionClient,
    SubscriptionError,
)
from jw.codex_runtime.service import CodexRuntimeService, UnsupportedCodexModelError
from jw.http_api import codex_api


class FakeCodex:
    def __init__(self):
        self.calls = []
        self.identity = None
        self.available = True
        self.provider = "openai"
        self.url = "https://auth.openai.com/oauth/authorize"
        self.config = {
            "model_provider": "openai",
            "cli_auth_credentials_store": "file",
            "forced_login_method": CHATGPT,
            "chatgpt_base_url": "https://chatgpt.com/backend-api/",
        }

    async def request(self, method, params=None, timeout=30):
        self.calls.append((method, params))
        if method == "config/read":
            return {"config": self.config}
        if method == "account/read":
            return {
                "account": {
                    "type": self.identity,
                    "email": "private@example.invalid",
                    "planType": "plus",
                    "workspaceName": "personal workspace",
                }
                if self.identity
                else None,
                "userId": "private-id",
            }
        if method == "account/login/start":
            assert params == {"type": "chatgpt"}
            return {"type": "chatgpt", "loginId": "private-id", "authUrl": self.url}
        if method == "account/login/cancel":
            assert params == {"loginId": "private-id"}
            return {"status": "canceled"}
        if method == "account/logout":
            self.identity = None
            return {}
        if method == "model/list":
            assert params["modelProvider"] == "openai"
            if params.get("cursor"):
                return {"data": [{"model": "test-b", "hidden": False}]}
            return {
                "data": [{"model": "hidden", "hidden": True}, {"model": "test-a"}],
                "nextCursor": "more",
            }
        if method == "account/rateLimits/read":
            return {
                "ordinaryUsageAllowed": self.available,
                "rateLimits": {"primary": {"resetsAt": 123}},
                "accountId": "private-id",
            }
        if method in ("thread/start", "thread/resume"):
            return {
                "thread": {"id": "native"},
                "modelProvider": self.provider,
                "model": params["model"],
            }
        if method == "turn/start":
            return {"turn": {"id": "paid-by-plan"}}
        raise AssertionError(method)

    async def close(self):
        pass


@pytest.fixture
def runtime(monkeypatch, tmp_path):
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.setenv("JW_CODEX_BINARY", "unused-test-binary")
    monkeypatch.setenv("JW_CODEX_HOME", str(tmp_path / "api"))
    monkeypatch.setenv("OPENAI_API_KEY", "dummy-api")
    monkeypatch.setenv("OPENAI_BASE_URL", "https://custom.invalid")
    monkeypatch.setenv("CODEX_ACCESS_TOKEN", "dummy-token")
    monkeypatch.setenv("JW_CUSTOM_OPENAI_API_KEY", "dummy-custom")
    monkeypatch.setenv("JW_CUSTOM_OPENAI_API_KEY_1", "dummy-named")
    service = CodexRuntimeService(tmp_path / "state")
    service.chatgpt.client = FakeCodex()
    service._ensure_client = AsyncMock(
        side_effect=AssertionError("API client must not be used")
    )
    monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: service)
    monkeypatch.setattr(
        "jw.codex_runtime.service.ensure_workspace_git", lambda *_: None
    )
    return service


def test_credentials_never_mix(runtime):
    client = SubscriptionClient(runtime.process.binary, runtime.state_dir)
    env = client._environment()
    assert env["CODEX_HOME"] != str(runtime.process.codex_home)
    assert not any(
        key.startswith(("OPENAI_", "CODEX_ACCESS", "JW_CUSTOM_")) for key in env
    )
    assert os.environ["OPENAI_API_KEY"] == "dummy-api"
    command = client._prepare()
    assert 'forced_login_method="chatgpt"' in command
    assert 'cli_auth_credentials_store="file"' in command
    assert any(
        "disabled_tools" in arg and "jw_subagent_start" in arg for arg in command
    )
    assert "--interactive-only" in (client.home / "hooks.json").read_text()
    assert not any(
        "model_providers." in arg or "custom.invalid" in arg for arg in command
    )
    assert not (client.home / "auth.json").exists()
    assert not (runtime.process.codex_home / "auth.json").exists()


@pytest.mark.asyncio
async def test_login_status_cancel_completion_restart_and_logout(runtime):
    session = runtime.chatgpt
    native = session.client
    proof = "a" * 64
    directory = runtime.state_dir
    directory.mkdir(parents=True, exist_ok=True)
    (directory / "chat-bridge").write_text(proof)
    app = Starlette(routes=codex_api.CODEX_ROUTES)
    url = "/api/codex/chatgpt"
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://localhost"
    ) as api:
        assert (await api.post(url, json={"action": "start"})).status_code == 403
        assert not native.calls
        api.headers["x-jw-chat-bridge"] = proof

        async def manage(action):
            response = await api.post(url, json={"action": action})
            assert response.headers["cache-control"] == "no-store"
            assert "private" not in response.text and "workspace" not in response.text
            if action != "start":
                assert "authUrl" not in response.text
            return response.json()

        assert await manage("status") == {"state": "disconnected"}
        assert (await manage("start"))["state"] == "pending"
        assert await manage("cancel") == {"state": "disconnected"}
        await manage("start")
        await session._notification(
            "account/login/completed", {"loginId": "stale", "success": False}
        )
        assert await manage("status") == {"state": "pending"}
        await session._notification(
            "account/login/completed",
            {"loginId": "private-id", "success": False, "error": "private"},
        )
        assert await manage("status") == {"state": "failed"}
        await manage("start")
        native.identity = CHATGPT
        await session._notification(
            "account/login/completed", {"loginId": "private-id", "success": True}
        )
        expected = {
            "state": "connected",
            "models": ["test-a", "test-b"],
            "available": True,
            "plan": "plus",
            "resetsAt": 123,
        }
        assert await manage("status") == expected
        runtime.chatgpt = type(session)(runtime)
        runtime.chatgpt.client = native
        assert await manage("status") == expected
        assert await manage("logout") == {"state": "disconnected"}
        assert native.identity is None
    remote = httpx.ASGITransport(app=app, client=("192.0.2.1", 10))
    async with httpx.AsyncClient(transport=remote, base_url="http://localhost") as api:
        for action in ("status", "start", "cancel", "logout"):
            response = await api.post(
                url,
                json={"action": action},
                headers={"x-jw-chat-bridge": proof, "x-forwarded-for": "127.0.0.1"},
            )
            assert response.status_code == 403


@pytest.mark.asyncio
async def test_turn_stays_on_chatgpt_and_resumes_without_api(
    runtime, tmp_path, monkeypatch
):
    native = runtime.chatgpt.client
    native.identity = CHATGPT
    cwd = tmp_path / "workspace"
    cwd.mkdir()
    token = LOCAL_CHAT.set(asyncio.current_task())
    try:
        record = await runtime.ensure_thread("local", str(cwd), "test-b", CHATGPT)
        assert record["modelOverride"] == {"model": "test-b", "model_provider": CHATGPT}
        restored = CodexRuntimeService(runtime.state_dir)
        restored._ensure_client = runtime._ensure_client
        restored.chatgpt.client = native
        runtime = restored
        monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: runtime)
        assert await codex_api._model_defaults({"threadId": "local"}) == (
            "test-b",
            CHATGPT,
        )
        result = await runtime.start_turn("local", "test", str(cwd), "test-b", CHATGPT)
        assert result["turnId"] == "paid-by-plan"
        calls = dict(native.calls)
        for name in ("thread/start", "thread/resume"):
            assert calls[name]["modelProvider"] == "openai"
            assert calls[name]["model"] == "test-b"
        assert calls["turn/start"]["threadId"] == "native"
        assert calls["turn/start"]["model"] == "test-b"
        assert "modelProvider" not in calls["turn/start"]
        assert calls["account/read"] == {"refreshToken": False}
        assert "dummy" not in str(native.calls)
        runtime._handle_connection_closed()
        assert "local" in runtime._active_turns
        runtime._handle_connection_closed(subscription=True)
        assert not runtime._active_turns
        with pytest.raises(UnsupportedCodexModelError):
            await runtime.ensure_thread("local", str(cwd), "test-a", "openai")
        with pytest.raises(UnsupportedCodexModelError):
            runtime.update_thread_metadata("local", {"modelOverride": None})
        native.identity = None
        with pytest.raises(SubscriptionError, match=LOGIN_REQUIRED):
            await runtime.start_turn("local", "test", str(cwd), "test-b", CHATGPT)
        assert sum(name == "turn/start" for name, _ in native.calls) == 1
        runtime._ensure_client.assert_not_called()
    finally:
        LOCAL_CHAT.reset(token)


@pytest.mark.asyncio
async def test_subscription_events_expose_only_safe_errors(runtime):
    runtime._threads["example"] = {"codexThreadId": "native", "provider": CHATGPT}
    for code, message in (("401", LOGIN_REQUIRED), ("429", LIMIT_REACHED)):
        await runtime.chatgpt._notification(
            "error",
            {
                "threadId": "native",
                "error": {"message": f"private {code}"},
            },
        )
        assert runtime._events["example"][-1]["payload"]["message"] == message
    assert "private" not in str(runtime._events)


@pytest.mark.asyncio
async def test_reject_background_wrong_account_wrong_provider_and_limit(
    runtime, tmp_path
):
    native = runtime.chatgpt.client
    args = ("local", str(tmp_path), "test-a", CHATGPT)
    with pytest.raises(SubscriptionError):
        await runtime.ensure_thread(*args)
    token = LOCAL_CHAT.set(asyncio.current_task())
    try:
        with pytest.raises(SubscriptionError):
            await asyncio.create_task(runtime.ensure_thread(*args))
        native.identity = "apiKey"
        with pytest.raises(SubscriptionError, match=LOGIN_REQUIRED):
            await runtime.ensure_thread(*args)
        native.identity = CHATGPT
        native.config["openai_base_url"] = "https://custom.invalid"
        with pytest.raises(SubscriptionError, match="官方"):
            await runtime.ensure_thread(*args)
        del native.config["openai_base_url"]
        native.available = False
        with pytest.raises(SubscriptionError, match=LIMIT_REACHED):
            await runtime.ensure_thread(*args)
        native.available = True
        with pytest.raises(SubscriptionError, match="不可用"):
            await runtime.ensure_thread(*args[:2], "hidden", CHATGPT)
        native.provider = "custom"
        with pytest.raises(UnsupportedCodexModelError):
            await runtime.ensure_thread(*args)
        assert "local" not in runtime._threads
        assert "turn/start" not in dict(native.calls)
        runtime._ensure_client.assert_not_called()
        native.identity = None
        native.url = "https://auth.openai.com.invalid/oauth/authorize"
        with pytest.raises(SubscriptionError):
            await runtime.chatgpt.manage("start")
    finally:
        LOCAL_CHAT.reset(token)
