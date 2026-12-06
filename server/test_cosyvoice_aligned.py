from __future__ import annotations

import asyncio
import json
import math
import struct
import tempfile
import threading
import unittest
from pathlib import Path
from typing import Any, Dict, List, Tuple
from unittest import mock

from server.api import PopbookGatewayService
from server.btp_schema import validate_trusted_btp_bundle
from server.cosyvoice_aligned_tts import (
    ALIGNMENT_DEGENERATE,
    AlignmentChunkPolicy,
    AlignmentDegenerateError,
    CosyVoiceAlignedTTSService,
    compute_pcm16_acoustic_bounds_ms,
    expand_phrase_spoken_candidates,
    normalize_provider_words_to_tokens,
    resolve_cue_phrase_in_tokens,
    wrap_pcm16_mono_to_wav,
)
from server.cue_precompiler import (
    CUE_TAG_INVALID,
    UNNORMALIZED_MATH_SYMBOL,
    CuePrecompileError,
    normalize_marked_spoken_math,
)
from server.tts_provider_adapter import (
    TTS_CANCELED,
    AudioTimeTransformTable,
    TTSCanceledError,
    TTSProviderAdapter,
    TransformShardInput,
)


def _make_pcm16_sine(
    sample_rate: int,
    total_ms: int,
    active_start_ms: int,
    active_end_ms: int,
    markers_ms_amp: List[Tuple[int, int]] | None = None,
) -> bytes:
    n = int(sample_rate * total_ms / 1000)
    a0 = int(sample_rate * active_start_ms / 1000)
    a1 = int(sample_rate * active_end_ms / 1000)
    samples = []
    for i in range(n):
        if a0 <= i < a1:
            samples.append(int(math.sin(2 * math.pi * 440 * i / sample_rate) * 12000))
        else:
            samples.append(0)
    for ms_pos, amp in markers_ms_amp or []:
        idx = int(round(ms_pos * sample_rate / 1000.0))
        if 0 <= idx < n:
            samples[idx] = amp
    return struct.pack(f"<{n}h", *samples)


class TestCosyVoiceAlignedTTS(unittest.TestCase):
    def test_01_pcm_acoustic_bounds_and_leading_silence_trim_without_clipping(self) -> None:
        pcm = _make_pcm16_sine(24000, total_ms=3000, active_start_ms=320, active_end_ms=2350)
        dur, first_ac, last_ac = compute_pcm16_acoustic_bounds_ms(pcm, 24000)
        self.assertAlmostEqual(dur, 3000.0, delta=1.0)
        self.assertAlmostEqual(first_ac, 320.0, delta=20.0)
        self.assertAlmostEqual(last_ac, 2350.0, delta=20.0)

        # Simulate CosyVoice absorbing 320ms leading silence inside token 0 [0..600ms]
        raw_words = [
            {"text": "抬", "begin_time": 0, "end_time": 600},
            {"text": "起", "begin_time": 620, "end_time": 860},
            {"text": "两", "begin_time": 880, "end_time": 1100},
            {"text": "条", "begin_time": 1120, "end_time": 1400},
            {"text": "腿", "begin_time": 1420, "end_time": 2300},
        ]
        spoken, tokens, trim_s, trim_e, warns = normalize_provider_words_to_tokens(raw_words, dur, first_ac, last_ac)
        self.assertEqual(spoken, "抬起两条腿")
        self.assertEqual(warns, [])
        self.assertGreaterEqual(trim_s, 280.0)
        self.assertLessEqual(trim_s, 310.0)
        # Compiler invariant: token[0].start_ms >= trim_start_ms and last.end_ms <= trim_end_ms
        self.assertGreaterEqual(tokens[0].start_ms, trim_s)
        self.assertLessEqual(tokens[-1].end_ms, trim_e)
        self.assertLess(trim_e, dur - 400.0)

    def test_02_unified_20ms_degenerate_collapse_detection_and_strict_error(self) -> None:
        raw_words = [
            {"text": "抬", "begin_time": 1000, "end_time": 1010},
            {"text": "起", "begin_time": 1010, "end_time": 1020},
            {"text": "两", "begin_time": 1020, "end_time": 1030},
            {"text": "条", "begin_time": 1030, "end_time": 1048},
        ]
        _, _, _, _, warns = normalize_provider_words_to_tokens(raw_words, 2000.0, 900.0, 1200.0)
        self.assertTrue(any(ALIGNMENT_DEGENERATE in w and "<20ms" in w for w in warns))

        # Single 18ms collapsed spoken char is caught under unified <20ms threshold in strict V3.1 mode
        single_collapse = [
            {"text": "好", "begin_time": 200, "end_time": 218},
            {"text": "的", "begin_time": 220, "end_time": 420},
        ]
        with self.assertRaises(AlignmentDegenerateError) as ctx:
            normalize_provider_words_to_tokens(single_collapse, 800.0, 180.0, 450.0, strict_degenerate=True)
        self.assertEqual(ctx.exception.code, ALIGNMENT_DEGENERATE)
        self.assertEqual(ctx.exception.reason, "token_collapse")

    def test_collapsed_long_shard_splits_and_preserves_text_and_cues(self) -> None:
        marked = '<cue id="first">先观察数量</cue>，再检查关系，然后<cue id="last">完成推导</cue>。'
        clean = "先观察数量，再检查关系，然后完成推导。"
        calls = []

        async def fake_shard_synth(model: str, voice: str, chunk: str):
            calls.append(chunk)
            visible = [ch for ch in chunk if ch not in "，、：；。！？,: "]
            words = [{"text": ch, "begin_time": 200 + i * 100,
                      "end_time": 290 + i * 100} for i, ch in enumerate(visible)]
            if chunk == clean:
                words[0]["end_time"] = 210  # strict <20ms token collapse
            total_ms = 4000
            pcm = _make_pcm16_sine(24000, total_ms, 180, 3000)
            return pcm, words

        with tempfile.TemporaryDirectory() as tmpdir:
            svc = CosyVoiceAlignedTTSService(cache_dir=Path(tmpdir), dashscope_api_key="mock-key")
            adapter = TTSProviderAdapter(service=svc, shard_synth_fn=fake_shard_synth)
            out = adapter.synthesize_v31(marked, max_chunk_chars=46)

        self.assertEqual(calls.count(clean), 1)
        self.assertEqual(len(calls), 3)
        self.assertEqual(calls[1] + calls[2], clean)
        self.assertEqual(out.aligned_audio["cleanText"], clean)
        self.assertEqual(len(out.shards), 2)
        cues = out.aligned_audio["cues"]
        self.assertLess(cues[0]["startMs"], cues[0]["endMs"])
        self.assertLess(cues[0]["endMs"], cues[1]["startMs"])
        self.assertLess(cues[1]["startMs"], cues[1]["endMs"])

    def test_03_deterministic_chinese_digit_cue_phrase_verification(self) -> None:
        self.assertIn("十六条腿", expand_phrase_spoken_candidates("16条腿"))
        self.assertIn("十除以二等于五", expand_phrase_spoken_candidates("10÷2=5"))

        raw_words = [
            {"text": "让", "begin_time": 100, "end_time": 220},
            {"text": "八", "begin_time": 220, "end_time": 380},
            {"text": "只", "begin_time": 380, "end_time": 520},
            {"text": "动", "begin_time": 520, "end_time": 660},
            {"text": "物", "begin_time": 660, "end_time": 800},
            {"text": "抬", "begin_time": 820, "end_time": 980},
            {"text": "起", "begin_time": 980, "end_time": 1120},
            {"text": "两", "begin_time": 1120, "end_time": 1280},
            {"text": "条", "begin_time": 1280, "end_time": 1440},
            {"text": "腿", "begin_time": 1440, "end_time": 1680},
            {"text": "，", "begin_time": 1680, "end_time": 1820},
            {"text": "共", "begin_time": 1820, "end_time": 1960},
            {"text": "十", "begin_time": 1960, "end_time": 2120},
            {"text": "六", "begin_time": 2120, "end_time": 2300},
            {"text": "条", "begin_time": 2300, "end_time": 2480},
            {"text": "腿", "begin_time": 2480, "end_time": 2700},
        ]
        spoken, tokens, _, _, _ = normalize_provider_words_to_tokens(raw_words, 3000.0, 90.0, 2720.0)
        m1 = resolve_cue_phrase_in_tokens(spoken, tokens, "8只动物")
        self.assertEqual(m1["text"], "八只动物")
        self.assertEqual(spoken[m1["startChar"] : m1["endChar"]], "八只动物")

        m2 = resolve_cue_phrase_in_tokens(spoken, tokens, "抬起2条腿")
        self.assertEqual(m2["text"], "抬起两条腿")

        m3 = resolve_cue_phrase_in_tokens(spoken, tokens, "16条腿")
        self.assertEqual(m3["text"], "十六条腿")

        with self.assertRaises(ValueError):
            resolve_cue_phrase_in_tokens(spoken, tokens, "99条腿")

    def test_04_gateway_v1_aligned_tts_and_wav_audio_route_compat(self) -> None:
        pcm = _make_pcm16_sine(24000, total_ms=2000, active_start_ms=100, active_end_ms=1800)
        fake_words = [
            {"text": "一", "begin_time": 100, "end_time": 350},
            {"text": "共", "begin_time": 350, "end_time": 600},
            {"text": "五", "begin_time": 600, "end_time": 900},
            {"text": "只", "begin_time": 900, "end_time": 1200},
            {"text": "兔", "begin_time": 1200, "end_time": 1500},
            {"text": "子", "begin_time": 1500, "end_time": 1750},
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            svc = CosyVoiceAlignedTTSService(cache_dir=Path(tmpdir), dashscope_api_key="mock-key")
            gw = PopbookGatewayService()
            gw.aligned_tts_service = svc

            async def fake_ws(model: str, voice: str, cleaned: str):
                return pcm, fake_words

            with mock.patch.object(svc, "_call_cosyvoice_ws", side_effect=fake_ws):
                body = json.dumps(
                    {
                        "text": "一共5只兔子",
                        "voice": "xiaohe",
                        "cues": [{"id": "five_rabbits", "phrase": "5只兔子"}],
                    }
                ).encode("utf-8")
                code, hdrs, raw = gw.dispatch_raw("POST", "/api/v1/tts/aligned", body)
                self.assertEqual(code, 200)
                data = json.loads(raw.decode("utf-8"))
                self.assertEqual(data["precision"], "word")
                self.assertEqual(data["spokenText"], "一共五只兔子")
                self.assertEqual(data["resolvedCues"][0]["text"], "五只兔子")
                self.assertTrue(isinstance(data.get("transforms"), list) and len(data["transforms"]) == 1)
                audio_url = data["audioUrl"]

                # Fetch actual RIFF WAV bytes via aligned-audio route
                a_code, a_hdrs, wav_bytes = gw.dispatch_raw("GET", audio_url)
                self.assertEqual(a_code, 200)
                self.assertEqual(a_hdrs["Content-Type"], "audio/wav")
                self.assertEqual(wav_bytes[:4], b"RIFF")
                self.assertEqual(wav_bytes, wrap_pcm16_mono_to_wav(pcm, 24000))

    def test_05_configurable_chunk_policy_and_clause_splitting(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            policy = AlignmentChunkPolicy(default_max_chars=85, voice_max_chars={"longanyang": 32})
            svc = CosyVoiceAlignedTTSService(
                cache_dir=Path(tmpdir), dashscope_api_key="mock-key", chunk_policy=policy
            )
            self.assertEqual(svc.chunk_policy.default_max_chars, 85)
            self.assertEqual(svc.chunk_policy.max_chars_for_voice("longanhuan"), 85)
            self.assertEqual(svc.chunk_policy.max_chars_for_voice("longanyang"), 32)

            long_text = (
                "我们先让每只动物都抬起两条腿，这时候地上少掉了十六条腿，"
                "剩下的十条腿全都是小兔子的后腿，所以兔子一共有五只。"
            )
            chunks_default = svc._split_for_safe_alignment(long_text, voice="longanhuan")
            self.assertEqual(len(chunks_default), 1)

            chunks_strict = svc._split_for_safe_alignment(long_text, voice="longanyang")
            self.assertGreaterEqual(len(chunks_strict), 2)
            self.assertTrue(all(len(c) <= 32 for c in chunks_strict))
            self.assertEqual("".join(chunks_strict), long_text)

    def test_06_v31_adapter_cross_shard_trim_invariance_math_spoken_and_repeated_words(self) -> None:
        raw_marked = (
            '左边有<cue id="c_left">2只鸡</cue>，右边也有<cue id="c_right">2只鸡</cue>。<cue id="c_mid"/>'
            '每只抬起两条腿，共<cue id="c_eq">4×2=8</cue>条腿。'
        )
        marked = normalize_marked_spoken_math(raw_marked)
        # Expected clean_text: "左边有两只鸡，右边也有两只鸡。每只抬起两条腿，共四乘二等于八条腿。"
        # With max_chunk_chars=20 -> splits into 2 shards at "。":
        # shard 0: "左边有两只鸡，右边也有两只鸡。" (15 chars)
        # shard 1: "每只抬起两条腿，共四乘二等于八条腿。" (18 chars)
        shard0_pcm = _make_pcm16_sine(
            24000,
            total_ms=2600,
            active_start_ms=300,
            active_end_ms=2150,
            markers_ms_amp=[(650, 29000), (1550, 30000)],
        )
        shard1_pcm = _make_pcm16_sine(
            24000,
            total_ms=2800,
            active_start_ms=250,
            active_end_ms=2300,
            markers_ms_amp=[(1150, 31000)],
        )

        # Deliberately omit punctuation "，" / "。" from provider words to test punctuation-resilient anchoring!
        def _words_for(chunk: str) -> Tuple[bytes, List[Dict[str, Any]]]:
            if chunk.startswith("左边"):
                words = [
                    {"text": "左", "begin_time": 300, "end_time": 420},
                    {"text": "边", "begin_time": 420, "end_time": 530},
                    {"text": "有", "begin_time": 530, "end_time": 650},
                    {"text": "两", "begin_time": 650, "end_time": 800},
                    {"text": "只", "begin_time": 800, "end_time": 950},
                    {"text": "鸡", "begin_time": 950, "end_time": 1120},
                    {"text": "右", "begin_time": 1200, "end_time": 1320},
                    {"text": "边", "begin_time": 1320, "end_time": 1430},
                    {"text": "也", "begin_time": 1430, "end_time": 1500},
                    {"text": "有", "begin_time": 1500, "end_time": 1550},
                    {"text": "两", "begin_time": 1550, "end_time": 1700},
                    {"text": "只", "begin_time": 1700, "end_time": 1860},
                    {"text": "鸡", "begin_time": 1860, "end_time": 2100},
                ]
                return shard0_pcm, words
            words = [
                {"text": "每", "begin_time": 250, "end_time": 360},
                {"text": "只", "begin_time": 360, "end_time": 470},
                {"text": "抬", "begin_time": 470, "end_time": 590},
                {"text": "起", "begin_time": 590, "end_time": 710},
                {"text": "两", "begin_time": 710, "end_time": 830},
                {"text": "条", "begin_time": 830, "end_time": 950},
                {"text": "腿", "begin_time": 950, "end_time": 1060},
                {"text": "共", "begin_time": 1060, "end_time": 1150},
                {"text": "四", "begin_time": 1150, "end_time": 1300},
                {"text": "乘", "begin_time": 1300, "end_time": 1450},
                {"text": "二", "begin_time": 1450, "end_time": 1600},
                {"text": "等", "begin_time": 1600, "end_time": 1750},
                {"text": "于", "begin_time": 1750, "end_time": 1900},
                {"text": "八", "begin_time": 1900, "end_time": 2060},
                {"text": "条", "begin_time": 2060, "end_time": 2180},
                {"text": "腿", "begin_time": 2180, "end_time": 2290},
            ]
            return shard1_pcm, words

        async def fake_shard_synth(model: str, voice: str, chunk: str):
            return _words_for(chunk)

        with tempfile.TemporaryDirectory() as tmpdir:
            svc = CosyVoiceAlignedTTSService(cache_dir=Path(tmpdir), dashscope_api_key="mock-key")
            adapter = TTSProviderAdapter(service=svc, shard_synth_fn=fake_shard_synth)
            out = adapter.synthesize_v31(
                marked_spoken_text=marked,
                display_subtitles="左边 $2$ 只鸡，右边 $2$ 只鸡，共 $4 \\times 2 = 8$ 条腿。",
                voice="xiaohe",
                inter_shard_pause_ms=150.0,
                pause_after_ms=100.0,
                max_chunk_chars=20,
            )

            self.assertEqual(len(out.shards), 2)
            aa = out.aligned_audio
            self.assertEqual(aa["sampleRate"], 24000)
            self.assertEqual(len(aa["transforms"]), 2)
            cue_map = {c["cueId"]: c for c in aa["cues"]}
            self.assertLess(cue_map["c_left"]["startMs"], cue_map["c_right"]["startMs"])
            self.assertLess(cue_map["c_right"]["endMs"], cue_map["c_eq"]["startMs"])
            self.assertEqual(cue_map["c_mid"]["startMs"], cue_map["c_mid"]["endMs"])

            # Verify acoustic sample invariance: the exact marker sample in raw PCM lands at `cue.startMs` in output WAV!
            pcm_payload = out.wav_bytes[44:]
            num_samples = len(pcm_payload) // 2
            samples = struct.unpack(f"<{num_samples}h", pcm_payload)
            idx_left = int(round(cue_map["c_left"]["startMs"] * 24000 / 1000.0))
            idx_right = int(round(cue_map["c_right"]["startMs"] * 24000 / 1000.0))
            idx_eq = int(round(cue_map["c_eq"]["startMs"] * 24000 / 1000.0))
            self.assertEqual(samples[idx_left], 29000)
            self.assertEqual(samples[idx_right], 30000)
            self.assertEqual(samples[idx_eq], 31000)

    def test_07_timeout_trailing_drop_cancel_and_v31_http_route_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            svc = CosyVoiceAlignedTTSService(cache_dir=Path(tmpdir), dashscope_api_key="mock-key", ws_timeout_sec=0.05)
            gw = PopbookGatewayService()
            gw.aligned_tts_service = svc

            # 1) Unnormalized math symbol blocked BEFORE calling TTS WS
            ws_called = 0

            async def counting_ws(model: str, voice: str, chunk: str):
                nonlocal ws_called
                ws_called += 1
                await asyncio.sleep(0.2)
                return b"", []

            with mock.patch.object(svc, "_call_cosyvoice_ws", side_effect=counting_ws):
                bad_body = json.dumps(
                    {
                        "runtimeClock": "v31",
                        "markedSpokenText": '每只抬起<cue id="a">2条腿</cue>',
                        "displaySubtitles": "每只抬起 $2$ 条腿",
                    }
                ).encode("utf-8")
                code, _, raw = gw.dispatch_raw("POST", "/api/v1/tts/aligned", bad_body)
                self.assertEqual(code, 422)
                err = json.loads(raw.decode("utf-8"))
                self.assertEqual(err["errorCode"], UNNORMALIZED_MATH_SYMBOL)
                self.assertEqual(ws_called, 0)

                # 2) Invalid <cue> tag returns 422 CUE_TAG_INVALID without touching WS
                bad_tag_body = json.dumps(
                    {"runtimeClock": "v31", "markedSpokenText": '<cue id="a">没闭合'}
                ).encode("utf-8")
                code_tag, _, raw_tag = gw.dispatch_raw("POST", "/api/v1/tts/aligned", bad_tag_body)
                self.assertEqual(code_tag, 422)
                self.assertEqual(json.loads(raw_tag.decode("utf-8"))["errorCode"], CUE_TAG_INVALID)
                self.assertEqual(ws_called, 0)

                # 3) TTS timeout returns 504 ALIGNMENT_DEGENERATE (never guesses timestamps!)
                ok_body = json.dumps(
                    {
                        "runtimeClock": "v31",
                        "markedSpokenText": '每只抬起<cue id="a">两条腿</cue>',
                        "displaySubtitles": "每只抬起 $2$ 条腿",
                    }
                ).encode("utf-8")
                code_to, _, raw_to = gw.dispatch_raw("POST", "/api/v1/tts/aligned", ok_body)
                self.assertEqual(code_to, 504)
                err_to = json.loads(raw_to.decode("utf-8"))
                self.assertEqual(err_to["errorCode"], ALIGNMENT_DEGENERATE)
                self.assertEqual(err_to["reason"], "tts_timeout")

            # 4) Dropped trailing character (L-002) returns 502 ALIGNMENT_DEGENERATE
            pcm = _make_pcm16_sine(24000, total_ms=1500, active_start_ms=100, active_end_ms=1200)

            async def dropped_tail_ws(model: str, voice: str, chunk: str):
                return pcm, [
                    {"text": "两", "begin_time": 100, "end_time": 400},
                    {"text": "条", "begin_time": 400, "end_time": 750},
                    # "腿" dropped by CTC collapse!
                ]

            with mock.patch.object(svc, "_call_cosyvoice_ws", side_effect=dropped_tail_ws):
                drop_body = json.dumps(
                    {"runtimeClock": "v31", "markedSpokenText": '<cue id="a">两条腿</cue>'}
                ).encode("utf-8")
                code_drop, _, raw_drop = gw.dispatch_raw("POST", "/api/v1/tts/aligned", drop_body)
                self.assertEqual(code_drop, 502)
                err_drop = json.loads(raw_drop.decode("utf-8"))
                self.assertEqual(err_drop["errorCode"], ALIGNMENT_DEGENERATE)
                self.assertEqual(err_drop["reason"], "trailing_char_dropped")

            # 5) Distinguishable caller cancellation (F-10: TTS_CANCELED != ALIGNMENT_DEGENERATE)
            cancel_ev = threading.Event()
            cancel_ev.set()
            adapter = TTSProviderAdapter(service=svc)
            with self.assertRaises(TTSCanceledError) as c_ctx:
                adapter.synthesize_v31('每只抬起<cue id="a">两条腿</cue>', cancel_event=cancel_ev)
            self.assertEqual(c_ctx.exception.code, TTS_CANCELED)

    def test_07b_short_shards_merge_and_alignment_failure_retries_twice(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            svc = CosyVoiceAlignedTTSService(cache_dir=Path(tmpdir), dashscope_api_key="mock-key")
            chunks = svc._split_for_safe_alignment("先观察数量关系，再检查。好。", max_chars=20)
            self.assertEqual("".join(chunks), "先观察数量关系，再检查。好。")
            self.assertTrue(all(svc._visible_char_count(chunk) >= 4 for chunk in chunks))
            edge_chunks = svc._split_for_safe_alignment("观" * 85 + "好。", max_chars=85)
            self.assertEqual("".join(edge_chunks), "观" * 85 + "好。")
            self.assertTrue(all(len(chunk) <= 85 for chunk in edge_chunks))
            self.assertTrue(all(svc._visible_char_count(chunk) >= 4 for chunk in edge_chunks))

            pcm = _make_pcm16_sine(24000, total_ms=1200, active_start_ms=100, active_end_ms=1000)
            calls = 0

            async def flaky_alignment(model: str, voice: str, chunk: str):
                nonlocal calls
                calls += 1
                if calls == 1:
                    return pcm, [
                        {"text": "两", "begin_time": 100, "end_time": 110},
                        {"text": "条", "begin_time": 110, "end_time": 210},
                        {"text": "腿", "begin_time": 210, "end_time": 310},
                    ]
                return pcm, [
                    {"text": "两", "begin_time": 100, "end_time": 350},
                    {"text": "条", "begin_time": 350, "end_time": 650},
                    {"text": "腿", "begin_time": 650, "end_time": 950},
                ]

            adapter = TTSProviderAdapter(service=svc, shard_synth_fn=flaky_alignment)
            out = adapter.synthesize_v31('<cue id="a">两条腿</cue>')
            self.assertEqual(calls, 2)
            self.assertEqual(out.aligned_audio["precision"], "word")

            timeout_calls = 0

            async def flaky_timeout(model: str, voice: str, chunk: str):
                nonlocal timeout_calls
                timeout_calls += 1
                if timeout_calls == 1:
                    raise TimeoutError("temporary")
                return pcm, [
                    {"text": "两", "begin_time": 100, "end_time": 350},
                    {"text": "条", "begin_time": 350, "end_time": 650},
                    {"text": "腿", "begin_time": 650, "end_time": 950},
                ]

            adapter = TTSProviderAdapter(service=svc, shard_synth_fn=flaky_timeout)
            adapter.synthesize_v31('<cue id="b">两条腿</cue>')
            self.assertEqual(timeout_calls, 2)

    def test_08_transform_table_immutability_and_extended_pauses(self) -> None:
        table = AudioTimeTransformTable.build(
            [
                TransformShardInput("s0", raw_duration_ms=1000.0, keep_start_ms=100.0, keep_end_ms=900.0, pause_after_ms=50.0),
                TransformShardInput("s1", raw_duration_ms=1200.0, keep_start_ms=0.0, keep_end_ms=1000.0, pause_after_ms=0.0),
            ]
        )
        with self.assertRaises(AttributeError):
            table.total_duration_ms = 0.0  # type: ignore[misc]
        self.assertEqual(table.global_raw_to_output(1000.0), 850.0)
        ext = table.with_extended_pauses({0: 250.0})
        self.assertEqual(ext.shards[0].pause_after_ms, 300.0)
        self.assertEqual(ext.shards[1].concat_offset_ms, 1100.0)
        self.assertEqual(ext.output_to_local(950.0), {"shardIndex": 0, "localRawMs": 900.0, "inPause": True})

    def test_09_v31_aligned_audio_passes_btp_trusted_bundle_validator(self) -> None:
        fixture_path = Path(__file__).resolve().parent.parent / "contracts" / "btp_v3_1" / "fixtures" / "valid_tier1.json"
        bundle = json.loads(fixture_path.read_text(encoding="utf-8"))["input"]
        marked = bundle["avScript"]["segments"][0]["markedSpokenText"]
        subs = bundle["avScript"]["segments"][0]["displaySubtitles"]
        pcm = _make_pcm16_sine(24000, total_ms=1400, active_start_ms=100, active_end_ms=1200)
        words = [
            {"text": "前", "begin_time": 100, "end_time": 180},
            {"text": "面", "begin_time": 180, "end_time": 260},
            {"text": "有", "begin_time": 260, "end_time": 340},
            {"text": "四", "begin_time": 340, "end_time": 470},
            {"text": "人", "begin_time": 470, "end_time": 600},
            {"text": "，", "begin_time": 600, "end_time": 660},
            {"text": "后", "begin_time": 660, "end_time": 750},
            {"text": "面", "begin_time": 750, "end_time": 840},
            {"text": "有", "begin_time": 840, "end_time": 920},
            {"text": "五", "begin_time": 920, "end_time": 1050},
            {"text": "人", "begin_time": 1050, "end_time": 1180},
            {"text": "。", "begin_time": 1180, "end_time": 1220},
        ]

        async def fake_ws(model: str, voice: str, chunk: str):
            return pcm, words

        with tempfile.TemporaryDirectory() as tmpdir:
            svc = CosyVoiceAlignedTTSService(cache_dir=Path(tmpdir), dashscope_api_key="mock-key")
            adapter = TTSProviderAdapter(service=svc, shard_synth_fn=fake_ws)
            out = adapter.synthesize_v31(marked_spoken_text=marked, display_subtitles=subs, voice="xiaohe")
            bundle["alignedAudio"] = out.aligned_audio
            bundle["compiledTimeline"]["durationMs"] = out.aligned_audio["durationMs"]
            bundle["compiledTimeline"]["subtitles"][0]["endMs"] = out.aligned_audio["durationMs"]
            bundle["gateResults"][0]["timeRangeMs"]["endMs"] = out.aligned_audio["durationMs"]
            bundle["approvedArtifact"]["audioHash"] = out.aligned_audio["audioHash"]
            res = validate_trusted_btp_bundle(bundle, verify_signature=lambda _b: True, now_ms=1000)
            self.assertEqual(res, {"valid": True})

    def test_10_six_thread_concurrent_v31_requests_enforce_shared_semaphore_le_2(self) -> None:
        pcm = _make_pcm16_sine(24000, total_ms=900, active_start_ms=80, active_end_ms=760)
        cn_nums = ["一", "二", "三", "四", "五", "六"]
        counter_lock = threading.Lock()
        active_ws = 0
        peak_active_ws = 0
        total_ws_calls = 0

        with tempfile.TemporaryDirectory() as tmpdir:
            svc = CosyVoiceAlignedTTSService(cache_dir=Path(tmpdir), dashscope_api_key="mock-key")
            gw = PopbookGatewayService()
            gw.aligned_tts_service = svc

            async def slow_ws(model: str, voice: str, chunk: str):
                nonlocal active_ws, peak_active_ws, total_ws_calls
                with counter_lock:
                    active_ws += 1
                    total_ws_calls += 1
                    if active_ws > peak_active_ws:
                        peak_active_ws = active_ws
                try:
                    await asyncio.sleep(0.06)
                    ch = chunk[0]
                    return pcm, [
                        {"text": ch, "begin_time": 100, "end_time": 380},
                        {"text": "只", "begin_time": 380, "end_time": 700},
                    ]
                finally:
                    with counter_lock:
                        active_ws -= 1

            barrier = threading.Barrier(6)
            results: List[Tuple[int, Dict[str, Any]]] = []
            res_lock = threading.Lock()

            def _worker(idx: int) -> None:
                ch = cn_nums[idx]
                barrier.wait(timeout=5.0)
                code, resp = gw.handle_tts_aligned(
                    {
                        "runtimeClock": "v31",
                        "markedSpokenText": f'<cue id="c_{idx}">{ch}只</cue>',
                    }
                )
                with res_lock:
                    results.append((code, resp))

            with mock.patch.object(svc, "_call_cosyvoice_ws", side_effect=slow_ws):
                threads = [threading.Thread(target=_worker, args=(i,)) for i in range(6)]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join(timeout=10.0)

            self.assertEqual(len(results), 6)
            self.assertTrue(all(code == 200 and r.get("status") == "OK" for code, r in results))
            self.assertEqual(total_ws_calls, 6)
            self.assertGreaterEqual(peak_active_ws, 1)
            self.assertLessEqual(peak_active_ws, 2)
            self.assertIs(gw.aligned_tts_adapter.service, svc)
            self.assertIs(gw.aligned_tts_adapter._sem, svc._sem)

    def test_11_malformed_numeric_and_type_params_return_400_invalid_request_never_500(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            svc = CosyVoiceAlignedTTSService(cache_dir=Path(tmpdir), dashscope_api_key="mock-key")
            gw = PopbookGatewayService()
            gw.aligned_tts_service = svc

            base = {"runtimeClock": "v31", "markedSpokenText": '<cue id="c_ok">两条腿</cue>'}
            bad_mutations: List[Dict[str, Any]] = [
                {**base, "pauseAfterMs": "not-a-float"},
                {**base, "pauseAfterMs": -5},
                {**base, "pauseAfterMs": True},
                {**base, "pauseAfterMs": [10]},
                {**base, "interShardPauseMs": "not-a-float"},
                {**base, "interShardPauseMs": -1.5},
                {**base, "maxChunkChars": "not-an-int"},
                {**base, "maxChars": "not-an-int"},
                {**base, "maxChunkChars": 0},
                {**base, "maxChunkChars": -20},
                {**base, "maxChunkChars": 32.5},
                {**base, "maxChunkChars": True},
                {**base, "voice": 12345},
            ]
            for payload in bad_mutations:
                with self.subTest(payload=payload):
                    code, _, raw = gw.dispatch_raw(
                        "POST", "/api/v1/tts/aligned", json.dumps(payload).encode("utf-8")
                    )
                    self.assertEqual(code, 400)
                    body = json.loads(raw.decode("utf-8"))
                    self.assertEqual(body["status"], "ERROR")
                    self.assertEqual(body["errorCode"], "INVALID_REQUEST")

            # Also test Python-level NaN / Infinity directly via handle_tts_aligned (never uncaught)
            for non_finite in (float("nan"), float("inf"), float("-inf")):
                code_nf, body_nf = gw.handle_tts_aligned({**base, "pauseAfterMs": non_finite})
                self.assertEqual(code_nf, 400)
                self.assertEqual(body_nf["errorCode"], "INVALID_REQUEST")

    def test_12_v31_disk_cache_hit_and_subtitle_gate_on_cached_spoken_text(self) -> None:
        pcm = _make_pcm16_sine(24000, total_ms=1100, active_start_ms=90, active_end_ms=920)
        words = [
            {"text": "两", "begin_time": 100, "end_time": 360},
            {"text": "条", "begin_time": 360, "end_time": 620},
            {"text": "腿", "begin_time": 620, "end_time": 880},
        ]
        ws_calls = 0

        async def counting_ws(model: str, voice: str, chunk: str):
            nonlocal ws_calls
            ws_calls += 1
            return pcm, words

        with tempfile.TemporaryDirectory() as tmpdir:
            svc = CosyVoiceAlignedTTSService(cache_dir=Path(tmpdir), dashscope_api_key="mock-key")
            gw = PopbookGatewayService()
            gw.aligned_tts_service = svc

            req = {
                "runtimeClock": "v31",
                "markedSpokenText": '<cue id="c_legs">两条腿</cue>',
                "displaySubtitles": "每只抬起 $2$ 条腿",
            }
            with mock.patch.object(svc, "_call_cosyvoice_ws", side_effect=counting_ws):
                c1, r1 = gw.handle_tts_aligned(req)
                self.assertEqual(c1, 200)
                self.assertFalse(r1["cacheHit"])
                self.assertEqual(ws_calls, 1)

                c2, r2 = gw.handle_tts_aligned(req)
                self.assertEqual(c2, 200)
                self.assertTrue(r2["cacheHit"])
                self.assertEqual(ws_calls, 1)
                self.assertEqual(r1["alignedAudio"], r2["alignedAudio"])

                # Fresh adapter instance over the same disk cache directory also hits disk cache
                fresh_adapter = TTSProviderAdapter(service=svc)
                out3 = fresh_adapter.synthesize_v31(
                    marked_spoken_text=req["markedSpokenText"],
                    display_subtitles=req["displaySubtitles"],
                )
                self.assertTrue(out3.cache_hit)
                self.assertEqual(ws_calls, 1)

                # Broken displaySubtitles must STILL be rejected before returning cached audio
                c_bad, r_bad = gw.handle_tts_aligned(
                    {**req, "displaySubtitles": "未闭合公式 $2 条腿"}
                )
                self.assertEqual(c_bad, 422)
                self.assertEqual(r_bad["errorCode"], "DISPLAY_SUBTITLES_INVALID")
                self.assertEqual(ws_calls, 1)

    def test_13_cold_start_gateway_six_thread_concurrent_requests_single_init_and_peak_le_2(self) -> None:
        pcm = _make_pcm16_sine(24000, total_ms=900, active_start_ms=80, active_end_ms=760)
        cn_nums = ["一", "二", "三", "四", "五", "六"]
        counter_lock = threading.Lock()
        service_init_count = 0
        active_ws = 0
        peak_active_ws = 0
        real_cls = CosyVoiceAlignedTTSService

        with tempfile.TemporaryDirectory() as tmpdir:
            async def slow_ws(model: str, voice: str, chunk: str):
                nonlocal active_ws, peak_active_ws
                with counter_lock:
                    active_ws += 1
                    if active_ws > peak_active_ws:
                        peak_active_ws = active_ws
                try:
                    await asyncio.sleep(0.06)
                    ch = chunk[0]
                    return pcm, [
                        {"text": ch, "begin_time": 100, "end_time": 380},
                        {"text": "只", "begin_time": 380, "end_time": 700},
                    ]
                finally:
                    with counter_lock:
                        active_ws -= 1

            def tracked_factory(*args: Any, **kwargs: Any) -> CosyVoiceAlignedTTSService:
                nonlocal service_init_count
                with counter_lock:
                    service_init_count += 1
                inst = real_cls(cache_dir=Path(tmpdir), dashscope_api_key="mock-key")
                inst._call_cosyvoice_ws = slow_ws  # type: ignore[method-assign]
                return inst

            # Brand-new cold-start gateway WITHOUT pre-assigning gw.aligned_tts_service
            gw = PopbookGatewayService()
            self.assertIsNone(getattr(gw, "aligned_tts_service", None))

            barrier = threading.Barrier(6)
            results: List[Tuple[int, Dict[str, Any]]] = []
            res_lock = threading.Lock()

            def _cold_worker(idx: int) -> None:
                ch = cn_nums[idx]
                barrier.wait(timeout=5.0)
                code, resp = gw.handle_tts_aligned(
                    {
                        "runtimeClock": "v31",
                        "markedSpokenText": f'<cue id="cold_{idx}">{ch}只</cue>',
                    }
                )
                with res_lock:
                    results.append((code, resp))

            with mock.patch("server.cosyvoice_aligned_tts.CosyVoiceAlignedTTSService", side_effect=tracked_factory):
                threads = [threading.Thread(target=_cold_worker, args=(i,)) for i in range(6)]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join(timeout=10.0)

            self.assertEqual(len(results), 6)
            self.assertTrue(all(code == 200 and r.get("status") == "OK" for code, r in results))
            # Cold-start double-checked lock MUST instantiate CosyVoiceAlignedTTSService strictly ONCE!
            self.assertEqual(service_init_count, 1)
            self.assertGreaterEqual(peak_active_ws, 1)
            self.assertLessEqual(peak_active_ws, 2)


if __name__ == "__main__":
    unittest.main()
