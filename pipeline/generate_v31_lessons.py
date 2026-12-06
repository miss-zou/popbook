#!/usr/bin/env python3
from __future__ import annotations

"""Generate the ten repository regression lessons with real V3.1 services.

Run on a configured host. This command never substitutes fixture audio or answers.
"""

import argparse
import copy
import hashlib
import json
import os
import shutil
import sqlite3
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

ENV_NAMES = {"DASHSCOPE_API_KEY", "GEMINI_API_KEY", "GEMINI_FAST_MODEL",
             "GEMINI_PRO_MODEL", "BIVVIA_V31_SIGNING_KEY"}


def load_environment() -> None:
    """Read only the required service variables; never echo their values."""
    path = ROOT / ".env"
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        name, sep, value = stripped.partition("=")
        name = name.removeprefix("export ").strip()
        if sep and name in ENV_NAMES and name not in os.environ:
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
                value = value[1:-1]
            os.environ[name] = value


class MeteredGateway:
    def __init__(self, gateway: Any) -> None:
        self.gateway = gateway
        self.total_tokens = 0
        self.calls: dict[str, int] = {}

    def __getattr__(self, name: str) -> Any:
        target = getattr(self.gateway, name)
        if not callable(target):
            return target

        def measured(*args: Any, **kwargs: Any) -> Any:
            response = target(*args, **kwargs)
            self.calls[name] = self.calls.get(name, 0) + 1
            self.total_tokens += int(getattr(getattr(response, "usage", None), "total_tokens", 0))
            return response
        return measured


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
                    encoding="utf-8")


def validate_reused_lesson(lesson_path: Path, audio_path: Path, row: dict, key: bytes) -> bool:
    """Validate a previously successful export before --resume reuses it."""
    try:
        if row.get("status") != "ok" or not lesson_path.is_file() or not audio_path.is_file():
            return False
        if row.get("lessonSha256") != sha256(lesson_path) or row.get("audioSha256") != sha256(audio_path):
            return False
        document = json.loads(lesson_path.read_text(encoding="utf-8"))
        bundle = document["bundle"]
        if bundle["verifiedSolution"].get("status") != "verified":
            return False
        if any(gate.get("status") != "PASS" for gate in bundle.get("gateResults", [])):
            return False
        if bundle["alignedAudio"]["audioHash"] != sha256(audio_path):
            return False
        from server.av_director_v31.gates import trusted
        return trusted(bundle, key)["valid"]
    except (OSError, ValueError, KeyError, TypeError):
        return False


def feedback_on_copy(db_path: Path, stem: str, provider: str, model: str, key: str) -> dict:
    from server.agent_memory_store import AgentMemoryStore
    from server.av_director_v31.orchestrator import LessonOrchestrator

    with tempfile.TemporaryDirectory(prefix="v31_feedback_") as tmp:
        copy_path = Path(tmp) / "memory.sqlite"
        with sqlite3.connect(str(db_path)) as src, sqlite3.connect(str(copy_path)) as dst:
            src.backup(dst)
        copied = LessonOrchestrator(memory=AgentMemoryStore(str(copy_path)))
        start = time.perf_counter()
        result = copied.feedback(key, "visual_overlap", "自动化隔离闭环验证")
        latency = round((time.perf_counter() - start) * 1000, 2)
        isolated = copied.get(stem, provider, model)["status"] == "miss"
        return {"feedbackId": result["feedbackId"], "quarantined": result["quarantined"],
                "copyCacheMissAfterFeedback": isolated, "latencyMs": latency,
                "formalCacheUnchanged": True}


def run(args: argparse.Namespace) -> int:
    load_environment()
    from server.agent_memory_store import AgentMemoryStore
    from server.av_director_v31.orchestrator import LessonOrchestrator
    from server.model_gateway import ModelGateway
    from server.tts_provider_adapter import TTSProviderAdapter

    if not os.environ.get("BIVVIA_V31_SIGNING_KEY"):
        raise RuntimeError("BIVVIA_V31_SIGNING_KEY is required")
    db_path = Path(args.db).expanduser().resolve() if args.db else (
        ROOT / "data" / ("agent_memory_v31_eval_" + time.strftime("%Y%m%d_%H%M%S") + ".sqlite"))
    if db_path.exists() and not args.resume:
        raise RuntimeError("Evaluation database already exists; choose a fresh --db path")
    if args.resume and not db_path.is_file():
        raise RuntimeError("--resume requires the existing evaluation database")
    db_path.parent.mkdir(parents=True, exist_ok=True)
    out = Path(args.out_dir).expanduser().resolve()
    if out.exists() and any(out.iterdir()) and not args.resume:
        raise RuntimeError("Output directory is not empty; choose a fresh --out-dir path")
    if not out.exists():
        out.mkdir(parents=True, exist_ok=True)
    audio_dir = out / "audio"
    if not audio_dir.exists():
        audio_dir.mkdir(exist_ok=True)
    report_path = out / "v31_unseen_10_report.json"
    previous_report = None
    if args.resume and report_path.is_file():
        previous_report = json.loads(report_path.read_text(encoding="utf-8"))
    gateway = MeteredGateway(ModelGateway())
    tts = TTSProviderAdapter(timeout_sec=35.0)
    orchestrator = LessonOrchestrator(memory=AgentMemoryStore(str(db_path)), gateway=gateway, tts=tts)
    report: dict[str, Any] = {"mode": args.mode, "provider": args.provider,
                              "model": args.model or ("qwen3.5-plus" if args.provider == "dashscope" else "gemini-3.5-flash"),
                              "cacheClass": "resume" if args.resume else "cold", "dbPath": str(db_path),
                              "resume": args.resume, "rows": [],
                              "secondHit": previous_report.get("secondHit") if previous_report else None,
                              "feedbackCopy": previous_report.get("feedbackCopy") if previous_report else None}
    previous_rows = {row.get("id"): row for row in previous_report.get("rows", [])} if previous_report else {}
    source = ROOT / "docs/baseline/M0/rerun_unseen"
    for index in range(1, 11):
        prior = previous_rows.get(next((key for key in previous_rows if key.startswith(f"u{index:02d}_")), ""), {})
        if prior.get("id") and isinstance(prior.get("stem"), str) and prior["stem"].strip():
            lesson_id, stem = prior["id"], prior["stem"]
        else:
            matches = sorted(source.glob("u{:02d}_*.json".format(index)))
            if len(matches) != 1:
                raise RuntimeError("Expected exactly one regression source for u{:02d}".format(index))
            raw = json.loads(matches[0].read_text(encoding="utf-8"))
            stem = raw.get("problemText") or raw.get("stem") or raw.get("statementText")
            if not isinstance(stem, str) or not stem.strip():
                raise RuntimeError("Regression source missing problem text: " + matches[0].name)
            lesson_id = matches[0].stem
        before_tokens = gateway.total_tokens
        before_calls = dict(gateway.calls)
        started = time.perf_counter()
        row: dict[str, Any] = {"id": lesson_id, "stem": stem, "status": "pending",
                               "cache": "unknown", "gateResults": [], "g6Repair": False,
                               "failureStage": "generation"}
        reused = False
        try:
            lesson_path = out / (lesson_id + ".json")
            wav_path = audio_dir / (lesson_id + ".wav")
            if args.resume and validate_reused_lesson(lesson_path, wav_path, prior, orchestrator.key):
                row = copy.deepcopy(prior)
                reused_document = json.loads(lesson_path.read_text(encoding="utf-8"))
                if reused_document.get("cacheKey"):
                    row["cacheKey"] = reused_document["cacheKey"]
                row["cache"] = "resume"
                row["reuseValidated"] = True
                row["resumeVerifyMs"] = round((time.perf_counter() - started) * 1000, 2)
                row.pop("failureStage", None)
                reused = True
            else:
                made = orchestrator.generate(stem, args.provider, args.model)
                row["status"] = made["status"]
                row["cache"] = "warm" if made.get("cacheHit") else "cold"
                row["latencyMs"] = round((time.perf_counter() - started) * 1000, 2)
                row["tokens"] = gateway.total_tokens - before_tokens
                row["g6Repair"] = gateway.calls.get("repair_artifact", 0) > before_calls.get("repair_artifact", 0)
                row["gateResults"] = made.get("gateResults", made.get("bundle", {}).get("gateResults", []))
                solution = made.get("bundle", {}).get("verifiedSolution", made.get("verifiedSolution", {}))
                row["solutionStatus"] = solution.get("status")
                row["answer"] = solution.get("finalAnswer", {}).get("displayText")
                if made["status"] == "ok":
                    row["cacheKey"] = made["cacheKey"]
                    row["failureStage"] = "artifact_export"
                    bundle = made["bundle"]
                    tree = bundle["sceneArtifact"]["sceneTree"]
                    row["primitiveId"] = tree["primitiveId"]
                    row["subMode"] = tree.get("subMode")
                    row["artifactHashes"] = {name: bundle["approvedArtifact"].get(name) for name in
                                             ("sceneHash", "audioHash", "timelineHash", "solutionHash")}
                    audio_hash = bundle["alignedAudio"]["audioHash"]
                    cached_wav = tts.service.cache_dir / (audio_hash + ".wav")
                    if not cached_wav.is_file() or sha256(cached_wav) != audio_hash:
                        raise RuntimeError("AUDIO_ARTIFACT_MISSING_OR_MISMATCH")
                    shutil.copyfile(cached_wav, wav_path)
                    public_url = "/av_lessons/v31_unseen/audio/" + wav_path.name
                    write_json(lesson_path, {"bundle": bundle, "audioUrl": public_url,
                                             "cacheKey": made["cacheKey"]})
                    row["audioSha256"] = sha256(wav_path)
                    row["lessonSha256"] = sha256(lesson_path)
                    row["previewUrl"] = "/?av_preview=/av_lessons/v31_unseen/" + lesson_path.name
                else:
                    row["errorCode"] = made.get("errorCode", "")
            if row["status"] == "ok":
                row.pop("failureStage", None)
                if report["secondHit"] is None:
                    token_mark = gateway.total_tokens
                    hit = (orchestrator.get(stem, args.provider, args.model) if reused
                           else orchestrator.generate(stem, args.provider, args.model))
                    report["secondHit"] = {"id": lesson_id, "cacheHit": hit.get("cacheHit"),
                                           "secondHitLatencyMs": hit.get("latencyMs"),
                                           "secondHitTokens": gateway.total_tokens - token_mark}
                if report["feedbackCopy"] is None and row.get("cacheKey"):
                    report["feedbackCopy"] = feedback_on_copy(db_path, stem, args.provider,
                                                               args.model, row["cacheKey"])
                    report["feedbackCopy"]["formalCacheUnchanged"] = (
                        orchestrator.get(stem, args.provider, args.model)["status"] == "ok")
        except Exception as exc:
            row["status"] = "failed"
            row["errorCode"] = type(exc).__name__
            row["latencyMs"] = round((time.perf_counter() - started) * 1000, 2)
            row["tokens"] = gateway.total_tokens - before_tokens
        report["rows"].append(row)
        print("{}: {} ({} ms){}".format(
            lesson_id, row["status"], row["latencyMs"],
            " [{}]".format(row["errorCode"]) if row.get("errorCode") else ""))
        if not reused:
            time.sleep(1.5)
    report["passed"] = sum(row["status"] == "ok" for row in report["rows"])
    report["failed"] = 10 - report["passed"]
    report_path = out / "v31_unseen_10_report.json"
    report["targetMet"] = report["passed"] >= 9
    write_json(report_path, report)
    files = sorted(path for path in out.rglob("*") if path.is_file() and path.name != "MANIFEST.sha256")
    (out / "MANIFEST.sha256").write_text(
        "".join("{}  {}\n".format(sha256(path), path.relative_to(out)) for path in files), encoding="utf-8")
    return 0 if (report["targetMet"] and report["secondHit"]
                 and report["secondHit"]["secondHitTokens"] == 0 and report["feedbackCopy"]) else 1


def main() -> int:
    parser = argparse.ArgumentParser(description="Real V3.1 regression lesson generation on a configured host")
    parser.add_argument("--mode", choices=["unseen10"], required=True)
    parser.add_argument("--db", help="Path for a new, independent SQLite database")
    parser.add_argument("--out-dir", default=str(ROOT / "public/av_lessons/v31_unseen"))
    parser.add_argument("--provider", choices=["dashscope", "gemini"], default="dashscope")
    parser.add_argument("--model", default="")
    parser.add_argument("--resume", action="store_true",
                        help="Reuse and validate status=ok exports, then rerun only incomplete lessons")
    return run(parser.parse_args())


if __name__ == "__main__":
    raise SystemExit(main())
