"""Check task-level parity and isolation after consolidating the native roster."""

import asyncio
import json
import os
import re
import tomllib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

import pytest

from jw.codex_runtime import agent_settings as settings
from jw.codex_runtime import expert_dispatch, hook
from jw.codex_runtime.jw_integrations import sync_jw_agents
from jw.codex_runtime.service import CodexRuntimeService


@pytest.mark.skipif(
    not os.getenv("JW_CODEX_BINARY"), reason="Requires a local Codex app-server"
)
@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("question", "assignment", "profile", "skip"),
    [
        ("@数据 采集测试样本", "课题专家 @数据", "scientific-data", ""),
        (
            "@Excelidraw 画出缓存命中路径",
            "课题专家 @Excelidraw",
            "excalidraw-agent",
            "",
        ),
        ("采集测试样本并核查来源", "金乌邀请 @数据", "scientific-data", ""),
        ("太阳物理有哪些研究方向？", "金乌邀请 @规划", "planner-agent", "tool"),
        (
            "现在太阳耀斑的预测最好效果是多少？",
            "金乌邀请 @文献",
            "research-agent",
            "answer",
        ),
    ],
)
async def test_native_child_receives_only_selected_contract(
    tmp_path, monkeypatch, unused_tcp_port, question, assignment, profile, skip
):
    """Real Codex spawn and hook ordering, with a loopback Responses endpoint."""
    from jw.codex_runtime import process
    from jw.config import get_config_path
    from jw.model_accounts import CUSTOM

    monkeypatch.chdir(tmp_path)
    for key, value in {
        "HOME": tmp_path,
        "XDG_CONFIG_HOME": tmp_path / "config",
        "JW_CODEX_HOME": tmp_path / "codex",
        "JW_WORKSPACE_DIR": tmp_path,
        "JW_DATA_DIR": tmp_path / "data",
        "JW_CODEX_APPSERVER_PORT": unused_tcp_port,
        "NO_PROXY": "127.0.0.1",
    }.items():
        monkeypatch.setenv(key, str(value))
    for key in list(os.environ):
        if (
            key.endswith(("_KEY", "_TOKEN", "_PASSWORD", "_BASE_URL"))
            or key == "JW_CONFIG_APPLIED_ENV_KEYS"
        ):
            monkeypatch.delenv(key, raising=False)
    query_wiki = profile == "research-agent"
    draw_board = profile == "excalidraw-agent"
    if not (query_wiki or draw_board):
        monkeypatch.setattr(process, "jw_mcp_config_overrides", lambda **_: [])
        monkeypatch.setattr("jw.codex_runtime.service.thread_tools", lambda **_: {})
        monkeypatch.setattr(
            "jw.codex_runtime.service.progressive_enabled", lambda: False
        )
    from jw.codex_runtime.jw_integrations import sync_jw_hooks

    monkeypatch.setattr(
        process,
        "sync_jw_hooks",
        lambda home: sync_jw_hooks(home, interactive_only=True),
    )
    monkeypatch.setattr(process, "sync_user_mcp_servers", lambda *_: None)
    monkeypatch.setattr(
        "jw.codex_runtime.service.ensure_workspace_git", lambda *_: None
    )
    monkeypatch.setattr(
        CodexRuntimeService, "_schedule_workspace_git_checkpoint", lambda *_: None
    )
    requests = []
    wiki_calls = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            requests.append(body)
            number = len(requests)
            outputs = {
                item["call_id"]: item["output"]
                for item in body["input"]
                if item.get("type") == "function_call_output"
            }
            # Simulate ignoring the first instruction. Retry only on an actual
            # host correction, taking the assigned identity from that correction.
            owner = "data-analysis-agent"
            chosen = "scientific-data"
            if draw_board:
                owner = chosen = profile
            spawn = number == 1 and not skip
            if skip and number == 2:
                correction = json.dumps(body["input"][-1], ensure_ascii=False)
                match = re.search(
                    r"本轮已安排 @\w+.*?agent_type=([a-z-]+).*?JINWU_SPECIALIST:([a-z-]+)",
                    correction,
                )
                if match:
                    owner, chosen = match.groups()
                    spawn = True
            if number == 1 and skip == "tool":
                item = {
                    "type": "function_call",
                    "name": "exec_command",
                    "call_id": "call_solo",
                    "arguments": json.dumps({"cmd": "echo solo"}),
                }
            elif spawn:
                item = {
                    "type": "function_call",
                    "name": "spawn_agent",
                    "call_id": "call_collect",
                    "arguments": json.dumps(
                        {
                            "agent_type": owner,
                            "message": f"JINWU_SPECIALIST:{chosen}\n{question}",
                            "fork_context": False,
                        }
                    ),
                }
                for namespace in body["tools"]:
                    if any(
                        t.get("name") == "spawn_agent"
                        for t in namespace.get("tools", [])
                    ):
                        item["namespace"] = namespace["name"]
            elif (
                (query_wiki or draw_board)
                and "call_collect" in outputs
                and "call_wait" not in outputs
            ):
                child = json.loads(outputs["call_collect"])["agent_id"]
                item = {
                    "type": "function_call",
                    "name": "wait_agent",
                    "call_id": "call_wait",
                    "arguments": json.dumps({"targets": [child], "timeout_ms": 30000}),
                }
                for namespace in body["tools"]:
                    if any(
                        t.get("name") == "wait_agent"
                        for t in namespace.get("tools", [])
                    ):
                        item["namespace"] = namespace["name"]
            elif (
                draw_board
                and "call_collect" not in outputs
                and "call_draw" not in outputs
            ):
                if "call_read" in outputs:
                    name, call, args = (
                        "jw_whiteboard_edit",
                        "call_draw",
                        {
                            "revision": 0,
                            "add": [
                                {
                                    "id": "hit",
                                    "type": "text",
                                    "x": 40,
                                    "y": 80,
                                    "text": "命中缓存",
                                }
                            ],
                        },
                    )
                elif "call_spec" in outputs:
                    name, call, args = "jw_whiteboard_read", "call_read", {}
                else:
                    name, call, args = (
                        "jw_subagent_spec",
                        "call_spec",
                        {"agent": profile},
                    )
                item = {
                    "type": "function_call",
                    "name": "mcp__jw__" + name,
                    "arguments": json.dumps(args),
                    "call_id": call,
                }
                for namespace in body["tools"]:
                    for tool in namespace.get("tools", []):
                        if tool.get("name", "").endswith(name):
                            item.update(namespace=namespace["name"], name=tool["name"])
            elif (
                query_wiki
                and not wiki_calls
                and "You are the Jinwu specialist " in json.dumps(body["input"])
            ):
                wiki_calls.append(number)
                item = {
                    "type": "function_call",
                    "name": "mcp__jw__jw_kb_query",
                    "arguments": json.dumps({"query": "flare forecasting", "limit": 1}),
                    "call_id": "call_wiki",
                }
                for namespace in body["tools"]:
                    for tool in namespace.get("tools", []):
                        if tool.get("name", "").endswith("jw_kb_query"):
                            item.update(namespace=namespace["name"], name=tool["name"])
            else:
                item = {
                    "type": "message",
                    "role": "assistant",
                    "content": [{"type": "output_text", "text": "done"}],
                }
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            for kind, fields in [
                (
                    "created",
                    {
                        "response": {
                            "id": f"resp_{number}",
                            "status": "in_progress",
                            "output": [],
                        }
                    },
                ),
                ("output_item.done", {"item": item, "output_index": 0}),
                (
                    "completed",
                    {
                        "response": {
                            "id": f"resp_{number}",
                            "status": "completed",
                            "output": [item],
                        }
                    },
                ),
            ]:
                data = {"type": f"response.{kind}", **fields}
                self.wfile.write(
                    f"event: response.{kind}\ndata: {json.dumps(data)}\n\n".encode()
                )

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    # Both default and explicitly selected routes stay on the test server.
    # Refuse outbound connections even if a future CLI adds a fallback.
    local = f"http://127.0.0.1:{server.server_port}"
    for key in ("ALL_PROXY", "HTTPS_PROXY", "HTTP_PROXY"):
        monkeypatch.setenv(key, local)
        monkeypatch.setenv(key.lower(), local)
    monkeypatch.setenv("no_proxy", "127.0.0.1")
    monkeypatch.setenv("OPENAI_BASE_URL", local + "/a")
    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.setattr(
        process,
        "codex_config_overrides",
        lambda *_: [
            "-c",
            'model_provider="custom"',
            "-c",
            'model="lab/shared"',
            "-c",
            'model_providers.custom.name="loopback"',
            "-c",
            f'model_providers.custom.base_url="{local}/a"',
            "-c",
            'model_providers.custom.wire_api="responses"',
            "-c",
            'model_providers.custom.env_key="JW_CUSTOM_OPENAI_API_KEY"',
            "-c",
            f'openai_base_url="{local}/a"',
        ],
    )
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    path = get_config_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(
            {
                "provider": CUSTOM,
                "model": "lab/shared",
                "custom_openai_api_key": "test-key",
                "custom_openai_base_url": f"http://127.0.0.1:{server.server_port}/a",
            }
        )
    )
    runtime = CodexRuntimeService(tmp_path / "runtime")
    work = tmp_path
    if draw_board:
        work = tmp_path / "projects/cache/runs/sample"
        work.mkdir(parents=True)
    try:
        await runtime.start_turn(
            "sample",
            question,
            str(work),
            "lab/shared",
            CUSTOM,
            user_input=True,
        )
        log = tmp_path / "config/jw/codex_runtime/hook-events.jsonl"
        for _ in range(200):
            if (
                log.exists()
                and '"event": "SubagentStop"' in log.read_text(encoding="utf-8")
                and not runtime.has_active_turns()
            ):
                break
            await asyncio.sleep(0.1)
        texts = [json.dumps(body.get("input"), ensure_ascii=False) for body in requests]
        if skip:
            assert "本轮已安排" in texts[0]
            assert len(texts) > 1
            assert "本轮已安排" in json.dumps(
                requests[1]["input"][-1], ensure_ascii=False
            )
        elif "@" not in question:
            assert "本轮由金乌判断是否邀请专家" in texts[0]
        assert any(
            f"You are the Jinwu specialist `{profile}`" in s and assignment in s
            for s in texts
        )
        assert not any("You are the Jinwu specialist `solar-data`" in s for s in texts)
        assert any(
            assignment in (item.get("prompt") or "")
            for item in runtime._items["sample"]
            if item.get("type") == "collabAgentToolCall"
        )
        if draw_board:
            from jw.project_whiteboard import Whiteboard

            scene = Whiteboard(tmp_path, "cache").read()
            assert scene["revision"] == 1, [s[-400:] for s in texts]
            assert scene["attribution"]["hit"]["createdBy"] == "agent"
            calls = [
                row["payload"]
                for row in map(json.loads, log.read_text(encoding="utf-8").splitlines())
                if row["event"] == "PostToolUse"
                and row["payload"].get("agent_type") == profile
            ]
            assert [call["tool_name"].removeprefix("mcp__jw__") for call in calls] == [
                "jw_subagent_spec",
                "jw_whiteboard_read",
                "jw_whiteboard_edit",
            ]
            assert all(not call["tool_response"]["isError"] for call in calls)
        if query_wiki:
            receipts = [
                row["payload"]["tool_response"]
                for row in map(json.loads, log.read_text(encoding="utf-8").splitlines())
                if row["event"] == "PostToolUse"
                and row["payload"].get("agent_type") == profile
                and row["payload"].get("tool_name") == "mcp__jw__jw_kb_query"
            ]
            assert len(receipts) == 1
            result = json.loads(receipts[0]["content"][0]["text"])
            assert result["status"] == "ok" and result["query"] == "flare forecasting"
            assert any(
                i.get("tool") == "wait" and i.get("status") == "completed"
                for i in runtime._items["sample"]
            )
    finally:
        if runtime.client:
            await runtime.client.close()
        await asyncio.to_thread(runtime.process.shutdown_owned_process)
        server.shutdown()
        server.server_close()
        thread.join()


@pytest.fixture
def dispatch_context(tmp_path, monkeypatch):
    work = tmp_path / "work"
    work.mkdir()
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path))
    monkeypatch.setattr(hook, "_context", lambda *_, **kw: "scoped context")
    return {"session_id": "session", "turn_id": "turn", "cwd": str(work)}


def spawn(context, target, message, call):
    event = {
        **context,
        "tool_name": "spawn_agent",
        "tool_use_id": call,
        "tool_input": {"agent_type": target, "message": message},
    }
    answer = hook._handle({**event, "hook_event_name": "PreToolUse"})[
        "hookSpecificOutput"
    ]
    assert answer["permissionDecision"] == "allow", answer
    updated = answer["updatedInput"]
    child = "child-" + call
    hook._handle(
        {
            **event,
            "hook_event_name": "PostToolUse",
            "tool_input": updated,
            "tool_response": json.dumps({"agent_id": child}),
        }
    )
    return {**context, "agent_id": child, "agent_type": updated["agent_type"]}


def test_every_yaml_contract_reaches_its_native_child(tmp_path, dispatch_context):
    from pathlib import Path
    from jw.tools import get_builtin_tool_registry, get_tool_bundles
    from jw.utils import load_subagents

    originals = load_subagents(
        Path(__file__).resolve().parents[1] / "jw/subagents",
        tool_registry=get_builtin_tool_registry(),
        tool_bundles=get_tool_bundles(),
    )
    specs = {s["name"]: s for s in originals if s["name"] != "scheduler"}
    assert len(specs) == 16
    assert sorted(
        mode for modes in settings.MODES.values() for mode in modes
    ) == sorted(specs)
    home = tmp_path / "codex"
    agents = home / "agents"
    agents.mkdir(parents=True)
    old = agents / "debug-agent.toml"
    old.write_text("# Generated by JW from jw/subagents YAML. Do not edit by hand.\n")
    personal = agents / "personal.toml"
    personal.write_text("# not generated by JW")
    metadata = sync_jw_agents(home)
    assert len(metadata["agents"]) == 7
    assert set(metadata["agents"]) == set(settings.MODES)
    assert (
        not old.exists()
        and personal.read_text(encoding="utf-8") == "# not generated by JW"
    )
    active = settings.active_specs(settings.read_settings())
    children = {}
    for key, spec in specs.items():
        owner = settings.OWNER[key]
        assert key in metadata["roles"][owner]["profiles"]
        for field in (
            "skills",
            "_model_call_limit",
            "_restrict_tools",
            "system_prompt",
        ):
            assert active[key].get(field) == spec.get(field)
        assert [t.name for t in active[key]["tools"]] == [t.name for t in spec["tools"]]
        child = spawn(dispatch_context, owner, f"JINWU_SPECIALIST:{key}\nTest", key)
        assert child["agent_type"] == owner
        children[key] = child

    # One owner can have simultaneous children on disjoint contracts.
    for key, child in reversed(children.items()):
        spec = specs[key]
        role = tomllib.loads(
            (agents / f"{child['agent_type']}.toml").read_text(encoding="utf-8")
        )
        start = hook._handle({**child, "hook_event_name": "SubagentStart"})
        instructions = (
            start["hookSpecificOutput"]["additionalContext"]
            + role["developer_instructions"]
        )
        assert spec["system_prompt"].strip() in instructions
        assert expert_dispatch.child_input(child)["agent_type"] == key
        request = {
            **child,
            "hook_event_name": "PreToolUse",
            "tool_name": "exec_command",
            "tool_input": {"cmd": "pwd"},
        }
        decision = (
            hook._handle(request)
            .get("hookSpecificOutput", {})
            .get("permissionDecision")
        )
        assert (decision == "deny") == spec["_restrict_tools"]
        if key != child["agent_type"]:
            other = {
                **request,
                "tool_name": "jw_specialist_tool_call",
                "tool_input": {"agent": child["agent_type"], "tool_name": "test"},
            }
            assert (
                hook._handle(other)["hookSpecificOutput"]["permissionDecision"]
                == "deny"
            )
            assert (
                hook._handle({**request, "session_id": "another"})[
                    "hookSpecificOutput"
                ]["permissionDecision"]
                == "deny"
            )


def test_legacy_and_implicit_calls_preserve_receipts(dispatch_context, monkeypatch):
    from jw.scientific_data import handoff

    received = []
    monkeypatch.setattr(
        handoff, "persist_native_reply", lambda p: received.append(p["agent_type"])
    )
    monkeypatch.setattr(hook, "_launch_memory_worker", lambda *a, **kw: None)
    monkeypatch.setattr(hook, "_credit_hindsight_hits_on_stop", lambda *a, **kw: False)
    child = spawn(dispatch_context, "scientific-data", "旧作业", "one")
    assert child["agent_type"] == "data-analysis-agent"
    hook._handle(
        {**child, "hook_event_name": "SubagentStop", "last_assistant_message": "test"}
    )
    assert received == ["scientific-data"]
    for target, task, mode in [
        ("research-agent", "请起草一篇论文", "writing-agent"),
        ("data-analysis-agent", "采集光变曲线", "scientific-data"),
        ("code-agent", "排查报错", "debug-agent"),
        ("critic-agent", "review_mode=integration", "solar-evidence"),
    ]:
        child = spawn(dispatch_context, target, task, mode)
        assert expert_dispatch.child_input(child)["agent_type"] == mode
    assert expert_dispatch.select(
        {"agent_type": "critic-agent", "message": "JINWU_SPECIALIST:solar-evidence"},
        blind=True,
    ) == ("critic-agent", "critic-agent")
    with pytest.raises(ValueError, match="不属于"):
        expert_dispatch.select(
            {"agent_type": "research-agent", "message": "JINWU_SPECIALIST:solar-data"}
        )


def test_nested_edits_preserve_existing_overrides_and_respect_boundaries(
    tmp_path, dispatch_context
):
    data = {
        "revision": "old",
        "agents": {
            "writing-agent": {"prompt": "专属旧提示", "limit": 12, "skills": []},
            "debug-agent": {"enabled": False},
        },
    }
    settings.commit_change(tmp_path, "", data)

    def change(action="update", **changes):
        nonlocal data
        updated = settings.prepare_change(
            tmp_path,
            {
                "id": "research-agent",
                "revision": data["revision"],
                "action": action,
                "changes": changes,
            },
        )
        settings.commit_change(tmp_path, data["revision"], updated)
        data = updated

    catalog = settings.catalog(data)
    assert len(catalog["mentions"]) == 7
    row = next(r for r in catalog["agents"] if r["id"] == "research-agent")
    assert (
        next(m for m in row["modes"] if m["id"] == "writing-agent")["prompt"]
        == "专属旧提示"
    )
    change(
        limit=19,
        modes={
            "writing-agent": {"prompt": "按证据写作"},
            "solar-knowledge": {"tools": []},
            "research-influence": {"enabled": False},
        },
    )
    active = settings.active_specs(data)
    assert "research-influence" not in active
    assert active["writing-agent"]["_model_call_limit"] == 19
    assert active["writing-agent"]["system_prompt"] == "按证据写作"
    assert active["writing-agent"]["skills"] == active["solar-knowledge"]["tools"] == []
    assert active["research-agent"]["tools"]
    assert "按证据写作" not in active["research-agent"]["system_prompt"]
    with pytest.raises(ValueError, match="专家分工"):
        change(modes={"solar-planner": {"enabled": False}})
    with pytest.raises(ValueError, match="可用范围"):
        change(modes={"writing-agent": {"tools": ["not-a-tool"]}})
    change(enabled=False)
    assert not set(settings.MODES["research-agent"]).intersection(
        settings.enabled_profiles(data)
    )
    blocked = hook._handle(
        {
            **dispatch_context,
            "hook_event_name": "PreToolUse",
            "tool_name": "spawn_agent",
            "tool_input": {"agent_type": "writing-agent", "message": "old job"},
        }
    )
    assert blocked["hookSpecificOutput"]["permissionDecision"] == "deny"
    change("reset")
    assert data["agents"] == {"debug-agent": {"enabled": False}}


def test_legacy_profile_model_and_expert_override(
    tmp_path, monkeypatch, dispatch_context
):
    from jw.config import get_effective_config

    config = get_effective_config()
    monkeypatch.setattr(config, "provider", "openai")
    monkeypatch.setattr(config, "agent_model_overrides", "")
    monkeypatch.setattr("jw.config.get_effective_config", lambda: config)
    home = tmp_path / "codex-home"
    monkeypatch.setenv("CODEX_HOME", str(home))
    settings.commit_change(
        tmp_path,
        "",
        {
            "revision": "v1",
            "agents": {
                "writing-agent": {
                    "model": {"name": "writer", "provider": "openai"},
                    "effort": "low",
                }
            },
        },
    )
    sync_jw_agents(home)
    assert expert_dispatch.spawn_options("research-agent", "writing-agent") == {
        "model": "writer",
        "reasoning_effort": "low",
    }
    assert expert_dispatch.spawn_options("research-agent", "solar-knowledge") == {}
    child = spawn(dispatch_context, "research-agent", "请撰写论文", "article")
    assert (
        expert_dispatch.bound_profile(
            tmp_path,
            {"codexThreadId": "session", "cwd": dispatch_context["cwd"]},
            child["agent_id"],
        )
        == "writing-agent"
    )
    updated = settings.prepare_change(
        tmp_path,
        {
            "revision": "v1",
            "action": "update",
            "id": "research-agent",
            "changes": {
                "model": {"name": "common", "provider": "openai"},
                "effort": "medium",
            },
        },
    )
    settings.commit_change(tmp_path, "v1", updated)
    sync_jw_agents(home)
    assert expert_dispatch.spawn_options("research-agent", "writing-agent") == {}
    role = tomllib.loads(
        (home / "agents" / "research-agent.toml").read_text(encoding="utf-8")
    )
    assert role["model"] == "common" and role["model_reasoning_effort"] == "medium"
