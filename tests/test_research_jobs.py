"""Domain-independent research delivery, using small synthetic acoustics fixtures."""

import json
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from jw.codex_runtime import evidence, mcp_bridge, research_jobs as jobs
from jw.codex_runtime.comparison import Comparison, compare
from jw.codex_runtime.research_control import save_scope, turn_scope, tool_denial
from jw.codex_runtime.service import CodexRuntimeService
from jw.codex_runtime.tool_menu import turn_menu
from jw.tasks.service import TaskError, TaskService
from jw.workspaces import ensure_thread_workspace

BEFORE = "id,loss,snr\na,6,2\nb,2,3\nc,4,2\n"
AFTER = "id,loss,snr\nb,3,3\na,3,4\nc,4,1\n"
SPEC = Comparison(
    baseline="work/base.csv",
    candidate="work/new.csv",
    directions={"loss": "lower", "snr": "higher"},
    changed="替换去噪滤波器",
    protocol="录音库 v1、验证集，SNR 单位 dB",
)
THREAD = "sound"
NATIVE = "native-id"
CTX = SimpleNamespace(
    request_context=SimpleNamespace(
        meta=SimpleNamespace(model_dump=lambda: {"threadId": NATIVE})
    )
)


@pytest.fixture
def run(tmp_path, monkeypatch):
    root = tmp_path / "runtime"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(root))
    binding = ensure_thread_workspace(THREAD, tmp_path, shared=True)
    work = Path(binding.workspace)
    (work / "work/base.csv").write_text(BEFORE)
    scope = turn_scope(work, THREAD, "比较两种声学降噪方法的实验结果", {})
    save_scope(root, work, scope, session_id=NATIVE)
    service = CodexRuntimeService(state_dir=root)
    record = {
        "threadId": THREAD,
        "codexThreadId": NATIVE,
        "cwd": str(work),
        "researchScope": scope,
        "researchMode": "explore",
    }
    service._threads[THREAD] = record
    service._active_turns[THREAD] = "origin"
    service._write_state_payload(service._build_state_payload())
    return SimpleNamespace(
        root=root,
        service=service,
        work=work,
        scope=scope,
        record=record,
        binding=binding,
    )


def monitor(r, **kwargs):
    args = dict(
        name="降噪",
        status_file="work/status.json",
        outputs=[],
        timeout_seconds=90,
        comparison=SPEC,
    )
    return jobs.watch(r.root, r.work, r.scope, "origin", **{**args, **kwargs})


def finish(r):
    (r.work / "work/new.csv").write_text(AFTER)
    (r.work / "work/status.json").write_text('{"status":"completed","exit_code":0}')
    r.record["completedTurns"] = {"origin": "completed"}
    r.service._active_turns.clear()


def test_paired_comparison_both_directions_and_stable_delivery(run):
    finish(run)
    result = compare(run.work, SPEC)
    assert result == compare(run.work, SPEC)
    assert result["paired_n"] == 3 and not result["scientific_acceptance"]
    loss, snr = result["metrics"]
    assert loss["baseline"] == 4 and loss["candidate"] == pytest.approx(10 / 3)
    assert loss["improved_cases"][0]["id"] == "a"
    assert loss["regressed_cases"][0]["id"] == "b"
    assert snr["regressed_cases"][0]["id"] == "c"
    assert snr["unchanged"] == 1
    report, manifest, *_ = result["artifacts"]
    assert "退化样本 b" in (run.work / report["path"]).read_text(encoding="utf-8")
    assert not json.loads((run.work / manifest["path"]).read_text(encoding="utf-8"))[
        "frozen_before_run"
    ]
    (run.work / report["path"]).write_text("edited")
    with pytest.raises(ValueError, match="拒绝覆盖"):
        compare(run.work, SPEC)


def test_aggregate_no_invented_cases(run):
    spec = Comparison(
        baseline="work/old.json",
        candidate="work/x.json",
        directions={"f1": "higher"},
        changed="重采样",
        protocol="开发集",
    )
    (run.work / spec.baseline).write_text('{"f1":0.8}')
    (run.work / spec.candidate).write_text('{"f1":0.77}')
    result = compare(run.work, spec)
    assert result["paired_n"] is None
    assert result["metrics"][0]["outcome"] == "regressed"
    assert "improved_cases" not in result["metrics"][0]


@pytest.mark.parametrize(
    "data",
    [
        "id,loss,snr\na,1,2",
        "id,loss,snr\na,1,2\na,2,3",
        "id,loss,snr\na,nan,3",
        "id,loss,snr\na,inf,3",
        "id,loss,snr\na,,0",
        "id,loss,loss\na,3,2",
        "",
    ],
)
def test_bad_comparisons_fail_closed(run, data):
    (run.work / SPEC.candidate).write_text(data)
    with pytest.raises(ValueError):
        compare(run.work, SPEC)
    assert not list((run.work / "deliverables").glob("comparison-*"))


def test_no_links_or_path_escape(run):
    (run.work / SPEC.candidate).symlink_to(run.work / SPEC.baseline)
    with pytest.raises((ValueError, OSError)):
        compare(run.work, SPEC)
    for name in (
        "../x.json",
        "work/../x.json",
        "/x.json",
        "work/a:b.json",
        "work//x.json",
    ):
        with pytest.raises(ValueError):
            monitor(run, status_file=name)


async def test_mcp_watch_restart_followup_no_grant_and_no_duplicates(run, monkeypatch):
    async def call():
        return json.loads(
            await mcp_bridge.jw_experiment_watch(
                CTX, "降噪", "work/status.json", [], 90, SPEC
            )
        )

    registered = await call()
    assert registered["status"] == "pending", registered
    assert await call() == registered
    (run.work / "work/status.json").write_text('{"status":"running","progress":35}')
    await jobs.reconcile(run.service)
    assert run.service.snapshot(THREAD)["researchJobs"][0]["progress"] == 35
    (run.work / SPEC.baseline).write_text("modified after launch")
    finish(run)
    run.service._write_state_payload(run.service._build_state_payload())
    restarted = CodexRuntimeService(state_dir=run.root)
    record = restarted._threads[THREAD]
    client = SimpleNamespace(
        request=AsyncMock(return_value={"turn": {"id": "followup"}})
    )
    monkeypatch.setattr(restarted, "_ensure_client", AsyncMock(return_value=client))
    monkeypatch.setattr(restarted, "ensure_thread", AsyncMock(return_value=record))
    await jobs.reconcile(restarted)
    if restarted._save_task:
        await restarted._save_task
    assert client.request.await_count == 1
    assert client.request.call_args.args[1]["sandboxPolicy"] == {
        "type": "readOnly",
        "networkAccess": False,
    }
    scope = record["researchScope"]
    assert scope["scope_id"] == run.scope["scope_id"]
    assert scope["mode"] == "followup"
    assert tool_denial(scope, run.work, "exec_command")
    assert not tool_denial(scope, run.work, "jw_research_results")
    visible, groups = turn_menu(scope, bot=False, subscription=False)
    assert not groups and "jw_experiment_watch" not in visible
    assert (await call()).get("status") == "blocked"
    result = json.loads(await mcp_bridge.jw_research_results(CTX))["jobs"][0]
    assert result["comparison"]["metrics"][0]["baseline"] == 4
    assert result["status"] == "completed"
    assert len(restarted._inbox[THREAD]) == 1
    restarted._active_turns.clear()
    await jobs.reconcile(restarted)
    assert client.request.await_count == 1


async def test_review_after_turn_delivered_once(run, monkeypatch):
    queued = []
    monkeypatch.setattr(evidence, "_launch", lambda **job: queued.append(job))
    monkeypatch.setattr(
        evidence, "run_isolated", AsyncMock(return_value="复查录音样本数。")
    )
    monkeypatch.setattr(
        "jw.codex_runtime.process.CodexAppServerProcess", lambda **k: None
    )
    monkeypatch.setattr(
        "jw.config.get_effective_config",
        lambda: SimpleNamespace(provider=None, model=None),
    )
    result = json.loads(await mcp_bridge.jw_evidence_review(["work/base.csv"], CTX))
    assert result["status"] == "pending", result
    run.service.start_turn = AsyncMock()
    run.service._active_turns.clear()
    await jobs.reconcile(run.service)
    run.service.start_turn.assert_not_awaited()
    await evidence._worker(**queued[0])
    await jobs.reconcile(run.service)
    await jobs.reconcile(run.service)
    run.service.start_turn.assert_awaited_once()
    assert run.service.start_turn.call_args.kwargs["research_followup"][-1] is False
    assert "复查录音" not in run.service.start_turn.call_args.args[1]
    job = run.service.snapshot(THREAD)["researchJobs"][0]
    assert job["review"] == "复查录音样本数。" and not job["scientific_acceptance"]
    (run.work / SPEC.baseline).write_text("edited")
    assert run.service.snapshot(THREAD)["researchJobs"][0]["status"] == "outdated"
    assert (
        jobs.results(run.root, run.work, run.scope, ack=True)[0]["status"] == "outdated"
    )


@pytest.mark.parametrize(
    "status",
    [
        "{}",
        '{"status":"completed","exit_code":1}',
        '{"status":"completed","exit_code":0}',
        '{"status":"failed","error":"OOM"}',
        '{"status":"running","progress":120}',
    ],
)
def test_invalid_status_or_missing_outputs(run, status):
    monitor(run)
    (run.work / "work/status.json").write_text(status)
    assert jobs.advance(run.root, run.service._threads)
    assert jobs.results(run.root, run.work, run.scope)[0]["status"] == "failed"


def test_timeout(run, monkeypatch):
    monitor(run)
    monkeypatch.setattr(jobs.time, "time", lambda: 9999999999)
    jobs.advance(run.root, run.service._threads)
    assert jobs.results(run.root, run.work, run.scope)[0]["status"] == "timeout"


@pytest.mark.parametrize("retire", ["interrupted", "scope", "deleted"])
async def test_no_stale_publication(run, retire):
    monitor(run)
    finish(run)
    if retire == "scope":
        run.record["researchScope"] = {**run.scope, "scope_id": "new"}
    elif retire == "interrupted":
        run.record["completedTurns"]["origin"] = "interrupted"
    else:
        run.service._threads.clear()
    run.service.start_turn = AsyncMock()
    await jobs.reconcile(run.service)
    run.service.start_turn.assert_not_awaited()
    assert not list((run.work / "deliverables").glob("comparison-*"))


def dispatch(run):
    b = run.binding
    service = TaskService(b.base_workspace)
    task = service.create({"title": "降噪实验"}, str(uuid.uuid4()))["task"]
    prepared = dict(
        thread_id=THREAD,
        runtime="codex",
        workspace_path=b.workspace_path,
        workspace=str(run.work),
        project_id=b.project_id,
        new_thread=False,
        title=task["title"],
    )
    service.mutate(
        task["id"],
        "dispatch",
        dict(expected_revision=1, target={"kind": "existing", "thread_id": THREAD}),
        str(uuid.uuid4()),
        prepared=prepared,
    )
    d = service.dispatches()[0]
    run.scope.update(dispatch_id=d["id"])
    return (
        service,
        task["id"],
        dict(
            dispatch_id=d["id"],
            thread_id=THREAD,
            runtime="codex",
            workspace=str(run.work),
        ),
    )


def test_dispatch_waits_for_results_and_automatically_snapshots_artifacts(run):
    service, task, ctx = dispatch(run)
    monitor(run)

    def complete():
        return service.mutate(
            task, "complete", {"conclusion": "复算完毕"}, str(uuid.uuid4()), context=ctx
        )

    with pytest.raises(TaskError, match="未读取"):
        complete()
    finish(run)
    jobs.advance(run.root, run.service._threads)
    with pytest.raises(TaskError, match="未读取"):
        complete()
    jobs.results(run.root, run.work, run.scope, ack=True)
    (run.work / SPEC.candidate).write_text("modified")
    with pytest.raises(TaskError, match="原件"):
        complete()
    (run.work / SPEC.candidate).write_text(AFTER)
    done = complete()["task"]
    assert done["status"] == "done" and len(done["result"]["artifacts"]) == 5


def test_cancel_stops_watch_before_publication(run):
    service, task, ctx = dispatch(run)
    monitor(run)
    service.mutate(
        task,
        "cancel",
        {"expected_revision": service.get(task)["task"]["revision"], "reason": "取消"},
        str(uuid.uuid4()),
    )
    finish(run)
    assert not jobs.advance(run.root, run.service._threads)
    assert not list((run.work / "deliverables").glob("comparison-*"))


@pytest.mark.parametrize("code", [0, 7])
def test_real_local_process_observed_by_host(run, code):
    import subprocess
    import sys

    script = (
        Path(__file__).resolve().parents[1]
        / "jw/subagents/core/skills/experiment-tracking/scripts/track.py"
    )
    monitor(run)
    task = [
        sys.executable,
        str(script),
        "work/status.json",
        sys.executable,
        "-c",
        f"from pathlib import Path; Path('work/new.csv').write_text({AFTER!r}); print('local test'); raise SystemExit({code})",
    ]
    result = subprocess.run(task, cwd=run.work, timeout=15)
    assert result.returncode == code
    assert (run.work / "work/status.log").read_text(
        encoding="utf-8"
    ).strip() == "local test"
    jobs.advance(run.root, run.service._threads)
    receipt = jobs.results(run.root, run.work, run.scope, ack=True)[0]
    if code:
        assert receipt["status"] == "failed" and "7" in receipt["error"]
        assert "comparison" not in receipt
    else:
        assert receipt["status"] == "completed"
        assert receipt["comparison"]["metrics"][0]["regressed"] == 1
    assert (
        subprocess.run(task, cwd=run.work, timeout=15, capture_output=True).returncode
        != 0
    )


async def test_comparison_mcp_and_read_only_guard(run):
    finish(run)
    result = json.loads(await mcp_bridge.jw_experiment_compare(CTX, SPEC))
    assert result["status"] == "compared"
    save_scope(run.root, run.work, {**run.scope, "mode": "review"}, session_id=NATIVE)
    assert (
        json.loads(await mcp_bridge.jw_experiment_compare(CTX, SPEC))["status"]
        == "blocked"
    )


async def test_pending_work_has_no_premature_inbox_success(run, monkeypatch):
    monitor(run)
    monkeypatch.setattr(
        run.service, "_schedule_workspace_git_checkpoint", lambda *args: None
    )
    await run.service._handle_notification(
        "turn/completed",
        {"threadId": NATIVE, "turn": {"id": "origin", "status": "completed"}},
    )
    assert not run.service._inbox.get(THREAD)
    assert run.service._events[THREAD][-1]["researchPending"]
    if run.service._save_task:
        await run.service._save_task


def test_single_job_results_are_inspectable_and_receipts_expire(run):
    monitor(run, outputs=["work/metrics.json"], comparison=None)
    (run.work / "work/metrics.json").write_text('{"mse":0.42}')
    finish(run)
    jobs.advance(run.root, run.service._threads)
    job = jobs.results(run.root, run.work, run.scope, ack=True)[0]
    assert job["outputs"][0]["excerpt"] == '{"mse":0.42}'
    (run.work / "work/metrics.json").write_text("new")
    assert (
        jobs.results(run.root, run.work, run.scope, ack=True)[0]["status"] == "outdated"
    )


def test_protocol_fields_must_match_even_with_identical_ids(run):
    spec = SPEC.model_copy(update={"match_columns": ["split", "unit"]})
    base = "id,loss,snr,split,unit\na,3,1,dev,dB\nb,2,2,dev,dB"
    (run.work / SPEC.baseline).write_text(base)
    (run.work / SPEC.candidate).write_text(base.replace("a,3,1,dev", "a,3,1,test"))
    with pytest.raises(ValueError, match="匹配字段不一致"):
        compare(run.work, spec)
    (run.work / SPEC.candidate).write_text(base.replace("3,1", "2,1"))
    assert compare(run.work, spec)["matched_columns"] == ["split", "unit"]


async def test_review_task_and_bot_cannot_skip_pending_or_unread(run, monkeypatch):
    service, task, context = dispatch(run)
    save_scope(run.root, run.work, run.scope, session_id=NATIVE)
    queued = []
    monkeypatch.setattr(evidence, "_launch", lambda **job: queued.append(job))
    monkeypatch.setattr(
        evidence, "run_isolated", AsyncMock(return_value="缺少样本分层")
    )
    monkeypatch.setattr(
        "jw.codex_runtime.process.CodexAppServerProcess", lambda **k: None
    )
    evidence.submit_review(
        run.root, run.work, THREAD, [SPEC.baseline], None, origin="origin"
    )
    with pytest.raises(TaskError, match="未读取"):
        service.mutate(
            task,
            "complete",
            {
                "expected_revision": service.get(task)["task"]["revision"],
                "conclusion": "已完成",
            },
            str(uuid.uuid4()),
            actor={"kind": "bot", "thread_id": "bot"},
        )
    await evidence._worker(**queued[0])
    jobs.advance(run.root, run.service._threads)
    with pytest.raises(TaskError, match="未读取"):
        service.mutate(
            task,
            "complete",
            {"conclusion": "已完成"},
            str(uuid.uuid4()),
            context=context,
        )
    item = jobs.results(run.root, run.work, run.scope, ack=True)[0]
    assert item["review"] == "缺少样本分层"
    assert not item["scientific_acceptance"]
    assert not jobs.completion_files(context["dispatch_id"])


async def test_failed_wake_retries_are_bounded_and_reported(run, monkeypatch):
    monitor(run)
    finish(run)
    run.service.start_turn = AsyncMock(side_effect=RuntimeError("offline"))
    now = jobs.time.time()
    for delay in (0, 1, 31, 62, 128):
        monkeypatch.setattr(jobs.time, "time", lambda: now + delay)
        await jobs.reconcile(run.service)
    assert run.service.start_turn.await_count == 3
    assert run.service._inbox[THREAD][0]["status"] == "blocked"
    assert len(run.service._inbox[THREAD]) == 2
    if run.service._save_task:
        await run.service._save_task


async def test_native_long_command_observed_and_wakes_once(run, monkeypatch):
    from jw.codex_runtime.research_execution import launch_hint
    import time

    args = (
        run.root,
        run.work,
        run.scope,
        "python3 work/run_experiment.py --jobs 8",
        "origin",
    )
    assert "jw_experiment_watch" in launch_hint(*args)
    assert not launch_hint(*args)
    item = dict(
        id="cmd",
        type="commandExecution",
        status="inProgress",
        startedAtMs=int(time.time() * 1000) - 31000,
        command="python work/train.py --secret hidden",
    )
    params = dict(threadId=NATIVE, turnId="origin", item=item)
    await run.service._handle_notification("item/started", params)
    await jobs.reconcile(run.service)
    pending = jobs.results(run.root, run.work, run.scope)
    assert len(pending) == 1 and pending[0]["status"] == "running"
    assert "hidden" not in (run.root / jobs._DB).read_bytes().decode(errors="ignore")
    item.update(status="completed", durationMs=32000, exitCode=0)
    await run.service._handle_notification("item/completed", params)
    run.service._active_turns.clear()
    run.service.start_turn = AsyncMock()
    await jobs.reconcile(run.service)
    await jobs.reconcile(run.service)
    run.service.start_turn.assert_awaited_once()
    assert jobs.results(run.root, run.work, run.scope, ack=True)[0]["exit_code"] == 0
    if run.service._save_task:
        await run.service._save_task


async def test_sampled_review_query_attachment_and_version(run, monkeypatch):
    queued = []
    monkeypatch.setattr(evidence, "_launch", lambda **job: queued.append(job))
    monkeypatch.setattr(
        evidence,
        "run_isolated",
        AsyncMock(return_value="1. 核对极值\n<script>alert(0)</script>"),
    )
    monkeypatch.setattr(
        "jw.codex_runtime.process.CodexAppServerProcess", lambda **k: None
    )
    monkeypatch.setattr(
        "jw.config.get_effective_config",
        lambda: SimpleNamespace(provider=None, model=None),
    )
    table = run.work / "work/large.csv"
    table.write_text("id,v\n" + "".join(f"{i},{i + 1}\n" for i in range(30000)))
    author = run.work / "deliverables/report.md"
    author.write_text("作者的秘密结论", encoding="utf-8")
    submitted = json.loads(await mcp_bridge.jw_evidence_review(["work/large.csv"], CTX))
    assert submitted["sampling"]["work/large.csv"]["total"] == 30000
    assert len(queued[0]["packet"][0]["text"].encode()) <= 96000
    await evidence._worker(**queued[0])
    assert "作者的秘密结论" not in evidence.run_isolated.call_args.kwargs["prompt"]
    jobs.advance(run.root, run.service._threads)
    for key in ("job_id", "receipt_id"):
        item = json.loads(await mcp_bridge.jw_research_results(CTX, submitted[key]))[
            "jobs"
        ][0]
        assert item["job_id"] == submitted["job_id"]
        assert item["acceptance_status"] == "not_evaluated"
        assert item["review_type"] == "independent_context_static"
    jobs.record_response(run.root, run.work, run.scope, "1. 修正范围")
    item = jobs.results(run.root, run.work, run.scope)[0]
    assert len(item["attachments"]) == 2
    note = (run.work / item["attachments"][1]["path"]).read_text(encoding="utf-8")
    assert "1. 修正范围" in note and "核对极值" in note
    assert author.read_text(encoding="utf-8") == "作者的秘密结论"
    author.write_text("new")
    assert jobs.results(run.root, run.work, run.scope)[0]["status"] == "outdated"


@pytest.mark.parametrize(
    "diagnosis,rc", [("network", 0), ("resource", 0), ("conflict", 1), ("bug", 1)]
)
def test_bounded_sandbox_recovery(run, diagnosis, rc):
    import subprocess, sys

    script = (
        Path(__file__).resolve().parents[1]
        / "jw/subagents/core/skills/experiment-tracking/scripts/track.py"
    )
    problem = dict(
        network="Connection reset",
        resource="pthread_create failed",
        conflict="data conflict",
        bug="SyntaxError",
    )[diagnosis]
    code = f"""from pathlib import Path
import sys,os
if not Path("work/marker").exists():
    Path("work/marker").touch()
    print({problem!r})
    sys.exit(1)
if {diagnosis!r}=='resource':
    assert os.environ['OPENBLAS_NUM_THREADS']=='1'
Path('work/new.csv').write_text({AFTER!r})
"""
    monitor(run)
    result = subprocess.run(
        [
            sys.executable,
            str(script),
            "--timeout",
            "8",
            "--retries",
            "1",
            "work/status.json",
            sys.executable,
            "-c",
            code,
        ],
        cwd=run.work,
        timeout=12,
    )
    assert result.returncode == rc
    jobs.advance(run.root, run.service._threads)
    job = jobs.results(run.root, run.work, run.scope, ack=True)[0]
    assert len(job["attempts"]) == (1 if rc else 2)
    assert job["status"] == ("failed" if rc else "completed")
    if not rc:
        assert job["comparison"]["metrics"][0]["regressed"] == 1


def test_checks_event_coverage_and_outliers(run):
    from jw.codex_runtime.research_checks import Checks

    spec = SPEC.model_copy(
        update=dict(
            directions={"loss": "lower"},
            checks=Checks(
                ratio=("loss", "errors", "n"),
                units={"unit": "dB"},
                bounds={"loss": (0, 1)},
                available_before=("available", "issued"),
                interval=("low", "high"),
                events=("event", "issued", "alarm"),
                group=("group", ["treated"]),
                excluded={"missing": "仪器缺测"},
            ),
        )
    )
    base = """id,loss,errors,n,unit,available,issued,low,high,event,alarm,group
early,0.5,1,2,dB,2025-01-01T00:00Z,2025-01-01T00:00Z,-1,1,e1,0,treated
late,0.5,1,2,dB,2025-01-01T00:00Z,2025-01-01T06:00Z,1,2,e1,1,treated
missing,,,,,,,,,,,
"""
    (run.work / spec.baseline).write_text(base)
    candidate = base.replace("e1,0", "e1,1")
    path = run.work / spec.candidate
    path.write_text(candidate)
    result = compare(run.work, spec)
    assert result["events"] == dict(
        extra_windows=1, new=[], lost=[], earlier_hours={"e1": 6}, later_hours={}
    )
    assert result["checks"]["uncertain_candidate"] == 1
    assert result["metrics"][0]["outcome"] == "unchanged"
    assert result["frames"][0]["baseline_row"] == 1
    assert (
        (run.work / result["artifacts"][4]["path"])
        .read_text(encoding="utf-8")
        .startswith("<svg")
    )
    for a, b in [
        ("dB", "W"),
        ("1,2,dB", "1,4,dB"),
        ("treated", "control"),
        ("00:00Z", "09:00Z"),
    ]:
        path.write_text(candidate.replace(a, b, 1))
        with pytest.raises(ValueError, match="early"):
            compare(run.work, spec)


async def test_history_changed_code_regression_diff_and_isolation(run):
    from jw.codex_runtime import research_history as h

    (run.work / SPEC.candidate).write_text(AFTER)
    code = run.work / "work/fit.py"
    code.write_text("version=1")
    study = h.Study(
        question="频谱",
        method="滤波",
        hypothesis="降噪",
        split="验证集",
        conclusion="误差下降",
        tolerance={"loss": 0.1},
        code=["work/fit.py"],
    )
    job = json.loads(await mcp_bridge.jw_experiment_compare(CTX, SPEC))
    key = json.loads(await mcp_bridge.jw_research_study(CTX, job["job_id"], study))[
        "job_id"
    ]

    def tick():
        return h.tick(run.root, run.service._threads, force=True)

    assert not tick()
    code.write_text("version=2")
    assert len(tick()) == 1
    args = (run.root, run.work, run.scope)
    assert h.lookup(*args, key)["current"]["status"] == "incomparable"
    (run.work / SPEC.candidate).write_text(AFTER.replace("a,3,", "a,9,"))
    assert len(tick()) == 2
    assert len(tick()) == 2
    assert h.lookup(*args, key)["current"]["by_metric"]["loss"] == "overturned"
    await jobs.reconcile_history(run.service)
    assert not tick()
    second = jobs.register_comparison(*args, "origin", SPEC)
    other = h.register_study(
        *args,
        "origin",
        second["job_id"],
        study.model_copy(update={"method": "改滤波", "threshold": 0.3}),
    )
    result = json.loads(await mcp_bridge.jw_research_history(CTX, key, other["job_id"]))
    assert "无法单独归因" in result.get("attribution", ""), result
    assert {"method", "threshold", "code", "metrics"} <= result["changes"].keys()
    with pytest.raises(ValueError):
        h.lookup(run.root, run.work, {**run.scope, "thread_id": "other"}, key)
    if run.service._save_task:
        await run.service._save_task


async def test_prediction_late_missing_corrected_and_cumulative(run):
    from jw.codex_runtime import research_history as h
    from jw.codex_runtime.research_predictions import Forecast
    from jw.codex_runtime.research_checks import instant

    start = "2025-01-01T00:00Z"
    end = "2025-01-02T00:00Z"
    ts = instant(end)
    path = run.work / "work/truth.json"
    forecast = Forecast(
        issue_id="001",
        series="降水",
        start=start,
        end=end,
        issued=start,
        probability=0.9,
        observations="work/truth.json",
        min_count=2,
    )
    first = json.loads(await mcp_bridge.jw_prediction_watch(CTX, forecast))
    assert first == json.loads(await mcp_bridge.jw_prediction_watch(CTX, forecast))
    assert (
        json.loads(
            await mcp_bridge.jw_prediction_watch(
                CTX, forecast.model_copy(update={"probability": 0.1})
            )
        )["status"]
        == "blocked"
    )

    def tick(now):
        h.tick(run.root, run.service._threads, now, force=True)
        return h.lookup(run.root, run.work, run.scope, first["job_id"])

    assert tick(ts - 1)["current"]["status"] == "awaiting_truth"
    assert tick(ts + 5)["current"]["status"] == "missing"
    truth = dict(
        issue_id="001",
        start=start,
        end=end,
        observed_at="2025-01-02T01:00Z",
        complete=True,
        outcome=False,
        source="雨量计",
        revision=1,
    )
    path.write_text(json.dumps(truth))
    false_alarm = tick(ts + 3600)
    assert false_alarm["current"]["score"]["false_alarms"] == 1
    assert len(false_alarm["history"]) == 2
    assert tick(ts + 7200) == false_alarm
    path.write_text(json.dumps(dict(truth, outcome=True, revision=2)))
    result = tick(ts + 8000)
    assert result["current"]["score"]["n"] == 1
    assert result["current"]["score"]["brier"] == pytest.approx(0.01)
    second = forecast.model_copy(
        update=dict(issue_id="002", observations="work/second.json", probability=0.1)
    )
    await mcp_bridge.jw_prediction_watch(CTX, second)
    (run.work / "work/second.json").write_text(
        json.dumps(dict(truth, issue_id="002", outcome=True))
    )
    tick(ts + 8500)
    checked = tick(ts + 8600)["current"]
    assert (
        checked["score"]["missed"] == 1
        and checked["score"]["n"] == 2
        and checked["alerts"]
    )
    assert "outcome" not in checked["frames"][0]
    assert checked["frames"][-1]["delay_seconds"] == 3600


async def test_clean_package_reproduction_and_tamper(run, tmp_path):
    import zipfile, subprocess, sys
    from jw.codex_runtime.research_bundle import Package

    finish(run)
    await mcp_bridge.jw_experiment_compare(CTX, SPEC)
    result = json.loads(
        await mcp_bridge.jw_research_package(
            CTX, Package(reproduce="核对配对均值", limitations="小样本")
        )
    )
    clean = tmp_path / "clean"
    with zipfile.ZipFile(run.work / result["attachments"][0]["path"]) as z:
        z.extractall(clean)

    def replay():
        return subprocess.run(
            [sys.executable, "-I", "-S", "reproduce.py"],
            cwd=clean,
            capture_output=True,
            timeout=8,
        )

    verified = replay()
    assert verified.returncode == 0, verified.stderr
    assert list(clean.glob("replayed-*.svg"))
    (clean / SPEC.candidate).write_text("changed")
    assert replay().returncode != 0


def test_release_check_exploratory_is_not_rejection(run):
    from jw.codex_runtime.research_delivery import delivery_check
    from jw.codex_runtime.research_execution import check_stop

    finish(run)
    monitor_job = jobs._register(
        run.root,
        run.work,
        run.scope,
        "origin",
        "command",
        {"item": "id"},
        1,
        dict(status="completed"),
    )
    review = dict(kind="review", status="review_returned", manifest=[])
    check = delivery_check([monitor_job, review], run.scope["goal"], "科学验收未通过")
    assert check["status"] == "limited" and "未执行" in str(check)
    payload = dict(turn_id="origin", last_assistant_message="已结束")
    assert check_stop(run.root, run.work, run.scope, payload)["decision"] == "block"
    assert not check_stop(run.root, run.work, run.scope, payload)


def test_forecast_adapter_only_after_maturity_and_authorized(run, monkeypatch):
    from jw.flare_forecast.observations import register_forecast
    from jw.codex_runtime import research_history as history
    from jw.codex_runtime.research_checks import instant
    from jw import solar_live

    calls = []

    def catalogue():
        calls.append(True)
        return [
            {
                "begin_time": f"2025-01-0{day}T06:00:00Z",
                "end_time": f"2025-01-0{day}T07:00:00Z",
                "max_class": grade,
            }
            for day, grade in [(1, "C1.1"), (2, "M1.1"), (3, "C1.0")]
        ]

    monkeypatch.setattr(solar_live, "flare_rows", catalogue)
    monkeypatch.setattr(solar_live, "xray_rows", lambda: [])
    start, end = "2025-01-02T00:00Z", "2025-01-03T00:00Z"
    result = dict(
        attempt_id="issued",
        probabilities={"C1.0+": 0.9, "M1.0+": 0.1},
        issued_utc=start,
        prediction_window=dict(start=start, end=end),
    )
    args = (run.root, run.work, run.scope)
    issued = register_forecast(*args, "origin", result, True)
    offline = register_forecast(
        *args, "origin", dict(result, attempt_id="offline"), False
    )
    now = instant(end)
    history.tick(run.root, run.service._threads, now - 1)
    assert not calls
    history.tick(run.root, run.service._threads, now + 86400)
    assert len(calls) == 2
    assert history.lookup(*args, issued[1]["job_id"])["current"]["missed"]
    assert history.lookup(*args, offline[1]["job_id"])["current"]["status"] == "missing"
    history.lookup(*args, issued[0]["job_id"], stop=True)
    history.tick(run.root, run.service._threads, now + 86400, force=True)
    assert len(calls) == 3


def test_signal_raw_regression_weakens_then_recovers(run):
    from jw.codex_runtime import research_history as h

    finish(run)
    args = (run.root, run.work, run.scope)
    one = jobs.register_comparison(
        *args, "origin", SPEC.model_copy(update=dict(directions={"loss": "lower"}))
    )

    def change(line):
        (run.work / SPEC.candidate).write_text(AFTER.replace("a,3,", line))
        h.tick(run.root, run.service._threads, force=True)
        return h.lookup(*args, one["study_id"])["current"]

    assert change("a,4,")["status"] == "weakened"
    assert one["study_id"] in h.regression_context(run.root, run.work, THREAD)
    assert change("a,6,")["status"] == "overturned"
    assert change("a,3,")["status"] == "maintained"
    assert not h.regression_context(run.root, run.work, THREAD)


async def test_revised_report_gets_a_distinct_review_and_old_receipt_stays_invalid(
    run, monkeypatch
):
    queued = []
    monkeypatch.setattr(evidence, "_launch", lambda **job: queued.append(job))
    author = run.work / "deliverables/report.md"
    args = (run.root, run.work, THREAD, [SPEC.baseline], None)
    author.write_text("first")
    one = evidence.submit_review(*args, origin="origin")
    author.write_text("second")
    two = evidence.submit_review(*args, origin="origin")
    assert one["job_id"] != two["job_id"] and len(queued) == 2
    with pytest.raises(ValueError, match="报告已变更"):
        evidence.lookup_review(run.root, run.work, THREAD, one["receipt_id"])
    assert (
        evidence.lookup_review(run.root, run.work, THREAD, two["receipt_id"])["job_id"]
        == two["job_id"]
    )


def test_artifact_cannot_be_published_from_unbound_raw_terminal_code(run):
    service, task, context = dispatch(run)
    jobs._register(
        run.root,
        run.work,
        run.scope,
        "origin",
        "command",
        {"item": "cmd"},
        1,
        dict(status="completed"),
    )
    with pytest.raises(TaskError, match="终端退出码"):
        service.mutate(
            task,
            "complete",
            {"conclusion": "计算结束"},
            str(uuid.uuid4()),
            context=context,
        )


def test_prediction_rejects_stale_or_conflicting_revisions(run):
    from jw.codex_runtime import research_history as h
    from jw.codex_runtime.research_predictions import Forecast, issue

    start, end = "2025-01-01T00:00Z", "2025-01-02T00:00Z"
    args = (run.root, run.work, run.scope)
    spec = Forecast(
        issue_id="rain-99",
        series="rain",
        issued=start,
        start=start,
        end=end,
        probability=0.9,
        observations="work/rain.json",
    )
    key = issue(*args, "origin", spec)["job_id"]

    def change(revision, outcome):
        (run.work / spec.observations).write_text(
            json.dumps(
                dict(
                    issue_id=spec.issue_id,
                    start=start,
                    end=end,
                    observed_at=end,
                    source="instrument",
                    complete=True,
                    outcome=outcome,
                    revision=revision,
                )
            )
        )
        h.tick(run.root, run.service._threads, force=True)
        return h.lookup(*args, key)["current"]

    assert change(2, True)["truth"]
    for revision in (2, 1, 2):
        bad = change(revision, False)
        assert bad["observation_error"] and bad["truth"] is True
    corrected = change(3, False)
    assert not corrected["truth"] and corrected["score"]["n"] == 1


async def test_shell_status_failure_and_revalidation_with_evidence(run):
    from jw.codex_runtime.research_execution import launch_hint, observe

    args = run.root, run.work, run.scope
    cmd = (
        "/usr/bin/time -p /usr/bin/python3 work/peak_smoothing_study.py > work/run.log"
    )
    assert "登记" in launch_hint(*args, cmd, "origin")
    observe(
        run.root,
        run.record,
        dict(
            id="outer",
            turnId="origin",
            type="commandExecution",
            durationMs=30024,
            status="failed",
            exitCode=1,
            observedScope=run.scope["scope_id"],
            aggregatedOutput="zsh:6: read-only variable: status",
            command=cmd,
        ),
        True,
    )
    old = jobs.results(*args, ack=True)[0]
    assert old["diagnosis"] == "shell"
    (run.work / SPEC.candidate).write_text(AFTER)
    later = jobs.register_comparison(*args, "origin", SPEC)
    result = json.loads(
        await mcp_bridge.jw_research_revalidate(
            CTX,
            old["job_id"],
            later["job_id"],
            "外层变量赋值失败，已逐行核对同一批原始输出。",
        )
    )
    assert result["status"] == "superseded" and result["original_status"] == "failed"
    assert result["error"] == old["error"]
    (run.work / SPEC.candidate).write_text("edited")
    assert jobs.results(*args)[0]["status"] == "outdated"


def test_rerun_cannot_swap_protocol_or_other_dispatch(run):
    old = monitor(run)
    (run.work / "work/status.json").write_text('{"status":"failed","error":"network"}')
    jobs.advance(run.root, run.service._threads)
    jobs.results(run.root, run.work, run.scope, ack=True)
    for index, protocol in enumerate(["不同数据集", SPEC.protocol]):
        spec = SPEC.model_copy(
            update={"candidate": f"work/retry{index}.csv", "protocol": protocol}
        )
        status = f"work/retry{index}.json"
        new = monitor(run, status_file=status, comparison=spec)
        (run.work / spec.candidate).write_text(AFTER)
        (run.work / status).write_text('{"status":"completed","exit_code":0}')
        jobs.advance(run.root, run.service._threads)
        jobs.results(run.root, run.work, run.scope, ack=True)
        args = (
            run.root,
            run.work,
            run.scope,
            "origin",
            old["job_id"],
            new["job_id"],
            "网络中断，原始划分重跑并重验对照",
        )
        if not index:
            with pytest.raises(ValueError, match="更换"):
                jobs.revalidate(*args)
        else:
            with pytest.raises(ValueError):
                jobs.revalidate(
                    *args[:2], {**run.scope, "dispatch_id": "unrelated"}, *args[3:]
                )
            assert jobs.revalidate(*args)["status"] == "superseded"


def test_pair_created_in_same_run_is_not_marked_frozen_before_run(run):
    from jw.codex_runtime.research_checks import Checks

    spec = SPEC.model_copy(
        update={
            "baseline": "work/generated.csv",
            "checks": Checks(bounds={"loss": (0, 10)}),
        }
    )
    job = monitor(run, outputs=[spec.baseline], comparison=spec)
    assert monitor(run, outputs=[spec.baseline], comparison=spec) == job
    (run.work / spec.baseline).write_text(BEFORE)
    finish(run)
    jobs.advance(run.root, run.service._threads)
    item = jobs.results(run.root, run.work, run.scope)[0]
    assert item["status"] == "completed"
    manifest = run.work / item["comparison"]["artifacts"][1]["path"]
    assert json.loads(manifest.read_bytes())["frozen_before_run"] is False


def test_large_unordered_review_pairs_preserve_ids_and_full_hashes(run):
    import csv, io

    for i, path in enumerate([SPEC.baseline, SPEC.candidate]):
        order = reversed(range(4000)) if i else range(4000)
        (run.work / path).write_text(
            "clip_id,detail\n"
            + "".join(f"{n},{'x' * (38 if i else 22)}\n" for n in order)
        )
    pair = evidence.evidence_packet(run.work, [SPEC.baseline, SPEC.candidate])
    keys = [
        {r["clip_id"] for r in csv.DictReader(io.StringIO(item["text"]))}
        for item in pair
    ]
    assert keys[0] == keys[1] and 0 < len(keys[0]) < 4000
    assert pair[0]["sampling"]["id_column"] == "clip_id"
    assert sum(len(i["text"].encode()) for i in pair) <= 96000


def test_continuous_observations_required_for_negative_catalogue_result(
    run, monkeypatch
):
    from datetime import datetime, timezone
    from jw import solar_live
    from jw.flare_forecast.observations import coverage, observe
    from jw.codex_runtime.research_checks import instant

    start, end = "2025-01-02T00:00Z", "2025-01-03T00:00Z"
    spec = dict(issue_id="issue", start=start, end=end, series="GOES 24h · M1.0+")
    monkeypatch.setattr(
        solar_live,
        "flare_rows",
        lambda: [
            dict(
                begin_time=f"2025-01-0{i}T04:00Z",
                end_time=f"2025-01-0{i}T05:00Z",
                max_class="C1.2",
            )
            for i in (1, 2, 3)
        ],
    )
    samples = [
        dict(
            energy="0.1-0.8nm",
            time_tag=datetime.fromtimestamp(
                instant(start) + 60 * i, timezone.utc
            ).isoformat(),
            flux=1e-7,
        )
        for i in range(1440)
    ]
    feed = samples[:720]
    monkeypatch.setattr(solar_live, "xray_rows", lambda: feed)
    assert not coverage(run.root, "key", spec, instant(start) + 43200)
    feed[:] = samples[721:]
    assert observe(spec, instant(end) + 21600, run.root, "key") is None
    feed[:] = samples[720:]
    assert observe(spec, instant(end) + 23000, run.root, "key").outcome is False


async def test_long_review_is_only_acknowledged_after_every_page(run, monkeypatch):
    queued = []
    text = "一二三四五，复算底表。" * 600
    monkeypatch.setattr(evidence, "_launch", lambda **job: queued.append(job))
    monkeypatch.setattr(evidence, "run_isolated", AsyncMock(return_value=text))
    monkeypatch.setattr(
        "jw.codex_runtime.process.CodexAppServerProcess", lambda **k: None
    )
    handle = evidence.submit_review(
        run.root, run.work, THREAD, [SPEC.baseline], None, origin="origin"
    )
    await evidence._worker(**queued[0])
    jobs.advance(run.root, run.service._threads)
    cursor = {"job_id": handle["job_id"], "page": 1}
    combined = ""
    while cursor:
        assert jobs.outstanding(run.root, run.scope)
        raw = await mcp_bridge.jw_research_results(CTX, **cursor)
        assert len(raw.encode()) < 10000
        item = json.loads(raw)["jobs"][0]
        combined += item["review"]
        cursor = item.get("continue_with")
    assert not jobs.outstanding(run.root, run.scope)
    assert combined == text


def test_no_tools_short_delivery_check_is_bounded(run):
    from jw.codex_runtime.research_execution import check_stop

    args = run.root, run.work, run.scope
    assert not check_stop(*args, {"last_assistant_message": "讨论实验设计"})
    payload = {
        "turn_id": "origin",
        "last_assistant_message": "报告在 deliverables/analysis.md",
    }
    assert check_stop(*args, payload)["decision"] == "block"
    assert not check_stop(*args, dict(payload, stop_hook_active=True))


def test_tracker_publishes_completion_after_a_transient_reader_lock(run, monkeypatch):
    import os
    import runpy
    import sys

    script = (
        Path(__file__).resolve().parents[1]
        / "jw/subagents/core/skills/experiment-tracking/scripts/track.py"
    )
    track = runpy.run_path(str(script))["main"]
    monkeypatch.chdir(run.work)
    status = Path("work/status.json")
    replace = os.replace
    blocked = False

    def replace_with_reader(source, target):
        nonlocal blocked
        if target == status and not blocked:
            if json.loads(Path(source).read_bytes())["status"] == "completed":
                blocked = True
                raise PermissionError("status still open by the monitor")
        return replace(source, target)

    monkeypatch.setattr(os, "replace", replace_with_reader)
    assert track(status, [sys.executable, "-c", "pass"]) == 0
    assert blocked
    assert json.loads(status.read_bytes())["status"] == "completed"


async def test_real_detached_execution_survives_monitor_restart(run):
    import asyncio, sys

    runner = (
        Path(__file__).resolve().parents[1]
        / "jw/subagents/core/skills/experiment-tracking/scripts/track.py"
    )
    monitor(run)
    code = f"import time;from pathlib import Path;time.sleep(0.45);Path('work/new.csv').write_text({AFTER!r})"
    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        str(runner),
        "--background",
        "--timeout",
        "6",
        "work/status.json",
        sys.executable,
        "-c",
        code,
        cwd=run.work,
        stdout=asyncio.subprocess.PIPE,
    )
    launch, _ = await asyncio.wait_for(proc.communicate(), 5)
    assert (
        proc.returncode == 0 and json.loads(launch)["status_file"] == "work/status.json"
    )
    run.record["completedTurns"] = {"origin": "completed"}
    run.service._active_turns.clear()
    run.service._write_state_payload(run.service._build_state_payload())
    restarted = CodexRuntimeService(state_dir=run.root)
    restarted.start_turn = AsyncMock()
    # Allow the six-second command budget plus monitor and process startup.
    async with asyncio.timeout(10):
        while not restarted.start_turn.await_count:
            await jobs.reconcile(restarted)
            if not restarted.start_turn.await_count:
                await asyncio.sleep(0.05)
    await jobs.reconcile(restarted)
    restarted.start_turn.assert_awaited_once()
    job = jobs.results(run.root, run.work, run.scope, ack=True)[0]
    assert job["comparison"]["paired_n"] == 3
    if restarted._save_task:
        await restarted._save_task
