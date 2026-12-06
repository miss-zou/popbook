from __future__ import annotations

"""Deterministic, read-only sampling of distinct textbook word problems."""

import json
import re
import sqlite3
import unicodedata
from pathlib import Path
from typing import Any, Callable, Sequence

_NUMBER = re.compile(r"\d+/\d+|\d+(?:\.\d+)?%|\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万亿]+")
_DEPENDENCIES = ("下图", "上图", "如图", "看图", "下表", "上表", "涂一涂", "画一画", "连一连",
                 "圈一圈", "说一说", "说说", "再算一算", "填一填", "竖式", "计数器", "摆一摆", "分一分", "估算", "大约", "写一写")
_MULTIPART = re.compile(r"[（(][12][）)]|[①②]|问题\s*[12][：:]")
_LESSON_SUFFIX = re.compile(r"\s*[（(][^()（）]*[）)]\s*$")


def structural_math_skeleton(stem: str) -> str:
    value = _NUMBER.sub("<N>", unicodedata.normalize("NFKC", stem))
    value = re.sub(r"\s+", " ", value)
    return "".join(char for char in value if char in "<>" or
                   not (char.isspace() or unicodedata.category(char).startswith("P")))


def _grams(value: str) -> set[str]:
    if len(value) < 2:
        return {value} if value else set()
    return {value[index:index + size] for size in (2, 3)
            for index in range(max(0, len(value) - size + 1))}


def skeleton_jaccard(stem_a: str, stem_b: str) -> float:
    left, right = _grams(structural_math_skeleton(stem_a)), _grams(structural_math_skeleton(stem_b))
    union = left | right
    return round(len(left & right) / len(union), 4) if union else 0.0


def load_regression_u10_stems(repo_root: Path) -> list[str]:
    folder = Path(repo_root) / "public" / "av_lessons" / "v31_unseen"
    stems = []
    for index in range(1, 11):
        matches = sorted(folder.glob(f"u{index:02d}*.json"))
        if len(matches) != 1:
            raise ValueError(f"EXPECTED_ONE_REGRESSION_ITEM_{index:02d}")
        data = json.loads(matches[0].read_text(encoding="utf-8"))
        stems.append(data["bundle"]["problemSpec"]["statementText"])
    return stems


def is_self_contained_single_question(stem: str, solved_truth: str = "") -> bool:
    value = stem.strip()
    return (24 <= len(value) <= 95 and len(re.findall(r"\d+(?:/\d+)?", value)) >= 2
            and bool(re.search(r"[？?]|求|多少|几", value))
            and not _MULTIPART.search(value)
            and not any(word in value for word in _DEPENDENCIES)
            and not re.search(r"结合.{0,6}图", value))


def _normalized_lesson_title(title: str) -> str:
    return _LESSON_SUFFIX.sub("", title or "").strip()


def sample_dev_and_unseen_eval_sets(
    bank_db_path: str | Path, *, dev_count: int = 3, eval_count: int = 3,
    excluded_stems: Sequence[str] = (), max_similarity: float = 0.40,
    grades: Sequence[int] = (2, 3, 4, 5, 6),
    solver_check_fn: Callable[[str], bool] | None = None,
    max_solver_probes: int = 24,
) -> dict[str, Any]:
    if dev_count < 0 or eval_count < 0 or not 0 < max_similarity <= 1 or not grades:
        raise ValueError("INVALID_SAMPLE_OPTIONS")
    uri = Path(bank_db_path).resolve().as_uri() + "?mode=ro"
    db = sqlite3.connect(uri, uri=True)
    try:
        slots = ",".join("?" for _ in grades)
        rows = db.execute(
            "SELECT c.id, m.grade, m.unit_title, m.lesson_title, c.normalized_stem, c.solved_truth "
            "FROM canonical_items c JOIN textbook_mappings m ON m.canonical_item_id = c.id "
            f"WHERE m.grade IN ({slots}) ORDER BY m.grade, m.unit_no, c.id", tuple(grades)).fetchall()
    finally:
        db.close()
    buckets: dict[int, list[dict[str, Any]]] = {grade: [] for grade in grades}
    seen_ids = set()
    for identifier, grade, unit, lesson, stem, truth in rows:
        if identifier in seen_ids or not is_self_contained_single_question(stem, truth):
            continue
        excluded_sim = max((skeleton_jaccard(stem, item) for item in excluded_stems), default=0.0)
        if excluded_sim >= max_similarity:
            continue
        seen_ids.add(identifier)
        buckets[grade].append({"id": identifier, "grade": grade, "unitTitle": unit,
                               "lessonTitle": lesson, "stem": stem,
                               "skeleton": structural_math_skeleton(stem),
                               "maxSimToExcluded": excluded_sim})
    cursors = {grade: 0 for grade in grades}
    chosen: list[dict[str, Any]] = []
    dev: list[dict[str, Any]] = []
    evaluation: list[dict[str, Any]] = []
    probes = 0

    def fill(target: list[dict[str, Any]], count: int, check_solver: bool) -> None:
        nonlocal probes
        while len(target) < count:
            advanced = False
            for grade in grades:
                pool = buckets[grade]
                while cursors[grade] < len(pool):
                    candidate = pool[cursors[grade]]
                    cursors[grade] += 1
                    advanced = True
                    if any(_normalized_lesson_title(candidate["lessonTitle"]) ==
                           _normalized_lesson_title(item["lessonTitle"]) or
                           skeleton_jaccard(candidate["stem"], item["stem"]) >= max_similarity
                           for item in chosen):
                        continue
                    if check_solver and solver_check_fn is not None:
                        if probes >= max_solver_probes:
                            return
                        probes += 1
                        if not solver_check_fn(candidate["stem"]):
                            continue
                    entry = dict(candidate)
                    if not check_solver:
                        entry["maxSimToDev"] = max((skeleton_jaccard(entry["stem"], item["stem"])
                                                     for item in dev), default=0.0)
                    target.append(entry)
                    chosen.append(entry)
                    break
                if len(target) >= count:
                    return
            if not advanced:
                return

    fill(dev, dev_count, True)
    fill(evaluation, eval_count, False)
    if len(dev) != dev_count or len(evaluation) != eval_count:
        raise ValueError("INSUFFICIENT_DISTINCT_PROBLEMS")
    return {"devSet": dev, "unseenEvalSet": evaluation,
            "dedupStats": {"maxSimilarityThreshold": max_similarity,
                           "observedMaxDevToEvalSim": max((item["maxSimToDev"] for item in evaluation), default=0.0),
                           "observedMaxToExcludedSim": max((item["maxSimToExcluded"] for item in chosen), default=0.0),
                           "sharedLessonTitles": len({_normalized_lesson_title(item["lessonTitle"]) for item in dev} &
                                                     {_normalized_lesson_title(item["lessonTitle"]) for item in evaluation})}}
