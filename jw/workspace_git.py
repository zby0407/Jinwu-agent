"""Native Git checkpoints and experiment worktrees for JW tasks.

Commit task changes without staging oversized blobs. Experiments reuse pinned
scientific inputs while their Git histories and mutable files stay separate.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from filelock import FileLock

from jw.data_objects import OBJECTS, DataObjects, clone_file, sha256_file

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

# Read-only originals are retained by their SHA-256 references in receipts.
/{OBJECTS}/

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


def _stage_checkpoint(workspace: Path, *, exclude_inputs: bool = False) -> list[str]:
    """Exclude large files before Git can write their contents as loose blobs."""

    def run(*args: str, paths: list[bytes] | None = None) -> bytes:
        # Binary, NUL-separated paths preserve newlines and non-UTF8 names.
        result = subprocess.run(
            ["git", "-C", str(workspace), *args],
            input=b"".join(p + b"\0" for p in (paths or [])),
            capture_output=True,
            timeout=20,
        )
        if result.returncode:
            raise OSError(
                result.stderr.decode("utf-8", "replace").strip() or "git staging failed"
            )
        return result.stdout

    candidates = run("ls-files", "-z", "--modified", "--others", "--exclude-standard")
    staged = run("diff", "--cached", "--name-only", "--no-renames", "-z")
    candidates += staged
    skipped = []
    for name in dict.fromkeys(candidates.split(b"\0")):
        if not name:
            continue
        try:
            info = (workspace / os.fsdecode(name)).lstat()
        except (FileNotFoundError, NotADirectoryError):
            continue  # git add -A must still record deletions.
        if stat.S_ISREG(info.st_mode) and info.st_size > MAX_TRACKED_FILE_BYTES:
            skipped.append(name)

    exclusions = [b":(exclude,literal)" + p for p in skipped]
    if exclude_inputs:
        if any(p.startswith(b"inputs/") for p in staged.split(b"\0")):
            raise ValueError("experiment inputs cannot be staged")
        exclusions.append(b":(exclude,literal)inputs")
    if exclusions:
        # An earlier manual add may already have staged these paths. Reset only
        # their index entries, never the files themselves or unrelated edits.
        options = ("--pathspec-from-file=-", "--pathspec-file-nul")
        already_staged = set(staged.split(b"\0")).intersection(skipped)
        if already_staged:
            run(
                "--literal-pathspecs",
                "reset",
                "-q",
                "--no-refresh",
                *options,
                paths=sorted(already_staged),
            )
        run(
            "add",
            "-A",
            *options,
            paths=[b".", *exclusions],
        )
    else:
        run("add", "-A", "--", ".")
    return [os.fsdecode(name) for name in skipped]


def _commit_staged_changes(
    workspace: Path, message: str, *, exclude_inputs: bool = False
) -> dict[str, Any]:
    skipped = _stage_checkpoint(workspace, exclude_inputs=exclude_inputs)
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
    name = branch.removeprefix(_EXPERIMENT_PREFIX)
    if name == branch or name != _experiment_name(name):
        raise ValueError("invalid experiment branch")
    path = workspace / ".worktrees" / name
    if path.resolve() != path:
        raise ValueError("experiment worktrees cannot follow symlinks")
    return path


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


def _input_files(workspace: Path) -> list[Path]:
    inputs = workspace / "inputs"
    if inputs.is_symlink():
        raise ValueError("experiment inputs cannot follow symlinks")
    if not inputs.exists():
        return []
    if not inputs.is_dir():
        raise ValueError("invalid inputs directory")
    files = []
    for path in inputs.rglob("*"):
        mode = path.lstat().st_mode
        if stat.S_ISREG(mode):
            files.append(path)
        elif not stat.S_ISDIR(mode):
            raise ValueError("experiment inputs must be regular files")
    return sorted(files)


def _prepare_inputs(root: Path, worktree: Path) -> dict[str, str]:
    """Pin each input by digest. Private views keep the legacy inputs/ layout."""
    store = DataObjects(root)
    refs = {}
    if (worktree / "inputs").exists() or (worktree / "inputs").is_symlink():
        raise ValueError("unexpected inputs in new worktree")
    files = _input_files(root)
    if (root / "inputs").is_dir():
        (worktree / "inputs").mkdir()
    for source in files:
        relative = source.relative_to(root)
        digest = sha256_file(source)
        original, _ = store.put(source, digest)
        target = worktree / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        clone_file(original, target)
        target.chmod(0o444)
        refs[relative.as_posix()] = digest
    inputs = worktree / "inputs"
    if inputs.exists():
        for path in [*inputs.rglob("*"), inputs]:
            if path.is_dir():
                path.chmod(path.stat().st_mode & ~0o222)
    return refs


def _remove_worktree(root: Path, worktree: Path) -> None:
    inputs = worktree / "inputs"
    if inputs.is_dir() and not inputs.is_symlink():
        for path in [inputs, *inputs.rglob("*")]:
            info = path.lstat()
            if stat.S_ISDIR(info.st_mode) or (
                os.name == "nt" and stat.S_ISREG(info.st_mode) and info.st_nlink == 1
            ):
                path.chmod(info.st_mode | 0o200)
    removed = _experiment_git(root, ["worktree", "remove", "--force", str(worktree)])
    if removed.returncode != 0 and worktree.exists():
        raise RuntimeError(
            removed.stderr.strip() or "experiment worktree cleanup failed"
        )


def _active_experiment(records: list[dict[str, Any]], branch: str) -> dict[str, Any]:
    for record in records:
        if (
            record.get("branch") in {branch, f"{_EXPERIMENT_PREFIX}{branch}"}
            and record.get("status") == "active"
        ):
            return record
    raise ValueError("active experiment branch not found")


def _require_clean(path: Path, label: str, refs: dict[str, str]) -> None:
    status = _experiment_git(
        path, ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"]
    )
    if status.returncode:
        raise RuntimeError(f"unable to inspect {label}")
    for entry in status.stdout.split("\0"):
        if not entry:
            continue
        name = entry[3:]
        # Oversized uploaded inputs are intentionally absent from Git. Only
        # exempt exact immutable copies, never other untracked results.
        if entry.startswith("?? inputs/") and name in refs:
            item = path / name
            if (
                item.resolve() == item
                and item.is_file()
                and sha256_file(item) == refs[name]
            ):
                continue
        raise RuntimeError(f"{label} has uncommitted changes")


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


class GitExperimentWorkspace:
    """Lifecycle for one task repository and its disposable experiment worktrees."""

    def __init__(self, workspace: str | Path, project_shared: str | Path | None = None):
        self.root = Path(workspace).expanduser().resolve()
        self.shared = _ledger_root(self.root, project_shared)

    def create(self) -> dict[str, Any]:
        with _LOCK:
            return _ensure_workspace_git_locked(self.root)

    def _writer(self) -> FileLock:
        # The HTTP server and MCP bridge can be separate processes.
        if not (self.root / ".git").exists():
            raise ValueError("missing task repository")
        common = _experiment_git(self.root, ["rev-parse", "--git-common-dir"])
        if common.returncode:
            raise RuntimeError("unable to locate experiment repository")
        metadata = (self.root / common.stdout.strip()).resolve()
        lock = metadata / "jw-experiments.lock"
        if lock.is_symlink():
            raise ValueError("invalid experiment lock")
        return FileLock(str(lock), timeout=60)

    def snapshot(self, message: str = "", *, branch: str = "") -> dict[str, Any]:
        """Checkpoint the task or a named experiment, preserving oversized files."""
        with _LOCK:
            ensured = self.create()
            if not ensured.get("enabled") or ensured.get("status") == "error":
                return ensured
            try:
                with self._writer():
                    target = self.root
                    if branch:
                        records = _read_experiments(self.root)
                        record = _active_experiment(records, branch)
                        target = _experiment_path(self.root, record["branch"])
                        self._verify_inputs(target, record)
                        DataObjects(self.root).retain_from(target)
                    result = _commit_staged_changes(
                        target,
                        message.strip() or "Checkpoint task workspace",
                        exclude_inputs=bool(branch),
                    )
                    if result["status"] in {"committed", "no_changes"}:
                        result["revision"] = _experiment_git(
                            target, ["rev-parse", "HEAD"]
                        ).stdout.strip()
                        if branch:
                            record["commit"] = result["revision"]
                            _write_experiments(self.root, records)
                    return result
            except (OSError, subprocess.TimeoutExpired) as exc:
                return _result(True, "error", error=f"{type(exc).__name__}: {exc}")

    def _verify_inputs(self, worktree: Path, record: dict[str, Any]) -> None:
        if not worktree.is_dir() or not (worktree / ".git").is_file():
            raise RuntimeError("experiment worktree is missing")
        head = _experiment_git(worktree, ["symbolic-ref", "--short", "HEAD"])
        if head.returncode or head.stdout.strip() != record["branch"]:
            raise RuntimeError("experiment branch mismatch")
        if "input_objects" not in record:
            return  # Legacy experiments predate content-addressed snapshots.
        files = _input_files(worktree)
        refs = {p.relative_to(worktree).as_posix(): sha256_file(p) for p in files}
        if refs != record["input_objects"] or any(
            p.stat().st_mode & 0o222 for p in files
        ):
            raise RuntimeError("experiment inputs changed")
        store = DataObjects(self.root)
        for digest in set(refs.values()):
            store.verify(digest)

    def fork(
        self,
        name: str,
        hypothesis: str = "",
        metrics: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Lazily create an isolated project experiment worktree."""

        root = self.root
        ensured = self.create()
        if not ensured.get("enabled") or ensured.get("status") == "error":
            return {
                "status": "error",
                "error": ensured.get("reason", ensured.get("error", "git unavailable")),
            }
        with _LOCK, self._writer():
            safe_name = _experiment_name(name)
            branch = f"{_EXPERIMENT_PREFIX}{safe_name}"
            records = _read_experiments(root)
            existing = next(
                (item for item in records if item.get("branch") == branch), None
            )
            if existing and existing.get("status") == "active":
                worktree = _experiment_path(root, branch)
                self._verify_inputs(worktree, existing)
                return {**existing, "worktree": str(worktree)}
            worktree = _experiment_path(root, branch)
            if worktree.exists():
                raise ValueError(f"experiment worktree already exists: {safe_name}")
            base = _experiment_git(root, ["symbolic-ref", "--short", "HEAD"])
            base_branch = base.stdout.strip() if base.returncode == 0 else "main"
            result = _experiment_git(
                root,
                [
                    "worktree",
                    "add",
                    "--no-checkout",
                    "-b",
                    branch,
                    str(worktree),
                    base_branch,
                ],
            )
            if result.returncode != 0:
                raise RuntimeError(result.stderr.strip() or "git worktree add failed")
            try:
                # Populate the index, then only check out non-input files. The
                # input view comes directly from the pinned objects below.
                for args in (
                    ["reset", "--mixed", "-q", "--no-refresh", "HEAD"],
                    ["restore", "--worktree", "--", ".", ":(exclude)inputs"],
                ):
                    restored = _experiment_git(worktree, args)
                    if restored.returncode:
                        raise RuntimeError(
                            restored.stderr.strip() or "experiment checkout failed"
                        )
                refs = _prepare_inputs(root, worktree)
            except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired):
                _remove_worktree(root, worktree)
                _experiment_git(root, ["branch", "-D", branch])
                raise
            record = {
                "name": safe_name,
                "input_objects": refs,
                "object_root": str(DataObjects(root).root),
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
                record["base_commit"] = record["commit"] = head.stdout.strip()
            records = [item for item in records if item.get("branch") != branch]
            records.append(record)
            try:
                _write_experiments(root, records)
            except (OSError, ValueError, TypeError, RuntimeError):
                _remove_worktree(root, worktree)
                _experiment_git(root, ["branch", "-D", branch])
                raise
            try:
                from jw.experiment_ledger import append_entry

                append_entry(self.shared, "experiment_started", **record)
            except OSError:
                pass
            return record

    def compare(self, branches: list[str] | None = None) -> dict[str, Any]:
        """Return active and archived experiment metadata plus branch diffs."""

        root = self.root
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

    def promote(self, branch: str) -> dict[str, Any]:
        """Merge an active experiment into the project main branch."""

        root = self.root
        with _LOCK, self._writer():
            records = _read_experiments(root)
            record = _active_experiment(records, branch)
            worktree = _experiment_path(root, record["branch"])
            self._verify_inputs(worktree, record)
            _require_clean(
                worktree, "experiment worktree", record.get("input_objects", {})
            )
            DataObjects(root).retain_from(worktree)
            branch_name = str(record["branch"])
            diff = _experiment_diff(root, branch_name)
            _require_clean(root, "project workspace", record.get("input_objects", {}))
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
            _remove_worktree(root, worktree)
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
                    self.shared,
                    "experiment_promoted",
                    **record,
                )
            except OSError:
                pass
            return record

    def destroy(
        self,
        branch: str,
        reason: str = "",
    ) -> dict[str, Any]:
        """Tag and archive an experiment while removing its temporary worktree."""

        root = self.root
        with _LOCK, self._writer():
            records = _read_experiments(root)
            record = _active_experiment(records, branch)
            worktree = _experiment_path(root, record["branch"])
            self._verify_inputs(worktree, record)
            _require_clean(
                worktree, "experiment worktree", record.get("input_objects", {})
            )
            DataObjects(root).retain_from(worktree)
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
                raise RuntimeError(
                    tagged.stderr.strip() or "experiment archive tag failed"
                )
            _remove_worktree(root, worktree)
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
                    self.shared,
                    "experiment_archived",
                    **record,
                )
            except OSError:
                pass
            return record


# Keep existing callers (Codex, MCP and HTTP) on the same lifecycle.
def ensure_workspace_git(workspace: str | Path) -> dict[str, Any]:
    return GitExperimentWorkspace(workspace).create()


def checkpoint_workspace_git(workspace: str | Path, message: str) -> dict[str, Any]:
    return GitExperimentWorkspace(workspace).snapshot(message)


def exp_branch_start(
    workspace: str | Path,
    name: str,
    hypothesis: str = "",
    metrics: dict[str, Any] | None = None,
    project_shared: str | Path | None = None,
) -> dict[str, Any]:
    return GitExperimentWorkspace(workspace, project_shared).fork(
        name, hypothesis, metrics
    )


def exp_branch_snapshot(
    workspace: str | Path, branch: str, message: str = ""
) -> dict[str, Any]:
    if not branch.strip():
        raise ValueError("experiment branch is required")
    return GitExperimentWorkspace(workspace).snapshot(message, branch=branch)


def exp_branch_compare(
    workspace: str | Path, branches: list[str] | None = None
) -> dict[str, Any]:
    return GitExperimentWorkspace(workspace).compare(branches)


def exp_branch_promote(
    workspace: str | Path, branch: str, project_shared: str | Path | None = None
) -> dict[str, Any]:
    return GitExperimentWorkspace(workspace, project_shared).promote(branch)


def exp_branch_archive(
    workspace: str | Path,
    branch: str,
    reason: str = "",
    project_shared: str | Path | None = None,
) -> dict[str, Any]:
    return GitExperimentWorkspace(workspace, project_shared).destroy(branch, reason)
