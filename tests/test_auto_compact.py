from unittest.mock import AsyncMock, Mock, call

import httpx
import pytest
from starlette.applications import Starlette

from jw.codex_runtime.client import CodexRpcError
from jw.codex_runtime.process import CodexAppServerError
from jw.codex_runtime.service import CodexRuntimeService
from jw.http_api import codex_api

URL = "/api/codex/auto-compact"


@pytest.fixture
async def runtime(tmp_path, monkeypatch):
    service = CodexRuntimeService(state_dir=tmp_path)
    service.process.confirm_idle = AsyncMock()
    service.process.shutdown_owned_process = Mock()
    service._loaded_codex_threads.add("existing")
    config = {"model_context_window": 272000, "mcp_servers": {"private": {}}}

    async def request(method, params):
        if method == "config/read":
            return {"config": config}
        assert service.configuring
        assert method == "config/value/write"
        assert params == {
            "keyPath": "model_auto_compact_token_limit",
            "mergeStrategy": "replace",
            "value": params["value"],
        }
        config[params["keyPath"]] = params["value"]
        return {"status": "ok"}

    client = AsyncMock()
    client.request.side_effect = request
    service.client = client
    service._ensure_client = AsyncMock(return_value=client)
    monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: service)
    transport = httpx.ASGITransport(app=Starlette(routes=codex_api.CODEX_ROUTES))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as http:
        yield http, service, client, config


async def test_limit_round_trip_reloads_sessions_without_changing_window(runtime):
    http, service, client, config = runtime
    initial = (await http.get(URL)).json()
    assert initial == {
        "tokenLimit": None,
        "minTokens": 32000,
        "maxTokens": 2000000,
        "bodyOnly": False,
    }
    result = await http.patch(URL, json={"tokenLimit": 64000})
    assert result.json() == {"tokenLimit": 64000}
    assert (await http.get(URL)).json() == {**initial, "tokenLimit": 64000}
    assert not service._loaded_codex_threads
    assert not service.configuring
    client.close.assert_awaited_once()
    service.process.shutdown_owned_process.assert_called_once()
    config["model_auto_compact_token_limit_scope"] = "body_after_prefix"
    assert (await http.patch(URL, json={"tokenLimit": None})).status_code == 200
    assert (await http.get(URL)).json() == {**initial, "bodyOnly": True}
    assert config["model_context_window"] == 272000


async def test_manual_compact_after_limit_change_resumes_existing_thread(
    runtime, tmp_path
):
    http, service, client, _ = runtime
    service._threads["jw"] = {
        "threadId": "jw",
        "codexThreadId": "existing",
        "cwd": str(tmp_path),
        "provider": "openai",
        "model": "gpt-5.5",
    }
    assert (await http.patch(URL, json={"tokenLimit": 64000})).status_code == 200
    client.request.side_effect = [{"modelProvider": "openai"}, {}]
    result = await http.post("/api/codex/compact", json={"threadId": "jw"})
    assert result.json()["started"]
    resume, compact = client.request.await_args_list[-2:]
    assert resume.args[0] == "thread/resume"
    assert resume.args[1]["threadId"] == "existing"
    assert compact == call("thread/compact/start", {"threadId": "existing"}, timeout=30)


async def test_manual_compact_never_replaces_missing_history(runtime, tmp_path):
    http, service, client, _ = runtime
    service._threads["jw"] = {"codexThreadId": "missing", "cwd": str(tmp_path)}
    client.request.side_effect = CodexRpcError({"message": "no rollout found"})
    result = await http.post("/api/codex/compact", json={"threadId": "jw"})
    assert result.status_code == 400
    assert service._threads["jw"]["codexThreadId"] == "missing"
    assert [c.args[0] for c in client.request.await_args_list] == ["thread/resume"]


@pytest.mark.parametrize("value", [True, False, "64000", 3.5, -1, 0, 31999, 2000001])
async def test_invalid_limit_never_changes_config(runtime, value):
    http, service, client, _ = runtime
    assert (await http.patch(URL, json={"tokenLimit": value})).status_code == 400
    assert (await http.patch(URL, json={})).status_code == 400
    client.request.assert_not_awaited()
    service.process.shutdown_owned_process.assert_not_called()


async def test_active_sessions_prevent_reconfiguration(runtime):
    http, service, client, _ = runtime
    service._active_turns["existing"] = "turn"
    assert (await http.patch(URL, json={"tokenLimit": 128000})).status_code == 409
    service._active_turns.clear()
    service.process.confirm_idle.side_effect = CodexAppServerError("busy")
    assert (await http.patch(URL, json={"tokenLimit": 128000})).status_code == 409
    assert not service.configuring
    client.request.assert_not_awaited()
    service.process.shutdown_owned_process.assert_not_called()


async def test_rpc_failure_does_not_expose_config_or_leave_runtime_locked(runtime):
    http, service, client, _ = runtime
    client.request.side_effect = CodexRpcError({"message": "private detail"})
    for response in (
        await http.get(URL),
        await http.patch(URL, json={"tokenLimit": 64000}),
    ):
        assert response.status_code == 503
        assert "private detail" not in response.text
    assert not service.configuring
    service.process.shutdown_owned_process.assert_not_called()
