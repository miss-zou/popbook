"""
Comprehensive Automated Unit & Integration Test Suite for Popbook Track B Backend:
- `server/solvers_py.py`  (4 deterministic solvers + all 11 cube nets + keyframe invariant fuse)
- `server/vlm_adapter.py` (Bailian Qwen-VL primary + Volcengine Doubao-Vision fallback + answer stripping)
- `server/api.py`         (3-tier scan router, <50ms SHA256/pHash hit, <0.85 micro-confirm, 0% OOS leak,
                           client_seq_id stale guard, per-engine pause/rollback, feedback & TTL cleanup, HTTP/WSGI)
"""

from __future__ import annotations

import base64
import copy
import io
import json
import os
import tempfile
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Tuple

from server.api import (
    PopbookGatewayService,
    create_http_server,
    create_wsgi_app,
    default_gateway,
)
from server.error_logger import RotatingErrorLogger
from server.solvers_py import (
    CANONICAL_11_CUBE_NETS,
    SUPPORTED_FAMILIES,
    sample_linear_motion,
    solve_cube_net,
    solve_cube_roll,
    solve_grid_fold,
    solve_linear_motion,
    solve_solid_slice,
    verify_scene_invariants,
)
from server.tts_service import (
    COSYVOICE_V3_DEFAULT_ENDPOINT,
    COSYVOICE_V3_DEFAULT_MODEL,
    SynthesizeTTSService,
    build_silent_mp3_bytes,
    normalize_tts_rate,
    resolve_cosyvoice_voice,
    resolve_voice_id,
    to_spoken_text_py,
)
from server.vlm_adapter import DualVLMAdapter, sanitize_vlm_json


def _coords_to_cube_params(name: str, coords: List[Tuple[int, int]], root_id: int = 1) -> Dict[str, Any]:
    return {
        "presetName": name,
        "rootFaceId": root_id,
        "questionFaceIds": [1, 2, 3],
        "faces": [
            {"id": i + 1, "row": r, "col": c, "label": str(i + 1)}
            for i, (r, c) in enumerate(coords)
        ],
    }


class TestPopbookBackendSuite(unittest.TestCase):
    _test_tmp_log_dir: tempfile.TemporaryDirectory[str]
    _prev_popbook_log_dir: Any = None

    def setUp(self) -> None:
        self._prev_popbook_log_dir = os.environ.get("POPBOOK_LOG_DIR")
        self._test_tmp_log_dir = tempfile.TemporaryDirectory(prefix="popbook_test_logs_")
        os.environ["POPBOOK_LOG_DIR"] = self._test_tmp_log_dir.name
        default_gateway.error_logger = RotatingErrorLogger(log_dir=Path(self._test_tmp_log_dir.name))

    def tearDown(self) -> None:
        if self._prev_popbook_log_dir is None:
            os.environ.pop("POPBOOK_LOG_DIR", None)
        else:
            os.environ["POPBOOK_LOG_DIR"] = self._prev_popbook_log_dir
        self._test_tmp_log_dir.cleanup()

    # ========================================================================
    # 1. Isomorphic Solvers & TS Parity Tests
    # ========================================================================

    def test_01_grid_fold_isomorphic_alignment_and_empty_guard(self) -> None:
        # 1) Spec 4-col sample: initial mismatch on top row (col 3 lands on col 0, col 1 unpaired)
        params_4col = {
            "rows": 2,
            "cols": 4,
            "foldOrientation": "vertical",
            "foldIndex": 2,
            "foldDirection": "high_to_low",
            "shadedCells": [
                {"row": 0, "col": 1},
                {"row": 0, "col": 3},
                {"row": 1, "col": 0},
                {"row": 1, "col": 1},
                {"row": 1, "col": 2},
                {"row": 1, "col": 3},
            ],
        }
        sol = solve_grid_fold(params_4col)
        self.assertFalse(sol["isFullOverlap"])
        self.assertTrue(sol["hasShadedCells"])
        self.assertEqual(len(sol["overlapCells"]), 2)
        self.assertEqual(len(sol["mismatchCells"]), 2)
        self.assertEqual(sol["summaryText"], "未完全重合：重合 2 处，存在 2 处差异格。")
        self.assertTrue(verify_scene_invariants("GRID_FOLD_2D3D", params_4col, sol)["passed"])

        # 2) Move top-right cell from col 3 -> col 2: 100% overlap (matches solvers.test.ts)
        params_fixed = copy.deepcopy(params_4col)
        params_fixed["shadedCells"][1] = {"row": 0, "col": 2}
        sol_fixed = solve_grid_fold(params_fixed)
        self.assertTrue(sol_fixed["isFullOverlap"])
        self.assertEqual(len(sol_fixed["overlapCells"]), 3)
        self.assertEqual(len(sol_fixed["mismatchCells"]), 0)
        self.assertEqual(sol_fixed["summaryText"], "全部 3 组涂色格一一对应、完全重合！")
        self.assertTrue(verify_scene_invariants("GRID_FOLD_2D3D", params_fixed, sol_fixed)["passed"])

        # 3) Out-of-bounds crease (foldIndex = 1 on 4-col sheet: col 3 reflects to col -2)
        params_oob = copy.deepcopy(params_4col)
        params_oob["foldIndex"] = 1
        sol_oob = solve_grid_fold(params_oob)
        self.assertFalse(sol_oob["isFullOverlap"])
        oob_statuses = [p["status"] for p in sol_oob["pairs"] if p["status"] == "out_of_bounds_shaded"]
        self.assertGreaterEqual(len(oob_statuses), 1)
        self.assertTrue(verify_scene_invariants("GRID_FOLD_2D3D", params_oob, sol_oob)["passed"])

        # 4) Empty shaded cells guard (matches solvers.test.ts lines 177-186)
        empty_sol = solve_grid_fold({**params_4col, "shadedCells": []})
        self.assertFalse(empty_sol["hasShadedCells"])
        self.assertFalse(empty_sol["isFullOverlap"])

    def test_02_linear_motion_meet_pursuit_and_keyframe_sampling(self) -> None:
        # 1) BSDB 5B P71 840m meet (70 & 50 m/min -> x = 7 min, pos = 490m at 邮局)
        meet_params = {
            "mode": "meet",
            "totalDistanceM": 840,
            "actorAName": "淘气",
            "actorBName": "笑笑",
            "speedAMPerMin": 70,
            "speedBMPerMin": 50,
            "unitLabel": "m",
            "timeUnitLabel": "分",
            "landmarks": [
                {"name": "中点(420m)", "positionM": 420},
                {"name": "邮局", "positionM": 490},
                {"name": "商店", "positionM": 630},
            ],
        }
        sol_meet = solve_linear_motion(meet_params)
        self.assertTrue(sol_meet["canMeetOrCatch"])
        self.assertEqual(sol_meet["eventTimeMin"], 7)
        self.assertEqual(sol_meet["eventPositionM"], 490)
        self.assertEqual(sol_meet["nearestLandmarkHint"], "恰好在「邮局」处相遇")
        self.assertIn("120x = 840  ⇒  x = 7（分）", sol_meet["equationLines"][2])
        self.assertTrue(verify_scene_invariants("LINEAR_MOTION", meet_params, sol_meet)["passed"])

        # 2) 840m switched to 80/60 pursuit (matches solvers.test.ts lines 49-83)
        pursuit_params = {
            **meet_params,
            "mode": "pursuit",
            "speedAMPerMin": 80,
            "speedBMPerMin": 60,
        }
        sol_pursuit = solve_linear_motion(pursuit_params)
        self.assertEqual(sol_pursuit["eventTimeMin"], 42)
        self.assertEqual(sol_pursuit["maxTimeMin"], 42)
        snap_1min = sample_linear_motion(pursuit_params, sol_pursuit, 1.0 / 42.0)
        self.assertAlmostEqual(snap_1min["tMin"], 1.0, places=2)
        self.assertAlmostEqual(snap_1min["gapM"], 820.0, places=1)
        self.assertTrue(verify_scene_invariants("LINEAR_MOTION", pursuit_params, sol_pursuit)["passed"])

        # 3) Uncatchable pursuit (speedA <= speedB)
        impossible_pursuit = {**pursuit_params, "speedAMPerMin": 50, "speedBMPerMin": 60}
        sol_imp = solve_linear_motion(impossible_pursuit)
        self.assertFalse(sol_imp["canMeetOrCatch"])
        self.assertEqual(sol_imp["eventTimeMin"], 0)
        self.assertEqual(sol_imp["maxTimeMin"], 5)
        self.assertTrue(verify_scene_invariants("LINEAR_MOTION", impossible_pursuit, sol_imp)["passed"])

    def test_03_cube_net_all_11_valid_hexomino_nets_and_rotations(self) -> None:
        self.assertEqual(len(CANONICAL_11_CUBE_NETS), 11)
        for net_name, coords in CANONICAL_11_CUBE_NETS.items():
            # Test original orientation and 90-degree rotated orientation (-c, r)
            rotated = [(c, -r + 4) for (r, c) in coords]
            for variant_label, pts in (("orig", coords), ("rot90", rotated)):
                params = _coords_to_cube_params(f"{net_name}_{variant_label}", pts, root_id=3)
                sol = solve_cube_net(params)
                self.assertTrue(sol["isValidCube"], f"Expected valid cube for {net_name} ({variant_label})")
                self.assertEqual(len(sol["overlappingFacePairs"]), 0)
                self.assertEqual(len(sol["oppositeMap"]), 6)
                inv = verify_scene_invariants("CUBE_NET_FOLD", params, sol)
                self.assertTrue(inv["passed"], f"Invariants failed on {net_name}: {inv['violations']}")

        # Verify exact opposite pairs on 2-3-1 ladder net (matches solvers.test.ts lines 87-105)
        ladder_params = _coords_to_cube_params(
            "2-3-1_ladder",
            [(0, 0), (0, 1), (1, 1), (1, 2), (1, 3), (2, 3)],
            root_id=3,
        )
        ladder_sol = solve_cube_net(ladder_params)
        self.assertEqual(ladder_sol["oppositeMap"][1], 4)
        self.assertEqual(ladder_sol["oppositeMap"][2], 6)
        self.assertEqual(ladder_sol["oppositeMap"][3], 5)
        self.assertIn("1号面 ⇔ 4号面", ladder_sol["summaryText"])

    def test_04_cube_net_invalid_collisions_tian_ao_5inline_disconnected(self) -> None:
        invalid_cases = {
            "田字格_2x2": [(0, 0), (0, 1), (1, 0), (1, 1), (1, 2), (1, 3)],
            "凹字型_U_net": [(0, 0), (1, 0), (1, 1), (0, 2), (1, 2), (2, 1)],
            "一线超四格_5_in_row": [(0, 0), (0, 1), (0, 2), (0, 3), (0, 4), (1, 2)],
            "7字重折_L_collision": [(0, 0), (0, 1), (0, 2), (1, 2), (2, 2), (2, 1)],
            "不连通六格_disconnected": [(0, 0), (0, 1), (0, 2), (2, 0), (2, 1), (2, 2)],
        }
        for name, coords in invalid_cases.items():
            params = _coords_to_cube_params(name, coords, root_id=3)
            sol = solve_cube_net(params)
            self.assertFalse(sol["isValidCube"], f"{name} MUST NOT fold into a valid cube")
            self.assertEqual(sol["oppositeMap"], {}, f"{name} MUST NOT output fake oppositeMap")
            self.assertIn("不能围成正方体", sol["summaryText"])
            if name != "不连通六格_disconnected":
                self.assertGreaterEqual(len(sol["overlappingFacePairs"]), 1, f"{name} must detect collision pair")

    def test_05_solid_slice_cylinder_and_cube_0_to_90_and_eccentric(self) -> None:
        # Cylinder 0° -> circle
        s0 = solve_solid_slice({"solid": "cylinder", "slicePreset": "horizontal", "tiltAngleDeg": 0, "offsetNormalized": 0})
        self.assertEqual(s0["sectionShapeEn"], "circle")
        self.assertFalse(s0["cutsTopCap"])
        self.assertTrue(verify_scene_invariants("SOLID_SLICE", {"solid": "cylinder", "tiltAngleDeg": 0, "offsetNormalized": 0}, s0)["passed"])

        # Cylinder 35° -> full ellipse
        s35 = solve_solid_slice({"solid": "cylinder", "slicePreset": "oblique", "tiltAngleDeg": 35, "offsetNormalized": 0})
        self.assertEqual(s35["sectionShapeEn"], "ellipse")
        self.assertFalse(s35["cutsTopCap"])
        self.assertFalse(s35["cutsBottomCap"])

        # Cylinder 80° (> 48.4° critical angle) -> truncated_ellipse (上下直边鼓形)
        s80 = solve_solid_slice({"solid": "cylinder", "slicePreset": "oblique", "tiltAngleDeg": 80, "offsetNormalized": 0})
        self.assertEqual(s80["sectionShapeEn"], "truncated_ellipse")
        self.assertEqual(s80["sectionShapeName"], "截口椭圆（上下直边鼓形）")
        self.assertTrue(s80["cutsTopCap"])
        self.assertTrue(s80["cutsBottomCap"])
        self.assertTrue(verify_scene_invariants("SOLID_SLICE", {"solid": "cylinder", "tiltAngleDeg": 80, "offsetNormalized": 0}, s80)["passed"])

        # Cylinder eccentric oblique hitting only one cap -> arch_ellipse
        s_arch = solve_solid_slice({"solid": "cylinder", "slicePreset": "oblique", "tiltAngleDeg": 45, "offsetNormalized": 0.55})
        self.assertEqual(s_arch["sectionShapeEn"], "arch_ellipse")
        self.assertNotEqual(s_arch["cutsTopCap"], s_arch["cutsBottomCap"])

        # Cylinder 90° -> rectangle
        s90 = solve_solid_slice({"solid": "cylinder", "slicePreset": "vertical_axis", "tiltAngleDeg": 90, "offsetNormalized": 0})
        self.assertEqual(s90["sectionShapeEn"], "rectangle")

        # Cube 0° -> square; Cube 80° -> rectangle (NOT square!)
        c0 = solve_solid_slice({"solid": "cube", "slicePreset": "horizontal", "tiltAngleDeg": 0, "offsetNormalized": 0})
        self.assertEqual(c0["sectionShapeEn"], "square")
        c80 = solve_solid_slice({"solid": "cube", "slicePreset": "oblique", "tiltAngleDeg": 80, "offsetNormalized": 0})
        self.assertEqual(c80["sectionShapeEn"], "rectangle")
        self.assertEqual(c80["sectionShapeName"], "长方形")

    def test_06_scene_invariants_verifier_catches_tampered_solutions(self) -> None:
        # 1) Tampered GridFold overlap count violating shaded cell conservation
        gf_params = {
            "rows": 2,
            "cols": 4,
            "foldOrientation": "vertical",
            "foldIndex": 2,
            "foldDirection": "high_to_low",
            "shadedCells": [{"row": 0, "col": 1}, {"row": 0, "col": 2}],
        }
        gf_sol = solve_grid_fold(gf_params)
        gf_bad = copy.deepcopy(gf_sol)
        gf_bad["overlapCells"] = []  # Breaks 2*overlap + mismatch == total_shaded
        self.assertFalse(verify_scene_invariants("GRID_FOLD_2D3D", gf_params, gf_bad)["passed"])

        # 2) Tampered LinearMotion meeting coordinate mismatch
        lm_params = {
            "mode": "meet",
            "totalDistanceM": 300,
            "actorAName": "甲",
            "actorBName": "乙",
            "speedAMPerMin": 60,
            "speedBMPerMin": 40,
            "unitLabel": "米",
            "timeUnitLabel": "分",
        }
        lm_sol = solve_linear_motion(lm_params)
        lm_bad = copy.deepcopy(lm_sol)
        lm_bad["eventPositionM"] = 250  # Contradicts 60 * 3 = 180m
        self.assertFalse(verify_scene_invariants("LINEAR_MOTION", lm_params, lm_bad)["passed"])

        # 3) Tampered CubeNet oppositeMap claiming non-opposite faces
        cn_params = _coords_to_cube_params("1-4-1", CANONICAL_11_CUBE_NETS["1-4-1_E"], root_id=3)
        cn_sol = solve_cube_net(cn_params)
        cn_bad = copy.deepcopy(cn_sol)
        cn_bad["oppositeMap"][1] = 2
        cn_bad["oppositeMap"][2] = 1
        self.assertFalse(verify_scene_invariants("CUBE_NET_FOLD", cn_params, cn_bad)["passed"])

        # 4) Tampered SolidSlice calling 80° cap-cut cylinder a full 'ellipse'
        ss_params = {"solid": "cylinder", "tiltAngleDeg": 80, "offsetNormalized": 0}
        ss_sol = solve_solid_slice(ss_params)
        ss_bad = copy.deepcopy(ss_sol)
        ss_bad["sectionShapeEn"] = "ellipse"
        self.assertFalse(verify_scene_invariants("SOLID_SLICE", ss_params, ss_bad)["passed"])

    # ========================================================================
    # 2. Dual VLM Adapter, Answer-Stripping & Fallback Tests
    # ========================================================================

    def test_07_vlm_adapter_dual_provider_retry_fallback_and_answer_stripping(self) -> None:
        calls: List[str] = []

        def fake_transport(url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float) -> Dict[str, Any]:
            calls.append(url)
            if "dashscope.aliyuncs.com" in url:
                raise TimeoutError("Simulated Bailian primary timeout")
            # Volcengine Ark fallback succeeds, even attempting to sneak in forbidden answer fields
            return {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "problem_family": "LINEAR_MOTION",
                                    "confidence": 0.95,
                                    "answer": "3分钟相遇",
                                    "eventTimeMin": 999,
                                    "params": {
                                        "mode": "meet",
                                        "totalDistanceM": 300,
                                        "actorAName": "甲",
                                        "actorBName": "乙",
                                        "speedAMPerMin": 60,
                                        "speedBMPerMin": 40,
                                        "unitLabel": "米",
                                        "timeUnitLabel": "分",
                                        "solution": "hallucinated",
                                    },
                                }
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 1512, "completion_tokens": 244},
            }

        adapter = DualVLMAdapter(
            dashscope_api_key="sk-secret-bailian-test-only",
            ark_api_key="ark-secret-volc-test-only",
            http_transport=fake_transport,
        )
        # Keys must never appear in key_status
        status_json = json.dumps(adapter.key_status())
        self.assertNotIn("sk-secret", status_json)
        self.assertNotIn("ark-secret", status_json)

        res = adapter.extract_conditions(image_base64_or_url="ZmFrZV9pbWFnZQ==")
        # 2 attempts on Bailian (initial + 1 retry) + 1 fallback call on Volcengine = 3 calls
        self.assertEqual(len(calls), 3)
        self.assertEqual(res.provider, "volc_doubao_vision")
        self.assertTrue(res.is_fallback)
        self.assertEqual(res.input_tokens, 1512)
        self.assertEqual(res.output_tokens, 244)
        # Forbidden answer fields MUST be stripped
        self.assertIn("answer", res.stripped_forbidden_keys)
        self.assertIn("eventTimeMin", res.stripped_forbidden_keys)
        self.assertIn("params.solution", res.stripped_forbidden_keys)
        self.assertNotIn("solution", res.params)

        snap = adapter.telemetry.snapshot()
        self.assertEqual(snap["fallback_calls"], 1)
        self.assertEqual(snap["by_provider"]["bailian_qwen_vl"]["errors"], 2)

    # ========================================================================
    # 3. 3-Tier Scan Router, Safety Fuses & Operational Controls Tests
    # ========================================================================

    def test_08_tier1_sha256_and_phash_exact_hit_under_50ms_zero_tokens(self) -> None:
        gw = PopbookGatewayService()

        # Case A: Real BSDB textbook slice image SHA-256 exact hit
        slice_file = Path(__file__).resolve().parent.parent / "public/textbook_slices/bsdb_3b_p22_fold_cut.png"
        if slice_file.is_file():
            b64_img = base64.b64encode(slice_file.read_bytes()).decode("ascii")
        else:
            b64_img = base64.b64encode(b"CANONICAL_IMG::bsdb_3b_p22_fold_cut").decode("ascii")

        code, data = gw.handle_scan_solve({"client_id": "c1", "client_seq_id": 1, "image_base64": b64_img})
        self.assertEqual(code, 200)
        self.assertEqual(data["route_path"], "EXACT_HIT")
        self.assertEqual(data["matched_canonical_id"], "bsdb_3b_p22_fold_cut")
        self.assertEqual(data["telemetry"]["input_tokens"], 0)
        self.assertEqual(data["telemetry"]["output_tokens"], 0)
        self.assertFalse(data["telemetry"]["vlm_called"])
        self.assertLess(data["telemetry"]["latency_ms"], 50.0)

        # Case B: Perceptual 64-bit dHash hit with global brightness shift (+20)
        canon_grid = gw.canonical_items["bsdb_5b_p71_meet_840"]["sample_pixels_8x9"]
        brightened_grid = [[val + 20.0 for val in row] for row in canon_grid]
        code2, data2 = gw.handle_scan_solve(
            {"client_id": "c1", "client_seq_id": 2, "image_pixels_8x9": brightened_grid}
        )
        self.assertEqual(code2, 200)
        self.assertEqual(data2["route_path"], "EXACT_HIT")
        self.assertTrue(data2["hit_method"].startswith("PHASH_HAMMING_"))
        self.assertEqual(data2["matched_canonical_id"], "bsdb_5b_p71_meet_840")
        self.assertEqual(data2["telemetry"]["input_tokens"], 0)
        self.assertLess(data2["telemetry"]["latency_ms"], 50.0)

    def test_09_low_confidence_micro_confirm_and_zero_vlm_confirm_solve(self) -> None:
        gw = PopbookGatewayService()
        # Step 1: Blurry crease scan (< 0.85 confidence) -> returns NEED_CONFIRM with bbox & question
        code, scan_resp = gw.handle_scan_solve(
            {
                "client_id": "kid_01",
                "client_seq_id": 10,
                "image_base64": base64.b64encode(b"new_homework_photo_blurry").decode("ascii"),
                "stem_text": "照片折线不清楚：一张 2 行 4 列方格纸，沿虚线对折",
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(scan_resp["route_path"], "NEED_CONFIRM")
        self.assertLess(scan_resp["confidence"], 0.85)
        self.assertIsNone(scan_resp["solution"])
        uncertain = scan_resp["uncertain_field"]
        self.assertEqual(uncertain["field"], "foldIndex")
        self.assertEqual(len(uncertain["bbox"]), 4)
        self.assertIn("折线", uncertain["question"])

        stub_calls_before = gw.vlm_adapter.telemetry.stub_calls

        # Step 2: Child taps 1-second micro-confirmation -> deterministic solve in ms, ZERO VLM call!
        code_c, confirm_resp = gw.handle_scan_confirm(
            {
                "session_id": scan_resp["session_id"],
                "field": "foldIndex",
                "value": 2,
                "client_id": "kid_01",
                "client_seq_id": 11,
            }
        )
        self.assertEqual(code_c, 200)
        self.assertEqual(confirm_resp["route_path"], "CONFIRMED_SOLVED")
        self.assertFalse(confirm_resp["telemetry"]["vlm_called"])
        self.assertEqual(confirm_resp["telemetry"]["input_tokens"], 0)
        self.assertEqual(confirm_resp["telemetry"]["output_tokens"], 0)
        self.assertEqual(gw.vlm_adapter.telemetry.stub_calls, stub_calls_before)
        self.assertIsNotNone(confirm_resp["solution"])
        self.assertTrue(confirm_resp["invariants"]["passed"])

    def test_10_out_of_scope_100_percent_fuse_and_bsdb_course_recommendation(self) -> None:
        gw = PopbookGatewayService()
        oos_samples = [
            {"stem_text": "把一张正方形方格纸沿对角线45°斜折，求重合面积", "expected_course": "bsdb_3b_p22_fold_cut"},
            {"stem_text": "将长方形纸连续对折两次后再剪一刀", "expected_course": "bsdb_3b_p22_fold_cut"},
            {"stem_text": "甲先出发5分钟后乙才出发，中途休息变速折返", "expected_course": "bsdb_5b_p71_meet_840"},
            {"stem_text": "把一个圆锥沿斜截面切开是什么图形", "expected_course": "bsdb_4a_p79_solid_slice"},
            {
                "mock_vlm_payload": {
                    "problem_family": "GRID_FOLD_2D3D",
                    "confidence": 0.96,
                    "params": {"rows": 4, "cols": 4, "foldOrientation": "diagonal", "foldIndex": 2, "shadedCells": []},
                },
                "expected_course": "bsdb_3b_p22_fold_cut",
            },
        ]
        for idx, sample in enumerate(oos_samples, start=1):
            req = {"client_id": "oos_tester", "client_seq_id": idx, **sample}
            code, resp = gw.handle_scan_solve(req)
            self.assertEqual(code, 200)
            self.assertEqual(resp["route_path"], "OUT_OF_SCOPE", f"Sample {idx} failed to fuse!")
            self.assertIsNone(resp["solution"], "Out-of-scope MUST have 0% false answer rate!")
            rec = resp["recommended_course"]
            self.assertEqual(rec["canonical_item_id"], sample["expected_course"])
            self.assertEqual(rec["textbook_meta"]["publisher"], "北师大版")
            self.assertEqual(rec["entry_label"], "相关知识课")

    def test_11_invariant_failure_pre_dispatch_circuit_breaker(self) -> None:
        gw = PopbookGatewayService()
        # VLM extracts an impossible crease index (foldIndex=7 on a 4-col sheet)
        code, resp = gw.handle_scan_solve(
            {
                "client_id": "inv_client",
                "client_seq_id": 1,
                "mock_vlm_payload": {
                    "problem_family": "GRID_FOLD_2D3D",
                    "confidence": 0.95,
                    "params": {
                        "rows": 2,
                        "cols": 4,
                        "foldOrientation": "vertical",
                        "foldIndex": 7,
                        "foldDirection": "high_to_low",
                        "shadedCells": [{"row": 0, "col": 1}],
                    },
                },
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(resp["route_path"], "INVARIANT_FUSED")
        self.assertIsNone(resp["solution"])
        self.assertFalse(resp["invariants"]["passed"])
        self.assertIn("recommended_course", resp)

    def test_12_stale_client_seq_id_guard_prevents_old_overwriting_new(self) -> None:
        gw = PopbookGatewayService()
        # Newer scan seq=5 arrives first
        _, r5 = gw.handle_scan_solve(
            {"client_id": "tablet_A", "client_seq_id": 5, "stem_text": "两人相距 300 米，甲 60米/分，乙 40米/分，相向出发"}
        )
        self.assertEqual(r5["route_path"], "VLM_SOLVED")

        # Delayed stale scan seq=4 arrives afterwards -> MUST be discarded!
        _, r4 = gw.handle_scan_solve(
            {"client_id": "tablet_A", "client_seq_id": 4, "stem_text": "2行4列方格沿第2列和第3列折线对折"}
        )
        self.assertEqual(r4["route_path"], "STALE_DISCARDED")
        self.assertTrue(r4["discarded"])
        self.assertIsNone(r4["solution"])
        self.assertEqual(r4["latest_client_seq_id"], 5)

        # Independent client "tablet_B" with seq=1 still succeeds normally
        _, rb1 = gw.handle_scan_solve(
            {"client_id": "tablet_B", "client_seq_id": 1, "stem_text": "圆柱沿 35° 斜切截面"}
        )
        self.assertEqual(rb1["route_path"], "VLM_SOLVED")

    def test_13_engine_flags_granular_pause_and_rollback_switch(self) -> None:
        gw = PopbookGatewayService()
        # Pause GRID_FOLD_2D3D only
        code_f, flag_resp = gw.update_engine_flags(
            {
                "engine_type": "GRID_FOLD_2D3D",
                "is_enabled": False,
                "bundle_version": "0.9.9-rollback",
                "reason": "盲测回归期间临时暂停折纸拍题入口",
            }
        )
        self.assertEqual(code_f, 200)
        self.assertFalse(flag_resp["engines"]["GRID_FOLD_2D3D"]["is_enabled"])
        self.assertTrue(flag_resp["engines"]["LINEAR_MOTION"]["is_enabled"])

        # GRID_FOLD_2D3D scan is gracefully paused and routed to BSDB course
        _, paused_resp = gw.handle_scan_solve(
            {"client_id": "u1", "client_seq_id": 1, "stem_text": "一张 2 行 4 列方格纸沿第 2 列和第 3 列折线对折"}
        )
        self.assertEqual(paused_resp["route_path"], "ENGINE_PAUSED")
        self.assertIsNone(paused_resp["solution"])
        self.assertEqual(paused_resp["recommended_course"]["canonical_item_id"], "bsdb_3b_p22_fold_cut")

        # LINEAR_MOTION remains unaffected and solves normally
        _, motion_resp = gw.handle_scan_solve(
            {"client_id": "u1", "client_seq_id": 2, "stem_text": "两人相距 300 米，60米/分和 40米/分相向而行"}
        )
        self.assertEqual(motion_resp["route_path"], "VLM_SOLVED")
        self.assertEqual(motion_resp["solution"]["eventTimeMin"], 3)

        # Re-enable GRID_FOLD_2D3D
        gw.update_engine_flags({"engine_type": "GRID_FOLD_2D3D", "is_enabled": True, "bundle_version": "1.0.1"})
        _, resumed_resp = gw.handle_scan_solve(
            {"client_id": "u1", "client_seq_id": 3, "stem_text": "一张 2 行 4 列方格纸沿第 2 列和第 3 列折线对折"}
        )
        self.assertEqual(resumed_resp["route_path"], "VLM_SOLVED")
        self.assertEqual(len(gw.engine_flag_audit_log), 2)

    def test_14_feedback_collection_and_expired_scan_session_physical_isolation(self) -> None:
        gw = PopbookGatewayService(session_ttl_sec=60)
        initial_canonical_snapshot = copy.deepcopy(gw.canonical_items)

        _, s_resp = gw.handle_scan_solve(
            {
                "client_id": "fam_01",
                "client_seq_id": 1,
                "image_base64": base64.b64encode(b"raw_child_homework_photo_bytes").decode("ascii"),
                "stem_text": "两人相距 300 米，60米/分和 40米/分相向而行",
            }
        )
        sid = s_resp["session_id"]
        self.assertEqual(len(gw.scan_sessions), 1)
        self.assertEqual(len(gw.temp_crop_store), 1)

        # Submit single-problem error feedback (without guardian QA auth)
        code_fb, fb_resp = gw.handle_feedback(
            {
                "session_id": sid,
                "issue_type": "ocr_unit_mismatch",
                "comment": "原题速度单位是千米/时，识别成了米/分",
                "guardian_authorized_for_qa": False,
            }
        )
        self.assertEqual(code_fb, 200)
        self.assertTrue(fb_resp["isolated_from_shared_bank"])
        self.assertEqual(fb_resp["qa_review_queue_status"], "ISOLATED_SHORT_TERM_ONLY")

        # Shared canonical bank MUST be 100% unchanged
        self.assertEqual(gw.canonical_items, initial_canonical_snapshot)

        # Advance virtual clock past 60s TTL -> cleanup purges both session and temp raw crop
        cleanup_res = gw.cleanup_expired_sessions(now_ts=time.time() + 120.0)
        self.assertEqual(cleanup_res["purged_session_count"], 1)
        self.assertEqual(cleanup_res["purged_crop_count"], 1)
        self.assertEqual(cleanup_res["remaining_sessions_count"], 0)
        self.assertEqual(cleanup_res["remaining_crops_count"], 0)
        self.assertEqual(cleanup_res["canonical_bank_intact_count"], len(initial_canonical_snapshot))

    def test_15_live_http_server_and_wsgi_end_to_end_roundtrip(self) -> None:
        gw = PopbookGatewayService()

        # Verify WSGI callable directly
        wsgi = create_wsgi_app(gw)
        captured_status: List[str] = []
        body_chunks = wsgi(
            {"REQUEST_METHOD": "GET", "PATH_INFO": "/api/v1/health"},
            lambda status, headers: captured_status.append(status),
        )
        self.assertTrue(captured_status[0].startswith("200"))
        wsgi_health = json.loads(b"".join(body_chunks).decode("utf-8"))
        self.assertEqual(wsgi_health["status"], "ok")

        # Verify live ThreadingHTTPServer over ephemeral TCP socket (127.0.0.1:0)
        httpd = create_http_server("127.0.0.1", 0, gateway=gw)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        base_url = f"http://127.0.0.1:{port}"
        try:
            # 1. GET /api/v1/health
            with urllib.request.urlopen(f"{base_url}/api/v1/health", timeout=3.0) as r:
                health = json.loads(r.read().decode("utf-8"))
                self.assertEqual(health["status"], "ok")
                self.assertEqual(health["canonical_bank_count"], 10)
                self.assertEqual(health["indexed_slices_count"], 8)

            # 2. GET /api/v1/admin/engine-flags
            with urllib.request.urlopen(f"{base_url}/api/v1/admin/engine-flags", timeout=3.0) as r:
                flags = json.loads(r.read().decode("utf-8"))
                self.assertIn("SOLID_SLICE", flags["engines"])

            # 3. POST /api/v1/scan/solve -> NEED_CONFIRM -> POST /api/v1/scan/confirm -> POST /api/v1/feedback
            solve_req = urllib.request.Request(
                f"{base_url}/api/v1/scan/solve",
                data=json.dumps(
                    {
                        "client_id": "http_e2e",
                        "client_seq_id": 1,
                        "stem_text": "模糊图片：2行4列方格对折",
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(solve_req, timeout=3.0) as r:
                s_data = json.loads(r.read().decode("utf-8"))
                self.assertEqual(s_data["route_path"], "NEED_CONFIRM")

            confirm_req = urllib.request.Request(
                f"{base_url}/api/v1/scan/confirm",
                data=json.dumps(
                    {
                        "session_id": s_data["session_id"],
                        "field": "foldIndex",
                        "value": 2,
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(confirm_req, timeout=3.0) as r:
                c_data = json.loads(r.read().decode("utf-8"))
                self.assertEqual(c_data["route_path"], "CONFIRMED_SOLVED")
                self.assertEqual(c_data["telemetry"]["input_tokens"], 0)

            fb_req = urllib.request.Request(
                f"{base_url}/api/v1/feedback",
                data=json.dumps(
                    {
                        "session_id": s_data["session_id"],
                        "issue_type": "ui_suggestion",
                        "comment": "讲解很清楚",
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(fb_req, timeout=3.0) as r:
                f_data = json.loads(r.read().decode("utf-8"))
                self.assertEqual(f_data["status"], "OK")
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_16_cross_language_ts_python_exact_json_parity(self) -> None:
        """Executes frontend TS `src/core/solvers.ts` via Node+esbuild (read-only) and verifies 100% JSON parity."""
        import shutil
        import subprocess

        if shutil.which("node") is None:
            self.skipTest("node binary not available in PATH")

        project_root = Path(__file__).resolve().parent.parent
        node_script = """
        const esbuild = require("esbuild");
        const res = esbuild.buildSync({
          entryPoints: ["src/core/solvers.ts"],
          bundle: true, platform: "node", format: "cjs", write: false,
        });
        const mod = { exports: {} };
        new Function("exports", "require", "module", res.outputFiles[0].text)(mod.exports, require, mod);
        const s = mod.exports;
        console.log(JSON.stringify({
          gf: s.solveGridFold({ rows: 2, cols: 4, foldOrientation: "vertical", foldIndex: 2, foldDirection: "high_to_low", shadedCells: [{row:0,col:1},{row:0,col:3},{row:1,col:0},{row:1,col:1},{row:1,col:2},{row:1,col:3}] }),
          lm: s.solveLinearMotion({ mode: "meet", totalDistanceM: 840, actorAName: "淘气", actorBName: "笑笑", speedAMPerMin: 70, speedBMPerMin: 50, unitLabel: "m", timeUnitLabel: "分", landmarks: [{name:"邮局",positionM:490}] }),
          cn: s.solveCubeNet({ presetName: "p14", rootFaceId: 3, questionFaceIds: [1,2,3], faces: [{id:4,row:0,col:2,label:"4"},{id:1,row:1,col:0,label:"1"},{id:3,row:1,col:1,label:"3"},{id:5,row:1,col:2,label:"5"},{id:6,row:1,col:3,label:"6"},{id:2,row:2,col:1,label:"2"}] }),
          ss: s.solveSolidSlice({ solid: "cylinder", slicePreset: "oblique", tiltAngleDeg: 80, offsetNormalized: 0 }),
        }));
        """
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=str(project_root),
            capture_output=True,
            text=True,
            check=True,
        )
        ts_out = json.loads(proc.stdout)

        py_gf = solve_grid_fold(
            {
                "rows": 2,
                "cols": 4,
                "foldOrientation": "vertical",
                "foldIndex": 2,
                "foldDirection": "high_to_low",
                "shadedCells": [
                    {"row": 0, "col": 1},
                    {"row": 0, "col": 3},
                    {"row": 1, "col": 0},
                    {"row": 1, "col": 1},
                    {"row": 1, "col": 2},
                    {"row": 1, "col": 3},
                ],
            }
        )
        py_lm = solve_linear_motion(
            {
                "mode": "meet",
                "totalDistanceM": 840,
                "actorAName": "淘气",
                "actorBName": "笑笑",
                "speedAMPerMin": 70,
                "speedBMPerMin": 50,
                "unitLabel": "m",
                "timeUnitLabel": "分",
                "landmarks": [{"name": "邮局", "positionM": 490}],
            }
        )
        py_cn = json.loads(
            json.dumps(
                solve_cube_net(
                    {
                        "presetName": "p14",
                        "rootFaceId": 3,
                        "questionFaceIds": [1, 2, 3],
                        "faces": [
                            {"id": 4, "row": 0, "col": 2, "label": "4"},
                            {"id": 1, "row": 1, "col": 0, "label": "1"},
                            {"id": 3, "row": 1, "col": 1, "label": "3"},
                            {"id": 5, "row": 1, "col": 2, "label": "5"},
                            {"id": 6, "row": 1, "col": 3, "label": "6"},
                            {"id": 2, "row": 2, "col": 1, "label": "2"},
                        ],
                    }
                )
            )
        )
        py_ss = solve_solid_slice({"solid": "cylinder", "slicePreset": "oblique", "tiltAngleDeg": 80, "offsetNormalized": 0})

        self.assertEqual(ts_out["gf"], py_gf)
        self.assertEqual(ts_out["lm"], py_lm)
        self.assertEqual(ts_out["cn"], py_cn)
        for (tu, tz), (pu, pz) in zip(ts_out["ss"].pop("outline2D"), py_ss.pop("outline2D")):
            self.assertAlmostEqual(tu, pu, places=10)
            self.assertAlmostEqual(tz, pz, places=10)
        self.assertEqual(ts_out["ss"], py_ss)

    # ========================================================================
    # 4. Plan A Production Neural TTS Sanitizer, Disk LRU Cache & HTTP Endpoint
    # ========================================================================

    def test_17_to_spoken_text_py_math_symbols_units_and_equations(self) -> None:
        # 1) Brackets 【】 stripped cleanly, crease separator ｜, percentage %, degree °
        s_grid = to_spoken_text_py(
            "✅【当前纸面实时解答】折线在第 2｜3 列之间，抬起 90°，两侧 100% 完全重合！"
        )
        for forbidden in ("✅", "【", "】", "｜", "|", "°", "%"):
            self.assertNotIn(forbidden, s_grid)
        self.assertEqual(s_grid, "折线在第 2 列和第 3 列之间，抬起 90 度，两侧 百分之 100 完全重合！")

        # 2) Cube net opposite equivalence ⇔, page marker P14, net topology 1-4-1型 (must NOT say 减!)
        s_cube = to_spoken_text_py(
            "【课本P14真题 (1-4-1型) · 解答】课本P14真题（1-4-1型）：1号面 ⇔ 5号面，2⇔4，3⇔6（共 1～6 号面）。"
        )
        for forbidden in ("【", "】", "⇔", "～"):
            self.assertNotIn(forbidden, s_cube)
        self.assertNotIn("减", s_cube)
        self.assertIn("课本第 14 页真题", s_cube)
        self.assertIn("1 号面和 5 号面相对", s_cube)
        self.assertIn("2 号和 4 号相对", s_cube)
        self.assertIn("1 到 6 号面", s_cube)
        self.assertIn("1 4 1 型", to_spoken_text_py("1-4-1型展开图"))

        # 3) Speeds (70m/分, 630千米/时), distances (840m), algebraic equations & implication ⇒
        s_motion = to_spoken_text_py(
            "淘气步行速度为 70m/分，总路程 840m：80x - 60x = 840 ⇒ 20x = 840 ⇒ x = 42（分），距起点 70 × 7 = 490（m）恰好在「邮局」处。"
        )
        for forbidden in ("m/分", "840m", " - ", "=", "⇒", "×", "「", "」"):
            self.assertNotIn(forbidden, s_motion)
        self.assertIn("每分钟 70 米", s_motion)
        self.assertIn("840 米", s_motion)
        self.assertIn("80 x 减 60 x 等于 840", s_motion)
        self.assertIn("所以 20 x 等于 840", s_motion)
        self.assertIn("42 分", s_motion)
        self.assertIn("70 乘 7 等于 490 米", s_motion)
        self.assertIn("邮局", s_motion)

        # Unicode minus (U+2212) and ASCII hyphen produce the exact same normalized spoken text & are idempotent
        self.assertEqual(
            to_spoken_text_py("80x - 60x = 840"),
            to_spoken_text_py("80x − 60x = 840"),
        )
        self.assertEqual(to_spoken_text_py(s_motion), s_motion)

        # 4) Division with parenthesized sum, negative result, arrows →, circled indices ①②③
        s_div = to_spoken_text_py("300 ÷ (60 + 40) = 3，速度差 = 50 − 60 = -10")
        self.assertIn("300 除以，60 加 40 的和，等于 3", s_div)
        self.assertIn("负 10", s_div)

        s_slice = to_spoken_text_py("选③（图③）：① 横切截面是圆形；② 竖切截面是长方形；第 4 列→落到第 1 列。")
        for forbidden in ("①", "②", "③", "→"):
            self.assertNotIn(forbidden, s_slice)
        self.assertIn("选 3", s_slice)
        self.assertIn("图 3", s_slice)
        self.assertIn("第一，横切", s_slice)
        self.assertIn("第二，竖切", s_slice)

        # Voice & rate helpers validation
        self.assertEqual(resolve_voice_id("xiaoxiao"), "zh-CN-XiaoxiaoNeural")
        self.assertEqual(resolve_voice_id("yunxi"), "zh-CN-YunxiNeural")
        with self.assertRaises(ValueError):
            resolve_voice_id("nonexistent_voice")
        self.assertEqual(normalize_tts_rate(1.25), "+25%")
        self.assertEqual(normalize_tts_rate("0.75"), "-25%")

    def test_18_tts_service_disk_and_memory_lru_cache_zero_duplicate_synthesis_under_5ms(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            synth_invocations: List[Tuple[str, str, str]] = []
            inv_lock = threading.Lock()

            def fake_edge_synth(spoken: str, voice_id: str, rate: str) -> bytes:
                # Simulate 15ms network synthesis delay so concurrent threads overlap
                time.sleep(0.015)
                with inv_lock:
                    synth_invocations.append((spoken, voice_id, rate))
                return build_silent_mp3_bytes(spoken, voice_id)

            svc = SynthesizeTTSService(
                cache_dir=Path(tmpdir),
                provider_mode="edge_tts",
                max_disk_entries=8,
                max_memory_entries=4,
                allow_stub_fallback=False,
                edge_synthesizer=fake_edge_synth,
                dashscope_api_key="",
                doubao_tts_api_key="",
            )

            # 1) Initial miss -> synthesizes once and persists `.mp3` to disk
            r1 = svc.synthesize("80x - 60x = 840", voice="xiaoxiao")
            self.assertFalse(r1.cache_hit)
            self.assertEqual(r1.voice_id, "zh-CN-XiaoxiaoNeural")
            self.assertEqual(r1.provider, "edge_tts")
            self.assertEqual(len(synth_invocations), 1)
            self.assertTrue(Path(r1.cache_path or "").is_file())
            self.assertTrue(r1.audio_bytes.startswith(b"ID3"))

            # 2) Equivalent math expression (`−` vs `-`) hits hot memory LRU in < 5ms with ZERO new synthesis
            r2 = svc.synthesize("80x − 60x = 840", voice="xiaoxiao")
            self.assertTrue(r2.cache_hit)
            self.assertEqual(r2.cache_layer, "memory_lru")
            self.assertLess(r2.latency_ms, 5.0)
            self.assertEqual(r2.audio_bytes, r1.audio_bytes)
            self.assertEqual(len(synth_invocations), 1)

            # 3) Cold memory / warm `.tts_cache/` disk hit (simulating process restart) -> < 5ms, ZERO synthesis!
            svc.clear_memory_cache()
            r3 = svc.synthesize("80x - 60x = 840", voice="xiaoxiao")
            self.assertTrue(r3.cache_hit)
            self.assertEqual(r3.cache_layer, "disk_lru")
            self.assertLess(r3.latency_ms, 5.0)
            self.assertEqual(r3.audio_bytes, r1.audio_bytes)
            self.assertEqual(len(synth_invocations), 1)

            # 4) Concurrent stampede on a brand-new phrase: 8 threads -> single-flight synthesizes ONLY ONCE!
            stampede_results: List[Any] = []

            def _worker() -> None:
                res = svc.synthesize("【并发测试】淘气速度 70m/分，第 7 分相遇！", voice="yunxi")
                with inv_lock:
                    stampede_results.append(res)

            threads = [threading.Thread(target=_worker) for _ in range(8)]
            for t in threads:
                t.start()
            for t in threads:
                t.join()

            self.assertEqual(len(stampede_results), 8)
            self.assertEqual(len(synth_invocations), 2)  # Only +1 synthesis across all 8 concurrent threads!
            self.assertEqual(synth_invocations[-1][1], "zh-CN-YunxiNeural")
            hits_in_stampede = sum(1 for r in stampede_results if r.cache_hit)
            self.assertEqual(hits_in_stampede, 7)

            # 5) Disk LRU eviction keeps `.mp3` count bounded by `max_disk_entries=8`
            for idx in range(12):
                svc.synthesize(f"第 {idx + 1} 步讲解语音缓存淘汰验证", voice="xiaoxiao")
            mp3_files_on_disk = list(Path(tmpdir).glob("*.mp3"))
            self.assertLessEqual(len(mp3_files_on_disk), 8)

    def test_19_tts_extension_hooks_cosyvoice_doubao_and_offline_stub(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            # 1) Aliyun Bailian CosyVoice extension hook
            cosy_calls: List[str] = []
            svc_cosy = SynthesizeTTSService(
                cache_dir=Path(tmpdir) / "cosy",
                provider_mode="bailian_cosyvoice",
                allow_stub_fallback=False,
                cosyvoice_hook=lambda text, vid, rate: (cosy_calls.append(f"{vid}:{text}") or b"ID3_COSY_MP3"),
            )
            res_cosy = svc_cosy.synthesize("1号面 ⇔ 5号面", voice="xiaoxiao")
            self.assertEqual(res_cosy.provider, "bailian_cosyvoice")
            self.assertEqual(res_cosy.audio_bytes, b"ID3_COSY_MP3")
            self.assertEqual(len(cosy_calls), 1)
            self.assertIn("1 号面和 5 号面相对", cosy_calls[0])

            # 2) Volcengine Doubao TTS extension hook
            doubao_calls: List[str] = []
            svc_doubao = SynthesizeTTSService(
                cache_dir=Path(tmpdir) / "doubao",
                provider_mode="volc_doubao_tts",
                allow_stub_fallback=False,
                doubao_tts_hook=lambda text, vid, rate: (doubao_calls.append(f"{vid}:{text}") or b"ID3_DOUBAO_MP3"),
            )
            res_doubao = svc_doubao.synthesize("70m/分", voice="yunxi")
            self.assertEqual(res_doubao.provider, "volc_doubao_tts")
            self.assertEqual(res_doubao.audio_bytes, b"ID3_DOUBAO_MP3")
            self.assertTrue(doubao_calls[0].startswith("zh-CN-YunxiNeural:每分钟 70 米"))

            # 3) Offline deterministic MP3 stub mode
            svc_stub = SynthesizeTTSService(
                cache_dir=Path(tmpdir) / "stub",
                provider_mode="stub",
            )
            res_stub = svc_stub.synthesize("离线桩模式生成合规MP3音频帧", voice="xiaoxiao")
            self.assertEqual(res_stub.provider, "offline_mp3_stub")
            self.assertTrue(res_stub.audio_bytes.startswith(b"ID3"))
            # Verify MPEG-1 Layer III sync word 0xFF 0xFB immediately follows 10-byte ID3v2 header
            self.assertEqual(res_stub.audio_bytes[10:12], b"\xff\xfb")

    def test_20_http_and_wsgi_tts_endpoint_headers_range_and_error_handling(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            synth_count = 0

            def mock_edge(spoken: str, voice_id: str, rate: str) -> bytes:
                nonlocal synth_count
                synth_count += 1
                return build_silent_mp3_bytes(spoken, voice_id)

            tts_svc = SynthesizeTTSService(
                cache_dir=Path(tmpdir),
                provider_mode="edge_tts",
                allow_stub_fallback=False,
                edge_synthesizer=mock_edge,
                dashscope_api_key="",
                doubao_tts_api_key="",
            )
            gw = PopbookGatewayService(tts_service=tts_svc)

            # A. Verify WSGI `/api/v1/tts` with separate `PATH_INFO` + `QUERY_STRING`
            wsgi = create_wsgi_app(gw)
            wsgi_status: List[str] = []
            wsgi_headers: Dict[str, str] = {}

            def _start_resp(status: str, headers: List[Tuple[str, str]]) -> None:
                wsgi_status.append(status)
                wsgi_headers.update(dict(headers))

            q_str = urllib.parse.urlencode({"text": "【WSGI测试】第 2｜3 列之间", "voice": "yunxi"})
            wsgi_body = b"".join(
                wsgi(
                    {"REQUEST_METHOD": "GET", "PATH_INFO": "/api/v1/tts", "QUERY_STRING": q_str},
                    _start_resp,
                )
            )
            self.assertTrue(wsgi_status[0].startswith("200"))
            self.assertEqual(wsgi_headers["Content-Type"], "audio/mpeg")
            self.assertIn("max-age=", wsgi_headers["Cache-Control"])
            self.assertEqual(wsgi_headers["X-TTS-Voice"], "zh-CN-YunxiNeural")
            self.assertEqual(wsgi_headers["X-TTS-Cache"], "MISS")
            self.assertGreater(len(wsgi_body), 100)
            self.assertEqual(synth_count, 1)

            # B. Verify Live ThreadingHTTPServer `GET /api/v1/tts` (MISS -> HIT, Range 206, 400 & 502 errors)
            httpd = create_http_server("127.0.0.1", 0, gateway=gw)
            port = httpd.server_address[1]
            thread = threading.Thread(target=httpd.serve_forever, daemon=True)
            thread.start()
            base_url = f"http://127.0.0.1:{port}"
            try:
                encoded_q = urllib.parse.urlencode(
                    {"text": "80x - 60x = 840 ⇒ x = 42（分）", "voice": "xiaoxiao"}
                )
                tts_url = f"{base_url}/api/v1/tts?{encoded_q}"

                # 1st HTTP GET -> 200 OK, audio/mpeg, X-TTS-Cache: MISS
                with urllib.request.urlopen(tts_url, timeout=3.0) as r1:
                    self.assertEqual(r1.status, 200)
                    self.assertEqual(r1.headers.get("Content-Type"), "audio/mpeg")
                    self.assertIn("public", r1.headers.get("Cache-Control", ""))
                    self.assertEqual(r1.headers.get("X-TTS-Cache"), "MISS")
                    self.assertEqual(r1.headers.get("X-TTS-Voice"), "zh-CN-XiaoxiaoNeural")
                    mp3_bytes_1 = r1.read()
                    self.assertTrue(mp3_bytes_1.startswith(b"ID3"))
                    self.assertEqual(synth_count, 2)

                # 2nd HTTP GET -> 200 OK, audio/mpeg, X-TTS-Cache: HIT, ZERO extra synthesis!
                t_hit = time.perf_counter()
                with urllib.request.urlopen(tts_url, timeout=3.0) as r2:
                    hit_ms = (time.perf_counter() - t_hit) * 1000.0
                    self.assertEqual(r2.status, 200)
                    self.assertEqual(r2.headers.get("Content-Type"), "audio/mpeg")
                    self.assertEqual(r2.headers.get("X-TTS-Cache"), "HIT")
                    self.assertEqual(r2.read(), mp3_bytes_1)
                    self.assertEqual(synth_count, 2)
                    self.assertLess(hit_ms, 50.0)

                # Compatibility alias `/api/tts` hits the exact same cache entry -> HIT!
                with urllib.request.urlopen(f"{base_url}/api/tts?{encoded_q}", timeout=3.0) as r_alias:
                    self.assertEqual(r_alias.status, 200)
                    self.assertEqual(r_alias.headers.get("Content-Type"), "audio/mpeg")
                    self.assertEqual(r_alias.headers.get("X-TTS-Cache"), "HIT")
                    self.assertEqual(r_alias.read(), mp3_bytes_1)
                    self.assertEqual(synth_count, 2)

                # 3rd HTTP GET with Range header -> 206 Partial Content
                range_req = urllib.request.Request(tts_url, headers={"Range": "bytes=0-99"}, method="GET")
                with urllib.request.urlopen(range_req, timeout=3.0) as r_range:
                    self.assertEqual(r_range.status, 206)
                    self.assertEqual(r_range.headers.get("Content-Type"), "audio/mpeg")
                    self.assertTrue(r_range.headers.get("Content-Range", "").startswith("bytes 0-99/"))
                    chunk = r_range.read()
                    self.assertEqual(len(chunk), 100)
                    self.assertEqual(chunk, mp3_bytes_1[:100])

                # 4th: Missing/blank text -> 400 Bad Request
                blank_q = urllib.parse.urlencode({"text": "   ", "voice": "xiaoxiao"})
                with self.assertRaises(urllib.error.HTTPError) as ctx_empty:
                    urllib.request.urlopen(f"{base_url}/api/v1/tts?{blank_q}", timeout=3.0)
                self.assertEqual(ctx_empty.exception.code, 400)
                ctx_empty.exception.close()

                # 5th: Empty after symbol sanitization (`【】`) -> 400 Bad Request
                bad_sym_q = urllib.parse.urlencode({"text": "【】", "voice": "xiaoxiao"})
                with self.assertRaises(urllib.error.HTTPError) as ctx_sym:
                    urllib.request.urlopen(f"{base_url}/api/v1/tts?{bad_sym_q}", timeout=3.0)
                self.assertEqual(ctx_sym.exception.code, 400)
                ctx_sym.exception.close()

                # 6th: Unsupported voice -> 400 Bad Request
                bad_voice_q = urllib.parse.urlencode({"text": "你好", "voice": "invalid_robot"})
                with self.assertRaises(urllib.error.HTTPError) as ctx_voice:
                    urllib.request.urlopen(f"{base_url}/api/v1/tts?{bad_voice_q}", timeout=3.0)
                self.assertEqual(ctx_voice.exception.code, 400)
                ctx_voice.exception.close()

                # 7th: Upstream synthesis failure when fallback is disabled -> 502 Bad Gateway
                failing_tts = SynthesizeTTSService(
                    cache_dir=Path(tmpdir) / "fail_cache",
                    provider_mode="edge_tts",
                    allow_stub_fallback=False,
                    edge_synthesizer=lambda *_: (_ for _ in ()).throw(RuntimeError("upstream down")),
                )
                gw.tts_service = failing_tts
                fail_q = urllib.parse.urlencode({"text": "测试上游故障返回502", "voice": "xiaoxiao"})
                with self.assertRaises(urllib.error.HTTPError) as ctx_502:
                    urllib.request.urlopen(f"{base_url}/api/v1/tts?{fail_q}", timeout=3.0)
                self.assertEqual(ctx_502.exception.code, 502)
                ctx_502.exception.close()
            finally:
                httpd.shutdown()
                httpd.server_close()

    def test_21_cross_language_spoken_text_ts_python_exact_parity(self) -> None:
        """Executes frontend TS `src/core/spokenText.ts` across ALL 6 BSDB problems & steps (read-only) and verifies 100% parity with `to_spoken_text_py`."""
        import shutil
        import subprocess

        project_root = Path(__file__).resolve().parent.parent
        spoken_ts = project_root / "src/core/spokenText.ts"
        if shutil.which("node") is None or not spoken_ts.is_file():
            self.skipTest("node binary or src/core/spokenText.ts not available")

        node_script = """
        const esbuild = require("esbuild");
        function loadTs(entry) {
          const res = esbuild.buildSync({
            entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false,
          });
          const mod = { exports: {} };
          new Function("exports", "require", "module", res.outputFiles[0].text)(mod.exports, require, mod);
          return mod.exports;
        }
        const { POPBOOK_LIBRARY } = loadTs("src/data/bsdb_library.ts");
        const { solveGridFold, solveLinearMotion, solveCubeNet, solveSolidSlice } = loadTs("src/core/solvers.ts");
        const { buildLiveNarration } = loadTs("src/core/narrator.ts");
        const { buildSolutionScript } = loadTs("src/core/solutionScript.ts");
        const { toSpokenText } = loadTs("src/core/spokenText.ts");

        const samples = [
          "【课本P14真题 (1-4-1型) · 解答】能围成正方体，三组相对面分别为：1号面 ⇔ 5号面。",
          "折线在第 2｜3 列之间",
          "70x + 50x = 840 ⇒ 120x = 840 ⇒ x = 7",
          "80x - 60x = 840",
          "80x − 60x = 840",
          "淘气（70m/分）比笑笑（80米/分）慢",
          "300 ÷ (60 + 40) = 3",
          "2×2 + 1 − 原列",
        ];
        for (const item of POPBOOK_LIBRARY) {
          const ctx = {
            gridParams: item.gridFold ?? null,
            gridSolution: item.gridFold ? solveGridFold(item.gridFold) : null,
            motionParams: item.linearMotion ?? null,
            motionSolution: item.linearMotion ? solveLinearMotion(item.linearMotion) : null,
            cubeParams: item.cubeNet ?? null,
            cubeSolution: item.cubeNet ? solveCubeNet(item.cubeNet) : null,
            sliceParams: item.solidSlice ?? null,
            sliceSolution: item.solidSlice ? solveSolidSlice(item.solidSlice) : null,
          };
          const nar = buildLiveNarration(item, ctx);
          const sc = buildSolutionScript(item, ctx);
          samples.push(item.stemText, nar.clueText, nar.fullAnswerText);
          for (const a of nar.acts) samples.push(a.subtitle);
          for (const st of sc.steps) {
            samples.push(st.text);
            if (st.formula) samples.push(st.formula);
          }
        }
        console.log(JSON.stringify(samples.map((raw) => ({ raw, ts: toSpokenText(raw) }))));
        """
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=str(project_root),
            capture_output=True,
            text=True,
            check=True,
        )
        pairs = json.loads(proc.stdout)
        self.assertGreater(len(pairs), 60)
        for entry in pairs:
            py_spoken = to_spoken_text_py(entry["raw"])
            self.assertEqual(
                py_spoken,
                entry["ts"],
                f"TS/Py spoken mismatch on raw={entry['raw']!r}:\n  PY={py_spoken!r}\n  TS={entry['ts']!r}",
            )
            # Idempotency check
            self.assertEqual(to_spoken_text_py(py_spoken), py_spoken)

    def test_22_live_edge_tts_neural_synthesis_and_disk_cache_roundtrip(self) -> None:
        """Verifies real `edge-tts` neural synthesis (or graceful stub fallback if offline) and < 5ms disk cache hit."""
        with tempfile.TemporaryDirectory() as tmpdir:
            svc = SynthesizeTTSService(
                cache_dir=Path(tmpdir),
                provider_mode="auto",
                allow_stub_fallback=True,
                dashscope_api_key="",
                doubao_tts_api_key="",
                edge_timeout_sec=8.0,
            )
            res1 = svc.synthesize("第 2｜3 列之间，两侧完全重合。", voice="xiaoxiao")
            self.assertFalse(res1.cache_hit)
            self.assertIn(res1.voice_id, ("longxiaochun_v3", "zh-CN-XiaoxiaoNeural", "zh_female_vv_uranus_bigtts"))
            self.assertGreater(len(res1.audio_bytes), 512)
            self.assertTrue(Path(res1.cache_path or "").is_file())

            # Evict memory cache and verify warm disk cache hit is < 5ms with zero re-synthesis
            svc.clear_memory_cache()
            res2 = svc.synthesize("第 2｜3 列之间，两侧完全重合。", voice="xiaoxiao")
            self.assertTrue(res2.cache_hit)
            self.assertEqual(res2.cache_layer, "disk_lru")
            self.assertLess(res2.latency_ms, 5.0)
            self.assertEqual(res2.audio_bytes, res1.audio_bytes)
            self.assertEqual(svc.synthesis_calls, 1)

    def test_22b_volc_seed_tts_2_streaming_protocol_context_texts_and_cache_isolation(self) -> None:
        """Verifies Seed-TTS 2.0 NDJSON base64 stream decoding, warm persona context_texts, and SHA-256 cache key isolation."""
        with tempfile.TemporaryDirectory() as tmpdir:
            captured_reqs: List[Tuple[str, Dict[str, str], Dict[str, Any]]] = []
            fake_mp3 = build_silent_mp3_bytes("温暖的小何姐姐讲题测试", "zh-CN-XiaoyiNeural")

            def fake_seed_transport(
                url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float
            ) -> str:
                captured_reqs.append((url, dict(headers), copy.deepcopy(payload)))
                half = len(fake_mp3) // 2
                line1 = json.dumps({"code": 0, "data": base64.b64encode(fake_mp3[:half]).decode("ascii")})
                line2 = json.dumps({"code": 0, "data": base64.b64encode(fake_mp3[half:]).decode("ascii")})
                line3 = json.dumps({"code": 20000000, "message": "ok", "data": None})
                return "\n".join([line1, line2, line3])

            svc = SynthesizeTTSService(
                cache_dir=Path(tmpdir),
                provider_mode="volc_seed_tts_2",
                allow_stub_fallback=False,
                dashscope_api_key="",
                doubao_tts_api_key="test-seed-key",
                doubao_tts_resource_id="seed-tts-2.0",
                seed_tts_transport=fake_seed_transport,
            )

            res = svc.synthesize("5 - 1 = 4（个）", voice="xiaohe")
            self.assertEqual(res.provider, "volc_seed_tts_2")
            self.assertEqual(res.voice_id, "zh_female_xiaohe_uranus_bigtts")
            self.assertEqual(res.audio_bytes, fake_mp3)
            self.assertEqual(len(captured_reqs), 1)

            url_called, hdrs_called, body_called = captured_reqs[0]
            self.assertEqual(url_called, "https://openspeech.bytedance.com/api/v3/tts/unidirectional")
            self.assertEqual(hdrs_called["X-Api-Resource-Id"], "seed-tts-2.0")
            self.assertEqual(body_called["req_params"]["speaker"], "zh_female_xiaohe_uranus_bigtts")
            self.assertEqual(body_called["req_params"]["audio_params"]["speech_rate"], -4)
            additions_parsed = json.loads(body_called["req_params"]["additions"])
            self.assertTrue(additions_parsed["disable_markdown_filter"])
            self.assertTrue(len(additions_parsed["context_texts"]) >= 1)
            self.assertIn("邻家大姐姐", additions_parsed["context_texts"][0])

            # Cache key must strictly isolate from legacy edge-tts cache key
            edge_key = SynthesizeTTSService.compute_cache_key(res.spoken_text, "zh-CN-XiaoxiaoNeural", "+0%")
            self.assertNotEqual(res.cache_key, edge_key)

            # Warm disk cache hit preserves X-TTS-Provider: volc_seed_tts_2 & X-TTS-Voice: speaker_id
            svc.clear_memory_cache()
            res_hit = svc.synthesize("5 - 1 = 4（个）", voice="xiaohe")
            self.assertTrue(res_hit.cache_hit)
            self.assertEqual(res_hit.cache_layer, "disk_lru")
            self.assertEqual(res_hit.provider, "volc_seed_tts_2")
            self.assertEqual(res_hit.voice_id, "zh_female_xiaohe_uranus_bigtts")
            self.assertEqual(len(captured_reqs), 1)

    def test_22d_bailian_qwen3_tts_flash_lifelike_personas_wav_and_cosyvoice_fallback(self) -> None:
        """Verifies Qwen3-TTS-Flash Priority #0 (Cherry/Serena/Ethan), natural spacing cleanup, audio/wav Content-Type & CosyVoice fallback."""
        from unittest import mock
        from server.tts_service import (
            QWEN3_TTS_DEFAULT_ENDPOINT,
            QWEN3_TTS_DEFAULT_MODEL,
            detect_audio_content_type,
            polish_natural_chinese_tts_text,
            resolve_qwen3_tts_voice,
        )

        self.assertEqual(resolve_qwen3_tts_voice("xiaohe"), "Cherry")
        self.assertEqual(resolve_qwen3_tts_voice("xiaoxiao"), "Serena")
        self.assertEqual(resolve_qwen3_tts_voice("yunxi"), "Ethan")
        self.assertEqual(
            polish_natural_chinese_tts_text("露出的 8 个小脑袋，8 乘 2 等于 16 条腿"),
            "露出的8个小脑袋，8乘2等于16条腿",
        )

        fake_wav = b"RIFF\x24\x02\x00\x00WAVEfmt " + b"\x00" * 512
        self.assertEqual(detect_audio_content_type(fake_wav), "audio/wav")

        class _FakeHTTPResp:
            def __init__(self, body: bytes, content_type: str = "application/json") -> None:
                self._body = body
                self.headers = {"Content-Type": content_type}

            def read(self) -> bytes:
                return self._body

            def __enter__(self) -> "_FakeHTTPResp":
                return self

            def __exit__(self, *args: Any) -> bool:
                return False

        mock_wav_url = "https://dashscope-result-mock.oss-cn-beijing.aliyuncs.com/qwen3_cherry.wav"
        captured_bodies: List[Dict[str, Any]] = []

        def fake_urlopen(req: Any, timeout: float = 10.0) -> _FakeHTTPResp:
            url = str(req.full_url)
            if url == mock_wav_url:
                return _FakeHTTPResp(fake_wav, content_type="audio/wav")
            body = json.loads(req.data.decode("utf-8"))
            captured_bodies.append(body)
            if "触发降级" in body["input"]["text"] and body.get("model") == QWEN3_TTS_DEFAULT_MODEL:
                raise RuntimeError("simulated qwen3 transient error")
            return _FakeHTTPResp(json.dumps({"output": {"audio": {"url": mock_wav_url}}}).encode("utf-8"))

        with tempfile.TemporaryDirectory() as tmpdir:
            svc = SynthesizeTTSService(
                cache_dir=Path(tmpdir) / "qwen3_auto",
                provider_mode="auto",
                allow_stub_fallback=True,
                dashscope_api_key="test-dashscope-mock-key",
            )
            with mock.patch.object(urllib.request, "urlopen", side_effect=fake_urlopen):
                res = svc.synthesize("哎呀，一共露出了 8 个小脑袋！", voice="xiaohe")
                self.assertEqual(res.provider, "bailian_qwen3_tts")
                self.assertEqual(res.voice_id, "Cherry")
                self.assertEqual(res.content_type, "audio/wav")
                self.assertEqual(res.audio_bytes, fake_wav)
                self.assertEqual(captured_bodies[0]["model"], QWEN3_TTS_DEFAULT_MODEL)
                self.assertEqual(captured_bodies[0]["input"]["voice"], "Cherry")
                self.assertEqual(captured_bodies[0]["input"]["language_type"], "Chinese")
                self.assertIn("露出了8个小脑袋", captured_bodies[0]["input"]["text"])

                # Cache hit preserves audio/wav content-type
                res_hit = svc.synthesize("哎呀，一共露出了 8 个小脑袋！", voice="xiaohe")
                self.assertTrue(res_hit.cache_hit)
                self.assertEqual(res_hit.content_type, "audio/wav")

                # On transient HTTP 429 from DashScope, retries once cleanly inside semaphore and stays on Qwen3-TTS
                retry_attempts = {"count": 0}

                def flaky_429_urlopen(req: Any, timeout: float = 10.0) -> _FakeHTTPResp:
                    url = str(req.full_url)
                    if url == mock_wav_url:
                        return _FakeHTTPResp(fake_wav, content_type="audio/wav")
                    retry_attempts["count"] += 1
                    if retry_attempts["count"] == 1:
                        raise urllib.error.HTTPError(url, 429, "Too Many Requests", {}, None)
                    return _FakeHTTPResp(json.dumps({"output": {"audio": {"url": mock_wav_url}}}).encode("utf-8"))

                with mock.patch.object(urllib.request, "urlopen", side_effect=flaky_429_urlopen), mock.patch.object(
                    time, "sleep", return_value=None
                ):
                    res_retry = svc.synthesize("触发429限流重试句", voice="xiaohe")
                    self.assertEqual(res_retry.provider, "bailian_qwen3_tts")
                    self.assertEqual(res_retry.voice_id, "Cherry")
                    self.assertEqual(retry_attempts["count"], 2)

                # On transient qwen3 error in auto mode, transparently falls back to CosyVoice v3 Flash
                res_fb = svc.synthesize("触发降级测试句", voice="xiaohe")
                self.assertEqual(res_fb.provider, "bailian_cosyvoice")

    def test_22c_bailian_cosyvoice_v3_flash_url_protocol_priority_cache_and_degraded_header(self) -> None:
        """Verifies Bailian CosyVoice v3 Flash Priority #1 in auto mode, output.audio.url/base64/binary formats, cache isolation & X-TTS-Degraded."""
        from unittest import mock

        # 1) Persona voice mapping & gentle Edge fallback for xiaohe (while keeping xiaoyi explicit)
        self.assertEqual(resolve_cosyvoice_voice("xiaohe"), "longxiaoxia_v3")
        self.assertEqual(resolve_cosyvoice_voice("xiaoyi"), "longxiaoxia_v3")
        self.assertEqual(resolve_cosyvoice_voice("xiaoxiao"), "longxiaochun_v3")
        self.assertEqual(resolve_cosyvoice_voice("vivi"), "longxiaochun_v3")
        self.assertEqual(resolve_cosyvoice_voice("female"), "longxiaochun_v3")
        self.assertEqual(resolve_cosyvoice_voice("yunxi"), "longanyang")
        self.assertEqual(resolve_cosyvoice_voice("yichen"), "longanyang")
        self.assertEqual(resolve_cosyvoice_voice("male"), "longanyang")
        self.assertEqual(resolve_cosyvoice_voice("yunjian"), "longanyang")
        self.assertEqual(resolve_voice_id("xiaohe"), "zh-CN-XiaoxiaoNeural")
        self.assertEqual(resolve_voice_id("xiaoyi"), "zh-CN-XiaoyiNeural")

        class _FakeHTTPResp:
            def __init__(self, body: bytes, content_type: str = "application/json") -> None:
                self._body = body
                self.headers = {"Content-Type": content_type}

            def read(self) -> bytes:
                return self._body

            def __enter__(self) -> "_FakeHTTPResp":
                return self

            def __exit__(self, *args: Any) -> bool:
                return False

        fake_mp3 = build_silent_mp3_bytes("小何老师温柔讲题，凑十法最省力啦！", "zh-CN-XiaoxiaoNeural")
        self.assertGreater(len(fake_mp3), 500)
        mock_audio_url = "https://dashscope-result-mock.oss-cn-beijing.aliyuncs.com/cosy_v3_sample.mp3"

        with tempfile.TemporaryDirectory() as tmpdir:
            captured_posts: List[Tuple[str, Dict[str, str], Dict[str, Any]]] = []
            captured_gets: List[str] = []
            seed_called: List[str] = []

            def fake_urlopen(req: Any, timeout: float = 10.0) -> _FakeHTTPResp:
                url = str(req.full_url)
                if url == mock_audio_url:
                    captured_gets.append(url)
                    return _FakeHTTPResp(fake_mp3, content_type="audio/mpeg")
                body = json.loads(req.data.decode("utf-8"))
                hdrs = {k.lower(): v for k, v in req.header_items()}
                captured_posts.append((url, hdrs, body))
                text_in = body["input"]["text"]
                if "直出二进制" in text_in:
                    return _FakeHTTPResp(fake_mp3, content_type="audio/mpeg")
                if "底座编码" in text_in:
                    return _FakeHTTPResp(
                        json.dumps({"output": {"audio": {"data": base64.b64encode(fake_mp3).decode("ascii")}}}).encode("utf-8")
                    )
                return _FakeHTTPResp(
                    json.dumps({"output": {"audio": {"url": mock_audio_url}}}).encode("utf-8")
                )

            svc = SynthesizeTTSService(
                cache_dir=Path(tmpdir) / "cosy_auto",
                provider_mode="auto",
                allow_stub_fallback=True,
                qwen3_tts_enabled=False,
                dashscope_api_key="test-dashscope-mock-key",
                doubao_tts_api_key="test-unused-seed-key",
                seed_tts_transport=lambda *a: (seed_called.append("seed") or ""),
            )

            with mock.patch.object(urllib.request, "urlopen", side_effect=fake_urlopen):
                # 2) Priority #1 in auto mode hits CosyVoice v3 Flash (output.audio.url) and never touches Seed-TTS
                res1 = svc.synthesize("8 + 4 = 12，把 4 拆成 2 和 2！", voice="xiaohe")
                self.assertEqual(res1.provider, "bailian_cosyvoice")
                self.assertEqual(res1.voice_id, "longxiaoxia_v3")
                self.assertFalse(res1.cache_hit)
                self.assertEqual(res1.audio_bytes, fake_mp3)
                self.assertEqual(len(seed_called), 0)
                self.assertEqual(len(captured_posts), 1)
                self.assertEqual(len(captured_gets), 1)

                post_url, post_hdrs, post_body = captured_posts[0]
                self.assertEqual(post_url, COSYVOICE_V3_DEFAULT_ENDPOINT)
                self.assertEqual(post_hdrs.get("authorization"), "Bearer test-dashscope-mock-key")
                self.assertEqual(post_body["model"], COSYVOICE_V3_DEFAULT_MODEL)
                self.assertEqual(post_body["input"]["voice"], "longxiaoxia_v3")
                self.assertEqual(post_body["input"]["format"], "mp3")
                self.assertEqual(post_body["input"]["sample_rate"], 24000)

                # Cache key must be isolated from Edge-TTS and Seed-TTS cache keys
                expected_key = SynthesizeTTSService.compute_cosyvoice_cache_key(
                    res1.spoken_text, "longxiaoxia_v3", "+0%"
                )
                self.assertEqual(res1.cache_key, expected_key)
                self.assertNotEqual(
                    res1.cache_key,
                    SynthesizeTTSService.compute_cache_key(res1.spoken_text, "zh-CN-XiaoxiaoNeural", "+0%"),
                )
                self.assertNotEqual(
                    res1.cache_key,
                    SynthesizeTTSService.compute_seed_cache_key(
                        res1.spoken_text, "zh_female_xiaohe_uranus_bigtts", "+0%"
                    ),
                )

                # 3) Cold memory / warm disk LRU hit -> < 5ms, provider=bailian_cosyvoice, 0 extra HTTP requests!
                svc.clear_memory_cache()
                res_disk = svc.synthesize("8 + 4 = 12，把 4 拆成 2 和 2！", voice="xiaohe")
                self.assertTrue(res_disk.cache_hit)
                self.assertEqual(res_disk.cache_layer, "disk_lru")
                self.assertEqual(res_disk.provider, "bailian_cosyvoice")
                self.assertEqual(res_disk.voice_id, "longxiaoxia_v3")
                self.assertLess(res_disk.latency_ms, 5.0)
                self.assertEqual(len(captured_posts), 1)
                self.assertEqual(len(captured_gets), 1)

                # 4) Verify backward-compatible binary audio/* & output.audio.data base64 responses
                res_bin = svc.synthesize("测试直出二进制音频流", voice="xiaoxiao")
                self.assertEqual(res_bin.provider, "bailian_cosyvoice")
                self.assertEqual(res_bin.voice_id, "longxiaochun_v3")
                self.assertEqual(res_bin.audio_bytes, fake_mp3)

                res_b64 = svc.synthesize("测试底座编码音频流", voice="yunxi")
                self.assertEqual(res_b64.provider, "bailian_cosyvoice")
                self.assertEqual(res_b64.voice_id, "longanyang")
                self.assertEqual(res_b64.audio_bytes, fake_mp3)

                # 5) HTTP `/api/tts` headers: healthy CosyVoice has NO X-TTS-Degraded
                gw = PopbookGatewayService(tts_service=svc)
                code_ok, hdrs_ok, body_ok = gw.handle_tts_http(
                    f"/api/tts?{urllib.parse.urlencode({'text': '8 + 4 = 12，把 4 拆成 2 和 2！', 'voice': 'xiaohe'})}"
                )
                self.assertEqual(code_ok, 200)
                self.assertEqual(hdrs_ok["X-TTS-Provider"], "bailian_cosyvoice")
                self.assertEqual(hdrs_ok["X-TTS-Voice"], "longxiaoxia_v3")
                self.assertNotIn("X-TTS-Degraded", hdrs_ok)
                self.assertIn("X-TTS-Degraded", hdrs_ok["Access-Control-Expose-Headers"])
                self.assertEqual(body_ok, fake_mp3)

            # 6) When CosyVoice is configured but fails and degrades to offline_mp3_stub -> X-TTS-Degraded: true
            degraded_svc = SynthesizeTTSService(
                cache_dir=Path(tmpdir) / "cosy_degraded",
                provider_mode="bailian_cosyvoice",
                allow_stub_fallback=True,
                dashscope_api_key="test-dashscope-mock-key",
                doubao_tts_api_key="",
            )
            gw_deg = PopbookGatewayService(tts_service=degraded_svc)
            with mock.patch.object(urllib.request, "urlopen", side_effect=RuntimeError("mock cosy timeout")):
                code_deg, hdrs_deg, body_deg = gw_deg.handle_tts_http(
                    f"/api/tts?{urllib.parse.urlencode({'text': '降级响应头验证', 'voice': 'xiaohe'})}"
                )
            self.assertEqual(code_deg, 200)
            self.assertEqual(hdrs_deg["X-TTS-Provider"], "offline_mp3_stub")
            self.assertEqual(hdrs_deg.get("X-TTS-Degraded"), "true")
            self.assertTrue(body_deg.startswith(b"ID3"))

    # ========================================================================
    # 5. Track 1 Upgrade Tests: Chinese Math Text Parser, 8-Slice JPEG dHash & Ops APIs
    # ========================================================================

    def test_23_raw_text_linear_motion_meet_pursuit_units_and_missing_direction_confirm(self) -> None:
        gw = PopbookGatewayService()

        # 1) Hand-typed meet problem (`raw_text`)
        code1, r_meet = gw.handle_scan_solve(
            {
                "client_id": "txt_u1",
                "client_seq_id": 1,
                "raw_text": "奇思和妙想两家相距 450 米，两人同时相向而行，奇思每分钟走 55 米，妙想每分钟走 45 米，出发后几分钟相遇？",
            }
        )
        self.assertEqual(code1, 200)
        self.assertEqual(r_meet["status"], "OK")
        self.assertEqual(r_meet["route_path"], "TEXT_SOLVED")
        self.assertEqual(r_meet["problem_family"], "LINEAR_MOTION")
        self.assertEqual(r_meet["params"]["mode"], "meet")
        self.assertEqual(r_meet["params"]["actorAName"], "奇思")
        self.assertEqual(r_meet["params"]["actorBName"], "妙想")
        self.assertAlmostEqual(r_meet["solution"]["eventTimeMin"], 4.5, places=3)
        self.assertAlmostEqual(r_meet["solution"]["eventPositionM"], 247.5, places=3)
        self.assertTrue(r_meet["invariants"]["passed"])

        # 2) Hand-typed pursuit problem where front-runner is mentioned first ("妹妹在哥哥前方")
        _, r_pursuit = gw.handle_scan_solve(
            {
                "client_id": "txt_u1",
                "client_seq_id": 2,
                "raw_text": "妹妹在哥哥前方 240 米处，两人同时同向出发。哥哥每分钟跑 85 米，妹妹每分钟走 55 米，哥哥几分钟能追上妹妹？",
            }
        )
        self.assertEqual(r_pursuit["status"], "OK")
        self.assertEqual(r_pursuit["params"]["mode"], "pursuit")
        self.assertEqual(r_pursuit["params"]["actorAName"], "哥哥")
        self.assertEqual(r_pursuit["params"]["actorBName"], "妹妹")
        self.assertEqual(r_pursuit["params"]["speedAMPerMin"], 85)
        self.assertEqual(r_pursuit["params"]["speedBMPerMin"], 55)
        self.assertEqual(r_pursuit["solution"]["eventTimeMin"], 8)
        self.assertEqual(r_pursuit["solution"]["eventPositionM"], 680)
        self.assertTrue(r_pursuit["invariants"]["passed"])

        # 3) Unit reconciliation: km distance + m/min speeds AND ancient Chinese 尺/寸
        _, r_km = gw.handle_scan_solve(
            {
                "client_id": "txt_u1",
                "client_seq_id": 3,
                "raw_text": "快车和慢车相距 1.2 千米同时迎面开出，快车 550 米/分，慢车 450 米/分，几分钟相遇？",
            }
        )
        self.assertEqual(r_km["status"], "OK")
        self.assertEqual(r_km["params"]["totalDistanceM"], 1200)
        self.assertAlmostEqual(r_km["solution"]["eventTimeMin"], 1.2, places=3)

        _, r_cun = gw.handle_scan_solve(
            {
                "client_id": "txt_u1",
                "client_seq_id": 4,
                "raw_text": "高墙长8尺，瓜蔓从上往下爬每日长6寸，葫芦蔓从下往上爬每日长1尺，两蔓几日相遇？",
            }
        )
        self.assertEqual(r_cun["status"], "OK")
        self.assertEqual(r_cun["params"]["totalDistanceM"], 80)
        self.assertEqual(r_cun["params"]["speedAMPerMin"], 6)
        self.assertEqual(r_cun["params"]["speedBMPerMin"], 10)
        self.assertEqual(r_cun["params"]["unitLabel"], "寸")
        self.assertEqual(r_cun["solution"]["eventTimeMin"], 5)

        # 4) Missing direction (neither 相向 nor 同向) -> NEED_CONFIRM -> 1-tap confirm solves!
        _, r_need = gw.handle_scan_solve(
            {
                "client_id": "txt_u1",
                "client_seq_id": 5,
                "raw_text": "淘气和笑笑相距 300 米同时出发，淘气每分钟走 80 米，笑笑每分钟走 40 米，几分钟后碰面？",
            }
        )
        self.assertEqual(r_need["status"], "NEED_CONFIRM")
        self.assertEqual(r_need["route_path"], "NEED_CONFIRM")
        self.assertIsNone(r_need["solution"])
        self.assertEqual(r_need["uncertain_field"]["field"], "mode")
        self.assertIn("相向而行", r_need["uncertain_field"]["question"])
        self.assertIn("同向追及", r_need["uncertain_field"]["question"])

        # Child taps "同向追及" (pursuit): 300 / (80 - 40) = 7.5 min
        _, r_confirmed = gw.handle_scan_confirm(
            {
                "session_id": r_need["session_id"],
                "field": "mode",
                "value": "pursuit",
                "client_id": "txt_u1",
                "client_seq_id": 6,
            }
        )
        self.assertEqual(r_confirmed["status"], "OK")
        self.assertEqual(r_confirmed["route_path"], "CONFIRMED_SOLVED")
        self.assertAlmostEqual(r_confirmed["solution"]["eventTimeMin"], 7.5, places=3)
        self.assertTrue(r_confirmed["invariants"]["passed"])

    def test_24_raw_text_grid_fold_solid_slice_and_out_of_scope_fuses(self) -> None:
        gw = PopbookGatewayService()

        # 1) Grid fold horizontal with coordinate tuples
        _, r_gf = gw.handle_scan_solve(
            {
                "client_id": "txt_u2",
                "client_seq_id": 1,
                "raw_text": "一张4行4列方格纸，水平折线在第2行与第3行之间。把下半边向上翻折，涂色格为(0,1)、(1,2)、(2,2)、(3,1)，判断能否完全重合。",
            }
        )
        self.assertEqual(r_gf["status"], "OK")
        self.assertEqual(r_gf["problem_family"], "GRID_FOLD_2D3D")
        self.assertEqual(r_gf["params"]["foldOrientation"], "horizontal")
        self.assertEqual(r_gf["params"]["foldIndex"], 2)
        self.assertTrue(r_gf["solution"]["isFullOverlap"])
        self.assertEqual(len(r_gf["solution"]["overlapCells"]), 2)

        # 2) Grid fold with ambiguous crease -> NEED_CONFIRM
        _, r_gf_amb = gw.handle_scan_solve(
            {
                "client_id": "txt_u2",
                "client_seq_id": 2,
                "raw_text": "一张 3 行 5 列方格纸对折，折线位置看不清，上排涂第 1 列和第 5 列。",
            }
        )
        self.assertEqual(r_gf_amb["status"], "NEED_CONFIRM")
        self.assertEqual(r_gf_amb["uncertain_field"]["field"], "foldIndex")

        # 3) Solid slice: cylinder horizontal (0°), vertical (90°), default oblique (35°), cube oblique
        _, r_cyl_v = gw.handle_scan_solve(
            {"client_id": "txt_u2", "client_seq_id": 3, "raw_text": "把一个圆柱沿着轴竖切开，切面是什么形状？"}
        )
        self.assertEqual(r_cyl_v["status"], "OK")
        self.assertEqual(r_cyl_v["params"]["solid"], "cylinder")
        self.assertEqual(r_cyl_v["params"]["tiltAngleDeg"], 90)
        self.assertEqual(r_cyl_v["solution"]["sectionShapeEn"], "rectangle")

        _, r_cyl_ob = gw.handle_scan_solve(
            {"client_id": "txt_u2", "client_seq_id": 4, "raw_text": "用刀把圆柱体斜切一刀，观察截面形状"}
        )
        self.assertEqual(r_cyl_ob["status"], "OK")
        self.assertEqual(r_cyl_ob["params"]["tiltAngleDeg"], 35)
        self.assertEqual(r_cyl_ob["solution"]["sectionShapeEn"], "ellipse")

        _, r_cube_ob = gw.handle_scan_solve(
            {"client_id": "txt_u2", "client_seq_id": 5, "raw_text": "把正方体沿 40° 斜切开，截面是正方形还是长方形？"}
        )
        self.assertEqual(r_cube_ob["status"], "OK")
        self.assertEqual(r_cube_ob["params"]["solid"], "cube")
        self.assertEqual(r_cube_ob["solution"]["sectionShapeEn"], "rectangle")

        # 4) Delayed pursuit WITH full speeds now solves deterministically via MOTION_EXTENDED_3D;
        #    while cone/sphere slicing, missing-speed turnback, variable acceleration, and non-numeric diagonal/multi-fold still fuse!
        _, r_delayed_pursuit = gw.handle_scan_solve(
            {
                "client_id": "txt_u2",
                "client_seq_id": 9,
                "raw_text": "笑笑以60米/分从家步行去图书馆，走了8分钟后淘气骑车以180米/分从同地出发去追笑笑",
            }
        )
        self.assertEqual(r_delayed_pursuit["status"], "OK")
        self.assertEqual(r_delayed_pursuit["problem_family"], "MOTION_EXTENDED_3D")
        self.assertEqual(r_delayed_pursuit["solution"]["staggeredDetail"]["coWalkTimeMin"], 4)
        self.assertEqual(r_delayed_pursuit["solution"]["staggeredDetail"]["totalElapsedMin"], 12)

        oos_cases = [
            ("把一个圆锥从顶点竖直切开截面是什么图形？", "bsdb_4a_p79_solid_slice"),
            ("把一个球体斜切一刀截面是什么形状？", "bsdb_4a_p79_solid_slice"),
            ("甲乙从相距900米两端相向出发，到达对方起点后立即折返，求第二次相遇时间", "bsdb_5b_p71_meet_840"),
            ("甲乙相距1000米相向而行，甲中途休息停3分钟后加速变速前进", "bsdb_5b_p71_meet_840"),
            ("把一张正方形纸先上下对折，再左右对折成四层后剪去一角", "bsdb_3b_p22_fold_cut"),
            ("将一张长方形纸片沿对角线斜折求重叠角", "bsdb_3b_p22_fold_cut"),
        ]
        for offset_i, (raw_q, expected_cid) in enumerate(oos_cases, start=10):
            _, oos_resp = gw.handle_scan_solve(
                {"client_id": "txt_u2", "client_seq_id": offset_i, "raw_text": raw_q}
            )
            self.assertEqual(oos_resp["status"], "FUSED_OUT_OF_SCOPE", f"Failed OOS fuse on: {raw_q}")
            self.assertEqual(oos_resp["route_path"], "OUT_OF_SCOPE")
            self.assertIsNone(oos_resp["solution"])
            self.assertEqual(oos_resp["recommended_course"]["canonical_item_id"], expected_cid)

    def test_25_all_8_textbook_slices_sha256_and_jpeg_reencoded_dhash_hit(self) -> None:
        """
        Converts all 8 textbook PNG slices into JPEG (both full-frame and Canvas DEFAULT_SINGLE_PROBLEM_CROP)
        and verifies 100% perceptual dHash hit on `matched_item_id`!
        """
        import shutil
        import subprocess

        from server.api import _decode_any_image_rgb_array

        gw = PopbookGatewayService(
            vlm_adapter=DualVLMAdapter(dashscope_api_key="", ark_api_key="")
        )
        slices_dir = Path(__file__).resolve().parent.parent / "public/textbook_slices"
        expected_slice_ids = [
            "bsdb_2a_p72_sym_fold",
            "bsdb_3b_p22_fold_cut",
            "bsdb_3b_p68_unfold_cube_box",
            "bsdb_4a_p79_solid_slice",
            "bsdb_4a_p83_roll_cube",
            "bsdb_4a_p92_jiuzhang_meet",
            "bsdb_5b_p14_cube_net",
            "bsdb_5b_p71_meet_840",
        ]

        sips_bin = shutil.which("sips") or ("/usr/bin/sips" if Path("/usr/bin/sips").exists() else None)
        seq = 1

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            for item_id in expected_slice_ids:
                png_file = slices_dir / f"{item_id}.png"
                self.assertTrue(png_file.is_file(), f"Missing slice PNG: {png_file}")
                png_bytes = png_file.read_bytes()

                # (A) Exact PNG SHA-256 match
                seq += 1
                _, r_exact = gw.handle_scan_solve(
                    {
                        "client_id": "slice_tester",
                        "client_seq_id": seq,
                        "image_base64": f"data:image/png;base64,{base64.b64encode(png_bytes).decode('ascii')}",
                    }
                )
                self.assertEqual(r_exact["status"], "OK")
                self.assertEqual(r_exact["route_path"], "EXACT_HIT")
                self.assertEqual(r_exact["hit_method"], "SHA256_IMAGE_EXACT")
                self.assertEqual(r_exact["matched_item_id"], item_id)
                self.assertEqual(r_exact["matched_canonical_id"], item_id)
                self.assertTrue(r_exact["invariants"]["passed"])

                # (B) PNG -> JPEG re-encoding perceptual dHash match (full image & Canvas default crop)
                if sips_bin is not None:
                    jpg_full = tmp_path / f"{item_id}_q82.jpg"
                    subprocess.run(
                        [sips_bin, "-s", "format", "jpeg", "-s", "formatOptions", "82", str(png_file), "--out", str(jpg_full)],
                        capture_output=True,
                        check=True,
                    )
                    jpg_bytes = jpg_full.read_bytes()
                    self.assertTrue(jpg_bytes.startswith(b"\xff\xd8\xff"))

                    seq += 1
                    _, r_jpg = gw.handle_scan_solve(
                        {
                            "client_id": "slice_tester",
                            "client_seq_id": seq,
                            "image_base64": f"data:image/jpeg;base64,{base64.b64encode(jpg_bytes).decode('ascii')}",
                        }
                    )
                    self.assertEqual(r_jpg["status"], "OK", f"JPEG dHash failed for {item_id}")
                    self.assertEqual(r_jpg["route_path"], "EXACT_HIT")
                    self.assertTrue(r_jpg["hit_method"].startswith("PHASH_HAMMING_"))
                    self.assertEqual(r_jpg["matched_item_id"], item_id)
                    self.assertEqual(r_jpg["matched_canonical_id"], item_id)

                    # Also verify Canvas DEFAULT_SINGLE_PROBLEM_CROP (x=0.06, y=0.12, w=0.88, h=0.76) -> JPEG!
                    rgb = _decode_any_image_rgb_array(png_bytes)
                    self.assertIsNotNone(rgb)
                    h, w, _ = rgb.shape
                    crop_h = int(round(0.76 * h))
                    crop_w = int(round(0.88 * w))
                    jpg_crop = tmp_path / f"{item_id}_crop_default.jpg"
                    subprocess.run(
                        [
                            sips_bin,
                            "-c",
                            str(crop_h),
                            str(crop_w),
                            "-s",
                            "format",
                            "jpeg",
                            "-s",
                            "formatOptions",
                            "86",
                            str(png_file),
                            "--out",
                            str(jpg_crop),
                        ],
                        capture_output=True,
                        check=True,
                    )
                    seq += 1
                    _, r_crop_jpg = gw.handle_scan_solve(
                        {
                            "client_id": "slice_tester",
                            "client_seq_id": seq,
                            "image_base64": f"data:image/jpeg;base64,{base64.b64encode(jpg_crop.read_bytes()).decode('ascii')}",
                        }
                    )
                    self.assertEqual(r_crop_jpg["status"], "OK", f"Cropped JPEG dHash failed for {item_id}")
                    self.assertEqual(r_crop_jpg["route_path"], "EXACT_HIT")
                    self.assertEqual(r_crop_jpg["matched_item_id"], item_id)

    def test_26_teaching_ops_get_feedback_and_get_stats_http_endpoints(self) -> None:
        gw = PopbookGatewayService()
        httpd = create_http_server("127.0.0.1", 0, gateway=gw)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        base_url = f"http://127.0.0.1:{port}"
        try:
            # 1. Trigger a hand-typed solve so telemetry counters increment
            solve_req = urllib.request.Request(
                f"{base_url}/api/v1/scan/solve",
                data=json.dumps(
                    {
                        "client_id": "ops_test",
                        "client_seq_id": 1,
                        "raw_text": "淘气和笑笑相距 600 米同时相向出发，淘气 70 米/分，笑笑 50 米/分，几分钟相遇？",
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(solve_req, timeout=3.0) as r:
                s_data = json.loads(r.read().decode("utf-8"))
                self.assertEqual(s_data["status"], "OK")
                self.assertEqual(s_data["solution"]["eventTimeMin"], 5)

            # 2. Submit feedback via BOTH frontend FamilyTrialLoop payload & backend session payload
            fb_front_req = urllib.request.Request(
                f"{base_url}/api/v1/feedback",
                data=json.dumps(
                    {
                        "problemId": "bsdb_3b_p22_fold_cut",
                        "problemTitle": "对折纸张剪两个圆孔展开图判断",
                        "engineType": "GRID_FOLD_2D3D",
                        "tutorMode": "explain",
                        "stepIndex": 2,
                        "categories": ["题意认错", "3D图形不符"],
                        "note": "下圆孔离折痕很近",
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(fb_front_req, timeout=3.0) as r:
                self.assertEqual(json.loads(r.read().decode("utf-8"))["status"], "OK")

            fb_back_req = urllib.request.Request(
                f"{base_url}/api/v1/feedback",
                data=json.dumps(
                    {
                        "session_id": s_data["session_id"],
                        "issue_type": "unit_check",
                        "comment": "手输题测试反馈",
                        "guardian_authorized_for_qa": True,
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(fb_back_req, timeout=3.0) as r:
                self.assertEqual(json.loads(r.read().decode("utf-8"))["status"], "OK")

            # 3. GET /api/v1/feedback
            with urllib.request.urlopen(f"{base_url}/api/v1/feedback?limit=10", timeout=3.0) as r:
                fb_list = json.loads(r.read().decode("utf-8"))
                self.assertEqual(fb_list["status"], "ok")
                self.assertEqual(fb_list["total_count"], 2)
                self.assertEqual(len(fb_list["items"]), 2)
                # Newest first
                self.assertEqual(fb_list["items"][0]["issue_type"], "unit_check")
                self.assertEqual(fb_list["items"][1]["canonical_item_id"], "bsdb_3b_p22_fold_cut")

            # 4. GET /api/v1/stats
            with urllib.request.urlopen(f"{base_url}/api/v1/stats", timeout=3.0) as r:
                stats = json.loads(r.read().decode("utf-8"))
                self.assertEqual(stats["status"], "ok")
                self.assertEqual(stats["indexed_slices_count"], 8)
                self.assertEqual(len(stats["indexed_slice_ids"]), 8)
                self.assertEqual(stats["canonical_bank_count"], 10)
                self.assertIn("GRID_FOLD_2D3D", stats["engine_flags"])
                self.assertEqual(stats["vlm_telemetry"]["text_parser_calls"], 1)
                self.assertEqual(stats["scan_sessions"]["by_route_path"]["TEXT_SOLVED"], 1)
                self.assertEqual(stats["feedback_summary"]["total_count"], 2)
        finally:
            httpd.shutdown()
            httpd.server_close()

    # ========================================================================
    # 6. P0 Regression Tests: All TextProblemInput Capsules, Zero-Hallucination & CUBE_ROLL_STAMP
    # ========================================================================

    def test_27_all_text_problem_input_capsules_and_compact_shorthand_via_http(self) -> None:
        """
        End-to-end HTTP verification of EVERY sample capsule in `src/components/TextProblemInput.tsx`,
        compact shorthand variants, strict zero-hallucination guard on missing speeds/distances,
        and 5/5 engine flags including `CUBE_ROLL_STAMP`.
        """
        gw = PopbookGatewayService()
        httpd = create_http_server("127.0.0.1", 0, gateway=gw)
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        base_url = f"http://127.0.0.1:{port}"

        def post_json(path: str, payload: Dict[str, Any]) -> Dict[str, Any]:
            req = urllib.request.Request(
                f"{base_url}{path}",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=3.0) as resp:
                self.assertEqual(resp.status, 200)
                return json.loads(resp.read().decode("utf-8"))

        try:
            # Verify all 17/17 engines registered and enabled in admin engine-flags
            self.assertEqual(len(SUPPORTED_FAMILIES), 17)
            self.assertIn("CUBE_ROLL_STAMP", SUPPORTED_FAMILIES)
            self.assertIn("UNIVERSAL_MATH_3D", SUPPORTED_FAMILIES)
            self.assertIn("CLOCK_TIME_MONEY_3D", SUPPORTED_FAMILIES)
            self.assertIn("PROTRACTOR_SHADOW_3D", SUPPORTED_FAMILIES)
            self.assertIn("PIE_PIGEONHOLE_3D", SUPPORTED_FAMILIES)
            self.assertIn("LIVE_GEN_3D", SUPPORTED_FAMILIES)
            with urllib.request.urlopen(f"{base_url}/api/v1/admin/engine-flags", timeout=3.0) as r:
                flags_data = json.loads(r.read().decode("utf-8"))
                self.assertEqual(len(flags_data["engines"]), 17)
                for fam in SUPPORTED_FAMILIES:
                    self.assertTrue(flags_data["engines"][fam]["is_enabled"])

            # Capsule 1: "600米甲75乙45相向" -> MUST be 75x + 45x = 600 => x = 5, pos = 375 (NEVER 60/40!)
            c1 = post_json("/api/v1/scan/solve", {"raw_text": "600米甲75乙45相向"})
            self.assertEqual(c1["status"], "OK")
            self.assertEqual(c1["route_path"], "TEXT_SOLVED")
            self.assertEqual(c1["problem_family"], "LINEAR_MOTION")
            self.assertEqual(c1["params"]["mode"], "meet")
            self.assertEqual(c1["params"]["totalDistanceM"], 600)
            self.assertEqual(c1["params"]["actorAName"], "甲")
            self.assertEqual(c1["params"]["actorBName"], "乙")
            self.assertEqual(c1["params"]["speedAMPerMin"], 75)
            self.assertEqual(c1["params"]["speedBMPerMin"], 45)
            self.assertEqual(c1["solution"]["eventTimeMin"], 5)
            self.assertEqual(c1["solution"]["eventPositionM"], 375)
            self.assertTrue(c1["invariants"]["passed"])

            # Capsule 2: "圆柱斜切35度" -> SOLID_SLICE cylinder 35° ellipse
            c2 = post_json("/api/v1/scan/solve", {"raw_text": "圆柱斜切35度"})
            self.assertEqual(c2["status"], "OK")
            self.assertEqual(c2["problem_family"], "SOLID_SLICE")
            self.assertEqual(c2["params"]["solid"], "cylinder")
            self.assertEqual(c2["params"]["tiltAngleDeg"], 35)
            self.assertEqual(c2["solution"]["sectionShapeEn"], "ellipse")
            self.assertEqual(c2["solution"]["sectionShapeName"], "椭圆形")

            # Capsule 3: "450米兄80妹50同向追赶" -> 80x - 50x = 450 => x = 15, pos = 1200
            c3 = post_json("/api/v1/scan/solve", {"raw_text": "450米兄80妹50同向追赶"})
            self.assertEqual(c3["status"], "OK")
            self.assertEqual(c3["problem_family"], "LINEAR_MOTION")
            self.assertEqual(c3["params"]["mode"], "pursuit")
            self.assertEqual(c3["params"]["totalDistanceM"], 450)
            self.assertEqual(c3["params"]["actorAName"], "兄")
            self.assertEqual(c3["params"]["actorBName"], "妹")
            self.assertEqual(c3["params"]["speedAMPerMin"], 80)
            self.assertEqual(c3["params"]["speedBMPerMin"], 50)
            self.assertEqual(c3["solution"]["eventTimeMin"], 15)
            self.assertEqual(c3["solution"]["eventPositionM"], 1200)
            self.assertTrue(c3["invariants"]["passed"])

            # Capsule 4: "正方体顶面蓝色，从起点向右翻滚6步，蓝色面印在几上？" -> CUBE_ROLL_STAMP [2, 6]
            c4 = post_json(
                "/api/v1/scan/solve",
                {"raw_text": "正方体顶面蓝色，从起点向右翻滚6步，蓝色面印在几上？"},
            )
            self.assertEqual(c4["status"], "OK")
            self.assertEqual(c4["route_path"], "TEXT_SOLVED")
            self.assertEqual(c4["problem_family"], "CUBE_ROLL_STAMP")
            self.assertEqual(c4["solution"]["totalSteps"], 6)
            self.assertEqual(c4["solution"]["targetStampSteps"], [2, 6])
            self.assertEqual(c4["solution"]["targetStampCellTitles"], ["2", "6"])
            self.assertEqual(c4["solution"]["finalState"]["cellTitle"], "6")
            self.assertEqual(c4["solution"]["finalState"]["stampLabel"], "蓝")
            self.assertTrue(c4["invariants"]["passed"])

            # Capsule 5: "600米甲75乙45同时出发" -> NEED_CONFIRM (mode) with exact 75 & 45 speeds -> confirm both meet & pursuit!
            c5 = post_json("/api/v1/scan/solve", {"raw_text": "600米甲75乙45同时出发"})
            self.assertEqual(c5["status"], "NEED_CONFIRM")
            self.assertEqual(c5["route_path"], "NEED_CONFIRM")
            self.assertEqual(c5["problem_family"], "LINEAR_MOTION")
            self.assertIsNone(c5["solution"])
            self.assertEqual(c5["uncertain_field"]["field"], "mode")
            self.assertEqual(c5["draft_params"]["actorAName"], "甲")
            self.assertEqual(c5["draft_params"]["actorBName"], "乙")
            self.assertEqual(c5["draft_params"]["speedAMPerMin"], 75)
            self.assertEqual(c5["draft_params"]["speedBMPerMin"], 45)
            self.assertEqual(c5["draft_params"]["totalDistanceM"], 600)

            c5_meet = post_json(
                "/api/v1/scan/confirm",
                {"session_id": c5["session_id"], "field": "mode", "value": "meet"},
            )
            self.assertEqual(c5_meet["status"], "OK")
            self.assertEqual(c5_meet["solution"]["eventTimeMin"], 5)
            self.assertEqual(c5_meet["solution"]["eventPositionM"], 375)

            c5b = post_json("/api/v1/scan/solve", {"raw_text": "600米甲75乙45同时出发"})
            c5_pursuit = post_json(
                "/api/v1/scan/confirm",
                {"session_id": c5b["session_id"], "field": "mode", "value": "pursuit"},
            )
            self.assertEqual(c5_pursuit["status"], "OK")
            self.assertEqual(c5_pursuit["solution"]["eventTimeMin"], 20)
            self.assertEqual(c5_pursuit["solution"]["eventPositionM"], 1500)

            # Capsule 6: "复杂对角斜折两次（测熔断）" -> FUSED_OUT_OF_SCOPE
            c6 = post_json("/api/v1/scan/solve", {"raw_text": "复杂对角斜折两次（测熔断）"})
            self.assertEqual(c6["status"], "FUSED_OUT_OF_SCOPE")
            self.assertEqual(c6["route_path"], "OUT_OF_SCOPE")
            self.assertIsNone(c6["solution"])
            self.assertEqual(c6["recommended_course"]["canonical_item_id"], "bsdb_3b_p22_fold_cut")

            # Additional compact shorthand variants (淘气70笑笑50相距840米, A速度80 B速度60, 700米A80B60, A、B两地...)
            s_m = post_json("/api/v1/scan/solve", {"raw_text": "两地600m甲75乙45迎面"})
            self.assertEqual(s_m["status"], "OK")
            self.assertEqual(s_m["solution"]["eventTimeMin"], 5)
            self.assertEqual(s_m["solution"]["eventPositionM"], 375)

            s_tx = post_json("/api/v1/scan/solve", {"raw_text": "淘气70笑笑50相距840米"})
            self.assertEqual(s_tx["status"], "NEED_CONFIRM")
            self.assertEqual(s_tx["draft_params"]["actorAName"], "淘气")
            self.assertEqual(s_tx["draft_params"]["actorBName"], "笑笑")
            self.assertEqual(s_tx["draft_params"]["speedAMPerMin"], 70)
            self.assertEqual(s_tx["draft_params"]["speedBMPerMin"], 50)
            self.assertEqual(s_tx["draft_params"]["totalDistanceM"], 840)

            s_tx_meet = post_json(
                "/api/v1/scan/confirm",
                {"session_id": s_tx["session_id"], "field": "mode", "value": "meet"},
            )
            self.assertEqual(s_tx_meet["status"], "OK")
            self.assertEqual(s_tx_meet["solution"]["eventTimeMin"], 7)
            self.assertEqual(s_tx_meet["solution"]["eventPositionM"], 490)

            s_ab_vel = post_json("/api/v1/scan/solve", {"raw_text": "相距700米，A速度80 B速度60，相向而行"})
            self.assertEqual(s_ab_vel["status"], "OK")
            self.assertEqual(s_ab_vel["params"]["actorAName"], "A")
            self.assertEqual(s_ab_vel["params"]["actorBName"], "B")
            self.assertEqual(s_ab_vel["params"]["speedAMPerMin"], 80)
            self.assertEqual(s_ab_vel["params"]["speedBMPerMin"], 60)
            self.assertEqual(s_ab_vel["solution"]["eventTimeMin"], 5)
            self.assertEqual(s_ab_vel["solution"]["eventPositionM"], 400)

            s_ab_compact = post_json("/api/v1/scan/solve", {"raw_text": "700米A80B60相向"})
            self.assertEqual(s_ab_compact["status"], "OK")
            self.assertEqual(s_ab_compact["params"]["actorAName"], "A")
            self.assertEqual(s_ab_compact["params"]["actorBName"], "B")
            self.assertEqual(s_ab_compact["solution"]["eventTimeMin"], 5)
            self.assertEqual(s_ab_compact["solution"]["eventPositionM"], 400)

            s_ab_loc = post_json("/api/v1/scan/solve", {"raw_text": "A、B两地相距600米，甲75乙45相向"})
            self.assertEqual(s_ab_loc["status"], "OK")
            self.assertEqual(s_ab_loc["params"]["actorAName"], "甲")
            self.assertEqual(s_ab_loc["params"]["actorBName"], "乙")
            self.assertEqual(s_ab_loc["solution"]["eventTimeMin"], 5)
            self.assertEqual(s_ab_loc["solution"]["eventPositionM"], 375)

            s_840 = post_json("/api/v1/scan/solve", {"raw_text": "甲80乙60相距840米相向"})
            self.assertEqual(s_840["status"], "OK")
            self.assertEqual(s_840["solution"]["eventTimeMin"], 6)
            self.assertEqual(s_840["solution"]["eventPositionM"], 480)

            s_840_amb = post_json("/api/v1/scan/solve", {"raw_text": "甲80乙60相距840米"})
            self.assertEqual(s_840_amb["status"], "NEED_CONFIRM")
            self.assertEqual(s_840_amb["draft_params"]["speedAMPerMin"], 80)
            self.assertEqual(s_840_amb["draft_params"]["speedBMPerMin"], 60)

            # STRICT ZERO-HALLUCINATION REDLINE: Missing speed(s) or missing distance MUST NEVER fallback to 60/40 or 300!
            missing_cases = [
                ("甲乙两人相距600米同时相向而行，几分钟相遇？", "insufficient_motion_conditions_missing_speed"),
                ("600米甲75相向", "insufficient_motion_conditions_missing_speed"),
                ("甲每分钟走75米，乙每分钟走45米，两人同时相向出发，几分钟相遇？", "insufficient_motion_conditions_missing_distance"),
                ("A速度80 B速度60", "insufficient_motion_conditions_missing_distance"),
            ]
            for bad_text, expected_reason in missing_cases:
                res_bad = post_json("/api/v1/scan/solve", {"raw_text": bad_text})
                self.assertEqual(res_bad["status"], "FUSED_OUT_OF_SCOPE", f"Must not fabricate numbers for: {bad_text}")
                self.assertEqual(res_bad["out_of_scope_reason"], expected_reason)
                self.assertIsNone(res_bad["solution"])
                self.assertEqual(res_bad["recommended_course"]["canonical_item_id"], "bsdb_5b_p71_meet_840")

            # Pausing & resuming CUBE_ROLL_STAMP on backend
            post_json(
                "/api/v1/admin/engine-flags",
                {"engine_type": "CUBE_ROLL_STAMP", "is_enabled": False, "reason": "滚印引擎灰度核验"},
            )
            c4_paused = post_json(
                "/api/v1/scan/solve",
                {"raw_text": "正方体顶面蓝色，从起点向右翻滚6步，蓝色面印在几上？"},
            )
            self.assertEqual(c4_paused["status"], "ENGINE_PAUSED")
            self.assertIsNone(c4_paused["solution"])
            self.assertEqual(c4_paused["recommended_course"]["canonical_item_id"], "bsdb_4a_p83_roll_cube")
        finally:
            httpd.shutdown()
            httpd.server_close()

    def test_28_cube_roll_ts_python_exact_json_parity(self) -> None:
        """Verifies 100% mathematical & structural parity between TS `solveCubeRoll` and Python `solve_cube_roll`."""
        import shutil
        import subprocess

        if shutil.which("node") is None:
            self.skipTest("node binary not available in PATH")

        project_root = Path(__file__).resolve().parent.parent
        params = {
            "rows": 3,
            "cols": 7,
            "startRow": 1,
            "startCol": 0,
            "initialFaces": {"top": "蓝", "bottom": "底", "front": "前", "back": "后", "left": "左", "right": "右"},
            "steps": ["right"] * 6,
            "targetFaceLabel": "蓝",
            "questionSlot": "bottom",
            "cellLabels": {"1,0": "起点", **{f"1,{c}": str(c) for c in range(1, 7)}},
        }
        node_script = f"""
        const esbuild = require("esbuild");
        const res = esbuild.buildSync({{
          entryPoints: ["src/core/cubeRollSolver.ts"],
          bundle: true, platform: "node", format: "cjs", write: false,
        }});
        const mod = {{ exports: {{}} }};
        new Function("exports", "require", "module", res.outputFiles[0].text)(mod.exports, require, mod);
        console.log(JSON.stringify(mod.exports.solveCubeRoll({json.dumps(params, ensure_ascii=False)})));
        """
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=str(project_root),
            capture_output=True,
            text=True,
            check=True,
        )
        ts_sol = json.loads(proc.stdout)
        py_sol = solve_cube_roll(params)

        self.assertEqual(ts_sol["totalSteps"], py_sol["totalSteps"])
        self.assertEqual(ts_sol["targetStampSteps"], py_sol["targetStampSteps"])
        self.assertEqual(ts_sol["targetStampCellTitles"], py_sol["targetStampCellTitles"])
        self.assertEqual(ts_sol["oppositePairs"], py_sol["oppositePairs"])
        self.assertEqual(ts_sol["summaryText"], py_sol["summaryText"])
        for ts_st, py_st in zip(ts_sol["states"], py_sol["states"]):
            self.assertEqual(ts_st["faces"], py_st["faces"])
            self.assertEqual(ts_st["cellTitle"], py_st["cellTitle"])
            self.assertEqual(ts_st["stampLabel"], py_st["stampLabel"])
            for tq, pq in zip(ts_st["quaternion"], py_st["quaternion"]):
                self.assertAlmostEqual(tq, pq, places=10)

    # ========================================================================
    # 7. Full Elementary Math Curriculum (13 Engines, Grades 1–6, 20+ Problem Types)
    # ========================================================================

    def test_29_full_13_engines_elementary_math_zero_refusal_suite(self) -> None:
        """
        Comprehensive verification across 22 distinct Grade 1–6 Chinese math problem types
        spanning Engines 6..13 (`COUNTERS_BLOCKS_3D` through `UNIVERSAL_MATH_3D`) + non-math guards.
        """
        gw = PopbookGatewayService()
        seq = 100

        def solve_text(raw_q: str) -> Dict[str, Any]:
            nonlocal seq
            seq += 1
            code, data = gw.handle_scan_solve(
                {"client_id": "full_k6_suite", "client_seq_id": seq, "raw_text": raw_q}
            )
            self.assertEqual(code, 200)
            return data

        # 1) Engine 6 COUNTERS_BLOCKS_3D — 凑十法 9 + 6 = 15
        r1 = solve_text("用凑十法计算：9 + 6 = ?")
        self.assertEqual(r1["status"], "OK")
        self.assertEqual(r1["problem_family"], "COUNTERS_BLOCKS_3D")
        self.assertEqual(r1["solution"]["mode"], "make_ten_add")
        self.assertEqual(r1["solution"]["needToTen"], 1)
        self.assertEqual(r1["solution"]["remAfterMakeTen"], 5)
        self.assertEqual(r1["solution"]["result"], 15)
        self.assertTrue(r1["invariants"]["passed"])

        # 2) Engine 6 COUNTERS_BLOCKS_3D — 破十法 15 - 8 = 7 & 竖式进位 168 + 75 = 243
        r2 = solve_text("15 - 8 = ?")
        self.assertEqual(r2["problem_family"], "COUNTERS_BLOCKS_3D")
        self.assertEqual(r2["solution"]["mode"], "break_ten_sub")
        self.assertEqual(r2["solution"]["result"], 7)

        r2b = solve_text("竖式计算：168 + 75")
        self.assertEqual(r2b["problem_family"], "COUNTERS_BLOCKS_3D")
        self.assertEqual(r2b["solution"]["mode"], "place_value_column")
        self.assertEqual(r2b["solution"]["result"], 243)

        # 3) Engine 6 COUNTERS_BLOCKS_3D — 有余数除法应用题 (23 ÷ 5 = 4盘……3个)
        r3 = solve_text("23个苹果，每盘放5个，能放几盘？还剩几个？")
        self.assertEqual(r3["status"], "OK")
        self.assertEqual(r3["problem_family"], "COUNTERS_BLOCKS_3D")
        self.assertEqual(r3["solution"]["mode"], "equal_division_plates")
        self.assertEqual(r3["solution"]["quotient"], 4)
        self.assertEqual(r3["solution"]["remainder"], 3)
        self.assertTrue(r3["invariants"]["passed"])

        # 4) Engine 7 BAR_FRACTION_3D — 和倍问题 (160棵，3倍多20 -> 35 & 125)
        r4 = solve_text("果园里桃树和梨树共160棵，桃树比梨树的3倍多20棵，梨树和桃树各有多少棵？")
        self.assertEqual(r4["status"], "OK")
        self.assertEqual(r4["problem_family"], "BAR_FRACTION_3D")
        self.assertEqual(r4["solution"]["valueA"], 35)
        self.assertEqual(r4["solution"]["valueB"], 125)
        self.assertTrue(r4["invariants"]["passed"])

        # 5) Engine 7 BAR_FRACTION_3D — 盈亏问题 (每人5颗多10颗，每人8颗少8颗 -> 6人, 40颗)
        r5 = solve_text("老师分糖果，每人分5颗多10颗，每人分8颗少8颗，有几个小朋友？几颗糖？")
        self.assertEqual(r5["status"], "OK")
        self.assertEqual(r5["problem_family"], "BAR_FRACTION_3D")
        self.assertEqual(r5["solution"]["sumDiffVariant"], "surplus_deficit")
        self.assertEqual(r5["solution"]["valueA"], 6)
        self.assertEqual(r5["solution"]["valueB"], 40)

        # 6) Engine 7 BAR_FRACTION_3D — 分数应用题与单位“1”量率对应 (用去 2/5 还剩 18 -> 30)
        r6 = solve_text("一桶纯净水用去 2/5 后还剩 18 升，这桶水原来有多少升？")
        self.assertEqual(r6["status"], "OK")
        self.assertEqual(r6["problem_family"], "BAR_FRACTION_3D")
        self.assertEqual(r6["solution"]["fractionVariant"], "unit_one_discovery")
        self.assertEqual(r6["solution"]["wholeAmount"], 30)
        self.assertEqual(r6["solution"]["partAAmount"], 12)
        self.assertEqual(r6["solution"]["partBAmount"], 18)
        self.assertTrue(r6["invariants"]["passed"])

        # 7) Engine 7 BAR_FRACTION_3D — 工程合做问题 (甲独做6天，乙独做12天 -> 合做4天)
        r7 = solve_text("一项工程，甲独做6天完成，乙独做12天完成，甲乙两人合做几天完成？")
        self.assertEqual(r7["status"], "OK")
        self.assertEqual(r7["problem_family"], "BAR_FRACTION_3D")
        self.assertEqual(r7["solution"]["fractionVariant"], "work_coop")
        self.assertEqual(r7["solution"]["coopDays"], 4)
        self.assertTrue(r7["invariants"]["passed"])

        # 8) Engine 7 BAR_FRACTION_3D — 比和按比例分配 (2:3 调制 250ml -> 100 & 150)
        r8 = solve_text("按 2:3 的比例调制 250 毫升果汁，原汁和水各需要多少毫升？")
        self.assertEqual(r8["status"], "OK")
        self.assertEqual(r8["problem_family"], "BAR_FRACTION_3D")
        self.assertEqual(r8["solution"]["fractionVariant"], "ratio_split")
        self.assertEqual(r8["solution"]["partAAmount"], 100)
        self.assertEqual(r8["solution"]["partBAmount"], 150)

        # 9) Engine 8 BALANCE_LOGIC_3D — 解一元一次方程 (3x + 5 = 20 => x=5; 4x - 6 = 2x + 10 => x=8)
        r9a = solve_text("解方程：3x + 5 = 20")
        self.assertEqual(r9a["status"], "OK")
        self.assertEqual(r9a["problem_family"], "BALANCE_LOGIC_3D")
        self.assertEqual(r9a["solution"]["equationDetail"]["xValue"], 5)

        r9b = solve_text("解方程：4x - 6 = 2x + 10")
        self.assertEqual(r9b["status"], "OK")
        self.assertEqual(r9b["problem_family"], "BALANCE_LOGIC_3D")
        self.assertEqual(r9b["solution"]["equationDetail"]["xValue"], 8)
        self.assertTrue(r9b["invariants"]["passed"])

        # 10) Engine 8 BALANCE_LOGIC_3D — 鸡兔同笼 (35头94脚 -> 兔12只、鸡23只) & 大小船 & 抢答扣分
        r10 = solve_text("鸡兔同笼，共有三十五个头，九十四只脚，问鸡和兔各有多少只？")
        self.assertEqual(r10["status"], "OK")
        self.assertEqual(r10["problem_family"], "BALANCE_LOGIC_3D")
        self.assertEqual(r10["solution"]["chickenRabbitDetail"]["countB"], 12)
        self.assertEqual(r10["solution"]["chickenRabbitDetail"]["countA"], 23)
        self.assertTrue(r10["invariants"]["passed"])

        r10_boat = solve_text("全班42人租10只船正好坐满，大船坐6人，小船坐4人，大船和小船各几只？")
        self.assertEqual(r10_boat["solution"]["chickenRabbitDetail"]["countB"], 1)
        self.assertEqual(r10_boat["solution"]["chickenRabbitDetail"]["countA"], 9)

        r10_quiz = solve_text("知识竞赛共答10道题，答对一题得10分，答错一题倒扣6分，最后共得68分，答对几道题？")
        self.assertEqual(r10_quiz["solution"]["chickenRabbitDetail"]["countB"], 8)

        # 11) Engine 8 BALANCE_LOGIC_3D — 植树问题（两端都栽 & 封闭圆池 & 锯木头）
        r11 = solve_text("在一条全长100米的小路一旁栽树，每隔5米栽一棵（两端都栽），一共要栽多少棵树？")
        self.assertEqual(r11["status"], "OK")
        self.assertEqual(r11["problem_family"], "BALANCE_LOGIC_3D")
        self.assertEqual(r11["solution"]["treePlantingDetail"]["intervals"], 20)
        self.assertEqual(r11["solution"]["treePlantingDetail"]["totalTrees"], 21)

        r11_saw = solve_text("把一根木头锯成5段，每锯一次需要4分钟，一共需要多少分钟？")
        self.assertEqual(r11_saw["problem_family"], "BALANCE_LOGIC_3D")
        self.assertEqual(r11_saw["solution"]["treePlantingDetail"]["totalTrees"], 4)
        self.assertEqual(r11_saw["solution"]["treePlantingDetail"]["totalActionTimeMin"], 16)

        # 12) Engine 9 MOTION_EXTENDED_3D — 火车过桥 (桥300m + 车120m = 420m, 20m/s -> 21s)
        r12 = solve_text("一列火车长120米，每秒行20米，完全通过一座长300米的大桥需要多少秒？")
        self.assertEqual(r12["status"], "OK")
        self.assertEqual(r12["problem_family"], "MOTION_EXTENDED_3D")
        self.assertEqual(r12["solution"]["trainBridgeDetail"]["totalPassDistanceM"], 420)
        self.assertEqual(r12["solution"]["trainBridgeDetail"]["passTimeS"], 21)
        self.assertTrue(r12["invariants"]["passed"])

        # 13) Engine 9 MOTION_EXTENDED_3D — 流水行船（求船速水速 & 往返总时间）
        r13a = solve_text("一条轮船顺水速度是20千米/时，逆水速度是12千米/时，求静水船速和水流速度。")
        self.assertEqual(r13a["status"], "OK")
        self.assertEqual(r13a["problem_family"], "MOTION_EXTENDED_3D")
        self.assertEqual(r13a["solution"]["boatRiverDetail"]["boatStillSpeedKmh"], 16)
        self.assertEqual(r13a["solution"]["boatRiverDetail"]["waterSpeedKmh"], 4)

        r13b = solve_text("甲乙两港相距72千米，静水船速15千米/时，水速3千米/时，小船往返一次需要几小时？")
        self.assertEqual(r13b["solution"]["boatRiverDetail"]["totalTimeH"], 10)

        # 14) Engine 9 MOTION_EXTENDED_3D — 环形跑道（背向相遇 & 同向追及）
        r14a = solve_text("环形跑道一圈长400米，甲每分钟跑85米，乙每分钟跑75米，同时同地背向出发，几分钟首次相遇？")
        self.assertEqual(r14a["problem_family"], "MOTION_EXTENDED_3D")
        self.assertAlmostEqual(r14a["solution"]["circularTrackDetail"]["eventTimeMin"], 2.5, places=3)

        r14b = solve_text("环形跑道周长400米，甲每分钟跑100米，乙每分钟跑60米，两人同时同地同向出发，几分钟甲追上乙？")
        self.assertEqual(r14b["problem_family"], "MOTION_EXTENDED_3D")
        self.assertEqual(r14b["solution"]["circularTrackDetail"]["eventTimeMin"], 10)

        # 15) Engine 9 MOTION_EXTENDED_3D — 先行迟出发相遇 & 到端折返相遇
        r15a = solve_text("甲乙相距590米，甲每分钟走70米，甲先走2分钟后乙以每分钟80米从对面出发，一共历时几分相遇？")
        self.assertEqual(r15a["problem_family"], "MOTION_EXTENDED_3D")
        self.assertEqual(r15a["solution"]["staggeredDetail"]["coWalkTimeMin"], 3)
        self.assertEqual(r15a["solution"]["staggeredDetail"]["totalElapsedMin"], 5)

        r15b = solve_text("全程450米，甲90米/分，乙60米/分，同时同地出发，甲到终点立即折返与乙相遇，几分钟相遇？")
        self.assertEqual(r15b["problem_family"], "MOTION_EXTENDED_3D")
        self.assertEqual(r15b["solution"]["staggeredDetail"]["totalElapsedMin"], 6)

        # 16) Engine 10 PLANE_MORPHER_3D — 圆的面积与圆环面积 & 梯形面积
        r16a = solve_text("一个圆的半径是6厘米，求这个圆的面积是多少平方厘米？")
        self.assertEqual(r16a["status"], "OK")
        self.assertEqual(r16a["problem_family"], "PLANE_MORPHER_3D")
        self.assertAlmostEqual(r16a["solution"]["circleDetail"]["areaSqCm"], 113.04, places=2)
        self.assertTrue(r16a["invariants"]["passed"])

        r16b = solve_text("一个梯形上底4厘米，下底8厘米，高5厘米，求梯形的面积。")
        self.assertEqual(r16b["problem_family"], "PLANE_MORPHER_3D")
        self.assertEqual(r16b["solution"]["doubleDetail"]["singleAreaSqCm"], 30)

        # 17) Engine 10 PLANE_MORPHER_3D — 三角形与多边形内角和
        r17 = solve_text("一个三角形的两个内角分别是65°和45°，求第三个内角是多少度？")
        self.assertEqual(r17["status"], "OK")
        self.assertEqual(r17["problem_family"], "PLANE_MORPHER_3D")
        self.assertEqual(r17["solution"]["angleSumDetail"]["angleCDeg"], 70)
        self.assertTrue(r17["invariants"]["passed"])

        # 18) Engine 11 VOXEL_CONTAINER_3D — 排水法测不规则石块体积 (10 * 8 * 2 = 160 cm³)
        r18 = solve_text("一个长方体水缸长10厘米、宽8厘米，原有水深6厘米，放入一块石头完全浸没后水面上升了2厘米，求石头的体积。")
        self.assertEqual(r18["status"], "OK")
        self.assertEqual(r18["problem_family"], "VOXEL_CONTAINER_3D")
        self.assertEqual(r18["solution"]["displacementDetail"]["stoneVolumeCm3"], 160)
        self.assertTrue(r18["invariants"]["passed"])

        # 19) Engine 11 VOXEL_CONTAINER_3D — 圆锥体积 V = 1/3 Sh (r=3, h=9 -> 84.78 cm³)
        r19 = solve_text("一个圆锥的底面半径是3厘米，高是9厘米，求这个圆锥的体积是多少立方厘米？")
        self.assertEqual(r19["status"], "OK")
        self.assertEqual(r19["problem_family"], "VOXEL_CONTAINER_3D")
        self.assertAlmostEqual(r19["solution"]["conePourDetail"]["coneVolumeCm3"], 84.78, places=2)
        self.assertAlmostEqual(r19["solution"]["conePourDetail"]["cylinderVolumeCm3"], 254.34, places=2)
        self.assertTrue(r19["invariants"]["passed"])

        # 20) Engine 12 DATA_COORDS_3D — 平均数移多补少 & 数对定位 & 小棒找规律
        r20a = solve_text("4个小组分别摘了 8、12、6、10 个南瓜，平均每组摘多少个？")
        self.assertEqual(r20a["status"], "OK")
        self.assertEqual(r20a["problem_family"], "DATA_COORDS_3D")
        self.assertEqual(r20a["solution"]["meanDetail"]["meanValue"], 9)
        self.assertEqual(r20a["solution"]["meanDetail"]["surplusTotal"], 4)
        self.assertTrue(r20a["invariants"]["passed"])

        r20b = solve_text("小明的位置是数对(2, 3)，向右走3格再向后走2格到达终点，终点数对是多少？")
        self.assertEqual(r20b["problem_family"], "DATA_COORDS_3D")
        self.assertEqual(r20b["solution"]["coordsDetail"]["targetCol"], 5)
        self.assertEqual(r20b["solution"]["coordsDetail"]["targetRow"], 5)

        r20c = solve_text("用小棒搭正方形，搭10个相连的正方形需要多少根小棒？")
        self.assertEqual(r20c["problem_family"], "DATA_COORDS_3D")
        self.assertEqual(r20c["solution"]["patternDetail"]["queryResult"], 31)

        # 21) Engine 13 UNIVERSAL_MATH_3D — 握手搭配、购物打折满减、分段水电出租车、最大公因数铺砖、烙饼沏茶、四则混合
        r21_hs = solve_text("5个小朋友聚会，每两人握一次手，一共要握几次手？")
        self.assertEqual(r21_hs["status"], "OK")
        self.assertEqual(r21_hs["problem_family"], "UNIVERSAL_MATH_3D")
        self.assertEqual(r21_hs["solution"]["finalAnswer"], 10)
        self.assertEqual(len(r21_hs["solution"]["nodes"]), 5)
        self.assertEqual(len(r21_hs["solution"]["links"]), 10)
        self.assertTrue(r21_hs["invariants"]["passed"])

        r21_shop = solve_text("一件羽绒服原价300元，先打八折，再参加满200减30活动，实际应付多少元？")
        self.assertEqual(r21_shop["problem_family"], "UNIVERSAL_MATH_3D")
        self.assertEqual(r21_shop["solution"]["finalAnswer"], 210)
        self.assertEqual(r21_shop["solution"]["savedAmount"], 90)
        self.assertGreaterEqual(len(r21_shop["solution"]["bars"]), 2)
        self.assertGreaterEqual(len(r21_shop["solution"]["stepSnapshots"]), 2)

        r21_taxi = solve_text("出租车3千米以内起步价10元，超过3千米的部分每千米2元，乘车行8千米应付多少元？")
        self.assertEqual(r21_taxi["problem_family"], "UNIVERSAL_MATH_3D")
        self.assertEqual(r21_taxi["solution"]["finalAnswer"], 20)

        r21_gcd = solve_text("把长18分米、宽12分米的长方形木板裁成同样大小且没有剩余的最大正方形，正方形边长最大几分米？")
        self.assertEqual(r21_gcd["problem_family"], "UNIVERSAL_MATH_3D")
        self.assertEqual(r21_gcd["solution"]["gcdValue"], 6)
        self.assertEqual(r21_gcd["solution"]["tileCount"], 6)
        self.assertIn("gridTiles", r21_gcd["solution"])

        r21_pan = solve_text("平底锅每次最多放2张饼，烙3张饼每面需要3分钟，最短需要多少分钟？")
        self.assertEqual(r21_pan["problem_family"], "UNIVERSAL_MATH_3D")
        self.assertEqual(r21_pan["solution"]["finalAnswer"], 9)

        r21_expr = solve_text("脱式计算：(125 + 35) × 4 ÷ 8")
        self.assertEqual(r21_expr["problem_family"], "UNIVERSAL_MATH_3D")
        self.assertEqual(r21_expr["solution"]["finalAnswer"], 80)

        # 22) Non-math chat & university calculus still safely fuse as OUT_OF_SCOPE
        r22_chat = solve_text("今天天气真不错，给我讲个笑话吧")
        self.assertEqual(r22_chat["status"], "FUSED_OUT_OF_SCOPE")
        self.assertIsNone(r22_chat["solution"])

        r22_calc = solve_text("求函数 f(x) = x^3 + 2x 的导数与定积分")
        self.assertEqual(r22_calc["status"], "FUSED_OUT_OF_SCOPE")
        self.assertEqual(r22_calc["out_of_scope_reason"], "advanced_higher_math_out_of_elementary_scope")
        self.assertIsNone(r22_calc["solution"])

    def test_30_cross_language_ts_python_engines_6_to_13_schema_and_math_parity(self) -> None:
        """Executes frontend TS solvers for Engines 6..13 via Node+esbuild (read-only) and verifies exact numeric parity with `math_kernel.py`."""
        import shutil
        import subprocess

        from server.solvers_py import solve_by_family

        if shutil.which("node") is None:
            self.skipTest("node binary not available in PATH")

        project_root = Path(__file__).resolve().parent.parent
        node_script = """
        const esbuild = require("esbuild");
        function loadTs(entry) {
          const res = esbuild.buildSync({
            entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false,
          });
          const mod = { exports: {} };
          new Function("exports", "require", "module", res.outputFiles[0].text)(mod.exports, require, mod);
          return mod.exports;
        }
        const na = loadTs("src/core/numberAlgebraSolvers.ts");
        const lm = loadTs("src/core/logicMotionExtSolvers.ts");
        const gs = loadTs("src/core/geometrySolidExtSolvers.ts");
        const du = loadTs("src/core/dataUniversalSolvers.ts");
        console.log(JSON.stringify({
          cb: na.solveCountersBlocks({ mode: "equal_division_plates", operandA: 23, operandB: 5, itemLabel: "苹果", containerLabel: "盘", unitLabel: "个" }),
          bf: na.solveBarFraction({ mode: "fraction_vessel_pie", fractionVariant: "unit_one_discovery", numerator: 2, denominator: 5, knownPartAmount: 18, knownPartKind: "remaining", unitLabel: "升" }),
          bl: lm.solveBalanceLogic({ mode: "chicken_rabbit", totalHeads: 8, totalLegs: 26, animalAName: "鸡", animalALegs: 2, animalBName: "兔", animalBLegs: 4, legUnitLabel: "条腿" }),
          me: lm.solveMotionExtended({ mode: "train_bridge", bridgeLengthM: 300, trainLengthM: 120, trainSpeedMps: 20, structureName: "大桥" }),
          pm: gs.solvePlaneMorpher({ mode: "circle_sectors_rect", radiusCm: 6, isAnnulus: false, sectorCount: 16, piApprox: 3.14, unitLabel: "厘米" }),
          vc: gs.solveVoxelContainer({ mode: "cone_cylinder_pour", radiusCm: 3, heightCm: 9, piApprox: 3.14 }),
          dc: du.solveDataCoords({ mode: "mean_leveling", meanSubMode: "leveling_bars", barValues: [8, 12, 6, 10], unitLabel: "个" }),
          um: du.solveUniversalMath({ archetype: "pairing_handshake", isHandshakeCycle: true, groupACount: 5 }),
        }));
        """
        proc = subprocess.run(
            ["node", "-e", node_script],
            cwd=str(project_root),
            capture_output=True,
            text=True,
            check=True,
        )
        ts = json.loads(proc.stdout)

        py_cb = solve_by_family("COUNTERS_BLOCKS_3D", {"mode": "equal_division_plates", "operandA": 23, "operandB": 5, "itemLabel": "苹果", "containerLabel": "盘", "unitLabel": "个"})
        self.assertEqual(ts["cb"]["quotient"], py_cb["quotient"])
        self.assertEqual(ts["cb"]["remainder"], py_cb["remainder"])

        py_bf = solve_by_family("BAR_FRACTION_3D", {"mode": "fraction_vessel_pie", "fractionVariant": "unit_one_discovery", "numerator": 2, "denominator": 5, "knownPartAmount": 18, "knownPartKind": "remaining", "unitLabel": "升"})
        self.assertEqual(ts["bf"]["wholeAmount"], py_bf["wholeAmount"])
        self.assertEqual(ts["bf"]["partAAmount"], py_bf["partAAmount"])

        py_bl = solve_by_family("BALANCE_LOGIC_3D", {"mode": "chicken_rabbit", "totalHeads": 8, "totalLegs": 26, "animalAName": "鸡", "animalALegs": 2, "animalBName": "兔", "animalBLegs": 4, "legUnitLabel": "条腿"})
        self.assertEqual(ts["bl"]["chickenRabbitDetail"], py_bl["chickenRabbitDetail"])

        py_me = solve_by_family("MOTION_EXTENDED_3D", {"mode": "train_bridge", "bridgeLengthM": 300, "trainLengthM": 120, "trainSpeedMps": 20, "structureName": "大桥"})
        self.assertEqual(ts["me"]["trainBridgeDetail"], py_me["trainBridgeDetail"])

        py_pm = solve_by_family("PLANE_MORPHER_3D", {"mode": "circle_sectors_rect", "radiusCm": 6, "isAnnulus": False, "sectorCount": 16, "piApprox": 3.14, "unitLabel": "厘米"})
        self.assertAlmostEqual(ts["pm"]["circleDetail"]["areaSqCm"], py_pm["circleDetail"]["areaSqCm"], places=4)

        py_vc = solve_by_family("VOXEL_CONTAINER_3D", {"mode": "cone_cylinder_pour", "radiusCm": 3, "heightCm": 9, "piApprox": 3.14})
        self.assertAlmostEqual(ts["vc"]["conePourDetail"]["coneVolumeCm3"], py_vc["conePourDetail"]["coneVolumeCm3"], places=4)

        py_dc = solve_by_family("DATA_COORDS_3D", {"mode": "mean_leveling", "meanSubMode": "leveling_bars", "barValues": [8, 12, 6, 10], "unitLabel": "个"})
        self.assertEqual(ts["dc"]["meanDetail"]["meanValue"], py_dc["meanDetail"]["meanValue"])
        self.assertEqual(ts["dc"]["meanDetail"]["surplusTotal"], py_dc["meanDetail"]["surplusTotal"])

        py_um = solve_by_family("UNIVERSAL_MATH_3D", {"archetype": "pairing_handshake", "isHandshakeCycle": True, "groupACount": 5})
        self.assertEqual(len(ts["um"]["nodes"]), len(py_um["nodes"]))
        self.assertEqual(len(ts["um"]["links"]), len(py_um["links"]))
        self.assertEqual(ts["um"]["bars"][0]["value"], py_um["bars"][0]["value"])

    def test_31_engines_14_to_16_clock_money_shadow_scale_pie_pigeonhole(self) -> None:
        """
        Full-curriculum capstone verification across Engines 14..16 (`CLOCK_TIME_MONEY_3D`,
        `PROTRACTOR_SHADOW_3D`, `PIE_PIGEONHOLE_3D`) covering all 6 sub-domains, exact arithmetic,
        16/16 engine flags, and tamper-proof scene invariant circuit breakers.
        """
        gw = PopbookGatewayService()
        flags = gw.get_engine_flags()["engines"]
        self.assertEqual(len(flags), 17)
        for eng_id in ("CLOCK_TIME_MONEY_3D", "PROTRACTOR_SHADOW_3D", "PIE_PIGEONHOLE_3D"):
            self.assertIn(eng_id, flags)
            self.assertTrue(flags[eng_id]["is_enabled"])

        seq = 500

        def solve_text(raw_q: str) -> Dict[str, Any]:
            nonlocal seq
            seq += 1
            code, data = gw.handle_scan_solve(
                {"client_id": "capstone_14_16", "client_seq_id": seq, "raw_text": raw_q}
            )
            self.assertEqual(code, 200)
            return data

        # ====================================================================
        # 1. Engine 14: CLOCK_TIME_MONEY_3D — 钟表经过时间、指针夹角与人民币元角分
        # ====================================================================
        # 1a) 钟表经过时间（求经过分钟）: 上午8:40到9:25 -> 45 分钟
        r_clk1 = solve_text("上午8:40到9:25经过了多少分钟？")
        self.assertEqual(r_clk1["status"], "OK")
        self.assertEqual(r_clk1["problem_family"], "CLOCK_TIME_MONEY_3D")
        self.assertEqual(r_clk1["solution"]["mode"], "clock_elapsed")
        self.assertEqual(r_clk1["solution"]["elapsedMinutes"], 45)
        self.assertTrue(r_clk1["invariants"]["passed"])

        # 1b) 钟表经过时间（已知起始时刻与经过时长求结束时刻）: 14时20分 + 55分钟 -> 15时15分
        r_clk2 = solve_text("14时20分经过55分钟是几时几分？")
        self.assertEqual(r_clk2["status"], "OK")
        self.assertEqual(r_clk2["problem_family"], "CLOCK_TIME_MONEY_3D")
        self.assertEqual(r_clk2["solution"]["mode"], "clock_elapsed")
        self.assertEqual(r_clk2["solution"]["endHour"], 15)
        self.assertEqual(r_clk2["solution"]["endMinute"], 15)
        self.assertEqual(r_clk2["solution"]["endTimeText"], "15时15分")
        self.assertTrue(r_clk2["invariants"]["passed"])

        # 1c) 钟面时针与分针夹角（|30*3 + 0.5*30 - 6*30| = |105 - 180| = 75° <= 180°）& 跨180°取劣角 (9:10 -> |275 - 60| = 215° -> 145°)
        r_ang1 = solve_text("3点30分时针和分针夹角是多少度？")
        self.assertEqual(r_ang1["status"], "OK")
        self.assertEqual(r_ang1["problem_family"], "CLOCK_TIME_MONEY_3D")
        self.assertEqual(r_ang1["solution"]["mode"], "clock_angle")
        self.assertEqual(r_ang1["solution"]["hourHandDeg"], 105)
        self.assertEqual(r_ang1["solution"]["minuteHandDeg"], 180)
        self.assertEqual(r_ang1["solution"]["smallerAngleDeg"], 75)
        self.assertEqual(r_ang1["solution"]["angleType"], "锐角")
        self.assertTrue(r_ang1["invariants"]["passed"])

        r_ang2 = solve_text("9点10分时针和分针夹角是多少度？")
        self.assertEqual(r_ang2["solution"]["rawDiffDeg"], 215)
        self.assertEqual(r_ang2["solution"]["smallerAngleDeg"], 145)
        self.assertEqual(r_ang2["solution"]["angleType"], "钝角")
        self.assertTrue(r_ang2["invariants"]["passed"])

        # 1d) 人民币元角分付钱找零（16元8角 = 1680分，付20元 = 2000分 -> 找回 320分 = 3元2角）& 单位换算
        r_rmb = solve_text("一本故事书16元8角，付20元应找回多少？")
        self.assertEqual(r_rmb["status"], "OK")
        self.assertEqual(r_rmb["problem_family"], "CLOCK_TIME_MONEY_3D")
        self.assertEqual(r_rmb["solution"]["mode"], "rmb_money")
        self.assertEqual(r_rmb["solution"]["priceFen"], 1680)
        self.assertEqual(r_rmb["solution"]["paidFen"], 2000)
        self.assertEqual(r_rmb["solution"]["changeFen"], 320)
        self.assertEqual(r_rmb["solution"]["yuan"], 3)
        self.assertEqual(r_rmb["solution"]["jiao"], 2)
        self.assertEqual(r_rmb["solution"]["fen"], 0)
        self.assertEqual(r_rmb["solution"]["yuanJiaoFenText"], "3元2角")
        self.assertGreaterEqual(len(r_rmb["solution"]["billsAndCoins"]), 2)
        self.assertTrue(r_rmb["invariants"]["passed"])

        r_rmb_conv = solve_text("人民币换算：8元6角5分等于多少分？")
        self.assertEqual(r_rmb_conv["problem_family"], "CLOCK_TIME_MONEY_3D")
        self.assertEqual(r_rmb_conv["solution"]["resultFen"], 865)

        # ====================================================================
        # 2. Engine 15: PROTRACTOR_SHADOW_3D — 量角余补对顶角、复合阴影面积与比例尺
        # ====================================================================
        # 2a) 角的度量、余角补角对顶角与锐角/钝角分类
        r_prot1 = solve_text("已知一个角是35°，求它的余角和补角各是多少度？它是什么角？")
        self.assertEqual(r_prot1["status"], "OK")
        self.assertEqual(r_prot1["problem_family"], "PROTRACTOR_SHADOW_3D")
        self.assertEqual(r_prot1["solution"]["mode"], "angle_protractor")
        self.assertEqual(r_prot1["solution"]["angleType"], "锐角")
        self.assertEqual(r_prot1["solution"]["complementDeg"], 55)
        self.assertEqual(r_prot1["solution"]["supplementDeg"], 145)
        self.assertEqual(r_prot1["solution"]["verticalOppositeDeg"], 35)
        self.assertTrue(r_prot1["invariants"]["passed"])

        r_prot2 = solve_text("两条直线相交，已知∠1=130°，它的对顶角和邻补角各是多少度？")
        self.assertEqual(r_prot2["solution"]["angleType"], "钝角")
        self.assertIsNone(r_prot2["solution"]["complementDeg"])
        self.assertEqual(r_prot2["solution"]["supplementDeg"], 50)
        self.assertEqual(r_prot2["solution"]["verticalOppositeDeg"], 130)

        # 2b) 六年级复合阴影面积：外方内圆 (0.86r²)、外圆内方 (1.14r²)、叶形/橄榄形重叠 (0.57a²)
        r_sh_sq = solve_text("外方内圆：在边长10厘米的正方形内画一个最大的圆，求四角阴影部分的面积。")
        self.assertEqual(r_sh_sq["status"], "OK")
        self.assertEqual(r_sh_sq["problem_family"], "PROTRACTOR_SHADOW_3D")
        self.assertEqual(r_sh_sq["solution"]["shadowVariant"], "square_inscribed_circle")
        self.assertEqual(r_sh_sq["solution"]["radiusCm"], 5)
        self.assertAlmostEqual(r_sh_sq["solution"]["outerAreaSqCm"], 100.0, places=3)
        self.assertAlmostEqual(r_sh_sq["solution"]["innerAreaSqCm"], 78.5, places=3)
        self.assertAlmostEqual(r_sh_sq["solution"]["shadedAreaSqCm"], 21.5, places=3)
        self.assertTrue(r_sh_sq["invariants"]["passed"])

        r_sh_cir = solve_text("外圆内方：在一个半径5厘米的圆内画一个最大的正方形，求阴影部分的面积。")
        self.assertEqual(r_sh_cir["status"], "OK")
        self.assertEqual(r_sh_cir["problem_family"], "PROTRACTOR_SHADOW_3D")
        self.assertEqual(r_sh_cir["solution"]["shadowVariant"], "circle_inscribed_square")
        self.assertAlmostEqual(r_sh_cir["solution"]["outerAreaSqCm"], 78.5, places=3)
        self.assertAlmostEqual(r_sh_cir["solution"]["innerAreaSqCm"], 50.0, places=3)
        self.assertAlmostEqual(r_sh_cir["solution"]["shadedAreaSqCm"], 28.5, places=3)
        self.assertTrue(r_sh_cir["invariants"]["passed"])

        r_sh_leaf = solve_text("边长10厘米的正方形内有两个四分之一圆重叠成叶形阴影，求阴影部分面积。")
        self.assertEqual(r_sh_leaf["status"], "OK")
        self.assertEqual(r_sh_leaf["problem_family"], "PROTRACTOR_SHADOW_3D")
        self.assertEqual(r_sh_leaf["solution"]["shadowVariant"], "leaf_lens_overlap")
        self.assertAlmostEqual(r_sh_leaf["solution"]["shadedAreaSqCm"], 57.0, places=3)
        self.assertTrue(r_sh_leaf["invariants"]["passed"])

        # 2c) 比例尺换算（已知图上求实际千米 & 已知实际千米求图上厘米）
        r_sc1 = solve_text("比例尺 1:500000，图上距离 4 厘米，实际距离多少千米？")
        self.assertEqual(r_sc1["status"], "OK")
        self.assertEqual(r_sc1["problem_family"], "PROTRACTOR_SHADOW_3D")
        self.assertEqual(r_sc1["solution"]["mode"], "scale_map")
        self.assertEqual(r_sc1["solution"]["actualDistanceCm"], 2000000)
        self.assertEqual(r_sc1["solution"]["actualDistanceKm"], 20)
        self.assertEqual(r_sc1["solution"]["targetValue"], 20)
        self.assertTrue(r_sc1["invariants"]["passed"])

        r_sc2 = solve_text("比例尺 1:500000，甲乙两地实际距离 20 千米，图上距离多少厘米？")
        self.assertEqual(r_sc2["status"], "OK")
        self.assertEqual(r_sc2["problem_family"], "PROTRACTOR_SHADOW_3D")
        self.assertEqual(r_sc2["solution"]["mapDistanceCm"], 4)
        self.assertTrue(r_sc2["invariants"]["passed"])

        # ====================================================================
        # 3. Engine 16: PIE_PIGEONHOLE_3D — 扇形统计图、鸽巢抽屉最不利与周期质因数
        # ====================================================================
        # 3a) 扇形统计图圆心角与百分比反求总量 (25% -> 90°, 80本 -> 总共320本)
        r_pie = solve_text("扇形统计图中文艺书占 25%，对应圆心角多少度；若文艺书有 80 本，总共有多少本书？")
        self.assertEqual(r_pie["status"], "OK")
        self.assertEqual(r_pie["problem_family"], "PIE_PIGEONHOLE_3D")
        self.assertEqual(r_pie["solution"]["mode"], "pie_chart")
        self.assertEqual(r_pie["solution"]["percent"], 25)
        self.assertEqual(r_pie["solution"]["centralAngleDeg"], 90)
        self.assertEqual(r_pie["solution"]["partAmount"], 80)
        self.assertEqual(r_pie["solution"]["totalAmount"], 320)
        self.assertTrue(r_pie["invariants"]["passed"])

        # 3b) 鸽巢原理（7本书放进3个抽屉 -> 至少3本）& 摸同色球最不利原则（3种颜色保证4个同色 -> 3*(4-1)+1 = 10个）
        r_ph1 = solve_text("把 7 本书放进 3 个抽屉，总有一个抽屉至少放几本？")
        self.assertEqual(r_ph1["status"], "OK")
        self.assertEqual(r_ph1["problem_family"], "PIE_PIGEONHOLE_3D")
        self.assertEqual(r_ph1["solution"]["mode"], "pigeonhole")
        self.assertEqual(r_ph1["solution"]["pigeonholeVariant"], "distribute_into_drawers")
        self.assertEqual(r_ph1["solution"]["atLeastCount"], 3)
        self.assertTrue(r_ph1["invariants"]["passed"])

        r_ph2 = solve_text("袋子里有红、黄、蓝3种颜色的球各10个，至少摸出几个球才能保证有4个同色的球？")
        self.assertEqual(r_ph2["status"], "OK")
        self.assertEqual(r_ph2["problem_family"], "PIE_PIGEONHOLE_3D")
        self.assertEqual(r_ph2["solution"]["pigeonholeVariant"], "worst_case_draw")
        self.assertEqual(r_ph2["solution"]["worstCaseCount"], 9)
        self.assertEqual(r_ph2["solution"]["guaranteedCount"], 10)
        self.assertTrue(r_ph2["invariants"]["passed"])

        # 3c) 周期余数推演（红黄蓝绿循环第38个 -> 38 = 9*4 + 2 -> 黄）& 质因数分解（60 = 2 × 2 × 3 × 5）
        r_cyc = solve_text("按红黄蓝绿循环排列第 38 个是什么颜色？")
        self.assertEqual(r_cyc["status"], "OK")
        self.assertEqual(r_cyc["problem_family"], "PIE_PIGEONHOLE_3D")
        self.assertEqual(r_cyc["solution"]["mode"], "cycle_prime")
        self.assertEqual(r_cyc["solution"]["cyclePrimeVariant"], "periodic_cycle")
        self.assertEqual(r_cyc["solution"]["periodLen"], 4)
        self.assertEqual(r_cyc["solution"]["fullCycles"], 9)
        self.assertEqual(r_cyc["solution"]["remainder"], 2)
        self.assertEqual(r_cyc["solution"]["targetItem"], "黄")
        self.assertTrue(r_cyc["invariants"]["passed"])

        r_pf = solve_text("把 60 分解质因数")
        self.assertEqual(r_pf["status"], "OK")
        self.assertEqual(r_pf["problem_family"], "PIE_PIGEONHOLE_3D")
        self.assertEqual(r_pf["solution"]["cyclePrimeVariant"], "prime_factorization")
        self.assertEqual(r_pf["solution"]["primeFactors"], [2, 2, 3, 5])
        self.assertEqual(r_pf["solution"]["factorizationFormula"], "60 = 2 × 2 × 3 × 5")
        self.assertEqual(r_pf["solution"]["divisorCount"], 12)
        self.assertTrue(r_pf["invariants"]["passed"])

        # 4) Verify invariant circuit breaker catches tampered solutions across Engines 14..16
        bad_clk = copy.deepcopy(r_ang1["solution"])
        bad_clk["smallerAngleDeg"] = 210  # Violates <= 180° minor angle law
        self.assertFalse(verify_scene_invariants("CLOCK_TIME_MONEY_3D", r_ang1["params"], bad_clk)["passed"])

        bad_sh = copy.deepcopy(r_sh_sq["solution"])
        bad_sh["shadedAreaSqCm"] = 50.0  # Violates outer - inner == shaded
        self.assertFalse(verify_scene_invariants("PROTRACTOR_SHADOW_3D", r_sh_sq["params"], bad_sh)["passed"])

        bad_pf = copy.deepcopy(r_pf["solution"])
        bad_pf["primeFactors"] = [4, 3, 5]  # 4 is composite -> violates primality invariant!
        self.assertFalse(verify_scene_invariants("PIE_PIGEONHOLE_3D", r_pf["params"], bad_pf)["passed"])

    # ========================================================================
    # 8. Production Volcengine Ark Integration, .env Loader & Dual-Insurance Fusion Tests
    # ========================================================================

    def test_32_dotenv_loader_and_gitignore_secret_protection(self) -> None:
        import os
        from unittest.mock import patch
        from server.vlm_adapter import VLM_EXTRACTION_SYSTEM_PROMPT, _load_dotenv_if_present

        project_root = Path(__file__).resolve().parent.parent
        gitignore_text = (project_root / ".gitignore").read_text(encoding="utf-8")
        for pattern in (".env", ".env.*", "*.local"):
            self.assertIn(pattern, gitignore_text)

        # Verify all 16 engine families + extracted_stem_text are declared in VLM_EXTRACTION_SYSTEM_PROMPT
        for fam in SUPPORTED_FAMILIES:
            self.assertIn(fam, VLM_EXTRACTION_SYSTEM_PROMPT)
        self.assertIn("extracted_stem_text", VLM_EXTRACTION_SYSTEM_PROMPT)

        # Verify real 2026 Ark multimodal model list & .env default
        self.assertEqual(
            list(DualVLMAdapter.ARK_MODEL_CANDIDATES),
            [
                "doubao-seed-2-1-lite-260915",
                "doubao-seed-2-1-pro-260915",
                "doubao-seed-2-0-lite-260428",
                "doubao-seed-2-0-mini-260428",
                "kimi-k3-1-pro-261024",
                "deepseek-v4-1-flash-261017",
                "glm-5-3-flash-260828",
            ],
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            env_file = Path(tmpdir) / ".env"
            env_file.write_text(
                "# Comment line\n"
                "\n"
                "ARK_API_KEY=ark-unit-test-dummy-key\n"
                "export ARK_VLM_MODEL=\"doubao-seed-2-1-lite-260915\"\n"
                "DASHSCOPE_API_KEY='sk-dummy-bailian' # inline comment ignored inside quotes\n",
                encoding="utf-8",
            )
            with patch.dict(os.environ, {"ARK_VLM_MODEL": "preset-override-model"}, clear=True):
                loaded = _load_dotenv_if_present(env_file)
                self.assertEqual(loaded["ARK_API_KEY"], "ark-unit-test-dummy-key")
                self.assertEqual(os.environ["ARK_API_KEY"], "ark-unit-test-dummy-key")
                self.assertEqual(os.environ["DASHSCOPE_API_KEY"], "sk-dummy-bailian")
                # Pre-existing non-empty env var MUST NOT be overwritten
                self.assertEqual(os.environ["ARK_VLM_MODEL"], "preset-override-model")

    def test_33_ark_model_candidate_400_404_fallback_vs_timeout_fast_fail(self) -> None:
        attempted_models: List[str] = []

        def model_fallback_transport(
            url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float
        ) -> Dict[str, Any]:
            m = payload["model"]
            attempted_models.append(m)
            if m in ("doubao-seed-2-1-lite-260915", "doubao-seed-2-1-pro-260915"):
                err_body = io.BytesIO(
                    b'{"error":{"code":"ModelNotOpen","message":"The model is not activated"}}'
                )
                raise urllib.error.HTTPError(url, 404 if "lite" in m else 400, "ModelNotOpen", hdrs=None, fp=err_body)
            return {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "problem_family": "CLOCK_TIME_MONEY_3D",
                                    "confidence": 0.96,
                                    "extracted_stem_text": "上午8:40到9:25经过了多少分钟？",
                                    "params": {"mode": "clock_elapsed", "startHour": 8, "startMinute": 40, "endHour": 9, "endMinute": 25},
                                },
                                ensure_ascii=False,
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 1420, "completion_tokens": 210},
            }

        adapter = DualVLMAdapter(
            dashscope_api_key="",
            ark_api_key="ark-test-candidate-key",
            ark_model="doubao-seed-2-1-lite-260915",
            http_transport=model_fallback_transport,
        )
        res = adapter.extract_conditions(image_base64_or_url="https://example.com/hw.jpg")
        self.assertEqual(
            attempted_models,
            [
                "doubao-seed-2-1-lite-260915",
                "doubao-seed-2-1-pro-260915",
                "doubao-seed-2-0-lite-260428",
            ],
        )
        self.assertEqual(res.model, "doubao-seed-2-0-lite-260428")
        self.assertEqual(adapter.ark_model, "doubao-seed-2-0-lite-260428")
        self.assertEqual(res.extracted_stem_text, "上午8:40到9:25经过了多少分钟？")

        # Network timeout MUST NOT retry across multiple candidate models!
        timeout_calls: List[str] = []

        def timeout_transport(
            url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float
        ) -> Dict[str, Any]:
            timeout_calls.append(payload["model"])
            raise urllib.error.URLError("timed out connecting to ark.cn-beijing.volces.com")

        adapter_timeout = DualVLMAdapter(
            dashscope_api_key="",
            ark_api_key="ark-test-timeout-key",
            ark_model="doubao-seed-2-1-lite-260915",
            http_transport=timeout_transport,
        )
        with self.assertRaises(urllib.error.URLError):
            adapter_timeout.extract_conditions(image_base64_or_url="https://example.com/hw.jpg")
        self.assertEqual(len(timeout_calls), 1)

    def test_33b_bailian_vlm_403_model_candidate_fallback_and_non_volces_error_message(self) -> None:
        from unittest import mock

        # 1) Default Bailian VLM model is fast `qwen3.8-flash` (not deprecated 403 `qwen-vl-max-latest`)
        with mock.patch.dict(os.environ, {"DASHSCOPE_VLM_MODEL": ""}):
            default_adapter = DualVLMAdapter(dashscope_api_key="", ark_api_key="")
            self.assertEqual(default_adapter.bailian_model, "qwen3.8-flash")
            self.assertEqual(
                default_adapter.BAILIAN_MODEL_CANDIDATES,
                ("qwen3.8-flash", "qwen3-vl-plus", "qwen3.5-flash", "qwen3.5-plus"),
            )

        # 2) HTTP 403 Access denied on `qwen-vl-max-latest` auto-switches to `qwen3.8-flash` with enable_thinking=False & 0 volces.com calls
        attempted_calls: List[Tuple[str, str]] = []

        def bailian_403_fallback_transport(
            url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float
        ) -> Dict[str, Any]:
            model = str(payload["model"])
            attempted_calls.append((url, model))
            self.assertIn("dashscope.aliyuncs.com", url)
            self.assertNotIn("volces.com", url)
            self.assertIs(payload.get("enable_thinking"), False)
            if model == "qwen-vl-max-latest":
                fp = io.BytesIO(b'{"error":{"code":"AccessDenied","message":"Access denied to qwen-vl-max-latest"}}')
                raise urllib.error.HTTPError(url, 403, "Forbidden", hdrs=None, fp=fp)
            return {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "problem_family": "COUNTERS_BLOCKS_3D",
                                    "confidence": 0.96,
                                    "extracted_stem_text": "8 + 4 = 12",
                                    "params": {
                                        "mode": "make_ten_add",
                                        "operation": "add",
                                        "operandA": 8,
                                        "operandB": 4,
                                        "itemLabel": "小棒",
                                        "unitLabel": "根",
                                    },
                                },
                                ensure_ascii=False,
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 980, "completion_tokens": 140},
            }

        adapter_403 = DualVLMAdapter(
            dashscope_api_key="test-dashscope-key",
            ark_api_key="test-ark-never-called",
            bailian_model="qwen-vl-max-latest",
            http_transport=bailian_403_fallback_transport,
        )
        res = adapter_403.extract_conditions(image_base64_or_url="https://example.com/hw.jpg")
        self.assertEqual([m for _, m in attempted_calls], ["qwen-vl-max-latest", "qwen3.8-flash"])
        self.assertEqual(res.provider, "bailian_qwen_vl")
        self.assertEqual(res.model, "qwen3.8-flash")
        self.assertEqual(adapter_403.bailian_model, "qwen3.8-flash")
        self.assertEqual(res.extracted_stem_text, "8 + 4 = 12")
        self.assertTrue(all("volces.com" not in u for u, _ in attempted_calls))

        # 3) `solve_realtime_declarative` also auto-switches on HTTP 403 with 0 volces.com calls
        decl_models: List[str] = []

        def bailian_decl_403_transport(
            url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float
        ) -> Dict[str, Any]:
            self.assertIn("dashscope.aliyuncs.com", url)
            m = str(payload["model"])
            decl_models.append(m)
            if m == "qwen-vl-max-latest":
                fp = io.BytesIO(b'{"error":{"code":"AccessDenied","message":"Access denied"}}')
                raise urllib.error.HTTPError(url, 403, "Forbidden", hdrs=None, fp=fp)
            return {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "status": "SOLVED",
                                    "extracted_stem_text": "一共有 9 个苹果，吃掉 3 个，还剩几个？",
                                    "title": "苹果减法",
                                    "unitLabel": "个",
                                    "bars": [{"label": "原有", "value": 9}, {"label": "剩余", "value": 6}],
                                    "stepSnapshots": [
                                        {"label": "列式计算", "formula": "9 - 3 = 6", "description": "原有9个，吃掉3个剩6个。"}
                                    ],
                                    "summaryText": "还剩 6 个苹果",
                                    "fullAnswerText": "9 减 3 等于 6，还剩 6 个苹果。",
                                },
                                ensure_ascii=False,
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 800, "completion_tokens": 210},
            }

        adapter_decl = DualVLMAdapter(
            dashscope_api_key="test-dashscope-key",
            ark_api_key="",
            bailian_model="qwen-vl-max-latest",
            http_transport=bailian_decl_403_transport,
        )
        res_decl = adapter_decl.solve_realtime_declarative(
            image_base64_or_url="https://example.com/hw.jpg",
            stem_text="一共有 9 个苹果，吃掉 3 个，还剩几个？",
        )
        self.assertIsNotNone(res_decl)
        assert res_decl is not None
        self.assertEqual(decl_models, ["qwen-vl-max-latest", "qwen3.8-flash"])
        self.assertEqual(res_decl.provider, "bailian_qwen_vl")
        self.assertEqual(res_decl.model, "qwen3.8-flash")

        # 4) Non-volces.com Bailian timeout in `handle_scan_solve` shows friendly message WITHOUT `volces.com`
        def bailian_timeout_transport(
            url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float
        ) -> Dict[str, Any]:
            raise TimeoutError("Read timed out waiting for dashscope.aliyuncs.com")

        gw_bailian_err = PopbookGatewayService(
            vlm_adapter=DualVLMAdapter(
                dashscope_api_key="test-dashscope-key",
                ark_api_key="",
                http_transport=bailian_timeout_transport,
            )
        )
        code_b, resp_b = gw_bailian_err.handle_scan_solve(
            {
                "client_id": "bailian_err_cli",
                "client_seq_id": 1,
                "image_base64": "https://example.com/real_photo.jpg",
            }
        )
        self.assertEqual(code_b, 200)
        self.assertEqual(resp_b["route_path"], "VLM_NETWORK_ERROR")
        self.assertNotIn("volces.com", resp_b["ui_message"])
        self.assertIn("手动框选单题", resp_b["ui_message"])
        self.assertIn("手输文字题", resp_b["ui_message"])
        self.assertEqual(resp_b["telemetry"]["vlm_provider"], "bailian_qwen_vl")

    def test_34_scan_solve_vlm_network_graceful_degrade_and_extracted_stem_dual_insurance(self) -> None:
        # 1a) Graceful HTTP 200 VLM_NETWORK_ERROR when external VLM times out (never HTTP 500, never leaks key)
        def failing_vlm_transport(
            url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float
        ) -> Dict[str, Any]:
            raise TimeoutError("Proxy tunnel timeout for ark-secret-should-be-redacted on volces.com")

        failing_adapter = DualVLMAdapter(
            dashscope_api_key="",
            ark_api_key="ark-secret-should-be-redacted",
            http_transport=failing_vlm_transport,
        )
        gw_net_err = PopbookGatewayService(vlm_adapter=failing_adapter)
        code_err, resp_err = gw_net_err.handle_scan_solve(
            {
                "client_id": "net_err_client",
                "client_seq_id": 1,
                "image_base64": "https://example.com/real_photo.jpg",
            }
        )
        self.assertEqual(code_err, 200)
        self.assertEqual(resp_err["status"], "FUSED_OUT_OF_SCOPE")
        self.assertEqual(resp_err["route_path"], "VLM_NETWORK_ERROR")
        self.assertIsNone(resp_err["solution"])
        self.assertNotIn("volces.com", resp_err["ui_message"])
        self.assertIn("手输文字题", resp_err["ui_message"])
        self.assertNotIn("ark-secret-should-be-redacted", json.dumps(resp_err, ensure_ascii=False))
        self.assertIn("recommended_course", resp_err)

        # 1b) Friendly user-facing guidance (never exposes internal volces/ARK_VLM_MODEL/Doubao jargon!)
        def all_not_open_transport(
            url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float
        ) -> Dict[str, Any]:
            fp = io.BytesIO(
                b'{"error":{"code":"ModelNotOpen","message":"Your account has not activated the model"}}'
            )
            raise urllib.error.HTTPError(url, 404, "Not Found", hdrs=None, fp=fp)

        gw_not_open = PopbookGatewayService(
            vlm_adapter=DualVLMAdapter(
                dashscope_api_key="",
                ark_api_key="ark-secret-should-be-redacted",
                http_transport=all_not_open_transport,
            )
        )
        code_no, resp_no = gw_not_open.handle_scan_solve(
            {
                "client_id": "not_open_client",
                "client_seq_id": 1,
                "image_base64": "https://example.com/real_photo.jpg",
            }
        )
        self.assertEqual(code_no, 200)
        self.assertEqual(resp_no["status"], "FUSED_OUT_OF_SCOPE")
        self.assertEqual(resp_no["route_path"], "VLM_NETWORK_ERROR")
        self.assertEqual(resp_no["out_of_scope_reason"], "vlm_model_not_open")
        self.assertNotIn("volces.com", resp_no["ui_message"])
        self.assertNotIn("ARK_VLM_MODEL", resp_no["ui_message"])
        self.assertIn("手输文字题", resp_no["ui_message"])
        self.assertNotIn("ark-secret-should-be-redacted", json.dumps(resp_no, ensure_ascii=False))

        # 2) Dual-insurance: VLM returns `extracted_stem_text` with empty or misnamed `params` -> rescued by deterministic text parser!
        gw = PopbookGatewayService()
        rescue_cases = [
            (
                {
                    "problem_family": "CLOCK_TIME_MONEY_3D",
                    "confidence": 0.95,
                    "extracted_stem_text": "一本故事书16元8角，付20元应找回多少？",
                    "params": {},  # Empty params from VLM
                },
                "CLOCK_TIME_MONEY_3D",
                lambda sol: sol["changeFen"] == 320 and sol["yuanJiaoFenText"] == "3元2角",
            ),
            (
                {
                    "problem_family": "BALANCE_LOGIC_3D",
                    "confidence": 0.94,
                    "extracted_stem_text": "鸡兔同笼，共有35个头，94只脚，问鸡和兔各有多少只？",
                    "params": {"heads": 35, "legs": 94},  # Misnamed keys that would otherwise miss chicken_rabbit
                },
                "BALANCE_LOGIC_3D",
                lambda sol: sol["chickenRabbitDetail"]["countA"] == 23 and sol["chickenRabbitDetail"]["countB"] == 12,
            ),
            (
                {
                    "problem_family": "OUT_OF_SCOPE",  # VLM mistakenly thought delayed pursuit was out of scope
                    "confidence": 0.88,
                    "extracted_stem_text": "笑笑以60米/分从家步行去图书馆，走了8分钟后淘气骑车以180米/分从同地出发去追笑笑",
                    "params": {},
                },
                "MOTION_EXTENDED_3D",
                lambda sol: sol["staggeredDetail"]["totalElapsedMin"] == 12,
            ),
            (
                {
                    "problem_family": "PROTRACTOR_SHADOW_3D",
                    "confidence": 0.93,
                    "extracted_stem_text": "外方内圆：在边长10厘米的正方形内画一个最大的圆，求四角阴影部分的面积。",
                    "params": {"side": 10},
                },
                "PROTRACTOR_SHADOW_3D",
                lambda sol: abs(sol["shadedAreaSqCm"] - 21.5) < 1e-3,
            ),
            (
                {
                    "problem_family": "PIE_PIGEONHOLE_3D",
                    "confidence": 0.95,
                    "extracted_stem_text": "袋子里有红、黄、蓝3种颜色的球各10个，至少摸出几个球才能保证有4个同色的球？",
                    "params": {},
                },
                "PIE_PIGEONHOLE_3D",
                lambda sol: sol["guaranteedCount"] == 10,
            ),
        ]

        for idx, (mock_vlm, expected_fam, check_fn) in enumerate(rescue_cases, start=1):
            code_ok, resp_ok = gw.handle_scan_solve(
                {
                    "client_id": "dual_insurance_client",
                    "client_seq_id": idx,
                    "mock_vlm_payload": mock_vlm,
                }
            )
            self.assertEqual(code_ok, 200)
            self.assertEqual(resp_ok["status"], "OK", f"Case {idx} failed dual-insurance solve: {resp_ok}")
            self.assertEqual(resp_ok["route_path"], "VLM_SOLVED")
            self.assertEqual(resp_ok["problem_family"], expected_fam)
            self.assertEqual(resp_ok["stem_text"], mock_vlm["extracted_stem_text"])
            self.assertTrue(resp_ok["invariants"]["passed"])
            self.assertTrue(resp_ok["telemetry"].get("text_fallback_used"))
            self.assertTrue(check_fn(resp_ok["solution"]), f"Unexpected solution on case {idx}: {resp_ok['solution']}")

    def test_35_cuboid_roll_stamp_strict_phash_no_silent_fallback_and_4_photo_guards(self) -> None:
        import shutil
        import subprocess

        # 1) Offline stub with no mock_payload and empty stem_hint MUST return OUT_OF_SCOPE (vlm_not_configured_for_image)
        zero_key_adapter = DualVLMAdapter(dashscope_api_key="", ark_api_key="")
        stub_res = zero_key_adapter.extract_conditions(image_base64_or_url="https://example.com/unseen_photo.jpg")
        self.assertEqual(stub_res.problem_family, "OUT_OF_SCOPE")
        self.assertEqual(stub_res.out_of_scope_reason, "vlm_not_configured_for_image")

        # 2) Doubao thinking={"type":"disabled"}, max_tokens=900, timeout>=18s, and 400 retry stripping thinking
        captured_payloads: List[Dict[str, Any]] = []
        captured_timeouts: List[float] = []

        def thinking_retry_transport(
            url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float
        ) -> Dict[str, Any]:
            captured_payloads.append(copy.deepcopy(payload))
            captured_timeouts.append(timeout)
            if "thinking" in payload:
                fp = io.BytesIO(b'{"error":{"code":"InvalidParameter","message":"thinking is not supported"}}')
                raise urllib.error.HTTPError(url, 400, "Bad Request", hdrs=None, fp=fp)
            return {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "problem_family": "CUBE_ROLL_STAMP",
                                    "confidence": 0.96,
                                    "extracted_stem_text": "想一想，若这个盒子在纸上沿一个方向滚动，接下来印出的面会是什么样的？换一个方向呢？",
                                    "params": {
                                        "solidKind": "cuboid",
                                        "boxDims": [1, 0.55, 1],
                                        "steps": ["E", "E", "E"],
                                        "altDirectionDemo": True,
                                    },
                                },
                                ensure_ascii=False,
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 1100, "completion_tokens": 190},
            }

        ark_adapter = DualVLMAdapter(
            dashscope_api_key="",
            ark_api_key="ark-test-thinking-key",
            http_transport=thinking_retry_transport,
        )
        r_think = ark_adapter.extract_conditions(image_base64_or_url="https://example.com/cuboid.jpg")
        self.assertEqual(len(captured_payloads), 2)
        self.assertEqual(captured_payloads[0].get("thinking"), {"type": "disabled"})
        self.assertGreaterEqual(int(captured_payloads[0].get("max_tokens", 0)), 900)
        self.assertGreaterEqual(captured_timeouts[0], 18.0)
        self.assertNotIn("thinking", captured_payloads[1])
        self.assertEqual(r_think.problem_family, "CUBE_ROLL_STAMP")

        # 3) Strict Tier-1 pHash guard (best_dist <= 2 when real VLM key configured)
        gw_with_vlm = PopbookGatewayService(vlm_adapter=ark_adapter)
        base_grid = [ [float(v) for v in row] for row in gw_with_vlm.canonical_items["bsdb_2a_p72_sym_fold"]["sample_pixels_8x9"] ]
        # Deterministic 5-bit flip relative to bsdb_2a_p72_sym_fold (distance 4..6 > 2, <= 8) -> MUST NOT false-hit Tier-1!
        for r_flip in range(5):
            if base_grid[r_flip][3] > base_grid[r_flip][4]:
                base_grid[r_flip][3], base_grid[r_flip][4] = 20.0, 240.0
            else:
                base_grid[r_flip][3], base_grid[r_flip][4] = 240.0, 20.0
        _, r_no_false_phash = gw_with_vlm.handle_scan_solve(
            {
                "client_id": "strict_phash_client",
                "client_seq_id": 1,
                "image_base64": "https://example.com/new_white_page.jpg",
                "image_pixels_8x9": base_grid,
            }
        )
        self.assertNotEqual(r_no_false_phash["route_path"], "EXACT_HIT")
        self.assertEqual(r_no_false_phash["problem_family"], "CUBE_ROLL_STAMP")
        self.assertEqual(r_no_false_phash["solution"]["thirdStampShape"], "正方形")

        # 4) Non-math image & Multi-problem page guards (never overridden by extracted_stem_text!)
        gw = PopbookGatewayService()
        _, r_non_math = gw.handle_scan_solve(
            {
                "client_id": "guard_4_client",
                "client_seq_id": 1,
                "mock_vlm_payload": {
                    "problem_family": "OUT_OF_SCOPE",
                    "confidence": 0.98,
                    "extracted_stem_text": "",
                    "out_of_scope_reason": "non_math_image",
                },
            }
        )
        self.assertEqual(r_non_math["status"], "FUSED_OUT_OF_SCOPE")
        self.assertIn("未在图片中识别到数学题目", r_non_math["ui_message"])

        _, r_multi = gw.handle_scan_solve(
            {
                "client_id": "guard_4_client",
                "client_seq_id": 2,
                "mock_vlm_payload": {
                    "problem_family": "OUT_OF_SCOPE",
                    "confidence": 0.97,
                    "extracted_stem_text": "1. 上午8:40到9:25经过多少分钟？ 2. 一桶水用去2/5还剩18升，原来有多少升？",
                    "out_of_scope_reason": "multi_problem_detected",
                },
            }
        )
        self.assertEqual(r_multi["status"], "FUSED_OUT_OF_SCOPE")
        self.assertEqual(r_multi["out_of_scope_reason"], "multi_problem_detected")
        self.assertIn("检测到图中包含多道题目", r_multi["ui_message"])

        # 5) P1-A related_topic_hint routing for roll/stamp/box keywords & P1-B cuboid text + TS/Python parity
        _, r_oos_roll = gw.handle_scan_solve(
            {
                "client_id": "guard_4_client",
                "client_seq_id": 3,
                "raw_text": "把一个特殊不规则纸盒印面涂色观察美术肌理",
            }
        )
        self.assertEqual(r_oos_roll["status"], "FUSED_OUT_OF_SCOPE")
        self.assertEqual(r_oos_roll["recommended_course"]["canonical_item_id"], "bsdb_4a_p83_roll_cube")

        _, r_cuboid_txt = gw.handle_scan_solve(
            {
                "client_id": "guard_4_client",
                "client_seq_id": 4,
                "raw_text": "长方体纸盒在纸上沿一个方向滚动，第1次印出正方形，第2次印出长方形，接下来印出的面是什么样的？换一个方向呢？",
            }
        )
        self.assertEqual(r_cuboid_txt["status"], "OK")
        self.assertEqual(r_cuboid_txt["problem_family"], "CUBE_ROLL_STAMP")
        self.assertEqual(r_cuboid_txt["solution"]["thirdStampShape"], "正方形")
        self.assertEqual(
            r_cuboid_txt["solution"]["stampShapes"],
            ["正方形", "长方形", "正方形", "长方形"],
        )

        if shutil.which("node") is not None:
            project_root = Path(__file__).resolve().parent.parent
            cuboid_p = r_cuboid_txt["params"]
            node_script = f"""
            const esbuild = require("esbuild");
            const res = esbuild.buildSync({{
              entryPoints: ["src/core/cubeRollSolver.ts"],
              bundle: true, platform: "node", format: "cjs", write: false,
            }});
            const mod = {{ exports: {{}} }};
            new Function("exports", "require", "module", res.outputFiles[0].text)(mod.exports, require, mod);
            console.log(JSON.stringify(mod.exports.solveCubeRoll({json.dumps(cuboid_p, ensure_ascii=False)})));
            """
            proc = subprocess.run(
                ["node", "-e", node_script],
                cwd=str(project_root),
                capture_output=True,
                text=True,
                check=True,
            )
            ts_cuboid = json.loads(proc.stdout)
            py_cuboid = r_cuboid_txt["solution"]
            self.assertEqual(ts_cuboid["thirdStampShape"], py_cuboid["thirdStampShape"])
            self.assertEqual(ts_cuboid["stampShapes"], py_cuboid["stampShapes"])
            self.assertEqual(ts_cuboid["summaryText"], py_cuboid["summaryText"])
            self.assertEqual(ts_cuboid["altDirectionExplanation"], py_cuboid["altDirectionExplanation"])

    def test_36_zero_default_hallucination_number_grounding_and_discrete_integer_gates(self) -> None:
        """
        Verifies the P0 Anti-Hallucination Ironclad Gates:
        1. Empty `{}` or ungrounded demo-default VLM params (`9+6`, `r=6`, `160/20`, `[8,12,6,10]`, `60°`)
           NEVER leak through to solver demo defaults — rescued via `extracted_stem_text` when valid,
           or fused cleanly to `FUSED_OUT_OF_SCOPE` (`ungrounded_or_missing_numeric_params`) when unparseable.
        2. Discrete indivisible entity counts (`52.5 个桃`) trigger `non_integer_discrete_count` and fuse,
           while continuous units (`17.5 元`) and statistical means (`9.25 分`) pass normally.
        """
        gw = PopbookGatewayService()

        # 1A) Ungrounded / empty VLM params rescued accurately from `extracted_stem_text`
        hallucinated_vlm_rescue_cases = [
            # Buttons 5 - 1: VLM returned empty `{}` (previously leaked `9 + 6 = 15`!)
            (
                {
                    "problem_family": "COUNTERS_BLOCKS_3D",
                    "confidence": 0.94,
                    "extracted_stem_text": "2. 原来有 5 个纽扣，掉了 1 个，还剩几个？",
                    "params": {},
                },
                "COUNTERS_BLOCKS_3D",
                lambda r: (
                    r["params"]["mode"] == "place_value_column"
                    and r["solution"]["operandA"] == 5
                    and r["solution"]["operandB"] == 1
                    and r["solution"]["result"] == 4
                    and "15" not in json.dumps(r["solution"], ensure_ascii=False)
                ),
            ),
            # Buttons 5 - 1: Even if VLM hallucinated `9 + 6`, Number Grounding Gate rejects it and rescues `5 - 1 = 4`!
            (
                {
                    "problem_family": "COUNTERS_BLOCKS_3D",
                    "confidence": 0.94,
                    "extracted_stem_text": "有 5 个纽扣，掉了 1 个，还剩几个纽扣？",
                    "params": {"mode": "make_ten_add", "operandA": 9, "operandB": 6},
                },
                "COUNTERS_BLOCKS_3D",
                lambda r: r["solution"]["result"] == 4 and r["telemetry"]["text_fallback_used"] is True,
            ),
            # Triangle angles: VLM omitted mode or hallucinated `circle_sectors` r=6 -> rescued to `angle_sum_180`!
            (
                {
                    "problem_family": "PLANE_MORPHER_3D",
                    "confidence": 0.93,
                    "extracted_stem_text": "在三角形 ABC 中，AB=AC，∠A=40°，求 ∠B、∠C 的度数。",
                    "params": {"mode": "circle_sectors", "radius": 6},
                },
                "PLANE_MORPHER_3D",
                lambda r: (
                    r["params"]["mode"] == "angle_sum_180"
                    and r["solution"]["angleSumDetail"]["angleADeg"] == 40
                    and r["solution"]["angleSumDetail"]["angleBDeg"] == 70
                    and r["solution"]["angleSumDetail"]["angleCDeg"] == 70
                ),
            ),
            # Frog rhyme: VLM returned BAR_FRACTION_3D `{}` -> MUST NOT output 梨树35/桃树125; rescued to UNIVERSAL_MATH_3D!
            (
                {
                    "problem_family": "BAR_FRACTION_3D",
                    "confidence": 0.92,
                    "extracted_stem_text": "1只青蛙1张嘴，2只眼睛4条腿；a只青蛙（）张嘴，（）只眼睛（）条腿。",
                    "params": {},
                },
                "UNIVERSAL_MATH_3D",
                lambda r: (
                    "4a" in r["solution"]["summaryText"]
                    and "梨树" not in json.dumps(r["solution"], ensure_ascii=False)
                ),
            ),
            # Compass direction: VLM returned DATA_COORDS_3D without compass mode -> MUST NOT output `[8,12,6,10]`!
            (
                {
                    "problem_family": "DATA_COORDS_3D",
                    "confidence": 0.93,
                    "extracted_stem_text": "奇思看妙想在北偏东 30° 方向距离 200 米处。",
                    "params": {"mode": "mean_leveling", "barValues": [8, 12, 6, 10]},
                },
                "DATA_COORDS_3D",
                lambda r: (
                    r["params"]["mode"] == "coords_direction"
                    and r["params"]["coordsSubMode"] == "compass_bearing"
                    and r["solution"]["coordsDetail"]["bearingAngleDeg"] == 30
                    and r["solution"]["coordsDetail"]["bearingDistanceM"] == 200
                ),
            ),
            # Map basecamp bearing: VLM misrouted to PROTRACTOR_SHADOW_3D 60° -> rescued to DATA_COORDS_3D compass!
            (
                {
                    "problem_family": "PROTRACTOR_SHADOW_3D",
                    "confidence": 0.91,
                    "extracted_stem_text": "以观测点为中心，大本营在东偏北 40° 方向 300 米处。",
                    "params": {"mode": "protractor_measure", "angleDeg": 60},
                },
                "DATA_COORDS_3D",
                lambda r: (
                    r["params"]["coordsSubMode"] == "compass_bearing"
                    and r["solution"]["coordsDetail"]["bearingAngleDeg"] == 40
                    and r["solution"]["coordsDetail"]["bearingDistanceM"] == 300
                ),
            ),
        ]

        for idx, (mock_vlm, exp_fam, validator) in enumerate(hallucinated_vlm_rescue_cases, start=1):
            code, resp = gw.handle_scan_solve(
                {
                    "client_id": "grounding_rescue_client",
                    "client_seq_id": idx,
                    "mock_vlm_payload": mock_vlm,
                }
            )
            self.assertEqual(code, 200)
            self.assertEqual(resp["status"], "OK", f"Case {idx} failed: {resp}")
            self.assertEqual(resp["problem_family"], exp_fam)
            self.assertEqual(resp["stem_text"], mock_vlm["extracted_stem_text"])
            self.assertTrue(validator(resp), f"Case {idx} validation failed: {resp}")

        # 1B) Unrescuable empty or ungrounded VLM params MUST fuse cleanly (`FUSED_OUT_OF_SCOPE`), NEVER run defaults!
        ungrounded_fuse_cases = [
            {
                "problem_family": "COUNTERS_BLOCKS_3D",
                "confidence": 0.95,
                "extracted_stem_text": "看一看情境图，同桌互相讲一个数学故事。",
                "params": {},
            },
            {
                "problem_family": "BAR_FRACTION_3D",
                "confidence": 0.95,
                "extracted_stem_text": "观察果园示意图，提出一个数学问题。",
                "params": {"mode": "sum_multiple", "totalSum": 160, "multiple": 3},
            },
        ]
        for idx, bad_vlm in enumerate(ungrounded_fuse_cases, start=20):
            code, resp = gw.handle_scan_solve(
                {
                    "client_id": "grounding_fuse_client",
                    "client_seq_id": idx,
                    "mock_vlm_payload": bad_vlm,
                }
            )
            self.assertEqual(code, 200)
            self.assertEqual(resp["status"], "FUSED_OUT_OF_SCOPE")
            self.assertEqual(resp["out_of_scope_reason"], "ungrounded_or_missing_numeric_params")
            self.assertIsNone(resp["solution"])
            self.assertIn("未能从图中确认完整的数值条件", resp["ui_message"])
            self.assertEqual(resp["stem_text"], bad_vlm["extracted_stem_text"])

        # 1C) Discrete non-integer entity gate (`52.5 个桃` blocked, while `17.5 元` & `mean_leveling` decimals pass)
        _, resp_half_peach = gw.handle_scan_solve(
            {
                "client_id": "discrete_gate_client",
                "client_seq_id": 1,
                "mock_vlm_payload": {
                    "problem_family": "BAR_FRACTION_3D",
                    "confidence": 0.94,
                    "extracted_stem_text": "小猴摘桃记号：12、42、15",
                    "params": {
                        "mode": "unitary_method",
                        "unitCount1": 12,
                        "totalAmount1": 42,
                        "queryCount2": 15,
                        "unitLabel": "个",
                        "labelB": "桃",
                    },
                },
            }
        )
        self.assertEqual(resp_half_peach["status"], "FUSED_OUT_OF_SCOPE")
        self.assertEqual(resp_half_peach["out_of_scope_reason"], "non_integer_discrete_count")
        self.assertIsNone(resp_half_peach["solution"])

        _, resp_cont_yuan = gw.handle_scan_solve(
            {
                "client_id": "discrete_gate_client",
                "client_seq_id": 2,
                "raw_text": "买 2 支同样的钢笔花了 7 元，照这样计算，买 5 支钢笔需要多少元？",
            }
        )
        self.assertEqual(resp_cont_yuan["status"], "OK")
        self.assertAlmostEqual(float(resp_cont_yuan["solution"]["valueB"]), 17.5, places=3)

        _, resp_mean_dec = gw.handle_scan_solve(
            {
                "client_id": "discrete_gate_client",
                "client_seq_id": 3,
                "raw_text": "四名同学投篮得分分别是 8 分、9 分、10 分、10 分，求平均数是多少分？",
            }
        )
        self.assertEqual(resp_mean_dec["status"], "OK")
        self.assertAlmostEqual(float(resp_mean_dec["solution"]["meanDetail"]["meanValue"]), 9.25, places=3)

    def test_37_vlm_schema_aliases_custom_declarative_arithmetic_guard_and_ts_parity(self) -> None:
        """
        Verifies direct VLM schema alias normalization, `UNIVERSAL_MATH_3D` (`custom_declarative`)
        preservation in `sanitize_vlm_json`, deterministic arithmetic auto-correction / contradiction fuse,
        and cross-language TS solver parity.
        """
        import shutil
        import subprocess
        from server.vlm_adapter import sanitize_vlm_json

        gw = PopbookGatewayService()

        # 2A) Direct VLM solve with prompt-documented aliases (`vertical_place_value`, `triangle_angle_sum`, `compass_direction`)
        _, r_btn = gw.handle_scan_solve(
            {
                "client_id": "alias_client",
                "client_seq_id": 1,
                "mock_vlm_payload": {
                    "problem_family": "COUNTERS_BLOCKS_3D",
                    "confidence": 0.97,
                    "extracted_stem_text": "原来有5个纽扣，掉了1个，还剩几个？",
                    "params": {
                        "mode": "vertical_place_value",
                        "operation": "sub",
                        "operandA": 5,
                        "operandB": 1,
                        "itemLabel": "纽扣",
                        "unitLabel": "个",
                    },
                },
            }
        )
        self.assertEqual(r_btn["status"], "OK")
        self.assertFalse(r_btn["telemetry"]["text_fallback_used"])
        self.assertEqual(r_btn["params"]["mode"], "place_value_column")
        self.assertEqual(r_btn["solution"]["result"], 4)
        self.assertNotIn("十位", " ".join(r_btn["solution"]["equationLines"]))

        _, r_ant = gw.handle_scan_solve(
            {
                "client_id": "ant_div_client",
                "client_seq_id": 1,
                "raw_text": "有27粒粮食，每只蚂蚁搬3粒，需要几只蚂蚁？",
            }
        )
        self.assertEqual(r_ant["status"], "OK")
        self.assertEqual(r_ant["problem_family"], "COUNTERS_BLOCKS_3D")
        self.assertEqual(r_ant["params"]["mode"], "equal_division_plates")
        self.assertEqual(r_ant["params"]["containerLabel"], "只")
        self.assertIn("27 ÷ 3 = 9（只）", " ".join(r_ant["solution"]["equationLines"]))

        _, r_tri = gw.handle_scan_solve(
            {
                "client_id": "alias_client",
                "client_seq_id": 2,
                "mock_vlm_payload": {
                    "problem_family": "PLANE_MORPHER_3D",
                    "confidence": 0.96,
                    "extracted_stem_text": "已知三角形中 ∠A=55°，∠B=65°，求 ∠C 的度数。",
                    "params": {"mode": "triangle_angle_sum", "angleADeg": 55, "angleBDeg": 65},
                },
            }
        )
        self.assertEqual(r_tri["status"], "OK")
        self.assertFalse(r_tri["telemetry"]["text_fallback_used"])
        self.assertEqual(r_tri["params"]["mode"], "angle_sum_180")
        self.assertEqual(r_tri["solution"]["angleSumDetail"]["angleCDeg"], 60)

        _, r_comp = gw.handle_scan_solve(
            {
                "client_id": "alias_client",
                "client_seq_id": 3,
                "mock_vlm_payload": {
                    "problem_family": "DATA_COORDS_3D",
                    "confidence": 0.96,
                    "extracted_stem_text": "图书馆在学校的北偏西 35° 方向 400 米处。",
                    "params": {
                        "mode": "compass_direction",
                        "bearingBase": "北偏西",
                        "bearingOffsetDeg": 35,
                        "distanceM": 400,
                        "originLabel": "学校",
                        "targetLabel": "图书馆",
                    },
                },
            }
        )
        self.assertEqual(r_comp["status"], "OK")
        self.assertFalse(r_comp["telemetry"]["text_fallback_used"])
        self.assertEqual(r_comp["params"]["mode"], "coords_direction")
        self.assertEqual(r_comp["params"]["coordsSubMode"], "compass_bearing")
        self.assertIn("南偏东35°", r_comp["solution"]["coordsDetail"]["reverseBearingText"])

        # 2B) `UNIVERSAL_MATH_3D` `custom_declarative` sanitizer preservation + arithmetic auto-fix (`1 × 4 = 5` -> `1 × 4 = 4`)
        raw_decl = {
            "problem_family": "UNIVERSAL_MATH_3D",
            "confidence": 0.96,
            "extracted_stem_text": "1只青蛙4条腿，2只青蛙8条腿，a只青蛙多少条腿？",
            "params": {
                "archetype": "custom_declarative",
                "title": "数青蛙儿歌：用字母表示腿数",
                "unitLabel": "条",
                "bars": [{"label": "1只青蛙腿数", "value": 4}, {"label": "2只青蛙腿数", "value": 8}],
                "stepSnapshots": [
                    {
                        "label": "找每只青蛙规律",
                        "formula": "1 × 4 = 5，2 × 4 = 8",
                        "description": "1只青蛙4条腿，2只青蛙8条腿。",
                    },
                    {
                        "label": "用字母a概括",
                        "formula": "a只青蛙：4×a条腿",
                        "description": "当有a只青蛙时，腿数是4×a条。",
                    },
                ],
                "summaryText": "a只青蛙 4a条腿",
                "fullAnswerText": "每只青蛙4条腿，所以a只青蛙有4×a条腿。",
            },
        }
        cleaned_decl, stripped_decl = sanitize_vlm_json(raw_decl)
        self.assertEqual(stripped_decl, [])
        self.assertIn("stepSnapshots", cleaned_decl["params"])
        self.assertIn("summaryText", cleaned_decl["params"])

        _, r_decl = gw.handle_scan_solve(
            {"client_id": "alias_client", "client_seq_id": 4, "mock_vlm_payload": raw_decl}
        )
        self.assertEqual(r_decl["status"], "OK")
        self.assertEqual(r_decl["problem_family"], "UNIVERSAL_MATH_3D")
        # Auto-corrected `1 × 4 = 5` -> `1 × 4 = 4` in both solution and synced params!
        self.assertIn("1 × 4 = 4", r_decl["solution"]["stepSnapshots"][0]["formula"])
        self.assertIn("1 × 4 = 4", r_decl["params"]["stepSnapshots"][0]["formula"])
        self.assertIn("title", r_decl["params"]["stepSnapshots"][0])
        self.assertIn("text", r_decl["params"]["stepSnapshots"][0])

        # Contradictory chained equality (`1 × 24 = 2 × 15`) MUST be rejected by invariant verifier!
        _, r_bad_eq = gw.handle_scan_solve(
            {
                "client_id": "alias_client",
                "client_seq_id": 5,
                "mock_vlm_payload": {
                    "problem_family": "UNIVERSAL_MATH_3D",
                    "confidence": 0.95,
                    "extracted_stem_text": "观察表格中的数：1、24、2、15",
                    "params": {
                        "archetype": "custom_declarative",
                        "title": "错误等式拦截测试",
                        "bars": [{"label": "A", "value": 24}],
                        "stepSnapshots": [
                            {"label": "检验乘积", "formula": "1 × 24 = 2 × 15", "description": "矛盾等式"}
                        ],
                        "summaryText": "1 × 24 = 2 × 15",
                    },
                },
            }
        )
        self.assertEqual(r_bad_eq["status"], "FUSED_INVARIANT_FAILURE")
        self.assertIsNone(r_bad_eq["solution"])

        # 2C) Cross-language TypeScript solver parity on normalized params
        if shutil.which("node") is not None:
            project_root = Path(__file__).resolve().parent.parent
            node_check = f"""
            const esbuild = require("esbuild");
            function loadTs(entry) {{
              const res = esbuild.buildSync({{
                entryPoints: [entry], bundle: true, platform: "node", format: "cjs", write: false,
              }});
              const mod = {{ exports: {{}} }};
              new Function("exports", "require", "module", res.outputFiles[0].text)(mod.exports, require, mod);
              return mod.exports;
            }}
            const na = loadTs("src/core/numberAlgebraSolvers.ts");
            const gs = loadTs("src/core/geometrySolidExtSolvers.ts");
            const du = loadTs("src/core/dataUniversalSolvers.ts");
            console.log(JSON.stringify({{
              btn: na.solveCountersBlocks({json.dumps(r_btn["params"], ensure_ascii=False)}).result,
              tri: gs.solvePlaneMorpher({json.dumps(r_tri["params"], ensure_ascii=False)}).angleSumDetail.angleCDeg,
              comp: du.solveDataCoords({json.dumps(r_comp["params"], ensure_ascii=False)}).coordsDetail.bearingDistanceM,
              decl: du.solveUniversalMath({json.dumps(r_decl["params"], ensure_ascii=False)}).summaryText,
            }}));
            """
            proc = subprocess.run(
                ["node", "-e", node_check],
                cwd=str(project_root),
                capture_output=True,
                text=True,
                check=True,
            )
            ts_out = json.loads(proc.stdout)
            self.assertEqual(ts_out["btn"], 4)
            self.assertEqual(ts_out["tri"], 60)
            self.assertEqual(ts_out["comp"], 400)
            self.assertEqual(ts_out["decl"], "a只青蛙 4a条腿")

    def test_38_general_curriculum_text_parsers_single_problem_tolerance_and_smart_recommendations(self) -> None:
        """
        Verifies general elementary math parsers across Grades 1..6 (buttons, monkey-peach compare,
        oral arithmetic group, `(1)(2)` sub-questions, cut-a-corner 3 cases, matchstick triangles,
        inverse proportion table, single-fold axial symmetry) and topic-aware BSDB course recommendations.
        """
        gw = PopbookGatewayService()
        self.assertEqual(gw.get_stats()["canonical_bank_count"], 10)

        text_cases = [
            (
                "原来有五个纽扣，掉了一个，还剩几个？",
                "COUNTERS_BLOCKS_3D",
                lambda s: s["result"] == 4,
            ),
            (
                "大猴摘了42个桃，小猴摘了15个桃，大猴比小猴多摘几个桃？",
                "COUNTERS_BLOCKS_3D",
                lambda s: s["result"] == 27,
            ),
            (
                "算一算：8 + 5 =   14 - 6 =   9 + 7 =",
                "UNIVERSAL_MATH_3D",
                lambda s: "8 + 5 = 13" in s["summaryText"] and "14 - 6 = 8" in s["summaryText"],
            ),
            (
                "（1）笑笑买3本练习本，每本4元；（2）她付给售货员20元，应找回多少元？",
                "UNIVERSAL_MATH_3D",
                lambda s: s["finalAnswer"] == 8,
            ),
            (
                "把一张正方形纸剪去一个角，还剩几个角？画一画。",
                "UNIVERSAL_MATH_3D",
                lambda s: all(k in s["summaryText"] for k in ("5", "4", "3")),
            ),
            (
                "用小棒摆三角形：摆1个需要3根，摆2个需要5根，摆3个需要7根……像这样摆10个三角形需要多少根小棒？",
                "DATA_COORDS_3D",
                lambda s: s["patternDetail"]["queryResult"] == 21,
            ),
            (
                "下表中 x 和 y 两个量成反比例：1×24 = 2×12 = 3×8，它们的乘积是多少？",
                "UNIVERSAL_MATH_3D",
                lambda s: "24" in s["summaryText"] and "25" not in s["summaryText"],
            ),
            (
                "先把长方形和正方形沿虚线对折看两边是否重合，判断轴对称图形各有几条对称轴。",
                "UNIVERSAL_MATH_3D",
                lambda s: "长方形有 2 条对称轴" in s["summaryText"] and "正方形有 4 条对称轴" in s["summaryText"],
            ),
        ]

        for idx, (raw_q, exp_fam, check_sol) in enumerate(text_cases, start=1):
            code, resp = gw.handle_scan_solve(
                {"client_id": "gen_curr_client", "client_seq_id": idx, "raw_text": raw_q}
            )
            self.assertEqual(code, 200)
            self.assertEqual(resp["status"], "OK", f"Failed on {raw_q!r}: {resp}")
            self.assertEqual(resp["problem_family"], exp_fam)
            self.assertTrue(check_sol(resp["solution"]), f"Unexpected solution on {raw_q!r}: {resp['solution']}")

        # Topic-aware `_build_recommended_course` across Grades 1..6 (never hardcoding everything to bsdb_3b_p22_fold_cut!)
        rec_expectations = [
            (("COUNTERS_BLOCKS_3D", "地上掉了纽扣还剩几个"), "bsdb_1a_p60_sub_10_penguin"),
            (("PLANE_MORPHER_3D", "三角形中求未知内角度数"), "bsdb_4b_p24_triangle_angle_sum_180"),
            (("UNIVERSAL_MATH_3D", "用字母表示青蛙腿数规律"), "bsdb_5a_p56_triangle_sticks_pattern"),
            (("DATA_COORDS_3D", "大本营在观测点北偏东方向"), "bsdb_5b_p65_compass_bearing_30"),
            (("DATA_COORDS_3D", "判断表中两个量是否成反比例"), "bsdb_6b_p41_direct_inverse_proportion"),
            (("GRID_FOLD_2D3D", "下面哪些图形是轴对称图形"), "bsdb_2a_p72_sym_fold"),
        ]
        for (hint_fam, hint_stem), expected_cid in rec_expectations:
            rec = gw._build_recommended_course(hint_fam, stem_hint=hint_stem)
            self.assertEqual(rec["canonical_item_id"], expected_cid)
            self.assertEqual(rec["textbook_meta"]["publisher"], "北师大版")
        self.assertEqual(gw.get_stats()["canonical_bank_count"], 10)

    def test_39_persistent_rotating_error_logs_client_report_and_secret_redaction(self) -> None:
        """
        Verifies persistent JSONL error & feedback logging in an isolated temp directory:
        - VLM upstream failure logs `source="vlm"` with full API key redaction
        - `POST /api/v1/logs/client-error` records frontend runtime/3D errors safely
        - `GET /api/v1/admin/error-logs` filters by source and survives gateway restart
        - Size-based log rotation (`popbook_errors.1.jsonl`) works cleanly
        """
        with tempfile.TemporaryDirectory(prefix="popbook_errlog_unit_") as tmpdir:
            log_path = Path(tmpdir)
            secret_ark = "ark-super-secret-unit-key-999999"
            secret_sk = "sk-super-secret-bailian-key-888888"

            def failing_vlm_transport(url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float) -> Dict[str, Any]:
                raise RuntimeError(f"Upstream timeout with Authorization: Bearer {secret_ark} and api_key={secret_sk}")

            bad_vlm = DualVLMAdapter(
                dashscope_api_key=secret_sk,
                ark_api_key=secret_ark,
                http_transport=failing_vlm_transport,
            )
            gw = PopbookGatewayService(vlm_adapter=bad_vlm, log_dir=log_path)

            # 1) Trigger VLM network error with real PNG header bytes so adapter calls transport
            tiny_png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
            code_v, resp_v = gw.handle_scan_solve(
                {"client_id": "err_c1", "client_seq_id": 1, "image_base64": tiny_png_b64, "stem_text": "测试拍题超时"}
            )
            self.assertEqual(code_v, 200)
            self.assertEqual(resp_v["route_path"], "VLM_NETWORK_ERROR")

            # 2) Trigger solver_fuse WARN (`OUT_OF_SCOPE`)
            gw.handle_scan_solve(
                {"client_id": "err_c1", "client_seq_id": 2, "raw_text": "把圆锥沿斜截面切开是什么形状？"}
            )

            # 3) Frontend `POST /api/v1/logs/client-error`
            code_cli, resp_cli = gw.dispatch(
                "POST",
                "/api/v1/logs/client-error",
                json.dumps(
                    {
                        "level": "ERROR",
                        "route_or_engine": "CUBE_NET_FOLD",
                        "code": "stage_3d_render_crash",
                        "message": f"WebGL context lost (Bearer {secret_ark})",
                        "stem_preview": "正方体展开图相对面",
                        "detail": f"Error at Canvas (api_key={secret_sk})",
                    }
                ).encode("utf-8"),
            )
            self.assertEqual(code_cli, 200)
            self.assertEqual(resp_cli["status"], "OK")

            # 4) User feedback also persists to `popbook_feedback.jsonl`
            gw.handle_feedback({"problemId": "bsdb_5b_p14_cube_net", "issue_type": "ui_note", "comment": "测试持久化反馈"})
            self.assertTrue((log_path / "popbook_feedback.jsonl").is_file())

            # 5) Query `GET /api/v1/admin/error-logs` (all & filtered)
            code_q, all_logs = gw.dispatch("GET", "/api/v1/admin/error-logs?limit=20&source=all")
            self.assertEqual(code_q, 200)
            self.assertEqual(all_logs["total_count"], 3)
            self.assertEqual(all_logs["by_source"]["vlm"], 1)
            self.assertEqual(all_logs["by_source"]["solver_fuse"], 1)
            self.assertEqual(all_logs["by_source"]["client_ui"], 1)

            _, vlm_only = gw.dispatch("GET", "/api/v1/admin/error-logs?limit=10&source=vlm")
            self.assertEqual(len(vlm_only["items"]), 1)
            self.assertEqual(vlm_only["items"][0]["source"], "vlm")

            # 6) Verify zero raw secrets ever hit disk JSONL or query responses!
            disk_raw = (log_path / "popbook_errors.jsonl").read_text(encoding="utf-8")
            self.assertNotIn(secret_ark, disk_raw)
            self.assertNotIn(secret_sk, disk_raw)
            self.assertIn("[REDACTED_KEY]", disk_raw)

            # 7) Restart resilience: new gateway instance hydrates persisted error & feedback logs from disk!
            gw_restarted = PopbookGatewayService(log_dir=log_path)
            _, logs_after_restart = gw_restarted.dispatch("GET", "/api/v1/admin/error-logs?limit=20&source=all")
            self.assertEqual(logs_after_restart["total_count"], 3)
            self.assertEqual(len(gw_restarted.feedback_records), 1)

            # 8) Verify size-based rotation (`max_bytes=4096`)
            rot_logger = RotatingErrorLogger(log_dir=log_path / "rot_test", max_bytes=4096, backup_count=3)
            for idx in range(35):
                rot_logger.log_event(
                    level="WARN",
                    source="solver_fuse",
                    route_or_engine="UNIVERSAL_MATH_3D",
                    code=f"rot_{idx}",
                    message="滚动日志体积上限自动轮转测试" * 8,
                )
            self.assertTrue((log_path / "rot_test" / "popbook_errors.jsonl").is_file())
            self.assertTrue((log_path / "rot_test" / "popbook_errors.1.jsonl").is_file())

    def test_40_polygon_diagonal_angle_sum_and_realtime_declarative_vlm_rescue(self) -> None:
        """
        Verifies:
        1. '把一个四边形沿对角线分成两个三角形，求四边形的内角和' is NEVER misclassified as `diagonal_fold_unsupported`,
           and solves directly via `PLANE_MORPHER_3D` (`angle_sum_180`, `polygonSides=4`, `360°`).
        2. Triangle interior angle sum exploration ('探索三角形的内角和是多少度') passes grounding and renders 180° tear-and-fit.
        3. Non-standard real photo problem triggers `DualVLMAdapter.solve_realtime_declarative` second-pass rescue
           and returns arithmetic-verified `UNIVERSAL_MATH_3D` (`custom_declarative`) 3D walkthrough with `status == 'OK'`.
        """
        gw = PopbookGatewayService()

        # 1) Quadrilateral split along diagonal -> 360° (must NOT hit diagonal_fold_unsupported!)
        code_q, resp_q = gw.handle_scan_solve(
            {
                "client_id": "tri_poly_c1",
                "client_seq_id": 1,
                "raw_text": "把一个四边形沿对角线分成两个三角形，求四边形的内角和是多少度？",
            }
        )
        self.assertEqual(code_q, 200)
        self.assertEqual(resp_q["status"], "OK")
        self.assertEqual(resp_q["problem_family"], "PLANE_MORPHER_3D")
        self.assertEqual(resp_q["params"]["mode"], "angle_sum_180")
        self.assertEqual(resp_q["params"]["polygonSides"], 4)
        self.assertEqual(resp_q["solution"]["angleSumDetail"]["sumDeg"], 360)

        # 2) Exploratory triangle interior angle sum without two concrete numbers -> 180°
        _, resp_exp = gw.handle_scan_solve(
            {
                "client_id": "tri_poly_c1",
                "client_seq_id": 2,
                "raw_text": "把三角形的三个内角撕下来拼在一起，探索三角形的内角和是多少度？",
            }
        )
        self.assertEqual(resp_exp["status"], "OK")
        self.assertEqual(resp_exp["problem_family"], "PLANE_MORPHER_3D")
        self.assertEqual(resp_exp["solution"]["angleSumDetail"]["sumDeg"], 180)

        # 3) Second-pass `solve_realtime_declarative` rescue on a non-standard triangle-sides photo
        transport_calls: List[str] = []

        def two_pass_transport(url: str, headers: Dict[str, str], payload: Dict[str, Any], timeout: float) -> Dict[str, Any]:
            sys_prompt = str(payload["messages"][0]["content"])
            transport_calls.append(sys_prompt[:24])
            if len(transport_calls) == 1:
                # Pass 1 rigid extraction returns OUT_OF_SCOPE (`problem_family_out_of_v1_scope`)
                return {
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "problem_family": "OUT_OF_SCOPE",
                                        "confidence": 0.88,
                                        "extracted_stem_text": "用下面两组小棒摆三角形：① 2cm、3cm、6cm；② 3cm、4cm、5cm。哪一组能摆成三角形？为什么？",
                                        "out_of_scope_reason": "problem_family_out_of_v1_scope",
                                        "related_topic_hint": "PLANE_MORPHER_3D",
                                        "params": {},
                                    },
                                    ensure_ascii=False,
                                )
                            }
                        }
                    ],
                    "usage": {"prompt_tokens": 900, "completion_tokens": 120},
                }
            # Pass 2 `solve_realtime_declarative` synthesizes full 3-step custom_declarative 3D walkthrough!
            return {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "status": "SOLVED",
                                    "extracted_stem_text": "用下面两组小棒摆三角形：① 2cm、3cm、6cm；② 3cm、4cm、5cm。哪一组能摆成三角形？为什么？",
                                    "title": "三角形三边关系判定：任意两边之和大于第三边",
                                    "unitLabel": "cm",
                                    "bars": [
                                        {"label": "第①组短边和(2+3)", "value": 5},
                                        {"label": "第①组最长边", "value": 6},
                                        {"label": "第②组短边和(3+4)", "value": 7},
                                        {"label": "第②组最长边", "value": 5},
                                    ],
                                    "stepSnapshots": [
                                        {
                                            "label": "检验第①组小棒（2cm、3cm、6cm）",
                                            "formula": "2 + 3 = 5 < 6",
                                            "description": "先把较短的两根合起来：2 + 3 = 5（cm），比最长边 6cm 还短，两头够不着，围不成三角形。",
                                        },
                                        {
                                            "label": "检验第②组小棒（3cm、4cm、5cm）",
                                            "formula": "3 + 4 = 7 > 5",
                                            "description": "较短两边之和 3 + 4 = 7（cm），大于最长边 5cm，满足三角形任意两边之和大于第三边！",
                                        },
                                        {
                                            "label": "得出结论",
                                            "formula": "第②组（3cm、4cm、5cm）能围成三角形",
                                            "description": "判断能否围成三角形只需看较短两边之和是否大于最长边，因此只有第②组能摆成三角形！",
                                        },
                                    ],
                                    "summaryText": "第②组（3cm、4cm、5cm）能围成三角形，因为 3 + 4 = 7 > 5",
                                    "fullAnswerText": "第①组 2+3=5<6 不能围成三角形；第②组 3+4=7>5 满足任意两边之和大于第三边，能摆成三角形。",
                                },
                                ensure_ascii=False,
                            )
                        }
                    }
                ],
                "usage": {"prompt_tokens": 1050, "completion_tokens": 360},
            }

        rescue_vlm = DualVLMAdapter(ark_api_key="ark-unit-test-rescue-key", http_transport=two_pass_transport)
        gw_rescue = PopbookGatewayService(vlm_adapter=rescue_vlm)
        tiny_png_b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
        code_r, resp_r = gw_rescue.handle_scan_solve(
            {"client_id": "rescue_c1", "client_seq_id": 1, "image_base64": tiny_png_b64}
        )
        self.assertEqual(code_r, 200)
        self.assertEqual(resp_r["status"], "OK")
        self.assertEqual(resp_r["route_path"], "VLM_SOLVED")
        self.assertEqual(resp_r["problem_family"], "UNIVERSAL_MATH_3D")
        self.assertTrue(resp_r["telemetry"].get("realtime_declarative_used"))
        self.assertEqual(len(transport_calls), 2)
        self.assertIn("第②组", resp_r["solution"]["summaryText"])
        self.assertEqual(len(resp_r["solution"]["stepSnapshots"]), 3)


if __name__ == "__main__":
    unittest.main(verbosity=2)
