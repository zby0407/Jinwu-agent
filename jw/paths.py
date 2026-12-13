"""Path resolution utilities for JW runtime directories."""

from __future__ import annotations

import os
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime
from pathlib import Path


def _expand(path: str) -> Path:
    return Path(path).expanduser()


def _env_path(key: str) -> Path | None:
    value = os.getenv(key)
    if not value:
        return None
    return _expand(value)


def _default_workspace_root() -> Path:
    """Keep runtime state out of the JW source repository root.

    For an ordinary user project, the current directory remains the workspace.
    When JW itself is run from its source checkout, mutable state is contained
    by the checkout's ``workspace/`` directory.
    """

    current = Path.cwd()
    if (current / "pyproject.toml").is_file() and (current / "jw").is_dir():
        return current / "workspace"
    return current


WORKSPACE_ROOT = _env_path("JW_WORKSPACE_DIR") or _default_workspace_root()

# MCP calls can overlap in one process.  These bindings provide request-local
# overrides for code that needs the active workspace without changing the
# process-wide defaults used by the CLI.
_workspace_root_context: ContextVar[Path | None] = ContextVar(
    "jw_workspace_root", default=None
)
_active_workspace_context: ContextVar[Path | None] = ContextVar(
    "jw_active_workspace", default=None
)

RUNS_DIR = _env_path("JW_RUNS_DIR") or (WORKSPACE_ROOT / "runs")
USER_SKILLS_DIR = _env_path("JW_SKILLS_DIR") or (WORKSPACE_ROOT / "skills")
MEDIA_DIR = _env_path("JW_MEDIA_DIR") or (WORKSPACE_ROOT / "media")


def _global_data_dir() -> Path:
    """Global application data directory (~/.jw/ by default).

    This is the base for skills/, memories/, history — things
    that are NOT configuration but application state. Config files (config.yaml,
    mcp.yaml) continue to live in XDG_CONFIG_HOME.
    """
    return Path.home() / ".jw"


# Global data dir: ~/.jw/ by default, overridable via env var.
DATA_DIR: Path = _env_path("JW_DATA_DIR") or _global_data_dir()


def _global_skills_dir() -> Path:
    return DATA_DIR / "skills"


def _global_memories_dir() -> Path:
    return DATA_DIR / "memories"


# Global skills: shared across all workspaces (~/.jw/skills/)
GLOBAL_SKILLS_DIR: Path = _global_skills_dir()

# Global memories: shared across all workspaces (~/.jw/memories/)
GLOBAL_MEMORIES_DIR: Path = _global_memories_dir()

# Memories dir: global by default, overridable via env var.
# Supports both new (JW_MEMORIES_DIR) and old (JW_MEMORY_DIR) env vars.
MEMORIES_DIR: Path = (
    _env_path("JW_MEMORIES_DIR") or _env_path("JW_MEMORY_DIR") or GLOBAL_MEMORIES_DIR
)
MEMORY_DIR = MEMORIES_DIR  # backward compat alias


def set_workspace_root(path: str | Path) -> None:
    """Update workspace root and re-derive dependent directories.

    Directories with an explicit environment-variable override keep their
    env-var value; all others are re-derived from the new root.
    Also resets ``_active_workspace`` to the new root as a safe default.

    Note: MEMORIES_DIR is global (not workspace-scoped) but env var overrides
    are re-evaluated here to support late-set environment variables.
    """
    global \
        WORKSPACE_ROOT, \
        RUNS_DIR, \
        MEMORIES_DIR, \
        MEMORY_DIR, \
        USER_SKILLS_DIR, \
        MEDIA_DIR, \
        _active_workspace
    WORKSPACE_ROOT = Path(path).resolve()
    _active_workspace = WORKSPACE_ROOT
    RUNS_DIR = _env_path("JW_RUNS_DIR") or (WORKSPACE_ROOT / "runs")
    MEMORIES_DIR = (
        _env_path("JW_MEMORIES_DIR")
        or _env_path("JW_MEMORY_DIR")
        or GLOBAL_MEMORIES_DIR
    )
    MEMORY_DIR = MEMORIES_DIR
    USER_SKILLS_DIR = _env_path("JW_SKILLS_DIR") or (WORKSPACE_ROOT / "skills")
    MEDIA_DIR = _env_path("JW_MEDIA_DIR") or (WORKSPACE_ROOT / "media")


def ensure_dirs() -> None:
    """Create runtime subdirectories if they do not exist.

    Creates DATA_DIR (and MEMORIES_DIR as its subdir). Skills directories
    are created on demand by ``install_skill()`` when the user first
    installs a skill.

    Does NOT create the workspace root itself — it should already exist
    (either the user's cwd or a directory they specified).
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    MEMORIES_DIR.mkdir(parents=True, exist_ok=True)


def default_workspace_dir() -> Path:
    """Default workspace for non-CLI usage."""
    return workspace_root()


def workspace_root() -> Path:
    """Return the workspace root bound to the current execution context."""
    return _workspace_root_context.get() or WORKSPACE_ROOT


def active_workspace() -> Path:
    """Return the virtual-path root bound to the current execution context."""
    return _active_workspace_context.get() or _active_workspace


def user_skills_dir() -> Path:
    """Return workspace-local skills, respecting an explicit directory override."""
    root = _workspace_root_context.get()
    if root is None:
        return USER_SKILLS_DIR
    return _env_path("JW_SKILLS_DIR") or (root / "skills")


@contextmanager
def workspace_context(
    root: str | Path,
    *,
    active: str | Path | None = None,
) -> Iterator[None]:
    """Bind workspace paths for one call and restore them on exit."""
    root_path = Path(root).expanduser().resolve()
    active_path = (
        Path(active).expanduser().resolve() if active is not None else root_path
    )
    root_token = _workspace_root_context.set(root_path)
    active_token = _active_workspace_context.set(active_path)
    try:
        yield
    finally:
        _active_workspace_context.reset(active_token)
        _workspace_root_context.reset(root_token)


def new_run_dir(session_id: str | None = None) -> Path:
    """Create a new run directory name under RUNS_DIR (path only)."""
    if session_id is None:
        session_id = datetime.now().strftime("%Y%m%d_%H%M%S")
    root = _workspace_root_context.get()
    runs = RUNS_DIR if root is None else (_env_path("JW_RUNS_DIR") or root / "runs")
    return runs / session_id


# Active workspace (may differ from WORKSPACE_ROOT in per-session modes)
_active_workspace: Path = WORKSPACE_ROOT


def set_active_workspace(path: str | Path) -> None:
    """Update the active workspace root (called on agent creation)."""
    global _active_workspace
    _active_workspace = Path(path).resolve()


def resolve_virtual_path(virtual_path: str) -> Path:
    """Resolve a virtual workspace path (e.g. /image.png) to a real filesystem path."""
    vpath = virtual_path if virtual_path.startswith("/") else "/" + virtual_path
    return (active_workspace() / vpath.lstrip("/")).resolve()
