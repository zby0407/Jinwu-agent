import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from mcp.shared.memory import create_connected_server_and_client_session

from jw.codex_runtime import mcp_bridge as bridge
from jw.codex_runtime import tool_menu as menu
from jw.codex_runtime.client import CodexAppServerClient, CodexRpcError
from jw.codex_runtime.research_control import save_scope, session_state
from jw.codex_runtime.service import CodexRuntimeService
from jw.codex_runtime.specialist_menu import native_tools
from jw.workspaces import ensure_thread_workspace


def test_dynamic_config_is_per_thread_and_reversible(monkeypatch):
    monkeypatch.delenv("JW_MCP_COMPAT_TOOLS", raising=False)
    monkeypatch.delenv("JW_MCP_STATIC_TOOLS", raising=False)
    kwargs = dict(bot=True, subscription=False, workspace="/workspace")
    a = menu.thread_tools(thread_id="a", **kwargs)
    b = menu.thread_tools(thread_id="b", **kwargs)
    assert a != b
    assert a["features.mcp_tool_list_changed"]
    assert not a["features.mcp_connection_sharing"]
    assert "jw_load_tools" in a["mcp_servers.jw.enabled_tools"]
    for key in ("JW_MCP_STATIC_TOOLS", "JW_MCP_COMPAT_TOOLS"):
        monkeypatch.setenv(key, "1")
        assert menu.thread_tools(thread_id="a", **kwargs) == menu.thread_tools(**kwargs)
        monkeypatch.delenv(key)


async def test_every_research_tool_reachable_without_management():
    raw = {t.name for t in await bridge.mcp.list_tools()}
    visible, groups = menu.turn_menu({}, bot=False, subscription=False)
    assert visible == {"jw_load_tools", *menu.RESEARCH}
    assert not set(menu.WORKER + menu.SWARM).intersection(
        visible.union(*groups.values())
    )
    selected, _ = menu.turn_menu({}, bot=False, subscription=False, references=True)
    assert selected == visible | {"jw_reference_read"}
    assert selected.union(*groups.values()) - {"jw_load_tools"} == (
        raw - set(menu.COMPAT + menu.MANAGEMENT + menu.WORKER + menu.SWARM)
    )
    bot, options = menu.turn_menu({}, bot=True, subscription=False)
    assert bot == {"jw_load_tools", *menu.BOT}
    selected, _ = menu.turn_menu({}, bot=True, subscription=False, references=True)
    assert selected == bot | {"jw_reference_read"}
    assert all(n.startswith("jw_bot_") for names in options.values() for n in names)


@pytest.mark.parametrize("bot", [False, True])
def test_only_authorized_swarm_steps_are_loadable(bot):
    def available(scope, subscription=False):
        initial, groups = menu.turn_menu(scope, bot=bot, subscription=subscription)
        return initial.union(*groups.values())

    scope = dict(mode="execute", swarm_action="plan", swarm_command=True)
    assert "jw_bot_swarm_propose" in available(scope)
    assert "jw_bot_swarm_launch" not in available(scope)
    launch = {**scope, "swarm_action": "launch"}
    assert "jw_bot_swarm_launch" in available(launch)
    assert "jw_bot_swarm_launch" not in available({**launch, "swarm_command": False})
    assert not available(launch, True).intersection(menu.SUBSCRIPTION_BLOCKED)
    notice = available({"mode": "notification", "swarm_id": "s"})
    assert "jw_bot_swarm_synthesize" in notice
    assert not notice.intersection(
        {"jw_bot_task_dispatch", "jw_bot_swarm_launch", "jw_bot_task_create"}
    )


def test_constrained_scopes_cannot_expand_into_general_tools():
    for scope, allowed in (
        ({"mode": "clarify"}, set()),
        ({"mode": "schedule"}, set()),
        ({"mode": "execute", "flare_investigate": True}, {"jw_flare_replay"}),
        (
            {"mode": "review"},
            {"jw_flare_table_audit", "jw_evidence_review", "jw_flare_replay"},
        ),
    ):
        initial, groups = menu.turn_menu(scope, bot=False, subscription=False)
        assert initial == {"jw_load_tools", *allowed} and not groups


def test_schedule_cannot_be_loaded_in_an_ordinary_bot_turn(tmp_path):
    from jw.bot.service import bot_thread_id
    from jw.codex_runtime.research_control import turn_scope

    thread = bot_thread_id(tmp_path)
    work = Path(ensure_thread_workspace(thread, tmp_path).workspace)
    scope = turn_scope(work, thread, "查看提醒", {}, user_input=True)
    initial, groups = menu.turn_menu(scope, bot=True, subscription=False)
    assert initial == {"jw_bot_schedule", "jw_load_tools"} and not groups
    initial, groups = menu.turn_menu({}, bot=True, subscription=False)
    assert "jw_bot_schedule" not in initial.union(*groups.values())


async def test_discovery_never_runs_a_target_and_resets_on_turn(tmp_path, monkeypatch):
    state = tmp_path / "runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state))
    server = bridge.SessionBridge("test")
    server.bind_menu("thread", str(tmp_path), False, False)
    server.add_tool(bridge._specialist_menu, name="jw_subagent_spec")
    calls = []

    @server.tool()
    def jw_solar_list_bookmarks() -> str:
        calls.append("bookmarks")
        return "ok"

    def bind(scope):
        save_scope(
            state,
            tmp_path,
            {**scope, "thread_id": "thread"} if scope else {},
            thread_id="thread",
            session_id="native",
        )

    async with create_connected_server_and_client_session(server) as client:

        async def load(group, native="native"):
            return await client.call_tool(
                "jw_load_tools", {"group": group}, meta={"threadId": native}
            )

        bind({})
        assert (await load("current", "unbound")).isError
        assert not (await load("current")).isError
        assert (await client.call_tool("jw_solar_list_bookmarks", {})).isError
        assert not (await load("solar")).isError
        assert "jw_solar_list_bookmarks" in {
            t.name for t in (await client.list_tools()).tools
        }
        assert not calls
        assert not (await client.call_tool("jw_solar_list_bookmarks", {})).isError
        assert calls == ["bookmarks"]
        await load("jw_bot_task_dispatch")
        assert "jw_bot_task_dispatch" not in server.visible
        spec = await client.call_tool("jw_subagent_spec", {"agent": "solar-data"})
        assert len(json.loads(spec.content[0].text)["tools"]) == 6
        assert "jw_specialist_tool_call" in server.visible
        bind({"mode": "execute", "dispatch_id": "d"})
        await load("current")
        assert set(menu.WORKER) <= server.visible
        assert "jw_solar_list_bookmarks" not in server.visible
        bind({"mode": "review"})
        await load("current")
        await load("worker")
        await load("solar")
        assert "jw_task_complete" not in server.visible
        assert "jw_solar_list_bookmarks" not in server.visible
        assert "jw_specialist_tool_call" not in server.visible


@pytest.mark.parametrize("agent", tuple(bridge.agent_settings.PROFILES))
def test_specialist_partitions_cover_exactly_the_public_contract(agent):
    def get(group):
        return json.loads(bridge.jw_subagent_spec(agent, group))

    first = get("start")
    assert len(first["tools"]) <= 7 and "system_prompt" not in first
    full = get("all")
    assert full["tools"] == native_tools(bridge._load_native_subagent_spec(agent))
    groups = [get(group) for group in first["groups"]]
    tools = [t for group in groups for t in group["tools"]]
    assert sorted(tools, key=lambda t: t["name"]) == sorted(
        full["tools"], key=lambda t: t["name"]
    )
    if tools:
        assert get(tools[-1]["name"])["tools"] == [tools[-1]]
    assert get("jw_bot_task_dispatch")["status"] == "error"


@pytest.mark.parametrize("can_refresh", [True, False])
async def test_host_binds_only_refreshable_sessions_on_open_resume_and_fork(
    tmp_path, monkeypatch, can_refresh
):
    monkeypatch.delenv("JW_MCP_COMPAT_TOOLS", raising=False)
    monkeypatch.delenv("JW_MCP_STATIC_TOOLS", raising=False)
    work = str(Path(ensure_thread_workspace("local", tmp_path).workspace))
    runtime = CodexRuntimeService(state_dir=tmp_path / "runtime")
    configs = {}

    async def request(method, params, **kwargs):
        configs[method] = params["config"]
        return {"thread": {"id": "fork" if method == "thread/fork" else "native"}}

    client = SimpleNamespace(request=request)
    if can_refresh:
        client.refresh_tool_menu = AsyncMock()
    monkeypatch.setattr(runtime, "_ensure_client", AsyncMock(return_value=client))
    await runtime.ensure_thread("local", work, None, None)
    runtime._loaded_codex_threads.clear()
    await runtime.ensure_thread("local", work, None, None)
    child = await runtime._create_fork_record("local", "turn", [])
    assert configs["thread/start"] == configs["thread/resume"]
    for method, thread_id in (
        ("thread/start", "local"),
        ("thread/fork", child["threadId"]),
    ):
        config = configs[method]
        assert config["default_permissions"] == "jw-local"
        binding = config.get("mcp_servers.jw.env.JW_MCP_MENU")
        if can_refresh:
            assert json.loads(binding) == [thread_id, work, False, False]
        else:
            assert binding is None and "features.mcp_tool_list_changed" not in config
    if runtime._save_task:
        await runtime._save_task


async def test_host_refresh_precedes_inference_and_sees_fresh_scope(
    tmp_path, monkeypatch
):
    state = tmp_path / "runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state))
    monkeypatch.delenv("JW_MCP_COMPAT_TOOLS", raising=False)
    monkeypatch.delenv("JW_MCP_STATIC_TOOLS", raising=False)
    work = Path(ensure_thread_workspace("local", tmp_path).workspace)
    runtime = CodexRuntimeService(state_dir=state)
    calls = []

    async def request(method, params, **kwargs):
        calls.append(method)
        if method == "thread/start":
            return {"thread": {"id": "native"}}
        if method == "mcpServer/tool/call":
            assert params["tool"] == "jw_load_tools"
            assert session_state(work, params["threadId"])["thread_id"] == "local"
            return {"isError": False}
        assert method == "turn/start"
        return {"turn": {"id": "turn"}}

    client = CodexAppServerClient("ws://unused", "")
    monkeypatch.setattr(client, "request", request)
    monkeypatch.setattr(runtime, "_ensure_client", AsyncMock(return_value=client))
    await runtime.start_turn("local", "查看资料", str(work), None, None)
    assert calls == ["thread/start", "mcpServer/tool/call", "turn/start"]
    failed = SimpleNamespace(request=AsyncMock(return_value={"isError": True}))
    with pytest.raises(CodexRpcError):
        await CodexAppServerClient.refresh_tool_menu(failed, "native")


def test_offline_replay_reports_visibility_not_execution(tmp_path):
    from scripts.replay_tool_menus import replay

    def event(kind, name=""):
        return {
            "event": kind,
            "payload": {
                "session_id": "s",
                "turn_id": "t",
                "transcript_path": str(tmp_path / "codex-home/sessions/s.jsonl"),
                "prompt": "private input",
                "tool_name": "mcp__jw__" + name,
                "tool_response": {"content": [{"text": '{"status":"error"}'}]},
            },
        }

    rows = [event("UserPromptSubmit")]
    rows.append(event("PostToolUse", "jw_unregistered"))
    for name in (
        "jw_memory_read",
        "jw_solar_get_user_dataset",
        "jw_solar_get_user_dataset",
        "jw_task_get",
    ):
        rows.append(event("PostToolUse", name))
    (tmp_path / "hook-events.jsonl").write_text("\n".join(map(json.dumps, rows)))
    result = replay(tmp_path)
    assert result["unregistered_receipts"] == 1
    assert result["receipts"] == result["historical_errors"] == 4
    assert result["initially_visible"] == 1
    assert result["reachable"] == 3
    assert result["simulated_group_loads"] == 1
    assert result["after_same_target_error"] == 1
    assert "private input" not in json.dumps(result)
