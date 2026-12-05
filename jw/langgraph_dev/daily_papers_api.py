"""Standalone REST API for the Daily Papers feature.

Fetches structured papers directly from the arXiv Atom API based on the user's
configured research topics, persists daily issues as structured JSON under
``~/.jw/daily_papers.json`` (or ``$JW_DATA_DIR/daily_papers.json``), and serves
them directly to the WebUI without any Markdown parsing or cron dependency.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.routing import Route

_NO_STORE = {"Cache-Control": "no-store"}
_ARXIV_API = "https://export.arxiv.org/api/query"
_ATOM_NS = {
    "atom": "http://www.w3.org/2005/Atom",
    "arxiv": "http://arxiv.org/schemas/atom",
}

_DEFAULT_PREFERENCES: dict[str, Any] = {
    "topics": [
        "solar cycle",
        "solar flare forecasting",
        "F10.7",
        "sunspot",
        "solar magnetic field",
    ],
    "query": "",
    "limit": 10,
}


def _json(data: Any, *, status_code: int = 200) -> JSONResponse:
    return JSONResponse(data, status_code=status_code, headers=_NO_STORE)


def _store_path() -> Path:
    override = os.getenv("JW_DATA_DIR")
    base = Path(override).expanduser() if override else Path.home() / ".jw"
    return base / "daily_papers.json"


def _load_state() -> dict[str, Any]:
    path = _store_path()
    if not path.is_file():
        return {
            "preferences": dict(_DEFAULT_PREFERENCES),
            "issues": [],
        }
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            raise ValueError("invalid format")
        prefs = raw.get("preferences")
        if not isinstance(prefs, dict):
            prefs = dict(_DEFAULT_PREFERENCES)
        else:
            prefs = {
                "topics": [
                    str(t).strip()
                    for t in (prefs.get("topics") or _DEFAULT_PREFERENCES["topics"])
                    if str(t).strip()
                ],
                "query": str(prefs.get("query") or "").strip(),
                "limit": max(1, min(int(prefs.get("limit") or 10), 30)),
            }
        issues = raw.get("issues") if isinstance(raw.get("issues"), list) else []
        return {"preferences": prefs, "issues": issues}
    except Exception:
        return {
            "preferences": dict(_DEFAULT_PREFERENCES),
            "issues": [],
        }


def _save_state(state: dict[str, Any]) -> None:
    path = _store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)


def _build_arxiv_query(topics: list[str], custom_query: str) -> str:
    if custom_query.strip():
        return custom_query.strip()
    cleaned = [t.strip() for t in topics if t.strip()]
    if not cleaned:
        cleaned = list(_DEFAULT_PREFERENCES["topics"])
    clauses = []
    for term in cleaned:
        if " " in term:
            clauses.append(f'all:"{term}"')
        else:
            clauses.append(f"all:{term}")
    return " OR ".join(clauses)


def _fetch_arxiv_papers(
    *,
    topics: list[str],
    custom_query: str,
    limit: int,
) -> list[dict[str, Any]]:
    search_query = _build_arxiv_query(topics, custom_query)
    params = urllib.parse.urlencode(
        {
            "search_query": search_query,
            "start": 0,
            "max_results": max(1, min(limit, 30)),
            "sortBy": "submittedDate",
            "sortOrder": "descending",
        }
    )
    url = f"{_ARXIV_API}?{params}"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Jinwu-DailyPapers/1.0 (+https://github.com)"},
    )
    with urllib.request.urlopen(req, timeout=6) as resp:
        xml_bytes = resp.read()

    root = ET.fromstring(xml_bytes)
    papers: list[dict[str, Any]] = []
    for entry in root.findall("atom:entry", _ATOM_NS):
        raw_id = (
            entry.findtext("atom:id", default="", namespaces=_ATOM_NS) or ""
        ).strip()
        arxiv_match = re.search(r"arxiv\.org/abs/([^\s/?#]+)", raw_id, re.I)
        arxiv_id = arxiv_match.group(1) if arxiv_match else ""
        title = re.sub(
            r"\s+",
            " ",
            (
                entry.findtext("atom:title", default="", namespaces=_ATOM_NS) or ""
            ).strip(),
        )
        if not title:
            continue
        abstract = re.sub(
            r"\s+",
            " ",
            (
                entry.findtext("atom:summary", default="", namespaces=_ATOM_NS) or ""
            ).strip(),
        )
        published_raw = (
            entry.findtext("atom:published", default="", namespaces=_ATOM_NS) or ""
        ).strip()
        published = published_raw[:10] if len(published_raw) >= 10 else published_raw
        year = int(published[:4]) if re.match(r"^\d{4}", published) else None

        authors = [
            (a.findtext("atom:name", default="", namespaces=_ATOM_NS) or "").strip()
            for a in entry.findall("atom:author", _ATOM_NS)
        ]
        authors = [a for a in authors if a]

        doi = (
            entry.findtext("arxiv:doi", default="", namespaces=_ATOM_NS) or ""
        ).strip()
        categories = [
            str(c.attrib.get("term") or "").strip()
            for c in entry.findall("atom:category", _ATOM_NS)
            if c.attrib.get("term")
        ]

        abs_url = f"https://arxiv.org/abs/{arxiv_id}" if arxiv_id else raw_id
        pdf_url = f"https://arxiv.org/pdf/{arxiv_id}" if arxiv_id else ""
        source_id = (
            f"arxiv:{arxiv_id}"
            if arxiv_id
            else (f"doi:{doi.lower()}" if doi else raw_id)
        )

        papers.append(
            {
                "id": source_id,
                "source_id": source_id,
                "title": title,
                "authors": authors,
                "published": published,
                "year": year,
                "url": abs_url,
                "pdf_url": pdf_url,
                "doi": doi,
                "arxiv_id": arxiv_id,
                "provider": "arxiv",
                "categories": categories[:4],
                "abstract": abstract,
            }
        )
    return papers


def _reconstruct_openalex_abstract(inv_index: dict[str, Any] | None) -> str:
    if not isinstance(inv_index, dict) or not inv_index:
        return ""
    pairs: list[tuple[int, str]] = []
    for word, positions in inv_index.items():
        if isinstance(positions, list):
            for pos in positions:
                if isinstance(pos, int):
                    pairs.append((pos, str(word)))
    pairs.sort(key=lambda x: x[0])
    return " ".join(w for _, w in pairs)


def _fetch_openalex_papers(
    *,
    topics: list[str],
    custom_query: str,
    limit: int,
) -> list[dict[str, Any]]:
    query = custom_query.strip() or " ".join(topics[:3]) or "solar flare forecasting"
    params = urllib.parse.urlencode(
        {
            "search": query,
            "sort": "publication_date:desc",
            "per-page": max(1, min(limit, 30)),
        }
    )
    url = f"https://api.openalex.org/works?{params}"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Jinwu-DailyPapers/1.0 (mailto:research@jinwu.local)"},
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    papers: list[dict[str, Any]] = []
    for item in data.get("results") or []:
        title = str(item.get("display_name") or item.get("title") or "").strip()
        if not title:
            continue
        doi_raw = str(item.get("doi") or "").strip()
        doi = re.sub(r"^https?://doi\.org/", "", doi_raw, flags=re.I)
        work_id = str(item.get("id") or "").rsplit("/", 1)[-1]
        published = str(item.get("publication_date") or "").strip()
        year = item.get("publication_year")
        authors = [
            str((a.get("author") or {}).get("display_name") or "").strip()
            for a in (item.get("authorships") or [])
        ]
        authors = [a for a in authors if a]
        primary_loc = item.get("primary_location") or {}
        landing_url = str(
            primary_loc.get("landing_page_url") or doi_raw or item.get("id") or ""
        )
        pdf_url = str(primary_loc.get("pdf_url") or "")
        abstract = _reconstruct_openalex_abstract(item.get("abstract_inverted_index"))
        concepts = [
            str(c.get("display_name") or "").strip()
            for c in (item.get("topics") or item.get("concepts") or [])[:4]
            if c.get("display_name")
        ]
        source_id = f"doi:{doi.lower()}" if doi else f"openalex:{work_id}"
        papers.append(
            {
                "id": source_id,
                "source_id": source_id,
                "title": title,
                "authors": authors,
                "published": published,
                "year": int(year) if isinstance(year, int) else None,
                "url": landing_url,
                "pdf_url": pdf_url,
                "doi": doi,
                "arxiv_id": "",
                "provider": "openalex",
                "categories": concepts,
                "abstract": abstract
                or "（OpenAlex 未提供全文摘要，请点击原文链接查看。）",
            }
        )
    return papers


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


def _build_ai_brief(papers: list[dict[str, Any]], topics: list[str]) -> str:
    if not papers:
        return "本期暂无匹配论文，可点击右上角「研究主题」调整关键词后重新拉取。"
    cat_counts: dict[str, int] = {}
    for p in papers:
        for c in p.get("categories") or []:
            cat_counts[c] = cat_counts.get(c, 0) + 1
    top_cats = [k for k, _ in sorted(cat_counts.items(), key=lambda kv: -kv[1])[:4]]
    topic_str = "、".join(topics[:4]) if topics else "太阳物理与机器学习"
    cat_str = "、".join(top_cats) if top_cats else "太阳活动与时序建模"
    years = sorted({int(p["year"]) for p in papers if p.get("year")}, reverse=True)
    year_span = (
        f"{years[-1]}–{years[0]}"
        if len(years) > 1
        else (str(years[0]) if years else "近期")
    )
    return (
        f"本期共收录 {len(papers)} 篇最新文献（覆盖 {year_span}），围绕「{topic_str}」展开。"
        f"核心研究热点集中在 {cat_str} 等方向，涵盖观测数据建模、活动周/耀斑预测与物理机理分析。"
        f"建议优先浏览顶部高相关论文，并将关键文献一键沉淀至文献库或 LLM Wiki 形成持续研究闭环。"
    )


def _refresh_today(body: dict[str, Any]) -> dict[str, Any]:
    state = _load_state()
    prefs = dict(state["preferences"])
    if isinstance(body.get("topics"), list):
        prefs["topics"] = [str(t).strip() for t in body["topics"] if str(t).strip()]
    if "query" in body and body["query"] is not None:
        prefs["query"] = str(body["query"]).strip()
    if body.get("limit") is not None:
        try:
            prefs["limit"] = max(1, min(int(body["limit"]), 30))
        except (TypeError, ValueError):
            pass

    try:
        papers = _fetch_arxiv_papers(
            topics=prefs["topics"],
            custom_query=prefs["query"],
            limit=prefs["limit"],
        )
    except Exception:
        papers = []
    if not papers:
        papers = _fetch_openalex_papers(
            topics=prefs["topics"],
            custom_query=prefs["query"],
            limit=prefs["limit"],
        )

    now = datetime.now(timezone.utc)
    today = now.strftime("%Y-%m-%d")
    issue = {
        "id": today,
        "date": today,
        "title": f"{today} · 每日论文",
        "topics": prefs["topics"],
        "query": prefs["query"],
        "ai_brief": _build_ai_brief(papers, prefs["topics"]),
        "fetched_at": now.isoformat().replace("+00:00", "Z"),
        "papers": papers,
    }

    issues = [i for i in state["issues"] if i.get("id") != today]
    issues.insert(0, issue)
    issues = issues[:30]

    new_state = {"preferences": prefs, "issues": issues}
    _save_state(new_state)

    kb_sync = _sync_papers_to_kb(papers)
    return {"status": "ok", "issue": issue, "kb_sync": kb_sync, **new_state}


def _sync_papers_to_kb(papers: list[dict[str, Any]]) -> dict[str, Any]:
    """Best-effort ingest of fetched daily papers into the Knowledge Base."""

    if not papers:
        return {"synced": 0, "skipped": 0, "growth_triggered": False}
    try:
        from jw.langgraph_dev.knowledge_api import _ingest_source, _run_growth_cycle
    except Exception:
        return {"synced": 0, "skipped": len(papers), "growth_triggered": False}

    synced = 0
    skipped = 0
    for paper in papers:
        try:
            _ingest_source(
                {
                    "source_id": paper.get("source_id") or paper.get("id") or "",
                    "title": paper.get("title") or "",
                    "authors": paper.get("authors") or [],
                    "year": paper.get("year"),
                    "publication_date": paper.get("published") or "",
                    "doi": paper.get("doi") or "",
                    "url": paper.get("url") or "",
                    "abstract": paper.get("abstract") or "",
                    "provider": paper.get("provider") or "arxiv",
                }
            )
            synced += 1
        except Exception:
            skipped += 1

    growth_triggered = False
    if synced > 0:
        try:
            growth_res = _run_growth_cycle()
            growth_triggered = growth_res.get("status") == "ok"
        except Exception:
            growth_triggered = False

    return {
        "synced": synced,
        "skipped": skipped,
        "growth_triggered": growth_triggered,
    }


async def get_daily_papers(request: Request) -> JSONResponse:
    """Return stored daily paper issues and topic preferences."""

    state = await asyncio.to_thread(_load_state)
    return _json(state)


async def refresh_daily_papers(request: Request) -> JSONResponse:
    """Fetch fresh structured papers from arXiv and save as today's issue."""

    body: dict[str, Any] = {}
    try:
        raw = await request.body()
        if raw.strip():
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                body = parsed
    except (json.JSONDecodeError, ValueError):
        return _json({"error": "request body must be JSON"}, status_code=400)

    try:
        result = await asyncio.to_thread(_refresh_today, body)
    except Exception as exc:
        return _json({"error": f"拉取论文失败: {exc}"}, status_code=502)
    return _json(result)


async def update_preferences(request: Request) -> JSONResponse:
    """Update topic preferences without fetching."""

    try:
        body = await request.json()
    except (json.JSONDecodeError, ValueError):
        return _json({"error": "request body must be JSON"}, status_code=400)

    def _save() -> dict[str, Any]:
        state = _load_state()
        prefs = dict(state["preferences"])
        if isinstance(body.get("topics"), list):
            prefs["topics"] = [str(t).strip() for t in body["topics"] if str(t).strip()]
        if "query" in body and body["query"] is not None:
            prefs["query"] = str(body["query"]).strip()
        if body.get("limit") is not None:
            prefs["limit"] = max(1, min(int(body["limit"]), 30))
        state["preferences"] = prefs
        _save_state(state)
        return {"status": "ok", "preferences": prefs}

    return _json(await asyncio.to_thread(_save))


async def delete_issue(request: Request) -> JSONResponse:
    """Delete one stored daily paper issue by id."""

    issue_id = request.path_params["issue_id"]

    def _delete() -> dict[str, Any]:
        state = _load_state()
        state["issues"] = [i for i in state["issues"] if i.get("id") != issue_id]
        _save_state(state)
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
            state = _load_state()
            updated = False
            for issue in state["issues"]:
                if issue.get("id") == issue_id:
                    for paper in issue.get("papers") or []:
                        if paper.get("id") == paper_id:
                            paper["title_zh"] = title_zh
                            paper["abstract_zh"] = abstract_zh
                            updated = True
                            break
            if updated:
                _save_state(state)
        return {
            "status": "ok",
            "paper_id": paper_id,
            "title_zh": title_zh,
            "abstract_zh": abstract_zh,
        }

    try:
        result = await asyncio.to_thread(_run)
    except Exception as exc:
        return _json({"error": f"翻译失败: {exc}"}, status_code=502)
    return _json(result)


DAILY_PAPERS_ROUTES = [
    Route("/api/daily-papers", get_daily_papers, methods=["GET"]),
    Route("/api/daily-papers/refresh", refresh_daily_papers, methods=["POST"]),
    Route("/api/daily-papers/preferences", update_preferences, methods=["PUT"]),
    Route("/api/daily-papers/translate", translate_paper, methods=["POST"]),
    Route("/api/daily-papers/issues/{issue_id}", delete_issue, methods=["DELETE"]),
]
