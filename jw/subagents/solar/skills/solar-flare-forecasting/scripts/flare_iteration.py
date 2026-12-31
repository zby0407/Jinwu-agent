"""Diagnose a frozen two-level forecast and test one predeclared correction."""

import argparse
import csv
import json
import os
import time
from pathlib import Path

import numpy as np
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

import full_disk_data as data
import flare_sensitivity
import flare_signals
import verify_full_disk_backtest as check
from flare_diagnostics import paired_months, slices, summarize
from flare_protocol import raw_inputs
from run_full_disk_backtest import lock_threshold

OPTIONS = {
    "conditional_m": "固定 C+，历史 C+ 正窗条件回归再乘预测 P(C+)；对照为同输入直接 M+ 回归。检验实际 C+ 窗内 M+ 误报减少且命中不减。",
    "recent_m": "固定 C+，按已知近期活动修正 M+ 概率，对照为统一校准。检验近期有 M+ 时误报减少且命中不减。",
    "recent_c": "固定 M+，按已知近期活动修正 C+ 概率，对照为统一校准。检验近期无 C+ 时漏报减少且误报不增。",
}
LEVELS = ("c", "m")
SWARM_TARGETS = {"inside_m", "active_m", "quiet_c"}
POLICY = "相对父版与简单对照均需目标切片改善、准确率与首发（含提前 12h）不降、Brier 不增、TSS 不降且月配对差 95% 下界 ≥ −0.01；评估 POFD ≤ 10%。缺证据不保留。"
SCRIPTS = (
    "flare_signals.py",
    "flare_sensitivity.py",
    "flare_iteration.py",
    "flare_protocol.py",
    "flare_diagnostics.py",
    "full_disk_data.py",
    "verify_full_disk_backtest.py",
    "run_full_disk_backtest.py",
    "verify_probabilistic_forecast.py",
    "validate_forecast_split.py",
)


def error_profile(rows, model, scores):
    valid = [r for r in rows if r["split"] == "test" and r["y_c"] != ""]
    c_only = [r for r in valid if int(r["y_c"]) and not int(r["y_m"])]
    m_false = [r for r in valid if not int(r["y_m"]) and r[f"{model}_alarm_m"]]
    c_miss = [r for r in valid if int(r["y_c"]) and not r[f"{model}_alarm_c"]]
    active = [r for r in valid if int(r["y_c"])]
    return {
        "n": len(valid),
        "m_false": len(m_false),
        "m_false_c_only": sum(int(r["y_c"]) for r in m_false),
        "m_false_no_c": sum(not int(r["y_c"]) for r in m_false),
        "c_only_windows": len(c_only),
        "m_false_recent_m": sum(int(r["persistence_m"]) for r in m_false),
        "c_misses": len(c_miss),
        "c_misses_no_recent_c": sum(not int(r["persistence_c"]) for r in c_miss),
        "m_within_c": summarize(active, scores["m"], "m", [model])[model],
    }


def validated_rows(parent, study, plan=None):
    signal = plan.get("signal") if plan else None
    model = plan.get("model", "linear") if plan else "linear"
    path = parent / "replay/receipt.json"
    receipt = json.loads(path.read_bytes())
    previous = json.loads((study / "receipt.json").read_bytes())
    table = study / "predictions.csv"
    if (
        previous["parent_sha256"] != check.sha(path)
        or receipt["mode"] != "exploratory_backtest"
        or receipt["min_label_coverage"] != 0.9
        or receipt["embargo_hours"] != 24
        or receipt["pofd_cap"] != 0.1
        or receipt["predictions_sha256"] != check.sha(parent / "replay/predictions.csv")
        or any(
            receipt["code_sha256"].get(name)
            != check.sha(Path(__file__).with_name(name))
            for name in (
                "full_disk_data.py",
                "run_full_disk_backtest.py",
                "verify_probabilistic_forecast.py",
                "validate_forecast_split.py",
            )
        )
        or previous["input_sha256"] != receipt["input_sha256"]
        or previous["predictions_sha256"] != check.sha(table)
        or previous["lag"] != receipt["lag_minutes"]
        or previous["cap"] != receipt["pofd_cap"]
        or previous["exploratory"] is not True
    ):
        raise ValueError("研究版本与项目冻结输入或预测指纹不匹配")
    original = receipt["boundaries_utc"]
    dates = previous["boundaries_utc"]
    if (
        len(dates) != 5
        or any(data.utc(data.minute(d))[:10] != d for d in dates)
        or dates[:2] != original[:2]
        or dates[3:] != original[3:]
        or not dates[1] < dates[2] <= original[2]
        or dates[-1] > "2021-01-01"
    ):
        raise ValueError("研究时间范围不匹配")
    calendar, _, issues, schedule, events, coverage, _, flux, offsets = raw_inputs(
        parent / "inputs", receipt, False
    )
    if issues:
        raise ValueError("；".join(issues))
    start = data.minute(dates[2])
    if (
        (events.start_time < start - data.DAY)
        & (events.time + previous["lag"] >= start)
    ).any():
        raise ValueError("校准标签在选阈时尚不可知")
    mask = schedule.t.to_numpy() >= start
    schedule = schedule.loc[mask].reset_index(drop=True)
    ts = schedule.t.to_numpy()
    history, labels = data.event_features(events, ts, previous["lag"])
    valid = coverage[mask] >= 0.9
    rows = []
    with table.open(encoding="utf-8", newline="") as stream:
        for i, (raw, t) in enumerate(zip(csv.DictReader(stream), ts, strict=True)):
            split = "test" if schedule.split.iat[i] == "test" else "threshold"
            if (raw["split"], raw["issue_time"], raw["cutoff"]) != (
                split,
                data.utc(t),
                data.utc(t - previous["lag"]),
            ):
                raise ValueError("签发时序与原始协议不匹配")
            row = {k: raw[k] for k in ("issue_time", "cutoff", "split")}
            for level in LEVELS:
                y = str(int(labels[level].iat[i])) if valid[i] else ""
                recent = int(history[f"count_{level}_1d"].iat[i] > 0)
                if raw[f"y_{level}"] != y or int(raw[f"persistence_{level}"]) != recent:
                    raise ValueError("标签、缺测或近期活动标志不匹配")
                row[f"y_{level}"] = y
                row[f"persistence_{level}"] = recent
                row[f"parent_{level}"] = float(raw[f"selected_{level}"])
                row[f"parent_alarm_{level}"] = int(raw[f"selected_alarm_{level}"])
            if not 0 <= row["parent_m"] <= row["parent_c"] <= 1:
                raise ValueError("父实验概率层级错误")
            rows.append(row)
    if signal:
        short = None
        if any(
            k in flare_signals.SHORT
            for k, _, _ in flare_signals.recipe(signal, model)[1]
        ):
            first = int(ts[0] - offsets[mask][0])
            short = flare_signals.read_short(
                [
                    parent / "inputs" / s
                    for s in previous["input_sha256"]
                    if s.endswith(".nc")
                ],
                first,
                first + len(flux),
            )
        extra = flare_signals.signal(
            signal,
            events,
            flux,
            offsets[mask],
            ts,
            previous["lag"],
            short=short,
            model=model,
        )
        for row, value in zip(rows, extra, strict=True):
            row["signal"] = value.tolist() if np.isfinite(value).all() else ""
        if model in ("dual", "tri"):
            flare_signals.dual_history(
                rows, plan["target"][-1], history, events, ts - previous["lag"]
            )
        if model == "tri":
            flare_signals.buildup_history(rows, events, ts - previous["lag"])
    return previous, rows, calendar


def _logit(p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return np.log(p / (1 - p))


def _fit(x, y, fit, predict, model="linear"):
    if model == "tree":
        from sklearn.ensemble import HistGradientBoostingClassifier

        clf = HistGradientBoostingClassifier(
            max_iter=50,
            max_depth=2,
            min_samples_leaf=60,
            learning_rate=0.08,
            l2_regularization=2,
            random_state=42,
            early_stopping=False,
        )
    else:
        clf = LogisticRegression(C=1, solver="lbfgs", max_iter=500)
        if model == "interaction":
            x = np.column_stack([x, x[:, 0] * x[:, 1]])
        elif model == "spline":
            from sklearn.preprocessing import SplineTransformer

            spline = SplineTransformer(
                n_knots=4, degree=2, extrapolation="constant", include_bias=False
            )
            spline.fit(x[fit, 1:])
            x = np.column_stack([x[:, 0], spline.transform(x[:, 1:])])
    clf.fit(x[fit], y[fit])
    return clf.predict_proba(x[predict])[:, 1]


def _split_quiet(output, fold, first_x, rates, y, quiet, predict, buildup):
    groups = {"quiet": ~buildup, "buildup": buildup}
    counts = {
        name: np.bincount(y[quiet & mask], minlength=2).tolist()
        for name, mask in groups.items()
    }
    fold["split_counts"] = counts
    if any(min(pair) < 30 for pair in counts.values()):
        if fold["predict"] == "test":
            raise ValueError("成熟开发样本不足，停止三状态训练")
        fold["tri_fallback"] = "dual"
        return
    if not predict.any():
        return
    rich = np.column_stack((first_x, rates))
    output["features_only"][predict] = _fit(rich, y, quiet, predict)
    for mask in groups.values():
        selected = predict & mask
        if selected.any():
            output["split_only"][selected] = _fit(first_x, y, quiet & mask, selected)
            output["candidate"][selected] = _fit(rich, y, quiet & mask, selected)


def correct(rows, option, calendar, model="linear"):
    """Only past, mature development outcomes may enter the correction layer."""
    level = option[-1]
    engineered = "signal" in rows[0]
    if model not in flare_signals.MODELS or (not engineered and model != "linear"):
        raise ValueError("模型未登记或缺少必要输入")
    conditional = not engineered and option == "conditional_m"
    c, m = (np.array([r[f"parent_{k}"] for r in rows]) for k in LEVELS)
    base = m if level == "m" else c
    state = np.array(
        [[r["persistence_c"], r["persistence_m"]] for r in rows], dtype=float
    )
    z = _logit(base)
    x = np.column_stack([_logit(c), _logit(m), state]) if conditional else z[:, None]
    alt = x if conditional else np.column_stack([z, state, z[:, None] * state])
    if engineered:
        absent = [np.nan] * 4 if model == "trajectory" else np.nan
        feature = np.array([r["signal"] if r["signal"] != "" else absent for r in rows])
        observed = np.array([r["signal"] != "" for r in rows])
    output = {"pooled": base.copy(), "candidate": base.copy()}
    if model in ("dual", "tri"):
        weight = np.array([r["repeat_weight"] for r in rows])
        activity = np.array(
            [
                [
                    r["strength_48h"],
                    np.log1p(r["count_72h"]),
                    np.log1p(r["age_hours_capped"]),
                ]
                for r in rows
            ]
        )
        if model == "tri":
            buildup = np.array([r["state"] == "buildup" for r in rows])
            rates = np.log1p(
                [
                    [r["c_only_24h"], r["c_only_prior_48h"] / 2, r["c_only_wait_hours"]]
                    for r in rows
                ]
            )
            output.update(
                dual=base.copy(), split_only=base.copy(), features_only=base.copy()
            )
        else:
            output.update(joint=base.copy(), fixed_mix=base.copy())
        for r in rows:
            r.update(quiet_raw="", repeat_raw="")
    elif model == "trajectory":
        output["unordered"] = base.copy()
    elif model != "linear":
        output["linear_signal"] = base.copy()
    if model == "tree":
        output["tree_only"] = base.copy()
    dev = np.array([r["split"] == "threshold" for r in rows])
    valid = np.array([r["y_c"] != "" for r in rows])
    y = np.array(
        [
            int(r[f"y_{level}"]) if d and v else -1
            for r, d, v in zip(rows, dev, valid, strict=True)
        ]
    )
    c_train = np.array(
        [d and v and r["y_c"] == "1" for r, d, v in zip(rows, dev, valid, strict=True)]
    )
    t = np.array(
        [int(check.timestamp(r["issue_time"]).timestamp()) // 60 for r in rows]
    )
    years = np.array([r["issue_time"][:4] for r in rows])
    folds = []
    for year in [*sorted(set(years[dev])), "test"]:
        target = ~dev if year == "test" else (years == year) & dev
        if not target.any():
            raise ValueError("缺少评估窗口")
        boundary = int(t[target].min())
        cutoff = check.timestamp(rows[np.flatnonzero(target)[0]]["cutoff"])
        train = dev & valid & (t + 2 * data.DAY <= boundary)
        for start, peak in calendar["c"]:
            onset = int(start.timestamp()) // 60
            if onset >= boundary - data.DAY:
                break
            if peak >= cutoff:
                train &= ~((t <= onset) & (t + data.DAY > onset))
        subset = train & c_train if conditional else train
        counts = np.bincount(y[subset], minlength=2)
        enabled = min(counts) >= 30 and min(np.bincount(y[train], minlength=2)) >= 30
        folds.append(
            {
                "predict": year,
                "start": data.utc(boundary),
                "last_train": data.utc(t[train][-1]) if train.any() else None,
                "all_train": int(train.sum()),
                "candidate_negative": int(counts[0]),
                "candidate_positive": int(counts[1]),
                "identity": not enabled,
            }
        )
        if not enabled:
            if year == "test":
                raise ValueError("开发期正负样本不足，停止训练")
            continue
        output["pooled"][target] = _fit(x, y, train, target)
        if model in ("dual", "tri"):
            fit = train & observed
            quiet = fit & (weight == 0)
            repeat = fit & (weight > 0)
            fold = folds[-1]
            fold["missing_signal"] = int((target & ~observed).sum())
            fold["quiet_counts"] = np.bincount(y[quiet], minlength=2).tolist()
            fold["repeat_counts"] = np.bincount(y[repeat], minlength=2).tolist()
            for key in output.keys() - {"pooled"}:
                output[key][target] = output["pooled"][target]
            if (
                min(*fold["quiet_counts"], *fold["repeat_counts"]) < 30
                or np.std(feature[quiet]) < 1e-10
            ):
                if year == "test":
                    raise ValueError(
                        "成熟开发样本不足或静默期信号无变化，停止双机制训练"
                    )
                fold["dual_fallback"] = "pooled"
                continue
            predict = target & observed
            if not predict.any():
                continue
            first_x = flare_signals.augment(x, feature, quiet)
            first_p = _fit(first_x, y, quiet, predict)
            repeat_p = _fit(np.column_stack((x, activity)), y, repeat, predict)
            w = weight[predict]
            output["candidate"][predict] = (1 - w) * first_p + w * repeat_p
            if model == "tri":
                for key in ("dual", "split_only", "features_only"):
                    output[key][predict] = output["candidate"][predict]
                _split_quiet(
                    output,
                    fold,
                    first_x,
                    rates,
                    y,
                    quiet,
                    predict & (weight == 0),
                    buildup,
                )
            else:
                output["joint"][predict] = _fit(
                    np.column_stack((first_x, activity)), y, fit, predict
                )
                fixed = float(weight[fit].mean())
                fold["fixed_weight"] = fixed
                output["fixed_mix"][predict] = (1 - fixed) * first_p + fixed * repeat_p
            for i, a, b in zip(np.flatnonzero(predict), first_p, repeat_p, strict=True):
                rows[i].update(quiet_raw=float(a), repeat_raw=float(b))
            continue
        if engineered:
            alt = flare_signals.augment(x, feature, train)
        if "unordered" in output:
            # Keep the distribution and parameter count but discard time order.
            unordered = np.column_stack((x, np.sort(alt[:, 1:], axis=1)))
            output["unordered"][target] = _fit(unordered, y, train, target)
        if "linear_signal" in output:
            output["linear_signal"][target] = _fit(alt, y, train, target)
        if "tree_only" in output:
            output["tree_only"][target] = _fit(x, y, train, target, "tree")
        pred = _fit(alt, y, subset, target, model)
        output["candidate"][target] = pred * c[target] if conditional else pred
        if engineered:
            missing = target & ~observed
            for key in output.keys() - {"pooled"}:
                output[key][missing] = output["pooled"][missing]
            folds[-1]["missing_signal"] = int(missing.sum())
    for key, p in output.items():
        output[key] = np.minimum(p, c) if level == "m" else np.maximum(p, m)
    return output, folds


def evaluate(rows, previous, calendar, option=None, architecture="linear"):
    scores = {k: {} for k in LEVELS}
    models = ["parent"]
    logs = []
    if option:
        if option not in (SWARM_TARGETS if rows and "signal" in rows[0] else OPTIONS):
            raise ValueError("未知实验")
        with threadpool_limits(limits=1):
            corrections, logs = correct(rows, option, calendar, architecture)
        models.extend(corrections)
        for i, r in enumerate(rows):
            for model, probs in corrections.items():
                for l in LEVELS:
                    r[f"{model}_{l}"] = (
                        float(probs[i]) if l == option[-1] else r[f"parent_{l}"]
                    )
    test = [r for r in rows if r["split"] == "test"]
    if not test:
        raise ValueError("缺少评估窗口")
    result = {}
    for l in LEVELS:
        dev = [r for r in rows if r["split"] == "threshold" and r[f"y_{l}"] != ""]
        for model in models:
            pairs = [(r[f"{model}_{l}"], int(r[f"y_{l}"])) for r in dev]
            expected = check.development_threshold(pairs, previous["cap"])
            if model == "parent":
                threshold = previous["thresholds"][l]["selected"]
            else:
                p, y = map(np.array, zip(*pairs, strict=True))
                threshold = lock_threshold(y, p, previous["cap"])
            if expected != threshold:
                raise ValueError("未复现选阈段阈值")
            scores[l][model] = {"threshold_metrics": {"threshold": threshold}}
            for row in rows:
                alarm = int(row[f"{model}_{l}"] >= threshold)
                key = f"{model}_alarm_{l}"
                if model == "parent" and alarm != row[key]:
                    raise ValueError("父实验报警位不匹配")
                row[key] = alarm
        group = slices(rows, scores[l], l, models)
        group["operating_points"] = {
            k: v["threshold_metrics"]["threshold"] for k, v in scores[l].items()
        }
        group["episodes"] = check.episodes(test, calendar[l], l, scores[l], models)
        if group["episodes"]["fully_covered"] < 2:
            raise ValueError("首发样本不足")
        if group["test"]["parent"]["tss"] is None:
            raise ValueError("评估期缺少正样本或负样本")
        if option and l == option[-1]:
            group["differences"] = {
                m: paired_months(rows, scores[l], l, "candidate", m)
                for m in ("parent", "pooled")
            }
            if option in SWARM_TARGETS:
                group["family_intervals"] = {
                    m: paired_months(rows, scores[l], l, "candidate", m, comparisons=6)
                    for m in ("parent", "pooled")
                }
        result[l] = group
    return {
        "levels": result,
        "errors": {model: error_profile(rows, model, scores) for model in models},
        "folds": logs,
    }


def compare(metrics, option, reference):
    l = option[-1]
    s = metrics["levels"][l]
    parent, candidate = (s["test"][n] for n in (reference, "candidate"))
    episodes = s["episodes"]["models"]
    interval = s.get("family_intervals", s["differences"])[reference]["tss"]
    if option in {"conditional_m", "inside_m"}:
        a, b = (metrics["errors"][k]["m_within_c"] for k in (reference, "candidate"))
        objective = b["fp"] < a["fp"] and b["tp"] >= a["tp"]
    elif l == "m":
        a, b = (s["recent"][k] for k in (reference, "candidate"))
        objective = b["fp"] < a["fp"] and b["tp"] >= a["tp"]
    else:
        a, b = (s["quiet"][k] for k in (reference, "candidate"))
        objective = b["fn"] < a["fn"] and b["fp"] <= a["fp"]
    return {
        "目标切片改善": objective,
        "无事件误报率不超过 10%": candidate["pofd"] <= 0.1,
        "首发及提前 12h 命中不减": all(
            episodes["candidate"][k] >= episodes[reference][k]
            for k in ("hits", "hits_12h")
        ),
        "准确率不降": candidate["accuracy"] >= parent["accuracy"],
        "概率误差不增": candidate["brier"] <= parent["brier"],
        "TSS 不降且配对下界不低于 −0.01": candidate["tss"] >= parent["tss"]
        and bool(interval and interval[0] >= -0.01),
    }


def decision(metrics, option):
    checks = {ref: compare(metrics, option, ref) for ref in ("parent", "pooled")}
    return {
        "retain_for_research": all(all(group.values()) for group in checks.values()),
        "checks": checks,
    }


def failure_evidence(rows, report, option):
    level = option[-1]
    group = report["levels"][level]
    scored = [r for r in rows if r["split"] == "test" and r[f"y_{level}"] != ""]
    subset = flare_sensitivity.target_rows(scored, option)
    available = [r for r in subset if r["signal"] != ""]
    models = list(group["test"])
    scores = {
        m: {"threshold_metrics": {"threshold": group["operating_points"][m]}}
        for m in models
    }
    slice_scores = summarize(available, scores, level, models)
    whole = summarize(subset, scores, level, models)
    paired = {}
    for ref in models:
        if ref == "candidate":
            continue
        changes = {
            "changed_alerts_when_observed": sum(
                r[f"candidate_alarm_{level}"] != r[f"{ref}_alarm_{level}"]
                for r in available
            ),
            "changed_probabilities_when_observed": sum(
                r[f"candidate_{level}"] != r[f"{ref}_{level}"] for r in available
            ),
        }
        for label, direction in (("new", 1), ("removed", -1)):
            switches = [
                r
                for r in subset
                if r[f"candidate_alarm_{level}"] - r[f"{ref}_alarm_{level}"]
                == direction
            ]
            hits = sum(int(r[f"y_{level}"]) for r in switches)
            changes[label] = {"hits": hits, "false": len(switches) - hits}
        left, right = (slice_scores[m]["auc"] for m in (ref, "candidate"))
        changes["auc_delta_when_observed"] = (
            right - left if None not in (left, right) else None
        )
        changes["brier_delta"] = (
            group["test"]["candidate"]["brier"] - group["test"][ref]["brier"]
        )
        paired[ref] = changes
    return {
        "target_n": len(subset),
        "signal_available": len(available),
        "observed_positives": slice_scores["candidate"]["positive"],
        "missing_signal_fallbacks": len(subset) - len(available),
        "target_scores": whole,
        "target_with_signal": slice_scores,
        "changes_vs": paired,
        "development_pofd": group["threshold"]["candidate"]["pofd"],
        "evaluation_pofd": group["test"]["candidate"]["pofd"],
        "years": {
            year: {
                "n": s["candidate"]["n"],
                "parent_pofd": s["parent"]["pofd"],
                "candidate_pofd": s["candidate"]["pofd"],
            }
            for year, s in group["years"].items()
        },
    }


def run(parent, study, plan=None, output=None, *, preflight=False):
    start = time.time_ns()
    manifest = {
        p.relative_to(study).as_posix(): check.sha(p)
        for p in (study / "receipt.json", study / "predictions.csv")
    }
    code = {p: check.sha(Path(__file__).with_name(p)) for p in SCRIPTS}
    if plan and plan["code_sha256"] != code:
        raise ValueError("诊断后实验代码发生变化")
    model = plan.get("model", "linear") if plan else "linear"
    previous, rows, calendar = validated_rows(parent, study, plan)
    option = plan["option"] if plan else None
    if plan and (
        plan["parent_sha256"] != manifest["receipt.json"]
        or plan["baseline_sha256"] != previous["parent_sha256"]
    ):
        raise ValueError("诊断后父版本发生变化")
    support = None
    if model in ("dual", "tri"):
        if not plan.get("deep") or option != plan["target"]:
            raise ValueError("分状态模型仅用于已绑定目标的深度研究")
        support = flare_sensitivity.state_preflight(rows, calendar, plan)
    if preflight:
        return support
    report = evaluate(rows, previous, calendar, option, model)
    if (
        any(check.sha(study / k) != v for k, v in manifest.items())
        or check.sha(parent / "replay/receipt.json") != previous["parent_sha256"]
        or any(
            check.sha(parent / "inputs" / k) != v
            for k, v in previous["input_sha256"].items()
        )
        or any(check.sha(Path(__file__).with_name(p)) != v for p, v in code.items())
    ):
        raise ValueError("研究材料在计算过程中发生变化")
    report.update(
        {
            "status": "ok",
            "parent_sha256": manifest["receipt.json"],
            "inputs": manifest,
            "baseline_sha256": previous["parent_sha256"],
            "plan": plan,
            "scientific_acceptance": False,
            "boundaries_utc": previous["boundaries_utc"],
            "code_sha256": code,
            "policy": POLICY,
        }
    )
    if option:
        report["decision"] = decision(report, option)
        if support:
            report["preflight"] = support
        if plan.get("signal"):
            report["failure_evidence"] = failure_evidence(rows, report, option)
            if plan.get("deep"):
                report["sensitivity"] = flare_sensitivity.diagnose(
                    rows, calendar, plan, report["levels"][option[-1]]
                )
            report["worker"] = {
                "pid": os.getpid(),
                "start_ns": start,
                "finish_ns": time.time_ns(),
            }
    else:
        report["options"] = OPTIONS
    if output:
        output.mkdir()
        with (output / "predictions.csv").open("w", encoding="utf-8", newline="") as f:
            writer = csv.DictWriter(f, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)
        report["predictions_sha256"] = check.sha(output / "predictions.csv")
        (output / "diagnostics.json").write_text(
            json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2),
            encoding="utf-8",
        )
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("parent", type=Path)
    parser.add_argument("study", type=Path)
    parser.add_argument("--plan", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--preflight", action="store_true")
    args = parser.parse_args()
    plan = json.loads(args.plan.read_bytes()) if args.plan else None
    print(
        json.dumps(
            run(args.parent, args.study, plan, args.output, preflight=args.preflight),
            ensure_ascii=False,
            allow_nan=False,
        )
    )
