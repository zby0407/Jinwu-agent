import json
import os
import subprocess
import sys
from types import SimpleNamespace

import httpx
import pytest
from starlette.applications import Starlette

from jw.codex_runtime import host as host_module
from jw.codex_runtime import process as process_module
from jw.codex_runtime import server as server_module
from jw.codex_runtime.host import _write_workspace_sidecar, runtime_host_paths
from jw.codex_runtime.process import (
    CodexAppServerError,
    CodexAppServerProcess,
    bootstrap_managed_codex_binary,
    check_codex_cli_version,
    codex_binary_path,
    codex_process_environment,
    ensure_isolated_codex_home,
    isolated_codex_home,
    migrate_legacy_sessions,
)
from jw.codex_runtime.server import codex_root_app
from jw.config import JWConfig
from jw.langgraph_dev import codex_api as codex_api_module


def test_runtime_start_interrupt_stops_owned_process(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    process = SimpleNamespace(pid=12345, poll=lambda: None)
    stopped = []
    monkeypatch.setattr(host_module, "_port_occupied", lambda _port: False)
    monkeypatch.setattr(
        host_module.subprocess, "Popen", lambda *args, **kwargs: process
    )
    monkeypatch.setattr(host_module, "is_codex_runtime_running", lambda _port: False)
    monkeypatch.setattr(host_module, "stop_codex_runtime_server", stopped.append)

    def interrupt(_seconds):
        raise KeyboardInterrupt

    monkeypatch.setattr(host_module.time, "sleep", interrupt)
    with pytest.raises(KeyboardInterrupt):
        host_module.start_codex_runtime_server(tmp_path, 65231)

    assert stopped == [process]


def test_codex_version_check_accepts_supported_version(monkeypatch):
    def fake_run(*args, **kwargs):
        return subprocess.CompletedProcess(args[0], 0, stdout="codex-cli 0.172.0\n")

    monkeypatch.setattr(process_module.subprocess, "run", fake_run)
    assert check_codex_cli_version() == "codex-cli 0.172.0"


def test_standalone_server_applies_effective_provider_config(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    monkeypatch.setattr(
        "jw.config.get_effective_config",
        lambda: JWConfig(
            custom_openai_base_url="https://models.example/v1",
            custom_openai_api_key="test-key",
        ),
    )
    monkeypatch.setattr(server_module.uvicorn, "run", lambda *_args, **_kwargs: None)
    monkeypatch.setattr(sys, "argv", ["jw-codex-runtime", "--port", "6174"])
    monkeypatch.delenv("JW_WORKSPACE_DIR", raising=False)
    monkeypatch.delenv("CUSTOM_OPENAI_BASE_URL", raising=False)
    monkeypatch.delenv("CUSTOM_OPENAI_API_KEY", raising=False)

    server_module.main()

    assert os.environ["CUSTOM_OPENAI_BASE_URL"] == "https://models.example/v1"
    assert os.environ["CUSTOM_OPENAI_API_KEY"] == "test-key"


def test_codex_version_check_rejects_old_version(monkeypatch):
    def fake_run(*args, **kwargs):
        return subprocess.CompletedProcess(args[0], 0, stdout="codex-cli 0.171.0\n")

    monkeypatch.setattr(process_module.subprocess, "run", fake_run)
    with pytest.raises(CodexAppServerError, match="too old"):
        check_codex_cli_version()


def test_codex_binary_and_home_are_configurable(tmp_path, monkeypatch):
    configured_binary = tmp_path / "jw-codex-build" / "codex"
    monkeypatch.setenv("JW_CODEX_BINARY", str(configured_binary))
    monkeypatch.setenv("JW_CODEX_HOME", str(tmp_path / "custom-home"))

    assert codex_binary_path() == str(configured_binary)
    assert isolated_codex_home(tmp_path / "state") == tmp_path / "custom-home"


def test_managed_binary_overrides_path_but_not_env(tmp_path, monkeypatch):
    managed_dir = tmp_path / "jw" / "codex_runtime" / "bin"
    managed_dir.mkdir(parents=True)
    managed = managed_dir / "codex"
    managed.write_text("#!/bin/sh\n", encoding="utf-8")
    managed.chmod(0o755)
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    monkeypatch.delenv("JW_CODEX_BINARY", raising=False)
    assert codex_binary_path() == str(managed)

    source_binary = tmp_path / "source-build" / "codex"
    monkeypatch.setenv("JW_CODEX_BINARY", str(source_binary))
    assert codex_binary_path() == str(source_binary)


def test_path_binary_is_bootstrapped_with_siblings(tmp_path, monkeypatch):
    source_dir = tmp_path / "source-bin"
    source_dir.mkdir()
    source = source_dir / "codex"
    source.write_text("codex-binary", encoding="utf-8")
    source.chmod(0o755)
    for name in ("codex-code-mode-host", "codex-exec-server"):
        sibling = source_dir / name
        sibling.write_text(name, encoding="utf-8")
        sibling.chmod(0o755)
    xdg = tmp_path / "xdg"
    monkeypatch.setenv("XDG_CONFIG_HOME", str(xdg))
    monkeypatch.delenv("JW_CODEX_BINARY", raising=False)
    monkeypatch.setattr(
        process_module.shutil,
        "which",
        lambda name: str(source) if name == "codex" else None,
    )

    binary = bootstrap_managed_codex_binary()

    managed = xdg / "jw" / "codex_runtime" / "bin" / "codex"
    assert binary == str(managed)
    assert managed.read_text(encoding="utf-8") == "codex-binary"
    assert (managed.parent / "codex-code-mode-host").read_text(
        encoding="utf-8"
    ) == "codex-code-mode-host"
    assert (managed.parent / "codex-exec-server").read_text(
        encoding="utf-8"
    ) == "codex-exec-server"


def test_default_codex_home_is_inside_jw_state(tmp_path, monkeypatch):
    monkeypatch.delenv("JW_CODEX_HOME", raising=False)

    assert (
        isolated_codex_home(tmp_path / "state")
        == (tmp_path / "state" / "codex-home").resolve()
    )


def test_isolated_home_seeds_custom_provider_once(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "jw.config.get_effective_config",
        lambda: SimpleNamespace(
            reasoning_effort="low",
            custom_openai_base_url="http://127.0.0.1:3425/v1",
            custom_openai_api_key="test-secret",
        ),
    )
    home = tmp_path / "codex-home"

    ensure_isolated_codex_home(home)

    config = (home / "config.toml").read_text(encoding="utf-8")
    assert 'model_reasoning_effort = "low"' in config
    assert "[model_providers.custom]" in config
    assert 'base_url = "http://127.0.0.1:3425/v1"' in config
    assert 'env_key = "JW_CUSTOM_OPENAI_API_KEY"' in config
    assert "test-secret" not in config
    if sys.platform != "win32":
        assert oct((home / "config.toml").stat().st_mode & 0o777) == "0o600"

    (home / "config.toml").write_text("# user modified\n", encoding="utf-8")
    ensure_isolated_codex_home(home)
    assert (home / "config.toml").read_text(encoding="utf-8") == "# user modified\n"


def test_isolated_home_syncs_openai_api_key_auth_json(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "jw.config.get_effective_config",
        lambda: SimpleNamespace(
            custom_openai_base_url="",
            custom_openai_api_key="",
            openai_api_key="openai-secret",
            openai_auth_mode="api_key",
        ),
    )
    home = tmp_path / "codex-home"

    ensure_isolated_codex_home(home)

    auth = json.loads((home / "auth.json").read_text(encoding="utf-8"))
    assert auth == {"OPENAI_API_KEY": "openai-secret"}
    if sys.platform != "win32":
        assert oct((home / "auth.json").stat().st_mode & 0o777) == "0o600"


def test_isolated_home_preserves_auth_json_in_oauth_mode(tmp_path, monkeypatch):
    monkeypatch.setattr(
        "jw.config.get_effective_config",
        lambda: SimpleNamespace(
            custom_openai_base_url="",
            custom_openai_api_key="",
            openai_api_key="openai-secret",
            openai_auth_mode="oauth",
        ),
    )
    home = tmp_path / "codex-home"

    ensure_isolated_codex_home(home)

    assert not (home / "auth.json").exists()


def test_codex_process_environment_injects_home_and_provider_keys(
    tmp_path, monkeypatch
):
    monkeypatch.setattr(
        "jw.config.get_effective_config",
        lambda: SimpleNamespace(
            custom_openai_api_key="custom-secret",
            openai_api_key="openai-secret",
        ),
    )

    env = codex_process_environment(tmp_path / "home")

    assert env["CODEX_HOME"] == str(tmp_path / "home")
    assert env["JW_CUSTOM_OPENAI_API_KEY"] == "custom-secret"
    assert env["OPENAI_API_KEY"] == "openai-secret"


def test_legacy_session_migration_copies_only_matching_rollouts_once(tmp_path):
    legacy = tmp_path / "legacy"
    home = tmp_path / "home"
    source_dir = legacy / "sessions" / "2026" / "12" / "01"
    source_dir.mkdir(parents=True)
    wanted = source_dir / "rollout-2026-12-01-thread-a.jsonl"
    other = source_dir / "rollout-2026-12-01-thread-z.jsonl"
    wanted.write_text("wanted", encoding="utf-8")
    other.write_text("other", encoding="utf-8")

    result = migrate_legacy_sessions(home, legacy, ["thread-a"])

    copied = home / "sessions" / "2026" / "12" / "01" / wanted.name
    assert result["ran"] is True
    assert copied.read_text(encoding="utf-8") == "wanted"
    assert not (home / "sessions" / "2026" / "12" / "01" / other.name).exists()

    copied.write_text("local edit", encoding="utf-8")
    second = migrate_legacy_sessions(home, legacy, ["thread-a"])
    assert second["ran"] is False
    assert copied.read_text(encoding="utf-8") == "local edit"


def test_process_runtime_info_reports_isolated_binary_home(tmp_path, monkeypatch):
    configured_binary = tmp_path / "codex-fork"
    monkeypatch.setenv("JW_CODEX_BINARY", str(configured_binary))
    monkeypatch.delenv("JW_CODEX_HOME", raising=False)
    process = CodexAppServerProcess(state_dir=tmp_path)

    info = process.runtime_info()

    assert info["binary"] == str(configured_binary)
    assert info["codexHome"] == str((tmp_path / "codex-home").resolve())
    assert info["isolated"] is True


def test_workspace_sidecar_uses_webui_compatible_location(tmp_path, monkeypatch):
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    _write_workspace_sidecar(tmp_path / "workspace", 1234)
    sidecar = runtime_host_paths()["workspace"]
    assert sidecar == tmp_path / "jw" / "langgraph_dev.workspace.json"
    assert '"pid": 1234' in sidecar.read_text(encoding="utf-8")


def test_standalone_server_writes_workspace_sidecar_on_startup(tmp_path, monkeypatch):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path / "xdg"))
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(workspace))
    monkeypatch.delenv("JW_UPDATE_SCHEDULER", raising=False)
    monkeypatch.setattr(sys, "argv", ["jw-codex-runtime", "--port", "6175"])
    run_calls = []

    def fake_run(*args, **kwargs):
        run_calls.append((args, kwargs))

    monkeypatch.setattr(server_module.uvicorn, "run", fake_run)

    server_module.main()

    sidecar = json.loads(
        (tmp_path / "xdg" / "jw" / "langgraph_dev.workspace.json").read_text(
            encoding="utf-8"
        )
    )
    assert sidecar == {"workspace": str(workspace.resolve()), "pid": os.getpid()}
    assert run_calls


@pytest.mark.asyncio
async def test_standalone_http_host_exposes_health_info_and_cors():
    transport = httpx.ASGITransport(app=codex_root_app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        ok = await client.get("/ok")
        info = await client.get("/info", headers={"Origin": "http://127.0.0.1:4716"})
        lody_origin = "http://lody-651881c4dd54f0b948ffa85e55d669a4.localhost:49208"
        lody_info = await client.get("/info", headers={"Origin": lody_origin})
        lody_preflight = await client.options(
            "/api/runtime-status",
            headers={
                "Origin": lody_origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "X-Api-Key",
            },
        )
        remote_info = await client.get(
            "/info", headers={"Origin": "https://example.trycloudflare.com"}
        )

    assert ok.status_code == 200
    assert ok.text == "ok"
    assert info.status_code == 200
    assert info.json()["runtime"] == "codex"
    assert info.headers["access-control-allow-origin"] == "http://127.0.0.1:4716"
    assert lody_info.headers["access-control-allow-origin"] == lody_origin
    assert lody_preflight.headers["access-control-allow-origin"] == lody_origin
    assert "access-control-allow-origin" not in remote_info.headers


@pytest.mark.asyncio
async def test_info_exposes_configured_workspace_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(tmp_path))
    transport = httpx.ASGITransport(app=codex_root_app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.get("/info")

    assert response.status_code == 200
    assert response.json()["workspaceDir"] == str(tmp_path.resolve())


@pytest.mark.asyncio
async def test_standalone_http_host_disables_legacy_deepagents_turns(monkeypatch):
    monkeypatch.setenv("JW_AGENT_RUNTIME", "codex")
    transport = httpx.ASGITransport(app=codex_root_app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post("/api/runtime/turns", json={"message": "hello"})

    assert response.status_code == 410
    assert response.json()["error"] == "legacy_deepagents_runtime_disabled"


@pytest.mark.asyncio
@pytest.mark.parametrize("cleanup_error", [None, "turn is still active"])
async def test_regeneration_cleanup_http_endpoint_reports_confirmation(
    cleanup_error, monkeypatch
):
    class FakeRuntime:
        async def cleanup_regenerated_thread(self, thread_id, turn_id):
            assert thread_id == "temporary-thread"
            assert turn_id == "temporary-turn"
            if cleanup_error:
                raise RuntimeError(cleanup_error)
            return {
                "threadId": thread_id,
                "turnId": turn_id,
                "interrupted": True,
                "deleted": True,
                "cleanupConfirmed": True,
            }

    monkeypatch.setattr(
        codex_api_module, "codex_runtime_service", lambda: FakeRuntime()
    )
    app = Starlette(routes=codex_api_module.CODEX_ROUTES)
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.post(
            "/api/codex/threads/temporary-thread/regeneration-cleanup",
            json={"turnId": "temporary-turn"},
        )

    if cleanup_error:
        assert response.status_code == 400
        assert response.json()["error"] == cleanup_error
    else:
        assert response.status_code == 200
        assert response.json()["cleanupConfirmed"] is True
