"""HTTP API routes for Project cognitive workbench & Project Home aggregation."""

from __future__ import annotations

import asyncio
import json
import logging
import mimetypes
import os
import re
import uuid
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from jw.project_whiteboard import MAX_BYTES, MAX_PREVIEW, Whiteboard
from jw.project_workspace import (
    DEFAULT_PROJECT_ID,
    ProjectWorkspaceError,
    build_project_system_prefix,
    compute_project_context_budget,
    list_all_projects,
    list_project_deliverables,
    list_project_shared_files,
    next_anchor_ref_code,
    normalize_pinned_item,
    read_project_metadata,
    resolve_project_root,
    summarize_project,
    validate_project_id,
    write_project_metadata,
)
from jw.workspaces import read_binding

logger = logging.getLogger(__name__)

_PROJECT_FROM_CWD_RE = re.compile(r"(?:^|[\\/])projects[\\/]([^\\/]+)[\\/]runs[\\/]")
_SAFE_RUN_ID_RE = re.compile(r"^run_[A-Za-z0-9._-]{1,96}$")
_MAX_PREVIEW_BYTES = 2 * 1024 * 1024


def _workspace_base() -> Path:
    override = os.environ.get("JW_WORKSPACE_DIR", "").strip()
    if override:
        return Path(override).expanduser().resolve()
    from jw.paths import WORKSPACE_ROOT

    return Path(WORKSPACE_ROOT).expanduser().resolve()


def _json(payload: Any, status_code: int = 200) -> JSONResponse:
    return JSONResponse(
        payload,
        status_code=status_code,
        headers={"Cache-Control": "no-store"},
    )


def _error(status: int, code: str, message: str) -> JSONResponse:
    return _json({"error": message, "code": code}, status_code=status)


def _project_id_from_cwd(cwd: str | None) -> str | None:
    if not isinstance(cwd, str) or not cwd:
        return None
    match = _PROJECT_FROM_CWD_RE.search(cwd)
    return match.group(1) if match else None


def _iso_timestamp(value: Any) -> str:
    if isinstance(value, str) and value.strip():
        return value.strip()
    if isinstance(value, (int, float)) and value > 0:
        seconds = value / 1000.0 if value > 1e12 else float(value)
        try:
            return datetime.fromtimestamp(seconds, UTC).isoformat()
        except (OSError, OverflowError, ValueError):
            return ""
    return ""


def _collect_project_threads(base: Path, project_id: str) -> list[dict[str, Any]]:
    """Collect non-bot/non-cron Codex threads bound to ``project_id``."""
    try:
        from jw.bot.service import BOT_KIND, bot_thread_id
        from jw.codex_runtime.service import codex_runtime_service

        bot_id = bot_thread_id(base)
        rows = codex_runtime_service().list_threads(limit=10000)
    except Exception:
        return []

    threads: list[dict[str, Any]] = []
    seen: set[str] = set()
    for row in rows:
        if not isinstance(row, dict):
            continue
        tid = str(row.get("id") or row.get("thread_id") or "").strip()
        if not tid or tid in seen or tid == bot_id:
            continue
        kind = row.get("kind") or (row.get("metadata") or {}).get("kind")
        if kind in ("cron", BOT_KIND):
            continue

        cwd = row.get("cwd")
        pid = _project_id_from_cwd(cwd if isinstance(cwd, str) else None)
        if pid is None:
            try:
                binding = read_binding(tid, base)
                if binding is not None and not binding.legacy:
                    pid = binding.project_id
            except Exception:
                pid = None
        if pid != project_id:
            continue

        seen.add(tid)
        status = str(row.get("status") or "idle")
        if status not in ("idle", "busy", "interrupted", "error"):
            status = "idle"
        updated_raw = (
            row.get("updatedAt") or row.get("updated_at") or row.get("createdAt")
        )
        threads.append(
            {
                "id": tid,
                "title": str(
                    row.get("title")
                    or (row.get("metadata") or {}).get("title")
                    or f"会话 {tid[:8]}"
                ),
                "status": status,
                "pinned": bool(row.get("pinned")),
                "needs_user_input": bool(row.get("needsUserInput")),
                "updated_at": _iso_timestamp(updated_raw),
                "cwd": str(cwd or ""),
            }
        )

    threads.sort(
        key=lambda item: (
            1 if item["pinned"] else 0,
            1 if item["status"] in ("busy", "interrupted") else 0,
            item["updated_at"],
        ),
        reverse=True,
    )
    return threads


def _task_project_id(
    base: Path, task: dict[str, Any], thread_project_cache: dict[str, str | None]
) -> str | None:
    explicit = str(task.get("project_id") or "").strip()
    if explicit:
        return explicit
    created_by = task.get("created_by")
    if isinstance(created_by, dict):
        pid = str(created_by.get("project_id") or "").strip()
        if pid:
            return pid
    latest = task.get("latest_dispatch")
    if isinstance(latest, dict):
        dispatch_pid = str(latest.get("project_id") or "").strip()
        if dispatch_pid:
            return dispatch_pid
        ws_path = str(latest.get("workspace_path") or "")
        pid = _project_id_from_cwd(ws_path)
        if pid:
            return pid
    assigned = str(task.get("assigned_thread_id") or "").strip()
    if assigned:
        if assigned not in thread_project_cache:
            try:
                binding = read_binding(assigned, base)
                thread_project_cache[assigned] = (
                    binding.project_id
                    if binding is not None and not binding.legacy
                    else None
                )
            except Exception:
                thread_project_cache[assigned] = None
        if thread_project_cache[assigned]:
            return thread_project_cache[assigned]
    return None


def _collect_project_tasks_swarms_artifacts(
    base: Path,
    project_id: str,
    project_thread_ids: set[str],
) -> tuple[dict[str, Any], list[dict[str, Any]], list[dict[str, Any]]]:
    """Aggregate project-scoped tasks, swarms, and task artifacts."""
    empty_counts = {
        "backlog": 0,
        "todo": 0,
        "in_progress": 0,
        "in_review": 0,
        "done": 0,
        "canceled": 0,
        "total": 0,
    }
    try:
        from jw.bot.swarm import _build_swarm_view
        from jw.tasks.service import TaskService

        service = TaskService(base)
    except Exception:
        return {"counts": empty_counts, "items": []}, [], []

    thread_project_cache: dict[str, str | None] = {
        tid: project_id for tid in project_thread_ids
    }
    project_tasks: list[dict[str, Any]] = []
    project_task_ids: set[str] = set()
    task_artifacts: list[dict[str, Any]] = []
    swarms_out: list[dict[str, Any]] = []

    try:
        with service.store.transaction(write=False) as conn:
            task_rows = conn.execute("SELECT document FROM tasks").fetchall()
            all_tasks: list[dict[str, Any]] = []
            for row in task_rows:
                try:
                    t = json.loads(row[0])
                    if isinstance(t, dict):
                        all_tasks.append(t)
                except ValueError:
                    continue

            for task in all_tasks:
                t_pid = _task_project_id(base, task, thread_project_cache)
                belongs = t_pid == project_id or (
                    project_id == DEFAULT_PROJECT_ID and t_pid is None
                )
                if not belongs:
                    continue
                project_task_ids.add(str(task.get("id") or ""))
                status = str(task.get("status") or "todo")
                if status in empty_counts:
                    empty_counts[status] += 1
                empty_counts["total"] += 1
                project_tasks.append(
                    {
                        "id": task.get("id"),
                        "code": task.get("code"),
                        "title": task.get("title"),
                        "status": status,
                        "priority": task.get("priority", "normal"),
                        "swarm_id": task.get("swarm_id"),
                        "swarm_role": task.get("swarm_role"),
                        "branch_key": task.get("branch_key"),
                        "assigned_thread_id": task.get("assigned_thread_id"),
                        "latest_dispatch": task.get("latest_dispatch"),
                        "updated_at": task.get("updated_at")
                        or task.get("created_at")
                        or "",
                        "completed_at": task.get("completed_at"),
                    }
                )
                result = task.get("result")
                if isinstance(result, dict):
                    for art in result.get("artifacts") or []:
                        if not isinstance(art, dict) or not art.get("id"):
                            continue
                        task_artifacts.append(
                            {
                                "id": f"artifact:{art['id']}",
                                "name": str(
                                    art.get("filename")
                                    or art.get("label")
                                    or art.get("path")
                                    or "artifact"
                                ),
                                "path": str(art.get("path") or ""),
                                "source": "task_artifact",
                                "run_id": None,
                                "thread_id": str(art.get("thread_id") or ""),
                                "size_bytes": int(art.get("size_bytes") or 0),
                                "updated_at": str(
                                    task.get("completed_at")
                                    or task.get("updated_at")
                                    or ""
                                ),
                                "task_id": str(task.get("id") or ""),
                                "task_code": str(task.get("code") or ""),
                                "artifact_id": str(art["id"]),
                                "download_url": str(
                                    art.get("download_path")
                                    or f"/api/tasks/{task['id']}/artifacts/{art['id']}"
                                ),
                            }
                        )

            swarm_rows = conn.execute(
                "SELECT id, code, status, document, created_at, updated_at "
                "FROM bot_swarms ORDER BY updated_at DESC LIMIT 50"
            ).fetchall()
            for row in swarm_rows:
                try:
                    doc = json.loads(row["document"])
                except ValueError:
                    continue
                if not isinstance(doc, dict):
                    continue
                doc.update(
                    id=row["id"],
                    code=row["code"],
                    status=row["status"],
                    created_at=row["created_at"],
                    updated_at=row["updated_at"],
                )
                view = _build_swarm_view(conn, service, doc, include_comments=False)
                explicit_pid = str(
                    view.get("project_id")
                    or (view.get("created_by") or {}).get("project_id")
                    or ""
                ).strip()
                branch_task_ids = {
                    str(b.get("task_id") or "")
                    for b in view.get("branches") or []
                    if b.get("task_id")
                }
                branch_pids = {
                    str(b.get("project_id") or "").strip()
                    for b in view.get("branches") or []
                    if b.get("project_id")
                }
                belongs_swarm = (
                    explicit_pid == project_id
                    or project_id in branch_pids
                    or bool(branch_task_ids & project_task_ids)
                    or (
                        project_id == DEFAULT_PROJECT_ID
                        and not explicit_pid
                        and not branch_pids
                        and (
                            not branch_task_ids
                            or bool(branch_task_ids & project_task_ids)
                        )
                    )
                )
                if not belongs_swarm:
                    continue
                survey = view.get("survey") or {}
                swarms_out.append(
                    {
                        "id": view["id"],
                        "code": view["code"],
                        "title": view.get("title", ""),
                        "goal": view.get("goal", ""),
                        "status": view["status"],
                        "parent_task_id": view.get("parent_task_id"),
                        "parent_task_code": view.get("parent_task_code"),
                        "paper_count": int(
                            survey.get("paper_count") or len(survey.get("papers") or [])
                        ),
                        "progress": view.get("progress") or {},
                        "branches": [
                            {
                                "branch_key": b.get("branch_key", ""),
                                "title": b.get("title", ""),
                                "task_id": b.get("task_id"),
                                "task_code": b.get("task_code"),
                                "branch_state": b.get("branch_state", "pending"),
                                "settled": bool(b.get("settled")),
                            }
                            for b in view.get("branches") or []
                        ],
                        "recommended_branch": (view.get("synthesis") or {}).get(
                            "recommended_branch"
                        ),
                        "project_context_digest": view.get(
                            "project_context_digest", ""
                        ),
                        "updated_at": view.get("updated_at", ""),
                    }
                )
    except Exception:
        logger.debug("Project task/swarm aggregation failed", exc_info=True)

    active_order = {
        "in_progress": 0,
        "in_review": 1,
        "todo": 2,
        "backlog": 3,
        "done": 4,
        "canceled": 5,
    }
    project_tasks.sort(
        key=lambda item: (
            active_order.get(item["status"], 9),
            -(
                datetime.fromisoformat(
                    str(item["updated_at"]).replace("Z", "+00:00")
                ).timestamp()
                if item.get("updated_at")
                else 0.0
            ),
        )
    )
    return (
        {"counts": empty_counts, "items": project_tasks[:40]},
        swarms_out[:20],
        task_artifacts,
    )


def _build_project_home_payload(base: Path, project_id: str) -> dict[str, Any]:
    project = summarize_project(base, project_id, include_on_demand_pool=False)
    meta = read_project_metadata(base, project_id, must_exist=True)
    context_budget = compute_project_context_budget(
        base, project_id, metadata=meta, include_on_demand_pool=True
    )
    prefix = build_project_system_prefix(base, project_id, metadata=meta)
    threads = _collect_project_threads(base, project_id)
    thread_ids = {t["id"] for t in threads}
    tasks_summary, swarms, task_artifacts = _collect_project_tasks_swarms_artifacts(
        base, project_id, thread_ids
    )
    run_deliverables = list_project_deliverables(base, project_id, limit=60)
    # Normalize timestamps on run_deliverables to ISO strings for consistent sorting & display.
    normalized_run_deliverables: list[dict[str, Any]] = []
    for item in run_deliverables:
        normalized_run_deliverables.append(
            {
                **item,
                "updated_at": _iso_timestamp(item.get("updated_at")),
            }
        )
    combined_deliverables = [*task_artifacts, *normalized_run_deliverables]
    combined_deliverables.sort(
        key=lambda item: str(item.get("updated_at") or ""), reverse=True
    )
    project_files = [
        {**f, "updated_at": _iso_timestamp(f.get("updated_at"))}
        for f in list_project_shared_files(base, project_id, limit=120)
    ]

    return {
        "project": project,
        "context_budget": context_budget,
        "prefix_preview": {
            "text": prefix.text,
            "truncated": prefix.truncated,
            "raw_tokens": prefix.raw_tokens,
            "injected_tokens": prefix.injected_tokens,
            "budget_tokens": prefix.budget_tokens,
            "omitted_items": list(prefix.omitted_items),
            "digest": prefix.digest,
        },
        "threads": threads,
        "tasks": tasks_summary,
        "swarms": swarms,
        "deliverables": combined_deliverables[:60],
        "project_files": project_files,
        "next_ref_code": next_anchor_ref_code(meta["pinned_ground_truth"]),
    }


async def list_projects_endpoint(_request: Request) -> JSONResponse:
    base = _workspace_base()
    projects = await asyncio.to_thread(list_all_projects, base)
    return _json({"projects": projects})


async def get_project_home(request: Request) -> JSONResponse:
    project_id = str(request.path_params["project_id"])
    base = _workspace_base()
    try:
        payload = await asyncio.to_thread(_build_project_home_payload, base, project_id)
    except ProjectWorkspaceError as exc:
        return _error(exc.status, exc.code, exc.message)
    return _json(payload)


async def get_project_context(request: Request) -> JSONResponse:
    project_id = str(request.path_params["project_id"])
    base = _workspace_base()

    def _work() -> dict[str, Any]:
        project = summarize_project(base, project_id, include_on_demand_pool=False)
        meta = read_project_metadata(base, project_id, must_exist=True)
        budget = compute_project_context_budget(
            base, project_id, metadata=meta, include_on_demand_pool=True
        )
        prefix = build_project_system_prefix(base, project_id, metadata=meta)
        return {
            "project": project,
            "context_budget": budget,
            "prefix_preview": {
                "text": prefix.text,
                "truncated": prefix.truncated,
                "raw_tokens": prefix.raw_tokens,
                "injected_tokens": prefix.injected_tokens,
                "budget_tokens": prefix.budget_tokens,
                "omitted_items": list(prefix.omitted_items),
                "digest": prefix.digest,
            },
            "next_ref_code": next_anchor_ref_code(meta["pinned_ground_truth"]),
        }

    try:
        payload = await asyncio.to_thread(_work)
    except ProjectWorkspaceError as exc:
        return _error(exc.status, exc.code, exc.message)
    return _json(payload)


async def update_project_context(request: Request) -> JSONResponse:
    project_id = str(request.path_params["project_id"])
    try:
        body = await request.json()
    except ValueError:
        return _error(400, "invalid_json", "请求体必须是有效 JSON。")
    if not isinstance(body, dict):
        return _error(400, "validation_error", "请求体必须是 JSON 对象。")

    base = _workspace_base()

    def _work() -> dict[str, Any]:
        meta = write_project_metadata(base, project_id, body)
        project = summarize_project(base, project_id, include_on_demand_pool=False)
        budget = compute_project_context_budget(
            base, project_id, metadata=meta, include_on_demand_pool=True
        )
        prefix = build_project_system_prefix(base, project_id, metadata=meta)
        return {
            "project": project,
            "context_budget": budget,
            "prefix_preview": {
                "text": prefix.text,
                "truncated": prefix.truncated,
                "raw_tokens": prefix.raw_tokens,
                "injected_tokens": prefix.injected_tokens,
                "budget_tokens": prefix.budget_tokens,
                "omitted_items": list(prefix.omitted_items),
                "digest": prefix.digest,
            },
            "next_ref_code": next_anchor_ref_code(meta["pinned_ground_truth"]),
        }

    try:
        payload = await asyncio.to_thread(_work)
    except ProjectWorkspaceError as exc:
        return _error(exc.status, exc.code, exc.message)
    return _json(payload)


async def add_pinned_item(request: Request) -> JSONResponse:
    project_id = str(request.path_params["project_id"])
    try:
        body = await request.json()
    except ValueError:
        return _error(400, "invalid_json", "请求体必须是有效 JSON。")
    if not isinstance(body, dict):
        return _error(400, "validation_error", "请求体必须是 JSON 对象。")

    base = _workspace_base()

    def _work() -> dict[str, Any]:
        current = read_project_metadata(base, project_id, must_exist=True)
        existing_items = list(current["pinned_ground_truth"])
        candidate = dict(body)
        if (
            str(candidate.get("kind") or "").strip().lower() == "anchor_paper"
            and not str(candidate.get("ref_code") or "").strip()
        ):
            candidate["ref_code"] = next_anchor_ref_code(existing_items)
        item = normalize_pinned_item(candidate, strict=True)
        assert item is not None
        meta = write_project_metadata(
            base,
            project_id,
            {"pinned_ground_truth": [*existing_items, item]},
        )
        saved_item = meta["pinned_ground_truth"][-1]
        project = summarize_project(base, project_id, include_on_demand_pool=False)
        budget = compute_project_context_budget(
            base, project_id, metadata=meta, include_on_demand_pool=True
        )
        prefix = build_project_system_prefix(base, project_id, metadata=meta)
        return {
            "item": saved_item,
            "project": project,
            "context_budget": budget,
            "prefix_preview": {
                "text": prefix.text,
                "truncated": prefix.truncated,
                "raw_tokens": prefix.raw_tokens,
                "injected_tokens": prefix.injected_tokens,
                "budget_tokens": prefix.budget_tokens,
                "omitted_items": list(prefix.omitted_items),
                "digest": prefix.digest,
            },
            "next_ref_code": next_anchor_ref_code(meta["pinned_ground_truth"]),
        }

    try:
        payload = await asyncio.to_thread(_work)
    except ProjectWorkspaceError as exc:
        return _error(exc.status, exc.code, exc.message)
    return _json(payload, status_code=201)


async def delete_pinned_item(request: Request) -> JSONResponse:
    project_id = str(request.path_params["project_id"])
    item_id = str(request.path_params["item_id"])
    base = _workspace_base()

    def _work() -> dict[str, Any]:
        current = read_project_metadata(base, project_id, must_exist=True)
        existing_items = list(current["pinned_ground_truth"])
        remaining = [it for it in existing_items if it.get("id") != item_id]
        if len(remaining) == len(existing_items):
            raise ProjectWorkspaceError(
                404, "pinned_item_not_found", "置顶条目不存在。"
            )
        meta = write_project_metadata(
            base, project_id, {"pinned_ground_truth": remaining}
        )
        project = summarize_project(base, project_id, include_on_demand_pool=False)
        budget = compute_project_context_budget(
            base, project_id, metadata=meta, include_on_demand_pool=True
        )
        prefix = build_project_system_prefix(base, project_id, metadata=meta)
        return {
            "deleted_id": item_id,
            "project": project,
            "context_budget": budget,
            "prefix_preview": {
                "text": prefix.text,
                "truncated": prefix.truncated,
                "raw_tokens": prefix.raw_tokens,
                "injected_tokens": prefix.injected_tokens,
                "budget_tokens": prefix.budget_tokens,
                "omitted_items": list(prefix.omitted_items),
                "digest": prefix.digest,
            },
            "next_ref_code": next_anchor_ref_code(meta["pinned_ground_truth"]),
        }

    try:
        payload = await asyncio.to_thread(_work)
    except ProjectWorkspaceError as exc:
        return _error(exc.status, exc.code, exc.message)
    return _json(payload)


def _search_kb_candidates(query: str, limit: int) -> dict[str, Any]:
    papers: list[dict[str, Any]] = []
    wiki_entries: list[dict[str, Any]] = []
    q = query.strip().casefold()
    lim = max(1, min(limit, 30))
    try:
        from jw.tools.knowledge_base import _get_store

        store = _get_store()
        if store is None or not hasattr(store, "_conn"):
            return {"papers": [], "wiki_entries": []}
        conn = store._conn
        if q:
            like = f"%{q}%"
            paper_rows = conn.execute(
                "SELECT source_id, title, authors, year, doi, url, abstract "
                "FROM lit_sources WHERE COALESCE(is_retracted, 0) = 0 "
                "AND (lower(COALESCE(title,'')) LIKE ? OR lower(COALESCE(abstract,'')) LIKE ? OR lower(COALESCE(doi,'')) LIKE ?) "
                "ORDER BY COALESCE(year, 0) DESC, source_id DESC LIMIT ?",
                (like, like, like, lim),
            ).fetchall()
            wiki_rows = conn.execute(
                "SELECT id, type, title, status, content FROM entries "
                "WHERE lower(COALESCE(title,'')) LIKE ? OR lower(COALESCE(content,'')) LIKE ? "
                "ORDER BY id DESC LIMIT ?",
                (like, like, lim),
            ).fetchall()
        else:
            paper_rows = conn.execute(
                "SELECT source_id, title, authors, year, doi, url, abstract "
                "FROM lit_sources WHERE COALESCE(is_retracted, 0) = 0 "
                "ORDER BY COALESCE(year, 0) DESC, source_id DESC LIMIT ?",
                (lim,),
            ).fetchall()
            wiki_rows = conn.execute(
                "SELECT id, type, title, status, content FROM entries "
                "ORDER BY id DESC LIMIT ?",
                (lim,),
            ).fetchall()

        for row in paper_rows:
            item = dict(row)
            abstract = str(item.get("abstract") or "").strip()
            papers.append(
                {
                    "source_id": str(item.get("source_id") or ""),
                    "title": str(item.get("title") or "").strip()[:160],
                    "authors": str(item.get("authors") or ""),
                    "year": int(item["year"]) if item.get("year") else None,
                    "doi": str(item.get("doi") or "").strip(),
                    "url": str(item.get("url") or "").strip(),
                    "abstract": abstract[:500],
                }
            )

        for row in wiki_rows:
            item = dict(row)
            summary = ""
            raw_content = item.get("content")
            if isinstance(raw_content, str):
                try:
                    parsed = json.loads(raw_content)
                    if isinstance(parsed, dict):
                        for k in ("summary", "claim", "description", "rule"):
                            if isinstance(parsed.get(k), str) and parsed[k].strip():
                                summary = parsed[k].strip()[:400]
                                break
                except ValueError:
                    summary = raw_content.strip()[:400]
            wiki_entries.append(
                {
                    "id": str(item.get("id") or ""),
                    "type": str(item.get("type") or ""),
                    "title": str(item.get("title") or "").strip()[:160],
                    "status": str(item.get("status") or ""),
                    "summary": summary,
                }
            )
    except Exception:
        logger.debug("KB candidate lookup failed", exc_info=True)
    return {"papers": papers, "wiki_entries": wiki_entries}


async def get_project_kb_candidates(request: Request) -> JSONResponse:
    project_id = str(request.path_params["project_id"])
    base = _workspace_base()
    try:
        validate_project_id(project_id)
        resolve_project_root(base, project_id, must_exist=True)
    except ProjectWorkspaceError as exc:
        return _error(exc.status, exc.code, exc.message)

    query = str(request.query_params.get("q") or "")
    try:
        limit = int(request.query_params.get("limit") or "12")
    except ValueError:
        limit = 12
    payload = await asyncio.to_thread(_search_kb_candidates, query, limit)
    return _json(payload)


def _resolve_project_preview_file(
    base: Path, project_id: str, raw_path: str, run_id: str
) -> Path:
    project_root = resolve_project_root(base, project_id, must_exist=True)
    cleaned = raw_path.strip()
    if not cleaned or "\\" in cleaned:
        raise ProjectWorkspaceError(400, "invalid_path", "文件路径无效。")

    if cleaned.startswith("/project/") or cleaned.startswith("shared/"):
        rel = (
            cleaned.removeprefix("/project/").lstrip("/")
            if cleaned.startswith("/project/")
            else cleaned.removeprefix("shared/").lstrip("/")
        )
        raw_root = project_root / "shared"
    elif run_id:
        if not _SAFE_RUN_ID_RE.fullmatch(run_id):
            raise ProjectWorkspaceError(400, "invalid_run_id", "运行目录 ID 无效。")
        if not cleaned.startswith("deliverables/"):
            raise ProjectWorkspaceError(
                403,
                "path_not_allowed",
                "仅允许预览 deliverables/ 或项目共享目录中的文件。",
            )
        rel = cleaned.removeprefix("deliverables/").lstrip("/")
        raw_root = project_root / "runs" / run_id / "deliverables"
    else:
        raise ProjectWorkspaceError(
            400, "invalid_path", "预览交付物文件需要提供 run_id 或 /project/ 路径。"
        )

    parts = [p for p in rel.split("/") if p]
    if not parts or any(p in (".", "..") for p in parts):
        raise ProjectWorkspaceError(400, "invalid_path", "文件路径不合法。")

    # Check every component for symlinks BEFORE calling .resolve() so symlinks
    # pointing inside or outside the root are never silently followed.
    cur = project_root
    for part in (*raw_root.relative_to(project_root).parts, *parts):
        cur = cur / part
        if cur.is_symlink():
            raise ProjectWorkspaceError(
                403, "path_outside_project", "不允许通过软链接访问文件。"
            )

    allowed_root = raw_root.resolve()
    candidate = cur.resolve()
    try:
        candidate.relative_to(allowed_root)
    except ValueError as exc:
        raise ProjectWorkspaceError(
            403, "path_outside_project", "文件路径超出项目允许范围。"
        ) from exc
    if not candidate.is_file():
        raise ProjectWorkspaceError(404, "file_not_found", "文件不存在。")
    return candidate


async def get_project_file_content(request: Request) -> Response:
    project_id = str(request.path_params["project_id"])
    raw_path = str(request.query_params.get("path") or "")
    run_id = str(request.query_params.get("run_id") or "").strip()
    download = request.query_params.get("download") in {"1", "true", "yes"}
    base = _workspace_base()
    try:
        target = await asyncio.to_thread(
            _resolve_project_preview_file, base, project_id, raw_path, run_id
        )
    except ProjectWorkspaceError as exc:
        return _error(exc.status, exc.code, exc.message)

    size = target.stat().st_size
    if not download and size > _MAX_PREVIEW_BYTES:
        return _error(413, "file_too_large", "文件过大，请点击下载查看完整内容。")

    data = await asyncio.to_thread(target.read_bytes)
    media_type, _ = mimetypes.guess_type(target.name)
    if not media_type:
        media_type = (
            "text/markdown; charset=utf-8"
            if target.suffix.lower() in {".md", ".markdown"}
            else "application/octet-stream"
        )
    headers = {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox",
    }
    if download:
        headers["Content-Disposition"] = (
            f"attachment; filename*=UTF-8''{quote(target.name, safe='')}"
        )
    return Response(content=data, media_type=media_type, headers=headers)


async def upload_board_file(request: Request) -> Response:
    """Give each upload its own folder. Removing a reference leaves the file intact."""
    name = request.query_params.get("name", "").strip()
    if (
        not name
        or name.startswith(".")
        or len(name.encode()) > 240
        or re.search(r"[/\\:\x00-\x1f\x7f]", name)
    ):
        return _error(400, "invalid_filename", "请选择有效的文件名。")
    base, project_id = _workspace_base(), request.path_params["project_id"]
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 20 * 1024 * 1024:
            return _error(413, "file_too_large", "单个附件不能超过 20 MB。")
        data.extend(chunk)

    def save() -> Response:
        root = resolve_project_root(base, project_id)
        folder = root
        for part in ("shared", "whiteboard"):
            folder = folder / part
            if folder.is_symlink():
                raise ProjectWorkspaceError(403, "invalid_path", "附件目录无效。")
            folder.mkdir(exist_ok=True)
        upload = folder / uuid.uuid4().hex
        upload.mkdir(mode=0o700)
        with (upload / name).open("xb") as stream:
            stream.write(data)
        return _json(
            {"name": name, "path": f"/project/whiteboard/{upload.name}/{name}"}
        )

    try:
        return await asyncio.to_thread(save)
    except ProjectWorkspaceError as exc:
        return _error(exc.status, exc.code, exc.message)
    except OSError:
        return _error(500, "upload_failed", "无法保存到课题文件。")


async def project_whiteboard(request: Request) -> Response:
    base, project_id = _workspace_base(), request.path_params["project_id"]
    body = bytearray()
    if request.method in {"PUT", "POST"}:
        limit = MAX_PREVIEW if request.method == "POST" else MAX_BYTES
        async for chunk in request.stream():
            if len(body) + len(chunk) > limit:
                return _error(
                    413, "whiteboard_too_large", "白板或预览过大，请压缩图片。"
                )
            body.extend(chunk)

    def work() -> Response:
        board = Whiteboard(base, project_id)
        if request.method == "PUT":
            return _json(board.write(json.loads(body)))
        if request.method == "POST":
            board.save_preview(
                int(request.query_params.get("revision", "")), bytes(body)
            )
            return Response(status_code=204)
        stamp = board.stamp()
        if stamp == request.query_params.get("since"):
            return Response(status_code=204, headers={"Cache-Control": "no-store"})
        meta = read_project_metadata(base, project_id, must_exist=True)
        return _json({**board.read(), "stamp": stamp, "name": meta["display_name"]})

    try:
        return await asyncio.to_thread(work)
    except ProjectWorkspaceError as exc:
        return _error(exc.status, exc.code, exc.message)
    except (ValueError, RecursionError):
        return _error(400, "invalid_whiteboard", "白板请求格式无效。")


PROJECT_ROUTES = [
    Route("/api/projects", list_projects_endpoint, methods=["GET"]),
    Route(
        "/api/projects/{project_id}/whiteboard/files",
        upload_board_file,
        methods=["PUT"],
    ),
    Route(
        "/api/projects/{project_id}/whiteboard",
        project_whiteboard,
        methods=["GET", "PUT", "POST"],
    ),
    Route("/api/projects/{project_id}/home", get_project_home, methods=["GET"]),
    Route("/api/projects/{project_id}/context", get_project_context, methods=["GET"]),
    Route(
        "/api/projects/{project_id}/context",
        update_project_context,
        methods=["PUT", "PATCH"],
    ),
    Route("/api/projects/{project_id}/pinned", add_pinned_item, methods=["POST"]),
    Route(
        "/api/projects/{project_id}/pinned/{item_id}",
        delete_pinned_item,
        methods=["DELETE"],
    ),
    Route(
        "/api/projects/{project_id}/kb-candidates",
        get_project_kb_candidates,
        methods=["GET"],
    ),
    Route(
        "/api/projects/{project_id}/files/content",
        get_project_file_content,
        methods=["GET"],
    ),
]
