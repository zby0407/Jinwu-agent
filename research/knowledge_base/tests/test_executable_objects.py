"""可执行知识对象测试（verifier_probe / benchmark_suite / counterexample 复现挂接）。

覆盖 M3 契约、沙箱执行、口径双记账、旧数据兼容、权限边界、错误返回与并发读写。
服务层用临时目录建独立 store；工具层用 JW_DATA_DIR / JW_KB_EXPORT_DIR /
JW_KB_AUTO_SEED=0 隔离，不碰真实 ~/.jw 与临时 knowledge_base/ 导出树；不访问网络。
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SRC = ROOT / "src"
for candidate in (str(SRC), str(ROOT)):
    if candidate not in sys.path:
        sys.path.insert(0, candidate)

from knowledge_base import (  # noqa: E402
    caliber_log,
    check_counterexample,
    deprecate,
    propose,
    record_caliber_change,
    run_benchmark_suite,
    run_probe_self_test,
    run_verifier_probe,
    service as kb_service,
)
from knowledge_base.contracts import (  # noqa: E402
    ContractError,
    parse_repro_data,
    parse_self_test,
    parse_suite,
    suite_fingerprint,
    validate_entry,
)
from knowledge_base.store import KnowledgeStore  # noqa: E402

PROBE_SCRIPT = (
    "import json, sys\n"
    "from pathlib import Path\n"
    "data = json.loads(Path(sys.argv[1]).read_text())\n"
    "print(json.dumps(data, sort_keys=True))\n"
)
PROBE_CONTENT = {
    "purpose": "pretty-print a JSON file given as argv[1]",
    "script": PROBE_SCRIPT,
    "self_test": {
        "argv": ["sample.json"],
        "files": {"sample.json": '{"b": 2, "a": 1}'},
        "expect_exit_code": 0,
        "expect_stdout_contains": '"a": 1',
    },
    "expectations": "stdout is canonical JSON of the input",
}
SUITE_DEF = {
    "metric": "heidke_skill_score",
    "dataset": {"name": "fixed", "days": 4},
    "cases": [
        {"date": "d1", "flare_m1_next_day": True, "baseline_predicts_m1": True},
        {"date": "d2", "flare_m1_next_day": True, "baseline_predicts_m1": False},
        {"date": "d3", "flare_m1_next_day": False, "baseline_predicts_m1": True},
        {"date": "d4", "flare_m1_next_day": False, "baseline_predicts_m1": False},
    ],
}
BENCH_SCRIPT = (
    "import json\n"
    "from pathlib import Path\n"
    "suite = json.loads(Path('suite.json').read_text())\n"
    "tp = fn = fp = tn = 0\n"
    "for case in suite['cases']:\n"
    "    observed, predicted = case['flare_m1_next_day'], case['baseline_predicts_m1']\n"
    "    if observed and predicted: tp += 1\n"
    "    elif observed and not predicted: fn += 1\n"
    "    elif predicted and not observed: fp += 1\n"
    "    else: tn += 1\n"
    "print(json.dumps({'tp': tp, 'fn': fn, 'fp': fp, 'tn': tn}))\n"
)


def make_store(tmp: str) -> KnowledgeStore:
    root = Path(tmp)
    return KnowledgeStore(db_path=root / "k.db", export_dir=root / "export")


def propose_probe(store: KnowledgeStore, **content_overrides) -> str:
    content = {**PROBE_CONTENT, **content_overrides}
    result = propose(
        store,
        entry_type="verifier_probe",
        title="probe",
        content=content,
        source_type="derived",
        source_ref="test",
        confidence="high",
        agent="tester",
        run_id="run-1",
    )
    return result["entry"]["id"]


def propose_bench(store: KnowledgeStore, **content_overrides) -> str:
    content = {"purpose": "hss", "suite": SUITE_DEF, "script": BENCH_SCRIPT}
    content.update(content_overrides)
    result = propose(
        store,
        entry_type="benchmark_suite",
        title="suite",
        content=content,
        source_type="derived",
        source_ref="test",
        confidence="high",
        agent="tester",
        run_id="run-1",
    )
    return result["entry"]["id"]


class ExecutableContractTests(unittest.TestCase):
    """New page types enter through the same contract gate as M2 types."""

    def setUp(self) -> None:
        self._tmp = tempfile.mkdtemp(prefix="kb-exec-contract-")
        self.store = make_store(self._tmp)
        self.addCleanup(lambda: shutil.rmtree(self._tmp, ignore_errors=True))

    def test_probe_content_canonicalizes_self_test(self) -> None:
        entry_id = propose_probe(self.store)
        entry = self.store.get_entry(entry_id)
        sample = json.loads(entry["content"]["self_test"])
        self.assertEqual(
            sample,
            {
                "argv": ["sample.json"],
                "stdin": "",
                "expect_exit_code": 0,
                "expect_stdout_contains": '"a": 1',
                "files": {"sample.json": '{"b": 2, "a": 1}'},
            },
        )

    def test_probe_rejects_unknown_self_test_keys(self) -> None:
        with self.assertRaises(ContractError) as ctx:
            propose_probe(
                self.store,
                self_test={"argv": [], "bogus_key": 1},
            )
        self.assertEqual(ctx.exception.error_code, "self_test_key_unknown")

    def test_probe_rejects_unsafe_sample_file_names(self) -> None:
        with self.assertRaises(ContractError) as ctx:
            propose_probe(
                self.store,
                self_test={"files": {"../escape.txt": "x"}},
            )
        self.assertEqual(ctx.exception.error_code, "self_test_file_key_unsafe")

    def test_attachment_paths_reject_roots_drives_and_traversal(self) -> None:
        for filename in (
            "",
            "/abs/path.json",
            r"\rooted\path.json",
            r"C:\abs\path.json",
            "C:relative.json",
            r"\\server\share\path.json",
            "../escape.json",
            r"..\escape.json",
        ):
            with self.subTest(filename=filename):
                with self.assertRaises(ContractError) as sample_error:
                    parse_self_test({"files": {filename: "{}"}})
                self.assertEqual(
                    sample_error.exception.error_code, "self_test_file_key_unsafe"
                )
                with self.assertRaises(ContractError) as repro_error:
                    parse_repro_data({filename: "{}"})
                self.assertEqual(
                    repro_error.exception.error_code, "repro_data_key_unsafe"
                )
        for filename in ("sample.json", "nested/sample.json", r"nested\sample.json"):
            with self.subTest(filename=filename):
                files = {filename: "{}"}
                self.assertEqual(
                    json.loads(parse_self_test({"files": files}))["files"], files
                )
                self.assertEqual(json.loads(parse_repro_data(files)), files)

    def test_probe_rejects_broken_script(self) -> None:
        with self.assertRaises(ContractError) as ctx:
            propose_probe(self.store, script="def broken(:\n")
        self.assertEqual(ctx.exception.error_code, "script_compile_failed")

    def test_benchmark_fingerprint_is_recomputed(self) -> None:
        entry_id = propose_bench(self.store, fingerprint="deadbeef")
        content = self.store.get_entry(entry_id)["content"]
        self.assertEqual(
            content["fingerprint"], suite_fingerprint(parse_suite(SUITE_DEF))
        )
        self.assertNotEqual(content["fingerprint"], "deadbeef")

    def test_entry_ids_accept_new_types(self) -> None:
        for entry_type in ("verifier_probe", "benchmark_suite"):
            entry = {
                "id": f"kb_{entry_type}_unit_001",
                "type": entry_type,
                "title": "t",
                "content": {}
                if entry_type == "x"
                else (
                    {"purpose": "p", "script": "pass\n", "self_test": "{}"}
                    if entry_type == "verifier_probe"
                    else {"purpose": "p", "suite": "{}"}
                ),
                "source_type": "derived",
                "source_ref": "test",
                "confidence": "high",
                "status": "candidate",
                "valid_range": "",
                "related_ids": [],
                "provenance": {},
                "version": 1,
                "created_at": "2026-01-01T00:00:00+00:00",
                "updated_at": "2026-01-01T00:00:00+00:00",
                "created_by": "tester",
            }
            validate_entry(entry)

    def test_counterexample_keeps_m2_shape(self) -> None:
        """An M2-era counterexample (no repro fields) still validates."""

        result = propose(
            self.store,
            entry_type="counterexample",
            title="m2 counterexample",
            content={"statement": "old claim fails", "run_id": "run-0"},
            source_type="historical_run",
            source_ref="run-0",
            confidence="medium",
            agent="tester",
        )
        content = result["entry"]["content"]
        self.assertEqual(content["statement"], "old claim fails")
        self.assertNotIn("repro_script", content)
        self.assertNotIn("repro_data", content)

    def test_counterexample_validates_repro_attachments(self) -> None:
        with self.assertRaises(ContractError) as ctx:
            propose(
                self.store,
                entry_type="counterexample",
                title="bad repro data",
                content={
                    "statement": "s",
                    "run_id": "run-0",
                    "repro_script": "pass\n",
                    "repro_data": {"/abs/path.json": "{}"},
                },
                source_type="historical_run",
                source_ref="run-0",
                confidence="medium",
                agent="tester",
            )
        self.assertEqual(ctx.exception.error_code, "repro_data_key_unsafe")


class SandboxExecutionTests(unittest.TestCase):
    """Execution runs in a disposable sandbox and returns typed errors."""

    def setUp(self) -> None:
        self._tmp = tempfile.mkdtemp(prefix="kb-exec-run-")
        self.store = make_store(self._tmp)
        self.probe_id = propose_probe(self.store)
        self.bench_id = propose_bench(self.store)
        self.addCleanup(lambda: shutil.rmtree(self._tmp, ignore_errors=True))

    def test_probe_self_test_passes(self) -> None:
        result = run_probe_self_test(
            self.store, self.probe_id, agent="tester", run_id="run-1"
        )
        self.assertEqual(result["self_test"], "pass")
        self.assertTrue(result["execution_is_usage_not_reproduction"])

    def test_probe_self_test_fails_on_regression(self) -> None:
        entry_id = propose_probe(
            self.store,
            self_test={
                "argv": ["sample.json"],
                "files": {"sample.json": '{"b": 2, "a": 1}'},
                "expect_exit_code": 3,
            },
        )
        result = run_probe_self_test(self.store, entry_id)
        self.assertEqual(result["self_test"], "fail")

    def test_probe_run_copies_inputs_and_preserves_originals(self) -> None:
        workspace = Path(self._tmp) / "task"
        workspace.mkdir()
        source = workspace / "input.json"
        source.write_text('{"y": 2, "z": 3}', encoding="utf-8")
        result = run_verifier_probe(
            self.store,
            self.probe_id,
            argv=["input.json"],
            input_paths=["input.json"],
            workspace_root=workspace,
            agent="tester",
            run_id="run-1",
        )
        self.assertEqual(result["status"], "ok")
        self.assertIn('"y": 2', result["stdout"])
        self.assertTrue(result["original_inputs_unchanged"])
        self.assertEqual(source.read_text(encoding="utf-8"), '{"y": 2, "z": 3}')
        # 12+MB dirs are not the norm; the guarantee is per-listed-file copies.
        self.assertEqual(result["copied_inputs"], ["input.json"])

    def test_probe_run_error_returns(self) -> None:
        workspace = Path(self._tmp) / "task"
        workspace.mkdir()
        cases = [
            (
                {"input_paths": ["x.json"]},
                "workspace_not_bound",
            ),
            (
                {"input_paths": ["../escape.json"], "workspace_root": workspace},
                "input_path_unsafe",
            ),
            (
                {"input_paths": ["missing.json"], "workspace_root": workspace},
                "input_path_unavailable",
            ),
        ]
        for kwargs, code in cases:
            with self.assertRaises(ContractError) as ctx:
                run_verifier_probe(self.store, self.probe_id, **kwargs)
            self.assertEqual(ctx.exception.error_code, code)
        with self.assertRaises(ContractError) as ctx:
            run_verifier_probe(self.store, "kb_verifier_probe_none_999", argv=[])
        self.assertEqual(ctx.exception.error_code, "entry_not_found")
        with self.assertRaises(ContractError) as ctx:
            run_verifier_probe(self.store, self.bench_id, argv=[])
        self.assertEqual(ctx.exception.error_code, "entry_type_not_verifier_probe")

    def test_benchmark_run_executes_frozen_suite(self) -> None:
        result = run_benchmark_suite(
            self.store, self.bench_id, agent="tester", run_id="run-1"
        )
        self.assertEqual(result["status"], "ok")
        self.assertEqual(
            json.loads(result["stdout"]),
            {"tp": 1, "fn": 1, "fp": 1, "tn": 1},
        )
        self.assertTrue(result["execution_is_usage_not_reproduction"])

    def test_benchmark_run_refuses_tampered_fingerprint(self) -> None:
        entry = dict(self.store.get_entry(self.bench_id))
        content = dict(entry["content"])
        content["fingerprint"] = "0" * 64
        entry["content"] = content
        self.store.update_entry(entry, changed_by="tamper", reason="tamper")
        with self.assertRaises(ContractError) as ctx:
            run_benchmark_suite(self.store, self.bench_id)
        self.assertEqual(ctx.exception.error_code, "benchmark_fingerprint_mismatch")

    def test_benchmark_without_script_is_documentation_only(self) -> None:
        entry_id = propose_bench(self.store, script="")
        with self.assertRaises(ContractError) as ctx:
            run_benchmark_suite(self.store, entry_id)
        self.assertEqual(ctx.exception.error_code, "benchmark_suite_not_executable")

    def test_retired_entries_refuse_execution(self) -> None:
        deprecate(self.store, self.bench_id, reason="retired", agent="tester")
        with self.assertRaises(ContractError) as ctx:
            run_benchmark_suite(self.store, self.bench_id)
        self.assertEqual(ctx.exception.error_code, "entry_retired_not_executable")
        deprecate(self.store, self.probe_id, reason="retired", agent="tester")
        with self.assertRaises(ContractError) as ctx:
            run_probe_self_test(self.store, self.probe_id)
        self.assertEqual(ctx.exception.error_code, "entry_retired_not_executable")

    def test_grounding_blocked_entries_refuse_execution(self) -> None:
        entry_id = propose_probe(self.store)
        # Simulate the store's legacy-grounding migration marking the entry.
        entry = dict(self.store.get_entry(entry_id))
        provenance = dict(entry["provenance"])
        provenance["grounding_blocked"] = True
        entry["provenance"] = provenance
        self.store.update_entry(entry, changed_by="tester", reason="grounding")
        with self.assertRaises(ContractError) as ctx:
            run_probe_self_test(self.store, entry_id)
        self.assertEqual(ctx.exception.error_code, "knowledge_entry_grounding_blocked")

    def test_execution_is_usage_not_reproduction(self) -> None:
        """Runs write provenance usage rows and no reproduction evidence."""

        run_probe_self_test(
            self.store, self.probe_id, agent="tester", run_id="usage-run"
        )
        run_benchmark_suite(self.store, self.bench_id, agent="tester", run_id="usage-run")
        rows = self.store.provenance_for_run("usage-run")
        purposes = {row["purpose"] for row in rows}
        self.assertEqual(
            purposes, {"verifier_probe_self_test", "benchmark_suite_run"}
        )
        self.assertEqual(
            self.store.list_reproduction_evidence(self.probe_id), []
        )
        self.assertEqual(
            self.store.list_reproduction_evidence(self.bench_id), []
        )


class CounterexampleReproTests(unittest.TestCase):
    """Counterexamples can attach a minimal repro script and data slice."""

    def setUp(self) -> None:
        self._tmp = tempfile.mkdtemp(prefix="kb-exec-repro-")
        self.store = make_store(self._tmp)
        self.addCleanup(lambda: shutil.rmtree(self._tmp, ignore_errors=True))

    def _propose_ce(self, **content_extra) -> str:
        content = {
            "statement": "claim fails on the stored slice",
            "run_id": "run-0",
            "repro_script": (
                "import json\n"
                "from pathlib import Path\n"
                "data = json.loads(Path('slice.json').read_text())\n"
                "assert data['mode'] == 'failing'\n"
            ),
        }
        content.update(content_extra)
        result = propose(
            self.store,
            entry_type="counterexample",
            title="repro counterexample",
            content=content,
            source_type="historical_run",
            source_ref="run-0",
            confidence="high",
            agent="tester",
        )
        return result["entry"]["id"]

    def test_repro_check_reports_reproduced(self) -> None:
        entry_id = self._propose_ce(
            repro_data={"slice.json": '{"mode": "failing"}'}
        )
        result = check_counterexample(
            self.store, entry_id, agent="tester", run_id="run-1"
        )
        self.assertEqual(result["quick_check"], "reproduced")
        self.assertIs(result["reproduced"], True)

    def test_repro_check_reports_not_reproduced(self) -> None:
        entry_id = self._propose_ce(
            repro_data={"slice.json": '{"mode": "other"}'}
        )
        result = check_counterexample(self.store, entry_id)
        self.assertEqual(result["quick_check"], "not_reproduced")
        self.assertIs(result["reproduced"], False)

    def test_repro_check_without_attachment_errors(self) -> None:
        result = propose(
            self.store,
            entry_type="counterexample",
            title="bare",
            content={"statement": "s", "run_id": "run-0"},
            source_type="historical_run",
            source_ref="run-0",
            confidence="medium",
            agent="tester",
        )
        entry_id = result["entry"]["id"]
        with self.assertRaises(ContractError) as ctx:
            check_counterexample(self.store, entry_id)
        self.assertEqual(ctx.exception.error_code, "counterexample_no_repro_attached")

    def test_corrupt_repro_data_errors(self) -> None:
        entry_id = self._propose_ce(
            repro_data={"slice.json": '{"mode": "failing"}'}
        )
        # Corrupt the stored slice outside the contract path (hand-edit).
        entry = dict(self.store.get_entry(entry_id))
        content = dict(entry["content"])
        content["repro_data"] = "{not json"
        entry["content"] = content
        self.store.update_entry(entry, changed_by="tamper", reason="tamper")
        with self.assertRaises(ContractError) as ctx:
            check_counterexample(self.store, entry_id)
        self.assertEqual(ctx.exception.error_code, "repro_data_unreadable")


class CaliberChangeTests(unittest.TestCase):
    """口径变更双记账：改尺子必须换指纹，改方法必须冻结尺子。"""

    def setUp(self) -> None:
        self._tmp = tempfile.mkdtemp(prefix="kb-exec-caliber-")
        self.store = make_store(self._tmp)
        self.bench_id = propose_bench(self.store)
        self.addCleanup(lambda: shutil.rmtree(self._tmp, ignore_errors=True))

    def test_measure_issues_new_fingerprint(self) -> None:
        new_suite = {
            **SUITE_DEF,
            "cases": SUITE_DEF["cases"] + [{"date": "d5", "flare_m1_next_day": True, "baseline_predicts_m1": True}],
        }
        before = self.store.get_entry(self.bench_id)["content"]["fingerprint"]
        result = record_caliber_change(
            self.store,
            self.bench_id,
            change_kind="measure",
            reason="extend cases",
            new_suite=new_suite,
            changed_by="tester",
            run_id="run-1",
        )
        after = self.store.get_entry(self.bench_id)["content"]["fingerprint"]
        self.assertNotEqual(result["new_fingerprint"], result["old_fingerprint"])
        self.assertEqual(result["old_fingerprint"], before)
        self.assertEqual(after, result["new_fingerprint"])

    def test_method_keeps_fingerprint(self) -> None:
        result = record_caliber_change(
            self.store,
            self.bench_id,
            change_kind="method",
            reason="same ruler, faster script",
            new_suite=SUITE_DEF,
            new_script=BENCH_SCRIPT + "# tuned\n",
            changed_by="tester",
        )
        self.assertEqual(result["new_fingerprint"], result["old_fingerprint"])

    def test_measure_requires_new_fingerprint(self) -> None:
        with self.assertRaises(ContractError) as ctx:
            record_caliber_change(
                self.store,
                self.bench_id,
                change_kind="measure",
                reason="no-op",
                new_suite=SUITE_DEF,
            )
        self.assertEqual(
            ctx.exception.error_code, "caliber_measure_requires_new_fingerprint"
        )

    def test_method_requires_unchanged_suite(self) -> None:
        with self.assertRaises(ContractError) as ctx:
            record_caliber_change(
                self.store,
                self.bench_id,
                change_kind="method",
                reason="sneaky ruler change",
                new_suite={**SUITE_DEF, "cases": []},
            )
        self.assertEqual(
            ctx.exception.error_code, "caliber_method_requires_unchanged_suite"
        )

    def test_unknown_kind_and_missing_reason_rejected(self) -> None:
        with self.assertRaises(ContractError) as ctx:
            record_caliber_change(
                self.store,
                self.bench_id,
                change_kind="both",
                reason="x",
                new_suite=SUITE_DEF,
            )
        self.assertEqual(ctx.exception.error_code, "unknown_caliber_change_kind")
        with self.assertRaises(ContractError) as ctx:
            record_caliber_change(
                self.store,
                self.bench_id,
                change_kind="measure",
                reason="  ",
                new_suite=SUITE_DEF,
            )
        self.assertEqual(ctx.exception.error_code, "caliber_reason_missing")

    def test_caliber_log_double_books_old_and_new(self) -> None:
        new_suite = {**SUITE_DEF, "metric": "heidke_skill_score_v2"}
        record_caliber_change(
            self.store,
            self.bench_id,
            change_kind="measure",
            reason="rename metric",
            new_suite=new_suite,
            changed_by="tester",
        )
        record_caliber_change(
            self.store,
            self.bench_id,
            change_kind="method",
            reason="faster script",
            new_suite=new_suite,
            new_script=BENCH_SCRIPT,
            changed_by="tester",
        )
        log = caliber_log(self.store, self.bench_id)
        self.assertEqual(len(log["changes"]), 2)
        first, second = log["changes"]
        self.assertEqual(first["change_kind"], "measure")
        self.assertEqual(second["change_kind"], "method")
        for change in (first, second):
            self.assertIn("old_suite", change)
            self.assertIn("new_suite", change)
            self.assertIn("old_fingerprint", change)
            self.assertIn("new_fingerprint", change)
            self.assertTrue(change["reason"])
        self.assertEqual(
            json.loads(first["old_suite"])["metric"], "heidke_skill_score"
        )
        self.assertEqual(
            json.loads(first["new_suite"])["metric"], "heidke_skill_score_v2"
        )

    def test_caliber_log_failure_rolls_back_entry_and_version(self) -> None:
        before = self.store.get_entry(self.bench_id)
        self.store._conn.execute(
            "CREATE TRIGGER reject_log BEFORE INSERT ON entry_caliber_changes "
            "BEGIN SELECT RAISE(ABORT, 'test failure'); END"
        )
        with self.assertRaises(ContractError):
            record_caliber_change(
                self.store, self.bench_id, change_kind="method",
                reason="new implementation", new_script="print(42)", new_suite=SUITE_DEF,
            )
        self.assertEqual(self.store.get_entry(self.bench_id), before)
        self.assertIsNone(self.store.get_version(self.bench_id, before["version"] + 1))
        self.assertEqual(self.store.list_caliber_changes(self.bench_id), [])

    def test_import_refuses_unlogged_script_change(self) -> None:
        exported = Path(self.store.export_dir) / "benchmark_suite" / f"{self.bench_id}.md"
        path = Path(self._tmp) / "changed.md"
        path.write_text(exported.read_text(encoding="utf-8").replace("import json", "import json as json"), encoding="utf-8")
        result = kb_service.import_markdown(self.store, path)
        self.assertEqual(result["errors"][0]["error_code"], "benchmark_suite_requires_caliber_change")

    def test_import_refuses_direct_suite_rewrite(self) -> None:
        exported = (
            Path(self.store.export_dir)
            / "benchmark_suite"
            / f"{self.bench_id}.md"
        )
        tampered = exported.read_text(encoding="utf-8").replace(
            '"days":4', '"days":9'
        )
        tampered_path = Path(self._tmp) / "tampered.md"
        tampered_path.write_text(tampered, encoding="utf-8")
        result = kb_service.import_markdown(self.store, tampered_path)
        self.assertEqual(result["status"], "partial")
        self.assertEqual(
            result["errors"][0]["error_code"],
            "benchmark_suite_requires_caliber_change",
        )
        # The stored caliber is untouched by the refused import.
        self.assertEqual(
            self.store.get_entry(self.bench_id)["content"]["fingerprint"],
            suite_fingerprint(parse_suite(SUITE_DEF)),
        )


class OldStoreMigrationTests(unittest.TestCase):
    """An M2-era database gains the caliber table on reopen, data intact."""

    def test_old_db_gains_caliber_table(self) -> None:
        tmp = tempfile.mkdtemp(prefix="kb-exec-migrate-")
        self.addCleanup(lambda: shutil.rmtree(tmp, ignore_errors=True))
        db_path = Path(tmp) / "k.db"
        store = KnowledgeStore(db_path=db_path, export_dir=Path(tmp) / "export")
        result = propose(
            store,
            entry_type="concept",
            title="old concept",
            content={"definition": "still valid"},
            source_type="textbook",
            source_ref="book",
            confidence="high",
            agent="tester",
        )
        entry_id = result["entry"]["id"]
        # Simulate the M2 schema: drop what M3 adds.
        store._conn.execute("DROP TABLE entry_caliber_changes")
        store._conn.commit()
        store.close()

        reopened = KnowledgeStore(db_path=db_path, export_dir=Path(tmp) / "export")
        self.assertEqual(reopened.list_caliber_changes(entry_id), [])
        bench_id = propose_bench(reopened)
        record_caliber_change(
            reopened,
            bench_id,
            change_kind="measure",
            reason="first rebook on migrated store",
            new_suite={**SUITE_DEF, "cases": []},
            changed_by="tester",
        )
        self.assertEqual(len(reopened.list_caliber_changes(bench_id)), 1)
        self.assertEqual(
            reopened.get_entry(entry_id)["content"]["definition"], "still valid"
        )


class ConcurrencyTests(unittest.TestCase):
    """Propose and execution share one store across worker threads."""

    def test_concurrent_propose_and_execute(self) -> None:
        tmp = tempfile.mkdtemp(prefix="kb-exec-conc-")
        self.addCleanup(lambda: shutil.rmtree(tmp, ignore_errors=True))
        store = make_store(tmp)
        probe_id = propose_probe(store)
        bench_id = propose_bench(store)
        errors: list[str] = []

        def writer(n: int) -> None:
            try:
                for i in range(3):
                    propose_probe(store)
            except Exception as exc:  # noqa: BLE001
                errors.append(f"writer{n}: {exc}")

        def reader(n: int) -> None:
            try:
                for _ in range(3):
                    run_probe_self_test(
                        store, probe_id, agent=f"r{n}", run_id="run-1"
                    )
                    caliber_log(store, bench_id)
            except Exception as exc:  # noqa: BLE001
                errors.append(f"reader{n}: {exc}")

        threads = [threading.Thread(target=writer, args=(i,)) for i in range(3)]
        threads += [threading.Thread(target=reader, args=(i,)) for i in range(3)]
        for t in threads:
            t.start()
        for t in threads:
            t.join()
        self.assertEqual(errors, [])


class ToolLayerTests(unittest.TestCase):
    """LangChain tools execute the objects and stay inside permission bounds."""

    def setUp(self) -> None:
        self._tmp = tempfile.mkdtemp(prefix="kb-exec-tools-")
        self._old_env = {
            key: os.environ.get(key)
            for key in ("JW_DATA_DIR", "JW_KB_EXPORT_DIR", "JW_KB_AUTO_SEED")
        }
        os.environ["JW_DATA_DIR"] = self._tmp
        os.environ["JW_KB_EXPORT_DIR"] = str(Path(self._tmp) / "export")
        os.environ["JW_KB_AUTO_SEED"] = "0"
        self._kb = __import__("jw.tools.knowledge_base", fromlist=["x"])
        self._kb._STORE = None
        self.addCleanup(self._restore)

    def _restore(self) -> None:
        self._kb._STORE = None
        for key, value in self._old_env.items():
            if value is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = value
        shutil.rmtree(self._tmp, ignore_errors=True)

    def _invoke(self, tool, payload):
        return json.loads(tool.invoke(payload))

    def test_probe_tools_execute_and_type_check(self) -> None:
        proposed = self._invoke(
            self._kb.kb_propose,
            {
                "type": "verifier_probe",
                "title": "tool probe",
                "content": PROBE_CONTENT,
                "source_type": "derived",
                "source_ref": "test",
                "confidence": "high",
            },
        )
        entry_id = proposed["entry"]["id"]
        result = self._invoke(
            self._kb.kb_probe_self_test,
            {"entry_id": entry_id, "run_id": "run-9"},
        )
        self.assertEqual(result["self_test"], "pass")
        rows = self._kb._get_store().provenance_for_run("run-9")
        self.assertEqual(
            {row["purpose"] for row in rows}, {"verifier_probe_self_test"}
        )
        error = self._invoke(
            self._kb.kb_probe_run, {"entry_id": entry_id, "input_paths": ["x"]}
        )
        self.assertEqual(error["status"], "error")
        self.assertEqual(error["error_code"], "workspace_not_bound")

    def test_benchmark_and_caliber_tools_roundtrip(self) -> None:
        proposed = self._invoke(
            self._kb.kb_propose,
            {
                "type": "benchmark_suite",
                "title": "tool suite",
                "content": {
                    "purpose": "hss",
                    "suite": SUITE_DEF,
                    "script": BENCH_SCRIPT,
                },
                "source_type": "derived",
                "source_ref": "test",
                "confidence": "high",
            },
        )
        entry_id = proposed["entry"]["id"]
        run = self._invoke(self._kb.kb_benchmark_run, {"entry_id": entry_id})
        self.assertEqual(run["status"], "ok")
        self.assertIn("tp", run["stdout"])
        changed = self._invoke(
            self._kb.kb_caliber_change,
            {
                "entry_id": entry_id,
                "change_kind": "method",
                "reason": "tool-layer rebook",
                "new_suite": SUITE_DEF,
                "new_script": BENCH_SCRIPT,
            },
        )
        self.assertEqual(changed["change_kind"], "method")
        log = self._invoke(self._kb.kb_caliber_log, {"entry_id": entry_id})
        self.assertEqual(len(log["changes"]), 1)
        rejected = self._invoke(
            self._kb.kb_caliber_change,
            {
                "entry_id": entry_id,
                "change_kind": "measure",
                "reason": "no-op",
                "new_suite": SUITE_DEF,
            },
        )
        self.assertEqual(rejected["status"], "error")
        self.assertEqual(
            rejected["error_code"], "caliber_measure_requires_new_fingerprint"
        )

    def test_repro_check_tool_reports_outcome(self) -> None:
        proposed = self._invoke(
            self._kb.kb_propose,
            {
                "type": "counterexample",
                "title": "tool repro",
                "content": {
                    "statement": "s",
                    "run_id": "run-0",
                    "repro_script": "print('boom')\n",
                },
                "source_type": "historical_run",
                "source_ref": "run-0",
                "confidence": "high",
            },
        )
        result = self._invoke(
            self._kb.kb_repro_check, {"entry_id": proposed["entry"]["id"]}
        )
        self.assertEqual(result["quick_check"], "reproduced")
        self.assertIs(result["reproduced"], True)

    def test_execution_ledger_receipt_writes_only_with_workspace(self) -> None:
        runs_root = Path(self._tmp) / "runs"
        workspace = runs_root / "t1"
        workspace.mkdir(parents=True)
        self._kb._record_execution_event(
            workspace, "kb_probe_run", entry_id="e1", status="ok"
        )
        ledger = runs_root.parent / "shared" / "ledger.jsonl"
        self.assertTrue(ledger.is_file())
        entry = json.loads(ledger.read_text(encoding="utf-8").strip())
        self.assertEqual(entry["event"], "kb_probe_run")
        self.assertEqual(entry["entry_id"], "e1")
        # Unbound calls never touch any shared directory.
        self._kb._record_execution_event(None, "kb_probe_run", entry_id="e2")
        lines = ledger.read_text(encoding="utf-8").strip().splitlines()
        self.assertEqual(len(lines), 1)

    def test_critic_bundle_is_execution_only(self) -> None:
        """critic gets execution tools but no propose/caliber write path."""

        from jw.codex_runtime.mcp_bridge import _load_native_subagent_spec

        spec = _load_native_subagent_spec("critic-agent")
        self.assertIsNotNone(spec)
        tools = {getattr(t, "name", str(t)) for t in spec["tools"]}
        self.assertTrue(spec.get("_restrict_tools"))
        for allowed in (
            "kb_probe_run",
            "kb_probe_self_test",
            "kb_benchmark_run",
            "kb_repro_check",
            "kb_caliber_log",
        ):
            self.assertIn(allowed, tools)
        for forbidden in ("kb_propose", "kb_promote", "kb_caliber_change"):
            self.assertNotIn(forbidden, tools)


if __name__ == "__main__":  # pragma: no cover
    unittest.main()
