"""Repository source guard for prohibited cloud calls and narrow defense exceptions."""

from __future__ import annotations

import json
import re
import tempfile
import unittest
from pathlib import Path
from typing import Any, Dict, Iterable, List, Tuple

ROOT = Path(__file__).resolve().parent.parent
ALLOWLIST_PATH = ROOT / "scripts" / "volc_scan_allowlist.json"
# 扫描词一律按小写比较（大小写不敏感），避免 `ark_api_key` / `Doubao` 等变体漏检。
TERMS = tuple(term.lower() for term in (
    "volces.com", "volcengine.com", "ARK_API_KEY", "ARK_VLM_MODEL",
    "ARK_ENDPOINT", "ARK_CHAT_COMPLETIONS_URL", "openspeech.bytedance.com",
    "SEED_TTS", "DOUBAO_", "VOLC_TTS_", "doubao", "volc_", "ark_base_url",
))


def has_term(text: str) -> bool:
    lowered = text.lower()
    return any(term in lowered for term in TERMS)

SUFFIXES = frozenset({".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
                      ".sh", ".json", ".yaml", ".yml", ".toml"})
EXCLUDED_DIRS = frozenset({".git", "node_modules", "dist", ".venv", "__pycache__"})
# 静态/生成数据中仅含只读历史“抽出模型名”标签（如 vlmModel / tokenUsage.model 的
# doubao-seed-* 字符串），不是调用代码，因此精确排除这三处；所有业务源码仍必须白名单外 0 命中。
#   - public/book_catalogs/*.json：已生成的静态书目元数据（tracked）
#   - pipeline/cache/、pipeline/backups/：本地抽题缓存/备份（gitignored 生成物）
EXCLUDED_DATA_PREFIXES = (("public", "book_catalogs"), ("pipeline", "cache"), ("pipeline", "backups"))
# 严格收敛在 tasks/M1-004.md 3.2 表：拦截/脱敏防护代码与断言“火山被拦截”的测试。
ALLOWED_FILES = frozenset({
    "server/multimodal_lesson_schema.py", "server/api.py", "server/av_director_service.py",
    "server/error_logger.py", "server/test_server.py", "server/test_multimodal_batch.py",
    "server/test_live_3d_generator.py", "server/test_model_gateway.py",
})
NETWORK_FEATURES = ("urlopen", "requests.", "fetch(", "Authorization", "https://")


def source_files(root: Path) -> Iterable[Path]:
    for path in root.rglob("*"):
        if not path.is_file() or path.is_symlink():
            continue
        rel = path.relative_to(root)
        parts = rel.parts
        if any(part in EXCLUDED_DIRS for part in parts[:-1]) or parts[0] in ("data", "docs"):
            continue
        if parts[:2] in (("public", "av_lessons"), ("fixtures", "regression")) or parts[:2] in EXCLUDED_DATA_PREFIXES:
            continue
        if parts[-1].startswith(".env") or path.suffix == ".md":
            continue
        if rel.as_posix() in ("scripts/volc_scan_allowlist.json", "server/test_no_volcengine_calls.py"):
            continue
        if path.suffix in SUFFIXES or path.name == "Dockerfile":
            yield path


def validate_allowlist(entries: Any) -> List[Dict[str, Any]]:
    if not isinstance(entries, list):
        raise ValueError("Allowlist must be a list")
    seen = set()
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) != {"file", "pattern", "reason", "maxMatches"}:
            raise ValueError("Invalid allowlist shape")
        file, pattern, reason, limit = (entry[k] for k in ("file", "pattern", "reason", "maxMatches"))
        if file not in ALLOWED_FILES or not isinstance(reason, str) or not reason.strip():
            raise ValueError("Unapproved file or empty reason")
        if not isinstance(pattern, str) or len(pattern.strip()) < 12 or ".*" in pattern or pattern.strip() != pattern:
            raise ValueError("Pattern must be an exact line fragment")
        if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= 3:
            raise ValueError("maxMatches must be tightly bounded")
        if not has_term(pattern):
            raise ValueError("Pattern must name a scanned term")
        key = (file, pattern)
        if key in seen:
            raise ValueError("Duplicate allowlist entry")
        seen.add(key)
    return entries


def scan_repository(root: Path, entries: List[Dict[str, Any]], *, require_all: bool = True) -> List[str]:
    entries = validate_allowlist(entries)
    counts = {(entry["file"], entry["pattern"]): 0 for entry in entries}
    violations: List[str] = []
    for path in source_files(root):
        rel = path.relative_to(root).as_posix()
        try:
            lines = path.read_text(encoding="utf-8").splitlines()
        except (UnicodeError, OSError):
            violations.append(f"{rel}: unreadable source")
            continue
        for line_no, line in enumerate(lines, 1):
            if not has_term(line):
                continue
            matches = [entry for entry in entries if entry["file"] == rel and entry["pattern"] == line.strip()]
            if len(matches) != 1:
                violations.append(f"{rel}:{line_no}: forbidden or ambiguous source match")
                continue
            entry = matches[0]
            key = (rel, entry["pattern"])
            counts[key] += 1
            if any(feature in line for feature in NETWORK_FEATURES):
                violations.append(f"{rel}:{line_no}: network feature on allowlisted line")
            if re.search(r'os\.environ(?:\.get|\[)\s*\(?\s*[\'\"](?:ARK_API_KEY|ARK_VLM_MODEL|ARK_BASE_URL|DOUBAO_|VOLC_)', line, re.IGNORECASE) and rel != "server/error_logger.py":
                violations.append(f"{rel}:{line_no}: prohibited credential lookup")
            if counts[key] > entry["maxMatches"]:
                violations.append(f"{rel}:{line_no}: allowlist maxMatches exceeded")
    if require_all:
        for (file, pattern), count in counts.items():
            if count == 0:
                violations.append(f"{file}: stale allowlist pattern {pattern!r}")
    return violations


class NoVolcengineCallsTests(unittest.TestCase):
    def test_repository_has_no_unapproved_calls(self) -> None:
        entries = json.loads(ALLOWLIST_PATH.read_text(encoding="utf-8"))
        self.assertEqual(scan_repository(ROOT, entries), [])

    def test_allowlist_rejects_new_file_broad_pattern_and_missing_reason(self) -> None:
        valid = {"file": "server/api.py", "pattern": "# PERMANENT HARD BAN: NEVER invoke Volcengine Ark (`volces.com` / `ARK_API_KEY`) for solving!",
                 "reason": "Existing solve-path guard", "maxMatches": 1}
        self.assertEqual(validate_allowlist([valid]), [valid])
        for bad in (dict(valid, file="server/model_gateway/gateway.py"),
                    dict(valid, pattern=".*volces.com"), dict(valid, reason=""),
                    dict(valid, maxMatches=100)):
            with self.assertRaises(ValueError):
                validate_allowlist([bad])

    def test_stale_and_excess_allowlist_fail(self) -> None:
        entry = {"file": "server/api.py", "pattern": "# defensive volces.com check",
                 "reason": "Temporary fixture", "maxMatches": 1}
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "server").mkdir()
            (root / "server" / "api.py").write_text("pass\n", encoding="utf-8")
            self.assertTrue(any("stale" in x for x in scan_repository(root, [entry])))
            (root / "server" / "api.py").write_text((entry["pattern"] + "\n") * 2, encoding="utf-8")
            self.assertTrue(any("maxMatches" in x for x in scan_repository(root, [entry])))

    def test_allowlisted_network_call_and_credential_read_fail(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "server").mkdir()
            line = 'urllib.request.urlopen("https://" + "ark.cn-beijing.volces.com")'
            (root / "server" / "api.py").write_text(line + "\n", encoding="utf-8")
            entry = {"file": "server/api.py", "pattern": line,
                     "reason": "malicious fixture", "maxMatches": 1}
            self.assertTrue(any("network feature" in x for x in scan_repository(root, [entry])))
            read_line = 'os.environ.get("ARK_API_KEY")'
            (root / "server" / "api.py").write_text(read_line + "\n", encoding="utf-8")
            entry["pattern"] = read_line
            self.assertTrue(any("credential lookup" in x for x in scan_repository(root, [entry])))

    def test_injected_network_call_fails(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "rogue.py").write_text(
                "import urllib.request\nurllib.request.urlopen('https://ark.cn-beijing.volces.com')\n",
                encoding="utf-8")
            self.assertTrue(any("forbidden" in x for x in scan_repository(root, [])))

    def test_case_insensitive_and_new_terms_are_detected(self) -> None:
        samples = ('x = "Doubao-Vision"', "status = volc_doubao_vision_configured",
                   "base = os.getenv('ark_base_url')", "key = ark_api_key", "# Volces.COM host")
        for index, sample in enumerate(samples):
            with tempfile.TemporaryDirectory() as temp:
                root = Path(temp)
                (root / "src").mkdir()
                (root / "src" / f"leak{index}.ts").write_text(sample + "\n", encoding="utf-8")
                self.assertTrue(any("forbidden" in x for x in scan_repository(root, [])), sample)

    def test_environment_lookup_of_legacy_keys_fails_even_in_lowercase(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "server").mkdir()
            line = "value = os.environ.get('ark_base_url')  # ark_base_url fixture"
            (root / "server" / "api.py").write_text(line + "\n", encoding="utf-8")
            entry = {"file": "server/api.py", "pattern": line, "reason": "fixture", "maxMatches": 1}
            self.assertTrue(any("credential lookup" in x for x in scan_repository(root, [entry])))

    def test_only_static_catalog_and_pipeline_data_paths_are_excluded(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            for rel in ("public/book_catalogs/1A.json", "pipeline/cache/1A/p.json", "pipeline/backups/b.json"):
                (root / rel).parent.mkdir(parents=True, exist_ok=True)
                (root / rel).write_text('{"vlmModel":"doubao-seed-test"}\n', encoding="utf-8")
            self.assertEqual(scan_repository(root, [], require_all=False), [])
            (root / "src").mkdir()
            (root / "src" / "mock.json").write_text('{"vlmModel":"doubao-seed-test"}\n', encoding="utf-8")
            (root / "pipeline" / "run.py").write_text('MODEL = "doubao-seed-test"\n', encoding="utf-8")
            self.assertEqual(len(scan_repository(root, [], require_all=False)), 2)


if __name__ == "__main__":
    unittest.main()
