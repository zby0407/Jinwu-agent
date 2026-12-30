"""ContextEditingMiddleware configuration for JW with pre-compaction callback support.

Wraps LangChain's built-in ``ContextEditingMiddleware`` with project-specific
defaults: dynamic trigger based on model context window, ``keep=5`` for
multi-step tool chains, ``think_tool`` excluded from clearing, and an optional
``on_pre_compress`` callback invoked right before old context is cleared so
working conclusions can be flushed to persistent memory.

Usage::

    from jw.middleware import create_context_editing_middleware

    middleware = create_context_editing_middleware(model, on_pre_compress=flush_fn)
"""

from __future__ import annotations

import logging
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from typing import Any

from langchain_core.language_models import BaseChatModel

from ..llm.context_window import get_context_window

logger = logging.getLogger(__name__)

PreCompressCallback = Callable[[Sequence[Any]], str | None]


def invoke_pre_compress_callback(
    callback: PreCompressCallback | None,
    messages: Sequence[Any],
) -> str | None:
    """Run ``on_pre_compress`` fault-isolated, returning any anchor summary text."""
    if callback is None:
        return None
    try:
        result = callback(list(messages))
        return str(result).strip() if result else None
    except Exception:
        logger.warning("Pre-compaction memory callback failed", exc_info=True)
        return None


@dataclass(slots=True)
class PreCompressCallbackEdit:
    """Context edit that triggers ``on_pre_compress`` before history is cleared."""

    trigger: int = 100_000
    on_pre_compress: PreCompressCallback | None = None
    last_summary: str | None = None

    def apply(
        self,
        messages: list[Any],
        *,
        count_tokens: Callable[[Sequence[Any]], int],
    ) -> None:
        if self.on_pre_compress is None:
            return
        try:
            tokens = count_tokens(messages)
        except Exception:
            tokens = 0
        if tokens < self.trigger:
            return
        self.last_summary = invoke_pre_compress_callback(
            self.on_pre_compress,
            messages,
        )


def compute_context_editing_trigger(
    model: BaseChatModel,
    fraction: float = 0.50,
    fallback: int = 100_000,
) -> int:
    """Compute ClearToolUsesEdit trigger based on model context window.

    Uses 50% of the best available model context window when metadata is
    available, otherwise falls back to a fixed token count. This fires well
    before ``SummarizationMiddleware`` (~85% / 170k).
    """
    context_window = get_context_window(model)
    if context_window is not None and context_window > 0:
        return max(1, int(context_window * fraction))
    return fallback


def create_context_editing_middleware(
    model: BaseChatModel | None = None,
    *,
    on_pre_compress: PreCompressCallback | None = None,
):
    """Build a ContextEditingMiddleware with JW defaults and optional pre-compaction hook.

    Args:
        model: Chat model used to determine context window size.
            If *None*, the default model is resolved via ``_ensure_chat_model()``.
        on_pre_compress: Optional callback invoked with the current message
            sequence whenever the clearing threshold is reached, right before
            tool outputs are cleared.
    """
    from langchain.agents.middleware import ClearToolUsesEdit, ContextEditingMiddleware

    if model is None:
        from jw.agent import _ensure_chat_model

        model = _ensure_chat_model()

    trigger = compute_context_editing_trigger(model)
    edits: list[Any] = []
    if on_pre_compress is not None:
        edits.append(
            PreCompressCallbackEdit(
                trigger=trigger,
                on_pre_compress=on_pre_compress,
            )
        )
    edits.append(
        ClearToolUsesEdit(
            trigger=trigger,
            keep=5,
            exclude_tools=["think_tool"],
        )
    )
    return ContextEditingMiddleware(edits=edits)
