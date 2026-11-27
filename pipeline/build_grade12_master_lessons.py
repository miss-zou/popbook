#!/usr/bin/env python3
"""
Grade 1-2 Gold-Medal Master Multimodal Lesson Compiler (100% Offline, 0 External APIs)
(`pipeline/build_grade12_master_lessons.py`)

Compiles all 1,054 verified Grade 1-2 textbook problems (`1A`: 231, `1B`: 275, `2A`: 318, `2B`: 230)
across 31 units into high-pedagogy 4-step heuristic `MultimodalLessonSpec` objects:
  1. Reuses & polishes 215 handcrafted unit specs already built in sibling scratch directories.
  2. Synthesizes rich, unit-accurate, problem-specific 4-step `thinking_guide`, pitfall-focused
     `socratic_quiz`, and accurate animation `payload` parameters for the remaining 839 problems
     directly from each problem's `stem`, `lesson_title`, verified `solved_truth`, and `existing_steps`.
  3. Writes all 1,054 specs into `data/popbook_bank.sqlite` (`canonical_items.scene_spec["multimodalSpec"]`)
     and `public/book_catalogs/{1A,1B,2A,2B}.json`.
  4. Enforces strict zero-tolerance quality audit gates (100% coverage, 0 placeholders, 0 banned
     cliches, 0 double periods `。。`, 0 unclosed parentheses/brackets).
"""

from __future__ import annotations

import importlib.util
import json
import math
import re
import sqlite3
import sys
import time
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from server.multimodal_lesson_schema import (  # noqa: E402
    RENDER_MODES,
    SCHEMA_VERSION,
    extract_key_clues_from_stem,
    has_any_placeholder,
    validate_and_normalize_multimodal_spec,
)

G12_INPUT_DIR = Path(
    "/Users/josen/.gemini/antigravity/brain/ebb62089-4eb2-4697-9570-6bf352125b3c/scratch/g12_inputs"
)
BOOKS: Tuple[str, ...] = ("1A", "1B", "2A", "2B")

# Banned clichés & quality defects (strictly audited to 0 / 1,054!)
BANNED_SUBSTRINGS: Tuple[str, ...] = (
    "算完把答案代回原题",
    "关键结论是？",
    "。。",
)

_CAMERA_INTRO_RE = re.compile(
    r"^(?:清晨|画面|镜头|我们来到|走进|欢迎来到|先看画面|打开课本|来到)[^，。！？]{0,24}[，。！]\s*"
)


# ---------------------------------------------------------------------------
# 1. Text & Punctuation Hygiene Helpers
# ---------------------------------------------------------------------------

def _fmt_num(val: float) -> str:
    if abs(val - round(val)) < 1e-6:
        return str(int(round(val)))
    return f"{val:.4f}".rstrip("0").rstrip(".")


def _safe_truncate(text: str, max_len: int) -> str:
    """Truncates cleanly without leaving unclosed brackets or dangling punctuation."""
    s = str(text or "").strip()
    if len(s) <= max_len:
        return s
    cut = s[:max_len].rstrip(" ，、；：([{（【「『“")
    # If cutting created an unmatched open bracket, trim back to before that bracket
    pairs = (("（", "）"), ("(", ")"), ("「", "」"), ("【", "】"), ("“", "”"))
    for op, cl in pairs:
        while cut.count(op) > cut.count(cl):
            idx = cut.rfind(op)
            if idx <= 0:
                cut = cut.replace(op, "")
                break
            cut = cut[:idx].rstrip(" ，、；：")
    return cut


def _clean_text(text: str) -> str:
    s = str(text or "").strip()
    if not s:
        return ""
    s = re.sub(r"。{2,}", "。", s)
    s = re.sub(r"！。", "！", s)
    s = re.sub(r"？。", "？", s)
    s = re.sub(r"，。", "。", s)
    s = re.sub(r"；。", "。", s)
    s = re.sub(r"\s{2,}", " ", s)
    # Balance any stray unmatched parentheses/brackets cleanly
    for op, cl in (("（", "）"), ("(", ")"), ("「", "」"), ("【", "】")):
        if s.count(op) > s.count(cl):
            idx = s.rfind(op)
            if idx > 0 and len(s) - idx <= 24:
                s = s + cl
            else:
                s = s[:idx] + s[idx + 1 :]
        elif s.count(cl) > s.count(op):
            idx = s.find(cl)
            s = s[:idx] + s[idx + 1 :]
    if s.count("“") > s.count("”"):
        s = s + "”"
    elif s.count("”") > s.count("“"):
        idx = s.find("”")
        s = s[:idx] + s[idx + 1 :]
    s = re.sub(r"。{2,}", "。", s)
    return s.strip()


def _has_unclosed_brackets(text: str) -> bool:
    for op, cl in (("（", "）"), ("(", ")"), ("「", "」"), ("【", "】"), ("“", "”")):
        if text.count(op) != text.count(cl):
            return True
    return False


def _ensure_period(text: str) -> str:
    s = _clean_text(text)
    if not s:
        return ""
    if s[-1] not in ("。", "！", "？"):
        s += "。"
    return _clean_text(s)


def _strip_end_punct(text: str) -> str:
    return _clean_text(text).rstrip("。！？，；：")


def _extract_primary_answer(item: Dict[str, Any]) -> str:
    truth = item.get("solved_truth") or {}
    summary = _clean_text(str(truth.get("summaryText") or ""))
    eqs = [str(e).strip() for e in (truth.get("equationLines") or []) if str(e).strip()]
    if summary:
        return _safe_truncate(summary, 92)
    if eqs:
        return _safe_truncate(_clean_text(eqs[-1]), 92)
    return _clean_text(str(item.get("title") or "见分步推演"))


def _make_numeric_options(correct: str) -> List[str]:
    opts = [correct]
    m = re.search(r"-?\d+(?:\.\d+)?", correct)
    if m:
        base = float(m.group(0))
        deltas = (1, -1, 10) if abs(base) >= 10 else (1, 2, -1)
        for d in deltas:
            nv = base + d
            if nv < 0 and base >= 0:
                nv = base + abs(d) + 2
            cand = _clean_text(correct[: m.start()] + _fmt_num(nv) + correct[m.end() :])
            if cand and cand not in opts:
                opts.append(cand)
            if len(opts) >= 3:
                break
    return opts[:3]


# ---------------------------------------------------------------------------
# 2. Load 215 Reusable Handcrafted Specs from Scratch Directories
# ---------------------------------------------------------------------------

def _load_reusable_handcrafted_specs(all_by_id: Dict[str, Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    reused: Dict[str, Dict[str, Any]] = {}

    sources = [
        (
            Path("/Users/josen/.gemini/antigravity/brain/3ab101a3-7af5-4655-bbca-f4b44ecfbcf6/scratch"),
            "u0_u1_specs.py",
            "dict",
            "U0_U1_SPECS",
        ),
        (
            Path("/Users/josen/.gemini/antigravity/brain/84bd74a3-43ee-45c0-870c-ad0b012aff14/scratch"),
            "u1_specs.py",
            "list_tuples",
            "UNIT1_SPECS",
        ),
        (
            Path("/Users/josen/.gemini/antigravity/brain/84bd74a3-43ee-45c0-870c-ad0b012aff14/scratch"),
            "u2_specs.py",
            "list_tuples",
            "UNIT2_SPECS",
        ),
        (
            Path("/Users/josen/.gemini/antigravity/brain/31d69522-9754-4a3c-9a44-5a7f7fde14ba/scratch"),
            "specs_u1_u2.py",
            "fn_2b",
            "build_u1_u2",
        ),
        (
            Path("/Users/josen/.gemini/antigravity/brain/31d69522-9754-4a3c-9a44-5a7f7fde14ba/scratch"),
            "specs_u3.py",
            "fn_2b",
            "build_u3",
        ),
    ]

    by_id_2b = {k: v for k, v in all_by_id.items() if v.get("book_id") == "2B"}

    for sdir, fname, kind, sym in sources:
        fpath = sdir / fname
        if not fpath.exists():
            continue
        sys.path.insert(0, str(sdir))
        try:
            mod_name = f"reused_{sdir.parent.name[:6]}_{fpath.stem}"
            mspec = importlib.util.spec_from_file_location(mod_name, fpath)
            if mspec is None or mspec.loader is None:
                continue
            mod = importlib.util.module_from_spec(mspec)
            mspec.loader.exec_module(mod)
            obj = getattr(mod, sym, None)
            if kind == "dict" and isinstance(obj, dict):
                for cid, sp in obj.items():
                    if cid in all_by_id and isinstance(sp, dict):
                        reused[cid] = sp
            elif kind == "list_tuples" and isinstance(obj, list):
                for entry in obj:
                    if isinstance(entry, tuple) and len(entry) == 2 and entry[0] in all_by_id and isinstance(entry[1], dict):
                        reused[entry[0]] = entry[1]
            elif kind == "fn_2b" and callable(obj):
                built = obj(by_id_2b)
                if isinstance(built, dict):
                    for cid, sp in built.items():
                        if cid in all_by_id and isinstance(sp, dict):
                            reused[cid] = sp
        except Exception as exc:
            print(f"[WARN] Skipped scratch file {fpath.name}: {exc}", flush=True)
        finally:
            if str(sdir) in sys.path:
                sys.path.remove(str(sdir))

    return reused


def _deep_sanitize_strings(obj: Any) -> Any:
    if isinstance(obj, str):
        return _clean_text(obj)
    if isinstance(obj, list):
        return [_deep_sanitize_strings(x) for x in obj]
    if isinstance(obj, dict):
        return {k: _deep_sanitize_strings(v) for k, v in obj.items()}
    return obj


def _polish_reused_spec(raw_spec: Dict[str, Any], item: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    sp = json.loads(json.dumps(raw_spec, ensure_ascii=False))
    sp.setdefault("title", str(item.get("title") or "")[:40])
    sp.setdefault("stem", str(item.get("stem") or "")[:210])
    sp.setdefault("schema_version", SCHEMA_VERSION)
    sp = _deep_sanitize_strings(sp)
    sp.setdefault("meta", {})
    if isinstance(sp["meta"], dict):
        sp["meta"]["compiler_tier"] = "g12_handcrafted_reused"
        sp["meta"]["source_item_id"] = item["id"]
        sp["meta"]["book_id"] = item["book_id"]
    norm = validate_and_normalize_multimodal_spec(sp)
    # Run strict zero-defect gate on reused spec too
    raw_dump = json.dumps(norm, ensure_ascii=False)
    if norm["meta"].get("has_placeholder"):
        return None
    if any(b in raw_dump for b in BANNED_SUBSTRINGS):
        return None
    for opt in norm["socratic_quiz"]["options"]:
        if _has_unclosed_brackets(opt):
            return None
    return norm


# ---------------------------------------------------------------------------
# 3. Gold-Medal Grade 1-2 Curriculum Concept Classifier & Pedagogical Engine
# ---------------------------------------------------------------------------

def _detect_concept(item: Dict[str, Any]) -> str:
    bk = str(item.get("book_id") or "")
    u_no = int(item.get("unit_no") or 0)
    u_t = str(item.get("unit_title") or "")
    l_t = str(item.get("lesson_title") or "")
    title = str(item.get("title") or "")
    stem = str(item.get("stem") or "")
    truth = item.get("solved_truth") or {}
    eq_str = " ".join(str(x) for x in (truth.get("equationLines") or []))
    all_txt = f"{u_t} {l_t} {title} {stem}"
    stem_title = f"{title} {stem}"

    # Specific high-precision cross-unit detections first
    if re.search(r"钟面|钟表|时针|分针|几时|半时|起床|经过.*分|时间有多长", all_txt):
        return "clock_time"
    if re.search(r"天平|砝码|翘翘板", stem_title):
        return "balance_scale"
    if re.search(r"展开图|折方凳|拆折|长方体盒|折成正方体|相对的面|对面是", all_txt) or (bk == "2B" and u_no == 2):
        return "cube_net_fold"
    if re.search(r"周期|循环排列|照这样排|规律.*第\s*\d+\s*个|重复规律", stem_title):
        return "periodic_cycle"
    if re.search(r"排队|从左到右.*排第|排第\s*\d+|之间有几", stem_title):
        return "cardinal_vs_ordinal"
    if re.search(r"直尺|刻度尺|厘米|毫米|米尺|量一量|测量|断尺|长度单位", all_txt) or (bk == "2A" and u_no == 2):
        return "ruler_cm_m"
    if re.search(r"轴对称|对称轴|平移|旋转|对折.*剪|折一折，做一做", all_txt) or (bk == "2A" and u_no == 6):
        return "symmetry_translation"
    if re.search(r"推理|兴趣小组|排除法|不是.*就是|分别.*参加", all_txt):
        return "logic_reasoning"
    if re.search(r"分类|分扣子|整理房间|水上乐园|统计|调查|记录.*个数", all_txt) or (bk == "1A" and u_no == 3) or (bk == "2B" and u_no == 7):
        return "classification"

    # Book 1A units
    if bk == "1A":
        if u_no == 5 or re.search(r"正方体|长方体|圆柱|球|滚一滚|搭得高|搭积木|立体图形", stem_title):
            return "solid_3d_shapes"
        if re.search(r"认识0|生活中的0|小猫钓鱼|含义.*0|表示没有", all_txt):
            return "zero_meaning"
        if re.search(r"比大小|比多少|画√|画○|够不够|动物乐园|快乐的午餐|>|<|○里填", all_txt):
            return "one_to_one_compare"
        if u_no in (2, 4) or re.search(r"一共|还剩|加|减|合起来|飞走|吃掉|乘车|猜数|背土豆|挖红薯|毛毛虫|小鸡吃食", all_txt):
            return "add_sub_within_10"
        return "counting_order"

    # Book 1B units
    if bk == "1B":
        if u_no == 2 or u_no == 6 or re.search(r"平面图形|印.*脚印|七巧板|长方形|正方形|三角形|圆形|拼一拼|折飞机", all_txt):
            return "plane_shapes_print"
        if u_no == 1:
            if re.search(r"凑十|\d\s*\+\s*\d", f"{stem} {eq_str}") and re.search(r"(?:[5-9]\s*\+\s*[2-9]|[2-9]\s*\+\s*[5-9])", f"{stem} {eq_str}"):
                return "make_ten_add"
            if re.search(r"计数器|十位|个位|古人计数|捆.*小棒|1[1-9]|20", all_txt):
                return "place_value_20"
            return "make_ten_add"
        if u_no == 3:
            if re.search(r"比.*多|比.*少|相差|多几|少几|开会啦|还缺", all_txt):
                return "compare_diff"
            return "break_ten_sub"
        if u_no == 4:
            return "numbers_100_chart"
        if u_no == 5:
            if re.search(r"比.*多|比.*少|相差", stem_title):
                return "compare_diff"
            return "two_digit_no_carry"
        # 1B U99 Review
        if re.search(r"凑十|进位", all_txt):
            return "make_ten_add"
        if re.search(r"破十|退位|1[1-8]\s*[-−]\s*[2-9]", f"{stem} {eq_str}"):
            return "break_ten_sub"
        if re.search(r"百数表|多得多|多一些|数位|计数器", all_txt):
            return "numbers_100_chart"
        return "two_digit_no_carry"

    # Book 2A units
    if bk == "2A":
        if u_no == 1:
            return "two_digit_carry_borrow"
        if u_no == 3:
            return "multiplication_concept"
        if u_no in (4, 7):
            if "÷" in eq_str and "×" not in eq_str:
                return "equal_division"
            if re.search(r"平均分|分装|分给|每[只份组排]|几[次份组排]", stem_title) and not re.search(r"×|乘", stem_title):
                return "equal_division"
            return "times_table"
        if u_no in (5, 8):
            if re.search(r"几倍|的\s*\d+\s*倍|倍数|快乐的动物|花园", all_txt):
                return "multiple_times"
            if "÷" in eq_str and "×" not in eq_str:
                return "equal_division"
            if re.search(r"口诀|×|乘", stem_title) and not re.search(r"平均|÷|除|分给|分装|每[份笼盘盒袋组排只个]|几[组份排笼盘盒袋片]", f"{stem_title} {eq_str}"):
                return "times_table"
            return "equal_division"
        # 2A U99 Review
        if re.search(r"几倍|倍数", stem_title):
            return "multiple_times"
        if re.search(r"平均分|÷|除", f"{stem_title} {eq_str}"):
            return "equal_division"
        if re.search(r"口诀|×|乘", f"{stem_title} {eq_str}"):
            return "times_table"
        return "two_digit_carry_borrow"

    # Book 2B units
    if bk == "2B":
        if u_no == 1:
            return "two_step_add_sub"
        if u_no == 3:
            return "remainder_div"
        if u_no == 4:
            return "big_numbers_10k"
        if u_no == 5 or re.search(r"直角|锐角|钝角|平行四边形|长方形|正方形|七巧板|角", all_txt):
            return "angles_quads_2b"
        if u_no == 6:
            return "three_digit_carry_borrow"
        # 2B U99 Review
        if re.search(r"余数|租船|最多|至少|÷", f"{stem_title} {eq_str}"):
            return "remainder_div"
        if re.search(r"千|万|读作|写作|数位|估算", stem_title):
            return "big_numbers_10k"
        if re.search(r"竖式|验算|\d{3}\s*[+\-−]\s*\d{2,3}", f"{stem_title} {eq_str}"):
            return "three_digit_carry_borrow"
        return "two_step_add_sub"

    return "add_sub_within_10"


def _clean_step1_understand(item: Dict[str, Any], clues: List[str]) -> str:
    stem = _clean_text(str(item.get("stem") or ""))
    title = _clean_text(str(item.get("title") or ""))
    # Extract concrete target question phrase from stem if present
    m_q = re.search(
        r"((?:请你?|请|要求|计算|求|问|填写|填一填|数一数|算一算|说一说|比一比|认读|找出|判断|回答|画出|拼出|列出)[^。？！]{3,42}[？?。!]?)$",
        stem,
    )
    if m_q:
        target = _strip_end_punct(m_q.group(1))
        known_part = _strip_end_punct(stem[: m_q.start()])
        known_part = _CAMERA_INTRO_RE.sub("", known_part).strip(" ，。")
        if known_part and len(known_part) <= 56:
            return _ensure_period(f"题目告诉我们：{known_part}；要求我们{target}")
        if known_part:
            clues_s = "、".join(clues[:3])
            return _ensure_period(f"题目给出了「{clues_s}」等已知信息，要求我们{target}")
    # Fallback using clean stem summary (filtering camera staging intro)
    body = _CAMERA_INTRO_RE.sub("", stem)
    if len(body) <= 78:
        return _ensure_period(f"读清题目条件：{body}")
    clues_s = "、".join(clues[:3])
    return _ensure_period(f"这道「{title[:16]}」给出了「{clues_s}」等关键条件，要我们按条件逐步推理并算出准确结果")


def _build_step3_derivation(item: Dict[str, Any], ans: str) -> List[str]:
    truth = item.get("solved_truth") or {}
    raw_eqs = [str(e).strip() for e in (truth.get("equationLines") or []) if str(e).strip() and not has_any_placeholder(e)]
    existing_steps = item.get("existing_steps") or []

    deriv: List[str] = []
    seen_norm = set()
    nums_circled = ("①", "②", "③", "④")

    for st in existing_steps:
        if not isinstance(st, dict):
            continue
        t = _strip_end_punct(str(st.get("title") or ""))
        f = _strip_end_punct(str(st.get("formula") or ""))
        n = _CAMERA_INTRO_RE.sub("", _strip_end_punct(str(st.get("narration") or "")))
        # Skip pure camera-staging intro steps without concrete math content
        if not f and not n:
            continue
        if re.match(r"^观察.{0,12}(?:情境图|草地|画面|校园|图)$", t) and not re.search(r"\d|[=+\-×÷<>＞＜]", f):
            continue
        if f and t:
            # Avoid duplicate prefix like "观察草地：观察草地"
            if f.startswith(t) or t in f:
                line = f
            else:
                line = f"{t}：{f}"
        elif f:
            line = f
        else:
            line = _safe_truncate(n, 58)
        line = _safe_truncate(_clean_text(line), 76)
        norm_k = re.sub(r"\s+", "", line)
        if line and norm_k not in seen_norm and not has_any_placeholder(line):
            seen_norm.add(norm_k)
            deriv.append(f"{nums_circled[len(deriv)]} {line}")
        if len(deriv) >= 3:
            break

    # Guarantee verified truth equations are represented
    for eq in raw_eqs:
        eq_clean = _safe_truncate(_clean_text(eq), 72)
        eq_norm = re.sub(r"\s+", "", eq_clean)
        if eq_clean and all(eq_norm not in s and s not in eq_norm for s in seen_norm):
            if len(deriv) < 4:
                seen_norm.add(eq_norm)
                deriv.append(f"{nums_circled[len(deriv)]} 列式核对：{eq_clean}")

    if not deriv:
        deriv = [f"① 按破题思路分步得出：{ans}"]
    elif len(deriv) == 1:
        ans_short = _safe_truncate(ans, 64)
        if re.sub(r"\s+", "", ans_short) not in re.sub(r"\s+", "", deriv[0]):
            deriv.append(f"② 汇总检查得出结论：{ans_short}")
    return deriv[:4]


def _build_pedagogy_by_concept(
    concept: str,
    item: Dict[str, Any],
    clues: List[str],
    ans: str,
) -> Tuple[str, str, Dict[str, Any], str, str, Dict[str, Any]]:
    """
    Returns `(step2_breakthrough, step4_takeaway, socratic_quiz, render_mode, subtype, engine_params)`
    deeply tailored to the Grade 1-2 concept AND the real numbers in this specific problem.
    """
    stem = str(item.get("stem") or "")
    title = str(item.get("title") or "")
    truth = item.get("solved_truth") or {}
    eq_list = [str(e) for e in (truth.get("equationLines") or [])]
    combined = f"{stem} {' '.join(eq_list)}"
    ans_clean = _strip_end_punct(ans)
    short_ans = _safe_truncate(ans_clean.split("；")[0].split("，")[0], 26)

    # Helper to guarantee 3 crisp, valid, non-duplicate options with closed brackets
    def _quiz(q: str, correct: str, wrongs: List[str], exp: str) -> Dict[str, Any]:
        c_clean = _safe_truncate(_clean_text(correct), 34)
        opts = [c_clean]
        for w in wrongs:
            wc = _safe_truncate(_clean_text(w), 34)
            if wc and wc not in opts:
                opts.append(wc)
        while len(opts) < 3:
            extra = _make_numeric_options(c_clean)
            added = False
            for e in extra:
                if e not in opts:
                    opts.append(e)
                    added = True
                    break
            if not added:
                opts.append("先审清题目条件再判断" if len(opts) == 1 else "把两个方向混在一起算")
        return {
            "question": _clean_text(q),
            "options": opts[:3],
            "answer": c_clean,
            "explanation": _ensure_period(exp),
            "hint": _safe_truncate(_clean_text(exp), 54),
        }

    # --- 1. 凑十法 (1B U1) ---
    if concept == "make_ten_add":
        m = re.search(r"(?<!\d)([5-9])\s*\+\s*([2-9])(?!\d)", combined)
        if not m:
            m = re.search(r"(?<!\d)([2-9])\s*\+\s*([5-9])(?!\d)", combined)
        if m:
            a, b = int(m.group(1)), int(m.group(2))
            if a + b > 10:
                big, small = (a, b) if a >= b else (b, a)
                need = 10 - big
                rest = small - need
                total = big + small
                s2 = f"看到 {a} + {b} 超过 10，用“凑十法”最省力：先看大数 {big} 离整十 10 还差 {need}，所以把小数 {small} 拆成 {need} 和 {rest}，先凑满 10 再加剩下的 {rest}！"
                s4 = f"易错坑：把 {small} 拆出 {need} 凑满 10 后，别漏加剩下的 {rest}！口诀“看大数、拆小数、凑成十、加剩数”。答：{ans_clean}。"
                qz = _quiz(
                    f"用凑十法算 {big} + {small} 时，应该把 {small} 拆成哪两个数来帮 {big} 凑满 10？",
                    f"{need} 和 {rest}",
                    [f"{max(1, need - 1)} 和 {rest + 1}", f"{need + 1} 和 {max(0, rest - 1)}"],
                    f"{big} 差 {need} 就能凑成 10，所以要把 {small} 拆成 {need} 和 {rest}，算 10 + {rest} = {total}",
                )
                return s2, s4, qz, "planar_25d", "make_ten", {"a": big, "b": small, "split_b": [need, rest], "sum": total}
        s2 = "算 20 以内进位加法用“凑十法”：先看较大加数离 10 差几，就把另一个加数拆成“差数”和“剩数”，先凑成 10 再加剩数，一眼口算不出错！"
        s4 = f"易错坑：拆数凑十时别把剩下的部分算丢，凑满 10 再加剩数最稳。口诀“看大数、拆小数、凑成十、加剩数”。答：{ans_clean}。"
        qz = _quiz(
            "计算 20 以内进位加法用“凑十法”，为什么要拆较小的那个数？",
            "拆出需要的数先帮大数凑满10",
            ["为了把两个数都变小", "因为小数不能直接相加"],
            "凑成整十 10 以后，10 加几就能直接口算，又快又不易算错",
        )
        return s2, s4, qz, "whiteboard_tutor", "clever_calc", {}

    # --- 2. 破十法 / 退位减 (1B U3) ---
    if concept == "break_ten_sub":
        m = re.search(r"(?<!\d)(1[1-8])\s*[-−]\s*([2-9])(?!\d)", combined)
        if m:
            minu, sub = int(m.group(1)), int(m.group(2))
            ones = minu - 10
            rem10 = 10 - sub
            diff = minu - sub
            s2 = f"算 {minu} - {sub} 时个位 {ones} 不够减 {sub}，用“破十法”：把 {minu} 破成整十 10 和个位 {ones}，先拿 10 减 {sub} 剩 {rem10}，再把 {rem10} 和个位 {ones} 合起来！"
            s4 = f"易错坑：算出 10 - {sub} = {rem10} 后，千万别忘了加上个位原来的 {ones}！口诀“破十先减，余数加个位”。答：{ans_clean}。"
            qz = _quiz(
                f"用破十法算 {minu} - {sub}，第一步算出 10 - {sub} = {rem10} 后，下一步要怎么做？",
                f"加上个位剩下的 {ones} 得 {diff}",
                [f"再减去个位的 {ones}", f"直接写得数 {rem10}"],
                f"{minu} 分成 10 和 {ones}，10 减完 {sub} 得 {rem10}，必须再加回 {ones} 才是 {diff}",
            )
            return s2, s4, qz, "planar_25d", "break_ten", {"minuend": minu, "subtrahend": sub, "split_minuend": [10, ones], "diff": diff}
        s2 = "遇到 20 以内个位不够减的退位减法，用“破十法”把十几分成 10 和几，先用 10 减除数再加个位；也可以“想加算减”反过来验算！"
        s4 = f"易错坑：破十减完 10 之后别漏加个位上的数，记得用加法反向检查。口诀“破十先减，余数加个位”。答：{ans_clean}。"
        qz = _quiz(
            "计算十几减几、个位不够减时，破十法的第一步应该怎么拆被减数？",
            "把十几拆成 10 和个位上的几",
            ["把减数拆成 10 和几", "把两个数直接相加"],
            "把十几拆成 10 和个位上的几，就能先用 10 轻松减去减数，再加回个位",
        )
        return s2, s4, qz, "whiteboard_tutor", "vertical_arith", {}

    # --- 3. 钟面时间 (1A U5 / 2B U3) ---
    if concept == "clock_time":
        m_hm = re.search(r"(\d{1,2})\s*[时点:]\s*(?:(\d{1,2})\s*分?|半)?", combined)
        sh = int(m_hm.group(1)) % 24 if m_hm else 7
        sm = 30 if (m_hm and "半" in m_hm.group(0)) else (int(m_hm.group(2)) % 60 if (m_hm and m_hm.group(2)) else 0)
        m_el = re.search(r"(?:再过|经过|过了|走了)\s*(\d{1,3})\s*分", stem)
        el = int(m_el.group(1)) if m_el else 0
        total_m = sh * 60 + sm + el
        eh, em = (total_m // 60) % 24, total_m % 60
        if el > 0:
            s2 = f"算经过时间盯紧“1小时=60分”：从 {sh}时{sm:02d}分 起拨动分针走 {el} 分钟，分钟相加满 60 就向小时进 1！"
            s4 = f"易错坑：时钟是 60 进制不是 100 进制，满 60 分就要进 1 时！口诀“短针看时，长针看分，满60进1”。答：{ans_clean}。"
            qz = _quiz(
                f"从 {sh}:{sm:02d} 再过 {el} 分钟，分针满 60 分时应该怎么进位？",
                f"向小时进1，到达 {eh}:{em:02d}",
                ["满100分才向小时进1", "小时不变只改分钟"],
                f"1 小时等于 60 分钟，{sh}:{sm:02d} 经过 {el} 分钟正好是 {eh}:{em:02d}",
            )
        else:
            s2 = "认读钟面口诀记两根针：又短又粗的是时针，刚走过数字几就是几时；又细又长的是分针，指向 12 是整时，指向 6 是半时（30 分）！"
            s4 = f"易错坑：半时（如8时半）的时针在 8 和 9 正中间，要读刚走过的小数 8 而不是 9！口诀“时针看走过，分针指12整、指6半”。答：{ans_clean}。"
            qz = _quiz(
                "在钟面上认读半时（如 8 时半）时，时针会指在什么位置？",
                "指在 8 和 9 的正中间",
                ["正对数字 8 一动不动", "正对数字 9"],
                "分针走半圈到 6 时，时针也走了半格，停在两个相邻数字中间，读刚走过的那个小时数",
            )
        return s2, s4, qz, "planar_25d", "clock_elapsed", {"start_hour": sh, "start_min": sm, "elapsed_min": el, "end_hour": eh, "end_min": em}

    # --- 4. 直尺与长度测量 (2A U2) ---
    if concept == "ruler_cm_m":
        m_span = re.search(r"从\s*(\d+(?:\.\d+)?)\s*(?:厘米|cm|毫米|mm)?\s*(?:到|至)\s*(\d+(?:\.\d+)?)", combined)
        m_len = re.search(r"(\d+(?:\.\d+)?)\s*(厘米|cm|毫米|mm|米)", combined)
        if m_span:
            s_v, e_v = float(m_span.group(1)), float(m_span.group(2))
            unit = "mm" if "毫米" in stem else ("m" if "米" in stem and "厘米" not in stem else "cm")
        elif m_len:
            s_v, e_v = 0.0, float(m_len.group(1))
            u_r = m_len.group(2)
            unit = "mm" if u_r in ("毫米", "mm") else ("m" if u_r == "米" else "cm")
        else:
            s_v, e_v, unit = 0.0, 10.0, "cm"
        ln_v = round(abs(e_v - s_v), 4)
        is_broken = s_v > 0.01 or "断尺" in stem or "不是0" in stem
        if is_broken:
            s2 = f"用断尺量物体绝不能直接读终点刻度！起点对在 {_fmt_num(s_v)}、终点对在 {_fmt_num(e_v)}，必须用“终点刻度 − 起点刻度”算出中间真正占了多少格！"
            s4 = f"易错坑：起点没对准 0 时直接读终点就会多算前面空掉的刻度！口诀“断尺量长度，大刻度减小刻度”。答：{ans_clean}。"
            qz = _quiz(
                f"物体左端对准刻度 {_fmt_num(s_v)}、右端对准刻度 {_fmt_num(e_v)}，物体实际长度怎么算？",
                f"终点减起点：{_fmt_num(e_v)} - {_fmt_num(s_v)} = {_fmt_num(ln_v)}",
                [f"直接读终点刻度 {_fmt_num(e_v)}", f"两端相加：{_fmt_num(e_v)} + {_fmt_num(s_v)}"],
                f"长度是两端之间包含的格数，所以用 {_fmt_num(e_v)} - {_fmt_num(s_v)} = {_fmt_num(ln_v)}",
            )
            return s2, s4, qz, "planar_25d", "ruler_measure", {"start_cm": s_v, "end_cm": e_v, "length": ln_v, "unit": unit}
        if re.search(r"选.*单位|填.*厘米.*米|有多长|身高|门高|铅笔", stem):
            s2 = "选长度单位用“身体尺”做参照：指甲盖宽约 1 厘米（量铅笔、橡皮等短物），双臂张开约 1 米（量教室、大树、身高），1 米 = 100 厘米！"
            s4 = f"易错坑：看清数字大小再配单位，比如“门高2米”不能写成“2厘米”！口诀“短物用厘米，长物用米，1米等于100厘米”。答：{ans_clean}。"
            qz = _quiz(
                "量较短的文具（如橡皮、铅笔）和较长的教室门高，分别常用什么单位？",
                "短物用厘米，长物用米",
                ["短物用米，长物用厘米", "全部都只能用米"],
                "1 厘米约指甲盖宽适合量短物，1 米约张开双臂长适合量高大物体",
            )
            return s2, s4, qz, "whiteboard_tutor", "fill_blank", {}
        s2 = "看清直尺刻度：每个相邻大数之间是 1 厘米，物体左端对齐 0 刻度直接读右端，左端没对齐 0 就用右端刻度减左端刻度！"
        s4 = f"易错坑：填缺失刻度时要按 0、1、2… 顺序逐格核对，别漏掉起点 0！口诀“刻度从0起，长度看跨度”。答：{ans_clean}。"
        qz = _quiz(
            "直尺最左端的起点刻度标着数字几？",
            "0（表示测量的起点）",
            ["1（从1开始算）", "10（整十起点）"],
            "直尺上的 0 刻度线表示测量的起点，从 0 到 1 才是完整的 1 厘米",
        )
        return s2, s4, qz, "planar_25d", "ruler_measure", {"start_cm": s_v, "end_cm": e_v, "length": ln_v, "unit": unit}

    # --- 5. 立体图形 & 搭积木 (1A U5) ---
    if concept == "solid_3d_shapes":
        m_blk = re.search(r"(\d{1,2})\s*(?:个|块).*?(?:正方体|积木)", combined)
        n_b = max(2, min(12, int(m_blk.group(1)))) if m_blk else 5
        voxels = [[i % 3, i // 6, (i // 3) % 2] for i in range(n_b)]
        s2 = "认识立体图形抓“面和滚动”特点：长方体、正方体都是平平的面最稳当，圆柱立着稳、横着能滚，球到处能滚；数搭好的积木要一层一层数，别漏掉压在底下的那块！"
        s4 = f"易错坑：想把积木搭得又高又稳，一定要把平面的长方体、正方体放下面，球放下面会滚倒！口诀“平面稳、曲面滚，数积木按层不漏底”。答：{ans_clean}。"
        qz = _quiz(
            "搭积木想搭得又稳又高，下面哪种图形绝对不能放在最底层当底座？",
            "球（曲面到处滚，站不稳）",
            ["长方体（六个面平平的）", "正方体（六个面方方正正）"],
            "球表面全是曲面、放哪里都会滚，所以不能当底座，平面的长正方体最稳",
        )
        return s2, s4, qz, "spatial_3d", "voxel_3view", {"voxels": voxels}

    # --- 6. 展开与折叠 (2B U2) ---
    if concept == "cube_net_fold":
        default_grid = [(1, 0), (0, 1), (1, 1), (2, 1), (3, 1), (1, 2)]
        faces = [{"id": str(i + 1), "label": str(i + 1), "grid": [gx, gy]} for i, (gx, gy) in enumerate(default_grid)]
        s2 = "拆折立体盒子先选一个面作底面固定不动，再想象把相连的四个侧面沿棱线向上折 90° 合拢，同一排里“隔一格”的两个面折叠后正好面对面！"
        s4 = f"易错坑：相邻挨着的两个面折起来会共享一条棱，绝对不会成为相对面！口诀“定底面、折侧面、隔一格是相对面”。答：{ans_clean}。"
        qz = _quiz(
            "在正方体 1-4-1 展开图中，折叠成立体后哪两个面会成为相对的面？",
            "同一行里中间隔着一格的两个面",
            ["紧挨着共享一条边的两个面", "任意随便选两个面"],
            "相邻的面会折成 90° 夹角，只有中间隔一格的面折起来才正对彼此",
        )
        return s2, s4, qz, "spatial_3d", "cube_net", {"pattern": "1-4-1", "faces": faces, "opposite_pairs": [["1", "6"], ["2", "4"], ["3", "5"]]}

    # --- 7. 天平平衡 ---
    if concept == "balance_scale":
        m_lr = re.search(r"左(?:侧|边).{0,10}?(\d+).*?右(?:侧|边).{0,10}?(\d+)", stem)
        lv = int(m_lr.group(1)) if m_lr else 5
        rv = int(m_lr.group(2)) if m_lr else 6
        delta = rv - lv
        s2 = f"把天平想象成数学等号“=”：左边 {lv}、右边 {rv}，哪边重就会往哪边压低；想调平天平，只要给轻的一边补上差数 {abs(delta)}，或从重的一边拿走 {abs(delta)}！"
        s4 = f"易错坑：天平两边增减数量后必须再次确认左右总和相等！口诀“天平就是等号，左右一样重才平衡”。答：{ans_clean}。"
        qz = _quiz(
            f"天平左边有 {lv} 块积木、右边有 {rv} 块积木，怎样调整才能立刻平衡？",
            f"轻的一边补 {abs(delta)} 块（或重的一边拿走 {abs(delta)} 块）" if delta != 0 else "左右已经相等，保持不动",
            ["两边同时各加 2 块", "往重的一边再加 1 块"],
            f"天平平衡要求左右数量相等，左右相差 {abs(delta)}，补齐或减去差数就能平衡",
        )
        return s2, s4, qz, "spatial_3d", "scale_balance", {
            "left_items": [{"label": "左侧托盘", "weight": 1.0, "count": max(1, lv)}],
            "right_items": [{"label": "右侧托盘", "weight": 1.0, "count": max(1, rv)}],
            "delta": float(delta),
            "balanced": delta == 0,
        }

    # --- 8. 排队序数与之间 (1A U1 / U99) ---
    if concept == "cardinal_vs_ordinal":
        m_tot = re.search(r"共\s*(\d{1,2})", stem)
        tot = int(m_tot.group(1)) if m_tot else 6
        s2 = "排队问题一定要分清“一共有几只（总数）”和“排在第几（某一只的位置）”：先看准从左数还是从右数，给每个角色标上 1、2、3… 序号就不会数错！"
        s4 = f"易错坑：别把“第几”和“几个”混为一谈，求“之间”时更要记得减去两头本人！口诀“先看方向标序号，总数看结尾，位置看本人”。答：{ans_clean}。"
        qz = _quiz(
            "排队计数时，“一共 6 只动物”和“排第 6 的动物”有什么区别？",
            "6只是总数，第6只指排在最后的那1只",
            ["两个意思完全一样，都表示6只", "第6只表示前面有6只"],
            "“几个”表示总数量（基数），“第几”只表示某一个特定位置（序数）",
        )
        return s2, s4, qz, "story_cinema", "queue_between", {"first_pos": 1, "second_pos": tot, "between_count": max(0, tot - 2), "total": tot}

    # --- 9. 周期循环 ---
    if concept == "periodic_cycle":
        s2 = "找重复规律先用竖线把“一组完整循环”框出来（比如 ABAB 是 2 个一组、黄红绿是 3 个一组），求第几个就用除法看余数：余 1 是第 1 个，没有余数是最后一个！"
        s4 = f"易错坑：整除没有余数时，对应的是每组的“最后一个”而不是第 1 个！口诀“先圈一组定周期，求第几个看余数”。答：{ans_clean}。"
        qz = _quiz(
            "按“黄、红、绿、黄、红、绿……”每 3 个一组循环排列，整除没有余数时对应哪个颜色？",
            "每组最后一个（绿色）",
            ["每组第一个（黄色）", "每组中间一个（红色）"],
            "没有余数说明刚好排完整数个完整周期，落在每一组的最后一个位置",
        )
        return s2, s4, qz, "story_cinema", "periodic_climb", {"total_height": 10.0, "up": 3.0, "down": 0.0, "net_per_cycle": 3.0, "cycles": 4, "unit": "组"}

    # --- 10. 1A 0的意义 ---
    if concept == "zero_meaning":
        s2 = "数字 0 本领很大，不光表示“一个也没有”，在直尺上表示“起点”、在温度计上表示“分界”、在门牌电话号里还能“占位编号”！"
        s4 = f"易错坑：别以为 0 只能表示“没有”，在不同生活物品上含义不同！口诀“0有四本领：没有、起点、分界、占位”。答：{ans_clean}。"
        qz = _quiz(
            "直尺最左端标着的“0”表示什么意思？",
            "表示测量的起点",
            ["表示这把尺子坏了没有长度", "表示 10 厘米"],
            "直尺上的 0 刻度代表起点，从 0 开始量才能读出准确长度",
        )
        return s2, s4, qz, "whiteboard_tutor", "word_board", {}

    # --- 11. 1A 一一对应比大小 ---
    if concept == "one_to_one_compare":
        s2 = "比多少最准的方法是“一一对应连线”：把两种物品一个对一个连起来，有剩下的那种就多；写大于号“>”和小于号“<”记住“大口朝大数，尖尖朝小数”！"
        s4 = f"易错坑：看到 > 和 < 别写反方向，开口永远对着较大的数！口诀“一一对应比多少，大口永远吃大数”。答：{ans_clean}。"
        qz = _quiz(
            "填写大于号“>”和小于号“<”时，怎么快速判断开口应该朝哪边？",
            "开口永远朝向较大的数，尖角朝小数",
            ["开口永远朝左边", "开口永远朝向较小的数"],
            "把符号想象成小鳄鱼的嘴巴，大口永远吃较大的那个数",
        )
        return s2, s4, qz, "whiteboard_tutor", "compare_eq", {}

    # --- 12. 1A 5以内/10以内加减法 ---
    if concept == "add_sub_within_10":
        is_sub = bool(re.search(r"还剩|飞走|吃掉|拿走|破了|走了|减|-|−", stem))
        if is_sub:
            s2 = "读清故事里的变化：东西被吃掉、飞走或拿走，数量变少了求“还剩多少”，就用总数减去去掉的部分；先数准原来一共有几个，再减去划掉的几个！"
            s4 = f"易错坑：列减法算式一定要用“原来的总数”作被减数，不能只拿剩下的两部分相减！口诀“飞走吃掉求剩余，总数减去去掉的”。答：{ans_clean}。"
            qz = _quiz(
                "看图列减法算式求“还剩多少”时，减号前面应该写哪个数？",
                "原来一共的总数",
                ["剩下没划掉的数", "划掉的那一部分数"],
                "减法是从原来的总数里去掉一部分，所以减号前面必须是总数",
            )
        else:
            s2 = "求“一共有多少”是把两部分合起来，用加法计算；记住数的分与合（如凑 5、凑 10），看到连加连减要按从左往右的顺序一步一步算！"
            s4 = f"易错坑：看图列式先数清左右两边各有多少，别数重也别漏数！口诀“合起来求一共用加法，从左到右按步算”。答：{ans_clean}。"
            qz = _quiz(
                "题目问两群小动物“一共有多少只”时，应该用什么运算把两部分合起来？",
                "加法（把两部分数量合在一起）",
                ["减法（用大数减小数）", "不用计算随便猜"],
                "求两部分合起来的总数要用加法计算",
            )
        return s2, s4, qz, "whiteboard_tutor", "fill_blank", {}

    # --- 13. 分类与统计 (1A U3 / 2B U7) ---
    if concept == "classification":
        s2 = "做分类题最关键的是“先定好统一标准”（比如按用途、按形状或按颜色），每次分类只用同一个标准逐个勾选并画记号，分完一定要把各组数量加起来核对总数！"
        s4 = f"易错坑：分类标准不同，分出来的组别不同，但所有物品的总数永远不变！口诀“先定标准逐个分，分完加总防漏数”。答：{ans_clean}。"
        qz = _quiz(
            "把同一批物品先按“形状”分类、再按“颜色”分类，两次分完后物品的总数会怎样？",
            "总数完全不变",
            ["按颜色分总数会变多", "按形状分总数会变少"],
            "换分类标准只是分组方式变了，物品本身没增没减，总数一定保持不变",
        )
        return s2, s4, qz, "whiteboard_tutor", "word_board", {}

    # --- 14. 1B 11-20数位与计数器 ---
    if concept == "place_value_20":
        s2 = "认识 11~20 抓“满十进一”：10 根单根小棒捆成 1 捆就是 1 个十，在计数器上十位拨 1 颗珠子就顶个位 10 颗珠子，十位是几就是几个十、个位是几就是几个一！"
        s4 = f"易错坑：写数时如果个位一颗珠子也没有（如 20），一定要写 0 占位，绝不能只写 2！口诀“十位1颗顶10个，个位无珠0占位”。答：{ans_clean}。"
        qz = _quiz(
            "计数器十位上的 1 颗珠子，和个位上的几颗珠子表示的数一样大？",
            "个位上的 10 颗珠子",
            ["个位上的 1 颗珠子", "个位上的 5 颗珠子"],
            "满十进一，十位上 1 颗珠子表示 1 个十，等于个位上的 10 颗珠子",
        )
        return s2, s4, qz, "whiteboard_tutor", "fill_blank", {}

    # --- 15. 1B 求比多比少 / 相差 ---
    if concept == "compare_diff":
        s2 = "看到“谁比谁多几个”“谁比谁少几个”或“还缺几个”，把两个量一一对齐：去掉同样多的那一段，剩下多出来的相差部分，就是用大数减去小数！"
        s4 = f"易错坑：别一看到“多”字就乱用加法！问“A比B多几”是在求相差多少，必须用减法！口诀“求比多比少，大数减小数”。答：{ans_clean}。"
        qz = _quiz(
            "题目问“红花比黄花多几朵”或“椅子比人少几把”，应该用什么方法算相差多少？",
            "用大数减去小数（减法）",
            ["把两个数直接相加", "只数较小的那个数"],
            "求两个数量相差多少（多几、少几、缺几），都要去掉同样多部分，用大数减小数",
        )
        return s2, s4, qz, "whiteboard_tutor", "word_board", {}

    # --- 16. 1B 100以内数 & 百数表 & 数轴 ---
    if concept == "numbers_100_chart":
        nums = [float(x) for x in re.findall(r"(?<![.\d])\d{1,3}(?!\d)", stem)[:5]]
        if re.search(r"数轴|跳一跳", stem) and len(nums) >= 2:
            lo = 0.0
            hi = max(20.0, math.ceil(max(nums) / 10.0) * 10.0 + 10.0)
            s2 = "看数轴跳格最直观：向右跳越来越大用加法，向左跳越来越小用减法；数轴上越靠右的数越大，越靠左的数越小！"
            s4 = f"易错坑：看清数轴上每一小格代表 1 还是 10，再数一共跳了几格！口诀“数轴右大左小，右跳加、左跳减”。答：{ans_clean}。"
            qz = _quiz(
                "在从左往右画的数轴上，数的位置越靠右边说明什么？",
                "这个数越大",
                ["这个数越小", "和左边一样大"],
                "数轴从左到右按从小到大排列，越往右数值越大",
            )
            return s2, s4, qz, "planar_25d", "number_line", {"min": lo, "max": hi, "points": nums[:4], "jumps": [{"from": nums[0], "to": nums[1], "label": "跳格标定"}], "unit": ""}
        if re.search(r"多得多|多一些|少得多|少一些|差不多", stem):
            s2 = "判断“多得多/多一些”看两数相差幅度：相差很小、离得很近用“多一些/少一些”；相差特别悬殊用“多得多/少得多”！"
            s4 = f"易错坑：先看清谁和谁比，再判断差值是大还是小！口诀“差一点用一些，差很多用得多”。答：{ans_clean}。"
            qz = _quiz(
                "98 只鸡、92 只鸭、22 只鹅相比，鸡比鹅应该怎么描述？",
                "多得多（相差非常悬殊）",
                ["多一些（只差一点点）", "差不多"],
                "98 和 22 相差 76 非常悬殊，要用“多得多”；98 和 92 只差 6 才用“多一些”",
            )
            return s2, s4, qz, "whiteboard_tutor", "compare_eq", {}
        s2 = "掌握 100 以内的数抓两条秘诀：一是在百数表里“左右相邻差 1、上下相邻差 10”；二是比两位数大小“先比十位，十位相同再比个位”！"
        s4 = f"易错坑：10 个十是 100，读数写数都要从高位（左边）起！口诀“百数表横差1竖差10，比大小先看十位”。答：{ans_clean}。"
        qz = _quiz(
            "在百数表中，一个数正下方紧挨着的那个数比它大多少？",
            "大 10（上下相邻相差 10）",
            ["大 1（左右才差 1）", "大 5"],
            "百数表每行有 10 个数，所以同一列上下相邻的两个数正好相差 10",
        )
        return s2, s4, qz, "whiteboard_tutor", "fill_blank", {}

    # --- 17. 1B 两位数不进退位加减 ---
    if concept == "two_digit_no_carry":
        s2 = "两位数不进退位加减的核心法则是“相同数位对齐”：个位和个位相加减（几根单棒），十位和十位相加减（几捆整十），绝不能把个位数错加到十位上！"
        s4 = f"易错坑：例如 32 + 5，5 是 5 个一，只能和个位的 2 相加得 37，绝不能加到十位变成 82！口诀“个位对个位，十位对十位”。答：{ans_clean}。"
        qz = _quiz(
            "计算两位数加一位数（如 32 + 5）时，5 应该和 32 的哪一位相加？",
            "和个位上的 2 相加",
            ["和十位上的 3 相加", "十位个位各加一次 5"],
            "相同数位才能相加减，5 表示 5 个一，必须和个位的 2 相加",
        )
        return s2, s4, qz, "whiteboard_tutor", "vertical_arith", {}

    # --- 18. 1B 平面图形印画与七巧板 ---
    if concept == "plane_shapes_print":
        s2 = "立体图形印在纸上会留下平平的“脚印”（面在体上）：长方体印长方形、正方体印正方形、圆柱底面印圆；数拼图或组合图形要按“先单一小块、再两块拼、再整体”的顺序数才不漏！"
        s4 = f"易错坑：长方形和正方形都有 4 条直边，但正方形四条边一样长；数组合图形千万别漏掉拼出来的大图形！口诀“面在体上找脚印，分类有序数图形”。答：{ans_clean}。"
        qz = _quiz(
            "用圆柱的平平的底面沾上印泥印在白纸上，能印出什么平面图形？",
            "圆形",
            ["三角形", "正方形"],
            "圆柱的上下两个底面是平平的圆形，印在纸上就会得到一个圆",
        )
        return s2, s4, qz, "whiteboard_tutor", "word_board", {}

    # --- 19. 2A 两位数进退位竖式 ---
    if concept == "two_digit_carry_borrow":
        is_sub = bool(re.search(r"退位|借|减|还剩|找回|比.*少|-|−", stem))
        if is_sub:
            s2 = "两位数退位减法列竖式记住三步：相同数位对齐、从个位减起，个位不够减就向十位“借 1 当 10”点上退位点，十位算之前先减掉借走的 1！"
            s4 = f"易错坑：十位被借走 1 以后千万别忘了少算 1！口诀“数位对齐个位起，不够借1点上点”。答：{ans_clean}。"
            qz = _quiz(
                "列竖式计算两位数退位减法、个位不够减向十位借 1 后，十位上的数要怎么变化？",
                "先减去借走的 1 再相减",
                ["十位保持不变直接减", "十位反而要加 1"],
                "十位借出 1 个十给个位，点上退位点提醒自己十位已经少了 1",
            )
        else:
            s2 = "两位数进位加法列竖式记住三步：相同数位对齐、从个位加起，个位相加满 10 就向十位进 1（在十位右下角标上小 1），算十位时连同小 1 一起加！"
            s4 = f"易错坑：十位相加时最容易漏加进位的小 1！口诀“相同数位对齐，个位满十向十位进1”。答：{ans_clean}。"
            qz = _quiz(
                "列竖式算两位数进位加法，个位相加满 10 后应该怎么处理？",
                "向十位进 1，个位只写剩下的数",
                ["把两位数直接全写在个位", "把 10 扔掉不管"],
                "满十进一，把 10 个一变成 1 个十进到十位，算十位时记得加上这个小 1",
            )
        return s2, s4, qz, "whiteboard_tutor", "vertical_arith", {}

    # --- 20. 2A 乘法初步 ---
    if concept == "multiplication_concept":
        s2 = "乘法就是“求几个相同加数的和”的简便写法！看清每组有几个（相同加数）、一共有几组（个数），横着看和竖着看方阵都能列出乘积相等的乘法算式！"
        s4 = f"易错坑：只有加数完全相同时才能直接改写成乘法；数方阵时先数每行几个再数有几行！口诀“几个几相加，乘法最省力”。答：{ans_clean}。"
        qz = _quiz(
            "下面哪种加法算式可以直接改写成乘法算式？",
            "加数完全相同的连加（如 4+4+4）",
            ["任意不同的数相加（如 3+4+5）", "只有两个不同数相减"],
            "乘法表示几个相同加数的和，只有每个加数都相等才能直接写成乘法",
        )
        return s2, s4, qz, "whiteboard_tutor", "clever_calc", {}

    # --- 21. 2A 乘法口诀 ---
    if concept == "times_table":
        s2 = "背熟 2~9 乘法口诀不仅靠死记，忘记时可以用“拆分推算”：比如忘了 7×8，就拆成 7×5 + 7×3 或比 7×7 多 1 个 7，一句口诀通常还能写出两道乘法算式！"
        s4 = f"易错坑：别把“几加几”和“几乘几”弄混（如 4+4=8，4×4=16）！口诀“忘了口诀拆着算，前后相邻差一份”。答：{ans_clean}。"
        qz = _quiz(
            "假如一时忘了 7 × 8 等于多少，可以用下面哪种聪明办法立刻推出来？",
            "先算 7 × 7 = 49，再加 1 个 7 得 56",
            ["用 7 + 8 = 15", "用 7 × 7 减去 7"],
            "8 个 7 比 7 个 7 正好多 1 个 7，所以 49 + 7 = 56",
        )
        return s2, s4, qz, "whiteboard_tutor", "fill_blank", {}

    # --- 22. 2A 平均分与除法 ---
    if concept == "equal_division":
        s2 = "看到“平均分”“每份同样多”“可以分成几份”就是除法！想清总数（被除数）、每份数和份数三者关系，算商时用“想乘法口诀求商”最快最准！"
        s4 = f"易错坑：平均分要求每一份数量必须完全一样多；写除法算式时总数永远放在除号前面！口诀“平均分用除法，想口诀算商”。答：{ans_clean}。"
        qz = _quiz(
            "把 12 块糖“平均分”给 3 个小朋友，必须满足什么条件才叫平均分？",
            "每个小朋友分到的块数完全一样多",
            ["只要分完就行，多少无所谓", "第一个小朋友分最多"],
            "平均分的核心定义就是每份分得同样多，这样才能用 12 ÷ 3 = 4 求解",
        )
        return s2, s4, qz, "whiteboard_tutor", "word_board", {}

    # --- 23. 2A 倍的认识 ---
    if concept == "multiple_times":
        ask_times = bool(re.search(r"几倍|是.*的.*倍", stem))
        if ask_times:
            s2 = "求“A 是 B 的几倍”，本质是看 A 里面包含几个 B，所以用除法 A ÷ B！一定要牢记：“倍”表示两个数量之间的倍数关系，写结果时后面绝不加“倍”作单位！"
            s4 = f"易错坑：“倍”不是单位名称，算式得数后面不要写“（倍）”！口诀“求几倍用除法，倍字不作单位”。答：{ans_clean}。"
            qz = _quiz(
                "算式求出“大数里面有几个小数（求几倍）”后，得数后面要不要加“（倍）”作单位？",
                "不要，“倍”表示关系不是单位",
                ["一定要写“（倍）”作单位", "只有加法才写单位"],
                "“倍”反映两个数的倍数关系而不是计量单位，所以算式后面不写“倍”字",
            )
        else:
            s2 = "求“一个数的几倍是多少”，就是求几个这样大的数合起来一共是多少，所以用乘法计算！"
            s4 = f"易错坑：分清“求几倍用除法”和“求一个数的几倍用乘法”，先圈准谁是 1 份（标准量）！口诀“知一倍求几倍用乘法”。答：{ans_clean}。"
            qz = _quiz(
                "已知红花有 4 朵，蓝花的朵数是红花的 3 倍，求蓝花有几朵用什么算式？",
                "4 × 3 = 12（求 3 个 4 是多少）",
                ["4 + 3 = 7", "4 ÷ 3"],
                "蓝花是红花的 3 倍，就是 3 个 4 朵，用乘法 4 × 3 = 12",
            )
        return s2, s4, qz, "whiteboard_tutor", "word_board", {}

    # --- 24. 2A 轴对称与平移 ---
    if concept == "symmetry_translation":
        is_trans = bool(re.search(r"平移|华容道|移动|走几格", stem))
        if is_trans:
            s2 = "判断图形平移记住两点：平移只改变位置，不改变形状、大小和方向；数平移了几格不要数空白间隔，要盯紧图形上的同一个特征点，数它移动了几格！"
            s4 = f"易错坑：数平移格数最容易错数成两个图形之间的空隙格！口诀“平移盯一点，起点数到对应点”。答：{ans_clean}。"
            qz = _quiz(
                "数一个图形向右平移了几格时，应该怎么数才绝对不会错？",
                "找一个特征点，数它到新位置走了几格",
                ["只数两个图形中间空了几格", "数整个图形一共占了几格"],
                "图形平移的距离等于它上面任意一个点移动的格数，盯住对应点最准确",
            )
        else:
            s2 = "判断轴对称图形看“对折重合”：沿一条直线（对称轴）对折后，左右两边图案能严丝合缝完全重合就是轴对称；剪对称图案时只需在折痕一侧画出一半轮廓！"
            s4 = f"易错坑：剪轴对称图形一定要把图案的中心贴着“折痕”画，画反了剪开会断成两半！口诀“对折重合轴对称，画半边靠折痕”。答：{ans_clean}。"
            qz = _quiz(
                "把纸对折后剪一个完整的轴对称图形，画一半轮廓时应该靠着哪条边？",
                "紧靠着对折的那条折痕边",
                ["靠着纸张开口的那一边", "随便画在纸中间"],
                "紧靠折痕剪开后左右相连才是一个完整的轴对称图案，靠开口边会剪成两半",
            )
        return s2, s4, qz, "whiteboard_tutor", "word_board", {}

    # --- 25. 2B 连加连减两步运算 ---
    if concept == "two_step_add_sub":
        s2 = "解决连续花钱、连续运走的两步问题有两种好思路：一是“从总数里依次连减”，二是“先把两次一共花掉的加起来，再用总数一次减去”，两种方法结果完全一样正好互相验算！"
        s4 = f"易错坑：连减竖式退位时别算丢借位点，用“先加后减”检验最保险！口诀“两步问题先找中间量，连减凑整都能验”。答：{ans_clean}。"
        qz = _quiz(
            "带 100 元先后买 28 元书包和 35 元文具盒，除了 100 - 28 - 35，还可以怎么算？",
            "先算一共花 28+35=63，再用 100-63",
            ["用 100 - 28 + 35", "用 28 + 35 + 100"],
            "连续减去两个数，等于减去这两个数的和，两种思路结果一致",
        )
        return s2, s4, qz, "whiteboard_tutor", "vertical_arith", {}

    # --- 26. 2B 有余数除法（进一法 vs 去尾法） ---
    if concept == "remainder_div":
        if re.search(r"租船|坐车|乘船|至少需要|运完|装完|帐篷", stem):
            s2 = "租船、坐车、运货类有余数除法必用“进一法”：先算商表示坐满几辆，剩下的余数虽然坐不满一辆，但人或货不能丢下，必须再多租 1 辆，所以答案是“商 + 1”！"
            s4 = f"易错坑：余数必须严格小于除数，且租船坐车有余数一定要商 + 1！口诀“租船运货进一法，只要有余就加1”。答：{ans_clean}。"
            qz = _quiz(
                "22 人去划船，每条船限乘 4 人，算出 22 ÷ 4 = 5（条）……2（人），至少要租几条船？",
                "6 条（剩下的 2 人也要再租 1 条）",
                ["5 条（剩下 2 人不管）", "7 条（多加 2 条）"],
                "租船问题不能落下剩下的 2 人，必须采用“进一法”：5 + 1 = 6（条）",
            )
        elif re.search(r"最多能买|最多能做|剪成|做衣服|买几", stem):
            s2 = "购物、做衣服类有余数除法必用“去尾法”：算出的余数（剩下的钱或布）不够再买 1 件或做 1 件，只能舍去不进一，所以最多只能取商！"
            s4 = f"易错坑：买东西剩的零钱不够再买一件时绝不能“商 + 1”！口诀“购物做衣去尾法，不够一件就舍余”。答：{ans_clean}。"
            qz = _quiz(
                "30 元买 9 元一本的画册，30 ÷ 9 = 3（本）……3（元），最多能买几本？",
                "3 本（剩的 3 元不够再买 1 本）",
                ["4 本（有余数就加 1）", "9 本"],
                "剩下的 3 元少于 9 元买不到第 4 本，购物问题用“去尾法”只取商 3",
            )
        else:
            s2 = "算有余数除法牢记铁律“余数一定要比除数小”！试商时想“除数乘几最接近被除数且不超过被除数”，算完立刻检查余数是否小于除数！"
            s4 = f"易错坑：如果算出的余数大于或等于除数，说明商试小了还能再分一份！口诀“余数总比除数小，商乘除数加余验”。答：{ans_clean}。"
            qz = _quiz(
                "在有余数的除法算式 □ ÷ 6 = 4 …… ☆ 中，余数 ☆ 最大只能是几？",
                "5（余数必须小于除数 6）",
                ["6（可以等于除数）", "7（可以大于除数）"],
                "余数必须严格小于除数，除数是 6 时，余数最大只能是 6 - 1 = 5",
            )
        return s2, s4, qz, "whiteboard_tutor", "word_board", {}

    # --- 27. 2B 万以内大数 ---
    if concept == "big_numbers_10k":
        if re.search(r"比|哪座山|最高|最低|排序|>", stem):
            s2 = "万以内大数比大小按两步走：第一步先比位数，位数多的数一定大（四位数总大于三位数）；第二步位数相同时，从最高位（千位）起一位一位往右比！"
            s4 = f"易错坑：千万别只看末尾数字或最高位数字忘了先数一共有几位！口诀“比大小先数位数，同位再从高位比”。答：{ans_clean}。"
            qz = _quiz(
                "比较 998 和 1002 的大小，第一步最应该先比什么？",
                "先比位数（四位数一定大于三位数）",
                ["先比个位上的 8 和 2", "直接看首数字 9 比 1 大"],
                "位数不同直接比位数，1002 是四位数，998 是三位数，所以 1002 > 998",
            )
            return s2, s4, qz, "whiteboard_tutor", "compare_eq", {}
        if re.search(r"估|大约|多少个字", stem):
            s2 = "估计文章或物体的总数量用“以小估大”法：先数清一小部分（如 1 行或 1 栏）大约有多少，再看整体大约有这样的几份，用乘法估出总数！"
            s4 = f"易错坑：估算不是瞎猜，要先找一个大小均匀的“标准份”作参照！口诀“先数一份作标准，看有几份再估总”。答：{ans_clean}。"
            qz = _quiz(
                "估计一页书大约有多少个字时，怎样估最合理？",
                "先数清 1 行约有几个字，再看共几行",
                ["从头到尾一字不漏全数完", "闭着眼睛随便说一个数"],
                "“以小估大”先找标准份（1 行或 1 栏），再乘份数既快又准",
            )
            return s2, s4, qz, "whiteboard_tutor", "word_board", {}
        s2 = "读写万以内大数紧盯“0 的规则”：中间不管有 1 个 0 还是连续 2 个 0，都只读一个“零”；末尾不管有几个 0，统统不读！写数时哪一位没珠子就写 0 占位！"
        s4 = f"易错坑：写数漏写中间的 0 会让数位错位（如三千零五写成 305）！口诀“中间连0只读一，末尾有0都不读，空位写0占好位”。答：{ans_clean}。"
        qz = _quiz(
            "读出万以内的数 4008 和 4800 时，关于“0”的读法正确的是哪一项？",
            "4008 只读一个零，4800 末尾的 0 不读",
            ["4008 读两个零，4800 读两个零", "两个数的 0 全部都不读"],
            "中间连续几个 0 只读一个“零”（四千零八），末尾不管几个 0 都不读（四千八百）",
        )
        return s2, s4, qz, "whiteboard_tutor", "fill_blank", {}

    # --- 28. 2B 角与平面图形（二） ---
    if concept == "angles_quads_2b":
        if re.search(r"角|锐角|钝角|直角", stem):
            s2 = "辨认角用三角板上的直角去比：顶点对顶点、一条边重合，比直角小的是锐角、一样大的是直角、比直角大的是钝角；角的大小只看两条边张口大小，跟边画多长无关！"
            s4 = f"易错坑：把角的两条边画长或放大镜看角，角的张口没变大所以角的大小不变！口诀“张口定大小，边长没关系，三角板比直角”。答：{ans_clean}。"
            qz = _quiz(
                "把一个角的两条边分别延长 2 倍，这个角的大小会怎么变化？",
                "完全不变（张口大小没变）",
                ["会变大 2 倍", "会变小一半"],
                "角的大小只由两条边张开的程度决定，和边的长短毫无关系",
            )
        else:
            s2 = "区分四边形抓边和角：长方形对边相等、4个直角；正方形四条边都相等、4个直角；平行四边形对边相等但容易拉斜变形！"
            s4 = f"易错坑：长方形拉成平行四边形后，四条边总长度没变，但 4 个直角变成了 2 锐角和 2 钝角！口诀“长方对边等，正方四边等，平行易变形”。答：{ans_clean}。"
            qz = _quiz(
                "把一个长方形木框向侧面轻轻拉成一个平行四边形，四条边的长度会变吗？",
                "不会变，只是四个角不再是直角",
                ["四条边都会变短", "会变成三角形"],
                "拉动长方形木框只改变四个角的大小，四条边的长度保持不变",
            )
        return s2, s4, qz, "whiteboard_tutor", "word_board", {}

    # --- 29. 2B 三位数进退位与隔位退位 ---
    if concept == "three_digit_carry_borrow":
        is_gap = bool(re.search(r"0\d\s*[-−]|100|200|300|400|500|600|700|800|900|1000|隔位|连续退位|小蝌蚪|算得对吗", stem))
        if is_gap and re.search(r"减|退位|-|−|少|差", combined):
            s2 = "三位数“隔位退位”（十位是 0 不够借）要分两步借：先向百位借 1 给十位变成 10，再从十位退 1 给个位当 10，此时十位上只剩下 9！算完用“差 + 减数 = 被减数”验算！"
            s4 = f"易错坑：十位 0 借来 10 再退给个位 1 后，十位一定剩 9 不是 10！口诀“十位0先变10，借给个位自己剩9”。答：{ans_clean}。"
            qz = _quiz(
                "用竖式算 500 - 185 时，个位向十位借、十位是 0 先向百位借 1，十位最后剩几再去减 8？",
                "剩 9（借来 10 再退 1 给个位）",
                ["剩 10（直接用 10 减 8）", "还是 0"],
                "十位从百位借 1 变成 10 后，还要退 1 给个位，所以十位剩下 9，算 9 - 8 = 1",
            )
        else:
            s2 = "三位数加减竖式记住“相同数位对齐，从个位算起”：加法哪一位满 10 就向前一位进 1，减法哪一位不够减就向前一位借 1 当 10，做完交换加数或用逆运算验算！"
            s4 = f"易错坑：连续进位时十位和百位都要记得加上进来的小 1！口诀“数位对齐个位起，满十进一借一当十，做完逆运算验算”。答：{ans_clean}。"
            qz = _quiz(
                "做完三位数减法竖式后，下面哪种验算方法可以 100% 查出算没算错？",
                "用“差 + 减数”看是否等于被减数",
                ["把被减数和减数直接相加", "再随便猜一个差"],
                "减法的逆运算是加法，只要“差 + 减数 = 被减数”就说明减法完全算对了",
            )
        return s2, s4, qz, "whiteboard_tutor", "vertical_arith", {}

    # --- 30. 列表排除与逻辑推理 (2B 有趣的推理) ---
    if concept == "logic_reasoning":
        s2 = "做逻辑推理题别靠瞎猜，用“表格排除法”最清楚：先找出最肯定、直接说“是”或“不是”的线索在表格里打√和×，同一行同一列只能有一个√，顺着剩下的空格一步步推出答案！"
        s4 = f"易错坑：每条线索只用一半或把“不是”看反最容易推错，画张小表格每行每列各留一个√再回头核对所有条件！口诀“先找肯定句，列表打√×，行列表格逐个排”。答：{ans_clean}。"
        qz = _quiz(
            "做“几个人分别参加不同兴趣小组”的推理题时，哪一步最适合作为突破口？",
            "先抓最肯定的线索列表打√和×排除",
            ["凭第一感觉直接猜最后一个人", "把所有人的名字随便配对"],
            "先锁定最肯定的条件并画表排除同行同列不可能的项，就能不重不漏推出所有对应关系",
        )
        return s2, s4, qz, "whiteboard_tutor", "word_board", {}

    # --- Default (1A counting_order) ---
    s2 = "数物体个数用“按顺序点数法”：从左往右或从上往下，手指点 1 个、嘴里数 1 个，做到手口一致、不重复也不遗漏，最后数到几就一共有几个！"
    s4 = f"易错坑：散乱摆放的物体最容易数重或漏数，每数完 1 个就轻轻做个小记号！口诀“按顺序、点着数、手口一致不重漏”。答：{ans_clean}。"
    qz = _quiz(
        "数散乱摆放的一群物体时，用什么好办法才能既不重复又不遗漏？",
        "按顺序逐个点数并做小记号",
        ["随便挑顺眼的跳着数", "只估一眼大概数"],
        "按从左到右或从上到下的顺序逐个点数做记号，能确保一个不漏、一个不重",
    )
    return s2, s4, qz, "whiteboard_tutor", "word_board", {}


def _compile_single_g12_item(item: Dict[str, Any]) -> Dict[str, Any]:
    stem = _clean_text(str(item.get("stem") or ""))
    title = _clean_text(str(item.get("title") or stem[:18]))
    ans = _extract_primary_answer(item)
    truth = item.get("solved_truth") or {}
    eqs = [_clean_text(str(e)) for e in (truth.get("equationLines") or []) if str(e).strip() and not has_any_placeholder(e)]
    formula_summary = _safe_truncate(eqs[-1] if eqs else ans, 100)

    clues = extract_key_clues_from_stem(stem, title)
    concept = _detect_concept(item)
    step1 = _clean_step1_understand(item, clues)
    step2, step4, quiz, mode, subtype, engine_params = _build_pedagogy_by_concept(concept, item, clues, ans)
    step3 = _build_step3_derivation(item, ans)

    thinking_guide = {
        "key_clues": clues,
        "step1_understand": _clean_text(step1),
        "step2_breakthrough": _clean_text(step2),
        "step3_derivation": [_clean_text(s) for s in step3],
        "step4_takeaway": _clean_text(step4),
    }

    # Build clean mode-specific payload driving frontend animations
    payload: Dict[str, Any] = {}
    if mode == "whiteboard_tutor":
        clean_items = eqs[:4] if eqs else [_safe_truncate(ans, 54)]
        clues_join = " · ".join(clues[:3])
        deriv_join = "；".join(step3[:2])
        payload = {
            "clean_items": clean_items,
            "board_steps": [
                {
                    "narration": _safe_truncate(thinking_guide["step1_understand"], 84),
                    "board_line": _safe_truncate(f"① 抓条件：{clues_join}", 58),
                    "highlight": _safe_truncate(clues[0], 20),
                    "annotation": {"type": "underline", "target": _safe_truncate(clues[0], 20), "label": "① 读懂题意"},
                },
                {
                    "narration": _safe_truncate(thinking_guide["step2_breakthrough"], 84),
                    "board_line": _safe_truncate(f"② 思路：{thinking_guide['step2_breakthrough']}", 58),
                    "highlight": "破题思路",
                    "annotation": {"type": "arc", "target": _safe_truncate(clean_items[0], 20), "label": "② 破题思路"},
                },
                {
                    "narration": _safe_truncate(f"分步推演：{deriv_join}", 84),
                    "board_line": _safe_truncate(formula_summary, 58),
                    "highlight": _safe_truncate(ans.split("；")[0], 20),
                    "annotation": {"type": "carry", "target": _safe_truncate(ans.split("；")[0], 20), "label": "③ 分步推演"},
                },
                {
                    "narration": _safe_truncate(thinking_guide["step4_takeaway"], 84),
                    "board_line": _safe_truncate(f"④ 答：{ans}", 58),
                    "highlight": _safe_truncate(ans.split("；")[0], 20),
                    "annotation": {"type": "check", "target": _safe_truncate(ans.split("；")[0], 20), "label": "④ 避坑与口诀"},
                },
            ],
            "socratic_quiz": quiz,
        }
    elif mode == "planar_25d":
        payload = {
            "params": engine_params,
            "steps": [
                {"narration": _safe_truncate(thinking_guide["step1_understand"], 86), "action": "understand", "value_label": "① 读懂题意"},
                {"narration": _safe_truncate(thinking_guide["step2_breakthrough"], 86), "action": "split" if subtype in ("make_ten", "break_ten") else "demonstrate", "value_label": "② 破题思路"},
                {"narration": _safe_truncate(step3[-1], 86), "action": "result", "value_label": _safe_truncate(ans.split("；")[0], 28)},
            ],
        }
    elif mode == "spatial_3d":
        cam2 = "fold" if subtype == "cube_net" else ("balance" if subtype == "scale_balance" else "front")
        payload = {
            "crisp_edges": True,
            "params": engine_params,
            "camera_steps": [
                {"camera": "iso_45", "narration": _safe_truncate(thinking_guide["step1_understand"], 86), "focus": "① 观察立体"},
                {"camera": cam2, "narration": _safe_truncate(thinking_guide["step2_breakthrough"], 86), "focus": "② 破题视角"},
                {"camera": "top", "narration": _safe_truncate(step3[-1], 86), "focus": "③ 核对结论"},
            ],
        }
    else:  # story_cinema
        payload = {
            "params": engine_params,
            "acts": [
                {"act": 1, "title": "第1幕·读懂情境", "visual_cue": f"圈出{clues[0]}", "narration": _safe_truncate(thinking_guide["step1_understand"], 84), "state": {}},
                {"act": 2, "title": "第2幕·识破关键", "visual_cue": "高亮核心规律", "narration": _safe_truncate(thinking_guide["step2_breakthrough"], 84), "state": {}},
                {"act": 3, "title": "第3幕·动态推演", "visual_cue": "按步演练过程", "narration": _safe_truncate("；".join(step3[:2]), 84), "state": {}},
                {"act": 4, "title": "第4幕·口诀收官", "visual_cue": "弹出避坑总结卡", "narration": _safe_truncate(thinking_guide["step4_takeaway"], 84), "state": {}},
            ],
            "formula_card": {
                "title": "方法口诀与避坑卡",
                "formula": _safe_truncate(formula_summary, 76),
                "trap_warning": _safe_truncate(thinking_guide["step4_takeaway"], 72),
                "answer": _safe_truncate(ans, 50),
            },
        }

    raw_spec: Dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "render_mode": mode,
        "subtype": subtype,
        "title": title,
        "stem": stem,
        "answer": ans,
        "formula_summary": formula_summary,
        "thinking_guide": thinking_guide,
        "socratic_quiz": quiz,
        "payload": payload,
        "meta": {
            "compiler_tier": "g12_master_offline",
            "concept": concept,
            "source_item_id": item["id"],
            "book_id": item["book_id"],
        },
    }
    raw_spec = _deep_sanitize_strings(raw_spec)
    return validate_and_normalize_multimodal_spec(raw_spec)


# ---------------------------------------------------------------------------
# 4. Full Grade 1-2 Build, SQLite + Catalog Publish, and Strict Audit Gate
# ---------------------------------------------------------------------------

def build_and_publish_grade12(
    *,
    input_dir: Path = G12_INPUT_DIR,
    db_path: Path = PROJECT_ROOT / "data" / "popbook_bank.sqlite",
    catalog_dir: Path = PROJECT_ROOT / "public" / "book_catalogs",
    report_path: Path = PROJECT_ROOT / "pipeline" / "reports" / "grade12_master_audit.json",
) -> Dict[str, Any]:
    t0 = time.perf_counter()

    all_items: List[Dict[str, Any]] = []
    all_by_id: Dict[str, Dict[str, Any]] = {}
    book_counts: Counter[str] = Counter()
    for bk in BOOKS:
        p = input_dir / f"{bk}_input.json"
        items = json.loads(p.read_text(encoding="utf-8"))
        for it in items:
            it["book_id"] = bk
            all_items.append(it)
            all_by_id[it["id"]] = it
            book_counts[bk] += 1

    reusable_raw = _load_reusable_handcrafted_specs(all_by_id)
    compiled_by_id: Dict[str, Dict[str, Any]] = {}
    reused_used = 0
    master_built = 0
    mode_counts: Counter[str] = Counter()
    subtype_counts: Counter[str] = Counter()

    for it in all_items:
        cid = it["id"]
        spec: Optional[Dict[str, Any]] = None
        if cid in reusable_raw:
            spec = _polish_reused_spec(reusable_raw[cid], it)
            if spec is not None:
                reused_used += 1
        if spec is None:
            spec = _compile_single_g12_item(it)
            master_built += 1
        compiled_by_id[cid] = spec
        mode_counts[spec["render_mode"]] += 1
        subtype_counts[f"{spec['render_mode']}/{spec['subtype']}"] += 1

    # Strict pre-write audit across all 1,054 specs
    def _audit_specs(specs_map: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
        ph_cnt = 0
        banned_hits: Dict[str, List[str]] = {b: [] for b in BANNED_SUBSTRINGS}
        unclosed_ids: List[str] = []
        for cid, sp in specs_map.items():
            if has_any_placeholder(sp) or sp.get("meta", {}).get("has_placeholder"):
                ph_cnt += 1
            dumped = json.dumps(sp, ensure_ascii=False)
            for b in BANNED_SUBSTRINGS:
                if b in dumped:
                    banned_hits[b].append(cid)
            # Check brackets on quiz options + thinking_guide strings
            to_check = list((sp.get("socratic_quiz") or {}).get("options") or [])
            tg = sp.get("thinking_guide") or {}
            to_check.extend([
                str(tg.get("step1_understand") or ""),
                str(tg.get("step2_breakthrough") or ""),
                str(tg.get("step4_takeaway") or ""),
            ])
            to_check.extend(str(x) for x in (tg.get("step3_derivation") or []))
            if any(_has_unclosed_brackets(s) for s in to_check):
                unclosed_ids.append(cid)
        return {
            "total_audited": len(specs_map),
            "placeholder_count": ph_cnt,
            "banned_counts": {k: len(v) for k, v in banned_hits.items()},
            "banned_sample_ids": {k: v[:5] for k, v in banned_hits.items() if v},
            "unclosed_bracket_count": len(unclosed_ids),
            "unclosed_sample_ids": unclosed_ids[:5],
        }

    pre_audit = _audit_specs(compiled_by_id)
    if (
        pre_audit["total_audited"] != 1054
        or pre_audit["placeholder_count"] != 0
        or any(v != 0 for v in pre_audit["banned_counts"].values())
        or pre_audit["unclosed_bracket_count"] != 0
    ):
        raise AssertionError(f"Pre-write quality audit FAILED: {json.dumps(pre_audit, ensure_ascii=False)}")

    # Write into SQLite (`data/popbook_bank.sqlite`)
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    db_updated = 0
    g36_cliche_cleaned = 0
    with conn:
        for cid, sp in compiled_by_id.items():
            row = conn.execute("SELECT scene_spec FROM canonical_items WHERE id = ?", (cid,)).fetchone()
            if row is None:
                continue
            try:
                scene_spec = json.loads(row["scene_spec"] or "{}")
                if not isinstance(scene_spec, dict):
                    scene_spec = {}
            except Exception:
                scene_spec = {}
            scene_spec["multimodalSpec"] = sp
            conn.execute(
                "UPDATE canonical_items SET scene_spec = ? WHERE id = ?",
                (json.dumps(scene_spec, ensure_ascii=False, separators=(",", ":")), cid),
            )
            db_updated += 1

        # Clean any legacy cliché phrases inside Grades 3-6 pre-existing multimodalSpec entries if present
        for row in conn.execute("SELECT id, scene_spec FROM canonical_items WHERE id NOT LIKE 'bsdb_1%' AND id NOT LIKE 'bsdb_2%'"):
            s_raw = str(row["scene_spec"] or "")
            if any(b in s_raw for b in BANNED_SUBSTRINGS):
                try:
                    sc = json.loads(s_raw)
                    mm = sc.get("multimodalSpec") if isinstance(sc, dict) else None
                    if isinstance(mm, dict):
                        s_fixed = json.dumps(mm, ensure_ascii=False)
                        s_fixed = s_fixed.replace(
                            "算完把答案代回原题检查数字和单位是否全部对上！",
                            "核对题目条件、运算顺序与单位，避免漏步或算错！",
                        )
                        s_fixed = s_fixed.replace("的关键结论是？", "这一步得出的准确结果是？")
                        s_fixed = re.sub(r"。{2,}", "。", s_fixed)
                        sc["multimodalSpec"] = json.loads(s_fixed)
                        conn.execute(
                            "UPDATE canonical_items SET scene_spec = ? WHERE id = ?",
                            (json.dumps(sc, ensure_ascii=False, separators=(",", ":")), row["id"]),
                        )
                        g36_cliche_cleaned += 1
                except Exception:
                    pass

    # Post-write SQLite verification strictly for 1A, 1B, 2A, 2B
    db_g12_readback: Dict[str, Dict[str, Any]] = {}
    for row in conn.execute(
        "SELECT id, scene_spec FROM canonical_items WHERE id LIKE 'bsdb_1%' OR id LIKE 'bsdb_2%'"
    ):
        sc = json.loads(row["scene_spec"] or "{}")
        mm = sc.get("multimodalSpec")
        if isinstance(mm, dict):
            db_g12_readback[str(row["id"])] = mm
    conn.close()

    post_db_audit = _audit_specs(db_g12_readback)

    # Sync into `public/book_catalogs/{1A,1B,2A,2B}.json`
    cat_updated_by_book: Dict[str, int] = {}
    cat_mb_by_book: Dict[str, float] = {}
    for bk in BOOKS:
        jf = catalog_dir / f"{bk}.json"
        data = json.loads(jf.read_text(encoding="utf-8"))
        cnt = 0
        for it in data.get("items") or []:
            cid = str(it.get("id") or "")
            if cid in compiled_by_id:
                it["multimodalSpec"] = compiled_by_id[cid]
                cnt += 1
        jf.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        cat_updated_by_book[bk] = cnt
        cat_mb_by_book[bk] = round(jf.stat().st_size / (1024 * 1024), 2)

    # Pick 1 vivid representative showcase sample from each of 1A, 1B, 2A, 2B
    showcase_ids = {
        "1A": "bsdb_1a_p061_04" if "bsdb_1a_p061_04" in compiled_by_id else next(k for k in compiled_by_id if k.startswith("bsdb_1a_")),
        "1B": "bsdb_1b_p013_01" if "bsdb_1b_p013_01" in compiled_by_id else next(k for k in compiled_by_id if k.startswith("bsdb_1b_")),
        "2A": "bsdb_2a_p021_01" if "bsdb_2a_p021_01" in compiled_by_id else next(k for k in compiled_by_id if k.startswith("bsdb_2a_")),
        "2B": "bsdb_2b_p018_01" if "bsdb_2b_p018_01" in compiled_by_id else next(k for k in compiled_by_id if k.startswith("bsdb_2b_")),
    }
    showcase = {bk: compiled_by_id[cid] for bk, cid in showcase_ids.items()}

    summary = {
        "total_grade12_items": len(all_items),
        "book_counts": dict(book_counts),
        "handcrafted_reused_count": reused_used,
        "master_engine_compiled_count": master_built,
        "db_rows_updated": db_updated,
        "g36_legacy_cliches_cleaned": g36_cliche_cleaned,
        "catalog_updated_by_book": cat_updated_by_book,
        "catalog_mb_by_book": cat_mb_by_book,
        "mode_distribution": {m: mode_counts.get(m, 0) for m in RENDER_MODES},
        "subtype_distribution": dict(subtype_counts.most_common()),
        "post_db_audit": post_db_audit,
        "showcase_samples": showcase,
        "elapsed_sec": round(time.perf_counter() - t0, 2),
    }
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    return summary


if __name__ == "__main__":
    res = build_and_publish_grade12()
    print(json.dumps({k: v for k, v in res.items() if k != "showcase_samples"}, ensure_ascii=False, indent=2))
    print("\n================ 4 册代表题完整验收抽检 ================")
    for bk, sp in res["showcase_samples"].items():
        print(f"\n[{bk}] {sp['meta'].get('source_item_id')} | {sp['title']} | {sp['render_mode']}/{sp['subtype']} ({sp['meta'].get('compiler_tier')})")
        print("  thinking_guide:", json.dumps(sp["thinking_guide"], ensure_ascii=False))
        print("  socratic_quiz :", json.dumps(sp["socratic_quiz"], ensure_ascii=False))
        print("  payload.params:", json.dumps(sp["payload"].get("params") or sp["payload"].get("clean_items"), ensure_ascii=False))
