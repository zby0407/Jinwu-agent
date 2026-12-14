"""Native git checkpointing for isolated JW task workspaces.

The workspace remains a normal directory that the agent can inspect and use with
standard git commands.  JW only adds three pieces of automation: initialize the
repository, provide a conservative local ignore file, and create best-effort
checkpoints after model turns. Normal inputs, receipts, scripts, reports and
figures are tracked; runtime noise and individual oversized files are excluded.
"""

from __future__ import annotations

import os
import json
import hashlib
import re
import shutil
import subprocess
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

MAX_TRACKED_FILE_BYTES = 32 * 1024 * 1024
_MANAGED_BEGIN = "# BEGIN JW WORKSPACE MANAGED"
_MANAGED_END = "# END JW WORKSPACE MANAGED"
_LOCK = threading.RLock()
_EXPERIMENTS_FILE = ".jw-experiments.json"
_EXPERIMENT_PREFIX = "experiment/"
_SAFE_EXPERIMENT_NAME = re.compile(r"[^A-Za-z0-9._-]+")


def _managed_gitignore_block() -> str:
    return f"""{_MANAGED_BEGIN}
# Large tool transcripts can be bulky operational noise. Deterministic
# receipts, inputs, scripts, notes, reports and figures are tracked normally;
# the checkpoint size guard below excludes individual oversized binary/data files.
large_tool_results/
conversation_history/

# Runtime and dependency noise.
.worktrees/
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


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _experiment_name(value: str) -> str:
    name = _SAFE_EXPERIMENT_NAME.sub("-", value.strip()).strip("-._")
    if not name or name in {".", ".."} or len(name) > 80:
        raise ValueError(
            "experiment name must contain letters, numbers, '.', '_' or '-'"
        )
    return name


def _experiment_path(workspace: Path, branch: str) -> Path:
    if not branch.startswith(_EXPERIMENT_PREFIX):
        raise ValueError("invalid experiment branch")
    return workspace / ".worktrees" / branch[len(_EXPERIMENT_PREFIX) :]


def _read_experiments(workspace: Path) -> list[dict[str, Any]]:
    git_dir = _experiment_git(workspace, ["rev-parse", "--git-dir"])
    if git_dir.returncode != 0:
        return []
    path = (workspace / git_dir.stdout.strip()).resolve() / _EXPERIMENTS_FILE
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return payload if isinstance(payload, list) else []


def _write_experiments(workspace: Path, records: list[dict[str, Any]]) -> None:
    git_dir = _experiment_git(workspace, ["rev-parse", "--git-dir"])
    if git_dir.returncode != 0:
        raise RuntimeError("unable to locate project Git metadata directory")
    path = (workspace / git_dir.stdout.strip()).resolve() / _EXPERIMENTS_FILE
    temporary = path.with_suffix(".tmp")
    temporary.write_text(
        json.dumps(records, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    os.replace(temporary, path)


def _experiment_git(
    workspace: Path, args: list[str], *, timeout: float = 30.0
) -> subprocess.CompletedProcess[str]:
    return _git(workspace, args, timeout=timeout)


def _protect_inputs(workspace: Path) -> None:
    inputs = workspace / "inputs"
    if not inputs.is_dir():
        return
    for path in [inputs, *inputs.rglob("*")]:
        try:
            mode = path.stat().st_mode
            path.chmod(mode & ~0o222)
        except OSError:
            continue


def _unprotect_inputs(workspace: Path) -> None:
    inputs = workspace / "inputs"
    if not inputs.is_dir():
        return
    for path in [*inputs.rglob("*"), inputs]:
        try:
            path.chmod(path.stat().st_mode | 0o200)
        except OSError:
            continue


def _experiment_diff(workspace: Path, branch: str) -> dict[str, Any]:
    base = _experiment_git(workspace, ["symbolic-ref", "--short", "HEAD"])
    base_branch = base.stdout.strip() if base.returncode == 0 else "main"
    diff = _experiment_git(workspace, ["diff", "--stat", f"{base_branch}...{branch}"])
    name_status = _experiment_git(
        workspace, ["diff", "--name-status", f"{base_branch}...{branch}"]
    )
    files = []
    for line in name_status.stdout.splitlines():
        parts = line.split("\t")
        if len(parts) >= 2:
            files.append({"status": parts[0], "path": parts[-1]})
    return {
        "summary": diff.stdout.strip(),
        "files": files[:100],
        "files_changed": len(files),
    }


def _experiment_data_fingerprint(workspace: Path) -> str | None:
    try:
        manifest = json.loads(
            (workspace / "input_manifest.json").read_text(encoding="utf-8")
        )
    except (OSError, ValueError, json.JSONDecodeError):
        return None
    inputs = manifest.get("project_inputs") if isinstance(manifest, dict) else None
    if not isinstance(inputs, list):
        return None
    material = [
        {"path": item.get("path"), "sha256": item.get("sha256")}
        for item in inputs
        if isinstance(item, dict) and item.get("path") and item.get("sha256")
    ]
    if not material:
        return None
    encoded = json.dumps(
        sorted(material, key=lambda item: item["path"]),
        sort_keys=True,
        separators=(",", ":"),
    )
    return "sha256:" + hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _experiment_changed_variables(diff: dict[str, Any]) -> list[str]:
    return [str(item["path"]) for item in diff.get("files", []) if item.get("path")]


def _ledger_root(root: Path, project_shared: str | Path | None) -> Path:
    if project_shared:
        return Path(project_shared)
    project = root.parent.parent if root.parent.name == "runs" else root.parent
    return project / "shared"


def exp_branch_start(
    workspace: str | Path,
    name: str,
    hypothesis: str = "",
    metrics: dict[str, Any] | None = None,
    project_shared: str | Path | None = None,
) -> dict[str, Any]:
    """Lazily create an isolated project experiment worktree."""

    root = Path(workspace).expanduser().resolve()
    with _LOCK:
        ensured = _ensure_workspace_git_locked(root)
        if not ensured.get("enabled"):
            return {
                "status": "error",
                "error": ensured.get("reason", "git unavailable"),
            }
        safe_name = _experiment_name(name)
        branch = f"{_EXPERIMENT_PREFIX}{safe_name}"
        records = _read_experiments(root)
        existing = next(
            (item for item in records if item.get("branch") == branch), None
        )
        if existing and existing.get("status") == "active":
            return {**existing, "worktree": str(_experiment_path(root, branch))}
        worktree = _experiment_path(root, branch)
        if worktree.exists():
            raise ValueError(f"experiment worktree already exists: {safe_name}")
        base = _experiment_git(root, ["symbolic-ref", "--short", "HEAD"])
        base_branch = base.stdout.strip() if base.returncode == 0 else "main"
        result = _experiment_git(
            root, ["worktree", "add", "-b", branch, str(worktree), base_branch]
        )
        if result.returncode != 0:
            raise RuntimeError(result.stderr.strip() or "git worktree add failed")
        try:
            if (root / "inputs").is_dir():
                shutil.copytree(
                    root / "inputs", worktree / "inputs", dirs_exist_ok=True
                )
            _protect_inputs(worktree)
        except OSError:
            _unprotect_inputs(worktree)
            _experiment_git(root, ["worktree", "remove", "--force", str(worktree)])
            _experiment_git(root, ["branch", "-D", branch])
            raise
        record = {
            "name": safe_name,
            "branch": branch,
            "hypothesis": hypothesis.strip(),
            "metrics": metrics or {},
            "status": "active",
            "diff": {"summary": "", "files": [], "files_changed": 0},
            "created_at": _utc_now(),
            "worktree": str(worktree),
        }
        fingerprint = _experiment_data_fingerprint(root)
        if fingerprint:
            record["data_fingerprint"] = fingerprint
        head = _experiment_git(worktree, ["rev-parse", "HEAD"])
        if head.returncode == 0:
            record["commit"] = head.stdout.strip()
        records = [item for item in records if item.get("branch") != branch]
        records.append(record)
        _write_experiments(root, records)
        try:
            from jw.experiment_ledger import append_entry

            append_entry(
                _ledger_root(root, project_shared), "experiment_started", **record
            )
        except OSError:
            pass
        return record


def exp_branch_compare(
    workspace: str | Path, branches: list[str] | None = None
) -> dict[str, Any]:
    """Return active and archived experiment metadata plus branch diffs."""

    root = Path(workspace).expanduser().resolve()
    with _LOCK:
        records = _read_experiments(root)
        selected = set(branches or [])
        result = []
        for record in records:
            branch = str(record.get("branch", ""))
            if (
                selected
                and branch not in selected
                and record.get("name") not in selected
            ):
                continue
            item = dict(record)
            if item.get("status") == "active":
                item["diff"] = _experiment_diff(root, branch)
            result.append(item)
        return {"status": "ok", "experiments": result}


def exp_branch_promote(
    workspace: str | Path, branch: str, project_shared: str | Path | None = None
) -> dict[str, Any]:
    """Merge an active experiment into the project main branch."""

    root = Path(workspace).expanduser().resolve()
    with _LOCK:
        records = _read_experiments(root)
        record = next(
            (
                item
                for item in records
                if item.get("branch") in {branch, f"{_EXPERIMENT_PREFIX}{branch}"}
            ),
            None,
        )
        if record is None or record.get("status") != "active":
            raise ValueError("active experiment branch not found")
        branch_name = str(record["branch"])
        worktree = _experiment_path(root, branch_name)
        experiment_status = _experiment_git(
            worktree, ["status", "--porcelain", "--untracked-files=all"]
        )
        if experiment_status.returncode != 0:
            raise RuntimeError("unable to inspect experiment worktree")
        if experiment_status.stdout.strip():
            raise RuntimeError("experiment worktree has uncommitted changes")
        diff = _experiment_diff(root, branch_name)
        status = _experiment_git(root, ["status", "--porcelain"])
        if status.stdout.strip():
            raise RuntimeError("project workspace has uncommitted changes")
        merged = _experiment_git(
            root,
            [
                "-c",
                "user.name=Jinwu Workspace",
                "-c",
                "user.email=jinwu-workspace@localhost",
                "merge",
                "--no-gpg-sign",
                "--no-ff",
                branch_name,
                "-m",
                f"Promote {branch_name}",
            ],
        )
        if merged.returncode != 0:
            _experiment_git(root, ["merge", "--abort"])
            raise RuntimeError(merged.stderr.strip() or "experiment merge failed")
        _unprotect_inputs(worktree)
        removed = _experiment_git(
            root, ["worktree", "remove", "--force", str(worktree)]
        )
        if removed.returncode != 0 and worktree.exists():
            raise RuntimeError(
                removed.stderr.strip() or "experiment worktree cleanup failed"
            )
        record.update(
            {
                "status": "promoted",
                "promoted_at": _utc_now(),
                "diff": diff,
                "changed_variables": _experiment_changed_variables(diff),
            }
        )
        head = _experiment_git(root, ["rev-parse", "HEAD"])
        if head.returncode == 0:
            record["commit"] = head.stdout.strip()
        _write_experiments(root, records)
        try:
            from jw.experiment_ledger import append_entry

            append_entry(
                _ledger_root(root, project_shared),
                "experiment_promoted",
                **record,
            )
        except OSError:
            pass
        return record


def exp_branch_archive(
    workspace: str | Path,
    branch: str,
    reason: str = "",
    project_shared: str | Path | None = None,
) -> dict[str, Any]:
    """Tag and archive an experiment while removing its temporary worktree."""

    root = Path(workspace).expanduser().resolve()
    with _LOCK:
        records = _read_experiments(root)
        record = next(
            (
                item
                for item in records
                if item.get("branch") in {branch, f"{_EXPERIMENT_PREFIX}{branch}"}
            ),
            None,
        )
        if record is None or record.get("status") != "active":
            raise ValueError("active experiment branch not found")
        branch_name = str(record["branch"])
        head = _experiment_git(root, ["rev-parse", branch_name])
        if head.returncode == 0:
            record["commit"] = head.stdout.strip()
        tag = f"archive/{branch_name.replace('/', '-')}-{datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')}"
        tagged = _experiment_git(
            root,
            [
                "-c",
                "user.name=Jinwu Workspace",
                "-c",
                "user.email=jinwu-workspace@localhost",
                "tag",
                "--no-sign",
                "-a",
                tag,
                branch_name,
                "-m",
                reason or f"Archive {branch_name}",
            ],
        )
        if tagged.returncode != 0:
            raise RuntimeError(tagged.stderr.strip() or "experiment archive tag failed")
        worktree = _experiment_path(root, branch_name)
        _unprotect_inputs(worktree)
        removed = _experiment_git(
            root, ["worktree", "remove", "--force", str(worktree)]
        )
        if removed.returncode != 0 and worktree.exists():
            raise RuntimeError(
                removed.stderr.strip() or "experiment worktree cleanup failed"
            )
        diff = _experiment_diff(root, branch_name)
        record.update(
            {
                "status": "archived",
                "reason": reason.strip(),
                "tag": tag,
                "archived_at": _utc_now(),
                "diff": diff,
                "changed_variables": _experiment_changed_variables(diff),
            }
        )
        _write_experiments(root, records)
        try:
            from jw.experiment_ledger import append_entry

            append_entry(
                _ledger_root(root, project_shared),
                "experiment_archived",
                **record,
            )
        except OSError:
            pass
        return record
