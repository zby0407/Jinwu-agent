import json
import os
import shlex
import sys
from pathlib import Path

import pytest

import jw.paths
from jw.tools import critic_isolated_recalculate
from jw.workspaces import ensure_thread_workspace


@pytest.mark.parametrize("threaded", [False, True])
def test_critic_recalculates_in_disposable_copy_and_preserves_inputs(
    tmp_path, monkeypatch, threaded
):
    base = tmp_path / "workspace"
    base.mkdir()
    monkeypatch.setattr(jw.paths, "WORKSPACE_ROOT", base)
    config = None
    workspace = base
    if threaded:
        binding = ensure_thread_workspace("critic-review", base_workspace=base)
        workspace = Path(binding.workspace)
        config = {"configurable": {"thread_id": "critic-review"}}
    script = workspace / "recalculate.py"
    data = workspace / "data.txt"
    script.write_text(
        "from pathlib import Path\n"
        "path = Path('data.txt')\n"
        "value = int(path.read_text())\n"
        "path.write_text(str(value + 1))\n"
        "print(value * 2)\n",
        encoding="utf-8",
    )
    data.write_text("21", encoding="utf-8")

    result = json.loads(
        critic_isolated_recalculate.invoke(
            {
                "command": f"{shlex.quote(sys.executable)} recalculate.py",
                "input_paths": ["recalculate.py", "data.txt"],
            },
            config=config,
        )
    )

    assert result["status"] == "ok"
    assert result["returncode"] == 0
    assert result["stdout"].strip() == "42"
    assert result["sandbox_discarded"] is True
    assert result["original_inputs_unchanged"] is True
    assert data.read_text(encoding="utf-8") == "21"


def test_critic_rejects_paths_outside_task_workspace(tmp_path, monkeypatch):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    monkeypatch.setattr(jw.paths, "WORKSPACE_ROOT", workspace)

    result = json.loads(
        critic_isolated_recalculate.invoke(
            {"command": "python script.py", "input_paths": ["../secret.txt"]}
        )
    )

    assert result["status"] == "error"
    assert result["error_type"] == "ValueError"


@pytest.mark.parametrize("use_os_sandbox", [False, True])
def test_critic_checks_child_writes_to_original_workspace(
    tmp_path, monkeypatch, use_os_sandbox
):
    if use_os_sandbox:
        if os.name != "posix" or not Path("/usr/bin/sandbox-exec").exists():
            pytest.skip("macOS sandbox-exec is required for OS write denial")
    else:
        monkeypatch.setattr(
            "jw.tools.critic._isolated_command",
            lambda command, sandbox, workspace: (command, "post_run_integrity_check"),
        )
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    data = workspace / "data.txt"
    data.write_text("21", encoding="utf-8")
    monkeypatch.setattr(jw.paths, "WORKSPACE_ROOT", workspace)

    script = f"from pathlib import Path; Path({str(data)!r}).write_text('changed')"
    command = f"{shlex.quote(sys.executable)} -c {shlex.quote(script)}"
    result = json.loads(
        critic_isolated_recalculate.invoke(
            {"command": command, "input_paths": ["data.txt"]}
        )
    )

    if use_os_sandbox:
        assert result["isolation_mode"] == "os_write_denial"
        assert result["status"] == "failed"
        assert result["original_inputs_unchanged"] is True
        assert data.read_text(encoding="utf-8") == "21"
    else:
        assert result["isolation_mode"] == "post_run_integrity_check"
        assert result["status"] == "ok"
        assert result["original_inputs_unchanged"] is False
        assert result["input_sha256_before"] != result["input_sha256_after"]
        assert data.read_text(encoding="utf-8") == "changed"
