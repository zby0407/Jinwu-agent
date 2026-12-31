import asyncio
import json
import subprocess
import sys
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from jw.codex_runtime import evidence, mcp_bridge, process
from jw.codex_runtime.research_control import save_scope


def caller(native_id="native"):
    meta = SimpleNamespace(model_dump=lambda: {"threadId": native_id})
    return SimpleNamespace(request_context=SimpleNamespace(meta=meta))


async def review(ctx=None, **kwargs):
    result = json.loads(
        await mcp_bridge.jw_evidence_review(ctx=ctx or caller(), **kwargs)
    )
    assert result["scientific_acceptance"] is False
    return result


@pytest.fixture
def bound(tmp_path, monkeypatch):
    root, workspace = tmp_path / "runtime", tmp_path / "workspace"
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(root))
    monkeypatch.setattr("jw.config.get_effective_config", lambda: None)
    monkeypatch.setattr(process, "CodexAppServerProcess", SimpleNamespace)
    scope = {
        "thread_id": "science",
        "scope_id": "first",
        "mode": "review",
        "research": True,
        "goal": "Improve the estimate",
        "request": "author commentary",
    }
    save_scope(root, workspace, scope)
    record = {"cwd": str(workspace), "model": "test", "provider": "openai"}
    threads = {
        "science": {**record, "codexThreadId": "native"},
        "other": {**record, "codexThreadId": "other-native"},
    }
    (root / "runtime-state.json").write_text(json.dumps({"threads": threads}))
    (workspace / "work").mkdir(parents=True)
    (workspace / "work/raw.csv").write_text("value\n42\n")
    (workspace / "work/run.py").write_text("print(42)")
    return root, workspace, scope


@pytest.fixture
def jobs(monkeypatch):
    queued = []
    monkeypatch.setattr(evidence, "_launch", lambda **job: queued.append(job))
    return queued


async def test_direct_review_still_waits_and_caches_only_unchanged_files(
    bound, monkeypatch
):
    root, workspace, scope = bound
    run = AsyncMock(return_value="review")
    monkeypatch.setattr(evidence, "run_isolated", run)
    args = (
        workspace,
        scope["thread_id"],
        ["work/raw.csv"],
        SimpleNamespace(state_dir=root),
        None,
    )
    result = await evidence.independent_review(*args)
    assert result["status"] == "review_returned"
    assert result == await evidence.independent_review(*args)
    run.assert_awaited_once()
    assert evidence.review_status(*bound)["status"] == "review_returned"
    (workspace / "work/raw.csv").write_text("updated")
    assert evidence.review_status(*bound)["status"] == "unreviewed"


async def test_concurrent_submissions_share_pending_and_retrieve_review(
    bound, jobs, monkeypatch
):
    root, workspace, scope = bound
    run = AsyncMock(return_value="Check sample size.")
    monkeypatch.setattr(evidence, "run_isolated", run)
    # Windows may give both submissions the same timestamp and deadline.
    now = evidence.time.time()
    monkeypatch.setattr(evidence, "time", SimpleNamespace(time=lambda: now))
    first, second = await asyncio.gather(
        review(files=["work/run.py", "work/raw.csv"]),
        review(files=["work//raw.csv", "work/run.py"]),
    )
    assert first == second
    assert first["status"] == "pending"
    key = first["receipt_id"]
    assert (await review(receipt_id=key)) == first
    assert evidence.review_status(*bound)["status"] == "pending"
    assert len(jobs) == 1
    run.assert_not_called()
    await evidence._worker(**jobs[0])
    run.assert_awaited_once()
    args = run.await_args.kwargs
    assert not args["tools"]
    assert "author commentary" not in args["prompt"]
    assert "42" in args["prompt"]
    assert scope["goal"] in args["prompt"]
    result = await review(receipt_id=key)
    assert result["status"] == "review_returned"
    assert result["review"] == "Check sample size."
    assert evidence.review_status(*bound)["status"] == "review_returned"
    assert await review(files=["work/run.py", "work/raw.csv"]) == result
    later = {**scope, "scope_id": "later"}
    save_scope(root, workspace, later)
    assert await review(receipt_id=key) == result
    assert evidence.review_status(root, workspace, later)["status"] == "unreviewed"
    (workspace / "work/raw.csv").write_text("value\n43\n")
    assert (await review(receipt_id=key))["status"] == "unreviewed"
    assert evidence.review_status(*bound)["outdated"] == [key]
    assert len(jobs) == 1


@pytest.mark.parametrize(
    "failure", ["before", "revoked", "during", "scope", "timeout", "error", "empty"]
)
async def test_failed_or_stale_review_never_publishes(
    bound, jobs, monkeypatch, failure
):
    root, workspace, scope = bound
    source = workspace / "work/raw.csv"
    original = source.read_bytes()
    submitted = await review(files=["work/raw.csv"])

    async def infer(**kwargs):
        if failure == "during":
            source.write_text("replacement")
        if failure == "scope":
            save_scope(root, workspace, {**scope, "scope_id": "revoked"})
        if failure == "timeout":
            raise TimeoutError
        if failure == "error":
            raise RuntimeError("private failure")
        return " " if failure == "empty" else "must not be published"

    run = AsyncMock(side_effect=infer)
    monkeypatch.setattr(evidence, "run_isolated", run)
    if failure == "before":
        source.write_text("replacement")
    if failure == "revoked":
        save_scope(root, workspace, {**scope, "mode": "clarify"})
    await evidence._worker(**jobs[0])
    assert run.await_count == (0 if failure in {"before", "revoked"} else 1)
    source.write_bytes(original)
    save_scope(root, workspace, scope)
    result = await review(receipt_id=submitted["receipt_id"])
    assert result["status"] == "unreviewed"
    assert "review" not in result
    assert result["error"]
    assert "private failure" not in result["error"]
    assert evidence.review_status(*bound)["status"] == "unreviewed"
    assert len(jobs) == 1


async def test_status_requires_bound_caller_and_cannot_submit(bound, jobs, monkeypatch):
    root, workspace, scope = bound
    (workspace / "work/link.csv").symlink_to(workspace / "work/raw.csv")
    monkeypatch.setattr(evidence, "run_isolated", AsyncMock(return_value="private"))
    key = (await review(files=["work/raw.csv"]))["receipt_id"]
    await evidence._worker(**jobs[0])
    for kwargs in [
        {"ctx": caller("unknown"), "receipt_id": key},
        {"ctx": caller("other-native"), "files": ["work/raw.csv"]},
        {"files": ["work/link.csv"]},
        {"receipt_id": "../" + key},
        {"receipt_id": key, "files": ["work/run.py"]},
    ]:
        assert (await review(**kwargs))["status"] == "unreviewed"
    for change in [{"mode": "clarify"}, {"goal": "other"}, {"thread_id": "other"}]:
        save_scope(root, workspace, {**scope, **change})
        ctx = caller("other-native") if "thread_id" in change else caller()
        result = await review(ctx, receipt_id=key)
        assert result["status"] == "unreviewed"
        assert "review" not in result
    assert len(jobs) == 1


async def test_failed_launch_is_terminal(bound, monkeypatch):
    def fail(**kwargs):
        raise OSError

    monkeypatch.setattr(evidence, "_launch", fail)
    result = await review(files=["work/raw.csv"])
    assert result["status"] == "unreviewed"
    assert result == await review(receipt_id=result["receipt_id"])


async def test_orphaned_job_expires_without_resubmission(bound, jobs, monkeypatch):
    pending = await review(files=["work/raw.csv"])
    monkeypatch.setattr(evidence.time, "time", lambda: pending["deadline"] + 1)
    result = await review(receipt_id=pending["receipt_id"])
    assert result["status"] == "unreviewed"
    assert result["error"]
    assert evidence.review_status(*bound)["status"] == "unreviewed"
    assert len(jobs) == 1


def test_worker_finishes_after_submitting_event_loop_exits(bound, monkeypatch):
    children = []
    popen = subprocess.Popen
    offline = """
import runpy
from jw.codex_runtime import isolated, process
async def stub(**kwargs):
    assert not kwargs['tools'] and '42' in kwargs['prompt']
    return 'offline review'
isolated.run_isolated = stub
process.CodexAppServerProcess = lambda **kwargs: None
runpy.run_module('jw.codex_runtime.evidence', run_name='__main__')
"""

    def launch(command, **kwargs):
        assert command == [sys.executable, "-m", "jw.codex_runtime.evidence"]
        assert kwargs["start_new_session"]
        assert kwargs["stdout"] == subprocess.DEVNULL
        children.append(popen([sys.executable, "-c", offline], **kwargs))
        return children[-1]

    monkeypatch.setattr(evidence.subprocess, "Popen", launch)
    result = asyncio.run(review(files=["work/raw.csv"]))
    assert result["status"] == "pending"
    assert children[0].wait(timeout=15) == 0
    assert (
        asyncio.run(review(receipt_id=result["receipt_id"]))["review"]
        == "offline review"
    )
