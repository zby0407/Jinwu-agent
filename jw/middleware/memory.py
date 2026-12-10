"""Memory middleware for JW.

The middleware owns the markdown files under ``/memories/profile/``: it creates
them when missing, migrates the old ``/memories/MEMORY.md`` file when present,
injects either profile contents or profile file pointers into model calls, and
points agents at observation memory under ``/memories/observations/``. Agents
still read and edit profile files through their normal ``/memories/...`` tools;
observation writes go through the structured ``record_observation`` tool.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from pathlib import Path

from langchain.agents.middleware.types import (
    AgentMiddleware,
    ModelRequest,
    ModelResponse,
)

from .. import paths as _paths
from ..memory import (
    MemorySourceType,
    create_read_memory_tool,
    create_record_observation_tool,
    create_search_observations_tool,
)
from ..memory.project import resolve_project_id
from ..memory.scheduler import MemoryScheduler
from .utils import append_to_system_message

logger = logging.getLogger(__name__)

from ..memory.context import (
    MemoryContext,
    DEFAULT_MAX_INLINE_PROFILE_CHARS,
    PROFILE_TEMPLATES as PROFILE_TEMPLATES,
    _profile_specs,
    _agent_path,
)


class JWMemoryMiddleware(MemoryContext, AgentMiddleware):
    _resolve_project_id = staticmethod(lambda workspace: resolve_project_id(workspace))

    def __init__(
        self,
        *,
        memory_dir: str | Path,
        workspace_dir: str | Path | None = None,
        max_inline_profile_chars: int = DEFAULT_MAX_INLINE_PROFILE_CHARS,
        source_type: MemorySourceType = MemorySourceType.TURN,
        source_agent: str = "JW",
        enable_profile_memory: bool = True,
        enable_observation_memory: bool = True,
        enable_observation_tool: bool = True,
        memory_scheduler: MemoryScheduler | None = None,
    ) -> None:
        self._memory_dir = Path(memory_dir).expanduser()
        workspace = Path(workspace_dir or _paths.WORKSPACE_ROOT).expanduser()
        self._workspace_dir = workspace
        self._project_id = resolve_project_id(workspace)
        self._enable_profile_memory = enable_profile_memory
        self._enable_observation_memory = enable_observation_memory
        self._memory_scheduler = memory_scheduler
        self._profile_specs = _profile_specs(self._project_id)
        pointer_lines = ["Profile files are available at:"]
        pointer_lines.extend(
            f"- {_agent_path(path)}" for path, _ in self._profile_specs
        )
        self._profile_pointer_context = "\n".join(pointer_lines)
        self._max_inline_profile_chars = max_inline_profile_chars
        self._enable_observation_tool = (
            enable_observation_memory and enable_observation_tool
        )
        self.tools = []
        if enable_observation_memory:
            self.tools.append(
                create_search_observations_tool(
                    memory_dir=self._memory_dir,
                    project_id=self._project_id,
                )
            )
            self.tools.append(
                create_read_memory_tool(
                    memory_dir=self._memory_dir,
                    project_id=self._project_id,
                )
            )
        if self._enable_observation_tool:
            self.tools.append(
                create_record_observation_tool(
                    memory_dir=self._memory_dir,
                    project_id=self._project_id,
                    source_type=source_type,
                    source_agent=source_agent,
                    on_observation_recorded=self._record_observation_created,
                )
            )
        self._observation_index_context = ""
        if not enable_observation_memory:
            return

        self._refresh_observation_index_context()

    def _inject_memory_context(
        self,
        request: ModelRequest,
        *,
        observation_index_context: str,
        profile_content: str,
    ) -> ModelRequest:
        """Append memory context and editing guidance to the system prompt."""
        if not self._enable_profile_memory and not self._enable_observation_memory:
            return request

        injection = self._memory_context_for_request(
            observation_index_context=observation_index_context,
            profile_content=profile_content,
        )
        new_system = append_to_system_message(request.system_message, injection)
        return request.override(system_message=new_system)

    def _profile_context_for_request(self) -> str:
        if not self._enable_profile_memory:
            return ""
        return self._read_profile_memory()

    def modify_request(self, request: ModelRequest) -> ModelRequest:
        """Apply memory injection for synchronous model calls."""
        return self._inject_memory_context(
            request,
            observation_index_context=self._refresh_observation_index_context(),
            profile_content=self._profile_context_for_request(),
        )

    async def amodify_request(self, request: ModelRequest) -> ModelRequest:
        """Apply memory injection for asynchronous model calls."""
        observation_index_context = ""
        profile_context = ""

        if self._enable_observation_memory and self._enable_profile_memory:
            observation_index_context, profile_context = await asyncio.gather(
                asyncio.to_thread(self._refresh_observation_index_context),
                asyncio.to_thread(self._read_profile_memory),
            )
        elif self._enable_observation_memory:
            observation_index_context = await asyncio.to_thread(
                self._refresh_observation_index_context
            )
        elif self._enable_profile_memory:
            profile_context = await asyncio.to_thread(self._read_profile_memory)

        return self._inject_memory_context(
            request,
            observation_index_context=observation_index_context,
            profile_content=profile_context,
        )

    def wrap_model_call(
        self,
        request: ModelRequest,
        handler: Callable[[ModelRequest], ModelResponse],
    ) -> ModelResponse:
        """Middleware hook for injecting context before the sync model handler."""
        return handler(self.modify_request(request))

    async def awrap_model_call(
        self,
        request: ModelRequest,
        handler: Callable[[ModelRequest], Awaitable[ModelResponse]],
    ) -> ModelResponse:
        """Middleware hook for injecting context before the async model handler."""
        return await handler(await self.amodify_request(request))


def create_memory_middleware(
    memory_dir: str | None = None,
    workspace_dir: str | Path | None = None,
    max_inline_profile_chars: int = DEFAULT_MAX_INLINE_PROFILE_CHARS,
    source_type: MemorySourceType = MemorySourceType.TURN,
    source_agent: str = "JW",
    enable_profile_memory: bool = True,
    enable_observation_memory: bool = True,
    enable_observation_tool: bool = True,
    memory_scheduler: MemoryScheduler | None = None,
) -> JWMemoryMiddleware:
    """Build profile-memory middleware, defaulting to the shared memories directory."""

    if memory_dir is None:
        memory_dir = str(_paths.MEMORIES_DIR)

    return JWMemoryMiddleware(
        memory_dir=memory_dir,
        workspace_dir=workspace_dir,
        max_inline_profile_chars=max_inline_profile_chars,
        source_type=source_type,
        source_agent=source_agent,
        enable_profile_memory=enable_profile_memory,
        enable_observation_memory=enable_observation_memory,
        enable_observation_tool=enable_observation_tool,
        memory_scheduler=memory_scheduler,
    )
