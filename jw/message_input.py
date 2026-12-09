"""Runtime-independent chat input helpers."""

from __future__ import annotations


def messages_input(content: str) -> dict[str, list[dict[str, str]]]:
    """Return a chat input containing one user message."""
    return {"messages": [{"role": "user", "content": content}]}
