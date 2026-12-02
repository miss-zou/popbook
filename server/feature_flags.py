"""Bivvia 后端流水线特性开关（ADR-002 D13）。

读取环境变量 ``BIVVIA_PIPELINE``，取值 ``v1`` | ``v31``；缺省或非法值一律回落 ``v1``。
本阶段只提供开关读取，不接入任何业务分流。
"""

from __future__ import annotations

import os
from typing import Mapping, Optional, Tuple

PIPELINE_ENV_KEY = "BIVVIA_PIPELINE"
PIPELINE_V1 = "v1"
PIPELINE_V31 = "v31"
PIPELINE_VALUES: Tuple[str, ...] = (PIPELINE_V1, PIPELINE_V31)
DEFAULT_PIPELINE = PIPELINE_V1


def parse_pipeline(raw: object) -> Optional[str]:
    """解析单个取值；非法值返回 ``None``。"""
    if not isinstance(raw, str):
        return None
    value = raw.strip().lower()
    return value if value in PIPELINE_VALUES else None


def get_pipeline(environ: Optional[Mapping[str, str]] = None) -> str:
    """返回当前流水线取值，默认 ``v1``。``environ`` 便于测试注入。"""
    env = os.environ if environ is None else environ
    return parse_pipeline(env.get(PIPELINE_ENV_KEY)) or DEFAULT_PIPELINE


def is_v31_pipeline(environ: Optional[Mapping[str, str]] = None) -> bool:
    return get_pipeline(environ) == PIPELINE_V31
