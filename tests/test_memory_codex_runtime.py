from __future__ import annotations

from types import SimpleNamespace

import pytest

from jw.memory import codex_agent, runtime


class _Tool:
    name = "read_memory"
    description = "Read scoped memory"

    class _Schema:
        @staticmethod
        def model_json_schema():
            return {"type": "object"}

    args_schema = _Schema()

    def invoke(self, arguments):
        return f"read:{arguments['path']}"

    def get_input_schema(self):
        return self.args_schema


class _Client:
    instance = None

    def __init__(self, *_args):
        self.requests = []
        self.notification = None
        self.server_request = None
        self.close_handler = None
        _Client.instance = self

    def on_notification(self, callback):
        self.notification = callback

    def on_server_request(self, callback):
        self.server_request = callback

    def on_close(self, callback):
        self.close_handler = callback

    async def connect(self):
        return None

    async def close(self):
        return None

    async def request(self, method, params):
        self.requests.append((method, params))
        if method == "config/read":
            return {
                "config": {
                    "mcp_servers": {
                        "jw": {
                            "command": "/usr/bin/python3",
                            "args": ["-m", "jw.codex_runtime.mcp_bridge"],
                            "url": None,
                            "tool_timeout_sec": None,
                        },
                        "user-tools": {
                            "url": "https://example.test/mcp",
                            "command": None,
                        },
                        "transportless": {},
                    }
                }
            }
        if method == "thread/start":
            return {"thread": {"id": "thread-test"}}
        if method == "turn/start":
            response = await self.server_request(
                "call-1",
                "item/tool/call",
                {
                    "threadId": "thread-test",
                    "tool": "read_memory",
                    "arguments": {"path": "/memories/profile.md"},
                },
            )
            assert response["success"] is True
            await self.notification(
                "item/completed",
                {
                    "threadId": "thread-test",
                    "item": {"type": "agentMessage", "text": "done"},
                },
            )
            await self.notification(
                "turn/completed",
                {
                    "threadId": "thread-test",
                    "turn": {"id": "turn-test", "status": "completed"},
                },
            )
            return {"turn": {"id": "turn-test"}}
        return {}


@pytest.mark.asyncio
async def test_execute_agent_isolates_thread_and_dispatches_only_scoped_tools(
    monkeypatch, tmp_path
):
    monkeypatch.setattr(
        codex_agent,
        "build_agent",
        lambda _job: ("system", {"read_memory": _Tool()}, None),
    )
    monkeypatch.setattr(
        codex_agent,
        "get_effective_config",
        lambda: SimpleNamespace(
            auxiliary_provider=None,
            auxiliary_model=None,
            provider="openai",
            model="test",
        ),
    )
    monkeypatch.setattr("jw.codex_runtime.client.CodexAppServerClient", _Client)

    class _Process:
        async def ensure_started(self):
            return "ws://local", "token", False

    monkeypatch.setattr(
        "jw.codex_runtime.service.codex_runtime_service",
        lambda: SimpleNamespace(process=_Process()),
    )
    monkeypatch.setattr("jw.codex_runtime.service.map_jw_model", lambda *_args: None)
    result = await codex_agent.execute_agent(
        {"workspace_dir": str(tmp_path), "prompt": "run"}
    )

    assert result == "done"
    methods = [method for method, _params in _Client.instance.requests]
    assert methods == [
        "config/read",
        "thread/start",
        "turn/start",
        "thread/unsubscribe",
    ]
    params = _Client.instance.requests[1][1]
    assert params["sandbox"] == "read-only"
    assert params["config"]["features"]["hooks"] is False
    assert params["config"]["features"]["multi_agent_v2"] is False
    assert params["config"]["mcp_servers"] == {
        "jw": {
            "command": "/usr/bin/python3",
            "args": ["-m", "jw.codex_runtime.mcp_bridge"],
            "enabled": False,
        },
        "user-tools": {
            "url": "https://example.test/mcp",
            "enabled": False,
        },
    }
    for server_cfg in params["config"]["mcp_servers"].values():
        assert server_cfg["enabled"] is False
        assert server_cfg.get("command") or server_cfg.get("url")
    assert params["dynamicTools"][0]["name"] == "read_memory"


def test_enqueue_keeps_first_snapshot_for_deduplicated_jobs(monkeypatch, tmp_path):
    queue_path = tmp_path / "queue.sqlite"
    monkeypatch.setenv("JW_MEMORY_QUEUE", str(queue_path))
    monkeypatch.setattr(
        "jw.memory.worker_activity.snapshot_memory_outputs",
        lambda _root: SimpleNamespace(observation_files=frozenset({"first.md"})),
    )
    payload = {
        "kind": "worker",
        "memory_dir": str(tmp_path / "memory"),
        "workspace_dir": str(tmp_path),
        "prompt": "work",
    }
    first = runtime.enqueue(payload, key="dedupe")
    monkeypatch.setattr(
        "jw.memory.worker_activity.snapshot_memory_outputs",
        lambda _root: SimpleNamespace(observation_files=frozenset({"second.md"})),
    )
    second = runtime.enqueue(payload, key="dedupe")
    assert first.run_id == second.run_id
    with runtime.connect() as db:
        stored = db.execute(
            "SELECT payload FROM jobs WHERE id=?", (first.run_id,)
        ).fetchone()
    import json

    assert json.loads(stored["payload"])["before_observations"] == ["first.md"]
