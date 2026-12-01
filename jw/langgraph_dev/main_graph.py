"""Lazy main graph factory shared by LangGraph runs and background warmup."""

from .runtime import resolve_graph


def jw_agent():
    """Register without constructing; share one graph with desktop warmup."""

    def build():
        from jw.agent import _get_default_agent, reload_agent_configuration

        # Construction is lazy and only happens for a cold or previously failed
        # graph. Re-read config here so a fixed model-management configuration
        # is used even when the retry is triggered by an ordinary run rather
        # than the explicit /api/runtime/retry endpoint.
        reload_agent_configuration()
        return _get_default_agent()

    return resolve_graph("JW", build)


__all__ = ["jw_agent"]
