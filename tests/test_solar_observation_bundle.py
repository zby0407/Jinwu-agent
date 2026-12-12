"""Tests for bounded SolarMonitor time-range observation bundles."""

from __future__ import annotations

import copy
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

import jw.solar_observations as obs
from jw.solar_observation_bundle import (
    BUNDLE_SCHEMA_VERSION,
    HARD_IMAGE_CAP,
    build_observation_bundle,
)


def _ms(year: int, month: int, day: int, hour: int = 0, minute: int = 0) -> int:
    return int(datetime(year, month, day, hour, minute, tzinfo=UTC).timestamp() * 1000)


def _manifest(date: str) -> dict:
    year, month, day = date[:4], date[4:6], date[6:8]
    return {
        "status": "ok",
        "date": date,
        "utc_today": "20261212",
        "has_data": True,
        "warning": None,
        "source_url": f"https://solarmonitor.org/generated/{year}/{month}/{day}/manifest.json",
        "issue_time": [f"{day}-Dec-2026 00:30 UT", f"{day}-Dec-2026 08:30 UT"],
        "ar_summary": [{"number": "14587", "pos": ["S04E18", '(-301",-70")']}],
        "ch_summary": [],
        "forecast": [],
        "fd": {"shmi_maglc": f"shmi_maglc_fd_{date}_065830.png"},
        "ch": {},
        "pr": {"shmi_maglc": f"shmi_maglc_pr_{date}_065830.png"},
        "fits": {},
        "thmb": [],
        "fd_panels": {},
        "regions": {
            "14587": {
                "ar": {"shmi_maglc": f"shmi_maglc_ar_14587_{date}_065830.png"},
                "ar_small": {},
                "ap": {"shmi_maglc": f"shmi_maglc_ap_14587_{date}_065830.png"},
                "ap_small": {},
                "panels": {},
            }
        },
    }


def _events(date: str, *, available: bool = True) -> dict:
    year, month, day = date[:4], date[4:6], date[6:8]
    return {
        "status": "ok",
        "date": date,
        "available": available,
        "created": f"2026 Dec {day} 0827 UT" if available else None,
        "source_url": f"https://solarmonitor.org/data/{year}/{month}/{day}/meta/noaa_events_raw_{date}.txt",
        "events": [
            {
                "event_id": "40",
                "marker": "+",
                "begin": "0101",
                "max": "0107",
                "end": "0112",
                "obs": "G15",
                "quality": "3",
                "type": "XRA",
                "loc_frq": "S04E18",
                "particulars": "C2.8    1.4E-03",
                "region": "4587",
            }
        ]
        if available
        else [],
    }


def _telemetry(instrument: str, date: str, *, live: bool = True) -> dict:
    points = [
        [_ms(2026, 12, 7), 1.0e-6],
        [_ms(2026, 12, 7, 12), 1.2e-6],
        [_ms(2026, 12, 8, 23, 59), 1.4e-6],
        [_ms(2026, 12, 9), 9.9e-6],
    ]
    return {
        "status": "ok",
        "instrument": instrument,
        "label": "GOES X-ray",
        "date": date,
        "is_recent": live,
        "live": {
            "scale": "log",
            "unit": "W/m²",
            "series": [
                {
                    "id": "long",
                    "label": "0.1–0.8 nm",
                    "points": copy.deepcopy(points),
                }
            ],
            "source_url": "https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json",
        }
        if live
        else None,
        "live_error": None,
        "archive_plot_path": f"/api/solarmonitor/plot/{instrument}/{date}",
        "archive_source_url": f"https://solarmonitor.org/data/2026/12/{date[6:8]}/pngs/goes/goes_xrays_{date}.png",
        "external_live_url": "https://services.swpc.noaa.gov/images/goes-xray-flux.gif",
        "caption": None,
    }


@pytest.fixture
def solar_fakes(monkeypatch: pytest.MonkeyPatch) -> dict[str, list]:
    calls = {"manifest": [], "events": [], "telemetry": [], "asset": []}

    def fake_manifest(date=None, **kwargs):
        calls["manifest"].append(date)
        assert kwargs["prewarm"] is False
        return _manifest(date or "20261207")

    def fake_events(date):
        calls["events"].append(date)
        return _events(date)

    def fake_telemetry(instrument, date=None):
        calls["telemetry"].append((instrument, date))
        return _telemetry(instrument, date or "20261207")

    def fake_asset(date, folder, sub, filename):
        calls["asset"].append((date, folder, sub, filename))
        return {
            "bytes": b"\x89PNG\r\n\x1a\nbundle-image",
            "media_type": "image/png",
            "filename": filename,
            "source_url": f"https://solarmonitor.org/data/example/{filename}",
        }

    monkeypatch.setattr(obs, "fetch_manifest", fake_manifest)
    monkeypatch.setattr(obs, "fetch_events", fake_events)
    monkeypatch.setattr(obs, "fetch_telemetry", fake_telemetry)
    monkeypatch.setattr(obs, "fetch_asset", fake_asset)
    return calls


def _bundle_root(
    workspace: Path, start: str = "20261207", end: str = "20261208"
) -> Path:
    return workspace / "solar_observation_bundles" / f"{start}_{end}"


def test_bundle_rejects_invalid_dates_order_span_and_caps(tmp_path) -> None:
    bad_date = build_observation_bundle(
        "not-a-date", "20261207", workspace_root=tmp_path
    )
    assert bad_date["status"] == "error"
    assert bad_date["errors"][0]["code"] == "invalid_date"
    assert not (tmp_path / "solar_observation_bundles").exists()

    reversed_range = build_observation_bundle(
        "20261208", "20261207", workspace_root=tmp_path
    )
    assert reversed_range["errors"][0]["code"] == "invalid_date_order"

    too_long = build_observation_bundle("20261101", "20261202", workspace_root=tmp_path)
    assert too_long["errors"][0]["code"] == "date_span_exceeded"
    assert too_long["errors"][0]["day_count"] == 32
    assert too_long["errors"][0]["maximum_days"] == 31

    custom_span = build_observation_bundle(
        "20261207",
        "20261208",
        workspace_root=tmp_path,
        max_date_span_days=1,
    )
    assert custom_span["errors"][0]["code"] == "date_span_exceeded"
    assert custom_span["errors"][0]["maximum_days"] == 1
    assert custom_span["errors"][0]["hard_max"] == 31

    hard_cap = build_observation_bundle(
        "20261207",
        "20261207",
        workspace_root=tmp_path,
        max_images=HARD_IMAGE_CAP + 1,
    )
    assert hard_cap["errors"][0]["code"] == "invalid_cap"


def test_bundle_layout_snapshot_events_regions_and_manifest(
    tmp_path, solar_fakes
) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    result = build_observation_bundle(
        "2026-12-07",
        "2026-12-08",
        include_events=True,
        telemetry_instruments=["goes-xray"],
        workspace_root=workspace,
    )

    assert result["schema_version"] == BUNDLE_SCHEMA_VERSION
    assert result["status"] == "ok"
    assert result["day_count"] == 2
    root = _bundle_root(workspace)
    assert Path(result["bundle_dir"]) == root
    assert result["bundle_dir_relative"] == (
        "solar_observation_bundles/20261207_20261208"
    )
    assert (root / "bundle.json").is_file()
    assert json.loads((root / "bundle.json").read_text(encoding="utf-8")) == result

    for day in ("20261207", "20261208"):
        snapshot = json.loads(
            (root / "snapshots" / f"{day}.json").read_text(encoding="utf-8")
        )
        assert snapshot["schema_version"] == "jw.solarmonitor.snapshot.v1"
        assert snapshot["date"] == day
        assert snapshot["active_regions"]["count"] == 1
        assert snapshot["telemetry"]["requested"] == ["goes-xray"]

    events = [
        json.loads(line)
        for line in (root / "events.jsonl").read_text(encoding="utf-8").splitlines()
    ]
    assert len(events) == 2
    assert {row["date"] for row in events} == {"20261207", "20261208"}
    assert events[0]["source"] == "noaa_swpc_edited_events"
    assert events[0]["source_url"].endswith("noaa_events_raw_20261207.txt")
    assert events[0]["type"] == "XRA"
    assert events[0]["region"] == "4587"

    regions = [
        json.loads(line)
        for line in (root / "active_regions.jsonl")
        .read_text(encoding="utf-8")
        .splitlines()
    ]
    assert len(regions) == 2
    assert regions[0]["number"] == "14587"
    assert regions[0]["position"] == ["S04E18", '(-301",-70")']
    assert regions[0]["raw"]["number"] == "14587"

    assert result["counts"]["event_rows"] == 2
    assert result["counts"]["active_region_rows"] == 2
    assert result["file_counts"]["snapshots"] == 2
    assert result["file_counts"]["events"] == 1
    assert result["coverage"]["summary"]["days_with_snapshot_file"] == 2
    actual_files = [path for path in root.rglob("*") if path.is_file()]
    assert len(actual_files) == result["file_counts"]["total"]
    assert {path.relative_to(root).as_posix() for path in actual_files} == {
        item["path"].removeprefix(result["bundle_dir_relative"] + "/")
        for item in result["files"]
    }
    json.dumps(result, allow_nan=False)


def test_telemetry_is_filtered_to_utc_range_and_deduplicated(
    tmp_path, solar_fakes
) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    result = build_observation_bundle(
        "20261207",
        "20261208",
        include_events=False,
        telemetry_instruments=["goes-xray"],
        workspace_root=workspace,
    )

    telemetry_path = _bundle_root(workspace) / "telemetry" / "goes-xray.jsonl"
    rows = [
        json.loads(line)
        for line in telemetry_path.read_text(encoding="utf-8").splitlines()
    ]
    assert [row["time_ms"] for row in rows] == [
        _ms(2026, 12, 7),
        _ms(2026, 12, 7, 12),
        _ms(2026, 12, 8, 23, 59),
    ]
    assert rows[0]["time"] == "2026-12-07T00:00:00Z"
    assert rows[0]["series_id"] == "long"
    assert rows[0]["series_label"] == "0.1–0.8 nm"
    assert rows[0]["unit"] == "W/m²"
    assert rows[0]["scale"] == "log"
    assert rows[0]["source_url"].endswith("xrays-1-day.json")
    assert result["counts"]["telemetry_rows"] == 3
    assert result["counts"]["telemetry_duplicate_points"] > 0
    assert result["coverage_gaps"] == []
    assert result["status"] == "ok"


def test_archive_telemetry_is_an_explicit_coverage_gap_not_fabricated(
    tmp_path, monkeypatch: pytest.MonkeyPatch, solar_fakes
) -> None:
    def archive_telemetry(instrument, date=None):
        return _telemetry(instrument, date or "20261101", live=False)

    monkeypatch.setattr(obs, "fetch_telemetry", archive_telemetry)
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    result = build_observation_bundle(
        "20261101",
        "20261102",
        include_events=False,
        telemetry_instruments=["goes-xray"],
        workspace_root=workspace,
    )

    root = workspace / "solar_observation_bundles" / "20261101_20261102"
    rows = (root / "telemetry" / "goes-xray.jsonl").read_text(encoding="utf-8")
    assert rows == ""
    gaps = [
        gap
        for gap in result["coverage_gaps"]
        if gap["code"] == "archive_numeric_telemetry_unavailable"
    ]
    assert len(gaps) == 2
    assert {gap["date"] for gap in gaps} == {"20261101", "20261102"}
    assert all(gap["instrument"] == "goes-xray" for gap in gaps)
    assert all("not fabricated" in gap["message"] for gap in gaps)
    assert any(
        limitation["code"] == "live_window_numeric_telemetry_only"
        for limitation in result["limitations"]
    )
    assert result["status"] == "partial"


def test_missing_event_bulletin_is_coverage_gap(
    tmp_path, monkeypatch, solar_fakes
) -> None:
    def missing_second_day(date):
        return _events(date, available=date != "20261208")

    monkeypatch.setattr(obs, "fetch_events", missing_second_day)
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    result = build_observation_bundle(
        "20261207",
        "20261208",
        include_events=True,
        workspace_root=workspace,
    )

    root = _bundle_root(workspace)
    events = [
        json.loads(line)
        for line in (root / "events.jsonl").read_text(encoding="utf-8").splitlines()
    ]
    assert len(events) == 1
    gap = next(gap for gap in result["coverage_gaps"] if gap["modality"] == "events")
    assert gap["code"] == "event_bulletin_unavailable"
    assert gap["date"] == "20261208"
    assert result["status"] == "partial"


def test_images_materialize_with_date_kind_type_region_and_source_provenance(
    tmp_path, solar_fakes
) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    result = build_observation_bundle(
        "20261207",
        "20261208",
        include_events=False,
        image_types=["fd:shmi_maglc", "ap:shmi_maglc"],
        region="4587",
        workspace_root=workspace,
    )

    assert result["status"] == "ok"
    assert result["counts"]["image_files"] == 4
    image_entries = [item for item in result["files"] if item["modality"] == "images"]
    assert len(image_entries) == 4
    assert {item["date"] for item in image_entries} == {"20261207", "20261208"}
    assert {item["kind"] for item in image_entries} == {
        "full_disk",
        "region_probability",
    }
    region_entries = [
        item for item in image_entries if item["kind"] == "region_probability"
    ]
    assert {item["region"] for item in region_entries} == {"14587"}
    for item in image_entries:
        assert item["type"] == "shmi_maglc"
        assert item["source_url"].startswith("https://solarmonitor.org/data/")
        path = workspace / item["workspace_path"]
        assert path.is_file()
        assert path.resolve().is_relative_to(workspace.resolve())
        assert item["path"].startswith(
            "solar_observation_bundles/20261207_20261208/images/"
        )


def test_image_total_cap_is_enforced_across_days(tmp_path, solar_fakes) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    result = build_observation_bundle(
        "20261207",
        "20261209",
        include_events=False,
        image_types=["fd:shmi_maglc", "pr:shmi_maglc"],
        workspace_root=workspace,
        max_images=3,
    )

    assert result["counts"]["image_files"] == 3
    cap_error = next(
        error for error in result["errors"] if error["code"] == "cap_exceeded"
    )
    assert cap_error["modality"] == "images"
    assert cap_error["requested_count"] == 6
    assert cap_error["omitted_count"] == 3
    assert result["status"] == "partial"


def test_output_subdir_traversal_and_workspace_symlink_escape_are_rejected(
    tmp_path, solar_fakes
) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    traversal = build_observation_bundle(
        "20261207",
        "20261207",
        output_subdir="../outside",
        workspace_root=workspace,
    )
    assert traversal["status"] == "error"
    assert traversal["errors"][0]["code"] == "invalid_output_subdir"
    assert not (tmp_path / "outside").exists()

    outside = tmp_path / "outside"
    outside.mkdir()
    (workspace / "solar_observation_bundles").symlink_to(
        outside, target_is_directory=True
    )
    escaped = build_observation_bundle(
        "20261207",
        "20261207",
        workspace_root=workspace,
    )
    assert escaped["status"] == "error"
    assert escaped["errors"][0]["code"] == "invalid_output_subdir"
    assert not list(outside.iterdir())
    assert solar_fakes["manifest"] == []


def test_mcp_build_bundle_returns_json_and_uses_bound_workspace(
    tmp_path, solar_fakes
) -> None:
    from jw.codex_runtime.mcp_bridge import jw_solarmonitor_build_bundle
    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        "solarmonitor-bundle-test",
        tmp_path,
        first_request="build a bounded SolarMonitor observation bundle",
    )
    raw = jw_solarmonitor_build_bundle(
        start_date="20261207",
        end_date="20261207",
        include_events=False,
        workspace=binding.workspace,
    )
    payload = json.loads(raw)

    assert payload["schema_version"] == BUNDLE_SCHEMA_VERSION
    assert payload["status"] == "ok"
    assert payload["bundle_dir_relative"] == (
        "solar_observation_bundles/20261207_20261207"
    )
    assert Path(payload["bundle_dir"]).is_relative_to(Path(binding.workspace).resolve())
    assert Path(payload["manifest_path"]).is_file()
    assert payload["counts"]["snapshot_files"] == 1
    assert payload["file_counts"]["total"] >= 2
    assert payload["coverage_gaps"] == []
    assert payload["errors"] == []

    invalid = json.loads(
        jw_solarmonitor_build_bundle(
            start_date="20261207",
            end_date="20261207",
            telemetry_instruments=["not-real"],
            workspace=binding.workspace,
        )
    )
    assert invalid["schema_version"] == BUNDLE_SCHEMA_VERSION
    assert invalid["status"] == "error"
    assert invalid["errors"][0]["code"] == "unknown_telemetry_instrument"


def test_pretool_hook_rewrites_build_bundle_workspace() -> None:
    from jw.codex_runtime.hook import _pretool_result

    result = _pretool_result(
        {
            "cwd": "/tmp/task-workspace",
            "tool_name": "mcp__jw__jw_solarmonitor_build_bundle",
            "tool_input": {},
        }
    )

    output = result["hookSpecificOutput"]
    assert output["permissionDecision"] == "allow"
    assert output["updatedInput"]["workspace"] == "/tmp/task-workspace"


def test_telemetry_point_cap_truncates_and_marks_cap_coverage_gap(
    tmp_path, solar_fakes
) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    result = build_observation_bundle(
        "20261207",
        "20261208",
        include_events=False,
        telemetry_instruments=["goes-xray"],
        workspace_root=workspace,
        max_telemetry_points=2,
    )

    rows = [
        json.loads(line)
        for line in (_bundle_root(workspace) / "telemetry" / "goes-xray.jsonl")
        .read_text(encoding="utf-8")
        .splitlines()
    ]
    assert len(rows) == 2
    assert result["counts"]["telemetry_rows"] == 2
    assert result["counts"]["telemetry_omitted_points"] == 1
    cap_error = next(
        error for error in result["errors"] if error["code"] == "cap_exceeded"
    )
    assert cap_error["modality"] == "telemetry"
    assert cap_error["omitted_points"] == 1
    cap_gap = next(
        gap
        for gap in result["coverage_gaps"]
        if gap["code"] == "telemetry_point_cap_truncated"
    )
    assert cap_gap["date"] == "20261208"
    assert cap_gap["instrument"] == "goes-xray"
    assert result["status"] == "partial"


def test_images_chunking_reuses_materialize_logic_above_single_call_cap(
    tmp_path, monkeypatch: pytest.MonkeyPatch, solar_fakes
) -> None:
    type_names = [f"saia_{index:05d}" for index in range(13)]

    def wide_manifest(date=None, **kwargs):
        manifest = _manifest(date or "20261207")
        manifest["fd"] = {
            type_name: f"{type_name}_fd_{date or '20261207'}_065830.png"
            for type_name in type_names
        }
        return manifest

    monkeypatch.setattr(obs, "fetch_manifest", wide_manifest)
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    result = build_observation_bundle(
        "20261207",
        "20261207",
        include_events=False,
        image_types=type_names,
        workspace_root=workspace,
        max_images=13,
    )

    assert result["status"] == "ok"
    assert result["counts"]["image_files"] == 13
    assert len(solar_fakes["asset"]) == 13


def test_telemetry_fetch_error_is_structured_per_day(
    tmp_path, monkeypatch: pytest.MonkeyPatch, solar_fakes
) -> None:
    def bad_telemetry(instrument, date=None):
        raise OSError("upstream unavailable")

    monkeypatch.setattr(obs, "fetch_telemetry", bad_telemetry)
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    result = build_observation_bundle(
        "20261207",
        "20261208",
        include_events=False,
        telemetry_instruments=["goes-xray"],
        workspace_root=workspace,
    )

    telemetry_errors = [
        error for error in result["errors"] if error["code"] == "telemetry_fetch_error"
    ]
    assert len(telemetry_errors) == 2
    assert {error["date"] for error in telemetry_errors} == {"20261207", "20261208"}
    assert all(error["instrument"] == "goes-xray" for error in telemetry_errors)
    gaps = [
        gap for gap in result["coverage_gaps"] if gap["code"] == "telemetry_fetch_error"
    ]
    assert len(gaps) == 2
    assert result["status"] == "partial"


def test_exact_31_day_span_is_allowed(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import jw.solar_observation_bundle as bundle_service

    def empty_snapshot(day, **kwargs):
        return {
            "schema_version": "jw.solarmonitor.snapshot.v1",
            "status": "ok",
            "date": day,
            "has_data": True,
            "errors": [],
            "events": {"requested": False, "available": False, "items": []},
            "active_regions": {"available": True, "rows": []},
            "source_urls": {"manifest": None},
        }

    monkeypatch.setattr(bundle_service, "build_snapshot", empty_snapshot)
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    result = build_observation_bundle(
        "20261101",
        "20261201",
        include_events=False,
        workspace_root=workspace,
    )

    assert result["status"] == "ok"
    assert result["day_count"] == 31
    assert result["file_counts"]["snapshots"] == 31
