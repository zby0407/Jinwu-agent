"""Priority-ranked, quote-grounded literature distillation and impact pipeline.

Bridges raw ``lit_sources`` into structured ``lit_distillations``,
``lit_entry_impacts``, and ``proposal_only`` ``wiki_candidate_patches`` using
strictly verbatim quotes extracted from cached source abstracts. Pure standard
library only; never auto-merges into canonical Wiki entries.
"""

from __future__ import annotations

import re
from typing import Any

from . import literature, service
from .contracts import QUOTE_MAX_WORDS
from .revisit import matching_questions, observation_quote
from .store import UNDISTILLED, KnowledgeStore

_HIGH_VALUE_SIGNALS: tuple[tuple[str, re.Pattern[str], float], ...] = (
    ("jw_fd", re.compile(r"(?i)\bjw[-_]?fd\b"), 4.5),
    ("surya", re.compile(r"(?i)\bsurya(?:bench)?\b"), 4.0),
    ("swan_sf", re.compile(r"(?i)\bswan[-_]?sf\b"), 3.5),
    (
        "benchmark_dataset",
        re.compile(r"(?i)\b(benchmark|dataset|flarebench|sdobenchmark)\b"),
        2.5,
    ),
    (
        "foundation_multimodal",
        re.compile(
            r"(?i)\b(foundation\s+model|multimodal|transformer|swin|mllm|llm)\b"
        ),
        2.5,
    ),
    (
        "leakage_audit",
        re.compile(
            r"(?i)\b(leakage|pre-?registered|verification|cross[- ]cycle|audit)\b"
        ),
        2.5,
    ),
    (
        "metrics",
        re.compile(
            r"(?i)\b(tss|true\s+skill\s+statistic|hss|roc[- ]?auc|pr[- ]?auc|brier|mae|rmse)\b"
        ),
        2.0,
    ),
    (
        "flare_forecast",
        re.compile(r"(?i)\b(solar\s+flare|flare\s+forecast|flare\s+predict)"),
        2.0,
    ),
    (
        "cycle_precursor",
        re.compile(
            r"(?i)\b(polar\s+field|axial\s+dipole|solar\s+cycle\s+2[56]|babcock|surface\s+flux\s+transport)\b"
        ),
        2.0,
    ),
    (
        "cme_limb",
        re.compile(
            r"(?i)\b(coronal\s+mass\s+ejection|limb[- ]flare|full[- ]heliosphere|4\\?pi)\b"
        ),
        1.5,
    ),
    ("review", re.compile(r"(?i)\b(review|survey|advances\s+and\s+challenges)\b"), 1.5),
)

_METRIC_NUMBER_RE = re.compile(
    r"(?i)(?:tss|hss|roc[- ]?auc|pr[- ]?auc|tpr|f1|iou|mae|rmse)[^.\n]{0,24}\d+\.\d+"
)
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?。！？])\s+")


def score_lit_source_priority(row: dict[str, Any]) -> tuple[float, list[str]]:
    """Score an undistilled literature source for benchmark/SOTA value."""

    title = str(row.get("title") or "")
    abstract = str(row.get("abstract") or "")
    blob = f"{title} {abstract}"
    score = 0.0
    tags: list[str] = []

    year = int(row.get("year") or 0)
    if year >= 2026:
        score += 4.0
        tags.append("year_2026")
    elif year == 2025:
        score += 3.0
        tags.append("year_2025")
    elif year == 2024:
        score += 2.0
        tags.append("year_2024")
    elif year >= 2020:
        score += 1.0

    if row.get("is_refereed"):
        score += 1.0
        tags.append("refereed")
    if row.get("doi"):
        score += 0.5

    for tag, pattern, weight in _HIGH_VALUE_SIGNALS:
        if pattern.search(blob):
            score += weight
            tags.append(tag)

    if _METRIC_NUMBER_RE.search(abstract):
        score += 2.0
        tags.append("quantitative_metrics")

    if len(abstract.strip()) < 120:
        score -= 5.0
        tags.append("short_abstract")

    return round(score, 2), tags


def prioritize_distill_queue(
    store: KnowledgeStore,
    *,
    limit: int = 15,
    domain: str = "",
) -> list[dict[str, Any]]:
    """Rank distinct undistilled evidence versions, including non-preferred updates."""

    limit = max(1, min(int(limit), 50))
    rows = store._conn.execute(
        f"""
        SELECT source_id, family_id, revision, source_version, provider, title, authors, year, doi, url,
               abstract, is_refereed, is_retracted, fetched_at, distilled_entry_id
        FROM lit_sources
        WHERE {UNDISTILLED} AND length(trim(abstract)) > 0
        ORDER BY last_seen_at DESC, COALESCE(year, 0) DESC, source_id DESC
        LIMIT 250
        """
    ).fetchall()

    domain_q = domain.strip().lower()
    scored: list[tuple[float, dict[str, Any]]] = []
    for raw in rows:
        item = dict(raw)
        score, tags = score_lit_source_priority(item)
        if domain_q == "flare_forecast" and not (
            {"jw_fd", "surya", "swan_sf", "flare_forecast", "cme_limb"} & set(tags)
            or "flare" in str(item.get("title") or "").lower()
        ):
            continue
        if domain_q == "solar_cycle" and not (
            {"cycle_precursor"} & set(tags)
            or "cycle" in str(item.get("title") or "").lower()
        ):
            continue
        item["priority_score"] = score
        item["priority_tags"] = tags
        scored.append((score, item))

    scored.sort(
        key=lambda pair: (
            -pair[0],
            -(int(pair[1].get("year") or 0)),
            pair[1]["source_id"],
        )
    )
    deduped: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for _, item in scored:
        key = (item["family_id"], item["revision"])
        if key in seen:
            continue
        seen.add(key)
        deduped.append(item)
        if len(deduped) >= limit:
            break
    return deduped


def _extract_verbatim_quote(abstract: str, max_words: int = 32) -> str:
    """Pick a high-signal verbatim <=max_words span from ``abstract``."""

    text = str(abstract or "").strip()
    if not text:
        return ""
    cap = min(max_words, QUOTE_MAX_WORDS - 2)
    sentences = [
        s.strip() for s in _SENTENCE_SPLIT_RE.split(text) if len(s.strip().split()) >= 6
    ]
    if not sentences:
        sentences = [text]

    best_sentence = sentences[0]
    best_score = -1.0
    for sent in sentences:
        s_score = 0.0
        if _METRIC_NUMBER_RE.search(sent):
            s_score += 5.0
        for _, pat, w in _HIGH_VALUE_SIGNALS:
            if pat.search(sent):
                s_score += w
        if s_score > best_score:
            best_score = s_score
            best_sentence = sent

    words = best_sentence.split()
    if len(words) <= cap:
        return best_sentence
    # Keep an exact contiguous substring of ``best_sentence`` (<= cap words)
    # by locating the end of the cap-th whitespace-delimited token.
    matches = list(re.finditer(r"\S+", best_sentence))
    if len(matches) <= cap:
        return best_sentence
    end_pos = matches[cap - 1].end()
    return best_sentence[:end_pos].strip()


def _build_task_focus(title: str, tags: list[str]) -> tuple[str, str]:
    clean_title = " ".join(title.split())[:160]
    if {"jw_fd", "surya", "swan_sf", "flare_forecast"} & set(tags):
        return (
            f"What benchmark, method, or baseline progress does '{clean_title}' report for solar flare forecasting?",
            f"solar flare forecasting progress in {clean_title}",
        )
    if "cycle_precursor" in tags:
        return (
            f"What polar-field precursor or solar-cycle prediction evidence does '{clean_title}' report?",
            f"solar cycle prediction evidence in {clean_title}",
        )
    return (
        f"What verifiable solar physics evidence does '{clean_title}' report?",
        f"solar physics evidence in {clean_title}",
    )


def run_distill_batch(
    store: KnowledgeStore,
    *,
    limit: int = 8,
    domain: str = "",
    create_impacts: bool = True,
    create_patches: bool = True,
    patch_min_priority: float = 6.5,
    run_id: str = "distill_batch",
) -> dict[str, Any]:
    """Run one bounded quote-grounded distillation, impact, and patch-proposal batch.

    Every distilled claim and entry impact carries a verbatim ``<=40``-word
    quote grounded in the cached abstract. Proposed patches are strictly
    ``proposal_only`` and never auto-apply to canonical entries.
    """

    queue = prioritize_distill_queue(store, limit=limit, domain=domain)
    summary: dict[str, Any] = {
        "status": "ok",
        "queued": len(queue),
        "distilled": 0,
        "impacts_recorded": 0,
        "patches_proposed": 0,
        "skipped": 0,
        "errors": [],
        "items": [],
    }

    for item in queue:
        source_id = str(item["source_id"])
        title = str(item.get("title") or "").strip()
        abstract = str(item.get("abstract") or "").strip()
        tags = list(item.get("priority_tags") or [])
        priority_score = float(item.get("priority_score") or 0.0)

        checks = [
            (q, passage)
            for q in matching_questions(item)
            if (passage := observation_quote(item, q))
        ]
        quote = checks[0][1] if checks else _extract_verbatim_quote(abstract)
        if not quote or len(quote.split()) < 4:
            summary["skipped"] += 1
            continue

        try:
            literature.fetch_literature(store, source_id)
        except Exception as exc:
            summary["errors"].append(
                {"source_id": source_id, "stage": "fetch", "error": str(exc)}
            )
            continue

        question, focus = _build_task_focus(title, tags)
        if checks:
            question = f"{title[:160]}：{checks[0][0]['question']}"
            focus = question
        binding = literature.bind_distill_task(question, focus, run_id=run_id)
        entry_type = "hypothesis_template"
        year = item.get("year") or ""
        claim_text = f"待核问题：{question} 能否在同一适用范围复核摘要原句「{quote}」？"
        content = {
            "structure": {
                "text": claim_text,
                "quote": quote,
                "location": "abstract",
            }
        }

        try:
            distill_res = literature.distill_literature(
                store,
                source_id,
                entry_type,
                f"待核：{title[:175]}",
                content,
                focus=focus,
                research_question=question,
                research_request_sha256=binding["binding_id"],
                run_id=run_id,
                agent="distill_pipeline",
                confidence="low",
            )
            distilled_entry_id = (
                distill_res.get("entry", {}).get("id")
                or distill_res.get("entry_id")
                or ""
            )
            summary["distilled"] += 1
        except Exception as exc:
            summary["errors"].append(
                {"source_id": source_id, "stage": "distill", "error": str(exc)}
            )
            continue

        impact_ids: list[int] = []
        patch_ids: list[str] = []
        if create_impacts:
            for check, passage in checks:
                target_id = check["entry_id"]
                target = store.get_entry(target_id)
                if not target or target["status"] != "canonical":
                    continue
                try:
                    impact_res = literature.record_literature_entry_impact(
                        store,
                        source_id=source_id,
                        entry_id=target_id,
                        relation="needs_check",
                        affected_fields=["valid_range"],
                        scope={
                            "year": year,
                            "question": check["question"],
                            "next_check": check["next_check"],
                        },
                        quote=passage,
                        location="abstract",
                        rationale=check["restriction"],
                    )
                    impact_id = int(impact_res["impact"]["id"])
                    impact_ids.append(impact_id)
                    summary["impacts_recorded"] += 1

                    if create_patches and priority_score >= patch_min_priority:
                        patch_res = service.propose_literature_patch(
                            store,
                            impact_id,
                            field_updates={},
                            valid_range=f"{target['valid_range']}；待核：{check['next_check']}",
                            rationale=f"仅提议核查适用范围：{source_id}。{check['question']}",
                        )
                        patch_ids.append(str(patch_res["patch"]["patch_id"]))
                        summary["patches_proposed"] += 1
                except Exception as exc:
                    summary["errors"].append(
                        {
                            "source_id": source_id,
                            "stage": "impact_patch",
                            "target": target_id,
                            "error": str(exc),
                        }
                    )

        summary["items"].append(
            {
                "source_id": source_id,
                "priority_score": priority_score,
                "distilled_entry_id": distilled_entry_id,
                "impact_ids": impact_ids,
                "patch_ids": patch_ids,
            }
        )

    if summary["errors"] and summary["distilled"] == 0:
        summary["status"] = "error"
    elif summary["errors"]:
        summary["status"] = "partial"
    return summary


__all__ = [
    "prioritize_distill_queue",
    "run_distill_batch",
    "score_lit_source_priority",
]
