"""Tests for the ``jw deploy`` command flow."""

from __future__ import annotations

import signal
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
import typer

from jw.deploy import server as deploy_server


def _make_config(
    *,
    default_workdir: str = "",
    langgraph_dev_port: int = 6174,
    anthropic_auth_mode: str = "api_key",
    openai_auth_mode: str = "api_key",
    dangerous_mode: bool = False,
):
    return SimpleNamespace(
        default_workdir=default_workdir,
        langgraph_dev_port=langgraph_dev_port,
        anthropic_auth_mode=anthropic_auth_mode,
        openai_auth_mode=openai_auth_mode,
        dangerous_mode=dangerous_mode,
    )


class _ImmediateEvent:
    """Exit the deploy wait loop after one non-blocking iteration."""

    def __init__(self, interrupt_wait: bool = False):
        self._called = 0
        self.set_was_called = False
        self.interrupt_wait = interrupt_wait

    def is_set(self) -> bool:
        self._called += 1
        return self._called > 1

    def wait(self, timeout: float | None = None):
        if self.interrupt_wait:
            raise KeyboardInterrupt
        return None

    def set(self):
        self.set_was_called = True
        self._called = 99


class _SilentConsole:
    """Capture deploy output without rendering Rich output in the test run."""

    def __init__(self):
        self.printed: list[tuple[tuple[Any, ...], dict[str, Any]]] = []

    def print(self, *args, **kwargs):
        self.printed.append((args, kwargs))

    def status(self, *args, **kwargs):
        class _Context:
            def __enter__(self_inner):
                return self_inner

            def __exit__(self_inner, *exc_info):
                return False

        return _Context()


def _run_deploy_once(
    monkeypatch,
    tmp_path: Path,
    config,
    *,
    workdir: str | None = None,
    port: int | None = None,
    debug: bool = False,
    cwd: str | None = None,
    port_occupied: bool = False,
    codex_runtime_running: bool = False,
    tunnel: bool = False,
    startup_error: Exception | None = None,
    tunnel_url: str | None = "https://demo-xyz.trycloudflare.com",
    cloudflared_available: bool = True,
    tunnel_startup_error: Exception | None = None,
    captured: dict[str, Any] | None = None,
    interrupt_wait: bool = False,
):
    """Run deploy with every host and lifecycle dependency replaced."""
    import atexit
    import os
    import threading

    import jw.codex_runtime.host as host_mod
    import jw.config as config_mod
    from jw import ccproxy_manager as ccproxy_mod

    if captured is None:
        captured = {}
    captured.update(
        {
            "ccproxy_started": False,
            "ccproxy_stopped": False,
            "codex_runtime_started": False,
            "codex_runtime_stopped": False,
            "tunnel_started": False,
            "tunnel_stopped": False,
            "codex_runtime_running_checks": [],
            "port_checks": [],
            "atexit_callbacks": [],
            "atexit_unregistered": [],
            "cleanup_order": [],
            "console": _SilentConsole(),
            "workspace_passed": None,
            "port_passed": None,
            "event_instance": None,
            "signal_handlers": {},
            "signal_calls": [],
            "makedirs": [],
        }
    )

    def _fake_get_effective_config(cli_overrides=None):
        captured["cli_overrides"] = dict(cli_overrides or {})
        values = vars(config).copy()
        values.update(cli_overrides or {})
        return SimpleNamespace(**values)

    monkeypatch.setattr(config_mod, "get_effective_config", _fake_get_effective_config)
    monkeypatch.setattr(config_mod, "apply_config_to_env", lambda _config: None)
    monkeypatch.setattr(deploy_server, "console", captured["console"])
    monkeypatch.setattr(
        deploy_server.shutil,
        "which",
        lambda executable: executable if cloudflared_available else None,
    )

    if debug:
        monkeypatch.setenv("JW_LOG_LEVEL", "warning")
        monkeypatch.setattr(
            "jw.cli.commands._configure_logging",
            lambda: captured.__setitem__("logging_configured", True),
        )

    monkeypatch.setattr(
        host_mod,
        "_port_occupied",
        lambda checked_port: (
            captured["port_checks"].append(checked_port) or port_occupied
        ),
    )
    monkeypatch.setattr(
        host_mod,
        "is_codex_runtime_running",
        lambda **kwargs: (
            captured["codex_runtime_running_checks"].append(kwargs)
            or codex_runtime_running
        ),
    )

    fake_paths = {
        "log": tmp_path / "codex-runtime.log",
        "pid": tmp_path / "codex-runtime.pid",
        "workspace": tmp_path / "codex-runtime.workspace.json",
    }
    monkeypatch.setattr(host_mod, "runtime_host_paths", lambda: fake_paths)

    def _fake_start_codex_runtime_server(workspace_dir, port):
        captured["codex_runtime_started"] = True
        captured["workspace_passed"] = workspace_dir
        captured["port_passed"] = port
        if startup_error is not None:
            raise startup_error
        return SimpleNamespace(pid=99999)

    def _fake_stop_codex_runtime_server(proc):
        captured["codex_runtime_stopped"] = True
        captured["stopped_proc"] = proc
        captured["cleanup_order"].append("runtime")

    monkeypatch.setattr(
        host_mod, "start_codex_runtime_server", _fake_start_codex_runtime_server
    )
    monkeypatch.setattr(
        host_mod, "stop_codex_runtime_server", _fake_stop_codex_runtime_server
    )

    def _fake_start_cloudflare_tunnel(executable, port, log_path, **kwargs):
        captured["tunnel_started"] = True
        captured["tunnel_executable"] = executable
        captured["tunnel_port"] = port
        captured["tunnel_log_path"] = log_path
        captured["tunnel_kwargs"] = kwargs
        if tunnel_startup_error is not None:
            raise tunnel_startup_error
        return SimpleNamespace(pid=77777), tunnel_url

    def _fake_stop_cloudflare_tunnel(proc):
        captured["tunnel_stopped"] = True
        captured["stopped_tunnel_proc"] = proc
        captured["cleanup_order"].append("tunnel")

    monkeypatch.setattr(
        deploy_server, "_start_cloudflare_tunnel", _fake_start_cloudflare_tunnel
    )
    monkeypatch.setattr(
        deploy_server, "_stop_cloudflare_tunnel", _fake_stop_cloudflare_tunnel
    )

    def _fake_maybe_start_ccproxy(_config):
        captured["ccproxy_started"] = True
        return SimpleNamespace(pid=88888)

    def _fake_stop_ccproxy(proc):
        captured["ccproxy_stopped"] = True
        captured["stopped_ccproxy_proc"] = proc
        captured["cleanup_order"].append("ccproxy")

    monkeypatch.setattr(ccproxy_mod, "maybe_start_ccproxy", _fake_maybe_start_ccproxy)
    monkeypatch.setattr(ccproxy_mod, "stop_ccproxy", _fake_stop_ccproxy)

    monkeypatch.setattr(
        atexit,
        "register",
        lambda fn, *args, **kwargs: (
            captured["atexit_callbacks"].append((fn.__name__, args, kwargs)) or fn
        ),
    )
    monkeypatch.setattr(
        atexit,
        "unregister",
        lambda fn: captured["atexit_unregistered"].append(fn.__name__),
    )

    def _capture_signal(signum, handler):
        captured["signal_handlers"].setdefault(signum, handler)
        captured["signal_calls"].append((signum, handler))
        return lambda *_args, **_kwargs: None

    monkeypatch.setattr(signal, "signal", _capture_signal)

    def _make_event():
        event = _ImmediateEvent(interrupt_wait=interrupt_wait)
        captured["event_instance"] = event
        return event

    monkeypatch.setattr(threading, "Event", _make_event)
    monkeypatch.setattr(
        os,
        "makedirs",
        lambda *args, **kwargs: captured["makedirs"].append((args, kwargs)),
    )
    if cwd is not None:
        monkeypatch.setattr(os, "getcwd", lambda: cwd)

    deploy_server.deploy(workdir=workdir, port=port, debug=debug, tunnel=tunnel)
    return captured


def test_deploy_starts_codex_runtime_with_resolved_workspace_and_port(
    monkeypatch, tmp_path
):
    config = _make_config(default_workdir=str(tmp_path), langgraph_dev_port=6543)
    captured = _run_deploy_once(monkeypatch, tmp_path, config)

    assert captured["codex_runtime_started"] is True
    assert captured["workspace_passed"] == tmp_path
    assert captured["port_passed"] == 6543
    assert captured["port_checks"] == [6543]
    assert captured["codex_runtime_running_checks"] == []
    assert captured["tunnel_started"] is False


def test_deploy_workdir_cli_arg_beats_config(monkeypatch, tmp_path):
    cli_workspace = tmp_path / "cli-workspace"
    config = _make_config(default_workdir=str(tmp_path / "config-workspace"))
    captured = _run_deploy_once(
        monkeypatch, tmp_path, config, workdir=str(cli_workspace)
    )

    assert captured["workspace_passed"] == cli_workspace


def test_deploy_workdir_config_beats_cwd(monkeypatch, tmp_path):
    config_workspace = tmp_path / "config-workspace"
    config = _make_config(default_workdir=str(config_workspace))
    captured = _run_deploy_once(
        monkeypatch, tmp_path, config, cwd="/tmp/should-not-be-used"
    )

    assert captured["workspace_passed"] == config_workspace


def test_deploy_workdir_falls_back_to_cwd(monkeypatch, tmp_path):
    config = _make_config()
    cwd = str(tmp_path / "cwd")
    captured = _run_deploy_once(monkeypatch, tmp_path, config, cwd=cwd)

    assert captured["workspace_passed"] == Path(cwd)


@pytest.mark.parametrize("source", ["cli", "config"])
def test_deploy_expands_home_in_workspace(monkeypatch, tmp_path, source):
    monkeypatch.setenv("HOME", str(tmp_path))
    monkeypatch.setenv("USERPROFILE", str(tmp_path))
    config = _make_config(default_workdir="~/workspace" if source == "config" else "")
    captured = _run_deploy_once(
        monkeypatch,
        tmp_path,
        config,
        workdir="~/workspace" if source == "cli" else None,
    )

    assert captured["workspace_passed"] == tmp_path / "workspace"


def test_deploy_port_cli_arg_beats_config(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path), langgraph_dev_port=6174)
    captured = _run_deploy_once(monkeypatch, tmp_path, config, port=7000)

    assert captured["port_passed"] == 7000
    assert captured["port_checks"] == [7000]


def test_deploy_port_defaults_to_config(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path), langgraph_dev_port=6543)
    captured = _run_deploy_once(monkeypatch, tmp_path, config)

    assert captured["port_passed"] == 6543


def test_deploy_port_defaults_when_config_field_missing(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path))
    del config.langgraph_dev_port
    captured = _run_deploy_once(monkeypatch, tmp_path, config)

    assert captured["port_passed"] == 6174


@pytest.mark.parametrize("bad_port", [0, -1, 70000])
def test_deploy_refuses_invalid_port(monkeypatch, tmp_path, bad_port):
    config = _make_config(default_workdir=str(tmp_path))
    captured = {}

    with pytest.raises(typer.Exit) as exc:
        _run_deploy_once(
            monkeypatch, tmp_path, config, port=bad_port, captured=captured
        )

    assert exc.value.exit_code == 1
    assert captured["port_checks"] == []
    assert captured["codex_runtime_started"] is False
    assert captured["ccproxy_started"] is False


def test_deploy_refuses_when_port_occupied_by_codex_runtime(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path))
    captured = {}

    with pytest.raises(typer.Exit) as exc:
        _run_deploy_once(
            monkeypatch,
            tmp_path,
            config,
            port_occupied=True,
            codex_runtime_running=True,
            captured=captured,
        )

    assert exc.value.exit_code == 1
    assert captured["codex_runtime_running_checks"] == [{"port": 6174}]
    assert captured["codex_runtime_started"] is False
    assert captured["ccproxy_started"] is False
    assert any(
        "already serving a Codex runtime" in str(args[0])
        for args, _kwargs in captured["console"].printed
    )


def test_deploy_refuses_when_port_occupied_by_foreign_process(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path))
    captured = {}

    with pytest.raises(typer.Exit) as exc:
        _run_deploy_once(
            monkeypatch,
            tmp_path,
            config,
            port_occupied=True,
            codex_runtime_running=False,
            captured=captured,
        )

    assert exc.value.exit_code == 1
    assert captured["codex_runtime_running_checks"] == [{"port": 6174}]
    assert captured["codex_runtime_started"] is False
    assert captured["ccproxy_started"] is False
    assert any(
        "occupied by another process" in str(args[0])
        for args, _kwargs in captured["console"].printed
    )


def test_deploy_rejects_tunnel_without_cloudflared(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path))
    captured = {}

    with pytest.raises(typer.Exit) as exc:
        _run_deploy_once(
            monkeypatch,
            tmp_path,
            config,
            tunnel=True,
            cloudflared_available=False,
            captured=captured,
        )

    assert exc.value.exit_code == 1
    assert captured["tunnel_started"] is False
    assert captured["codex_runtime_started"] is False
    assert captured["port_checks"] == []
    assert captured["makedirs"] == []


def test_deploy_starts_and_stops_cloudflare_tunnel(monkeypatch, tmp_path):
    config = _make_config(
        default_workdir=str(tmp_path),
        langgraph_dev_port=7000,
        openai_auth_mode="oauth",
    )
    captured = _run_deploy_once(monkeypatch, tmp_path, config, tunnel=True)

    assert captured["tunnel_started"] is True
    assert captured["tunnel_executable"] == "cloudflared"
    assert captured["tunnel_port"] == 7000
    assert captured["tunnel_log_path"] == tmp_path / "cloudflared_7000.log"
    assert captured["tunnel_kwargs"] == {}
    assert captured["tunnel_stopped"] is True
    assert captured["codex_runtime_stopped"] is True
    assert captured["cleanup_order"] == ["tunnel", "runtime", "ccproxy"]
    assert captured["atexit_unregistered"] == [
        "_fake_stop_cloudflare_tunnel",
        "_fake_stop_codex_runtime_server",
        "_fake_stop_ccproxy",
    ]
    ready = captured["console"].printed[-2][0][0]
    assert "https://demo-xyz.trycloudflare.com" in ready.renderable.plain


def test_deploy_handles_tunnel_without_public_url(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path))
    captured = _run_deploy_once(
        monkeypatch,
        tmp_path,
        config,
        tunnel=True,
        tunnel_url=None,
    )

    assert captured["tunnel_started"] is True
    assert captured["tunnel_stopped"] is True
    assert any(
        "Tunnel URL not detected" in str(args[0])
        for args, _kwargs in captured["console"].printed
    )


def test_deploy_cleans_up_runtime_when_tunnel_startup_fails(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path), openai_auth_mode="oauth")
    captured = {}

    with pytest.raises(typer.Exit) as exc:
        _run_deploy_once(
            monkeypatch,
            tmp_path,
            config,
            tunnel=True,
            tunnel_startup_error=RuntimeError("fake tunnel failure"),
            captured=captured,
        )

    assert exc.value.exit_code == 1
    assert captured["cleanup_order"] == ["runtime", "ccproxy"]
    assert any(
        "Cloudflare tunnel startup failed" in str(args[0])
        for args, _kwargs in captured["console"].printed
    )


def test_deploy_no_ccproxy_when_api_key_auth(monkeypatch, tmp_path):
    config = _make_config(
        default_workdir=str(tmp_path),
        anthropic_auth_mode="api_key",
        openai_auth_mode="api_key",
    )
    captured = _run_deploy_once(monkeypatch, tmp_path, config)

    assert captured["ccproxy_started"] is False
    assert captured["ccproxy_stopped"] is False


@pytest.mark.parametrize(
    ("anthropic_auth_mode", "openai_auth_mode"),
    [("oauth", "api_key"), ("api_key", "oauth"), ("oauth", "oauth")],
)
def test_deploy_starts_ccproxy_for_oauth_auth(
    monkeypatch, tmp_path, anthropic_auth_mode, openai_auth_mode
):
    config = _make_config(
        default_workdir=str(tmp_path),
        anthropic_auth_mode=anthropic_auth_mode,
        openai_auth_mode=openai_auth_mode,
    )
    captured = _run_deploy_once(monkeypatch, tmp_path, config)

    assert captured["ccproxy_started"] is True
    names = [name for name, _args, _kwargs in captured["atexit_callbacks"]]
    assert "_fake_stop_ccproxy" in names
    assert captured["ccproxy_stopped"] is True


def test_deploy_registers_codex_runtime_cleanup(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path))
    captured = _run_deploy_once(monkeypatch, tmp_path, config)

    names = [name for name, _args, _kwargs in captured["atexit_callbacks"]]
    assert "_fake_stop_codex_runtime_server" in names
    assert captured["codex_runtime_stopped"] is True
    assert captured["stopped_proc"].pid == 99999
    assert captured["atexit_unregistered"] == ["_fake_stop_codex_runtime_server"]


def test_deploy_debug_applies_log_level_and_configures_logging(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path))
    captured = _run_deploy_once(monkeypatch, tmp_path, config, debug=True)

    assert captured["cli_overrides"] == {"log_level": "DEBUG"}
    assert captured["logging_configured"] is True


def test_deploy_reports_startup_failure(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path), openai_auth_mode="oauth")
    captured = {}

    with pytest.raises(typer.Exit) as exc:
        _run_deploy_once(
            monkeypatch,
            tmp_path,
            config,
            startup_error=RuntimeError("fake startup failure"),
            captured=captured,
        )

    assert exc.value.exit_code == 1
    assert captured["cleanup_order"] == ["ccproxy"]
    assert "_fake_stop_codex_runtime_server" not in captured["atexit_unregistered"]
    assert any(
        "Codex runtime startup failed" in str(args[0])
        for args, _kwargs in captured["console"].printed
    )


def test_deploy_registers_signal_handlers_for_shutdown(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path))
    captured = _run_deploy_once(monkeypatch, tmp_path, config)

    assert signal.SIGINT in captured["signal_handlers"]
    assert signal.SIGTERM in captured["signal_handlers"]
    assert callable(captured["signal_handlers"][signal.SIGINT])
    assert callable(captured["signal_handlers"][signal.SIGTERM])
    assert [signum for signum, _handler in captured["signal_calls"]] == [
        signal.SIGINT,
        signal.SIGTERM,
        signal.SIGTERM,
        signal.SIGINT,
    ]


def test_handle_shutdown_sigterm_sets_shutdown_event(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path))
    captured = _run_deploy_once(monkeypatch, tmp_path, config)
    event = captured["event_instance"]

    assert event.set_was_called is False
    captured["signal_handlers"][signal.SIGTERM](signal.SIGTERM, None)
    assert event.set_was_called is True


def test_deploy_keyboard_interrupt_sets_event_and_cleans_up(monkeypatch, tmp_path):
    config = _make_config(default_workdir=str(tmp_path))
    captured = _run_deploy_once(monkeypatch, tmp_path, config, interrupt_wait=True)

    assert captured["event_instance"].set_was_called is True
    assert captured["codex_runtime_stopped"] is True


@pytest.mark.parametrize(
    ("anthropic_auth_mode", "openai_auth_mode", "expected"),
    [
        ("api_key", "api_key", "API key"),
        ("oauth", "api_key", "OAuth (Anthropic via ccproxy) + API key (OpenAI)"),
        ("api_key", "oauth", "API key (Anthropic) + OAuth (OpenAI via ccproxy)"),
        ("oauth", "oauth", "OAuth (Anthropic + OpenAI via ccproxy)"),
    ],
)
def test_describe_auth(anthropic_auth_mode, openai_auth_mode, expected):
    config = _make_config(
        anthropic_auth_mode=anthropic_auth_mode,
        openai_auth_mode=openai_auth_mode,
    )

    assert deploy_server._describe_auth(config) == expected
