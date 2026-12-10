"""Scoped Codex execution for memory maintenance."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from typing import Any

from langchain_core.tools import StructuredTool

from ..config import MemoryControls, get_effective_config
from .observations.tools import RecordObservationArgs
from .types import MemorySourceType


def build_agent(job: dict[str, Any]) -> tuple[str, dict[str, Any], dict | None]:
    from .context import MemoryContext
    from .agent_support import (
        SubagentMemoryDecision,
        _memory_worker_observation_target,
        _memory_worker_system_prompt,
        _autoskills_system_prompt,
        _autoskills_tools,
        _observation_linker_system_prompt,
        _observation_linker_tools,
    )
    from .backend import MemoryBackend

    cfg = get_effective_config()
    controls = MemoryControls.from_config(cfg)
    memory_dir, workspace = job["memory_dir"], job["workspace_dir"]
    backend = MemoryBackend(
        memory_dir=memory_dir,
        workspace_dir=workspace,
        proposals=job["kind"] == "autoskills",
        timeout=cfg.sandbox_execute_timeout,
    )
    schema = None
    if job["kind"] == "worker":
        source = MemorySourceType(job["source_type"])
        enabled = controls.observation_tool_enabled(
            _memory_worker_observation_target(source)
        )
        middleware = MemoryContext(
            memory_dir=memory_dir,
            workspace_dir=workspace,
            source_type=source,
            source_agent=job["source_agent"],
            enable_profile_memory=controls.profile_enabled,
            enable_observation_memory=controls.observations_enabled,
            enable_observation_tool=enabled,
        )
        prompt = _memory_worker_system_prompt(
            source,
            enable_profile_memory=controls.profile_enabled,
            enable_observation_tool=enabled,
        )
        prompt += "\n" + middleware._memory_instructions_context()
        if controls.profile_enabled:
            prompt += "\n" + middleware._read_profile_memory()
        tools = list(middleware.tools)
        if source == MemorySourceType.SUBAGENT:
            schema = SubagentMemoryDecision.model_json_schema()
    elif job["kind"] == "linker":
        prompt = _observation_linker_system_prompt()
        tools = _observation_linker_tools(
            memory_dir=memory_dir, workspace_dir=workspace
        )
    else:
        prompt = _autoskills_system_prompt()
        tools = _autoskills_tools(memory_dir=memory_dir, workspace_dir=workspace)

    def read_file(file_path: str, offset: int = 0, limit: int = 2000) -> str:
        """Read a virtual workspace or memory file."""
        return backend.read(file_path, offset=offset, limit=limit)

    def ls(path: str = "/") -> str:
        """List a virtual directory."""
        return json.dumps(backend.ls_info(path), default=str)

    def glob(pattern: str, path: str = "/") -> str:
        """Find files matching a glob within a virtual directory."""
        return json.dumps(backend.glob_info(pattern, path=path), default=str)

    def grep(pattern: str, path: str = "/", glob: str | None = None) -> str:
        """Search files within a virtual directory."""
        return json.dumps(backend.grep_raw(pattern, path=path, glob=glob), default=str)

    functions = [read_file, ls, glob, grep]
    if (
        job["kind"] == "worker"
        and controls.profile_enabled
        or job["kind"] == "autoskills"
    ):

        def edit_file(
            file_path: str, old_string: str, new_string: str, replace_all: bool = False
        ) -> str:
            """Replace text in a writable virtual file after reading it."""
            return str(
                backend.edit(file_path, old_string, new_string, replace_all=replace_all)
            )

        functions.append(edit_file)
    if job["kind"] == "autoskills":

        def write_file(file_path: str, content: str) -> str:
            """Create a file within the proposal directory."""
            return str(backend.write(file_path, content))

        def execute(command: str) -> str:
            """Validate a proposal using the scoped proposal sandbox."""
            return str(backend.execute(command))

        functions.extend([write_file, execute])
    tools.extend(StructuredTool.from_function(function) for function in functions)
    return prompt, {tool.name: tool for tool in tools}, schema


def _tool_arguments(
    tool: StructuredTool,
    arguments: dict[str, Any],
    job: dict[str, Any],
) -> dict[str, Any]:
    if tool.args_schema is RecordObservationArgs:
        arguments["runtime"] = SimpleNamespace(
            config={
                "configurable": {
                    "jwmemory_source_session_id": job["session_id"],
                    "jwmemory_source_agent": job["source_agent"],
                    "jwmemory_project_id": job["project_id"],
                }
            },
            execution_info=None,
        )
    return arguments


async def execute_agent(job: dict[str, Any]) -> str:
    from ..codex_runtime.client import CodexAppServerClient
    from ..codex_runtime.service import codex_runtime_service, map_jw_model

    prompt, tools, schema = build_agent(job)
    cfg = get_effective_config()
    process = codex_runtime_service().process
    # A dedicated connection keeps runtime notification handlers independent.
    url, token, _ = await process.ensure_started()
    client = CodexAppServerClient(url, token)
    terminal = asyncio.get_running_loop().create_future()
    output: list[str] = []
    thread_id = ""

    async def notification(method: str, params: dict[str, Any]) -> None:
        if params.get("threadId") != thread_id:
            return
        item = params.get("item", {})
        if method == "item/completed" and item.get("type") == "agentMessage":
            output.append(str(item.get("text") or ""))
        if method == "turn/completed" and not terminal.done():
            turn = params.get("turn", {})
            if turn.get("status") == "completed":
                terminal.set_result(None)
            else:
                terminal.set_exception(
                    RuntimeError(str(turn.get("error") or turn.get("status")))
                )

    async def request(_id: Any, method: str, params: dict[str, Any]) -> dict[str, Any]:
        if method != "item/tool/call":
            return {"decision": "decline"}
        try:
            if params.get("threadId") != thread_id:
                raise ValueError("Tool call belongs to another maintenance thread")
            tool = tools[str(params["tool"])]
            arguments = _tool_arguments(tool, dict(params.get("arguments") or {}), job)
            result = await asyncio.to_thread(tool.invoke, arguments)
            return {
                "success": True,
                "contentItems": [{"type": "inputText", "text": str(result)}],
            }
        except Exception as exc:
            return {
                "success": False,
                "contentItems": [{"type": "inputText", "text": str(exc)}],
            }

    client.on_notification(notification)
    client.on_server_request(request)

    def closed() -> None:
        if not terminal.done():
            terminal.set_exception(ConnectionError("Maintenance connection closed"))

    client.on_close(closed)
    try:
        await client.connect()
        inherited = await client.request(
            "config/read", {"includeLayers": False, "cwd": job["workspace_dir"]}
        )
        servers = inherited.get("config", {}).get("mcp_servers", {})
        isolation_features = {
            name: False
            for name in (
                "shell_tool",
                "hooks",
                "codex_hooks",
                "multi_agent",
                "multi_agent_v2",
                "apps",
                "plugins",
                "browser_use",
                "computer_use",
                "code_mode",
                "code_mode_host",
            )
        }
        isolation_servers = {name: {"enabled": False} for name in {"jw", *servers}}
        params: dict[str, Any] = {
            "cwd": job["workspace_dir"],
            "sandbox": "read-only",
            "approvalPolicy": "never",
            "ephemeral": True,
            "baseInstructions": prompt,
            "developerInstructions": "Use the supplied virtual filesystem tools for all maintenance writes. Paths in these tools are virtual paths.",
            "config": {
                "features": isolation_features,
                "web_search": "disabled",
                "mcp_servers": isolation_servers,
                "hooks": {},
            },
            "environments": [],
            "dynamicTools": [
                {
                    "type": "function",
                    "name": tool.name,
                    "description": tool.description,
                    "inputSchema": tool.get_input_schema().model_json_schema(),
                }
                for tool in tools.values()
            ],
        }
        mapped = map_jw_model(
            cfg.auxiliary_provider or cfg.provider, cfg.auxiliary_model or cfg.model
        )
        if mapped:
            params.update(modelProvider=mapped[0], model=mapped[1])
        started = await client.request("thread/start", params)
        thread_id = started["thread"]["id"]
        turn: dict[str, Any] = {
            "threadId": thread_id,
            "input": [{"type": "text", "text": job["prompt"]}],
        }
        if schema:
            turn["outputSchema"] = schema
        started_turn = await client.request("turn/start", turn)
        turn_id = started_turn["turn"]["id"]
        await asyncio.wait_for(terminal, timeout=3600)
        return "\n".join(output)
    finally:
        if thread_id:
            if not terminal.done() or terminal.cancelled():
                try:
                    await client.request(
                        "turn/interrupt",
                        {"threadId": thread_id, "turnId": locals().get("turn_id", "")},
                    )
                except Exception:
                    pass
            try:
                await client.request("thread/archive", {"threadId": thread_id})
            except Exception:
                pass
        await client.close()
