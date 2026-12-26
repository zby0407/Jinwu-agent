"""Unit and route tests for jw.solarmonitor and solarmonitor_api."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from unittest.mock import patch

import pytest
from starlette.testclient import TestClient

from jw import solarmonitor as sm
from jw.langgraph_dev.http import app


@pytest.fixture(autouse=True)
def _reset_cache(monkeypatch: pytest.MonkeyPatch, tmp_path) -> None:
    monkeypatch.setenv("JW_SOLARMONITOR_CACHE_DIR", str(tmp_path / "sm-cache"))
    monkeypatch.setenv("JW_SOLARMONITOR_DISABLE_PREWARM", "1")
    sm.clear_cache()


def test_default_date_respects_0045_utc_rollover() -> None:
    before = datetime(2026, 12, 7, 0, 44, tzinfo=UTC)
    after = datetime(2026, 12, 7, 0, 45, tzinfo=UTC)
    assert sm.default_date(before) == "20261206"
    assert sm.default_date(after) == "20261207"


def test_validate_date_accepts_dash_or_compact_and_rejects_bad() -> None:
    now = datetime(2026, 12, 7, 12, 0, tzinfo=UTC)
    assert sm.validate_date("2025-05-15", now=now) == "20250515"
    assert sm.validate_date("20250515", now=now) == "20250515"
    with pytest.raises(ValueError):
        sm.validate_date("19951231", now=now)
    with pytest.raises(ValueError):
        sm.validate_date("20260230", now=now)
    with pytest.raises(ValueError):
        sm.validate_date("not-a-date", now=now)


def test_fetch_manifest_normalizes_missing_fields_and_404() -> None:
    now = datetime(2026, 12, 7, 10, 0, tzinfo=UTC)
    sample = {
        "ar_summary": [{"number": "14587", "pos": ["S04E18", '(-301",-70")']}],
        "fd": {"shmi_maglc": "shmi_maglc_fd_20261207_065830.png"},
        "issue_time": ["7-Dec-2026 00:30 UT", "7-Dec-2026 08:30 UT"],
    }

    def fake_open(url: str, _limit: int) -> tuple[bytes, str | None]:
        if url.endswith("manifest.json"):
            return json.dumps(sample).encode(), "application/json"
        raise sm.NotFoundError(url)

    with patch.object(sm, "_open", side_effect=fake_open):
        res = sm.fetch_manifest("20261207", now=now)

    assert res["status"] == "ok"
    assert res["has_data"] is True
    assert res["date"] == "20261207"
    assert res["warning"] is None
    assert res["ar_summary"][0]["number"] == "14587"
    assert res["imagemaps"] == {}
    assert res["thmb"] == []

    sm.clear_cache()
    with patch.object(sm, "_open", side_effect=sm.NotFoundError("404")):
        empty = sm.fetch_manifest("20261201", now=now)
    assert empty["has_data"] is False
    assert empty["ar_summary"] is None
    assert empty["fd"] == {}


def test_lookup_region_supports_leading_zeros_and_4digit_shorthand() -> None:
    idx = {
        "08126": "19980105",
        "13664": "20240515",
        "14587": "20261207",
        "14588": "20261207",
    }
    with patch.object(
        sm, "_open", return_value=(json.dumps(idx).encode(), "application/json")
    ):
        r1 = sm.lookup_region("8126")
        assert r1["exact"] == {"region": "08126", "last_date": "19980105"}

        r2 = sm.lookup_region("4587")
        assert r2["exact"] == {"region": "14587", "last_date": "20261207"}

        r3 = sm.lookup_region("1458")
        assert r3["exact"] is None
        assert [m["region"] for m in r3["matches"][:2]] == ["14587", "14588"]


def test_fetch_asset_rejects_traversal_and_bad_folder() -> None:
    now = datetime(2026, 12, 7, 10, 0, tzinfo=UTC)
    with pytest.raises(ValueError):
        sm.fetch_asset("20261207", "meta", "shmi", "foo.txt", now=now)
    with pytest.raises(ValueError):
        sm.fetch_asset("20261207", "pngs", "../etc", "passwd", now=now)
    with pytest.raises(ValueError):
        sm.fetch_asset("20261207", "pngs", "shmi", "..secret.png", now=now)


def test_parse_swpc_events_extracts_rows_and_region() -> None:
    raw = """\
:Product: 20261207events.txt
:Created: 2026 Dec 07 0827 UT
#Event    Begin    Max       End  Obs  Q  Type  Loc/Frq   Particulars       Reg#
#-------------------------------------------------------------------------------

  40 +     0144   0151      0156  G18  5   XRA  1-8A      B7.1    5.2E-04
  50       0620   0625      0632  G18  5   XRA  1-8A      C2.8    1.4E-03   4587
  50       0621   0625      0630  LEA  3   FLA  S04E18    SF                4587
"""
    created, rows = sm.parse_swpc_events(raw)
    assert created == "2026 Dec 07 0827 UT"
    assert len(rows) == 3
    assert rows[0]["event_id"] == "40"
    assert rows[0]["marker"] == "+"
    assert rows[0]["type"] == "XRA"
    assert rows[0]["region"] is None
    assert rows[1]["region"] == "4587"
    assert "C2.8" in rows[1]["particulars"]
    assert rows[2]["type"] == "FLA"
    assert rows[2]["loc_frq"] == "S04E18"
    assert rows[2]["region"] == "4587"


def test_solarmonitor_http_routes_end_to_end() -> None:
    client = TestClient(app)

    fake_manifest = {
        "ar_summary": [],
        "fd": {"shmi_maglc": "shmi_maglc_fd_20261207_065830.png"},
        "fd_panels": {"1": []},
    }
    png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16

    def fake_open(url: str, _limit: int) -> tuple[bytes, str | None]:
        if url.endswith("manifest.json"):
            return json.dumps(fake_manifest).encode(), "application/json"
        if url.endswith("regions.json"):
            return json.dumps({"14587": "20261207"}).encode(), "application/json"
        if url.endswith(".png"):
            return png_bytes, "image/png"
        if "noaa_events_raw_" in url:
            return b":Created: 2026 Dec 07 0827 UT\n", "text/plain"
        if "xrays-1-day.json" in url:
            return (
                json.dumps(
                    [
                        {
                            "time_tag": "2026-12-07T08:00:00Z",
                            "energy": "0.1-0.8nm",
                            "flux": 1.2e-6,
                        }
                    ]
                ).encode(),
                "application/json",
            )
        raise sm.NotFoundError(url)

    with patch.object(sm, "_open", side_effect=fake_open):
        r_m = client.get("/api/solarmonitor/manifest?date=20261207")
        assert r_m.status_code == 200
        assert r_m.json()["has_data"] is True

        r_r = client.get("/api/solarmonitor/regions/lookup?q=14587")
        assert r_r.status_code == 200
        assert r_r.json()["exact"]["region"] == "14587"

        r_a = client.get(
            "/api/solarmonitor/asset/20261207/pngs/shmi/shmi_maglc_fd_20261207_065830.png?download=1"
        )
        assert r_a.status_code == 200
        assert r_a.headers["content-type"] == "image/png"
        assert "attachment;" in r_a.headers["content-disposition"]

        r_e = client.get("/api/solarmonitor/events/20261207")
        assert r_e.status_code == 200
        assert r_e.json()["available"] is True

        r_t = client.get("/api/solarmonitor/telemetry/goes-xray?date=20261207")
        assert r_t.status_code == 200
        payload = r_t.json()
        assert payload["instrument"] == "goes-xray"
        assert (
            payload["archive_plot_path"] == "/api/solarmonitor/plot/goes-xray/20261207"
        )

        r_p = client.get("/api/solarmonitor/plot/goes-xray/20261207")
        assert r_p.status_code == 200
        assert r_p.content == png_bytes

        r_bad = client.get("/api/solarmonitor/telemetry/unknown")
        assert r_bad.status_code == 404


@pytest.mark.parametrize(
    ("instrument", "feed", "days", "energy"),
    [
        ("goes-xray", "xrays", 1, "0.1-0.8nm"),
        ("goes-proton", "integral-protons", 3, ">=10 MeV"),
        ("goes-electron", "integral-electrons", 3, ">=2 MeV"),
    ],
)
def test_goes_week_window_is_opt_in(instrument, feed, days, energy) -> None:
    client = TestClient(app)
    url = f"/api/solarmonitor/telemetry/{instrument}"

    def fake_open(url: str, _limit: int) -> tuple[bytes, str]:
        value = 7 if url.endswith("-7-day.json") else 1
        row = {"time_tag": "2026-12-01T00:00:00Z", "energy": energy, "flux": value}
        return json.dumps([row]).encode(), "application/json"

    with patch.object(sm, "_open", side_effect=fake_open):
        normal = client.get(url).json()["live"]
        week = client.get(url, params={"window": "7d"}).json()["live"]
        assert normal["source_url"].endswith(f"/{feed}-{days}-day.json")
        assert normal["series"][0]["points"][0][1] == 1
        assert week["source_url"].endswith(f"/{feed}-7-day.json")
        assert week["series"][0]["points"][0][1] == 7
        assert client.get(url, params={"window": "30d"}).status_code == 400
        assert client.get(url + "?date=20200101&window=7d").json()["live"] is None


def test_disk_cache_survives_memory_clear_and_serves_304() -> None:
    png_bytes = b"\x89PNG\r\n\x1a\n" + b"\x01" * 32
    calls = 0

    def fake_open(_url: str, _limit: int) -> tuple[bytes, str | None]:
        nonlocal calls
        calls += 1
        return png_bytes, "image/png"

    now = datetime(2026, 12, 7, 10, 0, tzinfo=UTC)
    with patch.object(sm, "_open", side_effect=fake_open):
        first = sm.fetch_asset(
            "20261207", "pngs", "shmi", "shmi_maglc_fd_20261207_065830.png", now=now
        )
        assert first["immutable"] is True
        assert calls == 1

        # Simulate process restart by clearing in-memory cache; disk cache should hit.
        sm.clear_cache()
        second = sm.fetch_asset(
            "20261207", "pngs", "shmi", "shmi_maglc_fd_20261207_065830.png", now=now
        )
        assert second["bytes"] == png_bytes
        assert calls == 1

        client = TestClient(app)
        resp = client.get(
            "/api/solarmonitor/asset/20261207/pngs/shmi/shmi_maglc_fd_20261207_065830.png"
        )
        assert resp.status_code == 200
        assert "immutable" in resp.headers["cache-control"]
        etag = resp.headers["etag"]

        resp_304 = client.get(
            "/api/solarmonitor/asset/20261207/pngs/shmi/shmi_maglc_fd_20261207_065830.png",
            headers={"If-None-Match": etag},
        )
        assert resp_304.status_code == 304


def test_prewarm_targets_prioritizes_tab_thumbs_then_primary_plates() -> None:
    manifest = {
        "thmb": ["shmi_maglc_thumb.png", "saia_00094_thumb.png"],
        "fd_panels": {
            "1": [{"type": "shmi_maglc", "state": "img"}],
            "3": [{"type": "saia_00094", "state": "img"}],
        },
        "fd": {"shmi_maglc": "shmi_maglc_fd_20261207_065830.png"},
        "pr": {"shmi_maglc": "shmi_maglc_pr_20261207_065830.png"},
    }
    targets = sm._prewarm_targets(manifest)
    assert targets == [
        ("pngs", "thmb", "shmi_maglc_thumb.png"),
        ("pngs", "thmb", "saia_00094_thumb.png"),
        ("pngs", "shmi", "shmi_maglc_fd_20261207_065830.png"),
        ("pngs", "shmi", "shmi_maglc_pr_20261207_065830.png"),
    ]


def _agent_manifest() -> dict:
    return {
        "status": "ok",
        "date": "20261207",
        "utc_today": "20261207",
        "has_data": True,
        "warning": None,
        "source_url": "https://solarmonitor.org/generated/2026/12/07/manifest.json",
        "issue_time": ["7-Dec-2026 00:30 UT", "7-Dec-2026 08:30 UT"],
        "ar_summary": [{"number": "14587", "pos": ["S04E18", '(-301",-70")']}],
        "ch_summary": [{"number": "CH1", "cent": "N12W04"}],
        "forecast": [{"region": "14587", "c": ["", "", "35"]}],
        "fd": {"shmi_maglc": "shmi_maglc_fd_20261207_065830.png"},
        "ch": {"saia_chimr": "saia_chimr_ch_20261207_065830.png"},
        "pr": {"shmi_maglc": "shmi_maglc_pr_20261207_065830.png"},
        "fits": {"shmi_maglc": "shmi_maglc_fd_20261207_065830.fts.gz"},
        "thmb": ["shmi_maglc_thumb.png"],
        "fd_panels": {
            "1": [
                {
                    "type": "shmi_maglc",
                    "state": "img",
                    "caption": "HMI Mag",
                    "inst": "shmi",
                    "file": "shmi_maglc_fd_20261207_065830.png",
                }
            ]
        },
        "regions": {
            "14587": {
                "ar": {"shmi_maglc": "shmi_maglc_ar_14587_20261207_065830.png"},
                "ar_small": {
                    "shmi_maglc": "shmi_maglc_ar_14587_20261207_065830_small60.jpg"
                },
                "ap": {"shmi_maglc": "shmi_maglc_ap_14587_20261207_065830.png"},
                "ap_small": {},
                "panels": {},
            }
        },
    }


def _agent_events() -> dict:
    return {
        "status": "ok",
        "date": "20261207",
        "available": True,
        "created": "2026 Dec 07 0827 UT",
        "source_url": "https://solarmonitor.org/data/2026/12/07/meta/noaa_events_raw_20261207.txt",
        "events": [
            {
                "event_id": "40",
                "type": "XRA",
                "particulars": "B7.1    5.2E-04",
            },
            {
                "event_id": "50",
                "type": "XRA",
                "particulars": "C2.8    1.4E-03",
                "region": "4587",
            },
            {"event_id": "51", "type": "FLA", "particulars": "SF"},
        ],
    }


def _agent_telemetry() -> dict:
    return {
        "status": "ok",
        "instrument": "goes-xray",
        "label": "GOES X-ray",
        "date": "20261207",
        "is_recent": True,
        "live": {
            "scale": "log",
            "unit": "W/m²",
            "series": [
                {"id": "long", "points": [[1000, None], [2000, 1.2e-6]]},
                {"id": "short", "points": [[1000, 2.0e-7], [2000, None]]},
            ],
            "source_url": "https://services.swpc.noaa.gov/json/goes/xrays.json",
        },
        "live_error": None,
        "archive_plot_path": "/api/solarmonitor/plot/goes-xray/20261207",
        "archive_source_url": "https://solarmonitor.org/data/2026/12/07/pngs/goes/goes_xrays_20261207.png",
        "external_live_url": "https://services.swpc.noaa.gov/images/goes-xray-flux.gif",
        "caption": None,
    }


def test_solar_observation_snapshot_composes_versioned_agent_schema(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from jw import solar_observations as obs

    def fake_manifest(date=None, **kwargs):
        assert date == "2026-12-07"
        assert kwargs["prewarm"] is False
        return _agent_manifest()

    def fake_events(date):
        assert date == "20261207"
        return _agent_events()

    def fake_telemetry(instrument, date=None):
        assert (instrument, date) == ("goes-xray", "20261207")
        return _agent_telemetry()

    monkeypatch.setattr(obs, "fetch_manifest", fake_manifest)
    monkeypatch.setattr(obs, "fetch_events", fake_events)
    monkeypatch.setattr(obs, "fetch_telemetry", fake_telemetry)

    snapshot = obs.build_snapshot(
        "2026-12-07",
        include_events=True,
        telemetry_instruments=["goes-xray"],
    )

    assert snapshot["schema_version"] == "jw.solarmonitor.snapshot.v1"
    assert snapshot["status"] == "ok"
    assert snapshot["date"] == "20261207"
    assert snapshot["has_data"] is True
    assert snapshot["issue_time"][1] == "7-Dec-2026 08:30 UT"
    assert snapshot["source_urls"]["manifest"].endswith("manifest.json")
    assert snapshot["source_urls"]["events"].endswith("noaa_events_raw_20261207.txt")
    assert snapshot["active_regions"]["count"] == 1
    assert snapshot["active_regions"]["rows"][0]["number"] == "14587"
    assert snapshot["coronal_holes"]["count"] == 1
    assert snapshot["flare_forecast"]["rows"][0]["region"] == "14587"

    events = snapshot["events"]
    assert events["count"] == 3
    assert events["counts_by_type"] == {"FLA": 1, "XRA": 2}
    assert events["max_flare_class"] == "C2.8"
    assert events["max_flare"]["event_id"] == "50"
    assert "raw" not in events

    assets = snapshot["asset_index"]
    assert assets["count"] == len(assets["items"])
    assert assets["counts_by_kind"]["full_disk"] == 1
    assert assets["counts_by_kind"]["coronal_hole"] == 1
    assert assets["counts_by_kind"]["flare_probability"] == 1
    assert assets["counts_by_kind"]["fits"] == 1
    assert assets["counts_by_kind"]["region"] == 1
    fd_asset = next(item for item in assets["items"] if item["kind"] == "full_disk")
    assert fd_asset["api_path"] == (
        "/api/solarmonitor/asset/20261207/pngs/shmi/shmi_maglc_fd_20261207_065830.png"
    )
    assert fd_asset["source_url"].startswith("https://solarmonitor.org/data/")
    assert all("bytes" not in item for item in assets["items"])

    telemetry = snapshot["telemetry"]["items"]["goes-xray"]
    assert telemetry["available"] is True
    assert telemetry["series_count"] == 2
    assert telemetry["point_counts"] == {"long": 2, "short": 2}
    assert telemetry["total_points"] == 4
    assert telemetry["time_range"]["start_ms"] == 1000
    assert telemetry["time_range"]["end_ms"] == 2000
    assert telemetry["latest_values"]["long"]["value"] == 1.2e-6
    assert telemetry["latest_values"]["short"]["time_ms"] == 1000
    assert telemetry["archive_plot_path"].endswith("/goes-xray/20261207")
    assert "points" not in telemetry
    json.dumps(snapshot, allow_nan=False)


def test_solar_observation_snapshot_returns_structured_input_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from jw import solar_observations as obs

    def bad_manifest(date=None, **kwargs):
        raise ValueError(f"invalid SolarMonitor date: {date!r}")

    monkeypatch.setattr(obs, "fetch_manifest", bad_manifest)
    invalid_date = obs.build_snapshot("not-a-date")
    assert invalid_date["status"] == "error"
    assert invalid_date["errors"][0]["code"] == "invalid_date"
    assert invalid_date["schema_version"] == "jw.solarmonitor.snapshot.v1"

    malformed = obs.build_snapshot(
        telemetry_instruments="goes-xray",
    )
    assert malformed["status"] == "error"
    assert malformed["errors"][0]["code"] == "invalid_input"

    unknown = obs.build_snapshot(telemetry_instruments=["goes-xray", "not-real"])
    assert unknown["status"] == "error"
    assert any(
        error["code"] == "unknown_telemetry_instrument" for error in unknown["errors"]
    )
    assert "goes-xray" in unknown["errors"][0]["available_instruments"]


def test_solar_observation_materialize_rejects_traversal_and_fits(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from jw import solar_observations as obs

    monkeypatch.setattr(
        obs, "fetch_manifest", lambda date=None, **kw: _agent_manifest()
    )

    fetch_calls = []

    def forbidden_fetch(*args, **kwargs):
        fetch_calls.append((args, kwargs))
        raise AssertionError("unsafe input must be rejected before asset fetch")

    workspace = tmp_path / "workspace"
    workspace.mkdir()
    monkeypatch.setattr(obs, "fetch_asset", forbidden_fetch)
    traversal = obs.materialize_images(
        "20261207",
        ["fd:shmi_maglc"],
        output_subdir="../outside",
        workspace_root=workspace,
    )
    assert traversal["status"] == "error"
    assert traversal["errors"][0]["code"] == "invalid_output_subdir"
    assert not (tmp_path / "outside").exists()
    assert fetch_calls == []

    fits = obs.materialize_images(
        "20261207",
        ["fits:shmi_maglc"],
        workspace_root=workspace,
    )
    assert fits["status"] == "error"
    assert fits["errors"][0]["code"] == "unsupported_asset_type"
    assert fetch_calls == []


def test_solar_observation_materialize_rejects_workspace_symlink_escape(
    tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from jw import solar_observations as obs

    workspace = tmp_path / "workspace"
    outside = tmp_path / "outside"
    workspace.mkdir()
    outside.mkdir()
    (workspace / "solar_observations").symlink_to(outside, target_is_directory=True)
    monkeypatch.setattr(
        obs, "fetch_manifest", lambda date=None, **kw: _agent_manifest()
    )
    monkeypatch.setattr(
        obs,
        "fetch_asset",
        lambda *args, **kw: {
            "bytes": b"png",
            "media_type": "image/png",
            "filename": "image.png",
            "source_url": "https://example.invalid/image.png",
        },
    )

    result = obs.materialize_images(
        "20261207",
        ["fd:shmi_maglc"],
        workspace_root=workspace,
    )

    assert result["status"] == "error"
    assert result["errors"][0]["code"] == "invalid_output_subdir"
    assert not list(outside.iterdir())
