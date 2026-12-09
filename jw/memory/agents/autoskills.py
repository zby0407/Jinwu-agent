"""Slow background agent for proposing AutoSkills from JWMemory."""

from __future__ import annotations

from pathlib import Path

from langgraph.graph.state import CompiledStateGraph

from ...backends import build_autoskill_agent_backend
from ...config import get_effective_config
from ..autoskills.proposals import autoskill_proposals_dir
from ..agent_support import (
    _autoskills_system_prompt as _autoskills_system_prompt,
    _autoskills_tools as _autoskills_tools,
)
from ._factory import (
    build_memory_agent_graph,
    memory_agent_middleware,
    resolve_memory_agent_paths,
)

_AUTOSKILLS_EXCLUDED_TOOLS = frozenset({"task", "write_todos"})


def build_autoskills_graph(
    *,
    memory_dir: str | Path | None = None,
    workspace_dir: str | Path | None = None,
) -> CompiledStateGraph:
    """Build the registered LangGraph AutoSkills agent."""
    cfg = get_effective_config()
    agent_paths = resolve_memory_agent_paths(
        memory_dir=memory_dir,
        workspace_dir=workspace_dir,
    )
    proposals_dir = autoskill_proposals_dir(agent_paths.memory_dir)
    return build_memory_agent_graph(
        name="jwmemory-autoskills",
        system_prompt=_autoskills_system_prompt(),
        tools=_autoskills_tools(
            memory_dir=agent_paths.memory_dir,
            workspace_dir=agent_paths.workspace_dir,
        ),
        memory_dir=agent_paths.memory_dir,
        workspace_dir=agent_paths.workspace_dir,
        middleware=memory_agent_middleware(
            excluded_tools=_AUTOSKILLS_EXCLUDED_TOOLS,
        ),
        skills=["/skills/"],
        backend=build_autoskill_agent_backend(
            memory_dir=agent_paths.memory_dir,
            proposals_dir=proposals_dir,
            sandbox_timeout=cfg.sandbox_execute_timeout,
        ),
    )
