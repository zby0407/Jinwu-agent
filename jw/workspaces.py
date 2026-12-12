"""Persistent project/run/thread workspace bindings.

Each deployment has a base workspace. Thread bindings travel with that root
and contain workspace-relative locations. Runtime readers resolve and verify
those locations against the currently selected root.

Task layout::

    <base>/projects/<project_id>/
      project.json
      shared/data/                 # created lazily for registered project data
      shared/data_manifest.json
      runs/<run_id>/
        task.json
        input_manifest.json
        context_snapshot.json
        inputs/ work/ deliverables/

Only ``runs/<run_id>`` is mounted as the agent's default working directory.
Stable project material is exposed to legacy scoped tools through the explicit
``/project/`` route, which points to ``shared/`` and therefore does not expose
previous run scratch space. Codex receives the concrete read-only host path in
runtime context because its native file tools operate on the real filesystem.
The visible task contract is intentionally small: source material in
``inputs/``, active work in ``work/``, and user-facing files in
``deliverables/``.  Internal tools may create compatibility directories such
as ``receipts/`` lazily, but they are not part of the default user-facing
layout.

WebUI conversations bind in ``workspace_mode=project``: the run id is derived
from the project, so every session of one project shares a single working
directory (``runs/run_<project>_<digest>/``) and new conversations stop
creating per-session folders.  Bindings written before that mode keep their
per-thread directories, and internal pipelines still create isolated runs.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import tempfile
import threading
import time
from collections.abc import Mapping, Sequence
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 2
BINDING_SCHEMA_VERSION = 4
_BINDINGS_SUBDIR = ".jw-workspace-bindings"
DEFAULT_PROJECT_ID = "default"
_LOCK = threading.RLock()
_BINDING_CACHE: dict[tuple[str, str], WorkspaceBinding] = {}
_PROJECT_INPUT_CACHE: dict[str, tuple[dict[str, Any], ...]] = {}
_SAFE_ID = re.compile(r"[^A-Za-z0-9._-]+")
_PROJECT_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,47}")
_PRIMARY_DATA_SUFFIXES = frozenset(
    {
        ".arrow",
        ".csv",
        ".dat",
        ".db",
        ".feather",
        ".fits",
        ".h5",
        ".hdf5",
        ".json",
        ".jsonl",
        ".nc",
        ".ndjson",
        ".npy",
        ".npz",
        ".parquet",
        ".sqlite",
        ".sqlite3",
        ".tsv",
        ".txt",
        ".xml",
        ".yaml",
        ".yml",
    }
)
_REFERENCE_CODE_SUFFIXES = frozenset(
    {
        ".awk",
        ".ipynb",
        ".jl",
        ".js",
        ".m",
        ".mjs",
        ".py",
        ".r",
        ".sh",
        ".sql",
        ".ts",
    }
)
_DERIVED_DATA_PATH_PARTS = frozenset(
    {
        "artifacts",
        "figures",
        "outputs",
        "reports",
        "results",
        "runs",
        "work",
    }
)
_FIXTURE_DATA_TOKENS = frozenset(
    {
        "demo",
        "dummy",
        "example",
        "fake",
        "fixture",
        "mock",
        "sample",
        "simulated",
        "synthetic",
        "test",
        "toy",
    }
)
_DERIVED_DATA_TOKENS = frozenset(
    {
        "estimate",
        "estimated",
        "forecast",
        "forecasted",
        "prediction",
        "predictions",
    }
)
_PATH_TOKEN = re.compile(r"[A-Za-z0-9]+")


def _project_data_tokens(relative: Path) -> set[str]:
    """Return filename/path tokens used for conservative data classification."""

    tokens: set[str] = set()
    for part in relative.parts:
        tokens.update(token.casefold() for token in _PATH_TOKEN.findall(part))
    return tokens


def _project_data_role(relative: Path) -> str:
    """Classify legacy data without treating code/results as model inputs."""

    parts = {part.casefold() for part in relative.parts[:-1]}
    if parts & _DERIVED_DATA_PATH_PARTS:
        return "derived_artifact"
    name = relative.name.casefold()
    if name.endswith(".provenance.json"):
        return "provenance"
    tokens = _project_data_tokens(relative)
    if tokens & _FIXTURE_DATA_TOKENS:
        return "test_fixture"
    if tokens & _DERIVED_DATA_TOKENS:
        return "derived_artifact"
    suffix = relative.suffix.casefold()
    if suffix in _REFERENCE_CODE_SUFFIXES:
        return "reference_code"
    if suffix in _PRIMARY_DATA_SUFFIXES:
        return "primary_data"
    return "project_reference"


def utc_now() -> str:
    return datetime.now(UTC).isoformat()


def _config_dir() -> Path:
    override = os.environ.get("JW_WORKSPACE_BINDINGS_DIR", "").strip()
    if override:
        return Path(override).expanduser().resolve()
    xdg = os.environ.get("XDG_CONFIG_HOME", "").strip()
    root = Path(xdg).expanduser() if xdg else Path.home() / ".config"
    return root / "jw" / "workspace_bindings"


def _legacy_binding_path(thread_id: str, base_workspace: str | Path) -> Path:
    """Locate the pre-portable registry entry for the current root."""

    base = str(Path(base_workspace).expanduser().resolve())
    digest = hashlib.sha256(f"{base}\0{thread_id}".encode()).hexdigest()
    return _config_dir() / f"{digest}.json"


def _binding_dir(base: Path) -> Path:
    directory = base / _BINDINGS_SUBDIR
    if directory.resolve() != directory:
        raise ValueError(
            "Workspace binding directory cannot redirect outside its location"
        )
    return directory


def binding_path(thread_id: str, base_workspace: str | Path) -> Path:
    base = Path(base_workspace).expanduser().resolve()
    digest = hashlib.sha256(thread_id.encode("utf-8")).hexdigest()
    return _binding_dir(base) / f"{digest}.json"


def _slug(value: str, *, fallback: str, limit: int = 48) -> str:
    cleaned = _SAFE_ID.sub("-", value.strip()).strip("-._")
    return (cleaned or fallback)[:limit]


def _run_id(thread_id: str) -> str:
    prefix = _slug(thread_id, fallback="thread", limit=18)
    digest = hashlib.sha256(thread_id.encode("utf-8")).hexdigest()[:8]
    return f"run_{prefix}_{digest}"


_LOCK_STALE_SECONDS = 10.0
_LOCK_DEADLINE_SECONDS = 15.0
_LOCK_POLL_SECONDS = 0.05


@contextmanager
def _run_file_lock(path: Path):
    """Serialize cross-process read-modify-writes of one run metadata file.

    Project-shared runs are rewritten by this process (bind refreshes) and
    by the Next server (uploads) concurrently. An exclusive lockfile with
    stale-holder takeover keeps those writers from dropping each other's
    rows without depending on platform-specific ``flock`` support. When a
    lock cannot be taken in time the caller proceeds without it: the
    atomic replacement keeps the file valid and only one membership row
    can be lost, which the next bind restores.
    """

    lock_path = path.with_name(f"{path.name}.lock")
    deadline = time.monotonic() + _LOCK_DEADLINE_SECONDS
    held = False
    while True:
        try:
            fd = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        except FileExistsError:
            try:
                age = time.time() - lock_path.stat().st_mtime
            except OSError:
                age = 0.0
            if age > _LOCK_STALE_SECONDS:
                lock_path.unlink(missing_ok=True)
                continue
            if time.monotonic() > deadline:
                break
            time.sleep(_LOCK_POLL_SECONDS)
            continue
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(f"{os.getpid()} {utc_now()}\n")
        held = True
        break
    try:
        yield
    finally:
        if held:
            lock_path.unlink(missing_ok=True)


def _join_thread_scope(record: dict[str, Any], binding: "WorkspaceBinding") -> bool:
    """Record one participant thread of a project-shared run.

    ``thread_id`` keeps identifying the founding thread for older readers;
    ``thread_ids`` lists every session that may operate on the run. Returns
    whether the record changed.
    """

    thread_ids = record.get("thread_ids")
    if not isinstance(thread_ids, list):
        thread_ids = []
    members = {item for item in thread_ids if isinstance(item, str)}
    if binding.thread_id in members:
        record["thread_ids"] = sorted(members)
        return False
    record["thread_ids"] = sorted(members | {binding.thread_id})
    return True


def _project_run_id(project_id: str) -> str:
    """One shared working directory per project, reused by every session."""

    prefix = _slug(project_id, fallback=DEFAULT_PROJECT_ID, limit=18)
    digest = hashlib.sha256(project_id.encode("utf-8")).hexdigest()[:8]
    return f"run_{prefix}_{digest}"


def _atomic_write_json(
    path: Path, payload: Mapping[str, Any], *, create_only: bool = False
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    # Checkpoint reads and running tools can refresh this metadata concurrently
    # within one process. A PID alone is not a unique temporary filename.
    fd, filename = tempfile.mkstemp(
        prefix=f".{path.name}.", suffix=".tmp", dir=path.parent
    )
    temp = Path(filename)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(
                json.dumps(dict(payload), ensure_ascii=False, indent=2, sort_keys=True)
                + "\n"
            )
        if create_only:
            try:
                os.link(temp, path)
            except FileExistsError:
                pass
            return
        for attempt in range(5):
            try:
                os.replace(temp, path)
                break
            except PermissionError:
                # Windows readers can briefly hold the destination open.
                if attempt == 4:
                    raise
                time.sleep(0.01 * (attempt + 1))
    finally:
        temp.unlink(missing_ok=True)


@dataclass(frozen=True, slots=True)
class WorkspaceBinding:
    schema_version: int
    thread_id: str
    project_id: str
    run_id: str
    base_workspace: str
    project_root: str
    project_shared: str
    workspace: str
    legacy: bool
    created_at: str
    # ``thread`` keeps the historical one-run-per-session directory;
    # ``project`` points every session of one project at a single shared
    # working directory; ``legacy`` predates the project layout.
    workspace_mode: str = "thread"

    @property
    def workspace_path(self) -> str:
        return Path(self.workspace).relative_to(self.base_workspace).as_posix()


def _binding_for(
    base: Path,
    thread_id: str,
    project_id: str,
    created_at: str,
    *,
    legacy: bool = False,
    shared: bool = False,
) -> WorkspaceBinding:
    if not all(
        isinstance(value, str) and value
        for value in (thread_id, project_id, created_at)
    ):
        raise ValueError("Incomplete workspace identity")
    if not legacy and _PROJECT_ID.fullmatch(project_id) is None:
        raise ValueError("Invalid workspace project")
    project = base if legacy else base / "projects" / project_id
    if legacy:
        run_id = "legacy"
    elif shared:
        run_id = _project_run_id(project_id)
    else:
        run_id = _run_id(thread_id)
    run = base if legacy else project / "runs" / run_id
    shared_root = base if legacy else project / "shared"
    if any(path.resolve() != path for path in (project, run, shared_root)):
        raise ValueError("Workspace binding crosses a filesystem link")
    return WorkspaceBinding(
        schema_version=BINDING_SCHEMA_VERSION,
        thread_id=thread_id,
        project_id=project_id,
        run_id=run_id,
        base_workspace=str(base),
        project_root=str(project),
        project_shared=str(shared_root),
        workspace=str(run),
        legacy=legacy,
        created_at=created_at,
        workspace_mode="legacy" if legacy else ("project" if shared else "thread"),
    )


def _read_record(path: Path) -> dict | None:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        return raw if isinstance(raw, dict) else None
    except (OSError, ValueError):
        return None


def _binding_from_record(base: Path, raw: dict, *, relative: bool) -> WorkspaceBinding:
    thread_id, project, run_id, created_at = (
        raw[field] for field in ("thread_id", "project_id", "run_id", "created_at")
    )
    if not all(
        isinstance(value, str) for value in (thread_id, project, run_id, created_at)
    ):
        raise ValueError("Invalid workspace identity")
    legacy = raw.get("legacy") is True
    mode = raw.get("workspace_mode")
    if not isinstance(mode, str) or not mode:
        mode = "legacy" if legacy else "thread"
    if legacy:
        if mode != "legacy":
            raise ValueError("Legacy workspace record carries a workspace mode")
    elif mode not in {"thread", "project"}:
        raise ValueError("Unknown workspace mode")
    binding = _binding_for(
        base,
        thread_id,
        project,
        created_at,
        legacy=legacy,
        shared=mode == "project",
    )
    if run_id != binding.run_id or (legacy and project != "legacy"):
        raise ValueError("Workspace run does not match its thread")
    if relative:
        schema_version = raw.get("schema_version")
        if schema_version not in {3, BINDING_SCHEMA_VERSION}:
            raise ValueError("Unsupported workspace binding schema")
        if schema_version == 3 and mode != "thread":
            raise ValueError("Schema 3 records are per-thread workspaces")
        if raw.get("workspace_path") != binding.workspace_path:
            raise ValueError("Invalid relative workspace path")
    elif any(
        raw.get(key) != getattr(binding, key)
        for key in (
            "base_workspace",
            "project_root",
            "project_shared",
            "workspace",
        )
    ):
        raise ValueError("Legacy paths do not belong to this workspace")
    return binding


def _read_registry(
    path: Path, base: Path, *, relative: bool
) -> WorkspaceBinding | None:
    try:
        if relative and path.resolve() != path:
            return None
        raw = _read_record(path)
        if raw is None:
            return None
        binding = _binding_from_record(base, raw, relative=relative)
        actual = (binding_path if relative else _legacy_binding_path)(
            binding.thread_id, base
        )
        return binding if path == actual else None
    except (OSError, ValueError, KeyError, RuntimeError):
        return None


def _binding_from_task(path: Path, base: Path) -> WorkspaceBinding | None:
    try:
        if path.resolve() != path:
            return None
        raw = _read_record(path)
        if raw is None:
            return None
        if raw.get("workspace_mode") == "project":
            # A shared project workspace belongs to every session of the
            # project; the task record identifies the founding thread and
            # the project-derived run id keeps the recovery deterministic.
            binding = _binding_for(
                base,
                raw["thread_id"],
                raw["project_id"],
                raw["created_at"],
                shared=True,
            )
            if (
                raw["run_id"] == binding.run_id
                and path == Path(binding.workspace) / "task.json"
            ):
                return binding
            return None
        task = _binding_for(
            base, raw["thread_id"], raw["project_id"], raw["created_at"]
        )
        if raw["run_id"] == task.run_id and path == Path(task.workspace) / "task.json":
            return task
    except (OSError, ValueError, KeyError, TypeError, RuntimeError):
        pass
    return None


def _publish_binding(binding: WorkspaceBinding) -> WorkspaceBinding:
    base = Path(binding.base_workspace)
    path = binding_path(binding.thread_id, base)
    if path.exists():
        published = _read_registry(path, base, relative=True)
        if published is None:
            raise ValueError("Invalid workspace binding record")
        return published
    _atomic_write_json(
        path,
        {
            "schema_version": BINDING_SCHEMA_VERSION,
            "thread_id": binding.thread_id,
            "project_id": binding.project_id,
            "run_id": binding.run_id,
            "workspace_path": binding.workspace_path,
            "workspace_mode": binding.workspace_mode,
            "legacy": binding.legacy,
            "created_at": binding.created_at,
        },
        create_only=True,
    )
    published = _read_registry(path, base, relative=True)
    if published is None:
        raise ValueError("Invalid workspace binding record")
    return published


def _binding_cache_key(thread_id: str, base_workspace: str | Path) -> tuple[str, str]:
    return (str(Path(base_workspace).expanduser().resolve()), thread_id)


def get_cached_binding(
    thread_id: str, base_workspace: str | Path
) -> WorkspaceBinding | None:
    """Return an in-process binding without performing filesystem I/O.

    Async graph nodes use this path because DeepAgents' backend factory is a
    synchronous callback even when invoked from ``abefore_agent``.  The custom
    checkpointer initializes the cache from a worker thread before graph nodes
    run, so the factory never needs to call ``mkdir`` or read JSON on the event
    loop.
    """

    with _LOCK:
        return _BINDING_CACHE.get(_binding_cache_key(thread_id, base_workspace))


def get_cached_binding_for_resolved_base(
    thread_id: str,
    resolved_base_workspace: str,
) -> WorkspaceBinding | None:
    """Return a cached binding when the caller already canonicalized the base.

    This variant performs no filesystem work.  It exists for synchronous
    backend callbacks that DeepAgents may invoke on an async event loop.
    """

    with _LOCK:
        return _BINDING_CACHE.get((resolved_base_workspace, thread_id))


def cached_bindings_for_resolved_base(
    resolved_base_workspace: str,
) -> tuple[WorkspaceBinding, ...]:
    """Return a stable snapshot of bindings already loaded for one base.

    Graph construction uses this to prewarm task backends before the async run
    loop starts.  The snapshot performs no path resolution or registry I/O.
    """

    with _LOCK:
        return tuple(
            binding
            for (base, _thread_id), binding in _BINDING_CACHE.items()
            if base == resolved_base_workspace
        )


def preload_bindings(base_workspace: str | Path) -> int:
    """Prewarm current bindings and recover moved isolated task workspaces."""

    base = Path(base_workspace).expanduser().resolve()
    directory = _binding_dir(base)
    recorded_paths = set(directory.glob("*.json"))
    authoritative = {}
    for path in recorded_paths:
        if (binding := _read_registry(path, base, relative=True)) is not None:
            authoritative[binding.thread_id] = binding
    for path in _config_dir().glob("*.json"):
        binding = _read_registry(path, base, relative=False)
        if (
            binding is not None
            and binding_path(binding.thread_id, base) not in recorded_paths
        ):
            authoritative[binding.thread_id] = binding

    recovered = {}
    ambiguous = set()
    for path in (base / "projects").glob("*/runs/run_*/task.json"):
        binding = _binding_from_task(path, base)
        if (
            binding is None
            or binding.thread_id in authoritative
            or binding_path(binding.thread_id, base) in recorded_paths
        ):
            continue
        if binding.thread_id in recovered:
            ambiguous.add(binding.thread_id)
        else:
            recovered[binding.thread_id] = binding

    authoritative.update(
        (thread, binding)
        for thread, binding in recovered.items()
        if thread not in ambiguous
    )
    with _LOCK:
        _BINDING_CACHE.update(
            ((str(base), thread), binding) for thread, binding in authoritative.items()
        )
    return len(authoritative)


def read_binding(thread_id: str, base_workspace: str | Path) -> WorkspaceBinding | None:
    base = Path(base_workspace).expanduser().resolve()
    if not base.is_dir():
        return None
    cached = get_cached_binding(thread_id, base)
    if cached is not None:
        return cached
    path = binding_path(thread_id, base)
    binding = _read_registry(path, base, relative=True)
    if binding is None and not os.path.lexists(path):
        binding = _read_registry(
            _legacy_binding_path(thread_id, base), base, relative=False
        )
        if binding is None:
            matches = [
                task
                for file in (base / "projects").glob(
                    f"*/runs/{_run_id(thread_id)}/task.json"
                )
                if (task := _binding_from_task(file, base)) is not None
                and task.thread_id == thread_id
            ]
            if len(matches) > 1:
                raise ValueError("Multiple task workspaces claim this thread")
            binding = matches[0] if matches else None
    if binding is not None:
        with _LOCK:
            _BINDING_CACHE[(str(base), thread_id)] = binding
    return binding


def _write_initial_file(path: Path, payload: Mapping[str, Any]) -> None:
    if not path.exists():
        _atomic_write_json(path, payload)


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _sync_legacy_shared_data(base_workspace: Path, shared: Path) -> None:
    """Import legacy ``<workspace>/data`` files into stable project data.

    Existing project files are never overwritten. Differing destinations are
    recorded as conflicts so task isolation cannot silently destroy either
    copy.
    """

    source_root = base_workspace / "data"
    destination_root = shared / "data"
    if not source_root.is_dir() or source_root.resolve() == destination_root.resolve():
        return
    destination_root.mkdir(parents=True, exist_ok=True)

    previous_files: dict[str, Mapping[str, Any]] = {}
    manifest_path = shared / "data_manifest.json"
    try:
        previous_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        raw_previous_files = (
            previous_manifest.get("files", [])
            if isinstance(previous_manifest, Mapping)
            else []
        )
        if isinstance(raw_previous_files, list):
            previous_files = {
                str(item["path"]): item
                for item in raw_previous_files
                if isinstance(item, Mapping)
                and isinstance(item.get("path"), str)
                and isinstance(item.get("sha256"), str)
            }
    except (OSError, TypeError, ValueError, json.JSONDecodeError):
        pass

    files: list[dict[str, Any]] = []
    conflicts: list[dict[str, Any]] = []
    failures: list[dict[str, str]] = []
    source_paths: set[str] = set()
    for source in sorted(source_root.rglob("*"), key=lambda path: path.as_posix()):
        if source.is_symlink() or not source.is_file():
            continue
        relative = source.relative_to(source_root)
        source_paths.add(relative.as_posix())
        destination = destination_root / relative
        try:
            source_sha256 = _sha256_file(source)
            source_size = source.stat().st_size
            status = "present"
            if destination.exists():
                if not destination.is_file() or destination.is_symlink():
                    conflicts.append(
                        {
                            "path": relative.as_posix(),
                            "reason": "destination_is_not_a_regular_file",
                        }
                    )
                    continue
                destination_sha256 = _sha256_file(destination)
                if destination_sha256 != source_sha256:
                    conflicts.append(
                        {
                            "path": relative.as_posix(),
                            "reason": "destination_content_differs",
                            "source_sha256": source_sha256,
                            "destination_sha256": destination_sha256,
                        }
                    )
                    continue
            else:
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(source, destination)
                status = "imported"
            files.append(
                {
                    "path": relative.as_posix(),
                    "virtual_path": f"/project/data/{relative.as_posix()}",
                    "role": _project_data_role(relative),
                    "bytes": source_size,
                    "sha256": source_sha256,
                    "status": status,
                }
            )
        except OSError as exc:
            failures.append({"path": relative.as_posix(), "error": str(exc)})

    # The legacy import is a managed mirror, not an append-only cache. If a
    # source file disappears, prune its prior imported copy only when that copy
    # is still byte-for-byte identical to the last manifest. Locally edited
    # project files are preserved and reported as conflicts instead.
    pruned: list[dict[str, Any]] = []
    for relative_text, previous in sorted(previous_files.items()):
        if relative_text in source_paths:
            continue
        relative = Path(relative_text)
        if relative.is_absolute() or ".." in relative.parts:
            continue
        destination = destination_root / relative
        try:
            if (
                destination.is_file()
                and not destination.is_symlink()
                and _sha256_file(destination) == str(previous["sha256"])
            ):
                destination.unlink()
                pruned.append(
                    {
                        "path": relative.as_posix(),
                        "reason": "source_removed",
                    }
                )
            elif destination.exists():
                conflicts.append(
                    {
                        "path": relative.as_posix(),
                        "reason": "source_removed_destination_modified",
                    }
                )
        except OSError as exc:
            failures.append({"path": relative.as_posix(), "error": str(exc)})

    _atomic_write_json(
        manifest_path,
        {
            "schema_version": SCHEMA_VERSION,
            "source_root": str(source_root.resolve()),
            "virtual_root": "/project/data/",
            "mode": "non_destructive_copy",
            "files": files,
            "conflicts": conflicts,
            "failures": failures,
            "pruned": pruned,
            "updated_at": utc_now(),
        },
    )
    _PROJECT_INPUT_CACHE[str(shared.resolve())] = tuple(
        {
            "path": str(item["virtual_path"]),
            "role": str(item["role"]),
            "bytes": int(item["bytes"]),
            "sha256": str(item["sha256"]),
            "source": "project_shared_data",
        }
        for item in files
        if item["role"] == "primary_data"
    )


def _ensure_project_layout(
    project_root: Path,
    project_id: str,
    base_workspace: Path,
    *,
    workspace_mode: str = "thread",
) -> Path:
    shared = project_root / "shared"
    # Keep project structure lazy and sparse.  Only the run container is part
    # of the stable skeleton; shared/data appears when authoritative project
    # data is registered or legacy data is imported.  The previous
    # assets/knowledge/decisions folders were almost always empty and made the
    # continuity model look more complicated than the actual contract.
    (project_root / "runs").mkdir(parents=True, exist_ok=True)
    _write_initial_file(
        project_root / "project.json",
        {
            "schema_version": SCHEMA_VERSION,
            "project_id": project_id,
            "created_at": utc_now(),
            "continuity_policy": {
                "shared_root": "shared",
                # Project-shared runs host every session of the project;
                # only legacy thread-mode runs stay isolated.
                "task_runs_are_isolated": workspace_mode != "project",
                "prior_runs_are_not_implicitly_loaded": True,
            },
        },
    )
    _sync_legacy_shared_data(base_workspace, shared)
    return shared


def register_project_data_file(
    base_workspace: str | Path,
    source_path: str | Path,
    relative_path: str | Path,
    *,
    dataset_id: str,
    provenance: Mapping[str, Any],
    project_id: str = DEFAULT_PROJECT_ID,
) -> dict[str, Any]:
    """Register one immutable, provenance-bound project data file.

    This is intentionally separate from the legacy ``<workspace>/data``
    mirror. Registered research inputs are project-owned and therefore are not
    pruned when a legacy source disappears. A path may be registered again
    only when its bytes are identical; changed releases need a new versioned
    relative path.
    """

    base = Path(base_workspace).expanduser().resolve()
    source = Path(source_path).expanduser().resolve()
    relative = Path(relative_path)
    if not dataset_id.strip():
        raise ValueError("dataset_id is required")
    if relative.is_absolute() or not relative.parts or ".." in relative.parts:
        raise ValueError("relative_path must remain inside project data")
    if not source.is_file() or source.is_symlink():
        raise ValueError("source_path must be a regular file")

    project_root = base / "projects" / _slug(project_id, fallback=DEFAULT_PROJECT_ID)
    with _LOCK:
        shared = _ensure_project_layout(project_root, project_id, base)
        data_root = (shared / "data").resolve()
        destination = (data_root / relative).resolve()
        try:
            destination.relative_to(data_root)
        except ValueError as exc:
            raise ValueError("relative_path escaped project data") from exc

        source_sha256 = _sha256_file(source)
        source_bytes = source.stat().st_size
        if destination.exists():
            if (
                not destination.is_file()
                or destination.is_symlink()
                or _sha256_file(destination) != source_sha256
            ):
                raise FileExistsError(
                    "registered project-data paths are immutable; use a new "
                    "versioned relative_path"
                )
        else:
            destination.parent.mkdir(parents=True, exist_ok=True)
            temporary = destination.with_name(f".{destination.name}.{os.getpid()}.tmp")
            try:
                shutil.copyfile(source, temporary)
                if _sha256_file(temporary) != source_sha256:
                    raise OSError("staged project data failed SHA-256 verification")
                os.replace(temporary, destination)
            finally:
                temporary.unlink(missing_ok=True)

        registered_at = utc_now()
        provenance_relative = relative.with_name(f"{relative.name}.provenance.json")
        provenance_payload = {
            "schema_version": "project-data-provenance-v1",
            "dataset_id": dataset_id.strip(),
            "data_path": relative.as_posix(),
            "data_sha256": source_sha256,
            "bytes": source_bytes,
            "registered_at": registered_at,
            "provenance": dict(provenance),
        }
        _atomic_write_json(data_root / provenance_relative, provenance_payload)

        catalog_path = shared / "project_data_catalog.json"
        try:
            catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
        except (OSError, TypeError, ValueError, json.JSONDecodeError):
            catalog = {}
        raw_files = catalog.get("files", []) if isinstance(catalog, Mapping) else []
        files = [dict(item) for item in raw_files if isinstance(item, Mapping)]
        record = {
            "dataset_id": dataset_id.strip(),
            "path": relative.as_posix(),
            "virtual_path": f"/project/data/{relative.as_posix()}",
            "role": "primary_data",
            "bytes": source_bytes,
            "sha256": source_sha256,
            "provenance_ref": (f"/project/data/{provenance_relative.as_posix()}"),
            "registered_at": registered_at,
        }
        existing = next(
            (item for item in files if item.get("path") == relative.as_posix()),
            None,
        )
        if existing is not None:
            if existing.get("sha256") != source_sha256:
                raise FileExistsError(
                    "catalog path already points to different immutable bytes"
                )
            record = existing
        else:
            files.append(record)
        _atomic_write_json(
            catalog_path,
            {
                "schema_version": "project-data-catalog-v1",
                "files": sorted(files, key=lambda item: str(item.get("path") or "")),
                "updated_at": registered_at,
            },
        )
        _PROJECT_INPUT_CACHE.pop(str(shared.resolve()), None)
        return dict(record)


def _project_input_records(binding: WorkspaceBinding) -> list[dict[str, Any]]:
    cache_key = str(Path(binding.project_shared).resolve())
    cached = _PROJECT_INPUT_CACHE.get(cache_key)
    if cached is not None:
        return [dict(item) for item in cached]
    manifest_path = Path(binding.project_shared) / "data_manifest.json"
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, TypeError, ValueError, json.JSONDecodeError):
        manifest = {}
    raw_files = manifest.get("files", []) if isinstance(manifest, Mapping) else []
    if not isinstance(raw_files, list):
        return []
    records = []
    for item in raw_files:
        if (
            not isinstance(item, Mapping)
            or not item.get("virtual_path")
            or not item.get("sha256")
            or not isinstance(item.get("bytes"), int)
        ):
            continue
        relative = Path(str(item.get("path") or ""))
        role = str(item.get("role") or _project_data_role(relative))
        if role != "primary_data":
            continue
        records.append(
            {
                "path": str(item["virtual_path"]),
                "role": role,
                "bytes": int(item["bytes"]),
                "sha256": str(item["sha256"]),
                "source": "project_shared_data",
            }
        )
    catalog_path = Path(binding.project_shared) / "project_data_catalog.json"
    try:
        catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    except (OSError, TypeError, ValueError, json.JSONDecodeError):
        catalog = {}
    catalog_files = catalog.get("files", []) if isinstance(catalog, Mapping) else []
    known_paths = {str(item["path"]) for item in records}
    data_root = Path(binding.project_shared) / "data"
    if isinstance(catalog_files, list):
        for item in catalog_files:
            if not isinstance(item, Mapping):
                continue
            virtual_path = item.get("virtual_path")
            sha256 = item.get("sha256")
            size = item.get("bytes")
            relative_text = item.get("path")
            if not (
                isinstance(virtual_path, str)
                and isinstance(sha256, str)
                and isinstance(size, int)
                and isinstance(relative_text, str)
                and virtual_path not in known_paths
            ):
                continue
            relative = Path(relative_text)
            candidate = (data_root / relative).resolve()
            try:
                candidate.relative_to(data_root.resolve())
            except ValueError:
                continue
            if (
                not candidate.is_file()
                or candidate.is_symlink()
                or candidate.stat().st_size != size
                or _sha256_file(candidate) != sha256
            ):
                continue
            records.append(
                {
                    "path": virtual_path,
                    "role": "primary_data",
                    "bytes": size,
                    "sha256": sha256,
                    "source": "registered_project_data",
                    "dataset_id": str(item.get("dataset_id") or ""),
                    "provenance_ref": str(item.get("provenance_ref") or ""),
                }
            )
            known_paths.add(virtual_path)
    _PROJECT_INPUT_CACHE[cache_key] = tuple(dict(item) for item in records)
    return records


def cached_project_inputs_for_config(
    config: Mapping[str, Any] | None,
    resolved_base_workspace: str,
) -> tuple[dict[str, Any], ...]:
    """Return task-bound project inputs without filesystem I/O."""

    thread_id = scope_thread_id(config)
    if not thread_id:
        return ()
    binding = get_cached_binding_for_resolved_base(
        thread_id,
        resolved_base_workspace,
    )
    if binding is None or binding.legacy:
        return ()
    return _PROJECT_INPUT_CACHE.get(binding.project_shared, ())


def _refresh_run_scope_records(binding: WorkspaceBinding) -> None:
    """Keep both new and existing runs aware of available project data."""

    run_root = Path(binding.workspace)
    # ``ensure_thread_workspace`` is the synchronous trust boundary. Rebuild
    # the cache here so an externally changed or removed registered file is
    # never retained merely because an earlier run saw valid bytes.
    _PROJECT_INPUT_CACHE.pop(str(Path(binding.project_shared).resolve()), None)
    project_inputs = _project_input_records(binding)
    input_manifest_path = run_root / "input_manifest.json"
    with _run_file_lock(input_manifest_path):
        try:
            input_manifest = json.loads(input_manifest_path.read_text(encoding="utf-8"))
        except (OSError, TypeError, ValueError, json.JSONDecodeError):
            input_manifest = {}
        if not isinstance(input_manifest, dict):
            input_manifest = {}
        input_manifest.setdefault("schema_version", SCHEMA_VERSION)
        input_manifest.setdefault("thread_id", binding.thread_id)
        input_manifest.setdefault("inputs", [])
        if binding.workspace_mode == "project":
            _join_thread_scope(input_manifest, binding)
        input_manifest["project_inputs"] = project_inputs
        _atomic_write_json(input_manifest_path, input_manifest)

    context_path = run_root / "context_snapshot.json"
    with _run_file_lock(context_path):
        try:
            context = json.loads(context_path.read_text(encoding="utf-8"))
        except (OSError, TypeError, ValueError, json.JSONDecodeError):
            context = {}
        if not isinstance(context, dict):
            context = {}
        context.setdefault("schema_version", SCHEMA_VERSION)
        context.setdefault("thread_id", binding.thread_id)
        context.setdefault("project_id", binding.project_id)
        context.setdefault("project_shared_virtual_path", "/project/")
        context.setdefault("imported_context", [])
        context.setdefault("prior_runs_implicitly_loaded", False)
        if binding.workspace_mode == "project":
            _join_thread_scope(context, binding)
        context["project_data_virtual_path"] = "/project/data/"
        context["project_input_count"] = len(project_inputs)
        _atomic_write_json(context_path, context)


def _refresh_task_record(
    task_path: Path, binding: WorkspaceBinding, first_request: str
) -> None:
    """Fold a joining session into an existing task record, locked."""

    question = first_request.strip()
    with _run_file_lock(task_path):
        try:
            task = json.loads(task_path.read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError, json.JSONDecodeError):
            return
        if not isinstance(task, dict):
            return
        changed = False
        if question and not str(task.get("research_question", "")).strip():
            task["research_question"] = question
            changed = True
        if binding.workspace_mode == "project" and _join_thread_scope(task, binding):
            changed = True
        if changed:
            _atomic_write_json(task_path, task)


def _ensure_run_layout(binding: WorkspaceBinding, first_request: str = "") -> None:
    run_root = Path(binding.workspace)
    # Capture → process → deliver.  Compatibility directories such as
    # outputs/receipts are created lazily by deterministic tools that truly
    # need them rather than being part of every empty task.
    for name in ("inputs", "work", "deliverables"):
        (run_root / name).mkdir(parents=True, exist_ok=True)
    task_path = run_root / "task.json"
    if not task_path.exists():
        payload = {
            "schema_version": SCHEMA_VERSION,
            "thread_id": binding.thread_id,
            "project_id": binding.project_id,
            "run_id": binding.run_id,
            "workspace_mode": binding.workspace_mode,
            "research_question": first_request.strip(),
            "status": "active",
            "created_at": binding.created_at,
        }
        if binding.workspace_mode == "project":
            payload["thread_ids"] = [binding.thread_id]
        _atomic_write_json(task_path, payload)
    else:
        _refresh_task_record(task_path, binding, first_request)
    _write_initial_file(
        run_root / "input_manifest.json",
        {
            "schema_version": SCHEMA_VERSION,
            "thread_id": binding.thread_id,
            "inputs": [],
        },
    )
    _write_initial_file(
        run_root / "context_snapshot.json",
        {
            "schema_version": SCHEMA_VERSION,
            "thread_id": binding.thread_id,
            "project_id": binding.project_id,
            "project_shared_virtual_path": "/project/",
            "imported_context": [],
            "prior_runs_implicitly_loaded": False,
        },
    )
    _refresh_run_scope_records(binding)


def ensure_thread_workspace(
    thread_id: str,
    base_workspace: str | Path,
    *,
    project_id: str = DEFAULT_PROJECT_ID,
    first_request: str = "",
    shared: bool = False,
) -> WorkspaceBinding:
    """Return the stable binding for a thread, creating a clean run if needed.

    ``shared`` binds the thread to the project's single shared working
    directory instead of a private run.  The WebUI bind route creates shared
    bindings for every new conversation; internal pipelines (cron jobs, task
    dispatch, orchestration runs) keep their isolated per-thread runs.  An
    existing binding always wins, so legacy per-thread sessions keep their
    files no matter which mode a later caller requests.
    """

    thread_id = str(thread_id).strip()
    if not thread_id:
        raise ValueError("thread_id is required for a task workspace")
    base = Path(base_workspace).expanduser().resolve()
    if not base.is_dir():
        raise ValueError(f"base workspace is not a directory: {base}")
    with _LOCK:
        existing = read_binding(thread_id, base)
        binding = _publish_binding(
            existing
            or _binding_for(
                base,
                thread_id,
                _slug(project_id, fallback=DEFAULT_PROJECT_ID),
                utc_now(),
                shared=shared,
            )
        )
        if not binding.legacy:
            _ensure_project_layout(
                Path(binding.project_root),
                binding.project_id,
                base,
                workspace_mode=binding.workspace_mode,
            )
            _ensure_run_layout(binding, first_request)
        _BINDING_CACHE[(str(base), thread_id)] = binding
        return binding


def create_legacy_binding(
    thread_id: str, base_workspace: str | Path
) -> WorkspaceBinding:
    """Bind a pre-migration thread to the root of its original workspace."""

    base = Path(base_workspace).expanduser().resolve()
    with _LOCK:
        existing = read_binding(thread_id, base)
        binding = _publish_binding(
            existing or _binding_for(base, thread_id, "legacy", utc_now(), legacy=True)
        )
        _BINDING_CACHE[(str(base), thread_id)] = binding
        return binding


def scope_thread_id(config: Mapping[str, Any] | None) -> str:
    configurable = config.get("configurable", {}) if isinstance(config, Mapping) else {}
    if not isinstance(configurable, Mapping):
        return ""
    for key in (
        "workspace_thread_id",
        "parent_thread_id",
        "origin_thread_id",
        "thread_id",
    ):
        value = configurable.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def project_id_from_config(config: Mapping[str, Any] | None) -> str:
    configurable = config.get("configurable", {}) if isinstance(config, Mapping) else {}
    if isinstance(configurable, Mapping):
        value = configurable.get("project_id")
        if isinstance(value, str) and value.strip():
            return value.strip()
    return DEFAULT_PROJECT_ID


def _configured_base_workspace(config: Mapping[str, Any] | None) -> str | None:
    if not isinstance(config, Mapping):
        return None
    for values in (config.get("metadata"), config.get("configurable")):
        if not isinstance(values, Mapping):
            continue
        candidate = values.get("base_workspace_dir")
        if isinstance(candidate, str) and candidate.strip():
            return candidate
    return None


def binding_from_config(
    config: Mapping[str, Any] | None,
    base_workspace: str | Path | None = None,
) -> WorkspaceBinding | None:
    """Resolve the task binding carried by a LangGraph tool/runtime config.

    Tool calls run in worker threads, so a persisted-registry fallback is safe
    here.  Backend factories must continue to use :func:`get_cached_binding`
    because those synchronous callbacks may execute on the async event loop.
    """

    thread_id = scope_thread_id(config)
    if not thread_id:
        return None
    if base_workspace is not None:
        return read_binding(thread_id, base_workspace)

    from . import paths as paths_mod

    current = Path(paths_mod.WORKSPACE_ROOT).expanduser().resolve()
    binding = read_binding(thread_id, current)
    if binding is not None:
        return binding

    # Older CLI/runtime contexts can still supply an explicit root. A task
    # recovered in the current workspace always wins over persisted v2 paths.
    configured = _configured_base_workspace(config)
    if configured and Path(configured).expanduser().resolve() != current:
        return read_binding(thread_id, configured)
    return None


def workspace_root_from_config(
    config: Mapping[str, Any] | None,
    base_workspace: str | Path | None = None,
) -> Path:
    """Return the concrete task workspace for a tool invocation.

    Deployed threaded calls must have an initialized binding; silently falling
    back to the deployment workspace would reintroduce cross-task writes.  CLI
    and direct-library calls without a thread keep the historical active
    workspace behavior.
    """

    thread_id = scope_thread_id(config)
    if not thread_id:
        from .paths import default_workspace_dir

        return default_workspace_dir().resolve()
    binding = binding_from_config(config, base_workspace)
    if binding is None:
        raise RuntimeError(
            "Task workspace binding was not initialized for contract tool "
            f"execution (thread_id={thread_id})."
        )
    return Path(binding.workspace).resolve()


def workspace_context_key(config: Mapping[str, Any] | None) -> str:
    """Stable key for per-task in-process contract state."""

    return scope_thread_id(config) or "__default__"


def resolve_scoped_path(
    value: str,
    config: Mapping[str, Any] | None,
    *,
    allow_project: bool = False,
) -> Path:
    """Resolve an agent-visible path without permitting task-root escape."""

    raw = value.strip()
    if not raw:
        raise ValueError("path must not be empty")
    binding = binding_from_config(config)
    if raw == "/project" or raw.startswith("/project/"):
        if not allow_project or binding is None or binding.legacy:
            raise ValueError("/project is not allowed for this tool call")
        root = Path(binding.project_shared).resolve()
        relative = raw.removeprefix("/project").lstrip("/")
    else:
        root = workspace_root_from_config(config)
        relative = raw.lstrip("/")
    candidate = (root / relative).resolve()
    try:
        candidate.relative_to(root)
    except ValueError as exc:
        raise ValueError("path escaped the task workspace") from exc
    return candidate


def first_human_request(state: Mapping[str, Any] | None) -> str:
    messages = state.get("messages", []) if isinstance(state, Mapping) else []
    if not isinstance(messages, Sequence) or isinstance(messages, (str, bytes)):
        return ""
    for message in messages:
        role = (
            message.get("type") or message.get("role")
            if isinstance(message, Mapping)
            else getattr(message, "type", None) or getattr(message, "role", None)
        )
        if role not in {"human", "user"}:
            continue
        content = (
            message.get("content", "")
            if isinstance(message, Mapping)
            else getattr(message, "content", "")
        )
        if isinstance(content, str):
            return content.strip()
        if isinstance(content, list):
            text = " ".join(
                str(part.get("text", ""))
                for part in content
                if isinstance(part, Mapping) and part.get("text")
            ).strip()
            if text:
                return text
    return ""


def ensure_workspace_for_config(
    config: Mapping[str, Any] | None,
    base_workspace: str | Path,
    *,
    state: Mapping[str, Any] | None = None,
) -> WorkspaceBinding | None:
    thread_id = scope_thread_id(config)
    if not thread_id:
        return None
    return ensure_thread_workspace(
        thread_id,
        base_workspace,
        project_id=project_id_from_config(config),
        first_request=first_human_request(state),
    )
