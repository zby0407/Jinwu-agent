"""JW multi-user gateway — ASGI application and entry point.

Routing model (single catchall, ordered):

1. ``/auth/*``        — login/logout/callback/session endpoints, owned here
2. ``/api/jw-config`` — gateway-owned webui bootstrap information
3. ``/gw/*``          — gateway introspection (authenticated)
4. ``/be/*``          — reverse-proxied to the user's agent runtime
5. everything else    — reverse-proxied to the user's webui server

Every non-auth path requires a valid session cookie. Navigations (HTML) are
redirected to the login flow; API-style requests get a plain 401 so the
webui can send the browser to ``/auth/login`` itself.
"""

from __future__ import annotations

import argparse
import logging
import os
import time
from typing import Any
from urllib.parse import quote

import uvicorn
from starlette.requests import Request
from starlette.responses import (
    JSONResponse,
    PlainTextResponse,
    RedirectResponse,
    Response,
)
from starlette.types import Receive, Scope, Send

from jw.multiuser.config import GatewayConfig, load_gateway_config
from jw.multiuser.oidc import (
    OIDCClient,
    OIDCError,
    new_nonce,
    new_pkce_verifier,
    new_state,
    pkce_challenge,
)
from jw.multiuser.proxy import close_client, proxy_request
from jw.multiuser.sessions import (
    SessionSigner,
    build_session,
    load_or_create_secret,
    read_session,
)
from jw.multiuser.supervisor import UserRuntime, UserSupervisor

logger = logging.getLogger(__name__)

SESSION_COOKIE = "jw_session"
OIDC_COOKIE = "jw_oidc_txn"


def _dev_user(config: GatewayConfig) -> dict[str, str]:
    return {
        "sub": "dev-local",
        "email": config.dev_user_email,
        "name": config.dev_user_name,
    }


def _is_navigation(request: Request) -> bool:
    accept = request.headers.get("accept", "")
    sec_dest = request.headers.get("sec-fetch-dest", "")
    return "text/html" in accept and sec_dest in {"", "document"}


def _cookie_secure(config: GatewayConfig) -> bool:
    return config.public_origin.startswith("https://")


class Gateway:
    def __init__(self, config: GatewayConfig):
        self.config = config
        config.state_dir.mkdir(parents=True, exist_ok=True)
        self.signer = SessionSigner(load_or_create_secret(config.session_secret_path))
        self.supervisor = UserSupervisor(config)
        self.supervisor.load_registry()
        self.oidc: OIDCClient | None = None
        if config.oidc_configured():
            self.oidc = OIDCClient(
                config.oidc_issuer,
                config.oidc_client_id,
                config.oidc_client_secret,
                ca_bundle=config.oidc_ca_bundle,
            )
        self._started = False

    # ------------------------------------------------------------------
    # Lifecycle
    # ------------------------------------------------------------------
    def startup(self) -> None:
        if self._started:
            return
        self._started = True
        self.supervisor.reconcile_orphans()
        self.supervisor.start_reaper()

    async def shutdown(self) -> None:
        await self.supervisor.shutdown()
        await close_client()

    # ------------------------------------------------------------------
    # Auth helpers
    # ------------------------------------------------------------------
    def public_origin(self, request: Request) -> str:
        if self.config.public_origin:
            return self.config.public_origin
        proto = request.headers.get("x-forwarded-proto", request.url.scheme)
        host = request.headers.get(
            "x-forwarded-host", request.headers.get("host", "localhost")
        )
        return f"{proto}://{host}"

    def current_session(self, request: Request) -> dict[str, Any] | None:
        if self.config.auth_disabled:
            return {**_dev_user(self.config), "iat": 0, "exp": time.time() + 3600}
        cookie = request.cookies.get(SESSION_COOKIE, "")
        return read_session(self.signer, cookie)

    def _set_session_cookie(self, response: Response, value: str, max_age: int) -> None:
        response.set_cookie(
            SESSION_COOKIE,
            value,
            max_age=max_age,
            httponly=True,
            samesite="lax",
            secure=_cookie_secure(self.config),
            path="/",
        )

    # ------------------------------------------------------------------
    # /auth/* endpoints
    # ------------------------------------------------------------------
    async def auth_login(self, request: Request) -> Response:
        if self.config.auth_disabled:
            return RedirectResponse("/", status_code=303)
        if self.oidc is None:
            return PlainTextResponse(
                "OIDC provider is not configured on this gateway.", status_code=500
            )
        next_path = request.query_params.get("next", "/")
        if not next_path.startswith("/") or next_path.startswith("//"):
            next_path = "/"
        state = new_state()
        nonce = new_nonce()
        verifier = new_pkce_verifier()
        origin = self.public_origin(request)
        redirect_uri = f"{origin}/auth/callback"
        try:
            url = await self.oidc.authorization_url(
                redirect_uri=redirect_uri,
                state=state,
                nonce=nonce,
                code_challenge=pkce_challenge(verifier),
            )
        except OIDCError as exc:
            return PlainTextResponse(f"identity provider error: {exc}", status_code=502)
        response = RedirectResponse(url, status_code=303)
        txn = self.signer.encode(
            {
                "state": state,
                "nonce": nonce,
                "verifier": verifier,
                "next": next_path,
                "exp": time.time() + 600,
            }
        )
        response.set_cookie(
            OIDC_COOKIE,
            txn,
            max_age=600,
            httponly=True,
            samesite="lax",
            secure=_cookie_secure(self.config),
            path="/auth",
        )
        return response

    async def auth_callback(self, request: Request) -> Response:
        if self.oidc is None:
            return PlainTextResponse(
                "OIDC provider is not configured.", status_code=500
            )
        txn_cookie = request.cookies.get(OIDC_COOKIE, "")
        txn = self.signer.decode(txn_cookie)
        if not txn or txn.get("exp", 0) < time.time():
            return PlainTextResponse(
                "login transaction expired; please sign in again", status_code=400
            )
        error = request.query_params.get("error")
        if error:
            description = request.query_params.get("error_description", "")
            return PlainTextResponse(
                f"identity provider error: {error} {description}", status_code=400
            )
        code = request.query_params.get("code", "")
        state = request.query_params.get("state", "")
        if not code or not state or state != txn.get("state"):
            return PlainTextResponse("invalid login callback state", status_code=400)
        origin = self.public_origin(request)
        redirect_uri = f"{origin}/auth/callback"
        try:
            tokens = await self.oidc.exchange_code(
                code=code, redirect_uri=redirect_uri, code_verifier=txn["verifier"]
            )
            claims = await self.oidc.validate_id_token(
                tokens["id_token"], nonce=txn.get("nonce", "")
            )
        except OIDCError as exc:
            return PlainTextResponse(f"login failed: {exc}", status_code=401)
        sub = str(claims.get("sub") or "")
        if not sub:
            return PlainTextResponse(
                "identity provider did not return a subject", status_code=401
            )
        email = str(claims.get("email") or "")
        name = str(claims.get("name") or email or sub)
        session = build_session(
            self.signer,
            sub=sub,
            email=email,
            name=name,
            ttl=self.config.session_ttl,
            id_token=tokens["id_token"],
        )
        response = RedirectResponse(txn.get("next") or "/", status_code=303)
        self._set_session_cookie(response, session, self.config.session_ttl)
        response.delete_cookie(OIDC_COOKIE, path="/auth")
        # Persist the user in the registry immediately so the first proxied
        # request never has to write the registry inside the hot path.
        self.supervisor.get_or_create_user(sub=sub, email=email, name=name)
        logger.info("user logged in: %s (%s)", sub, email)
        return response

    async def auth_logout(self, request: Request) -> Response:
        if self.config.auth_disabled:
            return RedirectResponse("/", status_code=303)
        session = self.current_session(request)
        id_token = str((session or {}).get("idt") or "")
        end_session = None
        if self.oidc is not None and id_token:
            try:
                end_session = await self.oidc.end_session_url(
                    id_token=id_token,
                    post_logout_redirect=f"{self.public_origin(request)}/",
                )
            except OIDCError:
                end_session = None
        # Ending the provider's SSO session matters: with only a local logout
        # the very next login redirect would silently re-authenticate the
        # user, making logout appear broken.
        target = end_session or "/"
        response = RedirectResponse(target, status_code=303)
        response.delete_cookie(SESSION_COOKIE, path="/")
        return response

    async def auth_me(self, request: Request) -> Response:
        session = self.current_session(request)
        if session is None:
            return JSONResponse({"authenticated": False}, status_code=401)
        return JSONResponse(
            {
                "authenticated": True,
                "email": session.get("email", ""),
                "name": session.get("name", ""),
                "sub": session.get("sub", ""),
                "devMode": self.config.auth_disabled,
            },
            headers={"Cache-Control": "no-store"},
        )

    # ------------------------------------------------------------------
    # Gateway-owned utility endpoints
    # ------------------------------------------------------------------
    async def jw_config(self, request: Request) -> Response:
        # The webui reads this endpoint during boot. In gateway mode the
        # browser must talk to the same origin under /be (the runtime mount);
        # the frontend resolves the absolute URL from window.location.
        return JSONResponse(
            {
                "gatewayManaged": True,
                "deploymentUrl": "/be",
                "desktopManaged": False,
            },
            headers={"Cache-Control": "no-store"},
        )

    async def gw_status(self, request: Request) -> Response:
        return JSONResponse(
            {
                "status": "ok",
                "authDisabled": self.config.auth_disabled,
                "oidcIssuer": self.config.oidc_issuer or None,
                **self.supervisor.status(),
            },
            headers={"Cache-Control": "no-store"},
        )

    # ------------------------------------------------------------------
    # Proxy plumbing
    # ------------------------------------------------------------------
    async def ensure_user(self, session: dict[str, Any]) -> UserRuntime:
        live = await self.supervisor.ensure_running(
            sub=str(session["sub"]),
            email=str(session.get("email") or ""),
            name=str(session.get("name") or ""),
        )
        return live

    async def proxy_for_user(
        self,
        request: Request,
        live: UserRuntime,
        *,
        target_base: str,
        strip_prefix: str = "",
    ) -> Response:
        live.touch()
        live.active_requests += 1
        released = False

        def release() -> None:
            nonlocal released
            if not released:
                released = True
                live.active_requests -= 1
                live.touch()

        return await proxy_request(
            request,
            target_base=target_base,
            strip_prefix=strip_prefix,
            on_activity=live.touch,
            on_complete=release,
        )

    async def proxy_runtime(
        self, request: Request, session: dict[str, Any]
    ) -> Response:
        live = await self.ensure_user(session)
        port = live.record.ports["runtime"]
        fresh = live.runtime_proc is not None and live.runtime_proc.poll() is None
        if fresh:
            # Cold starts (first login, post-reap resurrection) need a few
            # seconds before uvicorn accepts connections.
            await self.supervisor.wait_for_port(port, "/ok", timeout=30)
        return await self.proxy_for_user(
            request, live, target_base=f"http://127.0.0.1:{port}", strip_prefix="/be"
        )

    async def proxy_webui(self, request: Request, session: dict[str, Any]) -> Response:
        if not self.config.webui_dist:
            return PlainTextResponse(
                "webui distribution is not configured on this gateway", status_code=503
            )
        live = await self.ensure_user(session)
        port = live.record.ports["webui"]
        await self.supervisor.wait_for_port(port, "/", timeout=20)
        return await self.proxy_for_user(
            request, live, target_base=f"http://127.0.0.1:{port}"
        )

    # ------------------------------------------------------------------
    # Master routing
    # ------------------------------------------------------------------
    async def handle(self, request: Request) -> Response:
        path = request.url.path

        if path == "/auth/login":
            return await self.auth_login(request)
        if path == "/auth/callback":
            return await self.auth_callback(request)
        if path == "/auth/logout":
            return await self.auth_logout(request)
        if path == "/auth/me":
            return await self.auth_me(request)

        session = self.current_session(request)
        if session is None:
            if _is_navigation(request):
                target = f"/auth/login?next={quote(path, safe='')}"
                return RedirectResponse(target, status_code=303)
            return JSONResponse({"error": "authentication required"}, status_code=401)

        if path == "/api/jw-config":
            return await self.jw_config(request)
        if path == "/gw/status":
            return await self.gw_status(request)
        if path.rstrip("/") == "/be/api/resource-monitor":
            return JSONResponse(
                {"status": "disabled"},
                status_code=403,
                headers={"Cache-Control": "no-store"},
            )
        if path == "/be" or path.startswith("/be/"):
            return await self.proxy_runtime(request, session)
        return await self.proxy_webui(request, session)


def create_asgi_app(gateway: Gateway):
    async def app(scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            response = PlainTextResponse("unsupported", status_code=400)
            await response(scope, receive, send)
            return
        gateway.startup()
        request = Request(scope, receive)
        try:
            response = await gateway.handle(request)
        except Exception:
            logger.exception("unhandled gateway error for %s", request.url.path)
            response = PlainTextResponse("internal gateway error", status_code=500)
        await response(scope, receive, send)

    return app


def main() -> None:
    parser = argparse.ArgumentParser(description="JW multi-user gateway")
    parser.add_argument("--host", default=None)
    parser.add_argument("--port", type=int, default=None)
    args = parser.parse_args()

    logging.basicConfig(
        level=os.environ.get("JW_GW_LOG_LEVEL", "info").upper(),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    config = load_gateway_config()
    if args.host:
        config.host = args.host
    if args.port:
        config.port = args.port
    if not config.auth_disabled and not config.oidc_configured():
        raise SystemExit(
            "gateway requires OIDC configuration: set JW_GW_OIDC_ISSUER, "
            "JW_GW_OIDC_CLIENT_ID and JW_GW_OIDC_CLIENT_SECRET "
            "(or JW_GW_DEV_MODE=1 for local development)"
        )
    if config.auth_disabled:
        logging.getLogger("jw.multiuser").warning(
            "DEVELOPER MODE active: authentication is disabled and every visitor "
            "is treated as the test user %r. Do NOT expose this gateway to a network.",
            config.dev_user_email,
        )
    gateway = Gateway(config)
    uvicorn.run(
        create_asgi_app(gateway),
        host=config.host,
        port=config.port,
        log_level=os.environ.get("JW_GW_LOG_LEVEL", "info").lower(),
        access_log=False,
    )


if __name__ == "__main__":
    main()
