from __future__ import annotations

import base64
import json
import math
import re
import subprocess
import tempfile
import unicodedata
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[2]


def _as_dict(value):
    return value if isinstance(value, dict) else {}


def _as_list(value):
    return value if isinstance(value, list) else []


def _number(value, default=None):
    if isinstance(value, bool):
        return default
    try:
        result = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    return result if math.isfinite(result) else default


def _unwrap_lesson(lesson_payload: dict) -> tuple[str, dict, dict]:
    if not isinstance(lesson_payload, dict):
        raise ValueError("INVALID_LESSON_PAYLOAD")
    if lesson_payload.get("schemaVersion") == "btp.v3.1":
        return "btp.v3.1", lesson_payload, lesson_payload
    for key in ("bundle", "btpBundle", "btp_bundle", "lessonBundle"):
        bundle = lesson_payload.get(key)
        if isinstance(bundle, dict) and bundle.get("schemaVersion") == "btp.v3.1":
            return "btp.v3.1", bundle, lesson_payload
    if lesson_payload.get("version") == "av_v1" and isinstance(lesson_payload.get("plan"), dict):
        return "av_v1", lesson_payload, lesson_payload
    raise ValueError("UNSUPPORTED_LESSON_SCHEMA")


def _v31_parts(bundle):
    timeline = _as_dict(bundle.get("compiledTimeline"))
    audio = _as_dict(bundle.get("alignedAudio"))
    artifact = _as_dict(bundle.get("sceneArtifact"))
    tree = _as_dict(artifact.get("sceneTree"))
    duration = _number(timeline.get("durationMs") or audio.get("durationMs") or tree.get("durationMs"), 0.0)
    return max(0.0, duration), timeline, audio, artifact, tree


def _legacy_clips(plan):
    result = []
    cursor = 0.0
    for clip in _as_list(plan.get("clips")):
        if not isinstance(clip, dict):
            continue
        if clip.get("trimStartMs") is not None and clip.get("trimEndMs") is not None:
            play = max(0.0, _number(clip.get("trimEndMs"), 0.0) - _number(clip.get("trimStartMs"), 0.0))
        else:
            play = max(0.0, _number(clip.get("durationMs"), 0.0))
        gap = max(0.0, _number(clip.get("gapAfterMs"), 0.0))
        result.append((clip, cursor, play, gap))
        cursor += play + gap
    return result, cursor


def plan_event_sample_points(lesson_payload: dict, *, max_frames: int = 8, min_gap_ms: float = 350.0) -> list[dict]:
    schema, bundle, _ = _unwrap_lesson(lesson_payload)
    clamped_max = max(4, min(12, int(max_frames)))
    min_gap_ms = max(0.0, float(min_gap_ms))
    candidates = []

    def add(t, tag, priority, label, gate_id=None, correct_idx=None):
        if t is None:
            return
        candidates.append({"timeMs": max(0.0, min(duration, t)), "tag": tag, "priority": priority,
                           "label": label, "gateId": gate_id, "correctOptionIndex": correct_idx})

    if schema == "btp.v3.1":
        duration, timeline, audio, artifact, tree = _v31_parts(bundle)
    else:
        plan = bundle["plan"]
        clips, duration = _legacy_clips(plan)
    add(0.0, "opening_t0", 100, "首帧审题与防剧透检查")
    if schema == "btp.v3.1":
        gate_list = [g for g in _as_list(tree.get("interactionGates")) if isinstance(g, dict)]
        lookup = {g.get("gateId"): g for g in gate_list if g.get("gateId")}
        artifact_gates = _as_list(artifact.get("interactionGates"))
        for idx, raw_time in enumerate(_as_list(timeline.get("pausePointsMs"))):
            pause = _number(raw_time)
            if pause is None:
                continue
            entry = artifact_gates[idx] if idx < len(artifact_gates) else None
            gate_id = (entry.get("gateId") or entry.get("id")) if isinstance(entry, dict) else entry
            gate_id = str(gate_id or (gate_list[idx].get("gateId") if idx < len(gate_list) else None) or f"gate_{idx}")
            correct = lookup.get(gate_id, {}).get("correctOptionIndex", 0)
            correct = correct if isinstance(correct, int) and not isinstance(correct, bool) else 0
            add(pause, "interaction_gate", 95, f"过程互动门禁弹窗({gate_id})", gate_id, correct)
        add(max(0.0, duration - 250.0), "closing_verify", 90, "终态逆向验算与总结")
        for idx, formula in enumerate(_as_list(tree.get("formulas"))):
            if not isinstance(formula, dict):
                continue
            unlock = _number(formula.get("unlockMs"))
            if unlock is not None:
                prefix = str(formula.get("prefix") or "").strip()
                label = f"算式#{idx + 1}解锁上屏({prefix})" if prefix else f"算式#{idx + 1}解锁上屏"
                add(unlock + 120.0, "formula_unlock", 85, label)
        cues = [c for c in _as_list(audio.get("cues")) if isinstance(c, dict)]
        cue_by_id = {c.get("cueId"): c for c in cues if c.get("cueId")}
        for segment in _as_list(_as_dict(bundle.get("avScript")).get("segments")):
            if not isinstance(segment, dict):
                continue
            for span in _as_list(segment.get("spans")):
                if not isinstance(span, dict):
                    continue
                cue_id = span.get("cueId")
                cue = cue_by_id.get(cue_id)
                end = _number(cue.get("endMs")) if cue else None
                if end is not None:
                    intent = str(span.get("intent") or "")[:18]
                    add(end + 180.0, "cue_post", 75, f"关键动作后态({cue_id}:{intent})")
                    break
        for idx in sorted({0, len(cues) // 2}):
            if idx >= len(cues):
                continue
            cue = cues[idx]
            start = _number(cue.get("startMs"))
            if start is not None and start > 400:
                add(start - 150.0, "cue_pre", 65, f"关键动作前态({cue.get('cueId')})")
    else:
        gates = _as_list(plan.get("gates") or plan.get("interactionGates"))
        for gate in gates:
            if not isinstance(gate, dict):
                continue
            t = _number(next((gate[k] for k in ("atMs", "timeMs", "pauseMs") if gate.get(k) is not None), None))
            if t is not None:
                gate_id = gate.get("id") or gate.get("gateId")
                add(t, "interaction_gate", 95, f"过程互动门禁弹窗({gate_id})", gate_id)
        add(max(0.0, duration - 250.0), "closing_verify", 90, "终态逆向验算与总结")
        for idx, (clip, start, play, gap) in enumerate(clips):
            clip_id = clip.get("id") or str(idx + 1)
            add(start + play * 0.65, "clip_mid", 75, f"片段{clip_id}推演中后态")
            if gap >= 200 and idx < len(clips) - 1:
                add(start + play + min(gap * 0.5, 250.0), "clip_gap", 70, f"片段{clip_id}停顿期防剧透检查")

    def dedupe(items):
        kept = []
        for item in sorted(items, key=lambda p: (-p["priority"], p["timeMs"])):
            protected = item["tag"] in ("opening_t0", "interaction_gate")
            if any(abs(item["timeMs"] - old["timeMs"]) < (50.0 if protected else min_gap_ms) for old in kept):
                continue
            kept.append(item)
        return kept

    kept = dedupe(candidates)
    if len(kept) < min(4, clamped_max) and duration > 1000:
        for fraction in (0.25, 0.5, 0.75):
            add(duration * fraction, "timeline_fill", 40, "时间轴补充帧")
        kept = dedupe(candidates)
    kept = sorted(kept[:clamped_max], key=lambda p: p["timeMs"])
    result = []
    seen = set()
    for point in kept:
        rounded = round(point["timeMs"], 1)
        if rounded in seen:
            continue
        seen.add(rounded)
        result.append({**point, "timeMs": rounded})
    return result


def select_pairwise_representative_frames(captured_frames: list[dict], *, limit: int = 5) -> list[dict]:
    limit = max(1, min(6, int(limit)))
    frames = list(captured_frames)
    if len(frames) <= limit:
        return frames
    weights = {"opening_t0": 100, "interaction_gate": 95, "closing_verify": 90,
               "formula_unlock": 85, "cue_post": 75, "clip_mid": 75}
    chosen = []
    for tag in ("opening_t0", "interaction_gate", "closing_verify", "formula_unlock"):
        match = next((i for i, frame in enumerate(frames) if frame.get("tag") == tag and i not in chosen), None)
        if match is not None and len(chosen) < limit:
            chosen.append(match)
    while len(chosen) < limit:
        remaining = [i for i in range(len(frames)) if i not in chosen]
        pivot = (len(frames) - 1) / 2.0
        best = max(remaining, key=lambda i: (weights.get(frames[i].get("tag"), 50),
                                            min(abs(i - j) for j in chosen) if chosen else len(frames),
                                            -abs(i - pivot)))
        chosen.append(best)
    return [frames[i] for i in sorted(chosen, key=lambda i: frames[i].get("timeMs", 0))]


def _spoken_count(text):
    return sum(1 for char in text if not char.isspace() and not unicodedata.category(char).startswith("P"))


def extract_objective_telemetry(lesson_payload: dict, capture_manifest: dict | None = None) -> dict:
    schema, bundle, original = _unwrap_lesson(lesson_payload)
    if schema == "btp.v3.1":
        duration, timeline, audio, _, tree = _v31_parts(bundle)
        text = audio.get("cleanText") or "".join(str(s.get("markedSpokenText") or "") for s in _as_list(_as_dict(bundle.get("avScript")).get("segments")) if isinstance(s, dict))
        text = re.sub(r"</?cue\b[^>]*>", "", text)
        cues = [c for c in _as_list(audio.get("cues")) if isinstance(c, dict)]
        formulas = [f for f in _as_list(tree.get("formulas")) if isinstance(f, dict)]
        unlocks = [_number(f.get("unlockMs")) for f in formulas]
        unlocks = [x for x in unlocks if x is not None]
        first_formula = min(unlocks) if unlocks else None
        has_gate = bool(timeline.get("pausePointsMs")) or bool(tree.get("interactionGates"))
        closing_quiz = has_gate
        formula_count = len(formulas)
    else:
        plan = bundle["plan"]
        clips, duration = _legacy_clips(plan)
        text = "".join(str(c.get("text") or "") for c, _, _, _ in clips)
        cues = [c for c in _as_list(plan.get("cues")) if isinstance(c, dict)]
        actions = _as_list(plan.get("actions"))
        formula_count = sum(1 for a in actions if isinstance(a, dict) and "formula" in str(a.get("channel", "")).lower())
        if formula_count == 0:
            formula_count = len(re.findall(r"formula", str(bundle.get("htmlCode") or ""), flags=re.IGNORECASE))
        first_formula = None
        has_gate = bool(plan.get("gates") or plan.get("interactionGates"))
        closing_quiz = bool(_as_dict(original.get("quiz")).get("options"))
    parsed_intervals = [(_number(c.get("startMs")), _number(c.get("endMs"))) for c in cues]
    if schema == "av_v1":
        intervals = [(s, e) for s, e in parsed_intervals if s is not None and e is not None and e >= s]
        if not intervals:
            intervals = [(start, start + play) for _, start, play, _ in clips]
    else:
        intervals = [(s, max(s, e if e is not None else s)) for s, e in parsed_intervals if s is not None]
    intervals.sort(key=lambda pair: pair[0])
    first_visual = intervals[0][0] if intervals else None
    gaps = [intervals[0][0]] if intervals else [duration]
    gaps.extend(max(0.0, b[0] - a[1]) for a, b in zip(intervals, intervals[1:]))
    if intervals:
        gaps.append(max(0.0, duration - intervals[-1][1]))
    char_count = _spoken_count(str(text))
    rate = round(char_count / (duration / 1000.0), 2) if duration > 0 else 0.0
    result = {"schema_version": schema, "duration_ms": duration, "spoken_char_count": char_count,
              "chars_per_sec": rate, "pacing_observation": "slow" if rate < 2.2 else "natural_range" if rate <= 5.0 else "brisk_check_grade_fit",
              "cue_count": len(intervals), "max_inter_cue_gap_ms": max(gaps), "first_visual_cue_ms": first_visual,
              "formula_count": formula_count, "first_formula_unlock_ms": first_formula,
              "has_process_interaction_gate": has_gate, "has_closing_quiz": closing_quiz,
              "formula_before_visual_warning": first_formula is not None and first_visual is not None and first_formula < first_visual,
              "renderCaptured": capture_manifest is not None}
    if capture_manifest is not None:
        manifest = _as_dict(capture_manifest)
        frames = [f for f in _as_list(manifest.get("frames")) if isinstance(f, dict)]
        hashes = [f.get("sha256") for f in frames if f.get("sha256")]
        stage_hashes = [f.get("stageSha256") for f in frames if f.get("stageSha256")]
        captured_frame_count = len(frames)
        unique_frame_hashes = len(set(hashes))
        unique_stage_hashes = len(set(stage_hashes)) if stage_hashes else None
        result.update({"stage_ready": bool(manifest.get("stageReady", False)), "is_faulted": bool(manifest.get("isFaulted", False)),
                       "slider_disabled": bool(manifest.get("sliderDisabled", False)),
                       "console_error_count": len(_as_list(manifest.get("consoleErrors"))),
                       "page_error_count": len(_as_list(manifest.get("pageErrors"))),
                       "captured_frame_count": captured_frame_count, "unique_frame_hashes": unique_frame_hashes,
                       "unique_stage_hashes": unique_stage_hashes,
                       "adjacent_unchanged_count": sum(1 for a, b in zip(frames, frames[1:]) if a.get("sha256") and a.get("sha256") == b.get("sha256")),
                       "static_screen_suspected": bool(captured_frame_count >= 4 and (unique_frame_hashes <= 1 or (len(stage_hashes) >= 4 and unique_stage_hashes <= 1)))})
    return result


def capture_lesson_keyframes(lesson_payload_or_path: dict | str | Path, *, out_dir: str | Path | None = None,
                             max_frames: int = 8, chrome_bin: str | None = None, timeout_sec: float = 45.0) -> dict:
    if isinstance(lesson_payload_or_path, (str, Path)):
        lesson_file = Path(lesson_payload_or_path).resolve()
        lesson = json.loads(lesson_file.read_text(encoding="utf-8"))
    elif isinstance(lesson_payload_or_path, dict):
        lesson = lesson_payload_or_path
        lesson_file = None
    else:
        raise ValueError("INVALID_LESSON_PAYLOAD")
    points = plan_event_sample_points(lesson, max_frames=max_frames)
    with tempfile.TemporaryDirectory(prefix="bivvia_m4_frames_") as temp_root:
        temp = Path(temp_root)
        if lesson_file is None:
            lesson_file = temp / "lesson_input.json"
            lesson_file.write_text(json.dumps(lesson, ensure_ascii=False), encoding="utf-8")
        points_file = temp / "points.json"
        points_file.write_text(json.dumps(points, ensure_ascii=False), encoding="utf-8")
        capture_dir = Path(out_dir).resolve() if out_dir is not None else temp / "capture"
        capture_dir.mkdir(parents=True, exist_ok=True)
        command = ["node", str(REPO_ROOT / "pipeline/evolution/capture_event_frames.mjs"),
                   "--lesson-file", str(lesson_file), "--points-json", str(points_file), "--out-dir", str(capture_dir)]
        if chrome_bin:
            command.extend(["--chrome-bin", chrome_bin])
        proc = subprocess.run(command, capture_output=True, text=True, timeout=timeout_sec, check=False)
        manifest_file = capture_dir / "manifest.json"
        if proc.returncode != 0 or not manifest_file.exists():
            raise RuntimeError(f"CAPTURE_EVENT_FRAMES_FAILED: exit={proc.returncode} stderr={proc.stderr[-500:]}")
        manifest = json.loads(manifest_file.read_text(encoding="utf-8"))
        frames = []
        for item in _as_list(manifest.get("frames")):
            frame = dict(item)
            png_file = Path(frame["pngPath"])
            if not png_file.is_absolute():
                png_file = capture_dir / png_file
            frame["dataUri"] = "data:image/png;base64," + base64.b64encode(png_file.read_bytes()).decode("ascii")
            frames.append(frame)
        telemetry = extract_objective_telemetry(lesson, manifest)
        return {"schemaVersion": telemetry["schema_version"], "frames": frames,
                "imageDataUris": [f["dataUri"] for f in frames], "telemetry": telemetry, "manifest": manifest}
