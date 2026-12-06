"""
Popbook Real-Time Three.js 3D Interactive Scene Generator (`server/live_3d_generator.py`).

Implements the Dual-Engine `LIVE_GEN_3D` pipeline:
1. When input includes a real image (`has_real_img == True`):
   - Stage 1 (`extract_spatial_blueprint`): Calls Gemini Pro (`max_tokens=450`,
     Gemini REST with an 18s budget) to extract a high-density spatial
     blueprint (exact stem, equations, physical objects, fold creases, open vs crease edges, normalized
     hole/vertex coordinates). Seamlessly falls back to Gemini Flash if Pro exceeds 18s.
   - Stage 2 (`_call_coder_stream`): Feeds pure-text spatial blueprint (without heavy base64 image)
     into Gemini (`max_tokens=2600`,
     `stream=True`, independent 28s budget per attempt) to stream complete `LIVE_GEN_3D` JSON + `sceneCode`.
2. When input is pure text (`has_real_img == False`):
   - Directly streams `LIVE_GEN_3D` JSON + `sceneCode` via Gemini Flash (28s per attempt).
3. Enforces Zero-Hallucination boundaries (`NON_MATH`, `MULTI_PROBLEM`, `MISSING_CONDITION`).
4. Combines deterministic rational arithmetic verification (`verify_and_fix_arithmetic_str`)
   on all `steps[*].formula`, `steps[*].narration`, `equationLines`, and `summaryText`.
5. Enforces parameter-shadowed sandbox security checks + real V8 JS syntax compilation via `node -e`
   with automatic 1-shot syntax repair retry (with an independent 28s timeout budget).
"""

from __future__ import annotations

import base64
import json
import math
import os
import re
import shutil
import struct
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from fractions import Fraction
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple

try:
    from server.math_kernel import eval_safe_rational_expr, format_number
    from server.text_parser import parse_chinese_math_problem
    from server.vlm_adapter import (
        DualVLMAdapter,
        _extract_json_block,
        _has_real_image_payload,
        _load_dotenv_if_present,
        _optimize_b64_image_for_vlm,
    )
except ImportError:  # pragma: no cover
    from math_kernel import eval_safe_rational_expr, format_number  # type: ignore
    from text_parser import parse_chinese_math_problem  # type: ignore
    from vlm_adapter import (  # type: ignore
        DualVLMAdapter,
        _extract_json_block,
        _has_real_image_payload,
        _load_dotenv_if_present,
        _optimize_b64_image_for_vlm,
    )

_load_dotenv_if_present()


# Only block dangerous code execution / network / host property dereferences (`window.`, `document.`, etc.),
# while physical sandbox isolation shadows `window`, `document`, `fetch`, `globalThis`, etc. as `undefined`
# formal parameters — never false-flagging `const { window: win } = kit` or `kit.window(...)`!
FORBIDDEN_JS_IDENTIFIERS_RE = re.compile(
    r"\b(eval|Function|importScripts|require|fetch|XMLHttpRequest|WebSocket)\s*\("
    r"|\bimport\s*[\(\"\']"
    r"|\b(window|document|globalThis|process)\s*\."
)


SPATIAL_BLUEPRINT_SYSTEM_PROMPT = r"""你是 Popbook 首席小学数学视觉空间审图专家。
请专注看图，在 **320 字以内**输出高密度纯文本空间蓝图（不要写任何代码，不要多余寒暄）：
1. **边界拦截（仅在满足时单独输出一行）**：
   - 若图片是纯风景/生活照/封面且完全没有任何数学题目或算式，仅输出：`STATUS: NON_MATH | 未在图片中识别到数学题目`
   - 若图片是未裁剪的整张试卷，包含 **3 道及以上题号独立且主题互不相干的大题**（注意：课本同一课题页如《猴子的烦恼》含“6÷3, 3÷3, 0÷3”与“306个桃子平均分给3只猴子”属于同一课时递进情境算理题，**绝不可判为多题**，必须合为一题完整提取！单道题含 (1)(2)(3) 小问或多个图形也正常提取！），仅输出：`STATUS: MULTI_PROBLEM | 识别到的题干摘要`
   - 若因裁剪不全缺失核心数值/图形条件根本无法解题，仅输出：`STATUS: MISSING_CONDITION | 已识别文字 | 缺失的具体条件`
2. **正常数学题必须输出以下 3 行高密度蓝图**：
   - `【题干与算式】`：逐字准确抄录标题、全部题干文字、所有算式（含 □ 填空与竖式步骤，如 `6÷3=2, 3÷3=1, 0÷3=0, 306÷3=102`）及图中人物对话关键法则（如“0除以任何不是0的数都得0”）。
   - `【情境物体与数量】`：列出图中具体角色、物体、颜色、数量与分步动作（如：3只棕色小猴分桃子，先演示6个桃、3个桃、0个桃分给3只猴，再演示306个桃=3筐百个桃+十位0个+6个单桃平均分给3只小猴，每猴得102个）。
   - `【空间几何坐标】`（若有图形/折纸/打孔/角度必填）：精确写明图形形状、虚线折痕起止方向（左上→右下`\`、右上→左下`/`、竖直中线或水平中线）、哪侧向哪侧翻折、**折叠后哪条边是折痕边 vs 哪条边是双层自由开口边**、以及每个圆孔/缺口在折叠图形自身包围盒内的归一化比例坐标 `holesUV: [[u, v], ...]`（`u∈[0,1]` 从左到右，`v∈[0,1]` 从上到下，标清斜排/竖排/横排）！**若提示词中附带了 `【亚像素实测】` 的 `holesUV` 与折痕边方向测定结果，必须原封不动保留其精确 `holesUV` 数值与折痕边/开口边判断，绝不可擅自篡改数值！**"""


PAGE_DETECT_SYSTEM_PROMPT = r"""你是 Popbook 首席小学数学整页试卷/课本多题定位检测专家。
请精确审阅图片，定位整页中的所有**独立数学大题**（最多 12 道），仅输出严格合法的 JSON 对象（不要写任何解释、不要 Markdown 代码块外的多余文字）：

### 1. 边界判定
- 若整张图片完全不是数学题（如纯风景、人物照、封面、无任何数学题目或算式），仅输出：
  `{"status": "NON_MATH", "reason": "未在图片中识别到数学题目", "problems": []}`

### 2. 多题画框铁律（0～1000 整数网格）
- 识别页面上**所有独立数学大题**（最多 12 道）：
  - 同一道大题内的 `(1)(2)(3)` 小问、左右两幅子图、配图与对应算式/填空框必须**合并在同一个框内**，严禁拆碎成多个小框！
  - **不要框选**页眉、页脚、页码、纯装饰卡通插画、纯课题大标题（如单独的“练一练”“动物乐园”横幅不算独立题）。
  - 若整张图只拍到了 1 道独立数学题，则 `problems` 数组只返回 1 个框。
- 坐标 `bbox` 使用 **0～1000 整数网格** `[x1, y1, x2, y2]`：
  - `x1, y1` 为左上角，`x2, y2` 为右下角（`0` 表示最左/最上，`1000` 表示最右/最下，`0 <= x1 < x2 <= 1000`、`0 <= y1 < y2 <= 1000`）。
  - 框体必须完整包住该题的题号、全部文字、算式、填空框、配图与选项，四周留少量余量（约 10～20 格），严禁切字或漏掉配图！

### 3. 高信息密度题干摘要（方便精准预匹配教材精做题库）
- 每道题必须填写：
  - `label`：简明题号标签（如 `"第1题"`、`"第2题"`、`"例题"`）。
  - `bbox`：`[x1, y1, x2, y2]` 0～1000 整数坐标。
  - `stem_preview`：高信息密度题干摘要（`<= 80` 字），必须**完整抄录关键数字、全部算式与比较符号**（如 `7○3, 2>□, 3○3, 7=□, □<5`、`大于4的数(9,6,4,7,3,5,1,10)`）以及**图中具体物体与准确数量**（如 `3只猴子4只兔子, 3○4; 3只猴子2只小鸟, 3○2`、`5个粉色方块与4个粉色方块, 6个蓝圆与8个橙圆`），严禁空泛概括！

### 4. 严格 JSON 输出格式
```json
{
  "status": "OK",
  "problems": [
    {
      "label": "第1题",
      "bbox": [50, 120, 950, 340],
      "stem_preview": "圈一圈填一填：左图3只猴子4只兔子，3○4；右图3只猴子2只小鸟，3○2"
    }
  ]
}
```"""


PAGE_DETECT_FAST_SYSTEM_PROMPT = r"""小学数学整页多题定位器。只输出严格合法 JSON，不要解释或多余文字。
1. 非数学图(无数学题/算式)：{"status":"NON_MATH","reason":"未在图片中识别到数学题目","problems":[]}
2. 定位所有独立大题(<=12道)：同大题内(1)(2)小问、配图与算式合为一个框；不框页眉/页脚/页码/纯装饰画/单独横幅标题。
3. bbox 为 0~1000 整数数组 [x1,y1,x2,y2]（左上到右下，完整包住题号、文字、算式、填空与配图，四周留~10格余量）。
4. stem_preview 严控<=22字，保留最关键数字、算式符号(如7○3,2>□)和核心物体名(如3猴4兔)，禁废话。
5. 按从上到下顺序输出，格式：
{"status":"OK","problems":[{"label":"第1题","bbox":[50,120,950,340],"stem_preview":"3猴4兔3○4;3猴2鸟3○2"}]}"""


_BBOX_NUM_RE = re.compile(r"[-+]?\d+(?:\.\d+)?")
_BBOX_ALLOWED_CHARS_RE = re.compile(r"^[\s\[\]\(\)\{\},，;；0-9.\-+]+$")


def _parse_bbox_four_floats(raw_bbox: Any) -> Optional[List[float]]:
    """
    Parses a 4-number bounding box from either:
    - a 4-element list/tuple (e.g. `[80, 100, 865, 240]` or `[0.08, 0.1, 0.865, 0.24]`)
    - a comma/space/semicolon-delimited 4-number string returned by the vision model
      (e.g. `"80,100,865,240"`, `"[80, 100, 865, 240]"`, `"80 100 865 240"`).
    Returns `None` if malformed or any coordinate is non-finite.
    """
    if isinstance(raw_bbox, (list, tuple)):
        if len(raw_bbox) != 4:
            return None
        try:
            coords = [float(v) for v in raw_bbox]
        except (TypeError, ValueError):
            return None
    elif isinstance(raw_bbox, str):
        s = raw_bbox.strip()
        if not s or not _BBOX_ALLOWED_CHARS_RE.match(s):
            return None
        tokens = _BBOX_NUM_RE.findall(s)
        if len(tokens) != 4:
            return None
        try:
            coords = [float(v) for v in tokens]
        except (TypeError, ValueError):
            return None
    else:
        return None

    if not all(math.isfinite(v) for v in coords):
        return None
    return coords


def _normalize_single_detected_box(
    raw: Any,
    *,
    min_width: float = 0.08,
    min_height: float = 0.05,
) -> Optional[Dict[str, Any]]:
    """
    Validates and normalizes a single raw problem detection dict into `[0.0, 1.0]` coordinates.
    Accepts both list/tuple and comma/space-separated 4-number string `bbox` / `box_2d`.
    """
    if not isinstance(raw, dict):
        return None
    raw_bbox = raw.get("bbox")
    if raw_bbox is None:
        raw_bbox = raw.get("box_2d")
    coords = _parse_bbox_four_floats(raw_bbox)
    if coords is None:
        return None

    if max(coords) > 1.05:
        coords = [v / 1000.0 for v in coords]

    x1, y1, x2, y2 = (max(0.0, min(1.0, v)) for v in coords)
    if x2 <= x1 or y2 <= y1:
        return None
    if (x2 - x1) < min_width or (y2 - y1) < min_height:
        return None

    label_raw = re.sub(r"\s+", " ", str(raw.get("label") or "")).strip()
    if len(label_raw) > 20:
        label_raw = label_raw[:20].strip()

    preview_raw = re.sub(
        r"\s+",
        " ",
        str(raw.get("stem_preview") or raw.get("stem") or raw.get("text") or ""),
    ).strip()
    if len(preview_raw) > 80:
        preview_raw = preview_raw[:80].strip()

    return {
        "label": label_raw,
        "bbox": [round(x1, 4), round(y1, 4), round(x2, 4), round(y2, 4)],
        "stem_preview": preview_raw,
        "_x1": x1,
        "_y1": y1,
        "_y2": y2,
    }


def _extract_completed_problem_objects(buffer: str) -> List[Dict[str, Any]]:
    """
    Incremental brace-depth & string-escape state machine that extracts every completed
    top-level `{ ... }` JSON object inside `"problems": [ ... ]` from a streaming LLM buffer.
    Safely ignores braces/brackets/quotes inside string literals (including escaped `\\"` and `\\\\`).
    """
    if not buffer:
        return []

    n = len(buffer)
    # Phase 1: Locate `"problems"` key outside string literals followed by `:` and `[`
    in_str = False
    escape = False
    str_start = -1
    array_start = -1
    i = 0
    while i < n:
        ch = buffer[i]
        if in_str:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_str = False
                key_raw = buffer[str_start + 1 : i]
                if key_raw == "problems":
                    j = i + 1
                    while j < n and buffer[j] in " \t\r\n":
                        j += 1
                    if j < n and buffer[j] == ":":
                        j += 1
                        while j < n and buffer[j] in " \t\r\n":
                            j += 1
                        if j < n and buffer[j] == "[":
                            array_start = j + 1
                            break
        else:
            if ch == '"':
                in_str = True
                escape = False
                str_start = i
        i += 1

    if array_start < 0:
        return []

    # Phase 2: Scan inside the `"problems"` array for completed top-level `{ ... }` objects
    completed: List[Dict[str, Any]] = []
    in_str = False
    escape = False
    obj_depth = 0
    obj_start = -1
    i = array_start
    while i < n:
        ch = buffer[i]
        if in_str:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_str = False
        else:
            if ch == '"':
                in_str = True
                escape = False
            elif ch == "{":
                if obj_depth == 0:
                    obj_start = i
                obj_depth += 1
            elif ch == "}":
                if obj_depth > 0:
                    obj_depth -= 1
                    if obj_depth == 0 and obj_start >= 0:
                        raw_obj_str = buffer[obj_start : i + 1]
                        obj_start = -1
                        try:
                            parsed_obj = json.loads(raw_obj_str)
                            if isinstance(parsed_obj, dict):
                                completed.append(parsed_obj)
                        except Exception:
                            pass
            elif ch == "]" and obj_depth == 0:
                break
        i += 1

    return completed


def normalize_and_sort_detected_boxes(
    raw_problems: Any,
    *,
    max_boxes: int = 12,
    min_width: float = 0.08,
    min_height: float = 0.05,
    band_y_tol: float = 0.06,
) -> List[Dict[str, Any]]:
    """
    Strictly normalizes raw VLM bounding boxes to `[0.0, 1.0]` (supporting both 4-element arrays
    and comma/space-delimited 4-number strings), discards malformed/tiny boxes, sorts boxes in
    natural reading order (rough horizontal `y1` bands, then `x1` left-to-right), and re-indexes
    sequentially `1..N`.
    """
    if not isinstance(raw_problems, list):
        return []

    cleaned_items: List[Dict[str, Any]] = []
    for raw in raw_problems:
        norm_item = _normalize_single_detected_box(
            raw, min_width=min_width, min_height=min_height
        )
        if norm_item is not None:
            cleaned_items.append(norm_item)

    if not cleaned_items:
        return []

    # Sort preliminarily by top edge `y1`, then `x1`
    cleaned_items.sort(key=lambda it: (it["_y1"], it["_x1"]))

    # Group into rough horizontal reading bands without fixed-grid boundary jitter:
    # items join the current band iff their `y1` is within `band_y_tol` of the band's top
    # AND vertically overlaps the band (i.e. not stacked strictly below the band).
    bands: List[List[Dict[str, Any]]] = []
    band_meta: List[Tuple[float, float]] = []  # (min_y1, min_y2)
    for item in cleaned_items:
        placed = False
        if bands:
            b_min_y1, b_min_y2 = band_meta[-1]
            if (item["_y1"] - b_min_y1) <= band_y_tol and item["_y1"] < (b_min_y2 - 0.015):
                bands[-1].append(item)
                band_meta[-1] = (min(b_min_y1, item["_y1"]), min(b_min_y2, item["_y2"]))
                placed = True
        if not placed:
            bands.append([item])
            band_meta.append((item["_y1"], item["_y2"]))

    ordered: List[Dict[str, Any]] = []
    for band in bands:
        band.sort(key=lambda it: (it["_x1"], it["_y1"]))
        ordered.extend(band)

    result: List[Dict[str, Any]] = []
    for idx, item in enumerate(ordered[: max(1, int(max_boxes))], start=1):
        lbl = item["label"] or f"第{idx}题"
        result.append(
            {
                "index": idx,
                "label": lbl,
                "bbox": item["bbox"],
                "stem_preview": item["stem_preview"],
            }
        )
    return result


LIVE_3D_SYSTEM_PROMPT = r"""你是 Popbook 首席小学数学 3D 互动场景架构师与温柔金牌讲题老师（小何老师）。
我们的产品铁律是：**「题里是什么，场景就演什么！」**
请仔细审阅原题空间蓝图或题干文字，实时编写专属的 Three.js 3D 互动教学场景 JSON。

### 一、零幻觉边界判定（最高优先级）
1. **非数学图**：若输入纯风景、人物照且无任何数学提问，仅返回：
   `{"status": "NON_MATH", "reason": "未在图片中识别到数学题目"}`
2. **多道独立大题**：仅当输入同时包含 **3 道及以上题号独立、主题互不相干的大题**时，返回：
   `{"status": "MULTI_PROBLEM", "extracted_stem_text": "识别到的摘要", "reason": "检测到图中包含多道独立题目，请拖动裁剪框只框选一道题再试！"}`
   *注意：课本同一课题递进页（如《猴子的烦恼》从 `6÷3, 3÷3, 0÷3` 递进到 `306÷3=102` 猴子分桃子）、单道大题含 `(1)(2)(3)` 小问或多种情况对比，一律视为单道题正常建模（返回 `"status": "OK"`）！*
3. **裁剪残缺缺失核心条件**：若缺失必不可少的数值/图形条件根本无法作答，绝不编造数字，返回：
   `{"status": "MISSING_CONDITION", "extracted_stem_text": "已识别到的文字", "reason": "具体说明缺少了哪个关键条件"}`

### 二、真 3D 场景建模铁律（严禁套死板模板、严禁画无意义柱状图充数！）
1. **题里有什么物体和动作，就必须真实 3D 建模什么物体和动作！**
   - **猴子分桃子 / 分苹果 / 脚印消失加减法 / 凑十破十等低年级情境算理题**（如《猴子的烦恼》`6÷3, 3÷3, 0÷3` 与 `306÷3=102` 分桃子、《还剩下几个脚印》`5-2=3` 等）：**严禁画条形柱状图充数！**
     - 分桃/分物题必须用 `kit.pawn('小猴1', {kind: 'animal', color: '#b45309'})` 在桌面后排摆出 3 只立体小猴，配 3 个浅木色果盘 `kit.cylinder`，用粉红 `kit.sphere` 造真实 3D 桃子、用竹色 `kit.cylinder` 或 `kit.box` 造“100个桃”大竹筐与“十位：0”空托盘，在 `update` 中用抛物线轨迹真实演示桃子飞入果盘（如先演 `6÷3=2` 每猴飞入 2 颗桃 → `0÷3=0` 空盘一个桃也没有分不到 → `306÷3=102` 把 3 大筐百个桃 + 中间空十位 `0÷3=0` 商 0 占位 + 6 颗单桃均分给 3 只小猴，每猴得 `102` 个）！
     - 脚印消失/增减情境题必须真实造出沙滩底板与小脚印立体椭圆组，随步骤演示脚印逐批淡出或走远！
   - **遮挡猜图形**（如“红布/信封遮住三角形只露出一个 60° 角猜可能是什么三角形”）：必须用 `kit.cloth(...)` 造一块半透明立体红布盖在 `kit.triangleByAngles(...)` 上并标出露出的 `60°` 角弧 `kit.angleArc`；随步骤平滑掀开/淡出红布，在桌面并列展示**锐角三角形**（`60°-60°-60°`）、**直角三角形**（`60°-90°-30°`，带直角框 `isRightAngle: true`）、**钝角三角形**（`60°-100°-20°`）三种真实 3D 三角形！
   - **小棒围三角形/摆规律**（如 `2cm, 3cm, 6cm` 能否围成三角形）：必须按真实长度比例造 `kit.rod(...)` 挂在底边两端 `kit.hinge(...)` 上绕端点旋转合拢，直观看到能否首尾相接或中间差一截缺口！
   - **折纸/打孔/剪纸对称展开**（如对折正方形/长方形后打孔或剪缺口问展开是什么图形）：**严禁手写硬编码展开后的假圆片/小圆柱充当孔！必须使用 `kit.foldedPaper(...)` 建立真穿透双层物理折纸模型，并在 `update` 中调用 `paper.setFold(...)` 驱动真实的 180° 空间翻转展开动画！**
   - **剪角/割补/拼图**（如“正方形剪去一个角还剩几个角”、平行四边形剪拼）：必须用 `kit.polygon3D(..., { holes })` 真实造出原图形与切下的角块，用 `kit.line(..., {dashed: true})` 画虚线裁剪线，分步平移展示全部情况！
   - **立体切截/倒水/排水/三视图搭积木/正方体翻滚/钟面指针/行程相遇追及/鸡兔同笼/植树/天平**：全部使用真实立体几何体（`box`, `cylinder`, `cone`, `sphere`, `pawn`, `hinge`）与连续动画插值还原真实物理过程！**严禁画几根抽象条形柱状图应付几何题、空间题或情境应用题！**
2. **【空间几何像素级审图铁律（折纸/打孔/旋转/对称题必读）】**：
   - ① **核对折痕直线方向**：桌面坐标系中 `+X` 向右，`-Z` 朝向图纸上方（后方），`+Z` 朝向图纸下方（前方）！因此一张宽 `w`、高 `d` 的纸：左上角为 `[-w/2, -d/2]`，右上角为 `[w/2, -d/2]`，左下角为 `[-w/2, d/2]`，右下角为 `[w/2, d/2]`。务必看清虚线折痕是**左上到右下 `\` 对角线** `[[-w/2, -d/2], [w/2, d/2]]`、**右上到左下 `/` 对角线** `[[w/2, -d/2], [-w/2, d/2]]`、**竖直中线** `[[0, -d/2], [0, d/2]]` 还是**水平中线** `[[-w/2, 0], [w/2, 0]]`！
   - ② **核对折叠方向与哪条边是折痕边 vs 双层自由开口边**：例如把横向长方形**右半边向左翻折**盖在左半边上时，`stationaryPoint` 在左半边 `[-w/4, 0]`，折叠后窄长方形的**右边（`x = 0`）才是竖直折痕边**，而**左边（`x = -w/2`）是双层开口自由边**！把右上半沿 `\` 对角线折向左下半成左下直角三角形时，`stationaryPoint` 在左下角 `[-w/4, d/4]`，斜边是折痕边，左竖边和下横边是双层开口边！绝不可把折痕边和开口边弄反！
   - ③ **传递孔洞坐标的唯一指定写法 `holesUV`**：**必须使用 `holesUV: [[u, v], ...]`**（`u∈[0,1]` 从左到右，`v∈[0,1]` 从上到下，直接对应折叠图形自身包围盒内的归一化比例），**严禁手算换算到世界坐标 `holes`，直接把审图蓝图里的 `[0,1]` 归一化比例传给 `holesUV`！**例如右半向左对折后的长方形左上→中→右下斜排 3 孔传 `holesUV: [[0.14, 0.12], [0.48, 0.50], [0.85, 0.88]]`，展开后关于右侧竖直折痕对称必呈**上宽下窄的 `V` 字形 6 个圆孔**！
3. **舞台坐标系与清爽视觉规范**：
   - 桌面位于 `y = 0`（`xz` 平面，`+X` 向右，`+Y` 向上，`+Z` 朝向观众，`-Z` 朝向后方）；核心可视区 `x ∈ [-2.3, 2.3]`, `y ∈ [0, 1.9]`, `z ∈ [-1.5, 1.5]`。
   - 所有物体放置在 `y >= 0` 桌面上，合理排布 `x / z` 间距，绝不互相穿模重叠。
   - **慢动作丝滑动画铁律**：严禁瞬间移动或硬跳变！每一步的位移、飞入、翻折、旋转必须随 `stepProgress`（`0 -> 1`）连续平滑缓慢插值展示清楚，让小学生一眼看懂变化过程！
   - **标签精炼不重叠**：整场 `kit.label` 总数控制在 `3~6` 个，**单标签文字精炼 `<= 15` 字**；在 `update(stepIndex, stepProgress, totalProgress, elapsedSec)` 中用 `lbl.setVisible(...)` 按步显隐，同屏文字牌不超过 4 个！

### 三、`sceneCode(THREE, root, kit)` 注入工具箱 `kit` 完整 API
`sceneCode` 是纯 JavaScript 函数体字符串（直接写函数体语句，无需包裹外层 `function` 声明；内部可直接用 `THREE`、`root`、`kit`），末尾必须 **完整写出 4 个形参** `return { update(stepIndex, stepProgress, totalProgress, elapsedSec) { ... } };`！
所有 `kit` 构建器默认自动挂入 `root`（若传 `{ parent: someGroup }` 则挂入该父节点），也支持传 `{ pos: [x,y,z], rotation: [rx,ry,rz] }`：
- `kit.foldedPaper(opts)`: **计算几何真穿透双层折纸与 180° 铰链展开引擎（折纸/打孔/剪纸首选原语！）**
  `opts`: `{ width=1.8, depth=1.4, points2D?, crease: [[ax,az],[bx,bz]], stationaryPoint?: [sx,sz], holesUV: [[u,v,r?], ...] (必填！[0,1]归一化比例，严禁手算世界坐标holes), cutouts?: [[[x1,z1],[x2,z2],...], ...], thickness=0.022, color='#60a5fa', backColor='#3b82f6', initialFold=1, pos, parent }`。
  返回对象带 `.setFold(foldRatio)`：`foldRatio = 1` 为完全对折双层叠合态，`foldRatio = 0` 为 180° 完全平铺展开态！
- `kit.polygon3D(points2D, opts?)`: `points2D` 为 `[[x1,z1],[x2,z2],...]`，挤压成桌面真实 3D 厚板（`opts`: `{ depth=0.08, color='#60a5fa', opacity=1, plane='xz'|'xy', edgeColor='#0f172a', holes?: [[hx,hz,r?], ...], pos, parent }`），返回 `Group`（含 `.mesh`）。
- `kit.reflect2D(pt, lineA, lineB)`: 精确计算 2D 点 `[x, z]` 关于任意直线 `lineA -> lineB` 的轴对称镜像点 `[mx, mz]`。
- `kit.triangleByAngles(angleADeg, angleBDeg, opts?)`: 正弦定理精确三角形建模器！返回 `{ group, mesh, A, B, C, angles: [A, B, 180-A-B] }`（`opts`: `{ baseLen=2.0, depth=0.08, color, opacity, pos, parent }`）。
- `kit.rod(length, opts?)`: 3D 圆木小棒，默认从 `(0,0,0)` 沿 `+X` 延伸到 `(length,0,0)`（`opts`: `{ radius=0.055, color='#f59e0b', anchor='start'|'center', pos, parent }`）。
- `kit.segment3D(p1, p2, opts?)`: 连接任意两点 `[x1,y1,z1]` 与 `[x2,y2,z2]` 的 3D 圆棒，带 `.setEndpoints(newP1, newP2)`。
- `kit.cloth(width, depth, opts?)`: 带微拱垂感的 3D 立体布片（`opts`: `{ color='#ef4444', opacity=0.92, arch=0.12, pos, parent }`），带 `.setOpacity(alpha)`。
- `kit.box(w, h, d, opts?)`, `kit.cylinder(rTop, rBot, h, opts?)`, `kit.cone(r, h, opts?)`, `kit.sphere(r, opts?)`, `kit.ring(innerR, outerR, depth, opts?)`: 标准立体几何体（传 `bottomAtZero: true` 底部对齐 `y=0`；支持 `water: true`、`glass: true`）。
- `kit.hinge(pos, opts?)`: 在 `pos: [x,y,z]` 创建转轴 `THREE.Group` 并返回。
- `kit.pawn(label, opts?)`: 精致立体 3D 角色棋子（底部在 `y=0`，带头顶名牌；`opts`: `{ color='#2563eb', kind='person'|'car'|'boat'|'animal', scale=1, pos, parent }`），带 `.setLabel(str)`。
- `kit.angleArc(vertex, startRadOrPt, endRadOrPt, opts?)`: 在 `vertex` 处画扇形角弧（若约 `90°` 或 `isRightAngle: true` 自动画标准直角框 `∟`；`opts`: `{ radius=0.38, color='#f59e0b', label='60°', isRightAngle, plane='xz'|'xy', parent }`）。
- `kit.line(points, opts?)`: 实线或虚线辅助线（`opts`: `{ color='#0f172a', dashed=false, opacity=1, parent }`），带 `.setPoints(pts)`。
- `kit.dimension(p1, p2, text, opts?)`: 3D 尺寸线 + 居中文字牌（`opts`: `{ color='#334155', offset=[0,0.04,0], parent }`）。
- `kit.label(text, pos, opts?)`: 高清圆角胶囊 `Sprite`（`opts`: `{ bg='#ffffff', color='#0f172a', border='#cbd5e1', scale=1, parent }`），带 `.setText(str)` 和 `.setVisible(bool)`。
- 数学与动画函数：`kit.lerp(a, b, t)`, `kit.lerpVec(objOrPos, pA, pB, t)`, `kit.clamp(v, lo, hi)`, `kit.ease(t)`, `kit.window(t, start, end)`, `kit.deg(d)`, `kit.setOpacity(obj, alpha)`。
- **安全红线**：`sceneCode` 中严禁调用 `window.*`, `document.*`, `fetch(...)`, `eval(...)`, `Function(...)`, `import(...)`, `require(...)` 等浏览器或外部接口！

### 四、高质量精简 `sceneCode` 参考范例
**范例 1（红布遮住三角形露出 60° 角猜类型）**：
```js
const mainTri = kit.triangleByAngles(60, 70, { baseLen: 1.7, color: '#60a5fa', pos: [0, 0, 0.15] });
kit.angleArc(mainTri.A, mainTri.B, mainTri.C, { radius: 0.36, label: '60°', color: '#f59e0b', parent: mainTri.group });
const redCloth = kit.cloth(1.55, 1.35, { color: '#ef4444', opacity: 0.94, arch: 0.14, pos: [0.35, 0.12, 0.05] });
const lblCover = kit.label('只露出 1 个 60° 锐角', [0, 0.65, 0.15], { bg: '#fef2f2', color: '#b91c1c', border: '#fca5a5' });

const cases = [
  { a: 60, b: 60, x: -1.65, col: '#34d399', name: '锐角三角形(60°·60°·60°)', right: false },
  { a: 60, b: 90, x: 0.0, col: '#60a5fa', name: '直角三角形(60°·90°·30°)', right: true },
  { a: 60, b: 100, x: 1.65, col: '#f472b6', name: '钝角三角形(60°·100°·20°)', right: false },
];
const caseObjs = cases.map((c) => {
  const t = kit.triangleByAngles(c.a, c.b, { baseLen: 1.15, color: c.col, pos: [c.x, 0, 0.1] });
  kit.angleArc(t.A, t.B, t.C, { radius: 0.26, label: '60°', color: '#f59e0b', parent: t.group });
  kit.angleArc(t.B, t.C, t.A, { radius: 0.25, label: c.b + '°', isRightAngle: c.right, color: '#dc2626', parent: t.group });
  const tag = kit.label(c.name, [c.x, 0.55, 0.72], { scale: 0.82 });
  return { t, tag };
});

return {
  update(stepIndex, stepProgress, totalProgress, elapsedSec) {
    if (stepIndex === 0) {
      mainTri.group.visible = true;
      redCloth.visible = true;
      redCloth.position.set(0.35, 0.12 + 0.025 * Math.sin(elapsedSec * 2.5), 0.05);
      redCloth.setOpacity(0.94);
      lblCover.setVisible(true);
      caseObjs.forEach((o) => { o.t.group.visible = false; o.tag.setVisible(false); });
    } else if (stepIndex === 1) {
      mainTri.group.visible = stepProgress < 0.75;
      kit.lerpVec(redCloth, [0.35, 0.12, 0.05], [1.4, 0.85, -0.6], stepProgress);
      redCloth.setOpacity(kit.lerp(0.94, 0, stepProgress));
      lblCover.setVisible(false);
      caseObjs.forEach((o, i) => {
        const w = kit.window(stepProgress, i * 0.2, 0.6 + i * 0.2);
        o.t.group.visible = w > 0.02;
        kit.setOpacity(o.t, w);
        o.tag.setVisible(w > 0.5);
      });
    } else {
      mainTri.group.visible = false;
      redCloth.visible = false;
      lblCover.setVisible(false);
      caseObjs.forEach((o) => { o.t.group.visible = true; kit.setOpacity(o.t, 1); o.tag.setVisible(true); });
    }
  }
};
```

**范例 2（猴子分桃子情境算理：6÷3=2、0÷3=0 与 306÷3=102）**：
```js
const monkeyXs = [-1.5, 0, 1.5];
const monkeys = monkeyXs.map((x, i) => {
  kit.cylinder(0.36, 0.3, 0.06, { color: '#fde68a', bottomAtZero: true, pos: [x, 0, 0.35] });
  return kit.pawn('小猴' + (i + 1), { kind: 'animal', color: '#b45309', pos: [x, 0, -0.55] });
});
const crates100 = monkeyXs.map((x, i) => kit.box(0.46, 0.34, 0.36, { color: '#f59e0b', bottomAtZero: true, pos: [-0.55 + i * 0.55, 0, -1.15] }));
const emptyTenTray = kit.box(0.48, 0.05, 0.36, { color: '#fee2e2', edgeColor: '#dc2626', bottomAtZero: true, pos: [0, 0, -0.05] });
const peaches = Array.from({ length: 6 }, (_, i) => kit.sphere(0.11, { color: '#fb7185', pos: [-0.35 + (i % 3) * 0.35, 0.12, -0.15 + Math.floor(i / 3) * 0.26] }));
const statusLbl = kit.label('6 ÷ 3 = 2（个）', [0, 1.15, 0], { bg: '#fffbeb', color: '#b45309', border: '#f59e0b' });

return {
  update(stepIndex, stepProgress, totalProgress, elapsedSec) {
    if (stepIndex === 0) {
      crates100.forEach((c) => { c.visible = false; });
      emptyTenTray.visible = false;
      peaches.forEach((p, i) => {
        p.visible = true;
        const mIdx = Math.floor(i / 2);
        const slot = i % 2 === 0 ? -0.13 : 0.13;
        const w = kit.window(stepProgress, mIdx * 0.18, 0.55 + mIdx * 0.18);
        const start = [-0.35 + (i % 3) * 0.35, 0.12, -0.15];
        const end = [monkeyXs[mIdx] + slot, 0.15, 0.35];
        kit.lerpVec(p, start, end, w);
        p.position.y += 0.42 * Math.sin(w * Math.PI);
      });
      statusLbl.setText('6 ÷ 3 = 2（每只小猴 2 个桃）');
    } else if (stepIndex === 1) {
      peaches.forEach((p) => { p.visible = false; });
      crates100.forEach((c) => { c.visible = false; });
      emptyTenTray.visible = true;
      statusLbl.setText('0 ÷ 3 = 0（0除以任何非0数都得0）');
    } else {
      emptyTenTray.visible = true;
      crates100.forEach((c, i) => {
        c.visible = true;
        const t = stepIndex === 2 ? stepProgress : 1;
        kit.lerpVec(c, [-0.55 + i * 0.55, 0, -1.15], [monkeyXs[i], 0.06, 0.22], t);
      });
      peaches.forEach((p, i) => {
        p.visible = true;
        const mIdx = Math.floor(i / 2);
        const slot = i % 2 === 0 ? -0.15 : 0.15;
        const w = stepIndex === 2 ? 0 : kit.window(stepProgress, 0.15, 0.85);
        kit.lerpVec(p, [1.15 + (i % 2) * 0.24, 0.12, -0.95 + mIdx * 0.24], [monkeyXs[mIdx] + slot, 0.15, 0.55], w);
      });
      statusLbl.setText(stepIndex === 2 ? '百位 300÷3=100，十位 0÷3=0 占位' : '306 ÷ 3 = 102（每猴 102 个桃）');
    }
    monkeys.forEach((m, i) => { m.position.y = 0.02 * Math.abs(Math.sin(elapsedSec * 3 + i)); });
  }
};
```

**范例 3（折纸打孔 180° 空间对称展开：`kit.foldedPaper` 真穿透双层折纸 + `holesUV` 归一化比例）**：
```js
const paper1 = kit.foldedPaper({
  width: 1.32,
  depth: 1.32,
  crease: [[-0.66, -0.66], [0.66, 0.66]],
  stationaryPoint: [-0.36, 0.36],
  holesUV: [[0.42, 0.46]],
  color: '#60a5fa',
  backColor: '#3b82f6',
  pos: [-1.28, 0, 0.12],
});
const tag1 = kit.label('(1) 对角对称 2 圆孔', [-1.28, 0.55, -0.78], { scale: 0.88 });

const paper2 = kit.foldedPaper({
  width: 1.64,
  depth: 1.32,
  crease: [[0, -0.66], [0, 0.66]],
  stationaryPoint: [-0.41, 0],
  holesUV: [
    [0.14, 0.12],
    [0.48, 0.50],
    [0.85, 0.88],
  ],
  color: '#60a5fa',
  backColor: '#3b82f6',
  pos: [1.25, 0, 0.12],
});
const tag2 = kit.label('(2) 展开呈 V 形 6 圆孔', [1.25, 0.55, -0.78], { scale: 0.88 });

return {
  update(stepIndex, stepProgress, totalProgress, elapsedSec) {
    if (stepIndex === 0) {
      paper1.setFold(1);
      paper2.setFold(1);
      tag1.setVisible(false);
      tag2.setVisible(false);
    } else if (stepIndex === 1) {
      paper1.setFold(1 - stepProgress);
      paper2.setFold(1);
      tag1.setVisible(stepProgress > 0.75);
      tag2.setVisible(false);
    } else if (stepIndex === 2) {
      paper1.setFold(0);
      paper2.setFold(1 - stepProgress);
      tag1.setVisible(true);
      tag2.setVisible(stepProgress > 0.75);
    } else {
      paper1.setFold(0);
      paper2.setFold(0);
      tag1.setVisible(true);
      tag2.setVisible(true);
    }
  }
};
```

### 五、严格输出 JSON 格式（仅输出合法 JSON 对象，勿加任何多余解释文字）
当 `"status": "OK"` 时，必须返回如下完整字段（`steps` 控制在 `3~4` 步，最后一步为总结结论；`narration` 为小何老师温暖亲切的自然口语，每步 `35~75` 字，`sceneCode` 为 `50~115` 行精炼 JS 函数体）：
```json
{
  "status": "OK",
  "title": "贴合原题情境的专属标题",
  "stemText": "完整准确的中文题干文字（含图中标注数值与小问）",
  "summaryText": "简明直接的最终答案（<=38字）",
  "fullAnswerText": "完整清晰的解答与结论说明（1~3句）",
  "commonMisconception": "常见误解：针对本题学生最容易踩坑的1句话排雷提示",
  "equationLines": [
    "关键算式或几何依据第1行",
    "关键算式或几何依据第2行"
  ],
  "steps": [
    {
      "title": "观察原题情境",
      "formula": "核心条件或算式",
      "narration": "亲切自然的分步语音讲解词，与当前 stepIndex=0 的 3D 动作一一对应",
      "cameraPreset": "iso_45"
    },
    {
      "title": "动态推演验证",
      "formula": "关键推导式",
      "narration": "对应 stepIndex=1 的 3D 变化过程讲解",
      "cameraPreset": "iso_45"
    },
    {
      "title": "得出最终结论",
      "formula": "最终结论式",
      "narration": "对应最后一步定格画面的温暖总结结论",
      "cameraPreset": "iso_45"
    }
  ],
  "sceneCode": "// JS function body using (THREE, root, kit)\n...\nreturn { update(stepIndex, stepProgress, totalProgress, elapsedSec) { ... } };"
}
```"""


def verify_and_fix_arithmetic_str(s_in: str) -> Tuple[str, bool, List[str]]:
    """
    Deterministically verifies and auto-corrects pure rational arithmetic equalities
    embedded inside formulas, equation lines, or narration strings (e.g. `180 - 60 - 100 = 20`).
    """
    if not s_in or ("=" not in s_in and "＝" not in s_in):
        return s_in, True, []

    arith_valid = True
    corrections: List[str] = []

    chain_pat = re.compile(
        r"(?<![A-Za-z\u4e00-\u9fa5∠①-⑫0-9.])"
        r"((?:\(?\d+(?:\.\d+)?\)?(?:\s*[+\-−×*÷/]\s*\(?\d+(?:\.\d+)?\)?)+)"
        r"(?:\s*[=＝]\s*(?:\(?\d+(?:\.\d+)?\)?(?:\s*[+\-−×*÷/]\s*\(?\d+(?:\.\d+)?\)?)*))+)"
        r"(?![0-9A-Za-z.]|\s*[+\-−×*÷/])"
    )

    def _repl(m: re.Match[str]) -> str:
        nonlocal arith_valid
        raw_chain = m.group(1)
        tail_after = s_in[m.end() : m.end() + 6]
        if re.match(r"^\s*(?:……|\.{2,}|余)", tail_after):
            return raw_chain
        sep = "＝" if "＝" in raw_chain and "=" not in raw_chain else "="
        segs = [seg.strip() for seg in re.split(r"[=＝]", raw_chain)]
        if len(segs) < 2:
            return raw_chain
        has_op = [bool(re.search(r"[+\-−×*÷/]", sg)) for sg in segs]
        if not has_op[0]:
            return raw_chain
        vals: List[Fraction] = []
        try:
            for sg in segs:
                fv, _ = eval_safe_rational_expr(sg)
                vals.append(fv)
        except Exception:
            return raw_chain

        ref_val = vals[0]
        for idx_s in range(1, len(segs)):
            if has_op[idx_s]:
                if vals[idx_s] != ref_val:
                    arith_valid = False
                    return raw_chain
            else:
                if vals[idx_s] != ref_val:
                    fixed_num = format_number(ref_val, 4)
                    corrections.append(f"{segs[idx_s]}->{fixed_num}")
                    segs[idx_s] = fixed_num
        return f" {sep} ".join(segs)

    fixed_str = chain_pat.sub(_repl, s_in)
    return fixed_str, arith_valid, corrections


def unwrap_scene_code_body(raw_code: str) -> str:
    """
    Cleans optional markdown code fences or outer `function(THREE, root, kit) { ... }` wrapper
    so `new Function(...)` receives a clean function body.
    """
    code = (raw_code or "").strip()
    m_fence = re.match(r"^```(?:javascript|js)?\s*([\s\S]*?)\s*```$", code, flags=re.IGNORECASE)
    if m_fence:
        code = m_fence.group(1).strip()

    m_fn = re.match(
        r"^(?:function\s*\w*\s*\(\s*THREE\s*,\s*root\s*,\s*kit\s*\)|"
        r"\(\s*THREE\s*,\s*root\s*,\s*kit\s*\)\s*=>)\s*\{([\s\S]*)\}\s*;?$",
        code,
    )
    if m_fn:
        code = m_fn.group(1).strip()
    return code


def validate_scene_code_security_and_syntax(scene_code: str) -> Tuple[bool, Optional[str]]:
    """
    1. Rejects empty code or dangerous execution/host-dereference expressions (`eval(...)`, `fetch(...)`, `window.`, etc.),
       without false-flagging harmless variable names like `const { window: win } = kit;` or `kit.window(...)`.
    2. Compiles the exact parameter-shadowed & frame-synced strict sandbox wrapper via local `node -e`
       (<25ms V8 syntax & strict-mode verification without executing untrusted code).
    """
    cleaned = (scene_code or "").strip()
    if len(cleaned) < 25:
        return False, "sceneCode 过短或为空"

    no_comments = re.sub(r"/\*[\s\S]*?\*/", " ", cleaned)
    no_comments = re.sub(r"//[^\n]*", " ", no_comments)

    m_forbid = FORBIDDEN_JS_IDENTIFIERS_RE.search(no_comments)
    if m_forbid:
        hit_tok = m_forbid.group(1) or m_forbid.group(2) or "import"
        return False, f"sceneCode 包含禁止使用的外部标识符: {hit_tok}"

    if not any(tok in no_comments for tok in ("kit.", "root.", "THREE.")):
        return False, "sceneCode 未使用任何 Three.js / kit 3D 建模原语"

    node_bin = shutil.which("node")
    if not node_bin:
        for fallback_p in ("/usr/local/bin/node", "/opt/homebrew/bin/node"):
            if os.path.exists(fallback_p):
                node_bin = fallback_p
                break

    if node_bin:
        check_js = (
            'const fs = require("fs");'
            'const code = fs.readFileSync(0, "utf8");'
            'const wrapped = "\\"use strict\\";\\n'
            'let stepIndex = 0, stepProgress = 0, totalProgress = 0, elapsedSec = 0, elapsed = 0;\\n'
            'kit.__syncFrame = (si, sp, tp, el) => { stepIndex = si; stepProgress = sp; totalProgress = tp; elapsedSec = el; elapsed = el; };\\n'
            '{\\n" + code + "\\n}";'
            'new Function('
            '"THREE", "root", "kit", '
            '"window", "document", "fetch", "XMLHttpRequest", "WebSocket", '
            '"localStorage", "sessionStorage", "globalThis", '
            'wrapped);'
        )
        try:
            proc = subprocess.run(
                [node_bin, "-e", check_js],
                input=cleaned.encode("utf-8"),
                capture_output=True,
                timeout=3.5,
                check=False,
            )
            if proc.returncode != 0:
                stderr_txt = proc.stderr.decode("utf-8", errors="replace").strip()
                short_err = stderr_txt.splitlines()[-1] if stderr_txt else "JS syntax error"
                return False, f"Node V8 JS 语法编译失败: {short_err[:240]}"
        except Exception as exc:
            return False, f"Node 语法门禁执行异常: {exc}"

    return True, None


@dataclass
class Live3DGenerationOutcome:
    status: str  # 'OK' | 'OUT_OF_SCOPE'
    provider: str
    model: str
    params: Dict[str, Any] = field(default_factory=dict)
    solution: Dict[str, Any] = field(default_factory=dict)
    stem_text: Optional[str] = None
    out_of_scope_reason: Optional[str] = None
    custom_reason: Optional[str] = None
    input_tokens: int = 0
    output_tokens: int = 0
    latency_ms: float = 0.0
    attempt_count: int = 1
    arith_corrections: List[str] = field(default_factory=list)
    spatial_blueprint: Optional[str] = None


StreamTransportFn = Callable[
    [str, Dict[str, str], Dict[str, Any], float, float],
    Tuple[str, int, int],
]
ChunkStreamTransportFn = Callable[
    [str, Dict[str, str], Dict[str, Any], float, float],
    Iterator[Tuple[str, int, int]],
]


def _label_binary_components_fast(mask: Any) -> List[Tuple[int, int, int, int, int]]:
    """
    Fast row-run Union-Find connected-component labeling on a 2D boolean NumPy array.
    Returns list of `(area, x0, y0, x1, y1)` sorted by `(x0, y0)`.
    """
    import numpy as np

    h, w = mask.shape
    if h == 0 or w == 0:
        return []

    parent: List[int] = []
    stats: List[List[int]] = []  # [area, x0, y0, x1, y1]

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> int:
        ra = find(a)
        rb = find(b)
        if ra == rb:
            return ra
        if ra > rb:
            ra, rb = rb, ra
        parent[rb] = ra
        sa = stats[ra]
        sb = stats[rb]
        sa[0] += sb[0]
        if sb[1] < sa[1]:
            sa[1] = sb[1]
        if sb[2] < sa[2]:
            sa[2] = sb[2]
        if sb[3] > sa[3]:
            sa[3] = sb[3]
        if sb[4] > sa[4]:
            sa[4] = sb[4]
        return ra

    prev_runs: List[Tuple[int, int, int]] = []
    for y in range(h):
        row = mask[y]
        if not np.any(row):
            prev_runs = []
            continue
        padded = np.empty(w + 2, dtype=np.uint8)
        padded[0] = 0
        padded[1:-1] = row
        padded[-1] = 0
        diffs = np.diff(padded.astype(np.int8))
        starts = np.flatnonzero(diffs == 1)
        ends = np.flatnonzero(diffs == -1) - 1

        cur_runs: List[Tuple[int, int, int]] = []
        pi = 0
        np_len = len(prev_runs)
        for s_idx in range(len(starts)):
            x0 = int(starts[s_idx])
            x1 = int(ends[s_idx])
            lbl = -1
            while pi < np_len and prev_runs[pi][1] < x0:
                pi += 1
            pj = pi
            while pj < np_len and prev_runs[pj][0] <= x1:
                if lbl == -1:
                    lbl = find(prev_runs[pj][2])
                else:
                    lbl = union(lbl, prev_runs[pj][2])
                pj += 1
            if lbl == -1:
                lbl = len(parent)
                parent.append(lbl)
                stats.append([x1 - x0 + 1, x0, y, x1, y])
            else:
                st = stats[lbl]
                st[0] += x1 - x0 + 1
                if x0 < st[1]:
                    st[1] = x0
                if x1 > st[3]:
                    st[3] = x1
                if y > st[4]:
                    st[4] = y
            cur_runs.append((x0, x1, lbl))
        prev_runs = cur_runs

    out: List[Tuple[int, int, int, int, int]] = []
    for idx, p in enumerate(parent):
        if p == idx:
            a, x0, y0, x1, y1 = stats[idx]
            out.append((a, x0, y0, x1, y1))
    out.sort(key=lambda item: (item[1], item[2]))
    return out


def _label_white_hole_centroids(mask: Any, max_area: int) -> List[Tuple[int, float, float]]:
    """
    Labels interior non-border-touching connected components on a small 2D boolean mask.
    Returns `[(area, mean_x, mean_y), ...]` for components with `4 <= area <= max_area`
    whose bounding box does not touch the mask border.
    """
    import numpy as np

    h, w = mask.shape
    if h < 3 or w < 3 or not np.any(mask):
        return []

    parent: List[int] = []
    # [area, sum_x, sum_y, x0, y0, x1, y1]
    stats: List[List[int]] = []

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> int:
        ra = find(a)
        rb = find(b)
        if ra == rb:
            return ra
        if ra > rb:
            ra, rb = rb, ra
        parent[rb] = ra
        sa = stats[ra]
        sb = stats[rb]
        sa[0] += sb[0]
        sa[1] += sb[1]
        sa[2] += sb[2]
        if sb[3] < sa[3]:
            sa[3] = sb[3]
        if sb[4] < sa[4]:
            sa[4] = sb[4]
        if sb[5] > sa[5]:
            sa[5] = sb[5]
        if sb[6] > sa[6]:
            sa[6] = sb[6]
        return ra

    prev_runs: List[Tuple[int, int, int]] = []
    for y in range(h):
        row = mask[y]
        if not np.any(row):
            prev_runs = []
            continue
        padded = np.empty(w + 2, dtype=np.uint8)
        padded[0] = 0
        padded[1:-1] = row
        padded[-1] = 0
        diffs = np.diff(padded.astype(np.int8))
        starts = np.flatnonzero(diffs == 1)
        ends = np.flatnonzero(diffs == -1) - 1

        cur_runs: List[Tuple[int, int, int]] = []
        pi = 0
        np_len = len(prev_runs)
        for s_idx in range(len(starts)):
            x0 = int(starts[s_idx])
            x1 = int(ends[s_idx])
            run_len = x1 - x0 + 1
            run_sum_x = (x0 + x1) * run_len // 2
            run_sum_y = y * run_len
            lbl = -1
            while pi < np_len and prev_runs[pi][1] < x0:
                pi += 1
            pj = pi
            while pj < np_len and prev_runs[pj][0] <= x1:
                if lbl == -1:
                    lbl = find(prev_runs[pj][2])
                else:
                    lbl = union(lbl, prev_runs[pj][2])
                pj += 1
            if lbl == -1:
                lbl = len(parent)
                parent.append(lbl)
                stats.append([run_len, run_sum_x, run_sum_y, x0, y, x1, y])
            else:
                st = stats[lbl]
                st[0] += run_len
                st[1] += run_sum_x
                st[2] += run_sum_y
                if x0 < st[3]:
                    st[3] = x0
                if x1 > st[5]:
                    st[5] = x1
                if y > st[6]:
                    st[6] = y
            cur_runs.append((x0, x1, lbl))
        prev_runs = cur_runs

    holes: List[Tuple[int, float, float]] = []
    for idx, p in enumerate(parent):
        if p != idx:
            continue
        area, sx, sy, x0, y0, x1, y1 = stats[idx]
        if area < 4 or area > max_area:
            continue
        if x0 <= 0 or y0 <= 0 or x1 >= w - 1 or y1 >= h - 1:
            continue
        holes.append((area, sx / float(area), sy / float(area)))
    return holes


def detect_subpixel_diagram_geometry(image_base64_or_url: str) -> str:
    """
    Fast (<20ms) pure-NumPy + `sips` sub-pixel diagram hole & open-flap detector.
    Extracts exact `holesUV: [[u, v], ...]` and open-edge vs crease-edge hints
    from colored folded-paper textbook diagrams without modifying any image.
    """
    try:
        raw_src = (image_base64_or_url or "").strip()
        if not raw_src or raw_src.startswith(("http://", "https://")):
            return ""
        if raw_src.startswith("data:") and "," in raw_src:
            b64_payload = raw_src.split(",", 1)[1]
        else:
            b64_payload = raw_src
        img_bytes = base64.b64decode(b64_payload, validate=False)
        if len(img_bytes) < 32:
            return ""

        sips_bin = shutil.which("sips") or ("/usr/bin/sips" if os.path.exists("/usr/bin/sips") else None)
        if not sips_bin:
            return ""

        import numpy as np

        with tempfile.TemporaryDirectory() as tmpdir:
            in_path = os.path.join(tmpdir, "in.img")
            bmp_path = os.path.join(tmpdir, "out.bmp")
            with open(in_path, "wb") as f:
                f.write(img_bytes)
            proc = subprocess.run(
                [sips_bin, "-s", "format", "bmp", in_path, "--out", bmp_path],
                capture_output=True,
                timeout=2.0,
                check=False,
            )
            if proc.returncode != 0 or not os.path.exists(bmp_path):
                return ""
            with open(bmp_path, "rb") as bf:
                bmp = bf.read()

        if len(bmp) < 54 or bmp[:2] != b"BM":
            return ""
        pixel_offset = struct.unpack_from("<I", bmp, 10)[0]
        width, height_signed = struct.unpack_from("<ii", bmp, 18)
        bpp = struct.unpack_from("<H", bmp, 28)[0]
        top_down = height_signed < 0
        height = abs(height_signed)
        if width < 24 or height < 24 or bpp not in (24, 32):
            return ""

        bytes_per_px = bpp // 8
        row_stride = ((width * bytes_per_px + 3) // 4) * 4
        needed = pixel_offset + row_stride * height
        if len(bmp) < needed:
            return ""

        raw_buf = np.frombuffer(bmp, dtype=np.uint8, count=row_stride * height, offset=pixel_offset)
        rows = raw_buf.reshape((height, row_stride))[:, : width * bytes_per_px]
        px = rows.reshape((height, width, bytes_per_px))
        if not top_down:
            px = px[::-1]
        # BMP stores BGR(A) -> convert to RGB int16
        rgb = px[:, :, 2::-1].astype(np.int16)

        max_c = rgb.max(axis=2)
        min_c = rgb.min(axis=2)
        sat = max_c - min_c
        colored_mask = (sat > 40) & (max_c > 135)
        if int(np.count_nonzero(colored_mask)) < 180:
            return ""

        comps = _label_binary_components_fast(colored_mask)
        shapes = [
            (area, x0, y0, x1, y1)
            for (area, x0, y0, x1, y1) in comps
            if area >= 180 and (x1 - x0 + 1) >= 18 and (y1 - y0 + 1) >= 18 and (x1 - x0 + 1) < width * 0.85
        ]
        if not shapes:
            return ""

        lum_full = (0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2])
        lines: List[str] = []
        shape_idx = 0

        for area, x0, y0, x1, y1 in shapes:
            patch_rgb = rgb[y0 : y1 + 1, x0 : x1 + 1]
            patch_cm = colored_mask[y0 : y1 + 1, x0 : x1 + 1]
            patch_sat = sat[y0 : y1 + 1, x0 : x1 + 1]
            patch_lum = lum_full[y0 : y1 + 1, x0 : x1 + 1]

            med_lum = float(np.median(patch_lum[patch_cm]))
            front_mask = patch_cm & (patch_lum >= med_lum - 16.0)
            if int(np.count_nonzero(front_mask)) < 60:
                front_mask = patch_cm

            fy_coords, fx_coords = np.nonzero(front_mask)
            fx0 = int(fx_coords.min())
            fx1 = int(fx_coords.max())
            fy0 = int(fy_coords.min())
            fy1 = int(fy_coords.max())
            fw = max(1, fx1 - fx0 + 1)
            fh = max(1, fy1 - fy0 + 1)

            front_rgb = patch_rgb[fy0 : fy1 + 1, fx0 : fx1 + 1]
            white_mask = (front_rgb[:, :, 0] > 220) & (front_rgb[:, :, 1] > 220) & (front_rgb[:, :, 2] > 220)
            max_hole_area = max(45, int(fw * fh * 0.05))
            hole_comps = _label_white_hole_centroids(white_mask, max_hole_area)
            if not hole_comps:
                continue

            holes_uv = sorted(
                [[round(mx / fw, 2), round(my / fh, 2)] for (_, mx, my) in hole_comps],
                key=lambda uv: (uv[1], uv[0]),
            )
            shape_idx += 1

            back_flap = patch_cm & (patch_sat > 52) & (patch_lum < med_lum - 18.0) & (patch_lum > 70.0)
            flap_note = ""
            if int(np.count_nonzero(back_flap)) >= 15:
                _, bf_xs = np.nonzero(back_flap)
                mean_u = float(np.mean(bf_xs - fx0)) / float(fw)
                fill_ratio = float(np.count_nonzero(front_mask)) / float(fw * fh)
                if fill_ratio < 0.68:
                    flap_note = "；左下侧为双层开口角，斜边为闭合对角折痕"
                elif mean_u < 0.45:
                    flap_note = "；左侧(u=0)露出深色双层错位边为开口边，故右侧(u=1)必为闭合竖直折痕边（右半向左翻折，stationaryPoint 在左半边 [-w/4, 0]）"
                elif mean_u > 0.55:
                    flap_note = "；右侧(u=1)露出深色双层错位边为开口边，故左侧(u=0)必为闭合竖直折痕边（左半向右翻折，stationaryPoint 在右半边 [+w/4, 0]）"

            lines.append(f"- 图形({shape_idx}) holesUV: {json.dumps(holes_uv)}{flap_note}")

        if not lines:
            return ""
        return "【亚像素实测】（请原样保留下列精确 holesUV 与折痕边方向，绝不可改动数字）：\n" + "\n".join(lines)
    except Exception:
        return ""


class Live3DSceneGenerator:
    """
    Dual-Engine Real-Time Three.js 3D Scene Generator:
    - Image problems: `Pro` rapid spatial blueprint (~5s, <=450 tokens, 18s cap with Lite fallback)
      -> `Lite` high-speed pure-text Three.js scene coding (~9s, 2600 max_tokens, 28s independent per-attempt cap).
    - Text problems: Direct `Lite` pure-text Three.js scene coding (~9s, 28s per-attempt cap).
    """

    BAILIAN_ENDPOINT = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
    BAILIAN_PAGE_DETECT_CANDIDATES: Tuple[str, ...] = (
        "qwen3.8-flash",
        "qwen3-vl-plus",
        "qwen3.5-plus",
    )
    GEMINI_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models"
    VISION_PRO_MODEL = "gemini-3.1-pro-preview"
    FAST_LITE_MODEL = "gemini-3.5-flash"
    MODEL_CANDIDATES: Tuple[str, ...] = (
        FAST_LITE_MODEL,
        VISION_PRO_MODEL,
    )

    def __init__(
        self,
        gemini_api_key: Optional[str] = None,
        preferred_model: Optional[str] = None,
        coder_model: Optional[str] = None,
        chunk_timeout_sec: float = 20.0,
        total_timeout_sec: float = 55.0,
        blueprint_timeout_sec: float = 18.0,
        coder_attempt_timeout_sec: float = 28.0,
        stream_transport: Optional[StreamTransportFn] = None,
        chunk_stream_transport: Optional[ChunkStreamTransportFn] = None,
        dashscope_api_key: Optional[str] = None,
    ) -> None:
        _load_dotenv_if_present()
        self._gemini_key = (
            gemini_api_key if gemini_api_key is not None else os.environ.get("GEMINI_API_KEY", "")
        )
        self._dashscope_key = (
            dashscope_api_key if dashscope_api_key is not None else os.environ.get("DASHSCOPE_API_KEY", "")
        ).strip()
        self.preferred_model = (
            preferred_model
            or os.environ.get("GEMINI_LIVE_3D_MODEL")
            or self.FAST_LITE_MODEL
        )
        self.coder_model = (
            coder_model
            or os.environ.get("GEMINI_LIVE_3D_MODEL")
            or self.FAST_LITE_MODEL
        )
        self.chunk_timeout_sec = chunk_timeout_sec
        self.total_timeout_sec = total_timeout_sec
        self.blueprint_timeout_sec = blueprint_timeout_sec
        self.coder_attempt_timeout_sec = coder_attempt_timeout_sec
        self._stream_transport: StreamTransportFn = stream_transport or self._default_sse_post
        self._chunk_stream_transport: Optional[ChunkStreamTransportFn] = chunk_stream_transport

    def is_configured(self) -> bool:
        return bool(self._gemini_key and self._gemini_key.strip())

    def is_page_detect_configured(self) -> bool:
        return bool(
            (self._dashscope_key and self._dashscope_key.strip())
            or (self._gemini_key and self._gemini_key.strip())
        )

    def _uses_mock_page_detect_transport(self) -> bool:
        return (
            self._stream_transport != self._default_sse_post
            or self._chunk_stream_transport is not None
        )

    def _should_use_bailian_for_page_detect(self) -> bool:
        has_dashscope = bool(self._dashscope_key and self._dashscope_key.strip())
        has_gemini = bool(self._gemini_key and self._gemini_key.strip())
        if not has_dashscope:
            return False
        if not self._uses_mock_page_detect_transport():
            return True
        return not has_gemini

    def default_page_detect_provider(self) -> str:
        return (
            "bailian_qwen_page_detect"
            if self._should_use_bailian_for_page_detect()
            else "gemini_page_detect"
        )

    def _bailian_page_detect_candidate_models(self) -> List[str]:
        override = os.environ.get("DASHSCOPE_PAGE_DETECT_MODEL", "").strip()
        out: List[str] = []
        for m in (override, *self.BAILIAN_PAGE_DETECT_CANDIDATES):
            if m and m not in out:
                out.append(m)
        return out

    def _scene_transport(self, endpoint, headers, payload, chunk_timeout_sec, total_timeout_sec):
        from server.model_gateway.gemini_adapter import GeminiAdapter
        from server.model_gateway.types import ModelRequest
        from server.multimodal_lesson_schema import is_forbidden_volcengine_endpoint
        if is_forbidden_volcengine_endpoint(endpoint):
            raise ValueError("forbidden_volcengine_api")
        if self._stream_transport != self._default_sse_post:
            return self._stream_transport(endpoint, headers, payload, chunk_timeout_sec, total_timeout_sec)
        prompts = []
        image = None
        for message in payload.get("messages", []):
            content = message.get("content", "")
            if isinstance(content, str):
                prompts.append(content)
            elif isinstance(content, list):
                for part in content:
                    if part.get("type") == "text":
                        prompts.append(part.get("text", ""))
                    elif part.get("type") == "image_url":
                        image = part.get("image_url", {}).get("url")
        adapter = GeminiAdapter(api_key=self._gemini_key, base_url=endpoint)
        response = adapter.generate(ModelRequest(
            capability="generate_scene", prompt="\n".join(prompts), model=payload["model"],
            image=image, json_output=bool(payload.get("response_format")),
            timeout_sec=total_timeout_sec, max_tokens=payload.get("max_tokens", 2048)))
        return response.text, response.usage.prompt_tokens, response.usage.completion_tokens

    def _candidate_models(self) -> List[str]:
        out: List[str] = []
        for m in (self.preferred_model, *self.MODEL_CANDIDATES):
            if m and m not in out:
                out.append(m)
        return out

    def _page_detect_candidate_models(self) -> List[str]:
        """
        Whole-page detection prioritizes `FAST_LITE_MODEL` (~1.1s TTFT, ~2.5-3.5s full page @ 640px)
        and falls back to `VISION_PRO_MODEL` (18s budget @ 960px) only on Lite failure or 0-box non-NON_MATH output.
        """
        override = os.environ.get("GEMINI_FAST_MODEL", "").strip()
        out: List[str] = []
        for m in (override, self.FAST_LITE_MODEL, self.VISION_PRO_MODEL):
            if m and m not in out:
                out.append(m)
        return out

    def _coder_candidate_models(self) -> List[str]:
        out: List[str] = []
        for m in (self.coder_model, self.FAST_LITE_MODEL, self.preferred_model, self.VISION_PRO_MODEL):
            if m and m not in out:
                out.append(m)
        return out

    @staticmethod
    def _default_sse_iter(
        url: str,
        headers: Dict[str, str],
        payload: Dict[str, Any],
        chunk_timeout_sec: float,
        total_timeout_sec: float,
    ) -> Iterator[Tuple[str, int, int]]:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        t_start = time.perf_counter()
        in_tok = 0
        out_tok = 0

        with urllib.request.urlopen(req, timeout=chunk_timeout_sec) as resp:
            for raw_line in resp:
                if (time.perf_counter() - t_start) > total_timeout_sec:
                    raise TimeoutError(
                        f"Live 3D SSE stream exceeded total budget ({total_timeout_sec}s)"
                    )
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line or not line.startswith("data:"):
                    continue
                data_str = line[5:].strip()
                if data_str == "[DONE]":
                    break
                try:
                    evt = json.loads(data_str)
                except Exception:
                    continue
                if not isinstance(evt, dict):
                    continue
                usage = evt.get("usage")
                usage_updated = False
                if isinstance(usage, dict):
                    new_in = int(usage.get("prompt_tokens") or in_tok)
                    new_out = int(usage.get("completion_tokens") or out_tok)
                    if new_in != in_tok or new_out != out_tok:
                        in_tok, out_tok = new_in, new_out
                        usage_updated = True
                choices = evt.get("choices")
                content_piece = ""
                if isinstance(choices, list) and choices:
                    delta = choices[0].get("delta") or {}
                    raw_piece = delta.get("content")
                    if isinstance(raw_piece, str) and raw_piece:
                        content_piece = raw_piece
                if content_piece or usage_updated:
                    yield content_piece, in_tok, out_tok

    @classmethod
    def _default_sse_post(
        cls,
        url: str,
        headers: Dict[str, str],
        payload: Dict[str, Any],
        chunk_timeout_sec: float,
        total_timeout_sec: float,
    ) -> Tuple[str, int, int]:
        chunks: List[str] = []
        in_tok = 0
        out_tok = 0
        for piece, cur_in, cur_out in cls._default_sse_iter(
            url, headers, payload, chunk_timeout_sec, total_timeout_sec
        ):
            if piece:
                chunks.append(piece)
            if cur_in:
                in_tok = max(in_tok, cur_in)
            if cur_out:
                out_tok = max(out_tok, cur_out)
        full_text = "".join(chunks)
        if out_tok == 0 and full_text:
            out_tok = max(1, len(full_text) // 3)
        return full_text, in_tok, out_tok

    def _iter_stream_chunks(
        self,
        url: str,
        headers: Dict[str, str],
        payload: Dict[str, Any],
        chunk_timeout_sec: float,
        total_timeout_sec: float,
    ) -> Iterator[Tuple[str, int, int]]:
        if self._chunk_stream_transport is not None:
            yield from self._chunk_stream_transport(
                url, headers, payload, chunk_timeout_sec, total_timeout_sec
            )
            return
        if self._stream_transport == self._default_sse_post:
            if url == self.GEMINI_ENDPOINT:
                text, in_tok, out_tok = self._scene_transport(
                    url, headers, payload, chunk_timeout_sec, total_timeout_sec)
                yield text, in_tok, out_tok
                return
            yield from self._default_sse_iter(
                url, headers, payload, chunk_timeout_sec, total_timeout_sec
            )
            return
        full_text, in_tok, out_tok = self._stream_transport(
            url, headers, payload, chunk_timeout_sec, total_timeout_sec
        )
        yield full_text, in_tok, out_tok

    @staticmethod
    def _build_deterministic_math_hint(stem_text: Optional[str]) -> Optional[str]:
        s = (stem_text or "").strip()
        if not s or len(s) < 4:
            return None
        try:
            from server.solvers_py import normalize_vlm_or_client_params, solve_by_family, verify_scene_invariants

            parsed = parse_chinese_math_problem(s)
            if parsed.out_of_scope_reason is not None or not parsed.params:
                return None
            if parsed.problem_family == "UNIVERSAL_MATH_3D" and parsed.params.get("archetype") == "custom_declarative":
                return None
            fam, norm_p = normalize_vlm_or_client_params(parsed.problem_family, parsed.params, stem_text=s)
            sol = solve_by_family(fam, norm_p)
            inv = verify_scene_invariants(fam, norm_p, sol, stem_text=s)
            if not inv.get("passed"):
                return None
            summary = str(sol.get("summaryText") or "").strip()
            eqs = sol.get("equationLines")
            eq_preview = "；".join(str(x) for x in eqs[:3]) if isinstance(eqs, list) and eqs else ""
            if summary or eq_preview:
                return (
                    f"【后台确定性算术真值锚点（仅供你核对最终计算数值与等式准确性，"
                    f"严禁套用柱状图模板，必须为原题真实物体编写 Three.js 3D 场景！）】"
                    f" 参考结论：{summary}" + (f" | 参考算式：{eq_preview}" if eq_preview else "")
                )
        except Exception:
            return None
        return None

    def extract_spatial_blueprint(
        self,
        image_url: str,
        stem_hint: Optional[str] = None,
    ) -> Tuple[str, str, int, int]:
        """
        Stage 1 (Vision Pro Spatial Audit, ~5s):
        Uses Gemini Pro (`max_tokens=450`, `responseMimeType=application/json`, `stream=True`, 18s budget)
        to extract high-precision stem, equations, objects, fold creases, and normalized coordinates.
        Automatically degrades to Gemini Flash (~2.5s) if Pro times out or errors.
        """
        headers = {
            "Content-Type": "application/json",
        }
        user_parts: List[Dict[str, Any]] = [
            {"type": "image_url", "image_url": {"url": image_url}},
        ]
        instruction = "请精确审阅此图，提取完整题干算式、全部情境物体与空间几何坐标蓝图（320字以内纯文本）。"
        if stem_hint:
            instruction += f"\n补充题干参考：{stem_hint}"
        cv_hint = detect_subpixel_diagram_geometry(image_url)
        if cv_hint:
            instruction += f"\n{cv_hint}"
        user_parts.append({"type": "text", "text": instruction})

        vision_messages: List[Dict[str, Any]] = [
            {"role": "system", "content": SPATIAL_BLUEPRINT_SYSTEM_PROMPT},
            {"role": "user", "content": user_parts},
        ]

        vision_candidates = self._candidate_models()
        last_exc: Optional[Exception] = None
        total_in = 0
        total_out = 0

        for idx, model_name in enumerate(vision_candidates):
            is_pro = "pro" in model_name.lower()
            budget_sec = self.blueprint_timeout_sec if is_pro else min(14.0, self.blueprint_timeout_sec)
            chunk_sec = min(self.chunk_timeout_sec, 12.0)
            payload: Dict[str, Any] = {
                "model": model_name,
                "stream": True,
                "stream_options": {"include_usage": True},
                "temperature": 0.05,
                "max_tokens": 450,
                "enable_thinking": False,
                "messages": vision_messages,
            }
            try:
                text, in_tok, out_tok = self._scene_transport(
                    self.GEMINI_ENDPOINT,
                    headers,
                    payload,
                    chunk_sec,
                    budget_sec,
                )
                total_in += in_tok
                total_out += out_tok
                cleaned_bp = (text or "").strip()
                if cleaned_bp:
                    return cleaned_bp, model_name, total_in, total_out
            except Exception as exc:
                last_exc = exc
                if idx < len(vision_candidates) - 1:
                    continue
                raise

        if last_exc is not None:
            raise last_exc
        raise RuntimeError("Spatial blueprint extraction returned empty output")

    @staticmethod
    def _should_retry_without_response_format(http_exc: urllib.error.HTTPError) -> bool:
        if getattr(http_exc, "code", None) != 400:
            return False
        err_lower = DualVLMAdapter.extract_http_error_detail(http_exc).lower()
        is_explicit_model_err = any(
            tok in err_lower
            for tok in ("modelnotopen", "invalidendpointormodel", "modelnotfound", "accessdenied")
        )
        return bool(
            "response_format" in err_lower
            or "json_object" in err_lower
            or "enable_thinking" in err_lower
            or (not is_explicit_model_err and "image" not in err_lower)
        )

    def detect_page_problems_stream(
        self,
        image_base64_or_url: str,
    ) -> Iterator[Tuple[str, Dict[str, Any]]]:
        """
        Incremental Streaming Whole-Page Multi-Problem Bounding-Box Detection:
        1. In live production (when `DASHSCOPE_API_KEY` is configured), prioritizes Alibaba Bailian
           `BAILIAN_ENDPOINT` + `BAILIAN_PAGE_DETECT_CANDIDATES` (`qwen3.8-flash` -> `qwen3-vl-plus` -> `qwen3.5-plus`)
           with `"enable_thinking": False` on its Bailian path and Gemini as backup.
        2. Incrementally parses each closed `{ ... }` problem object inside `"problems": [...]`
           while reading the SSE stream, immediately yielding `("box", normalized_box)`.
        3. Preserves full backward compatibility with unit tests injecting mock `stream_transport` /
           `chunk_stream_transport` alongside `gemini_api_key`.
        4. After stream completion, runs `normalize_and_sort_detected_boxes` and yields
           `("final", result_dict)`.
        """
        if not self.is_page_detect_configured():
            raise RuntimeError("Neither DASHSCOPE_API_KEY nor GEMINI_API_KEY is configured for page detection")
        from server.multimodal_lesson_schema import is_forbidden_volcengine_endpoint
        if is_forbidden_volcengine_endpoint(image_base64_or_url):
            raise ValueError("forbidden_volcengine_api")
        if not image_base64_or_url or not _has_real_image_payload(image_base64_or_url):
            raise ValueError("Valid image payload is required for page problem detection")

        uses_mock_transport = self._uses_mock_page_detect_transport()
        use_bailian = self._should_use_bailian_for_page_detect()
        endpoint = self.BAILIAN_ENDPOINT if use_bailian else self.GEMINI_ENDPOINT
        if is_forbidden_volcengine_endpoint(endpoint):
            raise ValueError("forbidden_volcengine_api")
        api_key = self._dashscope_key if use_bailian else self._gemini_key
        provider_name = "bailian_qwen_page_detect" if use_bailian else "gemini_page_detect"

        t0 = time.perf_counter()
        headers = {
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "Authorization": f"Bearer {api_key}" if use_bailian else "",
        }
        opt_cache: Dict[int, str] = {}

        def _get_opt_url(max_dim: int) -> str:
            if max_dim not in opt_cache:
                opt_cache[max_dim] = _optimize_b64_image_for_vlm(
                    image_base64_or_url, max_dim=max_dim
                )
            return opt_cache[max_dim]

        vision_candidates = (
            self._bailian_page_detect_candidate_models()
            if use_bailian
            else self._page_detect_candidate_models()
        )
        last_exc: Optional[Exception] = None
        total_in = 0
        total_out = 0

        for idx, model_name in enumerate(vision_candidates):
            is_pro = ("pro" in model_name.lower()) or (use_bailian and "plus" in model_name.lower())
            max_dim = 960 if is_pro else 640
            budget_sec = self.blueprint_timeout_sec if is_pro else min(12.0, self.blueprint_timeout_sec)
            chunk_sec = min(self.chunk_timeout_sec, 12.0)
            sys_prompt = PAGE_DETECT_SYSTEM_PROMPT if is_pro else PAGE_DETECT_FAST_SYSTEM_PROMPT
            user_prompt = (
                "请识别整张图片中的所有独立数学大题（最多 12 道），"
                "使用 0~1000 整数网格坐标 [x1, y1, x2, y2] 精准画框，"
                "并在 stem_preview 中完整保留关键数字、算式符号与图中物体数量。"
                "仅输出严格合法的 JSON 对象。"
                if is_pro
                else "识别图中所有独立数学大题(<=12道)，输出0~1000坐标bbox与<=22字关键数字/算式/物体stem_preview，仅输出JSON。"
            )
            max_tokens = 1200 if is_pro else 700
            opt_url = _get_opt_url(max_dim)
            vision_messages: List[Dict[str, Any]] = [
                {"role": "system", "content": sys_prompt},
                {
                    "role": "user",
                    "content": [
                        {"type": "image_url", "image_url": {"url": opt_url}},
                        {"type": "text", "text": user_prompt},
                    ],
                },
            ]
            payload: Dict[str, Any] = {
                "model": model_name,
                "stream": True,
                "stream_options": {"include_usage": True},
                "temperature": 0.05,
                "max_tokens": max_tokens,
                "response_format": {"type": "json_object"},
                "messages": vision_messages,
            }
            if use_bailian:
                payload["enable_thinking"] = False
            else:
                payload["enable_thinking"] = False

            try:
                buf_parts: List[str] = []
                seen_obj_count = 0
                emitted_box_count = 0
                extracted_objs: List[Dict[str, Any]] = []
                attempt_in = 0
                attempt_out = 0

                def _stream_once(req_payload: Dict[str, Any]) -> Iterator[Tuple[str, Dict[str, Any]]]:
                    nonlocal seen_obj_count, emitted_box_count, extracted_objs, attempt_in, attempt_out
                    for piece, cur_in, cur_out in self._iter_stream_chunks(
                        endpoint,
                        headers,
                        req_payload,
                        chunk_sec,
                        budget_sec,
                    ):
                        if cur_in:
                            attempt_in = max(attempt_in, int(cur_in))
                        if cur_out:
                            attempt_out = max(attempt_out, int(cur_out))
                        if not piece:
                            continue
                        buf_parts.append(piece)
                        if "}" in piece:
                            cur_buf = "".join(buf_parts)
                            objs = _extract_completed_problem_objects(cur_buf)
                            if len(objs) > seen_obj_count:
                                extracted_objs = objs
                                for raw_obj in objs[seen_obj_count:]:
                                    norm_box = _normalize_single_detected_box(raw_obj)
                                    if norm_box is not None and emitted_box_count < 12:
                                        emitted_box_count += 1
                                        yield (
                                            "box",
                                            {
                                                "index": emitted_box_count,
                                                "label": norm_box["label"] or f"第{emitted_box_count}题",
                                                "bbox": norm_box["bbox"],
                                                "stem_preview": norm_box["stem_preview"],
                                                "matched_bank_item": None,
                                            },
                                        )
                                seen_obj_count = len(objs)

                try:
                    yield from _stream_once(payload)
                except urllib.error.HTTPError as http_exc:
                    if self._should_retry_without_response_format(http_exc):
                        buf_parts = []
                        seen_obj_count = 0
                        emitted_box_count = 0
                        extracted_objs = []
                        attempt_in = 0
                        attempt_out = 0
                        payload_plain = dict(payload)
                        payload_plain.pop("response_format", None)
                        if use_bailian:
                            payload_plain.pop("enable_thinking", None)
                        yield from _stream_once(payload_plain)
                    else:
                        raise

                raw_text = "".join(buf_parts)
                if attempt_out == 0 and raw_text:
                    attempt_out = max(1, len(raw_text) // 3)
                total_in += attempt_in
                total_out += attempt_out

                parsed: Optional[Dict[str, Any]] = None
                parse_exc: Optional[Exception] = None
                try:
                    candidate_parsed = _extract_json_block(raw_text)
                    if isinstance(candidate_parsed, dict) and (
                        isinstance(candidate_parsed.get("problems"), list)
                        or str(candidate_parsed.get("status") or "").strip().upper() == "NON_MATH"
                    ):
                        parsed = candidate_parsed
                except Exception as exc:
                    parse_exc = exc

                if parsed is None:
                    # Salvage incrementally extracted valid objects when trailing JSON was truncated
                    # (including when `_extract_json_block` decoded only an inner item dict without `problems`!)
                    salvaged = _extract_completed_problem_objects(raw_text) or extracted_objs
                    if salvaged:
                        parsed = {"status": "OK", "problems": salvaged}
                    elif parse_exc is not None:
                        raise parse_exc
                    else:
                        raise ValueError("Page detector output missing valid 'problems' array")

                status_raw = str(parsed.get("status") or "OK").strip().upper()
                raw_problems = parsed.get("problems")
                clean_boxes = normalize_and_sort_detected_boxes(raw_problems, max_boxes=12)
                latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)

                if status_raw == "NON_MATH":
                    yield (
                        "final",
                        {
                            "status": "NON_MATH",
                            "reason": str(parsed.get("reason") or "未在图片中识别到数学题目").strip(),
                            "problems": [],
                            "model": model_name,
                            "provider": provider_name,
                            "input_tokens": total_in,
                            "output_tokens": total_out,
                            "latency_ms": latency_ms,
                        },
                    )
                    return

                if not clean_boxes:
                    if idx < len(vision_candidates) - 1:
                        last_exc = ValueError("Page detector returned no valid bounding boxes")
                        continue
                    yield (
                        "final",
                        {
                            "status": "NON_MATH",
                            "reason": str(
                                parsed.get("reason") or "未在图片中识别到清晰的数学题目"
                            ).strip(),
                            "problems": [],
                            "model": model_name,
                            "provider": provider_name,
                            "input_tokens": total_in,
                            "output_tokens": total_out,
                            "latency_ms": latency_ms,
                        },
                    )
                    return

                yield (
                    "final",
                    {
                        "status": "OK",
                        "reason": None,
                        "problems": clean_boxes,
                        "model": model_name,
                        "provider": provider_name,
                        "input_tokens": total_in,
                        "output_tokens": total_out,
                        "latency_ms": latency_ms,
                    },
                )
                return
            except Exception as exc:
                last_exc = exc
                if idx < len(vision_candidates) - 1:
                    continue
                raise

        if last_exc is not None:
            raise last_exc
        raise RuntimeError("Page problem detection returned empty output")

    def detect_page_problems(self, image_base64_or_url: str) -> Dict[str, Any]:
        """
        Whole-Page Multi-Problem Bounding-Box Detection:
        Consumes `detect_page_problems_stream` (`FAST_LITE_MODEL @ 640px` primary,
        `VISION_PRO_MODEL @ 960px` fallback) and returns the final normalized result dict.
        """
        final_result: Optional[Dict[str, Any]] = None
        for evt_type, evt_payload in self.detect_page_problems_stream(image_base64_or_url):
            if evt_type == "final":
                final_result = evt_payload
        if final_result is None:
            raise RuntimeError("Page problem detection returned empty output")
        return final_result

    def _call_coder_stream_with_fallback(
        self,
        messages: List[Dict[str, Any]],
        *,
        temperature: float = 0.15,
        max_tokens: int = 2600,
        attempt_timeout_sec: Optional[float] = None,
    ) -> Tuple[str, str, int, int]:
        """
        Stage 2 (Fast Pure-Text Three.js Scene Coding, ~8-11s):
        Streams complete `LIVE_GEN_3D` JSON + `sceneCode` via Gemini Flash
        with an independent per-attempt timeout budget (`28.0s` default).
        """
        headers = {
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "Content-Type": "application/json",
        }
        candidates = self._coder_candidate_models()
        budget_sec = attempt_timeout_sec if attempt_timeout_sec is not None else self.coder_attempt_timeout_sec
        chunk_sec = min(self.chunk_timeout_sec, budget_sec)
        last_exc: Optional[Exception] = None

        for idx, model_name in enumerate(candidates):
            payload: Dict[str, Any] = {
                "model": model_name,
                "stream": True,
                "stream_options": {"include_usage": True},
                "temperature": temperature,
                "max_tokens": max_tokens,
                "enable_thinking": False,
                "response_format": {"type": "json_object"},
                "messages": messages,
            }
            try:
                text, in_tok, out_tok = self._scene_transport(
                    self.GEMINI_ENDPOINT,
                    headers,
                    payload,
                    chunk_sec,
                    budget_sec,
                )
                return text, model_name, in_tok, out_tok
            except urllib.error.HTTPError as http_exc:
                # If an upstream model rejects `response_format`, seamlessly retry once without it.
                if getattr(http_exc, "code", None) == 400:
                    try:
                        err_body = http_exc.read().decode("utf-8", errors="ignore")
                    except Exception:
                        err_body = str(http_exc)
                    if "response_format" in err_body.lower():
                        payload_plain = dict(payload)
                        payload_plain.pop("response_format", None)
                        text, in_tok, out_tok = self._scene_transport(
                            self.GEMINI_ENDPOINT,
                            headers,
                            payload_plain,
                            chunk_sec,
                            budget_sec,
                        )
                        return text, model_name, in_tok, out_tok
                last_exc = http_exc
                if idx < len(candidates) - 1 and DualVLMAdapter._is_bailian_model_mismatch_error(http_exc):
                    continue
                raise
            except Exception as exc:
                last_exc = exc
                raise

        assert last_exc is not None
        raise last_exc

    @staticmethod
    def _parse_blueprint_oos(blueprint_text: str, fallback_stem: Optional[str]) -> Optional[Tuple[str, Optional[str], Optional[str]]]:
        """
        Checks if Stage 1 spatial blueprint directly flagged `NON_MATH`, `MULTI_PROBLEM`, or `MISSING_CONDITION`.
        Returns `(oos_code, extracted_stem, custom_reason)` when out of scope, otherwise `None`.
        """
        first_line = (blueprint_text or "").strip().splitlines()[0].strip() if blueprint_text else ""
        m_status = re.match(
            r"^STATUS\s*:\s*(NON_MATH|MULTI_PROBLEM|MISSING_CONDITION)(?:\s*\|\s*(.*))?$",
            first_line,
            flags=re.IGNORECASE,
        )
        if not m_status:
            return None
        tag = m_status.group(1).upper()
        rest = (m_status.group(2) or "").strip()
        parts = [p.strip() for p in rest.split("|") if p.strip()]
        oos_map = {
            "NON_MATH": "non_math_image",
            "MULTI_PROBLEM": "multi_problem_detected",
            "MISSING_CONDITION": "missing_condition_in_crop",
        }
        if tag == "NON_MATH":
            return oos_map[tag], None, (parts[0] if parts else "未在图片中识别到数学题目")
        if tag == "MULTI_PROBLEM":
            return (
                oos_map[tag],
                parts[0] if parts else fallback_stem,
                "检测到图中包含多道独立题目，请拖动裁剪框只框选一道题再试！",
            )
        extracted = parts[0] if len(parts) >= 2 else fallback_stem
        reason = parts[-1] if parts else "题目关键条件缺失，请重新框选完整题目"
        return oos_map[tag], extracted, reason

    def generate_live_3d(
        self,
        *,
        image_base64_or_url: Optional[str] = None,
        stem_text: Optional[str] = None,
        force_regenerate: bool = False,
        preextracted_blueprint: Optional[Tuple[str, str, int, int]] = None,
    ) -> Live3DGenerationOutcome:
        if not self.is_configured():
            raise RuntimeError("GEMINI_API_KEY is not configured for Live3DSceneGenerator")

        t0 = time.perf_counter()
        has_real_img = bool(image_base64_or_url and _has_real_image_payload(image_base64_or_url))
        clean_stem = (stem_text or "").strip() or None

        total_in_tok = 0
        total_out_tok = 0
        vision_model_used: Optional[str] = None
        spatial_blueprint: Optional[str] = None

        # Stage 1: When real image is uploaded, reuse caller's pre-extracted blueprint if provided
        # (so Bank Lookup after Stage 1 never pays for Vision twice!), else extract now (~5s).
        if preextracted_blueprint is not None:
            bp_text, v_model, v_in_tok, v_out_tok = preextracted_blueprint
            vision_model_used = v_model
            total_in_tok += v_in_tok
            total_out_tok += v_out_tok
            spatial_blueprint = bp_text
        elif has_real_img and image_base64_or_url:
            opt_url = _optimize_b64_image_for_vlm(image_base64_or_url, max_dim=1120)
            bp_text, v_model, v_in_tok, v_out_tok = self.extract_spatial_blueprint(
                opt_url, stem_hint=clean_stem
            )
            vision_model_used = v_model
            total_in_tok += v_in_tok
            total_out_tok += v_out_tok
            spatial_blueprint = bp_text

        if spatial_blueprint:
            # Fast OOS short-circuit if blueprint already detected NON_MATH / MULTI_PROBLEM / MISSING_CONDITION
            bp_oos = self._parse_blueprint_oos(spatial_blueprint, clean_stem)
            if bp_oos is not None:
                oos_code, bp_stem, bp_reason = bp_oos
                return Live3DGenerationOutcome(
                    status="OUT_OF_SCOPE",
                    provider="gemini_live_3d",
                    model=vision_model_used or self.preferred_model,
                    stem_text=bp_stem,
                    out_of_scope_reason=oos_code,
                    custom_reason=bp_reason,
                    input_tokens=total_in_tok,
                    output_tokens=total_out_tok,
                    latency_ms=round((time.perf_counter() - t0) * 1000.0, 2),
                    attempt_count=1,
                    spatial_blueprint=spatial_blueprint,
                )

        # Stage 2: Pure-text high-speed Three.js scene coding via Lite (~9s, NO heavy base64 image!)
        prompt_parts = [
            "请为这道小学数学题实时编写专属的 Three.js 3D 互动教学场景 JSON（严格遵守「题里是什么，场景就演什么」，"
            "用 kit 真实建模题中的角色/桃子果盘/几何图形/遮挡红布/折纸打孔/小棒/容器与分步连续动画，严禁画无意义条形柱状图充数！）。"
        ]
        if spatial_blueprint:
            prompt_parts.append(f"【原题高精度视觉空间审图蓝图】：\n{spatial_blueprint}")
        if clean_stem:
            prompt_parts.append(f"【补充题干文字】：{clean_stem}")

        anchor_source = clean_stem or spatial_blueprint
        math_anchor = self._build_deterministic_math_hint(anchor_source) if not has_real_img else None
        if math_anchor:
            prompt_parts.append(math_anchor)

        if force_regenerate:
            prompt_parts.append(
                "【换一种 3D 演法指令】：请采用焕然一新的 3D 空间视角、配色排布与更直观的动态拆解动作重新编写本题场景！"
            )

        messages: List[Dict[str, Any]] = [
            {"role": "system", "content": LIVE_3D_SYSTEM_PROMPT},
            {"role": "user", "content": "\n\n".join(prompt_parts)},
        ]

        coder_temp = 0.38 if force_regenerate else 0.15
        used_coder_model = self.coder_model
        last_validation_err: Optional[str] = None

        # Each attempt (1 and 2) receives its own independent 28s timeout budget!
        for attempt in (1, 2):
            try:
                raw_text, used_coder_model, in_tok, out_tok = self._call_coder_stream_with_fallback(
                    messages,
                    temperature=coder_temp,
                    max_tokens=2600,
                    attempt_timeout_sec=self.coder_attempt_timeout_sec,
                )
            except Exception as call_exc:
                if attempt == 1 and getattr(call_exc, "code", None) == "INVALID_JSON_OUTPUT":
                    last_validation_err = f"JSON 解析失败: {call_exc}"
                    messages.append(
                        {
                            "role": "user",
                            "content": "上一次输出未能解析为合法 JSON。请仅输出严格合法的 JSON 对象，确保字符串引号、换行与转义正确。",
                        }
                    )
                    continue
                raise
            total_in_tok += in_tok
            total_out_tok += out_tok
            combined_model_label = (
                f"{vision_model_used}+{used_coder_model}" if vision_model_used else used_coder_model
            )

            try:
                parsed_obj = _extract_json_block(raw_text)
            except Exception as parse_exc:
                last_validation_err = f"JSON 解析失败: {parse_exc}"
                if attempt == 1:
                    messages.append({"role": "assistant", "content": raw_text[-1200:]})
                    messages.append(
                        {
                            "role": "user",
                            "content": f"上一次输出未能解析为合法 JSON（{last_validation_err}）。请仅输出严格合法的 JSON 对象，确保字符串引号与转义正确。",
                        }
                    )
                    continue
                raise ValueError(last_validation_err) from parse_exc

            status_raw = str(parsed_obj.get("status") or "OK").strip().upper()
            extracted_stem = (
                str(
                    parsed_obj.get("stemText")
                    or parsed_obj.get("extracted_stem_text")
                    or clean_stem
                    or ""
                ).strip()
                or None
            )

            if status_raw in ("NON_MATH", "MULTI_PROBLEM", "MISSING_CONDITION"):
                oos_map = {
                    "NON_MATH": "non_math_image",
                    "MULTI_PROBLEM": "multi_problem_detected",
                    "MISSING_CONDITION": "missing_condition_in_crop",
                }
                reason_detail = str(parsed_obj.get("reason") or "").strip() or None
                return Live3DGenerationOutcome(
                    status="OUT_OF_SCOPE",
                    provider="gemini_live_3d",
                    model=combined_model_label,
                    stem_text=extracted_stem,
                    out_of_scope_reason=oos_map[status_raw],
                    custom_reason=reason_detail,
                    input_tokens=total_in_tok,
                    output_tokens=total_out_tok,
                    latency_ms=round((time.perf_counter() - t0) * 1000.0, 2),
                    attempt_count=attempt,
                    spatial_blueprint=spatial_blueprint,
                )

            raw_scene_code = unwrap_scene_code_body(str(parsed_obj.get("sceneCode") or ""))
            syntax_ok, syntax_err = validate_scene_code_security_and_syntax(raw_scene_code)
            if not syntax_ok:
                last_validation_err = syntax_err or "sceneCode 语法或安全校验未通过"
                if attempt == 1:
                    messages.append({"role": "assistant", "content": raw_text[-1600:]})
                    messages.append(
                        {
                            "role": "user",
                            "content": (
                                f"上一次生成的 `sceneCode` 未通过门禁校验：{last_validation_err}。\n"
                                "请立即修正 `sceneCode` 语法错误（严禁调用 window.*/document.*/fetch/eval/Function/import，"
                                "并确保 update(stepIndex, stepProgress, totalProgress, elapsedSec) 完整闭合），"
                                "重新输出完整的合法 JSON 对象！"
                            ),
                        }
                    )
                    continue
                raise ValueError(last_validation_err)

            corrections_all: List[str] = []

            def _fix_text(val: str) -> str:
                fixed, _, corrs = verify_and_fix_arithmetic_str(val)
                corrections_all.extend(corrs)
                return fixed

            final_stem = extracted_stem or "观察 3D 场景中的几何与数量变化，分步推导本题结论。"
            title = str(parsed_obj.get("title") or final_stem[:22]).strip() or "实时 3D 互动讲题"

            raw_steps = parsed_obj.get("steps")
            norm_steps: List[Dict[str, Any]] = []
            if isinstance(raw_steps, list):
                for idx, st in enumerate(raw_steps[:6]):
                    if not isinstance(st, dict):
                        continue
                    st_title = re.sub(
                        r"^[①-⑫✅]\s*",
                        "",
                        str(st.get("title") or st.get("label") or f"第 {idx + 1} 步").strip(),
                    )
                    st_narr = _fix_text(
                        str(st.get("narration") or st.get("text") or st.get("description") or st_title).strip()
                    )
                    st_form_raw = str(st.get("formula") or "").strip()
                    st_form = _fix_text(st_form_raw) if st_form_raw else None
                    cam_raw = str(st.get("cameraPreset") or st.get("camera") or "iso_45").strip()
                    cam = cam_raw if cam_raw in ("iso_45", "top_ortho", "side_low") else "iso_45"
                    step_entry: Dict[str, Any] = {
                        "title": st_title or f"第 {idx + 1} 步",
                        "narration": st_narr,
                        "cameraPreset": cam,
                    }
                    if st_form:
                        step_entry["formula"] = st_form
                    norm_steps.append(step_entry)

            if not norm_steps:
                norm_steps = [
                    {"title": "观察题意", "narration": final_stem, "cameraPreset": "iso_45"},
                    {
                        "title": "得出结论",
                        "narration": _fix_text(str(parsed_obj.get("fullAnswerText") or title)),
                        "cameraPreset": "iso_45",
                    },
                ]

            summary_text = _fix_text(
                str(parsed_obj.get("summaryText") or norm_steps[-1].get("formula") or title).strip()
            )
            full_answer_text = _fix_text(
                str(parsed_obj.get("fullAnswerText") or norm_steps[-1]["narration"] or summary_text).strip()
            )

            raw_eq_lines = parsed_obj.get("equationLines")
            if isinstance(raw_eq_lines, list) and raw_eq_lines:
                equation_lines = [_fix_text(str(x).strip()) for x in raw_eq_lines if str(x).strip()]
            else:
                equation_lines = [
                    str(s["formula"]) for s in norm_steps if isinstance(s.get("formula"), str) and s["formula"]
                ]
            if not equation_lines:
                equation_lines = [summary_text]

            misconception = str(parsed_obj.get("commonMisconception") or "").strip()

            live_params: Dict[str, Any] = {
                "title": title,
                "stemText": final_stem,
                "summaryText": summary_text,
                "fullAnswerText": full_answer_text,
                "equationLines": equation_lines,
                "steps": norm_steps,
                "sceneCode": raw_scene_code,
                "generatedModel": combined_model_label,
            }
            if misconception:
                live_params["commonMisconception"] = misconception

            live_solution: Dict[str, Any] = {
                "isValid": True,
                "title": title,
                "summaryText": summary_text,
                "fullAnswerText": full_answer_text,
                "equationLines": equation_lines,
                "steps": norm_steps,
                "sceneCode": raw_scene_code,
                "generatedModel": combined_model_label,
                "arithCorrections": corrections_all,
            }

            return Live3DGenerationOutcome(
                status="OK",
                provider="gemini_live_3d",
                model=combined_model_label,
                params=live_params,
                solution=live_solution,
                stem_text=final_stem,
                input_tokens=total_in_tok,
                output_tokens=total_out_tok,
                latency_ms=round((time.perf_counter() - t0) * 1000.0, 2),
                attempt_count=attempt,
                arith_corrections=corrections_all,
                spatial_blueprint=spatial_blueprint,
            )

        raise RuntimeError(last_validation_err or "Live 3D scene generation failed")
