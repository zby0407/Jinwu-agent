import os
import stat
import sys

import httpx
import pytest
import yaml


@pytest.fixture
def isolated_mcp_config(monkeypatch, tmp_path):
    path = tmp_path / "mcp.yaml"
    monkeypatch.setattr("jw.mcp.client.USER_MCP_CONFIG", path)
    monkeypatch.setattr("jw.mcp.client.USER_CONFIG_DIR", tmp_path)
    monkeypatch.setattr("shutil.which", lambda command: f"/usr/bin/{command}")
    monkeypatch.setattr(
        "jw.langgraph_dev.mcp_connections_api.shutil.which",
        lambda command: f"/usr/bin/{command}",
    )
    return path


@pytest.mark.asyncio
async def test_catalog_lists_curated_research_connections(isolated_mcp_config):
    from jw.langgraph_dev.http import app

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.get("/api/mcp/connections")

    assert response.status_code == 200
    payload = response.json()
    ids = {item["id"] for item in payload["catalog"]}
    assert {
        "arxiv",
        "crossref",
        "zotero",
        "nasa-ads",
        "nasa-cdaweb",
        "email-gmail",
        "email-outlook",
        "email-qq",
        "github",
        "tencent-meeting",
    } <= ids
    cdaweb = next(item for item in payload["catalog"] if item["id"] == "nasa-cdaweb")
    assert "mcp<2" in cdaweb["args"]
    assert all(item["installed"] is False for item in payload["catalog"])


@pytest.mark.asyncio
async def test_install_writes_secret_server_side_but_never_echoes_it(
    isolated_mcp_config, monkeypatch
):
    from jw.langgraph_dev import http as http_module

    monkeypatch.setattr(os, "environ", {**os.environ, "JW_AGENT_RUNTIME": "legacy"})
    transport = httpx.ASGITransport(app=http_module.app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post(
            "/api/mcp/connections",
            json={
                "catalogId": "nasa-ads",
                "env": {"SCIX_API_TOKEN": "secret-token-123"},
            },
        )
        assert response.status_code == 201
        assert "secret-token-123" not in response.text

        listing = await client.get("/api/mcp/connections")

    assert "secret-token-123" not in listing.text
    item = next(item for item in listing.json()["catalog"] if item["id"] == "nasa-ads")
    assert item["installed"] is True
    assert item["server"]["env"] == [
        {
            "name": "SCIX_API_TOKEN",
            "label": "SciX API Token",
            "secret": True,
            "required": True,
            "configured": True,
        }
    ]

    saved = yaml.safe_load(isolated_mcp_config.read_text())
    assert saved["nasa-ads"]["env"]["SCIX_API_TOKEN"] == "secret-token-123"
    if sys.platform != "win32":
        assert stat.S_IMODE(isolated_mcp_config.stat().st_mode) == 0o600


@pytest.mark.asyncio
async def test_update_disable_and_enable_connection(isolated_mcp_config, monkeypatch):
    from jw.langgraph_dev import http as http_module
    from jw.mcp.client import _build_connections

    monkeypatch.setattr(os, "environ", {**os.environ, "JW_AGENT_RUNTIME": "legacy"})
    transport = httpx.ASGITransport(app=http_module.app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        created = await client.post("/api/mcp/connections", json={"catalogId": "arxiv"})
        assert created.status_code == 201
        disabled = await client.put(
            "/api/mcp/connections/arxiv", json={"enabled": False}
        )
        assert disabled.status_code == 200
        assert disabled.json()["server"]["enabled"] is False
        assert _build_connections(yaml.safe_load(isolated_mcp_config.read_text())) == {}
        enabled = await client.put("/api/mcp/connections/arxiv", json={"enabled": True})
        assert enabled.status_code == 200
        assert enabled.json()["server"]["enabled"] is True


@pytest.mark.asyncio
async def test_missing_required_secret_is_rejected(isolated_mcp_config):
    from jw.langgraph_dev.http import app

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post(
            "/api/mcp/connections", json={"catalogId": "nasa-ads"}
        )

    assert response.status_code == 400
    assert "SCIX_API_TOKEN" in response.json()["error"]
    assert not isolated_mcp_config.exists()


@pytest.mark.asyncio
async def test_connection_test_reports_tools_without_credentials(
    isolated_mcp_config, monkeypatch
):
    from jw.langgraph_dev.http import app

    class Tool:
        name = "search_papers"

    async def fake_load(config):
        assert config["arxiv"]["transport"] == "stdio"
        return {"arxiv": [Tool()]}

    monkeypatch.setattr("jw.mcp.client._load_tools", fake_load)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        created = await client.post("/api/mcp/connections", json={"catalogId": "arxiv"})
        assert created.status_code == 201
        tested = await client.post("/api/mcp/connections/arxiv/test")

    assert tested.status_code == 200
    assert tested.json()["toolCount"] == 1
    assert tested.json()["tools"] == ["search_papers"]


@pytest.mark.asyncio
async def test_install_remote_header_secret_uses_template_and_never_echoes(
    isolated_mcp_config, monkeypatch
):
    from jw.langgraph_dev import http as http_module

    monkeypatch.setattr(os, "environ", {**os.environ, "JW_AGENT_RUNTIME": "legacy"})
    transport = httpx.ASGITransport(app=http_module.app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post(
            "/api/mcp/connections",
            json={
                "catalogId": "github",
                "headers": {"Authorization": "ghp_secret-token"},
            },
        )
        assert response.status_code == 201
        assert "ghp_secret-token" not in response.text
        assert "Bearer ghp_secret-token" not in response.text

        listing = await client.get("/api/mcp/connections")

    assert "ghp_secret-token" not in listing.text
    item = next(item for item in listing.json()["catalog"] if item["id"] == "github")
    assert item["installed"] is True
    assert item["server"]["headers"] == [
        {"name": "Authorization", "secret": True, "configured": True}
    ]

    saved = yaml.safe_load(isolated_mcp_config.read_text())
    assert saved["github"]["transport"] == "streamable_http"
    assert saved["github"]["url"] == "https://api.githubcopilot.com/mcp/"
    assert saved["github"]["headers"]["Authorization"] == "Bearer ghp_secret-token"
    if sys.platform != "win32":
        assert stat.S_IMODE(isolated_mcp_config.stat().st_mode) == 0o600


@pytest.mark.asyncio
async def test_missing_required_header_is_rejected(isolated_mcp_config):
    from jw.langgraph_dev.http import app

    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post(
            "/api/mcp/connections", json={"catalogId": "tencent-meeting"}
        )

    assert response.status_code == 400
    assert "Token" in response.json()["error"]
    assert not isolated_mcp_config.exists()


@pytest.mark.asyncio
async def test_email_install_merges_fixed_provider_env(
    isolated_mcp_config, monkeypatch
):
    from jw.langgraph_dev import http as http_module

    monkeypatch.setattr(os, "environ", {**os.environ, "JW_AGENT_RUNTIME": "legacy"})
    transport = httpx.ASGITransport(app=http_module.app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post(
            "/api/mcp/connections",
            json={
                "catalogId": "email-qq",
                "env": {"EMAIL_USER": "me@qq.com", "EMAIL_PASS": "auth-code-123"},
            },
        )
        assert response.status_code == 201
        assert "auth-code-123" not in response.text

    saved = yaml.safe_load(isolated_mcp_config.read_text())
    env = saved["email-qq"]["env"]
    assert env["IMAP_HOST"] == "imap.qq.com"
    assert env["SMTP_HOST"] == "smtp.qq.com"
    assert env["EMAIL_USER"] == "me@qq.com"
    assert env["EMAIL_PASS"] == "auth-code-123"
