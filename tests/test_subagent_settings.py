"""Management, native execution, and project mentions share the same definitions."""

import json
import os
import tomllib
from unittest.mock import AsyncMock, Mock

import pytest
from starlette.applications import Starlette
from starlette.testclient import TestClient

from jw.codex_runtime import agent_settings as settings
from jw.codex_runtime import hook, mcp_bridge, project_experts
from jw.codex_runtime.jw_integrations import sync_jw_agents
from jw.codex_runtime.research_control import session_state
from jw.codex_runtime.service import CodexRuntimeService
from jw.http_api import codex_api

URL = "/api/codex/subagents"
AGENT = {"name": "统计顾问", "description": "检查样本统计", "prompt": "仅使用真实样本"}


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path))
    service = CodexRuntimeService(state_dir=tmp_path)
    monkeypatch.setattr(codex_api, "codex_runtime_service", lambda: service)
    monkeypatch.setattr(service.process, "healthy", AsyncMock(return_value=True))
    monkeypatch.setattr(service.process, "confirm_idle", AsyncMock())
    monkeypatch.setattr(service.process, "shutdown_owned_process", Mock())
    monkeypatch.setattr(service.chatgpt, "close", AsyncMock())
    with TestClient(Starlette(routes=codex_api.CODEX_ROUTES)) as client:
        yield client, service


def test_management_api_and_native_whitelist(api, tmp_path):
    client, service = api
    original = client.get(URL).json()
    assert len(original["agents"]) == len(settings.BUILTINS)
    assert len(original["mentions"]) == len(settings.BUILTINS)
    assert all(a["id"] != "scheduler" for a in original["agents"])
    create = {
        "revision": original["revision"],
        "action": "create",
        "changes": {
            **AGENT,
            "template": "research-agent",
            "tools": ["tavily_search"],
            "skills": [],
            "limit": 5,
            "effort": "low",
        },
    }
    result = client.post(URL, json=create)
    assert result.status_code == 200
    created = result.json()
    agent = created["agents"][-1]
    key = agent["id"]
    assert agent["name"] == "统计顾问" and not agent["builtin"]
    assert client.get(URL).json() == created
    assert client.get(URL + "/mentions").json() == {"mentions": created["mentions"]}
    assert created["mentions"][-1]["id"] == key
    service.process.confirm_idle.assert_awaited_once()
    service.process.shutdown_owned_process.assert_called_once()
    service.chatgpt.close.assert_awaited_once()
    assert client.post(URL, json=create).status_code == 409
    service.process.shutdown_owned_process.assert_called_once()

    home = tmp_path / "codex-home"
    metadata = sync_jw_agents(home)
    assert metadata["count"] == len(settings.BUILTINS) + 1
    assert metadata["roles"][key]["modelCallLimit"] == 5
    generated = home / "agents" / f"{key}.toml"
    role = tomllib.loads(generated.read_text(encoding="utf-8"))
    assert role["model_reasoning_effort"] == "low"
    assert role["developer_instructions"].startswith(AGENT["prompt"])
    spec = json.loads(mcp_bridge.jw_subagent_spec(key))
    assert [tool["name"] for tool in spec["tools"]] == ["tavily_search"]
    assert spec["skills"] == []
    assert any(
        a["name"] == key for a in json.loads(mcp_bridge.jw_subagents_list())["agents"]
    )

    def change(action, changes=None):
        revision = settings.read_settings(tmp_path)["revision"]
        response = client.post(
            URL,
            json={
                "revision": revision,
                "action": action,
                "id": key,
                "changes": changes,
            },
        )
        assert response.status_code == 200
        return response.json()

    personal = home / "agents" / "personal.toml"
    personal.write_text('# personal\nname = "personal"')
    changed = change("update", {"name": "统计", "mention": False, "tools": []})
    assert changed["mentions"] == original["mentions"]
    assert json.loads(mcp_bridge.jw_subagent_spec(key))["tools"] == []
    changed = change("update", {"template": ""})
    assert changed["agents"][-1]["restricted"]
    assert not changed["agents"][-1]["availableTools"]
    change("update", {"enabled": False})
    assert key not in sync_jw_agents(home)["agents"]
    assert not generated.exists() and personal.is_file()
    assert json.loads(mcp_bridge.jw_subagent_spec(key))["status"] == "error"
    change("update", {"enabled": True, "mention": True})
    assert key in sync_jw_agents(home)["agents"]
    deleted = change("delete")
    assert deleted["agents"] == original["agents"]
    assert sync_jw_agents(home)["count"] == len(settings.BUILTINS)
    assert not generated.exists() and personal.is_file()


def test_artist_tools_and_skill_follow_settings(api, tmp_path):
    client, _ = api
    roster = client.get(URL).json()
    artist = next(item for item in roster["agents"] if item["name"] == "Excelidraw")
    key = artist["id"]
    assert artist["tools"] == ["jw_whiteboard_read", "jw_whiteboard_edit"]
    assert artist["skills"] == ["/skills/excalidraw-whiteboard"]
    assert artist["restricted"] and not artist["canCopy"]
    assert not mcp_bridge._expert_wiki_access(
        "research-agent", "jw_whiteboard_edit", {}
    )
    home = tmp_path / "codex-home"
    role = home / "agents" / f"{key}.toml"
    sync_jw_agents(home)
    original = tomllib.loads(role.read_text(encoding="utf-8"))
    assert not original["features"]["shell_tool"]
    changed = client.post(
        URL,
        json={
            "revision": roster["revision"],
            "action": "update",
            "id": key,
            "changes": {"tools": ["jw_whiteboard_read"], "skills": []},
        },
    )
    assert changed.status_code == 200
    spec = json.loads(mcp_bridge.jw_subagent_spec(key))
    assert spec["direct_tools"] == ["jw_whiteboard_read"]
    assert spec["skills"] == []
    sync_jw_agents(home)
    assert (
        "excalidraw-whiteboard"
        not in tomllib.loads(role.read_text(encoding="utf-8"))["developer_instructions"]
    )


def test_manual_and_automatic_invitation_permissions_are_independent(api, tmp_path):
    client, _ = api
    row = client.get(URL).json()

    def update(**values):
        nonlocal row
        response = client.post(
            URL,
            json={
                "action": "update",
                "revision": row["revision"],
                "id": "research-agent",
                "changes": values,
            },
        )
        assert response.status_code == 200
        row = response.json()
        return next(a for a in row["agents"] if a["id"] == "research-agent")

    assert update(autoInvite=False)["autoInvite"] is False
    assert "文献" in [m["name"] for m in row["mentions"]]
    assert "文献" not in [
        m["name"]
        for m in settings.roster(settings.read_settings(tmp_path), automatic=True)
    ]
    assert update(mention=False, autoInvite=True)["autoInvite"]
    assert "文献" not in [m["name"] for m in row["mentions"]]
    assert "文献" in [
        m["name"]
        for m in settings.roster(settings.read_settings(tmp_path), automatic=True)
    ]


def test_builtin_reset_and_active_turn_guard(api, tmp_path):
    client, service = api
    before = client.get(URL).json()
    change = {
        "revision": "",
        "action": "update",
        "id": "planner-agent",
        "changes": {"prompt": "新的规划说明", "enabled": False},
    }
    service._active_turns["task"] = "turn"
    assert client.post(URL, json=change).status_code == 409
    assert not (tmp_path / "subagents.json").exists()
    service.process.shutdown_owned_process.assert_not_called()
    service._active_turns.clear()
    data = client.post(URL, json=change).json()
    assert data["agents"][0]["modified"]
    assert "规划" not in [m["name"] for m in data["mentions"]]
    assert "planner-agent" not in sync_jw_agents(tmp_path / "codex-home")["agents"]
    assert (
        hook._handle(
            {
                "hook_event_name": "PreToolUse",
                "cwd": str(tmp_path),
                "session_id": "native",
                "tool_name": "spawn_agent",
                "tool_input": {"agent_type": "planner-agent"},
            }
        )["hookSpecificOutput"]["permissionDecision"]
        == "deny"
    )
    change.update(revision=data["revision"], action="delete")
    assert client.post(URL, json=change).status_code == 400
    restored = client.post(URL, json={**change, "action": "reset"}).json()
    assert restored["agents"] == before["agents"]
    assert settings.read_settings(tmp_path)["agents"] == {}


@pytest.mark.parametrize(
    "invalid",
    [
        {"name": "../bad"},
        {"name": "规划"},
        {"template": "critic-agent"},
        {"template": "scheduler"},
        {"tools": ["shell"]},
        {"skills": ["/etc"]},
        {"enabled": "yes"},
        {"autoInvite": "yes"},
        {"limit": True},
        {"model": {"name": "a", "provider": "secret", "key": "k"}},
        {"prompt": "  "},
        {"_restrict_tools": False},
    ],
)
def test_reject_invalid_overrides(tmp_path, invalid):
    with pytest.raises(ValueError):
        settings.prepare_change(
            tmp_path,
            {"action": "create", "revision": "", "changes": {**AGENT, **invalid}},
        )
    assert not (tmp_path / "subagents.json").exists()


@pytest.mark.asyncio
async def test_custom_expert_is_bound_to_turn_and_does_not_attach_a_file(
    tmp_path, monkeypatch
):
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path))
    data = settings.prepare_change(
        tmp_path,
        {"action": "create", "revision": "", "changes": {**AGENT, "name": "Stats"}},
    )
    settings.commit_change(tmp_path, "", data)
    key = next(iter(data["agents"]))
    cwd = tmp_path / "projects/demo/runs/one"
    cwd.mkdir(parents=True)
    (cwd / "Stats").write_text("do not include")
    (cwd / "Stats.csv").write_text("sample,1")
    service = CodexRuntimeService(state_dir=tmp_path)
    client = AsyncMock()
    client.request.side_effect = [
        {"thread": {"id": "native"}, "modelProvider": "openai"},
        {"turn": {"id": "turn-1"}},
    ]
    monkeypatch.setattr(service, "_ensure_client", AsyncMock(return_value=client))
    result = await service.start_turn(
        "chat", "@Stats 核对 @Stats.csv", str(cwd), None, None, user_input=True
    )
    text = client.request.call_args.args[1]["input"][0]["text"]
    assert (
        not result["mentionWarnings"]
        and "sample,1" in text
        and "do not include" not in text
    )
    state = session_state(cwd, "native")
    assert state["experts"]["names"] == ["Stats"]
    payload = {"turn_id": "turn-1", "tool_use_id": "id"}
    assert key in project_experts.start_context(cwd, state, payload)
    args, denial = project_experts.prepare_spawn(
        cwd, state, payload, {"agent_type": key, "message": "检查"}
    )
    assert not denial and args["message"].startswith(
        f"JINWU_SPECIALIST:{key}\n课题专家 @Stats\n"
    )
    plan = {"queue": ["规划"], "roles": {"Stats": key}, "seen": ["规划"], "handoffs": 0}
    project_experts._finish(plan, "交接给 @独审", False)
    assert plan["queue"] == []


def test_agent_model_override_and_subscription_inheritance(tmp_path, monkeypatch):
    from jw.config import get_effective_config

    config = get_effective_config()
    monkeypatch.setattr(config, "provider", "openai")
    monkeypatch.setattr("jw.config.get_effective_config", lambda: config)
    data = settings.prepare_change(
        tmp_path,
        {
            "revision": "",
            "action": "update",
            "id": "research-agent",
            "changes": {
                "model": {"name": "test-model", "provider": "openai"},
                "mention": True,
                "effort": "medium",
            },
        },
    )
    settings.commit_change(tmp_path, "", data)
    assert settings.roster(data)[1]["name"] == "文献"
    api_home = tmp_path / "custom" / "codex-home"
    sync_jw_agents(api_home, state_dir=tmp_path)
    api_role = tomllib.loads(
        (api_home / "agents/research-agent.toml").read_text(encoding="utf-8")
    )
    assert api_role["model"] == "test-model"
    assert api_role["model_provider"] == "openai"
    chat_home = tmp_path / "chatgpt-home"
    sync_jw_agents(chat_home, inherit_model=True)
    chat_role = tomllib.loads(
        (chat_home / "agents/research-agent.toml").read_text(encoding="utf-8")
    )
    assert "model" not in chat_role and "model_provider" not in chat_role
    assert chat_role["model_reasoning_effort"] == "medium"


@pytest.mark.skipif(
    not os.getenv("JW_CODEX_BINARY"), reason="Requires a local Codex app-server"
)
@pytest.mark.asyncio
async def test_live_native_registration_after_save(
    tmp_path, monkeypatch, unused_tcp_port
):
    from jw.codex_runtime import process

    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "config"))
    monkeypatch.setenv("JW_CODEX_HOME", str(tmp_path / "api"))
    monkeypatch.setenv("JW_CODEX_APPSERVER_PORT", str(unused_tcp_port))
    monkeypatch.setattr(process, "sync_jw_hooks", lambda *_: None)
    monkeypatch.setattr(process, "jw_mcp_config_overrides", lambda **_: [])
    monkeypatch.setattr(process, "sync_user_mcp_servers", lambda *_: None)
    service = CodexRuntimeService(tmp_path / "state")

    async def roles():
        client = await service._ensure_client()
        info = await client.request("config/read", {"includeLayers": False})
        return info["config"]["agents"]

    try:
        registered = await roles()
        assert set(registered).intersection(settings.PROFILES) == set(settings.MODES)
        data = await service.update_subagents(
            {"action": "create", "revision": "", "changes": AGENT}
        )
        key = data["agents"][-1]["id"]
        assert (await roles())[key]["description"] == AGENT["description"]
        await service.update_subagents(
            {"action": "delete", "id": key, "revision": data["revision"]}
        )
        assert key not in await roles()
    finally:
        await service.restart_for_configuration()
