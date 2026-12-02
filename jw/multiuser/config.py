"""Gateway configuration, entirely environment-driven."""

from __future__ import annotations

import os
import sys
from dataclasses import dataclass
from pathlib import Path


def _env(key: str, default: str = "") -> str:
    return os.environ.get(key, default).strip()


def _env_int(key: str, default: int) -> int:
    raw = _env(key)
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError:
        return default


@dataclass
class GatewayConfig:
    """Static configuration for one gateway process."""

    # Public bind address of the gateway itself.
    host: str = "127.0.0.1"
    port: int = 8080

    # Gateway state: user data roots, registry, session secret.
    state_dir: Path = Path.home() / ".jw-gateway"

    # External OIDC provider (Rauthy). The issuer must serve a standard
    # ``/.well-known/openid-configuration`` discovery document.
    oidc_issuer: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = ""
    # PEM CA bundle for providers on a private/self-signed CA (lab deployments).
    oidc_ca_bundle: str = ""

    # Public origin browsers use to reach the gateway, e.g.
    # ``https://jw.lab.example.com``. When empty, the origin is derived from
    # the incoming request's Host header (fine behind a plain port binding,
    # wrong behind path-rewriting proxies).
    public_origin: str = ""

    # How long a login session stays valid, seconds.
    session_ttl: int = 12 * 3600

    # Shut down a user's processes after this many seconds without activity.
    idle_timeout: int = 1800

    # First port of the user-process allocation range. Each user gets three
    # loopback ports: agent runtime, webui server, codex app-server.
    port_start: int = 16400
    port_end: int = 20400

    # Python executable used to spawn agent runtimes.
    python_executable: str = sys.executable

    # Directory of the built webui standalone server (contains server.js).
    webui_dist: str = ""

    # Node executable for the webui server.
    node_executable: str = "node"

    # Optional shared codex binary so per-user runtimes do not each bootstrap
    # a ~300MB private copy.
    shared_codex_binary: str = ""

    # Developer mode: no OIDC, a single implicit test user. Enabled via
    # JW_GW_DEV_MODE=1 (JW_GW_AUTH_DISABLED is kept as a legacy alias).
    # NEVER use on a networked deployment — anyone who can reach the gateway
    # is silently treated as the test user.
    auth_disabled: bool = False
    dev_user_name: str = "开发测试用户"
    dev_user_email: str = "dev@localhost"

    @property
    def users_root(self) -> Path:
        return self.state_dir / "users"

    @property
    def registry_path(self) -> Path:
        return self.state_dir / "registry.json"

    @property
    def session_secret_path(self) -> Path:
        return self.state_dir / "session-secret"

    def oidc_configured(self) -> bool:
        return bool(
            self.oidc_issuer and self.oidc_client_id and self.oidc_client_secret
        )


def load_gateway_config() -> GatewayConfig:
    config = GatewayConfig(
        host=_env("JW_GW_HOST", "127.0.0.1"),
        port=_env_int("JW_GW_PORT", 8080),
        state_dir=Path(
            _env("JW_GW_STATE_DIR", str(Path.home() / ".jw-gateway"))
        ).expanduser(),
        oidc_issuer=_env("JW_GW_OIDC_ISSUER").rstrip("/"),
        oidc_client_id=_env("JW_GW_OIDC_CLIENT_ID"),
        oidc_client_secret=_env("JW_GW_OIDC_CLIENT_SECRET"),
        oidc_ca_bundle=_env("JW_GW_OIDC_CA_BUNDLE"),
        public_origin=_env("JW_GW_PUBLIC_ORIGIN").rstrip("/"),
        session_ttl=_env_int("JW_GW_SESSION_TTL", 12 * 3600),
        idle_timeout=_env_int("JW_GW_IDLE_TIMEOUT", 1800),
        port_start=_env_int("JW_GW_PORT_START", 16400),
        port_end=_env_int("JW_GW_PORT_END", 20400),
        python_executable=_env("JW_GW_PYTHON", sys.executable),
        webui_dist=_env("JW_GW_WEBUI_DIST"),
        node_executable=_env("JW_GW_NODE", "node"),
        shared_codex_binary=_env("JW_GW_SHARED_CODEX_BINARY"),
        auth_disabled=(
            _env("JW_GW_DEV_MODE") in {"1", "true", "yes"}
            or _env("JW_GW_AUTH_DISABLED") in {"1", "true", "yes"}
        ),
        dev_user_name=_env("JW_GW_DEV_USER_NAME", "开发测试用户"),
        dev_user_email=_env("JW_GW_DEV_USER_EMAIL", "dev@localhost"),
    )
    return config
