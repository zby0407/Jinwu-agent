"""Isolated execution runner for executable knowledge objects (plan §M3).

The Wiki stores two runnable page types — ``verifier_probe`` (a self-contained
Python instrument with a minimal self-test sample) and ``benchmark_suite``
(the 口径 definition plus its scoring script) — plus reproduction attachments
on ``counterexample`` entries. This module executes them the way the isolated
critic recomputes: inputs are copied into a disposable sandbox, the script
runs with a bounded timeout and, where the OS supports it, is denied writes to
the source workspace; the originals are hashed before and after.

Executions are *usage*, never reproduction evidence: each run writes one
provenance-log row and nothing else, so the promotion gate stays closed.
Pure standard library only.
"""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from .contracts import ContractError, parse_suite, suite_fingerprint
from .store import KnowledgeStore

PROBE_RUNNER_VERSION = "kb-probe-runner-v1"

DEFAULT_PROBE_TIMEOUT_SECONDS = 120
DEFAULT_BENCHMARK_TIMEOUT_SECONDS = 180
MAX_TIMEOUT_SECONDS = 600
MAX_OUTPUT_CHARS = 20_000
MAX_INPUT_PATHS = 32

_EXECUTABLE_PURPOSES = {
    "verifier_probe_run": "verifier_probe",
    "verifier_probe_self_test": "verifier_probe",
    "benchmark_suite_run": "benchmark_suite",
    "counterexample_quick_check": "counterexample",
}


def _digest(path: Path) -> str:
    digest = hashlib.sha256()
    if path.is_file():
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
    else:
        for child in sorted(item for item in path.rglob("*") if item.is_file()):
            digest.update(str(child.relative_to(path)).encode("utf-8"))
            with child.open("rb") as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                    digest.update(chunk)
    return digest.hexdigest()


def _isolated_command(
    command: list[str], workspace: Path | None
) -> tuple[list[str], str]:
    """Deny child-process writes to the source workspace where supported."""

    if (
        os.name != "posix"
        or workspace is None
        or not Path("/usr/bin/sandbox-exec").exists()
    ):
        return command, "integrity_check_only"
    escaped_workspace = str(workspace).replace("\\", "\\\\").replace('"', '\\"')
    profile = (
        "(version 1) (allow default) "
        f'(deny file-write* (subpath "{escaped_workspace}"))'
    )
    return ["/usr/bin/sandbox-exec", "-p", profile, "--", *command], "os_write_denial"


def _resolve_inputs(
    workspace_root: Path | None, input_paths: list[str] | None
) -> list[tuple[Path, str]]:
    if not input_paths:
        return []
    if workspace_root is None:
        raise ContractError(
            "input_paths requires a task workspace; none was bound to this call",
            error_code="workspace_not_bound",
            field_path="input_paths",
            suggestion="绑定 workspace 后重试，或改用自包含探针输入。",
        )
    if len(input_paths) > MAX_INPUT_PATHS:
        raise ContractError(
            f"input_paths may contain at most {MAX_INPUT_PATHS} paths",
            error_code="input_paths_overflow",
            field_path="input_paths",
            suggestion="只传入复算真正需要的最小输入集合。",
        )
    sources: list[tuple[Path, str]] = []
    for raw_path in input_paths:
        relative = Path(str(raw_path))
        if relative.is_absolute() or ".." in relative.parts:
            raise ContractError(
                f"input path must stay within the task workspace: {raw_path}",
                error_code="input_path_unsafe",
                field_path=f"input_paths[{raw_path}]",
                suggestion="使用任务工作区内相对路径；沙箱只复制列出的输入。",
            )
        source = workspace_root / relative
        if not source.exists() or source.is_symlink():
            raise ContractError(
                f"input path is missing or symbolic: {raw_path}",
                error_code="input_path_unavailable",
                field_path=f"input_paths[{raw_path}]",
                suggestion="确认文件存在；不允许符号链接以避免逃逸复制。",
            )
        sources.append((source, str(raw_path)))
    return sources


def _load_entry(
    store: KnowledgeStore,
    entry_id: str,
    *,
    entry_type: str,
    error_code: str,
) -> dict[str, Any]:
    entry = store.get_entry(entry_id)
    if entry is None:
        raise ContractError(
            f"entry not found: {entry_id!r}",
            error_code="entry_not_found",
            field_path="entry_id",
            suggestion="先用 kb_search 检索有效条目 id。",
        )
    if entry.get("type") != entry_type:
        raise ContractError(
            f"entry {entry_id!r} is {entry.get('type')!r}, not {entry_type!r}",
            error_code=error_code,
            field_path="entry_id",
            suggestion=f"该执行入口只接受 {entry_type} 条目。",
        )
    if entry.get("provenance", {}).get("grounding_blocked"):
        raise ContractError(
            f"knowledge entry requires fresh task-bound ingestion: {entry_id!r}",
            error_code="knowledge_entry_grounding_blocked",
            field_path="entry_id",
            suggestion="该条目不可用于执行；请按当前研究问题重新摄取有效来源。",
        )
    if entry.get("status") in {"deprecated", "superseded"}:
        raise ContractError(
            f"retired entries are not executable: {entry_id!r} is "
            f"{entry.get('status')!r}",
            error_code="entry_retired_not_executable",
            field_path="entry_id",
            suggestion="用未废弃的替代条目，或为该能力提一条新的 candidate。",
        )
    return entry


def _execute_script(
    source: str,
    script_name: str,
    *,
    argv: list[str] | None,
    stdin: str,
    extra_files: dict[str, str] | None,
    input_sources: list[tuple[Path, str]],
    timeout_seconds: int,
    workspace_root: Path | None,
) -> dict[str, Any]:
    """Run one script in a disposable sandbox; never touch the workspace."""

    bounded_timeout = max(1, min(int(timeout_seconds), MAX_TIMEOUT_SECONDS))
    before = {relative: _digest(path) for path, relative in input_sources}
    with tempfile.TemporaryDirectory(prefix="jw-kb-exec-") as temporary:
        sandbox = Path(temporary)
        (sandbox / script_name).write_text(source, encoding="utf-8")
        for name, content in (extra_files or {}).items():
            target = sandbox / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content, encoding="utf-8")
        for source_path, relative in input_sources:
            target = sandbox / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            if source_path.is_dir():
                shutil.copytree(source_path, target, symlinks=False)
            else:
                shutil.copy2(source_path, target)
        command = [sys.executable, script_name, *(argv or [])]
        isolated_command, isolation_mode = _isolated_command(command, workspace_root)
        try:
            completed = subprocess.run(
                isolated_command,
                cwd=sandbox,
                input=stdin,
                capture_output=True,
                text=True,
                timeout=bounded_timeout,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return {
                "status": "timeout",
                "timeout_seconds": bounded_timeout,
                "isolation_mode": isolation_mode,
                "sandbox_discarded": True,
            }
    after = {relative: _digest(path) for path, relative in input_sources}
    return {
        "status": "ok" if completed.returncode == 0 else "failed",
        "isolation_mode": isolation_mode,
        "return_code": completed.returncode,
        "stdout": completed.stdout[-MAX_OUTPUT_CHARS:],
        "stderr": completed.stderr[-MAX_OUTPUT_CHARS:],
        "copied_inputs": [relative for _, relative in input_sources],
        "original_inputs_unchanged": before == after,
        "sandbox_discarded": True,
    }


def _record_usage(
    store: KnowledgeStore,
    entry_id: str,
    *,
    purpose: str,
    agent: str,
    run_id: str,
) -> None:
    try:
        store.log_provenance(
            run_id=run_id, agent=agent, entry_id=entry_id, purpose=purpose
        )
    except Exception:  # noqa: BLE001 - usage receipts never block execution
        pass


def run_verifier_probe(
    store: KnowledgeStore,
    entry_id: str,
    *,
    argv: list[str] | None = None,
    stdin: str = "",
    input_paths: list[str] | None = None,
    timeout_seconds: int = DEFAULT_PROBE_TIMEOUT_SECONDS,
    workspace_root: Path | None = None,
    agent: str = "",
    run_id: str = "",
) -> dict[str, Any]:
    """Execute a verifier_probe's script against optional task inputs."""

    entry = _load_entry(
        store,
        entry_id,
        entry_type="verifier_probe",
        error_code="entry_type_not_verifier_probe",
    )
    sources = _resolve_inputs(workspace_root, input_paths)
    result = _execute_script(
        entry["content"]["script"],
        "probe.py",
        argv=argv,
        stdin=stdin,
        extra_files=None,
        input_sources=sources,
        timeout_seconds=timeout_seconds,
        workspace_root=workspace_root,
    )
    result.update(
        {
            "entry_id": entry_id,
            "entry_version": entry.get("version", 1),
            "entry_status": entry.get("status", ""),
            "runner_version": PROBE_RUNNER_VERSION,
            "execution_is_usage_not_reproduction": True,
        }
    )
    _record_usage(
        store,
        entry_id,
        purpose="verifier_probe_run",
        agent=agent,
        run_id=run_id,
    )
    return result


def run_probe_self_test(
    store: KnowledgeStore,
    entry_id: str,
    *,
    timeout_seconds: int = 60,
    agent: str = "",
    run_id: str = "",
) -> dict[str, Any]:
    """Run the stored minimal self-test sample and grade the outcome.

    This is the cheap pre-flight any agent (including the isolated critic)
    can run before relying on a probe: the sample executes with the stored
    ``argv``/``stdin`` and must match the stored expectations.
    """

    entry = _load_entry(
        store,
        entry_id,
        entry_type="verifier_probe",
        error_code="entry_type_not_verifier_probe",
    )
    try:
        sample = json.loads(entry["content"]["self_test"])
    except (KeyError, json.JSONDecodeError) as exc:
        raise ContractError(
            f"stored self_test sample is unreadable: {exc}",
            error_code="self_test_unreadable",
            field_path="content.self_test",
            suggestion="重新 propose 该探针，附上合法的最小自测样例。",
        ) from exc
    sample_files = sample.get("files") or {}
    sample_files = {str(name): str(content) for name, content in sample_files.items()}
    result = _execute_script(
        entry["content"]["script"],
        "probe.py",
        argv=[str(item) for item in sample.get("argv", [])],
        stdin=str(sample.get("stdin", "")),
        extra_files=sample_files,
        input_sources=[],
        timeout_seconds=timeout_seconds,
        workspace_root=None,
    )
    result["entry_id"] = entry_id
    result["entry_version"] = entry.get("version", 1)
    result["entry_status"] = entry.get("status", "")
    result["runner_version"] = PROBE_RUNNER_VERSION
    result["execution_is_usage_not_reproduction"] = True
    expected_exit = int(sample.get("expect_exit_code", 0))
    expected_contains = str(sample.get("expect_stdout_contains", ""))
    if result.get("status") == "timeout":
        result["self_test"] = "fail"
    else:
        exit_ok = result.get("return_code") == expected_exit
        stdout_ok = not expected_contains or expected_contains in str(
            result.get("stdout", "")
        )
        result["self_test"] = "pass" if exit_ok and stdout_ok else "fail"
    result["expected_exit_code"] = expected_exit
    result["expected_stdout_contains"] = expected_contains
    _record_usage(
        store,
        entry_id,
        purpose="verifier_probe_self_test",
        agent=agent,
        run_id=run_id,
    )
    return result


def run_benchmark_suite(
    store: KnowledgeStore,
    entry_id: str,
    *,
    argv: list[str] | None = None,
    stdin: str = "",
    input_paths: list[str] | None = None,
    timeout_seconds: int = DEFAULT_BENCHMARK_TIMEOUT_SECONDS,
    workspace_root: Path | None = None,
    agent: str = "",
    run_id: str = "",
) -> dict[str, Any]:
    """Execute a benchmark_suite's scoring script under its frozen 口径.

    The stored fingerprint is recomputed from the stored suite definition
    before running; a mismatch means the row was tampered with outside the
    contract path and the run refuses to proceed.
    """

    entry = _load_entry(
        store,
        entry_id,
        entry_type="benchmark_suite",
        error_code="entry_type_not_benchmark_suite",
    )
    content = entry["content"]
    canonical_suite = parse_suite(content.get("suite"))
    if str(content.get("fingerprint", "")) != suite_fingerprint(canonical_suite):
        raise ContractError(
            f"stored suite fingerprint does not match the suite definition: "
            f"{entry_id!r}",
            error_code="benchmark_fingerprint_mismatch",
            field_path="content.fingerprint",
            suggestion="条目被绕过契约路径改写；通过 kb_caliber_change 重新记账。",
        )
    script = content.get("script")
    if not isinstance(script, str) or not script.strip():
        raise ContractError(
            f"benchmark suite {entry_id!r} has no executable scoring script",
            error_code="benchmark_suite_not_executable",
            field_path="content.script",
            suggestion="为该 suite propose 一个打分脚本，或仅将其作为口径文档检索。",
        )
    sources = _resolve_inputs(workspace_root, input_paths)
    result = _execute_script(
        script,
        "suite.py",
        argv=argv,
        stdin=stdin,
        extra_files={"suite.json": canonical_suite},
        input_sources=sources,
        timeout_seconds=timeout_seconds,
        workspace_root=workspace_root,
    )
    result.update(
        {
            "entry_id": entry_id,
            "entry_version": entry.get("version", 1),
            "entry_status": entry.get("status", ""),
            "suite_fingerprint": content["fingerprint"],
            "caliber_changes": len(store.list_caliber_changes(entry_id)),
            "runner_version": PROBE_RUNNER_VERSION,
            "execution_is_usage_not_reproduction": True,
        }
    )
    _record_usage(
        store,
        entry_id,
        purpose="benchmark_suite_run",
        agent=agent,
        run_id=run_id,
    )
    return result


def check_counterexample(
    store: KnowledgeStore,
    entry_id: str,
    *,
    timeout_seconds: int = 60,
    workspace_root: Path | None = None,
    agent: str = "",
    run_id: str = "",
) -> dict[str, Any]:
    """Quick-check a counterexample's minimal reproduction attachment.

    Writes the stored data slice into the sandbox, runs the stored repro
    script, and reports whether the counterexample still reproduces. A
    non-zero exit means the attached script failed, which weakens the
    counterexample's claim of reproducibility.
    """

    entry = _load_entry(
        store,
        entry_id,
        entry_type="counterexample",
        error_code="entry_type_not_counterexample",
    )
    content = entry["content"]
    repro_script = content.get("repro_script")
    if not isinstance(repro_script, str) or not repro_script.strip():
        raise ContractError(
            f"counterexample {entry_id!r} has no repro script attached",
            error_code="counterexample_no_repro_attached",
            field_path="content.repro_script",
            suggestion="为该 counterexample 挂接最小复现脚本（可选附 repro_data 数据切片）。",
        )
    raw_slice = content.get("repro_data")
    data_slice: dict[str, str] = {}
    if isinstance(raw_slice, str) and raw_slice.strip():
        try:
            parsed_slice = json.loads(raw_slice)
        except json.JSONDecodeError as exc:
            raise ContractError(
                f"stored repro_data slice is unreadable: {exc}",
                error_code="repro_data_unreadable",
                field_path="content.repro_data",
                suggestion="重新 propose 该 counterexample，附上合法的 JSON 数据切片。",
            ) from exc
        if isinstance(parsed_slice, dict):
            data_slice = {str(key): str(value) for key, value in parsed_slice.items()}
    result = _execute_script(
        repro_script,
        "repro.py",
        argv=[],
        stdin="",
        extra_files=data_slice,
        input_sources=[],
        timeout_seconds=timeout_seconds,
        workspace_root=workspace_root,
    )
    if result.get("status") == "timeout":
        result["quick_check"] = "timeout"
        result["reproduced"] = None
    else:
        reproduced = result.get("return_code") == 0
        result["quick_check"] = "reproduced" if reproduced else "not_reproduced"
        result["reproduced"] = reproduced
    result["entry_id"] = entry_id
    result["entry_version"] = entry.get("version", 1)
    result["entry_status"] = entry.get("status", "")
    result["runner_version"] = PROBE_RUNNER_VERSION
    result["execution_is_usage_not_reproduction"] = True
    _record_usage(
        store,
        entry_id,
        purpose="counterexample_quick_check",
        agent=agent,
        run_id=run_id,
    )
    return result


__all__ = [
    "PROBE_RUNNER_VERSION",
    "check_counterexample",
    "run_benchmark_suite",
    "run_probe_self_test",
    "run_verifier_probe",
]
