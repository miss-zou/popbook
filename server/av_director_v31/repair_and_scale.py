from __future__ import annotations

"""Offline repair admission and curriculum coverage planning."""

import copy
import json
import math
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any, Sequence

from pipeline.evolution.problem_dedup_sampler import (
    is_self_contained_single_question, load_regression_u10_stems,
    skeleton_jaccard,
)
from server.agent_memory_store import AgentMemoryStore, _assert_privacy_clean, normalize_problem_stem
from server.av_director_v31.evolution_engine import EvolutionEngine, distill_transferable_exemplar
from server.av_director_v31.gates import digest, sign, trusted
from server.av_director_v31.orchestrator import LessonOrchestrator, VALIDATOR_VERSION, _source_stub
from server.btp_schema import validate_btp_bundle, validate_trusted_btp_bundle


def _safe_text(value: Any, fallback: str = "") -> str:
    if not isinstance(value, str) or not value.strip():
        return fallback
    try:
        _assert_privacy_clean(value)
    except (ValueError, TypeError):
        return fallback
    return value.strip()


def _score(value: Any) -> float:
    try:
        score = float(value)
    except (TypeError, ValueError):
        return float("-inf")
    return score if math.isfinite(score) else float("-inf")


def _read_only(path: str | Path) -> sqlite3.Connection:
    connection = sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    return connection


class QuarantineRepairWorker:
    def __init__(self, memory: AgentMemoryStore, evolution_engine: EvolutionEngine,
                 orchestrator: LessonOrchestrator) -> None:
        self.memory = memory
        self.evolution_engine = evolution_engine
        self.orchestrator = orchestrator

    def process_next_job(self, *, provider: str = "gemini", model: str = "",
                         candidate_count: int = 2, lease_timeout_sec: float = 900.0,
                         domain: str = "通用") -> dict[str, Any]:
        job = self.memory.claim_next_repair_job(lease_timeout_sec=lease_timeout_sec)
        if job is None:
            return {"status": "idle", "jobId": None}
        job_id, cache_key = job["job_id"], job["cache_key"]
        base = {"jobId": job_id, "cacheKey": cache_key}

        with closing(_read_only(self.memory.db_path)) as db:
            row = db.execute(
                "SELECT normalized_stem, lesson_payload, status, overall_score "
                "FROM verified_lessons WHERE cache_key = ?", (cache_key,)).fetchone()
            feedback = db.execute(
                "SELECT reason_code, user_note FROM lesson_feedback WHERE cache_key = ? "
                "ORDER BY feedback_id DESC LIMIT 1", (cache_key,)).fetchone()
        if row is None or row["status"] != "quarantined":
            return {"status": "skipped_not_quarantined", **base}

        def insufficient(reason: str, summary: dict[str, Any] | None = None) -> dict[str, Any]:
            return {"status": "repair_insufficient", **base, "reason": reason,
                    "evolutionSummary": summary or {}}

        try:
            old_payload = json.loads(row["lesson_payload"])
            stem = old_payload.get("bundle", {}).get("problemSpec", {}).get("statementText")
            stem = _safe_text(stem, _safe_text(row["normalized_stem"]))
            if not stem:
                return insufficient("unsafe_or_missing_stem")
        except (TypeError, ValueError, AttributeError):
            return insufficient("invalid_old_payload")
        reason_code = _safe_text(feedback["reason_code"] if feedback else None, "repair_improved")
        note = _safe_text(feedback["user_note"] if feedback else None)
        safe_domain = _safe_text(domain, "通用")
        strategies = {
            "hard_to_understand": "先解释关键数量关系，再逐步展示推导与检验。",
            "visual_overlap": "检查画面遮挡，分时呈现对象与算式。",
            "answer_wrong": "重新核对已知条件、运算、单位和最终答案。",
            "ocr_mismatch": "核对题干文字与已验证解的一致性。",
        }
        strategy = strategies.get(reason_code, "核对反馈并修正课程中的具体问题。")
        if note:
            strategy += " 用户反馈：" + note[:300]
        hint = {"domain": safe_domain, "fix_strategy": strategy}
        try:
            evo = self.evolution_engine.evolve_problem(
                stem, provider=provider, model=model, candidate_count=candidate_count,
                top_m_for_tts=candidate_count, audit_all_previews_with_tts=False,
                promoted_lessons=[hint])
        except Exception as exc:
            return insufficient("evolution_failed", {"errorType": type(exc).__name__})
        summary = {"status": evo.get("status"), "winner": evo.get("winner")}
        winner = evo.get("winnerRecord")
        if evo.get("status") != "ok" or not isinstance(winner, dict):
            return insufficient("no_qualified_winner", summary)
        bundle = winner.get("bundle")
        if not isinstance(bundle, dict):
            return insufficient("missing_bundle", summary)
        gates = bundle.get("gateResults")
        required = {"G1", "G2", "G3", "G4-Lite", "G5-Fast"}
        if (not isinstance(gates, list) or not required.issubset(
                {gate.get("gateId") for gate in gates if isinstance(gate, dict) and gate.get("status") == "PASS"})
                or any(not isinstance(gate, dict) or gate.get("status") != "PASS" for gate in gates)):
            return insufficient("g1_g5_gate_failed", summary)
        report = winner.get("g5DeepReport")
        if not isinstance(report, dict) or report.get("status") != "PASS":
            return insufficient("g5_deep_failed", summary)
        if report.get("heterogeneous") is not True:
            return insufficient("g5_deep_not_heterogeneous", summary)
        scores = report.get("scores")
        overall = _score(report.get("overallScore"))
        if (overall < 3.0 or not isinstance(scores, dict)
                or any(_score(scores.get(name)) < 3.0 for name in
                       ("visual_causality", "av_sync", "readability"))
                or report.get("redlines")):
            return insufficient("g5_deep_threshold_failed", summary)

        # Current EvolutionEngine returns audio in the public candidate record,
        # while a test double may include it directly in the winner record.
        matching = next((record for record in evo.get("records", [])
                         if record.get("candidateId") == winner.get("candidateId")), {})
        audio_url = winner.get("audioUrl") or matching.get("compiled", {}).get("audioUrl", "")
        winner_payload = {"bundle": bundle, "audioUrl": audio_url}
        captured_new = winner.get("captured")
        if not isinstance(captured_new, dict):
            try:
                captured_new = self.evolution_engine.capture_fn(winner_payload)
            except Exception as exc:
                return insufficient("winner_capture_failed", {**summary, "errorType": type(exc).__name__})
        old_render_payload = copy.deepcopy(old_payload)
        old_unrenderable = False
        try:
            old_bundle = old_render_payload["bundle"]
            if not isinstance(old_bundle, dict):
                raise TypeError("old bundle must be an object")
            if old_bundle.get("schemaVersion") == "btp.v3.1":
                problem = old_bundle["problemSpec"]
                if "sourceImage" not in problem:
                    problem["sourceImage"] = _source_stub()
                old_unrenderable = not validate_btp_bundle(old_bundle)["valid"]
            elif old_bundle.get("schemaVersion") in (None, "btp.v1"):
                # Legacy V1 payloads have no V3.1 schema validator. Require the
                # course envelope before treating a capture error as infrastructure.
                old_unrenderable = not isinstance(old_bundle.get("problemSpec"), dict)
            else:
                old_unrenderable = True
        except (ValueError, KeyError, TypeError, AttributeError):
            old_unrenderable = True
        old_captured = None
        if not old_unrenderable:
            try:
                old_captured = self.evolution_engine.capture_fn(old_render_payload)
            except (ValueError, KeyError, TypeError):
                old_unrenderable = True
            except Exception as exc:
                return insufficient("old_capture_failed", {**summary, "errorType": type(exc).__name__})
            if old_captured is None:
                return insufficient("old_capture_failed", {**summary, "errorType": "EmptyCapture"})
        pair_summary: dict[str, Any] = {"oldLessonUnrenderable": old_unrenderable}
        if not old_unrenderable:
            try:
                pair = self.evolution_engine.judge.compare_pair(
                    old_render_payload, winner_payload, captured_a=old_captured,
                    captured_b=captured_new, generator_providers=(provider, provider),
                    swap_check=True)
            except Exception as exc:
                return insufficient("pairwise_judge_failed", {**summary, "errorType": type(exc).__name__})
            pair_summary.update({"winner": pair.get("winner"),
                                 "swapConsistent": pair.get("swapConsistent")})
            judge_provider = pair.get("judgeProvider")
            if judge_provider and str(judge_provider).strip().lower() == provider.strip().lower():
                return insufficient("pairwise_not_heterogeneous", {**summary, "pairwise": pair_summary})
            if pair.get("winner") != "B" or pair.get("swapConsistent") is not True:
                return insufficient("pairwise_not_better", {**summary, "pairwise": pair_summary})

        repaired_bundle = copy.deepcopy(bundle)
        try:
            if not self.orchestrator.key:
                return insufficient("signing_key_missing", summary)
            repaired_bundle["problemSpec"]["sourceImage"] = _source_stub()
            if normalize_problem_stem(stem) != normalize_problem_stem(
                    str(repaired_bundle.get("problemSpec", {}).get("statementText", ""))):
                return insufficient("stem_mismatch", summary)
            repaired_bundle["gateResults"] = [gate for gate in repaired_bundle["gateResults"]
                                               if gate.get("gateId") != "G5-Deep"]
            evidence_refs = report.get("evidenceRefs")
            if not isinstance(evidence_refs, (list, tuple)):
                evidence_refs = []
            repaired_bundle["gateResults"].append({
                "gateId": "G5-Deep", "track": "async_deep", "status": "PASS",
                "severity": "info", "errorCode": "", "segmentId": "all",
                "timeRangeMs": {"startMs": 0,
                                "endMs": float(repaired_bundle["compiledTimeline"]["durationMs"])},
                "expected": ">=3.0", "actual": f"{overall:.2f}",
                "evidenceRefs": list(evidence_refs),
                "validatorVersion": str(report.get("validatorVersion") or VALIDATOR_VERSION),
            })
            approved = repaired_bundle["approvedArtifact"]
            approved["cacheEligible"] = True
            approved["gateEvidenceHash"] = digest(repaired_bundle["gateResults"])
            approved["signature"] = sign(repaired_bundle, self.orchestrator.key)
            validity = validate_trusted_btp_bundle(
                repaired_bundle, lambda value: trusted(value, self.orchestrator.key)["valid"])
            if not validity["valid"]:
                return insufficient("untrusted_repaired_bundle", {**summary,
                    "validation": validity.get("errorCode"), "field": validity.get("path")})
            # Preserve the signature of the validated full artifact for restoration.
            stored = copy.deepcopy(repaired_bundle)
            stored["problemSpec"].pop("sourceImage", None)
            repaired_payload = {"bundle": stored, "audioUrl": audio_url,
                                "math_verified": True, "cache_eligible": True,
                                "overall_score": overall}
            _assert_privacy_clean(repaired_payload)
            trigger = f"反馈原因:{reason_code}; 原课得分不足"
            root_cause = f"原课被隔离；反馈类别:{reason_code}"
            _assert_privacy_clean((safe_domain, trigger, root_cause, strategy))
            exemplar = None
            if overall >= 3.75:
                exemplar = distill_transferable_exemplar(
                    exemplar_id=f"repair-job-{job_id}", domain=safe_domain,
                    topic_tags=[safe_domain, reason_code], stem=stem,
                    winning_record=winner,
                    defeated_records=[record for record in evo.get("records", [])
                                      if record.get("candidateId") != winner.get("candidateId")])
                _assert_privacy_clean(exemplar)
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            return insufficient("unsafe_or_invalid_repair", {**summary, "errorType": type(exc).__name__})

        self.memory.complete_repair_job(job_id, repaired_payload, independently_reverified=True)
        lesson_id = self.memory.record_agent_lesson(
            error_code=reason_code, domain=safe_domain, trigger_pattern=trigger,
            root_cause=root_cause, fix_strategy=strategy, source_job_id=job_id,
            proposed_by="agent")
        if exemplar is not None:
            self.memory.upsert_golden_exemplar(**exemplar)
        return {"status": "repaired", **base, "newOverallScore": overall,
                "candidateLessonId": lesson_id,
                "exemplarId": exemplar["exemplar_id"] if exemplar else None,
                "pairwiseVsQuarantined": pair_summary}


_TOPIC_ROWS = (
    ("G1-G2", "20以内加减拆十法", ("拆十", "凑十", "20以内加减")),
    ("G1-G2", "100以内进位加法", ("进位加", "满十进一")),
    ("G1-G2", "100以内退位减法", ("退位减", "借一当十")),
    ("G1-G2", "连加连减混合", ("连加", "连减", "加减混合")),
    ("G1-G2", "表内乘法意义", ("乘法意义", "几个几", "乘法口诀")),
    ("G1-G2", "平均分与表内除法", ("平均分", "表内除法")),
    ("G1-G2", "有余数除法", ("余数", "余下")),
    ("G1-G2", "钟表与经过时间", ("经过时间", "钟表", "时刻")),
    ("G1-G2", "长度单位换算", ("长度单位", "厘米", "分米")),
    ("G1-G2", "认识人民币与购物找零", ("人民币", "找零", "付钱")),
    ("G1-G2", "队列前后重叠", ("队列", "前面有", "后面有")),
    ("G1-G2", "简单周期规律", ("周期规律", "每隔", "循环排列")),
    ("G3-G4", "乘加乘减混合运算", ("乘加", "乘减", "混合运算")),
    ("G3-G4", "两位数乘除法竖式", ("两位数乘", "两位数除", "竖式")),
    ("G3-G4", "和差问题", ("和差", "两数之和", "相差")),
    ("G3-G4", "和倍差倍问题", ("和倍", "差倍", "倍数关系")),
    ("G3-G4", "植树问题（两端/不种/环形）", ("植树", "两端都种", "环形种树")),
    ("G3-G4", "年龄差不变问题", ("年龄差", "岁数", "几年前")),
    ("G3-G4", "盈亏分配问题", ("盈亏", "每人分", "多出", "少了")),
    ("G3-G4", "逆向还原倒推", ("倒推", "还原", "原来有")),
    ("G3-G4", "相向相遇行程", ("相向", "相遇", "同时出发")),
    ("G3-G4", "同向追及行程", ("追及", "追上", "同向")),
    ("G3-G4", "长方形正方形周长拼割", ("周长", "拼成长方形", "剪去正方形")),
    ("G3-G4", "小数的意义与加减对齐", ("小数点", "小数加", "小数减")),
    ("G3-G4", "平均数移多补少", ("平均数", "移多补少", "平均每")),
    ("G3-G4", "统筹优化甘特并行", ("统筹", "同时进行", "最少时间")),
    ("G5-G6", "因数倍数短除与最大公因数/最小公倍数", ("公因数", "公倍数", "短除")),
    ("G5-G6", "分数的意义与加减", ("分数加", "分数减", "同分母")),
    ("G5-G6", "分数乘除法应用", ("分数乘", "分数除", "几分之几")),
    ("G5-G6", "平行四边形割补面积", ("平行四边形", "割补")),
    ("G5-G6", "三角形梯形转化面积", ("三角形面积", "梯形面积", "上底")),
    ("G5-G6", "组合图形面积", ("组合图形", "阴影部分面积")),
    ("G5-G6", "长方体正方体表面积", ("表面积", "长方体", "正方体")),
    ("G5-G6", "排水法测不规则体积", ("排水法", "水面上升", "不规则体积")),
    ("G5-G6", "简易天平方程", ("方程", "天平", "未知数")),
    ("G5-G6", "鸡兔同笼假设法", ("鸡兔同笼", "鸡和兔", "假设全是")),
    ("G5-G6", "百分数与折扣利润", ("百分数", "折扣", "利润")),
    ("G5-G6", "比与按比例分配", ("按比例", "比是", "比例分配")),
    ("G5-G6", "容斥韦恩图与搭配计数", ("容斥", "韦恩图", "搭配", "既参加")),
)

CURRICULUM_39_TOPICS: tuple[dict[str, Any], ...] = tuple(
    {"topic_id": f"T{index:02d}", "grade_band": band, "domain": title,
     "title": title, "keywords": keywords}
    for index, (band, title, keywords) in enumerate(_TOPIC_ROWS, 1)
)


def _topic_match(topic: dict[str, Any], text: str, domain: str = "") -> bool:
    return (bool(domain) and domain == topic["domain"]) or any(
        word in text for word in topic["keywords"])


def analyze_topic_coverage(
    memory: AgentMemoryStore, *, bank_db_path: str | Path | None = None,
    strong_score_threshold: float = 3.75, max_recommendations: int = 10,
    excluded_stems: Sequence[str] = (),
) -> dict[str, Any]:
    with closing(_read_only(memory.db_path)) as db:
        rows = db.execute("SELECT exemplar_id, domain, topic_tags, normalized_stem, "
                          "overall_score FROM golden_exemplars").fetchall()
    best = {topic["topic_id"]: float("-inf") for topic in CURRICULUM_39_TOPICS}
    for row in rows:
        try:
            tags = json.loads(row["topic_tags"])
        except (TypeError, ValueError):
            tags = []
        text = " ".join([row["normalized_stem"] or ""] +
                        [tag for tag in tags if isinstance(tag, str)])
        for topic in CURRICULUM_39_TOPICS:
            if _topic_match(topic, text, row["domain"]):
                best[topic["topic_id"]] = max(best[topic["topic_id"]], _score(row["overall_score"]))
    uncovered = [topic for topic in CURRICULUM_39_TOPICS if best[topic["topic_id"]] == float("-inf")]
    weak = [topic for topic in CURRICULUM_39_TOPICS
            if float("-inf") < best[topic["topic_id"]] < strong_score_threshold]
    result = {"totalTopics": 39, "coveredCount": 39 - len(uncovered),
              "strongCoveredCount": sum(best[topic["topic_id"]] >= strong_score_threshold
                                        for topic in CURRICULUM_39_TOPICS),
              "uncoveredTopics": uncovered, "weakTopics": weak,
              "recommendedEvolutionQueue": []}
    if bank_db_path is None or not Path(bank_db_path).is_file() or max_recommendations <= 0:
        return result
    repo_root = Path(__file__).resolve().parents[2]
    exclusions = list(excluded_stems) + load_regression_u10_stems(repo_root)
    with closing(_read_only(bank_db_path)) as db:
        rows = db.execute(
            "SELECT c.id, m.grade, m.unit_title, m.lesson_title, "
            "c.normalized_stem, c.solved_truth FROM canonical_items c "
            "JOIN textbook_mappings m ON m.canonical_item_id = c.id "
            "WHERE m.grade BETWEEN 1 AND 6 ORDER BY m.grade, m.unit_no, c.id").fetchall()
    selected: list[dict[str, Any]] = []
    seen_ids: set[Any] = set()
    for topic in uncovered + weak:
        lo, hi = (1, 2) if topic["grade_band"] == "G1-G2" else (
            (3, 4) if topic["grade_band"] == "G3-G4" else (5, 6))
        for row in rows:
            stem = row["normalized_stem"] or ""
            if (row["id"] in seen_ids or not lo <= row["grade"] <= hi
                    or not is_self_contained_single_question(stem, row["solved_truth"] or "")):
                continue
            context = " ".join((row["unit_title"] or "", row["lesson_title"] or "", stem))
            if not _topic_match(topic, context):
                continue
            if any(skeleton_jaccard(stem, other) >= 0.40
                   for other in exclusions + [item["stem"] for item in selected]):
                continue
            selected.append({"topicId": topic["topic_id"], "topicTitle": topic["title"],
                             "grade": row["grade"], "itemId": row["id"], "stem": stem})
            seen_ids.add(row["id"])
            break
        if len(selected) >= max_recommendations:
            break
    result["recommendedEvolutionQueue"] = selected
    return result
