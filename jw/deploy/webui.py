"""Launch the Codex runtime and local WebUI together."""

from __future__ import annotations

import atexit
import os
import signal
import subprocess
import threading
from pathlib import Path
from typing import Any

import typer  # type: ignore[import-untyped]
from rich.panel import Panel
from rich.text import Text

from .. import runtime_layout
from ..stream.console import console

# Front-end entrypoint. A source checkout falls back to the repository's
# webui/dist; the desktop supervisor sets JW_WEBUI_DIST to the packaged build.
_WEBUI_DIST = runtime_layout.webui_dist_file()
_DEFAULT_WEBUI_PORT = 4716


def run_webui(config: Any, workspace_dir: str | None = None) -> None:
    """Start the deploy-style backend + the WebUI front-end, then block.

    Args:
        config: Effective ``JWConfig`` (already env-applied upstream,
            but re-applied here so this is safe to call standalone).
        workspace_dir: Resolved workspace path; falls back to
            ``config.default_workdir`` then cwd.

    Blocks until Ctrl+C / SIGTERM, or until the front-end process exits, then
    tears down both subprocesses. Never returns a value.
    """
    from ..config import apply_config_to_env
    from ..codex_runtime.host import (
        _port_occupied,
        codex_runtime_info,
        runtime_host_paths,
        start_codex_runtime_server,
        stop_codex_runtime_server,
    )

    apply_config_to_env(config)

    # Resolve workspace (CLI-resolved value > config.default_workdir > cwd).
    if workspace_dir:
        ws = os.path.abspath(os.path.expanduser(workspace_dir))
    elif getattr(config, "default_workdir", ""):
        ws = os.path.abspath(os.path.expanduser(config.default_workdir))
    else:
        ws = os.getcwd()
    os.makedirs(ws, exist_ok=True)

    # Resolve the backend and local Next.js server ports.
    backend_port = int(getattr(config, "langgraph_dev_port", 6174))
    webui_port = int(getattr(config, "webui_port", _DEFAULT_WEBUI_PORT))
    for label, p in (("backend", backend_port), ("WebUI", webui_port)):
        if not (1 <= p <= 65535):
            console.print(
                f"[red]Invalid {label} port {p}. Use an integer in [1, 65535].[/red]"
            )
            raise typer.Exit(1)
    if webui_port == backend_port:
        # Same port → the backend would claim it first and the WebUI server would
        # fail to bind. Catch it here with a clear message instead of a cryptic error.
        console.print(
            f"[red]WebUI port and backend port must differ "
            f"(both are {webui_port}).[/red]"
        )
        console.print(
            "[dim]Change one with [bold]jw config set webui_port <port>[/bold].[/dim]"
        )
        raise typer.Exit(1)

    # 3. Pre-flight the local front-end build and Node toolchain BEFORE starting
    # the server, so missing prerequisites fail fast with actionable guidance.
    node = runtime_layout.node_binary()
    if not node:
        console.print(
            Panel(
                Text.from_markup(
                    "[bold]Node.js was not found.[/bold]\n\n"
                    "The WebUI front-end is served from the local build at\n"
                    f"[cyan]{_shorten(str(_WEBUI_DIST))}[/cyan]\n\n"
                    "In a source checkout, install [bold]Node.js 24 LTS[/bold], run "
                    "[bold]npm run build[/bold] in the repository's webui directory, "
                    "then re-run [bold]jw[/bold] — or switch UI modes with "
                    "[bold]jw config set ui_backend tui[/bold].\n"
                    "In a desktop installation this means the bundled runtime is "
                    "incomplete; reinstall the app."
                ),
                title="[bold red]WebUI unavailable[/bold red]",
                border_style="red",
            )
        )
        raise typer.Exit(1)

    if not _WEBUI_DIST.exists():
        console.print(
            Panel(
                Text.from_markup(
                    "[bold]Local WebUI build not found.[/bold]\n\n"
                    f"Expected: [cyan]{_shorten(str(_WEBUI_DIST))}[/cyan]\n\n"
                    "Run [bold]npm install && npm run build[/bold] in the "
                    "repository's webui directory, then re-run [bold]jw[/bold]."
                ),
                title="[bold red]WebUI build missing[/bold red]",
                border_style="red",
            )
        )
        raise typer.Exit(1)

    # Reuse an existing runtime for this workspace or start a fresh one.
    started_proc = None
    if _port_occupied(backend_port):
        info = codex_runtime_info(port=backend_port)
        if info is not None:
            workspace = info.get("workspaceDir")
            if (
                isinstance(workspace, str)
                and Path(workspace).resolve() != Path(ws).resolve()
            ):
                console.print(
                    f"[red]Port {backend_port} is already serving a Codex runtime "
                    f"for a different workspace "
                    f"({_shorten(workspace)}).[/red]"
                )
                console.print(
                    f"[dim]Stop that jw session, or launch from that "
                    f"workspace ([bold]--workdir {workspace}[/bold])."
                    f"[/dim]"
                )
                raise typer.Exit(1)
            console.print(
                f"[green]✓[/green] Reusing Codex runtime already serving "
                f"port {backend_port}"
            )
        else:
            console.print(
                f"[red]Port {backend_port} is occupied by another process.[/red]"
            )
            console.print(
                f"[dim]Free it (lsof -i :{backend_port}) or change it with "
                f"[bold]jw config set langgraph_dev_port <port>[/bold].[/dim]"
            )
            raise typer.Exit(1)
    else:
        try:
            with console.status(
                "[dim]Starting Codex runtime...[/dim]",
                spinner="dots",
            ):
                started_proc = start_codex_runtime_server(
                    workspace_dir=Path(ws),
                    port=backend_port,
                )
            atexit.register(stop_codex_runtime_server, started_proc)
        except Exception as exc:
            console.print(f"[red]Codex runtime startup failed:[/red] {exc}")
            raise typer.Exit(1) from exc
        console.print("[green]✓[/green] Codex runtime ready")

    if _port_occupied(webui_port):
        console.print(
            f"[yellow]⚠ Port {webui_port} is already in use; the WebUI server "
            f"may fail to start. Change it with "
            f"[bold]jw config set webui_port <port>[/bold].[/yellow]"
        )

    # 5. Launch the front-end from the local build in its own process group so
    # the node → next server subtree tears down cleanly on shutdown. stdio is
    # inherited so it all shows in THIS terminal. JW_LANGGRAPH_DEV_PORT
    # lets the UI's config prefill point at our backend automatically. Secrets
    # are scrubbed — the browser UI never needs LLM provider API keys.
    webui_env = _scrubbed_env(
        {
            "JW_LANGGRAPH_DEV_PORT": str(backend_port),
            # Keep the Next.js workspace APIs pinned to the same explicit
            # project root as the backend. The sidecar remains the primary
            # live-process check; this is its documented fallback.
            "JW_WORKSPACE_DIR": ws,
            "PORT": str(webui_port),
        }
    )
    console.print(
        Panel(
            Text.from_markup(
                f"[bold]Backend:[/bold]  http://localhost:{backend_port}  "
                f"[dim](Codex runtime — Assistant: 金乌)[/dim]\n"
                f"[bold]WebUI:[/bold]    http://localhost:{webui_port}  "
                f"[dim](opens in your browser)[/dim]\n"
                f"[bold]Build:[/bold]    {_shorten(str(_WEBUI_DIST))}\n"
                f"[bold]Logs:[/bold]     {_shorten(str(runtime_host_paths()['log']))}\n\n"
                f"[dim]Serving local 金乌 WebUI build…  Press Ctrl+C to stop.[/dim]"
            ),
            title="[bold green]✓ 金乌 WebUI[/bold green]",
            border_style="green",
        )
    )

    popen_kwargs: dict[str, Any] = {"env": webui_env}
    if os.name == "posix":
        popen_kwargs["start_new_session"] = True
    elif os.name == "nt":
        # New process group so the node → next subtree can be killed as a
        # unit by taskkill /T in _stop_webui.
        popen_kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    try:
        webui_proc = subprocess.Popen(
            [node, str(_WEBUI_DIST)],
            **popen_kwargs,
        )
    except Exception as exc:
        console.print(f"[red]Failed to launch local WebUI build:[/red] {exc}")
        raise typer.Exit(1) from exc
    atexit.register(_stop_webui, webui_proc)

    # 6. Block on signal — same dual-gate as `jw deploy` (threading.Event +
    # explicit SIGINT/SIGTERM handlers). Also exit if the front-end dies on its
    # own (e.g. the user closes it), so we don't leave the backend orphaned.
    shutdown_event = threading.Event()

    def _handle_shutdown(signum: int, _frame: Any) -> None:
        shutdown_event.set()
        if signum == signal.SIGINT:
            signal.default_int_handler(signum, _frame)

    _orig_sigint = signal.signal(signal.SIGINT, _handle_shutdown)
    _orig_sigterm = signal.signal(signal.SIGTERM, _handle_shutdown)

    try:
        while not shutdown_event.is_set():
            if webui_proc.poll() is not None:
                console.print("\n[dim]WebUI server exited.[/dim]")
                break
            shutdown_event.wait(timeout=0.5)
    except KeyboardInterrupt:
        shutdown_event.set()
    finally:
        signal.signal(signal.SIGINT, _orig_sigint)
        signal.signal(signal.SIGTERM, _orig_sigterm)
        _stop_webui(webui_proc)
        # stop_codex_runtime_server (if we started it) runs via atexit during
        # interpreter shutdown — don't claim "Stopped." before that fires.
        console.print(
            "\n[dim]Shutting down (background cleanup may take a few seconds)...[/dim]"
        )


def _stop_webui(proc: subprocess.Popen) -> None:
    """Terminate the WebUI process tree (idempotent)."""
    if proc.poll() is not None:
        return
    try:
        if os.name == "posix":
            os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
        elif os.name == "nt":
            # taskkill /T terminates the whole child tree (node + next server).
            subprocess.run(
                ["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        else:
            proc.terminate()
        proc.wait(timeout=5)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


def _scrubbed_env(extra: dict[str, str]) -> dict[str, str]:
    """Inherit the parent environment minus secrets, then apply ``extra``.

    The WebUI is a browser client that only talks to the local backend
    — it has no use for LLM provider API keys. Stripping credential-bearing
    variables keeps them out of the local front-end build process and runtime
    environment (defence-in-depth).
    Names are matched loosely (``*_KEY`` / ``*API_KEY*`` / ``*TOKEN*`` /
    ``*SECRET*`` / ``*PASSWORD*``); node/npm essentials (PATH, HOME, NODE_*,
    npm_*, proxies, CA certs) carry none of these and pass through untouched.
    """
    secret_hints = ("API_KEY", "TOKEN", "SECRET", "PASSWORD")
    env = {
        k: v
        for k, v in os.environ.items()
        if not (
            k.upper().endswith("_KEY")
            or any(hint in k.upper() for hint in secret_hints)
        )
    }
    env.update(extra)
    return env


def _shorten(path: str) -> str:
    """Replace ``$HOME`` prefix with ``~`` for compact display."""
    home = os.path.expanduser("~")
    if path.startswith(home):
        return "~" + path[len(home) :]
    return path
