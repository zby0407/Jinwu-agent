"""Read-only, isolated recomputation tools for the critic specialist."""

from __future__ import annotations

import json
import os
import shlex
import shutil
import subprocess
import tempfile
from hashlib import sha256
from pathlib import Path

from langchain_core.runnables import RunnableConfig
from langchain_core.tools import tool

from jw.workspaces import resolve_scoped_path, workspace_root_from_config

from .registry import register_tool_bundle


def _digest(path: Path) -> str:
    digest = sha256()
    if path.is_file():
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
    else:
        for child in sorted(item for item in path.rglob("*") if item.is_file()):
            digest.update(str(child.relative_to(path)).encode("utf-8"))
            with child.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
    return digest.hexdigest()


def _copy_input(source: Path, sandbox: Path, relative: str) -> None:
    target = sandbox / relative
    target.parent.mkdir(parents=True, exist_ok=True)
    if source.is_dir():
        shutil.copytree(source, target, symlinks=False)
    else:
        shutil.copy2(source, target)


def _isolated_command(
    command: list[str], sandbox: Path, workspace: Path
) -> tuple[list[str], str]:
    """Deny child-process writes to the source workspace where supported."""
    if os.name != "posix" or not Path("/usr/bin/sandbox-exec").exists():
        return command, "post_run_integrity_check"
    escaped_workspace = str(workspace).replace("\\", "\\\\").replace('"', '\\"')
    profile = (
        "(version 1) (allow default) "
        f'(deny file-write* (subpath "{escaped_workspace}"))'
    )
    return ["/usr/bin/sandbox-exec", "-p", profile, "--", *command], "os_write_denial"


@tool
def critic_isolated_recalculate(
    command: str,
    input_paths: list[str],
    timeout_seconds: int = 120,
    config: RunnableConfig = None,
) -> str:
    """Run a reproducible command against a temporary copy of task inputs.

    Paths are task-workspace relative. The original files are hashed before
    and after the run, while the command runs with its cwd in a disposable
    sandbox containing only the requested copies.
    """
    try:
        workspace = workspace_root_from_config(config).resolve()
        if not input_paths:
            raise ValueError("input_paths must contain at least one workspace path")
        if len(input_paths) > 32:
            raise ValueError("input_paths may contain at most 32 paths")
        bounded_timeout = max(1, min(int(timeout_seconds), 600))
        parsed_command = shlex.split(command)
        if not parsed_command:
            raise ValueError("command must not be empty")
        sources: list[tuple[Path, str]] = []
        before: dict[str, str] = {}
        for raw_path in input_paths:
            relative = Path(raw_path)
            if relative.is_absolute() or ".." in relative.parts:
                raise ValueError(
                    f"input path must stay within the task workspace: {raw_path}"
                )
            source = resolve_scoped_path(raw_path, config)
            if not source.exists() or source.is_symlink():
                raise ValueError(f"input path is missing or symbolic: {raw_path}")
            sources.append((source, raw_path))
            before[raw_path] = _digest(source)

        with tempfile.TemporaryDirectory(prefix="jw-critic-") as temporary:
            sandbox = Path(temporary)
            for source, relative in sources:
                _copy_input(source, sandbox, relative)
            isolated_command, isolation_mode = _isolated_command(
                parsed_command, sandbox, workspace
            )
            completed = subprocess.run(
                isolated_command,
                cwd=sandbox,
                capture_output=True,
                text=True,
                timeout=bounded_timeout,
                check=False,
            )
            after = {raw_path: _digest(source) for source, raw_path in sources}
            return json.dumps(
                {
                    "status": "ok" if completed.returncode == 0 else "failed",
                    "command": parsed_command,
                    "isolation_mode": isolation_mode,
                    "copied_inputs": [raw_path for _, raw_path in sources],
                    "returncode": completed.returncode,
                    "return_code": completed.returncode,
                    "stdout": completed.stdout[-20000:],
                    "stderr": completed.stderr[-20000:],
                    "sandbox_discarded": True,
                    "original_inputs_unchanged": before == after,
                    "input_unchanged": before == after,
                    "input_sha256_before": before,
                    "input_sha256_after": after,
                },
                ensure_ascii=False,
            )
    except subprocess.TimeoutExpired as exc:
        return json.dumps(
            {
                "status": "timeout",
                "timeout_seconds": bounded_timeout,
                "error": str(exc),
            },
            ensure_ascii=False,
        )
    except Exception as exc:
        return json.dumps(
            {"status": "error", "error_type": type(exc).__name__, "error": str(exc)},
            ensure_ascii=False,
        )


CRITIC_TOOLS = [critic_isolated_recalculate]
register_tool_bundle("critic-review", CRITIC_TOOLS, include_in_main=False)

__all__ = ["CRITIC_TOOLS", "critic_isolated_recalculate"]
