"""Derived-output lineage store (BOY-60).

``jw.workspaces.record_derived_lineage`` pins each derived file to the SHA-256
of the raw/project-data/derived sources it was made from; verification then
detects missing files, hash mismatches, unregistered project data, chained
invalidation, corrupt store lines, and concurrent-record races.
"""

from __future__ import annotations

import threading
from pathlib import Path

from jw.workspaces import (
    read_derived_lineage,
    record_derived_lineage,
    register_project_data_file,
    verify_derived_lineage,
)


def _layout(tmp_path: Path) -> tuple[Path, Path, Path]:
    base = tmp_path
    shared = base / "projects/p1/shared"
    run = base / "projects/p1/runs/run_x"
    for name in ("inputs", "work", "deliverables"):
        (run / name).mkdir(parents=True)
    (shared / "data").mkdir(parents=True)
    (run / "inputs/raw.csv").write_text("a,b\n1,2\n", encoding="utf-8")
    (shared / "data/obs.csv").write_text("x\n", encoding="utf-8")
    register_project_data_file(
        base,
        shared / "data/obs.csv",
        "obs.csv",
        dataset_id="d1",
        provenance={"source": "manual"},
        project_id="p1",
    )
    return shared, run, base


def _record(shared: Path, run: Path, output: str, sources: list[dict], **extra):
    return record_derived_lineage(
        shared,
        run_id="run_x",
        run_root=run,
        output_path=output,
        sources=sources,
        **extra,
    )


def test_records_and_verifies_multi_source_lineage(tmp_path):
    shared, run, _ = _layout(tmp_path)
    (run / "work/derived.csv").write_text("derived\n", encoding="utf-8")
    record = _record(
        shared,
        run,
        "work/derived.csv",
        [{"path": "inputs/raw.csv"}, {"path": "/project/data/obs.csv"}],
        transformation="merge raw with obs",
    )
    assert record["output_sha256"]
    assert {source["kind"] for source in record["sources"]} == {
        "raw_input",
        "project_data",
    }

    report = verify_derived_lineage(shared)
    assert report["status"] == "valid"
    derived = report["records"][0]
    assert derived["output"] == "ok"
    assert all(source["status"] == "ok" for source in derived["sources"])


def test_chained_derivation_verifies_through_parent_records(tmp_path):
    shared, run, _ = _layout(tmp_path)
    (run / "work/step.csv").write_text("step\n", encoding="utf-8")
    _record(shared, run, "work/step.csv", [{"path": "inputs/raw.csv"}])
    (run / "deliverables/final.csv").write_text("final\n", encoding="utf-8")
    _record(
        shared,
        run,
        "deliverables/final.csv",
        [{"path": "work/step.csv", "kind": "derived"}],
    )
    report = verify_derived_lineage(shared)
    assert report["status"] == "valid"
    final = next(
        record
        for record in report["records"]
        if record["output_path"] == "deliverables/final.csv"
    )
    assert final["sources"][0]["status"] == "ok"

    # Changing the raw input invalidates the whole chain, not just step one.
    (run / "inputs/raw.csv").write_text("a,b\n9,9\n", encoding="utf-8")
    report = verify_derived_lineage(shared)
    final = next(
        record
        for record in report["records"]
        if record["output_path"] == "deliverables/final.csv"
    )
    assert final["status"] == "invalid"
    assert final["sources"][0]["status"] == "parent_invalid"


def test_missing_source_and_hash_mismatch_are_detected(tmp_path):
    shared, run, _ = _layout(tmp_path)
    (run / "work/a.csv").write_text("a\n", encoding="utf-8")
    _record(shared, run, "work/a.csv", [{"path": "inputs/raw.csv"}])
    (run / "work/b.csv").write_text("b\n", encoding="utf-8")
    _record(shared, run, "work/b.csv", [{"path": "/project/data/obs.csv"}])

    (run / "inputs/raw.csv").unlink()
    (shared / "data/obs.csv").write_text("tampered\n", encoding="utf-8")
    report = verify_derived_lineage(shared)
    assert report["status"] == "invalid"
    by_output = {record["output_path"]: record for record in report["records"]}
    assert by_output["work/a.csv"]["sources"][0]["status"] == "missing"
    assert by_output["work/b.csv"]["sources"][0]["status"] == "mismatch"


def test_unregistered_project_data_source_is_flagged(tmp_path):
    shared, run, _ = _layout(tmp_path)
    (shared / "data/extra.csv").write_text("extra\n", encoding="utf-8")
    (run / "work/extra.csv").write_text("x\n", encoding="utf-8")
    _record(shared, run, "work/extra.csv", [{"path": "/project/data/extra.csv"}])
    report = verify_derived_lineage(shared)
    record = report["records"][0]
    assert record["sources"][0]["status"] == "unregistered"
    assert report["status"] == "invalid"


def test_changed_output_is_detected(tmp_path):
    shared, run, _ = _layout(tmp_path)
    (run / "work/out.csv").write_text("v1\n", encoding="utf-8")
    _record(shared, run, "work/out.csv", [{"path": "inputs/raw.csv"}])
    (run / "work/out.csv").write_text("v2\n", encoding="utf-8")
    report = verify_derived_lineage(shared)
    assert report["records"][0]["output"] == "changed"
    assert report["status"] == "invalid"


def test_output_paths_are_validated(tmp_path):
    shared, run, _ = _layout(tmp_path)
    for bad in ("inputs/raw.csv", "../escape.csv", "/abs/path.csv", "root.csv", ""):
        try:
            _record(shared, run, bad, [{"path": "inputs/raw.csv"}])
        except ValueError:
            continue
        raise AssertionError(f"output_path {bad!r} should be rejected")


def test_source_paths_are_validated(tmp_path):
    shared, run, _ = _layout(tmp_path)
    (run / "work/out.csv").write_text("out\n", encoding="utf-8")
    for bad in ("../../shared/ledger.jsonl", "/etc/passwd", "scratch/x.csv"):
        try:
            _record(shared, run, "work/out.csv", [{"path": bad}])
        except ValueError:
            continue
        raise AssertionError(f"source path {bad!r} should be rejected")


def test_missing_output_file_is_rejected_at_record_time(tmp_path):
    shared, run, _ = _layout(tmp_path)
    try:
        _record(shared, run, "work/never.csv", [{"path": "inputs/raw.csv"}])
    except FileNotFoundError:
        return
    raise AssertionError("recording a missing output should fail")


def test_identical_records_are_deduplicated(tmp_path):
    shared, run, _ = _layout(tmp_path)
    (run / "work/out.csv").write_text("out\n", encoding="utf-8")
    first = _record(shared, run, "work/out.csv", [{"path": "inputs/raw.csv"}])
    second = _record(shared, run, "work/out.csv", [{"path": "inputs/raw.csv"}])
    assert second["record_id"] == first["record_id"]
    assert len(read_derived_lineage(shared)["records"]) == 1


def test_changed_record_for_same_output_supersedes_the_old_one(tmp_path):
    shared, run, _ = _layout(tmp_path)
    (run / "work/out.csv").write_text("v1\n", encoding="utf-8")
    _record(shared, run, "work/out.csv", [{"path": "inputs/raw.csv"}])
    (run / "work/out.csv").write_text("v2\n", encoding="utf-8")
    _record(
        shared,
        run,
        "work/out.csv",
        [{"path": "inputs/raw.csv"}],
        transformation="regenerated",
    )
    report = verify_derived_lineage(shared)
    assert report["superseded"] == 1
    assert report["checked"] == 1
    assert report["status"] == "valid"


def test_concurrent_records_all_land(tmp_path):
    shared, run, _ = _layout(tmp_path)

    def worker(index: int) -> None:
        (run / f"work/c{index}.csv").write_text(f"c{index}\n", encoding="utf-8")
        _record(shared, run, f"work/c{index}.csv", [{"path": "inputs/raw.csv"}])

    threads = [threading.Thread(target=worker, args=(index,)) for index in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    records = read_derived_lineage(shared, run_id="run_x")["records"]
    assert len([r for r in records if r["output_path"].startswith("work/c")]) == 8
    assert verify_derived_lineage(shared, run_id="run_x")["status"] == "valid"


def test_torn_store_line_is_reported_and_self_heals(tmp_path):
    shared, run, _ = _layout(tmp_path)
    (run / "work/a.csv").write_text("a\n", encoding="utf-8")
    _record(shared, run, "work/a.csv", [{"path": "inputs/raw.csv"}])
    store = shared / "derived_lineage.jsonl"
    # Simulate a crashed writer: a partial record without trailing newline.
    with store.open("a", encoding="utf-8") as handle:
        handle.write('{"schema_version": "derived-lineage-v1", "run_i')

    (run / "work/b.csv").write_text("b\n", encoding="utf-8")
    _record(shared, run, "work/b.csv", [{"path": "inputs/raw.csv"}])

    payload = read_derived_lineage(shared, run_id="run_x")
    assert payload["read_errors"]
    outputs = {record["output_path"] for record in payload["records"]}
    assert outputs == {"work/a.csv", "work/b.csv"}
    report = verify_derived_lineage(shared, run_id="run_x")
    assert report["status"] == "invalid"  # the torn line itself is a problem
    assert report["read_errors"]
    # Later records are still individually parseable and checked.
    statuses = {record["output_path"]: record["status"] for record in report["records"]}
    assert statuses == {"work/a.csv": "valid", "work/b.csv": "valid"}


def test_verify_limit_checks_most_recent_records(tmp_path):
    shared, run, _ = _layout(tmp_path)
    for index in range(10):
        (run / f"work/f{index}.csv").write_text(f"f{index}\n", encoding="utf-8")
        _record(shared, run, f"work/f{index}.csv", [{"path": "inputs/raw.csv"}])
    report = verify_derived_lineage(shared, run_id="run_x", limit=4)
    assert report["checked"] == 4
    assert {record["output_path"] for record in report["records"]} == {
        f"work/f{index}.csv" for index in range(6, 10)
    }


def test_run_id_filter_and_legacy_run_root_fallback(tmp_path):
    shared, _run, base = _layout(tmp_path)
    other = base / "projects/p1/runs/run_y"
    (other / "work").mkdir(parents=True)
    (other / "inputs").mkdir()
    (other / "inputs/raw.csv").write_text("a,b\n1,2\n", encoding="utf-8")
    (other / "work/o.csv").write_text("o\n", encoding="utf-8")
    record_derived_lineage(
        shared,
        run_id="run_y",
        run_root=other,
        output_path="work/o.csv",
        sources=[{"path": "inputs/raw.csv"}],
    )
    assert len(read_derived_lineage(shared, run_id="run_x")["records"]) == 0
    report = verify_derived_lineage(shared, run_id="run_y")
    assert report["status"] == "valid"
    assert report["checked"] == 1
