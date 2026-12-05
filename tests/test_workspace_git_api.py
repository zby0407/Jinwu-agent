"""Tests for the read-only workspace git graph and commit detail API."""

from __future__ import annotations

import subprocess
from pathlib import Path

from starlette.testclient import TestClient

from jw.langgraph_dev.http import app
from jw.workspace_git import checkpoint_workspace_git, ensure_workspace_git
from jw.workspaces import ensure_thread_workspace

client = TestClient(app)


def _git(workspace: Path, *args: str) -> str:
    proc = subprocess.run(
        ["git", "-C", str(workspace), *args],
        check=True,
        capture_output=True,
        text=True,
    )
    return proc.stdout.strip()


def _create_branched_workspace(tmp_path: Path, thread_id: str) -> tuple[Path, Path]:
    base = tmp_path / "ws_base"
    base.mkdir()
    binding = ensure_thread_workspace(thread_id, base_workspace=base)
    ws = Path(binding.workspace)
    ensure_workspace_git(ws)

    # Commit on main
    (ws / "deliverables").mkdir(exist_ok=True)
    (ws / "deliverables" / "report.md").write_text("# v1\n", encoding="utf-8")
    checkpoint_workspace_git(ws, "Add initial report")

    # Create feature branch and commit
    _git(ws, "checkout", "-b", "exp/solar-model")
    (ws / "work").mkdir(exist_ok=True)
    (ws / "work" / "model.py").write_text("print('solar v1')\n", encoding="utf-8")
    checkpoint_workspace_git(ws, "Draft solar model script")

    # Back to main, add parallel commit, then merge with --no-ff
    _git(ws, "checkout", "main")
    (ws / "deliverables" / "report.md").write_text("# v2\nupdated\n", encoding="utf-8")
    checkpoint_workspace_git(ws, "Update report on main")

    _git(
        ws,
        "-c",
        "user.name=Test",
        "-c",
        "user.email=test@example.com",
        "merge",
        "--no-ff",
        "exp/solar-model",
        "-m",
        "Merge exp/solar-model into main",
    )
    return base, ws


def test_git_graph_returns_dag_branches_and_head(tmp_path, monkeypatch):
    base, ws = _create_branched_workspace(tmp_path, "thread-graph-1")
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(base))

    # Leave one unstaged change to verify dirty count
    (ws / "work" / "scratch.txt").write_text("dirty\n", encoding="utf-8")

    resp = client.get("/api/workspace/git/graph", params={"threadId": "thread-graph-1"})
    assert resp.status_code == 200
    body = resp.json()

    assert body["enabled"] is True
    assert body["branch"] == "main"
    assert body["clean"] is False
    assert body["changedFiles"] == 1
    assert body["truncated"] is False

    branch_names = {b["name"] for b in body["branches"]}
    assert {"main", "exp/solar-model"}.issubset(branch_names)

    commits = body["commits"]
    assert len(commits) == 5
    merge_commit = commits[0]
    assert merge_commit["subject"] == "Merge exp/solar-model into main"
    assert merge_commit["isHead"] is True
    assert len(merge_commit["parents"]) == 2
    assert any(r["name"] == "main" and r["current"] for r in merge_commit["refs"])

    # Branch filter
    resp_branch = client.get(
        "/api/workspace/git/graph",
        params={"threadId": "thread-graph-1", "branch": "exp/solar-model"},
    )
    assert resp_branch.status_code == 200
    branch_subjects = [c["subject"] for c in resp_branch.json()["commits"]]
    assert "Draft solar model script" in branch_subjects
    assert "Merge exp/solar-model into main" not in branch_subjects

    # Limit truncation
    resp_limited = client.get(
        "/api/workspace/git/graph",
        params={"threadId": "thread-graph-1", "limit": "2"},
    )
    assert resp_limited.status_code == 200
    assert len(resp_limited.json()["commits"]) == 2
    assert resp_limited.json()["truncated"] is True


def test_git_commit_detail_returns_files_and_diff(tmp_path, monkeypatch):
    base, ws = _create_branched_workspace(tmp_path, "thread-graph-2")
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(base))

    graph = client.get(
        "/api/workspace/git/graph", params={"threadId": "thread-graph-2"}
    ).json()
    report_commit = next(
        c for c in graph["commits"] if c["subject"] == "Update report on main"
    )

    resp = client.get(
        f"/api/workspace/git/commits/{report_commit['sha']}",
        params={"threadId": "thread-graph-2"},
    )
    assert resp.status_code == 200
    detail = resp.json()
    assert detail["sha"] == report_commit["sha"]
    assert detail["subject"] == "Update report on main"
    assert detail["stats"]["filesChanged"] == 1
    assert detail["stats"]["additions"] >= 1
    assert detail["files"][0]["path"] == "deliverables/report.md"
    assert detail["files"][0]["status"] == "M"
    assert "+# v2" in detail["diff"]
    assert detail["diffTruncated"] is False

    # Root commit should also return diff cleanly
    root_commit = graph["commits"][-1]
    root_resp = client.get(
        f"/api/workspace/git/commits/{root_commit['sha']}",
        params={"threadId": "thread-graph-2"},
    )
    assert root_resp.status_code == 200
    assert root_resp.json()["stats"]["filesChanged"] >= 1


def test_git_graph_validation_and_unbound_threads(tmp_path, monkeypatch):
    base = tmp_path / "ws_base"
    base.mkdir()
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(base))

    # Missing threadId -> 400
    assert client.get("/api/workspace/git/graph").status_code == 400

    # Unbound thread -> enabled: false
    unbound = client.get(
        "/api/workspace/git/graph", params={"threadId": "no-such-thread"}
    )
    assert unbound.status_code == 200
    assert unbound.json() == {"enabled": False, "reason": "unbound-thread"}

    # Non-git workspace -> enabled: false
    ensure_thread_workspace("non-git-thread", base_workspace=base)
    non_git = client.get(
        "/api/workspace/git/graph", params={"threadId": "non-git-thread"}
    )
    assert non_git.status_code == 200
    assert non_git.json() == {"enabled": False, "reason": "not-a-git-worktree"}

    # Unsafe sha or flag injection rejected with 400
    bad_sha = client.get(
        "/api/workspace/git/commits/--version",
        params={"threadId": "non-git-thread"},
    )
    assert bad_sha.status_code == 400

    bad_branch = client.get(
        "/api/workspace/git/graph",
        params={"threadId": "non-git-thread", "branch": "--exec=evil"},
    )
    assert bad_branch.status_code == 400
