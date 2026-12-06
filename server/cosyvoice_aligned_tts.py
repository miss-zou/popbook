"""
Bivvia Production Real Word-Level Timestamp TTS Service (Aliyun Bailian CosyVoice 3.0 WebSocket).

Connects directly to `wss://dashscope.aliyuncs.com/api-ws/v1/inference` with `word_timestamp_enabled=True`
and raw 24kHz 16-bit mono PCM output (`format="pcm"`, zero MP3 encoder padding shift), then:
1. Wraps exact PCM bytes into lossless RIFF WAV (`durationMs` exact to the audio sample).
2. Extracts real character/word timestamps (`begin_time`, `end_time`, `begin_index`, `end_index`, `text`)
   directly from DashScope `result-generated` frames — NEVER guesses timestamps by character length.
3. Detects and rejects degenerate provider timestamp anomalies (e.g., multi-char 10ms collapse).
4. Computes acoustic RMS trim bounds (`trimStartMs`, `trimEndMs`) without clipping real speech,
   adjusting only dead leading silence inside token 0 when verified silent by RMS waveform.
5. Provides deterministic, verifiable phrase-to-token alignment (`resolve_cue_phrase`) handling
   Chinese spoken digit normalization (`8 -> 八`, `2 -> 两|二`, `16 -> 十六`, `÷ -> 除以`, etc.).
6. Persists both `.wav` and `.json` audit metadata in `.tts_cache/aligned/` for full reproducibility.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
import re
import struct
import threading
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    import aiohttp  # type: ignore
except ImportError:  # pragma: no cover
    aiohttp = None  # type: ignore

from server.tts_service import _load_dotenv_if_present, polish_natural_chinese_tts_text

COSYVOICE_WS_URL = "wss://dashscope.aliyuncs.com/api-ws/v1/inference"
COSYVOICE_ALIGNED_DEFAULT_MODEL = "cosyvoice-v3-flash"
COSYVOICE_ALIGNED_SAMPLE_RATE = 24000
COLLAPSE_TOKEN_THRESHOLD_MS = 20.0
ALIGNMENT_DEGENERATE = "ALIGNMENT_DEGENERATE"


class AlignmentDegenerateError(RuntimeError):
    """Structured error raised on CTC timestamp collapse, missing word alignment, or TTS timeout."""

    def __init__(self, reason: str, message: str, details: Optional[Dict[str, Any]] = None) -> None:
        super().__init__(f"{ALIGNMENT_DEGENERATE} ({reason}): {message}")
        self.code = ALIGNMENT_DEGENERATE
        self.reason = reason
        self.details: Dict[str, Any] = dict(details or {})

    def to_dict(self) -> Dict[str, Any]:
        return {
            "errorCode": self.code,
            "reason": self.reason,
            "message": str(self),
            "details": dict(self.details),
        }


@dataclass(frozen=True)
class AlignmentChunkPolicy:
    """Configurable per-voice safe chunking & collapse threshold policy (M1-003 / L-002)."""

    default_max_chars: int = 85
    voice_max_chars: Dict[str, int] = field(default_factory=lambda: {"longanyang": 64})
    collapse_threshold_ms: float = COLLAPSE_TOKEN_THRESHOLD_MS

    def max_chars_for_voice(self, voice: Optional[str] = None) -> int:
        v = (voice or "").strip().lower()
        return max(16, int(self.voice_max_chars.get(v, self.default_max_chars)))

# Expressive warm CosyVoice v3 voices empirically verified for clean word-level timestamps.
# Note: `longanyang` exhibited a 10ms multi-char collapse glitch in empirical testing and is guarded.
ALIGNED_VOICE_MAP: Dict[str, str] = {
    "xiaohe": "longanhuan",
    "longanhuan": "longanhuan",
    "xiaoxiao": "longxiaochun_v3",
    "vivi": "longxiaochun_v3",
    "longxiaochun_v3": "longxiaochun_v3",
    "longxiaoxia_v3": "longxiaoxia_v3",
    "longhua_v3": "longhua_v3",
    "yunxi": "longanyang",
    "longanyang": "longanyang",
    "longwan_v2": "longwan_v2",
    "longcheng_v2": "longcheng_v2",
}


@dataclass
class AlignedToken:
    start_char: int
    end_char: int
    start_ms: float
    end_ms: float
    text: str


@dataclass
class AlignedTTSResult:
    cache_key: str
    cache_hit: bool
    provider: str
    model: str
    voice: str
    precision: str  # "word" | "sentence"
    input_text: str
    spoken_text: str
    duration_ms: float
    trim_start_ms: float
    trim_end_ms: float
    sample_rate: int
    tokens: List[AlignedToken]
    raw_words: List[Dict[str, Any]]
    wav_bytes: bytes
    audio_path: Optional[str] = None
    warnings: List[str] = field(default_factory=list)
    latency_ms: float = 0.0
    transforms: List[Dict[str, float]] = field(default_factory=list)
    shards: List[Dict[str, Any]] = field(default_factory=list)

    def to_metadata_dict(self, audio_url: Optional[str] = None) -> Dict[str, Any]:
        default_transforms = (
            list(self.transforms)
            if self.transforms
            else [
                {
                    "sourceStartMs": round(self.trim_start_ms, 2),
                    "outputStartMs": 0.0,
                    "durationMs": round(max(0.0, self.trim_end_ms - self.trim_start_ms), 2),
                }
            ]
        )
        return {
            "cacheKey": self.cache_key,
            "cacheHit": self.cache_hit,
            "provider": self.provider,
            "model": self.model,
            "voice": self.voice,
            "precision": self.precision,
            "inputText": self.input_text,
            "spokenText": self.spoken_text,
            "durationMs": round(self.duration_ms, 2),
            "trimStartMs": round(self.trim_start_ms, 2),
            "trimEndMs": round(self.trim_end_ms, 2),
            "sampleRate": self.sample_rate,
            "tokens": [
                {
                    "startChar": t.start_char,
                    "endChar": t.end_char,
                    "startMs": round(t.start_ms, 2),
                    "endMs": round(t.end_ms, 2),
                    "text": t.text,
                }
                for t in self.tokens
            ],
            "transforms": default_transforms,
            "shards": list(self.shards),
            "rawWords": self.raw_words,
            "warnings": list(self.warnings),
            "latencyMs": round(self.latency_ms, 2),
            **({"audioUrl": audio_url} if audio_url else {}),
        }


def resolve_aligned_voice(voice: Optional[str] = None) -> Tuple[str, str]:
    raw = (voice or "xiaohe").strip().lower()
    resolved = ALIGNED_VOICE_MAP.get(raw, "longanhuan")
    model = "cosyvoice-v2" if resolved.endswith("_v2") else COSYVOICE_ALIGNED_DEFAULT_MODEL
    return model, resolved


def wrap_pcm16_mono_to_wav(pcm_bytes: bytes, sample_rate: int = COSYVOICE_ALIGNED_SAMPLE_RATE) -> bytes:
    channels = 1
    bits_per_sample = 16
    byte_rate = sample_rate * channels * (bits_per_sample // 8)
    block_align = channels * (bits_per_sample // 8)
    data_size = len(pcm_bytes)
    header = struct.pack(
        "<4sI4s4sIHHIIHH4sI",
        b"RIFF",
        36 + data_size,
        b"WAVE",
        b"fmt ",
        16,
        1,
        channels,
        sample_rate,
        byte_rate,
        block_align,
        bits_per_sample,
        b"data",
        data_size,
    )
    return header + pcm_bytes


def compute_pcm16_acoustic_bounds_ms(
    pcm_bytes: bytes,
    sample_rate: int = COSYVOICE_ALIGNED_SAMPLE_RATE,
    rms_threshold: float = 0.014,
) -> Tuple[float, float, float]:
    """
    Returns `(duration_ms, first_acoustic_ms, last_acoustic_ms)` measured directly from 16-bit PCM RMS
    in 10ms frames. Never guesses durations.
    """
    num_samples = len(pcm_bytes) // 2
    if num_samples <= 0:
        return 0.0, 0.0, 0.0
    duration_ms = (num_samples / float(sample_rate)) * 1000.0
    frame_samples = max(1, int(sample_rate * 0.01))
    total_frames = num_samples // frame_samples
    first_frame = -1
    last_frame = -1

    for f in range(total_frames):
        byte_start = f * frame_samples * 2
        byte_end = byte_start + frame_samples * 2
        samples = struct.unpack(f"<{frame_samples}h", pcm_bytes[byte_start:byte_end])
        sum_sq = 0.0
        for s in samples:
            norm = s / 32768.0
            sum_sq += norm * norm
        rms = math.sqrt(sum_sq / frame_samples)
        if rms >= rms_threshold:
            if first_frame == -1:
                first_frame = f
            last_frame = f

    if first_frame == -1 or last_frame == -1:
        return duration_ms, 0.0, duration_ms
    return duration_ms, first_frame * 10.0, min(duration_ms, (last_frame + 1) * 10.0)


def normalize_provider_words_to_tokens(
    raw_words: List[Dict[str, Any]],
    duration_ms: float,
    first_acoustic_ms: float,
    last_acoustic_ms: float,
    collapse_threshold_ms: float = COLLAPSE_TOKEN_THRESHOLD_MS,
    strict_degenerate: bool = False,
) -> Tuple[str, List[AlignedToken], float, float, List[str]]:
    """
    Converts DashScope CosyVoice `sentence.words` into strict compiler-compatible UTF-16 `AlignedToken`s
    plus verified `(trim_start_ms, trim_end_ms)`.

    Guarantees:
    - Exact monotonic non-overlapping `[startChar, endChar)` into `spoken_text`.
    - Exact monotonic non-overlapping `[startMs, endMs]` within `[trim_start_ms, trim_end_ms] <= duration_ms`.
    - Trims dead leading silence absorbed into token 0 ONLY when verified silent by PCM RMS.
    - Unified `< 20ms` (`collapse_threshold_ms`) degenerate detection: warns on V1 path, raises
      structured `AlignmentDegenerateError` when `strict_degenerate=True` (NEVER fakes timestamps by char ratio).
    """
    warnings: List[str] = []
    spoken_parts: List[str] = []
    tokens: List[AlignedToken] = []
    char_cursor = 0
    last_end_ms = 0.0
    short_burst_run = 0
    collapsed_items: List[Dict[str, Any]] = []

    for w in raw_words:
        txt = str(w.get("text") or "")
        if not txt:
            continue
        b_ms = float(w.get("begin_time", 0.0))
        e_ms = float(w.get("end_time", 0.0))

        # Clamp strictly into [0, duration_ms] while preserving provider monotonicity
        b_ms = max(last_end_ms, min(duration_ms, b_ms))
        e_ms = max(b_ms, min(duration_ms, e_ms))

        # Unified < 20ms degenerate collapse detector (L-002 / M1-003)
        is_spoken_content = not re.fullmatch(r"[\s\W_]+", txt, flags=re.UNICODE)
        if is_spoken_content and (e_ms - b_ms) < collapse_threshold_ms:
            short_burst_run += 1
            collapsed_items.append({"text": txt, "beginMs": round(b_ms, 2), "endMs": round(e_ms, 2)})
            warnings.append(
                f"{ALIGNMENT_DEGENERATE}: single-char <{collapse_threshold_ms:.0f}ms collapse on '{txt}' ({b_ms:.0f}-{e_ms:.0f}ms)"
            )
            if short_burst_run >= 3:
                warnings.append(
                    f"{ALIGNMENT_DEGENERATE}: Provider returned degenerate <{collapse_threshold_ms:.0f}ms timestamp burst around '{txt}' ({b_ms:.0f}-{e_ms:.0f}ms)"
                )
        else:
            short_burst_run = 0

        # Ensure strictly positive duration for compiler invariant `endMs > startMs`
        if e_ms <= b_ms:
            if strict_degenerate and is_spoken_content:
                raise AlignmentDegenerateError(
                    "zero_width_token",
                    f"Zero-width spoken token '{txt}' at {b_ms:.1f}ms; refusing to guess",
                    {"token": txt, "timeMs": b_ms, "durationMs": duration_ms},
                )
            if b_ms + 1.0 <= duration_ms:
                e_ms = b_ms + 1.0
            else:
                warnings.append(f"Skipped zero-width trailing token '{txt}' at clip end {duration_ms:.1f}ms")
                continue

        # UTF-16 length parity with JavaScript strings (surrogate pairs count as 2)
        utf16_len = len(txt.encode("utf-16-le")) // 2
        spoken_parts.append(txt)
        tokens.append(
            AlignedToken(
                start_char=char_cursor,
                end_char=char_cursor + utf16_len,
                start_ms=b_ms,
                end_ms=e_ms,
                text=txt,
            )
        )
        char_cursor += utf16_len
        last_end_ms = e_ms

    spoken_text = "".join(spoken_parts)
    if strict_degenerate:
        if not tokens:
            raise AlignmentDegenerateError(
                "empty_tokens",
                "Provider returned zero word timestamps; refusing to guess",
                {"durationMs": duration_ms},
            )
        if collapsed_items:
            raise AlignmentDegenerateError(
                "token_collapse",
                f"Detected {len(collapsed_items)} collapsed token(s) <{collapse_threshold_ms:.0f}ms; refusing to guess",
                {"collapsedTokens": collapsed_items, "thresholdMs": collapse_threshold_ms},
            )
    if not tokens:
        return spoken_text, [], 0.0, duration_ms, warnings

    # Compute acoustic trim without ever clipping spoken content.
    # CosyVoice frequently absorbs ~200-350ms of pure digital silence into token[0]'s [0..end_ms] span.
    proposed_trim_start = max(0.0, first_acoustic_ms - 25.0)
    if tokens[0].start_ms < proposed_trim_start and tokens[0].end_ms > proposed_trim_start + 40.0:
        trim_start_ms = proposed_trim_start
        tokens[0].start_ms = trim_start_ms
    else:
        trim_start_ms = min(proposed_trim_start, tokens[0].start_ms)

    # Trailing silence trim: keep at least last token end_ms AND 60ms acoustic tail
    last_tok_end = tokens[-1].end_ms
    trim_end_ms = min(duration_ms, max(last_tok_end, last_acoustic_ms + 60.0))
    if trim_end_ms <= trim_start_ms + 50.0:
        trim_start_ms = 0.0
        trim_end_ms = duration_ms

    return spoken_text, tokens, round(trim_start_ms, 2), round(trim_end_ms, 2), warnings


# ============================================================================
# Deterministic Chinese Digit & Math Spoken Normalization for Cue Verification
# ============================================================================

_CN_DIGITS = "零一二三四五六七八九"


def int_to_chinese_spoken(n: int) -> List[str]:
    """Converts a non-negative integer (< 10000) to valid spoken Chinese variants (e.g., 2 -> ['两', '二'])."""
    if n == 0:
        return ["零"]
    if n == 2:
        return ["两", "二"]
    if n < 10:
        return [_CN_DIGITS[n]]
    if n < 20:
        ones = n % 10
        base = "十" + (_CN_DIGITS[ones] if ones else "")
        return [base, "一" + base]
    if n < 100:
        tens, ones = divmod(n, 10)
        return [_CN_DIGITS[tens] + "十" + (_CN_DIGITS[ones] if ones else "")]
    if n < 1000:
        hundreds, rem = divmod(n, 100)
        prefixes = ["两百", "二百"] if hundreds == 2 else [_CN_DIGITS[hundreds] + "百"]
        if rem == 0:
            return prefixes
        if rem < 10:
            return [p + "零" + _CN_DIGITS[rem] for p in prefixes]
        if rem < 20:
            ones = rem % 10
            return [p + "一十" + (_CN_DIGITS[ones] if ones else "") for p in prefixes]
        return [p + sub for p in prefixes for sub in int_to_chinese_spoken(rem)]
    if n < 10000:
        thousands, rem = divmod(n, 1000)
        prefixes = ["两千", "二千"] if thousands == 2 else [_CN_DIGITS[thousands] + "千"]
        if rem == 0:
            return prefixes
        if rem < 100:
            return [p + "零" + sub for p in prefixes for sub in int_to_chinese_spoken(rem)]
        return [p + sub for p in prefixes for sub in int_to_chinese_spoken(rem)]
    return [str(n)]


def expand_phrase_spoken_candidates(phrase: str) -> List[str]:
    """
    Expands an AI-written cue phrase (e.g. '抬起2条腿', '10÷2=5', '26-16=10') into verified spoken Chinese
    string variants so we can match exact provider tokens WITHOUT ever guessing by character ratio.
    """
    cleaned = phrase.strip()
    cleaned = cleaned.replace("×", "乘").replace("*", "乘").replace("÷", "除以").replace("=", "等于")
    cleaned = cleaned.replace("+", "加").replace("−", "减").replace("-", "减")
    cleaned = re.sub(r"[\s，。！？、；：“”\"'（）()【】\[\]—…·.,!?;:]", "", cleaned)

    parts = re.split(r"(\d+)", cleaned)
    candidates = [""]
    for part in parts:
        if not part:
            continue
        if part.isdigit():
            val = int(part)
            forms = int_to_chinese_spoken(val) if val < 10000 else [part]
            if part not in forms:
                forms.append(part)
        else:
            forms = [part]
            if "两" in part:
                forms.append(part.replace("两", "二"))
            elif "二" in part:
                forms.append(part.replace("二", "两"))
        next_candidates: List[str] = []
        for prefix in candidates:
            for form in forms:
                next_candidates.append(prefix + form)
                if len(next_candidates) >= 32:
                    break
            if len(next_candidates) >= 32:
                break
        candidates = next_candidates
    return candidates


def resolve_cue_phrase_in_tokens(
    spoken_text: str,
    tokens: List[AlignedToken],
    phrase: str,
    occurrence: int = 0,
) -> Dict[str, Any]:
    """
    Deterministically resolves `phrase` onto exact `[startChar, endChar)` token boundaries inside
    `spoken_text`. Punctuation inside `spoken_text` is skipped during matching, while the returned
    slice matches exact provider token boundaries (`first.start_char .. last.end_char`).
    Raises `ValueError` if no exact verified boundary exists (NEVER guesses!).
    """
    if not phrase or not phrase.strip():
        raise ValueError("Cue phrase must be non-empty")

    # Build filtered non-punctuation token index for robust matching across commas/spaces
    content_tokens: List[AlignedToken] = []
    norm_chars: List[Tuple[str, int]] = []  # (char, content_token_idx)
    for tok in tokens:
        stripped = re.sub(r"[\s，。！？、；：“”\"'（）()【】\[\]—…·.,!?;:]", "", tok.text)
        if not stripped:
            continue
        t_idx = len(content_tokens)
        content_tokens.append(tok)
        for ch in stripped:
            norm_chars.append((ch, t_idx))

    norm_str = "".join(ch for ch, _ in norm_chars)
    candidates = expand_phrase_spoken_candidates(phrase)

    matches: List[Tuple[int, int]] = []
    for cand in candidates:
        if not cand:
            continue
        start_pos = 0
        while True:
            idx = norm_str.find(cand, start_pos)
            if idx == -1:
                break
            end_pos = idx + len(cand)
            first_tok_idx = norm_chars[idx][1]
            last_tok_idx = norm_chars[end_pos - 1][1]
            # Verify alignment hits exact token start & end (no partial-token guessing!)
            is_tok_start = idx == 0 or norm_chars[idx - 1][1] != first_tok_idx
            is_tok_end = end_pos == len(norm_chars) or norm_chars[end_pos][1] != last_tok_idx
            if is_tok_start and is_tok_end:
                span = (content_tokens[first_tok_idx].start_char, content_tokens[last_tok_idx].end_char)
                if span not in matches:
                    matches.append(span)
            start_pos = idx + 1
        if matches:
            break

    if not matches:
        raise ValueError(
            f"Cue phrase {phrase!r} has no exact verified token boundary in spokenText {spoken_text!r}"
        )

    matches.sort(key=lambda pair: pair[0])
    chosen = matches[min(max(0, occurrence), len(matches) - 1)]
    sc, ec = chosen
    # Slice using UTF-16 code units matching JS string.slice(sc, ec)
    u16 = spoken_text.encode("utf-16-le")
    exact_text = u16[sc * 2 : ec * 2].decode("utf-16-le")
    return {
        "startChar": sc,
        "endChar": ec,
        "text": exact_text,
        "matchedPhrase": phrase,
    }


class CosyVoiceAlignedTTSService:
    """
    Production-ready Aliyun Bailian CosyVoice 3.0 WebSocket word-level timestamp synthesizer
    with atomic disk cache, concurrency gate, and single-flight deduplication.
    """

    def __init__(
        self,
        cache_dir: Optional[Path] = None,
        dashscope_api_key: Optional[str] = None,
        ws_timeout_sec: float = 20.0,
        chunk_policy: Optional[AlignmentChunkPolicy] = None,
        max_concurrency: int = 2,
    ) -> None:
        _load_dotenv_if_present()
        root = Path(__file__).resolve().parent.parent
        self.cache_dir = cache_dir or (root / ".tts_cache" / "aligned")
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self._api_key = (dashscope_api_key if dashscope_api_key is not None else os.environ.get("DASHSCOPE_API_KEY", "")).strip()
        self.ws_timeout_sec = float(ws_timeout_sec)
        self.chunk_policy = chunk_policy or AlignmentChunkPolicy()
        self._lock = threading.RLock()
        self._key_locks: Dict[str, threading.Lock] = {}
        self._sem = threading.Semaphore(max(1, int(max_concurrency)))

    @staticmethod
    def compute_cache_key(model: str, voice: str, cleaned_text: str) -> str:
        payload = f"cosyvoice_aligned_v1|{model}|{voice}|{COSYVOICE_ALIGNED_SAMPLE_RATE}|{cleaned_text}".encode("utf-8")
        return hashlib.sha256(payload).hexdigest()

    def _get_key_lock(self, key: str) -> threading.Lock:
        with self._lock:
            lk = self._key_locks.get(key)
            if lk is None:
                lk = threading.Lock()
                self._key_locks[key] = lk
            return lk

    def get_cached_wav(self, cache_key: str) -> Optional[bytes]:
        if not re.fullmatch(r"[0-9a-f]{64}", cache_key or ""):
            return None
        wav_path = self.cache_dir / f"{cache_key}.wav"
        if wav_path.is_file():
            return wav_path.read_bytes()
        return None

    def _load_disk_cache(self, cache_key: str, input_text: str, t0: float) -> Optional[AlignedTTSResult]:
        wav_path = self.cache_dir / f"{cache_key}.wav"
        meta_path = self.cache_dir / f"{cache_key}.json"
        if not (wav_path.is_file() and meta_path.is_file()):
            return None
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            wav_bytes = wav_path.read_bytes()
            if len(wav_bytes) < 64:
                return None
            tokens = [
                AlignedToken(
                    start_char=int(t["startChar"]),
                    end_char=int(t["endChar"]),
                    start_ms=float(t["startMs"]),
                    end_ms=float(t["endMs"]),
                    text=str(t["text"]),
                )
                for t in meta.get("tokens", [])
            ]
            return AlignedTTSResult(
                cache_key=cache_key,
                cache_hit=True,
                provider=str(meta.get("provider", "bailian_cosyvoice_ws")),
                model=str(meta.get("model", COSYVOICE_ALIGNED_DEFAULT_MODEL)),
                voice=str(meta.get("voice", "longanhuan")),
                precision=str(meta.get("precision", "word")),
                input_text=input_text,
                spoken_text=str(meta.get("spokenText", "")),
                duration_ms=float(meta.get("durationMs", 0.0)),
                trim_start_ms=float(meta.get("trimStartMs", 0.0)),
                trim_end_ms=float(meta.get("trimEndMs", 0.0)),
                sample_rate=int(meta.get("sampleRate", COSYVOICE_ALIGNED_SAMPLE_RATE)),
                tokens=tokens,
                raw_words=list(meta.get("rawWords", [])),
                wav_bytes=wav_bytes,
                audio_path=str(wav_path),
                warnings=list(meta.get("warnings", [])),
                latency_ms=(time.perf_counter() - t0) * 1000.0,
                transforms=list(meta.get("transforms", [])),
                shards=list(meta.get("shards", [])),
            )
        except Exception:
            return None

    def _save_disk_cache(self, res: AlignedTTSResult) -> None:
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        wav_path = self.cache_dir / f"{res.cache_key}.wav"
        meta_path = self.cache_dir / f"{res.cache_key}.json"
        tmp_wav = self.cache_dir / f".{res.cache_key}.{uuid.uuid4().hex[:6]}.wav.tmp"
        tmp_meta = self.cache_dir / f".{res.cache_key}.{uuid.uuid4().hex[:6]}.json.tmp"
        try:
            tmp_wav.write_bytes(res.wav_bytes)
            os.replace(tmp_wav, wav_path)
            tmp_meta.write_text(json.dumps(res.to_metadata_dict(), ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp_meta, meta_path)
            res.audio_path = str(wav_path)
        finally:
            for p in (tmp_wav, tmp_meta):
                if p.exists():
                    try:
                        p.unlink()
                    except OSError:
                        pass

    async def _call_cosyvoice_ws(self, model: str, voice: str, cleaned_text: str) -> Tuple[bytes, List[Dict[str, Any]]]:
        if aiohttp is None:
            raise RuntimeError("aiohttp is required for DashScope CosyVoice WebSocket word timestamps")
        if not self._api_key:
            raise RuntimeError("DASHSCOPE_API_KEY not configured")

        task_id = uuid.uuid4().hex
        headers = {"Authorization": f"bearer {self._api_key}"}
        pcm_buf = bytearray()
        sentences: Dict[int, List[Dict[str, Any]]] = {}
        timeout = aiohttp.ClientTimeout(total=self.ws_timeout_sec)

        try:
            async with aiohttp.ClientSession(timeout=timeout) as session:
                async with session.ws_connect(COSYVOICE_WS_URL, headers=headers) as ws:
                    await ws.send_json(
                        {
                            "header": {"action": "run-task", "task_id": task_id, "streaming": "duplex"},
                            "payload": {
                                "task_group": "audio",
                                "task": "tts",
                                "function": "SpeechSynthesizer",
                                "model": model,
                                "parameters": {
                                    "text_type": "PlainText",
                                    "voice": voice,
                                    "format": "pcm",
                                    "sample_rate": COSYVOICE_ALIGNED_SAMPLE_RATE,
                                    "word_timestamp_enabled": True,
                                },
                                "input": {},
                            },
                        }
                    )
                    sent_text = False
                    async for msg in ws:
                        if msg.type == aiohttp.WSMsgType.BINARY:
                            pcm_buf.extend(msg.data)
                        elif msg.type == aiohttp.WSMsgType.TEXT:
                            data = json.loads(msg.data)
                            ev = data.get("header", {}).get("event")
                            if ev == "task-started" and not sent_text:
                                sent_text = True
                                await ws.send_json(
                                    {
                                        "header": {"action": "continue-task", "task_id": task_id, "streaming": "duplex"},
                                        "payload": {"input": {"text": cleaned_text}},
                                    }
                                )
                                await ws.send_json(
                                    {
                                        "header": {"action": "finish-task", "task_id": task_id, "streaming": "duplex"},
                                        "payload": {"input": {}},
                                    }
                                )
                            elif ev == "result-generated":
                                sent = data.get("payload", {}).get("output", {}).get("sentence")
                                if isinstance(sent, dict) and isinstance(sent.get("words"), list):
                                    s_idx = int(sent.get("index", 0))
                                    sentences[s_idx] = list(sent["words"])
                            elif ev == "task-finished":
                                break
                            elif ev == "task-failed":
                                hdr = data.get("header", {})
                                raise RuntimeError(
                                    f"DashScope CosyVoice WS failed: {hdr.get('error_code')} - {hdr.get('error_message')}"
                                )
                        elif msg.type in (aiohttp.WSMsgType.ERROR, aiohttp.WSMsgType.CLOSED):
                            break
        except (asyncio.TimeoutError, TimeoutError) as exc:
            raise AlignmentDegenerateError(
                "tts_timeout",
                f"CosyVoice WS timed out after {self.ws_timeout_sec:.1f}s; refusing to guess timestamps",
                {"timeoutSec": self.ws_timeout_sec, "model": model, "voice": voice},
            ) from exc

        if len(pcm_buf) < 400:
            raise AlignmentDegenerateError(
                "insufficient_audio",
                f"CosyVoice WS returned insufficient PCM audio ({len(pcm_buf)} bytes)",
                {"pcmBytes": len(pcm_buf)},
            )

        ordered_words: List[Dict[str, Any]] = []
        for s_idx in sorted(sentences.keys()):
            ordered_words.extend(sentences[s_idx])
        return bytes(pcm_buf), ordered_words

    @staticmethod
    def _visible_char_count(text: str) -> int:
        return len(re.sub(r"[\s\W_]+", "", text, flags=re.UNICODE))

    @classmethod
    def _merge_short_alignment_chunks(cls, chunks: List[str], limit: int) -> List[str]:
        """Merge sub-four-visible-character shards so CTC never aligns a tiny island."""
        merged = [chunk for chunk in chunks if chunk]
        index = 0
        while index < len(merged):
            if cls._visible_char_count(merged[index]) >= 4:
                index += 1
                continue
            if len(merged) == 1:
                break
            target = index - 1 if index > 0 else index + 1
            combined = merged[target] + merged[index] if target < index else merged[index] + merged[target]
            replace_at = min(target, index)
            remove_at = max(target, index)
            merged[replace_at] = combined
            merged.pop(remove_at)
            index = max(0, replace_at - 1)
        # A merge can cross the soft limit by a few characters. Re-split only at
        # punctuation where both sides still carry enough visible content.
        result: List[str] = []
        for chunk in merged:
            if len(chunk) <= limit:
                result.append(chunk)
                continue
            boundaries = [match.end() for match in re.finditer(r"[。！？；，、：,:]", chunk)
                          if match.end() <= limit]
            safe = [pos for pos in boundaries
                    if cls._visible_char_count(chunk[:pos]) >= 4
                    and cls._visible_char_count(chunk[pos:]) >= 4]
            if safe:
                pos = safe[-1]
                result.extend((chunk[:pos], chunk[pos:]))
            else:
                fallback = next((pos for pos in range(len(chunk) - 1, max(0, len(chunk) - 13), -1)
                                 if len(chunk) - pos <= limit
                                 and cls._visible_char_count(chunk[:pos]) >= 4
                                 and cls._visible_char_count(chunk[pos:]) >= 4), None)
                if fallback is not None:
                    result.extend((chunk[:fallback], chunk[fallback:]))
                else:
                    result.append(chunk)
        return result or [chunk for chunk in chunks if chunk]

    def _split_for_safe_alignment(
        self,
        text: str,
        max_chars: Optional[int] = None,
        voice: Optional[str] = None,
    ) -> List[str]:
        """
        CosyVoice 3.0's internal CTC aligner degrades after ~100 chars (~22s) in a single clip
        (6ms token bursts + trailing char drop). Splitting cleanly at Chinese sentence/clause boundaries
        <= `limit` (configurable per voice, default 88) preserves natural prosody AND 100% crisp
        word-level timestamp precision.
        """
        limit = (
            max(16, int(max_chars))
            if max_chars is not None
            else self.chunk_policy.max_chars_for_voice(voice)
        )
        if len(text) <= limit:
            return [text]

        def _split_overlong_clause(clause: str) -> List[str]:
            if len(clause) <= limit:
                return [clause]
            sub_parts = [p for p in re.split(r"(?<=[，、：。！？；,:])", clause) if p]
            sub_chunks: List[str] = []
            buf = ""
            for sp in sub_parts:
                if len(sp) > limit:
                    if buf:
                        sub_chunks.append(buf)
                        buf = ""
                    for idx in range(0, len(sp), limit):
                        sub_chunks.append(sp[idx : idx + limit])
                elif buf and len(buf) + len(sp) > limit:
                    sub_chunks.append(buf)
                    buf = sp
                else:
                    buf += sp
            if buf:
                sub_chunks.append(buf)
            return sub_chunks or [clause]

        parts = re.split(r"(?<=[。！？；])", text)
        chunks: List[str] = []
        cur = ""
        for part in parts:
            part = part.strip()
            if not part:
                continue
            for piece in _split_overlong_clause(part):
                if cur and len(cur) + len(piece) > limit:
                    chunks.append(cur)
                    cur = piece
                else:
                    cur += piece
        if cur:
            chunks.append(cur)
        return self._merge_short_alignment_chunks(chunks or [text], limit)

    async def _call_cosyvoice_ws_shards(
        self,
        model: str,
        voice: str,
        cleaned_text: str,
        max_chars: Optional[int] = None,
    ) -> List[Tuple[str, bytes, List[Dict[str, Any]]]]:
        chunks = self._split_for_safe_alignment(cleaned_text, max_chars=max_chars, voice=voice)
        results: List[Tuple[str, bytes, List[Dict[str, Any]]]] = []
        for chunk in chunks:
            for attempt in range(3):
                try:
                    sub_pcm, sub_words = await self._call_cosyvoice_ws(model, voice, chunk)
                    break
                except AlignmentDegenerateError:
                    if attempt == 2:
                        raise
                    await asyncio.sleep(1.5)
                except (asyncio.TimeoutError, TimeoutError) as exc:
                    if attempt == 2:
                        raise AlignmentDegenerateError(
                            "tts_timeout",
                            f"CosyVoice WS shard timed out after {self.ws_timeout_sec:.1f}s; refusing to guess",
                            {"timeoutSec": self.ws_timeout_sec, "model": model, "voice": voice},
                        ) from exc
                    await asyncio.sleep(1.5)
            results.append((chunk, sub_pcm, sub_words))
        return results

    async def _call_cosyvoice_ws_chunked(
        self,
        model: str,
        voice: str,
        cleaned_text: str,
        max_chars: Optional[int] = None,
    ) -> Tuple[bytes, List[Dict[str, Any]], List[Dict[str, Any]]]:
        shard_outputs = await self._call_cosyvoice_ws_shards(model, voice, cleaned_text, max_chars=max_chars)
        if len(shard_outputs) == 1:
            chunk0, pcm0, words0 = shard_outputs[0]
            dur0 = (len(pcm0) // 2) / float(COSYVOICE_ALIGNED_SAMPLE_RATE) * 1000.0
            return (
                pcm0,
                words0,
                [
                    {
                        "shardId": "shard_0",
                        "text": chunk0,
                        "rawOffsetMs": 0.0,
                        "rawDurationMs": round(dur0, 2),
                    }
                ],
            )

        merged_pcm = bytearray()
        merged_words: List[Dict[str, Any]] = []
        shard_meta: List[Dict[str, Any]] = []
        time_offset_ms = 0.0
        for idx, (chunk, sub_pcm, sub_words) in enumerate(shard_outputs):
            sub_dur_ms = (len(sub_pcm) // 2) / float(COSYVOICE_ALIGNED_SAMPLE_RATE) * 1000.0
            shard_meta.append(
                {
                    "shardId": f"shard_{idx}",
                    "text": chunk,
                    "rawOffsetMs": round(time_offset_ms, 2),
                    "rawDurationMs": round(sub_dur_ms, 2),
                }
            )
            merged_pcm.extend(sub_pcm)
            for w in sub_words:
                merged_words.append(
                    {
                        **w,
                        "begin_time": round(float(w.get("begin_time", 0.0)) + time_offset_ms, 2),
                        "end_time": round(float(w.get("end_time", 0.0)) + time_offset_ms, 2),
                    }
                )
            time_offset_ms += sub_dur_ms
        return bytes(merged_pcm), merged_words, shard_meta

    def synthesize_aligned(
        self,
        text: str,
        voice: Optional[str] = "xiaohe",
        max_chunk_chars: Optional[int] = None,
        strict_degenerate: bool = False,
    ) -> AlignedTTSResult:
        t0 = time.perf_counter()
        if not isinstance(text, str) or not text.strip():
            raise ValueError("Parameter 'text' must be a non-empty string")
        cleaned = polish_natural_chinese_tts_text(text.strip())
        model, resolved_voice = resolve_aligned_voice(voice)
        cache_key = self.compute_cache_key(model, resolved_voice, cleaned)

        if not strict_degenerate and max_chunk_chars is None:
            cached = self._load_disk_cache(cache_key, text, t0)
            if cached is not None:
                return cached

        key_lock = self._get_key_lock(cache_key)
        with key_lock:
            if not strict_degenerate and max_chunk_chars is None:
                cached_again = self._load_disk_cache(cache_key, text, t0)
                if cached_again is not None:
                    return cached_again

            with self._sem:
                chunked_out = asyncio.run(
                    self._call_cosyvoice_ws_chunked(model, resolved_voice, cleaned, max_chars=max_chunk_chars)
                )
                if len(chunked_out) == 3:
                    pcm_bytes, raw_words, shard_meta = chunked_out
                else:  # pragma: no cover - backward compatibility if mocked
                    pcm_bytes, raw_words = chunked_out  # type: ignore[misc]
                    shard_meta = []

            duration_ms, first_ac_ms, last_ac_ms = compute_pcm16_acoustic_bounds_ms(
                pcm_bytes, COSYVOICE_ALIGNED_SAMPLE_RATE
            )
            spoken_text, tokens, trim_start_ms, trim_end_ms, warnings = normalize_provider_words_to_tokens(
                raw_words,
                duration_ms,
                first_ac_ms,
                last_ac_ms,
                collapse_threshold_ms=self.chunk_policy.collapse_threshold_ms,
                strict_degenerate=strict_degenerate,
            )
            if not tokens:
                raise AlignmentDegenerateError(
                    "empty_tokens",
                    "CosyVoice WS returned zero word timestamps; refusing to guess",
                    {"durationMs": round(duration_ms, 2)},
                )

            transforms = [
                {
                    "sourceStartMs": round(trim_start_ms, 2),
                    "outputStartMs": 0.0,
                    "durationMs": round(max(0.0, trim_end_ms - trim_start_ms), 2),
                }
            ]
            wav_bytes = wrap_pcm16_mono_to_wav(pcm_bytes, COSYVOICE_ALIGNED_SAMPLE_RATE)
            res = AlignedTTSResult(
                cache_key=cache_key,
                cache_hit=False,
                provider="bailian_cosyvoice_ws",
                model=model,
                voice=resolved_voice,
                precision="word",
                input_text=text,
                spoken_text=spoken_text,
                duration_ms=duration_ms,
                trim_start_ms=trim_start_ms,
                trim_end_ms=trim_end_ms,
                sample_rate=COSYVOICE_ALIGNED_SAMPLE_RATE,
                tokens=tokens,
                raw_words=raw_words,
                wav_bytes=wav_bytes,
                warnings=warnings,
                latency_ms=(time.perf_counter() - t0) * 1000.0,
                transforms=transforms,
                shards=shard_meta,
            )
            self._save_disk_cache(res)
            return res
