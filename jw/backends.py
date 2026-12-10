"""Custom backends for JW agent."""

import hashlib
import json
import logging
import os
import posixpath
import re
import sys
import uuid
from collections.abc import Iterable, Mapping
from functools import wraps
from pathlib import Path

from deepagents.backends import FilesystemBackend, LocalShellBackend
from deepagents.backends.protocol import (
    PERMISSION_DENIED,
    BackendProtocol,
    EditResult,
    ExecuteResponse,
    FileDownloadResponse,
    FileUploadResponse,
    GlobResult,
    GrepResult,
    LsResult,
    ReadResult,
    WriteResult,
)

from . import paths
from .memory.shell import shell_settings
from .memory.shell import (
    BLOCKED_COMMANDS as BLOCKED_COMMANDS,
    _BASH_LANGUAGE as _BASH_LANGUAGE,
    _BUILTIN_SKILLS_DIR as _BUILTIN_SKILLS_DIR,
    _DESTRUCTIVE_PATTERNS as _DESTRUCTIVE_PATTERNS,
    _FIND_WRITE_ACTIONS as _FIND_WRITE_ACTIONS,
    _INLINE_CODE_VIRTUAL_LITERAL as _INLINE_CODE_VIRTUAL_LITERAL,
    _PATH_PATTERNS as _PATH_PATTERNS,
    _QUOTED_VIRTUAL_PATH_TOKEN as _QUOTED_VIRTUAL_PATH_TOKEN,
    _READ_ONLY_MOUNT_COMMANDS as _READ_ONLY_MOUNT_COMMANDS,
    _SAFE_SHELL_DEVICE_PATHS as _SAFE_SHELL_DEVICE_PATHS,
    _SAFE_SHELL_FD_PATTERN as _SAFE_SHELL_FD_PATTERN,
    _SSH_OPTIONS_WITH_VALUE as _SSH_OPTIONS_WITH_VALUE,
    _SYSTEM_PATH_PREFIXES as _SYSTEM_PATH_PREFIXES,
    _WINDOWS_MKDIR_PARENTS_RE as _WINDOWS_MKDIR_PARENTS_RE,
    _allowed_prefix_starts_at as _allowed_prefix_starts_at,
    _apply_byte_replacements as _apply_byte_replacements,
    _builtin_skill_roots as _builtin_skill_roots,
    _cmd_quote as _cmd_quote,
    _collect_executable_positions as _collect_executable_positions,
    _decoded_shell_word as _decoded_shell_word,
    _extract_all_paths as _extract_all_paths,
    _guard_bare_absolute as _guard_bare_absolute,
    _has_traversal_component as _has_traversal_component,
    _inline_code_executable_flag as _inline_code_executable_flag,
    _inline_virtual_path as _inline_virtual_path,
    _is_safe_shell_device_path as _is_safe_shell_device_path,
    _is_shell_assignment as _is_shell_assignment,
    _is_single_quoted_word as _is_single_quoted_word,
    _is_ssh_executable as _is_ssh_executable,
    _is_under_allowed_prefix as _is_under_allowed_prefix,
    _is_windows as _is_windows,
    _mask_spans as _mask_spans,
    _mask_ssh_remote_commands as _mask_ssh_remote_commands,
    _node_text as _node_text,
    _normalize_windows_shell_command as _normalize_windows_shell_command,
    _parse_shell as _parse_shell,
    _path_under_read_only_mount as _path_under_read_only_mount,
    _platform_quote as _platform_quote,
    _resolve_virtual_mount_path as _resolve_virtual_mount_path,
    _restore_spans as _restore_spans,
    _rewrite_inline_code_virtual_paths as _rewrite_inline_code_virtual_paths,
    _rewrite_quoted_path as _rewrite_quoted_path,
    _rewrite_shell_path_arguments as _rewrite_shell_path_arguments,
    _rewrite_ssh_remote_virtual_paths as _rewrite_ssh_remote_virtual_paths,
    _rewrite_unquoted_path as _rewrite_unquoted_path,
    _shell_token_spans as _shell_token_spans,
    _skills_tier_paths as _skills_tier_paths,
    _split_shell_commands as _split_shell_commands,
    _ssh_executable_index as _ssh_executable_index,
    _ssh_host_index as _ssh_host_index,
    _ssh_invocations as _ssh_invocations,
    _ssh_option_consumes_next as _ssh_option_consumes_next,
    _ssh_remote_command_spans as _ssh_remote_command_spans,
    _subpath_under_mount as _subpath_under_mount,
    _validate_read_only_mount_command as _validate_read_only_mount_command,
    _validate_ssh_remote_command_format as _validate_ssh_remote_command_format,
    _walk_nodes as _walk_nodes,
    _windows_source_command_error as _windows_source_command_error,
    convert_virtual_paths_in_command as convert_virtual_paths_in_command,
    prepare_sandbox_command as prepare_sandbox_command,
    validate_command as validate_command,
)

logger = logging.getLogger(__name__)

_BUILTIN_SKILL_ROOTS = _builtin_skill_roots()


def _legacy_shell_helper(function):
    @wraps(function)
    def call(*args, **kwargs):
        with shell_settings(
            windows=_is_windows(), builtin_root=Path(_BUILTIN_SKILLS_DIR)
        ):
            return function(*args, **kwargs)

    return call


_builtin_skill_roots = _legacy_shell_helper(_builtin_skill_roots)
_skills_tier_paths = _legacy_shell_helper(_skills_tier_paths)
_platform_quote = _legacy_shell_helper(_platform_quote)
_normalize_windows_shell_command = _legacy_shell_helper(
    _normalize_windows_shell_command
)
_windows_source_command_error = _legacy_shell_helper(_windows_source_command_error)
convert_virtual_paths_in_command = _legacy_shell_helper(
    convert_virtual_paths_in_command
)
prepare_sandbox_command = _legacy_shell_helper(prepare_sandbox_command)

# Reproduced here to dodge a circular import from .agent (the canonical
# SKILLS_DIR constant).

# System path prefixes that should never appear in virtual paths.
# If the agent hallucinates an absolute system path, we block it.

# Safe character devices that shell programs conventionally use for
# redirection. They are not workspace files and must neither be rewritten to
# ``./dev/...`` nor rejected as an escaped host path.


_STRUCTURED_ARTIFACT_MEDIA_TYPES = {
    ".arrow": "application/vnd.apache.arrow.file",
    ".csv": "text/csv",
    ".db": "application/vnd.sqlite3",
    ".feather": "application/vnd.apache.arrow.file",
    ".json": "application/json",
    ".jsonl": "application/x-ndjson",
    ".ndjson": "application/x-ndjson",
    ".parquet": "application/vnd.apache.parquet",
    ".sqlite": "application/vnd.sqlite3",
    ".sqlite3": "application/vnd.sqlite3",
    ".tsv": "text/tab-separated-values",
    ".xml": "application/xml",
    ".yaml": "application/yaml",
    ".yml": "application/yaml",
}
_ARTIFACT_SCAN_SKIP_DIRS = {
    ".git",
    ".mypy_cache",
    ".pytest_cache",
    ".ruff_cache",
    ".venv",
    ".venv-sandbox",
    "__pycache__",
    "node_modules",
}
_ARTIFACT_MANIFEST_MAX_FILES = 25
_ARTIFACT_HASH_MAX_BYTES = 64 * 1024 * 1024

# Path-confinement patterns: keep the agent inside the workspace. These are
# bypassed in dangerous mode (real-filesystem access).
# Destructive patterns: catastrophic regardless of mode — always enforced.

# Dangerous commands that should never be executed


# Resolve the packaged bundle layout once at module import. Graph modules are
# imported on LangGraph's worker thread; task-scoped backend factories may run
# later on the ASGI event loop and must not call scandir there.
_BUILTIN_SKILL_ROOTS = _builtin_skill_roots()


def _structured_artifact_snapshot(
    root: Path,
) -> dict[str, tuple[int, int, str | None]]:
    """Return content-aware change signatures for structured files below *root*.

    Size and mtime alone miss same-size rewrites on filesystems with coarse
    timestamp resolution. Bounded files are therefore hashed in the snapshot;
    large files retain the cheap metadata signature and are hashed only when
    they are later emitted in a manifest.
    """

    snapshot: dict[str, tuple[int, int, str | None]] = {}
    if not root.is_dir():
        return snapshot

    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(
            name
            for name in dirnames
            if name not in _ARTIFACT_SCAN_SKIP_DIRS
            and not (Path(dirpath) / name).is_symlink()
        )
        for filename in sorted(filenames):
            path = Path(dirpath) / filename
            if path.suffix.casefold() not in _STRUCTURED_ARTIFACT_MEDIA_TYPES:
                continue
            try:
                if path.is_symlink() or not path.is_file():
                    continue
                stat = path.stat()
                relative = path.relative_to(root).as_posix()
            except OSError:
                continue
            snapshot[relative] = (
                stat.st_mtime_ns,
                stat.st_size,
                _sha256_file(path, stat.st_size),
            )
    return snapshot


def _sha256_file(path: Path, size: int) -> str | None:
    """Hash bounded artifacts so later computations can name exact inputs."""
    if size > _ARTIFACT_HASH_MAX_BYTES:
        return None
    digest = hashlib.sha256()
    try:
        with path.open("rb") as file:
            for chunk in iter(lambda: file.read(1024 * 1024), b""):
                digest.update(chunk)
    except OSError:
        return None
    return digest.hexdigest()


def _structured_artifact_manifest(
    root: Path,
    before: dict[str, tuple[int, int, str | None]],
    after: dict[str, tuple[int, int, str | None]],
) -> str | None:
    """Render a bounded, machine-readable manifest for changed data artifacts."""

    def content_changed(relative: str, signature: tuple[int, int, str | None]) -> bool:
        previous = before.get(relative)
        if previous is None:
            return True
        # Context preparation can rewrite identical JSON while a shell tool is
        # running. A timestamp change is not a new data artifact when both
        # bounded snapshots have the same content hash and byte count.
        if previous[2] is not None and signature[2] is not None:
            return previous[1:] != signature[1:]
        return previous != signature

    changed = [
        relative
        for relative, signature in after.items()
        if content_changed(relative, signature)
    ]
    if not changed:
        return None

    files: list[dict[str, object]] = []
    for relative in sorted(changed)[:_ARTIFACT_MANIFEST_MAX_FILES]:
        _, size, content_sha256 = after[relative]
        path = root / relative
        item: dict[str, object] = {
            "path": "/" + relative,
            "change": "created" if relative not in before else "modified",
            "media_type": _STRUCTURED_ARTIFACT_MEDIA_TYPES[path.suffix.casefold()],
            "bytes": size,
        }
        sha256 = content_sha256 or _sha256_file(path, size)
        if sha256 is not None:
            item["sha256"] = sha256
        files.append(item)

    payload: dict[str, object] = {"version": 1, "files": files}
    if len(changed) > len(files):
        payload["omitted_file_count"] = len(changed) - len(files)
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    return (
        "<artifact_manifest>\n"
        f"{encoded}\n"
        "</artifact_manifest>\n"
        "Downstream code must read these artifact paths directly; do not "
        "transcribe their rows or numeric values into source code."
    )


class ReadOnlyFilesystemBackend(FilesystemBackend):
    """
    Read-only filesystem backend.

    Allows read, ls, grep, glob operations but blocks write, edit, and upload.
    Used for skills directory — agent can read skill definitions but cannot
    modify them.
    """

    def write(self, file_path: str, content: str) -> WriteResult:
        return WriteResult(
            error="This directory is read-only. Write operations are not permitted here."
        )

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        return EditResult(
            error="This directory is read-only. Edit operations are not permitted here."
        )

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        return [
            FileUploadResponse(
                path=file_path,
                error="This directory is read-only. Upload operations are not permitted here.",
            )
            for file_path, _ in files
        ]


class MemoryFilesystemBackend(FilesystemBackend):
    """Filesystem backend for memory files with structured-write enforcement.

    Agents may read memory files and edit existing profile notes, but raw file
    creation is blocked so observations are recorded through memory tools.
    """

    _RAW_WRITE_ERROR = (
        "Raw writes to /memories are blocked. Edit existing "
        "/memories/profile/... files or use memory tools."
    )
    _RAW_EDIT_ERROR = (
        "Raw edits under /memories are limited to existing "
        "/memories/profile/... files. Use memory tools for observations."
    )

    @staticmethod
    def _is_profile_path(file_path: str) -> bool:
        normalized = posixpath.normpath("/" + file_path.strip().lstrip("/"))
        return normalized == "/profile" or normalized.startswith("/profile/")

    def write(self, file_path: str, content: str) -> WriteResult:
        return WriteResult(error=self._RAW_WRITE_ERROR)

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        if not self._is_profile_path(file_path):
            return EditResult(error=self._RAW_EDIT_ERROR)
        return super().edit(file_path, old_string, new_string, replace_all)

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        return [
            FileUploadResponse(path=file_path, error=self._RAW_WRITE_ERROR)
            for file_path, _ in files
        ]


def build_memory_agent_backend(
    *,
    workspace_dir: str | Path,
    memory_dir: str | Path,
):
    """Build the standard memory-agent backend with guarded `/memories/` routing."""
    from deepagents.backends import CompositeBackend

    return CompositeBackend(
        default=FilesystemBackend(root_dir=str(workspace_dir), virtual_mode=True),
        routes={
            "/memories/": MemoryFilesystemBackend(
                root_dir=str(memory_dir),
                virtual_mode=True,
            )
        },
    )


def build_memory_worker_backend(
    *,
    workspace_dir: str | Path,
    memory_dir: str | Path,
):
    """Build the memory-worker backend.

    Workers may update profile memory through /memories/profile/... and write
    observations through structured tools. The workspace itself is read-only.
    """
    from deepagents.backends import CompositeBackend

    return CompositeBackend(
        default=ReadOnlyFilesystemBackend(
            root_dir=str(workspace_dir),
            virtual_mode=True,
        ),
        routes={
            "/memories/": MemoryFilesystemBackend(
                root_dir=str(memory_dir),
                virtual_mode=True,
            )
        },
    )


def build_autoskill_agent_backend(
    *,
    memory_dir: str | Path,
    proposals_dir: str | Path,
    sandbox_timeout: int = 300,
):
    """Build the AutoSkills backend.

    AutoSkills has a different security model from ordinary memory
    maintenance: it can read memories and installed skills, write proposal
    folders, and run shell validation from the proposal root.
    """
    from deepagents.backends import CompositeBackend

    return CompositeBackend(
        default=AutoskillProposalSandboxBackend(
            root_dir=str(proposals_dir),
            timeout=sandbox_timeout,
        ),
        routes={
            "/memories/": ReadOnlyFilesystemBackend(
                root_dir=str(memory_dir),
                virtual_mode=True,
            ),
            "/skills/": MergedSkillsBackend(
                primary_dir=str(paths.USER_SKILLS_DIR),
                global_dir=str(paths.GLOBAL_SKILLS_DIR),
                secondary_dir=str(_BUILTIN_SKILLS_DIR),
                secondary_roots=tuple(str(path) for path in _BUILTIN_SKILL_ROOTS),
                writable_primary=False,
            ),
            "/autoskill-proposals/": FilesystemBackend(
                root_dir=str(proposals_dir),
                virtual_mode=True,
            ),
        },
    )


class MergedSkillsBackend(BackendProtocol):
    """Skills backend that merges up to three skill directories.

    Priority (high → low):
    1. primary   — workspace/skills/  (project-local, writable)
    2. global    — ~/.jw/skills/  (user global, read-only)
    3. secondary — built-in bundle ``*/skills/`` roots (PyPI, read-only)

    Higher-priority skills override lower-priority skills with the same name.
    All directories share the same virtual path namespace (/skills/).
    Only the workspace tier (primary) allows write and edit operations.
    """

    def __init__(
        self,
        primary_dir: str,
        secondary_dir: str,
        global_dir: str | None = None,
        writable_primary: bool = True,
        secondary_roots: tuple[str, ...] | None = None,
    ):
        primary_backend = (
            FilesystemBackend if writable_primary else ReadOnlyFilesystemBackend
        )
        self._primary = primary_backend(root_dir=primary_dir, virtual_mode=True)
        self._global = (
            ReadOnlyFilesystemBackend(root_dir=global_dir, virtual_mode=True)
            if global_dir
            else None
        )
        roots = (
            tuple(Path(path) for path in secondary_roots)
            if secondary_roots is not None
            else _builtin_skill_roots(Path(secondary_dir))
        )
        self._secondaries = tuple(
            ReadOnlyFilesystemBackend(root_dir=str(root), virtual_mode=True)
            for root in roots
        )

    def _backends(self):
        """Yield backends in priority order: primary → global → secondary."""
        yield self._primary
        if self._global:
            yield self._global
        yield from self._secondaries

    # -- read: try each tier in priority order --

    def read(self, file_path: str, offset: int = 0, limit: int = 2000) -> str:
        for backend in list(self._backends())[:-1]:
            try:
                result = backend.read(file_path, offset, limit)
                if hasattr(result, "error"):
                    if result.error is None:
                        return result
                elif not str(result).startswith("Error:"):
                    return result
            except (ValueError, FileNotFoundError, OSError):
                pass
        backends = list(self._backends())
        if not backends:
            return "Error: skill backend is unavailable"
        return backends[-1].read(file_path, offset, limit)

    # -- ls: merge all tiers, higher priority wins on name conflicts --

    def ls(self, path: str = "/") -> LsResult:
        merged: dict = {}
        for backend in reversed(list(self._backends())):
            result = backend.ls(path)
            for item in result.entries or []:
                merged[item["path"]] = item
        return LsResult(entries=sorted(merged.values(), key=lambda x: x["path"]))

    # -- grep: search all tiers --

    def grep(
        self, pattern: str, path: str | None = None, glob: str | None = None
    ) -> GrepResult:
        matches = []
        for backend in self._backends():
            try:
                result = backend.grep(pattern, path, glob)
                matches.extend(result.matches or [])
            except OSError:
                logger.warning(
                    "grep backend is unavailable: %s",
                    type(backend).__name__,
                    exc_info=True,
                )
        return GrepResult(matches=matches)

    # -- glob: merge all tiers, higher priority wins on name conflicts --

    def glob(self, pattern: str, path: str = "/") -> GlobResult:
        merged: dict = {}
        for backend in reversed(list(self._backends())):
            try:
                result = backend.glob(pattern, path)
                for item in result.matches or []:
                    merged[item["path"]] = item
            except OSError:
                logger.warning(
                    "glob backend is unavailable: %s",
                    type(backend).__name__,
                    exc_info=True,
                )
        return GlobResult(matches=sorted(merged.values(), key=lambda x: x["path"]))

    # -- write / edit: only workspace/skills/ (primary) is writable --

    def write(self, file_path: str, content: str) -> WriteResult:
        return self._primary.write(file_path, content)

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        return self._primary.edit(file_path, old_string, new_string, replace_all)

    # -- download / upload --

    def download_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        """Download files, trying each tier in priority order."""
        backends = list(self._backends())
        responses: list[FileDownloadResponse] = []
        for path in paths:
            resp = backends[-1].download_files([path])[0]
            for backend in backends[:-1]:
                candidate = backend.download_files([path])[0]
                if candidate.error is None:
                    resp = candidate
                    break
            responses.append(resp)
        return responses

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        return self._primary.upload_files(files)


# ---------------------------------------------------------------------------
# Per-agent skill allowlist view
# ---------------------------------------------------------------------------

#: Virtual root that every skill directory is mounted under.
SKILLS_VIRTUAL_ROOT = "/skills"


def normalize_skills_virtual_path(path: str) -> str:
    """Return ``path`` as a ``/``-anchored, slash-collapsed virtual path."""
    if not path:
        return "/"
    return "/" + str(path).strip("/")


def is_skills_root_path(path: str) -> bool:
    """Whether ``path`` is the aggregate skills root (``/skills`` or ``/skills/``)."""
    return normalize_skills_virtual_path(path) == SKILLS_VIRTUAL_ROOT


def skill_name_from_virtual_path(path: str) -> str | None:
    """Return the skill directory name of a ``/skills/<name>[/...]`` path.

    ``None`` means the path does not point *inside* a skill directory — it is
    either the skills root itself or an unrelated workspace path — so callers
    must not scope it.
    """
    prefix = SKILLS_VIRTUAL_ROOT + "/"
    normalized = normalize_skills_virtual_path(path)
    if not normalized.startswith(prefix):
        return None
    return normalized[len(prefix) :].split("/", 1)[0] or None


def _normalize_skill_names(names: Iterable[str] | None) -> frozenset[str]:
    """Normalize skill names or ``/skills/<name>`` sources to bare names."""
    normalized: set[str] = set()
    for name in names or ():
        candidate = str(name).strip().strip("/")
        candidate = candidate.removeprefix("skills/").split("/", 1)[0]
        if candidate:
            normalized.add(candidate)
    return frozenset(normalized)


class ScopedSkillsBackend:
    """Allowlist-restricted view over a skills-capable backend.

    ``deepagents``' ``SkillsMiddleware`` treats every entry of ``sources`` as a
    directory *containing* skill directories and only ever calls two backend
    APIs to discover them: ``ls()`` on the source and ``download_files()`` for
    the ``SKILL.md`` files found there.  Passing one source per skill
    (``/skills/<name>``) therefore discovers nothing at all — the only working
    source shape is the aggregate root ``/skills/``.

    Since the aggregate root sees every installed skill, the per-agent
    allowlist (registry assignment + user installs - toggled-off skills) has
    to be enforced *inside* the backend instead of by trimming the source list.
    This view filters:

    * ``ls``/``als`` on the skills root — hides skill directories not allowed;
    * ``download_files``/``adownload_files`` — denies disallowed ``SKILL.md``;
    * ``read``/``aread``, ``glob``/``aglob``, ``grep``/``agrep`` — never expose
      content of a skill directory outside the allowlist.

    Everything else is delegated to ``inner`` through ``__getattr__``.  The
    class is intentionally **not** a ``BackendProtocol`` subclass and is only
    ever handed to ``SkillsMiddleware`` as its backend: ``protocol._resolve_backend``
    returns a non-protocol, non-callable object unchanged, while inheriting the
    protocol would shadow the delegated methods with ``NotImplementedError``.
    """

    def __init__(self, inner: BackendProtocol, allowed: Iterable[str] | None):
        self._inner = inner
        self._allowed = _normalize_skill_names(allowed)

    # -- introspection ---------------------------------------------------

    @property
    def inner(self) -> BackendProtocol:
        """The wrapped backend."""
        return self._inner

    @property
    def allowed(self) -> frozenset[str]:
        """Skill directory names this view may expose."""
        return self._allowed

    def __getattr__(self, name: str):
        # Only reached for attributes this view does not define itself.
        if name.startswith("__"):
            raise AttributeError(name)
        inner = self.__dict__.get("_inner")
        if inner is None:  # pragma: no cover - partially built object
            raise AttributeError(name)
        return getattr(inner, name)

    def __repr__(self) -> str:  # pragma: no cover - debugging aid
        return f"ScopedSkillsBackend(allowed={sorted(self._allowed)!r})"

    # -- scoping helpers -------------------------------------------------

    def _path_allowed(self, path: str) -> bool:
        name = skill_name_from_virtual_path(path)
        return name is None or name in self._allowed

    def _entry_allowed(self, entry: Mapping) -> bool:
        return self._path_allowed(str(entry.get("path") or ""))

    def _scope_error(self, path: str) -> str:
        return (
            f"{PERMISSION_DENIED}: '{path}' is not available to this agent "
            "(skill not assigned or disabled)"
        )

    def _filter_ls_result(self, path: str, result: LsResult) -> LsResult:
        if not is_skills_root_path(path) or result.error:
            return result
        return LsResult(
            entries=[e for e in (result.entries or []) if self._entry_allowed(e)]
        )

    # -- read-style operations -------------------------------------------

    def ls(self, path: str = "/") -> LsResult:
        return self._filter_ls_result(path, self._inner.ls(path))

    async def als(self, path: str = "/") -> LsResult:
        return self._filter_ls_result(path, await self._inner.als(path))

    def download_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        indexes = [i for i, p in enumerate(paths) if self._path_allowed(p)]
        delegated = self._inner.download_files([paths[i] for i in indexes])
        responses: list[FileDownloadResponse] = [
            FileDownloadResponse(path=p, error=PERMISSION_DENIED) for p in paths
        ]
        for index, response in zip(indexes, delegated, strict=False):
            responses[index] = response
        return responses

    async def adownload_files(self, paths: list[str]) -> list[FileDownloadResponse]:
        indexes = [i for i, p in enumerate(paths) if self._path_allowed(p)]
        delegated = await self._inner.adownload_files([paths[i] for i in indexes])
        responses: list[FileDownloadResponse] = [
            FileDownloadResponse(path=p, error=PERMISSION_DENIED) for p in paths
        ]
        for index, response in zip(indexes, delegated, strict=False):
            responses[index] = response
        return responses

    def read(self, file_path: str, offset: int = 0, limit: int = 2000) -> ReadResult:
        if not self._path_allowed(file_path):
            return ReadResult(error=self._scope_error(file_path))
        return self._inner.read(file_path, offset, limit)

    async def aread(
        self, file_path: str, offset: int = 0, limit: int = 2000
    ) -> ReadResult:
        if not self._path_allowed(file_path):
            return ReadResult(error=self._scope_error(file_path))
        return await self._inner.aread(file_path, offset, limit)

    def glob(self, pattern: str, path: str | None = None) -> GlobResult:
        result = self._inner.glob(pattern, path)
        return GlobResult(
            error=result.error,
            matches=[m for m in (result.matches or []) if self._entry_allowed(m)],
        )

    async def aglob(self, pattern: str, path: str | None = None) -> GlobResult:
        result = await self._inner.aglob(pattern, path)
        return GlobResult(
            error=result.error,
            matches=[m for m in (result.matches or []) if self._entry_allowed(m)],
        )

    def grep(
        self, pattern: str, path: str | None = None, glob: str | None = None
    ) -> GrepResult:
        result = self._inner.grep(pattern, path, glob)
        return GrepResult(
            error=result.error,
            matches=[m for m in (result.matches or []) if self._entry_allowed(m)],
        )

    async def agrep(
        self, pattern: str, path: str | None = None, glob: str | None = None
    ) -> GrepResult:
        result = await self._inner.agrep(pattern, path, glob)
        return GrepResult(
            error=result.error,
            matches=[m for m in (result.matches or []) if self._entry_allowed(m)],
        )


class CustomSandboxBackend(LocalShellBackend):
    """
    Custom sandbox backend - inherits LocalShellBackend with added safety.

    Features:
    - Inherits all file operations (ls, read, write, edit, grep, glob)
    - Inherits shell command execution with output truncation and timeout
    - Adds command validation to prevent directory traversal and dangerous operations
    - Adds path sanitization to auto-correct common LLM path mistakes
    - Compatible with LangGraph checkpointer (no thread locks)
    """

    def __init__(
        self,
        root_dir: str = ".",
        *,
        virtual_mode: bool = True,
        timeout: int = 300,
        max_output_bytes: int = 100_000,
        env: dict[str, str] | None = None,
        inherit_env: bool = True,
        dangerous: bool = False,
        ensure_root: bool = True,
        read_only_mounts: Mapping[str, str | Path] | None = None,
    ):
        """
        Initialize custom sandbox backend.

        Args:
            root_dir: File system root directory
            virtual_mode: Whether to enable virtual path mode
            timeout: Command execution timeout in seconds
            max_output_bytes: Max output size before truncation (default 100KB)
            env: Extra environment variables for subprocess
            inherit_env: Whether to inherit parent process env (default True)
            dangerous: Real-filesystem mode — the agent operates on real absolute
                paths anywhere on disk (no workspace confinement). Forces
                ``virtual_mode=False`` and relaxes path validation while keeping
                the privileged-command blocklist. Defaults to False.
            ensure_root: Create ``root_dir`` during construction. Task-scoped
                deployments pass False because the binding layer already creates
                it away from the async event loop.
            read_only_mounts: Virtual shell mounts mapped to concrete roots.
                Commands may inspect these roots or copy files into the task,
                but may not execute code against or mutate the mounted content.
        """
        self._dangerous = dangerous
        self._read_only_mounts = {
            "/" + mount.strip("/"): Path(root).expanduser().resolve()
            for mount, root in (read_only_mounts or {}).items()
        }
        if dangerous:
            # Real paths require the legacy (non-virtual) resolution path so the
            # parent backend returns absolute paths as-is.
            virtual_mode = False
        super().__init__(
            root_dir=root_dir,
            virtual_mode=virtual_mode,
            timeout=timeout,
            max_output_bytes=max_output_bytes,
            env=env,
            inherit_env=inherit_env,
        )
        if inherit_env:
            # The application can be launched via an explicit virtualenv
            # interpreter without activating that environment first.  Keep
            # agent shell commands on the same runtime so a plain `python`
            # does not fall through to a missing or inaccessible host entry.
            path_key = next(
                (key for key in self._env if key.upper() == "PATH"),
                "PATH",
            )
            runtime_bin = str(Path(sys.executable).parent)
            path_entries = self._env.get(path_key, "").split(os.pathsep)
            if runtime_bin not in path_entries:
                self._env[path_key] = os.pathsep.join(
                    [runtime_bin, *filter(None, path_entries)]
                )
        # Override parent's "local-" prefix with our own
        self._sandbox_id = f"jw-{uuid.uuid4().hex[:8]}"
        # Ensure working directory exists. Dynamic task backends are constructed
        # by a synchronous factory inside an async middleware node, so their
        # already-created roots must not call os.mkdir on that event loop.
        if ensure_root:
            os.makedirs(str(self.cwd), exist_ok=True)

    def _resolve_path(self, key: str) -> Path:
        """Resolve path with sanitization to prevent nested directories.

        Intercepts all file operations (read, write, edit, ls, grep, glob).
        Auto-corrects common LLM path mistakes instead of crashing:
          1. /Users/.../<cwd>/file.py      → /file.py (full cwd match — safest)
          2. /<ws_name>/file.py            → /file.py
          3. /Users/name/.../<ws_name>/f   → /f  (strip at LAST <ws_name>/)
          4. /Users/name/file.py           → /file.py (keep basename)

        In dangerous (real-filesystem) mode, skip all rewriting and let the
        parent resolve real absolute paths as-is.
        """
        if self._dangerous:
            return super()._resolve_path(key)

        cwd_str = str(self.cwd).rstrip("/")
        ws_name = Path(cwd_str).name  # e.g. "workspace", "my-project"

        # Prefer the full cwd match so a parent path that happens to contain
        # "/<ws_name>/" (e.g. cwd = /Users/u/workspace/.../workspace) doesn't
        # confuse the basename-based fallback below.
        if key == cwd_str:
            return super()._resolve_path("/")
        if key.startswith(cwd_str + "/"):
            return super()._resolve_path("/" + key[len(cwd_str) + 1 :])

        # Auto-strip /<ws_name>/ prefix to prevent nesting
        ws_prefix = f"/{ws_name}/"
        if key.startswith(ws_prefix):
            key = key[len(ws_prefix) - 1 :]  # "/<ws>/main.py" → "/main.py"
        elif key == f"/{ws_name}":
            key = "/"

        # Auto-correct system absolute paths
        for prefix in _SYSTEM_PATH_PREFIXES:
            if key.startswith(prefix):
                # rfind, not find: the cwd's parent path may itself contain
                # "/<ws_name>/" as a substring, and we want the boundary
                # nearest the file — the workspace mount.
                idx = key.rfind(ws_prefix)
                if idx != -1:
                    key = "/" + key[idx + len(ws_prefix) :]
                elif key.endswith(f"/{ws_name}"):
                    key = "/"
                else:
                    # Fall back to basename
                    key = "/" + Path(key).name
                break

        return super()._resolve_path(key)

    def execute(self, command: str, *, timeout: int | None = None) -> ExecuteResponse:
        """
        Execute shell command in sandbox environment.

        Commands are validated before execution to prevent:
        - Directory traversal (../)
        - Access to paths outside workspace
        - Dangerous system commands

        Then delegates to LocalShellBackend.execute() for actual execution.
        """
        command, error = prepare_sandbox_command(
            command,
            self.cwd,
            virtual_mode=self.virtual_mode,
            dangerous=self._dangerous,
            read_only_mounts=self._read_only_mounts,
        )
        if error:
            return ExecuteResponse(output=error, exit_code=1, truncated=False)

        track_artifacts = self.virtual_mode and not self._dangerous
        artifacts_before = (
            _structured_artifact_snapshot(Path(self.cwd)) if track_artifacts else {}
        )

        # Delegate to parent for subprocess execution
        response = super().execute(command, timeout=timeout)

        # Enhance timeout errors with actionable recovery guidance
        if response.exit_code == 124:
            cmd_words = command.split()
            grep_hint = cmd_words[0] if cmd_words else "process"
            # In dangerous mode `/` is the host root; use a workspace-relative
            # log path so the suggested command doesn't fail or write to `/`.
            output_log = "./output.log" if self._dangerous else "/output.log"
            bg_cmd = f'{command} > {output_log} 2>&1 & echo "PID: $!"'
            response = ExecuteResponse(
                output=(
                    f"{response.output}\n\n"
                    f"Recovery — pick one:\n"
                    f"  1. Needs more time? Re-run with a larger timeout (up to 3600s): "
                    f"execute(command=..., timeout=600)\n"
                    f"  2. Runs indefinitely? Run it in the background and keep the PID:\n"
                    f"       {bg_cmd}\n"
                    f"     Check: ps -p <PID>  (or: ps aux | grep {grep_hint})  ·  "
                    f"Read: cat {output_log}  ·  Stop: kill <PID>"
                ),
                exit_code=response.exit_code,
                truncated=response.truncated,
            )

        if track_artifacts:
            artifacts_after = _structured_artifact_snapshot(Path(self.cwd))
            manifest = _structured_artifact_manifest(
                Path(self.cwd),
                artifacts_before,
                artifacts_after,
            )
            if manifest is not None:
                response = ExecuteResponse(
                    output=f"{response.output.rstrip()}\n\n{manifest}",
                    exit_code=response.exit_code,
                    truncated=response.truncated,
                )

        return response


class AutoskillProposalSandboxBackend(CustomSandboxBackend):
    """Shell backend rooted at the autoskill proposal directory.

    File-tool writes through this backend are blocked; proposal writes go
    through the `/autoskill-proposals/` route. Shell commands run with cwd set
    to the proposal root so validation commands can inspect generated skill
    folders without executing in the user's project workspace.
    """

    _RAW_WRITE_ERROR = (
        "Raw workspace writes are blocked for AutoSkills. Write proposal files "
        "under /autoskill-proposals/<skill-name>/."
    )

    @staticmethod
    def _rewrite_autoskill_mount(command: str) -> str:
        return re.sub(
            r"(^|[\s'\"(=<>])/autoskill-proposals(?=/|$|[\s'\";|&)])",
            r"\1.",
            command,
        )

    def write(self, file_path: str, content: str) -> WriteResult:
        return WriteResult(error=self._RAW_WRITE_ERROR)

    def edit(
        self,
        file_path: str,
        old_string: str,
        new_string: str,
        replace_all: bool = False,
    ) -> EditResult:
        return EditResult(error=self._RAW_WRITE_ERROR)

    def upload_files(self, files: list[tuple[str, bytes]]) -> list[FileUploadResponse]:
        return [
            FileUploadResponse(path=file_path, error=self._RAW_WRITE_ERROR)
            for file_path, _ in files
        ]

    def execute(self, command: str, *, timeout: int | None = None) -> ExecuteResponse:
        return super().execute(
            self._rewrite_autoskill_mount(command),
            timeout=timeout,
        )
