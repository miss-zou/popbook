import json
import math
import struct
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from server.api import PopbookGatewayService
from server.cosyvoice_aligned_tts import (
    CosyVoiceAlignedTTSService,
    compute_pcm16_acoustic_bounds_ms,
    expand_phrase_spoken_candidates,
    normalize_provider_words_to_tokens,
    resolve_cue_phrase_in_tokens,
    wrap_pcm16_mono_to_wav,
)


def _make_pcm16_sine(sample_rate: int, total_ms: int, active_start_ms: int, active_end_ms: int) -> bytes:
    n = int(sample_rate * total_ms / 1000)
    a0 = int(sample_rate * active_start_ms / 1000)
    a1 = int(sample_rate * active_end_ms / 1000)
    samples = []
    for i in range(n):
        if a0 <= i < a1:
            samples.append(int(math.sin(2 * math.pi * 440 * i / sample_rate) * 12000))
        else:
            samples.append(0)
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

    def test_02_degenerate_10ms_burst_warning_detection(self) -> None:
        raw_words = [
            {"text": "抬", "begin_time": 1000, "end_time": 1010},
            {"text": "起", "begin_time": 1010, "end_time": 1020},
            {"text": "两", "begin_time": 1020, "end_time": 1030},
            {"text": "条", "begin_time": 1030, "end_time": 1040},
        ]
        _, _, _, _, warns = normalize_provider_words_to_tokens(raw_words, 2000.0, 900.0, 1200.0)
        self.assertTrue(any("degenerate <=15ms" in w for w in warns))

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

    def test_04_gateway_aligned_tts_and_wav_audio_route(self) -> None:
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
                audio_url = data["audioUrl"]

                # Fetch actual RIFF WAV bytes via aligned-audio route
                a_code, a_hdrs, wav_bytes = gw.dispatch_raw("GET", audio_url)
                self.assertEqual(a_code, 200)
                self.assertEqual(a_hdrs["Content-Type"], "audio/wav")
                self.assertEqual(wav_bytes[:4], b"RIFF")
                self.assertEqual(wav_bytes, wrap_pcm16_mono_to_wav(pcm, 24000))


if __name__ == "__main__":
    unittest.main()
