"""Native git checkpointing for isolated JW task workspaces.

The workspace remains a normal directory that the agent can inspect and use with
standard git commands.  JW only adds three pieces of automation: initialize the
repository, provide a conservative local ignore file, and create best-effort
checkpoints after model turns. Normal inputs, receipts, scripts, reports and
figures are tracked; runtime noise and individual oversized files are excluded.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import threading
from pathlib import Path
from typing import Any

MAX_TRACKED_FILE_BYTES = 32 * 1024 * 1024
_MANAGED_BEGIN = "# BEGIN JW WORKSPACE MANAGED"
_MANAGED_END = "# END JW WORKSPACE MANAGED"
_LOCK = threading.RLock()


def _managed_gitignore_block() -> str:
    return f"""{_MANAGED_BEGIN}
# Large tool transcripts can be bulky operational noise. Deterministic
# receipts, inputs, scripts, notes, reports and figures are tracked normally;
# the checkpoint size guard below excludes individual oversized binary/data files.
large_tool_results/
conversation_history/

# Runtime and dependency noise.
__pycache__/
*.py[cod]
node_modules/
.venv/
venv/
.DS_Store
{_MANAGED_END}
"""


def _git(
    workspace: Path, args: list[str], *, timeout: float = 10
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "-C", str(workspace), *args],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )


def _result(enabled: bool, status: str, **extra: Any) -> dict[str, Any]:
    return {"enabled": enabled, "status": status, **extra}


def _ensure_gitignore(workspace: Path) -> None:
    path = workspace / ".gitignore"
    block = _managed_gitignore_block()
    if not path.exists():
        path.write_text(block, encoding="utf-8")
        return
    text = path.read_text(encoding="utf-8", errors="replace")
    if _MANAGED_BEGIN in text and _MANAGED_END in text:
        start = text.index(_MANAGED_BEGIN)
        end = text.index(_MANAGED_END, start) + len(_MANAGED_END)
        updated = f"{text[:start]}{block.strip()}{text[end:]}"
        if not updated.endswith("\n"):
            updated += "\n"
        path.write_text(updated, encoding="utf-8")
        return
    separator = "" if not text or text.endswith("\n") else "\n"
    path.write_text(f"{text}{separator}\n{block}", encoding="utf-8")


def _unstage_oversized_files(workspace: Path) -> list[str]:
    """Remove oversized working files from the index after ``git add -A``.

    Git cannot express a size limit in .gitignore. Scientific tasks can produce
    very large intermediate tables or arrays; those remain in the workspace but
    should not make every checkpoint expensive. The limit is deliberately high
    so normal reports, figures, scripts and small data packages are versioned.
    """

    listed = _git(workspace, ["diff", "--cached", "--name-only", "-z"])
    if listed.returncode != 0:
        return []
    skipped: list[str] = []
    for relative in listed.stdout.split("\0"):
        if not relative:
            continue
        path = workspace / relative
        try:
            if not path.is_file() or path.stat().st_size <= MAX_TRACKED_FILE_BYTES:
                continue
        except OSError:
            continue
        restored = _git(workspace, ["restore", "--staged", "--", relative])
        if restored.returncode != 0:
            _git(workspace, ["reset", "-q", "--", relative])
        skipped.append(relative)
    return skipped


def _commit_staged_changes(workspace: Path, message: str) -> dict[str, Any]:
    add = _git(workspace, ["add", "-A", "--", "."], timeout=20)
    if add.returncode != 0:
        return _result(True, "error", error=add.stderr.strip() or "git add failed")
    skipped = _unstage_oversized_files(workspace)
    diff = _git(workspace, ["diff", "--cached", "--quiet", "--"])
    if diff.returncode == 0:
        return _result(True, "no_changes", oversized_skipped=skipped)
    if diff.returncode != 1:
        return _result(
            True,
            "error",
            error=diff.stderr.strip() or "unable to inspect staged workspace changes",
            oversized_skipped=skipped,
        )
    commit = _git(
        workspace,
        [
            "-c",
            "user.name=Jinwu Workspace",
            "-c",
            "user.email=jinwu-workspace@localhost",
            "commit",
            "--no-gpg-sign",
            "-m",
            message,
        ],
        timeout=30,
    )
    if commit.returncode != 0:
        stderr = commit.stderr.strip() or commit.stdout.strip()
        if "nothing to commit" in stderr:
            return _result(True, "no_changes", oversized_skipped=skipped)
        return _result(
            True,
            "error",
            error=stderr or "git commit failed",
            oversized_skipped=skipped,
        )
    revision = _git(workspace, ["rev-parse", "--short", "HEAD"])
    return _result(
        True,
        "committed",
        commit=revision.stdout.strip() if revision.returncode == 0 else "",
        oversized_skipped=skipped,
    )


def _ensure_workspace_git_locked(workspace: Path) -> dict[str, Any]:
    if os.environ.get("JW_WORKSPACE_GIT", "1").strip().lower() in {
        "0",
        "false",
        "no",
        "off",
    }:
        return _result(False, "disabled", reason="JW_WORKSPACE_GIT is disabled")
    if shutil.which("git") is None:
        return _result(False, "unavailable", reason="git executable not found")
    if not workspace.is_dir():
        return _result(False, "skipped", reason="workspace directory does not exist")
    if not (workspace / "task.json").is_file():
        return _result(False, "skipped", reason="not a JW task workspace")

    try:
        inside = _git(workspace, ["rev-parse", "--is-inside-work-tree"])
        top_level = _git(workspace, ["rev-parse", "--show-toplevel"])
        try:
            owns_repository = (
                top_level.returncode == 0
                and Path(top_level.stdout.strip()).resolve() == workspace
            )
        except OSError:
            owns_repository = False
        if (
            inside.returncode != 0
            or inside.stdout.strip() != "true"
            or not owns_repository
        ):
            initialized = _git(workspace, ["init", "-b", "main"])
            if initialized.returncode != 0:
                initialized = _git(workspace, ["init"])
                if initialized.returncode == 0:
                    _git(workspace, ["checkout", "-B", "main"])
            if initialized.returncode != 0:
                return _result(
                    False,
                    "error",
                    reason=initialized.stderr.strip() or "git init failed",
                )

        _ensure_gitignore(workspace)
        head = _git(workspace, ["rev-parse", "--verify", "HEAD"])
        if head.returncode != 0:
            return _commit_staged_changes(workspace, "Initialize task workspace")
        return _result(True, "ready")
    except (OSError, subprocess.TimeoutExpired) as exc:
        return _result(False, "error", reason=f"{type(exc).__name__}: {exc}")


def ensure_workspace_git(workspace: str | Path) -> dict[str, Any]:
    """Initialize native git in one task workspace, best-effort and local-only."""

    root = Path(workspace).expanduser().resolve()
    with _LOCK:
        return _ensure_workspace_git_locked(root)


def checkpoint_workspace_git(workspace: str | Path, message: str) -> dict[str, Any]:
    """Create one best-effort checkpoint commit for the current workspace state."""

    root = Path(workspace).expanduser().resolve()
    with _LOCK:
        ensured = _ensure_workspace_git_locked(root)
        if not ensured.get("enabled"):
            return ensured
        try:
            return _commit_staged_changes(
                root,
                message.strip() or "Checkpoint task workspace",
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            return _result(True, "error", error=f"{type(exc).__name__}: {exc}")
