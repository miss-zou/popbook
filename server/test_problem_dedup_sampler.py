from __future__ import annotations

import json
import sqlite3
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from pipeline.evolution.problem_dedup_sampler import (
    is_self_contained_single_question, load_regression_u10_stems, sample_dev_and_unseen_eval_sets,
    skeleton_jaccard, structural_math_skeleton,
)
from pipeline.evolution.run_m4_2_mvp_experiments import _OfflineJudge, run_m4_2_mvp_experiments

ROOT = Path(__file__).resolve().parent.parent


class ProblemDedupSamplerTests(unittest.TestCase):
    def test_structural_math_skeleton_normalizes_numbers_and_fractions(self):
        a = "20米每隔5米放一面旗，一共可以放多少面旗？"
        b = "36米每隔4米放一面旗，一共可以放多少面旗？"
        self.assertEqual(structural_math_skeleton(a), structural_math_skeleton(b))
        self.assertEqual(skeleton_jaccard(a, b), 1.0)
        self.assertEqual(structural_math_skeleton("1/2、25%、3.5、十二"), "<N><N><N><N>")
        self.assertLess(skeleton_jaccard(a, "两辆车相向行驶，速度不同，何时相遇？"), 0.4)
        self.assertFalse(is_self_contained_single_question(
            "三本书分别是34元、8元、22元。问题1：甲比乙贵多少？问题2：还差多少钱？"))
        for stem in ("小明有12张卡片，结合右边图求增加8张后共有多少张？",
                     "小明有12张卡片，说说增加8张后共有多少张？",
                     "小明有12张卡片，再算一算增加8张后共有多少张？"):
            self.assertFalse(is_self_contained_single_question(stem))

    def test_sampler_encodes_sqlite_uri_and_normalizes_lesson_suffix(self):
        with tempfile.TemporaryDirectory() as temporary:
            db_path = Path(temporary) / "bank #1?.sqlite"
            with sqlite3.connect(db_path) as db:
                db.execute("CREATE TABLE canonical_items (id TEXT, normalized_stem TEXT, solved_truth TEXT)")
                db.execute("CREATE TABLE textbook_mappings (canonical_item_id TEXT, grade INTEGER, "
                           "unit_title TEXT, lesson_title TEXT, unit_no INTEGER)")
                rows = [
                    ("a", "小熊买了12本书，又买了8本书，现在一共有多少本书？", "小熊购物（乘加、乘减混合运算）"),
                    ("b", "小兔原来有35颗糖，送给朋友12颗，还剩多少颗糖？", "小熊购物"),
                    ("c", "汽车上午行驶了42千米，下午行驶了16千米，全天共行驶多少千米？", "汽车行驶"),
                ]
                for identifier, stem, lesson in rows:
                    db.execute("INSERT INTO canonical_items VALUES (?, ?, '')", (identifier, stem))
                    db.execute("INSERT INTO textbook_mappings VALUES (?, 2, '单元', ?, 1)",
                               (identifier, lesson))
            selected = sample_dev_and_unseen_eval_sets(
                db_path, dev_count=1, eval_count=1, grades=(2,), max_similarity=0.99)
        self.assertEqual(selected["devSet"][0]["id"], "a")
        self.assertEqual(selected["unseenEvalSet"][0]["id"], "c")
        self.assertEqual(selected["dedupStats"]["sharedLessonTitles"], 0)

    def test_sample_dev_and_unseen_eval_sets_from_real_popbook_bank_enforces_dedup(self):
        selected = sample_dev_and_unseen_eval_sets(
            ROOT / "data" / "popbook_bank.sqlite", dev_count=3, eval_count=3,
            excluded_stems=load_regression_u10_stems(ROOT))
        dev, evaluation = selected["devSet"], selected["unseenEvalSet"]
        stats = selected["dedupStats"]
        self.assertEqual((len(dev), len(evaluation)), (3, 3))
        self.assertLess(stats["observedMaxDevToEvalSim"], 0.40)
        self.assertLess(stats["observedMaxToExcludedSim"], 0.40)
        self.assertEqual(stats["sharedLessonTitles"], 0)
        self.assertGreaterEqual(len({item["grade"] for item in dev + evaluation}), 3)
        self.assertEqual(len({item["lessonTitle"] for item in dev + evaluation}), 6)
        for item in evaluation:
            self.assertLess(max(skeleton_jaccard(item["stem"], other["stem"]) for other in dev), 0.4)

    def test_run_m4_2_mvp_experiments_offline_smoke_end_to_end(self):
        original_compare = _OfflineJudge.compare_pair

        def timed_compare(self, a, b, **kwargs):
            if b["bundle"]["syntheticId"].endswith(":C"):
                time.sleep(0.005)
            return original_compare(self, a, b, **kwargs)

        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "report.json"
            with patch.object(_OfflineJudge, "compare_pair", timed_compare):
                report = run_m4_2_mvp_experiments(offline_smoke=True, out=output)
            self.assertEqual(json.loads(output.read_text(encoding="utf-8")), report)
        self.assertEqual(report["mode"], "offline_smoke")
        self.assertTrue(report["syntheticEvidence"])
        self.assertEqual(len(report["phaseAEvolution"]), 2)
        self.assertGreaterEqual(report["phaseASummary"]["distilledCount"], 1)
        self.assertTrue(all(row["screeningAudit"] is not None for row in report["phaseAEvolution"]))
        self.assertTrue(all(candidate["qualificationTier"] == "playable_fast"
                            for row in report["phaseAEvolution"] for candidate in row["candidates"]))
        self.assertTrue(all(row["winnerCandidateId"] == row["winner"]
                            for row in report["phaseAEvolution"]))
        self.assertTrue(all("bundle" not in candidate for row in report["phaseAEvolution"]
                            for candidate in row["candidates"]))
        for exemplar in report["distilledExemplars"]:
            plan = exemplar["pedagogy_plan"]
            for key in ("cognitive_bottleneck", "pedagogical_principle", "visual_math_correspondence",
                        "comprehension_mechanism", "applicable_conditions", "inapplicable_conditions",
                        "failed_approaches_and_causes"):
                self.assertIn(key, plan)
        self.assertEqual(len(report["phaseBAblation"]), 2)
        for row in report["phaseBAblation"]:
            self.assertEqual(set(row["modes"]), {"A", "B", "C"})
            self.assertTrue(all(mode["gatePassed"] for mode in row["modes"].values()))
            self.assertTrue(all(mode["qualificationTier"] == "playable_fast"
                                for mode in row["modes"].values()))
            self.assertTrue(row["pairwise"]["cVsA"]["swapConsistent"])
            self.assertTrue(row["pairwise"]["cVsB"]["swapConsistent"])
            for mode in ("A", "B", "C"):
                self.assertGreater(row["modes"][mode]["costLedger"]["wallTimeMs"], 0)
        self.assertIn("totalCostLedger", report)
        accounted = sum(row["costLedger"]["wallTimeMs"] for row in report["phaseAEvolution"])
        accounted += sum(row["modes"][mode]["costLedger"]["wallTimeMs"]
                         for row in report["phaseBAblation"] for mode in ("A", "B", "C"))
        self.assertGreater(report["totalCostLedger"]["wallTimeMs"], accounted + 10)
        self.assertIn("cVsA", report["ablationSummary"])
        self.assertIn("cVsB", report["ablationSummary"])

    def test_zero_phase_a_pass_rechecks_reference_before_ablation(self):
        original = _OfflineJudge.evaluate_lesson

        def reject_development(self, payload, **kwargs):
            if "syntheticId" in payload["bundle"]:
                return {"status": "REJECT", "overallScore": 0.0, "diagnosticScore": 2.0,
                        "strengths": [], "failureReasons": [], "redlines": []}
            return original(self, payload, **kwargs)

        with patch.object(_OfflineJudge, "evaluate_lesson", reject_development):
            report = run_m4_2_mvp_experiments(offline_smoke=True)
        self.assertEqual(report["phaseASummary"]["distilledCount"], 0)
        self.assertEqual(report["phaseASummary"]["exemplarSource"], "g5_checked_regression_reference")
        self.assertEqual(len(report["distilledExemplars"]), 1)
        self.assertTrue(all(row["exemplarSource"] == "g5_checked_regression_reference"
                            for row in report["phaseBAblation"]))

    def test_report_output_cannot_create_repository_asset(self):
        with self.assertRaisesRegex(ValueError, "OUTPUT_MUST_BE_OUTSIDE_REPOSITORY"):
            run_m4_2_mvp_experiments(offline_smoke=True, out=ROOT / "data" / "m4_2b_report.json")
        self.assertFalse((ROOT / "data" / "m4_2b_report.json").exists())
        with tempfile.TemporaryDirectory() as temporary:
            output = Path(temporary) / "m4_2b_report.json"
            run_m4_2_mvp_experiments(offline_smoke=True, out=output)
            self.assertTrue(output.is_file())
        with self.assertRaisesRegex(ValueError, "OUTPUT_MUST_BE_OUTSIDE_REPOSITORY"):
            run_m4_2_mvp_experiments(offline_smoke=True, out=ROOT / "docs" / "baseline" / "M4" / "report.txt")
        with patch.object(Path, "write_text") as write_text:
            run_m4_2_mvp_experiments(
                offline_smoke=True, out=ROOT / "docs" / "baseline" / "M4" / "report.json")
            write_text.assert_called_once()


if __name__ == "__main__":
    unittest.main()
