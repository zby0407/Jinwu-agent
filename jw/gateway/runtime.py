from __future__ import annotations

from dataclasses import dataclass

from .codex import CodexGateway
from .types import GraphGateway, ThreadStore

RuntimeGatewayBackend = str


@dataclass(frozen=True, slots=True)
class RuntimeGateways:
    """Gateway handles for one CLI/TUI/serve runtime."""

    thread_store: ThreadStore
    graph_gateway: GraphGateway


def create_runtime_gateways() -> RuntimeGateways:
    """Create the native Codex gateway used by CLI, TUI, and channels."""
    gateway = CodexGateway()
    return RuntimeGateways(thread_store=gateway, graph_gateway=gateway)
