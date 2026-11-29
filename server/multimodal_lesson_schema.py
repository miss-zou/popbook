"""
Unified 4-Mode Multimodal Lesson Schema, Four-Step Heuristic Thinking Guide,
Millisecond Router, Compact Gold-Medal Tutor LLM Prompt & Fast Ark Generator
(`server/multimodal_lesson_schema.py`)

Core pedagogical principle ("先帮孩子读懂题、再讲透为什么这么想、再分步算、最后防错总结"):
Every `MultimodalLessonSpec` (whether 0-token offline compiled or LLM generated) carries a
standardized top-level `thinking_guide` + `socratic_quiz` alongside its mode-specific payload:
  - `thinking_guide`:
      * `key_clues`: 2-4 highlighted clue phrases / numbers / question words from the stem
      * `step1_understand`: 【① 读懂题意】 plain-language knowns -> target question
      * `step2_breakthrough`: 【② 破题思路】 WHY to think this way / what to find first (never bare formula!)
      * `step3_derivation`: 【③ 分步推演】 step-by-step equations each prefixed with real-world meaning
      * `step4_takeaway`: 【④ 避坑与口诀】 common trap warning + memorable rule + full answer with unit
  - `socratic_quiz`: `{question, options, answer, explanation, hint}` targeting the main pitfall

Four presentation engines:
  1. `whiteboard_tutor`: AI 1-on-1 teacher synced handwriting whiteboard (`clean_items`, 4-step `board_steps`, `socratic_quiz`)
  2. `planar_25d`: Zero-distortion 2.5D manipulatives (`make_ten` | `break_ten` | `clock_elapsed` | `ruler_measure` | `fraction_shade` | `number_line`)
  3. `spatial_3d`: Crisp-edge 3D studio (`voxel_3view` | `cuboid_volume` | `cube_net` | `scale_balance`, `crisp_edges: True`, `camera_steps`)
  4. `story_cinema`: 4-act micro-cinema (`periodic_climb` | `head_legs_lift` | `meet_chase` | `queue_between`, `acts[4]`, `formula_card`)
"""

from __future__ import annotations

import json
import math
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Sequence, Tuple


SCHEMA_VERSION = "1.1"
# PERMANENT POLICY: Volcengine Ark (`volces.com` / `ARK_API_KEY`) is strictly FORBIDDEN for problem solving.
FORBIDDEN_SOLVER_DOMAINS: Tuple[str, ...] = (
    "volces.com",
    "volcengine.com",
    "volcengineapi.com",
)
DEFAULT_DASHSCOPE_ENDPOINT = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
DEFAULT_DEEPSEEK_ENDPOINT = "https://api.deepseek.com/v1/chat/completions"
DEFAULT_OPENAI_ENDPOINT = "https://api.openai.com/v1/chat/completions"
# Backward-compatible constant names retained only for non-solving legacy references
DEFAULT_ARK_ENDPOINT = ""
DEFAULT_ARK_LITE_MODEL = ""

RENDER_MODES: Tuple[str, ...] = (
    "whiteboard_tutor",
    "planar_25d",
    "spatial_3d",
    "story_cinema",
)

MODE_SUBTYPES: Dict[str, Tuple[str, ...]] = {
    "whiteboard_tutor": (
        "compare_eq",
        "vertical_arith",
        "clever_calc",
        "fill_blank",
        "word_board",
    ),
    "planar_25d": (
        "make_ten",
        "break_ten",
        "clock_elapsed",
        "ruler_measure",
        "fraction_shade",
        "number_line",
        "group_multiples",
        "object_action",
        "bar_compare",
        "dynamic_scene",
    ),
    "spatial_3d": (
        "voxel_3view",
        "cuboid_volume",
        "cube_net",
        "scale_balance",
    ),
    "story_cinema": (
        "periodic_climb",
        "head_legs_lift",
        "meet_chase",
        "queue_between",
    ),
}
SUBTYPES_BY_MODE: Dict[str, Tuple[str, ...]] = MODE_SUBTYPES

RENDER_MODE_META: Dict[str, Dict[str, str]] = {
    "whiteboard_tutor": {
        "label": "AI 老师同步手写板书（1v1 陪讲 · 通用兜底王牌）",
        "short_label": "AI 同步手写板书",
        "cognitive_bottleneck": "算式巧比大小、竖式进退位、填空与规律推导，重在名师语音陪讲 + 荧光笔圈画 + 逐字手写板书与互动提问。",
    },
    "planar_25d": {
        "label": "平面教具微交互（2.5D 零畸变）",
        "short_label": "平面教具 2.5D",
        "cognitive_bottleneck": "十格阵数量具象拆分、表盘/直尺刻度读取、分数涂色与平移对称，绝不能有 3D 近大远小透视畸变。",
    },
    "spatial_3d": {
        "label": "空间立体交互（3D 柔光棚）",
        "short_label": "空间立体 3D",
        "cognitive_bottleneck": "三维遮挡、背面盲区、展开折叠与立体分层，2D 平面画不清，必须 360° 旋转或分层透视。",
    },
    "story_cinema": {
        "label": "动态叙事播片（微动画电影）",
        "short_label": "动态叙事播片",
        "cognitive_bottleneck": "多回合时间演变与经典应用题陷阱，孩子识字但脑内演不出连续过程，需要分幕角色演绎。",
    },
}

MULTIMODAL_LESSON_JSON_SCHEMA: Dict[str, Any] = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "MultimodalLessonSpec",
    "type": "object",
    "required": [
        "schema_version",
        "render_mode",
        "subtype",
        "title",
        "stem",
        "answer",
        "formula_summary",
        "thinking_guide",
        "socratic_quiz",
        "payload",
    ],
    "properties": {
        "schema_version": {"type": "string", "const": SCHEMA_VERSION},
        "render_mode": {"type": "string", "enum": list(RENDER_MODES)},
        "subtype": {"type": "string"},
        "title": {"type": "string", "maxLength": 48},
        "stem": {"type": "string", "maxLength": 240},
        "answer": {"type": "string", "maxLength": 110},
        "formula_summary": {"type": "string", "maxLength": 120},
        "thinking_guide": {
            "type": "object",
            "required": [
                "key_clues",
                "step1_understand",
                "step2_breakthrough",
                "step3_derivation",
                "step4_takeaway",
            ],
            "properties": {
                "key_clues": {"type": "array", "items": {"type": "string"}, "minItems": 2, "maxItems": 4},
                "step1_understand": {"type": "string"},
                "step2_breakthrough": {"type": "string"},
                "step3_derivation": {"type": "array", "items": {"type": "string"}, "minItems": 1},
                "step4_takeaway": {"type": "string"},
            },
        },
        "socratic_quiz": {
            "type": "object",
            "required": ["question", "options", "answer", "explanation"],
            "properties": {
                "question": {"type": "string"},
                "options": {"type": "array", "items": {"type": "string"}, "minItems": 2, "maxItems": 4},
                "answer": {"type": "string"},
                "explanation": {"type": "string"},
                "hint": {"type": "string"},
            },
        },
        "payload": {"type": "object"},
    },
}

# Strict detector for legacy hollow boilerplate placeholders (ZERO tolerance in final DB!)
GENERIC_PLACEHOLDER_RE = re.compile(
    r"【[^】]{1,30}】\s*(?:结合题干|按题目|紧扣题干|通过观察|根据题意|综合运用|结合生活|按要求)"
    r"|结合题干条件有序观察|按题目几何/数量要求规范作图|紧扣题干各小题已知条件分步列式核验"
    r"|规范作图或动手操作核验|有序观察、归纳规律并用完整数学语言表达|按题目要求规范作图"
)


def is_generic_placeholder(text: Any) -> bool:
    s = str(text or "").strip()
    if not s:
        return True
    return bool(GENERIC_PLACEHOLDER_RE.search(s))


def has_any_placeholder(obj: Any) -> bool:
    """Recursively checks whether a spec/truth dict contains any banned generic placeholder string."""
    if obj is None:
        return False
    if isinstance(obj, str):
        return bool(GENERIC_PLACEHOLDER_RE.search(obj))
    if isinstance(obj, dict):
        return any(has_any_placeholder(v) for v in obj.values())
    if isinstance(obj, (list, tuple)):
        return any(has_any_placeholder(v) for v in obj)
    return False


# ---------------------------------------------------------------------------
# 1. Token Budget Estimator (mixed Chinese / ASCII JSON)
# ---------------------------------------------------------------------------

_CJK_RE = re.compile(r"[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]")


def estimate_token_count(text_or_obj: Any) -> int:
    """
    Deterministic mixed-language JSON token estimator calibrated to Qwen/Doubao/GPT BPE:
    - CJK characters & full-width punctuation: ~0.72 tokens/char
    - ASCII letters/digits/JSON syntax: ~0.28 tokens/char
    """
    if isinstance(text_or_obj, str):
        text = text_or_obj
    else:
        text = json.dumps(text_or_obj, ensure_ascii=False, separators=(",", ":"))
    if not text:
        return 0
    cjk_count = len(_CJK_RE.findall(text))
    other_count = max(0, len(text) - cjk_count)
    return max(1, int(math.ceil(cjk_count * 0.72 + other_count * 0.28)))


# ---------------------------------------------------------------------------
# 2. Millisecond 4-Mode Classifier (1:1 aligned with `src/core/renderModeRouter.ts`)
# ---------------------------------------------------------------------------

@dataclass(frozen=True)
class _SignalRule:
    label: str
    pattern: re.Pattern[str]
    subtype: Optional[str] = None


_STORY_CINEMA_RULES: Tuple[_SignalRule, ...] = (
    _SignalRule("蜗牛爬井", re.compile(r"蜗牛.{0,12}爬|白天.{0,8}爬.{0,12}(?:晚上|夜).{0,8}滑"), "periodic_climb"),
    _SignalRule("鸡兔同笼", re.compile(r"鸡兔同笼|(?:头.{0,14}(?:脚|腿)|(?:脚|腿).{0,14}头)"), "head_legs_lift"),
    _SignalRule("行程相遇追及", re.compile(r"相向而行|相遇|追及|追上|背向而行"), "meet_chase"),
    _SignalRule("火车过桥", re.compile(r"火车.{0,24}(?:过桥|通过.{0,20}(?:桥|隧道))|车长.{0,20}桥长"), "meet_chase"),
    _SignalRule("排队之间", re.compile(r"排队.{0,16}(?:之间|中间|第)|从(?:前|左)数第.{0,12}第|第\s*\d+\s*到第\s*\d+"), "queue_between"),
    _SignalRule("植树间隔", re.compile(r"植树|栽树|每隔\s*\d+\s*米|路灯.{0,10}每隔"), "periodic_climb"),
    _SignalRule("烙饼优化", re.compile(r"烙饼|平底锅.{0,10}(?:两面|每次)"), "periodic_climb"),
    _SignalRule("渡河问题", re.compile(r"渡河|过河.{0,14}(?:小船|最多坐)"), "periodic_climb"),
    _SignalRule("曹冲称象", re.compile(r"曹冲称象|船.{0,8}石头.{0,8}大象"), "periodic_climb"),
    _SignalRule("喝牛奶兑水", re.compile(r"喝.{0,8}牛奶.{0,12}(?:加满水|兑水)"), "periodic_climb"),
    _SignalRule("周期循环", re.compile(r"周期|规律.{0,10}第\s*\d+\s*个|循环排列|照这样排下去"), "periodic_climb"),
)

_SPATIAL_3D_RULES: Tuple[_SignalRule, ...] = (
    _SignalRule("立体几何体", re.compile(r"正方体|长方体|圆柱|圆锥|立体图形|三棱柱|棱锥"), "cuboid_volume"),
    _SignalRule("搭积木三视图", re.compile(r"搭积木|小正方体|三视图|从正面看|从上面看|从左面看|从右面看|观察物体"), "voxel_3view"),
    _SignalRule("展开与折叠", re.compile(r"展开图|折叠|相对的面|对面是几|折成正方体"), "cube_net"),
    _SignalRule("滚骰子", re.compile(r"滚骰子|骰子.{0,8}(?:翻滚|滚动|点数)"), "cube_net"),
    _SignalRule("立体体积表面积", re.compile(r"体积|容积|表面积|立方厘米|立方分米|立方米"), "cuboid_volume"),
    _SignalRule("立体切分", re.compile(r"(?:切开|锯成|截成).{0,12}(?:段|块|表面积|增加)"), "cuboid_volume"),
    _SignalRule("立体沙盘方位", re.compile(r"东南西北.{0,14}(?:沙盘|立体|建筑|楼)|立体沙盘"), "voxel_3view"),
    _SignalRule("实物天平等量", re.compile(r"天平|砝码|翘翘板.{0,10}(?:西瓜|苹果|一样重)"), "scale_balance"),
)

_DYNAMIC_SCENE_RE = re.compile(
    r"游乐场|套圈|得分|配对|组合|搭配|凑钱|刚好.{0,6}\d+|正好.{0,6}\d+|握手|卡片|比赛|选两样|买两样|相加等于|和为\s*\d+|和是\s*\d+|两个不同"
)
_STORY_SCENE_NOUN_RE = re.compile(
    r"套圈|动物|游乐场|商店|文具店|超市|书店|商场|买|卖|小明|小红|小亮|小刚|小丽|淘气|笑笑|奇思|妙想|老师|妈妈|爸爸|"
    r"水果|苹果|梨|桃|草莓|卡片|得分|组合|搭配|比赛|握手|花|气球|公园|玩具|铅笔|书包|笔记本|橡皮|尺子"
)
_BARE_ARITH_RE = re.compile(
    r"^(?:(?:计算|算一算|口算|直接写出得数|填一填|求结果|列式计算)[：:\s]*)?"
    r"[\d\s+\-−×*÷/=＝()（）○〇□?？,，、；;<>＜＞.]+$"
)
_GROUP_MULTIPLES_RE = re.compile(
    r"几倍|倍数|的\s*[（(]?\d*[)）]?\s*倍|[（(]?\d+[)）]?\s*个\s*[（(]?\d+[)）]?\s*[只个根支条朵棵份]|平均分|每(?:盒|盘|组|排|行|份|袋|箱|人)\s*\d+"
)
_OBJECT_ACTION_RE = re.compile(
    r"数一数|一共有|还剩|飞走|吃掉|送给|拿走|划掉|又来|比.{1,10}(?:多|少)"
)

_DYNAMIC_SCENE_RULES: Tuple[_SignalRule, ...] = (
    _SignalRule("互动情景与配对游戏", _DYNAMIC_SCENE_RE, "dynamic_scene"),
)

_PLANAR_25D_RULES: Tuple[_SignalRule, ...] = (
    _SignalRule("凑十破十十格阵", re.compile(r"凑十|破十|借十|平十法|十格阵"), "make_ten"),
    _SignalRule("钟表经过时间", re.compile(r"钟面|钟表|几时几分|经过多少分|过\s*\d+\s*分钟|分针|时针"), "clock_elapsed"),
    _SignalRule("直尺长度测量", re.compile(r"直尺|刻度|厘米|毫米|量一量|测量长度"), "ruler_measure"),
    _SignalRule("线段图与数轴", re.compile(r"线段图|数轴|跳一跳"), "number_line"),
    _SignalRule("分数与涂色", re.compile(r"分数|几分之几|涂色|平均分成\s*\d+\s*份|\d+\s*/\s*\d+"), "fraction_shade"),
    *_DYNAMIC_SCENE_RULES,
    _SignalRule("倍数与分组乘除", _GROUP_MULTIPLES_RE, "group_multiples"),
    _SignalRule("实物点数增减比多少", _OBJECT_ACTION_RE, "object_action"),
    _SignalRule("平面图形变换", re.compile(r"轴对称|对称轴|平移|旋转\s*\d+\s*度|周长|面积"), "fraction_shade"),
    _SignalRule("统计图表", re.compile(r"统计图|条形图|折线图|统计表"), "number_line"),
    _SignalRule("元角分换算", re.compile(r"元角分|找回.{0,8}元|付了.{0,8}元"), "number_line"),
)

_WHITEBOARD_TUTOR_RULES: Tuple[_SignalRule, ...] = (
    _SignalRule(
        "算式比大小填空",
        re.compile(r"比大小|填上.{0,10}[>＞<＜=＝]|在\s*[○〇()（）]\s*里填|[>＞]\s*[“\"']?\s*[<＜]"),
        "compare_eq",
    ),
    _SignalRule("竖式进退位计算", re.compile(r"竖式|进位|退位|满十进|借一当十|验算"), "vertical_arith"),
    _SignalRule("递等式与巧算", re.compile(r"递等式|脱式|巧算|简便计算|交换律|结合律|分配律"), "clever_calc"),
    _SignalRule("纯裸算式计算", _BARE_ARITH_RE, "fill_blank"),
    _SignalRule("口算与算式填空", re.compile(r"口算|算一算|直接写出得数|括号里最大能填|填一填|乘法口诀|口诀"), "fill_blank"),
)

_SPECIALIZED_ENGINE_HINTS: Dict[str, Tuple[str, str]] = {
    "VOXEL_CONTAINER_3D": ("spatial_3d", "cuboid_volume"),
    "CUBE_NET_FOLD": ("spatial_3d", "cube_net"),
    "CUBE_ROLL_STAMP": ("spatial_3d", "cube_net"),
    "SOLID_SLICE": ("spatial_3d", "cuboid_volume"),
    "BALANCE_LOGIC_3D": ("spatial_3d", "scale_balance"),
    "CLOCK_TIME_MONEY_3D": ("planar_25d", "clock_elapsed"),
    "BAR_FRACTION_3D": ("planar_25d", "fraction_shade"),
    "PLANE_MORPHER_3D": ("planar_25d", "fraction_shade"),
    "DATA_COORDS_3D": ("planar_25d", "number_line"),
    "PROTRACTOR_SHADOW_3D": ("planar_25d", "ruler_measure"),
    "COUNTERS_BLOCKS_3D": ("planar_25d", "make_ten"),
    "MOTION_EXTENDED_3D": ("story_cinema", "meet_chase"),
    "LINEAR_MOTION": ("story_cinema", "meet_chase"),
}


def _match_rules(text: str, rules: Sequence[_SignalRule]) -> Tuple[List[str], Optional[str]]:
    hits: List[str] = []
    first_sub: Optional[str] = None
    for rule in rules:
        if rule.pattern.search(text):
            hits.append(rule.label)
            if first_sub is None and rule.subtype:
                first_sub = rule.subtype
    return hits, first_sub


def _refine_subtype(mode: str, text: str, initial_sub: Optional[str]) -> str:
    if mode == "planar_25d":
        if re.search(r"破十|借十|平十法|退位减", text):
            return "break_ten"
        if re.search(r"凑十|十格阵", text):
            return "make_ten"
        if re.search(r"钟面|钟表|几时几分|经过多少分|分针|时针|过\s*\d+\s*分钟", text):
            return "clock_elapsed"
        if re.search(r"数轴|线段图|跳一跳", text):
            return "number_line"
        if re.search(r"直尺|刻度|厘米|毫米|量一量|测量长度|周长", text):
            return "ruler_measure"
        if re.search(r"分数|几分之几|涂色|平均分成\s*\d+\s*份|\d+\s*/\s*\d+|轴对称|对称轴|平移|面积", text):
            return "fraction_shade"
        if _DYNAMIC_SCENE_RE.search(text) or initial_sub == "dynamic_scene":
            return "dynamic_scene"
        if _GROUP_MULTIPLES_RE.search(text):
            return "group_multiples"
        if _OBJECT_ACTION_RE.search(text):
            return "object_action"
        if re.search(r"统计图|条形图|折线图|统计表|元角分|找回|付了", text):
            return "number_line"
        return initial_sub if initial_sub in MODE_SUBTYPES["planar_25d"] else "dynamic_scene"

    if mode == "spatial_3d":
        if re.search(r"天平|砝码|翘翘板", text):
            return "scale_balance"
        if re.search(r"展开图|折叠|相对的面|对面是几|折成正方体|滚骰子|骰子", text):
            return "cube_net"
        if re.search(r"三视图|从正面看|从上面看|从左面看|从右面看|观察物体|搭积木", text):
            return "voxel_3view"
        if re.search(r"体积|容积|表面积|立方厘米|立方分米|立方米|长方体|正方体|圆柱|圆锥|切开|锯成", text):
            return "cuboid_volume"
        return initial_sub if initial_sub in MODE_SUBTYPES["spatial_3d"] else "cuboid_volume"

    if mode == "story_cinema":
        if re.search(r"鸡兔同笼|(?:头.{0,14}(?:脚|腿)|(?:脚|腿).{0,14}头)", text):
            return "head_legs_lift"
        if re.search(r"相向而行|相遇|追及|追上|背向而行|火车.{0,24}(?:过桥|隧道)|车长.{0,20}桥长", text):
            return "meet_chase"
        if re.search(r"排队.{0,16}(?:之间|中间|第)|从(?:前|左)数第.{0,12}第|第\s*\d+\s*到第\s*\d+", text):
            return "queue_between"
        return initial_sub if initial_sub in MODE_SUBTYPES["story_cinema"] else "periodic_climb"

    if re.search(r"比大小|填上.{0,10}[>＞<＜=＝]|在\s*[○〇()（）]\s*里填", text):
        return "compare_eq"
    if re.search(r"竖式|进位|退位|满十进|借一当十|验算", text):
        return "vertical_arith"
    if re.search(r"递等式|脱式|巧算|简便计算|交换律|结合律|分配律", text):
        return "clever_calc"
    if _BARE_ARITH_RE.search(text) or re.search(r"口算|算一算|直接写出得数|括号里最大能填|填一填|乘法口诀|口诀", text):
        return "fill_blank"
    return initial_sub if initial_sub in MODE_SUBTYPES["whiteboard_tutor"] else "word_board"


def classify_problem_render_mode_py(
    question_text: str,
    engine_hint: Optional[Any] = None,
) -> Dict[str, Any]:
    """
    Millisecond 4-mode router in Python — aligned 1:1 with `src/core/renderModeRouter.ts`.
    Pure arithmetic / comparison / vertical calculation stays on `whiteboard_tutor`;
    interactive story/game/pairing problems default to the AI-Director `planar_25d / dynamic_scene` stage.
    """
    t0 = time.perf_counter()
    normalized = (question_text or "").strip()

    has_3d_hint = engine_hint is True or (
        isinstance(engine_hint, str) and engine_hint.strip().lower() in ("3d", "3d_diagram", "spatial_3d")
    )
    hint_key = engine_hint.strip().upper() if isinstance(engine_hint, str) else ""
    spec_hint = _SPECIALIZED_ENGINE_HINTS.get(hint_key)

    def _finish(
        category: str,
        signals: List[str],
        fallback_llm: bool,
        sub_hint: Optional[str] = None,
    ) -> Dict[str, Any]:
        meta = RENDER_MODE_META[category]
        elapsed_ms = max(0.01, round((time.perf_counter() - t0) * 1000.0, 3))
        return {
            "category": category,
            "subtype": _refine_subtype(category, normalized, sub_hint),
            "category_label": meta["label"],
            "cognitive_bottleneck": meta["cognitive_bottleneck"],
            "matched_signals": signals,
            "fallback_to_llm_first_token": fallback_llm,
            "latency_ms": elapsed_ms,
        }

    if not normalized:
        if spec_hint is not None:
            return _finish(spec_hint[0], [f"引擎提示:{hint_key}"], False, spec_hint[1])
        if has_3d_hint:
            return _finish("spatial_3d", ["3D 题图结构提示"], False, "cuboid_volume")
        return _finish("whiteboard_tutor", [], True, "word_board")

    story_hits, story_sub = _match_rules(normalized, _STORY_CINEMA_RULES)
    spatial_hits, spatial_sub = _match_rules(normalized, _SPATIAL_3D_RULES)
    planar_hits, planar_sub = _match_rules(normalized, _PLANAR_25D_RULES)
    wb_hits, wb_sub = _match_rules(normalized, _WHITEBOARD_TUTOR_RULES)

    # Guard: story/game/object problems containing "填一填"/"算一算" MUST NOT be hijacked by whiteboard fill_blank
    if wb_hits and set(wb_hits) <= {"口算与算式填空"} and _STORY_SCENE_NOUN_RE.search(normalized):
        wb_hits = []
        wb_sub = None

    if story_hits and len(story_hits) >= len(spatial_hits):
        return _finish("story_cinema", story_hits, False, story_sub)

    if spatial_hits:
        return _finish("spatial_3d", spatial_hits, False, spatial_sub)

    if planar_hits:
        return _finish("planar_25d", planar_hits, False, planar_sub)

    if spec_hint is not None:
        return _finish(spec_hint[0], [f"引擎提示:{hint_key}"], False, spec_hint[1])

    if wb_hits:
        return _finish("whiteboard_tutor", wb_hits, False, wb_sub)

    if has_3d_hint:
        return _finish("spatial_3d", ["3D 题图结构提示"], False, "cuboid_volume")

    # Universal AI-Director animated stage fallback for non-empty story/word problems
    return _finish("planar_25d", [], True, "dynamic_scene")


# ---------------------------------------------------------------------------
# 3. Four-Step Heuristic Thinking Guide + Socratic Quiz + Engine Normalizers
# ---------------------------------------------------------------------------

def _clip_str(val: Any, max_len: int, default: str = "") -> str:
    s = str(val).strip() if val is not None else ""
    if not s:
        s = default
    if len(s) > max_len:
        cut = s[: max_len - 1].rstrip(" ，、；：([{（【「『“")
        # Never leave unclosed brackets or quotes after truncation!
        for op, cl in (("（", "）"), ("(", ")"), ("「", "」"), ("【", "】"), ("“", "”")):
            while cut.count(op) > cut.count(cl):
                idx = cut.rfind(op)
                if idx <= 0:
                    cut = cut.replace(op, "")
                    break
                cut = cut[:idx].rstrip(" ，、；：")
        return cut + "…"
    return s


def _safe_num(val: Any, default: float = 0.0) -> float:
    try:
        f = float(val)
        return f if math.isfinite(f) else default
    except (TypeError, ValueError):
        return default


def _fmt_num(val: float) -> str:
    if abs(val - round(val)) < 1e-6:
        return str(int(round(val)))
    return f"{val:.4f}".rstrip("0").rstrip(".")


def extract_key_clues_from_stem(stem: str, title: str = "") -> List[str]:
    """Extracts 2-4 concrete highlighter clue tokens (quantities + target question phrase) from stem."""
    clues: List[str] = []
    seen = set()

    # 1. Numbers with Chinese units / nouns (e.g. "4元", "3包", "10米", "9个头", "26条腿", "8+5")
    for m in re.finditer(
        r"(?:\d+(?:\.\d+)?\s*[+\-−×÷/○]\s*\d+(?:\.\d+)?)"
        r"|(?:\d+(?:\.\d+)?\s*(?:元|角|分|米|厘米|cm|毫米|mm|分米|dm|千米|km|尺|寸|块|个|只|条|支|本|包|袋|盒|棵|人|名|次|天|日|小时|时|分钟|分|秒|克|g|千克|kg|平方厘米|立方厘米|份|格|倍|%)[^，。？！；、]{0,3})",
        stem,
    ):
        tok = m.group(0).strip(" ，。？！；、")
        if tok and tok not in seen and len(tok) <= 18:
            seen.add(tok)
            clues.append(tok)
        if len(clues) >= 3:
            break

    # 2. Target question phrase (e.g. "求找回多少元", "一共多少只", "几时几分")
    m_q = re.search(
        r"(?:一共|总共|还剩|找回|应付|相差|最多|最少|多少|几[个只条天日时分块次米段]?|体积|表面积|周长|面积|比大小|填上)[^，。？！；]{0,12}",
        stem,
    )
    if m_q:
        qt = m_q.group(0).strip(" ，。？！；：")
        if qt and qt not in seen and len(qt) <= 18:
            seen.add(qt)
            clues.append(qt)

    if len(clues) < 2 and title:
        t_clean = title.strip()[:14]
        if t_clean and t_clean not in seen:
            clues.append(t_clean)
            seen.add(t_clean)
    if len(clues) < 2:
        for seg in re.split(r"[，。？！；：、\s]+", stem):
            seg = seg.strip()
            if 2 <= len(seg) <= 16 and seg not in seen:
                clues.append(seg)
                seen.add(seg)
            if len(clues) >= 2:
                break
    return clues[:4] if len(clues) >= 2 else (clues + ["关键条件", "所求问题"])[:2]


def _normalize_socratic_quiz(
    raw_quiz: Any,
    answer: str,
    takeaway: str,
    repairs: List[str],
) -> Dict[str, Any]:
    quiz_raw = raw_quiz if isinstance(raw_quiz, dict) else {}
    q_ans = _clip_str(quiz_raw.get("answer"), 48, answer.split("；")[0].split("，")[0][:32] if answer else "正确")
    raw_opts = quiz_raw.get("options") if isinstance(quiz_raw.get("options"), list) else []
    options: List[str] = []
    for opt in raw_opts:
        s = _clip_str(opt, 48)
        if s and s not in options:
            options.append(s)
    if q_ans and q_ans not in options:
        options.insert(0, q_ans)
        repairs.append("inserted_quiz_answer_into_options")
    if len(options) < 2:
        if q_ans in (">", "<", "=", "＞", "＜", "＝"):
            for sym in (">", "<", "="):
                if sym not in options:
                    options.append(sym)
        else:
            m_num = re.search(r"-?\d+(?:\.\d+)?", q_ans)
            if m_num:
                base_v = float(m_num.group(0))
                deltas = (1, -1, 10) if abs(base_v) >= 10 else (1, 2, -1)
                for delta in deltas:
                    nv = base_v + delta
                    if nv < 0 and base_v >= 0:
                        nv = base_v + abs(delta) + 2
                    cand = q_ans[: m_num.start()] + _fmt_num(nv) + q_ans[m_num.end() :]
                    if cand not in options:
                        options.append(cand)
                    if len(options) >= 3:
                        break
            else:
                options.append("需要再检查已知条件")
        repairs.append("padded_quiz_options")

    explanation = _clip_str(
        quiz_raw.get("explanation") or quiz_raw.get("hint"),
        88,
        _clip_str(takeaway, 88, f"按破题思路逐步验算，正确答案是 {q_ans}。"),
    )
    hint = _clip_str(quiz_raw.get("hint"), 64, explanation[:64])
    return {
        "question": _clip_str(quiz_raw.get("question"), 84, "想一想，按刚才的思路，这一步应该选哪一个？"),
        "options": options[:4],
        "answer": q_ans,
        "explanation": explanation,
        "hint": hint,
    }


def _normalize_thinking_guide(
    raw_guide: Any,
    *,
    stem: str,
    title: str,
    answer: str,
    formula_summary: str,
    repairs: List[str],
) -> Dict[str, Any]:
    g = raw_guide if isinstance(raw_guide, dict) else {}
    raw_clues = g.get("key_clues") if isinstance(g.get("key_clues"), list) else []
    clues: List[str] = []
    for c in raw_clues:
        s = _clip_str(c, 22)
        if s and s not in clues:
            clues.append(s)
    if len(clues) < 2:
        for auto_c in extract_key_clues_from_stem(stem, title):
            if auto_c not in clues:
                clues.append(auto_c)
            if len(clues) >= 3:
                break
        repairs.append("filled_key_clues")
    clues = clues[:4]

    step1 = _clip_str(g.get("step1_understand"), 140)
    if not step1:
        step1 = f"读题圈出关键信息「{'、'.join(clues[:3])}」，明确已知条件和最后要求的问题。"
        repairs.append("filled_step1_understand")

    step2 = _clip_str(g.get("step2_breakthrough"), 160)
    if not step2:
        step2 = f"先理清数量之间的前后关系，想清楚先求什么、再求什么，最后一步步算出 {answer[:28]}。"
        repairs.append("filled_step2_breakthrough")

    raw_deriv = g.get("step3_derivation")
    deriv: List[str] = []
    if isinstance(raw_deriv, list):
        for ln in raw_deriv[:6]:
            s = _clip_str(ln, 110)
            if s:
                deriv.append(s)
    elif isinstance(raw_deriv, str) and raw_deriv.strip():
        deriv = [_clip_str(raw_deriv, 110)]
    if not deriv:
        deriv = [f"① 根据题意列式计算：{formula_summary or answer}"]
        repairs.append("filled_step3_derivation")

    step4 = _clip_str(g.get("step4_takeaway"), 160)
    if not step4:
        step4 = f"做完把得数代回原题检查单位与条件是否全部对上。答：{answer}。"
        repairs.append("filled_step4_takeaway")

    return {
        "key_clues": clues,
        "step1_understand": step1,
        "step2_breakthrough": step2,
        "step3_derivation": deriv,
        "step4_takeaway": step4,
    }


def _normalize_whiteboard_payload(
    payload: Dict[str, Any],
    stem: str,
    answer: str,
    formula_summary: str,
    thinking_guide: Dict[str, Any],
    socratic_quiz: Dict[str, Any],
    repairs: List[str],
) -> Dict[str, Any]:
    raw_items = payload.get("clean_items")
    clean_items: List[str] = []
    if isinstance(raw_items, list):
        for it in raw_items:
            s = _clip_str(it, 60)
            if s:
                clean_items.append(s)
    if not clean_items:
        clean_items = [_clip_str(formula_summary or stem, 60, "算式整理")]
        repairs.append("filled_default_clean_items")
    clean_items = clean_items[:5]

    raw_steps = payload.get("board_steps")
    board_steps: List[Dict[str, Any]] = []
    if isinstance(raw_steps, list):
        for st in raw_steps[:5]:
            if not isinstance(st, dict):
                continue
            nar = _clip_str(st.get("narration"), 88)
            line = _clip_str(st.get("board_line"), 64)
            hl = _clip_str(st.get("highlight"), 24)
            ann_raw = st.get("annotation")
            if isinstance(ann_raw, dict):
                ann_type = str(ann_raw.get("type") or "circle").strip().lower()
                if ann_type not in ("arc", "circle", "underline", "carry", "borrow", "check", "arrow"):
                    ann_type = "circle"
                ann = {
                    "type": ann_type,
                    "target": _clip_str(ann_raw.get("target"), 28, hl or line[:16]),
                    "label": _clip_str(ann_raw.get("label"), 20, "重点"),
                }
            elif isinstance(ann_raw, str) and ann_raw.strip():
                ann = {"type": "circle", "target": hl or line[:16], "label": _clip_str(ann_raw, 20)}
            else:
                ann = {"type": "underline", "target": hl or line[:16], "label": "关键步骤"}
            if nar or line:
                board_steps.append(
                    {
                        "narration": nar or f"看这一步：{line}",
                        "board_line": line or nar[:44],
                        "highlight": hl or (line.split()[0] if line.split() else ""),
                        "annotation": ann,
                    }
                )
    if not board_steps:
        # Strictly unfold along the 4-step heuristic thinking guide!
        clues_str = " · ".join(thinking_guide["key_clues"][:3])
        deriv_line = "；".join(thinking_guide["step3_derivation"][:2])
        board_steps = [
            {
                "narration": thinking_guide["step1_understand"][:88],
                "board_line": f"① 读题抓条件：{clues_str}"[:64],
                "highlight": thinking_guide["key_clues"][0][:24],
                "annotation": {"type": "underline", "target": thinking_guide["key_clues"][0][:24], "label": "① 读懂题意"},
            },
            {
                "narration": thinking_guide["step2_breakthrough"][:88],
                "board_line": f"② 破题思路：{thinking_guide['step2_breakthrough'][:48]}"[:64],
                "highlight": "破题思路",
                "annotation": {"type": "arc", "target": clean_items[0][:24], "label": "② 为什么这么想"},
            },
            {
                "narration": f"按思路分步推演：{deriv_line[:74]}",
                "board_line": deriv_line[:64],
                "highlight": answer[:24],
                "annotation": {"type": "carry", "target": answer[:24], "label": "③ 分步推演"},
            },
            {
                "narration": thinking_guide["step4_takeaway"][:88],
                "board_line": f"④ 答：{answer}"[:64],
                "highlight": answer[:24],
                "annotation": {"type": "check", "target": answer[:24], "label": "④ 避坑与口诀"},
            },
        ]
        repairs.append("built_4step_board_steps_from_thinking_guide")

    return {
        "clean_items": clean_items,
        "board_steps": board_steps,
        "socratic_quiz": socratic_quiz,
    }


def _clean_num_val(val: float) -> Any:
    if abs(val - round(val)) < 1e-6:
        return int(round(val))
    return round(val, 4)


_DYNAMIC_BACKDROPS: Tuple[str, ...] = ("carnival", "meadow", "shop", "classroom", "track")
_ARC_PALETTE: Tuple[str, ...] = ("#ef4444", "#2563eb", "#10b981", "#f59e0b", "#8b5cf6")
_FALLBACK_ENTITY_EMOJIS: Tuple[str, ...] = ("🎯", "⭐", "🧩", "🎈", "🌟", "🔹", "🔸", "💎")

_ENTITY_EMOJI_LIST: Tuple[Tuple[str, str], ...] = (
    ("小鹿", "🦌"), ("梅花鹿", "🦌"), ("鹿", "🦌"),
    ("小熊", "🐻"), ("狗熊", "🐻"), ("熊猫", "🐼"), ("熊", "🐻"),
    ("小兔", "🐰"), ("兔子", "🐰"), ("白兔", "🐰"), ("兔", "🐰"),
    ("小狗", "🐶"), ("小犬", "🐶"), ("狗", "🐶"),
    ("白鹅", "🦢"), ("大鹅", "🦢"), ("天鹅", "🦢"), ("鹅", "🦢"),
    ("小猴", "🐵"), ("猴子", "🐵"), ("猴", "🐵"),
    ("小猫", "🐱"), ("猫咪", "🐱"), ("猫", "🐱"),
    ("小羊", "🐑"), ("绵羊", "🐑"), ("山羊", "🐐"), ("羊", "🐑"),
    ("松鼠", "🐿️"), ("小松鼠", "🐿️"),
    ("小鸡", "🐥"), ("公鸡", "🐓"), ("母鸡", "🐔"), ("鸡", "🐥"),
    ("孔雀", "🦚"),
    ("小鸭", "🦆"), ("鸭子", "🦆"), ("鸭", "🦆"),
    ("小鸟", "🐦"), ("鸟", "🐦"),
    ("小猪", "🐷"), ("猪", "🐷"),
    ("大象", "🐘"), ("老虎", "🐯"), ("狮子", "🦁"), ("青蛙", "🐸"),
    ("小鱼", "🐟"), ("鱼", "🐟"), ("蜜蜂", "🐝"), ("蝴蝶", "🦋"),
    ("小马", "🐴"), ("马", "🐴"), ("奶牛", "🐄"), ("牛", "🐮"), ("蜗牛", "🐌"),
    ("苹果", "🍎"), ("梨子", "🍐"), ("梨", "🍐"), ("桃子", "🍑"), ("桃", "🍑"),
    ("草莓", "🍓"), ("香蕉", "🍌"), ("西瓜", "🍉"), ("橙子", "🍊"), ("橘子", "🍊"),
    ("葡萄", "🍇"), ("樱桃", "🍒"), ("牛奶", "🥛"), ("面包", "🍞"), ("蛋糕", "🎂"),
    ("饼干", "🍪"), ("糖果", "🍬"), ("糖", "🍬"), ("包子", "🥟"),
    ("笔记本", "📓"), ("练习本", "📓"), ("本子", "📓"), ("绘本", "📖"), ("书包", "🎒"), ("书", "📕"),
    ("文具盒", "🖍️"), ("削笔刀", "✏️"), ("铅笔", "✏️"), ("钢笔", "🖊️"), ("彩笔", "🖍️"), ("笔", "✏️"),
    ("尺子", "📏"), ("直尺", "📏"), ("橡皮", "🧼"),
    ("红花", "🌸"), ("鲜花", "🌸"), ("花朵", "🌸"), ("花", "🌸"),
    ("气球", "🎈"), ("卡片", "🃏"), ("数字卡", "🃏"),
    ("足球", "⚽"), ("篮球", "🏀"), ("乒乓球", "🏓"), ("球", "🏀"),
    ("积木", "🧱"), ("玩具车", "🚗"), ("小汽车", "🚗"), ("汽车", "🚗"), ("车", "🚗"),
    ("飞机", "✈️"), ("小船", "⛵"), ("船", "⛵"),
    ("帽子", "🧢"), ("上衣", "👕"), ("衣服", "👕"), ("裤子", "👖"), ("鞋子", "👟"), ("鞋", "👟"),
    ("水杯", "🥤"), ("杯子", "🥤"), ("雨伞", "☂️"), ("伞", "☂️"),
    ("手表", "⌚"), ("钟", "⏰"), ("小树", "🌳"), ("树", "🌳"), ("星星", "⭐"),
    ("老师", "👩‍🏫"), ("妈妈", "👩"), ("爸爸", "👨"), ("爷爷", "👴"), ("奶奶", "👵"),
    ("小亮", "👦"), ("小明", "👦"), ("淘气", "👦"), ("男孩", "👦"),
    ("小红", "👧"), ("小丽", "👧"), ("笑笑", "👧"), ("女孩", "👧"),
    ("小朋友", "🧒"), ("同学", "🧒"),
)

_NON_ASCII_EMOJI_RE = re.compile(r"[^\x00-\x7F\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]")


def _pick_entity_emoji(label: str, raw_emoji: Any = None, fallback_idx: int = 0) -> str:
    em = str(raw_emoji or "").strip()
    if em and len(em) <= 4 and _NON_ASCII_EMOJI_RE.search(em):
        return em
    txt = str(label or "")
    for kw, icon in _ENTITY_EMOJI_LIST:
        if kw in txt:
            return icon
    return _FALLBACK_ENTITY_EMOJIS[fallback_idx % len(_FALLBACK_ENTITY_EMOJIS)]


def _infer_dynamic_backdrop(stem: str) -> str:
    s = stem or ""
    if re.search(r"游乐场|套圈|气球|奖品|嘉年华|游戏", s):
        return "carnival"
    if re.search(r"文具店|商店|超市|书店|商场|购物|买两样|凑钱|元|角|价钱|价格", s):
        return "shop"
    if re.search(r"跑道|比赛|跑步|赛跑|运动会|跳远", s):
        return "track"
    if re.search(r"草地|动物|森林|农场|池塘|公园|花园|果园|小鹿|小熊|小兔|松鼠|小鸡", s):
        return "meadow"
    return "classroom"


_ENTITY_PAIR_RE = re.compile(
    r"([\u4e00-\u9fa5]{1,6}?)\s*(\d+(?:\.\d+)?)\s*(分|元|角|个|只|本|支|块|颗|条|张|米|厘米|克|千克|岁|人)"
)
_TARGET_SUM_RE = re.compile(
    r"(?:总得分|总分|总价|总计|共花|一共(?:花了?|需要|付了?|得分|是)?|相加等于|合起来(?:是|等于)|"
    r"和(?:为|是|等于)|刚好(?:是|花|为|凑够?)?|正好(?:是|花|为|凑够?)?|凑(?:成|够|出)|总和(?:为|是))"
    r"\s*(?:是|为|等于)?\s*(\d+(?:\.\d+)?)\s*(分|元|角|个|只|米|厘米|克|千克)?"
)
_TARGET_NAME_REJECT_RE = re.compile(
    r"总|共|合计|相加|等于|刚好|正好|满|凑|花费|一共|得分|和是|和为|差是|差为|结果|答案|套中|买两|选两|两个|两种|两样|所有|满足|写出|找出"
)
_LEADING_FILLER_RE = re.compile(
    r"^(?:场地上的|文具店里|商店里|超市里|动物得分分别为|分别为|分别有|价格分别为|有|买|为|是|的|和|与|还有|以及|再加|了)+"
)


def _extract_stem_entity_pairs(stem: str) -> Tuple[List[Dict[str, Any]], Optional[float], str]:
    """
    Extracts `(entities_with_numeric_val, target_sum_or_None, unit)` from structured Chinese
    pairing / carnival / shopping stems such as:
    - "小鹿11分、小熊13分、小兔16分... 总得分是52分"
    - "文具店里铅笔3元、橡皮2元、尺子5元、笔记本8元，买两样刚好10元"
    """
    target_val: Optional[float] = None
    target_unit = ""
    m_tgt = _TARGET_SUM_RE.search(stem)
    if m_tgt:
        target_val = _safe_num(m_tgt.group(1), 0.0)
        target_unit = str(m_tgt.group(2) or "")

    # Split by major sentence/list punctuation so preceding clause words don't glue onto entity names
    entities: List[Dict[str, Any]] = []
    seen_labels = set()
    segments = re.split(r"[，。？！；：、,\n]+", stem)
    for seg in segments:
        seg_s = seg.strip()
        if not seg_s:
            continue
        for m in _ENTITY_PAIR_RE.finditer(seg_s):
            raw_name = m.group(1).strip()
            num_v = _safe_num(m.group(2), -1.0)
            unit = m.group(3).strip()
            if num_v < 0:
                continue
            if _TARGET_NAME_REJECT_RE.search(raw_name):
                continue
            clean_name = _LEADING_FILLER_RE.sub("", raw_name).strip()
            # Keep trailing concrete noun (e.g. "文具店里铅笔" -> "铅笔")
            if len(clean_name) > 4:
                matched_kw = None
                for kw, _ic in _ENTITY_EMOJI_LIST:
                    if clean_name.endswith(kw):
                        matched_kw = kw
                        break
                clean_name = matched_kw if matched_kw else clean_name[-3:]
            if not clean_name or _TARGET_NAME_REJECT_RE.search(clean_name):
                continue
            if target_val is not None and abs(num_v - target_val) < 1e-6 and clean_name in ("总分", "得分", "总价", "一共", "刚好", "正好"):
                continue
            if clean_name in seen_labels:
                continue
            seen_labels.add(clean_name)
            idx = len(entities)
            entities.append(
                {
                    "id": f"e{idx + 1}",
                    "label": _clip_str(clean_name, 8),
                    "value": _clip_str(f"{_fmt_num(num_v)}{unit}", 10),
                    "emoji": _pick_entity_emoji(clean_name, None, idx),
                    "_num": num_v,
                    "_unit": unit,
                }
            )
            if len(entities) >= 10:
                break
        if len(entities) >= 10:
            break

    if not target_unit and entities:
        target_unit = str(entities[0].get("_unit") or "")
    return entities, target_val, target_unit


def _build_dynamic_scene_fallback(
    stem: str,
    answer: str,
    formula_summary: str,
    thinking_guide: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Deterministic offline / fallback AI-Director stage builder for `planar_25d / dynamic_scene`:
    1) Extracts paired `Name + Value + Unit` entities from the stem and solves exact 2-item
       target-sum pairings (`11+41=52`, `16+36=52`, `20+32=52` / `2+8=10`), producing a rich
       4-step directed animation (`ringIds`, `arcs`, `crossIds`, `highlightIds`).
    2) For general story problems without explicit lists, synthesizes 2..4 clue/number entity cards
       and 4 animated director keyframes so `entities` is NEVER empty and `sceneSteps` is ALWAYS 4 steps.
    """
    backdrop = _infer_dynamic_backdrop(stem)
    raw_entities, target_val, unit = _extract_stem_entity_pairs(stem)

    if len(raw_entities) >= 2:
        entities = [
            {"id": e["id"], "label": e["label"], "value": e["value"], "emoji": e["emoji"]}
            for e in raw_entities[:10]
        ]
        all_ids = [e["id"] for e in entities]

        # Exact pairwise target-sum solver
        matched_pairs: List[Tuple[Dict[str, Any], Dict[str, Any]]] = []
        if target_val is not None and target_val > 0:
            for i in range(len(raw_entities)):
                for j in range(i + 1, len(raw_entities)):
                    if abs(raw_entities[i]["_num"] + raw_entities[j]["_num"] - target_val) < 1e-6:
                        matched_pairs.append((raw_entities[i], raw_entities[j]))

        if matched_pairs and target_val is not None:
            tgt_s = _fmt_num(target_val)
            action_verb = "套中" if "套圈" in stem else ("买" if re.search(r"买|商店|文具店|元", stem) else "选")
            banner = _clip_str(f"{action_verb}2个不同项 = {tgt_s}{unit}", 28)
            all_arcs: List[Dict[str, str]] = []
            matched_ids: List[str] = []
            pair_names: List[str] = []
            for p_idx, (ea, eb) in enumerate(matched_pairs[:5]):
                va_s, vb_s = _fmt_num(ea["_num"]), _fmt_num(eb["_num"])
                arc_lbl = f"{va_s}+{vb_s}={tgt_s}"
                color = _ARC_PALETTE[p_idx % len(_ARC_PALETTE)]
                all_arcs.append({"from": ea["id"], "to": eb["id"], "label": arc_lbl, "color": color})
                if ea["id"] not in matched_ids:
                    matched_ids.append(ea["id"])
                if eb["id"] not in matched_ids:
                    matched_ids.append(eb["id"])
                pair_names.append(f"{ea['label']}+{eb['label']}({arc_lbl})")
            cross_ids = [eid for eid in all_ids if eid not in matched_ids]
            p0_a, p0_b = matched_pairs[0]
            ones_digit = int(round(target_val)) % 10
            arc_summary = "、".join(a["label"] for a in all_arcs[:3])
            short_pairs = [f"{ea['label']}+{eb['label']}" for ea, eb in matched_pairs[:3]]
            step4_cap = (
                f"答：{pair_names[0]}"
                if len(pair_names) == 1
                else f"答：{'、'.join(short_pairs)}"
            )
            scene_steps = [
                {
                    "caption": _clip_str(f"共{len(entities)}项，找出相加等于{tgt_s}{unit}的2项", 36),
                    "highlightIds": all_ids,
                    "ringIds": [],
                    "arcs": [],
                    "groups": [],
                    "crossIds": [],
                },
                {
                    "caption": _clip_str(
                        f"看个位凑{ones_digit}！先试{p0_a['label']}{_fmt_num(p0_a['_num'])}+{p0_b['label']}{_fmt_num(p0_b['_num'])}={tgt_s}",
                        36,
                    ),
                    "highlightIds": [p0_a["id"], p0_b["id"]],
                    "ringIds": [p0_a["id"], p0_b["id"]],
                    "arcs": [all_arcs[0]],
                    "groups": [],
                    "crossIds": cross_ids,
                },
                {
                    "caption": _clip_str(f"共{len(all_arcs)}组：{arc_summary}", 36),
                    "highlightIds": matched_ids,
                    "ringIds": matched_ids,
                    "arcs": all_arcs,
                    "groups": [],
                    "crossIds": cross_ids,
                },
                {
                    "caption": _clip_str(step4_cap, 36),
                    "highlightIds": matched_ids,
                    "ringIds": matched_ids,
                    "arcs": all_arcs,
                    "groups": [],
                    "crossIds": cross_ids,
                },
            ]
            return {
                "backdrop": backdrop,
                "banner": banner,
                "entities": entities,
                "sceneSteps": scene_steps,
                "_solved_pairs": matched_pairs,
                "_target_val": target_val,
                "_target_unit": unit,
            }

        # No explicit target-sum pairs, still animate the extracted entities meaningfully!
        banner = _clip_str(f"观察{len(entities)}项条件找规律", 28)
        top2 = all_ids[:2]
        scene_steps = [
            {
                "caption": _clip_str(thinking_guide["step1_understand"], 30),
                "highlightIds": all_ids,
                "ringIds": [],
                "arcs": [],
                "groups": [],
                "crossIds": [],
            },
            {
                "caption": _clip_str(thinking_guide["step2_breakthrough"], 30),
                "highlightIds": top2,
                "ringIds": [],
                "arcs": [],
                "groups": [{"ids": top2, "label": "关键条件", "color": _ARC_PALETTE[1]}],
                "crossIds": [],
            },
            {
                "caption": _clip_str(thinking_guide["step3_derivation"][0], 30),
                "highlightIds": top2,
                "ringIds": top2,
                "arcs": [{"from": top2[0], "to": top2[1], "label": _clip_str(formula_summary or answer, 16), "color": _ARC_PALETTE[0]}],
                "groups": [],
                "crossIds": [],
            },
            {
                "caption": _clip_str(f"答：{answer}", 30),
                "highlightIds": all_ids,
                "ringIds": top2,
                "arcs": [{"from": top2[0], "to": top2[1], "label": _clip_str(answer, 16), "color": _ARC_PALETTE[2]}],
                "groups": [],
                "crossIds": [],
            },
        ]
        return {
            "backdrop": backdrop,
            "banner": banner,
            "entities": entities,
            "sceneSteps": scene_steps,
        }

    # Generic fallback when stem has no explicit Name+Number pairs -> build 2..4 clue cards
    clues = list(thinking_guide.get("key_clues") or extract_key_clues_from_stem(stem))
    entities = []
    for idx, cl in enumerate(clues[:4]):
        cl_s = str(cl).strip()
        m_num = re.search(r"(\d+(?:\.\d+)?[^\s，。？！]{0,3})", cl_s)
        val_part = _clip_str(m_num.group(1), 10) if m_num else f"条件{idx + 1}"
        lbl_raw = re.sub(r"\d+(?:\.\d+)?[^\s，。？！]{0,3}", "", cl_s).strip(" ，。？！：:") or cl_s
        lbl_part = _clip_str(lbl_raw, 8, f"条件{idx + 1}")
        entities.append(
            {
                "id": f"e{idx + 1}",
                "label": lbl_part,
                "value": val_part,
                "emoji": _pick_entity_emoji(cl_s, None, idx),
            }
        )
    while len(entities) < 2:
        idx = len(entities)
        entities.append(
            {
                "id": f"e{idx + 1}",
                "label": "已知条件" if idx == 0 else "目标问题",
                "value": _clip_str(answer if idx == 1 else "审题", 10),
                "emoji": _FALLBACK_ENTITY_EMOJIS[idx],
            }
        )
    all_ids = [e["id"] for e in entities]
    banner = _clip_str(thinking_guide["step1_understand"], 28, "动画推演题意")
    scene_steps = [
        {
            "caption": _clip_str(thinking_guide["step1_understand"], 30),
            "highlightIds": all_ids,
            "ringIds": [],
            "arcs": [],
            "groups": [],
            "crossIds": [],
        },
        {
            "caption": _clip_str(thinking_guide["step2_breakthrough"], 30),
            "highlightIds": all_ids[:2],
            "ringIds": [],
            "arcs": [],
            "groups": [{"ids": all_ids[:2], "label": "核心关系", "color": _ARC_PALETTE[1]}],
            "crossIds": [],
        },
        {
            "caption": _clip_str(thinking_guide["step3_derivation"][0], 30),
            "highlightIds": all_ids[:2],
            "ringIds": all_ids[:2],
            "arcs": [{"from": all_ids[0], "to": all_ids[1], "label": _clip_str(formula_summary or answer, 16), "color": _ARC_PALETTE[0]}],
            "groups": [],
            "crossIds": [],
        },
        {
            "caption": _clip_str(f"答：{answer}", 30),
            "highlightIds": all_ids,
            "ringIds": [all_ids[-1]],
            "arcs": [{"from": all_ids[0], "to": all_ids[-1], "label": _clip_str(answer, 16), "color": _ARC_PALETTE[2]}],
            "groups": [],
            "crossIds": [],
        },
    ]
    return {
        "backdrop": backdrop,
        "banner": banner,
        "entities": entities,
        "sceneSteps": scene_steps,
    }


def _normalize_dynamic_scene_payload(
    payload: Dict[str, Any],
    params: Dict[str, Any],
    stem: str,
    answer: str,
    formula_summary: str,
    thinking_guide: Dict[str, Any],
    repairs: List[str],
) -> Dict[str, Any]:
    src = dict(params)
    for k, v in payload.items():
        if k not in ("params", "steps"):
            src.setdefault(k, v)

    fallback = _build_dynamic_scene_fallback(stem, answer, formula_summary, thinking_guide)

    raw_backdrop = str(src.get("backdrop") or "").strip().lower()
    backdrop = raw_backdrop if raw_backdrop in _DYNAMIC_BACKDROPS else fallback["backdrop"]
    banner = _clip_str(src.get("banner"), 28, fallback["banner"])

    raw_entities = src.get("entities") if isinstance(src.get("entities"), list) else []
    norm_entities: List[Dict[str, str]] = []
    seen_ids = set()
    for idx, ent in enumerate(raw_entities[:10]):
        if not isinstance(ent, dict):
            continue
        lbl = _clip_str(ent.get("label") or ent.get("name"), 8)
        val = _clip_str(ent.get("value") or ent.get("score") or ent.get("price"), 10)
        if not lbl and not val:
            continue
        eid = _clip_str(ent.get("id"), 12, f"e{idx + 1}")
        if eid in seen_ids:
            eid = f"e{idx + 1}"
        seen_ids.add(eid)
        norm_entities.append(
            {
                "id": eid,
                "label": lbl or f"项{idx + 1}",
                "value": val,
                "emoji": _pick_entity_emoji(lbl, ent.get("emoji"), idx),
            }
        )

    used_fallback_entities = False
    if len(norm_entities) < 2:
        norm_entities = list(fallback["entities"])
        used_fallback_entities = True
        repairs.append("built_dynamic_scene_entities_fallback")

    valid_ids = {e["id"] for e in norm_entities}

    # Accept `sceneSteps` / `scene_steps` OR inline director cues placed directly on `payload.steps`
    raw_scene_steps = (
        src.get("sceneSteps")
        if isinstance(src.get("sceneSteps"), list)
        else (src.get("scene_steps") if isinstance(src.get("scene_steps"), list) else None)
    )
    if not raw_scene_steps and isinstance(payload.get("steps"), list):
        has_inline_cues = any(
            isinstance(st, dict)
            and any(k in st for k in ("highlightIds", "ringIds", "arcs", "groups", "crossIds"))
            for st in payload["steps"]
        )
        if has_inline_cues:
            raw_scene_steps = payload["steps"]

    def _clean_id_list(raw_list: Any) -> List[str]:
        if not isinstance(raw_list, list):
            return []
        out_ids: List[str] = []
        for x in raw_list:
            sx = str(x or "").strip()
            if sx in valid_ids and sx not in out_ids:
                out_ids.append(sx)
        return out_ids

    def _clean_arcs(raw_list: Any) -> List[Dict[str, str]]:
        if not isinstance(raw_list, list):
            return []
        out_arcs: List[Dict[str, str]] = []
        for a_idx, a in enumerate(raw_list[:6]):
            if not isinstance(a, dict):
                continue
            fr = str(a.get("from") or a.get("fromId") or "").strip()
            to = str(a.get("to") or a.get("toId") or "").strip()
            if fr in valid_ids and to in valid_ids and fr != to:
                out_arcs.append(
                    {
                        "from": fr,
                        "to": to,
                        "label": _clip_str(a.get("label"), 20),
                        "color": _clip_str(a.get("color"), 16, _ARC_PALETTE[a_idx % len(_ARC_PALETTE)]),
                    }
                )
        return out_arcs

    def _clean_groups(raw_list: Any) -> List[Dict[str, Any]]:
        if not isinstance(raw_list, list):
            return []
        out_grps: List[Dict[str, Any]] = []
        for g_idx, g in enumerate(raw_list[:4]):
            if not isinstance(g, dict):
                continue
            gids = _clean_id_list(g.get("ids"))
            if gids:
                out_grps.append(
                    {
                        "ids": gids,
                        "label": _clip_str(g.get("label"), 16, f"第{g_idx + 1}组"),
                        "color": _clip_str(g.get("color"), 16, _ARC_PALETTE[g_idx % len(_ARC_PALETTE)]),
                    }
                )
        return out_grps

    norm_steps: List[Dict[str, Any]] = []
    if isinstance(raw_scene_steps, list) and not used_fallback_entities:
        for st_idx, st in enumerate(raw_scene_steps[:4]):
            if not isinstance(st, dict):
                continue
            fb_cap = fallback["sceneSteps"][min(st_idx, len(fallback["sceneSteps"]) - 1)]["caption"]
            cap = _clip_str(st.get("caption") or st.get("narration"), 36, fb_cap)
            norm_steps.append(
                {
                    "caption": cap,
                    "highlightIds": _clean_id_list(st.get("highlightIds") or st.get("highlight_ids")),
                    "ringIds": _clean_id_list(st.get("ringIds") or st.get("ring_ids")),
                    "arcs": _clean_arcs(st.get("arcs")),
                    "groups": _clean_groups(st.get("groups")),
                    "crossIds": _clean_id_list(st.get("crossIds") or st.get("cross_ids")),
                }
            )

    if not norm_steps:
        norm_steps = list(fallback["sceneSteps"])
        repairs.append("built_dynamic_scene_steps_fallback")
    else:
        # Ensure exactly 4 keyframes aligned to ①②③④
        default_caps = (
            _clip_str(thinking_guide["step1_understand"], 30),
            _clip_str(thinking_guide["step2_breakthrough"], 30),
            _clip_str(thinking_guide["step3_derivation"][0], 30),
            _clip_str(f"答：{answer}", 30),
        )
        while len(norm_steps) < 4:
            last_st = norm_steps[-1]
            idx_pad = len(norm_steps)
            norm_steps.append(
                {
                    "caption": default_caps[idx_pad],
                    "highlightIds": list(last_st["highlightIds"]),
                    "ringIds": list(last_st["ringIds"]),
                    "arcs": list(last_st["arcs"]),
                    "groups": list(last_st["groups"]),
                    "crossIds": list(last_st["crossIds"]),
                }
            )
            repairs.append(f"padded_dynamic_scene_step_{idx_pad + 1}")

    return {
        "backdrop": backdrop,
        "banner": banner,
        "entities": norm_entities,
        "sceneSteps": norm_steps[:4],
    }


def _normalize_planar_payload(
    subtype: str,
    payload: Dict[str, Any],
    answer: str,
    formula_summary: str,
    thinking_guide: Dict[str, Any],
    repairs: List[str],
    stem: str = "",
) -> Dict[str, Any]:
    params = dict(payload.get("params")) if isinstance(payload.get("params"), dict) else {}
    top_extras: Dict[str, Any] = {}

    if subtype == "make_ten":
        a = max(1, min(19, int(round(_safe_num(params.get("a"), 8)))))
        b = max(1, min(19, int(round(_safe_num(params.get("b"), 5)))))
        need = max(0, 10 - a) if a < 10 else 0
        split_first = min(b, need) if need > 0 else 0
        split_rest = b - split_first
        expected_sum = a + b
        if params.get("sum") is not None and int(round(_safe_num(params.get("sum")))) != expected_sum:
            repairs.append("recomputed_make_ten_sum")
        params = {"a": a, "b": b, "split_b": [split_first, split_rest], "sum": expected_sum}
    elif subtype == "break_ten":
        minuend = max(10, min(99, int(round(_safe_num(params.get("minuend"), 15)))))
        subtrahend = max(1, min(minuend, int(round(_safe_num(params.get("subtrahend"), 8)))))
        ones = minuend % 10
        tens = minuend - ones
        expected_diff = minuend - subtrahend
        if params.get("diff") is not None and int(round(_safe_num(params.get("diff")))) != expected_diff:
            repairs.append("recomputed_break_ten_diff")
        params = {"minuend": minuend, "subtrahend": subtrahend, "split_minuend": [tens, ones], "diff": expected_diff}
    elif subtype == "clock_elapsed":
        sh = int(round(_safe_num(params.get("start_hour"), 7))) % 24
        sm = int(round(_safe_num(params.get("start_min"), 0))) % 60
        elapsed = int(round(_safe_num(params.get("elapsed_min"), 0)))
        total_min = sh * 60 + sm + elapsed
        eh = (total_min // 60) % 24
        em = total_min % 60
        if (
            params.get("end_hour") is not None
            and (int(round(_safe_num(params.get("end_hour")))) % 24 != eh or int(round(_safe_num(params.get("end_min")))) % 60 != em)
        ):
            repairs.append("recomputed_clock_end_time")
        params = {"start_hour": sh, "start_min": sm, "elapsed_min": elapsed, "end_hour": eh, "end_min": em}
    elif subtype == "ruler_measure":
        start_v = _safe_num(params.get("start_cm"), 0.0)
        end_v = _safe_num(params.get("end_cm"), max(start_v + 1.0, _safe_num(params.get("length"), 5.0)))
        if end_v < start_v:
            start_v, end_v = end_v, start_v
            repairs.append("swapped_ruler_bounds")
        params = {
            "start_cm": round(start_v, 4),
            "end_cm": round(end_v, 4),
            "length": round(end_v - start_v, 4),
            "unit": _clip_str(params.get("unit"), 8, "cm"),
        }
    elif subtype == "fraction_shade":
        total_parts = max(1, min(100, int(round(_safe_num(params.get("total_parts"), 4)))))
        shaded = max(0, min(total_parts, int(round(_safe_num(params.get("shaded_parts"), 1)))))
        fracs = params.get("fractions") if isinstance(params.get("fractions"), list) else []
        clean_fracs = []
        for f in fracs[:4]:
            if isinstance(f, dict):
                clean_fracs.append(
                    {
                        "num": int(round(_safe_num(f.get("num"), 1))),
                        "den": max(1, int(round(_safe_num(f.get("den"), total_parts)))),
                    }
                )
        if not clean_fracs:
            clean_fracs = [{"num": shaded, "den": total_parts}]
        params = {
            "fractions": clean_fracs,
            "total_parts": total_parts,
            "shaded_parts": shaded,
            "result_str": _clip_str(params.get("result_str"), 24, f"{shaded}/{total_parts}"),
        }
    elif subtype == "group_multiples":
        src = dict(params)
        for k, v in payload.items():
            if k not in ("params", "steps"):
                src.setdefault(k, v)
        raw_pairs = src.get("pairs")
        if isinstance(raw_pairs, list) and len(raw_pairs) > 0:
            norm_pairs: List[Dict[str, Any]] = []
            for item in raw_pairs[:3]:
                if not isinstance(item, dict):
                    continue
                base_c = max(1, int(round(_safe_num(item.get("baseCount", item.get("base_count")), 2))))
                group_sz = max(1, int(round(_safe_num(item.get("groupSize", item.get("group_size")), base_c))))
                raw_target = item.get("targetCount", item.get("target_count"))
                raw_groups = item.get("groups", item.get("multiple"))
                if raw_groups is not None:
                    groups = max(1, int(round(_safe_num(raw_groups, 2))))
                elif raw_target is not None:
                    groups = max(1, int(round(_safe_num(raw_target, group_sz * 2) / max(1, group_sz))))
                else:
                    groups = 2
                target_c = max(1, int(round(_safe_num(raw_target, group_sz * groups))))
                norm_pairs.append(
                    {
                        "baseLabel": _clip_str(item.get("baseLabel") or item.get("base_label"), 14, "标准量"),
                        "baseCount": base_c,
                        "targetLabel": _clip_str(item.get("targetLabel") or item.get("target_label"), 14, "比较量"),
                        "targetCount": target_c,
                        "groupSize": group_sz,
                        "groups": groups,
                        "unit": _clip_str(item.get("unit"), 8, "个"),
                    }
                )
            if not norm_pairs:
                norm_pairs = [
                    {
                        "baseLabel": "1份",
                        "baseCount": 2,
                        "targetLabel": "多份",
                        "targetCount": 6,
                        "groupSize": 2,
                        "groups": 3,
                        "unit": "个",
                    }
                ]
            params = {"pairs": norm_pairs}
            top_extras = {"pairs": norm_pairs}
        else:
            g_cnt = max(1, int(round(_safe_num(src.get("groupCount", src.get("group_count")), 3))))
            g_sz = max(1, int(round(_safe_num(src.get("groupSize", src.get("group_size")), 4))))
            tot_v = _clean_num_val(max(1.0, _safe_num(src.get("total"), float(g_cnt * g_sz))))
            is_div_raw = src.get("isDivision") if "isDivision" in src else src.get("is_division", False)
            norm_eq = {
                "mode": _clip_str(src.get("mode"), 24, "equal_groups"),
                "groupCount": g_cnt,
                "groupSize": g_sz,
                "itemLabel": _clip_str(src.get("itemLabel") or src.get("item_label"), 14, "物品"),
                "containerLabel": _clip_str(src.get("containerLabel") or src.get("container_label"), 12, "组"),
                "unit": _clip_str(src.get("unit"), 8, "个"),
                "total": tot_v,
                "isDivision": bool(is_div_raw),
                "formula": _clip_str(src.get("formula"), 64, formula_summary or answer),
            }
            params = dict(norm_eq)
            top_extras = dict(norm_eq)
    elif subtype == "object_action":
        src = dict(params)
        for k, v in payload.items():
            if k not in ("params", "steps"):
                src.setdefault(k, v)
        kind = str(src.get("actionKind") or src.get("action_kind") or "count").strip().lower()
        if kind not in ("count", "add", "sub", "compare"):
            kind = "count"
        cnt_a = _clean_num_val(max(0.0, _safe_num(src.get("countA", src.get("count_a")), 5.0)))
        cnt_b = _clean_num_val(max(0.0, _safe_num(src.get("countB", src.get("count_b")), 0.0)))
        if kind == "add":
            default_res = float(cnt_a) + float(cnt_b)
        elif kind == "sub":
            default_res = max(0.0, float(cnt_a) - float(cnt_b))
        elif kind == "compare":
            default_res = abs(float(cnt_a) - float(cnt_b))
        else:
            default_res = float(cnt_a)
        res_v = _clean_num_val(_safe_num(src.get("result"), default_res))
        norm_act: Dict[str, Any] = {
            "actionKind": kind,
            "itemLabel": _clip_str(src.get("itemLabel") or src.get("item_label"), 14, "物品"),
            "countA": cnt_a,
            "countB": cnt_b,
            "unit": _clip_str(src.get("unit"), 8, "个"),
            "result": res_v,
            "formula": _clip_str(src.get("formula"), 64, formula_summary or answer),
        }
        lbl_b = _clip_str(src.get("itemLabelB") or src.get("item_label_b"), 14, "")
        if lbl_b:
            norm_act["itemLabelB"] = lbl_b
        params = dict(norm_act)
        top_extras = dict(norm_act)
    elif subtype == "bar_compare":
        src = dict(params)
        for k, v in payload.items():
            if k not in ("params", "steps"):
                src.setdefault(k, v)
        raw_bars = src.get("bars") if isinstance(src.get("bars"), list) else []
        norm_bars: List[Dict[str, Any]] = []
        for idx, b in enumerate(raw_bars[:5]):
            if isinstance(b, dict):
                norm_bars.append(
                    {
                        "label": _clip_str(b.get("label") or b.get("name"), 16, f"数量{idx + 1}"),
                        "value": _clean_num_val(max(0.0, _safe_num(b.get("value"), 1.0))),
                    }
                )
        if not norm_bars:
            norm_bars = [{"label": "数量A", "value": 8}, {"label": "数量B", "value": 5}]
        params = {"bars": norm_bars, "unit": _clip_str(src.get("unit"), 10, "")}
        top_extras = {"bars": norm_bars, "unit": params["unit"]}
    elif subtype == "dynamic_scene":
        norm_dyn = _normalize_dynamic_scene_payload(
            payload, params, stem, answer, formula_summary, thinking_guide, repairs
        )
        params = dict(norm_dyn)
        top_extras = dict(norm_dyn)
    else:
        lo = _safe_num(params.get("min"), 0.0)
        hi = _safe_num(params.get("max"), max(lo + 10.0, 20.0))
        if hi <= lo:
            hi = lo + 10.0
            repairs.append("fixed_number_line_range")
        raw_pts = params.get("points") if isinstance(params.get("points"), list) else []
        pts = [round(_safe_num(p), 4) for p in raw_pts[:8]]
        raw_jumps = params.get("jumps") if isinstance(params.get("jumps"), list) else []
        jumps = [
            {
                "from": round(_safe_num(j.get("from")), 4),
                "to": round(_safe_num(j.get("to")), 4),
                "label": _clip_str(j.get("label"), 20),
            }
            for j in raw_jumps[:6]
            if isinstance(j, dict)
        ]
        params = {
            "min": round(lo, 4),
            "max": round(hi, 4),
            "points": pts,
            "jumps": jumps,
            "unit": _clip_str(params.get("unit"), 12, ""),
        }

    raw_steps = payload.get("steps")
    steps: List[Dict[str, str]] = []
    if isinstance(raw_steps, list):
        for st in raw_steps[:5]:
            if isinstance(st, dict):
                nar = _clip_str(st.get("narration"), 90)
                act = _clip_str(st.get("action"), 32, "highlight")
                val_lbl = _clip_str(st.get("value_label"), 36)
                if nar:
                    steps.append({"narration": nar, "action": act, "value_label": val_lbl})
    if not steps:
        steps = [
            {"narration": thinking_guide["step1_understand"][:90], "action": "understand", "value_label": "① 读懂题意"},
            {"narration": thinking_guide["step2_breakthrough"][:90], "action": "breakthrough", "value_label": "② 破题思路"},
            {"narration": thinking_guide["step3_derivation"][0][:90], "action": "demonstrate", "value_label": _clip_str(answer, 32)},
        ]
        repairs.append("filled_default_planar_steps")

    out: Dict[str, Any] = {"params": params, "steps": steps}
    if top_extras:
        out.update(top_extras)
    return out


def _normalize_spatial_payload(
    subtype: str,
    payload: Dict[str, Any],
    answer: str,
    formula_summary: str,
    thinking_guide: Dict[str, Any],
    repairs: List[str],
) -> Dict[str, Any]:
    crisp_edges = payload.get("crisp_edges")
    if crisp_edges is not True:
        crisp_edges = True
        repairs.append("enforced_crisp_edges_true")

    params = dict(payload.get("params")) if isinstance(payload.get("params"), dict) else {}

    if subtype == "cuboid_volume":
        L = max(0.1, _safe_num(params.get("length"), 3.0))
        W = max(0.1, _safe_num(params.get("width"), 2.0))
        H = max(0.1, _safe_num(params.get("height"), 2.0))
        layer_area = round(L * W, 4)
        vol = round(L * W * H, 4)
        surf = round(2.0 * (L * W + L * H + W * H), 4)
        if params.get("volume") is not None and abs(_safe_num(params.get("volume")) - vol) > 1e-3:
            repairs.append("recomputed_cuboid_volume")
        params = {
            "length": round(L, 4),
            "width": round(W, 4),
            "height": round(H, 4),
            "unit": _clip_str(params.get("unit"), 8, "cm"),
            "layer_area": layer_area,
            "volume": vol,
            "surface_area": surf,
        }
    elif subtype == "voxel_3view":
        raw_vox = payload.get("voxels") if isinstance(payload.get("voxels"), list) else params.get("voxels")
        voxels: List[List[int]] = []
        seen = set()
        if isinstance(raw_vox, list):
            for v in raw_vox[:64]:
                if isinstance(v, (list, tuple)) and len(v) == 3:
                    triple = (int(round(_safe_num(v[0]))), int(round(_safe_num(v[1]))), int(round(_safe_num(v[2]))))
                    if triple not in seen:
                        seen.add(triple)
                        voxels.append([triple[0], triple[1], triple[2]])
        if not voxels:
            voxels = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 1, 0], [1, 0, 1]]
            repairs.append("filled_default_voxels")
        params = {
            "voxels": voxels,
            "views": {
                "front": len({(x, y) for x, y, _ in voxels}),
                "top": len({(x, z) for x, _, z in voxels}),
                "right": len({(z, y) for _, y, z in voxels}),
            },
            "total_blocks": len(voxels),
        }
    elif subtype == "cube_net":
        pattern = _clip_str(params.get("pattern"), 12, "1-4-1")
        if pattern not in ("1-4-1", "2-3-1", "2-2-2", "3-3"):
            pattern = "1-4-1"
            repairs.append("normalized_cube_net_pattern")
        raw_faces = params.get("faces") if isinstance(params.get("faces"), list) else []
        faces = []
        for idx, fc in enumerate(raw_faces[:6]):
            if isinstance(fc, dict):
                g = fc.get("grid") if isinstance(fc.get("grid"), list) and len(fc.get("grid")) == 2 else [idx, 1]
                faces.append(
                    {
                        "id": _clip_str(fc.get("id"), 8, str(idx + 1)),
                        "label": _clip_str(fc.get("label"), 12, str(idx + 1)),
                        "grid": [int(round(_safe_num(g[0]))), int(round(_safe_num(g[1])))],
                    }
                )
        if len(faces) != 6:
            default_grid = [(1, 0), (0, 1), (1, 1), (2, 1), (3, 1), (1, 2)]
            faces = [{"id": str(i + 1), "label": str(i + 1), "grid": [gx, gy]} for i, (gx, gy) in enumerate(default_grid)]
            repairs.append("filled_6_cube_net_faces")
        opp = params.get("opposite_pairs") if isinstance(params.get("opposite_pairs"), list) else [["1", "6"], ["2", "4"], ["3", "5"]]
        params = {"pattern": pattern, "faces": faces, "opposite_pairs": opp[:3]}
    else:
        def _norm_side(raw: Any) -> List[Dict[str, Any]]:
            out = []
            if isinstance(raw, list):
                for item in raw[:6]:
                    if isinstance(item, dict):
                        out.append(
                            {
                                "label": _clip_str(item.get("label"), 20, "砝码"),
                                "weight": round(max(0.0, _safe_num(item.get("weight"), 1.0)), 4),
                                "count": max(1, int(round(_safe_num(item.get("count"), 1)))),
                            }
                        )
            return out

        left_items = _norm_side(params.get("left_items")) or [{"label": "左侧物体", "weight": 1.0, "count": 5}]
        right_items = _norm_side(params.get("right_items")) or [{"label": "右侧砝码", "weight": 1.0, "count": 5}]
        delta = round(
            sum(x["weight"] * x["count"] for x in right_items) - sum(x["weight"] * x["count"] for x in left_items),
            4,
        )
        params = {"left_items": left_items, "right_items": right_items, "delta": delta, "balanced": abs(delta) < 1e-4}

    raw_cams = payload.get("camera_steps")
    valid_cams = ("iso_45", "front", "top", "right", "explode", "fold", "balance")
    camera_steps: List[Dict[str, str]] = []
    if isinstance(raw_cams, list):
        for st in raw_cams[:5]:
            if isinstance(st, dict):
                cam = str(st.get("camera") or "iso_45").strip().lower()
                if cam not in valid_cams:
                    cam = "iso_45"
                nar = _clip_str(st.get("narration"), 90)
                focus = _clip_str(st.get("focus"), 32, "整体结构")
                if nar:
                    camera_steps.append({"camera": cam, "narration": nar, "focus": focus})
    if not camera_steps:
        camera_steps = [
            {"camera": "iso_45", "narration": thinking_guide["step1_understand"][:90], "focus": "① 读懂题意"},
            {"camera": "explode", "narration": thinking_guide["step2_breakthrough"][:90], "focus": "② 破题思路"},
            {"camera": "front", "narration": thinking_guide["step3_derivation"][0][:90], "focus": "③ 分步推演"},
        ]
        repairs.append("filled_default_camera_steps")

    return {"crisp_edges": crisp_edges, "params": params, "camera_steps": camera_steps}


def _normalize_story_payload(
    subtype: str,
    payload: Dict[str, Any],
    answer: str,
    formula_summary: str,
    thinking_guide: Dict[str, Any],
    repairs: List[str],
) -> Dict[str, Any]:
    params = dict(payload.get("params")) if isinstance(payload.get("params"), dict) else {}

    if subtype == "head_legs_lift":
        heads = max(1, int(round(_safe_num(params.get("heads"), 5))))
        legs = max(2 * heads, int(round(_safe_num(params.get("legs"), 14))))
        if (legs - 2 * heads) % 2 == 0 and 2 * heads <= legs <= 4 * heads:
            rabbits = (legs - 2 * heads) // 2
            chickens = heads - rabbits
            if (
                params.get("chickens") is not None
                and (int(round(_safe_num(params.get("chickens")))) != chickens or int(round(_safe_num(params.get("rabbits")))) != rabbits)
            ):
                repairs.append("recomputed_head_legs_counts")
        else:
            rabbits = max(0, min(heads, int(round(_safe_num(params.get("rabbits"), 2)))))
            chickens = heads - rabbits
            legs = 2 * chickens + 4 * rabbits
            repairs.append("reconciled_head_legs_equation")
        params = {"heads": heads, "legs": legs, "chickens": chickens, "rabbits": rabbits}
    elif subtype == "periodic_climb":
        total = max(1.0, _safe_num(params.get("total_height"), 10.0))
        up = max(0.1, _safe_num(params.get("up"), 3.0))
        down = max(0.0, _safe_num(params.get("down"), 2.0))
        if up > down:
            net = round(up - down, 4)
            cycles = 1 if up >= total else int(math.ceil((total - up) / net)) + 1
        else:
            net = round(max(1.0, _safe_num(params.get("net_per_cycle"), 1.0)), 4)
            cycles = max(1, int(round(_safe_num(params.get("cycles"), math.ceil(total / net)))))
        if params.get("cycles") is not None and int(round(_safe_num(params.get("cycles")))) != cycles and up > down:
            repairs.append("recomputed_periodic_cycles")
        params = {
            "total_height": round(total, 4),
            "up": round(up, 4),
            "down": round(down, 4),
            "net_per_cycle": net,
            "cycles": cycles,
            "unit": _clip_str(params.get("unit"), 8, "米"),
        }
    elif subtype == "meet_chase":
        dist = max(0.1, _safe_num(params.get("distance"), 100.0))
        va = max(0.1, _safe_num(params.get("speed_a"), 12.0))
        vb = max(0.0, _safe_num(params.get("speed_b"), 8.0))
        mc_mode = str(params.get("mode") or "meet").strip().lower()
        if mc_mode not in ("meet", "chase", "bridge"):
            mc_mode = "meet"
        denom = (va + vb) if mc_mode == "meet" else (abs(va - vb) if mc_mode == "chase" and abs(va - vb) > 1e-6 else va)
        t_val = round(dist / max(1e-6, denom), 4)
        if params.get("time") is not None and abs(_safe_num(params.get("time")) - t_val) > 1e-2:
            repairs.append("recomputed_meet_chase_time")
        params = {
            "distance": round(dist, 4),
            "speed_a": round(va, 4),
            "speed_b": round(vb, 4),
            "mode": mc_mode,
            "time": t_val,
            "unit": _clip_str(params.get("unit"), 12, "分钟"),
        }
    else:
        p1 = max(1, int(round(_safe_num(params.get("first_pos"), 3))))
        p2 = max(1, int(round(_safe_num(params.get("second_pos"), 8))))
        if p1 > p2:
            p1, p2 = p2, p1
        between = max(0, p2 - p1 - 1)
        total_q = max(p2, int(round(_safe_num(params.get("total"), p2))))
        if params.get("between_count") is not None and int(round(_safe_num(params.get("between_count")))) != between:
            repairs.append("recomputed_queue_between")
        params = {"first_pos": p1, "second_pos": p2, "between_count": between, "total": total_q}

    raw_acts = payload.get("acts") if isinstance(payload.get("acts"), list) else []
    acts: List[Dict[str, Any]] = []
    default_titles = ("第1幕·读懂情境", "第2幕·破题关键", "第3幕·动态推演", "第4幕·避坑收官")
    default_nars = (
        thinking_guide["step1_understand"],
        thinking_guide["step2_breakthrough"],
        "；".join(thinking_guide["step3_derivation"][:2]),
        thinking_guide["step4_takeaway"],
    )
    for idx in range(4):
        src = raw_acts[idx] if idx < len(raw_acts) and isinstance(raw_acts[idx], dict) else {}
        if idx >= len(raw_acts):
            repairs.append(f"padded_story_act_{idx + 1}")
        acts.append(
            {
                "act": idx + 1,
                "title": _clip_str(src.get("title"), 24, default_titles[idx]),
                "visual_cue": _clip_str(src.get("visual_cue"), 48, f"镜头推演第{idx + 1}幕"),
                "narration": _clip_str(src.get("narration"), 88, default_nars[idx]),
                "state": src.get("state") if isinstance(src.get("state"), dict) else {},
            }
        )

    fc_raw = payload.get("formula_card") if isinstance(payload.get("formula_card"), dict) else {}
    formula_card = {
        "title": _clip_str(fc_raw.get("title"), 28, "方法口诀与避坑卡"),
        "formula": _clip_str(fc_raw.get("formula"), 84, formula_summary or answer),
        "trap_warning": _clip_str(fc_raw.get("trap_warning"), 76, thinking_guide["step4_takeaway"][:76]),
        "answer": _clip_str(fc_raw.get("answer"), 56, answer),
    }

    return {"params": params, "acts": acts, "formula_card": formula_card}


def validate_and_normalize_multimodal_spec(spec: Dict[str, Any]) -> Dict[str, Any]:
    """
    Validates and deterministically normalizes a `MultimodalLessonSpec` dict:
    - Enforces valid `render_mode`, `subtype`, top-level `thinking_guide` (4-step heuristic),
      top-level `socratic_quiz` (mirrored into `whiteboard_tutor.payload.socratic_quiz`),
      and strict numeric consistency across all 4 engines.
    - Flags `meta.has_placeholder` if any banned generic boilerplate string slipped in.
    """
    if not isinstance(spec, dict):
        raise ValueError("MultimodalLessonSpec must be a JSON object (dict)")

    stem = _clip_str(spec.get("stem") or spec.get("question") or spec.get("stemText"), 220)
    title = _clip_str(spec.get("title"), 42, stem[:18] if stem else "")
    if not stem and not title:
        raise ValueError("MultimodalLessonSpec requires non-empty 'stem' or 'title'")
    if not stem:
        stem = title

    repairs: List[str] = []
    raw_mode = str(spec.get("render_mode") or "").strip()
    if raw_mode not in RENDER_MODES:
        routed = classify_problem_render_mode_py(stem)
        render_mode = routed["category"]
        repairs.append(f"repaired_render_mode:{raw_mode or 'missing'}->{render_mode}")
    else:
        render_mode = raw_mode

    raw_sub = str(spec.get("subtype") or "").strip()
    if raw_sub not in MODE_SUBTYPES[render_mode]:
        subtype = _refine_subtype(render_mode, stem, None)
        repairs.append(f"repaired_subtype:{raw_sub or 'missing'}->{subtype}")
    else:
        subtype = raw_sub

    answer = _clip_str(spec.get("answer"), 100, "见分步推导")
    formula_summary = _clip_str(spec.get("formula_summary"), 110, answer)
    raw_payload = spec.get("payload") if isinstance(spec.get("payload"), dict) else {}

    thinking_guide = _normalize_thinking_guide(
        spec.get("thinking_guide"),
        stem=stem,
        title=title,
        answer=answer,
        formula_summary=formula_summary,
        repairs=repairs,
    )

    raw_quiz = spec.get("socratic_quiz") if isinstance(spec.get("socratic_quiz"), dict) else raw_payload.get("socratic_quiz")
    socratic_quiz = _normalize_socratic_quiz(raw_quiz, answer, thinking_guide["step4_takeaway"], repairs)

    if render_mode == "whiteboard_tutor":
        norm_payload = _normalize_whiteboard_payload(
            raw_payload, stem, answer, formula_summary, thinking_guide, socratic_quiz, repairs
        )
    elif render_mode == "planar_25d":
        norm_payload = _normalize_planar_payload(
            subtype, raw_payload, answer, formula_summary, thinking_guide, repairs, stem=stem
        )
    elif render_mode == "spatial_3d":
        norm_payload = _normalize_spatial_payload(subtype, raw_payload, answer, formula_summary, thinking_guide, repairs)
    else:
        norm_payload = _normalize_story_payload(subtype, raw_payload, answer, formula_summary, thinking_guide, repairs)

    existing_meta = dict(spec.get("meta")) if isinstance(spec.get("meta"), dict) else {}
    normalized: Dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "render_mode": render_mode,
        "subtype": subtype,
        "title": title,
        "stem": stem,
        "answer": answer,
        "formula_summary": formula_summary,
        "thinking_guide": thinking_guide,
        "socratic_quiz": socratic_quiz,
        "payload": norm_payload,
    }
    est_tokens = estimate_token_count(normalized)
    existing_meta["estimated_tokens"] = est_tokens
    existing_meta["has_placeholder"] = has_any_placeholder(normalized)
    if repairs:
        existing_meta["repairs"] = repairs
    normalized["meta"] = existing_meta
    return normalized


# ---------------------------------------------------------------------------
# 4. Gold-Medal Elementary Math Tutor Compact LLM Prompt Builder
# ---------------------------------------------------------------------------

_COMMON_THINKING_SKELETON = (
    '"thinking_guide":{'
    '"key_clues":["条件1","条件2","所求"],'
    '"step1_understand":"<=36字已知与所求",'
    '"step2_breakthrough":"<=48字核心思路",'
    '"step3_derivation":["① <=36字分步算式","② <=36字分步算式"],'
    '"step4_takeaway":"<=42字口诀+答案"},'
    '"socratic_quiz":{"question":"易错点提问","options":["正确","干扰1","干扰2"],"answer":"正确","explanation":"<=32字解析"}'
)

_MODE_PAYLOAD_SKELETONS: Dict[str, str] = {
    "whiteboard_tutor": (
        '{"schema_version":"1.1","render_mode":"whiteboard_tutor",'
        '"subtype":"compare_eq|vertical_arith|clever_calc|fill_blank|word_board",'
        '"title":"<=14字","stem":"精简题干","answer":"完整准确答案","formula_summary":"核心算式",'
        f"{_COMMON_THINKING_SKELETON},"
        '"payload":{"clean_items":["净排算式或条件"],"board_steps":['
        '{"narration":"①读懂题意口播","board_line":"圈出已知与所求","highlight":"关键词","annotation":{"type":"underline","target":"关键词","label":"①读懂题意"}},'
        '{"narration":"②破题思路口播(为什么这么想)","board_line":"先算…再算…","highlight":"思路词","annotation":{"type":"arc","target":"思路词","label":"②破题思路"}},'
        '{"narration":"③分步推演口播","board_line":"核心算式=结果","highlight":"结果","annotation":{"type":"carry","target":"结果","label":"③分步推演"}},'
        '{"narration":"④避坑口诀与答语","board_line":"答：完整答案","highlight":"答案","annotation":{"type":"check","target":"答案","label":"④避坑口诀"}}]}}'
    ),
    "planar_25d": (
        '{"schema_version":"1.1","render_mode":"planar_25d",'
        '"subtype":"make_ten|break_ten|clock_elapsed|ruler_measure|fraction_shade|number_line|group_multiples|object_action|bar_compare|dynamic_scene",'
        '"title":"<=14字","stem":"精简题干","answer":"准确答案","formula_summary":"核心算式",'
        f"{_COMMON_THINKING_SKELETON},"
        '"payload":{"说明":"按subtype填动画参数(见下)",'
        '"steps":[{"narration":"<=32字口播","action":"understand|breakthrough|demonstrate|summary","value_label":"标签"}]}}'
    ),
    "spatial_3d": (
        '{"schema_version":"1.1","render_mode":"spatial_3d",'
        '"subtype":"voxel_3view|cuboid_volume|cube_net|scale_balance",'
        '"title":"<=14字","stem":"精简题干","answer":"完整准确答案","formula_summary":"核心公式",'
        f"{_COMMON_THINKING_SKELETON},"
        '"payload":{"crisp_edges":true,'
        '"params":{"说明":"按subtype填voxels[[x,y,z]]或length/width/height/volume或pattern/faces[6]/opposite_pairs或left_items/right_items/delta"},'
        '"camera_steps":[{"camera":"iso_45|front|top|right|explode|fold|balance","narration":"结合3D视角讲清思路","focus":"聚焦点"}]}}'
    ),
    "story_cinema": (
        '{"schema_version":"1.1","render_mode":"story_cinema",'
        '"subtype":"periodic_climb|head_legs_lift|meet_chase|queue_between",'
        '"title":"<=14字","stem":"精简题干","answer":"完整准确答案","formula_summary":"核心公式",'
        f"{_COMMON_THINKING_SKELETON},"
        '"payload":{"params":{"说明":"按subtype填精确数值参数并验算闭合"},'
        '"acts":[{"act":1,"title":"<=10字","visual_cue":"画面动作","narration":"<=35字旁白","state":{}}],'
        '"formula_card":{"title":"口诀总结","formula":"公式","trap_warning":"<=28字避坑","answer":"答案"}}}'
    ),
}

_PLANAR_25D_EXTRA_SPEC = (
    "\n5) payload必填：\n"
    '- dynamic_scene(套圈/配对/凑钱/应用题)：{"backdrop":"carnival|meadow|shop|classroom|track","banner":"<=20字",'
    '"entities":[{"id":"e1","label":"小鹿","value":"11分","emoji":"🦌"}],'
    '"sceneSteps":[{"caption":"<=26字","highlightIds":["e1","e8"],"ringIds":["e1","e8"],'
    '"arcs":[{"from":"e1","to":"e8","label":"11+41=52","color":"#ef4444"}],'
    '"groups":[{"ids":["e1"],"label":"组","color":"#2563eb"}],"crossIds":["e2"]}]}'
    '(2~10项,sceneSteps4步,2~3步必用ringIds+arcs或groups)\n'
    '- group_multiples：{"pairs":[{"baseLabel":"松鼠","baseCount":2,"targetLabel":"小鸡","targetCount":8,"groupSize":2,"groups":4,"unit":"只"}]}'
    '或{"mode":"equal_groups","groupCount":4,"groupSize":6,"itemLabel":"钢笔","unit":"支","total":24,"isDivision":true}\n'
    '- object_action：{"actionKind":"count|add|sub|compare","itemLabel":"苹果","countA":9,"countB":5,"unit":"个","result":4}'
)


def build_multimodal_llm_prompt(
    question_text: str,
    routed_mode: Optional[str] = None,
    *,
    title: Optional[str] = None,
    known_answer: Optional[str] = None,
    known_equations: Optional[Sequence[str]] = None,
) -> Dict[str, Any]:
    """
    Builds a compact, mode-specific Gold-Medal Elementary Math Teacher prompt enforcing
    concise kid-friendly animated pedagogy (`thinking_guide` + `socratic_quiz` + mode payload).
    """
    clean_q = (question_text or "").strip()
    if routed_mode in RENDER_MODES:
        mode = str(routed_mode)
    else:
        mode = classify_problem_render_mode_py(clean_q)["category"]

    skeleton = _MODE_PAYLOAD_SKELETONS[mode]
    extra_spec = _PLANAR_25D_EXTRA_SPEC if mode == "planar_25d" else ""
    system_prompt = (
        "你是金牌小学数学动画讲题名师。这是给小学生看的动画讲题，严禁写长篇大论纯文字！只输出单个合法JSON，禁Markdown。\n"
        "红线：1) thinking_guide四步短小精炼、口语好听；"
        "2) 严禁出现任何空话套话，紧扣本题数字；"
        "3) 数字、单位与计算100%准确；"
        "4) 严格按以下JSON输出：\n"
        f"{skeleton}"
        f"{extra_spec}"
    )

    user_parts = []
    if title and title.strip():
        user_parts.append(f"标题：{title.strip()}")
    user_parts.append(f"题目：{clean_q}")
    if known_answer and not is_generic_placeholder(known_answer):
        user_parts.append(f"参考核验答案（如与题意一致请保留）：{known_answer.strip()[:100]}")
    if known_equations:
        real_eqs = [str(e).strip() for e in known_equations if str(e).strip() and not is_generic_placeholder(e)]
        if real_eqs:
            user_parts.append("参考算式：" + "；".join(real_eqs[:3])[:120])
    user_prompt = "\n".join(user_parts)

    prompt_tokens = estimate_token_count(system_prompt) + estimate_token_count(user_prompt)
    return {
        "routed_mode": mode,
        "system": system_prompt,
        "user": user_prompt,
        "prompt_tokens": prompt_tokens,
        "expected_output_tokens": [220, 450],
    }


# ---------------------------------------------------------------------------
# 5. Fast Ark Live Generator + Local Instant Fallback Compiler (for `server/api.py`)
# ---------------------------------------------------------------------------

def _extract_json_object_from_text(raw_text: str) -> Optional[Dict[str, Any]]:
    text = (raw_text or "").strip()
    if not text:
        return None
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text)
        text = re.sub(r"\s*```$", "", text).strip()
    try:
        parsed = json.loads(text)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        pass
    first = text.find("{")
    last = text.rfind("}")
    if first != -1 and last > first:
        candidate = text[first : last + 1]
        try:
            parsed = json.loads(candidate)
            return parsed if isinstance(parsed, dict) else None
        except json.JSONDecodeError:
            # Safely balance 1-2 missing trailing closing braces if the model omitted outer `}`
            stack: List[str] = []
            in_str = False
            esc = False
            for ch in candidate:
                if in_str:
                    if esc:
                        esc = False
                    elif ch == "\\":
                        esc = True
                    elif ch == '"':
                        in_str = False
                else:
                    if ch == '"':
                        in_str = True
                    elif ch == "{":
                        stack.append("}")
                    elif ch == "[":
                        stack.append("]")
                    elif ch in ("}", "]") and stack and stack[-1] == ch:
                        stack.pop()
            if not in_str and 1 <= len(stack) <= 2 and all(c == "}" for c in stack):
                try:
                    parsed = json.loads(candidate + "".join(stack))
                    return parsed if isinstance(parsed, dict) else None
                except json.JSONDecodeError:
                    return None
    return None


def is_forbidden_volcengine_endpoint(url: Optional[str]) -> bool:
    """
    Hard guard enforcing the user's permanent policy:
    NEVER call Volcengine Ark (`volces.com` / `volcengine.com`) for math solving or batch generation.
    """
    low = str(url or "").strip().lower()
    if not low:
        return False
    return any(dom in low for dom in FORBIDDEN_SOLVER_DOMAINS)


def _normalize_chat_completions_url(raw_url: str) -> str:
    url = raw_url.strip().rstrip("/")
    if not url:
        return ""
    if url.endswith("/chat/completions"):
        return url
    return url + "/chat/completions"


def resolve_non_volcengine_solver_config(
    *,
    api_key: Optional[str] = None,
    model: Optional[str] = None,
    base_url: Optional[str] = None,
) -> Optional[Dict[str, str]]:
    """
    Resolves an OpenAI-compatible NON-Volcengine solver provider strictly in priority order:
      1. Explicit arguments (`api_key` + non-Volcengine `base_url`)
      2. `POPBOOK_SOLVER_API_KEY` + `POPBOOK_SOLVER_BASE_URL` + `POPBOOK_SOLVER_MODEL`
      3. `DASHSCOPE_API_KEY` (Alibaba Bailian Qwen, OpenAI-compatible)
      4. `DEEPSEEK_API_KEY` (DeepSeek API)
      5. `OPENAI_API_KEY` (OpenAI API)

    IRON RULE: NEVER reads `ARK_API_KEY` / `ARK_BASE_URL` / `ARK_VLM_MODEL` and ALWAYS
    rejects any `base_url` containing `volces.com` / `volcengine.com`.
    """
    def _valid_non_dummy_key(k: Optional[str]) -> str:
        val = str(k or "").strip()
        if not val or val.lower().startswith(("dummy", "test", "mock", "fake")):
            return ""
        return val

    # 1) Explicit caller override (must specify a non-Volcengine base_url)
    if api_key is not None or base_url is not None:
        exp_url = _normalize_chat_completions_url(
            str(base_url or os.environ.get("POPBOOK_SOLVER_BASE_URL") or "").strip()
        )
        if is_forbidden_volcengine_endpoint(exp_url):
            return None
        exp_key = str(api_key or "").strip()
        if exp_key and exp_url:
            exp_model = str(model or os.environ.get("POPBOOK_SOLVER_MODEL") or "qwen-plus").strip()
            return {"provider": "custom_openai_compat", "api_key": exp_key, "base_url": exp_url, "model": exp_model}

    # 2) Unified custom solver env vars (`POPBOOK_SOLVER_*`)
    pb_key = _valid_non_dummy_key(os.environ.get("POPBOOK_SOLVER_API_KEY"))
    pb_url_raw = str(os.environ.get("POPBOOK_SOLVER_BASE_URL") or "").strip()
    if pb_key and pb_url_raw:
        pb_url = _normalize_chat_completions_url(pb_url_raw)
        if not is_forbidden_volcengine_endpoint(pb_url):
            pb_model = str(model or os.environ.get("POPBOOK_SOLVER_MODEL") or "qwen-plus").strip()
            return {"provider": "popbook_solver", "api_key": pb_key, "base_url": pb_url, "model": pb_model}

    # 3) Alibaba Bailian DashScope (`DASHSCOPE_API_KEY`)
    ds_key = _valid_non_dummy_key(os.environ.get("DASHSCOPE_API_KEY"))
    if ds_key:
        ds_url = _normalize_chat_completions_url(
            str(os.environ.get("DASHSCOPE_BASE_URL") or DEFAULT_DASHSCOPE_ENDPOINT)
        )
        if not is_forbidden_volcengine_endpoint(ds_url):
            ds_model = str(
                model
                or os.environ.get("DASHSCOPE_SOLVER_MODEL")
                or "qwen3.8-flash"
            ).strip() or "qwen3.8-flash"
            return {"provider": "dashscope", "api_key": ds_key, "base_url": ds_url, "model": ds_model}

    # 4) DeepSeek (`DEEPSEEK_API_KEY`)
    dp_key = _valid_non_dummy_key(os.environ.get("DEEPSEEK_API_KEY"))
    if dp_key:
        dp_url = _normalize_chat_completions_url(
            str(os.environ.get("DEEPSEEK_BASE_URL") or DEFAULT_DEEPSEEK_ENDPOINT)
        )
        if not is_forbidden_volcengine_endpoint(dp_url):
            dp_model = str(model or os.environ.get("DEEPSEEK_MODEL") or "deepseek-chat").strip()
            return {"provider": "deepseek", "api_key": dp_key, "base_url": dp_url, "model": dp_model}

    # 5) OpenAI (`OPENAI_API_KEY`)
    oa_key = _valid_non_dummy_key(os.environ.get("OPENAI_API_KEY"))
    if oa_key:
        oa_url = _normalize_chat_completions_url(
            str(os.environ.get("OPENAI_BASE_URL") or DEFAULT_OPENAI_ENDPOINT)
        )
        if not is_forbidden_volcengine_endpoint(oa_url):
            oa_model = str(model or os.environ.get("OPENAI_MODEL") or "gpt-4o-mini").strip()
            return {"provider": "openai", "api_key": oa_key, "base_url": oa_url, "model": oa_model}

    return None


def generate_multimodal_spec_via_llm(
    question_text: str,
    routed_mode: Optional[str] = None,
    *,
    title: Optional[str] = None,
    known_answer: Optional[str] = None,
    known_equations: Optional[Sequence[str]] = None,
    api_key: Optional[str] = None,
    model: Optional[str] = None,
    endpoint: Optional[str] = None,
    timeout: float = 24.0,
    max_tokens: int = 2600,
) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    """
    Calls a NON-Volcengine OpenAI-compatible LLM (`POPBOOK_SOLVER_*`, `DASHSCOPE_API_KEY`,
    `DEEPSEEK_API_KEY`, or `OPENAI_API_KEY`) to generate a validated 4-step heuristic
    `MultimodalLessonSpec`.

    PERMANENT HARD RULE: Strictly forbids Volcengine Ark (`volces.com` / `ARK_API_KEY`)!
    Never logs secrets; returns `(spec_or_None, telemetry_dict)`.
    """
    t0 = time.perf_counter()
    if endpoint and is_forbidden_volcengine_endpoint(endpoint):
        return None, {"ok": False, "error": "forbidden_volcengine_api", "latency_ms": 0.0}

    cfg = resolve_non_volcengine_solver_config(api_key=api_key, model=model, base_url=endpoint)
    if cfg is None:
        # Surface explicit forbidden error if caller configured a volces.com URL via env var
        env_pb_url = str(os.environ.get("POPBOOK_SOLVER_BASE_URL") or "").strip()
        if env_pb_url and is_forbidden_volcengine_endpoint(env_pb_url):
            return None, {"ok": False, "error": "forbidden_volcengine_api", "latency_ms": 0.0}
        return None, {"ok": False, "error": "missing_non_volcengine_solver_api_key", "latency_ms": 0.0}

    key = cfg["api_key"]
    mdl = cfg["model"]
    url = cfg["base_url"]
    if is_forbidden_volcengine_endpoint(url):
        return None, {"ok": False, "error": "forbidden_volcengine_api", "latency_ms": 0.0}

    prompt_pkg = build_multimodal_llm_prompt(
        question_text,
        routed_mode=routed_mode,
        title=title,
        known_answer=known_answer,
        known_equations=known_equations,
    )
    req_body: Dict[str, Any] = {
        "model": mdl,
        "messages": [
            {"role": "system", "content": prompt_pkg["system"]},
            {"role": "user", "content": prompt_pkg["user"]},
        ],
        "temperature": 0.15,
        "max_tokens": max_tokens,
        "response_format": {"type": "json_object"},
    }
    if "dashscope.aliyuncs.com" in url.lower():
        req_body["enable_thinking"] = False

    def _post_llm(body_dict: Dict[str, Any]) -> str:
        r = urllib.request.Request(
            url,
            data=json.dumps(body_dict, ensure_ascii=False).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {key}",
            },
            method="POST",
        )
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            return resp.read().decode("utf-8", errors="replace")

    try:
        try:
            raw_bytes = _post_llm(req_body)
        except urllib.error.HTTPError as http_exc:
            if http_exc.code == 400 and ("response_format" in req_body or "enable_thinking" in req_body):
                plain_body = dict(req_body)
                plain_body.pop("response_format", None)
                plain_body.pop("enable_thinking", None)
                raw_bytes = _post_llm(plain_body)
            else:
                raise
        resp_json = json.loads(raw_bytes)
        choices = resp_json.get("choices") or []
        content = ""
        if choices and isinstance(choices[0], dict):
            msg = choices[0].get("message") or {}
            content = str(msg.get("content") or "")
        usage = resp_json.get("usage") or {}
        in_tok = int(usage.get("prompt_tokens") or prompt_pkg["prompt_tokens"])
        out_tok = int(usage.get("completion_tokens") or estimate_token_count(content))
        parsed = _extract_json_object_from_text(content)
        if parsed is None:
            return None, {
                "ok": False,
                "error": "invalid_json_output",
                "provider": cfg["provider"],
                "model": mdl,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }
        parsed.setdefault("stem", question_text.strip()[:220])
        if title and not parsed.get("title"):
            parsed["title"] = title.strip()[:42]
        parsed["render_mode"] = prompt_pkg["routed_mode"]
        parsed.setdefault("meta", {})
        if isinstance(parsed["meta"], dict):
            parsed["meta"]["compiler_tier"] = "llm_solver"
            parsed["meta"]["llm_provider"] = cfg["provider"]
            parsed["meta"]["llm_model"] = mdl
        spec = validate_and_normalize_multimodal_spec(parsed)
        if spec["meta"].get("has_placeholder"):
            return None, {
                "ok": False,
                "error": "placeholder_detected_in_llm_output",
                "provider": cfg["provider"],
                "model": mdl,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }
        return spec, {
            "ok": True,
            "provider": cfg["provider"],
            "model": mdl,
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }
    except urllib.error.HTTPError as exc:
        return None, {
            "ok": False,
            "error": f"http_{exc.code}",
            "provider": cfg["provider"],
            "model": mdl,
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }
    except Exception as exc:
        return None, {
            "ok": False,
            "error": type(exc).__name__,
            "provider": cfg["provider"],
            "model": mdl,
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }


def generate_multimodal_spec_via_ark(
    question_text: str,
    routed_mode: Optional[str] = None,
    *,
    title: Optional[str] = None,
    known_answer: Optional[str] = None,
    known_equations: Optional[Sequence[str]] = None,
    api_key: Optional[str] = None,
    model: Optional[str] = None,
    endpoint: Optional[str] = None,
    timeout: float = 24.0,
    max_tokens: int = 2600,
) -> Tuple[Optional[Dict[str, Any]], Dict[str, Any]]:
    """
    Backward-compatible alias for `generate_multimodal_spec_via_llm`.
    PERMANENT POLICY: Strictly refuses Volcengine Ark (`volces.com` / `ARK_API_KEY`)!
    """
    return generate_multimodal_spec_via_llm(
        question_text,
        routed_mode=routed_mode,
        title=title,
        known_answer=known_answer,
        known_equations=known_equations,
        api_key=api_key,
        model=model,
        endpoint=endpoint,
        timeout=timeout,
        max_tokens=max_tokens,
    )


def compile_item_to_multimodal_spec(
    item: Dict[str, Any],
    *,
    solution: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """
    Fast deterministic local synthesis of a 4-step heuristic `MultimodalLessonSpec` from a
    bank item or live `solution` dict (0 ms, 0 network calls — safe online fallback whenever
    an item has no precompiled `multimodalSpec` or Ark API is unconfigured/timed out).
    """
    stem = str(
        item.get("normalized_stem")
        or item.get("stemText")
        or item.get("stem_text")
        or item.get("stem")
        or ""
    ).strip()
    title = str(item.get("title") or (solution or {}).get("title") or stem[:18] or "互动数学讲题").strip()
    if not stem:
        stem = title

    engine_hint = item.get("engine_type") or item.get("engineType")
    decision = classify_problem_render_mode_py(f"{title}：{stem}", engine_hint=engine_hint)
    mode = decision["category"]
    subtype = decision["subtype"]

    truth = item.get("solved_truth") if isinstance(item.get("solved_truth"), dict) else {}
    sol = solution if isinstance(solution, dict) else (item.get("solution") if isinstance(item.get("solution"), dict) else {})

    raw_eqs = truth.get("equationLines") or sol.get("equationLines") or item.get("equationLines") or []
    real_eqs = [str(e).strip() for e in raw_eqs if str(e).strip() and not is_generic_placeholder(e)]

    summary_cand = str(
        truth.get("summaryText")
        or sol.get("summaryText")
        or item.get("summaryText")
        or ""
    ).strip()
    full_cand = str(
        truth.get("fullAnswerText")
        or sol.get("fullAnswerText")
        or item.get("fullAnswerText")
        or ""
    ).strip()
    answer = (
        summary_cand
        if summary_cand and not is_generic_placeholder(summary_cand)
        else (real_eqs[-1] if real_eqs else (full_cand if full_cand and not is_generic_placeholder(full_cand) else "见分步推导"))
    )
    formula_summary = real_eqs[-1] if real_eqs else answer

    clues = extract_key_clues_from_stem(stem, title)
    raw_steps = sol.get("steps") if isinstance(sol.get("steps"), list) else []
    clean_steps = [
        st for st in raw_steps
        if isinstance(st, dict) and str(st.get("narration") or st.get("text") or "").strip()
        and not is_generic_placeholder(st.get("narration") or st.get("text"))
    ]

    if clean_steps:
        step1_u = _clip_str(clean_steps[0].get("narration") or clean_steps[0].get("text"), 105)
        step2_b = (
            _clip_str(clean_steps[1].get("narration") or clean_steps[1].get("text"), 115)
            if len(clean_steps) >= 2
            else f"先围绕「{'、'.join(clues[:2])}」理清数量关系，按顺序一步步推导不遗漏。"
        )
        deriv = [
            f"① {st.get('title') or '核心推演'}：{st.get('formula') or st.get('narration') or st.get('text')}"[:92]
            for st in clean_steps[:3]
            if (st.get("formula") or st.get("narration") or st.get("text"))
        ]
    else:
        step1_u = f"先读清题目给出的「{'、'.join(clues[:3])}」，明确已知条件和最后要求的问题。"
        step2_b = f"先想清楚各数量之间是合起来、求相差还是按份算，再逐步列出算式求出 {answer[:28]}。"
        deriv = [
            f"① 第{idx + 1}步计算：{eq}"[:92]
            for idx, eq in enumerate(real_eqs[:3])
        ] or [f"① 按题意列式求得：{answer[:64]}"]

    step4_t = f"做完把结果代回题目核对数字与单位，避免算错或漏答。答：{answer[:48]}。"
    socratic_quiz_raw: Dict[str, Any] = {
        "question": f"按上面的四步思路，这道「{title[:12]}」得出的关键结果是？",
        "options": [answer.split("；")[0].split("，")[0][:32]],
        "answer": answer.split("；")[0].split("，")[0][:32],
        "explanation": f"根据分步推演：{formula_summary[:48]}，所以选 {answer.split('；')[0].split('，')[0][:20]}。",
    }
    initial_payload: Dict[str, Any] = {}

    # Enrich offline `planar_25d / dynamic_scene` pairing problems when no pre-verified answer exists
    if mode == "planar_25d" and subtype == "dynamic_scene" and not clean_steps and answer == "见分步推导":
        dyn_probe = _build_dynamic_scene_fallback(
            stem,
            answer,
            formula_summary,
            {
                "key_clues": clues,
                "step1_understand": step1_u,
                "step2_breakthrough": step2_b,
                "step3_derivation": deriv,
                "step4_takeaway": step4_t,
            },
        )
        solved_pairs = dyn_probe.get("_solved_pairs")
        tgt_v = dyn_probe.get("_target_val")
        tgt_u = str(dyn_probe.get("_target_unit") or "")
        if isinstance(solved_pairs, list) and solved_pairs and tgt_v is not None:
            tgt_s = _fmt_num(tgt_v)
            ones_d = int(round(tgt_v)) % 10
            eq_list = [
                f"{_fmt_num(ea['_num'])}+{_fmt_num(eb['_num'])}={tgt_s}"
                for ea, eb in solved_pairs[:5]
            ]
            named_list = [
                f"{ea['label']}和{eb['label']}（{_fmt_num(ea['_num'])}+{_fmt_num(eb['_num'])}={tgt_s}{tgt_u}）"
                for ea, eb in solved_pairs[:5]
            ]
            answer = "；".join(named_list)
            formula_summary = "、".join(eq_list)
            step1_u = f"从{len(dyn_probe['entities'])}个项目中选2个不同项，使相加正好等于{tgt_s}{tgt_u}。"
            step2_b = f"先看目标{tgt_s}的个位是{ones_d}，只配对个位相加能凑出{ones_d}（或1{ones_d}）的数，不重不漏！"
            bullets = ("①", "②", "③")
            deriv = [
                f"{bullets[p_i]} {ea['label']}+{eb['label']}：{_fmt_num(ea['_num'])}+{_fmt_num(eb['_num'])}={tgt_s}{tgt_u}"
                for p_i, (ea, eb) in enumerate(solved_pairs[:3])
            ]
            step4_t = f"配对先看个位再算十位！共{len(solved_pairs)}组：{formula_summary}。"
            p0_a, p0_b = solved_pairs[0]
            correct_opt = f"{p0_a['label']}和{p0_b['label']}（{eq_list[0]}）"
            all_ents = dyn_probe["entities"]
            distractors: List[str] = []
            for idx_e in range(len(all_ents)):
                for jdx_e in range(idx_e + 1, len(all_ents)):
                    ea_d, eb_d = all_ents[idx_e], all_ents[jdx_e]
                    va_d = _safe_num(re.sub(r"[^\d.]", "", ea_d["value"]), 0.0)
                    vb_d = _safe_num(re.sub(r"[^\d.]", "", eb_d["value"]), 0.0)
                    if abs(va_d + vb_d - tgt_v) > 1e-4:
                        distractors.append(f"{ea_d['label']}和{eb_d['label']}（{_fmt_num(va_d)}+{_fmt_num(vb_d)}={_fmt_num(va_d + vb_d)}）")
                    if len(distractors) >= 2:
                        break
                if len(distractors) >= 2:
                    break
            socratic_quiz_raw = {
                "question": f"下面哪一组相加正好等于 {tgt_s}{tgt_u}？",
                "options": [correct_opt, *distractors[:2]],
                "answer": correct_opt,
                "explanation": f"{p0_a['label']}{_fmt_num(p0_a['_num'])}{tgt_u}加{p0_b['label']}{_fmt_num(p0_b['_num'])}{tgt_u}正好等于{tgt_s}{tgt_u}！",
            }
            initial_payload = {
                "backdrop": dyn_probe["backdrop"],
                "banner": dyn_probe["banner"],
                "entities": dyn_probe["entities"],
                "sceneSteps": dyn_probe["sceneSteps"],
            }

    raw_spec: Dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "render_mode": mode,
        "subtype": subtype,
        "title": title,
        "stem": stem,
        "answer": answer,
        "formula_summary": formula_summary,
        "thinking_guide": {
            "key_clues": clues,
            "step1_understand": step1_u,
            "step2_breakthrough": step2_b,
            "step3_derivation": deriv,
            "step4_takeaway": step4_t,
        },
        "socratic_quiz": socratic_quiz_raw,
        "payload": initial_payload,
        "meta": {
            "compiler_tier": "local_fallback",
            "matched_signals": decision["matched_signals"],
        },
    }
    return validate_and_normalize_multimodal_spec(raw_spec)
