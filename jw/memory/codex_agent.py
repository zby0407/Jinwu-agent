"""Scoped Codex execution for memory maintenance."""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace
from typing import Any

from langchain_core.tools import StructuredTool

from ..config import MemoryControls, get_effective_config
from .observations.tools import RecordObservationArgs
from .project import resolve_project_id
from .types import MemorySourceType


def _disabled_mcp_servers(inherited: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """Disable inherited MCP servers while preserving required transport fields.

    Codex app-server validates every entry under ``config.mcp_servers`` and
    rejects entries lacking a transport (``command`` or ``url``) even when
    ``enabled`` is ``False``. Never synthesize a bare ``{"enabled": False}``.
    """
    config = inherited.get("config") if isinstance(inherited, dict) else None
    servers = config.get("mcp_servers") if isinstance(config, dict) else None
    if not isinstance(servers, dict):
        return {}
    disabled: dict[str, dict[str, Any]] = {}
    for name, server in servers.items():
        if not isinstance(server, dict):
            continue
        if not (server.get("command") or server.get("url") or server.get("transport")):
            continue
        disabled[str(name)] = {
            **{key: value for key, value in server.items() if value is not None},
            "enabled": False,
        }
    return disabled


def _extra_worker_observation_tools(
    *,
    memory_dir: str,
    workspace_dir: str,
    project_id: str,
    bot_id: str | None,
    source_agent: str,
    enable_profile: bool,
    enable_observation_write: bool,
    existing_names: set[str],
) -> list[Any]:
    """Attach lifecycle observation & profile tools exported by observations.tools."""
    from .observations import tools as obs_tools

    tools: list[Any] = []
    specs: list[tuple[str, dict[str, Any]]] = []
    if enable_observation_write:
        specs.extend(
            [
                (
                    "create_update_observation_tool",
                    {
                        "memory_dir": memory_dir,
                        "project_id": project_id,
                        "bot_id": bot_id,
                        "source_agent": source_agent,
                    },
                ),
                (
                    "create_invalidate_observation_tool",
                    {
                        "memory_dir": memory_dir,
                        "project_id": project_id,
                        "bot_id": bot_id,
                        "source_agent": source_agent,
                    },
                ),
            ]
        )
    specs.append(
        (
            "create_memory_history_tool",
            {
                "memory_dir": memory_dir,
                "project_id": project_id,
                "bot_id": bot_id,
            },
        )
    )
    if enable_profile:
        specs.extend(
            [
                (
                    "create_read_profile_tool",
                    {
                        "memory_dir": memory_dir,
                        "project_id": project_id,
                        "bot_id": bot_id,
                    },
                ),
                (
                    "create_update_profile_tool",
                    {
                        "memory_dir": memory_dir,
                        "project_id": project_id,
                        "bot_id": bot_id,
                        "source_agent": source_agent,
                        "workspace_dir": workspace_dir,
                    },
                ),
            ]
        )
    for attr, kwargs in specs:
        factory = getattr(obs_tools, attr, None)
        if factory is None:
            continue
        tool = factory(**kwargs)
        if tool.name not in existing_names:
            tools.append(tool)
            existing_names.add(tool.name)
    return tools


def _resolve_source_type(value: str) -> MemorySourceType:
    try:
        return MemorySourceType(value)
    except ValueError:
        if value == "pre_compress":
            return MemorySourceType.TURN
        raise


def build_agent(job: dict[str, Any]) -> tuple[str, dict[str, Any], dict | None]:
    from .agent_support import (
        ConsolidationDecision,
        SubagentMemoryDecision,
        _autoskills_system_prompt,
        _autoskills_tools,
        _consolidation_system_prompt,
        _consolidation_tools,
        _memory_worker_observation_target,
        _memory_worker_system_prompt,
        _observation_linker_system_prompt,
        _observation_linker_tools,
    )
    from .backend import MemoryBackend
    from .context import MemoryContext

    cfg = get_effective_config()
    controls = MemoryControls.from_config(cfg)
    memory_dir, workspace = job["memory_dir"], job["workspace_dir"]
    project_id = str(job.get("project_id") or "") or resolve_project_id(workspace)
    bot_id = str(job.get("bot_id") or "").strip() or None
    agent_context = str(job.get("agent_context") or "").strip()
    if not bot_id and agent_context == "bot":
        bot_id = "jinwu"

    backend = MemoryBackend(
        memory_dir=memory_dir,
        workspace_dir=workspace,
        proposals=job["kind"] == "autoskills",
        timeout=cfg.sandbox_execute_timeout,
    )
    schema = None
    if job["kind"] == "worker":
        raw_source = str(job.get("raw_source_type") or job.get("source_type") or "turn")
        source = _resolve_source_type(str(job.get("source_type") or "turn"))
        enabled = controls.observation_tool_enabled(
            _memory_worker_observation_target(source)
        )
        ctx_kwargs: dict[str, Any] = {
            "memory_dir": memory_dir,
            "workspace_dir": workspace,
            "source_type": source,
            "source_agent": job.get("source_agent") or "JW",
            "enable_profile_memory": controls.profile_enabled,
            "enable_observation_memory": controls.observations_enabled,
            "enable_observation_tool": enabled,
        }
        try:
            middleware = MemoryContext(
                **ctx_kwargs,
                project_id=project_id,
                bot_id=bot_id,
            )
        except TypeError:
            middleware = MemoryContext(**ctx_kwargs)
            middleware.project_id = project_id
            if bot_id:
                setattr(middleware, "bot_id", bot_id)
        prompt = _memory_worker_system_prompt(
            source,
            enable_profile_memory=controls.profile_enabled,
            enable_observation_tool=enabled,
            agent_context=agent_context,
            bot_id=bot_id,
            raw_source_type=raw_source,
        )
        prompt += "\n" + middleware._memory_instructions_context()
        if controls.observations_enabled:
            observation_index = middleware._refresh_observation_index_context()
            if observation_index:
                prompt += "\n" + observation_index
        if controls.profile_enabled:
            profile_text = middleware._read_profile_memory()
            if profile_text:
                prompt += "\n" + profile_text
        tools = list(middleware.tools)
        existing_names = {tool.name for tool in tools}
        tools.extend(
            _extra_worker_observation_tools(
                memory_dir=memory_dir,
                workspace_dir=workspace,
                project_id=project_id,
                bot_id=bot_id,
                source_agent=str(job.get("source_agent") or "JW"),
                enable_profile=controls.profile_enabled,
                enable_observation_write=enabled,
                existing_names=existing_names,
            )
        )
        if source == MemorySourceType.SUBAGENT:
            schema = SubagentMemoryDecision.model_json_schema()
    elif job["kind"] == "linker":
        prompt = _observation_linker_system_prompt()
        tools = _observation_linker_tools(
            memory_dir=memory_dir,
            workspace_dir=workspace,
            project_id=project_id,
            bot_id=bot_id,
        )
    elif job["kind"] == "consolidate":
        scope = str(job.get("scope") or ("bot" if bot_id else "project"))
        scope_id = str(
            job.get("scope_id")
            or (bot_id if scope == "bot" else (project_id if scope == "project" else ""))
        )
        prompt = _consolidation_system_prompt(scope=scope, scope_id=scope_id)
        tools = _consolidation_tools(
            memory_dir=memory_dir,
            workspace_dir=workspace,
            project_id=project_id,
            bot_id=bot_id,
        )
        schema = ConsolidationDecision.model_json_schema()
    else:
        prompt = _autoskills_system_prompt()
        tools = _autoskills_tools(
            memory_dir=memory_dir,
            workspace_dir=workspace,
            project_id=project_id,
        )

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


def _schema_fields(tool: Any) -> dict[str, Any]:
    schema = getattr(tool, "args_schema", None)
    fields = getattr(schema, "model_fields", None)
    return fields if isinstance(fields, dict) else {}


def _tool_arguments(
    tool: StructuredTool,
    arguments: dict[str, Any],
    job: dict[str, Any],
) -> dict[str, Any]:
    updated = dict(arguments)
    fields = _schema_fields(tool)
    project_id = job.get("project_id")
    bot_id = job.get("bot_id")
    agent_context = job.get("agent_context")

    if tool.args_schema is RecordObservationArgs or "runtime" in fields:
        configurable: dict[str, Any] = {
            "jwmemory_source_session_id": job.get("session_id"),
            "jwmemory_source_agent": job.get("source_agent"),
            "jwmemory_project_id": project_id,
        }
        if bot_id:
            configurable["jwmemory_bot_id"] = bot_id
        if agent_context:
            configurable["jwmemory_agent_context"] = agent_context
        updated["runtime"] = SimpleNamespace(
            config={"configurable": configurable},
            execution_info=None,
        )
    if "project_id" in fields and not updated.get("project_id") and project_id:
        updated["project_id"] = project_id
    if "bot_id" in fields and not updated.get("bot_id") and bot_id:
        updated["bot_id"] = bot_id
    if (
        tool.name == "record_observation"
        and agent_context == "bot"
        and not updated.get("scope")
    ):
        updated["scope"] = "bot"
    return updated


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
        isolation_servers = _disabled_mcp_servers(inherited)
        config_payload: dict[str, Any] = {
            "features": isolation_features,
            "web_search": "disabled",
            "hooks": {},
        }
        if isolation_servers:
            config_payload["mcp_servers"] = isolation_servers
        params: dict[str, Any] = {
            "cwd": job["workspace_dir"],
            "sandbox": "read-only",
            "approvalPolicy": "never",
            "ephemeral": True,
            "baseInstructions": prompt,
            "developerInstructions": "Use the supplied virtual filesystem tools for all maintenance writes. Paths in these tools are virtual paths.",
            "config": config_payload,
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
