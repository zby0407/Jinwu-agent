"""Read-only guard for raw observation data (BOY-60).

Covers the deterministic parser/guard in ``jw.codex_runtime.raw_input_guard``
and its wiring into the Codex hook: denied writes are visible to the agent,
recorded in the experiment ledger, and legal reads plus ``work/`` writes stay
untouched.
"""

from __future__ import annotations

import json
from pathlib import Path

from jw.codex_runtime import raw_input_guard as guard
from jw.experiment_ledger import read_entries
from jw.workspaces import derived_lineage_path, read_derived_lineage


def _layout(tmp_path: Path) -> tuple[Path, Path, Path]:
    run = tmp_path / "projects/p1/runs/run_x"
    for name in ("inputs", "work", "deliverables"):
        (run / name).mkdir(parents=True)
    shared = tmp_path / "projects/p1/shared"
    (shared / "data").mkdir(parents=True)
    (run / "inputs/raw.csv").write_text("a,b\n1,2\n", encoding="utf-8")
    (shared / "data/obs.csv").write_text("x\n", encoding="utf-8")
    (run / "task.json").write_text(
        json.dumps({"thread_id": "thread-1", "run_id": "run_x"}), encoding="utf-8"
    )
    return run, shared, tmp_path


def test_guard_handles_backslashes_in_workspace_path(tmp_path):
    run, shared, _ = _layout(tmp_path / r"workspace\Users\runner")

    assert not guard.bash_guard_reason("cat inputs/raw.csv", run, shared)
    assert guard.bash_guard_reason("echo x > inputs/raw.csv", run, shared)


def test_guard_denies_writes_into_raw_inputs(tmp_path):
    run, shared, _ = _layout(tmp_path)
    denied = [
        "echo x > inputs/raw.csv",
        "echo x >> inputs/other.csv",
        "rm -rf inputs",
        "mv inputs/raw.csv work/raw.csv",
        "cp work/x.csv inputs/y.csv",
        "touch inputs/new.csv",
        "mkdir inputs/sub",
        "sed -i s/a/b/ inputs/raw.csv",
        "tar -xf a.tar -C inputs",
        "git checkout -- inputs/raw.csv",
        "git clean -fd",
        "rm -rf .",
        "rm ../*",
        "echo x > $(pwd)/inputs/raw.csv",
        "cd inputs && echo x > new.csv",
        "echo x > ../../shared/data/obs.csv",
        "echo x > /project/data/obs.csv",
        "cp inputs/raw.csv ../../shared/data/copy.csv",
        "mv -t inputs work/x.csv",
        "rm -rf $(pwd)/inputs",
    ]
    for command in denied:
        assert guard.bash_guard_reason(command, run, shared), command


def test_guard_allows_reads_and_work_writes(tmp_path):
    run, shared, _ = _layout(tmp_path)
    allowed = [
        "cat inputs/raw.csv",
        "cp inputs/raw.csv work/raw.csv",
        "cp inputs/raw.csv deliverables/raw.csv",
        "echo x > work/note.txt",
        "rm work/tmp.csv",
        "mkdir work/out",
        "sed -i s/a/b/ work/dirty.csv",
        "git status",
        "git -C inputs status",
        "git checkout -- work/a.py",
        "python analyze.py --input inputs/raw.csv --output work/out.csv",
        "cd inputs && cat raw.csv",
        "cd work && echo x > b.csv",
        "tar -czf work/a.tar inputs/",
        "cat << 'EOF'\nrm -rf inputs\nEOF",
        "grep x ../../shared/data/obs.csv",
        "ln -s inputs/raw.csv work/link",
    ]
    for command in allowed:
        assert not guard.bash_guard_reason(command, run, shared), command


def test_guard_denies_unparseable_quoting(tmp_path):
    run, shared, _ = _layout(tmp_path)
    reason = guard.bash_guard_reason('echo "unclosed', run, shared)
    assert reason
    assert "quoting" in reason


def test_guard_denies_substitution_and_nested_shell_writes(tmp_path):
    run, shared, _ = _layout(tmp_path)
    for command in (
        "echo x > $(rm -rf inputs)",
        "echo done && rm inputs/raw.csv",
        'bash -c "rm -rf inputs"',
        "sh -lc 'touch inputs/new.csv'",
        "cat <(rm -rf inputs)",
    ):
        assert guard.bash_guard_reason(command, run, shared), command


def test_guard_legacy_layout_protects_inputs_only(tmp_path):
    legacy = tmp_path / "legacy-workspace"
    (legacy / "inputs").mkdir(parents=True)
    (legacy / "work").mkdir()
    (legacy / "inputs/raw.csv").write_text("a\n", encoding="utf-8")
    assert guard.bash_guard_reason("rm inputs/raw.csv", legacy, None)
    assert not guard.bash_guard_reason("echo x > work/b.csv", legacy, None)
    # The deployment base around a legacy run stays writable.
    assert not guard.bash_guard_reason("rm ../notes.txt", legacy, None)


def test_apply_patch_guard_blocks_raw_input_patches(tmp_path):
    run, shared, _ = _layout(tmp_path)
    denied = (
        "*** Begin Patch\n*** Update File: inputs/raw.csv\n@@\n-a\n+b\n*** End Patch"
    )
    assert guard.apply_patch_guard_reason(denied, run, shared)
    deleted = (
        "*** Begin Patch\n*** Delete File: ../../shared/data/obs.csv\n*** End Patch"
    )
    assert guard.apply_patch_guard_reason(deleted, run, shared)
    allowed = "*** Begin Patch\n*** Add File: work/b.csv\n+b\n*** End Patch"
    assert not guard.apply_patch_guard_reason(allowed, run, shared)


def test_bash_io_references_classifies_source_and_output_zones(tmp_path):
    run, shared, _ = _layout(tmp_path)
    refs = guard.bash_io_references("cp inputs/raw.csv work/out.csv", run, shared)
    zones = {(ref.zone, ref.relative) for ref in refs}
    assert ("raw_input", "inputs/raw.csv") in zones
    assert ("work", "work/out.csv") in zones
    virtual = guard.bash_io_references(
        "cp /project/data/obs.csv work/v.csv", run, shared
    )
    assert any(ref.relative == "/project/data/obs.csv" for ref in virtual)


def test_pretool_hook_denies_and_records_ledger_event(tmp_path):
    from jw.codex_runtime.hook import _pretool_result

    run, shared, _ = _layout(tmp_path)
    result = _pretool_result(
        {
            "cwd": str(run),
            "tool_name": "Bash",
            "tool_input": {"command": "rm -rf inputs"},
            "agent_type": "",
        }
    )
    decision = result["hookSpecificOutput"]
    assert decision["permissionDecision"] == "deny"
    assert "raw observation" in decision["permissionDecisionReason"]
    assert "work/" in decision["permissionDecisionReason"]

    entries = read_entries(shared)
    blocked = [
        entry for entry in entries if entry.get("event") == "raw_input_write_blocked"
    ]
    assert blocked
    assert "inputs" in str(blocked[0].get("reason") or "")
    assert blocked[0].get("run_id") == "run_x"


def test_pretool_hook_allows_legal_reads_and_work_writes(tmp_path):
    from jw.codex_runtime.hook import _pretool_result

    run, shared, _ = _layout(tmp_path)
    for command in (
        "cat inputs/raw.csv",
        "cp inputs/raw.csv work/copy.csv",
        "echo x > work/copy.csv",
    ):
        result = _pretool_result(
            {
                "cwd": str(run),
                "tool_name": "Bash",
                "tool_input": {"command": command},
                "agent_type": "",
            }
        )
        assert (
            result.get("hookSpecificOutput", {}).get("permissionDecision") != "deny"
        ), command
    assert not any(
        entry.get("event") == "raw_input_write_blocked"
        for entry in read_entries(shared)
    )


def test_pretool_hook_blocks_apply_patch_into_shared_data(tmp_path):
    from jw.codex_runtime.hook import _pretool_result

    run, _shared, _ = _layout(tmp_path)
    result = _pretool_result(
        {
            "cwd": str(run),
            "tool_name": "apply_patch",
            "tool_input": {
                "input": (
                    "*** Begin Patch\n"
                    "*** Update File: ../../shared/data/obs.csv\n"
                    "@@\n-x\n+y\n"
                    "*** End Patch"
                )
            },
            "agent_type": "",
        }
    )
    assert result["hookSpecificOutput"]["permissionDecision"] == "deny"


def test_posttool_hook_records_multi_source_lineage(tmp_path):
    from jw.codex_runtime.hook import _posttool_result

    run, shared, _ = _layout(tmp_path)
    (run / "work/out.csv").write_text("out\n", encoding="utf-8")
    _posttool_result(
        {
            "cwd": str(run),
            "tool_name": "Bash",
            "tool_input": {"command": "cp inputs/raw.csv work/out.csv"},
            "agent_type": "",
        }
    )
    records = read_derived_lineage(shared, run_id="run_x")["records"]
    assert len(records) == 1
    record = records[0]
    assert record["output_path"] == "work/out.csv"
    assert record["transformation"] == "cp inputs/raw.csv work/out.csv"
    sources = {source["path"]: source["kind"] for source in record["sources"]}
    assert sources == {"inputs/raw.csv": "raw_input"}
    assert record["sources"][0]["sha256"]
    entries = read_entries(shared)
    assert any(entry.get("event") == "derived_lineage_recorded" for entry in entries)


def test_posttool_hook_records_chained_derivation(tmp_path):
    from jw.codex_runtime.hook import _posttool_result

    run, shared, _ = _layout(tmp_path)
    (run / "work/step1.csv").write_text("step1\n", encoding="utf-8")
    _posttool_result(
        {
            "cwd": str(run),
            "tool_name": "Bash",
            "tool_input": {"command": "cp inputs/raw.csv work/step1.csv"},
            "agent_type": "",
        }
    )
    (run / "deliverables/final.csv").write_text("final\n", encoding="utf-8")
    _posttool_result(
        {
            "cwd": str(run),
            "tool_name": "Bash",
            "tool_input": {"command": "cp work/step1.csv deliverables/final.csv"},
            "agent_type": "",
        }
    )
    records = read_derived_lineage(shared, run_id="run_x")["records"]
    chained = next(
        record
        for record in records
        if record["output_path"] == "deliverables/final.csv"
    )
    sources = {source["path"]: source["kind"] for source in chained["sources"]}
    assert sources == {"work/step1.csv": "derived"}


def test_posttool_hook_skips_outputs_without_sources(tmp_path):
    from jw.codex_runtime.hook import _posttool_result

    run, shared, _ = _layout(tmp_path)
    (run / "work/free.txt").write_text("free\n", encoding="utf-8")
    _posttool_result(
        {
            "cwd": str(run),
            "tool_name": "Bash",
            "tool_input": {"command": "echo hello > work/free.txt"},
            "agent_type": "",
        }
    )
    assert not read_derived_lineage(shared, run_id="run_x")["records"]


def test_stop_hook_verification_reports_valid_and_tampered_states(tmp_path):
    from jw.codex_runtime.hook import (
        _posttool_result,
        _verify_derived_lineage_at_stop,
    )

    run, shared, _ = _layout(tmp_path)
    (run / "work/out.csv").write_text("out\n", encoding="utf-8")
    _posttool_result(
        {
            "cwd": str(run),
            "tool_name": "Bash",
            "tool_input": {"command": "cp inputs/raw.csv work/out.csv"},
            "agent_type": "",
        }
    )
    payload = {"cwd": str(run), "agent_type": ""}
    _verify_derived_lineage_at_stop(payload)
    assert any(
        entry.get("event") == "derived_lineage_verified"
        for entry in read_entries(shared)
    )

    # Tampering with the raw input after the fact must surface at the stop gate.
    (run / "inputs/raw.csv").write_text("tampered\n", encoding="utf-8")
    _verify_derived_lineage_at_stop(payload)
    invalid = [
        entry
        for entry in read_entries(shared)
        if entry.get("event") == "derived_lineage_invalid"
    ]
    assert invalid
    assert "inputs/raw.csv" in str(invalid[0].get("reason") or "")


def test_stop_checks_earlier_outputs_beyond_twenty(tmp_path):
    from jw.codex_runtime.hook import _posttool_result, _verify_derived_lineage_at_stop

    run, shared, _ = _layout(tmp_path)
    for index in range(21):
        output = f"work/out{index}.csv"
        (run / output).write_text(str(index))
        _posttool_result(
            {
                "cwd": str(run),
                "tool_name": "Bash",
                "tool_input": {"command": f"cp inputs/raw.csv {output}"},
            }
        )
    (run / "work/out0.csv").unlink()
    _verify_derived_lineage_at_stop({"cwd": str(run)})
    assert read_entries(shared)[0]["event"] == "derived_lineage_invalid"


def test_stop_hook_verification_ignores_runs_without_records(tmp_path):
    from jw.codex_runtime.hook import _verify_derived_lineage_at_stop

    run, shared, _ = _layout(tmp_path)
    _verify_derived_lineage_at_stop({"cwd": str(run), "agent_type": ""})
    assert not derived_lineage_path(shared).exists()
    assert not [
        entry
        for entry in read_entries(shared)
        if entry.get("event", "").startswith("derived_lineage")
    ]


def test_runtime_context_documents_guard_and_lineage(tmp_path):
    from jw.codex_runtime.hook import _runtime_context

    run, _, _ = _layout(tmp_path)
    text = _runtime_context(run)
    assert "guard-enforced read-only" in text

    # The lineage requirement text renders once task-bound inputs are declared.
    (run / "input_manifest.json").write_text(
        json.dumps({"inputs": [{"path": "inputs/raw.csv", "role": "primary_data"}]}),
        encoding="utf-8",
    )
    text = _runtime_context(run)
    assert "SHA-256 lineage records" in text
