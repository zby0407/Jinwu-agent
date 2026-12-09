"""Isolated title generation for the WebUI thread sidebar."""

from __future__ import annotations

import asyncio
import os
import re
import unicodedata
from typing import Any

from langchain_core.messages import HumanMessage, SystemMessage
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

MAX_TITLE_CONTEXT_CHARS = 8_000
MAX_TITLE_LENGTH = 32

_SYSTEM_PROMPT = (
    "你只负责为研究/编程会话生成一个简短、准确、易扫读的中文标题。"
    "概括用户真正要做的事，优先保留关键对象与目标；不要回复请求，不要添加解释、"
    "引号、Markdown 或“新会话”等泛化词。只输出一行标题，最多 20 个汉字。"
)


def clean_thread_title(value: Any) -> str:
    """Normalize a provider response into a single safe sidebar title."""
    if isinstance(value, list):
        value = "".join(
            str(part.get("text") or "")
            for part in value
            if isinstance(part, dict) and isinstance(part.get("text"), str)
        )
    if not isinstance(value, str):
        return ""

    text = value.strip()
    text = re.sub(r"^```(?:\w+)?\s*|\s*```$", "", text)
    text = text.splitlines()[0].strip() if text else ""
    text = re.sub(r"^\s{0,3}(?:#{1,6}\s*|[-*+]\s+|>\s*)", "", text)
    text = re.sub(r"^(?:标题|会话标题|title)\s*[:：]\s*", "", text, flags=re.IGNORECASE)
    text = text.strip().strip("`*_~")
    text = text.strip(" \t\r\n\"'“”‘’「」『』")
    text = "".join(
        char for char in text if unicodedata.category(char) not in {"Cc", "Cf", "Cs"}
    )
    text = re.sub(r"\s+", " ", text).strip()
    return text[:MAX_TITLE_LENGTH].strip()


def _selected_model(
    runtime: str, model: str | None, provider: str | None
) -> tuple[str, str | None]:
    from jw.config import get_effective_config
    from jw.llm.models import validate_model_override

    config = get_effective_config()
    selected_model = model or config.model
    selected_provider = provider or config.provider

    if runtime == "codex":
        from jw.codex_runtime.service import map_jw_model

        mapped = map_jw_model(selected_provider, selected_model)
        if mapped is None:
            raise ValueError("The active Codex model is unavailable.")
        codex_provider, codex_model = mapped
        return codex_model, (
            "custom-openai" if codex_provider == "custom" else "openai"
        )
    return validate_model_override(selected_model, selected_provider)


async def post_generate_thread_title(request: Request) -> JSONResponse:
    try:
        body = await request.json()
    except Exception:
        return JSONResponse({"error": "请求内容不是有效 JSON。"}, status_code=400)

    if not isinstance(body, dict):
        return JSONResponse({"error": "请求内容必须是 JSON 对象。"}, status_code=400)
    context = body.get("context")
    if not isinstance(context, str) or not context.strip():
        return JSONResponse(
            {"error": "缺少可用于生成标题的消息内容。"}, status_code=400
        )
    context = context.strip()
    if len(context) > MAX_TITLE_CONTEXT_CHARS:
        return JSONResponse({"error": "标题上下文过长。"}, status_code=413)

    requested_runtime = body.get("runtime")
    runtime = os.environ.get("JW_AGENT_RUNTIME", "codex")
    if requested_runtime not in {"codex", "deepagents"} or requested_runtime != runtime:
        return JSONResponse(
            {"error": "当前会话运行时已变化，请重试。"}, status_code=409
        )

    model = body.get("model")
    provider = body.get("provider")
    if model is not None and (
        not isinstance(model, str) or not model.strip() or len(model) > 200
    ):
        return JSONResponse({"error": "模型选择无效。"}, status_code=400)
    if provider is not None and (
        not isinstance(provider, str) or not provider.strip() or len(provider) > 100
    ):
        return JSONResponse({"error": "模型提供方无效。"}, status_code=400)

    try:
        selected_model, selected_provider = await asyncio.to_thread(
            _selected_model,
            runtime,
            model.strip() if isinstance(model, str) else None,
            provider.strip() if isinstance(provider, str) else None,
        )
        from jw.llm.models import get_chat_model

        chat_model = await asyncio.to_thread(
            get_chat_model,
            model=selected_model,
            provider=selected_provider,
            temperature=0,
        )
        async with asyncio.timeout(30):
            response = await chat_model.ainvoke(
                [
                    SystemMessage(content=_SYSTEM_PROMPT),
                    HumanMessage(content=f"用户消息：\n{context}"),
                ]
            )
        title = clean_thread_title(getattr(response, "content", response))
    except (ValueError, TypeError):
        return JSONResponse({"error": "当前模型不支持标题生成。"}, status_code=400)
    except RuntimeError as exc:
        from jw.codex_runtime.service import CodexRuntimeError

        if isinstance(exc, CodexRuntimeError):
            return JSONResponse({"error": "当前模型不支持标题生成。"}, status_code=400)
        return JSONResponse({"error": "标题生成暂时不可用。"}, status_code=503)
    except Exception:
        return JSONResponse({"error": "标题生成暂时不可用。"}, status_code=503)

    if not title:
        return JSONResponse({"error": "模型未生成有效标题。"}, status_code=502)
    return JSONResponse({"title": title}, headers={"Cache-Control": "no-store"})


THREAD_TITLE_ROUTES = [
    Route(
        "/api/thread-titles/generate",
        post_generate_thread_title,
        methods=["POST"],
    ),
]
