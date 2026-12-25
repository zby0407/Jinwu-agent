"""Resolve curated solar research terms to Wiki ids, never to cached evidence."""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from .seed import builtin_wiki_dir
from .store import KnowledgeStore


def included_text(query: str) -> str:
    return re.sub(
        r"(?:不考虑|不研究|不讨论|不涉及|排除掉|不做|不关心|别用|不要用|不采用|不要引用|"
        r"\b(?:exclude|excluding|ignore|ignoring|not about|instead of|do not use|don't use)\s+)"
        r".*?(?=[，,。；;?!？\n]|[.](?:\s|$)|而是|\bbut\b|$)",
        " ",
        query,
        flags=re.I,
    )


def _normalize(text: str) -> str:
    return re.sub(
        r"[\s‐‑–—_-]+", " ", unicodedata.normalize("NFKC", text).casefold()
    ).strip()


def _phrase(alias: str) -> str:
    word = _normalize(alias)
    start = r"(?<![a-z0-9])" if re.match("[a-z0-9]", word) else ""
    end = r"(?![a-z0-9])" if re.search("[a-z0-9]$", word) else ""
    plural = "s?" if re.search("[a-z]{4}$", word) and not word.endswith("s") else ""
    return start + re.escape(word) + plural + end


def _terms(aliases: list[str]) -> re.Pattern[str]:
    return re.compile(
        "|".join(_phrase(a) for a in sorted(aliases, key=len, reverse=True))
    )


@dataclass(frozen=True)
class _Topic:
    aliases: re.Pattern[str]
    co_mentions: tuple[re.Pattern[str], ...]
    translations: tuple[tuple[re.Pattern[str], str], ...]
    ids: tuple[str, ...]


@lru_cache(maxsize=4)
def _topics(root: Path) -> dict[str, _Topic]:
    path = root / "_meta" / "research_topics.json"
    if not path.is_file():
        return {}
    return {
        topic["id"]: _Topic(
            _terms(topic["aliases"]),
            tuple(_terms(group) for group in topic.get("co_mentions", [])),
            tuple(
                (re.compile(_phrase(term)), text)
                for term, text in topic.get("translations", {}).items()
            ),
            tuple(topic["entry_ids"]),
        )
        for topic in json.loads(path.read_text(encoding="utf-8"))
    }


def topic_names() -> set[str]:
    root = builtin_wiki_dir()
    return set(_topics(root)) if root else set()


def match_topics(query: str) -> dict[str, tuple[str, ...]]:
    """Match literal bilingual aliases, not the example questions or source text."""
    if not query or not (root := builtin_wiki_dir()):
        return {}
    text = _normalize(included_text(query))
    hits = []
    for name, topic in _topics(root).items():
        matches = list(topic.aliases.finditer(text))
        combined = [m for term in topic.co_mentions if (m := term.search(text))]
        if len(combined) >= 2:
            matches.extend(combined)
        if matches:
            hits.append(
                (-len(matches), min(m.start() for m in matches), name, topic.ids)
            )
    return {name: ids for _, _, name, ids in sorted(hits)[:4]}


def retrieval_text(query: str, domains: set[str]) -> str:
    """Bridge English terms to the Chinese body while preserving the original question."""
    text = included_text(query)
    root = builtin_wiki_dir()
    if not root or (domains and not domains.intersection(_topics(root))):
        return text
    normalized = _normalize(text)
    expansions = {
        replacement
        for key, topic in _topics(root).items()
        if key in domains
        for pattern, replacement in topic.translations
        if pattern.search(normalized)
    }
    text = re.sub(
        r"\b(?:the|a|an|of|in|for|to|by|on|with|between|from|or|and|i|we|can|how|"
        r"do|does|did|would|could|should|is|are|be|what|when|which|why|it|this|that)\b",
        " ",
        text,
        flags=re.I,
    )
    text = re.sub(
        r"为什么|怎样|怎么|如何|能否|是不是|是否|不能|可以|直接|可能|解释|研究|区分|判断|"
        r"不一样|什么|应该|的话|之间|一个|导致|(?:^|\s)(?:用|与|和|对|把|在)(?=\s)",
        " ",
        text,
    )
    return " ".join([text, *sorted(expansions)])


def discover(
    store: KnowledgeStore,
    query: str,
    *,
    limit: int,
    **filters: str,
) -> list[dict[str, Any]]:
    """Prefer lexical matches within each topic, falling back to live seed rows."""
    topics = match_topics(query)
    if not topics or filters.get("status", "") not in ("", "canonical"):
        return store.search(query, limit=limit, **filters)
    ids = frozenset().union(*topics.values())
    text = retrieval_text(query, set(topics))
    lexical = store.search(text, entry_ids=ids, limit=len(ids), **filters)
    eligible = {e["id"]: e for e in lexical}
    if any(eligible.keys().isdisjoint(group) for group in topics.values()):
        for entry in store.search(entry_ids=ids, limit=len(ids), **filters):
            if entry["status"] == "canonical" and entry["provenance"].get("seed_path"):
                eligible.setdefault(entry["id"], entry)
    results = {}
    for group in topics.values():
        first = next((e["id"] for e in lexical if e["id"] in group), None)
        first = first or next((key for key in group if key in eligible), None)
        if first:
            results[first] = eligible[first]
    for entry in store.search(text, limit=limit, **filters):
        results.setdefault(entry["id"], entry)
    return list(results.values())[:limit]
