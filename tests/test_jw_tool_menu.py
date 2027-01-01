import json
from pathlib import Path
from uuid import uuid4

import pytest
from mcp.shared.memory import create_connected_server_and_client_session

from jw import solar_collections
from jw.bot.service import WAKE_MARKER, bot_actor, bot_thread_id
from jw.bot.swarm import survey_swarm
from jw.codex_runtime import hook, mcp_bridge as bridge, tool_menu as menu
from jw.codex_runtime.jw_integrations import jw_mcp_config_overrides
from jw.codex_runtime.research_control import save_scope, turn_scope
from jw.codex_runtime.service import CodexRuntimeService
from jw.codex_runtime.specialist_menu import PRESETS, native_tools, resolve_tool
from jw.tasks.service import TaskService
from jw.tools import get_builtin_tool_registry, get_main_agent_tools
from jw.workspaces import ensure_thread_workspace


@pytest.mark.parametrize("compat", [False, True])
@pytest.mark.parametrize("subscription", [False, True])
async def test_effective_catalog(monkeypatch, compat, subscription):
    monkeypatch.setenv("JW_MCP_COMPAT_TOOLS", str(int(compat)))
    raw = {tool.name for tool in await bridge.mcp.list_tools()}
    cli = jw_mcp_config_overrides(subscription=subscription)
    key = "mcp_servers.jw.disabled_tools"
    (disabled,) = [
        json.loads(v.split("=", 1)[1]) for v in cli if v.startswith(key + "=")
    ]
    hidden = set() if compat else set(menu.COMPAT)
    if subscription:
        hidden.update(menu.SUBSCRIPTION_BLOCKED)
    assert set(disabled) == hidden <= raw
    agent = menu.thread_tools(bot=False, subscription=subscription)
    bot = menu.thread_tools(bot=True, subscription=subscription)
    agent_visible = raw - set(agent[key])
    bot_visible = set(bot["mcp_servers.jw.enabled_tools"]) - set(disabled)
    assert agent_visible == raw - hidden - set(menu.MANAGEMENT)
    assert bot_visible == {n for n in raw - hidden if n.startswith("jw_bot_")} | {
        "jw_reference_read"
    }
    assert set(menu.RESEARCH + menu.WORKER) <= agent_visible
    assert (
        agent_visible & bot_visible
        == (set(menu.SWARM) | {"jw_bot_swarm_status", "jw_reference_read"}) - hidden
    )


def test_turn_menu_is_not_a_grant():
    assert len(menu.preferred_tools({})) == 8
    assert len(menu.preferred_tools({}, bot=True)) == 7
    assert "jw_bot_dispatch_models" in menu.preferred_tools(
        {}, bot=True, prompt="指定模型"
    )
    assert "jw_bot_conversations" in menu.preferred_tools(
        {}, bot=True, prompt="派回原会话"
    )
    assert not menu.preferred_tools({"mode": "clarify"})
    assert not set(menu.WORKER) & set(
        menu.preferred_tools({"mode": "review", "dispatch_id": "d"})
    )
    assert (
        menu.preferred_tools({"mode": "execute", "dispatch_id": "d"})[:3] == menu.WORKER
    )
    assert menu.preferred_tools({}, agent="scientific-data") == menu.SPECIALIST
    assert menu.preferred_tools({}, live=True) == ("jw_flare_forecast_24h",)
    assert menu.preferred_tools({"mode": "schedule"}, bot=True) == ("jw_bot_schedule",)
    assert not menu.preferred_tools({"mode": "schedule"})
    assert menu.preferred_tools({"flare_investigate": True}) == ("jw_flare_replay",)
    for bot in (True, False):
        scope = {"mode": "execute", "swarm_action": "plan", "swarm_command": True}
        plan = menu.preferred_tools(scope, bot=bot)
        assert "jw_bot_swarm_propose" in plan and "jw_bot_swarm_launch" not in plan
        launch = menu.preferred_tools({**scope, "swarm_action": "launch"}, bot=bot)
        assert launch == ("jw_bot_swarms", "jw_bot_swarm_launch")
        notice = menu.preferred_tools({"mode": "notification"}, bot=bot)
        assert (
            "jw_bot_task_dispatch" not in notice and "jw_bot_swarm_launch" not in notice
        )
        assert "jw_bot_swarm_survey" not in menu.preferred_tools(
            {}, bot=bot, prompt="/swarm 先审核"
        )


async def test_session_role_preserves_workspace_permissions(monkeypatch, tmp_path):
    state = tmp_path / "state"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state))
    runtime = CodexRuntimeService(state_dir=state)
    bot = bot_thread_id(tmp_path)
    binding = ensure_thread_workspace(bot, tmp_path)
    workspace = Path(binding.workspace)
    calls = []

    class Client:
        async def request(self, method, params, **kwargs):
            calls.append((method, params))
            return {"thread": {"id": "native"}}

    async def client():
        return Client()

    monkeypatch.setattr(runtime, "_ensure_client", client)
    await runtime.ensure_thread(bot, str(workspace), None, None)
    runtime._loaded_codex_threads.clear()
    await runtime.ensure_thread(bot, str(workspace), None, None)
    assert [m for m, _ in calls] == ["thread/start", "thread/resume"]
    for _, params in calls:
        config = params["config"]
        assert config["default_permissions"] == "jw-local"
        assert not config["permissions"]["jw-local"]["network"]["enabled"]
        assert set(menu.BOT) <= set(config["mcp_servers.jw.enabled_tools"])
    save_scope(state, workspace, {}, thread_id=bot, session_id="native")
    context = hook._context(
        {"cwd": str(workspace), "session_id": "native"}, prompt="查看任务"
    )
    assert "、".join(menu.BOT) in context and "jw_bot_swarm_launch" not in context
    for notice in ({}, {"kind": "swarm_settled", "swarm_id": str(uuid4())}):
        prompt = WAKE_MARKER + json.dumps(notice)
        scope = turn_scope(workspace, bot, prompt, {})
        save_scope(state, workspace, scope, session_id="native")
        context = hook._context(
            {"cwd": str(workspace), "session_id": "native"}, prompt=prompt
        )
        assert (
            "jw_bot_task_dispatch" not in context
            and "jw_bot_task_create" not in context
        )
        assert ("jw_bot_swarm_synthesize" in context) == bool(notice)
        assert "执行中默认静默" in context and "需要用户决策" in context
        assert ("以上操作不逐步播报" in context) == bool(notice)


async def test_combined_task_and_swarm_queries_keep_caller_checks(
    tmp_path, monkeypatch
):
    monkeypatch.setattr(bridge, "WORKSPACE_ROOT", str(tmp_path))
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path / "runtime"))
    service = TaskService(tmp_path)
    runtime = CodexRuntimeService(state_dir=tmp_path / "runtime")
    runtime._threads[bot_thread_id(tmp_path)] = {"codexThreadId": "native-bot"}
    runtime._threads["worker"] = {"codexThreadId": "native-worker"}
    runtime._save_state()
    task = service.create({"title": "menu-test"}, str(uuid4()))["task"]
    swarm = survey_swarm(
        service,
        {"goal": "offline plan", "allow_network": False, "include_kb": False},
        actor=bot_actor(tmp_path),
        store_factory=lambda: None,
    )["swarm"]
    async with create_connected_server_and_client_session(bridge.mcp) as client:

        async def call(name, args, native="native-bot"):
            result = await client.call_tool(name, args, meta={"threadId": native})
            return json.loads(result.content[0].text)

        for query, detail, key, row in (
            ("jw_bot_tasks", "jw_bot_task", "task_id", task),
            ("jw_bot_swarms", "jw_bot_swarm_status", "swarm_id", swarm),
        ):
            args = {key: row["id"]}
            result = await call(query, args)
            assert "error" not in result and result == await call(detail, args)
            assert len((await call(query, {"limit": 1}))["items"]) == 1
            for bad in ("", "bad", str(uuid4())):
                assert "error" in await call(query, {key: bad})
            denied = await call(query, args, "native-worker")
            assert denied["error"]["code"] == "workspace_mismatch"


def test_solar_lookup_preserves_list_filters_and_detail(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_DATA_DIR", str(tmp_path))
    _, item = solar_collections.upsert_bookmark(
        {"record_type": "daily_snapshot", "date": "20261207"}
    )
    ds = solar_collections.create_dataset(
        {"name": "Study", "bookmark_ids": [item["id"]]}
    )
    query = bridge.jw_solar_list_user_datasets
    assert json.loads(query(q="absent"))["total"] == 0
    assert json.loads(query(limit=0))["datasets"] == []
    assert query(dataset_id=ds["id"]) == bridge.jw_solar_get_user_dataset(ds["id"])
    for bad in ("", "../escape", "ds_missing"):
        assert json.loads(query(dataset_id=bad))["status"] == "error"


def test_shared_tools_and_presets_do_not_expand_whitelists():
    registry = get_builtin_tool_registry()
    assert registry["kb_search"].func is registry["kb_query"].func
    main = {t.name for t in get_main_agent_tools()}
    assert "kb_query" in main and "kb_search" not in main
    assert "think_tool" not in {
        t["name"]
        for t in native_tools(bridge._load_native_subagent_spec("research-agent"))
    }
    spec = bridge._load_native_subagent_spec("solar-experiment")
    original = {t.name: t for t in spec["tools"]}
    tools = {t["name"]: t for t in native_tools(spec)}
    assert len(tools) == len(original) - 4 and "think_tool" in tools
    for name in (
        "automatic_experiment_create_preset_design",
        "automatic_experiment_prepare_preset_attempt",
    ):
        assert tools[name]["args"]["preset"]["enum"] == list(PRESETS)
        for preset in PRESETS:
            old, params = resolve_tool(name, {"preset": preset, "run_id": "r"})
            assert old in original and old not in tools and params == {"run_id": "r"}
            assert native_tools({"tools": [original[old]]})[0]["args"]["preset"][
                "enum"
            ] == [preset]
        with pytest.raises(ValueError):
            resolve_tool(name, {"preset": "custom"})


def test_direct_adapter_keeps_public_defaults_and_host_identity(tmp_path, monkeypatch):
    def capture(tool, values, config=None, *, timeout_seconds):
        return values, timeout_seconds

    monkeypatch.setattr(bridge, "_invoke_tool", capture)
    assert bridge.jw_kb_context("planning")[0]["limit"] == 8
    values, timeout = bridge.jw_kb_probe_run("entry", workspace=str(tmp_path))
    assert values["agent"] == "codex" and values["argv"] == [] and timeout == 630
    assert bridge.jw_lit_fetch("cached", workspace=str(tmp_path))[1] == 25
    state = {"thread_id": "main", "network": True, "request": "请联网检索日冕环。"}
    monkeypatch.setattr(bridge, "_wiki_caller", lambda *_: (tmp_path, state, "turn"))
    assert bridge.jw_lit_search("coronal loop damping")[1] == 25
    with pytest.raises(TypeError):
        bridge.jw_kb_read("entry", agent="critic-agent")


async def test_preset_whitelist_checked_after_resolution(tmp_path, monkeypatch):
    alias = "automatic_experiment_create_preset_design"
    args = {"preset": "sc26_forecast", "run_id": "r"}
    payload = {
        "agent_type": "solar-experiment",
        "tool_name": "mcp__jw__jw_specialist_tool_call",
        "tool_input": {
            "agent": "solar-experiment",
            "tool_name": alias,
            "arguments": args,
        },
        "cwd": str(tmp_path),
    }
    assert (
        hook._pretool_result(payload)["hookSpecificOutput"]["permissionDecision"]
        == "allow"
    )
    rejected = await bridge.jw_specialist_tool_call(
        "critic-agent", alias, args, str(tmp_path)
    )
    assert "not whitelisted" in json.loads(rejected)["error"]

    async def capture(tool, arguments, workspace, agent):
        return tool.name, arguments

    monkeypatch.setattr(bridge, "_invoke_specialist_tool_async", capture)
    assert await bridge.jw_specialist_tool_call(
        "solar-experiment", alias, args, str(tmp_path)
    ) == ("automatic_experiment_create_sc26_forecast_design", {"run_id": "r"})
