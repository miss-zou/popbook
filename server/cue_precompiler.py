"""
双轨语音可信预编译器（M1-003）——与 `src/core/avCompiler/cuePrecompiler.ts` 同源镜像。

输入 `markedSpokenText`（内联 `<cue>`）→ 输出 `cleanText`（唯一送往 TTS 的文本）与每个 cue 的
Unicode **码点**半开区间 `[start_codepoint, end_codepoint)`。Python `str` 的下标天然就是码点，
与 TS 侧按码点计数的实现逐向量对拍（见 `test_cue_precompiler.py` 与 `cuePrecompiler.test.ts`）。

TTS 前发音规范化硬门禁错误码：
- ``CUE_TAG_INVALID``          未闭合 / 嵌套 / 多余闭合 / 空区间 / 非法属性 / 非法 id / 游离 `<` `>`
- ``DUPLICATE_CUE_ID``         cueId 重复
- ``UNNORMALIZED_MATH_SYMBOL`` 残留裸数学符号或阿拉伯数字
- ``DISPLAY_SUBTITLES_INVALID``字幕稿为空 / 混入 `<cue>` / `$` 不成对

本模块只做文本层确定性计算，不含任何按字数比例推算时间的逻辑。
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

CUE_TAG_INVALID = "CUE_TAG_INVALID"
DUPLICATE_CUE_ID = "DUPLICATE_CUE_ID"
UNNORMALIZED_MATH_SYMBOL = "UNNORMALIZED_MATH_SYMBOL"
DISPLAY_SUBTITLES_INVALID = "DISPLAY_SUBTITLES_INVALID"

_TAG_CANDIDATE_RE = re.compile(r"</?cue(?=[ \t\r\n/>])[^<>]*>")
_CLOSE_TAG_RE = re.compile(r"</cue[ \t\r\n]*>")
_ATTR_ID_RE = re.compile(r"[ \t\r\n]+id[ \t\r\n]*=[ \t\r\n]*(?:\"([^\"]*)\"|'([^']*)')[ \t\r\n]*")
_CUE_ID_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_-]{0,63}")


@dataclass
class CueGateIssue:
    code: str
    message: str
    index: int
    snippet: Optional[str] = None
    cue_id: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        out: Dict[str, Any] = {"code": self.code, "message": self.message, "index": self.index}
        if self.snippet is not None:
            out["snippet"] = self.snippet
        if self.cue_id is not None:
            out["cueId"] = self.cue_id
        return out


@dataclass
class PrecompiledCue:
    cue_id: str
    kind: str  # "point" | "range"
    start_codepoint: int
    end_codepoint: int
    text: str

    def to_dict(self) -> Dict[str, Any]:
        return {
            "cueId": self.cue_id,
            "kind": self.kind,
            "startCodepoint": self.start_codepoint,
            "endCodepoint": self.end_codepoint,
            "text": self.text,
        }


@dataclass
class CuePrecompileResult:
    ok: bool
    clean_text: str
    codepoint_length: int
    cues: List[PrecompiledCue] = field(default_factory=list)
    issues: List[CueGateIssue] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "ok": self.ok,
            "cleanText": self.clean_text,
            "codepointLength": self.codepoint_length,
            "cues": [c.to_dict() for c in self.cues],
            "issues": [i.to_dict() for i in self.issues],
        }


class CuePrecompileError(ValueError):
    def __init__(self, issues: List[CueGateIssue]) -> None:
        first = issues[0]
        super().__init__(f"{first.code}: {first.message}")
        self.code = first.code
        self.issues = issues


def _parse_tag(tag: str) -> Tuple[str, Optional[str], Optional[str]]:
    """返回 (kind, id, error)；kind ∈ open|self|close。"""
    if tag.startswith("</"):
        if _CLOSE_TAG_RE.fullmatch(tag):
            return "close", None, None
        return "close", None, "closing tag must be exactly </cue>"
    inner = tag[len("<cue"): len(tag) - 1]
    is_self = False
    trimmed = inner.rstrip(" \t\r\n")
    if trimmed.endswith("/"):
        is_self = True
        inner = trimmed[:-1]
    kind = "self" if is_self else "open"
    m = _ATTR_ID_RE.fullmatch(inner)
    if not m:
        return kind, None, 'cue tag must carry exactly one attribute: id="..."'
    cue_id = m.group(1) if m.group(1) is not None else (m.group(2) or "")
    if not _CUE_ID_RE.fullmatch(cue_id):
        return kind, None, f"illegal cue id {_js_quote(cue_id)}"
    return kind, cue_id, None


def _js_quote(s: str) -> str:
    """与 JS `JSON.stringify` 对字符串的输出一致（ensure_ascii=False）。"""
    import json

    return json.dumps(s, ensure_ascii=False)


def precompile_marked_spoken_text(marked_spoken_text: str) -> CuePrecompileResult:
    s = marked_spoken_text
    issues: List[CueGateIssue] = []
    out: List[str] = []
    cues: List[Optional[PrecompiledCue]] = []
    seen = set()
    open_cue: Optional[Dict[str, int]] = None
    open_id = ""
    i = 0
    n = len(s)

    while i < n:
        ch = s[i]
        if ch == "<":
            m = _TAG_CANDIDATE_RE.match(s, i)
            if not m:
                issues.append(
                    CueGateIssue(
                        CUE_TAG_INVALID,
                        "illegal '<' (only <cue id=\"..\"/>, <cue id=\"..\">, </cue> are allowed)",
                        i,
                    )
                )
                i += 1
                continue
            tag = m.group(0)
            kind, cue_id, error = _parse_tag(tag)
            clean_cp = len(out)
            if error:
                issues.append(CueGateIssue(CUE_TAG_INVALID, error, i, snippet=tag))
            elif kind == "close":
                if open_cue is None:
                    issues.append(
                        CueGateIssue(CUE_TAG_INVALID, "closing </cue> without matching opening tag", i, snippet=tag)
                    )
                else:
                    o = open_cue
                    open_cue = None
                    if o["slot"] < 0:
                        pass  # 重复 id 的区间：已报 DUPLICATE_CUE_ID，不再登记
                    elif clean_cp == o["start"]:
                        issues.append(
                            CueGateIssue(
                                CUE_TAG_INVALID,
                                f'empty range cue {open_id}; use <cue id="{open_id}"/> for an instant anchor',
                                o["markedIndex"],
                                cue_id=open_id,
                            )
                        )
                        cues[o["slot"]] = None
                    else:
                        cues[o["slot"]] = PrecompiledCue(
                            open_id, "range", o["start"], clean_cp, "".join(out[o["start"]: clean_cp])
                        )
            elif kind in ("open", "self") and open_cue is not None:
                issues.append(
                    CueGateIssue(
                        CUE_TAG_INVALID,
                        f"nested/overlapping cue {cue_id} inside unclosed cue {open_id}",
                        i,
                        snippet=tag,
                        cue_id=cue_id,
                    )
                )
            else:
                assert cue_id is not None
                if cue_id in seen:
                    issues.append(
                        CueGateIssue(DUPLICATE_CUE_ID, f"duplicate cue id {cue_id}", i, snippet=tag, cue_id=cue_id)
                    )
                    # 重复的区间标签仍需消费其配对的 </cue>，避免级联误报
                    if kind == "open":
                        open_id = cue_id
                        open_cue = {"start": clean_cp, "slot": -1, "markedIndex": i}
                else:
                    seen.add(cue_id)
                    if kind == "self":
                        cues.append(PrecompiledCue(cue_id, "point", clean_cp, clean_cp, ""))
                    else:
                        open_id = cue_id
                        open_cue = {"start": clean_cp, "slot": len(cues), "markedIndex": i}
                        cues.append(None)
            i += len(tag)
            continue
        if ch == ">":
            issues.append(CueGateIssue(CUE_TAG_INVALID, "stray '>'", i))
            i += 1
            continue
        out.append(ch)
        i += 1

    if open_cue is not None:
        issues.append(
            CueGateIssue(CUE_TAG_INVALID, f"unclosed cue {open_id}", open_cue["markedIndex"], cue_id=open_id)
        )
        if open_cue["slot"] >= 0:
            cues[open_cue["slot"]] = None

    clean_text = "".join(out)
    issues.extend(find_unnormalized_math_symbols(clean_text))
    final_cues = [c for c in cues if c is not None]
    return CuePrecompileResult(
        ok=not issues,
        clean_text=clean_text,
        codepoint_length=len(out),
        cues=final_cues,
        issues=issues,
    )


def precompile_dual_track(marked_spoken_text: str, display_subtitles: Any) -> CuePrecompileResult:
    res = precompile_marked_spoken_text(marked_spoken_text)
    issues = list(res.issues)
    if not isinstance(display_subtitles, str) or not display_subtitles.strip():
        issues.append(
            CueGateIssue(DISPLAY_SUBTITLES_INVALID, "displaySubtitles must be a non-empty string", 0)
        )
    else:
        m = re.search(r"</?cue(?=[ \t\r\n/>])", display_subtitles)
        if m:
            issues.append(
                CueGateIssue(DISPLAY_SUBTITLES_INVALID, "displaySubtitles must not contain <cue> tags", m.start())
            )
        if display_subtitles.replace("\\$", "").count("$") % 2 != 0:
            issues.append(CueGateIssue(DISPLAY_SUBTITLES_INVALID, "unbalanced '$' formula delimiters", 0))
    res.issues = issues
    res.ok = not issues
    return res


def assert_cue_precompiled(marked_spoken_text: str) -> CuePrecompileResult:
    res = precompile_marked_spoken_text(marked_spoken_text)
    if not res.ok:
        raise CuePrecompileError(res.issues)
    return res


# ============================================================================
# 发音规范化门禁
# ============================================================================

_MATH_SYMBOLS = frozenset(
    ["+", "*", "/", "=", "×", "÷", "$", "^", "≤", "≥", "≈", "≠", "%", "−", "±", "√", "²", "³",
     "＋", "＊", "／", "＝", "％", "＄"]
)
_DIGIT_CHARS = frozenset("0123456789０１２３４５６７８９")
_NUMERAL_OR_ALNUM = frozenset("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz零一二三四五六七八九十百千万两")


def find_unnormalized_math_symbols(text: str) -> List[CueGateIssue]:
    issues: List[CueGateIssue] = []
    chars = list(text)
    n = len(chars)
    i = 0
    while i < n:
        ch = chars[i]
        if ch in _DIGIT_CHARS:
            k = i
            while k < n and (
                chars[k] in _DIGIT_CHARS or (chars[k] == "." and k + 1 < n and chars[k + 1] in _DIGIT_CHARS)
            ):
                k += 1
            run = "".join(chars[i:k])
            issues.append(
                CueGateIssue(
                    UNNORMALIZED_MATH_SYMBOL,
                    f"arabic number {_js_quote(run)} must be written as spoken Chinese",
                    i,
                    snippet=run,
                )
            )
            i = k
            continue
        bad = ch in _MATH_SYMBOLS
        if not bad and ch in ("-", "－"):
            prev = chars[i - 1] if i > 0 else ""
            nxt = chars[i + 1] if i + 1 < n else ""
            bad = prev != "" and nxt != "" and prev in _NUMERAL_OR_ALNUM and nxt in _NUMERAL_OR_ALNUM
        if bad:
            issues.append(
                CueGateIssue(
                    UNNORMALIZED_MATH_SYMBOL,
                    f"bare math symbol {_js_quote(ch)} must be written as spoken Chinese",
                    i,
                    snippet=ch,
                )
            )
        i += 1
    return issues


# ============================================================================
# 确定性口语化辅助
# ============================================================================

_CN_DIGITS = "零一二三四五六七八九"


def _digitwise_cn(digits: str) -> str:
    return "".join(_CN_DIGITS[int(d)] for d in digits)


def _section_to_cn(n: int, is_leading: bool, liang_allowed: bool) -> str:
    ds = [(n // 1000) % 10, (n // 100) % 10, (n // 10) % 10, n % 10]
    units = ["千", "百", "十", ""]
    out = ""
    zero = False
    started = False
    for i in range(4):
        d = ds[i]
        unit = units[i]
        if d == 0:
            if started:
                zero = True
            continue
        if zero:
            out += "零"
            zero = False
        if d == 1 and unit == "十" and not started and is_leading:
            out += "十"
        elif d == 2 and liang_allowed and (unit in ("千", "百") or (unit == "" and not started)):
            out += "两" + unit
        else:
            out += _CN_DIGITS[d] + unit
        started = True
    return out


def integer_to_spoken_chinese(n: int, liang: bool = False) -> str:
    if not isinstance(n, int) or n < 0 or n >= 100_000_000:
        raise ValueError(f"unsupported integer {n}")
    if n == 0:
        return "零"
    wan, rest = divmod(n, 10000)
    out = ""
    if wan > 0:
        out += _section_to_cn(wan, True, liang) + "万"
    if rest > 0:
        if wan > 0 and rest < 1000:
            out += "零"
        out += _section_to_cn(rest, wan == 0, liang)
    return out


_UNIT_NAMES = {
    "km": "千米", "cm": "厘米", "mm": "毫米", "kg": "千克", "ml": "毫升", "m": "米", "g": "克", "l": "升",
}
_NO_LIANG_PREV = "加减乘以于第负之正"
_NO_LIANG_NEXT = "加减乘除等约不小大月日号是的"
_CJK_RE = re.compile(r"[\u4e00-\u9fff]")


def _number_to_spoken(match: "re.Match[str]") -> str:
    text = match.group(0)
    whole = match.string
    offset = match.start()
    end = match.end()
    int_part, _, frac_part = text.partition(".")
    has_frac = "." in text
    prev = whole[offset - 1] if offset > 0 else ""
    nxt = whole[end] if end < len(whole) else ""
    if (len(int_part) == 4 and nxt == "年") or (len(int_part) > 1 and int_part.startswith("0")) or len(int_part) > 8:
        int_cn = _digitwise_cn(int_part)
    else:
        liang = (
            not has_frac
            and not (prev != "" and prev in _NO_LIANG_PREV)
            and nxt != ""
            and bool(_CJK_RE.match(nxt))
            and nxt not in _NO_LIANG_NEXT
            and not whole.startswith("分之", end)
        )
        int_cn = integer_to_spoken_chinese(int(int_part), liang)
    return f"{int_cn}点{_digitwise_cn(frac_part)}" if has_frac else int_cn


_FULLWIDTH_MAP = {"＋": "+", "＝": "=", "＊": "*", "／": "/", "％": "%", "＄": "$", "－": "-"}
_FULLWIDTH_DIGIT_RE = re.compile("[０-９]")
_FULLWIDTH_SYM_RE = re.compile("[＋＝＊／％＄－]")
_UNIT_EXP_RE = re.compile(
    r"(^|[^A-Za-z0-9])(?:([0-9]+(?:\.[0-9]+)?)[ \t]*)?(km|cm|mm|m)\^([23])(?![A-Za-z])"
)
_UNIT_RE = re.compile(r"([0-9])[ \t]*(km|cm|mm|kg|ml|m|g|l)(?![A-Za-z])")
_FRACTION_RE = re.compile(r"([0-9]+)[ \t]*/[ \t]*([0-9]+)")
_PERCENT_RE = re.compile(r"([0-9]+(?:\.[0-9]+)?)[ \t]*%")
_POWER_RE = re.compile(r"\^[ \t]*([0-9]+)")
_MINUS_RE = re.compile(r"([0-9）)])[ \t]*[-−][ \t]*([0-9（(])")
_NEGATIVE_RE = re.compile(r"(^|[^0-9）)A-Za-z])[-−]([0-9])")
_NUMBER_RE = re.compile(r"[0-9]+(?:\.[0-9]+)?")


def normalize_math_to_spoken(text: str) -> str:
    """确定性数学口语化（与 TS `normalizeMathToSpoken` 同源）：`8×2=16 → 八乘二等于十六`。"""
    s = _FULLWIDTH_DIGIT_RE.sub(lambda m: str(ord(m.group(0)) - 0xFF10), text)
    s = _FULLWIDTH_SYM_RE.sub(lambda m: _FULLWIDTH_MAP[m.group(0)], s)
    s = s.replace("$", "")

    s = _UNIT_EXP_RE.sub(
        lambda m: f"{m.group(1)}{m.group(2) or ''}{'平方' if m.group(4) == '2' else '立方'}{_UNIT_NAMES[m.group(3)]}",
        s,
    )
    s = _UNIT_RE.sub(lambda m: f"{m.group(1)}{_UNIT_NAMES[m.group(2)]}", s)
    s = _FRACTION_RE.sub(lambda m: f"{m.group(2)}分之{m.group(1)}", s)
    s = _PERCENT_RE.sub(lambda m: f"百分之{m.group(1)}", s)

    def _power(m: "re.Match[str]") -> str:
        n = m.group(1)
        return "的平方" if n == "2" else ("的立方" if n == "3" else f"的{n}次方")

    s = _POWER_RE.sub(_power, s)
    for pattern, repl in (
        (r"[ \t]*[×*][ \t]*", "乘"),
        (r"[ \t]*÷[ \t]*", "除以"),
        (r"[ \t]*/[ \t]*", "除以"),
        (r"[ \t]*\+[ \t]*", "加"),
        (r"[ \t]*≈[ \t]*", "约等于"),
        (r"[ \t]*≠[ \t]*", "不等于"),
        (r"[ \t]*≤[ \t]*", "小于等于"),
        (r"[ \t]*≥[ \t]*", "大于等于"),
        (r"[ \t]*±[ \t]*", "正负"),
        (r"[ \t]*=[ \t]*", "等于"),
    ):
        s = re.sub(pattern, repl, s)
    while True:
        nxt = _MINUS_RE.sub(lambda m: f"{m.group(1)}减{m.group(2)}", s)
        if nxt == s:
            break
        s = nxt
    s = _NEGATIVE_RE.sub(lambda m: f"{m.group(1)}负{m.group(2)}", s)
    s = _NUMBER_RE.sub(_number_to_spoken, s)
    # F-09: remove stray ASCII spaces between Chinese characters to prevent CosyVoice robotic pauses
    s = re.sub(r"(?<=[\u4e00-\u9fff])[ \t]+(?=[\u4e00-\u9fff])", "", s)
    return s


_MARKED_SPLIT_RE = re.compile(r"(</?cue(?=[ \t\r\n/>])[^<>]*>)")


def normalize_marked_spoken_math(marked_spoken_text: str) -> str:
    parts = _MARKED_SPLIT_RE.split(marked_spoken_text)
    return "".join(p if i % 2 == 1 else normalize_math_to_spoken(p) for i, p in enumerate(parts))


# ----------------------------------------------------------------------------
# 码点工具
# ----------------------------------------------------------------------------


def codepoint_length(text: str) -> int:
    return len(text)


def utf16_length(text: str) -> int:
    return len(text.encode("utf-16-le")) // 2


def codepoint_to_utf16_index(text: str, codepoint_index: int) -> int:
    return utf16_length(text[: max(0, codepoint_index)])
