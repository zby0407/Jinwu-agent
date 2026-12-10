from __future__ import annotations

from types import SimpleNamespace

import pytest
from starlette.testclient import TestClient

from jw.langgraph_dev.http import app
from jw.langgraph_dev.thread_title_api import (
    MAX_TITLE_CONTEXT_CHARS,
    clean_thread_title,
)


def test_clean_thread_title_removes_markdown_quotes_controls_and_limits_length():
    value = clean_thread_title("```text\n### 标题： “耀斑预测\x00数据整理”\n```")

    assert value == "耀斑预测数据整理"
    assert len(clean_thread_title("太" * 50)) == 32
    assert clean_thread_title("```\n```") == ""


def test_generate_thread_title_uses_selected_model_without_agent_transcript(
    monkeypatch,
):
    import jw.langgraph_dev.thread_title_api as title_api

    monkeypatch.setenv("JW_AGENT_RUNTIME", "deepagents")
    selected: list[tuple[str, str, str | None]] = []
    model_options: list[dict[str, object]] = []
    invocations: list[list[object]] = []

    def selected_model(runtime, model, provider):
        selected.append((runtime, model, provider))
        return model, provider

    class FakeModel:
        async def ainvoke(self, messages):
            invocations.append(messages)
            return SimpleNamespace(content="**“太阳耀斑样本核对”**")

    def get_chat_model(**kwargs):
        model_options.append(kwargs)
        return FakeModel()

    monkeypatch.setattr(title_api, "_selected_model", selected_model)
    monkeypatch.setattr(
        "jw.llm.models.get_chat_model",
        get_chat_model,
    )

    response = TestClient(app).post(
        "/api/thread-titles/generate",
        json={
            "runtime": "codex",
            "model": "selected-model",
            "provider": "custom-openai",
            "context": "检查本地太阳耀斑样本的时间范围和质量。",
        },
    )

    assert response.status_code == 200
    assert response.json() == {"title": "太阳耀斑样本核对"}
    assert selected == [("codex", "selected-model", "custom-openai")]
    assert model_options == [
        {"model": "selected-model", "provider": "custom-openai", "temperature": 0}
    ]
    assert response.headers["Cache-Control"] == "no-store"
    assert len(invocations) == 1
    assert "检查本地太阳耀斑样本" in invocations[0][1].content
    assert "thread_id" not in invocations[0][1].content


def test_generate_thread_title_rejects_empty_or_oversized_context(monkeypatch):
    import jw.langgraph_dev.thread_title_api as title_api

    monkeypatch.setenv("JW_AGENT_RUNTIME", "deepagents")
    monkeypatch.setattr(
        title_api,
        "_selected_model",
        lambda *_args: ("model", "provider"),
    )
    monkeypatch.setattr(
        "jw.llm.models.get_chat_model",
        lambda **_kwargs: (_ for _ in ()).throw(AssertionError("must not call model")),
    )
    client = TestClient(app)

    empty = client.post(
        "/api/thread-titles/generate",
        json={"runtime": "codex", "context": "  "},
    )
    oversized = client.post(
        "/api/thread-titles/generate",
        json={
            "runtime": "codex",
            "context": "x" * (MAX_TITLE_CONTEXT_CHARS + 1),
        },
    )

    assert empty.status_code == 400
    assert oversized.status_code == 413


@pytest.mark.parametrize("runtime", ["deepagents", "unknown", None])
def test_generate_thread_title_rejects_runtime_mismatch(monkeypatch, runtime):
    import jw.langgraph_dev.thread_title_api as title_api

    monkeypatch.setenv("JW_AGENT_RUNTIME", "deepagents")
    monkeypatch.setattr(
        title_api,
        "_selected_model",
        lambda *_args: (_ for _ in ()).throw(AssertionError("must not call model")),
    )

    response = TestClient(app).post(
        "/api/thread-titles/generate",
        json={"runtime": runtime, "context": "整理观测数据"},
    )

    assert response.status_code == 409


def test_codex_title_model_uses_only_supported_current_provider(monkeypatch):
    import jw.config
    from jw.langgraph_dev.thread_title_api import _selected_model

    monkeypatch.setattr(
        jw.config,
        "get_effective_config",
        lambda: SimpleNamespace(model="default", provider="custom-openai"),
    )

    assert _selected_model("codex", "autoclaw-cn/zai_auto", "custom-openai") == (
        "autoclaw-cn/zai_auto",
        "custom-openai",
    )
