"""Tests for JW.paths — set_workspace_root and ensure_dirs."""

import os
import subprocess
import sys
from unittest import mock

import pytest

from jw import paths


@pytest.fixture(autouse=True)
def _restore_paths():
    """Snapshot module-level path globals and restore after each test."""
    orig = {
        "WORKSPACE_ROOT": paths.WORKSPACE_ROOT,
        "RUNS_DIR": paths.RUNS_DIR,
        "DATA_DIR": paths.DATA_DIR,
        "MEMORIES_DIR": paths.MEMORIES_DIR,
        "MEMORY_DIR": paths.MEMORY_DIR,
        "GLOBAL_SKILLS_DIR": paths.GLOBAL_SKILLS_DIR,
        "GLOBAL_MEMORIES_DIR": paths.GLOBAL_MEMORIES_DIR,
        "USER_SKILLS_DIR": paths.USER_SKILLS_DIR,
        "_active_workspace": paths._active_workspace,
    }
    yield
    paths.WORKSPACE_ROOT = orig["WORKSPACE_ROOT"]
    paths.RUNS_DIR = orig["RUNS_DIR"]
    paths.DATA_DIR = orig["DATA_DIR"]
    paths.MEMORIES_DIR = orig["MEMORIES_DIR"]
    paths.MEMORY_DIR = orig["MEMORY_DIR"]
    paths.GLOBAL_SKILLS_DIR = orig["GLOBAL_SKILLS_DIR"]
    paths.GLOBAL_MEMORIES_DIR = orig["GLOBAL_MEMORIES_DIR"]
    paths.USER_SKILLS_DIR = orig["USER_SKILLS_DIR"]
    paths._active_workspace = orig["_active_workspace"]


def test_source_checkout_default_is_contained_by_workspace(
    tmp_path, monkeypatch
) -> None:
    (tmp_path / "pyproject.toml").write_text(
        "[project]\nname='jw-agent'\n",
        encoding="utf-8",
    )
    (tmp_path / "jw").mkdir()
    monkeypatch.chdir(tmp_path)

    assert paths._default_workspace_root() == tmp_path / "workspace"


class TestSetWorkspaceRoot:
    """Tests for set_workspace_root()."""

    def test_updates_derived_dirs(self, tmp_path, monkeypatch):
        """set_workspace_root should update WORKSPACE_ROOT and all derived dirs."""
        monkeypatch.delenv("JW_MEMORIES_DIR", raising=False)
        monkeypatch.delenv("JW_MEMORY_DIR", raising=False)
        monkeypatch.delenv("JW_RUNS_DIR", raising=False)
        monkeypatch.delenv("JW_SKILLS_DIR", raising=False)

        new_root = tmp_path / "my_workspace"
        new_root.mkdir()

        paths.set_workspace_root(new_root)

        assert paths.WORKSPACE_ROOT == new_root.resolve()
        assert paths.RUNS_DIR == new_root.resolve() / "runs"
        # MEMORIES_DIR is global — not derived from workspace root
        assert paths.MEMORIES_DIR == paths.GLOBAL_MEMORIES_DIR
        assert paths.USER_SKILLS_DIR == new_root.resolve() / "skills"

    def test_resets_active_workspace(self, tmp_path):
        """set_workspace_root should reset _active_workspace to new root."""
        new_root = tmp_path / "ws"
        new_root.mkdir()

        # Set active workspace to something different first
        paths._active_workspace = tmp_path / "other"

        paths.set_workspace_root(new_root)

        assert paths._active_workspace == new_root.resolve()

    def test_preserves_env_overrides(self, tmp_path):
        """Dirs set via env vars should NOT be overwritten by set_workspace_root."""
        custom_mem = tmp_path / "custom_memory"
        custom_skills = tmp_path / "custom_skills"
        custom_runs = tmp_path / "custom_runs"

        env = {
            "JW_MEMORIES_DIR": str(custom_mem),
            "JW_SKILLS_DIR": str(custom_skills),
            "JW_RUNS_DIR": str(custom_runs),
        }

        new_root = tmp_path / "ws"
        new_root.mkdir()

        with mock.patch.dict(os.environ, env):
            paths.set_workspace_root(new_root)

            # WORKSPACE_ROOT and _active_workspace should still update
            assert paths.WORKSPACE_ROOT == new_root.resolve()
            assert paths._active_workspace == new_root.resolve()

            # MEMORIES_DIR respects env override
            assert paths.MEMORIES_DIR == custom_mem.expanduser()
            assert paths.USER_SKILLS_DIR == custom_skills.expanduser()
            assert paths.RUNS_DIR == custom_runs.expanduser()

    def test_accepts_string_path(self, tmp_path):
        """set_workspace_root should accept str as well as Path."""
        new_root = tmp_path / "str_ws"
        new_root.mkdir()

        paths.set_workspace_root(str(new_root))

        assert paths.WORKSPACE_ROOT == new_root.resolve()


class TestEnsureDirsUsesUpdatedPaths:
    """ensure_dirs should create dirs at the currently set paths."""

    def test_ensure_dirs_uses_updated_paths(self, tmp_path):
        """ensure_dirs creates the global memories dir (not workspace-local)."""
        new_root = tmp_path / "workspace"
        new_root.mkdir()

        custom_mem = tmp_path / "memories"

        with mock.patch.dict(os.environ, {"JW_MEMORIES_DIR": str(custom_mem)}):
            paths.set_workspace_root(new_root)
            paths.ensure_dirs()

            assert custom_mem.is_dir()
            assert not (new_root / "memory").exists()  # no longer workspace-local
            assert not (new_root / "memories").exists()
            assert not (
                new_root / "skills"
            ).exists()  # skills created on demand by install_skill()


class TestDataDir:
    """Tests for DATA_DIR and global data-dir helpers."""

    def test_global_skills_dir_under_data_dir(self):
        """GLOBAL_SKILLS_DIR must live under DATA_DIR."""
        assert paths.GLOBAL_SKILLS_DIR == paths.DATA_DIR / "skills"

    def test_global_memories_dir_under_data_dir(self):
        """GLOBAL_MEMORIES_DIR must live under DATA_DIR."""
        assert paths.GLOBAL_MEMORIES_DIR == paths.DATA_DIR / "memories"


def test_workspace_context_scopes_derived_paths_and_preserves_defaults(
    tmp_path, monkeypatch
):
    monkeypatch.delenv("JW_RUNS_DIR", raising=False)
    monkeypatch.delenv("JW_SKILLS_DIR", raising=False)
    paths.set_active_workspace(tmp_path / "legacy-active")
    original_root = paths.WORKSPACE_ROOT
    with paths.workspace_context(tmp_path / "request", active=tmp_path / "task"):
        assert paths.default_workspace_dir() == tmp_path / "request"
        assert paths.resolve_virtual_path("/result.txt") == tmp_path / "task/result.txt"
        assert paths.new_run_dir("run-a") == tmp_path / "request/runs/run-a"
        assert paths.user_skills_dir() == tmp_path / "request/skills"
        assert paths.WORKSPACE_ROOT == original_root
        monkeypatch.setenv("JW_RUNS_DIR", str(tmp_path / "custom-runs"))
        monkeypatch.setenv("JW_SKILLS_DIR", str(tmp_path / "custom-skills"))
        assert paths.new_run_dir("run-a") == tmp_path / "custom-runs/run-a"
        assert paths.user_skills_dir() == tmp_path / "custom-skills"
    assert paths.workspace_root() == original_root
    assert (
        paths.resolve_virtual_path("/result.txt")
        == tmp_path / "legacy-active/result.txt"
    )


def test_import_does_not_copy_legacy_session_database(tmp_path):
    legacy_dir = tmp_path / "config" / "jw"
    legacy_dir.mkdir(parents=True)
    (legacy_dir / "sessions.db").write_bytes(b"legacy")
    data_dir = tmp_path / "data"
    env = {
        **os.environ,
        "XDG_CONFIG_HOME": str(tmp_path / "config"),
        "JW_DATA_DIR": str(data_dir),
    }

    subprocess.run([sys.executable, "-c", "import jw.paths"], env=env, check=True)

    assert not (data_dir / "sessions.db").exists()
    assert (legacy_dir / "sessions.db").read_bytes() == b"legacy"
