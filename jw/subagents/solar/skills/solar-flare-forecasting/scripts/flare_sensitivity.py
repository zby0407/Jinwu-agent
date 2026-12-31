"""Development support and post-hoc checks. No fitting, thresholds or promotion."""

from bisect import bisect_left, bisect_right
from collections import defaultdict
from datetime import timedelta

import verify_full_disk_backtest as check
from flare_diagnostics import paired_months, summarize
from flare_signals import AFTERGLOW_HOURS, excluded_peak_ages, recipe

# SILSO smoothed minima, grouped by UTC issue month, for the 1970–2020 archive.
# https://www.sidc.be/SILSO/DATA/Cycles/TableCyclesMiMa.txt
MINIMA = ("1964-10", "1976-03", "1986-09", "1996-08", "2008-12", "2019-12")


def target_rows(scored, option):
    if option == "inside_m":
        return [r for r in scored if r["y_c"] == "1"]
    return [
        r
        for r in scored
        if bool(int(r[f"persistence_{option[-1]}"])) == (option == "active_m")
    ]


def _without_afterglow(rows, calendar, terms):
    peaks = sorted(peak for _, peak in calendar["c"])
    spans = [
        (timedelta(hours=end), timedelta(hours=start))
        for start, end in excluded_peak_ages(terms)
    ]
    clean = []
    for row in rows:
        cutoff = check.timestamp(row["cutoff"])
        if all(
            bisect_left(peaks, cutoff - left) == bisect_left(peaks, cutoff - right)
            for left, right in spans
        ):
            clean.append(row)
    return clean


def state_preflight(rows, calendar, plan):
    """Reject untestable designs without consulting the evaluation labels."""
    target = plan["target"]
    observed = [
        r
        for r in rows
        if r["split"] == "threshold" and r["y_c"] != "" and r["signal"] != ""
    ]
    terms = recipe(plan["signal"], plan["model"])[1]
    groups = {
        "quiet": [r for r in observed if r["repeat_weight"] == 0],
        "repeat": [r for r in observed if r["repeat_weight"] > 0],
        "clean_target": _without_afterglow(
            target_rows(observed, target), calendar, terms
        ),
    }
    if plan["model"] == "tri":
        if target != "inside_m":
            raise ValueError("三状态仅可用于 inside_m")
        for state in ("quiet", "buildup"):
            groups[state] = [r for r in observed if r["state"] == state]
    support = {}
    for name, group in groups.items():
        pos = sum(int(r[f"y_{target[-1]}"]) for r in group)
        neg = len(group) - pos
        if min(pos, neg) < 30:
            raise ValueError(
                f"{target} 开发期 {name} 仅正 {pos} 负 {neg}，各需 30。未训练，请调整信号或滞后。"
            )
        support[name] = dict(positive=pos, negative=neg)
    for name in ("quiet", "buildup"):
        if name in groups and len({r["signal"] for r in groups[name]}) < 2:
            raise ValueError(
                f"{target} {name} 信号无变化，未训练，请改用有变化的前兆信号。"
            )
    return support


def _ranked(rows, level, model, budget):
    """The first unaffordable negative excludes its entire tie, even positive ties."""
    if budget < 0:
        return None
    key = f"{model}_{level}"
    negative = sorted((r[key] for r in rows if r[f"y_{level}"] == "0"), reverse=True)
    return {
        r["issue_time"]
        for r in rows
        if budget >= len(negative) or r[key] > negative[budget]
    }


def _contrast(rows, onsets, level, scores, target, *, common_fallback=False):
    times = {r["issue_time"] for r in rows}
    negative = {r["issue_time"] for r in rows if r[f"y_{level}"] == "0"}
    episodes = [(start, group) for start, group in onsets if group.keys() <= times]
    first_windows = {t for _, group in episodes for t in group}
    models = list(scores)
    subset = [r for r in rows if r["issue_time"] in target]
    locked = {
        m: {r["issue_time"] for r in rows if r[f"{m}_alarm_{level}"]} for m in models
    }
    budget = len(negative & locked["parent"])

    def counts(alerts):
        if alerts is None:
            return None
        leads = {
            start: max(group[t] for t in group.keys() & alerts)
            for start, group in episodes
            if group.keys() & alerts
        }
        return dict(
            fp=len(negative & alerts),
            fn=len(times - negative - alerts),
            first_window_fn=len(first_windows - alerts),
            other_positive_fn=len(times - negative - first_windows - alerts),
            slice_fp=len(target & negative & alerts),
            slice_fn=len((target & times) - negative - alerts),
            hits=len(leads),
            hits_12h=sum(h >= 12 for h in leads.values()),
            leads_hours=leads,
        )

    result = dict(
        n=len(times),
        negative=len(negative),
        slice_n=len(subset),
        slice_positive=len((times & target) - negative),
        slice_scores=summarize(subset, scores, level, models),
        fully_covered=len(episodes),
        budget=budget,
        locked={m: counts(locked[m]) for m in models},
        ranked={m: counts(_ranked(rows, level, m, budget)) for m in models},
    )
    if common_fallback:
        observed = [r for r in rows if r["signal"] != ""]
        missing = times - {r["issue_time"] for r in observed}
        if "dual" in models:
            threshold = scores["dual"]["threshold_metrics"]["threshold"]
            result["at_dual_threshold"] = {
                m: counts(
                    {r["issue_time"] for r in rows if r[f"{m}_{level}"] >= threshold}
                )
                for m in ("dual", "split_only", "features_only", "candidate")
            }
            result["by_state"] = {
                state: summarize(
                    [r for r in observed if r["state"] == state], scores, level, models
                )
                for state in ("quiet", "buildup", "repeat")
            }
        fixed = missing & locked["pooled"]
        remaining = budget - len(negative & fixed)
        result["pooled_missing_fp"] = budget - remaining
        result["common_fallback"] = {"parent": result["ranked"]["parent"]}
        for m in models:
            if m != "parent":
                ranked = _ranked(observed, level, m, remaining)
                result["common_fallback"][m] = counts(
                    None if ranked is None else fixed | ranked
                )
    return result


def _cycles(scored, level, scores, onsets):
    groups = defaultdict(list)
    for row in scored:
        cycle = 19 + bisect_right(MINIMA, row["issue_time"][:7])
        groups[str(cycle)].append(row)
    periods = {}
    for key, rows in groups.items():
        times = {r["issue_time"] for r in rows}
        covered = sum(group.keys() <= times for _, group in onsets)
        stats = summarize(rows, scores, level, scores)
        interval = paired_months(rows, scores, level, "candidate", "parent")
        periods[key] = dict(
            first=min(times),
            last=max(times),
            fully_covered=covered,
            models=stats,
            paired_vs_parent=interval,
            comparable=covered >= 2 and interval["tss"] is not None,
        )
    return dict(
        periods=periods,
        status="descriptive_only"
        if sum(p["comparable"] for p in periods.values()) >= 2
        else "insufficient",
    )


def diagnose(rows, calendar, plan, group):
    option = plan["target"]
    level = option[-1]
    test = [r for r in rows if r["split"] == "test"]
    scored = [r for r in test if r[f"y_{level}"] != ""]
    target = {r["issue_time"] for r in target_rows(scored, option)}
    observed = [r for r in scored if r["signal"] != ""]
    _, terms = recipe(plan["signal"], plan["model"])
    clean = _without_afterglow(observed, calendar, terms)
    onsets = []
    for start, windows in check.episode_windows(test, calendar[level], level):
        if windows:
            leads = {
                r["issue_time"]: (
                    start - check.timestamp(r["issue_time"])
                ).total_seconds()
                / 3600
                for r in windows
            }
            onsets.append((start.isoformat(), leads))
    scores = {
        m: {"threshold_metrics": {"threshold": t}}
        for m, t in group["operating_points"].items()
    }
    args = onsets, level, scores, target
    return dict(
        exploratory_only=True,
        full=_contrast(scored, *args, common_fallback=True),
        observed=_contrast(observed, *args),
        clean=_contrast(clean, *args),
        afterglow_hours=AFTERGLOW_HOURS,
        cycles=_cycles(scored, level, scores, onsets),
    )
