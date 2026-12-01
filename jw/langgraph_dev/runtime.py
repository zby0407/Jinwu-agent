"""Process-local graph initialization and secret-free readiness reporting."""

from __future__ import annotations

import logging
import re
import threading
import time
from collections.abc import Callable
from typing import Any

_lock = threading.RLock()
_status_lock = threading.Lock()
_graphs: dict[str, Any] = {}
_states: dict[str, dict] = {}
_started = time.monotonic()
_logger = logging.getLogger(__name__)
maintenance = False
run_requests = 0


def _failure_details(exc: Exception) -> dict[str, str]:
    """Return secret-free, actionable initialization failure metadata."""
    text = str(exc)
    match = re.search(r"\b([A-Z][A-Z0-9_]*(?:API_KEY|BASE_URL)) is required\b", text)
    if match:
        env_name = match.group(1)
        if env_name.endswith("API_KEY"):
            return {
                "failureCode": "missing_credential",
                "failureHint": f"缺少 {env_name}；请在“模型与 API”中检查当前提供商凭证。",
            }
        return {
            "failureCode": "missing_base_url",
            "failureHint": f"缺少 {env_name}；请在“模型与 API”中检查接口地址。",
        }
    if "unsupported model provider" in text:
        return {
            "failureCode": "invalid_model_provider",
            "failureHint": "模型提供商配置无效；请在“模型与 API”中重新选择提供商。",
        }
    return {
        "failureCode": "initialization_error",
        "failureHint": "初始化失败；请检查模型配置和后端日志。",
    }


def resolve_graph(name: str, builder: Callable[[], Any]) -> Any:
    # Legacy factories share MCP/model caches, so serialize construction only.
    # Status readers never wait for model construction to finish.
    with _lock:
        if name in _graphs:
            return _graphs[name]
        start = time.monotonic()
        with _status_lock:
            _states[name] = {"state": "warming", "elapsedMs": 0}
        try:
            graph = builder()
        except Exception as exc:
            with _status_lock:
                _states[name] = {
                    "state": "failed",
                    "errorType": type(exc).__name__,
                    "message": "智能体初始化失败，请检查 API 配置及后台日志。",
                    **_failure_details(exc),
                    "elapsedMs": round((time.monotonic() - start) * 1000),
                }
            _logger.error(
                "graph initialization failed: %s (%s)",
                name,
                type(exc).__name__,
                exc_info=True,
            )
            raise
        _graphs[name] = graph
        elapsed = round((time.monotonic() - start) * 1000)
        with _status_lock:
            _states[name] = {"state": "ready", "elapsedMs": elapsed}
        _logger.info("startup phase=graph-ready graph=%s duration_ms=%d", name, elapsed)
        return graph


def runtime_status() -> dict:
    runtime = __import__("os").environ.get("JW_AGENT_RUNTIME", "codex")
    with _status_lock:
        main = dict(_states.get("JW", {"state": "warming", "elapsedMs": 0}))
    if runtime == "codex":
        # Codex execution is independent of the legacy DeepAgents graph. The
        # app-server starts lazily and reports its own health through
        # /api/codex/status, so chat readiness must not wait for the old graph.
        main = {"state": "ready", "elapsedMs": 0}
    return {
        "version": 1,
        "agentRuntime": runtime,
        "backendReady": True,
        "canSend": main["state"] == "ready" and not maintenance,
        "agent": main,
        "maintenance": maintenance,
        "elapsedMs": round((time.monotonic() - _started) * 1000),
        "modelConnectivity": "untested",
    }
