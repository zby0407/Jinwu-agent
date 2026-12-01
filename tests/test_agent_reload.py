"""Regression tests for explicit deployed-agent configuration reloads."""

from types import SimpleNamespace
from unittest.mock import patch

import jw.agent as agent_mod


def test_reload_agent_configuration_invalidates_cached_agent_state(monkeypatch):
    stale_config = SimpleNamespace(model="old-model", provider="old-provider")
    fresh_config = SimpleNamespace(model="new-model", provider="new-provider")
    monkeypatch.setattr(agent_mod, "_config", stale_config, raising=False)
    monkeypatch.setattr(agent_mod, "_chat_model", object(), raising=False)
    monkeypatch.setattr(
        agent_mod, "_chat_model_key", ("old-model", "old-provider"), raising=False
    )
    monkeypatch.setattr(agent_mod, "_auxiliary_chat_model", object(), raising=False)
    monkeypatch.setattr(
        agent_mod,
        "_auxiliary_chat_model_key",
        ("old-model", "old-provider"),
        raising=False,
    )
    monkeypatch.setattr(agent_mod, "_jw_agent", object(), raising=False)

    with (
        patch("jw.agent.get_effective_config", return_value=fresh_config),
        patch("jw.agent.apply_config_to_env") as apply_env,
    ):
        result = agent_mod.reload_agent_configuration()

    assert result is fresh_config
    assert agent_mod._config is fresh_config
    assert agent_mod._chat_model is None
    assert agent_mod._chat_model_key is None
    assert agent_mod._auxiliary_chat_model is None
    assert agent_mod._auxiliary_chat_model_key is None
    assert agent_mod._jw_agent is None
    apply_env.assert_called_once_with(fresh_config)
