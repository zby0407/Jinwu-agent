"""Tests for Codex-native conversation compaction."""

from unittest.mock import AsyncMock

import pytest

from jw.cli.commands import compact_conversation


@pytest.mark.asyncio
async def test_compaction_uses_codex_runtime():
    compact = AsyncMock(return_value={"started": True})
    gateway = type(
        "Gateway", (), {"service": type("Service", (), {"compact_thread": compact})()}
    )()

    result = await compact_conversation(gateway, "thread-1", None)

    compact.assert_awaited_once_with("thread-1")
    assert result.status == "ok"
    assert result.message == "Codex is compacting the conversation."


@pytest.mark.asyncio
async def test_compaction_reports_runtime_failure():
    compact = AsyncMock(side_effect=RuntimeError("runtime unavailable"))
    gateway = type(
        "Gateway", (), {"service": type("Service", (), {"compact_thread": compact})()}
    )()

    result = await compact_conversation(gateway, "thread-1", None)

    assert result.status == "error"
    assert "runtime unavailable" in result.message


@pytest.mark.asyncio
async def test_compaction_requires_native_runtime():
    result = await compact_conversation(object(), "thread-1", None)

    assert result.status == "error"
    assert "requires Codex" in result.message
