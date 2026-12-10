from jw.cli.agent import _load_agent


class TestLoadAgentEngine:
    def test_load_agent_returns_codex_context(self, tmp_path):
        from jw.config import JWConfig

        cfg = JWConfig(provider="openai", model="gpt-5.5")
        agent = _load_agent(workspace_dir=str(tmp_path), config=cfg)
        assert agent.workspace_dir == str(tmp_path)
        assert agent.config is cfg

    def test_load_agent_rejects_unsupported_codex_provider(self, tmp_path):
        import pytest

        from jw.config import JWConfig
        from jw.codex_runtime.service import UnsupportedCodexModelError

        with pytest.raises(UnsupportedCodexModelError):
            _load_agent(
                workspace_dir=str(tmp_path),
                config=JWConfig(provider="anthropic", model="claude-opus-5-5"),
            )
