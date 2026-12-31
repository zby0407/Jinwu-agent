"""Lifecycle management for the local Codex app-server process."""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

import httpx
from filelock import AsyncFileLock

from jw.codex_runtime.agent_settings import read_settings
from jw.codex_runtime.jw_integrations import (
    jw_custom_agent_config_overrides,
    jw_developer_instruction_overrides,
    jw_mcp_config_overrides,
    sync_jw_agent_instructions,
    sync_jw_agents,
    sync_jw_hook_trust,
    sync_jw_hooks,
    sync_jw_skills,
    sync_user_mcp_servers,
)
from jw.codex_runtime.tool_menu import menu_mode


class CodexAppServerError(RuntimeError):
    pass


MIN_CODEX_VERSION = (0, 172, 0)
DEFAULT_CODEX_BINARY = "codex"


def default_runtime_state_dir() -> Path:
    """Per-installation Codex runtime state directory.

    Respects ``XDG_CONFIG_HOME`` so multi-user deployments can point each
    user's runtime at an isolated config root; otherwise falls back to the
    historical ``~/.config/jw/codex-runtime`` location.
    """
    xdg = os.environ.get("XDG_CONFIG_HOME")
    base = Path(xdg).expanduser() / "jw" if xdg else Path.home() / ".config" / "jw"
    return base / "codex_runtime"


def managed_codex_binary() -> Path:
    return default_runtime_state_dir() / "bin" / "codex"


def codex_binary_path() -> str:
    configured = os.environ.get("JW_CODEX_BINARY", "").strip()
    if configured:
        expanded = str(Path(configured).expanduser())
        return expanded if os.sep in expanded else (shutil.which(expanded) or expanded)
    managed = managed_codex_binary()
    if managed.is_file() and os.access(managed, os.X_OK):
        return str(managed)
    return shutil.which(DEFAULT_CODEX_BINARY) or DEFAULT_CODEX_BINARY


def codex_binary_source() -> str:
    if os.environ.get("JW_CODEX_BINARY", "").strip():
        return "env"
    managed = managed_codex_binary()
    if managed.is_file() and os.access(managed, os.X_OK):
        return "managed"
    return "path"


def _copy_executable_once(source: Path, destination: Path) -> None:
    if destination.exists():
        return
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_name(f".{destination.name}.bootstrap")
    try:
        copied = False
        if sys.platform == "darwin":
            result = subprocess.run(
                ["cp", "-c", str(source), str(temporary)],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            copied = result.returncode == 0
        if not copied:
            shutil.copy2(source, temporary)
        temporary.chmod(0o755)
        temporary.replace(destination)
    finally:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass


def bootstrap_managed_codex_binary() -> str:
    binary = codex_binary_path()
    if codex_binary_source() != "path":
        return binary
    managed = managed_codex_binary()
    if managed.exists():
        return str(managed)
    source = Path(binary).expanduser().resolve()
    if not source.is_file():
        return binary
    try:
        _copy_executable_once(source, managed)
        for sibling_name in ("codex-code-mode-host", "codex-exec-server"):
            sibling = source.parent / sibling_name
            if sibling.is_file():
                _copy_executable_once(sibling, managed.parent / sibling_name)
    except OSError as exc:
        raise CodexAppServerError(
            f"Unable to bootstrap isolated Codex binary from {source}: {exc}"
        ) from exc
    return str(managed)


def isolated_codex_home(state_dir: Path) -> Path:
    configured = os.environ.get("JW_CODEX_HOME", "").strip()
    if configured:
        return Path(configured).expanduser().resolve()
    return (state_dir / "codex-home").resolve()


def ensure_isolated_codex_home(codex_home: Path) -> None:
    """Create JW's Codex home and seed only configuration JW can derive itself."""
    codex_home.mkdir(parents=True, exist_ok=True)
    try:
        codex_home.chmod(0o700)
    except OSError:
        pass
    sync_codex_api_key_auth(codex_home)
    config_path = codex_home / "config.toml"
    if config_path.exists():
        return

    from jw.config import get_effective_config

    config = get_effective_config()
    lines = [
        "# Managed by JW. This file is created once; later edits are preserved.",
        f"model_reasoning_effort = {json.dumps(getattr(config, 'reasoning_effort', None) or 'high')}",
        "",
    ]
    if config.custom_openai_base_url and config.custom_openai_api_key:
        lines.extend(
            [
                "[model_providers.custom]",
                'name = "custom"',
                f"base_url = {json.dumps(config.custom_openai_base_url)}",
                'wire_api = "responses"',
                'env_key = "JW_CUSTOM_OPENAI_API_KEY"',
                "",
            ]
        )
    config_path.write_text("\n".join(lines), encoding="utf-8")
    config_path.chmod(0o600)


def sync_codex_api_key_auth(codex_home: Path) -> None:
    """Mirror the configured OpenAI API key into Codex auth.json.

    The vendored Codex CLI authenticates the default openai provider from
    auth.json inside its home; it does not fall back to the OPENAI_API_KEY
    environment variable we inject. Without this file every turn fails with
    401 Missing bearer or basic authentication in header. OAuth mode manages
    its own token material in auth.json, so it is left untouched.
    """
    from jw.config import get_effective_config

    config = get_effective_config()
    if getattr(config, "openai_auth_mode", "api_key") != "api_key":
        return
    api_key = str(getattr(config, "openai_api_key", "") or "").strip()
    if not api_key:
        return
    auth_path = codex_home / "auth.json"
    payload = json.dumps({"OPENAI_API_KEY": api_key})
    try:
        if auth_path.read_text(encoding="utf-8").strip() == payload:
            return
    except (FileNotFoundError, OSError, UnicodeDecodeError):
        pass
    temporary = auth_path.with_name(".auth.json.tmp")
    temporary.write_text(payload, encoding="utf-8")
    temporary.chmod(0o600)
    temporary.replace(auth_path)


def migrate_legacy_sessions(
    codex_home: Path, legacy_home: Path, codex_thread_ids: list[str]
) -> dict[str, object]:
    """Copy JW-owned rollout files into an isolated home once, without modifying the legacy home."""
    codex_home = codex_home.resolve()
    legacy_home = legacy_home.expanduser().resolve()
    marker_path = codex_home / "jw-legacy-session-migration.json"
    if codex_home == legacy_home:
        return {"ran": False, "reason": "same-home", "copied": []}
    if marker_path.exists():
        return {"ran": False, "reason": "already-run", "copied": []}

    ids = [thread_id for thread_id in codex_thread_ids if thread_id]
    copied: list[str] = []
    sessions_root = legacy_home / "sessions"
    if ids and sessions_root.is_dir():
        for source in sessions_root.glob("**/*.jsonl"):
            if not any(thread_id in source.name for thread_id in ids):
                continue
            destination = codex_home / source.relative_to(legacy_home)
            destination.parent.mkdir(parents=True, exist_ok=True)
            if destination.exists():
                continue
            shutil.copy2(source, destination)
            copied.append(str(destination))

    codex_home.mkdir(parents=True, exist_ok=True)
    marker_path.write_text(
        json.dumps(
            {
                "legacyHome": str(legacy_home),
                "copied": copied,
                "completedAt": time.time(),
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    return {"ran": True, "copied": copied}


def _version_tuple(text: str) -> tuple[int, int, int] | None:
    match = re.search(r"(\d+)\.(\d+)\.(\d+)", text)
    if not match:
        return None
    return tuple(int(part) for part in match.groups())  # type: ignore[return-value]


def check_codex_cli_version(binary: str | None = None) -> str:
    """Return the Codex CLI version or raise when it cannot support the API we use."""
    executable = binary or codex_binary_path()
    try:
        result = subprocess.run(
            [executable, "--version"],
            check=False,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            timeout=5,
        )
    except FileNotFoundError as exc:
        raise CodexAppServerError(
            f"Codex CLI is not installed or not executable: {executable}"
        ) from exc
    output = (result.stdout or "").strip()
    version = _version_tuple(output)
    minimum = ".".join(str(part) for part in MIN_CODEX_VERSION)
    if result.returncode != 0 or version is None:
        raise CodexAppServerError(
            f"Unable to determine Codex CLI version; need at least {minimum}. Output: {output[:200]}"
        )
    if version < MIN_CODEX_VERSION:
        raise CodexAppServerError(
            f"Codex CLI {version[0]}.{version[1]}.{version[2]} is too old; need at least {minimum}."
        )
    return output


def codex_binary_signature(binary: str) -> dict[str, int]:
    try:
        stat = Path(binary).expanduser().stat()
    except OSError:
        return {}
    return {"mtimeNs": stat.st_mtime_ns, "size": stat.st_size}


def codex_config_overrides(config=None) -> list[str]:
    from jw.config import get_effective_config
    from jw.model_accounts import CUSTOM, accounts

    config = config or get_effective_config()
    overrides = []
    for account in accounts(config).values():
        provider = "custom" if account.id == CUSTOM else account.id
        for key, value in (
            ("name", provider),
            ("base_url", account.base_url),
            ("env_key", account.env_key),
            ("wire_api", "responses"),
        ):
            overrides.extend(
                ["-c", f"model_providers.{provider}.{key}={json.dumps(value)}"]
            )
    return overrides


def codex_process_environment(codex_home: Path, config=None) -> dict[str, str]:
    env = os.environ.copy()
    env["CODEX_HOME"] = str(codex_home)
    from jw.config import get_effective_config
    from jw.model_accounts import CUSTOM, accounts

    config = config or get_effective_config()
    if getattr(config, "custom_openai_accounts", None):
        for account in accounts(config).values():
            if account.id != CUSTOM:
                env[account.env_key] = account.api_key
    if config.custom_openai_api_key:
        env["JW_CUSTOM_OPENAI_API_KEY"] = config.custom_openai_api_key
    if config.openai_api_key:
        env["OPENAI_API_KEY"] = config.openai_api_key
    return env


def runtime_signature(root: Path | None = None) -> str:
    root = root or Path(__file__).resolve().parents[1]
    digest = hashlib.sha256()
    digest.update(os.getenv("JW_MCP_COMPAT_TOOLS", "").encode())
    digest.update(os.getenv("JW_MCP_STATIC_TOOLS", "").encode())
    for pattern in (
        "prompts.py",
        "codex_runtime/*.py",
        "flare_forecast/observations.py",
        "scientific_data/policy.py",
        "scientific_data/acquisition.py",
        "tools/scientific_data.py",
        "tools/knowledge_base.py",
        "tools/solar_acquisition.py",
        "memory/observations/*.py",
        "memory/codex_agent.py",
        "memory/runtime.py",
        "memory/context.py",
        "tasks/*.py",
        "bot/*.py",
        "subagents/*/*.yaml",
        "subagents/*/skills/*/SKILL.md",
        "subagents/core/skills/experiment-tracking/scripts/*.py",
    ):
        for path in sorted(root.glob(pattern)):
            digest.update(str(path.relative_to(root)).encode())
            digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


RUNTIME_SIGNATURE = runtime_signature()


class CodexAppServerProcess:
    """Start or reuse a localhost capability-token authenticated app-server."""

    def __init__(self, port: int | None = None, state_dir: Path | None = None):
        self.port = port or int(os.environ.get("JW_CODEX_APPSERVER_PORT", "4721"))
        self.state_dir = state_dir or default_runtime_state_dir()
        self.subagent_revision = ""
        self.binary = bootstrap_managed_codex_binary()
        self.codex_home = isolated_codex_home(self.state_dir)
        self.token_path = self.state_dir / "capability-token"
        self.log_path = self.state_dir / "app-server.log"
        self.process_metadata_path = self.state_dir / "app-server-process.json"
        self.version_output = ""
        self.account_revision = ""
        self._process: subprocess.Popen[bytes] | None = None
        self._start_lock = asyncio.Lock()

    @property
    def ws_url(self) -> str:
        return f"ws://127.0.0.1:{self.port}"

    @property
    def health_url(self) -> str:
        return f"http://127.0.0.1:{self.port}/healthz"

    def token(self) -> str:
        self.state_dir.mkdir(parents=True, exist_ok=True)
        try:
            token = self.token_path.read_text(encoding="utf-8").strip()
            if token:
                return token
        except FileNotFoundError:
            pass
        token = secrets.token_urlsafe(32)
        self.token_path.write_text(token, encoding="utf-8")
        self.token_path.chmod(0o600)
        return token

    async def healthy(self) -> bool:
        try:
            async with httpx.AsyncClient(timeout=1.0) as client:
                response = await client.get(self.health_url)
                return response.status_code == 200
        except Exception:
            return False

    def _legacy_process_pids(self) -> list[int]:
        try:
            result = subprocess.run(
                ["ps", "-eo", "pid=,command="],
                check=False,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=3,
            )
        except Exception:
            return []
        pids: list[int] = []
        token_path = str(self.token_path)
        for line in result.stdout.splitlines():
            stripped = line.strip()
            if (
                not stripped
                or token_path not in stripped
                or "app-server" not in stripped
                or "codex" not in stripped
            ):
                continue
            try:
                pids.append(int(stripped.split(None, 1)[0]))
            except (ValueError, IndexError):
                continue
        return pids

    def _stop_legacy_processes(self) -> bool:
        pids = self._legacy_process_pids()
        if len(pids) != 1:
            return False
        for pid in pids:
            try:
                os.kill(pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            remaining = []
            for pid in pids:
                if (
                    self._process is not None
                    and self._process.pid == pid
                    and self._process.poll() is not None
                ):
                    continue
                try:
                    os.kill(pid, 0)
                    remaining.append(pid)
                except ProcessLookupError:
                    pass
            if not remaining:
                return True
            time.sleep(0.1)
        return False

    async def _sync_hook_trust(self, token: str) -> list[str]:
        """Trust the current JW hook definitions after Codex computes their hashes."""
        try:
            from jw.codex_runtime.client import CodexAppServerClient

            client = CodexAppServerClient(self.ws_url, token)
            await client.connect()
            try:
                inventory = await client.request("hooks/list", {}, timeout=5)
            finally:
                await client.close()
        except Exception:
            return []
        entries: list[dict[str, object]] = []
        data = inventory.get("data", []) if isinstance(inventory, dict) else []
        for group in data if isinstance(data, list) else []:
            hooks = group.get("hooks", []) if isinstance(group, dict) else []
            for hook in hooks if isinstance(hooks, list) else []:
                if isinstance(hook, dict) and hook.get("trustStatus") != "trusted":
                    entries.append(hook)
        return await asyncio.to_thread(sync_jw_hook_trust, self.codex_home, entries)

    async def _wait_until_healthy(self) -> bool:
        deadline = time.monotonic() + 12
        while time.monotonic() < deadline:
            if await self.healthy():
                return self._process is not None and self._process.poll() is None
            if self._process is not None and self._process.poll() is not None:
                return False
            await asyncio.sleep(0.2)
        return False

    def _spawn_server(self, command: list[str], log, env: dict[str, str]) -> None:
        self._process = subprocess.Popen(
            command,
            stdout=log,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            start_new_session=True,
            env=env,
        )

    async def confirm_idle(self) -> None:
        from .client import CodexAppServerClient

        client = CodexAppServerClient(self.ws_url, self.token())
        try:
            await client.connect()
            await self._confirm_idle(client)
        finally:
            await client.close()

    async def _confirm_idle(self, client) -> None:
        cursor = None
        while True:
            page = await client.request(
                "thread/loaded/list", {"cursor": cursor, "limit": 100}, timeout=5
            )
            for thread_id in page["data"]:
                record = await client.request(
                    "thread/read",
                    {"threadId": thread_id, "includeTurns": False},
                    timeout=5,
                )
                if record["thread"]["status"]["type"] not in {
                    "idle",
                    "notLoaded",
                    "systemError",
                }:
                    raise CodexAppServerError(
                        "金乌运行时待更新，请等运行中的会话结束后重试。"
                    )
            cursor = page.get("nextCursor")
            if not cursor:
                break

    async def ensure_started(self) -> tuple[str, str, bool]:
        from jw.config import get_effective_config

        self.state_dir.mkdir(parents=True, exist_ok=True)
        async with (
            self._start_lock,
            AsyncFileLock(str(self.state_dir / "startup.lock"), timeout=45),
        ):
            token = self.token()
            if await asyncio.to_thread(runtime_signature) != RUNTIME_SIGNATURE:
                raise CodexAppServerError("金乌后端版本过期，请重启后端。")
            if await self.healthy():
                metadata = self._read_process_metadata()
                if (
                    metadata.get("binary") == self.binary
                    and metadata.get("codexHome") == str(self.codex_home)
                    and metadata.get("binarySignature")
                    == codex_binary_signature(self.binary)
                    and metadata.get("runtimeSignature") == RUNTIME_SIGNATURE
                    and metadata.get("wsUrl") == self.ws_url
                    and metadata.get("toolMenuMode") == menu_mode()
                    and metadata.get("subagentRevision", "")
                    == read_settings(self.state_dir)["revision"]
                ):
                    self.account_revision = str(metadata.get("accountRevision") or "")
                    return self.ws_url, token, False
                await self.confirm_idle()
                stopped = await asyncio.to_thread(self._stop_legacy_processes)
                if not stopped or await self.healthy():
                    raise CodexAppServerError(
                        f"Port {self.port} is already used by an incompatible Codex app-server "
                        f"(binary={metadata.get('binary')!r}, codexHome={metadata.get('codexHome')!r}). "
                        "Stop that process before starting the isolated JW runtime."
                    )
            self.version_output = await asyncio.to_thread(
                check_codex_cli_version, self.binary
            )
            self.state_dir.mkdir(parents=True, exist_ok=True)
            await asyncio.to_thread(ensure_isolated_codex_home, self.codex_home)
            await asyncio.to_thread(sync_jw_skills, self.codex_home)
            await asyncio.to_thread(sync_jw_agent_instructions, self.codex_home)
            agents = await asyncio.to_thread(
                sync_jw_agents, self.codex_home, state_dir=self.state_dir
            )
            self.subagent_revision = agents.get("revision", "")
            await asyncio.to_thread(sync_jw_hooks, self.codex_home)
            await asyncio.to_thread(sync_user_mcp_servers, self.codex_home)
            config = await asyncio.to_thread(get_effective_config)
            self.account_revision = config.custom_openai_revision
            log = self.log_path.open("ab")
            command = [
                self.binary,
                "--dangerously-bypass-hook-trust",
                "app-server",
                *codex_config_overrides(config),
                *jw_mcp_config_overrides(state_dir=self.state_dir),
                *jw_custom_agent_config_overrides(self.codex_home),
                *jw_developer_instruction_overrides(),
                "--listen",
                self.ws_url,
                "--ws-auth",
                "capability-token",
                "--ws-token-file",
                str(self.token_path),
            ]
            try:
                env = codex_process_environment(self.codex_home, config)
                env["JW_CODEX_RUNTIME_STATE_DIR"] = str(self.state_dir.resolve())
                self._spawn_server(command, log, env)
            except FileNotFoundError as exc:
                raise CodexAppServerError(
                    f"Codex CLI is not installed or not executable: {self.binary}"
                ) from exc
            if not await self._wait_until_healthy():
                detail = ""
                try:
                    detail = self.log_path.read_text(
                        encoding="utf-8", errors="replace"
                    )[-1000:]
                except Exception:
                    pass
                code = self._process.returncode if self._process is not None else None
                raise CodexAppServerError(
                    f"Codex app-server exited during startup (code {code}). {detail}"
                )
            trusted = await self._sync_hook_trust(token)
            if trusted and self._process is not None:
                self._process.terminate()
                try:
                    await asyncio.to_thread(self._process.wait, 5)
                except subprocess.TimeoutExpired:
                    self._process.kill()
                    await asyncio.to_thread(self._process.wait, 5)
                self._spawn_server(command, log, env)
                if not await self._wait_until_healthy():
                    raise CodexAppServerError(
                        "Codex app-server did not restart after hook trust synchronization."
                    )
            self._write_process_metadata()
            return self.ws_url, token, True

    def _write_process_metadata(self) -> None:
        if self._process is None:
            return
        payload = {
            "pid": self._process.pid,
            "binary": self.binary,
            "binarySignature": codex_binary_signature(self.binary),
            "runtimeSignature": RUNTIME_SIGNATURE,
            "toolMenuMode": menu_mode(),
            "subagentRevision": self.subagent_revision,
            "codexHome": str(self.codex_home),
            "wsUrl": self.ws_url,
            "version": self.version_output,
            "accountRevision": self.account_revision,
        }
        self.process_metadata_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    def _read_process_metadata(self) -> dict[str, object]:
        try:
            value = json.loads(self.process_metadata_path.read_text(encoding="utf-8"))
        except Exception:
            return {}
        return value if isinstance(value, dict) else {}

    def runtime_info(self) -> dict[str, object]:
        metadata = self._read_process_metadata()
        return {
            "binary": self.binary,
            "binarySource": codex_binary_source(),
            "runtimeSignature": metadata.get("runtimeSignature"),
            "expectedRuntimeSignature": RUNTIME_SIGNATURE,
            "version": self.version_output or str(metadata.get("version") or ""),
            "codexHome": str(self.codex_home),
            "isolated": self.codex_home != Path.home() / ".codex",
            "pid": metadata.get("pid"),
        }

    def shutdown_owned_process(self) -> None:
        if self._process is not None and self._process.poll() is None:
            self._process.terminate()
            try:
                self._process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._process.kill()
                self._process.wait(timeout=5)
        elif self._process is None:
            metadata = self._read_process_metadata()
            pid = metadata.get("pid")
            if isinstance(pid, int) and pid > 0:
                try:
                    command = subprocess.run(
                        ["ps", "-p", str(pid), "-o", "command="],
                        check=False,
                        stdout=subprocess.PIPE,
                        stderr=subprocess.DEVNULL,
                        text=True,
                        timeout=2,
                    ).stdout
                except Exception:
                    command = ""
                if (
                    self.binary in command
                    and "app-server" in command
                    and str(self.token_path) in command
                ):
                    try:
                        os.kill(pid, signal.SIGTERM)
                        deadline = time.monotonic() + 5
                        while time.monotonic() < deadline:
                            try:
                                os.kill(pid, 0)
                            except ProcessLookupError:
                                break
                            time.sleep(0.1)
                        else:
                            os.kill(pid, signal.SIGKILL)
                    except ProcessLookupError:
                        pass
        self._process = None
