"""
Unified 4-Mode Multimodal Lesson Schema, Millisecond Router & Compact LLM Prompt Protocol
(`server/multimodal_lesson_schema.py`)

Production backbone for batch-compiling textbook catalogs (0-token offline path) and
real-time online problem generation (220-450 token compact JSON output):

1. `whiteboard_tutor`: AI 1-on-1 teacher voice-synced handwriting whiteboard
   (`clean_items`, `board_steps` with `narration`/`board_line`/`highlight`/`annotation`, `socratic_quiz`)
2. `planar_25d`: Zero-distortion interactive 2.5D manipulatives
   (`make_ten` | `break_ten` | `clock_elapsed` | `ruler_measure` | `fraction_shade` | `number_line`)
3. `spatial_3d`: Crisp-edge 3D interactive studio
   (`voxel_3view` | `cuboid_volume` | `cube_net` | `scale_balance`, `crisp_edges: True`, `camera_steps`)
4. `story_cinema`: 4-act temporal micro-cinema for classic word-problem traps
   (`periodic_climb` | `head_legs_lift` | `meet_chase` | `queue_between`, `acts[4]`, `formula_card`)
"""

from __future__ import annotations

import json
import math
import re
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Sequence, Tuple


SCHEMA_VERSION = "1.0"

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

# Compact JSON Schema definition covering all 4 engines (target output: 220-450 tokens per lesson)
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
        "payload",
    ],
    "properties": {
        "schema_version": {"type": "string", "const": SCHEMA_VERSION},
        "render_mode": {"type": "string", "enum": list(RENDER_MODES)},
        "subtype": {"type": "string"},
        "title": {"type": "string", "maxLength": 48},
        "stem": {"type": "string", "maxLength": 260},
        "answer": {"type": "string", "maxLength": 96},
        "formula_summary": {"type": "string", "maxLength": 120},
        "payload": {"type": "object"},
    },
}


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

_PLANAR_25D_RULES: Tuple[_SignalRule, ...] = (
    _SignalRule("凑十破十十格阵", re.compile(r"凑十|破十|借十|平十法|十格阵"), "make_ten"),
    _SignalRule("钟表经过时间", re.compile(r"钟面|钟表|几时几分|经过多少分|过\s*\d+\s*分钟|分针|时针"), "clock_elapsed"),
    _SignalRule("直尺长度测量", re.compile(r"直尺|刻度|厘米|毫米|量一量|测量长度"), "ruler_measure"),
    _SignalRule("线段图与数轴", re.compile(r"线段图|数轴|跳一跳"), "number_line"),
    _SignalRule("分数与涂色", re.compile(r"分数|几分之几|涂色|平均分成\s*\d+\s*份|\d+\s*/\s*\d+"), "fraction_shade"),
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
    _SignalRule("口算与算式填空", re.compile(r"口算|算一算|直接写出得数|括号里最大能填|填一填|乘法口诀|口诀"), "fill_blank"),
)

# Specialized catalog `engineType` -> (render_mode, default_subtype) hints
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
    """Refines the canonical subtype within the selected render_mode."""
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
        if re.search(r"统计图|条形图|折线图|统计表|元角分|找回|付了", text):
            return "number_line"
        return initial_sub if initial_sub in MODE_SUBTYPES["planar_25d"] else "number_line"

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

    # whiteboard_tutor
    if re.search(r"比大小|填上.{0,10}[>＞<＜=＝]|在\s*[○〇()（）]\s*里填", text):
        return "compare_eq"
    if re.search(r"竖式|进位|退位|满十进|借一当十|验算", text):
        return "vertical_arith"
    if re.search(r"递等式|脱式|巧算|简便计算|交换律|结合律|分配律", text):
        return "clever_calc"
    if re.search(r"口算|算一算|直接写出得数|括号里最大能填|填一填|乘法口诀|口诀", text):
        return "fill_blank"
    return initial_sub if initial_sub in MODE_SUBTYPES["whiteboard_tutor"] else "word_board"


def classify_problem_render_mode_py(
    question_text: str,
    engine_hint: Optional[Any] = None,
) -> Dict[str, Any]:
    """
    Millisecond 4-mode router in Python — aligned 1:1 with `src/core/renderModeRouter.ts`.

    `engine_hint` may be:
      - `None` / `False`: pure text classification (exact parity with frontend `classifyProblemRenderMode`)
      - `True` / `"3d_diagram"`: upstream 3D solid diagram hint (`has3DDiagramHint=true`)
      - Textbook catalog `engineType` string (e.g. `"CUBE_NET_FOLD"`, `"VOXEL_CONTAINER_3D"`,
        `"BALANCE_LOGIC_3D"`, `"CLOCK_TIME_MONEY_3D"`, `"BAR_FRACTION_3D"`, `"MOTION_EXTENDED_3D"`,
        `"UNIVERSAL_MATH_3D"`, `"LIVE_GEN_3D"`).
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

    # 1) Story cinema (multi-round narrative traps)
    if story_hits and len(story_hits) >= len(spatial_hits):
        return _finish("story_cinema", story_hits, False, story_sub)

    # 2) Spatial 3D geometry / occlusion / folding / balance
    if spatial_hits:
        return _finish("spatial_3d", spatial_hits, False, spatial_sub)

    # 3) Precision 2.5D manipulatives
    if planar_hits:
        return _finish("planar_25d", planar_hits, False, planar_sub)

    # 3.5) Explicit specialized catalog engine hint (e.g. CUBE_NET_FOLD / BALANCE_LOGIC_3D)
    # takes precedence over generic "填一填" whiteboard text signals.
    if spec_hint is not None:
        return _finish(spec_hint[0], [f"引擎提示:{hint_key}"], False, spec_hint[1])

    # 4) AI 1-on-1 Whiteboard Tutor (comparison ○, vertical arithmetic, clever calc, fill-blank)
    if wb_hits:
        return _finish("whiteboard_tutor", wb_hits, False, wb_sub)

    # 5) Generic 3D diagram hint from OCR/VLM
    if has_3d_hint:
        return _finish("spatial_3d", ["3D 题图结构提示"], False, "cuboid_volume")

    # 6) Universal fallback ace: AI 1-on-1 teacher + handwriting whiteboard
    return _finish("whiteboard_tutor", [], True, "word_board")


# ---------------------------------------------------------------------------
# 3. Schema Validator & Deterministic Normalizer (Strict Number Consistency!)
# ---------------------------------------------------------------------------

def _clip_str(val: Any, max_len: int, default: str = "") -> str:
    s = str(val).strip() if val is not None else ""
    if not s:
        s = default
    if len(s) > max_len:
        return s[: max_len - 1].rstrip() + "…"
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


def _normalize_whiteboard_payload(
    payload: Dict[str, Any],
    stem: str,
    answer: str,
    formula_summary: str,
    repairs: List[str],
) -> Dict[str, Any]:
    raw_items = payload.get("clean_items")
    clean_items: List[str] = []
    if isinstance(raw_items, list):
        for it in raw_items:
            s = _clip_str(it, 52)
            if s:
                clean_items.append(s)
    if not clean_items:
        clean_items = [_clip_str(formula_summary or stem, 52, "算式整理")]
        repairs.append("filled_default_clean_items")
    clean_items = clean_items[:4]

    raw_steps = payload.get("board_steps")
    board_steps: List[Dict[str, Any]] = []
    if isinstance(raw_steps, list):
        for st in raw_steps[:4]:
            if not isinstance(st, dict):
                continue
            nar = _clip_str(st.get("narration"), 58)
            line = _clip_str(st.get("board_line"), 48)
            hl = _clip_str(st.get("highlight"), 20)
            ann_raw = st.get("annotation")
            if isinstance(ann_raw, dict):
                ann_type = str(ann_raw.get("type") or "circle").strip().lower()
                if ann_type not in ("arc", "circle", "underline", "carry", "borrow", "check", "arrow"):
                    ann_type = "circle"
                ann = {
                    "type": ann_type,
                    "target": _clip_str(ann_raw.get("target"), 24, hl or line[:14]),
                    "label": _clip_str(ann_raw.get("label"), 16, "重点"),
                }
            elif isinstance(ann_raw, str) and ann_raw.strip():
                ann = {"type": "circle", "target": hl or line[:14], "label": _clip_str(ann_raw, 16)}
            else:
                ann = {"type": "underline", "target": hl or line[:14], "label": "关键步骤"}
            if nar or line:
                board_steps.append(
                    {
                        "narration": nar or f"看这一步：{line}",
                        "board_line": line or nar[:36],
                        "highlight": hl or (line.split()[0] if line.split() else ""),
                        "annotation": ann,
                    }
                )
    if not board_steps:
        board_steps = [
            {
                "narration": f"先读清题目关键条件，把算式写整齐。",
                "board_line": clean_items[0],
                "highlight": clean_items[0][:16],
                "annotation": {"type": "underline", "target": clean_items[0][:16], "label": "审题"},
            },
            {
                "narration": f"一步步算出结果，最终答案是 {answer}。",
                "board_line": formula_summary or answer,
                "highlight": answer[:24],
                "annotation": {"type": "check", "target": answer[:24], "label": "得出答案"},
            },
        ]
        repairs.append("filled_default_board_steps")

    quiz_raw = payload.get("socratic_quiz") if isinstance(payload.get("socratic_quiz"), dict) else {}
    q_ans = _clip_str(quiz_raw.get("answer"), 48, answer or "正确")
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
        # Build clean minimal fallback option
        if q_ans in (">", "<", "=", "＞", "＜", "＝"):
            for sym in (">", "<", "="):
                if sym not in options:
                    options.append(sym)
        else:
            m_num = re.search(r"-?\d+(?:\.\d+)?", q_ans)
            if m_num:
                base_v = float(m_num.group(0))
                for delta in (1, -1, 10):
                    cand = q_ans[: m_num.start()] + _fmt_num(base_v + delta) + q_ans[m_num.end() :]
                    if cand not in options:
                        options.append(cand)
                    if len(options) >= 3:
                        break
            else:
                options.append("需要再检查算式")
        repairs.append("padded_quiz_options")

    socratic_quiz = {
        "question": _clip_str(quiz_raw.get("question"), 80, "这一步的结果应该填什么？"),
        "options": options[:4],
        "answer": q_ans,
        "hint": _clip_str(quiz_raw.get("hint"), 64, "对照板书高亮步骤再验算一次。"),
    }

    return {
        "clean_items": clean_items,
        "board_steps": board_steps,
        "socratic_quiz": socratic_quiz,
    }


def _normalize_planar_payload(
    subtype: str,
    payload: Dict[str, Any],
    answer: str,
    formula_summary: str,
    repairs: List[str],
) -> Dict[str, Any]:
    params = dict(payload.get("params")) if isinstance(payload.get("params"), dict) else {}

    # Strict numeric consistency per planar_25d subtype
    if subtype == "make_ten":
        a = int(round(_safe_num(params.get("a"), 8)))
        b = int(round(_safe_num(params.get("b"), 5)))
        a = max(1, min(19, a))
        b = max(1, min(19, b))
        need = max(0, 10 - a) if a < 10 else 0
        split_first = min(b, need) if need > 0 else 0
        split_rest = b - split_first
        expected_sum = a + b
        if params.get("sum") is not None and int(round(_safe_num(params.get("sum")))) != expected_sum:
            repairs.append("recomputed_make_ten_sum")
        params = {
            "a": a,
            "b": b,
            "split_b": [split_first, split_rest],
            "sum": expected_sum,
        }
    elif subtype == "break_ten":
        minuend = int(round(_safe_num(params.get("minuend"), 15)))
        subtrahend = int(round(_safe_num(params.get("subtrahend"), 8)))
        minuend = max(10, min(99, minuend))
        subtrahend = max(1, min(minuend, subtrahend))
        ones = minuend % 10
        tens = minuend - ones
        expected_diff = minuend - subtrahend
        if params.get("diff") is not None and int(round(_safe_num(params.get("diff")))) != expected_diff:
            repairs.append("recomputed_break_ten_diff")
        params = {
            "minuend": minuend,
            "subtrahend": subtrahend,
            "split_minuend": [tens, ones],
            "diff": expected_diff,
        }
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
        params = {
            "start_hour": sh,
            "start_min": sm,
            "elapsed_min": elapsed,
            "end_hour": eh,
            "end_min": em,
        }
    elif subtype == "ruler_measure":
        start_v = _safe_num(params.get("start_cm"), 0.0)
        end_v = _safe_num(params.get("end_cm"), max(start_v + 1.0, _safe_num(params.get("length"), 5.0)))
        if end_v < start_v:
            start_v, end_v = end_v, start_v
            repairs.append("swapped_ruler_bounds")
        length = round(end_v - start_v, 4)
        unit = _clip_str(params.get("unit"), 8, "cm")
        params = {
            "start_cm": round(start_v, 4),
            "end_cm": round(end_v, 4),
            "length": length,
            "unit": unit,
        }
    elif subtype == "fraction_shade":
        total_parts = max(1, min(100, int(round(_safe_num(params.get("total_parts"), 4)))))
        shaded = max(0, min(total_parts, int(round(_safe_num(params.get("shaded_parts"), 1)))))
        fracs = params.get("fractions") if isinstance(params.get("fractions"), list) else []
        clean_fracs = []
        for f in fracs[:4]:
            if isinstance(f, dict):
                num = int(round(_safe_num(f.get("num"), 1)))
                den = max(1, int(round(_safe_num(f.get("den"), total_parts))))
                clean_fracs.append({"num": num, "den": den})
        if not clean_fracs:
            clean_fracs = [{"num": shaded, "den": total_parts}]
        params = {
            "fractions": clean_fracs,
            "total_parts": total_parts,
            "shaded_parts": shaded,
            "result_str": _clip_str(params.get("result_str"), 24, f"{shaded}/{total_parts}"),
        }
    else:  # number_line
        lo = _safe_num(params.get("min"), 0.0)
        hi = _safe_num(params.get("max"), max(lo + 10.0, 20.0))
        if hi <= lo:
            hi = lo + 10.0
            repairs.append("fixed_number_line_range")
        raw_pts = params.get("points") if isinstance(params.get("points"), list) else []
        pts = [round(_safe_num(p), 4) for p in raw_pts[:8]]
        raw_jumps = params.get("jumps") if isinstance(params.get("jumps"), list) else []
        jumps = []
        for j in raw_jumps[:6]:
            if isinstance(j, dict):
                jumps.append(
                    {
                        "from": round(_safe_num(j.get("from")), 4),
                        "to": round(_safe_num(j.get("to")), 4),
                        "label": _clip_str(j.get("label"), 20),
                    }
                )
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
            {
                "narration": f"用 2.5D 平面教具对照刻度与数量：{formula_summary or answer}。",
                "action": "demonstrate",
                "value_label": _clip_str(answer, 36),
            }
        ]
        repairs.append("filled_default_planar_steps")

    return {"params": params, "steps": steps}


def _normalize_spatial_payload(
    subtype: str,
    payload: Dict[str, Any],
    answer: str,
    formula_summary: str,
    repairs: List[str],
) -> Dict[str, Any]:
    # Enforce crisp edges on by default for crystal-clear 3D edge perception
    crisp_edges = payload.get("crisp_edges")
    if crisp_edges is not True:
        crisp_edges = True
        if "crisp_edges" not in payload or payload.get("crisp_edges") is not True:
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
        front_cells = {(x, y) for x, y, _ in voxels}
        top_cells = {(x, z) for x, _, z in voxels}
        right_cells = {(z, y) for _, y, z in voxels}
        params = {
            "voxels": voxels,
            "views": {
                "front": len(front_cells),
                "top": len(top_cells),
                "right": len(right_cells),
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
            faces = [
                {"id": str(i + 1), "label": str(i + 1), "grid": [gx, gy]}
                for i, (gx, gy) in enumerate(default_grid)
            ]
            repairs.append("filled_6_cube_net_faces")
        opp = params.get("opposite_pairs") if isinstance(params.get("opposite_pairs"), list) else [["1", "6"], ["2", "4"], ["3", "5"]]
        params = {
            "pattern": pattern,
            "faces": faces,
            "opposite_pairs": opp[:3],
        }
    else:  # scale_balance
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
        left_w = sum(x["weight"] * x["count"] for x in left_items)
        right_w = sum(x["weight"] * x["count"] for x in right_items)
        delta = round(right_w - left_w, 4)
        params = {
            "left_items": left_items,
            "right_items": right_items,
            "delta": delta,
            "balanced": abs(delta) < 1e-4,
        }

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
            {"camera": "iso_45", "narration": f"先从立体视角观察整体结构：{formula_summary or answer}。", "focus": "整体轮廓"},
            {"camera": "front", "narration": f"切换视图并分层核对数据，得出答案 {answer}。", "focus": "核心结论"},
        ]
        repairs.append("filled_default_camera_steps")

    return {
        "crisp_edges": crisp_edges,
        "params": params,
        "camera_steps": camera_steps,
    }


def _normalize_story_payload(
    subtype: str,
    payload: Dict[str, Any],
    answer: str,
    formula_summary: str,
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
    else:  # queue_between
        p1 = max(1, int(round(_safe_num(params.get("first_pos"), 3))))
        p2 = max(1, int(round(_safe_num(params.get("second_pos"), 8))))
        if p1 > p2:
            p1, p2 = p2, p1
        between = max(0, p2 - p1 - 1)
        total_q = max(p2, int(round(_safe_num(params.get("total"), p2))))
        if params.get("between_count") is not None and int(round(_safe_num(params.get("between_count")))) != between:
            repairs.append("recomputed_queue_between")
        params = {
            "first_pos": p1,
            "second_pos": p2,
            "between_count": between,
            "total": total_q,
        }

    # Strictly normalize to 4 acts
    raw_acts = payload.get("acts") if isinstance(payload.get("acts"), list) else []
    acts: List[Dict[str, Any]] = []
    default_titles = ("第1幕·情境出场", "第2幕·发现陷阱", "第3幕·动态推演", "第4幕·真相揭晓")
    for idx in range(4):
        src = raw_acts[idx] if idx < len(raw_acts) and isinstance(raw_acts[idx], dict) else {}
        if idx >= len(raw_acts):
            repairs.append(f"padded_story_act_{idx + 1}")
        acts.append(
            {
                "act": idx + 1,
                "title": _clip_str(src.get("title"), 24, default_titles[idx]),
                "visual_cue": _clip_str(src.get("visual_cue"), 48, f"镜头推演第{idx + 1}幕"),
                "narration": _clip_str(
                    src.get("narration"),
                    84,
                    f"第{idx + 1}幕演示：{formula_summary or answer}。",
                ),
                "state": src.get("state") if isinstance(src.get("state"), dict) else {},
            }
        )

    fc_raw = payload.get("formula_card") if isinstance(payload.get("formula_card"), dict) else {}
    formula_card = {
        "title": _clip_str(fc_raw.get("title"), 28, "规律总结卡"),
        "formula": _clip_str(fc_raw.get("formula"), 80, formula_summary or answer),
        "trap_warning": _clip_str(fc_raw.get("trap_warning"), 64, "注意边界回合与两头端点，切勿漏减或多算！"),
        "answer": _clip_str(fc_raw.get("answer"), 48, answer),
    }

    return {
        "params": params,
        "acts": acts,
        "formula_card": formula_card,
    }


def validate_and_normalize_multimodal_spec(spec: Dict[str, Any]) -> Dict[str, Any]:
    """
    Validates and deterministically normalizes a `MultimodalLessonSpec` dict (from either
    offline 0-token compilation or live LLM output):
    - Enforces valid `render_mode` and mode-specific `subtype`
    - Enforces strict mathematical consistency across engine parameters
    - Enforces `crisp_edges: True` for `spatial_3d` and exact 4 acts for `story_cinema`
    - Computes exact `estimated_tokens` and records any deterministic repairs in `meta`
    Raises `ValueError` only if `spec` is not a dict or lacks usable text content.
    """
    if not isinstance(spec, dict):
        raise ValueError("MultimodalLessonSpec must be a JSON object (dict)")

    stem = _clip_str(spec.get("stem") or spec.get("question") or spec.get("stemText"), 148)
    title = _clip_str(spec.get("title"), 32, stem[:16] if stem else "")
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

    answer = _clip_str(spec.get("answer"), 96, "见板书推导")
    formula_summary = _clip_str(spec.get("formula_summary"), 120, answer)
    raw_payload = spec.get("payload") if isinstance(spec.get("payload"), dict) else {}

    if render_mode == "whiteboard_tutor":
        norm_payload = _normalize_whiteboard_payload(raw_payload, stem, answer, formula_summary, repairs)
    elif render_mode == "planar_25d":
        norm_payload = _normalize_planar_payload(subtype, raw_payload, answer, formula_summary, repairs)
    elif render_mode == "spatial_3d":
        norm_payload = _normalize_spatial_payload(subtype, raw_payload, answer, formula_summary, repairs)
    else:
        norm_payload = _normalize_story_payload(subtype, raw_payload, answer, formula_summary, repairs)

    existing_meta = dict(spec.get("meta")) if isinstance(spec.get("meta"), dict) else {}
    normalized: Dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "render_mode": render_mode,
        "subtype": subtype,
        "title": title,
        "stem": stem,
        "answer": answer,
        "formula_summary": formula_summary,
        "payload": norm_payload,
    }
    est_tokens = estimate_token_count(normalized)
    existing_meta["estimated_tokens"] = est_tokens
    if repairs:
        existing_meta["repairs"] = repairs
    normalized["meta"] = existing_meta
    return normalized


# ---------------------------------------------------------------------------
# 4. Ultra-Compact Mode-Specific LLM System Prompt Builder (220-450 token output)
# ---------------------------------------------------------------------------

_MODE_JSON_SKELETONS: Dict[str, str] = {
    "whiteboard_tutor": (
        '{"schema_version":"1.0","render_mode":"whiteboard_tutor",'
        '"subtype":"compare_eq|vertical_arith|clever_calc|fill_blank|word_board",'
        '"title":"<=14字","stem":"精简题干","answer":"准确答案","formula_summary":"核心算式",'
        '"payload":{"clean_items":["净排算式1"],"board_steps":[{"narration":"<=35字口播",'
        '"board_line":"手写板书","highlight":"高亮词","annotation":{"type":"arc|circle|underline|carry|check",'
        '"target":"目标","label":"批注"}}],"socratic_quiz":{"question":"<=25字互动问",'
        '"options":["选项A","选项B","选项C"],"answer":"选项A","hint":"<=20字提示"}}}'
    ),
    "planar_25d": (
        '{"schema_version":"1.0","render_mode":"planar_25d",'
        '"subtype":"make_ten|break_ten|clock_elapsed|ruler_measure|fraction_shade|number_line",'
        '"title":"<=14字","stem":"精简题干","answer":"准确答案","formula_summary":"核心算式",'
        '"payload":{"params":{"说明":"按subtype填精确数值如a/b/split_b/sum或start_hour/start_min/elapsed_min或start_cm/end_cm/length或fractions/total_parts/shaded_parts或min/max/points/jumps"},'
        '"steps":[{"narration":"<=35字分步语音","action":"split|move|shade|jump","value_label":"数值标签"}]}}'
    ),
    "spatial_3d": (
        '{"schema_version":"1.0","render_mode":"spatial_3d",'
        '"subtype":"voxel_3view|cuboid_volume|cube_net|scale_balance",'
        '"title":"<=14字","stem":"精简题干","answer":"准确答案","formula_summary":"核心公式",'
        '"payload":{"crisp_edges":true,'
        '"params":{"说明":"按subtype填voxels[[x,y,z]]+views或length/width/height/volume或pattern/faces[6]/opposite_pairs或left_items/right_items/delta"},'
        '"camera_steps":[{"camera":"iso_45|front|top|right|explode|fold|balance","narration":"<=35字解说","focus":"聚焦点"}]}}'
    ),
    "story_cinema": (
        '{"schema_version":"1.0","render_mode":"story_cinema",'
        '"subtype":"periodic_climb|head_legs_lift|meet_chase|queue_between",'
        '"title":"<=14字","stem":"精简题干","answer":"准确答案","formula_summary":"核心公式",'
        '"payload":{"params":{"说明":"按subtype填精确数值参数并验算闭合"},'
        '"acts":[{"act":1,"title":"<=10字","visual_cue":"画面动作","narration":"<=30字旁白","state":{}}],'
        '"formula_card":{"title":"规律总结","formula":"公式","trap_warning":"<=25字避坑提示","answer":"答案"}}}'
    ),
}


def build_multimodal_llm_prompt(
    question_text: str,
    routed_mode: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Builds an ultra-compact, mode-specific LLM prompt targeting 220-450 output tokens:
    - Injects ONLY the target mode's JSON skeleton (avoiding 4x schema bloat)
    - Enforces strict number grounding against the problem stem and JSON-only output
    """
    clean_q = (question_text or "").strip()
    if routed_mode in RENDER_MODES:
        mode = str(routed_mode)
    else:
        mode = classify_problem_render_mode_py(clean_q)["category"]

    skeleton = _MODE_JSON_SKELETONS[mode]
    system_prompt = (
        "你是小学数学多模态讲题编译器。只输出单个合法JSON，禁止Markdown与多余解释。\n"
        "硬红线：1) 所有数字必须与题干严格一致并验算无误；2) 控制在220~450 tokens内，语句简短生动；"
        "3) 严格遵守以下结构：\n"
        f"{skeleton}"
    )
    user_prompt = f"题目：{clean_q}"
    prompt_tokens = estimate_token_count(system_prompt) + estimate_token_count(user_prompt)
    return {
        "routed_mode": mode,
        "system": system_prompt,
        "user": user_prompt,
        "prompt_tokens": prompt_tokens,
        "expected_output_tokens": [220, 450],
    }
