"""Run a JWMemory worker from a completed Codex native transcript."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import Any

_REPO_ROOT = Path(__file__).resolve().parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))


def _default_state_dir() -> Path:
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg).expanduser() / "jw" if xdg else Path.home() / ".config" / "jw"
    return base / "codex_runtime" / "memory-workers"


_INITIAL_STATE_DIR = _default_state_dir()
_STATE_DIR = _INITIAL_STATE_DIR
_MAX_TOOL_OUTPUT_CHARS = 4000
_MAX_MESSAGE_CHARS = 12000
_MAX_TRAJECTORY_CHARS = 60000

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

_INJECTED_BLOCK_TAGS = (
    "runtime_context",
    "memory_instructions",
    "observation_memory",
    "profile_memory",
    "memory-context",
    "knowledge_context",
    "experiment_ledger_recent",
    "jinwu_bot_role",
    "jw_turn_scope",
    "research_orchestration",
    "research_routing",
    "flare_forecast_directive",
    "flare_forecast_delivery",
)

_INJECTED_BLOCK_RE = re.compile(
    r"<(?P<tag>"
    + "|".join(re.escape(tag) for tag in _INJECTED_BLOCK_TAGS)
    + r")\b[^>]*>.*?</(?P=tag)>",
    re.DOTALL | re.IGNORECASE,
)


def _state_dir() -> Path:
    if _STATE_DIR != _INITIAL_STATE_DIR:
        return _STATE_DIR
    return _default_state_dir()


def _resolve_memories_dir() -> Path:
    env_dir = (
        os.environ.get("JW_MEMORIES_DIR", "").strip()
        or os.environ.get("JW_MEMORY_DIR", "").strip()
    )
    if env_dir:
        return Path(env_dir).expanduser()
    from jw.paths import MEMORIES_DIR

    return Path(MEMORIES_DIR).expanduser()


def _text_content(content: Any) -> str:
    if not isinstance(content, list):
        return ""
    parts: list[str] = []
    for item in content:
        if isinstance(item, dict) and isinstance(item.get("text"), str):
            parts.append(item["text"])
    return "\n".join(parts)


def strip_injected_context_blocks(text: str) -> str:
    """Remove hook-injected system/memory/runtime XML blocks from transcript text."""
    if not text:
        return ""
    cleaned = _INJECTED_BLOCK_RE.sub("", text)
    # Collapse excessive blank lines left behind by stripped blocks.
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    if cleaned.startswith("# AGENTS.md instructions"):
        return ""
    return cleaned


def _stable_json(value: object) -> str:
    return json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str
    )


def _digest(trajectory: list[dict[str, Any]]) -> str:
    return hashlib.sha256(_stable_json(trajectory).encode("utf-8")).hexdigest()[:16]


def _safe_session_key(session_id: str) -> str:
    return (
        "".join(ch if ch.isalnum() or ch in {"-", "_"} else "-" for ch in session_id)[
            :80
        ]
        or "unknown"
    )


def _cursor_path(source_type: str, session_id: str) -> Path:
    return _state_dir() / f"cursor-{source_type}-{_safe_session_key(session_id)}.json"


def _read_cursor(source_type: str, session_id: str, transcript_path: str) -> int:
    path = _cursor_path(source_type, session_id)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return 0
    if not isinstance(data, dict):
        return 0
    if str(data.get("transcript_path") or "") != str(transcript_path):
        return 0
    offset = data.get("line_offset", 0)
    return int(offset) if isinstance(offset, int) and offset >= 0 else 0


def _write_cursor(
    source_type: str,
    session_id: str,
    transcript_path: str,
    *,
    line_offset: int,
    digest: str,
) -> None:
    path = _cursor_path(source_type, session_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "transcript_path": str(transcript_path),
        "line_offset": int(line_offset),
        "last_digest": digest,
        "updated_at": time.time(),
    }
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, path)


def _slice_latest_turn(trajectory: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Slice trajectory from the latest real human message onward."""
    for idx in range(len(trajectory) - 1, -1, -1):
        if trajectory[idx].get("role") == "human":
            return trajectory[idx:]
    return trajectory


def _cap_trajectory(
    trajectory: list[dict[str, Any]], *, max_chars: int = _MAX_TRAJECTORY_CHARS
) -> list[dict[str, Any]]:
    """Keep the most recent items within a bounded character budget."""
    if max_chars <= 0 or not trajectory:
        return trajectory
    kept: list[dict[str, Any]] = []
    total = 0
    for item in reversed(trajectory):
        size = len(_stable_json(item))
        if kept and total + size > max_chars:
            break
        kept.append(item)
        total += size
    kept.reverse()
    return kept


def parse_codex_transcript(
    path: str | Path,
    *,
    source_type: str,
    start_line: int = 0,
    latest_turn_only: bool | None = None,
    max_chars: int = _MAX_TRAJECTORY_CHARS,
) -> list[dict[str, Any]]:
    """Convert a Codex rollout slice into the compact trajectory memory workers consume."""
    trajectory, _total_lines = _parse_codex_transcript_with_offset(
        path,
        source_type=source_type,
        start_line=start_line,
        latest_turn_only=latest_turn_only,
        max_chars=max_chars,
    )
    return trajectory


def _parse_codex_transcript_with_offset(
    path: str | Path,
    *,
    source_type: str,
    start_line: int = 0,
    latest_turn_only: bool | None = None,
    max_chars: int = _MAX_TRAJECTORY_CHARS,
) -> tuple[list[dict[str, Any]], int]:
    """Parse transcript lines from `start_line` and return `(trajectory, total_lines)`."""
    trajectory: list[dict[str, Any]] = []
    delegation_call_ids: set[str] = set()
    try:
        all_lines = Path(path).read_text(encoding="utf-8").splitlines()
    except OSError:
        return [], 0
    total_lines = len(all_lines)
    # Handle truncated/rotated rollouts gracefully by resetting offset.
    effective_start = start_line if 0 <= start_line <= total_lines else 0
    lines = all_lines[effective_start:]
    omit_delegations = source_type in {"turn", "pre_compress"}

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
            raw_text = _text_content(payload.get("content"))
            cleaned = strip_injected_context_blocks(raw_text)
            if not cleaned:
                continue
            if len(cleaned) > _MAX_MESSAGE_CHARS:
                cleaned = (
                    cleaned[: _MAX_MESSAGE_CHARS // 2]
                    + "\n...\n"
                    + cleaned[-(_MAX_MESSAGE_CHARS // 2) :]
                )
            trajectory.append(
                {"role": "human" if role == "user" else "ai", "content": cleaned}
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
                if omit_delegations:
                    continue
            try:
                args = json.loads(str(payload.get("arguments") or "{}"))
            except json.JSONDecodeError:
                args = {"_raw": str(payload.get("arguments") or "")[:2000]}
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
            if omit_delegations and call_id in delegation_call_ids:
                continue
            output = strip_injected_context_blocks(str(payload.get("output") or ""))
            if not output:
                continue
            trajectory.append(
                {
                    "role": "tool",
                    "content": output[-_MAX_TOOL_OUTPUT_CHARS:],
                    "tool_call_id": call_id,
                    "status": "success",
                }
            )

    if latest_turn_only is None:
        latest_turn_only = source_type == "turn" and effective_start == 0
    if latest_turn_only and trajectory:
        trajectory = _slice_latest_turn(trajectory)

    trajectory = _cap_trajectory(trajectory, max_chars=max_chars)
    return trajectory, total_lines


def _marker_path(source_type: str, session_id: str, digest: str) -> Path:
    return _state_dir() / f"{source_type}-{_safe_session_key(session_id)}-{digest}.json"


def _resolve_memory_source_type(source_type: str):
    from jw.memory.types import MemorySourceType

    try:
        return MemorySourceType(source_type)
    except ValueError:
        if source_type == "pre_compress":
            return MemorySourceType.TURN
        raise


_OBSERVATION_ID_RE = re.compile(r"\b(O-[0-9a-f]{8,32})\b", re.IGNORECASE)


def credit_hindsight_hits_from_text(
    *,
    text: str,
    memory_dir: str | Path,
    project_id: str | None = None,
    bot_id: str | None = None,
) -> list[str]:
    """Credit ``hit_count`` on any active hindsight_rule IDs referenced in assistant output."""
    if not text:
        return []
    candidate_ids = list(
        dict.fromkeys(
            "O-" + match[2:].lower() for match in _OBSERVATION_ID_RE.findall(text)
        )
    )
    if not candidate_ids:
        return []
    try:
        from jw.memory.observations.store import record_hindsight_hit
    except Exception:
        return []
    credited: list[str] = []
    for obs_id in candidate_ids:
        try:
            if record_hindsight_hit(
                memory_dir=memory_dir,
                project_id=project_id,
                observation_id=obs_id,
                bot_id=bot_id,
            ):
                credited.append(obs_id)
        except Exception:
            continue
    return credited


def run_memory_worker(
    *,
    transcript_path: str,
    workspace: str,
    source_type: str,
    source_agent: str,
    session_id: str,
    agent_context: str = "",
    bot_id: str = "",
    hindsight_credited: bool = False,
) -> dict[str, Any]:
    effective_context = agent_context.strip()
    effective_bot_id = bot_id.strip() or ("jinwu" if effective_context == "bot" else "")
    if not effective_context:
        if source_type == "pre_compress":
            effective_context = "pre_compress"
        elif source_type == "subagent":
            effective_context = "subagent"
        else:
            effective_context = "primary"

    start_line = _read_cursor(source_type, session_id, transcript_path)
    trajectory, total_lines = _parse_codex_transcript_with_offset(
        transcript_path,
        source_type=source_type,
        start_line=start_line,
        latest_turn_only=(source_type == "turn" and start_line == 0),
    )
    if not trajectory:
        if total_lines > start_line:
            _write_cursor(
                source_type,
                session_id,
                transcript_path,
                line_offset=total_lines,
                digest="empty",
            )
        return {"status": "skipped", "reason": "empty_trajectory"}
    digest = _digest(trajectory)
    marker = _marker_path(source_type, session_id, digest)
    _state_dir().mkdir(parents=True, exist_ok=True)
    if marker.exists():
        try:
            previous = json.loads(marker.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            previous = {}
        if previous.get("status") == "ok":
            if total_lines > start_line:
                _write_cursor(
                    source_type,
                    session_id,
                    transcript_path,
                    line_offset=total_lines,
                    digest=digest,
                )
            return {
                "status": "skipped",
                "reason": "already_processed",
                "digest": digest,
            }
    marker.write_text(
        json.dumps({"status": "running", "digest": digest}, ensure_ascii=False),
        encoding="utf-8",
    )
    try:
        from jw.memory.project import resolve_project_id
        from jw.memory.runtime import run_worker_blocking
        from jw.memory.source_context import MemorySourceContext

        memory_source_type = _resolve_memory_source_type(source_type)
        workspace_path = Path(workspace).expanduser().resolve()
        resolved_memory_dir = _resolve_memories_dir()
        resolved_project_id = resolve_project_id(workspace_path)
        if not hindsight_credited:
            ai_text = "\n".join(
                str(msg.get("content") or "")
                for msg in trajectory
                if msg.get("role") == "ai"
            )
            credit_hindsight_hits_from_text(
                text=ai_text,
                memory_dir=resolved_memory_dir,
                project_id=resolved_project_id,
                bot_id=effective_bot_id or None,
            )
        context = MemorySourceContext(
            source_type=memory_source_type,
            memory_dir=resolved_memory_dir,
            workspace_dir=workspace_path,
            project_id=resolved_project_id,
            source_agent=source_agent,
            session_id=session_id,
            trajectory=trajectory,
            trajectory_digest=digest,
        )
        payload = dict(
            run_worker_blocking(
                context,
                agent_context=effective_context,
                bot_id=effective_bot_id or None,
                raw_source_type=source_type,
            ),
            digest=digest,
        )
        if payload.get("status") == "ok" and total_lines > start_line:
            _write_cursor(
                source_type,
                session_id,
                transcript_path,
                line_offset=total_lines,
                digest=digest,
            )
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
        agent_context=str(payload.get("agent_context") or ""),
        bot_id=str(payload.get("bot_id") or ""),
        hindsight_credited=bool(payload.get("hindsight_credited", False)),
    )
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
