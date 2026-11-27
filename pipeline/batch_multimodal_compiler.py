#!/usr/bin/env python3
"""
Batch Multimodal Lesson Compiler for Full Elementary Math Textbook Catalogs (Grades 1-6)
(`pipeline/batch_multimodal_compiler.py`)

Scans all textbook catalog JSONs under `public/book_catalogs/` (`1A.json` .. `6B.json`),
runs millisecond 4-mode classification (`classify_problem_render_mode_py`), performs
strict zero-placeholder deterministic 0-token offline compilation into `MultimodalLessonSpec`,
and computes an exact token/cost bill for remaining long-tail problems via
`build_multimodal_llm_prompt`.

Writes a compact statistical report + 20 real compiled textbook examples (5 per mode) to:
  `pipeline/reports/multimodal_batch_report.json`
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from server.multimodal_lesson_schema import (  # noqa: E402
    RENDER_MODES,
    SCHEMA_VERSION,
    build_multimodal_llm_prompt,
    classify_problem_render_mode_py,
    estimate_token_count,
    extract_key_clues_from_stem,
    has_any_placeholder,
    is_generic_placeholder,
    validate_and_normalize_multimodal_spec,
)


# Reject generic legacy placeholder strings in catalog `equationLines` / `summaryText`
_GENERIC_PLACEHOLDER_RE = re.compile(
    r"^【.+】(?:结合题干|按题目|紧扣题干|通过观察|根据题意|综合运用|结合生活|按要求)"
    r"|结合题干条件有序观察|按题目几何/数量要求规范作图|紧扣题干各小题已知条件分步列式核验"
)

_CHINESE_FRAC_MAP: Dict[str, Tuple[int, int]] = {
    "二分之一": (1, 2),
    "三分之一": (1, 3),
    "三分之二": (2, 3),
    "四分之一": (1, 4),
    "四分之三": (3, 4),
    "五分之一": (1, 5),
    "五分之二": (2, 5),
    "五分之三": (3, 5),
    "五分之四": (4, 5),
    "六分之一": (1, 6),
    "六分之五": (5, 6),
    "八分之一": (1, 8),
    "八分之三": (3, 8),
    "八分之五": (5, 8),
    "八分之七": (7, 8),
    "十分之一": (1, 10),
    "十分之三": (3, 10),
    "十分之七": (7, 10),
    "一半": (1, 2),
}

_BINARY_EXPR_RE = re.compile(
    r"(?<![.\d])(\d+(?:\.\d+)?)\s*([+\-−×xX*÷/])\s*(\d+(?:\.\d+)?)(?:\s*=\s*(?:[□？?]|(\d+(?:\.\d+)?))?)?"
)
_COMPARE_EXPR_RE = re.compile(
    r"(\d+(?:\.\d+)?(?:\s*[+\-−×xX*÷/]\s*\d+(?:\.\d+)?)?)\s*[○〇]\s*(\d+(?:\.\d+)?(?:\s*[+\-−×xX*÷/]\s*\d+(?:\.\d+)?)?)"
)


def _is_generic_placeholder(text: Any) -> bool:
    s = str(text or "").strip()
    if not s:
        return True
    return bool(_GENERIC_PLACEHOLDER_RE.search(s))


def _fmt_num(val: float) -> str:
    if abs(val - round(val)) < 1e-6:
        return str(int(round(val)))
    return f"{val:.4f}".rstrip("0").rstrip(".")


def _eval_simple_expr(expr: str) -> Optional[float]:
    """Safely evaluates either a single number or a binary arithmetic expression."""
    s = expr.strip().replace("−", "-").replace("×", "*").replace("÷", "/")
    if re.fullmatch(r"\d+(?:\.\d+)?", s):
        return float(s)
    m = re.fullmatch(r"(\d+(?:\.\d+)?)\s*([+\-*/])\s*(\d+(?:\.\d+)?)", s)
    if not m:
        return None
    a, op, b = float(m.group(1)), m.group(2), float(m.group(3))
    if op == "+":
        return a + b
    if op == "-":
        return a - b
    if op == "*":
        return a * b
    if op == "/" and abs(b) > 1e-9:
        return a / b
    return None


def _get_real_equations(item: Dict[str, Any]) -> List[str]:
    out: List[str] = []
    for raw in item.get("equationLines") or []:
        s = str(raw or "").strip()
        if s and not _is_generic_placeholder(s):
            out.append(s)
    return out


def _get_bespoke_steps(item: Dict[str, Any]) -> List[Dict[str, str]]:
    sol = item.get("solution")
    if not isinstance(sol, dict):
        return []
    raw_steps = sol.get("steps")
    if not isinstance(raw_steps, list):
        return []
    steps: List[Dict[str, str]] = []
    for st in raw_steps:
        if not isinstance(st, dict):
            continue
        nar = str(st.get("narration") or "").strip()
        form = str(st.get("formula") or "").strip()
        title = str(st.get("title") or "").strip()
        if nar and not _is_generic_placeholder(nar):
            steps.append({"narration": nar, "formula": form, "title": title})
    return steps


def _get_verified_answer(item: Dict[str, Any], real_eqs: List[str]) -> str:
    summary = str(item.get("summaryText") or "").strip()
    if summary and not _is_generic_placeholder(summary):
        return summary
    if real_eqs:
        return real_eqs[-1]
    return ""


def _extract_stem_arithmetic(stem: str) -> List[Tuple[str, str, str]]:
    """
    Returns list of `(clean_item, solved_equation, answer_str)` deterministically solved from stem.
    Supports comparisons (`a+b ○ c+d`, `7 ○ 3`) and direct binary equations (`38+27=`, `13-6=□`).
    """
    results: List[Tuple[str, str, str]] = []
    seen = set()

    for m in _COMPARE_EXPR_RE.finditer(stem):
        lhs_raw, rhs_raw = m.group(1).strip(), m.group(2).strip()
        lv, rv = _eval_simple_expr(lhs_raw), _eval_simple_expr(rhs_raw)
        if lv is not None and rv is not None:
            sym = "=" if abs(lv - rv) < 1e-6 else (">" if lv > rv else "<")
            clean = f"{lhs_raw} ○ {rhs_raw}"
            if clean not in seen:
                seen.add(clean)
                solved = f"{lhs_raw} ({_fmt_num(lv)}) {sym} {rhs_raw} ({_fmt_num(rv)})"
                results.append((clean, solved, sym))
        if len(results) >= 6:
            return results

    for m in _BINARY_EXPR_RE.finditer(stem):
        a_s, op_raw, b_s = m.group(1), m.group(2), m.group(3)
        op_disp = {"−": "-", "x": "×", "X": "×", "*": "×", "/": "÷"}.get(op_raw, op_raw)
        val = _eval_simple_expr(f"{a_s} {op_disp} {b_s}")
        if val is None or val < 0:
            continue
        # Only accept clean terminating results (integers or 1-2 decimal places)
        if abs(val * 100 - round(val * 100)) > 1e-4:
            continue
        # Skip fraction-like `1/2` when slash is surrounded by fraction context
        if op_raw == "/" and ("分之" in stem or "分数" in stem):
            continue
        ans_s = _fmt_num(val)
        clean = f"{a_s} {op_disp} {b_s} = ?"
        if clean not in seen:
            seen.add(clean)
            results.append((clean, f"{a_s} {op_disp} {b_s} = {ans_s}", ans_s))
        if len(results) >= 6:
            break
    return results


def _make_numeric_distractors(ans_str: str) -> List[str]:
    if ans_str in (">", "<", "=", "＞", "＜", "＝"):
        return [">", "<", "="]
    opts = [ans_str]
    m = re.search(r"-?\d+(?:\.\d+)?", ans_str)
    if m:
        base = float(m.group(0))
        deltas = (1, -1, 10) if abs(base) >= 10 else (1, 2, -1)
        for d in deltas:
            nv = base + d
            if nv < 0 and base >= 0:
                nv = base + abs(d) + 2
            cand = ans_str[: m.start()] + _fmt_num(nv) + ans_str[m.end() :]
            if cand not in opts:
                opts.append(cand)
            if len(opts) >= 3:
                break
    while len(opts) < 3:
        fallback = f"不是 {ans_str}" if len(opts) == 1 else "需要重新验算"
        if fallback not in opts:
            opts.append(fallback)
        else:
            break
    return opts[:3]


# ---------------------------------------------------------------------------
# Mode-Specific 0-Token Offline Compilers
# ---------------------------------------------------------------------------

def _compile_whiteboard_0token(
    item: Dict[str, Any],
    subtype: str,
    stem: str,
    title: str,
    real_eqs: List[str],
    bespoke_steps: List[Dict[str, str]],
) -> Optional[Dict[str, Any]]:
    solved_arith = _extract_stem_arithmetic(stem)
    verified_ans = _get_verified_answer(item, real_eqs)

    # Strict 0-token gate: must have real non-generic equations/steps OR deterministically solved stem arithmetic
    if not real_eqs and not bespoke_steps and not solved_arith:
        return None
    if not verified_ans and solved_arith:
        verified_ans = "；".join(x[1] for x in solved_arith[:3])
    if not verified_ans or _is_generic_placeholder(verified_ans):
        return None

    clean_items: List[str] = []
    if solved_arith:
        clean_items = [x[0] for x in solved_arith[:4]]
    elif real_eqs:
        clean_items = [e[:48] for e in real_eqs[:3]]
    elif bespoke_steps:
        clean_items = [s["formula"][:48] for s in bespoke_steps[:3] if s["formula"]]
    if not clean_items:
        clean_items = [title]

    board_steps: List[Dict[str, Any]] = []
    if bespoke_steps:
        for idx, st in enumerate(bespoke_steps[:3]):
            line = st["formula"] or (real_eqs[min(idx, len(real_eqs) - 1)] if real_eqs else verified_ans)
            hl = line[:16]
            ann_type = "underline" if idx == 0 else ("check" if idx == len(bespoke_steps[:3]) - 1 else "circle")
            board_steps.append(
                {
                    "narration": st["narration"][:48],
                    "board_line": line[:44],
                    "highlight": hl,
                    "annotation": {"type": ann_type, "target": hl, "label": st["title"][:12] or f"第{idx+1}步"},
                }
            )
    elif solved_arith:
        first_clean, first_solved, first_ans = solved_arith[0]
        board_steps.append(
            {
                "narration": f"先看算式 {first_clean}，对齐数位和符号。",
                "board_line": first_clean[:44],
                "highlight": first_clean[:16],
                "annotation": {"type": "underline", "target": first_clean[:16], "label": "审题对齐"},
            }
        )
        board_steps.append(
            {
                "narration": f"逐步算出得数：{first_solved}。",
                "board_line": first_solved[:44],
                "highlight": first_ans[:16],
                "annotation": {
                    "type": "arc" if subtype == "compare_eq" else "carry",
                    "target": first_ans[:16],
                    "label": "核心推导",
                },
            }
        )
        if len(solved_arith) > 1:
            rest = "；".join(x[1] for x in solved_arith[1:3])
            board_steps.append(
                {
                    "narration": f"同理核对：{rest[:38]}。",
                    "board_line": rest[:44],
                    "highlight": solved_arith[1][2][:16],
                    "annotation": {"type": "check", "target": solved_arith[1][2][:16], "label": "举一反三"},
                }
            )
    else:
        for idx, eq in enumerate(real_eqs[:3]):
            hl = eq.split("=")[-1].strip()[:16] if "=" in eq else eq[:16]
            board_steps.append(
                {
                    "narration": f"第{idx + 1}步：{eq[:40]}。",
                    "board_line": eq[:44],
                    "highlight": hl,
                    "annotation": {
                        "type": "underline" if idx == 0 else ("check" if idx == len(real_eqs[:3]) - 1 else "circle"),
                        "target": hl,
                        "label": "列式核验" if idx == 0 else "算出结论",
                    },
                }
            )

    quiz_ans = solved_arith[0][2] if solved_arith else verified_ans.split("；")[0].split("，")[0][:24]
    quiz_q = (
        f"算一算：{solved_arith[0][0]} 应填？"
        if solved_arith
        else f"「{title[:10]}」的关键结论是？"
    )
    formula_summary = real_eqs[-1] if real_eqs else (solved_arith[0][1] if solved_arith else verified_ans)

    return {
        "schema_version": SCHEMA_VERSION,
        "render_mode": "whiteboard_tutor",
        "subtype": subtype,
        "title": title[:30],
        "stem": stem[:140],
        "answer": verified_ans[:64],
        "formula_summary": formula_summary[:72],
        "payload": {
            "clean_items": clean_items,
            "board_steps": board_steps,
            "socratic_quiz": {
                "question": quiz_q[:56],
                "options": _make_numeric_distractors(quiz_ans),
                "answer": quiz_ans,
                "hint": f"看高亮：{board_steps[-1]['board_line'][:24]}",
            },
        },
        "meta": {"compiler_tier": "offline_0token"},
    }


def _compile_planar_0token(
    item: Dict[str, Any],
    subtype: str,
    stem: str,
    title: str,
    real_eqs: List[str],
    bespoke_steps: List[Dict[str, str]],
) -> Optional[Dict[str, Any]]:
    verified_ans = _get_verified_answer(item, real_eqs)
    combined_text = f"{stem} {' '.join(real_eqs)}"

    if subtype == "make_ten":
        m = re.search(r"(?<!\d)([1-9])\s*\+\s*([1-9])(?!\d)", combined_text)
        if not m:
            return None
        a, b = int(m.group(1)), int(m.group(2))
        if a + b <= 10:
            return None
        need = 10 - a
        rest = b - need
        s = a + b
        ans = verified_ans or f"{a} + {b} = {s}"
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "planar_25d",
            "subtype": "make_ten",
            "title": title,
            "stem": stem,
            "answer": ans[:90],
            "formula_summary": f"{a} + {b} = {a} + {need} + {rest} = 10 + {rest} = {s}",
            "payload": {
                "params": {"a": a, "b": b, "split_b": [need, rest], "sum": s},
                "steps": [
                    {"narration": f"十格阵左边已有 {a} 个，还差 {need} 个就能凑成 10。", "action": "highlight", "value_label": f"{a} 缺 {need} 凑 10"},
                    {"narration": f"把 {b} 拆成 {need} 和 {rest}，先移 {need} 个填满十格阵。", "action": "split", "value_label": f"{b} = {need} + {rest}"},
                    {"narration": f"10 加上剩下的 {rest}，一共有 {s} 个！", "action": "merge", "value_label": f"10 + {rest} = {s}"},
                ],
            },
            "meta": {"compiler_tier": "offline_0token"},
        }

    if subtype == "break_ten":
        m = re.search(r"(?<!\d)(1[1-9])\s*[-−]\s*([2-9])(?!\d)", combined_text)
        if not m:
            return None
        minuend, sub = int(m.group(1)), int(m.group(2))
        ones = minuend - 10
        diff = minuend - sub
        ans = verified_ans or f"{minuend} - {sub} = {diff}"
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "planar_25d",
            "subtype": "break_ten",
            "title": title,
            "stem": stem,
            "answer": ans[:90],
            "formula_summary": f"{minuend} - {sub} = (10 - {sub}) + {ones} = {10 - sub} + {ones} = {diff}",
            "payload": {
                "params": {"minuend": minuend, "subtrahend": sub, "split_minuend": [10, ones], "diff": diff},
                "steps": [
                    {"narration": f"把 {minuend} 拆成整十的 10 和个位的 {ones}。", "action": "split", "value_label": f"{minuend} = 10 + {ones}"},
                    {"narration": f"先从 10 里拿走 {sub}，还剩 {10 - sub}。", "action": "take", "value_label": f"10 - {sub} = {10 - sub}"},
                    {"narration": f"再把 {10 - sub} 和 {ones} 合起来，结果是 {diff}。", "action": "merge", "value_label": f"{10 - sub} + {ones} = {diff}"},
                ],
            },
            "meta": {"compiler_tier": "offline_0token"},
        }

    if subtype == "clock_elapsed":
        m_hm = re.search(r"(\d{1,2})\s*[时点:]\s*(?:(\d{1,2})\s*分?|半)?", stem)
        if not m_hm:
            return None
        sh = int(m_hm.group(1)) % 24
        sm = 30 if "半" in m_hm.group(0) else (int(m_hm.group(2)) % 60 if m_hm.group(2) else 0)
        m_el = re.search(r"(?:再过|经过|过了|走了)\s*(\d{1,3})\s*分", stem)
        elapsed = int(m_el.group(1)) if m_el else 0
        total = sh * 60 + sm + elapsed
        eh, em = (total // 60) % 24, total % 60
        if not verified_ans:
            verified_ans = f"{eh}时{em:02d}分" if em else f"{eh}时整"
        formula = (
            f"{sh}:{sm:02d} + {elapsed}分 = {eh}:{em:02d}"
            if elapsed > 0
            else f"时针指{sh}、分针指{12 if sm == 0 else sm // 5} → {sh}:{sm:02d}"
        )
        steps = [
            {"narration": f"先定位起始时刻 {sh} 时 {sm:02d} 分，分针指向 {12 if sm == 0 else sm // 5}。", "action": "set_hands", "value_label": f"{sh}:{sm:02d}"},
        ]
        if elapsed > 0:
            steps.append(
                {"narration": f"顺时针拨动分针经过 {elapsed} 分钟，到达 {eh} 时 {em:02d} 分。", "action": "sweep_arc", "value_label": f"+{elapsed}分 → {eh}:{em:02d}"}
            )
        else:
            steps.append(
                {"narration": f"合起来读作 {sh} 时 {sm:02d} 分（{verified_ans[:24]}）。", "action": "read_clock", "value_label": f"{sh}:{sm:02d}"}
            )
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "planar_25d",
            "subtype": "clock_elapsed",
            "title": title,
            "stem": stem,
            "answer": verified_ans[:90],
            "formula_summary": formula,
            "payload": {
                "params": {"start_hour": sh, "start_min": sm, "elapsed_min": elapsed, "end_hour": eh, "end_min": em},
                "steps": steps,
            },
            "meta": {"compiler_tier": "offline_0token"},
        }

    if subtype == "ruler_measure":
        if not real_eqs and not bespoke_steps:
            # Allow direct ruler-span extraction from stem even without catalog equationLines
            m_span = re.search(r"从\s*(\d+(?:\.\d+)?)\s*(?:厘米|cm|mm|毫米)?\s*(?:到|至)\s*(\d+(?:\.\d+)?)\s*(厘米|cm|毫米|mm)?", stem)
            if not m_span:
                return None
            s_v, e_v = float(m_span.group(1)), float(m_span.group(2))
            unit = "mm" if (m_span.group(3) in ("毫米", "mm")) else "cm"
            length = round(abs(e_v - s_v), 4)
            ans = verified_ans or f"{_fmt_num(length)} {unit}"
        else:
            m_span = re.search(r"从\s*(\d+(?:\.\d+)?)\s*(?:厘米|cm|mm|毫米)?\s*(?:到|至)\s*(\d+(?:\.\d+)?)", stem)
            m_single = re.search(r"(\d+(?:\.\d+)?)\s*(厘米|cm|毫米|mm|米)", combined_text)
            if m_span:
                s_v, e_v = float(m_span.group(1)), float(m_span.group(2))
                unit = "mm" if "毫米" in stem else "cm"
                length = round(abs(e_v - s_v), 4)
            elif m_single:
                s_v, e_v = 0.0, float(m_single.group(1))
                u_raw = m_single.group(2)
                unit = "mm" if u_raw in ("毫米", "mm") else ("m" if u_raw == "米" else "cm")
                length = round(e_v, 4)
            else:
                return None
            ans = verified_ans or f"{_fmt_num(length)} {unit}"
        if not ans or _is_generic_placeholder(ans):
            return None
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "planar_25d",
            "subtype": "ruler_measure",
            "title": title,
            "stem": stem,
            "answer": ans[:90],
            "formula_summary": (real_eqs[-1] if real_eqs else f"{_fmt_num(e_v)} - {_fmt_num(s_v)} = {_fmt_num(length)} {unit}")[:110],
            "payload": {
                "params": {"start_cm": s_v, "end_cm": e_v, "length": length, "unit": unit},
                "steps": [
                    {"narration": f"直尺刻度零畸变对齐：起点在 {_fmt_num(s_v)}，终点在 {_fmt_num(e_v)}。", "action": "align_ruler", "value_label": f"{_fmt_num(s_v)}→{_fmt_num(e_v)}"},
                    {"narration": f"大刻度减小刻度，实际长度是 {_fmt_num(length)} {unit}。", "action": "measure_span", "value_label": f"{_fmt_num(length)} {unit}"},
                ],
            },
            "meta": {"compiler_tier": "offline_0token"},
        }

    if subtype == "fraction_shade":
        fracs: List[Dict[str, int]] = []
        for m in re.finditer(r"(?<!\d)(\d{1,2})\s*/\s*(\d{1,2})(?!\d)", combined_text):
            num, den = int(m.group(1)), int(m.group(2))
            if 1 <= den <= 64 and 0 <= num <= den * 2:
                fracs.append({"num": num, "den": den})
        for cn, (n, d) in _CHINESE_FRAC_MAP.items():
            if cn in stem and {"num": n, "den": d} not in fracs:
                fracs.append({"num": n, "den": d})
        if not fracs:
            m_avg = re.search(r"平均分成\s*(\d{1,2})\s*份.*?(\d{1,2})\s*份", stem)
            if m_avg:
                d, n = int(m_avg.group(1)), int(m_avg.group(2))
                if 1 <= d <= 64 and 0 <= n <= d:
                    fracs.append({"num": n, "den": d})
        if not fracs or (not real_eqs and not verified_ans):
            return None
        if not verified_ans or _is_generic_placeholder(verified_ans):
            return None
        # Compute common denominator for shading grid
        dens = [f["den"] for f in fracs[:2]]
        lcm_d = dens[0]
        for d in dens[1:]:
            lcm_d = (lcm_d * d) // math.gcd(lcm_d, d)
        total_parts = min(64, max(1, lcm_d))
        if len(fracs) >= 2 and ("一共" in stem or "+" in combined_text):
            shaded = min(total_parts, sum(f["num"] * (total_parts // f["den"]) for f in fracs[:2]))
        else:
            shaded = min(total_parts, fracs[0]["num"] * (total_parts // fracs[0]["den"]))
        result_str = f"{shaded}/{total_parts}"
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "planar_25d",
            "subtype": "fraction_shade",
            "title": title,
            "stem": stem,
            "answer": verified_ans[:90],
            "formula_summary": (real_eqs[-1] if real_eqs else f"涂色占比 {result_str}")[:110],
            "payload": {
                "params": {
                    "fractions": fracs[:3],
                    "total_parts": total_parts,
                    "shaded_parts": shaded,
                    "result_str": result_str,
                },
                "steps": [
                    {"narration": f"把整体平均分成 {total_parts} 等份，每格大小完全一致。", "action": "grid_split", "value_label": f"共 {total_parts} 份"},
                    {"narration": f"按题目分数涂色 {shaded} 份，结果对应 {verified_ans[:32]}。", "action": "shade", "value_label": result_str},
                ],
            },
            "meta": {"compiler_tier": "offline_0token"},
        }

    # number_line (explicit verified numeric points/jumps)
    if not real_eqs and not bespoke_steps:
        return None
    if not verified_ans or _is_generic_placeholder(verified_ans):
        return None
    nums = [float(x) for x in re.findall(r"(?<![.\d])\d+(?:\.\d+)?", stem)[:6]]
    if len(nums) < 2:
        return None
    lo = 0.0 if min(nums) >= 0 else math.floor(min(nums) - 5)
    hi = max(lo + 10.0, math.ceil(max(nums) * 1.1))
    jumps = []
    if len(nums) >= 2:
        jumps.append({"from": nums[0], "to": nums[1], "label": f"标定 {_fmt_num(nums[1])}"})
    unit = "元" if "元" in stem else ("个" if "个" in stem else "")
    return {
        "schema_version": SCHEMA_VERSION,
        "render_mode": "planar_25d",
        "subtype": "number_line",
        "title": title,
        "stem": stem,
        "answer": verified_ans[:90],
        "formula_summary": (real_eqs[-1] if real_eqs else verified_ans)[:110],
        "payload": {
            "params": {"min": lo, "max": hi, "points": nums[:5], "jumps": jumps, "unit": unit},
            "steps": [
                {"narration": f"在数轴上标出关键数值：{'、'.join(_fmt_num(n) for n in nums[:4])}。", "action": "plot_points", "value_label": verified_ans[:28]},
                {"narration": f"对照数轴方向得出结论：{verified_ans[:42]}。", "action": "highlight", "value_label": verified_ans[:28]},
            ],
        },
        "meta": {"compiler_tier": "offline_0token"},
    }


def _compile_spatial_0token(
    item: Dict[str, Any],
    subtype: str,
    stem: str,
    title: str,
    real_eqs: List[str],
    bespoke_steps: List[Dict[str, str]],
) -> Optional[Dict[str, Any]]:
    verified_ans = _get_verified_answer(item, real_eqs)
    combined = f"{stem} {' '.join(real_eqs)}"

    if subtype == "cuboid_volume":
        m_lwh = re.search(
            r"长\s*(?:是|为)?\s*(\d+(?:\.\d+)?)\s*(厘米|cm|分米|dm|米|m|格)?.*?"
            r"宽\s*(?:是|为)?\s*(\d+(?:\.\d+)?)\s*(?:厘米|cm|分米|dm|米|m|格)?.*?"
            r"高\s*(?:是|为)?\s*(\d+(?:\.\d+)?)",
            combined,
        )
        # Exclude unit-block phrases like "棱长为1cm的小正方体" from matching as target cube edge!
        stem_no_unit_cube = re.sub(r"棱长\s*(?:是|为)?\s*1\s*(?:厘米|cm|分米|dm|米|m)\s*的小正方体", "", combined)
        m_cube = re.search(r"棱长\s*(?:是|为)?\s*(\d+(?:\.\d+)?)\s*(厘米|cm|分米|dm|米|m)?", stem_no_unit_cube)
        if m_lwh:
            L, W, H = float(m_lwh.group(1)), float(m_lwh.group(3)), float(m_lwh.group(4))
            u_raw = m_lwh.group(2) or "cm"
            unit = {"厘米": "cm", "分米": "dm", "米": "m", "格": "格"}.get(u_raw, u_raw)
        elif m_cube:
            a = float(m_cube.group(1))
            L, W, H = a, a, a
            u_raw = m_cube.group(2) or "cm"
            unit = {"厘米": "cm", "分米": "dm", "米": "m"}.get(u_raw, u_raw)
        else:
            return None
        if not (0.1 <= L <= 1000 and 0.1 <= W <= 1000 and 0.1 <= H <= 1000):
            return None
        layer = round(L * W, 4)
        vol = round(L * W * H, 4)
        surf = round(2.0 * (L * W + L * H + W * H), 4)
        ask_surf = "表面积" in stem and "体积" not in stem
        ask_vol = any(k in stem for k in ("体积", "容积", "立方"))
        if (not verified_ans or _is_generic_placeholder(verified_ans)) and not (ask_surf or ask_vol):
            # Conceptual cuboid face/edge question without verified catalog answer -> escalate to LLM
            return None
        ans = verified_ans if (verified_ans and not _is_generic_placeholder(verified_ans)) else (
            f"表面积 = {_fmt_num(surf)} {unit}²" if ask_surf else f"体积 = {_fmt_num(vol)} {unit}³"
        )
        formula = (
            f"S = 2×({_fmt_num(L)}×{_fmt_num(W)} + {_fmt_num(L)}×{_fmt_num(H)} + {_fmt_num(W)}×{_fmt_num(H)}) = {_fmt_num(surf)}"
            if ask_surf
            else f"V = {_fmt_num(L)} × {_fmt_num(W)} × {_fmt_num(H)} = {_fmt_num(vol)}"
        )
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "spatial_3d",
            "subtype": "cuboid_volume",
            "title": title,
            "stem": stem,
            "answer": ans[:90],
            "formula_summary": formula,
            "payload": {
                "crisp_edges": True,
                "params": {
                    "length": L,
                    "width": W,
                    "height": H,
                    "unit": unit,
                    "layer_area": layer,
                    "volume": vol,
                    "surface_area": surf,
                },
                "camera_steps": [
                    {"camera": "iso_45", "narration": f"观察立体长 {_fmt_num(L)}、宽 {_fmt_num(W)}、高 {_fmt_num(H)} {unit}，清晰棱线标出三条棱。", "focus": "长宽高棱线"},
                    {"camera": "explode", "narration": f"先算底层每层 {_fmt_num(L)}×{_fmt_num(W)} = {_fmt_num(layer)}，共叠 {_fmt_num(H)} 层。", "focus": "悬浮分层"},
                    {"camera": "top", "narration": f"汇总结果：{formula}。", "focus": "体积与表面积"},
                ],
            },
            "meta": {"compiler_tier": "offline_0token"},
        }

    if subtype == "scale_balance":
        m_lr = re.search(r"左(?:侧|边).{0,10}?(\d+(?:\.\d+)?)\s*(?:块|个|克|g|千克|kg).*?右(?:侧|边).{0,10}?(\d+(?:\.\d+)?)\s*(?:块|个|克|g|千克|kg)", stem)
        if not m_lr:
            return None
        lv, rv = float(m_lr.group(1)), float(m_lr.group(2))
        delta = round(rv - lv, 4)
        ans = verified_ans if (verified_ans and not _is_generic_placeholder(verified_ans)) else (
            "天平平衡" if abs(delta) < 1e-4 else f"相差 {_fmt_num(abs(delta))}"
        )
        formula = real_eqs[0] if real_eqs else (f"{_fmt_num(lv)} = {_fmt_num(rv)}" if abs(delta) < 1e-4 else f"{_fmt_num(lv)} + {_fmt_num(abs(delta))} = {_fmt_num(rv)}")
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "spatial_3d",
            "subtype": "scale_balance",
            "title": title,
            "stem": stem,
            "answer": ans[:90],
            "formula_summary": formula[:110],
            "payload": {
                "crisp_edges": True,
                "params": {
                    "left_items": [{"label": "左侧托盘", "weight": 1.0, "count": max(1, int(round(lv)))}],
                    "right_items": [{"label": "右侧托盘", "weight": 1.0, "count": max(1, int(round(rv)))}],
                    "delta": delta,
                    "balanced": abs(delta) < 1e-4,
                },
                "camera_steps": [
                    {"camera": "iso_45", "narration": f"天平左边 {_fmt_num(lv)}、右边 {_fmt_num(rv)}，观察横梁倾斜方向。", "focus": "天平初始态"},
                    {"camera": "balance", "narration": f"用等量代换调平天平：{formula}。", "focus": "平衡归零"},
                ],
            },
            "meta": {"compiler_tier": "offline_0token"},
        }

    if subtype == "cube_net":
        # Require explicit catalog CUBE_NET_FOLD params or explicit opposite-face answer in real_eqs
        params_raw = item.get("params") if isinstance(item.get("params"), dict) else {}
        if item.get("engineType") != "CUBE_NET_FOLD" and not (real_eqs and re.search(r"相对|对面", stem)):
            return None
        if not verified_ans or _is_generic_placeholder(verified_ans):
            return None
        pattern = str(params_raw.get("netType") or params_raw.get("pattern") or "1-4-1")
        if pattern not in ("1-4-1", "2-3-1", "2-2-2", "3-3"):
            pattern = "1-4-1"
        default_grid = [(1, 0), (0, 1), (1, 1), (2, 1), (3, 1), (1, 2)]
        faces = [{"id": str(i + 1), "label": str(i + 1), "grid": [gx, gy]} for i, (gx, gy) in enumerate(default_grid)]
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "spatial_3d",
            "subtype": "cube_net",
            "title": title,
            "stem": stem,
            "answer": verified_ans[:90],
            "formula_summary": (real_eqs[-1] if real_eqs else verified_ans)[:110],
            "payload": {
                "crisp_edges": True,
                "params": {"pattern": pattern, "faces": faces, "opposite_pairs": [["1", "6"], ["2", "4"], ["3", "5"]]},
                "camera_steps": [
                    {"camera": "top", "narration": f"俯视 {pattern} 正方体展开图，先标出中心底面。", "focus": "平面展开图"},
                    {"camera": "fold", "narration": f"沿清晰棱线慢速折起侧面，确认相对面：{verified_ans[:36]}。", "focus": "90°折叠合拢"},
                    {"camera": "iso_45", "narration": "旋转检查六个面，结论完全吻合。", "focus": "立体成型"},
                ],
            },
            "meta": {"compiler_tier": "offline_0token"},
        }

    if subtype == "voxel_3view":
        m_f = re.search(r"正面看.*?(\d{1,2})\s*(?:格|个|块)", stem)
        m_t = re.search(r"上面看.*?(\d{1,2})\s*(?:格|个|块)", stem)
        m_r = re.search(r"(?:右|左)面看.*?(\d{1,2})\s*(?:格|个|块)", stem)
        m_cnt = re.search(r"(?:一共|共有|由)\s*(\d{1,2})\s*(?:个|块).*?(?:正方体|积木)", stem)
        if not (m_f and m_t) and not (m_cnt and (real_eqs or bespoke_steps)):
            return None
        if not verified_ans or _is_generic_placeholder(verified_ans):
            return None
        n_blocks = int(m_cnt.group(1)) if m_cnt else max(int(m_f.group(1)), int(m_t.group(1)))
        n_blocks = max(1, min(24, n_blocks))
        voxels = [[i % 3, i // 6, (i // 3) % 2] for i in range(n_blocks)]
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "spatial_3d",
            "subtype": "voxel_3view",
            "title": title,
            "stem": stem,
            "answer": verified_ans[:90],
            "formula_summary": (real_eqs[-1] if real_eqs else f"共 {n_blocks} 块小正方体")[:110],
            "payload": {
                "crisp_edges": True,
                "params": {"voxels": voxels},
                "camera_steps": [
                    {"camera": "iso_45", "narration": f"三维柔光棚摆出 {n_blocks} 块清晰棱线积木，先看整体轮廓。", "focus": "立体原型"},
                    {"camera": "front", "narration": "切换正面正交视图，核对每一列最高层数。", "focus": "正面视图"},
                    {"camera": "top", "narration": f"再切俯视与侧面核对遮挡盲区，得出 {verified_ans[:32]}。", "focus": "三视图校验"},
                ],
            },
            "meta": {"compiler_tier": "offline_0token"},
        }

    return None


def _compile_story_0token(
    item: Dict[str, Any],
    subtype: str,
    stem: str,
    title: str,
    real_eqs: List[str],
    bespoke_steps: List[Dict[str, str]],
) -> Optional[Dict[str, Any]]:
    verified_ans = _get_verified_answer(item, real_eqs)

    if subtype == "head_legs_lift":
        m_h = re.search(r"(\d{1,3})\s*个?头", stem)
        m_l = re.search(r"(\d{1,4})\s*(?:只|条)?(?:脚|腿)", stem)
        if not (m_h and m_l):
            return None
        heads, legs = int(m_h.group(1)), int(m_l.group(1))
        if not (1 <= heads <= 500 and 2 * heads <= legs <= 4 * heads and (legs - 2 * heads) % 2 == 0):
            return None
        rabbits = (legs - 2 * heads) // 2
        chickens = heads - rabbits
        ans = f"鸡 {chickens} 只，兔 {rabbits} 只"
        formula = f"兔 = ({legs} - {heads}×2) ÷ 2 = {rabbits} 只；鸡 = {heads} - {rabbits} = {chickens} 只"
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "story_cinema",
            "subtype": "head_legs_lift",
            "title": title,
            "stem": stem,
            "answer": ans,
            "formula_summary": formula,
            "payload": {
                "params": {"heads": heads, "legs": legs, "chickens": chickens, "rabbits": rabbits},
                "acts": [
                    {"act": 1, "title": "动物进笼", "visual_cue": f"{heads}只动物站一排", "narration": f"笼子里共有 {heads} 个头、{legs} 条腿，先吹哨让它们排好队！", "state": {"heads": heads, "legs": legs}},
                    {"act": 2, "title": "统一抬两脚", "visual_cue": "全体抬起2条腿", "narration": f"假设全是鸡，全体抬起2条腿，空中共有 {heads*2} 条腿！", "state": {"lifted": heads * 2}},
                    {"act": 3, "title": "露出真身", "visual_cue": f"地上剩{legs - 2*heads}条腿", "narration": f"地上还剩 {legs - 2*heads} 条腿全是兔子的后腿，每只兔剩2条，算出 {rabbits} 只兔！", "state": {"rabbits": rabbits}},
                    {"act": 4, "title": "验算收官", "visual_cue": f"鸡{chickens}兔{rabbits}齐欢呼", "narration": f"鸡有 {chickens} 只，验算 {chickens}×2+{rabbits}×4={legs}，完全正确！", "state": {"chickens": chickens, "rabbits": rabbits}},
                ],
                "formula_card": {
                    "title": "抬脚法秒解鸡兔同笼",
                    "formula": formula,
                    "trap_warning": "剩余的腿数要除以 (4-2)=2，才是兔子只数！",
                    "answer": ans,
                },
            },
            "meta": {"compiler_tier": "offline_0token"},
        }

    if subtype == "meet_chase":
        # Match two speeds WITH units + time or distance, enforcing strict unit consistency!
        speed_matches = re.findall(
            r"(?:每(?:天|日|时|小时|分|分钟|秒)[^0-9]{0,6})(\d+(?:\.\d+)?)\s*(千米|km|米|m|尺|寸|厘米|cm)?",
            stem,
        )
        m_time = re.search(r"(\d+(?:\.\d+)?)\s*(日|天|小时|时|分钟|分|秒)\s*(?:后)?(?:相遇|追上)", stem)
        m_dist = re.search(r"(?:相距|全长|墙高|总长|路程)[^0-9]{0,6}(\d+(?:\.\d+)?)\s*(千米|km|米|m|尺|寸|厘米|cm)?", stem)
        if len(speed_matches) >= 2 and (m_time or m_dist):
            va_raw, ua = float(speed_matches[0][0]), (speed_matches[0][1] or "")
            vb_raw, ub = float(speed_matches[1][0]), (speed_matches[1][1] or "")
            dist_raw, ud = (float(m_dist.group(1)), (m_dist.group(2) or "")) if m_dist else (0.0, "")

            # Strict unit normalization (e.g. 1尺=10寸, 1千米=1000米); reject unreconciled mixed units!
            unit_set = {u for u in (ua, ub, ud) if u}
            len_unit = next(iter(unit_set), "")
            if len(unit_set) > 1:
                if unit_set <= {"尺", "寸"}:
                    va = va_raw * (10.0 if ua == "尺" else 1.0)
                    vb = vb_raw * (10.0 if ub == "尺" else 1.0)
                    dist_norm = dist_raw * (10.0 if ud == "尺" else 1.0)
                    len_unit = "寸"
                elif unit_set <= {"千米", "km", "米", "m"}:
                    va = va_raw * (1000.0 if ua in ("千米", "km") else 1.0)
                    vb = vb_raw * (1000.0 if ub in ("千米", "km") else 1.0)
                    dist_norm = dist_raw * (1000.0 if ud in ("千米", "km") else 1.0)
                    len_unit = "米"
                else:
                    return None
            else:
                va, vb, dist_norm = va_raw, vb_raw, dist_raw

            mode = "chase" if ("追" in stem and "相遇" not in stem) else "meet"
            if m_time:
                t_val = float(m_time.group(1))
                unit = m_time.group(2)
                dist = round((va + vb) * t_val, 4) if mode == "meet" else round(abs(va - vb) * t_val, 4)
                ans = verified_ans if (verified_ans and not _is_generic_placeholder(verified_ans)) else f"{_fmt_num(dist)} {len_unit}".strip()
                formula = f"({_fmt_num(va)} + {_fmt_num(vb)}) × {_fmt_num(t_val)} = {_fmt_num(dist)}{len_unit}"
            else:
                dist = dist_norm
                unit = "日" if "日" in stem else ("小时" if "小时" in stem else "分钟")
                denom = (va + vb) if mode == "meet" else abs(va - vb)
                if denom <= 1e-6:
                    return None
                t_val = round(dist / denom, 4)
                ans = verified_ans if (verified_ans and not _is_generic_placeholder(verified_ans)) else f"{_fmt_num(t_val)} {unit}"
                formula = f"{_fmt_num(dist)} ÷ ({_fmt_num(va)} {'+' if mode=='meet' else '-'} {_fmt_num(vb)}) = {_fmt_num(t_val)}{unit}"
            return {
                "schema_version": SCHEMA_VERSION,
                "render_mode": "story_cinema",
                "subtype": "meet_chase",
                "title": title,
                "stem": stem,
                "answer": ans[:90],
                "formula_summary": formula,
                "payload": {
                    "params": {"distance": dist, "speed_a": va, "speed_b": vb, "mode": mode, "time": t_val, "unit": unit},
                    "acts": [
                        {"act": 1, "title": "两端出发", "visual_cue": "双方站在两端起跑线", "narration": f"统一单位后双方速度为 {_fmt_num(va)} 和 {_fmt_num(vb)}，同时出发！", "state": {"va": va, "vb": vb}},
                        {"act": 2, "title": "速度合成", "visual_cue": "路程合体进度条", "narration": f"每过1个单位时间，两人共同缩短 {_fmt_num(va + vb)} 的距离。", "state": {"v_sum": round(va + vb, 4)}},
                        {"act": 3, "title": "迎面相遇", "visual_cue": f"第{_fmt_num(t_val)}{unit}击掌", "narration": f"推进到 {_fmt_num(t_val)} {unit}恰好碰面，全程 {_fmt_num(dist)}{len_unit}！", "state": {"time": t_val, "dist": dist}},
                        {"act": 4, "title": "公式定格", "visual_cue": "弹出行程公式卡", "narration": f"牢记相遇关系：{formula}。", "state": {"answer": ans[:32]}},
                    ],
                    "formula_card": {
                        "title": "相遇追及时间轴",
                        "formula": formula,
                        "trap_warning": "先统一长度和时间单位（如 1尺=10寸），再做速度和！",
                        "answer": ans[:48],
                    },
                },
                "meta": {"compiler_tier": "offline_0token"},
            }
        return None

    if subtype == "periodic_climb":
        m_well = re.search(r"(\d+(?:\.\d+)?)\s*(米|厘米|尺).*?爬\s*(\d+(?:\.\d+)?).*?滑\s*(\d+(?:\.\d+)?)", stem)
        if m_well:
            H, unit, up, down = float(m_well.group(1)), m_well.group(2), float(m_well.group(3)), float(m_well.group(4))
            if up <= down:
                return None
            net = round(up - down, 4)
            cycles = 1 if up >= H else int(math.ceil((H - up) / net)) + 1
            ans = f"{cycles} 天"
            formula = f"({ _fmt_num(H) } - { _fmt_num(up) }) ÷ ({ _fmt_num(up) } - { _fmt_num(down) }) + 1 = {cycles}"
            return {
                "schema_version": SCHEMA_VERSION,
                "render_mode": "story_cinema",
                "subtype": "periodic_climb",
                "title": title,
                "stem": stem,
                "answer": ans,
                "formula_summary": formula,
                "payload": {
                    "params": {"total_height": H, "up": up, "down": down, "net_per_cycle": net, "cycles": cycles, "unit": unit},
                    "acts": [
                        {"act": 1, "title": "井底启程", "visual_cue": f"井深{_fmt_num(H)}{unit}", "narration": f"目标高度 {_fmt_num(H)} {unit}，白天爬 {_fmt_num(up)}，晚上滑 {_fmt_num(down)}。", "state": {"h": 0}},
                        {"act": 2, "title": "识破陷阱", "visual_cue": "最后一天直接出井不下滑", "narration": f"关键陷阱：最后一天冲出井口就不会再滑下来！先预留最后 {_fmt_num(up)} {unit}。", "state": {"reserve": up}},
                        {"act": 3, "title": "周期累积", "visual_cue": f"每天净增{_fmt_num(net)}{unit}", "narration": f"前 {cycles - 1} 天净爬 {_fmt_num((cycles - 1) * net)} {unit}。", "state": {"prev_days": cycles - 1}},
                        {"act": 4, "title": "冲出井口", "visual_cue": f"第{cycles}天登顶", "narration": f"第 {cycles} 天白天再爬 {_fmt_num(up)} {unit} 顺利登顶！", "state": {"cycles": cycles}},
                    ],
                    "formula_card": {
                        "title": "周期爬井避坑法",
                        "formula": formula,
                        "trap_warning": "切忌直接 总高÷净增！必须先减去最后一次上爬高度！",
                        "answer": ans,
                    },
                },
                "meta": {"compiler_tier": "offline_0token"},
            }
        # Periodic pattern / planting interval with verified real equations
        m_interval = re.search(r"(\d+)\s*米.*?每隔\s*(\d+)\s*米", stem)
        if m_interval and verified_ans and not _is_generic_placeholder(verified_ans):
            L, step = float(m_interval.group(1)), float(m_interval.group(2))
            if step > 0:
                segs = int(round(L / step))
                formula = real_eqs[-1] if real_eqs else f"{int(L)} ÷ {int(step)} = {segs} 段"
                return {
                    "schema_version": SCHEMA_VERSION,
                    "render_mode": "story_cinema",
                    "subtype": "periodic_climb",
                    "title": title,
                    "stem": stem,
                    "answer": verified_ans[:90],
                    "formula_summary": formula[:110],
                    "payload": {
                        "params": {"total_height": L, "up": step, "down": 0.0, "net_per_cycle": step, "cycles": max(1, segs), "unit": "米"},
                        "acts": [
                            {"act": 1, "title": "道路展开", "visual_cue": f"全长{int(L)}米标尺", "narration": f"道路全长 {int(L)} 米，每隔 {int(step)} 米划出一个间隔。", "state": {"L": L}},
                            {"act": 2, "title": "数清段数", "visual_cue": f"切成{segs}段", "narration": f"先用除法算出段数：{int(L)} ÷ {int(step)} = {segs} 段。", "state": {"segs": segs}},
                            {"act": 3, "title": "核对端点", "visual_cue": "高亮起止两端", "narration": "仔细看两端是否都栽，避免棵数与段数差 1 的陷阱！", "state": {"check": True}},
                            {"act": 4, "title": "得出结论", "visual_cue": "弹出结论卡", "narration": f"最终答案：{verified_ans[:36]}。", "state": {"ans": verified_ans[:32]}},
                        ],
                        "formula_card": {
                            "title": "植树间隔规律卡",
                            "formula": formula[:80],
                            "trap_warning": "两端都栽：棵数=段数+1；只栽一端：棵数=段数！",
                            "answer": verified_ans[:48],
                        },
                    },
                    "meta": {"compiler_tier": "offline_0token"},
                }
        return None

    # queue_between
    m_ranks = re.findall(r"第\s*(\d{1,3})", stem)
    m_total = re.search(r"共\s*(\d{1,3})\s*(?:个|只|名|人)", stem)
    if len(m_ranks) >= 2:
        p1, p2 = sorted((int(m_ranks[0]), int(m_ranks[1])))
        between = max(0, p2 - p1 - 1)
        total = int(m_total.group(1)) if m_total else p2
        ans = verified_ans if (verified_ans and not _is_generic_placeholder(verified_ans)) else f"之间有 {between} 个"
        formula = f"{p2} - {p1} - 1 = {between}"
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "story_cinema",
            "subtype": "queue_between",
            "title": title,
            "stem": stem,
            "answer": ans[:90],
            "formula_summary": formula,
            "payload": {
                "params": {"first_pos": p1, "second_pos": p2, "between_count": between, "total": total},
                "acts": [
                    {"act": 1, "title": "队伍报数", "visual_cue": f"标出第{p1}和第{p2}", "narration": f"把队伍从头排好，圈出第 {p1} 位和第 {p2} 位。", "state": {"p1": p1, "p2": p2}},
                    {"act": 2, "title": "避开两头", "visual_cue": "两头角色虚化退后", "narration": "“之间”不包含两头本人，所以两个端点都要去掉！", "state": {"exclude_ends": True}},
                    {"act": 3, "title": "点数中间", "visual_cue": f"中间{between}位高亮", "narration": f"用大数减小数再减 1：{p2} - {p1} - 1 = {between}。", "state": {"between": between}},
                    {"act": 4, "title": "核对收尾", "visual_cue": "公式卡弹出", "narration": f"结论确认：{ans[:36]}。", "state": {"ans": ans[:32]}},
                ],
                "formula_card": {
                    "title": "排队之间避坑卡",
                    "formula": formula,
                    "trap_warning": "求“之间”必须 大数 - 小数 - 1，别忘了减去端点！",
                    "answer": ans[:48],
                },
            },
            "meta": {"compiler_tier": "offline_0token"},
        }
    if m_total and verified_ans and not _is_generic_placeholder(verified_ans):
        total = int(m_total.group(1))
        formula = real_eqs[-1] if real_eqs else f"排队序号：1 到 {total}"
        return {
            "schema_version": SCHEMA_VERSION,
            "render_mode": "story_cinema",
            "subtype": "queue_between",
            "title": title,
            "stem": stem,
            "answer": verified_ans[:90],
            "formula_summary": formula[:110],
            "payload": {
                "params": {"first_pos": 1, "second_pos": total, "between_count": max(0, total - 2), "total": total},
                "acts": [
                    {"act": 1, "title": "排成一队", "visual_cue": f"共{total}位依次入列", "narration": f"队伍里一共有 {total} 位，先看清从哪一端开始数。", "state": {"total": total}},
                    {"act": 2, "title": "依次标号", "visual_cue": "头顶弹出1..N编号", "narration": f"按顺序依次标上序号 1 到 {total}。", "state": {"numbered": True}},
                    {"act": 3, "title": "定位目标", "visual_cue": "高亮目标位置", "narration": f"对照序号读出位置关系：{formula[:38]}。", "state": {"formula": formula[:32]}},
                    {"act": 4, "title": "确认答案", "visual_cue": "结论卡定格", "narration": f"核对无误：{verified_ans[:36]}。", "state": {"ans": verified_ans[:32]}},
                ],
                "formula_card": {
                    "title": "排队序数规律卡",
                    "formula": formula[:80],
                    "trap_warning": "区分“一共有几个（基数）”和“排在第几（序数）”！",
                    "answer": verified_ans[:48],
                },
            },
            "meta": {"compiler_tier": "offline_0token"},
        }
    return None


# ---------------------------------------------------------------------------
# Unified Single-Item Compiler & Full Catalog Batch Runner
# ---------------------------------------------------------------------------

def _enrich_offline_thinking_guide(
    raw_spec: Dict[str, Any],
    item: Dict[str, Any],
    real_eqs: List[str],
    bespoke_steps: List[Dict[str, str]],
) -> Dict[str, Any]:
    """
    Attaches a problem-specific 4-step heuristic `thinking_guide` + `socratic_quiz` (`explanation`)
    to every deterministic 0-token compiled spec, and aligns `whiteboard_tutor` `board_steps`
    strictly along ①读懂题意 -> ②破题思路 -> ③分步推演 -> ④避坑与口诀.
    """
    mode = str(raw_spec.get("render_mode") or "whiteboard_tutor")
    subtype = str(raw_spec.get("subtype") or "word_board")
    stem = str(raw_spec.get("stem") or "").strip()
    title = str(raw_spec.get("title") or "").strip()
    ans = str(raw_spec.get("answer") or "").strip()
    formula = str(raw_spec.get("formula_summary") or ans).strip()
    payload = raw_spec.get("payload") if isinstance(raw_spec.get("payload"), dict) else {}
    params = payload.get("params") if isinstance(payload.get("params"), dict) else {}

    clues = extract_key_clues_from_stem(stem, title)
    clues_txt = "、".join(clues[:3])

    # Build subtype-tailored ① understand, ② breakthrough, ③ derivation, ④ takeaway
    if mode == "planar_25d" and subtype == "make_ten":
        a, b = int(params.get("a", 8)), int(params.get("b", 5))
        sp = params.get("split_b") or [max(0, 10 - a), b - max(0, 10 - a)]
        s = int(params.get("sum", a + b))
        step1 = f"题目要算 {a} + {b}，两个一位数加起来超过 10，适合用十格阵凑十来算。"
        step2 = f"为什么要拆 {b}？因为 {a} 离整十 10 只差 {sp[0]}，先把 {b} 拆出 {sp[0]} 给 {a} 凑满 10，剩下的数加 10 一眼就能口算！"
        step3 = [
            f"① 先拆小数凑成 10：把 {b} 拆成 {sp[0]} 和 {sp[1]}，先算 {a} + {sp[0]} = 10",
            f"② 再把整十和剩下的合起来：10 + {sp[1]} = {s}",
        ]
        step4 = f"易错坑：拆完数别忘了加剩下的 {sp[1]}！口诀“看大数、拆小数、凑成十、加剩数”。答：{ans}。"
        quiz_q = f"用凑十法算 {a} + {b} 时，应该把 {b} 拆成哪两个数？"
        quiz_ans = f"{sp[0]}和{sp[1]}"
        quiz_opts = [quiz_ans, f"{max(1, sp[0] - 1)}和{sp[1] + 1}", f"{sp[0] + 1}和{max(0, sp[1] - 1)}"]
        quiz_exp = f"因为 {a} 差 {sp[0]} 凑满 10，所以要把 {b} 拆成 {sp[0]} 和 {sp[1]}。"

    elif mode == "planar_25d" and subtype == "break_ten":
        m_v, sub_v = int(params.get("minuend", 13)), int(params.get("subtrahend", 6))
        ones = m_v % 10
        diff = m_v - sub_v
        step1 = f"题目要算退位减法 {m_v} - {sub_v}，个位 {ones} 不够减 {sub_v}。"
        step2 = f"个位不够减怎么办？把 {m_v} 破开成 10 和 {ones}，先拿整十 10 去减 {sub_v}，再把剩下的加回个位 {ones}！"
        step3 = [
            f"① 先破十相减：把 {m_v} 拆成 10 和 {ones}，先算 10 - {sub_v} = {10 - sub_v}",
            f"② 再加回个位剩下的数：{10 - sub_v} + {ones} = {diff}",
        ]
        step4 = f"易错坑：算出 10 - {sub_v} 后千万别漏加个位的 {ones}！口诀“破十先减，余数加个位”。答：{ans}。"
        quiz_q = f"用破十法算 {m_v} - {sub_v}，第一步算 10 - {sub_v} = {10 - sub_v} 后，还要加几？"
        quiz_ans = str(ones)
        quiz_opts = _make_numeric_distractors(quiz_ans)
        quiz_exp = f"{m_v} 拆成 10 和 {ones}，10 减完 {sub_v} 得 {10 - sub_v}，还要加上个位的 {ones} 得 {diff}。"

    elif mode == "planar_25d" and subtype == "clock_elapsed":
        sh, sm, el = int(params.get("start_hour", 7)), int(params.get("start_min", 0)), int(params.get("elapsed_min", 0))
        eh, em = int(params.get("end_hour", sh)), int(params.get("end_min", sm))
        step1 = f"题目给出起始时刻 {sh}时{sm:02d}分" + (f"，再经过 {el} 分钟，求结束时刻。" if el > 0 else "，要求准确认读钟面时间。")
        step2 = (
            f"钟表一圈 60 分钟满 60 就进 1 小时！先把分钟相加 {sm} + {el}，看满不满 60 再确定时针走几格。"
            if el > 0
            else f"认读钟面先看短的时针（走过数字 {sh} 就是 {sh} 时多），再看长的分针（指向几就乘 5 分）。"
        )
        step3 = (
            [
                f"① 先算分钟总和：{sm} + {el} = {sm + el}（分）",
                f"② 满 60 分向时进 1：{eh}时{em:02d}分（{formula}）",
            ]
            if el > 0
            else [f"① 辨认时针与分针：{formula}", f"② 合起来读出时刻：{ans}"]
        )
        step4 = f"易错坑：分钟满 60 要向小时进 1，不要当成满 100！口诀“短针看时，长针看分，满60进1”。答：{ans}。"
        quiz_q = f"从 {sh}:{sm:02d} " + (f"再过 {el} 分钟是几点？" if el > 0 else "这个钟面表示的时刻是？")
        quiz_ans = f"{eh}:{em:02d}"
        quiz_opts = [quiz_ans, f"{(eh + 1) % 24}:{em:02d}", f"{eh}:{(em + 5) % 60:02d}"]
        quiz_exp = f"时针在 {eh} 时位置、分针对应 {em:02d} 分，所以是 {eh}:{em:02d}。"

    elif mode == "planar_25d" and subtype == "ruler_measure":
        s_v, e_v, ln_v, unit = params.get("start_cm", 0), params.get("end_cm", 10), params.get("length", 10), params.get("unit", "cm")
        step1 = f"题目给出一把刻度从 {_fmt_num(float(s_v))} 到 {_fmt_num(float(e_v))} {unit} 的直尺，要求读刻度或算长度。"
        step2 = f"测量物体长度的关键是看清起点刻度：起点对准 0 就直接读终点；起点不是 0 时，要用终点刻度减去起点刻度！"
        step3 = [f"① 对齐直尺起止刻度：起点 {_fmt_num(float(s_v))}，终点 {_fmt_num(float(e_v))}", f"② 计算实际跨度：{formula}"]
        step4 = f"易错坑：别把终点数字当成起点非零时的长度，也别数错小格！口诀“长度 = 大刻度 - 小刻度”。答：{ans}。"
        quiz_q = f"直尺从 {_fmt_num(float(s_v))} 到 {_fmt_num(float(e_v))} {unit}，中间跨度是多少？"
        quiz_ans = f"{_fmt_num(float(ln_v))}{unit}"
        quiz_opts = _make_numeric_distractors(quiz_ans)
        quiz_exp = f"用终点刻度 {_fmt_num(float(e_v))} 减去起点刻度 {_fmt_num(float(s_v))}，得出 {_fmt_num(float(ln_v))}{unit}。"

    elif mode == "planar_25d" and subtype == "fraction_shade":
        tp, sp_cnt, r_s = int(params.get("total_parts", 4)), int(params.get("shaded_parts", 1)), str(params.get("result_str", ans))
        step1 = f"题目把一个整体按分数拆成等份（关键线索：{clues_txt}），求合起来或涂色占几分之几。"
        step2 = f"分母不同不能直接加减，因为每份大小不一样！必须先通分把整体都平均分成 {tp} 等份，再把涂色份数合起来数。"
        step3 = [f"① 统一等份（通分）：把整体平均分成 {tp} 份，对应涂色 {sp_cnt} 份", f"② 写出最终分数算式：{formula}"]
        step4 = f"易错坑：分数相加只能加分子，分母不变，最后记得能约分就约分！口诀“先通分同大小，分子加减分母不动”。答：{ans}。"
        quiz_q = f"把整体平均分成 {tp} 份并涂色 {sp_cnt} 份，结果对应哪个分数？"
        quiz_ans = r_s
        quiz_opts = [r_s, f"{max(1, sp_cnt - 1)}/{tp}", f"{min(tp, sp_cnt + 1)}/{tp}"]
        quiz_exp = f"分母表示平均分成 {tp} 份，分子表示占了 {sp_cnt} 份，即 {r_s}。"

    elif mode == "spatial_3d" and subtype == "cuboid_volume":
        L, W, H = float(params.get("length", 3)), float(params.get("width", 2)), float(params.get("height", 2))
        unit = str(params.get("unit", "cm"))
        ask_surf = "表面积" in stem and "体积" not in stem
        step1 = f"题目给出立体图形的长 {_fmt_num(L)}{unit}、宽 {_fmt_num(W)}{unit}、高 {_fmt_num(H)}{unit}，要求{'表面积' if ask_surf else '体积'}。"
        step2 = (
            f"长方体有 6 个面，前后、左右、上下两两完全相同！先算前面、上面、右面这 3 个不同面的面积和，再乘 2 就不会漏面。"
            if ask_surf
            else f"想求立体体积，先把它一层层切开：底层每层能摆 长×宽 个，再看一共叠了高 {_fmt_num(H)} 层，相乘即得总体积！"
        )
        step3 = (
            [
                f"① 先算三组不同面的面积：{_fmt_num(L)}×{_fmt_num(W)}={_fmt_num(L*W)}，{_fmt_num(L)}×{_fmt_num(H)}={_fmt_num(L*H)}，{_fmt_num(W)}×{_fmt_num(H)}={_fmt_num(W*H)}",
                f"② 三面相加再乘 2：{formula}",
            ]
            if ask_surf
            else [
                f"① 先算底层一层面积：{_fmt_num(L)} × {_fmt_num(W)} = {_fmt_num(L * W)}",
                f"② 再乘层数（高 {_fmt_num(H)}）：{formula}",
            ]
        )
        step4 = (
            f"易错坑：别忘了乘 2（漏算背面和底面），表面积单位是平方！口诀“三面相加再乘2”。答：{ans}。"
            if ask_surf
            else f"易错坑：体积是三个数连乘，单位是立方不是平方！口诀“先算一层，再乘层数”。答：{ans}。"
        )
        quiz_q = f"求长 {_fmt_num(L)}、宽 {_fmt_num(W)}、高 {_fmt_num(H)} 长方体的{'表面积' if ask_surf else '体积'}，结果是？"
        quiz_ans = _fmt_num(float(params.get("surface_area" if ask_surf else "volume", 0)))
        quiz_opts = _make_numeric_distractors(quiz_ans)
        quiz_exp = f"代入公式 {formula}，精确得出 {quiz_ans}。"

    elif mode == "spatial_3d" and subtype == "scale_balance":
        delta = float(params.get("delta", 0))
        step1 = f"天平左右两侧托盘放有物体（线索：{clues_txt}），要根据天平倾斜或平衡关系列等式。"
        step2 = "天平就像数学里的等号“=”：哪边重就往哪边沉，想让天平平衡，就给轻的一边补上差值或从重的一边拿走差值！"
        step3 = [f"① 比较左右两边重量差：差值为 {_fmt_num(abs(delta))}", f"② 列出平衡等式：{formula}"]
        step4 = f"易错坑：天平两边同加或同减相同的数才保持平衡！口诀“天平就是等号，两边重量要相等”。答：{ans}。"
        quiz_q = "要让天平保持平衡，左右两盘的总重量必须满足什么关系？"
        quiz_ans = "左右两边完全相等"
        quiz_opts = ["左右两边完全相等", "左边比右边多1", "右边必须放更多"]
        quiz_exp = f"天平平衡代表左右总重相等，对应算式 {formula}。"

    elif mode == "spatial_3d":
        step1 = f"题目围绕立体图形结构（{clues_txt}）展开观察与推理，求最终数量或对应面。"
        step2 = "立体图形有背面和底层遮挡，不能只看一个方向！要结合正面、上面、侧面或沿棱线折叠后逐层核对。"
        step3 = [f"① 观察各视角/展开面对应关系：{clues_txt}", f"② 汇总得出准确结果：{formula}"]
        step4 = f"易错坑：数小正方体别漏掉被挡住的底层支撑块，找相对面记住“隔一格相对”！答：{ans}。"
        quiz_ans = ans.split("；")[0].split("，")[0][:24]
        quiz_q = f"按立体结构推理，这道「{title[:10]}」的结论是？"
        quiz_opts = _make_numeric_distractors(quiz_ans)
        quiz_exp = f"通过清晰棱线与多视角核对，得出 {quiz_ans}。"

    elif mode == "story_cinema" and subtype == "head_legs_lift":
        h_v, l_v = int(params.get("heads", 5)), int(params.get("legs", 14))
        c_v, r_v = int(params.get("chickens", 3)), int(params.get("rabbits", 2))
        step1 = f"笼子里一共有 {h_v} 个头、{l_v} 条腿，每只鸡 2 条腿、每只兔 4 条腿，求鸡和兔各几只。"
        step2 = f"同时有两个未知数不好直接算，用“抬脚假设法”：先假设 {h_v} 只全是鸡（每人抬起 2 条腿），多出来的腿每 2 条就对应 1 只兔子！"
        step3 = [
            f"① 假设全是鸡一共的腿数：{h_v} × 2 = {h_v * 2}（条）",
            f"② 多出的腿分给兔子（每只兔多 2 条）：({l_v} - {h_v * 2}) ÷ (4 - 2) = {r_v}（只兔）",
            f"③ 总头数减兔得鸡：{h_v} - {r_v} = {c_v}（只鸡）",
        ]
        step4 = f"易错坑：假设全是鸡，先算出来的其实是兔子而不是鸡！口诀“假设全是鸡，多腿除二得兔子”。答：鸡 {c_v} 只，兔 {r_v} 只。"
        quiz_q = f"假设 {h_v} 只动物全是鸡后，多出的 {l_v - h_v * 2} 条腿除以 2，算出来的是谁的只数？"
        quiz_ans = f"兔（{r_v}只）"
        quiz_opts = [quiz_ans, f"鸡（{c_v}只）", f"鸡和兔总数（{h_v}只）"]
        quiz_exp = f"每只兔比鸡多 2 条腿，所以多出的腿除以 2 算出来的是兔子（{r_v}只）。"

    elif mode == "story_cinema" and subtype == "meet_chase":
        va, vb, dist, t_v = params.get("speed_a", 5), params.get("speed_b", 10), params.get("distance", 90), params.get("time", 6)
        unit = str(params.get("unit", "日"))
        step1 = f"双方速度分别是 {_fmt_num(float(va))} 和 {_fmt_num(float(vb))}，面对面同时推进（线索：{clues_txt}）。"
        step2 = "相遇问题不用分开各算各的！先统一长度单位，把两人的速度合在一起算出“每单位时间一共拉近多少”，一步就能求出相遇时间或总路程！"
        step3 = [
            f"① 先统一单位并求速度和：{_fmt_num(float(va))} + {_fmt_num(float(vb))} = {_fmt_num(float(va) + float(vb))}",
            f"② 用总路程、速度和、时间关系计算：{formula}",
        ]
        step4 = f"易错坑：题目里出现不同单位（如尺和寸、千米和米）必须先统一再算！口诀“相遇先求速度和”。答：{ans}。"
        quiz_q = f"两人相向而行，速度分别为 {_fmt_num(float(va))} 和 {_fmt_num(float(vb))}，合速度是多少？"
        quiz_ans = _fmt_num(float(va) + float(vb))
        quiz_opts = _make_numeric_distractors(quiz_ans)
        quiz_exp = f"相向而行每一单位时间共同走完两速度之和：{_fmt_num(float(va))}+{_fmt_num(float(vb))}={quiz_ans}。"

    elif mode == "story_cinema":
        fc = payload.get("formula_card") if isinstance(payload.get("formula_card"), dict) else {}
        trap = str(fc.get("trap_warning") or "注意最后一次或两端边界，别多算也别漏减！")
        step1 = f"题目是动态变化/排队周期类情境题（线索：{clues_txt}），求最终天数、段数或人数。"
        step2 = f"这类题最容易掉进“两头端点/最后一天”陷阱！先把变化过程分幕演一遍，想清边界条件再列算式。"
        step3 = [f"① 按情境拆解关键变化关系：{formula}", f"② 验算边界条件得出结果：{ans}"]
        step4 = f"易错坑：{trap} 答：{ans}。"
        quiz_ans = ans.split("；")[0].split("，")[0][:24]
        quiz_q = f"避开边界陷阱后，这道「{title[:10]}」的正确答案是？"
        quiz_opts = _make_numeric_distractors(quiz_ans)
        quiz_exp = f"套用规律 {formula} 并核对端点条件，得出 {quiz_ans}。"

    else:
        # whiteboard_tutor or planar_25d number_line
        if bespoke_steps:
            step1 = bespoke_steps[0]["narration"][:100]
            step2 = (
                bespoke_steps[1]["narration"][:110]
                if len(bespoke_steps) >= 2
                else f"围绕关键条件「{clues_txt}」，按顺序观察并列式，不遗漏也不重复。"
            )
            step3 = [
                f"{'①②③'[i]} {st['title'] or '分步推演'}：{st['formula'] or st['narration'][:42]}"
                for i, st in enumerate(bespoke_steps[:3])
            ]
        else:
            step1 = f"先读题圈出关键条件「{clues_txt}」，明确题目已知什么、要求什么。"
            if subtype == "compare_eq":
                step2 = "比大小不要瞎猜！先看左右算式有没有巧算规律（如交换律、同减数比被减数），没有就先分别算出两边得数再比较。"
            elif subtype == "vertical_arith":
                step2 = "竖式或进退位计算要相同数位对齐、从个位算起：满十向前一位进 1，不够减就向十位借 1 当 10。"
            elif subtype == "clever_calc":
                step2 = "观察算式里的数字特征，灵活运用交换律、结合律或凑整技巧，先凑出整十整百再算最不容易错！"
            else:
                step2 = f"先理清已知数量之间是求和、求差还是份数关系，确定先算哪一步、再算哪一步，就能稳稳算出 {ans[:24]}。"
            step3 = [f"{'①②③'[i]} 按思路计算第{i+1}步：{eq}" for i, eq in enumerate(real_eqs[:3])] or [f"① 核心列式计算：{formula}"]

        trap_hint = {
            "compare_eq": "别看错大于号“>”和小于号“<”的开口方向，开口永远朝大数！",
            "vertical_arith": "进位的小 1 别忘加，退位点上小圆点别忘减 1！",
            "clever_calc": "凑整拆数后要检查等号两边总大小完全不变！",
        }.get(subtype, "算完把答案代回原题检查数字和单位是否全部对上！")
        step4 = f"易错坑：{trap_hint} 答：{ans}。"

        existing_quiz = payload.get("socratic_quiz") if isinstance(payload.get("socratic_quiz"), dict) else {}
        quiz_ans = str(existing_quiz.get("answer") or ans.split("；")[0].split("，")[0][:24])
        quiz_q = str(existing_quiz.get("question") or f"按四步思路算一算，这道「{title[:10]}」的关键答案是？")
        quiz_opts = existing_quiz.get("options") if isinstance(existing_quiz.get("options"), list) else _make_numeric_distractors(quiz_ans)
        quiz_exp = f"根据分步推演 {formula[:44]}，所以正确答案是 {quiz_ans}。"

    thinking_guide = {
        "key_clues": clues,
        "step1_understand": step1,
        "step2_breakthrough": step2,
        "step3_derivation": step3,
        "step4_takeaway": step4,
    }
    socratic_quiz = {
        "question": quiz_q,
        "options": quiz_opts,
        "answer": quiz_ans,
        "explanation": quiz_exp,
        "hint": quiz_exp[:56],
    }

    raw_spec["thinking_guide"] = thinking_guide
    raw_spec["socratic_quiz"] = socratic_quiz

    # Ensure `whiteboard_tutor` `board_steps` strictly unfold along the 4 heuristic steps!
    if mode == "whiteboard_tutor":
        clean_items = payload.get("clean_items") or [formula[:52]]
        deriv_summary = "；".join(step3[:2])
        payload["board_steps"] = [
            {
                "narration": step1[:84],
                "board_line": f"① 抓条件：{clues_txt}"[:60],
                "highlight": clues[0][:22],
                "annotation": {"type": "underline", "target": clues[0][:22], "label": "① 读懂题意"},
            },
            {
                "narration": step2[:84],
                "board_line": f"② 思路：{step2[:48]}"[:60],
                "highlight": "破题思路",
                "annotation": {"type": "arc", "target": clean_items[0][:22], "label": "② 破题思路"},
            },
            {
                "narration": f"分步推演：{deriv_summary[:74]}",
                "board_line": formula[:60],
                "highlight": quiz_ans[:22],
                "annotation": {"type": "carry", "target": quiz_ans[:22], "label": "③ 分步推演"},
            },
            {
                "narration": step4[:84],
                "board_line": f"④ 答：{ans}"[:60],
                "highlight": ans[:22],
                "annotation": {"type": "check", "target": ans[:22], "label": "④ 避坑与口诀"},
            },
        ]
        payload["socratic_quiz"] = socratic_quiz
        raw_spec["payload"] = payload

    return raw_spec


def compile_catalog_item(item: Dict[str, Any]) -> Dict[str, Any]:
    """
    Classifies and attempts strict deterministic 0-token compilation for a single textbook item.
    Returns:
      {
        "item_id": str,
        "book_id": str,
        "render_mode": str,
        "subtype": str,
        "matched_signals": List[str],
        "compiled_offline": bool,
        "spec": Optional[Dict[str, Any]],     # Validated MultimodalLessonSpec when compiled_offline=True
        "llm_prompt_tokens": int,             # Input tokens needed if escalated to LLM
        "routing_ms": float,
        "compile_ms": float,
      }
    """
    stem = str(item.get("stemText") or "").strip()
    title = str(item.get("title") or stem[:18]).strip()
    route_text = f"{title}：{stem}" if title and title not in stem else stem

    decision = classify_problem_render_mode_py(route_text, engine_hint=item.get("engineType"))
    mode = decision["category"]
    subtype = decision["subtype"]
    routing_ms = float(decision["latency_ms"])

    t_c0 = time.perf_counter()
    real_eqs = _get_real_equations(item)
    bespoke_steps = _get_bespoke_steps(item)

    raw_spec: Optional[Dict[str, Any]] = None
    if mode == "whiteboard_tutor":
        raw_spec = _compile_whiteboard_0token(item, subtype, stem, title, real_eqs, bespoke_steps)
    elif mode == "planar_25d":
        raw_spec = _compile_planar_0token(item, subtype, stem, title, real_eqs, bespoke_steps)
    elif mode == "spatial_3d":
        raw_spec = _compile_spatial_0token(item, subtype, stem, title, real_eqs, bespoke_steps)
    else:
        raw_spec = _compile_story_0token(item, subtype, stem, title, real_eqs, bespoke_steps)

    compiled_spec: Optional[Dict[str, Any]] = None
    if raw_spec is not None:
        raw_spec = _enrich_offline_thinking_guide(raw_spec, item, real_eqs, bespoke_steps)
        raw_spec.setdefault("meta", {})["source_item_id"] = str(item.get("id") or "")
        raw_spec["meta"]["book_id"] = str(item.get("bookId") or "")
        raw_spec["meta"]["matched_signals"] = decision["matched_signals"]
        candidate_spec = validate_and_normalize_multimodal_spec(raw_spec)
        # Zero-placeholder iron gate: never accept an offline spec if any placeholder slipped through
        if not candidate_spec["meta"].get("has_placeholder"):
            compiled_spec = candidate_spec

    compile_ms = round((time.perf_counter() - t_c0) * 1000.0, 3)

    llm_prompt_tokens = 0
    if compiled_spec is None:
        prompt_pkg = build_multimodal_llm_prompt(route_text, routed_mode=mode)
        llm_prompt_tokens = int(prompt_pkg["prompt_tokens"])

    return {
        "item_id": str(item.get("id") or ""),
        "book_id": str(item.get("bookId") or ""),
        "render_mode": mode,
        "subtype": compiled_spec["subtype"] if compiled_spec else subtype,
        "matched_signals": decision["matched_signals"],
        "compiled_offline": compiled_spec is not None,
        "spec": compiled_spec,
        "llm_prompt_tokens": llm_prompt_tokens,
        "routing_ms": routing_ms,
        "compile_ms": compile_ms,
    }


def _percentile(sorted_vals: List[int], p: float) -> int:
    if not sorted_vals:
        return 0
    idx = min(len(sorted_vals) - 1, max(0, int(round((len(sorted_vals) - 1) * p))))
    return sorted_vals[idx]


def run_batch_compilation(
    catalog_dir: Optional[Path] = None,
    report_path: Optional[Path] = None,
    samples_per_mode: int = 5,
) -> Dict[str, Any]:
    """
    Runs full-catalog batch routing & 0-token compilation across all textbook JSON files
    and writes the compact report to `pipeline/reports/multimodal_batch_report.json`.
    """
    cat_dir = catalog_dir or (PROJECT_ROOT / "public" / "book_catalogs")
    out_path = report_path or (PROJECT_ROOT / "pipeline" / "reports" / "multimodal_batch_report.json")

    catalog_files = sorted(cat_dir.glob("*.json"))
    t_all0 = time.perf_counter()

    total_problems = 0
    total_routing_ms = 0.0
    total_compile_ms = 0.0

    mode_counts: Counter[str] = Counter()
    mode_offline_counts: Counter[str] = Counter()
    mode_subtype_counts: Dict[str, Counter[str]] = defaultdict(Counter)
    mode_spec_tokens: Dict[str, List[int]] = defaultdict(list)

    all_spec_tokens: List[int] = []
    longtail_input_tokens_total = 0
    longtail_count_total = 0

    per_book: Dict[str, Dict[str, Any]] = {}
    sample_candidates: Dict[str, List[Dict[str, Any]]] = defaultdict(list)

    for jf in catalog_files:
        data = json.loads(jf.read_text(encoding="utf-8"))
        book_id = str(data.get("bookId") or jf.stem)
        items = data.get("items") or []
        book_modes: Counter[str] = Counter()
        book_offline = 0

        for item in items:
            total_problems += 1
            res = compile_catalog_item(item)
            mode = res["render_mode"]
            sub = res["subtype"]

            total_routing_ms += res["routing_ms"]
            total_compile_ms += res["compile_ms"]
            mode_counts[mode] += 1
            mode_subtype_counts[mode][sub] += 1
            book_modes[mode] += 1

            if res["compiled_offline"] and res["spec"] is not None:
                mode_offline_counts[mode] += 1
                book_offline += 1
                tok = int(res["spec"]["meta"]["estimated_tokens"])
                all_spec_tokens.append(tok)
                mode_spec_tokens[mode].append(tok)
                sample_candidates[mode].append(res["spec"])
            else:
                longtail_count_total += 1
                longtail_input_tokens_total += int(res["llm_prompt_tokens"])

        n_book = len(items)
        per_book[book_id] = {
            "total": n_book,
            "offline_0token": book_offline,
            "offline_0token_rate_pct": round(book_offline * 100.0 / max(1, n_book), 1),
            "modes": {m: book_modes.get(m, 0) for m in RENDER_MODES},
        }

    total_elapsed_ms = round((time.perf_counter() - t_all0) * 1000.0, 2)
    total_offline = sum(mode_offline_counts.values())
    all_spec_tokens_sorted = sorted(all_spec_tokens)

    # Pick diverse representative samples (up to `samples_per_mode` per mode covering distinct subtypes/books)
    selected_samples: Dict[str, List[Dict[str, Any]]] = {}
    for mode in RENDER_MODES:
        cands = sample_candidates.get(mode, [])
        picked: List[Dict[str, Any]] = []
        used_subtypes = set()
        used_books = set()
        # Pass 1: maximize subtype + book diversity inside the ideal 220-450 token range
        for sp in cands:
            tok = sp["meta"]["estimated_tokens"]
            sub = sp["subtype"]
            bk = sp["meta"].get("book_id", "")
            if 180 <= tok <= 460 and sub not in used_subtypes:
                picked.append(sp)
                used_subtypes.add(sub)
                used_books.add(bk)
                if len(picked) >= samples_per_mode:
                    break
        # Pass 2: fill remaining slots prioritizing diverse grades/books
        if len(picked) < samples_per_mode:
            picked_ids = {sp["meta"].get("source_item_id") for sp in picked}
            for sp in cands:
                sid = sp["meta"].get("source_item_id")
                bk = sp["meta"].get("book_id", "")
                if sid in picked_ids:
                    continue
                if bk not in used_books or len(picked) < samples_per_mode:
                    picked.append(sp)
                    picked_ids.add(sid)
                    used_books.add(bk)
                    if len(picked) >= samples_per_mode:
                        break
        selected_samples[mode] = picked[:samples_per_mode]

    # Long-tail LLM token & cost projection (conservative average 320 output tokens, range 220-450)
    est_out_tokens_min = longtail_count_total * 220
    est_out_tokens_avg = longtail_count_total * 320
    est_out_tokens_max = longtail_count_total * 450
    est_total_tokens_avg = longtail_input_tokens_total + est_out_tokens_avg
    # Mainstream Chinese LLM pricing reference (Doubao-1.5-pro / Qwen-Plus batch: ¥0.0008/1K in, ¥0.002/1K out)
    est_cost_rmb_standard = round(
        (longtail_input_tokens_total / 1000.0) * 0.0008 + (est_out_tokens_avg / 1000.0) * 0.0020,
        2,
    )
    # Flash / Lite tier pricing reference (Doubao-1.5-lite / Qwen-Turbo: ¥0.0003/1K in, ¥0.0006/1K out)
    est_cost_rmb_lite = round(
        (longtail_input_tokens_total / 1000.0) * 0.0003 + (est_out_tokens_avg / 1000.0) * 0.0006,
        2,
    )

    mode_dist: Dict[str, Any] = {}
    for mode in RENDER_MODES:
        cnt = mode_counts.get(mode, 0)
        off_cnt = mode_offline_counts.get(mode, 0)
        toks = mode_spec_tokens.get(mode, [])
        mode_dist[mode] = {
            "count": cnt,
            "share_pct": round(cnt * 100.0 / max(1, total_problems), 2),
            "offline_0token_count": off_cnt,
            "offline_0token_rate_pct": round(off_cnt * 100.0 / max(1, cnt), 2),
            "llm_longtail_count": cnt - off_cnt,
            "avg_compiled_tokens": round(sum(toks) / max(1, len(toks)), 1) if toks else 0.0,
            "subtypes": dict(mode_subtype_counts[mode].most_common()),
        }

    report: Dict[str, Any] = {
        "schema_version": SCHEMA_VERSION,
        "generated_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "summary": {
            "total_books": len(catalog_files),
            "total_problems": total_problems,
            "total_elapsed_ms": total_elapsed_ms,
            "avg_ms_per_problem": round(total_elapsed_ms / max(1, total_problems), 3),
            "pure_routing_elapsed_ms": round(total_routing_ms, 2),
            "pure_compile_elapsed_ms": round(total_compile_ms, 2),
        },
        "offline_0token_coverage": {
            "offline_0token_count": total_offline,
            "offline_0token_rate_pct": round(total_offline * 100.0 / max(1, total_problems), 2),
            "llm_longtail_count": longtail_count_total,
            "llm_longtail_rate_pct": round(longtail_count_total * 100.0 / max(1, total_problems), 2),
            "compiled_spec_tokens_avg": round(sum(all_spec_tokens) / max(1, len(all_spec_tokens)), 1),
            "compiled_spec_tokens_p50": _percentile(all_spec_tokens_sorted, 0.50),
            "compiled_spec_tokens_p95": _percentile(all_spec_tokens_sorted, 0.95),
            "compiled_spec_tokens_max": all_spec_tokens_sorted[-1] if all_spec_tokens_sorted else 0,
        },
        "llm_longtail_budget_estimate": {
            "remaining_problems": longtail_count_total,
            "total_prompt_input_tokens": longtail_input_tokens_total,
            "avg_prompt_input_tokens": round(longtail_input_tokens_total / max(1, longtail_count_total), 1),
            "estimated_output_tokens_range": [est_out_tokens_min, est_out_tokens_max],
            "estimated_output_tokens_avg": est_out_tokens_avg,
            "estimated_total_tokens_avg": est_total_tokens_avg,
            "estimated_cost_rmb_standard_model": est_cost_rmb_standard,
            "estimated_cost_rmb_lite_model": est_cost_rmb_lite,
            "pricing_basis": "standard=¥0.0008/1K_in+¥0.002/1K_out; lite=¥0.0003/1K_in+¥0.0006/1K_out",
        },
        "mode_distribution": mode_dist,
        "per_book_breakdown": per_book,
        "sample_compiled_specs": selected_samples,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description="Batch compile Popbook textbook catalogs into 4-mode MultimodalLessonSpec")
    parser.add_argument("--catalog-dir", type=Path, default=PROJECT_ROOT / "public" / "book_catalogs")
    parser.add_argument("--report", type=Path, default=PROJECT_ROOT / "pipeline" / "reports" / "multimodal_batch_report.json")
    parser.add_argument("--samples-per-mode", type=int, default=5)
    args = parser.parse_args()

    report = run_batch_compilation(
        catalog_dir=args.catalog_dir,
        report_path=args.report,
        samples_per_mode=args.samples_per_mode,
    )
    s = report["summary"]
    cov = report["offline_0token_coverage"]
    bill = report["llm_longtail_budget_estimate"]
    print(f"Compiled {s['total_problems']} problems across {s['total_books']} books in {s['total_elapsed_ms']} ms ({s['avg_ms_per_problem']} ms/problem)")
    print(
        f"Offline 0-Token Coverage: {cov['offline_0token_count']}/{s['total_problems']} ({cov['offline_0token_rate_pct']}%) | "
        f"Avg Spec Tokens: {cov['compiled_spec_tokens_avg']} (P50={cov['compiled_spec_tokens_p50']}, P95={cov['compiled_spec_tokens_p95']})"
    )
    for mode, info in report["mode_distribution"].items():
        print(
            f"  - {mode:17s}: {info['count']:4d} ({info['share_pct']:5.2f}%) | "
            f"0-token={info['offline_0token_count']:4d} ({info['offline_0token_rate_pct']:5.1f}%) | "
            f"longtail={info['llm_longtail_count']:4d} | avg_tok={info['avg_compiled_tokens']}"
        )
    print(
        f"Long-Tail LLM Bill ({bill['remaining_problems']} problems): "
        f"in={bill['total_prompt_input_tokens']:,} + out~{bill['estimated_output_tokens_avg']:,} "
        f"= {bill['estimated_total_tokens_avg']:,} tokens "
        f"(~¥{bill['estimated_cost_rmb_lite_model']} Lite / ~¥{bill['estimated_cost_rmb_standard_model']} Standard)"
    )
    print(f"Report written to: {args.report} ({args.report.stat().st_size / 1024:.1f} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
