"""Memory middleware for JW (reuses ``MemoryContext`` directly without duplication)."""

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
from ..memory import MemorySourceType
from ..memory.context import (
    DEFAULT_MAX_INLINE_PROFILE_CHARS,
    PROFILE_TEMPLATES as PROFILE_TEMPLATES,
    MemoryContext,
    _agent_path,
    _profile_specs,
)
from ..memory.project import resolve_project_id
from ..memory.scheduler import MemoryScheduler
from .utils import append_to_system_message

logger = logging.getLogger(__name__)


class JWMemoryMiddleware(MemoryContext, AgentMiddleware):
    """LangChain middleware wrapper around ``MemoryContext``."""

    _resolve_project_id = staticmethod(lambda workspace: resolve_project_id(workspace))

    def __init__(
        self,
        *,
        memory_dir: str | Path,
        workspace_dir: str | Path | None = None,
        project_id: str | None = None,
        max_inline_profile_chars: int = DEFAULT_MAX_INLINE_PROFILE_CHARS,
        source_type: MemorySourceType = MemorySourceType.TURN,
        source_agent: str = "JW",
        enable_profile_memory: bool = True,
        enable_observation_memory: bool = True,
        enable_observation_tool: bool = True,
        memory_scheduler: MemoryScheduler | None = None,
        bot_id: str | None = None,
    ) -> None:
        workspace = workspace_dir if workspace_dir is not None else _paths.WORKSPACE_ROOT
        MemoryContext.__init__(
            self,
            memory_dir=memory_dir,
            workspace_dir=workspace,
            project_id=project_id,
            max_inline_profile_chars=max_inline_profile_chars,
            source_type=source_type,
            source_agent=source_agent,
            enable_profile_memory=enable_profile_memory,
            enable_observation_memory=enable_observation_memory,
            enable_observation_tool=enable_observation_tool,
            memory_scheduler=memory_scheduler,
            bot_id=bot_id,
        )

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
    project_id: str | None = None,
    max_inline_profile_chars: int = DEFAULT_MAX_INLINE_PROFILE_CHARS,
    source_type: MemorySourceType = MemorySourceType.TURN,
    source_agent: str = "JW",
    enable_profile_memory: bool = True,
    enable_observation_memory: bool = True,
    enable_observation_tool: bool = True,
    memory_scheduler: MemoryScheduler | None = None,
    bot_id: str | None = None,
) -> JWMemoryMiddleware:
    """Build profile-memory middleware, defaulting to the shared memories directory."""

    if memory_dir is None:
        memory_dir = str(_paths.MEMORIES_DIR)

    return JWMemoryMiddleware(
        memory_dir=memory_dir,
        workspace_dir=workspace_dir,
        project_id=project_id,
        max_inline_profile_chars=max_inline_profile_chars,
        source_type=source_type,
        source_agent=source_agent,
        enable_profile_memory=enable_profile_memory,
        enable_observation_memory=enable_observation_memory,
        enable_observation_tool=enable_observation_tool,
        memory_scheduler=memory_scheduler,
        bot_id=bot_id,
    )
