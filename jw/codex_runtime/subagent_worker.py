"""Run a Codex-native dispatch for one bounded JW specialist job."""

from __future__ import annotations

import asyncio
import json
import os
import signal
import sys
import uuid
from typing import Any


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


def _canonical_type(value: Any) -> str:
    return "".join(
        character for character in str(value or "").lower() if character.isalnum()
    )


def _item_text(item: dict[str, Any]) -> str:
    text = item.get("text") or item.get("aggregatedOutput")
    if isinstance(text, str):
        return text
    content = item.get("content")
    if isinstance(content, list):
        return "".join(
            part["text"]
            for part in content
            if isinstance(part, dict) and isinstance(part.get("text"), str)
        )
    return ""


def _event_payload(event: dict[str, Any]) -> dict[str, Any]:
    if _canonical_type(event.get("type")) == "eventmsg":
        payload = event.get("payload")
        if isinstance(payload, dict):
            return payload
    return event


def _progress_event(event: dict[str, Any]) -> dict[str, Any] | None:
    event_type = _canonical_type(event.get("type"))
    item = event.get("item")
    if not isinstance(item, dict):
        return None
    item_type = _canonical_type(item.get("type"))
    if item_type in {"commandexecution", "mcptoolcall", "collabtoolcall"}:
        name = str(
            item.get("tool")
            or item.get("toolName")
            or item.get("tool_name")
            or item_type
        )
        if event_type == "itemstarted":
            return {
                "type": "tool_start",
                "name": name,
                "input": _compact(item.get("arguments") or item.get("command")),
            }
        if event_type == "itemcompleted":
            return {
                "type": "tool_end",
                "name": name,
                "output": _compact(
                    item.get("result")
                    or item.get("aggregatedOutput")
                    or item.get("status")
                ),
            }
    if item_type in {"agentmessage", "assistantmessage"} and event_type == "itemdelta":
        delta = event.get("delta")
        if isinstance(delta, str) and delta:
            return {"type": "agent_progress", "text": _compact(delta)}
    return None


def _final_message(event: dict[str, Any]) -> str:
    event = _event_payload(event)
    item = event.get("item")
    if (
        not isinstance(item, dict)
        or _canonical_type(event.get("type")) != "itemcompleted"
        or _canonical_type(item.get("type")) not in {"agentmessage", "assistantmessage"}
        or item.get("phase") == "commentary"
    ):
        return ""
    return _item_text(item)


async def _run(name: str, task: str, workspace: str) -> dict[str, Any]:
    from jw.codex_runtime.agent_settings import OWNER
    from jw.codex_runtime.process import (
        CodexAppServerProcess,
        codex_config_overrides,
        codex_process_environment,
    )
    from jw.codex_runtime.jw_integrations import (
        jw_custom_agent_config_overrides,
        jw_developer_instruction_overrides,
        jw_mcp_config_overrides,
    )

    workspace = str(os.path.abspath(os.path.expanduser(workspace or os.getcwd())))
    os.environ["JW_WORKSPACE_DIR"] = workspace
    runtime = CodexAppServerProcess()
    process: asyncio.subprocess.Process | None = None
    stderr_task: asyncio.Task[bytes] | None = None
    loop = asyncio.get_running_loop()
    current_task = asyncio.current_task()
    if current_task is not None:
        try:
            loop.add_signal_handler(signal.SIGTERM, current_task.cancel)
        except (NotImplementedError, RuntimeError):
            pass
    try:
        await runtime.ensure_started()
        env = codex_process_environment(runtime.codex_home)
        env["JW_WORKSPACE_DIR"] = workspace
        env["JW_CODEX_RUNTIME_STATE_DIR"] = str(runtime.state_dir.resolve())

        job_thread_id = f"codex-specialist-{uuid.uuid4()}"
        specialist_message = (
            f"JINWU_SPECIALIST:{name}\nWorkspace: {workspace}\nTask:\n{task}"
        )
        prompt = (
            "Dispatch this task to exactly one Codex-native custom sub-agent. "
            f"Call `spawn_agent` with `agent_type` exactly `{OWNER.get(name, name)}` and use the "
            "following complete message for the child. Do not perform the task "
            "yourself, do not call other tools, and wait for that child to finish "
            "before returning its result. Preserve the child’s result faithfully.\n\n"
            f"{specialist_message}"
        )
        _emit({"type": "agent_start", "agent": name, "threadId": job_thread_id})
        process = await asyncio.create_subprocess_exec(
            runtime.binary,
            "exec",
            "--json",
            "--ephemeral",
            "--enable",
            "multi_agent_v2",
            *codex_config_overrides(),
            *jw_mcp_config_overrides(state_dir=runtime.state_dir),
            *jw_custom_agent_config_overrides(runtime.codex_home),
            *jw_developer_instruction_overrides(),
            "--sandbox",
            "workspace-write",
            "--cd",
            workspace,
            prompt,
            cwd=workspace,
            env=env,
            stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stderr_task = asyncio.create_task(process.stderr.read())
        final_text = ""
        if process.stdout is not None:
            async for raw_line in process.stdout:
                try:
                    event = json.loads(raw_line.decode("utf-8", errors="replace"))
                except json.JSONDecodeError:
                    continue
                if not isinstance(event, dict):
                    continue
                event = _event_payload(event)
                progress = _progress_event(event)
                if progress is not None:
                    _emit(progress)
                candidate = _final_message(event)
                if candidate.strip():
                    final_text = candidate
                if _canonical_type(event.get("type")) == "turncompleted":
                    result = event.get("result")
                    if isinstance(result, str) and result.strip():
                        final_text = result
        returncode = await process.wait()
        stderr = (await stderr_task).decode("utf-8", errors="replace")[-4000:]
        if returncode != 0:
            raise RuntimeError(
                stderr or f"Codex specialist dispatch exited with {returncode}"
            )
        if not final_text.strip():
            raise RuntimeError(
                "Codex specialist dispatch completed without a final answer"
            )
        return {
            "type": "final",
            "status": "ok",
            "agent": name,
            "threadId": job_thread_id,
            "result": final_text,
        }
    except asyncio.CancelledError:
        if process is not None and process.returncode is None:
            try:
                process.terminate()
            except ProcessLookupError:
                pass
            try:
                await asyncio.wait_for(process.wait(), timeout=5)
            except TimeoutError:
                process.kill()
                await process.wait()
        if stderr_task is not None:
            await stderr_task
        raise
    finally:
        if runtime._process is not None:
            await asyncio.to_thread(runtime.shutdown_owned_process)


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
