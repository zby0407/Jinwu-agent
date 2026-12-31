"""Run a bounded, ephemeral JW inference with only explicitly provided tools."""

from __future__ import annotations

import asyncio
from typing import Any


async def run_isolated(
    *,
    process,
    workspace: str,
    model,
    system: str,
    developer: str,
    prompt: str,
    tools: dict,
    schema=None,
    prepare=None,
    disable_servers=None,
    timeout=3600,
    model_receipt=None,
    effort=None,
) -> str:
    from .client import CodexAppServerClient

    url, token, _ = await process.ensure_started()
    client = CodexAppServerClient(url, token)
    terminal = asyncio.get_running_loop().create_future()
    output: list[str] = []
    thread_id = ""

    async def notification(method: str, params: dict[str, Any]) -> None:
        if params.get("threadId") != thread_id:
            return
        item = params.get("item", {})
        if (
            method == "item/completed"
            and item.get("type") == "agentMessage"
            and (tools or item.get("phase") in (None, "final_answer"))
        ):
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
                raise ValueError("Tool call belongs to another isolated thread")
            tool = tools[str(params["tool"])]
            arguments = prepare(tool, dict(params.get("arguments") or {}))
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
            terminal.set_exception(ConnectionError("Isolated connection closed"))

    client.on_close(closed)
    try:
        await client.connect()
        inherited = await client.request(
            "config/read", {"includeLayers": False, "cwd": workspace}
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
        isolation_servers = (
            disable_servers(inherited)
            if disable_servers
            else {
                name: {
                    **{
                        key: value for key, value in server.items() if value is not None
                    },
                    "enabled": False,
                }
                for name, server in servers.items()
            }
        )
        params: dict[str, Any] = {
            "cwd": workspace,
            "sandbox": "read-only",
            "approvalPolicy": "never",
            "ephemeral": True,
            "baseInstructions": system,
            "developerInstructions": developer,
            "config": {
                "features": isolation_features,
                "web_search": "disabled",
                **(
                    {"mcp_servers": isolation_servers}
                    if isolation_servers or disable_servers is None
                    else {}
                ),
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
        if model:
            params.update(modelProvider=model[0], model=model[1])
        started = await client.request("thread/start", params)
        thread_id = started["thread"]["id"]
        turn: dict[str, Any] = {
            "threadId": thread_id,
            "input": [{"type": "text", "text": prompt}],
        }
        if schema:
            turn["outputSchema"] = schema
        if model_receipt is not None:
            if (
                not model
                or started.get("model") != model[1]
                or started.get("modelProvider") != model[0]
            ):
                raise RuntimeError("Isolated planner model mismatch")
            turn.update(modelProvider=model[0], model=model[1])
            model_receipt.update(
                model=started["model"], provider=started["modelProvider"]
            )
        if effort is not None:
            turn["effort"] = effort
            if model_receipt is not None:
                model_receipt["requested_effort"] = effort
        started_turn = await client.request("turn/start", turn)
        turn_id = started_turn["turn"]["id"]
        if model_receipt is not None:
            model_receipt["turn_id"] = turn_id
        await asyncio.wait_for(terminal, timeout=timeout)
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
                await client.request("thread/unsubscribe", {"threadId": thread_id})
            except Exception:
                pass
        await client.close()
