#!/usr/bin/env python3
"""Synthetic fixture tests for Cryptaf QA report generation and CI gate logic."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
import openpyxl

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "scripts"))
sys.path.insert(0, str(REPO_ROOT / "qa" / "ci"))

import generate_qa_workbook as gqw  # noqa: E402
import compile_report as cr  # noqa: E402


def _ndjson(events: list[dict]) -> str:
    return "\n".join(json.dumps(e) for e in events) + "\n"


def _valid_flutter_ndjson() -> str:
    return _ndjson([
        {"type": "testStart", "test": {"id": 1, "name": "loading test/crypto_test.dart", "url": "file:///test/crypto_test.dart"}},
        {"type": "testDone", "testID": 1, "result": "success", "hidden": True, "skipped": False, "time": 10},
        {"type": "testStart", "test": {"id": 2, "name": "AES-GCM roundtrip", "url": "file:///test/crypto_test.dart"}},
        {"type": "testDone", "testID": 2, "result": "success", "hidden": False, "skipped": False, "time": 25},
        {"type": "done", "success": True, "time": 40},
    ])


def _valid_jest_json(suite_name: str, status: str = "passed") -> str:
    return json.dumps({
        "success": status == "passed",
        "numRuntimeErrorTestSuites": 0,
        "testResults": [
            {
                "name": f"/repo/test/{suite_name}",
                "status": "passed" if status == "passed" else "failed",
                "assertionResults": [
                    {
                        "fullName": f"{suite_name} case 1",
                        "title": "case 1",
                        "status": status,
                        "duration": 12,
                    }
                ],
            }
        ],
    })


class TestQAReportingFixtures(unittest.TestCase):
    def _setup_valid_dir(self, tmp: Path) -> Path:
        qa_dir = tmp / "qa_artifacts"
        qa_dir.mkdir(parents=True, exist_ok=True)
        (qa_dir / "flutter_test_results.json").write_text(_valid_flutter_ndjson(), encoding="utf-8")
        (qa_dir / "firestore_rules_results.json").write_text(_valid_jest_json("firestore_rules.test.js"), encoding="utf-8")
        (qa_dir / "emergency_script_results.json").write_text(_valid_jest_json("check-emergency-status.test.js"), encoding="utf-8")
        meta = {
            "commit_sha": "1e43de7f1eb512ca8d67d7862c450f6ca8194556",
            "branch": "v2/qa-hardening",
            "exit_codes": {"flutter_tests": 0, "firestore_rules": 0, "emergency_script": 0},
            "expected_suites": {
                "flutter_tests": ["crypto_test.dart"],
                "firestore_rules": ["firestore_rules.test.js"],
                "emergency_script": ["check-emergency-status.test.js"],
            },
        }
        (qa_dir / "qa_run_meta.json").write_text(json.dumps(meta), encoding="utf-8")
        return qa_dir

    def test_1_completely_successful_execution(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            out_xlsx = qa_dir / "out.xlsx"
            rc, info = gqw.generate_report(qa_dir, out_xlsx, lcov_path=Path(td) / "missing.info", sec_path=Path(td) / "missing.md")
            self.assertEqual(rc, 0)
            self.assertEqual(info["overall_gate"], "PASS")
            self.assertEqual(info["grand_counts"]["PASS"], 3)
            wb = openpyxl.load_workbook(out_xlsx)
            self.assertEqual(wb["Executive Summary"].cell(15, 10).value, "PASS")

    def test_2_assertion_failure(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            (qa_dir / "flutter_test_results.json").write_text(
                _ndjson([
                    {"type": "testStart", "test": {"id": 2, "name": "failing test", "url": "file:///test/crypto_test.dart"}},
                    {"type": "testDone", "testID": 2, "result": "failure", "hidden": False, "skipped": False, "time": 20},
                    {"type": "done", "success": False, "time": 30},
                ]),
                encoding="utf-8",
            )
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 1)
            self.assertEqual(info["overall_gate"], "FAIL")
            self.assertEqual(info["suites"]["Flutter Tests"]["FAIL"], 1)

    def test_3_dart_compilation_failure_loading_test(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            (qa_dir / "flutter_test_results.json").write_text(
                _ndjson([
                    {"type": "testStart", "test": {"id": 1, "name": "loading test/crypto_test.dart", "url": "file:///test/crypto_test.dart"}},
                    {"type": "error", "testID": 1, "error": "Error: Compilation failed"},
                    {"type": "testDone", "testID": 1, "result": "error", "hidden": True, "skipped": False, "time": 5},
                    {"type": "done", "success": False, "time": 10},
                ]),
                encoding="utf-8",
            )
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 1)
            self.assertEqual(info["overall_gate"], "FAIL")
            self.assertGreaterEqual(info["suites"]["Flutter Tests"]["ERROR"], 1)

    def test_4_jest_suite_loading_failure(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            (qa_dir / "firestore_rules_results.json").write_text(
                json.dumps({
                    "success": False,
                    "numRuntimeErrorTestSuites": 1,
                    "testResults": [
                        {
                            "name": "/repo/test/firestore_rules.test.js",
                            "status": "failed",
                            "message": "SyntaxError: Unexpected token",
                            "assertionResults": [],
                        }
                    ],
                }),
                encoding="utf-8",
            )
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 1)
            self.assertEqual(info["suites"]["Firestore Rules Tests"]["ERROR"], 1)

    def test_5_malformed_report(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            (qa_dir / "flutter_test_results.json").write_text("{not valid json\n", encoding="utf-8")
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 1)
            self.assertGreaterEqual(info["suites"]["Flutter Tests"]["ERROR"], 1)

    def test_6_empty_report(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            (qa_dir / "emergency_script_results.json").write_text("", encoding="utf-8")
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 1)
            self.assertEqual(info["suites"]["Emergency Script Tests"]["ERROR"], 1)

    def test_7_missing_completion_event(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            (qa_dir / "flutter_test_results.json").write_text(
                _ndjson([
                    {"type": "testStart", "test": {"id": 2, "name": "AES-GCM roundtrip", "url": "file:///test/crypto_test.dart"}},
                    {"type": "testDone", "testID": 2, "result": "success", "hidden": False, "skipped": False, "time": 25},
                ]),
                encoding="utf-8",
            )
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 1)
            self.assertGreaterEqual(info["suites"]["Flutter Tests"]["ERROR"], 1)

    def test_8_interrupted_execution_nonzero_exit(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            meta = json.loads((qa_dir / "qa_run_meta.json").read_text(encoding="utf-8"))
            meta["exit_codes"]["flutter_tests"] = 137
            (qa_dir / "qa_run_meta.json").write_text(json.dumps(meta), encoding="utf-8")
            (qa_dir / "flutter_test_results.json").unlink()
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 1)
            self.assertEqual(info["suites"]["Flutter Tests"]["ERROR"], 1)

    def test_9_unexpectedly_skipped_mandatory_suite(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            meta = json.loads((qa_dir / "qa_run_meta.json").read_text(encoding="utf-8"))
            meta["expected_suites"]["flutter_tests"].append("totp_test.dart")
            (qa_dir / "qa_run_meta.json").write_text(json.dumps(meta), encoding="utf-8")
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 1)
            self.assertEqual(info["suites"]["Flutter Tests"]["NOT RUN"], 1)

    def test_compile_report_missing_artifact_fails_gate(self):
        with tempfile.TemporaryDirectory() as td:
            art_dir = Path(td) / "artifacts"
            art_dir.mkdir()
            out_xlsx = Path(td) / "master.xlsx"
            old_argv = sys.argv
            try:
                sys.argv = ["compile_report.py", str(art_dir), str(out_xlsx)]
                rc = cr.main()
            finally:
                sys.argv = old_argv
            self.assertEqual(rc, 1)
            self.assertTrue(out_xlsx.is_file())

    def test_10_widget_test_package_url_with_root_url_and_suite_id(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            (qa_dir / "flutter_test_results.json").write_text(
                _ndjson([
                    {"type": "suite", "suite": {"id": 422, "path": "test/widget_test.dart"}},
                    {"type": "testStart", "test": {"id": 423, "name": "loading test/widget_test.dart", "suiteID": 422}},
                    {"type": "testDone", "testID": 423, "result": "success", "hidden": True, "skipped": False, "time": 10},
                    {
                        "type": "testStart",
                        "test": {
                            "id": 427,
                            "name": "GoldShimmerText renders correctly",
                            "suiteID": 422,
                            "url": "package:flutter_test/src/widget_tester.dart",
                            "root_url": "file:///home/runner/work/cryptaf/cryptaf/test/widget_test.dart",
                        },
                    },
                    {"type": "testDone", "testID": 427, "result": "success", "hidden": False, "skipped": False, "time": 25},
                    {"type": "done", "success": True, "time": 40},
                ]),
                encoding="utf-8",
            )
            meta = json.loads((qa_dir / "qa_run_meta.json").read_text(encoding="utf-8"))
            meta["expected_suites"]["flutter_tests"] = ["widget_test.dart"]
            (qa_dir / "qa_run_meta.json").write_text(json.dumps(meta), encoding="utf-8")
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 0)
            self.assertEqual(info["overall_gate"], "PASS")
            self.assertEqual(info["suites"]["Flutter Tests"]["NOT RUN"], 0)
            self.assertEqual(info["suites"]["Flutter Tests"]["PASS"], 1)

    def test_11_widget_test_root_url_fallback_without_suite_event(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            (qa_dir / "flutter_test_results.json").write_text(
                _ndjson([
                    {
                        "type": "testStart",
                        "test": {
                            "id": 427,
                            "name": "GoldShimmerText renders correctly",
                            "suiteID": 999,
                            "url": "package:flutter_test/src/widget_tester.dart",
                            "root_url": "file:///home/runner/work/cryptaf/cryptaf/test/widget_test.dart",
                        },
                    },
                    {"type": "testDone", "testID": 427, "result": "success", "hidden": False, "skipped": False, "time": 25},
                    {"type": "done", "success": True, "time": 40},
                ]),
                encoding="utf-8",
            )
            meta = json.loads((qa_dir / "qa_run_meta.json").read_text(encoding="utf-8"))
            meta["expected_suites"]["flutter_tests"] = ["widget_test.dart"]
            (qa_dir / "qa_run_meta.json").write_text(json.dumps(meta), encoding="utf-8")
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 0)
            self.assertEqual(info["suites"]["Flutter Tests"]["NOT RUN"], 0)

    def test_12_registered_suite_only_hidden_loading_no_actual_tests_fails(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            (qa_dir / "flutter_test_results.json").write_text(
                _ndjson([
                    {"type": "suite", "suite": {"id": 10, "path": "test/widget_test.dart"}},
                    {"type": "testStart", "test": {"id": 11, "name": "loading test/widget_test.dart", "suiteID": 10}},
                    {"type": "testDone", "testID": 11, "result": "success", "hidden": True, "skipped": False, "time": 10},
                    {"type": "done", "success": True, "time": 20},
                ]),
                encoding="utf-8",
            )
            meta = json.loads((qa_dir / "qa_run_meta.json").read_text(encoding="utf-8"))
            meta["expected_suites"]["flutter_tests"] = ["widget_test.dart"]
            (qa_dir / "qa_run_meta.json").write_text(json.dumps(meta), encoding="utf-8")
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 1)
            self.assertEqual(info["overall_gate"], "FAIL")

    def test_13_unknown_or_malformed_suite_identifier_fails_expected_gate(self):
        with tempfile.TemporaryDirectory() as td:
            qa_dir = self._setup_valid_dir(Path(td))
            (qa_dir / "flutter_test_results.json").write_text(
                _ndjson([
                    {"type": "suite", "suite": {"id": None, "path": ""}},
                    {"type": "testStart", "test": {"id": 50, "name": "orphan test", "suiteID": None, "url": "package:flutter_test/src/widget_tester.dart", "root_url": ""}},
                    {"type": "testDone", "testID": 50, "result": "success", "hidden": False, "skipped": False, "time": 10},
                    {"type": "done", "success": True, "time": 20},
                ]),
                encoding="utf-8",
            )
            meta = json.loads((qa_dir / "qa_run_meta.json").read_text(encoding="utf-8"))
            meta["expected_suites"]["flutter_tests"] = ["widget_test.dart"]
            (qa_dir / "qa_run_meta.json").write_text(json.dumps(meta), encoding="utf-8")
            rc, info = gqw.generate_report(qa_dir, qa_dir / "out.xlsx", lcov_path=Path(td) / "m.info", sec_path=Path(td) / "m.md")
            self.assertEqual(rc, 1)
            self.assertEqual(info["suites"]["Flutter Tests"]["NOT RUN"], 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
