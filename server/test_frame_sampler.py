from __future__ import annotations

import base64
import json
import os
import unittest
from pathlib import Path

from server.av_director_v31.frame_sampler import (
    capture_lesson_keyframes,
    extract_objective_telemetry,
    plan_event_sample_points,
    select_pairwise_representative_frames,
)


ROOT = Path(__file__).resolve().parents[1]
V31 = ROOT / "public/av_lessons/v31_unseen/u01_trees_both_ends.json"
LEGACY = ROOT / "public/av_lessons/unseen/u01_trees_both_ends.json"
FROZEN = ROOT / "public/av_lessons/unseen/u03_meet_motion.json"
CHROME = [
    os.environ.get("CHROME_BIN"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    str(Path.home() / "Library/Caches/ms-playwright/chromium-1254/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing"),
]


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def assert_ordered(test, points):
    times = [point["timeMs"] for point in points]
    test.assertEqual(times, sorted(times))
    test.assertEqual(len(times), len(set(times)))


@unittest.skipUnless(any(p and Path(p).is_file() for p in CHROME), "Headless Chrome unavailable")
class LiveCaptureTests(unittest.TestCase):
    def test_live_headless_capture_v31_u01_clears_gate_and_renders_distinct_frames(self):
        result = capture_lesson_keyframes(V31, max_frames=7)
        telemetry = result["telemetry"]
        self.assertTrue(telemetry["stage_ready"])
        self.assertFalse(telemetry["is_faulted"])
        self.assertGreaterEqual(telemetry["unique_frame_hashes"], 4)
        gate = next(frame for frame in result["frames"] if frame["gateVisible"])
        closing = next(frame for frame in result["frames"] if frame["tag"] == "closing_verify")
        self.assertFalse(closing["gateVisible"])
        self.assertGreater(closing["requestedTimeMs"], gate["requestedTimeMs"])
        self.assertNotEqual(closing["sha256"], gate["sha256"])
        for frame in result["frames"]:
            self.assertTrue(frame["dataUri"].startswith("data:image/png;base64,"))
            self.assertTrue(base64.b64decode(frame["dataUri"].split(",", 1)[1]).startswith(b"\x89PNG"))

    def test_live_headless_capture_legacy_m0_u03_detects_frozen_stage(self):
        public_before = {p.relative_to(ROOT) for p in (ROOT / "public").rglob("*") if p.is_file()}
        dist_before = {p.relative_to(ROOT) for p in (ROOT / "dist").rglob("*") if p.is_file()}
        result = capture_lesson_keyframes(FROZEN, max_frames=5)
        telemetry = result["telemetry"]
        self.assertTrue(not telemetry["stage_ready"] or telemetry["static_screen_suspected"])
        self.assertEqual(public_before, {p.relative_to(ROOT) for p in (ROOT / "public").rglob("*") if p.is_file()})
        self.assertEqual(dist_before, {p.relative_to(ROOT) for p in (ROOT / "dist").rglob("*") if p.is_file()})


class FrameSamplerTests(unittest.TestCase):
    def test_plan_points_v31_covers_opening_formula_gate_closing_and_pre_post_cue(self):
        lesson = load(V31)
        points = plan_event_sample_points(lesson)
        assert_ordered(self, points)
        self.assertGreaterEqual(len(points), 4)
        self.assertLessEqual(len(points), 8)
        tags = {point["tag"] for point in points}
        self.assertTrue({"opening_t0", "interaction_gate", "formula_unlock", "closing_verify"} <= tags)
        gate = next(point for point in points if point["tag"] == "interaction_gate")
        self.assertEqual(gate["gateId"], "gate_act4")
        self.assertEqual(gate["correctOptionIndex"], 1)
        duration = lesson["bundle"]["compiledTimeline"]["durationMs"]
        self.assertTrue(all(0 <= point["timeMs"] <= duration for point in points))

    def test_plan_points_max_frames_clamped_to_12(self):
        points = plan_event_sample_points(load(V31), max_frames=20)
        self.assertLessEqual(len(points), 12)
        assert_ordered(self, points)

    def test_plan_points_av_v1_legacy_with_gaps(self):
        points = plan_event_sample_points(load(LEGACY))
        assert_ordered(self, points)
        self.assertTrue({"opening_t0", "clip_mid", "clip_gap", "closing_verify"} <= {p["tag"] for p in points})
        self.assertEqual(points[0]["timeMs"], 0.0)

    def test_select_pairwise_representative_frames_respects_limit_and_order(self):
        tags = ["opening_t0", "cue_pre", "clip_mid", "formula_unlock", "cue_post", "interaction_gate", "cue_post", "closing_verify"]
        frames = [{"timeMs": i * 1000.0, "tag": tag} for i, tag in enumerate(tags)]
        selected = select_pairwise_representative_frames(frames, limit=5)
        self.assertEqual(len(selected), 5)
        assert_ordered(self, selected)
        self.assertTrue({"opening_t0", "interaction_gate", "closing_verify"} <= {f["tag"] for f in selected})

    def test_extract_objective_telemetry_and_static_screen_detection(self):
        lesson = {
            "schemaVersion": "btp.v3.1",
            "compiledTimeline": {"durationMs": 10000, "pausePointsMs": [7000]},
            "alignedAudio": {"cleanText": "一二三四五六七八九十。", "cues": [
                {"cueId": "c1", "startMs": 2000, "endMs": 3000},
                {"cueId": "c2", "startMs": 6000, "endMs": 7000},
            ]},
            "sceneArtifact": {"sceneTree": {"formulas": [{"unlockMs": 1000}], "interactionGates": [{"gateId": "g"}]}},
        }
        manifest = {"stageReady": True, "frames": [{"sha256": "same"} for _ in range(4)]}
        telemetry = extract_objective_telemetry(lesson, manifest)
        self.assertEqual(telemetry["spoken_char_count"], 10)
        self.assertEqual(telemetry["chars_per_sec"], 1.0)
        self.assertEqual(telemetry["max_inter_cue_gap_ms"], 3000)
        self.assertTrue(telemetry["has_process_interaction_gate"])
        self.assertTrue(telemetry["formula_before_visual_warning"])
        self.assertEqual(telemetry["unique_frame_hashes"], 1)
        self.assertTrue(telemetry["static_screen_suspected"])

    def test_distinct_page_hashes_with_frozen_stage_are_static(self):
        lesson = {"schemaVersion": "btp.v3.1"}
        manifest = {"frames": [{"sha256": f"page_{i}", "stageSha256": "same_stage"} for i in range(5)]}
        telemetry = extract_objective_telemetry(lesson, manifest)
        self.assertEqual(telemetry["unique_frame_hashes"], 5)
        self.assertEqual(telemetry["unique_stage_hashes"], 1)
        self.assertTrue(telemetry["static_screen_suspected"])


if __name__ == "__main__":
    unittest.main()
