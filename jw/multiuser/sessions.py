"""HMAC-signed session cookies for the gateway.

Sessions are self-contained: the cookie carries the user identity and expiry,
signed with a secret generated once per gateway installation. There is no
server-side session store; revocation happens by rotating the secret (which
invalidates every session) or waiting out the TTL.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from pathlib import Path
from typing import Any


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64d(value: str) -> bytes:
    padding = "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(value + padding)


def load_or_create_secret(path: Path) -> bytes:
    try:
        existing = path.read_bytes()
        if len(existing) >= 32:
            return existing
    except FileNotFoundError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    secret = secrets.token_bytes(32)
    path.write_bytes(secret)
    try:
        path.chmod(0o600)
    except OSError:
        pass
    return secret


class SessionSigner:
    def __init__(self, secret: bytes):
        self._secret = secret

    def _signature(self, payload_b64: str) -> str:
        digest = hmac.new(
            self._secret, payload_b64.encode("ascii"), hashlib.sha256
        ).digest()
        return _b64e(digest)

    def encode(self, payload: dict[str, Any]) -> str:
        raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode(
            "utf-8"
        )
        payload_b64 = _b64e(raw)
        return f"{payload_b64}.{self._signature(payload_b64)}"

    def decode(self, cookie: str) -> dict[str, Any] | None:
        if not cookie or "." not in cookie:
            return None
        payload_b64, signature = cookie.rsplit(".", 1)
        expected = self._signature(payload_b64)
        if not hmac.compare_digest(signature, expected):
            return None
        try:
            payload = json.loads(_b64d(payload_b64))
        except (ValueError, UnicodeDecodeError):
            return None
        return payload if isinstance(payload, dict) else None


def build_session(
    signer: SessionSigner,
    *,
    sub: str,
    email: str,
    name: str,
    ttl: int,
    id_token: str = "",
) -> str:
    now = int(time.time())
    payload: dict[str, Any] = {
        "sub": sub,
        "email": email,
        "name": name,
        "iat": now,
        "exp": now + ttl,
    }
    if id_token:
        # Kept so logout can pass it as id_token_hint to the provider's
        # end_session endpoint; without it the IdP's SSO session survives
        # and the next login redirect silently signs the user back in.
        payload["idt"] = id_token
    return signer.encode(payload)


def read_session(signer: SessionSigner, cookie: str) -> dict[str, Any] | None:
    payload = signer.decode(cookie)
    if payload is None:
        return None
    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or exp < time.time():
        return None
    if not payload.get("sub"):
        return None
    return payload
