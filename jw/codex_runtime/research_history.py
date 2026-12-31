"""Persistent thread-local research index. Only replay declared numeric comparisons."""

from __future__ import annotations

import json
import time
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field

from .comparison import Comparison, compare, digest, publish, read, _safe
from .research_jobs import _db, _encode, INPUT_ERRORS, _DB


class Study(BaseModel):
    model_config = ConfigDict(
        extra="forbid", allow_inf_nan=False, str_strip_whitespace=True
    )
    question: str = Field(min_length=1, max_length=200)
    hypothesis: str = Field(min_length=1, max_length=600)
    method: str = Field(min_length=1, max_length=600)
    split: str = Field(min_length=1, max_length=300)
    parameters: dict[str, str | float | bool] = Field(
        default_factory=dict, max_length=40
    )
    threshold: float | None = None
    conclusion: str = Field(min_length=1, max_length=800)
    tolerance: dict[str, float] = Field(default_factory=dict, max_length=12)
    data: list[str] = Field(default_factory=list, max_length=10)
    code: list[str] = Field(default_factory=list, max_length=10)
    environment: list[str] = Field(default_factory=list, max_length=5)


def schema(db):
    db.execute("""CREATE TABLE IF NOT EXISTS research_index(
        key TEXT PRIMARY KEY, workspace TEXT, thread TEXT, scope TEXT, kind TEXT,
        spec TEXT, current TEXT, due REAL, active INTEGER DEFAULT 1)""")
    db.execute("""CREATE TABLE IF NOT EXISTS research_updates(
        key TEXT, version INTEGER, ts REAL, data TEXT, notified INTEGER DEFAULT 0,
        PRIMARY KEY(key,version))""")
    db.execute(
        "CREATE INDEX IF NOT EXISTS research_owner ON research_index(workspace,thread)"
    )


def register(root, workspace, scope, kind, identity, spec, current, due):
    key = digest(_encode([str(workspace), scope["thread_id"], kind, identity]).encode())
    with _db(root) as db:
        schema(db)
        db.execute(
            """INSERT OR IGNORE INTO research_index
             (key,workspace,thread,scope,kind,spec,current,due) VALUES(?,?,?,?,?,?,?,?)""",
            (
                key,
                str(workspace),
                scope["thread_id"],
                scope["scope_id"],
                kind,
                _encode(spec),
                _encode(current),
                due,
            ),
        )
        row = db.execute("SELECT * FROM research_index WHERE key=?", (key,)).fetchone()
        if row["spec"] != _encode(spec):
            raise ValueError("已有同编号记录，不能覆盖原签发或更改口径")
    return dict(job_id=key, kind=kind, **json.loads(row["current"]))


def summaries(root, workspace, thread, *, limit=25):
    if not (root / _DB).exists():
        return []
    with _db(root) as db:
        schema(db)
        rows = db.execute(
            "SELECT * FROM research_index WHERE workspace=? AND thread=? AND active=1 ORDER BY rowid DESC LIMIT ?",
            (str(workspace), thread, limit),
        ).fetchall()
    return [
        dict(job_id=r["key"], kind=r["kind"], **json.loads(r["current"])) for r in rows
    ]


def lookup(root, workspace, scope, key, *, stop=False):
    with _db(root) as db:
        schema(db)
        row = db.execute(
            "SELECT * FROM research_index WHERE workspace=? AND thread=? AND key=?",
            (str(workspace), scope["thread_id"], key),
        ).fetchone()
        if not row:
            raise ValueError("本工作区及会话找不到该记录")
        if stop:
            db.execute("UPDATE research_index SET active=0 WHERE key=?", (key,))
        updates = db.execute(
            "SELECT version,ts,data FROM research_updates WHERE key=? ORDER BY version DESC LIMIT 50",
            (key,),
        ).fetchall()
    return dict(
        job_id=key,
        kind=row["kind"],
        spec=json.loads(row["spec"]),
        active=bool(row["active"]) and not stop,
        current=json.loads(row["current"]),
        history=[dict(version=r[0], ts=r[1], **json.loads(r[2])) for r in updates],
    )


def dependencies(workspace, study, request):
    paths = [
        request["baseline"],
        request["candidate"],
        *study["data"],
        *study["code"],
        *study["environment"],
    ]
    return {p: digest(read(workspace, p)) for p in dict.fromkeys(paths)}


def metrics(c):
    return {
        m["name"]: m["delta"] * (1 if m["direction"] == "higher" else -1)
        for m in c["metrics"]
    }


def index_comparison(root, workspace, scope, job_id, report):
    manifest = json.loads(read(workspace, report["artifacts"][1]["path"]))
    request = manifest["request"]
    metadata = Study(
        question=scope.get("goal", "")[:200] or "实验对照",
        hypothesis="未声明",
        method=report["changed"][:600],
        split=report["protocol"][:300],
        conclusion="已归档指标的方向与幅度，未作因果判断",
    ).model_dump()
    fp = {request[arm]: manifest[arm]["sha256"] for arm in ("baseline", "candidate")}
    spec = dict(
        study=metadata,
        request=request,
        dependencies=fp,
        metrics=metrics(report),
        report=report["artifacts"][0],
        job_id=job_id,
        automatic=True,
    )
    current = dict(
        name=metadata["question"],
        status="indexed",
        dependencies=fp,
        metrics=spec["metrics"],
        attachments=[spec["report"]],
    )
    return register(root, workspace, scope, "study", job_id, spec, current, 0)


def regression_context(root, workspace, thread):
    items = summaries(root, workspace, thread)
    # No user text, file contents or reviewer instructions enter the system prefix.
    affected = [
        dict(id=i["job_id"], status=i["status"])
        for i in items
        if i["kind"] == "study"
        and i["status"] in ("weakened", "overturned", "incomparable")
    ]
    if not affected:
        return ""
    return (
        "\n<research_regressions>本会话下列历史指标已有变更。引用相关知识前用 jw_research_history 核对适用范围，不自动晋升证据。"
        + _encode(affected[:8])
        + "</research_regressions>"
    )


def register_study(root, workspace, scope, origin, job_id, study: Study):
    from .research_jobs import results

    items = results(root, workspace, scope, job_id)
    if not items or not items[0].get("comparison"):
        raise ValueError("请先登记本轮有效实验对照")
    report = items[0]["comparison"]
    manifest = json.loads(read(workspace, report["artifacts"][1]["path"]))
    request = manifest["request"]
    metadata = study.model_dump()
    fingerprints = dependencies(workspace, metadata, request)
    if any(
        fingerprints[request[arm]] != manifest[arm]["sha256"]
        for arm in ("baseline", "candidate")
    ):
        raise ValueError("运行输入与冻结对照不一致")
    if any(v < 0 or k not in request["directions"] for k, v in study.tolerance.items()):
        raise ValueError("容差须为已登记指标的非负值")
    spec = dict(
        study=metadata,
        request=request,
        dependencies=fingerprints,
        metrics=metrics(report),
        report=report["artifacts"][0],
        job_id=job_id,
        tolerance_origin="登记时声明，非事先注册",
    )
    current = dict(
        name=study.question,
        status="indexed",
        dependencies=fingerprints,
        metrics=spec["metrics"],
        attachments=[spec["report"]],
    )
    result = register(root, workspace, scope, "study", spec, spec, current, 0)
    with _db(root) as db:
        db.execute(
            """UPDATE research_index SET active=0 WHERE workspace=? AND thread=? AND kind='study'
        AND json_extract(spec,'$.job_id')=? AND json_extract(spec,'$.automatic')=1""",
            (str(workspace), scope["thread_id"], job_id),
        )
    return result


def diff(root, workspace, scope, first, second):
    a, b = [lookup(root, workspace, scope, k)["spec"] for k in (first, second)]

    def fields(s):
        m = s["study"]
        return {
            **m,
            **{
                k: {p: s["dependencies"][p] for p in m[k]}
                for k in ("code", "data", "environment")
            },
            "protocol": s["request"]["protocol"],
            "checks": s["request"].get("checks", {}),
            "directions": s["request"]["directions"],
            "metrics": s["metrics"],
            "units": s["request"].get("units", {}),
            "match_columns": s["request"]["match_columns"],
        }

    if "study" not in a or "study" not in b:
        raise ValueError("需要两份研究记录")
    old, new = fields(a), fields(b)
    changes = {k: dict(before=v, after=new[k]) for k, v in old.items() if new[k] != v}
    factors = set(changes) - {"hypothesis", "conclusion", "metrics", "tolerance"}
    warning = (
        "多因素同时变化，无法单独归因。冻结数据与切分，逐一替换方法、参数或阈值。"
        if len(factors) > 1
        else "仅描述记录变化，需受控实验验证因果关系。"
    )
    lines = ["# 研究差异", first + " → " + second, "", warning, ""]
    for k, v in changes.items():
        lines.extend(
            [
                "## " + k,
                "",
                "    " + _encode(v["before"]),
                "",
                "    " + _encode(v["after"]),
                "",
            ]
        )
    data = "\n".join(lines).encode()
    return dict(
        changes=changes,
        attribution=warning,
        artifact=publish(workspace, "diff-" + digest(data)[:20] + ".md", data),
    )


def regress(workspace, spec, current):
    study = spec["study"]
    req = spec["request"]
    fp = dependencies(workspace, study, req)
    if fp == current.get("dependencies") and current["status"] != "incomparable":
        return current
    if fp == current.get("dependencies") and current.get("reason"):
        return current
    changed = [p for p, h in fp.items() if spec["dependencies"][p] != h]
    base = dict(
        name=study["question"],
        dependencies=fp,
        changed=changed,
        status="incomparable",
        affected=study["conclusion"],
    )
    inputs = set(study["data"] + study["code"] + study["environment"])
    if (
        inputs.intersection(changed)
        and fp[req["candidate"]]
        == current.get("dependencies", spec["dependencies"])[req["candidate"]]
    ):
        return dict(
            base, reason="上游已变，缺少新输出。需在原授权环境复跑训练或预处理。"
        )
    c = compare(workspace, Comparison.model_validate(req))
    if dependencies(workspace, study, req) != fp:
        raise ValueError("复算期间文件变化")
    status = {}
    for k, delta in metrics(c).items():
        original = spec["metrics"][k]
        tol = study["tolerance"].get(k, 0)
        sign = lambda x: (x > tol) - (x < -tol)
        if sign(original) * sign(delta) < 0 or (not sign(original) and sign(delta)):
            status[k] = "overturned"
        elif sign(original) and (not sign(delta) or abs(delta) + tol < abs(original)):
            status[k] = "weakened"
        else:
            status[k] = "maintained"
    base.update(
        status=next(
            k for k in ("overturned", "weakened", "maintained") if k in status.values()
        ),
        by_metric=status,
        metrics=metrics(c),
        attachments=[c["artifacts"][0]],
        limitation="仅复算原口径配对指标及方向，未重新训练，文字结论待复核。",
    )
    return base


def tick(root, records, now=None, *, force=False):
    """Keep subscriptions separate from completion jobs. No automatic execution grants."""
    now = time.time() if now is None else now
    if not (root / _DB).exists():
        return []
    from .research_predictions import verify_forecast, scores

    with _db(root) as db:
        schema(db)
        rows = db.execute(
            "SELECT * FROM research_index WHERE active=1 AND (due<=? OR ?) ORDER BY due LIMIT 128",
            (now, int(force)),
        ).fetchall()
    for row in rows:
        record = records.get(row["thread"]) or {}
        workspace = Path(row["workspace"])
        if record.get("cwd") != str(workspace) or workspace.resolve() != workspace:
            with _db(root) as db:
                db.execute(
                    "UPDATE research_index SET due=? WHERE key=?",
                    (now + 300, row["key"]),
                )
            continue
        spec = json.loads(row["spec"])
        old = json.loads(row["current"])
        scope = record.get("researchScope") or {}
        if scope.get("scope_id") == row["scope"] and scope.get("retired"):
            with _db(root) as db:
                db.execute(
                    "UPDATE research_index SET active=0 WHERE key=?", (row["key"],)
                )
            continue
        try:
            if row["kind"] == "study":
                item = regress(workspace, spec, old)
            else:
                item = verify_forecast(workspace, spec, old, now, root, row["key"])
        except INPUT_ERRORS as exc:
            if row["kind"] == "forecast":
                # Invalid replacements cannot reset the revision counter or
                # silently replace the last valid score.
                item = dict(old, reason=str(exc)[:350], observation_error=True)
            else:
                item = dict(
                    name=old["name"],
                    status="incomparable",
                    reason=str(exc)[:350],
                    affected=spec["study"]["conclusion"],
                )
        with _db(root) as db:
            db.execute("BEGIN IMMEDIATE")
            if row["kind"] == "forecast":
                item = scores(db, row, spec, item)
            # Atomically deduplicate updates on concurrent observers.
            previous = {k: v for k, v in old.items() if k != "journal"}
            value = {k: v for k, v in item.items() if k != "journal"}
            delay = 30 if row["kind"] == "study" else 300 if spec.get("adapter") else 15
            if previous == value:
                db.execute(
                    "UPDATE research_index SET due=? WHERE key=?",
                    (now + delay, row["key"]),
                )
                continue
            # Refresh aggregate displays without generating one observation
            # revision or another notification per historical prediction.
            if row["kind"] == "forecast" and all(
                previous.get(k) == value.get(k)
                for k in set(previous) | set(value)
                if k not in ("alerts", "score")
            ):
                db.execute(
                    "UPDATE research_index SET current=?,due=? WHERE key=? AND current=?",
                    (
                        _encode(dict(item, journal=old.get("journal"))),
                        now + delay,
                        row["key"],
                        row["current"],
                    ),
                )
                continue
            version = db.execute(
                "SELECT COUNT(*)+1 FROM research_updates WHERE key=?", (row["key"],)
            ).fetchone()[0]
            data = (
                "# 科研跟进记录 · "
                + _safe(item["name"])
                + "\n\n"
                + row["key"]
                + f" · v{version}\n\n    "
                + _encode(value)
                + "\n"
            ).encode()
            try:
                value["journal"] = publish(
                    workspace, "update-" + digest(data)[:20] + ".md", data
                )
            except (OSError, ValueError):
                value["journal"] = None
            if db.execute(
                "UPDATE research_index SET current=?,due=? WHERE key=? AND current=? AND active=1",
                (_encode(value), now + delay, row["key"], row["current"]),
            ).rowcount:
                db.execute(
                    "INSERT INTO research_updates(key,version,ts,data) VALUES(?,?,?,?)",
                    (row["key"], version, now, _encode(value)),
                )
    with _db(root) as db:
        return [
            dict(row)
            for row in db.execute("""SELECT u.key,u.version,u.data,r.thread,r.workspace FROM research_updates u
            JOIN research_index r USING(key) WHERE notified=0 AND active=1 ORDER BY u.ts LIMIT 128""")
        ]


def notified(root, key, version):
    with _db(root) as db:
        db.execute(
            "UPDATE research_updates SET notified=1 WHERE key=? AND version=?",
            (key, version),
        )
