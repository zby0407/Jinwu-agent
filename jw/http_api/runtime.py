"""Process-local HTTP maintenance and readiness reporting."""

from __future__ import annotations

import time

_started = time.monotonic()
maintenance = False
run_requests = 0


def runtime_status() -> dict:
    main = {"state": "ready", "elapsedMs": 0}
    return {
        "version": 1,
        "agentRuntime": "codex",
        "backendReady": True,
        "canSend": main["state"] == "ready" and not maintenance,
        "agent": main,
        "maintenance": maintenance,
        "elapsedMs": round((time.monotonic() - _started) * 1000),
        "modelConnectivity": "untested",
    }
