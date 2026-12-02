from __future__ import annotations

import asyncio
import json
import threading
from pathlib import Path

import pytest

import jw.data_source_registrations as registrations_module
import jw.update_center as update_center_module
from jw import solar_data_catalog
from jw.update_center import UpdateCenter


async def _wait_for_idle(center: UpdateCenter, kind: str) -> dict:
    for _ in range(200):
        snapshot = center.snapshot_kind(kind)
        if not snapshot["is_running"]:
            return snapshot
        await asyncio.sleep(0.01)
    raise AssertionError(f"{kind} update did not finish")


@pytest.mark.asyncio
async def test_data_update_versions_payloads_and_marks_unchanged(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    workspace = tmp_path / "workspace"
    monkeypatch.setattr(update_center_module, "WORKSPACE_ROOT", workspace)
    monkeypatch.setattr(update_center_module, "DATA_DIR", tmp_path / "state")
    monkeypatch.setattr(registrations_module, "WORKSPACE_ROOT", workspace)
    monkeypatch.setenv("JW_UPDATE_SCHEDULER", "0")

    payload = b"date,value\n2020-01,10\n"
    monkeypatch.setattr(
        solar_data_catalog,
        "_acquire_silso",
        lambda: (payload, {"source_url": "https://example.test/silso.csv"}),
    )

    center = UpdateCenter()
    outcome, _snapshot = await center.start_update(
        "data", trigger="manual", item_ids=["silso-monthly-total-v2"]
    )
    assert outcome == "started"
    snapshot = await _wait_for_idle(center, "data")
    run = snapshot["last_run"]
    assert run["status"] == "ok"
    assert run["summary"]["updated_count"] == 1
    assert run["items"][0]["sha256"]
    first_relative = Path(run["items"][0]["data_path"])
    first_path = workspace / "projects/default/shared/data" / first_relative
    assert first_path.is_file()
    assert "updates" not in first_path.as_posix()
    provenance_path = first_path.with_name(f"{first_path.name}.provenance.json")
    provenance = json.loads(provenance_path.read_text(encoding="utf-8"))
    assert provenance["data_sha256"] == run["items"][0]["sha256"]
    assert provenance["provenance"]["update_trigger"] == "manual"

    outcome, _snapshot = await center.start_update(
        "data", trigger="manual", item_ids=["silso-monthly-total-v2"]
    )
    assert outcome == "started"
    snapshot = await _wait_for_idle(center, "data")
    assert snapshot["last_run"]["summary"]["unchanged_count"] == 1
    assert Path(snapshot["last_run"]["items"][0]["data_path"]) == first_relative

    payload = b"date,value\n2020-01,11\n"
    outcome, _snapshot = await center.start_update(
        "data", trigger="manual", item_ids=["silso-monthly-total-v2"]
    )
    assert outcome == "started"
    snapshot = await _wait_for_idle(center, "data")
    assert snapshot["last_run"]["summary"]["updated_count"] == 1
    assert Path(snapshot["last_run"]["items"][0]["data_path"]) != first_relative
    assert "updates" in snapshot["last_run"]["items"][0]["data_path"]


@pytest.mark.asyncio
async def test_snapshot_stays_running_until_receipt_is_durable(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    workspace = tmp_path / "workspace"
    monkeypatch.setattr(update_center_module, "WORKSPACE_ROOT", workspace)
    monkeypatch.setattr(update_center_module, "DATA_DIR", tmp_path / "state")
    monkeypatch.setattr(registrations_module, "WORKSPACE_ROOT", workspace)

    payload = b"date,value\n2020-01,10\n"
    monkeypatch.setattr(
        solar_data_catalog,
        "_acquire_silso",
        lambda: (payload, {"source_url": "https://example.test/silso.csv"}),
    )

    original_record = update_center_module._record_finished_run
    write_started = threading.Event()
    allow_write = threading.Event()

    def slow_record(kind: str, run: dict) -> None:
        write_started.set()
        if not allow_write.wait(timeout=5):
            raise RuntimeError("test did not release receipt write")
        original_record(kind, run)

    monkeypatch.setattr(update_center_module, "_record_finished_run", slow_record)

    center = UpdateCenter()
    outcome, _snapshot = await center.start_update(
        "data", trigger="manual", item_ids=["silso-monthly-total-v2"]
    )
    assert outcome == "started"
    assert await asyncio.to_thread(write_started.wait, 2)

    snapshot = center.snapshot_kind("data")
    assert snapshot["is_running"] is True
    assert snapshot["last_run"] is None

    allow_write.set()
    snapshot = await _wait_for_idle(center, "data")
    assert snapshot["last_run"]["status"] == "ok"


@pytest.mark.asyncio
async def test_data_update_continues_after_single_dataset_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    workspace = tmp_path / "workspace"
    monkeypatch.setattr(update_center_module, "WORKSPACE_ROOT", workspace)
    monkeypatch.setattr(update_center_module, "DATA_DIR", tmp_path / "state")
    monkeypatch.setattr(registrations_module, "WORKSPACE_ROOT", workspace)

    monkeypatch.setattr(
        solar_data_catalog,
        "_acquire_silso",
        lambda: (_ for _ in ()).throw(OSError("upstream unavailable")),
    )
    monkeypatch.setattr(
        solar_data_catalog,
        "_acquire_silso_smoothed",
        lambda: (b"date,value\n2020-01,10\n", {"source_url": "x"}),
    )

    center = UpdateCenter()
    await center.start_update(
        "data",
        trigger="manual",
        item_ids=["silso-monthly-total-v2", "silso-monthly-smoothed-v2"],
    )
    snapshot = await _wait_for_idle(center, "data")
    assert snapshot["last_run"]["status"] == "partial"
    statuses = {item["id"]: item["status"] for item in snapshot["last_run"]["items"]}
    assert statuses == {
        "silso-monthly-total-v2": "failed",
        "silso-monthly-smoothed-v2": "updated",
    }


@pytest.mark.asyncio
async def test_literature_update_syncs_enabled_feeds_and_records_receipt(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(update_center_module, "DATA_DIR", tmp_path / "state")

    feeds = [
        {
            "id": "custom_direction",
            "title_zh": "自定义方向",
            "query": "solar test",
            "providers": ["arxiv"],
            "enabled": True,
        },
        {
            "id": "disabled_direction",
            "title_zh": "停用方向",
            "query": "solar disabled",
            "providers": ["arxiv"],
            "enabled": False,
        },
    ]
    calls: list[str] = []

    from knowledge_base import literature as literature_module
    from knowledge_base import store as store_module

    monkeypatch.setattr(
        literature_module,
        "load_literature_feeds",
        lambda *args, **kwargs: {
            "schema_version": "literature-feed-catalog-v1",
            "path": "memory",
            "feeds": feeds,
        },
    )

    def fake_sync(store, feed_id: str):
        assert store is fake_store
        calls.append(feed_id)
        return {
            "feed_id": feed_id,
            "status": "ok",
            "count": 7,
            "new_source_count": 3,
            "new_family_count": 2,
            "provider_diagnostics": {},
        }

    class FakeStore:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

    fake_store = FakeStore()
    monkeypatch.setattr(literature_module, "sync_literature_feed", fake_sync)
    monkeypatch.setattr(store_module, "KnowledgeStore", lambda: fake_store)

    center = UpdateCenter()
    outcome, _snapshot = await center.start_update("literature", trigger="manual")
    assert outcome == "started"
    snapshot = await _wait_for_idle(center, "literature")
    assert calls == ["custom_direction"]
    run = snapshot["last_run"]
    assert run["status"] == "ok"
    assert run["summary"]["result_count"] == 7
    assert run["summary"]["new_source_count"] == 3
    assert run["items"][0]["status"] == "ok"


def test_daily_due_rules_count_manual_same_day(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("JW_UPDATE_HOUR_UTC", "3")
    monkeypatch.setenv("JW_DATA_AUTO_UPDATE", "1")
    now = update_center_module.datetime(2026, 3, 8, 4, tzinfo=update_center_module.UTC)
    due, next_due = update_center_module._due_and_next(
        "data", {"last_run": None}, running=False, now=now
    )
    assert due is True
    state = {
        "last_run": {
            "started_at": "2026-03-08T01:00:00+00:00",
            "finished_at": "2026-03-08T01:10:00+00:00",
        }
    }
    due, next_due = update_center_module._due_and_next(
        "data", state, running=False, now=now
    )
    assert due is False
    assert next_due is not None
    assert next_due.startswith("2026-03-09T03:00:00")
    state["last_run"]["finished_at"] = "2026-03-07T04:00:00+00:00"
    due, _next_due = update_center_module._due_and_next(
        "data", state, running=False, now=now
    )
    assert due is True


@pytest.mark.asyncio
async def test_scheduler_starts_due_automatic_updates(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[str] = []

    class FakeCenter:
        def due(self, kind: str) -> bool:
            return True

        async def start_update(self, kind: str, *, trigger: str, item_ids=None):
            calls.append(f"{kind}:{trigger}")
            return "started", {}

    monkeypatch.setattr(update_center_module, "_CENTER", FakeCenter())
    task = asyncio.create_task(
        update_center_module.run_update_scheduler(initial_delay=0)
    )
    await asyncio.sleep(0.05)
    task.cancel()
    await asyncio.gather(task, return_exceptions=True)

    assert calls == ["data:automatic", "literature:automatic"]
