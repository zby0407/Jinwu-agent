"""Tests for the Codex-runtime cron scheduler: expressions, store, API."""

from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
import uuid
from pathlib import Path

import pytest

from jw.cron_expression import CronExpression, CronExpressionError, validate_cron
from jw.codex_runtime import cron_scheduler


# ---------------------------------------------------------------------------
# Cron expression parsing and matching
# ---------------------------------------------------------------------------


def test_simple_daily_expression_matches_exact_minute():
    cron = CronExpression("30 9 * * *")
    moment = datetime(2026, 3, 5, 9, 30)
    assert cron.matches(moment)
    assert not cron.matches(datetime(2026, 3, 5, 9, 31))
    assert not cron.matches(datetime(2026, 3, 5, 8, 30))


def test_step_expression_matches_multiples():
    cron = CronExpression("*/15 * * * *")
    assert cron.matches(datetime(2026, 3, 5, 10, 0))
    assert cron.matches(datetime(2026, 3, 5, 10, 45))
    assert not cron.matches(datetime(2026, 3, 5, 10, 7))


def test_range_and_list_expression():
    cron = CronExpression("0 9-17/2 * * 1,3,5")
    # Monday (weekday cron=1) 11:00
    monday = datetime(2026, 3, 2, 11, 0)  # 2026-03-02 is a Monday
    assert cron.matches(monday)
    # Tuesday same hour does not match
    assert not cron.matches(datetime(2026, 3, 3, 11, 0))
    # Odd hours outside the step do not match
    assert not cron.matches(datetime(2026, 3, 2, 10, 0))


def test_sunday_is_zero_and_seven():
    for expr in ("0 8 * * 0", "0 8 * * 7", "0 8 * * sun"):
        cron = CronExpression(expr)
        sunday = datetime(2026, 3, 1, 8, 0)  # 2026-03-01 is a Sunday
        assert cron.matches(sunday), expr
        assert not cron.matches(datetime(2026, 3, 2, 8, 0)), expr


def test_month_names():
    cron = CronExpression("0 0 1 jan *")
    assert cron.matches(datetime(2026, 1, 1, 0, 0))
    assert not cron.matches(datetime(2026, 2, 1, 0, 0))


def test_dom_dow_or_semantics_when_both_restricted():
    cron = CronExpression("0 12 15 * 1")
    # Monday the 2nd: weekday matches though dom does not
    assert cron.matches(datetime(2026, 3, 2, 12, 0))
    # Sunday the 15th: dom matches though weekday does not
    assert cron.matches(datetime(2026, 3, 15, 12, 0))
    # Neither matches
    assert not cron.matches(datetime(2026, 3, 3, 12, 0))


def test_invalid_expressions_raise():
    for bad in ("", "* * *", "61 * * * *", "* * * * * *", "a b c d e", "*/0 * * * *"):
        with pytest.raises(CronExpressionError):
            CronExpression(bad)
    assert validate_cron("0 9 * * *") is None
    assert validate_cron("bad") is not None


def test_next_after_skips_to_next_day():
    cron = CronExpression("30 9 * * *")
    after = datetime(2026, 3, 5, 9, 30)  # exactly at fire time — next is tomorrow
    nxt = cron.next_after(after)
    assert (nxt.day, nxt.hour, nxt.minute) == (6, 9, 30)


def test_next_after_within_same_hour():
    cron = CronExpression("*/10 * * * *")
    nxt = cron.next_after(datetime(2026, 3, 5, 9, 21))
    assert (nxt.hour, nxt.minute) == (9, 30)


def test_next_after_month_boundary():
    cron = CronExpression("0 0 1 * *")
    nxt = cron.next_after(datetime(2026, 1, 15, 12, 0))
    assert (nxt.month, nxt.day) == (2, 1)


# ---------------------------------------------------------------------------
# Store CRUD
# ---------------------------------------------------------------------------


@pytest.fixture
def isolated_store(monkeypatch, tmp_path):
    path = tmp_path / "scheduled-tasks.json"
    monkeypatch.setenv("JW_CRON_STORE", str(path))
    return path


def test_create_job_validates_and_computes_next_run(isolated_store):
    job = cron_scheduler.create_job(
        name="daily-papers",
        prompt="summarize new arxiv papers",
        schedule="0 7 * * *",
        timezone="Asia/Shanghai",
    )
    assert job["jobId"]
    assert job["taskKey"]
    assert job["nextRunAt"] is not None
    assert job["enabled"] is True
    jobs = cron_scheduler.list_jobs()
    assert len(jobs) == 1
    assert jobs[0]["name"] == "daily-papers"


def test_create_job_rejects_invalid_input(isolated_store):
    with pytest.raises(ValueError):
        cron_scheduler.create_job(name="", prompt="x", schedule="0 7 * * *")
    with pytest.raises(ValueError):
        cron_scheduler.create_job(name="x", prompt="", schedule="0 7 * * *")
    with pytest.raises(ValueError):
        cron_scheduler.create_job(name="x", prompt="y", schedule="not-a-cron")
    with pytest.raises(ValueError):
        cron_scheduler.create_job(
            name="x", prompt="y", schedule="0 7 * * *", timezone="Nowhere/Nope"
        )


def test_update_job_recomputes_next_run_and_validates(isolated_store):
    job = cron_scheduler.create_job(name="t", prompt="p", schedule="0 7 * * *")
    updated = cron_scheduler.update_job(
        job["jobId"], {"schedule": "*/30 * * * *", "enabled": False}
    )
    assert updated["schedule"] == "*/30 * * * *"
    assert updated["enabled"] is False
    assert updated["nextRunAt"] is None  # disabled jobs do not fire
    with pytest.raises(ValueError):
        cron_scheduler.update_job(job["jobId"], {"schedule": "bogus"})
    with pytest.raises(KeyError):
        cron_scheduler.update_job("missing", {"enabled": False})


def test_delete_job_keeps_runs(isolated_store):
    job = cron_scheduler.create_job(name="t", prompt="p", schedule="0 7 * * *")
    cron_scheduler._append_run(
        {
            "runId": "r1",
            "jobId": job["jobId"],
            "taskKey": job["taskKey"],
            "trigger": "scheduled",
            "threadId": "t",
            "startedAt": "2026-01-01T00:00:00Z",
            "completedAt": None,
            "status": "running",
            "feedback": "",
        }
    )
    cron_scheduler.delete_job(job["jobId"])
    assert cron_scheduler.list_jobs() == []
    page = cron_scheduler.list_runs(job["jobId"])
    assert len(page["records"]) == 1
    with pytest.raises(KeyError):
        cron_scheduler.delete_job(job["jobId"])


def test_next_run_at_timezone_aware(isolated_store):
    job = cron_scheduler.create_job(
        name="tz",
        prompt="p",
        schedule="0 7 * * *",
        timezone="Asia/Shanghai",
    )
    fire = datetime.fromisoformat(job["nextRunAt"].replace("Z", "+00:00"))
    shanghai = fire.astimezone(ZoneInfo("Asia/Shanghai"))
    assert (shanghai.hour, shanghai.minute) == (7, 0)


# ---------------------------------------------------------------------------
# Tick / due logic
# ---------------------------------------------------------------------------


@pytest.mark.anyio
async def test_tick_fires_due_job_once_and_advances(isolated_store, monkeypatch):
    job = cron_scheduler.create_job(name="t", prompt="p", schedule="* * * * *")
    # Force the job to be due now.
    store = cron_scheduler._load_store()
    store["jobs"][0]["nextRunAt"] = "2020-01-01T00:00:00Z"
    cron_scheduler._save_store(store)

    fired = []

    async def fake_execute(job_arg, *, trigger):
        fired.append((job_arg["jobId"], trigger))
        return {"runId": "x"}

    monkeypatch.setattr(cron_scheduler, "execute_run", fake_execute)
    await cron_scheduler._tick()
    assert fired == [(job["jobId"], "scheduled")]
    advanced = cron_scheduler.get_job(job["jobId"])["nextRunAt"]
    assert advanced > "2020-01-01T00:00:00Z"

    # Second tick: not due anymore, no double fire.
    await cron_scheduler._tick()
    assert len(fired) == 1


@pytest.mark.anyio
async def test_tick_skips_disabled_and_busy(isolated_store, monkeypatch):
    job = cron_scheduler.create_job(name="t", prompt="p", schedule="* * * * *")
    cron_scheduler.update_job(job["jobId"], {"enabled": False})
    fired = []

    async def fake_execute(job_arg, *, trigger):
        fired.append(job_arg["jobId"])
        return {"runId": "x"}

    monkeypatch.setattr(cron_scheduler, "execute_run", fake_execute)
    store = cron_scheduler._load_store()
    store["jobs"][0]["nextRunAt"] = "2020-01-01T00:00:00Z"
    cron_scheduler._save_store(store)
    await cron_scheduler._tick()
    assert fired == []


# ---------------------------------------------------------------------------
# REST API
# ---------------------------------------------------------------------------


@pytest.fixture
def api_client(isolated_store):
    from jw.langgraph_dev.cron_api import CRON_ROUTES
    from starlette.applications import Starlette

    app = Starlette(routes=list(CRON_ROUTES))
    transport = httpx.ASGITransport(app=app)
    return httpx.AsyncClient(transport=transport, base_url="http://test")


@pytest.mark.anyio
async def test_api_job_lifecycle(api_client):
    async with api_client as client:
        created = await client.post(
            "/api/cron/jobs",
            json={
                "name": "daily",
                "prompt": "do the thing",
                "schedule": "0 7 * * *",
                "timezone": "Asia/Shanghai",
            },
        )
        assert created.status_code == 201
        job = created.json()["job"]
        assert job["cron_id"]
        assert job["task_key"]
        assert job["next_run_date"]
        assert job["on_run_completed"] == "keep"

        listed = await client.get("/api/cron/jobs")
        assert len(listed.json()["jobs"]) == 1

        patched = await client.patch(
            f"/api/cron/jobs/{job['cron_id']}", json={"enabled": False}
        )
        assert patched.status_code == 200
        assert patched.json()["job"]["enabled"] is False
        assert patched.json()["job"]["next_run_date"] is None

        # Enabled non-archived jobs cannot be deleted; stopped ones can.
        deleted = await client.delete(f"/api/cron/jobs/{job['cron_id']}")
        assert deleted.status_code == 200
        assert (await client.get("/api/cron/jobs")).json()["jobs"] == []


@pytest.mark.anyio
async def test_api_delete_requires_stop(api_client):
    async with api_client as client:
        created = await client.post(
            "/api/cron/jobs",
            json={"name": "x", "prompt": "p", "schedule": "0 7 * * *"},
        )
        job_id = created.json()["job"]["cron_id"]
        conflict = await client.delete(f"/api/cron/jobs/{job_id}")
        assert conflict.status_code == 409


@pytest.mark.anyio
async def test_api_validation_errors(api_client):
    async with api_client as client:
        bad = await client.post(
            "/api/cron/jobs", json={"name": "x", "prompt": "p", "schedule": "nope"}
        )
        assert bad.status_code == 400
        missing = await client.patch("/api/cron/jobs/missing", json={"enabled": False})
        assert missing.status_code == 404


@pytest.mark.anyio
async def test_api_run_history_shape(api_client):
    async with api_client as client:
        created = await client.post(
            "/api/cron/jobs",
            json={"name": "x", "prompt": "p", "schedule": "0 7 * * *"},
        )
        job = created.json()["job"]
        cron_scheduler._append_run(
            {
                "runId": "r1",
                "jobId": job["cron_id"],
                "taskKey": job["task_key"],
                "trigger": "manual",
                "threadId": "thread-1",
                "startedAt": "2026-01-01T00:00:00Z",
                "completedAt": "2026-01-01T00:01:00Z",
                "status": "success",
                "feedback": "done",
            }
        )
        page = await client.get(f"/api/cron/jobs/{job['cron_id']}/runs")
        assert page.status_code == 200
        records = page.json()["records"]
        assert records[0]["run_id"] == "r1"
        assert records[0]["status"] == "completed"
        assert records[0]["feedback"] == "done"
        assert records[0]["task_key"] == job["task_key"]
        all_runs = await client.get("/api/cron/runs")
        assert len(all_runs.json()["records"]) == 1


def test_reconcile_orphaned_runs_marks_running_as_error(isolated_store):
    from jw.codex_runtime import cron_scheduler

    job = cron_scheduler.create_job(
        name="孤儿任务",
        prompt="测试",
        schedule="0 9 * * *",
    )
    cron_scheduler._append_run(
        {
            "runId": "orphan-run",
            "jobId": job["jobId"],
            "status": "running",
            "trigger": "scheduled",
            "startedAt": cron_scheduler._iso(cron_scheduler._utcnow()),
        }
    )
    cron_scheduler.reconcile_orphaned_runs()
    runs = cron_scheduler.list_runs(job["jobId"])["records"]
    assert runs[0]["status"] == "error"
    assert "重启" in runs[0]["feedback"]
    assert runs[0]["completedAt"]


def test_reconcile_orphaned_runs_leaves_settled_records(isolated_store):
    from jw.codex_runtime import cron_scheduler

    job = cron_scheduler.create_job(
        name="正常任务",
        prompt="测试",
        schedule="0 9 * * *",
    )
    cron_scheduler._append_run(
        {
            "runId": "done-run",
            "jobId": job["jobId"],
            "status": "success",
            "trigger": "manual",
            "startedAt": cron_scheduler._iso(cron_scheduler._utcnow()),
            "completedAt": cron_scheduler._iso(cron_scheduler._utcnow()),
        }
    )
    cron_scheduler.reconcile_orphaned_runs()
    runs = cron_scheduler.list_runs(job["jobId"])["records"]
    assert runs[0]["status"] == "success"


def test_connection_close_interrupts_active_turns():
    from jw.codex_runtime.service import CodexRuntimeService

    service = CodexRuntimeService.__new__(CodexRuntimeService)
    service._active_turns = {"thread-a": "turn-1", "thread-b": "turn-2"}
    service._events = {}
    service._seq = 0
    service._threads = {}
    service._subscribers = {}
    service._last_save = 0.0
    service._save_state = lambda: None

    service._handle_connection_closed()

    assert service._active_turns == {}
    for thread_id, turn_id in (("thread-a", "turn-1"), ("thread-b", "turn-2")):
        events = service._events[thread_id]
        completion = [e for e in events if e["type"] == "turn.completed"]
        assert len(completion) == 1
        assert completion[0]["turnId"] == turn_id
        assert completion[0]["status"] == "interrupted"
        assert "中断" in completion[0]["error"]["message"]


def test_connection_close_without_active_turns_is_noop():
    from jw.codex_runtime.service import CodexRuntimeService

    service = CodexRuntimeService.__new__(CodexRuntimeService)
    service._active_turns = {}
    service._events = {}
    service._seq = 0
    service._threads = {}
    service._subscribers = {}
    service._last_save = 0.0
    service._save_state = lambda: None

    service._handle_connection_closed()
    assert service._events == {}


# ---------------------------------------------------------------------------
# Message inbox API
# ---------------------------------------------------------------------------


@pytest.fixture
def message_workspace(tmp_path, monkeypatch):
    """A workspace root with one cron thread binding and deliverable files."""
    base = tmp_path / "wsroot"
    base.mkdir(parents=True)
    thread_id = "cronjob-abc123def0"
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(base))
    monkeypatch.setattr("jw.paths.WORKSPACE_ROOT", str(base))
    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        thread_id, base, project_id="default", first_request="daily papers"
    )
    run_dir = Path(binding.workspace)
    (run_dir / "deliverables").mkdir(parents=True, exist_ok=True)
    (run_dir / "deliverables" / "daily-papers.md").write_text(
        "# papers\n", encoding="utf-8"
    )
    return base, thread_id, run_dir


def _seed_run(
    job_name="daily-papers", status="success", thread_id="cronjob-abc123def0"
):
    job = cron_scheduler.create_job(name=job_name, prompt="p", schedule="0 7 * * *")
    run = {
        "runId": uuid.uuid4().hex,
        "jobId": job["jobId"],
        "taskKey": job["taskKey"],
        "trigger": "manual",
        "threadId": thread_id,
        "startedAt": "2024-06-01T01:00:00Z",
        "completedAt": "2024-06-01T01:00:30Z" if status != "running" else None,
        "status": status,
        "feedback": "交付完成。" if status == "success" else "",
    }
    cron_scheduler._append_run(run)
    return job, cron_scheduler.list_runs(job["jobId"], limit=1)["records"][0]


def _seed_running(job):
    run = {
        "runId": uuid.uuid4().hex,
        "jobId": job["jobId"],
        "taskKey": job["taskKey"],
        "trigger": "scheduled",
        "threadId": "cronjob-abc123def0",
        "startedAt": "2024-06-01T02:00:00Z",
        "completedAt": None,
        "status": "running",
        "feedback": "",
    }
    cron_scheduler._append_run(run)
    return run


@pytest.mark.anyio
async def test_messages_endpoint_lists_deliverables(api_client, message_workspace):
    base, thread_id, run_dir = message_workspace
    _seed_run(thread_id=thread_id)
    async with api_client as client:
        resp = await client.get("/api/cron/messages")
    assert resp.status_code == 200
    messages = resp.json()["messages"]
    assert len(messages) == 1
    message = messages[0]
    assert message["jobName"] == "daily-papers"
    assert message["status"] == "completed"
    assert message["feedback"] == "交付完成。"
    names = [entry["name"] for entry in message["deliverables"]]
    assert names == ["deliverables/daily-papers.md"]


@pytest.mark.anyio
async def test_messages_skips_running_and_surfaces_root_fallback(
    api_client, message_workspace
):
    base, thread_id, run_dir = message_workspace
    # Agent dropped the file at the run root instead of deliverables/.
    for child in (run_dir / "deliverables").iterdir():
        child.unlink()
    (run_dir / "notes.md").write_text("loose file\n", encoding="utf-8")
    job, run = _seed_run(thread_id=thread_id)
    # A still-running record must not appear in the inbox.
    _seed_running(job)
    async with api_client as client:
        resp = await client.get("/api/cron/messages")
    messages = resp.json()["messages"]
    assert len(messages) == 1
    assert [entry["name"] for entry in messages[0]["deliverables"]] == ["notes.md"]


@pytest.mark.anyio
async def test_run_file_endpoint_serves_and_rejects_traversal(
    api_client, message_workspace
):
    base, thread_id, run_dir = message_workspace
    _, run = _seed_run(thread_id=thread_id)
    async with api_client as client:
        ok = await client.get(
            f"/api/cron/runs/{run['runId']}/file",
            params={"path": "deliverables/daily-papers.md"},
        )
        evil = await client.get(
            f"/api/cron/runs/{run['runId']}/file",
            params={"path": "../../../../../etc/passwd"},
        )
        missing = await client.get(
            f"/api/cron/runs/{run['runId']}/file",
            params={"path": "nope.md"},
        )
    assert ok.status_code == 200
    assert ok.text == "# papers\n"
    assert ok.headers["content-type"].startswith("text/markdown")
    assert evil.status_code == 404
    assert missing.status_code == 404


def test_archive_run_deliverables_snapshots_files(isolated_store, message_workspace):
    base, thread_id, run_dir = message_workspace
    cron_scheduler.archive_run_deliverables(thread_id, "run-test-1")
    archive = cron_scheduler.deliverables_archive_dir("run-test-1")
    assert (archive / "deliverables" / "daily-papers.md").read_text() == "# papers\n"
    # Workspace is wiped for the next run; the archive survives.
    (run_dir / "deliverables" / "daily-papers.md").unlink()
    assert (archive / "deliverables" / "daily-papers.md").is_file()
