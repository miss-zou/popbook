from __future__ import annotations

import copy
import json
import tempfile
import unittest
from pathlib import Path

from pipeline.evolution.calibrate_g5_deep import (PNG_URI, build_calibration_cases,
                                                   rehash_and_resign_v31_bundle, run_calibration)
from server.av_director_v31.g5_deep_judge import (DIMENSIONS, G5DeepJudge, _parse_json_object,
                                                   _summarize_lesson_for_judge, resolve_heterogeneous_judge)
from server.av_director_v31.frame_sampler import extract_objective_telemetry
from server.av_director_v31.gates import trusted
from server.av_director_v31.orchestrator import LessonOrchestrator
from server.btp_schema import validate_trusted_btp_bundle
from server.model_gateway.types import ExecutionLedger, ModelResponse, TokenUsage

ROOT = Path(__file__).resolve().parents[1]
KEY = b"test-g5-deep-signing-key"


def sample() -> dict:
    return json.loads((ROOT / "public/av_lessons/v31_unseen/u01_trees_both_ends.json").read_text(encoding="utf-8"))


def captured(*, process: bool = True, quiz: bool = True, static: bool = False, count: int = 2) -> dict:
    frames = [{"tag": "frame", "timeMs": i * 1000, "sha256": str(i) * 64, "dataUri": PNG_URI}
              for i in range(count)]
    return {"frames": frames, "imageDataUris": [PNG_URI] * count,
            "telemetry": {"renderCaptured": True, "stage_ready": True,
                          "static_screen_suspected": static, "has_process_interaction_gate": process,
                          "has_closing_quiz": quiz}}


class FakeGateway:
    def __init__(self, responses: list[dict]) -> None:
        self.responses = list(responses)
        self.calls = []

    def audit_multimodal(self, prompt: str, **kwargs) -> ModelResponse:
        self.calls.append({"prompt": prompt, **kwargs})
        data = self.responses.pop(0)
        return ModelResponse(provider=kwargs["provider"], model=kwargs["model"],
                             capability="audit_multimodal", latency_ms=1.0,
                             usage=TokenUsage(), text=json.dumps(data), parsed_json=data)


def high(redlines: list[str] | None = None) -> dict:
    return {"scores": {d: 3.5 for d in DIMENSIONS}, "redlines": redlines or [],
            "dimensionEvidence": {d: "第1帧" for d in DIMENSIONS}}


class G5DeepJudgeTests(unittest.TestCase):
    def test_heterogeneous_judge_routing_enforces_cross_cloud(self) -> None:
        self.assertEqual(resolve_heterogeneous_judge("gemini", judge_model="chosen"), ("dashscope", "chosen"))
        self.assertEqual(resolve_heterogeneous_judge("dashscope", judge_model="chosen"), ("gemini", "chosen"))
        policy = {"routing_policy": {"judgeModelByGenerator": {"gemini": {"provider": "dashscope", "model": "policy"}}}}
        self.assertEqual(resolve_heterogeneous_judge("gemini", policy_bundle=policy), ("dashscope", "policy"))
        with self.assertRaisesRegex(ValueError, "UNSUPPORTED_JUDGE_PROVIDER"):
            resolve_heterogeneous_judge("", judge_provider="unknown")

    def test_evaluate_lesson_pass_and_orchestrator_cache_admission_integration(self) -> None:
        payload = rehash_and_resign_v31_bundle(sample(), KEY)
        report = G5DeepJudge(FakeGateway([high()])).evaluate_lesson(payload, captured=captured())
        self.assertEqual(report["status"], "PASS")
        with tempfile.TemporaryDirectory() as temp:
            orchestrator = LessonOrchestrator(db_path=str(Path(temp) / "memory.sqlite"), signing_key=KEY)
            result = orchestrator.admit_to_global_cache(
                payload["bundle"]["problemSpec"]["statementText"], "gemini", "model",
                payload["bundle"], payload.get("audioUrl", ""), report)
        self.assertEqual(result["status"], "admitted")
        self.assertTrue(result["cacheAdmitted"])
        self.assertTrue(trusted(result["bundle"], KEY)["valid"])

    def test_evaluate_lesson_redline_separates_diagnostic_and_release_score(self) -> None:
        payload = rehash_and_resign_v31_bundle(sample(), KEY)
        for data, frame_data in ((high(), captured(static=True)),
                                 (high(["REDLINE_1_MATH_ERROR"]), captured())):
            report = G5DeepJudge(FakeGateway([data])).evaluate_lesson(payload, captured=frame_data)
            self.assertEqual(report["overallScore"], 0.0)
            self.assertGreater(report["diagnosticScore"], 0.0)
            self.assertEqual(report["status"], "REJECT")
            with tempfile.TemporaryDirectory() as temp:
                orchestrator = LessonOrchestrator(db_path=str(Path(temp) / "memory.sqlite"), signing_key=KEY)
                result = orchestrator.admit_to_global_cache(
                    payload["bundle"]["problemSpec"]["statementText"], "gemini", "model",
                    payload["bundle"], payload.get("audioUrl", ""), report)
            self.assertEqual(result["status"], "rejected")

    def test_evaluate_lesson_caps_interaction_quality_without_process_gate(self) -> None:
        for quiz, expected in ((True, 1.0), (False, 0.0)):
            report = G5DeepJudge(FakeGateway([high()])).evaluate_lesson(
                sample(), captured=captured(process=False, quiz=quiz))
            self.assertEqual(report["scores"]["interaction_quality"], expected)

    def test_evaluate_lesson_prompt_names_all_exact_score_keys(self) -> None:
        gateway = FakeGateway([high()])
        G5DeepJudge(gateway).evaluate_lesson(sample(), captured=captured())
        prompt = gateway.calls[0]["prompt"]
        for dimension in DIMENSIONS:
            with self.subTest(dimension=dimension):
                self.assertIn(f'"{dimension}":3.5', prompt)

    def test_evaluate_lesson_ignores_negated_redlines_and_nested_scores(self) -> None:
        response = high(["REDLINE_1_MATH_ERROR: 无", "REDLINE_3_STATIC_OR_FAULTED_STAGE: 未触发"])
        response["scores"]["visual_causality"] = {"score": 3.5, "reason": "画面推导清楚"}
        report = G5DeepJudge(FakeGateway([response])).evaluate_lesson(sample(), captured=captured())
        self.assertEqual(report["redlines"], [])
        self.assertEqual(report["scores"]["visual_causality"], 3.5)
        self.assertEqual(report["status"], "PASS")
        self.assertEqual(report["overallScore"], 3.5)

    def test_av_v1_summary_uses_stem(self) -> None:
        summary = _summarize_lesson_for_judge({"bundle": {"stem": "原始题干", "problemText": "备用题干"}})
        self.assertEqual(summary["stem"], "原始题干")

    def test_av_v1_clip_timeline_and_invalid_cue_fallback(self) -> None:
        lesson = {"version": "av_v1", "plan": {"clips": [
            {"text": "第一句", "durationMs": 1000, "gapAfterMs": 200},
            {"text": "第二句", "trimStartMs": 100, "trimEndMs": 600}],
            "cues": [{"startMs": None, "endMs": None}]}}
        self.assertEqual(_summarize_lesson_for_judge(lesson)["subtitles"], [
            {"text": "第一句", "startMs": 0.0, "endMs": 1000.0},
            {"text": "第二句", "startMs": 1200.0, "endMs": 1700.0}])
        telemetry = extract_objective_telemetry(lesson)
        self.assertEqual(telemetry["cue_count"], 2)
        self.assertEqual(telemetry["first_visual_cue_ms"], 0.0)
        self.assertEqual(telemetry["max_inter_cue_gap_ms"], 200.0)

    def test_evaluate_lesson_caps_frame_images_and_catalog_together(self) -> None:
        gateway = FakeGateway([high()])
        G5DeepJudge(gateway).evaluate_lesson(sample(), captured=captured(count=14))
        self.assertEqual(len(gateway.calls[0]["images"]), 12)
        self.assertIn('"frameIndex": 12', gateway.calls[0]["prompt"])
        self.assertNotIn('"frameIndex": 13', gateway.calls[0]["prompt"])

    def test_shared_execution_ledger_keeps_returned_reports_call_scoped(self) -> None:
        ledger = ExecutionLedger()
        gateway = FakeGateway([high(), high(), {"verdict": "first"}, {"verdict": "second"}])
        judge = G5DeepJudge(gateway)
        first = judge.evaluate_lesson(sample(), captured=captured(), ledger=ledger)
        second = judge.evaluate_lesson(sample(), captured=captured(), ledger=ledger)
        pair = judge.compare_pair(sample(), sample(), captured_a=captured(), captured_b=captured(),
                                  swap_check=True, ledger=ledger)
        self.assertEqual(first["executionLedger"]["total_calls"], 1)
        self.assertEqual(second["executionLedger"]["total_calls"], 1)
        self.assertEqual(pair["executionLedger"]["total_calls"], 2)
        self.assertEqual(ledger.summary()["total_calls"], 4)

    def test_compare_pair_uses_policy_route_and_hides_schema_version(self) -> None:
        policy = {"routing_policy": {"judgeModelByGenerator": {
            "gemini": {"provider": "dashscope", "model": "policy-pair"}}}}
        gateway = FakeGateway([{"verdict": "tie"}])
        first, second = captured(), captured()
        first["telemetry"]["schema_version"] = "btp.v3.1"
        second["telemetry"]["schema_version"] = "av_v1"
        G5DeepJudge(gateway, policy_bundle=policy).compare_pair(
            sample(), sample(), captured_a=first, captured_b=second,
            generator_providers=("gemini", "gemini"), swap_check=False)
        self.assertEqual((gateway.calls[0]["provider"], gateway.calls[0]["model"]),
                         ("dashscope", "policy-pair"))
        self.assertNotIn("schema_version", gateway.calls[0]["prompt"])
        self.assertEqual(first["telemetry"]["schema_version"], "btp.v3.1")

    def test_compare_pair_swap_consistent_winner_tie_and_position_bias_detection(self) -> None:
        scenarios = (("first", "second", "A", True, False, "A"),
                     ("first", "first", "tie", False, True, None),
                     ("first", "tie", "tie", False, False, "A"))
        for v1, v2, winner, consistent, bias, leaning in scenarios:
            gateway = FakeGateway([{"verdict": v1}, {"verdict": v2}])
            result = G5DeepJudge(gateway).compare_pair(sample(), sample(),
                                                        captured_a=captured(count=8), captured_b=captured(count=8))
            self.assertEqual((result["winner"], result["swapConsistent"],
                              result["positionBiasDetected"], result["leaning"]),
                             (winner, consistent, bias, leaning))
            self.assertTrue(all(len(call["images"]) <= 10 for call in gateway.calls))
            for call in gateway.calls:
                self.assertNotIn("u01_trees_both_ends", call["prompt"])
                self.assertNotIn("gemini", call["prompt"])
                self.assertNotIn("qwen", call["prompt"])
                self.assertNotIn("cacheKey", call["prompt"])

    def test_rehash_and_resign_v31_variants_remain_btp_trusted(self) -> None:
        cases = build_calibration_cases(ROOT, KEY)
        variants = [case["B"]["bundle"] for case in cases if case["variant"]]
        self.assertEqual(len(variants), 4)
        for bundle in variants:
            result = validate_trusted_btp_bundle(bundle, lambda item: trusted(item, KEY)["valid"])
            self.assertTrue(result["valid"], result)

    def test_calibrate_offline_smoke_runs_all_5_classes(self) -> None:
        report = run_calibration(offline_smoke=True)
        self.assertEqual(report["classCount"], 5)
        self.assertEqual(report["comparisonCount"], 6)
        self.assertEqual(len(report["caseChecks"]), 6)
        self.assertIn("executionLedger", report)
        self.assertIn("swapConsistencyRate", report)
        self.assertIn("positionBiasCount", report)
        self.assertTrue(report["syntheticEvidence"])

    def test_parser_and_anonymous_summary(self) -> None:
        self.assertEqual(_parse_json_object("```json\n{\"ok\":true}\n```"), {"ok": True})
        self.assertEqual(_parse_json_object("note {\"ok\":true} tail"), {"ok": True})
        with self.assertRaisesRegex(ValueError, "INVALID_JUDGE_JSON"):
            _parse_json_object("[]")
        payload = copy.deepcopy(sample())
        payload["bundle"]["gateResults"] = [{"score": 4}]
        summary = _summarize_lesson_for_judge(payload, anonymize=True)
        text = json.dumps(summary, ensure_ascii=False)
        self.assertNotIn("gateResults", text)
        self.assertNotIn("cacheKey", text)


if __name__ == "__main__":
    unittest.main()
