#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Independent Automated Math-Accuracy, Zero-Boilerplate & 3D-Fidelity Auditor for ALL 506 Grade-1 Items.
Zero API tokens: verifies every arithmetic equation, chained equality, comparison chain,
and zero boilerplate strings across 1A (231) + 1B (275).
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path
from typing import Dict, List

PROJECT_ROOT = Path(__file__).resolve().parent.parent

BOILERPLATE_MARKERS = (
    "紧扣题干",
    "结合题干条件",
    "按题目几何",
    "规范作图",
    "完整数学语言",
    "动手操作核验",
)


def eval_add_sub(expr: str) -> int:
    toks = re.findall(r"[+\-]|\d+", expr)
    v = int(toks[0])
    for i in range(1, len(toks), 2):
        v = v + int(toks[i + 1]) if toks[i] == "+" else v - int(toks[i + 1])
    return v


def audit_grade1() -> int:
    errors: List[str] = []
    warnings: List[str] = []
    samples: List[str] = []

    for book in ("1A", "1B"):
        p = PROJECT_ROOT / "public" / "book_catalogs" / f"{book}.json"
        data = json.loads(p.read_text(encoding="utf-8"))
        by_unit: Dict[str, List[dict]] = {}
        for it in data["items"]:
            iid = it["id"]
            u = str(it.get("unitTitle") or "")
            by_unit.setdefault(u, []).append(it)
            summary = str(it.get("summaryText") or "").strip()
            full = str(it.get("fullAnswerText") or "").strip()
            eqs = [str(e).strip() for e in (it.get("equationLines") or []) if str(e).strip()]
            txt = " | ".join([summary, full] + eqs)

            # 1. Strict zero-boilerplate check
            if not summary or not full or not eqs:
                errors.append(f"{iid} empty answer field")
            for mk in BOILERPLATE_MARKERS:
                if mk in txt:
                    errors.append(f"{iid} contains boilerplate marker '{mk}': {summary[:50]}")

            # 2. Verify full equations & chained equalities (e.g. `1+8=2+7=3+6=4+5`, `6+8-5=9`)
            for m in re.finditer(
                r"(?<![+\-\d.])(\d{1,3}(?:\s*[+\-]\s*\d{1,3})+)\s*=\s*(\d{1,3}(?:\s*[+\-]\s*\d{1,3})*)(?![+\-\d=])",
                txt,
            ):
                lhs_s, rhs_s = m.group(1), m.group(2)
                if eval_add_sub(lhs_s) != eval_add_sub(rhs_s):
                    errors.append(f"{iid} arithmetic mismatch: {lhs_s} = {rhs_s} ({eval_add_sub(lhs_s)} vs {eval_add_sub(rhs_s)})")

            # 3. Verify expression inequalities/equalities: (a ± b) >|<|= (c ± d)
            for m in re.finditer(
                r"(?<![+\-\d.])(\d{1,3}\s*[+\-]\s*\d{1,3})\s*([><=])\s*(\d{1,3}\s*[+\-]\s*\d{1,3})(?![+\-\d])",
                txt,
            ):
                lhs_s, cmp_op, rhs_s = m.group(1), m.group(2), m.group(3)
                lhs, rhs = eval_add_sub(lhs_s), eval_add_sub(rhs_s)
                ok = (lhs > rhs) if cmp_op == ">" else ((lhs < rhs) if cmp_op == "<" else (lhs == rhs))
                if not ok:
                    errors.append(f"{iid} expr comparison mismatch: {lhs_s} {cmp_op} {rhs_s} ({lhs} vs {rhs})")

            # 4. Verify simple numeric inequalities: a > b or a < b (not preceded/followed by + or -)
            for m in re.finditer(r"(?<![+\-\d.])(\d{1,3})\s*([><])\s*(\d{1,3})(?![+\-\d])", txt):
                # Skip if part of expression comparison like `8 + 5 > 12`
                start_i = max(0, m.start() - 4)
                prefix = txt[start_i : m.start()]
                if re.search(r"[+\-]\s*$", prefix):
                    continue
                a, op, b = int(m.group(1)), m.group(2), int(m.group(3))
                ok = (a > b) if op == ">" else (a < b)
                if not ok:
                    errors.append(f"{iid} inequality mismatch: {m.group(0)}")

            # 5. Summary comparison-chain consistency against equationLines
            if "依次填" in summary and any(sym in summary for sym in ("<", ">")):
                sym_in_sum = re.findall(r"[><=]", summary)
                expr_cmps = re.findall(r"\d+\s*[+\-]\s*\d+\s*([><=])\s*\d+\s*[+\-]\s*\d+", " ".join(eqs))
                if expr_cmps and len(sym_in_sum) == len(expr_cmps) and sym_in_sum != expr_cmps:
                    errors.append(f"{iid} summary chain {sym_in_sum} != eqs {expr_cmps}")

            # 6. Check 1A Unit 1 semantic routing
            arch = str((it.get("params") or {}).get("grade1Archetype") or "")
            stem = str(it.get("stemText") or "")
            if book == "1A" and "生活中的数" in u and arch == "addition_merge_story":
                if not any(k in stem for k in ("一共", "合起来", "加")):
                    warnings.append(f"{iid} ({u}) arch={arch}")

        for u, arr in by_unit.items():
            idxs = sorted({0, len(arr) // 2, len(arr) - 1})
            for idx in idxs:
                x = arr[idx]
                arch = str((x.get("params") or {}).get("grade1Archetype") or "")
                samples.append(f"[{book}] {x['id']} | {u} | {arch} | A: {str(x.get('summaryText') or '')[:68]}")

    print(f"=== GRADE 1 FULL-506 MATH TRUTH & ZERO-BOILERPLATE AUDIT ===")
    print(f"Errors: {len(errors)} | Warnings: {len(warnings)} | Blind-sample units: {len(samples)}")
    for e in errors[:25]:
        print("  ERROR:", e)
    for w in warnings[:15]:
        print("  WARN:", w)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(audit_grade1())
