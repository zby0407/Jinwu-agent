"""Daily publication, independent of the literature subscription and agent cron."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from filelock import FileLock, Timeout

from jw.daily_paper_brief import brief_state, generate_brief
from jw.daily_paper_sources import collect_papers, paper_keys

BEIJING = timezone(timedelta(hours=8))
DEFAULTS = {
    "topics": [
        "solar cycle",
        "solar flare forecasting",
        "F10.7",
        "sunspot",
        "solar magnetic field",
    ],
    "query": "",
    "limit": 10,
    "journals": [],
    "exclude": [],
    "days": 0,
    "deduplicate": True,
    "enabled": True,
    "time": "09:00",
}


class InvalidPreferences(ValueError):
    pass


def now() -> datetime:
    return datetime.now(BEIJING)


def scheduler_enabled() -> bool:
    return os.getenv("JW_DAILY_PAPERS_SCHEDULER") == "1"


def _stamp(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def store_path() -> Path:
    root = os.getenv("JW_DATA_DIR") or "~/.jw"
    return Path(root).expanduser() / "daily_papers.json"


def state_lock() -> FileLock:
    return FileLock(str(store_path()) + ".lock", timeout=5)


def _preferences(original: dict, patch: dict) -> dict:
    if patch.keys() - DEFAULTS.keys():
        raise InvalidPreferences("包含不支持的偏好设置")
    prefs = original | patch
    for key, limit in (("topics", 20), ("journals", 10), ("exclude", 20)):
        items = prefs[key]
        if (
            not isinstance(items, list)
            or (items != original[key] and len(items) > limit)
            or any(
                not isinstance(item, str)
                or not item.strip()
                or (len(item) > 120 and item not in original[key])
                for item in items
            )
        ):
            raise InvalidPreferences(f"{key} 最多 {limit} 项，每项 1–120 个字符")
        prefs[key] = list(dict.fromkeys(item.strip() for item in items))
    if not isinstance(prefs["query"], str) or (
        prefs["query"] != original["query"] and len(prefs["query"]) > 500
    ):
        raise InvalidPreferences("高级检索式最长 500 个字符")
    prefs["query"] = prefs["query"].strip()
    if not (prefs["topics"] or prefs["journals"] or prefs["query"]):
        raise InvalidPreferences("请指定研究主题、期刊或检索式")
    if type(prefs["limit"]) is not int or not 1 <= prefs["limit"] <= 30:
        raise InvalidPreferences("每次拉取 1–30 篇")
    if type(prefs["days"]) is not int or prefs["days"] not in (0, 7, 30, 90, 365):
        raise InvalidPreferences("请选择有效的发表时间范围")
    if not all(isinstance(prefs[key], bool) for key in ("enabled", "deduplicate")):
        raise InvalidPreferences("开关设置无效")
    if not isinstance(prefs["time"], str) or not re.fullmatch(
        r"(?:[01][0-9]|2[0-3]):[0-5][0-9]", prefs["time"]
    ):
        raise InvalidPreferences("请使用北京时间 HH:MM")
    return prefs


def load() -> dict:
    path = store_path()
    state = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    prefs = state.get("preferences", {})
    if "journals" not in prefs and not prefs.get("topics"):
        prefs["topics"] = DEFAULTS["topics"]
    state["preferences"] = _preferences(
        {key: prefs.get(key, default) for key, default in DEFAULTS.items()}, {}
    )
    for key in ("issues", "records"):
        if not isinstance(state.setdefault(key, []), list):
            raise ValueError("invalid daily papers store")
    return state


def save(state: dict) -> None:
    path = store_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def _next_run(state: dict, current: datetime) -> datetime | None:
    prefs = state["preferences"]
    if not prefs["enabled"] or not scheduler_enabled():
        return None
    hour, minute = map(int, prefs["time"].split(":"))
    scheduled = current.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if state.get("attempt_day") == current.date().isoformat():
        return scheduled + timedelta(days=1)
    return scheduled


def snapshot(state: dict) -> dict:
    scheduled = _next_run(state, now())
    records = state["records"]
    return {
        "preferences": state["preferences"],
        "issues": [issue | {"brief": brief_state(issue)} for issue in state["issues"]],
        "records": records,
        "next_run": _stamp(scheduled) if scheduled else None,
        "running": bool(records and records[0]["status"] == "running"),
    }


def read_brief(body: dict) -> dict:
    issue_id, key = body.get("issue_id"), body.get("key")
    if (
        not isinstance(issue_id, str)
        or not isinstance(key, str)
        or not re.fullmatch(r"[0-9a-f]{64}", key)
    ):
        raise InvalidPreferences("请指定论文期次和批次")

    def current(state: dict) -> dict | None:
        return next(
            (
                i
                for i in state["issues"]
                if i["id"] == issue_id and brief_state(i)["key"] == key
            ),
            None,
        )

    # Only readers of this exact batch wait on the model. Never hold the shared
    # store lock during inference, nor write back a snapshot taken before it.
    with FileLock(f"{store_path()}.{key}.lock", timeout=50):
        issue = current(load())
        if issue is None:
            return {"status": "stale"}
        brief = brief_state(issue)
        retry = body.get("retry") is True and brief["status"] in (
            "failed",
            "unavailable",
        )
        if brief["status"] != "pending" and not retry:
            return brief
        result = generate_brief(issue, brief)
        with state_lock():
            state = load()
            issue = current(state)
            if issue is None:
                return {"status": "stale"}
            issue["brief"] = result
            save(state)
        return result


def update_preferences(body: dict) -> dict:
    with state_lock():
        state = load()
        state["preferences"] = _preferences(state["preferences"], body)
        save(state)
        return snapshot(state)


def _begin(body: dict, automatic: bool) -> tuple[dict, dict, dict | None] | None:
    with state_lock():
        state = load()
        current = now()
        records = state["records"]
        if records and records[0]["status"] == "running":
            records[0].update(
                status="failed",
                errors=["服务中断，未完成拉取"],
                finished_at=_stamp(current),
            )
            save(state)

        retry = None
        if "retry_id" in body:
            retry = next((r for r in records if r["id"] == body["retry_id"]), None)
            if not retry or len(body) != 1:
                raise InvalidPreferences("找不到对应推送记录")
            prefs = retry["preferences"]
        else:
            prefs = state["preferences"] = _preferences(state["preferences"], body)
        scheduled = _next_run(state, current)
        trigger = "manual"
        if scheduled and scheduled <= current and not retry:
            state["attempt_day"] = current.date().isoformat()
            if automatic:
                trigger = (
                    "scheduled"
                    if current - scheduled < timedelta(minutes=1)
                    else "catchup"
                )
        elif automatic:
            return None
        record = {
            "id": uuid.uuid4().hex,
            "trigger": trigger,
            "started_at": _stamp(current),
            "finished_at": None,
            "preferences": prefs,
            "status": "running",
            "sources": [],
            "errors": [],
            "count": 0,
            "issue_id": None,
            "papers": [],
        }
        state["records"] = [record, *records[:99]]
        save(state)
        return state, record, retry


def _publish(state: dict, day: str, record: dict, papers: list[dict]) -> dict:
    issues = state["issues"]
    existing = next((issue for issue in issues if issue["id"] == day), None)
    prefs = record["preferences"]
    combined = papers + (existing["papers"] if existing else [])
    labels = list(
        dict.fromkeys(p.get("journal") or p.get("provider") for p in combined)
    )
    issue = {
        "id": day,
        "date": day,
        "title": f"{day} · 每日论文",
        "topics": prefs["topics"],
        "query": prefs["query"],
        "ai_brief": f"本期累计 {len(combined)} 篇 · 最近新增 {len(papers)} 篇 · "
        + "、".join(filter(None, labels[:4])),
        "fetched_at": record["finished_at"],
        "papers": combined,
    }
    state["issues"] = [issue, *[i for i in issues if i["id"] != day][:29]]
    record["issue_id"] = day
    record["papers"] = [
        {k: p[k] for k in ("id", "title", "journal", "url") if k in p} for p in papers
    ]
    record["count"] = len(papers)
    return issue


def _sync(papers: list[dict], retry_growth: bool = False) -> dict:
    from jw.http_api.knowledge_api import KnowledgeStore, _run_growth_cycle
    from knowledge_base.literature_identity import normalize_doi

    synced = 0
    failed = []
    if papers:
        with KnowledgeStore() as store:
            for paper in papers:
                try:
                    doi = normalize_doi(paper.get("doi"))
                    if store._conn.execute(
                        "SELECT 1 FROM lit_sources WHERE source_id = ? OR (normalized_doi = ? AND ? != '') LIMIT 1",
                        (paper["source_id"], doi, doi),
                    ).fetchone():
                        continue
                    store.upsert_lit_source(
                        {
                            **paper,
                            "publication_date": paper.get("published", ""),
                        }
                    )
                    synced += 1
                except Exception:
                    failed.append(paper["id"])
    growth = False
    if synced or retry_growth:
        try:
            result = _run_growth_cycle()
            growth = result["status"] == "ok" and not any(
                job["status"] == "error" for job in result["result"]["jobs"]
            )
        except Exception:
            growth = False
    return {
        "synced": synced,
        "skipped": len(papers) - synced,
        "failed": failed,
        "growth_triggered": growth,
        "growth_failed": bool((synced or retry_growth) and not growth),
    }


def _run(body: dict, automatic: bool) -> dict | None:
    attempt = _begin(body, automatic)
    if not attempt:
        return None
    state, record, retry = attempt
    date = datetime.fromisoformat(record["started_at"]).astimezone(BEIJING).date()
    day = date.isoformat()
    prefs = record["preferences"]
    seen = set()
    pending = (retry or {}).get("kb_sync", {})
    retry_papers = {}
    for issue in state["issues"]:
        for paper in issue["papers"]:
            if prefs["deduplicate"] or issue["id"] == day:
                seen.update(paper_keys(paper))
            if paper["id"] in pending.get("failed", []):
                retry_papers[paper["id"]] = paper
    try:
        papers, sources, errors = collect_papers(prefs, date, seen)
    except Exception:
        papers, sources, errors = [], [], ["论文来源返回异常，请重试"]
    record.update(sources=sources, errors=errors)
    to_sync = list((retry_papers | {p["id"]: p for p in papers}).values())
    try:
        kb = _sync(to_sync, pending.get("growth_failed", False))
    except Exception:
        kb = {
            "synced": 0,
            "skipped": len(to_sync),
            "failed": [p["id"] for p in to_sync],
            "growth_failed": pending.get("growth_failed", False),
        }
    if kb["failed"]:
        errors.append(f"{len(kb['failed'])} 篇文献入库失败")
    if set(pending.get("failed", [])) - retry_papers.keys() - {p["id"] for p in papers}:
        errors.append("原期次已移除，部分文献无法重新入库")
    if kb["growth_failed"]:
        errors.append("知识库维护未完成")
    record.update(kb_sync=kb, finished_at=_stamp(now()))
    if errors:
        record["status"] = "partial" if papers else "failed"
    else:
        record["status"] = "success" if papers else "empty"
    with state_lock():
        state = load()
        issue = _publish(state, day, record, papers) if papers else None
        state["records"][0] = record
        save(state)
        result = snapshot(state)
        return {
            "status": "ok",
            "issue": result["issues"][0] if issue else None,
            "record": record,
            "kb_sync": kb,
            **result,
        }


def refresh(body: dict, *, automatic: bool = False) -> dict | None:
    try:
        with FileLock(str(store_path()) + ".run.lock", timeout=0):
            return _run(body, automatic)
    except Timeout:
        if not automatic:
            raise
        return None


async def run_scheduler() -> None:
    while True:
        try:
            await asyncio.to_thread(refresh, {}, automatic=True)
        except Exception as exc:
            logging.getLogger(__name__).warning(
                "Daily papers tick failed: %s", type(exc).__name__
            )
        await asyncio.sleep(30)


def workbench_messages() -> list[dict[str, Any]]:
    messages = []
    for record in load()["records"]:
        if record["trigger"] == "manual" or record["status"] == "running":
            continue
        papers = record["papers"]
        feedback = list(record["errors"])
        if papers:
            first = papers[0]
            feedback.append(
                " · ".join(filter(None, [first.get("journal"), first["title"]]))
            )
        messages.append(
            {
                "runId": "daily-papers:" + record["id"],
                "jobId": None,
                "jobName": "每日论文 · "
                + (
                    f"新增 {len(papers)} 篇"
                    if papers
                    else "拉取失败"
                    if feedback
                    else "无新增"
                ),
                "jobArchived": False,
                "trigger": "daily-papers",
                "status": "failed" if record["errors"] else "completed",
                "startedAt": record["started_at"],
                "completedAt": record["finished_at"],
                "feedback": "；".join(feedback)[:240],
                "deliverables": [],
            }
        )
    return messages
