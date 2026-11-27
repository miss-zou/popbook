"""
Popbook Production Persistent Rotating Structured Error & Feedback Logger.

- Thread-safe JSONL writer (`logs/popbook_errors.jsonl`, `logs/popbook_feedback.jsonl`)
  with automatic size-based rotation (`max_bytes=5MB`, up to 3 `.1/.2/.3.jsonl` backups).
- Strict secret redaction (`redact_secrets`) ensuring `ARK_API_KEY`, `DASHSCOPE_API_KEY`,
  `DOUBAO_TTS_API_KEY`, Bearer tokens, and `sk-`/`ark-` keys NEVER touch disk or admin responses.
- Hydrates recent entries into an in-memory ring buffer on startup for sub-millisecond
  `GET /api/v1/admin/error-logs` queries across process restarts.
"""

from __future__ import annotations

import collections
import datetime
import json
import os
import re
import threading
import uuid
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Union

DEFAULT_MAX_LOG_BYTES: int = 5 * 1024 * 1024  # 5 MB per JSONL file
DEFAULT_BACKUP_COUNT: int = 3
VALID_SOURCES = frozenset({"vlm", "tts", "solver_fuse", "client_ui", "http"})
VALID_LEVELS = frozenset({"ERROR", "WARN"})


def _utc_iso_now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def redact_secrets(text: Optional[str]) -> str:
    """
    Scrubs API keys, Bearer tokens, and environment secret values from arbitrary text.
    """
    if not text:
        return ""
    s = str(text)
    for env_name in ("ARK_API_KEY", "DASHSCOPE_API_KEY", "DOUBAO_TTS_API_KEY", "VOLC_TTS_ACCESS_TOKEN"):
        secret_val = (os.environ.get(env_name) or "").strip()
        if len(secret_val) >= 8 and secret_val in s:
            s = s.replace(secret_val, "[REDACTED_KEY]")

    s = re.sub(r"(?:ark|sk)-[A-Za-z0-9_\-]{6,}", "[REDACTED_KEY]", s)
    s = re.sub(r"(?i)(authorization\s*[:=]\s*bearer\s*[; ]?)[A-Za-z0-9._\-]{6,}", r"\1[REDACTED_KEY]", s)
    s = re.sub(
        r"(?i)((?:x-api-key|api[_-]?key|access[_-]?token|doubao_tts_api_key)\s*[:=]\s*['\"]?)[A-Za-z0-9._\-]{8,}",
        r"\1[REDACTED_KEY]",
        s,
    )
    return s


def _clean_trunc(val: Optional[Any], max_len: int) -> Optional[str]:
    if val is None:
        return None
    s = redact_secrets(str(val)).strip()
    if not s:
        return None
    return s[:max_len]


class RotatingErrorLogger:
    """
    Thread-safe JSONL rotating error & feedback logger backed by `logs/popbook_errors.jsonl`
    and `logs/popbook_feedback.jsonl`.
    """

    def __init__(
        self,
        *,
        log_dir: Optional[Union[str, Path]] = None,
        project_root: Optional[Path] = None,
        max_bytes: int = DEFAULT_MAX_LOG_BYTES,
        backup_count: int = DEFAULT_BACKUP_COUNT,
        ring_maxlen: int = 500,
    ) -> None:
        self._lock = threading.RLock()
        root = project_root or Path(__file__).resolve().parent.parent
        env_log_dir = (os.environ.get("POPBOOK_LOG_DIR") or "").strip()
        resolved_dir = (
            Path(log_dir)
            if log_dir is not None
            else (Path(env_log_dir) if env_log_dir else (root / "logs"))
        )
        self.log_dir: Path = resolved_dir
        self.log_dir.mkdir(parents=True, exist_ok=True)

        self.error_log_path: Path = self.log_dir / "popbook_errors.jsonl"
        self.feedback_log_path: Path = self.log_dir / "popbook_feedback.jsonl"
        self.max_bytes: int = max(4096, int(max_bytes))
        self.backup_count: int = max(1, int(backup_count))

        self._error_ring: Deque[Dict[str, Any]] = collections.deque(maxlen=max(50, int(ring_maxlen)))
        self._by_source: Dict[str, int] = {k: 0 for k in VALID_SOURCES}
        self._by_level: Dict[str, int] = {"ERROR": 0, "WARN": 0}
        self._total_logged: int = 0

        self._hydrate_existing_error_ring()

    def _hydrate_existing_error_ring(self) -> None:
        if not self.error_log_path.is_file():
            return
        try:
            raw_lines = self.error_log_path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return
        for raw_line in raw_lines[-self._error_ring.maxlen :]:
            line = raw_line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
                if isinstance(obj, dict) and "id" in obj:
                    self._error_ring.append(obj)
                    src = str(obj.get("source") or "http")
                    lvl = str(obj.get("level") or "WARN")
                    self._by_source[src] = self._by_source.get(src, 0) + 1
                    self._by_level[lvl] = self._by_level.get(lvl, 0) + 1
                    self._total_logged += 1
            except Exception:
                continue

    def load_persisted_feedback(self, max_items: int = 300) -> List[Dict[str, Any]]:
        with self._lock:
            if not self.feedback_log_path.is_file():
                return []
            try:
                lines = self.feedback_log_path.read_text(encoding="utf-8", errors="replace").splitlines()
            except OSError:
                return []
            out: List[Dict[str, Any]] = []
            for raw_line in lines[-max_items:]:
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    obj = json.loads(line)
                    if isinstance(obj, dict):
                        out.append(obj)
                except Exception:
                    continue
            return out

    def _rotate_if_needed(self, file_path: Path) -> None:
        try:
            if not file_path.is_file():
                return
            if file_path.stat().st_size < self.max_bytes:
                return

            stem_base = file_path.name[:-6] if file_path.name.endswith(".jsonl") else file_path.stem
            oldest = file_path.parent / f"{stem_base}.{self.backup_count}.jsonl"
            if oldest.exists():
                try:
                    oldest.unlink()
                except OSError:
                    pass

            for idx in range(self.backup_count - 1, 0, -1):
                src_bak = file_path.parent / f"{stem_base}.{idx}.jsonl"
                dst_bak = file_path.parent / f"{stem_base}.{idx + 1}.jsonl"
                if src_bak.exists():
                    try:
                        os.replace(src_bak, dst_bak)
                    except OSError:
                        pass

            first_bak = file_path.parent / f"{stem_base}.1.jsonl"
            os.replace(file_path, first_bak)
        except OSError:
            pass

    def _append_jsonl_line(self, file_path: Path, record: Dict[str, Any]) -> None:
        self.log_dir.mkdir(parents=True, exist_ok=True)
        self._rotate_if_needed(file_path)
        serialized = redact_secrets(json.dumps(record, ensure_ascii=False, separators=(",", ":")))
        with file_path.open("a", encoding="utf-8") as fh:
            fh.write(serialized + "\n")

    def log_event(
        self,
        *,
        level: str = "ERROR",
        source: str = "http",
        route_or_engine: str = "unknown",
        code: str = "error",
        message: str = "",
        stem_preview: Optional[str] = None,
        detail: Optional[str] = None,
    ) -> Dict[str, Any]:
        norm_level = level.upper().strip()
        if norm_level not in VALID_LEVELS:
            norm_level = "ERROR"
        norm_source = source.lower().strip()
        if norm_source not in VALID_SOURCES:
            norm_source = "http"

        entry: Dict[str, Any] = {
            "id": f"err_{uuid.uuid4().hex[:12]}",
            "timestamp": _utc_iso_now(),
            "level": norm_level,
            "source": norm_source,
            "route_or_engine": _clean_trunc(route_or_engine, 80) or "unknown",
            "code": _clean_trunc(code, 80) or "unspecified",
            "message": _clean_trunc(message, 400) or "Error recorded",
            "stem_preview": _clean_trunc(stem_preview, 160),
            "detail": _clean_trunc(detail, 1200),
        }

        with self._lock:
            try:
                self._append_jsonl_line(self.error_log_path, entry)
            except OSError:
                pass
            self._error_ring.append(entry)
            self._by_source[norm_source] = self._by_source.get(norm_source, 0) + 1
            self._by_level[norm_level] = self._by_level.get(norm_level, 0) + 1
            self._total_logged += 1

        return dict(entry)

    def log_feedback(self, record: Dict[str, Any]) -> None:
        safe_rec = json.loads(redact_secrets(json.dumps(record, ensure_ascii=False)))
        with self._lock:
            try:
                self._append_jsonl_line(self.feedback_log_path, safe_rec)
            except OSError:
                pass

    def query_error_logs(self, limit: int = 50, source: str = "all") -> Dict[str, Any]:
        safe_limit = max(1, min(200, int(limit)))
        norm_src = (source or "all").strip().lower()
        with self._lock:
            all_items = list(self._error_ring)
            if norm_src and norm_src != "all":
                filtered = [it for it in all_items if it.get("source") == norm_src]
            else:
                filtered = all_items
            newest_first = [dict(it) for it in reversed(filtered[-safe_limit:])]
            return {
                "status": "ok",
                "log_file": str(self.error_log_path),
                "total_count": self._total_logged,
                "filtered_count": len(filtered),
                "returned_count": len(newest_first),
                "by_source": dict(self._by_source),
                "by_level": dict(self._by_level),
                "items": newest_first,
            }
