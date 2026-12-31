import csv
import hashlib
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from jw.codex_runtime import flare_replay as replay
from jw.codex_runtime import mcp_bridge, service
from jw.codex_runtime.research_control import save_scope, turn_scope


@pytest.fixture
def work(tmp_path, monkeypatch):
    root = tmp_path / "runtime"
    root.mkdir()
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(root))
    monkeypatch.setattr("jw.skill_settings.disabled_skill_names", lambda: set())
    work = tmp_path / "projects/local/runs/run_test"
    work.mkdir(parents=True)
    (work / "task.json").write_text(
        json.dumps({"thread_id": "a", "research_question": "全日面耀斑预测"})
    )
    return root, work


def grant(work, text):
    root, cwd = work
    scope = turn_scope(cwd, "a", text, {})
    parent = replay.selected(root, cwd.parent.parent)
    if scope["flare_reuse"] and parent:
        scope["flare_baseline"] = parent.name
    save_scope(root, cwd, scope)
    return scope


@pytest.mark.asyncio
async def test_approval_timeout_clears_pending_without_grant(tmp_path, monkeypatch):
    runtime = service.CodexRuntimeService(state_dir=tmp_path)
    runtime._threads["a"] = {"codexThreadId": "c", "threadId": "a"}
    monkeypatch.setattr(
        service.asyncio, "wait_for", AsyncMock(side_effect=TimeoutError)
    )
    result = await runtime._handle_server_request(
        1, "item/commandExecution/requestApproval", {"threadId": "c"}
    )
    assert result == {"decision": "decline"}
    assert not runtime._pending_approvals and not runtime._approval_waiters
    assert runtime._events["a"][-1]["type"] == "approval.resolved"
    assert runtime._events["a"][-1]["approval"]["reason"] == "timeout"


@pytest.mark.asyncio
async def test_inspect_bound_caller_and_grants(work):
    root, cwd = work
    grant(work, "复核全日面预测")
    (root / "runtime-state.json").write_text(
        json.dumps({"threads": {"a": {"cwd": str(cwd), "codexThreadId": "native"}}})
    )
    ctx = SimpleNamespace(
        request_context=SimpleNamespace(
            meta=SimpleNamespace(model_dump=lambda: {"threadId": "native"})
        )
    )
    result = json.loads(await mcp_bridge.jw_flare_replay(ctx))
    assert result["status"] == "inspected" and result["current"] is None
    assert not result["contrast_authorized"]
    ctx.request_context.meta = None
    assert json.loads(await mcp_bridge.jw_flare_replay(ctx))["status"] == "blocked"


def test_grants_are_explicit_and_never_inherited(work):
    root, cwd = work
    initial = grant(work, "复用耀斑项目基线，授权一轮耀斑对照")
    assert initial["flare_reuse"] and initial["flare_contrast"]
    for text in (
        "继续",
        "是否授权一轮耀斑对照？",
        "不要复用耀斑项目基线",
        "解释“授权一轮耀斑对照”",
    ):
        scope = turn_scope(cwd, "a", text, initial)
        assert not scope["flare_reuse"] and not scope["flare_contrast"]
    assert not grant(work, "只读复核，授权一轮耀斑对照")["flare_contrast"]
    with pytest.raises(ValueError, match="未授权"):
        replay.execute(root, cwd, "a", "contrast", "current")
    with pytest.raises(ValueError, match="无效"):
        replay.execute(root, cwd, "other", "diagnose", "current")
    with pytest.raises(ValueError, match="不能隐式"):
        replay.execute(root, cwd, "a", "diagnose", "baseline")


def test_holdout_and_link_refusal_before_calculation(work, tmp_path):
    root, cwd = work
    grant(work, "复核已有实验")
    sub = cwd / "work/replay"
    sub.mkdir(parents=True)
    outside = tmp_path / "outside"
    outside.write_text("not a snapshot")
    receipt = sub / "receipt.json"
    receipt.symlink_to(outside)
    with pytest.raises(OSError):
        replay.execute(root, cwd, "a", "diagnose", "current")
    receipt.unlink()
    receipt.write_text(
        json.dumps(
            {
                "input_sha256": {
                    "catalog/sci_xrsf-l2-flrpt_geo_y2021_v1.csv": "f",
                    "xrs/test": "f",
                }
            }
        )
    )
    (sub / "predictions.csv").write_text("not scored")
    with pytest.raises(ValueError, match="预留期"):
        replay.execute(root, cwd, "a", "diagnose", "current")
    assert not (cwd / "deliverables").exists()


@pytest.fixture
def synthetic(work, monkeypatch):
    nc = pytest.importorskip("netCDF4")
    np = pytest.importorskip("numpy")
    pytest.importorskip("sklearn")
    pytest.importorskip("pandas")
    monkeypatch.syspath_prepend(str(replay.SCRIPT.parent))
    import full_disk_data as data
    import run_full_disk_backtest as runner

    _, cwd = work
    inputs = cwd / "inputs"
    (inputs / "catalog").mkdir(parents=True)
    (inputs / "xrs").mkdir()
    start = data.minute("2014-01-01")
    with (inputs / "catalog/sci_xrsf-l2-flrpt_geo_y2014_v1.csv").open(
        "w", encoding="utf-8", newline=""
    ) as f:
        writer = csv.writer(f)
        writer.writerow(["start_time", "time", "flare_id", "flare_class"])
        for day in range(1, 180, 6):
            t = start + day * 1440 + 25
            writer.writerow([data.utc(t), data.utc(t + 7), day, "M1.1"])
    with nc.Dataset(inputs / "xrs/sci_xrsf-l2-avg1m_g15_y2014_v1.nc", "w") as ds:
        n = 181 * 1440
        ds.createDimension("time", n)
        for name, kind, values in (
            ("time", "f8", (start + np.arange(n)) * 60),
            ("xrsb_flux", "f4", 1e-7),
            ("xrsb_flag", "u2", 0),
        ):
            v = ds.createVariable(name, kind, ("time",))
            v[:] = values
        ds["time"].units = "seconds since 1970-01-01 00:00:00 UTC"
        ds["xrsb_flux"].units = "W/m2"
        ds["xrsb_flag"].flag_meanings = "good_data bad_data"
    out = cwd / "work/replay"
    dates = ["2014-04-02", "2014-04-22", "2014-05-12", "2014-06-01", "2014-06-22"]
    runner.run(inputs, out, dates, 15, 0.1)
    return inputs, out


def test_registered_baseline_read_only_contrast_and_tampering(work, synthetic):
    root, cwd = work
    inputs, out = synthetic
    key = replay.register(root, cwd.parent.parent, inputs, out)
    assert replay.selected(root, cwd.parent.parent).name == key
    assert not replay.selected(root, cwd.parents[2] / "other")
    grant(work, "复用耀斑项目基线，只读复核")
    response = replay.execute(root, cwd, "a", "diagnose", "baseline")
    assert response["status"] == "ok" and response["parent_sha256"] == key
    assert response["research_genui"]["hypotheses"][0]["status"] == "inconclusive"
    assert "artifacts" not in response and not (cwd / "deliverables").exists()
    grant(work, "复用耀斑项目基线，授权一轮耀斑对照")
    result = replay.execute(root, cwd, "a", "contrast", "baseline")
    assert not result["scientific_acceptance"]
    diag, pred = (cwd / f for f in result["artifacts"])
    assert hashlib.sha256(diag.read_bytes()).hexdigest() == result["receipt_sha256"]
    assert json.loads(diag.read_bytes())["candidate"] == "flux_recent"
    with pred.open() as stream:
        for row in csv.DictReader(stream):
            assert float(row["flux_recent_m"]) <= float(row["flux_recent_c"])
            assert row["alarm_flux_recent_m"] in ("0", "1")
    with pytest.raises(ValueError, match="额度已用"):
        replay.execute(root, cwd, "a", "contrast", "baseline")
    (out / "predictions.csv").write_text("changed")
    with pytest.raises(ValueError, match="prediction hash mismatch"):
        replay.execute(root, cwd, "a", "diagnose", "current")


def test_single_cluster_is_not_training_authority(work, monkeypatch):
    np = pytest.importorskip("numpy")
    pd = pytest.importorskip("pandas")
    pytest.importorskip("sklearn")
    monkeypatch.syspath_prepend(str(replay.SCRIPT.parent))
    import flare_protocol as protocol

    start = protocol.data.minute("2017-02-08")
    rows = pd.DataFrame({"split": ["train"] * 5, "t": start + np.arange(5) * 360})
    events = pd.DataFrame(
        {"start_time": [start + 900, start + 1300], "strength": [11, 12]}
    )
    profile, issues = protocol.development_profile(rows, events, np.ones(5), 2017)
    assert profile["train"]["m"] == {"positive": 4, "clusters": 1}
    assert profile["train"]["incomplete_history"] == 5
    assert issues
