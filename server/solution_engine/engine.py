from __future__ import annotations

import hashlib
import json
from fractions import Fraction
from typing import Any, Dict, Optional

from .formalizer import formalize
from .rational_solver import solve_ir
from .types import Caller
from .units import same_quantity


def _plain(value: Any) -> int | str:
    if isinstance(value, Fraction):
        return int(value) if value.denominator == 1 else str(value)
    return str(value)


def _warmup(ir: Any, display: str) -> Dict[str, Any]:
    ir = ir if isinstance(ir, dict) else {}
    known = ir.get("knownConditions", [])
    if not isinstance(known, list): known = []
    cleaned = [str(item) for item in known if display not in str(item)]
    question = str(ir.get("coreQuestion") or "根据已知条件求出题目所问的量")
    if display in question: question = "根据已知条件求出题目所问的量"
    answer_spec = ir.get("answer")
    answer_unit = answer_spec.get("unit", "") if isinstance(answer_spec, dict) else ""
    unit = str(ir.get("unitReminder") or answer_unit or "")
    if display in unit: unit = ""
    return {"knownConditions": cleaned, "coreQuestion": question, "unitReminder": unit}


def _result(status: str, answer: Any = "", unit: str = "", ir: Any = None,
            entities: Optional[Dict[str, Any]] = None, invariants: Optional[list] = None,
            display_text: Optional[str] = None) -> Dict[str, Any]:
    ir = ir if isinstance(ir, dict) else {}
    display = display_text if display_text is not None else (
        (str(answer) + (" " + unit if unit and isinstance(answer, Fraction) else "")) if answer != "" else "待核验"
    )
    final = {"value": _plain(answer), "displayText": display, "unit": unit}
    if isinstance(answer, Fraction): final["exactFraction"] = str(answer)
    steps = [{"explanation": "独立形式化与逆向代入核验", "expression": str(item.get("lhs", "")) + " = " + str(item.get("rhs", "")), "result": "成立" if status == "verified" else "未核验"}
             for item in (ir.get("equations") if isinstance(ir.get("equations"), list) else []) if isinstance(item, dict)]
    if not steps: steps = [{"explanation": "条件核验", "expression": "独立双路结果", "result": status}]
    result = {"status": status, "finalAnswer": final, "steps": steps,
              "entities": {k: _plain(v) for k, v in (entities or {}).items()},
              "invariants": invariants or [], "stage0Warmup": _warmup(ir, display),
              "tolerance": 0, "solverMeta": {"solverId": "dual-rational", "version": "1.0.0"}}
    payload = json.dumps(result, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    result["solutionHash"] = hashlib.sha256(payload.encode()).hexdigest()
    return result


def _core_entity_keys(ir: Any, solved: Dict[str, Any]) -> set[str]:
    explicit = solved.get("answer_entities", [])
    if explicit:
        return set(explicit)
    variables = {item.get("name") for item in ir.get("variables", []) if isinstance(item, dict)}
    return set(solved.get("entities", {})) & variables


def _nonnegative_numeric_environment(solved: Dict[str, Any]) -> Dict[str, Fraction]:
    """Expose verified numeric constants/bindings without leaking negative or non-finite values."""
    values = {}
    for key, value in solved.get("environment", {}).items():
        if isinstance(value, Fraction) and value >= 0:
            values[key] = value
    return values


def _uncertain(ir: Any = None) -> Dict[str, Any]:
    """fail-closed 出口：任何畸形 IR 都不能让预热/步骤构造再抛异常。"""
    try:
        return _result("uncertain", ir=ir)
    except Exception:
        return _result("uncertain")


def solve_problem(problem: str, llm_caller: Optional[Caller] = None) -> Dict[str, Any]:
    """Only independently closed, agreeing paths may issue a verified result."""
    first_ir: Any = None
    try:
        first_ir = formalize(problem, "A", llm_caller)
        second_ir = formalize(problem, "B", llm_caller)
        first = solve_ir(first_ir)
        second = solve_ir(second_ir)
        # 答案按同源标准量纲换算表折算后比较；“unit_scale 字段写 1”不构成等价证明
        if not same_quantity(first["answer"], first["unit"], second["answer"], second["unit"]):
            return _uncertain(first_ir)
        # Entity names are model-authored intermediate labels, not mathematical
        # identifiers: two paths may both call different intermediate quantities
        # "remaining".  Independent equation/invariant closure plus answer
        # agreement is authoritative; Path A owns any colliding entity key.
        # Core asked-for entities are the exception: a same-name conflict there
        # means the two paths disagree about a requested quantity.
        first_core = _core_entity_keys(first_ir, first)
        second_core = _core_entity_keys(second_ir, second)
        for key in first_core & second_core:
            if first["entities"].get(key) != second["entities"].get(key):
                return _uncertain(first_ir)
        merged_entities = {**second["entities"], **first["entities"]}
        for key, value in _nonnegative_numeric_environment(first).items():
            merged_entities.setdefault(key, value)
        labels = first.get("answer_labels", {})
        asked = first.get("answer_entities", [])
        display_text = None
        if asked:
            display_text = "，".join(
                f"{labels.get(key, '')}{_plain(first['entities'][key])}"
                + (f" {first['unit']}" if first['unit'] else "")
                for key in asked
            )
        return _result("verified", first["answer"], first["unit"], first_ir,
                       merged_entities, first["invariants"], display_text)
    except Exception:  # noqa: BLE001 - 含 AttributeError/RecursionError/MemoryError，一律 fail-closed
        return _uncertain(first_ir)
