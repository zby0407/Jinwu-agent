"""Evidence-linked, append-only author responses. Never grant write tools on wake."""

from __future__ import annotations

import re

from .comparison import _safe, publish


def review_attachment(workspace, item, response=None):
    """Keep reviewer and author text literal, including any embedded markdown."""
    lines = [
        "# 独立复核附页" + (" · 作者回应" if response else ""),
        "",
        "独立上下文静态复核，未独立重训，未执行正式科学验收。意见与作者回应均需结合原件判断。",
        "",
        "回执 " + _safe(item["receipt_id"]),
        "",
    ]
    if item.get("report"):
        lines.append(
            "关联报告 "
            + _safe(item["report"]["path"])
            + " · "
            + item["report"]["sha256"]
        )
    else:
        lines.append("未绑定作者报告，复核范围仅限以下材料。")
    for f in item["manifest"]:
        sample = item.get("sampling", {}).get(f["path"])
        note = f" · 抽样 {sample['included']}/{sample['total']} 行" if sample else ""
        lines.append(f"- {_safe(f['path'])} · {f['sha256']}{note}")
    for title, value in [("复核意见", item["review"]), ("作者回应与更正", response)]:
        lines.extend(["", "## " + title, ""])
        lines.extend("    " + line for line in (value or "待回应").splitlines())
    if response:
        lines.extend(["", "上一版附页 " + _safe(item["attachments"][0]["path"])])
    data = ("\n".join(lines) + "\n").encode()
    from .comparison import digest

    return publish(workspace, "review-" + digest(data)[:20] + ".md", data)


def delivery_check(items, goal, message=""):
    """Separate technical failures from negative results and evidential limits."""
    issues = []
    if any(i["status"] in {"pending", "running"} for i in items):
        return {"status": "waiting", "issues": ["仍有作业在等待，保留任务并汇报进度。"]}
    if any(
        i["status"]
        in {"failed", "unreviewed", "timeout", "outdated", "cancelled", "interrupted"}
        for i in items
    ):
        issues.append(
            "有失败、过期或未完成的证据，请说明影响和后续处理。技术失败取得同口径有效复验后用 jw_research_revalidate 关联，保留原失败。"
        )
    reviews = [i for i in items if i["status"] == "review_returned"]
    if re.search(
        r"科学验收(?:未通过|失败|不通过|已通过|通过了)|通过了?科学验收", message
    ):
        issues.append(
            "此处未执行正式科学验收，不能根据静态复核或 false 宣称验收通过或失败。"
        )
    comparisons = [i["comparison"] for i in items if i.get("comparison")]
    empirical = any(i["kind"] in {"experiment", "command"} for i in items) or any(
        i.get("report") for i in reviews
    )
    paired_goal = bool(
        re.search(
            r"比较|提升|增益|对照|收益|改进|退化|有害|变差|变好|优于|对比|compar|improv|baseline|versus",
            goal,
            re.I,
        )
    )
    if empirical and paired_goal and not comparisons:
        issues.append(
            "缺标准对照报告，请用 jw_experiment_compare 归档真实基线、候选和退化案例。"
        )
    if empirical and not comparisons and not reviews:
        issues.append("尚无可核对的实验报告或复核回执，请在授权内归档并提交原件复核。")
    if comparisons:
        if any(c["paired_n"] is None for c in comparisons):
            issues.append("仅有汇总统计，无法核对逐样本退化。")
        if not reviews:
            issues.append("尚无独立意见，请在授权允许时提交独立复核。")
        elif not all(
            any(
                {a["sha256"] for a in c["artifacts"][2:4]}
                <= {m["sha256"] for m in review["manifest"]}
                for review in reviews
            )
            for c in comparisons
        ):
            issues.append("复核未覆盖同一对基线和候选原件，请标明复核范围。")
    if reviews and not any(i.get("report") for i in reviews) and not comparisons:
        issues.append("未绑定交付报告，复核仅覆盖提交的材料。")
    return dict(
        status="limited" if issues else "checked",
        issues=issues,
        acceptance_status="not_evaluated",
    )
