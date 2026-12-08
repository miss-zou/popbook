from __future__ import annotations

"""Deterministic online gates. A PASS means only the checks actually run here."""

from fractions import Fraction
import hashlib
import hmac
import json
import math
import re
import time
from typing import Any

from server.btp_schema import _answer_leaks, _normalize_for_leak, validate_btp_bundle, validate_trusted_btp_bundle
from server.cue_precompiler import precompile_dual_track
from server.g2_math_checker import check_math_consistency, polygon_expected_edges, queue_expected_total
from server.solution_engine.units import (
    is_known as _is_known_unit,
    same_quantity,
    units_equivalent,
)
from .catalog_prompt import PRIMITIVES

VERSION = "v31-fast-2"
ALLOWED_SCENE_TREE_KEYS = frozenset({
    "primitiveId", "subMode", "durationMs", "stressMode", "showBBox",
    "emptyOverride", "dropLastFrameGraphics", "knownPills", "formulas",
    "clusterConfig", "primitiveConfig", "annotations", "interactionGates", "stages",
})
_REF = re.compile(r"^\$sol\.entities\.([A-Za-z_][A-Za-z0-9_]*)$")
_ALL_REF = re.compile(r"\$sol\.entities\.([A-Za-z_][A-Za-z0-9_]*)")
_MALFORMED_SOL = re.compile(r"\$sol(?!\.entities\.[A-Za-z_][A-Za-z0-9_]*(?![.A-Za-z0-9_]))[^\s\"',;，。；)）]*")
_FORBIDDEN_PROTO_KEYS = frozenset({"__proto__", "constructor", "prototype"})
_BAD_TEXT = re.compile(r"(?i)\b(?:todo|undefined|nan)\b|待填|占位")
_META_GATE_PROMPT = re.compile(r"引导学生|考察学生|触发互动")
_GENERIC_GATE_OPTIONS = {"符合题意", "不符合题意", "我理解了", "再听老师讲", "看懂了", "再听一遍"}
_CORE_FIELDS = {
    ("segment_bar", "sum_diff"): ("baseValue", "diffValue", "totalValue", "remainEqualSum"),
    ("fraction_pie_grid", ""): ("totalParts", "removedParts", "remainParts"),
    ("number_line_shape_2d", "polygon_merge"): ("outerEdgeCount",),
    ("number_line_shape_2d", "number_line_jump"): ("minTick", "maxTick", "meetingTick", "tracks"),
    ("interval_boundary_ruler", "both_ends"): ("intervalCount",),
    ("interval_boundary_ruler", "neither_or_loop"): ("intervalCount",),
    ("dual_motion_track", "meet_opposite"): ("totalDistance", "leftRate", "rightRate", "stepCount"),
    ("dual_motion_track", "chase_same_dir"): ("totalTrackScale", "initialGap", "fastRate", "slowRate", "stepCount"),
    ("pattern_cycle_gnomon", "periodic_group"): ("totalCount", "cycleStates"),
    ("pattern_cycle_gnomon", "square_gnomon"): ("gridOrder", "layers"),
    ("relation_graph_venn", "venn_overlap"): ("leftTotal", "rightTotal", "overlapCount"),
    ("relation_graph_venn", "bipartite_match"): ("topNodes", "bottomNodes"),
    ("number_bond_tree", ""): ("minuend", "subtrahend", "splitTen", "splitOnes", "tenDiff", "finalResult"),
    ("vertical_calc_grid", "carry_add"): ("augendTens", "augendOnes", "addendTens", "addendOnes",
                                          "carryValue", "resultTens", "resultOnes"),
    ("vertical_calc_grid", "long_div"): ("dividendTens", "dividendOnes", "divisor", "quotientTens",
                                         "firstProduct", "firstRemainder", "combinedSubDividend",
                                         "quotientOnes", "secondProductTens", "secondProductOnes", "finalRemainder"),
    ("vertical_calc_grid", "short_div"): ("numA", "numB", "factor1", "midA", "midB", "factor2",
                                          "coprimeA", "coprimeB", "gcdValue", "lcmValue"),
    ("vertical_calc_advanced", "decimal_align"): ("augendWhole", "augendTenths", "paddedHundredths",
                                                  "addendWhole", "addendTenths", "addendHundredths",
                                                  "carryOnes", "resultWhole", "resultTenths", "resultHundredths"),
    ("measure_dial", "clock_elapsed"): ("startHour", "startMinute", "firstSweepMinutes", "secondSweepMinutes"),
    ("measure_dial", "equation_balance"): ("unknownCount",),
    ("chart_bar_line", "line_trend"): ("xLabels", "upperSeries", "lowerSeries", "minY", "maxY", "focusIndex"),
    ("chart_bar_line", "bar_average"): ("barValues", "barLabels", "targetMean", "maxAxisValue"),
    ("polygon_area_derive", "parallelogram_cut"): ("baseValue", "heightValue"),
    ("polygon_area_derive", "triangle_double"): ("baseValue", "heightValue"),
    ("volume_water_displace", "stone_displace"): ("lengthCm", "widthCm", "tankHeightCm",
                                                 "initialWaterCm", "finalWaterCm"),
    ("unit_stair_converter", "length_stair"): ("fromIndex", "toIndex", "digits", "dotFromSlot", "dotToSlot"),
    ("unit_stair_converter", "area_mass_stair"): ("fromIndex", "toIndex", "digits", "dotFromSlot", "dotToSlot"),
    ("parallel_gantt_flow", ""): ("tasks", "serialTotal", "parallelTotal"),
}


def _digest_value(value: Any) -> Any:
    """Match browser JSON number canonicalization (integral floats become ints)."""
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        return {key: _digest_value(child) for key, child in value.items()}
    if isinstance(value, list):
        return [_digest_value(child) for child in value]
    return value


def digest(value: Any) -> str:
    return hashlib.sha256(json.dumps(_digest_value(value), ensure_ascii=False, sort_keys=True,
                                     separators=(",", ":"), allow_nan=False).encode()).hexdigest()


def signature_payload(bundle: dict) -> dict:
    approved = bundle["approvedArtifact"]
    problem_spec = bundle["problemSpec"]
    return {
        **{key: approved[key] for key in ("sceneHash", "audioHash", "timelineHash",
                                          "solutionHash", "gateEvidenceHash", "expiresAtMs",
                                          "cacheEligible")},
        "problemSpecHash": digest(problem_spec),
        "avScriptHash": digest(bundle["avScript"]),
        "alignedAudioHash": digest(bundle["alignedAudio"]),
    }


def sign(bundle: dict, key: bytes) -> str:
    return hmac.new(key, digest(signature_payload(bundle)).encode(), hashlib.sha256).hexdigest()


def verify(bundle: dict, key: bytes) -> bool:
    try:
        approved = bundle["approvedArtifact"]
        if not hmac.compare_digest(str(approved["signature"]), sign(bundle, key)):
            return False
        return (approved["sceneHash"] == digest({k: v for k, v in bundle["sceneArtifact"].items() if k != "contentHash"})
                and approved["timelineHash"] == digest({k: v for k, v in bundle["compiledTimeline"].items() if k != "timelineHash"})
                and approved["solutionHash"] == digest({k: v for k, v in bundle["verifiedSolution"].items() if k != "solutionHash"})
                and approved["gateEvidenceHash"] == digest(bundle["gateResults"]))
    except (KeyError, TypeError, ValueError):
        return False


def result(gate: str, code: str = "", *, segment: str = "seg1", duration: float = 0,
           actual: str = "", expected: str = "") -> dict:
    return {"gateId": gate, "track": "online_fast", "status": "PASS" if not code else "REJECT",
            "severity": "info" if not code else "error", "errorCode": code,
            "segmentId": segment, "timeRangeMs": {"startMs": 0, "endMs": max(0, duration)},
            "expected": expected, "actual": actual, "evidenceRefs": [], "validatorVersion": VERSION}


def _tree_refs(value: Any) -> set:
    refs = set()
    stack = [value]
    while stack:
        item = stack.pop()
        if isinstance(item, str):
            refs.update(_ALL_REF.findall(item))
        elif isinstance(item, dict):
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)
    return refs


def _malformed_sol_refs(value: Any) -> list[str]:
    bad: list[str] = []
    stack = [value]
    while stack:
        item = stack.pop()
        if isinstance(item, str) and "$sol" in item:
            for match in _MALFORMED_SOL.finditer(item):
                bad.append(match.group(0))
        elif isinstance(item, dict):
            stack.extend(item.values())
        elif isinstance(item, list):
            stack.extend(item)
    return bad


def primitive_core_fields(primitive: str, mode: str, config: dict) -> tuple[str, ...]:
    """Shared core-field contract for validation and controlled auto-binding."""
    return ("nodes",) if primitive == "number_bond_tree" and isinstance(config.get("nodes"), list) \
        else ("bars",) if primitive == "segment_bar" and isinstance(config.get("bars"), list) \
        else _CORE_FIELDS.get((primitive, mode or ""), ())


def _to_finite_float(raw: Any) -> float:
    """将数字或分数/小数字符串解析为有限浮点数（兼容 '111/100' 等分数实体绑定）。"""
    if isinstance(raw, bool):
        raise TypeError("boolean is not numeric")
    if isinstance(raw, (int, float)):
        val = float(raw)
    elif isinstance(raw, str):
        text = re.sub(r"\s*/\s*", "/", raw.strip())
        if not text:
            raise ValueError("empty numeric string")
        try:
            val = float(Fraction(text))
        except (ValueError, ZeroDivisionError):
            val = float(text)
    else:
        raise TypeError(f"unsupported numeric type: {type(raw).__name__}")
    if not math.isfinite(val):
        raise ValueError("non-finite")
    return val


def _terminating_decimal_str(raw: str) -> str | None:
    """将有限小数分数字符串（如 '111/100'）精确转为十进制小数字符串（'1.11'）。"""
    text = re.sub(r"\s*/\s*", "/", raw.strip())
    if not re.fullmatch(r"-?\d+/[1-9]\d*", text):
        return None
    try:
        frac = Fraction(text)
    except (ValueError, ZeroDivisionError):
        return None
    if frac.denominator == 1:
        return str(frac.numerator)
    d = frac.denominator
    c2 = 0
    while d % 2 == 0:
        d //= 2
        c2 += 1
    c5 = 0
    while d % 5 == 0:
        d //= 5
        c5 += 1
    if d != 1:
        return None
    scale = max(c2, c5)
    sign = "-" if frac < 0 else ""
    scaled = abs(frac.numerator) * (10 ** scale) // frac.denominator
    whole, rem = divmod(scaled, 10 ** scale)
    frac_part = str(rem).zfill(scale).rstrip("0")
    return f"{sign}{whole}.{frac_part}" if frac_part else f"{sign}{whole}"


def _resolve_unit_prefix(text: str) -> str:
    """提取紧随数值的最长已知单位前缀，避免截断复合单位（如'分米'）或受后缀字干扰。"""
    cleaned = text.strip()
    if not cleaned or _is_known_unit(cleaned):
        return cleaned
    for length in range(len(cleaned) - 1, 0, -1):
        prefix = cleaned[:length]
        if _is_known_unit(prefix):
            return prefix
    return cleaned


def _validate_primitive_config(config: dict, entities: dict, duration: float,
                               primitive: str, mode: str, cue_ids: set,
                               solution: dict | None = None) -> str:
    if not config:
        return "EMPTY_PRIMITIVE_CONFIG"
    required = primitive_core_fields(primitive, mode, config)
    if any(field not in config for field in required):
        return "MISSING_PRIMITIVE_FIELD"
    _skip_scalar = {"tracks", "cycleStates", "layers", "topNodes", "bottomNodes", "nodes", "bars", "tasks",
                    "xLabels", "upperSeries", "lowerSeries", "barValues", "barLabels", "digits"}
    for field in required:
        if field in _skip_scalar:
            continue
        value = config[field]
        if isinstance(value, str) and _REF.fullmatch(value):
            key = _REF.fullmatch(value).group(1)
            if key not in entities:
                return "INVALID_DATA_BINDING"
            try:
                parsed = _to_finite_float(entities[key])
            except (ValueError, TypeError, ZeroDivisionError):
                return "INVALID_DATA_BINDING"
            if not math.isfinite(parsed) or parsed < 0:
                return "INVALID_SCENE_COUNT"
        elif isinstance(value, (int, float)) and not isinstance(value, bool):
            if not math.isfinite(float(value)) or float(value) < 0:
                return "INVALID_SCENE_COUNT"
        else:
            return "UNBOUND_SCENE_COUNT"
    for field in ("xLabels", "upperSeries", "lowerSeries", "barValues", "barLabels", "digits"):
        if field in required:
            val = config[field]
            if not (isinstance(val, list) and val) and not _REF.fullmatch(str(val)):
                return "UNBOUND_SCENE_COUNT"
    if primitive == "parallel_gantt_flow":
        tasks = config.get("tasks")
        if not isinstance(tasks, list) or not 1 <= len(tasks) <= 12 or any(
                not isinstance(task, dict) or not isinstance(task.get("duration"), str)
                or not _REF.fullmatch(task["duration"]) for task in tasks):
            return "INVALID_GANTT_TASKS"
    if primitive == "segment_bar" and "bars" in config:
        bars = config["bars"]
        if not isinstance(bars, list) or not 2 <= len(bars) <= 8 or any(
                not isinstance(bar, dict) or not isinstance(bar.get("value"), str)
                or not _REF.fullmatch(bar["value"]) for bar in bars):
            return "INVALID_SEGMENT_BARS"
        try:
            if any(_to_finite_float(entities[_REF.fullmatch(bar["value"]).group(1)]) < 0 for bar in bars):
                return "INVALID_SCENE_COUNT"
        except (ValueError, TypeError, KeyError, ZeroDivisionError):
            return "INVALID_DATA_BINDING"
    if primitive == "number_bond_tree" and "nodes" in config:
        nodes = config["nodes"]
        if not isinstance(nodes, list) or not 2 <= len(nodes) <= 16 or any(
                not isinstance(node, dict) or not isinstance(node.get("value"), str)
                or not _REF.fullmatch(node["value"]) for node in nodes):
            return "INVALID_NODE_CHAIN"
    def number(field: str) -> float:
        ref = config[field]
        if isinstance(ref, (int, float)) and not isinstance(ref, bool):
            parsed = float(ref)
            if not math.isfinite(parsed):
                raise ValueError
            return parsed
        if not isinstance(ref, str) or not _REF.fullmatch(ref):
            raise ValueError
        value = entities[_REF.fullmatch(ref).group(1)]
        if isinstance(value, bool) or not isinstance(value, (int, float, str)):
            raise ValueError
        parsed = _to_finite_float(value)
        if not math.isfinite(parsed):
            raise ValueError
        return parsed
    try:
        if primitive == "fraction_pie_grid":
            total, removed, remain = (number(field) for field in required)
            if not (2 <= total <= 16 and 0 < removed < total and 0 < remain < total
                    and removed + remain == total):
                return "INCONSISTENT_PRIMITIVE_QUANTITY"
        if primitive == "number_line_shape_2d" and mode == "polygon_merge":
            if not 3 <= number("outerEdgeCount") <= 12:
                return "INCONSISTENT_PRIMITIVE_QUANTITY"
            expected_edges = polygon_expected_edges(solution, config) if solution else None
            if expected_edges is not None and number("outerEdgeCount") != expected_edges:
                return "INCONSISTENT_PRIMITIVE_QUANTITY"
        if primitive == "segment_bar" and mode == "sum_diff" and "bars" not in config:
            base, diff, total, equal = (number(field) for field in required)
            remove_excess = total == 2 * base + diff
            add_shortfall = 2 * base == total + diff
            if equal != 2 * base or not (remove_excess or add_shortfall):
                return "INCONSISTENT_PRIMITIVE_QUANTITY"
        if primitive == "relation_graph_venn" and mode == "venn_overlap":
            left, right, overlap = (number(field) for field in required)
            if overlap > min(left, right):
                return "INCONSISTENT_PRIMITIVE_QUANTITY"
        if primitive == "pattern_cycle_gnomon" and mode == "periodic_group":
            total_ref = config.get("totalCount")
            if not isinstance(total_ref, str) or not _REF.fullmatch(total_ref):
                return "UNBOUND_SCENE_COUNT"
            if not 1 <= number("totalCount") <= 120:
                return "SCENE_RESOURCE_LIMIT"
            cycle_ref = config["cycleStates"]
            if isinstance(cycle_ref, str) and _REF.fullmatch(cycle_ref):
                cycle = entities[_REF.fullmatch(cycle_ref).group(1)]
            elif isinstance(cycle_ref, list):
                cycle = cycle_ref
            elif isinstance(cycle_ref, str):
                try:
                    decoded = json.loads(cycle_ref)
                    cycle = decoded if isinstance(decoded, list) else re.split(r"[,，、]", cycle_ref)
                except ValueError:
                    cycle = re.split(r"[,，、]", cycle_ref)
            else:
                return "UNBOUND_SCENE_COUNT"
            if isinstance(cycle, str):
                try:
                    decoded = json.loads(cycle)
                    cycle = decoded if isinstance(decoded, list) else cycle.split(",")
                except ValueError:
                    cycle = re.split(r"[,，、]", cycle)
            if not isinstance(cycle, list) or not 1 <= len(cycle) <= 12 or any(
                    not isinstance(item, str) or not item.strip() for item in cycle):
                return "INVALID_CYCLE_STATES"
    except (ValueError, KeyError, TypeError):
        return "INVALID_DATA_BINDING"
    if primitive == "object_cluster":
        eff_mode = config.get("mode") or mode
        rows = config.get("segments") if eff_mode == "queue_group" else config.get("rows")
        if not isinstance(rows, list) or not rows or any(
                not isinstance(row, dict) or not isinstance(row.get("count"), str)
                or not _REF.fullmatch(row["count"]) for row in rows):
            return "UNBOUND_SCENE_COUNT"
        try:
            counts = [int(entities[_REF.fullmatch(row["count"]).group(1)]) for row in rows]
            if any(count < 0 for count in counts):
                return "INVALID_SCENE_COUNT"
            if sum(counts) > 120:
                return "SCENE_RESOURCE_LIMIT"
            if eff_mode == "queue_group" and solution:
                expected_total = queue_expected_total(solution)
                if expected_total is not None and sum(counts) != expected_total:
                    return "ENTITY_COUNT_MISMATCH"
        except (ValueError, TypeError, KeyError):
            return "INVALID_DATA_BINDING"
    refs = _tree_refs(config)
    if not refs:
        return "UNBOUND_PRIMITIVE_CONFIG"
    nodes = 0
    stack = [("", config)]
    while stack:
        name, item = stack.pop()
        if isinstance(item, dict):
            if "cueId" in item and (not isinstance(item["cueId"], str) or item["cueId"] not in cue_ids):
                return "INVALID_PRIMITIVE_CUE"
            if isinstance(item.get("startMs"), (int, float)) and isinstance(item.get("endMs"), (int, float)) \
                    and item["endMs"] < item["startMs"]:
                return "INVALID_PRIMITIVE_TIME"
            nodes += len(item)
            stack.extend((key, value) for key, value in item.items())
        elif isinstance(item, list):
            nodes += len(item)
            stack.extend((name, value) for value in item)
        elif isinstance(item, str):
            if "$sol" in item:
                matches = list(_ALL_REF.finditer(item))
                if not matches or re.search(r"\$sol(?!\.entities\.[A-Za-z_][A-Za-z0-9_]*(?![.A-Za-z0-9_]))", item):
                    return "INVALID_DATA_BINDING"
                for match in matches:
                    raw = entities.get(match.group(1))
                    if raw is None:
                        return "INVALID_DATA_BINDING"
                    if re.search(r"count|parts|length|distance|rate|total|step|gap|overlap|numerator|denominator", name, re.I):
                        try:
                            quantity = _to_finite_float(raw)
                            if not math.isfinite(quantity) or quantity < 0:
                                return "INVALID_SCENE_COUNT"
                        except (ValueError, TypeError, ZeroDivisionError):
                            return "INVALID_SCENE_COUNT"
                    if isinstance(raw, (list, dict)) and len(raw) > 120:
                        return "SCENE_RESOURCE_LIMIT"
        elif isinstance(item, (int, float)) and not isinstance(item, bool):
            if not 0 <= item <= duration and name in ("startMs", "endMs", "unlockMs"):
                return "INVALID_PRIMITIVE_TIME"
            if item < 0 and re.search(r"count|parts|length|distance|rate|total|step|gap|overlap|numerator|denominator", name, re.I):
                return "INVALID_SCENE_COUNT"
    return "SCENE_RESOURCE_LIMIT" if nodes > 300 else ""


def _bare_number_in_stem(val_str: str, unit: str, stem: str) -> bool:
    if not unit or not val_str or not stem:
        return False
    num_re = re.compile(rf"(?<![0-9./]){re.escape(val_str)}(?![0-9./])")
    unit_re = re.compile(rf"^\s*{re.escape(unit)}")
    for match in num_re.finditer(stem):
        if not unit_re.match(stem[match.end():]):
            return True
    return False


def answer_leaks_for_context(answer: dict, fields: list[str], stem: str = "") -> bool:
    """Detect answer leaks while avoiding false positives when bare number is already a known condition."""
    display = str(answer.get("displayText", "")).strip()
    raw_val = answer.get("value", "")
    val_str = str(raw_val).strip() if raw_val is not None and raw_val != "" else ""
    unit = str(answer.get("unit", "")).strip()
    exact = answer.get("exactFraction")

    if val_str and len(val_str) <= 12 and not re.fullmatch(r"-?\d+(?:\.\d+)?(?:/\d+)?", val_str) \
            and val_str in stem:
        conclusion = re.compile(
            r"(?:(?:答案|结果|所以)(?:\s*(?:是|为))?\s*(?:答案(?:\s*(?:是|为))?\s*)?"
            r"|第\s*\d+\s*[^\s，。,.]{0,4}(?:是|为)\s*)" + re.escape(val_str)
        )
        return any(conclusion.search(_normalize_for_leak(str(field))) for field in fields)

    dec_str = _terminating_decimal_str(val_str) if val_str else None
    try:
        target_frac = Fraction(re.sub(r"\s*/\s*", "/", val_str)) if val_str else None
    except (ValueError, ZeroDivisionError):
        target_frac = None

    def _explicit_conclusion_leaks() -> bool:
        trigger_re = re.compile(
            r"(?:(?:答案|结果|所以)(?:\s*(?:是|为))?|等于|=|第\s*\d+\s*[^\s，。,.]{0,4}(?:是|为))\s*"
        )
        leak_targets: list[Any] = [display, val_str, exact]
        if dec_str and dec_str != val_str:
            leak_targets.append(dec_str)
            if unit:
                leak_targets.extend([f"{dec_str} {unit}", f"{dec_str}{unit}"])
        for field in fields:
            norm_field = _normalize_for_leak(str(field))
            for m in trigger_re.finditer(norm_field):
                tail = norm_field[m.end():]
                num_match = re.match(
                    r"([+-]?\d+(?:\.\d+)?(?:/\d+)?)([^\d\s=＝:：→➜，。；！？,.()（）]{0,6})",
                    tail,
                )
                if not num_match:
                    continue
                seg = num_match.group(0)
                if _answer_leaks(leak_targets, [seg]):
                    return True
                if target_frac is not None and unit:
                    tok_unit = _resolve_unit_prefix(num_match.group(2))
                    if tok_unit:
                        try:
                            if same_quantity(Fraction(num_match.group(1)), tok_unit, target_frac, unit):
                                return True
                        except (ValueError, ZeroDivisionError):
                            pass
        return False

    def _stem_has_unit_target() -> bool:
        if not stem or not unit:
            return False
        if target_frac is not None:
            norm_stem = _normalize_for_leak(stem)
            stem_tok_re = re.compile(
                r"(?<![\d./])(-?\d+(?:\.\d+)?(?:/\d+)?)(?![\d./])\s*([^\d\s=＝:：→➜，。；！？,.()（）]{1,6})"
            )
            for m in stem_tok_re.finditer(norm_stem):
                tok_unit = _resolve_unit_prefix(m.group(2))
                if not tok_unit:
                    continue
                try:
                    tok_frac = Fraction(m.group(1))
                except (ValueError, ZeroDivisionError):
                    continue
                if (tok_frac == target_frac
                        and units_equivalent(tok_unit, unit)
                        and same_quantity(tok_frac, tok_unit, target_frac, unit)):
                    return True
            return False
        stem_unit_candidates: list[Any] = [f"{val_str} {unit}", f"{val_str}{unit}"]
        if display and display != val_str and unit in display:
            stem_unit_candidates.insert(0, display)
        return _answer_leaks(stem_unit_candidates, [stem])

    stem_given = bool(stem) and (
        _stem_has_unit_target()
        or (not unit and val_str and _answer_leaks([val_str, exact], [stem]))
    )
    if stem_given:
        return _explicit_conclusion_leaks()

    if _bare_number_in_stem(val_str, unit, stem):
        candidates: list[Any] = []
        if display and display != val_str:
            candidates.append(display)
        for with_unit in (f"{val_str} {unit}", f"{val_str}{unit}"):
            if with_unit not in candidates:
                candidates.append(with_unit)
        if exact is not None and str(exact).strip() != val_str:
            candidates.append(exact)
        if _answer_leaks(candidates, fields):
            return True
        norm_val = _normalize_for_leak(val_str)
        if norm_val:
            expr_re = re.compile(
                rf"(?:=|等于|答案(?:是|为)?|共){re.escape(norm_val)}(?![0-9./])"
            )
            for field in fields:
                if expr_re.search(_normalize_for_leak(str(field))):
                    return True
        return False

    if _answer_leaks([display, val_str, exact], fields):
        return True
    if target_frac is not None and unit and _explicit_conclusion_leaks():
        return True
    return False


def evaluate_gates(bundle: dict, key: bytes) -> list:
    """All five checks run, recording every failure for one bounded repair request."""
    script, scene = bundle["avScript"], bundle["sceneArtifact"]
    sol, audio = bundle["verifiedSolution"], bundle["alignedAudio"]
    timeline = bundle["compiledTimeline"]
    duration = timeline["durationMs"]
    segment = timeline["segmentId"]
    results = []

    shape = validate_btp_bundle(bundle)
    g1 = shape.get("errorCode", "") if not shape["valid"] else ""
    g1_actual = shape.get("path", "") if not shape["valid"] else ""
    for seg in script["segments"]:
        pre = precompile_dual_track(seg["markedSpokenText"], seg["displaySubtitles"])
        if not pre.ok:
            g1 = pre.issues[0].code
            break
    if audio["precision"] not in ("word", "character") or not audio["cues"]:
        g1 = g1 or "ALIGNMENT_DEGENERATE"
    results.append(result("G1", g1, segment=segment, duration=duration, actual=g1_actual))

    math = check_math_consistency(sol, bundle)
    results.append(result("G2", math.get("errorCode") or "" if math["status"] == "PASS" else math.get("errorCode") or "G2_REJECT",
                          segment=segment, duration=duration,
                          actual=str(math.get("evidence") or math.get("actual") or ""),
                          expected=str(math.get("expected") or "")))

    raw_tree = scene.get("sceneTree") if isinstance(scene, dict) else None
    tree = raw_tree if isinstance(raw_tree, dict) else {}
    cue_ids = {cue["cueId"] for cue in audio["cues"]}
    primitive = tree.get("primitiveId") if isinstance(tree, dict) else None
    g3 = ""
    g3_expected = ""
    g3_actual = ""
    pills = tree.get("knownPills", [])
    if not isinstance(pills, list) or any(
        not isinstance(pill, dict) or not isinstance(pill.get("text"), str) or not pill["text"].strip()
        or not isinstance(pill.get("color"), str) or not pill["color"].strip()
        for pill in pills
    ):
        g3 = "INVALID_KNOWN_PILLS"
    allowed_tree = ALLOWED_SCENE_TREE_KEYS
    if not isinstance(scene, dict) or scene.get("tier") != "tier1_ir" or primitive not in PRIMITIVES:
        g3 = "UNKNOWN_PRIMITIVE_ID"
    elif set(tree) - allowed_tree:
        g3 = "UNSUPPORTED_SCENE_PROPERTY"
    elif tree.get("subMode") and (not isinstance(tree["subMode"], str)
                                  or tree["subMode"] not in PRIMITIVES[primitive][1].split(",")):
        g3 = "INVALID_SUBMODE"
    elif isinstance(tree.get("primitiveConfig"), dict):
        g3 = _validate_primitive_config(tree["primitiveConfig"], sol["entities"], duration,
                                        primitive, tree.get("subMode") or "", cue_ids, sol)
        if not tree.get("knownPills") or not tree.get("formulas"):
            g3 = g3 or "MISSING_SCENE_CONTENT"
    elif primitive != "object_cluster" or not isinstance(tree.get("clusterConfig"), dict):
        g3 = "UNGROUNDED_SAMPLE_SCENE"
    else:
        cluster = tree["clusterConfig"]
        if cluster.get("mode") not in ("queue_group", "currency_coins"):
            g3 = "INVALID_CLUSTER_MODE"
        rows = cluster.get("segments") if cluster.get("mode") == "queue_group" else cluster.get("rows")
        if not isinstance(rows, list) or not rows:
            g3 = g3 or "EMPTY_CLUSTER"
        else:
            if not any(isinstance(row, dict) and row.get("startMs") == 0 for row in rows):
                g3 = "INITIAL_GRAPHIC_MISSING"
            count_sum = 0
            for row in rows:
                if not isinstance(row, dict) or not isinstance(row.get("count"), str) or not _REF.fullmatch(row["count"]):
                    g3 = "UNBOUND_SCENE_COUNT"
                    break
                entity_key = _REF.fullmatch(row["count"]).group(1)
                try:
                    count = int(sol["entities"][entity_key])
                    if str(count) != str(sol["entities"][entity_key]) or count < 0:
                        raise ValueError
                except (ValueError, TypeError, KeyError):
                    g3 = "INVALID_SCENE_COUNT"
                    break
                count_sum += count
                required = ("key", "color", "startMs", "endMs")
                if cluster["mode"] == "queue_group":
                    required += ("labelText", "labelPlacement")
                    if row.get("labelPlacement") not in ("topLeft", "topRight", "bottomCenter"):
                        g3 = "INVALID_CLUSTER_PROPERTY"
                else:
                    required += ("shape", "faceLabel", "fillColor", "subtotalLabel")
                    if row.get("shape") not in ("note", "coin"):
                        g3 = "INVALID_CLUSTER_PROPERTY"
                if any(not isinstance(row.get(name), (str, int, float)) for name in required):
                    g3 = "INVALID_CLUSTER_PROPERTY"
                if row.get("endMs", 0) < row.get("startMs", 0):
                    g3 = "INVALID_CLUSTER_TIME"
            if count_sum > 120:
                g3 = "SCENE_RESOURCE_LIMIT"
            if cluster.get("mode") == "queue_group":
                expected_total = queue_expected_total(sol)
                if expected_total is not None and count_sum != expected_total:
                    g3 = "ENTITY_COUNT_MISMATCH"
        if not isinstance(cluster.get("totalGroupKey"), str) or not cluster["totalGroupKey"]:
            g3 = "INVALID_CLUSTER_PROPERTY"
        if not tree.get("knownPills") or not tree.get("formulas"):
            g3 = g3 or "MISSING_SCENE_CONTENT"
    raw_bindings = scene.get("dataBindings") if isinstance(scene, dict) else None
    if not isinstance(raw_bindings, dict):
        g3 = "INVALID_DATA_BINDING"
        bindings_dict: dict[str, Any] = {}
    else:
        bindings_dict = raw_bindings
    if any(not isinstance(bk, str) or bk in _FORBIDDEN_PROTO_KEYS
           or not isinstance(ref, str) or not _REF.fullmatch(ref)
           for bk, ref in bindings_dict.items()):
        g3 = "INVALID_DATA_BINDING"
    for name in _tree_refs(tree) | {m.group(1) for ref in bindings_dict.values()
                                     for m in [_REF.fullmatch(ref)] if m}:
        if name not in sol["entities"] or name in _FORBIDDEN_PROTO_KEYS:
            g3 = "INVALID_DATA_BINDING"
    malformed_sol_in_tree = _malformed_sol_refs(tree)
    if malformed_sol_in_tree:
        g3 = "INVALID_DATA_BINDING"
    formulas = tree.get("formulas", [])
    if not isinstance(formulas, list) or len(formulas) < 2:
        g3 = g3 or "MISSING_FINAL_DERIVATION"
        if g3 == "MISSING_FINAL_DERIVATION":
            g3_expected = f"formulas 至少 2 行且含最终答案 {str(sol.get('finalAnswer', {}).get('value', '')).strip()}"
            g3_actual = f"len={len(formulas) if isinstance(formulas, list) else type(formulas).__name__}"
    else:
        final_value = str(sol.get("finalAnswer", {}).get("value", "")).strip()
        norm_slash = lambda s: re.sub(r"\s*/\s*", "/", s)
        norm_final = norm_slash(final_value)
        def expanded_formula(row: dict) -> str:
            chunks = [str(row.get("prefix", ""))] + [str(token.get("text", ""))
                for token in (row.get("tokens") or []) if isinstance(token, dict)]
            return _ALL_REF.sub(lambda m: str(sol["entities"].get(m.group(1), m.group(0))), "".join(chunks))
        all_expanded = [expanded_formula(row) for row in formulas if isinstance(row, dict)]
        conclusions = [expanded_formula(row) for row in formulas[1:] if isinstance(row, dict)]
        if re.search(r"\d", norm_final):
            try:
                target_frac = Fraction(norm_final)
            except (ValueError, ZeroDivisionError):
                target_frac = None
            sol_unit = str((sol.get("finalAnswer") or {}).get("unit", "")).strip()
            rhs_head_re = re.compile(
                r"^\s*(?:约|共|合计|总共)?\s*(-?\d+(?:\.\d+)?(?:/\d+)?)(?![\d./])\s*([^\d\s=＝:：→➜，。；！？,.()（）]{0,6})"
            )
            neg_prefix_re = re.compile(r"^\s*(?:不是|并非|不等于|≠)")

            def _rhs_matches_target(rhs_text: str) -> bool:
                if neg_prefix_re.match(rhs_text):
                    return False
                m = rhs_head_re.match(rhs_text)
                if not m:
                    return False
                tok_raw, tok_unit = m.group(1), _resolve_unit_prefix(m.group(2))
                if target_frac is not None:
                    try:
                        tok_frac = Fraction(tok_raw)
                    except (ValueError, ZeroDivisionError):
                        return False
                    if tok_frac == target_frac:
                        return True
                    if tok_unit and sol_unit and _is_known_unit(tok_unit) \
                            and same_quantity(tok_frac, tok_unit, target_frac, sol_unit):
                        return True
                    return False
                return tok_raw == norm_final

            has_conclusion = False
            for line in conclusions:
                norm_line = norm_slash(line)
                if re.search(r"[=＝]", norm_line):
                    eq_rhs = re.split(r"[=＝]", norm_line)[-1]
                    if _rhs_matches_target(eq_rhs):
                        has_conclusion = True
                        break
            if (not has_conclusion and re.fullmatch(r"-?\d+/\d+", norm_final)
                    and any(re.search(r"[=＝]", l) for l in all_expanded)):
                # 仅分数最终答案且前置已有等式推导时，允许不含 '=' 的末行在肯定分隔符后给出精确分数值
                pos_sep_re = re.compile(r"[:：→➜]|占|(?<!不)是|(?<!非)为|即")
                for line in conclusions:
                    norm_line = norm_slash(line)
                    if re.search(r"[=＝]", norm_line):
                        continue
                    matches = list(pos_sep_re.finditer(norm_line))
                    if not matches:
                        continue
                    tail = norm_line[matches[-1].end():]
                    if _rhs_matches_target(tail):
                        has_conclusion = True
                        break
        else:
            has_conclusion = bool(final_value) and any(
                re.search(r"[=＝:：→➜]|对应|是|为", line) and final_value in line
                for line in conclusions)
        if not has_conclusion:
            g3 = g3 or "MISSING_FINAL_DERIVATION"
            if g3 == "MISSING_FINAL_DERIVATION":
                g3_expected = f"formulas[1:] 含 = {final_value}"
                g3_actual = " | ".join(conclusions)[:160]
    raw_gates = tree.get("interactionGates")
    if raw_gates is not None and not isinstance(raw_gates, list):
        g3 = "INVALID_INTERACTION_GATE"
        gates = []
    else:
        raw_gate_list = raw_gates or []
        if any(not isinstance(g, dict) for g in raw_gate_list):
            g3 = "INVALID_INTERACTION_GATE"
        gates = [g for g in raw_gate_list if isinstance(g, dict)]
    for gate in gates:
        options = gate.get("options")
        correct = gate.get("correctOptionIndex")
        prompt = str(gate.get("prompt") or "")
        option_texts = [str(item).strip() for item in options] if isinstance(options, list) else []
        if (not isinstance(options, list) or not 2 <= len(options) <= 3
                or any(not isinstance(item, str) or not item.strip() for item in options)
                or not isinstance(correct, int) or isinstance(correct, bool)
                or not 0 <= correct < len(options) or not str(gate.get("gentleHint") or "").strip()
                or gate.get("cueId") not in cue_ids or _META_GATE_PROMPT.search(prompt)
                or any(item in _GENERIC_GATE_OPTIONS for item in option_texts)):
            g3 = "INVALID_INTERACTION_GATE"
    if g3 == "INVALID_DATA_BINDING":
        entities_dict = sol.get("entities") if isinstance(sol.get("entities"), dict) else {}
        bad_items: list[str] = []
        if not isinstance(raw_bindings, dict):
            bad_items.append(f"dataBindings={type(raw_bindings).__name__}")
        else:
            for bk, bv in bindings_dict.items():
                if not isinstance(bk, str) or bk in _FORBIDDEN_PROTO_KEYS:
                    bad_items.append(f"forbidden_key={bk}")
                elif not isinstance(bv, str) or not _REF.fullmatch(bv):
                    bad_items.append(f"{bk}={str(bv)[:40]}")
                else:
                    ek = _REF.fullmatch(bv).group(1)
                    if ek not in entities_dict or ek in _FORBIDDEN_PROTO_KEYS:
                        bad_items.append(f"$sol.entities.{ek}")
        for name in sorted(_tree_refs(tree)):
            if name not in entities_dict or name in _FORBIDDEN_PROTO_KEYS:
                bad_items.append(f"$sol.entities.{name}")
        for frag in malformed_sol_in_tree:
            bad_items.append(frag)
        seen_bad: set[str] = set()
        unique_bad = [x for x in bad_items if not (x in seen_bad or seen_bad.add(x))]
        g3_actual = ", ".join(unique_bad)[:200]
        g3_expected = ", ".join(sorted(str(k) for k in entities_dict.keys()))[:200]
    elif g3 in ("MISSING_PRIMITIVE_FIELD", "UNBOUND_SCENE_COUNT", "INVALID_SUBMODE", "UNKNOWN_PRIMITIVE_ID"):
        sub_mode = str(tree.get("subMode") or "")
        cfg = tree.get("primitiveConfig") if isinstance(tree.get("primitiveConfig"), dict) else {}
        prim_str = str(primitive or "")
        g3_actual = f"primitiveId={prim_str}, subMode={sub_mode}"[:200]
        if g3 == "UNKNOWN_PRIMITIVE_ID":
            g3_expected = "tier1_ir with valid primitiveId in PRIMITIVES"
        elif g3 == "INVALID_SUBMODE":
            allowed_modes = PRIMITIVES[prim_str][1] if prim_str in PRIMITIVES else ""
            g3_expected = f"allowed subModes: {allowed_modes}"[:200]
        else:
            core = primitive_core_fields(prim_str, sub_mode, cfg)
            if core:
                g3_expected = f"required fields: {', '.join(core)}"[:200]
            elif prim_str == "object_cluster":
                g3_expected = "bound $sol.entities.<key> in clusterConfig counts"
            else:
                g3_expected = "valid bound $sol.entities.<key> fields"
    elif g3 != "MISSING_FINAL_DERIVATION":
        g3_expected = ""
        g3_actual = ""
    results.append(result("G3", g3, segment=segment, duration=duration,
                          expected=g3_expected if g3 else "",
                          actual=g3_actual if g3 else ""))

    pills = tree.get("knownPills") if isinstance(tree.get("knownPills"), list) else []
    formulas = tree.get("formulas") if isinstance(tree.get("formulas"), list) else []
    g4 = ""
    if len(pills) > 3 or len(formulas) > 4:
        g4 = "ZONE_DENSITY_EXCEEDED"
    boxes = []
    raw_anns = tree.get("annotations")
    if raw_anns is not None and not isinstance(raw_anns, list):
        g4 = "ANNOTATION_OUT_OF_BOUNDS"
        ann_list: list[Any] = []
    else:
        ann_list = raw_anns or []
    for ann in ann_list:
        if not isinstance(ann, dict):
            g4 = "ANNOTATION_OUT_OF_BOUNDS"
            continue
        if ann.get("fontPx", 12) < 12:
            ann["fontPx"] = 12  # zero-token, bounded readability heal
        if ann.get("role") in ("label", "pill", "formula") and _BAD_TEXT.search(str(ann.get("text", ""))):
            g4 = "PLACEHOLDER_VISIBLE"
        if ann.get("x", 0) < 0 or ann.get("y", 0) < 0 or ann.get("x", 0) > 390 or ann.get("y", 0) > 844:
            g4 = "ANNOTATION_OUT_OF_BOUNDS"
        if ann.get("role") in ("label", "pill", "formula"):
            x, y = ann.get("x", 0), ann.get("y", 0)
            w, h = ann.get("w", 48), ann.get("h", 24)
            if all(isinstance(v, (int, float)) for v in (x, y, w, h)):
                # Pure geometry: move only later labels, and only inside the canvas.
                while any(x < bx + bw and bx < x + w and y < by + bh and by < y + h
                          for bx, by, bw, bh in boxes) and y + h + 8 <= 844:
                    y += 8
                ann["y"] = y
                if y + h > 844 or x + w > 390 or any(
                        x < bx + bw and bx < x + w and y < by + bh and by < y + h
                        for bx, by, bw, bh in boxes):
                    g4 = "ANNOTATION_COLLISION"
                boxes.append((x, y, w, h))
    if tree.get("emptyOverride") or tree.get("dropLastFrameGraphics"):
        g4 = "BLANK_SCENE"
    if _BAD_TEXT.search(json.dumps(tree, ensure_ascii=False)):
        g4 = "PLACEHOLDER_VISIBLE"
    results.append(result("G4-Lite", g4, segment=segment, duration=duration))

    stem = str(bundle.get("problemSpec", {}).get("statementText", ""))
    initial_subtitles = [str(item.get("text", "")) for item in (timeline.get("subtitles") or [])
                         if isinstance(item, dict) and item.get("startMs") == 0]
    initial_pills = [pill.get("text", "") for pill in pills if isinstance(pill, dict)]
    initial_annotations = [ann.get("text", "") for ann in ann_list
                           if isinstance(ann, dict) and float(ann.get("startMs", 0) or 0) <= 0]
    initial_formulas = [row for row in formulas
                        if isinstance(row, dict) and float(row.get("unlockMs") or 0) <= 0]
    g5 = ""
    if answer_leaks_for_context(sol["finalAnswer"], initial_subtitles + initial_pills + initial_annotations, stem):
        g5 = "FIRST_FRAME_ANSWER_LEAK"
    if answer_leaks_for_context(sol["finalAnswer"], [json.dumps(row, ensure_ascii=False) for row in initial_formulas], stem) \
            or any(any(str(token.get("text", "")).strip() in ("=", "等于")
                       for token in (row.get("tokens") or []) if isinstance(token, dict))
                   for row in initial_formulas):
        g5 = "FIRST_FRAME_ANSWER_LEAK"
    progress = next((track for track in timeline["tracks"] if track["channel"] == "progress"), None)
    first_motion = min((frame["timeMs"] for frame in progress["keyframes"] if frame["value"] > 0), default=None) if progress else None
    first_formula = min((frame["timeMs"] for track in timeline["tracks"]
                         if track["channel"] == "visibleFormulaCount"
                         for frame in track["keyframes"] if frame["value"] > 0), default=duration)
    if first_motion is None or first_motion > first_formula:
        g5 = g5 or "FORMULA_BEFORE_VISUAL"
    cue_times = sorted({0.0, float(duration),
                        *(float(c["startMs"]) for c in audio["cues"]),
                        *(float(c["endMs"]) for c in audio["cues"])})
    if any(b - a > 25000 for a, b in zip(cue_times, cue_times[1:])):
        g5 = g5 or "DERIVATION_DEAD_SCREEN"
    if not script.get("learningObjectives") or not script.get("stateContracts") or not gates:
        g5 = g5 or "PEDAGOGY_INCOMPLETE"
    formula_track = next((track for track in timeline["tracks"]
                          if track["channel"] == "visibleFormulaCount"), None)
    if not formula_track or not any(frame["timeMs"] < duration and frame["value"] >= len(formulas)
                                    for frame in formula_track["keyframes"]):
        g5 = g5 or "FORMULA_TERMINAL_INCOMPLETE"
    results.append(result("G5-Fast", g5, segment=segment, duration=duration))
    return results


def trusted(bundle: dict, key: bytes) -> dict:
    return validate_trusted_btp_bundle(bundle, lambda item: verify(item, key), time.time() * 1000)
