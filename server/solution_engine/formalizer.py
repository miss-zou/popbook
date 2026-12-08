from __future__ import annotations

import json
import os
from typing import Any

from server.model_gateway import ModelGateway
from .rational_solver import solve_ir
from .types import Caller, MathFormalIR


_JSON_CONTRACT = """严格输出 JSON MathFormalIR（禁止题型模板、禁止猜测未明示条件），字段契约：
- variables：仅声明需要解方程求出的未知数数组，元素为 {"name": "x", "integer": true, "min_value": 0, "max_value": null, "unit_scale": 1}（unit_scale 必须是正数换算倍率如 1，绝不能填单位名称字符串；若无需解方程可直接分步算术或序列求值，则设 "variables": [] 且 "equations": []，全部写在 let_bindings）。
- let_bindings：{"step_name": "算术或函数表达式"}，键名不得与 variables 重名；允许运算仅限 + - * / // %、Fraction(a,b)、mod(a,b)、seq_at(["项1","项2",...], 1基序号)、abs(x)、min(...)、max(...)、gcd(a,b)、lcm(a,b)、union_count(a,b,overlap)；其中 seq_at 会自动按列表长度循环取模，直接传入大于等于 1 的 1 基总序号即可（严禁传入 0）；禁止使用 ?: 三目运算符或 if/else；字符串字面量必须加双引号（严禁把待求未知量在 let_bindings 中硬编码为猜测数值如 15.0；所有待求衍生量必须写成引用已知量的算术表达式字符串如 "total_cookies / num_plates"，或声明在 variables + equations 中求解）。
- equations：[{"lhs": "左线性式", "rhs": "右线性式"}]。
- invariants：非空字符串数组，每项必须是布尔比较式（仅用 ==、>=、<=，如 "a + b == total"，禁止单等号 =）。至少一条必须是非平凡的逆向验算：一侧引用已声明的 variables 或 let_bindings 名称、另一侧为不同结构的核验值/分解式（如 "yuan_in_fen == 111"），且左右两端结构不同、不能化简为恒等式。严禁写 "x == x"、"ans == ans"、"x + 1 == 1 + x" 之类自反恒等式，严禁写 "1 == 1"、"10 == 6 + 4"、"1 + Fraction(1,10) == Fraction(11,10)" 之类不含任何变量/绑定名的纯常数恒等式；这些会被判为空转并导致整题 uncertain。
- answer：必须为 {"expression": "结果变量或表达式", "unit": "单位字符串", "unit_scale": 1}（键名必须是 "expression"）。
- entity_bindings：{"snake_case_name": "变量或表达式"}；knownConditions：非空字符串数组；coreQuestion：非空字符串；条件缺失或歧义时填写 "ambiguity": "原因"。
- answer.unit 必须写标准单位名（如 米/厘米/m/cm、克/千克、秒/分钟、元/角/分、个/人），系统按标准换算表把两路答案折算到基准单位后比较；unit_scale 不能用来声称两个不同量级的单位相等。
- 问“几分之几/几倍”时 answer.unit 统一填空字符串 ""；问“再过几年/多少年”时 answer.unit 统一填 "年"。
- 凡题目涉及数量、算式、小数、分数或单位换算（含问“X是什么意思 / 表示什么意思 / 做一做说一说 / 填一填”，如 `1.11元是什么意思？1.11米呢？` 或 `2×7表示什么？`），严禁把自由中文解释长句作为 answer.expression！必须将第一个所问核心量的精确数值作为 answer.expression 并配 units.py 标准单位（例如 `1.11元是什么意思？1.11米呢？` 可令 `yuan_in_fen = 1 * 100 + 1 * 10 + 1` 配 `"unit": "分"`，或 `yuan_val = 1 + Fraction(1, 10) + Fraction(1, 100)` 配 `"unit": "元"`，二者经标准换算表自动等价；`2×7表示什么？` 令 `total = 2 * 7` 配 `"unit": ""`），同时把各分解分量（如 `yuan_part`、`jiao_part`、`fen_part`、`meter_cm` 等）作为数值写入 let_bindings 与 entity_bindings；此类意义解释题 `answer_entities` 留空 `[]`（仅并列求“各有多少”双未知数时才填 `answer_entities`）。
- 仅当答案确为纯类别词（如颜色 `"红"`、方向、比较符号 `"<"`/`">"`/`"="`）且无可折算数值时，answer.expression 才使用加双引号的简短类别词。
- 问“各有多少”且有双未知数时，两个待求量都必须放入 entity_bindings，answer.expression 统一取问句第一个待求量；answer_entities 必须列出全部待求实体键，answer_labels 必须为对象 {"实体键": "中文名"}（单问句可省略 answer_entities 与 answer_labels）；已知常量与可求值的 let_bindings 数值也应写入 entity_bindings，供下游 $sol.entities.<key> 绑定。
- 若题目并列询问两个算式得数（如同时问 A-B 和 C-D 分别表示什么并算出得数），请将两个算式结果均写入 let_bindings 与 entity_bindings，answer.expression 取第一个算式结果，answer_entities 依次列出两个结果键名，不要仅因并列双算式填写 ambiguity。
- 周期/序列直接作为 seq_at 的第一个参数，或先绑定为 JSON 数组字符串；禁止使用 len()，entity_bindings 的值禁止列表/元组。
- 中文文本、颜色等字符串字面量必须加双引号，禁止把中文裸写为表达式标识符；entity_bindings 不得与同名变量/绑定的已求值结果冲突。"""

PROMPT_A = (
    "从代数关系与未知量约束视角独立审题并形式化为 JSON MathFormalIR。"
    "先识别可独立确定的中间量与待求未知数，再建立等价方程与逆向闭合不变量。\n"
    + _JSON_CONTRACT
)
PROMPT_B = (
    "从量纲守恒、逐步算术与离散结构视角独立审题并形式化为 JSON MathFormalIR。"
    "先核对每个量的单位倍率与取值域，优先使用直接算术/序列绑定或线性关系建立可逆向验算的闭合描述。\n"
    + _JSON_CONTRACT
)


def unwrap_ir(value: Any) -> MathFormalIR:
    """解包模型偶发返回的单元素数组，确保得到 dict 形态的 MathFormalIR。"""
    if isinstance(value, list) and len(value) == 1 and isinstance(value[0], dict):
        value = value[0]
    if not isinstance(value, dict):
        raise ValueError("IR must be an object")
    return value


def is_repairable_ir_error(exc: Exception) -> bool:
    if isinstance(exc, ValueError) and str(exc) == "ambiguous problem":
        return False
    return isinstance(exc, (SyntaxError, ValueError, TypeError))


def build_ir_repair_prompt(prompt: str, problem: str, ir: dict, exc: Exception) -> str:
    var_names = [v.get("name") for v in ir.get("variables", []) if isinstance(v, dict) and v.get("name")]
    let_keys = list(ir.get("let_bindings", {}).keys()) if isinstance(ir.get("let_bindings"), dict) else []
    defined = var_names + let_keys
    return (
        f"{prompt}\n\n题目：{problem}\n"
        f"你刚才输出的 JSON MathFormalIR 存在格式/表达式报错：{type(exc).__name__}: {exc}\n"
        f"当前已声明变量与绑定名：{json.dumps(defined, ensure_ascii=False)}\n"
        f"原 JSON：{json.dumps(ir, ensure_ascii=False)}\n"
        "请只修正你自己的 JSON 格式、表达式或变量绑定错误并重新输出单个 JSON 对象"
        "（严禁三目运算符、严禁单等号、字符串加双引号；所有引用名必须在 variables 或 let_bindings 中先定义；"
        "entity_bindings 每个值必须求值为单个数字或非空字符串，不能是列表/元组；禁止 len()，周期序列直接传给 seq_at"
        "；若报 invariant closure failed，请对照报错中的变量当前取值逐条核对 invariants，严禁在 let_bindings 中硬编码待求量猜测数值，必须改为引用已知量的算术表达式字符串（如 \"total / count\"）或改用 variables + equations 线性方程求解）。"
    )


def default_llm_caller(path: str, prompt: str, problem: str) -> MathFormalIR:
    gateway = ModelGateway()
    full_prompt = f"{prompt}\n\n题目：{problem}"
    if path == "A":
        provider = "dashscope"
        model = os.environ.get("DASHSCOPE_MATH_MODEL", "qwen3.5-plus")
    elif path == "B":
        provider = "gemini"
        model = os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash")
    else:
        raise ValueError("unknown path")
    response = gateway.solve_math(
        full_prompt,
        provider=provider,
        model=model,
        json_output=True,
        timeout_sec=60.0,
    )
    ir = unwrap_ir(response.parsed_json)
    for _ in range(3):
        try:
            solve_ir(ir)
            break
        except Exception as exc:
            if not is_repairable_ir_error(exc):
                break
            retry = gateway.solve_math(
                build_ir_repair_prompt(prompt, problem, ir, exc),
                provider=provider,
                model=model,
                json_output=True,
                timeout_sec=60.0,
            )
            ir = unwrap_ir(retry.parsed_json)
    return ir


def formalize(problem: str, path: str, llm_caller: Caller | None = None) -> MathFormalIR:
    caller = llm_caller or default_llm_caller
    result = caller(path, PROMPT_A if path == "A" else PROMPT_B, problem)
    if not isinstance(result, dict):
        raise ValueError("IR must be an object")
    return result
