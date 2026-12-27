"""Bounded arXiv and OpenAlex lookups for a single Daily Papers issue."""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import date, timedelta
from typing import Any

from jw.literature_credentials import credential_value

_ARXIV_API = "https://export.arxiv.org/api/query"
_OPENALEX_API = "https://api.openalex.org"
MISSING_ABSTRACT = "（OpenAlex 未提供全文摘要，请点击原文链接查看。）"
_ATOM_NS = {
    "atom": "http://www.w3.org/2005/Atom",
    "arxiv": "http://arxiv.org/schemas/atom",
}
_MAX_BYTES = 8 * 1024 * 1024
_ARXIV_ID = re.compile(
    r"(?:arxiv:\s*|https?://(?:www\.|export\.)?arxiv\.org/(?:abs|pdf)/|10\.48550/arxiv\.)?"
    r"((?:\d{4}\.\d{4,5}|[a-z][a-z0-9.-]*/\d{7})(?:v\d+)?)(?:\.pdf)?(?:[?#].*)?",
    re.IGNORECASE,
)


def _text(value: Any) -> str:
    return " ".join(value.split()) if isinstance(value, str) else ""


def _doi(value: str) -> str:
    return re.sub(
        r"^(?:doi:\s*)?(?:https?://(?:dx\.)?doi\.org/)?", "", value, flags=re.IGNORECASE
    )


def paper_keys(paper: dict) -> set[str]:
    """Return all comparable identities, including legacy URL and versioned IDs."""
    keys = set()
    for field in ("id", "source_id", "doi", "arxiv_id", "url", "pdf_url"):
        value = _text(paper.get(field)).casefold()
        if not value:
            continue
        if field in ("id", "source_id"):
            keys.add(value)
        identifier = _doi(value)
        if identifier.startswith("10.") and "/" in identifier:
            keys.add(f"doi:{identifier}")
        if match := _ARXIV_ID.fullmatch(identifier):
            base = re.sub(r"v\d+$", "", match[1])
            keys.add(f"arxiv:{base}")
        if match := re.fullmatch(
            r"(?:openalex:|https?://openalex\.org/)?(w\d+)", value
        ):
            keys.add(f"openalex:{match[1]}")
    return keys


def _get(url: str, params: dict, timeout: float) -> bytes:
    req = urllib.request.Request(
        f"{url}?{urllib.parse.urlencode(params)}",
        headers={"User-Agent": "Jinwu-DailyPapers/1.0 (+https://github.com)"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as response:
        data = response.read(_MAX_BYTES + 1)
    if len(data) > _MAX_BYTES:
        raise ValueError("Response too large")
    return data


def _build_arxiv_query(topics: list[str], custom_query: str) -> str:
    if custom_query.strip():
        return custom_query.strip()
    return " OR ".join(
        f'all:"{term}"' if " " in term else f"all:{term}" for term in topics
    )


def _fetch_arxiv_papers(topics: list[str], custom_query: str, count: int) -> list[dict]:
    params = {
        "search_query": _build_arxiv_query(topics, custom_query),
        "start": 0,
        "max_results": count,
        "sortBy": "submittedDate",
        "sortOrder": "descending",
    }
    root = ET.fromstring(_get(_ARXIV_API, params, timeout=6))
    if root.tag != f"{{{_ATOM_NS['atom']}}}feed":
        raise ValueError("Unexpected Atom feed")
    papers = []
    for entry in root.findall("atom:entry", _ATOM_NS)[:count]:
        raw_id = _text(entry.findtext("atom:id", namespaces=_ATOM_NS))
        if "arxiv.org/api/errors" in raw_id:
            raise ValueError("arXiv query rejected")
        match = _ARXIV_ID.fullmatch(raw_id)
        title = _text(entry.findtext("atom:title", namespaces=_ATOM_NS))
        if not title or not match:
            continue
        arxiv_id = match[1]
        published = _text(entry.findtext("atom:published", namespaces=_ATOM_NS))[:10]
        authors = [
            _text(a.findtext("atom:name", namespaces=_ATOM_NS))
            for a in entry.findall("atom:author", _ATOM_NS)
        ]
        categories = [
            c.attrib["term"]
            for c in entry.findall("atom:category", _ATOM_NS)
            if c.attrib.get("term")
        ]
        papers.append(
            {
                "id": f"arxiv:{arxiv_id}",
                "source_id": f"arxiv:{arxiv_id}",
                "title": title,
                "authors": [a for a in authors if a],
                "published": published,
                "year": int(published[:4]) if re.match(r"^\d{4}", published) else None,
                "url": f"https://arxiv.org/abs/{arxiv_id}",
                "pdf_url": f"https://arxiv.org/pdf/{arxiv_id}",
                "doi": _text(entry.findtext("arxiv:doi", namespaces=_ATOM_NS)),
                "arxiv_id": arxiv_id,
                "provider": "arxiv",
                "categories": categories[:4],
                "abstract": _text(entry.findtext("atom:summary", namespaces=_ATOM_NS)),
            }
        )
    return papers


def _openalex(endpoint: str, params: dict, timeout: float) -> list[dict]:
    if key := credential_value("openalex"):
        params = {**params, "api_key": key}
    data = json.loads(_get(f"{_OPENALEX_API}/{endpoint}", params, timeout))
    if not isinstance(data, dict) or not isinstance(data.get("results"), list):
        raise ValueError("Unexpected OpenAlex response")
    return [
        item for item in data["results"][: params["per-page"]] if isinstance(item, dict)
    ]


def _source_id(value: str) -> str:
    match = re.fullmatch(r"(?:https?://openalex\.org/)?(S[0-9]+)", value, re.IGNORECASE)
    return match[1].upper() if match else ""


def _failure(provider: str, exc: Exception) -> str:
    if isinstance(exc, urllib.error.HTTPError):
        if exc.code in (401, 403) and provider == "OpenAlex":
            return "OpenAlex 拒绝访问，请检查文献源设置中的 API key。"
        if exc.code == 429:
            return f"{provider} 已限流，请稍后重试。"
        return f"{provider} 请求失败（HTTP {exc.code}），请检查检索条件或稍后重试。"
    if isinstance(exc, TimeoutError) or isinstance(
        getattr(exc, "reason", None), TimeoutError
    ):
        return f"{provider} 请求超时，请稍后重试。"
    if isinstance(exc, OSError):
        return f"{provider} 连接失败，请检查网络后重试。"
    return f"{provider} 返回异常，请检查检索条件或稍后重试。"


def _resolve_journal(journal: str, timeout: float) -> str:
    issn = re.fullmatch(r"(\d{4})-?(\d{3}[\dxX])", journal)
    if issn:
        target = f"{issn[1]}-{issn[2]}".upper()
        params = {"filter": f"issn:{target}"}
    else:
        target = journal.casefold()
        params = {"search": journal}

    matches = set()
    for source in _openalex("sources", {**params, "per-page": 20}, timeout):
        source_id = _source_id(_text(source.get("id")))
        if not source_id or source.get("type") not in (None, "journal"):
            continue
        if issn:
            numbers = source.get("issn") or []
            if not isinstance(numbers, list):
                continue
            if target not in {
                _text(x).upper() for x in [*numbers, source.get("issn_l")]
            }:
                continue
        elif _text(source.get("display_name")).casefold() != target:
            continue
        matches.add(source_id)
    return matches.pop() if len(matches) == 1 else ""


def _journal_ids(journals: list[str], errors: list[str]) -> list[str]:
    deadline = time.monotonic() + 8
    ids = []
    for index, journal in enumerate(journals, start=1):
        journal = _text(journal)
        source_id = _source_id(journal)
        if not source_id:
            remaining = deadline - time.monotonic()
            try:
                if remaining <= 0:
                    raise TimeoutError
                source_id = _resolve_journal(journal, min(remaining, 3))
            except Exception as exc:
                errors.append(f"第 {index} 个期刊：" + _failure("OpenAlex", exc))
                continue
        if not source_id:
            errors.append(
                f"第 {index} 个期刊未找到唯一匹配，请核对全名、ISSN 或 OpenAlex S 编号。"
            )
        elif source_id not in ids:
            ids.append(source_id)
    return ids


def _reconstruct_openalex_abstract(inv_index: dict | None) -> str:
    if not isinstance(inv_index, dict):
        return ""
    pairs = [
        (pos, word)
        for word, positions in inv_index.items()
        if isinstance(positions, list)
        for pos in positions
        if isinstance(pos, int)
    ]
    pairs.sort()
    return " ".join(word for _, word in pairs)


def _http_url(value: Any) -> str:
    url = _text(value)
    return url if url.lower().startswith(("https://", "http://")) else ""


def _fetch_openalex_papers(
    topics: list[str],
    journal_ids: list[str],
    count: int,
    since: date | None,
    today: date,
) -> list[dict]:
    params: dict[str, Any] = {
        "sort": "publication_date:desc",
        "per-page": count,
        "select": "id,doi,display_name,publication_date,publication_year,authorships,primary_location,abstract_inverted_index,topics,is_retracted",
    }
    if topics:
        terms = [term.replace('"', "") for term in topics]
        params["search"] = " OR ".join(f'"{term}"' for term in terms)
    filters = []
    if journal_ids:
        filters.append(f"primary_location.source.id:{'|'.join(journal_ids)}")
    if since:
        filters.extend(
            [f"from_publication_date:{since}", f"to_publication_date:{today}"]
        )
    if filters:
        params["filter"] = ",".join(filters)

    papers = []
    for item in _openalex("works", params, timeout=8):
        if item.get("is_retracted"):
            continue
        primary = item.get("primary_location") or {}
        if not isinstance(primary, dict):
            continue
        source = primary.get("source") or {}
        if not isinstance(source, dict):
            continue
        journal_id = _source_id(_text(source.get("id")))
        if journal_ids and (
            journal_id not in journal_ids or source.get("type") not in (None, "journal")
        ):
            continue
        title = _text(item.get("display_name") or item.get("title"))
        doi = _doi(_text(item.get("doi")))
        work_id = _text(item.get("id")).rsplit("/", 1)[-1]
        if not title or not (doi or work_id):
            continue
        source_id = f"doi:{doi.lower()}" if doi else f"openalex:{work_id}"
        authorships = item.get("authorships") or []
        tags = item.get("topics") or item.get("concepts") or []
        if not isinstance(authorships, list) or not isinstance(tags, list):
            continue
        authors = [
            _text(a["author"].get("display_name"))
            for a in authorships
            if isinstance(a, dict) and isinstance(a.get("author"), dict)
        ]
        categories = [
            _text(c.get("display_name"))
            for c in tags
            if isinstance(c, dict) and c.get("display_name")
        ]
        year = item.get("publication_year")
        paper = {
            "id": source_id,
            "source_id": source_id,
            "title": title,
            "authors": [a for a in authors if a],
            "published": _text(item.get("publication_date")),
            "year": year if isinstance(year, int) else None,
            "url": _http_url(primary.get("landing_page_url"))
            or (f"https://doi.org/{doi}" if doi else _http_url(item.get("id"))),
            "pdf_url": _http_url(primary.get("pdf_url")),
            "doi": doi,
            "arxiv_id": "",
            "provider": "openalex",
            "categories": categories[:4],
            "abstract": _reconstruct_openalex_abstract(
                item.get("abstract_inverted_index")
            ),
        }
        if journal_id:
            paper["journal_id"] = journal_id
            paper["journal"] = _text(source.get("display_name")) or journal_id
        papers.append(paper)
    return papers


def collect_papers(
    preferences: dict, today: date, seen: set[str]
) -> tuple[list[dict], list[str], list[str]]:
    """Apply validated preferences to fresh candidates without mutating history."""
    topics = preferences.get("topics") or []
    journals = preferences.get("journals") or []
    query = (preferences.get("query") or "").strip()
    limit = max(1, min(30, int(preferences.get("limit", 10))))
    count = min(100, max(20, limit * 4))
    exclude = [_text(term).casefold() for term in preferences.get("exclude", [])]
    days = preferences.get("days") or 0
    since = today - timedelta(days=days - 1) if days else None
    attempted: list[str] = []
    errors: list[str] = []
    known = seen.copy()

    def select(candidates: list[dict]) -> list[dict]:
        papers = []
        for paper in candidates:
            if since:
                try:
                    published = date.fromisoformat(paper["published"])
                except ValueError:
                    continue
                if not since <= published <= today:
                    continue
            title = paper["title"].casefold()
            abstract = paper["abstract"].casefold()
            if any(term in title or term in abstract for term in exclude):
                continue
            keys = paper_keys(paper)
            if not keys.isdisjoint(known):
                continue
            known.update(keys)
            if paper["provider"] == "openalex" and not paper["abstract"]:
                paper["abstract"] = MISSING_ABSTRACT
            papers.append(paper)
            if len(papers) == limit:
                break
        return papers

    if not journals:
        if not (topics or query):
            return [], [], ["请至少设置一个主题、期刊或 arXiv 高级查询。"]
        attempted.append("arxiv")
        try:
            papers = select(_fetch_arxiv_papers(topics, query, count))
        except Exception as exc:
            errors.append(_failure("arXiv", exc))
            papers = []
        if papers or not topics:
            return papers, attempted, errors

    attempted.append("openalex")
    ids = _journal_ids(journals, errors)
    if journals and not ids:
        return [], attempted, errors
    try:
        papers = select(_fetch_openalex_papers(topics, ids, count, since, today))
    except Exception as exc:
        errors.append(_failure("OpenAlex", exc))
        papers = []
    return papers, attempted, errors
