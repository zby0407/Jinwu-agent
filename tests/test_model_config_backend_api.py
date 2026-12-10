import httpx
import pytest


@pytest.mark.asyncio
async def test_backend_model_config_status_is_secret_free(monkeypatch):
    import jw.desktop_setup as desktop_setup
    import jw.langgraph_dev.http as http_module

    monkeypatch.setattr(
        desktop_setup,
        "configuration_status",
        lambda: {
            "configured": True,
            "provider": "custom-openai",
            "model": "autoclaw-cn/zai_auto",
            "providers": [],
        },
    )
    transport = httpx.ASGITransport(app=http_module.app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.get("/api/model-config")

    assert response.status_code == 200
    assert response.json()["available"] is True
    assert response.json()["configured"] is True
    assert "apiKey" not in response.text
    assert "api_key" not in response.text


@pytest.mark.asyncio
async def test_backend_provider_models_endpoint_uses_saved_credentials_server_side(
    monkeypatch,
):
    import jw.desktop_setup as desktop_setup
    import jw.langgraph_dev.http as http_module

    seen = []

    def fake_models(payload):
        seen.append(payload)
        return {"provider": "custom-openai", "models": ["autoclaw-cn/zai_auto"]}

    monkeypatch.setattr(desktop_setup, "list_provider_models", fake_models)
    transport = httpx.ASGITransport(app=http_module.app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post(
            "/api/model-config/models", json={"provider": "custom-openai"}
        )

    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert response.json()["models"] == ["autoclaw-cn/zai_auto"]
    assert seen == [{"provider": "custom-openai"}]


@pytest.mark.asyncio
async def test_backend_model_config_save_does_not_require_desktop_bridge(monkeypatch):
    import jw.codex_runtime.service as codex_service_module
    import jw.desktop_setup as desktop_setup
    import jw.langgraph_dev.http as http_module

    seen = []

    class FakeService:
        def has_active_turns(self):
            return False

        async def restart_for_configuration(self):
            pass

    def fake_configure(payload):
        seen.append(payload)
        return {
            "configured": True,
            "provider": payload["provider"],
            "model": payload["model"],
            "configPath": "/tmp/config.yaml",
        }

    monkeypatch.setattr(desktop_setup, "configure_from_payload", fake_configure)
    monkeypatch.setattr(
        codex_service_module, "codex_runtime_service", lambda: FakeService()
    )
    transport = httpx.ASGITransport(app=http_module.app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post(
            "/api/model-config",
            json={
                "provider": "custom-openai",
                "model": "autoclaw-cn/zai_auto",
                "apiKey": "secret-test-key",
            },
        )

    assert response.status_code == 200
    assert response.json()["ok"] is True
    assert response.json()["configured"] is True
    assert seen[0]["apiKey"] == "secret-test-key"
    assert "secret-test-key" not in response.text


@pytest.mark.asyncio
async def test_backend_model_config_save_rejects_while_codex_turn_is_active(
    monkeypatch,
):
    import jw.codex_runtime.service as codex_service_module
    import jw.desktop_setup as desktop_setup
    import jw.langgraph_dev.http as http_module

    class FakeService:
        def has_active_turns(self):
            return True

        async def restart_for_configuration(self):
            raise AssertionError("must not restart while a turn is active")

    configured = []
    monkeypatch.setattr(
        codex_service_module, "codex_runtime_service", lambda: FakeService()
    )
    monkeypatch.setattr(
        desktop_setup,
        "configure_from_payload",
        lambda payload: configured.append(payload) or {"configured": True},
    )
    transport = httpx.ASGITransport(app=http_module.app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post(
            "/api/model-config",
            json={"provider": "custom-openai", "model": "autoclaw-cn/zai_auto"},
        )

    assert response.status_code == 409
    assert configured == []


@pytest.mark.asyncio
async def test_backend_model_config_save_recycles_inactive_codex_runtime(monkeypatch):
    import jw.codex_runtime.service as codex_service_module
    import jw.desktop_setup as desktop_setup
    import jw.langgraph_dev.http as http_module

    restarted = []

    class FakeService:
        def has_active_turns(self):
            return False

        async def restart_for_configuration(self):
            restarted.append(True)

    monkeypatch.setattr(
        codex_service_module, "codex_runtime_service", lambda: FakeService()
    )
    monkeypatch.setattr(
        desktop_setup,
        "configure_from_payload",
        lambda payload: {
            "configured": True,
            "provider": payload["provider"],
            "model": payload["model"],
        },
    )
    transport = httpx.ASGITransport(app=http_module.app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post(
            "/api/model-config",
            json={"provider": "custom-openai", "model": "autoclaw-cn/zai_auto"},
        )

    assert response.status_code == 200
    assert restarted == [True]
