from __future__ import annotations

"""Human approved policy release, selective deactivation, and atomic rollback."""

import argparse
import base64
import binascii
import hashlib
import hmac
import json
import os
import sqlite3
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from pipeline.evolution.regression_gate_runner import (  # noqa: E402
    evaluate_anti_regression_suite, record_bundle_regression_run,
)
from server.agent_memory_store import (  # noqa: E402
    AgentMemoryStore, compute_policy_bundle_hash,
)
from server.av_director_v31.orchestrator import LessonOrchestrator  # noqa: E402
from server.av_director_v31.repair_and_scale import analyze_topic_coverage  # noqa: E402

ALLOWED_APPROVAL_ACTIONS = frozenset((
    "promote-lesson", "activate-bundle", "rollback-bundle", "deactivate-lesson",
))


def resolve_approval_secret(secret: bytes | str | None = None) -> bytes:
    value = secret if secret is not None else (
        os.environ.get("BIVVIA_APPROVAL_SECRET") or os.environ.get("BIVVIA_V31_SIGNING_KEY"))
    result = value.encode("utf-8") if isinstance(value, str) else value
    if not isinstance(result, bytes) or not result:
        raise PermissionError("APPROVAL_SECRET_MISSING")
    return result


def _human(value: str) -> str:
    try:
        return AgentMemoryStore._human_approver(value)
    except (TypeError, ValueError):
        raise PermissionError("INVALID_APPROVAL_TOKEN") from None


def issue_approval_token(
    secret_key: bytes, *, action: str, target: str, bundle_hash: str,
    regression_run_id: str, approver: str, ttl_sec: int = 1800,
    now_ts: float | None = None,
) -> str:
    if (action not in ALLOWED_APPROVAL_ACTIONS or isinstance(ttl_sec, bool)
            or not isinstance(ttl_sec, int) or not 0 < ttl_sec <= 86400):
        raise ValueError("INVALID_APPROVAL_REQUEST")
    person = _human(approver)
    secret_key = resolve_approval_secret(secret_key)
    payload = {"action": action, "target": str(target), "bundleHash": str(bundle_hash),
               "regressionRunId": str(regression_run_id), "approver": person,
               "exp": int((time.time() if now_ts is None else now_ts) + ttl_sec)}
    raw = json.dumps(payload, sort_keys=True, ensure_ascii=False,
                     separators=(",", ":")).encode("utf-8")
    encoded = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    signature = hmac.new(secret_key, encoded.encode("ascii"), hashlib.sha256).hexdigest()
    return encoded + "." + signature


def verify_approval_token(
    secret_key: bytes, token: str, *, expected_action: str, expected_target: str,
    expected_bundle_hash: str, expected_regression_run_id: str,
    expected_approver: str, now_ts: float | None = None,
) -> dict[str, Any]:
    try:
        encoded, signature = token.split(".")
        secret_key = resolve_approval_secret(secret_key)
        expected_signature = hmac.new(secret_key, encoded.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected_signature):
            raise ValueError()
        payload = json.loads(base64.urlsafe_b64decode(
            encoded + "=" * (-len(encoded) % 4)).decode("utf-8"))
        person = _human(expected_approver)
        token_person = _human(payload["approver"])
        if (payload["action"] != expected_action or
                payload["target"] != expected_target or
                payload["bundleHash"] != expected_bundle_hash or
                payload["regressionRunId"] != expected_regression_run_id or
                token_person.casefold() != person.casefold() or
                (time.time() if now_ts is None else now_ts) > payload["exp"]):
            raise ValueError()
        return payload
    except (AttributeError, binascii.Error, KeyError, TypeError, ValueError, UnicodeError):
        raise PermissionError("INVALID_APPROVAL_TOKEN") from None


def _row(memory: AgentMemoryStore, query: str, params: tuple = ()) -> dict | None:
    with sqlite3.connect(memory.db_path) as db:
        db.row_factory = sqlite3.Row
        result = db.execute(query, params).fetchone()
        return dict(result) if result is not None else None


def _bundle(memory: AgentMemoryStore, version: str) -> dict:
    row = _row(memory, "SELECT * FROM policy_bundles WHERE bundle_version = ?", (version,))
    if row is None:
        raise ValueError("UNKNOWN_BUNDLE")
    return memory._unpack_bundle(row)


def _passing_run(memory: AgentMemoryStore, run_id: str, bundle_hash: str | None = None) -> dict:
    row = _row(memory, "SELECT * FROM regression_runs WHERE run_id = ?", (run_id,))
    if (row is None or row["total_cases"] < 1 or row["passed_cases"] != row["total_cases"]
            or row["failed_cases"] != 0 or
            (bundle_hash is not None and row["candidate_hash"] != bundle_hash)):
        raise ValueError("FULL_MATCHING_REGRESSION_REQUIRED")
    return row


def cmd_status(memory: AgentMemoryStore) -> dict:
    active = memory.get_active_policy_bundle()
    promoted = memory.list_promoted_lessons(active_ids=active["promoted_lesson_ids"] if active else [])
    with sqlite3.connect(memory.db_path) as db:
        exemplar_count = db.execute("SELECT COUNT(*) FROM golden_exemplars").fetchone()[0]
        pending = db.execute("SELECT COUNT(*) FROM repair_jobs WHERE status IN ('pending', 'claimed')").fetchone()[0]
    return {"activePolicyBundle": active, "promotedLessons": {"count": len(promoted), "items": promoted},
            "exemplarCount": exemplar_count, "topicCoverage": analyze_topic_coverage(memory),
            "pendingRepairJobs": pending}


def cmd_register_bundle(memory: AgentMemoryStore, *, bundle_version: str,
                        prompt_version: str, contract_version: str,
                        promoted_lesson_ids: list[int], exemplar_ids: list[str],
                        routing_policy: dict, created_by: str = "agent") -> dict:
    return memory.register_policy_bundle(
        bundle_version, prompt_version=prompt_version, contract_version=contract_version,
        promoted_lesson_ids=promoted_lesson_ids, exemplar_ids=exemplar_ids,
        routing_policy=routing_policy, created_by=created_by)


def cmd_prepare_approval(memory: AgentMemoryStore, secret_key: bytes, *,
                         action: str, target: str, approver: str,
                         regression_run_id: str = "", bundle_hash: str = "",
                         ttl_sec: int = 1800) -> dict:
    approver = _human(approver)
    supplied_hash = bundle_hash
    if action not in ALLOWED_APPROVAL_ACTIONS:
        raise ValueError("INVALID_APPROVAL_REQUEST")
    target = str(target)
    def check_supplied_hash(resolved: str) -> None:
        if supplied_hash and supplied_hash != resolved:
            raise ValueError("BUNDLE_HASH_MISMATCH")

    if action == "promote-lesson":
        row = _row(memory, "SELECT * FROM agent_lessons WHERE lesson_id = ?", (int(target),))
        if row is None or row["status"] != "candidate":
            raise ValueError("LESSON_NOT_CANDIDATE")
        if row["proposed_by"].strip().casefold() == approver.strip().casefold():
            raise ValueError("APPROVER_IS_PROPOSER")
        bundle_hash = ""
        check_supplied_hash(bundle_hash)
        _passing_run(memory, regression_run_id)
    elif action == "activate-bundle":
        bundle = _bundle(memory, target)
        bundle_hash = bundle["bundle_hash"]
        check_supplied_hash(bundle_hash)
        if bundle["created_by"].strip().casefold() == approver.strip().casefold():
            raise ValueError("APPROVER_IS_CREATOR")
        _passing_run(memory, regression_run_id, bundle_hash)
    elif action == "rollback-bundle":
        bundle = _bundle(memory, target)
        if _row(memory, "SELECT release_id FROM policy_releases WHERE bundle_version = ? "
                "AND release_kind = 'promote'", (target,)) is None:
            raise ValueError("ROLLBACK_TARGET_NOT_PROMOTED")
        bundle_hash, regression_run_id = bundle["bundle_hash"], ""
        check_supplied_hash(bundle_hash)
    else:
        lesson_text, separator, version = target.partition("->")
        active = memory.get_active_policy_bundle()
        if not separator or not version or active is None or int(lesson_text) not in active["promoted_lesson_ids"]:
            raise ValueError("LESSON_NOT_ACTIVE")
        remaining = [item for item in active["promoted_lesson_ids"] if item != int(lesson_text)]
        bundle_hash = compute_policy_bundle_hash(active["prompt_version"], active["contract_version"],
                                                 remaining, active["exemplar_ids"], active["routing_policy"])
        check_supplied_hash(bundle_hash)
        existing = _row(memory, "SELECT bundle_hash FROM policy_bundles WHERE bundle_version = ?", (version,))
        if existing and existing["bundle_hash"] != bundle_hash:
            raise ValueError("BUNDLE_VERSION_CONFLICT")
        duplicate = _row(memory, "SELECT bundle_version FROM policy_bundles WHERE bundle_hash = ?",
                         (bundle_hash,))
        if duplicate and duplicate["bundle_version"] != version:
            raise ValueError(f'DUPLICATE_BUNDLE_HASH:{duplicate["bundle_version"]}')
        _passing_run(memory, regression_run_id, bundle_hash)
    summary = {"action": action, "target": target, "bundleHash": bundle_hash,
               "regressionRunId": regression_run_id, "approver": approver,
               "ttlSec": ttl_sec}
    return {"reviewSummary": summary, "approvalToken": issue_approval_token(
        secret_key, action=action, target=target, bundle_hash=bundle_hash,
        regression_run_id=regression_run_id, approver=approver, ttl_sec=ttl_sec)}


def cmd_promote_lesson(memory: AgentMemoryStore, secret_key: bytes, *, lesson_id: int,
                       regression_run_id: str, approver: str, approval_token: str) -> dict:
    verify_approval_token(secret_key, approval_token, expected_action="promote-lesson",
                          expected_target=str(lesson_id), expected_bundle_hash="",
                          expected_regression_run_id=regression_run_id, expected_approver=approver)
    memory.promote_agent_lesson(lesson_id, approver, True, regression_run_id)
    return {"lessonId": lesson_id, "status": "promoted"}


def cmd_activate_bundle(memory: AgentMemoryStore, secret_key: bytes, *, bundle_version: str,
                        regression_run_id: str, approver: str, approval_token: str,
                        reason: str) -> dict:
    bundle_hash = _bundle(memory, bundle_version)["bundle_hash"]
    verify_approval_token(secret_key, approval_token, expected_action="activate-bundle",
                          expected_target=bundle_version, expected_bundle_hash=bundle_hash,
                          expected_regression_run_id=regression_run_id, expected_approver=approver)
    return memory.activate_policy_bundle(bundle_version, approved_by=approver,
                                         regression_run_id=regression_run_id,
                                         expected_bundle_hash=bundle_hash, reason=reason)


def cmd_rollback_bundle(memory: AgentMemoryStore, secret_key: bytes, *, target_version: str,
                        approver: str, approval_token: str, reason: str) -> dict:
    bundle_hash = _bundle(memory, target_version)["bundle_hash"]
    verify_approval_token(secret_key, approval_token, expected_action="rollback-bundle",
                          expected_target=target_version, expected_bundle_hash=bundle_hash,
                          expected_regression_run_id="", expected_approver=approver)
    return memory.rollback_policy_bundle(target_version, approved_by=approver, reason=reason)


def cmd_deactivate_lesson(memory: AgentMemoryStore, secret_key: bytes, *, lesson_id: int,
                          new_bundle_version: str, regression_run_id: str, approver: str,
                          approval_token: str, reason: str, created_by: str = "agent") -> dict:
    active = memory.get_active_policy_bundle()
    if active is None or lesson_id not in active["promoted_lesson_ids"]:
        raise ValueError("LESSON_NOT_ACTIVE")
    remaining = [item for item in active["promoted_lesson_ids"] if item != lesson_id]
    bundle_hash = compute_policy_bundle_hash(active["prompt_version"], active["contract_version"],
                                             remaining, active["exemplar_ids"], active["routing_policy"])
    duplicate = _row(memory, "SELECT bundle_version FROM policy_bundles WHERE bundle_hash = ?",
                     (bundle_hash,))
    if duplicate and duplicate["bundle_version"] != new_bundle_version:
        raise ValueError(f'DUPLICATE_BUNDLE_HASH:{duplicate["bundle_version"]}')
    verify_approval_token(secret_key, approval_token, expected_action="deactivate-lesson",
                          expected_target=f"{lesson_id}->{new_bundle_version}",
                          expected_bundle_hash=bundle_hash,
                          expected_regression_run_id=regression_run_id, expected_approver=approver)
    _passing_run(memory, regression_run_id, bundle_hash)
    existing = _row(memory, "SELECT bundle_hash FROM policy_bundles WHERE bundle_version = ?",
                    (new_bundle_version,))
    if existing is None:
        cmd_register_bundle(memory, bundle_version=new_bundle_version,
                            prompt_version=active["prompt_version"],
                            contract_version=active["contract_version"],
                            promoted_lesson_ids=remaining, exemplar_ids=active["exemplar_ids"],
                            routing_policy=active["routing_policy"], created_by=created_by)
    elif existing["bundle_hash"] != bundle_hash:
        raise ValueError("BUNDLE_VERSION_CONFLICT")
    return memory.activate_policy_bundle(new_bundle_version, approved_by=approver,
                                         regression_run_id=regression_run_id,
                                         expected_bundle_hash=bundle_hash, reason=reason)


def _cases(*, partial: bool = False) -> list[dict]:
    values = [3.5, 4.0, 4.0, 4.0, 4.0] if partial else [4.0] * 5
    return [{"case_id": f"c{index}", "grade": 3 if index == 0 else 4,
             "topic": ("fractions", "counts", "units", "comparison", "geometry")[index],
             "is_unseen": index == 4, "math_verified": True, "gate_passed": True,
             "g5_deep_passed": True, "diagnostic_score": value, "redlines": [],
             "primitive_id": "one" if partial and index < 4 else f"p{index}",
             "total_tokens": 100, "latency_ms": 100.0}
            for index, value in enumerate(values)]


def run_sandbox_drill(out: str | Path | None = None) -> dict:
    secret = b"sandbox-human-approval-only"
    approver = "Quality Reviewer"
    report: dict[str, Any] = {"stages": {}, "events": []}
    with tempfile.TemporaryDirectory(prefix="m4_3b_") as temporary:
        memory = AgentMemoryStore(str(Path(temporary) / "governance.sqlite"))
        orchestrator = LessonOrchestrator(memory=memory, signing_key=b"sandbox-signing")
        lesson_ids = [memory.record_agent_lesson(
            error_code="hard_to_understand", domain="数学", trigger_pattern=f"condition-{i}",
            root_cause="关系未展开", fix_strategy="逐步揭示数量关系", source_job_id=i,
            proposed_by="agent") for i in (1, 2)]
        memory.upsert_golden_exemplar("E1", "数学", ["数量"], "观察数量关系",
                                      {"method": "逐步揭示"}, ["object_cluster"], 4.0)
        baseline_cases = _cases()
        for case in baseline_cases[1:]:
            case["diagnostic_score"] = 3.5
        baseline = evaluate_anti_regression_suite(baseline_cases)["summary"]
        draft = cmd_register_bundle(memory, bundle_version="draft", prompt_version="p1",
                                    contract_version="c1", promoted_lesson_ids=[],
                                    exemplar_ids=["E1"], routing_policy={})
        partial_cases = _cases(partial=True)
        partial_cases[0]["diagnostic_score"] = 3.7
        bad_eval = evaluate_anti_regression_suite(partial_cases, baseline)
        bad_run = record_bundle_regression_run(memory, run_id="partial", suite_version="m4-3b",
                                               bundle_hash=draft["bundle_hash"], evaluation=bad_eval)
        blocked_db = False
        blocked_cli = False
        try:
            with sqlite3.connect(memory.db_path) as db:
                db.execute("""INSERT INTO policy_releases
                    (bundle_version, bundle_hash, release_kind, regression_run_id,
                     approved_by, reason, released_at)
                    VALUES (?, ?, 'promote', ?, ?, ?, ?)""",
                    ("draft", draft["bundle_hash"], "partial", approver,
                     "sandbox gate check", time.time()))
        except sqlite3.IntegrityError:
            blocked_db = True
        try:
            cmd_prepare_approval(memory, secret, action="activate-bundle", target="draft",
                                 approver=approver, regression_run_id="partial")
        except ValueError:
            blocked_cli = True
        report["stages"]["partialRegressionBlocked"] = (blocked_db and blocked_cli and
            bad_run["failedCases"] >= 1 and
            bad_eval["summary"]["meanDiagnosticScore"] > baseline["meanDiagnosticScore"] and
            {"per_grade_and_topic_floor", "creative_diversity_preserved"}.issubset(
                bad_eval["failedChecks"]))
        report["events"].append({"stage": 1, "failedChecks": bad_eval["failedChecks"],
                                 "failedCases": bad_run["failedCases"],
                                 "baselineMean": baseline["meanDiagnosticScore"],
                                 "candidateMean": bad_eval["summary"]["meanDiagnosticScore"],
                                 "blockedPartialRegression": report["stages"]["partialRegressionBlocked"]})
        good_eval = evaluate_anti_regression_suite(_cases(), baseline)
        lesson_run = record_bundle_regression_run(memory, run_id="lessons", suite_version="m4-3b",
                                                  bundle_hash="lesson-proof", evaluation=good_eval)
        valid_token = cmd_prepare_approval(memory, secret, action="promote-lesson",
                                           target=str(lesson_ids[0]), approver=approver,
                                           regression_run_id="lessons")["approvalToken"]
        safety = []
        for token, person in (("", approver), (valid_token + "x", approver),
                              (valid_token, "agent")):
            try:
                cmd_promote_lesson(memory, secret, lesson_id=lesson_ids[0],
                                   regression_run_id="lessons", approver=person,
                                   approval_token=token)
            except (PermissionError, ValueError):
                safety.append(True)
        try:
            verify_approval_token(secret, valid_token, expected_action="promote-lesson",
                                  expected_target=str(lesson_ids[0]), expected_bundle_hash="wrong",
                                  expected_regression_run_id="lessons", expected_approver=approver)
        except PermissionError:
            safety.append(True)
        report["stages"]["unsafeApprovalsBlocked"] = len(safety) == 4
        report["events"].append({"stage": 2, "blockedAttempts": len(safety)})
        for lesson_id in lesson_ids:
            token = cmd_prepare_approval(memory, secret, action="promote-lesson",
                                         target=str(lesson_id), approver=approver,
                                         regression_run_id="lessons")["approvalToken"]
            cmd_promote_lesson(memory, secret, lesson_id=lesson_id,
                               regression_run_id="lessons", approver=approver,
                               approval_token=token)
        for version, ids in (("v1", lesson_ids[:1]), ("v2", lesson_ids)):
            routing = {"revision": 2} if version == "v2" else {}
            bundle = cmd_register_bundle(memory, bundle_version=version, prompt_version="p1",
                                         contract_version="c1", promoted_lesson_ids=ids,
                                         exemplar_ids=["E1"], routing_policy=routing)
            record_bundle_regression_run(memory, run_id=version, suite_version="m4-3b",
                                         bundle_hash=bundle["bundle_hash"], evaluation=good_eval)
            token = cmd_prepare_approval(memory, secret, action="activate-bundle", target=version,
                                         approver=approver, regression_run_id=version)["approvalToken"]
            cmd_activate_bundle(memory, secret, bundle_version=version, regression_run_id=version,
                                approver=approver, approval_token=token, reason="sandbox review")
            report["events"].append({"stage": 3, "activeVersion":
                                     orchestrator.memory.get_active_policy_bundle()["bundle_version"]})
        active = orchestrator.memory.get_active_policy_bundle()
        report["stages"]["publishedV1V2"] = (active["bundle_version"] == "v2" and
            active["promoted_lesson_ids"] == lesson_ids and
            [row["lesson_id"] for row in memory.list_promoted_lessons(
                active_ids=active["promoted_lesson_ids"])] == lesson_ids)
        reduced_hash = compute_policy_bundle_hash("p1", "c1", lesson_ids[:1], ["E1"],
                                                  active["routing_policy"])
        record_bundle_regression_run(memory, run_id="v3", suite_version="m4-3b",
                                     bundle_hash=reduced_hash, evaluation=good_eval)
        token = cmd_prepare_approval(memory, secret, action="deactivate-lesson",
                                     target=f"{lesson_ids[1]}->v3", approver=approver,
                                     regression_run_id="v3")["approvalToken"]
        cmd_deactivate_lesson(memory, secret, lesson_id=lesson_ids[1], new_bundle_version="v3",
                              regression_run_id="v3", approver=approver,
                              approval_token=token, reason="sandbox deactivation")
        active = orchestrator.memory.get_active_policy_bundle()
        report["stages"]["singleLessonDeactivated"] = (active["bundle_version"] == "v3" and
            active["promoted_lesson_ids"] == lesson_ids[:1] and
            len(memory.list_promoted_lessons()) == 2 and
            [row["lesson_id"] for row in memory.list_promoted_lessons(
                active_ids=active["promoted_lesson_ids"])] == lesson_ids[:1])
        report["events"].append({"stage": 4, "activeVersion": active["bundle_version"],
                                 "activeLessonIds": active["promoted_lesson_ids"],
                                 "auditLessonCount": len(memory.list_promoted_lessons())})
        token = cmd_prepare_approval(memory, secret, action="rollback-bundle", target="v1",
                                     approver=approver)["approvalToken"]
        cmd_rollback_bundle(memory, secret, target_version="v1", approver=approver,
                            approval_token=token, reason="sandbox rollback")
        draft_blocked = False
        try:
            memory.rollback_policy_bundle("draft", approved_by=approver, reason="sandbox check")
        except (ValueError, sqlite3.IntegrityError):
            draft_blocked = True
        try:
            cmd_prepare_approval(memory, secret, action="rollback-bundle", target="draft",
                                 approver=approver)
        except ValueError:
            draft_blocked = draft_blocked and True
        else:
            draft_blocked = False
        active = orchestrator.memory.get_active_policy_bundle()
        report["stages"]["atomicRollback"] = draft_blocked and active["bundle_version"] == "v1"
        report["events"].append({"stage": 5, "activeVersion": active["bundle_version"],
                                 "draftRollbackBlocked": draft_blocked})
        report["allPassed"] = all(report["stages"].values())
    if out is not None:
        destination = Path(out).resolve()
        allowed = (ROOT / "docs" / "baseline" / "M4").resolve()
        if destination.is_relative_to(ROOT) and (destination.parent != allowed or destination.suffix != ".json"):
            raise ValueError("OUTPUT_LOCATION_NOT_ALLOWED")
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return report


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-sandbox-drill", action="store_true")
    parser.add_argument("--out")
    sub = parser.add_subparsers(dest="command")
    required = {
        "status": (),
        "register-bundle": ("bundle-version", "prompt-version", "contract-version"),
        "prepare-approval": ("action", "target", "approver"),
        "promote-lesson": ("lesson-id", "regression-run-id", "approver", "approval-token"),
        "activate-bundle": ("bundle-version", "regression-run-id", "approver", "approval-token"),
        "rollback-bundle": ("target-version", "approver", "approval-token"),
        "deactivate-lesson": ("lesson-id", "new-bundle-version", "regression-run-id",
                              "approver", "approval-token"),
    }
    optional = {
        "register-bundle": ("promoted-lesson-ids", "exemplar-ids", "routing-policy", "created-by"),
        "prepare-approval": ("regression-run-id", "bundle-hash", "ttl-sec"),
        "activate-bundle": ("reason",),
        "rollback-bundle": ("reason",),
        "deactivate-lesson": ("reason", "created-by"),
    }
    for name, mandatory in required.items():
        command = sub.add_parser(name)
        command.add_argument("--db", required=True)
        for arg in mandatory:
            options = {"required": True}
            if arg == "action":
                options["choices"] = sorted(ALLOWED_APPROVAL_ACTIONS)
            if arg == "lesson-id":
                options["type"] = int
            command.add_argument("--" + arg, **options)
        for arg in optional.get(name, ()):
            command.add_argument("--" + arg, type=int if arg == "ttl-sec" else str)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if (args.command == "prepare-approval" and args.action != "rollback-bundle"
            and not args.regression_run_id):
        parser.error("prepare-approval requires --regression-run-id for this action")
    if args.run_sandbox_drill:
        result = run_sandbox_drill(args.out)
    elif args.command:
        memory = AgentMemoryStore(args.db)
        if args.command == "status":
            result = cmd_status(memory)
        elif args.command == "register-bundle":
            result = cmd_register_bundle(memory, bundle_version=args.bundle_version,
                prompt_version=args.prompt_version, contract_version=args.contract_version,
                promoted_lesson_ids=json.loads(args.promoted_lesson_ids or "[]"),
                exemplar_ids=json.loads(args.exemplar_ids or "[]"),
                routing_policy=json.loads(args.routing_policy or "{}"),
                created_by=args.created_by or "agent")
        else:
            secret = resolve_approval_secret()
            if args.command == "prepare-approval":
                result = cmd_prepare_approval(memory, secret, action=args.action, target=args.target,
                    approver=args.approver, regression_run_id=args.regression_run_id or "",
                    bundle_hash=args.bundle_hash or "",
                    ttl_sec=1800 if args.ttl_sec is None else args.ttl_sec)
            elif args.command == "promote-lesson":
                result = cmd_promote_lesson(memory, secret, lesson_id=int(args.lesson_id),
                    regression_run_id=args.regression_run_id, approver=args.approver,
                    approval_token=args.approval_token)
            elif args.command == "activate-bundle":
                result = cmd_activate_bundle(memory, secret, bundle_version=args.bundle_version,
                    regression_run_id=args.regression_run_id, approver=args.approver,
                    approval_token=args.approval_token, reason=args.reason or "approved release")
            elif args.command == "rollback-bundle":
                result = cmd_rollback_bundle(memory, secret, target_version=args.target_version,
                    approver=args.approver, approval_token=args.approval_token,
                    reason=args.reason or "approved rollback")
            else:
                result = cmd_deactivate_lesson(memory, secret, lesson_id=int(args.lesson_id),
                    new_bundle_version=args.new_bundle_version,
                    regression_run_id=args.regression_run_id, approver=args.approver,
                    approval_token=args.approval_token, reason=args.reason or "approved deactivation",
                    created_by=args.created_by or "agent")
    else:
        parser.error("a command or --run-sandbox-drill is required")
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if not isinstance(result, dict) or result.get("allPassed", True) else 1


if __name__ == "__main__":
    raise SystemExit(main())
