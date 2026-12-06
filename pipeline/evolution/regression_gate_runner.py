from __future__ import annotations

"""Ten independent admission checks for immutable policy regression evidence.

Each case accepts case_id, grade, topic, is_unseen, math_verified,
gate_passed, g5_deep_passed, diagnostic_score, redlines, primitive_id,
total_tokens, and latency_ms. Missing evidence fails the relevant check.
"""

import math
from collections import Counter, defaultdict
from typing import Any

from server.agent_memory_store import AgentMemoryStore, _assert_privacy_clean


def _number(value: Any, default: float = 0.0) -> float:
    try:
        result = float(value)
        return result if math.isfinite(result) else default
    except (TypeError, ValueError, OverflowError):
        return default


def _valid_cost(value: Any) -> bool:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    try:
        return math.isfinite(value) and value >= 0
    except (TypeError, ValueError, OverflowError):
        return False


def evaluate_anti_regression_suite(
    case_results: list[dict[str, Any]], baseline_summary: dict[str, Any] | None = None,
    *, dual_cloud_ready: bool = True, max_topic_drop: float = 0.15,
    max_worst_case_drop: float = 0.10, max_single_primitive_share: float = 0.65,
    max_token_ratio: float = 1.35, max_latency_ratio: float = 1.50,
    min_mean_score: float = 3.0,
) -> dict[str, Any]:
    if not case_results:
        raise ValueError("EMPTY_REGRESSION_SUITE")
    baseline = baseline_summary or {}
    total = len(case_results)
    grades: dict[str, list[float]] = defaultdict(list)
    topics: dict[str, list[float]] = defaultdict(list)
    primitives: Counter = Counter()
    scores = []
    tokens = []
    latencies = []
    unseen = []
    redline_invalid = 0
    cost_invalid = False
    for case in case_results:
        score = _number(case.get("diagnostic_score"))
        scores.append(score)
        grades[str(case.get("grade", "unknown"))].append(score)
        topics[str(case.get("topic", "unknown"))].append(score)
        primitives[str(case.get("primitive_id", "unknown"))] += 1
        if not isinstance(case.get("redlines"), list):
            redline_invalid += 1
        for field in ("total_tokens", "latency_ms"):
            if not _valid_cost(case.get(field)):
                cost_invalid = True
        tokens.append(_number(case.get("total_tokens")))
        latencies.append(_number(case.get("latency_ms")))
        if case.get("is_unseen") is True:
            unseen.append(case)
    latencies.sort()
    mean = lambda values: sum(values) / len(values)
    summary = {
        "totalCases": total,
        "mathErrorCount": sum(case.get("math_verified") is not True for case in case_results),
        "redlineCount": sum(len(case["redlines"]) for case in case_results
                            if isinstance(case.get("redlines"), list)),
        "redlineInvalidCount": redline_invalid,
        "gatePassRate": sum(case.get("gate_passed") is True for case in case_results) / total,
        "g5DeepPassRate": sum(case.get("g5_deep_passed") is True for case in case_results) / total,
        "meanDiagnosticScore": mean(scores),
        "minDiagnosticScore": min(scores),
        "unseenCaseCount": len(unseen),
        "unseenPassRate": sum(case.get("gate_passed") is True and
                              case.get("g5_deep_passed") is True for case in unseen) / len(unseen)
                          if unseen else 0.0,
        "byGrade": {key: mean(values) for key, values in sorted(grades.items())},
        "byTopic": {key: mean(values) for key, values in sorted(topics.items())},
        "primitiveDistribution": dict(sorted(primitives.items())),
        "maxSinglePrimitiveShare": max(primitives.values()) / total,
        "distinctTopics": len(topics),
        "meanTokens": mean(tokens),
        "p95LatencyMs": latencies[math.ceil(total * 0.95) - 1],
        "dualCloudReady": dual_cloud_ready is True,
    }
    local = []
    for field in ("byGrade", "byTopic"):
        for key, prior in (baseline.get(field) or {}).items():
            if key not in summary[field] or summary[field][key] < _number(prior) - max_topic_drop:
                local.append({"dimension": field, "key": key,
                              "baseline": _number(prior), "current": summary[field].get(key)})
    checks = {
        "zero_math_errors": summary["mathErrorCount"] == 0,
        "zero_redlines": summary["redlineCount"] == 0 and redline_invalid == 0,
        "gate_pass_non_regression": (summary["gatePassRate"] >= _number(
            baseline.get("gatePassRate", 0.8)) and summary["g5DeepPassRate"] >= _number(
            baseline.get("g5DeepPassRate", 0.8))),
        "mean_quality_non_regression": summary["meanDiagnosticScore"] >= max(
            min_mean_score, _number(baseline.get("meanDiagnosticScore", min_mean_score))),
        "per_grade_and_topic_floor": not local,
        "worst_case_floor": summary["minDiagnosticScore"] >= (
            _number(baseline["minDiagnosticScore"]) - max_worst_case_drop
            if "minDiagnosticScore" in baseline else 3.0),
        "unseen_generalization_included": summary["unseenCaseCount"] >= 1 and
            summary["unseenPassRate"] >= _number(baseline.get("unseenPassRate", 0.75)),
        "creative_diversity_preserved": total < 4 or len(topics) < 3 or
            summary["maxSinglePrimitiveShare"] <= max_single_primitive_share,
        "speed_and_cost_within_budget": (not cost_invalid and
            (not _number(baseline.get("meanTokens")) or summary["meanTokens"] <=
             _number(baseline["meanTokens"]) * max_token_ratio) and
            (not _number(baseline.get("p95LatencyMs")) or summary["p95LatencyMs"] <=
             _number(baseline["p95LatencyMs"]) * max_latency_ratio)),
        "dual_cloud_health_verified": dual_cloud_ready is True,
    }
    return {"allPassed": all(checks.values()), "checks": checks,
            "failedChecks": [name for name, passed in checks.items() if not passed],
            "localRegressions": local, "summary": summary}


def record_bundle_regression_run(
    memory: AgentMemoryStore, *, run_id: str, suite_version: str,
    bundle_hash: str, evaluation: dict[str, Any],
) -> dict[str, Any]:
    total = int(evaluation["summary"]["totalCases"])
    if total < 1:
        raise ValueError("EMPTY_REGRESSION_SUITE")
    failed_checks = list(evaluation.get("failedChecks") or [])
    passed = evaluation.get("allPassed") is True and not failed_checks
    failed_cases = 0 if passed else max(1, min(total, len(failed_checks)))
    passed_cases = total - failed_cases
    metrics = {"allPassed": passed, "failedChecks": failed_checks,
               "summary": evaluation["summary"]}
    _assert_privacy_clean(metrics)
    saved_id = memory.record_regression_run(
        run_id, suite_version, total, passed_cases, failed_cases,
        candidate_hash=bundle_hash, metrics=metrics)
    return {"runId": saved_id, "totalCases": total, "passedCases": passed_cases,
            "failedCases": failed_cases, "candidateHash": bundle_hash}
