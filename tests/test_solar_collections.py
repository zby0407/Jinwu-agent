"""Tests for jw.solar_collections, solar_collections_api, and MCP bridge tools."""

from __future__ import annotations

import csv
import io
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from starlette.testclient import TestClient

from jw import solar_collections as sc
from jw.http_api.http import app


@pytest.fixture(autouse=True)
def _isolated_data_dir(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    data_root = tmp_path / "jw-data"
    monkeypatch.setenv("JW_DATA_DIR", str(data_root))
    return data_root


def test_dynamic_data_dir_respects_monkeypatch(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    dir_a = tmp_path / "dir-a"
    dir_b = tmp_path / "dir-b"

    monkeypatch.setenv("JW_DATA_DIR", str(dir_a))
    created, bm_a = sc.upsert_bookmark(
        {
            "record_type": "daily_snapshot",
            "date": "20261207",
            "title": "Snapshot A",
        }
    )
    assert created is True
    assert (dir_a / "solar_collections" / "bookmarks.json").is_file()
    assert len(sc.list_bookmarks()) == 1

    monkeypatch.setenv("JW_DATA_DIR", str(dir_b))
    assert sc.list_bookmarks() == []
    with pytest.raises(sc.NotFoundError):
        sc.get_bookmark(bm_a["id"])


@pytest.mark.parametrize(
    ("kwargs", "expected"),
    [
        (
            {
                "record_type": "full_disk",
                "date": "20261207",
                "instrument": "shmi_maglc",
            },
            "full_disk:20261207:shmi_maglc",
        ),
        (
            {"record_type": "active_region", "date": "20261207", "region": "14587"},
            "active_region:20261207:14587:summary",
        ),
        (
            {
                "record_type": "active_region",
                "date": "20261207",
                "region": "14587",
                "instrument": "smdi_maglc",
            },
            "active_region:20261207:14587:smdi_maglc",
        ),
        (
            {"record_type": "coronal_hole", "date": "20261207", "coronal_hole": "CH12"},
            "coronal_hole:20261207:CH12",
        ),
        (
            {"record_type": "swpc_event", "date": "20261207", "event_id": "4580"},
            "swpc_event:20261207:4580",
        ),
        (
            {"record_type": "telemetry", "date": "20261207", "instrument": "goes-xray"},
            "telemetry:20261207:goes-xray",
        ),
        (
            {"record_type": "daily_snapshot", "date": "20261207"},
            "daily_snapshot:20261207:all",
        ),
    ],
)
def test_canonical_record_keys(kwargs: dict[str, str], expected: str) -> None:
    assert sc.canonical_record_key(**kwargs) == expected


@pytest.mark.parametrize("explicit", [False, True])
def test_equivalent_dates_upsert_one_bookmark(explicit: bool) -> None:
    payload = {"record_type": "daily_snapshot", "date": "2026-12-07"}
    if explicit:
        payload["record_key"] = "daily_snapshot:2026-12-07:all"
    _, first = sc.upsert_bookmark(payload)
    created, second = sc.upsert_bookmark(
        {"record_type": "daily_snapshot", "date": "20261207"}
    )
    assert not created
    assert first["id"] == second["id"]
    assert second["record_key"] == "daily_snapshot:20261207:all"


def test_dataset_edits_preserve_existing_samples() -> None:
    _, first = sc.upsert_bookmark(
        {"record_type": "daily_snapshot", "date": "20261207", "note": "original"}
    )
    dataset = sc.create_dataset({"name": "sample", "bookmark_ids": [first["id"]]})
    sc.update_bookmark(first["id"], {"note": "revised"})
    renamed = sc.update_dataset(
        dataset["id"], {"name": "renamed", "bookmark_ids": [first["id"]]}
    )
    assert renamed["records"] == dataset["records"]

    _, second = sc.upsert_bookmark(
        {"record_type": "daily_snapshot", "date": "20261208"}
    )
    expanded = sc.update_dataset(dataset["id"], {"add_bookmark_ids": [second["id"]]})
    assert expanded["records"] == [first, second]


@pytest.mark.parametrize(
    "bad_id",
    [
        "",
        "../escape",
        "a/b",
        "a\\b",
        "has spaces",
        "dots.not.allowed",
        "x" * 65,
    ],
)
def test_strict_id_and_path_containment_rejects_bad_ids(bad_id: str) -> None:
    with pytest.raises(sc.ValidationError):
        sc.validate_id(bad_id, "dataset_id")
    with pytest.raises(sc.ValidationError):
        sc.dataset_dir_path(bad_id)


def test_bookmarks_upsert_filter_patch_annotations_and_delete() -> None:
    client = TestClient(app)

    # 1. Create bookmark -> 201
    r1 = client.post(
        "/api/solarmonitor/bookmarks",
        json={
            "record_type": "active_region",
            "date": "20261207",
            "region": "14587",
            "instrument": "shmi_maglc",
            "title": "AR 14587 Magnetogram",
            "note": "Initial delta spot observation",
            "tags": ["flare-candidate", "delta"],
            "metadata": {"hale": "beta-gamma-delta", "mcintosh": "EKC"},
            "asset": {"folder": "pngs", "sub": "shmi", "filename": "ar14587.png"},
        },
    )
    assert r1.status_code == 201
    assert r1.headers["cache-control"] == "no-store"
    p1 = r1.json()
    assert p1["status"] == "ok"
    assert p1["created"] is True
    bm = p1["bookmark"]
    bm_id = bm["id"]
    assert bm["record_key"] == "active_region:20261207:14587:shmi_maglc"
    assert bm["tags"] == ["flare-candidate", "delta"]
    assert bm["annotations"] == []

    # 2. Add structured annotation -> 201
    r_ann = client.post(
        f"/api/solarmonitor/bookmarks/{bm_id}/annotations",
        json={
            "text": "Strong polarity inversion line along central axis",
            "category": "observation",
            "tags": ["pil", "shear"],
        },
    )
    assert r_ann.status_code == 201
    assert r_ann.headers["cache-control"] == "no-store"
    ann = r_ann.json()["annotation"]
    ann_id = ann["id"]
    assert ann["category"] == "observation"
    assert len(r_ann.json()["bookmark"]["annotations"]) == 1

    # 3. Upsert same record_key -> 200, merges tags/metadata/asset and preserves annotations & note when omitted
    r2 = client.post(
        "/api/solarmonitor/bookmarks",
        json={
            "record_type": "active_region",
            "date": "20261207",
            "region": "14587",
            "instrument": "shmi_maglc",
            "tags": ["delta", "x-class-watch"],
            "metadata": {"area_mh": 420},
            "asset": {"url": "/api/solarmonitor/asset/20261207/pngs/shmi/ar14587.png"},
        },
    )
    assert r2.status_code == 200
    assert r2.json()["created"] is False
    bm2 = r2.json()["bookmark"]
    assert bm2["id"] == bm_id
    assert bm2["note"] == "Initial delta spot observation"
    assert bm2["tags"] == ["flare-candidate", "delta", "x-class-watch"]
    assert bm2["metadata"] == {
        "hale": "beta-gamma-delta",
        "mcintosh": "EKC",
        "area_mh": 420,
    }
    assert bm2["asset"] == {
        "folder": "pngs",
        "sub": "shmi",
        "filename": "ar14587.png",
        "url": "/api/solarmonitor/asset/20261207/pngs/shmi/ar14587.png",
    }
    assert len(bm2["annotations"]) == 1

    # 4. Second bookmark of different type
    r3 = client.post(
        "/api/solarmonitor/bookmarks",
        json={
            "record_type": "telemetry",
            "date": "20261208",
            "instrument": "goes-xray",
            "note": "M2.1 flare peak at 04:12 UT",
            "tags": ["m-flare"],
        },
    )
    assert r3.status_code == 201
    bm3_id = r3.json()["bookmark"]["id"]

    # 5. List filters
    assert client.get("/api/solarmonitor/bookmarks").json()["total"] == 2
    assert (
        client.get("/api/solarmonitor/bookmarks?date=2026-12-07").json()["total"] == 1
    )
    assert (
        client.get("/api/solarmonitor/bookmarks?record_type=telemetry").json()["total"]
        == 1
    )
    assert client.get("/api/solarmonitor/bookmarks?region=14587").json()["total"] == 1
    assert client.get("/api/solarmonitor/bookmarks?tag=delta").json()["total"] == 1
    assert (
        client.get("/api/solarmonitor/bookmarks?q=inversion%20line").json()["total"]
        == 1
    )

    # 6. Get single bookmark + PATCH bookmark
    r_get = client.get(f"/api/solarmonitor/bookmarks/{bm_id}")
    assert r_get.status_code == 200
    assert r_get.json()["bookmark"]["id"] == bm_id

    r_patch = client.patch(
        f"/api/solarmonitor/bookmarks/{bm_id}",
        json={"title": "AR 14587 Updated", "note": "Edited note"},
    )
    assert r_patch.status_code == 200
    assert r_patch.json()["bookmark"]["title"] == "AR 14587 Updated"
    assert r_patch.json()["bookmark"]["note"] == "Edited note"

    # 7. PATCH & DELETE annotation
    r_ann_patch = client.patch(
        f"/api/solarmonitor/bookmarks/{bm_id}/annotations/{ann_id}",
        json={
            "text": "Confirmed sheared PIL with flux emergence",
            "category": "hypothesis",
            "tags": ["pil", "emergence"],
        },
    )
    assert r_ann_patch.status_code == 200
    assert r_ann_patch.json()["annotation"]["category"] == "hypothesis"

    r_ann_del = client.delete(
        f"/api/solarmonitor/bookmarks/{bm_id}/annotations/{ann_id}"
    )
    assert r_ann_del.status_code == 200
    assert r_ann_del.json()["deleted"] is True
    assert r_ann_del.json()["bookmark"]["annotations"] == []

    # 8. DELETE bookmark + 404 checks
    r_del = client.delete(f"/api/solarmonitor/bookmarks/{bm3_id}")
    assert r_del.status_code == 200
    assert r_del.json() == {"status": "ok", "deleted": True, "id": bm3_id}
    r_missing = client.get(f"/api/solarmonitor/bookmarks/{bm3_id}")
    assert r_missing.status_code == 404
    assert r_missing.headers["cache-control"] == "no-store"


def test_datasets_materialize_snapshot_isolation_patch_export_and_delete(
    _isolated_data_dir: Path,
) -> None:
    client = TestClient(app)

    # Create two bookmarks with annotations and special CSV characters
    bm1 = client.post(
        "/api/solarmonitor/bookmarks",
        json={
            "record_type": "active_region",
            "date": "20261207",
            "region": "14587",
            "instrument": "shmi_maglc",
            "title": 'AR 14587, "Complex"',
            "note": 'Line 1, with comma\nLine 2 "quoted"',
            "tags": ["ar", "cycle25"],
            "metadata": {"class": "beta-gamma", "lat": -4},
        },
    ).json()["bookmark"]
    client.post(
        f"/api/solarmonitor/bookmarks/{bm1['id']}/annotations",
        json={
            "text": "Flux emergence in trailing polarity",
            "category": "measurement",
            "tags": ["flux"],
        },
    )

    bm2 = client.post(
        "/api/solarmonitor/bookmarks",
        json={
            "record_type": "swpc_event",
            "date": "20261209",
            "event_id": "5120",
            "region": "14590",
            "title": "X1.3 Flare Event",
            "note": "GOES peak X1.3",
            "tags": ["flare", "x-class"],
        },
    ).json()["bookmark"]
    client.post(
        f"/api/solarmonitor/bookmarks/{bm2['id']}/annotations",
        json={"text": "Associated with fast halo CME?", "category": "todo"},
    )

    # Create dataset -> 201
    r_create = client.post(
        "/api/solarmonitor/datasets",
        json={
            "name": "December 2026 Eruptive Regions",
            "description": "Curated active regions and X-class flare events.",
            "research_goal": "Track magnetic shear prior to eruptive flares.",
            "tags": ["eruptive", "cycle25"],
            "bookmark_ids": [bm1["id"], bm2["id"]],
        },
    )
    assert r_create.status_code == 201
    assert r_create.headers["cache-control"] == "no-store"
    detail = r_create.json()["dataset"]
    ds_id = detail["id"]

    assert detail["schema_version"] == "jw.solar_user_dataset.v1"
    assert detail["record_count"] == 2
    assert detail["annotation_count"] == 2
    assert detail["date_range"] == {"start": "20261207", "end": "20261209"}
    assert detail["regions"] == ["14587", "14590"]
    assert detail["record_type_counts"] == {"active_region": 1, "swpc_event": 1}
    assert detail["files"] == {
        "manifest": "dataset.json",
        "records_jsonl": "records.jsonl",
        "records_csv": "records.csv",
        "annotations": "annotations.json",
        "readme": "README.md",
    }

    # Verify all 5 files materialized on disk
    ds_dir = Path(detail["dataset_dir"])
    assert ds_dir == (_isolated_data_dir / "solar_datasets" / ds_id).resolve()
    for fname in detail["files"].values():
        assert (ds_dir / fname).is_file()

    # Validate dataset.json
    manifest_disk = json.loads((ds_dir / "dataset.json").read_text(encoding="utf-8"))
    assert len(manifest_disk["records"]) == 2

    # Validate records.jsonl
    jsonl_lines = (ds_dir / "records.jsonl").read_text(encoding="utf-8").splitlines()
    assert len(jsonl_lines) == 2
    assert json.loads(jsonl_lines[0])["id"] == bm1["id"]

    # Validate records.csv headers & escaping
    csv_text = (ds_dir / "records.csv").read_text(encoding="utf-8")
    rows = list(csv.reader(io.StringIO(csv_text)))
    assert rows[0] == list(sc.CSV_COLUMNS)
    assert len(rows) == 3
    assert rows[1][0] == bm1["id"]
    assert rows[1][4] == 'AR 14587, "Complex"'
    assert rows[1][9] == 'Line 1, with comma\nLine 2 "quoted"'
    assert rows[1][11] == "1"
    assert "[measurement] Flux emergence in trailing polarity" in rows[1][12]

    # Validate annotations.json
    ann_disk = json.loads((ds_dir / "annotations.json").read_text(encoding="utf-8"))
    assert ann_disk["total_annotations"] == 2
    assert ann_disk["category_counts"] == {"measurement": 1, "todo": 1}

    # Validate README.md
    readme_text = (ds_dir / "README.md").read_text(encoding="utf-8")
    assert "December 2026 Eruptive Regions" in readme_text
    assert "Track magnetic shear prior to eruptive flares." in readme_text
    assert "20261207" in readme_text and "20261209" in readme_text
    assert "14587" in readme_text and "14590" in readme_text
    assert "active_region" in readme_text and "swpc_event" in readme_text

    # Delete bm1 from bookmarks.json and ensure dataset snapshot stays intact!
    assert client.delete(f"/api/solarmonitor/bookmarks/{bm1['id']}").status_code == 200
    r_ds_get = client.get(f"/api/solarmonitor/datasets/{ds_id}")
    assert r_ds_get.status_code == 200
    assert len(r_ds_get.json()["dataset"]["records"]) == 2
    assert r_ds_get.json()["dataset"]["records"][0]["id"] == bm1["id"]

    # Create bm3 and PATCH dataset with add_bookmark_ids / remove_bookmark_ids
    bm3 = client.post(
        "/api/solarmonitor/bookmarks",
        json={
            "record_type": "full_disk",
            "date": "20261210",
            "instrument": "aia_0193",
            "title": "AIA 193 Full Disk",
        },
    ).json()["bookmark"]

    r_patch_delta = client.patch(
        f"/api/solarmonitor/datasets/{ds_id}",
        json={
            "name": "December 2026 Eruptive Regions v2",
            "add_bookmark_ids": [bm3["id"]],
            "remove_bookmark_ids": [bm2["id"]],
        },
    )
    assert r_patch_delta.status_code == 200
    patched = r_patch_delta.json()["dataset"]
    assert patched["name"] == "December 2026 Eruptive Regions v2"
    # bm1 snapshot is still preserved alongside newly added bm3!
    assert patched["bookmark_ids"] == [bm1["id"], bm3["id"]]
    assert patched["record_count"] == 2
    assert patched["date_range"] == {"start": "20261207", "end": "20261210"}

    # Full replace via bookmark_ids
    r_patch_replace = client.patch(
        f"/api/solarmonitor/datasets/{ds_id}",
        json={"bookmark_ids": [bm3["id"]]},
    )
    assert r_patch_replace.status_code == 200
    assert r_patch_replace.json()["dataset"]["bookmark_ids"] == [bm3["id"]]
    assert r_patch_replace.json()["dataset"]["record_count"] == 1

    # Conflicting modes rejected with 400
    r_conflict_patch = client.patch(
        f"/api/solarmonitor/datasets/{ds_id}",
        json={"bookmark_ids": [bm3["id"]], "add_bookmark_ids": [bm2["id"]]},
    )
    assert r_conflict_patch.status_code == 400

    # Export all 4 formats
    for fmt, expected_ct in (
        ("csv", "text/csv"),
        ("json", "application/json"),
        ("jsonl", "application/x-ndjson"),
        ("readme", "text/markdown"),
    ):
        r_exp = client.get(f"/api/solarmonitor/datasets/{ds_id}/export?format={fmt}")
        assert r_exp.status_code == 200
        assert expected_ct in r_exp.headers["content-type"]
        assert "attachment; filename=" in r_exp.headers["content-disposition"]
        assert r_exp.headers["cache-control"] == "no-store"

    assert (
        client.get(f"/api/solarmonitor/datasets/{ds_id}/export?format=xml").status_code
        == 400
    )

    # List datasets
    r_list = client.get("/api/solarmonitor/datasets")
    assert r_list.status_code == 200
    assert r_list.json()["total"] == 1

    # Delete dataset removes index entry and disk directory
    r_del = client.delete(f"/api/solarmonitor/datasets/{ds_id}")
    assert r_del.status_code == 200
    assert r_del.json() == {"status": "ok", "deleted": True, "id": ds_id}
    assert not ds_dir.exists()
    assert client.get(f"/api/solarmonitor/datasets/{ds_id}").status_code == 404


def test_invalid_inputs_and_malformed_requests_return_400() -> None:
    client = TestClient(app)

    assert (
        client.post(
            "/api/solarmonitor/bookmarks",
            content=b"not-json",
            headers={"Content-Type": "application/json"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/solarmonitor/bookmarks",
            json={"record_type": "unknown", "date": "20261207"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/api/solarmonitor/bookmarks",
            json={"record_type": "full_disk", "date": "20261207"},
        ).status_code
        == 400
    )
    assert client.get("/api/solarmonitor/bookmarks/bad.id").status_code == 400
    assert (
        client.post(
            "/api/solarmonitor/datasets",
            json={"name": "Missing BM", "bookmark_ids": ["bm_missing"]},
        ).status_code
        == 404
    )

    bm = client.post(
        "/api/solarmonitor/bookmarks",
        json={"record_type": "daily_snapshot", "date": "20261207"},
    ).json()["bookmark"]
    assert (
        client.post(
            f"/api/solarmonitor/bookmarks/{bm['id']}/annotations",
            json={"text": "test", "category": "invalid_cat"},
        ).status_code
        == 400
    )
    assert (
        client.post(
            f"/api/solarmonitor/bookmarks/{bm['id']}/annotations",
            json={"text": "   ", "category": "observation"},
        ).status_code
        == 400
    )


def test_concurrent_bookmark_upserts_and_annotations_remain_consistent() -> None:
    def worker(idx: int) -> str:
        _, bm = sc.upsert_bookmark(
            {
                "record_type": "active_region",
                "date": "20261207",
                "region": str(14500 + idx),
                "note": f"Region {idx}",
                "tags": ["concurrent"],
            }
        )
        sc.add_annotation(
            bm["id"],
            {"text": f"Observation {idx}", "category": "observation"},
        )
        return bm["id"]

    with ThreadPoolExecutor(max_workers=8) as pool:
        ids = list(pool.map(worker, range(20)))

    assert len(set(ids)) == 20
    all_bms = sc.list_bookmarks()
    assert len(all_bms) == 20
    assert all(len(bm["annotations"]) == 1 for bm in all_bms)


def test_mcp_bridge_solar_collections_read_only_tools() -> None:
    from jw.codex_runtime.mcp_bridge import (
        jw_solar_get_user_dataset,
        jw_solar_list_bookmarks,
        jw_solar_list_user_datasets,
        mcp,
    )

    tools_by_name = {tool.name: tool for tool in mcp._tool_manager.list_tools()}
    for name in (
        "jw_solar_list_bookmarks",
        "jw_solar_list_user_datasets",
        "jw_solar_get_user_dataset",
    ):
        assert name in tools_by_name
        assert tools_by_name[name].annotations is not None
        assert tools_by_name[name].annotations.readOnlyHint is True

    _, bm = sc.upsert_bookmark(
        {
            "record_type": "coronal_hole",
            "date": "20261207",
            "coronal_hole": "CH99",
            "tags": ["high-speed-stream"],
            "note": "Equatorial coronal hole",
        }
    )
    ds = sc.create_dataset(
        {
            "name": "CH Study",
            "research_goal": "Track equatorial CH99.",
            "tags": ["hss"],
            "bookmark_ids": [bm["id"]],
        }
    )

    bms_res = json.loads(jw_solar_list_bookmarks(tag="high-speed-stream"))
    assert bms_res["status"] == "ok"
    assert bms_res["total"] == 1
    assert bms_res["bookmarks"][0]["id"] == bm["id"]

    ds_list_res = json.loads(jw_solar_list_user_datasets(q="CH99"))
    assert ds_list_res["status"] == "ok"
    assert ds_list_res["total"] == 1
    assert ds_list_res["datasets"][0]["id"] == ds["id"]

    ds_get_res = json.loads(jw_solar_get_user_dataset(ds["id"]))
    assert ds_get_res["status"] == "ok"
    assert ds_get_res["dataset"]["id"] == ds["id"]
    assert len(ds_get_res["dataset"]["records"]) == 1

    missing_res = json.loads(jw_solar_get_user_dataset("ds_missing"))
    assert missing_res["status"] == "error"
