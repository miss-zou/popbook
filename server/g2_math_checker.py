from __future__ import annotations

import re
import unicodedata
from fractions import Fraction
from typing import Any, Dict, Iterator, List, Optional, Set, Tuple

from server.solution_engine import units as U
from server.solution_engine.rational_solver import evaluate


_BINDING = re.compile(r"\$sol\.entities\.([A-Za-z_][A-Za-z_0-9]*)")
_EQUALITY = re.compile(r"(?:\d+(?:\.\d+)?|\.\d+|[ \t+\-×÷*/()=＝])+")
_EXPR_CHARS = frozenset("0123456789. \t+-×÷*/()=＝")


def _paren_depths(expr: str) -> Tuple[int, int]:
    """Return (final_depth, min_depth) for parentheses in expr."""
    depth = 0
    min_depth = 0
    for ch in expr:
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth < min_depth:
                min_depth = depth
    return depth, min_depth


def _is_wrapped_parens(expr: str) -> bool:
    """Return True iff expr is wrapped by a single matching outer (...) pair."""
    if not (expr.startswith("(") and expr.endswith(")")):
        return False
    depth = 0
    for index, ch in enumerate(expr):
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
        if depth == 0 and index < len(expr) - 1:
            return False
    return depth == 0


def _strip_outer_parens(candidate: str, start_offset: int) -> Tuple[str, int]:
    """Strip matching outer (...) and unpaired outer leading ')' or trailing '('."""
    while candidate:
        if _is_wrapped_parens(candidate):
            inner = candidate[1:-1]
            start_offset += 1 + (len(inner) - len(inner.lstrip()))
            candidate = inner.strip()
            continue
        depth, min_depth = _paren_depths(candidate)
        if candidate.startswith(")") and min_depth < 0:
            rest = candidate[1:]
            start_offset += 1 + (len(rest) - len(rest.lstrip()))
            candidate = rest.strip()
            continue
        if candidate.endswith("(") and depth > 0:
            candidate = candidate[:-1].strip()
            continue
        break
    return candidate, start_offset


def _equality_matches(text: str) -> Iterator[Dict[str, Any]]:
    """Yield adjacent pairs from each complete arithmetic equality chain."""
    scan = list(text)
    for pos, char in enumerate(text):
        if char not in "\r\n":
            continue
        before = text[:pos].rstrip()
        after = text[pos + 1:].lstrip()
        continuation = (bool(before and after) and
                        (before[-1] in "=＝+-×÷*/(" or after[0] in "=＝×÷*/)"
                         or (before[-1] == ")" and after[0] in "+-×÷*/=＝")))
        scan[pos] = " " if continuation else "；"
    for boundary in re.finditer(r"\)[ \t]+(?=[(]|\d|\.\d)", "".join(scan)):
        scan[boundary.start() + 1] = "；"
    joined_chars: List[str] = []
    pos_map: List[int] = []
    depth = 0
    block_has_eq = False
    for idx, ch in enumerate(scan):
        if ch not in _EXPR_CHARS:
            depth = 0
            block_has_eq = False
        elif ch == "(":
            if depth == 0:
                block_has_eq = False
            depth += 1
        elif ch in "=＝":
            if depth > 0:
                block_has_eq = True
        elif ch == ")" and depth > 0:
            depth -= 1
            if depth == 0 and block_has_eq and idx + 1 < len(scan) and scan[idx + 1] == "(":
                joined_chars.append(ch)
                pos_map.append(idx)
                joined_chars.append("；")
                pos_map.append(idx)
                block_has_eq = False
                continue
        joined_chars.append(ch)
        pos_map.append(idx)
    for match in _EQUALITY.finditer("".join(joined_chars)):
        raw = match.group()
        start_offset = len(raw) - len(raw.lstrip())
        candidate, start_offset = _strip_outer_parens(raw.strip(), start_offset)
        separators = list(re.finditer(r"[=＝]", candidate))
        if not separators or not re.search(r"\d", candidate[:separators[0].start()]):
            continue
        for index, separator in enumerate(separators):
            left_start = separators[index - 1].end() if index else 0
            right_end = separators[index + 1].start() if index + 1 < len(separators) else len(candidate)
            lhs = candidate[left_start:separator.start()].strip()
            rhs = candidate[separator.end():right_end].strip()
            end_pos = pos_map[match.start() + start_offset + right_end - 1] + 1
            yield {
                "lhs": lhs,
                "rhs": rhs,
                "text": candidate[left_start:right_end].strip(),
                "end": end_pos,
            }


_ZERO_WIDTH = re.compile("[\u200b\u200c\u200d\u2060\ufeff]")
_LATEX_FRAC = re.compile(r"\\frac\{\s*(-?\d+(?:\.\d+)?)\s*\}\{\s*(-?\d+(?:\.\d+)?)\s*\}")
_LATEX_TIMES = re.compile(r"\\times(?![A-Za-z])")
_LATEX_CDOT = re.compile(r"\\cdot(?![A-Za-z])")
_LATEX_DIV = re.compile(r"\\div(?![A-Za-z])")
_LATEX_DOLLAR = re.compile(r"\$(?!sol\.)")
_CLAUSE_SEP_RE = re.compile(r"[，,。；;！？!?\r\n]")
_CLOSING_PAREN_START_RE = re.compile(r"^\s*\)")
_EQ_CHAR_RE = re.compile(r"[=＝]")
_SOCRATIC_TAIL_RE = re.compile(
    r"^\s*(?:[?？几□☐]|多少|\(\s*[?？几□☐]?\s*\)|（\s*[?？几□☐]?\s*）|_{1,})"
)
_VERBAL_MATH_TAIL_RE = re.compile(
    r"^\s*(?:[一二两三四五六七八九十百千万]+\s*分之\s*[一二两三四五六七八九十百千万]+"
    r"|[零一二两三四五六七八九十百千]+点[零一二三四五六七八九]+"
    r"|[一二两三四五六七八九十]+\s*(?:元|角|分|米|分米|厘米|毫米|个))"
)
_UNIT_WORDS = "|".join(re.escape(k) for k in sorted((k for k in U.UNIT_TABLE if k), key=len, reverse=True))
_ANSWER_NUMBER = re.compile(
    r"(?P<kw>(?:所以|因此)\s*(?:答案|结果|得数)|答案|结果|所以|一共|总共|得数)\s*(?:为|是|就是|等于)?\s*(?P<num>-?\d+(?:\.\d+)?(?:/\d+)?)"
    r"(?!\d|\.\d|\s*[-+×÷*=/])\s*(?P<unit>(?:" + _UNIT_WORDS + r")(?![A-Za-z]))?")
_STANDALONE_NUMBER = re.compile(r"(?<![0-9./])(-?\d+(?:\.\d+)?(?:/\d+)?)(?![0-9./])")

_SHAPE_TAGS = ("circle", "ellipse")
_COUNT_KEYS = ("count", "total", "totalCount")
_NAME_KEYS = ("semanticRole", "role", "semanticKey", "key", "name", "id", "entity", "entityKey",
              "binding", "bindingKey", "bind", "dataBinding", "label", "kind")
_LIST_KEYS = ("items", "elements", "children", "figures", "shapes", "icons", "people", "persons", "kids", "members")
_ARRAY_ALWAYS = ("partSizes", "partitionSizes", "equalParts")
_ARRAY_FRACTION = ("parts", "segments", "widths", "angles", "sectors", "slices", "sizes")
_ELEMENT_KEYS = ("size", "width", "angle", "length", "value", "area", "ratio", "fraction")
_ADD_OPS = {"add", "subtract", "sub", "plus", "minus", "sum", "difference", "+", "-", "加", "减", "相加", "相减"}

_GENERIC_WORDS = {"count", "counts", "num", "number", "n", "amount", "quantity", "size", "value", "of", "the", "数", "个"}
_TOTAL_WORDS = {"total", "all", "sum", "whole", "overall", "altogether", "entire", "一共", "总共", "总", "共"}
_POP_WORDS = {"people", "person", "persons", "kid", "kids", "child", "children", "student", "students", "pupil",
              "pupils", "crowd", "queue", "team", "line", "member", "members", "group", "class", "人", "队", "同",
              "学", "孩", "童", "朋", "友"}
_PHYSICAL_WORDS = {"length", "width", "height", "area", "distance", "time", "duration", "price", "cost", "money",
                   "weight", "speed", "angle", "perimeter", "volume", "mass", "degree", "temperature"}


def _fail(code: str, expected: Any = None, actual: Any = None, evidence: str = "") -> Dict[str, Any]:
    return {"gateId": "G2", "status": "REJECT", "errorCode": code,
            "expected": expected, "actual": actual, "evidence": evidence, "validatorVersion": "1.0.0"}


def _norm(text: str) -> str:
    """NFKC 归一化（全角数字/运算符/等号），清理零宽字符/数学负号变体并做 LaTeX 算式等价归一化。"""
    text = unicodedata.normalize("NFKC", text)
    text = _ZERO_WIDTH.sub("", text)
    text = text.replace("−", "-").replace("﹣", "-")
    text = _LATEX_FRAC.sub(r"(\1/\2)", text)
    text = _LATEX_TIMES.sub("×", text)
    text = _LATEX_CDOT.sub("×", text)
    text = _LATEX_DIV.sub("÷", text)
    text = _LATEX_DOLLAR.sub("", text)
    return text


def _has_valid_socratic_tail(tail: str) -> bool:
    m_soc = _SOCRATIC_TAIL_RE.match(tail)
    if not m_soc:
        return False
    rest = tail[m_soc.end():]
    if _CLOSING_PAREN_START_RE.match(rest):
        return False
    clause = _CLAUSE_SEP_RE.split(rest, maxsplit=1)[0]
    return not _EQ_CHAR_RE.search(clause)


def _has_valid_verbal_math_tail(tail: str) -> bool:
    if not _VERBAL_MATH_TAIL_RE.match(tail):
        return False
    clause = _CLAUSE_SEP_RE.split(tail, maxsplit=1)[0]
    return not _EQ_CHAR_RE.search(clause)


def _number(value: Any) -> Fraction:
    if isinstance(value, bool):
        raise ValueError("boolean is not a number")
    if isinstance(value, str):
        value = _norm(value).strip()
    return Fraction(str(value))


def _texts(artifact: Dict[str, Any], entities: Optional[Dict[str, Any]] = None) -> List[str]:
    entities = entities or {}
    result: List[str] = []
    for key in ("answer", "finalAnswer", "narration", "spokenText", "subtitle", "displaySubtitles"):
        val = artifact.get(key)
        if isinstance(val, str): result.append(val)
    plan = artifact.get("plan", {})
    if isinstance(plan, dict):
        result += [str(c.get("text", "")) for c in (plan.get("clips") or []) if isinstance(c, dict)]
        result += [str(a.get("value", "")) for a in (plan.get("actions") or []) if isinstance(a, dict) and isinstance(a.get("value"), str)]
    script = artifact.get("avScript", {})
    if isinstance(script, dict):
        for segment in (script.get("segments") or []):
            if isinstance(segment, dict):
                result += [str(segment.get(k, "")) for k in ("markedSpokenText", "displaySubtitles", "answerDeclaration")]
    timeline = artifact.get("compiledTimeline", {})
    if isinstance(timeline, dict):
        result += [str(s.get("text", "")) for s in (timeline.get("subtitles") or []) if isinstance(s, dict)]
    scene = artifact.get("sceneArtifact", artifact.get("scene", {}))
    tree = scene.get("sceneTree", {}) if isinstance(scene, dict) else {}
    if isinstance(tree, dict):
        def resolve_text(value: Any) -> str:
            text = str(value or "")
            return _BINDING.sub(lambda match: str(entities.get(match.group(1), match.group(0))), text)
        for formula in tree.get("formulas", []) if isinstance(tree.get("formulas"), list) else []:
            if not isinstance(formula, dict):
                continue
            pieces = [formula.get("prefix", "")]
            pieces += [token.get("text", "") for token in formula.get("tokens", [])
                       if isinstance(token, dict)] if isinstance(formula.get("tokens"), list) else []
            result.append(resolve_text(" ".join(str(piece) for piece in pieces)))
        for gate in tree.get("interactionGates", []) if isinstance(tree.get("interactionGates"), list) else []:
            if not isinstance(gate, dict):
                continue
            options = gate.get("options", []) if isinstance(gate.get("options"), list) else []
            correct = gate.get("correctOptionIndex")
            correct_text = options[correct] if isinstance(correct, int) and 0 <= correct < len(options) else ""
            result.append(resolve_text(f"{gate.get('prompt', '')} {correct_text}"))
    return [_norm(item) for item in result]


def _scene(artifact: Dict[str, Any]) -> Any:
    return artifact.get("sceneArtifact", artifact.get("scene", {})) or {}


def _walk(root: Any) -> Iterator[Dict[str, Any]]:
    """迭代遍历所有 dict 节点（无递归，深嵌套不会 RecursionError）。"""
    stack = [root]
    seen = 0
    while stack:
        node = stack.pop()
        seen += 1
        if seen > 200000:
            raise ValueError("scene too large")
        if isinstance(node, dict):
            yield node
            stack.extend(node.values())
        elif isinstance(node, list):
            stack.extend(node)


def _resolved(value: Any, entities: Dict[str, Any]) -> Any:
    if isinstance(value, str):
        match = _BINDING.fullmatch(value)
        if match:
            if match.group(1) not in entities: raise ValueError("unknown entity")
            return entities[match.group(1)]
    return value


def _is_false(value: Any) -> bool:
    return value is False or (isinstance(value, str) and value.strip().lower() in ("false", "no", "否", "不等分"))


# ---------------------------------------------------------------- 语义键对齐
def _concepts(name: Any) -> Set[str]:
    if not isinstance(name, str):
        return set()
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name)
    tokens = re.findall(r"[A-Za-z]+|\d+|[\u4e00-\u9fff]", spaced.lower())
    result: Set[str] = set()
    for token in tokens:
        if token in _GENERIC_WORDS or token.isdigit():
            continue
        if token in _POP_WORDS: result.add("pop")
        elif token in _TOTAL_WORDS: result.add("total")
        else: result.add(token)
    return result


def _is_generic_total(concepts: Set[str]) -> bool:
    return concepts <= {"total"}


def _integer_value(value: Any) -> Optional[int]:
    if isinstance(value, bool):
        return None
    try:
        number = _number(value)
    except (ValueError, TypeError, ZeroDivisionError):
        return None
    return int(number) if number.denominator == 1 and number >= 0 else None


def _length_number(value: Any, entities: Dict[str, Any]) -> Optional[Fraction]:
    try:
        raw = _resolved(value, entities)
        if isinstance(raw, str):
            raw = re.sub(r"\s*(?:毫米|厘米|公分|分米|千米|公里|米|mm|cm|dm|km|m)\s*$", "", raw, flags=re.I)
        number = _number(raw)
        return number if number > 0 else None
    except (ValueError, TypeError, ZeroDivisionError):
        return None


def polygon_expected_edges(solution: Dict[str, Any], config: Dict[str, Any]) -> Optional[int]:
    """Only derive a perimeter edge count from verified lengths, never a rectangle dimension."""
    entities = solution.get("entities", {})
    side = _length_number(config.get("sideLengthLabel"), entities)
    if side is None:
        return None
    perimeters = {_length_number(value, {}) for key, value in entities.items()
                  if re.search(r"perimeter|周长|^P$", str(key), re.I)}
    final = solution.get("finalAnswer", {})
    if "length" in (U.dimension_set(final.get("unit", "")) or set()):
        perimeters.add(_length_number(final.get("value"), {}))
    perimeters.discard(None)
    if len(perimeters) != 1:
        return None
    edges = next(iter(perimeters)) / side
    return int(edges) if edges.denominator == 1 and 3 <= edges <= 12 else None


def queue_expected_total(solution: Dict[str, Any]) -> Optional[int]:
    """Find the verified whole queue, excluding ranks and partial groups."""
    entities = solution.get("entities", {})
    totals = {_integer_value(value) for key, value in entities.items()
              if re.search(r"(?:total|all|whole).*(?:people|persons|children|students|count|queue|members)|"
                           r"(?:people|persons|children|students|queue|members).*total|总.*(?:人|数)|队.*总", str(key), re.I)}
    totals.discard(None)
    return next(iter(totals)) if len(totals) == 1 else None


def _count_entities(entities: Dict[str, Any]) -> Tuple[Dict[str, int], Optional[Dict[str, Any]]]:
    """返回整数计数实体；计数/人数语义命名的实体若不是合法整数则 fail-closed。"""
    result: Dict[str, int] = {}
    for key, value in entities.items():
        concepts = _concepts(key)
        count_like = "pop" in concepts or "total" in concepts or not concepts or bool(
            re.search(r"(count|num|number|total|数)", str(key), re.I))
        number = _integer_value(value)
        if number is not None:
            result[str(key)] = number
        elif count_like and not (concepts & _PHYSICAL_WORDS):
            try:
                _number(value)
            except (ValueError, TypeError, ZeroDivisionError):
                return result, _fail("INVALID_ENTITY_VALUE", "numeric count", str(value), str(key))
    return result, None


def _node_names(node: Dict[str, Any]) -> List[str]:
    return [node[k] for k in _NAME_KEYS if isinstance(node.get(k), str) and node[k]]


def _aligned(node: Dict[str, Any], counts: Dict[str, int], bindings: Dict[str, Any]) -> Tuple[Set[str], bool]:
    """返回 (对齐的实体键集合, 是否显式绑定对齐)。"""
    names = _node_names(node)
    explicit: Set[str] = set()
    for name in names:
        match = _BINDING.fullmatch(name)
        if match:
            explicit.add(match.group(1))
        if name in counts:
            explicit.add(name)
        ref = bindings.get(name)
        if isinstance(ref, str) and _BINDING.fullmatch(ref):
            explicit.add(_BINDING.fullmatch(ref).group(1))
    explicit &= set(counts)
    if explicit:
        return explicit, True
    node_concepts: Set[str] = set()
    for name in names:
        node_concepts |= _concepts(name)
    if not node_concepts:
        return set(), False
    matched = {key for key in counts if _concepts(key) & node_concepts}
    if not matched and "pop" in node_concepts:
        matched = {key for key in counts if _is_generic_total(_concepts(key))}
    return matched, False


def _repeated_count(node: Dict[str, Any]) -> Optional[int]:
    for key in _LIST_KEYS:
        items = node.get(key)
        if isinstance(items, list) and len(items) >= 2 and all(isinstance(i, dict) for i in items):
            tags = {str(i.get("type") or i.get("shape") or i.get("kind") or i.get("semanticRole") or "") for i in items}
            if len(tags) == 1 and "" not in tags:
                return len(items)
    return None


def _check_counts(scene: Any, artifact: Dict[str, Any], entities: Dict[str, Any],
                  bindings: Dict[str, Any], solution: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
    counts, error = _count_entities(entities)
    if error:
        return error
    if not counts:
        return None
    tree = scene.get("sceneTree", {}) if isinstance(scene, dict) else {}
    if isinstance(tree, dict) and solution:
        config = tree.get("primitiveConfig") or tree.get("clusterConfig") or {}
        if tree.get("primitiveId") == "number_line_shape_2d" and tree.get("subMode") == "polygon_merge":
            expected_edges = polygon_expected_edges(solution, config)
            if expected_edges is not None:
                actual_edges = _integer_value(_resolved(config.get("outerEdgeCount"), entities))
                if actual_edges != expected_edges:
                    return _fail("INCONSISTENT_PRIMITIVE_QUANTITY", expected_edges, actual_edges, "polygon perimeter")
        if tree.get("primitiveId") == "object_cluster" and config.get("mode") == "queue_group":
            expected_total = queue_expected_total(solution)
            if expected_total is not None:
                try:
                    actual_total = sum(_number(_resolved(seg["count"], entities)) for seg in config["segments"])
                except (KeyError, ValueError, TypeError, ZeroDivisionError):
                    return _fail("INVALID_DATA_BINDING", evidence="queue segments")
                if actual_total != expected_total:
                    return _fail("ENTITY_COUNT_MISMATCH", expected_total, str(actual_total), "queue total")
    if isinstance(tree, dict) and tree.get("primitiveId") == "interval_boundary_ruler" \
            and tree.get("subMode") == "both_ends":
        config = tree.get("primitiveConfig", {})
        interval_ref = config.get("intervalCount") if isinstance(config, dict) else None
        if isinstance(interval_ref, str) and _BINDING.fullmatch(interval_ref):
            try:
                actual_nodes = int(_number(_resolved(interval_ref, entities))) + 1
            except (ValueError, TypeError, ZeroDivisionError):
                return _fail("INVALID_DATA_BINDING", "numeric intervalCount", str(interval_ref), "interval_boundary_ruler")
            expected_totals = {value for key, value in counts.items()
                               if "total" in _concepts(key) or "pop" in _concepts(key)}
            if expected_totals and actual_nodes not in expected_totals:
                return _fail("ENTITY_COUNT_MISMATCH", str(sorted(expected_totals)[0]),
                             str(actual_nodes), "interval_boundary_ruler nodes")
    for node in _walk(scene):
        explicit_attr = next((k for k in _COUNT_KEYS if k in node), None)
        raw = node[explicit_attr] if explicit_attr else _repeated_count(node)
        if raw is None:
            continue
        binding_key = None
        if isinstance(raw, str) and _BINDING.fullmatch(raw):
            binding_key = _BINDING.fullmatch(raw).group(1)
            raw = _resolved(raw, entities)
        keys, strict = _aligned(node, counts, bindings)
        if binding_key in counts:
            keys = {binding_key}
            strict = True
        if not keys:
            continue
        try:
            actual = _number(raw)
        except (ValueError, TypeError, ZeroDivisionError):
            return _fail("INVALID_DATA_BINDING", "numeric count", str(raw), "scene count")
        expected_values = {counts[k] for k in keys}
        if actual in expected_values:
            continue
        if not strict and actual.denominator == 1 and int(actual) in set(counts.values()):
            continue
        return _fail("BOUND_ENTITY_COUNT_MISMATCH", str(counts[sorted(keys)[0]]), str(actual), "scene count")
    html = artifact.get("htmlCode", scene.get("moduleCode", "") if isinstance(scene, dict) else "")
    if isinstance(html, str) and html:
        population = {k: v for k, v in counts.items()
                      if ("pop" in _concepts(k) or _is_generic_total(_concepts(k)))}
        if not population and len(counts) == 1 and not (_concepts(next(iter(counts))) & _PHYSICAL_WORDS):
            population = dict(counts)
        if population:
            shape = "|".join(_SHAPE_TAGS)
            static_count = len(re.findall(r"<(?:" + shape + r")\b", html))
            generated = re.findall(
                r"for\s*\(\s*(?:let|var|const)\s+\w+\s*=\s*0\s*;\s*\w+\s*<\s*(\d+)\s*;[^)]*\)\s*\{[^{}]{0,500}?"
                r"(?:kids\.push|createElementNS\([^)]*['\"](?:" + shape + r")['\"])", html)
            generated += re.findall(r"Array\.from\(\s*\{\s*length\s*:\s*(\d+)\s*\}", html)
            if "createElementNS" in html and re.search(r"['\"](?:" + shape + r")['\"]", html) and generated:
                actual_circles = max(map(int, generated))
            else:
                actual_circles = static_count
            if actual_circles and actual_circles not in set(population.values()):
                first = population[sorted(population)[0]]
                return _fail("BOUND_ENTITY_COUNT_MISMATCH", str(first), actual_circles, "scene circles")
    return None


# ---------------------------------------------------------------- 等分 / 单位
def _fraction_context(node: Dict[str, Any]) -> bool:
    for key, value in node.items():
        lowered = str(key).lower()
        if any(word in lowered for word in ("fraction", "equal", "partition", "denominator", "slice", "pie")):
            return True
        if isinstance(value, str) and len(value) < 60 and re.search(r"fraction|equal|分数|等分|平均分", value, re.I):
            return True
    return False


def _part_values(parts: List[Any]) -> List[Fraction]:
    values: List[Fraction] = []
    for item in parts:
        if isinstance(item, dict):
            key = next((k for k in _ELEMENT_KEYS if k in item), None)
            if key is None:
                raise ValueError("part has no numeric size")
            item = item[key]
        values.append(_number(item))
    return values


def _check_parts(node: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    if "equalParts" in node and _is_false(node["equalParts"]):
        return _fail("UNEQUAL_FRACTION_PARTS", True, False)
    context = _fraction_context(node)
    for key in _ARRAY_ALWAYS + _ARRAY_FRACTION:
        parts = node.get(key)
        if not isinstance(parts, list) or len(parts) <= 1:
            continue
        if key not in _ARRAY_ALWAYS and not context:
            continue
        if all(isinstance(x, bool) for x in parts):
            if not all(parts):
                return _fail("UNEQUAL_FRACTION_PARTS", "equal", parts)
            continue
        try:
            nums = _part_values(parts)
            if max(nums) - min(nums) > Fraction(1, 1000000):
                return _fail("UNEQUAL_FRACTION_PARTS", "equal", parts)
        except (ValueError, TypeError, ZeroDivisionError, OverflowError):
            return _fail("UNEQUAL_FRACTION_PARTS", "numeric equal parts", parts)
    return None


def _properly_converted(operands: List[Dict[str, Any]]) -> bool:
    """只有每个操作数都给出可被换算表复核的统一基准值，才算已换算。"""
    base_units = []
    for operand in operands:
        base = operand.get("convertedValue", operand.get("baseValue"))
        base_unit = operand.get("convertedUnit", operand.get("baseUnit"))
        if base is None or base_unit is None:
            return False
        if not U.same_quantity(_number(operand.get("value")), operand.get("unit"), _number(base), base_unit):
            return False
        base_units.append(base_unit)
    return all(U.units_equivalent(base_units[0], other) for other in base_units[1:])


def _check_unit_operands(node: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    operation = node.get("operation")
    if not (isinstance(operation, str) and operation.strip().lower() in _ADD_OPS and isinstance(node.get("operands"), list)):
        return None
    operands = [x for x in node["operands"] if isinstance(x, dict)]
    raw_units = [x.get("unit") for x in operands]
    try:
        uniform = all(U.units_equivalent(raw_units[0], other) for other in raw_units[1:])
        if uniform or len(operands) < 2:
            return None
        if _properly_converted(operands):
            return None
    except (ValueError, TypeError, ZeroDivisionError, KeyError):
        pass
    return _fail("UNIT_MISMATCH_UNCONVERTED", "converted units", raw_units)


# ---------------------------------------------------------------- 主入口
def _check(solution: Any, artifact: Any) -> Dict[str, Any]:
    if not isinstance(solution, dict) or not isinstance(artifact, dict):
        return _fail("INVALID_INPUT")
    if solution.get("status") != "verified":
        return _fail("UNCERTAIN_SOLUTION", "verified", solution.get("status"))
    final = solution.get("finalAnswer", {})
    entities = solution.get("entities", {})
    if not isinstance(final, dict) or not isinstance(entities, dict):
        return _fail("INVALID_INPUT", evidence="finalAnswer/entities must be objects")
    texts = _texts(artifact, entities)
    scene = _scene(artifact)
    html_source = artifact.get("htmlCode", scene.get("moduleCode", "") if isinstance(scene, dict) else "")
    if not texts and not scene and not (isinstance(html_source, str) and html_source.strip()):
        return _fail("EMPTY_ARTIFACT", "non-empty course artifact", None)

    expected = _norm(str(final.get("displayText", ""))).replace(" ", "")
    expected_unit = _norm(str(final.get("unit", ""))).strip()
    for key in ("answer", "finalAnswer"):
        declared = artifact.get(key)
        if not isinstance(declared, str):
            continue
        declared = _norm(declared)
        if not expected or declared.replace(" ", "") == expected or declared.strip() == str(final.get("value", "")).strip():
            continue
        number_match = re.fullmatch(r"\s*(-?\d+(?:\.\d+)?(?:/\d+)?)\s*(\D*)\s*", declared)
        same = False
        if number_match:
            try:
                same = U.same_quantity(_number(number_match.group(1)), number_match.group(2).strip(),
                                       _number(final.get("value")), expected_unit)
            except (ValueError, ZeroDivisionError, TypeError):
                same = False
        if not same:
            return _fail("MATH_ANSWER_MISMATCH", expected, declared, key)

    final_value = final.get("value")
    expected_number: Optional[Fraction] = None
    if isinstance(final_value, (int, float, str)) and not isinstance(final_value, bool):
        try:
            expected_number = _number(final_value)
        except (ValueError, ZeroDivisionError):
            expected_number = None
    verified_numbers: Set[Fraction] = set()
    expected_in_texts = False
    if expected_number is not None:
        for val in entities.values():
            if not isinstance(val, bool) and isinstance(val, (int, float, str)):
                try:
                    verified_numbers.add(_number(val))
                except (ValueError, ZeroDivisionError):
                    pass
        for step in (solution.get("steps") or []):
            if isinstance(step, dict):
                s_res = step.get("result")
                if not isinstance(s_res, bool) and isinstance(s_res, (int, float, str)):
                    try:
                        verified_numbers.add(_number(s_res))
                    except (ValueError, ZeroDivisionError):
                        pass
        for t in texts:
            for tok in _STANDALONE_NUMBER.findall(t):
                try:
                    if _number(tok) == expected_number:
                        expected_in_texts = True
                        break
                except (ValueError, ZeroDivisionError):
                    pass
            if expected_in_texts:
                break
    for text in texts:
        for equality in _equality_matches(text):
            try:
                actual = evaluate(equality["lhs"], {})
            except ZeroDivisionError:
                return _fail("MATH_EQUATION_INVALID", "defined arithmetic expressions",
                             f'{equality["lhs"]} = {equality["rhs"]}', equality["text"])
            except (ValueError, SyntaxError, ArithmeticError, TypeError):
                return _fail("MATH_EQUATION_INVALID", "valid arithmetic expressions",
                             f'{equality["lhs"]} = {equality["rhs"]}', equality["text"])
            if re.fullmatch(r"\(\s*\)", equality["rhs"]):
                continue
            if equality["rhs"] == "" and _has_valid_socratic_tail(text[equality["end"]:]):
                continue
            m_blank = re.match(r"^(.*\S)\s*[+\-×÷*/]\s*\(\s*\)$", equality["rhs"])
            if m_blank:
                try:
                    evaluate(m_blank.group(1), {})
                except ZeroDivisionError:
                    return _fail("MATH_EQUATION_INVALID", "defined arithmetic expressions",
                                 f'{equality["lhs"]} = {equality["rhs"]}', equality["text"])
                except (ValueError, SyntaxError, ArithmeticError, TypeError):
                    return _fail("MATH_EQUATION_INVALID", "valid arithmetic expressions",
                                 f'{equality["lhs"]} = {equality["rhs"]}', equality["text"])
                continue
            m_op = re.match(r"^(.*\S)\s*[+\-×÷*/]$", equality["rhs"])
            if m_op:
                tail = text[equality["end"]:]
                if _has_valid_socratic_tail(tail) or _has_valid_verbal_math_tail(tail):
                    try:
                        evaluate(m_op.group(1), {})
                    except ZeroDivisionError:
                        return _fail("MATH_EQUATION_INVALID", "defined arithmetic expressions",
                                     f'{equality["lhs"]} = {equality["rhs"]}', equality["text"])
                    except (ValueError, SyntaxError, ArithmeticError, TypeError):
                        return _fail("MATH_EQUATION_INVALID", "valid arithmetic expressions",
                                     f'{equality["lhs"]} = {equality["rhs"]}', equality["text"])
                    continue
            try:
                target = evaluate(equality["rhs"], {})
            except ZeroDivisionError:
                return _fail("MATH_EQUATION_INVALID", "defined arithmetic expressions",
                             f'{equality["lhs"]} = {equality["rhs"]}', equality["text"])
            except (ValueError, SyntaxError, ArithmeticError, TypeError):
                return _fail("MATH_EQUATION_INVALID", "valid arithmetic expressions",
                             f'{equality["lhs"]} = {equality["rhs"]}', equality["text"])
            remainder = re.match(r"\s*(?:[^\d。；，]{0,8})?(?:\.{2,}|…+|余)\s*(\d+)",
                                 text[equality["end"]:])
            if remainder and "÷" in equality["lhs"]:
                pieces = equality["lhs"].split("÷")
                if len(pieces) == 2:
                    try:
                        dividend, divisor = _number(pieces[0]), _number(pieces[1])
                        if divisor > 0 and dividend == divisor * target + _number(remainder.group(1)) and 0 <= _number(remainder.group(1)) < divisor:
                            continue
                    except (ValueError, ZeroDivisionError): pass
            if actual != target:
                return _fail("MATH_EQUATION_INVALID", str(target), str(actual), equality["text"])
        for match in re.finditer(r"(?:答案|结果|所以|就是|等于)\s*(?:为|就是|是)?\s*([红黄蓝绿黑白紫橙](?:色)?)", text):
            actual_color = match.group(1)
            if re.search(r"[红黄蓝绿黑白紫橙]", expected) and actual_color[0] != expected[0]:
                return _fail("MATH_ANSWER_MISMATCH", expected, actual_color, match.group())
        if expected_number is not None:
            for match in _ANSWER_NUMBER.finditer(text):
                try:
                    actual_number = _number(match.group("num"))
                except (ValueError, ZeroDivisionError):
                    return _fail("MATH_ANSWER_MISMATCH", str(expected_number), match.group("num"), match.group())
                unit = match.group("unit")
                unit_dims = U.dimension_set(unit) if unit else None
                expected_dims = U.dimension_set(expected_unit)
                if unit_dims and expected_dims and unit_dims & expected_dims:
                    same = U.same_quantity(actual_number, unit, expected_number, expected_unit)
                else:
                    same = actual_number == expected_number
                if not same:
                    kw_clean = re.sub(r"\s+", "", match.group("kw"))
                    if kw_clean in ("一共", "总共", "所以") and actual_number in verified_numbers and expected_in_texts:
                        continue
                    return _fail("MATH_ANSWER_MISMATCH", str(expected_number), str(actual_number), match.group())

    bindings = scene.get("dataBindings", {}) if isinstance(scene, dict) else {}
    if not isinstance(bindings, dict): return _fail("INVALID_DATA_BINDING")
    try:
        for ref in bindings.values():
            if not isinstance(ref, str) or not _BINDING.fullmatch(ref): raise ValueError("invalid binding")
            _resolved(ref, entities)
    except ValueError:
        return _fail("INVALID_DATA_BINDING")

    for node in _walk(scene):
        failure = _check_parts(node)
        if failure: return failure
        if all(k in node for k in ("sourcePoint", "reflectedPoint", "axis")):
            p, q, axis = node["sourcePoint"], node["reflectedPoint"], node["axis"]
            try:
                px, py = map(_number, (p["x"], p["y"]))
                qx, qy = map(_number, (q["x"], q["y"]))
                direction, coordinate = axis["orientation"], _number(axis["value"])
                valid = (py == qy and px + qx == 2 * coordinate) if direction == "vertical" else (px == qx and py + qy == 2 * coordinate) if direction == "horizontal" else False
            except Exception: valid = False  # noqa: BLE001
            if not valid: return _fail("MIRROR_REFLECTION_INVALID", "axis reflection", q)
        failure = _check_unit_operands(node)
        if failure: return failure
        if node.get("domain") not in ("temperature", "number_line", "signed"):
            for key in ("quantity", "count", "total", "length", "duration", "time"):
                if key in node:
                    try:
                        value = _number(_resolved(node[key], entities))
                        if value < 0: return _fail("NEGATIVE_DOMAIN_VIOLATION", ">=0", str(value), key)
                    except (ValueError, TypeError, ZeroDivisionError): pass
        for key in ("count", "quantity", "total"):
            if key in node and isinstance(node[key], str) and node[key].startswith("$sol."):
                try: _resolved(node[key], entities)
                except ValueError: return _fail("INVALID_DATA_BINDING")

    failure = _check_counts(scene, artifact, entities, bindings, solution)
    if failure: return failure
    return {"gateId": "G2", "status": "PASS", "errorCode": None, "validatorVersion": "1.0.0"}


def check_math_consistency(solution: Any, artifact: Any) -> Dict[str, Any]:
    """G2 全程 fail-closed：任何内部异常（含 ZeroDivisionError、RecursionError）都返回 REJECT。"""
    try:
        return _check(solution, artifact)
    except Exception as exc:  # noqa: BLE001
        return _fail("G2_INTERNAL_ERROR", evidence=type(exc).__name__)


check_g2 = check_math_consistency
