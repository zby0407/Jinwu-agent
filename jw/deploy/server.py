"""``jw deploy`` — start the standalone Codex runtime server."""

from __future__ import annotations

import atexit
import os
import re
import shutil
import signal
import subprocess
import threading
import time
from contextlib import ExitStack
from pathlib import Path
from typing import Any

import typer  # type: ignore[import-untyped]
from rich.panel import Panel
from rich.text import Text

from ..cli._app import app
from ..stream.console import console


@app.command()
def deploy(
    workdir: str | None = typer.Option(
        None,
        "--workdir",
        help="Workspace directory (default: config.default_workdir or cwd)",
    ),
    port: int | None = typer.Option(
        None,
        "--port",
        help="Backend port (default: config.langgraph_dev_port = 6174)",
    ),
    tunnel: bool = typer.Option(
        False,
        "--tunnel",
        help="Expose the server over a public Cloudflare tunnel (no auth — "
        "anyone with the URL can drive the agent; trusted use only)",
    ),
    debug: bool = typer.Option(
        False,
        "--debug",
        help="Enable debug logging",
    ),
):
    """Deploy the JW Codex runtime server. Press Ctrl+C to stop."""
    from ..config import apply_config_to_env, get_effective_config
    from ..codex_runtime.host import (
        _port_occupied,
        is_codex_runtime_running,
        runtime_host_paths,
        start_codex_runtime_server,
        stop_codex_runtime_server,
    )

    cli_overrides: dict[str, Any] = {}
    if debug:
        cli_overrides["log_level"] = "DEBUG"
    config = get_effective_config(cli_overrides)
    if debug:
        os.environ["JW_LOG_LEVEL"] = "DEBUG"
        from ..cli.commands import _configure_logging

        _configure_logging()
    apply_config_to_env(config)
    cloudflared = None
    if tunnel:
        cloudflared = shutil.which("cloudflared")
        if cloudflared is None:
            console.print(
                "[red]--tunnel requires cloudflared on PATH. "
                "Install cloudflared, then retry.[/red]"
            )
            raise typer.Exit(1)

    # 2. Resolve workspace (CLI > config.default_workdir > cwd)
    if workdir:
        ws = os.path.abspath(os.path.expanduser(workdir))
    elif config.default_workdir:
        ws = os.path.abspath(os.path.expanduser(config.default_workdir))
    else:
        ws = os.getcwd()
    os.makedirs(ws, exist_ok=True)

    effective_port = (
        int(getattr(config, "langgraph_dev_port", 6174)) if port is None else port
    )
    if not (1 <= effective_port <= 65535):
        console.print(
            f"[red]Invalid port {effective_port}. Use an integer in [1, 65535].[/red]"
        )
        raise typer.Exit(1)

    if _port_occupied(effective_port):
        if is_codex_runtime_running(port=effective_port):
            console.print(
                f"[red]Port {effective_port} is already serving a Codex runtime "
                f"instance.[/red]"
            )
            console.print(
                "[dim]Stop the existing jw/serve session first, or use "
                "[bold]--port[/bold] to deploy on a different port.[/dim]"
            )
        else:
            console.print(
                f"[red]Port {effective_port} is occupied by another process.[/red]"
            )
            console.print(
                f"[dim]Run [bold]lsof -i :{effective_port}[/bold] to inspect, "
                f"or use [bold]--port[/bold] to pick a different port.[/dim]"
            )
        raise typer.Exit(1)

    # 5. Startup banner
    _auth_label = _describe_auth(config)
    console.print(
        Panel(
            Text.from_markup(
                f"[bold]Workspace:[/bold] {_shorten(ws)}\n"
                f"[bold]Port:[/bold]      {effective_port}\n"
                f"[bold]Auth:[/bold]      {_auth_label}"
            ),
            title="[bold cyan]JW Deploy[/bold cyan]",
            border_style="cyan",
        )
    )
    if config.dangerous_mode:
        from ..cli._constants import (
            DANGEROUS_BANNER_LABEL,
            DANGEROUS_BANNER_MESSAGE,
        )

        console.print(
            f"[bold white on red] ⚠ {DANGEROUS_BANNER_LABEL} [/bold white on red] "
            f"[bold red]{DANGEROUS_BANNER_MESSAGE}[/bold red]"
        )

    if tunnel:
        console.print(
            "[bold white on red] ⚠ PUBLIC TUNNEL [/bold white on red] "
            "[bold red]Public URL, no auth — share only with people you "
            "trust.[/bold red]"
        )

    shutdown_event = threading.Event()
    startup_complete = False

    def _handle_shutdown(signum: int, _frame: Any) -> None:
        shutdown_event.set()
        if signum == signal.SIGINT or not startup_complete:
            signal.default_int_handler(signum, _frame)

    with ExitStack() as cleanup:
        orig_sigint = signal.signal(signal.SIGINT, _handle_shutdown)
        cleanup.callback(signal.signal, signal.SIGINT, orig_sigint)
        orig_sigterm = signal.signal(signal.SIGTERM, _handle_shutdown)
        cleanup.callback(signal.signal, signal.SIGTERM, orig_sigterm)

        if config.anthropic_auth_mode == "oauth" or config.openai_auth_mode == "oauth":
            try:
                from ..ccproxy_manager import maybe_start_ccproxy, stop_ccproxy

                with console.status(
                    "[dim]Starting ccproxy (OAuth proxy)...[/dim]", spinner="dots"
                ):
                    ccproxy_proc = maybe_start_ccproxy(config)
                if ccproxy_proc:
                    atexit.register(stop_ccproxy, ccproxy_proc)
                    cleanup.callback(atexit.unregister, stop_ccproxy)
                    cleanup.callback(stop_ccproxy, ccproxy_proc)
                    console.print("[green]✓[/green] ccproxy started")
            except RuntimeError as exc:
                console.print(f"[red]ccproxy startup failed:[/red] {exc}")
                raise typer.Exit(1) from exc

        try:
            with console.status(
                "[dim]Starting Codex runtime server...[/dim]", spinner="dots"
            ):
                proc = start_codex_runtime_server(
                    workspace_dir=Path(ws), port=effective_port
                )
            atexit.register(stop_codex_runtime_server, proc)
            cleanup.callback(atexit.unregister, stop_codex_runtime_server)
            cleanup.callback(stop_codex_runtime_server, proc)
        except Exception as exc:
            console.print(f"[red]Codex runtime startup failed:[/red] {exc}")
            raise typer.Exit(1) from exc
        console.print("[green]✓[/green] Codex runtime ready")

        log_path = runtime_host_paths()["log"]
        public_url = None
        tunnel_log_line = ""
        if cloudflared:
            tunnel_log = log_path.with_name(f"cloudflared_{effective_port}.log")
            try:
                with console.status(
                    "[dim]Waiting for Cloudflare tunnel URL...[/dim]", spinner="dots"
                ):
                    tunnel_proc, public_url = _start_cloudflare_tunnel(
                        cloudflared, effective_port, tunnel_log
                    )
                atexit.register(_stop_cloudflare_tunnel, tunnel_proc)
                cleanup.callback(atexit.unregister, _stop_cloudflare_tunnel)
                cleanup.callback(_stop_cloudflare_tunnel, tunnel_proc)
            except Exception as exc:
                console.print(f"[red]Cloudflare tunnel startup failed:[/red] {exc}")
                raise typer.Exit(1) from exc
            tunnel_log_hint = _shorten(str(tunnel_log))
            tunnel_log_line = f"[bold]Tunnel logs:[/bold]  {tunnel_log_hint}\n"
            if public_url:
                console.print("[green]✓[/green] tunnel up")
            else:
                console.print(
                    "[yellow]⚠ Tunnel URL not detected within the wait window. "
                    f"Check the log ({tunnel_log_hint}) for a "
                    "trycloudflare.com URL.[/yellow]"
                )

        public_line = f"[bold]Public URL:[/bold]   {public_url}\n" if public_url else ""
        console.print(
            Panel(
                Text.from_markup(
                    f"[bold]Endpoint:[/bold]     "
                    f"http://localhost:{effective_port}\n"
                    f"{public_line}"
                    f"[bold]Connect via:[/bold]  JW WebUI / Codex runtime API\n"
                    f"[bold]Logs:[/bold]         {_shorten(str(log_path))}\n"
                    f"{tunnel_log_line}\n"
                    f"[dim]Press Ctrl+C to stop.[/dim]"
                ),
                title="[bold green]✓ Ready[/bold green]",
                border_style="green",
            )
        )

        startup_complete = True
        try:
            while not shutdown_event.is_set():
                shutdown_event.wait(timeout=0.5)
        except KeyboardInterrupt:
            shutdown_event.set()
        finally:
            console.print(
                "\n[dim]Shutting down (background cleanup may take a few seconds)...[/dim]"
            )


def _start_cloudflare_tunnel(
    executable: str,
    port: int,
    log_path: Path,
    timeout: float = 35.0,
    poll_interval: float = 0.5,
) -> tuple[subprocess.Popen[bytes], str | None]:
    """Start a local cloudflared quick tunnel and wait for its public URL."""
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("wb") as log_handle:
        proc = subprocess.Popen(
            [
                executable,
                "tunnel",
                "--url",
                f"http://127.0.0.1:{port}",
                "--no-autoupdate",
            ],
            stdin=subprocess.DEVNULL,
            stdout=log_handle,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
    try:
        deadline = time.monotonic() + timeout
        while True:
            if proc.poll() is not None:
                raise RuntimeError(
                    f"cloudflared exited with code {proc.returncode}. Check {log_path}"
                )
            output = log_path.read_text(encoding="utf-8", errors="replace")
            match = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com\b", output)
            if match:
                return proc, match.group(0)
            if time.monotonic() >= deadline:
                return proc, None
            time.sleep(poll_interval)
    except BaseException:
        _stop_cloudflare_tunnel(proc)
        raise


def _stop_cloudflare_tunnel(proc: subprocess.Popen[bytes]) -> None:
    """Stop and reap the cloudflared child owned by this deploy invocation."""
    if proc.poll() is not None:
        return
    try:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
    except ProcessLookupError:
        pass


def _describe_auth(config: Any) -> str:
    """Render a one-line auth summary for the startup banner."""
    anth = getattr(config, "anthropic_auth_mode", "api_key")
    oai = getattr(config, "openai_auth_mode", "api_key")
    if anth == "oauth" and oai == "oauth":
        return "OAuth (Anthropic + OpenAI via ccproxy)"
    if anth == "oauth":
        return "OAuth (Anthropic via ccproxy) + API key (OpenAI)"
    if oai == "oauth":
        return "API key (Anthropic) + OAuth (OpenAI via ccproxy)"
    return "API key"


def _shorten(path: str) -> str:
    """Replace ``$HOME`` prefix with ``~`` for compact display."""
    home = os.path.expanduser("~")
    if path.startswith(home):
        return "~" + path[len(home) :]
    return path
