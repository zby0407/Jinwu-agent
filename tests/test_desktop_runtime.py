"""Desktop startup and diagnostics regressions; no live model requests."""

import json
import subprocess
import sys
from types import SimpleNamespace

import pytest
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.responses import JSONResponse
from starlette.routing import Route
from starlette.testclient import TestClient

from jw.http_api import runtime
from jw.http_api.maintenance import (
    DesktopMaintenanceMiddleware,
    desktop_maintenance,
)
from jw.provider_diagnostics import diagnose_provider_error


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    monkeypatch.setattr(runtime, "maintenance", False)
    monkeypatch.setattr(runtime, "run_requests", 0)
    monkeypatch.setenv("JW_AGENT_RUNTIME", "deepagents")


@pytest.mark.parametrize("runtime_env", [None, "codex", "deepagents"])
def test_codex_readiness_and_maintenance_ignore_retired_runtime_env(
    monkeypatch, runtime_env
):
    if runtime_env is None:
        monkeypatch.delenv("JW_AGENT_RUNTIME", raising=False)
    else:
        monkeypatch.setenv("JW_AGENT_RUNTIME", runtime_env)

    status = runtime.runtime_status()
    assert status["agentRuntime"] == "codex"
    assert status["backendReady"] is True
    assert status["agent"]["state"] == "ready"
    assert status["canSend"] is True

    monkeypatch.setattr(runtime, "maintenance", True)
    status = runtime.runtime_status()
    assert status["maintenance"] is True
    assert status["canSend"] is False


def test_codex_server_import_does_not_import_models():
    script = """
import sys
import jw.desktop_setup
import jw.codex_runtime.server
assert 'jw.agent' not in sys.modules
assert 'jw.config.onboard.wizard' not in sys.modules
assert 'langchain' not in sys.modules
assert 'deepagents' not in sys.modules
assert 'langgraph' not in sys.modules
"""
    subprocess.run(
        [sys.executable, "-c", script], check=True, capture_output=True, timeout=15
    )


def test_desktop_launcher_accepts_lowercase_log_level_and_cleans_child(
    tmp_path, monkeypatch
):
    import jw.config
    import jw.codex_runtime.host as host
    from jw import desktop_server
    from jw.config import JWConfig

    monkeypatch.chdir(tmp_path)
    child = SimpleNamespace(poll=lambda: 0, returncode=0)
    stopped = []
    monkeypatch.setattr(
        jw.config, "get_effective_config", lambda: JWConfig(log_level="warning")
    )
    monkeypatch.setattr(jw.config, "apply_config_to_env", lambda _cfg: None)
    monkeypatch.setattr(host, "start_codex_runtime_server", lambda **_kw: child)
    monkeypatch.setattr(host, "stop_codex_runtime_server", stopped.append)
    assert desktop_server.main(["--workdir", str(tmp_path), "--port", "6174"]) == 1
    assert stopped == [child]


@pytest.mark.parametrize(
    ("name", "status", "text", "code", "retry"),
    [
        ("ProxyError", None, "proxy down", "PROXY_CONNECT", True),
        ("SSLEOFError", None, "tls", "TLS_HANDSHAKE", True),
        ("ReadTimeout", None, "timeout", "TIMEOUT", True),
        ("HTTPError", 401, "key", "AUTH", False),
        ("HTTPError", 403, "permission", "AUTH", False),
        ("HTTPError", 429, "quota", "QUOTA", False),
        ("HTTPError", 404, "model", "MODEL_UNAVAILABLE", False),
        ("ConnectError", None, "offline", "CONNECTION", True),
        ("RuntimeError", None, "other", "UNKNOWN", False),
    ],
)
def test_diagnostics_are_stable_and_secret_free(name, status, text, code, retry):
    exc = type(name, (Exception,), {"status_code": status})(text + " synthetic-key")
    outer = RuntimeError("synthetic-key")
    outer.__cause__ = exc
    info = diagnose_provider_error(outer, "direct")
    assert (info["code"], info["retryable"], info["route"]) == (code, retry, "direct")
    assert "synthetic-key" not in json.dumps(info)
    assert "直连可达" not in info["message"]


def test_maintenance_drains_creation_and_allows_existing_run_reads(monkeypatch):
    monkeypatch.setenv("JW_DESKTOP_CONTROL_TOKEN", "isolated-test-token")

    async def run(request):
        return JSONResponse({"inFlight": runtime.run_requests})

    app = Starlette(
        middleware=[Middleware(DesktopMaintenanceMiddleware)],
        routes=[
            Route("/api/desktop-maintenance", desktop_maintenance, methods=["POST"]),
            Route("/threads/t/runs", run, methods=["POST", "GET"]),
        ],
    )
    client = TestClient(app)
    assert client.post("/threads/t/runs").json()["inFlight"] == 1
    assert runtime.run_requests == 0
    headers = {"x-jw-desktop-token": "isolated-test-token"}
    assert (
        client.post(
            "/api/desktop-maintenance", headers=headers, json={"enabled": True}
        ).json()["inFlight"]
        == 0
    )
    assert client.post("/threads/t/runs").status_code == 503
    assert client.get("/threads/t/runs").status_code == 200
    client.post("/api/desktop-maintenance", headers=headers, json={"enabled": False})
    assert client.post("/threads/t/runs").status_code == 200
