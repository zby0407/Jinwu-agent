"""Project identity helpers for 3-layer file-backed memory."""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import tempfile
from pathlib import Path
from typing import Any

from .. import paths as _paths

_JINWU_PROJECT_KEYS = frozenset(
    {"project_id", "display_name", "continuity_policy", "schema_version"}
)
_NON_JINWU_PROJECT_KEYS = frozenset({"targets", "projectType", "frameworks"})


def _short_hash(text: str, *, n: int = 16) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:n]


def _run_git(args: list[str], cwd: Path) -> str | None:
    try:
        result = subprocess.run(
            ["git", *args],
            cwd=str(cwd),
            check=False,
            capture_output=True,
            text=True,
            timeout=2,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    if result.returncode != 0:
        return None
    value = result.stdout.strip()
    return value or None


def _read_jinwu_project_json(project_json: Path) -> dict[str, Any] | None:
    """Return parsed Jinwu project metadata when ``project_json`` looks like a Jinwu project."""
    try:
        if project_json.is_symlink() or not project_json.is_file():
            return None
        raw = json.loads(project_json.read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, ValueError):
        return None
    if not isinstance(raw, dict):
        return None

    parent_dir = project_json.parent
    is_under_projects = parent_dir.parent.name == "projects"
    if not is_under_projects:
        if any(key in raw for key in _NON_JINWU_PROJECT_KEYS) and (
            "project_id" not in raw and "continuity_policy" not in raw
        ):
            return None
        if not any(key in raw for key in _JINWU_PROJECT_KEYS):
            return None
    return raw


def detect_jinwu_project_root(
    workspace: str | Path | None = None,
) -> tuple[Path, dict[str, Any]] | None:
    """Walk up from ``workspace`` to detect a Jinwu managed project root.

    Jinwu projects live at ``<base>/projects/<slug>/`` containing
    ``project.json``, while individual task threads/swarms run under
    ``runs/<run_id>/`` (often with their own local ``.git`` directory).
    Detecting ``project.json`` first guarantees every run, swarm branch, and
    shared directory under the same Jinwu project resolves to the exact same
    canonical project identity.
    """
    start = Path(workspace or _paths.workspace_root()).expanduser()
    try:
        resolved = Path(os.path.realpath(str(start)))
    except OSError:
        resolved = start.resolve()

    if resolved.is_file():
        resolved = resolved.parent

    for candidate in (resolved, *resolved.parents):
        metadata = _read_jinwu_project_json(candidate / "project.json")
        if metadata is not None:
            real_root = Path(os.path.realpath(str(candidate)))
            return real_root, metadata
    return None


def resolve_project_info(
    workspace: str | Path | None = None,
) -> tuple[str, dict[str, str]]:
    """Return ``(project_id, metadata_dict)`` for a workspace.

    Priority:
    1. Jinwu managed project root (directory with ``project.json``):
       ``P-<sha256("jinwu-project:" + realpath(project_root))[:16]>``
    2. Git repository remote ``origin`` URL (for non-Jinwu workspaces):
       ``P-<sha256("git-remote:" + remote)[:16]>``
    3. Git repository root path:
       ``P-<sha256("git-root:" + git_root)[:16]>``
    4. Resolved workspace path fallback:
       ``P-<sha256("path:" + root)[:16]>``
    """
    jinwu = detect_jinwu_project_root(workspace)
    if jinwu is not None:
        project_root, raw_meta = jinwu
        real_root_str = os.path.realpath(str(project_root))
        project_id = f"P-{_short_hash(f'jinwu-project:{real_root_str}')}"
        slug = str(raw_meta.get("project_id") or project_root.name).strip() or project_root.name
        display_name = str(raw_meta.get("display_name") or slug).strip() or slug
        metadata = {
            "project_id": project_id,
            "slug": slug,
            "display_name": display_name,
            "project_root": real_root_str,
        }
        return project_id, metadata

    root = Path(workspace or _paths.workspace_root()).expanduser().resolve()
    git_root = _run_git(["rev-parse", "--show-toplevel"], root)
    if git_root:
        git_root_path = Path(git_root).expanduser().resolve()
        remote = _run_git(["remote", "get-url", "origin"], git_root_path)
        source = f"git-remote:{remote}" if remote else f"git-root:{git_root_path}"
        project_id = f"P-{_short_hash(source)}"
        slug = git_root_path.name or root.name or project_id
        metadata = {
            "project_id": project_id,
            "slug": slug,
            "display_name": slug,
            "project_root": os.path.realpath(str(git_root_path)),
        }
        return project_id, metadata

    project_id = f"P-{_short_hash(f'path:{root}')}"
    slug = root.name or project_id
    metadata = {
        "project_id": project_id,
        "slug": slug,
        "display_name": slug,
        "project_root": os.path.realpath(str(root)),
    }
    return project_id, metadata


def resolve_project_id(workspace: str | Path | None = None) -> str:
    """Return the stable id used for this workspace's project memory."""
    project_id, _metadata = resolve_project_info(workspace)
    return project_id


def write_project_meta_if_needed(
    memory_dir: str | Path,
    project_id: str,
    metadata: dict[str, str] | None = None,
    *,
    workspace: str | Path | None = None,
) -> Path | None:
    """Lazily write ``profile/projects/{project_id}/project_meta.json`` on memory write.

    Never called on read paths so empty project directories are never created.
    """
    if not project_id or not project_id.strip():
        return None
    meta = dict(metadata) if metadata else None
    if meta is None and workspace is not None:
        resolved_id, resolved_meta = resolve_project_info(workspace)
        if resolved_id == project_id:
            meta = resolved_meta
    if not meta:
        return None

    payload = {
        "project_id": str(meta.get("project_id") or project_id),
        "slug": str(meta.get("slug") or project_id),
        "display_name": str(meta.get("display_name") or meta.get("slug") or project_id),
        "project_root": str(meta.get("project_root") or ""),
    }
    target = Path(memory_dir).expanduser() / "profile" / "projects" / project_id / "project_meta.json"
    serialized = json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    try:
        if target.is_file() and target.read_text(encoding="utf-8") == serialized:
            return target
    except OSError:
        pass

    target.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{target.name}.", suffix=".tmp", dir=target.parent
    )
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(serialized)
        os.replace(tmp_path, target)
    except OSError:
        tmp_path.unlink(missing_ok=True)
        return None
    return target
