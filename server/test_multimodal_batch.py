"""
Unit Tests for Unified 4-Mode Multimodal Lesson Schema, Router, Compact LLM Prompt,
and Full-Catalog Batch Compiler (`server/multimodal_lesson_schema.py` &
`pipeline/batch_multimodal_compiler.py`).
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from pipeline.batch_multimodal_compiler import compile_catalog_item
from server.multimodal_lesson_schema import (
    RENDER_MODES,
    build_multimodal_llm_prompt,
    classify_problem_render_mode_py,
    estimate_token_count,
    validate_and_normalize_multimodal_spec,
)


PROJECT_ROOT = Path(__file__).resolve().parent.parent


class TestMultimodalSchemaAndBatchCompiler(unittest.TestCase):
    def test_01_router_4_modes_frontend_preset_parity_and_engine_hints(self) -> None:
        # Exact 1:1 parity against all 8 `ROUTER_DEMO_PRESETS` in `src/core/renderModeRouter.ts`
        presets = [
            (
                "在 ○ 里填上 “>”“<” 或 “=”，并与同伴说一说：34 + 29 ○ 29 + 34，53 - 36 ○ 54 - 36。",
                "whiteboard_tutor",
                "compare_eq",
            ),
            (
                "用竖式计算两位数进位加法：38 + 27 等于多少？注意个位满十向十位进 1。",
                "whiteboard_tutor",
                "vertical_arith",
            ),
            (
                "一年级数学：用凑十法计算 8 + 5 等于多少？把 5 分成几和几？",
                "planar_25d",
                "make_ten",
            ),
            (
                "钟面上现在是 7 时 45 分，再过 35 分钟是几时几分？",
                "planar_25d",
                "clock_elapsed",
            ),
            (
                "用相同的小正方体搭积木，从正面看有 5 格，从上面看有 5 格，从右面看有 4 格，一共搭了几块？",
                "spatial_3d",
                "voxel_3view",
            ),
            (
                "一个长方体长 3 厘米、宽 2 厘米、高 2 厘米，一共可以摆多少个 1 立方厘米的小正方体？求体积。",
                "spatial_3d",
                "cuboid_volume",
            ),
            (
                "一只小蜗牛掉进 10 米深的井里，白天向上爬 3 米，晚上往下滑 2 米，几天能爬出井口？",
                "story_cinema",
                "periodic_climb",
            ),
            (
                "鸡兔同笼，从上面数有 5 个头，从下面数有 14 只脚，鸡和兔各有几只？",
                "story_cinema",
                "head_legs_lift",
            ),
        ]
        for question, expected_mode, expected_sub in presets:
            res = classify_problem_render_mode_py(question)
            self.assertEqual(res["category"], expected_mode, msg=f"Wrong mode for: {question}")
            self.assertEqual(res["subtype"], expected_sub, msg=f"Wrong subtype for: {question}")
            self.assertFalse(res["fallback_to_llm_first_token"])
            self.assertGreater(len(res["matched_signals"]), 0)
            self.assertLess(res["latency_ms"], 10.0)

        # Specialized catalog `engine_hint` overrides generic text ("填一填")
        hint_cube = classify_problem_render_mode_py("填一填下面的空格。", engine_hint="CUBE_NET_FOLD")
        self.assertEqual(hint_cube["category"], "spatial_3d")
        self.assertEqual(hint_cube["subtype"], "cube_net")

        hint_motion = classify_problem_render_mode_py("看图算一算。", engine_hint="MOTION_EXTENDED_3D")
        self.assertEqual(hint_motion["category"], "story_cinema")
        self.assertEqual(hint_motion["subtype"], "meet_chase")

        # 3D diagram boolean hint & universal whiteboard fallback
        hint_3d = classify_problem_render_mode_py("观察下面图形的特点。", engine_hint=True)
        self.assertEqual(hint_3d["category"], "spatial_3d")

        unknown = classify_problem_render_mode_py("小红和小明去公园玩，他们一共拍了多少张照片？")
        self.assertEqual(unknown["category"], "whiteboard_tutor")
        self.assertTrue(unknown["fallback_to_llm_first_token"])

    def test_02_validate_and_normalize_all_4_modes_and_number_consistency(self) -> None:
        # 1) whiteboard_tutor: missing answer in options & missing annotation repaired deterministically
        wb = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "whiteboard_tutor",
                "subtype": "compare_eq",
                "title": "算式巧比大小",
                "stem": "在 ○ 里填上 >、< 或 =：34 + 29 ○ 29 + 34",
                "answer": "=",
                "formula_summary": "34 + 29 = 29 + 34（加法交换律）",
                "payload": {
                    "clean_items": ["34 + 29 ○ 29 + 34"],
                    "board_steps": [
                        {"narration": "不用硬算，看左右两个加数完全一样！", "board_line": "34 + 29 = 29 + 34", "highlight": "加法交换律"}
                    ],
                    "socratic_quiz": {"question": "圆圈里应填什么？", "options": [">", "<"], "answer": "="},
                },
            }
        )
        self.assertEqual(wb["render_mode"], "whiteboard_tutor")
        self.assertIn("=", wb["payload"]["socratic_quiz"]["options"])
        self.assertIn("annotation", wb["payload"]["board_steps"][0])
        self.assertLessEqual(wb["meta"]["estimated_tokens"], 450)

        # 2) planar_25d: make_ten & clock_elapsed strict numeric recomputation
        p_make10 = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "planar_25d",
                "subtype": "make_ten",
                "title": "凑十法 8+5",
                "stem": "用凑十法计算 8 + 5",
                "answer": "13",
                "formula_summary": "8 + 5 = 13",
                "payload": {"params": {"a": 8, "b": 5, "sum": 999}},  # intentionally wrong sum!
            }
        )
        self.assertEqual(p_make10["payload"]["params"], {"a": 8, "b": 5, "split_b": [2, 3], "sum": 13})
        self.assertIn("recomputed_make_ten_sum", p_make10["meta"]["repairs"])

        p_clock = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "planar_25d",
                "subtype": "clock_elapsed",
                "title": "钟表经过时间",
                "stem": "7时45分再过35分钟是几时几分？",
                "answer": "8时20分",
                "formula_summary": "7:45 + 35分 = 8:20",
                "payload": {"params": {"start_hour": 7, "start_min": 45, "elapsed_min": 35, "end_hour": 7, "end_min": 80}},
            }
        )
        self.assertEqual(p_clock["payload"]["params"]["end_hour"], 8)
        self.assertEqual(p_clock["payload"]["params"]["end_min"], 20)

        # 3) spatial_3d: enforces crisp_edges=True + cuboid volume math + voxel view counts
        sp_vol = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "spatial_3d",
                "subtype": "cuboid_volume",
                "title": "长方体体积",
                "stem": "长3cm、宽2cm、高2cm的长方体体积是多少？",
                "answer": "12 cm³",
                "formula_summary": "3 × 2 × 2 = 12",
                "payload": {
                    "crisp_edges": False,  # must be normalized to True!
                    "params": {"length": 3, "width": 2, "height": 2, "volume": 99},
                },
            }
        )
        self.assertTrue(sp_vol["payload"]["crisp_edges"])
        self.assertEqual(sp_vol["payload"]["params"]["volume"], 12.0)
        self.assertEqual(sp_vol["payload"]["params"]["layer_area"], 6.0)
        self.assertEqual(sp_vol["payload"]["params"]["surface_area"], 32.0)

        sp_vox = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "spatial_3d",
                "subtype": "voxel_3view",
                "title": "三视图搭积木",
                "stem": "用5块小正方体搭积木看三视图",
                "answer": "5块",
                "formula_summary": "共5块",
                "payload": {
                    "params": {
                        "voxels": [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, 0]]
                    }
                },
            }
        )
        self.assertTrue(sp_vox["payload"]["crisp_edges"])
        self.assertEqual(sp_vox["payload"]["params"]["total_blocks"], 5)
        self.assertEqual(sp_vox["payload"]["params"]["views"], {"front": 4, "top": 4, "right": 3})

        # 4) story_cinema: exact 4 acts + head-legs & snail climb math verification
        st_cr = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "story_cinema",
                "subtype": "head_legs_lift",
                "title": "鸡兔同笼",
                "stem": "鸡兔同笼，5个头，14只脚，鸡兔各几只？",
                "answer": "鸡3只，兔2只",
                "formula_summary": "兔=(14-5×2)÷2=2",
                "payload": {
                    "params": {"heads": 5, "legs": 14, "chickens": 1, "rabbits": 4},  # intentionally wrong
                    "acts": [{"act": 1, "title": "进笼", "visual_cue": "排队", "narration": "5个头14只脚"}],
                },
            }
        )
        self.assertEqual(st_cr["payload"]["params"], {"heads": 5, "legs": 14, "chickens": 3, "rabbits": 2})
        self.assertEqual(len(st_cr["payload"]["acts"]), 4)
        self.assertIn("trap_warning", st_cr["payload"]["formula_card"])

        st_snail = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "story_cinema",
                "subtype": "periodic_climb",
                "title": "蜗牛爬井",
                "stem": "10米井，白天爬3米，晚上滑2米，几天出井？",
                "answer": "8天",
                "formula_summary": "(10-3)÷(3-2)+1=8",
                "payload": {"params": {"total_height": 10, "up": 3, "down": 2, "cycles": 10}},
            }
        )
        self.assertEqual(st_snail["payload"]["params"]["cycles"], 8)

        # Fatal invalid input raises ValueError
        with self.assertRaises(ValueError):
            validate_and_normalize_multimodal_spec("not_a_dict")  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            validate_and_normalize_multimodal_spec({"render_mode": "whiteboard_tutor"})

    def test_03_compact_llm_prompt_budget_and_mode_isolation(self) -> None:
        sample_q = "一个长方体长5厘米、宽4厘米、高3厘米，求它的表面积和体积。"
        for mode in RENDER_MODES:
            pkg = build_multimodal_llm_prompt(sample_q, routed_mode=mode)
            self.assertEqual(pkg["routed_mode"], mode)
            self.assertEqual(pkg["expected_output_tokens"], [220, 450])
            self.assertIn(mode, pkg["system"])
            self.assertIn("220~450", pkg["system"])
            self.assertIn("只输出单个合法JSON", pkg["system"])
            # Compactness gate: system+user prompt stays lean (< 260 tokens) with zero 4-mode bloat
            self.assertLess(pkg["prompt_tokens"], 260, msg=f"Prompt too bloated for {mode}: {pkg['prompt_tokens']}")
            # Isolation gate: other mode names must not leak into this mode's skeleton
            for other in RENDER_MODES:
                if other != mode:
                    self.assertNotIn(other, pkg["system"])

        # Auto-routing when `routed_mode=None`
        auto_pkg = build_multimodal_llm_prompt("一只蜗牛爬10米井，白天爬3米晚上滑2米，几天爬出？")
        self.assertEqual(auto_pkg["routed_mode"], "story_cinema")
        self.assertGreater(estimate_token_count(auto_pkg["system"]), 80)

    def test_04_offline_batch_compiler_unit_conversion_placeholder_guard_and_report(self) -> None:
        # 1) Ancient Chinese unit conversion (1尺=10寸): 9尺 wall, 5寸/day + 1尺/day -> 6 days!
        res_vine = compile_catalog_item(
            {
                "id": "test_vine",
                "bookId": "4A",
                "title": "两蔓相遇问题",
                "stemText": "一墙高9尺，瓜蔓从上往下爬，每日长5寸，葫芦蔓从下往上爬，每日长1尺，1尺=10寸，问：两蔓几日相遇？",
                "engineType": "UNIVERSAL_MATH_3D",
                "equationLines": ["【两蔓相遇问题】紧扣题干各小题已知条件分步列式核验"],
            }
        )
        self.assertTrue(res_vine["compiled_offline"])
        self.assertEqual(res_vine["render_mode"], "story_cinema")
        self.assertEqual(res_vine["subtype"], "meet_chase")
        self.assertEqual(res_vine["spec"]["payload"]["params"]["distance"], 90.0)
        self.assertEqual(res_vine["spec"]["payload"]["params"]["time"], 6.0)
        self.assertEqual(res_vine["spec"]["answer"], "6 日")

        # 2) Generic placeholder WITHOUT solvable equations MUST NOT pass offline 0-token gate!
        res_generic = compile_catalog_item(
            {
                "id": "test_generic_only",
                "bookId": "3A",
                "title": "不同位置观察物体",
                "stemText": "在教室里选择一张课桌，从不同位置看一看，与同伴说一说你的发现。",
                "engineType": "UNIVERSAL_MATH_3D",
                "equationLines": ["【不同位置观察物体】结合题干条件有序观察、归纳规律并用完整数学语言表达"],
                "summaryText": "【不同位置观察物体】结合题干条件有序观察",
            }
        )
        self.assertFalse(res_generic["compiled_offline"])
        self.assertIsNone(res_generic["spec"])
        self.assertGreater(res_generic["llm_prompt_tokens"], 120)

        # 3) Unit-block decoy ("棱长为1cm的小正方体") without verified answer MUST escalate to LLM
        res_decoy = compile_catalog_item(
            {
                "id": "test_unit_cube_decoy",
                "bookId": "5B",
                "title": "确定长方体的长宽高",
                "stemText": "下面的长方体都是由棱长为1cm的小正方体搭成的，请说出它们的长、宽、高各是多少厘米。",
                "engineType": "UNIVERSAL_MATH_3D",
                "equationLines": ["【确定长方体的长宽高】结合题干条件有序观察、归纳规律并用完整数学语言表达"],
            }
        )
        self.assertFalse(res_decoy["compiled_offline"])

        # 4) Verify generated compact batch report on disk (all 12 books + 20 valid real examples)
        report_path = PROJECT_ROOT / "pipeline" / "reports" / "multimodal_batch_report.json"
        self.assertTrue(report_path.exists(), msg="Expected batch report to be generated on disk")
        self.assertLess(report_path.stat().st_size, 150 * 1024, msg="Batch report must stay compact (<150 KB)")
        rep = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertEqual(rep["summary"]["total_books"], 12)
        self.assertEqual(rep["summary"]["total_problems"], 3828)
        self.assertGreater(rep["offline_0token_coverage"]["offline_0token_rate_pct"], 40.0)
        for mode in RENDER_MODES:
            samples = rep["sample_compiled_specs"][mode]
            self.assertEqual(len(samples), 5, msg=f"Expected 5 real compiled samples for {mode}")
            for sp in samples:
                re_val = validate_and_normalize_multimodal_spec(sp)
                self.assertEqual(re_val["render_mode"], mode)


if __name__ == "__main__":
    unittest.main()
