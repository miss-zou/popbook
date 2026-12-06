from __future__ import annotations

"""Persistent, offline teaching-agent memory with explicit quality gates."""

import base64
import binascii
import hashlib
import html
import json
import math
import re
import sqlite3
import time
import unicodedata
from collections.abc import Sequence
from urllib.parse import unquote


class LessonNotCacheEligibleError(ValueError):
    """A lesson has not passed the cache admission gates."""


class PrivacyViolationError(ValueError):
    """A payload appears to contain an original student image or metadata."""


class InvalidPayloadError(ValueError, TypeError):
    """A value cannot be stored safely (non-JSON type, too deep or too large)."""


_PUNCTUATION = str.maketrans({
    "，": ",", "。": ".", "：": ":", "；": ";", "？": "?",
    "！": "!", "（": "(", "）": ")", "【": "[", "】": "]",
    "＋": "+", "－": "-", "−": "-", "×": "*", "✕": "*",
    "✖": "*", "÷": "/", "＝": "=", "、": ",", "　": " ",
})
_REASON_CODES = frozenset((
    "answer_wrong", "visual_overlap", "hard_to_understand", "ocr_mismatch",
))
_QUARANTINE_CODES = frozenset(("answer_wrong", "visual_overlap"))
_FORBIDDEN_APPROVERS = frozenset(("ai", "self", "auto", "system", "agent"))

# --------------------------------------------------------------------------
# Privacy gate
# --------------------------------------------------------------------------
_MAX_DEPTH = 32
_MAX_NODES = 100_000
_ZERO_WIDTH = re.compile(
    "[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b-\u200f"
    "\u202a-\u202e\u2060-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0]")
_WHITESPACE = re.compile(r"\s+")
# Exact (normalised: lowercase, only [0-9a-z]) sensitive key names.
_SENSITIVE_KEYS = frozenset((
    "image", "images", "rawimage", "imagebase64", "imagedata", "imageurl",
    "imagepath", "sourceimage", "originalimage", "photo", "photos", "rawphoto",
    "photobase64", "photodata", "picture", "pictures", "rawpicture",
    "picturebase64", "picturedata", "img", "imgs", "imgbase64", "imgdata",
    "path", "paths", "filepath", "filepaths", "localpath", "abspath",
    "absolutepath", "relativepath", "fullpath", "sourcepath", "exif",
    "exifdata", "screenshot", "screenshots", "screenshotbase64", "base64",
))
# Whole-word tokens (camelCase / snake_case / kebab-case split).
_SENSITIVE_TOKENS = frozenset((
    "image", "images", "photo", "photos", "picture", "pictures", "img", "imgs",
    "exif", "screenshot", "screenshots", "base64",
))
_CAMEL_1 = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")
_CAMEL_2 = re.compile(r"(?<=[A-Z])(?=[A-Z][a-z])")
_PATH_RE = re.compile(
    r"(?:/users/|/home/|/private/|/var/folders/|/volumes/"
    r"|(?<![a-z0-9])[a-z]:[\\/]"
    r"|(?<![a-z0-9])file:"
    r"|\.\./|\.\.\\"
    r"|(?:^|\s)~[\\/]"
    r"|\\users\\"
    r"|(?:^|\s)\\\\[a-z0-9_.$-]+\\)",
    re.IGNORECASE)
_DATA_MARKERS = ("data:image", "data:application/octet-stream", ";base64,")
_IMAGE_HEX_PREFIXES = ("ffd8ff", "89504e47", "47494638", "49492a00", "4d4d002a")
_B64_RUN = re.compile(r"[A-Za-z0-9+/]{256,}")
_B64_TOKEN = re.compile(r"[A-Za-z0-9+/_-]{8,}={0,2}")
_B64_CHARS = re.compile(r"[A-Za-z0-9+/=\s]+")
_IMAGE_MAGIC = (b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n", b"GIF87a", b"GIF89a",
                b"II*\x00", b"MM\x00*")


def _canon_text(text: str) -> str:
    text = unicodedata.normalize("NFKC", text)
    text = _ZERO_WIDTH.sub("", text)
    return "".join(
        char for char in text
        if unicodedata.category(char) != "Cf"
        and (unicodedata.category(char) != "Cc" or char.isspace()))


def _text_layers(text: str) -> list:
    """The text plus up to three layers of URL/HTML unescaping."""
    current = _canon_text(text)
    layers = [current]
    for _ in range(3):
        following = _canon_text(html.unescape(unquote(current)))
        if following == current:
            break
        layers.append(following)
        current = following
    return layers


def _decode_b64(token: str):
    cleaned = token.rstrip("=").replace("-", "+").replace("_", "/")
    for candidate in (cleaned + "=" * (-len(cleaned) % 4),
                      cleaned[:len(cleaned) // 4 * 4]):
        try:
            return base64.b64decode(candidate)
        except (binascii.Error, ValueError):
            continue
    return None


def _scan_text(text: str, path: str, depth: int = 0) -> None:
    for layer in _text_layers(text):
        lowered = layer.lower()
        compact = _WHITESPACE.sub("", lowered)
        if any(marker in compact for marker in _DATA_MARKERS):
            raise PrivacyViolationError("data URL is forbidden at " + path)
        if compact.startswith(_IMAGE_HEX_PREFIXES) and len(compact) >= 16:
            raise PrivacyViolationError("binary image data is forbidden at " + path)
        if "\x89png" in lowered or "\xff\xd8\xff" in lowered or "\xffø\xff" in lowered:
            raise PrivacyViolationError("image magic bytes are forbidden at " + path)
        if _PATH_RE.search(layer):
            raise PrivacyViolationError("local file path is forbidden at " + path)
        stripped = _WHITESPACE.sub("", layer)
        if _B64_RUN.search(layer) or (
                len(stripped) >= 256 and _B64_CHARS.fullmatch(layer)):
            raise PrivacyViolationError("base64 blob is forbidden at " + path)
        tokens = _B64_TOKEN.findall(layer)
        if len(stripped) >= 8 and _B64_CHARS.fullmatch(layer):
            tokens.append(stripped)
        for token in tokens:
            decoded = _decode_b64(token)
            if not decoded:
                continue
            head = decoded[:16]
            if (decoded.startswith(_IMAGE_MAGIC)
                    or (head.startswith(b"RIFF") and b"WEBP" in head)
                    or b"ftyp" in head[:12]
                    or b"data:image" in decoded.lower()):
                raise PrivacyViolationError("encoded image is forbidden at " + path)
            if depth < 3:
                text_value = decoded.decode("utf-8", "ignore")
                printable = sum(1 for char in text_value
                                if char.isprintable() or char.isspace())
                if text_value and printable >= 0.9 * len(decoded):
                    _scan_text(text_value, path, depth + 1)


def _key_is_sensitive(key: str) -> bool:
    canon = _canon_text(key)
    normalized = re.sub(r"[^0-9a-z]", "", canon.lower())
    if normalized in _SENSITIVE_KEYS:
        return True
    split = _CAMEL_2.sub(" ", _CAMEL_1.sub(" ", canon))
    tokens = {token for token in re.split(r"[^0-9a-z]+", split.lower()) if token}
    return bool(tokens & _SENSITIVE_TOKENS)


def _safe_label(key: object) -> str:
    text = str(key)
    return text if len(text) <= 40 and re.fullmatch(r"[0-9A-Za-z_\-]+", text) else "<key>"


def _assert_privacy_clean(value: object, path: str = "value") -> None:
    """Reject any value that may carry original images, EXIF or local paths.

    Raises PrivacyViolationError for sensitive keys/values and InvalidPayloadError
    for non-JSON types, over-deep or over-large structures.
    """
    budget = [_MAX_NODES]

    def walk(item: object, where: str, depth: int) -> None:
        budget[0] -= 1
        if budget[0] < 0:
            raise InvalidPayloadError("payload is too large at " + where)
        if depth > _MAX_DEPTH:
            raise InvalidPayloadError("payload is nested too deeply at " + where)
        if item is None or isinstance(item, bool) or isinstance(item, int):
            return
        if isinstance(item, float):
            if not math.isfinite(item):
                raise InvalidPayloadError("non-finite number at " + where)
            return
        if isinstance(item, str):
            _scan_text(item, where)
            return
        if isinstance(item, (bytes, bytearray, memoryview)):
            raise PrivacyViolationError("binary data is forbidden at " + where)
        if isinstance(item, dict):
            for key, child in item.items():
                if not isinstance(key, str):
                    raise InvalidPayloadError("object keys must be strings at " + where)
                label = where + "." + _safe_label(key)
                if _key_is_sensitive(key):
                    raise PrivacyViolationError("sensitive field name at " + label)
                _scan_text(key, label)
                walk(child, label, depth + 1)
            return
        if isinstance(item, (list, tuple)):
            for index, child in enumerate(item):
                walk(child, where + "[" + str(index) + "]", depth + 1)
            return
        raise InvalidPayloadError(
            "unsupported non-JSON type " + type(item).__name__ + " at " + where)

    try:
        walk(value, path, 0)
    except RecursionError as exc:  # pragma: no cover - guarded by _MAX_DEPTH
        raise InvalidPayloadError("payload is nested too deeply") from exc


def _contains_private_data(value: object) -> bool:
    try:
        _assert_privacy_clean(value)
    except PrivacyViolationError:
        return True
    except InvalidPayloadError:
        return False
    return False


# --------------------------------------------------------------------------
# Normalisation
# --------------------------------------------------------------------------
def _is_cjk(char: str) -> bool:
    code = ord(char)
    return (0x3040 <= code <= 0x30FF or 0x3400 <= code <= 0x4DBF
            or 0x4E00 <= code <= 0x9FFF or 0xF900 <= code <= 0xFAFF
            or 0x20000 <= code <= 0x2FA1F)


def _keeps_space(char: str) -> bool:
    return (char.isalnum() and not _is_cjk(char)) or char in ".,"


def normalize_problem_stem(stem: str) -> str:
    """Canonical form of a stem.

    Whitespace is collapsed. A single space survives only between two
    latin/digit/decimal-point tokens, so "3 5" and "35" (or "12 3个" and
    "123个") never collide, while spaces around CJK text and operators vanish.
    """
    if not isinstance(stem, str):
        raise TypeError("stem must be a string")
    halfwidth = "".join(
        chr(ord(char) - 65248) if 65281 <= ord(char) <= 65374 else char
        for char in stem
    )
    text = _ZERO_WIDTH.sub("", halfwidth.translate(_PUNCTUATION))
    text = _WHITESPACE.sub(" ", text).strip()
    out = []
    for index, char in enumerate(text):
        if char == " ":
            if (out and index + 1 < len(text) and _keeps_space(out[-1])
                    and _keeps_space(text[index + 1])):
                out.append(" ")
            continue
        out.append(char)
    normalized = "".join(out)
    if not normalized:
        raise ValueError("stem must not be empty")
    return normalized


def build_cache_key(
    problem_hash: str,
    model_version: str,
    prompt_version: str,
    protocol_version: str,
    validator_version: str,
) -> str:
    parts = (problem_hash, model_version, prompt_version, protocol_version,
             validator_version)
    if any(not isinstance(part, str) or not part.strip() for part in parts):
        raise ValueError("all cache key fields must be nonempty strings")
    encoded = json.dumps(parts, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def compute_policy_bundle_hash(
    prompt_version: str, contract_version: str,
    promoted_lesson_ids: Sequence[int], exemplar_ids: Sequence[str],
    routing_policy: dict,
) -> str:
    payload = {
        "promptVersion": prompt_version,
        "contractVersion": contract_version,
        "promotedLessonIds": sorted(set(int(value) for value in promoted_lesson_ids)),
        "exemplarIds": sorted(set(str(value) for value in exemplar_ids)),
        "routingPolicy": routing_policy,
    }
    encoded = json.dumps(payload, ensure_ascii=False, sort_keys=True,
                         separators=(",", ":"), allow_nan=False)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _validate_lesson(payload: dict, math_verified: bool,
                     cache_eligible: bool, overall_score: float) -> None:
    if not isinstance(payload, dict):
        raise TypeError("lesson payload must be a dictionary")
    _assert_privacy_clean(payload, "lesson_payload")
    if (math_verified is not True or cache_eligible is not True
            or not _valid_score(overall_score)):
        raise LessonNotCacheEligibleError("lesson has not passed verification")


def _valid_score(score: object) -> bool:
    return (not isinstance(score, bool) and isinstance(score, (int, float))
            and math.isfinite(score) and score >= 3.0)


def _require_text(value: object, name: str) -> str:
    if not isinstance(value, str) or not _canon_text(value).strip():
        raise ValueError(name + " must be a nonempty string")
    return value


def _require_int(value: object, name: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(name + " must be an integer")
    return value


def _clean_person(value: object, name: str) -> str:
    """Canonical person identifier: NFKC, zero-width/space stripped."""
    if not isinstance(value, str):
        raise ValueError(name + " must be a string")
    cleaned = _WHITESPACE.sub(" ", _canon_text(value)).strip()
    if not cleaned:
        raise ValueError(name + " must not be blank")
    return cleaned


# SQL fragment: characters removed by TRIM when deciding that a name is blank.
_BLANK_SQL = ("char(9,10,11,12,13,32,133,160,5760,8192,8193,8194,8195,8196,8197,"
              "8198,8199,8200,8201,8202,8203,8204,8205,8206,8207,8232,8233,8239,"
              "8287,8288,12288,65279)")


def _bigrams(value: str) -> set:
    return {value[index:index + 2] for index in range(len(value) - 1)} or {value}


def _is_lock_error(exc: sqlite3.OperationalError) -> bool:
    text = str(exc).lower()
    return "locked" in text or "busy" in text


_BASE_SCHEMA = """
CREATE TABLE IF NOT EXISTS verified_lessons (
    cache_key TEXT PRIMARY KEY,
    problem_hash TEXT NOT NULL,
    normalized_stem TEXT NOT NULL,
    model_version TEXT NOT NULL,
    prompt_version TEXT NOT NULL,
    protocol_version TEXT NOT NULL,
    validator_version TEXT NOT NULL,
    lesson_payload TEXT NOT NULL,
    overall_score REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'active'
        CHECK(status IN ('active', 'quarantined', 'revoked')),
    revoke_reason TEXT,
    hit_count INTEGER NOT NULL DEFAULT 0,
    last_hit_at REAL,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS verified_validator_idx
    ON verified_lessons(validator_version, status);
CREATE TABLE IF NOT EXISTS golden_exemplars (
    exemplar_id TEXT PRIMARY KEY,
    domain TEXT NOT NULL,
    topic_tags TEXT NOT NULL,
    normalized_stem TEXT NOT NULL,
    pedagogy_plan TEXT NOT NULL,
    primitives_used TEXT NOT NULL,
    overall_score REAL NOT NULL,
    updated_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS lesson_feedback (
    feedback_id INTEGER PRIMARY KEY AUTOINCREMENT,
    cache_key TEXT NOT NULL REFERENCES verified_lessons(cache_key),
    reason_code TEXT NOT NULL,
    user_note TEXT NOT NULL,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS repair_jobs (
    job_id INTEGER PRIMARY KEY AUTOINCREMENT,
    cache_key TEXT NOT NULL REFERENCES verified_lessons(cache_key),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK(status IN ('pending', 'claimed', 'completed')),
    created_at REAL NOT NULL,
    claimed_at REAL,
    completed_at REAL
);
CREATE UNIQUE INDEX IF NOT EXISTS repair_unfinished_idx
    ON repair_jobs(cache_key)
    WHERE status IN ('pending', 'claimed');
CREATE TABLE IF NOT EXISTS regression_runs (
    run_id TEXT PRIMARY KEY
        CHECK(length(trim(run_id, {BLANK})) > 0),
    suite_version TEXT NOT NULL
        CHECK(length(trim(suite_version, {BLANK})) > 0),
    total_cases INTEGER NOT NULL CHECK(total_cases >= 0),
    passed_cases INTEGER NOT NULL CHECK(passed_cases >= 0),
    failed_cases INTEGER NOT NULL CHECK(failed_cases >= 0),
    candidate_hash TEXT,
    metrics_json TEXT,
    created_at REAL NOT NULL,
    CHECK(passed_cases + failed_cases <= total_cases)
);
CREATE TRIGGER IF NOT EXISTS regression_runs_no_update
    BEFORE UPDATE ON regression_runs
    BEGIN SELECT RAISE(ABORT, 'regression runs are immutable'); END;
CREATE TRIGGER IF NOT EXISTS regression_runs_no_delete
    BEFORE DELETE ON regression_runs
    BEGIN SELECT RAISE(ABORT, 'regression runs are immutable'); END;
""".replace("{BLANK}", _BLANK_SQL)

_AGENT_LESSONS_TABLE = """
CREATE TABLE {NAME} (
    lesson_id INTEGER PRIMARY KEY AUTOINCREMENT,
    error_code TEXT NOT NULL,
    domain TEXT NOT NULL,
    trigger_pattern TEXT NOT NULL,
    root_cause TEXT NOT NULL,
    fix_strategy TEXT NOT NULL,
    source_job_id INTEGER,
    status TEXT NOT NULL DEFAULT 'candidate'
        CHECK(status IN ('candidate', 'promoted')),
    approved_by TEXT,
    regression_passed INTEGER NOT NULL DEFAULT 0
        CHECK(regression_passed IN (0, 1)),
    regression_run_id TEXT REFERENCES regression_runs(run_id),
    proposed_by TEXT NOT NULL DEFAULT 'agent',
    created_at REAL NOT NULL,
    promoted_at REAL,
    CHECK(status = 'candidate' OR (
        approved_by IS NOT NULL
        AND length(trim(approved_by, {BLANK})) > 0
        AND regression_passed = 1
        AND regression_run_id IS NOT NULL
        AND promoted_at IS NOT NULL))
)
""".replace("{BLANK}", _BLANK_SQL)

_AGENT_LESSONS_TRIGGERS = (
    # A lesson must enter as a candidate; it can only become promoted by UPDATE.
    """CREATE TRIGGER IF NOT EXISTS agent_lessons_insert_candidate_only
        BEFORE INSERT ON agent_lessons WHEN NEW.status != 'candidate'
        BEGIN SELECT RAISE(ABORT, 'agent lessons must start as candidates'); END""",
    # candidate -> promoted requires a passing regression run and a distinct,
    # human-looking approver; the CHECK constraint covers the nonblank fields.
    """CREATE TRIGGER IF NOT EXISTS agent_lessons_promotion_gate
        BEFORE UPDATE ON agent_lessons
        WHEN NEW.status = 'promoted' AND (
            NOT EXISTS (SELECT 1 FROM regression_runs r
                        WHERE r.run_id = NEW.regression_run_id
                          AND r.total_cases > 0
                          AND r.passed_cases = r.total_cases
                          AND r.failed_cases = 0)
            OR lower(trim(NEW.approved_by, {BLANK}))
                IN ('ai', 'self', 'auto', 'system', 'agent')
            OR lower(trim(NEW.approved_by, {BLANK}))
                = lower(trim(OLD.proposed_by, {BLANK})))
        BEGIN SELECT RAISE(ABORT, 'promotion gate violated'); END""".replace(
        "{BLANK}", _BLANK_SQL),
    # promoted rows are frozen: no demotion, edit or deletion.
    """CREATE TRIGGER IF NOT EXISTS agent_lessons_promoted_immutable
        BEFORE UPDATE ON agent_lessons WHEN OLD.status = 'promoted'
        BEGIN SELECT RAISE(ABORT, 'promoted lessons are immutable'); END""",
    """CREATE TRIGGER IF NOT EXISTS agent_lessons_promoted_no_delete
        BEFORE DELETE ON agent_lessons WHEN OLD.status = 'promoted'
        BEGIN SELECT RAISE(ABORT, 'promoted lessons are immutable'); END""",
)


_POLICY_TABLES = (
    """CREATE TABLE IF NOT EXISTS policy_bundles (
        bundle_version TEXT PRIMARY KEY CHECK(length(trim(bundle_version, {BLANK})) > 0),
        bundle_hash TEXT NOT NULL UNIQUE CHECK(length(trim(bundle_hash, {BLANK})) > 0),
        prompt_version TEXT NOT NULL CHECK(length(trim(prompt_version, {BLANK})) > 0),
        contract_version TEXT NOT NULL CHECK(length(trim(contract_version, {BLANK})) > 0),
        promoted_lesson_ids TEXT NOT NULL,
        exemplar_ids TEXT NOT NULL,
        routing_policy TEXT NOT NULL,
        created_by TEXT NOT NULL CHECK(length(trim(created_by, {BLANK})) > 0),
        created_at REAL NOT NULL
    )""",
    """CREATE TABLE IF NOT EXISTS policy_releases (
        release_id INTEGER PRIMARY KEY AUTOINCREMENT,
        bundle_version TEXT NOT NULL REFERENCES policy_bundles(bundle_version),
        bundle_hash TEXT NOT NULL,
        release_kind TEXT NOT NULL CHECK(release_kind IN ('promote', 'rollback')),
        regression_run_id TEXT REFERENCES regression_runs(run_id),
        approved_by TEXT NOT NULL CHECK(length(trim(approved_by, {BLANK})) > 0),
        reason TEXT NOT NULL,
        released_at REAL NOT NULL
    )""",
)

_POLICY_TRIGGERS = (
    """CREATE TRIGGER IF NOT EXISTS policy_bundles_no_update
        BEFORE UPDATE ON policy_bundles
        BEGIN SELECT RAISE(ABORT, 'policy bundles are immutable'); END""",
    """CREATE TRIGGER IF NOT EXISTS policy_bundles_no_delete
        BEFORE DELETE ON policy_bundles
        BEGIN SELECT RAISE(ABORT, 'policy bundles are immutable'); END""",
    """CREATE TRIGGER IF NOT EXISTS policy_releases_no_update
        BEFORE UPDATE ON policy_releases
        BEGIN SELECT RAISE(ABORT, 'policy releases are immutable'); END""",
    """CREATE TRIGGER IF NOT EXISTS policy_releases_no_delete
        BEFORE DELETE ON policy_releases
        BEGIN SELECT RAISE(ABORT, 'policy releases are immutable'); END""",
    """CREATE TRIGGER policy_releases_insert_gate
        BEFORE INSERT ON policy_releases
        BEGIN
            SELECT RAISE(ABORT, 'bundle hash mismatch') WHERE NOT EXISTS (
                SELECT 1 FROM policy_bundles b
                WHERE b.bundle_version = NEW.bundle_version
                  AND b.bundle_hash = NEW.bundle_hash);
            SELECT RAISE(ABORT, 'human approver required')
                WHERE lower(trim(NEW.approved_by, {BLANK}))
                    IN ('ai', 'self', 'auto', 'system', 'agent');
            SELECT RAISE(ABORT, 'creator cannot approve release')
                WHERE NEW.release_kind = 'promote' AND EXISTS (
                    SELECT 1 FROM policy_bundles b
                    WHERE b.bundle_version = NEW.bundle_version
                      AND lower(trim(NEW.approved_by, {BLANK}))
                          = lower(trim(b.created_by, {BLANK})));
            SELECT RAISE(ABORT, 'full matching regression required')
                WHERE NEW.release_kind = 'promote' AND NOT EXISTS (
                    SELECT 1 FROM regression_runs r
                    WHERE r.run_id = NEW.regression_run_id
                      AND r.total_cases > 0 AND r.passed_cases = r.total_cases
                      AND r.failed_cases = 0 AND r.candidate_hash = NEW.bundle_hash);
            SELECT RAISE(ABORT, 'rollback target was never promoted')
                WHERE NEW.release_kind = 'rollback' AND NOT EXISTS (
                    SELECT 1 FROM policy_releases prev
                    WHERE prev.bundle_version = NEW.bundle_version
                      AND prev.release_kind = 'promote');
        END""",
)


class AgentMemoryStore:
    normalize_problem_stem = staticmethod(normalize_problem_stem)
    build_cache_key = staticmethod(build_cache_key)
    compute_policy_bundle_hash = staticmethod(compute_policy_bundle_hash)

    def __init__(self, db_path: str = "data/agent_memory.sqlite") -> None:
        self.db_path = str(db_path)
        db = self._connect()
        try:
            try:
                db.execute("PRAGMA journal_mode=WAL")
            except sqlite3.OperationalError:
                pass  # another process holds the file; WAL is persistent anyway
            db.executescript(_BASE_SCHEMA)
            db.execute("BEGIN IMMEDIATE")
            try:
                self._init_schema(db)
                db.commit()
            except Exception:
                db.rollback()
                raise
        finally:
            db.close()

    @staticmethod
    def _init_schema(db: sqlite3.Connection) -> None:
        columns = {row[1] for row in db.execute("PRAGMA table_info(regression_runs)")}
        for name in ("candidate_hash", "metrics_json"):
            if name not in columns:
                db.execute("ALTER TABLE regression_runs ADD COLUMN " + name + " TEXT")
        AgentMemoryStore._init_agent_lessons(db)
        for statement in _POLICY_TABLES:
            db.execute(statement.replace("{BLANK}", _BLANK_SQL))
        for statement in _POLICY_TRIGGERS[:-1]:
            db.execute(statement)
        db.execute("DROP TRIGGER IF EXISTS policy_releases_insert_gate")
        db.execute(_POLICY_TRIGGERS[-1].replace("{BLANK}", _BLANK_SQL))

    @staticmethod
    def _init_agent_lessons(db: sqlite3.Connection) -> None:
        columns = {row[1] for row in db.execute("PRAGMA table_info(agent_lessons)")}
        if columns and "regression_run_id" not in columns:
            # Legacy table without the promotion gate: rebuild it. Legacy
            # "promoted" rows cannot prove a regression run, so they return to
            # the candidate state and must be promoted again through the gate.
            db.execute("ALTER TABLE agent_lessons RENAME TO agent_lessons_legacy")
            db.execute(_AGENT_LESSONS_TABLE.replace("{NAME}", "agent_lessons"))
            db.execute("""INSERT INTO agent_lessons
                (lesson_id, error_code, domain, trigger_pattern, root_cause,
                 fix_strategy, source_job_id, status, approved_by,
                 regression_passed, regression_run_id, proposed_by, created_at,
                 promoted_at)
                SELECT lesson_id, error_code, domain, trigger_pattern, root_cause,
                       fix_strategy, source_job_id, 'candidate', NULL, 0, NULL,
                       'agent', created_at, NULL
                FROM agent_lessons_legacy""")
            db.execute("DROP TABLE agent_lessons_legacy")
        elif not columns:
            db.execute(_AGENT_LESSONS_TABLE.replace("{NAME}", "agent_lessons"))
        db.execute("DROP TRIGGER IF EXISTS agent_lessons_promotion_gate")
        for statement in _AGENT_LESSONS_TRIGGERS:
            db.execute(statement)

    def _connect(self, busy_timeout: float = 5.0) -> sqlite3.Connection:
        db = sqlite3.connect(self.db_path, timeout=busy_timeout)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("PRAGMA synchronous = NORMAL")
        return db

    @staticmethod
    def _identity(stem: str, model_version: str, prompt_version: str,
                  protocol_version: str, validator_version: str) -> tuple:
        normalized = normalize_problem_stem(stem)
        problem_hash = hashlib.sha256(normalized.encode("utf-8")).hexdigest()
        key = build_cache_key(problem_hash, model_version, prompt_version,
                              protocol_version, validator_version)
        return normalized, problem_hash, key

    def save_verified_lesson(
        self, stem: str, model_version: str, prompt_version: str,
        protocol_version: str, validator_version: str, lesson_payload: dict,
        math_verified: bool, cache_eligible: bool, overall_score: float,
    ) -> str:
        for name, value in (("stem", stem), ("model_version", model_version),
                            ("prompt_version", prompt_version),
                            ("protocol_version", protocol_version),
                            ("validator_version", validator_version)):
            _assert_privacy_clean(value, name)
        _validate_lesson(lesson_payload, math_verified, cache_eligible, overall_score)
        normalized, problem_hash, key = self._identity(
            stem, model_version, prompt_version, protocol_version, validator_version)
        serialized = json.dumps(lesson_payload, ensure_ascii=False, sort_keys=True)
        now = time.time()
        db = self._connect()
        try:
            db.execute("BEGIN IMMEDIATE")
            existing = db.execute(
                "SELECT status FROM verified_lessons WHERE cache_key = ?", (key,)
            ).fetchone()
            if existing and existing["status"] != "active":
                raise LessonNotCacheEligibleError(
                    "isolated or revoked lesson requires an explicit repair path")
            if existing:
                db.execute("""UPDATE verified_lessons
                    SET lesson_payload = ?, overall_score = ?, updated_at = ?
                    WHERE cache_key = ?""", (serialized, overall_score, now, key))
            else:
                db.execute("""INSERT INTO verified_lessons
                    (cache_key, problem_hash, normalized_stem, model_version,
                     prompt_version, protocol_version, validator_version,
                     lesson_payload, overall_score, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (key, problem_hash, normalized, model_version, prompt_version,
                     protocol_version, validator_version, serialized, overall_score,
                     now, now))
            db.commit()
            return key
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def get_verified_lesson(
        self, stem: str, model_version: str, prompt_version: str,
        protocol_version: str, validator_version: str,
    ) -> dict | None:
        """Cache lookup. Lock contention degrades to a cache miss (None)."""
        _, _, key = self._identity(stem, model_version, prompt_version,
                                   protocol_version, validator_version)
        db = None
        try:
            db = self._connect(busy_timeout=0.25)
            # Lock-free read first (WAL readers never block on writers).
            found = db.execute(
                "SELECT * FROM verified_lessons WHERE cache_key = ? AND status = 'active'",
                (key,)).fetchone()
            if found is None:
                return None
            # Best-effort hit counter; a lock timeout is treated as a miss.
            db.execute("BEGIN IMMEDIATE")
            try:
                updated = db.execute("""UPDATE verified_lessons
                    SET hit_count = hit_count + 1, last_hit_at = ?
                    WHERE cache_key = ? AND status = 'active'""",
                    (time.time(), key))
                if updated.rowcount == 0:
                    db.rollback()
                    return None
                found = db.execute("SELECT * FROM verified_lessons WHERE cache_key = ?",
                                   (key,)).fetchone()
                db.commit()
            except Exception:
                db.rollback()
                raise
            result = dict(found)
            result["lesson_payload"] = json.loads(result["lesson_payload"])
            return result
        except sqlite3.OperationalError as exc:
            if _is_lock_error(exc):
                return None
            raise
        except ValueError:
            return None  # unreadable stored payload: fail closed as a miss
        finally:
            if db is not None:
                db.close()

    def revoke_by_validator_version(self, validator_version: str,
                                    reason: str) -> int:
        if (not isinstance(validator_version, str) or not validator_version.strip()
                or not isinstance(reason, str) or not reason.strip()):
            raise ValueError("validator version and reason are required")
        _assert_privacy_clean(validator_version, "validator_version")
        _assert_privacy_clean(reason, "reason")
        db = self._connect()
        try:
            with db:
                result = db.execute("""UPDATE verified_lessons
                    SET status = 'revoked', revoke_reason = ?, updated_at = ?
                    WHERE validator_version = ? AND status != 'revoked'""",
                    (reason.strip(), time.time(), validator_version))
            return result.rowcount
        finally:
            db.close()

    def upsert_golden_exemplar(
        self, exemplar_id: str, domain: str, topic_tags: list,
        normalized_stem: str, pedagogy_plan: dict, primitives_used: list,
        overall_score: float,
    ) -> None:
        for name, value in (("exemplar_id", exemplar_id), ("domain", domain),
                            ("topic_tags", topic_tags),
                            ("normalized_stem", normalized_stem),
                            ("pedagogy_plan", pedagogy_plan),
                            ("primitives_used", primitives_used)):
            _assert_privacy_clean(value, name)
        if not _valid_score(overall_score):
            raise LessonNotCacheEligibleError("exemplar score must be at least 3.0")
        _require_text(exemplar_id, "exemplar ID")
        _require_text(domain, "domain")
        if not isinstance(topic_tags, (list, tuple)):
            raise ValueError("topic_tags must be a list of nonblank strings")
        for tag in topic_tags:
            if not isinstance(tag, str):
                raise ValueError("topic_tags must contain only strings")
            try:
                normalize_problem_stem(tag)
            except ValueError:
                raise ValueError("topic_tags must not contain blank tags") from None
        if not isinstance(pedagogy_plan, dict):
            raise ValueError("pedagogy_plan must be a dictionary")
        if not isinstance(primitives_used, (list, tuple)):
            raise ValueError("primitives_used must be a list")
        normalized = normalize_problem_stem(normalized_stem)
        db = self._connect()
        try:
            with db:
                db.execute("""INSERT INTO golden_exemplars
                    (exemplar_id, domain, topic_tags, normalized_stem,
                     pedagogy_plan, primitives_used, overall_score, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(exemplar_id) DO UPDATE SET
                    domain=excluded.domain, topic_tags=excluded.topic_tags,
                    normalized_stem=excluded.normalized_stem,
                    pedagogy_plan=excluded.pedagogy_plan,
                    primitives_used=excluded.primitives_used,
                    overall_score=excluded.overall_score,
                    updated_at=excluded.updated_at""",
                    (exemplar_id, domain, json.dumps(list(topic_tags), ensure_ascii=False),
                     normalized, json.dumps(pedagogy_plan, ensure_ascii=False),
                     json.dumps(list(primitives_used), ensure_ascii=False),
                     overall_score, time.time()))
        finally:
            db.close()

    def retrieve_golden_exemplars(self, stem: str, domain: str = None,
                                  top_k: int = 2) -> list:
        if not isinstance(top_k, int) or isinstance(top_k, bool) or top_k < 0:
            raise ValueError("top_k must be a nonnegative integer")
        if top_k == 0:
            return []
        normalized = normalize_problem_stem(stem)
        query_bigrams = _bigrams(normalized)
        db = self._connect()
        try:
            if domain is None:
                rows = db.execute("SELECT * FROM golden_exemplars").fetchall()
            else:
                rows = db.execute("SELECT * FROM golden_exemplars WHERE domain = ?",
                                  (domain,)).fetchall()
        finally:
            db.close()
        ranked = []
        for row in rows:
            try:
                item = dict(row)
                item["topic_tags"] = json.loads(item["topic_tags"])
                item["pedagogy_plan"] = json.loads(item["pedagogy_plan"])
                item["primitives_used"] = json.loads(item["primitives_used"])
                target_bigrams = _bigrams(item["normalized_stem"])
                jaccard = (len(query_bigrams & target_bigrams)
                           / len(query_bigrams | target_bigrams))
                tags = item["topic_tags"]
                if isinstance(tags, str):
                    tags = [tags]
                matches = 0
                for tag in tags if isinstance(tags, list) else ():
                    try:
                        if isinstance(tag, str) and normalize_problem_stem(tag) in normalized:
                            matches += 1
                    except (TypeError, ValueError):
                        continue  # one bad tag must not poison the retrieval
                item["similarity"] = jaccard + 0.1 * matches
            except (TypeError, ValueError, KeyError, ZeroDivisionError):
                continue  # skip a corrupt row instead of failing every query
            ranked.append(item)
        ranked.sort(key=lambda item: (-item["similarity"], -item["overall_score"],
                                      item["exemplar_id"]))
        return ranked[:top_k]

    def submit_feedback(self, cache_key: str, reason_code: str,
                        user_note: str = "") -> int:
        if not isinstance(reason_code, str) or reason_code not in _REASON_CODES:
            raise ValueError("unsupported feedback reason")
        if not isinstance(cache_key, str) or not cache_key.strip():
            raise ValueError("cache key must be a nonempty string")
        if not isinstance(user_note, str):
            raise InvalidPayloadError("user_note must be a string")
        _assert_privacy_clean(user_note, "user_note")
        db = self._connect()
        try:
            db.execute("BEGIN IMMEDIATE")
            lesson = db.execute("SELECT status FROM verified_lessons WHERE cache_key = ?",
                                (cache_key,)).fetchone()
            if lesson is None:
                raise ValueError("unknown cache key")
            now = time.time()
            cursor = db.execute("""INSERT INTO lesson_feedback
                (cache_key, reason_code, user_note, created_at) VALUES (?, ?, ?, ?)""",
                (cache_key, reason_code, user_note, now))
            if reason_code in _QUARANTINE_CODES and lesson["status"] != "revoked":
                db.execute("""UPDATE verified_lessons SET status = 'quarantined',
                    updated_at = ? WHERE cache_key = ?""", (now, cache_key))
                db.execute("""INSERT INTO repair_jobs (cache_key, created_at)
                    SELECT ?, ? WHERE NOT EXISTS
                    (SELECT 1 FROM repair_jobs WHERE cache_key = ?
                     AND status IN ('pending', 'claimed'))""", (cache_key, now, cache_key))
            db.commit()
            return cursor.lastrowid
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def claim_next_repair_job(self, lease_timeout_sec: float = 900.0) -> dict | None:
        """Claim the oldest pending job, or a claimed one whose lease expired."""
        if (isinstance(lease_timeout_sec, bool)
                or not isinstance(lease_timeout_sec, (int, float))
                or not math.isfinite(lease_timeout_sec) or lease_timeout_sec <= 0):
            raise ValueError("lease_timeout_sec must be a positive number")
        db = self._connect()
        try:
            db.execute("BEGIN IMMEDIATE")
            now = time.time()
            row = db.execute("""SELECT * FROM repair_jobs
                WHERE status = 'pending'
                   OR (status = 'claimed'
                       AND (claimed_at IS NULL OR claimed_at <= ?))
                ORDER BY (status = 'claimed'), job_id LIMIT 1""",
                (now - lease_timeout_sec,)).fetchone()
            if row is None:
                db.commit()
                return None
            db.execute("""UPDATE repair_jobs SET status = 'claimed', claimed_at = ?
                WHERE job_id = ?""", (now, row["job_id"]))
            result = dict(db.execute("SELECT * FROM repair_jobs WHERE job_id = ?",
                                     (row["job_id"],)).fetchone())
            db.commit()
            return result
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def complete_repair_job(self, job_id: int, new_lesson_payload: dict,
                            independently_reverified: bool) -> None:
        """Finish a repair. The repaired lesson must be re-verified independently
        of the process that produced it, so the flag is mandatory and must be True.
        """
        if independently_reverified is not True:
            raise LessonNotCacheEligibleError(
                "repaired lesson requires independent re-verification")
        _require_int(job_id, "job_id")
        if not isinstance(new_lesson_payload, dict):
            raise TypeError("new lesson payload must be a dictionary")
        _validate_lesson(new_lesson_payload,
                         new_lesson_payload.get("math_verified"),
                         new_lesson_payload.get("cache_eligible"),
                         new_lesson_payload.get("overall_score"))
        serialized = json.dumps(new_lesson_payload, ensure_ascii=False, sort_keys=True)
        db = self._connect()
        try:
            db.execute("BEGIN IMMEDIATE")
            job = db.execute("SELECT cache_key, status FROM repair_jobs WHERE job_id = ?",
                             (job_id,)).fetchone()
            if job is None or job["status"] != "claimed":
                raise ValueError("repair job must be claimed")
            lesson = db.execute("SELECT status FROM verified_lessons WHERE cache_key = ?",
                                (job["cache_key"],)).fetchone()
            if lesson is None or lesson["status"] != "quarantined":
                raise ValueError("only quarantined lessons may be repaired")
            now = time.time()
            db.execute("""UPDATE verified_lessons SET lesson_payload = ?,
                overall_score = ?, status = 'active', updated_at = ?
                WHERE cache_key = ?""",
                (serialized, new_lesson_payload["overall_score"], now, job["cache_key"]))
            db.execute("""UPDATE repair_jobs SET status = 'completed', completed_at = ?
                WHERE job_id = ?""", (now, job_id))
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def record_agent_lesson(
        self, error_code: str, domain: str, trigger_pattern: str,
        root_cause: str, fix_strategy: str, source_job_id: int,
        proposed_by: str = "agent",
    ) -> int:
        fields = (("error_code", error_code), ("domain", domain),
                  ("trigger_pattern", trigger_pattern), ("root_cause", root_cause),
                  ("fix_strategy", fix_strategy), ("proposed_by", proposed_by))
        for name, value in fields:
            _assert_privacy_clean(value, name)
        if any(not isinstance(value, str) or not _canon_text(value).strip()
               for _, value in fields):
            raise ValueError("agent lesson fields must be nonempty")
        if _require_int(source_job_id, "source_job_id") < 1:
            raise ValueError("source_job_id must be positive")
        proposer = _clean_person(proposed_by, "proposed_by")
        db = self._connect()
        try:
            with db:
                cursor = db.execute("""INSERT INTO agent_lessons
                    (error_code, domain, trigger_pattern, root_cause,
                     fix_strategy, source_job_id, proposed_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (error_code, domain, trigger_pattern, root_cause,
                     fix_strategy, source_job_id, proposer, time.time()))
            return cursor.lastrowid
        finally:
            db.close()

    def summarize_recurring_lessons(self, min_count: int = 2) -> list:
        if not isinstance(min_count, int) or isinstance(min_count, bool) or min_count < 1:
            raise ValueError("min_count must be a positive integer")
        db = self._connect()
        try:
            rows = db.execute("""SELECT error_code, domain, root_cause,
                fix_strategy, COUNT(*) AS occurrence_count
                FROM agent_lessons WHERE status = 'candidate'
                GROUP BY error_code, domain, root_cause, fix_strategy
                HAVING COUNT(*) >= ?
                ORDER BY occurrence_count DESC, error_code, domain, root_cause,
                         fix_strategy""", (min_count,)).fetchall()
            return [dict(row) for row in rows]
        finally:
            db.close()

    def record_regression_run(self, run_id: str, suite_version: str,
                              total_cases: int, passed_cases: int,
                              failed_cases: int, *, candidate_hash: str | None = None,
                              metrics: dict | None = None) -> str:
        """Persist an immutable regression-suite result usable as a promotion proof."""
        _require_text(run_id, "run_id")
        _require_text(suite_version, "suite_version")
        _assert_privacy_clean(run_id, "run_id")
        _assert_privacy_clean(suite_version, "suite_version")
        counts = [_require_int(value, name) for name, value in (
            ("total_cases", total_cases), ("passed_cases", passed_cases),
            ("failed_cases", failed_cases))]
        if min(counts) < 0 or counts[1] + counts[2] > counts[0]:
            raise ValueError("regression case counts are inconsistent")
        if candidate_hash is not None:
            _require_text(candidate_hash, "candidate_hash")
            _assert_privacy_clean(candidate_hash, "candidate_hash")
        if metrics is not None:
            if not isinstance(metrics, dict):
                raise ValueError("metrics must be a dictionary")
            _assert_privacy_clean(metrics, "metrics")
        metrics_json = (json.dumps(metrics, ensure_ascii=False, separators=(",", ":"),
                                   allow_nan=False) if metrics is not None else None)
        db = self._connect()
        try:
            with db:
                try:
                    db.execute("""INSERT INTO regression_runs
                        (run_id, suite_version, total_cases, passed_cases,
                         failed_cases, candidate_hash, metrics_json, created_at)
                         VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                        (run_id.strip(), suite_version.strip(), *counts,
                         candidate_hash, metrics_json, time.time()))
                except sqlite3.IntegrityError:
                    raise ValueError("regression run already recorded or invalid") from None
            return run_id.strip()
        finally:
            db.close()

    def promote_agent_lesson(self, lesson_id: int, approved_by: str,
                             regression_passed: bool,
                             regression_run_id: str) -> None:
        _require_int(lesson_id, "lesson_id")
        approver = _clean_person(approved_by, "approver")
        _assert_privacy_clean(approver, "approved_by")
        approver_key = _WHITESPACE.sub("", approver).casefold()
        if approver_key in _FORBIDDEN_APPROVERS:
            raise ValueError("a human approver is required")
        if regression_passed is not True:
            raise ValueError("regression suite must pass before promotion")
        _require_text(regression_run_id, "regression_run_id")
        run_id = regression_run_id.strip()
        db = self._connect()
        try:
            db.execute("BEGIN IMMEDIATE")
            lesson = db.execute("""SELECT status, proposed_by FROM agent_lessons
                WHERE lesson_id = ?""", (lesson_id,)).fetchone()
            if lesson is None or lesson["status"] != "candidate":
                raise ValueError("unknown or already promoted agent lesson")
            run = db.execute("""SELECT total_cases, passed_cases, failed_cases
                FROM regression_runs
                WHERE run_id = ?""", (run_id,)).fetchone()
            if run is None:
                raise ValueError("unknown regression run")
            if (run["total_cases"] <= 0 or run["passed_cases"] != run["total_cases"]
                    or run["failed_cases"] != 0):
                raise ValueError("regression run did not pass all cases")
            proposer_key = _WHITESPACE.sub("", lesson["proposed_by"]).casefold()
            if approver_key == proposer_key:
                raise ValueError("approver must differ from the proposer")
            db.execute("""UPDATE agent_lessons
                SET status = 'promoted', approved_by = ?, regression_passed = 1,
                    regression_run_id = ?, promoted_at = ?
                WHERE lesson_id = ? AND status = 'candidate'""",
                (approver, run_id, time.time(), lesson_id))
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def list_promoted_lessons(
        self, domain: str | None = None, *, active_ids: Sequence[int] | None = None,
        limit: int = 12,
    ) -> list[dict]:
        if isinstance(limit, bool) or not isinstance(limit, int) or limit < 0:
            raise ValueError("limit must be a nonnegative integer")
        if limit == 0:
            return []
        params: list = []
        query = "SELECT * FROM agent_lessons WHERE status = 'promoted'"
        if active_ids is not None:
            ids = list(active_ids)
            if any(isinstance(value, bool) or not isinstance(value, int)
                   for value in ids):
                raise ValueError("active_ids must contain integers")
            if not ids:
                return []
            query += " AND lesson_id IN (" + ",".join("?" for _ in ids) + ")"
            params.extend(ids)
        if domain is not None and domain:
            query += " AND (domain = ? OR domain = '通用')"
            params.append(domain)
        query += " ORDER BY lesson_id ASC LIMIT ?"
        params.append(limit)
        db = self._connect()
        try:
            return [dict(row) for row in db.execute(query, params).fetchall()]
        finally:
            db.close()

    @staticmethod
    def _unpack_bundle(row: sqlite3.Row) -> dict:
        result = dict(row)
        for name in ("promoted_lesson_ids", "exemplar_ids", "routing_policy"):
            result[name] = json.loads(result[name])
        return result

    @staticmethod
    def _human_approver(value: str) -> str:
        approver = _clean_person(value, "approved_by")
        _assert_privacy_clean(approver, "approved_by")
        if _WHITESPACE.sub("", approver).casefold() in _FORBIDDEN_APPROVERS:
            raise ValueError("a human approver is required")
        return approver

    def register_policy_bundle(
        self, bundle_version: str, *, prompt_version: str,
        contract_version: str, promoted_lesson_ids: Sequence[int] = (),
        exemplar_ids: Sequence[str] = (), routing_policy: dict | None = None,
        created_by: str = "agent",
    ) -> dict:
        for name, value in (("bundle_version", bundle_version),
                            ("prompt_version", prompt_version),
                            ("contract_version", contract_version)):
            _require_text(value, name)
            _assert_privacy_clean(value, name)
        creator = _clean_person(created_by, "created_by")
        _assert_privacy_clean(creator, "created_by")
        policy = {} if routing_policy is None else routing_policy
        if not isinstance(policy, dict):
            raise ValueError("routing_policy must be a dictionary")
        _assert_privacy_clean(policy, "routing_policy")
        lesson_ids = list(promoted_lesson_ids)
        exemplars = list(exemplar_ids)
        for lesson_id in lesson_ids:
            _require_int(lesson_id, "lesson_id")
        for exemplar_id in exemplars:
            _require_text(exemplar_id, "exemplar_id")
            _assert_privacy_clean(exemplar_id, "exemplar_id")
        lesson_ids = sorted(set(lesson_ids))
        exemplars = sorted(set(exemplars))
        bundle_hash = compute_policy_bundle_hash(
            prompt_version, contract_version, lesson_ids, exemplars, policy)
        db = self._connect()
        try:
            db.execute("BEGIN IMMEDIATE")
            for lesson_id in lesson_ids:
                row = db.execute("SELECT status FROM agent_lessons WHERE lesson_id = ?",
                                 (lesson_id,)).fetchone()
                if row is None or row["status"] != "promoted":
                    raise ValueError("policy lesson must already be promoted")
            for exemplar_id in exemplars:
                if db.execute("SELECT 1 FROM golden_exemplars WHERE exemplar_id = ?",
                              (exemplar_id,)).fetchone() is None:
                    raise ValueError("unknown exemplar_id")
            db.execute("""INSERT INTO policy_bundles
                (bundle_version, bundle_hash, prompt_version, contract_version,
                 promoted_lesson_ids, exemplar_ids, routing_policy, created_by, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (bundle_version, bundle_hash, prompt_version, contract_version,
                 json.dumps(lesson_ids), json.dumps(exemplars, ensure_ascii=False),
                 json.dumps(policy, ensure_ascii=False, sort_keys=True,
                            separators=(",", ":"), allow_nan=False), creator, time.time()))
            row = db.execute("SELECT * FROM policy_bundles WHERE bundle_version = ?",
                             (bundle_version,)).fetchone()
            db.commit()
            return self._unpack_bundle(row)
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def activate_policy_bundle(
        self, bundle_version: str, *, approved_by: str, regression_run_id: str,
        expected_bundle_hash: str, reason: str = "approved release",
    ) -> dict:
        _require_text(bundle_version, "bundle_version")
        _assert_privacy_clean(bundle_version, "bundle_version")
        approver = self._human_approver(approved_by)
        _require_text(regression_run_id, "regression_run_id")
        _assert_privacy_clean(regression_run_id, "regression_run_id")
        _require_text(expected_bundle_hash, "expected_bundle_hash")
        _assert_privacy_clean(expected_bundle_hash, "expected_bundle_hash")
        _require_text(reason, "reason")
        _assert_privacy_clean(reason, "reason")
        db = self._connect()
        try:
            db.execute("BEGIN IMMEDIATE")
            bundle = db.execute("SELECT * FROM policy_bundles WHERE bundle_version = ?",
                                (bundle_version,)).fetchone()
            if bundle is None:
                raise ValueError("unknown policy bundle")
            if bundle["bundle_hash"] != expected_bundle_hash:
                raise ValueError("bundle hash mismatch")
            if _WHITESPACE.sub("", approver).casefold() == _WHITESPACE.sub(
                    "", bundle["created_by"]).casefold():
                raise ValueError("approver must differ from creator")
            run = db.execute("""SELECT total_cases, passed_cases, failed_cases,
                candidate_hash FROM regression_runs WHERE run_id = ?""",
                (regression_run_id,)).fetchone()
            if (run is None or run["total_cases"] <= 0
                    or run["passed_cases"] != run["total_cases"]
                    or run["failed_cases"] != 0
                    or run["candidate_hash"] != bundle["bundle_hash"]):
                raise ValueError("full regression for bundle hash is required")
            cursor = db.execute("""INSERT INTO policy_releases
                (bundle_version, bundle_hash, release_kind, regression_run_id,
                 approved_by, reason, released_at)
                VALUES (?, ?, 'promote', ?, ?, ?, ?)""",
                (bundle_version, bundle["bundle_hash"], regression_run_id,
                 approver, reason, time.time()))
            release = dict(db.execute("SELECT * FROM policy_releases WHERE release_id = ?",
                                      (cursor.lastrowid,)).fetchone())
            db.commit()
            return release
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def rollback_policy_bundle(
        self, target_bundle_version: str, *, approved_by: str, reason: str,
    ) -> dict:
        _require_text(target_bundle_version, "target_bundle_version")
        _assert_privacy_clean(target_bundle_version, "target_bundle_version")
        approver = self._human_approver(approved_by)
        _require_text(reason, "reason")
        _assert_privacy_clean(reason, "reason")
        db = self._connect()
        try:
            db.execute("BEGIN IMMEDIATE")
            bundle = db.execute("""SELECT b.bundle_hash FROM policy_bundles b
                WHERE b.bundle_version = ? AND EXISTS (
                    SELECT 1 FROM policy_releases r WHERE r.bundle_version = b.bundle_version
                    AND r.release_kind = 'promote')""",
                (target_bundle_version,)).fetchone()
            if bundle is None:
                raise ValueError("rollback target was never promoted")
            cursor = db.execute("""INSERT INTO policy_releases
                (bundle_version, bundle_hash, release_kind, approved_by, reason, released_at)
                VALUES (?, ?, 'rollback', ?, ?, ?)""",
                (target_bundle_version, bundle["bundle_hash"], approver,
                 reason, time.time()))
            release = dict(db.execute("SELECT * FROM policy_releases WHERE release_id = ?",
                                      (cursor.lastrowid,)).fetchone())
            db.commit()
            return release
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    def get_active_policy_bundle(self) -> dict | None:
        db = self._connect()
        try:
            row = db.execute("""SELECT b.*, r.release_id, r.release_kind,
                r.approved_by, r.released_at FROM policy_releases r
                JOIN policy_bundles b ON b.bundle_version = r.bundle_version
                ORDER BY r.release_id DESC LIMIT 1""").fetchone()
            return self._unpack_bundle(row) if row is not None else None
        finally:
            db.close()
