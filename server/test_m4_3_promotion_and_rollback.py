from __future__ import annotations

import copy
import contextlib
import io
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path

from pipeline.evolution.regression_gate_runner import (
    evaluate_anti_regression_suite, record_bundle_regression_run,
)
from pipeline.evolution.promote_cli import (
    _cases, build_parser, cmd_deactivate_lesson, cmd_prepare_approval,
    issue_approval_token, main, run_sandbox_drill,
    verify_approval_token,
)
from server.agent_memory_store import AgentMemoryStore


class M43PromotionTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.memory = AgentMemoryStore(str(Path(temporary.name) / "memory.sqlite"))

    def test_anti_regression_catches_local_topic_drop_worst_case_and_template_collapse(self):
        baseline = evaluate_anti_regression_suite(_cases())["summary"]
        cases = copy.deepcopy(_cases(partial=True))
        cases[0]["diagnostic_score"] = 2.8
        result = evaluate_anti_regression_suite(cases, baseline)
        self.assertFalse(result["allPassed"])
        self.assertGreater(result["summary"]["meanDiagnosticScore"], 3.0)
        self.assertTrue({"per_grade_and_topic_floor", "worst_case_floor",
                         "creative_diversity_preserved"}.issubset(result["failedChecks"]))
        self.assertTrue(result["localRegressions"])
        bundle = self.memory.register_policy_bundle(
            "v1", prompt_version="p1", contract_version="c1", created_by="agent")
        saved = record_bundle_regression_run(self.memory, run_id="bad", suite_version="m4-3b",
                                             bundle_hash=bundle["bundle_hash"], evaluation=result)
        self.assertGreaterEqual(saved["failedCases"], 1)
        with self.assertRaises(sqlite3.IntegrityError):
            with sqlite3.connect(self.memory.db_path) as db:
                db.execute("""INSERT INTO policy_releases
                    (bundle_version, bundle_hash, release_kind, regression_run_id,
                     approved_by, reason, released_at)
                    VALUES (?, ?, 'promote', ?, ?, ?, ?)""",
                    ("v1", bundle["bundle_hash"], "bad", "Reviewer",
                     "trigger check", time.time()))
        with self.assertRaises((ValueError, sqlite3.IntegrityError)):
            self.memory.activate_policy_bundle("v1", approved_by="Reviewer",
                regression_run_id="bad", expected_bundle_hash=bundle["bundle_hash"])

    def test_approval_token_rejects_machine_expired_tampered_and_hash_mismatch(self):
        secret = b"test-secret"
        args = {"action": "activate-bundle", "target": "v1", "bundle_hash": "hash1",
                "regression_run_id": "run1", "approver": "Reviewer"}
        with self.assertRaises(PermissionError):
            issue_approval_token(secret, **{**args, "approver": "agent"})
        for person in ("a g e n t", "ａｇｅｎｔ", "a\u200bgent"):
            with self.subTest(person=person), self.assertRaises(PermissionError):
                issue_approval_token(secret, **{**args, "approver": person})
        for ttl in (True, 0, -1, 86401):
            with self.subTest(ttl=ttl), self.assertRaises(ValueError):
                issue_approval_token(secret, ttl_sec=ttl, **args)
        token = issue_approval_token(secret, now_ts=100, ttl_sec=10, **args)
        expected = {"expected_action": "activate-bundle", "expected_target": "v1",
                    "expected_bundle_hash": "hash1", "expected_regression_run_id": "run1",
                    "expected_approver": "Reviewer"}
        self.assertEqual(verify_approval_token(secret, token, now_ts=105, **expected)["target"], "v1")
        for changed_token, changed_expected, when in (
            (token, expected, 111),
            (token + "x", expected, 105),
            (token, {**expected, "expected_bundle_hash": "hash2"}, 105),
            (token, {**expected, "expected_action": "rollback-bundle"}, 105),
            (token, {**expected, "expected_approver": "agent"}, 105),
        ):
            with self.subTest(changed_expected=changed_expected, when=when):
                with self.assertRaises(PermissionError):
                    verify_approval_token(secret, changed_token, now_ts=when, **changed_expected)

    def test_missing_regression_evidence_and_dimensions_fail_closed(self):
        baseline = evaluate_anti_regression_suite(_cases())["summary"]
        scenarios = (
            ("deep", lambda cases: cases[0].update(g5_deep_passed=False), "gate_pass_non_regression"),
            ("redlines", lambda cases: cases[0].update(redlines=None), "zero_redlines"),
            ("tokens", lambda cases: cases[0].update(total_tokens=None), "speed_and_cost_within_budget"),
            ("latency", lambda cases: cases[0].update(latency_ms=float("nan")), "speed_and_cost_within_budget"),
            ("bool_cost", lambda cases: cases[0].update(total_tokens=True), "speed_and_cost_within_budget"),
            ("negative_cost", lambda cases: cases[0].update(latency_ms=-1), "speed_and_cost_within_budget"),
            ("missing_topic", lambda cases: cases.pop(0), "per_grade_and_topic_floor"),
        )
        for name, mutate, failed_check in scenarios:
            with self.subTest(name=name):
                cases = copy.deepcopy(_cases())
                mutate(cases)
                result = evaluate_anti_regression_suite(cases, baseline)
                self.assertIn(failed_check, result["failedChecks"])
                if name == "missing_topic":
                    self.assertTrue(any(item["key"] == "fractions" and item["current"] is None
                                        for item in result["localRegressions"]))

    def test_prepare_approval_rejects_explicit_hash_mismatch(self):
        bundle = self.memory.register_policy_bundle(
            "v1", prompt_version="p1", contract_version="c1", created_by="agent")
        evaluation = evaluate_anti_regression_suite(_cases())
        record_bundle_regression_run(self.memory, run_id="good", suite_version="m4-3b",
                                     bundle_hash=bundle["bundle_hash"], evaluation=evaluation)
        with self.assertRaisesRegex(ValueError, "BUNDLE_HASH_MISMATCH"):
            cmd_prepare_approval(self.memory, b"secret", action="activate-bundle",
                                 target="v1", approver="Reviewer", regression_run_id="good",
                                 bundle_hash="wrong")

    def test_deactivate_rejects_duplicate_bundle_hash_before_approval_or_insert(self):
        lesson_ids = [self.memory.record_agent_lesson(
            error_code="hard_to_understand", domain="数学", trigger_pattern=f"condition-{index}",
            root_cause="关系未展开", fix_strategy="逐步揭示数量关系", source_job_id=index,
            proposed_by="agent") for index in (1, 2)]
        evaluation = evaluate_anti_regression_suite(_cases())
        record_bundle_regression_run(self.memory, run_id="lessons", suite_version="m4-3b",
                                     bundle_hash="lesson-proof", evaluation=evaluation)
        for lesson_id in lesson_ids:
            self.memory.promote_agent_lesson(lesson_id, "Reviewer", True, "lessons")
        first = self.memory.register_policy_bundle(
            "v1", prompt_version="p1", contract_version="c1",
            promoted_lesson_ids=lesson_ids[:1], created_by="agent")
        second = self.memory.register_policy_bundle(
            "v2", prompt_version="p1", contract_version="c1",
            promoted_lesson_ids=lesson_ids, created_by="agent")
        for version, bundle in (("v1", first), ("v2", second)):
            record_bundle_regression_run(self.memory, run_id=version, suite_version="m4-3b",
                                         bundle_hash=bundle["bundle_hash"], evaluation=evaluation)
            self.memory.activate_policy_bundle(version, approved_by="Reviewer",
                regression_run_id=version, expected_bundle_hash=bundle["bundle_hash"])
        target = f"{lesson_ids[1]}->v3"
        with self.assertRaisesRegex(ValueError, "DUPLICATE_BUNDLE_HASH:v1"):
            cmd_prepare_approval(self.memory, b"secret", action="deactivate-lesson",
                                 target=target, approver="Reviewer", regression_run_id="v1")
        with self.assertRaisesRegex(ValueError, "DUPLICATE_BUNDLE_HASH:v1"):
            cmd_deactivate_lesson(self.memory, b"secret", lesson_id=lesson_ids[1],
                                  new_bundle_version="v3", regression_run_id="v1",
                                  approver="Reviewer", approval_token="", reason="test")

    def test_cli_requires_subcommand_specific_arguments(self):
        parser = build_parser()
        for command in ("promote-lesson", "activate-bundle", "rollback-bundle",
                        "deactivate-lesson", "prepare-approval", "register-bundle"):
            with self.subTest(command=command), contextlib.redirect_stderr(io.StringIO()), \
                    self.assertRaises(SystemExit) as raised:
                parser.parse_args([command, "--db", self.memory.db_path])
            self.assertEqual(raised.exception.code, 2)
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as raised:
            main(["prepare-approval", "--db", self.memory.db_path, "--action", "activate-bundle",
                  "--target", "v1", "--approver", "Reviewer"])
        self.assertEqual(raised.exception.code, 2)

    def test_promote_activate_deactivate_lesson_and_atomic_rollback_with_orchestrator(self):
        report = run_sandbox_drill()
        self.assertTrue(report["stages"]["publishedV1V2"], report)
        self.assertTrue(report["stages"]["singleLessonDeactivated"], report)
        self.assertTrue(report["stages"]["atomicRollback"], report)
        self.assertEqual([entry["activeVersion"] for entry in report["events"]
                          if entry["stage"] == 3], ["v1", "v2"])

    def test_cli_sandbox_drill_executes_end_to_end(self):
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "drill.json"
            report = run_sandbox_drill(output)
            self.assertTrue(report["allPassed"], report)
            self.assertEqual(len(report["stages"]), 5)
            self.assertTrue(all(report["stages"].values()))
            self.assertTrue(output.is_file())
            with self.assertRaises(ValueError):
                run_sandbox_drill(Path(__file__).resolve().parents[1] / "forbidden.json")


if __name__ == "__main__":
    unittest.main()
