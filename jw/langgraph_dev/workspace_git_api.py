"""Read-only git graph & commit diff API for task workspaces.

Mounted under ``jw/langgraph_dev/http.py`` and reached from the WebUI through
the Next same-origin ``/be/**`` proxy.  All git calls are strictly read-only,
bounded by timeout and output caps, and offloaded via ``asyncio.to_thread`` so
the event loop never blocks.
"""

from __future__ import annotations

import asyncio
import os
import re
import subprocess
from pathlib import Path
from typing import Any

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from jw import paths as jw_paths
from jw.workspaces import read_binding

_NO_STORE = {"Cache-Control": "no-store"}
_GIT_TIMEOUT_S = 5.0
_DEFAULT_LIMIT = 60
_MAX_LIMIT = 200
_MAX_DIFF_BYTES = 128 * 1024
_MAX_DIFF_FILES = 100
_SAFE_SHA = re.compile(r"^[0-9a-fA-F]{4,64}$")
_SAFE_BRANCH = re.compile(r"^[A-Za-z0-9._/@+\-]+$")
_RECORD_SEP = "\x1e"
_FIELD_SEP = "\x1f"


def _json(payload: Any, *, status_code: int = 200) -> JSONResponse:
    return JSONResponse(payload, status_code=status_code, headers=_NO_STORE)


def _base_workspace_root() -> Path:
    env_dir = os.environ.get("JW_WORKSPACE_DIR", "").strip()
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return Path(jw_paths.WORKSPACE_ROOT).expanduser().resolve()


def _resolve_thread_workspace(thread_id: str) -> tuple[Path | None, str | None]:
    """Resolve and validate the workspace directory bound to ``thread_id``."""

    cleaned = thread_id.strip()
    if not cleaned:
        return None, "missing-thread-id"
    if any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in cleaned):
        return None, "invalid-thread-id"

    base = _base_workspace_root()
    try:
        binding = read_binding(cleaned, base)
    except Exception:
        return None, "binding-unavailable"
    if binding is None:
        return None, "unbound-thread"

    try:
        workspace = Path(binding.workspace).expanduser().resolve()
    except OSError:
        return None, "workspace-unavailable"

    if workspace != base and base not in workspace.parents:
        return None, "workspace-out-of-scope"
    if not workspace.is_dir():
        return None, "workspace-missing"
    return workspace, None


def _run_git(
    workspace: Path, args: list[str], *, timeout: float = _GIT_TIMEOUT_S
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        ["git", "-C", str(workspace), "--no-pager", *args],
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )


def _parse_refs(raw: str) -> list[dict[str, Any]]:
    refs: list[dict[str, Any]] = []
    text = raw.strip()
    if not text:
        return refs
    for token in text.split(", "):
        item = token.strip()
        if not item:
            continue
        if item == "HEAD":
            refs.append({"name": "HEAD", "kind": "head", "current": True})
        elif item.startswith("HEAD -> "):
            branch = item[len("HEAD -> ") :].strip()
            if branch:
                refs.append({"name": branch, "kind": "branch", "current": True})
        elif item.startswith("tag: "):
            tag = item[len("tag: ") :].strip()
            if tag:
                refs.append({"name": tag, "kind": "tag", "current": False})
        elif "/" in item and item.startswith("origin/"):
            refs.append({"name": item, "kind": "remote", "current": False})
        else:
            refs.append({"name": item, "kind": "branch", "current": False})
    return refs


def _parse_status_porcelain(stdout: str) -> dict[str, Any]:
    lines = [line for line in stdout.splitlines() if line]
    branch = ""
    if lines and lines[0].startswith("## "):
        header = lines[0][3:]
        if header.startswith("No commits yet on "):
            header = header[len("No commits yet on ") :]
        branch = header.split("...", 1)[0].split(" [", 1)[0].strip()
    changed = [line for line in lines[1:] if not line.startswith("!!")]
    return {
        "branch": branch,
        "changedFiles": len(changed),
        "clean": len(changed) == 0,
    }


def _list_branches(workspace: Path) -> list[dict[str, Any]]:
    proc = _run_git(
        workspace,
        [
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(HEAD)%09%(refname:short)%09%(objectname:short)%09%(refname)",
            "refs/heads",
            "refs/remotes",
        ],
    )
    if proc.returncode != 0:
        return []
    branches: list[dict[str, Any]] = []
    for line in proc.stdout.splitlines():
        if not line:
            continue
        parts = line.split("\t")
        if len(parts) < 4:
            continue
        head_mark, name, sha, full_ref = parts[0], parts[1], parts[2], parts[3]
        if full_ref.endswith("/HEAD"):
            continue
        kind = "remote" if full_ref.startswith("refs/remotes/") else "branch"
        branches.append(
            {
                "name": name,
                "sha": sha,
                "kind": kind,
                "current": head_mark.strip() == "*",
            }
        )
    return branches


def _read_git_graph(
    workspace: Path, *, limit: int = _DEFAULT_LIMIT, branch: str | None = None
) -> dict[str, Any]:
    try:
        inside = _run_git(workspace, ["rev-parse", "--is-inside-work-tree"])
    except FileNotFoundError:
        return {"enabled": False, "reason": "git-not-found"}
    except (OSError, subprocess.TimeoutExpired):
        return {"enabled": False, "reason": "git-unavailable"}

    if inside.returncode != 0 or inside.stdout.strip() != "true":
        return {"enabled": False, "reason": "not-a-git-worktree"}

    status_proc = _run_git(workspace, ["status", "--porcelain=v1", "--branch"])
    status_info = (
        _parse_status_porcelain(status_proc.stdout)
        if status_proc.returncode == 0
        else {"branch": "", "changedFiles": 0, "clean": True}
    )
    head_proc = _run_git(workspace, ["rev-parse", "--verify", "HEAD"])
    head_sha = head_proc.stdout.strip() if head_proc.returncode == 0 else ""

    branches = _list_branches(workspace)

    # Fetch limit + 1 to know whether older commits exist.
    fmt = (
        f"{_RECORD_SEP}%H{_FIELD_SEP}%h{_FIELD_SEP}%P{_FIELD_SEP}"
        f"%an{_FIELD_SEP}%ae{_FIELD_SEP}%aI{_FIELD_SEP}%cr{_FIELD_SEP}"
        f"%D{_FIELD_SEP}%s"
    )
    log_args = [
        "log",
        "--topo-order",
        f"--max-count={limit + 1}",
        f"--pretty=format:{fmt}",
    ]
    if branch:
        log_args.append(branch)
    else:
        log_args.append("--all")

    commits: list[dict[str, Any]] = []
    truncated = False
    if head_sha:
        log_proc = _run_git(workspace, log_args)
        if log_proc.returncode == 0 and log_proc.stdout:
            records = [rec for rec in log_proc.stdout.split(_RECORD_SEP) if rec.strip()]
            if len(records) > limit:
                truncated = True
                records = records[:limit]
            for rec in records:
                fields = rec.split(_FIELD_SEP)
                if len(fields) < 9:
                    continue
                sha = fields[0].strip()
                if not sha:
                    continue
                parents = [p for p in fields[2].strip().split() if p]
                commits.append(
                    {
                        "sha": sha,
                        "shortSha": fields[1].strip(),
                        "parents": parents,
                        "authorName": fields[3].strip(),
                        "authorEmail": fields[4].strip(),
                        "authoredAt": fields[5].strip(),
                        "relativeTime": fields[6].strip(),
                        "refs": _parse_refs(fields[7]),
                        "subject": fields[8].strip(),
                        "isHead": sha == head_sha,
                    }
                )

    return {
        "enabled": True,
        "branch": status_info["branch"],
        "head": head_sha or None,
        "clean": status_info["clean"],
        "changedFiles": status_info["changedFiles"],
        "branches": branches,
        "commits": commits,
        "truncated": truncated,
    }


def _parse_numstat_and_status(
    numstat_out: str, name_status_out: str
) -> list[dict[str, Any]]:
    status_by_path: dict[str, tuple[str, str | None]] = {}
    for line in name_status_out.splitlines():
        if not line:
            continue
        parts = line.split("\t")
        if len(parts) < 2:
            continue
        raw_status = parts[0].strip()
        code = raw_status[:1]
        if code in {"R", "C"} and len(parts) >= 3:
            status_by_path[parts[2]] = (code, parts[1])
        else:
            status_by_path[parts[1]] = (code, None)

    files: list[dict[str, Any]] = []
    for line in numstat_out.splitlines():
        if not line:
            continue
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        add_raw, del_raw = parts[0].strip(), parts[1].strip()
        path = parts[-1].strip()
        # Rename numstat can appear as "old => new" or "{a => b}/file".
        if path not in status_by_path and len(parts) == 3:
            # Fall back to matching the name-status entry if needed.
            pass
        binary = add_raw == "-" or del_raw == "-"
        additions = 0 if binary else int(add_raw or "0")
        deletions = 0 if binary else int(del_raw or "0")
        status_code, old_path = status_by_path.get(path, ("M", None))
        entry: dict[str, Any] = {
            "path": path,
            "status": status_code,
            "additions": additions,
            "deletions": deletions,
            "binary": binary,
        }
        if old_path:
            entry["oldPath"] = old_path
        files.append(entry)
        if len(files) >= _MAX_DIFF_FILES:
            break

    if not files and status_by_path:
        for path, (code, old_path) in list(status_by_path.items())[:_MAX_DIFF_FILES]:
            entry = {
                "path": path,
                "status": code,
                "additions": 0,
                "deletions": 0,
                "binary": False,
            }
            if old_path:
                entry["oldPath"] = old_path
            files.append(entry)

    return files


def _read_commit_detail(workspace: Path, sha: str) -> dict[str, Any] | None:
    if not _SAFE_SHA.fullmatch(sha):
        return None
    try:
        inside = _run_git(workspace, ["rev-parse", "--is-inside-work-tree"])
    except (OSError, subprocess.TimeoutExpired):
        return None
    if inside.returncode != 0 or inside.stdout.strip() != "true":
        return None

    meta_fmt = (
        f"%H{_FIELD_SEP}%h{_FIELD_SEP}%P{_FIELD_SEP}"
        f"%an{_FIELD_SEP}%ae{_FIELD_SEP}%aI{_FIELD_SEP}%cr{_FIELD_SEP}"
        f"%D{_FIELD_SEP}%s{_FIELD_SEP}%b"
    )
    meta_proc = _run_git(
        workspace, ["show", "--no-patch", f"--pretty=format:{meta_fmt}", sha]
    )
    if meta_proc.returncode != 0 or not meta_proc.stdout.strip():
        return None
    fields = meta_proc.stdout.split(_FIELD_SEP)
    if len(fields) < 10:
        return None

    full_sha = fields[0].strip()
    parents = [p for p in fields[2].strip().split() if p]

    # Use diff-tree for both root commits (--root) and merges (-m --first-parent).
    numstat_proc = _run_git(
        workspace,
        [
            "diff-tree",
            "--root",
            "--no-commit-id",
            "-r",
            "--numstat",
            "-m",
            "--first-parent",
            full_sha,
        ],
    )
    name_status_proc = _run_git(
        workspace,
        [
            "diff-tree",
            "--root",
            "--no-commit-id",
            "-r",
            "--name-status",
            "-m",
            "--first-parent",
            full_sha,
        ],
    )
    files = _parse_numstat_and_status(
        numstat_proc.stdout if numstat_proc.returncode == 0 else "",
        name_status_proc.stdout if name_status_proc.returncode == 0 else "",
    )

    patch_proc = _run_git(
        workspace,
        [
            "diff-tree",
            "--root",
            "--no-commit-id",
            "-p",
            "-m",
            "--first-parent",
            "--unified=3",
            full_sha,
        ],
    )
    raw_patch = patch_proc.stdout if patch_proc.returncode == 0 else ""
    encoded = raw_patch.encode("utf-8", errors="replace")
    diff_truncated = len(encoded) > _MAX_DIFF_BYTES
    if diff_truncated:
        raw_patch = encoded[:_MAX_DIFF_BYTES].decode("utf-8", errors="ignore")

    total_additions = sum(f["additions"] for f in files)
    total_deletions = sum(f["deletions"] for f in files)

    return {
        "sha": full_sha,
        "shortSha": fields[1].strip(),
        "parents": parents,
        "authorName": fields[3].strip(),
        "authorEmail": fields[4].strip(),
        "authoredAt": fields[5].strip(),
        "relativeTime": fields[6].strip(),
        "refs": _parse_refs(fields[7]),
        "subject": fields[8].strip(),
        "body": fields[9].strip(),
        "stats": {
            "filesChanged": len(files),
            "additions": total_additions,
            "deletions": total_deletions,
        },
        "files": files,
        "diff": raw_patch,
        "diffTruncated": diff_truncated,
    }


async def get_workspace_git_graph(request: Request) -> JSONResponse:
    thread_id = request.query_params.get("threadId", "")
    workspace, err = _resolve_thread_workspace(thread_id)
    if err or workspace is None:
        if err == "missing-thread-id":
            return _json({"error": "尚未选择任务会话。"}, status_code=400)
        return _json({"enabled": False, "reason": err or "workspace-unavailable"})

    limit_raw = request.query_params.get("limit", "").strip()
    limit = _DEFAULT_LIMIT
    if limit_raw:
        try:
            limit = max(1, min(_MAX_LIMIT, int(limit_raw)))
        except ValueError:
            return _json({"error": "limit 参数无效。"}, status_code=400)

    branch_raw = request.query_params.get("branch", "").strip()
    branch: str | None = None
    if branch_raw:
        if not _SAFE_BRANCH.fullmatch(branch_raw) or branch_raw.startswith("-"):
            return _json({"error": "branch 参数无效。"}, status_code=400)
        branch = branch_raw

    payload = await asyncio.to_thread(
        _read_git_graph, workspace, limit=limit, branch=branch
    )
    return _json(payload)


async def get_workspace_git_commit(request: Request) -> JSONResponse:
    thread_id = request.query_params.get("threadId", "")
    sha = str(request.path_params.get("sha") or "").strip()
    if not _SAFE_SHA.fullmatch(sha):
        return _json({"error": "无效的提交哈希。"}, status_code=400)

    workspace, err = _resolve_thread_workspace(thread_id)
    if err or workspace is None:
        status = 400 if err == "missing-thread-id" else 404
        return _json(
            {"error": "无法定位该任务的工作区。", "reason": err},
            status_code=status,
        )

    detail = await asyncio.to_thread(_read_commit_detail, workspace, sha)
    if detail is None:
        return _json({"error": "未找到对应的提交记录。"}, status_code=404)
    return _json(detail)


WORKSPACE_GIT_ROUTES = [
    Route("/api/workspace/git/graph", get_workspace_git_graph, methods=["GET"]),
    Route(
        "/api/workspace/git/commits/{sha}",
        get_workspace_git_commit,
        methods=["GET"],
    ),
]
