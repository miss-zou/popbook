from __future__ import annotations

import copy
import hashlib
import json
import os
import tempfile
import time
import unittest
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import quote
from unittest.mock import patch

from server.agent_memory_store import AgentMemoryStore
from server.av_director_v31.catalog_prompt import PRIMITIVES, catalog_prompt, focused_scene_catalog_prompt
from server.av_director_v31.director import TeachingDirector
from server.av_director_v31.gates import (
    _validate_primitive_config, answer_leaks_for_context, digest, evaluate_gates, sign, trusted,
)
from server.av_director_v31.orchestrator import LessonOrchestrator, _normalize_interaction_gates, _scene_shape
from server.btp_schema import validate_trusted_btp_bundle
from server.cue_precompiler import precompile_marked_spoken_text

FIXTURE = Path(__file__).resolve().parent.parent / "contracts/btp_v3_1/fixtures/valid_tier1.json"
STEM = "前面有四人，后面有五人，连同自己共有几人？"
KEY = b"offline-unit-test-key"


def solution() -> dict:
    value = copy.deepcopy(json.loads(FIXTURE.read_text())["input"]["verifiedSolution"])
    value["stage0Warmup"] = {"knownConditions": ["前面四人", "后面五人"],
                             "coreQuestion": "连同自己一共有多少人？", "unitReminder": "单位是人"}
    value["solutionHash"] = digest({k: v for k, v in value.items() if k != "solutionHash"})
    return value


def plan() -> dict:
    return {"cognitiveDifficulty": "理解自己也在总数里", "primitiveId": "object_cluster",
            "acts": [{"name": label} for label in ("审题建模", "分组观察", "列式推导", "逆向检验")],
            "stateContracts": [{"stateId": "all", "invariant": "总人数不变",
                                "entryState": {"visible": "known"}, "exitState": {"visible": "all"}}],
            "interactionGates": [{"gateId": "ask1", "cueId": "c2",
                                  "prompt": "自己要算进去吗？", "options": ["要", "不要"],
                                  "correctOptionIndex": 0, "gentleHint": "再数数自己。"}]}


def script() -> dict:
    return {"learningObjectives": ["数清总人数并理解自己的位置"], "stateContracts": [],
            "segments": [
                {"segmentId": "seg1", "markedSpokenText": "先看<cue id=\"c1\">前面四人</cue>。",
                 "displaySubtitles": "前面 4 人。", "spans": [{"cueId": "c1", "intent": "前排出现"}],
                 "interactions": [], "expectedRelations": ["已知前排"]},
                {"segmentId": "seg2", "markedSpokenText": "再看<cue id=\"c2\">后面五人</cue>，还有自己，一共十人。",
                 "displaySubtitles": "后面 5 人，加自己，4+5+1=10 人。",
                 "spans": [{"cueId": "c2", "intent": "后排出现"}],
                 "interactions": [{"gateId": "ask1", "intent": "选择是否计入自己"}],
                 "expectedRelations": ["总数包含自己"]},
                {"segmentId": "seg3",
                 "markedSpokenText": "<cue id=\"c3\">观察关系</cue>。先看清每个数量表示什么，再把题目中的变化分成连续的小步；每一步都用前面已经确认的数量作为起点，不添加题目没有给出的条件。遇到相等、剩下或者倍数关系时，先说明比较的标准，再检查移动前后是否保持同一个总量。最后把得到的结果代回原题，逐条核对已知条件和所求问题是否一致，并用自己的话说明理由。",
                 "displaySubtitles": "观察：先找已知，再核对关系，最后逆向检查。",
                 "spans": [{"cueId": "c3", "intent": "回顾数量关系"}],
                 "interactions": [], "expectedRelations": ["结果满足全部已知条件"]}]}


def scene() -> dict:
    tree = {"primitiveId": "object_cluster", "subMode": "queue_group", "durationMs": 6000,
            "knownPills": [{"text": "前面 $sol.entities.frontCount 人"},
                           {"text": "后面 $sol.entities.backCount 人"}],
            "formulas": [{"cueId": "c2", "unlockMs": 4000, "prefix": "前后人数",
                          "tokens": [{"text": "$sol.entities.frontCount"}, {"text": "+"},
                                     {"text": "$sol.entities.backCount"}]},
                         {"cueId": "c3", "unlockMs": 5000, "prefix": "总人数",
                          "tokens": [{"text": "$sol.entities.frontCount"}, {"text": "+"},
                                     {"text": "$sol.entities.backCount"}, {"text": "+"},
                                     {"text": "$sol.entities.selfCount"}, {"text": "="},
                                     {"text": "$sol.entities.totalPeople"}]}],
            "clusterConfig": {"mode": "queue_group", "segments": [
                {"key": "front", "cueId": "c1", "count": "$sol.entities.frontCount", "color": "#2563EB",
                 "startMs": 0, "endMs": 1500, "labelText": "前面", "labelPlacement": "topLeft"},
                {"key": "self", "cueId": "c2", "count": "$sol.entities.selfCount", "color": "#059669",
                 "startMs": 1500, "endMs": 2500, "labelText": "自己", "labelPlacement": "topRight"},
                {"key": "back", "cueId": "c2", "count": "$sol.entities.backCount", "color": "#EA580C",
                 "startMs": 2500, "endMs": 3500, "labelText": "后面", "labelPlacement": "bottomCenter"}],
                              "convergeStartMs": 3700, "convergeEndMs": 4500,
                              "totalGroupKey": "all"}}
    return {"sceneId": "scene1", "tier": "tier1_ir", "sceneTree": tree,
            "dataBindings": {"front": "$sol.entities.frontCount", "self": "$sol.entities.selfCount",
                             "back": "$sol.entities.backCount", "total": "$sol.entities.totalPeople"},
            "interactionGates": plan()["interactionGates"]}


class FakeTTS:
    calls = 0

    def synthesize_v31(self, marked_spoken_text, display_subtitles=None, pause_after_ms=0,
                       max_chunk_chars=None):
        self.calls += 1
        pre = precompile_marked_spoken_text(marked_spoken_text)
        assert pre.ok
        cues = []
        for i, cue in enumerate(pre.cues):
            cues.append({"cueId": cue.cue_id, "startMs": 500 + i * 2000,
                         "endMs": 1200 + i * 2000,
                         "startCodepoint": cue.start_codepoint,
                         "endCodepoint": cue.end_codepoint})
        wav = b"RIFF-unit-test-audio"
        aligned = {"audioHash": hashlib.sha256(wav).hexdigest(), "durationMs": 6000,
                   "sampleRate": 24000, "cleanText": pre.clean_text, "cues": cues,
                   "transforms": [{"sourceStartMs": 0, "outputStartMs": 0, "durationMs": 6000}],
                   "provider": "offline-aligned", "model": "fixture", "precision": "character"}
        return SimpleNamespace(aligned_audio=aligned, wav_bytes=wav,
                               audio_url="/api/v1/tts/aligned-audio/" + aligned["audioHash"])


class FakeGateway:
    def __init__(self):
        self.calls = []
        self.scene = scene()
        self.script = script()
        self.repair_scene = None
        self.repair_script = None

    def _answer(self, name, provider):
        self.calls.append((name, provider))
        value = {"plan_pedagogy": plan(), "generate_av_script": self.script,
                 "generate_scene": self.scene, "repair_artifact":
                 {"sceneArtifact": self.repair_scene or self.scene,
                  **({"avScript": self.repair_script} if self.repair_script else {})}}[name]
        return SimpleNamespace(parsed_json=copy.deepcopy(value))

    def plan_pedagogy(self, prompt, **kw): return self._answer("plan_pedagogy", kw["provider"])
    def generate_av_script(self, prompt, **kw): return self._answer("generate_av_script", kw["provider"])
    def generate_scene(self, prompt, **kw): return self._answer("generate_scene", kw["provider"])
    def repair_artifact(self, prompt, **kw): return self._answer("repair_artifact", kw["provider"])


class DirectorTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.gateway = FakeGateway()
        self.tts = FakeTTS()
        self.orch = LessonOrchestrator(memory=AgentMemoryStore(str(Path(self.tmp.name) / "memory.sqlite")),
                                       gateway=self.gateway, tts=self.tts, solver=lambda _: solution(),
                                       signing_key=KEY)

    def test_director_model_env_matches_cache_version(self):
        with patch.dict(os.environ, {"BIVVIA_DIRECTOR_MODEL": "qwen-plus"}):
            self.assertEqual(TeachingDirector(self.gateway).model,
                             self.orch._versions("dashscope", "")[0])
            self.assertEqual(self.orch._versions("dashscope", "")[0], "qwen-plus")
            self.assertEqual(self.orch._versions("dashscope", "custom")[0], "custom")

    def test_solution_single_flight_for_same_stem(self):
        lock = threading.Lock()
        calls = []
        def slow_solver(stem):
            with lock:
                calls.append(stem)
            time.sleep(0.05)
            return solution()
        self.orch.solver = slow_solver
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(self.orch._solution, [STEM] * 6))
        self.assertEqual(len(calls), 1)
        self.assertTrue(all(result["status"] == "verified" for result in results))

    def test_practice_generator_exception_returns_offline_variant(self):
        from server.api import PopbookGatewayService
        def broken(*args, **kwargs):
            raise RuntimeError("upstream unavailable")
        api = PopbookGatewayService(similar_practice_generator=broken,
                                    rate_limit_enabled=False, log_dir=Path(self.tmp.name))
        code, response = api.dispatch("POST", "/api/v1/practice/similar",
                                      json.dumps({"stem": STEM, "title": "排队人数"}, ensure_ascii=False).encode())
        self.assertEqual(code, 200)
        self.assertEqual(response["status"], "OK")
        self.assertNotEqual(response["problem_item"]["stemText"], STEM)

    def test_seed_prebuilt_lesson_resigns_and_preserves_audio(self):
        source = Path(__file__).resolve().parent.parent / "public/av_lessons/v31_unseen/u01_trees_both_ends.json"
        lesson = json.loads(source.read_text(encoding="utf-8"))
        stem = lesson["bundle"]["problemSpec"]["statementText"]
        lesson_dir = Path(self.tmp.name) / "lessons"
        lesson_dir.mkdir()
        (lesson_dir / source.name).write_text(json.dumps(lesson, ensure_ascii=False), encoding="utf-8")
        self.assertEqual(self.orch._seed_prebuilt_v31_lessons(lesson_dir), 1)
        hit = self.orch.get(stem)
        self.assertEqual(hit["status"], "ok")
        self.assertTrue(hit["cacheHit"])
        self.assertEqual(hit["audioUrl"], lesson["audioUrl"])
        self.assertEqual(self.orch._seed_prebuilt_v31_lessons(lesson_dir), 0)

    def test_40_catalog_and_spoken_normalization(self):
        self.assertEqual(len(PRIMITIVES), 40)
        director = TeachingDirector(self.gateway)
        self.gateway._answer = lambda name, provider: SimpleNamespace(parsed_json={
            **script(), "segments": [{**script()["segments"][0],
                                      "markedSpokenText": "<cue id=\"c1\">12 + 8 = 20，3/4 × 50%</cue>"}]})
        value = director.generate_av_script(STEM, solution(), plan(), enforce_length=False)
        spoken = value["segments"][0]["markedSpokenText"]
        self.assertTrue(precompile_marked_spoken_text(spoken).ok)
        self.assertNotIn("12", spoken)
        self.assertEqual(value["segments"][0]["displaySubtitles"], "前面 4 人。")

    def test_director_enforces_total_spoken_length(self):
        director = TeachingDirector(self.gateway)
        value = director.generate_av_script(STEM, solution(), plan())
        clean = "".join(precompile_marked_spoken_text(seg["markedSpokenText"]).clean_text
                        for seg in value["segments"])
        self.assertGreaterEqual(len(clean), 150)
        self.assertLessEqual(len(clean), 260)

    def test_stage0_and_cache_and_trusted_bundle(self):
        warm = self.orch.stage0(STEM)
        self.assertEqual(warm["status"], "stage0_ready")
        self.assertNotIn("十人", json.dumps(warm, ensure_ascii=False))
        first = self.orch.generate(STEM)
        self.assertEqual(first["status"], "ok", first)
        self.assertFalse(first["cacheHit"])
        self.assertTrue(validate_trusted_btp_bundle(first["bundle"],
                        lambda b: trusted(b, KEY)["valid"])["valid"])
        self.assertEqual([g["status"] for g in first["bundle"]["gateResults"]], ["PASS"] * 5)
        calls = len(self.gateway.calls)
        audio_calls = self.tts.calls
        start = time.perf_counter()
        second = self.orch.generate(STEM)
        self.assertEqual(second["status"], "ok", second)
        self.assertTrue(second["cacheHit"])
        self.assertEqual(second["executionLedger"]["total_calls"], 0)
        self.assertIsNone(second["policyBundleVersion"])
        self.assertLess((time.perf_counter() - start) * 1000, 1500)
        self.assertEqual(len(self.gateway.calls), calls)
        self.assertEqual(self.tts.calls, audio_calls)

    def test_focused_catalog_keeps_all_choices_and_scene_can_reselect(self):
        prompt = focused_scene_catalog_prompt("segment_bar")
        for primitive in PRIMITIVES:
            self.assertIn(f"- {primitive}:", prompt)
        self.assertIn("允许自主改选其他合法 primitiveId", prompt)
        self.assertIn("object_cluster", prompt)
        self.assertIn("bars 为 2–8 项", prompt)
        self.assertEqual(focused_scene_catalog_prompt("unknown"), catalog_prompt())
        original = self.gateway.plan_pedagogy
        def choose_bar(prompt_text, **kw):
            response = original(prompt_text, **kw)
            response.parsed_json["primitiveId"] = "segment_bar"
            return response
        self.gateway.plan_pedagogy = choose_bar
        result_value = self.orch.generate(STEM)
        self.assertEqual(result_value["status"], "ok", result_value)
        self.assertEqual(result_value["bundle"]["sceneArtifact"]["sceneTree"]["primitiveId"], "object_cluster")
        self.assertEqual([g["status"] for g in result_value["bundle"]["gateResults"]], ["PASS"] * 5)

    def test_deep_cache_admission_resigns_and_persists_real_score(self):
        self.orch.require_g5_deep_for_cache = True
        fast = self.orch.generate(STEM)
        self.assertEqual(fast["status"], "ok", fast)
        self.assertEqual(fast["qualificationTier"], "playable_fast")
        self.assertFalse(fast["cacheAdmitted"])
        self.assertFalse(fast["bundle"]["approvedArtifact"]["cacheEligible"])
        self.assertTrue(trusted(fast["bundle"], KEY)["valid"])
        self.assertEqual(self.orch.get(STEM)["status"], "miss")
        report = {"status": "PASS", "overallScore": 3.85,
                  "scores": {"visual_causality": 2.5, "av_sync": 4.0, "readability": 4.0}}
        rejected = self.orch.admit_to_global_cache(STEM, "dashscope", "", fast["bundle"],
                                                    fast["audioUrl"], report)
        self.assertEqual(rejected["reason"], "G5_DEEP_THRESHOLD_NOT_MET")
        self.assertEqual(self.orch.get(STEM)["status"], "miss")
        report["scores"]["visual_causality"] = 3.5
        admitted = self.orch.admit_to_global_cache(STEM, "dashscope", "", fast["bundle"],
                                                    fast["audioUrl"], report)
        self.assertEqual(admitted["qualificationTier"], "exemplar_eligible")
        self.assertTrue(trusted(admitted["bundle"], KEY)["valid"])
        self.assertTrue(validate_trusted_btp_bundle(admitted["bundle"],
                        lambda b: trusted(b, KEY)["valid"])["valid"])
        found = self.orch.memory.get_verified_lesson(STEM, *self.orch._versions("dashscope", ""))
        self.assertEqual(found["overall_score"], 3.85)
        self.assertEqual(self.orch.get(STEM)["status"], "ok")

    def test_deep_cache_rejects_signed_bundle_for_another_problem(self):
        other_stem = "前面有三人，后面有五人，连同自己共有几人？"
        self.orch.require_g5_deep_for_cache = True
        fast = self.orch.generate(STEM)
        self.assertEqual(fast["status"], "ok", fast)
        self.assertTrue(trusted(fast["bundle"], KEY)["valid"])
        report = {"status": "PASS", "overallScore": 4.0,
                  "scores": {"visual_causality": 4.0, "av_sync": 4.0,
                             "readability": 4.0}}
        with self.assertRaisesRegex(ValueError, "^UNTRUSTED_BUNDLE$"):
            self.orch.admit_to_global_cache(other_stem, "dashscope", "",
                                            fast["bundle"], fast["audioUrl"], report)
        self.assertEqual(self.orch.get(other_stem)["status"], "miss")

    def test_deep_cache_none_evidence_and_readmission_has_one_deep_gate(self):
        self.orch.require_g5_deep_for_cache = True
        fast = self.orch.generate(STEM)
        self.assertEqual(fast["status"], "ok", fast)
        report = {"status": "PASS", "overallScore": 4.0,
                  "scores": {"visual_causality": 4.0, "av_sync": 4.0,
                             "readability": 4.0}, "evidenceRefs": None}
        first = self.orch.admit_to_global_cache(STEM, "dashscope", "", fast["bundle"],
                                                fast["audioUrl"], report)
        self.assertEqual(first["status"], "admitted")
        second = self.orch.admit_to_global_cache(STEM, "dashscope", "", first["bundle"],
                                                 fast["audioUrl"], report)
        self.assertEqual(second["status"], "admitted")
        deep_gates = [gate for gate in second["bundle"]["gateResults"]
                      if gate["gateId"] == "G5-Deep"]
        self.assertEqual(len(deep_gates), 1)
        self.assertEqual(deep_gates[0]["evidenceRefs"], [])
        self.assertTrue(trusted(second["bundle"], KEY)["valid"])

    def test_active_policy_routes_filters_lessons_and_rolls_back(self):
        memory = self.orch.memory
        lesson_id = memory.record_agent_lesson("G3_REJECT", "通用", "关系画错", "图元不合适",
                                               "先画交叠关系", 1)
        memory.record_regression_run("lesson-proof", "m4", 1, 1, 0)
        memory.promote_agent_lesson(lesson_id, "teacher-a", True, "lesson-proof")
        memory.upsert_golden_exemplar("policy-example", "通用", ["关系"], STEM,
                                      {"method": "先观察交叠"}, ["object_cluster"], 4.0)
        memory.upsert_golden_exemplar("policy-other", "通用", ["关系"], STEM,
                                      {"method": "先数总量"}, ["segment_bar"], 4.0)
        def release(version, lessons, exemplars, routed):
            item = memory.register_policy_bundle(version, prompt_version="m4", contract_version="m4",
                                                 promoted_lesson_ids=lessons, exemplar_ids=exemplars,
                                                 routing_policy={"defaultModelByProvider": {"dashscope": routed}})
            run = "run-" + version
            memory.record_regression_run(run, "m4", 1, 1, 0, candidate_hash=item["bundle_hash"])
            memory.activate_policy_bundle(version, approved_by="teacher-b",
                                          regression_run_id=run, expected_bundle_hash=item["bundle_hash"])
        release("policy-a", [lesson_id], ["policy-example"], "qwen-policy-a")
        captured = []
        original = self.gateway.plan_pedagogy
        def capture(prompt_text, **kw):
            captured.append((prompt_text, kw["model"]))
            return original(prompt_text, **kw)
        self.gateway.plan_pedagogy = capture
        self.orch.require_g5_deep_for_cache = True
        first = self.orch.generate(STEM)
        self.assertEqual(first["status"], "ok", first)
        self.assertEqual(first["policyBundleVersion"], "policy-a")
        self.assertIn("先画交叠关系", captured[-1][0])
        self.assertIn("policy-example", captured[-1][0])
        self.assertEqual(captured[-1][1], "qwen-policy-a")
        self.assertGreaterEqual(first["executionLedger"]["total_calls"], 3)
        release("policy-b", [], ["policy-other"], "qwen-policy-b")
        second = self.orch.generate(STEM)
        self.assertEqual(second["policyBundleVersion"], "policy-b")
        self.assertNotIn("先画交叠关系", captured[-1][0])
        self.assertIn("policy-other", captured[-1][0])
        self.assertNotIn("policy-example", captured[-1][0])
        self.assertEqual(captured[-1][1], "qwen-policy-b")
        memory.rollback_policy_bundle("policy-a", approved_by="teacher-c", reason="恢复旧版")
        third = self.orch.generate(STEM)
        self.assertEqual(third["policyBundleVersion"], "policy-a")
        self.assertIn("先画交叠关系", captured[-1][0])

    def test_provider_hot_switch(self):
        self.assertEqual(self.orch.generate(STEM, provider="dashscope")["status"], "ok")
        self.assertEqual(self.orch.generate(STEM, provider="gemini")["status"], "ok")
        self.assertIn(("plan_pedagogy", "dashscope"), self.gateway.calls)
        self.assertIn(("plan_pedagogy", "gemini"), self.gateway.calls)

    def test_each_gate_rejects(self):
        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), scene())
        cases = [
            ("G1", lambda b: b["alignedAudio"].update(cleanText="错位")),
            ("G2", lambda b: b["avScript"]["segments"][1].update(displaySubtitles="4+5+1=12 人")),
            ("G3", lambda b: b["sceneArtifact"]["sceneTree"].update(primitiveId="not_supported")),
            ("G3", lambda b: b["sceneArtifact"]["sceneTree"].update(params={"count": 12})),
            ("G4-Lite", lambda b: b["sceneArtifact"]["sceneTree"].update(
                knownPills=[{"text": str(i)} for i in range(4)])),
            ("G5-Fast", lambda b: b["compiledTimeline"]["subtitles"][0].update(text="十人")),
        ]
        for gate, mutate in cases:
            with self.subTest(gate=gate):
                bad = copy.deepcopy(bundle)
                mutate(bad)
                results = evaluate_gates(bad, KEY)
                target = next(x for x in results if x["gateId"] == gate)
                self.assertEqual(target["status"], "REJECT", results)

    def test_compiled_times_are_measured_cue_times(self):
        original = scene()
        original["sceneTree"]["formulas"][0]["unlockMs"] = 50
        original["sceneTree"]["clusterConfig"]["segments"][1]["startMs"] = 20
        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), original)
        tree = bundle["sceneArtifact"]["sceneTree"]
        self.assertEqual(tree["clusterConfig"]["segments"][1]["startMs"], 2500)
        # On-beat formula unlock (cue.startMs + 80ms) aligns with speech onset instead of lagging 700ms after cue end
        self.assertEqual(tree["formulas"][0]["unlockMs"], 2580.0)
        self.assertEqual(bundle["compiledTimeline"]["pausePointsMs"], [3200])
        self.assertNotIn("cueId", tree["formulas"][0])
        self.assertEqual(bundle["compiledTimeline"]["tracks"][2]["channel"], "visibleFormulaCount")
        # Progress track uses piecewise cue-locked keyframes rather than a single blind linear ramp
        progress_kfs = bundle["compiledTimeline"]["tracks"][0]["keyframes"]
        self.assertGreaterEqual(len(progress_kfs), 4)
        self.assertEqual(progress_kfs[-1]["value"], 1)

    def test_v31_4_auto_heal_missing_parens_and_f09_space_strip(self):
        from server.av_director_v31.orchestrator import _auto_heal_missing_parens_in_text
        from server.cue_precompiler import normalize_marked_spoken_math
        from server.tts_provider_adapter import _apply_pcm16_edge_fade
        import struct

        self.assertEqual(_auto_heal_missing_parens_in_text("12 - 5 + 3 = 4"), "12 - (5 + 3) = 4")
        self.assertEqual(_auto_heal_missing_parens_in_text("300 ÷ 60 + 40 = 3"), "300 ÷ (60 + 40) = 3")
        self.assertEqual(_auto_heal_missing_parens_in_text("12 - 5 + 3 = 10"), "12 - 5 + 3 = 10")
        spoken = normalize_marked_spoken_math("妈妈买了 <cue id=\"c1\">18 个苹果</cue>，平均分成 3 份。")
        self.assertNotIn("十八 个", spoken)
        self.assertNotIn("买了 十八", spoken)
        self.assertIn('<cue id="c1">十八个苹果</cue>', spoken)
        pcm = struct.pack("<400h", *([10000] * 400))
        faded = _apply_pcm16_edge_fade(pcm, 24000, fade_ms=8.0)
        self.assertEqual(len(faded), len(pcm))
        first_sample = struct.unpack("<h", faded[:2])[0]
        mid_sample = struct.unpack("<h", faded[400:402])[0]
        self.assertEqual(first_sample, 0)
        self.assertEqual(mid_sample, 10000)

    def test_multiple_bound_primitive_configs_pass_all_fast_gates(self):
        configs = [
            ("segment_bar", "sum_diff", {"bars": [
                {"label": "甲", "value": "$sol.entities.frontCount"},
                {"label": "乙", "value": "$sol.entities.backCount"},
                {"label": "自己", "value": "$sol.entities.selfCount"}]}),
            ("segment_bar", "sum_diff", {"baseValue": "$sol.entities.frontCount",
             "diffValue": "$sol.entities.barDiff", "totalValue": "$sol.entities.totalPeople",
             "remainEqualSum": "$sol.entities.equalSum", "labelA": "甲", "labelB": "乙",
             "unitSuffix": "人", "diffMarkLabel": "差", "diffDetachedLabel": "移开差额",
             "equalResolvedLabel": "相等", "groupKeys": {"base": "a", "diff": "b", "total": "all"}}),
            ("fraction_pie_grid", None, {"totalParts": "$sol.entities.frontCount",
             "removedParts": "$sol.entities.selfCount", "remainParts": "$sol.entities.fractionRemain",
             "removedLegendText": "取走", "remainLegendText": "剩余",
             "groupKeys": {"whole": "a", "removed": "b", "remain": "c"}}),
            ("interval_boundary_ruler", "both_ends", {"mode": "both_ends",
             "intervalCount": "$sol.entities.frontCount", "unitLengthLabel": "一步",
             "pairBadgeFormatter": "第{0}段", "nodeLabelFormatter": "第{0}点",
             "closingBadgeText": "终点", "segmentColors": ["#2563EB"],
             "topStatusAt": "配对", "bottomSummaryAt": "数端点"}),
            ("dual_motion_track", "meet_opposite", {"mode": "meet_opposite",
             "totalDistance": "$sol.entities.totalPeople", "leftRate": "$sol.entities.frontCount",
             "rightRate": "$sol.entities.backCount", "stepCount": "$sol.entities.selfCount",
             "leftVectorBadge": "甲", "rightVectorBadge": "乙", "convergeFlagBadge": "相遇",
             "distanceUnitSuffix": "米", "topStatusAt": "移动", "bottomSummaryAt": "求路程"}),
            ("pattern_cycle_gnomon", "periodic_group", {"mode": "periodic_group",
             "totalCount": "$sol.entities.totalPeople",
             "cycleStates": "$sol.entities.cycleStates",
             "legendPrefix": "周期", "groupTagFormatter": "第{0}组",
             "remainderGroupTag": "余数", "targetCalloutText": "目标",
             "topStatusAt": "逐组数", "bottomSummaryAt": "看余数"}),
            ("pattern_cycle_gnomon", "periodic_group", {"mode": "periodic_group",
             "totalCount": "$sol.entities.totalPeople",
             "cycleStates": ["红", "黄", "蓝", "绿"],
             "legendPrefix": "周期", "groupTagFormatter": "第{0}组",
             "remainderGroupTag": "余数", "targetCalloutText": "目标",
             "topStatusAt": "逐组数", "bottomSummaryAt": "看余数"}),
        ]
        for primitive, mode, config in configs:
            with self.subTest(primitive=primitive):
                candidate = scene()
                tree = candidate["sceneTree"]
                tree.pop("clusterConfig")
                tree["primitiveId"] = primitive
                if mode:
                    tree["subMode"] = mode
                else:
                    tree.pop("subMode")
                tree["primitiveConfig"] = {**config, "cueId": "c1", "startMs": 9999}
                sol = solution()
                sol["entities"].update(barDiff=2, equalSum=8, fractionRemain=3,
                                       cycleStates='["甲","乙"]')
                if primitive == "interval_boundary_ruler":
                    sol["entities"]["totalPeople"] = 5
                    sol["entities"]["answerTotal"] = 10
                    tree["formulas"][0] = {"cueId": "c2", "unlockMs": 4000, "prefix": "端点",
                        "tokens": [{"text": "$sol.entities.frontCount"}, {"text": " + 1 = "},
                                   {"text": "$sol.entities.totalPeople"}]}
                    tree["formulas"][1]["tokens"][-1]["text"] = "$sol.entities.answerTotal"
                sol["solutionHash"] = digest({k: v for k, v in sol.items() if k != "solutionHash"})
                bundle, _ = self.orch._build(STEM, sol, plan(), script(), candidate)
                bound = bundle["sceneArtifact"]["sceneTree"]["primitiveConfig"]
                self.assertEqual(bound["startMs"], 0)
                self.assertEqual(bound["endMs"], 1200)
                self.assertNotIn("cueId", bound)
                results = evaluate_gates(bundle, KEY)
                self.assertEqual([item["status"] for item in results], ["PASS"] * 5, results)

    def test_interaction_gates_are_normalized_against_real_cues(self):
        cues = [{"cueId": "c1"}, {"cueId": "c2"}, {"cueId": "c3"}]
        gates = _normalize_interaction_gates([
            {"gateId": "ask", "prompt": "哪一项数量正确？", "correctIndex": 2, "hint": "再观察",
             "options": ["甲", "乙", "丙", "丁"], "cueId": "missing"},
        ], cues)
        self.assertEqual(len(gates[0]["options"]), 3)
        self.assertIn("丙", gates[0]["options"])
        self.assertEqual(gates[0]["options"][gates[0]["correctOptionIndex"]], "丙")
        self.assertEqual(gates[0]["gentleHint"], "再观察")
        self.assertEqual(gates[0]["cueId"], "c2")
        with self.assertRaisesRegex(ValueError, "INVALID_INTERACTION_GATE"):
            _normalize_interaction_gates([
                {"gateId": "bad", "prompt": "？", "options": ["只有一个"], "cueId": "c1",
                 "correctOptionIndex": 0, "gentleHint": "再想"},
            ], cues)
        self.assertEqual(_normalize_interaction_gates([], cues), [])

    def test_color_answer_in_known_cycle_requires_explicit_conclusion(self):
        answer = {"value": "蓝", "displayText": "蓝", "unit": ""}
        stem = "一串彩珠按红、黄、蓝、绿循环排列。"
        self.assertFalse(answer_leaks_for_context(answer, ["周期：红、黄、蓝、绿"], stem))
        self.assertFalse(answer_leaks_for_context(answer, ["第19颗的位置需要计算"], stem))
        self.assertTrue(answer_leaks_for_context(answer, ["第19颗是蓝"], stem))
        self.assertTrue(answer_leaks_for_context(answer, ["所以答案是蓝"], stem))

    def test_known_pills_are_normalized_and_first_frame_leaks_are_rejected(self):
        candidate = scene()
        candidate["sceneTree"]["knownPills"] = ["前面四人", {"text": "后面五人"}]
        shaped = _scene_shape(candidate, plan(), solution()["entities"], STEM)
        self.assertEqual(shaped["sceneTree"]["knownPills"][0], {"text": "前面四人", "color": "#2563EB"})
        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), candidate)
        bundle["sceneArtifact"]["sceneTree"]["knownPills"] = [{"text": "一共十人", "color": "#2563EB"}]
        gates = evaluate_gates(bundle, KEY)
        self.assertEqual(next(g for g in gates if g["gateId"] == "G5-Fast")["errorCode"],
                         "FIRST_FRAME_ANSWER_LEAK")

    def test_signature_covers_problem_script_and_full_audio(self):
        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), scene())
        self.orch._audit(bundle)
        self.assertTrue(trusted(bundle, KEY)["valid"])
        for mutate in (
            lambda b: b["problemSpec"].update(statementText="篡改题干"),
            lambda b: b["problemSpec"]["sourceImage"]["crop"].update(width=17),
            lambda b: b["avScript"]["segments"][0].update(displaySubtitles="篡改字幕"),
            lambda b: b["alignedAudio"]["cues"][0].update(startMs=1),
            lambda b: b["alignedAudio"]["transforms"][0].update(durationMs=1),
        ):
            tampered = copy.deepcopy(bundle)
            mutate(tampered)
            self.assertFalse(trusted(tampered, KEY)["valid"])

    def test_formula_terminal_and_missing_derivation_are_rejected(self):
        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), scene())
        self.assertEqual(len(bundle["sceneArtifact"]["sceneTree"]["formulas"]), 2)
        track = next(t for t in bundle["compiledTimeline"]["tracks"] if t["channel"] == "visibleFormulaCount")
        self.assertTrue(any(k["value"] == 2 and k["timeMs"] < bundle["compiledTimeline"]["durationMs"]
                            for k in track["keyframes"]))
        one_line = copy.deepcopy(bundle)
        one_line["sceneArtifact"]["sceneTree"]["formulas"] = one_line["sceneArtifact"]["sceneTree"]["formulas"][:1]
        self.assertEqual(next(g["errorCode"] for g in evaluate_gates(one_line, KEY) if g["gateId"] == "G3"),
                         "MISSING_FINAL_DERIVATION")
        no_terminal = copy.deepcopy(bundle)
        no_terminal["compiledTimeline"]["tracks"][2]["keyframes"] = [
            {"timeMs": 0, "value": 0, "easing": "linear"},
            {"timeMs": no_terminal["compiledTimeline"]["durationMs"], "value": 2, "easing": "linear"},
        ]
        self.assertEqual(next(g["errorCode"] for g in evaluate_gates(no_terminal, KEY) if g["gateId"] == "G5-Fast"),
                         "FORMULA_TERMINAL_INCOMPLETE")

    def test_text_final_derivation_accepts_relation_without_equals(self):
        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), scene())
        bundle["verifiedSolution"]["finalAnswer"]["value"] = "蓝"
        final_row = bundle["sceneArtifact"]["sceneTree"]["formulas"][1]
        final_row["prefix"] = "第3颗 → "
        final_row["tokens"] = [{"text": "蓝色"}]
        g3 = next(g for g in evaluate_gates(bundle, KEY) if g["gateId"] == "G3")
        self.assertEqual(g3["status"], "PASS", g3)
        final_row["prefix"] = "第3颗 "
        self.assertEqual(next(g["errorCode"] for g in evaluate_gates(bundle, KEY) if g["gateId"] == "G3"),
                         "MISSING_FINAL_DERIVATION")

    def test_scene_shape_normalizes_only_safe_tier1_repair(self):
        for tier in (None, "tier1"):
            candidate = scene()
            if tier is None:
                candidate.pop("tier")
            else:
                candidate["tier"] = tier
            self.assertEqual(_scene_shape(candidate, plan())["tier"], "tier1_ir")
        for mutate in (
            lambda item: item.update(tier="tier2_sandbox"),
            lambda item: item.update(moduleCode="export default {}"),
            lambda item: item["sceneTree"].update(moduleCode="export default {}"),
            lambda item: item["sceneTree"].update(primitiveId="unknown"),
        ):
            candidate = scene()
            candidate.pop("tier")
            mutate(candidate)
            with self.assertRaisesRegex(ValueError, "INVALID_SCENE_TIER"):
                _scene_shape(candidate, plan())

    def test_polygon_edge_count_is_derived_from_verified_perimeter(self):
        sol = solution()
        sol["finalAnswer"] = {"value": 24, "displayText": "24 厘米", "unit": "厘米"}
        sol["entities"] = {"perimeter": 24, "rect_length": 8, "side_length": 4}
        candidate = scene()
        candidate["sceneTree"].pop("clusterConfig")
        candidate["sceneTree"].update(primitiveId="number_line_shape_2d", subMode="polygon_merge",
            primitiveConfig={"mode": "polygon_merge", "outerEdgeCount": "$sol.entities.rect_length",
                             "sideLengthLabel": "$sol.entities.side_length", "cueId": "c1"})
        shaped = _scene_shape(candidate, plan(), sol["entities"], STEM, sol)
        self.assertEqual(shaped["sceneTree"]["primitiveConfig"]["outerEdgeCount"],
                         "$sol.entities.derived_outer_edges")
        self.assertEqual(sol["entities"]["derived_outer_edges"], 6)
        self.assertEqual(_validate_primitive_config(candidate["sceneTree"]["primitiveConfig"],
                         sol["entities"], 6000, "number_line_shape_2d", "polygon_merge", {"c1"}, sol),
                         "INCONSISTENT_PRIMITIVE_QUANTITY")

    def test_queue_partial_segments_rejected_by_g3(self):
        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), scene())
        bundle["sceneArtifact"]["sceneTree"]["clusterConfig"]["segments"] = [
            bundle["sceneArtifact"]["sceneTree"]["clusterConfig"]["segments"][0]]
        self.assertEqual(next(g["errorCode"] for g in evaluate_gates(bundle, KEY) if g["gateId"] == "G3"),
                         "ENTITY_COUNT_MISMATCH")

    def test_v31_rate_limit_defaults_to_other_api_policy(self):
        from server.api import PopbookGatewayService
        api = PopbookGatewayService(v31_orchestrator=self.orch, daily_ai_limit=100)
        body = json.dumps({"stem": STEM}).encode()
        with patch.dict(os.environ, {"BIVVIA_PIPELINE": "v31"}):
            for _ in range(15):
                self.assertEqual(api.dispatch("POST", "/api/v1/v31/lesson/stage0", body,
                                              client_ip="198.51.100.9")[0], 200)
            self.assertEqual(api.dispatch("POST", "/api/v1/v31/lesson/stage0", body,
                                          client_ip="198.51.100.9")[0], 429)
            for _ in range(15):
                self.assertEqual(api.dispatch("POST", "/api/v1/v31/lesson/generate", body,
                                              client_ip="198.51.100.10")[0], 200)
            self.assertEqual(api.dispatch("POST", "/api/v1/v31/lesson/generate", body,
                                          client_ip="198.51.100.10")[0], 429)
            feedback = json.dumps({"cacheKey": "missing", "reasonCode": "visual_overlap"}).encode()
            for _ in range(10):
                self.assertNotEqual(api.dispatch("POST", "/api/v1/v31/lesson/feedback", feedback,
                                                 client_ip="198.51.100.11")[0], 429)
            self.assertEqual(api.dispatch("POST", "/api/v1/v31/lesson/feedback", feedback,
                                          client_ip="198.51.100.11")[0], 429)

    def test_fraction_and_polygon_quantity_limits(self):
        self.assertEqual(_validate_primitive_config(
            {"totalParts": 20, "removedParts": 15, "remainParts": 5},
            {"total": 20, "removed": 15, "remain": 5}, 1000, "fraction_pie_grid", "", set()
        ), "INCONSISTENT_PRIMITIVE_QUANTITY")
        self.assertEqual(_validate_primitive_config(
            {"totalParts": 8, "removedParts": 0, "remainParts": 8},
            {"total": 8, "removed": 0, "remain": 8}, 1000, "fraction_pie_grid", "", set()
        ), "INCONSISTENT_PRIMITIVE_QUANTITY")
        self.assertEqual(_validate_primitive_config(
            {"outerEdgeCount": "$sol.entities.edges"}, {"edges": 24}, 1000,
            "number_line_shape_2d", "polygon_merge", set()
        ), "INCONSISTENT_PRIMITIVE_QUANTITY")

    def test_meta_and_generic_interaction_gates_are_rejected(self):
        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), scene())
        gate = bundle["sceneArtifact"]["sceneTree"]["interactionGates"][0]
        gate["prompt"] = "引导学生观察画面"
        self.assertEqual(next(g for g in evaluate_gates(bundle, KEY) if g["gateId"] == "G3")["errorCode"],
                         "INVALID_INTERACTION_GATE")
        gate["prompt"] = "这里一共有多少人？"
        gate["options"] = ["符合题意", "不符合题意"]
        self.assertEqual(next(g for g in evaluate_gates(bundle, KEY) if g["gateId"] == "G3")["errorCode"],
                         "INVALID_INTERACTION_GATE")

    def test_sum_diff_accepts_remove_excess_and_add_shortfall(self):
        for base, diff, total, equal in ((9, 6, 24, 18), (11, 4, 18, 22)):
            with self.subTest(base=base, diff=diff, total=total):
                candidate = scene()
                tree = candidate["sceneTree"]
                tree.pop("clusterConfig")
                tree.update(primitiveId="segment_bar", subMode="sum_diff", primitiveConfig={
                    "baseValue": "$sol.entities.base", "diffValue": "$sol.entities.diff",
                    "totalValue": "$sol.entities.total", "remainEqualSum": "$sol.entities.equal",
                    "cueId": "c1",
                })
                sol = solution()
                sol["entities"].update(base=base, diff=diff, total=total, equal=equal)
                sol["solutionHash"] = digest({k: v for k, v in sol.items() if k != "solutionHash"})
                bundle, _ = self.orch._build(STEM, sol, plan(), script(), candidate)
                self.assertEqual([g["status"] for g in evaluate_gates(bundle, KEY)], ["PASS"] * 5)

    def test_sum_diff_deterministically_repairs_swapped_tuple_from_entities(self):
        candidate = scene()
        tree = candidate["sceneTree"]
        tree.pop("clusterConfig")
        tree.update(primitiveId="segment_bar", subMode="sum_diff", primitiveConfig={
            "baseValue": "$sol.entities.base", "diffValue": "$sol.entities.total",
            "totalValue": "$sol.entities.diff", "remainEqualSum": "$sol.entities.equal",
            "cueId": "c1",
        })
        sol = solution()
        sol["entities"].update(base=9, diff=6, total=24, equal=18)
        sol["solutionHash"] = digest({k: v for k, v in sol.items() if k != "solutionHash"})
        bundle, _ = self.orch._build(STEM, sol, plan(), script(), candidate)
        config = bundle["sceneArtifact"]["sceneTree"]["primitiveConfig"]
        self.assertEqual(config["diffValue"], "$sol.entities.diff")
        self.assertEqual(config["totalValue"], "$sol.entities.total")
        self.assertEqual([g["status"] for g in evaluate_gates(bundle, KEY)], ["PASS"] * 5)

    def test_periodic_total_count_literal_binds_verified_target(self):
        candidate = scene()
        tree = candidate["sceneTree"]
        tree.pop("clusterConfig")
        tree.update(primitiveId="pattern_cycle_gnomon", subMode="periodic_group", primitiveConfig={
            "totalCount": 19, "cycleStates": ["红", "黄", "蓝", "绿"], "cueId": "c1",
        })
        entities = {"target_index": 19, "cycle_len": 4, "target_color": "蓝"}
        shaped = _scene_shape(candidate, plan(), entities, STEM)
        self.assertEqual(shaped["sceneTree"]["primitiveConfig"]["totalCount"],
                         "$sol.entities.target_index")

    def test_scene_shape_drops_invalid_default_submode(self):
        candidate = scene()
        tree = candidate["sceneTree"]
        tree.pop("clusterConfig")
        tree.update(primitiveId="fraction_pie_grid", subMode="默认", primitiveConfig={
            "totalParts": "$sol.entities.frontCount", "removedParts": "$sol.entities.selfCount",
            "remainParts": "$sol.entities.fractionRemain", "cueId": "c1",
        })
        entities = {"frontCount": 4, "selfCount": 1, "fractionRemain": 3}
        shaped = _scene_shape(candidate, plan(), entities, STEM)
        self.assertNotIn("subMode", shaped["sceneTree"])

    def test_fraction_config_repairs_from_verified_whole_and_remainder(self):
        candidate = scene()
        tree = candidate["sceneTree"]
        tree.pop("clusterConfig")
        tree.pop("subMode")
        tree.update(primitiveId="fraction_pie_grid", primitiveConfig={
            "totalParts": "$sol.entities.original_parts", "removedParts": "$sol.entities.selfCount",
            "remainParts": "$sol.entities.final_remaining_parts", "cueId": "c1",
        })
        sol = solution()
        sol["entities"].update(original_parts=8, final_remaining_parts=3)
        sol["solutionHash"] = digest({k: v for k, v in sol.items() if k != "solutionHash"})
        bundle, _ = self.orch._build(STEM, sol, plan(), script(), candidate)
        config = bundle["sceneArtifact"]["sceneTree"]["primitiveConfig"]
        self.assertEqual(config["totalParts"], "$sol.entities.original_parts")
        self.assertEqual(config["remainParts"], "$sol.entities.final_remaining_parts")
        self.assertEqual(config["removedParts"], "$sol.entities.backCount")
        self.assertEqual(bundle["verifiedSolution"]["entities"]["backCount"], 5)
        self.assertEqual([g["status"] for g in evaluate_gates(bundle, KEY)], ["PASS"] * 5)

    def test_sum_diff_derives_missing_equal_sum_from_verified_base(self):
        candidate = scene()
        tree = candidate["sceneTree"]
        tree.pop("clusterConfig")
        tree.update(primitiveId="segment_bar", subMode="sum_diff", primitiveConfig={
            "baseValue": "$sol.entities.sister", "diffValue": "$sol.entities.diff",
            "totalValue": "$sol.entities.total", "remainEqualSum": "$sol.entities.sister",
            "cueId": "c1",
        })
        sol = solution()
        sol["entities"].update(sister=9, diff=6, total=24)
        sol["solutionHash"] = digest({k: v for k, v in sol.items() if k != "solutionHash"})
        bundle, _ = self.orch._build(STEM, sol, plan(), script(), candidate)
        config = bundle["sceneArtifact"]["sceneTree"]["primitiveConfig"]
        self.assertEqual(config["remainEqualSum"], "$sol.entities.derived_equal_sum")
        self.assertEqual(bundle["verifiedSolution"]["entities"]["derived_equal_sum"], 18)
        self.assertEqual([g["status"] for g in evaluate_gates(bundle, KEY)], ["PASS"] * 5)

    def test_unbound_primitive_config_binds_verified_constant_or_known_stem_value(self):
        candidate = scene()
        tree = candidate["sceneTree"]
        tree.pop("clusterConfig")
        tree.pop("subMode")
        tree.update(primitiveId="fraction_pie_grid", primitiveConfig={
            "totalParts": 4, "removedParts": 1, "remainParts": 3, "cueId": "c1",
        })
        entities = {"frontCount": 4, "backCount": 5, "selfCount": 1, "totalPeople": 10}
        shaped = _scene_shape(candidate, plan(), entities, STEM)
        self.assertEqual(shaped["sceneTree"]["primitiveConfig"]["totalParts"],
                         "$sol.entities.frontCount")
        stem_entities = {}
        shaped = _scene_shape(candidate, plan(), stem_entities, "一个西瓜平均分成 4 块，取走 1 块，还剩 3 块。")
        self.assertEqual(shaped["sceneTree"]["primitiveConfig"]["totalParts"],
                         "$sol.entities.derived_total_parts")
        self.assertEqual(stem_entities["derived_total_parts"], 4)

    def test_resume_reuses_only_validated_successful_export(self):
        from pipeline.generate_v31_lessons import validate_reused_lesson, write_json
        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), scene())
        self.orch._audit(bundle)
        wav = b"RIFF-resume-validation-audio"
        bundle["alignedAudio"]["audioHash"] = hashlib.sha256(wav).hexdigest()
        bundle["approvedArtifact"]["audioHash"] = bundle["alignedAudio"]["audioHash"]
        bundle["approvedArtifact"]["signature"] = sign(bundle, KEY)
        lesson_path = Path(self.tmp.name) / "lesson.json"
        audio_path = Path(self.tmp.name) / "lesson.wav"
        write_json(lesson_path, {"bundle": bundle, "audioUrl": "/audio/lesson.wav", "cacheKey": "cache"})
        audio_path.write_bytes(wav)
        row = {"status": "ok", "lessonSha256": hashlib.sha256(lesson_path.read_bytes()).hexdigest(),
               "audioSha256": hashlib.sha256(wav).hexdigest()}
        self.assertTrue(validate_reused_lesson(lesson_path, audio_path, row, KEY))
        row["status"] = "fallback_verified_steps"
        self.assertFalse(validate_reused_lesson(lesson_path, audio_path, row, KEY))

    def test_primitive_config_must_bind_real_entities(self):
        candidate = scene()
        tree = candidate["sceneTree"]
        tree.pop("clusterConfig")
        tree["primitiveId"] = "segment_bar"
        tree["subMode"] = "sum_diff"
        tree["primitiveConfig"] = {"baseValue": 4, "cueId": "c1"}
        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), candidate)
        gate = next(item for item in evaluate_gates(bundle, KEY) if item["gateId"] == "G3")
        self.assertEqual(gate["errorCode"], "MISSING_PRIMITIVE_FIELD")
        tree["primitiveConfig"] = {"totalParts": "$sol.entities.frontCount",
                                   "removedParts": "$sol.entities.selfCount",
                                   "remainParts": "$sol.entities.fractionRemain", "cueId": "c1"}
        tree["primitiveId"] = "fraction_pie_grid"
        tree.pop("subMode")
        sol = solution()
        sol["entities"]["fractionRemain"] = 3
        sol["solutionHash"] = digest({k: v for k, v in sol.items() if k != "solutionHash"})
        bundle, _ = self.orch._build(STEM, sol, plan(), script(), candidate)
        value = bundle["sceneArtifact"]["sceneTree"]["primitiveConfig"]
        value["cueId"] = "missing"
        gate = next(item for item in evaluate_gates(bundle, KEY) if item["gateId"] == "G3")
        self.assertEqual(gate["errorCode"], "INVALID_PRIMITIVE_CUE")

    def test_one_repair_then_fallback(self):
        bad = scene()
        bad["sceneTree"]["knownPills"] = [{"text": str(i)} for i in range(4)]
        self.gateway.scene = bad
        self.gateway.repair_scene = scene()
        self.assertEqual(self.orch.generate(STEM)["status"], "ok")
        self.assertEqual(sum(name == "repair_artifact" for name, _ in self.gateway.calls), 1)
        other = "另一题：" + STEM
        self.gateway.repair_scene = bad
        fallback = self.orch.generate(other)
        self.assertEqual(fallback["status"], "fallback_verified_steps")
        self.assertEqual(sum(name == "repair_artifact" for name, _ in self.gateway.calls), 2)
        self.assertEqual(self.orch.get(other)["status"], "miss")

    def test_g1_precheck_repairs_before_tts(self):
        broken = script()
        broken["segments"][1]["markedSpokenText"] = "再看<cue id=\"c2\">后面五人"
        self.gateway.script = broken
        self.gateway.repair_script = script()
        response = self.orch.generate(STEM)
        self.assertEqual(response["status"], "ok", response)
        self.assertEqual(self.tts.calls, 1)
        self.assertEqual(sum(name == "repair_artifact" for name, _ in self.gateway.calls), 1)

    def test_g2_equation_evidence_reaches_repair(self):
        bad_script = script()
        bad_script["segments"][1]["displaySubtitles"] = "4+5+1=12 人"
        precheck = self.orch._precheck(solution(), bad_script, scene())
        self.assertEqual(precheck[0]["errorCode"], "MATH_EQUATION_INVALID")
        self.assertEqual(precheck[0]["actual"], "4+5+1=12")
        self.assertEqual(precheck[0]["expected"], "12")

        bundle, _ = self.orch._build(STEM, solution(), plan(), script(), scene())
        bundle["avScript"] = bad_script
        gate = next(g for g in evaluate_gates(bundle, KEY) if g["gateId"] == "G2")
        self.assertEqual(gate["actual"], "4+5+1=12")
        self.assertEqual(gate["expected"], "12")

        self.gateway.script = bad_script
        self.gateway.repair_script = script()
        prompts = []
        original_repair = self.gateway.repair_artifact

        def capture_repair(prompt, **kwargs):
            prompts.append(json.loads(prompt))
            return original_repair(prompt, **kwargs)

        with patch.object(self.gateway, "repair_artifact", side_effect=capture_repair):
            response = self.orch.generate(STEM)
        self.assertEqual(response["status"], "ok", response)
        self.assertEqual(prompts[0]["errors"][0]["actual"], "4+5+1=12")
        self.assertEqual(prompts[0]["errors"][0]["expected"], "12")
        self.assertIn("漏写括号", prompts[0]["rule"])

    def test_stage0_scrubs_alternate_answer_notation(self):
        leaked = solution()
        leaked["stage0Warmup"]["knownConditions"].append("答案是 10 人")
        leaked["stage0Warmup"]["coreQuestion"] = "答案 10 人吗？"
        self.orch.solver = lambda _: leaked
        warm = self.orch.stage0("带歧义的题干")
        self.assertNotIn("10", json.dumps(warm, ensure_ascii=False))

    def test_feedback_quarantines_same_key(self):
        first = self.orch.generate(STEM)
        self.assertEqual(first["status"], "ok", first)
        result = self.orch.feedback(first["cacheKey"], "answer_wrong")
        self.assertTrue(result["quarantined"])
        self.assertEqual(self.orch.get(STEM)["status"], "miss")
        self.assertIsNotNone(self.orch.memory.claim_next_repair_job())

    def test_soft_feedback_is_also_atomic_quarantine(self):
        first = self.orch.generate(STEM)
        self.assertEqual(first["status"], "ok", first)
        result = self.orch.feedback(first["cacheKey"], "hard_to_understand")
        self.assertTrue(result["quarantined"])
        self.assertEqual(self.orch.get(STEM)["status"], "miss")
        self.assertIsNotNone(self.orch.memory.claim_next_repair_job())

    def test_uncertain_does_not_direct(self):
        self.orch.solver = lambda _: {**solution(), "status": "uncertain"}
        self.assertEqual(self.orch.generate(STEM)["status"], "uncertain_fallback")
        self.assertEqual(self.gateway.calls, [])

    def test_feedback_payload_contract_isolates_cache(self):
        from server.api import PopbookGatewayService
        first = self.orch.generate(STEM)
        self.assertEqual(first["status"], "ok")
        api = PopbookGatewayService(v31_orchestrator=self.orch, rate_limit_enabled=False)
        payload = {"cacheKey": first["cacheKey"], "reasonCode": "visual_overlap", "userNote": "画面遮挡"}
        with patch.dict(os.environ, {"BIVVIA_PIPELINE": "v31"}):
            code, value = api.dispatch("POST", "/api/v1/v31/lesson/feedback",
                                       json.dumps(payload, ensure_ascii=False).encode(), client_ip="contract-test")
        self.assertEqual(code, 200)
        self.assertTrue(value["quarantined"])
        self.assertEqual(self.orch.get(STEM)["status"], "miss")

    def test_v31_ai_and_feedback_rate_buckets(self):
        from server.api import PopbookGatewayService
        api = PopbookGatewayService(v31_orchestrator=self.orch, rate_limit_enabled=True, daily_ai_limit=100)
        body = json.dumps({"stem": STEM}).encode()
        with patch.dict(os.environ, {"BIVVIA_PIPELINE": "v31"}):
            for _ in range(15):
                self.assertEqual(api.dispatch("POST", "/api/v1/v31/lesson/stage0", body,
                                              client_ip="rate-test")[0], 200)
            self.assertEqual(api.dispatch("POST", "/api/v1/v31/lesson/stage0", body,
                                          client_ip="rate-test")[0], 429)

    def test_revoked_lesson_feedback_is_not_reported_as_quarantined(self):
        first = self.orch.generate(STEM)
        version = self.orch._versions("dashscope", "")[3]
        self.orch.memory.revoke_by_validator_version(version, "contract-test")
        result = self.orch.feedback(first["cacheKey"], "answer_wrong")
        self.assertFalse(result["quarantined"])

    def test_feature_flagged_api_routes(self):
        from server.api import PopbookGatewayService
        api = PopbookGatewayService(v31_orchestrator=self.orch, rate_limit_enabled=False)
        body = json.dumps({"stem": STEM}, ensure_ascii=False).encode()
        with patch.dict(os.environ, {"BIVVIA_PIPELINE": "v1"}):
            code, value = api.dispatch("POST", "/api/v1/v31/lesson/stage0", body)
            self.assertEqual(code, 404)
            self.assertEqual(value["errorCode"], "V31_DISABLED")
        with patch.dict(os.environ, {"BIVVIA_PIPELINE": "v31"}):
            code, warm = api.dispatch("POST", "/api/v1/v31/lesson/stage0", body)
            self.assertEqual(code, 200)
            self.assertNotIn("十人", json.dumps(warm, ensure_ascii=False))
            code, made = api.dispatch("POST", "/api/v1/v31/lesson/generate", body)
            self.assertEqual(code, 200)
            self.assertEqual(made["status"], "ok", made)
            code, hit = api.dispatch("GET", "/api/v1/v31/lesson/get?stem=" + quote(STEM) + "&provider=dashscope")
            self.assertEqual(code, 200)
            self.assertTrue(hit["cacheHit"])
            feedback = json.dumps({"cacheKey": made["cacheKey"],
                                   "reasonCode": "answer_wrong"}).encode()
            code, recorded = api.dispatch("POST", "/api/v1/v31/lesson/feedback", feedback)
            self.assertEqual(code, 200)
            self.assertTrue(recorded["quarantined"])
            self.assertEqual(self.orch.get(STEM)["status"], "miss")

    def test_v316_subtitle_list_join_and_flat_scene_tree_lifting(self):
        from server.av_director_v31.director import _clean_display_subtitles
        self.assertEqual(_clean_display_subtitles(["第一句", "第二句。"], ""), "第一句，第二句。")
        self.assertEqual(_clean_display_subtitles("['嗨，你好！', '来看黑板。']", ""), "嗨，你好！来看黑板。")
        flat = {
            "tier": "tier1_ir",
            "primitiveId": "fraction_pie_grid",
            "primitiveConfig": {"totalParts": "$sol.entities.total_pieces", "removedParts": "$sol.entities.eaten", "remainParts": "$sol.entities.remain"},
            "knownPills": ["平均分成10块"],
            "formulas": [{"cueId": "c1", "prefix": "剩余：", "tokens": [{"text": "10 - 7 = 3"}]}],
            "interactionGates": plan()["interactionGates"],
        }
        shaped = _scene_shape(flat, plan(), {"total_pieces": 10, "eaten": 7, "remain": 3})
        self.assertEqual(shaped["tier"], "tier1_ir")
        self.assertEqual(shaped["sceneTree"]["primitiveId"], "fraction_pie_grid")
        with self.assertRaisesRegex(ValueError, "INVALID_SCENE_TIER"):
            _scene_shape({"tier": "tier1_ir", "primitiveId": "unknown"}, plan())

    def test_v317_fraction_final_derivation_allows_spaced_slash_and_ratio_conclusion(self):
        sol = solution()
        sol["finalAnswer"] = {"value": "3/10", "displayText": "3/10", "unit": "", "exactFraction": "3/10"}
        sol["entities"] = {"total_slices": 10, "eaten_slices": 7, "remaining_slices": 3, "remaining_fraction": "3/10"}
        sol["steps"] = [
            {"explanation": "先求一共吃掉几块", "expression": "4 + 3", "result": 7},
            {"explanation": "再求剩下几块", "expression": "10 - 7", "result": 3},
            {"explanation": "求剩下占比", "expression": "3 / 10", "result": "3/10"},
        ]
        sc = copy.deepcopy(scene())
        sc["dataBindings"] = {"total": "$sol.entities.total_slices"}
        sc["sceneTree"].pop("clusterConfig", None)
        sc["sceneTree"].update(
            primitiveId="fraction_pie_grid",
            primitiveConfig={
                "totalParts": "$sol.entities.total_slices",
                "removedParts": "$sol.entities.eaten_slices",
                "remainParts": "$sol.entities.remaining_slices",
                "cueId": "c1",
            },
            knownPills=[{"text": "平均切成 10 块", "color": "#2563EB"}],
            formulas=[
                {"cueId": "c1", "prefix": "吃掉：", "tokens": [{"text": "4 + 3 = 7", "color": "#1E293B"}]},
                {"cueId": "c2", "prefix": "剩余：", "tokens": [{"text": "10 - 7 = 3", "color": "#1E293B"}]},
                {"cueId": "c3", "prefix": "剩余占比：", "tokens": [
                    {"text": "$sol.entities.remaining_slices", "color": "#10B981"},
                    {"text": " / ", "color": "#374151"},
                    {"text": "$sol.entities.total_slices", "color": "#2563EB"},
                    {"text": " = ", "color": "#374151"},
                    {"text": "$sol.entities.remaining_slices", "color": "#10B981"},
                    {"text": " / ", "color": "#374151"},
                    {"text": "$sol.entities.total_slices", "color": "#2563EB"},
                ]},
            ],
        )
        bundle, _ = self.orch._build(STEM, sol, plan(), script(), sc)
        g3 = next(g for g in evaluate_gates(bundle, KEY) if g["gateId"] == "G3")
        self.assertEqual(g3["status"], "PASS", g3)

        ratio_bundle = copy.deepcopy(bundle)
        ratio_bundle["sceneArtifact"]["sceneTree"]["formulas"][2]["tokens"] = [
            {"text": "$sol.entities.remaining_slices", "color": "#10B981"},
            {"text": " / ", "color": "#374151"},
            {"text": "$sol.entities.total_slices", "color": "#2563EB"},
        ]
        g3_ratio = next(g for g in evaluate_gates(ratio_bundle, KEY) if g["gateId"] == "G3")
        self.assertEqual(g3_ratio["status"], "PASS", g3_ratio)

        missing_bundle = copy.deepcopy(bundle)
        missing_bundle["sceneArtifact"]["sceneTree"]["formulas"] = missing_bundle["sceneArtifact"]["sceneTree"]["formulas"][:2]
        g3_missing = next(g for g in evaluate_gates(missing_bundle, KEY) if g["gateId"] == "G3")
        self.assertEqual(g3_missing["status"], "REJECT", g3_missing)
        self.assertEqual(g3_missing["errorCode"], "MISSING_FINAL_DERIVATION")
        self.assertIn("3/10", g3_missing["expected"])

    def test_v317_malformed_repair_payload_does_not_raise_attribute_error(self):
        orig_scene = self.gateway.generate_scene
        def bad_first_scene(prompt_text, **kw):
            resp = orig_scene(prompt_text, **kw)
            # Trigger G3: MISSING_FINAL_DERIVATION on attempt 0
            resp.parsed_json["sceneTree"]["formulas"] = resp.parsed_json["sceneTree"]["formulas"][:1]
            return resp
        self.gateway.generate_scene = bad_first_scene

        orig_repair = self.gateway.repair_artifact
        def quirky_repair(prompt_text, **kw):
            resp = orig_repair(prompt_text, **kw)
            repaired_scene = copy.deepcopy(scene())
            repaired_scene["dataBindings"] = None
            repaired_scene["sceneTree"]["annotations"] = ["纯文本标注"]
            repaired_scene["sceneTree"]["formulas"][1]["tokens"] = [
                "$sol.entities.frontCount", " + ", "$sol.entities.selfCount",
                " + ", "$sol.entities.backCount", " = ", "$sol.entities.totalPeople"
            ]
            resp.parsed_json = {"avScript": None, "sceneArtifact": repaired_scene}
            resp.text = json.dumps(resp.parsed_json, ensure_ascii=False)
            return resp
        self.gateway.repair_artifact = quirky_repair

        out = self.orch.generate(STEM)
        self.assertEqual(out["status"], "ok", out)
        self.assertNotEqual(out.get("errorCode"), "AttributeError")
        self.assertEqual([g["status"] for g in out["bundle"]["gateResults"]], ["PASS"] * 5)

    def test_v319_empty_av_script_segments_retries_and_recovers(self):
        orig_script = self.gateway.generate_av_script
        attempts = {"count": 0}
        def empty_once(prompt_text, **kw):
            attempts["count"] += 1
            resp = orig_script(prompt_text, **kw)
            if attempts["count"] == 1:
                resp.parsed_json = {"learningObjectives": ["理解题意"], "stateContracts": [], "segments": []}
                resp.text = json.dumps(resp.parsed_json, ensure_ascii=False)
            return resp
        self.gateway.generate_av_script = empty_once
        out = self.orch.generate(STEM)
        self.assertEqual(out["status"], "ok", out)
        self.assertEqual(attempts["count"], 2)

        def always_empty(prompt_text, **kw):
            resp = orig_script(prompt_text, **kw)
            resp.parsed_json = {"learningObjectives": ["理解题意"], "stateContracts": [], "segments": []}
            resp.text = json.dumps(resp.parsed_json, ensure_ascii=False)
            return resp
        self.gateway.generate_av_script = always_empty
        from server.av_director_v31.director import TeachingDirector
        with self.assertRaisesRegex(ValueError, "INVALID_AV_SCRIPT"):
            TeachingDirector(self.gateway, "dashscope").generate_av_script(STEM, solution(), plan())

    def test_v3111_decimal_fraction_derivation_and_stem_given_value_pass_gates(self):
        from server.av_director_v31.prompts import scene_prompt

        stem_dec = "1.11元是什么意思？1.11米呢？"
        for final_answer in (
            {"value": "111/100", "displayText": "111/100 元", "unit": "元", "exactFraction": "111/100"},
            {"value": 111, "displayText": "111 分", "unit": "分", "exactFraction": "111"},
        ):
            with self.subTest(final_answer=final_answer):
                sol = solution()
                sol["finalAnswer"] = final_answer
                sol["entities"] = {
                    "yuan_part": 1,
                    "jiao_part": "1/10",
                    "fen_part": "1/100",
                    "total_yuan": "111/100",
                    "total_fen": 111,
                }
                sol["steps"] = [
                    {"explanation": "拆成元角分", "expression": "1 + 0.1 + 0.01", "result": "111/100"},
                ]
                sc = copy.deepcopy(scene())
                sc["dataBindings"] = {"total": "$sol.entities.total_yuan", "jiao": "$sol.entities.jiao_part"}
                sc["sceneTree"].pop("clusterConfig", None)
                sc["sceneTree"].update(
                    primitiveId="segment_bar",
                    subMode="sum_diff",
                    primitiveConfig={
                        "bars": [
                            {"label": "1元", "value": "$sol.entities.yuan_part", "startMs": 0},
                            {"label": "1角", "value": "$sol.entities.jiao_part", "startMs": 500},
                            {"label": "1分", "value": "$sol.entities.fen_part", "startMs": 1000},
                        ],
                        "totalLength": "$sol.entities.total_yuan",
                        "cueId": "c1",
                    },
                    knownPills=[{"text": "1.11元拆分成元、角、分", "color": "#2563EB"}],
                    formulas=[
                        {"cueId": "c1", "prefix": "拆解：", "tokens": [{"text": "1元 + 1角 + 1分", "color": "#1E293B"}]},
                        {"cueId": "c2", "prefix": "合起来：", "tokens": [{"text": "1 + 0.1 + 0.01 = 1.11 元", "color": "#059669"}]},
                    ],
                )
                scr = copy.deepcopy(script())
                scr["segments"][0]["displaySubtitles"] = "题目问1.11元是什么意思"
                scr["segments"][0]["markedSpokenText"] = '先看题干，<cue id="c1">题目问一点一一元是什么意思</cue>。'
                scr["segments"][1]["displaySubtitles"] = "1 + 0.1 + 0.01 = 1.11 元"
                scr["segments"][1]["markedSpokenText"] = '合起来看<cue id="c2">等于一点一一元吗</cue>？'
                scr["segments"][2]["displaySubtitles"] = "1元1角1分"
                scr["segments"][2]["markedSpokenText"] = '验证一下<cue id="c3">就是一元一角一分</cue>。'

                bundle, _ = self.orch._build(stem_dec, sol, plan(), scr, sc)
                gates = {g["gateId"]: g for g in evaluate_gates(bundle, KEY)}
                self.assertEqual(gates["G3"]["status"], "PASS", gates["G3"])
                self.assertEqual(gates["G5-Fast"]["status"], "PASS", gates["G5-Fast"])

                # 首帧出现显式结论仍必须触发 FIRST_FRAME_ANSWER_LEAK
                leaked_bundle = copy.deepcopy(bundle)
                leaked_bundle["compiledTimeline"]["subtitles"][0]["text"] = "答案是 1.11 元"
                leaked_g5 = next(g for g in evaluate_gates(leaked_bundle, KEY) if g["gateId"] == "G5-Fast")
                self.assertEqual(leaked_g5["status"], "REJECT", leaked_g5)
                self.assertEqual(leaked_g5["errorCode"], "FIRST_FRAME_ANSWER_LEAK")

        sol_frac = solution()
        sol_frac["finalAnswer"] = {"value": "111/100", "displayText": "111/100 元", "unit": "元"}
        prompt_text = scene_prompt(stem_dec, sol_frac, plan(), script())
        self.assertIn("111/100（即小数 1.11）", prompt_text)

    def test_v3111_review_regressions_g3_and_compound_unit_leak_guard(self):
        from server.av_director_v31.gates import _to_finite_float, answer_leaks_for_context

        # 1. _to_finite_float 必须拒绝 "nan" / "inf"
        for bad in ("nan", "inf", "-inf", float("nan"), float("inf")):
            with self.assertRaises(ValueError):
                _to_finite_float(bad)

        # 2. G3 反例：无 '=' 的整数行（"列式：4 × 3"）与错误等式（"推导：12 ÷ 3 = 5（不是 4）"）均严拒
        sol = solution()
        sol["finalAnswer"] = {"value": 4, "displayText": "4 个", "unit": "个", "exactFraction": "4"}
        sol["entities"] = {"frontCount": 4, "backCount": 5, "selfCount": 1, "totalPeople": 10}
        for bad_line in ("列式：4 × 3", "推导：12 ÷ 3 = 5（不是 4）"):
            with self.subTest(bad_line=bad_line):
                sc = copy.deepcopy(scene())
                sc["sceneTree"]["formulas"] = [
                    {"cueId": "c1", "prefix": "已知：", "tokens": [{"text": "共 12 个苹果"}]},
                    {"cueId": "c2", "prefix": "", "tokens": [{"text": bad_line}]},
                ]
                bundle, _ = self.orch._build("12个苹果平均分给3人，每人几个？", sol, plan(), script(), sc)
                g3 = next(g for g in evaluate_gates(bundle, KEY) if g["gateId"] == "G3")
                self.assertEqual(g3["status"], "REJECT", g3)
                self.assertEqual(g3["errorCode"], "MISSING_FINAL_DERIVATION")

        # 3. 防剧透反例：无单位 displayText 不得误匹配不同单位题干；复合单位"分米"不得被"分"误命中
        self.assertTrue(
            answer_leaks_for_context(
                {"value": 4, "displayText": "4", "unit": "分钟", "exactFraction": "4"},
                ["需要 4 分钟"],
                "小明走了4米，需要几分钟？",
            )
        )
        self.assertTrue(
            answer_leaks_for_context(
                {"value": 4, "displayText": "4 分", "unit": "分", "exactFraction": "4"},
                ["需要 4 分"],
                "一根绳子长4分米，买糖花了多少分？",
            )
        )

    def test_v3112_all_40_primitive_field_specs_have_explicit_contracts(self):
        from server.av_director_v31.catalog_prompt import PRIMITIVE_FIELD_SPECS, PRIMITIVES

        self.assertEqual(len(PRIMITIVES), 40)
        self.assertEqual(set(PRIMITIVE_FIELD_SPECS.keys()), set(PRIMITIVES.keys()))
        for name, spec in PRIMITIVE_FIELD_SPECS.items():
            self.assertNotIn(
                "按该图元真实 Config 接口填写",
                spec,
                f"primitive {name} still falls back to placeholder contract",
            )
            self.assertIn("{", spec, f"primitive {name} should include explicit field schema")

        hgrid_spec = PRIMITIVE_FIELD_SPECS["hundred_grid_percent"]
        self.assertIn("shadedCount", hgrid_spec)
        self.assertIn("object_cluster/currency_coins", hgrid_spec)
        self.assertIn("place_value_abacus", hgrid_spec)

    def test_v3112_v31_photo_ocr_fast_path_cleans_ui_badge_and_guards_non_math(self):
        import base64
        import os
        from unittest import mock

        from server.api import PopbookGatewayService, _clean_v31_scanned_stem
        from server.model_gateway.types import ModelResponse, TokenUsage

        # 1. 角标清洗辅助函数覆盖多种翻拍噪声
        self.assertEqual(
            _clean_v31_scanned_stem("3·秒开3D：1.11元是什么意思？ 1.11米呢？"),
            "1.11元是什么意思？ 1.11米呢？",
        )
        self.assertEqual(
            _clean_v31_scanned_stem("点框讲题：2 · 秒开 3D: 把 15 颗糖平均分给 3 个小朋友"),
            "把 15 颗糖平均分给 3 个小朋友",
        )

        # 构造合法 PNG 字节（>= 12 bytes）以满足 _has_real_image_payload
        fake_png = (
            b"\x89PNG\r\n\x1a\n"
            b"\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
            b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x00IEND\xaeB`\x82"
        )
        fake_png_url = "data:image/png;base64," + base64.b64encode(fake_png).decode("ascii")

        calls = []

        def fake_v31_ocr(image_url, prompt, *, model, json_output, timeout_sec):
            calls.append({"image_url": image_url, "prompt": prompt, "model": model, "json_output": json_output})
            if "非数学风景提示" in prompt:
                return ModelResponse(
                    provider="dashscope",
                    model=model,
                    capability="understand_image",
                    latency_ms=120.0,
                    usage=TokenUsage(prompt_tokens=300, completion_tokens=20, total_tokens=320),
                    parsed_json={"is_math": False, "title": "", "stem": "", "reason": "non_math_image"},
                )
            return ModelResponse(
                provider="dashscope",
                model=model,
                capability="understand_image",
                latency_ms=180.0,
                usage=TokenUsage(prompt_tokens=420, completion_tokens=65, total_tokens=485),
                parsed_json={
                    "is_math": True,
                    "title": "3·秒开3D：小数意义与看图",
                    "stem": "3·秒开3D：文具店标价 1.11元，图中有1张1元、1枚1角和1枚1分硬币，1.11元是什么意思？",
                    "reason": "",
                },
            )

        svc = PopbookGatewayService(
            v31_photo_ocr_fn=fake_v31_ocr,
            log_dir=Path(self.tmp.name),
        )
        # 隔离题库匹配，确保直通走 V31_VISION_STEM
        svc.question_bank.match_published_live3d = lambda **kwargs: None

        with mock.patch.dict(
            os.environ,
            {"BIVVIA_PIPELINE": "v31", "DASHSCOPE_VLM_MODEL": "qwen4-35b-a3b"},
            clear=False,
        ):
            # 2. 数学实拍图直通 V31_VISION_STEM 且自动清洗角标
            code, resp = svc.handle_scan_solve(
                {
                    "client_id": "v31_photo_test",
                    "client_seq_id": 1,
                    "image_base64": fake_png_url,
                    "stem_hint": "3·秒开3D：1.11元是什么意思",
                }
            )
            self.assertEqual(code, 200)
            self.assertEqual(resp["status"], "OK")
            self.assertEqual(resp["route_path"], "V31_VISION_STEM")
            self.assertEqual(resp["problem_family"], "UNIVERSAL_MATH_3D")
            self.assertNotIn("秒开3D", resp["stem_text"])
            self.assertNotIn("秒开3D", resp["title"])
            self.assertIn("1.11元是什么意思", resp["stem_text"])
            self.assertTrue(resp["telemetry"]["v31_photo_ocr"])
            self.assertEqual(resp["telemetry"]["vlm_model"], "qwen4-35b-a3b")
            self.assertEqual(resp["multimodal_spec"]["render_mode"], "planar_25d")
            self.assertEqual(resp["multimodal_spec"]["subtype"], "dynamic_scene")
            self.assertEqual(calls[0]["model"], "qwen4-35b-a3b")
            self.assertNotIn("秒开3D", calls[0]["prompt"].split("参考预览提示")[-1])

            # 3. 非数学图严格拦截为 FUSED_OUT_OF_SCOPE (non_math_image)
            code2, resp2 = svc.handle_scan_solve(
                {
                    "client_id": "v31_photo_test",
                    "client_seq_id": 2,
                    "image_base64": fake_png_url,
                    "stem_hint": "非数学风景提示",
                }
            )
            self.assertEqual(code2, 200)
            self.assertEqual(resp2["status"], "FUSED_OUT_OF_SCOPE")
            self.assertEqual(resp2["out_of_scope_reason"], "non_math_image")
            self.assertTrue(resp2["telemetry"]["v31_photo_ocr"])

    def test_v3113_uncertain_solution_is_not_cached_in_warm(self):
        stem_retry = "把15块饼干平均分到3个盘子里，每盘几块？"
        started = threading.Event()
        release = threading.Event()
        calls = {"count": 0}

        def flaky_solver(problem: str) -> dict:
            calls["count"] += 1
            if calls["count"] == 1:
                started.set()
                release.wait(5)
                return {
                    "status": "uncertain",
                    "problemSpec": {"stem": problem},
                    "knownConditions": ["15块饼干", "3个盘子"],
                    "coreQuestion": "每盘几块？",
                    "steps": [],
                    "finalAnswer": {"value": None, "displayText": "", "unit": ""},
                    "entities": {},
                    "reason": "transient_path_mismatch",
                }
            return solution()

        orch = LessonOrchestrator(
            memory=self.orch.memory,
            gateway=self.gateway,
            tts=self.tts,
            solver=flaky_solver,
            signing_key=KEY,
        )

        # 并发跟随请求应复用同一次在途 uncertain 结果（不重复并发求解），且不写入 _warm
        results: list[dict] = []

        def run_stage0() -> None:
            results.append(orch.stage0(stem_retry))

        t1 = threading.Thread(target=run_stage0)
        t1.start()
        self.assertTrue(started.wait(5))
        t2 = threading.Thread(target=run_stage0)
        t2.start()
        # 给跟随线程一点时间进入 inflight.wait
        threading.Event().wait(0.05)
        release.set()
        t1.join(5)
        t2.join(5)

        self.assertEqual(calls["count"], 1)
        self.assertEqual(len(results), 2)
        self.assertTrue(all(r["status"] == "uncertain_fallback" for r in results))
        self.assertNotIn(stem_retry, orch._warm)

        # 求解器恢复后第二次 stage0 不受旧 uncertain 缓存锁死，立即真实重算返回 stage0_ready
        second = orch.stage0(stem_retry)
        self.assertEqual(second["status"], "stage0_ready", second)
        self.assertEqual(second["solutionStatus"], "verified")
        self.assertEqual(calls["count"], 2)
        self.assertIn(stem_retry, orch._warm)

    def test_v3115_clean_scanned_stem_and_cue_markup_sanitizer(self):
        from server.api import _clean_v31_scanned_stem
        from server.av_director_v31.director import _sanitize_llm_cue_markup

        self.assertEqual(_clean_v31_scanned_stem("1. 妈妈烤了 15 块曲奇饼干"), "妈妈烤了 15 块曲奇饼干")
        self.assertEqual(_clean_v31_scanned_stem("2、有多少人"), "有多少人")
        self.assertEqual(_clean_v31_scanned_stem("1.利用附图1"), "利用附图1")
        self.assertEqual(_clean_v31_scanned_stem("20．小明有5本书"), "小明有5本书")
        self.assertEqual(_clean_v31_scanned_stem("3·秒开3D：1. 妈妈烤了 15 块曲奇饼干"), "妈妈烤了 15 块曲奇饼干")
        for keep in (
            "1.11元是什么意思？",
            "12个苹果平均分给3个小朋友",
            "3.5 + 1.2 = ?",
            "0.5米",
            "1. 5",
            "1. 5米",
            "1．5米",
            "1、2、3这三个数的和是多少？",
            "1/2 + 1/3",
            "20人排队",
        ):
            with self.subTest(keep=keep):
                self.assertEqual(_clean_v31_scanned_stem(keep), keep)

        self.assertEqual(_sanitize_llm_cue_markup("0.01 < 0.1 < 1"), "0.01小于0.1小于1")
        self.assertEqual(_sanitize_llm_cue_markup("0.01 < 0.1 和 2 > 1"), "0.01小于0.1 和 2大于1")
        self.assertEqual(_sanitize_llm_cue_markup("1.11 > 1"), "1.11大于1")
        self.assertEqual(_sanitize_llm_cue_markup('<cue id="c1" intent="看">动作</cue>'), '<cue id="c1">动作</cue>')
        self.assertEqual(_sanitize_llm_cue_markup('<cue intent="x" id="c2"/>'), '<cue id="c2"/>')
        self.assertEqual(_sanitize_llm_cue_markup('<cue id="c3">  </cue>'), '<cue id="c3"/>')
        self.assertEqual(_sanitize_llm_cue_markup('再看<cue id="c2">后面五人'), '再看<cue id="c2">后面五人')

        for untouched in (
            "<b1>5</b1>",
            "<step1>3</step1>",
            "<cue id=c1>5</cue>",
            '<cue id="c1" foo="a>b">动作</cue>',
            '<cue id="c1" foo="2>1">动作</cue>',
            '<cue note="foo id=\'c1\'">动作</cue>',
            '<cue id="c1" foo="bar>动作</cue>',
            '<cue id="c1" broken_attr>动作</cue>',
            '2<cue id="c1">3</cue>',
            '<cue id="c1">5</cue>3',
            '<cue2 id="c1">动作</cue2>',
        ):
            with self.subTest(untouched=untouched):
                self.assertEqual(_sanitize_llm_cue_markup(untouched), untouched)

        for g1_reject in (
            '<cue id="c1" foo="a>b">动作</cue>',
            '<cue id="c1" foo="2>1">动作</cue>',
            '<cue note="foo id=\'c1\'">动作</cue>',
            '<cue id="c1" foo="bar>动作</cue>',
            '<cue id="c1" broken_attr>动作</cue>',
            "<cue id=c1>5</cue>",
        ):
            with self.subTest(g1_reject=g1_reject):
                bad = script()
                bad["segments"][1]["markedSpokenText"] = _sanitize_llm_cue_markup(g1_reject)
                res_bad = self.orch._precheck(solution(), bad, scene())
                self.assertEqual(len(res_bad), 1)
                self.assertEqual(res_bad[0]["errorCode"], "CUE_TAG_INVALID")

        broken = script()
        broken["segments"][1]["markedSpokenText"] = '再看<cue id="c2">后面五人'
        pre = self.orch._precheck(solution(), broken, scene())
        self.assertEqual(len(pre), 1)
        self.assertEqual(pre[0]["errorCode"], "CUE_TAG_INVALID")
        self.assertEqual(pre[0]["segmentId"], "seg2")
        self.assertIn("seg2", pre[0]["actual"])

        dup = script()
        dup["segments"][1]["markedSpokenText"] = '<cue id="c1">重复标签</cue>后面五人'
        pre_dup = self.orch._precheck(solution(), dup, scene())
        self.assertEqual(len(pre_dup), 1)
        self.assertEqual(pre_dup[0]["errorCode"], "DUPLICATE_CUE_ID")
        self.assertEqual(pre_dup[0]["segmentId"], "seg2")
        self.assertIn("seg2", pre_dup[0]["actual"])
        self.assertIn("c1", pre_dup[0]["actual"])

    def test_v3116_multiquestion_length_databinding_normalization_and_g3_diagnostics(self):
        from server.av_director_v31.director import MAX_SPOKEN_CHARS, TeachingDirector
        from server.av_director_v31.orchestrator import _scene_shape

        self.assertEqual(MAX_SPOKEN_CHARS, 560)

        # 1. 450 字合法双问口播稿在 MAX_SPOKEN_CHARS=560 下通过，>560 字仍严格抛 INVALID_AV_SCRIPT_LENGTH
        class _LenGateway:
            def __init__(self, spoken: str) -> None:
                self.spoken = spoken

            def generate_av_script(self, prompt, **kwargs):
                return SimpleNamespace(parsed_json={
                    "segments": [{
                        "segmentId": "seg1",
                        "actIndex": 0,
                        "markedSpokenText": f'<cue id="c1">观察</cue>{self.spoken}',
                        "displaySubtitles": "一点一一元表示一元一角一分，一点一一米表示一米一分米一厘米。",
                    }]
                })

        director_ok = TeachingDirector(_LenGateway("点" * 448), provider="dashscope")
        sc_ok = director_ok.generate_av_script("1.11元是什么意思？1.11米呢？", solution(), plan(), enforce_length=True)
        self.assertEqual(len(sc_ok["segments"]), 1)

        director_long = TeachingDirector(_LenGateway("点" * 580), provider="dashscope")
        with self.assertRaises(ValueError) as ctx_len:
            director_long.generate_av_script("1.11元是什么意思？1.11米呢？", solution(), plan(), enforce_length=True)
        self.assertEqual(str(ctx_len.exception), "INVALID_AV_SCRIPT_LENGTH")

        # 2. _scene_shape 兼容 knownPills label+value / content，保留 >3 条交由 G4-Lite 拦截 ZONE_DENSITY_EXCEEDED
        sol = solution()
        raw_scene = scene()
        raw_scene["sceneTree"]["knownPills"] = [
            {"label": "1角", "value": "0.1元"},
            {"content": "1分是0.01元"},
            {"title": "1米", "value": 100},
            {"text": "第4条测试"},
        ]
        shaped_4pills = _scene_shape(raw_scene, plan(), entities=sol["entities"], solution=sol)
        self.assertEqual(len(shaped_4pills["sceneTree"]["knownPills"]), 4)
        self.assertEqual(shaped_4pills["sceneTree"]["knownPills"][0]["text"], "1角：0.1元")
        self.assertEqual(shaped_4pills["sceneTree"]["knownPills"][1]["text"], "1分是0.01元")
        self.assertEqual(shaped_4pills["sceneTree"]["knownPills"][2]["text"], "1米：100")

        bundle_4pills, _ = self.orch._build(STEM, sol, plan(), script(), raw_scene)
        g4_gate = next(g for g in evaluate_gates(bundle_4pills, KEY) if g["gateId"] == "G4-Lite")
        self.assertEqual(g4_gate["status"], "REJECT")
        self.assertEqual(g4_gate["errorCode"], "ZONE_DENSITY_EXCEEDED")

        # 3. _scene_shape 规范化顶层 dataBindings、过滤原型链键与冗余键、自动补全合法 $sol.<key>
        norm_scene = scene()
        norm_scene["dataBindings"] = {
            "__proto__": "$sol.entities.totalPeople",
            "constructor": "frontCount",
            "bare_key": "frontCount",
            "prefixed": "entities.selfCount",
            "shorthand": "$sol.backCount",
            "num_val": 10,
            "redundant_desc": "描述性冗余文本",
            "ghost_entry": "$sol.entities.not_exists",
        }
        norm_scene["sceneTree"]["formulas"][0]["tokens"][0]["text"] = "$sol.frontCount"
        shaped_norm = _scene_shape(norm_scene, plan(), entities=sol["entities"], solution=sol)
        self.assertNotIn("__proto__", shaped_norm["dataBindings"])
        self.assertNotIn("constructor", shaped_norm["dataBindings"])
        self.assertNotIn("redundant_desc", shaped_norm["dataBindings"])
        self.assertNotIn("ghost_entry", shaped_norm["dataBindings"])
        self.assertEqual(shaped_norm["dataBindings"]["bare_key"], "$sol.entities.frontCount")
        self.assertEqual(shaped_norm["dataBindings"]["prefixed"], "$sol.entities.selfCount")
        self.assertEqual(shaped_norm["dataBindings"]["shorthand"], "$sol.entities.backCount")
        self.assertEqual(shaped_norm["dataBindings"]["num_val"], "$sol.entities.totalPeople")
        self.assertEqual(shaped_norm["sceneTree"]["formulas"][0]["tokens"][0]["text"], "$sol.entities.frontCount")

        # 4. tree 中未知 $sol.entities.ghost_key 与畸形 $sol.finalAnswer.value 仍严格被 G3 拦截并带出诊断信息
        for bad_ref in ("$sol.entities.ghost_key", "$sol.finalAnswer.value"):
            with self.subTest(bad_ref=bad_ref):
                bad_scene = scene()
                bad_scene["sceneTree"]["formulas"][0]["tokens"][0]["text"] = bad_ref
                shaped_bad = _scene_shape(bad_scene, plan(), entities=sol["entities"], solution=sol)
                self.assertEqual(shaped_bad["sceneTree"]["formulas"][0]["tokens"][0]["text"], bad_ref)
                bad_bundle, _ = self.orch._build(STEM, sol, plan(), script(), bad_scene)
                g3_gate = next(g for g in evaluate_gates(bad_bundle, KEY) if g["gateId"] == "G3")
                self.assertEqual(g3_gate["status"], "REJECT")
                self.assertEqual(g3_gate["errorCode"], "INVALID_DATA_BINDING")
                self.assertIn(bad_ref, g3_gate["actual"])
                self.assertIn("totalPeople", g3_gate["expected"])

    def test_v3117_currency_coins_multi_equal_entity_binding_and_hallucination_reject(self):
        from server.av_director_v31.orchestrator import _scene_shape

        stem_money = "1.11元是什么意思？1.11米呢？"
        sol_money = solution()
        sol_money["finalAnswer"] = {"value": 111, "displayText": "111 分", "unit": "分"}
        sol_money["entities"] = {
            "yuan_in_fen": 111,
            "yuan_part": 1,
            "jiao_part": 1,
            "fen_part": 1,
        }
        sol_money["steps"] = [{
            "expression": "1 * 100 + 1 * 10 + 1",
            "result": 111,
            "explanation": "1元=100分，1角=10分，1分=1分，合起来是111分",
        }]
        sol_money["stage0Warmup"] = {
            "knownConditions": ["1.11元", "1.11米"],
            "coreQuestion": "1.11元和1.11米分别表示什么意思？",
            "unitReminder": "单位是分",
        }
        sol_money["solutionHash"] = digest({k: v for k, v in sol_money.items() if k != "solutionHash"})
        script_money = {
            "learningObjectives": ["理解小数的元角分意义"],
            "stateContracts": plan()["stateContracts"],
            "segments": [
                {
                    "segmentId": "seg1",
                    "actIndex": 0,
                    "markedSpokenText": '<cue id="c1">先观察</cue>一点一一元里有三个一，每个一代表的钱数一样吗？',
                    "displaySubtitles": "先观察 1.11 元里的三个 1，每个 1 代表的钱数一样吗？",
                },
                {
                    "segmentId": "seg2",
                    "actIndex": 1,
                    "markedSpokenText": '<cue id="c2">猜一猜</cue>小数点右边第一位的一表示多少呢？',
                    "displaySubtitles": "小数点右边第 1 位的 1 表示多少呢？",
                },
                {
                    "segmentId": "seg3",
                    "actIndex": 2,
                    "markedSpokenText": '<cue id="c3">揭晓答案</cue>一元是一百分，一角是十分，一分是一分，合起来就是一百一十一分，也就是一点一一元。',
                    "displaySubtitles": "1元 = 100分，1角 = 10分，1分 = 1分，合计 100 + 10 + 1 = 111 分（1.11元）。",
                },
            ],
        }
        # 故意省略 config.mode、summaryLabel、subtotalLabel，测试确定性对齐与语义择优绑定
        money_scene = {
            "sceneId": "scene_money",
            "tier": "tier1_ir",
            "dataBindings": {},
            "sceneTree": {
                "primitiveId": "object_cluster",
                "subMode": "currency_coins",
                "knownPills": [{"text": "1元 = 10角"}, {"text": "1角 = 10分"}],
                "primitiveConfig": {
                    "rows": [
                        {"faceLabel": "1元", "count": 1, "shape": "note"},
                        {"faceLabel": "1角", "count": 1},
                        {"faceLabel": "1分", "count": 1},
                    ],
                },
                "formulas": [
                    {"cueId": "c1", "prefix": "拆解：", "tokens": [{"text": "1.11元 = 1元 + 1角 + 1分"}]},
                    {"cueId": "c3", "prefix": "换算：", "tokens": [{"text": "100 + 10 + 1 = $sol.entities.yuan_in_fen"}]},
                ],
                "interactionGates": [{
                    "gateId": "g1",
                    "cueId": "c2",
                    "prompt": "小数点右边第 1 位的 1 表示多少？",
                    "options": ["1角", "1元", "1分"],
                    "correctOptionIndex": 0,
                    "gentleHint": "元角分相邻单位进率是 10。",
                }],
            },
        }
        shaped = _scene_shape(money_scene, plan(), entities=sol_money["entities"], stem=stem_money, solution=sol_money)
        rows = shaped["sceneTree"]["primitiveConfig"]["rows"]
        self.assertEqual(shaped["sceneTree"]["primitiveConfig"]["mode"], "currency_coins")
        self.assertEqual(shaped["sceneTree"]["primitiveConfig"]["summaryLabel"], "合计")
        self.assertEqual([r["count"] for r in rows], [
            "$sol.entities.yuan_part",
            "$sol.entities.jiao_part",
            "$sol.entities.fen_part",
        ])
        self.assertTrue(all(r["subtotalLabel"] for r in rows))

        bundle, _ = self.orch._build(stem_money, sol_money, plan(), script_money, money_scene)
        gates = evaluate_gates(bundle, KEY)
        self.assertTrue(all(g["status"] == "PASS" for g in gates), gates)

        # 幻觉计数 99（不在 entities 也不在 stem）绝不被自动绑定或派生，严格由 G3 拒绝 UNBOUND_SCENE_COUNT
        hallucination_scene = copy.deepcopy(money_scene)
        hallucination_scene["sceneTree"]["primitiveConfig"]["rows"][0]["count"] = 99
        sol_copy = copy.deepcopy(sol_money)
        shaped_bad = _scene_shape(
            hallucination_scene, plan(), entities=sol_copy["entities"], stem=stem_money, solution=sol_copy
        )
        self.assertEqual(shaped_bad["sceneTree"]["primitiveConfig"]["rows"][0]["count"], 99)
        self.assertNotIn("derived_cluster_count", sol_copy["entities"])
        bad_bundle, _ = self.orch._build(stem_money, sol_copy, plan(), script_money, hallucination_scene)
        g3_bad = next(g for g in evaluate_gates(bad_bundle, KEY) if g["gateId"] == "G3")
        self.assertEqual(g3_bad["status"], "REJECT")
        self.assertEqual(g3_bad["errorCode"], "UNBOUND_SCENE_COUNT")


if __name__ == "__main__":
    unittest.main()
