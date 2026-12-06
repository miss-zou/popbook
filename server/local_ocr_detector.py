"""
Popbook Tier 1 Local RapidOCR Textbook Page Matcher & Fast Exam-Paper Splitter
(`server/local_ocr_detector.py`).

Provides zero-VLM (<1s) whole-page problem bounding-box localization:
1. Completely optional & graceful dependency loading:
   - Lazily imports `rapidocr_onnxruntime.RapidOCR` with `use_cls=False` (saves ~25ms/page).
   - If `rapidocr_onnxruntime` is absent (e.g. local macOS dev machine), `is_available()`
     cleanly returns `False` with zero exceptions and zero impact on existing tests.
2. Hot-reloaded textbook page index (`data/textbook_page_index.json`) via `mtime` caching.
3. Tier 1A (Textbook Instant Recognition + Robust Affine Projection):
   - Inverted-index bigram/IDF candidate retrieval across indexed textbook pages.
   - Strict anti-false-match gates (>= 3 distinct feature lines OR >= 2 high-distinctiveness
     non-generic lines, plus top-1 vs top-2 page score margin >= 0.12).
   - Median pairwise slope (Theil-Sen) robust affine alignment `(sx, sy, tx, ty)` resistant
     to tabletop margins, scaling, and slight skew; projects pre-indexed problem `bbox`
     into the phone photo coordinate system `[0.0, 1.0]` and binds `question_bank.get_by_id`.
4. Tier 1B (High-Confidence Printed Multi-Problem Paper Fast Split):
   - Only activates when RapidOCR detects >= 3 crisp consecutive question-number lines
     (`1.`, `2.`, `3.`, ...), >= 35 total Chinese characters, and no large missing-diagram risk.
   - Otherwise explicitly returns `None` so Tier 2 Bailian Qwen-VL streaming handles visual/diagram pages.
"""

from __future__ import annotations

import base64
import io
import json
import math
import os
import re
import shutil
import statistics
import struct
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Set, Tuple, Union

try:
    from server.question_bank_store import QuestionBankStore
except ImportError:  # pragma: no cover
    from question_bank_store import QuestionBankStore  # type: ignore


# Generic textbook headers / instructional imperatives that appear across dozens of pages
# and MUST NEVER be counted as page-distinctive evidence on their own.
_GENERIC_TEXTBOOK_LINES: Set[str] = {
    "练一练",
    "填一填",
    "算一算",
    "比一比",
    "画一画",
    "说一说",
    "做一做",
    "圈一圈",
    "涂一涂",
    "连一连",
    "写一写",
    "想一想",
    "看一看",
    "摆一摆",
    "试一试",
    "选一选",
    "数一数",
    "认一认",
    "找一找",
    "分一分",
    "折一折",
    "剪一剪",
    "量一量",
    "估一估",
    "猜一猜",
    "用一用",
    "读一读",
    "记一记",
    "练一练填一填",
    "圈一圈填一填",
    "说一说填一填",
    "说一说算一算",
    "看图列式",
    "看图列式计算",
    "看图写数",
    "直接写出得数",
    "竖式计算",
    "脱式计算",
    "用竖式计算",
    "计算下面各题",
    "解决问题",
    "整理与复习",
    "数学好玩",
    "巩固应用",
    "基础巩固",
    "拓展提升",
    "总复习",
    "北师大版",
    "数学",
    "一年级上册",
    "一年级下册",
    "二年级上册",
    "二年级下册",
    "三年级上册",
    "三年级下册",
    "四年级上册",
    "四年级下册",
    "五年级上册",
    "五年级下册",
    "六年级上册",
    "六年级下册",
    "一共",
    "还剩",
    "多少",
}

_GENERIC_BIGRAMS: Set[str] = {
    "练一",
    "一练",
    "填一",
    "一填",
    "算一",
    "一算",
    "比一",
    "一比",
    "画一",
    "一画",
    "说一",
    "一说",
    "做一",
    "一做",
    "圈一",
    "一圈",
    "连一",
    "一连",
    "写一",
    "一写",
    "想一",
    "一想",
    "看一",
    "一看",
    "数一",
    "一数",
    "分一",
    "一分",
    "解决",
    "问题",
    "计算",
    "下面",
    "各题",
    "多少",
    "一共",
}

_FULLWIDTH_TRANS = str.maketrans(
    {
        "０": "0",
        "１": "1",
        "２": "2",
        "３": "3",
        "４": "4",
        "５": "5",
        "６": "6",
        "７": "7",
        "８": "8",
        "９": "9",
        "＋": "+",
        "－": "-",
        "−": "-",
        "×": "*",
        "✕": "*",
        "÷": "/",
        "＝": "=",
        "＞": ">",
        "＜": "<",
        "（": "(",
        "）": ")",
        "．": ".",
        "，": ",",
        "：": ":",
        "；": ";",
        "◯": "○",
        "〇": "○",
        "□": "□",
        "■": "□",
        "？": "?",
        "！": "!",
    }
)

_LEADING_QNUM_STRIP_RE = re.compile(
    r"^(?:第\s*\d+\s*题|\(?\d+\)?\s*[.、．)）]|[①②③④⑤⑥⑦⑧⑨⑩⑪⑫])\s*"
)
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_NUMBER_TOKEN_RE = re.compile(r"\d+(?:\.\d+)?")
_MATH_EXPR_TOKEN_RE = re.compile(
    r"(?:\d+(?:\.\d+)?|□)\s*[+\-*/=<>○]\s*(?:\d+(?:\.\d+)?|□)"
)
_QUESTION_START_RE = re.compile(
    r"^\s*(?:第\s*([1-9]\d?)\s*题|([1-9]\d?)\s*[.、．)）])"
)
_VISUAL_DIAGRAM_HINT_RE = re.compile(
    r"看图|下图|如图|图中|连一连|涂一涂|画一画|折一折|剪一剪|阴影|圈一圈|摆一摆"
)


def normalize_ocr_text(text: str) -> str:
    """
    Canonicalizes OCR text lines for cross-engine (Apple Vision PDF index vs RapidOCR photo)
    robust matching: full-width -> half-width, strips whitespace and decorative punctuation.
    """
    if not text:
        return ""
    s = str(text).translate(_FULLWIDTH_TRANS).lower()
    s = re.sub(r"[\s,.:;!?。、“”\"'‘’~·—–_|\\]+", "", s)
    return s.strip()


def _strip_qnum_prefix(norm_text: str) -> str:
    return _LEADING_QNUM_STRIP_RE.sub("", norm_text).strip()


def is_distinctive_ocr_line(text: str) -> bool:
    """
    Returns True iff an OCR line carries page-distinctive information (concrete numbers,
    math expressions, or non-generic content >= 3 chars) rather than generic textbook headings
    like `练一练`, `填一填`, or bare page numbers.
    """
    norm = normalize_ocr_text(text)
    if len(norm) < 2:
        return False
    # Bare 1-3 digit page numbers / indices are non-distinctive
    if re.fullmatch(r"\d{1,3}", norm):
        return False
    core = _strip_qnum_prefix(norm)
    if not core:
        return False
    if core in _GENERIC_TEXTBOOK_LINES or norm in _GENERIC_TEXTBOOK_LINES:
        return False
    # Math expressions or concrete numbers paired with operators/context are highly distinctive
    if _MATH_EXPR_TOKEN_RE.search(core):
        return True
    cjk_chars = _CJK_RE.findall(core)
    if len(core) < 3:
        return False
    # Strip trailing generic imperatives if the entire string is just a concatenation of generics
    reduced = core
    for g in ("圈一圈", "填一填", "说一说", "算一算", "比一比", "画一画", "练一练", "连一连", "做一做"):
        reduced = reduced.replace(g, "")
    if not reduced or len(reduced) < 2:
        return False
    if len(cjk_chars) >= 2 or _NUMBER_TOKEN_RE.search(core):
        return True
    return len(core) >= 4


def extract_ocr_features(text: str) -> Tuple[Set[str], Set[str]]:
    """
    Extracts `(bigrams_and_tokens, number_set)` from an OCR line for fast inverted indexing
    and precision similarity scoring.
    """
    norm = normalize_ocr_text(text)
    if not norm:
        return set(), set()

    feats: Set[str] = set()
    # Character bigrams over Chinese / alphanumeric / math symbols
    core = _strip_qnum_prefix(norm) or norm
    if len(core) >= 2:
        for i in range(len(core) - 1):
            bg = core[i : i + 2]
            if bg not in _GENERIC_BIGRAMS:
                feats.add(bg)

    # Explicit math expression tokens (e.g. `7○3`, `2>□`, `306/3`)
    for m in _MATH_EXPR_TOKEN_RE.finditer(core):
        feats.add("E:" + re.sub(r"\s+", "", m.group(0)))

    nums = set(_NUMBER_TOKEN_RE.findall(core))
    for num in nums:
        # Multi-digit or decimal numbers are strong discriminators
        if "." in num or len(num) >= 2:
            feats.add("N:" + num)

    return feats, nums


def _bbox_from_any(
    raw_box: Any,
    img_width: Optional[int] = None,
    img_height: Optional[int] = None,
) -> Optional[List[float]]:
    """
    Converts either a 4-point polygon `[[x0,y0],[x1,y1],[x2,y2],[x3,y3]]` (RapidOCR native output)
    or a 4-element `[x1, y1, x2, y2]` box (pixel, 0..1000, or normalized 0..1) into
    clamped `[x1, y1, x2, y2]` in `[0.0, 1.0]`.
    """
    if raw_box is None:
        return None

    # Support numpy arrays or nested lists/tuples
    if hasattr(raw_box, "tolist"):
        raw_box = raw_box.tolist()
    if not isinstance(raw_box, (list, tuple)) or len(raw_box) != 4:
        return None

    # Case A: 4-point polygon [[x0,y0], [x1,y1], [x2,y2], [x3,y3]]
    if isinstance(raw_box[0], (list, tuple)):
        xs: List[float] = []
        ys: List[float] = []
        for pt in raw_box:
            if not isinstance(pt, (list, tuple)) or len(pt) < 2:
                return None
            try:
                xv, yv = float(pt[0]), float(pt[1])
            except (TypeError, ValueError):
                return None
            if not (math.isfinite(xv) and math.isfinite(yv)):
                return None
            xs.append(xv)
            ys.append(yv)
        x1, y1, x2, y2 = min(xs), min(ys), max(xs), max(ys)
    else:
        # Case B: Flat [x1, y1, x2, y2]
        try:
            x1, y1, x2, y2 = (float(v) for v in raw_box)
        except (TypeError, ValueError):
            return None
        if not all(math.isfinite(v) for v in (x1, y1, x2, y2)):
            return None

    max_v = max(abs(x1), abs(y1), abs(x2), abs(y2))
    if max_v > 1.05:
        if img_width and img_height and img_width > 1 and img_height > 1:
            x1 /= float(img_width)
            x2 /= float(img_width)
            y1 /= float(img_height)
            y2 /= float(img_height)
        else:
            # Fallback to 0..1000 coordinate grid when image dimensions are unknown
            x1 /= 1000.0
            y1 /= 1000.0
            x2 /= 1000.0
            y2 /= 1000.0

    x1 = max(0.0, min(1.0, x1))
    y1 = max(0.0, min(1.0, y1))
    x2 = max(0.0, min(1.0, x2))
    y2 = max(0.0, min(1.0, y2))
    if x2 <= x1 or y2 <= y1:
        return None
    return [round(x1, 4), round(y1, 4), round(x2, 4), round(y2, 4)]


def _extract_poly_4pts(box_raw: Any) -> Optional[List[List[float]]]:
    """Extracts a clean 4-corner polygon `[[x0,y0], [x1,y1], [x2,y2], [x3,y3]]` if present."""
    if not isinstance(box_raw, (list, tuple)) or len(box_raw) != 4:
        return None
    if not all(isinstance(pt, (list, tuple)) and len(pt) >= 2 for pt in box_raw):
        return None
    pts: List[List[float]] = []
    for pt in box_raw:
        try:
            x = float(pt[0])
            y = float(pt[1])
        except (TypeError, ValueError):
            return None
        if not (math.isfinite(x) and math.isfinite(y)):
            return None
        pts.append([round(x, 2), round(y, 2)])
    return pts


def _order_poly_4pts(pts: List[List[float]]) -> List[List[float]]:
    """Orders 4 polygon points consistently as `[TL, TR, BR, BL]`."""
    s_sorted = sorted(pts, key=lambda p: (p[0] + p[1], p[1]))
    tl = s_sorted[0]
    br = s_sorted[-1]
    rem = [p for p in pts if p is not tl and p is not br]
    if len(rem) < 2:
        # Handle degenerate duplicate corner fallback
        d_sorted = sorted(pts, key=lambda p: (p[1] - p[0], p[0]))
        return [tl, d_sorted[0], br, d_sorted[-1]]
    rem.sort(key=lambda p: (p[1] - p[0], -p[0]))
    tr = rem[0]
    bl = rem[1]
    return [tl, tr, br, bl]


def _percentile_sorted(sorted_vals: List[float], q: float) -> float:
    """Linear-interpolated percentile on a non-empty pre-sorted list (zero numpy dependency)."""
    n = len(sorted_vals)
    if n == 1:
        return sorted_vals[0]
    pos = (n - 1) * (q / 100.0)
    lo = int(math.floor(pos))
    hi = min(n - 1, lo + 1)
    frac = pos - lo
    return sorted_vals[lo] * (1.0 - frac) + sorted_vals[hi] * frac


def _weighted_median(pairs: List[Tuple[float, float]]) -> float:
    """Computes the weight-interpolated median of `(value, weight)` pairs."""
    if not pairs:
        return 0.0
    ordered = sorted(pairs, key=lambda t: t[0])
    total_w = sum(max(1e-6, w) for _, w in ordered)
    half_w = total_w * 0.5
    acc = 0.0
    for val, w in ordered:
        acc += max(1e-6, w)
        if acc >= half_w:
            return val
    return ordered[-1][0]


def estimate_ocr_perspective_fan(
    ocr_lines: Any,
    *,
    img_width: Optional[int] = None,
    img_height: Optional[int] = None,
) -> Optional[Dict[str, Any]]:
    """
    Closed-loop 3D keystone/perspective horizontal fan estimator using RapidOCR 4-point polygons
    (`<1ms`, pure Python, zero OpenCV/NumPy dependency).

    Filters strictly for slender reliable printed text lines (`line_w >= 36px`, `line_w / line_h >= 2.1`,
    eliminating 0-deg short 2-digit box noise like "47"/"86"), then fits a robust Theil-Sen linear
    fan `slope_h(y_norm) = a_h * y_norm + b_h` across normalized vertical position `y_norm in [0, 1]`.
    Gates on fit residuals (`MAD <= 1.8 deg` and `IQR_resid <= 3.0 deg`) rather than raw IQR so
    genuine 3D keystone convergence (e.g. top -5.3 deg -> bottom +0.5 deg) passes cleanly while
    chaotic/random line angles are still rejected.

    Returns `{"top_deg", "bot_deg", "mid_deg", "fan_deg", "line_count"}` when
    `max(|top_deg|, |bot_deg|, |mid_deg|) >= 1.4 deg` or `|top_deg - bot_deg| >= 1.6 deg`, else `None`.
    """
    if ocr_lines is None:
        return None
    if isinstance(ocr_lines, tuple) and len(ocr_lines) >= 1:
        raw_items = ocr_lines[0]
    else:
        raw_items = ocr_lines
    if not isinstance(raw_items, (list, tuple)) or not raw_items:
        return None

    # Pass 1: Extract valid slender line geometries
    raw_samples: List[Tuple[Optional[float], float, float, float, float]] = []
    max_pixel_y = 0.0
    inferred_h: Optional[float] = float(img_height) if (img_height and img_height > 0) else None

    for item in raw_items:
        poly: Optional[List[List[float]]] = None
        w_ref = img_width
        h_ref = img_height
        norm_y_from_b: Optional[float] = None

        if isinstance(item, dict):
            poly = _extract_poly_4pts(item.get("poly"))
            if poly is None:
                poly = _extract_poly_4pts(item.get("b"))
            sz = item.get("poly_img_size")
            if isinstance(sz, (list, tuple)) and len(sz) == 2:
                try:
                    w_ref = int(sz[0])
                    h_ref = int(sz[1])
                    if h_ref > 0:
                        inferred_h = float(h_ref)
                except (TypeError, ValueError):
                    pass
            bb = item.get("b")
            if isinstance(bb, (list, tuple)) and len(bb) == 4:
                try:
                    by1, by2 = float(bb[1]), float(bb[3])
                    if 0.0 <= by1 < by2 <= 1.05:
                        norm_y_from_b = max(0.0, min(1.0, 0.5 * (by1 + by2)))
                except (TypeError, ValueError):
                    pass
        elif isinstance(item, (list, tuple)) and len(item) >= 2:
            poly = _extract_poly_4pts(item[0])

        if poly is None:
            continue

        # Rescale normalized [0..1] polygons into pixel aspect space if needed
        max_coord = max(max(abs(p[0]), abs(p[1])) for p in poly)
        if max_coord <= 1.05:
            sx = float(w_ref) if (w_ref and w_ref > 0) else 640.0
            sy = float(h_ref) if (h_ref and h_ref > 0) else sx
            pts = [[p[0] * sx, p[1] * sy] for p in poly]
            if inferred_h is None:
                inferred_h = sy
        else:
            pts = poly

        tl, tr, br, bl = _order_poly_4pts(pts)
        top_dx = tr[0] - tl[0]
        top_dy = tr[1] - tl[1]
        bot_dx = br[0] - bl[0]
        bot_dy = br[1] - bl[1]
        top_len = math.hypot(top_dx, top_dy)
        bot_len = math.hypot(bot_dx, bot_dy)
        left_h = math.hypot(bl[0] - tl[0], bl[1] - tl[1])
        right_h = math.hypot(br[0] - tr[0], br[1] - tr[1])
        line_h = max(1.0, 0.5 * (left_h + right_h))
        line_w = 0.5 * (top_len + bot_len)

        y_center_px = 0.25 * (tl[1] + tr[1] + br[1] + bl[1])
        max_pixel_y = max(max_pixel_y, tl[1], tr[1], br[1], bl[1])

        # Strictly filter out short numeric/token boxes (e.g. "47", "86", "1") whose 0-deg boxes add noise
        if top_dx <= 20.0 or bot_dx <= 20.0 or line_w < 36.0:
            continue
        if (line_w / line_h) < 2.1:
            continue

        ang_top = math.degrees(math.atan2(top_dy, top_dx))
        ang_bot = math.degrees(math.atan2(bot_dy, bot_dx))
        if abs(ang_top - ang_bot) > 8.0:
            continue
        ang = 0.5 * (ang_top + ang_bot)
        if abs(ang) > 22.0:
            continue

        slope = math.tan(math.radians(ang))
        raw_samples.append((norm_y_from_b, y_center_px, slope, ang, line_w))

    if len(raw_samples) < 4:
        return None

    h_denom = inferred_h if (inferred_h and inferred_h > 0.0) else max(max_pixel_y * 1.05, 1.0)
    # Build normalized samples: `(y_norm in [0, 1], slope, ang_deg, weight)`
    samples: List[Tuple[float, float, float, float]] = []
    for norm_y_b, y_px, slope, ang, line_w in raw_samples:
        y_n = norm_y_b if norm_y_b is not None else max(0.0, min(1.0, y_px / h_denom))
        samples.append((y_n, slope, ang, line_w))

    ys = [s[0] for s in samples]
    y_span = max(ys) - min(ys)

    a_h = 0.0
    b_h = _weighted_median([(s[1], s[3]) for s in samples])

    if y_span >= 0.14:
        pair_slopes: List[float] = []
        n_s = len(samples)
        for i in range(n_s):
            yi, si, _, _ = samples[i]
            for j in range(i + 1, n_s):
                yj, sj, _, _ = samples[j]
                dy_n = yj - yi
                if abs(dy_n) >= 0.08:
                    pair_slopes.append((sj - si) / dy_n)

        if len(pair_slopes) >= 3:
            pair_slopes.sort()
            a_cand = _percentile_sorted(pair_slopes, 50.0)
            intercepts = sorted(si - a_cand * yi for yi, si, _, _ in samples)
            b_cand = _percentile_sorted(intercepts, 50.0)

            # Clamp extreme extrapolation so `|bot_deg - top_deg| <= 12.0 deg`
            top_d_chk = math.degrees(math.atan(b_cand))
            bot_d_chk = math.degrees(math.atan(a_cand + b_cand))
            if abs(bot_d_chk - top_d_chk) > 12.0:
                scale_clamp = 12.0 / max(1e-6, abs(bot_d_chk - top_d_chk))
                a_cand *= scale_clamp
                intercepts = sorted(si - a_cand * yi for yi, si, _, _ in samples)
                b_cand = _percentile_sorted(intercepts, 50.0)

            a_h = a_cand
            b_h = b_cand

    # Residual consistency gate relative to fitted linear fan `slope_h(y) = a_h * y + b_h`
    resids: List[float] = []
    abs_resids: List[float] = []
    for yi, _si, ang_i, _wi in samples:
        pred_ang = math.degrees(math.atan(a_h * yi + b_h))
        r = ang_i - pred_ang
        resids.append(r)
        abs_resids.append(abs(r))

    resids.sort()
    abs_resids.sort()
    mad = _percentile_sorted(abs_resids, 50.0)
    iqr_resid = _percentile_sorted(resids, 75.0) - _percentile_sorted(resids, 25.0)
    if mad > 1.8 or iqr_resid > 3.0:
        return None

    top_deg = round(math.degrees(math.atan(b_h)), 2)
    bot_deg = round(math.degrees(math.atan(a_h + b_h)), 2)
    mid_deg = round(math.degrees(math.atan(0.5 * a_h + b_h)), 2)
    fan_deg = round(bot_deg - top_deg, 2)

    if max(abs(top_deg), abs(bot_deg), abs(mid_deg)) >= 1.4 or abs(fan_deg) >= 1.6:
        return {
            "top_deg": top_deg,
            "bot_deg": bot_deg,
            "mid_deg": mid_deg,
            "fan_deg": fan_deg,
            "line_count": len(samples),
        }
    return None


def estimate_ocr_text_skew_angle(
    ocr_lines: Any,
    *,
    img_width: Optional[int] = None,
    img_height: Optional[int] = None,
) -> Optional[float]:
    """
    Backward-compatible scalar wrapper around `estimate_ocr_perspective_fan`:
    Returns the midpoint horizontal tilt angle (`mid_deg`, in degrees) iff `1.5 <= |mid_deg| <= 22.0`;
    otherwise `None`.
    """
    fan = estimate_ocr_perspective_fan(ocr_lines, img_width=img_width, img_height=img_height)
    if fan is None:
        return None
    mid_deg = float(fan["mid_deg"])
    if 1.5 <= abs(mid_deg) <= 22.0:
        return round(mid_deg, 2)
    return None


_TOP_TOOLBAR_STRONG_KEYWORDS: Tuple[str, ...] = (
    "增强文本",
    "高清化",
    "去手写字",
    "纠偏矫正",
    "批量应用滤镜",
    "识别文字",
    "编辑图中文字",
    "提取文字",
    "文字识别",
    "扫描增强",
    "图片转",
    "转为word",
    "wps",
    "pdf",
)

_TOP_TOOLBAR_GENERIC_KEYWORDS: Tuple[str, ...] = (
    "菜单",
    "视图",
    "工具",
    "审阅",
    "注释",
    "保护",
    "转换",
    "页面",
    "编辑",
    "文件",
    "打印",
    "滤镜",
)

_BOTTOM_STATUSBAR_KEYWORDS: Tuple[str, ...] = (
    "本地备份",
    "适应宽度",
    "适应页面",
    "护眼模式",
    "自动保存",
    "缩放",
    "单页",
    "双页",
)


def detect_screen_toolbar_crop_bounds(
    ocr_lines: List[Dict[str, Any]],
    img_h: Optional[int] = None,
    problem_boxes: Optional[List[Dict[str, Any]]] = None,
) -> Optional[Dict[str, float]]:
    """
    Detects residual desktop/screen reader UI strips (e.g. WPS PDF top toolbar
    `增强文本 / 高清化 / 去手写字 / 纠偏矫正 / 识别文字` and bottom status bar `本地备份开`)
    strictly outside detected problem regions, returning safe normalized crop bounds
    `{"trim_top": float, "trim_bottom": float}` for Stage 2.5 trimming, or `None`.
    """
    if not ocr_lines or not isinstance(ocr_lines, list):
        return None

    min_prob_y1 = 1.0
    max_prob_y2 = 0.0
    has_probs = False
    if isinstance(problem_boxes, list):
        for prob in problem_boxes:
            if not isinstance(prob, dict):
                continue
            bb = prob.get("bbox")
            if isinstance(bb, (list, tuple)) and len(bb) == 4:
                try:
                    py1 = float(bb[1])
                    py2 = float(bb[3])
                except (TypeError, ValueError):
                    continue
                if math.isfinite(py1) and math.isfinite(py2) and py2 > py1:
                    min_prob_y1 = min(min_prob_y1, max(0.0, min(1.0, py1)))
                    max_prob_y2 = max(max_prob_y2, max(0.0, min(1.0, py2)))
                    has_probs = True

    strong_top_y2: List[float] = []
    generic_top_y2: List[float] = []
    bottom_y1: List[float] = []

    for ln in ocr_lines:
        if not isinstance(ln, dict):
            continue
        txt = str(ln.get("t") or "").strip()
        bb = ln.get("b")
        if not txt or not isinstance(bb, (list, tuple)) or len(bb) != 4:
            continue
        try:
            y1 = float(bb[1])
            y2 = float(bb[3])
        except (TypeError, ValueError):
            continue
        if not (math.isfinite(y1) and math.isfinite(y2)) or y2 <= y1:
            continue
        if max(y1, y2) > 1.05 and img_h and img_h > 0:
            y1 /= float(img_h)
            y2 /= float(img_h)
        y1 = max(0.0, min(1.0, y1))
        y2 = max(0.0, min(1.0, y2))

        compact = re.sub(r"\s+", "", txt).lower()
        if not compact:
            continue

        # Top toolbar band (y2 <= 0.24 and strictly above all detected problem boxes)
        if y2 <= 0.24 and (not has_probs or y2 < min_prob_y1 - 0.005):
            if any(kw in compact for kw in _TOP_TOOLBAR_STRONG_KEYWORDS):
                strong_top_y2.append(y2)
            elif any(kw == compact or (len(compact) <= 8 and kw in compact) for kw in _TOP_TOOLBAR_GENERIC_KEYWORDS):
                generic_top_y2.append(y2)

        # Bottom status bar band (y1 >= 0.88 and strictly below all detected problem boxes)
        if y1 >= 0.88 and (not has_probs or y1 > max_prob_y2 + 0.005):
            if any(kw in compact for kw in _BOTTOM_STATUSBAR_KEYWORDS):
                bottom_y1.append(y1)

    trim_top = 0.0
    if strong_top_y2 or len(generic_top_y2) >= 2:
        max_tb_y2 = max(strong_top_y2 + generic_top_y2)
        cand_top = max_tb_y2 + 0.012
        if has_probs:
            cand_top = min(cand_top, max(0.0, min_prob_y1 - 0.025))
        if cand_top >= 0.03:
            trim_top = min(0.40, cand_top)

    trim_bottom = 1.0
    if bottom_y1:
        min_sb_y1 = min(bottom_y1)
        cand_bot = min_sb_y1 - 0.010
        if has_probs:
            cand_bot = max(cand_bot, min(1.0, max_prob_y2 + 0.025))
        if cand_bot <= 0.97:
            trim_bottom = max(0.60, cand_bot)

    if (trim_top >= 0.03 or trim_bottom <= 0.97) and (trim_bottom - trim_top) >= 0.30:
        return {
            "trim_top": round(trim_top, 4),
            "trim_bottom": round(trim_bottom, 4),
        }
    return None


def normalize_rapidocr_output(
    raw_output: Any,
    img_width: Optional[int] = None,
    img_height: Optional[int] = None,
    *,
    min_conf: float = 0.45,
) -> List[Dict[str, Any]]:
    """
    Normalizes RapidOCR return values (`(result, elapse)`, list of `[polygon, text, score]`,
    or pre-normalized list of `{"t": ..., "b": [...]}`) into sorted `[{"t", "b", "c", "poly"?}]`
    with `[0.0, 1.0]` bounding boxes and preserved 4-point polygons for closed-loop tilt estimation.
    """
    if raw_output is None:
        return []

    # RapidOCR returns `(result, elapse)` tuple
    if isinstance(raw_output, tuple) and len(raw_output) >= 1:
        raw_list = raw_output[0]
    else:
        raw_list = raw_output

    if not raw_list or not isinstance(raw_list, (list, tuple)):
        return []

    lines: List[Dict[str, Any]] = []
    for item in raw_list:
        text_raw = ""
        box_raw: Any = None
        poly_raw: Any = None
        conf = 1.0

        if isinstance(item, dict):
            text_raw = str(item.get("t") or item.get("text") or "").strip()
            box_raw = item.get("b") if item.get("b") is not None else item.get("bbox")
            poly_raw = item.get("poly") if item.get("poly") is not None else box_raw
            try:
                conf = float(item.get("c", item.get("score", item.get("conf", 1.0))))
            except (TypeError, ValueError):
                conf = 1.0
        elif isinstance(item, (list, tuple)) and len(item) >= 2:
            box_raw = item[0]
            poly_raw = item[0]
            if isinstance(item[1], (list, tuple)) and len(item[1]) >= 2:
                # PaddleOCR style `[box, (text, score)]`
                text_raw = str(item[1][0] or "").strip()
                try:
                    conf = float(item[1][1])
                except (TypeError, ValueError):
                    conf = 1.0
            else:
                text_raw = str(item[1] or "").strip()
                if len(item) >= 3:
                    try:
                        conf = float(item[2])
                    except (TypeError, ValueError):
                        conf = 1.0
        else:
            continue

        if not text_raw or conf < min_conf:
            continue
        norm_box = _bbox_from_any(box_raw, img_width=img_width, img_height=img_height)
        if norm_box is None:
            continue
        rec: Dict[str, Any] = {"t": text_raw, "b": norm_box, "c": round(conf, 3)}
        poly_pts = _extract_poly_4pts(poly_raw)
        if poly_pts is not None:
            rec["poly"] = poly_pts
            if img_width and img_height and img_width > 0 and img_height > 0:
                rec["poly_img_size"] = [int(img_width), int(img_height)]
        lines.append(rec)

    # Sort in natural reading order (top-to-bottom bands, left-to-right within band)
    lines.sort(key=lambda ln: (round(((ln["b"][1] + ln["b"][3]) * 0.5) / 0.015), ln["b"][0]))
    return lines


def _line_match_similarity(
    photo_norm: str,
    photo_feats: Set[str],
    photo_nums: Set[str],
    pdf_norm: str,
    pdf_feats: Set[str],
    pdf_nums: Set[str],
) -> float:
    """
    Computes robust similarity in `[0.0, 1.0]` between a photo OCR line and a PDF index line.
    Enforces multi-digit / decimal non-conflict guards so `306÷3` never matches `508÷4`.
    """
    if not photo_norm or not pdf_norm:
        return 0.0

    # Hard conflict guard on multi-digit / decimal numbers
    p_multi = {n for n in photo_nums if "." in n or len(n) >= 2}
    q_multi = {n for n in pdf_nums if "." in n or len(n) >= 2}
    if p_multi and q_multi and not (p_multi & q_multi):
        return 0.0

    if photo_norm == pdf_norm:
        return 1.0

    p_core = _strip_qnum_prefix(photo_norm) or photo_norm
    q_core = _strip_qnum_prefix(pdf_norm) or pdf_norm
    if p_core == q_core and len(p_core) >= 2:
        return 0.96

    shorter_len = min(len(p_core), len(q_core))
    longer_len = max(len(p_core), len(q_core))
    if shorter_len >= 4 and (p_core in q_core or q_core in p_core):
        ratio = shorter_len / float(longer_len)
        return round(0.76 + 0.20 * ratio, 4)

    # Character-level bigram Dice similarity (robust against 1-2 OCR typos)
    p_bg = {p_core[i : i + 2] for i in range(len(p_core) - 1)} if len(p_core) >= 2 else set()
    q_bg = {q_core[i : i + 2] for i in range(len(q_core) - 1)} if len(q_core) >= 2 else set()
    if not p_bg or not q_bg:
        return 0.0

    overlap = len(p_bg & q_bg)
    if overlap == 0:
        return 0.0
    dice = (2.0 * overlap) / float(len(p_bg) + len(q_bg))
    containment = overlap / float(min(len(p_bg), len(q_bg)))

    feat_overlap = len(photo_feats & pdf_feats) if (photo_feats and pdf_feats) else 0
    num_bonus = 0.0
    if photo_nums and pdf_nums:
        num_j = len(photo_nums & pdf_nums) / float(len(photo_nums | pdf_nums))
        if num_j == 0.0 and len(photo_nums) >= 2 and len(pdf_nums) >= 2:
            # All digits disagree on a numeric line -> reject
            return 0.0
        num_bonus = 0.12 * num_j

    score = max(dice, 0.65 * containment + 0.35 * dice) + num_bonus
    if feat_overlap == 0 and score < 0.72:
        return 0.0
    return min(0.95, round(score, 4))


def fit_robust_affine_box_projection(
    anchor_pairs: List[Tuple[List[float], List[float], float]],
    *,
    min_scale: float = 0.45,
    max_scale: float = 2.2,
) -> Optional[Tuple[float, float, float, float, float]]:
    """
    Computes a robust median-slope affine coordinate transform `(sx, sy, tx, ty)` mapping
    PDF normalized coordinates `[px1, py1, px2, py2]` -> phone photo coordinates `[qx1, qy1, qx2, qy2]`:
      `q_x = sx * p_x + tx`
      `q_y = sy * p_y + ty`

    - Uses Theil-Sen median pairwise slope for `sy` whenever PDF vertical anchor span >= 0.20,
      otherwise translation-only alignment; clamps `sx, sy` to `[0.45, 2.2]`.
    - Returns `(sx, sy, tx, ty, median_y_err)` or `None` if `anchor_pairs` is empty.
    """
    if not anchor_pairs:
        return None

    py_pts: List[float] = []
    qy_pts: List[float] = []
    px_center_pts: List[float] = []
    qx_center_pts: List[float] = []
    px_all: List[float] = []
    qx_all: List[float] = []

    for pdf_b, photo_b, sim in anchor_pairs:
        pxc = 0.5 * (pdf_b[0] + pdf_b[2])
        pyc = 0.5 * (pdf_b[1] + pdf_b[3])
        qxc = 0.5 * (photo_b[0] + photo_b[2])
        qyc = 0.5 * (photo_b[1] + photo_b[3])
        py_pts.append(pyc)
        qy_pts.append(qyc)
        px_center_pts.append(pxc)
        qx_center_pts.append(qxc)
        px_all.append(pxc)
        qx_all.append(qxc)
        # High-similarity full-line matches give reliable left/right x edges for horizontal scaling
        if sim >= 0.78:
            px_all.append(pdf_b[0])
            qx_all.append(photo_b[0])
            px_all.append(pdf_b[2])
            qx_all.append(photo_b[2])

    # 1. Fit Y axis (sy, ty)
    y_span = (max(py_pts) - min(py_pts)) if len(py_pts) >= 2 else 0.0
    sy_estimated_from_span = False
    if y_span >= 0.20 and len(py_pts) >= 2:
        y_slopes: List[float] = []
        n_y = len(py_pts)
        for i in range(n_y):
            for j in range(i + 1, n_y):
                dp = py_pts[j] - py_pts[i]
                if abs(dp) >= 0.08:
                    sl = (qy_pts[j] - qy_pts[i]) / dp
                    if 0.30 <= sl <= 2.6:
                        y_slopes.append(sl)
        if y_slopes:
            sy = float(statistics.median(y_slopes))
            sy = max(min_scale, min(max_scale, sy))
            sy_estimated_from_span = True
        else:
            sy = 1.0
    else:
        sy = 1.0
    ty = float(statistics.median([qy - sy * py for py, qy in zip(py_pts, qy_pts)]))

    # 2. Fit X axis (sx, tx)
    x_span = (max(px_all) - min(px_all)) if len(px_all) >= 2 else 0.0
    if x_span >= 0.20 and len(px_all) >= 2:
        x_slopes: List[float] = []
        n_x = len(px_all)
        for i in range(n_x):
            for j in range(i + 1, n_x):
                dp = px_all[j] - px_all[i]
                if abs(dp) >= 0.10:
                    sl = (qx_all[j] - qx_all[i]) / dp
                    if 0.30 <= sl <= 2.6:
                        x_slopes.append(sl)
        if x_slopes:
            sx = float(statistics.median(x_slopes))
            sx = max(min_scale, min(max_scale, sx))
        else:
            sx = sy if sy_estimated_from_span else 1.0
    else:
        # When all anchors sit in one narrow column on a zoomed/margined photo, preserve aspect scale
        sx = sy if sy_estimated_from_span else 1.0

    # Aspect-ratio guard: when `sy` was reliably estimated from vertical span,
    # clamp `sx` to `[0.75 * sy, 1.35 * sy]` to prevent extreme horizontal distortion.
    if sy_estimated_from_span:
        sx = max(0.75 * sy, min(1.35 * sy, sx))
    sx = max(min_scale, min(max_scale, sx))
    tx = float(statistics.median([qx - sx * px for px, qx in zip(px_all, qx_all)]))

    y_errs = [abs((sy * py + ty) - qy) for py, qy in zip(py_pts, qy_pts)]
    med_y_err = float(statistics.median(y_errs)) if y_errs else 0.0
    return sx, sy, tx, ty, med_y_err


def group_ocr_lines_into_problem_boxes(
    ocr_lines: List[Dict[str, Any]],
    *,
    max_boxes: int = 12,
    min_questions: int = 3,
    min_cjk_chars: int = 35,
) -> Optional[List[Dict[str, Any]]]:
    """
    Tier 1B fast local splitter for clean printed multi-problem exam papers NOT in the textbook index.
    Returns normalized problem boxes ONLY when ALL strict quality gates pass:
      - >= 3 crisp consecutive question-number header lines (`1.`, `2.`, `3.`, ...) in left region
      - >= 35 total Chinese characters across the page
      - No large blank-gap / diagram-heavy page risk where OCR-only boxes could chop figures.
    Otherwise returns `None` to defer to Tier 2 Bailian Qwen-VL streaming vision model.
    """
    if not ocr_lines or len(ocr_lines) < min_questions:
        return None

    full_text = "".join(str(ln.get("t") or "") for ln in ocr_lines)
    total_cjk = len(_CJK_RE.findall(full_text))
    if total_cjk < min_cjk_chars:
        return None

    # Identify candidate question-header lines positioned in the left margin (`x1 <= 0.35`)
    sorted_lines = sorted(ocr_lines, key=lambda ln: (ln["b"][1], ln["b"][0]))
    q_starts: List[Tuple[int, int, Dict[str, Any]]] = []  # (line_idx, q_num, line)
    for idx, ln in enumerate(sorted_lines):
        txt = str(ln.get("t") or "").strip()
        box = ln["b"]
        if box[0] > 0.35:
            continue
        m = _QUESTION_START_RE.match(txt)
        if not m:
            continue
        num_str = m.group(1) or m.group(2)
        if not num_str:
            continue
        try:
            q_num = int(num_str)
        except ValueError:
            continue
        if q_num < 1 or q_num > 30:
            continue
        q_starts.append((idx, q_num, ln))

    if len(q_starts) < min_questions:
        return None

    # Extract the longest strictly consecutive sequence (`k, k+1, k+2, ...`) in top-to-bottom order
    best_seq: List[Tuple[int, int, Dict[str, Any]]] = []
    for i in range(len(q_starts)):
        cur_seq = [q_starts[i]]
        expected_num = q_starts[i][1] + 1
        prev_y = q_starts[i][2]["b"][1]
        for j in range(i + 1, len(q_starts)):
            cand = q_starts[j]
            if cand[1] == expected_num and cand[2]["b"][1] > prev_y + 0.035:
                cur_seq.append(cand)
                expected_num += 1
                prev_y = cand[2]["b"][1]
        if len(cur_seq) > len(best_seq):
            best_seq = cur_seq

    if len(best_seq) < min_questions:
        return None

    # Conservatively defer to Tier 2 vision model if ANY visual/diagram prompt appears on the page
    # (prevents OCR-only bounding boxes from slicing off illustrations, especially at the page bottom).
    visual_hint_hits = len(_VISUAL_DIAGRAM_HINT_RE.findall(full_text))
    if visual_hint_hits >= 1:
        return None
    page_min_x = min(ln["b"][0] for ln in sorted_lines)
    page_max_x = max(ln["b"][2] for ln in sorted_lines)
    page_span_x = max(0.30, page_max_x - page_min_x)

    boxes: List[Dict[str, Any]] = []
    for pos, (start_idx, q_num, header_ln) in enumerate(best_seq[:max_boxes]):
        next_start_y = (
            best_seq[pos + 1][2]["b"][1] if pos + 1 < len(best_seq) else 1.0
        )
        y_top = header_ln["b"][1]
        # Gather all OCR lines belonging vertically to this question
        member_lines = [
            ln
            for ln in sorted_lines
            if ln["b"][1] >= (y_top - 0.010) and ln["b"][1] < (next_start_y - 0.008)
        ]
        if not member_lines:
            member_lines = [header_ln]

        q_text = " ".join(str(ln["t"]).strip() for ln in member_lines).strip()
        q_cjk = len(_CJK_RE.findall(q_text))
        # Guard against picture-only questions with huge blank gap that OCR cannot bound
        member_max_y = max(ln["b"][3] for ln in member_lines)
        gap_below = (next_start_y - member_max_y) if pos + 1 < len(best_seq) else 0.0
        if gap_below > 0.42 and q_cjk < 10:
            return None

        bx1 = max(0.0, min(ln["b"][0] for ln in member_lines) - 0.02)
        bx2 = min(1.0, max(max(ln["b"][2] for ln in member_lines) + 0.03, bx1 + page_span_x * 0.72))
        by1 = max(0.0, y_top - 0.012)
        if pos + 1 < len(best_seq):
            by2 = min(1.0, max(member_max_y + 0.015, next_start_y - 0.008))
        else:
            by2 = min(0.98, member_max_y + 0.04)

        if (bx2 - bx1) < 0.22 or (by2 - by1) < 0.05:
            return None

        preview = re.sub(r"\s+", " ", q_text).strip()
        if len(preview) > 80:
            preview = preview[:80].strip()

        boxes.append(
            {
                "index": len(boxes) + 1,
                "label": f"第{q_num}题",
                "bbox": [round(bx1, 4), round(by1, 4), round(bx2, 4), round(by2, 4)],
                "stem_preview": preview,
            }
        )

    if len(boxes) < min_questions:
        return None
    return boxes


def _decode_b64_or_bytes(image_bytes_or_b64: Union[bytes, str]) -> Optional[bytes]:
    if isinstance(image_bytes_or_b64, (bytes, bytearray)):
        return bytes(image_bytes_or_b64) if len(image_bytes_or_b64) >= 16 else None
    if not isinstance(image_bytes_or_b64, str):
        return None
    raw = image_bytes_or_b64.strip()
    if not raw or raw.startswith(("http://", "https://")):
        return None
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1].strip()
    try:
        data = base64.b64decode(re.sub(r"\s+", "", raw), validate=False)
        return data if len(data) >= 16 else None
    except Exception:
        return None


def _sniff_image_dimensions(img_bytes: bytes) -> Tuple[Optional[int], Optional[int]]:
    """Lightweight zero-dependency PNG/JPEG/BMP header dimension reader."""
    if len(img_bytes) >= 24 and img_bytes[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack(">II", img_bytes[16:24])
        return int(w), int(h)
    if len(img_bytes) >= 26 and img_bytes[:2] == b"BM":
        w, h = struct.unpack_from("<ii", img_bytes, 18)
        return abs(int(w)), abs(int(h))
    if len(img_bytes) >= 4 and img_bytes[:2] == b"\xff\xd8":
        i = 2
        n = len(img_bytes)
        while i + 9 < n:
            if img_bytes[i] != 0xFF:
                break
            while i < n and img_bytes[i] == 0xFF:
                i += 1
            if i >= n:
                break
            marker = img_bytes[i]
            i += 1
            if marker in (0xD8, 0xD9, 0x01) or (0xD0 <= marker <= 0xD7):
                continue
            if i + 2 > n:
                break
            seg_len = struct.unpack(">H", img_bytes[i : i + 2])[0]
            if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                if i + 7 <= n:
                    h, w = struct.unpack(">HH", img_bytes[i + 3 : i + 7])
                    return int(w), int(h)
                break
            if seg_len < 2:
                break
            i += seg_len
    return None, None


def _prepare_image_for_ocr(
    img_bytes: bytes,
    max_dim: int = 640,
) -> Tuple[Any, Optional[int], Optional[int]]:
    """
    Resizes photo bytes down to `max_dim` (default 640px) for fast RapidOCR inference (~0.8s).
    Tries Pillow -> OpenCV -> macOS `sips` -> raw bytes fallback, returning `(payload, width, height)`.
    """
    # 1) Pillow (fast in-memory with EXIF orientation normalization)
    try:
        from PIL import Image, ImageOps  # type: ignore
        import numpy as np  # type: ignore

        with Image.open(io.BytesIO(img_bytes)) as raw_im:
            im = ImageOps.exif_transpose(raw_im)
            rgb = im.convert("RGB")
            w, h = rgb.size
            if max(w, h) > max_dim:
                scale = float(max_dim) / float(max(w, h))
                nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
                resample = getattr(getattr(Image, "Resampling", Image), "BILINEAR", Image.BICUBIC)
                rgb = rgb.resize((nw, nh), resample)
                w, h = nw, nh
            arr = np.asarray(rgb)
            return arr, w, h
    except Exception:
        pass

    # 2) OpenCV (bundled with rapidocr_onnxruntime on Linux servers)
    try:
        import cv2  # type: ignore
        import numpy as np  # type: ignore

        buf = np.frombuffer(img_bytes, dtype=np.uint8)
        mat = cv2.imdecode(buf, cv2.IMREAD_COLOR)
        if mat is not None and mat.size > 0:
            h, w = mat.shape[:2]
            if max(w, h) > max_dim:
                scale = float(max_dim) / float(max(w, h))
                nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
                mat = cv2.resize(mat, (nw, nh), interpolation=cv2.INTER_AREA)
                w, h = nw, nh
            return mat, int(w), int(h)
    except Exception:
        pass

    # 3) macOS `sips` resize when image exceeds `max_dim`
    w0, h0 = _sniff_image_dimensions(img_bytes)
    if w0 and h0 and max(w0, h0) > max_dim:
        sips_bin = shutil.which("sips") or ("/usr/bin/sips" if os.path.exists("/usr/bin/sips") else None)
        if sips_bin:
            try:
                with tempfile.TemporaryDirectory(prefix="popbook_ocr_") as td:
                    in_p = os.path.join(td, "in.img")
                    out_p = os.path.join(td, "out.jpg")
                    with open(in_p, "wb") as f:
                        f.write(img_bytes)
                    subprocess.run(
                        [sips_bin, "-Z", str(max_dim), "-s", "format", "jpeg", "-s", "formatOptions", "85", in_p, "--out", out_p],
                        capture_output=True,
                        timeout=3.0,
                        check=True,
                    )
                    with open(out_p, "rb") as rf:
                        resized = rf.read()
                    rw, rh = _sniff_image_dimensions(resized)
                    return resized, rw, rh
            except Exception:
                pass

    return img_bytes, w0, h0


def _format_page_label(page_rec: Dict[str, Any]) -> Optional[str]:
    explicit = str(page_rec.get("page_label") or "").strip()
    if explicit:
        return explicit
    grade_val = page_rec.get("grade")
    semester = str(page_rec.get("semester") or "").strip()
    lesson = str(page_rec.get("lesson_title") or "").strip()
    pp = page_rec.get("print_page")
    if pp is None:
        return None
    grade_cn = {1: "一", 2: "二", 3: "三", 4: "四", 5: "五", 6: "六"}
    if isinstance(grade_val, int):
        grade_str = f"{grade_cn.get(grade_val, str(grade_val))}年级"
    else:
        g_s = str(grade_val or "").strip()
        if g_s.isdigit():
            gi = int(g_s)
            grade_str = f"{grade_cn.get(gi, g_s)}年级"
        else:
            grade_str = g_s
    prefix = f"北师大版 {grade_str}{semester} P{pp}".strip()
    if lesson:
        return f"{prefix}《{lesson}》"
    return prefix


class LocalOCRPageDetector:
    """
    Tier 1 Local RapidOCR Textbook Page Matcher + Fast Printed-Paper Splitter.
    Thread-safe, lazily initialized, mtime hot-reloaded, and gracefully degrades when
    `rapidocr_onnxruntime` or `data/textbook_page_index.json` is not present.
    """

    def __init__(
        self,
        project_root: Optional[Path] = None,
        index_path: Optional[Path] = None,
        ocr_engine: Optional[Callable[..., Any]] = None,
        max_dim: int = 640,
    ) -> None:
        self.project_root = project_root or Path(__file__).resolve().parent.parent
        self.index_path = index_path or (self.project_root / "data" / "textbook_page_index.json")
        self.max_dim = max_dim
        self._lock = threading.RLock()

        # Optional injected mock OCR engine for tests, or lazily loaded RapidOCR
        self._ocr_engine: Optional[Callable[..., Any]] = ocr_engine
        self._ocr_init_attempted: bool = ocr_engine is not None
        self._ocr_init_error: Optional[str] = None

        # Cached textbook index + inverted feature lookup (hot-reloaded on file mtime change)
        self._index_mtime: Optional[float] = None
        self._pages: List[Dict[str, Any]] = []
        self._inverted: Dict[str, List[int]] = {}
        self._idf: Dict[str, float] = {}

    def _ensure_ocr_engine(self) -> Optional[Callable[..., Any]]:
        if self._ocr_engine is not None:
            return self._ocr_engine
        with self._lock:
            if self._ocr_engine is not None:
                return self._ocr_engine
            if self._ocr_init_attempted:
                return None
            self._ocr_init_attempted = True
            try:
                from rapidocr_onnxruntime import RapidOCR  # type: ignore
            except Exception as exc:
                self._ocr_init_error = f"{type(exc).__name__}: {exc}"
                return None

            # Initialize with `use_cls=False` to skip ~25ms angle classification overhead
            # and cap ORT threads to avoid contention on 2-vCPU servers.
            for kwargs in (
                {"use_cls": False, "intra_op_num_threads": 2, "inter_op_num_threads": 1},
                {"use_cls": False},
                {"use_angle_cls": False},
                {},
            ):
                try:
                    self._ocr_engine = RapidOCR(**kwargs)
                    self._ocr_init_error = None
                    return self._ocr_engine
                except TypeError:
                    continue
                except Exception as exc:
                    self._ocr_init_error = f"{type(exc).__name__}: {exc}"
                    return None
            return None

    def is_available(self) -> bool:
        """Returns True iff RapidOCR (or an injected test OCR engine) is ready to run."""
        return self._ensure_ocr_engine() is not None

    def _parse_index_payload(self, raw_data: Any) -> List[Dict[str, Any]]:
        raw_pages: List[Dict[str, Any]] = []
        if isinstance(raw_data, list):
            raw_pages = [p for p in raw_data if isinstance(p, dict)]
        elif isinstance(raw_data, dict):
            if isinstance(raw_data.get("pages"), list):
                raw_pages = [p for p in raw_data["pages"] if isinstance(p, dict)]
            else:
                for val in raw_data.values():
                    if isinstance(val, dict) and (
                        "lines" in val or "ocr_lines" in val or "items" in val or "problems" in val
                    ):
                        raw_pages.append(val)

        parsed_pages: List[Dict[str, Any]] = []
        for rec in raw_pages:
            raw_lines = (
                rec.get("lines")
                or rec.get("ocr_lines")
                or rec.get("anchors")
                or rec.get("text_lines")
                or []
            )
            raw_items = rec.get("items") or rec.get("problems") or rec.get("boxes") or []
            if not isinstance(raw_lines, list) or not isinstance(raw_items, list):
                continue

            norm_lines: List[Dict[str, Any]] = []
            page_feats: Set[str] = set()
            for ln in raw_lines:
                if not isinstance(ln, dict):
                    continue
                txt = str(ln.get("t") or ln.get("text") or "").strip()
                bb = _bbox_from_any(ln.get("b") if ln.get("b") is not None else ln.get("bbox"))
                if not txt or bb is None:
                    continue
                norm_t = normalize_ocr_text(txt)
                if not norm_t:
                    continue
                feats, nums = extract_ocr_features(txt)
                distinctive = is_distinctive_ocr_line(txt)
                page_feats.update(feats)
                norm_lines.append(
                    {
                        "t": txt,
                        "b": bb,
                        "norm": norm_t,
                        "feats": feats,
                        "nums": nums,
                        "distinctive": distinctive,
                    }
                )

            norm_items: List[Dict[str, Any]] = []
            for it in raw_items:
                if not isinstance(it, dict):
                    continue
                bb = _bbox_from_any(it.get("bbox") if it.get("bbox") is not None else it.get("b"))
                if bb is None:
                    continue
                item_id = str(it.get("id") or it.get("canonical_item_id") or "").strip()
                label = str(it.get("label") or it.get("item_number") or "").strip()
                preview = str(
                    it.get("stem_preview") or it.get("stem") or it.get("title") or ""
                ).strip()
                if len(preview) > 80:
                    preview = preview[:80].strip()
                norm_items.append(
                    {
                        "id": item_id,
                        "bbox": bb,
                        "label": label,
                        "stem_preview": preview,
                    }
                )

            if not norm_lines or not norm_items:
                continue

            parsed_pages.append(
                {
                    "book_id": str(rec.get("book_id") or "").strip(),
                    "print_page": rec.get("print_page") if rec.get("print_page") is not None else rec.get("page"),
                    "grade": rec.get("grade"),
                    "semester": rec.get("semester"),
                    "lesson_title": rec.get("lesson_title"),
                    "page_label": _format_page_label(rec),
                    "lines": norm_lines,
                    "items": norm_items,
                    "all_feats": page_feats,
                }
            )

        return parsed_pages

    def _ensure_index_loaded(self) -> List[Dict[str, Any]]:
        """Loads and caches `data/textbook_page_index.json` with automatic mtime hot-reload."""
        if not self.index_path.exists():
            with self._lock:
                self._pages = []
                self._inverted = {}
                self._idf = {}
                self._index_mtime = None
            return []

        try:
            cur_mtime = self.index_path.stat().st_mtime
        except OSError:
            return self._pages

        with self._lock:
            if self._index_mtime is not None and cur_mtime == self._index_mtime:
                return self._pages
            try:
                raw_text = self.index_path.read_text(encoding="utf-8")
                raw_data = json.loads(raw_text)
            except Exception:
                return self._pages

            pages = self._parse_index_payload(raw_data)
            inv: Dict[str, List[int]] = {}
            for p_idx, pg in enumerate(pages):
                for feat in pg["all_feats"]:
                    inv.setdefault(feat, []).append(p_idx)

            n_pages = max(1, len(pages))
            idf: Dict[str, float] = {
                feat: math.log((n_pages + 1.0) / (len(p_list) + 1.0)) + 1.0
                for feat, p_list in inv.items()
            }
            for pg in pages:
                pg["total_idf"] = sum(idf.get(f, 1.0) for f in pg["all_feats"]) or 1.0

            self._pages = pages
            self._inverted = inv
            self._idf = idf
            self._index_mtime = cur_mtime
            return self._pages

    def run_ocr(self, image_bytes_or_b64: Union[bytes, str]) -> List[Dict[str, Any]]:
        """Resizes input image to `max_dim` (640px) and runs RapidOCR, returning normalized `[0..1]` lines."""
        engine = self._ensure_ocr_engine()
        if engine is None:
            return []
        img_bytes = _decode_b64_or_bytes(image_bytes_or_b64)
        if not img_bytes:
            return []

        ocr_input, img_w, img_h = _prepare_image_for_ocr(img_bytes, max_dim=self.max_dim)
        try:
            raw_out = engine(ocr_input)
        except Exception:
            return []
        return normalize_rapidocr_output(raw_out, img_width=img_w, img_height=img_h)

    def _score_candidate_page(
        self,
        photo_lines_info: List[Dict[str, Any]],
        photo_total_idf: float,
        page_rec: Dict[str, Any],
    ) -> Optional[Dict[str, Any]]:
        """
        Performs strict 1-to-1 anchor line alignment between photo OCR lines and a candidate
        textbook page, computes page score, and returns detailed match stats.
        """
        pdf_lines = page_rec["lines"]
        if not pdf_lines or not photo_lines_info:
            return None

        # Compute all valid (photo_idx, pdf_idx) similarity pairs
        pair_candidates: List[Tuple[float, float, int, int]] = []
        for p_idx, p_ln in enumerate(photo_lines_info):
            py_c = 0.5 * (p_ln["b"][1] + p_ln["b"][3])
            for q_idx, q_ln in enumerate(pdf_lines):
                sim = _line_match_similarity(
                    p_ln["norm"],
                    p_ln["feats"],
                    p_ln["nums"],
                    q_ln["norm"],
                    q_ln["feats"],
                    q_ln["nums"],
                )
                if sim >= 0.56:
                    qy_c = 0.5 * (q_ln["b"][1] + q_ln["b"][3])
                    # Tie-break identical repeated lines by closer relative vertical position
                    y_prox = 1.0 - abs(py_c - qy_c)
                    pair_candidates.append((sim, y_prox, p_idx, q_idx))

        if not pair_candidates:
            return None

        pair_candidates.sort(key=lambda t: (-t[0], -t[1], t[2], t[3]))
        used_p: Set[int] = set()
        used_q: Set[int] = set()
        matched_anchors: List[Tuple[Dict[str, Any], Dict[str, Any], float]] = []
        distinct_norms: Set[str] = set()
        distinctive_norms: Set[str] = set()
        matched_feats: Set[str] = set()

        for sim, _y_prox, p_idx, q_idx in pair_candidates:
            if p_idx in used_p or q_idx in used_q:
                continue
            used_p.add(p_idx)
            used_q.add(q_idx)
            p_ln = photo_lines_info[p_idx]
            q_ln = pdf_lines[q_idx]
            matched_anchors.append((q_ln, p_ln, sim))

            core_key = _strip_qnum_prefix(q_ln["norm"]) or q_ln["norm"]
            if len(core_key) >= 2 and not re.fullmatch(r"\d{1,3}", core_key):
                distinct_norms.add(core_key)
                if q_ln["distinctive"] and p_ln["distinctive"]:
                    distinctive_norms.add(core_key)
            matched_feats.update(p_ln["feats"] & q_ln["feats"])
            if sim >= 0.90:
                matched_feats.update(q_ln["feats"])

        n_distinct = len(distinct_norms)
        n_distinctive = len(distinctive_norms)
        if n_distinctive < 1:
            return None

        # Compute IDF-weighted page score normalized to [0, 1]
        matched_idf = sum(self._idf.get(f, 1.0) for f in matched_feats)
        pdf_cov = min(1.0, matched_idf / max(1.0, page_rec["total_idf"]))
        photo_cov = min(1.0, matched_idf / max(1.0, photo_total_idf))
        mean_sim = sum(t[2] for t in matched_anchors) / max(1, len(matched_anchors))
        anchor_strength = min(1.0, (n_distinctive * 0.30 + max(0, n_distinct - n_distinctive) * 0.10))

        # Strong score blends IDF feature coverage, photo precision, and distinctive anchor count
        page_score = (
            0.42 * max(pdf_cov, 0.55 * photo_cov + 0.45 * pdf_cov)
            + 0.28 * photo_cov
            + 0.20 * anchor_strength
            + 0.10 * mean_sim
        )
        page_score = min(1.0, round(page_score, 4))

        return {
            "page_rec": page_rec,
            "score": page_score,
            "matched_anchors": matched_anchors,
            "n_distinct": n_distinct,
            "n_distinctive": n_distinctive,
            "matched_idf": matched_idf,
            "matched_feat_count": len(matched_feats),
        }

    def match_textbook_page(
        self,
        ocr_lines: List[Dict[str, Any]],
        question_bank: Optional[QuestionBankStore] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Tier 1A: Matches normalized photo OCR lines against `data/textbook_page_index.json`,
        enforces strict anti-false-match gates + margin >= 0.12, fits robust affine transform,
        projects pre-indexed item boxes into photo coordinates, and links `question_bank.get_by_id`.
        """
        pages = self._ensure_index_loaded()
        if not pages or not ocr_lines:
            return None

        photo_lines_info: List[Dict[str, Any]] = []
        photo_all_feats: Set[str] = set()
        for ln in ocr_lines:
            txt = str(ln.get("t") or "").strip()
            bb = ln.get("b")
            if not txt or not isinstance(bb, list) or len(bb) != 4:
                continue
            norm_t = normalize_ocr_text(txt)
            if not norm_t:
                continue
            feats, nums = extract_ocr_features(txt)
            photo_all_feats.update(feats)
            photo_lines_info.append(
                {
                    "t": txt,
                    "b": bb,
                    "norm": norm_t,
                    "feats": feats,
                    "nums": nums,
                    "distinctive": is_distinctive_ocr_line(txt),
                }
            )

        if not photo_lines_info or not photo_all_feats:
            return None

        # 1. Fast inverted-index candidate retrieval (Top-12 pages by IDF overlap)
        cand_idf_scores: Dict[int, float] = {}
        for feat in photo_all_feats:
            page_ids = self._inverted.get(feat)
            if not page_ids:
                continue
            w = self._idf.get(feat, 1.0)
            for p_idx in page_ids:
                cand_idf_scores[p_idx] = cand_idf_scores.get(p_idx, 0.0) + w

        if not cand_idf_scores:
            return None

        top_page_indices = sorted(
            cand_idf_scores.keys(),
            key=lambda idx: cand_idf_scores[idx],
            reverse=True,
        )[:12]

        photo_total_idf = sum(self._idf.get(f, 1.0) for f in photo_all_feats) or 1.0

        # 2. Exact anchor-line alignment & scoring across Top-12 candidates
        scored_candidates: List[Dict[str, Any]] = []
        for p_idx in top_page_indices:
            res = self._score_candidate_page(photo_lines_info, photo_total_idf, pages[p_idx])
            if res is not None:
                scored_candidates.append(res)

        if not scored_candidates:
            return None

        scored_candidates.sort(key=lambda r: (-r["score"], -r["n_distinctive"], -r["n_distinct"]))
        best = scored_candidates[0]
        second_score = scored_candidates[1]["score"] if len(scored_candidates) >= 2 else 0.0

        # 3. Strict anti-false-match gates:
        #    - Either >= 3 distinct feature lines (with >= 2 distinctive lines, or >= 1 distinctive + score >= 0.34)
        #    - Or >= 2 high-distinctiveness non-generic lines (with concrete digits/expressions/title & score >= 0.36)
        #    - AND top-1 margin over top-2 >= 0.12!
        n_distinct = best["n_distinct"]
        n_distinctive = best["n_distinctive"]
        best_score = best["score"]

        passes_line_gate = (
            (n_distinct >= 3 and n_distinctive >= 2 and best_score >= 0.28)
            or (n_distinct >= 3 and n_distinctive >= 1 and best_score >= 0.36)
            or (
                n_distinctive >= 2
                and best_score >= 0.36
                and best["matched_feat_count"] >= 3
            )
        )
        if not passes_line_gate:
            return None
        if (best_score - second_score) < 0.12:
            return None

        # 4. Robust affine projection from PDF coordinates -> real phone photo coordinates
        anchor_pairs = [
            (q_ln["b"], p_ln["b"], sim)
            for (q_ln, p_ln, sim) in best["matched_anchors"]
        ]
        affine = fit_robust_affine_box_projection(anchor_pairs)
        if affine is None:
            return None
        sx, sy, tx, ty, med_y_err = affine
        # Reject geometrically inconsistent alignments (e.g. severe skew or accidental false match)
        if med_y_err > 0.12:
            return None

        page_rec = best["page_rec"]
        projected_boxes: List[Dict[str, Any]] = []
        for idx, item in enumerate(page_rec["items"], start=1):
            px1, py1, px2, py2 = item["bbox"]
            raw_qx1 = sx * px1 + tx
            raw_qy1 = sy * py1 + ty
            raw_qx2 = sx * px2 + tx
            raw_qy2 = sy * py2 + ty
            raw_h = raw_qy2 - raw_qy1
            qx1 = max(0.0, min(1.0, raw_qx1))
            qy1 = max(0.0, min(1.0, raw_qy1))
            qx2 = max(0.0, min(1.0, raw_qx2))
            qy2 = max(0.0, min(1.0, raw_qy2))
            # Filter out mostly off-frame boxes (e.g., half-page photo clipping an edge sliver < 50% visible)
            if raw_h <= 1e-6 or ((qy2 - qy1) / raw_h) < 0.50:
                continue
            if (qx2 - qx1) < 0.06 or (qy2 - qy1) < 0.04:
                continue

            matched_bank_item: Optional[Dict[str, Any]] = None
            item_id = item.get("id") or ""
            if item_id and question_bank is not None:
                try:
                    bank_row = question_bank.get_by_id(item_id)
                except Exception:
                    bank_row = None
                if (
                    isinstance(bank_row, dict)
                    and str(bank_row.get("engine_type") or "").upper() == "LIVE_GEN_3D"
                ):
                    matched_bank_item = QuestionBankStore._format_detected_bank_item(
                        bank_row, best_score
                    )

            lbl = item.get("label") or f"第{len(projected_boxes) + 1}题"
            preview = item.get("stem_preview") or (
                matched_bank_item["title"] if matched_bank_item else ""
            )
            projected_boxes.append(
                {
                    "index": len(projected_boxes) + 1,
                    "label": lbl,
                    "bbox": [round(qx1, 4), round(qy1, 4), round(qx2, 4), round(qy2, 4)],
                    "stem_preview": preview[:80],
                    "matched_bank_item": matched_bank_item,
                }
            )

        if not projected_boxes:
            return None

        route_path = "SINGLE_PROBLEM" if len(projected_boxes) == 1 else "PAGE_BOXES"
        return {
            "status": "OK",
            "route_path": route_path,
            "page_label": page_rec.get("page_label"),
            "problems": projected_boxes,
            "vlm_called": False,
            "vlm_provider": "local_rapidocr_textbook_index",
            "vision_model": "rapidocr_onnxruntime",
            "tier": "TIER1A_TEXTBOOK_INDEX",
            "match_score": best_score,
            "score_margin": round(best_score - second_score, 4),
            "matched_anchors": len(anchor_pairs),
            "affine": {
                "sx": round(sx, 4),
                "sy": round(sy, 4),
                "tx": round(tx, 4),
                "ty": round(ty, 4),
                "med_y_err": round(med_y_err, 4),
            },
            "prematched": True,
        }

    def detect_page_from_ocr_lines(
        self,
        ocr_lines: List[Dict[str, Any]],
        question_bank: Optional[QuestionBankStore] = None,
        *,
        t0: Optional[float] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Runs Tier 1A (indexed textbook match + affine projection) and Tier 1B (crisp printed
        multi-problem split) on pre-extracted `ocr_lines` without re-running RapidOCR.
        """
        if not ocr_lines:
            return None

        start_ts = t0 if t0 is not None else time.perf_counter()
        ocr_skew = estimate_ocr_text_skew_angle(ocr_lines)

        # Tier 1A: Indexed textbook instant match + affine coordinate projection
        tier1a = self.match_textbook_page(ocr_lines, question_bank=question_bank)
        if tier1a is not None:
            tier1a["latency_ms"] = round((time.perf_counter() - start_ts) * 1000.0, 2)
            tier1a["ocr_lines"] = ocr_lines
            tier1a["ocr_skew_angle_deg"] = ocr_skew
            return tier1a

        # Tier 1B: High-confidence unindexed printed multi-problem paper fast split
        split_boxes = group_ocr_lines_into_problem_boxes(ocr_lines)
        if split_boxes:
            page_label: Optional[str] = None
            if question_bank is not None:
                try:
                    enriched_boxes, page_label = question_bank.match_detected_page_boxes(split_boxes)
                except Exception:
                    enriched_boxes = [{**b, "matched_bank_item": None} for b in split_boxes]
            else:
                enriched_boxes = [{**b, "matched_bank_item": None} for b in split_boxes]

            return {
                "status": "OK",
                "route_path": "PAGE_BOXES",
                "page_label": page_label,
                "problems": enriched_boxes,
                "vlm_called": False,
                "vlm_provider": "local_rapidocr_paper_split",
                "vision_model": "rapidocr_onnxruntime",
                "tier": "TIER1B_PAPER_SPLIT",
                "latency_ms": round((time.perf_counter() - start_ts) * 1000.0, 2),
                "prematched": True,
                "ocr_lines": ocr_lines,
                "ocr_skew_angle_deg": ocr_skew,
            }

        return None

    def detect_page_local_fast(
        self,
        image_bytes_or_b64: Union[bytes, str],
        question_bank: Optional[QuestionBankStore] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Main Tier 1 entry point (~0.8-1.0s local CPU, 0 external API calls):
        1. Runs RapidOCR on 640px image (returns `None` cleanly if RapidOCR is unavailable).
        2. Tier 1A: Attempts textbook page index anchor match + affine box projection.
        3. Tier 1B: Attempts strict multi-problem printed-paper split + bank pre-match.
        4. Returns `None` if neither tier passes strict confidence gates (deferring to Tier 2 VLM).
        """
        if not self.is_available():
            return None

        t0 = time.perf_counter()
        ocr_lines = self.run_ocr(image_bytes_or_b64)
        if not ocr_lines:
            return None
        return self.detect_page_from_ocr_lines(ocr_lines, question_bank=question_bank, t0=t0)
