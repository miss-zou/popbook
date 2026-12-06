"""BTP V3.1 校验器（与 src/core/btp/btpValidator.ts 同源、错误码逐一对应）。

分层约定：
- ``validate_btp_bundle``：**契约形状层**。只保证结构、跨字段一致性与（可选）验签；
  不强制 verified / gate 通过 / 未过期，因此不得单独作为生产放行依据。
- ``validate_trusted_btp_bundle``：**生产放行层**。在形状层之上强制
  verifiedSolution.status == "verified"、gateResults 非空且全 PASS、未过期、
  cue codepoint 与 cleanText 对齐，且必须提供并通过 verify_signature。

预检顺序：schemaVersion → 迭代式安全遍历（深度 <= MAX_DEPTH、孤立代理项、非有限数字，
统一 INVALID_FIELD_VALUE）→ 包字节上限 → 旧时钟检测 → 形状 → 语义。
"""
from __future__ import annotations

import hashlib
import json
import math
import re
import time
import unicodedata
from pathlib import Path
from typing import Any, Callable

SCHEMA = json.loads((Path(__file__).resolve().parent.parent / "contracts/btp_v3_1/schema.json").read_text())
DEFINITIONS = SCHEMA["$defs"]
MAX_DEPTH = 32
FIELDS = ("problemHash", "modelVersion", "promptVersion", "protocolVersion", "validatorVersion")


def _fail(code: str, path: str) -> dict[str, Any]:
    return {"valid": False, "errorCode": code, "path": path}


def _is_type(value: Any, kind: str) -> bool:
    if kind == "object":
        return isinstance(value, dict)
    if kind == "array":
        return isinstance(value, list)
    if kind == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value and abs(value) != float("inf")
    if kind == "string":
        return isinstance(value, str)
    if kind == "boolean":
        return isinstance(value, bool)
    return False


_LONE_SURROGATE = re.compile("[\ud800-\udfff]")


def has_lone_surrogate(text: str) -> bool:
    # json.loads 会把合法代理对合并为单个码点，因此剩余的代理码点必然是孤立的。
    return _LONE_SURROGATE.search(text) is not None


def _is_well_formed_json(value: Any) -> bool:
    """迭代式安全遍历：深度、孤立代理项（值与键）、非有限数字、非 JSON 类型，一律 False。"""
    stack: list[tuple[Any, int]] = [(value, 0)]
    while stack:
        item, depth = stack.pop()
        if isinstance(item, str):
            if has_lone_surrogate(item):
                return False
        elif isinstance(item, bool) or item is None:
            continue
        elif isinstance(item, int):
            continue
        elif isinstance(item, float):
            if not math.isfinite(item):
                return False
        elif isinstance(item, (dict, list)):
            if depth + 1 > MAX_DEPTH:
                return False
            if isinstance(item, list):
                stack.extend((child, depth + 1) for child in item)
            else:
                for key, child in item.items():
                    if not isinstance(key, str) or has_lone_surrogate(key):
                        return False
                    stack.append((child, depth + 1))
        else:
            return False
    return True


def _check_shape(value: Any, rule: dict[str, Any], path: str, depth: int = 0) -> dict[str, Any] | None:
    if depth > MAX_DEPTH:
        return _fail("INVALID_FIELD_VALUE", path)
    if "$ref" in rule:
        return _check_shape(value, DEFINITIONS[rule["$ref"].split("/")[-1]], path, depth)
    if "anyOf" in rule:
        return None if any(_check_shape(value, choice, path, depth) is None for choice in rule["anyOf"]) else _fail("INVALID_FIELD_TYPE", path)
    if "type" in rule and not _is_type(value, rule["type"]):
        return _fail("INVALID_FIELD_TYPE", path)
    if "const" in rule and value != rule["const"]:
        return _fail("INVALID_FIELD_VALUE", path)
    if "enum" in rule and value not in rule["enum"]:
        return _fail("UNAUTHORIZED_RUNTIME" if path.endswith(".requiredRuntimes[]") else "INVALID_FIELD_VALUE", path)
    if isinstance(value, (int, float)) and not isinstance(value, bool) and "minimum" in rule and value < rule["minimum"]:
        return _fail("INVALID_TIME_RANGE" if re.search(r"(?:Ms|durationMs|timeMs)$", path) else "INVALID_FIELD_VALUE", path)
    if isinstance(value, str):
        if len(value) < rule.get("minLength", 0):
            return _fail("INVALID_FIELD_VALUE", path)
        # fullmatch：`$` 不再放行结尾 "\n"（与 TS 的整串匹配等价）。
        if "pattern" in rule and re.fullmatch(rule["pattern"], value) is None:
            return _fail("INVALID_SIGNATURE" if path.endswith(".signature") else "INVALID_FIELD_VALUE", path)
    if isinstance(value, list) and "items" in rule:
        for item in value:
            error = _check_shape(item, rule["items"], path + "[]", depth + 1)
            if error:
                return error
    if isinstance(value, dict):
        for key in rule.get("required", []):
            if key not in value:
                return _fail("MISSING_REQUIRED_FIELD", path + "." + key)
        properties = rule.get("properties", {})
        for key, item in value.items():
            if key in properties:
                error = _check_shape(item, properties[key], path + "." + key, depth + 1)
            elif rule.get("additionalProperties") is False:
                return _fail("INVALID_FIELD_VALUE", path + "." + key)
            elif isinstance(rule.get("additionalProperties"), dict):
                error = _check_shape(item, rule["additionalProperties"], path + "." + key, depth + 1)
            else:
                error = None
            if error:
                return error
    return None


def _has_legacy_clock(value: Any) -> bool:
    """迭代式旧时钟检测（调用前已保证深度 <= MAX_DEPTH）。"""
    stack = [value]
    while stack:
        item = stack.pop()
        if isinstance(item, list):
            stack.extend(item)
        elif isinstance(item, dict):
            if item.get("version") == "av_v1" or item.get("runtimeClock") == "v1":
                return True
            stack.extend(item.values())
    return False


_TAG = re.compile(r"<[^>]*>")
_OPEN = re.compile(r'<cue id="([A-Za-z][A-Za-z0-9_-]*)">')
_SELF = re.compile(r'<cue id="([A-Za-z][A-Za-z0-9_-]*)"/>')


def _cue_markup(text: str) -> tuple[list[str], str, str | None]:
    ids: list[str] = []
    stack: list[str] = []
    bad = False

    def strip(match: re.Match[str]) -> str:
        nonlocal bad
        tag = match.group()
        opened, self_closing = _OPEN.fullmatch(tag), _SELF.fullmatch(tag)
        if opened or self_closing:
            cue_id = (opened or self_closing).group(1)
            ids.append(cue_id)
            if opened:
                stack.append(cue_id)
        elif tag == "</cue>":
            if stack:
                stack.pop()
            else:
                bad = True
        else:
            bad = True
        return ""

    clean = _TAG.sub(strip, text)
    if bad or stack or "<" in clean or ">" in clean:
        return ids, clean, "INVALID_CUE_MARKUP"
    if re.search(r"[+*/=×÷$]", clean):
        return ids, clean, "BARE_MATH_SYMBOL"
    if len(ids) != len(set(ids)):
        return ids, clean, "DUPLICATE_CUE_ID"
    return ids, clean, None


def _intervals(items: list[dict[str, Any]], duration: float, path: str) -> dict[str, Any] | None:
    previous_end = 0
    for item in items:
        if item["startMs"] < 0 or item["endMs"] < item["startMs"] or item["endMs"] > duration:
            return _fail("INVALID_TIME_RANGE", path)
        if item["startMs"] < previous_end:
            return _fail("NON_MONOTONIC_TIME", path)
        previous_end = item["endMs"]
    return None


# ---- stage0Warmup 防答案剧透（与 src/core/btp/answerLeak.ts 逐步对应；字符集均显式列出） ----
_INVISIBLE = re.compile("[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]")
_WHITESPACE = re.compile("[\t\n\v\f\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]")
_MINUS_LIKE = re.compile("[\u2212\u2012-\u2015\ufe63]")
_UPPER_ASCII = re.compile("[A-Z]")
_THOUSANDS = re.compile("(?<=[0-9]),(?=[0-9]{3}(?![0-9]))")
_CN_RUN = re.compile("[零〇○一二两三四五六七八九十百千万亿壹贰叁肆伍陆柒捌玖拾佰仟]+")
_CN_RUN_MAX = 20
_CN_DIGIT = {
    "零": 0, "〇": 0, "○": 0, "一": 1, "壹": 1, "二": 2, "两": 2, "贰": 2, "三": 3, "叁": 3, "四": 4, "肆": 4,
    "五": 5, "伍": 5, "六": 6, "陆": 6, "七": 7, "柒": 7, "八": 8, "捌": 8, "九": 9, "玖": 9,
}
_CN_SMALL = {"十": 10, "拾": 10, "百": 100, "佰": 100, "千": 1000, "仟": 1000}
_CN_BIG = {"万": 10000, "亿": 100000000}
_NUM = r"(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)"
_TOKEN_SOURCE = "-?" + _NUM + "(?:/" + _NUM + ")?"
_TOKEN = re.compile(_TOKEN_SOURCE)


def _chinese_run_to_number(run: str) -> str:
    if len(run) > _CN_RUN_MAX:
        return run
    if not any(ch in _CN_SMALL or ch in _CN_BIG for ch in run):
        return "".join(str(_CN_DIGIT[ch]) for ch in run)
    total = section = num = 0
    for ch in run:
        if ch in _CN_DIGIT:
            num = _CN_DIGIT[ch]
        elif ch in _CN_SMALL:
            section += (num or 1) * _CN_SMALL[ch]
            num = 0
        else:
            section += num
            num = 0
            if section == 0:
                section = 1
            total += section * _CN_BIG[ch]
            section = 0
    return str(total + section + num)


def _normalize_for_leak(raw: str) -> str:
    text = _WHITESPACE.sub("", _INVISIBLE.sub("", unicodedata.normalize("NFKC", raw)))
    text = _MINUS_LIKE.sub("-", text)
    text = _UPPER_ASCII.sub(lambda m: chr(ord(m.group()) + 32), text)
    text = _THOUSANDS.sub("", text)
    text = _CN_RUN.sub(lambda m: _chinese_run_to_number(m.group()), text)
    text = re.sub(r"([0-9]+)分之([0-9]+)", r"\2/\1", text)
    text = re.sub(r"([0-9]+)点([0-9]+)", r"\1.\2", text)
    return re.sub(r"负(?=[0-9.])", "-", text)


def _component(part: str) -> tuple[int, int] | None:
    intpart, _, frac = part.partition(".")
    frac = frac.rstrip("0")
    digits = re.sub(r"^0+(?=[0-9])", "", intpart + frac) or "0"
    if len(digits) > 7:
        return None
    return int(digits), 10 ** len(frac)


def _token_key(token: str) -> str:
    negative = token.startswith("-")
    body = token[1:] if negative else token
    top, slash, bottom = body.partition("/")
    a = _component(top)
    b = _component(bottom) if slash else (1, 1)
    if a is None or b is None:
        return "raw:" + ("-" if negative else "") + re.sub(r"^0+(?=[0-9])", "", body)
    n, d = a[0] * b[1], a[1] * b[0]
    if d == 0:
        return "nan"
    g = math.gcd(n, d)
    n, d = n // g, d // g
    if n == 0:
        return "0"
    return ("-" if negative else "") + str(n) + ("" if d == 1 else "/" + str(d))


def _numeric_keys(text: str) -> set[str]:
    keys: set[str] = set()
    for match in _TOKEN.finditer(text):
        token, index = match.group(), match.start()
        if token.startswith("-") and index > 0 and re.match("[0-9a-z]", text[index - 1]):
            token = token[1:]
        keys.add(_token_key(token))
    return keys


def _is_digit(ch: str | None) -> bool:
    return ch is not None and "0" <= ch <= "9"


def _at(text: str, index: int) -> str | None:
    return text[index] if 0 <= index < len(text) else None


def _substring_hit(field: str, answer: str) -> bool:
    start = 0
    while True:
        index = field.find(answer, start)
        if index < 0:
            return False
        end = index + len(answer)
        ok = True
        if _is_digit(answer[0]):
            prev = _at(field, index - 1)
            if _is_digit(prev) or (prev in (".", "/") and _is_digit(_at(field, index - 2))):
                ok = False
        if ok and _is_digit(answer[-1]):
            nxt = _at(field, end)
            if _is_digit(nxt) or (nxt in (".", "/") and _is_digit(_at(field, end + 1))):
                ok = False
        if ok:
            return True
        start = index + 1


def _answer_number_text(value: Any) -> str | None:
    """number 型答案值 → 文本；极端量级不参与比较（两端 repr 不一致区间）。"""
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        return None
    magnitude = abs(value)
    if magnitude >= 1e15 or (magnitude != 0 and magnitude < 1e-4):
        return None
    return str(value)


def _answer_leaks(candidates: list[Any], fields: list[str]) -> bool:
    answers = []
    for candidate in candidates:
        if isinstance(candidate, str):
            normalized = _normalize_for_leak(candidate)
            if normalized and normalized not in answers:
                answers.append(normalized)
    for raw_field in fields:
        field = _normalize_for_leak(raw_field)
        if not field:
            continue
        keys = None
        for answer in answers:
            if re.fullmatch(_TOKEN_SOURCE, answer):
                if keys is None:
                    keys = _numeric_keys(field)
                if _token_key(answer) in keys:
                    return True
            elif _substring_hit(field, answer):
                return True
    return False


def validate_btp_bundle(value: Any, verify_signature: Callable[[dict[str, Any]], bool] | None = None) -> dict[str, Any]:
    if not isinstance(value, dict):
        return _fail("INVALID_FIELD_TYPE", "$")
    if "schemaVersion" not in value:
        return _fail("MISSING_REQUIRED_FIELD", "$.schemaVersion")
    if value["schemaVersion"] != "btp.v3.1":
        return _fail("UNKNOWN_SCHEMA_VERSION", "$.schemaVersion")
    # 先做不递归的安全遍历，再序列化/递归；超深嵌套、孤立代理项、NaN/Infinity 统一确定性拒绝。
    if not _is_well_formed_json(value):
        return _fail("INVALID_FIELD_VALUE", "$")
    try:
        encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()
    except (TypeError, ValueError, RecursionError):
        return _fail("INVALID_FIELD_VALUE", "$")
    if len(encoded) > SCHEMA["x-maxBytes"]:
        return _fail("PACKAGE_TOO_LARGE", "$")
    if _has_legacy_clock(value):
        return _fail("MIXED_RUNTIME_CLOCK", "$")
    error = _check_shape(value, SCHEMA, "$")
    if error:
        return error
    solution, script, audio = value["verifiedSolution"], value["avScript"], value["alignedAudio"]
    timeline, scene, approved = value["compiledTimeline"], value["sceneArtifact"], value["approvedArtifact"]
    warmup, final_answer = solution["stage0Warmup"], solution["finalAnswer"]
    raw_value = final_answer["value"]
    if _answer_leaks(
        [final_answer["displayText"], raw_value if isinstance(raw_value, str) else _answer_number_text(raw_value), final_answer.get("exactFraction")],
        [*warmup["knownConditions"], warmup["coreQuestion"], warmup["unitReminder"]],
    ):
        return _fail("ANSWER_LEAK", "$.verifiedSolution.stage0Warmup")
    cue_ids: set[str] = set()
    segment_ids: set[str] = set()
    clean_text = ""
    for segment in script["segments"]:
        if segment["segmentId"] in segment_ids:
            return _fail("DUPLICATE_ID", "$.avScript.segments")
        segment_ids.add(segment["segmentId"])
        ids, clean, cue_error = _cue_markup(segment["markedSpokenText"])
        if cue_error:
            return _fail(cue_error, "$.avScript.segments[].markedSpokenText")
        for cue_id in ids:
            if cue_id in cue_ids:
                return _fail("DUPLICATE_CUE_ID", "$.avScript.segments[].markedSpokenText")
            cue_ids.add(cue_id)
        for span in segment["spans"]:
            if span["cueId"] not in cue_ids:
                return _fail("INVALID_CUE_MARKUP", "$.avScript.segments[].spans")
        clean_text += clean
    if clean_text != audio["cleanText"]:
        return _fail("INVALID_CUE_MARKUP", "$.alignedAudio.cleanText")
    audio_ids = [cue["cueId"] for cue in audio["cues"]]
    if len(audio_ids) != len(set(audio_ids)) or len(audio_ids) != len(cue_ids) or any(cue_id not in cue_ids for cue_id in audio_ids):
        return _fail("DUPLICATE_CUE_ID", "$.alignedAudio.cues")
    error = _intervals(audio["cues"], audio["durationMs"], "$.alignedAudio.cues")
    if error:
        return error
    previous_codepoint_end = 0
    for cue in audio["cues"]:
        if cue["endCodepoint"] < cue["startCodepoint"] or cue["startCodepoint"] < previous_codepoint_end or cue["endCodepoint"] > len(audio["cleanText"]):
            return _fail("NON_MONOTONIC_TIME", "$.alignedAudio.cues")
        previous_codepoint_end = cue["endCodepoint"]
    if timeline["segmentId"] not in segment_ids:
        return _fail("INVALID_FIELD_VALUE", "$.compiledTimeline.segmentId")
    for track in timeline["tracks"]:
        previous = -1
        for frame in track["keyframes"]:
            if frame["timeMs"] > timeline["durationMs"]:
                return _fail("INVALID_TIME_RANGE", "$.compiledTimeline.tracks")
            if frame["timeMs"] < previous:
                return _fail("NON_MONOTONIC_TIME", "$.compiledTimeline.tracks")
            previous = frame["timeMs"]
    error = _intervals(timeline["subtitles"], timeline["durationMs"], "$.compiledTimeline.subtitles")
    if error:
        return error
    previous_pause = -1
    for pause in timeline["pausePointsMs"]:
        if pause > timeline["durationMs"]:
            return _fail("INVALID_TIME_RANGE", "$.compiledTimeline.pausePointsMs")
        if pause < previous_pause:
            return _fail("NON_MONOTONIC_TIME", "$.compiledTimeline.pausePointsMs")
        previous_pause = pause
    for gate in value["gateResults"]:
        error = _intervals([gate["timeRangeMs"]], timeline["durationMs"], "$.gateResults[].timeRangeMs")
        if error:
            return error
    for binding in scene["dataBindings"].values():
        match = re.fullmatch(r"\$sol\.entities\.([A-Za-z_][A-Za-z0-9_]*)", binding)
        if not match or match.group(1) not in solution["entities"] or match.group(1) in ("__proto__", "constructor", "prototype"):
            return _fail("INVALID_DATA_BINDING", "$.sceneArtifact.dataBindings")
    if (scene["tier"] == "tier1_ir" and ("sceneTree" not in scene or "moduleCode" in scene)) or (scene["tier"] == "tier2_code" and ("moduleCode" not in scene or "sceneTree" in scene)):
        return _fail("INVALID_SCENE_TIER", "$.sceneArtifact")
    if (approved["sceneHash"] != scene["contentHash"] or approved["audioHash"] != audio["audioHash"] or approved["timelineHash"] != timeline["timelineHash"] or approved["solutionHash"] != solution["solutionHash"]):
        return _fail("HASH_MISMATCH", "$.approvedArtifact")
    # Trusted loading supplies a verifier; this contract layer checks signature shape.
    if verify_signature is not None:
        try:
            if not verify_signature(value):
                return _fail("INVALID_SIGNATURE", "$.approvedArtifact.signature")
        except Exception:
            return _fail("INVALID_SIGNATURE", "$.approvedArtifact.signature")
    return {"valid": True}


_OPEN_CUE = re.compile(r'<cue id="([A-Za-z][A-Za-z0-9_-]*)">')
_SELF_CUE = re.compile(r'<cue id="([A-Za-z][A-Za-z0-9_-]*)"/>')


def _expected_cue_spans(bundle: dict[str, Any]) -> dict[str, tuple[int, int]]:
    """由 markedSpokenText 计算每个 cue 在整段 cleanText 中的 [start, end) codepoint。"""
    spans: dict[str, tuple[int, int]] = {}
    offset = 0
    for segment in bundle["avScript"]["segments"]:
        text = segment["markedSpokenText"]
        opened: list[tuple[str, int]] = []
        clean = last = 0
        for match in _TAG.finditer(text):
            clean += len(text[last:match.start()])
            last = match.end()
            tag = match.group()
            self_closing, opening = _SELF_CUE.fullmatch(tag), _OPEN_CUE.fullmatch(tag)
            if self_closing:
                spans[self_closing.group(1)] = (offset + clean, offset + clean)
            elif opening:
                opened.append((opening.group(1), offset + clean))
            elif tag == "</cue>" and opened:
                cue_id, start = opened.pop()
                spans[cue_id] = (start, offset + clean)
        clean += len(text[last:])
        offset += clean
    return spans


def validate_trusted_btp_bundle(
    value: Any,
    verify_signature: Callable[[dict[str, Any]], bool] | None = None,
    now_ms: float | None = None,
) -> dict[str, Any]:
    """生产放行层：在 validate_btp_bundle 形状校验之上强制可信语义。

    必须传入 verify_signature（缺失即 fail-closed），且其返回值必须严格为 True。
    """
    signature_path = "$.approvedArtifact.signature"
    if not callable(verify_signature):
        return _fail("INVALID_SIGNATURE", signature_path)
    shape = validate_btp_bundle(value)
    if not shape["valid"]:
        return shape
    if now_ms is None:
        now_ms = time.time() * 1000
    if value["verifiedSolution"]["status"] != "verified":
        return _fail("SOLUTION_NOT_VERIFIED", "$.verifiedSolution.status")
    gates = value["gateResults"]
    if not gates or any(gate["status"] != "PASS" for gate in gates):
        return _fail("GATE_NOT_PASSED", "$.gateResults")
    if isinstance(now_ms, bool) or not isinstance(now_ms, (int, float)) or not math.isfinite(now_ms) \
            or not value["approvedArtifact"]["expiresAtMs"] > now_ms:
        return _fail("ARTIFACT_EXPIRED", "$.approvedArtifact.expiresAtMs")
    expected = _expected_cue_spans(value)
    cues = value["alignedAudio"]["cues"]
    if len(expected) != len(cues) or any(
        expected.get(cue["cueId"]) != (cue["startCodepoint"], cue["endCodepoint"]) for cue in cues
    ):
        return _fail("CUE_ALIGNMENT_MISMATCH", "$.alignedAudio.cues")
    try:
        if verify_signature(value) is not True:
            return _fail("INVALID_SIGNATURE", signature_path)
    except Exception:
        return _fail("INVALID_SIGNATURE", signature_path)
    return shape


def btp_cache_key(parts: dict[str, str]) -> str:
    if any(not isinstance(parts.get(field), str) or not parts[field] for field in FIELDS):
        raise ValueError("Cache key fields must be nonempty strings")
    if any(has_lone_surrogate(parts[field]) for field in FIELDS):
        raise ValueError("Cache key fields must not contain lone surrogates")
    ordered = {field: parts[field] for field in FIELDS}
    payload = json.dumps(ordered, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(payload).hexdigest()
