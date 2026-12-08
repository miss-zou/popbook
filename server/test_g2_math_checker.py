from __future__ import annotations

import json
import unittest
from pathlib import Path

from server.g2_math_checker import _equality_matches, check_g2


ROOT = Path(__file__).resolve().parent.parent


def solution(value="10", display="10 个", entities=None, status="verified"):
    return {"status": status, "finalAnswer": {"value": value, "displayText": display, "unit": "个"},
            "entities": entities or {"total_people": 10}, "solutionHash": "a" * 64}


class G2Tests(unittest.TestCase):
    def test_polygon_perimeter_edge_count_matches_verified_length(self):
        sol = solution(24, "24 厘米", {"perimeter": 24, "rect_length": 8, "side_length": 4})
        sol["finalAnswer"]["unit"] = "厘米"
        config = {"sideLengthLabel": "$sol.entities.side_length",
                  "outerEdgeCount": "$sol.entities.rect_length"}
        artifact = {"sceneArtifact": {"sceneTree": {"primitiveId": "number_line_shape_2d",
            "subMode": "polygon_merge", "primitiveConfig": config}}}
        self.assertEqual(check_g2(sol, artifact)["errorCode"], "INCONSISTENT_PRIMITIVE_QUANTITY")
        sol["entities"]["outer_edges"] = 6
        config["outerEdgeCount"] = "$sol.entities.outer_edges"
        self.assertEqual(check_g2(sol, artifact)["status"], "PASS")

    def test_queue_segments_must_sum_to_verified_whole(self):
        sol = solution(10, "10 人", {"front_rank": 6, "total_children": 10,
                                      "front_exclusive": 5, "self_count": 1, "back_exclusive": 4})
        sol["finalAnswer"]["unit"] = "人"
        config = {"mode": "queue_group", "segments": [{"count": "$sol.entities.front_rank"}]}
        artifact = {"sceneArtifact": {"sceneTree": {"primitiveId": "object_cluster",
            "subMode": "queue_group", "primitiveConfig": config}}}
        self.assertEqual(check_g2(sol, artifact)["errorCode"], "ENTITY_COUNT_MISMATCH")
        config["segments"] = [{"count": "$sol.entities.front_exclusive"},
                               {"count": "$sol.entities.self_count"},
                               {"count": "$sol.entities.back_exclusive"}]
        self.assertEqual(check_g2(sol, artifact)["status"], "PASS")

    def test_real_periodic_beads_answer_conflict(self):
        lesson = json.loads((ROOT / "public/av_lessons/unseen/u09_periodic_beads.json").read_text())
        result = check_g2(solution("蓝", "蓝色", {"target_color": "蓝"}), lesson)
        self.assertEqual(result["status"], "REJECT")
        self.assertEqual(result["errorCode"], "MATH_ANSWER_MISMATCH")
        self.assertIn("绿色", str(result))

    def test_real_queue_twelve_circles(self):
        lesson = json.loads((ROOT / "public/av_lessons/unseen/u10_queue_overlap.json").read_text())
        true_solution = solution()
        true_solution["finalAnswer"]["displayText"] = "10 人"
        true_solution["finalAnswer"]["unit"] = "人"
        result = check_g2(true_solution, lesson)
        self.assertEqual(result["errorCode"], "BOUND_ENTITY_COUNT_MISMATCH", result)
        self.assertEqual(result["actual"], 12)

    def test_unequal_fraction(self):
        result = check_g2(solution(), {"sceneArtifact": {"sceneTree": {"fraction": "1/3", "partSizes": [1, 2, 1]}}})
        self.assertEqual(result["errorCode"], "UNEQUAL_FRACTION_PARTS")

    def test_unit_mismatch(self):
        result = check_g2(solution(), {"sceneArtifact": {"sceneTree": {"operation": "add", "operands": [{"value": 2, "unit": "m"}, {"value": 30, "unit": "cm"}], "result": 32}}})
        self.assertEqual(result["errorCode"], "UNIT_MISMATCH_UNCONVERTED")

    def test_invalid_mirror(self):
        scene = {"sourcePoint": {"x": 2, "y": 3}, "reflectedPoint": {"x": 4, "y": 3}, "axis": {"orientation": "vertical", "value": 4}}
        self.assertEqual(check_g2(solution(), {"sceneArtifact": {"sceneTree": scene}})["errorCode"], "MIRROR_REFLECTION_INVALID")

    def test_negative_quantity(self):
        self.assertEqual(check_g2(solution(), {"sceneArtifact": {"sceneTree": {"quantity": -3}}})["errorCode"], "NEGATIVE_DOMAIN_VIOLATION")

    def test_missing_condition_and_forged_self_check(self):
        self.assertEqual(check_g2(solution(status="uncertain"), {"answer": "10 个", "mathCheck": True})["errorCode"], "UNCERTAIN_SOLUTION")
        self.assertEqual(check_g2(solution(), {"answer": "11 个", "mathCheck": True})["errorCode"], "MATH_ANSWER_MISMATCH")

    def test_wrong_arithmetic_and_legal_binding(self):
        self.assertEqual(check_g2(solution(), {"narration": "22 - 16 ÷ 2 = 3"})["errorCode"], "MATH_EQUATION_INVALID")
        self.assertEqual(check_g2(solution(), {"narration": "所以答案是 11 个"})["errorCode"], "MATH_ANSWER_MISMATCH")
        good = {"answer": "10 个", "mathCheck": True, "sceneArtifact": {"dataBindings": {"queue": "$sol.entities.total_people"},
                "sceneTree": {"semanticRole": "queue", "count": "$sol.entities.total_people"}}}
        self.assertEqual(check_g2(solution(), good)["status"], "PASS")


def circles_html(count):
    return ("<svg id='app'></svg><script>const ns='http://www.w3.org/2000/svg';const kids=[];"
            "for(let i=0;i<" + str(count) + ";i++){kids.push({x:i*50});}"
            "kids.forEach(k=>{const c=document.createElementNS(ns,'circle');});</script>")


class G2HardeningTests(unittest.TestCase):
    """#7 P2-4/P2-5/P2-6/P3 复现用例：去过拟合、单位换算真核验、全程 fail-closed。"""

    # ---- 通用计数对齐（不依赖 total_people）
    def test_renamed_entities_still_block_real_twelve_circles(self):
        lesson = json.loads((ROOT / "public/av_lessons/unseen/u10_queue_overlap.json").read_text())
        for name in ("total", "crowd", "total_people", "totalPeople", "headcount_total", "num_kids", "人数"):
            sol = solution("10", "10 个", {name: 10})
            result = check_g2(sol, lesson)
            with self.subTest(entity=name):
                self.assertEqual(result["errorCode"], "BOUND_ENTITY_COUNT_MISMATCH", result)
                self.assertEqual(result["actual"], 12)

    def test_single_unrelated_entity_name_blocks_circle_html(self):
        result = check_g2(solution("10", "10 个", {"answer_value": 10}), {"answer": "10 个", "htmlCode": circles_html(12)})
        self.assertEqual(result["errorCode"], "BOUND_ENTITY_COUNT_MISMATCH")
        self.assertEqual(check_g2(solution("10", "10 个", {"answer_value": 10}), {"answer": "10 个", "htmlCode": circles_html(10)})["status"], "PASS")

    def test_explicit_scene_count_conflicts_with_renamed_entities(self):
        for name in ("total", "crowd"):
            for scene in ({"semanticRole": "queue", "count": 12}, {"semanticRole": "people", "total": 12},
                          {"semanticRole": "persons", "count": "12"}):
                art = {"answer": "10 个", "sceneArtifact": {"sceneTree": {"children": [scene]}}}
                with self.subTest(entity=name, scene=scene):
                    result = check_g2(solution("10", "10 个", {name: 10}), art)
                    self.assertEqual(result["errorCode"], "BOUND_ENTITY_COUNT_MISMATCH", result)
                ok = dict(scene)
                ok[next(k for k in ("count", "total") if k in scene)] = 10
                art = {"answer": "10 个", "sceneArtifact": {"sceneTree": ok}}
                self.assertEqual(check_g2(solution("10", "10 个", {name: 10}), art)["status"], "PASS")

    def test_binding_key_alignment_and_repeated_children(self):
        art = {"answer": "10 个", "sceneArtifact": {"dataBindings": {"row": "$sol.entities.kids_total"},
               "sceneTree": {"bindingKey": "row", "count": 11}}}
        self.assertEqual(check_g2(solution("10", "10 个", {"kids_total": 10}), art)["errorCode"], "BOUND_ENTITY_COUNT_MISMATCH")
        kids = [{"type": "circle"} for _ in range(12)]
        art = {"answer": "10 个", "sceneArtifact": {"sceneTree": {"semanticRole": "queue", "children": kids}}}
        self.assertEqual(check_g2(solution("10", "10 个", {"crowd": 10}), art)["errorCode"], "BOUND_ENTITY_COUNT_MISMATCH")
        art["sceneArtifact"]["sceneTree"]["children"] = kids[:10]
        self.assertEqual(check_g2(solution("10", "10 个", {"crowd": 10}), art)["status"], "PASS")

    def test_non_numeric_count_entity_rejects_without_crash(self):
        art = {"answer": "10 个", "sceneArtifact": {"sceneTree": {"semanticRole": "queue", "count": 10}}}
        for bad in ("很多", "", None, [1], {"a": 1}, True):
            with self.subTest(value=bad):
                result = check_g2(solution("10", "10 个", {"total_people": bad}), art)
                self.assertEqual(result["status"], "REJECT", result)

    # ---- NFKC 全角
    def test_fullwidth_wrong_equation_is_blocked(self):
        for text in ("３×４＝13", "３ × ４ ＝ 13", "3×4＝13", "３×4=13", "１２÷３＝５", "６＋５－１＝１１"):
            with self.subTest(text=text):
                self.assertEqual(check_g2(solution(), {"narration": text})["errorCode"], "MATH_EQUATION_INVALID")
        self.assertEqual(check_g2(solution(), {"narration": "３×４＝１２，６＋５－１＝１０"})["status"], "PASS")

    def test_fraction_equation_result_is_not_truncated(self):
        self.assertEqual([(m["lhs"], m["rhs"]) for m in _equality_matches("3/8 = 3/8")],
                         [("3/8", "3/8")])
        matches = [(m["lhs"], m["rhs"]) for m in _equality_matches("1 - 3/8 - 2/8 = 3/8")]
        self.assertEqual(matches, [("1 - 3/8 - 2/8", "3/8")])
        self.assertEqual(check_g2(solution("3/8", "3/8"),
                                  {"narration": "1 - 3/8 - 2/8 = 3/8"})["status"], "PASS")
        self.assertEqual(check_g2(solution("3/8", "3/8"),
                                  {"narration": "用整体1 - 3/8 - 2/8 = 3/8"})["status"], "PASS")
        self.assertEqual(check_g2(solution("3/8", "3/8"),
                                  {"narration": "加法验算：3/8 + 3/8 + 2/8 = 8/8 = 1"})["status"], "PASS")
        self.assertEqual(check_g2(solution("3/8", "3/8"),
                                  {"narration": "1 - 3/8 - 2/8 = 2/8"})["errorCode"],
                         "MATH_EQUATION_INVALID")

    def test_arithmetic_equality_chains_check_every_adjacent_pair(self):
        chain = "60 × 3 + 40 × 3 = 180 + 120 = 300"
        pairs = [(m["lhs"], m["rhs"]) for m in _equality_matches(chain)]
        self.assertEqual(pairs, [("60 × 3 + 40 × 3", "180 + 120"), ("180 + 120", "300")])
        self.assertEqual(check_g2(solution(), {"narration": chain})["status"], "PASS")
        for wrong in ("60 × 3 + 40 × 3 = 180 + 100 = 300",
                      "60 × 3 + 40 × 3 = 180 + 120 = 301",
                      "60 × 3 + 40 × 3 = 180"):
            with self.subTest(equation=wrong):
                self.assertEqual(check_g2(solution(), {"narration": wrong})["errorCode"],
                                 "MATH_EQUATION_INVALID")

    def test_parentheses_decimals_fractions_and_fullwidth_chain(self):
        for chain in ("(60 + 40) × 3 = 180 + 120 = 300",
                      "3/8 + 1/8 = 4/8 = 0.5",
                      "0.2 + 0.3 = 0.5 = 1/2",
                      "（60＋40）×3＝180＋120＝300"):
            with self.subTest(equation=chain):
                self.assertEqual(check_g2(solution(), {"narration": chain})["status"], "PASS")
        self.assertEqual(check_g2(solution(), {"narration": "(60 + 40) × 3 = 180 + 100 = 300"})["errorCode"],
                         "MATH_EQUATION_INVALID")

    def test_sentence_period_does_not_join_separate_equations(self):
        text = "第一步 3 + 4 = 7. 第二步 2 + 2 = 5"
        self.assertEqual([(m["lhs"], m["rhs"]) for m in _equality_matches(text)],
                         [("3 + 4", "7"), ("2 + 2", "5")])
        self.assertEqual(check_g2(solution(), {"narration": text})["errorCode"],
                         "MATH_EQUATION_INVALID")

    def test_cross_line_chain_and_incomplete_operand_are_rejected(self):
        correct = "3 + 4 = 7\n= 14/2"
        wrong = "3 + 4 = 7\n= 8"
        self.assertEqual([(m["lhs"], m["rhs"]) for m in _equality_matches(correct)],
                         [("3 + 4", "7"), ("7", "14/2")])
        self.assertEqual(check_g2(solution(), {"narration": correct})["status"], "PASS")
        self.assertEqual(check_g2(solution(), {"narration": wrong})["errorCode"],
                         "MATH_EQUATION_INVALID")
        self.assertEqual(check_g2(solution(), {"narration": "3 + 4 = 7 +"})["errorCode"],
                         "MATH_EQUATION_INVALID")
        separate = "3 + 4 = 7\n2 + 2 = 4"
        self.assertEqual([(m["lhs"], m["rhs"]) for m in _equality_matches(separate)],
                         [("3 + 4", "7"), ("2 + 2", "4")])
        self.assertEqual(check_g2(solution(), {"narration": separate})["status"], "PASS")

    def test_wrapped_chain_and_undefined_or_empty_operand(self):
        self.assertEqual(check_g2(solution(), {"narration": "((2 + 2 = 4))"})["status"], "PASS")
        for wrong in ("(2 + 2 = 5)", "1/0 = 2 = 2", "3 + 4 = 7 == 8", "3 + 4 = 7 ="):
            with self.subTest(equation=wrong):
                self.assertEqual(check_g2(solution(), {"narration": wrong})["errorCode"],
                                 "MATH_EQUATION_INVALID")

    def test_separate_parenthesized_and_negative_line_equations(self):
        for text in ("(2 + 2 = 4) (3 + 3 = 6)", "1 = 1\n-2 = -2"):
            with self.subTest(text=text):
                self.assertEqual(check_g2(solution(), {"narration": text})["status"], "PASS")
        self.assertEqual(check_g2(solution(), {"narration": "(2 + 2 = 4) (3 + 3 = 7)"})["errorCode"],
                         "MATH_EQUATION_INVALID")

    def test_parenthesis_boundary_regressions(self):
        self.assertEqual([(m["lhs"], m["rhs"]) for m in _equality_matches("(2+2=4)(3+3=6)")],
                         [("2+2", "4"), ("3+3", "6")])
        self.assertEqual(
            [(m["lhs"], m["rhs"]) for m in _equality_matches(") 60 × 3 + 40 × 3 = 180 + 120 = 300(")],
            [("60 × 3 + 40 × 3", "180 + 120"), ("180 + 120", "300")],
        )
        self.assertEqual([(m["lhs"], m["rhs"]) for m in _equality_matches("1 + (2+3)(4+5) = 46")],
                         [("1 + (2+3)(4+5)", "46")])
        for valid in ("20 ÷ 5 = 4（段）",
                      "(1) 60 × 3 + 40 × 3 = 180 + 120 = 300（米）",
                      "(2+3)\n+ (4+5) = 14 = 14",
                      "(2+2=4)(3+3=6)"):
            with self.subTest(valid=valid):
                self.assertEqual(check_g2(solution(), {"narration": valid})["status"], "PASS")
        for invalid in ("(2+2=4)(3+3=7)", "20 ÷ 5 = 6（段）", "(2 + 2 = 5)", "3 + 4 = ", "3 + 4 = 7 +"):
            with self.subTest(invalid=invalid):
                self.assertEqual(check_g2(solution(), {"narration": invalid})["errorCode"],
                                 "MATH_EQUATION_INVALID")

    def test_socratic_question_placeholder_after_equals_is_allowed(self):
        for valid in (
            "4 + 4 + 4 = ？",
            "12 ÷ 3 = ?",
            "12 ÷ 3 = 几",
            "12 ÷ 3 = 多少",
            "12 ÷ 3 = ( )",
            "12 ÷ 3 = （ ）",
        ):
            with self.subTest(valid=valid):
                self.assertEqual(check_g2(solution(), {"narration": valid})["status"], "PASS")
        for invalid in ("5 ÷ 0 = ？", "3 + 4 = ", "4 + 4 + 4 = 10"):
            with self.subTest(invalid=invalid):
                self.assertEqual(check_g2(solution(), {"narration": invalid})["errorCode"],
                                 "MATH_EQUATION_INVALID")

    def test_trailing_operator_decimal_expansion_and_latex_equations(self):
        for valid in (
            "1.11 = 1 + ？",
            "1.11 = 1 + 0.1 + 多少",
            "10 = 6 + ( )",
            "10 = 6 + （？）",
            "12 ÷ 3 = ( ? )",
            "1.11 = 1 + 十分之一 + 百分之一",
            "1.11 = 1 + 零点一 + 零点零一",
            "1.11 = 1 + 一角 + 一分",
            "$1.11 = 1 + \\frac{1}{10} + \\frac{1}{100}$",
            "1.11 = $1 + 0.1 + 0.01$",
            "$2 \\times 7 = 14$",
            "$2\\times7 = 14$",
            "$6\\div2 = 3$",
            "$2\\cdot3 = 6$",
            "3个十分之一 = 0.3",
            "1.11 = 1 + ？，3 + 4 = 7",
            "1.11 = 1 + 十分之一 + 百分之一，验证 1 + 0.1 + 0.01 = 1.11",
        ):
            with self.subTest(valid=valid):
                self.assertEqual(check_g2(solution(), {"narration": valid})["status"], "PASS")
        for invalid in (
            "3 + 4 = 7 +",
            "3 + 4 = ",
            "3 + 4 = 7 + (",
            "3 + 4 = 7 + 苹果",
            "1.11 = (1 ÷ 0) + ？",
            "10 = (6 ÷ 0) + ( )",
            "$1.11 = 1 + \\frac{2}{10} + \\frac{1}{100}$",
            "1.11 = $1 + 0.2$",
            "$2 \\times 7 = 15$",
            "$2\\times7 = 7$",
            "$2\\cdot3 = 3$",
            "$6\\div2 = 2$",
            "$6\\div0 = 0$",
            "12 ÷ 3 = ( ?",
            "3 + 4 = 7 + ( ?",
            "3 + 4 = 7 + ((?)",
            "3 + 4 = 7 + ( 十分之一",
            "10 = 6 + ( ? ))",
            "1 + 1 = 2 + ？ = 999",
            "10 = 6 + (？) = 99",
            "10 = 6 + 多少 = 99",
            "10 = 6 + 十分之一 = 99",
        ):
            with self.subTest(invalid=invalid):
                self.assertEqual(check_g2(solution(), {"narration": invalid})["errorCode"],
                                 "MATH_EQUATION_INVALID")

    def test_formula_and_interaction_text_are_math_checked(self):
        formula = {"sceneArtifact": {"sceneTree": {"formulas": [
            {"prefix": "计算：", "tokens": [{"text": "$sol.entities.total_people"}, {"text": " + 2 = 13"}]},
        ]}}}
        self.assertEqual(check_g2(solution(), formula)["errorCode"], "MATH_EQUATION_INVALID")
        formula["sceneArtifact"]["sceneTree"]["formulas"][0]["tokens"][1]["text"] = " + 1 = 11"
        formula["sceneArtifact"]["sceneTree"]["formulas"][0]["tokens"][0]["text"] = "10"
        self.assertEqual(check_g2(solution(), formula)["status"], "PASS")
        interaction = {"sceneArtifact": {"sceneTree": {"interactionGates": [
            {"prompt": "所以答案是", "options": ["12", "10"], "correctOptionIndex": 0},
        ]}}}
        self.assertEqual(check_g2(solution(), interaction)["errorCode"], "MATH_ANSWER_MISMATCH")

    def test_interval_node_count_is_checked_against_total_entity(self):
        artifact = {"sceneArtifact": {"sceneTree": {
            "primitiveId": "interval_boundary_ruler", "subMode": "both_ends",
            "primitiveConfig": {"intervalCount": "$sol.entities.interval_count"},
        }}}
        sol = solution("10", "10 个", {"total_people": 10, "interval_count": 10})
        self.assertEqual(check_g2(sol, artifact)["errorCode"], "ENTITY_COUNT_MISMATCH")
        sol["entities"]["interval_count"] = 9
        self.assertEqual(check_g2(sol, artifact)["status"], "PASS")

    def test_color_cycle_enumeration_is_not_answer_mismatch(self):
        blue = solution("蓝", "蓝", {"target_color": "蓝"})
        self.assertEqual(check_g2(blue, {"narration": "第1颗是红，第2颗是黄，第3颗是蓝"})["status"], "PASS")
        self.assertEqual(check_g2(blue, {"narration": "所以答案是红"})["errorCode"], "MATH_ANSWER_MISMATCH")

    def test_division_remainder_allows_quotient_unit(self):
        self.assertEqual(check_g2(solution(), {"narration": "19 ÷ 4 = 4 组 …… 3 颗"})["status"], "PASS")
        self.assertEqual(check_g2(solution(), {"narration": "19 ÷ 4 = 4 组 …… 2 颗"})["errorCode"],
                         "MATH_EQUATION_INVALID")

    def test_fullwidth_answer_statements(self):
        self.assertEqual(check_g2(solution(), {"narration": "所以答案是 １１ 个"})["errorCode"], "MATH_ANSWER_MISMATCH")
        self.assertEqual(check_g2(solution(), {"answer": "１１个"})["errorCode"], "MATH_ANSWER_MISMATCH")
        self.assertEqual(check_g2(solution(), {"answer": "１０个"})["status"], "PASS")

    def test_answer_phrase_inside_equation_is_not_false_positive(self):
        self.assertEqual(check_g2(solution(), {"narration": "所以 6 + 5 - 1 = 10"})["status"], "PASS")

    def test_real_beads_still_blocked_after_normalization(self):
        lesson = json.loads((ROOT / "public/av_lessons/unseen/u09_periodic_beads.json").read_text())
        self.assertEqual(check_g2(solution("蓝", "蓝色", {"target_color": "蓝"}), lesson)["errorCode"], "MATH_ANSWER_MISMATCH")

    # ---- 等分数组
    def test_unequal_parts_in_every_array_key(self):
        for key in ("partSizes", "partitionSizes", "parts", "segments", "widths", "angles", "equalParts", "sectors"):
            with self.subTest(key=key):
                tree = {"fraction": "1/3", key: [1, 2, 1]}
                self.assertEqual(check_g2(solution(), {"sceneArtifact": {"sceneTree": tree}})["errorCode"], "UNEQUAL_FRACTION_PARTS")
        tree = {"type": "fraction_bar", "widths": [{"width": 10}, {"width": 20}, {"width": 10}]}
        self.assertEqual(check_g2(solution(), {"sceneArtifact": {"sceneTree": {"bar": tree}}})["errorCode"], "UNEQUAL_FRACTION_PARTS")
        self.assertEqual(check_g2(solution(), {"sceneArtifact": {"sceneTree": {"fraction": "1/3", "parts": ["a", "b"]}}})["errorCode"], "UNEQUAL_FRACTION_PARTS")
        self.assertEqual(check_g2(solution(), {"sceneArtifact": {"sceneTree": {"equalParts": "false"}}})["errorCode"], "UNEQUAL_FRACTION_PARTS")

    def test_equal_parts_and_unrelated_arrays_pass(self):
        ok = {"fraction": "1/3", "parts": [10, 10, 10], "angles": [120.0, 120, "120"], "widths": ["1/3", "1/3", "1/3"]}
        self.assertEqual(check_g2(solution(), {"sceneArtifact": {"sceneTree": ok}})["status"], "PASS")
        triangle = {"shape": "triangle", "angles": [30, 60, 90]}
        self.assertEqual(check_g2(solution(), {"sceneArtifact": {"sceneTree": triangle}})["status"], "PASS")

    # ---- 单位换算真核验
    def add_node(self, a, b, **extra):
        node = {"operation": "add", "operands": [a, b]}
        node.update(extra)
        return {"sceneArtifact": {"sceneTree": node}}

    def test_unconverted_units_blocked_even_with_unit_scale_one(self):
        cases = [({"value": 2, "unit": "m", "unit_scale": 1}, {"value": 30, "unit": "cm", "unit_scale": 1}),
                 ({"value": 2, "unit": "米", "unit_scale": 1}, {"value": 30, "unit": "厘米", "unit_scale": 1}),
                 ({"value": 2, "unit": "kg", "unit_scale": 1}, {"value": 30, "unit": "g", "unit_scale": 1}),
                 ({"value": 2, "unit": "元", "unit_scale": 1}, {"value": 3, "unit": "角", "unit_scale": 1}),
                 ({"value": 2, "unit": "m", "unit_scale": 100}, {"value": 30, "unit": "cm", "unit_scale": 1}),
                 ({"value": 2, "unit": "m"}, {"value": 30, "unit": "kg"}),
                 ({"value": 2, "unit": "foo", "unit_scale": 1}, {"value": 30, "unit": "bar", "unit_scale": 1})]
        for a, b in cases:
            with self.subTest(a=a, b=b):
                self.assertEqual(check_g2(solution(), self.add_node(a, b))["errorCode"], "UNIT_MISMATCH_UNCONVERTED")
                self.assertEqual(check_g2(solution(), self.add_node(a, b, conversionApplied=True))["errorCode"], "UNIT_MISMATCH_UNCONVERTED")

    def test_verified_conversion_and_same_units_pass(self):
        a = {"value": 2, "unit": "m", "convertedValue": 200, "convertedUnit": "cm"}
        b = {"value": 30, "unit": "cm", "convertedValue": 30, "convertedUnit": "厘米"}
        self.assertEqual(check_g2(solution(), self.add_node(a, b))["status"], "PASS")
        forged = dict(a, convertedValue=2)
        self.assertEqual(check_g2(solution(), self.add_node(forged, b))["errorCode"], "UNIT_MISMATCH_UNCONVERTED")
        same = ({"value": 2, "unit": "m"}, {"value": 3, "unit": "米"})
        self.assertEqual(check_g2(solution(), self.add_node(*same))["status"], "PASS")
        self.assertEqual(check_g2(solution(), self.add_node({"value": 2, "unit": "个"}, {"value": 3, "unit": "人"}))["status"], "PASS")

    def test_answer_unit_conversion_is_table_based(self):
        sol = {"status": "verified", "finalAnswer": {"value": "2", "displayText": "2 m", "unit": "m"},
               "entities": {"length": 2}, "solutionHash": "a" * 64}
        self.assertEqual(check_g2(sol, {"answer": "200 cm"})["status"], "PASS")
        self.assertEqual(check_g2(sol, {"answer": "2 cm"})["errorCode"], "MATH_ANSWER_MISMATCH")
        self.assertEqual(check_g2(sol, {"narration": "所以答案是 200 厘米"})["status"], "PASS")
        self.assertEqual(check_g2(sol, {"narration": "所以答案是 2 厘米"})["errorCode"], "MATH_ANSWER_MISMATCH")

    # ---- 全程 fail-closed
    def test_empty_artifacts_rejected(self):
        for artifact in ({}, {"sceneArtifact": {}}, {"mathCheck": True}, {"answer": None}, {"htmlCode": "  "}):
            with self.subTest(artifact=artifact):
                result = check_g2(solution(), artifact)
                self.assertEqual((result["status"], result["errorCode"]), ("REJECT", "EMPTY_ARTIFACT"))

    def test_division_by_zero_narration_rejects(self):
        for text in ("答案是 1/0", "所以结果为 １／０", "一共 5/0 个"):
            with self.subTest(text=text):
                self.assertEqual(check_g2(solution(), {"narration": text})["status"], "REJECT")
        self.assertEqual(check_g2(solution(), {"narration": "5 ÷ 0 = 3"})["errorCode"],
                         "MATH_EQUATION_INVALID")

    def test_malformed_inputs_never_raise(self):
        art = {"answer": "10 个"}
        malformed = [
            None, [], "x", 5,
            {"status": "verified", "finalAnswer": None, "entities": {}},
            {"status": "verified", "finalAnswer": "10", "entities": {}},
            {"status": "verified", "finalAnswer": {"value": "10", "displayText": "10 个", "unit": "个"}, "entities": [1]},
            {"status": "verified", "finalAnswer": {"value": [1], "displayText": None, "unit": 5}, "entities": {}},
            {"status": "verified", "finalAnswer": {"value": "1/0", "displayText": "1/0", "unit": "个"}, "entities": {"total_people": "1/0"}},
        ]
        for sol in malformed:
            with self.subTest(sol=sol):
                self.assertIn(check_g2(sol, art)["status"], ("REJECT", "PASS"))
        for bad_art in (None, [], "a", 3):
            self.assertEqual(check_g2(solution(), bad_art)["status"], "REJECT")

    def test_deep_scene_and_weird_scene_values_do_not_crash(self):
        deep = {}
        node = deep
        for _ in range(5000):
            node["next"] = {}
            node = node["next"]
        self.assertIn(check_g2(solution(), {"answer": "10 个", "sceneArtifact": {"sceneTree": deep}})["status"], ("PASS", "REJECT"))
        weird = {"answer": "10 个", "sceneArtifact": {"dataBindings": [1], "sceneTree": {"count": float("nan")}}}
        self.assertEqual(check_g2(solution(), weird)["status"], "REJECT")
        for tree in ({"count": "abc", "semanticRole": "queue"}, {"operation": "add", "operands": [1, None, "x"]},
                     {"sourcePoint": 1, "reflectedPoint": 2, "axis": 3}, {"parts": 5, "fraction": "1/3"}):
            art = {"answer": "10 个", "sceneArtifact": {"sceneTree": tree}}
            self.assertIn(check_g2(solution(), art)["status"], ("PASS", "REJECT"))

    def test_intermediate_total_in_fraction_problem_does_not_false_reject(self):
        sol = {
            "status": "verified",
            "finalAnswer": {"value": "3/10", "displayText": "3/10", "unit": ""},
            "entities": {"total_slices": 10, "ming_slices": 4, "hong_slices": 3, "eaten": 7, "remain": 3},
            "steps": [{"expression": "4 + 3", "result": 7}, {"expression": "10 - 7", "result": 3}, {"expression": "3 / 10", "result": "3/10"}],
            "solutionHash": "a" * 64,
        }
        good = {"narration": "大披萨总共10块，两人一共7块，剩余 10 - 7 = 3 块，占 3/10"}
        self.assertEqual(check_g2(sol, good)["status"], "PASS")
        self.assertEqual(check_g2(sol, {"narration": "所以答案是 10 块，占 3/10"})["errorCode"], "MATH_ANSWER_MISMATCH")
        self.assertEqual(check_g2(sol, {"narration": "总共 9 块，占 3/10"})["errorCode"], "MATH_ANSWER_MISMATCH")
        self.assertEqual(check_g2(sol, {"narration": "大披萨总共10块"})["errorCode"], "MATH_ANSWER_MISMATCH")
