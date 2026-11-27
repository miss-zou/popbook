#!/usr/bin/env python3
"""
Verification test suite for data/textbook_page_index.json (BSDB 1A–2B offline OCR & bbox index).
"""

import json
import sqlite3
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "popbook_bank.sqlite"
INDEX_PATH = ROOT / "data" / "textbook_page_index.json"


class TextbookPageIndexTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.raw_bytes = INDEX_PATH.read_bytes()
        cls.doc = json.loads(cls.raw_bytes.decode("utf-8"))
        cls.pages_by_key = {p["page_key"]: p for p in cls.doc["pages"]}

    def test_file_size_and_schema(self) -> None:
        self.assertLessEqual(len(self.raw_bytes), 1_500_000, "JSON must stay <= 1.5MB")
        self.assertEqual(self.doc["version"], "1.0")
        self.assertTrue(self.doc["generated_at"].endswith("Z"))
        self.assertEqual(self.doc["page_count"], 334)
        self.assertEqual(self.doc["item_count"], 1054)
        self.assertEqual(len(self.doc["pages"]), 334)

    def test_exact_sqlite_parity(self) -> None:
        conn = sqlite3.connect(str(DB_PATH))
        db_rows = conn.execute(
            """
            SELECT tm.book_id, tm.grade, tm.semester, tm.print_page, tm.pdf_page,
                   tm.unit_title, tm.lesson_title, ci.id, tm.item_number, ci.title
            FROM textbook_mappings tm
            JOIN canonical_items ci ON ci.id = tm.canonical_item_id
            WHERE ci.status = 'PUBLISHED' AND ci.engine_type = 'LIVE_GEN_3D'
            ORDER BY tm.book_id, tm.print_page, ci.id
            """
        ).fetchall()
        conn.close()

        self.assertEqual(len(db_rows), 1054)
        db_pages = {}
        for r in db_rows:
            pk = f"{r[0]}_p{int(r[3]):03d}"
            db_pages.setdefault(pk, []).append(r)

        self.assertEqual(set(db_pages.keys()), set(self.pages_by_key.keys()))
        for pk, rows in db_pages.items():
            p = self.pages_by_key[pk]
            self.assertEqual(p["book_id"], rows[0][0])
            self.assertEqual(p["grade"], rows[0][1])
            self.assertEqual(p["semester"], rows[0][2])
            self.assertEqual(p["print_page"], rows[0][3])
            self.assertEqual(p["pdf_page"], rows[0][4])
            self.assertEqual(p["unit_title"], rows[0][5])
            self.assertEqual(p["lesson_title"], rows[0][6])
            self.assertEqual([it["id"] for it in p["items"]], [r[7] for r in rows])
            self.assertEqual([it["item_number"] for it in p["items"]], [r[8] for r in rows])
            self.assertEqual([it["title"] for it in p["items"]], [r[9] for r in rows])

    def test_all_pages_ocr_and_bbox_invariants(self) -> None:
        for p in self.doc["pages"]:
            pk = p["page_key"]
            self.assertGreater(len(p["ocr_lines"]), 0, f"{pk}: empty ocr_lines")
            for l in p["ocr_lines"]:
                self.assertIsInstance(l["t"], str)
                self.assertGreater(len(l["t"]), 0)
                bx1, by1, bx2, by2 = l["b"]
                self.assertTrue(0.0 <= bx1 < bx2 <= 1.0, f"{pk}: bad ocr x {l['b']}")
                self.assertTrue(0.0 <= by1 < by2 <= 1.0, f"{pk}: bad ocr y {l['b']}")

            items = p["items"]
            self.assertGreater(len(items), 0, f"{pk}: empty items")
            for it in items:
                x1, y1, x2, y2 = it["bbox"]
                self.assertTrue(0.0 <= x1 < x2 <= 1.0, f"{pk}/{it['id']}: x out of range")
                self.assertTrue(0.0 <= y1 < y2 <= 1.0, f"{pk}/{it['id']}: y out of range")
                self.assertGreaterEqual(x2 - x1, 0.15 - 1e-6, f"{pk}/{it['id']}: width < 0.15")
                self.assertGreaterEqual(y2 - y1, 0.06 - 1e-6, f"{pk}/{it['id']}: height < 0.06")

            # Strict pairwise zero-overlap
            for i in range(len(items)):
                a = items[i]["bbox"]
                for j in range(i + 1, len(items)):
                    b = items[j]["bbox"]
                    separated = (a[2] <= b[0]) or (b[2] <= a[0]) or (a[3] <= b[1]) or (b[3] <= a[1])
                    self.assertTrue(
                        separated,
                        f"{pk}: overlap between {items[i]['id']} {a} and {items[j]['id']} {b}",
                    )

    def test_1a_p026_animal_park_anchor_precision(self) -> None:
        p26 = self.pages_by_key["1A_p026"]
        self.assertEqual(p26["pdf_page"], 30)
        self.assertEqual(p26["lesson_title"], "动物乐园")
        self.assertGreaterEqual(len(p26["ocr_lines"]), 15)
        self.assertEqual(len(p26["items"]), 5)

        # Verify item 1 (例题) sits cleanly above 练一练 (~0.269)
        b0 = p26["items"][0]["bbox"]
        self.assertLess(b0[1], 0.105)
        self.assertLess(b0[3], 0.268)

        # Verify items 2..5 (exercises 1..4) are strictly vertically ordered with >= 0.011 gap
        for idx in range(1, 5):
            prev_b = p26["items"][idx - 1]["bbox"]
            cur_b = p26["items"][idx]["bbox"]
            self.assertGreaterEqual(cur_b[1] - prev_b[3], 0.011)

        # Verify last item reaches footer top (~0.92)
        b_last = p26["items"][4]["bbox"]
        self.assertGreaterEqual(b_last[3], 0.90)
        self.assertLessEqual(b_last[3], 0.93)


if __name__ == "__main__":
    unittest.main(verbosity=2)
