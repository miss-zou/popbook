"""
Unified TTS Provider Adapter & AudioTimeTransformTable for BTP V3.1 (M1-003).

Responsibilities:
1. Precompiles dual-track `markedSpokenText` (+ optional `displaySubtitles`) via `server.cue_precompiler`
   and blocks unnormalized math symbols / broken `<cue>` tags BEFORE calling any TTS provider.
2. Enforces unified concurrency gate, hard timeout (`ALIGNMENT_DEGENERATE` with `reason="tts_timeout"`),
   and distinguishable cancellation (`TTS_CANCELED`) per LESSONS F-10.
3. Splits long spoken text using configurable per-voice `AlignmentChunkPolicy` (default 88 chars),
   validates word-level timestamps (`< 20ms` collapse / dropped spoken characters -> `ALIGNMENT_DEGENERATE`),
   and NEVER fabricates timestamps by character length ratio.
4. Builds the single immutable `AudioTimeTransformTable` across head/tail silence trimming (`trimHeadMs`,
   `trimTailMs`), cross-shard concatenation (`concatOffsetMs`), and pedagogical pauses (`pauseAfterMs`),
   mapping all `<cue>` codepoint anchors, `transforms`, and trimmed lossless WAV `audioHash` in one pass.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import math
import struct
import os
import re
import threading
import time
import uuid
from dataclasses import dataclass
from typing import Any, Callable, Coroutine, Dict, List, Optional, Sequence, Tuple

from server.cosyvoice_aligned_tts import (
    ALIGNMENT_DEGENERATE,
    COSYVOICE_ALIGNED_SAMPLE_RATE,
    AlignedToken,
    AlignmentChunkPolicy,
    AlignmentDegenerateError,
    CosyVoiceAlignedTTSService,
    compute_pcm16_acoustic_bounds_ms,
    normalize_provider_words_to_tokens,
    resolve_aligned_voice,
    wrap_pcm16_mono_to_wav,
)
from server.cue_precompiler import (
    PrecompiledCue,
    codepoint_length,
    codepoint_to_utf16_index,
    precompile_dual_track,
    precompile_marked_spoken_text,
    utf16_length,
)

TTS_CANCELED = "TTS_CANCELED"
_PUNCT_WS_RE = re.compile(r"^[\s\W_]+$", flags=re.UNICODE)


class TTSCanceledError(RuntimeError):
    """Distinguishable cancellation error (LESSONS F-10: never confuse abort with provider collapse)."""

    def __init__(self, message: str = "TTS synthesis canceled by caller") -> None:
        super().__init__(f"{TTS_CANCELED}: {message}")
        self.code = TTS_CANCELED


def _is_finite(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool) and math.isfinite(float(val))


def _apply_pcm16_edge_fade(pcm_bytes: bytes, sample_rate: int = COSYVOICE_ALIGNED_SAMPLE_RATE,
                           fade_ms: float = 8.0) -> bytes:
    """Fade the edges of one signed little-endian mono PCM shard without changing length."""
    total = len(pcm_bytes) // 2
    count = min(total // 4, int(round(sample_rate * fade_ms / 1000.0)))
    if count <= 0:
        return pcm_bytes
    result = bytearray(pcm_bytes)
    for k in range(count):
        gain = 0.5 * (1.0 - math.cos(math.pi * k / count))
        for index in (k, total - 1 - k):
            sample = struct.unpack_from('<h', pcm_bytes, index * 2)[0]
            struct.pack_into('<h', result, index * 2, round(sample * gain))
    return bytes(result)


def _is_punct_or_ws(ch: str) -> bool:
    return bool(_PUNCT_WS_RE.fullmatch(ch))


def _split_collapsed_shard(chunk_text: str) -> Tuple[str, str]:
    """Split an unsafe shard without altering any codepoint or inventing timing."""
    visible = lambda part: sum(not _is_punct_or_ws(ch) for ch in part)
    midpoint = len(chunk_text) / 2
    punctuation = set("，、：；。！？,:")
    candidates = [pos for pos in range(1, len(chunk_text))
                  if chunk_text[pos - 1] in punctuation
                  and visible(chunk_text[:pos]) >= 4 and visible(chunk_text[pos:]) >= 4]
    if not candidates:
        candidates = [pos for pos in range(1, len(chunk_text))
                      if visible(chunk_text[:pos]) >= 4 and visible(chunk_text[pos:]) >= 4]
    if not candidates:
        raise AlignmentDegenerateError("unsplittable_shard", "Collapsed shard has no safe split")
    split_at = min(candidates, key=lambda pos: (abs(pos - midpoint), pos))
    return chunk_text[:split_at], chunk_text[split_at:]


# ============================================================================
# Single Immutable AudioTimeTransformTable (mirrors src/core/avCompiler/audio.ts)
# ============================================================================


@dataclass(frozen=True)
class TransformShardInput:
    shard_id: str
    raw_duration_ms: float
    keep_start_ms: float
    keep_end_ms: float
    pause_after_ms: float = 0.0


@dataclass(frozen=True)
class TransformShard:
    index: int
    shard_id: str
    raw_duration_ms: float
    raw_offset_ms: float
    keep_start_ms: float
    keep_end_ms: float
    trim_head_ms: float
    trim_tail_ms: float
    kept_ms: float
    pause_after_ms: float
    concat_offset_ms: float

    def to_dict(self) -> Dict[str, Any]:
        return {
            "index": self.index,
            "shardId": self.shard_id,
            "rawDurationMs": round(self.raw_duration_ms, 2),
            "rawOffsetMs": round(self.raw_offset_ms, 2),
            "keepStartMs": round(self.keep_start_ms, 2),
            "keepEndMs": round(self.keep_end_ms, 2),
            "trimHeadMs": round(self.trim_head_ms, 2),
            "trimTailMs": round(self.trim_tail_ms, 2),
            "keptMs": round(self.kept_ms, 2),
            "pauseAfterMs": round(self.pause_after_ms, 2),
            "concatOffsetMs": round(self.concat_offset_ms, 2),
        }


class AudioTimeTransformTable:
    """Immutable affine piecewise-unit-slope time mapping table across shards, trims, and pauses."""

    def __init__(self, shards: Tuple[TransformShard, ...], total_duration_ms: float) -> None:
        object.__setattr__(self, "_shards", shards)
        object.__setattr__(self, "_total_duration_ms", float(total_duration_ms))

    def __setattr__(self, name: str, value: Any) -> None:
        raise AttributeError("AudioTimeTransformTable is immutable")

    @property
    def shards(self) -> Tuple[TransformShard, ...]:
        return self._shards  # type: ignore[attr-defined]

    @property
    def total_duration_ms(self) -> float:
        return self._total_duration_ms  # type: ignore[attr-defined]

    @classmethod
    def build(cls, inputs: Sequence[TransformShardInput]) -> "AudioTimeTransformTable":
        if not inputs:
            raise ValueError("transform table needs at least one shard")
        shards: List[TransformShard] = []
        cursor = 0.0
        raw_cursor = 0.0
        seen = set()
        for idx, item in enumerate(inputs):
            pause = float(item.pause_after_ms or 0.0)
            if (
                not item.shard_id
                or item.shard_id in seen
                or not all(_is_finite(x) for x in (item.raw_duration_ms, item.keep_start_ms, item.keep_end_ms, pause))
                or item.keep_start_ms < 0.0
                or item.keep_end_ms <= item.keep_start_ms
                or item.keep_end_ms > item.raw_duration_ms
                or pause < 0.0
            ):
                raise ValueError(f"bad transform shard: {item.shard_id}")
            seen.add(item.shard_id)
            kept_ms = float(item.keep_end_ms) - float(item.keep_start_ms)
            shards.append(
                TransformShard(
                    index=idx,
                    shard_id=item.shard_id,
                    raw_duration_ms=float(item.raw_duration_ms),
                    raw_offset_ms=raw_cursor,
                    keep_start_ms=float(item.keep_start_ms),
                    keep_end_ms=float(item.keep_end_ms),
                    trim_head_ms=float(item.keep_start_ms),
                    trim_tail_ms=float(item.raw_duration_ms) - float(item.keep_end_ms),
                    kept_ms=kept_ms,
                    pause_after_ms=pause,
                    concat_offset_ms=cursor,
                )
            )
            cursor += kept_ms + pause
            raw_cursor += float(item.raw_duration_ms)
        return cls(tuple(shards), cursor)

    def with_extended_pauses(self, extra_pause_by_shard: Dict[int, float]) -> "AudioTimeTransformTable":
        next_inputs: List[TransformShardInput] = []
        for s in self.shards:
            extra = float(extra_pause_by_shard.get(s.index, 0.0))
            if not _is_finite(extra) or extra < 0.0:
                raise ValueError(f"invalid extra pause {extra}ms on shard {s.shard_id}")
            next_inputs.append(
                TransformShardInput(
                    shard_id=s.shard_id,
                    raw_duration_ms=s.raw_duration_ms,
                    keep_start_ms=s.keep_start_ms,
                    keep_end_ms=s.keep_end_ms,
                    pause_after_ms=s.pause_after_ms + extra,
                )
            )
        return AudioTimeTransformTable.build(next_inputs)

    def local_to_output(self, shard_index: int, local_raw_ms: float) -> float:
        if shard_index < 0 or shard_index >= len(self.shards):
            raise ValueError(f"unknown shard index {shard_index}")
        s = self.shards[shard_index]
        if not _is_finite(local_raw_ms) or local_raw_ms < s.keep_start_ms - 1e-6 or local_raw_ms > s.keep_end_ms + 1e-6:
            raise ValueError(
                f"trim cuts speech: shard {s.shard_id} raw {local_raw_ms}ms outside kept [{s.keep_start_ms}, {s.keep_end_ms}]"
            )
        clamped = max(s.keep_start_ms, min(s.keep_end_ms, float(local_raw_ms)))
        return s.concat_offset_ms + clamped - s.keep_start_ms

    def global_raw_to_output(self, global_raw_ms: float) -> float:
        for s in self.shards:
            if s.raw_offset_ms + s.keep_start_ms <= global_raw_ms <= s.raw_offset_ms + s.keep_end_ms:
                return self.local_to_output(s.index, global_raw_ms - s.raw_offset_ms)
        for s in self.shards:
            if s.raw_offset_ms <= global_raw_ms <= s.raw_offset_ms + s.raw_duration_ms:
                return self.local_to_output(s.index, global_raw_ms - s.raw_offset_ms)
        raise ValueError(f"raw time {global_raw_ms}ms outside concatenated audio")

    def output_to_local(self, output_ms: float) -> Optional[Dict[str, Any]]:
        if not _is_finite(output_ms) or output_ms < 0.0 or output_ms > self.total_duration_ms:
            return None
        for idx, s in enumerate(self.shards):
            kept_end = s.concat_offset_ms + s.kept_ms
            if output_ms < kept_end or (idx == len(self.shards) - 1 and s.pause_after_ms == 0.0):
                return {
                    "shardIndex": s.index,
                    "localRawMs": output_ms - s.concat_offset_ms + s.keep_start_ms,
                    "inPause": False,
                }
            if output_ms < kept_end + s.pause_after_ms:
                return {"shardIndex": s.index, "localRawMs": s.keep_end_ms, "inPause": True}
        last = self.shards[-1]
        return {"shardIndex": last.index, "localRawMs": last.keep_end_ms, "inPause": True}

    def to_transforms(self) -> List[Dict[str, float]]:
        return [
            {
                "sourceStartMs": round(s.raw_offset_ms + s.keep_start_ms, 2),
                "outputStartMs": round(s.concat_offset_ms, 2),
                "durationMs": round(s.kept_ms, 2),
            }
            for s in self.shards
        ]


# ============================================================================
# Deterministic Token-to-CleanText & Cue Alignment (Zero Ratio Guessing)
# ============================================================================


def align_provider_tokens_to_clean_shard(shard_text: str, tokens: Sequence[AlignedToken]) -> List[AlignedToken]:
    """
    Anchors provider `AlignedToken` UTF-16 `[start_char, end_char)` offsets onto `shard_text`
    by matching every non-punctuation spoken character 1-for-1 while preserving exact provider
    `start_ms` / `end_ms`. Raises `AlignmentDegenerateError` if any spoken character is dropped,
    inserted, or mutated (e.g. L-002 trailing char drop or unnormalized digit mismatch).
    """
    if not tokens:
        raise AlignmentDegenerateError(
            "empty_tokens",
            "Shard produced zero aligned tokens; refusing to guess",
            {"shardText": shard_text},
        )

    # Fast path when provider spoken text matches shard_text verbatim
    joined = "".join(t.text for t in tokens)
    if joined == shard_text:
        return list(tokens)

    # Build codepoint -> UTF-16 offset map for shard_text
    cp_u16_starts: List[int] = []
    u16_cursor = 0
    for ch in shard_text:
        cp_u16_starts.append(u16_cursor)
        u16_cursor += utf16_length(ch)
    cp_u16_starts.append(u16_cursor)

    shard_idx = 0
    shard_len = len(shard_text)
    remapped: List[AlignedToken] = []

    for tok in tokens:
        content_chars = [c for c in tok.text if not _is_punct_or_ws(c)]
        if not content_chars:
            # Pure punctuation token: attach if shard_text has matching punctuation right here, else skip
            while shard_idx < shard_len and shard_text[shard_idx].isspace():
                shard_idx += 1
            if shard_idx < shard_len and shard_text[shard_idx : shard_idx + len(tok.text)] == tok.text:
                sc = cp_u16_starts[shard_idx]
                shard_idx += len(tok.text)
                ec = cp_u16_starts[shard_idx]
                remapped.append(
                    AlignedToken(start_char=sc, end_char=ec, start_ms=tok.start_ms, end_ms=tok.end_ms, text=tok.text)
                )
            continue

        tok_start_cp: Optional[int] = None
        tok_end_cp: Optional[int] = None
        for ch in content_chars:
            while shard_idx < shard_len and _is_punct_or_ws(shard_text[shard_idx]):
                shard_idx += 1
            if shard_idx >= shard_len or shard_text[shard_idx] != ch:
                raise AlignmentDegenerateError(
                    "text_mismatch",
                    f"Provider spoken text {joined!r} diverges from clean shard {shard_text!r} at char {ch!r}",
                    {"cleanShard": shard_text, "providerText": joined},
                )
            if tok_start_cp is None:
                tok_start_cp = shard_idx
            shard_idx += 1
            tok_end_cp = shard_idx

        assert tok_start_cp is not None and tok_end_cp is not None
        sc = cp_u16_starts[tok_start_cp]
        ec = cp_u16_starts[tok_end_cp]
        remapped.append(
            AlignedToken(
                start_char=sc,
                end_char=ec,
                start_ms=tok.start_ms,
                end_ms=tok.end_ms,
                text=shard_text[tok_start_cp:tok_end_cp],
            )
        )

    # Ensure no trailing spoken characters in shard_text were dropped by CTC aligner (L-002!)
    while shard_idx < shard_len:
        if not _is_punct_or_ws(shard_text[shard_idx]):
            raise AlignmentDegenerateError(
                "trailing_char_dropped",
                f"Provider dropped trailing spoken text {shard_text[shard_idx:]!r} in shard {shard_text!r}",
                {"cleanShard": shard_text, "providerText": joined, "droppedSuffix": shard_text[shard_idx:]},
            )
        shard_idx += 1

    if not remapped:
        raise AlignmentDegenerateError(
            "empty_tokens",
            f"No spoken content tokens aligned for shard {shard_text!r}",
            {"cleanShard": shard_text},
        )
    return remapped


@dataclass(frozen=True)
class ShardTokenSlice:
    shard_index: int
    text: str
    tokens: Tuple[AlignedToken, ...]


def resolve_precompiled_cues_with_transform_table(
    clean_text: str,
    cues: Sequence[PrecompiledCue],
    shard_slices: Sequence[ShardTokenSlice],
    table: AudioTimeTransformTable,
) -> List[Dict[str, Any]]:
    joined = "".join(s.text for s in shard_slices)
    if joined != clean_text:
        raise AlignmentDegenerateError(
            "text_mismatch",
            "Concatenated shard texts do not equal precompiled cleanText",
            {"cleanText": clean_text, "joinedShards": joined},
        )

    indexed: List[Tuple[int, int, int, float, float]] = []
    u16_offset = 0
    for sl in shard_slices:
        prev_char = 0
        prev_ms = 0.0
        shard_u16_len = utf16_length(sl.text)
        for tok in sl.tokens:
            if (
                tok.start_char < prev_char
                or tok.end_char <= tok.start_char
                or tok.end_char > shard_u16_len
                or tok.start_ms < prev_ms
                or tok.end_ms <= tok.start_ms
            ):
                raise AlignmentDegenerateError(
                    "invalid_token_bounds",
                    f"Non-monotonic token bounds in shard {sl.shard_index}",
                    {"shardIndex": sl.shard_index},
                )
            indexed.append(
                (
                    sl.shard_index,
                    u16_offset + tok.start_char,
                    u16_offset + tok.end_char,
                    tok.start_ms,
                    tok.end_ms,
                )
            )
            prev_char = tok.end_char
            prev_ms = tok.end_ms
        u16_offset += shard_u16_len

    if not indexed:
        raise AlignmentDegenerateError("empty_tokens", "Zero indexed tokens across shards")

    total_cp = codepoint_length(clean_text)
    u16_bytes = clean_text.encode("utf-16-le")

    def _slice_u16(sc: int, ec: int) -> str:
        return u16_bytes[sc * 2 : ec * 2].decode("utf-16-le")

    resolved: List[Dict[str, Any]] = []
    for cue in cues:
        if cue.kind == "point":
            cp = cue.start_codepoint
            if cp < 0 or cp > total_cp:
                raise AlignmentDegenerateError("cue_boundary_mismatch", f"Point cue {cue.cue_id} out of range")
            if cp == 0:
                sh_i, _, _, s_ms, _ = indexed[0]
                t_ms = round(table.local_to_output(sh_i, s_ms), 2)
            elif cp == total_cp:
                sh_i, _, _, _, e_ms = indexed[-1]
                t_ms = round(table.local_to_output(sh_i, e_ms), 2)
            else:
                u16_pos = codepoint_to_utf16_index(clean_text, cp)
                if any(gs < u16_pos < ge for _, gs, ge, _, _ in indexed):
                    raise AlignmentDegenerateError(
                        "cue_boundary_mismatch",
                        f"Point cue {cue.cue_id} splits a multi-character token; refusing to interpolate",
                        {"cueId": cue.cue_id},
                    )
                nxt = next(((sh_i, s_ms) for sh_i, gs, _, s_ms, _ in indexed if gs >= u16_pos), None)
                if nxt is not None:
                    t_ms = round(table.local_to_output(nxt[0], nxt[1]), 2)
                else:
                    sh_i, _, _, _, e_ms = indexed[-1]
                    t_ms = round(table.local_to_output(sh_i, e_ms), 2)
            resolved.append(
                {
                    "cueId": cue.cue_id,
                    "startMs": t_ms,
                    "endMs": t_ms,
                    "startCodepoint": cp,
                    "endCodepoint": cp,
                }
            )
            continue

        start_char = codepoint_to_utf16_index(clean_text, cue.start_codepoint)
        end_char = codepoint_to_utf16_index(clean_text, cue.end_codepoint)
        span_toks = [t for t in indexed if t[1] >= start_char and t[2] <= end_char]
        if not span_toks:
            raise AlignmentDegenerateError(
                "cue_boundary_mismatch",
                f"Cue {cue.cue_id} matched zero tokens; refusing to guess",
                {"cueId": cue.cue_id},
            )
        first_tok = span_toks[0]
        last_tok = span_toks[-1]
        lead_gap = _slice_u16(start_char, first_tok[1])
        tail_gap = _slice_u16(last_tok[2], end_char)
        if (lead_gap and not _is_punct_or_ws(lead_gap)) or (tail_gap and not _is_punct_or_ws(tail_gap)):
            raise AlignmentDegenerateError(
                "cue_boundary_mismatch",
                f"No exact token boundary for cue {cue.cue_id}; refusing to guess",
                {"cueId": cue.cue_id},
            )
        for idx in range(1, len(span_toks)):
            gap_str = _slice_u16(span_toks[idx - 1][2], span_toks[idx][1])
            if gap_str and not _is_punct_or_ws(gap_str):
                raise AlignmentDegenerateError(
                    "cue_boundary_mismatch",
                    f"Unaligned spoken characters inside cue {cue.cue_id}",
                    {"cueId": cue.cue_id},
                )
        s_out = round(table.local_to_output(first_tok[0], first_tok[3]), 2)
        e_out = round(table.local_to_output(last_tok[0], last_tok[4]), 2)
        resolved.append(
            {
                "cueId": cue.cue_id,
                "startMs": s_out,
                "endMs": e_out,
                "startCodepoint": cue.start_codepoint,
                "endCodepoint": cue.end_codepoint,
            }
        )
    return resolved


# ============================================================================
# Unified TTSProviderAdapter (V3.1 Dual-Track + Transform Table)
# ============================================================================


@dataclass
class V31AlignedSynthesisOutput:
    aligned_audio: Dict[str, Any]
    wav_bytes: bytes
    cache_key: str
    audio_url: str
    transform_table: AudioTimeTransformTable
    shards: List[TransformShard]
    display_subtitles: Optional[str] = None
    cache_hit: bool = False


ShardSynthCallable = Callable[[str, str, str], Coroutine[Any, Any, Tuple[bytes, List[Dict[str, Any]]]]]
_ADAPTER_REGISTRY_LOCK = threading.RLock()


def get_shared_tts_provider_adapter(service: CosyVoiceAlignedTTSService) -> "TTSProviderAdapter":
    """
    Returns the singleton `TTSProviderAdapter` bound to `service` so HTTP routes never
    instantiate per-request semaphores (LESSONS F-10 concurrency gate enforcement).
    """
    with _ADAPTER_REGISTRY_LOCK:
        existing = getattr(service, "_shared_v31_adapter", None)
        if isinstance(existing, TTSProviderAdapter) and existing.service is service:
            return existing
        created = TTSProviderAdapter(service=service)
        setattr(service, "_shared_v31_adapter", created)
        return created


class TTSProviderAdapter:
    """
    Unified V3.1 TTS Provider Adapter with precompile gate, per-voice chunking policy,
    shared concurrency gate (`<= 2` active WS), disk cache + single-flight deduplication,
    hard timeout + cancel separation, and single-pass `AudioTimeTransformTable` assembly.
    """

    def __init__(
        self,
        service: Optional[CosyVoiceAlignedTTSService] = None,
        chunk_policy: Optional[AlignmentChunkPolicy] = None,
        timeout_sec: Optional[float] = None,
        max_concurrency: Optional[int] = None,
        shard_synth_fn: Optional[ShardSynthCallable] = None,
    ) -> None:
        self.service = service or CosyVoiceAlignedTTSService(chunk_policy=chunk_policy)
        self.chunk_policy = chunk_policy or self.service.chunk_policy
        self.timeout_sec = float(timeout_sec if timeout_sec is not None else self.service.ws_timeout_sec)
        if max_concurrency is None and hasattr(self.service, "_sem"):
            self._sem = self.service._sem
        else:
            self._sem = threading.Semaphore(max(1, int(max_concurrency if max_concurrency is not None else 2)))
        self._shard_synth_fn = shard_synth_fn

    @staticmethod
    def compute_v31_cache_key(
        model: str,
        voice: str,
        marked_spoken_text: str,
        pause_after_ms: float,
        inter_shard_pause_ms: float,
        effective_max_chars: int,
        collapse_threshold_ms: float,
    ) -> str:
        payload = (
            f"cosyvoice_v31_v1|{model}|{voice}|{COSYVOICE_ALIGNED_SAMPLE_RATE}|"
            f"{effective_max_chars}|{collapse_threshold_ms:.2f}|"
            f"{pause_after_ms:.3f}|{inter_shard_pause_ms:.3f}|{marked_spoken_text}"
        ).encode("utf-8")
        return hashlib.sha256(payload).hexdigest()

    def _persist_wav_by_hash(self, audio_hash: str, wav_bytes: bytes) -> None:
        self.service.cache_dir.mkdir(parents=True, exist_ok=True)
        wav_path = self.service.cache_dir / f"{audio_hash}.wav"
        if wav_path.is_file():
            return
        tmp_wav = self.service.cache_dir / f".{audio_hash}.{uuid.uuid4().hex[:6]}.wav.tmp"
        try:
            tmp_wav.write_bytes(wav_bytes)
            os.replace(tmp_wav, wav_path)
        finally:
            if tmp_wav.exists():
                try:
                    tmp_wav.unlink()
                except OSError:
                    pass

    def _load_v31_disk_cache(
        self,
        v31_cache_key: str,
        display_subtitles: Optional[str],
    ) -> Optional[V31AlignedSynthesisOutput]:
        if not re.fullmatch(r"[0-9a-f]{64}", v31_cache_key or ""):
            return None
        meta_path = self.service.cache_dir / f"v31_{v31_cache_key}.json"
        if not meta_path.is_file():
            return None
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            aligned_audio = meta.get("alignedAudio")
            raw_shard_inputs = meta.get("shardInputs")
            if not isinstance(aligned_audio, dict) or not isinstance(raw_shard_inputs, list) or not raw_shard_inputs:
                return None
            audio_hash = str(aligned_audio.get("audioHash") or "")
            if not re.fullmatch(r"[0-9a-f]{64}", audio_hash):
                return None
            wav_path = self.service.cache_dir / f"{audio_hash}.wav"
            if not wav_path.is_file():
                return None
            wav_bytes = wav_path.read_bytes()
            if len(wav_bytes) < 44 or hashlib.sha256(wav_bytes).hexdigest() != audio_hash:
                return None
            shard_inputs = [
                TransformShardInput(
                    shard_id=str(item["shardId"]),
                    raw_duration_ms=float(item["rawDurationMs"]),
                    keep_start_ms=float(item["keepStartMs"]),
                    keep_end_ms=float(item["keepEndMs"]),
                    pause_after_ms=float(item.get("pauseAfterMs", 0.0)),
                )
                for item in raw_shard_inputs
            ]
            table = AudioTimeTransformTable.build(shard_inputs)
            return V31AlignedSynthesisOutput(
                aligned_audio=aligned_audio,
                wav_bytes=wav_bytes,
                cache_key=audio_hash,
                audio_url=f"/api/v1/tts/aligned-audio/{audio_hash}",
                transform_table=table,
                shards=list(table.shards),
                display_subtitles=display_subtitles,
                cache_hit=True,
            )
        except Exception:
            return None

    def _save_v31_disk_cache(
        self,
        v31_cache_key: str,
        aligned_audio: Dict[str, Any],
        shard_inputs: Sequence[TransformShardInput],
    ) -> None:
        self.service.cache_dir.mkdir(parents=True, exist_ok=True)
        meta_path = self.service.cache_dir / f"v31_{v31_cache_key}.json"
        tmp_meta = self.service.cache_dir / f".v31_{v31_cache_key}.{uuid.uuid4().hex[:6]}.json.tmp"
        doc = {
            "v31CacheKey": v31_cache_key,
            "alignedAudio": aligned_audio,
            "shardInputs": [
                {
                    "shardId": s.shard_id,
                    "rawDurationMs": s.raw_duration_ms,
                    "keepStartMs": s.keep_start_ms,
                    "keepEndMs": s.keep_end_ms,
                    "pauseAfterMs": s.pause_after_ms,
                }
                for s in shard_inputs
            ],
        }
        try:
            tmp_meta.write_text(json.dumps(doc, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp_meta, meta_path)
        finally:
            if tmp_meta.exists():
                try:
                    tmp_meta.unlink()
                except OSError:
                    pass

    async def _call_shard_with_retries(
        self, model: str, voice: str, chunk: str, cancel_event: Optional[threading.Event]
    ) -> Tuple[bytes, List[Dict[str, Any]]]:
        call_fn = self._shard_synth_fn or self.service._call_cosyvoice_ws
        for attempt in range(3):
            if cancel_event is not None and cancel_event.is_set():
                raise TTSCanceledError("Synthesis aborted before shard dispatch")
            try:
                result = await asyncio.wait_for(call_fn(model, voice, chunk), timeout=self.timeout_sec)
            except TTSCanceledError:
                raise
            except AlignmentDegenerateError:
                if attempt == 2:
                    raise
                await asyncio.sleep(1.5)
            except (asyncio.TimeoutError, TimeoutError) as exc:
                if attempt == 2:
                    raise AlignmentDegenerateError(
                        "tts_timeout",
                        f"TTS provider timed out after {self.timeout_sec:.2f}s; refusing to fabricate timestamps",
                        {"timeoutSec": self.timeout_sec, "model": model, "voice": voice},
                    ) from exc
                await asyncio.sleep(1.5)
            else:
                if cancel_event is not None and cancel_event.is_set():
                    raise TTSCanceledError("Synthesis aborted after shard completion")
                return result
        raise AlignmentDegenerateError("tts_timeout", "TTS shard retries exhausted")  # pragma: no cover

    async def _synthesize_shards_async(
        self,
        model: str,
        voice: str,
        chunks: Sequence[str],
        cancel_event: Optional[threading.Event],
    ) -> List[Tuple[str, bytes, List[Dict[str, Any]]]]:
        if len(chunks) <= 1:
            outputs: List[Tuple[str, bytes, List[Dict[str, Any]]]] = []
            for chunk in chunks:
                pcm, raw_words = await self._call_shard_with_retries(model, voice, chunk, cancel_event)
                outputs.append((chunk, pcm, raw_words))
            return outputs
        sem = asyncio.Semaphore(2)

        async def _run_one(chunk: str) -> Tuple[str, bytes, List[Dict[str, Any]]]:
            async with sem:
                pcm, raw_words = await self._call_shard_with_retries(model, voice, chunk, cancel_event)
                return chunk, pcm, raw_words

        return list(await asyncio.gather(*(_run_one(chunk) for chunk in chunks)))

    def synthesize_v31(
        self,
        marked_spoken_text: str,
        display_subtitles: Optional[str] = None,
        voice: Optional[str] = "xiaohe",
        pause_after_ms: float = 0.0,
        inter_shard_pause_ms: float = 0.0,
        max_chunk_chars: Optional[int] = None,
        cancel_event: Optional[threading.Event] = None,
    ) -> V31AlignedSynthesisOutput:
        if cancel_event is not None and cancel_event.is_set():
            raise TTSCanceledError()
        if not isinstance(marked_spoken_text, str) or not marked_spoken_text.strip():
            raise ValueError("Field 'markedSpokenText' must be a non-empty string")
        if not _is_finite(pause_after_ms) or pause_after_ms < 0.0:
            raise ValueError("pauseAfterMs must be a non-negative finite number")
        if not _is_finite(inter_shard_pause_ms) or inter_shard_pause_ms < 0.0:
            raise ValueError("interShardPauseMs must be a non-negative finite number")
        if max_chunk_chars is not None and (
            isinstance(max_chunk_chars, bool) or not isinstance(max_chunk_chars, int) or max_chunk_chars <= 0
        ):
            raise ValueError("maxChunkChars must be a positive integer")

        # Step 1: Hard precompile & spoken normalization gate BEFORE touching cache or TTS
        pre = (
            precompile_dual_track(marked_spoken_text, display_subtitles)
            if display_subtitles is not None
            else precompile_marked_spoken_text(marked_spoken_text)
        )
        if not pre.ok:
            from server.cue_precompiler import CuePrecompileError

            raise CuePrecompileError(pre.issues)

        model, resolved_voice = resolve_aligned_voice(voice)
        effective_max_chars = (
            max(16, int(max_chunk_chars))
            if max_chunk_chars is not None
            else self.chunk_policy.max_chars_for_voice(resolved_voice)
        )
        v31_cache_key = self.compute_v31_cache_key(
            model=model,
            voice=resolved_voice,
            marked_spoken_text=marked_spoken_text,
            pause_after_ms=float(pause_after_ms),
            inter_shard_pause_ms=float(inter_shard_pause_ms),
            effective_max_chars=effective_max_chars,
            collapse_threshold_ms=self.chunk_policy.collapse_threshold_ms,
        )

        # Pre-synthesis disk cache fast path
        cached = self._load_v31_disk_cache(v31_cache_key, display_subtitles)
        if cached is not None:
            return cached

        chunks = self.service._split_for_safe_alignment(
            pre.clean_text,
            max_chars=max_chunk_chars,
            voice=resolved_voice,
        )
        if "".join(chunks) != pre.clean_text:
            # Ensure chunk boundaries preserve exact codepoints of clean_text (never strip interior chars)
            chunks = self._split_preserving_exact_text(pre.clean_text, max_chunk_chars, resolved_voice)

        key_lock = self.service._get_key_lock(f"v31:{v31_cache_key}")
        with key_lock:
            if cancel_event is not None and cancel_event.is_set():
                raise TTSCanceledError()
            cached_again = self._load_v31_disk_cache(v31_cache_key, display_subtitles)
            if cached_again is not None:
                return cached_again

            with self._sem:
                raw_shards = asyncio.run(self._synthesize_shards_async(model, resolved_voice, chunks, cancel_event))

            sample_rate = COSYVOICE_ALIGNED_SAMPLE_RATE
            shard_inputs: List[TransformShardInput] = []
            shard_slices: List[ShardTokenSlice] = []
            shard_pcms: List[bytes] = []

            idx = 0
            while idx < len(raw_shards):
                chunk_text, sub_pcm, sub_words = raw_shards[idx]
                split_shard = False
                for alignment_attempt in range(3):
                    try:
                        dur_ms, first_ac_ms, last_ac_ms = compute_pcm16_acoustic_bounds_ms(sub_pcm, sample_rate)
                        if dur_ms <= 0.0:
                            raise AlignmentDegenerateError("insufficient_audio", f"Shard {idx} returned empty PCM")
                        _, norm_tokens, trim_s, trim_e, _ = normalize_provider_words_to_tokens(
                            sub_words,
                            dur_ms,
                            first_ac_ms,
                            last_ac_ms,
                            collapse_threshold_ms=self.chunk_policy.collapse_threshold_ms,
                            strict_degenerate=True,
                        )
                        aligned_tokens = align_provider_tokens_to_clean_shard(chunk_text, norm_tokens)
                        break
                    except AlignmentDegenerateError:
                        if sum(not _is_punct_or_ws(ch) for ch in chunk_text) >= 10:
                            left, right = _split_collapsed_shard(chunk_text)
                            if left + right != chunk_text:
                                raise AssertionError("Shard split changed clean text")
                            with self._sem:
                                replacements = asyncio.run(self._synthesize_shards_async(
                                    model, resolved_voice, (left, right), cancel_event
                                ))
                            raw_shards[idx:idx + 1] = replacements
                            split_shard = True
                            break
                        if alignment_attempt == 2:
                            raise
                        time.sleep(1.5)
                        sub_pcm, sub_words = asyncio.run(
                            self._call_shard_with_retries(model, resolved_voice, chunk_text, cancel_event)
                        )
                        raw_shards[idx] = (chunk_text, sub_pcm, sub_words)
                if split_shard:
                    continue
                # Quantize keep_start_ms / keep_end_ms to exact PCM sample boundaries while keeping all tokens inside
                total_samples = len(sub_pcm) // 2
                s_samp = max(0, min(total_samples - 1, int(math.floor(trim_s * sample_rate / 1000.0))))
                e_samp = max(s_samp + 1, min(total_samples, int(math.ceil(trim_e * sample_rate / 1000.0))))
                exact_keep_start_ms = (s_samp / float(sample_rate)) * 1000.0
                exact_keep_end_ms = (e_samp / float(sample_rate)) * 1000.0
                exact_raw_dur_ms = (total_samples / float(sample_rate)) * 1000.0
                is_last = idx == len(raw_shards) - 1
                pause_samples = int(round((pause_after_ms if is_last else inter_shard_pause_ms) * sample_rate / 1000.0))
                exact_pause_ms = (pause_samples / float(sample_rate)) * 1000.0

                shard_inputs.append(
                    TransformShardInput(
                        shard_id=f"shard_{idx}",
                        raw_duration_ms=exact_raw_dur_ms,
                        keep_start_ms=exact_keep_start_ms,
                        keep_end_ms=exact_keep_end_ms,
                        pause_after_ms=exact_pause_ms,
                    )
                )
                shard_slices.append(ShardTokenSlice(shard_index=idx, text=chunk_text, tokens=tuple(aligned_tokens)))
                shard_pcms.append(_apply_pcm16_edge_fade(
                    sub_pcm[s_samp * 2 : e_samp * 2], sample_rate, fade_ms=8.0
                ) + (b"\x00\x00" * pause_samples))
                idx += 1

            table = AudioTimeTransformTable.build(shard_inputs)
            resolved_cues = resolve_precompiled_cues_with_transform_table(pre.clean_text, pre.cues, shard_slices, table)

            assembled_pcm = b"".join(shard_pcms)
            wav_bytes = wrap_pcm16_mono_to_wav(assembled_pcm, sample_rate)
            audio_hash = hashlib.sha256(wav_bytes).hexdigest()
            self._persist_wav_by_hash(audio_hash, wav_bytes)

            aligned_audio: Dict[str, Any] = {
                "audioHash": audio_hash,
                "durationMs": round(table.total_duration_ms, 2),
                "sampleRate": sample_rate,
                "cleanText": pre.clean_text,
                "cues": resolved_cues,
                "transforms": table.to_transforms(),
                "provider": "bailian_cosyvoice_ws",
                "model": model,
                "precision": "word",
            }
            self._save_v31_disk_cache(v31_cache_key, aligned_audio, shard_inputs)
            return V31AlignedSynthesisOutput(
                aligned_audio=aligned_audio,
                wav_bytes=wav_bytes,
                cache_key=audio_hash,
                audio_url=f"/api/v1/tts/aligned-audio/{audio_hash}",
                transform_table=table,
                shards=list(table.shards),
                display_subtitles=display_subtitles,
                cache_hit=False,
            )

    def _split_preserving_exact_text(
        self,
        clean_text: str,
        max_chunk_chars: Optional[int],
        voice: str,
    ) -> List[str]:
        limit = (
            max(16, int(max_chunk_chars))
            if max_chunk_chars is not None
            else self.chunk_policy.max_chars_for_voice(voice)
        )
        if len(clean_text) <= limit:
            return [clean_text]
        parts = [p for p in re.split(r"(?<=[。！？；，、：])", clean_text) if p]
        chunks: List[str] = []
        cur = ""
        for p in parts:
            if len(p) > limit:
                if cur:
                    chunks.append(cur)
                    cur = ""
                for idx in range(0, len(p), limit):
                    chunks.append(p[idx : idx + limit])
            elif cur and len(cur) + len(p) > limit:
                chunks.append(cur)
                cur = p
            else:
                cur += p
        if cur:
            chunks.append(cur)
        return self.service._merge_short_alignment_chunks(chunks or [clean_text], limit)
