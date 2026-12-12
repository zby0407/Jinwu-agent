"""Tests for deterministic SolarMonitor observation-bundle analysis digests."""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from jw.solar_observation_analysis import (
    ANALYSIS_RESPONSE_SCHEMA_VERSION,
    ANALYSIS_SCHEMA_VERSION,
    HARD_MAX_PLOT_POINTS,
    _plot_text,
    _select_plot_font_family,
    analyze_observation_bundle,
    compact_analysis_response,
)
from jw.solar_observation_bundle import BUNDLE_SCHEMA_VERSION


def _ms(day: int, hour: int = 0) -> int:
    return int(datetime(2026, 12, day, hour, tzinfo=UTC).timestamp() * 1000)


def _iso(day: int, hour: int = 0) -> str:
    return datetime(2026, 12, day, hour, tzinfo=UTC).isoformat().replace("+00:00", "Z")


def _write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in rows),
        encoding="utf-8",
    )


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def make_synthetic_bundle(
    workspace: Path,
    *,
    coverage_gaps: list[dict] | None = None,
    input_errors: list[dict] | None = None,
) -> dict:
    """Write a schema-shaped two-day bundle without any network access."""
    workspace.mkdir(parents=True, exist_ok=True)
    root = workspace / "bundles" / "demo"
    (root / "telemetry").mkdir(parents=True)
    (root / "snapshots").mkdir(parents=True)
    (root / "images" / "20261207").mkdir(parents=True)
    (root / "images" / "20261208").mkdir(parents=True)

    for day in ("20261207", "20261208"):
        (root / "snapshots" / f"{day}.json").write_text(
            json.dumps({"schema_version": "jw.solarmonitor.snapshot.v1", "date": day}),
            encoding="utf-8",
        )

    events = [
        {
            "date": "20261207",
            "source": "noaa_swpc_edited_events",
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
        },
        {
            "date": "20261207",
            "source": "noaa_swpc_edited_events",
            "event_id": "41",
            "marker": "+",
            "begin": "0501",
            "max": "0507",
            "end": "0512",
            "obs": "G15",
            "quality": "3",
            "type": "XRA",
            "loc_frq": "S04E18",
            "particulars": "M1.2",
            "region": "04587",
        },
        {
            "date": "20261208",
            "source": "noaa_swpc_edited_events",
            "event_id": "42",
            "marker": "",
            "begin": "0601",
            "max": "0607",
            "end": "0612",
            "obs": "G15",
            "quality": "3",
            "type": "XRA",
            "loc_frq": "N01E10",
            "particulars": "C9.9",
            "region": "14587",
        },
        {
            "date": "20261208",
            "source": "noaa_swpc_edited_events",
            "event_id": "43",
            "marker": "",
            "begin": "0701",
            "max": "0707",
            "end": "0712",
            "obs": "FLA",
            "quality": "3",
            "type": "FLA",
            "loc_frq": "N01E10",
            "particulars": "X9.9",
            "region": "14587",
        },
    ]
    _write_jsonl(root / "events.jsonl", events)

    regions = [
        {
            "date": "20261207",
            "number": "14587",
            "region": "14587",
            "position": ["S04E18", '(-301",-70")'],
            "raw": {"number": "14587", "pos": ["S04E18", '(-301",-70")']},
        },
        {
            "date": "20261208",
            "number": "14587",
            "region": "14587",
            "position": ["S04E10", '(-200",-70")'],
            "raw": {"number": "14587", "pos": ["S04E10", '(-200",-70")']},
        },
        {
            "date": "20261208",
            "number": "04587",
            "region": "04587",
            "position": ["N10W02", '("100", "200")'],
            "raw": {"number": "04587", "pos": ["N10W02", '("100", "200")']},
        },
        {
            "date": "20261208",
            "number": "14600",
            "region": "14600",
            "position": "N12E30",
            "raw": {"number": "14600", "pos": "N12E30"},
        },
    ]
    _write_jsonl(root / "active_regions.jsonl", regions)

    xray_values = [
        (0, 5.0e-7),
        (1, 2.0e-6),
        (2, 3.0e-6),
        (3, 8.0e-7),
        (8, 2.0e-5),
        (9, None),
        (10, 3.0e-5),
        (11, 1.2e-4),
        (12, 4.0e-7),
    ]
    xray_rows = []
    for hour, value in xray_values:
        for series_id, label, adjusted in (
            ("long", "0.1–0.8 nm", value),
            ("short", "0.05–0.4 nm", value / 10 if value is not None else None),
        ):
            xray_rows.append(
                {
                    "instrument": "goes-xray",
                    "series_id": series_id,
                    "series_label": label,
                    "time_ms": _ms(7, hour),
                    "time": _iso(7, hour),
                    "value": adjusted,
                    "unit": "W/m²",
                    "scale": "log",
                    "source": "noaa_swpc_live_json",
                    "source_url": "https://services.swpc.noaa.gov/json/goes/primary/xrays-1-day.json",
                    "request_date": "20261207",
                }
            )
    xray_rows.sort(key=lambda row: (row["time_ms"], row["series_id"]))
    _write_jsonl(root / "telemetry" / "goes-xray.jsonl", xray_rows)

    ace_rows = [
        {
            "instrument": "ace-plasma",
            "series_id": "speed",
            "series_label": "Solar wind speed",
            "time_ms": _ms(7, hour),
            "time": _iso(7, hour),
            "value": value,
            "unit": "km/s",
            "scale": "linear",
            "source": "noaa_swpc_live_json",
            "source_url": "https://services.swpc.noaa.gov/json/ace/swepam.json",
            "request_date": "20261207",
        }
        for hour, value in ((0, 410.0), (1, 420.0), (2, None), (3, 430.0))
    ]
    _write_jsonl(root / "telemetry" / "ace-plasma.jsonl", ace_rows)

    image_bytes = b"\x89PNG\r\n\x1a\nsynthetic"
    image1 = root / "images" / "20261207" / "fd.png"
    image2 = root / "images" / "20261208" / "ar.png"
    image1.write_bytes(image_bytes)
    image2.write_bytes(image_bytes)

    files: list[dict] = []

    def add(relative: str, modality: str, extra: dict | None = None) -> None:
        path = root / relative
        record = {
            "path": f"bundles/demo/{relative}",
            "modality": modality,
            "bytes": path.stat().st_size,
            "sha256": _sha(path),
        }
        if extra:
            record.update(extra)
        files.append(record)

    for day in ("20261207", "20261208"):
        add(f"snapshots/{day}.json", "snapshots", {"date": day})
    add("events.jsonl", "events", {"row_count": len(events)})
    add("active_regions.jsonl", "active_regions", {"row_count": len(regions)})
    add(
        "telemetry/goes-xray.jsonl",
        "telemetry",
        {"instrument": "goes-xray", "row_count": len(xray_rows)},
    )
    add(
        "telemetry/ace-plasma.jsonl",
        "telemetry",
        {"instrument": "ace-plasma", "row_count": len(ace_rows)},
    )
    files.extend(
        [
            {
                "path": "bundles/demo/images/20261207/fd.png",
                "modality": "images",
                "date": "20261207",
                "kind": "full_disk",
                "type": "shmi_maglc",
                "region": None,
                "source_url": "https://solarmonitor.org/example/fd.png",
                "bytes": len(image_bytes),
                "sha256": hashlib.sha256(image_bytes).hexdigest(),
            },
            {
                "path": "bundles/demo/images/20261208/ar.png",
                "modality": "images",
                "date": "20261208",
                "kind": "region",
                "type": "shmi_maglc",
                "region": "14587",
                "source_url": "https://solarmonitor.org/example/ar.png",
                "bytes": len(image_bytes),
                "sha256": hashlib.sha256(image_bytes).hexdigest(),
            },
            {
                "path": "bundles/demo/bundle.json",
                "modality": "manifest",
                "bytes": None,
                "sha256": None,
                "self_describing": True,
            },
        ]
    )
    files.sort(key=lambda item: item["path"])
    gaps = coverage_gaps or []
    errors = input_errors or []
    manifest = {
        "schema_version": BUNDLE_SCHEMA_VERSION,
        "status": "partial" if gaps or errors else "ok",
        "created_at": "2026-12-08T00:00:00Z",
        "start_date": "20261207",
        "end_date": "20261208",
        "day_count": 2,
        "workspace": str(workspace),
        "bundle_dir": str(root),
        "bundle_dir_relative": "bundles/demo",
        "manifest_path": str(root / "bundle.json"),
        "manifest_path_relative": "bundles/demo/bundle.json",
        "requested_parameters": {},
        "normalized_parameters": {
            "include_events": True,
            "telemetry_instruments": ["goes-xray", "ace-plasma"],
            "image_types": ["fd:shmi_maglc"],
        },
        "files": files,
        "file_counts": {
            "snapshots": 2,
            "events": 1,
            "active_regions": 1,
            "telemetry": 2,
            "images": 2,
            "manifest": 1,
            "total": len(files),
        },
        "counts": {
            "files": len(files),
            "snapshot_files": 2,
            "event_rows": len(events),
            "active_region_rows": len(regions),
            "telemetry_rows": len(xray_rows) + len(ace_rows),
            "image_files": 2,
            "coverage_gaps": len(gaps),
            "errors": len(errors),
        },
        "coverage": {
            "days": {
                "20261207": {"date": "20261207"},
                "20261208": {"date": "20261208"},
            },
            "summary": {"days_with_snapshot_file": 2},
        },
        "coverage_gaps": gaps,
        "limitations": [],
        "errors": errors,
    }
    (root / "bundle.json").write_text(
        json.dumps(manifest, ensure_ascii=False, sort_keys=True, indent=2) + "\n",
        encoding="utf-8",
    )
    return {"workspace": workspace, "root": root, "relative": "bundles/demo"}


@pytest.fixture
def synthetic_bundle(tmp_path: Path) -> dict:
    return make_synthetic_bundle(tmp_path / "workspace")


def test_analysis_layout_hash_binding_and_input_immutability(
    synthetic_bundle: dict,
) -> None:
    workspace = synthetic_bundle["workspace"]
    root = synthetic_bundle["root"]
    manifest_before = _sha(root / "bundle.json")
    telemetry_before = _sha(root / "telemetry" / "goes-xray.jsonl")

    result = analyze_observation_bundle(
        synthetic_bundle["relative"], workspace_root=workspace, language="zh"
    )

    assert result["schema_version"] == ANALYSIS_SCHEMA_VERSION
    assert result["status"] == "ok"
    assert result["input_manifest_sha256"] == manifest_before
    assert result["bundle_dir"] == str(root.resolve())
    assert result["bundle_dir_relative"] == "bundles/demo"
    assert result["analysis_dir_relative"] == "bundles/demo/analysis"
    assert (root / "analysis" / "analysis.json").is_file()
    assert (root / "analysis" / "digest.md").is_file()
    written = json.loads(
        (root / "analysis" / "analysis.json").read_text(encoding="utf-8")
    )
    assert written["input_manifest_sha256"] == manifest_before
    assert written["requested_parameters"]["max_plot_points"] == 5000
    assert written["requested_parameters"]["language"] == "zh"
    assert written["file_counts"]["analysis_json"] == 1
    assert written["file_counts"]["digest"] == 1
    assert written["file_counts"]["plots"] == 2
    assert written["coverage"]["modalities_present"]["telemetry"] is True
    assert written["analysis"]["input_file_audit"]["missing_count"] == 0
    digest = (root / "analysis" / "digest.md").read_text(encoding="utf-8")
    assert "观测证据摘要" in digest
    assert "不是研究论文或科学结论" in digest
    assert "归档图像不被当作数值序列" in digest
    assert _sha(root / "bundle.json") == manifest_before
    assert _sha(root / "telemetry" / "goes-xray.jsonl") == telemetry_before

    absolute = analyze_observation_bundle(
        str(root), workspace_root=workspace, include_plots=False, language="en"
    )
    assert absolute["status"] == "ok"
    assert absolute["bundle_dir"] == str(root.resolve())


def test_event_counts_and_max_xra_flare_use_exact_row_reference(
    synthetic_bundle: dict,
) -> None:
    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
    )
    events = result["analysis"]["events"]

    assert events["row_count"] == 4
    assert events["counts_by_type"] == {"FLA": 1, "XRA": 3}
    assert events["counts_by_day"]["20261207"]["counts_by_type"] == {"XRA": 2}
    assert events["counts_by_day"]["20261208"]["counts_by_type"] == {
        "FLA": 1,
        "XRA": 1,
    }
    assert events["max_flare_class"] == "M1.2"
    maximum = events["max_flare"]
    assert maximum["source_ref"] == "bundles/demo/events.jsonl:L2"
    assert maximum["source_line"] == 2
    assert maximum["row"]["event_id"] == "41"
    assert maximum["row"]["particulars"] == "M1.2"
    assert maximum["row"]["region"] == "04587"
    assert maximum["class"] != "X9.9"
    assert "no physical event associations" in events["association_note"]


def test_active_region_continuity_uses_distinct_exact_numbers(
    synthetic_bundle: dict,
) -> None:
    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
    )
    regions = result["analysis"]["active_regions"]

    assert regions["row_count"] == 4
    assert regions["rows_per_day"] == {"20261207": 1, "20261208": 3}
    assert regions["distinct_exact_region_numbers"] == ["04587", "14587", "14600"]
    continuous = regions["regions"]["14587"]
    assert continuous["first_day"] == "20261207"
    assert continuous["last_day"] == "20261208"
    assert continuous["day_count"] == 2
    assert continuous["continuous_within_first_last_span"] is True
    assert continuous["positions"][0]["position"] == ["S04E18", '(-301",-70")']
    assert continuous["positions"][0]["source_ref"].endswith("active_regions.jsonl:L1")
    late = regions["regions"]["14600"]
    assert late["day_count"] == 1
    assert late["missing_bundle_days"] == ["20261207"]
    assert "not fuzzy-matched" in regions["matching_note"]
    assert any(
        item["code"] == "exact_region_number_matching_only"
        for item in result["limitations"]
    )


def test_telemetry_statistics_and_deterministic_cadence_gaps(
    synthetic_bundle: dict,
) -> None:
    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
    )
    series = result["analysis"]["telemetry"]["instruments"]["goes-xray"]["series"][
        "long"
    ]

    assert series["row_count"] == 9
    assert series["non_null_count"] == 8
    assert series["null_count"] == 1
    assert series["valid_numeric_count"] == 8
    assert series["stats"]["min"] == pytest.approx(4.0e-7)
    assert series["stats"]["max"] == pytest.approx(1.2e-4)
    assert series["stats"]["mean"] == pytest.approx(
        (5e-7 + 2e-6 + 3e-6 + 8e-7 + 2e-5 + 3e-5 + 1.2e-4 + 4e-7) / 8
    )
    assert series["stats"]["median"] == pytest.approx(2.5e-6)
    assert series["median_sampling_interval_ms"] == pytest.approx(3_600_000)
    assert series["large_sampling_gap_count"] == 1
    gap = series["large_sampling_gaps"][0]
    assert gap["start_time"] == "2026-12-07T03:00:00Z"
    assert gap["end_time"] == "2026-12-07T08:00:00Z"
    assert gap["duration_ms"] == 5 * 3_600_000
    assert gap["median_multiple"] == pytest.approx(5.0)
    assert "strictly greater than 3.0 times" in series["large_gap_rule"]
    assert series["first_point"]["source_ref"].endswith("goes-xray.jsonl:L1")
    assert series["latest_point"]["goes_class"] == "B4.0"
    assert series["max_point"]["goes_class"] == "X1.2"
    assert series["max_point"]["source_ref"].endswith("goes-xray.jsonl:L15")


def test_goes_threshold_exceedance_intervals_are_sample_bounded(
    synthetic_bundle: dict,
) -> None:
    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
    )
    series = result["analysis"]["telemetry"]["instruments"]["goes-xray"]["series"][
        "long"
    ]
    intervals = series["threshold_exceedance_intervals"]
    counts = {
        label: sum(1 for item in intervals if item["threshold_class"] == label)
        for label in ("C", "M", "X")
    }

    assert counts == {"C": 3, "M": 2, "X": 1}
    first_c = next(item for item in intervals if item["threshold_class"] == "C")
    assert first_c["start_time"] == "2026-12-07T01:00:00Z"
    assert first_c["end_time"] == "2026-12-07T02:00:00Z"
    assert first_c["sample_count"] == 2
    assert first_c["peak_goes_class"] == "C3.0"
    x_interval = next(item for item in intervals if item["threshold_class"] == "X")
    assert x_interval["start_time"] == x_interval["end_time"] == "2026-12-07T11:00:00Z"
    assert x_interval["peak_value"] == pytest.approx(1.2e-4)
    assert x_interval["peak_source_ref"].endswith("goes-xray.jsonl:L15")
    assert all("not a confirmed flare" in item["semantics"] for item in intervals)
    assert "not confirmed flare events" in series["threshold_exceedance_note"]


def test_image_index_is_chronological_and_not_interpreted(
    synthetic_bundle: dict,
) -> None:
    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
    )
    images = result["analysis"]["images"]

    assert images["count"] == 2
    assert [item["date"] for item in images["items"]] == ["20261207", "20261208"]
    assert images["items"][0]["kind"] == "full_disk"
    assert images["items"][0]["path"] == "bundles/demo/images/20261207/fd.png"
    assert images["items"][0]["bytes"] > 0
    assert images["items"][1]["region"] == "14587"
    assert images["interpretation"] == "not performed in this deterministic slice"


def test_plots_are_created_with_uniform_stride_downsampling_metadata(
    synthetic_bundle: dict,
) -> None:
    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        max_plot_points=3,
    )
    plots = result["analysis"]["plots"]

    assert result["status"] == "ok"
    assert plots["max_plot_points_per_series"] == 3
    assert len(plots["items"]) == 2
    goes_plot = next(
        item for item in plots["items"] if item["instrument"] == "goes-xray"
    )
    path = synthetic_bundle["workspace"] / goes_plot["path"]
    assert path.is_file()
    assert path.read_bytes().startswith(b"\x89PNG")
    assert path.resolve().is_relative_to(synthetic_bundle["workspace"].resolve())
    assert goes_plot["scale"] == "log"
    long_meta = next(
        item for item in goes_plot["series"] if item["series_id"] == "long"
    )
    assert long_meta["valid_numeric_points"] == 8
    assert long_meta["plotted_points"] == 3
    assert long_meta["stride"] == 3
    assert long_meta["downsampled"] is True
    assert "rows[::ceil(count/max_plot_points)]" in plots["downsampling_rule"]

    skipped = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
    )
    assert skipped["analysis"]["plots"]["status"] == "skipped"
    assert skipped["analysis"]["plots"]["items"] == []


def test_cjk_plot_fallback_does_not_crash_or_rewrite_json_labels(
    synthetic_bundle: dict, monkeypatch: pytest.MonkeyPatch
) -> None:
    telemetry_path = synthetic_bundle["root"] / "telemetry" / "goes-xray.jsonl"
    rows = [
        json.loads(line)
        for line in telemetry_path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    for row in rows:
        if row["series_id"] == "long":
            row["series_label"] = "0.1–0.8 nm（长波）"
    _write_jsonl(telemetry_path, rows)
    monkeypatch.setattr(
        "jw.solar_observation_analysis._matplotlib_plot_font_selection",
        lambda: {
            "family": "DejaVu Sans",
            "cjk_capable": False,
            "fallback_family": "DejaVu Sans",
        },
    )

    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=True,
    )

    assert result["status"] == "ok"
    series = result["analysis"]["telemetry"]["instruments"]["goes-xray"]["series"][
        "long"
    ]
    assert "0.1–0.8 nm（长波）" in series["series_labels"]
    goes_plot = next(
        item
        for item in result["analysis"]["plots"]["items"]
        if item["instrument"] == "goes-xray"
    )
    long_meta = next(
        item for item in goes_plot["series"] if item["series_id"] == "long"
    )
    assert long_meta["series_label"] == "0.1–0.8 nm（长波）"
    assert (synthetic_bundle["workspace"] / goes_plot["path"]).is_file()


def test_invalid_missing_bundle_language_and_cap_errors_do_not_raise(
    tmp_path: Path,
) -> None:
    workspace = tmp_path / "workspace"
    workspace.mkdir()

    missing = analyze_observation_bundle("missing", workspace_root=workspace)
    assert missing["schema_version"] == ANALYSIS_SCHEMA_VERSION
    assert missing["status"] == "error"
    assert missing["errors"][0]["code"] == "invalid_bundle"
    assert not (workspace / "missing" / "analysis").exists()

    bad_language = analyze_observation_bundle(
        "missing", workspace_root=workspace, language="fr"
    )
    assert bad_language["status"] == "error"
    assert bad_language["errors"][0]["code"] == "invalid_language"

    bad_cap = analyze_observation_bundle(
        "missing", workspace_root=workspace, max_plot_points=HARD_MAX_PLOT_POINTS + 1
    )
    assert bad_cap["status"] == "error"
    assert bad_cap["errors"][0]["code"] == "invalid_cap"

    root = workspace / "bad-schema"
    root.mkdir()
    (root / "bundle.json").write_text(json.dumps({"schema_version": "wrong"}))
    wrong = analyze_observation_bundle("bad-schema", workspace_root=workspace)
    assert wrong["status"] == "error"
    assert wrong["errors"][0]["code"] == "unexpected_bundle_schema"
    assert wrong["input_manifest_sha256"] == _sha(root / "bundle.json")


def test_input_path_traversal_and_symlink_escape_are_rejected(tmp_path: Path) -> None:
    workspace = tmp_path / "workspace"
    outside = tmp_path / "outside"
    workspace.mkdir()
    outside.mkdir()
    escaped_bundle = make_synthetic_bundle(outside)["root"]

    traversal = analyze_observation_bundle(
        "../outside/bundles/demo", workspace_root=workspace
    )
    assert traversal["status"] == "error"
    assert traversal["errors"][0]["code"] == "path_escape"

    (workspace / "linked").symlink_to(escaped_bundle, target_is_directory=True)
    symlinked = analyze_observation_bundle("linked", workspace_root=workspace)
    assert symlinked["status"] == "error"
    assert symlinked["errors"][0]["code"] == "path_escape"

    empty_workspace = analyze_observation_bundle("bundles/demo", workspace_root="")
    assert empty_workspace["status"] == "error"
    assert empty_workspace["errors"][0]["field"] == "workspace_root"


def test_jsonl_symlink_escape_is_structured_error_and_not_read(
    synthetic_bundle: dict, tmp_path: Path
) -> None:
    root = synthetic_bundle["root"]
    outside_rows = tmp_path / "outside-events.jsonl"
    outside_rows.write_text(
        json.dumps({"date": "20261207", "type": "XRA", "particulars": "X9.9"}) + "\n",
        encoding="utf-8",
    )
    (root / "events.jsonl").unlink()
    (root / "events.jsonl").symlink_to(outside_rows)

    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
    )

    assert result["status"] == "partial"
    assert result["analysis"]["events"]["row_count"] == 0
    assert result["analysis"]["events"]["max_flare_class"] is None
    assert any(error["code"] == "unsafe_input_file_path" for error in result["errors"])


def test_analysis_output_symlink_escape_is_not_followed(
    synthetic_bundle: dict, tmp_path: Path
) -> None:
    root = synthetic_bundle["root"]
    outside = tmp_path / "analysis-outside"
    outside.mkdir()
    (root / "analysis").symlink_to(outside, target_is_directory=True)

    result = analyze_observation_bundle(
        synthetic_bundle["relative"], workspace_root=synthetic_bundle["workspace"]
    )

    assert result["status"] == "error"
    assert any(error["code"] == "digest_write_error" for error in result["errors"])
    assert not list(outside.iterdir())


def test_coverage_gaps_and_input_errors_remain_visible(tmp_path: Path) -> None:
    gap = {
        "code": "archive_numeric_telemetry_unavailable",
        "message": "Only archive plot metadata is available; numeric archive telemetry is not fabricated.",
        "modality": "telemetry",
        "date": "20261208",
        "instrument": "goes-xray",
    }
    bundle = make_synthetic_bundle(
        tmp_path / "workspace",
        coverage_gaps=[gap],
        input_errors=[{"code": "upstream_warning", "message": "partial input"}],
    )
    result = analyze_observation_bundle(
        bundle["relative"], workspace_root=bundle["workspace"], include_plots=False
    )

    assert result["status"] == "partial"
    assert result["coverage_gaps"][0]["code"] == "archive_numeric_telemetry_unavailable"
    assert result["input_errors"][0]["code"] == "upstream_warning"
    digest = (bundle["root"] / "analysis" / "digest.md").read_text(encoding="utf-8")
    assert "archive_numeric_telemetry_unavailable" in digest
    assert "not fabricated" in digest


def test_english_digest_template(synthetic_bundle: dict) -> None:
    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
        language="en",
    )
    digest = (synthetic_bundle["root"] / "analysis" / "digest.md").read_text(
        encoding="utf-8"
    )

    assert result["status"] == "ok"
    assert "Observational Evidence Digest" in digest
    assert "not a research paper" in digest
    assert "threshold_exceedance_intervals" in digest


def test_chinese_digest_localizes_fixed_text_and_formats_positions(
    synthetic_bundle: dict,
) -> None:
    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
        language="zh",
    )
    digest = (synthetic_bundle["root"] / "analysis" / "digest.md").read_text(
        encoding="utf-8"
    )

    assert result["status"] == "ok"
    assert "大采样间隔是指同一序列" in digest
    assert "严格大于该序列正采样间隔中位数的 3.0 倍" in digest
    assert "该分析仅为描述性整理" in digest
    assert "归档数值遥测缺口仍然是缺口" in digest
    assert "不是已确认的耀斑事件" in digest
    assert "编号不做模糊匹配" in digest
    assert "A large sampling gap" not in digest
    assert "This analysis is descriptive only" not in digest
    assert "Archive numeric telemetry gaps" not in digest
    assert "threshold_exceedance_intervals" not in digest
    assert "fuzzy matching" not in digest
    assert 'S04E18 (-301",-70") → S04E10 (-200",-70")' in digest
    assert '["S04E18"' not in digest
    assert '\\"' not in digest


def test_plot_font_selection_is_deterministic_and_ascii_fallback_is_safe() -> None:
    cjk = _select_plot_font_family(["Noto Sans CJK SC", "DejaVu Sans", "PingFang SC"])
    assert cjk["family"] == "PingFang SC"
    assert cjk["cjk_capable"] is True

    arial_first = _select_plot_font_family(["Arial Unicode MS", "DejaVu Sans"])
    assert arial_first["family"] == "Arial Unicode MS"
    assert arial_first["cjk_capable"] is True

    fallback = _select_plot_font_family(["DejaVu Sans", "Liberation Sans"])
    assert fallback["family"] == "DejaVu Sans"
    assert fallback["cjk_capable"] is False

    assert _plot_text("0.1–0.8 nm（长波）", "long", cjk_capable=True) == (
        "0.1–0.8 nm（长波）"
    )
    assert _plot_text("0.1–0.8 nm（长波）", "long", cjk_capable=False) == "long"
    assert _plot_text("0.1–0.8 nm", "long", cjk_capable=False) == "0.1–0.8 nm"
    assert _plot_text("速度", "速度", cjk_capable=False).isascii()


def test_compact_response_caps_repeated_sections_deterministically(
    synthetic_bundle: dict,
) -> None:
    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
    )
    result["errors"] = [
        {"code": f"error_{index}", "message": "x"} for index in range(30)
    ]
    result["coverage_gaps"] = [
        {"code": f"gap_{index}", "message": "x"} for index in range(30)
    ]
    result["analysis"]["images"]["count"] = 35
    result["analysis"]["images"]["items"] = [
        {
            "date": "20261207",
            "kind": "full_disk",
            "type": "test",
            "region": None,
            "source": "synthetic",
            "path": f"images/{index}.png",
            "bytes": 1,
        }
        for index in range(35)
    ]

    compact = compact_analysis_response(result)

    errors = compact["errors"]
    assert errors["count"] == 30
    assert errors["items"] == []
    assert errors["truncated"] is True
    assert errors["omitted"] == 30
    facts = compact["reporting_facts"]
    assert facts["error_count"] == 30
    assert len(facts["error_summaries"]) == 5
    assert facts["error_summaries_omitted_count"] == 25
    coverage_gaps = compact["coverage_gaps"]
    assert coverage_gaps["count"] == 30
    assert coverage_gaps["items"] == []
    assert coverage_gaps["truncated"] is True
    assert coverage_gaps["omitted"] == 30
    assert facts["coverage_gap_count"] == 30
    assert len(facts["coverage_gap_summaries"]) == 5
    assert facts["coverage_gap_summaries_omitted_count"] == 25
    assert compact["images"]["items"] == []
    assert compact["images"]["count"] == 35
    assert compact["images"]["truncated"] is True
    assert compact["images"]["omitted"] == 35


def test_compact_plot_entries_are_bounded_and_strip_long_tail_metadata(
    synthetic_bundle: dict,
) -> None:
    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
    )
    result["analysis"]["plots"]["items"] = [
        {
            "instrument": f"instrument-{index}",
            "path": f"bundles/demo/analysis/plots/instrument-{index}.png",
            "bytes": 12345,
            "sha256": "abc123",
            "scale": "linear",
            "series": [{"series_id": "long-tail"}],
        }
        for index in range(10)
    ]

    compact = compact_analysis_response(result)
    raw = json.dumps(compact, ensure_ascii=False, separators=(",", ":"))
    plots = compact["plots"]

    assert len(raw) <= 6000
    assert plots["count"] == 10
    assert plots["path_base"] == "workspace_root"
    assert len(plots["items"]) == 8
    assert plots["omitted"] == 2
    assert plots["truncated"] is True
    assert plots["items"][0] == {
        "instrument": "instrument-0",
        "path": "bundles/demo/analysis/plots/instrument-0.png",
    }
    assert all(set(item) == {"instrument", "path"} for item in plots["items"])


def test_mcp_compact_response_size_budget_and_reporting_order(tmp_path: Path) -> None:
    from jw.codex_runtime.mcp_bridge import jw_solarmonitor_analyze_bundle
    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        "solarmonitor-analysis-test",
        tmp_path,
        first_request="analyze a synthetic SolarMonitor bundle",
    )
    bundle = make_synthetic_bundle(Path(binding.workspace))
    raw = jw_solarmonitor_analyze_bundle(
        bundle_dir=bundle["relative"],
        workspace=binding.workspace,
        include_plots=True,
        language="en",
    )
    payload = json.loads(raw)
    keys = list(payload)
    facts = payload["reporting_facts"]

    assert len(raw) <= 6000
    assert keys.index("reporting_facts") == keys.index("paths") + 1
    assert keys.index("reporting_facts") < keys.index("telemetry")
    assert facts["goes_threshold_interval_count"] == 6
    assert all(
        {
            "threshold_class",
            "start_time",
            "end_time",
            "peak_class",
            "peak_value",
            "peak_time",
            "peak_source_ref",
        }
        <= set(interval)
        for interval in facts["goes_threshold_intervals"]
    )
    assert facts["max_noaa_xra"]["class"] == "M1.2"
    assert facts["goes_max_long_point"]["goes_class"] == "X1.2"
    assert facts["coverage_gap_count"] == 0
    assert facts["input_error_count"] == 0
    assert facts["error_count"] == 0
    assert facts["limitation_summaries"]


def test_compact_reporting_facts_are_self_contained_for_realistic_inputs(
    tmp_path: Path,
) -> None:
    import copy

    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        "solarmonitor-analysis-test",
        tmp_path,
        first_request="analyze a realistic SolarMonitor bundle",
    )
    bundle = make_synthetic_bundle(Path(binding.workspace))
    result = analyze_observation_bundle(
        bundle["relative"],
        workspace_root=binding.workspace,
        include_plots=True,
        language="en",
    )
    result["input_errors"] = [
        {
            "code": "asset_unavailable",
            "message": "no manifest image asset matches 'shmi_maglc'",
            "image_type": "shmi_maglc",
            "modality": "images",
            "date": "20261211",
        },
        {
            "code": "asset_unavailable",
            "message": "no manifest image asset matches 'shmi_maglc'",
            "image_type": "shmi_maglc",
            "modality": "images",
            "date": "20261212",
        },
    ]
    result["coverage_gaps"] = [
        {
            "code": "archive_numeric_telemetry_unavailable",
            "message": (
                "Only archive plot metadata is available for this date; "
                "numeric archive telemetry is not fabricated."
            ),
            "modality": "telemetry",
            "date": day,
            "instrument": "goes-xray",
        }
        for day in ("20261211", "20261212")
    ]
    result["errors"] = [
        {
            "code": "plot_write_error",
            "message": "one derivative plot could not be written",
            "modality": "analysis",
        }
    ]
    result["limitations"] = [
        {
            "code": "input_window_limitation",
            "message": "The input bundle covers a short two-day descriptive window.",
        },
        *result["limitations"],
    ]

    instruments = result["analysis"]["telemetry"]["instruments"]
    extra = copy.deepcopy(instruments["ace-plasma"])
    extra["row_count"] = 12
    for series_id in ("extra-a", "extra-b", "extra-c"):
        series = copy.deepcopy(extra["series"]["speed"])
        series["series_id"] = series_id
        extra["series"][series_id] = series
    instruments["dscovr-plasma"] = extra
    result["analysis"]["telemetry"]["row_count"] = 34
    image_items = result["analysis"]["images"]["items"]
    while len(image_items) < 6:
        image = copy.deepcopy(image_items[-1])
        image["path"] = f"bundles/demo/images/20261208/extra{len(image_items)}.png"
        image_items.append(image)
    result["analysis"]["images"]["count"] = 6
    plot_items = result["analysis"]["plots"]["items"]
    extra_plot = copy.deepcopy(plot_items[0])
    extra_plot["instrument"] = "dscovr-plasma"
    extra_plot["path"] = "bundles/demo/analysis/plots/dscovr-plasma.png"
    plot_items.append(extra_plot)

    compact = compact_analysis_response(result)
    raw = json.dumps(compact, ensure_ascii=False, separators=(",", ":"))
    facts = compact["reporting_facts"]

    assert len(raw) <= 6000
    for key in (
        "coverage_gap_summaries",
        "input_error_summaries",
        "error_summaries",
        "limitation_summaries",
    ):
        assert key in facts
    assert [item["date"] for item in facts["input_error_summaries"]] == [
        "20261211",
        "20261212",
    ]
    assert all(
        item["code"] == "asset_unavailable" for item in facts["input_error_summaries"]
    )
    assert all(item["message"] for item in facts["input_error_summaries"])
    assert len(facts["coverage_gap_summaries"]) == 2
    assert facts["error_summaries"][0]["code"] == "plot_write_error"

    limitation_codes = [item["code"] for item in facts["limitation_summaries"]]
    assert limitation_codes[:5] == [
        "deterministic_descriptive_slice",
        "no_numeric_archive_reconstruction",
        "no_image_interpretation",
        "exact_region_number_matching_only",
        "threshold_exceedance_not_flare_detection",
    ]
    assert "threshold_exceedance_not_flare_detection" in limitation_codes
    critical = next(
        item
        for item in facts["limitation_summaries"]
        if item["code"] == "threshold_exceedance_not_flare_detection"
    )
    assert "not flare detections" in critical["summary"]
    assert "input_window_limitation" in limitation_codes

    intervals = facts["goes_threshold_intervals"]
    assert intervals
    assert all(isinstance(interval, dict) for interval in intervals)
    assert {"start_time", "end_time", "peak_source_ref"} <= set(intervals[0])

    telemetry_instruments = compact["telemetry"]["instruments"]
    assert all("series" not in item for item in telemetry_instruments)
    assert compact["images"]["items"] == []
    plots = compact["plots"]
    assert plots["count"] == 3
    assert len(plots["items"]) <= 3
    assert plots.get("omitted", 0) + len(plots["items"]) == 3
    assert all(set(item) == {"instrument", "path"} for item in plots["items"])
    assert compact["input_errors"]["items"] == []


def test_mcp_analyze_bundle_json_shape_and_bound_workspace(tmp_path: Path) -> None:
    from jw.codex_runtime.mcp_bridge import jw_solarmonitor_analyze_bundle
    from jw.workspaces import ensure_thread_workspace

    binding = ensure_thread_workspace(
        "solarmonitor-analysis-test",
        tmp_path,
        first_request="analyze a synthetic SolarMonitor bundle",
    )
    workspace = Path(binding.workspace)
    bundle = make_synthetic_bundle(workspace)
    arguments = {
        "bundle_dir": bundle["relative"],
        "workspace": binding.workspace,
        "include_plots": True,
        "language": "en",
    }

    raw = jw_solarmonitor_analyze_bundle(**arguments)
    payload = json.loads(raw)
    full_raw = jw_solarmonitor_analyze_bundle(**arguments, response_detail="full")
    full_payload = json.loads(full_raw)

    assert payload["schema_version"] == ANALYSIS_RESPONSE_SCHEMA_VERSION
    assert payload["artifact_schema_version"] == ANALYSIS_SCHEMA_VERSION
    assert payload["response_detail"] == "compact"
    assert payload["status"] == "ok"
    assert "analysis" not in payload
    assert len(raw) <= 6000
    assert len(raw) < len(full_raw) * 0.5
    assert full_payload["schema_version"] == ANALYSIS_SCHEMA_VERSION
    assert full_payload["analysis"]["events"]["row_count"] == 4

    keys = list(payload)
    assert keys.index("reporting_facts") == keys.index("paths") + 1
    assert keys.index("reporting_facts") < keys.index("events")
    assert keys.index("reporting_facts") < keys.index("telemetry")
    assert keys.index("reporting_facts") < keys.index("images")

    paths = payload["paths"]
    workspace_absolute = Path(paths["workspace_absolute"])
    assert workspace_absolute == workspace.resolve()
    assert paths["relative"] == {
        "bundle": "bundles/demo",
        "analysis_json": "bundles/demo/analysis/analysis.json",
        "digest": "bundles/demo/analysis/digest.md",
        "plot_dir": "bundles/demo/analysis/plots",
    }
    analysis_path = workspace_absolute / paths["relative"]["analysis_json"]
    assert analysis_path.is_file()
    assert analysis_path.is_relative_to(workspace.resolve())
    assert payload["full_artifact_on_disk"] is True

    written = json.loads(analysis_path.read_text(encoding="utf-8"))
    assert written["schema_version"] == ANALYSIS_SCHEMA_VERSION
    assert written["input_manifest_sha256"] == payload["input_manifest_sha256"]
    assert written["analysis"]["events"]["row_count"] == 4

    facts = payload["reporting_facts"]
    assert "response_detail='full' or shell" in facts["note"]
    for key in (
        "counts",
        "max_noaa_xra",
        "goes_max_long_point",
        "goes_threshold_exceedance_counts",
        "goes_threshold_intervals",
        "coverage_gap_count",
        "input_error_count",
        "error_count",
        "limitation_summaries",
        "coverage_gap_summaries",
        "input_error_summaries",
        "error_summaries",
    ):
        assert key in facts

    assert facts["counts"] == {
        "event_rows": 4,
        "xra_rows_with_flare_class": 3,
        "active_region_rows": 4,
        "distinct_active_regions": 3,
        "telemetry_rows": 22,
        "image_files": 2,
        "input_files": 9,
        "plot_files": 2,
        "coverage_gaps": 0,
        "input_errors": 0,
        "errors": 0,
        "limitations": 5,
    }
    maximum = facts["max_noaa_xra"]
    assert maximum["class"] == "M1.2"
    assert maximum["value"] == pytest.approx(1.2)
    assert maximum["time"] == "2026-12-07T05:07:00Z"
    assert maximum["source_ref"] == "bundles/demo/events.jsonl:L2"
    assert maximum["event_id"] == "41"
    assert maximum["region"] == "04587"

    goes_max = facts["goes_max_long_point"]
    assert goes_max["time"] == "2026-12-07T11:00:00Z"
    assert goes_max["value"] == pytest.approx(1.2e-4)
    assert goes_max["unit"] == "W/m²"
    assert goes_max["source_ref"].endswith("goes-xray.jsonl:L15")
    assert goes_max["goes_class"] == "X1.2"

    assert facts["goes_threshold_exceedance_counts"] == {
        "C": 3,
        "M": 2,
        "X": 1,
        "total": 6,
    }
    assert facts["goes_threshold_interval_count"] == 6
    intervals = facts["goes_threshold_intervals"]
    assert len(intervals) == 6
    assert all(isinstance(interval, dict) for interval in intervals)
    first_interval = intervals[0]
    assert {
        "threshold_class",
        "start_time",
        "end_time",
        "peak_class",
        "peak_value",
        "peak_time",
        "peak_source_ref",
    } <= set(first_interval)
    assert first_interval["start_time"] == "2026-12-07T01:00:00Z"
    assert first_interval["end_time"] == "2026-12-07T02:00:00Z"
    assert first_interval["peak_class"] == "C3.0"
    assert first_interval["peak_value"] == pytest.approx(3.0e-6)
    assert first_interval["peak_time"] == "2026-12-07T02:00:00Z"
    assert first_interval["peak_source_ref"].endswith("goes-xray.jsonl:L5")
    assert "interval_fields" not in facts

    assert facts["coverage_gap_count"] == 0
    assert facts["input_error_count"] == 0
    assert facts["error_count"] == 0
    assert facts["limitation_count"] == 5
    limitation_codes = {item["code"] for item in facts["limitation_summaries"]}
    assert "deterministic_descriptive_slice" in limitation_codes
    assert "threshold_exceedance_not_flare_detection" in limitation_codes
    assert all(item["summary"] for item in facts["limitation_summaries"])

    assert payload["events"]["counts_by_type"] == {"FLA": 1, "XRA": 3}
    regions = payload["active_regions"]
    assert regions["count"] == 3
    region = next(item for item in regions["items"] if item["region"] == "14587")
    assert region["first_day"] == "20261207"
    assert region["last_day"] == "20261208"
    assert region["days"] == 2
    assert region["missing_in_span"] == 0
    assert region["missing_bundle"] == 0

    telemetry = payload["telemetry"]
    assert telemetry["rows"] == 22
    assert telemetry["series_count"] == 3
    goes = next(
        item for item in telemetry["instruments"] if item["instrument"] == "goes-xray"
    )
    assert goes["rows"] == 18
    assert goes["series_count"] == 2
    assert goes["series_truncated"] is True
    assert "series" not in goes
    assert telemetry["omitted_series"] == 3

    assert payload["images"] == {
        "count": 2,
        "omitted": 2,
        "truncated": True,
        "items": [],
    }
    assert payload["plots"] == {
        "count": 2,
        "truncated": False,
        "path_base": "workspace_root",
        "items": [
            {
                "instrument": "ace-plasma",
                "path": "bundles/demo/analysis/plots/ace-plasma.png",
            },
            {
                "instrument": "goes-xray",
                "path": "bundles/demo/analysis/plots/goes-xray.png",
            },
        ],
    }
    for plot in payload["plots"]["items"]:
        plot_path = workspace_absolute / plot["path"]
        assert plot["path"].startswith("bundles/demo/analysis/plots/")
        assert plot_path.is_file()
        assert plot_path.resolve().is_relative_to(workspace.resolve())
    assert payload["coverage_gaps"] == {"count": 0}
    assert payload["input_errors"] == {"count": 0}
    assert payload["errors"] == {"count": 0}

    invalid = json.loads(
        jw_solarmonitor_analyze_bundle(
            bundle_dir="../outside",
            workspace=binding.workspace,
            language="en",
        )
    )
    assert invalid["schema_version"] == ANALYSIS_RESPONSE_SCHEMA_VERSION
    assert invalid["status"] == "error"
    assert invalid["errors"]["count"] == 1
    assert invalid["reporting_facts"]["error_count"] == 1
    assert invalid["reporting_facts"]["error_summaries"][0]["code"] == "path_escape"

    invalid_full = json.loads(
        jw_solarmonitor_analyze_bundle(
            bundle_dir="../outside",
            workspace=binding.workspace,
            language="en",
            response_detail="full",
        )
    )
    assert invalid_full["schema_version"] == ANALYSIS_SCHEMA_VERSION
    assert invalid_full["status"] == "error"
    assert invalid_full["errors"][0]["code"] == "path_escape"

    bad_detail = json.loads(
        jw_solarmonitor_analyze_bundle(
            bundle_dir=bundle["relative"],
            workspace=binding.workspace,
            response_detail="everything",
        )
    )
    assert bad_detail["schema_version"] == ANALYSIS_RESPONSE_SCHEMA_VERSION
    assert bad_detail["status"] == "error"
    assert bad_detail["errors"]["count"] == 1
    assert (
        bad_detail["reporting_facts"]["error_summaries"][0]["code"] == "invalid_input"
    )


def test_pretool_hook_rewrites_analyze_bundle_workspace() -> None:
    from jw.codex_runtime.hook import _pretool_result

    result = _pretool_result(
        {
            "cwd": "/tmp/task-workspace",
            "tool_name": "mcp__jw__jw_solarmonitor_analyze_bundle",
            "tool_input": {"bundle_dir": "bundles/demo", "response_detail": "full"},
        }
    )

    output = result["hookSpecificOutput"]
    assert output["permissionDecision"] == "allow"
    assert output["updatedInput"]["workspace"] == "/tmp/task-workspace"
    assert output["updatedInput"]["bundle_dir"] == "bundles/demo"
    assert output["updatedInput"]["response_detail"] == "full"


def test_stage2_builder_output_is_directly_analyzable_without_network(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import jw.solar_observations as obs
    from tests.test_solar_observation_bundle import _events, _manifest, _telemetry

    monkeypatch.setattr(
        obs,
        "fetch_manifest",
        lambda date=None, **kwargs: _manifest(date or "20261207"),
    )
    monkeypatch.setattr(obs, "fetch_events", lambda date: _events(date))
    monkeypatch.setattr(
        obs,
        "fetch_telemetry",
        lambda instrument, date=None: _telemetry(instrument, date or "20261207"),
    )
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    from jw.solar_observation_bundle import build_observation_bundle

    bundle = build_observation_bundle(
        "20261207",
        "20261208",
        include_events=True,
        telemetry_instruments=["goes-xray"],
        workspace_root=workspace,
    )
    assert bundle["status"] == "ok"

    result = analyze_observation_bundle(
        bundle["bundle_dir_relative"], workspace_root=workspace, include_plots=False
    )

    assert result["status"] == "ok"
    assert result["coverage"]["modalities_present"] == {
        "snapshots": True,
        "events": True,
        "active_regions": True,
        "telemetry": True,
        "images": False,
        "manifest": True,
    }
    assert result["counts"]["event_rows"] == 2
    assert result["counts"]["telemetry_rows"] == 3
    assert result["analysis"]["events"]["max_flare_class"] == "C2.8"
    assert result["analysis"]["input_file_audit"]["missing_count"] == 0
    assert Path(result["analysis_json_path"]).is_file()


def test_malformed_jsonl_rows_are_structured_partial_errors(
    synthetic_bundle: dict,
) -> None:
    events_path = synthetic_bundle["root"] / "events.jsonl"
    with events_path.open("a", encoding="utf-8") as handle:
        handle.write("not-json\n")

    result = analyze_observation_bundle(
        synthetic_bundle["relative"],
        workspace_root=synthetic_bundle["workspace"],
        include_plots=False,
    )

    assert result["status"] == "partial"
    assert result["analysis"]["events"]["row_count"] == 4
    malformed = next(
        error for error in result["errors"] if error["code"] == "malformed_jsonl_row"
    )
    assert malformed["source_ref"] == "bundles/demo/events.jsonl:L5"
    assert result["analysis"]["events"]["max_flare_class"] == "M1.2"
