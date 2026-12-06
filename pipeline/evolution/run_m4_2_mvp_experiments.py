from __future__ import annotations

"""Isolated two-phase lesson evolution and three-arm ablation runner."""

import argparse
import contextlib
import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path
from typing import Any
from unittest.mock import patch

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from pipeline.evolution.problem_dedup_sampler import (load_regression_u10_stems,
                                                       sample_dev_and_unseen_eval_sets)
from server.agent_memory_store import AgentMemoryStore
from server.av_director_v31 import evolution_engine as evolution_module
from server.av_director_v31.evolution_engine import (EvolutionEngine, distill_transferable_exemplar,
                                                       format_exemplars_for_ablation)
from server.av_director_v31.frame_sampler import capture_lesson_keyframes
from server.av_director_v31.g5_deep_judge import G5DeepJudge, resolve_heterogeneous_judge
from server.av_director_v31.orchestrator import LessonOrchestrator
from server.cosyvoice_aligned_tts import CosyVoiceAlignedTTSService
from server.model_gateway import ExecutionLedger, ModelGateway
from server.tts_provider_adapter import TTSProviderAdapter

ENV_ALLOWED = frozenset(("DASHSCOPE_API_KEY", "GEMINI_API_KEY", "DASHSCOPE_VLM_MODEL",
                         "GEMINI_FAST_MODEL", "GEMINI_PRO_MODEL", "BIVVIA_V31_SIGNING_KEY"))


def load_environment() -> None:
    path = REPO_ROOT / ".env"
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        found = re.match(r"^\s*(?:export\s+)?([A-Z_]+)\s*=\s*(.*?)\s*$", line)
        if found and found.group(1) in ENV_ALLOWED and found.group(1) not in os.environ:
            os.environ[found.group(1)] = found.group(2).strip("\"'")


def _empty_cost() -> dict[str, int | float]:
    return {key: 0 for key in ("directorCalls", "directorTokens", "repairCalls", "ttsSynthesesCount",
                                "ttsAudioTotalMs", "frameCaptureCount", "judgeCalls", "judgeTokens",
                                "totalTokens", "wallTimeMs")}


def _add_cost(total: dict, part: dict) -> None:
    for key in total:
        total[key] = round(total[key] + (part.get(key) or 0), 2)


def _pair_summary(pair: dict | None) -> dict | None:
    if pair is None:
        return None
    return {key: pair.get(key) for key in ("winner", "swapConsistent", "positionBiasDetected",
                                            "judgeProvider", "judgeModel", "executionLedger")}


class _OfflineOrchestrator:
    def __init__(self, memory: AgentMemoryStore) -> None:
        self.memory = memory
        self.gateway = _OfflineGateway()
        self.tts = _OfflineTTS()

    def _solution(self, stem: str) -> dict:
        return {"status": "verified", "finalAnswer": {"value": 1}, "entities": {"count": 1}}


class _OfflineGateway:
    def candidate(self, label: str) -> str:
        return label


class _OfflineTTS:
    def synthesize(self, label: str) -> str:
        return "synthetic:" + label


class _OfflineJudge:
    def evaluate_lesson(self, payload: dict, **kwargs: Any) -> dict:
        label = payload["bundle"].get("syntheticId", "baseline")
        score = 3.55 if label.endswith("hyp_2") or label.endswith(":C") else 3.25
        return {"status": "PASS", "overallScore": score, "diagnosticScore": score,
                "strengths": ["数量变化与推导对应"], "failureReasons": [], "redlines": [],
                "executionLedger": {"total_calls": 0, "total_tokens": 0}}

    def compare_pair(self, a: dict, b: dict, **kwargs: Any) -> dict:
        first = a["bundle"]["syntheticId"]
        second = b["bundle"]["syntheticId"]
        winner = "B" if second.endswith("hyp_2") or second.endswith(":C") else "tie"
        if first.endswith(":C"):
            winner = "A"
        return {"winner": winner, "swapConsistent": True, "positionBiasDetected": False,
                "judgeProvider": "synthetic", "judgeModel": "fixture",
                "executionLedger": {"total_calls": 0, "total_tokens": 0}}


def _offline_preview(orch: Any, stem: str, verified: dict, **kwargs: Any) -> dict:
    directive = kwargs.get("strategy_directive", "")
    exemplars = kwargs.get("exemplars") or []
    label = "hyp_2" if "互动" in directive else "hyp_1" if directive else "baseline"
    if exemplars:
        label = "ablation:C" if "normalized_stem" not in exemplars[0] else "ablation:B"
    label = orch.gateway.candidate(label)
    return {"status": "preview_ready", "qualificationTier": "preview_only", "gatesComplete": False,
            "cacheEligible": False, "bundle": None, "signature": None,
            "previewScore": {"baseline": 70, "hyp_1": 90, "hyp_2": 80,
                             "ablation:B": 75, "ablation:C": 78}[label],
            "draft": {"plan": {"cognitiveDifficulty": "理解数量关系", "acts": [{"name": "观察"}]},
                      "script": {"syntheticId": label}, "scene": {"syntheticId": label}},
            "executionLedger": {"total_calls": 0, "total_tokens": 0}}


def _offline_compile(orch: Any, stem: str, verified: dict, draft: dict, **kwargs: Any) -> dict:
    label = draft["scene"]["syntheticId"]
    return {"status": "ok", "qualificationTier": "playable_fast", "gatesComplete": True,
            "cacheEligible": False,
            "bundle": {"syntheticId": label, "sceneArtifact": {"sceneTree": {
                "primitiveId": "object_cluster", "subMode": "queue_group"}}},
            "audioUrl": orch.tts.synthesize(label), "gateResults": [{"gateId": f"G{i}", "status": "PASS"}
                                                                for i in range(1, 6)],
            "ttsSyntheses": 1, "ttsAudioMs": 1000, "repairCalls": 0,
            "executionLedger": {"total_calls": 0, "total_tokens": 0}}


def _offline_capture(payload: dict) -> dict:
    return {"frames": [{"sha256": "synthetic", "timeMs": 0, "tag": "opening"}],
            "telemetry": {"renderCaptured": False}}


def _ablation_one(orch: Any, judge: Any, stem: str, solution: dict, mode: str,
                  raw_exemplars: list[dict], provider: str, model: str,
                  capture_fn: Any) -> tuple[dict, dict | None, dict | None]:
    started = time.perf_counter()
    director_ledger, judge_ledger = ExecutionLedger(), ExecutionLedger()
    preview = evolution_module.preview_candidate_without_tts(
        orch, stem, solution, provider=provider, model=model,
        exemplars=format_exemplars_for_ablation(raw_exemplars, mode), ledger=director_ledger)
    record = {"mode": mode, "previewStatus": preview["status"],
              "qualificationTier": preview["qualificationTier"], "previewScore": preview["previewScore"],
              "gatePassed": False, "g5DeepPassed": False, "diagnosticScore": None}
    compiled = None
    captured = None
    draft = preview.get("draft")
    if isinstance(draft, dict) and draft.get("plan") and draft.get("script") and draft.get("scene"):
        compiled = evolution_module.compile_and_gate_candidate(
            orch, stem, solution, draft, provider=provider, model=model, ledger=director_ledger)
        record["qualificationTier"] = compiled["qualificationTier"]
        record["gatePassed"] = compiled["status"] == "ok" and compiled["gatesComplete"]
        record["gateResults"] = compiled.get("gateResults", [])
        if record["gatePassed"]:
            payload = {"bundle": compiled["bundle"], "audioUrl": compiled["audioUrl"]}
            captured = capture_fn(payload)
            report = judge.evaluate_lesson(payload, captured=captured, generator_provider=provider,
                                           ledger=judge_ledger)
            record["g5DeepPassed"] = report["status"] == "PASS"
            record["diagnosticScore"] = report["diagnosticScore"]
            record["g5DeepStatus"] = report["status"]
    ds, js = director_ledger.summary(), judge_ledger.summary()
    cost = _empty_cost()
    cost.update({"directorCalls": ds["total_calls"], "directorTokens": ds["total_tokens"],
                 "repairCalls": compiled.get("repairCalls", 0) if compiled else 0,
                 "ttsSynthesesCount": compiled.get("ttsSyntheses", 0) if compiled else 0,
                 "ttsAudioTotalMs": compiled.get("ttsAudioMs", 0) if compiled else 0,
                 "frameCaptureCount": int(captured is not None),
                 "judgeCalls": js["total_calls"], "judgeTokens": js["total_tokens"],
                 "totalTokens": ds["total_tokens"] + js["total_tokens"],
                 "wallTimeMs": round((time.perf_counter() - started) * 1000, 2)})
    record["costLedger"] = cost
    return record, ({"bundle": compiled["bundle"], "audioUrl": compiled["audioUrl"]}
                    if compiled and record["gatePassed"] else None), captured


def run_m4_2_mvp_experiments(*, offline_smoke: bool = False, live: bool = False,
                             provider: str = "gemini", model: str = "", dev_count: int = 2,
                             candidate_count: int = 2, eval_count: int = 2,
                             out: str | Path | None = None) -> dict[str, Any]:
    if offline_smoke == live:
        raise ValueError("SELECT_EXACTLY_ONE_MODE")
    if min(dev_count, candidate_count, eval_count) < 1:
        raise ValueError("COUNTS_MUST_BE_POSITIVE")
    if out is not None:
        output_path = Path(out).resolve()
        allowed_output_root = REPO_ROOT / "docs" / "baseline" / "M4"
        if output_path.is_relative_to(REPO_ROOT) and not (
            output_path.is_relative_to(allowed_output_root) and output_path.suffix == ".json"
        ):
            raise ValueError("OUTPUT_MUST_BE_OUTSIDE_REPOSITORY")
    if live:
        load_environment()
    judge_provider = "synthetic" if offline_smoke else resolve_heterogeneous_judge(provider)[0]
    total = _empty_cost()
    phase_a = []
    phase_b = []
    exemplars = []
    with tempfile.TemporaryDirectory(prefix="m4_2b_") as temp_name:
        temp = Path(temp_name)
        memory = AgentMemoryStore(str(temp / "memory.sqlite"))
        solved_cache: dict[str, dict] = {}
        if offline_smoke:
            orch, judge = _OfflineOrchestrator(memory), _OfflineJudge()
            capture_fn = _offline_capture
            patches = (patch.object(evolution_module, "preview_candidate_without_tts", _offline_preview),
                       patch.object(evolution_module, "compile_and_gate_candidate", _offline_compile))
        else:
            gateway = ModelGateway()
            service = CosyVoiceAlignedTTSService(cache_dir=temp / "tts")
            orch = LessonOrchestrator(memory=memory, gateway=gateway,
                                      tts=TTSProviderAdapter(service=service))
            if not orch.key:
                raise ValueError("SIGNING_KEY_MISSING")
            judge = G5DeepJudge(gateway)
            capture_fn = lambda payload: capture_lesson_keyframes(payload, out_dir=temp / "capture", max_frames=8)
            patches = ()
        excluded_stems = list(load_regression_u10_stems(REPO_ROOT))
        if live:
            def solver_check_fn(stem: str) -> bool:
                if stem not in solved_cache:
                    solved_cache[stem] = orch._solution(stem)
                return solved_cache[stem].get("status") == "verified"

            while True:
                dataset = sample_dev_and_unseen_eval_sets(
                    REPO_ROOT / "data" / "popbook_bank.sqlite", dev_count=dev_count,
                    eval_count=eval_count, excluded_stems=excluded_stems,
                    solver_check_fn=solver_check_fn)
                unverified_eval = [item["stem"] for item in dataset["unseenEvalSet"]
                                   if not solver_check_fn(item["stem"])]
                if not unverified_eval:
                    break
                excluded_stems.extend(unverified_eval)
        else:
            dataset = sample_dev_and_unseen_eval_sets(
                REPO_ROOT / "data" / "popbook_bank.sqlite", dev_count=dev_count,
                eval_count=eval_count, excluded_stems=excluded_stems)
        with contextlib.ExitStack() as stack:
            for item in patches:
                stack.enter_context(item)
            engine = EvolutionEngine(orch, judge, capture_fn=capture_fn)
            for item in dataset["devSet"]:
                solution = solved_cache[item["stem"]] if live else orch._solution(item["stem"])
                if solution.get("status") != "verified":
                    phase_a.append({"id": item["id"], "status": "unverified_solution"})
                    continue
                result = engine.evolve_problem(
                    item["stem"], provider=provider, model=model, candidate_count=candidate_count,
                    top_m_for_tts=max(1, candidate_count - 1), audit_all_previews_with_tts=True,
                    verified_solution=solution)
                winner = result.get("winnerRecord")
                report = winner.get("g5DeepReport", {}) if winner else {}
                distilled = None
                if report.get("status") == "PASS" and report.get("overallScore", 0) >= 3.0:
                    distilled = distill_transferable_exemplar(
                        "m4-2b-" + str(item["id"]), "数学数量关系", [item["unitTitle"]],
                        item["stem"], winner, [r for r in result["records"] if r["candidateId"] != result["winner"]])
                    memory.upsert_golden_exemplar(**distilled)
                    exemplars.append(distilled)
                baseline = next((r for r in result.get("records", []) if r["candidateId"] == "baseline"), {})
                row = {"id": item["id"], "status": result["status"],
                       "baseline": {"status": baseline.get("g5DeepReport", {}).get("status"),
                                    "diagnosticScore": baseline.get("g5DeepReport", {}).get("diagnosticScore")},
                       "candidates": [{"candidateId": r["candidateId"],
                                       "qualificationTier": r.get("compiled", {}).get(
                                           "qualificationTier", r["preview"]["qualificationTier"]),
                                       "previewScore": r["preview"]["previewScore"],
                                       "g5DeepStatus": r.get("g5DeepReport", {}).get("status"),
                                       "diagnosticScore": r.get("g5DeepReport", {}).get("diagnosticScore")}
                                      for r in result["records"]],
                       "screeningAudit": result.get("screeningAudit"),
                       "pairwiseResults": [_pair_summary(p["result"]) for p in result.get("pairwiseResults", [])],
                       "winner": result.get("winner"),
                       "winnerCandidateId": result.get("winner"),
                       "improvedOverBaseline": result.get("improvedOverBaseline", False),
                       "exemplarDistilled": distilled is not None,
                       "costLedger": result.get("costLedger", _empty_cost())}
                phase_a.append(row)
                _add_cost(total, row["costLedger"])
            exemplar_source = "phase_a_memory" if exemplars else "none_no_g5_passed_exemplar"
            if not exemplars:
                folder = REPO_ROOT / "public" / "av_lessons" / "v31_unseen"
                for index in range(1, 11):
                    matches = sorted(folder.glob(f"u{index:02d}*.json"))
                    if len(matches) != 1:
                        continue
                    payload = json.loads(matches[0].read_text(encoding="utf-8"))
                    captured = capture_fn(payload)
                    judge_ledger = ExecutionLedger()
                    fallback_report = judge.evaluate_lesson(
                        payload, captured=captured, generator_provider=provider, ledger=judge_ledger)
                    judge_cost = judge_ledger.summary()
                    _add_cost(total, {"frameCaptureCount": 1, "judgeCalls": judge_cost["total_calls"],
                                      "judgeTokens": judge_cost["total_tokens"],
                                      "totalTokens": judge_cost["total_tokens"]})
                    if fallback_report.get("status") != "PASS" or fallback_report.get("overallScore", 0) < 3.0:
                        continue
                    reference_stem = payload["bundle"]["problemSpec"]["statementText"]
                    distilled = distill_transferable_exemplar(
                        f"m4-2b-reference-{index:02d}", "数学数量关系", ["回归代表"],
                        reference_stem, {"candidateId": "reference", "bundle": payload["bundle"],
                                         "g5DeepReport": fallback_report})
                    memory.upsert_golden_exemplar(**distilled)
                    exemplars.append(distilled)
                    exemplar_source = "g5_checked_regression_reference"
                    break
            for item in dataset["unseenEvalSet"]:
                solution = solved_cache[item["stem"]] if live else orch._solution(item["stem"])
                if solution.get("status") != "verified":
                    phase_b.append({"id": item["id"], "status": "unverified_solution"})
                    continue
                retrieved = memory.retrieve_golden_exemplars(
                    item["stem"], domain="数学数量关系", top_k=len(exemplars)) if exemplars else []
                mode_rows, payloads, captures = {}, {}, {}
                for mode in ("A", "B", "C"):
                    row, payload, captured = _ablation_one(
                        orch, judge, item["stem"], solution, mode, retrieved,
                        provider, model, capture_fn)
                    mode_rows[mode], payloads[mode], captures[mode] = row, payload, captured
                    _add_cost(total, row["costLedger"])
                pairs = {}
                for other in ("A", "B"):
                    if payloads[other] is not None and payloads["C"] is not None:
                        pair_ledger = ExecutionLedger()
                        pair_started = time.perf_counter()
                        pair = judge.compare_pair(payloads[other], payloads["C"],
                                                  captured_a=captures[other], captured_b=captures["C"],
                                                  generator_providers=(provider, provider), swap_check=True,
                                                  ledger=pair_ledger)
                        pairs["cVs" + other] = _pair_summary(pair)
                        summary = pair_ledger.summary()
                        _add_cost(total, {"judgeCalls": summary["total_calls"],
                                          "judgeTokens": summary["total_tokens"],
                                          "totalTokens": summary["total_tokens"],
                                          "wallTimeMs": round((time.perf_counter() - pair_started) * 1000, 2)})
                    else:
                        pairs["cVs" + other] = None
                phase_b.append({"id": item["id"], "status": "ok", "modes": mode_rows,
                                "pairwise": pairs, "exemplarSource": exemplar_source})
    valid_a = [row for row in phase_a if "candidates" in row]
    audits = [row["screeningAudit"] for row in valid_a if row["screeningAudit"] is not None]
    valid_b = [row for row in phase_b if row.get("status") == "ok"]
    summary = {}
    for mode in ("A", "B", "C"):
        rows = [row["modes"][mode] for row in valid_b]
        scores = [row["diagnosticScore"] for row in rows if row["diagnosticScore"] is not None]
        cost = _empty_cost()
        for row in rows:
            _add_cost(cost, row["costLedger"])
        summary[mode] = {"gatePassRate": round(sum(r["gatePassed"] for r in rows) / len(rows), 3) if rows else 0.0,
                         "g5DeepPassRate": round(sum(r["g5DeepPassed"] for r in rows) / len(rows), 3) if rows else 0.0,
                         "meanDiagnosticScore": round(sum(scores) / len(scores), 3) if scores else None,
                         "costLedger": cost}
    for other in ("A", "B"):
        counts = {"win": 0, "tie": 0, "loss": 0, "insufficientEvidence": 0}
        for row in valid_b:
            pair = row["pairwise"]["cVs" + other]
            if pair:
                outcome = pair["winner"]
                counts["win" if outcome == "B" else "loss" if outcome == "A" else
                       "tie" if outcome == "tie" else "insufficientEvidence"] += 1
        summary["cVs" + other] = counts
    report = {"mode": "offline_smoke" if offline_smoke else "live", "syntheticEvidence": offline_smoke,
              "provider": provider, "judgeProvider": judge_provider, "dataset": dataset,
              "phaseAEvolution": phase_a,
              "phaseASummary": {"overallFalseRejectionRate":
                                round(sum(a["falseRejectionRate"] for a in audits) / len(audits), 3)
                                if audits else None,
                                "evolutionWinRate": round(sum(r["improvedOverBaseline"] for r in valid_a) /
                                                          len(valid_a), 3) if valid_a else 0.0,
                                "distilledCount": sum(row.get("exemplarDistilled", False) for row in phase_a),
                                "exemplarSource": exemplar_source},
              "distilledExemplars": exemplars, "phaseBAblation": phase_b,
              "ablationSummary": summary, "totalCostLedger": total}
    if out is not None:
        Path(out).write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--offline-smoke", action="store_true")
    group.add_argument("--live", action="store_true")
    parser.add_argument("--provider", default="gemini")
    parser.add_argument("--model", default="")
    parser.add_argument("--dev-count", type=int, default=2)
    parser.add_argument("--candidate-count", type=int, default=2)
    parser.add_argument("--eval-count", type=int, default=2)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    report = run_m4_2_mvp_experiments(
        offline_smoke=args.offline_smoke, live=args.live, provider=args.provider,
        model=args.model, dev_count=args.dev_count, candidate_count=args.candidate_count,
        eval_count=args.eval_count, out=args.out)
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
