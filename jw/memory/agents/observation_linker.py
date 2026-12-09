"""Observation-linking background memory agent."""

from __future__ import annotations

import logging
from pathlib import Path

from langgraph.graph.state import CompiledStateGraph

from ..agent_support import (
    _observation_linker_system_prompt as _observation_linker_system_prompt,
    _observation_linker_tools as _observation_linker_tools,
)
from ._factory import (
    build_memory_agent_graph,
    memory_agent_middleware,
    resolve_memory_agent_paths,
)

logger = logging.getLogger(__name__)


def build_observation_linker_graph(
    *,
    memory_dir: str | Path | None = None,
    workspace_dir: str | Path | None = None,
) -> CompiledStateGraph:
    """Build the registered LangGraph observation linker."""
    agent_paths = resolve_memory_agent_paths(
        memory_dir=memory_dir,
        workspace_dir=workspace_dir,
    )
    tools = _observation_linker_tools(
        memory_dir=agent_paths.memory_dir,
        workspace_dir=agent_paths.workspace_dir,
    )
    return build_memory_agent_graph(
        name="jwmemory-observation-linker",
        system_prompt=_observation_linker_system_prompt(),
        tools=tools,
        memory_dir=agent_paths.memory_dir,
        workspace_dir=agent_paths.workspace_dir,
        middleware=memory_agent_middleware(),
    )
