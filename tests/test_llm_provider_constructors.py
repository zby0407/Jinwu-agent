"""Provider constructor compatibility without the LangChain umbrella package."""

import importlib
import subprocess
import sys
from unittest.mock import AsyncMock, MagicMock

import pytest
from langchain_core.messages import AIMessage
from starlette.applications import Starlette
from starlette.testclient import TestClient

from jw.llm import models


_CONSTRUCTORS = {
    "openai": ("langchain_openai", "ChatOpenAI"),
    "anthropic": ("langchain_anthropic", "ChatAnthropic"),
    "google-genai": ("langchain_google_genai", "ChatGoogleGenerativeAI"),
    "nvidia": ("langchain_nvidia_ai_endpoints", "ChatNVIDIA"),
    "ollama": ("langchain_ollama", "ChatOllama"),
    "openrouter": ("langchain_openrouter", "ChatOpenRouter"),
}
_PROVIDERS = sorted({provider for _, _, provider in models._MODEL_ENTRIES} | {"ollama"})


@pytest.fixture
def provider_environment(monkeypatch):
    for name in (
        "OPENAI_BASE_URL",
        "ANTHROPIC_BASE_URL",
        "OLLAMA_BASE_URL",
        "DASHSCOPE_BASE_URL",
        "MINIMAX_BASE_URL",
        "JW_USE_RESPONSES_API",
        "JW_REASONING_EFFORT",
    ):
        monkeypatch.delenv(name, raising=False)
    keys = {key for _, key in models._OPENAI_ROUTED_PROVIDERS.values()}
    keys.update(key for _, key in models._ANTHROPIC_ROUTED_PROVIDERS.values())
    keys.update(
        {
            "OPENAI_API_KEY",
            "ANTHROPIC_API_KEY",
            "GOOGLE_API_KEY",
            "NVIDIA_API_KEY",
            "OPENROUTER_API_KEY",
        }
    )
    for name in keys:
        monkeypatch.setenv(name, "test-provider-key")
    monkeypatch.setenv("CUSTOM_OPENAI_BASE_URL", "https://openai.example.com/v1")
    monkeypatch.setenv("CUSTOM_ANTHROPIC_BASE_URL", "https://anthropic.example.com")
    monkeypatch.setenv("JW_DASHSCOPE_PROXY_MODE", "env")


@pytest.mark.parametrize("provider", [*_CONSTRUCTORS, "google_genai", "OpenAI"])
def test_direct_constructor_receives_model_and_kwargs(provider, monkeypatch):
    module_name, class_name = _CONSTRUCTORS[provider.replace("_", "-").lower()]
    module = importlib.import_module(module_name)
    constructor = MagicMock()
    monkeypatch.setattr(module, class_name, constructor)
    options = {"temperature": 0, "max_tokens": 128, "timeout": 15, "max_retries": 0}

    result = models._create_chat_model(
        model="test-model", model_provider=provider, **options
    )

    constructor.assert_called_once_with(model="test-model", **options)
    assert result is constructor.return_value


@pytest.mark.parametrize("provider", _PROVIDERS)
def test_registered_providers_construct_real_models(provider, provider_environment):
    if provider == "ollama":
        name = model_id = "llama3.1:8b"
    else:
        name, model_id = models.get_models_for_provider(provider)[0]
    routed_provider = provider
    if provider in models._OPENAI_ROUTED_PROVIDERS:
        routed_provider = "openai"
    elif provider in models._ANTHROPIC_ROUTED_PROVIDERS:
        routed_provider = "anthropic"
    module_name, class_name = _CONSTRUCTORS[routed_provider]
    constructor = getattr(importlib.import_module(module_name), class_name)

    result = models.get_chat_model(name, provider=provider, temperature=0)

    assert isinstance(result, constructor)
    assert getattr(result, "model_name", getattr(result, "model", None)) == model_id


def test_unsupported_provider_has_clear_error():
    with pytest.raises(
        ValueError, match="Unsupported model provider.*unknown-provider"
    ):
        models.get_chat_model("test-model", provider="unknown-provider")


def test_model_factory_import_without_umbrella_package():
    result = subprocess.run(
        [
            sys.executable,
            "-c",
            """
import sys

class BlockLangChain:
    def find_spec(self, fullname, path=None, target=None):
        if fullname == "langchain" or fullname.startswith("langchain."):
            raise ImportError("LangChain umbrella package is unavailable")

sys.meta_path.insert(0, BlockLangChain())
from jw.llm.models import get_chat_model
model = get_chat_model("gpt-4o", provider="openai", api_key="test-key", temperature=0)
assert model.model_name == "gpt-4o"
assert model.temperature == 0
assert "langchain" not in sys.modules
""",
        ],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0, result.stderr


def test_title_generation_uses_provider_constructor(monkeypatch, provider_environment):
    from jw.http_api import thread_title_api
    from langchain_openai import ChatOpenAI

    invoke = AsyncMock(return_value=AIMessage(content="太阳耀斑样本核对"))
    constructor = MagicMock(wraps=ChatOpenAI)
    monkeypatch.setattr("langchain_openai.ChatOpenAI", constructor)
    monkeypatch.setattr(ChatOpenAI, "ainvoke", invoke)
    monkeypatch.setattr(
        thread_title_api,
        "_selected_model",
        lambda *_args: ("gpt-5-mini", "custom-openai"),
    )
    app = Starlette(routes=thread_title_api.THREAD_TITLE_ROUTES)

    response = TestClient(app).post(
        "/api/thread-titles/generate",
        json={"runtime": "codex", "context": "检查太阳耀斑样本。"},
    )

    assert response.status_code == 200
    assert response.json() == {"title": "太阳耀斑样本核对"}
    assert response.headers["Cache-Control"] == "no-store"
    assert constructor.call_args.kwargs == {
        "model": "gpt-5-mini",
        "temperature": 0,
        "base_url": "https://openai.example.com/v1",
        "api_key": "test-provider-key",
    }
    invoke.assert_awaited_once()
    messages = invoke.call_args.args[0]
    assert [message.type for message in messages] == ["system", "human"]
    assert "检查太阳耀斑样本。" in messages[1].content
