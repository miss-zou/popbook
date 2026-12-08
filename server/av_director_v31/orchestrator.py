from __future__ import annotations

"""V3.1 lesson state machine: exact cache, dual math, director, audio, gates."""

import copy
import hashlib
import inspect
import itertools
import json
import math
import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
from pathlib import Path
from typing import Any, Callable

from server.agent_memory_store import AgentMemoryStore, _assert_privacy_clean, normalize_problem_stem
from server.btp_schema import _answer_leaks, btp_cache_key, validate_trusted_btp_bundle
from server.cosyvoice_aligned_tts import AlignmentDegenerateError
from server.cue_precompiler import precompile_dual_track, precompile_marked_spoken_text
from server.g2_math_checker import check_math_consistency, polygon_expected_edges
from server.model_gateway import ExecutionLedger, ModelGateway
from server.solution_engine.engine import solve_problem
from server.solution_engine.formalizer import (
    PROMPT_A, PROMPT_B, build_ir_repair_prompt, is_repairable_ir_error, unwrap_ir
)
from server.solution_engine.rational_solver import solve_ir
from server.tts_provider_adapter import TTSProviderAdapter
from .director import TeachingDirector, _clean_display_subtitles, _json_response, _sanitize_llm_cue_markup
from .catalog_prompt import PRIMITIVES, SCENE_CONTRACT
from .gates import (
    ALLOWED_SCENE_TREE_KEYS, VERSION, answer_leaks_for_context,
    digest, evaluate_gates, primitive_core_fields, result, sign, trusted
)
from .prompts import PROMPT_VERSION

PROTOCOL_VERSION = "btp.v3.1"
VALIDATOR_VERSION = VERSION

_THREE_TERM_EQUATION = re.compile(
    r"(?<![\d.])(?P<a>\d+(?:\.\d+)?)\s*(?P<op1>[+\-×*÷/])\s*"
    r"(?P<b>\d+(?:\.\d+)?)\s*(?P<op2>[+\-×*÷/])\s*"
    r"(?P<c>\d+(?:\.\d+)?)\s*=\s*(?P<d>\d+(?:\.\d+)?)(?![\d.])"
)
_FORBIDDEN_PROTO_KEYS = frozenset({"__proto__", "constructor", "prototype"})
_SOL_SHORTHAND_RE = re.compile(r"\$sol\.(?!entities\.)([A-Za-z_][A-Za-z0-9_]*)(?![.A-Za-z0-9_])")
_SOL_ENTITY_REF_RE = re.compile(r"^\$sol\.entities\.([A-Za-z_][A-Za-z0-9_]*)$")
_SOL_ENTITY_ALL_RE = re.compile(r"\$sol\.entities\.([A-Za-z_][A-Za-z0-9_]*)")


def _normalize_sol_shorthand(value: Any, entities: dict) -> Any:
    """仅将 sceneTree 中真实存在于 entities 的合法简写 $sol.<key> 规范化为 $sol.entities.<key>。"""
    if not entities:
        return value
    if isinstance(value, str):
        if "$sol." not in value:
            return value
        return _SOL_SHORTHAND_RE.sub(
            lambda m: (f"$sol.entities.{m.group(1)}"
                       if m.group(1) in entities and m.group(1) not in _FORBIDDEN_PROTO_KEYS
                       else m.group(0)),
            value,
        )
    if isinstance(value, dict):
        return {k: _normalize_sol_shorthand(v, entities) for k, v in value.items()}
    if isinstance(value, list):
        return [_normalize_sol_shorthand(item, entities) for item in value]
    return value


def _auto_heal_missing_parens_in_text(text: str) -> str:
    """Add parentheses only where exactly one placement proves the stated result."""
    def calculate(left: Fraction, op: str, right: Fraction) -> Fraction:
        if op == "+":
            return left + right
        if op == "-":
            return left - right
        if op in ("×", "*"):
            return left * right
        return left / right

    def heal(match: re.Match[str]) -> str:
        a, b, c, d = (Fraction(match.group(k)) for k in ("a", "b", "c", "d"))
        op1, op2 = match.group("op1"), match.group("op2")
        candidates = []
        try:
            if calculate(calculate(a, op1, b), op2, c) == d:
                candidates.append(f"({match.group('a')} {op1} {match.group('b')}) {op2} {match.group('c')} = {match.group('d')}")
        except ZeroDivisionError:
            pass
        try:
            if calculate(a, op1, calculate(b, op2, c)) == d:
                candidates.append(f"{match.group('a')} {op1} ({match.group('b')} {op2} {match.group('c')}) = {match.group('d')}")
        except ZeroDivisionError:
            pass
        try:
            if op1 in ("×", "*", "÷", "/") and op2 in ("+", "-"):
                natural = calculate(calculate(a, op1, b), op2, c)
            else:
                natural = calculate(a, op1, calculate(b, op2, c)) if op2 in ("×", "*", "÷", "/") else calculate(calculate(a, op1, b), op2, c)
            if natural == d:
                return match.group(0)
        except ZeroDivisionError:
            pass
        return candidates[0] if len(candidates) == 1 else match.group(0)

    return _THREE_TERM_EQUATION.sub(heal, text)


def _heal_scene_formulas(scene: dict) -> dict:
    if not isinstance(scene, dict):
        return {}
    normalized = copy.deepcopy(scene)
    if ("sceneTree" not in normalized and "moduleCode" not in normalized
            and normalized.get("primitiveId") in PRIMITIVES):
        normalized["sceneTree"] = {
            k: copy.deepcopy(v) for k, v in normalized.items() if k in ALLOWED_SCENE_TREE_KEYS
        }
    if normalized.get("dataBindings") is None or normalized.get("dataBindings") == []:
        normalized["dataBindings"] = {}
    tree = normalized.get("sceneTree")
    if isinstance(tree, dict) and isinstance(tree.get("formulas"), list):
        for row in tree["formulas"]:
            if isinstance(row, dict):
                for key in ("expr", "lhs", "text", "rhs"):
                    if isinstance(row.get(key), str):
                        row[key] = _auto_heal_missing_parens_in_text(row[key])
                if isinstance(row.get("tokens"), list):
                    for tok in row["tokens"]:
                        if isinstance(tok, dict) and isinstance(tok.get("text"), str):
                            tok["text"] = _auto_heal_missing_parens_in_text(tok["text"])
    return normalized


def _source_stub() -> dict:
    return {"ref": "text-only", "crop": {"x": 0, "y": 0, "width": 0, "height": 0},
            "evidenceBoxes": []}


def _safe_warmup(solution: dict, stem: str = "") -> dict:
    warm = copy.deepcopy(solution.get("stage0Warmup", {}))
    answer = solution.get("finalAnswer", {})
    warm["knownConditions"] = [item for item in warm.get("knownConditions", [])
                               if not answer_leaks_for_context(answer, [str(item)], stem)]
    if answer_leaks_for_context(answer, [str(warm.get("coreQuestion", ""))], stem):
        warm["coreQuestion"] = "根据已知条件求出题目所问的量"
    if answer_leaks_for_context(answer, [str(warm.get("unitReminder", ""))], stem):
        warm["unitReminder"] = ""
    return warm


def _problem_spec(stem: str, solution: dict) -> dict:
    warm = solution["stage0Warmup"]
    return {"problemId": hashlib.sha256(stem.encode()).hexdigest()[:16],
            "sourceImage": _source_stub(), "statementText": stem, "formulas": [],
            "knownQuantities": [], "goal": warm["coreQuestion"], "geometryRelations": [],
            "unit": solution["finalAnswer"].get("unit", ""), "gradeBand": "小学", "ambiguities": []}


_STAGE_DIR_PREFIX_RE = re.compile(r"^(?:思考提问|思考一下|提问|观察思考)[，,、：:\s]*")


def _align_gate_cue_to_question_end(marked: str, gate_cue_ids: set[str]) -> str:
    """Keep interaction gate cue endMs aligned to the end of the question sentence."""
    if not gate_cue_ids or not marked:
        return marked
    for cid in gate_cue_ids:
        pattern = re.compile(
            rf'(<cue\s+id="{re.escape(cid)}">)(.*?)(</cue>)(.*)',
            re.DOTALL,
        )
        match = pattern.search(marked)
        if not match:
            continue
        open_tag, inner, close_tag, tail = match.groups()
        if "<cue" in tail:
            continue
        q_match = re.search(r"([？?][”\"'\s]*)$", tail)
        if not q_match:
            continue
        tail_body = tail[: q_match.start()]
        tail_punct = q_match.group(1)
        cleaned_inner = _STAGE_DIR_PREFIX_RE.sub("", inner).strip()
        if cleaned_inner:
            merged = cleaned_inner + tail_body
        else:
            merged = re.sub(r"^[，,、：:\s]+", "", tail_body)
        if not merged.strip():
            continue
        marked = marked[: match.start()] + open_tag + merged + close_tag + tail_punct
    return marked


def _script_shape(script: dict, plan: dict) -> dict:
    if not isinstance(script, dict):
        script = {}
    if not isinstance(plan, dict):
        plan = {}
    raw_obj = script.get("learningObjectives")
    if isinstance(raw_obj, str):
        objectives = [raw_obj.strip()] if raw_obj.strip() else []
    elif isinstance(raw_obj, list):
        objectives = [str(item).strip() for item in raw_obj
                      if isinstance(item, (str, int, float)) and str(item).strip()]
    else:
        objectives = []
    if not objectives:
        objectives = ["理解数量关系并正确列式解答"]

    raw_states = plan.get("stateContracts") or script.get("stateContracts") or []
    if not isinstance(raw_states, list):
        raw_states = []
    states = [{"stateId": str(s.get("stateId") or "").strip() or ("state_" + str(i)),
               "invariant": str(s.get("invariant") or "").strip() or "教学对象状态保持一致"}
              for i, s in enumerate(raw_states) if isinstance(s, dict)]
    if not states:
        states = [{"stateId": "state_0", "invariant": "教学对象状态保持一致"}]

    raw_gates = plan.get("interactionGates") if isinstance(plan.get("interactionGates"), list) else []
    gate_cue_ids = {
        str(g.get("cueId") or "").strip()
        for g in raw_gates
        if isinstance(g, dict) and str(g.get("cueId") or "").strip()
    }

    raw_segs = script.get("segments") if isinstance(script.get("segments"), list) else []
    segments = []
    for idx, seg in enumerate(raw_segs):
        if not isinstance(seg, dict):
            continue
        marked = _align_gate_cue_to_question_end(str(seg.get("markedSpokenText") or ""), gate_cue_ids)
        clean_marked = re.sub(r"</?cue\b[^>]*>", "", marked).strip()
        if clean_marked and clean_marked[-1] not in "。！？!?；;":
            marked += "。"
        subtitles = _auto_heal_missing_parens_in_text(_clean_display_subtitles(
            seg.get("displaySubtitles"), marked))
        raw_spans = seg.get("spans") if isinstance(seg.get("spans"), list) else []
        spans = []
        for sp in raw_spans:
            if isinstance(sp, dict) and str(sp.get("cueId") or "").strip():
                spans.append({
                    "cueId": str(sp["cueId"]).strip(),
                    "intent": str(sp.get("intent") or sp.get("action") or sp.get("label") or "推进视觉推演").strip() or "推进视觉推演",
                })
        if not spans:
            pre = precompile_marked_spoken_text(marked)
            spans = [{"cueId": c.cue_id, "intent": "推进视觉推演"} for c in pre.cues]
        raw_inters = seg.get("interactions") if isinstance(seg.get("interactions"), list) else []
        interactions = []
        for it in raw_inters:
            if isinstance(it, dict) and str(it.get("gateId") or "").strip():
                interactions.append({
                    "gateId": str(it["gateId"]).strip(),
                    "intent": str(it.get("intent") or it.get("prompt") or "课堂互动检验").strip() or "课堂互动检验",
                })
        raw_rels = seg.get("expectedRelations")
        if isinstance(raw_rels, list):
            relations = [x if isinstance(x, str) else json.dumps(x, ensure_ascii=False)
                         if isinstance(x, (dict, list)) else str(x) for x in raw_rels]
        elif isinstance(raw_rels, str) and raw_rels.strip():
            relations = [raw_rels]
        else:
            relations = []
        segments.append({
            "segmentId": str(seg.get("segmentId") or f"seg{idx + 1}").strip() or f"seg{idx + 1}",
            "markedSpokenText": marked,
            "displaySubtitles": subtitles,
            "spans": spans,
            "interactions": interactions,
            "expectedRelations": relations,
        })
    return {"learningObjectives": objectives, "stateContracts": states, "segments": segments}


_NON_ENTITY_KEYS = frozenset({
    "startMs", "endMs", "unlockMs", "durationMs", "convergeStartMs", "convergeEndMs",
    "fontPx", "x", "y", "w", "h", "opacity", "scale", "correctOptionIndex", "cueId",
})
_SAFE_ERROR_CODE = re.compile(r"^[A-Z][A-Z0-9_]{2,64}$")
_ENTITY_REF = re.compile(r"^\$sol\.entities\.([A-Za-z_][A-Za-z0-9_]*)$")
_SUM_DIFF_FIELDS = ("baseValue", "diffValue", "totalValue", "remainEqualSum")
_SUM_DIFF_HINTS = {
    "baseValue": {"base", "smaller", "equalpart", "per"},
    "diffValue": {"diff", "difference", "gap", "surplus", "deficit"},
    "totalValue": {"total", "sum", "all"},
    "remainEqualSum": {"equal", "equalsum", "remain", "twobase"},
}


def _entity_key_score(key: str, field: str) -> int:
    normalized = re.sub(r"(?<!^)(?=[A-Z])", "_", key).lower()
    tokens = set(re.split(r"[^a-z0-9]+", normalized)) - {""}
    return len(tokens & _SUM_DIFF_HINTS.get(field, set()))


def _config_number(value: Any, entities: dict) -> Fraction | None:
    if isinstance(value, str):
        match = _ENTITY_REF.fullmatch(value)
        if not match or match.group(1) not in entities:
            return None
        value = entities[match.group(1)]
    if isinstance(value, bool) or not isinstance(value, (int, float, str)):
        return None
    try:
        number = Fraction(str(value))
    except (ValueError, ZeroDivisionError):
        return None
    return number if number >= 0 else None


def _valid_sum_diff(values: tuple[Fraction | None, ...]) -> bool:
    if any(value is None for value in values):
        return False
    base, diff, total, equal = values
    return equal == 2 * base and (total == 2 * base + diff or 2 * base == total + diff)


def _repair_sum_diff_config(config: dict, entities: dict) -> dict:
    """Repair only a permutation of the existing four-tuple, never invent quantities."""
    originals = [config.get(field) for field in _SUM_DIFF_FIELDS]
    resolved = tuple(_config_number(value, entities) for value in originals)
    if _valid_sum_diff(resolved):
        return config
    verified_values = set()
    for value in entities.values():
        number = _config_number(value, {})
        if number is not None:
            verified_values.add(number)
    if any(value is None or value not in verified_values for value in resolved):
        return config
    base, diff, total, _ = resolved
    if base is not None and diff is not None and total is not None \
            and (total == 2 * base + diff or 2 * base == total + diff):
        equal = 2 * base
        matches = [key for key in entities if _config_number(entities[key], {}) == equal]
        if matches:
            key = max(matches, key=lambda item: (_entity_key_score(item, "remainEqualSum"), item))
        else:
            key = "derived_equal_sum"
            suffix = 2
            while key in entities and _config_number(entities[key], {}) != equal:
                key = f"derived_equal_sum_{suffix}"
                suffix += 1
            entities[key] = int(equal) if equal.denominator == 1 else str(equal)
        return {**config, "remainEqualSum": "$sol.entities." + key}
    best: tuple[int, int, tuple[int, ...]] | None = None
    for order in itertools.permutations(range(4)):
        candidate = tuple(resolved[index] for index in order)
        if not _valid_sum_diff(candidate):
            continue
        unchanged = sum(index == position for position, index in enumerate(order))
        hint_score = sum(_entity_key_score(str(originals[index]), field)
                         for field, index in zip(_SUM_DIFF_FIELDS, order)
                         if isinstance(originals[index], str) and _ENTITY_REF.fullmatch(originals[index]))
        score = (unchanged, hint_score, tuple(-index for index in order))
        if best is None or score > best:
            best = score
    if best is None:
        return config
    order = tuple(-index for index in best[2])
    return {**config, **{field: originals[index] for field, index in zip(_SUM_DIFF_FIELDS, order)}}


_FRACTION_HINTS = {
    "totalParts": {"total": 1, "all": 1, "whole": 3, "original": 4},
    "removedParts": {"removed": 3, "used": 2, "eaten": 2, "poured": 2, "taken": 2},
    "remainParts": {"remain": 2, "remaining": 3, "final": 4, "left": 2, "rest": 2},
}


def _fraction_key_score(key: str, field: str) -> int:
    normalized = re.sub(r"(?<!^)(?=[A-Z])", "_", key).lower()
    tokens = set(re.split(r"[^a-z0-9]+", normalized)) - {""}
    return sum(weight for token, weight in _FRACTION_HINTS[field].items() if token in tokens)


def _repair_fraction_config(config: dict, entities: dict) -> dict:
    """Derive a complement only from an explicit <=16 whole and explicit part binding."""
    fields = ("totalParts", "removedParts", "remainParts")
    current = tuple(_config_number(config.get(field), entities) for field in fields)
    if all(value is not None for value in current) and 2 <= current[0] <= 16 \
            and 0 < current[1] < current[0] and 0 < current[2] < current[0] \
            and current[1] + current[2] == current[0]:
        return config

    def bound(field: str) -> tuple[str, Fraction] | None:
        ref = config.get(field)
        if not isinstance(ref, str) or not _ENTITY_REF.fullmatch(ref):
            return None
        key = _ENTITY_REF.fullmatch(ref).group(1)
        value = _config_number(entities.get(key), {})
        return (key, value) if value is not None else None

    total = bound("totalParts")
    removed = bound("removedParts")
    remain = bound("remainParts")
    if total is not None and 2 <= total[1] <= 16:
        if remain is not None and 0 < remain[1] < total[1]:
            missing_field, missing_value, missing_key = "removedParts", total[1] - remain[1], "derived_removed_parts"
        elif removed is not None and 0 < removed[1] < total[1]:
            missing_field, missing_value, missing_key = "remainParts", total[1] - removed[1], "derived_remain_parts"
        else:
            return config
        if missing_value <= 0:
            return config
        matches = [key for key, value in entities.items() if _config_number(value, {}) == missing_value]
        if matches:
            key = max(matches, key=lambda item: (_fraction_key_score(item, missing_field), item))
        else:
            key = missing_key
            suffix = 2
            while key in entities and _config_number(entities[key], {}) != missing_value:
                key = f"{missing_key}_{suffix}"
                suffix += 1
            entities[key] = int(missing_value) if missing_value.denominator == 1 else str(missing_value)
        return {**config, missing_field: "$sol.entities." + key}
    return config


def _repair_periodic_config(config: dict, entities: dict, stem: str) -> dict:
    """Keep periodic totalCount bound even when the director emits a literal."""
    total_ref = config.get("totalCount")
    if isinstance(total_ref, str) and _ENTITY_REF.fullmatch(total_ref):
        return config
    literal = _config_number(total_ref, entities)
    numeric = [(key, _config_number(value, {})) for key, value in entities.items()]
    numeric = [(key, value) for key, value in numeric
               if value is not None and 1 <= value <= 120]

    def score(item: tuple[str, Fraction]) -> tuple[int, int, str]:
        key, value = item
        normalized = re.sub(r"(?<!^)(?=[A-Z])", "_", key).lower()
        tokens = set(re.split(r"[^a-z0-9]+", normalized)) - {""}
        semantic = len(tokens & {"target", "total", "count", "index", "position", "bead", "number"})
        return semantic, int(value == literal), key

    candidates = sorted(numeric, key=score, reverse=True)
    if literal is not None:
        exact = [item for item in candidates if item[1] == literal]
        if exact:
            candidates = exact
        elif _literal_is_known_in_stem(float(literal), stem):
            key = "derived_total_count"
            suffix = 2
            while key in entities and _config_number(entities[key], {}) != literal:
                key = f"derived_total_count_{suffix}"
                suffix += 1
            entities[key] = int(literal) if literal.denominator == 1 else str(literal)
            return {**config, "totalCount": "$sol.entities." + key}
    if not candidates:
        return config
    key = candidates[0][0]
    return {**config, "totalCount": "$sol.entities." + key}


def _repair_polygon_config(config: dict, entities: dict, solution: dict) -> dict:
    expected = polygon_expected_edges(solution, config)
    if expected is None:
        return config
    key = "derived_outer_edges"
    suffix = 2
    while key in entities and _config_number(entities[key], {}) != expected:
        key = f"derived_outer_edges_{suffix}"
        suffix += 1
    entities[key] = expected
    return {**config, "outerEdgeCount": "$sol.entities." + key}


def _literal_is_known_in_stem(value: int | float, stem: str) -> bool:
    try:
        target = Fraction(str(value))
    except (ValueError, ZeroDivisionError):
        return False
    for token in re.findall(r"(?<![0-9./])\d+(?:\.\d+)?(?![0-9./])", stem):
        if Fraction(token) == target:
            return True
    return False


_CLUSTER_PALETTE = (
    ("#2563EB", "#DBEAFE"),
    ("#059669", "#D1FAE5"),
    ("#D97706", "#FEF3C7"),
    ("#7C3AED", "#EDE9FE"),
)


def _parse_nonneg_int(val: Any) -> int | None:
    if isinstance(val, bool):
        return None
    if isinstance(val, int):
        return val if val >= 0 else None
    if isinstance(val, float):
        if math.isfinite(val) and val >= 0 and val.is_integer():
            return int(val)
        return None
    if isinstance(val, str) and re.fullmatch(r"\s*\d+\s*", val):
        return int(val.strip())
    return None


def _entity_as_nonneg_int(val: Any) -> int | None:
    if isinstance(val, bool):
        return None
    if isinstance(val, int):
        return val if val >= 0 else None
    if isinstance(val, (float, str)):
        if isinstance(val, float) and not math.isfinite(val):
            return None
        try:
            frac = Fraction(str(val).strip())
        except (ValueError, ZeroDivisionError):
            return None
        if frac.denominator == 1 and frac.numerator >= 0:
            return int(frac.numerator)
    return None


def _cluster_entity_score(ek: str, hint_text: str) -> int:
    ek_lower = ek.lower()
    hint_lower = hint_text.lower()
    score = _entity_key_score(ek, hint_text)
    ek_tokens = set(re.split(r"[^a-z0-9]+", re.sub(r"(?<!^)(?=[A-Z])", "_", ek).lower())) - {""}
    hint_tokens = set(re.split(r"[^a-z0-9]+", re.sub(r"(?<!^)(?=[A-Z])", "_", hint_text).lower())) - {""}
    score += len(ek_tokens & hint_tokens) * 2
    if "元" in hint_text and any(k in ek_lower for k in ("yuan", "one")):
        score += 5
    if "分米" in hint_text and any(k in ek_lower for k in ("dm", "fenmi", "decimeter")):
        score += 5
    if "厘米" in hint_text and any(k in ek_lower for k in ("cm", "limi", "centimeter")):
        score += 5
    if "角" in hint_text and any(k in ek_lower for k in ("jiao", "dime", "tenth")):
        score += 5
    if "分" in hint_text and "分米" not in hint_text and any(k in ek_lower for k in ("fen", "cent", "hundredth")):
        score += 5
    if "米" in hint_text and "分米" not in hint_text and "厘米" not in hint_text and any(k in ek_lower for k in ("meter", "mi")):
        score += 5
    if ek_lower and ek_lower in hint_lower:
        score += 3
    return score


def _repair_object_cluster_config(config: dict, entities: dict, sub_mode: str, stem: str) -> dict:
    """对齐 object_cluster 的 mode/数组字段，按语义择优绑定已有实体或题干明示整数，绝不绑定幻觉数字。"""
    out = copy.deepcopy(config)
    raw_mode = out.get("mode")
    if raw_mode in ("queue_group", "currency_coins"):
        eff_mode = raw_mode
    elif sub_mode in ("queue_group", "currency_coins"):
        eff_mode = sub_mode
    elif isinstance(out.get("rows"), list) or isinstance(out.get("coins"), list):
        eff_mode = "currency_coins"
    else:
        eff_mode = "queue_group"
    out["mode"] = eff_mode

    list_key = "rows" if eff_mode == "currency_coins" else "segments"
    raw_list = out.get(list_key)
    if not (isinstance(raw_list, list) and raw_list and any(isinstance(r, dict) for r in raw_list)):
        migrated = None
        for alt_key in ("rows", "segments", "coins", "items", "groups"):
            alt = out.get(alt_key)
            if isinstance(alt, list) and alt and any(isinstance(r, dict) for r in alt):
                migrated = copy.deepcopy(alt)
                break
        if migrated is None:
            return out
        out[list_key] = migrated

    rows = out[list_key]
    used_keys: set[str] = set()
    for row in rows:
        if isinstance(row, dict) and isinstance(row.get("count"), str):
            m = _SOL_ENTITY_REF_RE.fullmatch(row["count"].strip())
            if m and m.group(1) in entities and m.group(1) not in _FORBIDDEN_PROTO_KEYS:
                used_keys.add(m.group(1))

    for row in rows:
        if not isinstance(row, dict):
            continue
        raw_count = row.get("count")
        if isinstance(raw_count, str):
            m = _SOL_ENTITY_REF_RE.fullmatch(raw_count.strip())
            if m and m.group(1) in entities and m.group(1) not in _FORBIDDEN_PROTO_KEYS:
                row["count"] = f"$sol.entities.{m.group(1)}"
                used_keys.add(m.group(1))
                continue
        target_int = _parse_nonneg_int(raw_count)
        if target_int is None:
            continue
        candidates = [
            ek for ek, ev in entities.items()
            if ek not in _FORBIDDEN_PROTO_KEYS and _entity_as_nonneg_int(ev) == target_int
        ]
        if candidates:
            hint_parts = [
                str(row.get(k) or "")
                for k in ("key", "faceLabel", "labelText", "subtotalLabel", "label")
                if isinstance(row.get(k), str) and str(row.get(k)).strip()
            ]
            hint_text = " ".join(hint_parts)
            chosen = max(
                candidates,
                key=lambda ek: (_cluster_entity_score(ek, hint_text), 1 if ek not in used_keys else 0, ek),
            )
            used_keys.add(chosen)
            row["count"] = f"$sol.entities.{chosen}"
        elif _literal_is_known_in_stem(target_int, stem):
            dkey = "derived_cluster_count"
            suffix = 2
            while dkey in entities and _entity_as_nonneg_int(entities[dkey]) != target_int:
                dkey = f"derived_cluster_count_{suffix}"
                suffix += 1
            entities[dkey] = target_int
            used_keys.add(dkey)
            row["count"] = f"$sol.entities.{dkey}"

    out.setdefault("totalGroupKey", "all")
    valid_placements = ("topLeft", "topRight", "bottomCenter")
    if eff_mode == "currency_coins":
        out["summaryLabel"] = str(out.get("summaryLabel") or "合计").strip() or "合计"
        for idx, row in enumerate(rows):
            if not isinstance(row, dict):
                continue
            default_color, default_fill = _CLUSTER_PALETTE[idx % len(_CLUSTER_PALETTE)]
            if not isinstance(row.get("key"), str) or not row["key"].strip():
                row["key"] = f"coin_{idx + 1}"
            row["shape"] = "note" if row.get("shape") == "note" else "coin"
            face_raw = row.get("faceLabel")
            if not isinstance(face_raw, str) or not face_raw.strip():
                face_raw = (row.get("label") if isinstance(row.get("label"), str) and row["label"].strip()
                            else row.get("labelText"))
            row["faceLabel"] = face_raw.strip() if isinstance(face_raw, str) and face_raw.strip() else "1"
            sub_raw = row.get("subtotalLabel")
            if not isinstance(sub_raw, str) or not sub_raw.strip():
                sub_raw = (row.get("labelText") if isinstance(row.get("labelText"), str) and row["labelText"].strip()
                           else row.get("label"))
            row["subtotalLabel"] = sub_raw.strip() if isinstance(sub_raw, str) and sub_raw.strip() else row["faceLabel"]
            if not isinstance(row.get("color"), str) or not row["color"].strip():
                row["color"] = default_color
            if not isinstance(row.get("fillColor"), str) or not row["fillColor"].strip():
                row["fillColor"] = default_fill
    else:
        for idx, row in enumerate(rows):
            if not isinstance(row, dict):
                continue
            default_color, _ = _CLUSTER_PALETTE[idx % len(_CLUSTER_PALETTE)]
            if not isinstance(row.get("key"), str) or not row["key"].strip():
                row["key"] = f"seg_{idx + 1}"
            lbl_raw = row.get("labelText")
            if not isinstance(lbl_raw, str) or not lbl_raw.strip():
                lbl_raw = (row.get("label") if isinstance(row.get("label"), str) and row["label"].strip()
                           else row.get("faceLabel"))
            row["labelText"] = lbl_raw.strip() if isinstance(lbl_raw, str) and lbl_raw.strip() else f"第{idx + 1}组"
            if not isinstance(row.get("labelPlacement"), str) or row["labelPlacement"] not in valid_placements:
                row["labelPlacement"] = valid_placements[idx % len(valid_placements)]
            if not isinstance(row.get("color"), str) or not row["color"].strip():
                row["color"] = default_color
    return out


def _ensure_primitive_config_binding(config: dict, entities: dict, primitive: str,
                                     mode: str, stem: str) -> None:
    """Bind the first core quantity when literal matching left the config unbound."""
    if "$sol.entities." in json.dumps(config, ensure_ascii=False):
        return
    for field in primitive_core_fields(primitive, mode, config):
        value = config.get(field)
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            continue
        if not math.isfinite(float(value)) or value < 0:
            continue
        matches = [key for key in entities if _config_number(entities[key], {}) == Fraction(str(value))]
        if matches:
            key = max(matches, key=lambda item: (_entity_key_score(item, field), item))
        elif _literal_is_known_in_stem(value, stem):
            base_key = "derived_" + re.sub(r"(?<!^)(?=[A-Z])", "_", field).lower()
            key = base_key
            suffix = 2
            while key in entities and _config_number(entities[key], {}) != Fraction(str(value)):
                key = f"{base_key}_{suffix}"
                suffix += 1
            entities[key] = value
        else:
            continue
        config[field] = "$sol.entities." + key
        return


def _auto_bind_entities(value: Any, entities: dict, key_hint: str = "") -> Any:
    if not entities:
        return value
    if isinstance(value, dict):
        return {
            k: v if k in _NON_ENTITY_KEYS else _auto_bind_entities(v, entities, k)
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [_auto_bind_entities(item, entities, key_hint) for item in value]
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        target = float(value)
        matches = []
        for ek, ev in entities.items():
            if isinstance(ev, bool) or not isinstance(ev, (int, float, str)):
                continue
            try:
                if float(ev) == target:
                    matches.append(ek)
            except (ValueError, TypeError):
                continue
        if len(matches) == 1:
            return "$sol.entities." + matches[0]
        if len(matches) > 1 and key_hint:
            hint_lower = key_hint.lower()
            for ek in matches:
                if ek.lower() in hint_lower or hint_lower in ek.lower():
                    return "$sol.entities." + ek
            best = max(matches, key=lambda ek: (_entity_key_score(ek, key_hint), ek))
            if _entity_key_score(best, key_hint):
                return "$sol.entities." + best
    return value


def _scene_shape(scene: dict, plan: dict, entities: dict | None = None, stem: str = "",
                 solution: dict | None = None) -> dict:
    if not isinstance(scene, dict):
        raise ValueError("INVALID_SCENE_TIER")
    if not isinstance(plan, dict):
        plan = {}
    raw_tree = scene.get("sceneTree")
    tier = scene.get("tier")
    if (raw_tree is None and "moduleCode" not in scene
            and tier in (None, "tier1", "tier1_ir")
            and scene.get("primitiveId") in PRIMITIVES):
        raw_tree = {k: copy.deepcopy(v) for k, v in scene.items() if k in ALLOWED_SCENE_TREE_KEYS}
        scene = {**scene, "sceneTree": raw_tree}
    if (not isinstance(raw_tree, dict) or "moduleCode" in scene or "moduleCode" in raw_tree
            or (tier != "tier1_ir" and not (
                tier in (None, "tier1") and raw_tree.get("primitiveId") in PRIMITIVES))):
        raise ValueError("INVALID_SCENE_TIER")
    tree = {
        k: copy.deepcopy(v)
        for k, v in scene["sceneTree"].items()
        if k in ALLOWED_SCENE_TREE_KEYS
    }
    tree = _heal_scene_formulas({"sceneTree": tree})["sceneTree"]
    if "knownPills" in tree:
        raw_pills = tree["knownPills"]
        if not isinstance(raw_pills, list):
            raise ValueError("INVALID_KNOWN_PILLS")
        pills = []
        for item in raw_pills:
            if isinstance(item, str) and item.strip():
                pills.append({"text": item.strip(), "color": "#2563EB"})
            elif isinstance(item, dict):
                base_text = ""
                source_key = ""
                for candidate_key in ("text", "label", "title", "content"):
                    raw_val = item.get(candidate_key)
                    if isinstance(raw_val, str) and raw_val.strip():
                        base_text = raw_val.strip()
                        source_key = candidate_key
                        break
                if source_key in ("label", "title"):
                    extra_val = item.get("value")
                    val_str = ""
                    if isinstance(extra_val, str) and extra_val.strip():
                        val_str = extra_val.strip()
                    elif isinstance(extra_val, (int, float)) and not isinstance(extra_val, bool) and math.isfinite(float(extra_val)):
                        val_str = str(extra_val)
                    if val_str and val_str not in base_text:
                        base_text = f"{base_text}：{val_str}"
                if not base_text:
                    raise ValueError("INVALID_KNOWN_PILLS")
                color = item.get("color", "#2563EB")
                pills.append({"text": base_text,
                              "color": color if isinstance(color, str) and color.strip() else "#2563EB"})
            else:
                raise ValueError("INVALID_KNOWN_PILLS")
        tree["knownPills"] = pills
    if "formulas" in tree:
        raw_formulas = tree["formulas"]
        if not isinstance(raw_formulas, list):
            raise ValueError("FORMULA_CUE_BINDING_MISSING")
        norm_formulas = []
        for row in raw_formulas:
            if isinstance(row, str) and row.strip():
                norm_formulas.append({
                    "prefix": "",
                    "tokens": [{"text": row.strip(), "color": "#1E293B"}],
                })
            elif isinstance(row, dict):
                prefix = str(row.get("prefix") or "")
                raw_tokens = row.get("tokens")
                tokens = []
                if isinstance(raw_tokens, list) and raw_tokens:
                    for tk in raw_tokens:
                        if isinstance(tk, str) and tk:
                            tokens.append({"text": tk, "color": "#1E293B"})
                        elif isinstance(tk, (int, float)) and not isinstance(tk, bool):
                            tokens.append({"text": str(tk), "color": "#1E293B"})
                        elif isinstance(tk, dict) and tk.get("text") is not None:
                            item_tk: dict[str, Any] = {
                                "text": str(tk["text"]),
                                "color": str(tk.get("color") or "#1E293B") if isinstance(tk.get("color"), str) and tk.get("color").strip() else "#1E293B",
                            }
                            if isinstance(tk.get("group"), str) and tk["group"].strip():
                                item_tk["group"] = tk["group"].strip()
                            if isinstance(tk.get("pill"), bool):
                                item_tk["pill"] = tk["pill"]
                            tokens.append(item_tk)
                else:
                    fallback_text = row.get("text") if isinstance(row.get("text"), str) else row.get("expr")
                    if isinstance(fallback_text, str) and fallback_text.strip():
                        tokens.append({"text": fallback_text.strip(), "color": "#1E293B"})
                if not tokens:
                    raise ValueError("FORMULA_CUE_BINDING_MISSING")
                norm_row: dict[str, Any] = {"prefix": prefix, "tokens": tokens}
                if "cueId" in row:
                    norm_row["cueId"] = row["cueId"]
                if "unlockMs" in row:
                    norm_row["unlockMs"] = row["unlockMs"]
                norm_formulas.append(norm_row)
            else:
                raise ValueError("FORMULA_CUE_BINDING_MISSING")
        tree["formulas"] = norm_formulas
    if "annotations" in tree:
        if tree["annotations"] is None:
            tree.pop("annotations")
        elif isinstance(tree["annotations"], list):
            tree["annotations"] = [ann for ann in tree["annotations"] if isinstance(ann, dict)]
    primitive_id = tree.get("primitiveId")
    if primitive_id in PRIMITIVES:
        allowed_modes = PRIMITIVES[primitive_id][1].split(",") if PRIMITIVES[primitive_id][1] else []
        if tree.get("subMode") and (not isinstance(tree["subMode"], str) or tree["subMode"] not in allowed_modes):
            tree.pop("subMode")
    if entities is not None:
        if entities:
            tree = _normalize_sol_shorthand(tree, entities)
        if isinstance(tree.get("primitiveConfig"), dict):
            config = tree["primitiveConfig"]
            if tree.get("primitiveId") == "object_cluster":
                config = _repair_object_cluster_config(config, entities, tree.get("subMode") or "", stem)
            elif tree.get("primitiveId") == "segment_bar" and tree.get("subMode") == "sum_diff" \
                    and "bars" not in config:
                config = _repair_sum_diff_config(config, entities)
            elif tree.get("primitiveId") == "fraction_pie_grid":
                config = _repair_fraction_config(config, entities)
            elif tree.get("primitiveId") == "pattern_cycle_gnomon" \
                    and tree.get("subMode") == "periodic_group":
                config = _repair_periodic_config(config, entities, stem)
            elif tree.get("primitiveId") == "number_line_shape_2d" \
                    and tree.get("subMode") == "polygon_merge" and solution is not None:
                config = _repair_polygon_config(config, entities, solution)
            if tree.get("subMode") and isinstance(config, dict) and "mode" not in config:
                config.setdefault("mode", tree["subMode"])
            config = _auto_bind_entities(config, entities)
            _ensure_primitive_config_binding(config, entities, tree.get("primitiveId", ""),
                                             tree.get("subMode") or "", stem)
            tree["primitiveConfig"] = config
        if isinstance(tree.get("clusterConfig"), dict):
            cluster_cfg = tree["clusterConfig"]
            if tree.get("primitiveId") == "object_cluster":
                cluster_cfg = _repair_object_cluster_config(cluster_cfg, entities, tree.get("subMode") or "", stem)
            tree["clusterConfig"] = _auto_bind_entities(cluster_cfg, entities)
    def _dict_gate_list(val: Any) -> list[dict] | None:
        if isinstance(val, list) and val and all(isinstance(item, dict) for item in val):
            return val
        return None

    full_gates = (
        _dict_gate_list(tree.get("interactionGates"))
        or _dict_gate_list(scene.get("interactionGates"))
        or _dict_gate_list(plan.get("interactionGates"))
    )
    if full_gates:
        tree["interactionGates"] = copy.deepcopy(full_gates)
        gate_ids = [str(g.get("gateId") or "gate_" + str(i)) for i, g in enumerate(full_gates)]
    else:
        raw_gates = scene.get("interactionGates", plan.get("interactionGates", []))
        gate_ids = [str(x) for x in raw_gates if isinstance(x, (str, int))] if isinstance(raw_gates, list) else []
    raw_bindings = scene.get("dataBindings")
    if raw_bindings is None or raw_bindings == []:
        raw_bindings = {}
    elif not isinstance(raw_bindings, dict):
        raise ValueError("INVALID_DATA_BINDING")
    if entities:
        clean_bindings: dict[str, str] = {}
        for bk, bv in raw_bindings.items():
            if not isinstance(bk, str):
                continue
            key_clean = bk.strip()
            if not key_clean or key_clean in _FORBIDDEN_PROTO_KEYS:
                continue
            if isinstance(bv, str):
                bv_clean = bv.strip()
                ref_match = _SOL_ENTITY_REF_RE.fullmatch(bv_clean)
                if ref_match:
                    ek = ref_match.group(1)
                    if ek in entities and ek not in _FORBIDDEN_PROTO_KEYS:
                        clean_bindings[key_clean] = f"$sol.entities.{ek}"
                    continue
                cand = bv_clean
                if cand.startswith("$sol.entities."):
                    cand = cand[len("$sol.entities."):]
                elif cand.startswith("$sol."):
                    cand = cand[len("$sol."):]
                elif cand.startswith("entities."):
                    cand = cand[len("entities."):]
                if cand in entities and cand not in _FORBIDDEN_PROTO_KEYS:
                    clean_bindings[key_clean] = f"$sol.entities.{cand}"
                    continue
            elif isinstance(bv, (int, float)) and not isinstance(bv, bool) and math.isfinite(float(bv)):
                bound = _auto_bind_entities(bv, entities, key_clean)
                if isinstance(bound, str):
                    ref_match = _SOL_ENTITY_REF_RE.fullmatch(bound)
                    if ref_match:
                        ek = ref_match.group(1)
                        if ek in entities and ek not in _FORBIDDEN_PROTO_KEYS:
                            clean_bindings[key_clean] = f"$sol.entities.{ek}"
        existing_refs = set(clean_bindings.values())
        tree_refs: set[str] = set()
        stack: list[Any] = [tree]
        while stack:
            node = stack.pop()
            if isinstance(node, str):
                tree_refs.update(_SOL_ENTITY_ALL_RE.findall(node))
            elif isinstance(node, dict):
                stack.extend(node.values())
            elif isinstance(node, list):
                stack.extend(node)
        for ek in sorted(tree_refs):
            if ek in entities and ek not in _FORBIDDEN_PROTO_KEYS:
                ref_str = f"$sol.entities.{ek}"
                if ref_str not in existing_refs:
                    clean_bindings.setdefault(ek, ref_str)
                    existing_refs.add(ref_str)
        raw_bindings = clean_bindings
    out = {"sceneId": str(scene.get("sceneId") or "scene1"), "tier": "tier1_ir",
           "requiredRuntimes": ["ir-core", "creative-sdk"],
           "dataBindings": copy.deepcopy(raw_bindings),
           "sceneTree": tree, "interactionGates": copy.deepcopy(gate_ids)}
    out["contentHash"] = digest(out)
    return out


def _normalize_interaction_gates(gates: Any, cues: list[dict]) -> list[dict]:
    """Normalize untrusted director gates against the measured cue set."""
    valid_cue_ids = [str(cue["cueId"]) for cue in cues]
    fallback_cue = valid_cue_ids[len(valid_cue_ids) // 2] if valid_cue_ids else ""
    raw_gates = gates if isinstance(gates, list) else []
    normalized: list[dict] = []
    for index, raw in enumerate(raw_gates):
        gate = raw if isinstance(raw, dict) else {"gateId": str(raw)}
        gate_id = str(gate.get("gateId") or f"gate_{index + 1}").strip() or f"gate_{index + 1}"
        correct = gate.get("correctOptionIndex", gate.get("correctIndex"))
        raw_options = gate.get("options")
        options = [str(item).strip() for item in raw_options
                   if isinstance(item, (str, int, float)) and not isinstance(item, bool) and str(item).strip()] \
            if isinstance(raw_options, list) else []
        valid_correct = isinstance(correct, int) and not isinstance(correct, bool) and 0 <= correct < len(options)
        if len(options) > 3 and valid_correct:
            selected = {correct}
            for option_index in range(len(options)):
                if len(selected) >= 3:
                    break
                selected.add(option_index)
            ordered = sorted(selected)
            options = [options[option_index] for option_index in ordered]
            correct = ordered.index(correct)
            valid_correct = True
        prompt = str(gate.get("prompt") or "").strip()
        hint = str(gate.get("gentleHint") or gate.get("hint") or "").strip()
        if len(options) < 2 or len(options) > 3 or not valid_correct or not prompt or not hint:
            raise ValueError("INVALID_INTERACTION_GATE")
        cue_id = str(gate.get("cueId") or "").strip()
        if cue_id not in valid_cue_ids:
            cue_id = fallback_cue
        normalized.append({
            "gateId": gate_id,
            "cueId": cue_id,
            "prompt": prompt,
            "options": options,
            "correctOptionIndex": correct,
            "gentleHint": hint,
        })
    return normalized


def _bind_scene_to_audio(artifact: dict, audio: dict, observation_ms: float,
                         final_answer: dict | None = None) -> None:
    """Overwrite every semantic millisecond with a measured cue timestamp."""
    cues = sorted(audio["cues"], key=lambda c: c["startMs"])
    cue_map = {cue["cueId"]: cue for cue in cues}
    tree = artifact["sceneTree"]
    tree["interactionGates"] = _normalize_interaction_gates(tree.get("interactionGates"), cues)
    artifact["interactionGates"] = [gate["gateId"] for gate in tree["interactionGates"]]
    bound_count = 0
    def bind(value: Any, first: bool = False) -> None:
        nonlocal bound_count
        if isinstance(value, list):
            for index, item in enumerate(value):
                bind(item, index == 0)
        elif isinstance(value, dict):
            if "cueId" in value:
                raw_cue_id = value.pop("cueId")
                if raw_cue_id is not None and str(raw_cue_id).strip() != "":
                    cue = cue_map.get(raw_cue_id)
                    if cue is None:
                        if not cues:
                            raise ValueError("SCENE_CUE_BINDING_MISSING")
                        cue = cues[0] if first else cues[-1]
                    bound_count += 1
                    value["startMs"] = 0 if first else cue["startMs"]
                    value["endMs"] = cue["endMs"]
            for child in value.values():
                bind(child)

    cluster = tree.get("clusterConfig")
    primitive = tree.get("primitiveConfig")
    duration_ms = float(audio["durationMs"])
    def stretch_cluster_rows(rows: list[Any]) -> None:
        dict_rows = [row for row in rows if isinstance(row, dict)
                     and isinstance(row.get("startMs"), (int, float))
                     and isinstance(row.get("endMs"), (int, float))]
        for idx, row in enumerate(dict_rows):
            start_ms = float(row["startMs"])
            end_ms = float(row["endMs"])
            if end_ms - start_ms < 900.0:
                next_start = float(dict_rows[idx + 1]["startMs"]) if idx + 1 < len(dict_rows) else duration_ms
                ceiling = min(duration_ms, max(end_ms, next_start - 120.0))
                row["endMs"] = min(ceiling, start_ms + 1800.0)

    if isinstance(cluster, dict):
        rows = cluster.get("segments") if cluster.get("mode") == "queue_group" else cluster.get("rows")
        if not isinstance(rows, list) or not rows:
            raise ValueError("SCENE_CUE_BINDING_MISSING")
        bind(rows)
        stretch_cluster_rows(rows)
    elif isinstance(primitive, dict) and primitive:
        bind(primitive, True)
        if tree.get("primitiveId") == "object_cluster":
            p_rows = primitive.get("segments") if primitive.get("mode") == "queue_group" else primitive.get("rows")
            if isinstance(p_rows, list) and p_rows:
                stretch_cluster_rows(p_rows)
        if bound_count == 0 and cues:
            primitive["startMs"] = 0
            primitive["endMs"] = cues[-1]["endMs"]
            bound_count = 1
    else:
        raise ValueError("SCENE_CUE_BINDING_MISSING")
    if bound_count == 0:
        raise ValueError("SCENE_CUE_BINDING_MISSING")
    first_action = max(0.0, float(min(cue["startMs"] for cue in cue_map.values())))
    for idx, row in enumerate(tree.get("formulas", [])):
        if not isinstance(row, dict):
            raise ValueError("FORMULA_CUE_BINDING_MISSING")
        raw_cue_id = row.pop("cueId", None)
        if raw_cue_id is not None and str(raw_cue_id).strip() != "":
            cue = cue_map.get(raw_cue_id)
            if cue is None:
                if not cues:
                    raise ValueError("FORMULA_CUE_BINDING_MISSING")
                cue = cues[min(idx, len(cues) - 1)]
        elif cues:
            cue = cues[min(idx, len(cues) - 1)]
        else:
            raise ValueError("FORMULA_CUE_BINDING_MISSING")
        unlock = min(max(0.0, duration_ms - 1.0), max(float(cue["startMs"]) + 80.0, first_action + 1.0))
        gates = tree.get("interactionGates", [])
        answer = final_answer or {}
        if gates and isinstance(gates[0], dict):
            gate_cue = cue_map.get(gates[0].get("cueId"))
            if gate_cue and float(gate_cue["endMs"]) < duration_ms - 500:
                fields = (
                    [str(row.get(key, "")) for key in ("prefix", "expr", "lhs", "text", "rhs")]
                    + [str(t.get("text", "")) for t in (row.get("tokens") or []) if isinstance(t, dict)]
                )
                value = str(answer.get("value", "")).strip()
                if (answer_leaks_for_context(answer, fields) or
                        (value and any(re.search(rf"(?<![\d.]){re.escape(value)}(?![\d.])", field) for field in fields))):
                    unlock = max(unlock, min(duration_ms - 1.0, float(gate_cue["endMs"]) + 120.0))
        row["unlockMs"] = unlock
    cluster_target = cluster if isinstance(cluster, dict) else (
        primitive if tree.get("primitiveId") == "object_cluster" and isinstance(primitive, dict) else None
    )
    if isinstance(cluster_target, dict):
        last_end = max(cue["endMs"] for cue in audio["cues"])
        cluster_target["convergeStartMs"] = last_end
        if cluster_target.get("mode") == "queue_group":
            cluster_target["convergeEndMs"] = min(audio["durationMs"], last_end + observation_ms)


def _track(channel: str, frames: list) -> dict:
    return {"channel": channel, "keyframes": [{"timeMs": max(0, float(t)),
                                                "value": value, "easing": "linear"}
                                               for t, value in frames]}


def _compile_timeline(script: dict, scene: dict, plan: dict, audio: dict) -> dict:
    duration = float(audio["durationMs"])
    if duration <= 0 or not audio["cues"]:
        raise ValueError("ALIGNMENT_DEGENERATE")
    cues = sorted(audio["cues"], key=lambda c: c["startMs"])
    first = max(0, float(cues[0]["startMs"]))
    last = min(duration, max(first, float(cues[-1]["endMs"])))
    formulas = scene["sceneTree"].get("formulas", [])
    reveal = sorted(float(row.get("unlockMs", 0)) for row in formulas)
    if any(t < 0 or t > duration for t in reveal):
        raise ValueError("FORMULA_TIME_OUT_OF_RANGE")
    progress_by_time = {0.0: 0.0}
    if first > 0:
        progress_by_time[first] = 0.04
    count = len(cues)
    for i, cue in enumerate(cues):
        start_ms = max(0.0, min(duration, float(cue["startMs"])))
        end_ms = max(start_ms, min(duration, float(cue["endMs"])))
        progress_by_time[start_ms] = max(progress_by_time.get(start_ms, 0.0), round(0.04 + 0.90 * i / count, 4))
        progress_by_time[end_ms] = max(progress_by_time.get(end_ms, 0.0), 1.0 if i == count - 1 else round(0.04 + 0.94 * (i + 1) / count, 4))
    progress_by_time[last] = 1.0
    progress_frames = []
    highest = 0.0
    for frame_time, value in sorted(progress_by_time.items()):
        highest = max(highest, value)
        progress_frames.append((frame_time, highest))
    step_frames = [(0, 0)] + [(float(c["startMs"]), i + 1) for i, c in enumerate(cues)]
    formula_frames = [(0, 0)] + [(t, i + 1) for i, t in enumerate(reveal)]
    if formulas:
        formula_frames.append((duration, len(formulas)))
    subtitles = []
    segments = script["segments"]
    if len(segments) == 1:
        subtitles.append({"text": segments[0]["displaySubtitles"], "startMs": 0, "endMs": duration})
    else:
        # Segment boundaries are recovered from actual cue codepoint offsets, never text length ratios.
        offset = 0
        starts = []
        for seg in segments:
            pre = precompile_marked_spoken_text(seg["markedSpokenText"])
            matched = [c for c in cues if offset <= c["startCodepoint"] < offset + len(pre.clean_text)]
            starts.append(float(matched[0]["startMs"]) if matched else None)
            offset += len(pre.clean_text)
        if any(t is None for t in starts):
            raise ValueError("SEGMENT_CUE_MISSING")
        for i, seg in enumerate(segments):
            start = 0 if i == 0 else starts[i]
            end = duration if i + 1 == len(segments) else starts[i + 1]
            subtitles.append({"text": seg["displaySubtitles"], "startMs": start, "endMs": end})
    cue_map = {c["cueId"]: c for c in audio["cues"]}
    pause = sorted(set(float(cue_map[g["cueId"]]["endMs"])
                       for g in scene["sceneTree"].get("interactionGates", [])
                       if isinstance(g, dict) and g.get("cueId") in cue_map))
    states = plan.get("stateContracts", [])
    entry_state = states[0].get("entryState", {}) if states else {}
    exit_state = states[-1].get("exitState", {}) if states else {}
    if not isinstance(entry_state, dict):
        entry_state = {"state": str(entry_state)}
    if not isinstance(exit_state, dict):
        exit_state = {"state": str(exit_state)}
    timeline = {"segmentId": segments[0]["segmentId"], "durationMs": duration,
                "tracks": [_track("progress", progress_frames), _track("stepIndex", step_frames),
                           _track("visibleFormulaCount", formula_frames)],
                "entrySnapshot": entry_state,
                "exitSnapshot": exit_state,
                "transitionMode": "continuous", "subtitles": subtitles,
                "pausePointsMs": pause, "compilerVersion": "v31-server-1"}
    timeline["timelineHash"] = digest(timeline)
    return timeline


class LessonOrchestrator:
    def __init__(self, *, memory: AgentMemoryStore | None = None, db_path: str = "data/agent_memory.sqlite",
                 gateway: Any = None, tts: Any = None, solver: Callable | None = None,
                 signing_key: bytes | None = None,
                 require_g5_deep_for_cache: bool = False) -> None:
        self.memory = memory or AgentMemoryStore(db_path)
        self.gateway = gateway or ModelGateway()
        self.tts = tts or TTSProviderAdapter()
        self.solver = solver
        self.key = signing_key or os.environ.get("BIVVIA_V31_SIGNING_KEY", "").encode()
        self.require_g5_deep_for_cache = require_g5_deep_for_cache
        self._warm = {}
        self._warm_lock = threading.RLock()
        self._inflight: dict[str, dict[str, Any]] = {}
        self._seed_exemplars()
        if memory is None and db_path == "data/agent_memory.sqlite" and bool(self.key):
            self._seed_prebuilt_v31_lessons()

    def _seed_prebuilt_v31_lessons(self, lessons_dir: Path | None = None) -> int:
        if not self.key:
            return 0
        if lessons_dir is None:
            root = Path(__file__).resolve().parent.parent.parent
            lessons_dir = next((path for path in (
                root / "dist/av_lessons/v31_unseen", root / "public/av_lessons/v31_unseen"
            ) if path.is_dir()), None)
        if lessons_dir is None:
            return 0
        seeded = 0
        for lesson_path in sorted(lessons_dir.glob("u*.json")):
            try:
                data = json.loads(lesson_path.read_text(encoding="utf-8"))
                raw_bundle = data.get("bundle")
                audio_url = str(data.get("audioUrl") or "")
                if not isinstance(raw_bundle, dict) or raw_bundle.get("schemaVersion") != "btp.v3.1":
                    continue
                stem = str(raw_bundle.get("problemSpec", {}).get("statementText") or "").strip()
                if not stem:
                    continue
                hit = self.get(stem, "dashscope", "")
                if (hit["status"] == "ok" and
                        hit["bundle"].get("alignedAudio", {}).get("audioHash") ==
                        raw_bundle.get("alignedAudio", {}).get("audioHash")):
                    continue
                bundle = copy.deepcopy(raw_bundle)
                bundle["problemSpec"]["sourceImage"] = _source_stub()
                bundle["approvedArtifact"]["expiresAtMs"] = time.time() * 1000 + 365 * 86400000
                bundle["approvedArtifact"]["signature"] = sign(bundle, self.key)
                if not trusted(bundle, self.key)["valid"]:
                    continue
                stored = copy.deepcopy(bundle)
                stored["problemSpec"].pop("sourceImage", None)
                self.memory.save_verified_lesson(
                    stem, *self._versions("dashscope", ""),
                    {"bundle": stored, "audioUrl": audio_url}, True, True, 3.8
                )
                seeded += 1
            except Exception:
                continue
        return seeded

    def _seed_exemplars(self) -> None:
        if self.memory.retrieve_golden_exemplars("数量关系", top_k=1):
            return
        examples = [
            ("general-invariant", "先摆出已知量，再移动或分组观察不变量，最后用等式描述变化"),
            ("general-comparison", "用同一基准比较两组数量，先说明差异来源，再推导算式"),
            ("general-reverse", "先让学生预测关键一步，再用逆向代入检查每个条件"),
        ]
        for identifier, method in examples:
            self.memory.upsert_golden_exemplar(identifier, "通用", ["数量", "关系"], method,
                                                {"method": method}, ["object_cluster"], 3.0)

    @staticmethod
    def _versions(provider: str, model: str) -> tuple:
        if provider not in ("dashscope", "gemini"):
            raise ValueError("INVALID_PROVIDER")
        actual = model or ((os.environ.get("BIVVIA_DIRECTOR_MODEL", "").strip() or "qwen3.5-plus")
                           if provider == "dashscope" else "gemini-3.5-flash")
        return actual, PROMPT_VERSION, PROTOCOL_VERSION, VALIDATOR_VERSION

    @staticmethod
    def _btp_key(stem: str, versions: tuple) -> str:
        return btp_cache_key({"problemHash": hashlib.sha256(normalize_problem_stem(stem).encode()).hexdigest(),
                              "modelVersion": versions[0], "promptVersion": versions[1],
                              "protocolVersion": versions[2], "validatorVersion": versions[3]})

    def _solve(self, stem: str) -> dict:
        if self.solver is not None:
            return self.solver(stem)
        # Prewarm independent requests concurrently; solve_problem still owns both
        # formal IR validation, exact arithmetic and reverse-substitution agreement.
        with ThreadPoolExecutor(max_workers=2) as pool:
            def call(path: str, prompt: str) -> dict:
                b_provider = os.environ.get("BIVVIA_PATH_B_PROVIDER", "gemini")
                b_model = os.environ.get("BIVVIA_PATH_B_MODEL", "gemini-3.5-flash")
                provider, model = (("dashscope", os.environ.get("BIVVIA_MATH_MODEL_A", "").strip() or "qwen3.5-plus") if path == "A"
                                   else (b_provider, b_model))
                response = self.gateway.solve_math(prompt + "\n题目：" + stem,
                                                   provider=provider, model=model,
                                                   json_output=True, timeout_sec=25.0)
                try:
                    ir = unwrap_ir(response.parsed_json)
                except ValueError:
                    raise ValueError("INVALID_MATH_IR") from None
                for _ in range(2):
                    try:
                        solve_ir(ir)
                        break
                    except Exception as exc:
                        if not is_repairable_ir_error(exc):
                            break
                        retry = self.gateway.solve_math(
                            build_ir_repair_prompt(prompt, stem, ir, exc),
                            provider=provider, model=model,
                            json_output=True, timeout_sec=25.0,
                        )
                        try:
                            ir = unwrap_ir(retry.parsed_json)
                        except ValueError:
                            raise ValueError("INVALID_MATH_IR") from None
                return ir
            a = pool.submit(call, "A", PROMPT_A)
            b = pool.submit(call, "B", PROMPT_B)
            return solve_problem(stem, llm_caller=lambda path, prompt, problem:
                                 (a if path == "A" else b).result())

    def _solution(self, stem: str) -> dict:
        with self._warm_lock:
            item = self._warm.get(stem)
            if item and time.monotonic() - item[0] < 120:
                return item[1]
            holder = self._inflight.get(stem)
            owner = holder is None
            if owner:
                holder = {"event": threading.Event(), "result": None}
                self._inflight[stem] = holder
        if not owner:
            finished = holder["event"].wait(90)
            with self._warm_lock:
                item = self._warm.get(stem)
                if item and time.monotonic() - item[0] < 120:
                    return item[1]
                if holder["result"] is not None:
                    return holder["result"]
            if not finished:
                return self._solve(stem)
            return self._solution(stem)
        try:
            solution = self._solve(stem)
            with self._warm_lock:
                holder["result"] = solution
                if solution.get("status") == "verified":
                    self._warm[stem] = (time.monotonic(), solution)
            return solution
        finally:
            with self._warm_lock:
                self._inflight.pop(stem, None)
                holder["event"].set()

    def stage0(self, stem: str) -> dict:
        solution = self._solution(stem)
        return {"status": "stage0_ready" if solution.get("status") == "verified" else "uncertain_fallback",
                "solutionStatus": solution.get("status"), "stage0Warmup": _safe_warmup(solution, stem)}

    def get(self, stem: str, provider: str = "dashscope", model: str = "") -> dict:
        t0 = time.perf_counter()
        if not self.key:
            return {"status": "miss", "cacheHit": False}
        versions = self._versions(provider, model)
        found = self.memory.get_verified_lesson(stem, *versions)
        if found is None:
            return {"status": "miss", "cacheHit": False}
        stored = found["lesson_payload"]
        bundle = copy.deepcopy(stored["bundle"])
        bundle["problemSpec"]["sourceImage"] = _source_stub()
        if not trusted(bundle, self.key)["valid"]:
            return {"status": "miss", "cacheHit": False}
        return {"status": "ok", "cacheHit": True, "bundle": bundle,
                "audioUrl": stored.get("audioUrl", ""), "cacheKey": found["cache_key"],
                "btpCacheKey": self._btp_key(stem, versions),
                "latencyMs": round((time.perf_counter() - t0) * 1000, 2)}

    def _synthesize_script_audio(self, av_script: dict, plan: dict) -> Any:
        marked = "".join(seg["markedSpokenText"] for seg in av_script["segments"])
        spoken_display = "\n".join(seg["displaySubtitles"] for seg in av_script["segments"])
        observation_ms = plan.get("observationWindowMs", 700)
        if not isinstance(observation_ms, (int, float)) or isinstance(observation_ms, bool):
            observation_ms = 700
        pause_ms = max(350, min(1500, observation_ms))
        voice = os.environ.get("BIVVIA_TTS_VOICE", "longanhuan").strip() or "longanhuan"
        kwargs = {"display_subtitles": spoken_display, "voice": voice,
                  "pause_after_ms": pause_ms, "inter_shard_pause_ms": 150.0,
                  "max_chunk_chars": None}
        signature = inspect.signature(self.tts.synthesize_v31)
        if not any(p.kind == inspect.Parameter.VAR_KEYWORD for p in signature.parameters.values()):
            kwargs = {key: value for key, value in kwargs.items() if key in signature.parameters}
        return self.tts.synthesize_v31(marked, **kwargs)

    def _build(self, stem: str, solution: dict, plan: dict, script: dict, scene: dict,
               synth: Any = None) -> tuple:
        av_script = _script_shape(script, plan)
        sol_for_bundle = copy.deepcopy(solution)
        entities = sol_for_bundle.setdefault("entities", {})
        artifact = _scene_shape(scene, plan, entities, stem, sol_for_bundle)
        observation_ms = plan.get("observationWindowMs", 700)
        if not isinstance(observation_ms, (int, float)) or isinstance(observation_ms, bool):
            observation_ms = 700
        if synth is None:
            try:
                synth = self._synthesize_script_audio(av_script, plan)
            except AlignmentDegenerateError:
                time.sleep(2.0)
                synth = self._synthesize_script_audio(av_script, plan)
        audio = copy.deepcopy(synth.aligned_audio)
        if hashlib.sha256(synth.wav_bytes).hexdigest() != audio["audioHash"]:
            raise ValueError("AUDIO_HASH_MISMATCH")
        _bind_scene_to_audio(artifact, audio, float(observation_ms), sol_for_bundle.get("finalAnswer"))
        artifact["sceneTree"]["durationMs"] = audio["durationMs"]
        artifact["contentHash"] = digest({k: v for k, v in artifact.items() if k != "contentHash"})
        timeline = _compile_timeline(av_script, artifact, plan, audio)
        strict_warm = _safe_warmup(sol_for_bundle)
        sol_for_bundle["stage0Warmup"] = strict_warm
        sol_for_bundle["solutionHash"] = digest(
            {k: v for k, v in sol_for_bundle.items() if k != "solutionHash"}
        )
        bundle = {"schemaVersion": PROTOCOL_VERSION, "runtimeClock": "v31",
                  "problemSpec": _problem_spec(stem, solution), "verifiedSolution": sol_for_bundle,
                  "avScript": av_script, "sceneArtifact": artifact, "alignedAudio": audio,
                  "compiledTimeline": timeline, "gateResults": [result("G1", duration=timeline["durationMs"])],
                  "approvedArtifact": {"sceneHash": artifact["contentHash"], "audioHash": audio["audioHash"],
                                       "timelineHash": timeline["timelineHash"],
                                       "solutionHash": sol_for_bundle["solutionHash"],
                                       "gateEvidenceHash": "0" * 64, "signature": "0" * 64,
                                       "expiresAtMs": time.time() * 1000 + 30 * 86400000,
                                       "cacheEligible": True}}
        return bundle, synth.audio_url

    def _audit(self, bundle: dict) -> list:
        gates = evaluate_gates(bundle, self.key)
        bundle["sceneArtifact"]["contentHash"] = digest({k: v for k, v in bundle["sceneArtifact"].items()
                                                         if k != "contentHash"})
        bundle["approvedArtifact"]["sceneHash"] = bundle["sceneArtifact"]["contentHash"]
        bundle["gateResults"] = gates
        bundle["approvedArtifact"]["gateEvidenceHash"] = digest(gates)
        bundle["approvedArtifact"]["signature"] = sign(bundle, self.key)
        if all(g["status"] == "PASS" for g in gates):
            check = trusted(bundle, self.key)
            if not check["valid"]:
                gates.append(result("G1", check["errorCode"], duration=bundle["compiledTimeline"]["durationMs"]))
        return gates

    @staticmethod
    def _precheck(solution: dict, script: dict, scene: dict) -> list:
        script = _script_shape(script, {})
        scene = _heal_scene_formulas(scene)
        seen = set()
        for segment in script.get("segments", []):
            seg_id = str(segment.get("segmentId") or "seg1")
            try:
                pre = precompile_dual_track(segment["markedSpokenText"], segment["displaySubtitles"])
            except (KeyError, TypeError, ValueError):
                return [result("G1", "INVALID_AV_SCRIPT", segment=seg_id,
                               actual=f"{seg_id}: invalid segment fields")]
            if not pre.ok:
                issue = pre.issues[0]
                detail = f"{seg_id}: {issue.message}"
                if issue.snippet:
                    detail += f" ({issue.snippet})"
                elif issue.cue_id:
                    detail += f" (cueId={issue.cue_id})"
                return [result("G1", issue.code, segment=seg_id, actual=detail)]
            for cue in pre.cues:
                if cue.cue_id in seen:
                    return [result("G1", "DUPLICATE_CUE_ID", segment=seg_id,
                                   actual=f"{seg_id}: duplicate cueId {cue.cue_id} across segments")]
                seen.add(cue.cue_id)
        checked_solution = copy.deepcopy(solution)
        checked_scene = copy.deepcopy(scene)
        tree = checked_scene.get("sceneTree")
        if isinstance(tree, dict) and tree.get("primitiveId") == "number_line_shape_2d" and tree.get("subMode") == "polygon_merge":
            config = tree.get("primitiveConfig")
            if isinstance(config, dict):
                tree["primitiveConfig"] = _repair_polygon_config(config, checked_solution.get("entities", {}),
                                                                   checked_solution)
        math = check_math_consistency(checked_solution, {"avScript": script, "sceneArtifact": checked_scene})
        if math["status"] != "PASS":
            return [result("G2", math.get("errorCode") or "G2_REJECT",
                           actual=str(math.get("evidence") or math.get("actual") or ""),
                           expected=str(math.get("expected") or ""))]
        return []

    def generate(self, stem: str, provider: str = "dashscope", model: str = "", *,
                 require_g5_deep: bool | None = None) -> dict:
        start = time.perf_counter()
        if not self.key:
            return {"status": "service_unavailable", "errorCode": "SIGNING_KEY_MISSING"}
        policy_method = getattr(self.memory, "get_active_policy_bundle", None)
        active_policy = policy_method() if callable(policy_method) else None
        if active_policy and not model:
            routing = active_policy.get("routing_policy", {})
            if isinstance(routing, dict):
                routed = routing.get("defaultModelByProvider", {})
                model = (routed.get(provider) if isinstance(routed, dict) else None) or routing.get(provider) or ""
        effective_require_deep = (self.require_g5_deep_for_cache if require_g5_deep is None
                                  else bool(require_g5_deep))
        hit = self.get(stem, provider, model)
        if hit["status"] == "ok" and (not effective_require_deep or any(
                g.get("gateId") == "G5-Deep" and g.get("status") == "PASS"
                for g in hit["bundle"].get("gateResults", []))):
            deep_gate = next((g for g in hit["bundle"].get("gateResults", [])
                              if g.get("gateId") == "G5-Deep" and g.get("status") == "PASS"), None)
            try:
                deep_score = float(deep_gate["actual"]) if deep_gate else 0.0
            except (TypeError, ValueError, KeyError):
                deep_score = 0.0
            hit["cacheAdmitted"] = True
            hit["qualificationTier"] = ("exemplar_eligible" if deep_score >= 3.75 else
                                         "global_cache_eligible" if deep_gate else "fast_cached")
            hit["executionLedger"] = ExecutionLedger().summary()
            hit["policyBundleVersion"] = active_policy["bundle_version"] if active_policy else None
            return hit
        solution = self._solution(stem)
        warm = _safe_warmup(solution, stem)
        if solution.get("status") != "verified":
            return {"status": "uncertain_fallback", "verifiedSolution": solution, "stage0Warmup": warm}
        allowed_exemplars = active_policy.get("exemplar_ids") if active_policy else None
        exemplars = self.memory.retrieve_golden_exemplars(stem, top_k=20 if allowed_exemplars else 2)
        if allowed_exemplars:
            allowed = set(allowed_exemplars)
            exemplars = [item for item in exemplars if item.get("exemplar_id") in allowed][:2]
        promoted_method = getattr(self.memory, "list_promoted_lessons", None)
        if callable(promoted_method):
            promoted = (promoted_method(active_ids=active_policy.get("promoted_lesson_ids", []), limit=8)
                        if active_policy else promoted_method(limit=6))
        else:
            promoted = []
        ledger = ExecutionLedger()
        director = TeachingDirector(self.gateway, provider, model, ledger=ledger)
        gates = []
        try:
            plan = director.plan_pedagogy(stem, solution, exemplars, promoted)
            script = _script_shape(director.generate_av_script(stem, solution, plan), plan)
            pre_synth = None
            precompile_ok = bool(script["segments"])
            for segment in script["segments"]:
                try:
                    if not precompile_dual_track(segment["markedSpokenText"], segment["displaySubtitles"]).ok:
                        precompile_ok = False
                        break
                except (KeyError, TypeError, ValueError):
                    precompile_ok = False
                    break
            if precompile_ok:
                with ThreadPoolExecutor(max_workers=2) as pool:
                    scene_future = pool.submit(director.generate_scene, stem, solution, plan, script, promoted)
                    audio_future = pool.submit(self._synthesize_script_audio, script, plan)
                    scene = scene_future.result()
                    try:
                        pre_synth = audio_future.result()
                    except Exception:
                        pre_synth = None
            else:
                scene = director.generate_scene(stem, solution, plan, script, promoted)
            scene = _heal_scene_formulas(scene)
            bundle = None
            audio_url = ""
            for attempt in range(2):
                gates = self._precheck(solution, script, scene)
                if not gates:
                    try:
                        bundle, audio_url = self._build(stem, solution, plan, script, scene,
                                                        synth=pre_synth)
                        gates = self._audit(bundle)
                    except (ValueError, KeyError, TypeError, AttributeError) as exc:
                        code = str(exc) if str(exc) in (
                            "ALIGNMENT_DEGENERATE", "AUDIO_HASH_MISMATCH", "FORMULA_TIME_OUT_OF_RANGE",
                            "SEGMENT_CUE_MISSING", "INVALID_AV_SCRIPT", "SCENE_CUE_BINDING_MISSING",
                            "FORMULA_CUE_BINDING_MISSING", "INVALID_SCENE_TIER",
                            "INVALID_AV_SCRIPT_LENGTH", "INVALID_INTERACTION_GATE",
                            "INVALID_KNOWN_PILLS", "INVALID_DATA_BINDING", "UNBOUND_SCENE_COUNT",
                        ) else "ARTIFACT_BUILD_FAILED"
                        gates = [result("G1", code, actual=str(exc))]
                if all(g["status"] == "PASS" for g in gates):
                    break
                if attempt == 1:
                    return {"status": "fallback_verified_steps", "verifiedSolution": solution,
                            "stage0Warmup": warm, "gateResults": gates}
                errors = [{"gateId": g["gateId"], "errorCode": g["errorCode"],
                           "segmentId": g.get("segmentId", "seg1"),
                           "actual": g.get("actual", ""), "expected": g.get("expected", ""),
                           "timeRangeMs": g["timeRangeMs"]} for g in gates if g["status"] != "PASS"]
                prompt = json.dumps({"errors": errors, "avScript": script, "sceneArtifact": scene,
                                     "verifiedEntities": solution.get("entities", {}),
                                     "validSceneExamplesAndFields": SCENE_CONTRACT,
                                     "rule": "逐项按 errorCode 补全缺漏字段；只局部修改失败片段，不更改权威解或上游状态。"
                                             "所有 cueId 必须在 AVScript 中存在；核心数学值用 $sol.entities.<key>。"
                                             "若 ENTITY_COUNT_MISMATCH 来自 interval_boundary_ruler，必须改用 object_cluster 或 relation_graph_venn 重新表达，"
                                             "object_cluster 的 queue_group 模式中 segments 各段 count 之和必须等于总人数；"
                                             "或改用 relation_graph_venn 的 venn_overlap 模式并填写 leftTotal、rightTotal、overlapCount。"
                                             "不得仅调整 intervalCount；若 INCONSISTENT_PRIMITIVE_QUANTITY 来自 polygon_merge，"
                                             "outerEdgeCount 必须绑定 3..12 的外围边条数，不能绑定周长厘米数。"
                                             "若报 MATH_EQUATION_INVALID，检查算式是否漏写括号，例如应写 12 ÷ (2 + 4) = 2，"
                                             "不要写成 12 ÷ 2 + 4 = 2。"
                                             "若报 MATH_EQUATION_INVALID 且 actual 以 '=' 或 '+ - × ÷ * /' 运算符结尾（如 '1.11 = 1 +'），请将等式改写为纯数字完整等式（如 '1.11 = 1 + 0.1 + 0.01'）或改用不含 '=' 的纯中文表述，禁止留悬空等号或悬空运算符。"
                                             "若报 MISSING_FINAL_DERIVATION，sceneTree.formulas 须有 2–4 行 {cueId, prefix, tokens:[{text, color}]}，"
                                             "且第 2 行起至少一行含 ' = ' 并在等号右侧写出权威解最终答案（如分数直接绑定 $sol.entities.<fraction_key> 或写 3/10）。"
                                             "若报 CUE_TAG_INVALID / DUPLICATE_CUE_ID / UNNORMALIZED_MATH_SYMBOL / DISPLAY_SUBTITLES_INVALID，"
                                             "请检查对应 segment 的 markedSpokenText 与 displaySubtitles："
                                             "所有 <cue id=\"cN\">动作词</cue> 必须成对闭合、禁止嵌套、禁止空标签、禁止附加其他属性、"
                                             "禁止残留裸 '<' '>' 或阿拉伯数字，各段 cueId 全局唯一，displaySubtitles 不得含 <cue> 标签且 '$' 必须成对。"
                                             "若报 INVALID_DATA_BINDING 或 UNBOUND_SCENE_COUNT，dataBindings 与 sceneTree 中所有 $sol 引用必须严格写为 $sol.entities.<key> 且 <key> 只能从 verifiedEntities 已有键名中选取，禁止写 $sol.finalAnswer 或虚构键名；"
                                             "若报 ZONE_DENSITY_EXCEEDED，knownPills 最多保留 3 条、formulas 最多保留 4 行。"
                                             "object_cluster 的 rows 或 segments 每项必须包含 count:\"$sol.entities.<key>\"，禁止写裸数字。"}, ensure_ascii=False)
                response = self.gateway.repair_artifact(prompt, provider=provider,
                                                        model=os.environ.get("BIVVIA_REPAIR_MODEL", "").strip() or director.model, json_output=True,
                                                        timeout_sec=60.0)
                ledger.record(response, step="repair_artifact")
                try:
                    repair = _json_response(response)
                except ValueError:
                    raise ValueError("INVALID_REPAIR_JSON") from None
                if isinstance(repair.get("avScript"), dict):
                    previous_marked = [seg["markedSpokenText"] for seg in script["segments"]]
                    repaired_script = repair["avScript"]
                    # Re-run the same normalization and cue precheck before TTS.
                    from server.cue_precompiler import normalize_marked_spoken_math
                    for seg in (repaired_script.get("segments") or []):
                        if isinstance(seg, dict) and isinstance(seg.get("markedSpokenText"), str):
                            seg["markedSpokenText"] = normalize_marked_spoken_math(
                                _sanitize_llm_cue_markup(seg["markedSpokenText"])
                            )
                            seg["displaySubtitles"] = _clean_display_subtitles(
                                seg.get("displaySubtitles"), seg["markedSpokenText"]
                            )
                    script = _script_shape(repaired_script, plan)
                    if [seg["markedSpokenText"] for seg in script["segments"]] != previous_marked:
                        pre_synth = None
                if isinstance(repair.get("sceneArtifact"), dict):
                    scene = _heal_scene_formulas(repair["sceneArtifact"])
            if bundle is None:
                raise ValueError("ARTIFACT_BUILD_FAILED")
            versions = self._versions(provider, model)
            if effective_require_deep:
                bundle["approvedArtifact"]["cacheEligible"] = False
                bundle["approvedArtifact"]["signature"] = sign(bundle, self.key)
                if not trusted(bundle, self.key)["valid"]:
                    raise ValueError("UNTRUSTED_BUNDLE")
                return {"status": "ok", "cacheHit": False, "cacheAdmitted": False,
                        "qualificationTier": "playable_fast", "bundle": bundle,
                        "audioUrl": audio_url, "cacheKey": None,
                        "btpCacheKey": self._btp_key(stem, versions),
                        "executionLedger": ledger.summary(),
                        "policyBundleVersion": active_policy["bundle_version"] if active_policy else None,
                        "latencyMs": round((time.perf_counter() - start) * 1000, 2)}
            # The memory store rejects original student image fields. Reconstruct a
            # text-only source stub on cache read; signature covers the restored bundle.
            stored = copy.deepcopy(bundle)
            del stored["problemSpec"]["sourceImage"]
            cache_key = self.memory.save_verified_lesson(stem, *versions,
                {"bundle": stored, "audioUrl": audio_url}, True, True, 3.0)
            return {"status": "ok", "cacheHit": False, "bundle": bundle,
                    "cacheAdmitted": True, "qualificationTier": "fast_cached",
                    "audioUrl": audio_url, "cacheKey": cache_key,
                    "btpCacheKey": self._btp_key(stem, versions),
                    "executionLedger": ledger.summary(),
                    "policyBundleVersion": active_policy["bundle_version"] if active_policy else None,
                    "latencyMs": round((time.perf_counter() - start) * 1000, 2)}
        except Exception as exc:
            # No failed artifact or upstream exception text crosses the API boundary.
            raw_msg = str(exc)
            safe_code = raw_msg if isinstance(exc, ValueError) and _SAFE_ERROR_CODE.fullmatch(raw_msg) else type(exc).__name__
            return {"status": "fallback_verified_steps", "verifiedSolution": solution,
                    "stage0Warmup": warm, "gateResults": gates,
                    "errorCode": safe_code}

    def admit_to_global_cache(self, stem: str, provider: str, model: str,
                              bundle: dict, audio_url: str, g5_deep_report: dict, *,
                              executed_model: str = "") -> dict:
        if not self.key or not isinstance(bundle, dict) or not trusted(bundle, self.key)["valid"]:
            raise ValueError("UNTRUSTED_BUNDLE")
        if normalize_problem_stem(stem) != normalize_problem_stem(
                str(bundle.get("problemSpec", {}).get("statementText", ""))):
            raise ValueError("UNTRUSTED_BUNDLE")
        rejected = {"status": "rejected", "cacheAdmitted": False,
                    "reason": "G5_DEEP_THRESHOLD_NOT_MET"}
        if not isinstance(g5_deep_report, dict) or g5_deep_report.get("status") != "PASS":
            return rejected
        scores = g5_deep_report.get("scores", {})
        if not isinstance(scores, dict):
            return rejected
        try:
            overall = float(g5_deep_report.get("overallScore", 0.0))
            dimensions = [float(scores.get(name, 0.0)) for name in
                          ("visual_causality", "av_sync", "readability")]
        except (TypeError, ValueError):
            return rejected
        if not all(math.isfinite(value) and value >= 3.0
                   for value in (overall, *dimensions)):
            return rejected
        updated = copy.deepcopy(bundle)
        updated["gateResults"] = [gate for gate in updated["gateResults"]
                                  if gate.get("gateId") != "G5-Deep"]
        evidence_refs = g5_deep_report.get("evidenceRefs")
        if not isinstance(evidence_refs, (list, tuple)):
            evidence_refs = []
        updated["gateResults"].append({
            "gateId": "G5-Deep", "track": "async_deep", "status": "PASS",
            "severity": "info", "errorCode": "", "segmentId": "all",
            "timeRangeMs": {"startMs": 0,
                            "endMs": float(updated["compiledTimeline"]["durationMs"])},
            "expected": ">=3.0", "actual": f"{overall:.2f}",
            "evidenceRefs": list(evidence_refs),
            "validatorVersion": str(g5_deep_report.get("validatorVersion") or VALIDATOR_VERSION),
        })
        approved = updated["approvedArtifact"]
        approved["gateEvidenceHash"] = digest(updated["gateResults"])
        approved["cacheEligible"] = True
        approved["signature"] = sign(updated, self.key)
        if not validate_trusted_btp_bundle(updated,
                                           lambda b: trusted(b, self.key)["valid"])["valid"]:
            raise ValueError("UNTRUSTED_BUNDLE")
        stored = copy.deepcopy(updated)
        stored["problemSpec"].pop("sourceImage", None)
        actual_model = executed_model or self._versions(provider, model)[0]
        _, prompt_ver, proto_ver, val_ver = self._versions(provider, model)
        cache_key = self.memory.save_verified_lesson(
            stem, actual_model, prompt_ver, proto_ver, val_ver,
            {"bundle": stored, "audioUrl": audio_url}, True, True, overall)
        return {"status": "admitted", "cacheAdmitted": True, "cacheKey": cache_key,
                "overallScore": overall,
                "qualificationTier": "exemplar_eligible" if overall >= 3.75 else "global_cache_eligible",
                "bundle": updated}

    def feedback(self, cache_key: str, reason_code: str, user_note: str = "") -> dict:
        if reason_code in ("answer_wrong", "visual_overlap"):
            feedback_id = self.memory.submit_feedback(cache_key, reason_code, user_note)
        else:
            # The existing store records these two softer categories without
            # isolation. This V3.1 endpoint applies the stricter user rule in
            # one transaction, preserving the original reason code.
            if reason_code not in ("hard_to_understand", "ocr_mismatch"):
                raise ValueError("UNSUPPORTED_FEEDBACK_REASON")
            if not isinstance(cache_key, str) or not cache_key.strip() or not isinstance(user_note, str):
                raise ValueError("INVALID_FEEDBACK")
            _assert_privacy_clean(user_note, "user_note")
            db = self.memory._connect()
            try:
                db.execute("BEGIN IMMEDIATE")
                found = db.execute("SELECT status FROM verified_lessons WHERE cache_key = ?",
                                   (cache_key,)).fetchone()
                if found is None:
                    raise ValueError("UNKNOWN_CACHE_KEY")
                now = time.time()
                cursor = db.execute("INSERT INTO lesson_feedback (cache_key, reason_code, user_note, created_at) "
                                    "VALUES (?, ?, ?, ?)", (cache_key, reason_code, user_note, now))
                if found["status"] != "revoked":
                    db.execute("UPDATE verified_lessons SET status = 'quarantined', updated_at = ? "
                               "WHERE cache_key = ?", (now, cache_key))
                    db.execute("INSERT INTO repair_jobs (cache_key, created_at) SELECT ?, ? WHERE NOT EXISTS "
                               "(SELECT 1 FROM repair_jobs WHERE cache_key = ? AND status IN ('pending', 'claimed'))",
                               (cache_key, now, cache_key))
                db.commit()
                feedback_id = cursor.lastrowid
            except Exception:
                db.rollback()
                raise
            finally:
                db.close()
        db = self.memory._connect()
        try:
            row = db.execute("SELECT status FROM verified_lessons WHERE cache_key = ?", (cache_key,)).fetchone()
            quarantined = row is not None and row["status"] != "revoked"
        finally:
            db.close()
        return {"status": "ok", "feedbackId": feedback_id, "quarantined": quarantined}
