from __future__ import annotations

import unittest

from server.cue_precompiler import (
    CUE_TAG_INVALID,
    DISPLAY_SUBTITLES_INVALID,
    DUPLICATE_CUE_ID,
    UNNORMALIZED_MATH_SYMBOL,
    CuePrecompileError,
    assert_cue_precompiled,
    codepoint_to_utf16_index,
    find_unnormalized_math_symbols,
    integer_to_spoken_chinese,
    normalize_marked_spoken_math,
    normalize_math_to_spoken,
    precompile_dual_track,
    precompile_marked_spoken_text,
    utf16_length,
)

# 固定向量：与 src/core/avCompiler/cuePrecompiler.test.ts 逐字相同（前后端同源对拍）。
SPEC_MARKED = (
    '小明前面有<cue id="c_front">四个人</cue>，后面有<cue id="c_back">五个人</cue>，'
    '别忘了还要<cue id="c_self">加上小明自己</cue>，一共是十个人。'
)
SPEC_CLEAN = "小明前面有四个人，后面有五个人，别忘了还要加上小明自己，一共是十个人。"
EMOJI_MARKED = '我有🍎<cue id="a">三个🍎</cue>和<cue id="b"/>🧮好'
EMOJI_CLEAN = "我有🍎三个🍎和🧮好"

NORMALIZE_VECTORS = [
    ("8×2=16", "八乘二等于十六"),
    ("10÷2=5", "十除以二等于五"),
    ("26-16=10", "二十六减十六等于十"),
    ("3/4", "四分之三"),
    ("1/2个", "二分之一个"),
    ("25%", "百分之二十五"),
    ("5cm^2", "五平方厘米"),
    ("x^2", "x的平方"),
    ("2^10", "二的十次方"),
    ("2条腿", "两条腿"),
    ("2+3", "二加三"),
    ("200个", "两百个"),
    ("3.5", "三点五"),
    ("2024年", "二零二四年"),
    ("$4 + 5 + 1 = 10$", "四加五加一等于十"),
    ("-3", "负三"),
    ("10-5-2", "十减五减二"),
    ("1002", "一千零二"),
    ("110", "一百一十"),
    ("10010", "一万零一十"),
    ("12345", "一万二千三百四十五"),
    ("20000个", "两万个"),
    ("３＋４＝７", "三加四等于七"),
    ("8个头，26条腿", "八个头，二十六条腿"),
    ("≈≠≤≥", "约等于不等于小于等于大于等于"),
]


def _codes(marked: str):
    return [i.code for i in precompile_marked_spoken_text(marked).issues]


class TestCuePrecompilerVectors(unittest.TestCase):
    def test_spec_appendix_a1_codepoint_ranges(self) -> None:
        r = precompile_marked_spoken_text(SPEC_MARKED)
        self.assertTrue(r.ok)
        self.assertEqual(r.clean_text, SPEC_CLEAN)
        self.assertEqual(
            [(c.cue_id, c.kind, c.start_codepoint, c.end_codepoint, c.text) for c in r.cues],
            [
                ("c_front", "range", 5, 8, "四个人"),
                ("c_back", "range", 12, 15, "五个人"),
                ("c_self", "range", 21, 27, "加上小明自己"),
            ],
        )

    def test_emoji_surrogate_pairs_use_codepoints(self) -> None:
        r = precompile_marked_spoken_text(EMOJI_MARKED)
        self.assertTrue(r.ok)
        self.assertEqual(r.clean_text, EMOJI_CLEAN)
        self.assertEqual(r.codepoint_length, 9)
        self.assertEqual(utf16_length(r.clean_text), 12)  # 与 TS `.length` 对拍
        self.assertEqual(
            [(c.cue_id, c.kind, c.start_codepoint, c.end_codepoint, c.text) for c in r.cues],
            [("a", "range", 3, 6, "三个🍎"), ("b", "point", 7, 7, "")],
        )
        self.assertEqual(codepoint_to_utf16_index(r.clean_text, 3), 4)
        self.assertEqual(codepoint_to_utf16_index(r.clean_text, 6), 8)
        self.assertEqual(codepoint_to_utf16_index(r.clean_text, 7), 9)

    def test_point_anchors_at_edges(self) -> None:
        r = precompile_marked_spoken_text('<cue id="head"/>你好<cue id="tail" />')
        self.assertTrue(r.ok)
        self.assertEqual([(c.cue_id, c.start_codepoint, c.end_codepoint) for c in r.cues], [("head", 0, 0), ("tail", 2, 2)])


class TestCueGate(unittest.TestCase):
    def test_cue_tag_invalid(self) -> None:
        self.assertEqual(_codes('<cue id="a">没闭合'), [CUE_TAG_INVALID])
        self.assertIn(CUE_TAG_INVALID, _codes('<cue id="a">甲<cue id="b">乙</cue></cue>'))
        self.assertIn(CUE_TAG_INVALID, _codes('<cue id="a">甲<cue id="b"/>乙</cue>'))
        self.assertEqual(_codes("甲</cue>"), [CUE_TAG_INVALID])
        self.assertEqual(_codes('<cue id="a"></cue>'), [CUE_TAG_INVALID])
        self.assertEqual(_codes('<cue id="a" foo="1"/>甲'), [CUE_TAG_INVALID])
        self.assertIn(CUE_TAG_INVALID, _codes("<cue>甲</cue>"))
        self.assertEqual(_codes('<cue id="1a"/>甲'), [CUE_TAG_INVALID])
        self.assertEqual(_codes("<cue id=a/>甲"), [CUE_TAG_INVALID])
        self.assertIn(CUE_TAG_INVALID, _codes("<b>甲</b>"))
        self.assertEqual(_codes("甲>乙"), [CUE_TAG_INVALID])
        self.assertIn(CUE_TAG_INVALID, _codes('<CUE id="a"/>'))
        self.assertIn(CUE_TAG_INVALID, _codes("</cue/>"))
        r = precompile_marked_spoken_text('<cue id="a">没闭合')
        self.assertFalse(r.ok)
        self.assertEqual(r.issues[0].index, 0)

    def test_duplicate_cue_id(self) -> None:
        self.assertEqual(_codes('<cue id="a"/>甲<cue id="a"/>'), [DUPLICATE_CUE_ID])
        self.assertEqual(_codes('<cue id="a">甲</cue><cue id="a">乙</cue>'), [DUPLICATE_CUE_ID])
        r = precompile_marked_spoken_text('<cue id="a"/>甲<cue id="a"/>')
        self.assertEqual(r.issues[0].cue_id, "a")
        self.assertEqual([c.cue_id for c in r.cues], ["a"])

    def test_unnormalized_math_symbol(self) -> None:
        for bad in ["8 + 2", "3 * 4", "6 / 3", "一共=十", "8×2", "10÷2", "$x$", "x^2", "≤", "≥", "≈", "≠", "25%", "3/4", "共16条腿", "８个"]:
            self.assertIn(UNNORMALIZED_MATH_SYMBOL, _codes(f"旁白{bad}结束"), bad)
        self.assertEqual(_codes('把多出的<cue id="a">六颗</cue>拿走'), [])
        self.assertEqual(_codes('<cue id="c_2"/>两条腿'), [])
        r = precompile_marked_spoken_text("🍎共16条")
        self.assertEqual(len(r.issues), 1)
        self.assertEqual((r.issues[0].code, r.issues[0].index, r.issues[0].snippet), (UNNORMALIZED_MATH_SYMBOL, 2, "16"))
        self.assertEqual(find_unnormalized_math_symbols("你好，世界！——再见-"), [])
        self.assertEqual(len(find_unnormalized_math_symbols("二-三")), 1)

    def test_assert_raises_structured_error(self) -> None:
        with self.assertRaises(CuePrecompileError):
            assert_cue_precompiled('<cue id="a">x')
        try:
            assert_cue_precompiled("共16条")
        except CuePrecompileError as exc:
            self.assertEqual(exc.code, UNNORMALIZED_MATH_SYMBOL)
        self.assertEqual(len(assert_cue_precompiled(SPEC_MARKED).cues), 3)

    def test_display_subtitles(self) -> None:
        self.assertTrue(precompile_dual_track(SPEC_MARKED, "前面 $4$ 人，$4+5+1=10$").ok)
        bad = precompile_dual_track(SPEC_MARKED, "前面 $4 人")
        self.assertEqual([i.code for i in bad.issues], [DISPLAY_SUBTITLES_INVALID])
        self.assertFalse(precompile_dual_track(SPEC_MARKED, "  ").ok)
        self.assertFalse(precompile_dual_track(SPEC_MARKED, '含<cue id="x"/>').ok)
        self.assertFalse(precompile_dual_track(SPEC_MARKED, None).ok)


class TestSpokenNormalization(unittest.TestCase):
    def test_vectors(self) -> None:
        for raw, expected in NORMALIZE_VECTORS:
            with self.subTest(raw=raw):
                self.assertEqual(normalize_math_to_spoken(raw), expected)
                self.assertEqual(find_unnormalized_math_symbols(normalize_math_to_spoken(raw)), [])

    def test_integer_edges(self) -> None:
        self.assertEqual(integer_to_spoken_chinese(0), "零")
        self.assertEqual(integer_to_spoken_chinese(2, True), "两")
        self.assertEqual(integer_to_spoken_chinese(2), "二")
        self.assertEqual(integer_to_spoken_chinese(22, True), "二十二")
        with self.assertRaises(ValueError):
            integer_to_spoken_chinese(10**8)

    def test_marked_text_roundtrip_passes_gate(self) -> None:
        raw = '每只抬起<cue id="c_two">2条腿</cue>，共<cue id="c_sum">8×2=16</cue>条腿'
        norm = normalize_marked_spoken_math(raw)
        self.assertEqual(norm, '每只抬起<cue id="c_two">两条腿</cue>，共<cue id="c_sum">八乘二等于十六</cue>条腿')
        r = precompile_marked_spoken_text(norm)
        self.assertTrue(r.ok)
        self.assertEqual([c.text for c in r.cues], ["两条腿", "八乘二等于十六"])

    def test_u02_regression_and_repeated_phrases_in_same_sentence(self) -> None:
        u02_fixed = precompile_marked_spoken_text('把多出的<cue id="c_extra">六颗</cue>拿走，两边就一样多啦。')
        self.assertTrue(u02_fixed.ok)
        self.assertEqual(
            [(c.cue_id, c.kind, c.start_codepoint, c.end_codepoint, c.text) for c in u02_fixed.cues],
            [("c_extra", "range", 4, 6, "六颗")],
        )
        u02_raw = precompile_marked_spoken_text('把多出的<cue id="c_extra">6颗</cue>拿走')
        self.assertFalse(u02_raw.ok)
        self.assertEqual([i.code for i in u02_raw.issues], [UNNORMALIZED_MATH_SYMBOL])

        repeated = precompile_marked_spoken_text(
            '左边有<cue id="c_left">两个苹果</cue>，右边也有<cue id="c_right">两个苹果</cue>，合起来是四个苹果。'
        )
        self.assertTrue(repeated.ok)
        self.assertEqual(
            [(c.cue_id, c.start_codepoint, c.end_codepoint, c.text) for c in repeated.cues],
            [("c_left", 3, 7, "两个苹果"), ("c_right", 12, 16, "两个苹果")],
        )


if __name__ == "__main__":
    unittest.main()
