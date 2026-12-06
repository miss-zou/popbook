from __future__ import annotations

import base64
import hashlib
import json
import sqlite3
import tempfile
import time
import unittest

from server.agent_memory_store import (
    AgentMemoryStore,
    InvalidPayloadError,
    LessonNotCacheEligibleError,
    PrivacyViolationError,
    build_cache_key,
    compute_policy_bundle_hash,
    normalize_problem_stem,
)


class StoreCase(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.path = self.temp_dir.name + "/memory.sqlite"
        self.store = AgentMemoryStore(self.path)
        self.versions = ("model-1", "prompt-1", "protocol-1", "validator-1")

    def save(self, payload=None, **overrides):
        values = {"stem": "小明有３＋２个苹果。", "model_version": self.versions[0],
                  "prompt_version": self.versions[1],
                  "protocol_version": self.versions[2],
                  "validator_version": self.versions[3],
                  "lesson_payload": {"steps": ["先数3个，再加2个"]} if payload is None else payload,
                  "math_verified": True, "cache_eligible": True,
                  "overall_score": 3.5}
        values.update(overrides)
        return self.store.save_verified_lesson(**values)

    def lookup(self):
        return self.store.get_verified_lesson("小明有3+2个苹果。", *self.versions)

    def row(self, table, where, params=()):
        with sqlite3.connect(self.path) as db:
            db.row_factory = sqlite3.Row
            result = db.execute("SELECT * FROM " + table + " WHERE " + where,
                                params).fetchone()
            return dict(result) if result else None


class AgentMemoryStoreTests(StoreCase):
    def test_normalization_and_hash_stability(self):
        first = normalize_problem_stem(" ３ ＋ ２ ＝ ５ ？ ")
        second = normalize_problem_stem("3+2=5?")
        self.assertEqual(first, second)
        self.assertEqual(hashlib.sha256(first.encode()).hexdigest(),
                         hashlib.sha256(second.encode()).hexdigest())
        with self.assertRaises(ValueError):
            normalize_problem_stem(" \n ")

    def test_cache_key_all_fields_required_and_version_sensitive(self):
        problem_hash = hashlib.sha256(b"problem").hexdigest()
        key = build_cache_key(problem_hash, *self.versions)
        self.assertEqual(len(key), 64)
        self.assertNotEqual(key, build_cache_key(problem_hash, "model-2",
                                                 *self.versions[1:]))
        for position in range(5):
            values = [problem_hash, *self.versions]
            values[position] = ""
            with self.subTest(position=position), self.assertRaises(ValueError):
                build_cache_key(*values)

    def test_verified_lesson_hit_is_persistent_and_atomic_counter(self):
        key = self.save()
        first = self.lookup()
        second = AgentMemoryStore(self.path).get_verified_lesson(
            "小明有3+2个苹果。", *self.versions)
        self.assertEqual(first["cache_key"], key)
        self.assertEqual(first["hit_count"], 1)
        self.assertEqual(second["hit_count"], 2)
        self.assertIsNotNone(second["last_hit_at"])
        self.assertEqual(second["lesson_payload"]["steps"], ["先数3个，再加2个"])

    def test_cache_quality_gates_reject_without_writes(self):
        for bad in ({"math_verified": False}, {"cache_eligible": False},
                    {"overall_score": 2.99}, {"overall_score": float("nan")}):
            with self.subTest(bad=bad), self.assertRaises(LessonNotCacheEligibleError):
                self.save(**bad)
        self.assertIsNone(self.lookup())

    def test_recursive_privacy_gate_catches_keys_and_data_urls(self):
        payloads = [
            {"nested": [{"rawImage": "secret"}]},
            {"photoBase64": "secret"},
            {"metadata": {"exif": {"gps": "secret"}}},
            {"images": ["data:image/png;base64,AAAA"]},
        ]
        for payload in payloads:
            with self.subTest(payload=payload), self.assertRaises(PrivacyViolationError):
                self.save(payload)
        self.assertIsNone(self.lookup())

    def test_version_revoke_and_no_implicit_reactivation(self):
        key = self.save()
        self.assertEqual(self.store.revoke_by_validator_version("validator-1", "bug"), 1)
        self.assertIsNone(self.lookup())
        self.assertEqual(self.row("verified_lessons", "cache_key = ?", (key,))["hit_count"], 0)
        self.assertEqual(self.row("verified_lessons", "cache_key = ?", (key,))
                         ["revoke_reason"], "bug")
        with self.assertRaises(LessonNotCacheEligibleError):
            self.save()
        self.assertEqual(self.store.revoke_by_validator_version("validator-1", "bug"), 0)

    def test_exemplar_score_and_ranked_retrieval(self):
        with self.assertRaises(LessonNotCacheEligibleError):
            self.store.upsert_golden_exemplar(
                "bad", "arithmetic", ["苹果"], "3+2", {}, [], 2.9)
        self.store.upsert_golden_exemplar(
            "close", "arithmetic", ["苹果"], "小明有3+2个苹果。",
            {"plan": "先画再算"}, ["objects"], 3.2)
        self.store.upsert_golden_exemplar(
            "far", "arithmetic", ["汽车"], "火车开了很远。",
            {"plan": "用线段图"}, ["bar"], 4.0)
        self.store.upsert_golden_exemplar(
            "other-domain", "geometry", ["苹果"], "小明有3+2个苹果。",
            {}, [], 4.0)
        ranked = self.store.retrieve_golden_exemplars(
            "小明有３＋２个苹果。", domain="arithmetic", top_k=2)
        self.assertEqual([item["exemplar_id"] for item in ranked], ["close", "far"])
        self.assertGreater(ranked[0]["similarity"], ranked[1]["similarity"])
        self.assertEqual(ranked[0]["pedagogy_plan"], {"plan": "先画再算"})

    def test_exemplar_upsert_and_privacy(self):
        args = ("one", "math", ["加法"], "3+2", {"plan": "a"}, [], 3.1)
        self.store.upsert_golden_exemplar(*args)
        self.store.upsert_golden_exemplar(
            "one", "math", ["加法"], "3+2", {"plan": "b"}, [], 3.9)
        self.assertEqual(self.store.retrieve_golden_exemplars("3+2")[0]
                         ["pedagogy_plan"]["plan"], "b")
        with self.assertRaises(PrivacyViolationError):
            self.store.upsert_golden_exemplar(
                "private", "math", [], "3+2", {"rawImage": "x"}, [], 4.0)

    def test_severe_feedback_quarantines_and_creates_one_job_in_same_transaction(self):
        key = self.save()
        self.store.submit_feedback(key, "answer_wrong", "答案应是5")
        self.store.submit_feedback(key, "visual_overlap")
        self.assertIsNone(self.lookup())
        self.assertEqual(self.row("verified_lessons", "cache_key = ?", (key,))["status"],
                         "quarantined")
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute(
                "SELECT COUNT(*) FROM lesson_feedback").fetchone()[0], 2)
            self.assertEqual(db.execute(
                "SELECT COUNT(*) FROM repair_jobs WHERE status IN ('pending', 'claimed')"
            ).fetchone()[0], 1)

    def test_minor_feedback_does_not_quarantine(self):
        key = self.save()
        self.store.submit_feedback(key, "hard_to_understand")
        self.store.submit_feedback(key, "ocr_mismatch")
        self.assertIsNotNone(self.lookup())
        self.assertIsNone(self.store.claim_next_repair_job())
        with self.assertRaises(ValueError):
            self.store.submit_feedback(key, "unsupported")

    def test_feedback_rolls_back_if_job_insert_fails(self):
        key = self.save()
        with sqlite3.connect(self.path) as db:
            db.execute("""CREATE TRIGGER block_repair BEFORE INSERT ON repair_jobs
                BEGIN SELECT RAISE(ABORT, 'blocked'); END""")
        with self.assertRaises(sqlite3.DatabaseError):
            self.store.submit_feedback(key, "answer_wrong")
        self.assertEqual(self.row("verified_lessons", "cache_key = ?", (key,))["status"],
                         "active")
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM lesson_feedback").fetchone()[0], 0)

    def test_claim_repair_and_restore_only_after_quality_gates(self):
        key = self.save()
        self.store.submit_feedback(key, "answer_wrong")
        job = self.store.claim_next_repair_job()
        self.assertEqual(job["status"], "claimed")
        self.assertIsNone(self.store.claim_next_repair_job())
        with self.assertRaises(LessonNotCacheEligibleError):
            self.store.complete_repair_job(job["job_id"],
                {"math_verified": False, "cache_eligible": True, "overall_score": 3.5},
                independently_reverified=True)
        with self.assertRaises(PrivacyViolationError):
            self.store.complete_repair_job(job["job_id"],
                {"math_verified": True, "cache_eligible": True,
                 "overall_score": 3.5, "photoBase64": "x"},
                independently_reverified=True)
        self.assertIsNone(self.lookup())
        fixed = {"math_verified": True, "cache_eligible": True,
                 "overall_score": 3.8, "steps": ["已重新验算"]}
        with self.assertRaises(LessonNotCacheEligibleError):
            self.store.complete_repair_job(job["job_id"], fixed,
                                           independently_reverified=False)
        self.assertIsNone(self.lookup())
        self.store.complete_repair_job(job["job_id"], fixed,
                                       independently_reverified=True)
        self.assertEqual(self.lookup()["lesson_payload"], fixed)
        self.assertEqual(self.row("repair_jobs", "job_id = ?", (job["job_id"],))
                         ["status"], "completed")
        with self.assertRaises(ValueError):
            self.store.complete_repair_job(job["job_id"], fixed,
                                           independently_reverified=True)

    def test_revoked_lesson_cannot_be_repaired(self):
        key = self.save()
        self.store.submit_feedback(key, "answer_wrong")
        job = self.store.claim_next_repair_job()
        self.store.revoke_by_validator_version("validator-1", "new validation bug")
        with self.assertRaises(ValueError):
            self.store.complete_repair_job(job["job_id"],
                {"math_verified": True, "cache_eligible": True,
                 "overall_score": 4.0}, independently_reverified=True)
        self.assertIsNone(self.lookup())

    def test_agent_lesson_candidates_summary_and_promotion_guard(self):
        first = self.store.record_agent_lesson(
            "overlap", "geometry", "dense labels", "layout", "space labels", 1)
        self.store.record_agent_lesson(
            "overlap", "geometry", "small screen", "layout", "space labels", 2)
        self.assertEqual(self.row("agent_lessons", "lesson_id = ?", (first,))
                         ["status"], "candidate")
        summary = self.store.summarize_recurring_lessons()
        self.assertEqual(summary[0]["occurrence_count"], 2)
        run = self.store.record_regression_run("run-1", "suite-1", 10, 10, 0)
        with self.assertRaises(ValueError):
            self.store.promote_agent_lesson(first, "", True, run)
        with self.assertRaises(ValueError):
            self.store.promote_agent_lesson(first, "reviewer", False, run)
        self.assertEqual(self.row("agent_lessons", "lesson_id = ?", (first,))
                         ["status"], "candidate")
        self.store.promote_agent_lesson(first, "reviewer", True, run)
        promoted = self.row("agent_lessons", "lesson_id = ?", (first,))
        self.assertEqual(promoted["status"], "promoted")
        self.assertEqual(promoted["approved_by"], "reviewer")
        self.assertEqual(promoted["regression_run_id"], "run-1")
        self.assertEqual(self.store.summarize_recurring_lessons(), [])


JPEG_B64 = base64.b64encode(b"\xff\xd8\xff\xe0" + bytes(range(256)) * 16).decode()
VALUE_ATTACKS = [
    JPEG_B64,
    "\n".join(JPEG_B64[i:i + 64] for i in range(0, len(JPEG_B64), 64)),
    "note " + JPEG_B64[:300],
    "A" * 100 + " " + "B" * 100 + " " + "C" * 100,
    "/9j/4AAQSkZJRgABAQ==",
    base64.b64encode(b"\xff\xd8\xff\xe0\x00\x10JFIF").decode(),
    base64.b64encode(b"\x89PNG\r\n\x1a\n\x00\x00\x00").decode(),
    base64.b64encode(b"data:image/png;base64,AAAA").decode(),
    "data:image/png;base64,AAAA",
    "DATA:IMAGE/jpeg",
    "data:\nimage/png",
    "ｄａｔａ：ｉｍａｇｅ/png",
    "da\u200bta:ima\u200dge/png",
    "data%3Aimage%2Fpng",
    "data%253Aimage%252Fpng",
    "%2FUsers%2Fjosen%2Fa.jpg",
    "%252FUsers%252Fjosen",
    "data:application/octet-stream;base64,AAAA",
    "/Users/josen/a.jpg", "see /home/u/photo.png", "/private/var/folders/x",
    "C:\\Users\\a\\b.jpg", "c:/x/y.png", "file:///etc/passwd", "FILE://a/b",
    "../secret.png", "..\\secret.png", "x ../../etc", "ｆｉｌｅ：///a",
    "&#47;Users&#47;josen",
]
KEY_ATTACKS = [
    "image", "photo", "path", "Image", "raw_image", "image_base64", "file_path",
    "img", "screenshot", "Raw-Image", " p h o t o ", "FILEPATH", "rawImage",
    "imageBase64", "base64", "exif", "sourceImage", "userPicture", "IMAGEData",
    "EXIF_Data", "picture", "photoData", "PHOTO_BASE64", "ｉｍａｇｅ",
]
SAFE_PAYLOAD = {
    "math_verified": True, "stage0Warmup": 1, "template": "t", "cache_eligible": True,
    "steps": ["先数3个，再加2个", "https://example.com/a", "profile: abc"],
    "pathway": "x", "imaginary": 1, "overall_score": 3.5, "note": "a" * 120,
    "ratio": "3:4", "sha": "ab" * 32, "nested": {"list": [1, 2.5, None, False]},
}


class PrivacyGateTests(StoreCase):
    """Adversarial coverage of the unified privacy gate (all entry points)."""

    def count(self, table):
        with sqlite3.connect(self.path) as db:
            return db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]

    def test_value_attacks_blocked_in_payload(self):
        for attack in VALUE_ATTACKS:
            for payload in ({"note": attack}, {"a": [{"b": (attack,)}]},
                            {"x": {attack: 1}}):
                with self.subTest(attack=attack[:40], shape=list(payload)), \
                        self.assertRaises(PrivacyViolationError):
                    self.save(payload)
        self.assertEqual(self.count("verified_lessons"), 0)

    def test_key_attacks_blocked(self):
        for key in KEY_ATTACKS:
            for payload in ({key: "x"}, {"outer": [{key: 1}]}):
                with self.subTest(key=key), self.assertRaises(PrivacyViolationError):
                    self.save(payload)
        self.assertEqual(self.count("verified_lessons"), 0)

    def test_legitimate_business_fields_are_not_blocked(self):
        key = self.save(dict(SAFE_PAYLOAD))
        self.assertEqual(self.store.get_verified_lesson(
            "小明有3+2个苹果。", *self.versions)["cache_key"], key)

    def test_non_json_and_deep_payloads_raise_explicit_errors(self):
        deep = current = {}
        for _ in range(2000):
            current["k"] = {}
            current = current["k"]
        for bad in (deep, {"x": {1, 2}}, {"x": float("inf")}, {1: "a"},
                    {"x": object()}):
            with self.subTest(kind=type(bad).__name__), self.assertRaises(InvalidPayloadError):
                self.save(bad)
        for raw in (b"abc", bytearray(b"abc")):
            with self.assertRaises(PrivacyViolationError):
                self.save({"x": raw})
        self.assertEqual(self.count("verified_lessons"), 0)

    def test_save_stem_and_versions_are_checked(self):
        attacks = ["/Users/josen/a.jpg", JPEG_B64, "data:image/png;base64,AA",
                   "../x", "%2FUsers%2Fx"]
        for attack in attacks:
            for field in ("stem", "model_version", "prompt_version",
                          "protocol_version", "validator_version"):
                value = "小明有3个苹果 " + attack if field == "stem" else attack
                with self.subTest(field=field, attack=attack[:20]), \
                        self.assertRaises(PrivacyViolationError):
                    self.save(**{field: value})
        self.assertEqual(self.count("verified_lessons"), 0)

    def test_exemplar_every_parameter_is_checked(self):
        base = dict(exemplar_id="e1", domain="math", topic_tags=["加法"],
                    normalized_stem="3+2", pedagogy_plan={"plan": "a"},
                    primitives_used=["bar"], overall_score=3.5)
        attacks = ["/Users/a.jpg", JPEG_B64, "data%3Aimage%2Fpng", "file:///a"]
        for attack in attacks:
            variants = {
                "exemplar_id": attack, "domain": attack, "topic_tags": [attack],
                "normalized_stem": "3+2 " + attack,
                "pedagogy_plan": {"plan": attack}, "primitives_used": [attack],
            }
            for field, value in variants.items():
                with self.subTest(field=field, attack=attack[:20]), \
                        self.assertRaises(PrivacyViolationError):
                    self.store.upsert_golden_exemplar(**{**base, field: value})
        for key in ("image", "file_path", "Screenshot"):
            with self.assertRaises(PrivacyViolationError):
                self.store.upsert_golden_exemplar(**{**base, "pedagogy_plan": {key: 1}})
        self.assertEqual(self.count("golden_exemplars"), 0)

    def test_agent_lesson_all_fields_are_checked(self):
        fields = ["error_code", "domain", "trigger_pattern", "root_cause",
                  "fix_strategy", "proposed_by"]
        for attack in ("/Users/josen/x", JPEG_B64, "data:image/png;base64,AA",
                       "%2Fhome%2Fx", "../a"):
            for field in fields:
                values = {name: "ok" for name in fields}
                values[field] = attack
                with self.subTest(field=field, attack=attack[:20]), \
                        self.assertRaises(PrivacyViolationError):
                    self.store.record_agent_lesson(
                        values["error_code"], values["domain"],
                        values["trigger_pattern"], values["root_cause"],
                        values["fix_strategy"], 1, proposed_by=values["proposed_by"])
        self.assertEqual(self.count("agent_lessons"), 0)
        with self.assertRaises(ValueError):
            self.store.record_agent_lesson("a", "b", "c", "d", "e", "x")
        with self.assertRaises(ValueError):
            self.store.record_agent_lesson("a", "b", "c", "d", "e", True)

    def test_feedback_note_type_and_content(self):
        key = self.save()
        for attack in VALUE_ATTACKS:
            with self.subTest(attack=attack[:30]), self.assertRaises(PrivacyViolationError):
                self.store.submit_feedback(key, "hard_to_understand", attack)
        for bad in (123, None, ["a"], b"x", {"a": 1}, 1.5):
            with self.subTest(bad=repr(bad)), self.assertRaises(ValueError):
                self.store.submit_feedback(key, "hard_to_understand", bad)
        with self.assertRaises(TypeError):
            self.store.submit_feedback(key, "hard_to_understand", None)
        self.assertEqual(self.count("lesson_feedback"), 0)
        self.store.submit_feedback(key, "hard_to_understand", "步骤太快")
        self.assertEqual(self.count("lesson_feedback"), 1)

    def test_revoke_reason_and_version_are_checked(self):
        self.save()
        for attack in ("/Users/a", JPEG_B64, "data:image/png;base64,AA", "../x"):
            with self.assertRaises(PrivacyViolationError):
                self.store.revoke_by_validator_version("validator-1", attack)
            with self.assertRaises(PrivacyViolationError):
                self.store.revoke_by_validator_version(attack, "bug")
        self.assertIsNotNone(self.lookup())

    def test_repair_payload_and_regression_fields_are_checked(self):
        for attack in ("/Users/a", JPEG_B64, "data%3Aimage"):
            with self.assertRaises(PrivacyViolationError):
                self.store.record_regression_run(attack, "suite", 1, 1, 0)
            with self.assertRaises(PrivacyViolationError):
                self.store.record_regression_run("run", attack, 1, 1, 0)


class NormalizationCollisionTests(StoreCase):
    def test_digit_groups_do_not_collide(self):
        pairs = [("3 5", "35"), ("小明有12 3个", "小明有123个"),
                 ("小明有1 23个", "小明有123个"), ("小明有12 3个", "小明有1 23个"),
                 ("3. 5个", "3.5个"), ("1, 2", "1,2")]
        for left, right in pairs:
            with self.subTest(left=left):
                self.assertNotEqual(normalize_problem_stem(left),
                                    normalize_problem_stem(right))

    def test_harmless_spacing_is_still_normalised(self):
        groups = [("小明 有 3 个 苹果", "小明有3个苹果", "小明有３个苹果"),
                  ("3 + 2 = 5", "3+2=5", " ３＋２＝５ "),
                  ("a   b\t\n c", "a b c"), ("12\u3000个", "12个", "12\u200b个"),
                  ("有 3 个 ， 再 加 2 个 。", "有3个,再加2个.")]
        for group in groups:
            with self.subTest(group=group):
                self.assertEqual(len({normalize_problem_stem(g) for g in group}), 1)

    def test_cache_does_not_serve_a_different_number(self):
        self.save(stem="小明有12 3个苹果")
        self.assertIsNotNone(self.store.get_verified_lesson(
            "小明有12 3个苹果", *self.versions))
        for other in ("小明有123个苹果", "小明有1 23个苹果"):
            self.assertIsNone(self.store.get_verified_lesson(other, *self.versions))


class PromotionGateTests(StoreCase):
    def lesson(self, proposed_by="agent", n=1):
        return self.store.record_agent_lesson(
            "overlap", "geometry", "dense", "layout", "space", n,
            proposed_by=proposed_by)

    def run_id(self, name="run-1", total=10, passed=10, failed=0):
        return self.store.record_regression_run(name, "suite-1", total, passed, failed)

    def status(self, lesson_id):
        return self.row("agent_lessons", "lesson_id = ?", (lesson_id,))["status"]

    def sql(self, statement, params=()):
        db = sqlite3.connect(self.path)
        try:
            db.execute("PRAGMA foreign_keys = ON")
            db.execute(statement, params)
            db.commit()
        finally:
            db.close()

    def test_regression_arguments_are_mandatory(self):
        lesson, run = self.lesson(), self.run_id()
        with self.assertRaises(TypeError):
            self.store.promote_agent_lesson(lesson, "reviewer")
        with self.assertRaises(TypeError):
            self.store.promote_agent_lesson(lesson, "reviewer", regression_passed=True)
        with self.assertRaises(TypeError):
            self.store.promote_agent_lesson(lesson, "reviewer", regression_run_id=run)
        for bad in (1, "true", None, 0):
            with self.assertRaises(ValueError):
                self.store.promote_agent_lesson(lesson, "reviewer", bad, run)
        for bad in (None, "", "  ", "missing-run", 7):
            with self.assertRaises(ValueError):
                self.store.promote_agent_lesson(lesson, "reviewer", True, bad)
        self.assertEqual(self.status(lesson), "candidate")

    def test_failed_or_empty_regression_run_cannot_promote(self):
        lesson = self.lesson()
        failing = self.run_id("bad", 10, 9, 1)
        empty = self.run_id("empty", 0, 0, 0)
        zero = self.run_id("zero", 5, 0, 0)
        for run in (failing, empty, zero):
            with self.subTest(run=run), self.assertRaises(ValueError):
                self.store.promote_agent_lesson(lesson, "reviewer", True, run)
        self.assertEqual(self.status(lesson), "candidate")

    def test_partial_run_cannot_promote_via_api_or_sql(self):
        lesson = self.lesson()
        run = self.run_id("partial", 10, 8, 0)
        with self.assertRaisesRegex(ValueError, "did not pass all cases"):
            self.store.promote_agent_lesson(lesson, "reviewer", True, run)
        with self.assertRaises(sqlite3.DatabaseError):
            self.sql("""UPDATE agent_lessons SET status = 'promoted',
                approved_by = 'reviewer', regression_passed = 1,
                regression_run_id = ?, promoted_at = 1 WHERE lesson_id = ?""",
                (run, lesson))
        self.assertEqual(self.status(lesson), "candidate")

    def test_old_regression_columns_and_gate_are_upgraded(self):
        path = self.temp_dir.name + "/old-gate.sqlite"
        with sqlite3.connect(path) as db:
            db.executescript("""
                CREATE TABLE regression_runs (
                    run_id TEXT PRIMARY KEY, suite_version TEXT NOT NULL,
                    total_cases INTEGER NOT NULL, passed_cases INTEGER NOT NULL,
                    failed_cases INTEGER NOT NULL, created_at REAL NOT NULL,
                    CHECK(passed_cases + failed_cases <= total_cases));
                CREATE TABLE agent_lessons (
                    lesson_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    error_code TEXT NOT NULL, domain TEXT NOT NULL,
                    trigger_pattern TEXT NOT NULL, root_cause TEXT NOT NULL,
                    fix_strategy TEXT NOT NULL, source_job_id INTEGER,
                    status TEXT NOT NULL DEFAULT 'candidate', approved_by TEXT,
                    regression_passed INTEGER NOT NULL DEFAULT 0,
                    regression_run_id TEXT, proposed_by TEXT NOT NULL DEFAULT 'agent',
                    created_at REAL NOT NULL, promoted_at REAL);
                CREATE TRIGGER agent_lessons_promotion_gate BEFORE UPDATE ON agent_lessons
                WHEN NEW.status = 'promoted' AND NOT EXISTS (
                    SELECT 1 FROM regression_runs r WHERE r.run_id = NEW.regression_run_id
                    AND r.passed_cases > 0 AND r.failed_cases = 0)
                BEGIN SELECT RAISE(ABORT, 'old gate'); END;
            """)
        store = AgentMemoryStore(path)
        AgentMemoryStore(path)
        with sqlite3.connect(path) as db:
            columns = {row[1] for row in db.execute("PRAGMA table_info(regression_runs)")}
            self.assertTrue({"candidate_hash", "metrics_json"} <= columns)
        lesson = store.record_agent_lesson("a", "math", "b", "c", "d", 1)
        run = store.record_regression_run("partial", "suite", 10, 8, 0)
        with self.assertRaisesRegex(ValueError, "did not pass all cases"):
            store.promote_agent_lesson(lesson, "reviewer", True, run)
        with sqlite3.connect(path) as db, self.assertRaises(sqlite3.DatabaseError):
            db.execute("""UPDATE agent_lessons SET status='promoted', approved_by='reviewer',
                regression_passed=1, regression_run_id=?, promoted_at=1
                WHERE lesson_id=?""", (run, lesson))


    def test_regression_run_validation_and_immutability(self):
        self.run_id("r")
        with self.assertRaises(ValueError):
            self.run_id("r", 1, 1, 0)  # duplicate id cannot overwrite a result
        for args in (("", "s", 1, 1, 0), ("x", " ", 1, 1, 0), ("x", "s", -1, 0, 0),
                     ("x", "s", 1, 2, 0), ("x", "s", 3, 2, 2), ("x", "s", True, 1, 0),
                     ("x", "s", 1.0, 1, 0), ("x", "s", "1", 1, 0)):
            with self.subTest(args=args), self.assertRaises(ValueError):
                self.store.record_regression_run(*args)
        with self.assertRaises(sqlite3.DatabaseError):
            self.sql("UPDATE regression_runs SET failed_cases = 0, passed_cases = 9")
        with self.assertRaises(sqlite3.DatabaseError):
            self.sql("DELETE FROM regression_runs")

    def test_approver_rules(self):
        run = self.run_id()
        lesson = self.lesson(proposed_by="alice")
        for bad in ("", "  ", "\u200b", "\u200b \u3000", "ai", "AI", "Self", "auto",
                    "SYSTEM", "agent", " A I ", "ＡＩ", "a\u200bi", "alice", " ALICE ",
                    "Ａlice", None, 5):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.store.promote_agent_lesson(lesson, bad, True, run)
        self.assertEqual(self.status(lesson), "candidate")
        self.store.promote_agent_lesson(lesson, " \u200bBob\u3000", True, run)
        row = self.row("agent_lessons", "lesson_id = ?", (lesson,))
        self.assertEqual((row["status"], row["approved_by"], row["regression_passed"]),
                         ("promoted", "Bob", 1))
        self.assertIsNotNone(row["promoted_at"])
        with self.assertRaises(ValueError):
            self.store.promote_agent_lesson(lesson, "carol", True, run)

    def test_approver_privacy(self):
        run, lesson = self.run_id(), self.lesson()
        with self.assertRaises(PrivacyViolationError):
            self.store.promote_agent_lesson(lesson, "/Users/bob", True, run)
        with self.assertRaises(ValueError):
            self.store.promote_agent_lesson(True, "bob", True, run)

    def test_direct_sql_cannot_forge_promotion(self):
        run, bad_run = self.run_id(), self.run_id("bad", 4, 3, 1)
        lesson = self.lesson(proposed_by="alice")
        forged = [
            ("UPDATE agent_lessons SET status = 'promoted'", ()),
            ("UPDATE agent_lessons SET status = 'promoted', approved_by = 'bob'", ()),
            ("""UPDATE agent_lessons SET status = 'promoted', approved_by = 'bob',
                regression_passed = 1, promoted_at = 1""", ()),
            ("""UPDATE agent_lessons SET status = 'promoted', approved_by = '  ',
                regression_passed = 1, regression_run_id = ?, promoted_at = 1""", (run,)),
            ("""UPDATE agent_lessons SET status = 'promoted', approved_by = 'bob',
                regression_passed = 0, regression_run_id = ?, promoted_at = 1""", (run,)),
            ("""UPDATE agent_lessons SET status = 'promoted', approved_by = 'bob',
                regression_passed = 1, regression_run_id = ?, promoted_at = 1""",
             (bad_run,)),
            ("""UPDATE agent_lessons SET status = 'promoted', approved_by = 'bob',
                regression_passed = 1, regression_run_id = 'nope', promoted_at = 1""", ()),
            ("""UPDATE agent_lessons SET status = 'promoted', approved_by = 'AI',
                regression_passed = 1, regression_run_id = ?, promoted_at = 1""", (run,)),
            ("""UPDATE agent_lessons SET status = 'promoted', approved_by = 'Alice',
                regression_passed = 1, regression_run_id = ?, promoted_at = 1""", (run,)),
            ("""INSERT INTO agent_lessons (error_code, domain, trigger_pattern,
                root_cause, fix_strategy, status, approved_by, regression_passed,
                regression_run_id, created_at, promoted_at)
                VALUES ('a','b','c','d','e','promoted','bob',1,?,1,1)""", (run,)),
            ("""INSERT INTO agent_lessons (error_code, domain, trigger_pattern,
                root_cause, fix_strategy, status, created_at)
                VALUES ('a','b','c','d','e','promoted',1)""", ()),
        ]
        for statement, params in forged:
            with self.subTest(statement=" ".join(statement.split())[:60]), \
                    self.assertRaises(sqlite3.DatabaseError):
                self.sql(statement, params)
        self.assertEqual(self.status(lesson), "candidate")
        self.assertEqual(self.count_rows("agent_lessons"), 1)

    def count_rows(self, table):
        with sqlite3.connect(self.path) as db:
            return db.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]

    def test_promoted_rows_are_frozen(self):
        run, lesson = self.run_id(), self.lesson()
        self.store.promote_agent_lesson(lesson, "bob", True, run)
        for statement in ("UPDATE agent_lessons SET status = 'candidate'",
                          "UPDATE agent_lessons SET approved_by = 'carol'",
                          "UPDATE agent_lessons SET regression_passed = 0",
                          "UPDATE agent_lessons SET root_cause = 'x'",
                          "DELETE FROM agent_lessons"):
            with self.subTest(statement=statement), self.assertRaises(sqlite3.DatabaseError):
                self.sql(statement)
        self.assertEqual(self.status(lesson), "promoted")
        with self.assertRaises(sqlite3.DatabaseError):
            self.sql("DELETE FROM regression_runs")

    def test_legacy_table_is_rebuilt_and_loses_unproven_promotions(self):
        path = self.temp_dir.name + "/legacy.sqlite"
        db = sqlite3.connect(path)
        db.executescript("""
            CREATE TABLE agent_lessons (
                lesson_id INTEGER PRIMARY KEY AUTOINCREMENT, error_code TEXT NOT NULL,
                domain TEXT NOT NULL, trigger_pattern TEXT NOT NULL,
                root_cause TEXT NOT NULL, fix_strategy TEXT NOT NULL,
                source_job_id INTEGER,
                status TEXT NOT NULL DEFAULT 'candidate'
                    CHECK(status IN ('candidate', 'promoted')),
                approved_by TEXT, regression_passed INTEGER NOT NULL DEFAULT 0,
                created_at REAL NOT NULL, promoted_at REAL);
            INSERT INTO agent_lessons VALUES
                (1,'a','b','c','d','e',1,'promoted','ai',1,1.0,2.0),
                (2,'a','b','c','d','e',2,'candidate',NULL,0,1.0,NULL);
        """)
        db.commit()
        db.close()
        store = AgentMemoryStore(path)
        AgentMemoryStore(path)  # re-opening is idempotent
        with sqlite3.connect(path) as conn:
            rows = conn.execute(
                "SELECT lesson_id, status, approved_by FROM agent_lessons ORDER BY 1"
            ).fetchall()
            self.assertEqual(rows, [(1, "candidate", None), (2, "candidate", None)])
            with self.assertRaises(sqlite3.DatabaseError):
                conn.execute("UPDATE agent_lessons SET status = 'promoted'")
        run = store.record_regression_run("r", "s", 1, 1, 0)
        store.promote_agent_lesson(1, "bob", True, run)


class PolicyBundleTests(StoreCase):
    def lesson(self, domain="geometry", n=1):
        return self.store.record_agent_lesson(
            "overlap", domain, "dense", "layout", "space", n)

    def promoted_lesson(self, domain="geometry", n=1):
        lesson_id = self.lesson(domain, n)
        run = self.store.record_regression_run("lesson-run-" + str(n), "suite", 2, 2, 0)
        self.store.promote_agent_lesson(lesson_id, "reviewer", True, run)
        return lesson_id

    def bundle(self, version="bundle-1", lesson_ids=(), exemplar_ids=(), **kwargs):
        return self.store.register_policy_bundle(
            version, prompt_version="prompt-1", contract_version="btp.v3.1",
            promoted_lesson_ids=lesson_ids, exemplar_ids=exemplar_ids,
            routing_policy={"provider": "primary"}, created_by="author", **kwargs)

    def release(self, bundle, run_id="release-run", approved_by="reviewer"):
        self.store.record_regression_run(run_id, "suite", 3, 3, 0,
                                         candidate_hash=bundle["bundle_hash"])
        return self.store.activate_policy_bundle(
            bundle["bundle_version"], approved_by=approved_by,
            regression_run_id=run_id, expected_bundle_hash=bundle["bundle_hash"])

    def test_hash_normalizes_ids_and_policy_is_immutable(self):
        first = compute_policy_bundle_hash("p", "c", [2, 1, 2], ["b", "a", "b"],
                                           {"z": 1, "a": 2})
        second = compute_policy_bundle_hash("p", "c", [1, 2], ["a", "b"],
                                            {"a": 2, "z": 1})
        self.assertEqual(first, second)
        self.assertEqual(len(first), 64)
        bundle = self.bundle()
        self.assertEqual(bundle["routing_policy"], {"provider": "primary"})
        with sqlite3.connect(self.path) as db:
            for statement in ("UPDATE policy_bundles SET created_by='x'",
                              "DELETE FROM policy_bundles"):
                with self.subTest(statement=statement), self.assertRaises(sqlite3.DatabaseError):
                    db.execute(statement)

    def test_registration_checks_promotions_exemplars_and_privacy(self):
        candidate = self.lesson()
        with self.assertRaises(ValueError):
            self.bundle(lesson_ids=[candidate])
        with self.assertRaises(ValueError):
            self.bundle(exemplar_ids=["missing"])
        with self.assertRaises(PrivacyViolationError):
            self.store.register_policy_bundle("private", prompt_version="p",
                contract_version="c", routing_policy={"rawImage": "student"})
        with self.assertRaises(ValueError):
            self.bundle(lesson_ids=[True])
        self.store.upsert_golden_exemplar("example", "math", [], "3+2", {}, [], 3.5)
        promoted = self.promoted_lesson(n=2)
        bundle = self.bundle(lesson_ids=[promoted, promoted], exemplar_ids=["example"])
        self.assertEqual(bundle["promoted_lesson_ids"], [promoted])
        self.assertEqual(bundle["exemplar_ids"], ["example"])

    def test_activation_rejects_mismatch_partial_wrong_candidate_and_approvers(self):
        bundle = self.bundle()
        self.assertIsNone(self.store.get_active_policy_bundle())
        partial = self.store.record_regression_run("partial", "suite", 10, 8, 0,
            candidate_hash=bundle["bundle_hash"], metrics={"score": 3.5})
        wrong = self.store.record_regression_run("wrong", "suite", 2, 2, 0,
                                                  candidate_hash="other")
        for run, expected, approver in (
            (partial, bundle["bundle_hash"], "reviewer"),
            (wrong, bundle["bundle_hash"], "reviewer"),
            (wrong, "bad-hash", "reviewer"),
            (wrong, bundle["bundle_hash"], "AI"),
            (wrong, bundle["bundle_hash"], "author"),
        ):
            with self.subTest(run=run, expected=expected, approver=approver), \
                    self.assertRaises(ValueError):
                self.store.activate_policy_bundle(bundle["bundle_version"],
                    approved_by=approver, regression_run_id=run,
                    expected_bundle_hash=expected)
        self.assertIsNone(self.store.get_active_policy_bundle())
        self.assertEqual(json.loads(self.row("regression_runs", "run_id='partial'")
                                    ["metrics_json"]), {"score": 3.5})
        with self.assertRaises(PrivacyViolationError):
            self.store.record_regression_run("private", "suite", 1, 1, 0,
                                             metrics={"photo": "student"})

    def test_direct_sql_release_gate_and_immutable_history(self):
        bundle = self.bundle()
        partial = self.store.record_regression_run("partial", "suite", 5, 4, 0,
            candidate_hash=bundle["bundle_hash"])
        full = self.store.record_regression_run("full", "suite", 5, 5, 0,
            candidate_hash=bundle["bundle_hash"])
        with sqlite3.connect(self.path) as db:
            db.execute("PRAGMA foreign_keys=ON")
            def insert(kind, run, approver, hash_value=None):
                db.execute("""INSERT INTO policy_releases
                    (bundle_version,bundle_hash,release_kind,regression_run_id,
                     approved_by,reason,released_at) VALUES (?,?,?,?,?,'test',1)""",
                    (bundle["bundle_version"], hash_value or bundle["bundle_hash"],
                     kind, run, approver))
            for kind, run, approver, hash_value in (
                ("promote", partial, "reviewer", None),
                ("promote", full, "AI", None),
                ("promote", full, "author", None),
                ("promote", full, "reviewer", "wrong"),
                ("rollback", None, "reviewer", None),
            ):
                with self.subTest(kind=kind, run=run, approver=approver), \
                        self.assertRaises(sqlite3.DatabaseError):
                    insert(kind, run, approver, hash_value)
            insert("promote", full, "reviewer")
            db.commit()
            for statement in ("UPDATE policy_releases SET reason='changed'",
                              "DELETE FROM policy_releases"):
                with self.assertRaises(sqlite3.DatabaseError):
                    db.execute(statement)

    def test_list_and_atomic_rollback_to_previously_approved_bundle(self):
        old_id = self.promoted_lesson(n=1)
        new_id = self.promoted_lesson(domain="通用", n=2)
        old = self.bundle("old", [old_id, new_id])
        self.release(old, "old-run")
        new = self.bundle("new", [new_id])
        self.release(new, "new-run")
        current = self.store.get_active_policy_bundle()
        self.assertEqual(current["bundle_version"], "new")
        self.assertEqual([x["lesson_id"] for x in self.store.list_promoted_lessons(
            "geometry", active_ids=current["promoted_lesson_ids"])], [new_id])
        self.assertEqual(self.store.list_promoted_lessons(active_ids=[]), [])
        self.assertEqual(self.store.list_promoted_lessons(limit=0), [])
        with self.assertRaises(ValueError):
            self.store.list_promoted_lessons(active_ids=[True])
        with self.assertRaises(ValueError):
            self.store.list_promoted_lessons(limit=-1)
        never = self.bundle("never", [])
        with self.assertRaises(ValueError):
            self.store.rollback_policy_bundle(never["bundle_version"],
                                              approved_by="reviewer", reason="revert")
        rolled = self.store.rollback_policy_bundle("old", approved_by="reviewer",
                                                   reason="revert")
        self.assertEqual(rolled["release_kind"], "rollback")
        active = self.store.get_active_policy_bundle()
        self.assertEqual(active["bundle_version"], "old")
        self.assertEqual(active["release_id"], rolled["release_id"])
        self.assertEqual([x["lesson_id"] for x in self.store.list_promoted_lessons(
            "geometry", active_ids=active["promoted_lesson_ids"])], [old_id, new_id])

class RepairLeaseTests(StoreCase):
    def quarantined_job(self):
        key = self.save()
        self.store.submit_feedback(key, "answer_wrong")
        return self.store.claim_next_repair_job()

    def test_stale_claim_is_reclaimed_after_lease(self):
        job = self.quarantined_job()
        self.assertIsNone(self.store.claim_next_repair_job())
        self.assertIsNone(self.store.claim_next_repair_job(lease_timeout_sec=3600))
        time.sleep(0.12)
        again = self.store.claim_next_repair_job(lease_timeout_sec=0.05)
        self.assertEqual(again["job_id"], job["job_id"])
        self.assertGreater(again["claimed_at"], job["claimed_at"])
        fixed = {"math_verified": True, "cache_eligible": True, "overall_score": 3.9}
        self.store.complete_repair_job(job["job_id"], fixed, independently_reverified=True)
        self.assertIsNotNone(self.lookup())
        self.assertIsNone(self.store.claim_next_repair_job(lease_timeout_sec=0.01))

    def test_pending_jobs_are_preferred_and_lease_is_validated(self):
        old = self.quarantined_job()
        other = self.save(stem="另一道题 7+8")
        self.store.submit_feedback(other, "visual_overlap")
        time.sleep(0.05)
        fresh = self.store.claim_next_repair_job(lease_timeout_sec=0.01)
        self.assertNotEqual(fresh["job_id"], old["job_id"])
        for bad in (0, -1, float("nan"), float("inf"), True, "5", None):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                self.store.claim_next_repair_job(lease_timeout_sec=bad)

    def test_repair_requires_independent_reverification_flag(self):
        job = self.quarantined_job()
        fixed = {"math_verified": True, "cache_eligible": True, "overall_score": 3.9}
        for flag in (False, None, 1, "yes"):
            with self.subTest(flag=flag), self.assertRaises(LessonNotCacheEligibleError):
                self.store.complete_repair_job(job["job_id"], fixed, flag)
        with self.assertRaises(TypeError):
            self.store.complete_repair_job(job["job_id"], fixed)
        self.assertIsNone(self.lookup())
        self.assertEqual(self.row("repair_jobs", "job_id = ?", (job["job_id"],))["status"],
                         "claimed")
        with self.assertRaises(LessonNotCacheEligibleError):
            self.store.complete_repair_job(
                job["job_id"], {**fixed, "overall_score": 2.9}, True)
        for bad in (float("nan"), float("inf")):
            with self.assertRaises(ValueError):
                self.store.complete_repair_job(
                    job["job_id"], {**fixed, "overall_score": bad}, True)


class RetrievalAndConcurrencyTests(StoreCase):
    def test_blank_or_invalid_topic_tags_rejected_on_write(self):
        for tags in ([" "], [""], ["\u200b"], "苹果", [1], [None], ["ok", " "], None, 5):
            with self.subTest(tags=tags), self.assertRaises(ValueError):
                self.store.upsert_golden_exemplar(
                    "t", "math", tags, "3+2", {"p": 1}, [], 3.5)
        for kwargs in ({"exemplar_id": " "}, {"domain": ""}, {"exemplar_id": 5},
                       {"pedagogy_plan": []}, {"primitives_used": "x"}):
            args = dict(exemplar_id="t", domain="math", topic_tags=[],
                        normalized_stem="3+2", pedagogy_plan={}, primitives_used=[],
                        overall_score=3.5)
            args.update(kwargs)
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                self.store.upsert_golden_exemplar(**args)
        with self.assertRaises(LessonNotCacheEligibleError):
            self.store.upsert_golden_exemplar(
                "t", "math", [], "3+2", {}, [], float("inf"))
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute(
                "SELECT COUNT(*) FROM golden_exemplars").fetchone()[0], 0)

    def test_poisoned_rows_do_not_break_retrieval(self):
        self.store.upsert_golden_exemplar(
            "good", "math", ["苹果"], "小明有3+2个苹果", {"p": 1}, [], 3.5)
        poison = {"blank": '[" "]', "str": '"苹果"', "null": "null", "obj": "{}",
                  "mixed": '[1, null, " ", "苹果"]', "junk": "not json{"}
        with sqlite3.connect(self.path) as db:
            for name, tags in poison.items():
                db.execute("""INSERT INTO golden_exemplars VALUES
                    (?, 'math', ?, '小明有3+2个苹果', '{}', '[]', 3.2, 1.0)""",
                    (name, tags))
        ranked = self.store.retrieve_golden_exemplars("小明有3+2个苹果", top_k=10)
        ids = [item["exemplar_id"] for item in ranked]
        self.assertEqual(ids[0], "good")
        self.assertNotIn("junk", ids)
        self.assertIn("blank", ids)

    def test_wal_and_synchronous_are_enabled(self):
        with sqlite3.connect(self.path) as db:
            self.assertEqual(db.execute("PRAGMA journal_mode").fetchone()[0], "wal")
        conn = self.store._connect()
        try:
            self.assertEqual(conn.execute("PRAGMA synchronous").fetchone()[0], 1)
        finally:
            conn.close()

    def test_get_degrades_to_miss_when_write_lock_is_held(self):
        key = self.save()
        holder = sqlite3.connect(self.path, isolation_level=None)
        holder.execute("BEGIN IMMEDIATE")
        try:
            started = time.monotonic()
            self.assertIsNone(self.lookup())
            self.assertLess(time.monotonic() - started, 3.0)
            # a miss for an unknown stem never needs the write lock
            self.assertIsNone(self.store.get_verified_lesson(
                "完全不同的题 99", *self.versions))
        finally:
            holder.execute("ROLLBACK")
            holder.close()
        self.assertEqual(self.row("verified_lessons", "cache_key = ?", (key,))
                         ["hit_count"], 0)
        self.assertEqual(self.lookup()["hit_count"], 1)

    def test_quarantined_lesson_is_never_served_even_if_read_races(self):
        key = self.save()
        self.store.submit_feedback(key, "answer_wrong")
        self.assertIsNone(self.lookup())
        self.assertEqual(self.row("verified_lessons", "cache_key = ?", (key,))
                         ["hit_count"], 0)


if __name__ == "__main__":
    unittest.main()
