"""Shared fixtures for JW tests."""

import os
import sys

import pytest


@pytest.fixture(autouse=True)
def _isolate_memory_storage(tmp_path):
    """Isolate default memory directory and maintenance queue away from live ~/.jw.

    Prevents any test that calls memory tools or MCP bridge defaults from
    polluting the developer's real ``~/.jw/memories`` or
    ``~/.config/jw/memory-maintenance.sqlite3`` while still allowing individual
    tests to monkeypatch ``jw.paths.MEMORIES_DIR`` or ``JW_MEMORIES_DIR``.
    """
    from jw import paths as jw_paths

    isolated_memories = tmp_path / "_isolated_jw_memories"
    isolated_queue = tmp_path / "_isolated_jw_memory_queue.sqlite3"
    orig_memories = jw_paths.MEMORIES_DIR
    orig_memory_alias = jw_paths.MEMORY_DIR
    orig_env_mem = os.environ.get("JW_MEMORIES_DIR")
    orig_env_queue = os.environ.get("JW_MEMORY_QUEUE")

    os.environ["JW_MEMORIES_DIR"] = str(isolated_memories)
    os.environ["JW_MEMORY_QUEUE"] = str(isolated_queue)
    jw_paths.MEMORIES_DIR = isolated_memories
    jw_paths.MEMORY_DIR = isolated_memories

    patched_modules: list[tuple[object, object]] = []
    for mod_name in ("jw.codex_runtime.mcp_bridge", "jw.codex_runtime.hook"):
        mod = sys.modules.get(mod_name)
        if mod is not None and hasattr(mod, "MEMORIES_DIR"):
            patched_modules.append((mod, getattr(mod, "MEMORIES_DIR")))
            setattr(mod, "MEMORIES_DIR", isolated_memories)

    try:
        yield
    finally:
        jw_paths.MEMORIES_DIR = orig_memories
        jw_paths.MEMORY_DIR = orig_memory_alias
        for mod, orig_val in patched_modules:
            setattr(mod, "MEMORIES_DIR", orig_val)
        if orig_env_mem is None:
            os.environ.pop("JW_MEMORIES_DIR", None)
        else:
            os.environ["JW_MEMORIES_DIR"] = orig_env_mem
        if orig_env_queue is None:
            os.environ.pop("JW_MEMORY_QUEUE", None)
        else:
            os.environ["JW_MEMORY_QUEUE"] = orig_env_queue


@pytest.fixture(autouse=True)
def _restore_environ():
    """Restore ``os.environ`` exactly around every test.

    Several code paths under test apply the user's real ``config.yaml`` into
    the process environment (``apply_config_to_env``), and some tests call
    env-mutating helpers (``setup_ccproxy_env``/``setup_codex_env``) directly.
    Without a hard restore, leaked keys such as
    ``JW_USE_RESPONSES_API=false`` silently flip the behavior of
    unrelated tests later in the same process (e.g. ``tests/test_llm.py``
    losing its ``reasoning`` kwarg).
    """
    snapshot = dict(os.environ)
    yield
    os.environ.clear()
    os.environ.update(snapshot)


@pytest.fixture(autouse=True)
def _reset_tool_selection_state():
    """Isolate the process-global tool-selection state around every test.

    ``middleware.tool_selector`` records the last selected tools and the
    selector-active flag in module globals that ``stream/tool_selection.py``
    reads to decide whether to suppress selector output. A test that drives the
    selector or tracker would otherwise leave those globals set and silently
    flip unrelated streaming tests later in the same process. Reset on both ends
    so order and worker sharding can't reintroduce the leak.
    """
    from jw.middleware.tool_selector import (
        reset_tool_selection_state_for_tests,
    )

    reset_tool_selection_state_for_tests()
    yield
    reset_tool_selection_state_for_tests()


@pytest.fixture
def sample_tool_call():
    """A minimal tool call dict."""
    return {"id": "tc_001", "name": "execute", "args": {"command": "ls -la"}}


@pytest.fixture
def sample_tool_result():
    """A minimal tool result dict."""
    return {
        "id": "tc_001",
        "name": "execute",
        "content": "[OK] file1.py file2.py",
        "success": True,
    }


@pytest.fixture
def sample_events():
    """A sequence of stream event dicts covering common types."""
    return [
        {"type": "thinking", "content": "Let me think..."},
        {"type": "text", "content": "Here is the answer."},
        {
            "type": "tool_call",
            "id": "tc_001",
            "name": "execute",
            "args": {"command": "ls"},
        },
        {
            "type": "tool_result",
            "id": "tc_001",
            "name": "execute",
            "content": "[OK] done",
            "success": True,
        },
        {
            "type": "subagent_start",
            "name": "research-agent",
            "description": "Find papers",
            "instance_id": "task:research",
            "tool_call_id": "tc_task_001",
        },
        {
            "type": "subagent_tool_call",
            "subagent": "research-agent",
            "instance_id": "task:research",
            "name": "tavily_search",
            "args": {"query": "test"},
            "id": "tc_sa_001",
        },
        {
            "type": "subagent_tool_result",
            "subagent": "research-agent",
            "instance_id": "task:research",
            "name": "tavily_search",
            "content": "Results...",
            "success": True,
            "id": "tc_sa_001",
        },
        {
            "type": "subagent_end",
            "name": "research-agent",
            "instance_id": "task:research",
        },
        {"type": "done", "response": "Here is the answer."},
    ]


@pytest.fixture(autouse=True)
def _reset_knowledge_growth_state():
    """Keep the Wiki's background growth sweep out of unrelated tests.

    The main agent triggers one throttled maintenance sweep at turn end. A test
    that merely builds or drives the main agent must never spawn that thread —
    it would open the developer's real knowledge store. Disable it by default
    and always clear the process-wide throttle so a test that enables it cannot
    leak into the next one.
    """
    from jw.middleware.knowledge_context import _reset_growth_state

    previous = os.environ.get("JW_KB_AUTO_GROWTH")
    os.environ["JW_KB_AUTO_GROWTH"] = "0"
    _reset_growth_state()
    try:
        yield
    finally:
        _reset_growth_state()
        if previous is None:
            os.environ.pop("JW_KB_AUTO_GROWTH", None)
        else:
            os.environ["JW_KB_AUTO_GROWTH"] = previous


@pytest.fixture
def tmp_workspace(tmp_path):
    """Provide a temporary workspace directory path."""
    ws = tmp_path / "workspace"
    ws.mkdir()
    return str(ws)


# Capture deepagents tool factories at conftest load time — BEFORE any test
# imports JW, which can trigger ``_patch_deepagents_model_passthrough``
# during agent construction. Once captured here, the ``restore_model_passthrough_patch``
# fixture has a stable "truly unpatched" baseline to reset to between tests, even
# if upstream code paths apply the patch as a side effect.
try:
    from deepagents.middleware import async_subagents as _ds_async_subagents

    _DEEPAGENTS_ORIGINAL_BUILD_START = _ds_async_subagents._build_start_tool
    _DEEPAGENTS_ORIGINAL_BUILD_UPDATE = _ds_async_subagents._build_update_tool
except Exception:
    _ds_async_subagents = None
    _DEEPAGENTS_ORIGINAL_BUILD_START = None
    _DEEPAGENTS_ORIGINAL_BUILD_UPDATE = None


@pytest.fixture
def restore_model_passthrough_patch():
    """Reset deepagents internals + ``_model_passthrough_patched`` to unpatched.

    The model-passthrough patch wraps ``deepagents.middleware.async_subagents``
    module-level functions in place. The originals are captured at conftest
    load time (above) so this fixture can always start each test from a
    known-unpatched state regardless of what other tests / agent fixtures
    did to the module before.
    """
    from jw.llm import patches as patches_mod

    if _ds_async_subagents is None:
        # deepagents not importable — fixture is a no-op (the patch fn itself
        # returns early in that case).
        yield
        return

    def _reset() -> None:
        _ds_async_subagents._build_start_tool = _DEEPAGENTS_ORIGINAL_BUILD_START
        _ds_async_subagents._build_update_tool = _DEEPAGENTS_ORIGINAL_BUILD_UPDATE
        patches_mod._model_passthrough_patched = False

    _reset()
    try:
        yield
    finally:
        _reset()
