"""Per-user process supervision for the multi-user gateway.

Every authenticated user gets an isolated process pair:

* the JW agent runtime (``python -m jw.codex_runtime.server``), and
* the Next.js webui standalone server (``node server.js``),

both running with private ``HOME``/``XDG_CONFIG_HOME``/``JW_DATA_DIR``/
``JW_WORKSPACE_DIR`` so all user state — sessions, memory, skills, knowledge
base, workspaces, model config — is isolated at the filesystem level.

Ports are allocated once per user and persisted in the registry, so restarts
reuse stable loopback endpoints and the codex app-server's own reuse logic
keeps working. On gateway startup any previously recorded child processes are
terminated: runtime state lives in files, so a clean cold start is preferred
over adopting half-known processes.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import signal
import socket
import subprocess
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import httpx

from jw.multiuser.config import GatewayConfig

logger = logging.getLogger(__name__)

_UID_SAFE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def uid_from_sub(sub: str) -> str:
    """Filesystem-safe user id derived from the OIDC subject."""
    if _UID_SAFE.match(sub):
        return sub
    import hashlib

    digest = hashlib.sha256(sub.encode("utf-8")).hexdigest()[:24]
    return f"u-{digest}"


def _port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 0)
        try:
            probe.bind(("127.0.0.1", port))
        except OSError:
            return False
    return True


@dataclass
class UserRecord:
    uid: str
    sub: str
    email: str = ""
    name: str = ""
    ports: dict[str, int] = field(default_factory=dict)
    created_at: float = 0.0

    def to_json(self) -> dict[str, Any]:
        return {
            "uid": self.uid,
            "sub": self.sub,
            "email": self.email,
            "name": self.name,
            "ports": self.ports,
            "created_at": self.created_at,
        }

    @classmethod
    def from_json(cls, data: dict[str, Any]) -> UserRecord:
        return cls(
            uid=str(data.get("uid") or ""),
            sub=str(data.get("sub") or ""),
            email=str(data.get("email") or ""),
            name=str(data.get("name") or ""),
            ports={str(k): int(v) for k, v in (data.get("ports") or {}).items()},
            created_at=float(data.get("created_at") or 0.0),
        )


@dataclass
class UserRuntime:
    """Live process state for one user (not persisted)."""

    record: UserRecord
    runtime_proc: subprocess.Popen[bytes] | None = None
    webui_proc: subprocess.Popen[bytes] | None = None
    last_activity: float = field(default_factory=time.time)
    active_requests: int = 0
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)

    def touch(self) -> None:
        self.last_activity = time.time()


class UserSupervisor:
    def __init__(self, config: GatewayConfig):
        self.config = config
        self._users: dict[str, UserRecord] = {}
        self._live: dict[str, UserRuntime] = {}
        self._registry_lock = asyncio.Lock()
        self._reaper_task: asyncio.Task[None] | None = None
        self._http: httpx.AsyncClient | None = None

    # ------------------------------------------------------------------
    # Registry persistence
    # ------------------------------------------------------------------
    def load_registry(self) -> None:
        path = self.config.registry_path
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (FileNotFoundError, ValueError):
            return
        for entry in data.get("users", []):
            try:
                record = UserRecord.from_json(entry)
            except (ValueError, TypeError):
                continue
            if record.uid:
                self._users[record.uid] = record

    def save_registry(self) -> None:
        path = self.config.registry_path
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"users": [record.to_json() for record in self._users.values()]}
        temporary = path.with_suffix(".tmp")
        temporary.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        temporary.replace(path)

    # ------------------------------------------------------------------
    # User lifecycle
    # ------------------------------------------------------------------
    def user_root(self, uid: str) -> Path:
        return self.config.users_root / uid

    def get_or_create_user(self, *, sub: str, email: str, name: str) -> UserRecord:
        uid = uid_from_sub(sub)
        record = self._users.get(uid)
        if record is None:
            record = UserRecord(uid=uid, sub=sub, created_at=time.time())
            self._users[uid] = record
        record.email = email or record.email
        record.name = name or record.name
        if not record.ports:
            record.ports = self._allocate_ports()
        self.save_registry()
        return record

    def get_user(self, uid: str) -> UserRecord | None:
        return self._users.get(uid)

    def _allocate_ports(self) -> dict[str, int]:
        reserved = {
            port for record in self._users.values() for port in record.ports.values()
        }
        needed = ["runtime", "webui", "appserver"]
        found: dict[str, int] = {}
        port = self.config.port_start
        while port <= self.config.port_end and len(found) < len(needed):
            if port not in reserved and port not in found.values() and _port_free(port):
                found[needed[len(found)]] = port
            port += 1
        if len(found) < len(needed):
            raise RuntimeError(
                f"no free loopback ports in range "
                f"{self.config.port_start}-{self.config.port_end} for a new user"
            )
        return found

    # ------------------------------------------------------------------
    # Process spawning
    # ------------------------------------------------------------------
    def _user_env(self, record: UserRecord) -> dict[str, str]:
        root = self.user_root(record.uid)
        home = root / "home"
        env = dict(os.environ)
        env.update(
            {
                "HOME": str(home),
                "XDG_CONFIG_HOME": str(root / "config"),
                "JW_DATA_DIR": str(root / "data"),
                "JW_WORKSPACE_DIR": str(root / "workspace"),
                "JW_CODEX_APPSERVER_PORT": str(record.ports["appserver"]),
                # The per-user runtime is an implementation detail of the
                # gateway; its ports must never be hijacked by other JW
                # installations on the same machine.
                "JW_LANGGRAPH_DEV_PORT": str(record.ports["runtime"]),
            }
        )
        if self.config.shared_codex_binary:
            env["JW_CODEX_BINARY"] = self.config.shared_codex_binary
        return env

    def _ensure_user_dirs(self, record: UserRecord) -> None:
        root = self.user_root(record.uid)
        for sub in ("home", "config", "data", "workspace", "logs"):
            (root / sub).mkdir(parents=True, exist_ok=True)

    def _spawn_runtime(self, record: UserRecord) -> subprocess.Popen[bytes]:
        root = self.user_root(record.uid)
        log = (root / "logs" / "runtime.log").open("ab")
        command = [
            self.config.python_executable,
            "-m",
            "jw.codex_runtime.server",
            "--host",
            "127.0.0.1",
            "--port",
            str(record.ports["runtime"]),
        ]
        return subprocess.Popen(
            command,
            stdout=log,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            cwd=str(root),
            env=self._user_env(record),
            start_new_session=True,
        )

    def _spawn_webui(self, record: UserRecord) -> subprocess.Popen[bytes]:
        root = self.user_root(record.uid)
        log = (root / "logs" / "webui.log").open("ab")
        env = self._user_env(record)
        env["PORT"] = str(record.ports["webui"])
        env["HOSTNAME"] = "127.0.0.1"
        return subprocess.Popen(
            [self.config.node_executable, "server.js"],
            stdout=log,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            cwd=self.config.webui_dist,
            env=env,
            start_new_session=True,
        )

    @staticmethod
    def _alive(proc: subprocess.Popen[bytes] | None) -> bool:
        return proc is not None and proc.poll() is None

    async def ensure_running(self, sub: str, email: str, name: str) -> UserRuntime:
        """Guarantee the user's process pair is started; return live state."""
        async with self._registry_lock:
            record = self.get_or_create_user(sub=sub, email=email, name=name)
            live = self._live.get(record.uid)
            if live is None:
                live = UserRuntime(record=record)
                self._live[record.uid] = live
        async with live.lock:
            self._ensure_user_dirs(record)
            if not self._alive(live.runtime_proc):
                logger.info("spawning agent runtime for user %s", record.uid)
                live.runtime_proc = await asyncio.to_thread(self._spawn_runtime, record)
            if self.config.webui_dist and not self._alive(live.webui_proc):
                logger.info("spawning webui for user %s", record.uid)
                live.webui_proc = await asyncio.to_thread(self._spawn_webui, record)
            self._write_children(record, live)
        return live

    def _children_path(self, record: UserRecord) -> Path:
        return self.user_root(record.uid) / "children.json"

    def _write_children(self, record: UserRecord, live: UserRuntime) -> None:
        """Persist child pids so a future gateway process can reconcile them.

        The Next.js standalone server rewrites its own process title, which
        makes command-line based orphan detection unreliable; pid files are
        the only stable identity across gateway restarts.
        """
        payload = {
            "uid": record.uid,
            "runtime_pid": live.runtime_proc.pid if live.runtime_proc else None,
            "webui_pid": live.webui_proc.pid if live.webui_proc else None,
            "ports": record.ports,
            "written_at": time.time(),
        }
        try:
            self._children_path(record).write_text(
                json.dumps(payload, indent=2), encoding="utf-8"
            )
        except OSError:
            logger.warning("unable to write children file for user %s", record.uid)

    async def wait_for_port(self, port: int, path: str, timeout: float) -> bool:
        """Poll a loopback HTTP endpoint until it answers or time runs out."""
        if self._http is None:
            self._http = httpx.AsyncClient(timeout=1.5)
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            try:
                response = await self._http.get(f"http://127.0.0.1:{port}{path}")
                if response.status_code < 500:
                    return True
            except httpx.HTTPError:
                pass
            await asyncio.sleep(0.4)
        return False

    # ------------------------------------------------------------------
    # Shutdown / reaping
    # ------------------------------------------------------------------
    @staticmethod
    def _terminate(proc: subprocess.Popen[bytes] | None, label: str) -> None:
        if proc is None or proc.poll() is not None:
            return
        try:
            proc.terminate()
        except ProcessLookupError:
            return
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            logger.warning("force-killing %s pid %s", label, proc.pid)
            try:
                proc.kill()
            except ProcessLookupError:
                return
            try:
                proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                logger.error("unable to kill %s pid %s", label, proc.pid)

    async def stop_user(self, uid: str) -> None:
        live = self._live.get(uid)
        if live is None:
            return
        async with live.lock:
            await asyncio.to_thread(
                self._terminate, live.runtime_proc, f"runtime[{uid}]"
            )
            await asyncio.to_thread(self._terminate, live.webui_proc, f"webui[{uid}]")
            live.runtime_proc = None
            live.webui_proc = None

    async def stop_all(self) -> None:
        for uid in list(self._live):
            await self.stop_user(uid)

    async def reap_idle(self) -> None:
        now = time.time()
        for uid, live in list(self._live.items()):
            if live.active_requests > 0:
                continue
            if now - live.last_activity < self.config.idle_timeout:
                continue
            if live.runtime_proc is None and live.webui_proc is None:
                continue
            logger.info(
                "reaping idle processes for user %s (idle %.0fs)",
                uid,
                now - live.last_activity,
            )
            await self.stop_user(uid)

    async def reaper_loop(self) -> None:
        while True:
            await asyncio.sleep(60)
            try:
                await self.reap_idle()
            except Exception:
                logger.exception("idle reaper iteration failed")

    def start_reaper(self) -> None:
        if self._reaper_task is None:
            self._reaper_task = asyncio.create_task(self.reaper_loop())

    async def shutdown(self) -> None:
        if self._reaper_task is not None:
            self._reaper_task.cancel()
            self._reaper_task = None
        await self.stop_all()
        if self._http is not None:
            await self._http.aclose()
            self._http = None

    # ------------------------------------------------------------------
    # Startup reconciliation
    # ------------------------------------------------------------------
    def reconcile_orphans(self) -> None:
        """Terminate processes from a previous gateway run.

        Each spawned child is recorded in the user's ``children.json`` at
        spawn time. On startup those pids are killed (after a loose identity
        check) so every user cold-starts cleanly. Runtime state lives in
        files, so killing is safe.
        """
        try:
            import psutil
        except ImportError:
            return
        import psutil  # noqa: F401 — guard: reconciliation is best-effort without it

        for record in self._users.values():
            path = self._children_path(record)
            try:
                data = json.loads(path.read_text(encoding="utf-8"))
            except (FileNotFoundError, ValueError):
                continue
            written_at = float(data.get("written_at") or 0.0)
            for key in ("runtime_pid", "webui_pid"):
                pid = data.get(key)
                if not isinstance(pid, int) or pid <= 1:
                    continue
                self._kill_child_if_ours(pid, record.uid, written_at)
            try:
                path.unlink()
            except OSError:
                pass

    @staticmethod
    def _kill_child_if_ours(pid: int, uid: str, written_at: float) -> None:
        # Pid reuse is theoretically possible between gateway restarts; only
        # kill processes whose executable identity is plausibly ours. The
        # Next.js server rewrites its argv, so cmdline matching is unreliable
        # — combine the process name with a start-time ordering check: the
        # child must already have existed when its pid file was written.
        try:
            import psutil

            proc = psutil.Process(pid)
            name = (proc.name() or "").lower()
            create_time = proc.create_time()
        except Exception:
            return
        if not (name.startswith("python") or "node" in name or "next-server" in name):
            logger.info(
                "recorded child pid=%s of user %s now looks like %r; leaving it alone",
                pid,
                uid,
                name,
            )
            return
        if written_at and create_time > written_at + 5:
            logger.info(
                "recorded child pid=%s of user %s started after the pid file was "
                "written (pid reuse?); leaving it alone",
                pid,
                uid,
            )
            return
        logger.warning("killing orphaned %s process pid=%s (user %s)", name, pid, uid)
        try:
            os.kill(pid, signal.SIGTERM)
        except (ProcessLookupError, PermissionError):
            return

    # ------------------------------------------------------------------
    # Introspection (used by the gateway status endpoint)
    # ------------------------------------------------------------------
    def status(self) -> dict[str, Any]:
        return {
            "users": [
                {
                    "uid": record.uid,
                    "email": record.email,
                    "name": record.name,
                    "ports": record.ports,
                    "running": bool(
                        (live := self._live.get(record.uid))
                        and (
                            self._alive(live.runtime_proc)
                            or self._alive(live.webui_proc)
                        )
                    ),
                }
                for record in self._users.values()
            ]
        }
