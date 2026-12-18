"""OS-enforced write boundary for disposable scientific calculations."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager


@contextmanager
def calculation_directory(prefix: str):
    directory = Path(tempfile.mkdtemp(prefix=prefix)).resolve()
    try:
        yield directory
    finally:
        for attempt in range(7):
            try:
                shutil.rmtree(directory)
                break
            except PermissionError as exc:
                if getattr(exc, "winerror", None) not in {5, 32} or attempt == 6:
                    raise
                time.sleep(0.05 * 2**attempt)


def wsl_path(path: str) -> str:
    """Allow for a cold WSL start before the script's own timeout begins."""
    return subprocess.check_output(
        ["wsl.exe", "--exec", "wslpath", "-a", path], text=True, timeout=20
    ).strip()


def isolated_command(command: list[str], sandbox: Path) -> list[str]:
    root = str(sandbox.resolve(strict=True))
    if sys.platform == "darwin" and Path("/usr/bin/sandbox-exec").is_file():
        profile = (
            "(version 1)(allow default)(deny network*)(deny file-write*)"
            f"(allow file-write* (subpath {json.dumps(root, ensure_ascii=False)}))"
        )
        return ["/usr/bin/sandbox-exec", "-p", profile, "--", *command]
    if sys.platform == "linux":
        launcher = shutil.which("bwrap")
        if not launcher:
            raise RuntimeError("Recomputation requires bubblewrap (bwrap)")
        prefix = [launcher]
    elif sys.platform == "win32" and shutil.which("wsl.exe"):
        if Path(command[0]).name.lower() not in {
            "python",
            "python.exe",
            "python3",
            "python3.exe",
        }:
            raise RuntimeError("WSL recomputation requires a Python command")
        root = wsl_path(root)
        if not root.startswith("/mnt/") or not root.endswith(sandbox.name):
            raise RuntimeError("Cannot map temporary recomputation directory to WSL")
        prefix = ["wsl.exe", "--cd", "/", "--exec", "/usr/bin/bwrap"]
        command = ["/usr/bin/python3", *command[1:]]
    else:
        raise RuntimeError("No supported write sandbox; refusing to run unisolated")
    return [
        *prefix,
        "--die-with-parent",
        "--new-session",
        "--unshare-all",
        "--ro-bind",
        "/",
        "/",
        "--dev",
        "/dev",
        "--proc",
        "/proc",
        "--bind",
        root,
        root,
        "--chdir",
        root,
        "--",
        *command,
    ]


def calculation_env(sandbox: Path) -> dict[str, str]:
    env = {
        key: os.environ[key]
        for key in ("PATH", "SystemRoot", "LANG", "LC_ALL")
        if key in os.environ
    }
    env.update(HOME=str(sandbox), TMPDIR=str(sandbox), PYTHONDONTWRITEBYTECODE="1")
    return env
