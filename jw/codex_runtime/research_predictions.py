"""Append-only scoring of published binary probability forecasts."""

from __future__ import annotations

import json
import time
from statistics import fmean

from pydantic import BaseModel, ConfigDict, Field, StrictBool

from .comparison import digest, parts, read, _unique
from .research_checks import instant


class Forecast(BaseModel):
    model_config = ConfigDict(
        extra="forbid", str_strip_whitespace=True, allow_inf_nan=False
    )
    issue_id: str = Field(min_length=1, max_length=150)
    series: str = Field(
        min_length=1,
        max_length=150,
        description="同一目标、区域、预报时长、模型和评价协议",
    )
    issued: str
    start: str
    end: str
    probability: float = Field(ge=0, le=1)
    threshold: float = Field(0.5, ge=0, le=1)
    observations: str = Field(description="授权的 work/ 下 JSON 真值文件")
    calibration_limit: float = Field(0.2, ge=0, le=1)
    min_count: int = Field(10, ge=2, le=100000)


class Observation(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    issue_id: str
    source: str = Field(min_length=1, max_length=500)
    observed_at: str
    start: str
    end: str
    complete: StrictBool
    outcome: StrictBool | None
    revision: int = Field(ge=1, strict=True)


def issue(root, workspace, scope, origin, forecast: Forecast, *, adapter=None):
    from .research_history import register

    t, start, end = map(instant, (forecast.issued, forecast.start, forecast.end))
    if (
        not t <= start < end
        or t > time.time()
        or parts(forecast.observations)[0] != "work"
        or not forecast.observations.endswith(".json")
    ):
        raise ValueError("请检查签发时刻、预测窗口和观测路径")
    spec = forecast.model_dump()
    if adapter:
        spec["adapter"] = adapter
    name = forecast.series + " · " + forecast.issue_id
    current = dict(
        name=name,
        status="awaiting_truth",
        forecast=spec,
        frames=[dict(time=t, phase="issued", probability=forecast.probability)],
    )
    return register(
        root,
        workspace,
        scope,
        "forecast",
        forecast.issue_id,
        spec,
        current,
        start + 43200 if adapter == "goes" else end,
    )


def verify_forecast(workspace, spec, old, now, root, key):
    start, end = map(instant, (spec["start"], spec["end"]))
    if now < end:
        if spec.get("adapter") == "goes":
            from jw.flare_forecast.observations import coverage

            coverage(root, key, spec, now)
        return old
    frames = old.get("frames", [])[:1] or [
        dict(
            time=instant(spec["issued"]),
            phase="issued",
            probability=spec["probability"],
        )
    ]
    item = dict(
        name=old["name"],
        forecast=spec,
        frames=frames + [dict(time=end, phase="awaiting_truth")],
    )
    try:
        raw = read(workspace, spec["observations"])
        obs = Observation.model_validate(json.loads(raw, object_pairs_hook=_unique))
    except FileNotFoundError:
        if spec.get("adapter") == "goes":
            from jw.flare_forecast.observations import observe

            obs = observe(spec, now, root, key)
            if obs is None:
                if old.get("status") == "verified":
                    return old
                return dict(
                    item,
                    status="missing",
                    reason="事件目录尚未覆盖完整窗口，等待补录。",
                )
            if old.get("revision"):
                if obs.outcome == old.get("truth") and obs.source == old.get("source"):
                    return old
                obs = obs.model_copy(update={"revision": old["revision"] + 1})
        elif old.get("status") == "verified":
            return old
        else:
            return dict(item, status="missing", reason="等待真值，缺测不计入分母。")
    ts = instant(obs.observed_at)
    if (
        obs.issue_id != spec["issue_id"]
        or (instant(obs.start), instant(obs.end)) != (start, end)
        or ts < end
        or ts > now
    ):
        raise ValueError("真值编号、窗口或实际可用时刻不符")
    ident = digest(obs.model_dump_json().encode())
    if old.get("revision", 0) > obs.revision or (
        old.get("revision") == obs.revision and old.get("observation_sha256") != ident
    ):
        raise ValueError("观测订正须增加版本号")
    item.update(revision=obs.revision, observation_sha256=ident, source=obs.source)
    if not obs.complete or obs.outcome is None:
        return dict(item, status="missing", reason="观测不全，等待补录。")
    p = spec["probability"]
    alarm = p >= spec["threshold"]
    item["frames"].append(
        dict(time=ts, phase="verified", outcome=obs.outcome, delay_seconds=ts - end)
    )
    return dict(
        item,
        status="verified",
        truth=obs.outcome,
        alarm=alarm,
        brier=(p - int(obs.outcome)) ** 2,
        false_alarm=alarm and not obs.outcome,
        missed=not alarm and obs.outcome,
    )


def scores(db, row, spec, item):
    if item.get("status") != "verified":
        return item
    rows = db.execute(
        """SELECT current FROM research_index WHERE kind='forecast' AND workspace=?
        AND thread=? AND key<>? AND json_extract(spec,'$.series')=?
        AND json_extract(current,'$.status')='verified'""",
        (row["workspace"], row["thread"], row["key"], spec["series"]),
    )
    samples = [json.loads(r[0]) for r in rows] + [item]
    samples.sort(
        key=lambda x: (instant(x["forecast"]["issued"]), x["forecast"]["issue_id"])
    )
    n = len(samples)
    gap = fmean(s["forecast"]["probability"] - int(s["truth"]) for s in samples)
    half = n // 2
    drift = (
        fmean(s["brier"] for s in samples[-half:])
        - fmean(s["brier"] for s in samples[:half])
        if half
        else None
    )
    alerts = []
    if n >= spec["min_count"]:
        if abs(gap) > spec["calibration_limit"]:
            alerts.append("平均概率与频率偏差超过阈值")
        if drift > spec["calibration_limit"]:
            alerts.append("近期 Brier 分数恶化")
    return dict(
        item,
        score=dict(
            n=n,
            missed=sum(s["missed"] for s in samples),
            false_alarms=sum(s["false_alarm"] for s in samples),
            brier=fmean(s["brier"] for s in samples),
            calibration_gap=gap,
            brier_change=drift,
        ),
        alerts=alerts,
    )
