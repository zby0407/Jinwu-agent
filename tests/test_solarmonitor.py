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
