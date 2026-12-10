"""Tests for Codex-native model selection."""

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from jw.cli.agent import CodexAgentHandle
from jw.commands.implementation.model import (
    ModelCommand,
    extract_model_and_provider,
)
from jw.config import JWConfig


def test_model_parser_uses_registry_provider():
    assert extract_model_and_provider(["claude-sonnet-4-6"]) == (
        "claude-sonnet-4-6",
        "anthropic",
    )


def test_model_parser_allows_custom_ollama_name():
    assert extract_model_and_provider(["llama3.3:8b", "ollama"]) == (
        "llama3.3:8b",
        "ollama",
    )


@pytest.mark.asyncio
async def test_model_switch_adopts_native_handle_without_agent_module(tmp_path):
    cfg = JWConfig(provider="openai", model="gpt-5.5")
    handle = CodexAgentHandle(str(tmp_path), cfg)
    context = SimpleNamespace(
        agent=handle,
        workspace_dir=str(tmp_path),
        ui=MagicMock(),
        channel_runtime=None,
    )

    await ModelCommand()._apply_model(context, "gpt-5.4", "openai")

    assert context.agent.config.model == "gpt-5.4"
    assert context.agent.config.provider == "openai"
    context.ui.append_system.assert_called_once()


@pytest.mark.asyncio
async def test_model_switch_rejects_unsupported_codex_provider():
    context = SimpleNamespace(
        agent=CodexAgentHandle(".", JWConfig(provider="openai", model="gpt-5.5")),
        workspace_dir=".",
        ui=MagicMock(),
        channel_runtime=None,
    )

    await ModelCommand()._apply_model(context, "claude-opus-5-5", "anthropic")

    assert context.agent.config.model == "gpt-5.5"
    assert (
        "Codex runtime does not support" in context.ui.append_system.call_args.args[0]
    )
