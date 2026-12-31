"""Durable job receipts shared by the MCP bridge, task store and HTTP host.

The host observes files. It never runs a command supplied in a workspace.
"""

from __future__ import annotations

import asyncio
import csv
import json
import logging
import os
import sqlite3
import time
from contextlib import closing, contextmanager
from functools import lru_cache
from pathlib import Path

from .comparison import Comparison, compare, digest, freeze, parts, read, LinkCountError

_DB = "research-jobs.sqlite3"


def runtime_root():
    from .process import default_runtime_state_dir

    return Path(
        os.environ.get("JW_CODEX_RUNTIME_STATE_DIR") or default_runtime_state_dir()
    )


@contextmanager
def _db(root):
    root.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(root / _DB, timeout=4)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("""CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY, thread TEXT, scope TEXT, dispatch TEXT,
            workspace TEXT, origin TEXT, kind TEXT, spec TEXT, phase TEXT,
            result TEXT, deadline REAL, attempts INTEGER DEFAULT 0, retry REAL DEFAULT 0)""")
        db.execute("CREATE INDEX IF NOT EXISTS job_phase ON jobs(phase)")
        db.execute("CREATE INDEX IF NOT EXISTS job_scope ON jobs(scope)")
        db.execute("CREATE INDEX IF NOT EXISTS job_dispatch ON jobs(dispatch)")
        db.execute("""CREATE UNIQUE INDEX IF NOT EXISTS experiment_status
            ON jobs(workspace,json_extract(spec,'$.status_file'))
            WHERE kind='experiment' AND phase!='obsolete'""")
        yield db


def _encode(obj):
    return json.dumps(obj, sort_keys=True, ensure_ascii=False, allow_nan=False)


def job_key(workspace, scope, kind, spec):
    identity = [str(workspace), scope["thread_id"], scope["scope_id"], kind, spec]
    return digest(_encode(identity).encode())


def _register(root, workspace, scope, origin, kind, spec, deadline, result=None):
    key = job_key(workspace, scope, kind, spec)
    with _db(root) as db:
        db.execute(
            """INSERT OR IGNORE INTO jobs
            (id,thread,scope,dispatch,workspace,origin,kind,spec,phase,result,deadline)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (
                key,
                scope["thread_id"],
                scope["scope_id"],
                scope.get("dispatch_id"),
                str(workspace),
                origin,
                kind,
                _encode(spec),
                "seen" if result else "pending",
                _encode(result or {"status": "pending"}),
                deadline,
            ),
        )
        row = db.execute("SELECT * FROM jobs WHERE id=?", (key,)).fetchone()
    if row is None:
        raise ValueError("另一实验已登记同一状态路径，请换新路径")
    return _summary(row)


def register_review(root, workspace, scope, origin, receipt):
    return _register(
        root,
        workspace,
        scope,
        origin,
        "review",
        {"receipt_id": receipt["receipt_id"]},
        receipt["deadline"],
    )


def register_comparison(root, workspace, scope, origin, spec: Comparison):
    from .research_history import index_comparison

    report = compare(workspace, spec)
    item = _register(
        root,
        workspace,
        scope,
        origin,
        "comparison",
        {"report": report["artifacts"][0]["sha256"]},
        time.time(),
        dict(status="compared", comparison=report),
    )
    item["study_id"] = index_comparison(root, workspace, scope, item["job_id"], report)[
        "job_id"
    ]
    return item


def watch(
    root,
    workspace,
    scope,
    origin,
    name,
    status_file,
    outputs,
    timeout_seconds,
    comparison=None,
):
    if not name.strip() or len(name) > 120 or not 1 <= timeout_seconds <= 604800:
        raise ValueError("实验名限 1–120 字，等待时间限 1 秒至 7 天")
    if parts(status_file)[0] != "work" or not status_file.endswith(".json"):
        raise ValueError("请提供 work/ 下的新 JSON 状态文件")
    outputs = list(
        dict.fromkeys([*outputs, *([comparison.candidate] if comparison else [])])
    )
    if not 1 <= len(outputs) <= 10 or status_file in outputs:
        raise ValueError("登记 1–10 个独立于状态文件的结果文件")
    for path in outputs:
        parts(path)
    spec = dict(
        name=name, status_file=status_file, outputs=outputs, timeout=timeout_seconds
    )
    with _db(root) as db:
        row = db.execute(
            """SELECT * FROM jobs WHERE workspace=? AND kind='experiment'
            AND json_extract(spec,'$.status_file')=? AND phase!='obsolete'""",
            (str(workspace), status_file),
        ).fetchone()
    if row:
        prior = json.loads(row["spec"])
        if (
            row["scope"] == scope["scope_id"]
            and row["thread"] == scope["thread_id"]
            and all(prior[k] == v for k, v in spec.items())
            and prior.get("comparison")
            == (comparison.model_dump(mode="json") if comparison else None)
        ):
            return _summary(row)
        raise ValueError("状态路径已被使用，请换新路径")
    for path in [status_file, *outputs]:
        try:
            read(workspace, path, 1)
        except FileNotFoundError:
            continue
        except ValueError:
            pass
        raise ValueError(f"{path} 已存在，请使用本次运行的新路径")
    if comparison:
        spec.update(
            comparison=comparison.model_dump(mode="json"),
            frozen=None
            if comparison.baseline in outputs
            else freeze(workspace, comparison),
        )
    return _register(
        root,
        workspace,
        scope,
        origin,
        "experiment",
        spec,
        time.time() + timeout_seconds,
    )


def _summary(row):
    spec = json.loads(row["spec"])
    return {
        "job_id": row["id"],
        "kind": row["kind"],
        "name": spec.get("name")
        or ("独立复核" if row["kind"] == "review" else "实验对照"),
        **json.loads(row["result"]),
    }


def _poll(root, workspace, scope, row):
    spec = json.loads(row["spec"])
    if row["kind"] == "review":
        from .evidence import _read_receipt, _receipt_path

        receipt = _read_receipt(
            _receipt_path(root, spec["receipt_id"]), workspace, scope
        )
        item = {
            k: receipt[k]
            for k in (
                "status",
                "receipt_id",
                "manifest",
                "review",
                "scientific_acceptance",
                "acceptance_status",
                "review_type",
                "sampling",
                "report",
                "error",
            )
            if k in receipt
        }
        if item["status"] == "review_returned" and scope.get("mode") != "review":
            from .research_delivery import review_attachment

            item["attachments"] = [review_attachment(workspace, item)]
        if item["status"] == "review_returned":
            item["acceptance_status"] = "not_evaluated"
        return item
    if row["kind"] == "command" and time.time() < row["deadline"]:
        return json.loads(row["result"])
    if time.time() >= row["deadline"]:
        return {"status": "timeout", "error": "等待状态超时，未终止外部作业。"}
    try:
        try:
            raw = read(workspace, spec["status_file"], 16384)
        except LinkCountError:
            # Exclusive creation briefly has two names. Replacement can also
            # unlink an opened descriptor before fstat. Reopen once, fail closed.
            time.sleep(0.025)
            raw = read(workspace, spec["status_file"], 16384)
    except FileNotFoundError:
        return {"status": "pending"}
    state = json.loads(raw)
    if not isinstance(state, dict) or state.get("status") not in (
        "running",
        "failed",
        "completed",
        "cancelled",
    ):
        raise ValueError("无效的实验状态")
    attempts = state.get("attempts", [])
    if (
        not isinstance(attempts, list)
        or len(attempts) > 3
        or any(
            not isinstance(a, dict)
            or type(a.get("attempt")) is not int
            or type(a.get("exit_code")) is not int
            or a.get("diagnosis")
            not in (
                "network",
                "resource",
                "program",
                "success",
                "unknown",
                "data_conflict",
            )
            or a.get("repair") not in (None, "backoff", "limit_threads")
            or not isinstance(a.get("log", ""), str)
            for a in attempts
        )
    ):
        raise ValueError("尝试记录无效")
    if state["status"] == "cancelled":
        return dict(status="cancelled", attempts=attempts, error="执行方报告取消。")
    if state["status"] == "running":
        progress = state.get("progress")
        if progress is not None and (
            type(progress) not in (int, float) or not 0 <= progress <= 100
        ):
            raise ValueError("progress 须在 0–100 之间")
        result = {"status": "running", "progress": progress, "attempts": attempts}
        elapsed = state.get("elapsed_seconds")
        if type(elapsed) is int and 0 <= elapsed <= 604800:
            result["elapsed_seconds"] = elapsed
        return result
    code = state.get("exit_code")
    if state["status"] == "failed" or type(code) is not int or code != 0:
        return {
            "status": "failed",
            "attempts": attempts,
            "error": str(state.get("error") or f"缺少成功退出码，exit_code={code}")[
                :400
            ],
        }
    outputs = [dict(path=p, sha256=digest(read(workspace, p))) for p in spec["outputs"]]
    result = dict(status="completed", outputs=outputs, exit_code=0, attempts=attempts)
    if "comparison" in spec:
        result["comparison"] = compare(
            workspace, Comparison.model_validate(spec["comparison"]), spec["frozen"]
        )
        # Outputs can change between successful process exit and pairing.
        observed = {v["path"]: v["sha256"] for v in outputs}
        for index, arm in enumerate(("baseline", "candidate"), 2):
            path = spec["comparison"][arm]
            if (
                path in observed
                and result["comparison"]["artifacts"][index]["sha256"] != observed[path]
            ):
                raise ValueError("输出在配对期间变化，请复验")
        from .research_history import index_comparison

        result["study_id"] = index_comparison(
            root, workspace, scope, row["id"], result["comparison"]
        )["job_id"]
    return result


@lru_cache(maxsize=256)
def _display_digest(workspace, path, fingerprint):
    """Only the polling UI may cache digests. Delivery always rereads bytes."""
    return digest(read(workspace, path))


def _verify(workspace, result, *, preview=False, display=False):
    remaining = 3000
    visited = set()
    artifacts = result.get("comparison", {}).get("artifacts", [])
    linked = [result["report"]] if result.get("report") else []
    for item in [
        *result.get("outputs", []),
        *result.get("manifest", []),
        *artifacts,
        *linked,
        *result.get("attachments", []),
    ]:
        path = item["path"]
        if (path, item["sha256"]) in visited:
            continue
        visited.add((path, item["sha256"]))
        if display:
            from jw.tasks.service import open_beneath

            with os.fdopen(open_beneath(workspace, parts(path)), "rb") as stream:
                st = os.fstat(stream.fileno())
            actual = _display_digest(
                workspace,
                path,
                (
                    st.st_dev,
                    st.st_ino,
                    st.st_mtime_ns,
                    st.st_ctime_ns,
                    st.st_size,
                    st.st_nlink,
                ),
            )
        else:
            data = read(workspace, path)
            actual = digest(data)
        if actual != item["sha256"]:
            raise ValueError("原件已更改，请重新核对：" + path)
        if (
            preview
            and not display
            and remaining
            and item in result.get("outputs", [])
            and not artifacts
            and Path(path).suffix in {".txt", ".csv", ".tsv", ".json", ".md"}
        ):
            item["excerpt"] = data[:remaining].decode("utf-8", errors="replace")
            item["truncated"] = len(data) > remaining
            remaining = max(0, remaining - len(data))


INPUT_ERRORS = (
    ValueError,
    TypeError,
    OSError,
    KeyError,
    OverflowError,
    csv.Error,
    RecursionError,
)


def _valid_result(row, *, preview=False, display=False):
    try:
        summary = _summary(row)
        _verify(Path(row["workspace"]), summary, preview=preview, display=display)
        return summary
    except INPUT_ERRORS as exc:
        return {
            "job_id": row["id"],
            "kind": row["kind"],
            "name": _summary(row)["name"],
            "status": "outdated",
            "error": str(exc)[:400],
        }


def _review_page(db, item, page):
    # A long static review must be read in full before it can unblock delivery.
    text = item["review"]
    size = 1300
    pages = (len(text) + size - 1) // size
    if page < 1 or page > pages:
        raise ValueError(f"意见共 {pages} 页，页码从 1 开始")
    if pages <= 1:
        return True
    item["review"] = text[size * (page - 1) : size * page]
    item.pop("manifest", None)
    item.pop("sampling", None)
    db.execute("""CREATE TABLE IF NOT EXISTS review_pages(
            job TEXT, hash TEXT, page INTEGER, PRIMARY KEY(job,hash,page))""")
    identity = (item["job_id"], digest(text.encode()))
    db.execute("INSERT OR IGNORE INTO review_pages VALUES (?,?,?)", (*identity, page))
    seen = {
        r[0]
        for r in db.execute(
            "SELECT page FROM review_pages WHERE job=? AND hash=?", identity
        )
    }
    todo = next((n for n in range(1, pages + 1) if n not in seen), None)
    item.update(page=page, pages=pages, next_page=todo)
    if todo:
        item["continue_with"] = dict(job_id=item["job_id"], page=todo)
    return todo is None


def results(root, workspace, scope, job_id=None, *, ack=False, review_page=None):
    if not (root / _DB).exists():
        return []
    with _db(root) as db:
        rows = db.execute(
            """SELECT * FROM jobs WHERE thread=? AND workspace=? AND scope=?
            AND phase!='obsolete' AND (? IS NULL OR id=? OR json_extract(spec,'$.receipt_id')=?) ORDER BY rowid""",
            (
                scope["thread_id"],
                str(workspace),
                scope["scope_id"],
                job_id,
                job_id,
                job_id,
            ),
        ).fetchall()
        if job_id and not rows and len(job_id) == 32:
            # Legacy asynchronous receipts used a separate worker UUID.
            from .evidence import _receipt_path

            for r in db.execute(
                "SELECT * FROM jobs WHERE workspace=? AND thread=? AND scope=? AND kind='review' AND phase!='obsolete'",
                (str(workspace), scope["thread_id"], scope["scope_id"]),
            ):
                try:
                    path = _receipt_path(root, json.loads(r["spec"])["receipt_id"])
                    if json.loads(path.read_bytes()).get("job_id") == job_id:
                        rows = [r]
                        break
                except INPUT_ERRORS:
                    continue
        items = []
        for row in rows:
            item = _valid_result(row, preview=ack, display=not ack)
            complete = True
            if ack and review_page is not None and item.get("review"):
                complete = _review_page(db, item, review_page)
            if (
                ack
                and complete
                and row["phase"] in ("ready", "sent")
                and item["status"] != "outdated"
            ):
                db.execute(
                    "UPDATE jobs SET phase='seen' WHERE id=? AND phase IN ('ready','sent')",
                    (row["id"],),
                )
            items.append(item)
        return items


def record_response(root, workspace, scope, response):
    if (
        not isinstance(response, str)
        or not response.strip()
        or not (root / _DB).exists()
    ):
        return
    from .research_delivery import review_attachment

    with _db(root) as db:
        rows = db.execute(
            """SELECT * FROM jobs WHERE workspace=? AND scope=? AND thread=?
            AND phase='seen' AND kind='review'""",
            (str(workspace), scope["scope_id"], scope["thread_id"]),
        ).fetchall()
        for row in rows:
            item = json.loads(row["result"])
            if len(item.get("attachments", [])) != 1:
                continue
            _verify(workspace, item)
            item["attachments"].append(review_attachment(workspace, item, response))
            db.execute(
                "UPDATE jobs SET result=? WHERE id=? AND result=?",
                (_encode(item), row["id"], row["result"]),
            )


def outstanding(root, scope):
    if not scope.get("scope_id") or not (root / _DB).exists():
        return False
    with _db(root) as db:
        return (
            db.execute(
                "SELECT 1 FROM jobs WHERE scope=? AND phase IN ('pending','ready') LIMIT 1",
                (scope["scope_id"],),
            ).fetchone()
            is not None
        )


def completion_files(dispatch_id):
    """Called inside task completion for agents, never for a manual user override."""
    root = runtime_root()
    if not dispatch_id or not (root / _DB).exists():
        return {}
    with _db(root) as db:
        rows = db.execute(
            "SELECT * FROM jobs WHERE dispatch=? AND phase!='obsolete'", (dispatch_id,)
        ).fetchall()
    required = {}
    native = False
    confirmed = False
    for row in rows:
        item = _valid_result(row)
        if row["phase"] != "seen":
            raise ValueError(
                "实验或复核尚未结束或未读取，请等待跟进，用 jw_research_results 核对结果。"
            )
        if item["status"] not in (
            "completed",
            "compared",
            "review_returned",
            "superseded",
        ):
            raise ValueError(
                "结果未通过核对，请说明阻塞原因：" + item.get("error", item["status"])
            )
        native |= item["kind"] == "command"
        confirmed |= bool(
            item.get("comparison") or item.get("outputs") or item.get("manifest")
        )
        if (
            item.get("report")
            or item["kind"] == "package"
            or item["status"] == "superseded"
        ):
            for file in [
                *([item["report"]] if item.get("report") else []),
                *item.get("attachments", []),
            ]:
                required[file["path"]] = (file["sha256"], row["thread"])
        for file in item.get("comparison", {}).get("artifacts", []):
            required[file["path"]] = (file["sha256"], row["thread"])
    if native and not confirmed:
        raise ValueError("仅有终端退出码，缺可核对的产物。请提交实验对照或原件复核。")
    return required


def advance(root, records):
    """Run file IO on a worker thread, with no await or model calls under a DB lock."""
    if not (root / _DB).exists():
        return []
    from .research_control import stale

    with _db(root) as db:
        rows = db.execute(
            "SELECT * FROM jobs WHERE phase IN ('pending','ready') ORDER BY rowid"
        ).fetchall()
    due = {}
    for row in rows:
        thread = row["thread"]
        rec = records.get(thread) or {}
        scope = rec.get("researchScope") or {}
        workspace = Path(row["workspace"])
        origin = (rec.get("completedTurns") or {}).get(row["origin"])
        if (
            scope.get("scope_id") != row["scope"]
            or scope.get("thread_id") != thread
            or rec.get("cwd") != str(workspace)
            or not scope.get("research")
            or workspace.resolve() != workspace
            or scope.get("dispatch_id") != row["dispatch"]
            or scope.get("retired")
            or origin in {"interrupted", "failed", "cancelled", "canceled"}
            or stale(scope, workspace)
        ):
            with _db(root) as db:
                db.execute("UPDATE jobs SET phase='obsolete' WHERE id=?", (row["id"],))
            continue
        key = (thread, row["scope"])
        if row["phase"] == "pending":
            try:
                result = _poll(root, workspace, scope, row)
            except INPUT_ERRORS as exc:
                result = {"status": "failed", "error": str(exc)[:400]}
            pending = result["status"] in ("pending", "running")
            if _encode(result) != row["result"]:
                with _db(root) as db:
                    db.execute(
                        "UPDATE jobs SET result=?,phase=? WHERE id=? AND phase='pending'",
                        (_encode(result), "pending" if pending else "ready", row["id"]),
                    )
            if pending:
                due[key] = None
                continue
        if row["retry"] > time.time():
            due[key] = None
        elif due.setdefault(key, []) is not None:
            due[key].append(row["id"])
    return [(t, s, ids) for (t, s), ids in due.items() if ids]


def settle(root, ids, *, retry=False):
    with _db(root) as db:
        for key in ids:
            if retry:
                db.execute(
                    """UPDATE jobs SET attempts=attempts+1,retry=?,
                       phase=CASE WHEN attempts>=2 THEN 'sent' ELSE phase END
                       WHERE id=? AND phase='ready'""",
                    (time.time() + 30, key),
                )
            else:
                db.execute(
                    "UPDATE jobs SET phase='sent' WHERE id=? AND phase='ready'", (key,)
                )
        return (
            retry
            and db.execute(
                "SELECT 1 FROM jobs WHERE id=? AND phase='sent' AND attempts>=3",
                (ids[0],),
            ).fetchone()
            is not None
        )


async def reconcile(service):
    root = service.state_dir
    from .research_execution import observe

    for thread, turn in list(getattr(service, "_active_turns", {}).items()):
        for item in list(getattr(service, "_items", {}).get(thread, [])):
            if (
                item.get("observedScope")
                and item.get("turnId") == turn
                and item.get("status") in (None, "inProgress", "running")
                and item.get("completedAtMs") is None
            ):
                await asyncio.to_thread(
                    observe, root, service._threads.get(thread, {}), item
                )
    if not (root / _DB).exists():
        return
    records = {k: dict(v) for k, v in service._threads.items()}
    due = await asyncio.to_thread(advance, root, records)
    for thread, scope_id, ids in due:
        record = service._threads.get(thread) or {}
        scope = record.get("researchScope") or {}
        if (
            scope.get("scope_id") != scope_id
            or service._thread_status(thread) == "busy"
        ):
            continue
        batch = digest(_encode(sorted(ids)).encode())
        workspace = Path(record["cwd"])
        items = await asyncio.to_thread(results, root, workspace, scope)
        ready = [i for i in items if i["job_id"] in ids]
        if not ready or any(i["status"] in ("pending", "running") for i in items):
            continue
        failed = any(i["status"] not in ("completed", "review_returned") for i in ready)
        feedback = "；".join(
            i["name"]
            + " · "
            + (
                "复核意见已返回，待审阅"
                if i["status"] == "review_returned"
                else "实验已结束，待核对"
                if i["status"] == "completed"
                else i.get("error", "未完成")
            )
            for i in ready
        )
        if (
            record.get("researchScope") != scope
            or service._threads.get(thread) is not record
            or service._thread_status(thread) == "busy"
        ):
            continue
        if record.get("researchNotice") != batch:
            record["researchNotice"] = batch
            service._append_event(
                thread,
                dict(
                    type="research.settled",
                    batch=batch,
                    feedback=feedback[:500],
                    status="blocked" if failed else "completed",
                ),
            )
        if (
            record.get("researchWake") == batch
            or record.get("kind", "chat") != "chat"
            or scope.get("mode") not in {"execute", "followup"}
            or record.get("researchMode") == "rigorous"
            or service._thread_status(thread) != "idle"
            or thread.startswith("cronjob-")
        ):
            await asyncio.to_thread(settle, root, ids)
            continue
        try:
            # The prompt is constant. Untrusted file contents and reviewer text
            # only enter the model as tool data under a restricted, offline grant.
            await service.start_turn(
                thread,
                "[金乌科研跟进] 请读取本轮后台结果，核对原任务交付和证据限制。",
                str(workspace),
                record.get("model"),
                record.get("provider"),
                research_followup=(
                    scope_id,
                    batch,
                    not any(i["kind"] == "review" for i in items) and not failed,
                ),
            )
        except Exception:
            logging.getLogger(__name__).exception("Research follow-up could not start")
            exhausted = await asyncio.to_thread(settle, root, ids, retry=True)
            if exhausted:
                service._append_event(
                    thread,
                    dict(
                        type="research.settled",
                        batch=batch + "-blocked",
                        status="blocked",
                        feedback="后台结果已保存，自动跟进连续三次启动失败。可在原研究会话查看结果。",
                    ),
                )
        else:
            await asyncio.to_thread(settle, root, ids)


async def reconcile_history(service):
    from .research_history import tick, notified

    records = {k: dict(v) for k, v in service._threads.items()}
    for update in await asyncio.to_thread(tick, service.state_dir, records):
        thread = update["thread"]
        record = service._threads.get(thread)
        if not record or record.get("cwd") != update["workspace"]:
            continue
        item = json.loads(update["data"])
        label = {
            "verified": "已验真",
            "missing": "缺测",
            "maintained": "维持",
            "weakened": "减弱",
            "overturned": "推翻",
            "incomparable": "不可比",
        }.get(item["status"], item["status"])
        summary = item.get("score", {})
        if summary:
            label += f" · 累计 {summary['n']} 次，漏报 {summary['missed']}，误报 {summary['false_alarms']}，Brier {summary['brier']:.4g}"
        feedback = " · ".join(
            [
                item["name"],
                label,
                *item.get("alerts", []),
                *([item["reason"]] if item.get("reason") else []),
            ]
        )
        service._append_event(
            thread,
            dict(
                type="research.settled",
                batch=f"{update['key']}-{update['version']}",
                feedback=feedback[:500],
                status="blocked"
                if item.get("alerts")
                or item.get("observation_error")
                or item["status"] in ("missing", "incomparable")
                else "completed",
            ),
        )
        await asyncio.to_thread(
            notified, service.state_dir, update["key"], update["version"]
        )


async def run_monitor():
    from .service import codex_runtime_service

    async def subscriptions():
        while True:
            try:
                await reconcile_history(codex_runtime_service())
            except Exception:
                logging.getLogger(__name__).exception("Research history pass failed")
            await asyncio.sleep(10)

    async def jobs_loop():
        while True:
            try:
                await reconcile(codex_runtime_service())
            except Exception:
                logging.getLogger(__name__).exception(
                    "Research observation pass failed"
                )
            await asyncio.sleep(3)

    await asyncio.gather(jobs_loop(), subscriptions())


def revalidate(root, workspace, scope, origin, failed_id, replacement_id, reason):
    """Keep both attempts. A later valid matching comparator or rerun is mandatory."""
    from .comparison import publish, _safe

    if not 10 <= len(reason.strip()) <= 800:
        raise ValueError("请说明失败原因、实际修正和重验范围，10–800 字")
    with _db(root) as db:
        rows = db.execute(
            """SELECT rowid,* FROM jobs WHERE workspace=? AND thread=? AND scope=?
            AND phase='seen' AND id IN (?,?) ORDER BY rowid""",
            (
                str(workspace),
                scope["thread_id"],
                scope["scope_id"],
                failed_id,
                replacement_id,
            ),
        ).fetchall()
        if (
            len(rows) != 2
            or rows[0]["id"] != failed_id
            or any(r["dispatch"] != scope.get("dispatch_id") for r in rows)
        ):
            raise ValueError("必须先读取同一任务的原失败和后续有效重验")
        old, new = rows
        before, after = map(_valid_result, rows)
        if before["status"] == "superseded" and before["replacement"] == replacement_id:
            return before
        if (
            before["kind"] not in ("experiment", "command")
            or before["status"] != "failed"
            or after["status"] not in ("completed", "compared")
        ):
            raise ValueError("只允许用后续成功的运行或对照替代技术失败")
        if after["kind"] not in ("experiment", "comparison") or not (
            after.get("outputs") or after.get("comparison")
        ):
            raise ValueError("复验必须绑定真实文件")
        if before["kind"] == "experiment":
            request = json.loads(old["spec"])
            rerun = json.loads(new["spec"])
            if (
                after["kind"] != "experiment"
                or request["name"] != rerun["name"]
                or len(request["outputs"]) != len(rerun["outputs"])
            ):
                raise ValueError("原先登记的失败实验必须由同名同输出数量的新实验复跑")

            def protocol(spec):
                ignore = (
                    {"candidate"} if spec.get("frozen") else {"candidate", "baseline"}
                )
                return {
                    k: v
                    for k, v in spec.get("comparison", {}).items()
                    if k not in ignore
                }

            if protocol(request) != protocol(rerun) or request.get(
                "frozen"
            ) != rerun.get("frozen"):
                raise ValueError("复验不得更换原口径或冻结基线")
        data = (
            f"# 失败与复验记录\n\n原作业 {failed_id}\n\n原失败 "
            + _safe(before.get("error", ""))
            + f"\n\n替代证据 {replacement_id}\n\n作者声明的修正范围 "
            + _safe(reason)
            + "\n\n原失败仍保留。仅核对替代证据的完整性，未对原运行追认成功。\n"
        ).encode()
        attachment = publish(
            workspace, "revalidation-" + digest(data)[:20] + ".md", data
        )
        updated = dict(
            json.loads(old["result"]),
            status="superseded",
            original_status="failed",
            replacement=replacement_id,
            limitation=reason,
            attachments=[attachment],
            manifest=after.get("outputs", [])
            + after.get("comparison", {}).get("artifacts", []),
        )
        if not db.execute(
            "UPDATE jobs SET result=? WHERE id=? AND result=? AND phase='seen'",
            (_encode(updated), failed_id, old["result"]),
        ).rowcount:
            raise ValueError("作业状态已改变，请重新读取")
        return dict(before, **updated)
