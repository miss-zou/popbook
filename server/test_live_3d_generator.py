"""
Unit tests for `server/live_3d_generator.py` (`LIVE_GEN_3D`) and `/api/v1/scan/solve` live 3D routing.
"""

from __future__ import annotations

import json
import unittest
from typing import Any, Dict, Iterator, List, Tuple

from server.api import PopbookGatewayService, create_http_server
from server.live_3d_generator import (
    LIVE_3D_SYSTEM_PROMPT,
    PAGE_DETECT_FAST_SYSTEM_PROMPT,
    PAGE_DETECT_SYSTEM_PROMPT,
    Live3DSceneGenerator,
    _extract_completed_problem_objects,
    normalize_and_sort_detected_boxes,
    unwrap_scene_code_body,
    validate_scene_code_security_and_syntax,
    verify_and_fix_arithmetic_str,
)
from server.local_ocr_detector import (
    LocalOCRPageDetector,
    fit_robust_affine_box_projection,
    group_ocr_lines_into_problem_boxes,
)
from server.vlm_adapter import _extract_json_block


class TestLive3DSceneGenerator(unittest.TestCase):
    def test_00_pro_model_default_and_folded_paper_prompt(self) -> None:
        gen = Live3DSceneGenerator(ark_api_key="dummy-test-ark-key")
        self.assertEqual(gen.preferred_model, "doubao-seed-2-1-pro-260915")
        self.assertEqual(gen._candidate_models()[0], "doubao-seed-2-1-pro-260915")
        self.assertIn("doubao-seed-2-1-lite-260915", gen._candidate_models())
        self.assertGreaterEqual(gen.chunk_timeout_sec, 20.0)
        self.assertGreaterEqual(gen.total_timeout_sec, 55.0)
        self.assertIn("kit.foldedPaper", LIVE_3D_SYSTEM_PROMPT)
        self.assertIn("kit.reflect2D", LIVE_3D_SYSTEM_PROMPT)
    def test_01_node_v8_syntax_and_security_gate(self) -> None:
        valid_js = """
        const tri = kit.triangleByAngles(60, 90, { baseLen: 1.8, color: '#60a5fa' });
        const cloth = kit.cloth(1.5, 1.2, { color: '#ef4444', pos: [0.3, 0.12, 0] });
        kit.angleArc(tri.A, tri.B, tri.C, { label: '60°', parent: tri.group });
        return {
          update(stepIndex, stepProgress) {
            const w = kit.window(stepProgress, 0.1, 0.9);
            cloth.setOpacity(stepIndex === 0 ? 0.9 : kit.lerp(0.9, 0, w));
          }
        };
        """
        ok, err = validate_scene_code_security_and_syntax(valid_js)
        self.assertTrue(ok, msg=err)
        self.assertIsNone(err)

        # Unwrap optional markdown fence or outer function wrapper
        wrapped = "```js\nfunction(THREE, root, kit) {\n" + valid_js + "\n}\n```"
        unwrapped = unwrap_scene_code_body(wrapped)
        ok_u, err_u = validate_scene_code_security_and_syntax(unwrapped)
        self.assertTrue(ok_u, msg=err_u)

        # Destructuring `const { window: win } = kit;` or `const { window } = kit;` MUST NOT false-flag!
        harmless_window_destruct = """
        const { window: win } = kit;
        const { window } = kit;
        const box = kit.box(1, 1, 1);
        return {
          update(stepIndex, stepProgress) {
            box.position.y = win(stepProgress, 0, 1) + window(elapsedSec, 0, 2);
          }
        };
        """
        ok_w, err_w = validate_scene_code_security_and_syntax(harmless_window_destruct)
        self.assertTrue(ok_w, msg=err_w)

        # Security blocks
        for forbidden_snippet in (
            "window.alert(1); kit.box(1,1,1);",
            "fetch('https://example.com'); kit.box(1,1,1);",
            "document.createElement('div'); kit.box(1,1,1);",
            "eval('1+1'); kit.box(1,1,1);",
            "new Function('return 1')(); kit.box(1,1,1);",
            "import('fs'); kit.box(1,1,1);",
        ):
            sec_ok, sec_err = validate_scene_code_security_and_syntax(forbidden_snippet)
            self.assertFalse(sec_ok)
            self.assertIsNotNone(sec_err)

        # Syntax error caught by real `node -e` V8 compilation
        bad_syntax = "const rod = kit.rod(2.0, { color: '#ef4444' ); return { update() {} };"
        syn_ok, syn_err = validate_scene_code_security_and_syntax(bad_syntax)
        self.assertFalse(syn_ok)
        self.assertIn("语法编译失败", syn_err or "")

    def test_02_arithmetic_verifier_fixes_wrong_rhs(self) -> None:
        fixed, valid, corrs = verify_and_fix_arithmetic_str("另一个角 = 180 - 60 - 100 = 30")
        self.assertTrue(valid)
        self.assertIn("180 - 60 - 100 = 20", fixed)
        self.assertEqual(corrs, ["30->20"])

    def test_03_stream_transport_and_auto_syntax_repair_retry(self) -> None:
        captured_payloads: List[Dict[str, Any]] = []
        call_idx = 0

        def fake_stream(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Tuple[str, int, int]:
            nonlocal call_idx
            call_idx += 1
            captured_payloads.append(payload)
            if call_idx == 1:
                # Deliberate JS syntax error on attempt 1 -> triggers automatic repair retry
                bad_obj = {
                    "status": "OK",
                    "title": "小棒围三角形实验",
                    "stemText": "用 2cm、3cm、6cm 的三根小棒能围成三角形吗？",
                    "summaryText": "2 + 3 = 5 < 6，不能围成三角形",
                    "fullAnswerText": "因为较短两根之和 2 + 3 = 5 厘米小于 6 厘米，合拢后中间还差 1 厘米缺口，所以不能围成三角形。",
                    "equationLines": ["2 + 3 = 5（cm）", "5 < 6 ⇒ 不能围成三角形"],
                    "steps": [
                        {"title": "摆放三根小棒", "formula": "2cm, 3cm, 6cm", "narration": "先把 6 厘米长棒平放在桌面做底边。"},
                        {"title": "绕端点旋转合拢", "formula": "2 + 3 = 6", "narration": "把 2 厘米和 3 厘米小棒向中间旋转，2 + 3 = 6 厘米还差 1 厘米合不拢！"},
                    ],
                    "sceneCode": "const r = kit.rod(3.0, { ;",
                }
                return json.dumps(bad_obj, ensure_ascii=False), 500, 320

            good_obj = {
                "status": "OK",
                "title": "小棒围三角形：2cm、3cm、6cm 合拢实验",
                "stemText": "用 2cm、3cm、6cm 的三根小棒能围成三角形吗？",
                "summaryText": "2 + 3 = 5 < 6，不能围成三角形",
                "fullAnswerText": "因为较短两根小棒长度之和 2 + 3 = 5 厘米小于第三根 6 厘米，旋转到水平也还差 1 厘米缺口，不能围成三角形。",
                "equationLines": ["2 + 3 = 6", "6 - 5 = 1（cm 缺口）"],
                "steps": [
                    {"title": "摆放三根小棒", "formula": "底边 6cm，两侧 2cm、3cm", "narration": "把 6 厘米小棒平放在桌面，两端铰链连接 2 厘米和 3 厘米小棒。"},
                    {"title": "旋转合拢看缺口", "formula": "2 + 3 = 6", "narration": "将两根短棒向内旋转到底，总长只有 5 厘米，中间留下 1 厘米缺口，围不成三角形！"},
                ],
                "sceneCode": """
                const base = kit.rod(3.6, { color: '#3b82f6', pos: [-1.8, 0.08, 0] });
                const hL = kit.hinge([-1.8, 0.08, 0]);
                kit.rod(1.2, { color: '#ef4444', parent: hL });
                const hR = kit.hinge([1.8, 0.08, 0]);
                const r2 = kit.rod(1.8, { color: '#10b981', parent: hR });
                r2.rotation.y = Math.PI;
                return {
                  update(stepIndex, stepProgress) {
                    const ang = stepIndex === 0 ? kit.deg(55) : kit.lerp(kit.deg(55), 0, stepProgress);
                    hL.rotation.z = ang;
                    hR.rotation.z = -ang;
                  }
                };
                """,
            }
            return json.dumps(good_obj, ensure_ascii=False), 620, 410

        gen = Live3DSceneGenerator(ark_api_key="dummy-test-ark-key", stream_transport=fake_stream)
        outcome = gen.generate_live_3d(stem_text="用 2cm、3cm、6cm 的三根小棒能围成三角形吗？")

        self.assertEqual(outcome.status, "OK")
        self.assertEqual(outcome.attempt_count, 2)
        self.assertTrue(captured_payloads[0]["stream"])
        self.assertEqual(captured_payloads[0]["thinking"], {"type": "disabled"})
        # Arithmetic verifier fixed `2 + 3 = 6` -> `2 + 3 = 5`!
        self.assertIn("2 + 3 = 5", outcome.params["equationLines"][0])
        self.assertIn("kit.hinge", outcome.params["sceneCode"])

    def test_04_gateway_prefer_live_3d_routing_and_circuit_breaker(self) -> None:
        def mock_live_stream(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Tuple[str, int, int]:
            resp = {
                "status": "OK",
                "title": "红布遮挡露 60° 角猜三角形类型",
                "stemText": "一个三角形被红布遮住大部分，只露出一个 60° 角，猜一猜可能是什么三角形？",
                "summaryText": "可能是锐角三角形、直角三角形或钝角三角形",
                "fullAnswerText": "只露出一个 60° 锐角时，其余两角和为 120°，最大角可能是锐角、90° 直角或钝角，因此三种三角形都有可能！",
                "equationLines": ["180° - 60° = 120°"],
                "steps": [
                    {"title": "红布遮挡露角", "narration": "红布盖住了三角形大部分，只露出左下方一个 60 度锐角。"},
                    {"title": "掀开红布看三种可能", "narration": "掀开红布可以看到，锐角、直角、钝角三角形都能露出这一个 60 度角！"},
                ],
                "sceneCode": """
                const tri = kit.triangleByAngles(60, 75, { baseLen: 1.8 });
                const cloth = kit.cloth(1.5, 1.3, { color: '#ef4444', pos: [0.3, 0.12, 0] });
                return {
                  update(stepIndex, stepProgress) {
                    cloth.setOpacity(stepIndex === 0 ? 0.92 : kit.lerp(0.92, 0, stepProgress));
                  }
                };
                """,
            }
            return json.dumps(resp, ensure_ascii=False), 480, 390

        live_gen = Live3DSceneGenerator(ark_api_key="dummy-test-ark-key", stream_transport=mock_live_stream)
        gw = PopbookGatewayService(live_3d_generator=live_gen)

        # 1) With prefer_live_3d=True -> routes directly to LIVE_GEN_3D even on canonical stems!
        code, data = gw.handle_scan_solve(
            {
                "client_id": "test_live_client",
                "client_seq_id": 1,
                "raw_text": "有几瓶牛奶：凑十法算 9 + 6 等于几",
                "prefer_live_3d": True,
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(data["status"], "OK")
        self.assertEqual(data["route_path"], "LIVE_GEN_3D")
        self.assertEqual(data["problem_family"], "LIVE_GEN_3D")
        self.assertIn("kit.cloth", data["params"]["sceneCode"])
        self.assertTrue(data["invariants"]["passed"])

        # 2) Without prefer_live_3d -> keeps deterministic TEXT_SOLVED / EXACT_HIT routing untouched!
        code2, data2 = gw.handle_scan_solve(
            {
                "client_id": "test_live_client",
                "client_seq_id": 2,
                "raw_text": "600米甲75乙45相向",
            }
        )
        self.assertEqual(code2, 200)
        self.assertEqual(data2["problem_family"], "LINEAR_MOTION")

        # 3) Pausing LIVE_GEN_3D via admin engine-flags triggers ENGINE_PAUSED cleanly
        gw.update_engine_flags({"engine_type": "LIVE_GEN_3D", "is_enabled": False, "reason": "qa_check"})
        code3, data3 = gw.handle_scan_solve(
            {
                "client_id": "test_live_client",
                "client_seq_id": 3,
                "raw_text": "一个三角形露出60度角",
                "prefer_live_3d": True,
            }
        )
        self.assertEqual(code3, 200)
        self.assertEqual(data3["status"], "ENGINE_PAUSED")
        self.assertEqual(data3["problem_family"], "LIVE_GEN_3D")

    def test_05_dual_engine_pro_blueprint_with_lite_fallback_and_no_silent_template_fallback(self) -> None:
        # 1x1 valid PNG data URL (>60 chars) so `_has_real_image_payload` is True
        tiny_png_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
        )
        calls: List[Tuple[str, float, bool]] = []

        def fake_dual_stream(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Tuple[str, int, int]:
            model = str(payload.get("model"))
            msg_content = payload["messages"][-1]["content"]
            has_img_in_msg = isinstance(msg_content, list) and any(
                isinstance(p, dict) and p.get("type") == "image_url" for p in msg_content
            )
            calls.append((model, total_timeout, has_img_in_msg))

            # Simulate Pro timing out on Stage 1 -> should seamlessly fall back to Lite for blueprint!
            if len(calls) == 1 and "pro" in model:
                raise TimeoutError("Pro vision exceeded 18s")
            if len(calls) == 2:
                return (
                    "【题干与算式】猴子的烦恼：6÷3=2，0÷3=0，306个桃子平均分给3只猴子，306÷3=102。\n"
                    "【情境物体与数量】3只棕色小猴、3个果盘、3大筐100个桃、十位0空盘、6颗单桃。",
                    420,
                    110,
                )
            # Stage 2: Pure-text Lite 3D coding (has_img_in_msg must be False!)
            resp_obj = {
                "status": "OK",
                "title": "猴子的烦恼：306÷3=102 分桃子",
                "stemText": "306个桃子平均分给3只猴子，每只猴子分到多少个？",
                "summaryText": "306 ÷ 3 = 102（个）",
                "fullAnswerText": "300÷3=100，0÷3=0写0占位，6÷3=2，合起来102个。",
                "equationLines": ["300 ÷ 3 = 100", "0 ÷ 3 = 0", "6 ÷ 3 = 2", "100 + 2 = 102"],
                "steps": [
                    {"title": "分整百桃", "narration": "先把3筐100个桃分给3只小猴。"},
                    {"title": "十位商0占位", "narration": "十位0除以3得0占位，再分6颗单桃得102个。"},
                ],
                "sceneCode": """
                const m1 = kit.pawn('小猴1', { kind: 'animal', color: '#b45309' });
                const p = kit.sphere(0.12, { color: '#fb7185' });
                return {
                  update(stepIndex, stepProgress, totalProgress, elapsedSec) {
                    p.position.y = 0.2 + 0.1 * Math.sin(elapsedSec);
                  }
                };
                """,
            }
            return json.dumps(resp_obj, ensure_ascii=False), 780, 460

        gen = Live3DSceneGenerator(ark_api_key="dummy-key", stream_transport=fake_dual_stream)
        outcome = gen.generate_live_3d(image_base64_or_url=tiny_png_url, force_regenerate=True)
        self.assertEqual(outcome.status, "OK")
        self.assertEqual(len(calls), 3)
        # Stage 1 tried Pro (with image, <=18s), fell back to Lite (with image), then Stage 2 used Lite WITHOUT image (28s)!
        self.assertEqual(calls[0][0], "doubao-seed-2-1-pro-260915")
        self.assertTrue(calls[0][2])
        self.assertLessEqual(calls[0][1], 18.0)
        self.assertEqual(calls[1][0], "doubao-seed-2-1-lite-260915")
        self.assertTrue(calls[1][2])
        self.assertEqual(calls[2][0], "doubao-seed-2-1-lite-260915")
        self.assertFalse(calls[2][2])
        self.assertAlmostEqual(calls[2][1], 28.0, places=1)

        # Verify Gateway NEVER silently falls back to UNIVERSAL_MATH_3D when prefer_live_3d=True fails!
        def always_timeout_stream(*_args: Any, **_kwargs: Any) -> Tuple[str, int, int]:
            raise TimeoutError("Simulated network outage")

        failing_gen = Live3DSceneGenerator(ark_api_key="dummy-key", stream_transport=always_timeout_stream)
        gw_fail = PopbookGatewayService(live_3d_generator=failing_gen)
        code_err, data_err = gw_fail.handle_scan_solve(
            {
                "client_id": "test_no_fake_fallback",
                "client_seq_id": 1,
                "raw_text": "306个桃子平均分给3只猴子，每只猴子分到多少个？",
                "prefer_live_3d": True,
            }
        )
        self.assertEqual(code_err, 200)
        self.assertEqual(data_err["status"], "FUSED_OUT_OF_SCOPE")
        self.assertEqual(data_err["route_path"], "VLM_NETWORK_ERROR")
        self.assertEqual(data_err["problem_family"], "OUT_OF_SCOPE")
        self.assertIsNone(data_err["solution"])
        self.assertIn("绝不用假模板充数", data_err["ui_message"])

    def test_06_json_extractor_skips_stray_braces_and_logs_preview(self) -> None:
        from server.vlm_adapter import _extract_json_block

        # Stray JS/math braces before actual JSON object (the exact bug that caused `line 1 column 2 (char 1)`)
        noisy = (
            "思路：先用集合 {x | x > 0} 和伪代码 {stepIndex: 0} 分析，然后输出完整结果：\n"
            "```js\nconst demo = { a: 1 };\n```\n"
            "```json\n"
            '{"status": "OK", "title": "测试题", "sceneCode": "kit.box(1,1,1); return { update() {} };",}\n'
            "```"
        )
        parsed = _extract_json_block(noisy)
        self.assertEqual(parsed["status"], "OK")
        self.assertEqual(parsed["title"], "测试题")

        # Malformed non-JSON error includes sanitized raw_preview for fast log diagnosis
        with self.assertRaises(ValueError) as ctx:
            _extract_json_block("{not_quoted: 123}")
        self.assertIn("raw_preview=", str(ctx.exception))

    def test_07_prebuilt_grade1_grade2_bank_hit_for_text_and_photo_and_zero_false_hits(self) -> None:
        tiny_png_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
        )
        calls: List[Tuple[str, bool]] = []

        def fake_vision_and_coder(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Tuple[str, int, int]:
            model = str(payload.get("model"))
            msg_content = payload["messages"][-1]["content"]
            has_img = isinstance(msg_content, list) and any(
                isinstance(p, dict) and p.get("type") == "image_url" for p in msg_content
            )
            calls.append((model, has_img))
            if has_img:
                # Simulate Stage 1 Vision reading a Grade 1 textbook photo (with OCR phrasing variations!)
                return (
                    "【题干与算式】科学课上，同学们到校园观察认识植物。小军认识了13种植物，小宁认识了6种植物。小军比小宁多认识了几种植物？13 - 6 = 7\n"
                    "【情境物体与数量】13株绿色校园植物标本与6株对照标本。",
                    350,
                    90,
                )
            # Stage 2 coder (should ONLY be called when bank misses or force_regenerate=True!)
            resp_obj = {
                "status": "OK",
                "title": "强制重绘新视角",
                "stemText": "小军认识了13种植物，小宁认识了6种植物。小军比小宁多认识了几种？",
                "summaryText": "13 - 6 = 7（种）",
                "fullAnswerText": "小军比小宁多认识 7 种植物。",
                "equationLines": ["13 - 6 = 7"],
                "steps": [{"title": "对比数量", "narration": "对比 13 种和 6 种植物。"}],
                "sceneCode": "const b = kit.box(1,1,1); return { update(stepIndex, stepProgress) { b.position.y = stepProgress; } };",
            }
            return json.dumps(resp_obj, ensure_ascii=False), 500, 300

        live_gen = Live3DSceneGenerator(ark_api_key="dummy-key", stream_transport=fake_vision_and_coder)
        gw = PopbookGatewayService(live_3d_generator=live_gen)

        # Health must expose prebuilt LIVE_GEN_3D bank count (>= 1054) while preserving canonical_bank_count=10
        health = gw.get_health()
        self.assertEqual(health["canonical_bank_count"], 10)
        self.assertGreaterEqual(health["question_bank"]["liveGen3dItems"], 1054)

        # 1) Direct text query of a Grade 1B problem -> INSTANT BANK_HIT (0 VLM calls!)
        code_txt, res_txt = gw.handle_scan_solve(
            {
                "client_id": "bank_client",
                "client_seq_id": 1,
                "raw_text": "小军认识了13种植物，小宁认识了6种植物，小军比小宁多认识了几种植物？",
                "prefer_live_3d": True,
            }
        )
        self.assertEqual(code_txt, 200)
        self.assertEqual(res_txt["status"], "OK")
        self.assertEqual(res_txt["route_path"], "BANK_HIT")
        self.assertEqual(res_txt["matched_canonical_id"], "bsdb_1b_p041_01")
        self.assertEqual(res_txt["problem_family"], "LIVE_GEN_3D")
        self.assertFalse(res_txt["telemetry"]["vlm_called"])
        self.assertEqual(len(calls), 0)

        # 2) Photo scan of Grade 1B problem -> Stage 1 Vision ONLY (1 call), BANK_HIT, Stage 2 Coder SKIPPED!
        code_img, res_img = gw.handle_scan_solve(
            {
                "client_id": "bank_client",
                "client_seq_id": 2,
                "image_base64": tiny_png_url,
                "prefer_live_3d": True,
            }
        )
        self.assertEqual(code_img, 200)
        self.assertEqual(res_img["status"], "OK")
        self.assertEqual(res_img["route_path"], "BANK_HIT")
        self.assertEqual(res_img["matched_canonical_id"], "bsdb_1b_p041_01")
        self.assertTrue(res_img["telemetry"]["bank_hit"])
        self.assertEqual(len(calls), 1)
        self.assertTrue(calls[0][1])  # ONLY Vision blueprint was called, NOT Stage 2 coder!

        # 3) Explicit force_regenerate=True -> bypasses bank and invokes Stage 2 coder!
        code_regen, res_regen = gw.handle_scan_solve(
            {
                "client_id": "bank_client",
                "client_seq_id": 3,
                "raw_text": "小军认识了13种植物，小宁认识了6种植物，小军比小宁多认识了几种植物？",
                "prefer_live_3d": True,
                "force_regenerate": True,
            }
        )
        self.assertEqual(code_regen, 200)
        self.assertEqual(res_regen["route_path"], "LIVE_GEN_3D")
        self.assertEqual(res_regen["title"], "强制重绘新视角")

        # 4) Negative number-mismatch guard: 14 vs 13 MUST NOT falsely match bsdb_1b_p041_01!
        self.assertIsNone(
            gw.question_bank.match_published_live3d(
                stem_text="小军认识了14种植物，小宁认识了6种植物，小军比小宁多认识了几种植物？"
            )
        )
        # 5) Grade 2A & Grade 1A OCR-style queries hit exact bespoke scenes
        m_1a = gw.question_bank.match_published_live3d(
            blueprint_text="【题干与算式】可爱的校园门口，草地上一共有2只小兔，数一数有几只小兔？\n【情境物体与数量】2只白色小兔在校园草地上。"
        )
        self.assertIsNotNone(m_1a)
        self.assertEqual(m_1a["item"]["id"], "bsdb_1a_p002_01")

        m_2a = gw.question_bank.match_published_live3d(
            blueprint_text="【题干与算式】一共有48根胡萝卜，8根装1篮，可以装几篮？运走2篮，还剩下多少根胡萝卜？\n【情境物体与数量】48根橙色胡萝卜、竹篮。"
        )
        self.assertIsNotNone(m_2a)
        self.assertEqual(m_2a["item"]["id"], "bsdb_2a_p089_02")

    def test_08_whole_page_p26_multi_problem_match_and_direct_pick(self) -> None:
        tiny_png_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
        )
        # Exact Vision output captured from user's real iPhone scan of Grade 1A P26!
        real_p26_summary = (
            "识别到4道独立大题：1.圈一圈填一填，对比3猴4兔、3猴2鸟，填多少与＞＜；"
            "2.多的画√少的画○，对比两组粉色方块、蓝圆与橙圆；"
            "3.填一填，完成7○3、2＞□、3○3、7=□、□＜5；"
            "4.从给定数列中分别筛出大于4、小于6的数写入田字格。"
        )

        def fake_p26_whole_page_stream(*_args: Any, **_kwargs: Any) -> Tuple[str, int, int]:
            return f"STATUS: MULTI_PROBLEM | {real_p26_summary}", 380, 95

        live_gen = Live3DSceneGenerator(ark_api_key="dummy-key", stream_transport=fake_p26_whole_page_stream)
        gw = PopbookGatewayService(live_3d_generator=live_gen)

        # 1) Whole-page scan returns PAGE_MATCH listing Grade 1A P26《动物乐园》prebuilt 3D items!
        code, res = gw.handle_scan_solve(
            {
                "client_id": "p26_client",
                "client_seq_id": 1,
                "image_base64": tiny_png_url,
                "prefer_live_3d": True,
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(res["route_path"], "PAGE_MATCH")
        pm = res.get("page_match")
        self.assertIsNotNone(pm)
        self.assertEqual(pm["book_id"], "1A")
        self.assertEqual(pm["print_page"], 26)
        item_ids = [it["id"] for it in pm["items"]]
        for expected_id in ("bsdb_1a_p026_02", "bsdb_1a_p026_03", "bsdb_1a_p026_04", "bsdb_1a_p026_05"):
            self.assertIn(expected_id, item_ids)

        # 2) Tapping any card calls bank_item_id -> instant BANK_HIT (0 VLM tokens!)
        code_pick, res_pick = gw.handle_scan_solve(
            {
                "client_id": "p26_client",
                "client_seq_id": 2,
                "bank_item_id": "bsdb_1a_p026_04",
                "prefer_live_3d": True,
            }
        )
        self.assertEqual(code_pick, 200)
        self.assertEqual(res_pick["status"], "OK")
        self.assertEqual(res_pick["route_path"], "BANK_HIT")
        self.assertEqual(res_pick["matched_canonical_id"], "bsdb_1a_p026_04")
        self.assertFalse(res_pick["telemetry"]["vlm_called"])

        # 3) Single cropped Grade 1A P26 exercises (including visual shorthand `3猴4兔` and pure symbols `7○3...`) ALSO match directly!
        m_q1 = gw.question_bank.match_published_live3d(
            blueprint_text="【题干与算式】圈一圈填一填，对比3猴4兔、3猴2鸟，填多少与＞＜\n【情境物体与数量】3只猴子、4只兔子、2只小鸟"
        )
        self.assertIsNotNone(m_q1)
        self.assertEqual(m_q1["item"]["id"], "bsdb_1a_p026_02")

        m_q3 = gw.question_bank.match_published_live3d(
            blueprint_text="【题干与算式】填一填：7○3、2＞□、3○3、7=□、□＜5"
        )
        self.assertIsNotNone(m_q3)
        self.assertEqual(m_q3["item"]["id"], "bsdb_1a_p026_04")

    def test_09_qa_regression_decimals_guards_dedup_and_bank_direct_open(self) -> None:
        from server.question_bank_store import (
            _extract_number_set,
            _normalize_text_for_matching,
        )

        # 1) Decimal preservation: `1.5`, `3.14`, `0.8` MUST NEVER be truncated to `5`, `14`, `8`!
        norm_len = _normalize_text_for_matching("1. 一块长方形布长 1.5 米，宽 0.8 米，取 3.14 算圆周长。")
        nums = _extract_number_set(norm_len)
        self.assertIn("1.5", nums)
        self.assertIn("0.8", nums)
        self.assertIn("3.14", nums)
        self.assertNotIn("5", nums)
        self.assertNotIn("8", nums)
        self.assertNotIn("14", nums)

        self.assertEqual(_extract_number_set("0.8 元一支铅笔"), {"0.8", "1"})
        self.assertEqual(_extract_number_set("取 3.14"), {"3.14"})
        self.assertEqual(_extract_number_set("长 1.5 米"), {"1.5"})

        vlm_call_count = 0

        def tracking_stream(*_args: Any, **_kwargs: Any) -> Tuple[str, int, int]:
            nonlocal vlm_call_count
            vlm_call_count += 1
            raise AssertionError("VLM MUST NOT be called for invalid bank_item_id or paused LIVE_GEN_3D")

        live_gen = Live3DSceneGenerator(ark_api_key="dummy-key", stream_transport=tracking_stream)
        gw = PopbookGatewayService(live_3d_generator=live_gen)

        # 2) Whole-page decimal summary & generic numberless summary MUST NOT false-match Grade 1-2 bank
        self.assertIsNone(
            gw.question_bank.match_page_multi_problems(
                "识别到3道独立大题：1.一块菜地长 1.5 米宽 0.8 米求面积；2.圆半径 2 厘米取 3.14 求周长；3.买 0.8 元练习本 5 本共多少钱"
            )
        )
        self.assertIsNone(
            gw.question_bank.match_page_multi_problems(
                "识别到3道独立大题：1.看图列式计算一共多少个；2.算一算填一填括号里的数；3.比一比谁多谁少"
            )
        )

        # 3) Tier A containment number guard: missing number substring MUST NOT falsely match!
        self.assertIsNone(
            gw.question_bank.match_published_live3d(
                stem_text="小军认识了许多种植物，小宁认识了一些植物，小军比小宁多认识了几种植物"
            )
        )

        # 4) Duplicate entry["id"] in index (from multi-row textbook_mappings) MUST NOT self-trigger ambiguity fuse
        idx_copy = list(gw.question_bank._load_live3d_index())
        p041 = next(e for e in idx_copy if e["id"] == "bsdb_1b_p041_01")
        gw.question_bank._live3d_index_cache = idx_copy + [dict(p041)]
        try:
            dedup_hit = gw.question_bank.match_published_live3d(
                stem_text="科学课小军认识13种植物，小宁认识6种植物，多几种？"
            )
            self.assertIsNotNone(dedup_hit)
            self.assertEqual(dedup_hit["item"]["id"], "bsdb_1b_p041_01")
        finally:
            gw.question_bank._live3d_index_cache = None

        # 5) Valid bank_item_id returns aligned TextbookMeta (`grade: "一年级"`, `printPage: 26`)
        code_ok, res_ok = gw.handle_scan_solve(
            {
                "client_id": "qa_bank_client",
                "client_seq_id": 1,
                "bank_item_id": "bsdb_1a_p026_04",
                "prefer_live_3d": True,
            }
        )
        self.assertEqual(code_ok, 200)
        self.assertEqual(res_ok["status"], "OK")
        tb_meta = res_ok.get("textbook_meta") or {}
        self.assertEqual(tb_meta.get("publisher"), "北师大版")
        self.assertEqual(tb_meta.get("grade"), "一年级")
        self.assertEqual(tb_meta.get("semester"), "上册")
        self.assertEqual(tb_meta.get("printPage"), 26)

        # 6) Invalid bank_item_id fails explicitly with BANK_ITEM_NOT_FOUND and ZERO VLM calls!
        code_bad, res_bad = gw.handle_scan_solve(
            {
                "client_id": "qa_bank_client",
                "client_seq_id": 2,
                "bank_item_id": "nonexistent_item_9999",
                "prefer_live_3d": True,
            }
        )
        self.assertEqual(code_bad, 200)
        self.assertEqual(res_bad["status"], "FUSED_OUT_OF_SCOPE")
        self.assertEqual(res_bad["route_path"], "BANK_ITEM_NOT_FOUND")
        self.assertEqual(res_bad["out_of_scope_reason"], "bank_item_not_found")
        self.assertFalse(res_bad["telemetry"]["vlm_called"])
        self.assertEqual(vlm_call_count, 0)

        # 7) Pausing LIVE_GEN_3D blocks bank_item_id direct open with ENGINE_PAUSED!
        gw.update_engine_flags({"engine_type": "LIVE_GEN_3D", "is_enabled": False, "reason": "qa_pause_bank"})
        code_paused, res_paused = gw.handle_scan_solve(
            {
                "client_id": "qa_bank_client",
                "client_seq_id": 3,
                "bank_item_id": "bsdb_1a_p026_04",
                "prefer_live_3d": True,
            }
        )
        self.assertEqual(code_paused, 200)
        self.assertEqual(res_paused["status"], "ENGINE_PAUSED")
        self.assertEqual(res_paused["pause_reason"], "qa_pause_bank")
        self.assertEqual(vlm_call_count, 0)

    def test_10_detect_page_p26_normalization_reading_order_and_consensus_prematch(self) -> None:
        tiny_png_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
        )
        captured_calls: List[Tuple[str, Dict[str, Any], float]] = []

        # Intentionally return 1A P26's 4 exercises OUT OF ORDER in 0..1000 integer coordinates
        # plus malformed/tiny boxes (must be discarded) and slightly out-of-range coords (must clamp)!
        def fake_p26_detect_stream(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Tuple[str, int, int]:
            captured_calls.append((str(payload.get("model")), dict(payload), total_timeout))
            resp_obj = {
                "status": "OK",
                "problems": [
                    # Out-of-order Q4 (bottom row)
                    {
                        "label": "第4题",
                        "bbox": [45, 760, 960, 965],
                        "stem_preview": "从给定数列中分别筛出大于4、小于6的数写入田字格",
                    },
                    # Malformed box: too narrow (w=0.05 < 0.08) -> must drop
                    {
                        "label": "页码噪声",
                        "bbox": [480, 920, 530, 990],
                        "stem_preview": "26",
                    },
                    # Malformed box: reversed x2 < x1 -> must drop
                    {
                        "label": "畸形框",
                        "bbox": [700, 100, 300, 250],
                        "stem_preview": "无效",
                    },
                    # Malformed box: too flat (h=0.03 < 0.05) -> must drop
                    {
                        "label": "横幅标题",
                        "bbox": [50, 20, 950, 50],
                        "stem_preview": "练一练",
                    },
                    # Out-of-order Q2 (second row, slightly clipped negative x1 -> clamp to 0.0)
                    {
                        "label": "第2题",
                        "bbox": [-15, 360, 955, 550],
                        "stem_preview": "多的画√少的画○，对比两组粉色方块、蓝圆与橙圆",
                    },
                    # Out-of-order Q3 (third row)
                    {
                        "label": "第3题",
                        "bbox": [50, 575, 1030, 740],
                        "stem_preview": "填一填：7○3、2＞□、3○3、7=□、□＜5",
                    },
                    # Out-of-order Q1 (top row)
                    {
                        "label": "第1题",
                        "bbox": [50, 120, 950, 340],
                        "stem_preview": "圈一圈填一填，对比3猴4兔、3猴2鸟，填多少与＞＜",
                    },
                ],
            }
            return json.dumps(resp_obj, ensure_ascii=False), 610, 240

        self.assertIn("0～1000", PAGE_DETECT_SYSTEM_PROMPT)
        live_gen = Live3DSceneGenerator(ark_api_key="dummy-key", stream_transport=fake_p26_detect_stream)
        gw = PopbookGatewayService(live_3d_generator=live_gen)

        req_body = json.dumps(
            {
                "client_id": "detect_p26_client",
                "client_seq_id": 1,
                "image_base64": tiny_png_url,
            },
            ensure_ascii=False,
        ).encode("utf-8")
        http_code, res = gw.dispatch("POST", "/api/v1/scan/detect-page", req_body)

        self.assertEqual(http_code, 200)
        self.assertEqual(res["status"], "OK")
        self.assertEqual(res["route_path"], "PAGE_BOXES")
        self.assertEqual(res["client_seq_id"], 1)
        self.assertTrue(res["session_id"])
        self.assertEqual(res["page_label"], "北师大版 一年级上册 P26《动物乐园》")
        self.assertIn("4 道题", res["ui_message"])

        # Verify VLM call config: Lite primary, <=12s budget, compact prompt, thinking disabled, json_object
        self.assertEqual(len(captured_calls), 1)
        called_model, called_payload, called_budget = captured_calls[0]
        self.assertEqual(called_model, "doubao-seed-2-1-lite-260915")
        self.assertLessEqual(called_budget, 12.0)
        self.assertEqual(called_payload["messages"][0]["content"], PAGE_DETECT_FAST_SYSTEM_PROMPT)
        self.assertEqual(called_payload["thinking"], {"type": "disabled"})
        self.assertEqual(called_payload["response_format"], {"type": "json_object"})

        # Verify telemetry fields
        tel = res["telemetry"]
        self.assertTrue(tel["vlm_called"])
        self.assertEqual(tel["vlm_provider"], "volc_doubao_page_detect")
        self.assertEqual(tel["vision_model"], "doubao-seed-2-1-lite-260915")
        self.assertEqual(tel["input_tokens"], 610)
        self.assertEqual(tel["output_tokens"], 240)
        self.assertGreaterEqual(tel["latency_ms"], 0.0)

        # Verify malformed boxes dropped, 0..1000 normalized & clamped to [0..1], reading-order sorted & re-indexed
        problems = res["problems"]
        self.assertEqual(len(problems), 4)
        self.assertEqual([p["index"] for p in problems], [1, 2, 3, 4])
        self.assertEqual([p["label"] for p in problems], ["第1题", "第2题", "第3题", "第4题"])
        self.assertEqual(problems[0]["bbox"], [0.05, 0.12, 0.95, 0.34])
        self.assertEqual(problems[1]["bbox"], [0.0, 0.36, 0.955, 0.55])
        self.assertEqual(problems[2]["bbox"], [0.05, 0.575, 1.0, 0.74])
        self.assertEqual(problems[3]["bbox"], [0.045, 0.76, 0.96, 0.965])
        for p in problems:
            x1, y1, x2, y2 = p["bbox"]
            self.assertTrue(0.0 <= x1 < x2 <= 1.0)
            self.assertTrue(0.0 <= y1 < y2 <= 1.0)
            self.assertLessEqual(len(p["stem_preview"]), 80)

        # Verify all 4 boxes uniquely & accurately pre-matched to bsdb_1a_p026_02..05 with NO duplicates!
        matched_ids = [p["matched_bank_item"]["id"] for p in problems]
        self.assertEqual(
            matched_ids,
            ["bsdb_1a_p026_02", "bsdb_1a_p026_03", "bsdb_1a_p026_04", "bsdb_1a_p026_05"],
        )
        self.assertEqual(len(set(matched_ids)), 4)
        for p in problems:
            m = p["matched_bank_item"]
            self.assertEqual(m["grade"], "一年级")
            self.assertEqual(m["semester"], "上册")
            self.assertEqual(m["print_page"], 26)
            self.assertEqual(m["lesson_title"], "动物乐园")
            self.assertGreater(m["match_score"], 0.45)

        # Verify 1-to-1 non-duplicate guard + foreign decimal guard even when page consensus exists!
        dup_and_foreign = [
            {"index": 1, "label": "第1题", "bbox": [0.05, 0.1, 0.95, 0.25], "stem_preview": "圈一圈填一填，对比3猴4兔、3猴2鸟，填多少与＞＜"},
            {"index": 2, "label": "第2题", "bbox": [0.05, 0.28, 0.95, 0.44], "stem_preview": "填一填：7○3、2＞□、3○3、7=□、□＜5"},
            {"index": 3, "label": "重复框", "bbox": [0.05, 0.48, 0.95, 0.64], "stem_preview": "圈一圈填一填，对比3猴4兔、3猴2鸟，填多少与＞＜"},
            {"index": 4, "label": "课外小数", "bbox": [0.05, 0.68, 0.95, 0.90], "stem_preview": "一块长方形布长1.5米宽0.8米，取3.14求圆周长"},
        ]
        enriched_dup, lbl_dup = gw.question_bank.match_detected_page_boxes(dup_and_foreign)
        self.assertEqual(lbl_dup, "北师大版 一年级上册 P26《动物乐园》")
        self.assertEqual(enriched_dup[0]["matched_bank_item"]["id"], "bsdb_1a_p026_02")
        self.assertEqual(enriched_dup[1]["matched_bank_item"]["id"], "bsdb_1a_p026_04")
        self.assertIsNone(enriched_dup[2]["matched_bank_item"])  # No duplicate mapping!
        self.assertIsNone(enriched_dup[3]["matched_bank_item"])  # Decimal foreign problem never false-matches!

        # Verify two-column horizontal band reading order (right box slightly higher y1 by 0.02 still sorts after left box)
        two_col_sorted = normalize_and_sort_detected_boxes(
            [
                {"label": "右上", "bbox": [520, 120, 960, 340], "stem_preview": "B"},
                {"label": "左上", "bbox": [40, 140, 480, 340], "stem_preview": "A"},
                {"label": "右下", "bbox": [520, 420, 960, 680], "stem_preview": "D"},
                {"label": "左下", "bbox": [40, 435, 480, 680], "stem_preview": "C"},
            ]
        )
        self.assertEqual([b["label"] for b in two_col_sorted], ["左上", "右上", "左下", "右下"])
        self.assertEqual([b["index"] for b in two_col_sorted], [1, 2, 3, 4])

    def test_11_detect_page_unbanked_single_non_math_stale_and_fallbacks(self) -> None:
        import io
        import urllib.error

        tiny_png_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
        )

        # 1) Unbanked exam paper (3 higher-grade/extracurricular problems) + Lite timeout -> Pro fallback
        fallback_calls: List[Tuple[str, bool, float]] = []

        def fake_unbanked_with_fallback(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Tuple[str, int, int]:
            model = str(payload.get("model"))
            has_rf = "response_format" in payload
            fallback_calls.append((model, has_rf, total_timeout))
            if "lite" in model:
                if has_rf:
                    # First attempt on Lite simulates HTTP 400 rejecting response_format -> auto plain retry
                    raise urllib.error.HTTPError(
                        url, 400, "Bad Request", {}, io.BytesIO(b'{"error":"response_format unsupported"}')
                    )
                # Second attempt on Lite simulates timeout -> fallback to Pro!
                raise TimeoutError("Lite detect exceeded 12s")
            resp_obj = {
                "status": "OK",
                "problems": [
                    {
                        "label": "第1题",
                        "bbox": [50, 80, 950, 310],
                        "stem_preview": "解方程：3x + 1.5 = 7.5，求未知数 x 的值",
                    },
                    {
                        "label": "第2题",
                        "bbox": [50, 350, 950, 610],
                        "stem_preview": "一个圆的半径是 2.5 厘米，取 3.14 求圆的周长和面积",
                    },
                    {
                        "label": "第3题",
                        "bbox": [50, 650, 950, 920],
                        "stem_preview": "甲乙两地相距 420 千米，两车相向而行 4 小时相遇，甲每小时 55 千米求乙速度",
                    },
                ],
            }
            return json.dumps(resp_obj, ensure_ascii=False), 500, 210

        gw_unbanked = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                ark_api_key="dummy-key", stream_transport=fake_unbanked_with_fallback
            )
        )
        code_u, res_u = gw_unbanked.handle_scan_detect_page(
            {"client_id": "unbanked_client", "client_seq_id": 1, "image_base64": tiny_png_url}
        )
        self.assertEqual(code_u, 200)
        self.assertEqual(res_u["status"], "OK")
        self.assertEqual(res_u["route_path"], "PAGE_BOXES")
        self.assertIsNone(res_u["page_label"])
        self.assertEqual(len(res_u["problems"]), 3)
        for p in res_u["problems"]:
            self.assertIsNone(p["matched_bank_item"])  # ZERO false hits on unbanked/higher-grade problems!
        # Lite tried with json_object (12s) -> 400 retry without json_object -> timeout -> fell back to Pro (18s)
        self.assertEqual(
            fallback_calls,
            [
                ("doubao-seed-2-1-lite-260915", True, 12.0),
                ("doubao-seed-2-1-lite-260915", False, 12.0),
                ("doubao-seed-2-1-pro-260915", True, 18.0),
            ],
        )
        self.assertEqual(res_u["telemetry"]["vision_model"], "doubao-seed-2-1-pro-260915")

        # 2) Single-problem photo -> route_path="SINGLE_PROBLEM"
        def fake_single_stream(*_args: Any, **_kwargs: Any) -> Tuple[str, int, int]:
            return (
                json.dumps(
                    {
                        "status": "OK",
                        "problems": [
                            {
                                "label": "第1题",
                                "bbox": [0.06, 0.14, 0.94, 0.86],
                                "stem_preview": "填一填：7○3、2＞□、3○3、7=□、□＜5",
                            }
                        ],
                    },
                    ensure_ascii=False,
                ),
                410,
                95,
            )

        gw_single = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                ark_api_key="dummy-key", stream_transport=fake_single_stream
            )
        )
        code_s, res_s = gw_single.handle_scan_detect_page(
            {"client_id": "single_client", "client_seq_id": 2, "image_base64": tiny_png_url}
        )
        self.assertEqual(code_s, 200)
        self.assertEqual(res_s["status"], "OK")
        self.assertEqual(res_s["route_path"], "SINGLE_PROBLEM")
        self.assertIsNone(res_s["page_label"])
        self.assertEqual(len(res_s["problems"]), 1)
        self.assertEqual(res_s["problems"][0]["matched_bank_item"]["id"], "bsdb_1a_p026_04")

        # 3) STALE_DISCARDED guard: older client_seq_id=1 rejected immediately with 0 VLM calls!
        code_stale_pre, res_stale_pre = gw_single.handle_scan_detect_page(
            {"client_id": "single_client", "client_seq_id": 1, "image_base64": tiny_png_url}
        )
        self.assertEqual(code_stale_pre, 200)
        self.assertEqual(res_stale_pre["status"], "STALE_DISCARDED")
        self.assertEqual(res_stale_pre["route_path"], "STALE_DISCARDED")
        self.assertFalse(res_stale_pre["telemetry"]["vlm_called"])
        self.assertEqual(res_stale_pre["problems"], [])

        # 4) In-flight STALE_DISCARDED guard: newer seq arrives while VLM is running -> dropped on return!
        gw_race: Any = None

        def fake_racy_stream(*_args: Any, **_kwargs: Any) -> Tuple[str, int, int]:
            # Simulate a newer client request (seq=10) advancing sequence mid-flight!
            gw_race._check_and_advance_seq("race_client", 10)
            return (
                json.dumps(
                    {
                        "status": "OK",
                        "problems": [
                            {"label": "第1题", "bbox": [100, 100, 900, 800], "stem_preview": "3 + 5 = 8"}
                        ],
                    },
                    ensure_ascii=False,
                ),
                320,
                70,
            )

        gw_race = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                ark_api_key="dummy-key", stream_transport=fake_racy_stream
            )
        )
        code_race, res_race = gw_race.handle_scan_detect_page(
            {"client_id": "race_client", "client_seq_id": 5, "image_base64": tiny_png_url}
        )
        self.assertEqual(code_race, 200)
        self.assertEqual(res_race["status"], "STALE_DISCARDED")
        self.assertEqual(res_race["route_path"], "STALE_DISCARDED")
        self.assertEqual(res_race["problems"], [])

        # 5) Non-math photo -> status="NON_MATH", route_path="NON_MATH"
        def fake_non_math_stream(*_args: Any, **_kwargs: Any) -> Tuple[str, int, int]:
            return (
                json.dumps(
                    {
                        "status": "NON_MATH",
                        "reason": "未在图片中识别到数学题目",
                        "problems": [],
                    },
                    ensure_ascii=False,
                ),
                290,
                40,
            )

        gw_nm = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                ark_api_key="dummy-key", stream_transport=fake_non_math_stream
            )
        )
        code_nm, res_nm = gw_nm.handle_scan_detect_page(
            {"client_id": "non_math_client", "client_seq_id": 1, "image_base64": tiny_png_url}
        )
        self.assertEqual(code_nm, 200)
        self.assertEqual(res_nm["status"], "NON_MATH")
        self.assertEqual(res_nm["route_path"], "NON_MATH")
        self.assertIsNone(res_nm["page_label"])
        self.assertEqual(res_nm["problems"], [])
        self.assertIn("未在图片中识别到数学题目", res_nm["ui_message"])

    def test_12_bbox_string_parsing_and_incremental_stream_extractor(self) -> None:
        # 1) `normalize_and_sort_detected_boxes` accepts both comma/space/bracketed strings and lists
        mixed_raw = [
            {"label": "第4题", "bbox": "45 760 960 965", "stem_preview": "大于4的数(9,6,4,7)"},
            {"label": "第1题", "bbox": "80,100,865,240", "stem_preview": "3猴4兔,3○4"},
            {"label": "第2题", "bbox": "[50, 360, 955, 550]", "stem_preview": "5粉块4粉块"},
            {"label": "第3题", "bbox": "0.05, 0.575, 0.98, 0.74", "stem_preview": "7○3,2>□,3○3"},
            # Malformed strings must be rejected cleanly
            {"label": "缺坐标", "bbox": "80,100,865", "stem_preview": "bad"},
            {"label": "非数字", "bbox": "80,abc,865,240", "stem_preview": "bad"},
            {"label": "倒置", "bbox": "900,100,100,240", "stem_preview": "bad"},
        ]
        norm_boxes = normalize_and_sort_detected_boxes(mixed_raw)
        self.assertEqual(len(norm_boxes), 4)
        self.assertEqual([b["label"] for b in norm_boxes], ["第1题", "第2题", "第3题", "第4题"])
        self.assertEqual(norm_boxes[0]["bbox"], [0.08, 0.1, 0.865, 0.24])
        self.assertEqual(norm_boxes[1]["bbox"], [0.05, 0.36, 0.955, 0.55])
        self.assertEqual(norm_boxes[2]["bbox"], [0.05, 0.575, 0.98, 0.74])
        self.assertEqual(norm_boxes[3]["bbox"], [0.045, 0.76, 0.96, 0.965])

        # 2) Incremental brace-depth & string-escape state machine `_extract_completed_problem_objects`
        # Feed semantic chunks split mid-object (including braces/quotes inside strings)
        chunks = [
            '{"note":"fake \\"problems\\": [{\\"x\\":1}] inside string","status":"OK","problems":[',
            '{"label":"第1题","bbox":"80,100,865,240","stem_preview":"算式 {3+4}=7 和 \\"引号\\" ',
            '\\\\ 反斜杠"},',
            '{"label":"第2题","bbox":[50,360,950,550],"stem_preview":"7○3, ',
            '2>□, [1,2]"},',
            '{"label":"第3题","bbox":"50,580,960,820","stem_preview":"306÷3=102"}]}',
        ]
        acc = ""
        counts_per_chunk: List[int] = []
        for piece in chunks:
            acc += piece
            counts_per_chunk.append(len(_extract_completed_problem_objects(acc)))
        self.assertEqual(counts_per_chunk, [0, 0, 1, 1, 2, 3])
        # Also verify 1-character-at-a-time streaming stability (never crashes, monotonic 0->1->2->3)
        prev_cnt = 0
        for cut in range(1, len(acc) + 1):
            cur_cnt = len(_extract_completed_problem_objects(acc[:cut]))
            self.assertGreaterEqual(cur_cnt, prev_cnt)
            prev_cnt = cur_cnt
        self.assertEqual(prev_cnt, 3)
        final_objs = _extract_completed_problem_objects(acc)
        self.assertEqual(final_objs[0]["label"], "第1题")
        self.assertEqual(final_objs[0]["bbox"], "80,100,865,240")
        self.assertIn("{3+4}=7", final_objs[0]["stem_preview"])
        self.assertEqual(final_objs[1]["bbox"], [50, 360, 950, 550])
        self.assertEqual(final_objs[2]["stem_preview"], "306÷3=102")

        # 3) `detect_page_problems_stream` yields incremental ("box", ...) BEFORE ("final", ...)
        tiny_png_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
        )
        stream_pieces = [
            '{"status":"OK","problems":[',
            '{"label":"第2题","bbox":"50,500,950,760","stem_preview":"7○3,2>□"},',
            '{"label":"第1题","bbox":"80,100,865,300","stem_preview":"3猴4兔,3○4"}',
            ']}',
        ]

        def fake_chunk_transport(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Iterator[Tuple[str, int, int]]:
            for idx_p, p_str in enumerate(stream_pieces):
                yield p_str, 320, (idx_p + 1) * 40

        gen = Live3DSceneGenerator(
            ark_api_key="dummy-key", chunk_stream_transport=fake_chunk_transport
        )
        events = list(gen.detect_page_problems_stream(tiny_png_url))
        self.assertEqual([e[0] for e in events], ["box", "box", "final"])
        # Streaming boxes arrive in stream order as soon as each object closes
        self.assertEqual(events[0][1]["bbox"], [0.05, 0.5, 0.95, 0.76])
        self.assertEqual(events[1][1]["bbox"], [0.08, 0.1, 0.865, 0.3])
        # Final event sorts them in reading order (y1=0.1 first, then y1=0.5)
        final_res = events[2][1]
        self.assertEqual(final_res["status"], "OK")
        self.assertEqual(final_res["model"], "doubao-seed-2-1-lite-260915")
        self.assertEqual([b["label"] for b in final_res["problems"]], ["第1题", "第2题"])

        # 4) Lite returning 0 valid boxes (non-NON_MATH) falls back to Pro; NON_MATH does NOT call Pro
        zero_box_models: List[str] = []

        def fake_zero_box_then_pro(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Tuple[str, int, int]:
            m = str(payload.get("model"))
            zero_box_models.append(m)
            if "lite" in m:
                return json.dumps({"status": "OK", "problems": []}), 220, 20
            return (
                json.dumps(
                    {
                        "status": "OK",
                        "problems": [
                            {"label": "第1题", "bbox": "60,120,940,420", "stem_preview": "306÷3=102"}
                        ],
                    }
                ),
                400,
                60,
            )

        gen_zb = Live3DSceneGenerator(ark_api_key="dummy-key", stream_transport=fake_zero_box_then_pro)
        res_zb = gen_zb.detect_page_problems(tiny_png_url)
        self.assertEqual(
            zero_box_models,
            ["doubao-seed-2-1-lite-260915", "doubao-seed-2-1-pro-260915"],
        )
        self.assertEqual(len(res_zb["problems"]), 1)
        self.assertEqual(res_zb["model"], "doubao-seed-2-1-pro-260915")

    def test_13_local_ocr_textbook_anchor_affine_and_paper_split(self) -> None:
        import tempfile
        from pathlib import Path

        tiny_png_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
        )

        # 1) Graceful degradation when rapidocr_onnxruntime is not installed
        default_det = LocalOCRPageDetector()
        if not default_det.is_available():
            self.assertIsNone(default_det.detect_page_local_fast(tiny_png_url))

        # 2) Build a temporary textbook_page_index.json with P26 (target) + P27 (distractor) + P42 (other grade)
        with tempfile.TemporaryDirectory() as td:
            idx_path = Path(td) / "textbook_page_index.json"
            p26_pdf_lines = [
                {"t": "练一练", "b": [0.08, 0.04, 0.25, 0.08]},
                {"t": "1. 说一说，圈一圈，填一填。", "b": [0.08, 0.12, 0.55, 0.16]},
                {"t": "小猴和小兔比，3○4，小猴和小鸟比，3○2", "b": [0.10, 0.22, 0.88, 0.28]},
                {"t": "2. 多的画√，少的画○。粉色方块与蓝圆橙圆", "b": [0.08, 0.38, 0.78, 0.43]},
                {"t": "3. 填一填：7○3  2>□  3○3  7=□  □<5", "b": [0.08, 0.58, 0.85, 0.64]},
                {"t": "4. 大于4的数 9,6,4,7,3,5,1,10 小于6的数", "b": [0.08, 0.78, 0.90, 0.84]},
            ]
            p26_pdf_items = [
                {"id": "bsdb_1a_p026_02", "label": "第1题", "bbox": [0.05, 0.10, 0.95, 0.34], "stem_preview": "圈一圈填一填3猴4兔"},
                {"id": "bsdb_1a_p026_03", "label": "第2题", "bbox": [0.05, 0.36, 0.95, 0.55], "stem_preview": "多的画√少的画○"},
                {"id": "bsdb_1a_p026_04", "label": "第3题", "bbox": [0.05, 0.57, 0.95, 0.74], "stem_preview": "7○3,2>□,3○3,7=□,□<5"},
                {"id": "bsdb_1a_p026_05", "label": "第4题", "bbox": [0.05, 0.76, 0.95, 0.95], "stem_preview": "大于4的数小于6的数"},
            ]
            p27_distractor_lines = [
                {"t": "练一练", "b": [0.08, 0.04, 0.25, 0.08]},
                {"t": "填一填", "b": [0.08, 0.12, 0.28, 0.16]},
                {"t": "比一比哪根绳子最长，哪杯水最多", "b": [0.08, 0.26, 0.75, 0.32]},
                {"t": "高矮长短轻重练习 8○5 9>□", "b": [0.08, 0.52, 0.82, 0.58]},
            ]
            p42_monkey_lines = [
                {"t": "猴子的烦恼", "b": [0.10, 0.06, 0.42, 0.11]},
                {"t": "6÷3=2 3÷3=1 0÷3=0 0除以任何不是0的数都得0", "b": [0.08, 0.20, 0.90, 0.28]},
                {"t": "平均每只猴子分到多少个桃子 306÷3=102", "b": [0.08, 0.48, 0.88, 0.56]},
            ]
            index_data = {
                "version": 1,
                "pages": [
                    {
                        "book_id": "bsdb_1a",
                        "print_page": 26,
                        "grade": 1,
                        "semester": "上册",
                        "lesson_title": "动物乐园",
                        "ocr_lines": p26_pdf_lines,
                        "items": p26_pdf_items,
                    },
                    {
                        "book_id": "bsdb_1a",
                        "print_page": 27,
                        "grade": 1,
                        "semester": "上册",
                        "lesson_title": "比大小拓展",
                        "ocr_lines": p27_distractor_lines,
                        "items": [{"id": "bsdb_1a_p027_01", "label": "第1题", "bbox": [0.05, 0.12, 0.95, 0.50]}],
                    },
                    {
                        "book_id": "bsdb_3b",
                        "print_page": 8,
                        "grade": 3,
                        "semester": "下册",
                        "lesson_title": "猴子的烦恼",
                        "ocr_lines": p42_monkey_lines,
                        "items": [{"id": "bsdb_3b_p008_01", "label": "例题", "bbox": [0.05, 0.08, 0.95, 0.65]}],
                    },
                ],
            }
            idx_path.write_text(json.dumps(index_data, ensure_ascii=False), encoding="utf-8")

            # Simulate phone photo with 15% tabletop margin & scaling:
            # qx = 0.70 * px + 0.15, qy = 0.72 * py + 0.14 (with small OCR jitter)
            sx_true, sy_true, tx_true, ty_true = 0.70, 0.72, 0.15, 0.14
            W_px, H_px = 8, 8  # matches tiny_png_url 8x8 dimensions

            def _to_rapidocr_poly(pdf_b: List[float], jx: float = 0.0, jy: float = 0.0) -> List[List[float]]:
                qx1 = (sx_true * pdf_b[0] + tx_true + jx) * W_px
                qy1 = (sy_true * pdf_b[1] + ty_true + jy) * H_px
                qx2 = (sx_true * pdf_b[2] + tx_true + jx) * W_px
                qy2 = (sy_true * pdf_b[3] + ty_true + jy) * H_px
                return [[qx1, qy1], [qx2, qy1], [qx2, qy2], [qx1, qy2]]

            simulated_photo_ocr = [
                [_to_rapidocr_poly(p26_pdf_lines[0]["b"]), "练一练", 0.98],
                [_to_rapidocr_poly(p26_pdf_lines[1]["b"], 0.002, -0.002), "1. 说一说，圈一圈，填一填", 0.97],
                [_to_rapidocr_poly(p26_pdf_lines[2]["b"], -0.003, 0.002), "小猴和小兔比 3○4 小猴和小鸟比 3○2", 0.95],
                [_to_rapidocr_poly(p26_pdf_lines[3]["b"], 0.001, 0.003), "2. 多的画√，少的画○ 粉色方块与蓝圆橙圆", 0.96],
                [_to_rapidocr_poly(p26_pdf_lines[4]["b"], -0.002, -0.001), "3. 填一填：7○3 2>□ 3○3 7=□ □<5", 0.94],
                [_to_rapidocr_poly(p26_pdf_lines[5]["b"], 0.002, 0.001), "4. 大于4的数 9,6,4,7,3,5,1,10 小于6的数", 0.97],
            ]

            gw = PopbookGatewayService()
            det_p26 = LocalOCRPageDetector(
                index_path=idx_path,
                ocr_engine=lambda _img: (simulated_photo_ocr, [0.05, 0.01, 0.08]),
            )
            self.assertTrue(det_p26.is_available())
            local_hit = det_p26.detect_page_local_fast(tiny_png_url, question_bank=gw.question_bank)
            self.assertIsNotNone(local_hit)
            assert local_hit is not None
            self.assertEqual(local_hit["status"], "OK")
            self.assertEqual(local_hit["route_path"], "PAGE_BOXES")
            self.assertFalse(local_hit["vlm_called"])
            self.assertEqual(local_hit["vlm_provider"], "local_rapidocr_textbook_index")
            self.assertEqual(local_hit["page_label"], "北师大版 一年级上册 P26《动物乐园》")
            self.assertEqual(len(local_hit["problems"]), 4)

            # Verify affine-projected boxes accurately land in real photo coordinates (~15% tabletop margin)
            for item_pdf, proj_box in zip(p26_pdf_items, local_hit["problems"]):
                px1, py1, px2, py2 = item_pdf["bbox"]
                exp = [
                    sx_true * px1 + tx_true,
                    sy_true * py1 + ty_true,
                    sx_true * px2 + tx_true,
                    sy_true * py2 + ty_true,
                ]
                got = proj_box["bbox"]
                for g_v, e_v in zip(got, exp):
                    self.assertLess(abs(g_v - e_v), 0.02, msg=f"Affine drift too large: got={got}, exp={exp}")
                    self.assertTrue(0.0 <= g_v <= 1.0)
                # Direct question_bank.get_by_id binding succeeded for all 4 items
                self.assertIsNotNone(proj_box["matched_bank_item"])
                self.assertEqual(proj_box["matched_bank_item"]["id"], item_pdf["id"])

            # 3) Anti-false-match guard: generic headings ONLY ("练一练", "填一填", "比一比") MUST return None!
            det_generic = LocalOCRPageDetector(
                index_path=idx_path,
                ocr_engine=lambda _img: (
                    [
                        {"t": "练一练", "b": [0.1, 0.05, 0.3, 0.10], "c": 0.99},
                        {"t": "填一填", "b": [0.1, 0.18, 0.3, 0.23], "c": 0.99},
                        {"t": "比一比", "b": [0.1, 0.35, 0.3, 0.40], "c": 0.99},
                        {"t": "26", "b": [0.48, 0.92, 0.52, 0.96], "c": 0.99},
                    ],
                    [],
                ),
            )
            self.assertIsNone(det_generic.detect_page_local_fast(tiny_png_url, question_bank=gw.question_bank))

            # 4) Anti-cross-page collision guard: near-tie top1 vs top2 (margin < 0.12) MUST return None!
            tie_path = Path(td) / "tie_index.json"
            shared_lines = [
                {"t": "小明买文具一共花了36元，钢笔每支9元", "b": [0.08, 0.15, 0.85, 0.22]},
                {"t": "笔记本每本4元，买5本笔记本要花多少元", "b": [0.08, 0.38, 0.85, 0.45]},
                {"t": "还剩下多少元钱可以买橡皮", "b": [0.08, 0.62, 0.72, 0.69]},
            ]
            tie_data = {
                "pages": [
                    {
                        "book_id": "bsdb_2a",
                        "print_page": 10,
                        "grade": 2,
                        "semester": "上册",
                        "ocr_lines": shared_lines + [{"t": "附加题A：12+8=20", "b": [0.08, 0.82, 0.55, 0.88]}],
                        "items": [{"id": "a_1", "bbox": [0.05, 0.10, 0.95, 0.90]}],
                    },
                    {
                        "book_id": "bsdb_2a",
                        "print_page": 11,
                        "grade": 2,
                        "semester": "上册",
                        "ocr_lines": shared_lines + [{"t": "附加题B：15+7=22", "b": [0.08, 0.82, 0.55, 0.88]}],
                        "items": [{"id": "b_1", "bbox": [0.05, 0.10, 0.95, 0.90]}],
                    },
                ]
            }
            tie_path.write_text(json.dumps(tie_data, ensure_ascii=False), encoding="utf-8")
            det_tie = LocalOCRPageDetector(
                index_path=tie_path,
                ocr_engine=lambda _img: (shared_lines, []),
            )
            self.assertIsNone(det_tie.detect_page_local_fast(tiny_png_url, question_bank=gw.question_bank))

            # 5) Tier 1B crisp printed multi-problem paper fast split (>=3 consecutive numbered questions, >=35 CJK)
            printed_paper_lines = [
                {"t": "1. 学校图书馆买来故事书120本，科技书比故事书多35本，科技书有多少本？", "b": [0.06, 0.08, 0.92, 0.16], "c": 0.98},
                {"t": "2. 一辆汽车每小时行驶65千米，从甲地到乙地行驶了4小时，两地相距多少千米？", "b": [0.06, 0.34, 0.92, 0.42], "c": 0.98},
                {"t": "3. 小华有48颗糖果，平均分给6个好朋友，每个好朋友可以分到几颗糖果？", "b": [0.06, 0.62, 0.92, 0.70], "c": 0.98},
            ]
            split_ok = group_ocr_lines_into_problem_boxes(printed_paper_lines)
            self.assertIsNotNone(split_ok)
            assert split_ok is not None
            self.assertEqual(len(split_ok), 3)
            self.assertEqual([b["label"] for b in split_ok], ["第1题", "第2题", "第3题"])

            # Fewer than 3 questions or < 35 Chinese chars -> MUST return None (defer to Tier 2 VLM!)
            self.assertIsNone(group_ocr_lines_into_problem_boxes(printed_paper_lines[:2]))
            sparse_lines = [
                {"t": "1. 算一算 3+5=", "b": [0.06, 0.10, 0.40, 0.15], "c": 0.98},
                {"t": "2. 算一算 4+6=", "b": [0.06, 0.38, 0.40, 0.43], "c": 0.98},
                {"t": "3. 算一算 7+2=", "b": [0.06, 0.66, 0.40, 0.71], "c": 0.98},
            ]
            self.assertIsNone(group_ocr_lines_into_problem_boxes(sparse_lines))

    def test_14_detect_page_tier1_skip_vlm_and_tier2_http_sse_streaming(self) -> None:
        import tempfile
        import threading
        import urllib.request
        from pathlib import Path

        tiny_png_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
        )

        def _parse_sse_stream(raw_text: str) -> List[Tuple[str, Dict[str, Any]]]:
            parsed: List[Tuple[str, Dict[str, Any]]] = []
            for block in raw_text.strip().split("\n\n"):
                if not block.strip():
                    continue
                evt_name = "message"
                data_lines: List[str] = []
                for ln in block.splitlines():
                    if ln.startswith("event:"):
                        evt_name = ln[6:].strip()
                    elif ln.startswith("data:"):
                        data_lines.append(ln[5:].strip())
                if data_lines:
                    parsed.append((evt_name, json.loads("\n".join(data_lines))))
            return parsed

        # Case A: Tier 1 Local RapidOCR hit skips VLM completely (vlm_called=False) on BOTH JSON and SSE!
        with tempfile.TemporaryDirectory() as td:
            idx_path = Path(td) / "textbook_page_index.json"
            p26_lines = [
                {"t": "1. 说一说，圈一圈，填一填。", "b": [0.08, 0.12, 0.55, 0.16]},
                {"t": "小猴和小兔比 3○4 小猴和小鸟比 3○2", "b": [0.10, 0.22, 0.88, 0.28]},
                {"t": "3. 填一填：7○3 2>□ 3○3 7=□ □<5", "b": [0.08, 0.58, 0.85, 0.64]},
                {"t": "4. 大于4的数 9,6,4,7,3,5,1,10 小于6的数", "b": [0.08, 0.78, 0.90, 0.84]},
            ]
            idx_path.write_text(
                json.dumps(
                    {
                        "pages": [
                            {
                                "book_id": "bsdb_1a",
                                "print_page": 26,
                                "grade": 1,
                                "semester": "上册",
                                "lesson_title": "动物乐园",
                                "ocr_lines": p26_lines,
                                "items": [
                                    {"id": "bsdb_1a_p026_02", "label": "第1题", "bbox": [0.05, 0.10, 0.95, 0.34]},
                                    {"id": "bsdb_1a_p026_04", "label": "第3题", "bbox": [0.05, 0.57, 0.95, 0.74]},
                                ],
                            }
                        ]
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )

            vlm_call_count = 0

            def _should_not_call_vlm(*_args: Any, **_kwargs: Any) -> Tuple[str, int, int]:
                nonlocal vlm_call_count
                vlm_call_count += 1
                raise AssertionError("VLM must NOT be called when Tier 1 local OCR hits!")

            tier1_det = LocalOCRPageDetector(
                index_path=idx_path,
                ocr_engine=lambda _img: (p26_lines, []),
            )
            gw_tier1 = PopbookGatewayService(
                live_3d_generator=Live3DSceneGenerator(
                    ark_api_key="dummy-key", stream_transport=_should_not_call_vlm
                ),
                local_ocr_detector=tier1_det,
            )
            srv1 = create_http_server("127.0.0.1", 0, gateway=gw_tier1)
            port1 = srv1.server_address[1]
            t1 = threading.Thread(target=srv1.serve_forever, daemon=True)
            t1.start()
            try:
                # 1) Plain JSON POST -> application/json, vlm_called=False
                req_json = urllib.request.Request(
                    f"http://127.0.0.1:{port1}/api/v1/scan/detect-page",
                    data=json.dumps(
                        {"client_id": "t1_cli", "client_seq_id": 1, "image_base64": tiny_png_url}
                    ).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_json, timeout=5.0) as resp:
                    self.assertIn("application/json", resp.headers.get("Content-Type", ""))
                    body_j = json.loads(resp.read().decode("utf-8"))
                self.assertEqual(body_j["status"], "OK")
                self.assertEqual(body_j["route_path"], "PAGE_BOXES")
                self.assertFalse(body_j["telemetry"]["vlm_called"])
                self.assertEqual(body_j["telemetry"]["vlm_provider"], "local_rapidocr_textbook_index")
                self.assertEqual(len(body_j["problems"]), 2)
                self.assertEqual(vlm_call_count, 0)

                # 2) SSE POST (?stream=1) -> instant `event: done`, vlm_called=False
                req_sse = urllib.request.Request(
                    f"http://127.0.0.1:{port1}/api/v1/scan/detect-page?stream=1",
                    data=json.dumps(
                        {"client_id": "t1_cli", "client_seq_id": 2, "image_base64": tiny_png_url}
                    ).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_sse, timeout=5.0) as resp:
                    self.assertIn("text/event-stream", resp.headers.get("Content-Type", ""))
                    self.assertEqual(resp.headers.get("Cache-Control"), "no-cache")
                    self.assertEqual(resp.headers.get("X-Accel-Buffering"), "no")
                    sse_evts = _parse_sse_stream(resp.read().decode("utf-8"))
                self.assertEqual([e[0] for e in sse_evts], ["done"])
                self.assertFalse(sse_evts[0][1]["telemetry"]["vlm_called"])
                self.assertEqual(sse_evts[0][1]["page_label"], "北师大版 一年级上册 P26《动物乐园》")
                self.assertEqual(vlm_call_count, 0)
            finally:
                srv1.shutdown()
                srv1.server_close()

        # Case B: Tier 1 miss -> seamlessly falls back to Tier 2 Lite SSE (`event: box` + `event: done`)
        miss_det = LocalOCRPageDetector(ocr_engine=lambda _img: ([], []))

        def fake_lite_sse_chunks(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Iterator[Tuple[str, int, int]]:
            chunks = [
                '{"status":"OK","problems":[',
                '{"label":"第2题","bbox":"50,575,950,740","stem_preview":"填一填：7○3、2＞□、3○3、7=□、□＜5"},',
                '{"label":"第1题","bbox":"80,120,920,340","stem_preview":"圈一圈填一填，对比3猴4兔、3猴2鸟，填多少与＞＜"}',
                ']}',
            ]
            for i_c, ch in enumerate(chunks):
                yield ch, 410, (i_c + 1) * 55

        gw_tier2 = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                ark_api_key="dummy-key", chunk_stream_transport=fake_lite_sse_chunks
            ),
            local_ocr_detector=miss_det,
        )
        srv2 = create_http_server("127.0.0.1", 0, gateway=gw_tier2)
        port2 = srv2.server_address[1]
        t2 = threading.Thread(target=srv2.serve_forever, daemon=True)
        t2.start()
        try:
            # Trigger SSE via `Accept: text/event-stream` header
            req_hdr_sse = urllib.request.Request(
                f"http://127.0.0.1:{port2}/api/v1/scan/detect-page",
                data=json.dumps(
                    {"client_id": "t2_cli", "client_seq_id": 1, "image_base64": tiny_png_url}
                ).encode("utf-8"),
                headers={"Content-Type": "application/json", "Accept": "text/event-stream"},
                method="POST",
            )
            with urllib.request.urlopen(req_hdr_sse, timeout=5.0) as resp:
                self.assertIn("text/event-stream", resp.headers.get("Content-Type", ""))
                evts = _parse_sse_stream(resp.read().decode("utf-8"))

            self.assertEqual([e[0] for e in evts], ["box", "box", "done"])
            # First incremental box arrived immediately with parsed comma-string bbox!
            self.assertEqual(evts[0][1]["bbox"], [0.05, 0.575, 0.95, 0.74])
            self.assertEqual(evts[1][1]["bbox"], [0.08, 0.12, 0.92, 0.34])
            done_payload = evts[2][1]
            self.assertEqual(done_payload["status"], "OK")
            self.assertEqual(done_payload["route_path"], "PAGE_BOXES")
            self.assertTrue(done_payload["telemetry"]["vlm_called"])
            self.assertEqual(done_payload["telemetry"]["vision_model"], "doubao-seed-2-1-lite-260915")
            self.assertEqual(done_payload["page_label"], "北师大版 一年级上册 P26《动物乐园》")
            # Final `done` payload has boxes sorted in reading order + bank pre-matched!
            self.assertEqual([p["label"] for p in done_payload["problems"]], ["第1题", "第2题"])
            self.assertEqual(done_payload["problems"][0]["matched_bank_item"]["id"], "bsdb_1a_p026_02")
            self.assertEqual(done_payload["problems"][1]["matched_bank_item"]["id"], "bsdb_1a_p026_04")

            # Also verify body `"stream": true` triggers SSE
            req_body_sse = urllib.request.Request(
                f"http://127.0.0.1:{port2}/api/v1/scan/detect-page",
                data=json.dumps(
                    {
                        "client_id": "t2_cli",
                        "client_seq_id": 2,
                        "image_base64": tiny_png_url,
                        "stream": True,
                    }
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req_body_sse, timeout=5.0) as resp:
                self.assertIn("text/event-stream", resp.headers.get("Content-Type", ""))
                evts_body = _parse_sse_stream(resp.read().decode("utf-8"))
            self.assertEqual([e[0] for e in evts_body], ["box", "box", "done"])
        finally:
            srv2.shutdown()
            srv2.server_close()

    def test_15_review_hardening_truncated_stream_visual_bailout_affine_and_engine_guard(self) -> None:
        import tempfile
        from pathlib import Path

        tiny_png_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
        )

        # 1) CRITICAL #1: Truncated max_tokens stream (missing closing `]}`) MUST salvage all closed boxes
        #    even when `_extract_json_block` silently decodes the first inner problem dict!
        truncated_chunks = [
            '{"status":"OK","problems":[',
            '{"label":"第1题","bbox":"60,80,940,260","stem_preview":"3+5=8"},',
            '{"label":"第2题","bbox":"60,310,940,510","stem_preview":"7○3,2>□"},',
            '{"label":"第3题","bbox":[60,560,940,780],"stem_preview":"306÷3=102"},',
            '{"label":"第4题","bbox":"60,810',  # cut off mid-object by max_tokens!
        ]
        raw_truncated = "".join(truncated_chunks)
        # Confirm `_extract_json_block` indeed returns an inner item dict without `problems` (the exact bug trigger)
        inner_decoded = _extract_json_block(raw_truncated)
        self.assertIsInstance(inner_decoded, dict)
        self.assertNotIn("problems", inner_decoded)

        called_models: List[str] = []

        def fake_truncated_stream(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Iterator[Tuple[str, int, int]]:
            called_models.append(str(payload.get("model")))
            for idx_c, ch in enumerate(truncated_chunks):
                yield ch, 380, (idx_c + 1) * 45

        gen_trunc = Live3DSceneGenerator(
            ark_api_key="dummy-key", chunk_stream_transport=fake_truncated_stream
        )
        evts_trunc = list(gen_trunc.detect_page_problems_stream(tiny_png_url))
        self.assertEqual([e[0] for e in evts_trunc], ["box", "box", "box", "final"])
        final_trunc = evts_trunc[-1][1]
        self.assertEqual(final_trunc["status"], "OK")
        self.assertEqual(len(final_trunc["problems"]), 3)
        self.assertEqual([p["label"] for p in final_trunc["problems"]], ["第1题", "第2题", "第3题"])
        # Must succeed on Lite without falling back to Pro or misreporting NON_MATH
        self.assertEqual(called_models, ["doubao-seed-2-1-lite-260915"])

        # 2) CRITICAL #2: Tier 1B MUST bail out (`None`) whenever ANY diagram/visual prompt appears
        #    (even a single bottom-of-page visual problem like "3. 看图列式计算。")
        paper_with_bottom_diagram = [
            {"t": "1. 学校图书馆买来故事书120本，科技书比故事书多35本，科技书有多少本？", "b": [0.06, 0.08, 0.92, 0.16], "c": 0.98},
            {"t": "2. 一辆汽车每小时行驶65千米，从甲地到乙地行驶了4小时，两地相距多少千米？", "b": [0.06, 0.34, 0.92, 0.42], "c": 0.98},
            {"t": "3. 看图列式计算。", "b": [0.06, 0.62, 0.45, 0.68], "c": 0.98},
        ]
        self.assertIsNone(group_ocr_lines_into_problem_boxes(paper_with_bottom_diagram))

        paper_with_baiyibai = [
            {"t": "1. 学校图书馆买来故事书120本，科技书比故事书多35本，科技书有多少本？", "b": [0.06, 0.08, 0.92, 0.16], "c": 0.98},
            {"t": "2. 用小棒摆一摆，算一算一共有多少根小棒，把结果填在括号里面。", "b": [0.06, 0.34, 0.92, 0.42], "c": 0.98},
            {"t": "3. 小华有48颗糖果，平均分给6个好朋友，每个好朋友可以分到几颗糖果？", "b": [0.06, 0.62, 0.92, 0.70], "c": 0.98},
        ]
        self.assertIsNone(group_ocr_lines_into_problem_boxes(paper_with_baiyibai))

        # 3) Hardening #3A: Affine aspect-ratio guard clamps extreme `sx` to `[0.75 * sy, 1.35 * sy]`
        distorted_anchors = [
            ([0.10, 0.10, 0.40, 0.15], [0.05, 0.18, 0.65, 0.22], 0.95),  # horizontal stretched ~2.0x
            ([0.10, 0.45, 0.40, 0.50], [0.05, 0.46, 0.65, 0.50], 0.95),
            ([0.10, 0.80, 0.40, 0.85], [0.05, 0.74, 0.65, 0.78], 0.95),  # sy = (0.76-0.20)/(0.825-0.125) = 0.80
        ]
        affine_res = fit_robust_affine_box_projection(distorted_anchors)
        self.assertIsNotNone(affine_res)
        assert affine_res is not None
        sx_g, sy_g, _tx_g, _ty_g, _err_g = affine_res
        self.assertAlmostEqual(sy_g, 0.80, places=2)
        self.assertGreaterEqual(sx_g, 0.75 * sy_g - 1e-6)
        self.assertLessEqual(sx_g, 1.35 * sy_g + 1e-6)

        # 4) Hardening #3B (half-page edge sliver filter >=50% visible) + #4 (`engine_type == "LIVE_GEN_3D"`)
        with tempfile.TemporaryDirectory() as td:
            idx_path = Path(td) / "half_page_idx.json"
            pdf_lines = [
                {"t": "1. 小猴和小兔比 3○4 小猴和小鸟比 3○2", "b": [0.08, 0.20, 0.88, 0.26]},
                {"t": "2. 多的画√ 少的画○ 粉色方块与蓝圆橙圆", "b": [0.08, 0.45, 0.85, 0.51]},
                {"t": "3. 填一填：7○3 2>□ 3○3 7=□ □<5", "b": [0.08, 0.70, 0.85, 0.76]},
            ]
            # Simulate a half-page photo shifted UP (`ty = -0.18`, `sy = 1.0`):
            # - Top off-frame item `[0.05, 0.00, 0.95, 0.24]` projects to `[-0.18, 0.06]` -> only 25% visible -> MUST DROP!
            # - Middle item `[0.05, 0.36, 0.95, 0.56]` projects to `[0.18, 0.38]` -> 100% visible -> KEEP (LIVE_GEN_3D)
            # - Bottom item `[0.05, 0.62, 0.95, 0.84]` projects to `[0.44, 0.66]` -> 100% visible -> KEEP (non-LIVE_GEN_3D -> matched_bank_item=None)
            idx_path.write_text(
                json.dumps(
                    {
                        "pages": [
                            {
                                "book_id": "bsdb_1a",
                                "print_page": 26,
                                "grade": 1,
                                "semester": "上册",
                                "lesson_title": "动物乐园",
                                "ocr_lines": pdf_lines,
                                "items": [
                                    {"id": "edge_sliver_item", "label": "页外残框", "bbox": [0.05, 0.00, 0.95, 0.24]},
                                    {"id": "live3d_item", "label": "精做3D题", "bbox": [0.05, 0.36, 0.95, 0.56]},
                                    {"id": "legacy_item", "label": "非3D旧题", "bbox": [0.05, 0.62, 0.95, 0.84]},
                                ],
                            }
                        ]
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )

            shifted_photo_lines = [
                {"t": ln["t"], "b": [ln["b"][0], ln["b"][1] - 0.18, ln["b"][2], ln["b"][3] - 0.18], "c": 0.97}
                for ln in pdf_lines
            ]

            class _FakeBank:
                def get_by_id(self, item_id: str) -> Any:
                    if item_id == "live3d_item":
                        return {
                            "id": "live3d_item",
                            "engine_type": "LIVE_GEN_3D",
                            "title": "精做3D示例",
                            "item_number": "第2题",
                            "grade": 1,
                            "semester": "上册",
                            "print_page": 26,
                            "lesson_title": "动物乐园",
                        }
                    if item_id == "legacy_item":
                        return {
                            "id": "legacy_item",
                            "engine_type": "COUNTERS_BLOCKS_3D",
                            "title": "非LIVE_GEN_3D旧引擎题",
                            "item_number": "第3题",
                            "grade": 1,
                            "semester": "上册",
                            "print_page": 26,
                            "lesson_title": "动物乐园",
                        }
                    return None

            det_hp = LocalOCRPageDetector(
                index_path=idx_path,
                ocr_engine=lambda _img: (shifted_photo_lines, []),
            )
            res_hp = det_hp.detect_page_local_fast(tiny_png_url, question_bank=_FakeBank())  # type: ignore[arg-type]
            self.assertIsNotNone(res_hp)
            assert res_hp is not None
            # Edge sliver (`edge_sliver_item`, 25% visible < 50%) MUST be dropped!
            self.assertEqual([b["label"] for b in res_hp["problems"]], ["精做3D题", "非3D旧题"])
            # Only `engine_type == "LIVE_GEN_3D"` is bound as `matched_bank_item`
            self.assertIsNotNone(res_hp["problems"][0]["matched_bank_item"])
            self.assertEqual(res_hp["problems"][0]["matched_bank_item"]["id"], "live3d_item")
            self.assertIsNone(res_hp["problems"][1]["matched_bank_item"])

    def test_16_bailian_page_detect_stream_qwen38_flash_and_http400_retry_zero_volces(self) -> None:
        """Verifies DashScope Bailian whole-page detection (`qwen3.8-flash` primary, HTTP 400 retry, `bailian_qwen_page_detect` provider & 0 live `volces.com` calls)."""
        import io
        import urllib.error
        import urllib.request
        from unittest import mock

        tiny_png_url = "https://example.com/homework_page_bailian.jpg"
        captured_calls: List[Tuple[str, Dict[str, Any]]] = []

        def fake_bailian_chunk_stream(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            _chunk_timeout: float,
            _total_timeout: float,
        ):
            captured_calls.append((url, dict(payload)))
            self.assertEqual(url, Live3DSceneGenerator.BAILIAN_ENDPOINT)
            self.assertNotIn("volces.com", url)
            self.assertNotIn("thinking", payload)
            # First call simulates HTTP 400 rejecting `enable_thinking` / `response_format` -> must retry cleanly!
            if len(captured_calls) == 1:
                self.assertIs(payload.get("enable_thinking"), False)
                self.assertEqual(payload.get("model"), "qwen3.8-flash")
                fp = io.BytesIO(b'{"error":{"message":"Unsupported parameter: enable_thinking / response_format"}}')
                raise urllib.error.HTTPError(url, 400, "Bad Request", hdrs=None, fp=fp)
            # Second call MUST have stripped both `response_format` and `enable_thinking`
            self.assertNotIn("response_format", payload)
            self.assertNotIn("enable_thinking", payload)
            yield ('{"status":"OK","problems":[', 0, 0)
            yield ('{"label":"第1题","bbox":[60,120,940,420],"stem_preview":"8 + 4 = 12 凑十法"},', 0, 0)
            yield ('{"label":"第2题","bbox":[60,480,940,860],"stem_preview":"15 - 8 = 7 破十法"}]}', 420, 95)

        gen = Live3DSceneGenerator(
            ark_api_key="",
            dashscope_api_key="test-dashscope-page-key",
            chunk_stream_transport=fake_bailian_chunk_stream,
        )
        self.assertTrue(gen.is_page_detect_configured())
        self.assertEqual(gen.default_page_detect_provider(), "bailian_qwen_page_detect")

        events = list(gen.detect_page_problems_stream(tiny_png_url))
        box_events = [d for t, d in events if t == "box"]
        final_events = [d for t, d in events if t == "final"]
        self.assertEqual(len(captured_calls), 2)
        self.assertEqual(len(box_events), 2)
        self.assertEqual(len(final_events), 1)
        final_res = final_events[0]
        self.assertEqual(final_res["status"], "OK")
        self.assertEqual(final_res["provider"], "bailian_qwen_page_detect")
        self.assertEqual(final_res["model"], "qwen3.8-flash")
        self.assertEqual(len(final_res["problems"]), 2)

        # End-to-end via PopbookGatewayService.handle_scan_detect_page -> telemetry reports `bailian_qwen_page_detect`
        captured_calls.clear()

        def ok_bailian_stream(url: str, _hdrs: Dict[str, str], payload: Dict[str, Any], _c: float, _t: float):
            captured_calls.append((url, dict(payload)))
            yield (
                json.dumps(
                    {
                        "status": "OK",
                        "problems": [
                            {"label": "第1题", "bbox": [80, 100, 920, 450], "stem_preview": "9 + 5 = 14"},
                            {"label": "第2题", "bbox": [80, 500, 920, 880], "stem_preview": "13 - 6 = 7"},
                        ],
                    },
                    ensure_ascii=False,
                ),
                310,
                80,
            )

        gw = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                ark_api_key="",
                dashscope_api_key="test-dashscope-page-key",
                chunk_stream_transport=ok_bailian_stream,
            ),
            local_ocr_detector=None,
            doc_rectifier=None,
        )
        code, resp = gw.handle_scan_detect_page(
            {"client_id": "cli_bailian_pd", "client_seq_id": 1, "image_base64": tiny_png_url}
        )
        self.assertEqual(code, 200)
        self.assertEqual(resp["status"], "OK")
        self.assertEqual(resp["telemetry"]["vlm_provider"], "bailian_qwen_page_detect")
        self.assertEqual(resp["telemetry"]["vision_model"], "qwen3.8-flash")
        self.assertEqual(len(resp["problems"]), 2)

        # Policy Guard: Live network mode (no mock transport) with ONLY `ARK_API_KEY` MUST NEVER call `volces.com`!
        live_ark_only_gen = Live3DSceneGenerator(ark_api_key="ark-live-forbidden", dashscope_api_key="")
        with mock.patch.object(urllib.request, "urlopen") as spy_open:
            with self.assertRaises(RuntimeError) as ctx_pol:
                list(live_ark_only_gen.detect_page_problems_stream(tiny_png_url))
            self.assertIn("volces.com", str(ctx_pol.exception))
            self.assertEqual(spy_open.call_count, 0)


if __name__ == "__main__":
    unittest.main()
