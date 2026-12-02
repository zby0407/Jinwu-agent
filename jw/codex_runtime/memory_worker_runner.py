"""Run a JWMemory worker from a completed Codex native transcript."""

from __future__ import annotations

import hashlib
import json
import os
import sys
from pathlib import Path
from typing import Any

_REPO_ROOT = Path(__file__).resolve().parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))


def _default_state_dir() -> Path:
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg).expanduser() / "jw" if xdg else Path.home() / ".config" / "jw"
    return base / "codex_runtime" / "memory-workers"


_STATE_DIR = _default_state_dir()
_DELEGATION_NAMES = {
    "spawn_agent",
    "wait_agent",
    "close_agent",
    "multi_agent_v1spawn_agent",
    "multi_agent_v1wait_agent",
    "multi_agent_v1close_agent",
    "jw_subagent_start",
    "jw_subagent_wait",
    "jw_subagent_status",
    "jw_subagent_result",
}


def _text_content(content: Any) -> str:
    if not isinstance(content, list):
        return ""
    parts: list[str] = []
    for item in content:
        if isinstance(item, dict) and isinstance(item.get("text"), str):
            parts.append(item["text"])
    return "\n".join(parts)


def _stable_json(value: object) -> str:
    return json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str
    )


def _digest(trajectory: list[dict[str, Any]]) -> str:
    return hashlib.sha256(_stable_json(trajectory).encode("utf-8")).hexdigest()[:16]


def parse_codex_transcript(
    path: str | Path, *, source_type: str
) -> list[dict[str, Any]]:
    """Convert a Codex rollout into the compact trajectory memory workers consume."""
    trajectory: list[dict[str, Any]] = []
    delegation_call_ids: set[str] = set()
    try:
        lines = Path(path).read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    for line in lines:
        try:
            record = json.loads(line)
        except json.JSONDecodeError:
            continue
        if record.get("type") != "response_item" or not isinstance(
            record.get("payload"), dict
        ):
            continue
        payload = record["payload"]
        item_type = payload.get("type")
        if item_type == "message":
            role = payload.get("role")
            if role not in {"user", "assistant"}:
                continue
            text = _text_content(payload.get("content"))
            if not text.strip() or text.startswith("# AGENTS.md instructions"):
                continue
            trajectory.append(
                {"role": "human" if role == "user" else "ai", "content": text}
            )
        elif item_type == "function_call":
            name = str(payload.get("name") or "")
            call_id = str(payload.get("call_id") or payload.get("id") or "")
            namespace = str(payload.get("namespace") or "")
            canonical = name.removeprefix("mcp__jw__")
            is_delegation = (
                canonical in _DELEGATION_NAMES
                or name in _DELEGATION_NAMES
                or namespace.startswith("multi_agent")
            )
            if is_delegation:
                if call_id:
                    delegation_call_ids.add(call_id)
                if source_type == "turn":
                    continue
            try:
                args = json.loads(str(payload.get("arguments") or "{}"))
            except json.JSONDecodeError:
                args = {"_raw": str(payload.get("arguments") or "")}
            trajectory.append(
                {
                    "role": "ai",
                    "content": "",
                    "tool_calls": [
                        {
                            "name": canonical,
                            "args": args,
                            "id": call_id,
                            "type": "tool_call",
                        }
                    ],
                }
            )
        elif item_type == "function_call_output":
            call_id = str(payload.get("call_id") or "")
            if source_type == "turn" and call_id in delegation_call_ids:
                continue
            output = str(payload.get("output") or "")
            trajectory.append(
                {
                    "role": "tool",
                    "content": output[-12000:],
                    "tool_call_id": call_id,
                    "status": "success",
                }
            )
    return trajectory


def _marker_path(source_type: str, session_id: str, digest: str) -> Path:
    safe = "".join(
        ch if ch.isalnum() or ch in {"-", "_"} else "-" for ch in session_id
    )[:80]
    return _STATE_DIR / f"{source_type}-{safe}-{digest}.json"


def run_memory_worker(
    *,
    transcript_path: str,
    workspace: str,
    source_type: str,
    source_agent: str,
    session_id: str,
) -> dict[str, Any]:
    trajectory = parse_codex_transcript(transcript_path, source_type=source_type)
    if not trajectory:
        return {"status": "skipped", "reason": "empty_trajectory"}
    digest = _digest(trajectory)
    marker = _marker_path(source_type, session_id, digest)
    _STATE_DIR.mkdir(parents=True, exist_ok=True)
    if marker.exists():
        return {"status": "skipped", "reason": "already_processed", "digest": digest}
    marker.write_text(
        json.dumps({"status": "running", "digest": digest}, ensure_ascii=False),
        encoding="utf-8",
    )
    try:
        from jw.memory.agents import build_memory_worker_graph
        from jw.memory.launch import _memory_worker_user_prompt
        from jw.memory.project import resolve_project_id
        from jw.memory.source_context import MemorySourceContext
        from jw.memory.types import MemorySourceType
        from jw.paths import MEMORIES_DIR

        memory_source_type = MemorySourceType(source_type)
        workspace_path = Path(workspace).expanduser().resolve()
        context = MemorySourceContext(
            source_type=memory_source_type,
            memory_dir=Path(MEMORIES_DIR).expanduser(),
            workspace_dir=workspace_path,
            project_id=resolve_project_id(workspace_path),
            source_agent=source_agent,
            session_id=session_id,
            trajectory=trajectory,
            trajectory_digest=digest,
        )
        graph = build_memory_worker_graph(
            memory_source_type,
            memory_dir=context.memory_dir,
            workspace_dir=context.workspace_dir,
        )
        result = graph.invoke(
            {
                "messages": [
                    {"role": "user", "content": _memory_worker_user_prompt(context)}
                ]
            },
            config={
                "configurable": {
                    "thread_id": f"jwmemory-codex-{source_type}-{digest}",
                    "jwmemory_source_session_id": session_id,
                    "jwmemory_source_agent": source_agent,
                    "jwmemory_project_id": context.project_id,
                    "jwmemory_trajectory_digest": digest,
                }
            },
        )
        payload = {
            "status": "ok",
            "digest": digest,
            "result_type": type(result).__name__,
        }
    except Exception as exc:
        payload = {
            "status": "error",
            "digest": digest,
            "error": f"{type(exc).__name__}: {exc}",
        }
    marker.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return payload


def main() -> None:
    payload = json.loads(sys.stdin.read() or "{}")
    result = run_memory_worker(
        transcript_path=str(payload.get("transcript_path") or ""),
        workspace=str(payload.get("workspace") or payload.get("cwd") or ""),
        source_type=str(payload.get("source_type") or "subagent"),
        source_agent=str(
            payload.get("source_agent") or payload.get("agent_type") or "codex"
        ),
        session_id=str(payload.get("session_id") or payload.get("agent_id") or ""),
    )
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
