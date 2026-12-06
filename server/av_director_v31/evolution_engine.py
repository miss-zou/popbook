from __future__ import annotations

"""Hypothesis-driven lesson experiments with a strictly isolated preview tier."""

import copy
import json
import math
import re
import time
from typing import Any, Callable

from server.agent_memory_store import _assert_privacy_clean, normalize_problem_stem
from server.cue_precompiler import normalize_marked_spoken_math, precompile_marked_spoken_text
from server.model_gateway import ExecutionLedger, GatewayError
from .catalog_prompt import SCENE_CONTRACT
from .director import TeachingDirector, _json_response
from .frame_sampler import capture_lesson_keyframes
from .g5_deep_judge import G5DeepJudge
from .gates import answer_leaks_for_context, result, sign, trusted
from .orchestrator import LessonOrchestrator


_AXES = (
    ("visual_conflict_contrast", ("visual_causality", "cognitive_difficulty"),
     "先让数量对比或认知冲突在画面中发生，再逐行解锁对应算式，解释每次变化的现实含义。"),
    ("guided_checkpoint_and_inverse_verify", ("interaction_quality", "verification_transfer"),
     "在易错转折点设置过程互动，选项呈现真实典型错因；结尾逆向代入并总结可迁移思路。"),
    ("concise_stepwise_focus", ("spoken_pacing", "av_sync", "camera_focus"),
     "精炼每句口播，避免铺垫废话；相邻视觉动作约隔四至六秒，每步只突出一个焦点。"),
    ("clean_visual_hierarchy", ("readability", "visual_causality"),
     "采用简洁通用图元与分层文字，控制同时出现的标注，确保窄屏公式与图元清楚且不遮挡。"),
)
_SAFE_CODE = re.compile(r"^[A-Z][A-Z0-9_]{2,64}$")


def _safe_text(value: Any, fallback: str = "") -> str:
    if isinstance(value, dict):
        preferred = (value.get(key) for key in ("summary", "description", "text", "title"))
        parts = [_safe_text(item) for item in preferred]
        if not any(parts):
            parts = [_safe_text(item) for item in value.values()]
        value = "；".join(part for part in parts if part)
    elif isinstance(value, list):
        value = "；".join(part for item in value if (part := _safe_text(item)))
    if not isinstance(value, str):
        return fallback
    value = re.sub(r"\s+", " ", value).strip()[:180]
    try:
        _assert_privacy_clean(value)
    except (ValueError, TypeError):
        return fallback
    return value or fallback


def _safe_list(value: Any, limit: int = 3) -> list[str]:
    return [_safe_text(item) for item in value[:limit] if _safe_text(item)] if isinstance(value, list) else []


def _number(value: Any, default: float = 0.0) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    return number if math.isfinite(number) else default


def propose_improvement_hypotheses(
    stem: str, verified_solution: dict[str, Any], baseline_eval: dict[str, Any] | None = None,
    *, k: int = 2,
) -> list[dict[str, Any]]:
    count = max(1, min(4, int(k)))
    report = baseline_eval if isinstance(baseline_eval, dict) else {}
    raw_scores = report.get("scores") if isinstance(report.get("scores"), dict) else {}
    weak = sorted(raw_scores, key=lambda key: (_number(raw_scores[key], 4.0), key))
    ordered = sorted(enumerate(_AXES), key=lambda pair: (
        min((weak.index(dim) for dim in pair[1][1] if dim in weak), default=len(weak)), pair[0]))
    answer = verified_solution.get("finalAnswer", {})
    reasons = [item for item in _safe_list(report.get("failureReasons"), 2)
               if not answer_leaks_for_context(answer, [item], stem)]
    ideas = [item for item in _safe_list(report.get("improvementHypotheses"), 2)
             if not answer_leaks_for_context(answer, [item], stem)]
    context = "；".join(reasons + ideas)
    output = []
    for index, (_, (axis, dimensions, directive)) in enumerate(ordered[:count], 1):
        focus = next((dim for dim in weak if dim in dimensions), dimensions[0])
        diagnosis = "；".join((["薄弱维度：" + focus] if report else []) + reasons + ideas)
        output.append({
            "hypothesis_id": "hyp_" + str(index), "exploration_axis": axis,
            "focus_dimension": focus, "problem_diagnosis": diagnosis or "探索教学表达的可理解性",
            "hypothesis_statement": "若改进" + focus + "的教学表达，学习者将更容易理解并验证推导。",
            "strategy_directive": directive + ((" 诊断线索：" + context) if context else ""),
        })
    return output


def score_preview_structure(
    solution: dict[str, Any], plan: dict[str, Any], script: dict[str, Any],
    scene: dict[str, Any], precheck_gates: list[dict[str, Any]],
) -> dict[str, Any]:
    tree = scene.get("sceneTree") if isinstance(scene.get("sceneTree"), dict) else {}
    formulas = tree.get("formulas") if isinstance(tree.get("formulas"), list) else []
    formula_count = len(formulas)
    has_gate = bool(tree.get("interactionGates") or plan.get("interactionGates"))
    cues = 0
    chars = 0
    for segment in script.get("segments", []):
        if not isinstance(segment, dict):
            continue
        marked = segment.get("markedSpokenText")
        if not isinstance(marked, str):
            continue
        compiled = precompile_marked_spoken_text(marked)
        if compiled.ok:
            cues += len(compiled.cues)
            chars += len(re.sub(r"[\s\W_]+", "", compiled.clean_text, flags=re.UNICODE))
    binding = "$sol.entities." in json.dumps(tree.get("primitiveConfig", {}), ensure_ascii=False, default=str)
    spoken_points = max(0.0, 20.0 - min(abs(chars - 130), abs(chars - 330)) * 0.2) if not 130 <= chars <= 330 else 20.0
    score = ((25 if formula_count >= 2 else 12 if formula_count == 1 else 0)
             + (25 if has_gate else 0) + spoken_points
             + (15 if cues >= 5 else 8 if cues >= 3 else 0) + (15 if binding else 0))
    passed = len(precheck_gates) == 0
    return {"precheckPassed": passed, "previewScore": round(min(100.0, score), 2) if passed else 0.0,
            "formulaCount": formula_count, "hasInteractionGate": has_gate,
            "cueCount": cues, "spokenChars": chars, "entityBindingOk": binding}


class _MirroredLedger(ExecutionLedger):
    def __init__(self, outer: ExecutionLedger | None) -> None:
        super().__init__()
        self.outer = outer

    def record(self, response: Any, *, step: str = "") -> None:
        super().record(response, step=step)
        if self.outer is not None:
            self.outer.record(response, step=step)


def preview_candidate_without_tts(
    orchestrator: LessonOrchestrator, stem: str, verified_solution: dict[str, Any], *,
    provider: str = "gemini", model: str = "", strategy_directive: str = "",
    exemplars: list[dict[str, Any]] | None = None,
    promoted_lessons: list[dict[str, Any]] | None = None,
    ledger: ExecutionLedger | None = None,
) -> dict[str, Any]:
    call_ledger = _MirroredLedger(ledger)
    try:
        director = TeachingDirector(orchestrator.gateway, provider, model, ledger=call_ledger)
        plan = director.plan_pedagogy(stem, verified_solution, list(exemplars or []),
                                      promoted_lessons, strategy_directive=strategy_directive)
        script = director.generate_av_script(stem, verified_solution, plan,
                                             strategy_directive=strategy_directive)
        scene = director.generate_scene(stem, verified_solution, plan, script,
                                        promoted_lessons, strategy_directive=strategy_directive)
        gates = orchestrator._precheck(verified_solution, script, scene)
        structure = score_preview_structure(verified_solution, plan, script, scene, gates)
    except (ValueError, KeyError, TypeError, RuntimeError, GatewayError) as exc:
        raw = str(exc)
        code = exc.code if isinstance(exc, GatewayError) else raw if isinstance(exc, ValueError) and _SAFE_CODE.fullmatch(raw) else type(exc).__name__
        return {"status": "preview_failed", "qualificationTier": "preview_only",
                "gatesComplete": False, "cacheEligible": False, "bundle": None, "signature": None,
                "precheckPassed": False, "precheckGates": [], "previewScore": 0.0,
                "errorCode": code, "draft": None, "executionLedger": call_ledger.summary()}
    return {"status": "preview_ready" if structure["precheckPassed"] else "preview_rejected",
            "qualificationTier": "preview_only", "gatesComplete": False, "cacheEligible": False,
            "bundle": None, "signature": None, "precheckPassed": structure["precheckPassed"],
            "precheckGates": gates, "previewScore": structure["previewScore"],
            "structureMetrics": structure, "draft": {"plan": plan, "script": script, "scene": scene},
            "executionLedger": call_ledger.summary()}


def compile_and_gate_candidate(
    orchestrator: LessonOrchestrator, stem: str, verified_solution: dict[str, Any],
    draft: dict[str, Any], *, provider: str = "gemini", model: str = "",
    ledger: ExecutionLedger | None = None,
) -> dict[str, Any]:
    if not orchestrator.key:
        raise ValueError("SIGNING_KEY_MISSING")
    plan, script, scene = (copy.deepcopy(draft[key]) for key in ("plan", "script", "scene"))
    call_ledger = _MirroredLedger(ledger)
    tts_count = 0
    tts_ms = 0.0
    repairs = 0
    gates: list[dict[str, Any]] = []
    for attempt in range(2):
        gates = orchestrator._precheck(verified_solution, script, scene)
        if not gates:
            try:
                tts_count += 1
                bundle, audio_url = orchestrator._build(stem, verified_solution, plan, script, scene)
                tts_ms += _number(bundle.get("alignedAudio", {}).get("durationMs"))
                gates = orchestrator._audit(bundle)
            except (ValueError, KeyError, TypeError, RuntimeError, GatewayError) as exc:
                code = str(exc) if isinstance(exc, ValueError) and _SAFE_CODE.fullmatch(str(exc)) else "ARTIFACT_BUILD_FAILED"
                gates = [result("G1", code)]
        if gates and all(g.get("status") == "PASS" for g in gates):
            bundle["approvedArtifact"]["cacheEligible"] = False
            bundle["approvedArtifact"]["signature"] = sign(bundle, orchestrator.key)
            if trusted(bundle, orchestrator.key)["valid"]:
                return {"status": "ok", "qualificationTier": "playable_fast", "gatesComplete": True,
                        "cacheEligible": False, "bundle": bundle, "audioUrl": audio_url,
                        "gateResults": gates, "ttsSyntheses": tts_count, "ttsAudioMs": tts_ms,
                        "repairCalls": repairs, "executionLedger": call_ledger.summary()}
            gates = [result("G1", "UNTRUSTED_BUNDLE")]
        if attempt == 1:
            break
        errors = [{"gateId": g.get("gateId"), "errorCode": g.get("errorCode"),
                   "actual": g.get("actual", ""), "expected": g.get("expected", ""),
                   "timeRangeMs": g.get("timeRangeMs", [])} for g in gates if g.get("status") != "PASS"]
        prompt = json.dumps({"errors": errors, "avScript": script, "sceneArtifact": scene,
                             "verifiedEntities": verified_solution.get("entities", {}),
                             "validSceneExamplesAndFields": SCENE_CONTRACT,
                             "rule": "逐项按 errorCode 补全缺漏字段；只局部修改失败片段，不更改权威解或上游状态。"
                                     "所有 cueId 必须在 AVScript 中存在；核心数学值用 $sol.entities.<key>。"
                                     "若 ENTITY_COUNT_MISMATCH 来自 interval_boundary_ruler，必须改用 object_cluster 或 relation_graph_venn 重新表达，"
                                     "object_cluster 的 queue_group 模式中 segments 各段 count 之和必须等于总人数；"
                                     "或改用 relation_graph_venn 的 venn_overlap 模式并填写 leftTotal、rightTotal、overlapCount。"
                                     "不得仅调整 intervalCount；若 INCONSISTENT_PRIMITIVE_QUANTITY 来自 polygon_merge，"
                                     "outerEdgeCount 必须绑定 3..12 的外围边条数，不能绑定周长厘米数。"
                                     "若报 MATH_EQUATION_INVALID，检查算式是否漏写括号，例如应写 12 ÷ (2 + 4) = 2，"
                                     "不要写成 12 ÷ 2 + 4 = 2。"},
                            ensure_ascii=False)
        try:
            repairs += 1
            response = orchestrator.gateway.repair_artifact(
                prompt, provider=provider, model=model or ("qwen3.5-plus" if provider == "dashscope" else "gemini-3.5-flash"),
                json_output=True, timeout_sec=60.0)
            call_ledger.record(response, step="repair_artifact")
            repair = _json_response(response)
            if "avScript" in repair:
                script = repair["avScript"]
                for segment in script.get("segments", []):
                    segment["markedSpokenText"] = normalize_marked_spoken_math(segment["markedSpokenText"])
            scene = repair.get("sceneArtifact", scene)
        except (ValueError, KeyError, TypeError, RuntimeError, GatewayError):
            gates = [result("G1", "INVALID_REPAIR_JSON")]
            break
    return {"status": "gate_rejected", "qualificationTier": "rejected", "gatesComplete": False,
            "cacheEligible": False, "bundle": None, "gateResults": gates,
            "ttsSyntheses": tts_count, "ttsAudioMs": tts_ms, "repairCalls": repairs,
            "executionLedger": call_ledger.summary()}


def distill_transferable_exemplar(
    exemplar_id: str, domain: str, topic_tags: list[str], stem: str,
    winning_record: dict[str, Any], defeated_records: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    report = winning_record.get("g5DeepReport")
    if not isinstance(report, dict) or report.get("status") != "PASS" or _number(report.get("overallScore")) < 3.0:
        raise ValueError("EXEMPLAR_REQUIRES_G5_DEEP_PASS")
    bundle = winning_record["bundle"]
    tree = bundle["sceneArtifact"]["sceneTree"]
    plan = (winning_record.get("draft") or {}).get("plan") or {}
    acts = plan.get("acts") if isinstance(plan.get("acts"), list) else []
    acts_summary = []
    for act in acts:
        if isinstance(act, dict):
            summary = next((value for key in ("title", "goal", "name", "summary", "description", "stage", "actId")
                            if (value := _safe_text(act.get(key)))), "")
            if summary:
                acts_summary.append(summary)
    primitives = [tree.get("primitiveId")] if isinstance(tree.get("primitiveId"), str) else []
    failed = []
    for item in defeated_records or []:
        item_report = item.get("g5DeepReport") if isinstance(item.get("g5DeepReport"), dict) else {}
        failed.append({"source": _safe_text(item.get("candidateId"), "candidate"),
                       "diagnostic_score": _number(item_report.get("diagnosticScore")),
                       "failure_reasons": _safe_list(item_report.get("failureReasons")),
                       "redlines": _safe_list(item_report.get("redlines"))})
    bottleneck = _safe_text(plan.get("cognitiveDifficulty"), "理解关键数量关系")
    principle = _safe_text(winning_record.get("hypothesisStatement"), "先呈现数量变化，再解释对应推导并逆向检验")
    pedigree = {
        "schema": "bivvia.transferable_exemplar.v1",
        "cognitive_bottleneck": bottleneck,
        "pedagogical_principle": principle,
        "visual_math_correspondence": "每次画面数量变化对应一条可解释的算式推导，图元选择服从实际数量关系。",
        "comprehension_mechanism": "先观察并预测变化，再用语言解释数量关系，最后以算式和代入核验理解。",
        "applicable_conditions": ["已验证解明确关键数量、约束与推导关系，且画面能真实表达这些变化。"],
        "inapplicable_conditions": ["不可仅因题干关键词相似就机械套用原图元；若新题数量结构或约束条件不同，必须自主重新选型与设计。"],
        "failed_approaches_and_causes": failed,
        "transferable_insight": _safe_text((report.get("strengths") or [None])[0], principle),
        "non_binding_reference": {
            "acts_summary": acts_summary[:8],
            "reference_primitives": primitives, "sub_mode": _safe_text(tree.get("subMode")),
            "usage_note": "仅供参考，非固定模板；Agent 必须自主决定参考、组合或创造全新表达。",
        },
    }
    output = {"exemplar_id": exemplar_id, "domain": domain, "topic_tags": list(topic_tags),
              "normalized_stem": normalize_problem_stem(stem), "pedagogy_plan": pedigree,
              "primitives_used": primitives, "overall_score": _number(report["overallScore"])}
    _assert_privacy_clean(output)
    return output


def format_exemplars_for_ablation(exemplars: list[dict[str, Any]], mode: str) -> list[dict[str, Any]]:
    selected = mode.upper() if isinstance(mode, str) else ""
    if selected not in ("A", "B", "C"):
        raise ValueError("INVALID_ABLATION_MODE")
    if selected == "A":
        return []
    output = copy.deepcopy(exemplars)
    if selected == "C":
        for item in output:
            item.pop("normalized_stem", None)
            item.pop("primitives_used", None)
            plan = item.get("pedagogy_plan")
            if isinstance(plan, dict):
                for key in ("non_binding_reference", "acts", "primitiveId", "subMode"):
                    plan.pop(key, None)
    return output


class EvolutionEngine:
    def __init__(self, orchestrator: LessonOrchestrator, judge: G5DeepJudge, *,
                 capture_fn: Callable[[dict[str, Any]], dict[str, Any]] | None = None) -> None:
        self.orchestrator = orchestrator
        self.judge = judge
        self.capture_fn = capture_fn or (lambda payload: capture_lesson_keyframes(payload, max_frames=8))

    def evolve_problem(
        self, stem: str, *, provider: str = "gemini", model: str = "",
        candidate_count: int = 2, top_m_for_tts: int = 2,
        audit_all_previews_with_tts: bool = False,
        exemplars: list[dict[str, Any]] | None = None,
        promoted_lessons: list[dict[str, Any]] | None = None,
        verified_solution: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        started = time.perf_counter()
        solution = verified_solution if verified_solution is not None else self.orchestrator._solution(stem)
        if solution.get("status") != "verified":
            return {"status": "uncertain_fallback", "stem": stem, "verifiedSolution": solution}
        director_ledger, judge_ledger = ExecutionLedger(), ExecutionLedger()
        records: list[dict[str, Any]] = []
        captured_by_id: dict[str, dict[str, Any]] = {}
        capture_count = 0
        synth_count = 0
        audio_ms = 0.0
        repair_count = 0

        def finish(record: dict[str, Any]) -> None:
            nonlocal capture_count, synth_count, audio_ms, repair_count
            preview = record["preview"]
            if preview.get("status") != "preview_ready":
                return
            compiled = compile_and_gate_candidate(self.orchestrator, stem, solution, preview["draft"],
                                                   provider=provider, model=model, ledger=director_ledger)
            record["compiled"] = compiled
            synth_count += compiled["ttsSyntheses"]
            audio_ms += compiled["ttsAudioMs"]
            repair_count += compiled["repairCalls"]
            if compiled["status"] != "ok":
                return
            payload = {"bundle": compiled["bundle"], "audioUrl": compiled["audioUrl"]}
            try:
                capture_count += 1
                captured = self.capture_fn(payload)
                report = self.judge.evaluate_lesson(payload, captured=captured,
                                                    generator_provider=provider, ledger=judge_ledger)
            except (ValueError, KeyError, TypeError, RuntimeError, GatewayError) as exc:
                record["evaluationErrorCode"] = type(exc).__name__
                return
            captured_by_id[record["candidateId"]] = captured
            record["g5DeepReport"] = report
            record["framesMeta"] = [{key: frame.get(key) for key in ("sha256", "timeMs", "tag", "label")}
                                    for frame in captured.get("frames", [])]
            record["evidenceRefs"] = report.get("evidenceRefs", [])

        baseline = {"candidateId": "baseline", "hypothesisStatement": "", "strategyDirective": ""}
        baseline["preview"] = preview_candidate_without_tts(
            self.orchestrator, stem, solution, provider=provider, model=model,
            exemplars=exemplars, promoted_lessons=promoted_lessons, ledger=director_ledger)
        records.append(baseline)
        finish(baseline)
        hypotheses = propose_improvement_hypotheses(stem, solution, baseline.get("g5DeepReport"), k=candidate_count)
        for hypothesis in hypotheses:
            record = {"candidateId": hypothesis["hypothesis_id"],
                      "hypothesisStatement": hypothesis["hypothesis_statement"],
                      "explorationAxis": hypothesis["exploration_axis"],
                      "strategyDirective": hypothesis["strategy_directive"]}
            record["preview"] = preview_candidate_without_tts(
                self.orchestrator, stem, solution, provider=provider, model=model,
                strategy_directive=hypothesis["strategy_directive"], exemplars=exemplars,
                promoted_lessons=promoted_lessons, ledger=director_ledger)
            records.append(record)
        ready = sorted((record for record in records[1:] if record["preview"]["status"] == "preview_ready"),
                       key=lambda record: -record["preview"]["previewScore"])
        selected = ready if audit_all_previews_with_tts else ready[:max(1, int(top_m_for_tts))]
        for record in selected:
            finish(record)
        screening = None
        if audit_all_previews_with_tts and len(ready) >= 2:
            top_m = max(1, int(top_m_for_tts))
            if top_m >= len(ready):
                top_m = max(1, len(ready) - 1)
            evaluated = [r for r in ready if isinstance(r.get("g5DeepReport"), dict)]
            best = max(evaluated, key=lambda r: (
                r["g5DeepReport"].get("status") == "PASS",
                _number(r["g5DeepReport"].get("overallScore")),
                _number(r["g5DeepReport"].get("diagnosticScore")))) if evaluated else None
            preserved = best is not None and best in ready[:top_m]
            false_count = int(best is not None and not preserved)
            screening = {"evaluatedCount": len(evaluated), "simulatedTopM": top_m,
                         "top1Preserved": preserved, "falseRejectionCount": false_count,
                         "falseRejectionRate": 1.0 if not preserved else 0.0}
        baseline_evaluated = baseline.get("compiled", {}).get("status") == "ok" and "baseline" in captured_by_id
        baseline_passed = baseline.get("g5DeepReport", {}).get("status") == "PASS"
        champion = baseline if baseline_evaluated and baseline_passed else None
        baseline_reference = baseline if baseline_evaluated and not baseline_passed else None
        improved = False
        pair_results = []
        for candidate in selected:
            report = candidate.get("g5DeepReport")
            if candidate.get("compiled", {}).get("status") != "ok" or not isinstance(report, dict) or report.get("status") != "PASS":
                continue
            if champion is None:
                if baseline_reference is not None:
                    pair = self.judge.compare_pair(
                        {"bundle": baseline_reference["compiled"]["bundle"],
                         "audioUrl": baseline_reference["compiled"]["audioUrl"]},
                        {"bundle": candidate["compiled"]["bundle"],
                         "audioUrl": candidate["compiled"]["audioUrl"]},
                        captured_a=captured_by_id["baseline"],
                        captured_b=captured_by_id[candidate["candidateId"]],
                        generator_providers=(provider, provider), swap_check=True,
                        ledger=judge_ledger)
                    pair_results.append({"championId": "baseline",
                                         "challengerId": candidate["candidateId"], "result": pair})
                champion = candidate
                improved = True
                continue
            a_payload = {"bundle": champion["compiled"]["bundle"], "audioUrl": champion["compiled"]["audioUrl"]}
            b_payload = {"bundle": candidate["compiled"]["bundle"], "audioUrl": candidate["compiled"]["audioUrl"]}
            pair = self.judge.compare_pair(a_payload, b_payload,
                                           captured_a=captured_by_id[champion["candidateId"]],
                                           captured_b=captured_by_id[candidate["candidateId"]],
                                           generator_providers=(provider, provider), swap_check=True,
                                           ledger=judge_ledger)
            pair_results.append({"championId": champion["candidateId"],
                                 "challengerId": candidate["candidateId"], "result": pair})
            if pair.get("winner") == "B" and pair.get("swapConsistent") is True:
                champion = candidate
                improved = True
        if champion is not None and champion.get("g5DeepReport", {}).get("status") != "PASS":
            champion = None
        if champion is None:
            improved = False
        ds, js = director_ledger.summary(), judge_ledger.summary()
        cost = {"directorCalls": ds["total_calls"], "directorTokens": ds["total_tokens"],
                "repairCalls": repair_count, "ttsSynthesesCount": synth_count,
                "ttsAudioTotalMs": round(audio_ms, 2), "frameCaptureCount": capture_count,
                "judgeCalls": js["total_calls"], "judgeTokens": js["total_tokens"],
                "totalTokens": ds["total_tokens"] + js["total_tokens"],
                "wallTimeMs": round((time.perf_counter() - started) * 1000, 2)}
        public_records = []
        for record in records:
            public = {key: value for key, value in record.items() if key not in ("compiled", "preview")}
            public["preview"] = {key: value for key, value in record["preview"].items() if key != "draft"}
            if "compiled" in record:
                public["compiled"] = {key: value for key, value in record["compiled"].items() if key != "bundle"}
            public_records.append(public)
        winner_record = None
        if champion is not None:
            winner_record = {"candidateId": champion["candidateId"], "bundle": champion["compiled"]["bundle"],
                             "draft": champion["preview"]["draft"],
                             "g5DeepReport": champion.get("g5DeepReport"),
                             "hypothesisStatement": champion.get("hypothesisStatement", "")}
        return {"status": "ok" if champion is not None else "no_qualified_candidate",
                "verifiedSolution": solution, "hypotheses": hypotheses, "records": public_records,
                "winner": champion["candidateId"] if champion else None,
                "winnerRecord": winner_record, "improvedOverBaseline": improved,
                "pairwiseResults": pair_results, "screeningAudit": screening,
                "costLedger": cost}
