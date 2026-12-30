"""Shared originals keep their own provenance and never alias mutable inputs."""

from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path

import pytest

from jw.data_objects import DataObjects
from jw.scientific_data.acquisition import acquire
from jw.scientific_data.policy import AcquisitionPolicy
from jw.scientific_data.sources import SourceCatalog
from jw.tools import scientific_data as tools


def test_independent_receipts_reuse_one_verified_original(tmp_path, monkeypatch):
    monkeypatch.setattr(tools, "_workspace", lambda config: tmp_path)
    rows = []
    for name in ("first", "second"):
        source = tmp_path / f"{name}.csv"
        source.write_text("x,y\n1,2\n", encoding="utf-8")
        payload = json.loads(
            tools.sci_data_acquire_only.invoke(
                {
                    "request_json": '{"research_goal":"verify observations"}',
                    "urls_json": json.dumps([{"url": source.as_uri(), "title": name}]),
                    "run_id": name,
                }
            )
        )
        assert payload["status"] == "ok", payload
        rows.append(json.loads(Path(payload["receipt_path"]).read_text())["results"][0])
        assert not source.samefile(rows[-1]["path"])
        source.write_bytes(b"changed")

    a, b = rows
    assert a["url"] != b["url"]
    assert a["path"] == b["path"]
    assert not a["from_cache"] and b["from_cache"]
    path = Path(a["path"])
    assert path.stem == a["sha256"][7:]
    assert path.stat().st_mode & 0o222 == 0
    assert b"1,2" in path.read_bytes()
    assert (
        len(list(tmp_path.rglob("*.csv"))) == 3
    )  # Two sources, one immutable original.


def test_verified_scoped_offline_cache_and_corruption(tmp_path):
    url = "https://example.org/table.csv"

    class Fetcher:
        def fetch(self, url, *, policy):
            return 200, b"time,value\n1,2\n", "text/csv"

    def fetch(run, online):
        catalog = SourceCatalog()
        catalog.add(url=url, title="table", role="unknown")
        return acquire(
            catalog,
            policy=AcquisitionPolicy(
                allow_network=online, allowed_hosts=("example.org",)
            ),
            workdir=tmp_path / run,
            workspace=tmp_path,
            fetcher=Fetcher(),
        )

    first = fetch("a", True)
    assert fetch("a", False).stats["attempts"] == 0
    assert fetch("a", False).fetched[0].from_cache
    assert fetch("b", False).stats["denied"] == 1
    original = Path(first.fetched[0].path)
    original.chmod(0o644)
    original.write_bytes(b"tampered")
    assert fetch("a", False).stats["denied"] == 1
    assert "hash changed" in fetch("b", True).failed[0].error
    assert original.read_bytes() == b"tampered"


def test_parallel_publication_is_scoped_and_does_not_follow_links(tmp_path):
    store = DataObjects(tmp_path / "one")
    payload = b"data" * 10000
    digest = hashlib.sha256(payload).hexdigest()
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(lambda _: store.put(payload, digest, ".bin"), range(8)))
    assert sum(not reused for _, reused in results) == 1
    assert len({path for path, _ in results}) == 1
    original = store.verify(digest, ".bin")
    assert store.put(payload, digest, ".csv")[0].read_bytes() == payload
    other = DataObjects(tmp_path / "two").put(payload, digest, ".bin")[0]
    assert not original.samefile(other)
    if os.name != "nt":
        broken = tmp_path / "broken"
        broken.mkdir()
        (broken / "scientific_data").symlink_to(tmp_path / "one/scientific_data")
        with pytest.raises(ValueError, match="symlink"):
            DataObjects(broken).put(payload, digest, ".bin")


def test_publication_does_not_resolve_an_unpublished_object(tmp_path, monkeypatch):
    store = DataObjects(tmp_path / "workspace")
    payload = b"original"
    digest = hashlib.sha256(payload).hexdigest()
    target = store.root / digest[:2] / digest
    resolve = Path.resolve

    def resolve_while_creating(path, *args, **kwargs):
        # Model a non-strict Windows lookup racing creation of the shard.
        if path == target and not path.exists() and not kwargs.get("strict"):
            path.parent.mkdir(parents=True, exist_ok=True)
            return path.parent / path.parent.name / path.name
        return resolve(path, *args, **kwargs)

    monkeypatch.setattr(Path, "resolve", resolve_while_creating)
    assert store.put(payload, digest) == (target, False)
    assert store.verify(digest) == target


@pytest.mark.parametrize("link_at", ["ancestor", "shard", "object", "lock"])
def test_publication_rejects_links_in_object_path(tmp_path, link_at):
    store = DataObjects(tmp_path / "parent" / "workspace")
    payload = b"original"
    digest = hashlib.sha256(payload).hexdigest()
    target = store.root / digest[:2] / digest
    link = {
        "ancestor": store.workspace.parent,
        "lock": target.parent / ".publish.lock",
        "shard": target.parent,
        "object": target,
    }[link_at]
    link.parent.mkdir(parents=True, exist_ok=True)
    outside = tmp_path / "outside"
    directory = link_at in {"ancestor", "shard"}
    if directory:
        outside.mkdir()
    link.symlink_to(outside, target_is_directory=directory)
    with pytest.raises(ValueError, match="symlink"):
        store.put(payload, digest)
    if link_at != "lock":
        with pytest.raises(ValueError, match="symlink"):
            store.resolve_ref(
                target.relative_to(store.workspace).as_posix(), f"sha256:{digest}"
            )
    assert not outside.exists() or not list(outside.iterdir())


def test_changed_input_is_not_published(tmp_path):
    store = DataObjects(tmp_path)
    source = tmp_path / "input"
    source.write_bytes(b"changed")
    digest = hashlib.sha256(b"before").hexdigest()
    with pytest.raises(ValueError, match="changed"):
        store.put(source, digest)
    assert not list(store.root.rglob(digest))


@pytest.mark.parametrize("finish", ["promote", "destroy"])
def test_branch_receipts_still_resolve_after_removal(tmp_path, finish):
    from jw.scientific_data.discovery_support import inspect_original, write_receipt
    from jw.workspace_git import GitExperimentWorkspace

    root = tmp_path / "run"
    root.mkdir()
    (root / "task.json").write_text("{}")
    repo = GitExperimentWorkspace(root)
    trial = Path(repo.fork("study")["worktree"])
    source = trial / "example.csv"
    source.write_bytes(b"time,value\n1,123\n")
    catalog = SourceCatalog()
    catalog.add(url=source.as_uri(), title="example", role="unknown")
    report = acquire(
        catalog,
        policy=AcquisitionPolicy(),
        workspace=trial,
        workdir=trial / "scientific_data/runs/study/sources",
    )
    write_receipt(trial / "receipt.json", report.to_dict())
    source.unlink()
    snapshot = repo.snapshot(branch="study")
    assert snapshot["status"] == "committed"
    if finish == "promote":
        repo.promote("study")
    else:
        import subprocess

        tag = repo.destroy("study")["tag"]
        (root / "receipt.json").write_bytes(
            subprocess.check_output(
                ["git", "-C", str(root), "show", tag + ":receipt.json"]
            )
        )
    assert not trial.exists()
    item = inspect_original(root, root / "receipt.json", report.fetched[0].source_id)
    assert "1,123" in item["preview"]
    assert Path(item["path"]).is_relative_to(DataObjects(root).root)
