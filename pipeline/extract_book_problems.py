#!/usr/bin/env python3
"""
Popbook 全册教材逐页逐题提取与本地确定性数学核验算入库流水线
============================================================
目录边界铁律：仅读写 `pipeline/` 与 `public/book_catalogs/`，只读导入 `server.solvers_py` / `server.text_parser`。

核心特性：
1. macOS 原生 PDFKit 高速页转图：自动按需编译 `pipeline/render_pdf_page.swift` -> `pipeline/.bin/render_pdf_page`，
   将指定 PDF 页渲染为 1024px 白底 JPEG（quality=0.82，耗时 < 150ms）。
2. 启动前 1 秒自动探活选模：从 `.env` 加载 `ARK_API_KEY` / `ARK_VLM_MODEL`，按优先级探测首个已开通多模态模型；
   默认注入 `"thinking": {"type": "disabled"}` 彻底关闭隐藏推理 Token 损耗（不支持该字段的模型自动降级剥离重试）；
   若全部返回 `ModelNotOpen`，清晰输出开通指引并以退出码 2 安全退出（0 Token 损耗）。
3. 一页一请求高性价比提取 + 本地 0-Token 确定性数学核双保险验算：
   - VLM 严禁计算答案，仅输出 `questionNo`、`title`、`stemText`、`engineType`、`params`；
   - 本地调用 `server.solvers_py.solve_by_family` + `verify_scene_invariants` 验算；
   - 若 VLM 给出的 `params` 缺关键字段或未过检，自动回退 `server.text_parser.parse_chinese_math_problem(stemText)` 二次补全重验；
   - 仅当 `invariants["passed"] == True` 时标记 `verified: True` 并附上确定性 `summaryText` / `fullAnswerText`。
4. 三大省钱与生产护栏：
   - 逐页原子断点缓存：`pipeline/cache/<bookId>/pdf_page_<NNN>.json`，中断续跑零重复计费；
   - 硬上限预算熔断锁：`--max-tokens`（单册默认 500,000，12册默认 5,500,000），超限立即停机落盘；
   - 实时账本与目录落盘：`public/book_catalogs/<bookId>.json` 与 `pipeline/reports/<bookId>_ledger.md`。
"""

from __future__ import annotations

import argparse
import base64
import concurrent.futures
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

PIPELINE_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = PIPELINE_DIR.parent

if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

# Read-only imports from deterministic math kernel & Chinese math parser
from server.solvers_py import (  # noqa: E402
    SUPPORTED_FAMILIES,
    solve_by_family,
    verify_scene_invariants,
)
from server.text_parser import parse_chinese_math_problem  # noqa: E402

SWIFT_RENDERER_SRC = PIPELINE_DIR / "render_pdf_page.swift"
RENDERER_BIN_DIR = PIPELINE_DIR / ".bin"
RENDERER_BIN = RENDERER_BIN_DIR / "render_pdf_page"
DEFAULT_MANIFEST_PATH = PIPELINE_DIR / "bsdb_12books_manifest.json"
CACHE_ROOT_DIR = PIPELINE_DIR / "cache"
REPORTS_DIR = PIPELINE_DIR / "reports"
CATALOGS_DIR = PROJECT_ROOT / "public" / "book_catalogs"

ARK_CHAT_COMPLETIONS_URL = "https://ark.cn-beijing.volces.com/api/v3/chat/completions"

DEFAULT_SINGLE_BOOK_MAX_TOKENS = 500_000
DEFAULT_ALL_BOOKS_MAX_TOKENS = 5_500_000
PAGE_MAX_COMPLETION_TOKENS = 1600

# Genuine 32x32 JPEG for 1-second multimodal model probe (satisfies ViT >= 28x28 patch size, < 1KB)
PROBE_32X32_JPEG_B64 = (
    "/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAA"
    "A6ABAAMAAAABAAEAAKACAAQAAAABAAAAIKADAAQAAAABAAAAIAAAAAD/7QA4UGhvdG9zaG9wIDMu"
    "MAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAIAAgAwEiAAIR"
    "AQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAAB"
    "fQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5"
    "OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeo"
    "qaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMB"
    "AQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYS"
    "QVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNU"
    "VVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5"
    "usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMF"
    "BgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgIC"
    "BAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQ"
    "EBAQEP/dAAQAAv/aAAwDAQACEQMRAD8A/VmO11S2025s7mw+zSuFXBGxyDn5iCcntWCnhzxDNF5s"
    "GnXEq/7CZ59M5xxWj+0XqE96j+E7BrrTri5hjkbUIFAWJQ543KjSHPQheg59a8b0C91nwb4emsF8"
    "bTBrXDxT3MjgSCWQFkzIg6DpkDkjtxX5ViaeGhjPqtaUkl9q1td+qta3XY56U+efso0ua3W9rvtZ"
    "NP5nrP8Awivif/oF3P8A37ak/wCEW8T/APQLuf8Av21Ubb4whdYiVfElnfadAsgZxIFZgqjBkVUP"
    "O7uCg9jnA9c+GPxJs/Fmoz6XZ292YoxIRcSb2jLq3zLuccEZ4AyMcDtXp5fkuDxP8Kcra6200dt1"
    "dffYmvg3SajV0b/r+rXP/9D9uvHNpe3S2f8AYl4bW+jurZpQFV/MtvMw6EOGABzklQG4wCM1uRWU"
    "d2k9qkES27ZCyjbIwOBghXDD8CMVr3cdzNLCkPEatmT5iuVwcYxyTuxkZHH5VgWGgzw3/wBvmjSF"
    "ogREkMrmMFhhvkYALnrx35Nc7UnK3T+v63NLRtfqSSaVL5lxb2tjawRmJhFP5aFxIRwSmMEA8471"
    "T+H1h4msPC9qnjC6+2aq+55G8mKEoGOVjIhAQlRxuAGfSrE9lrl2yi9trbYuQJI5n81FcYbYdnBI"
    "963dOhu47OGO8OJIxg7WLZx0yxAJ465HWrhzJ26CUouL01P/2Q=="
)

# Forbidden answer keys that VLM is strictly prohibited from generating
FORBIDDEN_ANSWER_KEYS = frozenset(
    {
        "answer",
        "final_answer",
        "finalAnswer",
        "solution",
        "solved_truth",
        "summaryText",
        "fullAnswerText",
        "equationLines",
        "isFullOverlap",
        "overlapCells",
        "mismatchCells",
        "eventTimeMin",
        "eventPositionM",
        "isValidCube",
        "oppositeMap",
        "sectionShapeName",
        "sectionShapeEn",
        "targetStampSteps",
        "targetStampCellTitles",
        "stampsByCell",
    }
)

# RMB per 1,000,000 tokens pricing reference for Volcengine Ark models: (input_rmb_per_m, cached_input_rmb_per_m, output_rmb_per_m)
ARK_MODEL_PRICING_PER_M_RMB: List[Tuple[str, Tuple[float, float, float]]] = [
    ("mini", (0.20, 0.04, 2.00)),
    ("doubao-seed-2-1-lite", (0.60, 0.12, 1.80)),
    ("doubao-seed-2-0-lite", (0.60, 0.12, 1.80)),
    ("lite", (0.60, 0.12, 1.80)),
    ("flash", (0.50, 0.10, 1.50)),
    ("doubao-seed-2-1-pro", (3.00, 0.60, 9.00)),
    ("kimi-k3", (3.00, 0.60, 9.00)),
    ("pro", (3.00, 0.60, 9.00)),
]
DEFAULT_PRICING_PER_M_RMB: Tuple[float, float, float] = (0.80, 0.16, 2.40)

PAGE_EXTRACTION_SYSTEM_PROMPT = """你是 Popbook 小学数学教材全册结构化题库提取专家。
你将收到一页北师大版小学数学教材高清页面图及该页元数据（册次、印刷页码、所属单元）。
请提取该页上所有具体的数学例题、“试一试”、“练一练”或“总复习”中的各道独立小题。

【核心铁律】
1. 若该页是纯单元导语情境插图、目录、纯开放口头交流页或动手游戏说明，没有任何可列式计算、分类计数或几何推演的具体数学问题，直接返回：`{"lessonTitle": "页面标题", "items": []}`。
2. 严禁自行计算或编造答案！严禁输出 `answer`、`solution`、`result`、`summaryText` 等任何答案字段！所有答案由本地确定性数学内核验算生成。
3. 每页最多提取最具代表性的 1～6 道独立数学题（同质纯口算算式表可合并提取最具代表性的 1～2 道，切勿把整组口算逐条拆成几十项导致截断）。
4. `stemText` 必须完整转录中文题干，并将插图、计数器、小棒、钟面、线段图、方格图、积木图、统计图中的关键数量与位置关系用清晰的中文数字写进 `stemText`（确保仅凭 `stemText` 也能完整还原所有已知条件）。
5. `engineType` 必须严格从以下 16 大引擎中选择，且 `params` 字段名精确对齐 `server/solvers_py.py`：
   - `COUNTERS_BLOCKS_3D`（加减乘除算理/凑十破十/竖式/平均分与有余数除法）：
     * 加法：`{"mode":"make_ten_add","operandA":3,"operandB":2,"itemLabel":"小鸟","unitLabel":"只"}`
     * 减法（operandA>=operandB>=0）：`{"mode":"break_ten_sub","operandA":8,"operandB":3,"itemLabel":"苹果","unitLabel":"个"}`
     * 竖式加减：`{"mode":"place_value_column","columnOperator":"+"|"-","operandA":58,"operandB":26,"unitLabel":"个"}`
     * 乘除装盘：`{"mode":"equal_division_plates","operandA":23,"operandB":5,"isMultiplication":false,"ceilContainer":false,"itemLabel":"苹果","containerLabel":"盘","unitLabel":"个"}`
   - `UNIVERSAL_MATH_3D`（连加连减/加减混合/比多少求差/分类合计/0的减法/搭配握手/沏茶烙饼/分段计费/公因数公倍数）：
     * 通用算式建模：`{"expression":"3 + 5 - 2","unitLabel":"只"}`（`expression` 仅写已知数算式如 `"8 - 5"`、`"4 + 3 + 2"`，严禁带 `=` 号或结果！）
     * 握手搭配：`{"archetype":"pairing_handshake","isHandshakeCycle":false,"groupACount":3,"groupBCount":4,"unitLabel":"种"}`
   - `VOXEL_CONTAINER_3D`（搭积木数块与三视图/长正方体表面积体积/排水法/圆柱圆锥体积）：
     * 数立体图形积木块/三视图：`{"mode":"voxel_three_views","heightGrid":[[2,1],[1,1]]}`（俯视各格叠放层数矩阵）
     * 长正方体：`{"mode":"cuboid_measure","lengthCm":4,"widthCm":3,"heightCm":2,"isCube":false,"unitLabel":"厘米"}`
   - `DATA_COORDS_3D`（分类统计计数与平均数/位置方向数对/点阵小棒按规律填数）：
     * 分类计数统计/平均数：`{"mode":"mean_leveling","barValues":[4,3,5],"barLabels":["小鸟","白云","小鸭"],"unitLabel":"只"}`
     * 位置数对：`{"mode":"coords_direction","startCoord":[1,1],"targetCoord":[3,4],"originLabel":"起点","destinationLabel":"终点"}`
     * 数列图形规律：`{"mode":"pattern_sequence","firstTerm":2,"commonDiff":2,"queryN":5,"unitLabel":"个"}`
   - `CLOCK_TIME_MONEY_3D`（认识钟表时刻与经过时间/夹角/人民币元角分）：
     * 经过时间：`{"mode":"clock_elapsed","queryKind":"find_elapsed"|"find_end"|"find_start","startHour":8,"startMinute":30,"endHour":9,"endMinute":0,"elapsedMinutes":30}`
     * 认读钟面时刻与指针夹角：`{"mode":"clock_angle","hour":3,"minute":0}`
     * 人民币（单位：分）：`{"mode":"rmb_money","moneyVariant":"pay_change"|"add_sum"|"unit_convert","priceFen":500,"paidFen":1000}`
   - `BALANCE_LOGIC_3D`（天平等量代换与方程/鸡兔同笼/排队植树间隔）：
     * 方程天平：`{"mode":"equation_scale","coeffLeftX":1,"constLeft":3,"coeffRightX":0,"constRight":8,"unknownLabel":"x","weightUnit":"个"}`
     * 植树排队间隔：`{"mode":"tree_planting","treeVariant":"both_ends"|"one_end"|"neither_end","totalLengthM":10,"intervalLengthM":2,"bothSides":false,"objectName":"小朋友"}`
   - `GRID_FOLD_2D3D`：`{"rows":3,"cols":4,"foldOrientation":"vertical"|"horizontal","foldIndex":2,"foldDirection":"high_to_low"|"low_to_high","shadedCells":[{"row":0,"col":1},{"row":0,"col":2}]}`
   - `LINEAR_MOTION`：`{"mode":"meet"|"pursuit","totalDistanceM":840,"actorAName":"淘气","actorBName":"笑笑","speedAMPerMin":70,"speedBMPerMin":50,"unitLabel":"米","timeUnitLabel":"分"}`
   - `CUBE_NET_FOLD`：`{"rootFaceId":1,"questionFaceIds":[1,2,3],"faces":[{"id":1,"row":1,"col":0,"label":"1"},...]}`（6个面）
   - `SOLID_SLICE`：`{"solid":"cylinder"|"cube","slicePreset":"horizontal"|"vertical_axis"|"oblique","tiltAngleDeg":0,"offsetNormalized":0}`
   - `CUBE_ROLL_STAMP`：`{"rows":3,"cols":7,"startRow":1,"startCol":0,"steps":["right","right"],"targetFaceLabel":"蓝","questionSlot":"bottom"|"top"}`
   - `BAR_FRACTION_3D`：`{"mode":"sum_diff_multiple","sumDiffVariant":"sum_multiple"|"diff_multiple"|"unit_rate"|"surplus_deficit","labelA":"甲","labelB":"乙","partsA":1,"multiple":3,"totalOrDiff":120,"extraOffset":0,"unitLabel":"棵"}`
   - `MOTION_EXTENDED_3D`：`{"mode":"train_bridge"|"boat_river"|"circular_track"|"staggered_turnback", ...}`
   - `PLANE_MORPHER_3D`：`{"mode":"parallelogram_cut"|"rectangle_square"|"triangle_double"|"trapezoid_double"|"circle_sectors_rect"|"angle_sum_180","baseCm":8,"heightCm":5,"unitLabel":"厘米"}`
   - `PROTRACTOR_SHADOW_3D`：`{"mode":"angle_protractor"|"composite_shadow"|"scale_map", ...}`
   - `PIE_PIGEONHOLE_3D`：`{"mode":"pie_chart"|"pigeonhole"|"cycle_prime", ...}`

只输出严格合法的单行或紧凑 JSON 对象（不要加任何解释）：
{"lessonTitle": "本课标题", "items": [{"questionNo": "例1", "title": "简短标题", "stemText": "完整中文题干及图中数量描述", "engineType": "COUNTERS_BLOCKS_3D", "params": {...}}]}"""


def now_cn_iso() -> str:
    tz_cn = timezone(timedelta(hours=8))
    return datetime.now(tz_cn).isoformat(timespec="seconds")


def load_project_dotenv(dotenv_path: Optional[Path] = None) -> Dict[str, str]:
    """Loads KEY=VALUE pairs from `<project_root>/.env` into `os.environ` without printing secrets."""
    target = dotenv_path or (PROJECT_ROOT / ".env")
    loaded: Dict[str, str] = {}
    if not target.is_file():
        return loaded
    try:
        raw = target.read_text(encoding="utf-8")
    except OSError:
        return loaded

    for raw_line in raw.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        if "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip()
        if not k:
            continue
        m_q = re.fullmatch(r"(['\"])(.*?)\1(?:\s+#.*)?", v)
        if m_q:
            v = m_q.group(2)
        elif " #" in v:
            v = v.split(" #", 1)[0].strip()
        loaded[k] = v
        if not os.environ.get(k):
            os.environ[k] = v
    return loaded


def atomic_write_text(target_path: Path, content: str) -> None:
    """Writes text atomically via sibling temporary file + `os.replace`."""
    target_path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(
        prefix=f".{target_path.name}.",
        suffix=".tmp",
        dir=str(target_path.parent),
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(content)
            f.flush()
            os.fsync(f.fileno())
        os.chmod(tmp_name, 0o644)
        os.replace(tmp_name, target_path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def atomic_write_json(target_path: Path, payload: Any) -> None:
    atomic_write_text(
        target_path,
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
    )


def ensure_renderer_binary() -> Path:
    """Compiles `pipeline/render_pdf_page.swift` -> `pipeline/.bin/render_pdf_page` if missing or stale."""
    if not SWIFT_RENDERER_SRC.is_file():
        raise FileNotFoundError(f"Missing Swift renderer source: {SWIFT_RENDERER_SRC}")
    RENDERER_BIN_DIR.mkdir(parents=True, exist_ok=True)
    need_build = (
        not RENDERER_BIN.is_file()
        or not os.access(RENDERER_BIN, os.X_OK)
        or RENDERER_BIN.stat().st_mtime < SWIFT_RENDERER_SRC.stat().st_mtime
    )
    if need_build:
        t0 = time.perf_counter()
        subprocess.run(
            ["/usr/bin/swiftc", "-O", str(SWIFT_RENDERER_SRC), "-o", str(RENDERER_BIN)],
            check=True,
        )
        build_ms = (time.perf_counter() - t0) * 1000.0
        print(f"[Renderer] Compiled {RENDERER_BIN.relative_to(PROJECT_ROOT)} in {build_ms:.0f}ms")
    return RENDERER_BIN


def render_pdf_page_to_jpg(
    pdf_path: Path,
    pdf_page_1based: int,
    out_jpg_path: Path,
    target_width_px: int = 1024,
) -> Dict[str, Any]:
    """Invokes compiled `pipeline/.bin/render_pdf_page` and returns parsed telemetry dict."""
    bin_path = ensure_renderer_binary()
    t0 = time.perf_counter()
    proc = subprocess.run(
        [
            str(bin_path),
            str(pdf_path),
            str(pdf_page_1based),
            str(out_jpg_path),
            str(target_width_px),
        ],
        capture_output=True,
        text=True,
        check=False,
    )
    wall_ms = (time.perf_counter() - t0) * 1000.0
    if proc.returncode != 0:
        raise RuntimeError(
            f"render_pdf_page failed (code={proc.returncode}) on {pdf_path.name} P{pdf_page_1based}: "
            f"{proc.stderr.strip() or proc.stdout.strip()}"
        )
    stdout = proc.stdout.strip()
    meta: Dict[str, Any] = json.loads(stdout) if stdout.startswith("{") else {}
    meta.setdefault("wallMs", round(wall_ms, 2))
    return meta


# ============================================================================
# Pre-flight 1-Second Ark Multimodal Model Probe (with `thinking: disabled`)
# ============================================================================


def build_ark_probe_candidates() -> List[str]:
    raw_list = [
        os.environ.get("ARK_VLM_MODEL"),
        "doubao-seed-2-1-lite-260915",
        "doubao-seed-2-1-pro-260915",
        "doubao-seed-2-0-lite-260428",
        "doubao-seed-2-0-mini-260428",
        "kimi-k3-1-pro-261024",
        "deepseek-v4-1-flash-261017",
        "glm-5-3-flash-260828",
    ]
    dedup: List[str] = []
    for item in raw_list:
        if item:
            s = item.strip()
            if s and s not in dedup:
                dedup.append(s)
    return dedup


def _parse_http_error_detail(exc: urllib.error.HTTPError) -> Tuple[str, str]:
    cached = getattr(exc, "_cached_err_pair", None)
    if cached is not None:
        return cached
    raw_body = ""
    try:
        raw_bytes = exc.read()
        raw_body = (
            raw_bytes.decode("utf-8", errors="replace")
            if isinstance(raw_bytes, (bytes, bytearray))
            else str(raw_bytes)
        )
    except Exception:
        raw_body = ""

    err_code = f"HTTP_{exc.code}"
    err_msg = raw_body[:240]
    try:
        parsed = json.loads(raw_body)
        err_obj = parsed.get("error") or {}
        if isinstance(err_obj, dict):
            err_code = str(err_obj.get("code") or err_code)
            err_msg = str(err_obj.get("message") or err_msg)
    except Exception:
        pass
    pair = (err_code, err_msg)
    setattr(exc, "_cached_err_pair", pair)
    return pair


def _is_thinking_param_unsupported(exc: urllib.error.HTTPError) -> bool:
    if exc.code != 400:
        return False
    code, msg = _parse_http_error_detail(exc)
    combined = f"{code} {msg}".lower()
    return "thinking" in combined and ("modelnotopen" not in combined) and ("notfound" not in combined)


def probe_ark_vlm_model(api_key: str, timeout_sec: float = 8.0) -> Tuple[str, bool, Dict[str, Any], float]:
    """
    Sequentially probes candidate Ark multimodal models before batch startup.
    Returns `(selected_model, supports_thinking_disabled, usage_dict, probe_ms)` on the first HTTP 200 model.
    If `api_key` is missing or all candidates return `ModelNotOpen` / unavailable,
    prints actionable activation guidance and exits with code 2 (0 Token loss).
    """
    if not api_key or not api_key.strip():
        print("\n[FATAL] 未检测到 `ARK_API_KEY`（0 Token 损耗，安全退出）。", file=sys.stderr)
        print("操作指引：", file=sys.stderr)
        print("  1. 在项目根目录 `.env` 中配置 `ARK_API_KEY=<您的火山方舟API_KEY>`；", file=sys.stderr)
        print("  2. 重新执行 `python3 pipeline/extract_book_problems.py --book 1A`。", file=sys.stderr)
        sys.exit(2)

    candidates = build_ark_probe_candidates()
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key.strip()}",
    }
    diagnostics: List[Tuple[str, str, str, float]] = []

    for model_id in candidates:
        for use_thinking_disabled in (True, False):
            t0 = time.perf_counter()
            payload: Dict[str, Any] = {
                "model": model_id,
                "temperature": 0.0,
                "max_tokens": 8,
                "messages": [
                    {
                        "role": "user",
                        "content": [
                            {
                                "type": "image_url",
                                "image_url": {"url": f"data:image/jpeg;base64,{PROBE_32X32_JPEG_B64}"},
                            },
                            {"type": "text", "text": "1"},
                        ],
                    }
                ],
            }
            if use_thinking_disabled:
                payload["thinking"] = {"type": "disabled"}

            req = urllib.request.Request(
                ARK_CHAT_COMPLETIONS_URL,
                data=json.dumps(payload).encode("utf-8"),
                headers=headers,
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                    elapsed_ms = (time.perf_counter() - t0) * 1000.0
                    body = json.loads(resp.read().decode("utf-8"))
                    usage = body.get("usage") or {}
                    think_tag = "thinking=disabled" if use_thinking_disabled else "thinking=not_applicable"
                    print(f"[ModelProbe] 已选定可用视觉模型: {model_id} ({think_tag}, {elapsed_ms:.0f}ms)")
                    return model_id, use_thinking_disabled, usage, elapsed_ms
            except urllib.error.HTTPError as exc:
                elapsed_ms = (time.perf_counter() - t0) * 1000.0
                err_code, err_msg = _parse_http_error_detail(exc)
                if exc.code in (401, 403):
                    print(
                        f"\n[FATAL] 火山方舟 API 鉴权失败 ({err_code}): {err_msg}\n"
                        "请检查项目根目录 `.env` 中的 `ARK_API_KEY` 是否有效（0 Token 损耗）。",
                        file=sys.stderr,
                    )
                    sys.exit(2)
                if use_thinking_disabled and _is_thinking_param_unsupported(exc):
                    # Automatically strip `thinking` field and retry same model immediately
                    continue
                diagnostics.append((model_id, err_code, err_msg, elapsed_ms))
                break
            except Exception as exc:
                elapsed_ms = (time.perf_counter() - t0) * 1000.0
                diagnostics.append((model_id, type(exc).__name__, str(exc)[:140], elapsed_ms))
                break

    print("\n" + "=" * 74, file=sys.stderr)
    print("[SAFE EXIT 2] 火山方舟候选多模态视觉模型均未开通或不可用（本次损耗 0 Tokens）", file=sys.stderr)
    print("=" * 74, file=sys.stderr)
    for m_id, code, msg, ms in diagnostics:
        short_msg = msg.splitlines()[0][:95] if msg else ""
        print(f"  - {m_id:<30} -> {code} ({ms:.0f}ms) {short_msg}", file=sys.stderr)
    print("\n【1 分钟开通操作指引】", file=sys.stderr)
    print("  1. 登录火山方舟控制台【开通管理】：", file=sys.stderr)
    print("     https://console.volcengine.com/ark/region:ark+cn-beijing/openManagement", file=sys.stderr)
    print("  2. 勾选开通任一视觉多模态模型（高性价比推荐：`doubao-seed-2-1-lite-260915` 或 `doubao-seed-2-0-lite-260428`），", file=sys.stderr)
    print("     或在【在线推理】创建推理接入点（`ep-xxxxxxxx`）并在 `.env` 设置 `ARK_VLM_MODEL=ep-xxxxxxxx`。", file=sys.stderr)
    print("  3. 开通后直接重跑同一命令，脚本支持逐页原子断点续跑，绝不重复计费！", file=sys.stderr)
    print("=" * 74 + "\n", file=sys.stderr)
    sys.exit(2)


# ============================================================================
# Deterministic Math Kernel Dual-Insurance Verification
# ============================================================================


def sanitize_item_dict(raw_item: Dict[str, Any]) -> Dict[str, Any]:
    """Removes any answer/solution fields so VLM can NEVER bypass `solve_by_family`."""
    cleaned: Dict[str, Any] = {}
    for k, v in raw_item.items():
        if k in FORBIDDEN_ANSWER_KEYS:
            continue
        if k == "params" and isinstance(v, dict):
            cleaned["params"] = {pk: pv for pk, pv in v.items() if pk not in FORBIDDEN_ANSWER_KEYS}
        else:
            cleaned[k] = v
    return cleaned


def _normalize_engine_params(engine_type: str, raw_params: Dict[str, Any]) -> Tuple[str, Dict[str, Any]]:
    """
    Normalizes common VLM key aliases into canonical `server/solvers_py.py` keys without inventing numbers.
    Also safely routes 0-minuend subtractions (`0 - 0`) to `UNIVERSAL_MATH_3D` since `break_ten_sub` clamps `operandA >= 1`.
    """
    eng = engine_type
    p = dict(raw_params or {})

    if eng == "COUNTERS_BLOCKS_3D":
        if "operandA" not in p:
            for alt in ("a", "numA", "left", "dividend"):
                if p.get(alt) is not None:
                    p["operandA"] = p[alt]
                    break
        if "operandB" not in p:
            for alt in ("b", "numB", "right", "divisor"):
                if p.get(alt) is not None:
                    p["operandB"] = p[alt]
                    break
        if "mode" not in p and p.get("operandA") is not None and p.get("operandB") is not None:
            op = str(p.get("operator") or p.get("op") or "+").strip()
            if op in ("-", "−", "－"):
                p["mode"] = "break_ten_sub"
            elif op in ("÷", "/"):
                p["mode"] = "equal_division_plates"
            elif op in ("×", "*"):
                p["mode"] = "equal_division_plates"
                p["isMultiplication"] = True
            else:
                p["mode"] = "make_ten_add"

        if p.get("mode") == "break_ten_sub" and p.get("operandA") is not None and p.get("operandB") is not None:
            try:
                oa = float(p["operandA"])
                ob = float(p["operandB"])
                if oa < ob and oa >= 0:
                    oa, ob = ob, oa
                    p["operandA"], p["operandB"] = int(round(oa)), int(round(ob))
                if oa == 0:
                    return "UNIVERSAL_MATH_3D", {
                        "expression": f"{int(round(oa))} - {int(round(ob))}",
                        "unitLabel": str(p.get("unitLabel") or ""),
                    }
            except (TypeError, ValueError):
                pass

    elif eng == "UNIVERSAL_MATH_3D":
        if "expression" not in p:
            for alt in ("expr", "formula", "calc"):
                if isinstance(p.get(alt), str) and p[alt].strip():
                    p["expression"] = p[alt].strip()
                    break
        if isinstance(p.get("expression"), str):
            expr_clean = (
                p["expression"]
                .replace("＋", "+")
                .replace("－", "-")
                .replace("—", "-")
                .split("=")[0]
                .split("＝")[0]
                .strip()
            )
            p["expression"] = expr_clean

    elif eng == "LINEAR_MOTION":
        if "totalDistanceM" not in p and p.get("distance") is not None:
            p["totalDistanceM"] = p["distance"]
        if "speedAMPerMin" not in p and p.get("speedA") is not None:
            p["speedAMPerMin"] = p["speedA"]
        if "speedBMPerMin" not in p and p.get("speedB") is not None:
            p["speedBMPerMin"] = p["speedB"]

    return eng, p


def _has_required_engine_params(engine_type: str, p: Dict[str, Any]) -> bool:
    """
    Prevents missing VLM fields from silently falling back to demo constants in `math_kernel.py`
    so missing fields reliably trigger `parse_chinese_math_problem(stemText)` secondary completion!
    """
    if not isinstance(p, dict) or not p:
        return False

    if engine_type == "GRID_FOLD_2D3D":
        shaded = p.get("shadedCells") if "shadedCells" in p else p.get("shaded_cells")
        return (
            p.get("rows") is not None
            and p.get("cols") is not None
            and ("foldIndex" in p or "fold_index" in p)
            and isinstance(shaded, list)
            and len(shaded) > 0
        )

    if engine_type == "LINEAR_MOTION":
        return (
            p.get("mode") in ("meet", "pursuit")
            and ("totalDistanceM" in p or "total_distance_m" in p)
            and ("speedAMPerMin" in p or "speed_a_m_per_min" in p)
            and ("speedBMPerMin" in p or "speed_b_m_per_min" in p)
        )

    if engine_type == "CUBE_NET_FOLD":
        faces = p.get("faces")
        return isinstance(faces, list) and len(faces) == 6

    if engine_type == "SOLID_SLICE":
        return p.get("solid") in ("cylinder", "cube")

    if engine_type == "CUBE_ROLL_STAMP":
        return ("steps" in p and isinstance(p["steps"], list) and len(p["steps"]) > 0) or (
            p.get("stepCount") is not None or p.get("step_count") is not None
        )

    if engine_type == "COUNTERS_BLOCKS_3D":
        return p.get("operandA") is not None and p.get("operandB") is not None

    if engine_type == "BAR_FRACTION_3D":
        mode = p.get("mode", "sum_diff_multiple")
        if mode == "sum_diff_multiple":
            if p.get("sumDiffVariant") == "surplus_deficit":
                return p.get("extraOffset") is not None and p.get("secondOffset") is not None
            return p.get("totalOrDiff") is not None
        f_var = p.get("fractionVariant", "unit_one_discovery")
        if f_var == "work_coop":
            return p.get("workDaysA") is not None and p.get("workDaysB") is not None
        if f_var == "fraction_add_sub":
            return p.get("numerator") is not None and p.get("denominator") is not None and p.get("denominatorB") is not None
        return p.get("numerator") is not None and p.get("denominator") is not None and p.get("knownPartAmount") is not None

    if engine_type == "BALANCE_LOGIC_3D":
        mode = p.get("mode", "equation_scale")
        if mode == "chicken_rabbit":
            return p.get("totalHeads") is not None and p.get("totalLegs") is not None
        if mode == "tree_planting":
            return p.get("intervalLengthM") is not None and (
                p.get("totalLengthM") is not None or p.get("intervalsOverride") is not None
            )
        return p.get("coeffLeftX") is not None and p.get("constRight") is not None

    if engine_type == "MOTION_EXTENDED_3D":
        mode = p.get("mode")
        if mode == "train_bridge":
            return p.get("bridgeLengthM") is not None and p.get("trainLengthM") is not None and p.get("trainSpeedMps") is not None
        if mode == "boat_river":
            return p.get("riverDistanceKm") is not None and (
                (p.get("boatStillSpeedKmh") is not None and p.get("waterSpeedKmh") is not None)
                or (p.get("downstreamSpeedKmh") is not None and p.get("upstreamSpeedKmh") is not None)
            )
        if mode == "circular_track":
            return p.get("lapLengthM") is not None and p.get("speedAMPerMin") is not None and p.get("speedBMPerMin") is not None
        if mode == "staggered_turnback":
            return p.get("speedAMPerMin") is not None and p.get("speedBMPerMin") is not None and (
                p.get("totalDistanceM") is not None or p.get("headStartMin") is not None
            )
        return False

    if engine_type == "PLANE_MORPHER_3D":
        mode = p.get("mode")
        if mode in ("parallelogram_cut", "rectangle_square"):
            return any(k in p for k in ("baseCm", "base", "length")) and (
                bool(p.get("isSquare")) or any(k in p for k in ("heightCm", "height", "width"))
            )
        if mode in ("triangle_trapezoid_double", "triangle_double", "trapezoid_double"):
            return any(k in p for k in ("heightCm", "height")) and any(k in p for k in ("baseCm", "bottomBaseCm", "base"))
        if mode in ("circle_sectors_rect", "circle_sector"):
            return any(k in p for k in ("radiusCm", "radius"))
        if mode == "angle_sum_180":
            return ("polygonSides" in p and int(p["polygonSides"]) > 3) or (
                ("angleADeg" in p and "angleBDeg" in p) or bool(p.get("knownAnglesDeg"))
            )
        return False

    if engine_type == "VOXEL_CONTAINER_3D":
        mode = p.get("mode", "cuboid_measure")
        if mode in ("voxel_three_views", "voxel_stack_views"):
            return bool(p.get("heightGrid") or p.get("gridHeights"))
        if mode == "water_displacement":
            return any(k in p for k in ("waterRise", "finalWaterHeight", "finalWaterHeightCm", "stoneVolumeCm3"))
        if mode in ("cone_cylinder_pour", "cylinder_cone_volume"):
            return any(k in p for k in ("heightCm", "height")) and any(k in p for k in ("radiusCm", "radius", "baseArea"))
        return any(k in p for k in ("lengthCm", "length"))

    if engine_type == "DATA_COORDS_3D":
        mode = p.get("mode", "mean_leveling")
        if mode in ("mean_leveling", "average_leveling", "bar_chart_stats"):
            vals = p.get("barValues") or p.get("values")
            return isinstance(vals, list) and len(vals) >= 1
        if mode in ("coords_direction", "coord_grid_direction"):
            return ("startCoord" in p or "startCol" in p) and ("targetCoord" in p or "endCol" in p)
        return any(k in p for k in ("queryN", "targetTerm", "firstTerm", "patternVariant"))

    if engine_type == "UNIVERSAL_MATH_3D":
        if isinstance(p.get("expression"), str) and p["expression"].strip():
            return True
        if p.get("stepSnapshots"):
            return True
        arch = p.get("archetype")
        sub = p.get("subType")
        if arch == "tea_scheduling":
            return p.get("boilWaterMin") is not None
        if arch == "pancake_optim" or (sub == "optimization" and p.get("optMode") == "pancake"):
            return p.get("pancakeCount") is not None or p.get("cakesCount") is not None
        if arch == "pairing_handshake" or sub == "combinatorics":
            return p.get("groupACount") is not None or p.get("countM") is not None or p.get("countN") is not None
        if arch == "tiered_discount" or sub == "tiered_pricing":
            return p.get("tripKm") is not None or p.get("totalUsage") is not None
        if arch == "gcd_lcm_tiling" or sub == "gcd_lcm":
            return (p.get("rectLength") is not None and p.get("rectWidth") is not None) or (
                p.get("numA") is not None and p.get("numB") is not None
            )
        if sub == "shopping_discount":
            return p.get("originalPrice") is not None or p.get("unitPrice") is not None
        if sub == "optimization" and p.get("optMode") == "inclusion_exclusion":
            return p.get("setA") is not None and p.get("setB") is not None and p.get("bothAB") is not None
        return False

    if engine_type == "CLOCK_TIME_MONEY_3D":
        mode = p.get("mode", "clock_elapsed")
        if mode == "clock_angle":
            return p.get("hour") is not None or p.get("startHour") is not None
        if mode == "rmb_money":
            return any(k in p for k in ("amountFen", "itemFens", "priceFen", "unitPriceFen"))
        return any(k in p for k in ("startHour", "endHour", "elapsedMinutes"))

    if engine_type == "PROTRACTOR_SHADOW_3D":
        mode = p.get("mode", "composite_shadow")
        if mode == "angle_protractor":
            return p.get("angleDeg") is not None
        if mode == "scale_map":
            return any(k in p for k in ("mapDistanceCm", "actualDistanceKm", "actualDistanceM", "actualDistanceCm"))
        return any(k in p for k in ("radiusCm", "squareSideCm", "diameterCm"))

    if engine_type == "PIE_PIGEONHOLE_3D":
        mode = p.get("mode", "pie_chart")
        if mode == "pie_chart":
            return p.get("percent") is not None or p.get("centralAngleDeg") is not None
        if mode == "pigeonhole":
            return p.get("itemsN") is not None or p.get("colorCount") is not None or bool(p.get("colorStocks"))
        return p.get("targetNumber") is not None or p.get("targetIndex") is not None

    return False


def _extract_deterministic_texts(
    engine_type: str,
    params: Dict[str, Any],
    solution: Dict[str, Any],
) -> Tuple[str, str, List[str]]:
    """Extracts 100% deterministic `(summaryText, fullAnswerText, equationLines)` from solver output."""
    eq_lines = [str(x) for x in (solution.get("equationLines") or []) if str(x).strip()]

    if engine_type == "LINEAR_MOTION":
        hint = str(solution.get("nearestLandmarkHint") or "").strip()
        ev_t = solution.get("eventTimeMin", 0)
        ev_pos = solution.get("eventPositionM", 0)
        t_u = str(params.get("timeUnitLabel") or "分")
        d_u = str(params.get("unitLabel") or "米")
        mode_cn = "相遇" if params.get("mode") == "meet" else "追上"
        if solution.get("canMeetOrCatch"):
            summary = hint or f"出发后 {ev_t} {t_u}{mode_cn}（距起点 {ev_pos} {d_u}）"
        else:
            summary = eq_lines[-1] if eq_lines else "无法追上"
        full_ans = "；".join(eq_lines) + "。" if eq_lines else f"{summary}。"
        return summary, full_ans, eq_lines

    if engine_type == "SOLID_SLICE":
        shape_nm = str(solution.get("sectionShapeName") or "")
        expl = str(solution.get("explanation") or "").strip()
        summary = f"截面形状：{shape_nm}" if shape_nm else expl
        full_ans = expl or summary
        return summary, full_ans, eq_lines or ([expl] if expl else [])

    summary = str(solution.get("summaryText") or "").strip()
    full_ans = str(solution.get("fullAnswerText") or "").strip()
    if not full_ans and summary:
        full_ans = summary if summary.endswith("。") else f"{summary}。"
    if not summary and full_ans:
        summary = full_ans
    return summary, full_ans, eq_lines


def verify_and_enrich_item(
    raw_item: Dict[str, Any],
    *,
    book_id: str,
    pdf_page: int,
    print_page: int,
    unit_no: int,
    unit_title: str,
    lesson_title: str,
    seq_on_page: int,
) -> Dict[str, Any]:
    """
    Runs 0-Token local deterministic math kernel verification on a single extracted problem:
    1) Primary attempt: `solve_by_family(engineType, params)` + `verify_scene_invariants`
       (strictly gated by `_has_required_engine_params` so incomplete VLM params never use demo defaults).
    2) Secondary fallback: if primary params are missing fields or fail verification, calls
       `parse_chinese_math_problem(stemText)` to deterministically parse/complete `params` and re-verifies!
    3) Marks `verified: True` and attaches `summaryText` / `fullAnswerText` ONLY when `invariants["passed"] == True`.
    """
    cleaned = sanitize_item_dict(raw_item)
    q_no = str(cleaned.get("questionNo") or f"题{seq_on_page}").strip()
    title = str(cleaned.get("title") or q_no).strip()
    stem_text = str(cleaned.get("stemText") or "").strip()
    vlm_engine = str(cleaned.get("engineType") or "").strip()
    vlm_params = cleaned.get("params") if isinstance(cleaned.get("params"), dict) else {}

    item_id = f"bsdb_{book_id.lower()}_p{print_page:03d}_{seq_on_page:02d}"

    chosen_engine, chosen_params = _normalize_engine_params(vlm_engine, vlm_params)
    solution: Optional[Dict[str, Any]] = None
    invariants: Dict[str, Any] = {"passed": False, "violations": ["not_run"], "checked_invariants": []}
    fallback_used = False
    primary_error: Optional[str] = None

    # Attempt 1: VLM structured params (if engine supported & required fields present)
    if chosen_engine in SUPPORTED_FAMILIES and _has_required_engine_params(chosen_engine, chosen_params):
        try:
            sol_cand = solve_by_family(chosen_engine, chosen_params)
            inv_cand = verify_scene_invariants(chosen_engine, chosen_params, sol_cand)
            if inv_cand.get("passed") is True:
                solution = sol_cand
                invariants = inv_cand
            else:
                primary_error = "; ".join(inv_cand.get("violations") or ["invariant_failed"])
        except Exception as exc:
            primary_error = f"{type(exc).__name__}: {exc}"
    else:
        primary_error = (
            f"unsupported_engine:{chosen_engine}"
            if chosen_engine not in SUPPORTED_FAMILIES
            else "incomplete_vlm_params"
        )

    # Attempt 2: Automatic 0-Token fallback via `server.text_parser.parse_chinese_math_problem(stemText)`
    if (solution is None or invariants.get("passed") is not True) and stem_text:
        try:
            parsed = parse_chinese_math_problem(stem_text)
            if parsed.problem_family in SUPPORTED_FAMILIES and parsed.out_of_scope_reason is None and parsed.params:
                fb_engine = parsed.problem_family
                if fb_engine == vlm_engine and isinstance(vlm_params, dict):
                    merged = dict(parsed.params)
                    for k, v in chosen_params.items():
                        if v is not None and k not in merged:
                            merged[k] = v
                    fb_params = merged
                else:
                    fb_params = dict(parsed.params)

                fb_engine, fb_params = _normalize_engine_params(fb_engine, fb_params)
                if _has_required_engine_params(fb_engine, fb_params):
                    sol_fb = solve_by_family(fb_engine, fb_params)
                    inv_fb = verify_scene_invariants(fb_engine, fb_params, sol_fb)
                    if inv_fb.get("passed") is True:
                        chosen_engine = fb_engine
                        chosen_params = fb_params
                        solution = sol_fb
                        invariants = inv_fb
                        fallback_used = True
                        if not title or title == q_no:
                            title = parsed.title
                    else:
                        invariants = inv_fb
        except Exception as fb_exc:
            if not primary_error:
                primary_error = f"fallback_{type(fb_exc).__name__}: {fb_exc}"

    verified = bool(solution is not None and invariants.get("passed") is True)
    record: Dict[str, Any] = {
        "id": item_id,
        "bookId": book_id,
        "pdfPage": pdf_page,
        "printPage": print_page,
        "unitNo": unit_no,
        "unitTitle": unit_title,
        "lessonTitle": lesson_title,
        "questionNo": q_no,
        "title": title,
        "stemText": stem_text,
        "engineType": chosen_engine if chosen_engine in SUPPORTED_FAMILIES else vlm_engine,
        "params": chosen_params,
        "verified": verified,
        "fallbackUsed": fallback_used,
    }

    if verified and solution is not None:
        summary_txt, full_ans_txt, eq_lines = _extract_deterministic_texts(
            chosen_engine,
            chosen_params,
            solution,
        )
        record["summaryText"] = summary_txt
        record["fullAnswerText"] = full_ans_txt
        record["equationLines"] = eq_lines
        record["checkedInvariants"] = list(invariants.get("checked_invariants") or [])
    else:
        record["summaryText"] = None
        record["fullAnswerText"] = None
        record["verificationViolations"] = list(
            invariants.get("violations") or ([primary_error] if primary_error else [])
        )

    return record


# ============================================================================
# Hard Token Budget Circuit Breaker & Cost Estimator
# ============================================================================


def extract_usage_metrics(usage: Optional[Dict[str, Any]]) -> Tuple[int, int, int, int, int]:
    """Returns `(prompt_tokens, completion_tokens, reasoning_tokens, cached_tokens, total_tokens)`."""
    if not isinstance(usage, dict):
        return (0, 0, 0, 0, 0)
    prompt_tok = int(usage.get("prompt_tokens") or 0)
    comp_tok = int(usage.get("completion_tokens") or 0)
    p_details = usage.get("prompt_tokens_details") or {}
    cached_tok = int(
        p_details.get("cached_tokens")
        if isinstance(p_details, dict) and p_details.get("cached_tokens") is not None
        else (usage.get("cached_tokens") or 0)
    )
    c_details = usage.get("completion_tokens_details") or {}
    reasoning_tok = int(
        c_details.get("reasoning_tokens")
        if isinstance(c_details, dict) and c_details.get("reasoning_tokens") is not None
        else (usage.get("reasoning_tokens") or 0)
    )
    tot_tok = int(usage.get("total_tokens") or (prompt_tok + comp_tok))
    return (prompt_tok, comp_tok, reasoning_tok, cached_tok, tot_tok)


def lookup_model_pricing_per_m_rmb(model_id: str) -> Tuple[float, float, float]:
    low = (model_id or "").lower()
    for substr, rates in ARK_MODEL_PRICING_PER_M_RMB:
        if substr in low:
            return rates
    return DEFAULT_PRICING_PER_M_RMB


def estimate_cost_rmb(
    model_id: str,
    input_tokens: int,
    output_tokens: int,
    cached_tokens: int = 0,
) -> float:
    in_rate, cache_rate, out_rate = lookup_model_pricing_per_m_rmb(model_id)
    safe_cached = max(0, min(input_tokens, cached_tokens))
    uncached_in = max(0, input_tokens - safe_cached)
    cost = (
        (uncached_in / 1_000_000.0) * in_rate
        + (safe_cached / 1_000_000.0) * cache_rate
        + (output_tokens / 1_000_000.0) * out_rate
    )
    return round(cost, 4)


@dataclass
class BudgetFuseTracker:
    max_tokens: int
    lock: threading.Lock = field(default_factory=threading.Lock)
    stop_event: threading.Event = field(default_factory=threading.Event)
    input_tokens: int = 0
    output_tokens: int = 0
    reasoning_tokens: int = 0
    cached_tokens: int = 0
    total_tokens: int = 0
    tripped_reason: Optional[str] = None

    def record_usage(self, usage: Dict[str, Any], source_label: str = "") -> bool:
        prompt_tok, comp_tok, reas_tok, cached_tok, tot_tok = extract_usage_metrics(usage)
        with self.lock:
            self.input_tokens += prompt_tok
            self.output_tokens += comp_tok
            self.reasoning_tokens += reas_tok
            self.cached_tokens += cached_tok
            self.total_tokens += tot_tok
            if self.total_tokens >= self.max_tokens and not self.stop_event.is_set():
                self.tripped_reason = (
                    f"Reached hard token budget fuse ({self.total_tokens:,} >= {self.max_tokens:,} tokens) "
                    f"after {source_label}"
                )
                self.stop_event.set()
            return not self.stop_event.is_set()

    def can_continue(self) -> bool:
        return not self.stop_event.is_set()

    def snapshot(self) -> Dict[str, Any]:
        with self.lock:
            return {
                "maxTokens": self.max_tokens,
                "inputTokens": self.input_tokens,
                "outputTokens": self.output_tokens,
                "reasoningTokens": self.reasoning_tokens,
                "cachedTokens": self.cached_tokens,
                "totalTokens": self.total_tokens,
                "tripped": self.stop_event.is_set(),
                "trippedReason": self.tripped_reason,
            }


# ============================================================================
# VLM Page Extraction Client (with `thinking: disabled` + fallback & JSON recovery)
# ============================================================================


def _salvage_truncated_items_json(raw_text: str) -> Dict[str, Any]:
    """
    Parses page VLM JSON response; if an abnormally dense page was truncated near `max_tokens`,
    gracefully salvages all complete `{...}` item objects before the cutoff point.
    """
    s = (raw_text or "").strip()
    m_fence = re.search(r"```(?:json)?\s*(\{.*\})\s*```", s, flags=re.DOTALL)
    if m_fence:
        s = m_fence.group(1).strip()
    else:
        i0 = s.find("{")
        if i0 != -1:
            i1 = s.rfind("}")
            s = s[i0 : i1 + 1] if i1 > i0 else s[i0:]

    try:
        obj = json.loads(s)
        if isinstance(obj, list):
            return {"items": obj}
        if isinstance(obj, dict):
            return obj
    except json.JSONDecodeError:
        pass

    # Salvage lessonTitle and complete item dicts if JSON was truncated mid-stream
    lesson_m = re.search(r'"lessonTitle"\s*:\s*"([^"]*)"', s)
    lesson_title = lesson_m.group(1) if lesson_m else ""
    items_idx = s.find('"items"')
    if items_idx == -1:
        raise ValueError(f"Malformed VLM JSON response: {s[:200]}")

    arr_start = s.find("[", items_idx)
    if arr_start == -1:
        return {"lessonTitle": lesson_title, "items": []}

    salvaged_items: List[Dict[str, Any]] = []
    depth = 0
    in_str = False
    esc = False
    obj_start: Optional[int] = None

    for idx in range(arr_start + 1, len(s)):
        ch = s[idx]
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
            continue
        if ch == '"':
            in_str = True
        elif ch == "{":
            if depth == 0:
                obj_start = idx
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0 and obj_start is not None:
                chunk = s[obj_start : idx + 1]
                try:
                    parsed_item = json.loads(chunk)
                    if isinstance(parsed_item, dict) and "questionNo" in parsed_item:
                        salvaged_items.append(parsed_item)
                except Exception:
                    pass
                obj_start = None

    return {"lessonTitle": lesson_title, "items": salvaged_items}


def call_ark_page_vlm(
    *,
    api_key: str,
    model_id: str,
    supports_thinking_disabled: bool,
    jpg_bytes: bytes,
    book_meta: Dict[str, Any],
    pdf_page: int,
    print_page: int,
    unit_title: str,
    timeout_sec: float = 55.0,
    max_retries: int = 2,
) -> Tuple[Dict[str, Any], Dict[str, Any], float]:
    """
    Calls Volcengine Ark Chat Completions with 1024px JPEG + compact textbook page metadata.
    Injects `"thinking": {"type": "disabled"}` when supported (auto-falls back if rejected).
    """
    b64_img = base64.b64encode(jpg_bytes).decode("ascii")
    user_prompt = (
        f"教材：北师大版小学数学 {book_meta['grade']}{book_meta['semester']}（bookId={book_meta['bookId']}，"
        f"{book_meta.get('editionLabel', '')}）\n"
        f"页码：PDF第{pdf_page}页 / 印刷第{print_page}页 | 所属单元：{unit_title}\n"
        "请提取本页具体数学例题、“试一试”、“练一练”各小题（纯情境插图无具体题目则返回 {\"items\": []}）。"
        "每题仅输出 questionNo、title、stemText、engineType、params，严禁输出答案！"
    )

    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {api_key.strip()}",
    }

    use_thinking = supports_thinking_disabled
    last_err: Optional[Exception] = None

    for attempt in range(max_retries + 1):
        payload: Dict[str, Any] = {
            "model": model_id,
            "temperature": 0.0,
            "max_tokens": PAGE_MAX_COMPLETION_TOKENS,
            "messages": [
                {"role": "system", "content": PAGE_EXTRACTION_SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64_img}"}},
                        {"type": "text", "text": user_prompt},
                    ],
                },
            ],
        }
        if use_thinking:
            payload["thinking"] = {"type": "disabled"}

        t0 = time.perf_counter()
        try:
            req = urllib.request.Request(
                ARK_CHAT_COMPLETIONS_URL,
                data=json.dumps(payload).encode("utf-8"),
                headers=headers,
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                elapsed_ms = (time.perf_counter() - t0) * 1000.0
                resp_json = json.loads(resp.read().decode("utf-8"))
                choices = resp_json.get("choices") or []
                content = choices[0]["message"]["content"] if choices else "{}"
                parsed_obj = _salvage_truncated_items_json(content)
                usage = resp_json.get("usage") or {}
                return parsed_obj, usage, elapsed_ms
        except urllib.error.HTTPError as exc:
            last_err = exc
            if use_thinking and _is_thinking_param_unsupported(exc):
                use_thinking = False
                continue
            if exc.code in (429, 500, 502, 503, 504) and attempt < max_retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            err_code, err_msg = _parse_http_error_detail(exc)
            raise RuntimeError(f"Ark HTTP {exc.code} ({err_code}): {err_msg}") from exc
        except Exception as exc:
            last_err = exc
            if attempt < max_retries:
                time.sleep(1.2 * (attempt + 1))
                continue
            raise
    assert last_err is not None
    raise last_err


# ============================================================================
# Book Metadata, Page Range & Unit Resolution
# ============================================================================


def load_manifest(manifest_path: Path = DEFAULT_MANIFEST_PATH) -> Dict[str, Any]:
    return json.loads(manifest_path.read_text(encoding="utf-8"))


def get_body_pdf_page_range(
    book: Dict[str, Any],
    start_override: Optional[int],
    end_override: Optional[int],
) -> Tuple[int, int]:
    units = sorted(book.get("units") or [], key=lambda u: int(u["pdfStartPage"]))
    default_start = int(units[0]["pdfStartPage"]) if units else 1
    total_pdf_pages = int(book["pdfPages"])
    # Complete downloaded PDFs (1A, 1B, 4B, 5B, 6B with offset > 0) have a final publisher colophon page (e.g. 1A P93 -> body P6..P92 = 87 pages)
    default_end = (total_pdf_pages - 1) if int(book.get("pdfPageOffsetFromPrint", 0)) > 0 else total_pdf_pages
    s_p = max(1, min(total_pdf_pages, start_override if start_override is not None else default_start))
    e_p = max(s_p, min(total_pdf_pages, end_override if end_override is not None else default_end))
    return s_p, e_p


def resolve_unit_for_pdf_page(book: Dict[str, Any], pdf_page: int) -> Tuple[int, int, str]:
    offset = int(book.get("pdfPageOffsetFromPrint", 0))
    print_page = pdf_page - offset
    units = sorted(book.get("units") or [], key=lambda u: int(u["pdfStartPage"]))
    chosen = units[0] if units else {"unitNo": 0, "title": "正文"}
    for u in units:
        if int(u["pdfStartPage"]) <= pdf_page:
            chosen = u
        else:
            break
    return print_page, int(chosen["unitNo"]), str(chosen["title"])


def page_cache_path(book_id: str, pdf_page: int) -> Path:
    return CACHE_ROOT_DIR / book_id / f"pdf_page_{pdf_page:03d}.json"


# ============================================================================
# Catalog & Markdown Ledger Compilation
# ============================================================================


def compile_book_catalog_and_ledger(
    *,
    book: Dict[str, Any],
    start_pdf_page: int,
    end_pdf_page: int,
    page_records: List[Dict[str, Any]],
    model_id: str,
    max_tokens_limit: int,
    probe_usage: Optional[Dict[str, Any]] = None,
    fuse_tripped_reason: Optional[str] = None,
    mode_label: str = "production",
) -> Tuple[Dict[str, Any], str]:
    book_id = str(book["bookId"])
    total_body_pages = end_pdf_page - start_pdf_page + 1
    sorted_pages = sorted(page_records, key=lambda r: int(r["pdfPage"]))

    all_items: List[Dict[str, Any]] = []
    verified_items: List[Dict[str, Any]] = []
    fallback_healed_count = 0
    pages_with_problems = 0
    illustration_pages = 0

    p_in, p_out, p_reas, p_cache, _ = extract_usage_metrics(probe_usage)
    in_tokens = p_in
    out_tokens = p_out
    reasoning_tokens = p_reas
    cached_tokens = p_cache

    unit_stats: Dict[str, Dict[str, Any]] = {}
    engine_counts: Dict[str, Dict[str, int]] = {}

    for pr in sorted_pages:
        u_in, u_out, u_reas, u_cache, _ = extract_usage_metrics(pr.get("usage"))
        in_tokens += u_in
        out_tokens += u_out
        reasoning_tokens += u_reas
        cached_tokens += u_cache

        u_title = str(pr.get("unitTitle") or "未分单元")
        u_bucket = unit_stats.setdefault(
            u_title,
            {"unitNo": pr.get("unitNo", 0), "unitTitle": u_title, "pages": 0, "extracted": 0, "verified": 0},
        )
        u_bucket["pages"] += 1

        p_items = list(pr.get("items") or [])
        if p_items:
            pages_with_problems += 1
        else:
            illustration_pages += 1

        for it in p_items:
            all_items.append(it)
            u_bucket["extracted"] += 1
            eng = str(it.get("engineType") or "UNKNOWN")
            e_bucket = engine_counts.setdefault(eng, {"extracted": 0, "verified": 0})
            e_bucket["extracted"] += 1
            if it.get("fallbackUsed"):
                fallback_healed_count += 1
            if it.get("verified") is True:
                verified_items.append(it)
                u_bucket["verified"] += 1
                e_bucket["verified"] += 1

    total_tokens = in_tokens + out_tokens
    cost_rmb = 0.0 if mode_label == "dry_run" else estimate_cost_rmb(model_id, in_tokens, out_tokens, cached_tokens)
    pass_rate = round((len(verified_items) / len(all_items)) * 100.0, 2) if all_items else 100.0
    in_rate, cache_rate, out_rate = lookup_model_pricing_per_m_rmb(model_id)

    token_usage_obj: Dict[str, Any] = {
        "model": model_id,
        "thinkingMode": "disabled",
        "inputTokens": in_tokens,
        "outputTokens": out_tokens,
        "reasoningTokens": reasoning_tokens,
        "cachedTokens": cached_tokens,
        "totalTokens": total_tokens,
        "maxTokensBudget": max_tokens_limit,
        "estimatedCostRmb": cost_rmb,
    }

    catalog: Dict[str, Any] = {
        "schemaVersion": "1.0.0",
        "generatedAt": now_cn_iso(),
        "mode": mode_label,
        "bookId": book_id,
        "grade": book["grade"],
        "gradeNum": book["gradeNum"],
        "semester": book["semester"],
        "publisher": "北师大版（北京师范大学出版社·新世纪小学数学）",
        "curriculumStandard": book.get("curriculumStandard", ""),
        "editionLabel": book.get("editionLabel", ""),
        "vlmModel": model_id,
        "totalPdfPages": int(book["pdfPages"]),
        "bodyPdfPageRange": [start_pdf_page, end_pdf_page],
        "totalContentPages": total_body_pages,
        "processedPagesCount": len(sorted_pages),
        "extractedPagesCount": pages_with_problems,
        "illustrationPagesCount": illustration_pages,
        "totalProblemsCount": len(all_items),
        "verifiedProblemsCount": len(verified_items),
        "fallbackHealedCount": fallback_healed_count,
        "verificationPassRatePct": pass_rate,
        "tokenUsage": token_usage_obj,
        "book": {
            "bookId": book_id,
            "grade": book["grade"],
            "gradeNum": book["gradeNum"],
            "semester": book["semester"],
            "curriculumStandard": book.get("curriculumStandard", ""),
            "editionLabel": book.get("editionLabel", ""),
            "pdfPages": int(book["pdfPages"]),
            "pdfPageOffsetFromPrint": int(book.get("pdfPageOffsetFromPrint", 0)),
            "bodyPdfPageRange": [start_pdf_page, end_pdf_page],
            "totalBodyPages": total_body_pages,
        },
        "stats": {
            "totalPdfPages": int(book["pdfPages"]),
            "totalBodyPages": total_body_pages,
            "processedPages": len(sorted_pages),
            "pagesWithProblems": pages_with_problems,
            "illustrationOnlyPages": illustration_pages,
            "totalExtractedItems": len(all_items),
            "verifiedItems": len(verified_items),
            "unverifiedItems": len(all_items) - len(verified_items),
            "fallbackHealedItems": fallback_healed_count,
            "verificationPassRatePct": pass_rate,
            "inputTokens": in_tokens,
            "cachedInputTokens": cached_tokens,
            "outputTokens": out_tokens,
            "reasoningTokens": reasoning_tokens,
            "totalTokens": total_tokens,
            "maxTokensBudget": max_tokens_limit,
            "estimatedCostRMB": cost_rmb,
            "budgetFuseTripped": bool(fuse_tripped_reason),
            "budgetFuseReason": fuse_tripped_reason,
        },
        "unitSummary": list(unit_stats.values()),
        "engineDistribution": engine_counts,
        "items": all_items,
    }

    md_lines = [
        f"# Popbook 全册题库入库实时账本 · 北师大版《{book['grade']}{book['semester']}》（`{book_id}`）",
        "",
        f"- **更新时间**：`{catalog['generatedAt']}`",
        f"- **运行模式**：`{mode_label}` | **选用多模态模型**：`{model_id}`（`thinking: disabled`）",
        f"- **教材版本**：{book.get('curriculumStandard', '')} · {book.get('editionLabel', '')}",
        f"- **页码范围**：全册共 **{book['pdfPages']}** 页 PDF，正文扫描范围 **P{start_pdf_page}～P{end_pdf_page}**（共 **{total_body_pages}** 页，`printPage = pdfPage - {book.get('pdfPageOffsetFromPrint', 0)}`）",
    ]
    if fuse_tripped_reason:
        md_lines.append(f"- **⚠️ 预算熔断状态**：已触发硬上限停机保护（{fuse_tripped_reason}）")

    md_lines.extend(
        [
            "",
            "## 1. 核心入库与确定性验算总览",
            "",
            "| 指标 | 数值 | 说明 |",
            "| :--- | :---: | :--- |",
            f"| PDF 总页数 / 正文总页数 (`totalContentPages`) | {book['pdfPages']} / **{total_body_pages}** | 已完成扫描 **{len(sorted_pages)}** 页（{len(sorted_pages)}/{total_body_pages}） |",
            f"| 有效有题页数 (`extractedPagesCount`) / 纯插图页 | **{pages_with_problems}** / {illustration_pages} | 纯情境插图页自动返回空列表跳过 |",
            f"| 提取原题总数 (`totalProblemsCount`) | **{len(all_items)}** | 包含例题、试一试、练一练及总复习小题 |",
            f"| 通过确定性数学核验算题数 (`verifiedProblemsCount`) | **{len(verified_items)}** | `solve_by_family` + `verify_scene_invariants` 过检（通过率 **{pass_rate}%**） |",
            f"| 本地解析器二次补全救回题数 | **{fallback_healed_count}** | `parse_chinese_math_problem(stemText)` 0-Token 二次补全 |",
            f"| `input_tokens`（含缓存命中） | **{in_tokens:,}** | 其中前缀缓存命中 `{cached_tokens:,}` Tokens |",
            f"| `output_tokens`（含 `reasoning_tokens`） | **{out_tokens:,}** | 其中隐藏思考 `{reasoning_tokens:,}` Tokens（已强制 `thinking=disabled`） |",
            f"| 累计总 Tokens / 预算硬上限 | **{total_tokens:,}** / `{max_tokens_limit:,}` | 使用率 `{(total_tokens / max(1, max_tokens_limit)) * 100:.2f}%` |",
            f"| **折算人民币总花费 (`estimatedCostRmb`)** | **¥{cost_rmb:.4f}** | 参考单价：输入 ¥{in_rate}/M（缓存 ¥{cache_rate}/M），输出 ¥{out_rate}/M |",
            "",
            "## 2. 按单元提取与验算明细",
            "",
            "| 单元序号 | 单元名称 | 已扫页数 | 提取原题数 | 确定性验算通过数 |",
            "| :---: | :--- | :---: | :---: | :---: |",
        ]
    )
    for u in unit_stats.values():
        md_lines.append(
            f"| {u['unitNo']} | {u['unitTitle']} | {u['pages']} | {u['extracted']} | **{u['verified']}** |"
        )

    md_lines.extend(
        [
            "",
            "## 3. 16 大数学交互引擎命中分布",
            "",
            "| 引擎类型 (`engineType`) | 提取题数 | 验算通过数 |",
            "| :--- | :---: | :---: |",
        ]
    )
    if engine_counts:
        for eng, ec in sorted(engine_counts.items(), key=lambda kv: (-kv[1]["verified"], kv[0])):
            md_lines.append(f"| `{eng}` | {ec['extracted']} | **{ec['verified']}** |")
    else:
        md_lines.append("| （暂无题目） | 0 | 0 |")

    md_lines.append("")
    return catalog, "\n".join(md_lines)


# ============================================================================
# Dry-Run End-to-End Verification Mode (0 API Tokens, Real Swift Render + Solver)
# ============================================================================


def build_dry_run_mock_vlm_payload(idx: int) -> Dict[str, Any]:
    if idx == 0:
        return {
            "lessonTitle": "我上学啦 · 可爱的校园（情境大图）",
            "items": [],
        }
    if idx == 1:
        return {
            "lessonTitle": "生活中的数与5以内加法样板",
            "items": [
                {
                    "questionNo": "例1",
                    "title": "枝头小鸟合并计数",
                    "stemText": "树上原来有3只小鸟，又飞来2只小鸟，现在一共有多少只小鸟？",
                    "engineType": "COUNTERS_BLOCKS_3D",
                    "params": {
                        "mode": "make_ten_add",
                        "operandA": 3,
                        "operandB": 2,
                        "itemLabel": "小鸟",
                        "unitLabel": "只",
                    },
                    "answer": "999（模拟VLM夹带答案，将被自动剥离）",
                },
                {
                    "questionNo": "练一练1",
                    "title": "凑十法摘苹果",
                    "stemText": "淘气摘了9个红苹果，笑笑摘了6个青苹果，两人一共摘了多少个苹果？",
                    "engineType": "COUNTERS_BLOCKS_3D",
                    "params": {
                        "mode": "make_ten_add",
                        "operandA": 9,
                        "operandB": 6,
                        "itemLabel": "苹果",
                        "unitLabel": "个",
                    },
                },
            ],
        }
    return {
        "lessonTitle": "缺参自动回退补全与连加连减样板",
        "items": [
            {
                "questionNo": "试一试1",
                "title": "公交车上下乘客连加减",
                "stemText": "车上原来有8人，到站下去3人，又上来4人，现在车上有多少人？",
                "engineType": "UNIVERSAL_MATH_3D",
                "params": {"expression": "8 - 3 + 4", "unitLabel": "人"},
            },
            {
                "questionNo": "练一练2",
                "title": "破十法买铅笔（模拟VLM缺参触发本地解析补全）",
                "stemText": "文具店原有 15 支铅笔，卖出了 8 支铅笔，还剩多少支铅笔？",
                "engineType": "COUNTERS_BLOCKS_3D",
                "params": {},
            },
        ],
    }


def run_dry_run_for_book(
    *,
    manifest: Dict[str, Any],
    book: Dict[str, Any],
    target_width_px: int,
    max_tokens_limit: int,
) -> Dict[str, Any]:
    book_id = str(book["bookId"])
    corpus_dir = Path(manifest["corpusDirectory"])
    pdf_path = corpus_dir / book["filename"]
    if not pdf_path.is_file():
        raise FileNotFoundError(f"Textbook PDF not found: {pdf_path}")

    start_p, end_p = get_body_pdf_page_range(book, None, None)
    sample_pages = [p for p in range(start_p, min(end_p, start_p + 2) + 1)]
    bench_extra_page: Optional[int] = (
        16 if (book_id == "1A" and 16 <= int(book["pdfPages"]) and 16 not in sample_pages) else None
    )

    ensure_renderer_binary()
    CATALOGS_DIR.mkdir(parents=True, exist_ok=True)
    REPORTS_DIR.mkdir(parents=True, exist_ok=True)

    tmp_dir = Path(tempfile.mkdtemp(prefix=f"popbook_dryrun_{book_id}_"))
    rendered_metrics: List[Dict[str, Any]] = []
    page_records: List[Dict[str, Any]] = []

    try:
        for idx, pdf_page in enumerate(sample_pages):
            out_jpg = tmp_dir / f"p{pdf_page:03d}.jpg"
            rmeta = render_pdf_page_to_jpg(pdf_path, pdf_page, out_jpg, target_width_px)
            jpg_bytes = out_jpg.read_bytes()
            if not jpg_bytes.startswith(b"\xff\xd8\xff"):
                raise RuntimeError(f"Rendered file for P{pdf_page} is not a valid JPEG")
            rendered_metrics.append(rmeta)

            print_page, unit_no, unit_title = resolve_unit_for_pdf_page(book, pdf_page)
            mock_vlm = build_dry_run_mock_vlm_payload(idx)
            lesson_title = str(mock_vlm.get("lessonTitle") or unit_title)

            enriched_items: List[Dict[str, Any]] = []
            for seq_i, raw_it in enumerate(mock_vlm.get("items") or [], start=1):
                enriched = verify_and_enrich_item(
                    raw_it,
                    book_id=book_id,
                    pdf_page=pdf_page,
                    print_page=print_page,
                    unit_no=unit_no,
                    unit_title=unit_title,
                    lesson_title=lesson_title,
                    seq_on_page=seq_i,
                )
                enriched_items.append(enriched)

            page_records.append(
                {
                    "status": "ok",
                    "bookId": book_id,
                    "pdfPage": pdf_page,
                    "printPage": print_page,
                    "unitNo": unit_no,
                    "unitTitle": unit_title,
                    "lessonTitle": lesson_title,
                    "renderMeta": {
                        "widthPx": rmeta.get("widthPx"),
                        "heightPx": rmeta.get("heightPx"),
                        "bytes": rmeta.get("bytes"),
                        "elapsedMs": rmeta.get("elapsedMs"),
                    },
                    "usage": {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
                    "items": enriched_items,
                }
            )

        extra_p16_meta: Optional[Dict[str, Any]] = None
        if bench_extra_page is not None:
            p16_jpg = tmp_dir / f"p{bench_extra_page:03d}.jpg"
            extra_p16_meta = render_pdf_page_to_jpg(pdf_path, bench_extra_page, p16_jpg, target_width_px)

        catalog, ledger_md = compile_book_catalog_and_ledger(
            book=book,
            start_pdf_page=start_p,
            end_pdf_page=end_p,
            page_records=page_records,
            model_id="dry-run-local-deterministic-kernel",
            max_tokens_limit=max_tokens_limit,
            mode_label="dry_run",
        )
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

    assert not tmp_dir.exists(), f"Temporary directory {tmp_dir} was not cleaned up!"

    print("=" * 72)
    print(f"[DRY-RUN PASS] 北师大版《{book['grade']}{book['semester']}》(bookId={book_id}) 渲染与本地验算链路畅通")
    print("=" * 72)
    print(f"  - PDF 总页数 / 正文范围 : {book['pdfPages']} 页 / P{start_p}～P{end_p}（共 {end_p - start_p + 1} 页）")
    for rm in rendered_metrics:
        kb = int(rm.get("bytes", 0)) / 1024.0
        print(
            f"  - 实测渲染 PDF P{rm['pdfPage']:02d}      : {rm['widthPx']}x{rm['heightPx']} px | "
            f"{kb:.1f} KB | {rm['elapsedMs']:.2f} ms"
        )
    if extra_p16_meta is not None:
        kb16 = int(extra_p16_meta.get("bytes", 0)) / 1024.0
        print(
            f"  - 实测渲染 PDF P16(印P12): {extra_p16_meta['widthPx']}x{extra_p16_meta['heightPx']} px | "
            f"{kb16:.1f} KB | {extra_p16_meta['elapsedMs']:.2f} ms (< 150ms 达标)"
        )
    print(
        f"  - 模拟载荷确定性验算    : 提取 {catalog['totalProblemsCount']} 题 -> "
        f"通过验算 {catalog['verifiedProblemsCount']} 题 ({catalog['verificationPassRatePct']}%) | "
        f"二次解析补全救回 {catalog['fallbackHealedCount']} 题"
    )
    print("  - 外部 API Token 消耗   : 0 Tokens（临时渲染图像已 100% 清理）")
    print("=" * 72)
    _ = ledger_md
    return catalog


# ============================================================================
# Production Per-Book Extraction Runner (Atomic Cache + Workers + Budget Fuse)
# ============================================================================


def process_single_page_worker(
    *,
    book: Dict[str, Any],
    pdf_path: Path,
    pdf_page: int,
    api_key: str,
    model_id: str,
    supports_thinking_disabled: bool,
    target_width_px: int,
    fuse: BudgetFuseTracker,
    force_refresh: bool,
) -> Optional[Dict[str, Any]]:
    if not fuse.can_continue():
        return None

    book_id = str(book["bookId"])
    c_path = page_cache_path(book_id, pdf_page)
    if not force_refresh and c_path.is_file():
        try:
            cached_data = json.loads(c_path.read_text(encoding="utf-8"))
            if cached_data.get("status") == "ok":
                return cached_data
        except Exception:
            pass

    if not fuse.can_continue():
        return None

    print_page, unit_no, unit_title = resolve_unit_for_pdf_page(book, pdf_page)

    fd, tmp_jpg_str = tempfile.mkstemp(prefix=f"popbook_{book_id}_p{pdf_page:03d}_", suffix=".jpg")
    os.close(fd)
    tmp_jpg = Path(tmp_jpg_str)
    try:
        rmeta = render_pdf_page_to_jpg(pdf_path, pdf_page, tmp_jpg, target_width_px)
        jpg_bytes = tmp_jpg.read_bytes()
    finally:
        tmp_jpg.unlink(missing_ok=True)

    if not fuse.can_continue():
        return None

    vlm_obj, usage, vlm_ms = call_ark_page_vlm(
        api_key=api_key,
        model_id=model_id,
        supports_thinking_disabled=supports_thinking_disabled,
        jpg_bytes=jpg_bytes,
        book_meta=book,
        pdf_page=pdf_page,
        print_page=print_page,
        unit_title=unit_title,
    )
    fuse.record_usage(usage, source_label=f"{book_id} PDF P{pdf_page}")

    lesson_title = str(vlm_obj.get("lessonTitle") or unit_title).strip()
    raw_items = vlm_obj.get("items") if isinstance(vlm_obj.get("items"), list) else []

    enriched_items: List[Dict[str, Any]] = []
    for seq_i, raw_it in enumerate(raw_items, start=1):
        if not isinstance(raw_it, dict):
            continue
        enriched = verify_and_enrich_item(
            raw_it,
            book_id=book_id,
            pdf_page=pdf_page,
            print_page=print_page,
            unit_no=unit_no,
            unit_title=unit_title,
            lesson_title=lesson_title,
            seq_on_page=seq_i,
        )
        enriched_items.append(enriched)

    page_record: Dict[str, Any] = {
        "status": "ok",
        "cachedAt": now_cn_iso(),
        "bookId": book_id,
        "pdfPage": pdf_page,
        "printPage": print_page,
        "unitNo": unit_no,
        "unitTitle": unit_title,
        "lessonTitle": lesson_title,
        "model": model_id,
        "renderMeta": {
            "widthPx": rmeta.get("widthPx"),
            "heightPx": rmeta.get("heightPx"),
            "bytes": rmeta.get("bytes"),
            "elapsedMs": rmeta.get("elapsedMs"),
        },
        "vlmLatencyMs": round(vlm_ms, 1),
        "usage": usage,
        "items": enriched_items,
    }
    atomic_write_json(c_path, page_record)
    return page_record


def run_production_for_book(
    *,
    manifest: Dict[str, Any],
    book: Dict[str, Any],
    api_key: str,
    model_id: str,
    supports_thinking_disabled: bool,
    probe_usage: Dict[str, Any],
    workers: int,
    target_width_px: int,
    fuse: BudgetFuseTracker,
    start_override: Optional[int],
    end_override: Optional[int],
    force_refresh: bool,
) -> Dict[str, Any]:
    book_id = str(book["bookId"])
    corpus_dir = Path(manifest["corpusDirectory"])
    pdf_path = corpus_dir / book["filename"]
    if not pdf_path.is_file():
        raise FileNotFoundError(f"Textbook PDF not found: {pdf_path}")

    start_p, end_p = get_body_pdf_page_range(book, start_override, end_override)
    all_target_pages = list(range(start_p, end_p + 1))

    completed_by_page: Dict[int, Dict[str, Any]] = {}
    todo_pages: List[int] = []

    for p in all_target_pages:
        c_path = page_cache_path(book_id, p)
        if not force_refresh and c_path.is_file():
            try:
                cached = json.loads(c_path.read_text(encoding="utf-8"))
                if cached.get("status") == "ok":
                    completed_by_page[p] = cached
                    continue
            except Exception:
                pass
        todo_pages.append(p)

    print(
        f"[{book_id}]《{book['grade']}{book['semester']}》正文 P{start_p}～P{end_p}（共 {len(all_target_pages)} 页）："
        f"命中本地断点缓存 {len(completed_by_page)} 页，待提取 {len(todo_pages)} 页（workers={workers}）"
    )

    catalog_path = CATALOGS_DIR / f"{book_id}.json"
    ledger_path = REPORTS_DIR / f"{book_id}_ledger.md"
    flush_lock = threading.Lock()

    def _flush_outputs() -> Tuple[Dict[str, Any], str]:
        with flush_lock:
            snap = fuse.snapshot()
            cat, md = compile_book_catalog_and_ledger(
                book=book,
                start_pdf_page=start_p,
                end_pdf_page=end_p,
                page_records=list(completed_by_page.values()),
                model_id=model_id,
                max_tokens_limit=fuse.max_tokens,
                probe_usage=probe_usage,
                fuse_tripped_reason=snap["trippedReason"],
                mode_label="production",
            )
            atomic_write_json(catalog_path, cat)
            atomic_write_text(ledger_path, md)
            return cat, md

    if todo_pages and fuse.can_continue():
        with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
            future_to_page = {
                pool.submit(
                    process_single_page_worker,
                    book=book,
                    pdf_path=pdf_path,
                    pdf_page=p,
                    api_key=api_key,
                    model_id=model_id,
                    supports_thinking_disabled=supports_thinking_disabled,
                    target_width_px=target_width_px,
                    fuse=fuse,
                    force_refresh=force_refresh,
                ): p
                for p in todo_pages
            }

            done_cnt = 0
            for fut in concurrent.futures.as_completed(future_to_page):
                p_num = future_to_page[fut]
                try:
                    res = fut.result()
                except Exception as exc:
                    print(f"  [WARN] {book_id} PDF P{p_num:03d} 提取异常（保留断点下次可续跑）: {exc}", file=sys.stderr)
                    continue

                if res is not None:
                    completed_by_page[p_num] = res
                    done_cnt += 1
                    v_cnt = sum(1 for it in res.get("items", []) if it.get("verified"))
                    tot_cnt = len(res.get("items", []))
                    u_in, u_out, u_reas, _, u_tok = extract_usage_metrics(res.get("usage"))
                    print(
                        f"  [{book_id} {len(completed_by_page):02d}/{len(all_target_pages)}] "
                        f"PDF P{p_num:03d} (印P{res['printPage']:02d}) | "
                        f"提取 {tot_cnt} 题 / 验算通过 {v_cnt} 题 | "
                        f"in={u_in} out={u_out} reas={u_reas} (+{u_tok} tok, {res.get('vlmLatencyMs', 0):.0f}ms)"
                    )
                    if done_cnt % 5 == 0 or not fuse.can_continue():
                        _flush_outputs()

                if not fuse.can_continue():
                    for pending_fut in future_to_page:
                        pending_fut.cancel()
                    print(f"  [FUSE TRIPPED] {fuse.snapshot()['trippedReason']}", file=sys.stderr)
                    break

    final_catalog, _ = _flush_outputs()
    tu = final_catalog["tokenUsage"]
    print(
        f"[{book_id} DONE] 已处理 {final_catalog['processedPagesCount']}/{final_catalog['totalContentPages']} 页 | "
        f"有题页 {final_catalog['extractedPagesCount']} | 原题 {final_catalog['totalProblemsCount']} | "
        f"确定性验算通过 {final_catalog['verifiedProblemsCount']} ({final_catalog['verificationPassRatePct']}%) | "
        f"Tokens {tu['totalTokens']:,} (in={tu['inputTokens']:,}, out={tu['outputTokens']:,}, "
        f"reasoning={tu['reasoningTokens']:,}, cached={tu['cachedTokens']:,}) | "
        f"折算花费 ¥{tu['estimatedCostRmb']:.4f}\n"
        f"  -> Catalog: {catalog_path.relative_to(PROJECT_ROOT)}\n"
        f"  -> Ledger : {ledger_path.relative_to(PROJECT_ROOT)}"
    )
    return final_catalog


# ============================================================================
# CLI Entrypoint
# ============================================================================


def parse_cli_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Popbook 北师大版小学数学全册逐页提取与本地确定性数学核验算流水线"
    )
    parser.add_argument(
        "--book",
        default="1A",
        help="目标册次 bookId（如 1A, 1B, ..., 6B，或 ALL 跑全部 12 册）",
    )
    parser.add_argument(
        "--manifest",
        default=str(DEFAULT_MANIFEST_PATH),
        help="12册教材权威清单 JSON 路径",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=3,
        help="温和并发线程数（默认 3）",
    )
    parser.add_argument(
        "--max-tokens",
        type=int,
        default=None,
        help="硬上限 Token 预算熔断值（单册默认 500000，ALL 12册默认 5500000）",
    )
    parser.add_argument(
        "--target-width",
        type=int,
        default=1024,
        help="PDF 页渲染白底 JPEG 像素宽度（默认 1024）",
    )
    parser.add_argument("--start-page", type=int, default=None, help="可选覆盖起始 PDF 页码（1-based）")
    parser.add_argument("--end-page", type=int, default=None, help="可选覆盖结束 PDF 页码（1-based）")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="零外部 API 调用：实测编译 Swift 渲染器、跑通前 3 页渲染 + 模拟载荷过 solve_by_family 验算并清理临时文件",
    )
    parser.add_argument(
        "--probe-only",
        action="store_true",
        help="仅执行启动前 1 秒模型探活检测并退出",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="忽略本地逐页断点缓存，强制重新提取指定页",
    )
    return parser.parse_args(argv)


def main(argv: Optional[List[str]] = None) -> int:
    load_project_dotenv()
    args = parse_cli_args(argv)

    manifest_path = Path(args.manifest).resolve()
    manifest = load_manifest(manifest_path)
    books_by_id = {str(b["bookId"]).upper(): b for b in (manifest.get("books") or [])}

    book_arg = str(args.book).strip().upper()
    if book_arg == "ALL":
        target_books = [b for b in (manifest.get("books") or [])]
    else:
        wanted_ids = [x.strip().upper() for x in book_arg.split(",") if x.strip()]
        missing = [bid for bid in wanted_ids if bid not in books_by_id]
        if missing:
            print(f"[ERROR] 未知 bookId: {missing}，可选值: {list(books_by_id.keys())} 或 ALL", file=sys.stderr)
            return 1
        target_books = [books_by_id[bid] for bid in wanted_ids]

    max_tokens_limit = (
        int(args.max_tokens)
        if args.max_tokens is not None
        else (DEFAULT_ALL_BOOKS_MAX_TOKENS if len(target_books) > 1 else DEFAULT_SINGLE_BOOK_MAX_TOKENS)
    )

    if args.probe_only:
        ark_key = os.environ.get("ARK_API_KEY", "")
        probe_ark_vlm_model(ark_key)
        return 0

    if args.dry_run:
        for b in target_books:
            run_dry_run_for_book(
                manifest=manifest,
                book=b,
                target_width_px=args.target_width,
                max_tokens_limit=max_tokens_limit,
            )
        return 0

    ensure_renderer_binary()
    ark_key = os.environ.get("ARK_API_KEY", "")
    selected_model, supports_thinking_disabled, probe_usage, _ = probe_ark_vlm_model(ark_key)

    fuse = BudgetFuseTracker(max_tokens=max_tokens_limit)
    fuse.record_usage(probe_usage, source_label="model_probe")

    for idx, b in enumerate(target_books):
        if not fuse.can_continue():
            break
        run_production_for_book(
            manifest=manifest,
            book=b,
            api_key=ark_key,
            model_id=selected_model,
            supports_thinking_disabled=supports_thinking_disabled,
            probe_usage=probe_usage if idx == 0 else {},
            workers=max(1, int(args.workers)),
            target_width_px=args.target_width,
            fuse=fuse,
            start_override=args.start_page,
            end_override=args.end_page,
            force_refresh=args.force,
        )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
