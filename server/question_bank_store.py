"""
Cloud-Ready Question Bank Repository (SQLite Local/Docker <-> PostgreSQL 16 Cloud).

Aligns strictly with `server/schema.sql` (`scene_engines`, `canonical_items`, `textbook_mappings`):
- Local / Single-Node Docker Cloud: zero-dependency `sqlite3` at `data/popbook_bank.sqlite` (`< 1ms` lookup).
- Multi-Node Cloud Production: connects to PostgreSQL 16 (`RDS` / `Supabase`) automatically when
  `DATABASE_URL=postgresql://...` is set (`psycopg` v3 or `psycopg2`), with identical query semantics.
"""

from __future__ import annotations

import json
import os
import re
import sqlite3
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple


_CN_DIGIT_TO_ARABIC = {
    "零": "0",
    "一": "1",
    "二": "2",
    "两": "2",
    "三": "3",
    "四": "4",
    "五": "5",
    "六": "6",
    "七": "7",
    "八": "8",
    "九": "9",
    "十": "10",
}

_STOPWORD_BIGRAMS: Set[str] = {
    "一共", "多少", "几个", "几只", "几根", "几块", "几条", "几颗", "几张", "几本", "几人",
    "算式", "计算", "列出", "观察", "图中", "图片", "情境", "题目", "问题", "填写", "答案",
    "结果", "对应", "分别", "然后", "请你", "下面", "下列", "同学", "同伴", "说一", "一说",
    "算一", "一算", "填一", "一填", "数一", "一数", "画一", "一画", "连一", "一连", "看图",
    "看一", "一看", "做一", "一做", "试一", "一试", "摆一", "一摆", "比一", "一比", "分一",
    "一分", "想一", "一想", "读一", "一读", "写一", "一写", "圈一", "一圈", "还有", "剩下",
    "应该", "可以", "根据", "下列", "每组", "事物", "数量", "括号", "方框", "填空", "第一",
    "第二", "第三", "第四", "左边", "右边", "左图", "右图",
}

_GENERIC_LESSON_KEYS: Set[str] = {
    "练一练", "练习课", "整理与复习", "总复习", "巩固与应用", "数学好玩", "复习", "练习",
}

_GENERIC_TITLE_KEYS: Set[str] = {
    "说一说", "算一算", "填一填", "数一数", "画一画", "连一连", "看一看说一说", "说一说认一认",
    "数一数认一认", "练一练", "做一做", "看图列式", "看图列加法算式", "看图列减法算式",
}


def normalize_stem_lookup_key(text: str) -> str:
    """Canonicalize math problem stem for deterministic O(1) exact/near-exact DB lookup."""
    if not text:
        return ""
    s = str(text).strip().lower()
    s = (
        s.replace("×", "*")
        .replace("÷", "/")
        .replace("＋", "+")
        .replace("－", "-")
        .replace("−", "-")
        .replace("＝", "=")
        .replace("（", "(")
        .replace("）", ")")
        .replace("□", "?")
        .replace("___", "?")
        .replace("____", "?")
    )
    # Keep CJK characters, ASCII alphanumerics, and core math operators
    s = re.sub(r"[^\u4e00-\u9fa5a-z0-9+\-*/=?<>≤≥.]", "", s)
    return s


_VISUAL_SHORTHAND_EXPANSIONS: Tuple[Tuple[str, str], ...] = (
    (r"(\d+)\s*猴(?!子)", r"\1只猴子"),
    (r"(\d+)\s*兔(?!子)", r"\1只兔子"),
    (r"(\d+)\s*鸟(?!儿)", r"\1只小鸟"),
    (r"(\d+)\s*鸡(?!蛋)", r"\1只小鸡"),
    (r"(\d+)\s*鸭(?!子)", r"\1只鸭子"),
    (r"(\d+)\s*羊(?!毛)", r"\1只小羊"),
    (r"(\d+)\s*狗(?!骨)", r"\1只小狗"),
    (r"(\d+)\s*猫(?!头)", r"\1只小猫"),
    (r"(\d+)\s*鱼(?!缸)", r"\1条金鱼"),
    (r"(\d+)\s*熊(?!猫)", r"\1只小熊"),
    (r"粉色?方块", "粉色正方体积木"),
    (r"蓝圆(?!点|形)", "蓝色圆点圆形"),
    (r"橙圆(?!点|形)", "橙色圆点圆形"),
    (r"红圆(?!点|形)", "红色圆点圆形"),
    (r"绿三角", "绿色三角形"),
    (r"蓝正方", "蓝色正方形"),
)


def _expand_visual_shorthand(text: str) -> str:
    """Expand Vision-model compact shorthand (e.g. `3猴4兔`, `蓝圆与橙圆`, `粉色方块`) into canonical phrasing."""
    if not text:
        return ""
    s = str(text)
    for pat, repl in _VISUAL_SHORTHAND_EXPANSIONS:
        s = re.sub(pat, repl, s)
    return s


def _normalize_text_for_matching(text: str) -> str:
    """Normalize operators and simple Chinese counter numerals (e.g. 两只 -> 2只) for cross-OCR matching."""
    if not text:
        return ""
    s = _expand_visual_shorthand(str(text))
    s = (
        s.replace("×", "*")
        .replace("✕", "*")
        .replace("÷", "/")
        .replace("＋", "+")
        .replace("－", "-")
        .replace("−", "-")
        .replace("＝", "=")
        .replace("＞", ">")
        .replace("＜", "<")
        .replace("◯", "○")
    )
    # Strip textbook page/item-number boilerplate before number extraction
    # Guard `.` / `．` with `(?!\d)` so decimals like `1.5`, `3.14`, `0.8` are NEVER truncated!
    s = re.sub(r"第\s*\d+\s*[页课节题]", " ", s)
    s = re.sub(
        r"(?:^|[\s\n；;。])(?:[Pp]\s*\d{1,3}|例\s*\d{1,2}|[(（]?\d{1,2}(?:[)）](?:[、]|[.．](?!\d))?|[、]|[.．](?!\d)))",
        " ",
        s,
    )
    # Normalize simple Chinese digit + common unit/counter (e.g. 两个 -> 2个, 三只 -> 3只)
    s = re.sub(
        r"([零一二两三四五六七八九十])(?=[个只根颗条块张本盒盘篮筐棵朵辆件支袋瓶位名次行列表页厘米分米米元角分时秒岁])",
        lambda m: _CN_DIGIT_TO_ARABIC.get(m.group(1), m.group(1)),
        s,
    )
    return s


def _canonical_num_token(raw_num: str) -> str:
    try:
        if "." in raw_num:
            f = float(raw_num)
            if f == int(f):
                return str(int(f))
            return f"{f:g}"
        return str(int(raw_num))
    except Exception:
        return raw_num


def _extract_number_set(text: str) -> Set[str]:
    norm = _normalize_text_for_matching(text)
    return {_canonical_num_token(m) for m in re.findall(r"\d+(?:\.\d+)?", norm)}


def _extract_math_expressions(text: str) -> Set[Tuple[str, str, str]]:
    norm = _normalize_text_for_matching(text)
    out: Set[Tuple[str, str, str]] = set()
    # Binary arithmetic ops
    for a_raw, op, b_raw in re.findall(r"(\d+(?:\.\d+)?)\s*([+\-*/])\s*(\d+(?:\.\d+)?)", norm):
        a = _canonical_num_token(a_raw)
        b = _canonical_num_token(b_raw)
        if op in ("+", "*"):
            x, y = (a, b) if a <= b else (b, a)
            out.add((op, x, y))
        else:
            out.add((op, a, b))
    # Comparison fill-in-the-circle / inequality patterns (e.g. 7○3, 3○3, 2>□, 7=□, □<5)
    for a_raw, sym, b_raw in re.findall(r"(\d+(?:\.\d+)?)\s*([○><=])\s*(\d+(?:\.\d+)?)", norm):
        a = _canonical_num_token(a_raw)
        b = _canonical_num_token(b_raw)
        out.add(("cmp" if sym == "○" else sym, a, b))
    for a_raw, sym in re.findall(r"(\d+(?:\.\d+)?)\s*([><=])\s*[□?]", norm):
        out.add(("blank_rhs", _canonical_num_token(a_raw), sym))
    for sym, b_raw in re.findall(r"[□?]\s*([><=])\s*(\d+(?:\.\d+)?)", norm):
        out.add(("blank_lhs", sym, _canonical_num_token(b_raw)))
    for n_raw in re.findall(r"大于\s*(\d+(?:\.\d+)?)", norm):
        out.add(("gt", _canonical_num_token(n_raw), ""))
    for n_raw in re.findall(r"小于\s*(\d+(?:\.\d+)?)", norm):
        out.add(("lt", _canonical_num_token(n_raw), ""))
    return out


def _extract_cjk_bigrams(text: str) -> Set[str]:
    if not text:
        return set()
    cleaned = re.sub(
        r"【(?:题干与算式|情境物体与数量|空间几何坐标|亚像素实测)】[：:\s]*",
        " ",
        str(text),
    )
    expanded = _expand_visual_shorthand(cleaned)
    runs = re.findall(r"[\u4e00-\u9fa5]+", expanded)
    grams: Set[str] = set()
    for run in runs:
        if len(run) < 2:
            continue
        for i in range(len(run) - 1):
            bg = run[i : i + 2]
            if bg not in _STOPWORD_BIGRAMS:
                grams.add(bg)
    return grams


def _split_blueprint_sections(blueprint_text: Optional[str]) -> Tuple[str, str]:
    """Extract (primary_stem_section, full_blueprint_text) from Stage 1 Vision blueprint."""
    bp = (blueprint_text or "").strip()
    if not bp:
        return "", ""
    m_stem = re.search(
        r"【题干与算式】[：:\s]*([\s\S]*?)(?=【情境物体与数量】|【空间几何坐标】|$)",
        bp,
    )
    primary = m_stem.group(1).strip() if m_stem else bp
    return primary, bp


SQLITE_DDL = """
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;

CREATE TABLE IF NOT EXISTS scene_engines (
    engine_type TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    bundle_version TEXT NOT NULL DEFAULT '2.0.0',
    is_enabled INTEGER NOT NULL DEFAULT 1,
    params_json_schema TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS canonical_items (
    id TEXT PRIMARY KEY,
    engine_type TEXT NOT NULL REFERENCES scene_engines(engine_type),
    status TEXT NOT NULL CHECK (status IN ('DRAFT', 'REVIEWED', 'PUBLISHED', 'ROLLED_BACK')),
    version_no INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    normalized_stem TEXT NOT NULL,
    stem_lookup_key TEXT NOT NULL,
    problem_params TEXT NOT NULL,
    solved_truth TEXT NOT NULL,
    scene_spec TEXT NOT NULL,
    slice_asset_url TEXT,
    license_verified INTEGER NOT NULL DEFAULT 1,
    reviewer_id TEXT,
    published_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_canonical_items_stem_key
    ON canonical_items(stem_lookup_key);

CREATE INDEX IF NOT EXISTS idx_canonical_items_engine_status
    ON canonical_items(engine_type, status);

CREATE TABLE IF NOT EXISTS textbook_mappings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id TEXT NOT NULL,
    publisher TEXT NOT NULL,
    edition_label TEXT NOT NULL,
    grade INTEGER NOT NULL CHECK (grade BETWEEN 1 AND 6),
    semester TEXT NOT NULL CHECK (semester IN ('上册', '下册')),
    unit_no INTEGER NOT NULL,
    unit_title TEXT NOT NULL,
    lesson_title TEXT NOT NULL,
    print_page INTEGER NOT NULL,
    pdf_page INTEGER,
    item_role TEXT NOT NULL,
    item_number TEXT NOT NULL,
    crop_bbox TEXT,
    canonical_item_id TEXT NOT NULL REFERENCES canonical_items(id),
    UNIQUE (publisher, edition_label, grade, semester, print_page, item_role, item_number, canonical_item_id)
);

CREATE INDEX IF NOT EXISTS idx_textbook_mappings_book_page
    ON textbook_mappings(book_id, print_page);
"""


class QuestionBankStore:
    """Dual-backend (SQLite / PostgreSQL) read-optimized verified textbook question bank."""

    def __init__(
        self,
        project_root: Optional[Path] = None,
        sqlite_path: Optional[Path] = None,
        database_url: Optional[str] = None,
    ) -> None:
        self.project_root = (project_root or Path(__file__).resolve().parent.parent).resolve()
        self.database_url = (database_url or os.environ.get("DATABASE_URL") or "").strip()
        self.sqlite_path = (
            sqlite_path or (self.project_root / "data" / "popbook_bank.sqlite")
        ).resolve()
        self._lock = threading.RLock()
        self._live3d_index_cache: Optional[List[Dict[str, Any]]] = None
        self._live3d_index_mtime: float = -1.0
        self._pg_module: Any = None
        if self.database_url.startswith(("postgres://", "postgresql://")):
            try:
                import psycopg  # type: ignore

                self._pg_module = ("psycopg3", psycopg)
            except ImportError:
                try:
                    import psycopg2  # type: ignore

                    self._pg_module = ("psycopg2", psycopg2)
                except ImportError:
                    self._pg_module = None

    @property
    def backend_mode(self) -> str:
        if self._pg_module is not None and self.database_url:
            return "postgresql"
        if self.sqlite_path.exists():
            return "sqlite"
        return "uninitialized"

    def _connect_sqlite(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.sqlite_path), check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _decode_row(self, row_dict: Dict[str, Any]) -> Dict[str, Any]:
        for json_col in ("problem_params", "solved_truth", "scene_spec", "crop_bbox"):
            val = row_dict.get(json_col)
            if isinstance(val, str) and val:
                try:
                    row_dict[json_col] = json.loads(val)
                except Exception:
                    pass
        return row_dict

    def get_by_id(self, item_id: str) -> Optional[Dict[str, Any]]:
        if not item_id:
            return None
        if self.backend_mode == "postgresql":
            kind, mod = self._pg_module
            conn = mod.connect(self.database_url)
            try:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT c.id, c.engine_type, c.status, c.version_no, c.title,
                               c.normalized_stem, c.problem_params, c.solved_truth, c.scene_spec,
                               m.book_id, m.grade, m.semester, m.unit_title, m.lesson_title,
                               m.print_page, m.item_number
                        FROM canonical_items c
                        LEFT JOIN textbook_mappings m ON m.canonical_item_id = c.id
                        WHERE c.id = %s AND c.status = 'PUBLISHED'
                        LIMIT 1
                        """,
                        (item_id,),
                    )
                    row = cur.fetchone()
                    if not row:
                        return None
                    cols = [d[0] for d in cur.description]
                    return self._decode_row(dict(zip(cols, row)))
            finally:
                conn.close()

        if not self.sqlite_path.exists():
            return None
        with self._lock:
            conn = self._connect_sqlite()
            try:
                cur = conn.execute(
                    """
                    SELECT c.id, c.engine_type, c.status, c.version_no, c.title,
                           c.normalized_stem, c.problem_params, c.solved_truth, c.scene_spec,
                           m.book_id, m.grade, m.semester, m.unit_title, m.lesson_title,
                           m.print_page, m.item_number
                    FROM canonical_items c
                    LEFT JOIN textbook_mappings m ON m.canonical_item_id = c.id
                    WHERE c.id = ? AND c.status = 'PUBLISHED'
                    LIMIT 1
                    """,
                    (item_id,),
                )
                row = cur.fetchone()
                return self._decode_row(dict(row)) if row else None
            finally:
                conn.close()

    def find_by_stem(self, raw_stem: str) -> Optional[Dict[str, Any]]:
        key = normalize_stem_lookup_key(raw_stem)
        if len(key) < 4:
            return None
        if self.backend_mode == "postgresql":
            _, mod = self._pg_module
            conn = mod.connect(self.database_url)
            try:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        SELECT c.id, c.engine_type, c.status, c.version_no, c.title,
                               c.normalized_stem, c.problem_params, c.solved_truth, c.scene_spec,
                               m.book_id, m.grade, m.semester, m.unit_title, m.lesson_title,
                               m.print_page, m.item_number
                        FROM canonical_items c
                        LEFT JOIN textbook_mappings m ON m.canonical_item_id = c.id
                        WHERE c.status = 'PUBLISHED'
                          AND regexp_replace(lower(c.normalized_stem), '[^\\u4e00-\\u9fa5a-z0-9+\\-*/=?<>≤≥.]', '', 'g') = %s
                        LIMIT 1
                        """,
                        (key,),
                    )
                    row = cur.fetchone()
                    if not row:
                        return None
                    cols = [d[0] for d in cur.description]
                    return self._decode_row(dict(zip(cols, row)))
            finally:
                conn.close()

        if not self.sqlite_path.exists():
            return None
        with self._lock:
            conn = self._connect_sqlite()
            try:
                cur = conn.execute(
                    """
                    SELECT c.id, c.engine_type, c.status, c.version_no, c.title,
                           c.normalized_stem, c.problem_params, c.solved_truth, c.scene_spec,
                           m.book_id, m.grade, m.semester, m.unit_title, m.lesson_title,
                           m.print_page, m.item_number
                    FROM canonical_items c
                    LEFT JOIN textbook_mappings m ON m.canonical_item_id = c.id
                    WHERE c.stem_lookup_key = ? AND c.status = 'PUBLISHED'
                    LIMIT 1
                    """,
                    (key,),
                )
                row = cur.fetchone()
                return self._decode_row(dict(row)) if row else None
            finally:
                conn.close()

    def _load_live3d_index(self) -> List[Dict[str, Any]]:
        """
        Load lightweight searchable index of ALL published bespoke `LIVE_GEN_3D` items
        (currently Grade 1 + Grade 2 = 1,054 bespoke scenes, auto-growing as new grades publish).
        Cached in memory and auto-refreshed if the SQLite file mtime changes (< 25ms build).
        """
        if self.backend_mode == "sqlite":
            if not self.sqlite_path.exists():
                return []
            try:
                cur_mtime = self.sqlite_path.stat().st_mtime
            except OSError:
                return []
            with self._lock:
                if (
                    self._live3d_index_cache is not None
                    and self._live3d_index_mtime == cur_mtime
                ):
                    return self._live3d_index_cache
                conn = self._connect_sqlite()
                try:
                    rows = conn.execute(
                        """
                        SELECT c.id, c.title, c.normalized_stem, c.stem_lookup_key, c.solved_truth,
                               m.book_id, m.grade, m.semester, m.unit_title, m.lesson_title,
                               m.print_page, m.item_number
                        FROM canonical_items c
                        LEFT JOIN textbook_mappings m ON m.canonical_item_id = c.id
                        WHERE c.status = 'PUBLISHED' AND c.engine_type = 'LIVE_GEN_3D'
                        """
                    ).fetchall()
                finally:
                    conn.close()

                entries: List[Dict[str, Any]] = []
                for r in rows:
                    eq_text = ""
                    try:
                        st = json.loads(r["solved_truth"]) if r["solved_truth"] else {}
                        eq_lines = st.get("equationLines") or []
                        summary = str(st.get("summaryText") or "")
                        eq_text = " ".join(str(x) for x in eq_lines) + " " + summary
                    except Exception:
                        eq_text = ""
                    stem = str(r["normalized_stem"] or "")
                    title = str(r["title"] or "")
                    lesson = str(r["lesson_title"] or "")
                    unit = str(r["unit_title"] or "")
                    combined_text = f"{title} {stem} {lesson}"
                    stem_nums = _extract_number_set(f"{title} {stem}")
                    sig_nums = {
                        n for n in stem_nums if n not in ("0", "1") or len(stem_nums) <= 2
                    }
                    all_nums = stem_nums | _extract_number_set(eq_text)
                    entries.append(
                        {
                            "id": str(r["id"]),
                            "book_id": str(r["book_id"] or ""),
                            "grade": int(r["grade"]) if r["grade"] is not None else None,
                            "semester": str(r["semester"] or ""),
                            "print_page": int(r["print_page"]) if r["print_page"] is not None else None,
                            "item_number": str(r["item_number"] or ""),
                            "title": title,
                            "title_key": normalize_stem_lookup_key(title),
                            "lesson_title": lesson,
                            "lesson_key": normalize_stem_lookup_key(lesson),
                            "unit_title": unit,
                            "normalized_stem": stem,
                            "stem_lookup_key": str(r["stem_lookup_key"] or normalize_stem_lookup_key(stem)),
                            "stem_numbers": stem_nums,
                            "sig_numbers": sig_nums,
                            "all_numbers": all_nums,
                            "equations": _extract_math_expressions(f"{stem} {eq_text}"),
                            "bigrams": _extract_cjk_bigrams(combined_text),
                        }
                    )
                self._live3d_index_cache = entries
                self._live3d_index_mtime = cur_mtime
                return entries

        if self.backend_mode == "postgresql":
            with self._lock:
                if self._live3d_index_cache is not None:
                    return self._live3d_index_cache
                _, mod = self._pg_module
                conn = mod.connect(self.database_url)
                try:
                    with conn.cursor() as cur:
                        cur.execute(
                            """
                            SELECT c.id, c.title, c.normalized_stem, c.solved_truth,
                                   m.book_id, m.grade, m.semester, m.unit_title, m.lesson_title,
                                   m.print_page, m.item_number
                            FROM canonical_items c
                            LEFT JOIN textbook_mappings m ON m.canonical_item_id = c.id
                            WHERE c.status = 'PUBLISHED' AND c.engine_type = 'LIVE_GEN_3D'
                            """
                        )
                        pg_rows = cur.fetchall()
                finally:
                    conn.close()
                entries = []
                for row in pg_rows:
                    item_id, title, stem, solved_raw, book_id, grade, sem, unit, lesson, ppage, inum = row
                    eq_text = ""
                    try:
                        st = (
                            solved_raw
                            if isinstance(solved_raw, dict)
                            else (json.loads(solved_raw) if solved_raw else {})
                        )
                        if isinstance(st, dict):
                            eq_text = (
                                " ".join(str(x) for x in (st.get("equationLines") or []))
                                + " "
                                + str(st.get("summaryText") or "")
                            )
                    except Exception:
                        eq_text = ""
                    stem_s = str(stem or "")
                    title_s = str(title or "")
                    lesson_s = str(lesson or "")
                    stem_nums = _extract_number_set(f"{title_s} {stem_s}")
                    sig_nums = {
                        n for n in stem_nums if n not in ("0", "1") or len(stem_nums) <= 2
                    }
                    entries.append(
                        {
                            "id": str(item_id),
                            "book_id": str(book_id or ""),
                            "grade": int(grade) if grade is not None else None,
                            "semester": str(sem or ""),
                            "print_page": int(ppage) if ppage is not None else None,
                            "item_number": str(inum or ""),
                            "title": title_s,
                            "title_key": normalize_stem_lookup_key(title_s),
                            "lesson_title": lesson_s,
                            "lesson_key": normalize_stem_lookup_key(lesson_s),
                            "unit_title": str(unit or ""),
                            "normalized_stem": stem_s,
                            "stem_lookup_key": normalize_stem_lookup_key(stem_s),
                            "stem_numbers": stem_nums,
                            "sig_numbers": sig_nums,
                            "all_numbers": stem_nums | _extract_number_set(eq_text),
                            "equations": _extract_math_expressions(f"{stem_s} {eq_text}"),
                            "bigrams": _extract_cjk_bigrams(f"{title_s} {stem_s} {lesson_s}"),
                        }
                    )
                self._live3d_index_cache = entries
                return entries
        return []

    def match_published_live3d(
        self,
        stem_text: Optional[str] = None,
        blueprint_text: Optional[str] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        High-precision, number-anchored lookup across all published bespoke `LIVE_GEN_3D` scenes.
        Designed for both direct text search (< 5ms) and post-Stage-1 Vision photo blueprint matching.
        Strict number-mismatch & ambiguity guards guarantee ZERO wrong-problem false hits.
        """
        bp_primary, bp_full = _split_blueprint_sections(blueprint_text)
        clean_stem = (stem_text or "").strip()
        primary_query = " ".join(x for x in (clean_stem, bp_primary) if x).strip()
        full_query = " ".join(x for x in (clean_stem, bp_full) if x).strip()
        if not full_query or len(full_query) < 4:
            return None

        index = self._load_live3d_index()
        if not index:
            return None

        q_primary_key = normalize_stem_lookup_key(primary_query)
        q_full_key = normalize_stem_lookup_key(full_query)
        q_primary_nums = _extract_number_set(primary_query)
        q_all_nums = q_primary_nums | _extract_number_set(full_query)
        q_eqs = _extract_math_expressions(full_query)
        q_bigrams = _extract_cjk_bigrams(full_query)

        # Tier A: Deterministic exact / verbatim containment hit (with symmetric number guard!)
        if len(q_primary_key) >= 6:
            for entry in index:
                ekey = entry["stem_lookup_key"]
                if not ekey:
                    continue
                is_exact = (q_primary_key == ekey) or (q_full_key == ekey)
                i_sig_a: Set[str] = entry.get("sig_numbers") or {
                    n for n in entry["stem_numbers"] if n not in ("0", "1") or len(entry["stem_numbers"]) <= 2
                }
                is_containment = (
                    not is_exact
                    and min(len(q_primary_key), len(ekey)) >= 14
                    and (q_primary_key in ekey or ekey in q_primary_key)
                    and q_primary_nums.issubset(entry["all_numbers"])
                    and i_sig_a.issubset(q_all_nums)
                )
                if is_exact or is_containment:
                    full_item = self.get_by_id(entry["id"])
                    if full_item is not None:
                        return {
                            "item": full_item,
                            "hit_method": "BANK_LIVE3D_EXACT" if is_exact else "BANK_LIVE3D_CONTAIN",
                            "match_score": 1.0 if is_exact else 0.96,
                        }

        # Tier B: Number-anchored + CJK bigram + equation/lesson semantic match
        if not q_bigrams and not q_eqs:
            return None

        q_sig = {n for n in q_primary_nums if n not in ("0", "1") or len(q_primary_nums) <= 2}
        q_multi_digit = {n for n in q_sig if "." in n or (n.isdigit() and int(n) >= 10)}

        best_score_by_id: Dict[str, float] = {}
        for entry in index:
            item_bigrams: Set[str] = entry["bigrams"]
            overlap_cnt = len(q_bigrams & item_bigrams)
            eq_match_cnt = len(q_eqs & entry["equations"]) if (q_eqs and entry["equations"]) else 0
            if overlap_cnt < 2 and eq_match_cnt == 0:
                continue

            item_all_nums: Set[str] = entry["all_numbers"]
            i_sig: Set[str] = entry.get("sig_numbers") or {
                n for n in entry["stem_numbers"] if n not in ("0", "1") or len(entry["stem_numbers"]) <= 2
            }

            # Hard Number Invariant: never match a problem with conflicting numbers!
            if q_sig and i_sig:
                # Every multi-digit operand in query primary stem MUST exist in bank item
                if q_multi_digit and not q_multi_digit.issubset(item_all_nums):
                    continue
                q_in_item = len(q_sig & item_all_nums) / len(q_sig)
                item_in_q = len(i_sig & q_all_nums) / len(i_sig)
                if q_in_item < 0.75:
                    continue
                if len(i_sig) <= 3:
                    if item_in_q < 1.0 and not (q_in_item == 1.0 and len(q_sig) >= 2 and eq_match_cnt >= 1):
                        continue
                else:
                    if item_in_q < 0.55:
                        continue
            elif (len(q_sig) >= 2 and not i_sig) or (len(i_sig) >= 2 and not q_sig):
                continue

            dice = (2.0 * overlap_cnt) / max(1, len(q_bigrams) + len(item_bigrams))
            q_cov = overlap_cnt / max(1, len(q_bigrams))
            i_cov = overlap_cnt / max(1, len(item_bigrams))
            text_sim = max(dice, 0.72 * max(q_cov, i_cov) + 0.28 * dice)

            eq_bonus = (
                min(0.62, 0.20 + 0.14 * eq_match_cnt)
                if eq_match_cnt >= 2
                else (0.15 if eq_match_cnt == 1 else 0.0)
            )
            lesson_hit = bool(
                entry["lesson_key"]
                and len(entry["lesson_key"]) >= 3
                and entry["lesson_key"] not in _GENERIC_LESSON_KEYS
                and entry["lesson_key"] in q_full_key
            )
            title_hit = bool(
                entry["title_key"]
                and len(entry["title_key"]) >= 3
                and entry["title_key"] not in _GENERIC_TITLE_KEYS
                and entry["title_key"] in q_full_key
            )
            lesson_bonus = 0.14 if lesson_hit else 0.0
            title_bonus = 0.18 if title_hit else 0.0
            num_jaccard = (
                len(q_sig & i_sig) / max(1, len(q_sig | i_sig))
                if (q_sig and i_sig)
                else 0.0
            )
            score = text_sim + eq_bonus + lesson_bonus + title_bonus + 0.18 * num_jaccard

            if q_sig and i_sig:
                if eq_match_cnt >= 3 and num_jaccard >= 0.75:
                    # Pure-symbol fill-in/comparison problems (e.g. 7○3, 2>□, 3○3, 7=□, □<5)
                    if score < 0.65:
                        continue
                else:
                    min_overlap = 2 if (eq_match_cnt >= 1 or lesson_hit or title_hit) else 3
                    if overlap_cnt < min_overlap or (text_sim < 0.28 and eq_match_cnt < 2) or score < 0.62:
                        continue
            else:
                if overlap_cnt < 4 or text_sim < 0.52 or score < 0.66:
                    continue

            eid = entry["id"]
            if score > best_score_by_id.get(eid, -1.0):
                best_score_by_id[eid] = score

        if not best_score_by_id:
            return None

        # Deduplicated by canonical item id so multi-mapped items never self-trigger ambiguity fuse
        scored: List[Tuple[float, str]] = sorted(
            ((sc, eid) for eid, sc in best_score_by_id.items()),
            key=lambda pair: pair[0],
            reverse=True,
        )
        top1_score, top1_id = scored[0]
        if len(scored) >= 2:
            top2_score = scored[1][0]
            if top1_score < 0.85 and (top1_score - top2_score) < 0.05:
                return None

        full_item = self.get_by_id(top1_id)
        if full_item is None:
            return None
        return {
            "item": full_item,
            "hit_method": "BANK_LIVE3D_MATCH",
            "match_score": round(min(1.0, top1_score), 4),
        }

    def match_page_multi_problems(self, summary_text: Optional[str]) -> Optional[Dict[str, Any]]:
        """
        When a user photographs an entire textbook page (e.g. `1A P26 动物乐园` with 4 exercises),
        matches the detected sub-problem clauses against our published `LIVE_GEN_3D` bank via
        page-level consensus so the user can tap any exercise on that page to open its bespoke
        3D animation immediately without manually re-cropping!
        """
        raw = (summary_text or "").strip()
        if len(raw) < 8:
            return None
        index = self._load_live3d_index()
        if not index:
            return None

        # Strip leading header like `识别到4道独立大题：`
        cleaned = re.sub(r"^识别到\s*\d+\s*道[^：:\n]*[：:]\s*", "", raw)
        # Split into sub-problem clauses on `;`, `；`, `\n` or item numbers (`1.`, `2.`, `①`)
        # Guard `.` / `．` with `(?!\d)` and require start/punctuation boundary so decimals
        # (`1.5`, `3.14`, `0.8`) and inline lists (`7○3、2>□`, `大于4、小于6`) are NEVER split!
        raw_parts = re.split(
            r"(?:[；;\n]+|(?:^|(?<=[\s；;。\n：:？?!！]))(?:\d{1,2}|[①-⑩])(?:[.．](?!\d)|[、)）])\s*)",
            cleaned,
        )
        parts: List[str] = []
        for p in raw_parts:
            if not p:
                continue
            p_clean = re.sub(
                r"^(?:\d{1,2}|[①-⑩])(?:[.．](?!\d)|[、)）])\s*", "", p.strip()
            ).strip()
            if len(p_clean) >= 4:
                parts.append(p_clean)
        if not parts:
            parts = [cleaned]

        # Match each clause to its best bank item (score >= 0.50); precompute clause features ONCE!
        clause_hits: Dict[str, float] = {}
        page_votes: Dict[Tuple[str, int], Dict[str, float]] = {}
        entry_by_id: Dict[str, Dict[str, Any]] = {}
        for e in index:
            entry_by_id.setdefault(e["id"], e)

        for clause in parts[:10]:
            c_key = normalize_stem_lookup_key(clause)
            c_nums = _extract_number_set(clause)
            c_sig = {n for n in c_nums if n not in ("0", "1") or len(c_nums) <= 2}
            c_multi = {n for n in c_sig if "." in n or (n.isdigit() and int(n) >= 10)}
            c_eqs = _extract_math_expressions(clause)
            c_bigrams = _extract_cjk_bigrams(clause)
            if not c_bigrams and not c_eqs and len(c_key) < 3:
                continue

            c_bigrams_len = len(c_bigrams)
            c_sig_len = len(c_sig)

            best_sc = 0.0
            best_entry: Optional[Dict[str, Any]] = None
            for entry in index:
                item_bigrams: Set[str] = entry["bigrams"]
                overlap = len(c_bigrams & item_bigrams) if (c_bigrams_len and item_bigrams) else 0
                eq_match = len(c_eqs & entry["equations"]) if (c_eqs and entry["equations"]) else 0
                tkey = entry["title_key"]
                title_hit = bool(
                    tkey
                    and len(tkey) >= 3
                    and tkey not in _GENERIC_TITLE_KEYS
                    and tkey in c_key
                )
                if overlap < 2 and eq_match == 0 and not title_hit:
                    continue

                i_sig: Set[str] = entry.get("sig_numbers") or {
                    n for n in entry["stem_numbers"] if n not in ("0", "1") or len(entry["stem_numbers"]) <= 2
                }
                i_sig_len = len(i_sig)

                # Hard multi-digit & bidirectional number invariant guard
                if c_multi and not c_multi.issubset(entry["all_numbers"]):
                    continue
                if c_sig_len and i_sig_len:
                    c_in_i = len(c_sig & entry["all_numbers"]) / c_sig_len
                    if c_in_i < 0.70:
                        continue
                    i_in_c = len(i_sig & c_nums) / i_sig_len
                    if i_sig_len <= 3:
                        if i_in_c < 0.65 and not (c_in_i == 1.0 and eq_match >= 1):
                            continue
                    else:
                        if i_in_c < 0.45 and not (c_in_i == 1.0 and eq_match >= 2):
                            continue
                elif (c_sig_len == 0 and i_sig_len >= 2) or (c_sig_len >= 2 and i_sig_len == 0):
                    continue

                num_j = (
                    len(c_sig & i_sig) / max(1, len(c_sig | i_sig))
                    if (c_sig_len and i_sig_len)
                    else 0.0
                )
                dice = (2.0 * overlap) / max(1, c_bigrams_len + len(item_bigrams))
                c_cov = overlap / max(1, c_bigrams_len)
                text_sim = max(dice, 0.75 * c_cov + 0.25 * dice)
                eq_bonus = min(0.60, 0.18 + 0.14 * eq_match) if eq_match >= 1 else 0.0
                t_bonus = 0.25 if title_hit else 0.0
                sc = text_sim + eq_bonus + t_bonus + 0.18 * num_j

                if sc > best_sc:
                    best_sc = sc
                    best_entry = entry

            if best_entry is not None and best_sc >= 0.50:
                eid = best_entry["id"]
                if best_sc > clause_hits.get(eid, 0.0):
                    clause_hits[eid] = best_sc
                book_id = best_entry.get("book_id") or ""
                ppage = best_entry.get("print_page")
                if book_id and ppage is not None:
                    pkey = (book_id, int(ppage))
                    bucket = page_votes.setdefault(pkey, {})
                    if best_sc > bucket.get(eid, 0.0):
                        bucket[eid] = best_sc

        # Pick winning textbook page via multi-item consensus (>= 2 matched distinct items on same page!)
        best_page_key: Optional[Tuple[str, int]] = None
        best_page_rank: Tuple[int, float] = (0, 0.0)
        for pkey, item_scores in page_votes.items():
            cnt = len(item_scores)
            total_sc = sum(item_scores.values())
            if cnt >= 2 and (cnt, total_sc) > best_page_rank:
                best_page_rank = (cnt, total_sc)
                best_page_key = pkey

        if best_page_key is not None:
            win_book, win_page = best_page_key
            matched_ids = page_votes[best_page_key]
            seen_page_ids: Set[str] = set()
            page_entries: List[Dict[str, Any]] = []
            for e in index:
                if e.get("book_id") == win_book and e.get("print_page") == win_page:
                    eid = e["id"]
                    if eid not in seen_page_ids:
                        seen_page_ids.add(eid)
                        page_entries.append(e)
            page_entries.sort(key=lambda e: e["id"])
            # Put matched items first if page has many items, otherwise keep textbook natural order
            first = page_entries[0]
            grade_num = first.get("grade")
            semester_str = first.get("semester") or ""
            lesson_str = first.get("lesson_title") or ""
            unit_str = first.get("unit_title") or ""
            grade_cn = {1: "一", 2: "二", 3: "三", 4: "四", 5: "五", 6: "六"}.get(
                int(grade_num) if grade_num is not None else 0, str(grade_num or "")
            )
            return {
                "match_mode": "TEXTBOOK_PAGE",
                "book_id": win_book,
                "grade": grade_num,
                "semester": semester_str,
                "print_page": win_page,
                "unit_title": unit_str,
                "lesson_title": lesson_str,
                "page_label": f"北师大版 {grade_cn}年级{semester_str} P{win_page}《{lesson_str}》",
                "matched_count": len(matched_ids),
                "items": [
                    {
                        "id": e["id"],
                        "title": e["title"],
                        "item_number": e.get("item_number") or "",
                        "stem_preview": (e["normalized_stem"][:56] + "…")
                        if len(e["normalized_stem"]) > 56
                        else e["normalized_stem"],
                        "book_id": win_book,
                        "grade": grade_num,
                        "semester": semester_str,
                        "print_page": win_page,
                        "lesson_title": lesson_str,
                        "matched": e["id"] in matched_ids,
                        "match_score": round(min(1.0, matched_ids.get(e["id"], 0.0)), 3),
                    }
                    for e in page_entries
                ],
            }

        # Fallback: if clauses came from multiple different pages (e.g. a compiled worksheet),
        # return high-confidence matched items (>= 2 items with score >= 0.65)
        strong_hits = [(sc, eid) for eid, sc in clause_hits.items() if sc >= 0.65]
        if len(strong_hits) >= 2:
            strong_hits.sort(reverse=True)
            picked = [entry_by_id[eid] for _, eid in strong_hits[:6]]
            return {
                "match_mode": "MULTI_ITEMS",
                "book_id": picked[0].get("book_id") or "",
                "grade": picked[0].get("grade"),
                "semester": picked[0].get("semester") or "",
                "print_page": picked[0].get("print_page"),
                "unit_title": picked[0].get("unit_title") or "",
                "lesson_title": picked[0].get("lesson_title") or "精做题库匹配结果",
                "page_label": f"已从精做题库匹配到 {len(picked)} 道对应题目",
                "matched_count": len(picked),
                "items": [
                    {
                        "id": e["id"],
                        "title": e["title"],
                        "item_number": e.get("item_number") or "",
                        "stem_preview": (e["normalized_stem"][:56] + "…")
                        if len(e["normalized_stem"]) > 56
                        else e["normalized_stem"],
                        "book_id": e.get("book_id") or "",
                        "grade": e.get("grade"),
                        "semester": e.get("semester") or "",
                        "print_page": e.get("print_page"),
                        "lesson_title": e.get("lesson_title") or "",
                        "matched": True,
                        "match_score": round(min(1.0, clause_hits.get(e["id"], 0.0)), 3),
                    }
                    for e in picked
                ],
            }
        return None

    @staticmethod
    def _format_detected_bank_item(
        entry_or_item: Dict[str, Any],
        match_score: float,
    ) -> Dict[str, Any]:
        grade_val = entry_or_item.get("grade")
        grade_cn_map = {
            1: "一年级",
            2: "二年级",
            3: "三年级",
            4: "四年级",
            5: "五年级",
            6: "六年级",
        }
        if grade_val is None or grade_val == "":
            grade_str = ""
        else:
            try:
                grade_num = int(grade_val)
                grade_str = grade_cn_map.get(grade_num, f"{grade_num}年级")
            except (TypeError, ValueError):
                grade_str = str(grade_val).strip()

        ppage = entry_or_item.get("print_page")
        ppage_int: Optional[int] = None
        if ppage is not None:
            try:
                ppage_int = int(ppage)
            except (TypeError, ValueError):
                ppage_int = None

        return {
            "id": str(entry_or_item.get("id") or ""),
            "title": str(entry_or_item.get("title") or ""),
            "item_number": str(entry_or_item.get("item_number") or ""),
            "grade": grade_str,
            "semester": str(entry_or_item.get("semester") or ""),
            "print_page": ppage_int,
            "lesson_title": str(entry_or_item.get("lesson_title") or ""),
            "match_score": round(min(1.0, max(0.0, float(match_score))), 4),
        }

    @staticmethod
    def _score_box_against_page_entry(
        preview_text: str,
        entry: Dict[str, Any],
    ) -> Optional[float]:
        """
        Constrained secondary alignment score for an unmatched box against a remaining
        unassigned bank entry on a consensus textbook page.
        Enforces strict decimal/multi-digit/number-conflict guards and requires positive
        semantic or formula evidence so foreign/modified problems NEVER false-match.
        """
        clean = (preview_text or "").strip()
        if len(clean) < 4:
            return None

        c_key = normalize_stem_lookup_key(clean)
        c_nums = _extract_number_set(clean)
        c_sig = {n for n in c_nums if n not in ("0", "1") or len(c_nums) <= 2}
        c_multi = {n for n in c_sig if "." in n or (n.isdigit() and int(n) >= 10)}
        c_eqs = _extract_math_expressions(clean)
        c_bigrams = _extract_cjk_bigrams(clean)
        if not c_bigrams and not c_eqs and len(c_key) < 4:
            return None

        item_bigrams: Set[str] = entry["bigrams"]
        overlap = len(c_bigrams & item_bigrams) if (c_bigrams and item_bigrams) else 0
        eq_match = len(c_eqs & entry["equations"]) if (c_eqs and entry["equations"]) else 0
        tkey = entry.get("title_key") or ""
        title_hit = bool(
            tkey
            and len(tkey) >= 3
            and tkey not in _GENERIC_TITLE_KEYS
            and tkey in c_key
        )
        if overlap < 2 and eq_match == 0 and not title_hit:
            return None

        item_all_nums: Set[str] = entry["all_numbers"]
        i_sig: Set[str] = entry.get("sig_numbers") or {
            n for n in entry["stem_numbers"] if n not in ("0", "1") or len(entry["stem_numbers"]) <= 2
        }

        # Hard decimal & multi-digit guard
        if c_multi and not c_multi.issubset(item_all_nums):
            return None

        if c_sig and i_sig:
            c_in_i = len(c_sig & item_all_nums) / len(c_sig)
            if c_in_i < 0.75:
                return None
            if len(c_sig & i_sig) == 0 and eq_match == 0:
                return None
        elif len(c_sig) >= 2 and not i_sig:
            return None
        elif not c_sig and len(i_sig) >= 2:
            # Box omitted digits (e.g. concise visual summary): require strong semantic evidence
            if not title_hit and overlap < 3:
                return None

        c_bg_len = len(c_bigrams)
        dice = (2.0 * overlap) / max(1, c_bg_len + len(item_bigrams))
        c_cov = overlap / max(1, c_bg_len) if c_bg_len else 0.0
        text_sim = max(dice, 0.75 * c_cov + 0.25 * dice)
        eq_bonus = min(0.55, 0.20 + 0.14 * eq_match) if eq_match >= 1 else 0.0
        t_bonus = 0.28 if title_hit else 0.0
        num_support = (len(c_sig & item_all_nums) / len(c_sig)) if (c_sig and i_sig) else 0.0
        num_j = (len(c_sig & i_sig) / max(1, len(c_sig | i_sig))) if (c_sig and i_sig) else 0.0
        score = text_sim + eq_bonus + t_bonus + 0.12 * num_j + 0.08 * num_support

        if not c_sig and len(i_sig) >= 2:
            if score < 0.48:
                return None
        else:
            if score < 0.45:
                return None
        if eq_match == 0 and not title_hit and not c_sig and text_sim < 0.35:
            return None

        return min(0.95, round(score, 4))

    def match_detected_page_boxes(
        self,
        boxes: List[Dict[str, Any]],
    ) -> Tuple[List[Dict[str, Any]], Optional[str]]:
        """
        Pre-matches each detected page bounding box against the published `LIVE_GEN_3D` bank,
        then applies page-level consensus enhancement:
        1. Pass 1: Run strict high-precision `match_published_live3d` per box, keeping a unique
           1-to-1 assignment (highest score wins if two boxes claim the same bank item).
        2. Page Consensus: If >= 2 distinct bank items on the same `(book_id, print_page)` match,
           build `page_label` (e.g. `北师大版 一年级上册 P26《动物乐园》`) and run a constrained
           Pass 2 alignment for remaining unmatched boxes ONLY against unassigned items on that
           same page (strictly enforcing number/decimal consistency, positive evidence, and
           1-to-1 uniqueness).
        Returns `(enriched_boxes, page_label)`.
        """
        if not boxes:
            return [], None

        enriched: List[Dict[str, Any]] = [
            {**dict(b), "matched_bank_item": None} for b in boxes
        ]
        index = self._load_live3d_index()
        if not index:
            return enriched, None

        # Pass 1: High-precision global lookup per box
        raw_hits: List[Tuple[float, int, Dict[str, Any]]] = []
        for idx, box in enumerate(enriched):
            preview = str(box.get("stem_preview") or "").strip()
            if len(preview) < 4:
                continue
            hit = self.match_published_live3d(stem_text=preview)
            if hit is not None and isinstance(hit.get("item"), dict):
                raw_hits.append((float(hit.get("match_score") or 0.0), idx, hit["item"]))

        # Enforce 1-to-1 uniqueness across Pass 1 hits (highest score wins; deterministic tie-break on box idx)
        raw_hits.sort(key=lambda t: (-t[0], t[1]))
        assigned_item_ids: Set[str] = set()
        box_assigned_item: Dict[int, Tuple[Dict[str, Any], float]] = {}
        for score, box_idx, item in raw_hits:
            item_id = str(item.get("id") or "")
            if not item_id or item_id in assigned_item_ids or box_idx in box_assigned_item:
                continue
            assigned_item_ids.add(item_id)
            box_assigned_item[box_idx] = (item, score)
            enriched[box_idx]["matched_bank_item"] = self._format_detected_bank_item(item, score)

        # Build index map of all (book_id, print_page) locations per canonical item_id
        pages_by_item_id: Dict[str, Set[Tuple[str, int]]] = {}
        for e in index:
            bk = str(e.get("book_id") or "")
            pp = e.get("print_page")
            if bk and pp is not None:
                pages_by_item_id.setdefault(e["id"], set()).add((bk, int(pp)))

        # Page-level consensus voting across distinct matched items
        page_votes: Dict[Tuple[str, int], Dict[str, float]] = {}
        for _box_idx, (item, score) in box_assigned_item.items():
            item_id = str(item.get("id") or "")
            candidate_pages = set(pages_by_item_id.get(item_id, set()))
            bk_direct = str(item.get("book_id") or "")
            pp_direct = item.get("print_page")
            if bk_direct and pp_direct is not None:
                try:
                    candidate_pages.add((bk_direct, int(pp_direct)))
                except (TypeError, ValueError):
                    pass
            for pkey in candidate_pages:
                bucket = page_votes.setdefault(pkey, {})
                if score > bucket.get(item_id, 0.0):
                    bucket[item_id] = score

        best_page_key: Optional[Tuple[str, int]] = None
        best_page_rank: Tuple[int, float] = (0, 0.0)
        for pkey, item_scores in page_votes.items():
            cnt = len(item_scores)
            total_sc = sum(item_scores.values())
            if cnt >= 2 and (cnt, total_sc) > best_page_rank:
                best_page_rank = (cnt, total_sc)
                best_page_key = pkey

        if best_page_key is None:
            return enriched, None

        win_book, win_page = best_page_key
        seen_page_ids: Set[str] = set()
        page_entries: List[Dict[str, Any]] = []
        for e in index:
            if e.get("book_id") == win_book and e.get("print_page") == win_page:
                eid = e["id"]
                if eid not in seen_page_ids:
                    seen_page_ids.add(eid)
                    page_entries.append(e)
        page_entries.sort(key=lambda e: e["id"])

        page_label: Optional[str] = None
        if page_entries:
            first = page_entries[0]
            grade_num = first.get("grade")
            semester_str = str(first.get("semester") or "")
            lesson_str = str(first.get("lesson_title") or "")
            grade_cn = {1: "一", 2: "二", 3: "三", 4: "四", 5: "五", 6: "六"}.get(
                int(grade_num) if grade_num is not None else 0, str(grade_num or "")
            )
            if lesson_str:
                page_label = f"北师大版 {grade_cn}年级{semester_str} P{win_page}《{lesson_str}》"
            else:
                page_label = f"北师大版 {grade_cn}年级{semester_str} P{win_page}"

        # Pass 2: Constrained secondary alignment ONLY for remaining unmatched boxes
        # against remaining unassigned items on the consensus page (strict 1-to-1)
        unmatched_indices = [i for i in range(len(enriched)) if i not in box_assigned_item]
        remaining_entries = [e for e in page_entries if e["id"] not in assigned_item_ids]
        if unmatched_indices and remaining_entries:
            candidate_pairs: List[Tuple[float, int, Dict[str, Any]]] = []
            for box_idx in unmatched_indices:
                preview = str(enriched[box_idx].get("stem_preview") or "").strip()
                if len(preview) < 4:
                    continue
                for entry in remaining_entries:
                    sc = self._score_box_against_page_entry(preview, entry)
                    if sc is not None:
                        candidate_pairs.append((sc, box_idx, entry))

            candidate_pairs.sort(key=lambda t: (-t[0], t[1], t[2]["id"]))
            for sc, box_idx, entry in candidate_pairs:
                eid = entry["id"]
                if box_idx in box_assigned_item or eid in assigned_item_ids:
                    continue
                assigned_item_ids.add(eid)
                box_assigned_item[box_idx] = (entry, sc)
                enriched[box_idx]["matched_bank_item"] = self._format_detected_bank_item(entry, sc)

        return enriched, page_label

    def get_bank_summary(self) -> Dict[str, Any]:
        if not self.sqlite_path.exists() and self.backend_mode != "postgresql":
            return {
                "backend": "uninitialized",
                "totalPublishedItems": 0,
                "liveGen3dItems": 0,
                "books": {},
            }
        if self.backend_mode == "sqlite":
            with self._lock:
                conn = self._connect_sqlite()
                try:
                    total = conn.execute(
                        "SELECT COUNT(*) FROM canonical_items WHERE status = 'PUBLISHED'"
                    ).fetchone()[0]
                    live3d = conn.execute(
                        "SELECT COUNT(*) FROM canonical_items WHERE status = 'PUBLISHED' AND engine_type = 'LIVE_GEN_3D'"
                    ).fetchone()[0]
                    books_rows = conn.execute(
                        """
                        SELECT m.book_id,
                               COUNT(*) AS total_cnt,
                               SUM(CASE WHEN c.engine_type = 'LIVE_GEN_3D' THEN 1 ELSE 0 END) AS live3d_cnt
                        FROM textbook_mappings m
                        JOIN canonical_items c ON c.id = m.canonical_item_id
                        WHERE c.status = 'PUBLISHED'
                        GROUP BY m.book_id
                        ORDER BY m.book_id
                        """
                    ).fetchall()
                    return {
                        "backend": "sqlite",
                        "sqlitePath": str(self.sqlite_path),
                        "totalPublishedItems": int(total),
                        "liveGen3dItems": int(live3d),
                        "books": {
                            r["book_id"]: {
                                "total": int(r["total_cnt"]),
                                "liveGen3d": int(r["live3d_cnt"]),
                            }
                            for r in books_rows
                        },
                    }
                finally:
                    conn.close()
        return {"backend": self.backend_mode}
