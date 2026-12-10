import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from langchain_core.messages import HumanMessage

from jw.tools import flare_forecast
from jw.workspaces import ensure_thread_workspace


@pytest.mark.asyncio
async def test_forecast_tool_supports_codex_specialist_bridge(tmp_path, monkeypatch):
    from jw.codex_runtime.mcp_bridge import _invoke_specialist_tool_async

    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(tmp_path / "bindings"))
    base = tmp_path / "workspace"
    base.mkdir()
    binding = ensure_thread_workspace("flare-thread", base)
    root = Path(binding.workspace)
    prompt = "Please forecast solar flares for the next 24 hours"
    calls = []

    def execute(workspace, messages, call_id, model_factory, assets):
        calls.append((workspace, messages, call_id))
        assert flare_forecast.turn_id(messages)
        return {"status": "completed", "fixture": True}

    monkeypatch.setattr(flare_forecast, "execute_forecast", execute)

    result = json.loads(
        await _invoke_specialist_tool_async(
            flare_forecast.forecast_flare_24h,
            {"prompt": prompt},
            str(root),
            "solar-data",
        )
    )

    assert result == {"status": "completed", "fixture": True}
    assert len(calls) == 1
    assert calls[0][0] == root
    assert calls[0][1][0].content == prompt
    assert calls[0][2].startswith("mcp-flare-")
    assert "runtime" not in flare_forecast.forecast_flare_24h.args
    assert "config" not in flare_forecast.forecast_flare_24h.args


def test_forecast_tool_preserves_injected_runtime(tmp_path, monkeypatch):
    runtime = SimpleNamespace(
        config={"configurable": {"thread_id": "existing-thread"}},
        state={
            "messages": [
                HumanMessage(
                    content="Please forecast solar flares for the next 24 hours",
                    id="existing-message",
                )
            ]
        },
        tool_call_id="existing-call",
    )
    calls = []
    monkeypatch.setattr(
        flare_forecast,
        "workspace_root_from_config",
        lambda config: tmp_path if config is runtime.config else None,
    )

    def execute(root, messages, call_id, model_factory, assets):
        calls.append((root, messages, call_id))
        return {"status": "completed", "fixture": True}

    monkeypatch.setattr(flare_forecast, "execute_forecast", execute)

    result = json.loads(flare_forecast.forecast_flare_24h.invoke({"runtime": runtime}))

    assert result == {"status": "completed", "fixture": True}
    assert calls == [(tmp_path, runtime.state["messages"], "existing-call")]
