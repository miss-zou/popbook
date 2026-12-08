"""标准物理量纲换算表（求解器与 G2 核验器同源）。

每个单位映射到 (量纲, 相对该量纲基准单位的倍率)：
长度基准 mm、质量基准 g、时间基准 s、人民币基准 分、面积基准 cm2、体积基准 ml。
离散计数近义量词（个/人/名/颗/…）与空单位统一归入 count 量纲，倍率 1。
"""
from __future__ import annotations

import re
import unicodedata
from fractions import Fraction
from typing import Any, Dict, List, Optional, Tuple

Candidate = Tuple[str, Fraction]

_RAW: Dict[str, Tuple[Tuple[str, int], ...]] = {}


def _add(dimension: str, group: Dict[Tuple[str, ...], int]) -> None:
    for names, factor in group.items():
        for name in names:
            _RAW[name] = _RAW.get(name, ()) + ((dimension, factor),)


_add("length", {("mm", "毫米"): 1, ("cm", "厘米", "公分"): 10, ("dm", "分米"): 100,
                ("m", "米", "公尺"): 1000, ("km", "千米", "公里"): 1000000})
_add("mass", {("g", "克"): 1, ("kg", "千克", "公斤"): 1000, ("t", "吨"): 1000000})
_add("time", {("s", "秒", "秒钟"): 1, ("min", "分钟", "分"): 60, ("h", "时", "小时", "钟头"): 3600})
_add("money", {("分", "fen"): 1, ("角", "jiao"): 10, ("元", "块", "yuan"): 100})
_add("area", {("cm2", "平方厘米"): 1, ("dm2", "平方分米"): 100, ("m2", "平方米"): 10000})
_add("volume", {("ml", "毫升", "cm3", "立方厘米"): 1, ("l", "升", "dm3", "立方分米"): 1000,
                ("m3", "立方米"): 1000000})
_add("count", {
    ("", "个", "人", "名", "颗", "只", "条", "本", "张", "位", "枚", "棵", "朵", "支", "片",
     "块", "盘", "袋", "盒", "箱", "瓶", "杯", "碗", "辆", "架", "艘", "根", "把", "份", "组",
     "行", "列", "排", "队", "页", "段", "节", "件", "套", "顶", "副", "粒", "盆", "头", "匹",
     "尾", "串", "束", "捆", "道", "题", "字", "词", "句", "双", "对", "间", "座", "栋", "格",
     "次", "轮", "步", "圈", "面", "边", "点"): 1
})
_add("age", {("年", "岁"): 1})

# 以字符串形式暴露的“标准换算表”，便于测试与文档引用
UNIT_TABLE: Dict[str, Tuple[Tuple[str, int], ...]] = dict(_RAW)


def normalize_unit(unit: Any) -> str:
    if unit is None:
        return ""
    if not isinstance(unit, str):
        raise ValueError("unit must be a string")
    text = unicodedata.normalize("NFKC", unit).strip().lower()
    text = text.replace("^", "").replace("²", "2").replace("³", "3").replace("·", "")
    text = re.sub(r"\s+", "", text)
    text = text.replace("㎡", "m2")
    return text


def candidates(unit: Any) -> Optional[List[Candidate]]:
    """返回单位可能的 (量纲, 倍率) 候选；未知单位返回 None。"""
    key = normalize_unit(unit)
    entry = _RAW.get(key)
    if entry is None:
        return None
    return [(dim, Fraction(factor)) for dim, factor in entry]


def is_known(unit: Any) -> bool:
    try:
        return candidates(unit) is not None
    except ValueError:
        return False


def to_base(value: Fraction, unit: Any) -> Optional[List[Tuple[str, Fraction]]]:
    cands = candidates(unit)
    if cands is None:
        return None
    return [(dim, value * factor) for dim, factor in cands]


def units_equivalent(left: Any, right: Any) -> bool:
    """两个单位是否可以不经数值换算互换（相同物理单位或同一计数同义组）。"""
    try:
        a, b = candidates(left), candidates(right)
        if a is None or b is None:
            return normalize_unit(left) == normalize_unit(right)
    except ValueError:
        return False
    return any(d1 == d2 and f1 == f2 for d1, f1 in a for d2, f2 in b)


def same_quantity(v1: Any, u1: Any, v2: Any, u2: Any) -> bool:
    """按标准换算表把两侧数值折算到基准单位后比较。

    未知单位只在归一化后字符串完全一致时兼容；绝不因“倍率字段”自称相同而放行。
    """
    try:
        if isinstance(v1, Fraction) and isinstance(v2, Fraction):
            a, b = to_base(v1, u1), to_base(v2, u2)
            if a is None or b is None:
                return normalize_unit(u1) == normalize_unit(u2) and v1 == v2
            return any(d1 == d2 and q1 == q2 for d1, q1 in a for d2, q2 in b)
        if isinstance(v1, Fraction) or isinstance(v2, Fraction):
            return False
        return str(v1).strip() == str(v2).strip() and units_equivalent(u1, u2)
    except (ValueError, TypeError, ArithmeticError):
        return False


def dimension_set(unit: Any) -> Optional[set]:
    cands = candidates(unit)
    return None if cands is None else {dim for dim, _ in cands}
