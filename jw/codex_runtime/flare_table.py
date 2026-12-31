"""Deterministic audit of uploaded 6-hourly M+ forecast tables.

The alarm policy sees issue-time fields and matured negatives only. Scoring and
event joins happen after decisions. No training, network or baseline lookup.
"""

from __future__ import annotations

import csv
import io
import re
from bisect import bisect_left
from dataclasses import dataclass
from datetime import datetime, timedelta

MODES = ("rolling", "annual")
DAY = timedelta(days=1)
FLAGS = ("valid", "Mplus_24h", "repeat_Mplus_24h", "AR_24h_strong")
COLUMNS = {"issue_utc", "threshold", *FLAGS} | {
    mode + suffix
    for mode in MODES
    for suffix in ("_SHAP_alarm", "_SHAP_score", "_AR_adjusted_score")
}


@dataclass(frozen=True)
class Forecast:
    baseline: bool
    raw: float
    adjusted: float


@dataclass(frozen=True)
class Window:
    issue: datetime
    valid: bool
    positive: bool
    repeat: bool
    strong: bool
    threshold: float
    forecasts: dict[str, Forecast]


def _rows(data, required):
    reader = csv.DictReader(io.StringIO(data.decode("utf-8-sig")), strict=True)
    names = reader.fieldnames or []
    missing = required.difference(names)
    if missing or len(set(names)) != len(names):
        raise ValueError(f"CSV 列名重复或缺列 {sorted(missing)}")
    for row in reader:
        if None in row or None in row.values():
            raise ValueError(f"CSV 第 {reader.line_num} 行字段数不符")
        yield row


def _utc(text):
    value = datetime.fromisoformat(text.replace("Z", "+00:00"))
    if value.utcoffset() != timedelta(0):
        raise ValueError(f"需要明确 UTC 时区 {text[:40]}")
    return value


def _flag(row, name):
    if row[name] not in {"0", "1"}:
        raise ValueError(f"{name} 需要 0 或 1")
    return row[name] == "1"


def _score(row, name):
    value = float(row[name])
    if not 0 <= value <= 1:
        raise ValueError(f"{name} 必须是 0 到 1 之间的有限数")
    return value


def _windows(data):
    rows = []
    for row in _rows(data, COLUMNS):
        issue = _utc(row["issue_utc"])
        if rows and issue - rows[-1].issue != timedelta(hours=6):
            raise ValueError(f"{issue} 签发序列重复、乱序或缺少 6 小时窗口")
        forecasts = {
            mode: Forecast(
                _flag(row, mode + "_SHAP_alarm"),
                _score(row, mode + "_SHAP_score"),
                _score(row, mode + "_AR_adjusted_score"),
            )
            for mode in MODES
        }
        window = Window(
            issue, *(_flag(row, f) for f in FLAGS), _score(row, "threshold"), forecasts
        )
        if window.repeat and not window.positive:
            raise ValueError(f"{issue} 再发必须属于阳性窗")
        rows.append(window)
    if not rows or not any(r.valid for r in rows):
        raise ValueError("没有有效预报窗")
    return rows


def _event_windows(rows, data):
    starts = set()
    for event in _rows(data, {"start_utc", "GOES_class"}):
        level = event["GOES_class"].strip()
        if not re.fullmatch(r"[MX]\d+(?:\.\d+)?", level) or float(level[1:]) < 1:
            raise ValueError("事件表仅接受 M1.0 及以上起始记录")
        starts.add(_utc(event["start_utc"]))
    if not starts:
        raise ValueError("事件表为空，无法核对再发事件")
    starts = sorted(starts)
    repeat = {s for p, s in zip(starts, starts[1:]) if s - p <= 3 * DAY}
    windows = {}
    for i, r in enumerate(rows):
        events = starts[
            bisect_left(starts, r.issue) : bisect_left(starts, r.issue + DAY)
        ]
        repeats = [t for t in events if t in repeat]
        if r.valid:
            if bool(events) != r.positive or bool(repeats) != r.repeat:
                raise ValueError(
                    f"{r.issue} 事件表与标签不符，请检查时段、前序 72 小时与再发定义"
                )
            windows[i] = repeats
    return windows


def _rank(r, mode, arm):
    f = r.forecasts[mode]
    return (f.raw if arm == "raw" else f.adjusted) - r.threshold


def _eligible(r, mode):
    f = r.forecasts[mode]
    return not f.baseline and r.strong and f.raw < r.threshold


def _decide(rows, mode, arm):
    """One ledger per arm. Never reject a supplied alarm to manufacture compliance."""
    negative = mature = spent = extra = conflicts = candidates = 0
    first_conflict = peak = None
    peak_count = 0
    added = set()
    historical = []
    cutoffs = {}
    cutoff = None
    for i, r in enumerate(rows):
        while mature < i and rows[mature].issue + 2 * DAY <= r.issue:
            past = rows[mature]
            if past.valid and not past.positive:
                negative += 1
                if arm != "cross" and _eligible(past, mode):
                    historical.append(_rank(past, mode, arm))
            else:
                spent -= past.forecasts[mode].baseline or mature in added
                extra -= mature in added
            mature += 1
        year = str(r.issue.year)
        if arm != "cross" and year not in cutoffs:
            # Freeze a tail threshold each January. Reject ties at the
            # (k+1)th score so calibration admits at most k negatives.
            k = negative // 1000
            cutoff = (
                sorted(historical, reverse=True)[k] if 0 < k < len(historical) else None
            )
            cutoffs[year] = {
                "settled_negatives": negative,
                "k": k,
                "exclusive_cutoff": cutoff,
            }
        f = r.forecasts[mode]
        cap = negative // 10
        if f.baseline:
            spent += 1
        elif _eligible(r, mode):
            qualifies = (
                f.adjusted >= r.threshold
                if arm == "cross"
                else cutoff is not None and _rank(r, mode, arm) > cutoff
            )
            if qualifies:
                candidates += 1
                if cap - spent > 8 and extra < negative // 1000:
                    added.add(i)
                    spent += 1
                    extra += 1
        if spent > cap:
            conflicts += 1
            first_conflict = first_conflict or r.issue.isoformat()
        if negative and (peak is None or spent / negative > peak["ratio"]):
            peak_count = 1
            peak = dict(
                issue=r.issue.isoformat(),
                cost=spent,
                settled_negatives=negative,
                ratio=spent / negative,
                pending=sum(
                    rows[j].forecasts[mode].baseline or j in added
                    for j in range(mature, i + 1)
                ),
            )
        elif negative and spent / negative == peak["ratio"]:
            peak_count += 1
    return added, dict(
        peak=peak,
        peak_count=peak_count,
        over_limit_windows=conflicts,
        first_conflict=first_conflict,
        candidates=candidates,
        cutoffs=cutoffs,
    )


def _metrics(rows, alarms, ids):
    positives = {i for i in ids if rows[i].positive}
    negatives = ids - positives
    repeats = {i for i in ids if rows[i].repeat}
    tp, fp = len(positives & alarms), len(negatives & alarms)
    pofd = fp / len(negatives) if negatives else None
    return dict(
        n=len(ids),
        tp=tp,
        fp=fp,
        tn=len(negatives) - fp,
        fn=len(positives) - tp,
        repeat_n=len(repeats),
        repeat_miss=len(repeats - alarms),
        pofd=pofd,
        tss=tp / len(positives) - pofd if positives and negatives else None,
    )


def _events(rows, windows, base, added):
    if windows is None:
        return None

    def earliest(alarms):
        hits = {}
        for i in sorted(alarms):
            for event in windows.get(i, []):
                hits.setdefault(event, rows[i].issue)
        return hits

    original = earliest(base)
    details = []
    counts = dict(new=0, earlier=0, redundant=0)
    for event, first in earliest(added).items():
        old = original.get(event)
        outcome = "new" if old is None else "earlier" if first < old else "redundant"
        counts[outcome] += 1
        details.append(
            dict(
                start=event.isoformat(),
                first_extra=first.isoformat(),
                first_base=old.isoformat() if old else None,
                outcome=outcome,
                hours_gained=max(0, (old - first).total_seconds() / 3600)
                if old
                else None,
            )
        )
    return {**counts, "details": details}


def audit(forecasts: bytes, events: bytes | None = None, *, compare=False):
    rows = _windows(forecasts)
    valid = {i for i, r in enumerate(rows) if r.valid}
    years = {str(r.issue.year) for r in rows}
    by_year = {
        y: {i for i in valid if str(rows[i].issue.year) == y} for y in sorted(years)
    }
    result = dict(
        rows=len(rows),
        valid=len(valid),
        first=rows[0].issue.isoformat(),
        last=rows[-1].issue.isoformat(),
        modes={},
    )
    arms = ("cross", "raw", "adjusted") if compare else ("cross",)
    decisions = {(m, a): _decide(rows, m, a) for m in MODES for a in arms}
    windows = _event_windows(rows, events) if events is not None else None
    for mode in MODES:
        base = {i for i, r in enumerate(rows) if r.forecasts[mode].baseline}
        original = _metrics(rows, base, valid)
        variants = {}
        result["modes"][mode] = dict(
            baseline=original,
            variants=variants,
            score_alarm_disagreements=sum(
                (i in base) != (r.forecasts[mode].raw >= r.threshold)
                for i, r in enumerate(rows)
            ),
        )
        for arm in arms:
            added, budget = decisions[mode, arm]
            updated = _metrics(rows, base | added, valid)
            delta = (
                updated["tss"] - original["tss"]
                if original["tss"] is not None
                else None
            )
            yearly = {}
            for y, ids in by_year.items():
                new = _metrics(rows, base | added, ids)
                yearly[y] = dict(
                    negatives=new["tn"] + new["fp"],
                    fp=new["fp"],
                    pofd=new["pofd"],
                    added_fp=new["fp"] - _metrics(rows, base, ids)["fp"],
                )
            variants[arm] = dict(
                metrics=updated,
                delta_tss=delta,
                budget=budget,
                yearly=yearly,
                additions=[
                    dict(
                        issue=rows[i].issue.isoformat(),
                        valid=rows[i].valid,
                        positive=rows[i].positive,
                        repeat=rows[i].repeat,
                    )
                    for i in sorted(added)
                ],
                events=_events(rows, windows, base, added),
            )
    return result


def report(result):
    """Render the same counts the verifier produced. Undefined rates stay undefined."""

    def fmt(value, spec):
        return format(value, spec) if value is not None else "不可算"

    ref = result["modes"]["rolling"]["baseline"]
    lines = [
        "## 历史预报表复核",
        "",
        f"UTC {result['first']} 至 {result['last']}。共 {result['rows']} 窗，"
        f"有效 {ref['n']} 窗，其中阳性 {ref['tp'] + ref['fn']}、阴性 {ref['tn'] + ref['fp']}、再发 {ref['repeat_n']}。",
        "保留表中全部基线报警。按 48 小时结算，未结报警全额占用，累计上限为已结算有效阴性窗数整除 10。"
        "补报要求余量大于 8，补报占用低于已结算阴性窗数整除 1000。",
        "仅复算已有预报，不验证上游训练、观测到达时间或事件目录完整性。没有做统计显著性检验。",
    ]
    if result["modes"]["rolling"]["variants"]["cross"]["events"] is None:
        lines.append("缺少事件表，只能统计窗口，无法确定新覆盖或提前的独立事件数。")
    else:
        lines.append(
            "按 UTC 起始时刻去重。相邻 M1.0+ 间隔不超过 72 小时为再发。比较覆盖事件的所有有效 24 小时窗口中最早的报警。"
        )
    if "raw" in result["modes"]["rolling"]["variants"]:
        lines.append(
            "探索性对照只在强信号、基线未报且原分低于门槛的窗口中排序。每年首次签发按已结算阴性窗数整除 1000 得到 k，"
            "取历史候选阴性窗距门槛分差的第 k+1 高值为当年固定界线，严格超过才可补报。历史不足则不补。两组使用相同预算上限，实际用量可能不同。"
        )
    names = {"cross": "强信号修正过线", "raw": "原分排序", "adjusted": "修正分排序"}
    for mode, label in zip(MODES, ("滚动", "年初固定")):
        item = result["modes"][mode]
        old = item["baseline"]
        lines += [
            "",
            f"### {label}",
            "",
            f"基线漏报 {old['repeat_miss']} 个再发窗，误报 {old['fp']} 窗，TSS {fmt(old['tss'], '.6f')}。"
            f"仅按分数判定会误改基线报警 {item['score_alarm_disagreements']} 窗。",
        ]
        for arm, v in item["variants"].items():
            m, budget, events = v["metrics"], v["budget"], v["events"]
            peak = budget["peak"]
            lines += [
                "",
                f"**{names[arm]}** 再发漏报 {m['repeat_miss']} 窗（少漏 {old['repeat_miss'] - m['repeat_miss']}），"
                f"误报 {m['fp']} 窗（新增 {m['fp'] - old['fp']}），阴性窗误报率 {fmt(m['pofd'], '.4%')}，"
                f"TSS {fmt(m['tss'], '.6f')}（变化 {fmt(v['delta_tss'], '+.6f')}）。",
            ]
            if peak:
                lines.append(
                    f"- 累计占用峰值 {peak['cost']}/{peak['settled_negatives']}（{peak['ratio']:.4%}），最早在 {peak['issue']}，共 {budget['peak_count']} 个时刻达到峰值。首次达到时待结算 {peak['pending']} 窗。"
                )
            if budget["over_limit_windows"]:
                lines.append(
                    f"- **预算冲突** 共 {budget['over_limit_windows']} 窗，首次在 {budget['first_conflict']}。已保留基线，不可宣称达标。"
                )
            if events is not None:
                hours = [
                    fmt(e["hours_gained"], "g")
                    for e in events["details"]
                    if e["outcome"] == "earlier"
                ]
                lines.append(
                    f"- 独立再发事件新增覆盖 {events['new']} 次，提前 {events['earlier']} 次，重复覆盖 {events['redundant']} 次。"
                    + (f"分别提前 {'、'.join(hours)} 小时。" if hours else "")
                )
                for e in events["details"]:
                    if e["outcome"] != "redundant":
                        lines.append(
                            f"  - {e['start']} 的首次补报在 {e['first_extra']}，基线最早报警为 {e['first_base'] or '未覆盖'}。"
                        )
            lines.append(
                "- 各年阴性窗误报率 "
                + "，".join(
                    f"{y} 年 {a['fp']}/{a['negatives']}（{fmt(a['pofd'], '.2%')}）"
                    for y, a in v["yearly"].items()
                )
            )
            lines.append(
                "- 补报时刻 "
                + (
                    "，".join(
                        a["issue"]
                        + (
                            "（无效）"
                            if not a["valid"]
                            else "（误报）"
                            if not a["positive"]
                            else ""
                        )
                        for a in v["additions"]
                    )
                    or "无"
                )
            )
    return "\n".join(lines) + "\n"


def _save_report(workspace, text):
    """Create one content-addressed report without following or overwriting links."""
    import hashlib
    import os
    from jw.tasks.service import open_beneath

    data = text.encode()
    name = "flare-audit-" + hashlib.sha256(data).hexdigest()[:16] + ".md"
    folder = workspace / "deliverables"
    folder.mkdir(exist_ok=True)
    fd = os.open(folder, os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW)
    try:
        try:
            output = os.open(
                name, os.O_EXCL | os.O_WRONLY | os.O_CREAT, 0o644, dir_fd=fd
            )
        except FileExistsError:
            with os.fdopen(
                open_beneath(workspace, ("deliverables", name)), "rb"
            ) as existing:
                if existing.read(len(data) + 1) != data:
                    raise ValueError("同名复核报告已变更，保留原件")
        else:
            with os.fdopen(output, "wb") as f:
                f.write(data)
    finally:
        os.close(fd)
    return "deliverables/" + name


def audit_uploads(
    workspace, thread_id, session_id, forecasts, events, compare, save_report
):
    from jw.tasks.inputs import read_upload, upload_entries
    from .research_control import session_state, tool_denial

    def authorize():
        state = session_state(workspace, session_id)
        scope = state.get("scope") or {}
        if state.get("thread_id") != thread_id or scope.get("mode") not in {
            "review",
            "execute",
        }:
            raise ValueError("无法确认当前复核会话")
        reason = tool_denial(scope, workspace, "jw_flare_table_audit")
        if reason:
            raise ValueError(reason)
        if save_report and scope["mode"] != "execute":
            raise ValueError("只读复核不写报告，请设 save_report=false")
        return scope

    scope = authorize()
    paths = [p.lstrip("/") for p in ([forecasts, events] if events else [forecasts])]
    if not set(paths).issubset(scope.get("inputs", [])):
        raise ValueError("请使用本会话已附的 inputs/ 文件，缺表时说明缺口")
    entries = upload_entries(workspace, paths)
    result = audit(*(read_upload(workspace, item) for item in entries), compare=compare)
    text = report(result)
    sources = "\n".join(
        f"- `{item['path']}` SHA-256 `{item['sha256']}`" for item in entries
    )
    if authorize()["scope_id"] != scope["scope_id"]:
        raise ValueError("复核期间请求已经变化，本次结果失效")
    response = dict(status="ok", report=text, sources=entries)
    if save_report:
        response["artifact"] = _save_report(
            workspace, text + "\n### 输入\n\n" + sources + "\n"
        )
    return response
