"""Tests for the read-only workspace git graph and commit detail API."""

from __future__ import annotations

import subprocess
from pathlib import Path

from starlette.testclient import TestClient

from jw.langgraph_dev import workspace_git_api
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

    for invalid in ("main..HEAD", "feat@{0}", "bad branch", "foo/.hidden", "a.lock"):
        res = client.get(
            "/api/workspace/git/graph",
            params={"threadId": "non-git-thread", "branch": invalid},
        )
        assert res.status_code == 400, f"expected 400 for {invalid!r}"


def test_project_ledger_is_available_without_git_and_shared_across_project_threads(
    tmp_path, monkeypatch
):
    from jw.experiment_ledger import append_entry

    base = tmp_path / "ws_base"
    base.mkdir()
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(base))
    first = ensure_thread_workspace(
        "ledger-thread-one", base_workspace=base, project_id="shared-ledger"
    )
    second = ensure_thread_workspace(
        "ledger-thread-two", base_workspace=base, project_id="shared-ledger"
    )
    assert second.project_shared == first.project_shared
    append_entry(
        first.project_shared,
        "experiment_archived",
        name="solver-cache-v2",
        reason="did not improve residuals",
    )

    graph = client.get(
        "/api/workspace/git/graph", params={"threadId": "ledger-thread-two"}
    )
    ledger = client.get(
        "/api/workspace/ledger", params={"threadId": "ledger-thread-two"}
    )

    assert graph.status_code == 200 and graph.json()["enabled"] is False
    assert ledger.status_code == 200
    assert ledger.json()["entries"][0]["name"] == "solver-cache-v2"
    assert ledger.json()["entries"][0]["reason"] == "did not improve residuals"


def test_git_graph_accepts_underscore_and_valid_branch_names(tmp_path, monkeypatch):
    base, ws = _create_branched_workspace(tmp_path, "thread-branch-chars")
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(base))

    _git(ws, "checkout", "-b", "feature/foo_bar")
    (ws / "work" / "underscore.py").write_text("x = 1\n", encoding="utf-8")
    checkpoint_workspace_git(ws, "Commit on underscore branch")

    resp = client.get(
        "/api/workspace/git/graph",
        params={"threadId": "thread-branch-chars", "branch": "feature/foo_bar"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["enabled"] is True
    subjects = [c["subject"] for c in body["commits"]]
    assert "Commit on underscore branch" in subjects


def test_git_commit_detail_streams_and_caps_large_diff(tmp_path, monkeypatch):
    base, ws = _create_branched_workspace(tmp_path, "thread-large-diff")
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(base))
    monkeypatch.setattr(workspace_git_api, "_MAX_DIFF_BYTES", 2048)

    big_text = "\n".join(f"line-{i:05d} " + "x" * 80 for i in range(400)) + "\n"
    (ws / "work" / "huge.txt").write_text(big_text, encoding="utf-8")
    checkpoint_workspace_git(ws, "Add large text file")
    head_sha = _git(ws, "rev-parse", "HEAD")

    resp = client.get(
        f"/api/workspace/git/commits/{head_sha}",
        params={"threadId": "thread-large-diff"},
    )
    assert resp.status_code == 200
    detail = resp.json()
    assert detail["diffTruncated"] is True
    assert len(detail["diff"].encode("utf-8")) <= 2048
    assert "work/huge.txt" in detail["diff"]


def test_git_graph_and_commit_catch_subsequent_git_timeouts(tmp_path, monkeypatch):
    base, ws = _create_branched_workspace(tmp_path, "thread-timeout")
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(base))
    head_sha = _git(ws, "rev-parse", "HEAD")
    real_run_git = workspace_git_api._run_git
    real_run_git_capped = workspace_git_api._run_git_capped

    # 1. Timeout during `status` in _read_git_graph -> graceful degraded JSON
    def timeout_on_status(workspace, args, *, timeout=workspace_git_api._GIT_TIMEOUT_S):
        if args and args[0] == "status":
            raise subprocess.TimeoutExpired(["git", *args], timeout)
        return real_run_git(workspace, args, timeout=timeout)

    monkeypatch.setattr(workspace_git_api, "_run_git", timeout_on_status)
    resp_status = client.get(
        "/api/workspace/git/graph", params={"threadId": "thread-timeout"}
    )
    assert resp_status.status_code == 200
    assert resp_status.json() == {"enabled": False, "reason": "git-timeout"}

    # 2. Timeout during `log` in _read_git_graph -> graceful degraded JSON
    def timeout_on_log(workspace, args, *, timeout=workspace_git_api._GIT_TIMEOUT_S):
        if args and args[0] == "log":
            raise subprocess.TimeoutExpired(["git", *args], timeout)
        return real_run_git(workspace, args, timeout=timeout)

    monkeypatch.setattr(workspace_git_api, "_run_git", timeout_on_log)
    resp_log = client.get(
        "/api/workspace/git/graph", params={"threadId": "thread-timeout"}
    )
    assert resp_log.status_code == 200
    assert resp_log.json() == {"enabled": False, "reason": "git-timeout"}

    # 3. Timeout during `show` in _read_commit_detail -> controlled 504 JSON
    def timeout_on_show(workspace, args, *, timeout=workspace_git_api._GIT_TIMEOUT_S):
        if args and args[0] == "show":
            raise subprocess.TimeoutExpired(["git", *args], timeout)
        return real_run_git(workspace, args, timeout=timeout)

    monkeypatch.setattr(workspace_git_api, "_run_git", timeout_on_show)
    resp_show = client.get(
        f"/api/workspace/git/commits/{head_sha}",
        params={"threadId": "thread-timeout"},
    )
    assert resp_show.status_code == 504
    assert resp_show.json()["reason"] == "git-timeout"

    # 4. Timeout during streaming `diff-tree -p` in _read_commit_detail -> controlled 504 JSON
    monkeypatch.setattr(workspace_git_api, "_run_git", real_run_git)

    def timeout_on_diff_capped(
        workspace,
        args,
        *,
        max_bytes=workspace_git_api._MAX_DIFF_BYTES,
        timeout=workspace_git_api._GIT_TIMEOUT_S,
    ):
        raise subprocess.TimeoutExpired(["git", *args], timeout)

    monkeypatch.setattr(workspace_git_api, "_run_git_capped", timeout_on_diff_capped)
    resp_diff = client.get(
        f"/api/workspace/git/commits/{head_sha}",
        params={"threadId": "thread-timeout"},
    )
    assert resp_diff.status_code == 504
    assert resp_diff.json()["reason"] == "git-timeout"

    # Restore
    monkeypatch.setattr(workspace_git_api, "_run_git_capped", real_run_git_capped)


def test_experiment_snapshot_is_scoped_to_an_active_branch(tmp_path, monkeypatch):
    base = tmp_path / "api"
    base.mkdir()
    binding = ensure_thread_workspace("snapshot-api", base)
    monkeypatch.setenv("JW_WORKSPACE_DIR", str(base))
    root = Path(binding.workspace)

    def post(action, **fields):
        return client.post(
            "/api/workspace/git/experiments",
            params={"threadId": "snapshot-api"},
            json={"action": action, **fields},
        )

    created = post("start", name="baseline")
    assert created.status_code == 200, created.text
    branch = created.json()["branch"]
    trial = Path(created.json()["worktree"])
    (trial / "report.md").write_text("branch")
    (root / "separate.md").write_text("unsaved")
    assert post("snapshot").status_code == 400
    assert post("snapshot", branch="../bad").status_code == 400
    assert post("archive", branch=branch).status_code == 400
    response = post("snapshot", branch=branch, message="save report")
    assert response.status_code == 200, response.text
    revision = response.json()["revision"]
    assert _git(trial, "show", "HEAD:report.md") == "branch"
    assert post("compare").json()["experiments"][0]["commit"] == revision
    assert "separate.md" not in _git(root, "ls-files")
    assert post("archive", branch=branch).json()["status"] == "archived"
    assert post("snapshot", branch=branch).status_code == 400
