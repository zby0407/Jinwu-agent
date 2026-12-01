"""Run one legacy JW specialist graph as an isolated worker process."""

from __future__ import annotations

import asyncio
import json
import os
import sys
import uuid
from typing import Any


def _message_text(message: Any) -> str:
    content = getattr(message, "content", None)
    if isinstance(content, str):
        return content
    if isinstance(message, dict):
        content = message.get("content")
        if isinstance(content, str):
            return content
    if isinstance(content, list):
        parts: list[str] = []
        for item in content:
            if isinstance(item, dict) and isinstance(item.get("text"), str):
                parts.append(item["text"])
        return "".join(parts)
    return ""


def _compact(value: Any, limit: int = 1200) -> str:
    if isinstance(value, str):
        text = value
    else:
        try:
            text = json.dumps(value, ensure_ascii=False, default=str)
        except (TypeError, ValueError):
            text = str(value)
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _emit(payload: dict[str, Any]) -> None:
    print(json.dumps(payload, ensure_ascii=False, default=str), flush=True)


async def _run(name: str, task: str, workspace: str) -> dict[str, Any]:
    if workspace:
        os.environ["JW_WORKSPACE_DIR"] = workspace
    from jw.paths import set_active_workspace, set_workspace_root
    from jw.subagents._factory import build_async_subagent_graph

    if workspace:
        set_workspace_root(workspace)
        set_active_workspace(workspace)
    graph = build_async_subagent_graph(name)
    thread_id = f"codex-subagent-{uuid.uuid4()}"
    input_state = {"messages": [{"role": "user", "content": task}]}
    config = {"configurable": {"thread_id": thread_id}}
    _emit({"type": "agent_start", "agent": name, "threadId": thread_id})
    final_state: dict[str, Any] | None = None
    async for event in graph.astream_events(input_state, config=config, version="v2"):
        kind = event.get("event")
        data = event.get("data") if isinstance(event.get("data"), dict) else {}
        if kind == "on_tool_start":
            _emit(
                {
                    "type": "tool_start",
                    "name": str(event.get("name") or "tool"),
                    "input": _compact(data.get("input")),
                }
            )
        elif kind == "on_tool_end":
            _emit(
                {
                    "type": "tool_end",
                    "name": str(event.get("name") or "tool"),
                    "output": _compact(data.get("output")),
                }
            )
        elif kind == "on_chain_end":
            output = data.get("output")
            if isinstance(output, dict) and isinstance(output.get("messages"), list):
                final_state = output
    result = final_state or {}
    messages = result.get("messages") if isinstance(result, dict) else []
    final_text = ""
    if isinstance(messages, list):
        for message in reversed(messages):
            text = _message_text(message)
            if text.strip():
                final_text = text
                break
    return {
        "type": "final",
        "status": "ok",
        "agent": name,
        "threadId": thread_id,
        "result": final_text,
    }


def main() -> None:
    try:
        payload = json.loads(sys.stdin.read())
        result = asyncio.run(
            _run(
                str(payload.get("agent") or ""),
                str(payload.get("task") or ""),
                str(payload.get("workspace") or ""),
            )
        )
        _emit(result)
    except Exception as exc:
        _emit(
            {
                "type": "final",
                "status": "error",
                "error": f"{type(exc).__name__}: {exc}",
            }
        )
        raise SystemExit(1)


if __name__ == "__main__":
    main()
