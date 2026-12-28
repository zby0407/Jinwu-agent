import json
import subprocess
import sys

import pytest

from jw.codex_runtime.hook import _research_mode_hook
from jw.codex_runtime.raw_input_guard import bash_guard_reason
from jw.codex_runtime.service import _workspace_permissions
from jw.experiment_ledger import read_entries
from jw.recompute_sandbox import isolated_command, wsl_path
from jw.research_mode import read_review, write_review
from jw.workspace_git import ensure_workspace_git, exp_branch_archive, exp_branch_start
from src.knowledge_base.contracts import ContractError
from src.knowledge_base.probes import _execute_script


def test_project_experiment_uses_api_ledger_without_explicit_shared(tmp_path):
    run = tmp_path / "runs/run_demo"
    run.mkdir(parents=True)
    (run / "task.json").write_text(json.dumps({"thread_id": "t", "run_id": "run_demo"}))
    ensure_workspace_git(run)
    experiment = exp_branch_start(run, "trial")
    exp_branch_archive(run, experiment["branch"])
    assert [entry["event"] for entry in read_entries(tmp_path / "shared")] == [
        "experiment_archived",
        "experiment_started",
    ]
    assert not (run.parent / "shared").exists()


def test_review_accepts_only_the_assigned_critic_across_turns(tmp_path):
    write_review(
        tmp_path,
        {
            "session_id": "parent",
            "turn_id": "turn",
            "status": "reviewing",
            "mode": "rigorous",
            "heterogeneous": True,
        },
    )
    payload = {
        "session_id": "parent",
        "turn_id": "child-turn",
        "agent_type": "critic-agent",
        "agent_id": "critic",
        "cwd": str(tmp_path),
    }
    _research_mode_hook(dict(payload, hook_event_name="SubagentStart"))
    receipt = {
        "return_code": 0,
        "input_unchanged": True,
        "sandbox_discarded": True,
        "input_sha256_before": {"data": "same"},
        "input_sha256_after": {"data": "same"},
    }
    tool = dict(
        payload,
        hook_event_name="PostToolUse",
        tool_input={"tool_name": "critic_isolated_recalculate"},
        tool_response=receipt,
    )
    _research_mode_hook(dict(tool, agent_id="other"))
    _research_mode_hook(tool)
    assert read_review(tmp_path, "parent")["recalculations"] == [receipt]


def test_input_permission_profiles_and_guard_scope(tmp_path):
    run = tmp_path / "runs/run_demo"
    shared = tmp_path / "shared"
    profiles = _workspace_permissions(str(run))["config"]["permissions"]
    for name, online in (("jw-online", True), ("jw-local", False)):
        assert profiles[name]["network"]["enabled"] is online
        roots = profiles[name]["filesystem"][":workspace_roots"]
        assert roots["inputs"] == "read"
        assert roots["scientific_data/objects"] == "read"
    for command in (
        "cp --target-directory=inputs work/a",
        "cp -tinputs work/a",
        "mv -t work inputs/raw",
        "rm -rf ../../shared",
    ):
        assert bash_guard_reason(command, run, shared)
    assert not bash_guard_reason("echo note > ../../shared/notes.md", run, shared)


@pytest.mark.parametrize("platform", ["linux", "win32"])
def test_bubblewrap_mounts_only_scratch_writable(tmp_path, monkeypatch, platform):
    monkeypatch.setattr(sys, "platform", platform)
    monkeypatch.setattr(
        "jw.recompute_sandbox.shutil.which", lambda name: "/usr/bin/" + name
    )
    scratch = str(tmp_path.resolve())
    if platform == "win32":
        scratch = "/mnt/c/tmp/" + tmp_path.name
        monkeypatch.setattr(
            "jw.recompute_sandbox.subprocess.check_output",
            lambda *args, **kwargs: scratch,
        )
    args = isolated_command(["python", "recalculate.py"], tmp_path)
    assert "--unshare-all" in args
    assert args[args.index("--ro-bind") + 1 : args.index("--ro-bind") + 3] == ["/", "/"]
    assert args.count("--bind") == 1
    assert args[args.index("--bind") + 1 : args.index("--bind") + 3] == [
        scratch,
        scratch,
    ]
    assert args[-1] == "recalculate.py"


@pytest.mark.parametrize("startup_seconds, times_out", [(11, False), (30, True)])
def test_wsl_path_allows_slow_start_but_fails_closed_on_timeout(
    tmp_path, monkeypatch, startup_seconds, times_out
):
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr("jw.recompute_sandbox.shutil.which", lambda name: name)
    scratch = "/mnt/c/tmp/" + tmp_path.name

    def wslpath(command, *, text, timeout):
        assert command[:4] == ["wsl.exe", "--exec", "wslpath", "-a"]
        assert command[4] == str(tmp_path.resolve())
        if startup_seconds > timeout:
            raise subprocess.TimeoutExpired(command, timeout)
        return scratch + "\n"

    monkeypatch.setattr(subprocess, "check_output", wslpath)
    if times_out:
        with pytest.raises(subprocess.TimeoutExpired):
            isolated_command(["python", "recalculate.py"], tmp_path)
    else:
        args = isolated_command(["python", "recalculate.py"], tmp_path)
        assert args[args.index("--chdir") + 1] == scratch


def test_recompute_retries_transient_windows_directory_lock(monkeypatch):
    from jw import recompute_sandbox

    remove = recompute_sandbox.shutil.rmtree
    attempts = []

    def locked_once(path):
        attempts.append(path)
        if len(attempts) == 1:
            error = PermissionError("directory in use")
            error.winerror = 32
            raise error
        remove(path)

    monkeypatch.setattr(recompute_sandbox.shutil, "rmtree", locked_once)
    with recompute_sandbox.calculation_directory("jw-test-") as directory:
        (directory / "output").write_text("result")
    assert attempts == [directory, directory]
    assert not directory.exists()


def test_no_unconfined_fallback(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "platform", "unsupported")
    with pytest.raises(RuntimeError, match="refusing"):
        isolated_command(["python"], tmp_path)


@pytest.mark.parametrize("name", ["probe.py", "repro.py"])
def test_runner_rejects_script_collision(name):
    with pytest.raises(ContractError, match="duplicate"):
        _execute_script(
            "print(1)",
            name,
            argv=[],
            stdin="",
            extra_files={name: "print(2)"},
            input_sources=[],
            timeout_seconds=5,
            workspace_root=None,
        )


def test_wiki_self_test_cannot_write_outside_temporary_directory(tmp_path):
    target = tmp_path / "original"
    target.write_text("unchanged")
    child_target = str(target)
    if sys.platform == "win32":
        child_target = wsl_path(child_target)
        assert child_target.startswith("/mnt/")
    result = _execute_script(
        f"from pathlib import Path; Path({child_target!r}).write_text('changed')",
        "probe.py",
        argv=[],
        stdin="",
        extra_files={},
        input_sources=[],
        timeout_seconds=5,
        workspace_root=None,
    )
    assert result["status"] == "failed"
    assert target.read_text() == "unchanged"
