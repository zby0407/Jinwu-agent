"""Descriptive diagnostics for verified full-disk forecasts at locked thresholds."""

from collections import defaultdict
from itertools import groupby
from math import fsum
from operator import itemgetter
from random import Random
from statistics import quantiles

_DRAWS = 2000


def _binary(value):
    value = float(value)
    if value not in (0, 1):
        raise ValueError("expected a binary outcome or persistence flag")
    return int(value)


def _probability(value):
    value = float(value)
    if not 0 <= value <= 1:
        raise ValueError("expected a probability in [0, 1]")
    return value


def _scored(rows, level):
    for row in rows:
        label = row[f"y_{level}"]
        if label != "":
            yield row, _binary(label)


def _ratio(numerator, denominator):
    return numerator / denominator if denominator else None


def _auc(pairs, positive):
    """ROC AUC from the sum of positive ranks, averaging each tied group."""
    negative = len(pairs) - positive
    if not positive or not negative:
        return None
    rank = 1
    rank_sum = 0
    for _, group in groupby(sorted(pairs), key=itemgetter(0)):
        labels = [y for _, y in group]
        rank_sum += sum(labels) * (rank + (len(labels) - 1) / 2)
        rank += len(labels)
    return (rank_sum - positive * (positive + 1) / 2) / (positive * negative)


def summarize(rows, scores, level, models):
    """Score all models on the same labeled windows without rounding CSV values."""
    scored = list(_scored(rows, level))
    n = len(scored)
    positive = sum(y for _, y in scored)
    negative = n - positive
    result = {}
    for model in models:
        threshold = _probability(scores[model]["threshold_metrics"]["threshold"])
        pairs = [(_probability(row[f"{model}_{level}"]), y) for row, y in scored]
        tp = sum(y for p, y in pairs if p >= threshold)
        fp = sum(1 - y for p, y in pairs if p >= threshold)
        tn = negative - fp
        pod = _ratio(tp, positive)
        pofd = _ratio(fp, negative)
        result[model] = {
            "n": n,
            "positive": positive,
            "mean_p": _ratio(fsum(p for p, _ in pairs), n),
            "rate": _ratio(positive, n),
            "auc": _auc(pairs, positive),
            "brier": _ratio(fsum((p - y) ** 2 for p, y in pairs), n),
            "tp": tp,
            "fp": fp,
            "tn": tn,
            "fn": positive - tp,
            "pod": pod,
            "pofd": pofd,
            "far": _ratio(fp, tp + fp),
            "tss": pod - pofd if positive and negative else None,
            "accuracy": _ratio(tp + tn, n),
        }
    return result


def slices(rows, scores, level, models):
    """Group test windows by UTC issue year and activity known at the cutoff."""
    threshold = [row for row in rows if row["split"] == "threshold"]
    test = [row for row in rows if row["split"] == "test"]
    years = defaultdict(list)
    recent, quiet = [], []
    for row in test:
        years[row["issue_time"][:4]].append(row)
        if _binary(row[f"persistence_{level}"]):
            recent.append(row)
        else:
            quiet.append(row)

    def report(group):
        return summarize(group, scores, level, models)

    return {
        "threshold": report(threshold),
        "test": report(test),
        "years": {year: report(years[year]) for year in sorted(years)},
        "recent": report(recent),
        "quiet": report(quiet),
    }


def _month_totals(block):
    positive = sum(y for y, _, _ in block)
    return (
        positive,
        len(block) - positive,
        sum(delta for y, delta, _ in block if y),
        sum(delta for y, delta, _ in block if not y),
        fsum(loss for _, _, loss in block),
    )


def _interval(values, comparisons=1):
    if len(values) < 0.95 * _DRAWS * comparisons:
        return None
    cuts = quantiles(values, n=40 * comparisons, method="inclusive")
    return [cuts[0], cuts[-1]]


def paired_months(rows, scores, level, candidate, reference, *, comparisons=1):
    """Paired 95% percentile intervals for candidate minus reference.

    Resample whole UTC test months, pooling their window counts and losses.
    Require 12 scored months and at least 95% defined draws per metric.
    """
    tc = _probability(scores[candidate]["threshold_metrics"]["threshold"])
    tr = _probability(scores[reference]["threshold_metrics"]["threshold"])
    months = defaultdict(list)
    test = (row for row in rows if row["split"] == "test")
    for row, y in _scored(test, level):
        p = _probability(row[f"{candidate}_{level}"])
        q = _probability(row[f"{reference}_{level}"])
        alarm_delta = (p >= tc) - (q >= tr)
        loss_delta = (p - y) ** 2 - (q - y) ** 2
        months[row["issue_time"][:7]].append((y, alarm_delta, loss_delta))

    n = len(months)
    if n < 12:
        return {"months": n, "tss": None, "brier": None}
    blocks = [_month_totals(months[key]) for key in sorted(months)]
    rng = Random(42)
    tss, brier = [], []
    for _ in range(_DRAWS * comparisons):
        sample = rng.choices(blocks, k=n)
        pos, neg, dtp, dfp, loss = map(fsum, zip(*sample, strict=True))
        if pos and neg:
            tss.append(dtp / pos - dfp / neg)
        brier.append(loss / (pos + neg))
    return {
        "months": n,
        "tss": _interval(tss, comparisons),
        "brier": _interval(brier, comparisons),
    }
