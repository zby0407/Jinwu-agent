"""HTTP adapters for the local daily papers store."""

from __future__ import annotations

import asyncio
import json
import urllib.parse
import urllib.request
from typing import Any

from filelock import Timeout
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

from jw import daily_papers

_NO_STORE = {"Cache-Control": "no-store"}


def _json(data: Any, *, status_code: int = 200) -> JSONResponse:
    return JSONResponse(data, status_code=status_code, headers=_NO_STORE)


def _translate_to_zh(text: str) -> str:
    cleaned = text.strip()
    if not cleaned:
        return ""
    params = urllib.parse.urlencode(
        {
            "client": "gtx",
            "sl": "auto",
            "tl": "zh-CN",
            "dt": "t",
            "q": cleaned[:4500],
        }
    )
    url = f"https://translate.googleapis.com/translate_a/single?{params}"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Mozilla/5.0"},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    segments = payload[0] if isinstance(payload, list) and payload else []
    return "".join(
        str(seg[0]) for seg in segments if isinstance(seg, list) and seg and seg[0]
    ).strip()


async def get_daily_papers(request: Request) -> JSONResponse:
    try:
        return _json(
            await asyncio.to_thread(lambda: daily_papers.snapshot(daily_papers.load()))
        )
    except (OSError, ValueError, TypeError, AttributeError):
        return _json({"error": "无法读取每日论文存储，请检查文件"}, status_code=503)


async def _submit(request: Request, action) -> JSONResponse:
    if (
        request.headers.get("origin")
        and request.headers.get("content-type", "").split(";")[0] != "application/json"
    ):
        return _json({"error": "请提交 JSON"}, status_code=415)
    try:
        raw = await request.body()
        body = json.loads(raw or b"{}")
        if not isinstance(body, dict):
            raise ValueError
    except ValueError:
        return _json({"error": "请求必须为 JSON 对象"}, status_code=400)
    try:
        return _json(await asyncio.to_thread(action, body))
    except daily_papers.InvalidPreferences as exc:
        return _json({"error": str(exc)}, status_code=400)
    except Timeout:
        return _json(
            {"error": "已有拉取或保存正在进行，请稍后查看推送记录"}, status_code=409
        )
    except (OSError, ValueError, TypeError, AttributeError):
        return _json({"error": "无法读写每日论文存储，请检查文件"}, status_code=503)


async def refresh_daily_papers(request: Request) -> JSONResponse:
    return await _submit(request, daily_papers.refresh)


async def generate_brief(request: Request) -> JSONResponse:
    return await _submit(request, daily_papers.read_brief)


async def update_preferences(request: Request) -> JSONResponse:
    return await _submit(request, daily_papers.update_preferences)


async def delete_issue(request: Request) -> JSONResponse:
    issue_id = request.path_params["issue_id"]

    def _delete() -> dict[str, Any]:
        with daily_papers.state_lock():
            state = daily_papers.load()
            state["issues"] = [i for i in state["issues"] if i.get("id") != issue_id]
            daily_papers.save(state)
            return {"status": "ok", "issues": state["issues"]}

    return _json(await asyncio.to_thread(_delete))


async def translate_paper(request: Request) -> JSONResponse:
    """Translate a paper's title and abstract into Chinese and cache it."""

    try:
        body = await request.json()
    except (json.JSONDecodeError, ValueError):
        return _json({"error": "request body must be JSON"}, status_code=400)

    issue_id = str(body.get("issue_id") or "").strip()
    paper_id = str(body.get("paper_id") or "").strip()
    title = str(body.get("title") or "").strip()
    abstract = str(body.get("abstract") or "").strip()
    if not title and not abstract:
        return _json({"error": "title or abstract is required"}, status_code=400)

    def _run() -> dict[str, Any]:
        title_zh = _translate_to_zh(title) if title else ""
        abstract_zh = _translate_to_zh(abstract) if abstract else ""
        if issue_id and paper_id:
            with daily_papers.state_lock():
                state = daily_papers.load()
                for issue in state["issues"]:
                    if issue["id"] == issue_id:
                        for paper in issue["papers"]:
                            if paper["id"] == paper_id:
                                paper.update(title_zh=title_zh, abstract_zh=abstract_zh)
                                daily_papers.save(state)
                                break
        return {
            "status": "ok",
            "paper_id": paper_id,
            "title_zh": title_zh,
            "abstract_zh": abstract_zh,
        }

    try:
        result = await asyncio.to_thread(_run)
    except Exception:
        return _json({"error": "翻译失败，请稍后重试"}, status_code=502)
    return _json(result)


DAILY_PAPERS_ROUTES = [
    Route("/api/daily-papers", get_daily_papers, methods=["GET"]),
    Route("/api/daily-papers/brief", generate_brief, methods=["POST"]),
    Route("/api/daily-papers/refresh", refresh_daily_papers, methods=["POST"]),
    Route("/api/daily-papers/preferences", update_preferences, methods=["PUT"]),
    Route("/api/daily-papers/translate", translate_paper, methods=["POST"]),
    Route("/api/daily-papers/issues/{issue_id}", delete_issue, methods=["DELETE"]),
]
