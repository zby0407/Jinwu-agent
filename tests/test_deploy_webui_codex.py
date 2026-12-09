"""Isolated coverage of the Codex-backed WebUI launcher."""

from __future__ import annotations

import signal
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, call

import pytest
import typer

from jw.deploy import webui as webui_mod


@pytest.fixture
def launcher(monkeypatch, tmp_path):
    import webbrowser

    import jw.codex_runtime.host as host_mod
    import jw.config as config_mod

    config = SimpleNamespace(
        default_workdir=str(tmp_path / "workspace"),
        langgraph_dev_port=16174,
        webui_port=14716,
    )
    backend_process = Mock(name="backend_process")
    frontend_process = Mock(name="frontend_process")
    frontend_process.poll.return_value = None
    event = Mock(name="shutdown_event")
    event.is_set.side_effect = [False, True]
    console = Mock(name="console")
    console.status.side_effect = lambda *args, **kwargs: nullcontext()
    build = Mock(spec=Path)
    build.exists.return_value = True
    build.__str__ = Mock(return_value=str(tmp_path / "webui" / "server.js"))
    register = Mock(name="atexit_register")
    stop_backend = Mock(name="stop_codex_runtime_server")
    stop_frontend = Mock(name="stop_webui")
    start_backend = Mock(
        name="start_codex_runtime_server", return_value=backend_process
    )
    port_occupied = Mock(name="port_occupied", return_value=False)
    runtime_info = Mock(name="codex_runtime_info", return_value=None)
    host_paths = Mock(
        return_value={
            "log": tmp_path / "runtime.log",
            "pid": tmp_path / "runtime.pid",
            "workspace": tmp_path / "runtime.workspace.json",
        }
    )
    popen = Mock(name="Popen", return_value=frontend_process)
    signal_handler = Mock(name="original_signal_handler")
    set_signal = Mock(name="signal", return_value=signal_handler)
    apply_config = Mock(name="apply_config_to_env")
    makedirs = Mock(name="makedirs")
    node_binary = Mock(name="node_binary", return_value="/mock/node")
    open_browser = Mock(name="open_browser")

    monkeypatch.setattr(config_mod, "apply_config_to_env", apply_config)
    monkeypatch.setattr(host_mod, "_port_occupied", port_occupied)
    monkeypatch.setattr(host_mod, "codex_runtime_info", runtime_info)
    monkeypatch.setattr(host_mod, "runtime_host_paths", host_paths)
    monkeypatch.setattr(host_mod, "start_codex_runtime_server", start_backend)
    monkeypatch.setattr(host_mod, "stop_codex_runtime_server", stop_backend)
    monkeypatch.setattr(webui_mod, "console", console)
    monkeypatch.setattr(webui_mod, "_WEBUI_DIST", build)
    monkeypatch.setattr(webui_mod, "_stop_webui", stop_frontend)
    monkeypatch.setattr(webui_mod.runtime_layout, "node_binary", node_binary)
    monkeypatch.setattr(webui_mod.subprocess, "Popen", popen)
    monkeypatch.setattr(webui_mod.atexit, "register", register)
    monkeypatch.setattr(webui_mod.signal, "signal", set_signal)
    monkeypatch.setattr(webui_mod.threading, "Event", lambda: event)
    monkeypatch.setattr(webui_mod.os, "makedirs", makedirs)
    monkeypatch.setattr(webbrowser, "open", open_browser)
    monkeypatch.setattr(webbrowser, "open_new", open_browser)
    monkeypatch.setattr(webbrowser, "open_new_tab", open_browser)

    return SimpleNamespace(
        config=config,
        backend_process=backend_process,
        frontend_process=frontend_process,
        start_backend=start_backend,
        stop_backend=stop_backend,
        stop_frontend=stop_frontend,
        port_occupied=port_occupied,
        runtime_info=runtime_info,
        host_paths=host_paths,
        popen=popen,
        event=event,
        set_signal=set_signal,
        signal_handler=signal_handler,
        apply_config=apply_config,
        makedirs=makedirs,
        node_binary=node_binary,
        build=build,
        console=console,
        register=register,
        open_browser=open_browser,
    )


def test_run_webui_starts_codex_and_frontend(launcher):
    webui_mod.run_webui(launcher.config)

    workspace = Path(launcher.config.default_workdir)
    launcher.apply_config.assert_called_once_with(launcher.config)
    launcher.makedirs.assert_called_once_with(str(workspace), exist_ok=True)
    launcher.start_backend.assert_called_once_with(workspace_dir=workspace, port=16174)
    assert launcher.port_occupied.call_args_list == [call(16174), call(14716)]
    launcher.runtime_info.assert_not_called()
    assert launcher.popen.call_args.args == (["/mock/node", str(launcher.build)],)
    frontend_environment = launcher.popen.call_args.kwargs["env"]
    assert frontend_environment["JW_LANGGRAPH_DEV_PORT"] == "16174"
    assert frontend_environment["JW_WORKSPACE_DIR"] == str(workspace)
    assert frontend_environment["PORT"] == "14716"
    launcher.node_binary.assert_called_once_with()
    launcher.build.exists.assert_called_once_with()


def test_run_webui_explicit_workspace_beats_config(launcher, tmp_path):
    workspace = tmp_path / "explicit-workspace"

    webui_mod.run_webui(launcher.config, workspace_dir=str(workspace))

    launcher.start_backend.assert_called_once_with(workspace_dir=workspace, port=16174)
    assert launcher.popen.call_args.kwargs["env"]["JW_WORKSPACE_DIR"] == str(workspace)


def test_run_webui_reuses_codex_for_same_resolved_workspace(launcher):
    workspace = Path(launcher.config.default_workdir)
    launcher.port_occupied.side_effect = [True, False]
    launcher.runtime_info.return_value = {
        "runtime": "codex",
        "workspaceDir": str(workspace / "nested" / ".."),
    }

    webui_mod.run_webui(launcher.config)

    launcher.runtime_info.assert_called_once_with(port=16174)
    launcher.start_backend.assert_not_called()
    launcher.popen.assert_called_once()
    launcher.stop_backend.assert_not_called()
    launcher.register.assert_called_once_with(
        launcher.stop_frontend, launcher.frontend_process
    )
    launcher.stop_frontend.assert_called_once_with(launcher.frontend_process)


def test_run_webui_rejects_codex_for_different_workspace(launcher, tmp_path):
    launcher.port_occupied.return_value = True
    launcher.runtime_info.return_value = {
        "runtime": "codex",
        "workspaceDir": str(tmp_path / "different-workspace"),
    }

    with pytest.raises(typer.Exit) as exc:
        webui_mod.run_webui(launcher.config)

    assert exc.value.exit_code == 1
    launcher.start_backend.assert_not_called()
    launcher.stop_backend.assert_not_called()
    launcher.popen.assert_not_called()
    launcher.register.assert_not_called()
    assert any(
        "different workspace" in str(invocation.args[0])
        for invocation in launcher.console.print.call_args_list
    )


def test_run_webui_rejects_foreign_backend_port(launcher):
    launcher.port_occupied.return_value = True
    launcher.runtime_info.return_value = None

    with pytest.raises(typer.Exit) as exc:
        webui_mod.run_webui(launcher.config)

    assert exc.value.exit_code == 1
    launcher.runtime_info.assert_called_once_with(port=16174)
    launcher.start_backend.assert_not_called()
    launcher.stop_backend.assert_not_called()
    launcher.popen.assert_not_called()
    launcher.register.assert_not_called()
    assert any(
        "occupied by another process" in str(invocation.args[0])
        for invocation in launcher.console.print.call_args_list
    )


def test_run_webui_registers_owned_backend_cleanup_and_stops_frontend(launcher):
    webui_mod.run_webui(launcher.config)

    assert launcher.register.call_args_list == [
        call(launcher.stop_backend, launcher.backend_process),
        call(launcher.stop_frontend, launcher.frontend_process),
    ]
    launcher.stop_frontend.assert_called_once_with(launcher.frontend_process)
    backend_cleanup = launcher.register.call_args_list[0]
    callback, process = backend_cleanup.args
    callback(process)
    launcher.stop_backend.assert_called_once_with(launcher.backend_process)
    assert launcher.set_signal.call_args_list[-2:] == [
        call(signal.SIGINT, launcher.signal_handler),
        call(signal.SIGTERM, launcher.signal_handler),
    ]


def test_run_webui_exits_when_frontend_process_exits(launcher):
    launcher.frontend_process.poll.return_value = 0

    webui_mod.run_webui(launcher.config)

    launcher.frontend_process.poll.assert_called_once_with()
    launcher.event.wait.assert_not_called()
    launcher.stop_frontend.assert_called_once_with(launcher.frontend_process)


def test_run_webui_keyboard_interrupt_cleans_up_frontend(launcher):
    launcher.event.wait.side_effect = KeyboardInterrupt

    webui_mod.run_webui(launcher.config)

    launcher.event.set.assert_called_once_with()
    launcher.stop_frontend.assert_called_once_with(launcher.frontend_process)


def test_run_webui_sigterm_handler_sets_shutdown_event(launcher):
    webui_mod.run_webui(launcher.config)
    handlers = dict(
        invocation.args for invocation in launcher.set_signal.call_args_list[:2]
    )

    handlers[signal.SIGTERM](signal.SIGTERM, None)

    launcher.event.set.assert_called_once_with()


@pytest.mark.parametrize("missing", ["node", "build"])
def test_run_webui_checks_frontend_prerequisites_before_start(launcher, missing):
    if missing == "node":
        launcher.node_binary.return_value = None
    else:
        launcher.build.exists.return_value = False

    with pytest.raises(typer.Exit) as exc:
        webui_mod.run_webui(launcher.config)

    assert exc.value.exit_code == 1
    launcher.port_occupied.assert_not_called()
    launcher.start_backend.assert_not_called()
    launcher.popen.assert_not_called()


@pytest.mark.parametrize(
    ("backend_port", "webui_port"),
    [(0, 14716), (65536, 14716), (16174, 0), (16174, 65536), (16174, 16174)],
)
def test_run_webui_rejects_invalid_or_shared_ports(launcher, backend_port, webui_port):
    launcher.config.langgraph_dev_port = backend_port
    launcher.config.webui_port = webui_port

    with pytest.raises(typer.Exit) as exc:
        webui_mod.run_webui(launcher.config)

    assert exc.value.exit_code == 1
    launcher.start_backend.assert_not_called()
    launcher.port_occupied.assert_not_called()
    launcher.popen.assert_not_called()


def test_run_webui_backend_startup_failure_prevents_frontend_launch(launcher):
    launcher.start_backend.side_effect = RuntimeError("fake startup failure")

    with pytest.raises(typer.Exit) as exc:
        webui_mod.run_webui(launcher.config)

    assert exc.value.exit_code == 1
    launcher.popen.assert_not_called()
    launcher.register.assert_not_called()


def test_run_webui_frontend_environment_scrubs_secrets(launcher, monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-placeholder")
    monkeypatch.setenv("CUSTOM_TOKEN", "test-placeholder")
    monkeypatch.setenv("JW_SAFE_SETTING", "kept")

    webui_mod.run_webui(launcher.config)

    environment = launcher.popen.call_args.kwargs["env"]
    assert "OPENAI_API_KEY" not in environment
    assert "CUSTOM_TOKEN" not in environment
    assert environment["JW_SAFE_SETTING"] == "kept"
