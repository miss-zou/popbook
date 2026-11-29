"""
Unit & Integration Tests for:
1. Unified 4-Mode Multimodal Lesson Schema + 4-Step Heuristic `thinking_guide` + `socratic_quiz`
   (`server/multimodal_lesson_schema.py`)
2. Full-Catalog Offline Compiler & DB/Catalog Publisher
   (`pipeline/batch_multimodal_compiler.py`, `pipeline/compile_all_3828_to_db.py`)
3. Online API Main Pipeline Integration (`server/api.py`: bank-hit & wild live solve returning
   `multimodal_spec`, `params["multimodalSpec"]`, `solution["multimodalSpec"]`).
"""

from __future__ import annotations

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from typing import Any, Dict, Iterator, Tuple

from pipeline.batch_multimodal_compiler import compile_catalog_item
from pipeline.compile_all_3828_to_db import compile_all_to_db_and_catalogs
from server.api import PopbookGatewayService
from server.live_3d_generator import Live3DGenerationOutcome, Live3DSceneGenerator
from server.multimodal_lesson_schema import (
    RENDER_MODES,
    build_multimodal_llm_prompt,
    classify_problem_render_mode_py,
    estimate_token_count,
    generate_multimodal_spec_via_llm,
    has_any_placeholder,
    is_forbidden_volcengine_endpoint,
    is_generic_placeholder,
    resolve_non_volcengine_solver_config,
    validate_and_normalize_multimodal_spec,
)


PROJECT_ROOT = Path(__file__).resolve().parent.parent


class TestMultimodalSchemaAndBatchCompiler(unittest.TestCase):
    def test_01_router_4_modes_frontend_preset_parity_and_engine_hints(self) -> None:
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

        hint_cube = classify_problem_render_mode_py("填一填下面的空格。", engine_hint="CUBE_NET_FOLD")
        self.assertEqual(hint_cube["category"], "spatial_3d")
        self.assertEqual(hint_cube["subtype"], "cube_net")

        hint_motion = classify_problem_render_mode_py("看图算一算。", engine_hint="MOTION_EXTENDED_3D")
        self.assertEqual(hint_motion["category"], "story_cinema")
        self.assertEqual(hint_motion["subtype"], "meet_chase")

        hint_3d = classify_problem_render_mode_py("观察下面图形的特点。", engine_hint=True)
        self.assertEqual(hint_3d["category"], "spatial_3d")

        unknown = classify_problem_render_mode_py("小红和小明去公园玩，他们一共拍了多少张照片？")
        self.assertEqual(unknown["category"], "planar_25d")
        self.assertEqual(unknown["subtype"], "dynamic_scene")
        self.assertTrue(unknown["fallback_to_llm_first_token"])

        empty_q = classify_problem_render_mode_py("")
        self.assertEqual(empty_q["category"], "whiteboard_tutor")
        self.assertEqual(empty_q["subtype"], "word_board")
        self.assertTrue(empty_q["fallback_to_llm_first_token"])

    def test_02_validate_and_normalize_4step_thinking_guide_and_number_consistency(self) -> None:
        # 1) whiteboard_tutor: missing thinking_guide auto-populated & board_steps follow 4-step guide
        wb = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "whiteboard_tutor",
                "subtype": "compare_eq",
                "title": "算式巧比大小",
                "stem": "在 ○ 里填上 >、< 或 =：34 + 29 ○ 29 + 34",
                "answer": "=",
                "formula_summary": "34 + 29 = 29 + 34（加法交换律）",
                "thinking_guide": {
                    "key_clues": ["34 + 29", "29 + 34", "比大小"],
                    "step1_understand": "题目让我们比较 34+29 和 29+34 哪边大。",
                    "step2_breakthrough": "先别急着硬算！仔细看左右两个加数完全一样，只是交换了位置，根据加法交换律和不变！",
                    "step3_derivation": ["① 观察左右加数：34 与 29 交换位置，34 + 29 = 29 + 34 = 63"],
                    "step4_takeaway": "遇到相同加数换位置直接填等号！答：○ 里填 =。",
                },
                "payload": {
                    "clean_items": ["34 + 29 ○ 29 + 34"],
                    "socratic_quiz": {"question": "圆圈里应填什么？", "options": [">", "<"], "answer": "="},
                },
            }
        )
        self.assertEqual(wb["render_mode"], "whiteboard_tutor")
        self.assertEqual(len(wb["payload"]["board_steps"]), 4)
        self.assertIn("=", wb["socratic_quiz"]["options"])
        self.assertTrue(wb["socratic_quiz"]["explanation"])
        self.assertFalse(wb["meta"]["has_placeholder"])

        # 2) planar_25d: make_ten & clock_elapsed numeric consistency + top-level thinking_guide & quiz
        p_make10 = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "planar_25d",
                "subtype": "make_ten",
                "title": "凑十法 8+5",
                "stem": "用凑十法计算 8 + 5",
                "answer": "13",
                "formula_summary": "8 + 5 = 13",
                "payload": {"params": {"a": 8, "b": 5, "sum": 999}},
            }
        )
        self.assertEqual(p_make10["payload"]["params"], {"a": 8, "b": 5, "split_b": [2, 3], "sum": 13})
        self.assertIn("recomputed_make_ten_sum", p_make10["meta"]["repairs"])
        self.assertGreaterEqual(len(p_make10["thinking_guide"]["key_clues"]), 2)
        self.assertIn("explanation", p_make10["socratic_quiz"])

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
                "payload": {"crisp_edges": False, "params": {"length": 3, "width": 2, "height": 2, "volume": 99}},
            }
        )
        self.assertTrue(sp_vol["payload"]["crisp_edges"])
        self.assertEqual(sp_vol["payload"]["params"]["volume"], 12.0)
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
                    "params": {"heads": 5, "legs": 14, "chickens": 1, "rabbits": 4},
                    "acts": [{"act": 1, "title": "进笼", "visual_cue": "排队", "narration": "5个头14只脚"}],
                },
            }
        )
        self.assertEqual(st_cr["payload"]["params"], {"heads": 5, "legs": 14, "chickens": 3, "rabbits": 2})
        self.assertEqual(len(st_cr["payload"]["acts"]), 4)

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

        # Placeholder detector catches legacy hollow strings cleanly
        self.assertTrue(is_generic_placeholder("【乘减混合运算找零】按题目几何/数量要求规范作图或动手操作核验"))
        self.assertTrue(has_any_placeholder({"equationLines": ["紧扣题干各小题已知条件分步列式核验"]}))
        self.assertFalse(has_any_placeholder(wb))

        with self.assertRaises(ValueError):
            validate_and_normalize_multimodal_spec("not_a_dict")  # type: ignore[arg-type]
        with self.assertRaises(ValueError):
            validate_and_normalize_multimodal_spec({"render_mode": "whiteboard_tutor"})

    def test_03_gold_medal_tutor_llm_prompt_budget_and_mode_isolation(self) -> None:
        sample_q = "一个长方体长5厘米、宽4厘米、高3厘米，求它的表面积和体积。"
        for mode in RENDER_MODES:
            pkg = build_multimodal_llm_prompt(sample_q, routed_mode=mode)
            self.assertEqual(pkg["routed_mode"], mode)
            self.assertEqual(pkg["expected_output_tokens"], [220, 450])
            self.assertIn(mode, pkg["system"])
            self.assertIn("thinking_guide", pkg["system"])
            self.assertIn("step2_breakthrough", pkg["system"])
            self.assertIn("严禁出现任何空话套话", pkg["system"])
            self.assertIn("只输出单个合法JSON", pkg["system"])
            self.assertLess(pkg["prompt_tokens"], 720, msg=f"Prompt too bloated for {mode}: {pkg['prompt_tokens']}")
            for other in RENDER_MODES:
                if other != mode:
                    self.assertNotIn(other, pkg["system"])

        auto_pkg = build_multimodal_llm_prompt("一只蜗牛爬10米井，白天爬3米晚上滑2米，几天爬出？")
        self.assertEqual(auto_pkg["routed_mode"], "story_cinema")
        self.assertGreater(estimate_token_count(auto_pkg["system"]), 120)

    def test_04_offline_batch_compiler_4step_guide_unit_conversion_and_report(self) -> None:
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
        self.assertEqual(res_vine["spec"]["payload"]["params"]["distance"], 90.0)
        self.assertEqual(res_vine["spec"]["payload"]["params"]["time"], 6.0)
        self.assertEqual(res_vine["spec"]["answer"], "6 日")
        tg = res_vine["spec"]["thinking_guide"]
        self.assertGreaterEqual(len(tg["key_clues"]), 2)
        self.assertTrue(tg["step2_breakthrough"])
        self.assertGreaterEqual(len(tg["step3_derivation"]), 1)
        self.assertFalse(res_vine["spec"]["meta"]["has_placeholder"])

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

        report_path = PROJECT_ROOT / "pipeline" / "reports" / "multimodal_batch_report.json"
        self.assertTrue(report_path.exists())
        self.assertLess(report_path.stat().st_size, 200 * 1024)
        rep = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertEqual(rep["summary"]["total_books"], 12)
        self.assertEqual(rep["summary"]["total_problems"], 3828)
        for mode in RENDER_MODES:
            samples = rep["sample_compiled_specs"][mode]
            self.assertEqual(len(samples), 5)
            for sp in samples:
                self.assertIn("thinking_guide", sp)
                self.assertIn("socratic_quiz", sp)
                self.assertFalse(has_any_placeholder(sp))

    def test_05_api_bank_hit_and_wild_live_solve_attach_multimodal_spec(self) -> None:
        # 1) Bank-hit path (`POST /api/v1/scan/solve` with `bank_item_id`) returns precompiled 4-step `multimodal_spec`
        gw = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(ark_api_key=""),
        )
        code_bank, resp_bank = gw.handle_scan_solve(
            {
                "client_id": "cli_mm_bank",
                "client_seq_id": 1,
                "bank_item_id": "bsdb_1a_p002_01",
            }
        )
        self.assertEqual(code_bank, 200)
        self.assertEqual(resp_bank["status"], "OK")
        self.assertEqual(resp_bank["route_path"], "BANK_HIT")
        self.assertIn("multimodal_spec", resp_bank)
        self.assertIn("multimodalSpec", resp_bank["params"])
        self.assertIn("multimodalSpec", resp_bank["solution"])
        mm_bank = resp_bank["multimodal_spec"]
        self.assertEqual(mm_bank["render_mode"], "whiteboard_tutor")
        self.assertIn("step2_breakthrough", mm_bank["thinking_guide"])
        self.assertIn("explanation", mm_bank["socratic_quiz"])
        self.assertFalse(has_any_placeholder(mm_bank))

        # 2) Wild new problem (`LIVE_GEN_3D`) invokes `multimodal_ark_generator` and attaches 4-step spec
        ark_calls = []

        def fake_ark_gen(stem: str, **_kwargs: Any) -> Tuple[Dict[str, Any], Dict[str, Any]]:
            ark_calls.append(stem)
            spec = validate_and_normalize_multimodal_spec(
                {
                    "render_mode": "whiteboard_tutor",
                    "subtype": "word_board",
                    "title": "买饼干找零",
                    "stem": stem,
                    "answer": "应找回 8 元",
                    "formula_summary": "20 - 4 × 3 = 8（元）",
                    "thinking_guide": {
                        "key_clues": ["每包4元", "买3包", "付20元", "求找回"],
                        "step1_understand": "每包饼干4元，买了3包，一共付20元，求应找回多少元。",
                        "step2_breakthrough": "想算找回多少钱，必须用总钱数减去花掉的钱；所以先算3包饼干一共花多少，再减！",
                        "step3_derivation": [
                            "① 先算买3包饼干花多少元：4 × 3 = 12（元）",
                            "② 再用总钱数减花掉的钱：20 - 12 = 8（元）",
                        ],
                        "step4_takeaway": "别把乘减顺序算反！口诀“先算一共花掉的，总钱减花掉的”。答：应找回 8 元。",
                    },
                    "socratic_quiz": {
                        "question": "付20元买3包每包4元的饼干，第一步应该先算什么？",
                        "options": ["先算3包饼干一共花多少元（4×3=12）", "先算20-4=16", "先算20+4=24"],
                        "answer": "先算3包饼干一共花多少元（4×3=12）",
                        "explanation": "必须先算出买3包饼干一共花了多少钱，才能从20元里减掉找零。",
                    },
                    "payload": {"clean_items": ["4 × 3 = 12（元）", "20 - 12 = 8（元）"]},
                }
            )
            return spec, {"ok": True, "input_tokens": 220, "output_tokens": 310}

        class _StubLiveGen(Live3DSceneGenerator):
            def is_configured(self) -> bool:
                return True

            def generate_live_3d(self, **_kwargs: Any) -> Live3DGenerationOutcome:
                return Live3DGenerationOutcome(
                    status="OK",
                    stem_text="饼干每包4元，小明买3包，付了20元，应找回多少元？",
                    params={
                        "title": "买饼干找零",
                        "stemText": "饼干每包4元，小明买3包，付了20元，应找回多少元？",
                        "sceneCode": "kit.box(1,1,1,{color:0xffffff});",
                        "steps": [{"title": "算总价", "narration": "4×3=12", "formula": "4×3=12"}],
                    },
                    solution={
                        "family": "LIVE_GEN_3D",
                        "title": "买饼干找零",
                        "summaryText": "20 - 4 × 3 = 8 元",
                        "fullAnswerText": "应找回 8 元",
                        "equationLines": ["4 × 3 = 12（元）", "20 - 12 = 8（元）"],
                        "steps": [{"title": "算总价", "narration": "4×3=12", "formula": "4×3=12"}],
                        "sceneCode": "kit.box(1,1,1,{color:0xffffff});",
                        "verified": True,
                    },
                    provider="stub_live",
                    model="stub-model",
                )

        gw_live = PopbookGatewayService(
            live_3d_generator=_StubLiveGen(ark_api_key=""),
            multimodal_ark_generator=fake_ark_gen,
        )
        code_live, resp_live = gw_live.handle_scan_solve(
            {
                "client_id": "cli_mm_wild",
                "client_seq_id": 1,
                "prefer_live_3d": True,
                "raw_text": "饼干每包4元，小明买3包，付了20元，应找回多少元？",
            }
        )
        self.assertEqual(code_live, 200)
        self.assertEqual(resp_live["route_path"], "LIVE_GEN_3D")
        self.assertEqual(len(ark_calls), 1)
        self.assertEqual(resp_live["multimodal_spec"]["answer"], "应找回 8 元")
        self.assertEqual(resp_live["params"]["multimodalSpec"]["answer"], "应找回 8 元")
        self.assertEqual(resp_live["solution"]["multimodalSpec"]["answer"], "应找回 8 元")
        self.assertIn("先算3包饼干", resp_live["multimodal_spec"]["thinking_guide"]["step2_breakthrough"])

    def test_06_compile_all_to_db_repairs_placeholders_and_syncs_catalogs(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            db_path = tmp / "test_bank.sqlite"
            cat_dir = tmp / "catalogs"
            cat_dir.mkdir()
            cache_path = tmp / "cache.jsonl"

            conn = sqlite3.connect(str(db_path))
            conn.execute(
                """
                CREATE TABLE canonical_items (
                    id TEXT PRIMARY KEY,
                    engine_type TEXT NOT NULL,
                    status TEXT NOT NULL,
                    title TEXT NOT NULL,
                    normalized_stem TEXT NOT NULL,
                    problem_params TEXT NOT NULL,
                    solved_truth TEXT NOT NULL,
                    scene_spec TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE textbook_mappings (
                    canonical_item_id TEXT NOT NULL,
                    book_id TEXT NOT NULL
                )
                """
            )
            # Row 1: clean offline-eligible arithmetic problem
            conn.execute(
                "INSERT INTO canonical_items VALUES (?, ?, 'PUBLISHED', ?, ?, ?, ?, ?)",
                (
                    "bsdb_1b_p013_01",
                    "LIVE_GEN_3D",
                    "凑十法计算 8+5",
                    "用凑十法计算 8 + 5 等于多少？",
                    json.dumps({}, ensure_ascii=False),
                    json.dumps({"summaryText": "8 + 5 = 13", "equationLines": ["8 + 2 = 10", "10 + 3 = 13"]}, ensure_ascii=False),
                    json.dumps({"engineType": "LIVE_GEN_3D", "steps": []}, ensure_ascii=False),
                ),
            )
            # Row 2: legacy placeholder item that MUST be repaired via LLM and synced to DB + catalog!
            conn.execute(
                "INSERT INTO canonical_items VALUES (?, ?, 'PUBLISHED', ?, ?, ?, ?, ?)",
                (
                    "bsdb_3a_p003_01",
                    "UNIVERSAL_MATH_3D",
                    "乘减混合运算找零",
                    "饼干每包4元，买3包，付了20元，应找回多少元？",
                    json.dumps({}, ensure_ascii=False),
                    json.dumps(
                        {
                            "summaryText": "【乘减混合运算找零】按题目几何/数量要求规范作图或动手操作核验",
                            "equationLines": ["【乘减混合运算找零】紧扣题干各小题已知条件分步列式核验"],
                        },
                        ensure_ascii=False,
                    ),
                    json.dumps(
                        {
                            "engineType": "UNIVERSAL_MATH_3D",
                            "steps": [{"title": "审题", "text": "紧扣题干各小题已知条件分步列式核验"}],
                        },
                        ensure_ascii=False,
                    ),
                ),
            )
            conn.execute("INSERT INTO textbook_mappings VALUES ('bsdb_1b_p013_01', '1B')")
            conn.execute("INSERT INTO textbook_mappings VALUES ('bsdb_3a_p003_01', '3A')")
            conn.commit()
            conn.close()

            (cat_dir / "3A.json").write_text(
                json.dumps(
                    {
                        "bookId": "3A",
                        "items": [
                            {
                                "id": "bsdb_3a_p003_01",
                                "bookId": "3A",
                                "title": "乘减混合运算找零",
                                "stemText": "饼干每包4元，买3包，付了20元，应找回多少元？",
                                "summaryText": "【乘减混合运算找零】按题目几何/数量要求规范作图或动手操作核验",
                                "equationLines": ["【乘减混合运算找零】紧扣题干各小题已知条件分步列式核验"],
                            }
                        ],
                    },
                    ensure_ascii=False,
                ),
                encoding="utf-8",
            )

            def mock_ark(stem: str, routed_mode: str = "whiteboard_tutor", **_kw: Any) -> Tuple[Dict[str, Any], Dict[str, Any]]:
                spec = validate_and_normalize_multimodal_spec(
                    {
                        "render_mode": routed_mode,
                        "subtype": "word_board",
                        "title": "乘减混合运算找零",
                        "stem": stem,
                        "answer": "应找回 8 元",
                        "formula_summary": "20 - 4 × 3 = 8（元）",
                        "thinking_guide": {
                            "key_clues": ["每包4元", "买3包", "付20元", "求找回"],
                            "step1_understand": "饼干每包4元买3包，付了20元，要算找回多少钱。",
                            "step2_breakthrough": "要求找回多少钱，先算3包饼干一共花多少元，再用20元减掉花掉的钱。",
                            "step3_derivation": [
                                "① 先算买3包饼干花多少元：4 × 3 = 12（元）",
                                "② 再算应找回多少元：20 - 12 = 8（元）",
                            ],
                            "step4_takeaway": "乘减混合先算乘法再算减法！答：应找回 8 元。",
                        },
                        "socratic_quiz": {
                            "question": "应先算哪一步？",
                            "options": ["4 × 3 = 12（元）", "20 - 4 = 16（元）"],
                            "answer": "4 × 3 = 12（元）",
                            "explanation": "先算出3包饼干总价12元，再用20元减12元。",
                        },
                        "payload": {"clean_items": ["4 × 3 = 12（元）", "20 - 12 = 8（元）"]},
                    }
                )
                return spec, {"ok": True, "input_tokens": 250, "output_tokens": 300}

            summary = compile_all_to_db_and_catalogs(
                db_path=db_path,
                catalog_dir=cat_dir,
                cache_path=cache_path,
                workers=2,
                ark_generator_fn=mock_ark,
            )
            self.assertEqual(summary["post_audit"]["total_db_items"], 2)
            self.assertEqual(summary["post_audit"]["with_multimodal_spec"], 2)
            self.assertEqual(summary["post_audit"]["coverage_pct"], 100.0)
            self.assertEqual(summary["post_audit"]["remaining_truth_placeholders"], 0)
            self.assertEqual(summary["post_audit"]["remaining_spec_placeholders"], 0)
            self.assertEqual(summary["db_truth_placeholders_repaired"], 1)
            self.assertEqual(summary["db_steps_placeholders_repaired"], 1)

            # Confirm catalog JSON was repaired & contains `multimodalSpec`
            cat_3a = json.loads((cat_dir / "3A.json").read_text(encoding="utf-8"))
            it0 = cat_3a["items"][0]
            self.assertIn("multimodalSpec", it0)
            self.assertEqual(it0["summaryText"], "应找回 8 元")
            self.assertFalse(has_any_placeholder(it0))

    def test_07_wild_two_step_text_and_vlm_solve_calls_ark_and_overrides_wrong_heuristic_solution(self) -> None:
        import os
        from unittest import mock
        from server.vlm_adapter import DualVLMAdapter

        milk_stem = "妈妈带了50元去超市，买了4盒牛奶，每盒8元，还剩多少元？"
        ark_invocations = []

        def fake_ark_milk(
            stem: str,
            *,
            title: str = "",
            known_answer: Any = None,
            known_equations: Any = None,
        ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
            ark_invocations.append(
                {
                    "stem": stem,
                    "title": title,
                    "known_answer": known_answer,
                    "known_equations": known_equations,
                }
            )
            spec = validate_and_normalize_multimodal_spec(
                {
                    "render_mode": "whiteboard_tutor",
                    "subtype": "word_board",
                    "title": "买牛奶找零问题",
                    "stem": stem,
                    "answer": "还剩 18 元",
                    "formula_summary": "50 - 4 × 8 = 18（元）",
                    "thinking_guide": {
                        "key_clues": ["带了50元", "4盒牛奶", "每盒8元", "还剩多少元"],
                        "step1_understand": "妈妈一共带了50元，买了4盒每盒8元的牛奶，求买完还剩多少元。",
                        "step2_breakthrough": "要求还剩多少元，要用总钱数减去花掉的钱；先算4盒牛奶一共花多少钱，再做减法！",
                        "step3_derivation": [
                            "① 先算买4盒牛奶一共花多少元：4 × 8 = 32（元）",
                            "② 再用带的50元减去花掉的32元：50 - 32 = 18（元）",
                        ],
                        "step4_takeaway": "别直接用50除以4！口诀“先算一共花掉的，再用总钱减花掉的”。答：还剩 18 元。",
                    },
                    "socratic_quiz": {
                        "question": "这道题第一步应该先算什么？",
                        "options": ["先算4盒牛奶一共花多少元（4×8=32）", "先算50÷4=12.5", "先算50-8=42"],
                        "answer": "先算4盒牛奶一共花多少元（4×8=32）",
                        "explanation": "必须先算4盒牛奶总价32元，再用50元减去32元得18元。",
                    },
                    "payload": {"clean_items": ["4 × 8 = 32（元）", "50 - 32 = 18（元）"]},
                }
            )
            return spec, {"ok": True, "input_tokens": 260, "output_tokens": 310}

        gw = PopbookGatewayService(
            vlm_adapter=DualVLMAdapter(dashscope_api_key="", ark_api_key=""),
            live_3d_generator=Live3DSceneGenerator(ark_api_key=""),
            multimodal_ark_generator=fake_ark_milk,
        )

        # 1) `raw_text` -> `TEXT_SOLVED` MUST invoke Ark without heuristic poisoning & overwrite wrong `50÷4=12.5`!
        code_txt, resp_txt = gw.handle_scan_solve(
            {"client_id": "cli_milk_txt", "client_seq_id": 1, "raw_text": milk_stem}
        )
        self.assertEqual(code_txt, 200)
        self.assertEqual(resp_txt["route_path"], "TEXT_SOLVED")
        self.assertEqual(len(ark_invocations), 1)
        self.assertIsNone(
            ark_invocations[0]["known_answer"],
            msg="Wild TEXT_SOLVED MUST NOT pass untrusted heuristic answer (`50÷4=12.5`) into Ark!",
        )
        self.assertIsNone(ark_invocations[0]["known_equations"])
        self.assertEqual(resp_txt["multimodal_spec"]["answer"], "还剩 18 元")
        self.assertEqual(resp_txt["solution"]["summaryText"], "还剩 18 元")
        self.assertNotIn("12.5", resp_txt["solution"]["summaryText"])
        self.assertEqual(len(resp_txt["solution"]["equationLines"]), 2)
        self.assertIn("4 × 8 = 32", resp_txt["solution"]["equationLines"][0])
        self.assertIn("50 - 32 = 18", resp_txt["solution"]["equationLines"][1])

        # 2) `stem_text` -> `VLM_SOLVED` (heuristic fallback) MUST ALSO invoke Ark & overwrite `50÷4=12.5`!
        code_vlm, resp_vlm = gw.handle_scan_solve(
            {"client_id": "cli_milk_vlm", "client_seq_id": 1, "stem_text": milk_stem}
        )
        self.assertEqual(code_vlm, 200)
        self.assertEqual(resp_vlm["route_path"], "VLM_SOLVED")
        self.assertEqual(len(ark_invocations), 2)
        self.assertIsNone(ark_invocations[1]["known_answer"])
        self.assertEqual(resp_vlm["multimodal_spec"]["answer"], "还剩 18 元")
        self.assertEqual(resp_vlm["solution"]["summaryText"], "还剩 18 元")
        self.assertIn("50 - 32 = 18", resp_vlm["solution"]["fullAnswerText"])

        # 3) Verify `_can_call_live_ark()` / `_can_call_live_solver_llm()` strictly rejects ARK_API_KEY
        #    and only enables live LLM solving for non-Volcengine solver keys (`POPBOOK_SOLVER_*` / DashScope / DeepSeek / OpenAI)
        self.assertFalse(gw._can_call_live_ark())
        gw_ark_only = PopbookGatewayService(
            vlm_adapter=DualVLMAdapter(dashscope_api_key="", ark_api_key="ark-real-prod-key-999"),
            live_3d_generator=Live3DSceneGenerator(ark_api_key="ark-real-prod-key-999"),
        )
        clean_env = {
            "ARK_API_KEY": "ark-real-prod-key-999",
            "POPBOOK_SOLVER_API_KEY": "",
            "POPBOOK_SOLVER_BASE_URL": "",
            "DASHSCOPE_API_KEY": "",
            "DEEPSEEK_API_KEY": "",
            "OPENAI_API_KEY": "",
            "POPBOOK_ALLOW_LIVE_SOLVER_IN_TESTS": "1",
        }
        with mock.patch.dict(os.environ, clean_env):
            # Even with a real ARK_API_KEY and test opt-in, Volcengine Ark solving MUST stay HARD-BLOCKED!
            self.assertFalse(gw_ark_only._can_call_live_ark())
            self.assertFalse(gw_ark_only._can_call_live_solver_llm())

        non_volc_env = dict(clean_env)
        non_volc_env["POPBOOK_SOLVER_API_KEY"] = "sk-live-qwen-999"
        non_volc_env["POPBOOK_SOLVER_BASE_URL"] = "https://dashscope.aliyuncs.com/compatible-mode/v1"
        non_volc_env["POPBOOK_SOLVER_MODEL"] = "qwen-plus"
        with mock.patch.dict(os.environ, non_volc_env):
            self.assertTrue(gw_ark_only._can_call_live_solver_llm())
            # Mocked VLM transport MUST still stay False!
            gw_mock_tr = PopbookGatewayService(
                vlm_adapter=DualVLMAdapter(
                    dashscope_api_key="",
                    ark_api_key="",
                    http_transport=lambda *_a, **_k: {},
                ),
                live_3d_generator=Live3DSceneGenerator(ark_api_key=""),
            )
            self.assertFalse(gw_mock_tr._can_call_live_solver_llm())

    def test_08_hard_ban_volcengine_ark_for_solving_and_allow_non_volcengine_solver(self) -> None:
        import io
        import os
        import urllib.request
        from unittest import mock
        from server.vlm_adapter import DualVLMAdapter

        # 1) Domain detector catches all Volcengine endpoints
        self.assertTrue(is_forbidden_volcengine_endpoint("https://ark.cn-beijing.volces.com/api/v3/chat/completions"))
        self.assertTrue(is_forbidden_volcengine_endpoint("https://api.volcengine.com/v1"))
        self.assertFalse(is_forbidden_volcengine_endpoint("https://dashscope.aliyuncs.com/compatible-mode/v1"))
        self.assertFalse(is_forbidden_volcengine_endpoint("https://api.deepseek.com/v1"))

        # 2) Even if ARK_API_KEY is present, solver config MUST be None & Volcengine URL MUST be rejected with 0 HTTP calls
        ark_only_env = {
            "ARK_API_KEY": "ark-secret-should-never-be-used",
            "ARK_BASE_URL": "https://ark.cn-beijing.volces.com/api/v3",
            "POPBOOK_SOLVER_API_KEY": "",
            "POPBOOK_SOLVER_BASE_URL": "",
            "DASHSCOPE_API_KEY": "",
            "DEEPSEEK_API_KEY": "",
            "OPENAI_API_KEY": "",
        }
        with mock.patch.dict(os.environ, ark_only_env), mock.patch.object(urllib.request, "urlopen") as spy_open:
            self.assertIsNone(resolve_non_volcengine_solver_config())
            spec_none, tel_none = generate_multimodal_spec_via_llm("妈妈带了50元买4盒每盒8元的牛奶，还剩几元？")
            self.assertIsNone(spec_none)
            self.assertEqual(tel_none["error"], "missing_non_volcengine_solver_api_key")
            spec_ban, tel_ban = generate_multimodal_spec_via_llm(
                "妈妈带了50元买4盒每盒8元的牛奶，还剩几元？",
                api_key="sk-any",
                endpoint="https://ark.cn-beijing.volces.com/api/v3/chat/completions",
            )
            self.assertIsNone(spec_ban)
            self.assertEqual(tel_ban["error"], "forbidden_volcengine_api")
            self.assertEqual(spy_open.call_count, 0)

        # 3) POPBOOK_SOLVER_BASE_URL pointing to volces.com is ALSO hard-blocked
        volc_disguised_env = dict(ark_only_env)
        volc_disguised_env["POPBOOK_SOLVER_API_KEY"] = "sk-disguised-999"
        volc_disguised_env["POPBOOK_SOLVER_BASE_URL"] = "https://ark.cn-beijing.volces.com/api/v3"
        with mock.patch.dict(os.environ, volc_disguised_env), mock.patch.object(urllib.request, "urlopen") as spy_open:
            self.assertIsNone(resolve_non_volcengine_solver_config())
            spec_d, tel_d = generate_multimodal_spec_via_llm("8 + 5 等于多少？")
            self.assertIsNone(spec_d)
            self.assertEqual(tel_d["error"], "forbidden_volcengine_api")
            self.assertEqual(spy_open.call_count, 0)

        # 4) Valid non-Volcengine `POPBOOK_SOLVER_*` invokes the configured non-Volcengine endpoint cleanly!
        valid_env = dict(ark_only_env)
        valid_env["POPBOOK_SOLVER_API_KEY"] = "sk-non-volc-live-123"
        valid_env["POPBOOK_SOLVER_BASE_URL"] = "https://dashscope.aliyuncs.com/compatible-mode/v1"
        valid_env["POPBOOK_SOLVER_MODEL"] = "qwen-plus"
        captured_urls = []

        class _FakeHTTPResp:
            def __init__(self, body: bytes) -> None:
                self._buf = io.BytesIO(body)

            def read(self) -> bytes:
                return self._buf.read()

            def __enter__(self) -> "_FakeHTTPResp":
                return self

            def __exit__(self, *_a: Any) -> None:
                return None

        fake_llm_payload = {
            "choices": [
                {
                    "message": {
                        "content": json.dumps(
                            {
                                "schema_version": "1.1",
                                "render_mode": "whiteboard_tutor",
                                "subtype": "word_board",
                                "title": "买牛奶找零",
                                "stem": "妈妈带了50元去超市，买了4盒牛奶，每盒8元，还剩多少元？",
                                "answer": "还剩 18 元",
                                "formula_summary": "50 - 4 × 8 = 18（元）",
                                "thinking_guide": {
                                    "key_clues": ["带了50元", "4盒牛奶", "每盒8元", "还剩多少元"],
                                    "step1_understand": "已知总钱数50元、买4盒每盒8元，求还剩多少元。",
                                    "step2_breakthrough": "先算4盒牛奶一共花了多少元，再用总钱数50元减去花掉的钱。",
                                    "step3_derivation": [
                                        "① 先算4盒牛奶花多少元：4 × 8 = 32（元）",
                                        "② 再算还剩多少元：50 - 32 = 18（元）",
                                    ],
                                    "step4_takeaway": "记住先乘后减！答：还剩 18 元。",
                                },
                                "socratic_quiz": {
                                    "question": "先算哪一步？",
                                    "options": ["4 × 8 = 32（元）", "50 ÷ 4 = 12.5（元）"],
                                    "answer": "4 × 8 = 32（元）",
                                    "explanation": "先求4盒牛奶总价32元，再从50元里减掉。",
                                },
                                "payload": {"clean_items": ["4 × 8 = 32（元）", "50 - 32 = 18（元）"]},
                            },
                            ensure_ascii=False,
                        )
                    }
                }
            ],
            "usage": {"prompt_tokens": 310, "completion_tokens": 280},
        }

        captured_bodies: List[Dict[str, Any]] = []

        def fake_urlopen(req: Any, timeout: float = 10.0) -> _FakeHTTPResp:
            captured_urls.append(str(req.full_url))
            captured_bodies.append(json.loads(req.data.decode("utf-8")))
            return _FakeHTTPResp(json.dumps(fake_llm_payload, ensure_ascii=False).encode("utf-8"))

        with mock.patch.dict(os.environ, valid_env), mock.patch.object(urllib.request, "urlopen", side_effect=fake_urlopen):
            cfg = resolve_non_volcengine_solver_config()
            self.assertIsNotNone(cfg)
            assert cfg is not None
            self.assertEqual(cfg["base_url"], "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions")
            spec_ok, tel_ok = generate_multimodal_spec_via_llm("妈妈带了50元去超市，买了4盒牛奶，每盒8元，还剩多少元？")
            self.assertIsNotNone(spec_ok)
            assert spec_ok is not None
            self.assertTrue(tel_ok["ok"])
            self.assertEqual(spec_ok["answer"], "还剩 18 元")
            self.assertEqual(len(captured_urls), 1)
            self.assertIn("dashscope.aliyuncs.com", captured_urls[0])
            self.assertNotIn("volces.com", captured_urls[0])
            self.assertIs(captured_bodies[0].get("enable_thinking"), False)

        # 4b) DashScope defaults to fast `qwen3.8-flash` & retries cleanly on HTTP 400 stripping enable_thinking + response_format
        ds_only_env = dict(ark_only_env)
        ds_only_env["DASHSCOPE_API_KEY"] = "sk-dashscope-fast-default"
        ds_only_env["DASHSCOPE_SOLVER_MODEL"] = ""
        ds_only_env["DASHSCOPE_VLM_MODEL"] = "qwen3-vl-plus"
        ds_bodies: List[Dict[str, Any]] = []

        def fake_ds_400_retry(req: Any, timeout: float = 10.0) -> _FakeHTTPResp:
            body = json.loads(req.data.decode("utf-8"))
            ds_bodies.append(body)
            if len(ds_bodies) == 1:
                raise urllib.error.HTTPError(
                    str(req.full_url), 400, "Bad Request", hdrs=None, fp=None
                )
            return _FakeHTTPResp(json.dumps(fake_llm_payload, ensure_ascii=False).encode("utf-8"))

        with mock.patch.dict(os.environ, ds_only_env), mock.patch.object(
            urllib.request, "urlopen", side_effect=fake_ds_400_retry
        ):
            ds_cfg = resolve_non_volcengine_solver_config()
            self.assertIsNotNone(ds_cfg)
            assert ds_cfg is not None
            self.assertEqual(ds_cfg["model"], "qwen3.8-flash")
            spec_ds, tel_ds = generate_multimodal_spec_via_llm("妈妈带了50元去超市，买了4盒牛奶，每盒8元，还剩多少元？")
            self.assertIsNotNone(spec_ds)
            self.assertTrue(tel_ds["ok"])
            self.assertEqual(len(ds_bodies), 2)
            self.assertIs(ds_bodies[0].get("enable_thinking"), False)
            self.assertIn("response_format", ds_bodies[0])
            self.assertNotIn("enable_thinking", ds_bodies[1])
            self.assertNotIn("response_format", ds_bodies[1])

        # 5) `handle_scan_solve(prefer_live_3d=True)` with default Volcengine `Live3DSceneGenerator`
        #    MUST block Volcengine API and fall through cleanly to deterministic `TEXT_SOLVED` (0 volces.com calls!)
        gw_volc = PopbookGatewayService(
            vlm_adapter=DualVLMAdapter(dashscope_api_key="", ark_api_key="ark-secret-never-call"),
            live_3d_generator=Live3DSceneGenerator(ark_api_key="ark-secret-never-call"),
        )
        self.assertTrue(gw_volc._is_live_3d_blocked_by_volcengine_policy())
        with mock.patch.dict(os.environ, ark_only_env), mock.patch.object(urllib.request, "urlopen") as spy_open:
            code_fb, resp_fb = gw_volc.handle_scan_solve(
                {
                    "client_id": "cli_no_volc",
                    "client_seq_id": 1,
                    "prefer_live_3d": True,
                    "raw_text": "奇思和妙想两家相距 450 米，两人同时相向而行，奇思每分钟走 55 米，妙想每分钟走 45 米，出发后几分钟相遇？",
                }
            )
            self.assertEqual(code_fb, 200)
            self.assertEqual(resp_fb["status"], "OK")
            self.assertEqual(resp_fb["route_path"], "TEXT_SOLVED")
            self.assertAlmostEqual(resp_fb["solution"]["eventTimeMin"], 4.5, places=3)
            self.assertEqual(spy_open.call_count, 0, msg="Volcengine volces.com MUST NEVER be called during solving!")

        # 6) Root AGENTS.md documents the permanent Volcengine solving ban
        agents_md = PROJECT_ROOT / "AGENTS.md"
        self.assertTrue(agents_md.exists())
        md_txt = agents_md.read_text(encoding="utf-8")
        self.assertIn("volces.com", md_txt)
        self.assertIn("ARK_API_KEY", md_txt)
        self.assertIn("严禁使用火山引擎 API", md_txt)

    def test_09_clip_str_bracket_safety_and_grade12_zero_defect_bank_audit(self) -> None:
        """Verifies `_clip_str` never leaves unclosed brackets and Grade 1-2 DB/catalogs pass zero-defect gate."""
        from server.multimodal_lesson_schema import _clip_str, has_any_placeholder

        # 1) `_clip_str` must never truncate inside an unclosed Chinese/ASCII bracket or quote
        long_bracketed = "用破十法算出结果（10-8=2，再加上个位剩下的3得到5，千万不要忘记加回个位）"
        clipped = _clip_str(long_bracketed, 20)
        self.assertLessEqual(len(clipped), 20)
        self.assertEqual(clipped.count("（"), clipped.count("）"), msg=f"Unclosed Chinese paren: {clipped!r}")
        self.assertEqual(clipped.count("("), clipped.count(")"), msg=f"Unclosed ASCII paren: {clipped!r}")

        # 2) Live SQLite + 1A/1B/2A/2B catalogs must cover all 1,054 Grade 1-2 items with 0 defects
        db_path = PROJECT_ROOT / "data" / "popbook_bank.sqlite"
        if not db_path.exists():
            self.skipTest("data/popbook_bank.sqlite not present")
        conn = sqlite3.connect(str(db_path))
        try:
            rows = conn.execute(
                """
                SELECT id, scene_spec FROM canonical_items
                WHERE id LIKE 'bsdb_1a_%' OR id LIKE 'bsdb_1b_%'
                   OR id LIKE 'bsdb_2a_%' OR id LIKE 'bsdb_2b_%'
                """
            ).fetchall()
        finally:
            conn.close()

        self.assertEqual(len(rows), 1054)
        banned = ("算完把答案代回原题", "关键结论是？", "。。")
        for cid, raw in rows:
            sp = json.loads(raw)
            ms = sp.get("multimodalSpec")
            self.assertIsInstance(ms, dict, msg=f"Missing multimodalSpec in {cid}")
            self.assertFalse(has_any_placeholder(ms), msg=f"Placeholder leaked in {cid}")
            dumped = json.dumps(ms, ensure_ascii=False)
            for b in banned:
                self.assertNotIn(b, dumped, msg=f"Banned phrase {b!r} in {cid}")
            tg = ms.get("thinking_guide") or {}
            self.assertTrue(str(tg.get("step1_understand") or "").strip(), msg=f"Empty step1 in {cid}")
            self.assertTrue(str(tg.get("step2_breakthrough") or "").strip(), msg=f"Empty step2 in {cid}")
            self.assertTrue(tg.get("step3_derivation"), msg=f"Empty step3 in {cid}")
            self.assertTrue(str(tg.get("step4_takeaway") or "").strip(), msg=f"Empty step4 in {cid}")
            for opt in (ms.get("socratic_quiz") or {}).get("options") or []:
                for op, cl in (("（", "）"), ("(", ")"), ("「", "」"), ("【", "】")):
                    self.assertEqual(opt.count(op), opt.count(cl), msg=f"Unclosed {op}{cl} in {cid} opt={opt!r}")

    def test_10_planar_25d_group_multiples_and_object_action_routing_and_payload(self) -> None:
        """Verifies new planar_25d animation subtypes (`group_multiples`, `object_action`, `bar_compare`), routing, prompt & payload preservation."""
        from server.multimodal_lesson_schema import SUBTYPES_BY_MODE

        self.assertIn("group_multiples", SUBTYPES_BY_MODE["planar_25d"])
        self.assertIn("object_action", SUBTYPES_BY_MODE["planar_25d"])
        self.assertIn("bar_compare", SUBTYPES_BY_MODE["planar_25d"])

        # 1) Multiples & equal-groups routing -> planar_25d / group_multiples
        q_mult = "松鼠2只，小鸡4个2只；松鼠2只，鹅3个2只；孔雀1只，猴子3个1只。求倍数关系。"
        r_mult = classify_problem_render_mode_py(q_mult)
        self.assertEqual(r_mult["category"], "planar_25d")
        self.assertEqual(r_mult["subtype"], "group_multiples")
        self.assertFalse(r_mult["fallback_to_llm_first_token"])

        q_mult_paren = "松鼠有2只，小鸡有(4)个2只，鹅有(3)个(2)只，孔雀1只，猴子3个1只"
        r_mult_p = classify_problem_render_mode_py(q_mult_paren)
        self.assertEqual(r_mult_p["category"], "planar_25d")
        self.assertEqual(r_mult_p["subtype"], "group_multiples")

        q_pen = "张老师买了 4 盒钢笔，每盒 6 支，一共花了 120 元，每支钢笔多少元？"
        r_pen = classify_problem_render_mode_py(q_pen)
        self.assertEqual(r_pen["category"], "planar_25d")
        self.assertEqual(r_pen["subtype"], "group_multiples")

        # 2) Object action routing -> planar_25d / object_action
        q_act = "小红有12支铅笔，送给小明4支，还剩几支？"
        r_act = classify_problem_render_mode_py(q_act)
        self.assertEqual(r_act["category"], "planar_25d")
        self.assertEqual(r_act["subtype"], "object_action")
        self.assertFalse(r_act["fallback_to_llm_first_token"])

        # 3) `validate_and_normalize_multimodal_spec` preserves `payload.pairs` (and equal_groups) & `payload.actionKind`!
        norm_pairs = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "planar_25d",
                "subtype": "group_multiples",
                "title": "小动物倍数圈一圈",
                "stem": q_mult,
                "answer": "小鸡是松鼠的4倍，鹅是松鼠的3倍，猴子是孔雀的3倍",
                "formula_summary": "8÷2=4倍，6÷2=3倍，3÷1=3倍",
                "payload": {
                    "pairs": [
                        {"baseLabel": "松鼠", "baseCount": 2, "targetLabel": "小鸡", "targetCount": 8, "groupSize": 2, "groups": 4, "unit": "只"},
                        {"baseLabel": "松鼠", "baseCount": 2, "targetLabel": "鹅", "targetCount": 6, "groupSize": 2, "groups": 3, "unit": "只"},
                        {"baseLabel": "孔雀", "baseCount": 1, "targetLabel": "猴子", "targetCount": 3, "groupSize": 1, "groups": 3, "unit": "只"},
                    ]
                },
            }
        )
        self.assertEqual(norm_pairs["render_mode"], "planar_25d")
        self.assertEqual(norm_pairs["subtype"], "group_multiples")
        self.assertEqual(len(norm_pairs["payload"]["pairs"]), 3)
        self.assertEqual(norm_pairs["payload"]["pairs"][0]["baseLabel"], "松鼠")
        self.assertEqual(norm_pairs["payload"]["pairs"][0]["groups"], 4)
        self.assertEqual(norm_pairs["payload"]["pairs"][2]["targetLabel"], "猴子")
        self.assertEqual(norm_pairs["payload"]["params"]["pairs"], norm_pairs["payload"]["pairs"])

        norm_eq = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "planar_25d",
                "subtype": "group_multiples",
                "title": "连除求每支钢笔价钱",
                "stem": q_pen,
                "answer": "每支钢笔 5 元",
                "formula_summary": "120 ÷ (4 × 6) = 5 元",
                "payload": {
                    "mode": "equal_groups",
                    "groupCount": 4,
                    "groupSize": 6,
                    "itemLabel": "钢笔",
                    "containerLabel": "盒",
                    "unit": "支",
                    "total": 24,
                    "isDivision": True,
                    "formula": "120 ÷ (4 × 6) = 5 元",
                },
            }
        )
        self.assertEqual(norm_eq["payload"]["mode"], "equal_groups")
        self.assertEqual(norm_eq["payload"]["groupCount"], 4)
        self.assertEqual(norm_eq["payload"]["groupSize"], 6)
        self.assertTrue(norm_eq["payload"]["isDivision"])
        self.assertEqual(norm_eq["payload"]["total"], 24)

        norm_act = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "planar_25d",
                "subtype": "object_action",
                "title": "铅笔送人求还剩",
                "stem": q_act,
                "answer": "还剩 8 支",
                "formula_summary": "12 - 4 = 8（支）",
                "payload": {
                    "actionKind": "sub",
                    "itemLabel": "铅笔",
                    "countA": 12,
                    "countB": 4,
                    "unit": "支",
                    "result": 8,
                    "formula": "12 - 4 = 8",
                },
            }
        )
        self.assertEqual(norm_act["render_mode"], "planar_25d")
        self.assertEqual(norm_act["subtype"], "object_action")
        self.assertEqual(norm_act["payload"]["actionKind"], "sub")
        self.assertEqual(norm_act["payload"]["itemLabel"], "铅笔")
        self.assertEqual(norm_act["payload"]["countA"], 12)
        self.assertEqual(norm_act["payload"]["countB"], 4)
        self.assertEqual(norm_act["payload"]["result"], 8)
        self.assertEqual(norm_act["payload"]["params"]["actionKind"], "sub")

        # 4) Prompt enforces concise kid-friendly animated style & includes new planar_25d payload schemas
        pkg = build_multimodal_llm_prompt(q_mult)
        self.assertEqual(pkg["routed_mode"], "planar_25d")
        self.assertIn("严禁写长篇大论纯文字", pkg["system"])
        self.assertIn("group_multiples", pkg["system"])
        self.assertIn("object_action", pkg["system"])
        self.assertIn("dynamic_scene", pkg["system"])
        self.assertIn("actionKind", pkg["system"])
        self.assertIn("baseLabel", pkg["system"])
        self.assertIn("sceneSteps", pkg["system"])
        self.assertLess(pkg["prompt_tokens"], 720)

    def test_11_dynamic_scene_ring_toss_shopping_pure_arith_and_fallback(self) -> None:
        """Verifies universal AI-Director `planar_25d / dynamic_scene` routing, offline solver, validation, and pure-calc protection."""
        from server.multimodal_lesson_schema import (
            SUBTYPES_BY_MODE,
            compile_item_to_multimodal_spec,
        )

        self.assertIn("dynamic_scene", SUBTYPES_BY_MODE["planar_25d"])

        # 1) Real Grade-2 carnival ring-toss problem -> planar_25d / dynamic_scene with 8 animals + 3 exact arcs
        ring_toss = (
            "游乐场套圈游戏中，小亮套中了两个不同的动物，总得分是52分。"
            "场地上的动物得分分别为：小鹿11分、小熊13分、小兔16分、小狗20分、"
            "白鹅29分、小猴32分、小猫36分、小羊41分。"
            "请找出所有满足两个得分相加等于52的组合，并写出两组。"
        )
        r_rt = classify_problem_render_mode_py(ring_toss)
        self.assertEqual(r_rt["category"], "planar_25d")
        self.assertEqual(r_rt["subtype"], "dynamic_scene")
        self.assertFalse(r_rt["fallback_to_llm_first_token"])

        spec_rt = compile_item_to_multimodal_spec({"id": "wild_ring_toss", "stem": ring_toss, "grade": "二年级上册"})
        self.assertEqual(spec_rt["render_mode"], "planar_25d")
        self.assertEqual(spec_rt["subtype"], "dynamic_scene")
        p_rt = spec_rt["payload"]
        self.assertEqual(p_rt["backdrop"], "carnival")
        self.assertEqual(p_rt["params"]["backdrop"], "carnival")
        self.assertEqual(len(p_rt["entities"]), 8)
        ent_map = {e["label"]: e for e in p_rt["entities"]}
        for name, val, icon in [
            ("小鹿", "11分", "🦌"),
            ("小熊", "13分", "🐻"),
            ("小兔", "16分", "🐰"),
            ("小狗", "20分", "🐶"),
            ("白鹅", "29分", "🦢"),
            ("小猴", "32分", "🐵"),
            ("小猫", "36分", "🐱"),
            ("小羊", "41分", "🐑"),
        ]:
            self.assertIn(name, ent_map)
            self.assertEqual(ent_map[name]["value"], val)
            self.assertEqual(ent_map[name]["emoji"], icon)

        self.assertEqual(len(p_rt["sceneSteps"]), 4)
        self.assertEqual(p_rt["params"]["sceneSteps"], p_rt["sceneSteps"])
        arc_labels = {a["label"] for a in p_rt["sceneSteps"][2]["arcs"]}
        self.assertEqual(arc_labels, {"11+41=52", "16+36=52", "20+32=52"})
        self.assertEqual(set(p_rt["sceneSteps"][2]["crossIds"]), {ent_map["小熊"]["id"], ent_map["白鹅"]["id"]})
        self.assertIn("11+41=52", spec_rt["formula_summary"])
        self.assertIn("16+36=52", spec_rt["formula_summary"])
        self.assertIn("20+32=52", spec_rt["formula_summary"])
        self.assertFalse(has_any_placeholder(spec_rt))

        # 2) Stationery shopping pairing problem -> planar_25d / dynamic_scene, shop backdrop, 2+8=10
        shopping = "文具店里铅笔3元、橡皮2元、尺子5元、笔记本8元，买两样刚好10元"
        r_sh = classify_problem_render_mode_py(shopping)
        self.assertEqual(r_sh["category"], "planar_25d")
        self.assertEqual(r_sh["subtype"], "dynamic_scene")
        self.assertFalse(r_sh["fallback_to_llm_first_token"])

        spec_sh = compile_item_to_multimodal_spec({"id": "wild_shop", "stem": shopping})
        self.assertEqual(spec_sh["render_mode"], "planar_25d")
        self.assertEqual(spec_sh["subtype"], "dynamic_scene")
        p_sh = spec_sh["payload"]
        self.assertEqual(p_sh["backdrop"], "shop")
        self.assertEqual(len(p_sh["entities"]), 4)
        sh_map = {e["label"]: e for e in p_sh["entities"]}
        self.assertEqual(sh_map["笔记本"]["emoji"], "📓")
        self.assertEqual(sh_map["铅笔"]["emoji"], "✏️")
        self.assertEqual(len(p_sh["sceneSteps"]), 4)
        self.assertEqual([a["label"] for a in p_sh["sceneSteps"][2]["arcs"]], ["2+8=10"])

        # 3) LLM-generated `dynamic_scene` payload sanitization (filters bad IDs, auto-infers emojis, pads to 4 steps)
        norm_llm = validate_and_normalize_multimodal_spec(
            {
                "render_mode": "planar_25d",
                "subtype": "dynamic_scene",
                "title": "套圈凑52分",
                "stem": ring_toss,
                "answer": "小鹿+小羊、小兔+小猫、小狗+小猴",
                "formula_summary": "11+41=52、16+36=52、20+32=52",
                "payload": {
                    "backdrop": "carnival",
                    "banner": "套中2个不同动物 = 52分",
                    "entities": [
                        {"id": "e1", "label": "小鹿", "value": "11分"},
                        {"id": "e8", "label": "小羊", "value": "41分", "emoji": "🐑"},
                    ],
                    "sceneSteps": [
                        {
                            "caption": "套中小鹿和小羊",
                            "highlightIds": ["e1", "e8", "ghost_99"],
                            "ringIds": ["e1", "e8", "ghost_99"],
                            "arcs": [
                                {"from": "e1", "to": "e8", "label": "11+41=52", "color": "#ef4444"},
                                {"from": "e1", "to": "ghost_99", "label": "bad", "color": "#000"},
                            ],
                            "crossIds": ["ghost_99"],
                        }
                    ],
                },
            }
        )
        np = norm_llm["payload"]
        self.assertEqual(np["entities"][0]["emoji"], "🦌")
        self.assertEqual(len(np["sceneSteps"]), 4)
        self.assertEqual(np["sceneSteps"][0]["highlightIds"], ["e1", "e8"])
        self.assertEqual(np["sceneSteps"][0]["ringIds"], ["e1", "e8"])
        self.assertEqual(len(np["sceneSteps"][0]["arcs"]), 1)
        self.assertEqual(np["sceneSteps"][0]["arcs"][0]["label"], "11+41=52")
        self.assertEqual(np["sceneSteps"][0]["crossIds"], [])
        self.assertEqual(np["params"]["entities"], np["entities"])

        # 4) Pure calculation / vertical / comparison problems MUST stay on `whiteboard_tutor`
        pure_cases = [
            ("用竖式计算 46 + 38", "vertical_arith"),
            ("在○里填上>、<或=：38+25 ○ 60", "compare_eq"),
            ("38 + 27 =", "fill_blank"),
        ]
        for q, expected_sub in pure_cases:
            res = classify_problem_render_mode_py(q)
            self.assertEqual(res["category"], "whiteboard_tutor", msg=f"Pure calc misrouted: {q}")
            self.assertEqual(res["subtype"], expected_sub, msg=f"Wrong subtype for: {q}")

        # 5) Story problem containing "填一填" MUST NOT be hijacked by `whiteboard_tutor / fill_blank`
        r_anti = classify_problem_render_mode_py("商店里买文具，填一填哪两样凑钱刚好10元")
        self.assertEqual(r_anti["category"], "planar_25d")
        self.assertEqual(r_anti["subtype"], "dynamic_scene")

        # 6) Prompt token budget stays under 720 even for the full ring-toss question
        pkg_rt = build_multimodal_llm_prompt(ring_toss)
        self.assertEqual(pkg_rt["routed_mode"], "planar_25d")
        self.assertLess(pkg_rt["prompt_tokens"], 720)

    def test_12_ring_toss_text_parser_no_motion_backtrack_and_scan_solve_ok(self) -> None:
        """
        Regression test for the `_extract_compact_actor_speeds` regex digit-backtracking bug:
        - `_parse_linear_motion(ring_toss)` MUST return `None` (never misread `小鹿11分` as speed `1`).
        - `_parse_linear_motion("A速度80 B速度60")` MUST still return `OUT_OF_SCOPE (insufficient_motion_conditions_missing_distance)`.
        - `POST /api/v1/scan/solve` with pure `raw_text` ring-toss & shopping stems MUST return `status == "OK"`
          + `planar_25d / dynamic_scene` with exact animals/items & target-sum pairs (NEVER `OUT_OF_SCOPE`).
        """
        import os
        from unittest import mock
        from server.text_parser import _parse_linear_motion
        from server.vlm_adapter import DualVLMAdapter

        ring_toss = (
            "游乐场套圈游戏中，小亮套中了两个不同的动物，总得分是52分。"
            "场地上的动物得分分别为：小鹿11分、小熊13分、小兔16分、小狗20分、"
            "白鹅29分、小猴32分、小猫36分、小羊41分。"
            "请找出所有满足两个得分相加等于52的组合，并写出两组。"
        )
        shopping = "文具店里铅笔3元、橡皮2元、尺子5元、笔记本8元，买两样刚好10元"

        # 1) `_parse_linear_motion` returns None on non-motion scoring/pricing lists
        self.assertIsNone(_parse_linear_motion(ring_toss))
        self.assertIsNone(_parse_linear_motion(shopping))
        self.assertIsNone(_parse_linear_motion("小鹿11、小熊13、小兔16、小羊41"))

        # 2) Genuine missing-distance motion shorthand STILL fuses cleanly
        bad_motion = _parse_linear_motion("A速度80 B速度60")
        self.assertIsNotNone(bad_motion)
        assert bad_motion is not None
        self.assertEqual(bad_motion.problem_family, "OUT_OF_SCOPE")
        self.assertEqual(bad_motion.out_of_scope_reason, "insufficient_motion_conditions_missing_distance")

        # 3) Pure-text `/api/v1/scan/solve` returns OK + `planar_25d / dynamic_scene` (offline deterministic, 0 network)
        offline_env = {
            "DASHSCOPE_API_KEY": "",
            "POPBOOK_SOLVER_API_KEY": "",
            "DEEPSEEK_API_KEY": "",
            "OPENAI_API_KEY": "",
            "ARK_API_KEY": "",
        }
        gw = PopbookGatewayService(
            vlm_adapter=DualVLMAdapter(dashscope_api_key="", ark_api_key=""),
            live_3d_generator=Live3DSceneGenerator(ark_api_key=""),
        )
        with mock.patch.dict(os.environ, offline_env):
            code_rt, resp_rt = gw.handle_scan_solve(
                {"client_id": "cli_rt_text_fix", "client_seq_id": 1, "raw_text": ring_toss}
            )
            self.assertEqual(code_rt, 200)
            self.assertEqual(resp_rt["status"], "OK")
            self.assertEqual(resp_rt["route_path"], "TEXT_SOLVED")
            self.assertNotEqual(resp_rt.get("problem_family"), "OUT_OF_SCOPE")
            mm_rt = resp_rt["multimodal_spec"]
            self.assertEqual(mm_rt["render_mode"], "planar_25d")
            self.assertEqual(mm_rt["subtype"], "dynamic_scene")
            self.assertEqual(len(mm_rt["payload"]["entities"]), 8)
            self.assertEqual(len(mm_rt["payload"]["sceneSteps"]), 4)
            arc_labels = {a["label"] for a in mm_rt["payload"]["sceneSteps"][2]["arcs"]}
            self.assertEqual(arc_labels, {"11+41=52", "16+36=52", "20+32=52"})

            code_sh, resp_sh = gw.handle_scan_solve(
                {"client_id": "cli_sh_text_fix", "client_seq_id": 1, "raw_text": shopping}
            )
            self.assertEqual(code_sh, 200)
            self.assertEqual(resp_sh["status"], "OK")
            self.assertEqual(resp_sh["route_path"], "TEXT_SOLVED")
            mm_sh = resp_sh["multimodal_spec"]
            self.assertEqual(mm_sh["render_mode"], "planar_25d")
            self.assertEqual(mm_sh["subtype"], "dynamic_scene")
            self.assertEqual(len(mm_sh["payload"]["entities"]), 4)
            self.assertEqual([a["label"] for a in mm_sh["payload"]["sceneSteps"][2]["arcs"]], ["2+8=10"])


if __name__ == "__main__":
    unittest.main()
