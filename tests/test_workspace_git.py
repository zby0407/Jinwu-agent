"""Native git checkpoints for governed task workspaces."""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
from pathlib import Path

import pytest

import jw.workspace_git as workspace_git
from jw.codex_runtime.service import CodexRuntimeService
from jw.workspace_git import (
    checkpoint_workspace_git,
    ensure_workspace_git,
    exp_branch_archive,
    exp_branch_compare,
    exp_branch_promote,
    exp_branch_start,
)
from jw.experiment_ledger import read_entries
from jw.codex_runtime import hook


def _git(workspace: Path, *args: str) -> str:
    result = subprocess.run(
        ["git", "-C", str(workspace), *args],
        check=True,
        capture_output=True,
        text=True,
    )
    return result.stdout.strip()


def _task_workspace(tmp_path: Path) -> Path:
    workspace = tmp_path / "run"
    workspace.mkdir()
    (workspace / "task.json").write_text(
        json.dumps({"thread_id": "thread-git", "run_id": "run-git"}),
        encoding="utf-8",
    )
    return workspace


def test_task_workspace_initializes_native_git_and_tracks_inputs(tmp_path):
    workspace = _task_workspace(tmp_path)

    first = ensure_workspace_git(workspace)

    assert first["enabled"] is True
    assert first["status"] == "committed"
    assert (workspace / ".git").is_dir()
    assert (workspace / ".gitignore").is_file()
    assert _git(workspace, "branch", "--show-current") == "main"
    assert "Initialize task workspace" in _git(workspace, "log", "-1", "--pretty=%s")

    (workspace / "inputs").mkdir()
    (workspace / "inputs" / "large-source.csv").write_text("source\n", encoding="utf-8")
    (workspace / "deliverables").mkdir()
    (workspace / "deliverables" / "report.md").write_text(
        "# report\n", encoding="utf-8"
    )
    checkpoint = checkpoint_workspace_git(workspace, "deliver report")

    assert checkpoint["status"] == "committed"
    tracked = _git(workspace, "ls-files")
    assert "deliverables/report.md" in tracked
    assert "inputs/large-source.csv" in tracked
    assert _git(workspace, "log", "-1", "--pretty=%s") == "deliver report"


def test_nested_task_workspace_does_not_checkpoint_parent_repository(tmp_path):
    parent = tmp_path / "parent"
    parent.mkdir()
    subprocess.run(["git", "-C", str(parent), "init"], check=True, capture_output=True)
    workspace = parent / "workspace" / "run"
    workspace.mkdir(parents=True)
    (workspace / "task.json").write_text(
        json.dumps({"thread_id": "nested", "run_id": "run"}), encoding="utf-8"
    )

    result = ensure_workspace_git(workspace)

    assert result["enabled"] is True
    assert (workspace / ".git").is_dir()
    # git prints forward-slash paths even on Windows; compare as resolved
    # paths rather than raw strings.
    assert (
        Path(_git(workspace, "rev-parse", "--show-toplevel")).resolve()
        == workspace.resolve()
    )


def test_checkpoint_skips_oversized_files_without_blocking_small_work(
    tmp_path, monkeypatch
):
    workspace = _task_workspace(tmp_path)
    ensure_workspace_git(workspace)
    monkeypatch.setattr(workspace_git, "MAX_TRACKED_FILE_BYTES", 16)
    (workspace / "deliverables").mkdir()
    (workspace / "deliverables" / "large.bin").write_bytes(b"x" * 32)
    (workspace / "work").mkdir()
    (workspace / "work" / "notes.md").write_text("small\n", encoding="utf-8")

    checkpoint = checkpoint_workspace_git(workspace, "small checkpoint")

    assert checkpoint["status"] == "committed"
    assert checkpoint["oversized_skipped"] == ["deliverables/large.bin"]
    tracked = _git(workspace, "ls-files")
    assert "work/notes.md" in tracked
    assert "deliverables/large.bin" not in tracked


def test_experiment_start_compare_archive_preserves_history_and_cleans_worktree(
    tmp_path,
):
    workspace = _task_workspace(tmp_path)
    (workspace / "inputs").mkdir()
    (workspace / "inputs" / "source.csv").write_text("source\n", encoding="utf-8")
    (workspace / "input_manifest.json").write_text(
        json.dumps(
            {"project_inputs": [{"path": "inputs/source.csv", "sha256": "a" * 64}]}
        ),
        encoding="utf-8",
    )
    ensure_workspace_git(workspace)

    shared = tmp_path / "project" / "shared"
    first = exp_branch_start(
        workspace, "hypothesis-a", "A improves yield", {"yield": 0.4}, shared
    )
    second = exp_branch_start(workspace, "hypothesis-b", "B reduces error")
    assert first["status"] == second["status"] == "active"
    assert first["branch"] != second["branch"]
    assert Path(first["worktree"]).is_dir() and Path(second["worktree"]).is_dir()
    assert Path(first["worktree"], "inputs/source.csv").stat().st_mode & 0o222 == 0

    (Path(first["worktree"]) / "result.txt").write_text("result\n", encoding="utf-8")
    _git(Path(first["worktree"]), "add", "result.txt")
    _git(
        Path(first["worktree"]),
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "-m",
        "Experiment result",
    )
    comparison = exp_branch_compare(workspace)
    experiment = next(
        item for item in comparison["experiments"] if item["name"] == "hypothesis-a"
    )
    assert experiment["hypothesis"] == "A improves yield"
    assert experiment["metrics"] == {"yield": 0.4}
    assert experiment["diff"]["files"][0]["path"] == "result.txt"

    archived = exp_branch_archive(workspace, first["branch"], "lower score", shared)
    assert archived["status"] == "archived"
    assert not Path(first["worktree"]).exists()
    assert archived["tag"] in _git(workspace, "tag", "--list")
    history = exp_branch_compare(workspace)["experiments"]
    assert (
        next(item for item in history if item["name"] == "hypothesis-a")["reason"]
        == "lower score"
    )
    ledger = read_entries(shared)
    assert [entry["event"] for entry in ledger] == [
        "experiment_archived",
        "experiment_started",
    ]
    assert ledger[0]["reason"] == "lower score"
    assert ledger[0]["commit"] == archived["commit"]
    assert archived["changed_variables"] == ["result.txt"]
    assert archived["data_fingerprint"].startswith("sha256:")


def test_experiment_start_copies_untracked_inputs(tmp_path, monkeypatch):
    workspace = _task_workspace(tmp_path)
    ensure_workspace_git(workspace)
    monkeypatch.setattr(workspace_git, "MAX_TRACKED_FILE_BYTES", 16)
    source = workspace / "inputs" / "nested" / "large.bin"
    source.parent.mkdir(parents=True)
    source.write_bytes(b"dataset" * 8)
    checkpoint_workspace_git(workspace, "Add input")
    assert "inputs/nested/large.bin" not in _git(workspace, "ls-files")

    started = exp_branch_start(workspace, "large-input")
    copied = Path(started["worktree"]) / "inputs/nested/large.bin"
    assert copied.read_bytes() == source.read_bytes()
    assert copied.stat().st_mode & 0o222 == 0
    assert source.stat().st_mode & 0o200
    exp_branch_archive(workspace, started["branch"])
    assert source.read_bytes() == b"dataset" * 8


@pytest.mark.parametrize("dirty_kind", ["tracked", "staged", "untracked"])
def test_experiment_promote_preserves_uncommitted_work(tmp_path, dirty_kind):
    workspace = _task_workspace(tmp_path)
    ensure_workspace_git(workspace)
    started = exp_branch_start(workspace, "unfinished")
    worktree = Path(started["worktree"])
    relative = "task.json" if dirty_kind == "tracked" else "result.txt"
    output = worktree / relative
    output.write_text("unfinished result\n", encoding="utf-8")
    if dirty_kind == "staged":
        _git(worktree, "add", relative)
    original_head = _git(workspace, "rev-parse", "HEAD")

    with pytest.raises(
        RuntimeError, match="experiment worktree has uncommitted changes"
    ):
        exp_branch_promote(workspace, started["branch"])

    assert output.read_text(encoding="utf-8") == "unfinished result\n"
    assert _git(workspace, "rev-parse", "HEAD") == original_head
    assert exp_branch_compare(workspace)["experiments"][0]["status"] == "active"


def test_experiment_promote_merges_commit_and_preserves_diff_metadata(tmp_path):
    workspace = _task_workspace(tmp_path)
    ensure_workspace_git(workspace)
    shared = tmp_path / "project" / "shared"
    started = exp_branch_start(
        workspace, "improve-runtime", "less overhead", project_shared=shared
    )
    experiment_dir = Path(started["worktree"])
    (experiment_dir / "runtime.txt").write_text("faster\n", encoding="utf-8")
    _git(experiment_dir, "add", "runtime.txt")
    _git(
        experiment_dir,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "commit",
        "-m",
        "Improve runtime",
    )

    promoted = exp_branch_promote(workspace, started["branch"], shared)

    assert promoted["status"] == "promoted"
    assert promoted["diff"]["files"][0]["path"] == "runtime.txt"
    assert (workspace / "runtime.txt").read_text(encoding="utf-8") == "faster\n"
    assert not experiment_dir.exists()
    assert _git(workspace, "log", "-1", "--pretty=%s") == f"Promote {started['branch']}"
    ledger = read_entries(shared)
    assert [entry["event"] for entry in ledger] == [
        "experiment_promoted",
        "experiment_started",
    ]
    assert ledger[0]["commit"] == _git(workspace, "rev-parse", "HEAD")


def test_codex_lifecycle_hook_records_and_injects_project_ledger(tmp_path, monkeypatch):
    workspace = tmp_path / "projects" / "shared-ledger" / "runs" / "run-one"
    workspace.mkdir(parents=True)
    shared = workspace.parents[1] / "shared"
    (workspace / "task.json").write_text(
        json.dumps({"thread_id": "ledger-hook-thread", "run_id": "run-one"}),
        encoding="utf-8",
    )
    monkeypatch.setattr(hook, "_workspace", lambda _payload: workspace)

    hook._record_ledger_event({}, "session_started")
    hook._record_ledger_event(
        {"reason": "subagent found no improvement"}, "subagent_completed"
    )
    context = hook._context({})

    entries = read_entries(shared)
    assert [entry["event"] for entry in entries] == [
        "subagent_completed",
        "session_started",
    ]
    assert entries[0]["thread_id"] == "ledger-hook-thread"
    assert entries[0]["reason"] == "subagent found no improvement"
    assert "<experiment_ledger_recent>" in context
    assert "subagent_completed" in context


@pytest.mark.asyncio
async def test_codex_turn_completion_schedules_workspace_checkpoint(tmp_path):
    workspace = _task_workspace(tmp_path)
    ensure_workspace_git(workspace)
    (workspace / "deliverables").mkdir()
    (workspace / "deliverables" / "figure.svg").write_text(
        "<svg xmlns='http://www.w3.org/2000/svg'/>\n", encoding="utf-8"
    )
    service = CodexRuntimeService(state_dir=tmp_path / "state")
    service._threads["thread-git"] = {
        "threadId": "thread-git",
        "codexThreadId": "codex-git",
        "cwd": str(workspace),
    }

    await service._handle_notification(
        "turn/completed",
        {
            "threadId": "codex-git",
            "turn": {"id": "turn-1234567890", "status": "completed"},
        },
    )

    tasks = list(service._workspace_git_checkpoint_tasks)
    assert tasks
    await asyncio.gather(*tasks)
    assert _git(workspace, "log", "-1", "--pretty=%s") == (
        "Checkpoint after turn turn-12345 (completed)"
    )
    assert "deliverables/figure.svg" in _git(workspace, "ls-files")


def _assert_blob_absent(workspace: Path, path: Path) -> None:
    oid = _git(workspace, "hash-object", "--no-filters", "--", str(path))
    assert (
        subprocess.run(
            ["git", "-C", str(workspace), "cat-file", "-e", oid], capture_output=True
        ).returncode
        != 0
    )


def test_initial_and_repeat_checkpoints_never_store_large_blobs(tmp_path, monkeypatch):
    workspace = _task_workspace(tmp_path)
    monkeypatch.setattr(workspace_git, "MAX_TRACKED_FILE_BYTES", 1024)
    large = workspace / "data [1].bin"
    large.write_bytes(b"oversize" * 200)
    small = workspace / "data 1.bin"
    small.write_bytes(b"x" * 1024)
    first = ensure_workspace_git(workspace)
    assert first["status"] == "committed", first
    assert first["oversized_skipped"] == [large.name]
    _assert_blob_absent(workspace, large)
    assert small.name in _git(workspace, "ls-files")
    assert checkpoint_workspace_git(workspace, "again")["status"] == "no_changes"
    _assert_blob_absent(workspace, large)
    small.unlink()
    assert checkpoint_workspace_git(workspace, "delete")["status"] == "committed"
    assert small.name not in _git(workspace, "ls-files")


def test_checkpoint_handles_grown_and_already_staged_files(tmp_path, monkeypatch):
    workspace = _task_workspace(tmp_path)
    tracked = workspace / "data.bin"
    tracked.write_bytes(b"first")
    ensure_workspace_git(workspace)
    monkeypatch.setattr(workspace_git, "MAX_TRACKED_FILE_BYTES", 1024)
    tracked.write_bytes(b"second" * 1024)
    staged = workspace / "other.bin"
    staged.write_bytes(b"staged" * 1024)
    _git(workspace, "add", staged.name)
    (workspace / "tiny.txt").write_text("keep")
    result = checkpoint_workspace_git(workspace, "update")
    assert result["status"] == "committed", result
    assert set(result["oversized_skipped"]) == {tracked.name, staged.name}
    assert _git(workspace, "show", "HEAD:data.bin") == "first"
    assert _git(workspace, "show", "HEAD:tiny.txt") == "keep"
    assert staged.name not in _git(workspace, "ls-files")
    _assert_blob_absent(workspace, tracked)
    assert tracked.read_bytes() == b"second" * 1024


def test_lifecycle_with_shared_oversized_inputs(tmp_path, monkeypatch):
    workspace = _task_workspace(tmp_path)
    repo = workspace_git.GitExperimentWorkspace(workspace)
    monkeypatch.setattr(workspace_git, "MAX_TRACKED_FILE_BYTES", 1024)
    source = workspace / "inputs" / "uploaded.csv"
    source.parent.mkdir()
    source.write_bytes(b"x,y\n" * 2048)
    assert repo.create()["status"] == "committed"
    branches = [repo.fork(name) for name in ("trial", "control")]
    first, other = branches
    assert first["input_objects"] == other["input_objects"]
    digest = first["input_objects"]["inputs/uploaded.csv"]
    original = Path(first["object_root"]) / digest[:2] / digest
    assert original.read_bytes() == source.read_bytes()
    assert original.stat().st_mode & 0o222 == 0
    assert not original.samefile(source)
    for item in branches:
        branch_input = Path(item["worktree"]) / "inputs/uploaded.csv"
        assert branch_input.stat().st_mode & 0o222 == 0
        assert not branch_input.samefile(original)
    assert repo.snapshot()["status"] == "no_changes"
    _assert_blob_absent(workspace, source)
    trial = Path(first["worktree"])
    (trial / "report.md").write_text("result")
    snap = repo.snapshot("tested", branch="trial")
    assert snap["revision"] == _git(trial, "rev-parse", "HEAD")
    assert repo.compare(["trial"])["experiments"][0]["diff"]["files_changed"] == 1
    assert repo.promote("trial")["status"] == "promoted"
    assert (workspace / "report.md").read_text() == "result"
    assert repo.destroy("control")["status"] == "archived"
    assert original.read_bytes() == source.read_bytes()
    _assert_blob_absent(workspace, source)


def test_changed_input_cannot_contaminate_sibling_or_be_promoted(tmp_path):
    workspace = _task_workspace(tmp_path)
    source = workspace / "inputs" / "uploaded.csv"
    source.parent.mkdir()
    source.write_bytes(b"original")
    repo = workspace_git.GitExperimentWorkspace(workspace)
    first = Path(repo.fork("first")["worktree"])
    second = Path(repo.fork("second")["worktree"])
    path = first / "inputs" / source.name
    path.chmod(0o644)
    path.write_bytes(b"changed")
    assert (
        (second / "inputs" / source.name).read_bytes()
        == source.read_bytes()
        == b"original"
    )
    with pytest.raises(RuntimeError, match="inputs changed"):
        repo.promote("first")
    with pytest.raises(RuntimeError, match="inputs changed"):
        repo.snapshot(branch="first")
    assert path.read_bytes() == b"changed"


def test_archive_preserves_unsaved_work_and_no_tag(tmp_path):
    repo = workspace_git.GitExperimentWorkspace(_task_workspace(tmp_path))
    trial = Path(repo.fork("unfinished")["worktree"])
    path = trial / "new.txt"
    path.write_text("keep")
    with pytest.raises(RuntimeError, match="uncommitted"):
        repo.destroy("unfinished")
    assert path.read_text() == "keep"
    assert not _git(repo.root, "tag", "--list")
    repo.snapshot("save", branch="unfinished")
    archived = repo.destroy("unfinished")
    assert _git(repo.root, "show", archived["tag"] + ":new.txt") == "keep"


@pytest.mark.skipif(os.name == "nt", reason="symlinks may require privileges")
def test_fork_refuses_linked_inputs_and_cleans_up(tmp_path):
    repo = workspace_git.GitExperimentWorkspace(_task_workspace(tmp_path))
    (repo.root / "inputs").mkdir()
    outside = tmp_path / "outside"
    outside.write_bytes(b"private")
    (repo.root / "inputs" / "link").symlink_to(outside)
    with pytest.raises(ValueError, match="regular files"):
        repo.fork("invalid")
    assert not (repo.root / ".worktrees/invalid").exists()
    assert not _git(repo.root, "branch", "--list", "experiment/invalid")
    assert outside.stat().st_mode & 0o200
