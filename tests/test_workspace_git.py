"""Native git checkpoints for governed task workspaces."""

from __future__ import annotations

import asyncio
import json
import subprocess
from pathlib import Path

import pytest

import jw.workspace_git as workspace_git
from jw.codex_runtime.service import CodexRuntimeService
from jw.workspace_git import checkpoint_workspace_git, ensure_workspace_git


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
