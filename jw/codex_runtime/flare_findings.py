"""Present verified flare results separately from the agent's proposals."""


def swarm_payload(result):
    """Keep all three comparisons in the one-shot tool reply, not the draft prose."""
    branches = []
    locked = {}
    for source in result["branches"]:
        branch = {
            k: source[k]
            for k in (
                "target",
                "status",
                "error",
                "paper",
                "signal",
                "model",
                "slice_n",
                "scores",
                "decision",
                "tss_intervals",
                "lesson",
            )
            if k in source
        }
        if evidence := source.get("failure_evidence"):
            branch["failure_evidence"] = {
                "missing_signal_fallbacks": evidence["missing_signal_fallbacks"],
                "observed_auc_delta_vs": {
                    ref: change["auc_delta_when_observed"]
                    for ref, change in evidence["changes_vs"].items()
                },
            }
        if "scores" in source and "rank_diagnostic" in source.get("lesson", {}):
            before = source["scores"]["parent"]
            after = source["scores"]["candidate"]
            locked[source["target"]] = (
                f"误报窗 {before['fp']}→{after['fp']}，漏报窗 {before['fn']}→{after['fn']}，"
                f"POFD {before['pofd']:.3%}→{after['pofd']:.3%}，"
                f"首发 {before['first']}→{after['first']}，提前≥12h {before['early']}→{after['early']}，"
                f"目标窗误报 {before['slice_fp']}→{after['slice_fp']}、漏报 {before['slice_fn']}→{after['slice_fn']}"
            )
        branches.append(branch)
    interpretation = "scores 为开发期锁阈结果，fp/fn 按全期窗口计，slice 仅计目标窗口。first/early 为完整首发及提前至少 12h 命中。"
    if locked:
        interpretation = (
            "实际报警看 locked_parent_to_candidate 和 scores。rank_diagnostic 的 full、observed、clean、"
            "fixed_missing_candidate 均为用评估标签对齐误报上限的事后排序，不能报告为实际成绩。"
            "observed 限有效观测，clean 再排除峰后余辉，fixed_missing_candidate 缺测用 pooled 报警。"
            "cycles 的区间是锁阈 TSS 差。未测得改善不等于不存在前兆。"
        )
    header = {"locked_parent_to_candidate": locked} if locked else {}
    return {**header, "interpretation": interpretation, **result, "branches": branches}


def _number(value):
    return "未定义" if value is None else f"{value:.3f}"


def _interval(bounds):
    return f"[{bounds[0]:+.3f}, {bounds[1]:+.3f}]" if bounds else "样本不足"


def _first(episodes, model):
    hits = episodes["models"][model]
    n = episodes["fully_covered"]
    return f"{hits['hits']}/{n}（提前 ≥12h：{hits['hits_12h']}/{n}）"


def _diagnosis(report):
    e = report["errors"]["parent"]
    m = report["levels"]["m"]["test"]["parent"]
    within = e["m_within_c"]
    first = "，".join(
        f"{level.upper()}+ {_first(group['episodes'], 'parent')}"
        for level, group in report["levels"].items()
    )
    return {
        "summary": f"M+ 误报中 {e['m_false_c_only']}/{e['m_false']} 窗只有 C 级；C+ 漏报中 {e['c_misses_no_recent_c']}/{e['c_misses']} 窗此前 24h 无已知 C+。",
        "detail": f"仅 C 级窗共 {e['c_only_windows']} 个，M+ 误报率 {_number(within['pofd'])}。M+ 全窗 AUC {_number(m['auc'])}，实际 C+ 窗内 {_number(within['auc'])}。窗口重叠，不能据此认定同一事件被错分。父版首发（仅完整覆盖）：{first}。",
        "evidence": "errors.parent · levels.m.test.parent",
    }


def _study_card(report):
    plan = report["plan"]
    card = {
        "type": "research",
        "scope": "exploratory",
        "diagnosis": _diagnosis(report),
        "lineage": {
            "summary": f"冻结基线 {report['baseline_sha256'][:12]} → 研究版 {report['parent_sha256'][:12]}",
            "detail": "训练、校准、选阈、评估及结束边界："
            + " / ".join(report["boundaries_utc"])
            + "。已查看时段，仅作探索。",
            "evidence": "baseline_sha256 · parent_sha256 · boundaries_utc",
        },
    }
    if not plan:
        card["hypotheses"] = [
            {
                "summary": title,
                "status": "untested",
                "detail": report["options"][key],
                "evidence": f"options.{key}",
            }
            for key, title in (
                ("conditional_m", "能否更好地区分 C 级与 M+？"),
                ("recent_m", "近期较强活动是否使 M+ 概率偏高？"),
                ("recent_c", "近期平静时是否低估了 C+？"),
            )
        ]
        card["decision"] = {
            "summary": "本次仅诊断父版。只有当轮获授权，才能选择一项干预进行对照。",
            "detail": report["policy"],
            "evidence": "policy",
        }
        return card
    option = plan["option"]
    group = report["levels"][option[-1]]
    level = option[-1].upper() + "+"
    result = report["decision"]
    candidate = group["test"]["candidate"]
    checks = result["checks"]
    card["lineage"]["summary"] += f" → {option}"
    card["lineage"]["detail"] += (
        f" 诊断 {plan['diagnosis_sha256'][:12]}。AI 选择：{plan['options'][option]} 原始假设和取舍见回执 plan。"
    )
    card["lineage"]["evidence"] = "plan · folds · code_sha256"
    if option == "conditional_m":
        label = "实际 C+ 窗"
        target = {k: v["m_within_c"] for k, v in report["errors"].items()}
    elif option == "recent_m":
        label, target = "近期有 M+ 的窗口", group["recent"]
    else:
        label, target = "近期无 C+ 的窗口", group["quiet"]
    before, after = target["parent"], target["candidate"]
    card["diagnosis"] = {
        "summary": f"{label}（{before['n']} 窗）：误报 {before['fp']} → {after['fp']}，漏报 {before['fn']} → {after['fn']}。",
        "detail": f"实际阳性 {before['positive']} 窗，AUC {_number(before['auc'])} → {_number(after['auc'])}。基率不代表区分能力；一次校准试验不能判定物理机制。",
        "evidence": "errors.parent.m_within_c · errors.candidate.m_within_c"
        if option == "conditional_m"
        else f"levels.{option[-1]}.{'recent' if option == 'recent_m' else 'quiet'}",
    }
    notes = []
    for ref, name in (
        ("parent", "父版"),
        ("pooled", "同输入直接回归" if option == "conditional_m" else "统一校准"),
    ):
        control = group["test"][ref]
        interval = group["differences"][ref]["tss"]
        passed = checks[ref]["目标切片改善"]
        notes.append(
            {
                "summary": f"{level} 相比{name}，目标切片能否改善且总体技能不降？",
                "detail": f"目标切片{'达标' if passed else '未达标'}。全窗 TSS {_number(control['tss'])} → {_number(candidate['tss'])}，月配对差 95% 区间 {_interval(interval)}。误报 {control['fp']} → {candidate['fp']}，漏报 {control['fn']} → {candidate['fn']}。Brier {control['brier']:.4f} → {candidate['brier']:.4f}（越低越好）。",
                "status": "unsupported"
                if not passed or (interval and interval[1] < 0)
                else "supported"
                if interval and interval[0] > 0
                else "inconclusive",
                "evidence": f"levels.{option[-1]}.differences.{ref} · decision.checks.{ref}",
            }
        )
    card["hypotheses"] = notes
    episodes = group["episodes"]
    failed = [
        key for key in checks["parent"] if not all(c[key] for c in checks.values())
    ]
    card["decision"] = {
        "summary": (
            "仅保留为研究候选"
            if result["retain_for_research"]
            else "不保留候选，维持父版"
        )
        + f"。{level} 首发 {_first(episodes, 'parent')} → {_first(episodes, 'candidate')}。",
        "detail": f"候选 POFD {_number(candidate['pofd'])}，FAR {_number(candidate['far'])}，Brier {_number(candidate['brier'])}。"
        + ("未通过：" + "；".join(failed) if failed else report["policy"]),
        "evidence": f"levels.{option[-1]}.episodes · decision.checks",
    }
    return card


def study_payload(report, *, genui):
    plan = report["plan"]
    data = {
        key: report[key]
        for key in (
            "status",
            "parent_sha256",
            "baseline_sha256",
            "scientific_acceptance",
            "policy",
            "boundaries_utc",
            "errors",
        )
    }
    data["interpretation"] = "首发按资料完整的事件计数。误报和漏报按预测窗口计数。"
    if plan:
        data["plan"] = {
            k: plan[k]
            for k in (
                "option",
                "diagnosis_id",
                "diagnosis_sha256",
                "hypothesis",
                "rationale",
            )
        }
        data["decision"] = report["decision"]
    else:
        data["options"] = report["options"]
    data["levels"] = {}
    for level, group in report["levels"].items():
        models = (
            list(group["test"]) if plan and plan["option"][-1] == level else ["parent"]
        )
        episodes = group["episodes"]
        entry = data["levels"][level] = {
            "test": {k: group["test"][k] for k in models},
            "first_warnings": {k: _first(episodes, k) for k in models},
            "episodes": {
                "fully_covered": episodes["fully_covered"],
                "excluded_incomplete": episodes["total"] - episodes["fully_covered"],
                "models": {k: episodes["models"][k] for k in models},
            },
            "operating_points": group["operating_points"],
            "development_pofd": {k: group["threshold"][k]["pofd"] for k in models},
            "year_pofd": {
                year: {k: stats[k]["pofd"] for k in models}
                for year, stats in group["years"].items()
            },
        }
        for state in ("quiet", "recent"):
            entry[state] = {
                key: {
                    k: group[state][key][k]
                    for k in (
                        "n",
                        "positive",
                        "tp",
                        "fp",
                        "fn",
                        "pofd",
                        "mean_p",
                        "rate",
                        "auc",
                    )
                }
                for key in models
            }
        if "differences" in group:
            entry["differences"] = group["differences"]
    if genui:
        data["research_genui"] = _study_card(report)
    return data
