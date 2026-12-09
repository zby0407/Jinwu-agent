"""Process lifecycle for the standalone Codex runtime HTTP server."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import httpx
import psutil


class CodexRuntimeHostError(RuntimeError):
    pass


def _config_dir() -> Path:
    xdg = os.environ.get("XDG_CONFIG_HOME")
    if xdg:
        return Path(xdg).expanduser() / "jw"
    return Path.home() / ".config" / "jw"


def runtime_host_paths() -> dict[str, Path]:
    base = _config_dir()
    return {
        "pid": base / "codex_runtime_server.pid",
        "log": base / "codex_runtime_server.log",
        # The WebUI workspace binding still reads this legacy sidecar name.
        # Keep the wire location stable while the execution host changes.
        "workspace": base / "langgraph_dev.workspace.json",
    }


def _base_url(port: int) -> str:
    return f"http://127.0.0.1:{port}"


def codex_runtime_info(port: int) -> dict | None:
    try:
        response = httpx.get(f"{_base_url(port)}/info", timeout=1.0, trust_env=False)
        info = response.json()
        if response.status_code == 200 and isinstance(info, dict):
            if info.get("runtime") == "codex":
                return info
    except (httpx.TransportError, OSError, ValueError, AttributeError):
        pass
    return None


def is_codex_runtime_running(port: int) -> bool:
    return codex_runtime_info(port) is not None


def _port_occupied(port: int) -> bool:
    import socket

    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sock.settimeout(0.5)
        return sock.connect_ex(("127.0.0.1", port)) == 0
    finally:
        sock.close()


def _write_workspace_sidecar(workspace_dir: Path, pid: int) -> None:
    path = runtime_host_paths()["workspace"]
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(
        json.dumps({"workspace": str(workspace_dir), "pid": pid}), encoding="utf-8"
    )
    tmp.replace(path)


def start_codex_runtime_server(
    workspace_dir: Path, port: int
) -> subprocess.Popen[bytes]:
    """Start the standalone Codex runtime HTTP server and wait for /ok."""
    if _port_occupied(port):
        raise CodexRuntimeHostError(
            f"Port {port} is already occupied. Stop the existing backend or choose another port."
        )
    paths = runtime_host_paths()
    paths["pid"].parent.mkdir(parents=True, exist_ok=True)
    log_handle = paths["log"].open("ab")
    env = os.environ.copy()
    env["JW_AGENT_RUNTIME"] = "codex"
    env["JW_WORKSPACE_DIR"] = str(workspace_dir)
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUTF8"] = "1"
    try:
        proc = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "jw.codex_runtime.server",
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
            ],
            cwd=str(workspace_dir),
            stdout=log_handle,
            stderr=subprocess.STDOUT,
            env=env,
            start_new_session=True,
        )
    finally:
        log_handle.close()

    try:
        paths["pid"].write_text(str(proc.pid), encoding="utf-8")
        _write_workspace_sidecar(workspace_dir, proc.pid)
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                tail = ""
                try:
                    tail = paths["log"].read_text(encoding="utf-8", errors="replace")[
                        -2000:
                    ]
                except OSError:
                    pass
                raise CodexRuntimeHostError(
                    f"Codex runtime server exited during startup with code {proc.returncode}.\nLog tail:\n{tail}"
                )
            if is_codex_runtime_running(port):
                return proc
            time.sleep(0.25)
        raise CodexRuntimeHostError(
            f"Codex runtime server did not become healthy within 30 seconds. Check {paths['log']}"
        )
    except BaseException:
        stop_codex_runtime_server(proc)
        raise


def stop_codex_runtime_server(proc: subprocess.Popen[bytes] | None) -> None:
    """Stop a server process owned by this launcher, including child processes."""
    if proc is not None and proc.poll() is None:
        try:
            parent = psutil.Process(proc.pid)
            children = parent.children(recursive=True)
            for child in children:
                try:
                    child.terminate()
                except (psutil.NoSuchProcess, psutil.AccessDenied):
                    pass
            parent.terminate()
            proc.wait(timeout=5)
        except (psutil.NoSuchProcess, subprocess.TimeoutExpired):
            try:
                parent = psutil.Process(proc.pid)
                for child in parent.children(recursive=True):
                    try:
                        child.kill()
                    except (psutil.NoSuchProcess, psutil.AccessDenied):
                        pass
                parent.kill()
            except psutil.NoSuchProcess:
                pass
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                pass
    paths = runtime_host_paths()
    try:
        recorded = int(paths["pid"].read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        recorded = -1
    if proc is None or recorded == proc.pid or not psutil.pid_exists(recorded):
        try:
            paths["pid"].unlink()
        except OSError:
            pass
        try:
            paths["workspace"].unlink()
        except OSError:
            pass
