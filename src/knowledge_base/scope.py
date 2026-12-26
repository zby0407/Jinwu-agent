"""Bind a host-selected workspace to all Wiki operations in this call."""

from __future__ import annotations

import hashlib
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path
from typing import Iterator


_workspace: ContextVar[Path | None] = ContextVar("wiki_workspace", default=None)
_read_only = ContextVar("wiki_read_only", default=False)


def workspace() -> Path | None:
    return _workspace.get()


def read_only() -> bool:
    return _read_only.get()


def project_key() -> str:
    root = workspace()
    if root is None:
        return ""
    if root.parent.name == "runs":
        root = root.parent.parent
    return hashlib.sha256(str(root).encode()).hexdigest()


def project_path(base: Path) -> Path:
    key = project_key()
    return base / "projects" / key if key else base


@contextmanager
def project_scope(root: str | Path | None, *, readonly: bool = False) -> Iterator[None]:
    """Nested tools may narrow access but never select a different project."""
    current = workspace()
    token = _workspace.set(
        current or (Path(root).expanduser().resolve() if root else None)
    )
    mode = _read_only.set(read_only() or readonly)
    try:
        yield
    finally:
        _read_only.reset(mode)
        _workspace.reset(token)
