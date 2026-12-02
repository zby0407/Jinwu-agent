"""Minimal OIDC relying-party client (authorization code flow + PKCE).

Works against any standards-compliant provider; developed and tested against
Rauthy. Discovery follows RFC 8414, including the path-aware well-known
location used when the issuer itself carries a path suffix (Rauthy's issuer
typically ends in ``/auth/v1``).
"""

from __future__ import annotations

import base64
import hashlib
import secrets
from typing import Any
from urllib.parse import urlencode

import httpx
import jwt


class OIDCError(RuntimeError):
    pass


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def new_pkce_verifier() -> str:
    return _b64url(secrets.token_bytes(48))


def pkce_challenge(verifier: str) -> str:
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return _b64url(digest)


def new_state() -> str:
    return secrets.token_urlsafe(24)


def new_nonce() -> str:
    return secrets.token_urlsafe(24)


def _well_known_candidates(issuer: str) -> list[str]:
    issuer = issuer.rstrip("/")
    candidates = [f"{issuer}/.well-known/openid-configuration"]
    # RFC 8414 §3.1: when the issuer has a path component, the well-known
    # suffix is inserted before it.
    if "://" in issuer:
        scheme_host, _, path = issuer.partition("://")
        host, _, rest = path.partition("/")
        if rest:
            candidates.append(
                f"{scheme_host}://{host}/.well-known/openid-configuration/{rest}"
            )
    return candidates


class OIDCClient:
    def __init__(
        self,
        issuer: str,
        client_id: str,
        client_secret: str,
        ca_bundle: str = "",
    ):
        self.issuer = issuer.rstrip("/")
        self.client_id = client_id
        self.client_secret = client_secret
        # Path to a PEM CA bundle for providers using a private or self-signed
        # CA (lab deployments). Empty means system/default trust.
        self.ca_bundle = ca_bundle
        self._metadata: dict[str, Any] | None = None
        # JWKS fetched through httpx (unlike PyJWKClient, which uses urllib
        # and cannot be pointed at a custom CA), so one TLS configuration
        # covers discovery, token exchange and key lookup alike.
        self._jwks_uri: str = ""
        self._jwks_keys: list[dict[str, Any]] = []

    def _verify(self) -> str | bool:
        return self.ca_bundle or True

    async def discover(self) -> dict[str, Any]:
        if self._metadata is not None:
            return self._metadata
        errors: list[str] = []
        async with httpx.AsyncClient(timeout=10.0, verify=self._verify()) as client:
            for url in _well_known_candidates(self.issuer):
                try:
                    response = await client.get(url)
                    if response.status_code != 200:
                        errors.append(f"{url}: HTTP {response.status_code}")
                        continue
                    metadata = response.json()
                    if (
                        not isinstance(metadata, dict)
                        or "authorization_endpoint" not in metadata
                    ):
                        errors.append(f"{url}: malformed discovery document")
                        continue
                    self._metadata = metadata
                    self._jwks_uri = str(metadata.get("jwks_uri") or "")
                    return metadata
                except (httpx.HTTPError, ValueError) as exc:
                    errors.append(f"{url}: {exc}")
        raise OIDCError(
            "OIDC discovery failed for issuer "
            f"{self.issuer!r}: {'; '.join(errors) or 'no candidates'}"
        )

    async def _load_jwks(self) -> None:
        if not self._jwks_uri:
            raise OIDCError("issuer metadata has no jwks_uri")
        async with httpx.AsyncClient(timeout=10.0, verify=self._verify()) as client:
            response = await client.get(self._jwks_uri)
        if response.status_code != 200:
            raise OIDCError(f"jwks endpoint returned HTTP {response.status_code}")
        try:
            keys = response.json().get("keys")
        except ValueError as exc:
            raise OIDCError(f"jwks endpoint returned malformed JSON: {exc}") from exc
        if not isinstance(keys, list) or not keys:
            raise OIDCError("jwks document contains no keys")
        self._jwks_keys = keys

    async def _signing_key(self, id_token: str) -> Any:
        """Resolve the JWKS key matching the token's ``kid``, refreshing once."""
        try:
            header = jwt.get_unverified_header(id_token)
        except jwt.exceptions.PyJWTError as exc:
            raise OIDCError(f"malformed id_token header: {exc}") from exc
        kid = header.get("kid")
        for attempt in range(2):
            if not self._jwks_keys or attempt == 1:
                # First pass uses cached keys; on a miss (key rotation) reload.
                await self._load_jwks()
            for key_dict in self._jwks_keys:
                if key_dict.get("kid") == kid or (
                    kid is None and len(self._jwks_keys) == 1
                ):
                    try:
                        return jwt.PyJWK.from_dict(key_dict).key
                    except jwt.exceptions.PyJWKError as exc:
                        raise OIDCError(f"invalid jwks key material: {exc}") from exc
        raise OIDCError(f"no jwks key matches token kid {kid!r}")

    async def authorization_url(
        self, *, redirect_uri: str, state: str, nonce: str, code_challenge: str
    ) -> str:
        metadata = await self.discover()
        params = {
            "client_id": self.client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid profile email",
            "state": state,
            "nonce": nonce,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
        }
        return f"{metadata['authorization_endpoint']}?{urlencode(params)}"

    async def exchange_code(
        self, *, code: str, redirect_uri: str, code_verifier: str
    ) -> dict[str, Any]:
        metadata = await self.discover()
        async with httpx.AsyncClient(timeout=15.0, verify=self._verify()) as client:
            response = await client.post(
                metadata["token_endpoint"],
                data={
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": redirect_uri,
                    "client_id": self.client_id,
                    "client_secret": self.client_secret,
                    "code_verifier": code_verifier,
                },
                headers={"Accept": "application/json"},
            )
        if response.status_code != 200:
            raise OIDCError(
                f"token endpoint returned HTTP {response.status_code}: {response.text[:200]}"
            )
        tokens = response.json()
        if not isinstance(tokens, dict) or "id_token" not in tokens:
            raise OIDCError("token endpoint response missing id_token")
        return tokens

    async def validate_id_token(self, id_token: str, *, nonce: str) -> dict[str, Any]:
        await self.discover()
        key = await self._signing_key(id_token)
        # Validate against the issuer string from the discovery document rather
        # than the configured URL: providers differ on trailing-slash style
        # (Rauthy issues ``…/auth/v1/``), and the token's ``iss`` must match
        # byte-for-byte.
        expected_issuer = str((self._metadata or {}).get("issuer") or self.issuer)
        try:
            claims = jwt.decode(
                id_token,
                key=key,
                algorithms=[
                    "RS256",
                    "RS384",
                    "RS512",
                    "ES256",
                    "ES384",
                    "ES512",
                    "EdDSA",
                ],
                audience=self.client_id,
                issuer=expected_issuer,
                options={"require": ["exp", "iat", "iss", "sub"]},
                leeway=30,
            )
        except jwt.exceptions.PyJWTError as exc:
            raise OIDCError(f"id_token validation failed: {exc}") from exc
        if nonce and claims.get("nonce") not in {nonce, None}:
            # Providers that echo no nonce at all are tolerated (the state
            # parameter already binds the round trip); a wrong nonce is not.
            raise OIDCError("id_token nonce mismatch")
        return claims

    async def end_session_url(
        self, *, id_token: str, post_logout_redirect: str
    ) -> str | None:
        metadata = await self.discover()
        endpoint = metadata.get("end_session_endpoint")
        if not endpoint:
            return None
        params = urlencode(
            {
                "id_token_hint": id_token,
                "post_logout_redirect_uri": post_logout_redirect,
            }
        )
        return f"{endpoint}?{params}"
