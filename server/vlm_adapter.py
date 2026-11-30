"""
Popbook Dual-VLM Condition Extraction Adapter (Bailian Qwen-VL Primary + Volcengine Doubao-Vision Control).

Aligned with Product Specification Section 5 & Full 16-Engine Curriculum:
- External VLMs ONLY extract verifiable problem conditions (`params`), `extracted_stem_text`, `confidence`, and `uncertain_field`.
- VLMs are strictly forbidden from solving or fabricating answers; any leaked answer keys are stripped.
- API keys (`DASHSCOPE_API_KEY`, `ARK_API_KEY`) stay strictly server-side (loaded safely from environment / `.env`).
- Supports automatic Volcengine Ark vision model candidate fallback on HTTP 400/404 model-name mismatches without hanging on network timeouts.
- Separately counts primary calls, retries, and fallback/control calls + input/output tokens & latency_ms.
- Includes zero-key offline evaluation / stub mode for deterministic CI & end-to-end testing.
"""

from __future__ import annotations

import base64
import json
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple, Union


def _load_dotenv_if_present(dotenv_path: Optional[Union[str, Path]] = None) -> Dict[str, str]:
    """
    Lightweight zero-dependency `.env` reader.
    Loads KEY=VALUE entries from `<project_root>/.env` (ignoring blank lines and `#` comments)
    into `os.environ` ONLY when the variable is not already set (or is empty) in `os.environ`.
    Never logs or echoes raw secret values.
    """
    target = Path(dotenv_path) if dotenv_path is not None else (Path(__file__).resolve().parent.parent / ".env")
    loaded: Dict[str, str] = {}
    if not target.is_file():
        return loaded
    try:
        raw_content = target.read_text(encoding="utf-8")
    except OSError:
        return loaded

    for raw_line in raw_content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export ") :].strip()
        if "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if not key:
            continue
        m_quoted = re.fullmatch(r"(['\"])(.*?)\1(?:\s+#.*)?", val)
        if m_quoted:
            val = m_quoted.group(2)
        elif " #" in val:
            val = val.split(" #", 1)[0].strip()

        loaded[key] = val
        if not os.environ.get(key):
            os.environ[key] = val
    return loaded


# Auto-load project root `.env` before adapter initialization if env vars are not yet set
_load_dotenv_if_present()


VLM_EXTRACTION_SYSTEM_PROMPT = """你是 Popbook 全域小学数学（1～6年级 16大3D引擎）拍题「纯条件与题干结构化抽取器」。
【铁律】
1. 必须把图片中的完整中文题干、各小问文字、表格行列数据及图形/钟面/统计图/地图/线段图上的全部标注数值与符号完整转录到 `extracted_stem_text` 字段（勿遗漏任何数字、字母、单位、角度、方向或算式；仅转录原图真实文字与标注数值，勿编写冗长的插图散文描述）。
2. **零默认编造红线**：`params` 中的每一个数值条件必须严格来自原图题干或题图真实标注，**严禁留空 `{}`，严禁编造原图不存在的数字**！对于前 15 个固定几何/数量引擎，严禁输出 `answer`/`solution` 等答案字段；对于第 16 个万能声明式引擎 `UNIVERSAL_MATH_3D`（`"archetype": "custom_declarative"`），请按原题真实数量关系输出 `bars`、`stepSnapshots`、`summaryText`、`fullAnswerText`（服务端会对每一步纯算术等式做确定性重算核验）。
3. 若单道题图因倾斜、偏暗或局部模糊导致某个关键数字/折线位置/方向存在二义性拿不准，必须将 `confidence` 设为 `< 0.85`（如 `0.72`），并在 `uncertain_field` 标出局部归一化框 `bbox [x1,y1,x2,y2]` 与二选一单点确认问题，严禁盲猜；只要能辨认出题干与关键数字/图形关系，务必完整提取 `extracted_stem_text` 与 `params`！
4. **全部 16 大小学数学引擎精确 `mode` 枚举与必填 `params` 字段表（严禁跨模式错配！）**：
   - `GRID_FOLD_2D3D`（方格折纸对称重合/单次对折剪孔展开判断）：
     * `{"rows":3,"cols":6,"foldOrientation":"vertical"|"horizontal","foldIndex":3,"foldDirection":"high_to_low"|"low_to_high","shapeStyle":"square_shade"|"punched_hole","shadedCells":[{"row":0,"col":1}]}`
   - `LINEAR_MOTION`（标准同时相向相遇与同向追及）：
     * `{"mode":"meet"|"pursuit","totalDistanceM":840,"actorAName":"淘气","actorBName":"笑笑","speedAMPerMin":70,"speedBMPerMin":50,"unitLabel":"米","timeUnitLabel":"分"}`
   - `CUBE_NET_FOLD`（正方体6连方展开图折叠与相对面）：
     * `{"rootFaceId":3,"questionFaceIds":[1,2,3],"faces":[{"id":1,"row":1,"col":0,"label":"1"},...]}`（必填6个面坐标）
   - `SOLID_SLICE`（圆柱/正方体横切、竖切与斜切截面）：
     * `{"solid":"cylinder"|"cube","slicePreset":"horizontal"|"vertical_axis"|"oblique","tiltAngleDeg":0,"offsetNormalized":0}`
   - `CUBE_ROLL_STAMP`（正方体/骰子格子带翻滚，或长方体纸盒沿纸面滚动印迹推演）：
     * 长方体纸盒滚印（如印出正方形/长方形交替印迹+“换一个方向呢”）：`{"solidKind":"cuboid","boxDims":[1,0.55,1],"steps":["right","right","right"],"altDirectionDemo":true,"targetFace":1}`
     * 正方体/骰子翻滚：`{"rows":3,"cols":7,"startRow":1,"startCol":0,"initialFaces":{"top":"蓝","bottom":"底","front":"前","back":"后","left":"左","right":"右"},"steps":["right","right"],"targetFaceLabel":"蓝","questionSlot":"bottom"|"top"}`
   - `COUNTERS_BLOCKS_3D`（1～3年级加减乘除算理/凑十破十/竖式进退位/有余数均分装盘）：
     * `mode` 枚举：`"make_ten_add"`（20以内进位加）| `"break_ten_sub"`（仅限 `10<=operandA<=19` 且 `1<=operandB<=9` 的十几减几破十法）| `"place_value_column"`（10以内简单加减或百千以内竖式加减，兼容别名 `"vertical_place_value"`）| `"equal_division_plates"`（平均分与有余数除法）
     * **必填字段**：`operandA`, `operandB`, `operation` (`"add"|"sub"|"mul"|"div"`), `columnOperator` (`"+"|"-"`), `itemLabel`, `unitLabel`（如“有5个纽扣，掉了1个，还剩几个” → `{"mode":"place_value_column","operation":"sub","columnOperator":"-","operandA":5,"operandB":1,"itemLabel":"纽扣","unitLabel":"个"}`）
   - `BAR_FRACTION_3D`（和差倍/归一归总/盈亏/分数量率单位“1”/工程合做/按比分配 —— **仅限含明确倍数、分率、比或单一量归一的题，简单加减比多少严禁误入本引擎！**）：
     * 和倍/差倍：`{"mode":"sum_diff_multiple","sumDiffVariant":"sum_multiple"|"diff_multiple","labelA":"甲","labelB":"乙","partsA":1,"multiple":3,"totalOrDiff":160,"extraOffset":0,"unitLabel":"棵"}`
     * 归一/归总：`{"mode":"sum_diff_multiple","sumDiffVariant":"unit_rate","isInverseTotal":false,"partsA":3,"totalOrDiff":135,"multiple":5,"unitLabel":"元"}`
     * 盈亏：`{"mode":"sum_diff_multiple","sumDiffVariant":"surplus_deficit","partsA":5,"multiple":8,"extraOffset":10,"secondOffset":-6,"unitLabel":"个"}`
     * 分数/工程/按比分配：`{"mode":"fraction_vessel_pie","fractionVariant":"unit_one_discovery"|"work_coop"|"fraction_add_sub"|"ratio_split","numerator":2,"denominator":5,"knownPartAmount":18,"knownPartKind":"remaining"|"used"|"whole","workDaysA":6,"workDaysB":12,"unitLabel":"升"}`
   - `BALANCE_LOGIC_3D`（一元一次方程天平/鸡兔同笼/植树锯木间隔）：
     * 方程：`{"mode":"equation_scale","coeffLeftX":3,"constLeft":5,"coeffRightX":0,"constRight":20,"unknownLabel":"x","weightUnit":"克"}`
     * 鸡兔同笼：`{"mode":"chicken_rabbit","totalHeads":8,"totalLegs":26,"animalAName":"鸡","animalALegs":2,"animalBName":"兔","animalBLegs":4,"legUnitLabel":"条腿"}`
     * 植树间隔：`{"mode":"tree_planting","treeVariant":"both_ends"|"one_end"|"neither_end","totalLengthM":20,"intervalLengthM":5,"bothSides":false,"objectName":"小树"}`
   - `MOTION_EXTENDED_3D`（火车过桥/流水行船/环形跑道/先行迟出发与到端折返行程）：
     * `mode` 枚举：`"train_bridge"` (`bridgeLengthM, trainLengthM, trainSpeedMps`) | `"boat_river"` (`riverDistanceKm, boatStillSpeedKmh, waterSpeedKmh` 或 `downstreamSpeedKmh, upstreamSpeedKmh, solveForSpeeds:true`) | `"circular_track"` (`circularVariant:"opposite_meet"|"same_dir_pursuit", lapLengthM, speedAMPerMin, speedBMPerMin, targetCount`) | `"staggered_turnback"` (`staggerVariant:"head_start_meet"|"head_start_pursuit"|"turnback_meet", totalDistanceM, speedAMPerMin, speedBMPerMin, headStartMin`)
   - `PLANE_MORPHER_3D`（三角形与多边形内角和 / 平面割补面积 / 圆与圆环扇形）：
     * **三角形内角和求未知角**（已知两角求第三角、直角三角形求锐角、等腰三角形求底角或顶角）：必须选 `"mode": "angle_sum_180"`（兼容 `"triangle_angle_sum"`），**必填 `angleADeg`, `angleBDeg`**（及可选 `angleCDeg`，传入已知角或等腰推导出的两角使第三角为所求角）！**绝不可误选 `circle_sectors_rect`！**
     * **圆与圆环面积**（**仅限明确求圆/半圆/扇形/圆环面积或周长且题中有半径/直径**）：`"mode": "circle_sectors_rect"`，必填 `radiusCm`（圆环另填 `innerRadiusCm, isAnnulus:true`）
     * 平行四边形/长正方形面积：`"mode": "parallelogram_cut"`, 必填 `baseCm, heightCm`
     * 三角形/梯形倍拼面积：`"mode": "triangle_trapezoid_double"`, `doubleShape: "triangle"|"trapezoid"`, 必填 `heightCm` 与 `baseCm`（梯形另填 `topBaseCm, bottomBaseCm`）
   - `VOXEL_CONTAINER_3D`（三视图数积木/长正方体表面积体积/排水法测体积/圆柱圆锥体积）：
     * `mode` 枚举：`"voxel_three_views"` (`heightGrid:[[2,1],[1,1]]`) | `"cuboid_measure"` (`lengthCm, widthCm, heightCm, isCube`) | `"water_displacement"` (`tankLengthCm, tankWidthCm, waterRise` 或 `initialWaterHeightCm, finalWaterHeightCm`) | `"cone_cylinder_pour"` (`solidShape:"cone"|"cylinder", radiusCm, heightCm`)
   - `DATA_COORDS_3D`（地图方向与距离 / 方格数对 / 小棒点阵规律 / 平均数移多补少 —— **严禁无 `barValues` 误落入 `mean_leveling`！**）：
     * **地图观测点方向与距离**（北偏东/东偏北/南偏西/西偏北等方位角+距离，如大本营/观测点/奇思妙想方向距离题）：必须用 `{"mode":"coords_direction","coordsSubMode":"compass_bearing","baseDirection":"北"|"东"|"南"|"西","turnDirection":"东"|"北"|"西"|"南","bearingAngleDeg":30,"bearingDistanceM":200,"scaleMPerUnit":100,"originLabel":"观测点","destinationLabel":"目标点"}`（兼容 `"mode":"compass_direction"`, `bearingBase`, `bearingOffsetDeg`, `distanceM`, `targetLabel`）！**绝不可误入 `PROTRACTOR_SHADOW_3D`！**
     * **方格数对**：`{"mode":"coords_direction","coordsSubMode":"grid_pair_path","startCoord":[1,1],"targetCoord":[4,5],"originLabel":"起点","destinationLabel":"终点"}`
     * **小棒摆三角形/正方形与点阵规律**：`{"mode":"pattern_sequence","patternVariant":"triangle_sticks"|"square_sticks"|"square_dots"|"triangular_dots","shownGroups":4,"queryN":10}`（兼容 `patternType:"matchstick_triangles"|"dot_squares"`, `termN`, `firstTerm`, `commonDiff`）
     * **平均数移多补少**（**仅限明确求平均数且给出真实数据数组**）：`{"mode":"mean_leveling","barValues":[8,12,6,10],"barLabels":["第1组",...],"unitLabel":"个"}`
   - `CLOCK_TIME_MONEY_3D`（钟表时刻与经过时间/时针分针夹角/人民币元角分）：
     * `"clock_elapsed"`: `queryKind:"find_elapsed"|"find_end"|"find_start", startHour, startMinute, endHour, endMinute, elapsedMinutes`
     * `"clock_angle"`: `hour, minute`
     * `"rmb_money"`: `moneyVariant:"pay_change"|"add_sum"|"unit_convert", priceFen, paidFen, amountFen, itemFens`
   - `PROTRACTOR_SHADOW_3D`（量角器单角测量与余补对顶角 / 复合阴影面积 / 比例尺 / 视线盲区）：
     * `"protractor_measure"`（兼容 `"angle_protractor"`，**仅限用量角器量单个角或求余角/补角/对顶角**，必填 `angleDeg`）
     * `"composite_shadow"`（外方内圆/外圆内方/叶形阴影，必填 `shadowVariant:"square_inscribed_circle"|"circle_inscribed_square"|"leaf_lens_overlap"`, `radiusCm` 或 `squareSideCm`）
     * `"scale_map"`（比例尺，必填 `scaleAntecedent`, `scaleConsequent`, `mapDistanceCm` 或 `actualDistanceCm`）
     * `"sightline_blind_zone"`（视线盲区，必填 `observerEyeHeightM, wallHeightM, observerToWallDistM`）
   - `PIE_PIGEONHOLE_3D`（扇形统计图/鸽巢抽屉最不利原则/周期余数与分解质因数）：
     * `"pie_chart"` (`categoryName, percent` 或 `centralAngleDeg, partAmount` 或 `totalAmount, unitLabel`) | `"pigeonhole"` (`pigeonholeVariant:"distribute_into_drawers"|"worst_case_draw", itemsN, containersK` 或 `colorCount, targetSameCount`) | `"cycle_prime"` (`cyclePrimeVariant:"periodic_cycle"|"prime_factorization", cycleItems, targetIndex` 或 `targetNumber`)
   - **`UNIVERSAL_MATH_3D` — 万能精确声明式 3D 建模舞台（核心兜底王牌！）**：
     * 固定统筹模板：`"archetype"` in `"tea_scheduling"` (`washKettleMin, boilWaterMin, washCupMin, findTeaMin, brewTeaMin`) | `"pancake_optim"` (`pancakeCount, minsPerSide, panCapacity`) | `"pairing_handshake"` (`isHandshakeCycle, groupACount, groupBCount`) | `"tiered_discount"` (`baseKm, baseFare, perExtraKmFare, tripKm` 或 `subType:"shopping_discount", originalPrice, discountRate`) | `"gcd_lcm_tiling"` (`isLcmMode, rectLength, rectWidth`)
     * **`"archetype": "custom_declarative"` 万能声明式建模（重中之重！）**：凡遇到**三角形分类（按角分锐角/直角/钝角三角形、按边分等腰/等边、露出一角猜三角形类型）、三角形三边关系（任意两边之和大于第三边）、多边形沿对角线分三角形求内角和、认识角/数图形中的角/线段/三角形个数、用字母表示数（如青蛙儿歌 `1只4条腿, 2只8条腿, a只4a条腿`）、正比例/反比例填表与判断、分类讨论（如正方形剪去一个角）、图文比多少/连加连减应用题、轴对称多图形辨析、逻辑推理、一组口算题等不固定套前 15 个算式槽位的小学数学原题**，**严禁返回 `OUT_OF_SCOPE`！必须优先路由到 `PLANE_MORPHER_3D`（多边形/三角形内角和用 `"mode":"angle_sum_180"`, `"polygonSides":4`）或 `"problem_family": "UNIVERSAL_MATH_3D"` + `"archetype": "custom_declarative"` 实时生成贴合原题的 `bars` + `stepSnapshots` 解答！**
     * `custom_declarative` 的 `params` 标准结构示例：
       ```json
       {
         "archetype": "custom_declarative",
         "title": "贴合原题的具体中文标题",
         "unitLabel": "条",
         "bars": [{"label": "1只青蛙腿数", "value": 4}, {"label": "2只青蛙腿数", "value": 8}, {"label": "3只青蛙腿数", "value": 12}],
         "stepSnapshots": [
           {"label": "找每只青蛙规律", "formula": "1 × 4 = 4，2 × 4 = 8", "description": "1只青蛙1张嘴、2只眼睛、4条腿，腿数总是只数的4倍。"},
           {"label": "用字母a概括关系", "formula": "a只青蛙：a张嘴、2a只眼睛、4a条腿", "description": "当青蛙有a只时，嘴是a张，眼睛是2×a只，腿是4×a条！"}
         ],
         "summaryText": "a只青蛙 a张嘴，2a只眼睛 4a条腿",
         "fullAnswerText": "每只青蛙有1张嘴、2只眼睛、4条腿，所以a只青蛙有a张嘴、2×a只眼睛、4×a条腿。"
       }
       ```
   - （注：第 17 号实时编程式引擎 `LIVE_GEN_3D` 由独立流式生成器直通驱动，本结构化抽槽器仅在上述 16 个确定性引擎与 `OUT_OF_SCOPE` 中选择。）
5. **异常图片与超纲边界判定规则**（仅在以下情形输出 `"problem_family": "OUT_OF_SCOPE"` 并精确填写 `out_of_scope_reason`）：
   - **非数学题图片**（纯自然风景、生活人物照、无题目的封面/目录页，或仅为纯风景/百科照片卡片——虽带山峰高度/海拔/年代等说明字，但图中无任何问号、填空框、等号或“求/几/多少/算/比/排”等提问指令）：必须返回 `"problem_family": "OUT_OF_SCOPE"`, `"out_of_scope_reason": "non_math_image"`。
   - **未裁剪的整页多道独立大题图（严格收紧判据！）**：**只有当图片是未裁剪的整页教材/试卷，同时包含 3 道及以上题号独立（如同时出现独立的 `1. ...`、`2. ...`、`3. ...` 多道互不相干的应用题）时**，才输出 `"problem_family": "OUT_OF_SCOPE"`, `"out_of_scope_reason": "multi_problem_detected"`！
     * **严禁误报红线**：若图片是**单道大题**——哪怕题内含 `(1)(2)(3)` 递进小问、`算一算` 一组口算式、小棒第1/2/3图、正方形剪去一角的多种剪法对比图、轴对称多个图形判断、正反比例一张表格多列填空、或上方仅附带一句无设问动手准备语——**一律视为单道题正常建模求解，绝不输出 `multi_problem_detected`！**
   - **其他超纲题型**（沿对角线45°斜折方格纸 `diagonal_fold_unsupported`、同一张纸连续折叠2次及以上剪纸 `multi_step_fold_unsupported`、变速加减速运动 `non_uniform_or_turnback_motion_unsupported`、圆锥/球体切截面 `unsupported_solid_geometry`、大学高等数学 `advanced_higher_math_out_of_elementary_scope`）：返回 `"problem_family": "OUT_OF_SCOPE"` 并填好 `out_of_scope_reason` 与最贴近的 `related_topic_hint`。（注意：普通单次对折的轴对称图形识别完全支持，绝不误判为超纲！）
6. 仅输出严格合法的 JSON 对象：
{
  "problem_family": "GRID_FOLD_2D3D" | "LINEAR_MOTION" | "CUBE_NET_FOLD" | "SOLID_SLICE" | "CUBE_ROLL_STAMP" | "COUNTERS_BLOCKS_3D" | "BAR_FRACTION_3D" | "BALANCE_LOGIC_3D" | "MOTION_EXTENDED_3D" | "PLANE_MORPHER_3D" | "VOXEL_CONTAINER_3D" | "DATA_COORDS_3D" | "UNIVERSAL_MATH_3D" | "CLOCK_TIME_MONEY_3D" | "PROTRACTOR_SHADOW_3D" | "PIE_PIGEONHOLE_3D" | "OUT_OF_SCOPE",
  "confidence": 0.0~1.0,
  "extracted_stem_text": "从图片完整识别出的中文题干与图中标注数值文本",
  "out_of_scope_reason": null | "string",
  "related_topic_hint": null | "GRID_FOLD_2D3D" | "LINEAR_MOTION" | "CUBE_NET_FOLD" | "SOLID_SLICE" | "CUBE_ROLL_STAMP" | "COUNTERS_BLOCKS_3D" | "BAR_FRACTION_3D" | "BALANCE_LOGIC_3D" | "MOTION_EXTENDED_3D" | "PLANE_MORPHER_3D" | "VOXEL_CONTAINER_3D" | "DATA_COORDS_3D" | "UNIVERSAL_MATH_3D" | "CLOCK_TIME_MONEY_3D" | "PROTRACTOR_SHADOW_3D" | "PIE_PIGEONHOLE_3D",
  "evidence_spans": ["题干/题图可反查证据短语"],
  "uncertain_field": null | {
    "field": "foldIndex",
    "bbox": [0.42, 0.18, 0.58, 0.82],
    "question": "折线在第 2 列和第 3 列之间吗？",
    "suggested_value": 2,
    "alt_value": 1,
    "confirm_label": "对，在第 2｜3 列之间",
    "alt_label": "改到第 1｜2 列之间"
  },
  "params": { ... }
}"""

REALTIME_DECLARATIVE_SOLVER_SYSTEM_PROMPT = """你是 Popbook 小学数学（1～6年级）原题实时 3D 互动讲题建模导师。
请仔细审阅用户上传的原题图片（若有）和题干文字（若有），包括几何图形、遮挡露角、边长/角度标注、表格、选项 A/B/C/D 及多小问 (1)(2)。

【判定与零幻觉铁律】
1. 若图片确实不是数学题（纯风景照、人物生活照、无任何设问的封面/插画），仅返回：
   `{"status": "NON_MATH", "reason": "未在图片中识别到数学题目"}`
2. 若图片因裁剪不全或题干残缺导致**根本无法算出确定答案**（例如求图形面积却把底和高全裁掉了且图中无任何网格刻度、求相遇时间却缺少速度或路程），严禁编造条件，返回：
   `{"status": "MISSING_CONDITION", "extracted_stem_text": "已识别到的文字", "reason": "具体说明缺少了哪个关键条件"}`
3. **只要是一道可解答的小学数学题**（无论概念推理、露出一角猜三角形类型、三角形三边关系、多边形沿对角线分三角形求内角和、数图形个数、图文应用题、图表规律等），**必须返回 `"status": "SOLVED"`** 并构造完整的 3D 声明式讲题 JSON：
   - `extracted_stem_text`: 完整准确的中文题干与图中标注文字
   - `title`: 针对这道原题的专属中文标题（禁止泛化套话）
   - `unitLabel`: 贴合原题的单位（如 `"°"`、`"cm"`、`"个"`、`"种"`、`"元"` 等）
   - `bars`: `2~5` 根直观代表本题核心数量/角度/边长/情况对比的 3D 柱体 `[{"label": "简短名称", "value": 非负数值}, ...]`（所有数值必须 100% 源自本题真实条件或正确推导结果，严禁编造无关数字！）
   - `stepSnapshots`: `3` 步循序渐进、像温柔小学老师一样的讲解步骤：
     `[{"label": "步骤短标题", "formula": "核心算式或关系式", "description": "亲切自然、口语化的分步讲解（40～75字）"}, ...]`
   - `summaryText`: 简明最终答案（`<= 40` 字，直接回答原题所问！）
   - `fullAnswerText`: 完整温暖的总结陈词（`1～2` 句口语结论）

仅输出严格合法的 JSON 对象，勿输出任何 Markdown 解释文字。"""


# Forbidden keys that an LLM might hallucinate if it tries to solve the problem itself
FORBIDDEN_SOLVER_KEYS = frozenset(
    {
        "answer",
        "final_answer",
        "solution",
        "solved_truth",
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
        "stampShapes",
        "thirdStampShape",
        "altDirectionExplanation",
    }
)

try:
    from server.text_parser import TEXT_OUT_OF_SCOPE_RULES
except ImportError:  # pragma: no cover
    from text_parser import TEXT_OUT_OF_SCOPE_RULES  # type: ignore

OUT_OF_SCOPE_PATTERNS: List[Tuple[str, str, str]] = list(TEXT_OUT_OF_SCOPE_RULES)


@dataclass
class VLMExtractionResult:
    provider: str
    model: str
    problem_family: str
    confidence: float
    params: Dict[str, Any]
    uncertain_field: Optional[Dict[str, Any]] = None
    out_of_scope_reason: Optional[str] = None
    related_topic_hint: Optional[str] = None
    evidence_spans: List[str] = field(default_factory=list)
    input_tokens: int = 0
    output_tokens: int = 0
    latency_ms: float = 0.0
    is_retry: bool = False
    is_fallback: bool = False
    attempt_count: int = 1
    stripped_forbidden_keys: List[str] = field(default_factory=list)
    extracted_stem_text: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "provider": self.provider,
            "model": self.model,
            "problem_family": self.problem_family,
            "confidence": self.confidence,
            "params": self.params,
            "extracted_stem_text": self.extracted_stem_text,
            "uncertain_field": self.uncertain_field,
            "out_of_scope_reason": self.out_of_scope_reason,
            "related_topic_hint": self.related_topic_hint,
            "evidence_spans": self.evidence_spans,
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "latency_ms": round(self.latency_ms, 2),
            "is_retry": self.is_retry,
            "is_fallback": self.is_fallback,
            "attempt_count": self.attempt_count,
            "stripped_forbidden_keys": self.stripped_forbidden_keys,
        }


class VLMTelemetryTracker:
    """Separately tracks primary calls, retries, fallback calls, stub calls, and token budgets."""

    def __init__(self) -> None:
        self.primary_calls: int = 0
        self.retry_calls: int = 0
        self.fallback_calls: int = 0
        self.stub_calls: int = 0
        self.total_input_tokens: int = 0
        self.total_output_tokens: int = 0
        self.by_provider: Dict[str, Dict[str, int]] = {
            "bailian_qwen_vl": {"calls": 0, "input_tokens": 0, "output_tokens": 0, "errors": 0},
            "volc_doubao_vision": {"calls": 0, "input_tokens": 0, "output_tokens": 0, "errors": 0},
            "offline_stub": {"calls": 0, "input_tokens": 0, "output_tokens": 0, "errors": 0},
        }

    def record(self, res: VLMExtractionResult) -> None:
        bucket = self.by_provider.setdefault(
            res.provider,
            {"calls": 0, "input_tokens": 0, "output_tokens": 0, "errors": 0},
        )
        bucket["calls"] += 1
        bucket["input_tokens"] += res.input_tokens
        bucket["output_tokens"] += res.output_tokens
        self.total_input_tokens += res.input_tokens
        self.total_output_tokens += res.output_tokens

        if res.provider == "offline_stub":
            self.stub_calls += 1
        elif res.is_fallback:
            self.fallback_calls += 1
        else:
            self.primary_calls += 1

        if res.is_retry:
            self.retry_calls += 1

    def record_error(self, provider: str) -> None:
        bucket = self.by_provider.setdefault(
            provider,
            {"calls": 0, "input_tokens": 0, "output_tokens": 0, "errors": 0},
        )
        bucket["errors"] += 1

    def snapshot(self) -> Dict[str, Any]:
        return {
            "primary_calls": self.primary_calls,
            "retry_calls": self.retry_calls,
            "fallback_calls": self.fallback_calls,
            "stub_calls": self.stub_calls,
            "total_input_tokens": self.total_input_tokens,
            "total_output_tokens": self.total_output_tokens,
            "by_provider": {k: dict(v) for k, v in self.by_provider.items()},
        }


DECLARATIVE_UNIVERSAL_KEYS = frozenset(
    {
        "bars",
        "nodes",
        "links",
        "gridTiles",
        "stepSnapshots",
        "equationLines",
        "summaryText",
        "fullAnswerText",
        "title",
        "titleOverride",
        "unitLabel",
        "expression",
    }
)

FIXED_ENGINE_FORBIDDEN_TEXT_KEYS = frozenset(
    {
        "summaryText",
        "fullAnswerText",
        "equationLines",
    }
)


def sanitize_vlm_json(raw_obj: Dict[str, Any]) -> Tuple[Dict[str, Any], List[str]]:
    """
    Strips any forbidden answer/solution fields so LLM output can NEVER bypass
    the deterministic solver (`solvers_py.py`).
    For `UNIVERSAL_MATH_3D` with `custom_declarative` (or declarative primitives),
    explicitly preserves `bars`, `stepSnapshots`, `equationLines`, `summaryText`,
    `fullAnswerText`, `title`, and `unitLabel` inside `params` for arithmetic verification.
    """
    stripped: List[str] = []
    cleaned: Dict[str, Any] = {}
    family = str(raw_obj.get("problem_family") or "")
    raw_params = raw_obj.get("params") if isinstance(raw_obj.get("params"), dict) else {}
    is_universal_declarative = family == "UNIVERSAL_MATH_3D" and (
        raw_params.get("archetype") == "custom_declarative"
        or any(k in raw_params or k in raw_obj for k in ("bars", "stepSnapshots", "nodes", "gridTiles"))
    )

    for k, v in raw_obj.items():
        if k in FORBIDDEN_SOLVER_KEYS:
            stripped.append(k)
            continue
        if not is_universal_declarative and k in FIXED_ENGINE_FORBIDDEN_TEXT_KEYS:
            stripped.append(k)
            continue
        if k == "params" and isinstance(v, dict):
            clean_params: Dict[str, Any] = {}
            for pk, pv in v.items():
                if pk in FORBIDDEN_SOLVER_KEYS:
                    stripped.append(f"params.{pk}")
                elif not is_universal_declarative and pk in FIXED_ENGINE_FORBIDDEN_TEXT_KEYS:
                    stripped.append(f"params.{pk}")
                else:
                    clean_params[pk] = pv
            cleaned[k] = clean_params
        else:
            cleaned[k] = v

    if is_universal_declarative:
        p_out = dict(cleaned.get("params") or {})
        p_out.setdefault("archetype", "custom_declarative")
        for dk in DECLARATIVE_UNIVERSAL_KEYS:
            if dk not in p_out and dk in raw_obj and raw_obj[dk] is not None:
                p_out[dk] = raw_obj[dk]
        cleaned["params"] = p_out

    return cleaned, stripped


def _extract_json_block(text: str) -> Dict[str, Any]:
    raw = (text or "").strip()
    if not raw:
        raise ValueError("模型返回为空，无法解析 JSON")

    def _try_parse_dict(candidate_str: str) -> Optional[Dict[str, Any]]:
        s = (candidate_str or "").strip()
        if not s:
            return None
        for attempt_str in (s, re.sub(r",\s*([}\]])", r"\1", s)):
            try:
                obj = json.loads(attempt_str, strict=False)
                if isinstance(obj, dict):
                    return obj
            except Exception:
                pass
        return None

    def _score_parsed_dict(d: Dict[str, Any]) -> Tuple[int, int]:
        priority = 0
        if "sceneCode" in d:
            priority += 10
        if "status" in d or "problem_family" in d:
            priority += 5
        if "steps" in d or "params" in d:
            priority += 3
        return priority, len(d)

    parsed_candidates: List[Dict[str, Any]] = []

    # 1) Direct parse of the whole string
    direct = _try_parse_dict(raw)
    if direct is not None:
        return direct

    # 2) All non-greedy fenced ```json ... ``` or ``` ... ``` blocks
    for fenced in re.findall(r"```(?:json)?\s*([\s\S]*?)```", raw, flags=re.IGNORECASE):
        d = _try_parse_dict(fenced)
        if d is not None:
            parsed_candidates.append(d)

    # 3) Incremental JSONDecoder scan across every `{` followed by `"` or `}`
    #    (cleanly skips stray `{...}` in prose / formulas / JS snippets!)
    decoder = json.JSONDecoder(strict=False)
    pos = 0
    n = len(raw)
    while pos < n:
        brace_idx = raw.find("{", pos)
        if brace_idx == -1:
            break
        # Peek first non-whitespace char after `{`
        j = brace_idx + 1
        while j < n and raw[j] in " \t\r\n":
            j += 1
        if j < n and raw[j] in ('"', "}"):
            try:
                obj, end_idx = decoder.raw_decode(raw, brace_idx)
                if isinstance(obj, dict):
                    parsed_candidates.append(obj)
                    pos = max(end_idx, brace_idx + 1)
                    continue
            except Exception:
                pass
        pos = brace_idx + 1

    if parsed_candidates:
        parsed_candidates.sort(key=_score_parsed_dict, reverse=True)
        return parsed_candidates[0]

    # 4) Fallback greedy brace slice + trailing comma cleanup
    fence_match = re.search(r"```(?:json)?\s*(\{[\s\S]*\})\s*```", raw, flags=re.IGNORECASE)
    candidate = fence_match.group(1) if fence_match else raw
    brace_start = candidate.find("{")
    brace_end = candidate.rfind("}")
    if brace_start != -1 and brace_end > brace_start:
        sliced = candidate[brace_start : brace_end + 1]
    elif brace_start != -1:
        sliced = candidate[brace_start:]
    else:
        sliced = candidate

    fallback_obj = _try_parse_dict(sliced)
    if fallback_obj is not None:
        return fallback_obj

    # 5) Graceful partial-JSON salvage when VLM hits max_tokens mid-stream
    m_fam = re.search(r'"problem_family"\s*:\s*"([^"]+)"', raw)
    m_stem = re.search(r'"extracted_stem_text"\s*:\s*"((?:\\.|[^"\\])*)"?', raw, flags=re.DOTALL)
    m_conf = re.search(r'"confidence"\s*:\s*(\d+(?:\.\d+)?)', raw)
    m_oos = re.search(r'"out_of_scope_reason"\s*:\s*"([^"]+)"', raw)
    if m_fam or m_stem:
        stem_recovered = (m_stem.group(1) if m_stem else "").replace("\\n", " ").replace('\\"', '"').strip()
        return {
            "problem_family": m_fam.group(1) if m_fam else "UNIVERSAL_MATH_3D",
            "confidence": float(m_conf.group(1)) if m_conf else 0.9,
            "extracted_stem_text": stem_recovered,
            "out_of_scope_reason": m_oos.group(1) if m_oos else None,
            "params": {},
        }

    try:
        return json.loads(sliced, strict=False)
    except Exception as exc:
        preview = re.sub(r"\s+", " ", raw[:180])
        raise ValueError(f"{exc} | raw_preview={preview!r}") from exc


def _decode_raw_b64_prefix(image_base64_or_url: str, max_chars: int = 64) -> bytes:
    raw = image_base64_or_url.strip()
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1].strip()
    snippet = re.sub(r"\s+", "", raw)[:max_chars]
    pad = (-len(snippet)) % 4
    if pad:
        snippet += "=" * pad
    try:
        return base64.b64decode(snippet, validate=False)
    except Exception:
        return b""


def _has_real_image_payload(image_base64_or_url: Optional[str]) -> bool:
    """
    Checks whether `image_base64_or_url` is a real remote URL (`http://`/`https://`)
    or base64-encoded raster image bytes (PNG, JPEG, BMP, GIF, WebP, HEIC/AVIF).
    Prevents empty strings or synthetic non-image ASCII test placeholders from hitting remote Vision APIs.
    """
    if not image_base64_or_url or not isinstance(image_base64_or_url, str):
        return False
    s = image_base64_or_url.strip()
    if not s:
        return False
    if s.startswith(("http://", "https://")):
        return True
    head = _decode_raw_b64_prefix(s, max_chars=64)
    if len(head) < 12:
        return False
    return (
        head.startswith(b"\x89PNG\r\n\x1a\n")
        or head.startswith(b"\xff\xd8\xff")
        or head.startswith(b"BM")
        or head.startswith((b"GIF87a", b"GIF89a"))
        or (head.startswith(b"RIFF") and head[8:12] == b"WEBP")
        or head[4:8] == b"ftyp"
    )


def _sniff_b64_image_mime(image_base64: str) -> str:
    head = _decode_raw_b64_prefix(image_base64, max_chars=64)
    if head.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if head.startswith(b"RIFF") and len(head) >= 12 and head[8:12] == b"WEBP":
        return "image/webp"
    if head.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if head.startswith(b"BM"):
        return "image/bmp"
    return "image/jpeg"


def _optimize_b64_image_for_vlm(image_base64_or_url: str, max_dim: int = 960) -> str:
    """
    Compresses oversized high-megapixel base64 photos (> ~95KB) down to max side `max_dim` JPEG (q=82)
    so Doubao / Qwen-VL prefill stays ~700 vision tokens (~1.8s end-to-end) while preserving crisp OCR clarity.
    Leaves http(s) URLs and compact images completely untouched.
    """
    raw = image_base64_or_url.strip()
    if raw.startswith(("http://", "https://")):
        return raw
    b64_part = raw.split(",", 1)[1].strip() if (raw.startswith("data:") and "," in raw) else raw
    if len(b64_part) < 128_000:
        return raw if raw.startswith("data:") else f"data:{_sniff_b64_image_mime(b64_part)};base64,{b64_part}"

    try:
        img_bytes = base64.b64decode(re.sub(r"\s+", "", b64_part), validate=False)
    except Exception:
        return raw if raw.startswith("data:") else f"data:{_sniff_b64_image_mime(b64_part)};base64,{b64_part}"

    # 1) Fast in-memory Pillow path if installed
    try:
        import io
        from PIL import Image  # type: ignore

        with Image.open(io.BytesIO(img_bytes)) as im:
            w, h = im.size
            if max(w, h) <= max_dim and len(img_bytes) <= 180_000:
                return f"data:{_sniff_b64_image_mime(b64_part)};base64,{b64_part}"
            scale = min(1.0, float(max_dim) / float(max(w, h)))
            nw, nh = max(1, int(round(w * scale))), max(1, int(round(h * scale)))
            rgb_im = im.convert("RGB")
            if (nw, nh) != (w, h):
                resample = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.BICUBIC)
                rgb_im = rgb_im.resize((nw, nh), resample)
            out_buf = io.BytesIO()
            rgb_im.save(out_buf, format="JPEG", quality=82, optimize=True)
            opt_b64 = base64.b64encode(out_buf.getvalue()).decode("ascii")
            return f"data:image/jpeg;base64,{opt_b64}"
    except Exception:
        pass

    # 2) Zero-dependency macOS `sips` fallback (~18ms)
    try:
        import shutil
        import subprocess
        import tempfile

        sips_bin = shutil.which("sips") or ("/usr/bin/sips" if os.path.exists("/usr/bin/sips") else None)
        if sips_bin:
            with tempfile.TemporaryDirectory(prefix="popbook_vlm_") as td:
                in_p = os.path.join(td, "in.img")
                out_p = os.path.join(td, "out.jpg")
                with open(in_p, "wb") as f:
                    f.write(img_bytes)
                subprocess.run(
                    [sips_bin, "-Z", str(max_dim), "-s", "format", "jpeg", "-s", "formatOptions", "82", in_p, "--out", out_p],
                    capture_output=True,
                    timeout=3.0,
                    check=True,
                )
                with open(out_p, "rb") as rf:
                    opt_b64 = base64.b64encode(rf.read()).decode("ascii")
                    return f"data:image/jpeg;base64,{opt_b64}"
    except Exception:
        pass

    return raw if raw.startswith("data:") else f"data:{_sniff_b64_image_mime(b64_part)};base64,{b64_part}"


def _normalize_optional_stem(raw_val: Any) -> Optional[str]:
    if raw_val is None:
        return None
    s = str(raw_val).strip()
    return s if s else None


class DualVLMAdapter:
    """
    Production + Offline-Eval Dual Vision-Language Model Adapter:
    - Primary: Alibaba Cloud Bailian (`DASHSCOPE_API_KEY`, Qwen-VL)
    - Control / Fallback: Volcengine Ark (`ARK_API_KEY`, Doubao-Vision with native model candidate fallback)
    - Offline Stub: Zero-dependency deterministic extractor when external keys are absent or stub payload provided.
    """

    BAILIAN_ENDPOINT = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"
    BAILIAN_MODEL_CANDIDATES: Tuple[str, ...] = (
        "qwen3.8-flash",
        "qwen3-vl-plus",
        "qwen3.5-flash",
        "qwen3.5-plus",
    )
    ARK_ENDPOINT = "https://ark.cn-beijing.volces.com/api/v3/chat/completions"
    ARK_MODEL_CANDIDATES: Tuple[str, ...] = (
        "doubao-seed-2-1-lite-260915",
        "doubao-seed-2-1-pro-260915",
        "doubao-seed-2-0-lite-260428",
        "doubao-seed-2-0-mini-260428",
        "kimi-k3-1-pro-261024",
        "deepseek-v4-1-flash-261017",
        "glm-5-3-flash-260828",
    )
    ARK_VISION_MODEL_CANDIDATES: Tuple[str, ...] = ARK_MODEL_CANDIDATES

    def __init__(
        self,
        dashscope_api_key: Optional[str] = None,
        ark_api_key: Optional[str] = None,
        bailian_model: Optional[str] = None,
        ark_model: Optional[str] = None,
        timeout_sec: float = 18.0,
        http_transport: Optional[Callable[[str, Dict[str, str], Dict[str, Any], float], Dict[str, Any]]] = None,
    ) -> None:
        self._dashscope_key = (
            dashscope_api_key if dashscope_api_key is not None else os.environ.get("DASHSCOPE_API_KEY", "")
        )
        self._ark_key = ark_api_key if ark_api_key is not None else os.environ.get("ARK_API_KEY", "")
        self.bailian_model = (
            (bailian_model or os.environ.get("DASHSCOPE_VLM_MODEL") or "qwen3.8-flash").strip()
            or "qwen3.8-flash"
        )
        self.ark_model = (
            (ark_model or os.environ.get("ARK_VLM_MODEL") or "doubao-seed-2-1-lite-260915").strip()
            or "doubao-seed-2-1-lite-260915"
        )
        self.timeout_sec = timeout_sec
        self._uses_custom_transport = http_transport is not None
        self._http_transport = http_transport or self._default_urllib_post
        self.telemetry = VLMTelemetryTracker()

    def key_status(self) -> Dict[str, bool]:
        """Safe boolean status for health checks — NEVER exposes raw key strings."""
        return {
            "bailian_qwen_vl_configured": bool(self._dashscope_key),
            "volc_doubao_vision_configured": bool(self._ark_key),
        }

    def _bailian_candidate_models(self) -> List[str]:
        ordered: List[str] = []
        for cand in (self.bailian_model, *self.BAILIAN_MODEL_CANDIDATES):
            if cand and cand not in ordered:
                ordered.append(cand)
        return ordered

    def _ark_candidate_models(self) -> List[str]:
        ordered: List[str] = []
        for cand in (self.ark_model, *self.ARK_MODEL_CANDIDATES):
            if cand and cand not in ordered:
                ordered.append(cand)
        return ordered

    @classmethod
    def _is_bailian_model_mismatch_error(cls, exc: Exception) -> bool:
        """
        Returns True when Alibaba Bailian DashScope rejects a model with HTTP 400 / 403 / 404
        (e.g., `403 Access denied` on `qwen-vl-max-latest` or deprecated/unactivated model),
        allowing immediate automatic switch to the next available vision candidate.
        Returns False for network timeouts, 401 invalid API key, 429 rate limits, or 5xx.
        """
        if not isinstance(exc, urllib.error.HTTPError):
            return False
        if exc.code in (403, 404):
            return True
        if exc.code != 400:
            return False
        detail_lower = cls.extract_http_error_detail(exc).lower()
        if "image" in detail_lower and not any(
            tok in detail_lower for tok in ("model", "notfound", "access", "denied", "unsupported")
        ):
            return False
        return True

    @staticmethod
    def extract_http_error_detail(exc: Exception) -> str:
        """Safely reads & caches response body from `urllib.error.HTTPError` for error classification."""
        if not isinstance(exc, urllib.error.HTTPError):
            return str(exc)
        body_text = ""
        try:
            cached = getattr(exc, "_cached_body_text", None)
            if cached is not None:
                body_text = str(cached)
            elif exc.fp is not None:
                raw_bytes = exc.read()
                body_text = (
                    raw_bytes.decode("utf-8", errors="replace")
                    if isinstance(raw_bytes, (bytes, bytearray))
                    else str(raw_bytes)
                )
                setattr(exc, "_cached_body_text", body_text)
        except Exception:
            body_text = ""
        return f"HTTP {exc.code} {exc.reason or ''} {body_text}".strip()

    @classmethod
    def _is_ark_model_mismatch_error(cls, exc: Exception) -> bool:
        """
        Returns True ONLY when Volcengine Ark returns HTTP 400 / 404 (or explicit `ModelNotOpen` /
        `InvalidEndpointOrModel`) due to native model activation or model-name mismatch.
        Returns False for network timeouts, DNS/proxy errors, auth 401, rate limits 429, or 5xx
        so timeouts NEVER repeat across multiple model candidates.
        """
        if not isinstance(exc, urllib.error.HTTPError):
            return False
        detail_lower = cls.extract_http_error_detail(exc).lower()
        if any(tok in detail_lower for tok in ("modelnotopen", "invalidendpointormodel", "modelnotfound")):
            return True
        if exc.code == 404:
            return True
        if exc.code != 400:
            return False
        # Do not retry different models if HTTP 400 explicitly blames corrupt image data rather than model/endpoint
        if "image" in detail_lower and "model" not in detail_lower and "endpoint" not in detail_lower:
            return False
        return True

    @staticmethod
    def _default_urllib_post(
        url: str,
        headers: Dict[str, str],
        payload: Dict[str, Any],
        timeout_sec: float,
    ) -> Dict[str, Any]:
        body = json.dumps(payload).encode("utf-8")
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw)

    def _call_openai_compatible_vlm(
        self,
        provider: str,
        endpoint: str,
        api_key: str,
        model: str,
        image_base64_or_url: Optional[str],
        stem_hint: Optional[str],
        is_retry: bool = False,
        is_fallback: bool = False,
        attempt_count: int = 1,
    ) -> VLMExtractionResult:
        t0 = time.perf_counter()
        user_content: List[Dict[str, Any]] = []
        if image_base64_or_url:
            img_url = _optimize_b64_image_for_vlm(image_base64_or_url, max_dim=960)
            user_content.append({"type": "image_url", "image_url": {"url": img_url}})
        prompt_text = (
            "请从该图中提取完整题干文字与标注数值 `extracted_stem_text`（单行紧凑文本，勿写长篇插图散文，"
            "`evidence_spans` 最多2条短语）及严格合法的 JSON 对象（前15个固定引擎严禁输出答案；"
            "`UNIVERSAL_MATH_3D` 的 `custom_declarative` 请输出精简 `bars` 与 2~3 步 `stepSnapshots`）。"
        )
        if stem_hint:
            prompt_text += f"\n补充题干文本线索：{stem_hint}"
        user_content.append({"type": "text", "text": prompt_text})

        payload: Dict[str, Any] = {
            "model": model,
            "temperature": 0.0,
            "max_tokens": 1400 if provider == "volc_doubao_vision" else 1100,
            "messages": [
                {"role": "system", "content": VLM_EXTRACTION_SYSTEM_PROMPT},
                {"role": "user", "content": user_content},
            ],
        }
        if provider == "volc_doubao_vision":
            payload["thinking"] = {"type": "disabled"}
        elif "dashscope.aliyuncs.com" in endpoint.lower():
            payload["enable_thinking"] = False
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        }

        effective_timeout = max(self.timeout_sec, 18.0) if provider == "volc_doubao_vision" else self.timeout_sec
        try:
            resp_data = self._http_transport(endpoint, headers, payload, effective_timeout)
        except urllib.error.HTTPError as exc:
            detail_lower = self.extract_http_error_detail(exc).lower()
            is_explicit_model_err = any(
                tok in detail_lower for tok in ("modelnotopen", "invalidendpointormodel", "modelnotfound", "not activated", "access denied")
            )
            if provider == "volc_doubao_vision" and "thinking" in payload and exc.code == 400 and not is_explicit_model_err:
                fallback_payload = dict(payload)
                fallback_payload.pop("thinking", None)
                resp_data = self._http_transport(endpoint, headers, fallback_payload, effective_timeout)
            elif "enable_thinking" in payload and exc.code == 400 and not is_explicit_model_err:
                fallback_payload = dict(payload)
                fallback_payload.pop("enable_thinking", None)
                resp_data = self._http_transport(endpoint, headers, fallback_payload, effective_timeout)
            else:
                raise
        latency_ms = (time.perf_counter() - t0) * 1000.0

        choices = resp_data.get("choices") or []
        raw_content = choices[0]["message"]["content"] if choices else "{}"
        parsed = _extract_json_block(raw_content)
        cleaned, stripped = sanitize_vlm_json(parsed)

        usage = resp_data.get("usage") or {}
        in_tok = int(usage.get("prompt_tokens", 1500))
        out_tok = int(usage.get("completion_tokens", 260))

        result = VLMExtractionResult(
            provider=provider,
            model=model,
            problem_family=str(cleaned.get("problem_family", "OUT_OF_SCOPE")),
            confidence=float(cleaned.get("confidence", 0.0)),
            params=dict(cleaned.get("params") or {}),
            uncertain_field=cleaned.get("uncertain_field"),
            out_of_scope_reason=cleaned.get("out_of_scope_reason"),
            related_topic_hint=cleaned.get("related_topic_hint"),
            evidence_spans=list(cleaned.get("evidence_spans") or []),
            input_tokens=in_tok,
            output_tokens=out_tok,
            latency_ms=latency_ms,
            is_retry=is_retry,
            is_fallback=is_fallback,
            attempt_count=attempt_count,
            stripped_forbidden_keys=stripped,
            extracted_stem_text=_normalize_optional_stem(cleaned.get("extracted_stem_text")),
        )
        self.telemetry.record(result)
        return result

    def _call_bailian_with_model_fallback(
        self,
        *,
        image_base64_or_url: Optional[str],
        stem_hint: Optional[str],
        base_attempt_count: int = 1,
    ) -> VLMExtractionResult:
        candidates = self._bailian_candidate_models()
        last_exc: Optional[Exception] = None
        attempt_no = base_attempt_count
        for idx, candidate_model in enumerate(candidates):
            try:
                res = self._call_openai_compatible_vlm(
                    provider="bailian_qwen_vl",
                    endpoint=self.BAILIAN_ENDPOINT,
                    api_key=self._dashscope_key,
                    model=candidate_model,
                    image_base64_or_url=image_base64_or_url,
                    stem_hint=stem_hint,
                    is_retry=(attempt_no > 1),
                    is_fallback=False,
                    attempt_count=attempt_no,
                )
                if idx > 0:
                    self.bailian_model = candidate_model
                return res
            except Exception as exc:
                last_exc = exc
                self.telemetry.record_error("bailian_qwen_vl")
                if idx + 1 < len(candidates) and self._is_bailian_model_mismatch_error(exc):
                    attempt_no += 1
                    continue
                # Transient non-model error: perform 1 primary retry on the current model
                attempt_no += 1
                try:
                    return self._call_openai_compatible_vlm(
                        provider="bailian_qwen_vl",
                        endpoint=self.BAILIAN_ENDPOINT,
                        api_key=self._dashscope_key,
                        model=candidate_model,
                        image_base64_or_url=image_base64_or_url,
                        stem_hint=stem_hint,
                        is_retry=True,
                        is_fallback=False,
                        attempt_count=attempt_no,
                    )
                except Exception as retry_exc:
                    last_exc = retry_exc
                    self.telemetry.record_error("bailian_qwen_vl")
                    if idx + 1 < len(candidates) and self._is_bailian_model_mismatch_error(retry_exc):
                        attempt_no += 1
                        continue
                    raise
        assert last_exc is not None
        raise last_exc

    def _call_ark_with_model_fallback(
        self,
        *,
        image_base64_or_url: Optional[str],
        stem_hint: Optional[str],
        is_retry: bool = False,
        is_fallback: bool = False,
        base_attempt_count: int = 1,
    ) -> VLMExtractionResult:
        candidates = self._ark_candidate_models()
        last_exc: Optional[Exception] = None
        for idx, candidate_model in enumerate(candidates):
            try:
                res = self._call_openai_compatible_vlm(
                    provider="volc_doubao_vision",
                    endpoint=self.ARK_ENDPOINT,
                    api_key=self._ark_key,
                    model=candidate_model,
                    image_base64_or_url=image_base64_or_url,
                    stem_hint=stem_hint,
                    is_retry=is_retry or (idx > 0),
                    is_fallback=is_fallback,
                    attempt_count=base_attempt_count + idx,
                )
                if idx > 0:
                    self.ark_model = candidate_model
                return res
            except Exception as exc:
                last_exc = exc
                self.telemetry.record_error("volc_doubao_vision")
                if idx + 1 < len(candidates) and self._is_ark_model_mismatch_error(exc):
                    continue
                raise
        assert last_exc is not None
        raise last_exc

    def _offline_stub_extract(
        self,
        stem_hint: Optional[str] = None,
        mock_payload: Optional[Dict[str, Any]] = None,
    ) -> VLMExtractionResult:
        """
        Zero-key offline evaluation & unit-test stub mode.
        Supports explicit simulated VLM payloads (`mock_payload`) or rule-based extraction from `stem_hint`.
        """
        t0 = time.perf_counter()

        if mock_payload is not None:
            cleaned, stripped = sanitize_vlm_json(mock_payload)
            res = VLMExtractionResult(
                provider="offline_stub",
                model="popbook-offline-vlm-stub-v1",
                problem_family=str(cleaned.get("problem_family", "OUT_OF_SCOPE")),
                confidence=float(cleaned.get("confidence", 0.92)),
                params=dict(cleaned.get("params") or {}),
                uncertain_field=cleaned.get("uncertain_field"),
                out_of_scope_reason=cleaned.get("out_of_scope_reason"),
                related_topic_hint=cleaned.get("related_topic_hint"),
                evidence_spans=list(cleaned.get("evidence_spans") or ["mock_payload"]),
                input_tokens=int(cleaned.get("simulated_input_tokens", 1500)),
                output_tokens=int(cleaned.get("simulated_output_tokens", 280)),
                latency_ms=(time.perf_counter() - t0) * 1000.0,
                stripped_forbidden_keys=stripped,
                extracted_stem_text=_normalize_optional_stem(cleaned.get("extracted_stem_text")),
            )
            self.telemetry.record(res)
            return res

        text = (stem_hint or "").strip()
        if not text:
            res = VLMExtractionResult(
                provider="offline_stub",
                model="popbook-offline-vlm-stub-v1",
                problem_family="OUT_OF_SCOPE",
                confidence=0.0,
                params={},
                uncertain_field=None,
                out_of_scope_reason="vlm_not_configured_for_image",
                related_topic_hint="GRID_FOLD_2D3D",
                evidence_spans=[],
                input_tokens=0,
                output_tokens=0,
                latency_ms=(time.perf_counter() - t0) * 1000.0,
                extracted_stem_text=None,
            )
            self.telemetry.record(res)
            return res

        try:
            from server.text_parser import parse_chinese_math_problem
        except ImportError:  # pragma: no cover
            from text_parser import parse_chinese_math_problem  # type: ignore

        parsed = parse_chinese_math_problem(text)
        res = VLMExtractionResult(
            provider="offline_stub",
            model="popbook-offline-vlm-stub-v1",
            problem_family=parsed.problem_family,
            confidence=parsed.confidence,
            params=parsed.params,
            uncertain_field=parsed.uncertain_field,
            out_of_scope_reason=parsed.out_of_scope_reason,
            related_topic_hint=parsed.related_topic_hint,
            evidence_spans=parsed.evidence_spans,
            input_tokens=1480 if parsed.problem_family != "OUT_OF_SCOPE" else 1400,
            output_tokens=260 if parsed.problem_family != "OUT_OF_SCOPE" else 170,
            latency_ms=(time.perf_counter() - t0) * 1000.0,
            extracted_stem_text=text if text else None,
        )
        self.telemetry.record(res)
        return res

    def extract_conditions(
        self,
        image_base64_or_url: Optional[str] = None,
        stem_hint: Optional[str] = None,
        mock_payload: Optional[Dict[str, Any]] = None,
        provider_preference: str = "auto",
    ) -> VLMExtractionResult:
        """
        Extracts structured problem conditions using:
        1. Explicit `mock_payload` if supplied (for deterministic offline test injection).
        2. Primary Alibaba Bailian Qwen-VL (`DASHSCOPE_API_KEY`) -> 1 retry -> Fallback Volcengine Doubao-Vision (`ARK_API_KEY`).
        3. Offline stub mode when external API keys are not set or when no real raster image / URL is provided on default transport.
        """
        if mock_payload is not None or provider_preference == "offline_stub":
            return self._offline_stub_extract(stem_hint=stem_hint, mock_payload=mock_payload)

        # When running with real urllib transport (not a custom unit-test mock), require an actual
        # encoded raster image or http(s) URL before calling external Vision APIs.
        if not self._uses_custom_transport and not _has_real_image_payload(image_base64_or_url):
            return self._offline_stub_extract(stem_hint=stem_hint, mock_payload=None)

        # PERMANENT POLICY: NEVER call real Volcengine Ark (`volces.com`) over live urllib for solving!
        # (Unit tests injecting custom mock `http_transport` remain unaffected.)
        if provider_preference == "volc_doubao_vision" and self._ark_key and self._uses_custom_transport:
            return self._call_ark_with_model_fallback(
                image_base64_or_url=image_base64_or_url,
                stem_hint=stem_hint,
                is_retry=False,
                is_fallback=False,
                base_attempt_count=1,
            )

        if self._dashscope_key and provider_preference in ("auto", "bailian_qwen_vl"):
            try:
                return self._call_bailian_with_model_fallback(
                    image_base64_or_url=image_base64_or_url,
                    stem_hint=stem_hint,
                    base_attempt_count=1,
                )
            except Exception:
                # Fallback to Volcengine only on mock test transport; blocked on real live urllib!
                if self._ark_key and provider_preference == "auto" and self._uses_custom_transport:
                    return self._call_ark_with_model_fallback(
                        image_base64_or_url=image_base64_or_url,
                        stem_hint=stem_hint,
                        is_retry=False,
                        is_fallback=True,
                        base_attempt_count=3,
                    )
                raise

        if self._ark_key and provider_preference == "auto" and self._uses_custom_transport:
            return self._call_ark_with_model_fallback(
                image_base64_or_url=image_base64_or_url,
                stem_hint=stem_hint,
                is_retry=False,
                is_fallback=True,
                base_attempt_count=1,
            )

        # No external API keys configured -> clean offline stub mode
        return self._offline_stub_extract(stem_hint=stem_hint, mock_payload=None)

    def solve_realtime_declarative(
        self,
        image_base64_or_url: Optional[str] = None,
        stem_text: Optional[str] = None,
    ) -> Optional[VLMExtractionResult]:
        """
        Second-pass Realtime AI Declarative 3D Solver (`UNIVERSAL_MATH_3D` / `custom_declarative`).
        Invoked when a real homework photo or non-standard elementary math word problem does not fit
        the rigid 15 fixed-slot templates, generating problem-specific `bars` + 3-step `stepSnapshots`
        while strictly refusing `NON_MATH` or `MISSING_CONDITION` inputs.
        """
        if not (self._ark_key or self._dashscope_key):
            return None

        has_real_img = _has_real_image_payload(image_base64_or_url)
        clean_stem = (stem_text or "").strip()
        if not self._uses_custom_transport and not has_real_img and not clean_stem:
            return None

        user_content: List[Dict[str, Any]] = []
        if image_base64_or_url and (has_real_img or self._uses_custom_transport):
            img_url = (
                _optimize_b64_image_for_vlm(image_base64_or_url, max_dim=960)
                if has_real_img
                else image_base64_or_url
            )
            user_content.append({"type": "image_url", "image_url": {"url": img_url}})

        user_prompt = "请针对这道小学数学原题，核对全部图文条件并实时生成专属 3D 分步讲题 JSON（若缺关键条件无法求解请诚实返回 MISSING_CONDITION）。"
        if clean_stem:
            user_prompt += f"\n原题文字/初步识别题干：{clean_stem}"
        user_content.append({"type": "text", "text": user_prompt})

        def _invoke_provider(provider_name: str, endpoint: str, api_key: str, model_name: str) -> VLMExtractionResult:
            t0 = time.perf_counter()
            payload: Dict[str, Any] = {
                "model": model_name,
                "temperature": 0.1,
                "max_tokens": 1500,
                "messages": [
                    {"role": "system", "content": REALTIME_DECLARATIVE_SOLVER_SYSTEM_PROMPT},
                    {"role": "user", "content": user_content},
                ],
            }
            if provider_name == "volc_doubao_vision":
                payload["thinking"] = {"type": "disabled"}
            elif "dashscope.aliyuncs.com" in endpoint.lower():
                payload["enable_thinking"] = False
            headers = {
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            }
            timeout_val = max(self.timeout_sec, 20.0)
            try:
                resp_data = self._http_transport(endpoint, headers, payload, timeout_val)
            except urllib.error.HTTPError as exc:
                detail_lower = self.extract_http_error_detail(exc).lower()
                is_model_err = any(
                    tok in detail_lower for tok in ("modelnotopen", "invalidendpointormodel", "modelnotfound", "not activated", "access denied")
                )
                if provider_name == "volc_doubao_vision" and "thinking" in payload and exc.code == 400 and not is_model_err:
                    fallback_p = dict(payload)
                    fallback_p.pop("thinking", None)
                    resp_data = self._http_transport(endpoint, headers, fallback_p, timeout_val)
                elif "enable_thinking" in payload and exc.code == 400 and not is_model_err:
                    fallback_p = dict(payload)
                    fallback_p.pop("enable_thinking", None)
                    resp_data = self._http_transport(endpoint, headers, fallback_p, timeout_val)
                else:
                    raise

            latency_ms = (time.perf_counter() - t0) * 1000.0
            choices = resp_data.get("choices") or []
            raw_content = choices[0]["message"]["content"] if choices else "{}"
            parsed = _extract_json_block(raw_content)
            usage = resp_data.get("usage") or {}
            in_tok = int(usage.get("prompt_tokens", 1200))
            out_tok = int(usage.get("completion_tokens", 380))

            status_tag = str(parsed.get("status") or "SOLVED").strip().upper()
            out_stem = _normalize_optional_stem(parsed.get("extracted_stem_text")) or (clean_stem if clean_stem else None)

            if status_tag == "NON_MATH":
                res_nm = VLMExtractionResult(
                    provider=provider_name,
                    model=model_name,
                    problem_family="OUT_OF_SCOPE",
                    confidence=0.95,
                    params={},
                    out_of_scope_reason="non_math_image",
                    input_tokens=in_tok,
                    output_tokens=out_tok,
                    latency_ms=latency_ms,
                    is_fallback=True,
                    extracted_stem_text=out_stem,
                )
                self.telemetry.record(res_nm)
                return res_nm

            if status_tag == "MISSING_CONDITION":
                reason_detail = str(parsed.get("reason") or "当前题目缺少计算所需的关键条件，请重新框选完整题目或补全文字。").strip()
                res_mc = VLMExtractionResult(
                    provider=provider_name,
                    model=model_name,
                    problem_family="OUT_OF_SCOPE",
                    confidence=0.92,
                    params={"custom_reason": reason_detail},
                    out_of_scope_reason="missing_condition_in_crop",
                    input_tokens=in_tok,
                    output_tokens=out_tok,
                    latency_ms=latency_ms,
                    is_fallback=True,
                    extracted_stem_text=out_stem,
                )
                self.telemetry.record(res_mc)
                return res_mc

            nested_p = parsed.get("params") if isinstance(parsed.get("params"), dict) else {}
            decl_params: Dict[str, Any] = {
                "archetype": "custom_declarative",
                "title": str(parsed.get("title") or nested_p.get("title") or "动画分步讲题").strip(),
                "unitLabel": str(parsed.get("unitLabel") or nested_p.get("unitLabel") or "").strip(),
                "bars": parsed.get("bars") if isinstance(parsed.get("bars"), list) else nested_p.get("bars", []),
                "stepSnapshots": (
                    parsed.get("stepSnapshots")
                    if isinstance(parsed.get("stepSnapshots"), list)
                    else nested_p.get("stepSnapshots", [])
                ),
                "summaryText": str(parsed.get("summaryText") or nested_p.get("summaryText") or "").strip(),
                "fullAnswerText": str(parsed.get("fullAnswerText") or nested_p.get("fullAnswerText") or "").strip(),
            }
            if not decl_params["stepSnapshots"]:
                raise ValueError("Realtime declarative response contained empty stepSnapshots")

            res_ok = VLMExtractionResult(
                provider=provider_name,
                model=model_name,
                problem_family="UNIVERSAL_MATH_3D",
                confidence=0.95,
                params=decl_params,
                input_tokens=in_tok,
                output_tokens=out_tok,
                latency_ms=latency_ms,
                is_fallback=True,
                extracted_stem_text=out_stem,
            )
            self.telemetry.record(res_ok)
            return res_ok

        # PERMANENT POLICY: Prefer DashScope; NEVER call live Volcengine Ark (`volces.com`) for solving!
        if self._dashscope_key:
            bailian_cands = self._bailian_candidate_models()
            for idx, cand_model in enumerate(bailian_cands):
                try:
                    res = _invoke_provider("bailian_qwen_vl", self.BAILIAN_ENDPOINT, self._dashscope_key, cand_model)
                    if idx > 0:
                        self.bailian_model = cand_model
                    return res
                except Exception as exc:
                    self.telemetry.record_error("bailian_qwen_vl")
                    if idx + 1 < len(bailian_cands) and self._is_bailian_model_mismatch_error(exc):
                        continue
                    break

        if self._ark_key and self._uses_custom_transport:
            for idx, cand_model in enumerate(self._ark_candidate_models()):
                try:
                    res = _invoke_provider("volc_doubao_vision", self.ARK_ENDPOINT, self._ark_key, cand_model)
                    if idx > 0:
                        self.ark_model = cand_model
                    return res
                except Exception as exc:
                    self.telemetry.record_error("volc_doubao_vision")
                    if idx + 1 < len(self._ark_candidate_models()) and self._is_ark_model_mismatch_error(exc):
                        continue
                    break

        return None

    def compare_ab_providers(
        self,
        image_base64_or_url: str,
        stem_hint: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Side-by-side benchmark runner comparing Bailian Qwen-VL (primary) vs Volcengine Doubao-Vision (control)
        on the same cropped homework photo (Spec Section 5).
        """
        report: Dict[str, Any] = {"bailian_qwen_vl": None, "volc_doubao_vision": None, "params_match": False}
        if self._dashscope_key:
            r1 = self.extract_conditions(
                image_base64_or_url=image_base64_or_url,
                stem_hint=stem_hint,
                provider_preference="bailian_qwen_vl",
            )
            report["bailian_qwen_vl"] = r1.to_dict()
        if self._ark_key:
            r2 = self.extract_conditions(
                image_base64_or_url=image_base64_or_url,
                stem_hint=stem_hint,
                provider_preference="volc_doubao_vision",
            )
            report["volc_doubao_vision"] = r2.to_dict()
        if report["bailian_qwen_vl"] and report["volc_doubao_vision"]:
            report["params_match"] = (
                report["bailian_qwen_vl"]["problem_family"] == report["volc_doubao_vision"]["problem_family"]
                and report["bailian_qwen_vl"]["params"] == report["volc_doubao_vision"]["params"]
            )
        return report
