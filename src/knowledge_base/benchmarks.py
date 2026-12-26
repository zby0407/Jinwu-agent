"""Structured Benchmark & SOTA Registry + anti-weak-baseline audit gate.

Pure standard library only. Loads versioned JSON benchmark manifests under
``llm_wiki/_meta/benchmarks/`` so planners, experiment runners, and the
independent evidence reviewer can query exact Tier-1/Tier-2 baselines and
deterministically audit claims against published dataset references.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

from .seed import builtin_wiki_dir
from .store import KnowledgeStore

SCHEMA_VERSION = "benchmark-registry-v1"

_TIER1_HINTS = {
    "climatology": re.compile(
        r"(?i)(climatology|气候率|先验|base\s*rate|mean\s*baseline)"
    ),
    "persistence": re.compile(
        r"(?i)(persistence|持续性|flarehist|flare[_-]?hist|history|历史)"
    ),
}

_OVERCLAIM_RE = re.compile(
    r"(?i)(全面超越|全面领先|全面优于|超越所有|突破前沿|达到前沿|最先进|sota|state[- ]of[- ]the[- ]art|outperforms?\s+all)"
)

_SPLIT_CONFLICT_PAIRS = (
    ("ar-disjoint", "year-forward"),
    ("seed 3970", "year-forward"),
    ("ar-disjoint", "chronological"),
    ("seed 3970", "chronological"),
    ("seed 3970", "逐年"),
    ("ar-disjoint", "逐年"),
    ("full_disk", "active_region"),
)

_LOWER_IS_BETTER = frozenset(
    {"brier", "ece", "ece15", "far", "log_loss", "mae", "rmse"}
)


def _default_benchmarks_dir() -> Path | None:
    wiki_dir = builtin_wiki_dir()
    if wiki_dir is None:
        return None
    candidate = wiki_dir / "_meta" / "benchmarks"
    return candidate if candidate.is_dir() else None


@lru_cache(maxsize=8)
def _load_cached(dir_str: str) -> tuple[dict[str, Any], ...]:
    if not dir_str:
        return ()
    root = Path(dir_str)
    if not root.is_dir():
        return ()
    records: list[dict[str, Any]] = []
    for path in sorted(root.glob("*.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        for item in payload.get("benchmarks") or []:
            if isinstance(item, dict) and item.get("benchmark_id"):
                record = dict(item)
                record.setdefault("domain", payload.get("domain", ""))
                record["_manifest"] = path.name
                records.append(record)
    return tuple(records)


def load_benchmark_registry(
    benchmarks_dir: str | Path | None = None,
) -> list[dict[str, Any]]:
    """Return all registered benchmark records."""

    root = (
        Path(benchmarks_dir)
        if benchmarks_dir is not None
        else _default_benchmarks_dir()
    )
    if root is None:
        return []
    return [dict(item) for item in _load_cached(str(root.resolve()))]


def _tokenize_ascii_cjk(text: str) -> set[str]:
    lower = str(text or "").lower()
    words = set(re.findall(r"[a-z0-9][a-z0-9_.+-]*", lower))
    for run in re.findall(r"[\u4e00-\u9fff]+", lower):
        if len(run) == 1:
            words.add(run)
        else:
            words.update(run[i : i + 2] for i in range(len(run) - 1))
    return words


def _record_blob(rec: dict[str, Any]) -> str:
    parts = [
        str(rec.get("benchmark_id") or ""),
        str(rec.get("dataset") or ""),
        " ".join(rec.get("dataset_aliases") or []),
        str(rec.get("domain") or ""),
        str(rec.get("task") or ""),
        " ".join(rec.get("task_aliases") or []),
        str(rec.get("split_protocol") or ""),
        str(rec.get("input_modality") or ""),
        str(rec.get("source_ref") or ""),
    ]
    for tier in ("tier1_baselines", "tier2_strong_baselines"):
        for b in rec.get(tier) or []:
            parts.append(str(b.get("name") or ""))
            parts.append(" ".join(b.get("aliases") or []))
    return " ".join(parts).lower()


def _names_dataset(record: dict[str, Any], text: str) -> bool:
    return any(
        re.search(rf"(?<![a-z0-9]){re.escape(name)}(?![a-z0-9])", text, re.I)
        for name in [record["dataset"], *record.get("dataset_aliases", [])]
        if name
    )


def named_benchmark_dependencies(query: str) -> set[str]:
    return {
        entry_id
        for record in load_benchmark_registry()
        if _names_dataset(record, query)
        for entry_id in record.get("wiki_ids", [])
    }


def page_benchmark_dependencies(entry: dict[str, Any]) -> set[str]:
    """Resolve direct registry links and pages quoting a registered score."""
    content = entry.get("content") or entry.get("excerpt") or {}
    scores = [
        (line, {float(n) for n in values})
        for line in "\n".join(map(str, content.values())).casefold().splitlines()
        if (values := re.findall(r"(?<![\d.])\d+\.\d+(?!\d)", line))
    ]
    dependencies = set()
    for record in load_benchmark_registry():
        ids = record.get("wiki_ids", [])
        if entry["id"] in ids or any(
            not numbers.isdisjoint(baseline.get("metrics", {}).values())
            and (
                _names_dataset(record, line)
                or any(
                    name.casefold() in line
                    for name in [baseline["name"], *baseline.get("aliases", [])]
                    if name
                )
            )
            for line, numbers in scores
            for tier in ("tier1_baselines", "tier2_strong_baselines")
            for baseline in record.get(tier, [])
        ):
            dependencies.update(ids)
    return dependencies


def lookup_benchmarks(
    query: str = "",
    *,
    dataset: str = "",
    task: str = "",
    domain: str = "",
    limit: int = 6,
    benchmarks_dir: str | Path | None = None,
    store: KnowledgeStore | None = None,
) -> dict[str, Any]:
    """Deterministically look up registered datasets, Tier-1/Tier-2 baselines, and pitfalls."""

    records = load_benchmark_registry(benchmarks_dir=benchmarks_dir)
    limit = max(1, min(int(limit), 25))
    ds_q = dataset.strip().lower()
    task_q = task.strip().lower()
    dom_q = domain.strip().lower()
    q_tokens = _tokenize_ascii_cjk(query)

    scored: list[tuple[float, dict[str, Any]]] = []
    for rec in records:
        if dom_q and str(rec.get("domain") or "").lower() != dom_q:
            continue
        blob = _record_blob(rec)
        score = 0.0

        ds_names = [str(rec.get("dataset") or "").lower()] + [
            str(a).lower() for a in (rec.get("dataset_aliases") or [])
        ]
        if ds_q:
            if any(
                ds_q == name or ds_q in name or name in ds_q
                for name in ds_names
                if name
            ):
                score += 6.0
            else:
                continue

        task_names = [str(rec.get("task") or "").lower()] + [
            str(a).lower() for a in (rec.get("task_aliases") or [])
        ]
        if task_q:
            if any(task_q == t or task_q in t or t in task_q for t in task_names if t):
                score += 5.0
            else:
                continue

        if q_tokens:
            # Explicit dataset alias hit carries strong weight.
            q_lower = query.lower()
            for name in ds_names:
                if name and len(name) >= 4 and name in q_lower:
                    score += 5.0
                    break
            for t in task_names:
                if t and len(t) >= 3 and t in q_lower:
                    score += 3.0
                    break
            rec_tokens = _tokenize_ascii_cjk(blob)
            overlap = q_tokens & rec_tokens
            if not overlap and score == 0.0:
                continue
            score += len(overlap) * 0.6

        if not (ds_q or task_q or q_tokens):
            score = 1.0
        if score > 0.0:
            scored.append((score, rec))

    scored.sort(key=lambda pair: (-pair[0], str(pair[1].get("benchmark_id") or "")))
    matches = [
        {k: v for k, v in rec.items() if not k.startswith("_")}
        for _, rec in scored[:limit]
    ]
    if store is not None:
        from .revisit import dependency_constraints

        for item in matches:
            checks = dependency_constraints(store, set(item.get("wiki_ids", [])))
            if checks:
                item["pending_evidence"] = checks
                item["known_pitfalls"] = [
                    note
                    for note in item.get("known_pitfalls", [])
                    if not re.search(r"\b(?:TSS|AUC|HSS|F1|MCC)\b.*\d\.\d", note, re.I)
                ]
                for tier in ("tier1_baselines", "tier2_strong_baselines"):
                    item[tier] = [
                        {
                            "name": b["name"],
                            "aliases": b.get("aliases", []),
                            "metrics": {},
                        }
                        for b in item.get(tier, [])
                    ]
    return {
        "schema_version": SCHEMA_VERSION,
        "status": "ok" if matches else "empty",
        "count": len(matches),
        "benchmarks": matches,
    }


def _baseline_matches(declared: list[str], baseline: dict[str, Any]) -> bool:
    candidates = [str(baseline.get("name") or "").lower()] + [
        str(a).lower() for a in (baseline.get("aliases") or [])
    ]
    declared_low = [str(d).strip().lower() for d in declared if str(d).strip()]
    for d in declared_low:
        for c in candidates:
            if c and (c == d or c in d or d in c):
                return True
    return False


def audit_claim_against_benchmarks(
    *,
    dataset: str,
    task: str = "",
    reported_metrics: dict[str, float] | None = None,
    declared_baselines: list[str] | None = None,
    split_protocol: str = "",
    input_modality: str = "",
    claim_text: str = "",
    benchmarks_dir: str | Path | None = None,
    store: KnowledgeStore | None = None,
) -> dict[str, Any]:
    """Audit an experiment's baselines, protocol, and wording against the SOTA registry.

    Returns a deterministic verdict so ``solar-evidence`` and ``solar-planner``
    catch weak-baseline traps (e.g. comparing only against frozen DeiT-Tiny +
    logreg on JW-FD_V2) and protocol/split mismatches before claims are published.
    """

    lookup = lookup_benchmarks(
        query=f"{dataset} {task}".strip(),
        dataset=dataset,
        task=task,
        limit=3,
        benchmarks_dir=benchmarks_dir,
        store=store,
    )
    if not lookup["benchmarks"]:
        return {
            "schema_version": SCHEMA_VERSION,
            "verdict": "unregistered_benchmark",
            "reason": f"No registered benchmark matched dataset={dataset!r}, task={task!r}.",
            "missing_tier1": [],
            "missing_tier2": [],
            "weak_baseline_flags": [],
            "protocol_warnings": [],
            "metric_gaps": [],
            "required_wording_cap": (
                "No registered benchmark found; verify published strong baselines "
                "via lit_search before claiming SOTA."
            ),
            "recommended_actions": [
                "Search literature (lit_search) for published baselines on this dataset and register them."
            ],
            "reference_benchmark": None,
        }

    ref = lookup["benchmarks"][0]
    declared = [str(b).strip() for b in (declared_baselines or []) if str(b).strip()]
    declared_blob = " ".join(declared).lower()

    # 1. Tier-1 operational sanity check
    missing_tier1: list[str] = []
    for key, pattern in _TIER1_HINTS.items():
        if any(
            key in str(b.get("name") or "").lower()
            for b in ref.get("tier1_baselines") or []
        ):
            if not pattern.search(declared_blob):
                missing_tier1.append(key)

    # 2. Tier-2 strong published baselines check
    tier2 = list(ref.get("tier2_strong_baselines") or [])
    matched_tier2 = [b["name"] for b in tier2 if _baseline_matches(declared, b)]
    missing_tier2 = [b["name"] for b in tier2 if b["name"] not in matched_tier2]

    # 3. Weak-baseline trap detection
    weak_patterns = [str(p).lower() for p in (ref.get("weak_baseline_patterns") or [])]
    weak_flags = [
        d for d in declared if any(pat and pat in d.lower() for pat in weak_patterns)
    ]

    # 4. Protocol / split / modality alignment check
    protocol_warnings: list[str] = []
    ref_split = str(ref.get("split_protocol") or "").lower()
    exp_split = str(split_protocol or "").lower()
    if exp_split and ref_split:
        for left, right in _SPLIT_CONFLICT_PAIRS:
            if (left in ref_split and right in exp_split) or (
                right in ref_split and left in exp_split
            ):
                protocol_warnings.append(
                    f"Split protocol differs from registered anchor ({ref['split_protocol']} vs {split_protocol}); "
                    "either run an anchor evaluation on the official split or retrain Tier-2 strong baselines on the custom split."
                )
                break
    exp_mod = str(input_modality or "").lower()
    if (
        exp_mod
        and ("mp4" in exp_mod or "jpeg" in exp_mod)
        and "png" in str(ref.get("input_modality") or "").lower()
    ):
        protocol_warnings.append(
            "Input modality uses MP4/JPEG approximation instead of full-resolution PNG/FITS; "
            "disclose input fidelity gap when comparing against published vision baselines."
        )

    # 5. Quantitative metric comparison against strongest registered Tier-2 baseline
    reported = {
        str(k).strip().lower().replace("-", "_"): float(v)
        for k, v in (reported_metrics or {}).items()
        if isinstance(v, (int, float))
    }
    metric_gaps: list[dict[str, Any]] = []
    strongest_by_metric: dict[str, tuple[str, float]] = {}
    for b in tier2:
        for mk, mv in (b.get("metrics") or {}).items():
            if not isinstance(mv, (int, float)):
                continue
            mkey = str(mk).lower().replace("-", "_")
            prev = strongest_by_metric.get(mkey)
            better = prev is None or (
                mv < prev[1] if mkey in _LOWER_IS_BETTER else mv > prev[1]
            )
            if better:
                strongest_by_metric[mkey] = (str(b["name"]), float(mv))

    trailing_strong_sota = False
    for mkey, (best_name, best_val) in strongest_by_metric.items():
        if mkey not in reported:
            continue
        rep_val = reported[mkey]
        delta = round(rep_val - best_val, 4)
        beats = delta < 0 if mkey in _LOWER_IS_BETTER else delta >= 0
        if not beats:
            trailing_strong_sota = True
        metric_gaps.append(
            {
                "metric": mkey,
                "reported": rep_val,
                "reference_model": best_name,
                "reference_value": best_val,
                "delta": delta,
                "beats_reference": beats,
            }
        )

    # 6. Verdict & wording cap
    has_overclaim = bool(_OVERCLAIM_RE.search(claim_text or ""))
    no_tier2_tested = bool(tier2) and not matched_tier2
    if (
        ref.get("pending_evidence")
        or no_tier2_tested
        or (weak_flags and not matched_tier2)
        or (trailing_strong_sota and has_overclaim)
    ):
        verdict = "downgrade_required"
    elif missing_tier2 or missing_tier1 or protocol_warnings or trailing_strong_sota:
        verdict = "protocol_mismatch_warning"
    else:
        verdict = "pass"

    actions: list[str] = []
    if no_tier2_tested:
        actions.append(
            f"Run or retrain at least one Tier-2 strong baseline ({', '.join(missing_tier2[:3])}) under the exact same split."
        )
    if missing_tier1:
        actions.append(
            f"Add missing Tier-1 sanity baseline(s): {', '.join(missing_tier1)}."
        )
    if protocol_warnings:
        actions.append(
            "Disclose split/modality differences explicitly and add an official-split anchor run."
        )
    if trailing_strong_sota:
        actions.append(
            "Reported metrics trail the strongest registered reference on at least one primary metric; explain protocol/modality differences rather than claiming SOTA."
        )

    wording_cap = (
        "结论必须限定为“相对受限低成本/内部基线的改进”，禁止使用“全面超越所有可比基线/突破学界前沿/SOTA”等表述。"
        if verdict == "downgrade_required"
        else (
            "允许报告相对已测基线的改进，但须显式注明切分/模态差异与未覆盖的强基线边界。"
            if verdict == "protocol_mismatch_warning"
            else "已满足双层基线与同口径强参照核验，可按实测置信区间客观报告领先幅度。"
        )
    )

    if ref.get("pending_evidence"):
        wording_cap = "基准有未决证据，禁止移用成绩或据此宣称领先。"
        actions[:0] = [c["text"] for c in ref["pending_evidence"]]
    return {
        "schema_version": SCHEMA_VERSION,
        "pending_evidence": ref.get("pending_evidence", []),
        "verdict": verdict,
        "benchmark_id": ref["benchmark_id"],
        "dataset": ref["dataset"],
        "task": ref["task"],
        "matched_tier2": matched_tier2,
        "missing_tier1": missing_tier1,
        "missing_tier2": missing_tier2,
        "weak_baseline_flags": weak_flags,
        "overclaim_detected": has_overclaim,
        "protocol_warnings": protocol_warnings,
        "metric_gaps": metric_gaps,
        "known_pitfalls": list(ref.get("known_pitfalls") or []),
        "required_wording_cap": wording_cap,
        "recommended_actions": actions,
        "reference_benchmark": {
            "benchmark_id": ref["benchmark_id"],
            "source_ref": ref.get("source_ref", ""),
            "split_protocol": ref.get("split_protocol", ""),
            "wiki_ids": list(ref.get("wiki_ids") or []),
            "tier2_strong_baselines": tier2,
        },
    }


__all__ = [
    "SCHEMA_VERSION",
    "audit_claim_against_benchmarks",
    "load_benchmark_registry",
    "lookup_benchmarks",
]
