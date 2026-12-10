import asyncio
import json

import pytest


def test_cli_jsonl_events_use_agent_message_item_without_phase():
    from jw.codex_runtime.subagent_worker import _final_message, _progress_event

    tool_start = {
        "type": "item.started",
        "item": {
            "type": "mcp_tool_call",
            "tool_name": "jw_specialist_tool_call",
            "arguments": {"agent": "research-agent"},
        },
    }
    final_message = {
        "type": "item.completed",
        "item": {
            "type": "agent_message",
            "text": "CLI JSONL specialist result",
        },
    }

    assert _progress_event(tool_start) == {
        "type": "tool_start",
        "name": "jw_specialist_tool_call",
        "input": '{"agent": "research-agent"}',
    }
    assert _final_message(final_message) == "CLI JSONL specialist result"


class _Lines:
    def __init__(self, lines):
        self._lines = iter(lines)

    def __aiter__(self):
        return self

    async def __anext__(self):
        try:
            return next(self._lines)
        except StopIteration:
            raise StopAsyncIteration


class _Process:
    def __init__(self, events, returncode=0, stderr=b""):
        self.stdout = _Lines(
            (json.dumps(event).encode("utf-8") + b"\n" for event in events)
        )
        self.stderr = asyncio.StreamReader()
        self.stderr.feed_data(stderr)
        self.stderr.feed_eof()
        self.returncode = returncode

    async def wait(self):
        return self.returncode

    def terminate(self):
        self.returncode = -15

    def kill(self):
        self.returncode = -9


@pytest.mark.asyncio
async def test_worker_dispatches_generated_specialist_and_translates_codex_events(
    tmp_path, monkeypatch, capsys
):
    import jw.codex_runtime.process as process_module
    import jw.codex_runtime.subagent_worker as worker

    class FakeRuntime:
        binary = "/codex"
        codex_home = tmp_path / "codex-home"
        state_dir = tmp_path / "runtime-state"
        _process = object()

        async def ensure_started(self):
            return "ws://127.0.0.1:4721", "token", False

        def shutdown_owned_process(self):
            launched["app_server_stopped"] = True

    events = [
        {
            "type": "event_msg",
            "payload": {
                "type": "item_started",
                "item": {
                    "type": "McpToolCall",
                    "tool": "jw_specialist_tool_call",
                    "arguments": {"agent": "research-agent"},
                },
            },
        },
        {
            "type": "event_msg",
            "payload": {
                "type": "item_completed",
                "item": {
                    "type": "McpToolCall",
                    "tool": "jw_specialist_tool_call",
                    "result": "searched",
                },
            },
        },
        {
            "type": "event_msg",
            "payload": {
                "type": "item_completed",
                "item": {
                    "type": "AgentMessage",
                    "content": [{"type": "Text", "text": "Specialist findings"}],
                },
            },
        },
        {"type": "event_msg", "payload": {"type": "turn_completed"}},
    ]
    launched = {}

    async def create_process(*args, **kwargs):
        launched["args"] = args
        launched["kwargs"] = kwargs
        return _Process(events)

    monkeypatch.setattr(process_module, "CodexAppServerProcess", FakeRuntime)
    monkeypatch.setattr(
        process_module, "codex_config_overrides", lambda: ["-c", "model=x"]
    )
    monkeypatch.setattr(
        process_module,
        "codex_process_environment",
        lambda home: {"CODEX_HOME": str(home)},
    )
    import jw.codex_runtime.jw_integrations as integrations

    monkeypatch.setattr(
        integrations,
        "jw_mcp_config_overrides",
        lambda **kwargs: ["-c", "mcp_servers.jw.enabled=true"],
    )
    monkeypatch.setattr(
        integrations,
        "jw_custom_agent_config_overrides",
        lambda home: [
            "-c",
            "agents.research-agent.config_file=/generated/research.toml",
        ],
    )
    monkeypatch.setattr(
        integrations,
        "jw_developer_instruction_overrides",
        lambda: ["-c", "developer_instructions=JW"],
    )
    monkeypatch.setattr(worker.asyncio, "create_subprocess_exec", create_process)

    result = await worker._run("research-agent", "Find related methods", str(tmp_path))

    assert result["status"] == "ok"
    assert result["agent"] == "research-agent"
    assert result["result"] == "Specialist findings"
    assert launched["args"][:3] == ("/codex", "exec", "--json")
    assert launched["kwargs"]["cwd"] == str(tmp_path)
    assert launched["kwargs"]["env"]["CODEX_HOME"] == str(FakeRuntime.codex_home)
    assert "--enable" in launched["args"]
    assert "multi_agent_v2" in launched["args"]
    assert (
        "agents.research-agent.config_file=/generated/research.toml" in launched["args"]
    )
    assert "mcp_servers.jw.enabled=true" in launched["args"]
    assert "developer_instructions=JW" in launched["args"]
    prompt = launched["args"][-1]
    assert "spawn_agent" in prompt
    assert "agent_type` exactly `research-agent" in prompt
    assert f"Workspace: {tmp_path}" in prompt
    assert launched["app_server_stopped"] is True

    progress = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    assert progress[0]["type"] == "agent_start"
    assert [event["type"] for event in progress[1:]] == ["tool_start", "tool_end"]


@pytest.mark.asyncio
async def test_subagent_start_keeps_job_status_and_progress_bridge(
    monkeypatch, tmp_path
):
    import jw.codex_runtime.mcp_bridge as bridge

    class _Writer:
        def __init__(self):
            self.payload = b""

        def write(self, value):
            self.payload += value

        async def drain(self):
            return None

        def close(self):
            return None

    class _Reader:
        def __init__(self, data):
            self.lines = iter(data.splitlines(keepends=True))

        async def readline(self):
            return next(self.lines, b"")

        async def read(self):
            return b""

    class _BridgeProcess:
        pid = 321
        returncode = 0

        def __init__(self, output):
            self.stdin = _Writer()
            self.stdout = _Reader(output)
            self.stderr = _Reader(b"")

        async def wait(self):
            return self.returncode

    progress = json.dumps({"type": "tool_start", "name": "think_tool"})
    final = json.dumps(
        {
            "type": "final",
            "status": "ok",
            "agent": "research-agent",
            "result": "Findings",
        }
    )
    process = _BridgeProcess(f"{progress}\n{final}\n".encode())
    launch = {}
    watcher_tasks = []
    create_task = asyncio.create_task

    async def create_process(*args, **kwargs):
        launch["args"] = args
        launch["kwargs"] = kwargs
        return process

    def capture_task(coroutine):
        task = create_task(coroutine)
        watcher_tasks.append(task)
        return task

    monkeypatch.setattr(bridge, "_jobs", {})
    monkeypatch.setattr(bridge.asyncio, "create_subprocess_exec", create_process)
    monkeypatch.setattr(bridge.asyncio, "create_task", capture_task)
    monkeypatch.setattr(bridge, "_REPO_ROOT", tmp_path)
    monkeypatch.setattr(bridge, "WORKSPACE_ROOT", tmp_path)

    started = json.loads(
        await bridge.jw_subagent_start(
            "research-agent", "Find related methods", workspace=str(tmp_path)
        )
    )
    await watcher_tasks[0]

    assert started["status"] == "ok"
    assert launch["args"][1:3] == ("-m", "jw.codex_runtime.subagent_worker")
    assert launch["kwargs"]["start_new_session"] is True
    assert json.loads(process.stdin.payload) == {
        "agent": "research-agent",
        "task": "Find related methods",
        "workspace": str(tmp_path),
    }
    job = json.loads(bridge.jw_subagent_status(started["job_id"]))
    assert job["state"] == "completed"
    assert job["result"]["result"] == "Findings"
    assert job["progress"] == [{"type": "tool_start", "name": "think_tool"}]
