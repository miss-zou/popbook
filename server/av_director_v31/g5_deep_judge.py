from __future__ import annotations

import json
import math
import os
from typing import Any

from server.model_gateway.gateway import ModelGateway
from server.model_gateway.types import ExecutionLedger
from .frame_sampler import (capture_lesson_keyframes, extract_objective_telemetry,
                            select_pairwise_representative_frames, _legacy_clips)

DIMENSIONS: tuple[str, ...] = (
    "cognitive_difficulty", "visual_causality", "av_sync", "camera_focus",
    "spoken_pacing", "readability", "interaction_quality", "verification_transfer",
)
STAR_DIMENSIONS: tuple[str, ...] = ("visual_causality", "av_sync", "readability")
VALIDATOR_VERSION = "m4-g5-deep-v1"
PASS_OVERALL_THRESHOLD = 3.0
PASS_STAR_THRESHOLD = 3.0


def resolve_heterogeneous_judge(generator_provider: str = "", *, judge_provider: str = "",
                                judge_model: str = "", policy_bundle: dict[str, Any] | None = None
                                ) -> tuple[str, str]:
    gen = (generator_provider or "").strip().lower()
    explicit_p = (judge_provider or "").strip().lower()
    explicit_m = (judge_model or "").strip()
    defaults = {"dashscope": ("DASHSCOPE_VLM_MODEL", "qwen3-vl-plus"),
                "gemini": ("GEMINI_PRO_MODEL", "gemini-3.1-pro-preview")}
    if explicit_p:
        if explicit_p not in defaults:
            raise ValueError("UNSUPPORTED_JUDGE_PROVIDER")
        env, fallback = defaults[explicit_p]
        return explicit_p, explicit_m or os.environ.get(env, fallback)
    if isinstance(policy_bundle, (dict,)):
        routing = policy_bundle.get("routing_policy")
        mapping = routing.get("judgeModelByGenerator") if isinstance(routing, (dict,)) else None
        entry = mapping.get(gen) if isinstance(mapping, (dict,)) else None
        if isinstance(entry, (dict,)):
            provider = str(entry.get("provider") or "").strip().lower()
            model = str(entry.get("model") or "").strip()
            if provider in defaults and (not gen or provider != gen) and model:
                return provider, model
    provider = "gemini" if gen == "dashscope" else "dashscope"
    env, fallback = defaults[provider]
    return provider, explicit_m or os.environ.get(env, fallback)


def _parse_json_object(raw_text: str) -> dict:
    text = raw_text.strip()
    if text.startswith("```"):
        text = text.split("\n", 1)[-1]
        if text.rstrip().endswith("```"):
            text = text.rstrip()[:-3].strip()
    try:
        value = json.loads(text)
    except (ValueError, TypeError):
        try:
            value = json.loads(text[text.index("{"):text.rindex("}") + 1])
        except (ValueError, TypeError):
            raise ValueError("INVALID_JUDGE_JSON") from None
    if not isinstance(value, (dict,)):
        raise ValueError("INVALID_JUDGE_JSON")
    return value


def _dict(value: Any) -> dict:
    return value if isinstance(value, (dict,)) else {}


def _list(value: Any) -> list:
    return value if isinstance(value, (list,)) else []


def _summarize_lesson_for_judge(lesson_payload: dict, *, anonymize: bool = False) -> dict:
    bundle = _dict(lesson_payload.get("bundle")) or lesson_payload
    if bundle.get("schemaVersion") == "btp.v3.1":
        problem = _dict(bundle.get("problemSpec"))
        solution = _dict(bundle.get("verifiedSolution"))
        tree = _dict(_dict(bundle.get("sceneArtifact")).get("sceneTree"))
        timeline = _dict(bundle.get("compiledTimeline"))
        formulas = []
        for item in _list(tree.get("formulas")):
            if isinstance(item, (dict,)):
                formulas.append(str(item.get("prefix") or "") + "".join(
                    str(token.get("text") or "") for token in _list(item.get("tokens")) if isinstance(token, (dict,))))
        prompts = [{"prompt": gate.get("prompt", ""), "options": gate.get("options", [])}
                   for gate in _list(tree.get("interactionGates")) if isinstance(gate, (dict,))]
        result = {"stem": problem.get("statementText", ""),
                  "verifiedAnswer": solution.get("finalAnswer", ""),
                  "formulas": formulas,
                  "subtitles": [{"text": s.get("text", ""), "startMs": s.get("startMs", 0),
                                 "endMs": s.get("endMs", 0)} for s in _list(timeline.get("subtitles"))
                                if isinstance(s, (dict,))], "interactionPrompts": prompts}
    else:
        plan = _dict(bundle.get("plan"))
        clips, _ = _legacy_clips(plan)
        result = {"stem": bundle.get("stem") or bundle.get("problemText") or bundle.get("question") or "",
                  "verifiedAnswer": _dict(bundle.get("solution")).get("answer") or bundle.get("answer") or "",
                  "formulas": [str(a.get("text") or a.get("formula") or "") for a in _list(plan.get("actions"))
                               if isinstance(a, (dict,)) and "formula" in str(a.get("channel", "")).lower()],
                  "subtitles": [{"text": c.get("text", ""), "startMs": start,
                                 "endMs": start + play} for c, start, play, _ in clips],
                  "interactionPrompts": _dict(bundle.get("quiz"))}
    return result


def _strings(value: Any) -> list[str]:
    return list(dict.fromkeys(item.strip() for item in _list(value)
                              if isinstance(item, (str,)) and item.strip()))


def _parse_redlines(value: Any) -> list[str]:
    codes = ("REDLINE_1_MATH_ERROR", "REDLINE_2_OPENING_SPOILER",
             "REDLINE_3_STATIC_OR_FAULTED_STAGE")
    negations = ("无", "没有", "未触发", "未发现", "none", "no ", "false")
    result = []
    for item in _list(value):
        if not isinstance(item, (str,)):
            continue
        text = item.strip()
        if any(negative in text.lower() for negative in negations):
            continue
        for code in codes:
            if text == code or (text.startswith(code) and
                                text[len(code):len(code) + 1] in (":", "：", " ", "\t", "\n")):
                if code not in result:
                    result.append(code)
                break
    return result


def _score(value: Any) -> float:
    if isinstance(value, (dict,)):
        value = value.get("score")
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return 0.0
    return round(max(0.0, min(4.0, number)), 2) if math.isfinite(number) else 0.0


def _frame_catalog(frames: list[dict]) -> list[dict]:
    return [{"frameIndex": i + 1, "timeMs": frame.get("timeMs", 0),
             "tag": frame.get("tag", ""), "label": frame.get("label", ""),
             "activeCaption": frame.get("activeCaption", ""),
             "gateVisible": frame.get("gateVisible", False)}
            for i, frame in enumerate(frames)]


def _uri(frame: dict) -> str:
    return str(frame.get("dataUri") or "")


class G5DeepJudge:
    def __init__(self, gateway: ModelGateway | None = None, *, policy_bundle: dict[str, Any] | None = None) -> None:
        self.gateway = gateway or ModelGateway()
        self.policy_bundle = policy_bundle

    def evaluate_lesson(self, lesson_payload: dict[str, Any], *, captured: dict[str, Any] | None = None,
                        generator_provider: str = "", judge_provider: str = "", judge_model: str = "",
                        max_frames: int = 8, ledger: ExecutionLedger | None = None) -> dict[str, Any]:
        if captured is None:
            captured = capture_lesson_keyframes(lesson_payload, max_frames=max_frames)
        frames = list(captured.get("frames") or [])[:12]
        image_uris = [_uri(frame) for frame in frames]
        if any(not uri for uri in image_uris):
            raise ValueError("NO_CAPTURED_FRAMES")
        if not image_uris:
            raise ValueError("NO_CAPTURED_FRAMES")
        telemetry = captured.get("telemetry") or extract_objective_telemetry(lesson_payload, captured.get("manifest"))
        provider, model = resolve_heterogeneous_judge(generator_provider, judge_provider=judge_provider,
                                                        judge_model=judge_model, policy_bundle=self.policy_bundle)
        context = {"lesson": _summarize_lesson_for_judge(lesson_payload), "telemetry": telemetry,
                   "frames": _frame_catalog(frames)}
        prompt = ("你是小学数学视听教学质量裁判。结合真实截图、逐帧目录及客观遥测，逐维给0至4分；"
                  "0=缺失或错误，2=部分达成但教学缺陷明显，4=清晰准确并充分启发。八维依次为认知难点、视觉因果、声画同步、"
                  "镜头焦点、口语节奏、排版可读性、互动启发、验算迁移。漂亮画面若无数量关系变化或推导，认知难点和视觉因果不超过2。"
                  "只念正确算式但不解释为何列式，认知难点给1.5至2.5。时长和字数不加分；后段无新视觉、重复废话或无逆向验算应扣分。"
                  "语速仅供参考。无过程互动门禁只有结尾测验时互动最多1分，两者都没有则0分。"
                  "redlines仅在确凿触发红线时填入精确错误码：REDLINE_1_MATH_ERROR、REDLINE_2_OPENING_SPOILER、"
                  "REDLINE_3_STATIC_OR_FAULTED_STAGE。未触发任何红线时必须输出空数组[]，严禁输出'无'或解释文本。"
                  "严格输出JSON对象；scores的每个精确英文键必须出现，值为0.0至4.0的浮点数。输出格式示例："
                  '{"scores":{"cognitive_difficulty":3.5,"visual_causality":3.5,"av_sync":3.5,'
                  '"camera_focus":3.5,"spoken_pacing":3.5,"readability":3.5,"interaction_quality":3.5,'
                  '"verification_transfer":3.5},"dimensionEvidence":{},"redlines":[],"strengths":[],'
                  '"failureReasons":[],"improvementHypotheses":[]}。dimensionEvidence须逐维说明帧号与字幕。\n'
                  + json.dumps(context, ensure_ascii=False, default=str))
        resp = self.gateway.audit_multimodal(prompt, images=image_uris, provider=provider, model=model,
                                              json_output=True, timeout_sec=90.0)
        call_ledger = ExecutionLedger()
        call_ledger.record(resp, step="g5_deep_evaluate")
        if ledger is not None:
            ledger.record(resp, step="g5_deep_evaluate")
        parsed = resp.parsed_json if isinstance(resp.parsed_json, (dict,)) else _parse_json_object(resp.text)
        raw_scores = _dict(parsed.get("scores"))
        scores = {dimension: _score(raw_scores.get(dimension)) for dimension in DIMENSIONS}
        if telemetry.get("has_process_interaction_gate") is False:
            scores["interaction_quality"] = min(scores["interaction_quality"], 1.0) if telemetry.get("has_closing_quiz") is True else 0.0
        redlines = _parse_redlines(parsed.get("redlines"))
        if telemetry.get("renderCaptured") is True and (telemetry.get("static_screen_suspected") is True
                                                       or telemetry.get("stage_ready") is False
                                                       or telemetry.get("is_faulted") is True):
            if "REDLINE_3_STATIC_OR_FAULTED_STAGE" not in redlines:
                redlines.append("REDLINE_3_STATIC_OR_FAULTED_STAGE")
        diagnostic = round(sum(scores.values()) / len(DIMENSIONS), 2)
        overall = 0.0 if redlines else diagnostic
        status = "PASS" if not redlines and overall >= PASS_OVERALL_THRESHOLD and all(
            scores[d] >= PASS_STAR_THRESHOLD for d in STAR_DIMENSIONS) else "REJECT"
        evidence = _dict(parsed.get("dimensionEvidence"))
        refs = []
        for frame in frames:
            try:
                time_ms = round(float(frame.get("timeMs", 0.0)))
            except (TypeError, ValueError, OverflowError):
                time_ms = 0
            refs.append(f"{frame.get('tag', 'frame')}@{time_ms}ms:{str(frame.get('sha256', ''))[:12]}")
        gen = (generator_provider or "").strip().lower()
        return {"status": status, "overallScore": overall, "diagnosticScore": diagnostic,
                "scores": scores, "redlines": redlines,
                "dimensionEvidence": {d: str(evidence.get(d) or "") for d in DIMENSIONS},
                "strengths": _strings(parsed.get("strengths")),
                "failureReasons": _strings(parsed.get("failureReasons")),
                "improvementHypotheses": _strings(parsed.get("improvementHypotheses")),
                "evidenceRefs": refs, "telemetry": telemetry, "validatorVersion": VALIDATOR_VERSION,
                "generatorProvider": gen, "requestedJudgeProvider": provider, "requestedJudgeModel": model,
                "judgeProvider": resp.provider, "judgeModel": resp.model,
                "heterogeneous": not gen or resp.provider.lower() != gen,
                "fallbackUsed": bool(getattr(resp, "fallback_used", False)),
                "executionLedger": call_ledger.summary()}

    def _run_single_pairwise(self, first_summary: dict, first_frames: list[dict], first_telemetry: dict,
                             second_summary: dict, second_frames: list[dict], second_telemetry: dict,
                             *, provider: str, model: str, call_ledger: ExecutionLedger,
                             ledger: ExecutionLedger | None = None) -> dict:
        images = [_uri(f) for f in first_frames + second_frames]
        if not images or any(not uri for uri in images):
            raise ValueError("NO_CAPTURED_FRAMES")
        n1 = len(first_frames)
        context = {"方案甲": {"lesson": first_summary, "telemetry": first_telemetry,
                             "frames": _frame_catalog(first_frames)},
                   "方案乙": {"lesson": second_summary, "telemetry": second_telemetry,
                             "frames": _frame_catalog(second_frames)}}
        prompt = (f"双盲比较两套教学作品。第1至{n1}张图属于方案甲，第{n1 + 1}至{len(images)}张图属于方案乙。"
                  "只依据双方真实截图、教学推导、同步、互动与客观遥测判断，不能只看文字脚本。按以下优先级裁决："
                  "第一优先，先检查双方截图与遥测。若一方舞台未就绪(stage_ready=false)、死屏静止"
                  "(static_screen_suspected=true或unique_stage_hashes<=1)、画布崩溃、画面丢失关键算式或数学错误，"
                  "另一方画面正常演进且算式完整，必须直接判正常方胜，严禁判tie。"
                  "第二优先，以截图实际呈现为准比较实景因果推导与过程启发。若一方画面清晰呈现算式推导、"
                  "讲解透彻点破认知难点，并设有过程互动门禁与逆向验算；另一方缺失屏幕算式、仅机械干念数字不讲为什么、"
                  "无过程互动或后段冗长重复且无新画面变化，必须判教学更清晰完整的一方胜。"
                  "缺失过程互动、算理讲解或屏幕算式不是微小风格差异。"
                  "仅当双方在渲染健康度、屏幕算式完整性、算理启发深度、过程互动与逆向验算上都旗鼓相当，"
                  "例如仅口语措辞微调或风格等价，才诚实判tie。绝不因字数、时长或先后位置给低效方案加分。"
                  "严格返回JSON对象："
                  "verdict为first/second/tie/insufficient_evidence之一，confidence为0至1，"
                  "dimensionPreference为对象，rationale与keyDifference为字符串。\n"
                  + json.dumps(context, ensure_ascii=False, default=str))
        resp = self.gateway.audit_multimodal(prompt, images=images, provider=provider, model=model,
                                              json_output=True, timeout_sec=90.0)
        call_ledger.record(resp, step="g5_deep_compare")
        if ledger is not None:
            ledger.record(resp, step="g5_deep_compare")
        parsed = resp.parsed_json if isinstance(resp.parsed_json, (dict,)) else _parse_json_object(resp.text)
        verdict = parsed.get("verdict")
        if verdict not in ("first", "second", "tie", "insufficient_evidence"):
            verdict = "insufficient_evidence"
        try:
            confidence = float(parsed.get("confidence", 0))
        except (TypeError, ValueError, OverflowError):
            confidence = 0.0
        if not math.isfinite(confidence):
            confidence = 0.0
        return {"verdict": verdict, "confidence": round(max(0.0, min(1.0, confidence)), 2),
                "dimensionPreference": _dict(parsed.get("dimensionPreference")),
                "rationale": str(parsed.get("rationale") or ""),
                "keyDifference": str(parsed.get("keyDifference") or ""),
                "judgeProvider": resp.provider, "judgeModel": resp.model,
                "fallbackUsed": bool(getattr(resp, "fallback_used", False))}

    def compare_pair(self, lesson_a: dict[str, Any], lesson_b: dict[str, Any], *,
                     captured_a: dict[str, Any] | None = None, captured_b: dict[str, Any] | None = None,
                     generator_providers: tuple[str, str] = ("", ""), swap_check: bool = True,
                     judge_provider: str = "", judge_model: str = "", frames_per_lesson: int = 5,
                     ledger: ExecutionLedger | None = None) -> dict[str, Any]:
        if captured_a is None:
            captured_a = capture_lesson_keyframes(lesson_a, max_frames=8)
        if captured_b is None:
            captured_b = capture_lesson_keyframes(lesson_b, max_frames=8)
        limit = min(5, max(1, frames_per_lesson))
        a = select_pairwise_representative_frames(list(captured_a.get("frames") or []), limit=limit)
        b = select_pairwise_representative_frames(list(captured_b.get("frames") or []), limit=limit)
        occupied = {p.strip().lower() for p in generator_providers if p.strip()}
        if not judge_provider and len(occupied) == 1:
            provider, model = resolve_heterogeneous_judge(next(iter(occupied)), judge_model=judge_model,
                                                            policy_bundle=self.policy_bundle)
        else:
            selected = judge_provider or next((p for p in ("dashscope", "gemini") if p not in occupied), "dashscope")
            provider, model = resolve_heterogeneous_judge("", judge_provider=selected, judge_model=judge_model,
                                                            policy_bundle=self.policy_bundle)
        call_ledger = ExecutionLedger()
        sa = _summarize_lesson_for_judge(lesson_a, anonymize=True)
        sb = _summarize_lesson_for_judge(lesson_b, anonymize=True)
        ta = dict(captured_a.get("telemetry") or extract_objective_telemetry(lesson_a, captured_a.get("manifest")))
        tb = dict(captured_b.get("telemetry") or extract_objective_telemetry(lesson_b, captured_b.get("manifest")))
        ta.pop("schema_version", None)
        tb.pop("schema_version", None)
        first = self._run_single_pairwise(sa, a, ta, sb, b, tb, provider=provider, model=model,
                                          call_ledger=call_ledger, ledger=ledger)
        mapping_ab = {"first": "A", "second": "B", "tie": "tie", "insufficient_evidence": "insufficient_evidence"}
        verdict_ab = mapping_ab[first["verdict"]]
        second = None
        verdict_ba = None
        if swap_check:
            second = self._run_single_pairwise(sb, b, tb, sa, a, ta, provider=provider, model=model,
                                               call_ledger=call_ledger, ledger=ledger)
            verdict_ba = {"first": "B", "second": "A", "tie": "tie",
                          "insufficient_evidence": "insufficient_evidence"}[second["verdict"]]
        if not swap_check:
            winner, consistent, bias, leaning = verdict_ab, None, False, verdict_ab if verdict_ab in ("A", "B") else None
        elif "insufficient_evidence" in (verdict_ab, verdict_ba):
            winner, consistent, bias, leaning = "insufficient_evidence", verdict_ab == verdict_ba, False, None
        elif verdict_ab == verdict_ba:
            winner, consistent, bias, leaning = verdict_ab, True, False, verdict_ab if verdict_ab in ("A", "B") else None
        elif verdict_ab in ("A", "B") and verdict_ba in ("A", "B"):
            winner, consistent, bias, leaning = "tie", False, True, None
        else:
            winner, consistent, bias = "tie", False, False
            leaning = verdict_ab if verdict_ab in ("A", "B") else verdict_ba
        return {"winner": winner, "swapConsistent": consistent, "positionBiasDetected": bias,
                "leaning": leaning, "passAB": first, "passBA": second,
                "rationale": first["rationale"], "keyDifference": first["keyDifference"],
                "framesPerLesson": {"A": len(a), "B": len(b)},
                "judgeProvider": first["judgeProvider"], "judgeModel": first["judgeModel"],
                "fallbackUsed": first["fallbackUsed"] or bool(second and second["fallbackUsed"]),
                "executionLedger": call_ledger.summary()}
