"""Local, question-first re-reading. Observations open checks, never findings."""

from __future__ import annotations

import json
import re
import sqlite3
from contextlib import closing
from functools import lru_cache
from pathlib import Path
from typing import Any

from .contracts import quote_is_grounded
from .inquiries import inquiry_constraints, matching_inquiries
from .literature import record_literature_entry_impact
from .seed import builtin_wiki_dir
from .store import KnowledgeStore, default_db_path


@lru_cache(maxsize=4)
def _load_questions(path: Path) -> list[dict[str, Any]]:
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else []


def _questions() -> list[dict[str, Any]]:
    root = builtin_wiki_dir()
    return _load_questions(root / "_meta/review_questions.json") if root else []


def _matches(question: dict[str, Any], text: str) -> bool:
    return any(term.casefold() in text.casefold() for term in question["aliases"])


def matching_questions(
    source: dict[str, Any], questions: list[dict[str, Any]] | None = None
) -> list[dict[str, Any]]:
    text = " ".join(
        str(source.get(k) or "") for k in ("title", "abstract", "doi", "source_id")
    )
    return [
        q
        for q in (questions if questions is not None else _questions())
        if _matches(q, text)
    ]


def tracked_query(query: str) -> bool:
    """Do not open a writable Wiki for ordinary, unrelated conversation."""
    if any(_matches(q, query) for q in _questions()):
        return True
    db = default_db_path()
    if not db.is_file():
        return False
    with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True)) as conn:
        conn.row_factory = sqlite3.Row
        if conn.execute(
            "SELECT 1 FROM sqlite_master WHERE name='lit_inquiries'"
        ).fetchone():
            if next(matching_inquiries(conn, query), None):
                return True
        phrases = conn.execute(
            "SELECT json_extract(scope,'$.watch_phrase') AS phrase FROM lit_entry_impacts "
            "WHERE status='proposed' AND phrase<>'' ORDER BY id DESC LIMIT 8"
        )
        return any(phrase.casefold() in query.casefold() for (phrase,) in phrases)


def _followups(impacts: list[dict[str, Any]]) -> list[dict[str, Any]]:
    questions = []
    for impact in impacts:
        scope = impact["scope"]
        phrase = scope.get("watch_phrase")
        if (
            not phrase
            or not scope.get("next_check")
            or impact["relation"] in {"supports", "no_change"}
        ):
            continue
        questions.append(
            {
                "entry_id": impact["entry_id"],
                "field": impact["affected_fields"][0],
                "question": scope.get("question") or impact["rationale"],
                "restriction": "新材料提及待核对象，并不能据此判定原问题。",
                "next_check": scope["next_check"],
                "aliases": [phrase],
                "observation": re.escape(phrase),
            }
        )
    return questions[:8]


def _passage(text: str, match: re.Match[str]) -> str:
    before = text[: match.start()].split()[-12:]
    after = text[match.end() :].split()[:12]
    start = max(0, match.start() - min(len(" ".join(before)) + 1, 100))
    end = match.end() + min(len(" ".join(after)) + 1, 120)
    return text[start:end].strip()


def observation_quote(source: dict[str, Any], question: dict[str, Any]) -> str:
    """Locate a question's observable in a contiguous, bounded passage."""
    text = " ".join(str(source.get("abstract") or "").split())
    pattern = re.compile(question["observation"], re.IGNORECASE)
    title_match = _matches(
        question, str(source.get("title") or "") + " " + str(source.get("doi") or "")
    )
    for sentence in re.split(r"(?<=[.!?])\s+|(?<=[。！？])", text):
        if not title_match and not _matches(question, sentence):
            continue
        if question.get("requires") and not re.search(
            question["requires"], sentence, re.I
        ):
            continue
        hit = pattern.search(sentence)
        if hit:
            quote = _passage(sentence, hit)
            if len(quote.split()) <= 40 and len(quote) <= 480:
                return quote
    return ""


def _compare(
    store: KnowledgeStore, source: dict[str, Any], question: dict[str, Any]
) -> dict[str, Any]:
    target = store.get_entry(question["entry_id"])
    field = question["field"]
    if not target or target["status"] != "canonical":
        return {"question": question["question"], "outcome": "missing_target"}
    prior = " ".join(
        str(
            target.get("valid_range")
            if field == "valid_range"
            else target["content"].get(field) or ""
        ).split()
    )
    if not prior:
        return {"question": question["question"], "outcome": "missing_field"}
    review = {
        "entry_id": target["id"],
        "base_version": target["version"],
        "question": question["question"],
        "valid_range": target["valid_range"],
        "prior": prior[:160],
        "next_check": question["next_check"],
    }
    quote = observation_quote(source, question)
    pattern = re.compile(question["observation"], re.IGNORECASE)
    hit = pattern.search(quote)
    if not hit:
        return {**review, "outcome": "insufficient_evidence"}
    review["quote"] = quote
    baseline = pattern.search(prior)
    if "count" in pattern.groupindex and baseline:
        review["prior"] = _passage(prior, baseline)
        if baseline["count"].replace(",", "") == hit["count"].replace(",", ""):
            review["outcome"] = "same_observation"
        else:
            review["outcome"] = "pending_difference"
    else:
        review["outcome"] = "pending_scope"
    if quote in prior and review["outcome"] != "pending_difference":
        review["outcome"] = "same_observation"
    previous = store.list_lit_entry_impacts(
        entry_id=target["id"], status="proposed", limit=8
    )
    related = [
        i for i in previous if i["scope"].get("question") == question["question"]
    ]
    if related:
        review["rechecks"] = [i["id"] for i in related]
    if review["outcome"] == "same_observation" and not related:
        return review
    if any(
        i["source_id"] == source["source_id"]
        and (i["quote"] == quote or i["scope"].get("revision") == source["revision"])
        for i in related
    ):
        return {**review, "outcome": "no_change"}
    impact = record_literature_entry_impact(
        store,
        source_id=source["source_id"],
        revision=source["revision"],
        entry_id=target["id"],
        relation="needs_check",
        affected_fields=[field, "valid_range"],
        scope=review,
        quote=quote,
        location="abstract",
        rationale=question["restriction"],
    )["impact"]
    return {**review, "impact_id": impact["id"]}


def _recheck_bound_focuses(
    store: KnowledgeStore, source: dict[str, Any], row_id: int, budget: int
) -> list[dict[str, Any]]:
    """Audit prior task citations against newer family snapshots, not their truth."""
    text = " ".join(str(source.get("abstract") or "").split())
    if not text or not budget:
        return []
    rows = store._conn.execute(
        "SELECT d.* FROM lit_distillations d JOIN lit_revisions old "
        "ON old.source_id=d.source_id AND old.revision=d.revision "
        "WHERE old.id < ? AND d.family_id=? AND d.revision<>? ORDER BY old.id DESC LIMIT ?",
        (row_id, source["family_id"], source["revision"], budget),
    )
    reviews = []
    seen = set()
    for row in rows:
        target = store.get_entry(row["entry_id"])
        if (
            not target
            or target["status"] not in {"canonical", "candidate"}
            or row["focus_key"] in seen
        ):
            continue
        seen.add(row["focus_key"])
        evidence = target["provenance"].get("evidence_map") or {}
        missing = [
            field
            for field, item in evidence.items()
            if field in target["content"] and not quote_is_grounded(item["quote"], text)
        ]
        if not evidence:
            continue
        review = {
            "entry_id": target["id"],
            "question": row["research_question"],
            "outcome": "same_citations",
        }
        if missing:
            review.update(
                outcome="pending_locator",
                prior=f"{row['source_id']}@{row['revision'][:12]}: {evidence[missing[0]]['quote']}",
                next_check=f"逐版核对原页：关于「{row['focus']}」的引文是改写、删节还是适用条件改变？",
            )
            impact = record_literature_entry_impact(
                store,
                source_id=source["source_id"],
                revision=source["revision"],
                entry_id=target["id"],
                relation="needs_check",
                affected_fields=missing,
                scope=review,
                quote=" ".join(text[:320].split()[:32]),
                location="abstract opening",
                rationale="本版摘要中无法逐字定位旧引文。开头仅作版本定位，不表示反驳。",
            )["impact"]
            review["impact_id"] = impact["id"]
        reviews.append(review)
    return reviews


def revisit_evidence(store: KnowledgeStore, *, limit: int = 5) -> list[dict[str, Any]]:
    """Consume a bounded set of immutable source snapshots, even after today's sweep."""
    impacts = store.list_lit_entry_impacts(status="proposed")
    questions = [*_followups(impacts), *_questions()]
    pending = store._conn.execute(
        "SELECT r.*, EXISTS (SELECT 1 FROM lit_distillations d WHERE d.family_id=r.family_id "
        "AND d.revision<>r.revision) AS reread FROM lit_revisions r JOIN lit_sources s USING(source_id) "
        "WHERE r.reviews IS NULL AND s.is_retracted=0 ORDER BY r.id DESC LIMIT 100"
    ).fetchall()
    open_ids = {
        i["entry_id"]
        for i in impacts
        if i["relation"] in {"needs_check", "qualifies", "contradicts", "extends"}
    }
    tasks = []
    for row in pending:
        source = json.loads(row["snapshot"])
        source["revision"] = row["revision"]
        source["family_id"] = row["family_id"]
        selected = matching_questions(source, questions)
        priority = (
            0
            if any(q["entry_id"] in open_ids for q in selected)
            else 1
            if selected or row["reread"]
            else 2
        )
        tasks.append((priority, row["id"], source, selected))
    results = []
    for _, row_id, source, selected in sorted(tasks)[: max(1, min(limit, 5))]:
        with store.locked():
            reviews = [_compare(store, source, q) for q in selected[:4]]
            reviews.extend(
                _recheck_bound_focuses(store, source, row_id, 4 - len(reviews))
            )
            store._conn.execute(
                "UPDATE lit_revisions SET reviews=? WHERE id=?",
                (json.dumps(reviews, ensure_ascii=False), row_id),
            )
            store._conn.commit()
        results.append(
            {
                "source_id": source["source_id"],
                "revision": source["revision"],
                "reviews": reviews,
            }
        )
    return results


def review_constraints(
    store: KnowledgeStore,
    query: str,
    entries: list[dict[str, Any]],
    *,
    research_question: str = "",
) -> list[dict[str, str]]:
    """Use precise subject aliases for curated questions, not incidental FTS hits."""
    questions = [
        *_followups(store.list_lit_entry_impacts(status="proposed")),
        *_questions(),
    ]
    targets = {q["entry_id"] for q in questions if _matches(q, query)}
    controlled = {q["entry_id"] for q in questions}
    constraints = inquiry_constraints(
        store, query, targets | {query}, research_question=research_question
    )
    targets.update(
        e["id"] for e in entries if e["id"] not in controlled or e["id"] == query
    )
    for entry_id in sorted(targets):
        impacts = store.list_lit_entry_impacts(
            entry_id=entry_id, status="proposed", limit=12, pending_only=True
        )
        impacts.sort(key=lambda i: i["scope"].get("outcome") == "same_observation")
        for impact in impacts[:2]:
            scope = impact["scope"]
            source_id = impact["source_id"]
            check = (
                scope.get("next_check")
                or "核对原页、适用条件与反例；实验结论须独立复现。"
            )
            prior = str(scope.get("prior") or "")[:160]
            ref = str(scope.get("source_ref") or source_id)[:160]
            text = (
                f"待核，不能直接套用（{impact['relation']}，非结论）。"
                f"{str(scope.get('question', ''))[:200]} 原判断 v{scope.get('base_version', '?')}：{prior} "
                f"适用范围：{str(scope.get('valid_range', ''))[:160]}。"
                f"来源 {source_id[:160]} {str(scope.get('source_version', ''))[:80]} {ref if ref != source_id else ''} "
                f"{str(impact['location'])[:80]}：「{impact['quote'][:480]}」。"
                f"{impact['rationale'][:240]} 核查：{str(check)[:240]}"
            )
            constraints.append(
                {
                    "kind": "pending_evidence",
                    "entry_id": entry_id,
                    "status": impact["status"],
                    "source_id": source_id,
                    "revision": scope.get("revision", ""),
                    "text": text,
                }
            )
    return constraints[:6]
