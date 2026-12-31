"""Task domain rules and immutable deliverables."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import shutil
import stat
import uuid
from datetime import datetime, timezone
from pathlib import Path

from jw.tasks.store import TaskStore, encode
from jw.workspaces import read_binding

STATUSES = ("backlog", "todo", "in_progress", "in_review", "done", "canceled")
OPEN_STATUSES = STATUSES[:4]
PRIORITIES = ("urgent", "high", "normal", "low")
UNSETTLED = ("pending", "starting", "running", "unknown")
DISPATCH_FIELDS = (
    "expected_revision",
    "target",
    "instructions",
    "model",
    "model_provider",
)
USER = {"kind": "user", "thread_id": None}
SYSTEM = {"kind": "system", "thread_id": None}


_TEXT_TYPES = {
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".txt": "text/plain",
    ".log": "text/plain",
    ".csv": "text/csv",
    ".tsv": "text/tab-separated-values",
    ".json": "application/json",
    ".yaml": "application/yaml",
    ".yml": "application/yaml",
    ".toml": "application/toml",
    ".py": "text/x-python",
    ".html": "text/html",
    ".htm": "text/html",
    ".xml": "application/xml",
}


def media_type(filename):
    import mimetypes

    suffix = os.path.splitext(filename)[1].lower()
    return (
        _TEXT_TYPES.get(suffix)
        or mimetypes.guess_type(filename)[0]
        or "application/octet-stream"
    )


def now():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def new_id():
    return str(uuid.uuid4())


class TaskError(Exception):
    def __init__(self, code, message, status=400, **details):
        super().__init__(message)
        self.code = code
        self.status = status
        self.details = details

    def response(self):
        return {
            "error": {
                "code": self.code,
                "message": str(self),
                "details": self.details,
                "request_id": new_id(),
            }
        }


def fields(body, allowed, required=()):
    if (
        not isinstance(body, dict)
        or set(body) - set(allowed)
        or set(required) - set(body)
    ):
        raise TaskError("validation_error", "请求字段不合法")


def text(value, name, *, required=False, maximum=100000):
    if not isinstance(value, str) or len(value) > maximum:
        raise TaskError("validation_error", f"{name} 必须是字符串，最多 {maximum} 字符")
    value = value.strip()
    if required and not value:
        raise TaskError("validation_error", f"{name} 不能为空")
    return value


def choice(value, options, name):
    if value not in options:
        raise TaskError("validation_error", f"{name} 不合法")
    return value


def page(
    items,
    limit=50,
    cursor=None,
    *,
    fingerprint="",
    key=None,
    revision=0,
    descending=True,
):
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 100:
        raise TaskError("validation_error", "limit 必须在 1 到 100 之间")
    stamp = hashlib.sha256(fingerprint.encode()).hexdigest()
    total = len(items)
    if cursor:
        try:
            decoded = json.loads(base64.urlsafe_b64decode(cursor.encode()))
            if decoded["filter"] != stamp:
                raise ValueError()
            anchor = decoded["anchor"]
            positions = [i for i, item in enumerate(items) if key(item) == anchor]
            if positions:
                items = items[positions[0] + 1 :]
            else:
                items = [
                    item
                    for item in items
                    if (key(item) < anchor if descending else key(item) > anchor)
                ]
        except (ValueError, KeyError, TypeError, UnicodeError):
            raise TaskError("invalid_cursor", "分页游标不合法") from None
    selected = items[:limit]
    next_cursor = None
    if len(items) > limit:
        next_cursor = base64.urlsafe_b64encode(
            encode({"filter": stamp, "anchor": key(selected[-1])}).encode()
        ).decode()
    return {
        "items": selected,
        "next_cursor": next_cursor,
        "total": total,
        "workspace_revision": revision,
    }


_DIRFD_OPEN = (
    hasattr(os, "O_DIRECTORY")
    and hasattr(os, "O_NOFOLLOW")
    and os.open in os.supports_dir_fd
)


def _is_link(info):
    reparse = getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0)
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & reparse
    )


def create_run_file(root: Path, directory: str, name: str):
    """Exclusively create one file inside an existing run directory."""
    if (
        directory not in {"inputs", "deliverables"}
        or not name
        or name in {".", ".."}
        or any(c in name for c in ("/", "\\", "\0"))
    ):
        raise ValueError("无效的工作区文件名")
    parent = root / directory
    if _DIRFD_OPEN:
        fd = os.open(parent, os.O_DIRECTORY | os.O_RDONLY | os.O_NOFOLLOW)
        try:
            file = os.open(name, os.O_EXCL | os.O_WRONLY | os.O_CREAT, 0o644, dir_fd=fd)
        finally:
            os.close(fd)
        return os.fdopen(file, "wb")
    # Windows has no dir_fd. Reject reparse points and alternate data streams.
    if _is_link(parent.lstat()) or parent.resolve() != root.resolve() / directory:
        raise OSError("目标目录不可为链接")
    if os.name == "nt" and ":" in name:
        raise ValueError("无效的工作区文件名")
    return (parent / name).open("xb")


def open_beneath(root, parts):
    """Open root/parts... read-only without following any link component."""

    if _DIRFD_OPEN:
        flags = os.O_RDONLY | os.O_NOFOLLOW
        descriptor = os.open(root, flags | os.O_DIRECTORY)
        try:
            for part in parts[:-1]:
                next_descriptor = os.open(
                    part, flags | os.O_DIRECTORY, dir_fd=descriptor
                )
                os.close(descriptor)
                descriptor = next_descriptor
            return os.open(parts[-1], flags | os.O_NONBLOCK, dir_fd=descriptor)
        finally:
            os.close(descriptor)
    current = Path(root)
    for index, part in enumerate(parts):
        current = current / part
        info = os.lstat(current)
        if _is_link(info):
            raise OSError(f"link component: {part}")
        if index < len(parts) - 1 and not stat.S_ISDIR(info.st_mode):
            raise NotADirectoryError(part)
    if stat.S_ISDIR(info.st_mode):
        raise IsADirectoryError(parts[-1])
    descriptor = os.open(current, os.O_RDONLY | getattr(os, "O_BINARY", 0))
    expected = os.path.normcase(os.path.join(os.path.realpath(root), *parts))
    if os.path.normcase(os.path.realpath(current)) != expected:
        os.close(descriptor)
        raise OSError("path changed while opening")
    return descriptor


def _interrupted(dispatch):
    return dispatch and (
        dispatch["state"] == "interrupted"
        or dispatch["state"] == "failed"
        and (dispatch.get("error") or {}).get("code") == "turn_interrupted"
    )


def _public_task(task):
    latest = task["latest_dispatch"]
    result = dict(task)
    if _interrupted(latest) and latest["state"] == "failed":
        result["latest_dispatch"] = {**latest, "state": "interrupted", "error": None}
    result.setdefault("parent_task_id", None)
    result.setdefault("swarm_id", None)
    result.setdefault("swarm_role", None)
    result.setdefault("branch_key", None)
    return result


class TaskService:
    def __init__(self, base):
        self.store = TaskStore(base)
        self.base = self.store.base

    def _task(self, conn, task_id):
        try:
            if str(uuid.UUID(task_id)) != task_id:
                raise ValueError
        except (ValueError, TypeError, AttributeError):
            raise TaskError("task_not_found", "任务不存在", 404) from None
        row = conn.execute(
            "SELECT document FROM tasks WHERE id=?", (task_id,)
        ).fetchone()
        if row is None:
            raise TaskError("task_not_found", "任务不存在", 404)
        return json.loads(row[0])

    def get(self, task_id):
        with self.store.transaction(write=False) as conn:
            return self._response(conn, self._task(conn, task_id))

    def _response(self, conn, task):
        public = _public_task(task)
        if public.get("swarm_id"):
            from jw.bot.swarm import enrich_task_detail

            public = enrich_task_detail(conn, public)
        return {
            "task": public,
            "workspace_revision": self.store.revision(conn),
        }

    def revision(self, since=0):
        if isinstance(since, bool) or not isinstance(since, int) or since < 0:
            raise TaskError("validation_error", "since 必须为非负整数")
        with self.store.transaction(write=False) as conn:
            revision = self.store.revision(conn)
        return {"revision": revision, "changed": revision != since}

    def list(self, filters, limit=50, cursor=None, *, exclude_research=False):
        fields(
            filters,
            ("status", "priority", "assignee_thread_id", "conversation_thread_id", "q"),
        )
        for name, options in (("status", STATUSES), ("priority", PRIORITIES)):
            if name in filters:
                for value in filters[name].split(","):
                    choice(value, options, name)
        query = text(filters.get("q", ""), "q", maximum=240).casefold()
        with self.store.transaction(write=False) as conn:
            items = [
                _public_task(json.loads(row[0]))
                for row in conn.execute("SELECT document FROM tasks")
            ]
            if exclude_research:
                items = [t for t in items if t["created_by"]["kind"] != "research"]
            for name in ("status", "priority"):
                if name in filters:
                    items = [t for t in items if t[name] in filters[name].split(",")]
            if "assignee_thread_id" in filters:
                assignee = filters["assignee_thread_id"]
                items = [
                    t
                    for t in items
                    if t["assigned_thread_id"]
                    == (None if assignee == "none" else assignee)
                ]
            if "conversation_thread_id" in filters:
                thread = text(
                    filters["conversation_thread_id"],
                    "conversation_thread_id",
                    required=True,
                    maximum=240,
                )
                binding = read_binding(thread, self.base)
                items = [
                    t
                    for t in items
                    if (
                        t["assigned_thread_id"] == thread
                        and t["status"] in OPEN_STATUSES
                    )
                    or (
                        binding
                        and t["swarm_role"] == "parent"
                        and t["created_by"]
                        == {
                            "kind": "research",
                            "thread_id": thread,
                            "project_id": binding.project_id,
                        }
                    )
                ]
            items = [
                t
                for t in items
                if query in f"{t['code']} {t['title']} {t['description']}".casefold()
            ]
            items.sort(key=lambda t: (t["updated_at"], t["id"]), reverse=True)
            result = page(
                items,
                limit,
                cursor,
                fingerprint=encode(filters),
                key=lambda t: [t["updated_at"], t["id"]],
                revision=self.store.revision(conn),
            )
            if any(item.get("swarm_id") for item in result["items"]):
                from jw.bot.swarm import enrich_task_summaries

                result["items"] = enrich_task_summaries(conn, result["items"])
            return result

    def records(self, task_id, kind, limit=50, cursor=None):
        if kind not in ("comments", "activity", "results"):
            raise TaskError("validation_error", "记录类型不合法")
        with self.store.transaction(write=False) as conn:
            self._task(conn, task_id)
            items = [
                json.loads(row[0])
                for row in conn.execute(
                    "SELECT document FROM records WHERE task_id=? AND kind=?",
                    (task_id, kind),
                )
            ]
            if kind == "activity":
                interrupted = {
                    row[0]
                    for row in conn.execute(
                        "SELECT id FROM dispatches WHERE task_id=? AND "
                        "(json_extract(document,'$.error.code')='turn_interrupted' OR "
                        "json_extract(document,'$.state')='interrupted')",
                        (task_id,),
                    )
                }
                for item in items:
                    data = item["data"]
                    if (
                        data.get("state") == "failed"
                        and data.get("dispatch_id") in interrupted
                    ):
                        data["state"] = "interrupted"
                items.sort(key=lambda item: item["seq"])
                record_key = lambda item: item["seq"]
            else:
                items.sort(key=lambda item: (item["created_at"], item["id"]))
                record_key = lambda item: [item["created_at"], item["id"]]
            return page(
                items,
                limit,
                cursor,
                fingerprint=f"{task_id}/{kind}",
                key=record_key,
                revision=self.store.revision(conn),
                descending=False,
            )

    def _record(self, conn, task_id, kind, record):
        conn.execute(
            "INSERT INTO records VALUES (?,?,?,?)",
            (task_id, kind, record.get("id", str(record.get("seq"))), encode(record)),
        )

    def _save(self, conn, task, event, actor, data):
        task["updated_at"] = now()
        task["revision"] += 1
        conn.execute(
            "UPDATE tasks SET document=? WHERE id=?", (encode(task), task["id"])
        )
        seq = (
            conn.execute(
                "SELECT count(*) FROM records WHERE task_id=? AND kind='activity'",
                (task["id"],),
            ).fetchone()[0]
            + 1
        )
        self._record(
            conn,
            task["id"],
            "activity",
            {
                "seq": seq,
                "type": event,
                "actor": actor,
                "data": data,
                "created_at": now(),
            },
        )
        self.store.next_value(conn, "revision")
        self._notify(conn, task, event, data)

    def _notify(self, conn, task, event, data):
        latest = task.get("latest_dispatch") or {}
        state = data.get("state")
        status = "blocked"
        feedback = ""
        if event == "completed":
            status = "completed"
            feedback = task["result"]["conclusion"] or "已提交任务产物。"
        elif event == "commented" and data.get("blocker"):
            feedback = data["blocker"]
        elif (
            event == "dispatch_updated"
            and data["dispatch_id"] == latest.get("id")
            and task["status"] in OPEN_STATUSES
        ):
            if state in {"failed", "interrupted", "unknown"}:
                feedback = (latest.get("error") or {}).get("message") or {
                    "interrupted": "本轮已中断，请确认是否重新派发。",
                    "unknown": "无法确认运行状态，请先检查会话。",
                    "failed": "派发失败，请检查配置后重试。",
                }[state]
            elif state != "running":
                return
        elif event not in {"dispatched", "canceled", "reopened"}:
            return
        previous = conn.execute(
            "SELECT id,document FROM records WHERE task_id=? AND kind='inbox' ORDER BY rowid DESC LIMIT 1",
            (task["id"],),
        ).fetchone()
        if previous:
            row = json.loads(previous["document"])
            if row["status"] == "blocked":
                if status == "blocked" and feedback:
                    return
                row["status"] = "resolved"
                conn.execute(
                    "UPDATE records SET document=? WHERE task_id=? AND kind='inbox' AND id=?",
                    (encode(row), task["id"], previous["id"]),
                )
        if feedback:
            self._record(
                conn,
                task["id"],
                "inbox",
                {
                    "id": f"task:{task['id']}:{task['revision']}",
                    "taskId": task["id"],
                    "jobName": f"{task['code']} · {task['title']}",
                    "status": status,
                    "completedAt": task["updated_at"],
                    "feedback": feedback[:500],
                },
            )

    def inbox_messages(self, limit):
        with self.store.transaction(write=False) as conn:
            rows = conn.execute(
                "SELECT document FROM records WHERE kind='inbox' ORDER BY rowid DESC LIMIT ?",
                (limit,),
            ).fetchall()
        messages = []
        for row in rows:
            message = json.loads(row["document"])
            messages.append(
                {
                    "runId": message.pop("id"),
                    "trigger": "task",
                    "jobId": None,
                    "jobArchived": False,
                    "startedAt": None,
                    "deliverables": [],
                    **message,
                }
            )
        return messages

    def _revision(self, task, body):
        expected = body.get("expected_revision")
        if isinstance(expected, bool) or not isinstance(expected, int) or expected < 1:
            raise TaskError("validation_error", "expected_revision 必须为正整数")
        if expected != task["revision"]:
            raise TaskError(
                "revision_conflict",
                "任务已被更新，请刷新后重试",
                409,
                expected_revision=expected,
                actual_revision=task["revision"],
            )

    def _replay(self, conn, scope, key, body):
        text(key, "Idempotency-Key", required=True, maximum=200)
        row = conn.execute(
            "SELECT hash,response FROM mutations WHERE scope=? AND key=?", (scope, key)
        ).fetchone()
        if row:
            if row["hash"] != hashlib.sha256(encode(body).encode()).hexdigest():
                raise TaskError("idempotency_conflict", "重试标识已用于另一请求", 409)
            return json.loads(row["response"])
        return None

    def replay(self, task_id, operation, body, key):
        with self.store.transaction(write=False) as conn:
            result = self._replay(conn, f"{task_id}/{operation}", key, body)
            if result is not None and operation == "dispatch":
                task = self._task(conn, task_id)
                row = conn.execute(
                    "SELECT document FROM dispatches WHERE id=?",
                    (result["dispatch"]["id"],),
                ).fetchone()
                return {
                    **self._response(conn, task),
                    "dispatch": self._public_dispatch(json.loads(row[0])),
                }
            return result

    def create(
        self,
        body,
        key,
        *,
        actor=None,
        parent_task_id=None,
        swarm_id=None,
        swarm_role=None,
        branch_key=None,
    ):
        fields(body, ("title", "description", "status", "priority"), ("title",))
        with self.store.transaction() as conn:
            replay = self._replay(conn, "create", key, body)
            if replay is not None:
                return replay
            task = {
                "id": new_id(),
                "code": f"TASK-{self.store.next_value(conn, 'sequence')}",
                "title": text(body["title"], "title", required=True, maximum=240),
                "description": text(body.get("description", ""), "description"),
                "status": choice(body.get("status", "todo"), OPEN_STATUSES, "status"),
                "priority": choice(
                    body.get("priority", "normal"), PRIORITIES, "priority"
                ),
                "revision": 0,
                "created_by": actor or USER,
                **(
                    {"project_id": actor["project_id"]}
                    if actor
                    and actor.get("kind") == "research"
                    and actor.get("project_id")
                    else {}
                ),
                "assigned_thread_id": None,
                "active_dispatch_id": None,
                "latest_dispatch": None,
                "result": None,
                "cancellation_reason": None,
                "comment_count": 0,
                "parent_task_id": parent_task_id,
                "swarm_id": swarm_id,
                "swarm_role": swarm_role,
                "branch_key": branch_key,
                "created_at": now(),
                "updated_at": now(),
                "completed_at": None,
                "canceled_at": None,
            }
            conn.execute(
                "INSERT INTO tasks VALUES (?,?,?)",
                (task["id"], task["code"], encode(task)),
            )
            self._save(conn, task, "created", actor or USER, {})
            response = self._response(conn, task)
            self._remember(conn, "create", key, body, response)
            return response

    def bind_task_to_swarm(
        self,
        task_id,
        *,
        swarm_id,
        swarm_role="parent",
        actor=None,
        status=None,
    ):
        """Attach an existing open task to a research swarm atomically."""
        with self.store.transaction() as conn:
            task = self._task(conn, task_id)
            if task["status"] not in OPEN_STATUSES:
                raise TaskError(
                    "invalid_transition", "请先重开任务，再发起研究集群", 409
                )
            if task.get("parent_task_id"):
                raise TaskError("validation_error", "不能从子分支任务再创建研究集群")
            existing_swarm = task.get("swarm_id")
            if existing_swarm and existing_swarm != swarm_id:
                row = conn.execute(
                    "SELECT status FROM bot_swarms WHERE id=?", (existing_swarm,)
                ).fetchone()
                if row is not None and row["status"] != "canceled":
                    raise TaskError(
                        "invalid_transition", "该任务已绑定其他活跃研究集群", 409
                    )
            changed = ["swarm_id", "swarm_role"]
            task["swarm_id"] = swarm_id
            task["swarm_role"] = swarm_role
            if (
                status
                and status in OPEN_STATUSES
                and task["status"] in ("backlog", "todo")
            ):
                task["status"] = status
                changed.append("status")
            self._save(
                conn,
                task,
                "updated",
                actor or USER,
                {"changed_fields": changed},
            )
            return self._response(conn, task)

    def transition_parent_status(
        self,
        task_id,
        new_status,
        *,
        expected_statuses,
        actor,
    ):
        """Safely transition a parent swarm task's open status (e.g. in_progress -> in_review)."""
        if new_status not in OPEN_STATUSES:
            raise TaskError("validation_error", "status 不合法")
        with self.store.transaction() as conn:
            task = self._task(conn, task_id)
            if task["status"] not in expected_statuses or task["status"] == new_status:
                return False
            task["status"] = new_status
            self._save(
                conn,
                task,
                "updated",
                actor,
                {"changed_fields": ["status"]},
            )
            return True

    def _remember(self, conn, scope, key, body, response):
        conn.execute(
            "INSERT INTO mutations VALUES (?,?,?,?)",
            (
                scope,
                key,
                hashlib.sha256(encode(body).encode()).hexdigest(),
                encode(response),
            ),
        )

    def _invalidate(self, conn, task, *, supersede=True):
        dispatch_id = task["active_dispatch_id"] or (task["latest_dispatch"] or {}).get(
            "id"
        )
        if dispatch_id and supersede:
            row = conn.execute(
                "SELECT document FROM dispatches WHERE id=?", (dispatch_id,)
            ).fetchone()
            dispatch = json.loads(row[0])
            if dispatch["state"] in UNSETTLED or dispatch["state"] == "interrupted":
                dispatch.update(state="superseded", updated_at=now())
                conn.execute(
                    "UPDATE dispatches SET document=? WHERE id=?",
                    (encode(dispatch), dispatch_id),
                )
                if (task["latest_dispatch"] or {}).get("id") == dispatch_id:
                    task["latest_dispatch"] = self._public_dispatch(dispatch)
        task["active_dispatch_id"] = None

    def update(self, task_id, body):
        fields(
            body,
            ("expected_revision", "title", "description", "status", "priority"),
            ("expected_revision",),
        )
        if len(body) < 2:
            raise TaskError("validation_error", "请提供修改字段")
        with self.store.transaction() as conn:
            task = self._task(conn, task_id)
            self._revision(task, body)
            patch = {}
            for name in ("title", "description"):
                if name in body:
                    patch[name] = text(
                        body[name],
                        name,
                        required=name == "title",
                        maximum=240 if name == "title" else 100000,
                    )
            if "priority" in body:
                patch["priority"] = choice(body["priority"], PRIORITIES, "priority")
            if "status" in body:
                patch["status"] = choice(body["status"], OPEN_STATUSES, "status")
                if task["status"] not in OPEN_STATUSES:
                    raise TaskError("invalid_transition", "请先重开任务", 409)
                if patch["status"] in ("todo", "backlog"):
                    self._invalidate(conn, task)
            task.update(patch)
            self._save(conn, task, "updated", USER, {"changed_fields": list(patch)})
            return self._response(conn, task)

    def _agent_dispatch(self, conn, task_id, context):
        dispatch_id = context.get("dispatch_id")
        row = conn.execute(
            "SELECT task_id,document FROM dispatches WHERE id=?", (dispatch_id,)
        ).fetchone()
        if row is None or row["task_id"] != task_id:
            raise TaskError("stale_dispatch", "本次派发已失效", 409)
        dispatch = json.loads(row["document"])
        binding = read_binding(dispatch["thread_id"], self.base)
        workspace = Path(context.get("workspace", "")).expanduser().resolve()
        if (
            binding is None
            or workspace != Path(binding.workspace)
            or workspace != Path(dispatch["workspace"]).resolve()
            or context.get("runtime", dispatch["runtime"]) != dispatch["runtime"]
            or context.get("thread_id") != dispatch["thread_id"]
        ):
            raise TaskError("workspace_mismatch", "任务会话工作区不匹配", 403)
        return dispatch

    @staticmethod
    def _agent_active(task, dispatch):
        if (
            task["active_dispatch_id"] != dispatch["id"]
            or dispatch["state"] in {"failed", "superseded"}
            or task["status"] not in OPEN_STATUSES
        ):
            raise TaskError("stale_dispatch", "本次派发已失效", 409)
        return {"kind": "agent", "thread_id": dispatch["thread_id"]}

    def agent_get(self, task_id, context):
        with self.store.transaction(write=False) as conn:
            task = self._task(conn, task_id)
            self._agent_active(task, self._agent_dispatch(conn, task_id, context))
            return self._response(conn, task)

    def active_tasks(self, thread_id):
        with self.store.transaction(write=False) as conn:
            rows = []
            for row in conn.execute("SELECT document FROM tasks"):
                task = json.loads(row[0])
                dispatch = task["latest_dispatch"]
                if (
                    task["status"] in OPEN_STATUSES
                    and task["active_dispatch_id"]
                    and dispatch
                    and dispatch["id"] == task["active_dispatch_id"]
                    and dispatch["state"] not in {"interrupted", "failed", "superseded"}
                    and dispatch["thread_id"] == thread_id
                ):
                    private = json.loads(
                        conn.execute(
                            "SELECT document FROM dispatches WHERE id=?",
                            (dispatch["id"],),
                        ).fetchone()[0]
                    )
                    rows.append(
                        {
                            "task_id": task["id"],
                            "code": task["code"],
                            "title": task["title"],
                            "status": task["status"],
                            "dispatch_id": dispatch["id"],
                            "dispatch_state": dispatch["state"],
                            "workspace": private["workspace"],
                        }
                    )
            return sorted(rows, key=lambda item: item["code"])

    def _wake_causality(self, conn, task_id, wake):
        """Refuse autonomous decision writes when the user changed the task
        after the events that woke the bot: a stale wake turn must never
        override a later user decision."""

        row = conn.execute(
            "SELECT document FROM records WHERE task_id=? AND kind='activity' "
            "AND rowid>? ORDER BY rowid",
            (task_id, wake["cursor_to"]),
        ).fetchall()
        for item in row:
            document = json.loads(item[0])
            if (document.get("actor") or {}).get("kind") == "user" or (
                document.get("type") == "dispatch_updated"
                and document["data"].get("state") == "interrupted"
            ):
                raise TaskError(
                    "user_override",
                    "任务在此唤醒之后有用户修改，请与用户确认后再操作",
                    409,
                )

    def mutate(
        self,
        task_id,
        operation,
        body,
        key,
        *,
        context=None,
        prepared=None,
        actor=None,
        wake=None,
    ):
        allowed = {
            "comments": ("body", "artifacts"),
            "complete": ("expected_revision", "conclusion", "artifacts"),
            "cancel": ("expected_revision", "reason"),
            "reopen": ("expected_revision",),
            "dispatch": DISPATCH_FIELDS,
        }
        if context is not None:
            allowed = {
                "comments": ("body", "artifacts", "blocked"),
                "complete": ("conclusion", "artifacts"),
            }
            if operation not in allowed:
                raise TaskError("validation_error", "Agent 不能执行此操作")
        fields(body, allowed[operation])
        artifact_dirs = []
        try:
            with self.store.transaction() as conn:
                scope = f"{task_id}/{operation}"
                dispatch = None
                if context is not None:
                    task = self._task(conn, task_id)
                    dispatch = self._agent_dispatch(conn, task_id, context)
                    scope = f"{scope}/agent/{dispatch['id']}"
                replay = self._replay(conn, scope, key, body)
                if replay is not None:
                    return replay
                task = self._task(conn, task_id)
                caller = dispatch and self._agent_active(task, dispatch)
                if dispatch and dispatch["state"] == "interrupted":
                    raise TaskError(
                        "dispatch_interrupted", "本轮已中断，请在重跑确认后写入", 409
                    )
                actor = caller or actor or USER
                if operation != "comments" and context is None:
                    self._revision(task, body)
                if (
                    operation != "comments"
                    and operation != "reopen"
                    and task["status"] not in OPEN_STATUSES
                ):
                    raise TaskError("invalid_transition", "请先重开任务", 409)
                if wake is not None and operation in ("dispatch", "complete", "cancel"):
                    self._wake_causality(conn, task_id, wake)
                    if _interrupted(task["latest_dispatch"]):
                        raise TaskError(
                            "user_confirmation_required",
                            "本轮已中断，请等待用户确认",
                            409,
                        )
                    if operation == "dispatch":
                        raise TaskError(
                            "user_confirmation_required", "任务通知不能启动派发。", 409
                        )
                data = {}
                extra = {}
                event = {
                    "comments": "commented",
                    "complete": "completed",
                    "cancel": "canceled",
                    "reopen": "reopened",
                    "dispatch": "dispatched",
                }[operation]
                if operation in ("comments", "complete"):
                    name = "body" if operation == "comments" else "conclusion"
                    content = text(body.get(name, ""), name)
                    inputs = body.get("artifacts", [])
                    required = {}
                    if operation == "complete" and actor["kind"] in {"agent", "bot"}:
                        from jw.codex_runtime.research_jobs import completion_files

                        try:
                            required = completion_files(task.get("active_dispatch_id"))
                        except ValueError as exc:
                            raise TaskError("research_pending", str(exc), 409) from exc
                        if required and isinstance(inputs, list):
                            inputs = list(inputs)
                            for path, (_, owner) in required.items():
                                if not any(
                                    isinstance(a, dict)
                                    and a.get("path") == path
                                    and a.get("thread_id", owner) == owner
                                    for a in inputs
                                ):
                                    item = {"path": path}
                                    if actor["kind"] == "bot":
                                        item["thread_id"] = owner
                                    inputs.append(item)
                    if not isinstance(inputs, list) or len(inputs) > 50:
                        raise TaskError(
                            "validation_error", "artifacts 必须为最多 50 项的数组"
                        )
                    if (
                        operation == "complete"
                        and not content
                        and not (
                            (actor.get("kind") != "user" or context is not None)
                            and inputs
                        )
                    ):
                        raise TaskError(
                            "completion_required", "请提供完成结论或有效产物", 409
                        )
                    if operation == "comments" and not content and not inputs:
                        raise TaskError("validation_error", "评论需要正文或文件")
                    artifacts = [
                        self._artifact(conn, task_id, item, actor, artifact_dirs)
                        for item in inputs
                    ]
                    if required and any(
                        not any(
                            a["thread_id"] == owner
                            and a["path"] == path
                            and a["sha256"] == sha
                            for a in artifacts
                        )
                        for path, (sha, owner) in required.items()
                    ):
                        raise TaskError(
                            "research_changed", "对照原件发生变化，需重新核对", 409
                        )
                    record = {
                        "id": new_id(),
                        name: content,
                        "artifacts": artifacts,
                        "author": actor,
                        "created_at": now(),
                    }
                    if operation == "comments":
                        if "blocked" in body and not isinstance(body["blocked"], bool):
                            raise TaskError("validation_error", "blocked 必须为布尔值")
                        if body.get("blocked"):
                            if not content:
                                raise TaskError("validation_error", "请说明阻塞原因")
                            data["blocker"] = content[:500]
                        self._record(conn, task_id, "comments", record)
                        task["comment_count"] += 1
                        extra["comment"] = record
                        data["comment_id"] = record["id"]
                    else:
                        record["dispatch_id"] = (
                            context["dispatch_id"] if context else None
                        )
                        self._record(conn, task_id, "results", record)
                        self._invalidate(conn, task, supersede=context is None)
                        task.update(status="done", result=record, completed_at=now())
                        data["result_id"] = record["id"]
                elif operation == "cancel":
                    reason = text(body.get("reason", ""), "reason")
                    if not reason:
                        raise TaskError(
                            "cancellation_reason_required", "请提供取消原因", 409
                        )
                    self._invalidate(conn, task)
                    task.update(
                        status="canceled", cancellation_reason=reason, canceled_at=now()
                    )
                    data["reason"] = reason
                elif operation == "reopen":
                    if task["status"] in OPEN_STATUSES:
                        raise TaskError("invalid_transition", "仅终态任务可重开", 409)
                    self._invalidate(conn, task)
                    task.update(
                        status="todo",
                        result=None,
                        cancellation_reason=None,
                        completed_at=None,
                        canceled_at=None,
                    )
                elif operation == "dispatch":
                    if prepared is None:
                        raise TaskError("runtime_unavailable", "派发尚未准备", 503)
                    latest = task["latest_dispatch"]
                    if latest and latest["state"] in UNSETTLED:
                        raise TaskError("dispatch_active", "任务已有未决派发", 409)
                    for row in conn.execute("SELECT document FROM dispatches"):
                        other = json.loads(row[0])
                        if (
                            other["thread_id"] == prepared["thread_id"]
                            and other["state"] in UNSETTLED
                        ):
                            raise TaskError("thread_busy", "会话正在处理任务", 409)
                    self._invalidate(conn, task)
                    dispatch = {
                        **prepared,
                        "id": new_id(),
                        "task_id": task_id,
                        "state": "pending",
                        "run_id": None,
                        "error": None,
                        "created_at": now(),
                        "updated_at": now(),
                    }
                    dispatch["prompt"] = dispatch_prompt(
                        task,
                        dispatch,
                        text(
                            body.get("instructions", ""), "instructions", maximum=10000
                        ),
                    )
                    conn.execute(
                        "INSERT INTO dispatches VALUES (?,?,?)",
                        (dispatch["id"], task_id, encode(dispatch)),
                    )
                    public = self._public_dispatch(dispatch)
                    task.update(
                        status="in_progress",
                        assigned_thread_id=dispatch["thread_id"],
                        active_dispatch_id=dispatch["id"],
                        latest_dispatch=public,
                    )
                    extra["dispatch"] = public
                    data["dispatch_id"] = dispatch["id"]
                self._save(conn, task, event, actor, data)
                if operation in ("cancel", "reopen") and task.get("swarm_id"):
                    from jw.bot.swarm import sync_swarm_from_task_mutation

                    sync_swarm_from_task_mutation(
                        conn,
                        self,
                        task,
                        operation,
                        actor,
                        reason=data.get("reason", ""),
                    )
                response = {**self._response(conn, task), **extra}
                self._remember(conn, scope, key, body, response)
                return response
        except BaseException:
            for directory in artifact_dirs:
                shutil.rmtree(directory, ignore_errors=True)
            raise

    def _artifact(self, conn, task_id, item, actor, artifact_dirs):
        if actor["kind"] == "agent":
            fields(item, ("path", "label"), ("path",))
            thread_id = actor["thread_id"]
        else:
            fields(item, ("thread_id", "path", "label"), ("thread_id", "path"))
            thread_id = text(item["thread_id"], "thread_id", required=True, maximum=240)
        binding = read_binding(thread_id, self.base)
        if binding is None:
            raise TaskError("thread_not_found", "会话工作区不存在", 404)
        relative = text(item["path"], "path", required=True, maximum=4096)
        parts = relative.split("/")
        if (
            relative.startswith("/")
            or "\\" in relative
            or any(p in ("", ".", "..") for p in parts)
        ):
            raise TaskError("artifact_path_invalid", "文件路径不合法", 403)
        source_fd = None
        artifact_id = new_id()
        target_dir = self.store.root / "artifacts" / artifact_id
        try:
            workspace_parts = Path(binding.workspace).relative_to(self.base).parts
            source_fd = open_beneath(self.base, (*workspace_parts, *parts))
            if not stat.S_ISREG(os.fstat(source_fd).st_mode):
                raise TaskError("artifact_not_file", "产物必须是常规文件", 422)
            target_dir.mkdir(parents=True)
            artifact_dirs.append(target_dir)
            digest = hashlib.sha256()
            size = 0
            with (
                os.fdopen(source_fd, "rb") as source,
                (target_dir / "content").open("wb") as target,
            ):
                source_fd = None
                for chunk in iter(lambda: source.read(1024 * 1024), b""):
                    target.write(chunk)
                    digest.update(chunk)
                    size += len(chunk)

            artifact = {
                "id": artifact_id,
                "label": text(
                    item.get("label", parts[-1]), "label", required=True, maximum=240
                ),
                "filename": parts[-1],
                "media_type": media_type(parts[-1]),
                "size_bytes": size,
                "sha256": digest.hexdigest(),
                "thread_id": thread_id,
                "workspace_path": binding.workspace_path,
                "path": relative,
                "download_path": f"/api/tasks/{task_id}/artifacts/{artifact_id}",
            }
            self._record(conn, task_id, "artifacts", artifact)
            return artifact
        except FileNotFoundError:
            raise TaskError("artifact_missing", "产物文件不存在", 422) from None
        except IsADirectoryError:
            raise TaskError("artifact_not_file", "产物必须是常规文件", 422) from None
        except OSError:
            raise TaskError(
                "artifact_path_invalid", "文件路径无法安全读取", 403
            ) from None
        finally:
            if source_fd is not None:
                os.close(source_fd)

    def artifact(self, task_id, artifact_id):
        with self.store.transaction(write=False) as conn:
            self._task(conn, task_id)
            row = conn.execute(
                "SELECT document FROM records WHERE task_id=? AND kind='artifacts' AND id=?",
                (task_id, artifact_id),
            ).fetchone()
            if row is None:
                raise TaskError("artifact_not_found", "产物不存在", 404)
            artifact = json.loads(row[0])
        try:
            content = open_beneath(
                self.store.root, ("artifacts", artifact_id, "content")
            )
        except (FileNotFoundError, NotADirectoryError):
            raise TaskError("artifact_not_found", "产物快照不存在", 404) from None
        if not stat.S_ISREG(os.fstat(content).st_mode):
            os.close(content)
            raise TaskError("artifact_not_found", "产物快照不存在", 404)
        artifact["media_type"] = media_type(artifact["filename"])
        return artifact, os.fdopen(content, "rb")

    @staticmethod
    def _public_dispatch(dispatch):
        if _interrupted(dispatch):
            dispatch = {**dispatch, "state": "interrupted", "error": None}
        return {
            key: dispatch[key]
            for key in (
                "id",
                "thread_id",
                "runtime",
                "workspace_path",
                "state",
                "run_id",
                "error",
                "created_at",
                "updated_at",
                "model",
                "model_provider",
            )
            if key in dispatch
        }

    def dispatches(self):
        with self.store.transaction(write=False) as conn:
            return [
                json.loads(row[0])
                for row in conn.execute("SELECT document FROM dispatches")
            ]

    def dispatch_update(
        self,
        dispatch_id,
        state,
        *,
        expected=None,
        expected_run_id=...,
        run_id=None,
        error=None,
    ):
        with self.store.transaction() as conn:
            row = conn.execute(
                "SELECT task_id,document FROM dispatches WHERE id=?", (dispatch_id,)
            ).fetchone()
            if row is None:
                return False
            dispatch = json.loads(row["document"])
            if dispatch["state"] == "superseded" or (
                expected and dispatch["state"] not in expected
            ):
                return False
            if expected_run_id is not ... and dispatch["run_id"] != expected_run_id:
                return False
            task = self._task(conn, row["task_id"])
            if dispatch["state"] in {"interrupted", "failed"} and (
                task["active_dispatch_id"] != dispatch_id
                or task["status"] not in OPEN_STATUSES
            ):
                return False
            if (
                dispatch["state"] == state
                and dispatch["error"] == error
                and (not run_id or dispatch["run_id"] == run_id)
            ):
                return False
            dispatch.update(state=state, updated_at=now(), error=error)
            if run_id:
                dispatch["run_id"] = run_id
            conn.execute(
                "UPDATE dispatches SET document=? WHERE id=?",
                (encode(dispatch), dispatch_id),
            )
            if (task["latest_dispatch"] or {}).get("id") == dispatch_id:
                task["latest_dispatch"] = self._public_dispatch(dispatch)
                if (
                    state == "failed"
                    and (error or not dispatch["run_id"])
                    and task["active_dispatch_id"] == dispatch_id
                ):
                    task["active_dispatch_id"] = None
                    if task["status"] == "in_progress":
                        task["status"] = "todo"
            self._save(
                conn,
                task,
                "dispatch_updated",
                SYSTEM,
                {"dispatch_id": dispatch_id, "state": state},
            )
            return True


def dispatch_prompt(task, dispatch, instructions):
    context = {
        "task_id": task["id"],
        "code": task["code"],
        "dispatch_id": dispatch["id"],
        "workspace": dispatch["workspace"],
        "title": task["title"],
        "description": task["description"],
        "instructions": instructions,
    }
    if dispatch.get("project_context_digest"):
        context["project_context_digest"] = dispatch["project_context_digest"]
        context["project_id"] = dispatch["project_id"]
    if "network" in dispatch:
        context["network"] = dispatch["network"]
    if dispatch.get("uploads"):
        context["inputs"] = [item["path"] for item in dispatch["uploads"]]
    return (
        "请处理以下任务，并把进度和最终结果写回任务卡片。\n\n任务上下文 JSON\n"
        + json.dumps(context, ensure_ascii=False, indent=2)
        + "\n\n请先调用 jw_task_get 读取最新任务。需要汇报进度时调用 jw_task_comment。\n"
        "若后台实验或独立复核仍待处理，先用评论汇报进度，等待后台跟进；收到结果后用 jw_research_results 核对结果与限制。\n"
        "完成后必须调用 jw_task_complete，提交非空 conclusion 或至少一个工作目录中的文件产物。\n"
        "文件使用相对工作目录的路径。工具成功后，再在会话中回复结论和产物。\n"
        "若受阻且需要用户处理，请调用 jw_task_comment，设置 blocked=true，在 body 中说明原因和需要用户做什么；普通进度不要标记阻塞。每次写入使用新的 mutation_id，重试同一次写入复用该 ID。\n"
        "若工具返回 stale_dispatch，请停止执行、下载与写入，并说明本次派发已失效。"
    )
