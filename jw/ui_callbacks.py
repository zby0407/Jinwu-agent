"""Shared UI status callback registration and message dispatch."""

from __future__ import annotations

from collections.abc import Callable

_ui_emit_fn: Callable[[str, str], None] | None = None


def set_ui_emit(fn: Callable[[str, str], None] | None) -> None:
    """Register (or clear) the UI callback for status messages.

    Args:
        fn: Callable with signature ``fn(text, style)`` where *style* is a
            Rich style string (``"yellow"``, ``"red"``, ``"green"``).
            Pass ``None`` to unregister.
    """
    global _ui_emit_fn
    _ui_emit_fn = fn


def emit_ui(text: str, style: str = "yellow") -> None:
    """Display a status message through the UI callback or shared console.

    Args:
        text: Plain-text message to display.
        style: Rich style string applied to the message.
    """
    if _ui_emit_fn is not None:
        try:
            _ui_emit_fn(text, style)
            return
        except Exception:
            pass

    from .stream.console import console

    console.print(text, style=style)
