#!/usr/bin/env python3
"""
Popbook Offline Textbook Page OCR & Question BBox Index Builder (BSDB 1A–2B).

Reads all PUBLISHED LIVE_GEN_3D items from data/popbook_bank.sqlite (334 pages,
1,054 items across books 1A, 1B, 2A, 2B), runs macOS native PDFKit + Apple Vision
OCR + BSDB orange margin-marker & footer detection, anchors every question's
normalized [x1, y1, x2, y2] bounding box to real OCR/visual coordinates, validates
all geometric invariants, and writes compact data/textbook_page_index.json.

Usage:
  python3 pipeline/build_textbook_page_index.py
  python3 pipeline/build_textbook_page_index.py --force-ocr
  python3 pipeline/build_textbook_page_index.py --verify-report
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import random
import re
import sqlite3
import subprocess
import sys
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "popbook_bank.sqlite"
OUT_PATH = ROOT / "data" / "textbook_page_index.json"
SWIFT_SRC = ROOT / "pipeline" / "ocr_textbook_pages.swift"
SWIFT_BIN = ROOT / "pipeline" / ".bin" / "ocr_textbook_pages"
OCR_CACHE_DIR = ROOT / "pipeline" / "cache" / "ocr_raw"

BOOK_PDFS: Dict[str, Path] = {
    "1A": Path("/Users/josen/Desktop/小学教材/数学/北师大版/一年级上册_现有来源.pdf"),
    "1B": Path("/Users/josen/Desktop/小学教材/数学/北师大版/一年级下册_现有来源.pdf"),
    "2A": Path("/Users/josen/Desktop/小学教材/数学/北师大版/二年级上册_现有来源.pdf"),
    "2B": Path("/Users/josen/Desktop/小学教材/数学/北师大版/二年级下册_现有来源.pdf"),
}

MIN_BBOX_W = 0.15
MIN_BBOX_H = 0.06
TARGET_VGAP = 0.012
MIN_VGAP = 0.006
MIN_HGAP = 0.010

# Regexes for structural OCR parsing
RE_NUM_LINE = re.compile(r"^\s*([1-9]|1[0-5])\s*[\.。、,]\s*")
RE_NUM_LINE_SPACE = re.compile(r"^\s*([1-9]|1[0-5])\s+[\u4e00-\u9fff]")
RE_BULLET_LINE = re.compile(r"^\s*[•·●○\u2022\u25cf\u25cb]\s*")
RE_SUB_LINE = re.compile(r"^\s*[（\(]\s*([1-6])\s*[）\)]")
RE_LIAN = re.compile(r"练\s*一\s*练")
RE_SHI = re.compile(r"试\s*一\s*试")
RE_UNIT_BANNER = re.compile(r"^第[一二三四五六七八九十]+单元")

# Standalone textbook section/activity headings (never generic verbs like 认一认/想一想)
SPECIAL_HEADINGS = [
    "回顾与交流",
    "巩固与应用",
    "我的收获",
    "我的问题",
    "你知道吗",
    "初步尝试",
    "挑战升级",
    "活动任务",
]


def r4(v: float) -> float:
    return round(max(0.0, min(1.0, float(v))), 4)


def r3(v: float) -> float:
    return round(max(0.0, min(1.0, float(v))), 3)


@dataclass
class DBItem:
    id: str
    item_role: str
    item_number: str
    title: str
    normalized_stem: str
    # Parsed fields
    section: str = "wen"  # "wen", "shi", "lian"
    base_label: str = ""
    parent_num: Optional[int] = None
    sub_num: Optional[int] = None
    side_lr: Optional[str] = None  # "L" or "R"
    special_heading: Optional[str] = None
    tokens: List[str] = field(default_factory=list)
    numbers: List[str] = field(default_factory=list)


@dataclass
class Anchor:
    x: float
    y: float
    x2: float
    y2: float
    kind: str  # "num", "dot", "heading", "text", "interp"
    num: Optional[int] = None
    text: str = ""
    source: str = ""  # "fused", "ocr", "orange", "semantic", "interp"
    score: float = 0.0


@dataclass
class ParentGroup:
    section: str
    parent_key: str
    parent_num: Optional[int]
    items: List[DBItem]
    anchor: Optional[Anchor] = None
    bbox: Optional[List[float]] = None


def extract_tokens_and_numbers(title: str, stem: str) -> Tuple[List[str], List[str]]:
    combined = f"{title} {stem}"
    nums = re.findall(r"\d+(?:\.\d+)?", combined)
    cn_chunks = re.findall(r"[\u4e00-\u9fff]{2,}", combined)
    tokens: List[str] = []
    seen = set()
    title_chunks = re.findall(r"[\u4e00-\u9fff]{2,}", title)
    for chunk in title_chunks + cn_chunks:
        for n in (3, 2):
            if len(chunk) >= n:
                for i in range(len(chunk) - n + 1):
                    g = chunk[i : i + n]
                    if g not in seen:
                        seen.add(g)
                        tokens.append(g)
    return tokens[:64], nums[:24]


def parse_db_item(row: Tuple) -> DBItem:
    item_id, role, item_number, title, stem = row
    base = re.sub(r"\s*\(\d+\)\s*$", "", item_number).strip()

    if role == "练一练" or base.startswith("练") or re.match(r"^第\d+题", base):
        section = "lian"
    elif role == "试一试" or base.startswith("试一试"):
        section = "shi"
    else:
        section = "wen"

    parent_num: Optional[int] = None
    sub_num: Optional[int] = None
    side_lr: Optional[str] = None
    special_heading: Optional[str] = None

    # Only assign special_heading when base_label itself names the heading
    for sh in SPECIAL_HEADINGS:
        if sh in base:
            special_heading = sh
            break

    b_norm = base.replace("（", "(").replace("）", ")")

    m_lr = re.search(r"(\d+)\s*([左右])$", b_norm)
    if m_lr:
        parent_num = int(m_lr.group(1))
        side_lr = "L" if m_lr.group(2) == "左" else "R"
        sub_num = 1 if side_lr == "L" else 2
    else:
        m_sub1 = re.search(r"(?:练一练|练|第)?(\d+)题?\s*\((\d+)\)$", b_norm)
        m_sub2 = re.search(r"(?:练一练|练|巩固与应用|第)?(\d+)题?-(\d+)$", b_norm)
        m_sub3 = re.search(r"第(\d+)题第(\d+)问$", b_norm)
        if m_sub1:
            parent_num = int(m_sub1.group(1))
            sub_num = int(m_sub1.group(2))
        elif m_sub2:
            parent_num = int(m_sub2.group(1))
            sub_num = int(m_sub2.group(2))
        elif m_sub3:
            parent_num = int(m_sub3.group(1))
            sub_num = int(m_sub3.group(2))
        elif section == "lian":
            m_num = re.search(r"(?:练一练第?|练|第)?(\d+)题?$", b_norm)
            if m_num:
                parent_num = int(m_num.group(1))
        elif section == "shi":
            m_num = re.search(r"试一试(\d+)$", b_norm)
            if m_num:
                parent_num = int(m_num.group(1))
        else:
            m_num = re.search(r"(?:例|巩固与应用|回顾与交流|游戏)(\d+)$", b_norm)
            if m_num:
                parent_num = int(m_num.group(1))

    tokens, numbers = extract_tokens_and_numbers(title, stem)
    return DBItem(
        id=item_id,
        item_role=role,
        item_number=item_number,
        title=title,
        normalized_stem=stem,
        section=section,
        base_label=base,
        parent_num=parent_num,
        sub_num=sub_num,
        side_lr=side_lr,
        special_heading=special_heading,
        tokens=tokens,
        numbers=numbers,
    )


def ensure_swift_binary() -> None:
    need_compile = not SWIFT_BIN.exists()
    if not need_compile and SWIFT_SRC.exists():
        if SWIFT_SRC.stat().st_mtime > SWIFT_BIN.stat().st_mtime:
            need_compile = True
    if need_compile:
        SWIFT_BIN.parent.mkdir(parents=True, exist_ok=True)
        cmd = [
            "swiftc",
            "-O",
            str(SWIFT_SRC),
            "-framework",
            "Foundation",
            "-framework",
            "PDFKit",
            "-framework",
            "CoreGraphics",
            "-framework",
            "Vision",
            "-o",
            str(SWIFT_BIN),
        ]
        print(f"[build] Compiling {SWIFT_SRC.name} -> {SWIFT_BIN} ...", flush=True)
        subprocess.run(cmd, check=True)


def load_or_run_ocr(
    pages_by_book: Dict[str, List[int]], force_ocr: bool = False
) -> Dict[Tuple[str, int], dict]:
    OCR_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    needed_books: List[str] = []
    ocr_map: Dict[Tuple[str, int], dict] = {}

    for book_id, pdf_pages in sorted(pages_by_book.items()):
        cache_file = OCR_CACHE_DIR / f"{book_id}.json"
        if not force_ocr and cache_file.exists():
            try:
                data = json.loads(cache_file.read_text(encoding="utf-8"))
                page_dict = {int(p["pdf_page"]): p for p in data.get("pages", [])}
                if all(pp in page_dict for pp in pdf_pages):
                    sample_p = next(iter(page_dict.values()))
                    if "orange_markers" in sample_p:
                        for pp in pdf_pages:
                            ocr_map[(book_id, pp)] = page_dict[pp]
                        continue
            except Exception:
                pass
        needed_books.append(book_id)

    if needed_books:
        ensure_swift_binary()
        t0 = time.time()
        procs = []
        for book_id in needed_books:
            pdf_path = BOOK_PDFS[book_id]
            if not pdf_path.exists():
                raise FileNotFoundError(f"Missing PDF for {book_id}: {pdf_path}")
            csv = ",".join(str(p) for p in sorted(set(pages_by_book[book_id])))
            out_file = OCR_CACHE_DIR / f"{book_id}.json"
            print(
                f"[ocr] Extracting {book_id} ({len(pages_by_book[book_id])} pages) ...",
                flush=True,
            )
            p = subprocess.Popen(
                [str(SWIFT_BIN), str(pdf_path), csv, str(out_file), "1400", "3"],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            procs.append((book_id, out_file, p))

        for book_id, out_file, p in procs:
            out, err = p.communicate()
            if p.returncode != 0:
                raise RuntimeError(f"OCR failed for {book_id}: {err}\n{out}")
            print(f"[ocr] {book_id} done: {out.strip()}", flush=True)
            data = json.loads(out_file.read_text(encoding="utf-8"))
            for pg in data["pages"]:
                ocr_map[(book_id, int(pg["pdf_page"]))] = pg
        print(f"[ocr] Parallel extraction finished in {time.time() - t0:.2f}s", flush=True)

    return ocr_map


def text_similarity(item: DBItem, ocr_text: str) -> float:
    if not ocr_text:
        return 0.0
    score = 0.0
    if item.special_heading and item.special_heading in ocr_text:
        score += 6.0
    title_cn = re.sub(r"[^\u4e00-\u9fff0-9]", "", item.title)
    ocr_cn = re.sub(r"[^\u4e00-\u9fff0-9]", "", ocr_text)
    if len(title_cn) >= 3 and title_cn in ocr_cn:
        score += 5.0
    hits = 0
    for tok in item.tokens:
        if tok in ocr_text:
            hits += 1
            score += 1.4 if len(tok) >= 3 else 0.85
            if hits >= 8:
                break
    ocr_nums = set(re.findall(r"\d+(?:\.\d+)?", ocr_text))
    num_hits = 0
    for n in set(item.numbers):
        if n in ocr_nums:
            num_hits += 1
            score += 1.5 if len(n) >= 2 else 0.45
    if num_hits >= 2:
        score += 1.5
    return score


def score_item_in_band(item: DBItem, lines: List[dict], y1: float, y2: float) -> float:
    band_texts = [l["t"] for l in lines if y1 - 0.01 <= l["b"][1] <= y2 + 0.01]
    if not band_texts:
        return 0.0
    return text_similarity(item, " ".join(band_texts))


def detect_page_geometry(
    print_page: int,
    lesson_title: str,
    unit_title: str,
    raw_lines: List[dict],
    orange_markers: List[dict],
    footer_y: Optional[float],
) -> dict:
    is_even = (print_page % 2) == 0
    x_margin_exp = 0.082 if is_even else 0.135

    pnum_y1 = None
    content_lines = []
    for l in raw_lines:
        bx1, by1, bx2, by2 = l["b"]
        txt = l["t"].strip()
        if by1 > 0.905 and (txt == str(print_page) or re.fullmatch(r"\d{1,3}", txt)):
            pnum_y1 = by1
            continue
        content_lines.append(l)

    if footer_y is not None and 0.915 <= footer_y <= 0.942:
        y_footer_top = min(0.922, footer_y - 0.005)
    elif pnum_y1 is not None:
        y_footer_top = min(0.922, pnum_y1 - 0.015)
    else:
        y_footer_top = 0.920

    # Refine left content margin x_margin
    margin_xs = []
    for m in orange_markers:
        mx1 = m["b"][0]
        if abs(mx1 - x_margin_exp) <= 0.032:
            margin_xs.append(mx1)
    for l in content_lines:
        lx1 = l["b"][0]
        if abs(lx1 - x_margin_exp) <= 0.025 and (
            RE_NUM_LINE.match(l["t"]) or RE_BULLET_LINE.match(l["t"])
        ):
            margin_xs.append(lx1)
    x_margin = sorted(margin_xs)[len(margin_xs) // 2] if margin_xs else x_margin_exp

    base_x1 = 0.068 if is_even else 0.115
    base_x2 = 0.905 if is_even else 0.942
    if content_lines:
        xs1 = [l["b"][0] for l in content_lines if l["b"][1] > 0.07]
        xs2 = [l["b"][2] for l in content_lines if l["b"][1] > 0.07]
        page_x1 = max(0.045, min(base_x1, min(xs1) - 0.012)) if xs1 else base_x1
        page_x2 = min(0.955, max(base_x2, max(xs2) + 0.022)) if xs2 else base_x2
    else:
        page_x1, page_x2 = base_x1, base_x2

    lian_badge = None
    shi_badge = None
    for l in content_lines:
        bx1, by1, bx2, by2 = l["b"]
        txt = l["t"].strip()
        if bx1 < 0.35 and 0.06 <= by1 <= 0.86 and len(txt) <= 8:
            if RE_LIAN.search(txt) and lian_badge is None:
                lian_badge = (by1, by2)
            elif RE_SHI.search(txt) and shi_badge is None:
                shi_badge = (by1, by2)

    # Detect top unit/lesson banner bottom (so banners aren't mistaken for question starts)
    header_bottom = 0.085
    lt_clean = re.sub(r"（.*?）|\(.*?\)|\s+", "", lesson_title or "")
    for l in content_lines:
        bx1, by1, bx2, by2 = l["b"]
        txt = l["t"].strip()
        if by1 > 0.24:
            break
        if RE_UNIT_BANNER.match(txt) or (
            lt_clean and len(lt_clean) >= 2 and lt_clean in re.sub(r"\s+", "", txt)
        ):
            header_bottom = max(header_bottom, by2 + 0.010)
        elif by1 < 0.16 and any(k in txt for k in ("总复习", "整理与复习", "数学好玩")):
            header_bottom = max(header_bottom, by2 + 0.010)

    return {
        "is_even": is_even,
        "x_margin": x_margin,
        "page_x1": page_x1,
        "page_x2": page_x2,
        "y_footer_top": y_footer_top,
        "lian_badge": lian_badge,
        "shi_badge": shi_badge,
        "header_bottom": header_bottom,
        "content_lines": content_lines,
        "lesson_title": lesson_title,
        "unit_title": unit_title,
    }


def build_section_anchors(
    sec_y1: float,
    sec_y2: float,
    geom: dict,
    orange_markers: List[dict],
) -> Tuple[List[Anchor], List[Anchor], List[Anchor]]:
    """
    Returns (num_anchors, dot_anchors, heading_anchors) in reading order inside [sec_y1, sec_y2].
    """
    x_margin = geom["x_margin"]
    content_lines = geom["content_lines"]

    left_orange = [
        m
        for m in orange_markers
        if abs(m["b"][0] - x_margin) <= 0.035
        and (sec_y1 - 0.018) <= m["b"][1] <= (sec_y2 - 0.018)
    ]

    ocr_nums: List[Tuple[int, dict]] = []
    ocr_dots: List[dict] = []
    heading_anchors: List[Anchor] = []

    for l in content_lines:
        bx1, by1, bx2, by2 = l["b"]
        if not ((sec_y1 - 0.018) <= by1 <= (sec_y2 - 0.018)):
            continue
        txt = l["t"].strip()
        on_left = abs(bx1 - x_margin) <= 0.048
        on_col2 = bx1 >= 0.43

        # Detect special textbook sub-headings (e.g. "我的问题" on 整理与复习)
        if on_left and len(txt) <= 12:
            for sh in SPECIAL_HEADINGS:
                if sh in txt and sh not in ("我的收获", "巩固与应用"):
                    heading_anchors.append(
                        Anchor(
                            x=bx1, y=by1, x2=bx2, y2=by2, kind="heading", text=txt, source="ocr", score=6.5
                        )
                    )
                    break

        m_num = RE_NUM_LINE.match(txt) or (RE_NUM_LINE_SPACE.match(txt) if on_left else None)
        if m_num and (on_left or on_col2):
            n = int(m_num.group(1))
            after = txt[m_num.end() :].strip()
            # Filter out measurement phrases like "1分钟大约跑多少米" unless followed by punctuation "."/"、"
            is_punct_num = RE_NUM_LINE.match(txt) is not None
            if not is_punct_num and re.match(r"^[个只条张米元分秒时天块盒支本棵根]", after):
                continue
            if on_left or (len(after) >= 2 and re.search(r"[\u4e00-\u9fff]", after)):
                ocr_nums.append((n, l))
            elif on_col2:
                if any(
                    abs(m["b"][0] - bx1) <= 0.035 and abs(m["b"][1] - by1) <= 0.022
                    for m in orange_markers
                ):
                    ocr_nums.append((n, l))
        elif on_left and RE_BULLET_LINE.match(txt):
            # Ignore decorative "..." or section banner "• 巩固与应用 •" / "• 我的收获"
            if re.search(r"[\u4e00-\u9fff]", txt) and not any(
                b in txt for b in ("巩固与应用", "现固与应用", "我的收获", "我的问题")
            ):
                ocr_dots.append(l)

    col2_orange = []
    for m in orange_markers:
        mx1, my1, mx2, my2 = m["b"]
        if mx1 < 0.43 or not ((sec_y1 - 0.018) <= my1 <= (sec_y2 - 0.018)):
            continue
        paired_left = any(abs(lm["b"][1] - my1) <= 0.025 for lm in left_orange) or any(
            abs(l["b"][1] - my1) <= 0.025 and abs(l["b"][0] - x_margin) <= 0.048
            for _, l in ocr_nums
        )
        paired_ocr = any(
            abs(l["b"][0] - mx1) <= 0.04 and abs(l["b"][1] - my1) <= 0.022
            for _, l in ocr_nums
        )
        if paired_left and (paired_ocr or m["kind"] == "num"):
            col2_orange.append(m)

    valid_orange = left_orange + col2_orange

    used_orange = set()
    num_anchors: List[Anchor] = []
    for n, l in ocr_nums:
        bx1, by1, bx2, by2 = l["b"]
        matched_idx = None
        for idx, m in enumerate(valid_orange):
            if idx in used_orange:
                continue
            mx1, my1, mx2, my2 = m["b"]
            if abs(mx1 - bx1) <= 0.055 and abs(my1 - by1) <= 0.024:
                matched_idx = idx
                break
        if matched_idx is not None:
            used_orange.add(matched_idx)
            m = valid_orange[matched_idx]
            num_anchors.append(
                Anchor(
                    x=min(bx1, m["b"][0]),
                    y=min(by1, m["b"][1]),
                    x2=max(bx2, m["b"][2]),
                    y2=max(by2, m["b"][3]),
                    kind="num",
                    num=n,
                    text=l["t"],
                    source="fused",
                    score=10.0,
                )
            )
        else:
            num_anchors.append(
                Anchor(
                    x=bx1, y=by1, x2=bx2, y2=by2, kind="num", num=n, text=l["t"], source="ocr", score=8.0
                )
            )

    for idx, m in enumerate(valid_orange):
        if idx in used_orange:
            continue
        if m["kind"] == "num":
            if any(
                abs(d["b"][0] - m["b"][0]) <= 0.05 and abs(d["b"][1] - m["b"][1]) <= 0.022
                for d in ocr_dots
            ):
                continue
            same_row_txt = " ".join(
                l["t"]
                for l in content_lines
                if abs(l["b"][1] - m["b"][1]) <= 0.020 and l["b"][0] >= m["b"][0] - 0.01
            )
            num_anchors.append(
                Anchor(
                    x=m["b"][0],
                    y=m["b"][1],
                    x2=m["b"][2],
                    y2=m["b"][3],
                    kind="num",
                    num=None,
                    text=same_row_txt,
                    source="orange",
                    score=6.5,
                )
            )

    dot_anchors: List[Anchor] = []
    used_dot_orange = set()
    for l in ocr_dots:
        bx1, by1, bx2, by2 = l["b"]
        matched_idx = None
        for idx, m in enumerate(valid_orange):
            if idx in used_dot_orange:
                continue
            if abs(m["b"][0] - bx1) <= 0.055 and abs(m["b"][1] - by1) <= 0.024:
                matched_idx = idx
                break
        if matched_idx is not None:
            used_dot_orange.add(matched_idx)
            m = valid_orange[matched_idx]
            dot_anchors.append(
                Anchor(
                    x=min(bx1, m["b"][0]),
                    y=min(by1, m["b"][1]),
                    x2=max(bx2, m["b"][2]),
                    y2=max(by2, m["b"][3]),
                    kind="dot",
                    text=l["t"],
                    source="fused",
                    score=10.0,
                )
            )
        else:
            dot_anchors.append(
                Anchor(
                    x=bx1, y=by1, x2=bx2, y2=by2, kind="dot", text=l["t"], source="ocr", score=8.0
                )
            )

    for idx, m in enumerate(valid_orange):
        if idx in used_dot_orange or idx in used_orange:
            continue
        if m["kind"] == "dot" and abs(m["b"][0] - x_margin) <= 0.035:
            same_row_txt = " ".join(
                l["t"]
                for l in content_lines
                if abs(l["b"][1] - m["b"][1]) <= 0.022 and l["b"][0] >= m["b"][0] - 0.01
            )
            dot_anchors.append(
                Anchor(
                    x=m["b"][0],
                    y=m["b"][1],
                    x2=m["b"][2],
                    y2=m["b"][3],
                    kind="dot",
                    text=same_row_txt,
                    source="orange",
                    score=8.5,
                )
            )

    def reading_key(a: Anchor) -> Tuple[int, float]:
        return (int(round(a.y / 0.022)), a.x)

    num_anchors.sort(key=reading_key)
    dot_anchors.sort(key=lambda a: (a.y, a.x))
    heading_anchors.sort(key=lambda a: (a.y, a.x))
    return num_anchors, dot_anchors, heading_anchors


def group_items_into_parents(items: List[DBItem]) -> List[ParentGroup]:
    groups: List[ParentGroup] = []
    for it in items:
        if it.parent_num is not None:
            pkey = f"{it.section}_{it.parent_num}"
        else:
            pkey = f"{it.section}_id_{it.id}"

        can_merge = False
        if groups and groups[-1].parent_key == pkey and it.parent_num is not None:
            if it.section == "lian" or it.sub_num is not None or it.side_lr is not None:
                can_merge = True

        if can_merge:
            groups[-1].items.append(it)
        else:
            groups.append(
                ParentGroup(
                    section=it.section,
                    parent_key=pkey,
                    parent_num=it.parent_num,
                    items=[it],
                )
            )
    return groups


def monotonic_dp_match(
    parents: List[ParentGroup],
    candidates: List[Anchor],
    content_lines: List[dict],
    sec_y1: float,
    sec_y2: float,
    use_num_bonus: bool = True,
) -> List[Optional[Anchor]]:
    M = len(parents)
    C = len(candidates)
    if M == 0 or C == 0 or C < M:
        return [None] * M

    S = [[0.0] * C for _ in range(M)]
    for i, pg in enumerate(parents):
        exp_y = sec_y1 + (sec_y2 - sec_y1) * (i / max(1, M))
        for j, cand in enumerate(candidates):
            y_next = candidates[j + 1].y if j + 1 < C else sec_y2
            band_end = min(y_next, cand.y + 0.14)
            sem = max(
                score_item_in_band(it, content_lines, cand.y - 0.01, band_end)
                for it in pg.items
            )
            pos_pen = abs(cand.y - exp_y) * 2.0
            num_bonus = 0.0
            if use_num_bonus and pg.parent_num is not None and cand.num is not None:
                num_bonus = 8.0 if pg.parent_num == cand.num else -2.0
            S[i][j] = cand.score * 0.45 + sem * 1.4 + num_bonus - pos_pen

    NEG = -1e9
    dp = [[NEG] * C for _ in range(M)]
    prev = [[-1] * C for _ in range(M)]
    for j in range(C - M + 1):
        dp[0][j] = S[0][j]

    for i in range(1, M):
        for j in range(i, C - (M - 1 - i)):
            best_v = NEG
            best_k = -1
            for k in range(i - 1, j):
                if dp[i - 1][k] <= NEG / 2:
                    continue
                dy = candidates[j].y - candidates[k].y
                dx = candidates[j].x - candidates[k].x
                if dy < 0.032 and not (abs(dy) <= 0.032 and dx >= 0.25):
                    continue
                v = dp[i - 1][k] + S[i][j]
                if v > best_v:
                    best_v = v
                    best_k = k
            dp[i][j] = best_v
            prev[i][j] = best_k

    best_end = max(range(M - 1, C), key=lambda j: dp[M - 1][j])
    if dp[M - 1][best_end] <= NEG / 2:
        idxs = [int(round(i * (C - 1) / max(1, M - 1))) for i in range(M)]
        return [candidates[idx] for idx in idxs]

    chosen: List[Optional[Anchor]] = [None] * M
    cur = best_end
    for i in range(M - 1, -1, -1):
        chosen[i] = candidates[cur]
        cur = prev[i][cur]
    return chosen


def semantic_anchor_search(
    pg: ParentGroup,
    content_lines: List[dict],
    y_lo: float,
    y_hi: float,
    x_margin: float,
    header_bottom: float,
) -> Optional[Anchor]:
    best_score = 0.0
    best_line = None
    eff_lo = max(y_lo, header_bottom)
    for l in content_lines:
        bx1, by1, bx2, by2 = l["b"]
        if not (eff_lo <= by1 <= y_hi):
            continue
        txt = l["t"].strip()
        if any(b in txt for b in ("整理与复习", "总复习", "我的收获", "巩固与应用", "现固与应用")):
            continue
        s = max(text_similarity(it, txt) for it in pg.items)
        if s <= 0.0:
            continue
        if abs(bx1 - x_margin) <= 0.05:
            s += 1.2
        if s > best_score:
            best_score = s
            best_line = l
    if best_line is not None and best_score >= 2.2:
        bx1, by1, bx2, by2 = best_line["b"]
        return Anchor(
            x=bx1,
            y=by1,
            x2=bx2,
            y2=by2,
            kind="text",
            text=best_line["t"],
            source="semantic",
            score=best_score,
        )
    return None


def anchor_section_parents(
    section: str,
    parents: List[ParentGroup],
    sec_y1: float,
    sec_y2: float,
    geom: dict,
    orange_markers: List[dict],
) -> None:
    M = len(parents)
    if M == 0:
        return

    num_anchors, dot_anchors, heading_anchors = build_section_anchors(
        sec_y1, sec_y2, geom, orange_markers
    )
    content_lines = geom["content_lines"]
    x_margin = geom["x_margin"]
    header_bottom = geom["header_bottom"]
    lesson_title = geom["lesson_title"] or ""

    # Detect review / 试一试 pages where DB labeled items as 练一练/第1题/1 but textbook actually uses ● dots (or mixed ● + 1. 2.)!
    use_mixed_pool = False
    if section == "lian":
        is_review_or_shi = any(k in lesson_title for k in ("整理与复习", "试一试", "回顾", "拼图"))
        if is_review_or_shi and dot_anchors:
            use_mixed_pool = True
        elif len(num_anchors) == 0 and dot_anchors:
            use_mixed_pool = True
        elif dot_anchors and len(num_anchors) < M:
            # Check if a dot_anchor sits ABOVE the first num_anchor (like 1A_p027 where ● is at 0.205 and 1. is at 0.636)
            first_num_y = num_anchors[0].y if num_anchors else 1.0
            if any(d.y < first_num_y - 0.08 for d in dot_anchors):
                use_mixed_pool = True

    if section == "lian" and not use_mixed_pool:
        # Pure exercise section (1., 2., 3., ...)
        numbered_cands = [a for a in num_anchors if a.num is not None]
        last_cand_idx = -1
        for pg in parents:
            if pg.parent_num is None:
                continue
            for idx in range(last_cand_idx + 1, len(numbered_cands)):
                if numbered_cands[idx].num == pg.parent_num:
                    pg.anchor = numbered_cands[idx]
                    last_cand_idx = idx
                    break

        used_anchors = {id(pg.anchor) for pg in parents if pg.anchor is not None}
        unused_num = [a for a in num_anchors if id(a) not in used_anchors]

        i = 0
        while i < M:
            if parents[i].anchor is not None:
                i += 1
                continue
            j = i
            while j < M and parents[j].anchor is None:
                j += 1
            gap_len = j - i
            lo_y = (
                parents[i - 1].anchor.y + 0.025
                if i > 0 and parents[i - 1].anchor
                else (sec_y1 - 0.015)
            )
            hi_y = (
                parents[j].anchor.y - 0.025
                if j < M and parents[j].anchor
                else (sec_y2 - 0.025)
            )

            cands_in_gap = []
            for a in unused_num:
                same_row_with_prev = (
                    i > 0
                    and parents[i - 1].anchor is not None
                    and abs(a.y - parents[i - 1].anchor.y) <= 0.028
                    and a.x - parents[i - 1].anchor.x >= 0.26
                )
                if same_row_with_prev or (lo_y <= a.y <= hi_y):
                    cands_in_gap.append(a)

            if len(cands_in_gap) == gap_len:
                for offset, a in enumerate(cands_in_gap):
                    parents[i + offset].anchor = a
                    used_anchors.add(id(a))
            elif len(cands_in_gap) > gap_len:
                matched = monotonic_dp_match(
                    parents[i:j],
                    cands_in_gap,
                    content_lines,
                    max(sec_y1, lo_y),
                    min(sec_y2, hi_y),
                )
                for offset, a in enumerate(matched):
                    if a is not None:
                        parents[i + offset].anchor = a
                        used_anchors.add(id(a))
            else:
                if cands_in_gap:
                    for offset, pg in enumerate(parents[i:j]):
                        if offset < len(cands_in_gap):
                            pg.anchor = cands_in_gap[offset]
                for offset in range(gap_len):
                    pg = parents[i + offset]
                    if pg.anchor is None:
                        sub_lo = (
                            parents[i + offset - 1].anchor.y + 0.03
                            if (i + offset) > 0 and parents[i + offset - 1].anchor
                            else lo_y
                        )
                        if sub_lo < hi_y:
                            pg.anchor = semantic_anchor_search(
                                pg, content_lines, sub_lo, hi_y, x_margin, header_bottom
                            )
            i = j

    elif use_mixed_pool:
        # Unified pool of dot_anchors + num_anchors + heading_anchors (e.g., 1A_p027, 1A_p037, 1B_p057, 2B_p043)
        pool: List[Anchor] = list(dot_anchors)
        for na in num_anchors:
            if not any(abs(na.y - a.y) <= 0.022 and abs(na.x - a.x) <= 0.06 for a in pool):
                pool.append(na)
        if len(pool) < M:
            for ha in heading_anchors:
                if not any(abs(ha.y - a.y) <= 0.025 for a in pool):
                    pool.append(ha)
        pool.sort(key=lambda a: (int(round(a.y / 0.022)), a.x))

        if len(pool) == M:
            for pg, a in zip(parents, pool):
                pg.anchor = a
        elif len(pool) > M:
            matched = monotonic_dp_match(
                parents, pool, content_lines, sec_y1, sec_y2, use_num_bonus=False
            )
            for pg, a in zip(parents, matched):
                pg.anchor = a
        else:
            # Add semantic candidates if still < M
            sem_pool = list(pool)
            for pg in parents:
                sa = semantic_anchor_search(
                    pg, content_lines, sec_y1 - 0.01, sec_y2 - 0.015, x_margin, header_bottom
                )
                if sa is not None and not any(
                    abs(sa.y - c.y) <= 0.022 and abs(sa.x - c.x) <= 0.15 for c in sem_pool
                ):
                    sem_pool.append(sa)
            sem_pool.sort(key=lambda a: (int(round(a.y / 0.022)), a.x))
            if len(sem_pool) >= M:
                matched = monotonic_dp_match(
                    parents, sem_pool, content_lines, sec_y1, sec_y2, use_num_bonus=False
                )
                for pg, a in zip(parents, matched):
                    pg.anchor = a
            elif pool:
                for pg, a in zip(parents, pool):
                    pg.anchor = a

    else:
        # section in ("wen", "shi")
        # 1. Exact special heading match (only unique lines)
        used_heading_ys = set()
        for pg in parents:
            sh = pg.items[0].special_heading
            if sh:
                for l in content_lines:
                    bx1, by1, bx2, by2 = l["b"]
                    if (
                        (sec_y1 - 0.018) <= by1 <= (sec_y2 - 0.02)
                        and sh in l["t"]
                        and round(by1, 2) not in used_heading_ys
                    ):
                        pg.anchor = Anchor(
                            x=bx1, y=by1, x2=bx2, y2=by2, kind="heading", text=l["t"], source="ocr", score=9.0
                        )
                        used_heading_ys.add(round(by1, 2))
                        break

        unanchored = [pg for pg in parents if pg.anchor is None]
        if unanchored:
            pool = list(dot_anchors)
            if len(pool) < len(unanchored) and num_anchors:
                for na in num_anchors:
                    if not any(abs(na.y - da.y) <= 0.022 for da in pool):
                        pool.append(na)
                pool.sort(key=lambda a: (a.y, a.x))

            if len(pool) == len(unanchored):
                for pg, a in zip(unanchored, pool):
                    pg.anchor = a
            elif len(pool) > len(unanchored):
                matched = monotonic_dp_match(
                    unanchored, pool, content_lines, sec_y1, sec_y2, use_num_bonus=False
                )
                for pg, a in zip(unanchored, matched):
                    pg.anchor = a
            else:
                # Special check: fewer dot_anchors than unanchored items (e.g., 1A_p023 with 2 dots & 3 items,
                # or 1A_p078 with 0 dots & 6 clock items)
                sem_cands: List[Anchor] = list(pool)
                for pg in unanchored:
                    sa = semantic_anchor_search(
                        pg, content_lines, sec_y1 - 0.01, sec_y2 - 0.015, x_margin, header_bottom
                    )
                    if sa is not None:
                        if not any(
                            abs(sa.y - c.y) <= 0.020 and abs(sa.x - c.x) <= 0.14
                            for c in sem_cands
                        ):
                            sem_cands.append(sa)
                sem_cands.sort(key=lambda a: (int(round(a.y / 0.025)), a.x))
                if len(sem_cands) >= len(unanchored):
                    matched = monotonic_dp_match(
                        unanchored, sem_cands, content_lines, sec_y1, sec_y2, use_num_bonus=False
                    )
                    for pg, a in zip(unanchored, matched):
                        pg.anchor = a
                elif pool:
                    # Assign existing structural dots cleanly to best matching parents
                    used_p = set()
                    for da in pool:
                        best_pi = None
                        best_sc = -1e9
                        for pi, pg in enumerate(unanchored):
                            if pi in used_p:
                                continue
                            sc = max(text_similarity(it, da.text) for it in pg.items)
                            exp_y = sec_y1 + (sec_y2 - sec_y1) * (pi / max(1, len(unanchored)))
                            sc -= abs(da.y - exp_y) * 2.5
                            if sc > best_sc:
                                best_sc = sc
                                best_pi = pi
                        if best_pi is not None:
                            unanchored[best_pi].anchor = da
                            used_p.add(best_pi)

    # Monotonic sanity check
    for idx in range(1, M):
        pa, pb = parents[idx - 1].anchor, parents[idx].anchor
        if pa is not None and pb is not None:
            if pb.y < pa.y - 0.032:
                if pb.score < pa.score:
                    parents[idx].anchor = None
                else:
                    parents[idx - 1].anchor = None

    # Interpolate any remaining unanchored parents smoothly between neighbors
    i = 0
    while i < M:
        if parents[i].anchor is not None:
            i += 1
            continue
        j = i
        while j < M and parents[j].anchor is None:
            j += 1
        lo_y = max(sec_y1, header_bottom) if i == 0 else parents[i - 1].anchor.y
        hi_y = sec_y2 if j == M else parents[j].anchor.y
        gap_cnt = j - i
        for k in range(i, j):
            if i == 0:
                frac = (k - i) / max(1, gap_cnt)
                y_est = lo_y + (hi_y - lo_y) * frac
            else:
                frac = (k - i + 1) / (gap_cnt + 1)
                y_est = lo_y + (hi_y - lo_y) * frac
            y_est = max(sec_y1, min(sec_y2 - MIN_BBOX_H, y_est))
            parents[k].anchor = Anchor(
                x=x_margin,
                y=y_est,
                x2=x_margin + 0.10,
                y2=min(sec_y2, y_est + 0.025),
                kind="interp",
                source="interp",
                score=0.0,
            )
        i = j


def layout_section_parents(
    parents: List[ParentGroup],
    sec_y1: float,
    sec_y2: float,
    geom: dict,
    is_single_item_page: bool,
) -> None:
    if not parents:
        return
    px1 = geom["page_x1"]
    px2 = geom["page_x2"]
    content_lines = geom["content_lines"]

    if is_single_item_page and len(parents) == 1:
        a = parents[0].anchor
        y_start = geom["header_bottom"]
        if a is not None and a.source != "interp":
            y_start = min(y_start, max(0.06, a.y - 0.012))
            if a.y > 0.35:
                y_start = max(0.08, min(geom["header_bottom"], 0.16))
        y_start = max(0.06, min(0.32, y_start))
        parents[0].bbox = [max(0.06, px1), y_start, min(0.94, px2), sec_y2]
        return

    # Group consecutive parents into horizontal rows (detect 2-col / 3-col side-by-side pairs)
    rows: List[List[ParentGroup]] = []
    for pg in parents:
        a = pg.anchor
        assert a is not None
        if rows:
            prev_row = rows[-1]
            prev_a = prev_row[-1].anchor
            assert prev_a is not None
            same_row = (
                a.source != "interp"
                and prev_a.source != "interp"
                and abs(a.y - prev_a.y) <= 0.032
                and (a.x - prev_a.x) >= 0.25
                and len(prev_row) < 3
            )
            if same_row:
                prev_row.append(pg)
                continue
        rows.append([pg])

    R = len(rows)
    row_anchor_ys = [min(pg.anchor.y for pg in row if pg.anchor is not None) for row in rows]
    row_y1s: List[float] = []
    for r_idx in range(R):
        ay = row_anchor_ys[r_idx]
        # Clean top padding (~0.007 for first row, ~0.006 for subsequent rows so previous row's last line isn't clipped)
        pad = 0.008 if r_idx == 0 else 0.006
        y_top = max(sec_y1 - 0.006, ay - pad)
        if r_idx == 0:
            y_top = max(0.055, min(y_top, sec_y2 - 0.07 * R))
        row_y1s.append(y_top)

    # Smart bottom-line enclosure refinement: if the last OCR line inside row[r] extends slightly below
    # row_y1s[r+1] - TARGET_VGAP, tighten row[r+1]'s top pad down to 0.002 (still strictly above next text line)
    for r_idx in range(R - 1):
        cur_top = row_y1s[r_idx]
        nxt_anchor_y = row_anchor_ys[r_idx + 1]
        cur_bot = row_y1s[r_idx + 1] - TARGET_VGAP
        # Find lowest OCR line clearly belonging to row[r] (above nxt_anchor_y - 0.010)
        member_y2s = [
            l["b"][3]
            for l in content_lines
            if cur_top - 0.005 <= l["b"][1] <= nxt_anchor_y - 0.014
            and l["b"][3] <= nxt_anchor_y - 0.008
        ]
        if member_y2s:
            max_line_y2 = max(member_y2s)
            if max_line_y2 > cur_bot:
                # Nudge row_y1s[r+1] closer to nxt_anchor_y (at most nxt_anchor_y - 0.002)
                max_nxt_y1 = nxt_anchor_y - 0.002
                needed_nxt_y1 = max_line_y2 + 0.002 + TARGET_VGAP
                row_y1s[r_idx + 1] = max(row_y1s[r_idx + 1], min(max_nxt_y1, needed_nxt_y1))

    row_min_hs: List[float] = []
    for row in rows:
        max_k = max(len(pg.items) for pg in row)
        if max_k == 1:
            row_min_hs.append(MIN_BBOX_H)
        elif max_k == 2:
            row_min_hs.append(0.080)
        elif max_k == 3:
            row_min_hs.append(0.110)
        else:
            row_min_hs.append(0.130)

    row_boxes_y = []
    for r_idx in range(R):
        y1 = row_y1s[r_idx]
        y2 = (row_y1s[r_idx + 1] - TARGET_VGAP) if r_idx < R - 1 else sec_y2
        row_boxes_y.append([y1, y2])

    row_boxes_y = project_vertical_intervals(
        row_boxes_y,
        min_hs=row_min_hs,
        gap=TARGET_VGAP,
        bound_lo=max(0.045, min(sec_y1 - 0.01, row_y1s[0])),
        bound_hi=sec_y2,
    )

    for r_idx, row in enumerate(rows):
        ry1, ry2 = row_boxes_y[r_idx]
        C = len(row)
        if C == 1:
            row[0].bbox = [px1, ry1, px2, ry2]
        else:
            splits = [px1]
            for c in range(1, C):
                ax = row[c].anchor.x
                prev_ax = row[c - 1].anchor.x
                sx = max(
                    prev_ax + MIN_BBOX_W + MIN_HGAP,
                    min(px2 - MIN_BBOX_W - MIN_HGAP, ax - 0.016),
                )
                splits.append(sx)
            splits.append(px2)
            for c, pg in enumerate(row):
                cx1 = splits[c] + (MIN_HGAP * 0.5 if c > 0 else 0.0)
                cx2 = splits[c + 1] - (MIN_HGAP * 0.5 if c < C - 1 else 0.0)
                pg.bbox = [cx1, ry1, cx2, ry2]


def project_vertical_intervals(
    intervals: List[List[float]],
    min_hs: List[float],
    gap: float,
    bound_lo: float,
    bound_hi: float,
) -> List[List[float]]:
    N = len(intervals)
    if N == 0:
        return []

    # Add 0.0005 rounding safety buffer so post-rounding height is strictly >= MIN_BBOX_H
    floor_h = MIN_BBOX_H + 0.0005
    min_hs = [max(floor_h, h) for h in min_hs]
    eff_gap = gap
    total_min = sum(min_hs) + eff_gap * (N - 1)
    avail = bound_hi - bound_lo
    if total_min > avail:
        eff_gap = MIN_VGAP
        total_min = sum(min_hs) + eff_gap * (N - 1)
    if total_min > avail:
        min_hs = [floor_h] * N
        total_min = sum(min_hs) + eff_gap * (N - 1)
    if total_min > avail:
        deficit = total_min - avail + 0.002
        bound_lo = max(0.025, bound_lo - deficit)

    offsets = [0.0] * N
    for i in range(1, N):
        offsets[i] = offsets[i - 1] + min_hs[i - 1] + eff_gap

    u_lo = bound_lo
    u_hi = max(u_lo, bound_hi - (offsets[-1] + min_hs[-1]))
    u_raw = [intervals[i][0] - offsets[i] for i in range(N)]

    blocks: List[List] = []
    for val in u_raw:
        blocks.append([val, 1])
        while len(blocks) >= 2 and (blocks[-2][0] / blocks[-2][1]) > (
            blocks[-1][0] / blocks[-1][1]
        ):
            b2 = blocks.pop()
            blocks[-1][0] += b2[0]
            blocks[-1][1] += b2[1]

    u_proj: List[float] = []
    for s_val, cnt in blocks:
        avg = max(u_lo, min(u_hi, s_val / cnt))
        u_proj.extend([avg] * cnt)

    starts = [u_proj[i] + offsets[i] for i in range(N)]
    out: List[List[float]] = []
    for i in range(N):
        y1 = starts[i]
        y2 = (starts[i + 1] - eff_gap) if i < N - 1 else bound_hi
        out.append([y1, y2])
    return out


def expand_parent_to_items(
    pg: ParentGroup,
    content_lines: List[dict],
) -> Dict[str, List[float]]:
    assert pg.bbox is not None
    px1, py1, px2, py2 = pg.bbox
    K = len(pg.items)
    if K == 1:
        return {pg.items[0].id: [px1, py1, px2, py2]}

    pw = px2 - px1
    ph = py2 - py1

    if K == 2 and pg.items[0].side_lr == "L" and pg.items[1].side_lr == "R":
        mid = (px1 + px2) * 0.5
        return {
            pg.items[0].id: [px1, py1, mid - MIN_HGAP * 0.5, py2],
            pg.items[1].id: [mid + MIN_HGAP * 0.5, py1, px2, py2],
        }

    sub_hits: Dict[int, dict] = {}
    for l in content_lines:
        bx1, by1, bx2, by2 = l["b"]
        if not (py1 - 0.010 <= by1 <= py2 + 0.008 and px1 - 0.02 <= bx1 <= px2):
            continue
        m = RE_SUB_LINE.match(l["t"])
        if m:
            sn = int(m.group(1))
            if sn not in sub_hits:
                sub_hits[sn] = l

    matched_subs = [
        (idx, sub_hits[it.sub_num])
        for idx, it in enumerate(pg.items)
        if it.sub_num is not None and it.sub_num in sub_hits
    ]

    # Case 2A: Same-row horizontal sub-items (e.g., 1A_p014 (1) and (2))
    if len(matched_subs) == K and pw >= K * MIN_BBOX_W + (K - 1) * MIN_HGAP:
        ys = [l["b"][1] for _, l in matched_subs]
        xs = [l["b"][0] for _, l in matched_subs]
        if (max(ys) - min(ys)) <= 0.038 and all(
            xs[i + 1] - xs[i] >= 0.16 for i in range(K - 1)
        ):
            splits = [px1]
            for i in range(1, K):
                sx = max(
                    splits[-1] + MIN_BBOX_W + MIN_HGAP,
                    min(px2 - (K - i) * (MIN_BBOX_W + MIN_HGAP), xs[i] - 0.014),
                )
                splits.append(sx)
            splits.append(px2)
            res = {}
            for i, it in enumerate(pg.items):
                cx1 = splits[i] + (MIN_HGAP * 0.5 if i > 0 else 0.0)
                cx2 = splits[i + 1] - (MIN_HGAP * 0.5 if i < K - 1 else 0.0)
                res[it.id] = [cx1, py1, cx2, py2]
            return res

    # Case 2B: 2x2 grid sub-items with (1)..(4) OCR markers
    if K == 4 and len(matched_subs) == 4 and pw >= 2 * MIN_BBOX_W + MIN_HGAP and ph >= 2 * MIN_BBOX_H + MIN_VGAP:
        xs = [l["b"][0] for _, l in matched_subs]
        ys = [l["b"][1] for _, l in matched_subs]
        if abs(ys[0] - ys[1]) <= 0.035 and abs(ys[2] - ys[3]) <= 0.035 and (ys[2] - ys[0]) >= 0.055:
            mid_x = max(
                px1 + MIN_BBOX_W + MIN_HGAP,
                min(px2 - MIN_BBOX_W - MIN_HGAP, min(xs[1], xs[3]) - 0.014),
            )
            mid_y = max(
                py1 + MIN_BBOX_H + MIN_VGAP,
                min(py2 - MIN_BBOX_H - MIN_VGAP, min(ys[2], ys[3]) - 0.010),
            )
            return {
                pg.items[0].id: [px1, py1, mid_x - MIN_HGAP * 0.5, mid_y - MIN_VGAP * 0.5],
                pg.items[1].id: [mid_x + MIN_HGAP * 0.5, py1, px2, mid_y - MIN_VGAP * 0.5],
                pg.items[2].id: [px1, mid_y + MIN_VGAP * 0.5, mid_x - MIN_HGAP * 0.5, py2],
                pg.items[3].id: [mid_x + MIN_HGAP * 0.5, mid_y + MIN_VGAP * 0.5, px2, py2],
            }

    # Case 2C: Vertically stacked sub-items when height fits
    if len(matched_subs) >= 2 and ph >= K * MIN_BBOX_H + (K - 1) * MIN_VGAP:
        ys = [l["b"][1] for _, l in matched_subs]
        if all(ys[i + 1] - ys[i] >= 0.025 for i in range(len(ys) - 1)):
            sub_y1s: List[Optional[float]] = [None] * K
            for idx, l in matched_subs:
                sub_y1s[idx] = py1 if idx == 0 else max(py1 + 0.02, l["b"][1] - 0.006)
            if sub_y1s[0] is None:
                sub_y1s[0] = py1
            for idx in range(1, K):
                if sub_y1s[idx] is None:
                    sub_y1s[idx] = py1 + ph * (idx / K)
            raw_ivs = [
                [sub_y1s[i], (sub_y1s[i + 1] - MIN_VGAP) if i < K - 1 else py2]
                for i in range(K)
            ]
            proj = project_vertical_intervals(
                raw_ivs,
                min_hs=[MIN_BBOX_H] * K,
                gap=min(TARGET_VGAP, max(MIN_VGAP, (ph - K * MIN_BBOX_H) / max(1, K - 1))),
                bound_lo=py1,
                bound_hi=py2,
            )
            return {pg.items[i].id: [px1, proj[i][0], px2, proj[i][1]] for i in range(K)}

    # Case 3A: 2x2 grid for K == 4 compact parent (e.g. 1A_p068 5-1..5-4)
    if K == 4 and pw >= 2 * MIN_BBOX_W + MIN_HGAP and ph >= 2 * MIN_BBOX_H + MIN_VGAP and ph < 0.34:
        mid_x = (px1 + px2) * 0.5
        mid_y = (py1 + py2) * 0.5
        return {
            pg.items[0].id: [px1, py1, mid_x - MIN_HGAP * 0.5, mid_y - MIN_VGAP * 0.5],
            pg.items[1].id: [mid_x + MIN_HGAP * 0.5, py1, px2, mid_y - MIN_VGAP * 0.5],
            pg.items[2].id: [px1, mid_y + MIN_VGAP * 0.5, mid_x - MIN_HGAP * 0.5, py2],
            pg.items[3].id: [mid_x + MIN_HGAP * 0.5, mid_y + MIN_VGAP * 0.5, px2, py2],
        }

    # Case 3B: K == 2 compact -> 2 columns
    if K == 2 and pw >= 2 * MIN_BBOX_W + MIN_HGAP and ph < 0.165:
        mid_x = (px1 + px2) * 0.5
        return {
            pg.items[0].id: [px1, py1, mid_x - MIN_HGAP * 0.5, py2],
            pg.items[1].id: [mid_x + MIN_HGAP * 0.5, py1, px2, py2],
        }

    # Case 3C: K == 3 compact -> 3 columns
    if K == 3 and pw >= 3 * MIN_BBOX_W + 2 * MIN_HGAP and ph < (3 * MIN_BBOX_H + 2 * MIN_VGAP):
        w_each = (pw - 2 * MIN_HGAP) / 3.0
        res = {}
        for i, it in enumerate(pg.items):
            cx1 = px1 + i * (w_each + MIN_HGAP)
            res[it.id] = [cx1, py1, cx1 + w_each, py2]
        return res

    # Case 3D: Vertical split
    if ph >= K * MIN_BBOX_H + (K - 1) * MIN_VGAP:
        vgap = min(TARGET_VGAP, max(MIN_VGAP, (ph - K * MIN_BBOX_H) / max(1, K - 1)))
        h_each = (ph - (K - 1) * vgap) / K
        res = {}
        for i, it in enumerate(pg.items):
            cy1 = py1 + i * (h_each + vgap)
            res[it.id] = [px1, cy1, px2, cy1 + h_each]
        return res

    # Case 3E: Compact grid fallback
    cols = min(K, max(2, int((pw + MIN_HGAP) // (MIN_BBOX_W + MIN_HGAP))))
    n_rows = math.ceil(K / cols)
    w_each = (pw - (cols - 1) * MIN_HGAP) / cols
    vgap = MIN_VGAP if n_rows > 1 else 0.0
    h_each = max(MIN_BBOX_H, (ph - (n_rows - 1) * vgap) / n_rows)
    res = {}
    for idx, it in enumerate(pg.items):
        r = idx // cols
        c = idx % cols
        cx1 = px1 + c * (w_each + MIN_HGAP)
        cy1 = py1 + r * (h_each + vgap)
        res[it.id] = [cx1, cy1, min(px2, cx1 + w_each), cy1 + h_each]
    return res


def boxes_overlap(a: Sequence[float], b: Sequence[float], tol: float = 0.0005) -> bool:
    return not (
        a[2] <= b[0] - tol
        or b[2] <= a[0] - tol
        or a[3] <= b[1] - tol
        or b[3] <= a[1] - tol
    )


def solve_page_bboxes(
    print_page: int,
    unit_title: str,
    lesson_title: str,
    items: List[DBItem],
    ocr_page: dict,
) -> Dict[str, List[float]]:
    raw_lines = ocr_page.get("ocr_lines", [])
    orange_markers = ocr_page.get("orange_markers", [])
    footer_y = ocr_page.get("footer_y")

    geom = detect_page_geometry(
        print_page, lesson_title, unit_title, raw_lines, orange_markers, footer_y
    )
    y_footer_top = geom["y_footer_top"]
    lian_badge = geom["lian_badge"]
    shi_badge = geom["shi_badge"]

    section_runs: List[Tuple[str, List[DBItem]]] = []
    for it in items:
        if not section_runs or section_runs[-1][0] != it.section:
            section_runs.append((it.section, [it]))
        else:
            section_runs[-1][1].append(it)

    S = len(section_runs)
    sec_bounds: List[List[float]] = []
    top_start = 0.085
    if S == 1:
        sec_name = section_runs[0][0]
        if sec_name == "lian" and lian_badge is not None and lian_badge[0] < 0.40:
            top_start = lian_badge[1] + 0.008
        elif (sec_name == "shi" or "试一试" in (lesson_title or "")) and shi_badge is not None and shi_badge[0] < 0.50:
            top_start = shi_badge[1] + 0.008
        sec_bounds.append([top_start, y_footer_top])
    else:
        cur_y = top_start
        for s_idx, (sec_name, sec_items) in enumerate(section_runs):
            if s_idx == 0:
                if sec_name == "lian" and lian_badge is not None and lian_badge[0] < 0.25:
                    cur_y = lian_badge[1] + 0.008
                elif sec_name == "shi" and shi_badge is not None and shi_badge[0] < 0.25:
                    cur_y = shi_badge[1] + 0.008
            if s_idx < S - 1:
                next_sec = section_runs[s_idx + 1][0]
                divider = None
                if next_sec == "lian" and lian_badge is not None:
                    divider = lian_badge
                elif next_sec == "shi" and shi_badge is not None:
                    divider = shi_badge

                if (
                    divider is not None
                    and divider[0] > cur_y + 0.075
                    and divider[1] < y_footer_top - 0.075
                ):
                    sec_bounds.append([cur_y, divider[0] - 0.012])
                    cur_y = divider[1] + 0.008
                else:
                    rem_items = sum(len(sr[1]) for sr in section_runs[s_idx:])
                    frac = len(sec_items) / max(1, rem_items)
                    split_y = cur_y + (y_footer_top - cur_y) * frac
                    sec_bounds.append([cur_y, split_y - TARGET_VGAP])
                    cur_y = split_y
            else:
                sec_bounds.append([cur_y, y_footer_top])

    all_bboxes: Dict[str, List[float]] = {}
    is_single_page = len(items) == 1
    for (sec_name, sec_items), (sy1, sy2) in zip(section_runs, sec_bounds):
        parents = group_items_into_parents(sec_items)
        anchor_section_parents(sec_name, parents, sy1, sy2, geom, orange_markers)
        layout_section_parents(parents, sy1, sy2, geom, is_single_item_page=is_single_page)
        for pg in parents:
            sub_map = expand_parent_to_items(pg, geom["content_lines"])
            all_bboxes.update(sub_map)

    ordered_ids = [it.id for it in items]
    cleaned: Dict[str, List[float]] = {}
    for item_id in ordered_ids:
        x1, y1, x2, y2 = all_bboxes[item_id]
        x1 = max(0.02, min(0.84, x1))
        x2 = max(x1 + MIN_BBOX_W, min(0.98, x2))
        y1 = max(0.03, min(0.92, y1))
        y2 = max(y1 + MIN_BBOX_H, min(0.96, y2))
        cleaned[item_id] = [r4(x1), r4(y1), r4(x2), r4(y2)]

    def has_violation(bmap: Dict[str, List[float]]) -> bool:
        bxs = [bmap[i] for i in ordered_ids]
        for b in bxs:
            if not (0.0 <= b[0] < b[2] <= 1.0 and 0.0 <= b[1] < b[3] <= 1.0):
                return True
            if (b[2] - b[0]) < MIN_BBOX_W - 1e-6 or (b[3] - b[1]) < MIN_BBOX_H - 1e-6:
                return True
        for a_i in range(len(bxs)):
            for b_i in range(a_i + 1, len(bxs)):
                if boxes_overlap(bxs[a_i], bxs[b_i], tol=0.0005):
                    return True
        return False

    if has_violation(cleaned):
        ivs = [[cleaned[i][1], cleaned[i][3]] for i in ordered_ids]
        proj = project_vertical_intervals(
            ivs,
            min_hs=[MIN_BBOX_H] * len(ordered_ids),
            gap=TARGET_VGAP,
            bound_lo=0.045,
            bound_hi=max(0.920, y_footer_top),
        )
        for idx, item_id in enumerate(ordered_ids):
            cleaned[item_id] = [
                r4(geom["page_x1"]),
                r4(proj[idx][0]),
                r4(geom["page_x2"]),
                r4(proj[idx][1]),
            ]
        for idx in range(len(ordered_ids) - 1):
            b_cur = cleaned[ordered_ids[idx]]
            b_nxt = cleaned[ordered_ids[idx + 1]]
            if b_cur[3] >= b_nxt[1] - 0.001:
                mid = r4((b_cur[3] + b_nxt[1]) * 0.5)
                b_cur[3] = r4(mid - 0.002)
                b_nxt[1] = r4(mid + 0.002)

    assert not has_violation(cleaned), f"Invariant violation on p{print_page}: {cleaned}"
    return cleaned


def validate_index(index_doc: dict) -> List[str]:
    errors: List[str] = []
    pages = index_doc["pages"]
    if len(pages) != index_doc["page_count"]:
        errors.append(f"page_count mismatch: {len(pages)} != {index_doc['page_count']}")
    total_items = sum(len(p["items"]) for p in pages)
    if total_items != index_doc["item_count"]:
        errors.append(f"item_count mismatch: {total_items} != {index_doc['item_count']}")

    seen_page_keys = set()
    seen_item_ids = set()
    for p in pages:
        pk = p["page_key"]
        if pk in seen_page_keys:
            errors.append(f"duplicate page_key: {pk}")
        seen_page_keys.add(pk)
        if not p["ocr_lines"]:
            errors.append(f"{pk}: empty ocr_lines")
        for l in p["ocr_lines"]:
            bx1, by1, bx2, by2 = l["b"]
            if not (0.0 <= bx1 < bx2 <= 1.0 and 0.0 <= by1 < by2 <= 1.0):
                errors.append(f"{pk}: invalid ocr line bbox {l['b']}")
        items = p["items"]
        if not items:
            errors.append(f"{pk}: empty items")
        for it in items:
            if it["id"] in seen_item_ids:
                errors.append(f"{pk}: duplicate item id {it['id']}")
            seen_item_ids.add(it["id"])
            x1, y1, x2, y2 = it["bbox"]
            if not (0.0 <= x1 < x2 <= 1.0 and 0.0 <= y1 < y2 <= 1.0):
                errors.append(f"{pk}/{it['id']}: bbox out of [0,1]: {it['bbox']}")
            if (x2 - x1) < MIN_BBOX_W - 1e-6:
                errors.append(f"{pk}/{it['id']}: width {x2-x1:.4f} < {MIN_BBOX_W}")
            if (y2 - y1) < MIN_BBOX_H - 1e-6:
                errors.append(f"{pk}/{it['id']}: height {y2-y1:.4f} < {MIN_BBOX_H}")
        for i in range(len(items)):
            for j in range(i + 1, len(items)):
                if boxes_overlap(items[i]["bbox"], items[j]["bbox"], tol=0.0):
                    errors.append(
                        f"{pk}: overlap between {items[i]['id']} {items[i]['bbox']} "
                        f"and {items[j]['id']} {items[j]['bbox']}"
                    )
    return errors


def build_index(force_ocr: bool = False, verify_report: bool = False) -> dict:
    t0 = time.time()
    conn = sqlite3.connect(str(DB_PATH))
    rows = conn.execute(
        """
        SELECT
            tm.book_id,
            tm.grade,
            tm.semester,
            tm.print_page,
            tm.pdf_page,
            tm.unit_title,
            tm.lesson_title,
            ci.id,
            tm.item_role,
            tm.item_number,
            ci.title,
            ci.normalized_stem
        FROM textbook_mappings tm
        JOIN canonical_items ci ON ci.id = tm.canonical_item_id
        WHERE ci.status = 'PUBLISHED' AND ci.engine_type = 'LIVE_GEN_3D'
        ORDER BY tm.book_id, tm.print_page, ci.id
        """
    ).fetchall()
    conn.close()

    pages_meta: Dict[Tuple[str, int], dict] = {}
    pages_by_book: Dict[str, List[int]] = {}
    for r in rows:
        book_id, grade, semester, print_page, pdf_page, unit_title, lesson_title = r[:7]
        key = (book_id, int(print_page))
        if key not in pages_meta:
            pages_meta[key] = {
                "page_key": f"{book_id}_p{int(print_page):03d}",
                "book_id": book_id,
                "grade": int(grade),
                "semester": semester,
                "print_page": int(print_page),
                "pdf_page": int(pdf_page),
                "unit_title": unit_title,
                "lesson_title": lesson_title,
                "db_items": [],
            }
            pages_by_book.setdefault(book_id, []).append(int(pdf_page))
        pages_meta[key]["db_items"].append(parse_db_item(r[7:]))

    ocr_map = load_or_run_ocr(pages_by_book, force_ocr=force_ocr)

    pages_out = []
    total_items = 0
    for key in sorted(pages_meta.keys()):
        pm = pages_meta[key]
        ocr_page = ocr_map[(pm["book_id"], pm["pdf_page"])]
        bboxes = solve_page_bboxes(
            print_page=pm["print_page"],
            unit_title=pm["unit_title"],
            lesson_title=pm["lesson_title"],
            items=pm["db_items"],
            ocr_page=ocr_page,
        )

        compact_ocr_lines = []
        for l in ocr_page.get("ocr_lines", []):
            bx1, by1, bx2, by2 = l["b"]
            bx1, by1, bx2, by2 = r3(bx1), r3(by1), r3(bx2), r3(by2)
            if bx2 <= bx1:
                bx2 = r3(min(1.0, bx1 + 0.002))
            if by2 <= by1:
                by2 = r3(min(1.0, by1 + 0.002))
            compact_ocr_lines.append({"t": l["t"], "b": [bx1, by1, bx2, by2]})

        items_out = []
        for it in pm["db_items"]:
            items_out.append(
                {
                    "id": it.id,
                    "item_number": it.item_number,
                    "title": it.title,
                    "bbox": bboxes[it.id],
                }
            )
        total_items += len(items_out)

        pages_out.append(
            {
                "page_key": pm["page_key"],
                "book_id": pm["book_id"],
                "grade": pm["grade"],
                "semester": pm["semester"],
                "print_page": pm["print_page"],
                "pdf_page": pm["pdf_page"],
                "unit_title": pm["unit_title"],
                "lesson_title": pm["lesson_title"],
                "ocr_lines": compact_ocr_lines,
                "items": items_out,
            }
        )

    index_doc = {
        "version": "1.0",
        "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "page_count": len(pages_out),
        "item_count": total_items,
        "pages": pages_out,
    }

    errors = validate_index(index_doc)
    if errors:
        print(f"[ERROR] Validation failed with {len(errors)} errors:", file=sys.stderr)
        for e in errors[:20]:
            print("  -", e, file=sys.stderr)
        sys.exit(1)

    compact_json = json.dumps(index_doc, ensure_ascii=False, separators=(",", ":"))
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(compact_json, encoding="utf-8")
    size_bytes = OUT_PATH.stat().st_size
    elapsed = time.time() - t0

    print(
        f"[OK] Wrote {OUT_PATH} | pages={len(pages_out)} | items={total_items} "
        f"| size={size_bytes:,} bytes ({size_bytes / 1024:.1f} KB) | elapsed={elapsed:.2f}s"
    )
    if size_bytes > 1_500_000:
        print(f"[WARN] File size {size_bytes} exceeds 1.5MB cap!", file=sys.stderr)
        sys.exit(2)

    if verify_report:
        print_verify_report(index_doc)

    return index_doc


def print_verify_report(index_doc: dict) -> None:
    pages_by_key = {p["page_key"]: p for p in index_doc["pages"]}
    p26 = pages_by_key["1A_p026"]
    print("\n=== SELF-CHECK: 1A_p026 (动物乐园) ===")
    print(f"pdf_page={p26['pdf_page']} | ocr_lines={len(p26['ocr_lines'])} | items={len(p26['items'])}")
    for it in p26["items"]:
        x1, y1, x2, y2 = it["bbox"]
        print(f"  {it['id']} | {it['item_number']:10s} | {it['title']:12s} | bbox={it['bbox']} (w={x2-x1:.3f}, h={y2-y1:.3f})")
    print("  Sample ocr_lines:")
    for l in p26["ocr_lines"][:10]:
        print(f"    {l['b']} {l['t']}")

    rng = random.Random(20261127)
    by_book: Dict[str, List[dict]] = {}
    for p in index_doc["pages"]:
        if p["page_key"] != "1A_p026":
            by_book.setdefault(p["book_id"], []).append(p)
    sampled = []
    for b, cnt in [("1A", 3), ("1B", 2), ("2A", 3), ("2B", 2)]:
        sampled.extend(rng.sample(by_book[b], cnt))

    print("\n=== RANDOM 10-PAGE AUDIT ACROSS 1A/1B/2A/2B ===")
    for p in sampled:
        print(f"\n[{p['page_key']}] pdf={p['pdf_page']} {p['lesson_title']} (ocr={len(p['ocr_lines'])}, items={len(p['items'])})")
        for it in p["items"]:
            x1, y1, x2, y2 = it["bbox"]
            print(f"  {it['id']} | {it['item_number']:12s} | {it['title']:14s} | {it['bbox']} (w={x2-x1:.3f}, h={y2-y1:.3f})")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Popbook BSDB 1A–2B textbook page OCR & bbox index.")
    parser.add_argument("--force-ocr", action="store_true", help="Re-run Swift PDFKit+Vision OCR for all 4 books")
    parser.add_argument("--verify-report", action="store_true", help="Print detailed 1A_p026 + 10-page verification report")
    args = parser.parse_args()
    build_index(force_ocr=args.force_ocr, verify_report=args.verify_report)


if __name__ == "__main__":
    main()
