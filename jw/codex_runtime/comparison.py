"""Paired, descriptive research comparisons. No domain model or code execution."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import math
import os
import stat
from pathlib import Path
from statistics import fmean
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from jw.tasks.service import create_run_file, open_beneath
from .research_checks import Checks, check_row, event_diff, chart


class Comparison(BaseModel):
    model_config = ConfigDict(extra="forbid")

    baseline: str
    candidate: str
    protocol: str = Field(
        min_length=1, max_length=800, description="共同数据版本、划分、单位、评估方法"
    )
    directions: dict[str, Literal["higher", "lower"]] = Field(
        min_length=1, max_length=12
    )
    id_column: str = "id"
    units: dict[str, str] = Field(default_factory=dict, max_length=12)
    checks: Checks = Field(default_factory=Checks)
    match_columns: list[str] = Field(
        default_factory=list,
        max_length=10,
        description="原表需逐项一致的字段，例如数据划分、单位或版本",
    )
    changed: str = Field(min_length=1, max_length=400, description="本次改变的因素")


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def parts(name: str) -> list[str]:
    pieces = name.split("/")
    if (
        len(pieces) < 2
        or pieces[0] not in {"work", "deliverables"}
        or len(name) > 500
        or any(c in name for c in ("\\", ":", "\0", "\n", "\r"))
        or any(p in ("", ".", "..") for p in pieces)
    ):
        raise ValueError("使用 work/ 或 deliverables/ 下的相对文件路径")
    return pieces


class LinkCountError(ValueError):
    """A file was unlinked during atomic replacement, or has multiple names."""


def read(workspace: Path, name: str, limit=8_000_000) -> bytes:
    with os.fdopen(open_beneath(workspace, parts(name)), "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise ValueError("只接受无链接的普通文件")
        if info.st_nlink != 1:
            raise LinkCountError("只接受无链接的普通文件")
        data = stream.read(limit + 1)
        if not data or len(data) > limit:
            raise ValueError(f"{name} 为空或超过 {limit} 字节")
        return data


def publish(workspace: Path, name: str, data: bytes) -> dict:
    path = "deliverables/" + name
    try:
        with create_run_file(workspace, "deliverables", name) as stream:
            stream.write(data)
    except FileExistsError:
        if read(workspace, path, len(data)) != data:
            raise ValueError(f"{path} 已存在且内容不同，拒绝覆盖") from None
    return {"path": path, "sha256": digest(data)}


def _unique(pairs):
    if len(dict(pairs)) != len(pairs):
        raise ValueError("JSON 中存在重复字段")
    return dict(pairs)


def _table(data: bytes, name: str, spec: Comparison):
    text = data.decode("utf-8-sig")
    if name.endswith(".json"):
        raw = json.loads(text, object_pairs_hook=_unique)
        if not isinstance(raw, dict):
            raise ValueError("汇总指标须为 JSON 对象")
        rows = [raw]
        columns = list(raw)
        aggregate = True
    elif name.endswith((".csv", ".tsv")):
        reader = csv.DictReader(
            io.StringIO(text, newline=""),
            delimiter="\t" if name.endswith(".tsv") else ",",
            strict=True,
        )
        columns = reader.fieldnames or []
        if spec.id_column not in columns or len(columns) != len(set(columns)):
            raise ValueError("样本表缺少 ID 列或有重复列名")
        rows = reader
        aggregate = False
    else:
        raise ValueError("支持逐样本 CSV / TSV 或汇总指标 JSON")
    if any(key not in columns for key in [*spec.directions, *spec.match_columns]):
        raise ValueError(f"{name} 缺少指定指标或匹配列")
    result = {}
    context = {}
    audit = {"uncertain": [], "windows": {}, "excluded": [], "positions": {}}
    for line, row in enumerate(rows, 1):
        ident = "aggregate" if aggregate else (row[spec.id_column] or "").strip()
        if not ident or len(ident) > 240 or ident in audit["positions"] or None in row:
            raise ValueError(f"{name} 样本 ID 为空、重复、过长或行宽异常")
        audit["positions"][ident] = line
        if ident in spec.checks.excluded:
            if aggregate or not spec.checks.excluded[ident].strip():
                raise ValueError("仅逐样本表可声明剔除且必须注明原因")
            audit["excluded"].append(ident)
            continue
        check_row(row, spec.checks, audit, ident, name)
        if spec.match_columns:
            fields = tuple(row[k] for k in spec.match_columns)
            if any(
                type(v) not in (int, str, float)
                or not str(v).strip()
                or (isinstance(v, float) and not math.isfinite(v))
                for v in fields
            ):
                raise ValueError(f"{name} 匹配字段为空或无效")
            context[ident] = fields
        values = {}
        for key in spec.directions:
            v = row[key]
            if (
                v is None
                or isinstance(v, bool)
                or not isinstance(v, (str, int, float))
                or not math.isfinite(float(v))
            ):
                raise ValueError(f"{name} 的 {ident} · {key} 包含缺失或非有限数值")
            values[key] = float(v)
        result[ident] = values
        if len(result) > 50000:
            raise ValueError("样本超过 50,000 行，请按研究方案分层或提供汇总指标")
    if not result:
        raise ValueError(f"{name} 无可比较数据")
    return result, context, audit


def freeze(workspace: Path, spec: Comparison) -> dict:
    parts(spec.candidate)
    if (
        spec.baseline == spec.candidate
        or not spec.protocol.strip()
        or not spec.changed.strip()
        or not spec.id_column.strip()
        or spec.id_column in spec.directions
        or set(spec.match_columns).intersection(spec.directions)
        or len(set(spec.match_columns)) != len(spec.match_columns)
        or any(not k.strip() or len(k) > 100 for k in spec.match_columns)
        or any(not k.strip() or len(k) > 100 for k in spec.directions)
        or not spec.candidate.endswith((".json", ".csv", ".tsv"))
        or spec.candidate.endswith(".json") != spec.baseline.endswith(".json")
    ):
        raise ValueError("请提供不同路径、同类型结果、评估口径、改动因素与有效数值列")
    data = read(workspace, spec.baseline)
    _table(data, spec.baseline, spec)
    artifact = publish(
        workspace, "baseline-" + digest(data)[:20] + Path(spec.baseline).suffix, data
    )
    return artifact


def _safe(value):
    # Render untrusted identifiers as literal markdown table cells.
    import html

    return "".join(
        "&#%d;" % ord(ch) if ch in "|[]*_!~`\\" else html.escape(ch)
        for ch in " ".join(str(value).split())
    )


def compare(workspace: Path, spec: Comparison, frozen: dict | None = None) -> dict:
    before_start = frozen is not None
    frozen = frozen or freeze(workspace, spec)
    raw = read(workspace, frozen["path"])
    if digest(raw) != frozen["sha256"]:
        raise ValueError("冻结基线已被更改")
    candidate = read(workspace, spec.candidate)
    before, before_context, left = _table(raw, spec.baseline, spec)
    after, after_context, right = _table(candidate, spec.candidate, spec)
    if before.keys() != after.keys():
        raise ValueError(
            f"样本不一致，候选缺少 {len(before.keys() - after.keys())} 项、多出 {len(after.keys() - before.keys())} 项。请核对划分，不自动取交集。"
        )
    if before_context != after_context:
        raise ValueError("匹配字段不一致，请核对 " + "、".join(spec.match_columns))
    if set(left["excluded"] + right["excluded"]) != set(spec.checks.excluded):
        raise ValueError("剔除声明中有不存在的样本")
    aggregate = spec.baseline.endswith(".json")
    events = event_diff(left["windows"], right["windows"])
    order = (
        sorted(before, key=lambda i: left["windows"][i][0]) if events else list(before)
    )
    # Bound the preview while preserving the first and last sample.
    indices = sorted({j * (len(order) - 1) // 239 for j in range(240)})
    frames = [
        dict(
            id=i,
            baseline=before[i],
            candidate=after[i],
            baseline_row=left["positions"][i],
            candidate_row=right["positions"][i],
            **({"time": left["windows"][i][0]} if events else {}),
        )
        for i in (order[n] for n in indices)
    ]
    metrics = []
    for name, direction in spec.directions.items():
        sign = 1 if direction == "higher" else -1
        base = fmean(row[name] for row in before.values())
        value = fmean(after[i][name] for i in before)
        delta = value - base
        changes = [((after[i][name] - r[name]) * sign, i) for i, r in before.items()]
        if not math.isfinite(delta) or not all(math.isfinite(c[0]) for c in changes):
            raise ValueError("数值溢出，请检查单位")
        metric = dict(
            name=name,
            direction=direction,
            unit=spec.units.get(name, ""),
            baseline=base,
            candidate=value,
            delta=delta,
            outcome="improved"
            if delta * sign > 0
            else "regressed"
            if delta * sign < 0
            else "unchanged",
        )
        if not aggregate:
            for label, polarity in (("improved", 1), ("regressed", -1)):
                subset = sorted(
                    (change * polarity, i)
                    for change, i in changes
                    if change * polarity > 0
                )
                metric[label] = len(subset)
                metric[label + "_cases"] = [
                    dict(id=i, baseline=before[i][name], candidate=after[i][name])
                    for _, i in reversed(subset[-3:])
                ]
            metric["unchanged"] = len(before) - metric["improved"] - metric["regressed"]
        metrics.append(metric)
    summary = dict(
        protocol=spec.protocol,
        changed=spec.changed,
        paired_n=None if aggregate else len(before),
        matched_columns=spec.match_columns,
        metrics=metrics,
        limitation="仅汇总值，无法核对逐样本差异。"
        if aggregate
        else "按 ID 配对，展示各列等权均值及变化最大的样本。",
        scientific_acceptance=False,
        acceptance_status="not_evaluated",
        checks=dict(
            applied=sorted(spec.checks.model_dump(exclude_defaults=True)),
            unchecked=sorted(
                set(Checks.model_fields)
                - set(spec.checks.model_dump(exclude_defaults=True))
                - {"excluded"}
            ),
            excluded=spec.checks.excluded,
            uncertain_baseline=len(left["uncertain"]),
            uncertain_candidate=len(right["uncertain"]),
        ),
        events=events,
        frames=frames,
    )
    record = dict(
        schema="jw.comparison.v1",
        **summary,
        request=spec.model_dump(),
        uncertainty_ids={
            "baseline": left["uncertain"],
            "candidate": right["uncertain"],
        },
        baseline=frozen,
        frozen_before_run=before_start,
        candidate={"path": spec.candidate, "sha256": digest(candidate)},
    )
    body = json.dumps(
        record, ensure_ascii=False, sort_keys=True, indent=2, allow_nan=False
    ).encode()
    stem = "comparison-" + digest(body)[:20]
    names = {"improved": "改善", "regressed": "退化", "unchanged": "持平"}
    md = [
        "# 实验对照",
        "",
        f"改动因素　{_safe(spec.changed)}",
        "",
        f"共同评估口径（由实验方声明）　{_safe(spec.protocol)}",
        "",
        ("汇总对照" if aggregate else f"配对样本 {len(before)} 个")
        + "。"
        + summary["limitation"],
        *(
            ["已核对一致的字段　" + _safe("、".join(spec.match_columns))]
            if spec.match_columns
            else []
        ),
        "本次为描述性对照，未检验统计显著性，也未独立确认数据划分。",
        "",
        "| 指标 | 方向 | 基线 | 候选 | 差值 | 变化 |",
        "|---|---|---:|---:|---:|---|",
    ]
    for m in metrics:
        md.append(
            f"| {_safe(m['name'])} | {'越高越好' if m['direction'] == 'higher' else '越低越好'} | {m['baseline']:.7g} | {m['candidate']:.7g} | {m['delta']:+.7g} | {names[m['outcome']]} |"
        )
    if not aggregate:
        for m in metrics:
            md.extend(
                [
                    "",
                    f"## {_safe(m['name'])}",
                    "",
                    f"改善 {m['improved']} · 退化 {m['regressed']} · 持平 {m['unchanged']}",
                    "",
                ]
            )
            for k in ("regressed", "improved"):
                for c in m[k + "_cases"]:
                    md.append(
                        f"- {names[k]}样本 {_safe(c['id'])}　{c['baseline']:.7g} → {c['candidate']:.7g}"
                    )
    figure = publish(
        workspace,
        stem + ".svg",
        chart(metrics, frames, len(before), spec.checks.excluded),
    )
    md.extend(
        [
            "",
            "## 同尺度对照和差值",
            "",
            f"![样本对照]({stem}.svg)",
            "",
            f"图中显示 {len(frames)} 项。完整样本见原表，图中序号与两侧原表记录号见 JSON。",
            "未检查的规则　" + _safe("、".join(summary["checks"]["unchecked"]) or "无"),
        ]
    )
    if spec.checks.interval:
        md.append(
            f"效应区间跨零，证据不确定。基线 {len(left['uncertain'])} 项，候选 {len(right['uncertain'])} 项。"
        )
    for ident, reason in spec.checks.excluded.items():
        md.append(f"- 单列剔除 {_safe(ident)} · {_safe(reason)}")
    if events:
        md.extend(
            [
                "",
                "## 独立事件",
                f"新增报警窗 {events['extra_windows']}，新增覆盖事件 {len(events['new'])}，提前 {len(events['earlier_hours'])}，丢失 {len(events['lost'])}，延后 {len(events['later_hours'])}。",
            ]
        )
    md.extend(
        [
            "",
            "## 原始依据",
            "",
            "基线在登记时冻结。" if before_start else "事后比较，基线在比较时归档。",
            "",
        ]
    )
    for title, item in (("基线", frozen), ("候选", record["candidate"])):
        md.append(f"- {title} {_safe(item['path'])} · SHA-256 `{item['sha256']}`")
    report = publish(workspace, stem + ".md", ("\n".join(md) + "\n").encode())
    manifest = publish(workspace, stem + ".json", body)
    return dict(
        **summary, artifacts=[report, manifest, frozen, record["candidate"], figure]
    )
