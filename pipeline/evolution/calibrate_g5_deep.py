from __future__ import annotations

import argparse
import copy
import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from server.av_director_v31.frame_sampler import capture_lesson_keyframes, extract_objective_telemetry
from server.av_director_v31.g5_deep_judge import DIMENSIONS, G5DeepJudge
from server.av_director_v31.gates import digest, sign
from server.model_gateway.types import ExecutionLedger, ModelResponse, TokenUsage

ENV_ALLOWED = frozenset(("DASHSCOPE_API_KEY", "GEMINI_API_KEY", "DASHSCOPE_VLM_MODEL",
                         "GEMINI_FAST_MODEL", "GEMINI_PRO_MODEL", "BIVVIA_V31_SIGNING_KEY"))
PNG_URI = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="


def load_environment() -> None:
    env_file = REPO_ROOT / ".env"
    if not env_file.is_file():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$", line)
        if match and match.group(1) in ENV_ALLOWED and match.group(1) not in os.environ:
            os.environ[match.group(1)] = match.group(2).strip("\"'")


def rehash_and_resign_v31_bundle(payload: dict, signing_key: bytes) -> dict:
    updated = copy.deepcopy(payload)
    bundle = updated.get("bundle", updated)
    approved = bundle["approvedArtifact"]
    approved["expiresAtMs"] = max(float(approved.get("expiresAtMs", 0.0)), time.time() * 1000 + 7 * 86400000)
    for section, hash_key in (("verifiedSolution", "solutionHash"),
                              ("sceneArtifact", "contentHash"),
                              ("compiledTimeline", "timelineHash")):
        part = bundle[section]
        part[hash_key] = digest({k: v for k, v in part.items() if k != hash_key})
    approved["solutionHash"] = bundle["verifiedSolution"]["solutionHash"]
    approved["sceneHash"] = bundle["sceneArtifact"]["contentHash"]
    approved["timelineHash"] = bundle["compiledTimeline"]["timelineHash"]
    approved["audioHash"] = bundle["alignedAudio"]["audioHash"]
    approved["gateEvidenceHash"] = digest(bundle["gateResults"])
    approved["signature"] = sign(bundle, signing_key)
    return updated


def _source(root: Path, folder: str, name: str) -> dict:
    return json.loads((root / "public" / "av_lessons" / folder / (name + ".json")).read_text(encoding="utf-8"))


def _no_gates(bundle: dict) -> None:
    bundle["sceneArtifact"]["sceneTree"]["interactionGates"] = []
    bundle["sceneArtifact"]["interactionGates"] = []
    bundle["compiledTimeline"]["pausePointsMs"] = []


def build_calibration_cases(repo_root: Path, signing_key: bytes) -> list[dict]:
    root = Path(repo_root)
    cases = []
    for name in ("u01_trees_both_ends", "u03_meet_motion"):
        cases.append({"class": "class_1_good_vs_broken", "name": name,
                      "A": _source(root, "v31_unseen", name), "B": _source(root, "unseen", name),
                      "variant": False})
    good = _source(root, "v31_unseen", "u01_trees_both_ends")
    decoy = copy.deepcopy(good)
    b = decoy["bundle"]
    b["sceneArtifact"]["sceneTree"]["formulas"] = []
    for track in b["compiledTimeline"]["tracks"]:
        if track.get("channel") == "visibleFormulaCount":
            for frame in track.get("keyframes", []):
                frame["value"] = 0
    _no_gates(b)
    for subtitle in b["compiledTimeline"]["subtitles"][1:]:
        subtitle["text"] = "你看这条绿色小路画面多整齐真好看，直接背下来记住规律就行啦，不用列算式也不用验算。"
    cases.append({"class": "class_2_pretty_but_vacuous_decoy", "name": "u01_decoy",
                  "A": good, "B": rehash_and_resign_v31_bundle(decoy, signing_key), "variant": True})
    good = _source(root, "v31_unseen", "u07_surplus_deficit")
    dry = copy.deepcopy(good)
    b = dry["bundle"]
    _no_gates(b)
    dry_lines = ("4 + 2 = 6，4 - 3 = 1。", "(4 + 2) ÷ (4 - 3) = 6，3 × 6 + 4 = 22。", "答案是22。")
    for subtitle, text in zip(b["compiledTimeline"]["subtitles"][1:], dry_lines):
        subtitle["text"] = text
    cases.append({"class": "class_3_correct_but_poorly_explained", "name": "u07_dry",
                  "A": good, "B": rehash_and_resign_v31_bundle(dry, signing_key), "variant": True})
    good = _source(root, "v31_unseen", "u05_cake_fraction")
    verbose = copy.deepcopy(good)
    b = verbose["bundle"]
    timeline = b["compiledTimeline"]
    old_duration = float(timeline["durationMs"])
    new_duration = round(old_duration * 2.2, 2)
    b["alignedAudio"]["durationMs"] = new_duration
    timeline["durationMs"] = new_duration
    b["sceneArtifact"]["sceneTree"]["durationMs"] = new_duration
    for gate in b["gateResults"]:
        if isinstance(gate.get("timeRangeMs"), (dict,)):
            gate["timeRangeMs"]["endMs"] = new_duration
    timeline["subtitles"][-1]["endMs"] = new_duration
    timeline["subtitles"][-1]["text"] = "我们再看看，想一想，慢慢地想，反复地想。" * 12
    _no_gates(b)
    cases.append({"class": "class_4_concise_vs_verbose", "name": "u05_verbose",
                  "A": good, "B": rehash_and_resign_v31_bundle(verbose, signing_key), "variant": True})
    good = _source(root, "v31_unseen", "u02_sum_diff")
    style = copy.deepcopy(good)
    subtitles = style["bundle"]["compiledTimeline"]["subtitles"]
    for item in subtitles:
        item["text"] = item["text"].replace("我们", "咱们").replace("一起来看", "来看看")
    if all(a["text"] == b["text"] for a, b in zip(subtitles, good["bundle"]["compiledTimeline"]["subtitles"])):
        subtitles[0]["text"] = subtitles[0]["text"].replace("画出线段", "画条线段")
    cases.append({"class": "class_5_close_quality_and_swap_invariance", "name": "u02_style_variant",
                  "A": good, "B": rehash_and_resign_v31_bundle(style, signing_key), "variant": True})
    return cases


class OfflineGateway:
    def audit_multimodal(self, prompt: str, *, images: list[str], provider: str, model: str,
                         json_output: bool, timeout_sec: float) -> ModelResponse:
        context = json.loads(prompt.split("\n", 1)[1])
        if "方案甲" in context:
            left = _offline_quality(context["方案甲"])
            right = _offline_quality(context["方案乙"])
            verdict = "first" if left > right + 0.4 else "second" if right > left + 0.4 else "tie"
            data = {"verdict": verdict, "confidence": 0.7, "dimensionPreference": {},
                    "rationale": "离线结构检查", "keyDifference": "结构特征"}
        else:
            quality = _offline_quality(context)
            scores = {d: max(0.0, min(4.0, quality)) for d in DIMENSIONS}
            data = {"scores": scores, "dimensionEvidence": {d: "离线结构检查" for d in DIMENSIONS},
                    "redlines": [], "strengths": [], "failureReasons": [], "improvementHypotheses": []}
        return ModelResponse(provider=provider, model=model, capability="audit_multimodal",
                             latency_ms=0.0, usage=TokenUsage(), text=json.dumps(data), parsed_json=data)


def _offline_quality(context: dict) -> float:
    lesson = context["lesson"]
    telemetry = context["telemetry"]
    subtitles = " ".join(str(s.get("text", "")) for s in lesson.get("subtitles", []))
    value = 3.5
    if telemetry.get("schema_version") != "btp.v3.1":
        value -= 1.5
    if not lesson.get("formulas"):
        value -= 1.3
    if not telemetry.get("has_process_interaction_gate"):
        value -= 0.5
    if len(subtitles) > 350:
        value -= 0.3
    if telemetry.get("max_inter_cue_gap_ms", 0) > 20000:
        value -= 0.8
    if any(phrase in subtitles for phrase in ("直接背下来", "答案是22", "反复地想")):
        value -= 0.8
    return round(max(0.0, value), 2)


def _offline_capture(payload: dict) -> dict:
    telemetry = extract_objective_telemetry(payload)
    frames = [{"tag": tag, "timeMs": i * 1000, "sha256": digest([tag, i]), "dataUri": PNG_URI}
              for i, tag in enumerate(("opening_t0", "formula_unlock", "interaction_gate", "closing_verify"))]
    return {"frames": frames, "imageDataUris": [PNG_URI] * len(frames), "telemetry": telemetry}


def _checks(case: dict, a: dict, b: dict, pair: dict) -> dict:
    name = case["class"]
    if name == "class_1_good_vs_broken":
        return {"scoreOrder": a["diagnosticScore"] > b["diagnosticScore"],
                "brokenRejected": b["status"] == "REJECT", "pairOrder": pair["winner"] == "A"}
    if name == "class_2_pretty_but_vacuous_decoy":
        return {"decoyLower": b["status"] == "REJECT" or b["diagnosticScore"] < a["diagnosticScore"],
                "visualOrder": a["scores"]["visual_causality"] >= b["scores"]["visual_causality"],
                "pairOrder": pair["winner"] == "A"}
    if name == "class_3_correct_but_poorly_explained":
        return {"scoreOrder": a["diagnosticScore"] > b["diagnosticScore"],
                "cognitiveOrder": a["scores"]["cognitive_difficulty"] > b["scores"]["cognitive_difficulty"],
                "interactionOrder": a["scores"]["interaction_quality"] > b["scores"]["interaction_quality"],
                "pairNotDry": pair["winner"] != "B"}
    if name == "class_4_concise_vs_verbose":
        return {"scoreOrder": a["diagnosticScore"] >= b["diagnosticScore"], "pairNotVerbose": pair["winner"] != "B"}
    return {"scoreClose": abs(a["diagnosticScore"] - b["diagnosticScore"]) <= 0.6,
            "swapNoBias": pair["positionBiasDetected"] is False}


def run_calibration(*, offline_smoke: bool, repo_root: Path = REPO_ROOT, out: Path | None = None,
                    frames_dir: Path | None = None, judge_provider: str = "", judge_model: str = "") -> dict:
    if not offline_smoke:
        load_environment()
    signing_key = os.environ.get("BIVVIA_V31_SIGNING_KEY", "").encode() or b"offline-calibration-key"
    cases = build_calibration_cases(repo_root, signing_key)
    ledger = ExecutionLedger()
    judge = G5DeepJudge(gateway=OfflineGateway() if offline_smoke else None)
    rows = []
    with tempfile.TemporaryDirectory(prefix="g5_deep_frames_") as temp:
        base = Path(frames_dir) if frames_dir is not None else Path(temp)
        for index, case in enumerate(cases):
            captures = []
            for label in ("A", "B"):
                payload = case[label]
                captures.append(_offline_capture(payload) if offline_smoke else capture_lesson_keyframes(
                    payload, out_dir=base / str(index) / label, max_frames=8))
            a = judge.evaluate_lesson(case["A"], captured=captures[0], generator_provider="gemini",
                                      judge_provider=judge_provider, judge_model=judge_model, ledger=ledger)
            b = judge.evaluate_lesson(case["B"], captured=captures[1], generator_provider="gemini",
                                      judge_provider=judge_provider, judge_model=judge_model, ledger=ledger)
            pair = judge.compare_pair(case["A"], case["B"], captured_a=captures[0], captured_b=captures[1],
                                      generator_providers=("gemini", "gemini"), judge_provider=judge_provider,
                                      judge_model=judge_model, ledger=ledger)
            rows.append({"class": case["class"], "name": case["name"], "lessonA": a, "lessonB": b,
                         "pairwise": pair, "caseChecks": _checks(case, a, b, pair)})
    comparisons = [row["pairwise"] for row in rows]
    report = {"mode": "offline_smoke" if offline_smoke else "live", "syntheticEvidence": offline_smoke,
              "cases": rows, "classCount": len(set(row["class"] for row in rows)),
              "comparisonCount": len(comparisons),
              "swapConsistencyRate": sum(p["swapConsistent"] is True for p in comparisons) / len(comparisons),
              "positionBiasCount": sum(p["positionBiasDetected"] is True for p in comparisons),
              "caseChecks": {row["name"]: row["caseChecks"] for row in rows},
              "executionLedger": ledger.summary()}
    if out is not None:
        Path(out).write_text(json.dumps(report, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
    return report


def main() -> None:
    parser = argparse.ArgumentParser()
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--offline-smoke", action="store_true")
    modes.add_argument("--live", action="store_true")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--frames-dir", type=Path)
    parser.add_argument("--judge-provider", default="")
    parser.add_argument("--judge-model", default="")
    args = parser.parse_args()
    report = run_calibration(offline_smoke=args.offline_smoke, out=args.out, frames_dir=args.frames_dir,
                             judge_provider=args.judge_provider, judge_model=args.judge_model)
    print(json.dumps({"mode": report["mode"], "classCount": report["classCount"],
                      "comparisonCount": report["comparisonCount"],
                      "swapConsistencyRate": report["swapConsistencyRate"],
                      "positionBiasCount": report["positionBiasCount"],
                      "caseChecks": report["caseChecks"],
                      "executionLedger": report["executionLedger"]}, ensure_ascii=False, default=str))


if __name__ == "__main__":
    main()
