"""Read-only git graph & commit diff API for task workspaces.

Mounted under ``jw/http_api/http.py`` and reached from the WebUI through
the Next same-origin ``/be/**`` proxy.  All git calls are strictly read-only,
bounded by timeout and output caps, and offloaded via ``asyncio.to_thread`` so
the event loop never blocks.
"""

from __future__ import annotations

import asyncio
import os
import re
import subprocess
import threading
from pathlib import Path
from typing import Any

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from jw import paths as jw_paths
from jw.workspace_git import (
    exp_branch_archive,
    exp_branch_compare,
    exp_branch_promote,
    exp_branch_snapshot,
    exp_branch_start,
)
from jw.workspaces import read_binding

_NO_STORE = {"Cache-Control": "no-store"}
_GIT_TIMEOUT_S = 5.0
_DEFAULT_LIMIT = 60
_MAX_LIMIT = 200
_MAX_DIFF_BYTES = 128 * 1024
_MAX_DIFF_FILES = 100
_SAFE_SHA = re.compile(r"^[0-9a-fA-F]{4,64}$")
_FORBIDDEN_BRANCH_CHARS = re.compile(r"[\x00-\x20\x7f~^:?*\[\\]")
_RECORD_SEP = "\x1e"
_FIELD_SEP = "\x1f"


def _is_valid_branch_name(name: str) -> bool:
    """Validate a Git branch filter name per git-check-ref-format rules.

    Permits underscores and other valid Git ref characters while rejecting
    option-injection prefixes (``-``), control/whitespace characters, and
    disallowed ref sequences (``..``, ``@{``, ``//``, etc.).
    """
    if not name or len(name) > 256:
        return False
    if name.startswith("-") or name == "@":
        return False
    if _FORBIDDEN_BRANCH_CHARS.search(name):
        return False
    if ".." in name or "@{" in name or "//" in name:
        return False
    if name.startswith("/") or name.endswith("/") or name.endswith("."):
        return False
    for part in name.split("/"):
        if not part or part.startswith(".") or part.endswith(".lock"):
            return False
    return True


def _json(payload: Any, *, status_code: int = 200) -> JSONResponse:
    return JSONResponse(payload, status_code=status_code, headers=_NO_STORE)


def _base_workspace_root() -> Path:
    env_dir = os.environ.get("JW_WORKSPACE_DIR", "").strip()
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return Path(jw_paths.WORKSPACE_ROOT).expanduser().resolve()


def _resolve_thread_workspace(
    thread_id: str,
) -> tuple[Path | None, Any | None, str | None]:
    """Resolve and validate the workspace directory bound to ``thread_id``."""

    cleaned = thread_id.strip()
    if not cleaned:
        return None, None, "missing-thread-id"
    if any(ord(ch) < 0x20 or ord(ch) == 0x7F for ch in cleaned):
        return None, None, "invalid-thread-id"

    base = _base_workspace_root()
    try:
        binding = read_binding(cleaned, base)
    except Exception:
        return None, None, "binding-unavailable"
    if binding is None:
        return None, None, "unbound-thread"

    try:
        workspace = Path(binding.workspace).expanduser().resolve()
    except OSError:
        return None, None, "workspace-unavailable"

    if workspace != base and base not in workspace.parents:
        return None, None, "workspace-out-of-scope"
    if not workspace.is_dir():
        return None, None, "workspace-missing"
    return workspace, binding, None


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


def _run_git_capped(
    workspace: Path,
    args: list[str],
    *,
    max_bytes: int = _MAX_DIFF_BYTES,
    timeout: float = _GIT_TIMEOUT_S,
) -> tuple[int, str, bool]:
    """Stream git stdout up to ``max_bytes`` without buffering unbounded output."""

    cmd = ["git", "-C", str(workspace), "--no-pager", *args]
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
    )
    timed_out = threading.Event()

    def _kill_on_timeout() -> None:
        timed_out.set()
        try:
            proc.kill()
        except OSError:
            pass

    timer = threading.Timer(timeout, _kill_on_timeout)
    timer.start()
    chunks: list[bytes] = []
    total = 0
    truncated = False
    cap = max_bytes + 1
    try:
        assert proc.stdout is not None
        while total < cap:
            chunk = proc.stdout.read(min(16384, cap - total))
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
        if total > max_bytes:
            truncated = True
            try:
                proc.terminate()
            except OSError:
                pass
        try:
            proc.stdout.close()
        except OSError:
            pass
        try:
            proc.wait(timeout=max(0.2, min(1.0, timeout)))
        except subprocess.TimeoutExpired:
            try:
                proc.kill()
            except OSError:
                pass
            proc.wait()
    finally:
        timer.cancel()
        if proc.stdout is not None and not proc.stdout.closed:
            try:
                proc.stdout.close()
            except OSError:
                pass
        if proc.poll() is None:
            try:
                proc.kill()
            except OSError:
                pass
            proc.wait()

    if timed_out.is_set():
        raise subprocess.TimeoutExpired(cmd, timeout)

    raw = b"".join(chunks)
    if truncated:
        raw = raw[:max_bytes]
        text = raw.decode("utf-8", errors="ignore")
        return 0, text, True
    text = raw.decode("utf-8", errors="replace")
    rc = proc.returncode if proc.returncode is not None else 1
    return rc, text, False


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
            log_args.extend([branch, "--"])
        else:
            log_args.append("--all")

        commits: list[dict[str, Any]] = []
        truncated = False
        if head_sha:
            log_proc = _run_git(workspace, log_args)
            if log_proc.returncode == 0 and log_proc.stdout:
                records = [
                    rec for rec in log_proc.stdout.split(_RECORD_SEP) if rec.strip()
                ]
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
    except FileNotFoundError:
        return {"enabled": False, "reason": "git-not-found"}
    except subprocess.TimeoutExpired:
        return {"enabled": False, "reason": "git-timeout"}
    except OSError:
        return {"enabled": False, "reason": "git-unavailable"}

    experiments = exp_branch_compare(workspace).get("experiments", [])
    branches.extend(
        {
            "name": item["name"],
            "sha": _run_git(
                workspace, ["rev-parse", "--short", item["branch"]]
            ).stdout.strip(),
            "kind": "branch",
            "current": False,
        }
        for item in experiments
        if item.get("status") == "active"
        and item.get("branch") not in {entry["name"] for entry in branches}
    )
    return {
        "enabled": True,
        "branch": status_info["branch"],
        "head": head_sha or None,
        "clean": status_info["clean"],
        "changedFiles": status_info["changedFiles"],
        "branches": branches,
        "experiments": experiments,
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


def _read_commit_detail(
    workspace: Path, sha: str
) -> tuple[dict[str, Any] | None, str | None]:
    if not _SAFE_SHA.fullmatch(sha):
        return None, "invalid-sha"
    try:
        inside = _run_git(workspace, ["rev-parse", "--is-inside-work-tree"])
        if inside.returncode != 0 or inside.stdout.strip() != "true":
            return None, "not-a-git-worktree"

        meta_fmt = (
            f"%H{_FIELD_SEP}%h{_FIELD_SEP}%P{_FIELD_SEP}"
            f"%an{_FIELD_SEP}%ae{_FIELD_SEP}%aI{_FIELD_SEP}%cr{_FIELD_SEP}"
            f"%D{_FIELD_SEP}%s{_FIELD_SEP}%b"
        )
        meta_proc = _run_git(
            workspace, ["show", "--no-patch", f"--pretty=format:{meta_fmt}", sha]
        )
        if meta_proc.returncode != 0 or not meta_proc.stdout.strip():
            return None, "not-found"
        fields = meta_proc.stdout.split(_FIELD_SEP)
        if len(fields) < 10:
            return None, "not-found"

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

        patch_rc, raw_patch, diff_truncated = _run_git_capped(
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
            max_bytes=_MAX_DIFF_BYTES,
        )
        if patch_rc != 0:
            raw_patch = ""
            diff_truncated = False
    except FileNotFoundError:
        return None, "git-not-found"
    except subprocess.TimeoutExpired:
        return None, "git-timeout"
    except OSError:
        return None, "git-unavailable"

    total_additions = sum(f["additions"] for f in files)
    total_deletions = sum(f["deletions"] for f in files)

    return (
        {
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
        },
        None,
    )


async def get_workspace_git_graph(request: Request) -> JSONResponse:
    thread_id = request.query_params.get("threadId", "")
    workspace, _, err = _resolve_thread_workspace(thread_id)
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
        if not _is_valid_branch_name(branch_raw):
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

    workspace, _, err = _resolve_thread_workspace(thread_id)
    if err or workspace is None:
        status = 400 if err == "missing-thread-id" else 404
        return _json(
            {"error": "无法定位该任务的工作区。", "reason": err},
            status_code=status,
        )

    detail, detail_err = await asyncio.to_thread(_read_commit_detail, workspace, sha)
    if detail is None:
        if detail_err == "git-timeout":
            return _json(
                {"error": "读取提交详情超时。", "reason": "git-timeout"},
                status_code=504,
            )
        if detail_err in {"git-not-found", "git-unavailable"}:
            return _json(
                {"error": "当前无法执行 Git 命令。", "reason": detail_err},
                status_code=503,
            )
        return _json({"error": "未找到对应的提交记录。"}, status_code=404)
    return _json(detail)


async def mutate_workspace_experiment(request: Request) -> JSONResponse:
    thread_id = request.query_params.get("threadId", "")
    workspace, binding, err = _resolve_thread_workspace(thread_id)
    if err or workspace is None:
        return _json(
            {"error": "无法定位该任务的工作区。", "reason": err}, status_code=404
        )
    try:
        payload = await request.json()
        action = str(payload.get("action", "")).strip()
        if action == "start":
            result = await asyncio.to_thread(
                exp_branch_start,
                workspace,
                str(payload.get("name", "")),
                str(payload.get("hypothesis", "")),
                payload.get("metrics"),
                Path(binding.project_shared),
            )
        elif action == "snapshot":
            result = await asyncio.to_thread(
                exp_branch_snapshot,
                workspace,
                str(payload.get("branch", "")),
                str(payload.get("message", "")),
            )
        elif action == "compare":
            result = await asyncio.to_thread(
                exp_branch_compare, workspace, payload.get("branches")
            )
        elif action == "promote":
            result = await asyncio.to_thread(
                exp_branch_promote,
                workspace,
                str(payload.get("branch", "")),
                Path(binding.project_shared),
            )
        elif action == "archive":
            result = await asyncio.to_thread(
                exp_branch_archive,
                workspace,
                str(payload.get("branch", "")),
                str(payload.get("reason", "")),
                Path(binding.project_shared),
            )
        else:
            return _json({"error": "未知实验操作。"}, status_code=400)
    except (ValueError, RuntimeError, OSError, subprocess.TimeoutExpired) as exc:
        return _json({"error": str(exc)}, status_code=400)
    if result.get("status") in {"error", "disabled", "unavailable", "skipped"}:
        return _json(
            {"error": result.get("error") or result.get("reason") or "实验操作失败。"},
            status_code=400,
        )
    return _json(result)


async def get_workspace_ledger(request: Request) -> JSONResponse:
    thread_id = request.query_params.get("threadId", "")
    workspace, binding, err = _resolve_thread_workspace(thread_id)
    if err or workspace is None or binding is None:
        return _json(
            {"error": "无法定位该任务的工作区。", "reason": err}, status_code=404
        )
    try:
        limit = max(1, min(200, int(request.query_params.get("limit", "100"))))
    except ValueError:
        return _json({"error": "limit 参数无效。"}, status_code=400)
    from jw.experiment_ledger import read_entries

    entries = await asyncio.to_thread(read_entries, Path(binding.project_shared), limit)
    return _json({"entries": entries})


WORKSPACE_GIT_ROUTES = [
    Route("/api/workspace/git/graph", get_workspace_git_graph, methods=["GET"]),
    Route(
        "/api/workspace/git/commits/{sha}",
        get_workspace_git_commit,
        methods=["GET"],
    ),
    Route(
        "/api/workspace/git/experiments", mutate_workspace_experiment, methods=["POST"]
    ),
    Route("/api/workspace/ledger", get_workspace_ledger, methods=["GET"]),
]
