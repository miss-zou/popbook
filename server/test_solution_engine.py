from __future__ import annotations

import copy
import os
import unittest
from fractions import Fraction

from server.btp_schema import DEFINITIONS, _check_shape
from server.solution_engine import solve_problem
from server.solution_engine.rational_solver import _affine, evaluate


def fixture(equations=None, variables=None, lets=None, answer="x", entities=None, invariants=None, unit=""):
    return {"variables": variables if variables is not None else [{"name": "x", "integer": True, "min_value": 0}],
            "equations": equations if equations is not None else [{"lhs": "x", "rhs": "5"}],
            "let_bindings": lets or {}, "answer": {"expression": answer, "unit": unit},
            "entity_bindings": entities or {"result": answer},
            "invariants": invariants if invariants is not None else ["x == 5"],
            "knownConditions": ["根据题干给定条件列式"], "coreQuestion": "求目标量", "unitReminder": unit}


def caller(a, b=None):
    return lambda path, prompt, problem: copy.deepcopy(a if path == "A" else (b or a))


class SolutionEngineTests(unittest.TestCase):
    def assert_verified(self, ir, expected):
        result = solve_problem("题干", caller(ir))
        self.assertEqual(result["status"], "verified", result)
        self.assertEqual(result["finalAnswer"]["value"], expected)
        self.assertIsNone(_check_shape(result, DEFINITIONS["VerifiedSolution"], "$.verifiedSolution"))
        self.assertNotIn(result["finalAnswer"]["displayText"], str(result["stage0Warmup"]))
        return result

    def test_sum_difference_exact_gauss(self):
        ir = fixture([{"lhs": "x+y", "rhs": "20"}, {"lhs": "x-y", "rhs": "4"}],
                     [{"name": "x", "integer": True, "min_value": 0}, {"name": "y", "integer": True, "min_value": 0}],
                     answer="x", entities={"larger": "x", "smaller": "y"}, invariants=["x+y==20", "x-y==4"])
        self.assertEqual(self.assert_verified(ir, 12)["entities"]["smaller"], 8)

    def test_fraction_application(self):
        ir = fixture(variables=[], equations=[], lets={"remaining": "Fraction(8-3-2,8)"},
                     answer="remaining", entities={"remaining_fraction": "remaining"}, invariants=["remaining == Fraction(3,8)"])
        self.assertEqual(self.assert_verified(ir, "3/8")["finalAnswer"]["exactFraction"], "3/8")

    def test_periodic_sequence(self):
        ir = fixture(variables=[], equations=[], lets={"bead": "seq_at(('红','黄','蓝','绿'), 19)"},
                     answer="bead", entities={"target_color": "bead"}, invariants=["bead == '蓝'"])
        self.assertEqual(self.assert_verified(ir, "蓝")["entities"]["target_color"], "蓝")

    def test_queue_overlap(self):
        ir = fixture([{"lhs": "x", "rhs": "6+5-1"}], answer="x", entities={"total_people": "x"}, invariants=["x == 6+5-1"], unit="人")
        self.assertEqual(self.assert_verified(ir, 10)["entities"]["total_people"], 10)

    def test_fold_and_cut_arithmetic(self):
        ir = fixture(variables=[], equations=[], lets={"pieces": "2*3+1"}, answer="pieces",
                     invariants=["pieces==7"])
        self.assert_verified(ir, 7)

    def test_two_unknown_animal_counts(self):
        ir = fixture([{"lhs": "a+b", "rhs": "8"}, {"lhs": "2*a+4*b", "rhs": "26"}],
                     [{"name": "a", "integer": True, "min_value": 0}, {"name": "b", "integer": True, "min_value": 0}],
                     answer="b", entities={"chicken_count": "a", "rabbit_count": "b"}, invariants=["a+b==8", "2*a+4*b==26"])
        self.assert_verified(ir, 5)

    def test_unit_conversion(self):
        ir = fixture(variables=[], equations=[], lets={"centimeters": "2*100+30"}, answer="centimeters",
                     invariants=["centimeters==230"], unit="cm")
        self.assert_verified(ir, 230)

    def test_cross_path_canonical_units(self):
        meters = fixture(variables=[], equations=[], lets={"length": "Fraction(2,1)"}, answer="length", invariants=["length==2"], unit="m")
        centimeters = fixture(variables=[], equations=[], lets={"length": "200"}, answer="length", invariants=["length==200"], unit="cm")
        meters["entity_bindings"] = {}
        centimeters["entity_bindings"] = {}
        meters["answer"]["unit_scale"] = 100
        centimeters["answer"]["unit_scale"] = 1
        self.assertEqual(solve_problem("题", caller(meters, centimeters))["status"], "verified")

    def test_hash_is_deterministic(self):
        first = solve_problem("题", caller(fixture()))
        second = solve_problem("题", caller(fixture()))
        self.assertEqual(first["solutionHash"], second["solutionHash"])

    def test_divmod_gcd_lcm_abs_min_max(self):
        self.assertEqual(evaluate("divmod(19,4)[1]", {}), Fraction(3))
        self.assertEqual(evaluate("mod(19,4)+gcd(6,4)+lcm(2,3)+abs(-2)+min(3,4)+max(1,2)", {}), 18)
        with self.assertRaises(ValueError): evaluate("__import__('os')", {})

    def test_conflict(self):
        self.assertEqual(solve_problem("题", caller(fixture(), fixture(equations=[{"lhs": "x", "rhs": "6"}], invariants=["x==6"])))["status"], "uncertain")

    def test_underdetermined_missing_and_negative(self):
        self.assertEqual(solve_problem("题", caller(fixture(equations=[{"lhs": "x+y", "rhs": "5"}], variables=[{"name": "x"}, {"name": "y"}], invariants=["x+y==5"])))["status"], "uncertain")
        self.assertEqual(solve_problem("题", caller(fixture(equations=[])))["status"], "uncertain")
        self.assertEqual(solve_problem("题", caller(fixture(equations=[{"lhs": "x", "rhs": "-3"}], invariants=["x==-3"])))["status"], "uncertain")

    def test_reverse_substitution_and_integer_domain(self):
        self.assertEqual(solve_problem("题", caller(fixture(invariants=["x==6"])))["status"], "uncertain")
        self.assertEqual(solve_problem("题", caller(fixture(equations=[{"lhs": "2*x", "rhs": "1"}], invariants=["2*x==1"])))["status"], "uncertain")

    def test_warmup_redaction(self):
        ir = fixture()
        ir["knownConditions"] = ["答案为 5 人", "观察已知条件"]
        ir["coreQuestion"] = "5 人是多少"
        self.assert_verified(ir, 5)

    def test_two_phase_let_bindings(self):
        ir = fixture(
            variables=[{"name": "x", "integer": True, "min_value": 0}],
            equations=[{"lhs": "x + base", "rhs": "15"}],
            lets={"derived_double": "derived + 2", "derived": "x * 2", "base": "5"},
            answer="derived_double",
            entities={"x_val": "x", "derived_double": "derived_double"},
            invariants=["x == 10", "derived_double == 22"],
        )
        res = self.assert_verified(ir, 22)
        self.assertEqual(res["entities"]["x_val"], 10)

    def test_entity_same_key_uses_path_a_and_disjoint_merge(self):
        ir_a = fixture(
            [{"lhs": "x+y", "rhs": "20"}, {"lhs": "x-y", "rhs": "4"}],
            [{"name": "x", "integer": True, "min_value": 0}, {"name": "y", "integer": True, "min_value": 0}],
            answer="x",
            entities={"shared": "x", "only_a": "y"},
            invariants=["x+y==20", "x-y==4"],
        )
        ir_b_same_key_diff_val = fixture(
            [{"lhs": "x+y", "rhs": "20"}, {"lhs": "x-y", "rhs": "4"}],
            [{"name": "x", "integer": True, "min_value": 0}, {"name": "y", "integer": True, "min_value": 0}],
            answer="x",
            entities={"shared": "y", "only_b": "x"},
            invariants=["x+y==20", "x-y==4"],
        )
        merged_conflict = solve_problem("题", caller(ir_a, ir_b_same_key_diff_val))
        self.assertEqual(merged_conflict["status"], "verified")
        self.assertEqual(merged_conflict["entities"]["shared"], 12)
        self.assertEqual(merged_conflict["entities"]["only_b"], 12)

        ir_b_disjoint = fixture(
            [{"lhs": "x+y", "rhs": "20"}, {"lhs": "x-y", "rhs": "4"}],
            [{"name": "x", "integer": True, "min_value": 0}, {"name": "y", "integer": True, "min_value": 0}],
            answer="x",
            entities={"shared": "x", "only_b": "x+y"},
            invariants=["x+y==20", "x-y==4"],
        )
        merged = solve_problem("题", caller(ir_a, ir_b_disjoint))
        self.assertEqual(merged["status"], "verified")
        self.assertEqual(merged["entities"], {"shared": 12, "only_a": 8, "only_b": 20, "x": 12, "y": 8})

    def test_verified_constants_and_let_bindings_are_exposed_as_entities(self):
        ir = fixture(
            variables=[], equations=[], lets={"base": "6", "twice": "2*base"},
            answer="twice", invariants=["twice == 2*base"],
        )
        ir["entity_bindings"] = {}
        result = self.assert_verified(ir, 12)
        self.assertEqual(result["entities"], {"base": 6, "twice": 12})

    def test_affine_equation_expands_post_variable_bindings(self):
        ir = fixture(
            [{"lhs": "x + offset", "rhs": "10"}],
            [{"name": "x", "integer": True, "min_value": 0}],
            lets={"derived": "x*2", "offset": "derived+1"},
            answer="x", entities={"result": "x"}, invariants=["x == 3", "offset == 7"],
        )
        result = self.assert_verified(ir, 3)
        self.assertEqual(result["entities"]["offset"], 7)

    def test_bare_cjk_entity_text_is_normalized_to_string_literal(self):
        ir = fixture(variables=[], equations=[], lets={"color": "'蓝'"},
                     answer="color", entities={"target_color": "蓝", "cycle_text": "红，黄，蓝，绿"},
                     invariants=["color == '蓝'"])
        result = self.assert_verified(ir, "蓝")
        self.assertEqual(result["entities"]["target_color"], "蓝")
        self.assertEqual(result["entities"]["cycle_text"], "红，黄，蓝，绿")

    def test_dual_question_core_entity_conflict_and_complete_display(self):
        base = fixture(
            [{"lhs": "x+y", "rhs": "24"}, {"lhs": "x-y", "rhs": "6"}],
            [{"name": "x", "integer": True, "min_value": 0}, {"name": "y", "integer": True, "min_value": 0}],
            answer="x", entities={"brother": "x", "sister": "y"},
            invariants=["x+y==24", "x-y==6"], unit="颗",
        )
        base["answer_entities"] = ["brother", "sister"]
        base["answer_labels"] = {"brother": "哥哥", "sister": "妹妹"}
        result = self.assert_verified(base, 15)
        self.assertEqual(result["finalAnswer"]["displayText"], "哥哥15 颗，妹妹9 颗")
        conflict = copy.deepcopy(base)
        conflict["entity_bindings"]["sister"] = "8"
        self.assertEqual(solve_problem("题", caller(base, conflict))["status"], "uncertain")

    def test_invariants_require_at_least_one_equality(self):
        ir = fixture(invariants=["x >= 5"])
        self.assertEqual(solve_problem("题", caller(ir))["status"], "uncertain")

    def test_unknown_denominator_binding_is_recursively_linearized(self):
        ir = fixture(
            [{"lhs": "10/denominator", "rhs": "5"}],
            [{"name": "x", "integer": True, "min_value": 0}],
            lets={"denominator": "x-2"}, answer="x", invariants=["x == 4"],
        )
        self.assertEqual(self.assert_verified(ir, 4)["entities"]["denominator"], 2)

    def test_entity_binding_cannot_contradict_solved_binding(self):
        ir = fixture(answer="x", entities={"x": "6"}, invariants=["x == 5"])
        self.assertEqual(solve_problem("题", caller(ir))["status"], "uncertain")

    def test_affine_binding_cycle_depth_and_unknown_name(self):
        with self.assertRaisesRegex(ValueError, "cyclic binding"):
            _affine("a", {}, set(), {"a": "b", "b": "a"})
        chain = {f"b{i}": f"b{i+1}" for i in range(16)}
        chain["b16"] = "1"
        with self.assertRaisesRegex(ValueError, "binding depth exceeded"):
            _affine("b0", {}, set(), chain)
        with self.assertRaisesRegex(ValueError, "unknown name: missing"):
            _affine("missing", {}, set(), {})

    def test_single_fraction_equation_with_unknown_denominator(self):
        ir = fixture(
            [{"lhs": "(20)/(x-2)", "rhs": "5"}],
            [{"name": "x", "integer": True, "min_value": 0}],
            answer="x", entities={"original": "x"}, invariants=["x == 6"],
        )
        self.assertEqual(self.assert_verified(ir, 6)["entities"]["original"], 6)

    def test_rational_equation_rejects_extraneous_zero_denominator_root(self):
        ir = fixture(
            [{"lhs": "(x-2)/(x-2)", "rhs": "0"}],
            [{"name": "x", "integer": True, "min_value": 0}],
            answer="x", invariants=["x == 2"],
        )
        self.assertEqual(solve_problem("题", caller(ir))["status"], "uncertain")

    def test_year_and_age_units_are_equivalent(self):
        years = fixture(variables=[], equations=[], lets={"years": "5"}, answer="years",
                        invariants=["years == 5"], unit="年")
        ages = fixture(variables=[], equations=[], lets={"years": "5"}, answer="years",
                       invariants=["years == 5"], unit="岁")
        self.assertEqual(solve_problem("题", caller(years, ages))["status"], "verified")

    def test_formalizer_prompt_units_and_dual_unknown_contract(self):
        from server.solution_engine.formalizer import PROMPT_A, PROMPT_B
        for prompt in (PROMPT_A, PROMPT_B):
            self.assertIn("几分之几/几倍", prompt)
            self.assertIn("answer.unit 统一填 \"年\"", prompt)
            self.assertIn("两个待求量都必须放入 entity_bindings", prompt)
            self.assertIn("禁止使用 len()", prompt)
            self.assertIn("中文文本、颜色等字符串字面量必须加双引号", prompt)


class MathEngineHardeningTests(unittest.TestCase):
    """#7 P2-1/P2-2/P2-3 复现用例：单位交叉校验、恒等空转不变量、畸形 IR fail-closed。"""

    @staticmethod
    def scalar(value, unit, scale=1, name="length"):
        ir = fixture(variables=[], equations=[], lets={name: str(value)}, answer=name,
                     invariants=[name + " == " + str(value)], unit=unit)
        ir["entity_bindings"] = {}
        ir["answer"]["unit_scale"] = scale
        return ir

    def status(self, ir_a, ir_b=None):
        return solve_problem("题", caller(ir_a, ir_b))["status"]

    # ---- P2-1
    def test_different_magnitude_units_with_unit_scale_one_are_uncertain(self):
        self.assertEqual(self.status(self.scalar(2, "米"), self.scalar(2, "厘米")), "uncertain")
        self.assertEqual(self.status(self.scalar(2, "m"), self.scalar(2, "cm")), "uncertain")
        self.assertEqual(self.status(self.scalar(5, "kg"), self.scalar(5, "g")), "uncertain")
        self.assertEqual(self.status(self.scalar(2, "元"), self.scalar(2, "角")), "uncertain")
        self.assertEqual(self.status(self.scalar(2, "h"), self.scalar(2, "min")), "uncertain")
        self.assertEqual(self.status(self.scalar(3, "m2"), self.scalar(3, "cm2")), "uncertain")

    def test_converted_units_agree_regardless_of_unit_scale_field(self):
        self.assertEqual(self.status(self.scalar(2, "米"), self.scalar(200, "厘米")), "verified")
        self.assertEqual(self.status(self.scalar(2, "km"), self.scalar(2000, "米")), "verified")
        self.assertEqual(self.status(self.scalar(3, "kg"), self.scalar(3000, "克")), "verified")
        self.assertEqual(self.status(self.scalar(2, "元", 7), self.scalar(20, "角", 9)), "verified")
        self.assertEqual(self.status(self.scalar(2, "分钟"), self.scalar(120, "秒")), "verified")
        self.assertEqual(self.status(self.scalar(1, "平方米"), self.scalar(10000, "平方厘米")), "verified")

    def test_discrete_counter_synonyms_are_compatible_but_not_physical_units(self):
        self.assertEqual(self.status(self.scalar(10, "人"), self.scalar(10, "个")), "verified")
        self.assertEqual(self.status(self.scalar(10, ""), self.scalar(10, "名")), "verified")
        self.assertEqual(self.status(self.scalar(10, "个"), self.scalar(10, "米")), "uncertain")
        self.assertEqual(self.status(self.scalar(10, ""), self.scalar(10, "厘米")), "uncertain")

    def test_unknown_units_only_match_themselves(self):
        self.assertEqual(self.status(self.scalar(5, "foo"), self.scalar(5, "bar")), "uncertain")
        self.assertEqual(self.status(self.scalar(5, "foo"), self.scalar(5, "foo")), "verified")

    def test_unit_table_matches_spec(self):
        from server.solution_engine import units
        self.assertTrue(units.same_quantity(Fraction(1), "km", Fraction(1000000), "mm"))
        self.assertTrue(units.same_quantity(Fraction(1), "t", Fraction(1000), "kg"))
        self.assertTrue(units.same_quantity(Fraction(1), "h", Fraction(3600), "s"))
        self.assertTrue(units.same_quantity(Fraction(1), "元", Fraction(10), "角"))
        self.assertTrue(units.same_quantity(Fraction(1), "块", Fraction(100), "分"))
        self.assertTrue(units.same_quantity(Fraction(1), "m2", Fraction(100), "dm2"))
        self.assertFalse(units.same_quantity(Fraction(2), "m", Fraction(2), "cm"))

    # ---- P2-2
    def trivial(self, invariants, **kwargs):
        ir = fixture(invariants=invariants, **kwargs)
        return self.status(ir)

    def test_pure_constant_invariants_rejected(self):
        self.assertEqual(self.trivial(["1 == 1"]), "uncertain")
        self.assertEqual(self.trivial(["10 == 6 + 4"]), "uncertain")
        self.assertEqual(self.trivial(["2 <= 3", "1 == 1"]), "uncertain")

    def test_reflexive_invariants_rejected(self):
        self.assertEqual(self.trivial(["x == x"]), "uncertain")
        self.assertEqual(self.trivial(["x  ==  x"]), "uncertain")
        self.assertEqual(self.trivial(["x + 1 == 1 + x"]), "uncertain")
        self.assertEqual(self.trivial(["2*x == x + x"]), "uncertain")
        self.assertEqual(self.trivial(["x >= x"]), "uncertain")
        ir = fixture(variables=[], equations=[], lets={"ans": "2*3"}, answer="ans", invariants=["ans == ans"])
        self.assertEqual(self.status(ir), "uncertain")

    def test_one_meaningful_invariant_is_enough(self):
        self.assertEqual(self.trivial(["1 == 1", "x == 5"]), "verified")
        self.assertEqual(self.trivial(["x == x", "x + 0 == 5"]), "verified")

    def test_formalizer_prompt_forbids_trivial_invariants(self):
        from server.solution_engine.formalizer import PROMPT_A, PROMPT_B
        for prompt in (PROMPT_A, PROMPT_B):
            self.assertIn("x == x", prompt)
            self.assertIn("1 == 1", prompt)

    # ---- P2-3
    def test_malformed_ir_fields_never_raise_and_are_uncertain(self):
        base = fixture()
        bad_values = {
            "variables": ["x", "oops", 3, None, [1], {"name": "x"}, [["x"]], [{"name": 1}], [{"name": "x", "integer": "yes"}],
                          [{"name": "x", "unit_scale": "米"}], [{"name": "x", "min_value": [0]}]],
            "let_bindings": ["abc", [1, 2], [{"name": "a"}], {"a": None}, {"a": [1]}, {"a": {"b": 1}}, {1: "2"}, 7],
            "entity_bindings": [["a"], "abc", {"a": None}, {"a": ["x"]}, {1: "x"}, {"__proto__": "x"}, {"constructor": "x"}],
            "equations": ["x=5", [1], [None], [{"lhs": 1}], [{"lhs": ["x"], "rhs": "5"}], {"lhs": "x", "rhs": "5"}],
            "invariants": "x == 5", "answer": None,
        }
        for field, values in bad_values.items():
            for value in (values if isinstance(values, list) and field != "invariants" and field != "answer" else [values]):
                ir = copy.deepcopy(base)
                ir[field] = value
                with self.subTest(field=field, value=value):
                    self.assertEqual(self.status(ir), "uncertain")

    def test_malformed_invariants_and_answer(self):
        for invariants in (["x == 5", 7], [None], [[ "x == 5" ]], [""], ["  "], [], {"a": "x == 5"}, 5, [True]):
            with self.subTest(invariants=invariants):
                self.assertEqual(self.status(fixture(invariants=invariants)), "uncertain")
        for answer in ([], "x", 5, {"expression": None}, {"expression": ["x"]}, {"expression": ""}, {"expression": "  "},
                       {"expression": "x", "unit": 5}, {"expression": "x", "unit": ["m"]}, {"expression": "x", "unit_scale": "米"},
                       {"expression": "x", "unit_scale": 0}, {"expression": "x == 5"}, {"expression": "(x, x)"}):
            ir = fixture()
            ir["answer"] = answer
            with self.subTest(answer=answer):
                self.assertEqual(self.status(ir), "uncertain")

    def test_string_answer_must_be_non_blank_but_color_answers_work(self):
        blank = fixture(variables=[], equations=[], lets={"c": "'  '"}, answer="c", invariants=["c == '  '"])
        self.assertEqual(self.status(blank), "uncertain")
        empty = fixture(variables=[], equations=[], lets={"c": "''"}, answer="c", invariants=["c == ''"])
        self.assertEqual(self.status(empty), "uncertain")
        color = fixture(variables=[], equations=[], lets={"bead": "seq_at(('红','黄','蓝','绿'), 19)"},
                        answer="bead", entities={"target_color": "bead"}, invariants=["bead == '蓝'"])
        result = solve_problem("题", caller(color))
        self.assertEqual((result["status"], result["finalAnswer"]["value"]), ("verified", "蓝"))

    def test_top_level_ir_shapes_and_missing_fields(self):
        for bad in ([], "ir", 5, None, [{"variables": []}]):
            self.assertEqual(solve_problem("题", lambda path, prompt, problem, b=bad: b)["status"], "uncertain")
        for field in ("knownConditions", "coreQuestion", "answer", "invariants"):
            ir = fixture()
            del ir[field]
            self.assertEqual(self.status(ir), "uncertain", field)
        for value in ("条件", 5, [], {"a": 1}):
            ir = fixture()
            ir["knownConditions"] = value
            self.assertEqual(self.status(ir), "uncertain", value)
        ir = fixture()
        ir["coreQuestion"] = ["问"]
        self.assertEqual(self.status(ir), "uncertain")

    def test_caller_exceptions_all_fail_closed(self):
        def boom(exc):
            def inner(path, prompt, problem):
                raise exc
            return inner
        for exc in (AttributeError("x"), RecursionError("deep"), MemoryError(), RuntimeError("r"), ZeroDivisionError(),
                    OverflowError(), UnicodeError("u"), LookupError("l"), AssertionError("a")):
            with self.subTest(exc=type(exc).__name__):
                result = solve_problem("题", boom(exc))
                self.assertEqual(result["status"], "uncertain")
                self.assertIsNone(_check_shape(result, DEFINITIONS["VerifiedSolution"], "$.verifiedSolution"))

    def test_deeply_nested_expressions_do_not_escape(self):
        for expression in ("-" * 900 + "1", "(" * 400 + "1" + ")" * 400, "[" * 300 + "1" + "]" * 300, "1+" * 480 + "1"):
            ir = fixture(variables=[], equations=[], lets={"a": expression}, answer="a", invariants=["a == 1"])
            with self.subTest(length=len(expression)):
                self.assertIn(self.status(ir), ("uncertain", "verified"))

    def test_uncertain_result_with_malformed_ir_keeps_verified_solution_shape(self):
        ir = fixture()
        ir["answer"] = ["x"]
        ir["equations"] = [None, {"lhs": 1}, "str"]
        result = solve_problem("题", caller(ir))
        self.assertEqual(result["status"], "uncertain")
        self.assertIsNone(_check_shape(result, DEFINITIONS["VerifiedSolution"], "$.verifiedSolution"))

    def test_v318_parallel_answer_labels_list_and_none_are_verified(self):
        ir_a = fixture(variables=[], equations=[], lets={"total_rabbits": "2"}, answer="total_rabbits",
                       entities={"total_rabbits": "total_rabbits"}, invariants=["total_rabbits == 2"], unit="只")
        ir_a["answer_entities"] = ["total_rabbits"]
        ir_a["answer_labels"] = None
        ir_b = copy.deepcopy(ir_a)
        ir_b["answer_labels"] = ["小兔只数"]
        res_single = solve_problem("草地上一共有2只小兔，数一数，有几只小兔？", caller(ir_a, ir_b))
        self.assertEqual(res_single["status"], "verified")
        self.assertEqual(res_single["finalAnswer"]["value"], 2)

        dual_a = fixture(variables=[], equations=[], lets={"shoes": "2 * 7", "poem": "2 * 7"}, answer="shoes",
                         entities={"shoes": "shoes", "poem": "poem"}, invariants=["shoes == poem"], unit="")
        dual_a["answer_entities"] = ["shoes", "poem"]
        dual_a["answer_labels"] = ["左图鞋数", "右图字数"]
        res_dual = solve_problem("2×7表示什么", caller(dual_a, copy.deepcopy(dual_a)))
        self.assertEqual(res_dual["status"], "verified")
        self.assertEqual(res_dual["finalAnswer"]["displayText"], "左图鞋数14，右图字数14")

        bad_len = copy.deepcopy(dual_a)
        bad_len["answer_labels"] = ["只有一个"]
        self.assertEqual(solve_problem("题", caller(bad_len))["status"], "uncertain")

    def test_v3111_unquoted_mixed_cjk_numeric_literal_and_concept_unit_agreement(self):
        from server.solution_engine.rational_solver import _expr_text

        self.assertEqual(_expr_text("1元1角1分", "let binding"), '"1元1角1分"')
        self.assertEqual(_expr_text("1元 + 1角 + 1分", "let binding"), '"1元 + 1角 + 1分"')
        self.assertEqual(_expr_text('seq_at(["红", "黄"], 5)', "let binding"), 'seq_at(["红", "黄"], 5)')
        self.assertEqual(_expr_text('"1元1角1分"', "let binding"), '"1元1角1分"')

        ir_a = fixture(
            variables=[],
            equations=[],
            lets={
                "yuan_part": "1",
                "jiao_part": "Fraction(1, 10)",
                "fen_part": "Fraction(1, 100)",
                "yuan_val": "yuan_part + jiao_part + fen_part",
                "meaning_text": "1元1角1分",
                "sum_text": "1元 + 1角 + 1分",
                "quoted_text": '"1元1角1分"',
                "cycle_probe": 'seq_at(["红", "黄"], 5)',
            },
            answer="yuan_val",
            entities={
                "yuan_val": "yuan_val",
                "yuan_part": "yuan_part",
                "jiao_part": "jiao_part",
                "fen_part": "fen_part",
                "meaning_text": "1元1角1分",
                "sum_text": "1元 + 1角 + 1分",
                "cycle_probe": "cycle_probe",
            },
            invariants=["yuan_val == Fraction(111, 100)"],
            unit="元",
        )
        ir_b = fixture(
            variables=[],
            equations=[],
            lets={
                "yuan_in_fen": "1 * 100 + 1 * 10 + 1",
                "meaning_text": "1元1角1分",
            },
            answer="yuan_in_fen",
            entities={
                "yuan_in_fen": "yuan_in_fen",
                "meaning_text": "meaning_text",
            },
            invariants=["yuan_in_fen == 111"],
            unit="分",
        )
        res = solve_problem("1.11元是什么意思？1.11米呢？", caller(ir_a, ir_b))
        self.assertEqual(res["status"], "verified", res)
        self.assertEqual(res["entities"]["meaning_text"], "1元1角1分")
        self.assertEqual(res["entities"]["sum_text"], "1元 + 1角 + 1分")
        self.assertEqual(res["entities"]["cycle_probe"], "红")

    def test_v3113_constant_floordiv_affine_and_count_unit_synonyms(self):
        from server.solution_engine import units
        from server.solution_engine.rational_solver import _affine

        # 1. let_bindings 含纯常量 // 与 gcd(...) 被方程引用，以及方程直接展开绑定时均返回 verified
        ir_a = fixture(
            variables=[{"name": "per_plate", "integer": True}, {"name": "factor", "integer": True}],
            equations=[
                {"lhs": "per_plate", "rhs": "division_check"},
                {"lhs": "factor", "rhs": "g"},
            ],
            lets={
                "total_cookies": "15",
                "num_plates": "3",
                "division_check": "total_cookies // num_plates",
                "g": "gcd(12, 18)",
            },
            answer="per_plate",
            entities={"per_plate": "per_plate", "factor": "factor"},
            invariants=["per_plate * num_plates == total_cookies", "factor == 6"],
            unit="块",
        )
        ir_b = fixture(
            variables=[{"name": "per_plate", "integer": True}],
            equations=[{"lhs": "per_plate", "rhs": "total_cookies // num_plates"}],
            lets={"total_cookies": "15", "num_plates": "3"},
            answer="per_plate",
            entities={"per_plate": "per_plate"},
            invariants=["per_plate * 3 == 15"],
            unit="个",
        )
        res = solve_problem("把15块饼干平均分到3个盘子里，每盘几块？", caller(ir_a, ir_b))
        self.assertEqual(res["status"], "verified", res)
        self.assertEqual(res["finalAnswer"]["value"], 5)

        # 直接验证 _affine 纯常量折叠覆盖 //、%、abs、min、max、mod、gcd、lcm、union_count 与非法/除零拒绝
        bindings = {
            "total_cookies": "15",
            "num_plates": "3",
            "division_check": "total_cookies // num_plates",
            "g": "gcd(12, 18)",
        }
        self.assertEqual(_affine("division_check", {}, {"x"}, bindings), ({}, Fraction(5)))
        self.assertEqual(_affine("g", {}, {"x"}, bindings), ({}, Fraction(6)))
        self.assertEqual(_affine("17 % 5", {}, {"x"}), ({}, Fraction(2)))
        self.assertEqual(_affine("abs(-7) + min(4, 9) + max(2, 5)", {}, {"x"}), ({}, Fraction(16)))
        self.assertEqual(_affine("mod(17, 5) + lcm(4, 6) + union_count(10, 8, 3)", {}, {"x"}), ({}, Fraction(29)))
        for bad_expr in ("x // 3", "15 // x", "15 // 0", "15 % 0", "abs(x)", "gcd(x, 6)", "lcm(0, 0)", "mod(5, 0)"):
            with self.subTest(bad_expr=bad_expr):
                with self.assertRaises(ValueError):
                    _affine(bad_expr, {}, {"x"}, bindings)

        # 2. 含未知数的 x // 3 == 5 仍严格拒绝为 uncertain
        nonlinear = fixture(
            variables=[{"name": "x", "integer": True}],
            equations=[{"lhs": "x // 3", "rhs": "5"}],
            lets={},
            answer="x",
            entities={"x": "x"},
            invariants=["x == 15"],
        )
        self.assertEqual(self.status(nonlinear), "uncertain")

        # 3. 离散计数近义量词与“块”双量纲校验
        self.assertIn(("money", 100), units.UNIT_TABLE["块"])
        self.assertIn(("count", 1), units.UNIT_TABLE["块"])
        self.assertTrue(units.same_quantity(Fraction(5), "块", Fraction(5), "个"))
        self.assertTrue(units.same_quantity(Fraction(5), "盘", Fraction(5), "块"))
        self.assertTrue(units.same_quantity(Fraction(1), "块", Fraction(100), "分"))
        self.assertFalse(units.same_quantity(Fraction(5), "块", Fraction(500), "个"))
        self.assertFalse(units.same_quantity(Fraction(5), "元", Fraction(5), "个"))

    def test_v3115_invariant_closure_error_includes_failed_expr_and_env(self):
        from server.solution_engine.rational_solver import solve_ir

        bad_ir = fixture(
            variables=[],
            equations=[],
            lets={"total_cookies": "15", "num_plates": "3", "per_plate": "15"},
            answer="per_plate",
            entities={"per_plate": "per_plate"},
            invariants=["per_plate * num_plates == total_cookies"],
            unit="块",
        )
        with self.assertRaises(ValueError) as ctx:
            solve_ir(bad_ir)
        msg = str(ctx.exception)
        self.assertIn("invariant closure failed", msg)
        self.assertIn("per_plate * num_plates == total_cookies", msg)
        self.assertIn("per_plate=15", msg)


def run_live_model_probe():
    """Explicit opt-in entry point; never part of offline unittest discovery."""
    if os.environ.get("BIVVIA_LIVE_MATH_PROBE") != "1":
        raise RuntimeError("live probe requires explicit environment opt-in")
    return solve_problem("一队从前数第六，从后数第五，共多少人？")
