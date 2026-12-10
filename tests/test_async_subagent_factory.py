"""Tests for middleware used by sub-agent construction."""

from __future__ import annotations

from unittest.mock import MagicMock, patch

from jw.config import MemoryObservationWriter
from jw.memory import MemorySourceType


def _single_middleware(subagent: dict, class_name: str):
    matches = [m for m in subagent["middleware"] if type(m).__name__ == class_name]
    assert len(matches) == 1
    return matches[0]


def _assert_subagent_memory_middleware(subagent: dict, *, source_agent: str) -> None:
    memory_middleware = _single_middleware(subagent, "JWMemoryMiddleware")
    lifecycle_middleware = _single_middleware(
        subagent,
        "JWMemoryLifecycleMiddleware",
    )

    assert [tool.name for tool in memory_middleware.tools] == [
        "search_observations",
        "read_memory",
        "record_observation",
    ]
    assert lifecycle_middleware._source_type == MemorySourceType.SUBAGENT
    assert lifecycle_middleware._source_agent == source_agent
    assert lifecycle_middleware._project_id == memory_middleware.project_id


@patch("jw.agent._ensure_chat_model")
def test_inject_subagent_adds_memory_middleware(mock_model, tmp_path):
    mock_model.return_value = MagicMock(profile={"max_input_tokens": 200_000})

    from jw.agent import _inject_subagent_middleware

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    subs = [{"name": "test-agent"}]

    _inject_subagent_middleware(subs, workspace_dir=workspace)

    _assert_subagent_memory_middleware(subs[0], source_agent="test-agent")


@patch("jw.agent._ensure_chat_model")
@patch("jw.agent._ensure_config")
def test_terminal_guard_is_scoped_to_solar_experiment_subagent(
    mock_config, mock_model, tmp_path
):
    mock_model.return_value = MagicMock(profile={"max_input_tokens": 200_000})
    cfg = MagicMock()
    cfg.model = "qwen3.7-plus"
    cfg.subagent_model_call_limit = 13
    cfg.subagent_tool_call_limit = 9
    cfg.memory_profile_enabled = False
    cfg.memory_observations_enabled = False
    cfg.memory_observation_writer = MemoryObservationWriter.OFF
    cfg.memory_workers_enabled = False
    mock_config.return_value = cfg

    from jw.agent import _inject_subagent_middleware

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    subs = [{"name": "solar-experiment"}, {"name": "solar-data"}]

    _inject_subagent_middleware(subs, workspace_dir=workspace)

    _single_middleware(subs[0], "AutomaticExperimentTerminalGuardMiddleware")
    assert not [
        middleware
        for middleware in subs[1]["middleware"]
        if type(middleware).__name__ == "AutomaticExperimentTerminalGuardMiddleware"
    ]


@patch("jw.agent._ensure_chat_model")
@patch("jw.agent._ensure_config")
def test_inject_subagent_adds_configured_open_source_call_limits(
    mock_config, mock_model, tmp_path
):
    mock_model.return_value = MagicMock(profile={"max_input_tokens": 200_000})
    cfg = MagicMock()
    cfg.model = "qwen3.7-plus"
    cfg.subagent_model_call_limit = 13
    cfg.subagent_tool_call_limit = 9
    cfg.memory_profile_enabled = False
    cfg.memory_observations_enabled = False
    cfg.memory_observation_writer = MemoryObservationWriter.OFF
    cfg.memory_workers_enabled = False
    mock_config.return_value = cfg

    from jw.agent import _inject_subagent_middleware

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    subs = [{"name": "test-agent"}]
    _inject_subagent_middleware(subs, workspace_dir=workspace)

    model_limit = _single_middleware(subs[0], "ModelCallLimitMiddleware")
    tool_limit = _single_middleware(subs[0], "ToolCallLimitMiddleware")
    qwen_compat = _single_middleware(subs[0], "QwenToolCompatibilityMiddleware")
    assert model_limit.run_limit == 13
    assert model_limit.exit_behavior == "end"
    assert tool_limit.run_limit == 9
    assert tool_limit.exit_behavior == "continue"
    assert qwen_compat._default_model == "qwen3.7-plus"


@patch("jw.agent._ensure_chat_model")
@patch("jw.agent._ensure_config")
def test_hypothesis_subagent_reserves_finalization_model_calls(
    mock_config, mock_model, tmp_path
):
    mock_model.return_value = MagicMock(profile={"max_input_tokens": 200_000})
    cfg = MagicMock()
    cfg.model = "qwen3.7-plus"
    cfg.subagent_model_call_limit = 24
    cfg.subagent_tool_call_limit = 48
    cfg.memory_profile_enabled = False
    cfg.memory_observations_enabled = False
    cfg.memory_observation_writer = MemoryObservationWriter.OFF
    cfg.memory_workers_enabled = False
    mock_config.return_value = cfg

    from jw.agent import _inject_subagent_middleware

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    subs = [{"name": "solar-hypothesis"}]
    _inject_subagent_middleware(subs, workspace_dir=workspace)

    model_limit = _single_middleware(subs[0], "ModelCallLimitMiddleware")
    assert model_limit.run_limit == 32
    assert model_limit.exit_behavior == "end"


@patch("jw.agent._ensure_chat_model")
@patch("jw.agent._ensure_config")
def test_inject_subagent_omits_memory_middleware_when_memory_disabled(
    mock_config, mock_model, tmp_path
):
    mock_model.return_value = MagicMock(profile={"max_input_tokens": 200_000})
    cfg = MagicMock()
    cfg.memory_profile_enabled = False
    cfg.memory_observations_enabled = False
    cfg.memory_observation_writer = MemoryObservationWriter.ALL
    cfg.memory_workers_enabled = True
    cfg.auxiliary_model = ""
    cfg.auxiliary_provider = ""
    mock_config.return_value = cfg

    from jw.agent import _inject_subagent_middleware

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    subs = [{"name": "test-agent"}]

    _inject_subagent_middleware(subs, workspace_dir=workspace)

    assert not [
        m
        for m in subs[0]["middleware"]
        if type(m).__name__ in {"JWMemoryMiddleware", "JWMemoryLifecycleMiddleware"}
    ]


@patch("jw.agent._ensure_chat_model")
@patch("jw.agent._ensure_config")
def test_inject_subagent_worker_only_observation_writer_keeps_live_tool_off(
    mock_config, mock_model, tmp_path
):
    mock_model.return_value = MagicMock(profile={"max_input_tokens": 200_000})
    cfg = MagicMock()
    cfg.memory_profile_enabled = False
    cfg.memory_observations_enabled = True
    cfg.memory_observation_writer = MemoryObservationWriter.WORKER
    cfg.memory_workers_enabled = True
    cfg.auxiliary_model = ""
    cfg.auxiliary_provider = ""
    mock_config.return_value = cfg

    from jw.agent import _inject_subagent_middleware

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    subs = [{"name": "test-agent"}]

    _inject_subagent_middleware(subs, workspace_dir=workspace)

    memory_middleware = _single_middleware(subs[0], "JWMemoryMiddleware")
    lifecycle_middleware = _single_middleware(
        subs[0],
        "JWMemoryLifecycleMiddleware",
    )
    assert [tool.name for tool in memory_middleware.tools] == [
        "search_observations",
        "read_memory",
    ]
    assert lifecycle_middleware._source_type == MemorySourceType.SUBAGENT


@patch(
    "jw.middleware.create_tool_selector_middleware",
    return_value=[MagicMock()],
)
@patch("jw.agent._ensure_chat_model")
@patch("jw.agent._ensure_config")
def test_all_observation_writer_schedules_turn_worker_without_profile_memory(
    mock_config, mock_chat, mock_tool_selector
):
    cfg = MagicMock()
    cfg.enable_ask_user = False
    cfg.auto_mode = False
    cfg.auto_approve = False
    cfg.model_fallbacks = None
    cfg.memory_profile_enabled = False
    cfg.memory_observations_enabled = True
    cfg.memory_observation_writer = MemoryObservationWriter.ALL
    cfg.memory_workers_enabled = True
    cfg.auxiliary_model = ""
    cfg.auxiliary_provider = ""
    mock_config.return_value = cfg
    mock_chat.return_value = MagicMock(profile={"max_input_tokens": 200_000})

    from jw.agent import _get_default_middleware

    middleware = _get_default_middleware()
    memory_middleware = next(
        m for m in middleware if type(m).__name__ == "JWMemoryMiddleware"
    )

    assert [tool.name for tool in memory_middleware.tools] == [
        "search_observations",
        "read_memory",
        "record_observation",
    ]
    lifecycle_middleware = next(
        m for m in middleware if type(m).__name__ == "JWMemoryLifecycleMiddleware"
    )
    assert lifecycle_middleware._source_type == MemorySourceType.TURN


# ---------------------------------------------------------------------------
# Direct behavior test for ``_get_default_middleware`` filter
# ---------------------------------------------------------------------------
#
# The factory test above pins the *contract* (factory passes the flag).
# This test pins the *behavior* (the flag actually excludes
# AskUserMiddleware), so a future refactor that renames the flag or
# restructures the middleware list cannot silently re-introduce the
# interrupt-based deadlock.


@patch(
    "jw.middleware.create_tool_selector_middleware",
    return_value=[MagicMock()],
)
@patch("jw.agent._ensure_chat_model")
@patch("jw.agent._ensure_config")
def test_async_subagent_mode_filters_ask_user(
    mock_config, mock_chat, mock_tool_selector
):
    """``_get_default_middleware(for_async_subagent=True)`` must drop
    ``AskUserMiddleware`` even when ``enable_ask_user`` is on.

    Without mocking the middleware list itself: we let the real list be
    constructed and assert ``AskUserMiddleware`` is absent. Mocks here
    cover only the heavy dependencies (chat model, tool-selector) that
    the middleware list builder pulls in transitively.
    """
    cfg = MagicMock()
    cfg.enable_ask_user = True  # would normally include AskUserMiddleware
    cfg.auto_mode = False
    cfg.auto_approve = False
    cfg.model_fallbacks = None
    cfg.memory_profile_enabled = True
    cfg.memory_observations_enabled = True
    cfg.memory_observation_writer = MemoryObservationWriter.ALL
    cfg.memory_workers_enabled = True
    cfg.auxiliary_model = ""
    cfg.auxiliary_provider = ""
    mock_config.return_value = cfg
    mock_chat.return_value = MagicMock(profile={"max_input_tokens": 200_000})

    from jw.agent import _get_default_middleware
    from jw.middleware.ask_user import AskUserMiddleware

    # CLI / in-process path includes AskUserMiddleware …
    cli_mw = _get_default_middleware()
    assert any(isinstance(m, AskUserMiddleware) for m in cli_mw), (
        "Sanity check: with enable_ask_user=True and CLI mode, "
        "AskUserMiddleware should be present."
    )

    # … but the async-subagent path filters it out.
    async_mw = _get_default_middleware(for_async_subagent=True)
    assert not any(isinstance(m, AskUserMiddleware) for m in async_mw), (
        "AskUserMiddleware leaked into async sub-agent middleware — its "
        "interrupt() call deadlocks the deployed graph (no UI to resume)."
    )


@patch(
    "jw.middleware.create_tool_selector_middleware",
    return_value=[MagicMock()],
)
@patch("jw.agent._ensure_chat_model")
@patch("jw.agent._ensure_config")
def test_async_subagent_disables_tool_selector_stream_tracking(
    mock_config, mock_chat, mock_tool_selector
):
    """Async subagents still select tools, but must not drive main-agent UI state."""
    cfg = MagicMock()
    cfg.enable_ask_user = False
    cfg.auto_mode = False
    cfg.auto_approve = False
    cfg.model_fallbacks = None
    cfg.memory_profile_enabled = True
    cfg.memory_observations_enabled = True
    cfg.memory_observation_writer = MemoryObservationWriter.ALL
    cfg.memory_workers_enabled = True
    cfg.auxiliary_model = ""
    cfg.auxiliary_provider = ""
    mock_config.return_value = cfg
    mock_chat.return_value = MagicMock(profile={"max_input_tokens": 200_000})

    from jw.agent import _get_default_middleware

    _get_default_middleware(for_async_subagent=True)

    mock_tool_selector.assert_called_once()
    assert mock_tool_selector.call_args.kwargs["track_stream_selection"] is False


@patch(
    "jw.middleware.create_tool_selector_middleware",
    return_value=[MagicMock()],
)
@patch("jw.agent._ensure_chat_model")
@patch("jw.agent._ensure_config")
def test_deployed_solar_experiment_includes_terminal_guard(
    mock_config, mock_chat, _mock_tool_selector
):
    cfg = MagicMock()
    cfg.enable_ask_user = False
    cfg.auto_mode = False
    cfg.auto_approve = False
    cfg.model_fallbacks = None
    cfg.model = "qwen3.7-plus"
    cfg.memory_profile_enabled = False
    cfg.memory_observations_enabled = False
    cfg.memory_observation_writer = MemoryObservationWriter.OFF
    cfg.memory_workers_enabled = False
    cfg.auxiliary_model = ""
    cfg.auxiliary_provider = ""
    mock_config.return_value = cfg
    mock_chat.return_value = MagicMock(profile={"max_input_tokens": 200_000})

    from jw.agent import _get_default_middleware

    middleware = _get_default_middleware(
        for_async_subagent=True,
        memory_source_agent="solar-experiment",
    )

    assert (
        len(
            [
                item
                for item in middleware
                if type(item).__name__ == "AutomaticExperimentTerminalGuardMiddleware"
            ]
        )
        == 1
    )
