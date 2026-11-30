"""
Popbook Production Neural TTS Sanitization, Synthesis & Multi-Layer Cache Service (Plan A).

Capabilities:
1. Isomorphic Chinese Math Speech Sanitizer (`to_spoken_text_py`):
   - Eliminates written symbols (`【】`, `「」`, `｜`, `⇔`, `⇒`, `→`, `70m/分`, `80x - 60x = 840`,
     `300 ÷ (60 + 40) = 3`, `90°`, `100%`, `1～6`, `①②③`, etc.) and converts them into
     natural elementary-math teacher spoken Mandarin.
2. Neural TTS Synthesis & Disk/Memory LRU Cache (`SynthesizeTTSService`):
   - Primary neural engine: Microsoft `edge-tts` (`zh-CN-XiaoxiaoNeural` / `zh-CN-YunxiNeural`)
     via native async streaming (`edge_tts.Communicate`) with CLI binary fallback.
   - Disk cache in `.tts_cache/` (atomic temp-file + `os.replace` writes + LRU eviction)
     paired with hot in-memory LRU cache (`< 5ms` cache hit latency, zero duplicate synthesis).
   - Pluggable extension hooks for Aliyun Bailian CosyVoice & Volcengine Doubao TTS,
     plus deterministic spec-compliant MPEG-1 Layer 3 (`audio/mpeg`) offline stub mode.
"""

from __future__ import annotations

import asyncio
import base64
import collections
import concurrent.futures
import dataclasses
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, OrderedDict, Tuple, Union

# ============================================================================
# 0. Safe Zero-Dependency `.env` Loader (Never Echoes Secrets)
# ============================================================================


def _load_dotenv_if_present(dotenv_path: Optional[Union[str, Path]] = None) -> Dict[str, str]:
    target = Path(dotenv_path) if dotenv_path is not None else (Path(__file__).resolve().parent.parent / ".env")
    loaded: Dict[str, str] = {}
    if not target.is_file():
        return loaded
    try:
        raw_content = target.read_text(encoding="utf-8")
    except OSError:
        return loaded

    for raw_line in raw_content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        if "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if not key:
            continue
        m_quoted = re.fullmatch(r"(['\"])(.*?)\1(?:\s+#.*)?", val)
        if m_quoted:
            val = m_quoted.group(2)
        elif " #" in val:
            val = val.split(" #", 1)[0].strip()

        loaded[key] = val
        if not os.environ.get(key):
            os.environ[key] = val
    return loaded


_load_dotenv_if_present()


# ============================================================================
# 1. Voice Presets, Volcengine Seed-TTS 2.0 Warm Personas & Rate Normalization
# ============================================================================

VOICE_PRESETS: Dict[str, str] = {
    "xiaohe": "zh-CN-XiaoxiaoNeural",
    "zh_female_xiaohe_uranus_bigtts": "zh-CN-XiaoxiaoNeural",
    "longxiaoxia_v3": "zh-CN-XiaoxiaoNeural",
    "xiaoyi": "zh-CN-XiaoyiNeural",
    "zh-cn-xiaoyineural": "zh-CN-XiaoyiNeural",
    "xiaoxiao": "zh-CN-XiaoxiaoNeural",
    "vivi": "zh-CN-XiaoxiaoNeural",
    "zh_female_vv_uranus_bigtts": "zh-CN-XiaoxiaoNeural",
    "longxiaochun_v3": "zh-CN-XiaoxiaoNeural",
    "female": "zh-CN-XiaoxiaoNeural",
    "zh-cn-xiaoxiaoneural": "zh-CN-XiaoxiaoNeural",
    "yunxi": "zh-CN-YunxiNeural",
    "yichen": "zh-CN-YunxiNeural",
    "zh_male_ruyayichen_uranus_bigtts": "zh-CN-YunxiNeural",
    "longanyang": "zh-CN-YunxiNeural",
    "male": "zh-CN-YunxiNeural",
    "zh-cn-yunxineural": "zh-CN-YunxiNeural",
    "yunjian": "zh-CN-YunjianNeural",
    "zh-cn-yunjianneural": "zh-CN-YunjianNeural",
}

QWEN3_TTS_DEFAULT_MODEL: str = "qwen3-tts-flash"
QWEN3_TTS_DEFAULT_ENDPOINT: str = (
    "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"
)
QWEN3_TTS_PERSONAS: Dict[str, str] = {
    "xiaohe": "Cherry",
    "xiaoyi": "Cherry",
    "zh-cn-xiaoyineural": "Cherry",
    "zh_female_xiaohe_uranus_bigtts": "Cherry",
    "longxiaoxia_v3": "Cherry",
    "cherry": "Cherry",
    "xiaoxiao": "Serena",
    "vivi": "Serena",
    "female": "Serena",
    "zh-cn-xiaoxiaoneural": "Serena",
    "zh_female_vv_uranus_bigtts": "Serena",
    "longxiaochun_v3": "Serena",
    "serena": "Serena",
    "yunxi": "Ethan",
    "yichen": "Ethan",
    "male": "Ethan",
    "yunjian": "Ethan",
    "zh-cn-yunxineural": "Ethan",
    "zh-cn-yunjianneural": "Ethan",
    "zh_male_ruyayichen_uranus_bigtts": "Ethan",
    "longanyang": "Ethan",
    "ethan": "Ethan",
}

COSYVOICE_V3_DEFAULT_MODEL: str = "cosyvoice-v3-flash"
COSYVOICE_V3_DEFAULT_ENDPOINT: str = "https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer"

COSYVOICE_V3_PERSONAS: Dict[str, str] = {
    "xiaohe": "longxiaoxia_v3",
    "xiaoyi": "longxiaoxia_v3",
    "zh-cn-xiaoyineural": "longxiaoxia_v3",
    "zh_female_xiaohe_uranus_bigtts": "longxiaoxia_v3",
    "longxiaoxia_v3": "longxiaoxia_v3",
    "xiaoxiao": "longxiaochun_v3",
    "vivi": "longxiaochun_v3",
    "female": "longxiaochun_v3",
    "zh-cn-xiaoxiaoneural": "longxiaochun_v3",
    "zh_female_vv_uranus_bigtts": "longxiaochun_v3",
    "longxiaochun_v3": "longxiaochun_v3",
    "yunxi": "longanyang",
    "yichen": "longanyang",
    "male": "longanyang",
    "yunjian": "longanyang",
    "zh-cn-yunxineural": "longanyang",
    "zh-cn-yunjianneural": "longanyang",
    "zh_male_ruyayichen_uranus_bigtts": "longanyang",
    "longanyang": "longanyang",
}

SEED_TTS_2_ENDPOINT: str = "https://openspeech.bytedance.com/api/v3/tts/unidirectional"
SEED_TTS_2_DEFAULT_RESOURCE_ID: str = "seed-tts-2.0"

SEED_TTS_2_PERSONAS: Dict[str, Tuple[str, List[str]]] = {
    "xiaohe": (
        "zh_female_xiaohe_uranus_bigtts",
        ["请用温柔甜美、充满耐心和微笑鼓励的邻家大姐姐语气，像坐在小朋友身边讲绘本一样亲切自然、富有温度地讲解。"],
    ),
    "xiaoxiao": (
        "zh_female_vv_uranus_bigtts",
        ["请用生动灵动、抑扬顿挫、富有情绪感染力和亲和力的年轻女老师语气，引导小朋友一步步发现数学奥秘。"],
    ),
    "yunxi": (
        "zh_male_ruyayichen_uranus_bigtts",
        ["请用温润儒雅、沉稳耐心、循循善诱的阳光男老师语气，温和清晰地给小朋友讲解。"],
    ),
}

SEED_TTS_2_VOICE_ALIASES: Dict[str, str] = {
    "xiaohe": "xiaohe",
    "xiaoyi": "xiaohe",
    "zh-cn-xiaoyineural": "xiaohe",
    "zh_female_xiaohe_uranus_bigtts": "xiaohe",
    "longxiaoxia_v3": "xiaohe",
    "xiaoxiao": "xiaoxiao",
    "vivi": "xiaoxiao",
    "female": "xiaoxiao",
    "zh-cn-xiaoxiaoneural": "xiaoxiao",
    "zh_female_vv_uranus_bigtts": "xiaoxiao",
    "longxiaochun_v3": "xiaoxiao",
    "yunxi": "yunxi",
    "yichen": "yunxi",
    "male": "yunxi",
    "yunjian": "yunxi",
    "zh-cn-yunxineural": "yunxi",
    "zh-cn-yunjianneural": "yunxi",
    "zh_male_ruyayichen_uranus_bigtts": "yunxi",
    "longanyang": "yunxi",
}

COSYVOICE_MODEL_Voices: Dict[str, str] = {
    "zh-CN-XiaoxiaoNeural": "longxiaochun_v3",
    "zh-CN-YunxiNeural": "longanyang",
    "zh-CN-XiaoyiNeural": "longxiaoxia_v3",
    "zh-CN-YunjianNeural": "longanyang",
}

DOUBAO_TTS_VOICES: Dict[str, str] = {
    "zh-CN-XiaoxiaoNeural": "BV700_streaming",
    "zh-CN-YunxiNeural": "BV701_streaming",
    "zh-CN-XiaoyiNeural": "BV001_streaming",
    "zh-CN-YunjianNeural": "BV002_streaming",
}

DEFAULT_VOICE_ALIAS: str = "xiaohe"
MAX_TTS_TEXT_LENGTH: int = 2000

_CIRCLED_MAP: Dict[str, int] = {
    "①": 1,
    "②": 2,
    "③": 3,
    "④": 4,
    "⑤": 5,
    "⑥": 6,
    "⑦": 7,
    "⑧": 8,
    "⑨": 9,
    "⑩": 10,
    "⑪": 11,
    "⑫": 12,
}

_CN_ORDINAL: Dict[int, str] = {
    1: "第一",
    2: "第二",
    3: "第三",
    4: "第四",
    5: "第五",
    6: "第六",
    7: "第七",
    8: "第八",
    9: "第九",
    10: "第十",
    11: "第十一",
    12: "第十二",
}

_CIRCLED_CLASS = "[①②③④⑤⑥⑦⑧⑨⑩⑪⑫]"


def resolve_voice_id(voice: Optional[str] = None) -> str:
    """
    Resolves a short voice alias (`xiaohe`, `xiaoxiao`, `vivi`, `yunxi`) or full neural voice name
    to its canonical fallback Edge neural voice ID. Raises `ValueError` on unknown voice names.
    """
    raw = (voice or DEFAULT_VOICE_ALIAS).strip()
    if not raw:
        return VOICE_PRESETS[DEFAULT_VOICE_ALIAS]
    key = raw.lower()
    if key in VOICE_PRESETS:
        return VOICE_PRESETS[key]
    raise ValueError(
        f"Unsupported voice {voice!r}. Supported voices: xiaohe, xiaoxiao, vivi, yunxi "
        f"(zh-CN-XiaoyiNeural, zh-CN-XiaoxiaoNeural, zh-CN-YunxiNeural)"
    )


def detect_audio_content_type(audio_bytes: bytes) -> str:
    """Sniffs RIFF WAV vs MP3 payload so browsers & Web Audio decode every cached clip accurately."""
    if len(audio_bytes) >= 12 and audio_bytes[:4] == b"RIFF" and audio_bytes[8:12] == b"WAVE":
        return "audio/wav"
    return "audio/mpeg"


def polish_natural_chinese_tts_text(spoken_text: str) -> str:
    """
    Removes artificial ASCII spaces inserted around Chinese digits/math words (e.g. '露出的 8 个' -> '露出的8个',
    '8 乘 2 等于 16' -> '8乘2等于16') right before cloud TTS synthesis so Qwen3-TTS & CosyVoice speak with
    fluid, natural human prosody instead of inserting robotic micro-pauses around every number.
    """
    if not spoken_text:
        return ""
    s = spoken_text
    # Remove spaces between CJK characters and digits/punctuation without touching pure English word spacing
    s = re.sub(r"(?<=[\u4e00-\u9fa5])\s+(?=\d)", "", s)
    s = re.sub(r"(?<=\d)\s+(?=[\u4e00-\u9fa5])", "", s)
    s = re.sub(r"(?<=[\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])", "", s)
    s = re.sub(r"\s{2,}", " ", s)
    return s.strip()


def resolve_qwen3_tts_voice(voice: Optional[str] = None) -> str:
    """
    Resolves a short voice alias (`xiaohe`, `xiaoxiao`, `vivi`, `yunxi`) to its lifelike
    Aliyun Bailian Qwen3-TTS-Flash human teacher persona (`Cherry`, `Serena`, `Ethan`).
    """
    raw = (voice or DEFAULT_VOICE_ALIAS).strip()
    if not raw:
        return QWEN3_TTS_PERSONAS["xiaohe"]
    key = raw.lower()
    qwen_voice = QWEN3_TTS_PERSONAS.get(key)
    if qwen_voice is not None:
        return qwen_voice
    raise ValueError(
        f"Unsupported voice {voice!r}. Supported voices: xiaohe, xiaoxiao, vivi, yunxi"
    )


def resolve_cosyvoice_voice(voice: Optional[str] = None) -> str:
    """
    Resolves a short voice alias (`xiaohe`, `xiaoxiao`, `vivi`, `yunxi`) or neural voice name
    to its Aliyun Bailian CosyVoice v3 Flash warm teacher persona voice ID
    (`longxiaoxia_v3`, `longxiaochun_v3`, `longanyang`).
    """
    raw = (voice or DEFAULT_VOICE_ALIAS).strip()
    if not raw:
        return COSYVOICE_V3_PERSONAS["xiaohe"]
    key = raw.lower()
    cosy_voice = COSYVOICE_V3_PERSONAS.get(key)
    if cosy_voice is not None:
        return cosy_voice
    raise ValueError(
        f"Unsupported voice {voice!r}. Supported voices: xiaohe, xiaoxiao, vivi, yunxi"
    )


def resolve_seed_tts_persona(voice: Optional[str] = None) -> Tuple[str, List[str]]:
    """
    Resolves a short voice alias or neural voice name to its Volcengine Seed-TTS 2.0
    `(speaker_id, context_texts)` tuple. Raises `ValueError` on unknown voice names.
    """
    raw = (voice or DEFAULT_VOICE_ALIAS).strip()
    if not raw:
        return SEED_TTS_2_PERSONAS["xiaohe"]
    key = raw.lower()
    persona_key = SEED_TTS_2_VOICE_ALIASES.get(key)
    if persona_key is not None:
        return SEED_TTS_2_PERSONAS[persona_key]
    raise ValueError(
        f"Unsupported voice {voice!r}. Supported voices: xiaohe, xiaoxiao, vivi, yunxi"
    )


def compute_seed_speech_rate(norm_rate: str) -> int:
    """
    Maps normalized percentage rate (`+0%`, `-25%`, `+25%`) onto Volcengine Seed-TTS 2.0
    `speech_rate` integer in `[-50, 100]` with `-4` warm storytelling baseline.
    """
    offset = 0
    m = re.fullmatch(r"([+-]?\d{1,3})%", (norm_rate or "").strip())
    if m:
        offset = int(m.group(1))
    return max(-50, min(100, -4 + offset))


def normalize_tts_rate(rate_or_speed: Optional[Union[str, float, int]] = None) -> str:
    """
    Normalizes playback speed (`0.75`, `1`, `1.25`) or Edge-TTS rate string (`+0%`, `-15%`)
    into a valid signed percentage string (`+0%`, `-25%`, `+25%`).
    """
    if rate_or_speed is None:
        return "+0%"
    if isinstance(rate_or_speed, (int, float)):
        pct = int(round((float(rate_or_speed) - 1.0) * 100))
        pct = max(-50, min(100, pct))
        return f"+{pct}%" if pct >= 0 else f"{pct}%"

    s = str(rate_or_speed).strip()
    if not s:
        return "+0%"
    if re.fullmatch(r"[+-]\d{1,3}%", s):
        val = int(s[:-1])
        if -50 <= val <= 100:
            return f"+{val}%" if val >= 0 else f"{val}%"
        raise ValueError(f"TTS rate percentage out of range [-50%, +100%]: {rate_or_speed!r}")

    try:
        speed_val = float(s)
    except ValueError as exc:
        raise ValueError(f"Invalid TTS rate/speed value: {rate_or_speed!r}") from exc

    if not (0.5 <= speed_val <= 2.0):
        raise ValueError(f"TTS speed multiplier out of range [0.5, 2.0]: {rate_or_speed!r}")
    pct = int(round((speed_val - 1.0) * 100))
    return f"+{pct}%" if pct >= 0 else f"{pct}%"


# ============================================================================
# 2. Isomorphic Chinese Math Speech Sanitizer (`to_spoken_text_py`)
# ============================================================================

_TWO_CLASSIFIER_UNITS = (
    "条|只|个|本|次|步|块|张|份|片|层|排|辆|桶|盘|盒|箱|袋|双|对|人|名|位|队|组|圈|轮|趟|遍|"
    "段|截|根|支|枝|朵|棵|座|扇|面|颗|粒|枚|把|顶|件|套|间|栋|艘|架|匹|头|倍"
)

_TWO_TO_LIANG_RE = re.compile(
    rf"(?<![0-9.])(?<![0-9]、)(?<![0-9]、 )(?<!第)(?<!第 )(?<!等于)(?<!等于 )(?<!分之)(?<!分之 )(?<!余)(?<!余 )(?<!商)(?<!商 )(?<![0-9] 比 )(?<!选)(?<!选 )(?<!图)(?<!图 )(?<!目标 )2 ?({_TWO_CLASSIFIER_UNITS})"
)

_CJK_SPACE_LIANG_RE = re.compile(
    rf"(?<=[\u4e00-\u9fa5])(?<![加减乘除以于比余商]) 两(?=(?:{_TWO_CLASSIFIER_UNITS}))"
)

# Exact 1:1 Unicode codepoint parity with JS:
# /(?:\p{Extended_Pictographic}|\uFE0F|\u200D|[✅💡★☆□△◇🤔⏸🎬🧩📋🛡️✓✔✗⚪🔊🔇✨🎯🚩⬆️⬇️⬅️➡️⬆⬇⬅➡↑🎲📘🔍🧊↩️👆])+/gu
_DECORATIVE_ICON_RE = re.compile(
    r"[\u00A9\u00AE\u200D\u203C\u2049\u2122\u2139\u2191\u2194-\u2199\u21A9-\u21AA"
    r"\u231A-\u231B\u2328\u23CF\u23E9-\u23F3\u23F8-\u23FA\u24C2\u25A1\u25AA-\u25AB"
    r"\u25B3\u25B6\u25C0\u25C7\u25FB-\u25FE\u2600-\u2606\u260E\u2611\u2614-\u2615"
    r"\u2618\u261D\u2620\u2622-\u2623\u2626\u262A\u262E-\u262F\u2638-\u263A\u2640"
    r"\u2642\u2648-\u2653\u265F-\u2660\u2663\u2665-\u2666\u2668\u267B\u267E-\u267F"
    r"\u2692-\u2697\u2699\u269B-\u269C\u26A0-\u26A1\u26A7\u26AA-\u26AB\u26B0-\u26B1"
    r"\u26BD-\u26BE\u26C4-\u26C5\u26C8\u26CE-\u26CF\u26D1\u26D3-\u26D4\u26E9-\u26EA"
    r"\u26F0-\u26F5\u26F7-\u26FA\u26FD\u2702\u2705\u2708-\u270D\u270F\u2712-\u2714"
    r"\u2716-\u2717\u271D\u2721\u2728\u2733-\u2734\u2744\u2747\u274C\u274E\u2753-\u2755"
    r"\u2757\u2763-\u2764\u2795-\u2797\u27A1\u27B0\u27BF\u2934-\u2935\u2B05-\u2B07"
    r"\u2B1B-\u2B1C\u2B50\u2B55\u3030\u303D\u3297\u3299\uFE0F"
    r"\U0001F004\U0001F02C-\U0001F02F\U0001F094-\U0001F09F\U0001F0AF-\U0001F0B0"
    r"\U0001F0C0\U0001F0CF-\U0001F0D0\U0001F0F6-\U0001F0FF\U0001F170-\U0001F171"
    r"\U0001F17E-\U0001F17F\U0001F18E\U0001F191-\U0001F19A\U0001F1AE-\U0001F1E5"
    r"\U0001F201-\U0001F20F\U0001F21A\U0001F22F\U0001F232-\U0001F23A\U0001F23C-\U0001F23F"
    r"\U0001F249-\U0001F25F\U0001F266-\U0001F321\U0001F324-\U0001F393\U0001F396-\U0001F397"
    r"\U0001F399-\U0001F39B\U0001F39E-\U0001F3F0\U0001F3F3-\U0001F3F5\U0001F3F7-\U0001F3FA"
    r"\U0001F400-\U0001F4FD\U0001F4FF-\U0001F53D\U0001F549-\U0001F54E\U0001F550-\U0001F567"
    r"\U0001F56F-\U0001F570\U0001F573-\U0001F57A\U0001F587\U0001F58A-\U0001F58D\U0001F590"
    r"\U0001F595-\U0001F596\U0001F5A4-\U0001F5A5\U0001F5A8\U0001F5B1-\U0001F5B2\U0001F5BC"
    r"\U0001F5C2-\U0001F5C4\U0001F5D1-\U0001F5D3\U0001F5DC-\U0001F5DE\U0001F5E1\U0001F5E3"
    r"\U0001F5E8\U0001F5EF\U0001F5F3\U0001F5FA-\U0001F64F\U0001F680-\U0001F6C5"
    r"\U0001F6CB-\U0001F6D2\U0001F6D5-\U0001F6E5\U0001F6E9\U0001F6EB-\U0001F6F0"
    r"\U0001F6F3-\U0001F6FF\U0001F7DA-\U0001F7FF\U0001F80C-\U0001F80F\U0001F848-\U0001F84F"
    r"\U0001F85A-\U0001F85F\U0001F888-\U0001F88F\U0001F8AE-\U0001F8AF\U0001F8BC-\U0001F8BF"
    r"\U0001F8C2-\U0001F8CF\U0001F8D9-\U0001F8FF\U0001F90C-\U0001F93A\U0001F93C-\U0001F945"
    r"\U0001F947-\U0001F9FF\U0001FA58-\U0001FA5F\U0001FA6E-\U0001FAFF\U0001FC00-\U0001FFFD]+"
)


class _CachedReProxy:
    """Dedicated compiled-pattern cache for `to_spoken_text_py`, immune to global `re._cache` (512-entry) flushes."""

    IGNORECASE = re.IGNORECASE
    ASCII = re.ASCII
    Match = re.Match
    _cache: Dict[Tuple[str, int], re.Pattern[str]] = {}

    @classmethod
    def _compile(cls, pattern: str, flags: int = 0) -> re.Pattern[str]:
        key = (pattern, flags)
        pat = cls._cache.get(key)
        if pat is None:
            pat = re.compile(pattern, flags)
            cls._cache[key] = pat
        return pat

    @classmethod
    def sub(cls, pattern: str, repl: Any, string: str, count: int = 0, flags: int = 0) -> str:
        return cls._compile(pattern, flags).sub(repl, string, count=count)

    @classmethod
    def search(cls, pattern: str, string: str, flags: int = 0) -> Optional[re.Match[str]]:
        return cls._compile(pattern, flags).search(string)

    @classmethod
    def fullmatch(cls, pattern: str, string: str, flags: int = 0) -> Optional[re.Match[str]]:
        return cls._compile(pattern, flags).fullmatch(string)


def _replace_circled_numbers(s: str) -> str:
    re = _CachedReProxy  # noqa: A001
    # 1. "图③" / "图①②④" -> "图 3" / "图 1、2、4"
    s = re.sub(
        rf"图\s*({_CIRCLED_CLASS}+)",
        lambda m: "图 " + "、".join(str(_CIRCLED_MAP.get(ch, ch)) for ch in m.group(1)),
        s,
    )

    # 2. Consecutive circled list like "①②③④" -> "1、2、3、4"
    s = re.sub(
        rf"({_CIRCLED_CLASS}{{2,}})",
        lambda m: "、".join(str(_CIRCLED_MAP.get(ch, ch)) for ch in m.group(1)),
        s,
    )

    # 3. "选③" -> "选 3"
    s = re.sub(
        rf"选\s*({_CIRCLED_CLASS})",
        lambda m: f"选 {_CIRCLED_MAP.get(m.group(1), m.group(1))}",
        s,
    )

    # 4. Inside parentheses leading index like "（② 90° 垂直...）" -> "（90° 垂直...）"
    s = re.sub(rf"([（(])\s*{_CIRCLED_CLASS}\s*", r"\1", s)

    # 5. Clause-level or standalone circled numbers -> "第一，" / "第二，"
    def _standalone_repl(m: re.Match[str]) -> str:
        ch = m.group(0).strip()
        n = _CIRCLED_MAP.get(ch)
        return f"{_CN_ORDINAL.get(n, f'第 {n}')}，" if n else ""

    s = re.sub(rf"{_CIRCLED_CLASS}\s*", _standalone_repl, s)
    return s


def to_spoken_text_py(raw: str) -> str:
    """
    100% Isomorphic Chinese mathematical narration sanitizer (exact parity with `src/core/spokenText.ts`).
    Transforms written math formulas, textbook notation, and UI symbols into
    natural, fluent Chinese teacher speech suitable for neural TTS, and is strictly idempotent.

    Examples:
    - "【当前纸面实时解答】折线在第 2｜3 列之间" -> "折线在第 2 列和第 3 列之间"
    - "1号面 ⇔ 5号面" -> "1 号面和 5 号面相对"
    - "淘气（70m/分）" -> "淘气，每分钟 70 米"
    - "80x - 60x = 840 ⇒ 20x = 840 ⇒ x = 42（分）" -> "80 x 减 60 x 等于 840，所以 20 x 等于 840，所以 x 等于 42 分"
    """
    if not raw or not isinstance(raw, str):
        return ""

    s = raw.strip()
    if not s:
        return ""

    re = _CachedReProxy  # noqa: A001

    # 1. Strip bracketed engineering/section headers like 【课本P14真题 (1-4-1型) · 解答】, 【当前纸面实时解答】
    s = re.sub(r"【[^】]*】", "", s)

    # 1b. Preserve mathematical shape placeholders & check/cross marks BEFORE decorative icon stripping!
    # Checkmark √ and cross (×) / 画× / 打× (must precede × -> 乘!)
    s = re.sub(r"画\s*[“\"「『']?\s*√\s*[”\"」』']?", "画对号", s)
    s = re.sub(r"[（(]\s*√\s*[)）]", "，打对号，", s)
    s = s.replace("√", "对号")
    s = re.sub(r"画\s*[“\"「『']?\s*×\s*[”\"」』']?", "画错号", s)
    s = re.sub(r"打\s*[“\"「『']?\s*×\s*[”\"」』']?", "打叉", s)
    s = re.sub(r"[（(]\s*×\s*[)）]", "，打叉，", s)

    # Fill-in box □ & circle ○/◯ placeholders
    s = s.replace("□", "方框")
    s = re.sub(r"([0-9]|[)）])\s*[○◯]\s*(?=[0-9]|[（(])", r"\1 圆圈 ", s)
    s = re.sub(r"[○◯]", "圆圈", s)

    # Triangle △ & star ★/☆ when acting as math placeholders or drawn shapes (decorative icons still stripped in step 2)
    s = re.sub(r"(个|画|求|和|与|代表|表示)([“\"「『'\s]*)△", r"\1\2三角形", s)
    s = re.sub(r"△([”\"」』'\s]*)(代表|表示|和|与)", r"三角形\1\2", s)
    for _ in range(2):
        s = re.sub(r"△(\s*[+\-−×÷=＝<>＜＞])", r"三角形\1", s)
        s = re.sub(r"([+\-−×÷=＝<>＜＞]\s*)△", r"\1三角形", s)
    s = re.sub(r"(个|颗|画|求|和|与|代表|表示)([“\"「『'\s]*)[★☆]", r"\1\2五角星", s)
    s = re.sub(r"[★☆]([”\"」』'\s]*)(代表|表示|和|与)", r"五角星\1\2", s)
    s = re.sub(r"(……|\.{3,})(\s*)[★☆]", r"\1\2五角星", s)
    for _ in range(2):
        s = re.sub(r"[★☆](\s*[+\-−×÷=＝<>＜＞])", r"五角星\1", s)
        s = re.sub(r"([+\-−×÷=＝<>＜＞]\s*)[★☆]", r"\1五角星", s)

    # Blank underscores (____) & empty fill-in parentheses (（）) before bracket unwrapping
    s = re.sub(r"([=＝+\-−×÷<>＜＞]\s*)_{2,}", r"\1 几 ", s)
    s = re.sub(r"_{2,}(\s*[=＝+\-−×÷<>＜＞])", r" 几 \1", s)
    s = re.sub(
        r"_{2,}(\s*(?:个|只|种|号|条|根|本|支|块|张|人|元|角|分|天|时|岁|位))",
        r" 几 \1",
        s,
    )
    s = re.sub(r"_{2,}", " 空格 ", s)
    s = re.sub(
        r"[（(]\s*[)）](\s*(?:个|只|根|条|米|厘米|本|支|块|张|人|元|角|分|天|时|岁|位|千|百|十|一))",
        r"几\1",
        s,
    )
    for _ in range(2):
        s = re.sub(r"([+\-−×÷=＝<>＜＞]\s*)[（(]\s*[)）]", r"\1 几 ", s)
        s = re.sub(r"[（(]\s*[)）](\s*[+\-−×÷=＝<>＜＞])", r" 几 \1", s)

    # Quoted minus definition & numbered ranges & step deltas BEFORE hyphen subtraction rules
    s = re.sub(r"[“\"「『']\s*[-−]\s*[”\"」』']\s*是减号", "短横线是减号", s)
    s = re.sub(r"([0-9]+)\s*-\s*([0-9]+)\s*号", r"\1 到 \2 号", s)
    s = re.sub(r"(每次|每回|每隔[^，。！？；：]*?)\s*-\s*([0-9]+(?:\.[0-9]+)?)", r"\1减 \2", s)

    # 2. Strip leading/inline decorative icons & emojis (100% parity with JS \p{Extended_Pictographic})
    s = _DECORATIVE_ICON_RE.sub("", s)

    # 2b. Pre-clean redundant "单位 1" parenthetical phrasing before unwrapping brackets
    s = re.sub(
        r"把原来一?整桶水\s*[（(]\s*单位\s*[“\"「『']?1[”\"」』']?\s*[)）]\s*看作单位\s*[“\"「『']?1[”\"」』']?",
        "把原来一整桶水看作单位 1",
        s,
    )
    s = re.sub(
        r"把原来([^，。！？；：（()）]{1,12}?)\s*[（(]\s*单位\s*[“\"「『']?1[”\"」』']?\s*[)）]\s*看作单位\s*[“\"「『']?1[”\"」』']?",
        r"把原来\1看作单位 1",
        s,
    )

    # 3. Convert circled numbers naturally
    s = _replace_circled_numbers(s)
    # Sub-question markers like "（1）估计在何处相遇？（2）出发后..." -> "第 1 问，..."
    s = re.sub(r"(^|[。！？；：\s])[（(]\s*([1-9])\s*[)）](?=[\u4e00-\u9fa5])", r"\1第 \2 问，", s)

    # 4. Textbook page tags & net type tags
    s = re.sub(r"(课本|教材|一上|一下|二上|二下|三上|三下|四上|四下|五上|五下|六上|六下)\s*[Pp](\d+)", r"\1第 \2 页", s)
    # Parenthesized net type tags e.g. "(1-4-1型)" / "（2-3-1型）" -> natural pause comma
    s = re.sub(r"\s*[（(]\s*(\d+)\s*-\s*(\d+)\s*-\s*(\d+)\s*型\s*[)）]", "，", s)
    # Unparenthesized "1-4-1型" -> "1 4 1 型" (prevent "-" from reading as minus)
    s = re.sub(r"(\d+)\s*-\s*(\d+)\s*-\s*(\d+)\s*型", r"\1 \2 \3 型", s)

    # 5. Crease / fold line notation ("第 2｜3 列之间", "2｜3列", "第 1｜2 列间") & absolute value "|A - B|"
    s = re.sub(r"第\s*(\d+)\s*[｜|]\s*(\d+)\s*(列|行)之?间", r"第 \1 \3和第 \2 \3之间", s)
    s = re.sub(r"(\d+)\s*[｜|]\s*(\d+)\s*(列|行)之?间", r"第 \1 \3和第 \2 \3之间", s)
    s = re.sub(r"第\s*(\d+)\s*[｜|]\s*(\d+)\s*(列|行)", r"第 \1 \3和第 \2 \3之间", s)
    s = re.sub(r"(\d+)\s*[｜|]\s*(\d+)\s*(列|行)", r"第 \1 \3和第 \2 \3之间", s)
    def _pipe_expr_repl(m: re.Match[str]) -> str:
        trimmed = m.group(1).strip()
        if re.search(r"[0-9+\-−×÷°]", trimmed) or re.fullmatch(
            r"[A-Za-z](?:\s*[+\-−×÷]\s*[A-Za-z0-9]+)*", trimmed
        ):
            return f"，{trimmed} 的绝对值，"
        return f"，{trimmed}，"

    s = re.sub(r"\|\s*([^|]+?)\s*\|", _pipe_expr_repl, s)
    s = re.sub(r"[｜|]", "，", s)

    # Ceiling brackets ("⌈m / n⌉") & geometry/temperature symbols ("∠1", "⊥", "℃", "±")
    s = re.sub(r"⌈\s*([^⌉]+?)\s*⌉", r"\1 向上取整", s)
    s = re.sub(r"∠\s*([A-Za-z0-9]+)", r"角 \1", s)
    s = s.replace("∠", "角")
    s = re.sub(r"\s*⊥\s*", " 垂直于 ", s)
    s = s.replace("℃", " 摄氏度")
    s = re.sub(r"±\s*(\d+(?:\.\d+)?)", r"正负 \1", s)
    s = re.sub(r"\s*±\s*", " 加减 ", s)

    # 6. Opposite face symbols & mathematical arrows
    s = re.sub(r"([A-Za-z0-9]+)\s*号面\s*⇔\s*([A-Za-z0-9]+)\s*号面", r"\1 号面和 \2 号面相对", s)
    s = re.sub(r"([A-Za-z0-9]+)\s*号\s*⇔\s*([A-Za-z0-9]+)\s*号", r"\1 号和 \2 号相对", s)
    s = re.sub(r"([A-Za-z0-9]+)\s*⇔\s*([A-Za-z0-9]+)", r"\1 号和 \2 号相对", s)
    s = s.replace("⇔", "相对")
    s = s.replace("->", "→")
    s = s.replace("<-", "←")
    s = re.sub(r"\s*↔\s*", " 对应 ", s)
    s = re.sub(r"\s*←\s*", "，对应 ", s)
    s = re.sub(r"\s*——\s*", "，", s)
    s = re.sub(r"([\u4e00-\u9fa50-9A-Za-z])\s*—\s*([\u4e00-\u9fa50-9A-Za-z])", r"\1 对应 \2", s)
    s = s.replace("—", "，")
    s = re.sub(r"\s*(?<![A-Za-z0-9_])vs(?![A-Za-z0-9_])\s*", " 对比 ", s, flags=re.IGNORECASE)

    # Contextual arrow "→": avoid "落到落到" when "落到" already follows, or general process steps
    s = re.sub(r"\s*→\s*落(到|在|向)", r"，落\1", s)
    s = re.sub(r"\s*→\s*(第\s*\d+\s*(?:列|行|格))", r"，落到\1", s)
    s = re.sub(r"\s*→\s*(截面|得到|变成|变为|结果|即为|是|为)", r"，\1", s)
    s = re.sub(r"\s*→\s*", "，再看 ", s)

    # Implication arrow "⇒"
    s = re.sub(r"\s*⇒\s*", "，所以 ", s)

    # 6b. Area / volume superscript units ("cm²", "cm³", "m²", "m³", "dm²", "dm³") & powers & pi & delta
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*cm²\s*[)）]", r"\1 平方厘米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*cm³\s*[)）]", r"\1 立方厘米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*dm²\s*[)）]", r"\1 平方分米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*dm³\s*[)）]", r"\1 立方分米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*m²\s*[)）]", r"\1 平方米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*m³\s*[)）]", r"\1 立方米", s, flags=re.IGNORECASE)

    s = re.sub(r"(?<![A-Za-z0-9_])cm²(?=[\s，。！？；：、)）]|$)", "平方厘米", s, flags=re.IGNORECASE)
    s = re.sub(r"(?<![A-Za-z0-9_])cm³(?=[\s，。！？；：、)）]|$)", "立方厘米", s, flags=re.IGNORECASE)
    s = re.sub(r"(?<![A-Za-z0-9_])dm²(?=[\s，。！？；：、)）]|$)", "平方分米", s, flags=re.IGNORECASE)
    s = re.sub(r"(?<![A-Za-z0-9_])dm³(?=[\s，。！？；：、)）]|$)", "立方分米", s, flags=re.IGNORECASE)
    s = re.sub(r"(?<![A-Za-z0-9_])mm²(?=[\s，。！？；：、)）]|$)", "平方毫米", s, flags=re.IGNORECASE)
    s = re.sub(r"(?<![A-Za-z0-9_])mm³(?=[\s，。！？；：、)）]|$)", "立方毫米", s, flags=re.IGNORECASE)
    s = re.sub(r"(?<![A-Za-z0-9_])km²(?=[\s，。！？；：、)）]|$)", "平方千米", s, flags=re.IGNORECASE)
    s = re.sub(r"(?<![A-Za-z0-9_])m²(?=[\s，。！？；：、)）]|$)", "平方米", s)
    s = re.sub(r"(?<![A-Za-z0-9_])m³(?=[\s，。！？；：、)）]|$)", "立方米", s)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*cm²", r"\1 平方厘米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*cm³", r"\1 立方厘米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*dm²", r"\1 平方分米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*dm³", r"\1 立方分米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*m²", r"\1 平方米", s)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*m³", r"\1 立方米", s)

    # Delta height / delta notation
    s = re.sub(r"Δ\s*h", "高度差", s, flags=re.IGNORECASE)
    s = s.replace("Δ", "差值")

    # Pi symbol: separate adjacent numbers/variables cleanly ("2πr" -> "2 派 r", "πr²" -> "派 r²")
    s = re.sub(r"([0-9a-zA-Z])\s*π\s*([0-9a-zA-Z])", r"\1 派 \2", s)
    s = re.sub(r"([0-9a-zA-Z])\s*π", r"\1 派", s)
    s = re.sub(r"π\s*([0-9a-zA-Z])", r"派 \1", s)
    s = s.replace("π", "派")

    # Powers: "4²" -> "4 的平方", "r²" -> "r 的平方", "a³" -> "a 的立方", higher powers
    s = re.sub(r"(\d+(?:\.\d+)?|[a-zA-Z])\s*²", r"\1 的平方", s)
    s = re.sub(r"(\d+(?:\.\d+)?|[a-zA-Z])\s*³", r"\1 的立方", s)
    s = re.sub(r"(\d+(?:\.\d+)?|[a-zA-Z])\s*⁴", r"\1 的 4 次方", s)
    s = re.sub(r"(\d+(?:\.\d+)?|[a-zA-Z])\s*⁵", r"\1 的 5 次方", s)
    s = re.sub(r"(\d+(?:\.\d+)?|[a-zA-Z])\s*⁶", r"\1 的 6 次方", s)
    s = s.replace("²", "的平方")
    s = s.replace("³", "的立方")
    s = s.replace("⁴", "的 4 次方")
    s = s.replace("⁵", "的 5 次方")
    s = s.replace("⁶", "的 6 次方")
    s = re.sub(r"\^2\b", " 的平方", s, flags=re.ASCII)
    s = re.sub(r"\^3\b", " 的立方", s, flags=re.ASCII)
    s = re.sub(r"\^(\d+)", r" 的 \1 次方", s)

    # 6c. Clock digital times ("8:00" -> "8 点整", "8:40" -> "8 点 40 分") vs Map Scales & Ratios ("1:500000" -> "1 比 500000", "2 : 3" -> "2 比 3")
    s = re.sub(r"\b([01]?\d|2[0-3])\s*:\s*00\b", r"\1 点整", s, flags=re.ASCII)
    s = re.sub(r"\b([01]?\d|2[0-3])\s*:\s*0([1-9])\b", r"\1 点零 \2 分", s, flags=re.ASCII)
    s = re.sub(
        r"((?:从|到|在|至|上午|下午|早上|晚上|中午|凌晨|变成|时刻)\s*)([01]?\d|2[0-3])\s*:\s*([1-5]\d)\b",
        r"\1\2 点 \3 分",
        s,
        flags=re.ASCII,
    )

    def _clock_or_ratio_repl(m: re.Match[str]) -> str:
        prefix = m.string[: m.start()]
        if re.search(r"(?:比例尺|按|比是|比为|比)\s*$", prefix):
            return m.group(0)
        return f"{m.group(1)} 点 {m.group(2)} 分"

    s = re.sub(
        r"\b([01]?\d|2[0-3]):([1-5]\d)\b(?!\s*(?:齿轮|放大|缩小|的比))",
        _clock_or_ratio_repl,
        s,
        flags=re.ASCII,
    )
    for _ in range(2):
        s = re.sub(
            r"(\b(?:\d+(?:\.\d+)?|[a-zA-Z]))\s*:\s*(\b(?:\d+(?:\.\d+)?|[a-zA-Z]))",
            r"\1 比 \2",
            s,
            flags=re.ASCII,
        )
    s = re.sub(r"([\u4e00-\u9fa5]+)\s+:\s+([\u4e00-\u9fa5]+)", r"\1 比 \2", s)
    s = s.replace(":", "：")

    # Division with remainder ellipsis ONLY after number / closing unit paren AND before digit / placeholder
    # (all other Chinese ellipses like "一千，二千……九千" or single "…" become natural comma pauses!)
    s = re.sub(r"([0-9]|[)）])\s*(?:……|\.{3,})\s*(?=[0-9]|方框|五角星)", r"\1 余 ", s)
    s = re.sub(r"(?:…+|\.{3,})", "，", s)

    # 7. Speeds, units, degrees, percentages, and ranges
    # Parenthesized rate unit after number: e.g. "120（m/分）" -> "每分钟 120 米", "35（棵/份）" -> "每份 35 棵"
    s = re.sub(
        r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:m|米)\s*[/／]\s*(?:分钟|分|min)\s*[)）]",
        r"每分钟 \1 米",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(
        r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:km|千米|公里)\s*[/／]\s*(?:小时|时|h)\s*[)）]",
        r"每小时 \1 千米",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(
        r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:m|米)\s*[/／]\s*(?:秒|s)\s*[)）]",
        r"每秒 \1 米",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(
        r"(\d+(?:\.\d+)?)\s*[（(]\s*([\u4e00-\u9fa5]+)\s*[/／]\s*(份|盘|盒|人|天|格|次|只|辆|组|袋|箱)\s*[)）]",
        r"每\3 \1 \2",
        s,
    )

    # Inline speeds: "70m/分", "80米/分", "60米/分钟", "630千米/时", "25 米/秒"
    s = re.sub(
        r"(\d+(?:\.\d+)?)\s*(?:m|米)\s*[/／]\s*(?:分钟|分|min)(?![a-zA-Z])",
        r"每分钟 \1 米",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(
        r"(\d+(?:\.\d+)?)\s*(?:km|千米|公里)\s*[/／]\s*(?:小时|时|h)(?![a-zA-Z])",
        r"每小时 \1 千米",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(r"(\d+(?:\.\d+)?)\s*(?:m|米)\s*[/／]\s*(?:秒|s)(?![a-zA-Z])", r"每秒 \1 米", s, flags=re.IGNORECASE)
    s = re.sub(
        r"(\d+(?:\.\d+)?)\s*(?:cm|厘米)\s*[/／]\s*(?:分钟|分|min)(?![a-zA-Z])",
        r"每分钟 \1 厘米",
        s,
        flags=re.IGNORECASE,
    )
    s = re.sub(r"(\d+(?:\.\d+)?)\s*(?:cm|厘米)\s*[/／]\s*(?:秒|s)(?![a-zA-Z])", r"每秒 \1 厘米", s, flags=re.IGNORECASE)
    # Classical Chinese growth/motion rates: e.g. "7 寸/日", "1 尺/日"
    s = re.sub(r"(\d+(?:\.\d+)?)\s*(寸|尺|步|里)\s*[/／]\s*(日|天|时)", r"每\3 \1 \2", s)

    # Speed pair slash: e.g. "速度 70/50" or "把速度改成 80/60"
    s = re.sub(
        r"(速度(?:改成|改为|切为|\s*)[（(]?)\s*(\d+(?:\.\d+)?)\s*[/／]\s*(\d+(?:\.\d+)?)",
        r"\1 \2 和 \3",
        s,
    )

    # Numeric fractions: e.g. "2/5" -> "5 分之 2", "1/3" -> "3 分之 1"
    s = re.sub(r"(?<![0-9.])(\d+)\s*[/／]\s*(\d+)(?![0-9.])", r"\2 分之 \1", s)

    # Parenthesized single unit right after a number: e.g. "490（m）", "7（分）", "15（寸）", "6（日）", "250（mL）"
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:m|米)\s*[)）]", r"\1 米", s)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:km|千米)\s*[)）]", r"\1 千米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:cm|厘米)\s*[)）]", r"\1 厘米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:dm|分米)\s*[)）]", r"\1 分米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:mm|毫米)\s*[)）]", r"\1 毫米", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:kg|千克)\s*[)）]", r"\1 千克", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:g|克)\s*[)）]", r"\1 克", s)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:ml|毫升)\s*[)）]", r"\1 毫升", s, flags=re.IGNORECASE)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[（(]\s*(?:l|升)\s*[)）]", r"\1 升", s, flags=re.IGNORECASE)
    s = re.sub(
        r"(\d+(?:\.\d+)?)\s*[（(]\s*(分钟|分|小时|时|秒|寸|尺|日|天|瓶|个|盘|棵|升|毫升|只|条|条腿|辆|元|角|块|份|格|次|张|人|步|本|本书|支|枚|度|组|场|名|种|盏|面|朵|顶|把|件|双|套|盒|袋|箱|排|列|行|层|圈|段|道|页|题|倍)\s*[)）]",
        r"\1 \2",
        s,
    )

    # Standalone English length/mass/volume units attached to numbers (ASCII \b matches JS RegExp \b)
    s = re.sub(r"\b(\d+(?:\.\d+)?)\s*km\b(?!\s*[/／])", r"\1 千米", s, flags=re.IGNORECASE | re.ASCII)
    s = re.sub(r"\b(\d+(?:\.\d+)?)\s*cm\b(?!\s*[/／])", r"\1 厘米", s, flags=re.IGNORECASE | re.ASCII)
    s = re.sub(r"\b(\d+(?:\.\d+)?)\s*dm\b(?!\s*[/／])", r"\1 分米", s, flags=re.IGNORECASE | re.ASCII)
    s = re.sub(r"\b(\d+(?:\.\d+)?)\s*mm\b(?!\s*[/／])", r"\1 毫米", s, flags=re.IGNORECASE | re.ASCII)
    s = re.sub(r"\b(\d+(?:\.\d+)?)\s*kg\b(?!\s*[/／])", r"\1 千克", s, flags=re.IGNORECASE | re.ASCII)
    s = re.sub(r"\b(\d+(?:\.\d+)?)\s*ml\b(?!\s*[/／])", r"\1 毫升", s, flags=re.IGNORECASE | re.ASCII)
    s = re.sub(r"\b(\d+(?:\.\d+)?)\s*g\b(?!\s*[/／])", r"\1 克", s, flags=re.ASCII)
    s = re.sub(r"\b(\d+(?:\.\d+)?)\s*m\b(?!\s*[/／])", r"\1 米", s, flags=re.ASCII)
    # Standalone "r = 4 cm" when already separated by space or standalone unit "cm"
    s = re.sub(r"\bcm\b(?!\s*[/／])", "厘米", s, flags=re.IGNORECASE | re.ASCII)

    # Degrees & ranges ("0°～90°" -> "0 度到 90 度", "1～6" -> "1 到 6")
    s = re.sub(r"(\d+(?:\.\d+)?)\s*°", r"\1 度", s)
    s = re.sub(r"(\d+(?:\.\d+)?\s*度)\s*[～~]\s*(\d+(?:\.\d+)?\s*度)", r"\1到 \2", s)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[～~]\s*(\d+(?:\.\d+)?)", r"\1 到 \2", s)
    s = re.sub(r"[～~]", "到", s)

    # Percentages
    s = re.sub(r"(\d+(?:\.\d+)?)\s*%", r"百分之 \1", s)

    # 8. Algebraic equations & arithmetic expressions
    # Separate numeric coefficient and variable x: "70x" -> "70 x", "3x" -> "3 x"
    s = re.sub(r"\b(\d+(?:\.\d+)?)([xX])\b", r"\1 \2", s, flags=re.ASCII)

    # Parenthesized sum/difference after ÷ or ×: "300 ÷ (60 + 40) = 3" -> "300 除以，60 加 40 的和，等于 3"
    s = re.sub(r"[÷]\s*[（(]\s*([^（）()]+?)\s*\+\s*([^（）()]+?)\s*[)）]", r" 除以，\1 加 \2 的和，", s)
    s = re.sub(
        r"[÷]\s*[（(]\s*([^（）()]+?)\s*[−\-]\s*([^（）()]+?)\s*[)）]",
        r" 除以，\1 减 \2 的差，",
        s,
    )
    s = re.sub(r"[×*]\s*[（(]\s*([^（）()]+?)\s*\+\s*([^（）()]+?)\s*[)）]", r" 乘，\1 加 \2 的和，", s)
    s = re.sub(
        r"[×*]\s*[（(]\s*([^（）()]+?)\s*[−\-]\s*([^（）()]+?)\s*[)）]",
        r" 乘，\1 减 \2 的差，",
        s,
    )

    # Special grid reflection formula: "2×2 + 1 − 原列" -> "2 乘 2 加 1，减原来的列"
    s = re.sub(r"([×*÷+\-−]\s*\d+(?:\.\d+)?)\s*[−\-]\s*原(列|行)", r"\1，减原来的\2", s)
    s = re.sub(r"(\d+(?:\.\d+)?)\s*[−\-]\s*原(列|行)", r"\1 减原来的\2", s)
    s = re.sub(r"[−\-]\s*原(列|行)", r"减原来的\1", s)

    # Multiplication & division
    s = re.sub(r"\s*×\s*", " 乘 ", s)
    s = re.sub(r"(\d)\s*\*\s*(\d)", r"\1 乘 \2", s)
    s = re.sub(r"\s*÷\s*", " 除以 ", s)

    # Negative number at start of clause/parenthesis or right after "=": e.g. "= -20", "-180 米" -> "负 180 米"
    s = re.sub(r"=\s*[−\-]\s*(\d+(?:\.\d+)?)", r"= 负 \1", s)
    s = re.sub(r"(^|[，。！？；：（(\s])[−\-](\d+(?:\.\d+)?)\s*(米|厘米|格|度|克|步)", r"\1负 \2 \3", s)

    # Addition "+" (loop to cover chained sums like "1 + 8 + 2 + 1 + 1", parenthesized terms "(20腿) + 鸡", plus unary "+20")
    for _ in range(6):
        s = re.sub(
            r"([0-9a-zA-Z\u4e00-\u9fa5)）%])\s*\+\s*([0-9a-zA-Z\u4e00-\u9fa5（(])",
            r"\1 加 \2",
            s,
        )
    s = re.sub(r"\+\s*(\d+(?:\.\d+)?)", r"加 \1", s)
    s = re.sub(r"\s*\+\s*", " 加 ", s)

    # Fullwidth minus "−"
    s = re.sub(r"\s*−\s*", " 减 ", s)

    # ASCII hyphen "-" when acting as math subtraction between numbers / fractions / variables / placeholders / Chinese math nouns
    for _ in range(5):
        s = re.sub(
            r"((?<![A-Za-z0-9_])(?:\d+(?:\.\d+)?(?:\s+分之\s+\d+)?(?:\s+[xX])?|[xX]))\s*-\s*((?<![A-Za-z0-9_])(?:\d+(?:\.\d+)?(?:\s+分之\s+\d+)?(?:\s+[xX])?|[xX]))",
            r"\1 减 \2",
            s,
        )
    for _ in range(3):
        s = re.sub(
            r"([0-9]+(?:\.[0-9]+)?|方框|三角形|圆圈|五角星|几)\s*-\s*([0-9]+(?:\.[0-9]+)?|方框|三角形|圆圈|五角星|几)",
            r"\1 减 \2",
            s,
        )
    s = re.sub(
        r"(\d+(?:\.\d+)?(?:\s*[\u4e00-\u9fa5]+)?)\s*-\s*(百分之\s*\d+(?:\.\d+)?|\d+(?:\.\d+)?)",
        r"\1 减 \2",
        s,
    )
    s = re.sub(r"\b([a-zA-Z])\s*-\s*(\d+(?:\.\d+)?)\b", r"\1 减 \2", s, flags=re.ASCII)
    s = re.sub(r"([\u4e00-\u9fa5]*(?:路程|h后|水深|高度))\s*-\s*([\u4e00-\u9fa5]*(?:路程|h前|水深|高度))", r"\1 减 \2", s)
    s = re.sub(r"([a-zA-Z\u4e00-\u9fa50-9]+)\s+-\s+([a-zA-Z\u4e00-\u9fa50-9]+)", r"\1 减 \2", s)

    # Comparisons & equals (ASCII and fullwidth)
    s = re.sub(r"\s*≈\s*", " 约等于 ", s)
    s = re.sub(r"\s*≠\s*", " 不等于 ", s)
    s = re.sub(r"\s*≤\s*", " 小于或等于 ", s)
    s = re.sub(r"\s*≥\s*", " 大于或等于 ", s)
    s = re.sub(r"\s*[＜<]\s*", " 小于 ", s)
    s = re.sub(r"\s*[＞>]\s*", " 大于 ", s)
    s = re.sub(r"\s*[＝=]\s*", " 等于 ", s)

    # 9. Clean remaining slashes, quotes, middle dots, and parentheses for natural prosody
    s = re.sub(r"\b([a-zA-Z])\s*[/／]\s*([a-zA-Z])\b", r"\1 除以 \2", s, flags=re.ASCII)
    s = re.sub(r"([\u4e00-\u9fa5])\s*[/／]\s*([\u4e00-\u9fa5])", r"\1或\2", s)
    s = re.sub(r"[/／]", "，", s)

    # Strip corner brackets and quotation marks so TTS never pauses awkwardly or reads quote names
    s = re.sub(r"[「」『』“”\"']", "", s)

    # Middle dot "·" & ampersand "&" -> comma / 和
    s = re.sub(r"\s*·\s*", "，", s)
    s = re.sub(r"\s*&\s*", "和", s)

    # Unwrap remaining parentheses into natural comma pauses (preserving explanatory content)
    for _ in range(4):
        if not re.search(r"[（(]", s):
            break
        s = re.sub(
            r"[（(]\s*([^（）()]*?)\s*[)）]",
            lambda m: f"，{m.group(1).strip()}，" if m.group(1).strip() else "",
            s,
        )
    # Remove any stray unmatched bracket characters
    s = re.sub(r"[（()）\[\]【】]", "", s)

    # 9b. Clean redundant/awkward phrasing & duplicate time markers
    s = re.sub(
        r"把原来一?整桶水\s*[，,]\s*单位\s*1\s*[，,]\s*看作单位\s*1",
        "把原来一整桶水看作单位 1",
        s,
    )
    s = re.sub(r"把原来整桶水\s*看作单位\s*1", "把原来一整桶水看作单位 1", s)
    s = re.sub(r"在\s*(\d+)\s*[时点]\s*(\d+)\s*分\s*时", r"在 \1 时 \2 分", s)
    s = re.sub(r"(\d+)\s*[时点]\s*(\d+)\s*分\s+时(?=[，。！？；：、\s]|$)", r"\1 时 \2 分", s)
    s = re.sub(r"(\d+\s*[时点]整)\s+时(?=[，。！？；：、\s]|$)", r"\1", s)

    # 10. Punctuation, Hanzi-digit spacing, colloquial "2 + 量词 -> 两", & whitespace normalization
    s = re.sub(r"([\u4e00-\u9fa5])(\d)", r"\1 \2", s)
    s = re.sub(r"[ \t]*([，。！？；：、])[ \t]*", r"\1", s)
    s = re.sub(r"[ \t]{2,}", " ", s).strip()

    # Colloquial Mandarin: standalone "2" + classifier -> "两" + classifier (with strict boundary guards)
    s = _TWO_TO_LIANG_RE.sub(r"两\1", s)
    s = _CJK_SPACE_LIANG_RE.sub("两", s)

    s = re.sub(r"[ \t]*([，。！？；：、])[ \t]*", r"\1", s)
    s = re.sub(r"([：；。！？])[，、]+", r"\1", s)
    s = re.sub(r"[，、]+([。！？；：])", r"\1", s)
    s = re.sub(r"。+", "。", s)
    s = re.sub(r"！+", "！", s)
    s = re.sub(r"？+", "？", s)
    s = re.sub(r"([！？])[。，；、]+", r"\1", s)
    s = re.sub(r"。([！？])", r"\1", s)
    s = re.sub(r"，、+", "，", s)
    s = re.sub(r"、+，", "，", s)
    s = re.sub(r"，{2,}", "，", s)
    s = re.sub(r"、{2,}", "、", s)
    s = re.sub(r"^[，、；：]+", "", s)
    s = re.sub(r"[，、；：]+$", "", s)
    s = re.sub(r"[ \t]{2,}", " ", s).strip()

    return s


# ============================================================================
# 3. Deterministic Valid Silent MP3 Generator (Offline Test Stub & Fallback)
# ============================================================================

# MPEG-1 Audio Layer III, 128 kbps, 44100 Hz, Joint Stereo, No CRC -> 417 bytes/frame (~26.12ms/frame)
_MPEG1_L3_FRAME_HEADER = bytes([0xFF, 0xFB, 0x90, 0x64])
_MPEG1_L3_SILENT_FRAME = _MPEG1_L3_FRAME_HEADER + (b"\x00" * (417 - 4))
# Minimal valid 10-byte ID3v2.3 header (0-byte tag payload)
_ID3V2_EMPTY_HEADER = b"ID3\x03\x00\x00\x00\x00\x00\x00"


def build_silent_mp3_bytes(spoken_text: str = "", voice_id: str = "zh-CN-XiaoxiaoNeural") -> bytes:
    """
    Produces a spec-compliant `audio/mpeg` (MP3) byte stream containing valid ID3v2 +
    MPEG-1 Layer III silent frames sized proportionally to `spoken_text`, so browser
    `<audio>` elements decode and finish playback cleanly even in offline stub environments.
    """
    char_count = max(1, len(spoken_text))
    # ~3 frames (~78ms) per character in stub mode, clamped to [8, 60] frames for fast tests
    frame_count = max(8, min(60, char_count * 2))
    return _ID3V2_EMPTY_HEADER + (_MPEG1_L3_SILENT_FRAME * frame_count)


# ============================================================================
# 4. SynthesizeTTSService (Edge-TTS + Disk/Memory LRU + CosyVoice/Doubao Hooks)
# ============================================================================


@dataclasses.dataclass
class TTSResult:
    audio_bytes: bytes
    content_type: str
    cache_hit: bool
    cache_layer: str  # "memory_lru" | "disk_lru" | "none"
    cache_key: str
    cache_path: Optional[str]
    voice_id: str
    rate: str
    spoken_text: str
    provider: str
    latency_ms: float


SynthesizerHook = Callable[[str, str, str], bytes]
SeedTtsTransport = Callable[[str, Dict[str, str], Dict[str, Any], float], Union[str, bytes]]


class SynthesizeTTSService:
    """
    Production neural TTS synthesis & caching service for Popbook Plan A + Seed-TTS 2.0.
    """

    def __init__(
        self,
        *,
        project_root: Optional[Path] = None,
        cache_dir: Optional[Union[str, Path]] = None,
        provider_mode: Optional[str] = None,
        max_disk_entries: int = 512,
        max_memory_entries: int = 128,
        allow_stub_fallback: bool = True,
        edge_synthesizer: Optional[SynthesizerHook] = None,
        qwen3_tts_hook: Optional[SynthesizerHook] = None,
        qwen3_tts_enabled: Optional[bool] = None,
        qwen3_tts_model: Optional[str] = None,
        qwen3_tts_endpoint: Optional[str] = None,
        cosyvoice_hook: Optional[SynthesizerHook] = None,
        doubao_tts_hook: Optional[SynthesizerHook] = None,
        dashscope_api_key: Optional[str] = None,
        cosyvoice_model: Optional[str] = None,
        cosyvoice_endpoint: Optional[str] = None,
        volc_tts_token: Optional[str] = None,
        volc_tts_appid: Optional[str] = None,
        doubao_tts_api_key: Optional[str] = None,
        doubao_tts_resource_id: Optional[str] = None,
        seed_tts_transport: Optional[SeedTtsTransport] = None,
        on_error_callback: Optional[Callable[[str, str, str, str], None]] = None,
        edge_timeout_sec: float = 12.0,
    ) -> None:
        self._lock = threading.RLock()
        self._key_locks: Dict[str, threading.Lock] = {}
        # DashScope qwen3-tts-flash enforces ~2 concurrent QPS; bounding concurrency + tiny launch stagger
        # prevents HTTP 429 & 15s upstream stalls when a lesson warms multiple beats concurrently.
        self._qwen3_semaphore = threading.Semaphore(2)
        self._qwen3_pace_lock = threading.Lock()
        self._qwen3_last_launch_monotonic: float = 0.0

        root = project_root or Path(__file__).resolve().parent.parent
        _load_dotenv_if_present(root / ".env")
        env_cache = os.environ.get("POPBOOK_TTS_CACHE_DIR")
        resolved_cache = Path(cache_dir) if cache_dir is not None else (Path(env_cache) if env_cache else root / ".tts_cache")
        self.cache_dir: Path = resolved_cache
        self.cache_dir.mkdir(parents=True, exist_ok=True)

        self.provider_mode: str = (provider_mode or os.environ.get("POPBOOK_TTS_PROVIDER", "auto")).strip().lower()
        self.max_disk_entries = max(8, int(max_disk_entries))
        self.max_memory_entries = max(4, int(max_memory_entries))
        self.allow_stub_fallback = bool(allow_stub_fallback)
        self.edge_timeout_sec = float(edge_timeout_sec)

        # Custom / cloud extension hooks
        self._edge_synthesizer = edge_synthesizer
        self._qwen3_tts_hook = qwen3_tts_hook
        env_qwen3 = os.environ.get("POPBOOK_QWEN3_TTS_ENABLED", "1").strip().lower()
        self._qwen3_tts_enabled = (
            bool(qwen3_tts_enabled)
            if qwen3_tts_enabled is not None
            else (env_qwen3 not in ("0", "false", "no", "off"))
        )
        self._qwen3_tts_model = (
            qwen3_tts_model if qwen3_tts_model is not None else os.environ.get("QWEN3_TTS_MODEL", QWEN3_TTS_DEFAULT_MODEL)
        ).strip() or QWEN3_TTS_DEFAULT_MODEL
        self._qwen3_tts_endpoint = (
            qwen3_tts_endpoint
            if qwen3_tts_endpoint is not None
            else os.environ.get("QWEN3_TTS_HTTP_ENDPOINT", QWEN3_TTS_DEFAULT_ENDPOINT)
        ).strip() or QWEN3_TTS_DEFAULT_ENDPOINT
        self._cosyvoice_hook = cosyvoice_hook
        self._doubao_tts_hook = doubao_tts_hook
        self._seed_tts_transport = seed_tts_transport
        self._on_error_callback = on_error_callback
        self._dashscope_api_key = (
            dashscope_api_key if dashscope_api_key is not None else os.environ.get("DASHSCOPE_API_KEY", "")
        ).strip()
        self._cosyvoice_model = (
            cosyvoice_model if cosyvoice_model is not None else os.environ.get("COSYVOICE_MODEL", COSYVOICE_V3_DEFAULT_MODEL)
        ).strip() or COSYVOICE_V3_DEFAULT_MODEL
        self._cosyvoice_endpoint = (
            cosyvoice_endpoint
            if cosyvoice_endpoint is not None
            else os.environ.get("COSYVOICE_HTTP_ENDPOINT", COSYVOICE_V3_DEFAULT_ENDPOINT)
        ).strip() or COSYVOICE_V3_DEFAULT_ENDPOINT
        self._volc_tts_token = volc_tts_token if volc_tts_token is not None else os.environ.get("VOLC_TTS_ACCESS_TOKEN", "")
        self._volc_tts_appid = volc_tts_appid if volc_tts_appid is not None else os.environ.get("VOLC_TTS_APP_ID", "")
        self._doubao_tts_api_key = (
            doubao_tts_api_key if doubao_tts_api_key is not None else os.environ.get("DOUBAO_TTS_API_KEY", "")
        ).strip()
        self._doubao_tts_resource_id = (
            doubao_tts_resource_id
            if doubao_tts_resource_id is not None
            else os.environ.get("DOUBAO_TTS_RESOURCE_ID", SEED_TTS_2_DEFAULT_RESOURCE_ID)
        ).strip() or SEED_TTS_2_DEFAULT_RESOURCE_ID

        # Hot in-memory LRU: cache_key -> (audio_bytes, provider_name)
        self._mem_cache: OrderedDict[str, Tuple[bytes, str]] = collections.OrderedDict()

        # Telemetry counters
        self.synthesis_calls: int = 0
        self.cache_hits: int = 0
        self.memory_hits: int = 0
        self.disk_hits: int = 0
        self.cache_misses: int = 0
        self.by_provider: Dict[str, int] = {}
        self.last_error: Optional[str] = None

    # ------------------------------------------------------------------------
    # Extension Hook Registration (Bailian CosyVoice / Volcengine Doubao TTS)
    # ------------------------------------------------------------------------

    def register_cosyvoice_hook(self, hook: SynthesizerHook) -> None:
        """Registers an Aliyun Bailian CosyVoice custom synthesis callable `(spoken_text, voice_id, rate) -> mp3_bytes`."""
        with self._lock:
            self._cosyvoice_hook = hook

    def register_doubao_tts_hook(self, hook: SynthesizerHook) -> None:
        """Registers a Volcengine Doubao TTS custom synthesis callable `(spoken_text, voice_id, rate) -> mp3_bytes`."""
        with self._lock:
            self._doubao_tts_hook = hook

    def clear_memory_cache(self) -> None:
        """Clears hot in-memory LRU while keeping `.tts_cache/` disk files intact."""
        with self._lock:
            self._mem_cache.clear()

    @property
    def cosyvoice_configured(self) -> bool:
        return bool(self._cosyvoice_hook or self._dashscope_api_key)

    def stats(self) -> Dict[str, Any]:
        with self._lock:
            disk_files = list(self.cache_dir.glob("*.mp3")) if self.cache_dir.is_dir() else []
            return {
                "provider_mode": self.provider_mode,
                "cache_dir": str(self.cache_dir),
                "memory_cached_items": len(self._mem_cache),
                "disk_cached_files": len(disk_files),
                "synthesis_calls": self.synthesis_calls,
                "cache_hits": self.cache_hits,
                "memory_hits": self.memory_hits,
                "disk_hits": self.disk_hits,
                "cache_misses": self.cache_misses,
                "by_provider": dict(self.by_provider),
                "qwen3_tts_configured": bool(
                    self._qwen3_tts_enabled and (self._qwen3_tts_hook or self._dashscope_api_key)
                ),
                "qwen3_tts_model": self._qwen3_tts_model,
                "cosyvoice_configured": bool(self._cosyvoice_hook or self._dashscope_api_key),
                "cosyvoice_model": self._cosyvoice_model,
                "doubao_tts_configured": bool(
                    self._doubao_tts_api_key
                    or self._seed_tts_transport
                    or self._doubao_tts_hook
                    or (self._volc_tts_token and self._volc_tts_appid)
                ),
                "seed_tts_2_configured": bool(self._doubao_tts_api_key or self._seed_tts_transport),
                "last_error": self.last_error,
            }

    # ------------------------------------------------------------------------
    # Cache Key & Disk / Memory LRU Operations
    # ------------------------------------------------------------------------

    @staticmethod
    def compute_cache_key(spoken_text: str, voice_id: str, rate: str = "+0%") -> str:
        payload = f"popbook_tts_v1|{voice_id}|{rate}|{spoken_text}".encode("utf-8")
        return hashlib.sha256(payload).hexdigest()

    @staticmethod
    def compute_qwen3_tts_cache_key(spoken_text: str, qwen_voice: str, rate: str = "+0%") -> str:
        payload = f"{QWEN3_TTS_DEFAULT_MODEL}|v1|{qwen_voice}|{spoken_text}|{rate}".encode("utf-8")
        return hashlib.sha256(payload).hexdigest()

    @staticmethod
    def compute_cosyvoice_cache_key(spoken_text: str, cosy_voice: str, rate: str = "+0%") -> str:
        payload = f"{COSYVOICE_V3_DEFAULT_MODEL}|{cosy_voice}|{spoken_text}|{rate}".encode("utf-8")
        return hashlib.sha256(payload).hexdigest()

    @staticmethod
    def compute_seed_cache_key(spoken_text: str, speaker_id: str, rate: str = "+0%") -> str:
        payload = f"seed-tts-2.0|{speaker_id}|{spoken_text}|{rate}".encode("utf-8")
        return hashlib.sha256(payload).hexdigest()

    def _should_use_qwen3_tts(self) -> bool:
        if self._edge_synthesizer is not None:
            return False
        if not self._qwen3_tts_enabled:
            return False
        if self.provider_mode in ("bailian_qwen3_tts", "qwen3_tts"):
            return True
        if self.provider_mode == "auto" and bool(self._dashscope_api_key or self._qwen3_tts_hook):
            # When an explicit cosyvoice_hook was injected without a qwen3 hook, respect CosyVoice test hook
            if self._cosyvoice_hook is not None and self._qwen3_tts_hook is None:
                return False
            return True
        return False

    def _should_use_cosyvoice(self) -> bool:
        if self._edge_synthesizer is not None:
            return False
        if self.provider_mode in ("bailian_cosyvoice", "cosyvoice"):
            return True
        if self.provider_mode == "auto" and bool(self._dashscope_api_key or self._cosyvoice_hook):
            return True
        return False

    def _should_use_seed_tts_2(self) -> bool:
        if self._edge_synthesizer is not None:
            return False
        if self.provider_mode in ("volc_seed_tts_2", "seed_tts_2"):
            return True
        if self.provider_mode == "auto" and bool(self._doubao_tts_api_key or self._seed_tts_transport):
            return True
        return False

    def _get_inflight_lock(self, cache_key: str) -> threading.Lock:
        with self._lock:
            lock = self._key_locks.get(cache_key)
            if lock is None:
                lock = threading.Lock()
                # Bound key_locks dict size to prevent unbounded growth
                if len(self._key_locks) > 2048:
                    self._key_locks.clear()
                self._key_locks[cache_key] = lock
            return lock

    def _put_memory_lru(self, cache_key: str, audio_bytes: bytes, provider: str) -> None:
        with self._lock:
            self._mem_cache[cache_key] = (audio_bytes, provider)
            self._mem_cache.move_to_end(cache_key)
            while len(self._mem_cache) > self.max_memory_entries:
                self._mem_cache.popitem(last=False)

    def _lookup_cache(
        self,
        cache_key: str,
        voice_id: str,
        rate: str,
        spoken_text: str,
        t0: float,
        disk_provider_label: str = "disk_cache",
    ) -> Optional[TTSResult]:
        mp3_path = self.cache_dir / f"{cache_key}.mp3"

        # 1. Sub-millisecond Memory LRU check
        with self._lock:
            mem_entry = self._mem_cache.get(cache_key)
            if mem_entry is not None:
                audio_bytes, provider = mem_entry
                self._mem_cache.move_to_end(cache_key)
                self.cache_hits += 1
                self.memory_hits += 1
                return TTSResult(
                    audio_bytes=audio_bytes,
                    content_type=detect_audio_content_type(audio_bytes),
                    cache_hit=True,
                    cache_layer="memory_lru",
                    cache_key=cache_key,
                    cache_path=str(mp3_path) if mp3_path.exists() else None,
                    voice_id=voice_id,
                    rate=rate,
                    spoken_text=spoken_text,
                    provider=provider,
                    latency_ms=round((time.perf_counter() - t0) * 1000.0, 3),
                )

        # 2. Sub-5ms Disk `.tts_cache/` File LRU check
        if mp3_path.is_file():
            try:
                audio_bytes = mp3_path.read_bytes()
                if audio_bytes:
                    now = time.time()
                    try:
                        os.utime(mp3_path, (now, now))
                    except OSError:
                        pass
                    self._put_memory_lru(cache_key, audio_bytes, disk_provider_label)
                    with self._lock:
                        self.cache_hits += 1
                        self.disk_hits += 1
                    return TTSResult(
                        audio_bytes=audio_bytes,
                        content_type=detect_audio_content_type(audio_bytes),
                        cache_hit=True,
                        cache_layer="disk_lru",
                        cache_key=cache_key,
                        cache_path=str(mp3_path),
                        voice_id=voice_id,
                        rate=rate,
                        spoken_text=spoken_text,
                        provider=disk_provider_label,
                        latency_ms=round((time.perf_counter() - t0) * 1000.0, 3),
                    )
            except OSError:
                pass

        return None

    def _persist_to_disk_lru(self, cache_key: str, audio_bytes: bytes) -> Path:
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        final_path = self.cache_dir / f"{cache_key}.mp3"
        tmp_path = self.cache_dir / f".{cache_key}.{uuid.uuid4().hex[:8]}.tmp"
        try:
            tmp_path.write_bytes(audio_bytes)
            os.replace(tmp_path, final_path)
        finally:
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass

        # Enforce Disk LRU max entries by mtime
        try:
            mp3_files = list(self.cache_dir.glob("*.mp3"))
            if len(mp3_files) > self.max_disk_entries:
                mp3_files.sort(key=lambda p: p.stat().st_mtime)
                excess = len(mp3_files) - self.max_disk_entries
                for old_file in mp3_files[:excess]:
                    if old_file != final_path:
                        try:
                            old_file.unlink()
                        except OSError:
                            pass
        except OSError:
            pass

        return final_path

    # ------------------------------------------------------------------------
    # Neural Provider Adapters (Edge-TTS Async / CLI, CosyVoice, Doubao, Stub)
    # ------------------------------------------------------------------------

    async def _synthesize_edge_tts_async(self, spoken_text: str, voice_id: str, rate: str) -> bytes:
        import edge_tts  # type: ignore

        comm = edge_tts.Communicate(
            spoken_text,
            voice=voice_id,
            rate=rate,
            connect_timeout=max(3, int(self.edge_timeout_sec)),
            receive_timeout=max(5, int(self.edge_timeout_sec * 2)),
        )
        buf = bytearray()
        async for chunk in comm.stream():
            if chunk.get("type") == "audio" and chunk.get("data"):
                buf.extend(chunk["data"])
        if not buf:
            raise RuntimeError("edge_tts returned empty audio stream")
        return bytes(buf)

    def _synthesize_edge_tts_python(self, spoken_text: str, voice_id: str, rate: str) -> bytes:
        if self._edge_synthesizer is not None:
            data = self._edge_synthesizer(spoken_text, voice_id, rate)
            if not data:
                raise RuntimeError("Custom edge_synthesizer returned empty bytes")
            return data

        def _run_in_fresh_loop() -> bytes:
            return asyncio.run(
                asyncio.wait_for(
                    self._synthesize_edge_tts_async(spoken_text, voice_id, rate),
                    timeout=self.edge_timeout_sec,
                )
            )

        try:
            asyncio.get_running_loop()
            running_in_loop = True
        except RuntimeError:
            running_in_loop = False

        if running_in_loop:
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
                return pool.submit(_run_in_fresh_loop).result(timeout=self.edge_timeout_sec + 2.0)
        return _run_in_fresh_loop()

    def _synthesize_edge_tts_cli(self, spoken_text: str, voice_id: str, rate: str) -> bytes:
        cli_bin = shutil.which("edge-tts")
        user_cli = Path.home() / "Library/Python/3.9/bin/edge-tts"
        if not cli_bin and user_cli.is_file():
            cli_bin = str(user_cli)

        with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
            tmp_media = Path(tf.name)

        try:
            if cli_bin:
                cmd = [cli_bin, "--voice", voice_id, f"--rate={rate}", "--text", spoken_text, "--write-media", str(tmp_media)]
            else:
                cmd = [
                    sys.executable,
                    "-m",
                    "edge_tts",
                    "--voice",
                    voice_id,
                    f"--rate={rate}",
                    "--text",
                    spoken_text,
                    "--write-media",
                    str(tmp_media),
                ]
            subprocess.run(cmd, check=True, capture_output=True, timeout=self.edge_timeout_sec)
            data = tmp_media.read_bytes()
            if not data:
                raise RuntimeError("edge-tts CLI produced 0-byte file")
            return data
        finally:
            if tmp_media.exists():
                try:
                    tmp_media.unlink()
                except OSError:
                    pass

    def _pace_qwen3_launch(self, min_interval_sec: float = 0.22) -> None:
        with self._qwen3_pace_lock:
            now = time.monotonic()
            wait_sec = self._qwen3_last_launch_monotonic + min_interval_sec - now
            if wait_sec > 0:
                time.sleep(wait_sec)
            self._qwen3_last_launch_monotonic = time.monotonic()

    def _synthesize_qwen3_tts(self, spoken_text: str, voice_id: str, rate: str) -> bytes:
        qwen_voice = (
            voice_id
            if voice_id in ("Cherry", "Serena", "Ethan", "Momo", "Bella", "Vivian", "Kai")
            else QWEN3_TTS_PERSONAS.get(voice_id.lower(), "Cherry")
        )
        natural_text = polish_natural_chinese_tts_text(spoken_text)
        if self._qwen3_tts_hook is not None:
            data = self._qwen3_tts_hook(natural_text, qwen_voice, rate)
            if not data:
                raise RuntimeError("Bailian Qwen3-TTS hook returned empty audio")
            return data

        if not self._dashscope_api_key:
            raise RuntimeError("Bailian Qwen3-TTS API key/hook not configured")

        endpoint = self._qwen3_tts_endpoint or QWEN3_TTS_DEFAULT_ENDPOINT
        payload = json.dumps(
            {
                "model": self._qwen3_tts_model or QWEN3_TTS_DEFAULT_MODEL,
                "input": {
                    "text": natural_text,
                    "voice": qwen_voice,
                    "language_type": "Chinese",
                },
            },
            ensure_ascii=False,
        ).encode("utf-8")
        # Tight per-attempt timeout avoids 15s upstream hangs; semaphore(2) + 1 retry prevents HTTP 429 bursts.
        timeout_sec = min(8.5, max(6.0, float(self.edge_timeout_sec)))
        last_exc: Optional[Exception] = None

        with self._qwen3_semaphore:
            for attempt in range(2):
                self._pace_qwen3_launch()
                req = urllib.request.Request(
                    endpoint,
                    data=payload,
                    headers={
                        "Authorization": f"Bearer {self._dashscope_api_key}",
                        "Content-Type": "application/json",
                    },
                    method="POST",
                )
                try:
                    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                        ctype = (resp.headers.get("Content-Type", "") or "").lower()
                        raw = resp.read()
                        if "audio" in ctype:
                            if len(raw) <= 200:
                                raise RuntimeError(
                                    f"Bailian Qwen3-TTS returned insufficient audio bytes ({len(raw)}B)"
                                )
                            return raw
                        parsed = json.loads(raw.decode("utf-8"))

                    output = parsed.get("output") if isinstance(parsed, dict) else None
                    audio_field = output.get("audio") if isinstance(output, dict) else None

                    audio_bytes: Optional[bytes] = None
                    if isinstance(audio_field, dict):
                        audio_url = audio_field.get("url")
                        audio_data = audio_field.get("data")
                        if isinstance(audio_url, str) and audio_url.strip():
                            url_req = urllib.request.Request(audio_url.strip(), method="GET")
                            with urllib.request.urlopen(url_req, timeout=timeout_sec) as audio_resp:
                                audio_bytes = audio_resp.read()
                        elif isinstance(audio_data, str) and audio_data.strip():
                            audio_bytes = base64.b64decode(audio_data)
                    elif isinstance(audio_field, str) and audio_field.strip():
                        stripped = audio_field.strip()
                        if stripped.startswith(("http://", "https://")):
                            url_req = urllib.request.Request(stripped, method="GET")
                            with urllib.request.urlopen(url_req, timeout=timeout_sec) as audio_resp:
                                audio_bytes = audio_resp.read()
                        else:
                            audio_bytes = base64.b64decode(stripped)

                    if audio_bytes is not None:
                        if len(audio_bytes) <= 200:
                            raise RuntimeError(
                                f"Bailian Qwen3-TTS returned insufficient audio bytes ({len(audio_bytes)}B)"
                            )
                        return audio_bytes

                    err_code = parsed.get("code") if isinstance(parsed, dict) else None
                    err_msg = parsed.get("message") if isinstance(parsed, dict) else None
                    raise RuntimeError(f"Bailian Qwen3-TTS returned no audio (code={err_code}, message={err_msg})")
                except urllib.error.HTTPError as exc:
                    last_exc = exc
                    if attempt == 0 and exc.code in (429, 500, 502, 503, 504):
                        time.sleep(0.55)
                        continue
                    raise
                except (TimeoutError, urllib.error.URLError, OSError) as exc:
                    last_exc = exc
                    if attempt == 0:
                        time.sleep(0.45)
                        continue
                    raise

        raise RuntimeError(f"Bailian Qwen3-TTS failed after retry: {last_exc}")

    def _synthesize_cosyvoice(self, spoken_text: str, voice_id: str, rate: str) -> bytes:
        cosy_voice = (
            voice_id
            if voice_id in ("longxiaoxia_v3", "longxiaochun_v3", "longanyang")
            else COSYVOICE_V3_PERSONAS.get(
                voice_id.lower(), COSYVOICE_MODEL_Voices.get(voice_id, "longxiaoxia_v3")
            )
        )
        if self._cosyvoice_hook is not None:
            data = self._cosyvoice_hook(spoken_text, cosy_voice, rate)
            if not data:
                raise RuntimeError("Bailian CosyVoice hook returned empty audio")
            return data

        if not self._dashscope_api_key:
            raise RuntimeError("Bailian CosyVoice API key/hook not configured")

        endpoint = self._cosyvoice_endpoint or COSYVOICE_V3_DEFAULT_ENDPOINT
        payload = json.dumps(
            {
                "model": self._cosyvoice_model or COSYVOICE_V3_DEFAULT_MODEL,
                "input": {
                    "text": spoken_text,
                    "voice": cosy_voice,
                    "format": "mp3",
                    "sample_rate": 24000,
                },
            },
            ensure_ascii=False,
        ).encode("utf-8")
        req = urllib.request.Request(
            endpoint,
            data=payload,
            headers={
                "Authorization": f"Bearer {self._dashscope_api_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        timeout_sec = max(8.0, self.edge_timeout_sec)
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            ctype = (resp.headers.get("Content-Type", "") or "").lower()
            raw = resp.read()
            if "audio" in ctype:
                if len(raw) <= 200:
                    raise RuntimeError(f"Bailian CosyVoice returned insufficient audio bytes ({len(raw)}B)")
                return raw
            parsed = json.loads(raw.decode("utf-8"))

        output = parsed.get("output") if isinstance(parsed, dict) else None
        audio_field = output.get("audio") if isinstance(output, dict) else None

        audio_bytes: Optional[bytes] = None
        if isinstance(audio_field, dict):
            audio_url = audio_field.get("url")
            audio_data = audio_field.get("data")
            if isinstance(audio_url, str) and audio_url.strip():
                url_req = urllib.request.Request(audio_url.strip(), method="GET")
                with urllib.request.urlopen(url_req, timeout=timeout_sec) as audio_resp:
                    audio_bytes = audio_resp.read()
            elif isinstance(audio_data, str) and audio_data.strip():
                audio_bytes = base64.b64decode(audio_data)
        elif isinstance(audio_field, str) and audio_field.strip():
            stripped = audio_field.strip()
            if stripped.startswith(("http://", "https://")):
                url_req = urllib.request.Request(stripped, method="GET")
                with urllib.request.urlopen(url_req, timeout=timeout_sec) as audio_resp:
                    audio_bytes = audio_resp.read()
            else:
                audio_bytes = base64.b64decode(stripped)

        if audio_bytes is not None:
            if len(audio_bytes) <= 200:
                raise RuntimeError(f"Bailian CosyVoice returned insufficient MP3 bytes ({len(audio_bytes)}B)")
            return audio_bytes

        err_code = parsed.get("code") if isinstance(parsed, dict) else None
        err_msg = parsed.get("message") if isinstance(parsed, dict) else None
        raise RuntimeError(f"Unexpected CosyVoice response (code={err_code}, message={err_msg})")

    def _synthesize_seed_tts_2(
        self,
        spoken_text: str,
        speaker_id: str,
        context_texts: List[str],
        norm_rate: str,
    ) -> bytes:
        if not self._doubao_tts_api_key and self._seed_tts_transport is None:
            raise RuntimeError("Volcengine Seed-TTS 2.0 API key not configured")

        endpoint = os.environ.get("DOUBAO_TTS_V3_ENDPOINT", SEED_TTS_2_ENDPOINT)
        headers = {
            "X-Api-Key": self._doubao_tts_api_key,
            "X-Api-Resource-Id": self._doubao_tts_resource_id or SEED_TTS_2_DEFAULT_RESOURCE_ID,
            "Content-Type": "application/json",
        }
        speech_rate = compute_seed_speech_rate(norm_rate)
        additions_str = json.dumps(
            {
                "disable_markdown_filter": True,
                "context_texts": list(context_texts),
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
        payload_dict: Dict[str, Any] = {
            "user": {"uid": "popbook_tutor"},
            "req_params": {
                "text": spoken_text,
                "speaker": speaker_id,
                "audio_params": {
                    "format": "mp3",
                    "sample_rate": 24000,
                    "speech_rate": speech_rate,
                },
                "additions": additions_str,
            },
        }

        timeout_sec = max(8.0, self.edge_timeout_sec)
        if self._seed_tts_transport is not None:
            raw_resp = self._seed_tts_transport(endpoint, headers, payload_dict, timeout_sec)
            stream_text = raw_resp.decode("utf-8") if isinstance(raw_resp, (bytes, bytearray)) else str(raw_resp)
        else:
            req = urllib.request.Request(
                endpoint,
                data=json.dumps(payload_dict, ensure_ascii=False).encode("utf-8"),
                headers=headers,
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                stream_text = resp.read().decode("utf-8", errors="replace")

        audio_buf = bytearray()
        for raw_line in stream_text.splitlines():
            line = raw_line.strip()
            if not line:
                continue
            obj = json.loads(line)
            code = obj.get("code")
            if code not in (None, 0, 20000000):
                raise RuntimeError(f"Seed-TTS 2.0 returned error code={code}: {obj.get('message', obj)}")
            b64_chunk = obj.get("data")
            if b64_chunk:
                audio_buf.extend(base64.b64decode(b64_chunk))

        audio_bytes = bytes(audio_buf)
        if len(audio_bytes) <= 200:
            raise RuntimeError(f"Seed-TTS 2.0 returned insufficient MP3 bytes ({len(audio_bytes)}B)")
        return audio_bytes

    def _synthesize_doubao_tts(self, spoken_text: str, voice_id: str, rate: str) -> bytes:
        if self._doubao_tts_hook is not None:
            data = self._doubao_tts_hook(spoken_text, voice_id, rate)
            if not data:
                raise RuntimeError("Volcengine Doubao TTS hook returned empty audio")
            return data

        if not (self._volc_tts_token and self._volc_tts_appid):
            raise RuntimeError("Volcengine Doubao TTS credentials/hook not configured")

        endpoint = os.environ.get("VOLC_TTS_HTTP_ENDPOINT", "https://openspeech.bytedance.com/api/v1/tts")
        doubao_voice = DOUBAO_TTS_VOICES.get(voice_id, "BV700_streaming")
        payload = json.dumps(
            {
                "app": {"appid": self._volc_tts_appid, "token": self._volc_tts_token, "cluster": "volcano_tts"},
                "user": {"uid": "popbook_server"},
                "audio": {"voice_type": doubao_voice, "encoding": "mp3", "speed_ratio": 1.0},
                "request": {
                    "reqid": str(uuid.uuid4()),
                    "text": spoken_text,
                    "text_type": "plain",
                    "operation": "query",
                },
            }
        ).encode("utf-8")
        req = urllib.request.Request(
            endpoint,
            data=payload,
            headers={
                "Authorization": f"Bearer;{self._volc_tts_token}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=self.edge_timeout_sec) as resp:
            parsed = json.loads(resp.read().decode("utf-8"))
            audio_b64 = parsed.get("data")
            if audio_b64:
                return base64.b64decode(audio_b64)
            raise RuntimeError(f"Volcengine Doubao TTS error: {parsed.get('message', parsed)}")

    def _run_provider_chain(self, spoken_text: str, voice_id: str, rate: str) -> Tuple[bytes, str]:
        mode = self.provider_mode
        errors: List[str] = []

        if mode == "stub":
            return build_silent_mp3_bytes(spoken_text, voice_id), "offline_mp3_stub"

        chain: List[Tuple[str, Callable[[str, str, str], bytes]]] = []
        if mode == "bailian_cosyvoice":
            chain.append(("bailian_cosyvoice", self._synthesize_cosyvoice))
        elif mode == "volc_doubao_tts":
            chain.append(("volc_doubao_tts", self._synthesize_doubao_tts))
        else:
            # Default ("auto" or "edge_tts"): prioritize edge-tts Python async, then CLI, then doubao hook
            chain.append(("edge_tts", self._synthesize_edge_tts_python))
            if self._edge_synthesizer is None:
                chain.append(("edge_tts_cli", self._synthesize_edge_tts_cli))
            if mode == "auto":
                if self._doubao_tts_hook is not None:
                    chain.append(("volc_doubao_tts", self._synthesize_doubao_tts))

        for provider_name, fn in chain:
            try:
                audio = fn(spoken_text, voice_id, rate)
                if audio:
                    return audio, provider_name
            except Exception as exc:
                errors.append(f"{provider_name}: {exc}")

        err_summary = "; ".join(errors) if errors else f"No provider matched mode={mode!r}"
        with self._lock:
            self.last_error = err_summary
        if self._on_error_callback is not None:
            try:
                self._on_error_callback("edge_tts_chain_degraded", voice_id, spoken_text[:80], err_summary)
            except Exception:
                pass

        if self.allow_stub_fallback:
            return build_silent_mp3_bytes(spoken_text, voice_id), "offline_mp3_stub"

        raise RuntimeError(f"All TTS providers failed ({err_summary})")

    # ------------------------------------------------------------------------
    # Public Synchronous & Asynchronous Synthesis APIs
    # ------------------------------------------------------------------------

    def synthesize(
        self,
        text: str,
        voice: Optional[str] = DEFAULT_VOICE_ALIAS,
        rate: Optional[Union[str, float, int]] = "+0%",
    ) -> TTSResult:
        t0 = time.perf_counter()
        if not isinstance(text, str) or not text.strip():
            raise ValueError("Parameter 'text' is required and must not be empty")
        if len(text) > MAX_TTS_TEXT_LENGTH:
            raise ValueError(f"Parameter 'text' exceeds maximum length of {MAX_TTS_TEXT_LENGTH} characters")

        edge_voice_id = resolve_voice_id(voice)
        norm_rate = normalize_tts_rate(rate)
        spoken_text = to_spoken_text_py(text)
        if not spoken_text:
            raise ValueError("Sanitized spoken text is empty")

        # Priority 0: Aliyun Bailian Qwen3-TTS-Flash (lifelike smiling human teacher: Cherry / Serena / Ethan)
        if self._should_use_qwen3_tts():
            qwen_voice = resolve_qwen3_tts_voice(voice)
            qwen_cache_key = self.compute_qwen3_tts_cache_key(spoken_text, qwen_voice, norm_rate)
            cached_qwen = self._lookup_cache(
                qwen_cache_key,
                qwen_voice,
                norm_rate,
                spoken_text,
                t0,
                disk_provider_label="bailian_qwen3_tts",
            )
            if cached_qwen is not None:
                return cached_qwen

            qwen_lock = self._get_inflight_lock(qwen_cache_key)
            with qwen_lock:
                cached_qwen_again = self._lookup_cache(
                    qwen_cache_key,
                    qwen_voice,
                    norm_rate,
                    spoken_text,
                    t0,
                    disk_provider_label="bailian_qwen3_tts",
                )
                if cached_qwen_again is not None:
                    return cached_qwen_again

                try:
                    qwen_bytes = self._synthesize_qwen3_tts(spoken_text, qwen_voice, norm_rate)
                    saved_qwen_path = self._persist_to_disk_lru(qwen_cache_key, qwen_bytes)
                    self._put_memory_lru(qwen_cache_key, qwen_bytes, "bailian_qwen3_tts")
                    with self._lock:
                        self.synthesis_calls += 1
                        self.cache_misses += 1
                        self.by_provider["bailian_qwen3_tts"] = self.by_provider.get("bailian_qwen3_tts", 0) + 1
                    return TTSResult(
                        audio_bytes=qwen_bytes,
                        content_type=detect_audio_content_type(qwen_bytes),
                        cache_hit=False,
                        cache_layer="none",
                        cache_key=qwen_cache_key,
                        cache_path=str(saved_qwen_path),
                        voice_id=qwen_voice,
                        rate=norm_rate,
                        spoken_text=spoken_text,
                        provider="bailian_qwen3_tts",
                        latency_ms=round((time.perf_counter() - t0) * 1000.0, 3),
                    )
                except Exception as exc:
                    with self._lock:
                        self.last_error = f"bailian_qwen3_tts: {exc}"
                    if self._on_error_callback is not None:
                        try:
                            self._on_error_callback(
                                "qwen3_tts_degraded",
                                qwen_voice,
                                spoken_text[:80],
                                str(exc),
                            )
                        except Exception:
                            pass
                    if self.provider_mode in ("bailian_qwen3_tts", "qwen3_tts"):
                        if not self.allow_stub_fallback:
                            raise RuntimeError(f"Bailian Qwen3-TTS synthesis failed: {exc}") from exc
                    # In 'auto' mode, seamlessly fall through to CosyVoice v3 Flash below!

        # Priority 1: Aliyun Bailian CosyVoice v3 Flash (24kHz warm teacher voice) with isolated SHA-256 cache key
        if self._should_use_cosyvoice():
            cosy_voice = resolve_cosyvoice_voice(voice)
            cosy_cache_key = self.compute_cosyvoice_cache_key(spoken_text, cosy_voice, norm_rate)
            cached_cosy = self._lookup_cache(
                cosy_cache_key,
                cosy_voice,
                norm_rate,
                spoken_text,
                t0,
                disk_provider_label="bailian_cosyvoice",
            )
            if cached_cosy is not None:
                return cached_cosy

            cosy_lock = self._get_inflight_lock(cosy_cache_key)
            with cosy_lock:
                cached_cosy_again = self._lookup_cache(
                    cosy_cache_key,
                    cosy_voice,
                    norm_rate,
                    spoken_text,
                    t0,
                    disk_provider_label="bailian_cosyvoice",
                )
                if cached_cosy_again is not None:
                    return cached_cosy_again

                try:
                    cosy_bytes = self._synthesize_cosyvoice(spoken_text, cosy_voice, norm_rate)
                    saved_cosy_path = self._persist_to_disk_lru(cosy_cache_key, cosy_bytes)
                    self._put_memory_lru(cosy_cache_key, cosy_bytes, "bailian_cosyvoice")
                    with self._lock:
                        self.synthesis_calls += 1
                        self.cache_misses += 1
                        self.by_provider["bailian_cosyvoice"] = self.by_provider.get("bailian_cosyvoice", 0) + 1
                    return TTSResult(
                        audio_bytes=cosy_bytes,
                        content_type="audio/mpeg",
                        cache_hit=False,
                        cache_layer="none",
                        cache_key=cosy_cache_key,
                        cache_path=str(saved_cosy_path),
                        voice_id=cosy_voice,
                        rate=norm_rate,
                        spoken_text=spoken_text,
                        provider="bailian_cosyvoice",
                        latency_ms=round((time.perf_counter() - t0) * 1000.0, 3),
                    )
                except Exception as exc:
                    with self._lock:
                        self.last_error = f"bailian_cosyvoice: {exc}"
                    if self._on_error_callback is not None:
                        try:
                            self._on_error_callback(
                                "cosyvoice_degraded",
                                cosy_voice,
                                spoken_text[:80],
                                str(exc),
                            )
                        except Exception:
                            pass
                    if self.provider_mode in ("bailian_cosyvoice", "cosyvoice"):
                        if not self.allow_stub_fallback:
                            raise RuntimeError(f"Bailian CosyVoice synthesis failed: {exc}") from exc
                        stub_bytes = build_silent_mp3_bytes(spoken_text, edge_voice_id)
                        with self._lock:
                            self.synthesis_calls += 1
                            self.cache_misses += 1
                            self.by_provider["offline_mp3_stub"] = self.by_provider.get("offline_mp3_stub", 0) + 1
                        return TTSResult(
                            audio_bytes=stub_bytes,
                            content_type="audio/mpeg",
                            cache_hit=False,
                            cache_layer="none",
                            cache_key=cosy_cache_key,
                            cache_path=None,
                            voice_id=edge_voice_id,
                            rate=norm_rate,
                            spoken_text=spoken_text,
                            provider="offline_mp3_stub",
                            latency_ms=round((time.perf_counter() - t0) * 1000.0, 3),
                        )
                    # In 'auto' mode, seamlessly fall through to Seed-TTS / Edge-TTS / stub fallback below

        # Priority 2: Volcengine Doubao Seed-TTS 2.0 with isolated SHA-256 cache key
        if self._should_use_seed_tts_2():
            speaker_id, context_texts = resolve_seed_tts_persona(voice)
            seed_cache_key = self.compute_seed_cache_key(spoken_text, speaker_id, norm_rate)
            cached_seed = self._lookup_cache(
                seed_cache_key,
                speaker_id,
                norm_rate,
                spoken_text,
                t0,
                disk_provider_label="volc_seed_tts_2",
            )
            if cached_seed is not None:
                return cached_seed

            seed_lock = self._get_inflight_lock(seed_cache_key)
            with seed_lock:
                cached_seed_again = self._lookup_cache(
                    seed_cache_key,
                    speaker_id,
                    norm_rate,
                    spoken_text,
                    t0,
                    disk_provider_label="volc_seed_tts_2",
                )
                if cached_seed_again is not None:
                    return cached_seed_again

                try:
                    seed_bytes = self._synthesize_seed_tts_2(
                        spoken_text, speaker_id, context_texts, norm_rate
                    )
                    saved_seed_path = self._persist_to_disk_lru(seed_cache_key, seed_bytes)
                    self._put_memory_lru(seed_cache_key, seed_bytes, "volc_seed_tts_2")
                    with self._lock:
                        self.synthesis_calls += 1
                        self.cache_misses += 1
                        self.by_provider["volc_seed_tts_2"] = self.by_provider.get("volc_seed_tts_2", 0) + 1
                    return TTSResult(
                        audio_bytes=seed_bytes,
                        content_type="audio/mpeg",
                        cache_hit=False,
                        cache_layer="none",
                        cache_key=seed_cache_key,
                        cache_path=str(saved_seed_path),
                        voice_id=speaker_id,
                        rate=norm_rate,
                        spoken_text=spoken_text,
                        provider="volc_seed_tts_2",
                        latency_ms=round((time.perf_counter() - t0) * 1000.0, 3),
                    )
                except Exception as exc:
                    with self._lock:
                        self.last_error = f"volc_seed_tts_2: {exc}"
                    if self._on_error_callback is not None:
                        try:
                            self._on_error_callback(
                                "seed_tts_2_degraded",
                                speaker_id,
                                spoken_text[:80],
                                str(exc),
                            )
                        except Exception:
                            pass
                    if self.provider_mode in ("volc_seed_tts_2", "seed_tts_2") and not self.allow_stub_fallback:
                        raise RuntimeError(f"Seed-TTS 2.0 synthesis failed: {exc}") from exc
                    # In 'auto' mode, seamlessly fall through to Edge-TTS / offline stub fallback below

        cache_key = self.compute_cache_key(spoken_text, edge_voice_id, norm_rate)

        # Fast path (< 5ms): Memory or Disk `.tts_cache/` hit without acquiring synthesis lock
        cached = self._lookup_cache(cache_key, edge_voice_id, norm_rate, spoken_text, t0)
        if cached is not None:
            return cached

        # Single-flight per-key lock prevents duplicate synthesis on concurrent requests
        key_lock = self._get_inflight_lock(cache_key)
        with key_lock:
            cached_again = self._lookup_cache(cache_key, edge_voice_id, norm_rate, spoken_text, t0)
            if cached_again is not None:
                return cached_again

            audio_bytes, provider_used = self._run_provider_chain(spoken_text, edge_voice_id, norm_rate)
            saved_path = self._persist_to_disk_lru(cache_key, audio_bytes)
            self._put_memory_lru(cache_key, audio_bytes, provider_used)

            with self._lock:
                self.synthesis_calls += 1
                self.cache_misses += 1
                self.by_provider[provider_used] = self.by_provider.get(provider_used, 0) + 1

            return TTSResult(
                audio_bytes=audio_bytes,
                content_type="audio/mpeg",
                cache_hit=False,
                cache_layer="none",
                cache_key=cache_key,
                cache_path=str(saved_path),
                voice_id=edge_voice_id,
                rate=norm_rate,
                spoken_text=spoken_text,
                provider=provider_used,
                latency_ms=round((time.perf_counter() - t0) * 1000.0, 3),
            )

    async def synthesize_async(
        self,
        text: str,
        voice: Optional[str] = DEFAULT_VOICE_ALIAS,
        rate: Optional[Union[str, float, int]] = "+0%",
    ) -> TTSResult:
        loop = asyncio.get_running_loop()
        return await loop.run_in_executor(None, self.synthesize, text, voice, rate)
