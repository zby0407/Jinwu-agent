from __future__ import annotations

import shutil
import sys

import pytest

from jw.memory.backend import MemoryBackend


def _backend(tmp_path):
    return MemoryBackend(
        memory_dir=tmp_path / "memories",
        workspace_dir=tmp_path / "workspace",
        proposals=True,
        timeout=10,
    )


def _sandbox_available() -> bool:
    if sys.platform == "darwin":
        return shutil.which("sandbox-exec") is not None
    if sys.platform.startswith("linux"):
        return shutil.which("bwrap") is not None
    return False


@pytest.mark.skipif(
    not _sandbox_available(),
    reason="proposal shell sandbox is unavailable on this platform",
)
def test_shell_child_cannot_write_through_nested_symlink(tmp_path):
    backend = _backend(tmp_path)
    outside = tmp_path / "outside"
    outside.mkdir()
    (backend.proposals_dir / "link").symlink_to(outside, target_is_directory=True)

    result = backend.execute("printf evidence > link/probe.txt")

    assert "Exit code" in result
    assert not (outside / "probe.txt").exists()


@pytest.mark.skipif(
    not _sandbox_available(),
    reason="proposal shell sandbox is unavailable on this platform",
)
def test_interpreter_write_is_confined_to_proposals(tmp_path):
    backend = _backend(tmp_path)
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "outside.txt").write_text("original", encoding="utf-8")
    (backend.proposals_dir / "link").symlink_to(outside, target_is_directory=True)

    result = backend.execute(
        "python -c "
        '\'from pathlib import Path; Path("inside.txt").write_text("ok")\' '
        "&& python -c 'from pathlib import Path; "
        'Path("link/outside.txt").write_text("changed")\''
    )

    assert "Exit code" in result
    assert (backend.proposals_dir / "inside.txt").read_text() == "ok"
    assert (outside / "outside.txt").read_text() == "original"


@pytest.mark.skipif(
    not _sandbox_available(),
    reason="proposal shell sandbox is unavailable on this platform",
)
def test_existing_hard_link_is_rejected_before_shell_execution(tmp_path):
    backend = _backend(tmp_path)
    outside = tmp_path / "outside.txt"
    outside.write_text("original", encoding="utf-8")
    (backend.proposals_dir / "hard-link.txt").hardlink_to(outside)

    result = backend.execute("printf changed > hard-link.txt")

    assert result.startswith("Error: proposal shell refuses files with hard links")
    assert outside.read_text() == "original"


@pytest.mark.skipif(
    not _sandbox_available(),
    reason="proposal shell sandbox is unavailable on this platform",
)
def test_shell_environment_does_not_inherit_process_secrets(monkeypatch, tmp_path):
    backend = _backend(tmp_path)
    monkeypatch.setenv("MEMORY_BACKEND_TEST_SECRET", "must-not-leak")

    result = backend.execute(
        'python -c \'import os; print(os.environ.get("MEMORY_BACKEND_TEST_SECRET", "missing"))\''
    )

    assert "missing" in result
    assert "must-not-leak" not in result


def test_missing_platform_sandbox_fails_closed(monkeypatch, tmp_path):
    backend = _backend(tmp_path)
    monkeypatch.setattr(sys, "platform", "freebsd")

    result = backend.execute("printf evidence > probe.txt")

    assert result.startswith(
        "Error: proposal shell requires a supported filesystem sandbox"
    )
    assert not (backend.proposals_dir / "probe.txt").exists()
