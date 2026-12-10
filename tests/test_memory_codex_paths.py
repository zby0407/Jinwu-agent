from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from jw.memory.codex_agent import _tool_arguments, build_agent
from jw.memory.observations import (
    MemoryScope,
    MemorySourceType,
    MemoryType,
    list_observation_documents,
)


def test_memory_agent_construction_works_when_langgraph_imports_are_blocked(
    tmp_path,
):
    script = """
import importlib.abc
import sys
import tempfile

class BlockLangGraph(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if any(
            fullname == name or fullname.startswith(name + ".")
            for name in ("langgraph", "langgraph_sdk", "jw.langgraph_dev")
        ):
            raise ModuleNotFoundError(f"blocked {fullname}")

sys.meta_path.insert(0, BlockLangGraph())
import os
from jw.memory.codex_agent import build_agent
from jw.config import JWConfig
from jw.memory.autoskills.schedule import reconcile_autoskill_schedule
import jw.memory.launch
from jw.message_input import messages_input

with tempfile.TemporaryDirectory() as root:
    os.environ["JW_MEMORY_QUEUE"] = root + "/queue.sqlite"
    config = JWConfig(
        memory_skill_synthesis_enabled=True,
        scheduler_default_timezone="UTC",
    )
    assert reconcile_autoskill_schedule(config, workspace_dir=root)["status"] == "created"
    assert reconcile_autoskill_schedule(config, workspace_dir=root)["status"] == "unchanged"
    assert messages_input("memory prompt") == {
        "messages": [{"role": "user", "content": "memory prompt"}],
    }
    for kind in ("worker", "linker", "autoskills"):
        prompt, tools, _schema = build_agent({
            "kind": kind,
            "memory_dir": root + "/memories",
            "workspace_dir": root,
            "source_type": "turn",
            "source_agent": "main",
        })
        assert prompt and tools
"""
    subprocess.run(
        [sys.executable, "-c", script],
        check=True,
        cwd=str(Path(__file__).resolve().parents[1]),
    )


def test_codex_record_observation_preserves_worker_provenance(tmp_path):
    memory_dir = tmp_path / "memories"
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    job = {
        "kind": "worker",
        "memory_dir": str(memory_dir),
        "workspace_dir": str(workspace),
        "project_id": "P-codex-memory",
        "source_type": MemorySourceType.TURN.value,
        "source_agent": "main-agent",
        "session_id": "codex-session-42",
    }
    _prompt, tools, _schema = build_agent(job)
    tool = tools["record_observation"]
    arguments = _tool_arguments(
        tool,
        {
            "memory_type": MemoryType.PROCEDURAL,
            "summary": "Codex memory workers retain source provenance.",
            "observation": "The source session and agent accompany each write.",
            "why_it_matters": "Workers can write durable observations.",
            "scope": MemoryScope.PROJECT,
        },
        job,
    )

    result = tool.invoke(arguments)

    assert '"created": true' in result
    document = list_observation_documents(
        memory_dir=memory_dir,
        project_id=job["project_id"],
    )[0]
    import yaml

    frontmatter = yaml.safe_load(
        (memory_dir / document.path.removeprefix("/memories/"))
        .read_text()
        .split("---", 2)[1]
    )
    assert frontmatter["source"]["type"] == "turn"
    assert frontmatter["source"]["session_id"] == "codex-session-42"
    assert frontmatter["source"]["agent"] == "main-agent"


def test_memory_backend_enforces_virtual_mounts_and_proposal_writes(tmp_path):
    from jw.memory.backend import MemoryBackend

    memory = MemoryBackend(
        memory_dir=tmp_path / "memories",
        workspace_dir=tmp_path / "workspace",
        proposals=True,
    )
    assert memory.write("/autoskill-proposals/demo/SKILL.md", "content").startswith(
        "Created"
    )
    assert memory.read("/autoskill-proposals/demo/SKILL.md").endswith("content")
    assert memory.write("/memories/observations/new.md", "content").startswith("Error:")
    assert memory.read("/../../etc/passwd").startswith("Error:")
    assert memory.execute("cat /etc/passwd").startswith("Command blocked")
    assert memory.execute("rm -rf /").startswith("Command blocked")


def test_memory_profile_edits_cannot_follow_symlinks_into_observations(tmp_path):
    from jw.memory.backend import MemoryBackend

    memory_dir = tmp_path / "memories"
    profile = memory_dir / "profile"
    observations = memory_dir / "observations"
    profile.mkdir(parents=True)
    observations.mkdir()
    target = observations / "record.md"
    target.write_text("original")
    (profile / "link.md").symlink_to(target)
    backend = MemoryBackend(memory_dir=memory_dir, workspace_dir=tmp_path)

    assert backend.edit("/memories/profile/link.md", "original", "changed").startswith(
        "Error:"
    )
    assert target.read_text() == "original"


def test_memory_shell_compatibility_is_context_local(monkeypatch, tmp_path):
    from concurrent.futures import ThreadPoolExecutor

    from jw import backends
    from jw.memory.shell import _is_windows, shell_settings

    monkeypatch.setattr(backends, "_is_windows", lambda: True)

    def inspect_setting(windows):
        with shell_settings(windows=windows, builtin_root=tmp_path):
            return _is_windows()

    with ThreadPoolExecutor(max_workers=2) as pool:
        assert list(pool.map(inspect_setting, [True, False])) == [True, False]
    assert _is_windows() == (sys.platform == "win32")
