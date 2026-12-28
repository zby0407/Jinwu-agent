"""Tests for persistent project/run/thread workspace isolation."""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import textwrap
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

import pytest
from langchain_core.messages import HumanMessage

from jw.middleware.task_workspace import TaskWorkspaceMiddleware
from jw.workspaces import (
    binding_path,
    ensure_thread_workspace,
    ensure_workspace_for_config,
    first_human_request,
    get_cached_binding,
    preload_bindings,
    read_binding,
    register_project_data_file,
    scope_thread_id,
)


def _is_relative_to(path: Path, root: Path) -> bool:
    try:
        path.relative_to(root)
        return True
    except ValueError:
        return False


def test_atomic_workspace_metadata_writers_do_not_share_temporary_files(tmp_path):
    from jw.workspaces import _atomic_write_json

    target = tmp_path / "context.json"
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(
            pool.map(
                lambda value: _atomic_write_json(target, {"value": value}), range(40)
            )
        )
    assert json.loads(target.read_text(encoding="utf-8"))["value"] in range(40)
    assert list(tmp_path.glob(".*.tmp")) == []


def test_atomic_workspace_metadata_retries_transient_windows_reader(
    tmp_path, monkeypatch
):
    from jw.workspaces import _atomic_write_json

    target = tmp_path / "context.json"
    replace = os.replace
    attempts = []

    def busy_once(source, destination):
        attempts.append(source)
        if len(attempts) == 1:
            raise PermissionError("destination temporarily open")
        replace(source, destination)

    monkeypatch.setattr(os, "replace", busy_once)
    _atomic_write_json(target, {"complete": True})
    assert json.loads(target.read_text(encoding="utf-8")) == {"complete": True}
    assert len(attempts) == 2
    assert list(tmp_path.glob(".*.tmp")) == []


def test_new_threads_get_stable_distinct_run_workspaces(tmp_path, monkeypatch):
    registry = tmp_path / "registry"
    base = tmp_path / "workspace"
    base.mkdir()
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(registry))

    first = ensure_thread_workspace(
        "thread-one", base, project_id="solar cycles", first_request="Question one?"
    )
    repeated = ensure_thread_workspace("thread-one", base, project_id="ignored")
    second = ensure_thread_workspace("thread-two", base, project_id="solar cycles")

    assert repeated == first
    assert first.workspace != second.workspace
    assert first.project_shared == second.project_shared
    assert _is_relative_to(Path(first.workspace), base / "projects")
    assert Path(first.workspace, "inputs").is_dir()
    assert Path(first.workspace, "work").is_dir()
    assert Path(first.workspace, "deliverables").is_dir()
    assert not Path(first.workspace, "outputs").exists()
    assert not Path(first.workspace, "receipts").exists()
    assert not Path(first.project_shared, "assets").exists()
    assert not Path(first.project_shared, "knowledge").exists()
    assert not Path(first.project_shared, "decisions").exists()
    task = json.loads(Path(first.workspace, "task.json").read_text())
    assert task["research_question"] == "Question one?"
    context = json.loads(Path(first.workspace, "context_snapshot.json").read_text())
    assert context["prior_runs_implicitly_loaded"] is False


def test_project_shared_workspace_reused_across_threads(tmp_path):
    base = tmp_path / "workspace"
    base.mkdir()

    first = ensure_thread_workspace(
        "thread-a", base, project_id="solar", shared=True, first_request="Question?"
    )
    second = ensure_thread_workspace("thread-b", base, project_id="solar", shared=True)

    assert first.workspace_mode == "project"
    assert second.workspace_mode == "project"
    assert first.workspace == second.workspace
    assert first.run_id == second.run_id
    # Each session still owns a resolvable binding record of its own.
    assert binding_path("thread-a", base).is_file()
    assert binding_path("thread-b", base).is_file()
    assert read_binding("thread-b", base).workspace == first.workspace
    # One project, one working directory: no per-session folders appear.
    runs = list((base / "projects" / "solar" / "runs").iterdir())
    assert [run.name for run in runs] == [first.run_id]
    task = json.loads(Path(first.workspace, "task.json").read_text())
    assert task["workspace_mode"] == "project"


def test_distinct_projects_get_distinct_shared_workspaces(tmp_path):
    base = tmp_path / "workspace"
    base.mkdir()

    solar = ensure_thread_workspace("thread-a", base, project_id="solar", shared=True)
    flare = ensure_thread_workspace("thread-b", base, project_id="flare", shared=True)

    assert solar.workspace != flare.workspace
    assert solar.project_shared != flare.project_shared
    assert Path(solar.workspace).is_dir()
    assert Path(flare.workspace).is_dir()


def test_existing_binding_wins_over_a_shared_rebind(tmp_path):
    base = tmp_path / "workspace"
    base.mkdir()

    legacy = ensure_thread_workspace("old-thread", base, project_id="default")
    marker = Path(legacy.workspace, "work", "keep.txt")
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.write_text("data", encoding="utf-8")

    rebound = ensure_thread_workspace(
        "old-thread", base, project_id="default", shared=True
    )

    assert rebound == legacy
    assert rebound.workspace_mode == "thread"
    assert marker.read_text(encoding="utf-8") == "data"


def test_schema3_records_remain_readable(tmp_path):
    from jw import workspaces

    base = tmp_path / "workspace"
    base.mkdir()
    created = ensure_thread_workspace("old-thread", base, project_id="default")

    record_path = binding_path("old-thread", base)
    record = json.loads(record_path.read_text(encoding="utf-8"))
    record["schema_version"] = 3
    record.pop("workspace_mode", None)
    record_path.write_text(json.dumps(record, indent=2), encoding="utf-8")
    workspaces._BINDING_CACHE.clear()

    binding = read_binding("old-thread", base)
    assert binding is not None
    assert binding.workspace == created.workspace
    assert binding.workspace_mode == "thread"


def test_shared_binding_recovered_from_task_record(tmp_path):
    from jw import workspaces

    base = tmp_path / "workspace"
    base.mkdir()
    created = ensure_thread_workspace("founder", base, project_id="solar", shared=True)
    member = ensure_thread_workspace("member", base, project_id="solar", shared=True)
    assert member.workspace == created.workspace

    # Losing a binding file self-heals: the shared run is recovered from the
    # project task record, and other threads recompute the same directory.
    workspaces._BINDING_CACHE.clear()
    binding_path("founder", base).unlink()
    preload_bindings(base)
    recovered = read_binding("founder", base)
    assert recovered is not None
    assert recovered.workspace == created.workspace
    assert recovered.workspace_mode == "project"


def test_legacy_data_is_imported_as_manifested_project_input(tmp_path, monkeypatch):
    registry = tmp_path / "registry"
    base = tmp_path / "workspace"
    data = base / "data"
    data.mkdir(parents=True)
    source = data / "nested" / "observations.csv"
    source.parent.mkdir()
    source.write_text("date,value\n2026-01,72.4\n", encoding="utf-8")
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(registry))

    binding = ensure_thread_workspace("data-thread", base)

    imported = Path(binding.project_shared) / "data/nested/observations.csv"
    assert imported.read_bytes() == source.read_bytes()
    expected_sha256 = hashlib.sha256(source.read_bytes()).hexdigest()
    shared_manifest = json.loads(
        Path(binding.project_shared, "data_manifest.json").read_text()
    )
    assert shared_manifest["mode"] == "non_destructive_copy"
    assert shared_manifest["conflicts"] == []
    assert shared_manifest["files"] == [
        {
            "bytes": source.stat().st_size,
            "path": "nested/observations.csv",
            "role": "primary_data",
            "sha256": expected_sha256,
            "status": "imported",
            "virtual_path": "/project/data/nested/observations.csv",
        }
    ]
    run_manifest = json.loads(
        Path(binding.workspace, "input_manifest.json").read_text()
    )
    assert run_manifest["project_inputs"] == [
        {
            "bytes": source.stat().st_size,
            "path": "/project/data/nested/observations.csv",
            "role": "primary_data",
            "sha256": expected_sha256,
            "source": "project_shared_data",
        }
    ]
    context = json.loads(Path(binding.workspace, "context_snapshot.json").read_text())
    assert context["project_data_virtual_path"] == "/project/data/"
    assert context["project_input_count"] == 1


def test_registered_project_data_is_immutable_and_available_to_new_runs(
    tmp_path, monkeypatch
):
    registry = tmp_path / "registry"
    base = tmp_path / "workspace"
    source = tmp_path / "authoritative.csv"
    source.write_text("year,value\n2024,1.25\n", encoding="utf-8")
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(registry))

    record = register_project_data_file(
        base,
        source,
        "solar/silso_v2/authoritative.csv",
        dataset_id="silso-monthly-v2",
        provenance={"source_url": "https://example.test/official"},
    )
    binding = ensure_thread_workspace("registered-data-thread", base)
    manifest = json.loads(Path(binding.workspace, "input_manifest.json").read_text())

    assert record["role"] == "primary_data"
    assert manifest["project_inputs"] == [
        {
            "bytes": source.stat().st_size,
            "dataset_id": "silso-monthly-v2",
            "path": "/project/data/solar/silso_v2/authoritative.csv",
            "provenance_ref": (
                "/project/data/solar/silso_v2/authoritative.csv.provenance.json"
            ),
            "role": "primary_data",
            "sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
            "source": "registered_project_data",
        }
    ]
    staged = Path(binding.project_shared, "data/solar/silso_v2/authoritative.csv")
    staged.write_text("changed\n", encoding="utf-8")
    repeated = ensure_thread_workspace("registered-data-thread", base)
    refreshed = json.loads(Path(repeated.workspace, "input_manifest.json").read_text())
    assert refreshed["project_inputs"] == []


def test_registered_project_data_path_cannot_be_overwritten(tmp_path, monkeypatch):
    registry = tmp_path / "registry"
    base = tmp_path / "workspace"
    first = tmp_path / "first.csv"
    second = tmp_path / "second.csv"
    first.write_text("value\n1\n", encoding="utf-8")
    second.write_text("value\n2\n", encoding="utf-8")
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(registry))
    register_project_data_file(
        base,
        first,
        "solar/versioned.csv",
        dataset_id="solar-data-v1",
        provenance={},
    )

    with pytest.raises(FileExistsError, match="immutable"):
        register_project_data_file(
            base,
            second,
            "solar/versioned.csv",
            dataset_id="solar-data-v2",
            provenance={},
        )


def test_legacy_code_and_outputs_are_preserved_but_not_declared_as_inputs(
    tmp_path, monkeypatch
):
    registry = tmp_path / "registry"
    base = tmp_path / "workspace"
    data = base / "data"
    (data / "outputs").mkdir(parents=True)
    (data / "observations.csv").write_text("date,value\n", encoding="utf-8")
    (data / "analyze.py").write_text("print('reference')\n", encoding="utf-8")
    (data / "example_observations.csv").write_text(
        "date,value\n2026-01,1\n", encoding="utf-8"
    )
    (data / "F107_estimated.csv").write_text(
        "date,value\n2026-01,72.4\n", encoding="utf-8"
    )
    (data / "observations.provenance.json").write_text(
        '{"source_url":"https://example.test/observations"}\n',
        encoding="utf-8",
    )
    (data / "outputs/stats.json").write_text('{"mae": 12.3}\n', encoding="utf-8")
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(registry))

    binding = ensure_thread_workspace("classified-input-thread", base)

    shared = Path(binding.project_shared)
    assert (shared / "data/analyze.py").is_file()
    assert (shared / "data/outputs/stats.json").is_file()
    manifest = json.loads((shared / "data_manifest.json").read_text())
    roles = {item["path"]: item["role"] for item in manifest["files"]}
    assert roles == {
        "analyze.py": "reference_code",
        "example_observations.csv": "test_fixture",
        "F107_estimated.csv": "derived_artifact",
        "observations.csv": "primary_data",
        "observations.provenance.json": "provenance",
        "outputs/stats.json": "derived_artifact",
    }
    run_manifest = json.loads(
        Path(binding.workspace, "input_manifest.json").read_text()
    )
    assert [item["path"] for item in run_manifest["project_inputs"]] == [
        "/project/data/observations.csv"
    ]


def test_legacy_data_import_never_overwrites_project_conflict(tmp_path, monkeypatch):
    registry = tmp_path / "registry"
    base = tmp_path / "workspace"
    (base / "data").mkdir(parents=True)
    (base / "data/observations.csv").write_text("legacy\n", encoding="utf-8")
    project_data = base / "projects/default/shared/data"
    project_data.mkdir(parents=True)
    destination = project_data / "observations.csv"
    destination.write_text("project-owned\n", encoding="utf-8")
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(registry))

    binding = ensure_thread_workspace("conflict-thread", base)

    assert destination.read_text(encoding="utf-8") == "project-owned\n"
    manifest = json.loads(
        Path(binding.project_shared, "data_manifest.json").read_text()
    )
    assert manifest["files"] == []
    assert manifest["conflicts"][0]["path"] == "observations.csv"
    assert manifest["conflicts"][0]["reason"] == "destination_content_differs"
    run_manifest = json.loads(
        Path(binding.workspace, "input_manifest.json").read_text()
    )
    assert run_manifest["project_inputs"] == []


def test_removed_legacy_data_prunes_only_unchanged_managed_copy(tmp_path, monkeypatch):
    registry = tmp_path / "registry"
    base = tmp_path / "workspace"
    data = base / "data"
    data.mkdir(parents=True)
    removed_source = data / "removed.csv"
    removed_source.write_text("date,value\n2026-01,1\n", encoding="utf-8")
    edited_source = data / "edited.csv"
    edited_source.write_text("date,value\n2026-01,2\n", encoding="utf-8")
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(registry))

    first = ensure_thread_workspace("first-thread", base)
    project_data = Path(first.project_shared) / "data"
    removed_copy = project_data / "removed.csv"
    edited_copy = project_data / "edited.csv"
    assert removed_copy.is_file()
    edited_copy.write_text("project-owned\n", encoding="utf-8")
    removed_source.unlink()
    edited_source.unlink()

    second = ensure_thread_workspace("second-thread", base)

    assert not removed_copy.exists()
    assert edited_copy.read_text(encoding="utf-8") == "project-owned\n"
    manifest = json.loads(Path(second.project_shared, "data_manifest.json").read_text())
    assert manifest["pruned"] == [{"path": "removed.csv", "reason": "source_removed"}]
    assert manifest["conflicts"] == [
        {
            "path": "edited.csv",
            "reason": "source_removed_destination_modified",
        }
    ]


def test_binding_filename_cannot_be_controlled_by_thread_id(tmp_path, monkeypatch):
    registry = tmp_path / "registry"
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(registry))
    path = binding_path("../../outside/\nthread", tmp_path / "base")
    assert path.parent == tmp_path.resolve() / "base" / ".jw-workspace-bindings"
    assert path.suffix == ".json"
    assert "outside" not in path.name


def test_same_thread_id_is_scoped_independently_per_base_workspace(
    tmp_path, monkeypatch
):
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(tmp_path / "registry"))
    first_base = tmp_path / "project-one"
    second_base = tmp_path / "project-two"
    first_base.mkdir()
    second_base.mkdir()

    first = ensure_thread_workspace("shared-thread-id", first_base)
    second = ensure_thread_workspace("shared-thread-id", second_base)

    assert first.base_workspace != second.base_workspace
    assert first.workspace != second.workspace
    assert read_binding("shared-thread-id", first_base) == first
    assert read_binding("shared-thread-id", second_base) == second


def test_binding_is_portable_after_renaming_the_base(tmp_path, monkeypatch):
    from jw import paths
    from jw.workspaces import workspace_root_from_config

    base = tmp_path / "before"
    base.mkdir()
    binding = ensure_thread_workspace(
        "portable", base, project_id="solar-flare-forecast"
    )
    (Path(binding.workspace) / "work" / "evidence.txt").write_text("original")
    locator = json.loads(binding_path("portable", base).read_text("utf-8"))
    assert locator["workspace_path"] == binding.workspace_path
    assert "base_workspace" not in locator
    assert "workspace" not in locator

    moved = base.rename(tmp_path / "after")
    monkeypatch.setattr(paths, "WORKSPACE_ROOT", moved)
    config = {
        "configurable": {"thread_id": "portable"},
        "metadata": {"base_workspace_dir": str(base)},
    }
    resumed = workspace_root_from_config(config)
    assert resumed == moved / locator["workspace_path"]
    assert (resumed / "work" / "evidence.txt").read_text() == "original"
    assert not base.exists()


def test_moved_v2_task_is_recovered_from_verified_task_identity(tmp_path, monkeypatch):
    from jw.workspaces import _legacy_binding_path

    base = tmp_path / "before"
    base.mkdir()
    registry = tmp_path / "old_index"
    registry.mkdir()
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(registry))
    # A previously normalized project ID can end in a separator after truncation.
    project = "f" * 47 + "-"
    binding = ensure_thread_workspace("old-task", base, project_id=project + "orecast")
    assert binding.project_id == project
    old = _legacy_binding_path("old-task", base)
    old.write_text(
        json.dumps(
            {
                field: getattr(binding, field)
                for field in (
                    "thread_id",
                    "project_id",
                    "run_id",
                    "created_at",
                    "base_workspace",
                    "workspace",
                    "project_root",
                    "project_shared",
                    "legacy",
                )
            }
        ),
        encoding="utf-8",
    )
    binding_path("old-task", base).unlink()

    moved = base.rename(tmp_path / "after")
    assert preload_bindings(moved) == 1
    recovered = get_cached_binding("old-task", moved)
    assert recovered.workspace_path == binding.workspace_path
    assert Path(recovered.workspace) == moved / binding.workspace_path
    assert Path(ensure_thread_workspace("old-task", moved).workspace) == Path(
        recovered.workspace
    )
    assert binding_path("old-task", moved).is_file()
    assert old.is_file()


def test_persisted_binding_can_be_preloaded_after_process_restart(
    tmp_path, monkeypatch
):
    import jw.workspaces as workspace_module

    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(tmp_path / "registry"))
    base = tmp_path / "project"
    base.mkdir()
    created = ensure_thread_workspace("resume-thread", base)
    workspace_module._BINDING_CACHE.clear()

    assert get_cached_binding("resume-thread", base) is None
    assert preload_bindings(base) == 1
    assert get_cached_binding("resume-thread", base) == created


def test_runtime_scope_prefers_parent_workspace_thread(tmp_path, monkeypatch):
    base = tmp_path / "workspace"
    base.mkdir()
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(tmp_path / "registry"))
    config = {
        "configurable": {
            "thread_id": "async-child",
            "workspace_thread_id": "main-thread",
            "project_id": "project-a",
        }
    }
    assert scope_thread_id(config) == "main-thread"
    binding = ensure_workspace_for_config(
        config,
        base,
        state={"messages": [HumanMessage(content="Bound research question")]},
    )
    assert binding is not None
    assert binding.thread_id == "main-thread"
    assert read_binding("async-child", base) is None
    task = json.loads(Path(binding.workspace, "task.json").read_text())
    assert task["research_question"] == "Bound research question"


def test_first_human_request_handles_text_blocks():
    state = {
        "messages": [
            {"role": "assistant", "content": "ignore"},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": "first"},
                    {"type": "text", "text": "question"},
                ],
            },
        ]
    }
    assert first_human_request(state) == "first question"


def test_first_human_request_handles_checkpoint_type_dicts_and_tuples():
    state = {
        "messages": (
            {"type": "ai", "content": "ignore"},
            {"type": "human", "content": "checkpoint research question"},
        )
    }
    assert first_human_request(state) == "checkpoint research question"


def test_task_workspace_middleware_hydrates_precreated_blank_task(
    tmp_path, monkeypatch
):
    import jw.middleware.task_workspace as task_workspace_module

    base = tmp_path / "workspace"
    base.mkdir()
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(tmp_path / "registry"))
    binding = ensure_thread_workspace("middleware-thread", base)
    graph_config = {
        "configurable": {
            "thread_id": "middleware-thread",
            "workspace_thread_id": "middleware-thread",
        }
    }
    # LangGraph's Runtime view can lag the context config during the first
    # before_agent pass; workspace routing must use the latter.
    runtime = SimpleNamespace(config={})
    monkeypatch.setattr(task_workspace_module, "get_config", lambda: graph_config)

    prepared = []
    TaskWorkspaceMiddleware(
        base,
        backend_factory=lambda active_runtime: prepared.append(active_runtime),
    ).before_agent({"messages": [HumanMessage(content="hydrated question")]}, runtime)

    task = json.loads(Path(binding.workspace, "task.json").read_text())
    assert task["research_question"] == "hydrated question"
    assert len(prepared) == 1
    assert prepared[0].config == graph_config


def test_corrupt_or_mismatched_binding_is_not_trusted(tmp_path, monkeypatch):
    registry = tmp_path / "registry"
    monkeypatch.setenv("JW_WORKSPACE_BINDINGS_DIR", str(registry))
    base = tmp_path / "base"
    base.mkdir()
    path = binding_path("expected", base)
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps({"thread_id": "another"}), encoding="utf-8")
    assert read_binding("expected", base) is None


def test_async_child_run_config_inherits_parent_workspace_scope(monkeypatch):
    import langgraph.config

    import jw.agent as agent_module
    from jw.llm import patches

    monkeypatch.setattr(
        agent_module,
        "_ensure_config",
        lambda: SimpleNamespace(model="model-a", provider="provider-a"),
    )
    monkeypatch.setattr(
        langgraph.config,
        "get_config",
        lambda: {
            "configurable": {
                "thread_id": "main-thread",
                "project_id": "project-a",
            }
        },
    )

    configurable = patches._read_cfg_configurable()

    assert configurable["workspace_thread_id"] == "main-thread"
    assert configurable["project_id"] == "project-a"


def test_async_child_run_config_surfaces_invalid_model_configuration(monkeypatch):
    import jw.agent as agent_module
    from jw.llm import patches

    monkeypatch.setattr(
        agent_module,
        "_ensure_config",
        lambda: (_ for _ in ()).throw(ValueError("invalid model configuration")),
    )

    with pytest.raises(ValueError, match="invalid model configuration"):
        patches._read_cfg_configurable()


def test_shared_runs_record_every_participant_thread(tmp_path):
    base = tmp_path / "workspace"
    base.mkdir()

    first = ensure_thread_workspace(
        "thread-a", base, project_id="solar", shared=True, first_request="Question?"
    )
    ensure_thread_workspace("thread-b", base, project_id="solar", shared=True)

    run = Path(first.workspace)
    for name in ("task.json", "input_manifest.json", "context_snapshot.json"):
        record = json.loads((run / name).read_text(encoding="utf-8"))
        # ``thread_id`` keeps naming the founding session; every later
        # session of the project joins the participant list.
        assert record["thread_id"] == "thread-a"
        assert record["thread_ids"] == ["thread-a", "thread-b"]


def test_thread_scoped_runs_do_not_grow_participant_lists(tmp_path):
    base = tmp_path / "workspace"
    base.mkdir()

    binding = ensure_thread_workspace("solo", base, project_id="solar")

    assert binding.workspace_mode == "thread"
    task = json.loads(Path(binding.workspace, "task.json").read_text(encoding="utf-8"))
    assert "thread_ids" not in task


def test_scoped_metadata_readers_accept_shared_run_participants(tmp_path, monkeypatch):
    from jw import paths
    from jw.tools.solar_feature import _validated_task_metadata

    base = tmp_path / "workspace"
    base.mkdir()
    monkeypatch.setattr(paths, "WORKSPACE_ROOT", base)

    ensure_thread_workspace(
        "founder", base, project_id="solar", shared=True, first_request="Question?"
    )
    joined = ensure_thread_workspace("member", base, project_id="solar", shared=True)

    root, task_id, task = _validated_task_metadata(
        {"configurable": {"thread_id": "member"}}
    )

    assert root == Path(joined.workspace).resolve()
    assert task_id == "member"
    assert task["thread_id"] == "founder"
    assert task["thread_ids"] == ["founder", "member"]

    # An unbound session is rejected at the binding layer; a session bound
    # to the shared run but absent from the participant list is rejected at
    # the task-metadata layer.
    with pytest.raises(RuntimeError, match="binding was not initialized"):
        _validated_task_metadata({"configurable": {"thread_id": "unbound"}})

    outsider_record = json.loads(
        binding_path("member", base).read_text(encoding="utf-8")
    )
    outsider_record["thread_id"] = "outsider"
    binding_path("outsider", base).write_text(
        json.dumps(outsider_record), encoding="utf-8"
    )
    with pytest.raises(RuntimeError, match="does not match"):
        _validated_task_metadata({"configurable": {"thread_id": "outsider"}})


def test_join_thread_scope_is_idempotent_and_sorted():
    from jw.workspaces import _join_thread_scope

    record = {"thread_id": "thread-a", "thread_ids": ["thread-a", "thread-c"]}

    assert _join_thread_scope(record, SimpleNamespace(thread_id="thread-b")) is True
    assert record["thread_ids"] == ["thread-a", "thread-b", "thread-c"]
    assert _join_thread_scope(record, SimpleNamespace(thread_id="thread-b")) is False
    assert record["thread_ids"] == ["thread-a", "thread-b", "thread-c"]

    fresh = {"thread_id": "thread-a"}
    assert _join_thread_scope(fresh, SimpleNamespace(thread_id="thread-b")) is True
    assert fresh["thread_ids"] == ["thread-b"]


_CONCURRENT_METADATA_WRITER = textwrap.dedent(
    """
    import json
    import sys
    from pathlib import Path

    from jw.workspaces import _atomic_write_json, _run_file_lock

    target = Path(sys.argv[1])
    worker = sys.argv[2]
    for index in range(10):
        with _run_file_lock(target):
            try:
                payload = json.loads(target.read_text(encoding="utf-8"))
                if not isinstance(payload, dict) or not isinstance(
                    payload.get("rows"), list
                ):
                    payload = {"rows": []}
            except (OSError, ValueError):
                payload = {"rows": []}
            payload["rows"].append(f"{worker}-{index}")
            _atomic_write_json(target, payload)
    """
)


def test_run_metadata_lock_serializes_concurrent_writers(tmp_path):
    target = tmp_path / "input_manifest.json"

    workers = [
        subprocess.Popen(
            [sys.executable, "-c", _CONCURRENT_METADATA_WRITER, str(target), name],
            cwd=str(Path(__file__).resolve().parents[1]),
        )
        for name in ("alpha", "beta")
    ]
    for worker in workers:
        assert worker.wait(timeout=120) == 0

    rows = json.loads(target.read_text(encoding="utf-8"))["rows"]
    assert len(rows) == 20
    assert len(set(rows)) == 20
    assert not target.with_name("input_manifest.json.lock").exists()


def test_stale_metadata_lock_is_taken_over(tmp_path):
    from jw.workspaces import (
        _LOCK_STALE_SECONDS,
        _atomic_write_json,
        _run_file_lock,
    )

    target = tmp_path / "task.json"
    target.write_text("{}", encoding="utf-8")
    lock_path = target.with_name("task.json.lock")
    lock_path.write_text("crashed holder", encoding="utf-8")
    stale = time.time() - _LOCK_STALE_SECONDS - 60
    os.utime(lock_path, (stale, stale))

    with _run_file_lock(target):
        _atomic_write_json(target, {"joined": True})

    assert json.loads(target.read_text(encoding="utf-8")) == {"joined": True}
    assert not lock_path.exists()


def test_registered_releases_reuse_only_verified_project_data(tmp_path, monkeypatch):
    from jw import workspaces

    base = tmp_path / "ws"
    data = base / "projects/default/shared/data"
    source = tmp_path / "observations.csv"
    source.write_bytes(b"x,y\n1,2\n")
    cloned = []
    original = workspaces.clone_file

    def capture(path, destination):
        cloned.append(path)
        original(path, destination)

    monkeypatch.setattr(workspaces, "clone_file", capture)

    def register(name):
        return register_project_data_file(
            base, source, name, dataset_id=name, provenance={"version": name}
        )

    first = register("first.csv")
    second = register("second.csv")
    assert first["sha256"] == second["sha256"]
    assert first["provenance_ref"] != second["provenance_ref"]
    assert cloned[-1] == data / "first.csv"
    assert not (data / "first.csv").samefile(data / "second.csv")
    (data / "first.csv").write_bytes(b"changed")
    assert (data / "second.csv").read_bytes() == source.read_bytes()
    register("third.csv")
    assert cloned[-1] == data / "second.csv"
