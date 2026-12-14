import asyncio
import json
import sqlite3
import sys
import uuid
from pathlib import Path

import pytest
from starlette.applications import Starlette
from starlette.testclient import TestClient

from jw.langgraph_dev import tasks_api
from jw.tasks.agent_tools import active_task_context, run_task_tool
from jw.tasks.dispatch import Dispatcher, RuntimeAdapter
from jw.tasks.service import TaskError, TaskService
from jw.workspaces import ensure_thread_workspace


def key():
    return str(uuid.uuid4())


@pytest.fixture
def base(tmp_path):
    root = tmp_path / "base"
    root.mkdir()
    return root


@pytest.fixture
def service(base):
    return TaskService(base)


@pytest.fixture
def thread(base):
    thread_id = str(uuid.uuid4())
    binding = ensure_thread_workspace(thread_id, base)
    Path(binding.workspace, "deliverables").mkdir(exist_ok=True)
    return binding


def prepared(binding, runtime="codex", new_thread=False):
    return {
        "thread_id": binding.thread_id,
        "runtime": runtime,
        "workspace_path": binding.workspace_path,
        "workspace": str(binding.workspace),
        "project_id": binding.project_id,
        "new_thread": new_thread,
        "title": "TASK title",
    }


def create(service, title="Investigate"):
    return service.create({"title": title}, key())["task"]


def dispatch(service, task, binding, runtime="codex"):
    body = {
        "expected_revision": task["revision"],
        "target": {"kind": "existing", "thread_id": binding.thread_id},
    }
    return service.mutate(
        task["id"], "dispatch", body, key(), prepared=prepared(binding, runtime)
    )


def agent(service, operation, task_id, dispatch_id, binding, mutation_id=None, **args):
    return run_task_tool(
        operation,
        {
            "task_id": task_id,
            "dispatch_id": dispatch_id,
            "workspace": str(binding.workspace),
            "mutation_id": mutation_id or key(),
            **args,
        },
        runtime="codex",
        thread_id=binding.thread_id,
    )


def code(callable_, *args, **kwargs):
    with pytest.raises(TaskError) as caught:
        callable_(*args, **kwargs)
    return caught.value.code


def test_create_update_list_and_revisions(service):
    first = create(service, "alpha")
    second = create(service, "beta")
    assert first["code"] == "TASK-1" and first["revision"] == 1
    assert first["status"] == "todo" and first["priority"] == "normal"

    updated = service.update(
        first["id"], {"expected_revision": 1, "priority": "high", "status": "backlog"}
    )["task"]
    assert updated["revision"] == 2
    assert (
        code(service.update, first["id"], {"expected_revision": 1, "title": "x"})
        == "revision_conflict"
    )
    assert (
        code(service.update, first["id"], {"expected_revision": 2, "status": "done"})
        == "validation_error"
    )
    assert code(service.create, {"title": "x", "labels": []}, key()) == (
        "validation_error"
    )
    assert code(service.create, {"title": None}, key()) == "validation_error"

    page = service.list({}, limit=1)
    assert [item["id"] for item in page["items"]] == [first["id"]]
    assert page["total"] == 2 and page["workspace_revision"] == 3
    rest = service.list({}, limit=1, cursor=page["next_cursor"])
    assert [item["id"] for item in rest["items"]] == [second["id"]]
    assert rest["next_cursor"] is None
    assert code(service.list, {"q": "a"}, 1, page["next_cursor"]) == "invalid_cursor"
    assert [t["id"] for t in service.list({"priority": "high"})["items"]] == [
        first["id"]
    ]
    assert [t["id"] for t in service.list({"q": "BET"})["items"]] == [second["id"]]
    assert service.revision(3) == {"revision": 3, "changed": False}


def test_idempotent_create_replays_and_rejects_different_body(service):
    idem = key()
    one = service.create({"title": "same"}, idem)
    assert service.create({"title": "same"}, idem) == one
    assert code(service.create, {"title": "other"}, idem) == "idempotency_conflict"
    assert service.list({})["total"] == 1


def test_user_completion_cancel_reopen_preserve_history(service):
    task = create(service)
    assert (
        code(
            service.mutate,
            task["id"],
            "complete",
            {"expected_revision": 1, "conclusion": "  "},
            key(),
        )
        == "completion_required"
    )
    done = service.mutate(
        task["id"], "complete", {"expected_revision": 1, "conclusion": "ok"}, key()
    )["task"]
    assert done["status"] == "done" and done["result"]["conclusion"] == "ok"
    assert done["result"]["author"]["kind"] == "user"
    assert (
        code(
            service.mutate,
            task["id"],
            "cancel",
            {"expected_revision": 2, "reason": "x"},
            key(),
        )
        == "invalid_transition"
    )
    comment = service.mutate(task["id"], "comments", {"body": "after done"}, key())
    assert comment["task"]["comment_count"] == 1

    reopened = service.mutate(task["id"], "reopen", {"expected_revision": 3}, key())[
        "task"
    ]
    assert reopened["status"] == "todo" and reopened["result"] is None
    assert (
        code(
            service.mutate,
            task["id"],
            "cancel",
            {"expected_revision": 4, "reason": " "},
            key(),
        )
        == "cancellation_reason_required"
    )
    canceled = service.mutate(
        task["id"], "cancel", {"expected_revision": 4, "reason": "dup"}, key()
    )["task"]
    assert canceled["status"] == "canceled" and canceled["cancellation_reason"] == "dup"
    assert service.records(task["id"], "results")["total"] == 1
    activity = service.records(task["id"], "activity")["items"]
    assert [item["type"] for item in activity] == [
        "created",
        "completed",
        "commented",
        "reopened",
        "canceled",
    ]
    assert [item["seq"] for item in activity] == [1, 2, 3, 4, 5]


def test_database_rejects_done_without_result(service):
    task = create(service)
    with sqlite3.connect(service.store.path) as conn:
        for result in (None, {"conclusion": " ", "artifacts": []}, {"artifacts": 3}):
            document = {**task, "status": "done", "result": result}
            with pytest.raises(sqlite3.IntegrityError):
                conn.execute(
                    "UPDATE tasks SET document=? WHERE id=?",
                    (json.dumps(document), task["id"]),
                )
        document = {**task, "status": "done"}
        document.pop("result")
        with pytest.raises(sqlite3.IntegrityError):
            conn.execute(
                "UPDATE tasks SET document=? WHERE id=?",
                (json.dumps(document), task["id"]),
            )


@pytest.mark.parametrize("dirfd", [True, False])
def test_artifact_snapshots_are_immutable_and_paths_are_safe(
    service, thread, tmp_path, monkeypatch, dirfd
):
    from jw.tasks import service as task_service

    if dirfd and not task_service._DIRFD_OPEN:
        pytest.skip("descriptor-relative open is unavailable on this platform")
    monkeypatch.setattr(task_service, "_DIRFD_OPEN", dirfd)
    workspace = Path(thread.workspace)
    source = workspace / "deliverables" / "report.md"
    source.write_text("v1", encoding="utf-8")
    task = create(service)

    def comment(path):
        item = {"thread_id": thread.thread_id, "path": path}
        return service.mutate(task["id"], "comments", {"artifacts": [item]}, key())

    artifact = comment("deliverables/report.md")["comment"]["artifacts"][0]
    assert artifact["size_bytes"] == 2 and artifact["label"] == "report.md"
    source.write_text("changed", encoding="utf-8")
    source.unlink()
    info, handle = service.artifact(task["id"], artifact["id"])
    with handle:
        assert handle.read() == b"v1"
    assert (
        info["download_path"] == f"/api/tasks/{task['id']}/artifacts/{artifact['id']}"
    )

    outside = tmp_path / "secret.txt"
    outside.write_text("secret", encoding="utf-8")
    (workspace / "deliverables" / "real.txt").write_text("x", encoding="utf-8")
    cases = [
        ("../secret.txt", "artifact_path_invalid"),
        ("/etc/passwd", "artifact_path_invalid"),
        ("deliverables\\report.md", "artifact_path_invalid"),
        ("deliverables//report.md", "artifact_path_invalid"),
        ("deliverables", "artifact_not_file"),
        ("deliverables/missing.md", "artifact_missing"),
        ("deliverables/real.txt/x", "artifact_path_invalid"),
    ]
    try:
        (workspace / "deliverables" / "link.txt").symlink_to(outside)
        (workspace / "linked").symlink_to(
            workspace / "deliverables", target_is_directory=True
        )
    except OSError:
        if sys.platform != "win32":
            raise
    else:
        cases += [
            ("deliverables/link.txt", "artifact_path_invalid"),
            ("linked/real.txt", "artifact_path_invalid"),
        ]
    revision = service.get(task["id"])["task"]["revision"]
    for path, expected in cases:
        assert code(comment, path) == expected, path
    assert service.get(task["id"])["task"]["revision"] == revision
    assert len(list((service.store.root / "artifacts").iterdir())) == 1
    assert code(service.artifact, task["id"], str(uuid.uuid4())) == "artifact_not_found"


def test_agent_tools_scope_replay_and_stale_dispatch(service, thread):
    workspace = Path(thread.workspace)
    (workspace / "deliverables" / "out.csv").write_text("a,b\n", encoding="utf-8")
    task = create(service)
    result = dispatch(service, task, thread)
    dispatch_id = result["dispatch"]["id"]
    assert result["task"]["status"] == "in_progress"
    assert result["task"]["assigned_thread_id"] == thread.thread_id

    got = agent(service, "get", task["id"], dispatch_id, thread)
    assert got["task"]["id"] == task["id"]
    other = ensure_thread_workspace(str(uuid.uuid4()), service.base)
    assert (
        agent(service, "get", task["id"], dispatch_id, other)["error"]["code"]
        == "workspace_mismatch"
    )
    wrong_thread = run_task_tool(
        "get",
        {
            "task_id": task["id"],
            "dispatch_id": dispatch_id,
            "workspace": str(workspace),
        },
        runtime="codex",
        thread_id=other.thread_id,
    )
    assert wrong_thread["error"]["code"] == "workspace_mismatch"
    wrong_runtime = run_task_tool(
        "get",
        {
            "task_id": task["id"],
            "dispatch_id": dispatch_id,
            "workspace": str(workspace),
        },
        runtime="langgraph",
    )
    assert wrong_runtime["error"]["code"] == "workspace_mismatch"
    smuggled = agent(
        service,
        "comment",
        task["id"],
        dispatch_id,
        thread,
        artifacts=[{"thread_id": other.thread_id, "path": "task.json"}],
    )
    assert smuggled["error"]["code"] == "validation_error"
    assert (
        agent(service, "complete", task["id"], dispatch_id, thread, mutation_id="x")[
            "error"
        ]["code"]
        == "validation_error"
    )
    assert (
        agent(service, "complete", task["id"], dispatch_id, thread)["error"]["code"]
        == "completion_required"
    )

    context = active_task_context(service.base, thread.thread_id)
    listed = json.loads(context.splitlines()[-1].removeprefix("- "))
    assert listed["dispatch_id"] == dispatch_id
    assert listed["workspace"] == str(workspace)

    mutation_id = key()
    done = agent(
        service,
        "complete",
        task["id"],
        dispatch_id,
        thread,
        mutation_id=mutation_id,
        artifacts=[{"path": "deliverables/out.csv", "label": "table"}],
    )
    assert done["task"]["status"] == "done"
    assert done["task"]["result"]["conclusion"] == ""
    assert done["task"]["result"]["dispatch_id"] == dispatch_id
    assert done["task"]["result"]["author"] == {
        "kind": "agent",
        "thread_id": thread.thread_id,
    }
    assert active_task_context(service.base, thread.thread_id) == ""

    service.mutate(task["id"], "reopen", {"expected_revision": 3}, key())
    replay = agent(
        service,
        "complete",
        task["id"],
        dispatch_id,
        thread,
        mutation_id=mutation_id,
        artifacts=[{"path": "deliverables/out.csv", "label": "table"}],
    )
    assert replay == done
    stale = agent(service, "comment", task["id"], dispatch_id, thread, body="late")
    assert stale["error"]["code"] == "stale_dispatch"
    assert service.get(task["id"])["task"]["status"] == "todo"


def test_manual_status_change_and_redispatch_invalidate_old_worker(service, thread):
    task = create(service)
    first = dispatch(service, task, thread)
    assert code(dispatch, service, first["task"], thread) == "dispatch_active"
    moved = service.update(task["id"], {"expected_revision": 2, "status": "todo"})
    assert moved["task"]["active_dispatch_id"] is None
    assert moved["task"]["latest_dispatch"]["state"] == "superseded"
    stale = agent(
        service, "comment", task["id"], first["dispatch"]["id"], thread, body="x"
    )
    assert stale["error"]["code"] == "stale_dispatch"
    second = dispatch(service, moved["task"], thread)
    assert second["dispatch"]["id"] != first["dispatch"]["id"]


@pytest.mark.parametrize("operation", ["get", "comment", "complete"])
def test_agent_tools_reject_missing_caller_identity(service, thread, operation):
    task = create(service)
    result = dispatch(service, task, thread)
    response = run_task_tool(
        operation,
        {
            "task_id": task["id"],
            "dispatch_id": result["dispatch"]["id"],
            "workspace": str(thread.workspace),
            "mutation_id": key(),
            "body": "progress",
            "conclusion": "finished",
        },
        runtime="codex",
    )
    assert response["error"]["code"] == "workspace_mismatch"
    assert service.get(task["id"])["task"] == result["task"]


class FakeAdapter:
    def __init__(self, binding, start=None, status=("running", None)):
        self.binding = binding
        self._start = start
        self._status = status
        self.started = []

    async def prepare(self, target, task):
        if target.get("thread_id") == "missing":
            raise TaskError("thread_not_found", "missing", 404)
        return prepared(self.binding)

    async def start(self, dispatch):
        self.started.append(dispatch["id"])
        if self._start:
            return await self._start(dispatch)
        return "run-1"

    async def status(self, dispatch):
        return self._status[0], self._status[1] or dispatch["run_id"]

    async def conversations(self):
        return [
            {
                "thread_id": self.binding.thread_id,
                "title": "chat",
                "runtime": "codex",
                "status": "idle",
                "workspace_path": self.binding.workspace_path,
                "updated_at": "2026-12-09T00:00:00Z",
                "dispatchable": True,
                "unavailable_reason": None,
            }
        ]


async def test_dispatcher_launch_and_reconcile(service, thread):
    adapter = FakeAdapter(thread, status=("finished", None))
    dispatcher = Dispatcher(service, adapter)
    task = create(service)
    body = {
        "expected_revision": 1,
        "target": {"kind": "existing", "thread_id": thread.thread_id},
    }
    idem = key()
    result = await dispatcher.dispatch(task["id"], body, idem)
    assert result["dispatch"]["state"] == "pending"
    private = service.dispatches()[0]
    await asyncio.gather(dispatcher.launch(private), dispatcher.launch(private))
    assert adapter.started == [private["id"]]
    latest = service.get(task["id"])["task"]["latest_dispatch"]
    assert latest["state"] == "running" and latest["run_id"] == "run-1"
    again = await dispatcher.dispatch(task["id"], body, idem)
    assert again["dispatch"]["state"] == "running"
    await dispatcher.reconcile()
    current = service.get(task["id"])["task"]
    assert current["latest_dispatch"]["state"] == "finished"
    assert current["status"] == "in_progress"


async def test_dispatcher_failures_are_definite_or_unknown(service, thread):
    async def unknown(_):
        raise RuntimeError("socket closed")

    async def busy(_):
        raise TaskError("thread_busy", "busy", 409)

    for start, state in ((unknown, "unknown"), (busy, "failed")):
        dispatcher = Dispatcher(service, FakeAdapter(thread, start=start))
        task = create(service)
        body = {"expected_revision": 1, "target": {"kind": "existing"}}
        result = await dispatcher.dispatch(task["id"], body, key())
        private = next(
            d for d in service.dispatches() if d["id"] == result["dispatch"]["id"]
        )
        await dispatcher.launch(private)
        latest = service.get(task["id"])["task"]["latest_dispatch"]
        assert latest["state"] == state and latest["error"] is not None
        revision = service.get(task["id"])["task"]["revision"]
        service.mutate(
            task["id"],
            "cancel",
            {"expected_revision": revision, "reason": "done"},
            key(),
        )

    missing = Dispatcher(service, FakeAdapter(thread))
    task = create(service)
    with pytest.raises(TaskError) as caught:
        await missing.dispatch(
            task["id"],
            {
                "expected_revision": 1,
                "target": {"kind": "existing", "thread_id": "missing"},
            },
            key(),
        )
    assert caught.value.code == "thread_not_found"
    assert service.get(task["id"])["task"]["revision"] == 1


async def test_cancel_during_start_keeps_human_decision(service, thread):
    gate = asyncio.Event()
    started = asyncio.Event()

    async def slow(_):
        started.set()
        await gate.wait()
        return "run-9"

    dispatcher = Dispatcher(service, FakeAdapter(thread, start=slow))
    task = create(service)
    await dispatcher.dispatch(
        task["id"], {"expected_revision": 1, "target": {"kind": "existing"}}, key()
    )
    private = service.dispatches()[0]
    launch = asyncio.create_task(dispatcher.launch(private))
    await asyncio.wait_for(started.wait(), 5)
    assert service.get(task["id"])["task"]["latest_dispatch"]["state"] == "starting"
    service.mutate(
        task["id"],
        "cancel",
        {
            "expected_revision": service.get(task["id"])["task"]["revision"],
            "reason": "stop",
        },
        key(),
    )
    gate.set()
    await launch
    final = service.get(task["id"])["task"]
    assert final["status"] == "canceled"
    assert final["latest_dispatch"]["state"] == "superseded"


@pytest.fixture
def client(service, thread, monkeypatch):
    dispatcher = Dispatcher(service, FakeAdapter(thread))

    async def get_dispatcher():
        return dispatcher

    monkeypatch.setattr(tasks_api, "get_dispatcher", get_dispatcher)
    return TestClient(Starlette(routes=tasks_api.TASK_ROUTES))


def test_http_contract(client, thread):
    headers = {"Idempotency-Key": key()}
    missing_key = client.post("/api/tasks", json={"title": "x"})
    assert missing_key.status_code == 400
    error = missing_key.json()["error"]
    assert error["code"] == "idempotency_key_required"
    assert set(error) == {"code", "message", "details", "request_id"}
    assert (
        client.post("/api/tasks", content=b"{", headers=headers).json()["error"]["code"]
        == "invalid_json"
    )

    created = client.post("/api/tasks", json={"title": "x"}, headers=headers)
    assert created.status_code == 201
    assert created.headers["cache-control"] == "no-store"
    task = created.json()["task"]
    assert client.get("/api/tasks?bogus=1").json()["error"]["code"] == (
        "validation_error"
    )
    assert client.get("/api/tasks/not-a-task").status_code == 404
    assert client.get("/api/tasks/changes?since=0").json() == {
        "revision": 1,
        "changed": True,
    }
    conversations = client.get("/api/tasks/conversations").json()
    assert conversations["items"][0]["thread_id"] == thread.thread_id

    Path(thread.workspace, "deliverables", "a.txt").write_bytes(b"hello")
    comment = client.post(
        f"/api/tasks/{task['id']}/comments",
        json={
            "artifacts": [{"thread_id": thread.thread_id, "path": "deliverables/a.txt"}]
        },
        headers={"Idempotency-Key": key()},
    )
    assert comment.status_code == 201
    artifact = comment.json()["comment"]["artifacts"][0]
    download = client.get(artifact["download_path"])
    assert download.status_code == 200 and download.content == b"hello"
    assert download.headers["content-disposition"].startswith("attachment;")
    assert download.headers["x-content-type-options"] == "nosniff"

    Path(thread.workspace, "deliverables", "report.md").write_text(
        "# report", encoding="utf-8"
    )
    markdown = client.post(
        f"/api/tasks/{task['id']}/comments",
        json={
            "artifacts": [
                {"thread_id": thread.thread_id, "path": "deliverables/report.md"}
            ]
        },
        headers={"Idempotency-Key": key()},
    )
    markdown_download = client.get(
        markdown.json()["comment"]["artifacts"][0]["download_path"]
    )
    assert markdown_download.headers["content-type"].startswith("text/markdown")

    dispatched = client.post(
        f"/api/tasks/{task['id']}/dispatch",
        json={
            "expected_revision": 3,
            "target": {"kind": "existing", "thread_id": thread.thread_id},
        },
        headers={"Idempotency-Key": key()},
    )
    assert dispatched.status_code == 202
    detail = client.get(f"/api/tasks/{task['id']}").json()["task"]
    assert detail["latest_dispatch"]["state"] == "running"

    stale = client.post(
        f"/api/tasks/{task['id']}/complete",
        json={"expected_revision": 1, "conclusion": "x"},
        headers={"Idempotency-Key": key()},
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "revision_conflict"
    completed = client.post(
        f"/api/tasks/{task['id']}/complete",
        json={"expected_revision": detail["revision"], "conclusion": "done"},
        headers={"Idempotency-Key": key()},
    )
    assert completed.status_code == 200
    assert completed.json()["task"]["status"] == "done"
    assert completed.json()["task"]["latest_dispatch"]["state"] == "superseded"
    records = client.get(f"/api/tasks/{task['id']}/results").json()
    assert records["total"] == 1 and records["next_cursor"] is None


class FakeCodex:
    def __init__(self, cwd):
        self.cwd = cwd
        self.calls = []
        self.metadata = []
        self._threads = {}
        self._active_turns = {}

    def list_threads(self, limit=20):
        return [
            {
                "id": "codex-thread",
                "title": "chat",
                "status": "idle",
                "cwd": self.cwd,
                "updatedAt": 1765238400,
                "modelOverride": {"model": "m1", "model_provider": "p1"},
            }
        ]

    async def start_turn(self, *args):
        self.calls.append(args)
        self._active_turns[args[0]] = "turn-1"
        return {"turnId": "turn-1"}

    def update_thread_metadata(self, thread_id, patch):
        self.metadata.append((thread_id, patch))

    def _turn_status(self, thread_id, turn_id):
        return None


async def test_codex_adapter_dispatches_visible_manual_turn(base, monkeypatch):
    monkeypatch.setenv("JW_AGENT_RUNTIME", "codex")
    binding = ensure_thread_workspace("codex-thread", base)
    fake = FakeCodex(str(binding.workspace))
    adapter = RuntimeAdapter(base)
    monkeypatch.setattr(adapter, "_codex", lambda: fake)
    rows = await adapter.conversations()
    assert rows[0]["thread_id"] == "codex-thread" and rows[0]["dispatchable"]
    prep = await adapter.prepare(
        {"kind": "existing", "thread_id": "codex-thread"},
        {"code": "TASK-1", "title": "t"},
    )
    assert prep["workspace"] == str(binding.workspace)
    dispatch = {**prep, "id": "d", "task_id": "t", "prompt": "visible prompt"}
    assert await adapter.start(dispatch) == "turn-1"
    assert fake.calls == [
        ("codex-thread", "visible prompt", str(binding.workspace), "m1", "p1", "manual")
    ]
    assert await adapter.status({**dispatch, "run_id": None}) == ("unknown", None)
    fake._threads["codex-thread"] = {"turnInputs": {"turn-1": "visible prompt"}}
    assert await adapter.status({**dispatch, "run_id": None}) == ("running", "turn-1")

    fake.cwd = str(base)
    with pytest.raises(TaskError) as caught:
        await adapter.prepare(
            {"kind": "existing", "thread_id": "codex-thread"},
            {"code": "TASK-1", "title": "t"},
        )
    assert caught.value.code == "workspace_mismatch"


@pytest.fixture
def task_runtime(service, thread, tmp_path, monkeypatch):
    from jw.codex_runtime.service import CodexRuntimeService

    runtime = CodexRuntimeService(state_dir=tmp_path / "state")
    runtime._threads[thread.thread_id] = {
        "codexThreadId": "remote",
        "cwd": str(thread.workspace),
    }
    calls = []

    class Client:
        async def request(self, method, params, timeout):
            assert method == "turn/start"
            calls.append(params)
            return {"turn": {"id": f"run-{len(calls)}"}}

    async def client():
        return Client()

    async def ensure(thread_id, *args):
        return runtime._threads[thread_id]

    monkeypatch.setattr(runtime, "_ensure_client", client)
    monkeypatch.setattr(runtime, "ensure_thread", ensure)
    monkeypatch.setattr(
        runtime, "_schedule_workspace_git_checkpoint", lambda *a, **kw: None
    )
    monkeypatch.setattr("jw.codex_runtime.service.map_jw_model", lambda *a: None)
    adapter = RuntimeAdapter(service.base)
    monkeypatch.setattr(adapter, "_codex", lambda: runtime)
    dispatcher = Dispatcher(service, adapter)
    task = create(service)
    dispatch(service, task, thread)
    private = service.dispatches()[0]

    async def complete(run, status):
        await runtime._handle_notification(
            "turn/completed",
            {"threadId": "remote", "turn": {"id": run, "status": status}},
        )

    async def send(text):
        await runtime.start_turn(
            thread.thread_id, text, str(thread.workspace), None, None
        )

    return dispatcher, private, complete, send, calls


@pytest.mark.parametrize("early", [True, False])
async def test_dispatch_interrupt_and_exact_replay(
    service, thread, task_runtime, early
):
    dispatcher, private, complete, send, calls = task_runtime
    task_id = private["task_id"]
    await dispatcher.launch(private)
    await complete("run-1", "interrupted")
    if not early:
        await dispatcher.reconcile()
        paused = service.get(task_id)["task"]
        assert paused["latest_dispatch"]["state"] == "interrupted"
        assert paused["latest_dispatch"]["error"] is None
        assert paused["active_dispatch_id"] == private["id"]
        await send("unrelated")
        await dispatcher.reconcile()
        assert service.get(task_id)["task"] == paused
        assert (
            agent(
                service, "complete", task_id, private["id"], thread, conclusion="late"
            )["error"]["code"]
            == "dispatch_interrupted"
        )
        await complete("run-2", "completed")
        assert not service.active_tasks(thread.thread_id)
        with pytest.raises(TaskError, match="用户"):
            await dispatcher.dispatch(
                task_id,
                {"expected_revision": paused["revision"], "target": {"kind": "new"}},
                key(),
                wake={"cursor_to": 100},
            )
    await send(private["prompt"])
    run = f"run-{len(calls)}"
    if not early:
        with pytest.raises(TaskError) as conflict:
            await dispatcher.dispatch(
                task_id,
                {"expected_revision": paused["revision"], "target": {"kind": "new"}},
                key(),
            )
        assert conflict.value.code == "thread_busy"
    await dispatcher.reconcile()
    current = service.get(task_id)["task"]
    assert current["latest_dispatch"]["state"] == "running"
    assert current["latest_dispatch"]["run_id"] == run
    assert service.active_tasks(thread.thread_id)[0]["dispatch_id"] == private["id"]
    runtime = dispatcher.adapter._codex()
    await runtime._handle_notification(
        "turn/started", {"threadId": "remote", "turn": {"id": "run-1"}}
    )
    await complete("run-1", "interrupted")
    assert runtime._active_turns[thread.thread_id] == run
    assert not service.dispatch_update(
        private["id"],
        "interrupted",
        expected=("running",),
        expected_run_id="run-1",
        run_id="run-1",
    )
    await dispatcher.reconcile()
    assert service.get(task_id)["task"] == current
    assert code(dispatch, service, current, thread) == "dispatch_active"
    await complete(run, "completed")
    await dispatcher.reconcile()
    assert service.get(task_id)["task"]["latest_dispatch"]["state"] == "finished"
    assert len(calls) == (2 if early else 3)


@pytest.mark.parametrize(
    "status,decision",
    [("canceled", "cancel"), ("cancelled", "complete"), ("interrupted", "redispatch")],
)
async def test_interruption_preserves_manual_decisions(
    service, thread, task_runtime, status, decision
):
    dispatcher, private, complete, send, calls = task_runtime
    await dispatcher.launch(private)
    await complete("run-1", status)
    await dispatcher.reconcile()
    task_id = private["task_id"]
    task = service.get(task_id)["task"]
    assert task["latest_dispatch"]["state"] == "interrupted"
    body = {"expected_revision": task["revision"], "reason": "stop"}
    assert (
        code(service.mutate, task_id, "cancel", body, key(), wake={"cursor_to": 100})
        == "user_confirmation_required"
    )
    if decision == "cancel":
        saved = service.mutate(task_id, "cancel", body, key())
    elif decision == "complete":
        saved = service.mutate(
            task_id,
            "complete",
            {"expected_revision": task["revision"], "conclusion": "manual"},
            key(),
        )
    else:
        dispatch(service, task, thread)
        await dispatcher.reconcile()
        assert len(calls) == 2
        assert service.get(task_id)["task"]["latest_dispatch"]["run_id"] == "run-2"
        assert (
            agent(service, "comment", task_id, private["id"], thread, body="late")[
                "error"
            ]["code"]
            == "stale_dispatch"
        )
        await complete("run-2", "completed")
        await dispatcher.reconcile()
        saved = service.get(task_id)
    await send(private["prompt"])
    await dispatcher.reconcile()
    assert service.get(task_id) == saved


@pytest.mark.parametrize("disconnect", [True, False])
async def test_dispatch_execution_error_is_not_a_pause(
    service, task_runtime, disconnect
):
    dispatcher, private, complete, _, _ = task_runtime
    await dispatcher.launch(private)
    if disconnect:
        dispatcher.adapter._codex()._handle_connection_closed()
    else:
        await complete("run-1", "failed")
    await dispatcher.reconcile()
    latest = service.get(private["task_id"])["task"]["latest_dispatch"]
    assert latest["state"] == "failed"
    assert latest["error"]["code"] == "turn_failed"


async def test_legacy_failure_only_recovers_from_confirmed_interrupt(
    service, task_runtime
):
    dispatcher, private, complete, send, calls = task_runtime
    task_id = private["task_id"]
    await dispatcher.launch(private)
    service.dispatch_update(private["id"], "failed")
    await dispatcher.reconcile()
    assert service.get(task_id)["task"]["latest_dispatch"]["state"] == "failed"
    await complete("run-1", "interrupted")
    await dispatcher.reconcile()
    assert service.get(task_id)["task"]["latest_dispatch"]["state"] == "interrupted"
    await send(private["prompt"])
    await complete("run-2", "completed")
    await dispatcher.reconcile()
    latest = service.get(task_id)["task"]["latest_dispatch"]
    assert latest["state"] == "finished" and latest["run_id"] == "run-2"
    assert len(calls) == 2


async def test_legacy_interruption_does_not_revive_detached_worker(
    service, thread, task_runtime
):
    dispatcher, private, complete, _, calls = task_runtime
    task_id = private["task_id"]
    await dispatcher.launch(private)
    await complete("run-1", "interrupted")
    service.dispatch_update(
        private["id"],
        "failed",
        error={"code": "turn_interrupted", "message": "interrupted"},
    )
    with service.store.transaction() as conn:
        conn.execute(
            "UPDATE tasks SET document=json_set(document,'$.latest_dispatch.state','failed',"
            "'$.latest_dispatch.error',json_object('code','turn_interrupted'),"
            "'$.active_dispatch_id',NULL,'$.status','todo') WHERE id=?",
            (task_id,),
        )
    await dispatcher.reconcile()
    task = service.get(task_id)["task"]
    assert task["status"] == "todo" and not task["active_dispatch_id"]
    assert task["latest_dispatch"]["state"] == "interrupted"
    assert service.list({})["items"] == [task]
    assert (
        service.records(task_id, "activity")["items"][-1]["data"]["state"]
        == "interrupted"
    )
    assert len(calls) == 1
    assert not service.active_tasks(thread.thread_id)
    dispatch(service, task, thread)
    await dispatcher.reconcile()
    assert len(calls) == 2


async def test_legacy_langgraph_dispatch_status_is_unknown(base):
    adapter = RuntimeAdapter(base)

    assert await adapter.status({"runtime": "langgraph", "run_id": "legacy-run"}) == (
        "unknown",
        "legacy-run",
    )


async def test_langgraph_tool_requires_runtime_scope(service, thread):
    from jw.tasks.agent_tools import jw_task_get

    task = create(service)
    result = dispatch(service, task, thread, runtime="langgraph")
    args = {
        "task_id": task["id"],
        "dispatch_id": result["dispatch"]["id"],
        "workspace": str(thread.workspace),
    }
    unscoped = json.loads(await jw_task_get.ainvoke(args, config={"configurable": {}}))
    assert unscoped["error"]["code"] == "workspace_mismatch"
    scoped = json.loads(
        await jw_task_get.ainvoke(
            args,
            config={
                "configurable": {
                    "thread_id": thread.thread_id,
                    "base_workspace_dir": str(service.base),
                }
            },
        )
    )
    assert scoped["task"]["id"] == task["id"]


async def test_codex_mcp_tools_share_domain_service(
    service, thread, tmp_path, monkeypatch
):
    from jw.codex_runtime import mcp_bridge
    from jw.codex_runtime.service import CodexRuntimeService
    from mcp.shared.memory import create_connected_server_and_client_session

    tools = await mcp_bridge.mcp.list_tools()
    names = {tool.name for tool in tools}
    assert {"jw_task_get", "jw_task_comment", "jw_task_complete"} <= names
    for tool in tools:
        if tool.name.startswith("jw_task_"):
            assert "ctx" not in tool.inputSchema["properties"]
            assert "thread_id" not in tool.inputSchema["properties"]
    state_dir = tmp_path / "runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(state_dir))
    runtime = CodexRuntimeService(state_dir=state_dir)
    runtime._threads[thread.thread_id] = {"codexThreadId": "native-target"}
    other = ensure_thread_workspace(key(), service.base)
    runtime._threads[other.thread_id] = {"codexThreadId": "native-other"}
    runtime._save_state()
    task = create(service)
    result = dispatch(service, task, thread)
    arguments = {
        "task_id": task["id"],
        "dispatch_id": result["dispatch"]["id"],
        "workspace": str(thread.workspace),
        "mutation_id": key(),
        "conclusion": "finished",
    }
    async with create_connected_server_and_client_session(mcp_bridge.mcp) as client:
        for tool_name in ("jw_task_comment", "jw_task_complete"):
            write = {**arguments}
            if tool_name == "jw_task_comment":
                write.pop("conclusion")
                write["body"] = "progress"
            for meta in (
                None,
                {},
                {"threadId": "native-other"},
                {"threadId": "unknown"},
            ):
                response = await client.call_tool(tool_name, write, meta=meta)
                payload = json.loads(response.content[0].text)
                assert payload["error"]["code"] == "workspace_mismatch"
            assert service.get(task["id"])["task"] == result["task"]
            assert service.records(task["id"], "comments")["total"] == 0
        response = await client.call_tool(
            "jw_task_complete", arguments, meta={"threadId": "native-target"}
        )
        payload = json.loads(response.content[0].text)
        replay = await client.call_tool(
            "jw_task_complete", arguments, meta={"threadId": "native-target"}
        )
        assert json.loads(replay.content[0].text) == payload
        denied_replay = await client.call_tool(
            "jw_task_complete", arguments, meta={"threadId": "native-other"}
        )
        assert json.loads(denied_replay.content[0].text)["error"]["code"] == (
            "workspace_mismatch"
        )
    assert payload["task"]["status"] == "done"
    assert payload["task"]["result"]["author"]["thread_id"] == thread.thread_id
    assert service.get(task["id"])["task"]["result"]["conclusion"] == "finished"


def test_task_tools_are_always_selected():
    from jw.middleware.tool_selector import DEFAULT_ALWAYS_INCLUDE_TOOLS
    from jw.tools.registry import get_main_agent_tools

    names = {tool.name for tool in get_main_agent_tools()}
    for name in ("jw_task_get", "jw_task_comment", "jw_task_complete"):
        assert name in names and name in DEFAULT_ALWAYS_INCLUDE_TOOLS


async def test_codex_start_turn_reserves_thread_before_rpc(tmp_path):
    from jw.codex_runtime.service import CodexRuntimeError, CodexRuntimeService

    runtime = CodexRuntimeService(state_dir=tmp_path)
    gate = asyncio.Event()

    async def slow(*args):
        await gate.wait()
        return {"turnId": "t"}

    runtime._start_turn = slow
    first = asyncio.create_task(runtime.start_turn("x", "hi", "/tmp", None, None))
    await asyncio.sleep(0)
    assert runtime._thread_status("x") == "busy"
    with pytest.raises(CodexRuntimeError):
        await runtime.start_turn("x", "again", "/tmp", None, None)
    gate.set()
    assert (await first)["turnId"] == "t"
    assert not runtime.has_active_turns()


async def test_codex_persists_caller_mapping_before_first_turn(tmp_path):
    from jw.codex_runtime.service import CodexRuntimeService

    runtime = CodexRuntimeService(state_dir=tmp_path / "runtime")
    runtime._events["old-thread"] = [{"text": "x" * 600000}]
    runtime._write_state_payload(runtime._build_state_payload())

    class Client:
        async def request(self, method, params, timeout):
            if method == "thread/start":
                return {"thread": {"id": "native-new-thread"}}
            assert method == "turn/start"
            state = json.loads(runtime.state_path.read_text(encoding="utf-8"))
            assert state["threads"]["new-thread"]["codexThreadId"] == (
                "native-new-thread"
            )
            return {"turn": {"id": "first-turn"}}

    async def client():
        return Client()

    runtime._ensure_client = client
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    await runtime.start_turn("new-thread", "hello", str(workspace), None, None)
    if runtime._save_task is not None:
        await runtime._save_task


def test_codex_mcp_receives_runtime_state_directory(tmp_path):
    from jw.codex_runtime.jw_integrations import jw_mcp_config_overrides

    state_dir = tmp_path / "runtime state"
    overrides = jw_mcp_config_overrides(state_dir=state_dir)
    entry = next(
        value
        for value in overrides
        if value.startswith("mcp_servers.jw.env.JW_CODEX_RUNTIME_STATE_DIR=")
    )
    assert json.loads(entry.split("=", 1)[1]) == str(state_dir.resolve())


def test_artifact_media_types_do_not_depend_on_platform_registry(monkeypatch):
    import mimetypes

    from jw.tasks.service import media_type

    monkeypatch.setattr(mimetypes, "guess_type", lambda *args, **kwargs: (None, None))
    assert media_type("report.MD") == "text/markdown"
    assert media_type("notes.txt") == "text/plain"
    assert media_type("table.csv") == "text/csv"
    assert media_type("data.json") == "application/json"
    assert media_type("blob.bin") == "application/octet-stream"
