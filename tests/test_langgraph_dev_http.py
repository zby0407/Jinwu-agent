"""Smoke test for the /api/models route mounted via langgraph.json's
``http`` field. We test the FastAPI app directly — no need to spin up
langgraph dev.
"""

from __future__ import annotations

from unittest.mock import patch

import pytest

from starlette.testclient import TestClient

from jw.config import JWConfig
from jw.langgraph_dev.http import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def deepagents_runtime(monkeypatch):
    monkeypatch.setenv("JW_AGENT_RUNTIME", "deepagents")


def test_get_models_returns_entries_and_default():
    mock_cfg = JWConfig(model="claude-sonnet-4-6", provider="custom-anthropic")
    with patch("jw.langgraph_dev.http.get_effective_config", return_value=mock_cfg):
        resp = client.get("/api/models")
    assert resp.status_code == 200
    body = resp.json()
    assert "entries" in body
    assert "default" in body
    assert body["default"] == {
        "name": "claude-sonnet-4-6",
        "provider": "custom-anthropic",
    }
    assert isinstance(body["entries"], list)
    assert len(body["entries"]) > 0
    # Every entry has the three required keys
    for entry in body["entries"]:
        assert set(entry.keys()) == {"name", "model_id", "provider"}
        assert isinstance(entry["name"], str)
        assert entry["name"]
        assert isinstance(entry["model_id"], str)
        assert entry["model_id"]
        assert isinstance(entry["provider"], str)
        assert entry["provider"]


def test_entries_preserve_registry_order():
    """The picker uses position-in-list to rank providers per short name —
    the JSON must preserve the order returned by ``list_models_by_provider``.

    Stubs ``get_effective_config`` to keep the assertion focused on
    registry order rather than implicitly depending on the ambient
    deploy config.
    """
    from jw.llm.models import list_models_by_provider

    expected = [
        {"name": n, "model_id": m, "provider": p}
        for n, m, p in list_models_by_provider()
    ]
    mock_cfg = JWConfig()
    with patch("jw.langgraph_dev.http.get_effective_config", return_value=mock_cfg):
        resp = client.get("/api/models")
    assert resp.json()["entries"] == expected


def test_default_passes_through_arbitrary_config_pair():
    """If config.yaml names a (name, provider) pair that isn't in the
    registry (typo, retired model), still report it as default — the
    picker labels it as the active selection regardless.
    """
    mock_cfg = JWConfig(model="some-retired-name", provider="some-provider")
    with patch("jw.langgraph_dev.http.get_effective_config", return_value=mock_cfg):
        resp = client.get("/api/models")
    assert resp.json()["default"] == {
        "name": "some-retired-name",
        "provider": "some-provider",
    }


def test_ollama_models_appended_when_base_url_configured():
    """Mirrors the TUI ``/model`` picker: when ``ollama_base_url`` is set,
    locally-pulled Ollama models are appended after the static registry
    as ``provider: "ollama"`` entries.
    """
    mock_cfg = JWConfig(
        model="claude-sonnet-4-6",
        provider="custom-anthropic",
        ollama_base_url="http://localhost:11434",
    )

    async def fake_discover(_base_url, *, timeout):
        return ["llama3:8b", "mistral:7b"]

    with (
        patch(
            "jw.langgraph_dev.http.get_effective_config",
            return_value=mock_cfg,
        ),
        patch(
            "jw.llm.ollama_discovery.discover_ollama_models",
            new=fake_discover,
        ),
    ):
        body = client.get("/api/models").json()

    # Assert the response is the static registry followed by the discovered
    # Ollama suffix — robust to future static Ollama entries in the registry.
    from jw.llm.models import list_models_by_provider

    static_entries = [
        {"name": n, "model_id": m, "provider": p}
        for n, m, p in list_models_by_provider()
    ]
    discovered_entries = [
        {"name": "llama3:8b", "model_id": "llama3:8b", "provider": "ollama"},
        {"name": "mistral:7b", "model_id": "mistral:7b", "provider": "ollama"},
    ]
    assert body["entries"][: len(static_entries)] == static_entries
    assert body["entries"][len(static_entries) :] == discovered_entries
    # TUI's "Custom Ollama model…" sentinel is a widget-specific affordance —
    # it must not appear on the HTTP surface.
    assert not any(e["model_id"] == "__custom_ollama__" for e in body["entries"])


def test_ollama_discovery_skipped_when_base_url_absent():
    """No Ollama discovery should happen when ``ollama_base_url`` is unset —
    matches the ``/model`` picker's gating. The probe function should never
    be called in that case.
    """
    mock_cfg = JWConfig(model="claude-sonnet-4-6", provider="custom-anthropic")
    calls: list[str | None] = []

    async def spy_discover(base_url, *, timeout):
        calls.append(base_url)
        return []

    with (
        patch(
            "jw.langgraph_dev.http.get_effective_config",
            return_value=mock_cfg,
        ),
        patch(
            "jw.llm.ollama_discovery.discover_ollama_models",
            new=spy_discover,
        ),
    ):
        body = client.get("/api/models").json()

    assert calls == []
    # Response is exactly the static registry — no Ollama additions whatsoever.
    from jw.llm.models import list_models_by_provider

    assert body["entries"] == [
        {"name": n, "model_id": m, "provider": p}
        for n, m, p in list_models_by_provider()
    ]


def test_runtime_retry_initializes_codex_and_returns_status(monkeypatch):
    import jw.codex_runtime.service as codex_service_module

    status = {
        "version": 1,
        "backendReady": True,
        "canSend": True,
        "agent": {"state": "ready", "elapsedMs": 10},
        "maintenance": False,
        "elapsedMs": 20,
        "modelConnectivity": "untested",
    }
    calls = []

    class FakeService:
        async def ensure_ready(self):
            calls.append("ensure_ready")
            return True

    with (
        patch.object(
            codex_service_module,
            "codex_runtime_service",
            return_value=FakeService(),
        ),
        patch("jw.langgraph_dev.http.runtime_status", return_value=status),
    ):
        resp = client.post("/api/runtime/retry")

    assert calls == ["ensure_ready"]
    assert resp.status_code == 200
    assert resp.json() == {"ok": True, **status}
    assert resp.headers["cache-control"] == "no-store"


def test_runtime_retry_failure_stays_secret_free():
    import jw.codex_runtime.service as codex_service_module

    status = {
        "version": 1,
        "backendReady": True,
        "canSend": False,
        "agent": {
            "state": "failed",
            "errorType": "ValueError",
            "message": "智能体初始化失败，请检查 API 配置及后台日志。",
            "elapsedMs": 10,
        },
        "maintenance": False,
        "elapsedMs": 20,
        "modelConnectivity": "untested",
    }

    class FailingService:
        async def ensure_ready(self):
            return False

    with (
        patch.object(
            codex_service_module,
            "codex_runtime_service",
            return_value=FailingService(),
        ),
        patch("jw.langgraph_dev.http.runtime_status", return_value=status),
    ):
        resp = client.post("/api/runtime/retry")

    assert resp.status_code == 200
    body = resp.json()
    assert body == {"ok": False, **status}
    assert "secret-bearing" not in resp.text
