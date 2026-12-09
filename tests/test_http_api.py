"""Shared host composition and legacy import compatibility."""

import asyncio
import importlib
import os
import subprocess
import sys
from types import ModuleType

import pytest

from jw.http_api import http


@pytest.mark.parametrize(
    "name",
    [
        "http",
        "runtime",
        "maintenance",
        "resource_monitor",
        "codex_api",
        "cron_api",
        "daily_papers_api",
        "data_sources_api",
        "knowledge_api",
        "literature_credentials_api",
        "mcp_connections_api",
        "scientific_data_interfaces_api",
        "solar_activity_api",
        "solar_live_api",
        "solarmonitor_api",
        "tasks_api",
        "thread_title_api",
        "workspace_git_api",
    ],
)
def test_legacy_import_preserves_module_identity(name):
    shared = importlib.import_module(f"jw.http_api.{name}")
    legacy = importlib.import_module(f"jw.langgraph_dev.{name}")

    assert legacy is shared


def test_file_mentions_import_preserves_module_identity():
    shared = importlib.import_module("jw.file_mentions")
    legacy = importlib.import_module("jw.cli.file_mentions")

    assert legacy is shared


def test_codex_server_composes_without_legacy_package():
    script = """
import importlib.abc
import sys

class BlockLegacy(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if fullname == 'jw.langgraph_dev' or fullname.startswith('jw.langgraph_dev.'):
            raise AssertionError(f'Legacy import attempted: {fullname}')

sys.meta_path.insert(0, BlockLegacy())

from starlette.testclient import TestClient
from jw.codex_runtime.server import create_app
from jw.http_api import data_sources_api, http

async def ready():
    return True

from jw.codex_runtime import service
from types import ModuleType, SimpleNamespace
service.codex_runtime_service = lambda: SimpleNamespace(ensure_ready=ready)

import asyncio
calls = []
memory = ModuleType('jw.memory.runtime')

async def start():
    calls.append('start')

async def stop():
    calls.append('stop')

async def dispatch():
    await asyncio.Event().wait()

memory.start_memory_maintenance = start
memory.stop_memory_maintenance = stop
sys.modules['jw.memory.runtime'] = memory
http.run_task_dispatcher = dispatch
http.update_scheduler_enabled = lambda: False
http.cron_scheduler_enabled = lambda: False

with TestClient(create_app()) as client:
    assert calls == ['start']
    assert client.get('/ok').text == 'ok'
    assert client.get('/info').json()['runtime'] == 'codex'
    assert client.get('/api/runtime-status').json()['canSend'] is True
    assert client.post('/api/runtime/retry').json()['ok'] is True
    assert client.get('/api/runtime/schema').json()['schema_version'] == 'jw.runtime.v1'
    assert client.post('/api/runtime/turns', json={'message': 'hi'}).status_code == 410
    origin = 'http://localhost:4716'
    response = client.options('/api/runtime-status', headers={
        'Origin': origin,
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'Content-Type',
    })
    assert response.status_code == 200
    assert response.headers['access-control-allow-origin'] == origin
assert calls == ['start', 'stop']
assert callable(data_sources_api._fetch_data_sources)
assert not any(name.startswith('jw.langgraph_dev') for name in sys.modules)
"""
    result = subprocess.run(
        [sys.executable, "-c", script],
        capture_output=True,
        text=True,
        timeout=60,
        env={**os.environ, "JW_AGENT_RUNTIME": "codex"},
    )

    assert result.returncode == 0, result.stdout + result.stderr


@pytest.fixture
def lifecycle(monkeypatch):
    calls = []
    memory = ModuleType("jw.memory.runtime")

    async def start():
        calls.append("memory.start")

    async def stop():
        calls.append("memory.stop")

    async def dispatch():
        calls.append("dispatch.start")
        try:
            await asyncio.Event().wait()
        finally:
            calls.append("dispatch.stop")

    memory.start_memory_maintenance = start
    memory.stop_memory_maintenance = stop
    monkeypatch.setitem(sys.modules, "jw.memory.runtime", memory)
    monkeypatch.setattr(http, "run_task_dispatcher", dispatch)
    monkeypatch.setattr(http, "update_scheduler_enabled", lambda: False)
    monkeypatch.setattr(http, "cron_scheduler_enabled", lambda: False)
    return calls, memory


@pytest.mark.parametrize("runtime", ["codex", "deepagents"])
async def test_shared_lifespan_starts_and_stops_once(monkeypatch, lifecycle, runtime):
    calls, _memory = lifecycle
    monkeypatch.setenv("JW_AGENT_RUNTIME", runtime)
    from jw.langgraph_dev import http_adapter

    async def warm():
        calls.append("legacy.warm")

    monkeypatch.setattr(http_adapter, "warm_main", warm)
    async with http.lifespan(None):
        await asyncio.sleep(0)
        assert calls[0] == "memory.start"
        assert "dispatch.start" in calls
        assert ("legacy.warm" in calls) == (runtime == "deepagents")

    assert calls.count("memory.start") == 1
    assert calls.count("memory.stop") == 1
    assert calls[-2:] == ["dispatch.stop", "memory.stop"]


@pytest.mark.parametrize("during_memory_start", [False, True])
async def test_lifespan_cleans_up_failed_startup(
    monkeypatch, lifecycle, during_memory_start
):
    calls, memory = lifecycle
    monkeypatch.setenv("JW_AGENT_RUNTIME", "codex")

    def fail():
        raise RuntimeError("startup failed")

    if during_memory_start:

        async def failed_start():
            calls.append("memory.start")
            fail()

        memory.start_memory_maintenance = failed_start
    else:
        monkeypatch.setattr(http, "update_scheduler_enabled", fail)

    with pytest.raises(RuntimeError, match="startup failed"):
        async with http.lifespan(None):
            pytest.fail("startup should have failed")

    assert calls[0] == "memory.start"
    assert calls[-1] == "memory.stop"
    assert calls.count("memory.stop") == 1
