import csv
import io
import json
import hashlib
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace

import pytest

from jw.codex_runtime import flare_table as ft
from jw.codex_runtime import mcp_bridge
from jw.codex_runtime.research_control import turn_scope, save_scope
from jw.tasks.inputs import UPLOAD_HEADER
from jw.workspaces import ensure_thread_workspace


START = datetime(2024, 1, 1, tzinfo=timezone.utc)


def issue(i):
    return (START + timedelta(hours=6 * i)).isoformat()


def table(n, changes=None):
    buffer = io.StringIO()
    writer = csv.DictWriter(buffer, fieldnames=sorted(ft.COLUMNS))
    writer.writeheader()
    for i in range(n):
        row = dict.fromkeys(ft.COLUMNS, 0)
        row.update(issue_utc=issue(i), threshold=0.6, valid=1)
        row.update((changes or {}).get(i, {}))
        writer.writerow(row)
    return buffer.getvalue().encode()


CROSS = dict(AR_24h_strong=1, rolling_SHAP_score=0.59, rolling_AR_adjusted_score=0.6)
REPEAT = dict(Mplus_24h=1, repeat_Mplus_24h=1)


def test_supplied_alarms_and_missing_event_catalog():
    data = table(
        3,
        {
            0: {"rolling_SHAP_alarm": 1, **REPEAT},
            1: {"valid": 0, **REPEAT},
            2: {"rolling_SHAP_score": 0.8},
        },
    )
    result = ft.audit(data)
    base = result["modes"]["rolling"]
    update = base["variants"]["cross"]
    assert base["baseline"]["repeat_n"] == 1
    assert base["score_alarm_disagreements"] == 2
    assert base["baseline"]["tss"] == 1
    assert update["events"] is None
    assert update["budget"]["first_conflict"] == issue(0)
    assert "缺少事件表" in ft.report(result)
    assert "预算冲突" in ft.report(result)
    assert ft.audit(table(1))["modes"]["rolling"]["baseline"]["tss"] is None


def test_unknown_labels_cannot_release_pending_supplements():
    # At i=1006, only 999 valid negatives have matured. At i=1007 we can
    # add one, even when this issue will later be declared invalid.
    changes = {i: CROSS for i in range(1006, 1016)}
    changes[1007] = {**CROSS, "valid": 0}

    def accepted():
        result = ft.audit(table(1016, changes))
        return [
            a["issue"]
            for a in result["modes"]["rolling"]["variants"]["cross"]["additions"]
        ]

    assert accepted() == [issue(1007), issue(1015)]
    changes[1007] = {**CROSS, **REPEAT}
    assert accepted() == [issue(1007), issue(1015)]
    changes[1007] = CROSS
    assert accepted() == [issue(1007)]


def test_earliest_event_hit_across_overlapping_windows_and_72h_boundary():
    # Events exactly at the right endpoint are excluded from a window.
    changes = {i: dict(Mplus_24h=1) for i in range(1005, 1009)}
    changes.update({i: REPEAT for i in range(1017, 1021)})
    changes[1017] = {**CROSS, **REPEAT}
    changes[1018] = {"rolling_SHAP_alarm": 1, **REPEAT}
    data = table(1022, changes)
    events = f"start_utc,GOES_class\n{issue(1008)},M1.1\n{issue(1020)},X1.2\n{issue(1020)},X1.2\n".encode()
    result = ft.audit(data, events)
    counts = result["modes"]["rolling"]["variants"]["cross"]["events"]
    assert (counts["new"], counts["earlier"], counts["redundant"]) == (0, 1, 0)
    assert counts["details"][0]["hours_gained"] == 6
    changes[1018] = REPEAT
    result = ft.audit(table(1022, changes), events)
    assert result["modes"]["rolling"]["variants"]["cross"]["events"]["new"] == 1
    with pytest.raises(ValueError, match="事件表与标签不符"):
        ft.audit(
            data,
            events.splitlines(keepends=True)[0] + events.splitlines(keepends=True)[1],
        )


@pytest.mark.parametrize(
    "bad",
    [
        {"valid": 2},
        {"repeat_Mplus_24h": 1},
        {"issue_utc": issue(0)},
        {"issue_utc": issue(3)},
        {"issue_utc": "2024-01-01T06:00:00"},
        {"annual_SHAP_score": "nan"},
        {"threshold": 1.01},
    ],
)
def test_invalid_inputs_fail_closed(bad):
    with pytest.raises(ValueError):
        ft.audit(table(3, {1: bad}))


def test_rank_thresholds_use_only_settled_prior_negatives():
    jan = 366 * 4
    changes = {
        300: CROSS,
        500: {**CROSS, "rolling_SHAP_score": 0.55, "rolling_AR_adjusted_score": 0.5},
        jan - 7: {**CROSS, "rolling_SHAP_score": 0.58},
        jan: {**CROSS, "rolling_SHAP_score": 0.56, "rolling_AR_adjusted_score": 0.49},
    }

    def run():
        result = ft.audit(table(jan + 10, changes), compare=True)
        return result["modes"]["rolling"]["variants"]

    variants = run()
    assert variants["raw"]["additions"][0]["issue"] == issue(jan)
    assert not variants["adjusted"]["additions"]
    assert variants["raw"]["budget"]["cutoffs"]["2025"]["settled_negatives"] == jan - 7
    for i in (jan - 7, jan, jan + 1):
        changes[i] = {**changes.get(i, {}), **REPEAT}
    changed = run()
    assert changed["raw"]["budget"]["cutoffs"] == variants["raw"]["budget"]["cutoffs"]
    assert changed["raw"]["additions"][0]["issue"] == issue(jan)


@pytest.mark.asyncio
async def test_mcp_uses_registered_uploads_and_honors_read_only(tmp_path, monkeypatch):
    monkeypatch.setenv("JW_CODEX_RUNTIME_STATE_DIR", str(tmp_path))
    root = Path(ensure_thread_workspace("worker", tmp_path, shared=True).workspace)
    (tmp_path / "runtime-state.json").write_text(
        json.dumps(
            {"threads": {"worker": {"cwd": str(root), "codexThreadId": "native"}}}
        )
    )
    ctx = SimpleNamespace(
        request_context=SimpleNamespace(
            meta=SimpleNamespace(model_dump=lambda: {"threadId": "native"})
        )
    )
    data = table(3)
    path = "inputs/forecast.csv"
    (root / path).write_bytes(data)
    (root / "input_manifest.json").write_text(
        json.dumps(
            {"inputs": [dict(path=path, sha256=hashlib.sha256(data).hexdigest())]}
        )
    )

    def bind(text):
        scope = turn_scope(root, "worker", text + UPLOAD_HEADER + "- /" + path, {})
        save_scope(tmp_path, root, scope, session_id="native")

    async def call(path=path, save=False):
        return json.loads(
            await mcp_bridge.jw_flare_table_audit(ctx, path, save_report=save)
        )

    bind("只复核耀斑预报")
    assert (await call(save=True))["status"] == "blocked"
    assert (await call())["status"] == "ok"
    assert (await call("inputs/old.csv"))["status"] == "blocked"
    bind("耀斑预报回测")
    result = await call(save=True)
    report = root / result["artifact"]
    assert report.read_text(encoding="utf-8").startswith(result["report"])
    assert (await call(save=True)) == result
    report.write_text("已编辑", encoding="utf-8")
    assert (await call(save=True))["status"] == "blocked"
    assert report.read_text(encoding="utf-8") == "已编辑"
    (root / path).write_bytes(data + b"\n")
    assert (await call())["status"] == "blocked"


def test_portable_report_does_not_overwrite_existing_files(tmp_path, monkeypatch):
    monkeypatch.setattr("jw.tasks.service._DIRFD_OPEN", False)
    rel = ft._save_report(tmp_path, "报告")
    assert ft._save_report(tmp_path, "报告") == rel
    dest = tmp_path / rel
    dest.write_text("本地修改", encoding="utf-8")
    with pytest.raises(ValueError, match="保留原件"):
        ft._save_report(tmp_path, "报告")
    assert dest.read_text(encoding="utf-8") == "本地修改"


def test_portable_report_rejects_linked_directory(tmp_path, monkeypatch):
    monkeypatch.setattr("jw.tasks.service._DIRFD_OPEN", False)
    other = tmp_path / "other"
    other.mkdir()
    try:
        (tmp_path / "deliverables").symlink_to(other, target_is_directory=True)
    except OSError:
        pytest.skip("Directory symlinks are unavailable")
    with pytest.raises(OSError):
        ft._save_report(tmp_path, "test")
    assert not list(other.iterdir())
