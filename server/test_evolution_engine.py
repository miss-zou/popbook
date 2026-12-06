from __future__ import annotations

import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from server.agent_memory_store import AgentMemoryStore
from server.av_director_v31.evolution_engine import (
    EvolutionEngine, compile_and_gate_candidate, distill_transferable_exemplar,
    format_exemplars_for_ablation, preview_candidate_without_tts,
)
from server.av_director_v31.gates import trusted
from server.av_director_v31.prompts import pedagogy_prompt, scene_prompt, script_prompt
from server.model_gateway import GatewayError
from server.test_av_director_v31 import FakeGateway, FakeTTS, KEY, STEM, plan, scene, script, solution
from server.av_director_v31.orchestrator import LessonOrchestrator


class EvolutionEngineTests(unittest.TestCase):
    def _evolve_with_rejected_baseline(self, candidate_status: str) -> dict:
        class Judge:
            def evaluate_lesson(self, payload, **kwargs):
                candidate = payload["audioUrl"]
                status = "REJECT" if candidate == "baseline" else candidate_status
                score = 2.5 if candidate == "baseline" else 3.5
                return {"status": status, "overallScore": score, "diagnosticScore": score,
                        "scores": {}, "evidenceRefs": []}

            def compare_pair(self, a, b, **kwargs):
                return {"winner": "tie", "swapConsistent": True}

        def fake_preview(orch, stem, verified, **kwargs):
            candidate = "hyp_1" if kwargs.get("strategy_directive") else "baseline"
            return {"status": "preview_ready", "previewScore": 80,
                    "draft": {"plan": {"candidate": candidate}, "script": {}, "scene": {}},
                    "qualificationTier": "preview_only"}

        def fake_compile(orch, stem, verified, draft, **kwargs):
            candidate = draft["plan"]["candidate"]
            return {"status": "ok", "bundle": {"candidate": candidate}, "audioUrl": candidate,
                    "ttsSyntheses": 1, "ttsAudioMs": 1000, "repairCalls": 0}

        with patch("server.av_director_v31.evolution_engine.preview_candidate_without_tts", fake_preview), \
             patch("server.av_director_v31.evolution_engine.compile_and_gate_candidate", fake_compile):
            return EvolutionEngine(object(), Judge(), capture_fn=lambda payload: {"frames": []}).evolve_problem(
                STEM, candidate_count=1, verified_solution={"status": "verified"})

    def test_rejected_baseline_and_rejected_candidates_have_no_qualified_winner(self):
        result = self._evolve_with_rejected_baseline("REJECT")
        self.assertEqual(result["status"], "no_qualified_candidate")
        self.assertIsNone(result["winner"])
        self.assertIsNone(result["winnerRecord"])
        self.assertFalse(result["improvedOverBaseline"])

    def test_pass_candidate_replaces_rejected_baseline_even_when_pairwise_ties(self):
        result = self._evolve_with_rejected_baseline("PASS")
        self.assertEqual(result["status"], "ok")
        self.assertEqual(result["winner"], "hyp_1")
        self.assertEqual(result["winnerRecord"]["g5DeepReport"]["status"], "PASS")
        self.assertTrue(result["improvedOverBaseline"])
        self.assertEqual(result["pairwiseResults"][0]["championId"], "baseline")
        self.assertEqual(result["pairwiseResults"][0]["result"]["winner"], "tie")

    def test_prompts_default_strategy_directive_is_byte_identical(self):
        args = ((pedagogy_prompt, (STEM, solution(), [], [])),
                (script_prompt, (STEM, solution(), plan())),
                (scene_prompt, (STEM, solution(), plan(), script(), [])))
        for function, values in args:
            original = function(*values)
            self.assertEqual(original.encode(), function(*values, strategy_directive="").encode())
            self.assertEqual(original.encode(), function(*values, strategy_directive="  ").encode())
            self.assertEqual(function(*values, strategy_directive="  探索动作  "),
                             original + "\n本次教学创作探索方向（保持权威解不变）：探索动作")

    def test_preview_only_isolation_never_signs_or_caches(self):
        with tempfile.TemporaryDirectory() as root:
            memory = AgentMemoryStore(str(Path(root) / "memory.sqlite"))
            tts = FakeTTS()
            orch = LessonOrchestrator(memory=memory, gateway=FakeGateway(), tts=tts,
                                      solver=lambda _: solution(), signing_key=KEY)
            with patch.object(memory, "save_verified_lesson", side_effect=AssertionError("unexpected write")):
                result = preview_candidate_without_tts(orch, STEM, solution(), provider="dashscope",
                                                       strategy_directive="先呈现关系")
            self.assertEqual(result["qualificationTier"], "preview_only")
            self.assertFalse(result["gatesComplete"])
            self.assertFalse(result["cacheEligible"])
            self.assertIsNone(result["bundle"])
            self.assertIsNone(result["signature"])
            self.assertEqual(tts.calls, 0)
            self.assertEqual(memory.get_verified_lesson(STEM, "v", "p", "s", "m"), None)

    def test_preview_gateway_failure_is_safely_isolated(self):
        with tempfile.TemporaryDirectory() as root:
            gateway = FakeGateway()
            gateway.plan_pedagogy = lambda *args, **kwargs: (_ for _ in ()).throw(
                GatewayError("TIMEOUT"))
            orch = LessonOrchestrator(memory=AgentMemoryStore(str(Path(root) / "memory.sqlite")),
                                      gateway=gateway, tts=FakeTTS(), signing_key=KEY)
            preview = preview_candidate_without_tts(orch, STEM, solution(), provider="dashscope")
            self.assertEqual(preview["status"], "preview_failed")
            self.assertEqual(preview["errorCode"], "TIMEOUT")
            self.assertIsNone(preview["bundle"])

    def test_compile_candidate_is_playable_but_not_cache_eligible(self):
        with tempfile.TemporaryDirectory() as root:
            memory = AgentMemoryStore(str(Path(root) / "memory.sqlite"))
            orch = LessonOrchestrator(memory=memory, gateway=FakeGateway(), tts=FakeTTS(),
                                      signing_key=KEY)
            with patch.object(memory, "save_verified_lesson", side_effect=AssertionError("unexpected write")):
                compiled = compile_and_gate_candidate(
                    orch, STEM, solution(), {"plan": plan(), "script": script(), "scene": scene()},
                    provider="dashscope")
            self.assertEqual(compiled["status"], "ok", compiled)
            self.assertTrue(compiled["gatesComplete"])
            self.assertFalse(compiled["cacheEligible"])
            self.assertFalse(compiled["bundle"]["approvedArtifact"]["cacheEligible"])
            self.assertTrue(trusted(compiled["bundle"], KEY)["valid"])
            self.assertEqual(compiled["ttsSyntheses"], 1)

    def test_evolve_problem_promotes_only_on_swap_consistent_pairwise_win_and_audits_screening(self):
        class Judge:
            def __init__(self, consistent=True):
                self.consistent = consistent

            def evaluate_lesson(self, payload, **kwargs):
                candidate = payload["audioUrl"]
                score = {"baseline": 3.1, "hyp_1": 3.2, "hyp_2": 3.9}[candidate]
                return {"status": "PASS", "overallScore": score, "diagnosticScore": score,
                        "scores": {"visual_causality": score}, "evidenceRefs": [candidate]}

            def compare_pair(self, a, b, **kwargs):
                if self.consistent and b["audioUrl"] == "hyp_2":
                    return {"winner": "B", "swapConsistent": True}
                return {"winner": "tie", "swapConsistent": False}

        class Orchestrator:
            def _solution(self, stem):
                raise AssertionError("solver must not run")

        def fake_preview(orch, stem, verified, **kwargs):
            directive = kwargs.get("strategy_directive", "")
            candidate = "baseline" if not directive else "hyp_1" if "数量对比" in directive else "hyp_2"
            score = {"baseline": 75, "hyp_1": 90, "hyp_2": 80}[candidate]
            return {"status": "preview_ready", "previewScore": score,
                    "draft": {"plan": {"candidate": candidate}, "script": {}, "scene": {}},
                    "qualificationTier": "preview_only", "executionLedger": {"total_calls": 0}}

        def fake_compile(orch, stem, verified, draft, **kwargs):
            candidate = draft["plan"]["candidate"]
            return {"status": "ok", "bundle": {"candidate": candidate}, "audioUrl": candidate,
                    "ttsSyntheses": 1, "ttsAudioMs": 1000, "repairCalls": 0}

        def capture(payload):
            return {"frames": [{"sha256": payload["audioUrl"], "timeMs": 0, "tag": "start"}]}

        with patch("server.av_director_v31.evolution_engine.preview_candidate_without_tts", fake_preview), \
             patch("server.av_director_v31.evolution_engine.compile_and_gate_candidate", fake_compile):
            first = EvolutionEngine(Orchestrator(), Judge(), capture_fn=capture).evolve_problem(
                STEM, candidate_count=2, top_m_for_tts=2, audit_all_previews_with_tts=True,
                verified_solution={"status": "verified"})
            self.assertEqual(first["winner"], "hyp_2")
            self.assertTrue(first["improvedOverBaseline"])
            self.assertEqual(first["screeningAudit"]["falseRejectionCount"], 1)
            self.assertFalse(first["screeningAudit"]["top1Preserved"])
            self.assertEqual(first["costLedger"]["ttsSynthesesCount"], 3)
            second = EvolutionEngine(Orchestrator(), Judge(False), capture_fn=capture).evolve_problem(
                STEM, candidate_count=2, top_m_for_tts=2, audit_all_previews_with_tts=True,
                verified_solution={"status": "verified"})
            self.assertEqual(second["winner"], "baseline")
            self.assertFalse(second["improvedOverBaseline"])

    def test_distill_transferable_exemplar_passes_real_memory_store_privacy_gate(self):
        winning = {"candidateId": "hyp_1", "hypothesisStatement": "观察数量变化后解释算式",
                   "draft": {"plan": {"cognitiveDifficulty": "分清已知量与所求量",
                                      "acts": [{"title": "观察"}, {"goal": "验证"}]}},
                   "bundle": {"sceneArtifact": {"sceneTree": {
                       "primitiveId": "object_cluster", "subMode": "queue_group"}}},
                   "g5DeepReport": {"status": "PASS", "overallScore": 3.7,
                                    "strengths": ["画面变化对应算式"]}}
        defeated = [{"candidateId": "hyp_2", "g5DeepReport": {
            "diagnosticScore": 2.4, "failureReasons": ["同时显示过多文字"], "redlines": []}}]
        item = distill_transferable_exemplar("ex-1", "数量关系", ["总数"], STEM, winning, defeated)
        with tempfile.TemporaryDirectory() as root:
            memory = AgentMemoryStore(str(Path(root) / "memory.sqlite"))
            memory.upsert_golden_exemplar(**item)
            found = memory.retrieve_golden_exemplars(STEM, domain="数量关系")
        self.assertEqual(len(found), 1)
        principles = found[0]["pedagogy_plan"]
        self.assertEqual(principles["non_binding_reference"]["acts_summary"], ["观察", "验证"])
        for field in ("cognitive_bottleneck", "pedagogical_principle", "visual_math_correspondence",
                      "comprehension_mechanism", "applicable_conditions", "inapplicable_conditions",
                      "failed_approaches_and_causes", "transferable_insight"):
            self.assertTrue(principles[field])
        self.assertEqual(principles["failed_approaches_and_causes"][0]["failure_reasons"],
                         ["同时显示过多文字"])
        winning["draft"]["plan"]["cognitiveDifficulty"] = {"summary": "分清总数", "description": "找出变化量"}
        object_item = distill_transferable_exemplar("ex-3", "数量关系", ["总数"], STEM, winning)
        self.assertEqual(object_item["pedagogy_plan"]["cognitive_bottleneck"], "分清总数；找出变化量")
        winning["draft"]["plan"]["cognitiveDifficulty"] = ["分清总数", "找出变化量"]
        list_item = distill_transferable_exemplar("ex-4", "数量关系", ["总数"], STEM, winning)
        self.assertEqual(list_item["pedagogy_plan"]["cognitive_bottleneck"], "分清总数；找出变化量")
        with self.assertRaisesRegex(ValueError, "EXEMPLAR_REQUIRES_G5_DEEP_PASS"):
            distill_transferable_exemplar("ex-2", "数量关系", ["总数"], STEM,
                                         {**winning, "g5DeepReport": {"status": "REJECT"}})

    def test_format_exemplars_for_ablation_modes_a_b_c(self):
        item = {"normalized_stem": STEM, "primitives_used": ["object_cluster"],
                "pedagogy_plan": {"cognitive_bottleneck": "分清数量", "pedagogical_principle": "先观察",
                                   "non_binding_reference": {"acts_summary": ["观察"],
                                                              "reference_primitives": ["object_cluster"]},
                                   "acts": ["观察"], "primitiveId": "object_cluster",
                                   "subMode": "queue_group"}}
        before = copy.deepcopy(item)
        self.assertEqual(format_exemplars_for_ablation([item], "a"), [])
        b = format_exemplars_for_ablation([item], "B")
        self.assertEqual(b, [item])
        self.assertIsNot(b[0], item)
        c = format_exemplars_for_ablation([item], "c")[0]
        self.assertNotIn("normalized_stem", c)
        self.assertNotIn("primitives_used", c)
        for field in ("non_binding_reference", "acts", "primitiveId", "subMode"):
            self.assertNotIn(field, c["pedagogy_plan"])
        self.assertEqual(c["pedagogy_plan"]["pedagogical_principle"], "先观察")
        self.assertEqual(item, before)
        with self.assertRaisesRegex(ValueError, "INVALID_ABLATION_MODE"):
            format_exemplars_for_ablation([item], "D")


if __name__ == "__main__":
    unittest.main()
