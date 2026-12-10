"""Tests for source-checkout and desktop-bundle resource resolution."""

from __future__ import annotations

import sys
from pathlib import Path

from jw import runtime_layout

ROOT = Path(__file__).resolve().parents[1]


def test_source_checkout_defaults_to_repository_root(monkeypatch) -> None:
    monkeypatch.delenv("JW_PROJECT_ROOT", raising=False)
    monkeypatch.delenv("JW_WEBUI_DIST", raising=False)

    assert runtime_layout.project_root() == ROOT
    assert runtime_layout.src_root() == ROOT / "src"
    assert runtime_layout.webui_dist_file() == ROOT / "webui" / "dist" / "server.js"


def test_project_root_override_controls_src_and_default_webui(
    tmp_path, monkeypatch
) -> None:
    project = tmp_path / "project"
    project.mkdir()
    monkeypatch.setenv("JW_PROJECT_ROOT", str(project))
    monkeypatch.delenv("JW_WEBUI_DIST", raising=False)

    assert runtime_layout.project_root() == project
    assert runtime_layout.src_root() == project / "src"
    assert runtime_layout.webui_dist_file() == project / "webui" / "dist" / "server.js"


def test_webui_override_accepts_a_directory(tmp_path, monkeypatch) -> None:
    dist = tmp_path / "dist"
    dist.mkdir()
    monkeypatch.setenv("JW_WEBUI_DIST", str(dist))

    assert runtime_layout.webui_dist_file() == dist / "server.js"


def test_webui_override_accepts_the_server_file(tmp_path, monkeypatch) -> None:
    server = tmp_path / "bundle" / "server.js"
    server.parent.mkdir()
    server.write_text("// standalone entrypoint\n", encoding="utf-8")
    monkeypatch.setenv("JW_WEBUI_DIST", str(server))

    assert runtime_layout.webui_dist_file() == server


def test_node_binary_prefers_bundled_runtime(tmp_path, monkeypatch) -> None:
    node = tmp_path / "node"
    node.write_text("#!/bin/sh\n", encoding="utf-8")
    node.chmod(0o755)
    monkeypatch.setenv("JW_NODE_BIN", str(node))

    assert runtime_layout.node_binary() == str(node)


def test_node_binary_rejects_missing_bundled_path(tmp_path, monkeypatch) -> None:
    monkeypatch.setenv("JW_NODE_BIN", str(tmp_path / "missing-node"))

    assert runtime_layout.node_binary() is None


def test_node_binary_falls_back_to_path(monkeypatch) -> None:
    monkeypatch.delenv("JW_NODE_BIN", raising=False)
    monkeypatch.setattr(
        runtime_layout.shutil, "which", lambda command: f"/fake/{command}"
    )

    assert runtime_layout.node_binary() == "/fake/node"


def test_wheel_skill_registry_accepts_posix_and_windows_layouts(tmp_path) -> None:
    """The wheel copy of the registry lives under ``site-packages``.

    POSIX runtimes install into ``python/lib/python3.12/site-packages`` while
    the Windows embeddable build uses ``python/Lib/site-packages``; the runtime
    contract has to find the registry in both layouts.  Missing it on Windows
    is what failed the desktop-release CI job that only ran on macOS before.
    """

    sys.path.insert(0, str(ROOT / "packaging"))
    try:
        import runtime_contract
    finally:
        sys.path.pop(0)

    registry_rel = Path("jw") / "subagents" / "skill_registry.json"
    layouts = {
        "posix": Path("lib") / "python3.12" / "site-packages",
        "windows": Path("Lib") / "site-packages",
    }

    for label, layout in layouts.items():
        python_dir = tmp_path / label / "python"
        registry = python_dir / layout / registry_rel
        registry.parent.mkdir(parents=True)
        registry.write_text("{}", encoding="utf-8")

        found = runtime_contract.wheel_skill_registry(python_dir)
        assert found == registry, label

        registry.unlink()
        assert runtime_contract.wheel_skill_registry(python_dir) is None, label
