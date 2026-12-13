import json

from jw.tools import critic_isolated_recalculate
import jw.paths


def test_critic_recalculates_in_disposable_copy_and_preserves_inputs(tmp_path, monkeypatch):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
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
    monkeypatch.setattr(jw.paths, "WORKSPACE_ROOT", workspace)

    result = json.loads(
        critic_isolated_recalculate.invoke(
            {
                "command": "python recalculate.py",
                "input_paths": ["recalculate.py", "data.txt"],
            }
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


def test_critic_denies_child_writes_to_original_workspace(tmp_path, monkeypatch):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    data = workspace / "data.txt"
    data.write_text("21", encoding="utf-8")
    monkeypatch.setattr(jw.paths, "WORKSPACE_ROOT", workspace)

    command = (
        "python -c "
        f"\"from pathlib import Path; Path({str(data)!r}).write_text('changed')\""
    )
    result = json.loads(
        critic_isolated_recalculate.invoke(
            {"command": command, "input_paths": ["data.txt"]}
        )
    )

    assert result["isolation_mode"] == "os_write_denial"
    assert result["status"] == "failed"
    assert result["original_inputs_unchanged"] is True
    assert data.read_text(encoding="utf-8") == "21"
