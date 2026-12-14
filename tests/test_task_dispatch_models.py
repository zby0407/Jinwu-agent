"""Task HTTP and bot MCP dispatch through the first Codex worker RPC."""

import json
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import httpx
import pytest
from mcp.shared.memory import create_connected_server_and_client_session
from starlette.applications import Starlette

from jw import config, desktop_setup
from jw.bot.service import bot_thread_id
from jw.codex_runtime import mcp_bridge
from jw.codex_runtime.jw_integrations import jw_mcp_config_overrides
from jw.codex_runtime.service import CodexRuntimeService
from jw.http_api import tasks_api
from jw.tasks.dispatch import Dispatcher, RuntimeAdapter
from jw.tasks.service import TaskService
from jw.workspaces import ensure_thread_workspace


def key():
    return str(uuid.uuid4())


def test_bot_reads_same_model_config_root(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    assert (
        "mcp_servers.jw.env.XDG_CONFIG_HOME=" + json.dumps(str(tmp_path.resolve()))
        in jw_mcp_config_overrides()
    )


@pytest.fixture
def worker(tmp_path, monkeypatch):
    root = tmp_path / "workspace"
    root.mkdir()
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path / "state"))
    monkeypatch.setenv("JW_CODEX_HOME", str(tmp_path / "codex"))
    monkeypatch.setattr(mcp_bridge, "WORKSPACE_ROOT", root)
    cfg = config.JWConfig(
        model="native/default",
        provider="custom-openai",
        custom_openai_base_url="https://models.invalid",
        custom_openai_api_key="test",
    )
    monkeypatch.setattr(config, "get_effective_config", lambda: cfg)
    monkeypatch.setattr(desktop_setup, "get_effective_config", lambda: cfg)
    monkeypatch.setattr(desktop_setup, "load_config", config.JWConfig)
    catalog = Mock(return_value=["native/chosen", "legacy", "native/alternate"])
    monkeypatch.setattr(desktop_setup, "_list_openai_compatible_models", catalog)
    runtime = CodexRuntimeService()
    existing = key()
    binding = ensure_thread_workspace(existing, root)
    runtime._threads[existing] = {
        "codexThreadId": "worker",
        "cwd": str(binding.workspace),
        "provider": cfg.provider,
        "model": cfg.model,
        "modelOverride": {
            "model": "native/preferred",
            "model_provider": "custom-openai",
        },
    }
    runtime._threads[bot_thread_id(root)] = {
        "codexThreadId": "bot",
        "kind": "bot",
        "modelOverride": {"model": "native/bot"},
    }
    runtime._save_state()
    calls = []

    async def request(method, params, timeout):
        calls.append((method, params))
        if method in {"thread/start", "thread/resume"}:
            return {
                "thread": {"id": params.get("threadId", "new-worker")},
                "modelProvider": params["modelProvider"],
            }
        assert method == "turn/start"
        return {"turn": {"id": key()}}

    monkeypatch.setattr(
        runtime,
        "_ensure_client",
        AsyncMock(return_value=SimpleNamespace(request=request)),
    )
    monkeypatch.setattr(RuntimeAdapter, "_codex", lambda self: runtime)
    service = TaskService(root)
    dispatcher = Dispatcher(service)
    monkeypatch.setattr(tasks_api, "get_dispatcher", AsyncMock(return_value=dispatcher))
    task = service.create({"title": "示例任务"}, key())["task"]
    return SimpleNamespace(
        service=service,
        task=task,
        cfg=cfg,
        runtime=runtime,
        calls=calls,
        existing=existing,
        catalog=catalog,
    )


@pytest.fixture
async def api():
    app = Starlette(routes=tasks_api.TASK_ROUTES)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        yield client


@pytest.mark.parametrize("source", ["http", "mcp"])
@pytest.mark.parametrize("existing", [True, False])
@pytest.mark.parametrize("explicit", [True, False])
async def test_dispatch_first_worker_turn(worker, api, source, existing, explicit):
    task_id = worker.task["id"]
    target = (
        {"kind": "existing", "thread_id": worker.existing}
        if existing
        else {"kind": "new"}
    )
    body = {"target": target, "expected_revision": worker.task["revision"]}
    if explicit:
        body.update(model="native/chosen", model_provider="custom-openai")
    mutation = key()
    if source == "http":
        path = f"/api/tasks/{task_id}/dispatch"
        headers = {"Idempotency-Key": mutation}
        response = await api.post(path, json=body, headers=headers)
        assert response.status_code == 202
        result = response.json()
        replay = await api.post(path, json=body, headers=headers)
        assert replay.json()["dispatch"]["id"] == result["dispatch"]["id"]
        conflict = await api.post(
            path, json={**body, "model": "native/alternate"}, headers=headers
        )
        assert conflict.status_code == 409
        assert conflict.json()["error"]["code"] == "idempotency_conflict"
    else:
        arguments = {**body, "mutation_id": mutation, "task_id": task_id}
        async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
            for _ in range(2):
                response = await client.call_tool(
                    "jw_bot_task_dispatch", arguments, meta={"threadId": "bot"}
                )
                result = json.loads(response.content[0].text)
                assert result["dispatch"]["state"] == "pending"
        assert not worker.calls
        await Dispatcher(TaskService(worker.service.base)).reconcile()
    assert len(worker.service.dispatches()) == 1
    latest = worker.service.get(task_id)["task"]["latest_dispatch"]
    assert latest["state"] == "running"
    if explicit:
        assert latest["model"] == result["dispatch"]["model"] == "native/chosen"
        assert latest["model_provider"] == "custom-openai"
    else:
        assert "model" not in latest and "model_provider" not in latest
        worker.catalog.assert_not_called()
    assert [method for method, _ in worker.calls] == [
        "thread/resume" if existing else "thread/start",
        "turn/start",
    ]
    expected = (
        "native/chosen"
        if explicit
        else ("native/preferred" if existing else "native/default")
    )
    for _, params in worker.calls:
        assert params["model"] == expected
        assert params["modelProvider"] == "custom"
    assert worker.calls[-1][1]["threadId"] == ("worker" if existing else "new-worker")
    assert (
        worker.runtime._threads[worker.existing]["modelOverride"]["model"]
        == "native/preferred"
    )
    assert (
        worker.runtime._threads[bot_thread_id(worker.service.base)]["modelOverride"][
            "model"
        ]
        == "native/bot"
    )
    assert worker.cfg.model == "native/default"


async def test_dispatch_catalog_and_invalid_models(worker, api):
    catalog = (await api.get("/api/tasks/dispatch-models")).json()
    assert catalog == {
        "model_provider": "custom-openai",
        "models": ["native/chosen", "native/alternate"],
    }
    task = worker.task
    body = {"target": {"kind": "new"}, "expected_revision": task["revision"]}
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
        for caller in ("worker", "bot"):
            response = await client.call_tool(
                "jw_bot_dispatch_models", {}, meta={"threadId": caller}
            )
            payload = json.loads(response.content[0].text)
            if caller == "bot":
                assert payload == catalog
            else:
                assert payload["error"]["code"] == "workspace_mismatch"
        response = await client.call_tool(
            "jw_bot_task_dispatch",
            {
                **body,
                "task_id": task["id"],
                "mutation_id": key(),
                "model": "native/missing",
            },
            meta={"threadId": "bot"},
        )
        assert (
            json.loads(response.content[0].text)["error"]["code"] == "model_unavailable"
        )
    for selection in (
        {"model": " "},
        {"model": None},
        {"model": 1},
        {"model_provider": "openai"},
        {"model": "native/chosen", "model_provider": "openai"},
        {"model": "legacy"},
        {"model": "native/missing"},
    ):
        response = await api.post(
            f"/api/tasks/{task['id']}/dispatch",
            json={**body, **selection},
            headers={"Idempotency-Key": key()},
        )
        assert response.status_code == 400
    worker.catalog.side_effect = desktop_setup.SetupError("private diagnostic")
    response = await api.get("/api/tasks/dispatch-models")
    assert response.status_code == 503 and "private diagnostic" not in response.text
    assert not worker.calls and not worker.service.dispatches()
    assert worker.service.get(task["id"])["task"] == task


async def test_queued_selection_disappears_then_redispatch_inherits(worker):
    task_id = worker.task["id"]
    dispatcher = Dispatcher(worker.service)
    body = {
        "target": {"kind": "new"},
        "expected_revision": worker.task["revision"],
        "model": "native/chosen",
    }
    mutation = key()
    queued = await dispatcher.dispatch(task_id, body, mutation)
    assert queued["dispatch"]["model_provider"] == "custom-openai"
    worker.catalog.return_value = ["native/alternate"]
    await dispatcher.reconcile()
    assert not worker.calls
    replay = await dispatcher.dispatch(task_id, body, mutation)
    assert replay["dispatch"]["state"] == "failed"
    assert replay["dispatch"]["error"]["code"] == "model_unavailable"
    assert replay["dispatch"]["model"] == "native/chosen"
    await dispatcher.dispatch(
        task_id,
        {"target": {"kind": "new"}, "expected_revision": replay["task"]["revision"]},
        key(),
    )
    await dispatcher.reconcile()
    assert worker.calls[-1][1]["model"] == "native/default"
    assert "model" not in worker.service.get(task_id)["task"]["latest_dispatch"]


async def test_cancel_while_rechecking_catalog_does_not_start_worker(worker):
    task_id = worker.task["id"]
    dispatcher = Dispatcher(worker.service)
    result = await dispatcher.dispatch(
        task_id,
        {
            "target": {"kind": "new"},
            "expected_revision": worker.task["revision"],
            "model": "native/chosen",
        },
        key(),
    )

    def cancel(*args):
        worker.service.mutate(
            task_id,
            "cancel",
            {"expected_revision": result["task"]["revision"], "reason": "stop"},
            key(),
        )
        return ["native/chosen"]

    worker.catalog.side_effect = cancel
    await dispatcher.reconcile()
    assert worker.service.get(task_id)["task"]["status"] == "canceled"
    assert not worker.calls
