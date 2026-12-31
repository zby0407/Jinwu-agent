"""Small declarative checks. Units, time and denominators are never inferred."""

from __future__ import annotations

from datetime import datetime
from html import escape
import math
from pydantic import BaseModel, ConfigDict, Field


class Checks(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    units: dict[str, str] = Field(
        default_factory=dict, description="列名到期望单位文本"
    )
    bounds: dict[str, tuple[float, float]] = Field(default_factory=dict)
    available_before: tuple[str, str] | None = Field(
        None, description="特征可用时间列、签发时间列，均须带时区"
    )
    ratio: tuple[str, str, str] | None = Field(
        None, description="比率、分子、分母列名，检查原始比值"
    )
    interval: tuple[str, str] | None = Field(None, description="效应置信区间的上下界列")
    events: tuple[str, str, str] | None = Field(
        None,
        description="独立事件 ID 列、签发时间列、0/1 报警列，多个事件用 | 分隔，确认无事件用 -",
    )
    group: tuple[str, list[str]] | None = Field(
        None, description="列名和允许的研究组，阻止混入对照"
    )
    excluded: dict[str, str] = Field(
        default_factory=dict,
        max_length=500,
        description="需单列的样本 ID 及剔除原因，禁止无理由丢行",
    )


def instant(value):
    t = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    if t.tzinfo is None:
        raise ValueError("时间须包含时区")
    return t.timestamp()


def check_row(row, rules, audit, ident, name):
    def number(key):
        v = float(row[key])
        if not math.isfinite(v) or isinstance(row[key], bool):
            raise ValueError("非有限或非法数值 " + key)
        return v

    try:
        for key, unit in rules.units.items():
            if not unit or row[key] != unit:
                raise ValueError(f"{key} 单位应为 {unit}")
        for key, (lo, hi) in rules.bounds.items():
            if not lo <= number(key) <= hi:
                raise ValueError(f"{key} 超出范围 [{lo}, {hi}]")
        if rules.available_before:
            a, b = rules.available_before
            if instant(row[a]) > instant(row[b]):
                raise ValueError(f"{a} 晚于 {b}，未来信息泄漏")
        if rules.group and row[rules.group[0]] not in rules.group[1]:
            raise ValueError("研究组不在允许范围 " + rules.group[0])
        if rules.ratio:
            v, n, d = rules.ratio
            if number(d) <= 0 or not math.isclose(
                number(v), number(n) / number(d), abs_tol=1e-8
            ):
                raise ValueError(f"{v} 与 {n}/{d} 不符或分母无效")
        if rules.interval:
            lo, hi = map(number, rules.interval)
            if lo > hi:
                raise ValueError("区间上下界颠倒")
            if lo <= 0 <= hi:
                audit["uncertain"].append(ident)
        if rules.events:
            e, t, a = rules.events
            at = instant(row[t])
            flag = number(a)
            ids = tuple(sorted(x.strip() for x in row[e].split("|")))
            if (
                flag not in (0, 1)
                or not all(ids)
                or (len(ids) > 1 and "-" in ids)
                or len(ids) != len(set(ids))
            ):
                raise ValueError("无效的事件 ID 或报警标志")
            audit["windows"][ident] = (at, ids, bool(flag))
    except (KeyError, ValueError, TypeError, AttributeError) as exc:
        raise ValueError(f"{name} · {ident} · {exc}") from exc


def event_diff(left, right):
    if not left:
        return None
    if {i: r[:2] for i, r in left.items()} != {i: r[:2] for i, r in right.items()}:
        raise ValueError("两版事件或签发时刻不一致")

    def hits(windows):
        times = {}
        for t, events, alarm in windows.values():
            if alarm:
                for event in events:
                    if event != "-":
                        times[event] = min(t, times.get(event, t))
        return times

    old, new = hits(left), hits(right)
    gained = {
        i: (old[i] - new[i]) / 3600 for i in old.keys() & new.keys() if old[i] > new[i]
    }
    return dict(
        new=sorted(new.keys() - old.keys()),
        lost=sorted(old.keys() - new.keys()),
        earlier_hours=gained,
        later_hours={
            i: (new[i] - old[i]) / 3600
            for i in old.keys() & new.keys()
            if old[i] < new[i]
        },
        extra_windows=sum(not v[2] and right[i][2] for i, v in left.items()),
    )


def chart(metrics, frames, count, excluded):
    """Draw independent series on a shared y domain, and signed differences about zero."""
    w = 980
    svg = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{len(metrics) * 205 + 54}" viewBox="0 0 {w} {len(metrics) * 205 + 54}">',
        '<rect width="100%" height="100%" fill="#fff"/>',
        '<g font-family="sans-serif" font-size="13" fill="#17344b">',
        f'<text x="24" y="26">配对 {count} · 显示 {len(frames)} · 剔除 {len(excluded)}　相同样本顺序　蓝色基线 / 青色候选　差值按改善或退化着色</text>',
    ]
    for index, m in enumerate(metrics):
        name = m["name"]
        top = 55 + 205 * index
        lo = min(v[arm][name] for v in frames for arm in ("baseline", "candidate"))
        hi = max(v[arm][name] for v in frames for arm in ("baseline", "candidate"))
        span = max(abs(v["candidate"][name] - v["baseline"][name]) for v in frames)
        if not math.isfinite(hi - lo):
            raise ValueError("图形量程溢出")
        svg.append(
            f'<text x="24" y="{top}" font-weight="bold">{escape(name)}　{escape(m.get("unit", ""))}</text>'
        )
        for col, label in enumerate(["原始 / 基线", "处理后 / 候选", "差值"]):
            x = 24 + col * 318
            svg.extend(
                [
                    f'<rect x="{x}" y="{top + 28}" width="294" height="128" rx="6" fill="#edf3f7"/>',
                    f'<text x="{x}" y="{top + 20}">{label}　{f"±{span:.5g}" if col == 2 else f"{lo:.5g} 至 {hi:.5g}"}</text>',
                ]
            )
            if col == 2:
                svg.append(f'<path d="M{x} {top + 92}h294" stroke="#aac0ce"/>')
            for j, v in enumerate(frames):
                a, b = v["baseline"][name], v["candidate"][name]
                delta = b - a
                cx = x + 6 + (282 * j / (len(frames) - 1) if len(frames) > 1 else 141)
                y = (
                    top
                    + 92
                    - (
                        delta / (span or 1) * 58
                        if col == 2
                        else (((a, b)[col] - lo) / (hi - lo or 1) - 0.5) * 116
                        if hi > lo
                        else 0
                    )
                )
                color = [
                    "#265ea0",
                    "#067c76",
                    "#9f3148"
                    if delta * (1 if m["direction"] == "higher" else -1) < 0
                    else "#248161"
                    if delta
                    else "#64748b",
                ][col]
                svg.append(
                    f'<circle cx="{cx:.2f}" cy="{y:.2f}" r="2.5" fill="{color}"><title>{escape(v["id"])} · {a:.6g} → {b:.6g} ({delta:+.6g})</title></circle>'
                )
    return ("".join(svg) + "</g></svg>").encode()
