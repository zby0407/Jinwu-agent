"""JWMemory background worker graph construction."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import TypeVar

from langchain.agents.middleware.types import AgentMiddleware, AgentState
from langgraph.config import get_config
from langgraph.graph.state import CompiledStateGraph
from langgraph.runtime import Runtime
from pydantic import BaseModel

from ...config import (
    MemoryControls,
    MemoryObservationWriter,
    get_effective_config,
)
from ..types import MemorySourceType
from ..agent_support import (
    _memory_worker_observation_target as _memory_worker_observation_target,
    SubagentMemoryDecision as SubagentMemoryDecision,
    _MemoryWorkerPromptBuilder as _MemoryWorkerPromptBuilder,
    _memory_worker_system_prompt as _memory_worker_system_prompt,
    _short_hash as _short_hash,
    _safe_segment as _safe_segment,
    _summary_memory_path as _summary_memory_path,
    _execution_summary_id as _execution_summary_id,
    _json_string as _json_string,
    _write_subagent_summary as _write_subagent_summary,
)
from ._factory import (
    build_memory_agent_graph,
    memory_agent_middleware,
    resolve_memory_agent_paths,
)

logger = logging.getLogger(__name__)

_MEMORY_WORKER_EXCLUDED_TOOLS = frozenset(
    {"execute", "task", "write_file", "write_todos"}
)


def _memory_worker_agent_name(source_type: MemorySourceType) -> str:
    return f"jwmemory-{source_type.value}-worker"


@dataclass(frozen=True)
class _SummaryWriteArgs:
    """Concrete metadata needed to write a subagent execution summary."""

    session_id: str
    source_agent: str
    project_id: str | None
    summary: str
    trajectory_digest: str


T = TypeVar("T", bound=BaseModel)


def _agent_result_model(result: Mapping[str, object], model_type: type[T]) -> T | None:
    """Extract a DeepAgents/LangChain structured response from agent state."""
    value = result.get("structured_response")
    if isinstance(value, model_type):
        return value
    if isinstance(value, dict):
        try:
            return model_type.model_validate(value)
        except Exception:
            return None
    return None


def _memory_worker_middleware(
    *,
    memory_dir: str | Path,
    workspace_dir: str | Path,
    source_type: MemorySourceType,
    observation_writer: MemoryObservationWriter,
    enable_profile_memory: bool = True,
    enable_observation_memory: bool = True,
):
    """Build middleware for memory workers, excluding task execution tools."""
    from ...middleware.memory import create_memory_middleware

    memory_controls = MemoryControls(
        profile_enabled=enable_profile_memory,
        observations_enabled=enable_observation_memory,
        observation_writer=observation_writer,
        workers_enabled=True,
    )
    enable_observation_tool = memory_controls.observation_tool_enabled(
        _memory_worker_observation_target(source_type)
    )
    return memory_agent_middleware(
        create_memory_middleware(
            str(memory_dir),
            workspace_dir=workspace_dir,
            source_type=source_type,
            source_agent=_memory_worker_agent_name(source_type),
            enable_profile_memory=enable_profile_memory,
            enable_observation_memory=enable_observation_memory,
            enable_observation_tool=enable_observation_tool,
        ),
        excluded_tools=_MEMORY_WORKER_EXCLUDED_TOOLS,
    )


def _build_memory_worker_agent(
    *,
    source_type: MemorySourceType,
    system_prompt: str,
    response_format: type[BaseModel] | None,
    memory_dir: str | Path,
    workspace_dir: str | Path,
    observation_writer: MemoryObservationWriter,
    enable_profile_memory: bool = True,
    enable_observation_memory: bool = True,
    middleware: list[AgentMiddleware] | None = None,
) -> CompiledStateGraph:
    """Create a background memory worker agent for one lifecycle hook."""
    from ...backends import build_memory_worker_backend

    return build_memory_agent_graph(
        name=_memory_worker_agent_name(source_type),
        system_prompt=system_prompt,
        tools=[],
        memory_dir=memory_dir,
        workspace_dir=workspace_dir,
        middleware=[
            *_memory_worker_middleware(
                memory_dir=memory_dir,
                workspace_dir=workspace_dir,
                source_type=source_type,
                enable_profile_memory=enable_profile_memory,
                enable_observation_memory=enable_observation_memory,
                observation_writer=observation_writer,
            ),
            *(middleware or []),
        ],
        response_format=response_format,
        backend=build_memory_worker_backend(
            workspace_dir=workspace_dir,
            memory_dir=memory_dir,
        ),
    )


class _SubagentSummaryWriterMiddleware(AgentMiddleware):
    """Write subagent execution summaries from inside the worker graph."""

    name = "jwmemory_summary_writer"

    def __init__(self, *, memory_dir: str | Path) -> None:
        self._memory_dir = Path(memory_dir).expanduser()

    def _summary_write_args(
        self, state: AgentState[object]
    ) -> _SummaryWriteArgs | None:
        decision = _agent_result_model(state, SubagentMemoryDecision)
        if decision is None:
            logger.warning("Subagent memory worker returned no structured summary")
            return None

        configurable = _current_configurable()
        session_id = _config_str(configurable, "jwmemory_source_session_id")
        source_agent = _config_str(configurable, "jwmemory_source_agent")
        project_id = _config_str(configurable, "jwmemory_project_id")
        trajectory_digest = _config_str(configurable, "jwmemory_trajectory_digest")
        if not session_id or not source_agent or not trajectory_digest:
            logger.warning("Subagent memory worker missing summary metadata")
            return None
        return _SummaryWriteArgs(
            session_id=session_id,
            source_agent=source_agent,
            project_id=project_id,
            summary=decision.summary,
            trajectory_digest=trajectory_digest,
        )

    def _write_summary(self, state: AgentState[object]) -> None:
        args = self._summary_write_args(state)
        if args is None:
            return
        _write_subagent_summary(
            memory_dir=self._memory_dir,
            session_id=args.session_id,
            source_agent=args.source_agent,
            project_id=args.project_id,
            summary=args.summary,
            trajectory_digest=args.trajectory_digest,
        )

    async def _awrite_summary(self, state: AgentState[object]) -> None:
        args = self._summary_write_args(state)
        if args is None:
            return
        await asyncio.to_thread(
            _write_subagent_summary,
            memory_dir=self._memory_dir,
            session_id=args.session_id,
            source_agent=args.source_agent,
            project_id=args.project_id,
            summary=args.summary,
            trajectory_digest=args.trajectory_digest,
        )

    def after_agent(
        self,
        state: AgentState[object],
        runtime: Runtime,
    ) -> dict[str, object] | None:
        self._write_summary(state)
        return None

    async def aafter_agent(
        self,
        state: AgentState[object],
        runtime: Runtime,
    ) -> dict[str, object] | None:
        await self._awrite_summary(state)
        return None


def build_memory_worker_graph(
    source_type: MemorySourceType,
    *,
    memory_dir: str | Path | None = None,
    workspace_dir: str | Path | None = None,
) -> CompiledStateGraph:
    """Build the registered LangGraph worker for one memory source type."""
    memory_controls = MemoryControls.from_config(get_effective_config())
    enable_observation_tool = memory_controls.observation_tool_enabled(
        _memory_worker_observation_target(source_type)
    )

    agent_paths = resolve_memory_agent_paths(
        memory_dir=memory_dir,
        workspace_dir=workspace_dir,
    )
    middleware: list[AgentMiddleware] = []
    response_format: type[BaseModel] | None = None
    if source_type == MemorySourceType.SUBAGENT:
        middleware.append(
            _SubagentSummaryWriterMiddleware(memory_dir=agent_paths.memory_dir)
        )
        response_format = SubagentMemoryDecision
    return _build_memory_worker_agent(
        source_type=source_type,
        system_prompt=_memory_worker_system_prompt(
            source_type,
            enable_profile_memory=memory_controls.profile_enabled,
            enable_observation_tool=enable_observation_tool,
        ),
        response_format=response_format,
        memory_dir=agent_paths.memory_dir,
        workspace_dir=agent_paths.workspace_dir,
        enable_profile_memory=memory_controls.profile_enabled,
        enable_observation_memory=memory_controls.observations_enabled,
        observation_writer=memory_controls.observation_writer,
        middleware=middleware,
    )


def _config_str(configurable: Mapping[str, object], key: str) -> str | None:
    value = configurable.get(key)
    return value if isinstance(value, str) and value else None


def _current_configurable() -> Mapping[str, object]:
    try:
        config = get_config()
    except RuntimeError:
        return {}
    configurable = config.get("configurable", {})
    return configurable if isinstance(configurable, dict) else {}
