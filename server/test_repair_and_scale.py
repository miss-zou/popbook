from __future__ import annotations

import copy
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from pipeline.evolution.problem_dedup_sampler import (
    is_self_contained_single_question, load_regression_u10_stems, skeleton_jaccard,
)
from server.agent_memory_store import AgentMemoryStore
from server.av_director_v31.gates import sign, trusted
from server.av_director_v31.orchestrator import LessonOrchestrator, _source_stub
from server.btp_schema import validate_btp_bundle, validate_trusted_btp_bundle
from server.av_director_v31.repair_and_scale import (
    CURRICULUM_39_TOPICS, QuarantineRepairWorker, analyze_topic_coverage,
)
from server.test_av_director_v31 import FakeGateway, FakeTTS, KEY, STEM, solution


class RepairAndScaleTests(unittest.TestCase):
    def setUp(self) -> None:
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.memory = AgentMemoryStore(str(Path(temporary.name) / "memory.sqlite"))
        self.orchestrator = LessonOrchestrator(
            memory=self.memory, gateway=FakeGateway(), tts=FakeTTS(),
            solver=lambda _: solution(), signing_key=KEY)

    def _quarantine(self) -> tuple[str, dict]:
        generated = self.orchestrator.generate(STEM)
        self.assertEqual(generated["status"], "ok", generated)
        key = generated["cacheKey"]
        feedback = self.orchestrator.feedback(key, "hard_to_understand",
                                              "孩子没看懂为什么进位")
        self.assertTrue(feedback["quarantined"])
        return key, generated

    def _worker(self, generated: dict, pair: dict, *, heterogeneous: bool = True,
                capture_fn=None, statement_text: str | None = None) -> QuarantineRepairWorker:
        class Judge:
            def compare_pair(self, a, b, **kwargs):
                return pair

        class Engine:
            judge = Judge()

            @staticmethod
            def capture_fn(payload):
                if capture_fn is not None:
                    return capture_fn(payload)
                return {"frames": [{"sha256": "offline-fixture", "timeMs": 0}]}

            @staticmethod
            def evolve_problem(stem, **kwargs):
                assert stem == STEM
                assert kwargs["promoted_lessons"][0]["domain"] == "队列前后重叠"
                report = {"status": "PASS", "heterogeneous": heterogeneous,
                          "overallScore": 3.85,
                          "scores": {"visual_causality": 3.8, "av_sync": 3.9,
                                     "readability": 3.8}, "redlines": [],
                          "strengths": ["画面数量和解题步骤对应"], "evidenceRefs": []}
                candidate_bundle = copy.deepcopy(generated["bundle"])
                if statement_text is not None:
                    candidate_bundle["problemSpec"]["statementText"] = statement_text
                return {"status": "ok", "winner": "candidate-1",
                        "winnerRecord": {"candidateId": "candidate-1",
                                         "bundle": candidate_bundle,
                                         "draft": {"plan": {"acts": [{"title": "分组观察"}],
                                                            "cognitiveDifficulty": "数清前后人数"}},
                                         "g5DeepReport": report,
                                         "hypothesisStatement": "先呈现数量关系再核对总数"},
                        "records": [{"candidateId": "candidate-1",
                                     "compiled": {"audioUrl": generated["audioUrl"]}}]}

        return QuarantineRepairWorker(self.memory, Engine(), self.orchestrator)

    def _row(self, table: str, where: str = "1=1", args: tuple = ()) -> sqlite3.Row:
        with sqlite3.connect(self.memory.db_path) as db:
            db.row_factory = sqlite3.Row
            return db.execute("SELECT * FROM " + table + " WHERE " + where, args).fetchone()

    def test_quarantine_repair_worker_restores_lesson_records_candidate_and_exemplar(self):
        key, generated = self._quarantine()
        captures = []
        def capture(payload):
            captures.append(copy.deepcopy(payload))
            return {"frames": [{"sha256": "offline-fixture", "timeMs": 0}]}
        result = self._worker(generated, {"winner": "B", "swapConsistent": True,
                                          "judgeProvider": "dashscope"},
                              capture_fn=capture).process_next_job(
            domain="队列前后重叠")
        self.assertEqual(result["status"], "repaired", result)
        self.assertEqual(len(captures), 2)
        self.assertEqual(captures[1]["bundle"]["problemSpec"]["sourceImage"], _source_stub())
        self.assertTrue(validate_btp_bundle(captures[1]["bundle"])["valid"])
        self.assertEqual(result["newOverallScore"], 3.85)
        row = self._row("verified_lessons", "cache_key = ?", (key,))
        self.assertEqual(row["status"], "active")
        self.assertEqual(row["overall_score"], 3.85)
        stored = json.loads(row["lesson_payload"])
        self.assertNotIn("sourceImage", stored["bundle"]["problemSpec"])
        restored = copy.deepcopy(stored["bundle"])
        restored["problemSpec"]["sourceImage"] = _source_stub()
        self.assertEqual(restored["approvedArtifact"]["signature"], sign(restored, KEY))
        self.assertTrue(trusted(restored, KEY)["valid"])
        self.assertTrue(validate_trusted_btp_bundle(
            restored, lambda value: trusted(value, KEY)["valid"])["valid"])
        cache_hit = self.orchestrator.get(STEM)
        self.assertEqual(cache_hit["status"], "ok", cache_hit)
        self.assertTrue(cache_hit["cacheHit"])
        self.assertEqual(cache_hit["cacheKey"], key)
        self.assertTrue(trusted(cache_hit["bundle"], KEY)["valid"])
        self.assertEqual(sum(g["gateId"] == "G5-Deep"
                             for g in stored["bundle"]["gateResults"]), 1)
        candidate = self._row("agent_lessons", "source_job_id = ?", (result["jobId"],))
        self.assertEqual(candidate["status"], "candidate")
        self.assertEqual(candidate["proposed_by"], "agent")
        exemplar = self._row("golden_exemplars", "exemplar_id = ?", (result["exemplarId"],))
        self.assertIsNotNone(exemplar)
        plan = json.loads(exemplar["pedagogy_plan"])
        for name in ("cognitive_bottleneck", "pedagogical_principle",
                     "visual_math_correspondence", "comprehension_mechanism",
                     "applicable_conditions", "inapplicable_conditions",
                     "transferable_insight"):
            self.assertTrue(plan[name])
        self.assertTrue(plan["non_binding_reference"])

    def test_quarantine_repair_worker_refuses_restore_when_pairwise_fails(self):
        key, generated = self._quarantine()
        result = self._worker(generated, {"winner": "tie", "swapConsistent": True,
                                          "judgeProvider": "dashscope"}).process_next_job(
            domain="队列前后重叠")
        self.assertEqual(result["status"], "repair_insufficient")
        self.assertEqual(self._row("verified_lessons", "cache_key = ?", (key,))["status"],
                         "quarantined")
        self.assertIsNone(self._row("agent_lessons", "source_job_id = ?", (result["jobId"],)))

    def test_repair_rejects_non_heterogeneous_deep_judge(self):
        key, generated = self._quarantine()
        result = self._worker(generated, {"winner": "B", "swapConsistent": True},
                              heterogeneous=False).process_next_job(domain="队列前后重叠")
        self.assertEqual(result["reason"], "g5_deep_not_heterogeneous")
        self.assertEqual(self._row("verified_lessons", "cache_key = ?", (key,))["status"], "quarantined")

    def test_repair_rejects_same_family_pairwise_judge(self):
        _, generated = self._quarantine()
        result = self._worker(generated, {"winner": "B", "swapConsistent": True,
                                          "judgeProvider": "GeMiNi"}).process_next_job(
                                              domain="队列前后重叠")
        self.assertEqual(result["reason"], "pairwise_not_heterogeneous")

    def test_old_capture_runtime_failure_is_fail_closed(self):
        key, generated = self._quarantine()
        calls = 0
        def capture(payload):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError("capture service unavailable")
            return {"frames": [{"sha256": "offline-fixture", "timeMs": 0}]}
        result = self._worker(generated, {"winner": "B", "swapConsistent": True,
                                          "judgeProvider": "dashscope"},
                              capture_fn=capture).process_next_job(domain="队列前后重叠")
        self.assertEqual(result["reason"], "old_capture_failed")
        self.assertEqual(result["evolutionSummary"]["errorType"], "RuntimeError")
        self.assertEqual(self._row("verified_lessons", "cache_key = ?", (key,))["status"], "quarantined")

    def test_empty_old_capture_is_fail_closed(self):
        key, generated = self._quarantine()
        calls = 0
        def capture(payload):
            nonlocal calls
            calls += 1
            return None if calls == 2 else {"frames": [{"sha256": "offline-fixture", "timeMs": 0}]}
        result = self._worker(generated, {"winner": "B", "swapConsistent": True,
                                          "judgeProvider": "dashscope"},
                              capture_fn=capture).process_next_job(domain="队列前后重叠")
        self.assertEqual(result["reason"], "old_capture_failed")
        self.assertEqual(self._row("verified_lessons", "cache_key = ?", (key,))["status"], "quarantined")

    def test_repair_rejects_stem_mismatch(self):
        _, generated = self._quarantine()
        result = self._worker(generated, {"winner": "B", "swapConsistent": True,
                                          "judgeProvider": "dashscope"},
                              statement_text="另一道题").process_next_job(domain="队列前后重叠")
        self.assertEqual(result["reason"], "stem_mismatch")

    def test_repair_rejects_missing_signing_key(self):
        _, generated = self._quarantine()
        self.orchestrator.key = b""
        result = self._worker(generated, {"winner": "B", "swapConsistent": True,
                                          "judgeProvider": "dashscope"}).process_next_job(
                                              domain="队列前后重叠")
        self.assertEqual(result["reason"], "signing_key_missing")

    def test_quarantine_repair_worker_idle_when_no_jobs(self):
        worker = QuarantineRepairWorker(self.memory, object(), self.orchestrator)
        self.assertEqual(worker.process_next_job(), {"status": "idle", "jobId": None})

    def test_curriculum_39_topics_and_coverage_planner_with_real_bank(self):
        self.assertEqual(len(CURRICULUM_39_TOPICS), 39)
        self.assertEqual(len({item["topic_id"] for item in CURRICULUM_39_TOPICS}), 39)
        self.assertEqual([item["topic_id"] for item in CURRICULUM_39_TOPICS],
                         [f"T{index:02d}" for index in range(1, 40)])
        self.memory.upsert_golden_exemplar(
            "strong", "队列前后重叠", ["队列"], STEM,
            {"principle": "总数包含自己"}, ["object_cluster"], 3.9)
        self.memory.upsert_golden_exemplar(
            "weak", "植树问题（两端/不种/环形）", ["植树"],
            "两端种树时先数间隔再数棵数", {"principle": "辨认端点"},
            ["object_cluster"], 3.2)
        root = Path(__file__).resolve().parent.parent
        report = analyze_topic_coverage(
            self.memory, bank_db_path=root / "data/popbook_bank.sqlite")
        self.assertEqual(report["totalTopics"], 39)
        self.assertEqual(report["coveredCount"], 2)
        self.assertEqual(report["strongCoveredCount"], 1)
        self.assertEqual(len(report["weakTopics"]), 1)
        self.assertEqual(len(report["uncoveredTopics"]), 37)
        queue = report["recommendedEvolutionQueue"]
        self.assertTrue(queue)
        self.assertLessEqual(len(queue), 10)
        excluded = load_regression_u10_stems(root)
        for index, item in enumerate(queue):
            self.assertTrue(is_self_contained_single_question(item["stem"]))
            self.assertTrue(all(skeleton_jaccard(item["stem"], other) < 0.40
                                for other in excluded + [entry["stem"] for entry in queue[:index]]))
        self.assertEqual(len({item["itemId"] for item in queue}), len(queue))


if __name__ == "__main__":
    unittest.main()
