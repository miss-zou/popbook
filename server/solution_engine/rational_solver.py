from __future__ import annotations

import ast
import json
import math
import re
from fractions import Fraction
from typing import Any, Dict, List, Optional

from server.math_kernel import to_fraction


def _integer(value: Any) -> int:
    if not isinstance(value, Fraction) or value.denominator != 1:
        raise ValueError("integer required")
    return int(value)


_QUOTED_STR = re.compile(r'"[^"\\]*(?:\\.[^"\\]*)*"|\'[^\'\\]*(?:\\.[^\'\\]*)*\'')
_FULLWIDTH_TRANS = str.maketrans({
    "÷": "/", "×": "*", "−": "-", "＋": "+", "（": "(", "）": ")", "，": ",", "＝": "=",
    "０": "0", "１": "1", "２": "2", "３": "3", "４": "4",
    "５": "5", "６": "6", "７": "7", "８": "8", "９": "9",
})
_IMPLICIT_MUL_NAME = re.compile(r"\b(\d+(?:\.\d+)?)\s*(?![eE][+-]?\d)([A-Za-z_])")
_IMPLICIT_MUL_PAREN = re.compile(r"\b(\d+(?:\.\d+)?)\s*\(")


def _normalize_expression(expression: str) -> str:
    """规范化引号外的全角算符及常见隐式乘法（如 2x -> 2*x），避开科学计数法与字符串字面量。"""
    parts: list[str] = []
    last = 0
    for match in _QUOTED_STR.finditer(expression):
        outside = expression[last:match.start()].translate(_FULLWIDTH_TRANS)
        outside = _IMPLICIT_MUL_NAME.sub(r"\1*\2", outside)
        outside = _IMPLICIT_MUL_PAREN.sub(r"\1*(", outside)
        parts.append(outside)
        parts.append(match.group())
        last = match.end()
    tail = expression[last:].translate(_FULLWIDTH_TRANS)
    tail = _IMPLICIT_MUL_NAME.sub(r"\1*\2", tail)
    tail = _IMPLICIT_MUL_PAREN.sub(r"\1*(", tail)
    parts.append(tail)
    return "".join(parts)


def evaluate(expression: str, names: dict[str, Any]) -> Any:
    """Strict AST interpreter. No Python source execution or attribute access."""
    source = _normalize_expression(expression)
    if len(source) > 1000:
        raise ValueError("expression too long")
    tree = ast.parse(source, mode="eval")

    def visit(node: ast.AST) -> Any:
        if isinstance(node, ast.Expression):
            return visit(node.body)
        if isinstance(node, ast.Constant):
            if isinstance(node.value, bool) or not isinstance(node.value, (int, float, str)):
                raise ValueError("invalid literal")
            return to_fraction(node.value) if isinstance(node.value, (int, float)) else node.value
        if isinstance(node, ast.Name):
            if node.id not in names:
                raise ValueError(f"unknown name: {node.id}")
            return names[node.id]
        if isinstance(node, (ast.List, ast.Tuple)):
            if len(node.elts) > 1000:
                raise ValueError("sequence too long")
            return tuple(visit(item) for item in node.elts)
        if isinstance(node, ast.UnaryOp):
            value = visit(node.operand)
            if isinstance(node.op, ast.UAdd): return +value
            if isinstance(node.op, ast.USub): return -value
        if isinstance(node, ast.BinOp):
            left, right = visit(node.left), visit(node.right)
            if isinstance(node.op, ast.Add): return left + right
            if isinstance(node.op, ast.Sub): return left - right
            if isinstance(node.op, ast.Mult): return left * right
            if isinstance(node.op, ast.Div): return left / right
            if isinstance(node.op, ast.FloorDiv): return Fraction(left // right)
            if isinstance(node.op, ast.Mod): return left % right
        if isinstance(node, ast.Compare) and len(node.ops) == 1:
            left, right = visit(node.left), visit(node.comparators[0])
            op = node.ops[0]
            if isinstance(op, ast.Eq): return left == right
            if isinstance(op, ast.NotEq): return left != right
            if isinstance(op, ast.Lt): return left < right
            if isinstance(op, ast.LtE): return left <= right
            if isinstance(op, ast.Gt): return left > right
            if isinstance(op, ast.GtE): return left >= right
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and not node.keywords:
            args = [visit(arg) for arg in node.args]
            name = node.func.id
            if name == "Fraction" and len(args) in (1, 2):
                return to_fraction(args[0]) if len(args) == 1 else to_fraction(args[0]) / to_fraction(args[1])
            if name == "abs" and len(args) == 1: return abs(args[0])
            if name == "min" and args: return min(args)
            if name == "max" and args: return max(args)
            if name == "mod" and len(args) == 2: return args[0] % args[1]
            if name == "divmod" and len(args) == 2: return tuple(Fraction(x) for x in divmod(_integer(args[0]), _integer(args[1])))
            if name == "gcd" and len(args) == 2: return Fraction(math.gcd(*map(_integer, args)))
            if name == "lcm" and len(args) == 2:
                a, b = map(_integer, args)
                return Fraction(abs(a * b) // math.gcd(a, b))
            if name == "seq_at" and len(args) == 2:
                seq, index = args
                if not isinstance(seq, tuple) or not seq or _integer(index) < 1: raise ValueError("invalid sequence")
                return seq[(_integer(index) - 1) % len(seq)]
            if name == "union_count" and len(args) == 3:
                return args[0] + args[1] - args[2]
        if isinstance(node, ast.Subscript):
            seq = visit(node.value)
            if not isinstance(seq, tuple): raise ValueError("invalid subscript")
            return seq[_integer(visit(node.slice))]
        raise ValueError("unsupported expression")
    return visit(tree)


def _affine(
    expression: str,
    known: dict[str, Any],
    variables: set[str],
    bindings: dict[str, str] | None = None,
    visiting: frozenset[str] = frozenset(),
) -> tuple[dict[str, Fraction], Fraction]:
    bindings = bindings or {}
    tree = ast.parse(_normalize_expression(expression), mode="eval")

    def walk(node: ast.AST) -> tuple[dict[str, Fraction], Fraction]:
        if isinstance(node, ast.Expression): return walk(node.body)
        if isinstance(node, ast.Name):
            if node.id in variables: return {node.id: Fraction(1)}, Fraction(0)
            if node.id in known: return {}, to_fraction(known[node.id])
            if node.id in bindings:
                if node.id in visiting:
                    raise ValueError("cyclic binding")
                if len(visiting) >= 16:
                    raise ValueError("binding depth exceeded")
                return _affine(bindings[node.id], known, variables, bindings,
                               visiting | {node.id})
            raise ValueError(f"unknown name: {node.id}")
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
            return {}, to_fraction(node.value)
        if isinstance(node, ast.UnaryOp):
            c, k = walk(node.operand)
            if isinstance(node.op, ast.UAdd): return c, k
            if isinstance(node.op, ast.USub): return {n: -v for n, v in c.items()}, -k
        if isinstance(node, ast.BinOp):
            a, x = walk(node.left); b, y = walk(node.right)
            if isinstance(node.op, (ast.Add, ast.Sub)):
                sign = 1 if isinstance(node.op, ast.Add) else -1
                return {n: a.get(n, 0) + sign * b.get(n, 0) for n in a.keys() | b.keys()}, x + sign * y
            if isinstance(node.op, ast.Mult):
                if a and b: raise ValueError("nonlinear")
                return ({n: v * y for n, v in a.items()}, x * y) if a else ({n: v * x for n, v in b.items()}, x * y)
            if isinstance(node.op, ast.Div):
                if b or y == 0: raise ValueError("nonlinear denominator")
                return {n: v / y for n, v in a.items()}, x / y
            if isinstance(node.op, ast.FloorDiv):
                if a or b or y == 0: raise ValueError("not an affine expression")
                return {}, Fraction(x // y)
            if isinstance(node.op, ast.Mod):
                if a or b or y == 0: raise ValueError("not an affine expression")
                return {}, x % y
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and not node.keywords:
            name = node.func.id
            if name in ("Fraction", "abs", "min", "max", "mod", "gcd", "lcm", "union_count"):
                walked = [walk(arg) for arg in node.args]
                if any(c for c, _ in walked):
                    raise ValueError("not an affine expression")
                vals = [k for _, k in walked]
                if name == "Fraction" and len(vals) in (1, 2):
                    if len(vals) == 2 and vals[1] == 0:
                        raise ValueError("not an affine expression")
                    return {}, to_fraction(vals[0]) if len(vals) == 1 else to_fraction(vals[0]) / to_fraction(vals[1])
                if name == "abs" and len(vals) == 1:
                    return {}, abs(vals[0])
                if name == "min" and vals:
                    return {}, min(vals)
                if name == "max" and vals:
                    return {}, max(vals)
                if name == "mod" and len(vals) == 2 and vals[1] != 0:
                    return {}, vals[0] % vals[1]
                if name == "gcd" and len(vals) == 2:
                    try:
                        return {}, Fraction(math.gcd(*map(_integer, vals)))
                    except ValueError:
                        raise ValueError("not an affine expression") from None
                if name == "lcm" and len(vals) == 2:
                    try:
                        ia, ib = map(_integer, vals)
                    except ValueError:
                        raise ValueError("not an affine expression") from None
                    g = math.gcd(ia, ib)
                    if g == 0:
                        raise ValueError("not an affine expression")
                    return {}, Fraction(abs(ia * ib) // g)
                if name == "union_count" and len(vals) == 3:
                    return {}, vals[0] + vals[1] - vals[2]
        raise ValueError("not an affine expression")
    return walk(tree)


def _gauss(rows: list[list[Fraction]], size: int) -> list[Fraction]:
    rank = 0
    for col in range(size):
        pivot = next((i for i in range(rank, len(rows)) if rows[i][col]), None)
        if pivot is None: continue
        rows[rank], rows[pivot] = rows[pivot], rows[rank]
        divisor = rows[rank][col]
        rows[rank] = [v / divisor for v in rows[rank]]
        for i in range(len(rows)):
            if i != rank and rows[i][col]:
                factor = rows[i][col]
                rows[i] = [a - factor * b for a, b in zip(rows[i], rows[rank])]
        rank += 1
    if any(not any(row[:size]) and row[size] for row in rows): raise ValueError("no solution")
    if rank != size: raise ValueError("underdetermined")
    return [next(row[size] for row in rows if row[col] == 1 and all(row[j] == 0 for j in range(size) if j != col)) for col in range(size)]


def _referenced_names(expression: str) -> set[str]:
    source = _normalize_expression(expression)
    tree = ast.parse(source, mode="eval")
    call_funcs = {
        node.func for node in ast.walk(tree)
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Name)
    }
    return {
        node.id for node in ast.walk(tree)
        if isinstance(node, ast.Name) and node not in call_funcs
    }


def _referenced_names_with_bindings(
    expression: str, bindings: dict[str, str], visiting: frozenset[str] = frozenset()
) -> set[str]:
    names = _referenced_names(expression)
    expanded: set[str] = set()
    for name in names:
        expanded.add(name)
        if name in bindings and name not in visiting:
            if len(visiting) >= 16:
                raise ValueError("binding depth exceeded")
            expanded |= _referenced_names_with_bindings(bindings[name], bindings, visiting | {name})
    return expanded


def _eval_topological(keys: list[str], bindings: dict[str, str], refs: dict[str, set[str]], env: dict[str, Any]) -> None:
    remaining = list(keys)
    while remaining:
        progressed = False
        pending = set(remaining)
        next_remaining: list[str] = []
        for key in remaining:
            if not (refs[key] & pending):
                env[key] = evaluate(bindings[key], env)
                pending.discard(key)
                progressed = True
            else:
                next_remaining.append(key)
        remaining = next_remaining
        if not progressed:
            # Evaluate the first remaining entry to surface unknown name or fail on cyclic dependency
            first = remaining[0]
            env[first] = evaluate(bindings[first], env)
            raise ValueError("cyclic binding")


_NAME = re.compile(r"[A-Za-z_][A-Za-z_0-9]*")
_FORBIDDEN_KEYS = {"__proto__", "constructor", "prototype"}


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float, Fraction)) and not isinstance(value, bool) and value == value \
        and value not in (float("inf"), float("-inf"))


def _expr_text(value: Any, what: str) -> str:
    """表达式字段只接受非空字符串或有限数值；其余类型一律视为畸形 IR。"""
    if isinstance(value, str):
        if not value.strip():
            raise ValueError(what + " is empty")
        stripped = value.strip()
        # Variable/binding identifiers are ASCII by contract. Any unquoted CJK
        # outside string literals (including mixed numeric+CJK like "1元1角1分")
        # is therefore an unquoted string literal, not a valid math expression;
        # normalize it deterministically while preserving valid expressions like
        # seq_at(["红", "黄"], 5) and already-quoted literals.
        outside_quotes = _QUOTED_STR.sub("", stripped)
        if re.search(r"[\u4e00-\u9fff]", outside_quotes):
            return json.dumps(stripped, ensure_ascii=False)
        return value
    if _is_number(value):
        return str(value)
    raise ValueError(what + " has invalid type")


def _optional_number(value: Any, what: str) -> Optional[Fraction]:
    if value is None:
        return None
    if not _is_number(value):
        raise ValueError(what + " must be a finite number")
    return to_fraction(value)


def _validate_variables(raw: Any) -> list:
    if not isinstance(raw, list) or len(raw) > 32:
        raise ValueError("invalid variables")
    result = []
    for item in raw:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str) or not _NAME.fullmatch(item["name"]):
            raise ValueError("invalid variable")
        for flag in ("integer", "signed"):
            if flag in item and not isinstance(item[flag], bool):
                raise ValueError("variable flag must be boolean")
        for key in ("min_value", "max_value"):
            _optional_number(item.get(key), key)
        scale = _optional_number(item.get("unit_scale"), "unit_scale")
        if scale is not None and scale <= 0:
            raise ValueError("invalid unit scale")
        result.append(item)
    return result


def _validate_bindings(raw: Any) -> Dict[str, str]:
    if isinstance(raw, list):
        converted: Dict[str, Any] = {}
        for item in raw:
            if not isinstance(item, dict) or not isinstance(item.get("name"), str) or "expression" not in item:
                raise ValueError("invalid let binding")
            if item["name"] in converted:
                raise ValueError("duplicate let binding")
            converted[item["name"]] = item["expression"]
        raw = converted
    if not isinstance(raw, dict) or len(raw) > 128:
        raise ValueError("invalid let_bindings")
    result: Dict[str, str] = {}
    for name, expr in raw.items():
        if not isinstance(name, str) or not _NAME.fullmatch(name):
            raise ValueError("invalid binding name")
        result[name] = _expr_text(expr, "let binding")
    return result


def _validate_equations(raw: Any) -> list:
    if not isinstance(raw, list) or len(raw) > 64:
        raise ValueError("invalid equations")
    result = []
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("invalid equation")
        result.append({"lhs": _expr_text(item.get("lhs"), "lhs"), "rhs": _expr_text(item.get("rhs"), "rhs")})
    return result


def _validate_invariants(raw: Any) -> list:
    if not isinstance(raw, list) or not raw or len(raw) > 64:
        raise ValueError("invariants must be a non-empty list")
    result = []
    for item in raw:
        if not isinstance(item, str) or not item.strip():
            raise ValueError("invariant must be a non-empty string")
        result.append(item)
    return result


def _validate_answer(raw: Any) -> dict:
    if not isinstance(raw, dict):
        raise ValueError("answer must be an object")
    expression = _expr_text(raw.get("expression"), "answer expression")
    unit = raw.get("unit", "")
    if unit is None:
        unit = ""
    if not isinstance(unit, str):
        raise ValueError("answer unit must be a string")
    scale = _optional_number(raw.get("unit_scale"), "answer unit_scale")
    if scale is not None and scale <= 0:
        raise ValueError("invalid answer scale")
    return {"expression": expression, "unit": unit.strip(), "unit_scale": scale, "signed": bool(raw.get("signed"))}


def _validate_entity_bindings(raw: Any) -> Dict[str, str]:
    if raw is None:
        return {}
    if not isinstance(raw, dict) or len(raw) > 128:
        raise ValueError("invalid entity_bindings")
    result: Dict[str, str] = {}
    for key, expr in raw.items():
        if not isinstance(key, str) or not _NAME.fullmatch(key) or key in _FORBIDDEN_KEYS:
            raise ValueError("invalid entity name")
        result[key] = _expr_text(expr, "entity expression")
    return result


def _canon(node: ast.AST) -> Any:
    """语法归一化：常量按数值、加/乘按交换律排序，用于识别自反恒等式。"""
    if isinstance(node, ast.Expression):
        return _canon(node.body)
    if isinstance(node, ast.Constant):
        if isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
            return ("c", str(to_fraction(node.value)))
        return ("c", repr(node.value))
    if isinstance(node, ast.Name):
        return ("n", node.id)
    if isinstance(node, ast.UnaryOp):
        if isinstance(node.op, ast.UAdd):
            return _canon(node.operand)
        return ("u", type(node.op).__name__, _canon(node.operand))
    if isinstance(node, ast.BinOp):
        left, right = _canon(node.left), _canon(node.right)
        if isinstance(node.op, (ast.Add, ast.Mult)):
            left, right = sorted((left, right), key=repr)
        return ("b", type(node.op).__name__, left, right)
    if isinstance(node, (ast.List, ast.Tuple)):
        return ("s",) + tuple(_canon(item) for item in node.elts)
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
        return ("f", node.func.id) + tuple(_canon(arg) for arg in node.args)
    if isinstance(node, ast.Subscript):
        return ("i", _canon(node.value), _canon(node.slice))
    return ("?", ast.dump(node))


def _is_meaningful_invariant(item: str, anchors: set, bindings: dict[str, str]) -> bool:
    """非平凡不变量：引用未知变量/步骤绑定，且两端既不是同一式子也不是同一线性式。"""
    source = _normalize_expression(item)
    tree = ast.parse(source, mode="eval")
    body = tree.body
    if not isinstance(body, ast.Compare) or len(body.ops) != 1:
        raise ValueError("invariant must be a single comparison")
    if not isinstance(body.ops[0], (ast.Eq, ast.GtE, ast.LtE, ast.Gt, ast.Lt, ast.NotEq)):
        raise ValueError("unsupported invariant operator")
    names = _referenced_names(item)
    if not (names & anchors):
        return False
    left, right = body.left, body.comparators[0]
    if _canon(left) == _canon(right):
        return False
    try:
        lc, lk = _affine(ast.unparse(left), {}, names, bindings)
        rc, rk = _affine(ast.unparse(right), {}, names, bindings)
        diff = {n: lc.get(n, 0) - rc.get(n, 0) for n in names}
        if not any(diff.values()):
            return False  # 化简后与任何未知量无关（如 x+1 == 1+x），空转
    except (ValueError, TypeError, ZeroDivisionError, SyntaxError):
        pass
    return True


def _linearize_equation(
    equation: Dict[str, str], known: Dict[str, Any], variable_names: list[str],
    bindings: Dict[str, str],
) -> tuple[list[Fraction], str | None]:
    variables = set(variable_names)
    """Build one affine row, cross-multiplying a single unknown-denominator fraction.

    Only ``(A) / (B) == C`` is accepted.  The caller must still evaluate the
    original denominator after solving, because cross multiplication alone can
    admit an extraneous ``B == 0`` root.
    """
    lhs_tree = ast.parse(_normalize_expression(equation["lhs"]), mode="eval")
    lhs = lhs_tree.body
    denominator: str | None = None
    lhs_expr, rhs_expr = equation["lhs"], equation["rhs"]
    if isinstance(lhs, ast.BinOp) and isinstance(lhs.op, ast.Div):
        denominator_expr = ast.unparse(lhs.right)
        if _referenced_names_with_bindings(denominator_expr, bindings) & variables:
            denominator = denominator_expr
            lhs_expr = ast.unparse(lhs.left)
            rhs_expr = f"({rhs_expr}) * ({denominator_expr})"
    left, lc = _affine(lhs_expr, known, variables, bindings)
    right, rc = _affine(rhs_expr, known, variables, bindings)
    return [left.get(n, 0) - right.get(n, 0) for n in variable_names] + [rc - lc], denominator


def solve_ir(ir: Any) -> Dict[str, Any]:
    if not isinstance(ir, dict):
        raise ValueError("IR must be an object")
    if ir.get("ambiguity") or ir.get("ambiguities"):
        raise ValueError("ambiguous problem")
    known_conditions = ir.get("knownConditions")
    core_question = ir.get("coreQuestion")
    if not isinstance(known_conditions, list) or not known_conditions or not isinstance(core_question, str) or not core_question.strip():
        raise ValueError("missing problem conditions")
    variables = _validate_variables(ir.get("variables", []))
    names = [v["name"] for v in variables]
    var_set = set(names)
    if len(var_set) != len(names):
        raise ValueError("invalid variable names")
    env: Dict[str, Any] = {}
    bindings = _validate_bindings(ir.get("let_bindings", {}))
    refs: Dict[str, set] = {}
    for name, expr_str in bindings.items():
        if name in var_set:
            raise ValueError("invalid binding")
        refs[name] = _referenced_names(expr_str)
    post_set = {k for k in bindings if refs[k] & var_set}
    changed = True
    while changed:
        changed = False
        for k in bindings:
            if k not in post_set and (refs[k] & post_set):
                post_set.add(k)
                changed = True
    pre_keys = [k for k in bindings if k not in post_set]
    post_keys = [k for k in bindings if k in post_set]
    _eval_topological(pre_keys, bindings, refs, env)
    equations = _validate_equations(ir.get("equations", []))
    if not equations and names: raise ValueError("missing equations")
    if not equations and not bindings: raise ValueError("missing mathematical relation")
    rows: List[List[Fraction]] = []
    original_denominators: List[str] = []
    for equation in equations:
        row, denominator = _linearize_equation(equation, env, names, bindings)
        rows.append(row)
        if denominator is not None:
            original_denominators.append(denominator)
    if names: env.update(zip(names, _gauss(rows, len(names))))
    _eval_topological(post_keys, bindings, refs, env)
    for denominator in original_denominators:
        if evaluate(denominator, env) == 0:
            raise ValueError("zero denominator in original rational equation")
    for equation in equations:
        if evaluate(equation["lhs"], env) != evaluate(equation["rhs"], env): raise ValueError("substitution failed")
    for variable in variables:
        value = env[variable["name"]]
        if variable.get("integer") and (not isinstance(value, Fraction) or value.denominator != 1): raise ValueError("integer domain")
        if value < 0 and variable.get("min_value") is None and not variable.get("signed"):
            raise ValueError("negative domain")
        if variable.get("min_value") is not None and value < to_fraction(variable["min_value"]): raise ValueError("below domain")
        if variable.get("max_value") is not None and value > to_fraction(variable["max_value"]): raise ValueError("above domain")
    invariants = _validate_invariants(ir.get("invariants"))
    for item in invariants:
        if evaluate(item, env) is not True:
            preview = ", ".join(f"{k}={str(v)[:64]}" for k, v in list(env.items())[:12])
            raise ValueError(f"invariant closure failed: {item} is False under ({preview})")
    anchors = var_set | set(bindings)
    if not any(re.search(r"(?<![<>=!])==(?!=)", item)
               and _is_meaningful_invariant(item, anchors, bindings) for item in invariants):
        raise ValueError("invariants require a non-tautological equality check")
    answer_spec = _validate_answer(ir.get("answer"))
    answer = evaluate(answer_spec["expression"], env)
    if isinstance(answer, bool) or not (isinstance(answer, Fraction) or (isinstance(answer, str) and answer.strip())):
        raise ValueError("answer must be a number or non-empty text")
    if isinstance(answer, Fraction) and answer < 0 and not answer_spec["signed"]:
        raise ValueError("negative answer domain")
    scale = answer_spec["unit_scale"] if answer_spec["unit_scale"] is not None else Fraction(1)
    canonical = answer * scale if isinstance(answer, Fraction) else answer
    entities = {key: evaluate(expr, env) for key, expr in _validate_entity_bindings(ir.get("entity_bindings")).items()}
    for key, value in entities.items():
        if isinstance(value, bool) or not (isinstance(value, Fraction) or (isinstance(value, str) and value.strip())):
            raise ValueError(f"entity '{key}' must be a number or non-empty text (got {type(value).__name__})")
        if key in env and value != env[key]:
            raise ValueError(f"entity '{key}' conflicts with its solved binding")
    if any(isinstance(value, Fraction) and value < 0 for value in entities.values()) and ir.get("signed_entities") is not True:
        raise ValueError("negative entity domain")
    answer_entities = ir.get("answer_entities", [])
    if answer_entities is None:
        answer_entities = []
    if not isinstance(answer_entities, list) or len(answer_entities) > 16 or any(
        not isinstance(key, str) or key not in entities for key in answer_entities
    ):
        raise ValueError("invalid answer_entities")
    answer_labels = ir.get("answer_labels", {})
    if answer_labels is None:
        answer_labels = {}
    elif (isinstance(answer_labels, list) and len(answer_labels) == len(answer_entities)
          and all(isinstance(value, str) and value.strip() for value in answer_labels)):
        answer_labels = dict(zip(answer_entities, (value.strip() for value in answer_labels)))
    if not isinstance(answer_labels, dict) or any(
        not isinstance(key, str) or not isinstance(value, str) or not value.strip()
        for key, value in answer_labels.items()
    ):
        raise ValueError("invalid answer_labels")
    return {"answer": answer, "canonical": canonical, "unit": answer_spec["unit"],
            "entities": entities, "invariants": invariants, "environment": env,
            "answer_entities": answer_entities, "answer_labels": answer_labels}
