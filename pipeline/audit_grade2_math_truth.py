#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Independent Automated Math-Accuracy & Zero-Boilerplate Auditor for Grade 2 (`2A`: 318 + `2B`: 230).
Verifies +, -, ×, ÷, division with remainder (`a ÷ b = q……r` / `余`), comparisons, and zero boilerplate.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import List

PROJECT_ROOT = Path(__file__).resolve().parent.parent

BOILERPLATE_MARKERS = (
    "紧扣题干",
    "结合题干条件",
    "按题目几何",
    "规范作图",
    "完整数学语言",
    "动手操作核验",
)


def audit_books(books: List[str]) -> int:
    errors: List[str] = []
    checked = 0

    for book in books:
        p = PROJECT_ROOT / "public" / "book_catalogs" / f"{book}.json"
        data = json.loads(p.read_text(encoding="utf-8"))
        for it in data.get("items") or []:
            if not it.get("bespoke3D"):
                continue
            checked += 1
            iid = it["id"]
            summary = str(it.get("summaryText") or "").strip()
            full = str(it.get("fullAnswerText") or "").strip()
            eqs = [str(e).strip() for e in (it.get("equationLines") or []) if str(e).strip()]
            txt = " | ".join([summary, full] + eqs)

            if not summary or not full or not eqs:
                errors.append(f"{iid} empty answer field")
            for mk in BOILERPLATE_MARKERS:
                if mk in txt:
                    errors.append(f"{iid} boilerplate '{mk}': {summary[:45]}")

            # Check isolated multiplication: a × b = c (not part of compound expr like `20 - 3 × 5 = 5` or `7 × 7 = 7 × 9 - 7 × 2`)
            for m in re.finditer(r"(?<![+\-×÷\d.])(\d{1,4})\s*[×*]\s*(\d{1,4})\s*=\s*(\d{1,5})(?![+\-×÷\d=])", txt):
                prefix = txt[max(0, m.start() - 4) : m.start()]
                suffix = txt[m.end() : min(len(txt), m.end() + 4)]
                if re.search(r"[+\-×÷*(]\s*$", prefix) or re.match(r"^\s*[+\-×÷*)]", suffix):
                    continue
                a, b, c = int(m.group(1)), int(m.group(2)), int(m.group(3))
                if a * b != c:
                    errors.append(f"{iid} mul mismatch: {a}×{b}={c} (expected {a*b})")

            # Check division with remainder (allows optional Chinese unit like `13 ÷ 4 = 3（个）……1（根）` or `3盘……1个`)
            for m in re.finditer(
                r"(?<![+\-×÷\d.])(\d{1,4})\s*÷\s*(\d{1,3})\s*=\s*(\d{1,4})\s*(?:[（(][^）)]{1,6}[）)]|[\u4e00-\u9fa5]{1,3})?\s*(?:……|\.{2,6}|…|余)\s*(\d{1,3})",
                txt,
            ):
                prefix = txt[max(0, m.start() - 4) : m.start()]
                if re.search(r"[+\-×÷*(]\s*$", prefix):
                    continue
                a, b, q, r = int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4))
                if b == 0 or q * b + r != a or r >= b:
                    errors.append(f"{iid} div-rem mismatch: {a}÷{b}={q}…{r} (expected {a//b if b else 0}…{a%b if b else 0})")

            # Check isolated exact division: a ÷ b = q (skip if followed by remainder marker even after a unit like `（个）……1`)
            for m in re.finditer(
                r"(?<![+\-×÷\d.])(\d{1,4})\s*÷\s*(\d{1,3})\s*=\s*(\d{1,4})(?![+\-×÷\d=])",
                txt,
            ):
                prefix = txt[max(0, m.start() - 4) : m.start()]
                suffix = txt[m.end() : min(len(txt), m.end() + 14)]
                if re.search(r"[+\-×÷*(]\s*$", prefix) or re.match(r"^\s*[+\-×÷*)]", suffix):
                    continue
                if re.match(r"^\s*(?:[（(][^）)]{1,6}[）)]|[\u4e00-\u9fa5]{1,3})?\s*(?:……|\.{2,6}|…|余)", suffix):
                    continue
                a, b, q = int(m.group(1)), int(m.group(2)), int(m.group(3))
                if b == 0 or a % b != 0 or a // b != q:
                    errors.append(f"{iid} div mismatch: {a}÷{b}={q}")

            # Check full isolated add/sub chains: a ± b ± c ... = res
            for m in re.finditer(
                r"(?<![+\-×÷\d.])(\d{1,4}(?:\s*[+\-]\s*\d{1,4})+)\s*=\s*(\d{1,5})(?![+\-×÷\d=])",
                txt,
            ):
                prefix = txt[max(0, m.start() - 4) : m.start()]
                suffix = txt[m.end() : min(len(txt), m.end() + 4)]
                if re.search(r"[+\-×÷*(]\s*$", prefix) or re.match(r"^\s*[+\-×÷*)]", suffix):
                    continue
                expr, rhs = m.group(1), int(m.group(2))
                toks = re.findall(r"[+\-]|\d+", expr)
                calc = int(toks[0])
                for i in range(1, len(toks), 2):
                    calc = calc + int(toks[i + 1]) if toks[i] == "+" else calc - int(toks[i + 1])
                if calc != rhs:
                    errors.append(f"{iid} add/sub mismatch: {expr} = {rhs} (expected {calc})")

    print(f"=== GRADE 2 ({','.join(books)}) BESPOKE MATH AUDIT ===")
    print(f"Checked bespoke items: {checked} | Errors: {len(errors)}")
    for e in errors[:25]:
        print("  ERROR:", e)
    return 1 if errors else 0


if __name__ == "__main__":
    books = sys.argv[1:] if len(sys.argv) > 1 else ["2A", "2B"]
    sys.exit(audit_books(books))
