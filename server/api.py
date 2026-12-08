"""
Popbook Cloud Scan-to-Solve 3-Tier Routing, Chinese Text Parser, Isomorphic Verification & Safety Fuse Gateway.

Endpoints:
- GET  /api/v1/health
- GET  /api/v1/stats
- GET  /api/v1/tts?text=...&voice=xiaoxiao|yunxi
- GET  /api/v1/admin/engine-flags
- POST /api/v1/admin/engine-flags
- POST /api/v1/scan/solve      (Supports SHA-256 + multi-crop JPEG/PNG dHash + `raw_text` Chinese NLP + VLM)
- POST /api/v1/scan/detect-page (Whole-page multi-problem bounding-box detection & question-bank pre-match)
- POST /api/v1/scan/confirm
- GET  /api/v1/feedback
- POST /api/v1/feedback
- POST /api/v1/admin/cleanup-sessions

Runtime Compatibility:
- Zero-dependency Python 3.9+ stdlib HTTP server (`ThreadingHTTPServer`) & WSGI callable (`wsgi_app`).
- Optional FastAPI integration (`create_fastapi_app()`) automatically enabled when `fastapi` is installed.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import io
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import uuid
import zlib
from collections import OrderedDict, deque
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple
from urllib.parse import parse_qs, urlparse

try:
    import numpy as np  # type: ignore
except ImportError:  # pragma: no cover
    np = None  # type: ignore

try:
    from server.doc_rectifier import DocumentRectifier
    from server.error_logger import RotatingErrorLogger, redact_secrets
    from server.live_3d_generator import Live3DGenerationOutcome, Live3DSceneGenerator
    from server.local_ocr_detector import (
        LocalOCRPageDetector,
        detect_screen_toolbar_crop_bounds,
        estimate_ocr_perspective_fan,
        estimate_ocr_text_skew_angle,
    )
    from server.math_kernel import preprocess_elementary_cn_numbers
    from server.question_bank_store import QuestionBankStore
    from server.solvers_py import (
        SUPPORTED_FAMILIES,
        normalize_vlm_or_client_params,
        solve_by_family,
        solve_grid_fold_py,
        verify_scene_invariants,
    )
    from server.text_parser import (
        ParsedMathProblem,
        _normalize_math_text,
        infer_related_topic_hint,
        parse_chinese_math_problem,
        parse_chinese_math_text,
    )
    from server.tts_service import (
        SynthesizeTTSService,
        TTSResult,
        to_spoken_text_py,
    )
    from server.multimodal_lesson_schema import (
        compile_item_to_multimodal_spec,
        generate_multimodal_spec_from_image_via_llm,
        generate_multimodal_spec_via_ark,
        generate_multimodal_spec_via_llm,
        generate_similar_practice_spec_via_llm,
        _build_offline_similar_practice_spec,
        has_any_placeholder,
        is_forbidden_volcengine_endpoint,
        resolve_non_volcengine_solver_config,
        validate_and_normalize_multimodal_spec,
    )
    from server.uvdoc_flattener import UVDocFlattener
    from server.vlm_adapter import (
        OUT_OF_SCOPE_PATTERNS,
        VLM_EXTRACTION_SYSTEM_PROMPT,
        DualVLMAdapter,
        _has_real_image_payload,
        _load_dotenv_if_present,
        _optimize_b64_image_for_vlm,
    )
except ImportError:  # Support running `python3 server/api.py` directly
    from doc_rectifier import DocumentRectifier  # type: ignore
    from error_logger import RotatingErrorLogger, redact_secrets  # type: ignore
    from live_3d_generator import Live3DGenerationOutcome, Live3DSceneGenerator  # type: ignore
    from local_ocr_detector import (  # type: ignore
        LocalOCRPageDetector,
        detect_screen_toolbar_crop_bounds,
        estimate_ocr_perspective_fan,
        estimate_ocr_text_skew_angle,
    )
    from math_kernel import preprocess_elementary_cn_numbers  # type: ignore
    from question_bank_store import QuestionBankStore  # type: ignore
    from solvers_py import (  # type: ignore
        SUPPORTED_FAMILIES,
        normalize_vlm_or_client_params,
        solve_by_family,
        solve_grid_fold_py,
        verify_scene_invariants,
    )
    from text_parser import (  # type: ignore
        ParsedMathProblem,
        _normalize_math_text,
        infer_related_topic_hint,
        parse_chinese_math_problem,
        parse_chinese_math_text,
    )
    from tts_service import (  # type: ignore
        SynthesizeTTSService,
        TTSResult,
        to_spoken_text_py,
    )
    from multimodal_lesson_schema import (  # type: ignore
        compile_item_to_multimodal_spec,
        generate_multimodal_spec_from_image_via_llm,
        generate_multimodal_spec_via_ark,
        generate_multimodal_spec_via_llm,
        generate_similar_practice_spec_via_llm,
        _build_offline_similar_practice_spec,
        has_any_placeholder,
        is_forbidden_volcengine_endpoint,
        resolve_non_volcengine_solver_config,
        validate_and_normalize_multimodal_spec,
    )
    from uvdoc_flattener import UVDocFlattener  # type: ignore
    from vlm_adapter import (  # type: ignore
        OUT_OF_SCOPE_PATTERNS,
        VLM_EXTRACTION_SYSTEM_PROMPT,
        DualVLMAdapter,
        _has_real_image_payload,
        _load_dotenv_if_present,
        _optimize_b64_image_for_vlm,
    )

# Ensure server-only model keys are loaded before gateway initialization
_load_dotenv_if_present()


def _clean_v31_scanned_stem(raw: str) -> str:
    """剥离翻拍屏幕混入的 UI 角标噪声（如 `3·秒开3D：`、`秒开3D`、`点框讲题`）及题首题号前缀并规范空白。"""
    if not raw or not isinstance(raw, str):
        return ""
    s = raw
    s = re.sub(r"点框讲题\s*[:：]?", "", s)
    s = re.sub(r"(^|[。；，：:\s])\d+\s*[·•.]\s*秒开\s*3D\s*[:：]?\s*", r"\1", s, flags=re.IGNORECASE)
    s = re.sub(r"秒开\s*3D\s*[:：]?", "", s, flags=re.IGNORECASE)
    s = re.sub(r"^\s*(?:20|1\d|[1-9])\s*[、．.]\s*(?=[\u4e00-\u9fff“\"‘'（(【\[])", "", s)
    return re.sub(r"\s+", " ", s).strip()


def _build_out_of_scope_ui_message(oos_reason: str, custom_detail: Optional[str] = None) -> str:
    if custom_detail and custom_detail.strip():
        return custom_detail.strip()
    reason = (oos_reason or "").strip()
    if reason == "non_math_image":
        return "未在图片中识别到数学题目，请对准单道数学题重新框选拍摄或使用手输文字题。"
    if reason in ("multi_problem_detected", "multiple_problems_in_single_crop"):
        return "检测到图中包含多道题目，请拖动裁剪框只框选其中一道题再试！"
    if reason.startswith("insufficient_motion_conditions"):
        return "题干缺少关键数值条件（未完整给出双方速度或初始距离）。严守零幻觉红线，系统绝不静默编造默认数字计算假答案！请补全速度与距离后重试，或先查看北师大版标准课："
    if reason in ("diagonal_fold_unsupported", "diagonal_or_non_axis_fold_unsupported"):
        return "目前暂不支持沿对角线斜折方格纸测试。你可以点击下方编辑题目文字，或先查看北师大版轴对称标准课："
    if reason == "multi_step_fold_unsupported":
        return "目前暂不支持同一张纸连续多次折叠剪纸测试。你可以先查看北师大版单次对折轴对称标准课："
    if reason in ("unsupported_solid_geometry", "unsupported_solid_type"):
        return "目前立体切截面教具仅支持圆柱与正方体。你可以先查看北师大版立体切截标准课："
    if reason in (
        "non_uniform_or_turnback_motion_unsupported",
        "delayed_or_piecewise_motion_unsupported",
        "motion_mode_out_of_v1_scope",
    ):
        return "目前暂不支持变速加减速运动过程。你可以点击下方编辑题目文字，或先查看北师大版行程标准课："
    if reason == "advanced_higher_math_out_of_elementary_scope":
        return "该题属于大学高等数学范畴，超出小学 1～6 年级课程范围。"
    if reason == "non_integer_discrete_count":
        return "检测到离散物品个数出现不合理的小数结果，已触发防幻觉熔断拦截，请调整裁剪框或点击修改识别文字。"
    if reason == "vlm_not_configured_for_image":
        return "实拍识图服务暂未配置密钥，系统严守零误导红线绝不猜测默认题目！请配置视觉模型密钥，或直接在下方手输题目文字。"
    if reason in (
        "ungrounded_or_missing_numeric_params",
        "unrecognized_or_insufficient_problem_evidence",
    ):
        return "未能从图中确认完整的数值条件，请重新框选完整单道题，或直接点击下方修改/补全题目文字实时生成 3D 解答！"
    return "未能从当前裁剪区域确认完整的题目条件，请重新框选完整单道题，或直接点击下方修改/补全题目文字实时生成 3D 解答！"


NON_RESCUABLE_VLM_OOS_REASONS = frozenset(
    {
        "non_math_image",
        "multi_problem_detected",
        "multiple_problems_in_single_crop",
        "diagonal_fold_unsupported",
        "multi_step_fold_unsupported",
        "unsupported_solid_geometry",
        "advanced_higher_math_out_of_elementary_scope",
    }
)


def _redact_secret_tokens(text: str) -> str:
    return redact_secrets(text)


def _is_num_val(v: Any) -> bool:
    if v is None or isinstance(v, bool):
        return False
    try:
        fv = float(v)
        return fv == fv and abs(fv) != float("inf")
    except (TypeError, ValueError):
        return False


def _has_valid_vlm_family_params(
    family: str,
    params: Dict[str, Any],
    stem_text: Optional[str] = None,
) -> bool:
    """
    Ironclad schema + semantic anti-mismatch gate on normalized `params` across all 16 engines.
    Strictly forbids empty `{}` or missing key quantities from falling through to solver demo defaults!
    """
    if not isinstance(params, dict) or not params:
        return False

    s = (stem_text or "").strip()

    if family == "GRID_FOLD_2D3D":
        has_fold = "foldIndex" in params or "fold_index" in params
        shaded = params.get("shadedCells") if "shadedCells" in params else params.get("shaded_cells")
        return "rows" in params and "cols" in params and has_fold and isinstance(shaded, list)

    if family == "LINEAR_MOTION":
        return (
            params.get("mode") in ("meet", "pursuit")
            and _is_num_val(params.get("totalDistanceM"))
            and _is_num_val(params.get("speedAMPerMin"))
            and _is_num_val(params.get("speedBMPerMin"))
        )

    if family == "CUBE_NET_FOLD":
        faces = params.get("faces")
        return isinstance(faces, list) and len(faces) == 6

    if family == "SOLID_SLICE":
        return params.get("solid") in ("cylinder", "cube") and (
            "tiltAngleDeg" in params or "slicePreset" in params
        )

    if family == "CUBE_ROLL_STAMP":
        steps = params.get("steps")
        is_cuboid = str(params.get("solidKind") or params.get("solid_kind") or "").lower() == "cuboid" or isinstance(
            params.get("boxDims") or params.get("box_dims"), list
        )
        if is_cuboid:
            return (isinstance(steps, list) and len(steps) > 0) or ("stepCount" in params or "step_count" in params)
        return isinstance(steps, list) and len(steps) > 0 and (
            isinstance(params.get("initialFaces"), dict) or "targetFaceLabel" in params
        )

    if family == "COUNTERS_BLOCKS_3D":
        mode = params.get("mode")
        if mode not in ("make_ten_add", "break_ten_sub", "place_value_column", "equal_division_plates"):
            return False
        if not (_is_num_val(params.get("operandA")) and _is_num_val(params.get("operandB"))):
            return False
        if mode == "break_ten_sub":
            a_v, b_v = float(params["operandA"]), float(params["operandB"])
            if not (10 <= a_v <= 19 and 1 <= b_v <= 9):
                return False
        if mode == "equal_division_plates" and float(params["operandB"]) <= 0:
            return False
        return True

    if family == "BAR_FRACTION_3D":
        if s and re.search(r"青蛙.*(?:嘴|眼睛|腿)|反比例|正比例|[东南西北]偏[东南西北]", s):
            return False
        mode = params.get("mode")
        if mode == "sum_diff_multiple":
            var = params.get("sumDiffVariant", "sum_multiple")
            if var in ("sum_multiple", "diff_multiple"):
                return _is_num_val(params.get("totalOrDiff")) and _is_num_val(params.get("multiple", 1))
            if var == "surplus_deficit":
                return all(_is_num_val(params.get(k)) for k in ("partsA", "multiple", "extraOffset", "secondOffset"))
            if var == "unit_rate":
                if s and re.search(r"比.*(?:多|少)|掉了|吃掉|飞走", s) and not re.search(
                    r"每|照这样|同样|单价|元|千米|小时|天|箱|盒|盘|包", s
                ):
                    return False
                return all(_is_num_val(params.get(k)) for k in ("partsA", "totalOrDiff", "multiple"))
            return False
        if mode == "fraction_vessel_pie":
            fvar = params.get("fractionVariant", "unit_one_discovery")
            if fvar == "work_coop":
                return _is_num_val(params.get("workDaysA")) and _is_num_val(params.get("workDaysB"))
            if fvar == "fraction_add_sub":
                return all(_is_num_val(params.get(k)) for k in ("numerator", "denominator", "numeratorB", "denominatorB"))
            if fvar in ("unit_one_discovery", "ratio_split"):
                return all(_is_num_val(params.get(k)) for k in ("numerator", "denominator", "knownPartAmount"))
        return False

    if family == "BALANCE_LOGIC_3D":
        mode = params.get("mode")
        if mode == "equation_scale":
            has_lhs = _is_num_val(params.get("eqA")) or _is_num_val(params.get("coeffLeftX"))
            has_rhs = any(_is_num_val(params.get(k)) for k in ("eqB", "eqD", "constLeft", "constRight"))
            return has_lhs and has_rhs
        if mode == "chicken_rabbit":
            return _is_num_val(params.get("totalHeads")) and _is_num_val(params.get("totalLegs"))
        if mode == "tree_planting":
            return (_is_num_val(params.get("spacingM")) or _is_num_val(params.get("intervalLengthM"))) and (
                _is_num_val(params.get("totalLengthM")) or _is_num_val(params.get("treesKnown"))
            )
        return False

    if family == "MOTION_EXTENDED_3D":
        mode = params.get("mode")
        if mode == "train_bridge":
            return all(_is_num_val(params.get(k)) for k in ("bridgeLengthM", "trainLengthM", "trainSpeedMps"))
        if mode == "boat_river":
            return _is_num_val(params.get("riverDistanceKm")) and (
                (_is_num_val(params.get("boatSpeedKmh")) and _is_num_val(params.get("currentSpeedKmh")))
                or (_is_num_val(params.get("downstreamSpeedKmh")) and _is_num_val(params.get("upstreamSpeedKmh")))
            )
        if mode == "circular_track":
            return all(_is_num_val(params.get(k)) for k in ("trackLengthM", "speedAMPerMin", "speedBMPerMin"))
        if mode == "staggered_turnback":
            return (
                _is_num_val(params.get("earlySpeedMPerMin"))
                and _is_num_val(params.get("lateSpeedMPerMin"))
                and (_is_num_val(params.get("headStartMin")) or _is_num_val(params.get("totalDistanceM")))
            )
        return False

    if family == "PLANE_MORPHER_3D":
        mode = params.get("mode")
        if mode == "parallelogram_cut":
            return _is_num_val(params.get("baseCm")) and _is_num_val(params.get("heightCm"))
        if mode == "triangle_trapezoid_double":
            if params.get("doubleShape") == "trapezoid":
                return all(_is_num_val(params.get(k)) for k in ("topBaseCm", "bottomBaseCm", "heightCm"))
            return _is_num_val(params.get("baseCm")) and _is_num_val(params.get("heightCm"))
        if mode == "circle_sectors_rect":
            if s and (
                re.search(r"三角形.*(?:∠|角|°|度)", s)
                or not re.search(r"圆|扇形|半径|直径|3\.14|π", s)
            ):
                return False
            return _is_num_val(params.get("radiusCm")) and float(params["radiusCm"]) > 0
        if mode == "angle_sum_180":
            return (
                _is_num_val(params.get("polygonSides"))
                or (_is_num_val(params.get("angleADeg")) and _is_num_val(params.get("angleBDeg")))
                or (_is_num_val(params.get("angleADeg")) and bool(re.search(r"直角|等腰", s)))
                or bool(s and re.search(r"内角和|三个内角|撕.*拼", s))
            )
        return False

    if family == "VOXEL_CONTAINER_3D":
        mode = params.get("mode")
        if mode == "voxel_three_views":
            hg = params.get("heightGrid")
            return isinstance(hg, list) and len(hg) >= 1 and isinstance(hg[0], list)
        if mode == "cuboid_measure":
            return all(_is_num_val(params.get(k)) for k in ("lengthCm", "widthCm", "heightCm"))
        if mode == "water_displacement":
            has_base = _is_num_val(params.get("baseArea")) or (
                _is_num_val(params.get("tankLengthCm")) and _is_num_val(params.get("tankWidthCm"))
            )
            has_delta = _is_num_val(params.get("waterRise")) or (
                _is_num_val(params.get("initialWaterHeightCm")) and _is_num_val(params.get("finalWaterHeightCm"))
            )
            return has_base and has_delta
        if mode == "cone_cylinder_pour":
            return (_is_num_val(params.get("radiusCm")) or _is_num_val(params.get("baseArea"))) and _is_num_val(
                params.get("heightCm")
            )
        return False

    if family == "DATA_COORDS_3D":
        mode = params.get("mode")
        if mode == "mean_leveling":
            bv = params.get("barValues")
            if not (isinstance(bv, list) and len(bv) >= 2 and all(_is_num_val(x) for x in bv)):
                return False
            if s and (
                re.search(r"[东南西北]\s*偏\s*[东南西北]|大本营|观测点", s)
                or not re.search(r"平均|移多补少|代表|统计|得分|成绩|身高|体重", s)
            ):
                return False
            return True
        if mode == "coords_direction":
            if params.get("coordsSubMode") == "compass_bearing":
                return _is_num_val(params.get("bearingAngleDeg")) or _is_num_val(params.get("bearingDistanceM"))
            sc = params.get("startCoord")
            return isinstance(sc, list) and len(sc) == 2 and all(_is_num_val(x) for x in sc)
        if mode == "pattern_sequence":
            return _is_num_val(params.get("queryN")) and float(params["queryN"]) >= 1
        return False

    if family == "UNIVERSAL_MATH_3D":
        arch = params.get("archetype")
        if arch == "pairing_handshake":
            return _is_num_val(params.get("groupACount"))
        if arch == "gcd_lcm_tiling":
            return _is_num_val(params.get("rectLength")) and _is_num_val(params.get("rectWidth"))
        if arch == "pancake_optim":
            return _is_num_val(params.get("pancakeCount")) and _is_num_val(params.get("minsPerSide"))
        if arch == "tea_scheduling":
            return _is_num_val(params.get("boilWaterMin")) or _is_num_val(params.get("washKettleMin"))
        if arch == "tiered_discount":
            return all(_is_num_val(params.get(k)) for k in ("baseKm", "baseFare", "perExtraKmFare", "tripKm"))
        if arch == "custom_declarative":
            if isinstance(params.get("expression"), str) and params["expression"].strip():
                return True
            if isinstance(params.get("stepSnapshots"), list) and len(params["stepSnapshots"]) >= 1:
                return True
            if params.get("subType") == "shopping_discount":
                return _is_num_val(params.get("originalPrice")) or _is_num_val(params.get("buyM"))
            if params.get("optMode") == "inclusion_exclusion":
                return _is_num_val(params.get("setA")) and _is_num_val(params.get("setB"))
        return False

    if family == "CLOCK_TIME_MONEY_3D":
        mode = params.get("mode")
        if mode == "clock_angle":
            return _is_num_val(params.get("hour")) and _is_num_val(params.get("minute"))
        if mode == "clock_elapsed":
            return _is_num_val(params.get("startHour")) and (
                _is_num_val(params.get("endHour")) or _is_num_val(params.get("durationMinutes"))
            )
        if mode == "rmb_money":
            return (
                _is_num_val(params.get("priceFen"))
                or _is_num_val(params.get("paidFen"))
                or _is_num_val(params.get("yuan"))
                or (isinstance(params.get("itemsFen"), list) and len(params["itemsFen"]) >= 1)
            )
        return False

    if family == "PROTRACTOR_SHADOW_3D":
        if s and re.search(r"[东南西北]\s*偏\s*[东南西北]|大本营|观测点.*(?:米|千米)|三角形.*∠.*[BC]", s):
            return False
        mode = params.get("mode")
        if mode == "angle_protractor":
            return _is_num_val(params.get("angleDeg"))
        if mode == "composite_shadow":
            return _is_num_val(params.get("outerSizeCm")) or _is_num_val(params.get("radiusCm"))
        if mode == "scale_map":
            return _is_num_val(params.get("scaleConsequent")) and (
                _is_num_val(params.get("mapDistanceCm"))
                or _is_num_val(params.get("actualDistanceKm"))
                or _is_num_val(params.get("actualDistanceCm"))
            )
        if mode == "sightline_blind_zone":
            return _is_num_val(params.get("observerHeightM")) and _is_num_val(params.get("wallHeightM"))
        return False

    if family == "PIE_PIGEONHOLE_3D":
        mode = params.get("mode")
        if mode == "pie_chart":
            return _is_num_val(params.get("percent"))
        if mode == "pigeonhole":
            return (_is_num_val(params.get("itemsN")) and _is_num_val(params.get("containersK"))) or (
                _is_num_val(params.get("colorTypes")) and _is_num_val(params.get("targetSameCount"))
            )
        if mode == "cycle_prime":
            return _is_num_val(params.get("targetNumber")) or _is_num_val(params.get("targetIndex"))
        return False

    return False


_VISUAL_DIAGRAM_EXEMPT_FAMILIES = frozenset(
    {"GRID_FOLD_2D3D", "CUBE_NET_FOLD", "CUBE_ROLL_STAMP", "SOLID_SLICE"}
)


def _build_stem_grounded_number_set(stem_text: str, evidence_spans: Optional[List[str]] = None) -> List[float]:
    combined = f"{stem_text or ''} {' '.join(evidence_spans or [])}".strip()
    if not combined:
        return []
    norm = preprocess_elementary_cn_numbers(_normalize_math_text(combined))
    raw_tokens = re.findall(r"\d+(?:\.\d+)?", f"{combined} {norm}")
    base_nums: List[float] = []
    for tok in raw_tokens:
        try:
            fv = float(tok)
            if fv not in base_nums:
                base_nums.append(fv)
        except ValueError:
            pass

    # Implicit curriculum semantic constants grounded in Chinese math vocabulary
    vocab_constants: List[Tuple[str, Tuple[float, ...]]] = [
        (r"直角", (90.0,)),
        (r"平角|三角形", (180.0, 3.0)),
        (r"周角", (360.0,)),
        (r"等边三角形|正三角形", (60.0, 3.0, 180.0)),
        (r"等腰", (2.0, 180.0)),
        (r"四边形|长方形|正方形|平行四边形|梯形", (4.0, 2.0, 90.0, 180.0, 360.0)),
        (r"五边形", (5.0, 3.0, 180.0, 540.0)),
        (r"六边形", (6.0, 4.0, 180.0, 720.0)),
        (r"七边形", (7.0, 5.0, 180.0, 900.0)),
        (r"八边形", (8.0, 6.0, 180.0, 1080.0)),
        (r"半圆|对折|一半", (2.0, 0.5, 180.0)),
        (r"青蛙", (1.0, 2.0, 4.0, 8.0, 12.0)),
        (r"鸡", (2.0,)),
        (r"兔", (4.0,)),
        (r"整(?![体数])|时整", (0.0,)),
        (r"半(?![径圆])", (30.0, 0.5)),
        (r"一打", (12.0,)),
        (r"星期|一周", (7.0,)),
        (r"一年", (12.0, 365.0)),
        (r"一天|一昼夜", (24.0,)),
        (r"一小时", (60.0,)),
    ]
    expanded: List[float] = list(base_nums)
    for pat, vals in vocab_constants:
        if re.search(pat, combined):
            for v in vals:
                if v not in expanded:
                    expanded.append(v)

    # Discount Chinese words (`八折` -> 0.8, 80; `七五折` -> 0.75, 75)
    cn_d = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
    for m_d2 in re.finditer(r"([一二三四五六七八九])([一二三四五六七八九五])\s*折", combined):
        pct = float(cn_d[m_d2.group(1)] * 10 + cn_d[m_d2.group(2)])
        expanded.extend([pct, pct / 100.0])
    for m_d1 in re.finditer(r"([一二三四五六七八九])\s*折", combined):
        pct = float(cn_d[m_d1.group(1)] * 10)
        expanded.extend([pct, pct / 100.0])

    # Unit conversions & elementary geometric derivations of extracted base numbers
    for v in list(base_nums[:16]):
        for derived in (
            v * 10.0,
            v * 100.0,
            v * 1000.0,
            v * 100000.0,
            v / 2.0,
            v * 2.0,
            v / 4.0,
            v / 10.0,
            v / 100.0,
            v / 1000.0,
            v * 60.0,
            v / 60.0,
            v * 1000.0 / 3600.0,
            (180.0 - v) / 2.0,
            180.0 - 2.0 * v,
            90.0 - v,
            180.0 - v,
        ):
            if derived not in expanded:
                expanded.append(derived)
        if 1 <= v <= 6 and v == int(v):
            pow2 = float(2 ** int(v))
            if pow2 not in expanded:
                expanded.append(pow2)

    limit_n = min(len(base_nums), 12)
    for i in range(limit_n):
        for j in range(i + 1, limit_n):
            a, b = base_nums[i], base_nums[j]
            for comb in (
                abs(a - b),
                a + b,
                a * b,
                a * 100.0 + b * 10.0,
                b * 100.0 + a * 10.0,
                a * 100.0 + b,
                180.0 - a - b,
            ):
                if comb not in expanded:
                    expanded.append(comb)
    return expanded


def _num_matches_grounded(target: float, grounded: List[float]) -> bool:
    for g in grounded:
        tol = max(1e-2, abs(target) * 1e-3)
        if abs(target - g) <= tol:
            return True
    return False


def _verify_params_grounded_in_stem(
    family: str,
    params: Dict[str, Any],
    stem_text: Optional[str],
    evidence_spans: Optional[List[str]] = None,
    require_non_empty_stem: bool = False,
) -> bool:
    """
    Universal Multi-Modal Number Grounding Gate:
    Verifies that the core numeric parameters passed to the solver actually originate from
    `extracted_stem_text` + `evidence_spans` (or valid unit/angle derivations thereof),
    100% blocking VLM or fallback demo-number hallucinations (e.g. `9+6`, `r=6`, `[8,12,6,10]`, `160/20`, `60°`).
    """
    if family in _VISUAL_DIAGRAM_EXEMPT_FAMILIES:
        return True
    if family == "VOXEL_CONTAINER_3D" and params.get("mode") == "voxel_three_views":
        return True

    s = (stem_text or "").strip()
    spans = list(evidence_spans or [])
    if not s and not spans:
        return not require_non_empty_stem

    grounded = _build_stem_grounded_number_set(s, spans)
    combined = f"{s} {' '.join(spans)}"

    if family == "DATA_COORDS_3D" and params.get("mode") == "pattern_sequence":
        qn = params.get("queryN")
        if _is_num_val(qn) and _num_matches_grounded(float(qn), grounded):
            return True
        return bool(re.search(r"小棒|火柴|点阵|规律|三角形|正方形", combined))

    if family == "UNIVERSAL_MATH_3D" and params.get("archetype") == "custom_declarative":
        expr_s = str(params.get("expression") or "").strip()
        if expr_s:
            expr_nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", expr_s)]
            return bool(expr_nums) and all(_num_matches_grounded(v, grounded) for v in expr_nums)
        # Declarative `bars` / `stepSnapshots` mode: require stem-number overlap whenever the stem contains concrete numbers!
        s_body = re.sub(r"^\s*[1-9]\s*[.、．)）]\s*", "", preprocess_elementary_cn_numbers(_normalize_math_text(s)))
        stem_nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", s_body)]
        decl_blob = json.dumps(
            {
                "bars": params.get("bars"),
                "stepSnapshots": params.get("stepSnapshots"),
                "summaryText": params.get("summaryText"),
            },
            ensure_ascii=False,
        )
        decl_nums = [float(x) for x in re.findall(r"\d+(?:\.\d+)?", decl_blob)]
        if stem_nums and decl_nums:
            if not any(_num_matches_grounded(dv, grounded) for dv in decl_nums):
                return False
        return True

    check_vals: List[float] = []

    def _collect(*keys: str) -> None:
        for k in keys:
            if _is_num_val(params.get(k)):
                check_vals.append(float(params[k]))

    if family == "LINEAR_MOTION":
        _collect("totalDistanceM", "speedAMPerMin", "speedBMPerMin")
    elif family == "COUNTERS_BLOCKS_3D":
        _collect("operandA", "operandB")
    elif family == "BAR_FRACTION_3D":
        if params.get("mode") == "sum_diff_multiple":
            var = params.get("sumDiffVariant", "sum_multiple")
            if var == "unit_rate":
                _collect("partsA", "totalOrDiff", "multiple")
            elif var == "surplus_deficit":
                _collect("partsA", "multiple")
            else:
                _collect("totalOrDiff")
        else:
            fvar = params.get("fractionVariant", "unit_one_discovery")
            if fvar == "work_coop":
                _collect("workDaysA", "workDaysB")
            elif fvar == "fraction_add_sub":
                _collect("numerator", "denominator", "numeratorB", "denominatorB")
            else:
                _collect("knownPartAmount")
    elif family == "BALANCE_LOGIC_3D":
        m = params.get("mode")
        if m == "chicken_rabbit":
            _collect("totalHeads", "totalLegs")
        elif m == "tree_planting":
            _collect("spacingM")
            if "totalLengthM" in params:
                _collect("totalLengthM")
            else:
                _collect("treesKnown")
        else:
            for k in ("eqA", "eqB", "eqC", "eqD"):
                if _is_num_val(params.get(k)) and float(params[k]) not in (0.0, 1.0):
                    check_vals.append(float(params[k]))
    elif family == "MOTION_EXTENDED_3D":
        m = params.get("mode")
        if m == "train_bridge":
            _collect("bridgeLengthM", "trainLengthM")
        elif m == "boat_river":
            _collect("riverDistanceKm")
        elif m == "circular_track":
            _collect("trackLengthM", "speedAMPerMin", "speedBMPerMin")
        else:
            _collect("earlySpeedMPerMin", "lateSpeedMPerMin")
    elif family == "PLANE_MORPHER_3D":
        m = params.get("mode")
        if m == "parallelogram_cut":
            _collect("baseCm", "heightCm")
        elif m == "triangle_trapezoid_double":
            if params.get("doubleShape") == "trapezoid":
                _collect("topBaseCm", "bottomBaseCm", "heightCm")
            else:
                _collect("baseCm", "heightCm")
        elif m == "circle_sectors_rect":
            _collect("radiusCm")
        elif m == "angle_sum_180":
            if "polygonSides" in params and _is_num_val(params.get("polygonSides")):
                _collect("polygonSides")
            else:
                a_val = float(params["angleADeg"]) if _is_num_val(params.get("angleADeg")) else None
                b_val = float(params["angleBDeg"]) if _is_num_val(params.get("angleBDeg")) else None
                explicit_angle_tokens = re.findall(r"\d+(?:\.\d+)?\s*(?:°|度)", combined)
                if (
                    a_val is not None
                    and b_val is not None
                    and 0.0 < (a_val + b_val) < 180.0
                    and len(explicit_angle_tokens) == 0
                    and re.search(r"内角和|三个内角|撕.*拼|折.*平角", combined)
                ):
                    return True
                if (
                    a_val is not None
                    and b_val is not None
                    and re.search(r"直角|等腰", combined)
                    and (_num_matches_grounded(a_val, grounded) or _num_matches_grounded(b_val, grounded))
                ):
                    return True
                _collect("angleADeg", "angleBDeg")
    elif family == "VOXEL_CONTAINER_3D":
        m = params.get("mode")
        if m == "cuboid_measure":
            _collect("lengthCm", "widthCm", "heightCm")
        elif m == "water_displacement":
            if "baseArea" in params:
                _collect("baseArea")
            else:
                _collect("tankLengthCm", "tankWidthCm")
        elif m == "cone_cylinder_pour":
            if "radiusCm" in params:
                _collect("radiusCm", "heightCm")
            else:
                _collect("baseArea", "heightCm")
    elif family == "DATA_COORDS_3D":
        m = params.get("mode")
        if m == "mean_leveling":
            for x in params.get("barValues") or []:
                if _is_num_val(x):
                    check_vals.append(float(x))
        elif m == "coords_direction":
            if params.get("coordsSubMode") == "compass_bearing":
                _collect("bearingAngleDeg", "bearingDistanceM")
            else:
                sc = params.get("startCoord") or []
                for x in sc:
                    if _is_num_val(x):
                        check_vals.append(float(x))
    elif family == "UNIVERSAL_MATH_3D":
        arch = params.get("archetype")
        if arch == "pairing_handshake":
            _collect("groupACount")
        elif arch == "gcd_lcm_tiling":
            _collect("rectLength", "rectWidth")
        elif arch == "pancake_optim":
            _collect("pancakeCount", "minsPerSide")
        elif arch == "tea_scheduling":
            _collect("boilWaterMin")
        elif arch == "tiered_discount":
            _collect("baseKm", "baseFare", "perExtraKmFare", "tripKm")
    elif family == "CLOCK_TIME_MONEY_3D":
        m = params.get("mode")
        if m == "clock_angle":
            _collect("hour")
            if _is_num_val(params.get("minute")) and float(params["minute"]) != 0.0:
                check_vals.append(float(params["minute"]))
        elif m == "clock_elapsed":
            _collect("startHour")
        elif m == "rmb_money":
            if "priceFen" in params:
                _collect("priceFen")
            elif "paidFen" in params:
                _collect("paidFen")
            elif "yuan" in params:
                _collect("yuan")
    elif family == "PROTRACTOR_SHADOW_3D":
        m = params.get("mode")
        if m == "angle_protractor":
            _collect("angleDeg")
        elif m == "composite_shadow":
            if "outerSizeCm" in params:
                _collect("outerSizeCm")
            else:
                _collect("radiusCm")
        elif m == "scale_map":
            _collect("scaleConsequent")
        elif m == "sightline_blind_zone":
            _collect("observerHeightM", "wallHeightM")
    elif family == "PIE_PIGEONHOLE_3D":
        m = params.get("mode")
        if m == "pie_chart":
            _collect("percent")
        elif m == "pigeonhole":
            if "itemsN" in params:
                _collect("itemsN", "containersK")
            else:
                _collect("colorTypes", "targetSameCount")
        elif m == "cycle_prime":
            if "targetNumber" in params:
                _collect("targetNumber")
            else:
                _collect("targetIndex")

    if not check_vals:
        return bool(grounded)
    return all(_num_matches_grounded(v, grounded) for v in check_vals)


def _sync_declarative_solution_into_params(params: Dict[str, Any], solution: Dict[str, Any]) -> None:
    """
    Ensures normalized `bars` (`{id,label,value,unit,color,row}`) and arithmetic-verified
    `stepSnapshots` (`{id,title,text,formula,visibleIds,highlightIds,...}`) from `solve_universal_math`
    are mirrored back into `params` whenever `custom_declarative` carries `bars` or `stepSnapshots`,
    preventing raw VLM `{label, description}` keys from overriding normalized fields in frontend TS!
    """
    if not isinstance(params, dict) or not isinstance(solution, dict):
        return
    if solution.get("archetype") != "custom_declarative":
        return
    if isinstance(params.get("bars"), list) or isinstance(params.get("stepSnapshots"), list):
        params["bars"] = solution.get("bars", [])
        params["stepSnapshots"] = solution.get("stepSnapshots", [])
        params["equationLines"] = solution.get("equationLines", [])
        params["summaryText"] = solution.get("summaryText", "")
        params["fullAnswerText"] = solution.get("fullAnswerText", "")
        if solution.get("title"):
            params["title"] = solution["title"]

CONFIDENCE_CONFIRM_THRESHOLD: float = 0.85
DEFAULT_SCAN_SESSION_TTL_SEC: int = 24 * 3600  # 24h short-lived homework session lifecycle
# Empirically calibrated across all 8 BSDB textbook PNG slices & Canvas JPEG crops:
# Same-slice JPEG/crop Hamming distance = 0..4; nearest cross-slice distance = 21..26.
PHASH_HAMMING_THRESHOLD: int = 8

# Canonical normalized crop windows matching frontend `FamilyTrialLoop.tsx`:
# - full `[0, 0, 1, 1]`
# - `FULL_IMAGE_CROP` `{ x: 0.02, y: 0.02, w: 0.96, h: 0.96 }`
# - `mid_crop_92` `{ x: 0.04, y: 0.06, w: 0.92, h: 0.88 }`
# - `DEFAULT_SINGLE_PROBLEM_CROP` `{ x: 0.06, y: 0.12, w: 0.88, h: 0.76 }`
CANONICAL_CROP_ANCHORS: Dict[str, Tuple[float, float, float, float]] = {
    "full": (0.0, 0.0, 1.0, 1.0),
    "full_crop_96": (0.02, 0.02, 0.96, 0.96),
    "mid_crop_92": (0.04, 0.06, 0.92, 0.88),
    "default_crop": (0.06, 0.12, 0.88, 0.76),
}


def _utc_iso(ts: Optional[float] = None) -> str:
    t = time.time() if ts is None else ts
    return datetime.fromtimestamp(t, tz=timezone.utc).isoformat()


def _normalize_stem(text: str) -> str:
    return re.sub(r"[\s，。？！、；：“”‘’（）()\[\]【】]", "", (text or "").strip().lower())


def decode_image_bytes(image_base64_or_bytes: Any) -> bytes:
    if isinstance(image_base64_or_bytes, bytes):
        return image_base64_or_bytes
    if not isinstance(image_base64_or_bytes, str) or not image_base64_or_bytes:
        return b""
    raw = image_base64_or_bytes.strip()
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1]
    try:
        return base64.b64decode(raw, validate=True)
    except Exception:
        return raw.encode("utf-8")


def compute_sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def compute_dhash_64_from_grid(pixels_8x9: List[List[float]]) -> int:
    """
    Computes a 64-bit horizontal gradient perceptual hash (dHash) from an 8-row x 9-col
    luminance grid. Invariant to global brightness/contrast shifts and tolerant to JPEG noise.
    """
    if len(pixels_8x9) < 8 or any(len(row) < 9 for row in pixels_8x9[:8]):
        raise ValueError("pixels_8x9 must have at least 8 rows and 9 columns")
    bits = 0
    bit_idx = 0
    for r in range(8):
        row = pixels_8x9[r]
        for c in range(8):
            if float(row[c]) > float(row[c + 1]):
                bits |= 1 << bit_idx
            bit_idx += 1
    return bits


def hamming_distance_64(a: int, b: int) -> int:
    return bin((a ^ b) & ((1 << 64) - 1)).count("1")


# ============================================================================
# Fast In-Process PNG / BMP / JPEG Luminance Grid Extractor (Zero External Pip Deps)
# ============================================================================

_IMAGE_GRID_CACHE_LOCK = threading.Lock()
_IMAGE_GRID_CACHE: "OrderedDict[str, List[List[float]]]" = OrderedDict()
_IMAGE_GRID_CACHE_MAX = 256


def _is_encoded_image_magic(data: bytes) -> bool:
    if len(data) < 12:
        return False
    return (
        data.startswith(b"\x89PNG\r\n\x1a\n")
        or data.startswith(b"\xff\xd8\xff")
        or data.startswith(b"BM")
        or data.startswith((b"GIF87a", b"GIF89a"))
        or (data.startswith(b"RIFF") and data[8:12] == b"WEBP")
    )


def _decode_png_rgb_array(data: bytes) -> Optional[Any]:
    """Pure Python + zlib + numpy PNG decoder compositing RGBA over #ffffff white (matching Canvas)."""
    if np is None or len(data) < 24 or data[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    pos = 8
    w = h = bit_depth = color_type = interlace = 0
    idat = bytearray()
    plte = None
    while pos + 8 <= len(data):
        length = struct.unpack(">I", data[pos : pos + 4])[0]
        ctype = data[pos + 4 : pos + 8]
        chunk = data[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            w, h, bit_depth, color_type, _, _, interlace = struct.unpack(">IIBBBBB", chunk)
        elif ctype == b"PLTE":
            plte = np.frombuffer(chunk, dtype=np.uint8).reshape(-1, 3)
        elif ctype == b"IDAT":
            idat.extend(chunk)
        elif ctype == b"IEND":
            break

    if w <= 0 or h <= 0 or bit_depth != 8 or interlace != 0 or not idat:
        return None
    channel_map = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}
    if color_type not in channel_map:
        return None

    channels = channel_map[color_type]
    bpp = channels
    stride = w * bpp
    raw = zlib.decompress(bytes(idat))
    if len(raw) < h * (1 + stride):
        return None

    recon = np.zeros((h, stride), dtype=np.uint8)
    idx = 0
    for r in range(h):
        ftype = raw[idx]
        scan = np.frombuffer(raw, dtype=np.uint8, count=stride, offset=idx + 1).copy()
        idx += 1 + stride
        if ftype == 0:
            recon[r] = scan
        elif ftype == 1:
            for i in range(bpp, stride):
                scan[i] = (int(scan[i]) + int(scan[i - bpp])) & 0xFF
            recon[r] = scan
        elif ftype == 2:
            if r > 0:
                scan = ((scan.astype(np.uint16) + recon[r - 1].astype(np.uint16)) & 0xFF).astype(np.uint8)
            recon[r] = scan
        elif ftype == 3:
            up = recon[r - 1] if r > 0 else np.zeros(stride, dtype=np.uint8)
            for i in range(stride):
                left = int(scan[i - bpp]) if i >= bpp else 0
                scan[i] = (int(scan[i]) + ((left + int(up[i])) >> 1)) & 0xFF
            recon[r] = scan
        elif ftype == 4:
            up = recon[r - 1] if r > 0 else np.zeros(stride, dtype=np.uint8)
            for i in range(stride):
                a = int(scan[i - bpp]) if i >= bpp else 0
                b = int(up[i])
                c = int(up[i - bpp]) if (r > 0 and i >= bpp) else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                scan[i] = (int(scan[i]) + pr) & 0xFF
            recon[r] = scan
        else:
            return None

    arr = recon.reshape(h, w, channels)
    if color_type == 6:
        alpha = arr[:, :, 3:4].astype(np.float32) / 255.0
        rgb = arr[:, :, :3].astype(np.float32) * alpha + 255.0 * (1.0 - alpha)
        return np.clip(rgb, 0, 255).astype(np.uint8)
    if color_type == 2:
        return arr
    if color_type == 0:
        return np.repeat(arr, 3, axis=2)
    if color_type == 4:
        alpha = arr[:, :, 1:2].astype(np.float32) / 255.0
        gray = arr[:, :, 0:1].astype(np.float32) * alpha + 255.0 * (1.0 - alpha)
        return np.repeat(np.clip(gray, 0, 255).astype(np.uint8), 3, axis=2)
    if color_type == 3 and plte is not None:
        return plte[arr[:, :, 0]]
    return None


def _decode_bmp_rgb_array(data: bytes) -> Optional[Any]:
    """Decodes 24-bit or 32-bit uncompressed BMP into (H, W, 3) uint8 RGB array."""
    if np is None or len(data) < 54 or data[:2] != b"BM":
        return None
    pixel_offset = struct.unpack_from("<I", data, 10)[0]
    w, h = struct.unpack_from("<ii", data, 18)
    bpp = struct.unpack_from("<H", data, 28)[0]
    compression = struct.unpack_from("<I", data, 30)[0]
    if w <= 0 or h == 0 or bpp not in (24, 32) or compression not in (0, 3):
        return None
    top_down = h < 0
    abs_h = abs(h)
    bytes_pp = bpp // 8
    row_stride = ((w * bytes_pp + 3) // 4) * 4
    if pixel_offset + row_stride * abs_h > len(data):
        return None
    buf = np.frombuffer(data, dtype=np.uint8, offset=pixel_offset, count=row_stride * abs_h).reshape(
        abs_h, row_stride
    )
    pix = buf[:, : w * bytes_pp].reshape(abs_h, w, bytes_pp)
    if not top_down:
        pix = pix[::-1]
    if bytes_pp == 4:
        b_ch, g_ch, r_ch, a_ch = pix[:, :, 0], pix[:, :, 1], pix[:, :, 2], pix[:, :, 3]
        alpha = a_ch.astype(np.float32) / 255.0
        rgb = np.stack([r_ch, g_ch, b_ch], axis=2).astype(np.float32)
        rgb = rgb * alpha[:, :, None] + 255.0 * (1.0 - alpha[:, :, None])
        return np.clip(rgb, 0, 255).astype(np.uint8)
    return pix[:, :, [2, 1, 0]]


def _decode_any_image_rgb_array(img_bytes: bytes) -> Optional[Any]:
    """Decodes PNG, BMP, JPEG, WebP, or GIF bytes into an (H, W, 3) RGB numpy array."""
    if not img_bytes or not _is_encoded_image_magic(img_bytes):
        return None

    if img_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        arr = _decode_png_rgb_array(img_bytes)
        if arr is not None:
            return arr

    if img_bytes.startswith(b"BM"):
        arr = _decode_bmp_rgb_array(img_bytes)
        if arr is not None:
            return arr

    # Optional Pillow fast path if installed in environment
    try:
        from PIL import Image  # type: ignore

        with Image.open(io.BytesIO(img_bytes)) as im:
            if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
                bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
                bg.paste(im.convert("RGBA"), mask=im.convert("RGBA").split()[3])
                rgb_im = bg.convert("RGB")
            else:
                rgb_im = im.convert("RGB")
            if np is not None:
                return np.asarray(rgb_im, dtype=np.uint8)
    except Exception:
        pass

    # Zero-dependency macOS `sips` fallback for JPEG / WebP / HEIC / interlaced PNG (~20ms)
    sips_bin = shutil.which("sips") or ("/usr/bin/sips" if os.path.exists("/usr/bin/sips") else None)
    if sips_bin and np is not None:
        ext = ".jpg" if img_bytes.startswith(b"\xff\xd8\xff") else ".img"
        with tempfile.TemporaryDirectory(prefix="popbook_phash_") as tmpdir:
            src_path = os.path.join(tmpdir, f"in{ext}")
            bmp_path = os.path.join(tmpdir, "out.bmp")
            try:
                with open(src_path, "wb") as f:
                    f.write(img_bytes)
                subprocess.run(
                    [sips_bin, "-Z", "256", "-s", "format", "bmp", src_path, "--out", bmp_path],
                    capture_output=True,
                    timeout=4.0,
                    check=True,
                )
                with open(bmp_path, "rb") as bf:
                    return _decode_bmp_rgb_array(bf.read())
            except Exception:
                return None

    return None


def _rgb_array_to_grid_8x9(
    rgb: Any,
    crop_norm: Tuple[float, float, float, float] = (0.0, 0.0, 1.0, 1.0),
) -> List[List[float]]:
    """Computes an 8-row x 9-col box-averaged ITU-R BT.601 luminance grid over `crop_norm`."""
    h, w, _ = rgb.shape
    cx, cy, cw, ch = crop_norm
    x0 = max(0, min(w - 1, int(round(cx * w))))
    y0 = max(0, min(h - 1, int(round(cy * h))))
    x1 = max(x0 + 1, min(w, int(round((cx + cw) * w))))
    y1 = max(y0 + 1, min(h, int(round((cy + ch) * h))))
    sub = rgb[y0:y1, x0:x1]
    sh, sw, _ = sub.shape
    lum = 0.299 * sub[:, :, 0] + 0.587 * sub[:, :, 1] + 0.114 * sub[:, :, 2]

    grid: List[List[float]] = []
    for r in range(8):
        r0 = int(round(r * sh / 8.0))
        r1 = max(r0 + 1, int(round((r + 1) * sh / 8.0)))
        row_vals: List[float] = []
        for c in range(9):
            c0 = int(round(c * sw / 9.0))
            c1 = max(c0 + 1, int(round((c + 1) * sw / 9.0)))
            patch = lum[max(0, r0) : min(sh, r1), max(0, c0) : min(sw, c1)]
            row_vals.append(round(float(patch.mean()), 3) if patch.size > 0 else 255.0)
        grid.append(row_vals)
    return grid


def extract_image_pixels_8x9(img_bytes: bytes) -> Optional[List[List[float]]]:
    """
    Extracts an 8x9 luminance grid from PNG/JPEG/BMP bytes with thread-safe SHA-256 LRU caching.
    Returns `None` if `img_bytes` is empty or not a valid encoded raster image.
    """
    if not img_bytes or not _is_encoded_image_magic(img_bytes):
        return None

    digest = compute_sha256_hex(img_bytes)
    with _IMAGE_GRID_CACHE_LOCK:
        cached = _IMAGE_GRID_CACHE.get(digest)
        if cached is not None:
            _IMAGE_GRID_CACHE.move_to_end(digest)
            return [list(r) for r in cached]

    rgb = _decode_any_image_rgb_array(img_bytes)
    if rgb is None:
        return None
    grid = _rgb_array_to_grid_8x9(rgb)

    with _IMAGE_GRID_CACHE_LOCK:
        _IMAGE_GRID_CACHE[digest] = grid
        if len(_IMAGE_GRID_CACHE) > _IMAGE_GRID_CACHE_MAX:
            _IMAGE_GRID_CACHE.popitem(last=False)

    return [list(r) for r in grid]


# ============================================================================
# Canonical Verified BSDB Question Bank Seed (All 8 Textbook PNG Slices Indexed!)
# ============================================================================


import copy

_CANONICAL_BANK_TEMPLATE_CACHE: Dict[str, Dict[str, Dict[str, Any]]] = {}


def _build_default_canonical_bank(project_root: Path) -> Dict[str, Dict[str, Any]]:
    cache_key = str(project_root.resolve())
    cached_bank = _CANONICAL_BANK_TEMPLATE_CACHE.get(cache_key)
    if cached_bank is not None:
        return copy.deepcopy(cached_bank)
    seed_specs: List[Dict[str, Any]] = [
        {
            "id": "spec_grid_fold_4col",
            "title": "四列方格沿折线右折左重合判定",
            "badge": "首版核心拍题样板",
            "engine_type": "GRID_FOLD_2D3D",
            "stem_text": "一张 2 行 4 列方格纸，折线在第 2 列和第 3 列之间。沿折线把右半边折到左半边，两侧涂色格能不能完全重合？上排左侧涂第 2 列、右侧涂第 4 列；下排 4 格全部涂色。",
            "params": {
                "rows": 2,
                "cols": 4,
                "foldOrientation": "vertical",
                "foldIndex": 2,
                "foldDirection": "high_to_low",
                "shadedCells": [
                    {"row": 0, "col": 1},
                    {"row": 0, "col": 3},
                    {"row": 1, "col": 0},
                    {"row": 1, "col": 1},
                    {"row": 1, "col": 2},
                    {"row": 1, "col": 3},
                ],
            },
            "textbook_meta": {
                "publisher": "北师大版",
                "editionLabel": "2026春新课标版",
                "grade": "三年级",
                "semester": "下册",
                "unitTitle": "第二单元 图形的运动（二）",
                "lessonTitle": "轴对称（一）",
                "printPage": 21,
            },
            "slice_rel_path": None,
        },
        {
            "id": "bsdb_2a_p72_sym_fold",
            "title": "折一折做一做：对折剪出轴对称小衣服图案",
            "badge": "北师大真题 · 二上P72",
            "engine_type": "GRID_FOLD_2D3D",
            "stem_text": "淘气和笑笑在手工课上剪对称图案（小衣服、王字、五角星、小鱼）。把一张 4 行 6 列长方形纸沿正中第 3 列和第 4 列之间虚线对折，画出半件小衣服剪开，两侧图案能完全重合吗？",
            "params": {
                "rows": 4,
                "cols": 6,
                "foldOrientation": "vertical",
                "foldIndex": 3,
                "foldDirection": "high_to_low",
                "shadedCells": [
                    {"row": 0, "col": 1},
                    {"row": 0, "col": 4},
                    {"row": 1, "col": 0},
                    {"row": 1, "col": 1},
                    {"row": 1, "col": 2},
                    {"row": 1, "col": 3},
                    {"row": 1, "col": 4},
                    {"row": 1, "col": 5},
                    {"row": 2, "col": 1},
                    {"row": 2, "col": 2},
                    {"row": 2, "col": 3},
                    {"row": 2, "col": 4},
                    {"row": 3, "col": 1},
                    {"row": 3, "col": 2},
                    {"row": 3, "col": 3},
                    {"row": 3, "col": 4},
                ],
            },
            "textbook_meta": {
                "publisher": "北师大版",
                "editionLabel": "2025秋新课标版",
                "grade": "二年级",
                "semester": "上册",
                "unitTitle": "第六单元 图形的运动（一）",
                "lessonTitle": "折一折，做一做",
                "printPage": 72,
                "sliceImageUrl": "/textbook_slices/bsdb_2a_p72_sym_fold.png",
            },
            "slice_rel_path": "public/textbook_slices/bsdb_2a_p72_sym_fold.png",
        },
        {
            "id": "bsdb_3b_p22_fold_cut",
            "title": "对折纸张剪两个圆孔展开图判断",
            "badge": "北师大真题 · 三下P22",
            "engine_type": "GRID_FOLD_2D3D",
            "stem_text": "将一张长方形蓝纸沿中间虚线把右半边向左对折后，在左上角（靠左外边缘）和右下角（紧挨右侧折痕）各剪去一个圆孔。想一想，把纸重新展开平铺后是课本 ①②③④ 哪一幅？",
            "params": {
                "rows": 3,
                "cols": 6,
                "foldOrientation": "vertical",
                "foldIndex": 3,
                "foldDirection": "high_to_low",
                "shapeStyle": "punched_hole",
                "shadedCells": [
                    {"row": 0, "col": 0},
                    {"row": 0, "col": 5},
                    {"row": 2, "col": 2},
                    {"row": 2, "col": 3},
                ],
            },
            "textbook_meta": {
                "publisher": "北师大版",
                "editionLabel": "2026春新课标版",
                "grade": "三年级",
                "semester": "下册",
                "unitTitle": "第二单元 图形的运动（二）",
                "lessonTitle": "轴对称（二）",
                "printPage": 22,
                "sliceImageUrl": "/textbook_slices/bsdb_3b_p22_fold_cut.png",
            },
            "slice_rel_path": "public/textbook_slices/bsdb_3b_p22_fold_cut.png",
        },
        {
            "id": "bsdb_3b_p68_unfold_cube_box",
            "title": "拆盒子试一试：正方体纸盒剪棱展开成六连方",
            "badge": "北师大真题 · 三下P68",
            "engine_type": "CUBE_NET_FOLD",
            "stem_text": "正方体盒子拆开后会是什么样的呢？想一想，剪一剪：把正方体纸盒沿棱剪开平铺成 6 个相连的正方形（1-4-1 型），再重新合拢验证每组相对面。",
            "params": {
                "presetName": "课本三下P68拆盒子 (1-4-1型)",
                "rootFaceId": 3,
                "questionFaceIds": [1, 2, 3],
                "faces": [
                    {"id": 1, "row": 0, "col": 0, "label": "1"},
                    {"id": 2, "row": 1, "col": 0, "label": "2"},
                    {"id": 3, "row": 1, "col": 1, "label": "3"},
                    {"id": 4, "row": 1, "col": 2, "label": "4"},
                    {"id": 5, "row": 1, "col": 3, "label": "5"},
                    {"id": 6, "row": 2, "col": 0, "label": "6"},
                ],
            },
            "textbook_meta": {
                "publisher": "北师大版",
                "editionLabel": "2026春新课标读本",
                "grade": "三年级",
                "semester": "下册",
                "unitTitle": "第五单元 动手做",
                "lessonTitle": "拆盒子 · 试一试",
                "printPage": 68,
                "sliceImageUrl": "/textbook_slices/bsdb_3b_p68_unfold_cube_box.png",
            },
            "slice_rel_path": "public/textbook_slices/bsdb_3b_p68_unfold_cube_box.png",
        },
        {
            "id": "bsdb_5b_p14_cube_net",
            "title": "正方体展开图折叠与 1～6 号相对面",
            "badge": "北师大真题 · 五下P14",
            "engine_type": "CUBE_NET_FOLD",
            "stem_text": "下面是一个正方体的展开图（标有 1～6 号面）。请分别说出与 1 号、2 号、3 号面相对的各是几号面？先想一想，再动手折一折验证。",
            "params": {
                "presetName": "课本P14真题 (1-4-1型)",
                "rootFaceId": 3,
                "questionFaceIds": [1, 2, 3],
                "faces": [
                    {"id": 4, "row": 0, "col": 2, "label": "4"},
                    {"id": 1, "row": 1, "col": 0, "label": "1"},
                    {"id": 3, "row": 1, "col": 1, "label": "3"},
                    {"id": 5, "row": 1, "col": 2, "label": "5"},
                    {"id": 6, "row": 1, "col": 3, "label": "6"},
                    {"id": 2, "row": 2, "col": 1, "label": "2"},
                ],
            },
            "textbook_meta": {
                "publisher": "北师大版",
                "editionLabel": "2013审定版（现行五下）",
                "grade": "五年级",
                "semester": "下册",
                "unitTitle": "第二单元 长方体（一）",
                "lessonTitle": "展开与折叠",
                "printPage": 14,
                "sliceImageUrl": "/textbook_slices/bsdb_5b_p14_cube_net.png",
            },
            "slice_rel_path": "public/textbook_slices/bsdb_5b_p14_cube_net.png",
        },
        {
            "id": "bsdb_4a_p79_solid_slice",
            "title": "切开立体图形：圆柱横切、竖切与斜切截面",
            "badge": "北师大真题 · 四上P79",
            "engine_type": "SOLID_SLICE",
            "stem_text": "如图，把圆柱按①横切、②沿轴竖切、③斜切三种方式切开，想象切开后的面分别是什么形状？在透明圆柱杯里装水倾斜观察水面验证。",
            "params": {
                "solid": "cylinder",
                "slicePreset": "horizontal",
                "tiltAngleDeg": 0,
                "offsetNormalized": 0,
                "showWaterCupHint": True,
            },
            "textbook_meta": {
                "publisher": "北师大版",
                "editionLabel": "2026秋新课标版",
                "grade": "四年级",
                "semester": "上册",
                "unitTitle": "第六单元 图形的奥秘",
                "lessonTitle": "切开立体图形",
                "printPage": 79,
                "sliceImageUrl": "/textbook_slices/bsdb_4a_p79_solid_slice.png",
            },
            "slice_rel_path": "public/textbook_slices/bsdb_4a_p79_solid_slice.png",
        },
        {
            "id": "bsdb_4a_p83_roll_cube",
            "title": "翻滚正方体：蓝色面在数字带上的印迹规律",
            "badge": "北师大真题 · 四上P83",
            "engine_type": "CUBE_ROLL_STAMP",
            "stem_text": "如图，正方体的顶面是蓝色的。当正方体从「起点」开始在写有 1～15 的带子上向右滚动时：（1）蓝色面经过（贴地落在）的第一个数是几？（2）从起点滚动到 15，蓝色面经过的数分别是多少？",
            "params": {
                "rows": 3,
                "cols": 16,
                "startRow": 1,
                "startCol": 0,
                "initialFaces": {
                    "top": "蓝",
                    "bottom": "底",
                    "front": "前",
                    "back": "后",
                    "left": "左",
                    "right": "右",
                },
                "faceColors": {"蓝": "#38bdf8"},
                "cellLabels": {
                    "1,0": "起点",
                    **{f"1,{c}": str(c) for c in range(1, 16)},
                },
                "steps": ["right"] * 15,
                "targetFaceLabel": "蓝",
                "questionSlot": "bottom",
            },
            "textbook_meta": {
                "publisher": "北师大版",
                "editionLabel": "2026秋新课标版",
                "grade": "四年级",
                "semester": "上册",
                "unitTitle": "第六单元 图形的奥秘",
                "lessonTitle": "翻滚正方体",
                "printPage": 83,
                "sliceImageUrl": "/textbook_slices/bsdb_4a_p83_roll_cube.png",
            },
            "slice_rel_path": "public/textbook_slices/bsdb_4a_p83_roll_cube.png",
        },
        {
            "id": "bsdb_4a_p92_jiuzhang_meet",
            "title": "《九章算术》两蔓相遇问题（90寸高墙相向生长）",
            "badge": "北师大真题 · 四上P92",
            "engine_type": "LINEAR_MOTION",
            "stem_text": "一墙高 9 尺（1 尺 = 10 寸，共 90 寸）。瓜蔓从上往下爬，每日长 5 寸；葫芦蔓从下往上爬，每日长 1 尺（10 寸）。问：两蔓几日相遇？",
            "params": {
                "mode": "meet",
                "totalDistanceM": 90,
                "actorAName": "瓜蔓",
                "actorBName": "葫芦蔓",
                "speedAMPerMin": 5,
                "speedBMPerMin": 10,
                "unitLabel": "寸",
                "timeUnitLabel": "日",
                "landmarks": [
                    {"name": "相遇处(30寸)", "positionM": 30, "icon": "flag"},
                    {"name": "墙中点(45寸)", "positionM": 45, "icon": "flag"},
                ],
            },
            "textbook_meta": {
                "publisher": "北师大版",
                "editionLabel": "2026秋新课标读本",
                "grade": "四年级",
                "semester": "上册",
                "unitTitle": "第七单元 运用数量关系解决问题",
                "lessonTitle": "相遇问题（九章算术两蔓相遇）",
                "printPage": 92,
                "sliceImageUrl": "/textbook_slices/bsdb_4a_p92_jiuzhang_meet.png",
            },
            "slice_rel_path": "public/textbook_slices/bsdb_4a_p92_jiuzhang_meet.png",
        },
        {
            "id": "bsdb_5b_p71_meet_840",
            "title": "淘气与笑笑 840m 相遇问题（含地标与变式）",
            "badge": "北师大真题 · 五下P71",
            "engine_type": "LINEAR_MOTION",
            "stem_text": "淘气家到笑笑家的路程是 840m，两人同时从家里相向出发。淘气步行速度为 70米/分，笑笑步行速度为 50米/分，途经邮局和商店。（1）估计在何处相遇？（2）出发后多长时间相遇？",
            "params": {
                "mode": "meet",
                "totalDistanceM": 840,
                "actorAName": "淘气",
                "actorBName": "笑笑",
                "speedAMPerMin": 70,
                "speedBMPerMin": 50,
                "unitLabel": "m",
                "timeUnitLabel": "分",
                "landmarks": [
                    {"name": "中点(420m)", "positionM": 420, "icon": "flag"},
                    {"name": "邮局", "positionM": 490, "icon": "post"},
                    {"name": "商店", "positionM": 630, "icon": "shop"},
                ],
            },
            "textbook_meta": {
                "publisher": "北师大版",
                "editionLabel": "2013审定版（现行五下）",
                "grade": "五年级",
                "semester": "下册",
                "unitTitle": "第七单元 用方程解决问题",
                "lessonTitle": "相遇问题",
                "printPage": 71,
                "sliceImageUrl": "/textbook_slices/bsdb_5b_p71_meet_840.png",
            },
            "slice_rel_path": "public/textbook_slices/bsdb_5b_p71_meet_840.png",
        },
        {
            "id": "spec_meet_300",
            "title": "300米相向相遇与同向追及对照",
            "badge": "播放器复用对照例",
            "engine_type": "LINEAR_MOTION",
            "stem_text": "两人相距 300 米，甲每分钟走 60 米，乙每分钟走 40 米，同时相向出发。第 1 分钟结束还相距多少米？第几分钟相遇，距甲起点多少米？",
            "params": {
                "mode": "meet",
                "totalDistanceM": 300,
                "actorAName": "甲",
                "actorBName": "乙",
                "speedAMPerMin": 60,
                "speedBMPerMin": 40,
                "unitLabel": "米",
                "timeUnitLabel": "分钟",
                "landmarks": [{"name": "中点(150米)", "positionM": 150, "icon": "flag"}],
            },
            "textbook_meta": {
                "publisher": "北师大版",
                "editionLabel": "2013审定版（现行五下）",
                "grade": "五年级",
                "semester": "下册",
                "unitTitle": "第七单元 用方程解决问题",
                "lessonTitle": "相遇问题",
                "printPage": 71,
            },
            "slice_rel_path": None,
        },
    ]

    bank: Dict[str, Dict[str, Any]] = {}
    real_slice_phashes: List[int] = []

    # Pass 1: Build items, computing real RGB perceptual hashes for all 8 PNG textbook slices
    for idx, spec in enumerate(seed_specs):
        sol = solve_by_family(spec["engine_type"], spec["params"])
        inv = verify_scene_invariants(spec["engine_type"], spec["params"], sol)
        if not inv["passed"]:
            raise RuntimeError(f"Canonical seed {spec['id']} failed invariant check: {inv['violations']}")

        sha256_list = [compute_sha256_hex(f"CANONICAL_IMG::{spec['id']}".encode("utf-8"))]
        rel_path = spec.get("slice_rel_path")
        has_slice_file = False
        sample_grid: Optional[List[List[float]]] = None
        phash_anchors: Dict[str, int] = {}

        if rel_path:
            full_path = project_root / rel_path
            if full_path.is_file():
                has_slice_file = True
                raw_png = full_path.read_bytes()
                sha256_list.append(compute_sha256_hex(raw_png))
                rgb_arr = _decode_any_image_rgb_array(raw_png)
                if rgb_arr is not None:
                    sample_grid = _rgb_array_to_grid_8x9(rgb_arr, CANONICAL_CROP_ANCHORS["full"])
                    for anchor_name, crop_rect in CANONICAL_CROP_ANCHORS.items():
                        crop_grid = _rgb_array_to_grid_8x9(rgb_arr, crop_rect)
                        h64 = compute_dhash_64_from_grid(crop_grid)
                        phash_anchors[anchor_name] = h64
                        real_slice_phashes.append(h64)

        if sample_grid is None:
            # Deterministic synthetic grid for non-image reference items, guaranteed orthogonal to real slices
            seed_mul = 53 + idx * 29
            sample_grid = [
                [((r * 41 + c * seed_mul + idx * 97) ^ ((r % 2) * 170)) % 255 for c in range(9)]
                for r in range(8)
            ]
            phash_anchors = {"synthetic": compute_dhash_64_from_grid(sample_grid)}

        phash_64 = phash_anchors.get("full") or next(iter(phash_anchors.values()))

        bank[spec["id"]] = {
            "id": spec["id"],
            "status": "PUBLISHED",
            "version_no": 1,
            "title": spec["title"],
            "badge": spec["badge"],
            "engine_type": spec["engine_type"],
            "stem_text": spec["stem_text"],
            "normalized_stem": _normalize_stem(spec["stem_text"]),
            "params": spec["params"],
            "solved_truth": sol,
            "invariants": inv,
            "textbook_meta": spec["textbook_meta"],
            "slice_rel_path": rel_path,
            "has_indexed_slice": has_slice_file,
            "sha256_fingerprints": sha256_list,
            "phash_64": phash_64,
            "phash_64_anchors": phash_anchors,
            "sample_pixels_8x9": sample_grid,
        }

    # Pass 2: Ensure synthetic non-slice items never sit within PHASH_HAMMING_THRESHOLD of real slices
    for item in bank.values():
        if item["has_indexed_slice"]:
            continue
        attempt = 0
        while any(hamming_distance_64(item["phash_64"], rh) <= PHASH_HAMMING_THRESHOLD + 6 for rh in real_slice_phashes):
            attempt += 1
            grid = [
                [((r * 67 + c * (19 + attempt * 13)) ^ ((c % 2) * 213)) % 255 for c in range(9)]
                for r in range(8)
            ]
            h64 = compute_dhash_64_from_grid(grid)
            item["sample_pixels_8x9"] = grid
            item["phash_64"] = h64
            item["phash_64_anchors"] = {"synthetic": h64}
            if attempt > 32:
                break

    _CANONICAL_BANK_TEMPLATE_CACHE[cache_key] = copy.deepcopy(bank)
    return bank


FAMILY_TO_RECOMMENDED_COURSE_ID: Dict[str, str] = {
    "GRID_FOLD_2D3D": "bsdb_3b_p22_fold_cut",
    "LINEAR_MOTION": "bsdb_5b_p71_meet_840",
    "CUBE_NET_FOLD": "bsdb_5b_p14_cube_net",
    "SOLID_SLICE": "bsdb_4a_p79_solid_slice",
    "CUBE_ROLL_STAMP": "bsdb_4a_p83_roll_cube",
    "COUNTERS_BLOCKS_3D": "bsdb_1a_p79_make_ten_9_6",
    "BAR_FRACTION_3D": "bsdb_6a_p27_water_unit_one",
    "BALANCE_LOGIC_3D": "bsdb_4b_p70_balance_3x_5_20",
    "MOTION_EXTENDED_3D": "bsdb_5a_train_bridge_420_180",
    "PLANE_MORPHER_3D": "bsdb_4b_p24_triangle_angle_sum_180",
    "VOXEL_CONTAINER_3D": "bsdb_5b_p46_stone_displacement",
    "DATA_COORDS_3D": "bsdb_4b_p90_mean_hoops_leveling",
    "UNIVERSAL_MATH_3D": "bsdb_4a_p105_tea_scheduling",
    "CLOCK_TIME_MONEY_3D": "bsdb_2a_p94_rmb_change_pay",
    "PROTRACTOR_SHADOW_3D": "bsdb_4a_p26_protractor_measure_angle",
    "PIE_PIGEONHOLE_3D": "bsdb_6b_p98_pigeonhole_principle",
    "LIVE_GEN_3D": "bsdb_4b_p24_triangle_angle_sum_180",
}


def _bsdb_meta(grade: str, semester: str, unit_title: str, lesson_title: str, page: int) -> Dict[str, Any]:
    return {
        "publisher": "北师大版",
        "editionLabel": "新课标同步标准课",
        "grade": grade,
        "semester": semester,
        "unitTitle": unit_title,
        "lessonTitle": lesson_title,
        "printPage": page,
    }


# Read-only metadata mirror of verified `POPBOOK_LIBRARY` standard courses across Grades 1..6
# (kept strictly separate from `self.canonical_items` so Tier-1 fingerprint bank size remains unchanged).
RECOMMENDED_COURSE_CATALOG: Dict[str, Dict[str, Any]] = {
    "bsdb_1a_p32_add_within_5": {
        "id": "bsdb_1a_p32_add_within_5",
        "title": "一共有多少：5以内数的合并加法（3 + 2）",
        "badge": "北师大真题 · 一上P32",
        "engine_type": "COUNTERS_BLOCKS_3D",
        "textbook_meta": _bsdb_meta("一年级", "上册", "加与减（一）", "一共有多少", 32),
    },
    "bsdb_1a_p60_sub_10_penguin": {
        "id": "bsdb_1a_p60_sub_10_penguin",
        "title": "小鸡吃食与求剩余：10以内减法数量关系（10 - 4）",
        "badge": "北师大真题 · 一上P60",
        "engine_type": "COUNTERS_BLOCKS_3D",
        "textbook_meta": _bsdb_meta("一年级", "上册", "加与减（一）", "还剩下多少与小鸡吃食", 60),
    },
    "bsdb_1a_p79_make_ten_9_6": {
        "id": "bsdb_1a_p79_make_ten_9_6",
        "title": "有几瓶牛奶：凑十法算 9 + 6",
        "badge": "北师大真题 · 一上P79",
        "engine_type": "COUNTERS_BLOCKS_3D",
        "textbook_meta": _bsdb_meta("一年级", "上册", "加与减（二）", "有几瓶牛奶", 79),
    },
    "bsdb_1b_p28_break_ten_15_8": {
        "id": "bsdb_1b_p28_break_ten_15_8",
        "title": "捉迷藏：20以内破十法退位减法（15 - 8）",
        "badge": "北师大真题 · 一下P28",
        "engine_type": "COUNTERS_BLOCKS_3D",
        "textbook_meta": _bsdb_meta("一年级", "下册", "加与减（一）", "捉迷藏", 28),
    },
    "bsdb_1b_p66_column_no_carry_36_23": {
        "id": "bsdb_1b_p66_column_no_carry_36_23",
        "title": "收玉米：100以内两位数竖式加减（36 + 23）",
        "badge": "北师大真题 · 一下P66",
        "engine_type": "COUNTERS_BLOCKS_3D",
        "textbook_meta": _bsdb_meta("一年级", "下册", "加与减（二）", "收玉米", 66),
    },
    "bsdb_2a_p32_mult_array_4x6": {
        "id": "bsdb_2a_p32_mult_array_4x6",
        "title": "有多少点子：乘法口诀均分阵列模型（4 × 6 = 24）",
        "badge": "北师大真题 · 二上P32",
        "engine_type": "UNIVERSAL_MATH_3D",
        "textbook_meta": _bsdb_meta("二年级", "上册", "数一数与乘法", "有多少点子", 32),
    },
    "bsdb_2a_p94_rmb_change_pay": {
        "id": "bsdb_2a_p94_rmb_change_pay",
        "title": "买文具与购物街：元角分大额付钱与退位找零",
        "badge": "北师大真题 · 二上P94",
        "engine_type": "CLOCK_TIME_MONEY_3D",
        "textbook_meta": _bsdb_meta("二年级", "上册", "购物", "买文具", 94),
    },
    "bsdb_2b_p08_div_rem_23_5": {
        "id": "bsdb_2b_p08_div_rem_23_5",
        "title": "分草莓：有余数的除法 23 ÷ 5",
        "badge": "北师大真题 · 二下P8",
        "engine_type": "COUNTERS_BLOCKS_3D",
        "textbook_meta": _bsdb_meta("二年级", "下册", "除法", "分草莓", 8),
    },
    "bsdb_2b_p28_compass_nesw": {
        "id": "bsdb_2b_p28_compass_nesw",
        "title": "东南西北：地图方向规则（上北下南，左西右东）",
        "badge": "北师大真题 · 二下P28",
        "engine_type": "DATA_COORDS_3D",
        "textbook_meta": _bsdb_meta("二年级", "下册", "方向与位置", "东南西北", 28),
    },
    "bsdb_2b_p54_right_acute_obtuse_angle": {
        "id": "bsdb_2b_p54_right_acute_obtuse_angle",
        "title": "认识角与直角：角的大小只看张口不看边长",
        "badge": "北师大真题 · 二下P54",
        "engine_type": "PROTRACTOR_SHADOW_3D",
        "textbook_meta": _bsdb_meta("二年级", "下册", "认识图形", "认识角", 54),
    },
    "bsdb_2b_p82_elapsed_time_clock": {
        "id": "bsdb_2b_p82_elapsed_time_clock",
        "title": "淘气的作息：时、分、秒与60进制经过时间计算",
        "badge": "北师大真题 · 二下P82",
        "engine_type": "CLOCK_TIME_MONEY_3D",
        "textbook_meta": _bsdb_meta("二年级", "下册", "时、分、秒", "淘气的作息", 82),
    },
    "bsdb_3a_orchard_sum_mult_160": {
        "id": "bsdb_3a_orchard_sum_mult_160",
        "title": "果园植树和倍问题：共 160 棵，桃树比梨树 3 倍多 20 棵",
        "badge": "北师大真题 · 三上/四下应用",
        "engine_type": "BAR_FRACTION_3D",
        "textbook_meta": _bsdb_meta("三年级", "上册", "乘与除数量关系", "和倍与差倍问题", 36),
    },
    "bsdb_3a_p68_outfit_pairing_2x3": {
        "id": "bsdb_3a_p68_outfit_pairing_2x3",
        "title": "搭配中的学问：2件上装与3条下装有序连线（2 × 3 = 6种）",
        "badge": "北师大真题 · 三上P68",
        "engine_type": "UNIVERSAL_MATH_3D",
        "textbook_meta": _bsdb_meta("三年级", "上册", "数学好玩", "搭配中的学问", 68),
    },
    "bsdb_4a_p26_protractor_measure_angle": {
        "id": "bsdb_4a_p26_protractor_measure_angle",
        "title": "角的度量：3D透明量角器对齐与内外圈刻度防读反",
        "badge": "北师大真题 · 四上P26",
        "engine_type": "PROTRACTOR_SHADOW_3D",
        "textbook_meta": _bsdb_meta("四年级", "上册", "线与角", "角的度量", 26),
    },
    "bsdb_4a_p60_grid_coord_pair_4a": {
        "id": "bsdb_4a_p60_grid_coord_pair_4a",
        "title": "去图书馆与确定位置：方格棋盘数对（列, 行）定位",
        "badge": "北师大真题 · 四上P60",
        "engine_type": "DATA_COORDS_3D",
        "textbook_meta": _bsdb_meta("四年级", "上册", "方向与位置", "确定位置", 60),
    },
    "bsdb_4a_p81_voxel_building_4a": {
        "id": "bsdb_4a_p81_voxel_building_4a",
        "title": "搭建立体大楼：三视图投影与被遮挡隐藏积木推理",
        "badge": "北师大真题 · 四上P81",
        "engine_type": "VOXEL_CONTAINER_3D",
        "textbook_meta": _bsdb_meta("四年级", "上册", "观察物体", "搭建立体大楼", 81),
    },
    "bsdb_4a_p105_tea_scheduling": {
        "id": "bsdb_4a_p105_tea_scheduling",
        "title": "数学好玩·沏茶时间统筹：怎样安排最省时间？",
        "badge": "北师大真题 · 四上P105",
        "engine_type": "UNIVERSAL_MATH_3D",
        "textbook_meta": _bsdb_meta("四年级", "上册", "数学好玩", "沏茶问题", 105),
    },
    "bsdb_4b_p24_triangle_angle_sum_180": {
        "id": "bsdb_4b_p24_triangle_angle_sum_180",
        "title": "探索与发现：三角形分类与内角和恒等于 180° 撕拼验证",
        "badge": "北师大真题 · 四下P24",
        "engine_type": "PLANE_MORPHER_3D",
        "textbook_meta": _bsdb_meta("四年级", "下册", "认识三角形和四边形", "三角形内角和", 24),
    },
    "bsdb_4b_p70_balance_3x_5_20": {
        "id": "bsdb_4b_p70_balance_3x_5_20",
        "title": "猜数游戏与天平解方程：3x + 5 = 20",
        "badge": "北师大真题 · 四下P70",
        "engine_type": "BALANCE_LOGIC_3D",
        "textbook_meta": _bsdb_meta("四年级", "下册", "认识方程", "猜数游戏", 70),
    },
    "bsdb_4b_p80_pancake_optim_3": {
        "id": "bsdb_4b_p80_pancake_optim_3",
        "title": "数学好玩·优化：烙3张饼交替满锅法为什么只需9分钟？",
        "badge": "北师大真题 · 四下P80",
        "engine_type": "UNIVERSAL_MATH_3D",
        "textbook_meta": _bsdb_meta("四年级", "下册", "数学好玩", "优化·烙饼问题", 80),
    },
    "bsdb_4b_p90_mean_hoops_leveling": {
        "id": "bsdb_4b_p90_mean_hoops_leveling",
        "title": "平均数：淘气 4 天投篮命中移多补少求代表值",
        "badge": "北师大真题 · 四下P90",
        "engine_type": "DATA_COORDS_3D",
        "textbook_meta": _bsdb_meta("四年级", "下册", "数据的表示和分析", "平均数", 90),
    },
    "bsdb_5a_p12_decimal_div_unit_rate": {
        "id": "bsdb_5a_p12_decimal_div_unit_rate",
        "title": "打扫卫生与小数除法：归一问题（4支26元求7支）",
        "badge": "北师大真题 · 五上P12",
        "engine_type": "BAR_FRACTION_3D",
        "textbook_meta": _bsdb_meta("五年级", "上册", "小数除法", "打扫卫生", 12),
    },
    "bsdb_5a_p56_triangle_sticks_pattern": {
        "id": "bsdb_5a_p56_triangle_sticks_pattern",
        "title": "用字母表示与图形规律：连摆 n 个三角形需要几根小棒？",
        "badge": "北师大真题 · 五上P56",
        "engine_type": "DATA_COORDS_3D",
        "textbook_meta": _bsdb_meta("五年级", "上册", "数学好玩", "图形中的规律与用字母表示数", 56),
    },
    "bsdb_5a_p63_parallelogram_area_cut": {
        "id": "bsdb_5a_p63_parallelogram_area_cut",
        "title": "探索活动：平行四边形沿高剪拼长方形推导面积 S = ah",
        "badge": "北师大真题 · 五上P63",
        "engine_type": "PLANE_MORPHER_3D",
        "textbook_meta": _bsdb_meta("五年级", "上册", "多边形的面积", "平行四边形的面积", 63),
    },
    "bsdb_5a_p69_trapezoid_double_area": {
        "id": "bsdb_5a_p69_trapezoid_double_area",
        "title": "探索活动：三角形与梯形旋转180°倍拼法面积公式推导",
        "badge": "北师大真题 · 五上P69",
        "engine_type": "PLANE_MORPHER_3D",
        "textbook_meta": _bsdb_meta("五年级", "上册", "多边形的面积", "梯形的面积", 69),
    },
    "bsdb_5a_p96_gcd_tiling_18_12": {
        "id": "bsdb_5a_p96_gcd_tiling_18_12",
        "title": "倍数与因数：最大公因数无剩余铺方砖（18dm × 12dm）",
        "badge": "北师大真题 · 五上P96",
        "engine_type": "UNIVERSAL_MATH_3D",
        "textbook_meta": _bsdb_meta("五年级", "上册", "分数的意义", "找最大公因数", 96),
    },
    "bsdb_5a_p99_chicken_rabbit_8_26": {
        "id": "bsdb_5a_p99_chicken_rabbit_8_26",
        "title": "尝试与猜测（鸡兔同笼）：8 个头、26 条腿",
        "badge": "北师大真题 · 五上P99",
        "engine_type": "BALANCE_LOGIC_3D",
        "textbook_meta": _bsdb_meta("五年级", "上册", "数学好玩", "尝试与猜测", 99),
    },
    "bsdb_5a_train_bridge_420_180": {
        "id": "bsdb_5a_train_bridge_420_180",
        "title": "火车过桥行程问题：桥长 420 米、车长 180 米",
        "badge": "北师大拓展 · 五下/六上行程",
        "engine_type": "MOTION_EXTENDED_3D",
        "textbook_meta": _bsdb_meta("五年级", "下册", "用方程解决问题", "火车过桥拓展", 73),
    },
    "bsdb_5b_p02_fraction_add_common_den": {
        "id": "bsdb_5b_p02_fraction_add_common_den",
        "title": "折纸：异分母分数加减法为什么要先通分？（1/2 + 1/3）",
        "badge": "北师大真题 · 五下P2",
        "engine_type": "BAR_FRACTION_3D",
        "textbook_meta": _bsdb_meta("五年级", "下册", "分数加减法", "折纸", 2),
    },
    "bsdb_5b_p41_cuboid_volume_surface": {
        "id": "bsdb_5b_p41_cuboid_volume_surface",
        "title": "长方体的体积：逐层铺摆 1cm³ 单位小正方体推导 V = abh",
        "badge": "北师大真题 · 五下P41",
        "engine_type": "VOXEL_CONTAINER_3D",
        "textbook_meta": _bsdb_meta("五年级", "下册", "长方体（二）", "长方体的体积", 41),
    },
    "bsdb_5b_p46_stone_displacement": {
        "id": "bsdb_5b_p46_stone_displacement",
        "title": "有趣的测量：排水法测不规则石块体积",
        "badge": "北师大真题 · 五下P46",
        "engine_type": "VOXEL_CONTAINER_3D",
        "textbook_meta": _bsdb_meta("五年级", "下册", "长方体（二）", "有趣的测量", 46),
    },
    "bsdb_5b_p65_compass_bearing_30": {
        "id": "bsdb_5b_p65_compass_bearing_30",
        "title": "确定位置：方向偏角 + 距离极坐标定位（北偏东30°方向200米）",
        "badge": "北师大真题 · 五下P65",
        "engine_type": "DATA_COORDS_3D",
        "textbook_meta": _bsdb_meta("五年级", "下册", "确定位置", "确定位置（一）", 65),
    },
    "bsdb_6a_p14_circle_area_16_sectors": {
        "id": "bsdb_6a_p14_circle_area_16_sectors",
        "title": "圆的面积（一）：16 等分扇形切拼近似长方形推导 S = πr²",
        "badge": "北师大真题 · 六上P14",
        "engine_type": "PLANE_MORPHER_3D",
        "textbook_meta": _bsdb_meta("六年级", "上册", "圆", "圆的面积（一）", 14),
    },
    "bsdb_6a_p18_square_circle_leaf_shadow": {
        "id": "bsdb_6a_p18_square_circle_leaf_shadow",
        "title": "圆的面积（二）拓展：外方内圆与叶形阴影面积容斥",
        "badge": "北师大拓展 · 六上P18",
        "engine_type": "PROTRACTOR_SHADOW_3D",
        "textbook_meta": _bsdb_meta("六年级", "上册", "圆", "圆的面积（二）", 18),
    },
    "bsdb_6a_p27_water_unit_one": {
        "id": "bsdb_6a_p27_water_unit_one",
        "title": "分数混合运算：一桶水用去 2/5 还剩 18 升，求原重",
        "badge": "北师大真题 · 六上P27",
        "engine_type": "BAR_FRACTION_3D",
        "textbook_meta": _bsdb_meta("六年级", "上册", "分数混合运算", "分数混合运算（三）", 27),
    },
    "bsdb_6a_p52_work_coop_6_12": {
        "id": "bsdb_6a_p52_work_coop_6_12",
        "title": "分数的应用·工程问题：把工作总量看作单位“1”两队合修",
        "badge": "北师大真题 · 六上P52",
        "engine_type": "BAR_FRACTION_3D",
        "textbook_meta": _bsdb_meta("六年级", "上册", "分数混合运算", "工程问题", 52),
    },
    "bsdb_6a_p62_ratio_split_orange": {
        "id": "bsdb_6a_p62_ratio_split_orange",
        "title": "比的认识与应用：按比例分配调制果珍（2 : 3 配 250mL）",
        "badge": "北师大真题 · 六上P62",
        "engine_type": "BAR_FRACTION_3D",
        "textbook_meta": _bsdb_meta("六年级", "上册", "比的认识", "比的应用", 62),
    },
    "bsdb_6a_p87_observer_blind_spot": {
        "id": "bsdb_6a_p87_observer_blind_spot",
        "title": "看图找关系与观察的范围：视线遮挡射线与盲区变化",
        "badge": "北师大真题 · 六上P87",
        "engine_type": "PROTRACTOR_SHADOW_3D",
        "textbook_meta": _bsdb_meta("六年级", "上册", "观察物体", "观察的范围", 87),
    },
    "bsdb_6a_p93_sector_pie_chart_360": {
        "id": "bsdb_6a_p93_sector_pie_chart_360",
        "title": "扇形统计图：各部分百分比之和100%与圆心角 360° 换算",
        "badge": "北师大真题 · 六上P93",
        "engine_type": "PIE_PIGEONHOLE_3D",
        "textbook_meta": _bsdb_meta("六年级", "上册", "数据处理", "扇形统计图", 93),
    },
    "bsdb_6b_p11_cone_pour_3_times": {
        "id": "bsdb_6b_p11_cone_pour_3_times",
        "title": "圆锥的体积：等底等高圆锥杯连续倒水 3 次装满圆柱",
        "badge": "北师大真题 · 六下P11",
        "engine_type": "VOXEL_CONTAINER_3D",
        "textbook_meta": _bsdb_meta("六年级", "下册", "圆柱与圆锥", "圆锥的体积", 11),
    },
    "bsdb_6b_p21_map_scale_ratio": {
        "id": "bsdb_6b_p21_map_scale_ratio",
        "title": "比例与比例尺：地图比例尺 1 : 500000 缩放换算",
        "badge": "北师大真题 · 六下P21",
        "engine_type": "PROTRACTOR_SHADOW_3D",
        "textbook_meta": _bsdb_meta("六年级", "下册", "比例", "比例尺", 21),
    },
    "bsdb_6b_p41_direct_inverse_proportion": {
        "id": "bsdb_6b_p41_direct_inverse_proportion",
        "title": "正比例与反比例：比值一定（过原点直线）vs 乘积一定辨析",
        "badge": "北师大真题 · 六下P41",
        "engine_type": "DATA_COORDS_3D",
        "textbook_meta": _bsdb_meta("六年级", "下册", "正比例与反比例", "正比例与反比例", 41),
    },
    "bsdb_6b_p98_pigeonhole_principle": {
        "id": "bsdb_6b_p98_pigeonhole_principle",
        "title": "总复习综合模型·鸽巢（抽屉）原理：最不利平均分+1保底推理",
        "badge": "北师大拓展 · 六下P98",
        "engine_type": "PIE_PIGEONHOLE_3D",
        "textbook_meta": _bsdb_meta("六年级", "下册", "总复习", "鸽巢原理", 98),
    },
}


KEYWORD_TO_RECOMMENDED_COURSE_RULES: List[Tuple[str, str]] = [
    (r"(?:圆锥|球体|圆球|三棱锥|四棱锥).*(?:切开?|斜切|竖切|横切|截面)|(?:切开?|斜切|竖切|横切|截面).*(?:圆锥|球体|圆球)", "bsdb_4a_p79_solid_slice"),
    (r"斜折|沿对角线.*折|连续对折|对折两次|对折三次|先.*对折.*再.*对折|折成\s*[48四八]\s*层|折线.*方格|方格.*折线", "bsdb_3b_p22_fold_cut"),
    (r"滚|翻滚|印出|印面|纸盒.*印|骰子", "bsdb_4a_p83_roll_cube"),
    (r"展开图|6连方|六连方|相对面", "bsdb_5b_p14_cube_net"),
    (r"火车.*过桥|隧道.*车长", "bsdb_5a_train_bridge_420_180"),
    (r"相遇|追及|追赶|相向|同向|变速|加速|折返|千米/时|米/分", "bsdb_5b_p71_meet_840"),
    (r"青蛙|用字母表示|小棒.*(?:三角形|正方形)|点阵", "bsdb_5a_p56_triangle_sticks_pattern"),
    (r"反比例|正比例|乘积一定|比值一定", "bsdb_6b_p41_direct_inverse_proportion"),
    (r"比例尺", "bsdb_6b_p21_map_scale_ratio"),
    (r"[东南西北]\s*偏\s*[东南西北]|观测点|大本营", "bsdb_5b_p65_compass_bearing_30"),
    (r"东南西北", "bsdb_2b_p28_compass_nesw"),
    (r"数对", "bsdb_4a_p60_grid_coord_pair_4a"),
    (r"平均数|移多补少", "bsdb_4b_p90_mean_hoops_leveling"),
    (r"三角形.*(?:∠|角|°|度)|内角和", "bsdb_4b_p24_triangle_angle_sum_180"),
    (r"平行四边形.*面积", "bsdb_5a_p63_parallelogram_area_cut"),
    (r"(?:梯形|三角形).*面积", "bsdb_5a_p69_trapezoid_double_area"),
    (r"外方内圆|叶形|阴影.*面积", "bsdb_6a_p18_square_circle_leaf_shadow"),
    (r"圆.*面积|扇形.*拼", "bsdb_6a_p14_circle_area_16_sectors"),
    (r"量角器|角的度量", "bsdb_4a_p26_protractor_measure_angle"),
    (r"剪去一个角|认识角|直角|锐角|钝角", "bsdb_2b_p54_right_acute_obtuse_angle"),
    (r"盲区|观察的范围|视线", "bsdb_6a_p87_observer_blind_spot"),
    (r"圆锥.*体积|倒水.*3\s*次", "bsdb_6b_p11_cone_pour_3_times"),
    (r"排水|石块", "bsdb_5b_p46_stone_displacement"),
    (r"三视图|从正面|搭积木", "bsdb_4a_p81_voxel_building_4a"),
    (r"长方体.*体积|正方体.*体积", "bsdb_5b_p41_cuboid_volume_surface"),
    (r"轴对称|对称轴", "bsdb_2a_p72_sym_fold"),
    (r"鸡兔同笼", "bsdb_5a_p99_chicken_rabbit_8_26"),
    (r"方程|天平", "bsdb_4b_p70_balance_3x_5_20"),
    (r"工程|合修|合做", "bsdb_6a_p52_work_coop_6_12"),
    (r"按.*比|调制", "bsdb_6a_p62_ratio_split_orange"),
    (r"通分|异分母", "bsdb_5b_p02_fraction_add_common_den"),
    (r"分数|百分数|单位[“\"]?1", "bsdb_6a_p27_water_unit_one"),
    (r"归一|单一量|小数除法", "bsdb_5a_p12_decimal_div_unit_rate"),
    (r"和倍|差倍", "bsdb_3a_orchard_sum_mult_160"),
    (r"元.*角|人民币|找回", "bsdb_2a_p94_rmb_change_pay"),
    (r"钟|时针|分针|经过.*分", "bsdb_2b_p82_elapsed_time_clock"),
    (r"扇形统计图", "bsdb_6a_p93_sector_pie_chart_360"),
    (r"抽屉|鸽巢|至少摸", "bsdb_6b_p98_pigeonhole_principle"),
    (r"沏茶", "bsdb_4a_p105_tea_scheduling"),
    (r"烙.*饼", "bsdb_4b_p80_pancake_optim_3"),
    (r"最大公因数|最小公倍数", "bsdb_5a_p96_gcd_tiling_18_12"),
    (r"搭配|握手|单循环", "bsdb_3a_p68_outfit_pairing_2x3"),
    (r"余数|平均分|装盘|租船", "bsdb_2b_p08_div_rem_23_5"),
    (r"破十", "bsdb_1b_p28_break_ten_15_8"),
    (r"凑十", "bsdb_1a_p79_make_ten_9_6"),
    (r"竖式", "bsdb_1b_p66_column_no_carry_36_23"),
    (r"纽扣|摘桃|掉了|飞走|吃掉|还剩几个|比.*多|比.*少", "bsdb_1a_p60_sub_10_penguin"),
    (r"一共有多少|合起来", "bsdb_1a_p32_add_within_5"),
]


# ============================================================================
# P0 Security, CORS Allowlist & Sliding-Window Rate Limiter (Zero External Deps)
# ============================================================================

_DEFAULT_CORS_ORIGINS: Tuple[str, ...] = (
    "https://bivvia.com",
    "https://www.bivvia.com",
)
_LOCALHOST_ORIGIN_RE = re.compile(
    r"^http://(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$",
    flags=re.IGNORECASE,
)
_LOOPBACK_IPS = frozenset({"127.0.0.1", "::1", "localhost", "::ffff:127.0.0.1"})


def _get_header_ci(headers: Optional[Dict[str, str]], name: str) -> str:
    if not headers:
        return ""
    target = name.lower()
    for hk, hv in headers.items():
        if str(hk).lower() == target:
            return str(hv or "").strip()
    return ""


def _has_proxy_forwarding_headers(headers: Optional[Dict[str, str]] = None) -> bool:
    if not headers:
        return False
    return bool(
        _get_header_ci(headers, "x-forwarded-for")
        or _get_header_ci(headers, "x-real-ip")
        or _get_header_ci(headers, "forwarded")
    )


def _extract_client_ip(
    headers: Optional[Dict[str, str]] = None,
    remote_addr: Optional[str] = None,
) -> str:
    """
    Trust-boundary-safe client IP extraction:
    - If real socket `remote_addr` is non-loopback (direct public client), IGNORE client-supplied
      `X-Forwarded-For` / `X-Real-IP` completely and return `remote_addr`.
    - Only when `remote_addr` is a trusted local reverse proxy (`127.0.0.1` / `::1`) or absent
      (in-process unit tests), inspect `X-Forwarded-For` from RIGHT to LEFT stripping loopback hops
      (resistant to left-side attacker spoofing), falling back to `X-Real-IP` only when XFF is absent.
    """
    sock_ip = str(remote_addr or "").strip()
    if sock_ip and not _is_loopback_ip(sock_ip):
        return sock_ip

    fwd = _get_header_ci(headers, "x-forwarded-for")
    if fwd:
        hops = [h.strip() for h in fwd.split(",") if h.strip()]
        for hop in reversed(hops):
            if not _is_loopback_ip(hop):
                return hop
        if hops:
            return hops[-1]

    real_ip = _get_header_ci(headers, "x-real-ip")
    if real_ip:
        return real_ip.strip()

    return sock_ip


def _is_loopback_ip(ip_str: str) -> bool:
    return (ip_str or "").strip().lower() in _LOOPBACK_IPS


def _resolve_cors_origin(headers: Optional[Dict[str, str]] = None) -> Optional[str]:
    """
    Strict Origin allowlist resolver (NEVER emits wildcard `*`):
    - Allows `https://bivvia.com`, `https://www.bivvia.com`, any origins in `POPBOOK_CORS_ORIGINS`,
      and local dev origins `http://localhost:*` / `http://127.0.0.1:*`.
    - Returns `None` when `Origin` is absent or untrusted.
    """
    origin = _get_header_ci(headers, "origin").rstrip("/")
    if not origin:
        return None
    if _LOCALHOST_ORIGIN_RE.fullmatch(origin):
        return origin

    allowed = {o.rstrip("/").lower() for o in _DEFAULT_CORS_ORIGINS}
    env_extra = str(os.environ.get("POPBOOK_CORS_ORIGINS") or "").strip()
    if env_extra:
        for tok in env_extra.split(","):
            t = tok.strip().rstrip("/")
            if t and t != "*":
                allowed.add(t.lower())

    if origin.lower() in allowed:
        return origin
    return None


def _build_cors_headers(
    req_headers: Optional[Dict[str, str]] = None,
    *,
    expose_headers: Optional[str] = None,
) -> Dict[str, str]:
    out: Dict[str, str] = {
        "Vary": "Origin",
        "Access-Control-Allow-Methods": "GET, POST, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Admin-Token, Range, Accept",
    }
    matched_origin = _resolve_cors_origin(req_headers)
    if matched_origin:
        out["Access-Control-Allow-Origin"] = matched_origin
    if expose_headers:
        out["Access-Control-Expose-Headers"] = expose_headers
    return out


class SlidingWindowRateLimiter:
    """
    Thread-safe pure-stdlib per-IP sliding-window rate limiter + global daily AI budget fuse
    with O(1) bounded OrderedDict LRU eviction (`max_keys`, default 4096).
    Buckets:
      - `ai`         (`/scan/solve`, `/scan/detect-page`, `/practice/similar`): 15 req / 60s per IP + `POPBOOK_DAILY_AI_LIMIT` (default 1500/day)
      - `tts`        (`/api/tts`, `/api/v1/tts`): 60 req / 60s per IP
      - `feedback`   (`POST /api/v1/feedback`): 10 req / 60s per IP
      - `client_log` (`POST /api/v1/logs/client-error`): 30 req / 60s per IP
    """

    BUCKET_LIMITS: Dict[str, Tuple[int, float]] = {
        "ai": (15, 60.0),
        "tts": (60, 60.0),
        "feedback": (10, 60.0),
        "client_log": (30, 60.0),
    }

    def __init__(self, daily_ai_limit: Optional[int] = None, max_keys: int = 4096) -> None:
        self._lock = threading.Lock()
        self._max_keys: int = max(1, int(max_keys))
        self._windows: OrderedDict[Tuple[str, str], deque] = OrderedDict()
        self._daily_ai_limit_override = daily_ai_limit
        self._daily_date: str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        self._daily_ai_count: int = 0

    def _effective_daily_ai_limit(self) -> int:
        if self._daily_ai_limit_override is not None:
            return max(1, int(self._daily_ai_limit_override))
        raw = str(os.environ.get("POPBOOK_DAILY_AI_LIMIT") or "").strip()
        if raw:
            try:
                return max(1, int(raw))
            except ValueError:
                pass
        return 1500

    def check_and_record(
        self,
        bucket: str,
        client_ip: str,
        *,
        now_ts: Optional[float] = None,
    ) -> Tuple[bool, Optional[str], int]:
        spec = self.BUCKET_LIMITS.get(bucket)
        if spec is None:
            return True, None, 0
        max_req, window_sec = spec
        now = time.monotonic() if now_ts is None else float(now_ts)
        ip_key = (client_ip or "unknown").strip() or "unknown"

        with self._lock:
            # 1) Global daily AI budget check
            if bucket == "ai":
                today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
                if today != self._daily_date:
                    self._daily_date = today
                    self._daily_ai_count = 0
                if self._daily_ai_count >= self._effective_daily_ai_limit():
                    return False, "daily_ai_budget_exceeded", 60

            # 2) O(1) LRU bounded per-IP sliding window check
            key = (bucket, ip_key)
            dq = self._windows.get(key)
            if dq is None:
                dq = deque()
                self._windows[key] = dq
                while len(self._windows) > self._max_keys:
                    self._windows.popitem(last=False)
            else:
                self._windows.move_to_end(key)

            cutoff = now - window_sec
            while dq and dq[0] <= cutoff:
                dq.popleft()
            if len(dq) >= max_req:
                retry_after = max(1, int(round(window_sec - (now - dq[0]))))
                return False, "rate_limit_exceeded", retry_after

            dq.append(now)
            if bucket == "ai":
                self._daily_ai_count += 1
            return True, None, 0


# ============================================================================
# Core Gateway Service (Thread-Safe, Isolated Session Store & Circuit Breakers)
# ============================================================================


class PopbookGatewayService:
    MAX_CLIENT_SEQ_TRACKED: int = 4096

    def __init__(
        self,
        vlm_adapter: Optional[DualVLMAdapter] = None,
        tts_service: Optional[SynthesizeTTSService] = None,
        live_3d_generator: Optional[Live3DSceneGenerator] = None,
        question_bank: Optional[QuestionBankStore] = None,
        local_ocr_detector: Optional[LocalOCRPageDetector] = None,
        doc_rectifier: Optional[DocumentRectifier] = None,
        uvdoc_flattener: Optional[UVDocFlattener] = None,
        multimodal_ark_generator: Optional[Callable[..., Any]] = None,
        vision_single_shot_generator: Optional[Callable[..., Any]] = None,
        similar_practice_generator: Optional[Callable[..., Any]] = None,
        v31_photo_ocr_fn: Optional[Callable[..., Any]] = None,
        rate_limit_enabled: Optional[bool] = None,
        daily_ai_limit: Optional[int] = None,
        session_ttl_sec: int = DEFAULT_SCAN_SESSION_TTL_SEC,
        project_root: Optional[Path] = None,
        log_dir: Optional[Path] = None,
        v31_orchestrator: Optional[Any] = None,
    ) -> None:
        self._lock = threading.RLock()
        self.project_root = project_root or Path(__file__).resolve().parent.parent
        self._v31_orchestrator = v31_orchestrator
        self.multimodal_ark_generator = multimodal_ark_generator
        self.vision_single_shot_generator = vision_single_shot_generator
        self.similar_practice_generator = similar_practice_generator
        self.v31_photo_ocr_fn = v31_photo_ocr_fn
        self.rate_limit_enabled = rate_limit_enabled
        self.rate_limiter = SlidingWindowRateLimiter(daily_ai_limit=daily_ai_limit)
        self.error_logger = RotatingErrorLogger(log_dir=log_dir, project_root=self.project_root)
        self.vlm_adapter = vlm_adapter or DualVLMAdapter()
        self.live_3d_generator = live_3d_generator or Live3DSceneGenerator(
            gemini_api_key=self.vlm_adapter._gemini_key
        )
        self.question_bank = question_bank or QuestionBankStore(project_root=self.project_root)
        self.local_ocr_detector = (
            local_ocr_detector
            if local_ocr_detector is not None
            else LocalOCRPageDetector(project_root=self.project_root)
        )
        self.uvdoc_flattener = (
            uvdoc_flattener
            if uvdoc_flattener is not None
            else UVDocFlattener(project_root=self.project_root)
        )
        self.doc_rectifier = (
            doc_rectifier
            if doc_rectifier is not None
            else DocumentRectifier(
                project_root=self.project_root,
                uvdoc_flattener=self.uvdoc_flattener,
            )
        )
        self.tts_service = tts_service or SynthesizeTTSService(project_root=self.project_root)
        if self.tts_service._on_error_callback is None:
            self.tts_service._on_error_callback = self._on_tts_provider_degraded
        self.session_ttl_sec = session_ttl_sec

        # 1. Granular Per-Engine Feature Flags & Rollback Registry (Spec Sec 6 & 7)
        self.engine_flags: Dict[str, Dict[str, Any]] = {
            "GRID_FOLD_2D3D": {
                "engine_type": "GRID_FOLD_2D3D",
                "display_name": "方格折纸对称重合引擎",
                "bundle_version": "1.0.0",
                "is_enabled": True,
                "reason": "initial_release",
                "updated_at": _utc_iso(),
            },
            "LINEAR_MOTION": {
                "engine_type": "LINEAR_MOTION",
                "display_name": "直线相遇与追及演练引擎",
                "bundle_version": "1.0.0",
                "is_enabled": True,
                "reason": "initial_release",
                "updated_at": _utc_iso(),
            },
            "CUBE_NET_FOLD": {
                "engine_type": "CUBE_NET_FOLD",
                "display_name": "正方体展开图铰链折叠引擎",
                "bundle_version": "1.0.0",
                "is_enabled": True,
                "reason": "initial_release",
                "updated_at": _utc_iso(),
            },
            "SOLID_SLICE": {
                "engine_type": "SOLID_SLICE",
                "display_name": "立体图形切截3D/2D同源引擎",
                "bundle_version": "1.0.0",
                "is_enabled": True,
                "reason": "initial_release",
                "updated_at": _utc_iso(),
            },
            "CUBE_ROLL_STAMP": {
                "engine_type": "CUBE_ROLL_STAMP",
                "display_name": "正方体底棱翻滚与印迹引擎",
                "bundle_version": "1.2.0",
                "is_enabled": True,
                "reason": "initial_release",
                "updated_at": _utc_iso(),
            },
            "COUNTERS_BLOCKS_3D": {
                "engine_type": "COUNTERS_BLOCKS_3D",
                "display_name": "十进位值积木与有余数分盘引擎",
                "bundle_version": "2.0.0",
                "is_enabled": True,
                "reason": "full_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "BAR_FRACTION_3D": {
                "engine_type": "BAR_FRACTION_3D",
                "display_name": "和差倍与分数工程单位1量杯引擎",
                "bundle_version": "2.0.0",
                "is_enabled": True,
                "reason": "full_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "BALANCE_LOGIC_3D": {
                "engine_type": "BALANCE_LOGIC_3D",
                "display_name": "等臂方程天平与鸡兔植树推理引擎",
                "bundle_version": "2.0.0",
                "is_enabled": True,
                "reason": "full_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "MOTION_EXTENDED_3D": {
                "engine_type": "MOTION_EXTENDED_3D",
                "display_name": "过桥行船环形与迟发折返行程引擎",
                "bundle_version": "2.0.0",
                "is_enabled": True,
                "reason": "full_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "PLANE_MORPHER_3D": {
                "engine_type": "PLANE_MORPHER_3D",
                "display_name": "平面图形割补圆扇形与内角和引擎",
                "bundle_version": "2.0.0",
                "is_enabled": True,
                "reason": "full_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "VOXEL_CONTAINER_3D": {
                "engine_type": "VOXEL_CONTAINER_3D",
                "display_name": "三视图积木与排水圆锥体积引擎",
                "bundle_version": "2.0.0",
                "is_enabled": True,
                "reason": "full_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "DATA_COORDS_3D": {
                "engine_type": "DATA_COORDS_3D",
                "display_name": "平均数移多补少与数对点阵规律引擎",
                "bundle_version": "2.0.0",
                "is_enabled": True,
                "reason": "full_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "UNIVERSAL_MATH_3D": {
                "engine_type": "UNIVERSAL_MATH_3D",
                "display_name": "万能小学数学3D原语组合兜底引擎",
                "bundle_version": "2.0.0",
                "is_enabled": True,
                "reason": "full_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "CLOCK_TIME_MONEY_3D": {
                "engine_type": "CLOCK_TIME_MONEY_3D",
                "display_name": "钟表经过时间指针夹角与人民币元角分引擎",
                "bundle_version": "3.0.0",
                "is_enabled": True,
                "reason": "full_16_engine_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "PROTRACTOR_SHADOW_3D": {
                "engine_type": "PROTRACTOR_SHADOW_3D",
                "display_name": "量角器余补角复合阴影面积与比例尺引擎",
                "bundle_version": "3.0.0",
                "is_enabled": True,
                "reason": "full_16_engine_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "PIE_PIGEONHOLE_3D": {
                "engine_type": "PIE_PIGEONHOLE_3D",
                "display_name": "扇形统计图鸽巢抽屉与周期质因数引擎",
                "bundle_version": "3.0.0",
                "is_enabled": True,
                "reason": "full_16_engine_curriculum_release",
                "updated_at": _utc_iso(),
            },
            "LIVE_GEN_3D": {
                "engine_type": "LIVE_GEN_3D",
                "display_name": "AI 实时生成 Three.js 3D 场景引擎",
                "bundle_version": "4.0.0",
                "is_enabled": True,
                "reason": "live_3d_realtime_release",
                "updated_at": _utc_iso(),
            },
        }
        self.engine_flag_audit_log: List[Dict[str, Any]] = []

        # 2. Shared Verified Canonical Bank (READ-ONLY from user homework scans!)
        self.canonical_items: Dict[str, Dict[str, Any]] = _build_default_canonical_bank(self.project_root)
        self._sha256_index: Dict[str, str] = {}
        self._stem_index: Dict[str, str] = {}
        self._rebuild_canonical_indices()

        # 3. Physically Isolated Short-Lived Scan Sessions, Telemetry & Temp Raw Crop Store
        self.scan_sessions: Dict[str, Dict[str, Any]] = {}
        self.temp_crop_store: Dict[str, Dict[str, Any]] = {}
        self.latest_client_seq: OrderedDict[str, int] = OrderedDict()
        self._text_parser_calls: int = 0
        self._route_counters: Dict[str, int] = {
            "BANK_HIT": 0,
            "LIVE_GEN_3D": 0,
            "EXACT_HIT": 0,
            "TEXT_SOLVED": 0,
            "VLM_SOLVED": 0,
            "NEED_CONFIRM": 0,
            "CONFIRMED_SOLVED": 0,
            "OUT_OF_SCOPE": 0,
            "VLM_NETWORK_ERROR": 0,
            "ENGINE_PAUSED": 0,
            "INVARIANT_FUSED": 0,
            "STALE_DISCARDED": 0,
        }

        # 4. Isolated Single-Problem Error Feedback Store (hydrated from `logs/popbook_feedback.jsonl`)
        self.feedback_records: List[Dict[str, Any]] = self.error_logger.load_persisted_feedback()

    @staticmethod
    def _looks_like_math_stem(text: Optional[str]) -> bool:
        s = (text or "").strip()
        if len(s) < 4:
            return False
        return bool(
            re.search(
                r"\d|角|三角形|四边形|多边形|正方|长方|平行四边|梯形|圆|边长|周长|面积|体积|对称|图形|几|多少|求|算|比|倍|分数|余数|平均|规律|可能|抽屉|方程|植树|鸡|兔",
                s,
            )
        )

    def _try_realtime_declarative_solve(
        self,
        *,
        session_id: str,
        client_id: str,
        client_seq_id: Optional[int],
        image_raw: Optional[str],
        img_bytes: bytes,
        stem_text: Optional[str],
        t0: float,
        route_label: str,
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        with self._lock:
            univ_flag = dict(self.engine_flags.get("UNIVERSAL_MATH_3D", {"is_enabled": True}))
        if not univ_flag.get("is_enabled", True):
            return None
        if not any(self.vlm_adapter.key_status().values()):
            return None

        decl_res = self.vlm_adapter.solve_realtime_declarative(
            image_base64_or_url=image_raw,
            stem_text=stem_text,
        )
        if decl_res is None:
            return None

        still_latest, latest_after = self._is_still_latest_seq(client_id, client_seq_id)
        if not still_latest:
            self._bump_route_counter("STALE_DISCARDED")
            return 200, {
                "status": "STALE_DISCARDED",
                "route_path": "STALE_DISCARDED",
                "discarded": True,
                "client_id": client_id,
                "client_seq_id": client_seq_id,
                "latest_client_seq_id": latest_after,
                "message": "识别期间收到更新的拍题请求，旧题结果已丢弃。",
                "solution": None,
            }

        eff_stem = decl_res.extracted_stem_text or stem_text
        if decl_res.problem_family == "OUT_OF_SCOPE":
            custom_r = (
                str(decl_res.params.get("custom_reason") or "").strip()
                if isinstance(decl_res.params, dict)
                else ""
            )
            oos_code = decl_res.out_of_scope_reason or "missing_condition_in_crop"
            ui_msg = _build_out_of_scope_ui_message(oos_code, custom_detail=custom_r or None)
            rel_fam = infer_related_topic_hint(eff_stem, default_hint="UNIVERSAL_MATH_3D")
            latency_ms = (time.perf_counter() - t0) * 1000.0
            self._store_isolated_session(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                route_path="OUT_OF_SCOPE",
                img_bytes=img_bytes,
                problem_family="OUT_OF_SCOPE",
                params={},
                confidence=decl_res.confidence,
                uncertain_field=None,
                matched_canonical_id=None,
                vlm_provider=decl_res.provider,
                input_tokens=decl_res.input_tokens,
                output_tokens=decl_res.output_tokens,
                latency_ms=latency_ms,
                stem_text=eff_stem,
            )
            self._bump_route_counter("OUT_OF_SCOPE")
            self.error_logger.log_event(
                level="WARN",
                source="solver_fuse",
                route_or_engine=rel_fam,
                code=oos_code,
                message=ui_msg,
                stem_preview=eff_stem,
                detail=f"realtime_declarative={oos_code}",
            )
            return 200, {
                "status": "FUSED_OUT_OF_SCOPE",
                "route_path": "OUT_OF_SCOPE",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "stem_text": eff_stem,
                "problem_family": "OUT_OF_SCOPE",
                "out_of_scope_reason": oos_code,
                "ui_message": ui_msg,
                "recommended_course": self._build_recommended_course(rel_fam, stem_hint=eff_stem),
                "solution": None,
                "telemetry": {
                    "vlm_called": True,
                    "vlm_provider": decl_res.provider,
                    "realtime_declarative_used": True,
                    "input_tokens": decl_res.input_tokens,
                    "output_tokens": decl_res.output_tokens,
                    "latency_ms": round(latency_ms, 2),
                },
            }

        try:
            fam_norm, norm_p = normalize_vlm_or_client_params(
                "UNIVERSAL_MATH_3D",
                decl_res.params,
                stem_text=eff_stem or "",
            )
            sol_decl = solve_by_family(fam_norm, norm_p)
            inv_decl = verify_scene_invariants(fam_norm, norm_p, sol_decl, stem_text="")
            if not inv_decl.get("passed"):
                return None
            _sync_declarative_solution_into_params(norm_p, sol_decl)
        except Exception:
            return None

        latency_ms = (time.perf_counter() - t0) * 1000.0
        title_str = str(norm_p.get("title") or sol_decl.get("title") or "").strip() or None
        self._store_isolated_session(
            session_id=session_id,
            client_id=client_id,
            client_seq_id=client_seq_id,
            route_path=route_label,
            img_bytes=img_bytes,
            problem_family="UNIVERSAL_MATH_3D",
            params=norm_p,
            confidence=decl_res.confidence,
            uncertain_field=None,
            matched_canonical_id=None,
            vlm_provider=decl_res.provider,
            input_tokens=decl_res.input_tokens,
            output_tokens=decl_res.output_tokens,
            latency_ms=latency_ms,
            stem_text=eff_stem,
            title=title_str,
        )
        norm_p_out = dict(norm_p)
        sol_decl_out = dict(sol_decl)
        decl_mm_spec = self._resolve_or_generate_multimodal_spec(
            stem_text=eff_stem or title_str,
            title=title_str,
            engine_type="UNIVERSAL_MATH_3D",
            solution=sol_decl_out,
            allow_live_ark=True,
        )
        norm_p_out["multimodalSpec"] = decl_mm_spec
        sol_decl_out["multimodalSpec"] = decl_mm_spec
        self._bump_route_counter(route_label)
        out_resp: Dict[str, Any] = {
            "status": "OK",
            "route_path": route_label,
            "session_id": session_id,
            "client_seq_id": client_seq_id,
            "matched_canonical_id": None,
            "matched_item_id": None,
            "stem_text": eff_stem,
            "problem_family": "UNIVERSAL_MATH_3D",
            "confidence": decl_res.confidence,
            "params": norm_p_out,
            "solution": sol_decl_out,
            "multimodal_spec": decl_mm_spec,
            "invariants": inv_decl,
            "telemetry": {
                "vlm_called": True,
                "vlm_provider": decl_res.provider,
                "realtime_declarative_used": True,
                "input_tokens": decl_res.input_tokens,
                "output_tokens": decl_res.output_tokens,
                "latency_ms": round(latency_ms, 2),
            },
        }
        if title_str:
            out_resp["title"] = title_str
        return 200, out_resp

    def _try_v31_photo_ocr_solve(
        self,
        *,
        session_id: str,
        client_id: str,
        client_seq_id: int,
        image_raw: str,
        img_bytes: bytes,
        stem_hint: Optional[str],
        t0: float,
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        """V3.1 拍照识图直通快车道：经统一 ModelGateway 转写自洽题干，绕开旧版 16 引擎规则熔断。"""
        opt_url = _optimize_b64_image_for_vlm(image_raw, max_dim=1280)
        vlm_model = os.environ.get("DASHSCOPE_VLM_MODEL", "qwen4-35b-a3b").strip() or "qwen4-35b-a3b"
        cleaned_hint = _clean_v31_scanned_stem(stem_hint or "")
        hint_section = (
            f"\n参考预览提示（可能残缺或有遮挡，请结合图片补全算式与数字）：{cleaned_hint}"
            if cleaned_hint
            else ""
        )
        prompt = (
            "你是小学数学拍照识题转写助手。请查看图片，严格输出单个 JSON 对象："
            '{"is_math": true/false, "title": "简短标题(<=16字)", "stem": "完整自洽题干", "reason": ""}。\n'
            "规则：\n"
            "1. 仅当图片完全不是数学题/作业/教材（如风景、自拍、空白墙面）且无数学题干提示时，"
            '设 "is_math": false, "reason": "non_math_image"。\n'
            "2. 只要是小学数学题（含看图列式、几何图形、统计图表、概念问答“是什么意思/说一说”、"
            '含多小问框），一律设 "is_math": true，绝不因配图或多小问拒识。\n'
            "3. 将图中印刷文字以及配图里的关键数量、分组、刻度、单位与标签完整转写为一段自洽的 stem；"
            "若框内有多个小问，聚焦主问题并完整保留条件。\n"
            "4. 忽略翻拍屏幕混入的任何“秒开3D”“3·秒开3D：”“点框讲题”等 UI 角标。\n"
            "5. 若提供了参考预览提示，请结合图片补全可能被截断或遮挡的算式与数字。"
            f"{hint_section}"
        )

        try:
            if callable(self.v31_photo_ocr_fn):
                resp = self.v31_photo_ocr_fn(
                    opt_url,
                    prompt,
                    model=vlm_model,
                    json_output=True,
                    timeout_sec=22.0,
                )
            else:
                try:
                    from server.model_gateway import ModelGateway
                except ImportError:
                    from model_gateway import ModelGateway  # type: ignore

                resp = ModelGateway().understand_image(
                    opt_url,
                    prompt,
                    model=vlm_model,
                    json_output=True,
                    timeout_sec=22.0,
                )
        except Exception as exc:
            self.error_logger.log_event(
                level="WARN",
                source="vlm",
                route_or_engine="V31_VISION_STEM",
                code="v31_photo_ocr_error",
                message="V3.1 拍照识图直通调用异常，交由下游处理",
                stem_preview=cleaned_hint or None,
                detail=_redact_secret_tokens(f"{type(exc).__name__}: {exc}"),
            )
            return None

        provider = "dashscope"
        model_used = vlm_model
        in_tok = 0
        out_tok = 0
        data: Optional[Dict[str, Any]] = None

        if isinstance(resp, dict):
            provider = str(resp.get("provider") or provider)
            model_used = str(resp.get("model") or model_used)
            in_tok = int(resp.get("input_tokens") or 0)
            out_tok = int(resp.get("output_tokens") or 0)
            if isinstance(resp.get("parsed_json"), dict):
                data = resp["parsed_json"]
            else:
                data = resp
        else:
            provider = str(getattr(resp, "provider", None) or provider)
            model_used = str(getattr(resp, "model", None) or model_used)
            usage = getattr(resp, "usage", None)
            if usage is not None:
                in_tok = int(getattr(usage, "prompt_tokens", 0) or 0)
                out_tok = int(getattr(usage, "completion_tokens", 0) or 0)
            parsed_json = getattr(resp, "parsed_json", None)
            if isinstance(parsed_json, dict):
                data = parsed_json
            else:
                raw_text = str(getattr(resp, "text", "") or "").strip()
                if raw_text:
                    try:
                        loaded = json.loads(raw_text)
                        if isinstance(loaded, dict):
                            data = loaded
                    except Exception:
                        m = re.search(r"\{[\s\S]*\}", raw_text)
                        if m:
                            try:
                                loaded = json.loads(m.group(0))
                                if isinstance(loaded, dict):
                                    data = loaded
                            except Exception:
                                data = None

        if not isinstance(data, dict):
            return None

        still_latest, latest_after = self._is_still_latest_seq(client_id, client_seq_id)
        if not still_latest:
            self._bump_route_counter("STALE_DISCARDED")
            return 200, {
                "status": "STALE_DISCARDED",
                "route_path": "STALE_DISCARDED",
                "discarded": True,
                "client_id": client_id,
                "client_seq_id": client_seq_id,
                "latest_client_seq_id": latest_after,
                "message": "识别期间收到更新的拍题请求，旧题结果已丢弃。",
                "solution": None,
            }

        raw_is_math = data.get("is_math", True)
        is_math = not (
            raw_is_math is False
            or (isinstance(raw_is_math, str) and raw_is_math.strip().lower() == "false")
        )
        if not is_math:
            oos_reason = "non_math_image"
            raw_reason = str(data.get("reason") or "").strip()
            custom_detail = raw_reason if (raw_reason and raw_reason != "non_math_image") else None
            ui_msg = _build_out_of_scope_ui_message(oos_reason, custom_detail=custom_detail)
            latency_ms = (time.perf_counter() - t0) * 1000.0
            self._store_isolated_session(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                route_path="OUT_OF_SCOPE",
                img_bytes=img_bytes,
                problem_family="OUT_OF_SCOPE",
                params={},
                confidence=0.95,
                uncertain_field=None,
                matched_canonical_id=None,
                vlm_provider=provider,
                input_tokens=in_tok,
                output_tokens=out_tok,
                latency_ms=latency_ms,
                stem_text=cleaned_hint or None,
            )
            self._bump_route_counter("OUT_OF_SCOPE")
            return 200, {
                "status": "FUSED_OUT_OF_SCOPE",
                "route_path": "OUT_OF_SCOPE",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "stem_text": cleaned_hint or None,
                "problem_family": "OUT_OF_SCOPE",
                "out_of_scope_reason": oos_reason,
                "ui_message": ui_msg,
                "recommended_course": self._build_recommended_course(
                    "UNIVERSAL_MATH_3D", stem_hint=cleaned_hint or None
                ),
                "solution": None,
                "telemetry": {
                    "vlm_called": True,
                    "vlm_provider": provider,
                    "vlm_model": model_used,
                    "v31_photo_ocr": True,
                    "input_tokens": in_tok,
                    "output_tokens": out_tok,
                    "latency_ms": round(latency_ms, 2),
                },
            }

        stem = _clean_v31_scanned_stem(str(data.get("stem") or ""))
        if not stem:
            stem = _clean_v31_scanned_stem(stem_hint or "")
        if not stem:
            return None

        bank_hit = self.question_bank.match_published_live3d(stem_text=stem)
        if bank_hit is not None:
            return self._build_bank_live3d_response(
                bank_match=bank_hit,
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                img_bytes=img_bytes,
                t0=t0,
                vision_model=model_used,
                vision_in_tokens=in_tok,
                vision_out_tokens=out_tok,
            )

        raw_title = _clean_v31_scanned_stem(str(data.get("title") or ""))
        title = (raw_title or stem)[:16]
        mm_spec: Dict[str, Any] = {
            "render_mode": "planar_25d",
            "subtype": "dynamic_scene",
            "title": title,
            "stem": stem,
            "answer": "",
            "formula_summary": "",
            "thinking_guide": {
                "step1_understand": stem,
                "step2_breakthrough": "",
                "step3_derivation": [],
                "step4_takeaway": "",
            },
            "quiz": {
                "prompt": "",
                "options": [],
                "correct_index": 0,
            },
            "payload": {},
        }
        latency_ms = (time.perf_counter() - t0) * 1000.0
        params_out: Dict[str, Any] = {
            "title": title,
            "stem": stem,
            "multimodalSpec": mm_spec,
        }
        self._store_isolated_session(
            session_id=session_id,
            client_id=client_id,
            client_seq_id=client_seq_id,
            route_path="V31_VISION_STEM",
            img_bytes=img_bytes,
            problem_family="UNIVERSAL_MATH_3D",
            params=params_out,
            confidence=0.96,
            uncertain_field=None,
            matched_canonical_id=None,
            vlm_provider=provider,
            input_tokens=in_tok,
            output_tokens=out_tok,
            latency_ms=latency_ms,
            stem_text=stem,
            title=title,
        )
        self._bump_route_counter("V31_VISION_STEM")
        return 200, {
            "status": "OK",
            "route_path": "V31_VISION_STEM",
            "session_id": session_id,
            "client_seq_id": client_seq_id,
            "matched_canonical_id": None,
            "matched_item_id": None,
            "title": title,
            "stem_text": stem,
            "problem_family": "UNIVERSAL_MATH_3D",
            "confidence": 0.96,
            "params": params_out,
            "solution": {"multimodalSpec": mm_spec},
            "multimodal_spec": mm_spec,
            "telemetry": {
                "vlm_called": True,
                "vlm_provider": provider,
                "vlm_model": model_used,
                "v31_photo_ocr": True,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "latency_ms": round(latency_ms, 2),
            },
        }

    def _try_single_shot_vision_solve(
        self,
        *,
        session_id: str,
        client_id: str,
        client_seq_id: int,
        image_raw: str,
        img_bytes: bytes,
        stem_hint: Optional[str],
        t0: float,
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        """
        Single-shot Vision-to-MultimodalLessonSpec fast path (Alibaba Bailian `qwen3.8-flash` /
        `qwen3-vl-plus`, `enable_thinking: False`, ZERO `volces.com`).
        Eliminates the legacy 2-pass serial VLM + Text-LLM bottleneck (~27s -> ~6-10s)!
        Falls back cleanly to `None` (Tier 2 VLM) whenever specialized 3D geometry parameters
        need interactive 3D slot extraction or if single-shot vision fails.
        """
        with self._lock:
            univ_flag = dict(self.engine_flags.get("UNIVERSAL_MATH_3D", {"is_enabled": True}))
        if not univ_flag.get("is_enabled", True):
            return None

        try:
            if callable(self.vision_single_shot_generator):
                spec, tel = self.vision_single_shot_generator(
                    image_raw,
                    stem_hint=stem_hint,
                )
            else:
                spec, tel = generate_multimodal_spec_from_image_via_llm(
                    image_raw,
                    stem_hint=stem_hint,
                    timeout=18.0,
                    max_tokens=1600,
                )
        except Exception:
            return None

        if not isinstance(tel, dict) or not tel.get("ok"):
            return None

        still_latest, latest_after = self._is_still_latest_seq(client_id, client_seq_id)
        if not still_latest:
            self._bump_route_counter("STALE_DISCARDED")
            return 200, {
                "status": "STALE_DISCARDED",
                "route_path": "STALE_DISCARDED",
                "discarded": True,
                "client_id": client_id,
                "client_seq_id": client_seq_id,
                "latest_client_seq_id": latest_after,
                "message": "识别期间收到更新的拍题请求，旧题结果已丢弃。",
                "solution": None,
            }

        status_tag = str(tel.get("status") or "SOLVED").strip().upper()
        transcribed_stem = str(tel.get("stem") or stem_hint or "").strip() or None
        in_tok = int(tel.get("input_tokens") or 0)
        out_tok = int(tel.get("output_tokens") or 0)
        v_provider = str(tel.get("provider") or "dashscope")
        v_model = str(tel.get("model") or "qwen3.8-flash")

        # 1) Safety fuse gates returned directly in 1 single vision call!
        if status_tag in ("NON_MATH", "MULTI_PROBLEM", "MISSING_CONDITION"):
            oos_code_map = {
                "NON_MATH": "non_math_image",
                "MULTI_PROBLEM": "multi_problem_detected",
                "MISSING_CONDITION": "missing_condition_in_crop",
            }
            oos_code = oos_code_map[status_tag]
            custom_detail = str(tel.get("reason") or "").strip() or None
            ui_msg = _build_out_of_scope_ui_message(oos_code, custom_detail=custom_detail)
            rel_fam = infer_related_topic_hint(transcribed_stem, default_hint="UNIVERSAL_MATH_3D")
            latency_ms = (time.perf_counter() - t0) * 1000.0
            self._store_isolated_session(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                route_path="OUT_OF_SCOPE",
                img_bytes=img_bytes,
                problem_family="OUT_OF_SCOPE",
                params={},
                confidence=0.95,
                uncertain_field=None,
                matched_canonical_id=None,
                vlm_provider=v_provider,
                input_tokens=in_tok,
                output_tokens=out_tok,
                latency_ms=latency_ms,
                stem_text=transcribed_stem,
            )
            self._bump_route_counter("OUT_OF_SCOPE")
            return 200, {
                "status": "FUSED_OUT_OF_SCOPE",
                "route_path": "OUT_OF_SCOPE",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "stem_text": transcribed_stem,
                "problem_family": "OUT_OF_SCOPE",
                "out_of_scope_reason": oos_code,
                "ui_message": ui_msg,
                "recommended_course": self._build_recommended_course(rel_fam, stem_hint=transcribed_stem),
                "solution": None,
                "telemetry": {
                    "vlm_called": True,
                    "vlm_provider": v_provider,
                    "vlm_model": v_model,
                    "single_shot_vision": True,
                    "input_tokens": in_tok,
                    "output_tokens": out_tok,
                    "latency_ms": round(latency_ms, 2),
                },
            }

        if not isinstance(spec, dict):
            return None

        eff_stem = str(spec.get("stem") or transcribed_stem or "").strip()
        eff_title = str(spec.get("title") or "动画分步讲题").strip()

        # 2) If single-shot vision flagged a dedicated interactive 3D geometry engine,
        #    try deterministic 0ms text parse first; if unparseable from stem alone, fall back to Tier 2 VLM!
        dedicated_fam = str(tel.get("dedicated_3d_family") or "").strip().upper()
        if dedicated_fam in ("GRID_FOLD_2D3D", "CUBE_NET_FOLD", "SOLID_SLICE", "CUBE_ROLL_STAMP", "LINEAR_MOTION"):
            if eff_stem:
                parsed_3d = parse_chinese_math_problem(eff_stem)
                if parsed_3d.problem_family == dedicated_fam and parsed_3d.params:
                    try:
                        fam_3d, norm_3d = normalize_vlm_or_client_params(
                            parsed_3d.problem_family, parsed_3d.params, stem_text=eff_stem
                        )
                        sol_3d = solve_by_family(fam_3d, norm_3d)
                        inv_3d = verify_scene_invariants(fam_3d, norm_3d, sol_3d, stem_text=eff_stem)
                        if inv_3d.get("passed"):
                            norm_3d_out = dict(norm_3d)
                            sol_3d_out = dict(sol_3d)
                            norm_3d_out["multimodalSpec"] = spec
                            sol_3d_out["multimodalSpec"] = spec
                            latency_ms = (time.perf_counter() - t0) * 1000.0
                            self._store_isolated_session(
                                session_id=session_id,
                                client_id=client_id,
                                client_seq_id=client_seq_id,
                                route_path="VLM_SOLVED",
                                img_bytes=img_bytes,
                                problem_family=fam_3d,
                                params=norm_3d_out,
                                confidence=0.95,
                                uncertain_field=None,
                                matched_canonical_id=None,
                                vlm_provider=v_provider,
                                input_tokens=in_tok,
                                output_tokens=out_tok,
                                latency_ms=latency_ms,
                                stem_text=eff_stem,
                                title=eff_title,
                            )
                            self._bump_route_counter("VLM_SOLVED")
                            return 200, {
                                "status": "OK",
                                "route_path": "VLM_SOLVED",
                                "session_id": session_id,
                                "client_seq_id": client_seq_id,
                                "matched_canonical_id": None,
                                "matched_item_id": None,
                                "title": eff_title,
                                "stem_text": eff_stem,
                                "problem_family": fam_3d,
                                "confidence": 0.95,
                                "params": norm_3d_out,
                                "solution": sol_3d_out,
                                "multimodal_spec": spec,
                                "invariants": inv_3d,
                                "telemetry": {
                                    "vlm_called": True,
                                    "vlm_provider": v_provider,
                                    "vlm_model": v_model,
                                    "single_shot_vision": True,
                                    "input_tokens": in_tok,
                                    "output_tokens": out_tok,
                                    "latency_ms": round(latency_ms, 2),
                                },
                            }
                    except Exception:
                        pass
            return None

        # 3) Upgrade cleanly to verified textbook bank ONLY if bank item does NOT downgrade an animated stage to plain whiteboard
        if eff_stem:
            try:
                bank_match = self.question_bank.match_published_live3d(stem_text=eff_stem)
                if bank_match is not None and float(bank_match.get("match_score") or 0.0) >= 0.88:
                    b_item = bank_match.get("item") if isinstance(bank_match.get("item"), dict) else {}
                    b_sc = b_item.get("scene_spec") if isinstance(b_item.get("scene_spec"), dict) else {}
                    b_mm = b_sc.get("multimodalSpec") if isinstance(b_sc.get("multimodalSpec"), dict) else {}
                    b_mode = str(b_mm.get("render_mode") or "")
                    # Never downgrade fresh animated `planar_25d` / `spatial_3d` / `story_cinema` back to legacy `whiteboard_tutor`!
                    would_downgrade = (
                        spec.get("render_mode") in ("planar_25d", "spatial_3d", "story_cinema")
                        and b_mode == "whiteboard_tutor"
                    )
                    if not would_downgrade:
                        return self._build_bank_live3d_response(
                            bank_match=bank_match,
                            session_id=session_id,
                            client_id=client_id,
                            client_seq_id=client_seq_id,
                            img_bytes=img_bytes,
                            t0=t0,
                            vision_model=v_model,
                            vision_in_tokens=in_tok,
                            vision_out_tokens=out_tok,
                        )
            except Exception:
                pass

        # 4) Return complete animated lesson directly from single-shot vision (1 LLM call total!)
        tg = spec.get("thinking_guide") if isinstance(spec.get("thinking_guide"), dict) else {}
        deriv_lines = tg.get("step3_derivation") if isinstance(tg.get("step3_derivation"), list) else []
        answer_str = str(spec.get("answer") or "").strip()
        formula_str = str(spec.get("formula_summary") or answer_str).strip()
        full_ans = str(tg.get("step4_takeaway") or answer_str).strip()

        step_snaps = [
            {"id": "step_1", "title": "① 读懂题意", "formula": formula_str, "text": str(tg.get("step1_understand") or eff_stem)},
            {"id": "step_2", "title": "② 破题思路", "formula": formula_str, "text": str(tg.get("step2_breakthrough") or "")},
            {"id": "step_3", "title": "③ 分步推演", "formula": formula_str, "text": "；".join(str(x) for x in deriv_lines[:3]) or formula_str},
            {"id": "step_4", "title": "④ 避坑总结", "formula": answer_str, "text": full_ans},
        ]
        params_out: Dict[str, Any] = {
            "archetype": "custom_declarative",
            "title": eff_title,
            "stemText": eff_stem,
            "summaryText": answer_str,
            "fullAnswerText": full_ans,
            "equationLines": [str(x) for x in deriv_lines[:4]] or ([formula_str] if formula_str else []),
            "stepSnapshots": step_snaps,
            "multimodalSpec": spec,
        }
        solution_out: Dict[str, Any] = {
            "family": "UNIVERSAL_MATH_3D",
            "archetype": "custom_declarative",
            "isValid": True,
            "verified": True,
            "title": eff_title,
            "summaryText": answer_str,
            "fullAnswerText": full_ans,
            "equationLines": params_out["equationLines"],
            "stepSnapshots": step_snaps,
            "multimodalSpec": spec,
        }
        latency_ms = (time.perf_counter() - t0) * 1000.0
        self._store_isolated_session(
            session_id=session_id,
            client_id=client_id,
            client_seq_id=client_seq_id,
            route_path="VLM_SOLVED",
            img_bytes=img_bytes,
            problem_family="UNIVERSAL_MATH_3D",
            params=params_out,
            confidence=0.95,
            uncertain_field=None,
            matched_canonical_id=None,
            vlm_provider=v_provider,
            input_tokens=in_tok,
            output_tokens=out_tok,
            latency_ms=latency_ms,
            stem_text=eff_stem,
            title=eff_title,
        )
        self._bump_route_counter("VLM_SOLVED")
        return 200, {
            "status": "OK",
            "route_path": "VLM_SOLVED",
            "session_id": session_id,
            "client_seq_id": client_seq_id,
            "matched_canonical_id": None,
            "matched_item_id": None,
            "title": eff_title,
            "stem_text": eff_stem,
            "problem_family": "UNIVERSAL_MATH_3D",
            "confidence": 0.95,
            "params": params_out,
            "solution": solution_out,
            "multimodal_spec": spec,
            "invariants": {"passed": True, "violations": [], "checked_invariants": ["multimodal_spec_schema_normalized"]},
            "telemetry": {
                "vlm_called": True,
                "vlm_provider": v_provider,
                "vlm_model": v_model,
                "single_shot_vision": True,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "latency_ms": round(latency_ms, 2),
            },
        }

    def _on_tts_provider_degraded(
        self, code: str, voice_or_provider: str, spoken_preview: str, detail: str
    ) -> None:
        self.error_logger.log_event(
            level="WARN",
            source="tts",
            route_or_engine=voice_or_provider or "tts_service",
            code=code,
            message="TTS 主通道异常并触发自动回退降级",
            stem_preview=spoken_preview,
            detail=detail,
        )

    def _bump_route_counter(self, route_path: str) -> None:
        with self._lock:
            self._route_counters[route_path] = self._route_counters.get(route_path, 0) + 1

    def _rebuild_canonical_indices(self) -> None:
        self._sha256_index.clear()
        self._stem_index.clear()
        for cid, item in self.canonical_items.items():
            if item.get("status") != "PUBLISHED":
                continue
            for h in item.get("sha256_fingerprints", []):
                self._sha256_index[h] = cid
            if item.get("normalized_stem"):
                self._stem_index[item["normalized_stem"]] = cid

    def register_canonical_fingerprint(
        self,
        canonical_id: str,
        image_bytes: Optional[bytes] = None,
        pixels_8x9: Optional[List[List[float]]] = None,
    ) -> None:
        with self._lock:
            if canonical_id not in self.canonical_items:
                raise KeyError(f"Unknown canonical_id: {canonical_id}")
            item = self.canonical_items[canonical_id]
            if image_bytes:
                digest = compute_sha256_hex(image_bytes)
                if digest not in item["sha256_fingerprints"]:
                    item["sha256_fingerprints"].append(digest)
                self._sha256_index[digest] = canonical_id
                rgb_arr = _decode_any_image_rgb_array(image_bytes)
                if rgb_arr is not None:
                    anchors: Dict[str, int] = {}
                    for aname, crect in CANONICAL_CROP_ANCHORS.items():
                        anchors[aname] = compute_dhash_64_from_grid(_rgb_array_to_grid_8x9(rgb_arr, crect))
                    item["phash_64_anchors"] = anchors
                    item["phash_64"] = anchors["full"]
            if pixels_8x9 is not None:
                h64 = compute_dhash_64_from_grid(pixels_8x9)
                item["phash_64"] = h64
                item.setdefault("phash_64_anchors", {})["custom"] = h64

    def _build_recommended_course(
        self,
        topic_hint: Optional[str],
        stem_hint: Optional[str] = None,
    ) -> Dict[str, Any]:
        combined_hint = f"{stem_hint or ''} {topic_hint or ''}".strip()
        matched_cid: Optional[str] = None
        if stem_hint:
            for pat, cand_cid in KEYWORD_TO_RECOMMENDED_COURSE_RULES:
                if re.search(pat, stem_hint, flags=re.IGNORECASE):
                    matched_cid = cand_cid
                    break
        if matched_cid is None:
            effective_hint = topic_hint if topic_hint in FAMILY_TO_RECOMMENDED_COURSE_ID else None
            if effective_hint is None or effective_hint == "GRID_FOLD_2D3D":
                effective_hint = infer_related_topic_hint(
                    combined_hint,
                    default_hint=effective_hint or "GRID_FOLD_2D3D",
                )
            matched_cid = FAMILY_TO_RECOMMENDED_COURSE_ID.get(effective_hint or "", "bsdb_3b_p22_fold_cut")

        item = (
            self.canonical_items.get(matched_cid)
            or RECOMMENDED_COURSE_CATALOG.get(matched_cid)
            or self.canonical_items.get("bsdb_3b_p22_fold_cut")
            or next(iter(self.canonical_items.values()))
        )
        return {
            "canonical_item_id": item["id"],
            "entry_label": "相关知识课",
            "title": item["title"],
            "badge": item["badge"],
            "engine_type": item["engine_type"],
            "textbook_meta": item["textbook_meta"],
            "keep_return_to_scan_entry": True,
        }

    # ------------------------------------------------------------------------
    # Health, Teaching-Ops Stats & Admin Engine Flags
    # ------------------------------------------------------------------------

    def get_health(self) -> Dict[str, Any]:
        with self._lock:
            indexed_slices = [cid for cid, it in self.canonical_items.items() if it.get("has_indexed_slice")]
            return {
                "status": "ok",
                "service": "popbook-cloud-gateway",
                "version": "3.1.16",
                "pipeline": os.environ.get("BIVVIA_PIPELINE", "v1"),
                "timestamp": _utc_iso(),
                "canonical_bank_count": len(self.canonical_items),
                "question_bank": self.question_bank.get_bank_summary(),
                "indexed_slices_count": len(indexed_slices),
                "active_scan_sessions_count": len(self.scan_sessions),
                "temp_crop_objects_count": len(self.temp_crop_store),
                "feedback_count": len(self.feedback_records),
                "vlm_keys": self.vlm_adapter.key_status(),
                "tts_cache": self.tts_service.stats(),
                "doc_rectifier": self.doc_rectifier.get_status() if self.doc_rectifier is not None else {"available": False},
                "uvdoc_flattener": self.uvdoc_flattener.get_status() if self.uvdoc_flattener is not None else {"available": False},
                "engines_enabled": {k: v["is_enabled"] for k, v in self.engine_flags.items()},
            }

    def get_stats(self) -> Dict[str, Any]:
        """Teaching-ops & SRE telemetry snapshot (`GET /api/v1/stats`)."""
        with self._lock:
            indexed_ids = sorted(
                cid for cid, it in self.canonical_items.items() if it.get("has_indexed_slice")
            )
            vlm_snap = self.vlm_adapter.telemetry.snapshot()
            vlm_snap["text_parser_calls"] = self._text_parser_calls
            vlm_snap["keys_configured"] = self.vlm_adapter.key_status()

            by_issue: Dict[str, int] = {}
            for rec in self.feedback_records:
                itype = str(rec.get("issue_type", "unknown"))
                by_issue[itype] = by_issue.get(itype, 0) + 1

            total_processed = sum(self._route_counters.values())
            return {
                "status": "ok",
                "timestamp": _utc_iso(),
                "indexed_slices_count": len(indexed_ids),
                "indexed_slice_ids": indexed_ids,
                "canonical_bank_count": len(self.canonical_items),
                "question_bank": self.question_bank.get_bank_summary(),
                "engine_flags": {k: dict(v) for k, v in self.engine_flags.items()},
                "engines_enabled": {k: v["is_enabled"] for k, v in self.engine_flags.items()},
                "vlm_telemetry": vlm_snap,
                "scan_sessions": {
                    "active_count": len(self.scan_sessions),
                    "total_processed_count": total_processed,
                    "temp_crop_objects_count": len(self.temp_crop_store),
                    "by_route_path": dict(self._route_counters),
                },
                "feedback_summary": {
                    "total_count": len(self.feedback_records),
                    "by_issue_type": by_issue,
                },
                "tts_cache": self.tts_service.stats(),
            }

    def get_engine_flags(self) -> Dict[str, Any]:
        with self._lock:
            return {
                "status": "ok",
                "engines": {k: dict(v) for k, v in self.engine_flags.items()},
                "audit_log_count": len(self.engine_flag_audit_log),
            }

    def update_engine_flags(self, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        updates = payload.get("updates")
        if updates is None:
            updates = [payload]

        applied: List[Dict[str, Any]] = []
        with self._lock:
            for upd in updates:
                etype = upd.get("engine_type")
                if etype not in self.engine_flags:
                    return 400, {
                        "status": "ERROR",
                        "error": f"Unknown engine_type: {etype!r}. Valid: {list(SUPPORTED_FAMILIES)}",
                    }
                entry = self.engine_flags[etype]
                prev_state = dict(entry)
                if "is_enabled" in upd:
                    entry["is_enabled"] = bool(upd["is_enabled"])
                if "bundle_version" in upd and upd["bundle_version"]:
                    entry["bundle_version"] = str(upd["bundle_version"])
                if "reason" in upd and upd["reason"] is not None:
                    entry["reason"] = str(upd["reason"])
                entry["updated_at"] = _utc_iso()

                audit_item = {
                    "engine_type": etype,
                    "previous": prev_state,
                    "current": dict(entry),
                    "operator": str(upd.get("operator", "admin")),
                    "timestamp": entry["updated_at"],
                }
                self.engine_flag_audit_log.append(audit_item)
                applied.append(dict(entry))

            return 200, {
                "status": "ok",
                "updated": applied,
                "engines": {k: dict(v) for k, v in self.engine_flags.items()},
            }

    # ------------------------------------------------------------------------
    # Scope Validation & Tier-1 Fingerprint + Multi-Crop dHash Lookup
    # ------------------------------------------------------------------------

    @staticmethod
    def _validate_scope_rules(
        problem_family: str,
        params: Dict[str, Any],
        stem_hint: Optional[str],
        vlm_reason: Optional[str],
        related_hint: Optional[str],
    ) -> Optional[Tuple[str, str]]:
        """
        Deterministic server-side scope gate ensuring 0% false answer rate on out-of-scope homework!
        Returns `(reason_code, related_family)` if out-of-scope, else `None`.
        """
        text = (stem_hint or "").strip()
        for pattern, reason, hint_family in OUT_OF_SCOPE_PATTERNS:
            if re.search(pattern, text, flags=re.IGNORECASE):
                fallback_fam = (
                    infer_related_topic_hint(text, default_hint=hint_family)
                    if reason == "multiple_problems_in_single_crop"
                    else hint_family
                )
                return (reason, related_hint or fallback_fam)

        if problem_family == "OUT_OF_SCOPE" or problem_family not in SUPPORTED_FAMILIES:
            resolved_related = (
                related_hint
                if (related_hint in SUPPORTED_FAMILIES and related_hint != "GRID_FOLD_2D3D")
                else infer_related_topic_hint(f"{related_hint or ''} {text}".strip(), default_hint=related_hint or "GRID_FOLD_2D3D")
            )
            return (vlm_reason or "problem_family_out_of_v1_scope", resolved_related)

        if problem_family == "GRID_FOLD_2D3D":
            orientation = params.get("foldOrientation") or params.get("fold_orientation", "vertical")
            fold_count = int(params.get("foldCount", params.get("fold_count", 1)))
            if orientation not in ("vertical", "horizontal"):
                return ("diagonal_or_non_axis_fold_unsupported", "GRID_FOLD_2D3D")
            if fold_count > 1 or bool(params.get("isMultiFold")):
                return ("multi_step_fold_unsupported", "GRID_FOLD_2D3D")

        elif problem_family == "LINEAR_MOTION":
            mode = params.get("mode")
            delay = float(params.get("delayStartMin", params.get("delay_start_min", 0.0)))
            if mode not in ("meet", "pursuit"):
                return ("motion_mode_out_of_v1_scope", "LINEAR_MOTION")
            if delay != 0.0 or bool(params.get("hasSpeedChange")) or bool(params.get("hasTurnback")):
                return ("delayed_or_piecewise_motion_unsupported", "LINEAR_MOTION")

        elif problem_family == "SOLID_SLICE":
            if params.get("solid") not in ("cylinder", "cube"):
                return ("unsupported_solid_type", "SOLID_SLICE")

        elif problem_family == "CUBE_ROLL_STAMP":
            steps = params.get("steps")
            step_count = params.get("stepCount", params.get("step_count"))
            if isinstance(steps, list) and (len(steps) == 0 or len(steps) > 40):
                return ("cube_roll_step_count_out_of_bounds", "CUBE_ROLL_STAMP")
            if steps is None and step_count is not None and (int(step_count) <= 0 or int(step_count) > 40):
                return ("cube_roll_step_count_out_of_bounds", "CUBE_ROLL_STAMP")

        return None

    def _match_canonical_exact_or_phash(
        self,
        img_bytes: bytes,
        pixels_8x9: Optional[List[List[float]]],
        stem_hint: Optional[str],
    ) -> Optional[Tuple[Dict[str, Any], str]]:
        # 1. Fast O(1) SHA-256 exact image byte hit
        if img_bytes:
            digest = compute_sha256_hex(img_bytes)
            with self._lock:
                cid = self._sha256_index.get(digest)
                if cid and cid in self.canonical_items:
                    return self.canonical_items[cid], "SHA256_IMAGE_EXACT"

        # 2. Decode JPEG/PNG/BMP bytes into 8x9 luminance grid when client uploads Canvas JPEG
        effective_grid = pixels_8x9
        if effective_grid is None and img_bytes:
            effective_grid = extract_image_pixels_8x9(img_bytes)

        # 3. Perceptual 64-bit dHash hit across full & crop anchors:
        # When real VLM keys are configured, strictly limit pHash Tier-1 hits to ultra-exact `best_dist <= 2`
        # so brand-new white-background textbook photos NEVER false-collide with `bsdb_2a_p72_sym_fold`!
        if effective_grid is not None:
            has_real_vlm = any(self.vlm_adapter.key_status().values())
            max_allowed_dist = 2 if has_real_vlm else PHASH_HAMMING_THRESHOLD
            query_phash = compute_dhash_64_from_grid(effective_grid)
            with self._lock:
                best_item: Optional[Dict[str, Any]] = None
                best_dist = max_allowed_dist + 1
                for item in self.canonical_items.values():
                    if item.get("status") != "PUBLISHED":
                        continue
                    anchors = item.get("phash_64_anchors") or {"full": int(item["phash_64"])}
                    item_min_dist = min(
                        hamming_distance_64(query_phash, int(anchor_val))
                        for anchor_val in anchors.values()
                    )
                    if item_min_dist <= max_allowed_dist and item_min_dist < best_dist:
                        best_dist = item_min_dist
                        best_item = item
                if best_item is not None:
                    return best_item, f"PHASH_HAMMING_{best_dist}"

        # 4. Normalized canonical stem exact match
        if stem_hint:
            norm = _normalize_stem(stem_hint)
            with self._lock:
                cid = self._stem_index.get(norm)
                if cid and cid in self.canonical_items:
                    return self.canonical_items[cid], "NORMALIZED_STEM_EXACT"

        return None

    # ------------------------------------------------------------------------
    # Stale Request Guard (`client_seq_id`) & Isolated Session Helpers
    # ------------------------------------------------------------------------

    def _check_and_advance_seq(self, client_id: str, client_seq_id: int) -> Tuple[bool, int]:
        """Returns `(is_fresh, latest_seq_id)` with bounded LRU eviction (`MAX_CLIENT_SEQ_TRACKED`)."""
        with self._lock:
            prev = self.latest_client_seq.get(client_id, -1)
            if client_seq_id < prev:
                if client_id in self.latest_client_seq:
                    self.latest_client_seq.move_to_end(client_id)
                return False, prev
            self.latest_client_seq[client_id] = client_seq_id
            self.latest_client_seq.move_to_end(client_id)
            max_tracked = max(1, int(self.MAX_CLIENT_SEQ_TRACKED))
            while len(self.latest_client_seq) > max_tracked:
                self.latest_client_seq.popitem(last=False)
            return True, client_seq_id

    def _is_still_latest_seq(self, client_id: str, client_seq_id: int) -> Tuple[bool, int]:
        with self._lock:
            curr = self.latest_client_seq.get(client_id, client_seq_id)
            return client_seq_id >= curr, curr

    def _store_isolated_session(
        self,
        *,
        session_id: str,
        client_id: str,
        client_seq_id: int,
        route_path: str,
        img_bytes: bytes,
        problem_family: Optional[str],
        params: Optional[Dict[str, Any]],
        confidence: float,
        uncertain_field: Optional[Dict[str, Any]],
        matched_canonical_id: Optional[str],
        vlm_provider: Optional[str],
        input_tokens: int,
        output_tokens: int,
        latency_ms: float,
        stem_text: Optional[str] = None,
        title: Optional[str] = None,
        now_ts: Optional[float] = None,
    ) -> str:
        created = time.time() if now_ts is None else float(now_ts)
        expires = created + self.session_ttl_sec
        temp_key = f"tmp_homework_scans/{session_id}.crop"

        with self._lock:
            if img_bytes:
                self.temp_crop_store[temp_key] = {
                    "object_key": temp_key,
                    "byte_size": len(img_bytes),
                    "sha256": compute_sha256_hex(img_bytes),
                    "isolated_from_shared_bank": True,
                    "created_at_ts": created,
                    "expires_at_ts": expires,
                }
            self.scan_sessions[session_id] = {
                "session_id": session_id,
                "client_id": client_id,
                "client_seq_id": client_seq_id,
                "temp_crop_object_key": temp_key if img_bytes else None,
                "matched_canonical_id": matched_canonical_id,
                "matched_item_id": matched_canonical_id,
                "route_path": route_path,
                "problem_family": problem_family,
                "title": title,
                "stem_text": stem_text,
                "params": dict(params) if isinstance(params, dict) else {},
                "confidence": confidence,
                "uncertain_field": uncertain_field,
                "vlm_provider": vlm_provider,
                "input_tokens": input_tokens,
                "output_tokens": output_tokens,
                "submit_to_first_frame_ms": round(latency_ms, 2),
                "created_at_ts": created,
                "expires_at_ts": expires,
                "created_at": _utc_iso(created),
                "expires_at": _utc_iso(expires),
            }
        return temp_key

    # ------------------------------------------------------------------------
    # Helper: Format Prebuilt Published `LIVE_GEN_3D` Question Bank Hit
    # ------------------------------------------------------------------------

    def _can_call_live_solver_llm(self) -> bool:
        """
        Production gate for real-time multimodal math solving:
        - PERMANENT HARD BAN: NEVER calls Volcengine Ark (`volces.com` / `ARK_API_KEY`) for solving!
        - Returns True ONLY when a non-Volcengine OpenAI-compatible solver is configured
          (`POPBOOK_SOLVER_API_KEY` + non-`volces.com` `POPBOOK_SOLVER_BASE_URL`, or
          `DASHSCOPE_API_KEY` / `DEEPSEEK_API_KEY` / `OPENAI_API_KEY`) and neither
          `live_3d_generator` nor `vlm_adapter` has unit-test mock transports / overrides attached.
        - Automatically skips live external HTTP during `unittest` runs unless
          `POPBOOK_ALLOW_LIVE_SOLVER_IN_TESTS=1` is set.
        """
        if (
            "unittest" in sys.modules
            and os.environ.get("POPBOOK_ALLOW_LIVE_SOLVER_IN_TESTS") != "1"
        ):
            return False
        cfg = resolve_non_volcengine_solver_config()
        if cfg is None or is_forbidden_volcengine_endpoint(cfg.get("base_url")):
            return False
        live_gen = self.live_3d_generator
        vlm_adp = self.vlm_adapter
        if getattr(live_gen, "_chunk_stream_transport", None) is not None:
            return False
        if getattr(live_gen, "_stream_transport", None) != getattr(live_gen, "_default_sse_post", None):
            return False
        if type(live_gen).generate_live_3d is not Live3DSceneGenerator.generate_live_3d:
            return False
        if getattr(vlm_adp, "_uses_custom_transport", False):
            return False
        if getattr(vlm_adp, "_http_transport", None) != getattr(vlm_adp, "_default_urllib_post", None):
            return False
        if type(vlm_adp).extract_conditions is not DualVLMAdapter.extract_conditions:
            return False
        return True

    def _can_call_live_ark(self) -> bool:
        """
        Deprecated compatibility wrapper: Volcengine Ark solving is permanently forbidden.
        Delegates strictly to `_can_call_live_solver_llm()` (non-Volcengine solvers only).
        """
        return self._can_call_live_solver_llm()

    def _is_live_3d_blocked_by_volcengine_policy(self) -> bool:
        """
        Returns True when `self.live_3d_generator` would make a REAL network call to forbidden
        Volcengine Ark (`volces.com`) during problem solving. Injected unit-test mock transports
        and subclasses are unaffected because they never hit external Volcengine servers.
        """
        live_gen = self.live_3d_generator
        if live_gen is None:
            return False
        if type(live_gen).generate_live_3d is not Live3DSceneGenerator.generate_live_3d:
            return False
        if getattr(live_gen, "_chunk_stream_transport", None) is not None:
            return False
        if getattr(live_gen, "_stream_transport", None) != getattr(live_gen, "_default_sse_post", None):
            return False
        endpoint = str(getattr(live_gen, "GEMINI_ENDPOINT", "") or "")
        return is_forbidden_volcengine_endpoint(endpoint)

    @staticmethod
    def _sync_ark_multimodal_truth_into_solution(
        solution: Optional[Dict[str, Any]],
        mm_spec: Dict[str, Any],
    ) -> None:
        """
        When live Ark generates a verified 4-step `MultimodalLessonSpec` for a wild (non-bank)
        problem, sync its verified `answer` and `step3_derivation` back into `solution` so
        legacy heuristic parsers (e.g. mis-parsing two-step shopping problems) are fully corrected.
        """
        if not isinstance(solution, dict) or bool(solution.get("bankHit")):
            return
        tg = mm_spec.get("thinking_guide") if isinstance(mm_spec.get("thinking_guide"), dict) else {}
        deriv = [str(x).strip() for x in (tg.get("step3_derivation") or []) if str(x).strip()]
        ans = str(mm_spec.get("answer") or "").strip()
        if ans and not has_any_placeholder(ans):
            solution["summaryText"] = ans
        if deriv and not has_any_placeholder(deriv):
            solution["equationLines"] = deriv
        full_parts = [
            str(tg.get("step1_understand") or "").strip(),
            str(tg.get("step2_breakthrough") or "").strip(),
            "；".join(deriv),
            str(tg.get("step4_takeaway") or "").strip(),
        ]
        full_joined = " ".join(p for p in full_parts if p).strip()
        if full_joined and not has_any_placeholder(full_joined):
            solution["fullAnswerText"] = full_joined

    def _resolve_or_generate_multimodal_spec(
        self,
        *,
        stem_text: str,
        title: str = "",
        engine_type: Optional[str] = None,
        existing_spec: Optional[Any] = None,
        item: Optional[Dict[str, Any]] = None,
        solution: Optional[Dict[str, Any]] = None,
        allow_live_ark: bool = False,
    ) -> Dict[str, Any]:
        """
        Resolves the 4-step heuristic `MultimodalLessonSpec` for any bank-hit or wild live problem:
        1) Reuses precompiled non-placeholder `existing_spec` (0 ms, 0 network calls);
        2) On wild live problems when `allow_live_ark=True` and either `multimodal_ark_generator`
           is injected or `_can_call_live_ark()` is True, calls the configured non-Volcengine solver model
           WITHOUT feeding untrusted heuristic answers (only passes `known_answer`/`known_equations`
           when `solution.get("bankHit") is True`), and syncs Ark's verified truth back into `solution`;
        3) Gracefully falls back to instant local synthesis via `compile_item_to_multimodal_spec`.
        """
        if (
            isinstance(existing_spec, dict)
            and isinstance(existing_spec.get("thinking_guide"), dict)
            and not has_any_placeholder(existing_spec)
        ):
            try:
                return validate_and_normalize_multimodal_spec(existing_spec)
            except Exception:
                pass

        clean_stem = (stem_text or title or "").strip()
        if allow_live_ark and clean_stem:
            sol_dict = solution if isinstance(solution, dict) else {}
            is_verified_truth = bool(sol_dict.get("bankHit") or sol_dict.get("exactDeterministicTruth"))
            # NEVER poison solver LLM with unverified heuristic parser answers on wild new problems!
            known_ans = (
                (str(sol_dict.get("summaryText") or "").strip() or None)
                if is_verified_truth
                else None
            )
            known_eqs = (
                sol_dict.get("equationLines")
                if (is_verified_truth and isinstance(sol_dict.get("equationLines"), list))
                else None
            )
            if callable(self.multimodal_ark_generator):
                try:
                    spec_gen, _tel = self.multimodal_ark_generator(
                        clean_stem,
                        title=title,
                        known_answer=known_ans,
                        known_equations=known_eqs,
                    )
                    if isinstance(spec_gen, dict) and not has_any_placeholder(spec_gen):
                        spec_norm = validate_and_normalize_multimodal_spec(spec_gen)
                        spec_norm.setdefault("meta", {})["compiler_tier"] = "llm_ark"
                        self._sync_ark_multimodal_truth_into_solution(solution, spec_norm)
                        return spec_norm
                except Exception:
                    pass
            elif self._can_call_live_solver_llm():
                solver_cfg = resolve_non_volcengine_solver_config()
                if solver_cfg is not None and not is_forbidden_volcengine_endpoint(solver_cfg.get("base_url")):
                    try:
                        spec_gen, _tel = generate_multimodal_spec_via_llm(
                            clean_stem,
                            title=title,
                            known_answer=known_ans,
                            known_equations=known_eqs,
                            api_key=solver_cfg["api_key"],
                            model=solver_cfg["model"],
                            endpoint=solver_cfg["base_url"],
                            timeout=18.0,
                        )
                        if isinstance(spec_gen, dict) and not spec_gen.get("meta", {}).get("has_placeholder"):
                            spec_gen.setdefault("meta", {})["compiler_tier"] = "llm_solver"
                            self._sync_ark_multimodal_truth_into_solution(solution, spec_gen)
                            return spec_gen
                    except Exception:
                        pass

        synth_item: Dict[str, Any] = dict(item) if isinstance(item, dict) else {}
        synth_item.setdefault("normalized_stem", clean_stem)
        synth_item.setdefault("title", title or clean_stem[:18])
        if engine_type:
            synth_item.setdefault("engine_type", engine_type)
        return compile_item_to_multimodal_spec(synth_item, solution=solution)

    def _build_bank_live3d_response(
        self,
        *,
        bank_match: Dict[str, Any],
        session_id: str,
        client_id: str,
        client_seq_id: int,
        img_bytes: bytes,
        t0: float,
        vision_model: Optional[str] = None,
        vision_in_tokens: int = 0,
        vision_out_tokens: int = 0,
    ) -> Tuple[int, Dict[str, Any]]:
        item = bank_match["item"]
        hit_method = str(bank_match.get("hit_method") or "BANK_LIVE3D_MATCH")
        match_score = float(bank_match.get("match_score") or 1.0)

        raw_params = item.get("problem_params")
        params: Dict[str, Any] = dict(raw_params) if isinstance(raw_params, dict) else {}
        raw_truth = item.get("solved_truth")
        truth: Dict[str, Any] = dict(raw_truth) if isinstance(raw_truth, dict) else {}
        raw_spec = item.get("scene_spec")
        spec: Dict[str, Any] = dict(raw_spec) if isinstance(raw_spec, dict) else {}

        if "sceneCode" not in params and isinstance(spec.get("sceneCode"), str):
            params["sceneCode"] = spec["sceneCode"]
        if "steps" not in params and isinstance(spec.get("steps"), list):
            params["steps"] = spec["steps"]

        cid = str(item.get("id") or "")
        title = str(item.get("title") or params.get("title") or "教材精做 3D 讲题").strip()
        stem_text = str(item.get("normalized_stem") or params.get("stemText") or title).strip()
        params.setdefault("title", title)
        params.setdefault("stemText", stem_text)

        summary_text = str(truth.get("summaryText") or params.get("summaryText") or title).strip()
        full_answer = str(truth.get("fullAnswerText") or params.get("fullAnswerText") or summary_text).strip()
        eq_lines = truth.get("equationLines") or params.get("equationLines") or []
        solution: Dict[str, Any] = {
            "family": "LIVE_GEN_3D",
            "title": title,
            "summaryText": summary_text,
            "fullAnswerText": full_answer,
            "equationLines": eq_lines if isinstance(eq_lines, list) else [],
            "steps": params.get("steps") or [],
            "sceneCode": params.get("sceneCode") or "",
            "verified": True,
            "bankHit": True,
        }
        mm_spec = self._resolve_or_generate_multimodal_spec(
            stem_text=stem_text,
            title=title,
            engine_type=str(item.get("engine_type") or "LIVE_GEN_3D"),
            existing_spec=spec.get("multimodalSpec"),
            item=item,
            solution=solution,
            allow_live_ark=False,
        )
        params["multimodalSpec"] = mm_spec
        solution["multimodalSpec"] = mm_spec
        inv = verify_scene_invariants("LIVE_GEN_3D", params, solution, stem_text=stem_text)

        grade_val = item.get("grade")
        semester_val = item.get("semester")
        print_page = item.get("print_page")
        textbook_meta: Optional[Dict[str, Any]] = None
        if grade_val is not None:
            grade_cn_map = {
                1: "一年级",
                2: "二年级",
                3: "三年级",
                4: "四年级",
                5: "五年级",
                6: "六年级",
            }
            grade_num: Optional[int] = None
            try:
                grade_num = int(grade_val)
                grade_str = grade_cn_map.get(grade_num, f"{grade_num}年级")
            except (TypeError, ValueError):
                grade_str = str(grade_val).strip() or "一年级"
            sem_raw = str(semester_val or "上册").strip()
            sem_str = "下册" if "下" in sem_raw else "上册"
            page_num: Optional[int] = None
            if print_page is not None:
                try:
                    page_num = int(print_page)
                except (TypeError, ValueError):
                    page_num = None
            item_num_str = str(item.get("item_number") or "").strip()
            textbook_meta = {
                "publisher": "北师大版",
                "editionLabel": "2025新版",
                "grade": grade_str,
                "semester": sem_str,
                "unitTitle": str(item.get("unit_title") or ""),
                "lessonTitle": str(item.get("lesson_title") or ""),
                "printPage": page_num if page_num is not None else 0,
                "pageNumber": page_num,
                "pageLabel": f"P{page_num}" if page_num is not None else "",
                "sourceProblemLabel": f"第{item_num_str}题" if item_num_str else "",
                "itemNumber": item_num_str,
                "bookId": str(item.get("book_id") or ""),
            }
            if grade_num is not None:
                textbook_meta["gradeNum"] = grade_num

        latency_ms = (time.perf_counter() - t0) * 1000.0
        vlm_provider = f"{vision_model}+question_bank" if vision_model else "question_bank_sqlite"
        self._store_isolated_session(
            session_id=session_id,
            client_id=client_id,
            client_seq_id=client_seq_id,
            route_path="BANK_HIT",
            img_bytes=img_bytes,
            problem_family="LIVE_GEN_3D",
            params=params,
            confidence=round(min(1.0, max(0.95, match_score)), 4),
            uncertain_field=None,
            matched_canonical_id=cid,
            vlm_provider=vlm_provider,
            input_tokens=vision_in_tokens,
            output_tokens=vision_out_tokens,
            latency_ms=latency_ms,
            stem_text=stem_text,
            title=title,
        )
        self._bump_route_counter("BANK_HIT")
        return 200, {
            "status": "OK",
            "route_path": "BANK_HIT",
            "hit_method": hit_method,
            "session_id": session_id,
            "client_seq_id": client_seq_id,
            "matched_canonical_id": cid,
            "matched_item_id": cid,
            "title": title,
            "badge": "📚 教材精做库 · 专属 3D",
            "stem_text": stem_text,
            "problem_family": "LIVE_GEN_3D",
            "confidence": round(min(1.0, max(0.95, match_score)), 4),
            "params": params,
            "solution": solution,
            "multimodal_spec": mm_spec,
            "invariants": inv,
            "textbook_meta": textbook_meta,
            "telemetry": {
                "vlm_called": bool(vision_model),
                "vlm_provider": vlm_provider,
                "bank_hit": True,
                "hit_method": hit_method,
                "match_score": match_score,
                "live_3d_model": params.get("generatedModel") or "prebuilt_bespoke_3d_bank",
                "vision_model": vision_model,
                "input_tokens": vision_in_tokens,
                "output_tokens": vision_out_tokens,
                "latency_ms": round(latency_ms, 2),
            },
        }

    # ------------------------------------------------------------------------
    # Endpoint 1: POST /api/v1/scan/solve
    # ------------------------------------------------------------------------

    def handle_scan_solve(self, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        t0 = time.perf_counter()
        self.cleanup_expired_sessions()

        client_id = str(payload.get("client_id", "default_client"))
        client_seq_id = int(payload.get("client_seq_id", 1))

        # Guard 1: Reject stale out-of-order requests BEFORE doing any heavy work
        is_fresh, latest_seq = self._check_and_advance_seq(client_id, client_seq_id)
        if not is_fresh:
            self._bump_route_counter("STALE_DISCARDED")
            return 200, {
                "status": "STALE_DISCARDED",
                "route_path": "STALE_DISCARDED",
                "discarded": True,
                "client_id": client_id,
                "client_seq_id": client_seq_id,
                "latest_client_seq_id": latest_seq,
                "message": "检测到更新的拍题请求，当前旧题响应已自动丢弃，防止覆盖新题。",
                "solution": None,
            }

        session_id = str(uuid.uuid4())
        image_raw = payload.get("image_base64") or payload.get("image") or ""
        img_bytes = decode_image_bytes(image_raw)
        pixels_8x9 = payload.get("image_pixels_8x9")
        raw_text_input = payload.get("raw_text")
        stem_hint = (
            payload.get("stem_text")
            or payload.get("stem_hint")
            or (str(raw_text_input) if raw_text_input is not None else None)
        )
        mock_vlm_payload = payload.get("mock_vlm_payload")
        bank_item_id = str(payload.get("bank_item_id") or "").strip()
        prefer_live_3d = (
            bool(payload.get("prefer_live_3d"))
            or str(payload.get("render_mode") or "").strip().lower() == "live_3d"
        )
        force_regenerate = bool(payload.get("force_regenerate"))

        # Tier 00: Direct Prebuilt Bank Item Open (when user taps a matched exercise on a whole-page scan!)
        if bank_item_id and not force_regenerate:
            with self._lock:
                live_flag_bank = dict(
                    self.engine_flags.get("LIVE_GEN_3D", {"is_enabled": True, "reason": ""})
                )
            if not live_flag_bank.get("is_enabled", True):
                latency_ms = (time.perf_counter() - t0) * 1000.0
                self._bump_route_counter("ENGINE_PAUSED")
                return 200, {
                    "status": "ENGINE_PAUSED",
                    "route_path": "ENGINE_PAUSED",
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "stem_text": stem_hint,
                    "problem_family": "LIVE_GEN_3D",
                    "ui_message": "目前 AI 实时 3D 生成引擎已临时暂停维护，可先打开已审核的教材标准课学习。",
                    "pause_reason": live_flag_bank.get("reason", "manual_pause"),
                    "recommended_course": self._build_recommended_course("LIVE_GEN_3D", stem_hint=stem_hint),
                    "solution": None,
                    "telemetry": {
                        "vlm_called": False,
                        "bank_hit": False,
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round(latency_ms, 2),
                    },
                }

            bank_item = self.question_bank.get_by_id(bank_item_id)
            bank_item_scene_spec = bank_item.get("scene_spec") if isinstance(bank_item, dict) else None
            has_prebuilt_mm = isinstance(bank_item_scene_spec, dict) and isinstance(
                bank_item_scene_spec.get("multimodalSpec"), dict
            )
            if bank_item is not None and (bank_item.get("engine_type") == "LIVE_GEN_3D" or has_prebuilt_mm):
                return self._build_bank_live3d_response(
                    bank_match={
                        "item": bank_item,
                        "hit_method": "BANK_LIVE3D_DIRECT_PICK",
                        "match_score": 1.0,
                    },
                    session_id=session_id,
                    client_id=client_id,
                    client_seq_id=client_seq_id,
                    img_bytes=b"",
                    t0=t0,
                )

            # Invalid / unpublished bank_item_id: fail explicitly without falling through to empty VLM!
            latency_ms = (time.perf_counter() - t0) * 1000.0
            self._bump_route_counter("OUT_OF_SCOPE")
            return 200, {
                "status": "FUSED_OUT_OF_SCOPE",
                "route_path": "BANK_ITEM_NOT_FOUND",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "stem_text": stem_hint,
                "problem_family": "OUT_OF_SCOPE",
                "out_of_scope_reason": "bank_item_not_found",
                "ui_message": f"未在已发布精做题库中找到指定题目（{bank_item_id}），请重试或选择本页其他题目。",
                "recommended_course": self._build_recommended_course("LIVE_GEN_3D", stem_hint=stem_hint),
                "solution": None,
                "telemetry": {
                    "vlm_called": False,
                    "bank_hit": False,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "latency_ms": round(latency_ms, 2),
                },
            }

        # Tier 0: Direct Real-Time Three.js 3D Scene Generation (`LIVE_GEN_3D`)
        # Activated when client sends `prefer_live_3d: True` (or `render_mode: "live_3d"`),
        # bypassing Tier-1 canned courses and Tier-2 fixed manipulative slots!
        has_non_empty_live_input = bool(
            img_bytes
            or (isinstance(image_raw, str) and _has_real_image_payload(image_raw))
            or (stem_hint is not None and str(stem_hint).strip() != "")
        )
        if prefer_live_3d and mock_vlm_payload is None and has_non_empty_live_input:
            with self._lock:
                live_flag = dict(self.engine_flags.get("LIVE_GEN_3D", {"is_enabled": True, "reason": ""}))
            if not live_flag.get("is_enabled", True):
                latency_ms = (time.perf_counter() - t0) * 1000.0
                self._bump_route_counter("ENGINE_PAUSED")
                return 200, {
                    "status": "ENGINE_PAUSED",
                    "route_path": "ENGINE_PAUSED",
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "stem_text": stem_hint,
                    "problem_family": "LIVE_GEN_3D",
                    "ui_message": "目前 AI 实时 3D 生成引擎已临时暂停维护，可先打开已审核的教材标准课学习。",
                    "pause_reason": live_flag.get("reason", "manual_pause"),
                    "recommended_course": self._build_recommended_course("LIVE_GEN_3D", stem_hint=stem_hint),
                    "solution": None,
                    "telemetry": {
                        "vlm_called": False,
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round(latency_ms, 2),
                    },
                }

            has_real_photo = bool(
                img_bytes or (isinstance(image_raw, str) and _has_real_image_payload(image_raw))
            )

            # Tier 0A: Instant Prebuilt Bespoke 3D Question Bank Hit (< 5ms, 0 LLM tokens!)
            # Whenever user didn't explicitly ask to force-regenerate, check our verified published
            # LIVE_GEN_3D bank (1,054+ Grade 1-2 bespoke animations) BEFORE calling live codegen!
            if not force_regenerate and stem_hint and str(stem_hint).strip():
                bank_direct_hit = self.question_bank.match_published_live3d(
                    stem_text=str(stem_hint).strip()
                )
                if bank_direct_hit is not None:
                    return self._build_bank_live3d_response(
                        bank_match=bank_direct_hit,
                        session_id=session_id,
                        client_id=client_id,
                        client_seq_id=client_seq_id,
                        img_bytes=img_bytes,
                        t0=t0,
                    )

            # PERMANENT HARD BAN: NEVER invoke Volcengine Ark (`volces.com` / `ARK_API_KEY`) for solving!
            # If `live_3d_generator` targets Volcengine on real network transport, bypass it cleanly and
            # fall through to canonical bank match + local deterministic solvers + non-Volcengine LLM.
            if os.environ.get("BIVVIA_PIPELINE", "v1") == "v31":
                prefer_live_3d = False
            elif self._is_live_3d_blocked_by_volcengine_policy():
                self.error_logger.log_event(
                    level="INFO",
                    source="solver_policy",
                    route_or_engine="LIVE_GEN_3D",
                    code="volcengine_solver_blocked",
                    message="已拦截火山引擎 API 解题调用，自动转入题库匹配与本地确定性/非火山求解链路",
                    stem_preview=stem_hint,
                    detail="volces.com blocked by permanent non-volcengine solver policy",
                )
                prefer_live_3d = False

        if prefer_live_3d and mock_vlm_payload is None and has_non_empty_live_input:
            if not self.live_3d_generator.is_configured():
                latency_ms = (time.perf_counter() - t0) * 1000.0
                unconf_msg = "实时 3D 场景生成网络超时，请点击重试或重新框选单道题再试（绝不用假模板充数）！"
                self._bump_route_counter("VLM_NETWORK_ERROR")
                self.error_logger.log_event(
                    level="ERROR",
                    source="vlm",
                    route_or_engine="LIVE_GEN_3D",
                    code="live_3d_not_configured",
                    message="非火山实时求解模型未配置，拒绝静默回退到旧模板",
                    stem_preview=stem_hint,
                    detail="live_3d_generator not configured while prefer_live_3d=True",
                )
                return 200, {
                    "status": "FUSED_OUT_OF_SCOPE",
                    "route_path": "VLM_NETWORK_ERROR",
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "stem_text": stem_hint,
                    "problem_family": "OUT_OF_SCOPE",
                    "out_of_scope_reason": "vlm_network_error",
                    "ui_message": unconf_msg,
                    "recommended_course": self._build_recommended_course("LIVE_GEN_3D", stem_hint=stem_hint),
                    "solution": None,
                    "telemetry": {
                        "vlm_called": False,
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round(latency_ms, 2),
                    },
                }

            try:
                preextracted_bp: Optional[Tuple[str, str, int, int]] = None
                img_str = image_raw if isinstance(image_raw, str) and image_raw.strip() else None

                # Tier 0B (Photo Scan): Run Stage 1 Vision Blueprint -> IMMEDIATELY match against
                # our 1,054+ prebuilt bespoke LIVE_GEN_3D textbook bank! If matched (and not
                # force_regenerate), return the verified bespoke 3D scene immediately and SKIP
                # Stage 2 live codegen completely!
                if not force_regenerate and has_real_photo and img_str:
                    opt_url = _optimize_b64_image_for_vlm(img_str, max_dim=1120)
                    bp_text, v_model, v_in_tok, v_out_tok = self.live_3d_generator.extract_spatial_blueprint(
                        opt_url,
                        stem_hint=(str(stem_hint).strip() if stem_hint else None),
                    )
                    still_latest_bp, latest_after_bp = self._is_still_latest_seq(client_id, client_seq_id)
                    if not still_latest_bp:
                        self._bump_route_counter("STALE_DISCARDED")
                        return 200, {
                            "status": "STALE_DISCARDED",
                            "route_path": "STALE_DISCARDED",
                            "discarded": True,
                            "client_id": client_id,
                            "client_seq_id": client_seq_id,
                            "latest_client_seq_id": latest_after_bp,
                            "message": "拍照审图期间收到更新的请求，旧题结果已丢弃。",
                            "solution": None,
                        }
                    preextracted_bp = (bp_text, v_model, v_in_tok, v_out_tok)
                    bp_oos = self.live_3d_generator._parse_blueprint_oos(
                        bp_text,
                        str(stem_hint).strip() if stem_hint else None,
                    )
                    if bp_oos is None:
                        bank_photo_hit = self.question_bank.match_published_live3d(
                            stem_text=(str(stem_hint).strip() if stem_hint else None),
                            blueprint_text=bp_text,
                        )
                        if bank_photo_hit is not None:
                            return self._build_bank_live3d_response(
                                bank_match=bank_photo_hit,
                                session_id=session_id,
                                client_id=client_id,
                                client_seq_id=client_seq_id,
                                img_bytes=img_bytes,
                                t0=t0,
                                vision_model=v_model,
                                vision_in_tokens=v_in_tok,
                                vision_out_tokens=v_out_tok,
                            )

                live_outcome: Live3DGenerationOutcome = self.live_3d_generator.generate_live_3d(
                    image_base64_or_url=img_str,
                    stem_text=stem_hint,
                    force_regenerate=force_regenerate,
                    preextracted_blueprint=preextracted_bp,
                )

                still_latest, latest_after = self._is_still_latest_seq(client_id, client_seq_id)
                if not still_latest:
                    self._bump_route_counter("STALE_DISCARDED")
                    return 200, {
                        "status": "STALE_DISCARDED",
                        "route_path": "STALE_DISCARDED",
                        "discarded": True,
                        "client_id": client_id,
                        "client_seq_id": client_seq_id,
                        "latest_client_seq_id": latest_after,
                        "message": "实时生成 3D 期间收到更新的请求，旧题结果已丢弃。",
                        "solution": None,
                    }

                eff_live_stem = live_outcome.stem_text or stem_hint
                if live_outcome.status != "OK":
                    oos_code = live_outcome.out_of_scope_reason or "missing_condition_in_crop"
                    page_match: Optional[Dict[str, Any]] = None
                    if oos_code in ("multi_problem_detected", "multiple_problems_in_single_crop"):
                        page_match = self.question_bank.match_page_multi_problems(
                            eff_live_stem or live_outcome.spatial_blueprint
                        )
                    if page_match is not None and page_match.get("items"):
                        ui_msg = (
                            f"已识别到{page_match['page_label']}整页共 {len(page_match['items'])} 道精做 3D 题！"
                            "直接点击下方任意一题即可秒开专属 3D 动画，无需重新裁剪。"
                        )
                    else:
                        ui_msg = _build_out_of_scope_ui_message(
                            oos_code, custom_detail=live_outcome.custom_reason
                        )
                    rel_fam = infer_related_topic_hint(eff_live_stem, default_hint="LIVE_GEN_3D")
                    latency_ms = (time.perf_counter() - t0) * 1000.0
                    self._store_isolated_session(
                        session_id=session_id,
                        client_id=client_id,
                        client_seq_id=client_seq_id,
                        route_path="PAGE_MATCH" if page_match is not None else "OUT_OF_SCOPE",
                        img_bytes=img_bytes,
                        problem_family="OUT_OF_SCOPE",
                        params={},
                        confidence=0.95,
                        uncertain_field=None,
                        matched_canonical_id=None,
                        vlm_provider=live_outcome.provider,
                        input_tokens=live_outcome.input_tokens,
                        output_tokens=live_outcome.output_tokens,
                        latency_ms=latency_ms,
                        stem_text=eff_live_stem,
                    )
                    self._bump_route_counter("OUT_OF_SCOPE")
                    self.error_logger.log_event(
                        level="INFO" if page_match is not None else "WARN",
                        source="solver_fuse",
                        route_or_engine="LIVE_GEN_3D",
                        code="page_multi_match" if page_match is not None else oos_code,
                        message=ui_msg,
                        stem_preview=eff_live_stem,
                        detail=(
                            f"page_match={page_match['book_id']}_p{page_match['print_page']}_cnt={len(page_match['items'])}"
                            if page_match is not None
                            else f"live_3d_oos={oos_code}"
                        ),
                    )
                    return 200, {
                        "status": "FUSED_OUT_OF_SCOPE",
                        "route_path": "PAGE_MATCH" if page_match is not None else "OUT_OF_SCOPE",
                        "session_id": session_id,
                        "client_seq_id": client_seq_id,
                        "stem_text": eff_live_stem,
                        "problem_family": "OUT_OF_SCOPE",
                        "out_of_scope_reason": oos_code,
                        "ui_message": ui_msg,
                        "page_match": page_match,
                        "recommended_course": self._build_recommended_course(rel_fam, stem_hint=eff_live_stem),
                        "solution": None,
                        "telemetry": {
                            "vlm_called": True,
                            "vlm_provider": live_outcome.provider,
                            "live_3d_model": live_outcome.model,
                            "page_matched": page_match is not None,
                            "input_tokens": live_outcome.input_tokens,
                            "output_tokens": live_outcome.output_tokens,
                            "latency_ms": round(latency_ms, 2),
                        },
                    }

                inv_live = verify_scene_invariants(
                    "LIVE_GEN_3D",
                    live_outcome.params,
                    live_outcome.solution,
                    stem_text=eff_live_stem or "",
                )
                latency_ms = (time.perf_counter() - t0) * 1000.0
                live_title = str(live_outcome.params.get("title") or "实时 3D 互动讲题")
                live_params = dict(live_outcome.params) if isinstance(live_outcome.params, dict) else {}
                live_solution = dict(live_outcome.solution) if isinstance(live_outcome.solution, dict) else {}
                live_mm_spec = self._resolve_or_generate_multimodal_spec(
                    stem_text=eff_live_stem or live_title,
                    title=live_title,
                    engine_type="LIVE_GEN_3D",
                    existing_spec=live_params.get("multimodalSpec") or live_solution.get("multimodalSpec"),
                    solution=live_solution,
                    allow_live_ark=True,
                )
                live_params["multimodalSpec"] = live_mm_spec
                live_solution["multimodalSpec"] = live_mm_spec
                self._store_isolated_session(
                    session_id=session_id,
                    client_id=client_id,
                    client_seq_id=client_seq_id,
                    route_path="LIVE_GEN_3D",
                    img_bytes=img_bytes,
                    problem_family="LIVE_GEN_3D",
                    params=live_params,
                    confidence=0.98,
                    uncertain_field=None,
                    matched_canonical_id=None,
                    vlm_provider=live_outcome.provider,
                    input_tokens=live_outcome.input_tokens,
                    output_tokens=live_outcome.output_tokens,
                    latency_ms=latency_ms,
                    stem_text=eff_live_stem,
                    title=live_title,
                )
                self._bump_route_counter("LIVE_GEN_3D")
                return 200, {
                    "status": "OK",
                    "route_path": "LIVE_GEN_3D",
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "matched_canonical_id": None,
                    "matched_item_id": None,
                    "title": live_title,
                    "stem_text": eff_live_stem,
                    "problem_family": "LIVE_GEN_3D",
                    "confidence": 0.98,
                    "params": live_params,
                    "solution": live_solution,
                    "multimodal_spec": live_mm_spec,
                    "invariants": inv_live,
                    "telemetry": {
                        "vlm_called": True,
                        "vlm_provider": live_outcome.provider,
                        "live_3d_model": live_outcome.model,
                        "attempt_count": live_outcome.attempt_count,
                        "input_tokens": live_outcome.input_tokens,
                        "output_tokens": live_outcome.output_tokens,
                        "latency_ms": round(latency_ms, 2),
                    },
                }
            except Exception as live_exc:
                safe_live_err = _redact_secret_tokens(f"{type(live_exc).__name__}: {live_exc}")
                honest_err_msg = (
                    "实时 3D 场景生成网络超时，请点击重试或重新框选单道题再试（绝不用假模板充数）！"
                )
                latency_ms = (time.perf_counter() - t0) * 1000.0
                self._bump_route_counter("VLM_NETWORK_ERROR")
                self.error_logger.log_event(
                    level="ERROR",
                    source="vlm",
                    route_or_engine="LIVE_GEN_3D",
                    code="live_3d_generation_error",
                    message="实时 Three.js 3D 场景生成失败（严守红线，拒绝静默套用旧模板或柱状图）",
                    stem_preview=stem_hint,
                    detail=safe_live_err,
                )
                # ZERO-FAKE-TEMPLATE IRON RULE:
                # Never swallow errors into Tier-1/Tier-2 (`UNIVERSAL_MATH_3D` purple bar chart)!
                return 200, {
                    "status": "FUSED_OUT_OF_SCOPE",
                    "route_path": "VLM_NETWORK_ERROR",
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "stem_text": stem_hint,
                    "problem_family": "OUT_OF_SCOPE",
                    "out_of_scope_reason": "vlm_network_error",
                    "ui_message": honest_err_msg,
                    "recommended_course": self._build_recommended_course("LIVE_GEN_3D", stem_hint=stem_hint),
                    "solution": None,
                    "telemetry": {
                        "vlm_called": True,
                        "vlm_provider": "bailian_qwen_vl",
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round(latency_ms, 2),
                        "error": safe_live_err,
                    },
                }

        # Tier 1: Sub-50ms Exact SHA-256 / Multi-Crop Perceptual dHash / Canonical Stem Hit (0 Tokens!)
        if mock_vlm_payload is None:
            hit = self._match_canonical_exact_or_phash(img_bytes, pixels_8x9, stem_hint)
            if hit is not None:
                canonical_item, hit_method = hit
                family = canonical_item["engine_type"]

                with self._lock:
                    flag = dict(self.engine_flags[family])
                if not flag["is_enabled"]:
                    latency_ms = (time.perf_counter() - t0) * 1000.0
                    self._bump_route_counter("ENGINE_PAUSED")
                    return 200, {
                        "status": "ENGINE_PAUSED",
                        "route_path": "ENGINE_PAUSED",
                        "session_id": session_id,
                        "client_seq_id": client_seq_id,
                        "problem_family": family,
                        "ui_message": "目前该题型互动还原正在维护升级，可先查看已审核的教材标准课。",
                        "pause_reason": flag["reason"],
                        "recommended_course": self._build_recommended_course(family),
                        "solution": None,
                        "telemetry": {
                            "input_tokens": 0,
                            "output_tokens": 0,
                            "vlm_called": False,
                            "latency_ms": round(latency_ms, 2),
                        },
                    }

                sol = solve_by_family(family, canonical_item["params"])
                inv = verify_scene_invariants(family, canonical_item["params"], sol)
                latency_ms = (time.perf_counter() - t0) * 1000.0
                cid = canonical_item["id"]

                self._store_isolated_session(
                    session_id=session_id,
                    client_id=client_id,
                    client_seq_id=client_seq_id,
                    route_path="EXACT_HIT",
                    img_bytes=img_bytes,
                    problem_family=family,
                    params=canonical_item["params"],
                    confidence=1.0,
                    uncertain_field=None,
                    matched_canonical_id=cid,
                    vlm_provider=None,
                    input_tokens=0,
                    output_tokens=0,
                    latency_ms=latency_ms,
                    stem_text=canonical_item["stem_text"],
                    title=canonical_item["title"],
                )
                exact_params = dict(canonical_item["params"])
                exact_sol = dict(sol) if isinstance(sol, dict) else sol
                exact_mm_spec = self._resolve_or_generate_multimodal_spec(
                    stem_text=canonical_item["stem_text"],
                    title=canonical_item["title"],
                    engine_type=family,
                    existing_spec=canonical_item.get("multimodalSpec"),
                    item=canonical_item,
                    solution=exact_sol if isinstance(exact_sol, dict) else None,
                    allow_live_ark=False,
                )
                exact_params["multimodalSpec"] = exact_mm_spec
                if isinstance(exact_sol, dict):
                    exact_sol["multimodalSpec"] = exact_mm_spec
                self._bump_route_counter("EXACT_HIT")
                return 200, {
                    "status": "OK",
                    "route_path": "EXACT_HIT",
                    "hit_method": hit_method,
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "matched_canonical_id": cid,
                    "matched_item_id": cid,
                    "title": canonical_item["title"],
                    "badge": canonical_item["badge"],
                    "stem_text": canonical_item["stem_text"],
                    "problem_family": family,
                    "params": exact_params,
                    "solution": exact_sol,
                    "multimodal_spec": exact_mm_spec,
                    "invariants": inv,
                    "textbook_meta": canonical_item["textbook_meta"],
                    "telemetry": {
                        "vlm_called": False,
                        "vlm_provider": None,
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round(latency_ms, 2),
                    },
                }

        # Tier 1.2: V3.1 Photo OCR Fast Path (bypass legacy V1 16-engine fuse & UI badge noise)
        has_real_photo_for_v31 = bool(
            img_bytes or (isinstance(image_raw, str) and _has_real_image_payload(image_raw))
        )
        if (
            os.environ.get("BIVVIA_PIPELINE", "v1") == "v31"
            and mock_vlm_payload is None
            and has_real_photo_for_v31
            and isinstance(image_raw, str)
            and _has_real_image_payload(image_raw)
        ):
            v31_photo_resp = self._try_v31_photo_ocr_solve(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                image_raw=image_raw,
                img_bytes=img_bytes,
                stem_hint=(str(stem_hint).strip() if stem_hint else None),
                t0=t0,
            )
            if v31_photo_resp is not None:
                return v31_photo_resp

        # Tier 1.5: Pure Hand-Typed / Pasted Chinese Math Stem (`raw_text`, Spec Sec 2 & Sec 5)
        is_pure_raw_text = (
            raw_text_input is not None
            and str(raw_text_input).strip() != ""
            and not img_bytes
            and mock_vlm_payload is None
        )
        if is_pure_raw_text:
            parsed: ParsedMathProblem = parse_chinese_math_text(str(raw_text_input))
            with self._lock:
                self._text_parser_calls += 1

            oos_text = self._validate_scope_rules(
                problem_family=parsed.problem_family,
                params=parsed.params,
                stem_hint=str(raw_text_input),
                vlm_reason=parsed.out_of_scope_reason,
                related_hint=parsed.related_topic_hint,
            )
            if oos_text is not None:
                oos_reason, related_family = oos_text
                # Realtime Declarative 3D Rescue for valid non-standard elementary math text problems
                explicit_text_rule_reasons = {
                    "multiple_problems_in_single_crop",
                    "diagonal_fold_unsupported",
                    "multi_step_fold_unsupported",
                    "non_uniform_or_turnback_motion_unsupported",
                    "unsupported_solid_geometry",
                    "advanced_higher_math_out_of_elementary_scope",
                    "empty_or_missing_problem_text",
                }
                if (
                    mock_vlm_payload is None
                    and oos_reason not in explicit_text_rule_reasons
                    and not oos_reason.startswith("insufficient_motion_conditions")
                    and self._looks_like_math_stem(parsed.stem_text)
                ):
                    rt_solved = self._try_realtime_declarative_solve(
                        session_id=session_id,
                        client_id=client_id,
                        client_seq_id=client_seq_id,
                        image_raw=None,
                        img_bytes=b"",
                        stem_text=parsed.stem_text,
                        t0=t0,
                        route_label="TEXT_SOLVED",
                    )
                    if rt_solved is not None:
                        return rt_solved

                latency_ms = (time.perf_counter() - t0) * 1000.0
                self._store_isolated_session(
                    session_id=session_id,
                    client_id=client_id,
                    client_seq_id=client_seq_id,
                    route_path="OUT_OF_SCOPE",
                    img_bytes=b"",
                    problem_family="OUT_OF_SCOPE",
                    params={},
                    confidence=parsed.confidence,
                    uncertain_field=None,
                    matched_canonical_id=None,
                    vlm_provider="text_parser_v1",
                    input_tokens=0,
                    output_tokens=0,
                    latency_ms=latency_ms,
                    stem_text=parsed.stem_text,
                    title=parsed.title,
                )
                self._bump_route_counter("OUT_OF_SCOPE")
                oos_ui_msg = _build_out_of_scope_ui_message(oos_reason)
                self.error_logger.log_event(
                    level="WARN",
                    source="solver_fuse",
                    route_or_engine=related_family or "OUT_OF_SCOPE",
                    code=oos_reason,
                    message=oos_ui_msg,
                    stem_preview=parsed.stem_text,
                    detail="route=TEXT_OUT_OF_SCOPE",
                )
                return 200, {
                    "status": "FUSED_OUT_OF_SCOPE",
                    "route_path": "OUT_OF_SCOPE",
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "stem_text": parsed.stem_text,
                    "problem_family": "OUT_OF_SCOPE",
                    "out_of_scope_reason": oos_reason,
                    "ui_message": oos_ui_msg,
                    "recommended_course": self._build_recommended_course(
                        related_family,
                        stem_hint=str(raw_text_input),
                    ),
                    "solution": None,
                    "telemetry": {
                        "vlm_called": False,
                        "vlm_provider": "text_parser_v1",
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round(latency_ms, 2),
                    },
                }

            family, norm_parsed_params = normalize_vlm_or_client_params(
                parsed.problem_family,
                parsed.params,
                stem_text=parsed.stem_text,
            )
            parsed.problem_family = family
            parsed.params = norm_parsed_params
            with self._lock:
                flag = dict(self.engine_flags[family])
            if not flag["is_enabled"]:
                latency_ms = (time.perf_counter() - t0) * 1000.0
                self._bump_route_counter("ENGINE_PAUSED")
                return 200, {
                    "status": "ENGINE_PAUSED",
                    "route_path": "ENGINE_PAUSED",
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "stem_text": parsed.stem_text,
                    "problem_family": family,
                    "ui_message": "目前无法还原这道题（该题型引擎已临时暂停回滚），可主动打开已审核标准课学习。",
                    "pause_reason": flag["reason"],
                    "recommended_course": self._build_recommended_course(family, stem_hint=parsed.stem_text),
                    "solution": None,
                    "telemetry": {
                        "vlm_called": False,
                        "vlm_provider": "text_parser_v1",
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round(latency_ms, 2),
                    },
                }

            if parsed.confidence < CONFIDENCE_CONFIRM_THRESHOLD or parsed.uncertain_field is not None:
                uncertain = dict(parsed.uncertain_field or {})
                uncertain.setdefault("field", "foldIndex" if family == "GRID_FOLD_2D3D" else "mode")
                uncertain.setdefault("bbox", [0.30, 0.20, 0.70, 0.80])
                uncertain.setdefault("question", "请确认这一关键条件后再开始演示：")
                if "suggested_value" not in uncertain and uncertain["field"] in parsed.params:
                    uncertain["suggested_value"] = parsed.params[uncertain["field"]]

                latency_ms = (time.perf_counter() - t0) * 1000.0
                self._store_isolated_session(
                    session_id=session_id,
                    client_id=client_id,
                    client_seq_id=client_seq_id,
                    route_path="NEED_CONFIRM",
                    img_bytes=b"",
                    problem_family=family,
                    params=parsed.params,
                    confidence=parsed.confidence,
                    uncertain_field=uncertain,
                    matched_canonical_id=None,
                    vlm_provider="text_parser_v1",
                    input_tokens=0,
                    output_tokens=0,
                    latency_ms=latency_ms,
                    stem_text=parsed.stem_text,
                    title=parsed.title,
                )
                self._bump_route_counter("NEED_CONFIRM")
                return 200, {
                    "status": "NEED_CONFIRM",
                    "route_path": "NEED_CONFIRM",
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "problem_family": family,
                    "title": parsed.title,
                    "stem_text": parsed.stem_text,
                    "confidence": parsed.confidence,
                    "uncertain_field": uncertain,
                    "draft_params": parsed.params,
                    "ui_message": uncertain["question"],
                    "solution": None,
                    "telemetry": {
                        "vlm_called": False,
                        "vlm_provider": "text_parser_v1",
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round(latency_ms, 2),
                    },
                }

            try:
                solution = solve_by_family(family, parsed.params)
                invariants = verify_scene_invariants(family, parsed.params, solution, stem_text=parsed.stem_text)
            except Exception as exc:
                invariants = {"passed": False, "violations": [str(exc)], "checked_invariants": []}
                solution = {}

            latency_ms = (time.perf_counter() - t0) * 1000.0
            if not invariants["passed"]:
                self._bump_route_counter("INVARIANT_FUSED")
                self.error_logger.log_event(
                    level="WARN",
                    source="solver_fuse",
                    route_or_engine=family,
                    code="invariant_fused",
                    message="手输题关键状态不变量校验未通过，已安全熔断",
                    stem_preview=parsed.stem_text,
                    detail="; ".join(str(x) for x in (invariants.get("violations") or [])),
                )
                return 200, {
                    "status": "FUSED_INVARIANT_FAILURE",
                    "route_path": "INVARIANT_FUSED",
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "stem_text": parsed.stem_text,
                    "problem_family": family,
                    "invariants": invariants,
                    "ui_message": "目前无法还原这道题（关键状态几何校验未通过），可打开相关标准课程。",
                    "recommended_course": self._build_recommended_course(family, stem_hint=parsed.stem_text),
                    "solution": None,
                    "telemetry": {
                        "vlm_called": False,
                        "vlm_provider": "text_parser_v1",
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round(latency_ms, 2),
                    },
                }

            _sync_declarative_solution_into_params(parsed.params, solution)

            self._store_isolated_session(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                route_path="TEXT_SOLVED",
                img_bytes=b"",
                problem_family=family,
                params=parsed.params,
                confidence=parsed.confidence,
                uncertain_field=None,
                matched_canonical_id=None,
                vlm_provider="text_parser_v1",
                input_tokens=0,
                output_tokens=0,
                latency_ms=latency_ms,
                stem_text=parsed.stem_text,
                title=parsed.title,
            )
            text_params = dict(parsed.params) if isinstance(parsed.params, dict) else {}
            text_solution = dict(solution) if isinstance(solution, dict) else solution
            text_mm_spec = self._resolve_or_generate_multimodal_spec(
                stem_text=parsed.stem_text,
                title=parsed.title,
                engine_type=family,
                solution=text_solution if isinstance(text_solution, dict) else None,
                allow_live_ark=True,
            )
            text_params["multimodalSpec"] = text_mm_spec
            if isinstance(text_solution, dict):
                text_solution["multimodalSpec"] = text_mm_spec
            self._bump_route_counter("TEXT_SOLVED")
            return 200, {
                "status": "OK",
                "route_path": "TEXT_SOLVED",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "matched_canonical_id": None,
                "matched_item_id": None,
                "title": parsed.title,
                "stem_text": parsed.stem_text,
                "problem_family": family,
                "confidence": parsed.confidence,
                "params": text_params,
                "solution": text_solution,
                "multimodal_spec": text_mm_spec,
                "invariants": invariants,
                "telemetry": {
                    "vlm_called": False,
                    "vlm_provider": "text_parser_v1",
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "latency_ms": round(latency_ms, 2),
                },
            }

        # Tier 2-Fast: Single-Shot Vision-to-MultimodalLessonSpec (1 call, ~6-10s instead of 2 serial calls ~27s!)
        provider_pref = str(payload.get("provider_preference", "auto"))
        if (
            mock_vlm_payload is None
            and not self.vlm_adapter._uses_custom_transport
            and isinstance(image_raw, str)
            and _has_real_image_payload(image_raw)
            and provider_pref in ("auto", "bailian_qwen_vl")
            and (callable(self.vision_single_shot_generator) or self._can_call_live_solver_llm())
        ):
            single_shot_resp = self._try_single_shot_vision_solve(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                image_raw=image_raw,
                img_bytes=img_bytes,
                stem_hint=stem_hint,
                t0=t0,
            )
            if single_shot_resp is not None:
                return single_shot_resp

        # Tier 2: Structured VLM Slot Extraction (Zero answer generation, graceful network degradation!)
        try:
            vlm_res = self.vlm_adapter.extract_conditions(
                image_base64_or_url=image_raw if isinstance(image_raw, str) else None,
                stem_hint=stem_hint,
                mock_payload=mock_vlm_payload,
                provider_preference=provider_pref,
            )
        except Exception as exc:
            latency_ms = (time.perf_counter() - t0) * 1000.0
            raw_detail = DualVLMAdapter.extract_http_error_detail(exc)
            raw_detail_lower = raw_detail.lower()
            safe_err = _redact_secret_tokens(f"{type(exc).__name__}: {raw_detail}")
            is_model_not_open = "modelnotopen" in raw_detail_lower or "not activated" in raw_detail_lower
            key_stat = self.vlm_adapter.key_status()
            err_vlm_provider: Optional[str] = (
                "bailian_qwen_vl"
                if key_stat.get("bailian_qwen_vl_configured")
                else ("gemini_vision" if key_stat.get("gemini_vision_configured") else None)
            )
            reason_code = (
                "vlm_model_not_open"
                if is_model_not_open
                else f"vlm_network_or_upstream_error:{type(exc).__name__}"
            )
            if is_model_not_open:
                friendly_ui_msg = (
                    "云端视觉识题服务暂未就绪，请稍后重试或点击「手输文字题」直接文字求解！"
                )
            else:
                friendly_ui_msg = (
                    "云端视觉识题服务暂时繁忙，请点击「手动框选单题」重试，或点击「手输文字题」直接文字求解！"
                )
            self._store_isolated_session(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                route_path="VLM_NETWORK_ERROR",
                img_bytes=img_bytes,
                problem_family="OUT_OF_SCOPE",
                params={},
                confidence=0.0,
                uncertain_field=None,
                matched_canonical_id=None,
                vlm_provider=err_vlm_provider,
                input_tokens=0,
                output_tokens=0,
                latency_ms=latency_ms,
                stem_text=stem_hint,
            )
            self._bump_route_counter("VLM_NETWORK_ERROR")
            self.error_logger.log_event(
                level="ERROR",
                source="vlm",
                route_or_engine=err_vlm_provider or "vlm_adapter",
                code=reason_code,
                message=friendly_ui_msg,
                stem_preview=stem_hint,
                detail=safe_err,
            )
            return 200, {
                "status": "FUSED_OUT_OF_SCOPE",
                "route_path": "VLM_NETWORK_ERROR",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "stem_text": stem_hint,
                "problem_family": "OUT_OF_SCOPE",
                "out_of_scope_reason": reason_code,
                "ui_message": friendly_ui_msg,
                "recommended_course": self._build_recommended_course(
                    infer_related_topic_hint(stem_hint, default_hint="GRID_FOLD_2D3D"),
                    stem_hint=stem_hint,
                ),
                "solution": None,
                "telemetry": {
                    "vlm_called": True,
                    "vlm_provider": err_vlm_provider,
                    "vlm_error": safe_err,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "latency_ms": round(latency_ms, 2),
                },
            }

        # Post-VLM Stale Guard: Ensure no newer scan arrived while VLM was running
        still_latest, latest_after = self._is_still_latest_seq(client_id, client_seq_id)
        if not still_latest:
            self._bump_route_counter("STALE_DISCARDED")
            return 200, {
                "status": "STALE_DISCARDED",
                "route_path": "STALE_DISCARDED",
                "discarded": True,
                "client_id": client_id,
                "client_seq_id": client_seq_id,
                "latest_client_seq_id": latest_after,
                "message": "识别期间收到更新的拍题请求，旧题结果已丢弃。",
                "solution": None,
            }

        extracted_stem = (vlm_res.extracted_stem_text or "").strip()
        effective_stem = stem_hint or (extracted_stem if extracted_stem else None)
        effective_family = vlm_res.problem_family
        effective_params: Dict[str, Any] = dict(vlm_res.params or {})
        if effective_family == "CUBE_ROLL_STAMP" and (
            str(effective_params.get("solidKind") or effective_params.get("solid_kind") or "").lower() == "cuboid"
            or isinstance(effective_params.get("boxDims") or effective_params.get("box_dims"), list)
        ):
            effective_params["solidKind"] = "cuboid"
            raw_st = effective_params.get("steps")
            if not isinstance(raw_st, list) or len(raw_st) < 3:
                first_d = str(raw_st[0]) if isinstance(raw_st, list) and len(raw_st) > 0 else "right"
                effective_params["steps"] = [first_d, first_d, first_d]

        if effective_family in SUPPORTED_FAMILIES:
            effective_family, effective_params = normalize_vlm_or_client_params(
                effective_family,
                effective_params,
                stem_text=effective_stem or "",
            )

        effective_confidence = vlm_res.confidence
        effective_uncertain = vlm_res.uncertain_field
        effective_title: Optional[str] = (
            str(effective_params.get("title") or "").strip() or None
            if isinstance(effective_params, dict)
            else None
        )
        text_fallback_used = False

        oos = self._validate_scope_rules(
            problem_family=effective_family,
            params=effective_params,
            stem_hint=effective_stem,
            vlm_reason=vlm_res.out_of_scope_reason,
            related_hint=vlm_res.related_topic_hint,
        )
        vlm_schema_valid = (oos is None) and _has_valid_vlm_family_params(
            effective_family,
            effective_params,
            stem_text=effective_stem,
        )
        vlm_grounded_ok = vlm_schema_valid and _verify_params_grounded_in_stem(
            effective_family,
            effective_params,
            stem_text=effective_stem,
            evidence_spans=vlm_res.evidence_spans,
            require_non_empty_stem=(vlm_res.provider != "offline_stub" and mock_vlm_payload is None),
        )
        vlm_params_schema_ok = vlm_schema_valid and vlm_grounded_ok

        pre_solution: Optional[Dict[str, Any]] = None
        pre_invariants: Optional[Dict[str, Any]] = None
        needs_confirm_now = effective_confidence < CONFIDENCE_CONFIRM_THRESHOLD or effective_uncertain is not None

        if vlm_params_schema_ok and not needs_confirm_now:
            try:
                pre_solution = solve_by_family(effective_family, effective_params)
                pre_invariants = verify_scene_invariants(
                    effective_family,
                    effective_params,
                    pre_solution,
                    stem_text=effective_stem or "",
                )
            except Exception as exc:
                pre_solution = {}
                pre_invariants = {"passed": False, "violations": [str(exc)], "checked_invariants": []}

        vlm_direct_ready = vlm_params_schema_ok and (
            needs_confirm_now or (pre_invariants is not None and bool(pre_invariants.get("passed")))
        )

        # Dual-Insurance Fallback: When VLM transcribed `extracted_stem_text` from the photo,
        # if VLM's `params` are empty, incomplete, misnamed, ungrounded, or fail invariant checks (and VLM did NOT
        # explicitly reject the image as `non_math_image` or `multi_problem_detected`), run the
        # deterministic 16-engine `parse_chinese_math_problem(extracted_stem)` parser!
        vlm_explicit_oos_reason = (vlm_res.out_of_scope_reason or "").strip()
        allow_stem_rescue = (
            vlm_res.problem_family != "OUT_OF_SCOPE"
            or vlm_explicit_oos_reason not in NON_RESCUABLE_VLM_OOS_REASONS
        )
        rescue_stem = extracted_stem or (stem_hint.strip() if isinstance(stem_hint, str) and stem_hint.strip() else "")
        if rescue_stem and not vlm_direct_ready and allow_stem_rescue:
            parsed_fb: ParsedMathProblem = parse_chinese_math_problem(rescue_stem)
            with self._lock:
                self._text_parser_calls += 1
            fb_fam, fb_params = normalize_vlm_or_client_params(
                parsed_fb.problem_family,
                parsed_fb.params,
                stem_text=rescue_stem,
            )
            fb_oos = self._validate_scope_rules(
                problem_family=fb_fam,
                params=fb_params,
                stem_hint=effective_stem,
                vlm_reason=parsed_fb.out_of_scope_reason,
                related_hint=parsed_fb.related_topic_hint,
            )
            if fb_oos is None and fb_params:
                try:
                    fb_sol = solve_by_family(fb_fam, fb_params)
                    fb_inv = verify_scene_invariants(fb_fam, fb_params, fb_sol, stem_text=rescue_stem)
                except Exception:
                    fb_sol = None
                    fb_inv = {"passed": False}
                if parsed_fb.uncertain_field is not None or parsed_fb.confidence < CONFIDENCE_CONFIRM_THRESHOLD or bool(fb_inv.get("passed")):
                    effective_family = fb_fam
                    effective_params = dict(fb_params)
                    effective_confidence = parsed_fb.confidence
                    effective_uncertain = parsed_fb.uncertain_field
                    effective_title = parsed_fb.title
                    oos = None
                    pre_solution = fb_sol
                    pre_invariants = fb_inv
                    text_fallback_used = True

        # Ironclad Zero-Default-Hallucination Closing Gate:
        # NEVER allow empty/missing/ungrounded VLM params or discrete non-integer counts (`52.5 个桃`)
        # to fall through to `solve_by_family` demo defaults!
        if not vlm_direct_ready and not text_fallback_used and oos is None:
            fallback_hint_fam = infer_related_topic_hint(
                effective_stem,
                default_hint=effective_family if effective_family in SUPPORTED_FAMILIES else "GRID_FOLD_2D3D",
            )
            if not vlm_params_schema_ok:
                oos = ("ungrounded_or_missing_numeric_params", fallback_hint_fam)
            elif pre_invariants is not None and "non_integer_discrete_count" in (pre_invariants.get("violations") or []):
                oos = ("non_integer_discrete_count", fallback_hint_fam)

        # Guard 2: Realtime AI Declarative 3D Rescue BEFORE Out-of-Scope Safety Fuse!
        if oos is not None:
            oos_reason, related_family = oos
            hard_non_rescuable_photo_reasons = {
                "non_math_image",
                "multi_problem_detected",
                "multiple_problems_in_single_crop",
                "vlm_not_configured_for_image",
                "non_integer_discrete_count",
                "advanced_higher_math_out_of_elementary_scope",
            }
            has_real_img_for_rescue = (
                isinstance(image_raw, str) and _has_real_image_payload(image_raw)
            ) or (self.vlm_adapter._uses_custom_transport and vlm_res.provider != "offline_stub")
            if (
                mock_vlm_payload is None
                and has_real_img_for_rescue
                and oos_reason not in hard_non_rescuable_photo_reasons
                and not oos_reason.startswith("insufficient_motion_conditions")
            ):
                rt_vlm_solved = self._try_realtime_declarative_solve(
                    session_id=session_id,
                    client_id=client_id,
                    client_seq_id=client_seq_id,
                    image_raw=image_raw if isinstance(image_raw, str) else None,
                    img_bytes=img_bytes,
                    stem_text=effective_stem,
                    t0=t0,
                    route_label="VLM_SOLVED",
                )
                if rt_vlm_solved is not None:
                    return rt_vlm_solved

            latency_ms = (time.perf_counter() - t0) * 1000.0
            self._store_isolated_session(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                route_path="OUT_OF_SCOPE",
                img_bytes=img_bytes,
                problem_family="OUT_OF_SCOPE",
                params={},
                confidence=effective_confidence,
                uncertain_field=None,
                matched_canonical_id=None,
                vlm_provider=vlm_res.provider,
                input_tokens=vlm_res.input_tokens,
                output_tokens=vlm_res.output_tokens,
                latency_ms=latency_ms,
                stem_text=effective_stem,
            )
            self._bump_route_counter("OUT_OF_SCOPE")
            oos_vlm_msg = _build_out_of_scope_ui_message(oos_reason)
            self.error_logger.log_event(
                level="WARN",
                source="solver_fuse",
                route_or_engine=related_family or effective_family or "OUT_OF_SCOPE",
                code=oos_reason,
                message=oos_vlm_msg,
                stem_preview=effective_stem,
                detail=f"provider={vlm_res.provider}; text_fallback={text_fallback_used}",
            )
            return 200, {
                "status": "FUSED_OUT_OF_SCOPE",
                "route_path": "OUT_OF_SCOPE",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "stem_text": effective_stem,
                "problem_family": "OUT_OF_SCOPE",
                "out_of_scope_reason": oos_reason,
                "ui_message": oos_vlm_msg,
                "recommended_course": self._build_recommended_course(
                    related_family,
                    stem_hint=effective_stem,
                ),
                "solution": None,
                "telemetry": {
                    "vlm_called": True,
                    "vlm_provider": vlm_res.provider,
                    "text_fallback_used": text_fallback_used,
                    "input_tokens": vlm_res.input_tokens,
                    "output_tokens": vlm_res.output_tokens,
                    "stripped_forbidden_keys": vlm_res.stripped_forbidden_keys,
                    "latency_ms": round(latency_ms, 2),
                },
            }

        family = effective_family

        # Guard 3: Per-Engine Pause / Rollback Switch
        with self._lock:
            flag = dict(self.engine_flags[family])
        if not flag["is_enabled"]:
            latency_ms = (time.perf_counter() - t0) * 1000.0
            self._bump_route_counter("ENGINE_PAUSED")
            return 200, {
                "status": "ENGINE_PAUSED",
                "route_path": "ENGINE_PAUSED",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "stem_text": effective_stem,
                "problem_family": family,
                "ui_message": "目前无法还原这道题（该题型引擎已临时暂停回滚），可主动打开已审核标准课学习。",
                "pause_reason": flag["reason"],
                "recommended_course": self._build_recommended_course(family, stem_hint=effective_stem),
                "solution": None,
                "telemetry": {
                    "vlm_called": True,
                    "vlm_provider": vlm_res.provider,
                    "text_fallback_used": text_fallback_used,
                    "input_tokens": vlm_res.input_tokens,
                    "output_tokens": vlm_res.output_tokens,
                    "latency_ms": round(latency_ms, 2),
                },
            }

        # Tier 2.5: Low Confidence (< 0.85) or Explicit Uncertain Field -> 1-Second Micro-Confirmation
        if effective_confidence < CONFIDENCE_CONFIRM_THRESHOLD or effective_uncertain is not None:
            uncertain = dict(effective_uncertain or {})
            uncertain.setdefault("field", "foldIndex" if family == "GRID_FOLD_2D3D" else "totalDistanceM")
            uncertain.setdefault("bbox", [0.35, 0.15, 0.65, 0.85])
            uncertain.setdefault("question", "请确认图中框出位置的条件是否准确？")
            if "suggested_value" not in uncertain and uncertain["field"] in effective_params:
                uncertain["suggested_value"] = effective_params[uncertain["field"]]

            latency_ms = (time.perf_counter() - t0) * 1000.0
            self._store_isolated_session(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                route_path="NEED_CONFIRM",
                img_bytes=img_bytes,
                problem_family=family,
                params=effective_params,
                confidence=effective_confidence,
                uncertain_field=uncertain,
                matched_canonical_id=None,
                vlm_provider=vlm_res.provider,
                input_tokens=vlm_res.input_tokens,
                output_tokens=vlm_res.output_tokens,
                latency_ms=latency_ms,
                stem_text=effective_stem,
                title=effective_title,
            )
            self._bump_route_counter("NEED_CONFIRM")
            return 200, {
                "status": "NEED_CONFIRM",
                "route_path": "NEED_CONFIRM",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "problem_family": family,
                "title": effective_title,
                "stem_text": effective_stem,
                "confidence": effective_confidence,
                "uncertain_field": uncertain,
                "draft_params": effective_params,
                "ui_message": "原图这一处有点拿不准，请点一下确认后再开始演示：",
                "solution": None,
                "telemetry": {
                    "vlm_called": True,
                    "vlm_provider": vlm_res.provider,
                    "text_fallback_used": text_fallback_used,
                    "input_tokens": vlm_res.input_tokens,
                    "output_tokens": vlm_res.output_tokens,
                    "latency_ms": round(latency_ms, 2),
                },
            }

        # Tier 3: Deterministic Isomorphic Solve + Pre-Dispatch Keyframe Invariant Gate
        if pre_solution is not None and pre_invariants is not None:
            solution = pre_solution
            invariants = pre_invariants
        else:
            try:
                solution = solve_by_family(family, effective_params)
                invariants = verify_scene_invariants(family, effective_params, solution, stem_text=effective_stem or "")
            except Exception as exc:
                invariants = {"passed": False, "violations": [str(exc)], "checked_invariants": []}
                solution = {}

        latency_ms = (time.perf_counter() - t0) * 1000.0
        if not invariants["passed"]:
            self._store_isolated_session(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                route_path="INVARIANT_FUSED",
                img_bytes=img_bytes,
                problem_family=family,
                params=effective_params,
                confidence=effective_confidence,
                uncertain_field=None,
                matched_canonical_id=None,
                vlm_provider=vlm_res.provider,
                input_tokens=vlm_res.input_tokens,
                output_tokens=vlm_res.output_tokens,
                latency_ms=latency_ms,
                stem_text=effective_stem,
                title=effective_title,
            )
            self._bump_route_counter("INVARIANT_FUSED")
            self.error_logger.log_event(
                level="WARN",
                source="solver_fuse",
                route_or_engine=family,
                code="invariant_fused",
                message="拍题关键状态几何/算术不变量校验未通过，已安全熔断",
                stem_preview=effective_stem,
                detail="; ".join(str(x) for x in (invariants.get("violations") or [])),
            )
            return 200, {
                "status": "FUSED_INVARIANT_FAILURE",
                "route_path": "INVARIANT_FUSED",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "stem_text": effective_stem,
                "problem_family": family,
                "invariants": invariants,
                "ui_message": "目前无法还原这道题（关键状态几何校验未通过），可打开相关标准课程。",
                "recommended_course": self._build_recommended_course(family, stem_hint=effective_stem),
                "solution": None,
                "telemetry": {
                    "vlm_called": True,
                    "vlm_provider": vlm_res.provider,
                    "text_fallback_used": text_fallback_used,
                    "input_tokens": vlm_res.input_tokens,
                    "output_tokens": vlm_res.output_tokens,
                    "latency_ms": round(latency_ms, 2),
                },
            }

        _sync_declarative_solution_into_params(effective_params, solution)
        if not effective_title and isinstance(solution.get("title"), str) and solution["title"].strip():
            effective_title = solution["title"].strip()

        self._store_isolated_session(
            session_id=session_id,
            client_id=client_id,
            client_seq_id=client_seq_id,
            route_path="VLM_SOLVED",
            img_bytes=img_bytes,
            problem_family=family,
            params=effective_params,
            confidence=effective_confidence,
            uncertain_field=None,
            matched_canonical_id=None,
            vlm_provider=vlm_res.provider,
            input_tokens=vlm_res.input_tokens,
            output_tokens=vlm_res.output_tokens,
            latency_ms=latency_ms,
            stem_text=effective_stem,
            title=effective_title,
        )
        vlm_params = dict(effective_params) if isinstance(effective_params, dict) else {}
        vlm_solution = dict(solution) if isinstance(solution, dict) else solution
        vlm_mm_spec = self._resolve_or_generate_multimodal_spec(
            stem_text=effective_stem or effective_title or "",
            title=effective_title or "",
            engine_type=family,
            solution=vlm_solution if isinstance(vlm_solution, dict) else None,
            allow_live_ark=(mock_vlm_payload is None),
        )
        vlm_params["multimodalSpec"] = vlm_mm_spec
        if isinstance(vlm_solution, dict):
            vlm_solution["multimodalSpec"] = vlm_mm_spec
        self._bump_route_counter("VLM_SOLVED")
        resp_body: Dict[str, Any] = {
            "status": "OK",
            "route_path": "VLM_SOLVED",
            "session_id": session_id,
            "client_seq_id": client_seq_id,
            "matched_canonical_id": None,
            "matched_item_id": None,
            "stem_text": effective_stem,
            "problem_family": family,
            "confidence": effective_confidence,
            "params": vlm_params,
            "solution": vlm_solution,
            "multimodal_spec": vlm_mm_spec,
            "invariants": invariants,
            "telemetry": {
                "vlm_called": True,
                "vlm_provider": vlm_res.provider,
                "text_fallback_used": text_fallback_used,
                "input_tokens": vlm_res.input_tokens,
                "output_tokens": vlm_res.output_tokens,
                "stripped_forbidden_keys": vlm_res.stripped_forbidden_keys,
                "latency_ms": round(latency_ms, 2),
            },
        }
        if effective_title:
            resp_body["title"] = effective_title
        return 200, resp_body

    # ------------------------------------------------------------------------
    # Endpoint 1B: POST /api/v1/scan/detect-page (Whole-Page Multi-Problem BBox & Pre-Match)
    # ------------------------------------------------------------------------

    @staticmethod
    def is_detect_page_stream_request(
        path: str,
        headers: Optional[Dict[str, str]] = None,
        payload: Optional[Dict[str, Any]] = None,
    ) -> bool:
        """
        Determines whether a `/api/v1/scan/detect-page` request opted into SSE streaming via:
        - query param `?stream=1` / `?stream=true`
        - request header `Accept: text/event-stream`
        - JSON body field `"stream": true`
        """
        parsed_url = urlparse(path or "")
        clean_path = parsed_url.path.rstrip("/") or "/"
        if clean_path != "/api/v1/scan/detect-page":
            return False

        qs = parse_qs(parsed_url.query)
        stream_qs = qs.get("stream")
        if stream_qs and str(stream_qs[0]).strip().lower() in ("1", "true", "yes"):
            return True

        if isinstance(headers, dict):
            for hk, hv in headers.items():
                if str(hk).lower() == "accept" and "text/event-stream" in str(hv).lower():
                    return True

        if isinstance(payload, dict):
            sv = payload.get("stream")
            if sv is True or (isinstance(sv, (int, str)) and str(sv).strip().lower() in ("1", "true", "yes")):
                return True

        return False

    def _finalize_scan_detect_page_result(
        self,
        *,
        t0: float,
        session_id: str,
        client_id: str,
        client_seq_id: int,
        img_bytes: bytes,
        detect_res: Dict[str, Any],
        vlm_called: bool,
        rectification: Optional[Dict[str, Any]] = None,
        rectified_image_base64: Optional[str] = None,
        working_image_raw: Optional[str] = None,
        enhance_scan: bool = True,
        ocr_lines: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        # Guard 2: Drop stale result if a newer client request arrived during inference
        still_latest, latest_after = self._is_still_latest_seq(client_id, client_seq_id)
        default_detect_provider = (
            self.live_3d_generator.default_page_detect_provider()
            if hasattr(self.live_3d_generator, "default_page_detect_provider")
            else "backup_vlm_page_detect"
        )
        vlm_provider = str(
            detect_res.get("vlm_provider")
            or detect_res.get("provider")
            or default_detect_provider
        )
        vision_model = detect_res.get("vision_model") or detect_res.get("model")
        if vision_model is None and vlm_called:
            vision_model = (
                self.live_3d_generator.BAILIAN_PAGE_DETECT_CANDIDATES[0]
                if default_detect_provider == "bailian_qwen_page_detect"
                and hasattr(self.live_3d_generator, "BAILIAN_PAGE_DETECT_CANDIDATES")
                else self.live_3d_generator.FAST_LITE_MODEL
            )
        vision_model_str = str(vision_model) if vision_model is not None else None
        in_tok = int(detect_res.get("input_tokens") or 0)
        out_tok = int(detect_res.get("output_tokens") or 0)
        rect_meta = rectification or {
            "applied": False,
            "enhanced": False,
            "method": "none",
            "quad": None,
            "skew_angle_deg": 0.0,
            "crop_area_ratio": 1.0,
            "latency_ms": 0.0,
        }

        if not still_latest:
            self._bump_route_counter("STALE_DISCARDED")
            return {
                "status": "STALE_DISCARDED",
                "route_path": "STALE_DISCARDED",
                "discarded": True,
                "session_id": session_id,
                "client_id": client_id,
                "client_seq_id": client_seq_id,
                "latest_client_seq_id": latest_after,
                "page_label": None,
                "ui_message": "整页识别期间收到更新的拍题请求，旧页面检测结果已自动丢弃。",
                "problems": [],
                "rectification": rect_meta,
                "telemetry": {
                    "vlm_called": vlm_called,
                    "vlm_provider": vlm_provider,
                    "vision_model": vision_model_str,
                    "input_tokens": in_tok,
                    "output_tokens": out_tok,
                    "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                },
            }

        det_status = str(detect_res.get("status") or "OK").strip().upper()
        raw_boxes = detect_res.get("problems") or []
        if det_status == "NON_MATH" or not raw_boxes:
            reason = str(
                detect_res.get("reason") or "未在图片中识别到数学题目，请对准数学课本或试卷题目重拍。"
            ).strip()
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            self._bump_route_counter("NON_MATH")
            self._store_isolated_session(
                session_id=session_id,
                client_id=client_id,
                client_seq_id=client_seq_id,
                route_path="NON_MATH",
                img_bytes=img_bytes,
                problem_family="OUT_OF_SCOPE",
                params={"problem_count": 0},
                confidence=0.95,
                uncertain_field=None,
                matched_canonical_id=None,
                vlm_provider=vlm_provider,
                input_tokens=in_tok,
                output_tokens=out_tok,
                latency_ms=latency_ms,
                stem_text=None,
            )
            non_math_resp: Dict[str, Any] = {
                "status": "NON_MATH",
                "route_path": "NON_MATH",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "page_label": None,
                "ui_message": reason,
                "problems": [],
                "rectification": rect_meta,
                "telemetry": {
                    "vlm_called": vlm_called,
                    "vlm_provider": vlm_provider,
                    "vision_model": vision_model_str,
                    "input_tokens": in_tok,
                    "output_tokens": out_tok,
                    "latency_ms": latency_ms,
                },
            }
            if rectified_image_base64:
                non_math_resp["rectified_image_base64"] = rectified_image_base64
            return non_math_resp

        # Tier 1 results already carry exact bank linkage & page_label; Tier 2 runs bank pre-match
        if detect_res.get("prematched"):
            enriched_boxes = list(raw_boxes)
            page_label = detect_res.get("page_label")
        else:
            enriched_boxes, page_label = self.question_bank.match_detected_page_boxes(raw_boxes)

        # Stage 2.5: Smart Content-Cluster Cropping, WPS Toolbar Trimming & 1:1 BBox Remapping safety net.
        # Whenever detected problems sit inside wide background (ceiling, laptop bezel, WPS gray/Dock)
        # OR OCR detected top WPS/PDF toolbars / bottom status bars, tightly crop and emit the fresh
        # `rectified_image_base64` in `done`!
        crop_fn = (
            getattr(self.doc_rectifier, "crop_to_detected_problems", None)
            if self.doc_rectifier is not None
            else None
        )
        toolbar_trim_bounds: Optional[Dict[str, float]] = None
        if ocr_lines and enriched_boxes:
            try:
                toolbar_trim_bounds = detect_screen_toolbar_crop_bounds(
                    ocr_lines,
                    problem_boxes=enriched_boxes,
                )
            except Exception:
                toolbar_trim_bounds = None

        if callable(crop_fn) and working_image_raw and enriched_boxes:
            try:
                try:
                    stage25 = crop_fn(
                        working_image_raw,
                        enriched_boxes,
                        rect_meta,
                        enhance_scan=enhance_scan,
                        forced_trim_bounds=toolbar_trim_bounds,
                    )
                except TypeError:
                    try:
                        stage25 = crop_fn(
                            working_image_raw,
                            enriched_boxes,
                            rect_meta,
                            enhance_scan=enhance_scan,
                        )
                    except TypeError:
                        stage25 = crop_fn(working_image_raw, enriched_boxes, rect_meta)
                if (
                    isinstance(stage25, dict)
                    and stage25.get("applied")
                    and stage25.get("remapped_problems")
                    and stage25.get("rectified_image_base64")
                ):
                    enriched_boxes = stage25["remapped_problems"]
                    if isinstance(stage25.get("rectification"), dict):
                        prev_flattened = bool(rect_meta.get("flattened", False))
                        rect_meta = dict(stage25["rectification"])
                        if prev_flattened:
                            rect_meta["flattened"] = True
                        else:
                            rect_meta.setdefault("flattened", False)
                    rectified_image_base64 = str(stage25["rectified_image_base64"])
                    new_bytes = decode_image_bytes(rectified_image_base64)
                    if new_bytes:
                        img_bytes = new_bytes
            except Exception as crop_exc:
                self.error_logger.log_event(
                    level="WARN",
                    source="doc_rectifier",
                    route_or_engine="PAGE_DETECT",
                    code=type(crop_exc).__name__,
                    message="Stage 2.5 题框聚集区智能裁剪异常，已无缝保留原题框与图像",
                    detail=_redact_secret_tokens(f"{type(crop_exc).__name__}: {crop_exc}"),
                )

        route_path = "SINGLE_PROBLEM" if len(enriched_boxes) == 1 else "PAGE_BOXES"
        if route_path == "SINGLE_PROBLEM":
            if enriched_boxes[0].get("matched_bank_item") is not None:
                ui_message = "已定位到 1 道数学题，并匹配到教材精做 3D 场景，点击即可开始讲解！"
            else:
                ui_message = "已定位到 1 道数学题，即将为你生成专属 3D 讲解！"
        else:
            if page_label:
                ui_message = (
                    f"已识别 {page_label} 共 {len(enriched_boxes)} 道题，"
                    "点击照片中任意题框即可开始 3D 讲解！"
                )
            else:
                ui_message = (
                    f"共识别出 {len(enriched_boxes)} 道题，"
                    "点击照片中任意题框即可开始 3D 讲解！"
                )

        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        self._bump_route_counter(route_path)
        self._store_isolated_session(
            session_id=session_id,
            client_id=client_id,
            client_seq_id=client_seq_id,
            route_path=route_path,
            img_bytes=img_bytes,
            problem_family=None,
            params={
                "problem_count": len(enriched_boxes),
                "page_label": page_label,
            },
            confidence=0.96,
            uncertain_field=None,
            matched_canonical_id=(
                enriched_boxes[0]["matched_bank_item"]["id"]
                if len(enriched_boxes) == 1 and enriched_boxes[0].get("matched_bank_item")
                else None
            ),
            vlm_provider=vlm_provider,
            input_tokens=in_tok,
            output_tokens=out_tok,
            latency_ms=latency_ms,
            stem_text=enriched_boxes[0].get("stem_preview") if enriched_boxes else None,
            title=page_label,
        )
        ok_resp: Dict[str, Any] = {
            "status": "OK",
            "route_path": route_path,
            "session_id": session_id,
            "client_seq_id": client_seq_id,
            "page_label": page_label,
            "ui_message": ui_message,
            "problems": enriched_boxes,
            "rectification": rect_meta,
            "telemetry": {
                "vlm_called": vlm_called,
                "vlm_provider": vlm_provider,
                "vision_model": vision_model_str,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "latency_ms": latency_ms,
            },
        }
        if rectified_image_base64:
            ok_resp["rectified_image_base64"] = rectified_image_base64
        return ok_resp

    def iter_scan_detect_page_sse(
        self,
        payload: Dict[str, Any],
    ) -> Iterator[Tuple[str, Dict[str, Any]]]:
        """
        4-Stage Ultra-Fast Whole-Page Detection Generator yielding `(event_name, data_dict)`:
        - Guard 1: Sequence anti-race check (`client_seq_id`).
        - Stage 0 (~10-40ms CPU): Automatic document edge detection, background cropping &
          perspective/skew rectification (`DocumentRectifier`). When applied, yields
          `("rectified", {"rectified_image_base64": ..., "rectification": ...})` immediately
          and feeds the rectified clean page to Tier 1 & Tier 2.
        - Tier 1 (~0.9s, 0 external API): Local RapidOCR textbook instant match + affine projection,
          or crisp printed multi-problem split -> yields `("done", full_response)`.
        - Tier 2 (~1.1s first box, ~2.5s full): Bailian Qwen-VL compact SSE streaming ->
          yields `("box", box_dict)` as each box closes, then `("done", full_response)` with
          reading-order sorting & question-bank pre-matching.
        """
        t0 = time.perf_counter()
        self.cleanup_expired_sessions()

        if not isinstance(payload, dict):
            payload = {}

        client_id = str(payload.get("client_id", "default_client"))
        try:
            client_seq_id = int(payload.get("client_seq_id", 1))
        except (TypeError, ValueError):
            client_seq_id = 1
        session_id = str(uuid.uuid4())

        # Guard 1: Reject stale out-of-order requests BEFORE Stage 0, local OCR, or cloud Vision
        is_fresh, latest_seq = self._check_and_advance_seq(client_id, client_seq_id)
        if not is_fresh:
            self._bump_route_counter("STALE_DISCARDED")
            yield (
                "done",
                {
                    "status": "STALE_DISCARDED",
                    "route_path": "STALE_DISCARDED",
                    "discarded": True,
                    "session_id": session_id,
                    "client_id": client_id,
                    "client_seq_id": client_seq_id,
                    "latest_client_seq_id": latest_seq,
                    "page_label": None,
                    "ui_message": "检测到更新的拍题请求，当前旧页面检测响应已自动丢弃。",
                    "problems": [],
                    "telemetry": {
                        "vlm_called": False,
                        "vlm_provider": "backup_vlm_page_detect",
                        "vision_model": None,
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                    },
                },
            )
            return

        image_raw = payload.get("image_base64") or payload.get("image") or ""
        has_real_img = isinstance(image_raw, str) and _has_real_image_payload(image_raw)
        if not has_real_img:
            yield (
                "done",
                {
                    "status": "ERROR",
                    "route_path": "VLM_NETWORK_ERROR",
                    "session_id": session_id,
                    "client_seq_id": client_seq_id,
                    "page_label": None,
                    "ui_message": "未收到有效的照片数据，请重新拍照或从相册选择清晰的题目图片。",
                    "problems": [],
                    "telemetry": {
                        "vlm_called": False,
                        "vlm_provider": "backup_vlm_page_detect",
                        "vision_model": None,
                        "input_tokens": 0,
                        "output_tokens": 0,
                        "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                    },
                },
            )
            return

        # Stage 0: Automatic document edge detection, UVDoc curved flattening, perspective rectification & scan enhance
        client_rectified = bool(payload.get("client_rectified", False))
        enhance_scan = payload.get("enhance_scan", True) is not False
        flatten_curved = payload.get("flatten_curved", True) is not False
        working_image_for_ocr = image_raw
        working_image_for_vlm = image_raw
        rectified_image_b64: Optional[str] = None
        rectified_event_emitted = False
        rect_meta: Dict[str, Any] = {
            "applied": False,
            "enhanced": False,
            "flattened": False,
            "method": "none",
            "quad": None,
            "skew_angle_deg": 0.0,
            "v_shear_deg": 0.0,
            "crop_area_ratio": 1.0,
            "latency_ms": 0.0,
        }
        if self.doc_rectifier is not None:
            try:
                try:
                    rect_res = self.doc_rectifier.rectify_image(
                        image_raw,
                        client_rectified=client_rectified,
                        enhance_scan=enhance_scan,
                        flatten_curved=flatten_curved,
                        uvdoc_flattener=self.uvdoc_flattener,
                    )
                except TypeError:
                    try:
                        rect_res = self.doc_rectifier.rectify_image(
                            image_raw,
                            client_rectified=client_rectified,
                            enhance_scan=enhance_scan,
                        )
                    except TypeError:
                        rect_res = self.doc_rectifier.rectify_image(image_raw)
                if isinstance(rect_res, dict):
                    rect_meta = {
                        "applied": bool(rect_res.get("applied")),
                        "enhanced": bool(rect_res.get("enhanced", False)),
                        "flattened": bool(rect_res.get("flattened", False)),
                        "method": str(rect_res.get("method") or "none"),
                        "quad": rect_res.get("quad"),
                        "skew_angle_deg": float(rect_res.get("skew_angle_deg") or 0.0),
                        "v_shear_deg": float(rect_res.get("v_shear_deg") or 0.0),
                        "crop_area_ratio": float(rect_res.get("crop_area_ratio") or 1.0),
                        "output_width": rect_res.get("output_width"),
                        "output_height": rect_res.get("output_height"),
                        "latency_ms": float(rect_res.get("latency_ms") or 0.0),
                    }
                    if rect_meta["applied"] and rect_res.get("rectified_image_base64"):
                        rectified_image_b64 = str(rect_res["rectified_image_base64"])
                        working_image_for_ocr = rectified_image_b64
                        working_image_for_vlm = str(
                            rect_res.get("rectified_detect_base64") or rectified_image_b64
                        )
                        still_ok_rect, _ = self._is_still_latest_seq(client_id, client_seq_id)
                        if still_ok_rect:
                            rectified_event_emitted = True
                            yield (
                                "rectified",
                                {
                                    "rectified_image_base64": rectified_image_b64,
                                    "rectification": rect_meta,
                                },
                            )
            except Exception as rect_exc:
                self.error_logger.log_event(
                    level="WARN",
                    source="doc_rectifier",
                    route_or_engine="PAGE_DETECT",
                    code=type(rect_exc).__name__,
                    message="Stage 0 文档自动裁剪透视矫正异常，已无缝回退原图",
                    detail=_redact_secret_tokens(f"{type(rect_exc).__name__}: {rect_exc}"),
                )

        # Avoid duplicating ~100KB `rectified_image_base64` in `event: done` once already streamed
        # via `event: rectified` (non-streaming `handle_scan_detect_page` re-attaches it below).
        # Note: if closed-loop OCR deskew or Stage 2.5 produces a newer image, `done_rectified_b64`
        # is updated so `event: done` ALWAYS delivers the latest straightened/trimmed image!
        done_rectified_b64 = None if rectified_event_emitted else rectified_image_b64

        img_bytes = decode_image_bytes(working_image_for_ocr)
        ocr_lines: List[Dict[str, Any]] = []

        # Tier 1: Local RapidOCR Textbook Page Match / Clean Multi-Problem Split (~0.9s, 0 external API)
        # + Closed-Loop OCR Text-Line Tilt Secondary Straightening (handles tilted cartoon-heavy pages!)
        if self.local_ocr_detector is not None:
            local_res: Optional[Dict[str, Any]] = None
            try:
                uses_default_local_fast = (
                    isinstance(self.local_ocr_detector, LocalOCRPageDetector)
                    and type(self.local_ocr_detector).detect_page_local_fast
                    is LocalOCRPageDetector.detect_page_local_fast
                )
                if uses_default_local_fast:
                    if self.local_ocr_detector.is_available():
                        ocr_t0 = time.perf_counter()
                        ocr_lines = self.local_ocr_detector.run_ocr(working_image_for_ocr)
                        # Once UVDoc curved-page flattening has already run (`flattened=True`), follow
                        # `Processing.swift` (`perspective -> UVDoc -> enhance_page`) strictly and skip
                        # closed-loop OCR deskew/keystone so stylized headings never trigger unwanted re-rotation.
                        if ocr_lines and not bool(rect_meta.get("flattened")):
                            ocr_fan = estimate_ocr_perspective_fan(ocr_lines)
                            straighten_fn = (
                                getattr(self.doc_rectifier, "straighten_image_with_angle", None)
                                if self.doc_rectifier is not None
                                else None
                            )
                            need_v_only_check = (
                                ocr_fan is None
                                and abs(float(rect_meta.get("v_shear_deg") or 0.0)) < 0.1
                                and len(ocr_lines) >= 2
                            )
                            if callable(straighten_fn) and (ocr_fan is not None or need_v_only_check):
                                closed_loop_straightened = False
                                try:
                                    if ocr_fan is not None:
                                        top_arg = float(ocr_fan["top_deg"])
                                        bot_arg = float(ocr_fan["bot_deg"])
                                        mid_arg = float(ocr_fan["mid_deg"])
                                        allow_deshear_arg = True
                                    else:
                                        top_arg = 0.0
                                        bot_arg = 0.0
                                        mid_arg = 0.0
                                        allow_deshear_arg = False
                                    try:
                                        str_res = straighten_fn(
                                            working_image_for_ocr,
                                            forced_h_angle=mid_arg,
                                            top_deg=top_arg,
                                            bot_deg=bot_arg,
                                            allow_deshear=allow_deshear_arg,
                                            enhance_scan=enhance_scan,
                                            prev_rectification=rect_meta,
                                        )
                                    except TypeError:
                                        if ocr_fan is not None:
                                            str_res = straighten_fn(
                                                working_image_for_ocr,
                                                forced_h_angle=mid_arg,
                                                allow_deshear=True,
                                                enhance_scan=enhance_scan,
                                                prev_rectification=rect_meta,
                                            )
                                        else:
                                            str_res = None
                                    if (
                                        isinstance(str_res, dict)
                                        and str_res.get("applied")
                                        and str_res.get("rectified_image_base64")
                                    ):
                                        rectified_image_b64 = str(str_res["rectified_image_base64"])
                                        working_image_for_ocr = rectified_image_b64
                                        working_image_for_vlm = str(
                                            str_res.get("rectified_detect_base64")
                                            or rectified_image_b64
                                        )
                                        if isinstance(str_res.get("rectification"), dict):
                                            rect_meta = str_res["rectification"]
                                        new_ocr_bytes = decode_image_bytes(working_image_for_ocr)
                                        if new_ocr_bytes:
                                            img_bytes = new_ocr_bytes
                                        closed_loop_straightened = True
                                except Exception as str_exc:
                                    self.error_logger.log_event(
                                        level="WARN",
                                        source="doc_rectifier",
                                        route_or_engine="PAGE_DETECT",
                                        code=type(str_exc).__name__,
                                        message="RapidOCR 闭环二次拉正异常，已无缝保留原检测流程",
                                        detail=_redact_secret_tokens(
                                            f"{type(str_exc).__name__}: {str_exc}"
                                        ),
                                    )

                                if closed_loop_straightened and rectified_image_b64:
                                    # Immediately push the newly straightened base image via `event: rectified`
                                    # BEFORE re-OCR or Tier 2 VLM streaming so the frontend never draws
                                    # straightened boxes over the old tilted background (zero brief misalignment!).
                                    still_ok_rect2, _ = self._is_still_latest_seq(client_id, client_seq_id)
                                    if still_ok_rect2:
                                        rectified_event_emitted = True
                                        done_rectified_b64 = None
                                        yield (
                                            "rectified",
                                            {
                                                "rectified_image_base64": rectified_image_b64,
                                                "rectification": rect_meta,
                                            },
                                        )
                                    else:
                                        done_rectified_b64 = rectified_image_b64
                                    # Re-run RapidOCR on the leveled image for exact 1:1 box alignment
                                    re_ocr_lines = self.local_ocr_detector.run_ocr(
                                        working_image_for_ocr
                                    )
                                    if re_ocr_lines:
                                        ocr_lines = re_ocr_lines

                            local_res = self.local_ocr_detector.detect_page_from_ocr_lines(
                                ocr_lines,
                                self.question_bank,
                                t0=ocr_t0,
                            )
                else:
                    local_res = self.local_ocr_detector.detect_page_local_fast(
                        working_image_for_ocr, self.question_bank
                    )
                    if isinstance(local_res, dict) and isinstance(local_res.get("ocr_lines"), list):
                        ocr_lines = local_res["ocr_lines"]
            except Exception as local_exc:
                local_res = None
                self.error_logger.log_event(
                    level="WARN",
                    source="local_ocr",
                    route_or_engine="PAGE_DETECT",
                    code=type(local_exc).__name__,
                    message="本地 RapidOCR 页面快检异常，已无缝降级云端视觉模型",
                    detail=_redact_secret_tokens(f"{type(local_exc).__name__}: {local_exc}"),
                )
            if (
                isinstance(local_res, dict)
                and str(local_res.get("status") or "").upper() == "OK"
                and local_res.get("problems")
            ):
                final_local = self._finalize_scan_detect_page_result(
                    t0=t0,
                    session_id=session_id,
                    client_id=client_id,
                    client_seq_id=client_seq_id,
                    img_bytes=img_bytes,
                    detect_res=local_res,
                    vlm_called=False,
                    rectification=rect_meta,
                    rectified_image_base64=done_rectified_b64,
                    working_image_raw=working_image_for_ocr,
                    enhance_scan=enhance_scan,
                    ocr_lines=ocr_lines,
                )
                yield ("done", final_local)
                return

        # Tier 2: Cloud Vision Compact SSE (Alibaba Bailian Qwen3.8-flash/Qwen3-VL primary)
        is_page_det_configured = (
            self.live_3d_generator.is_page_detect_configured()
            if hasattr(self.live_3d_generator, "is_page_detect_configured")
            else self.live_3d_generator.is_configured()
        )
        default_det_provider = (
            self.live_3d_generator.default_page_detect_provider()
            if hasattr(self.live_3d_generator, "default_page_detect_provider")
            else "backup_vlm_page_detect"
        )
        default_det_model = (
            self.live_3d_generator.BAILIAN_PAGE_DETECT_CANDIDATES[0]
            if default_det_provider == "bailian_qwen_page_detect"
            and hasattr(self.live_3d_generator, "BAILIAN_PAGE_DETECT_CANDIDATES")
            else self.live_3d_generator.FAST_LITE_MODEL
        )
        if not is_page_det_configured:
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            self._bump_route_counter("VLM_NETWORK_ERROR")
            self.error_logger.log_event(
                level="ERROR",
                source="vlm",
                route_or_engine="PAGE_DETECT",
                code="page_detect_not_configured",
                message="视觉定位 API Key（DASHSCOPE_API_KEY）未配置，无法执行整页多题定位检测",
                detail="DASHSCOPE_API_KEY missing during /api/v1/scan/detect-page",
            )
            unconf_resp: Dict[str, Any] = {
                "status": "ERROR",
                "route_path": "VLM_NETWORK_ERROR",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "page_label": None,
                "ui_message": "云端视觉识别服务暂未配置，请检查 DASHSCOPE_API_KEY 或稍后重试。",
                "problems": [],
                "rectification": rect_meta,
                "telemetry": {
                    "vlm_called": False,
                    "vlm_provider": default_det_provider,
                    "vision_model": None,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "latency_ms": latency_ms,
                },
            }
            if done_rectified_b64:
                unconf_resp["rectified_image_base64"] = done_rectified_b64
            yield ("done", unconf_resp)
            return

        detect_res: Optional[Dict[str, Any]] = None
        try:
            for evt_type, evt_data in self.live_3d_generator.detect_page_problems_stream(
                working_image_for_vlm
            ):
                if evt_type == "box":
                    still_ok, _ = self._is_still_latest_seq(client_id, client_seq_id)
                    if still_ok:
                        yield ("box", evt_data)
                elif evt_type == "final":
                    detect_res = evt_data
            if detect_res is None:
                raise RuntimeError("Page problem detection stream ended without final result")
        except Exception as det_exc:
            safe_err = _redact_secret_tokens(f"{type(det_exc).__name__}: {det_exc}")
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            self._bump_route_counter("VLM_NETWORK_ERROR")
            self.error_logger.log_event(
                level="ERROR",
                source="vlm",
                route_or_engine="PAGE_DETECT",
                code=type(det_exc).__name__,
                message="整页多题视觉定位检测调用失败",
                detail=safe_err,
            )
            err_resp: Dict[str, Any] = {
                "status": "ERROR",
                "route_path": "VLM_NETWORK_ERROR",
                "session_id": session_id,
                "client_seq_id": client_seq_id,
                "page_label": None,
                "ui_message": "整页定位网络开小差了，请点击重试或直接手动框选单道题目。",
                "problems": [],
                "rectification": rect_meta,
                "telemetry": {
                    "vlm_called": True,
                    "vlm_provider": default_det_provider,
                    "vision_model": default_det_model,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "latency_ms": latency_ms,
                },
            }
            if done_rectified_b64:
                err_resp["rectified_image_base64"] = done_rectified_b64
            yield ("done", err_resp)
            return

        final_resp = self._finalize_scan_detect_page_result(
            t0=t0,
            session_id=session_id,
            client_id=client_id,
            client_seq_id=client_seq_id,
            img_bytes=img_bytes,
            detect_res=detect_res,
            vlm_called=True,
            rectification=rect_meta,
            rectified_image_base64=done_rectified_b64,
            working_image_raw=working_image_for_ocr,
            enhance_scan=enhance_scan,
            ocr_lines=ocr_lines,
        )
        yield ("done", final_resp)

    def handle_scan_detect_quad(self, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        """
        Endpoint `POST /api/v1/scan/detect-quad`:
        Fast document 4-corner detection for frontend `PageCornerAdjuster.tsx`.
        Returns `{ status, detected_quad, quad_confidence, method, latency_ms }`.
        """
        t0 = time.perf_counter()
        if not isinstance(payload, dict):
            return 400, {
                "status": "ERROR",
                "detected_quad": None,
                "quad_confidence": 0.0,
                "method": "invalid_payload",
                "latency_ms": 0.0,
                "error": "JSON object payload required",
            }
        image_raw = payload.get("image_base64") or payload.get("image") or ""
        if not isinstance(image_raw, str) or not _has_real_image_payload(image_raw):
            return 400, {
                "status": "ERROR",
                "detected_quad": None,
                "quad_confidence": 0.0,
                "method": "missing_image",
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                "error": "Valid image_base64 is required",
            }

        detect_fn = (
            getattr(self.doc_rectifier, "detect_quad", None)
            if self.doc_rectifier is not None
            else None
        )
        if not callable(detect_fn):
            return 200, {
                "status": "OK",
                "detected_quad": None,
                "quad_confidence": 0.0,
                "method": "unavailable",
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }

        try:
            res = detect_fn(image_raw)
            if isinstance(res, dict):
                return 200, {
                    "status": str(res.get("status") or "OK"),
                    "detected_quad": res.get("detected_quad"),
                    "quad_confidence": float(res.get("quad_confidence") or 0.0),
                    "method": str(res.get("method") or "unknown"),
                    "latency_ms": float(res.get("latency_ms") or round((time.perf_counter() - t0) * 1000.0, 2)),
                }
        except Exception as exc:
            self.error_logger.log_event(
                level="WARN",
                source="doc_rectifier",
                route_or_engine="POST /api/v1/scan/detect-quad",
                code=type(exc).__name__,
                message="文档四角检测异常，已安全返回空框交由用户手动确认",
                detail=_redact_secret_tokens(f"{type(exc).__name__}: {exc}"),
            )

        return 200, {
            "status": "OK",
            "detected_quad": None,
            "quad_confidence": 0.0,
            "method": "error_fallback",
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    def handle_scan_detect_page(self, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        final_resp: Optional[Dict[str, Any]] = None
        streamed_rectified_b64: Optional[str] = None
        for evt_name, evt_data in self.iter_scan_detect_page_sse(payload):
            if evt_name == "rectified" and isinstance(evt_data, dict):
                raw_rb64 = evt_data.get("rectified_image_base64")
                if isinstance(raw_rb64, str) and raw_rb64:
                    streamed_rectified_b64 = raw_rb64
            elif evt_name == "done":
                final_resp = evt_data
        if final_resp is None:
            return 500, {"status": "ERROR", "error": "Empty detect-page response"}
        if (
            streamed_rectified_b64
            and "rectified_image_base64" not in final_resp
            and final_resp.get("status") != "STALE_DISCARDED"
        ):
            final_resp["rectified_image_base64"] = streamed_rectified_b64
        return 200, final_resp

    # ------------------------------------------------------------------------
    # Endpoint 2: POST /api/v1/scan/confirm (Zero VLM Call, <5ms Deterministic Solve)
    # ------------------------------------------------------------------------

    def handle_scan_confirm(self, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        t0 = time.perf_counter()
        session_id = str(payload.get("session_id", ""))
        field_name = payload.get("field") or payload.get("confirmed_field")
        confirmed_value = payload.get("value") if "value" in payload else payload.get("confirmed_value")

        if not session_id or not field_name:
            return 400, {
                "status": "ERROR",
                "error": "session_id and field (or confirmed_field) are required",
            }

        with self._lock:
            session = self.scan_sessions.get(session_id)
            if session is None:
                return 404, {
                    "status": "ERROR",
                    "error": f"Scan session {session_id} not found or already expired",
                }
            if time.time() > float(session["expires_at_ts"]):
                self.cleanup_expired_sessions()
                return 410, {
                    "status": "ERROR",
                    "error": f"Scan session {session_id} has expired",
                }

            client_id = str(payload.get("client_id", session["client_id"]))
            if "client_seq_id" in payload:
                seq_id = int(payload["client_seq_id"])
                is_fresh, latest_seq = self._check_and_advance_seq(client_id, seq_id)
                if not is_fresh:
                    self._bump_route_counter("STALE_DISCARDED")
                    return 200, {
                        "status": "STALE_DISCARDED",
                        "route_path": "STALE_DISCARDED",
                        "discarded": True,
                        "client_id": client_id,
                        "client_seq_id": seq_id,
                        "latest_client_seq_id": latest_seq,
                        "solution": None,
                    }

            family = str(session["problem_family"])
            flag = dict(self.engine_flags.get(family, {"is_enabled": False, "reason": "unknown_engine"}))
            updated_params = dict(session["params"])
            updated_params[str(field_name)] = confirmed_value
            session_title = session.get("title")
            session_stem = session.get("stem_text")

        if not flag["is_enabled"]:
            self._bump_route_counter("ENGINE_PAUSED")
            return 200, {
                "status": "ENGINE_PAUSED",
                "route_path": "ENGINE_PAUSED",
                "session_id": session_id,
                "problem_family": family,
                "pause_reason": flag["reason"],
                "recommended_course": self._build_recommended_course(family),
                "solution": None,
            }

        # Re-check scope & invariants purely deterministically — NEVER call VLM a second time!
        oos = self._validate_scope_rules(family, updated_params, None, None, family)
        if oos is not None:
            oos_reason, related_family = oos
            self._bump_route_counter("OUT_OF_SCOPE")
            return 200, {
                "status": "FUSED_OUT_OF_SCOPE",
                "route_path": "OUT_OF_SCOPE",
                "session_id": session_id,
                "out_of_scope_reason": oos_reason,
                "recommended_course": self._build_recommended_course(related_family),
                "solution": None,
                "telemetry": {
                    "vlm_called": False,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "latency_ms": round((time.perf_counter() - t0) * 1000.0, 3),
                },
            }

        try:
            solution = solve_by_family(family, updated_params)
            invariants = verify_scene_invariants(family, updated_params, solution)
        except Exception as exc:
            invariants = {"passed": False, "violations": [str(exc)], "checked_invariants": []}
            solution = {}

        latency_ms = (time.perf_counter() - t0) * 1000.0
        if not invariants["passed"]:
            self._bump_route_counter("INVARIANT_FUSED")
            return 200, {
                "status": "FUSED_INVARIANT_FAILURE",
                "route_path": "INVARIANT_FUSED",
                "session_id": session_id,
                "problem_family": family,
                "invariants": invariants,
                "recommended_course": self._build_recommended_course(family),
                "solution": None,
                "telemetry": {
                    "vlm_called": False,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "latency_ms": round(latency_ms, 3),
                },
            }

        with self._lock:
            if session_id in self.scan_sessions:
                self.scan_sessions[session_id]["params"] = updated_params
                self.scan_sessions[session_id]["uncertain_field"] = None
                self.scan_sessions[session_id]["confidence"] = 1.0
                self.scan_sessions[session_id]["route_path"] = "CONFIRMED_SOLVED"

        conf_params = dict(updated_params) if isinstance(updated_params, dict) else {}
        conf_solution = dict(solution) if isinstance(solution, dict) else solution
        conf_mm_spec = self._resolve_or_generate_multimodal_spec(
            stem_text=session_stem or session_title or "",
            title=session_title or "",
            engine_type=family,
            solution=conf_solution if isinstance(conf_solution, dict) else None,
            allow_live_ark=False,
        )
        conf_params["multimodalSpec"] = conf_mm_spec
        if isinstance(conf_solution, dict):
            conf_solution["multimodalSpec"] = conf_mm_spec
        self._bump_route_counter("CONFIRMED_SOLVED")
        return 200, {
            "status": "OK",
            "route_path": "CONFIRMED_SOLVED",
            "session_id": session_id,
            "problem_family": family,
            "title": session_title,
            "stem_text": session_stem,
            "confirmed_field": field_name,
            "confirmed_value": confirmed_value,
            "params": conf_params,
            "solution": conf_solution,
            "multimodal_spec": conf_mm_spec,
            "invariants": invariants,
            "telemetry": {
                "vlm_called": False,
                "vlm_provider": None,
                "input_tokens": 0,
                "output_tokens": 0,
                "latency_ms": round(latency_ms, 3),
            },
        }

    # ------------------------------------------------------------------------
    # Endpoint 3: GET & POST /api/v1/feedback & Short-Lived Session Auto-Cleanup
    # ------------------------------------------------------------------------

    def handle_feedback(self, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        session_id = payload.get("session_id") or payload.get("sessionId")
        canonical_item_id = (
            payload.get("canonical_item_id")
            or payload.get("problemId")
            or payload.get("problem_id")
            or payload.get("item_id")
        )
        categories = payload.get("categories")
        if isinstance(categories, list) and categories:
            default_issue = ",".join(str(c) for c in categories)
        else:
            default_issue = "wrong_recognition_or_explanation"
            categories = [str(payload.get("issue_type", default_issue))]

        issue_type = str(payload.get("issue_type") or default_issue)
        comment = str(payload.get("comment") if "comment" in payload else payload.get("note", "")).strip()
        problem_title = str(payload.get("problemTitle") or payload.get("problem_title") or "").strip()
        engine_type = str(payload.get("engineType") or payload.get("engine_type") or "").strip()
        tutor_mode = str(payload.get("tutorMode") or payload.get("tutor_mode") or "explain").strip()
        step_index = int(payload.get("stepIndex") if "stepIndex" in payload else payload.get("step_index", 0))
        guardian_authorized = bool(payload.get("guardian_authorized_for_qa", False))

        if not session_id and not canonical_item_id:
            return 400, {
                "status": "ERROR",
                "error": "Either session_id or canonical_item_id (or problemId) must be provided for feedback",
            }

        feedback_id = f"fb_{uuid.uuid4().hex[:12]}"
        record = {
            "feedback_id": feedback_id,
            "session_id": session_id,
            "canonical_item_id": canonical_item_id,
            "problem_id": canonical_item_id or session_id,
            "problem_title": problem_title,
            "engine_type": engine_type,
            "tutor_mode": tutor_mode,
            "step_index": step_index,
            "categories": categories,
            "issue_type": issue_type,
            "comment": comment,
            "guardian_authorized_for_qa": guardian_authorized,
            "isolated_from_shared_bank": True,
            "qa_review_queue_status": (
                "QUEUED_DEIDENTIFIED_QA" if guardian_authorized else "ISOLATED_SHORT_TERM_ONLY"
            ),
            "created_at": str(payload.get("createdAt") or _utc_iso()),
        }
        with self._lock:
            self.feedback_records.append(record)
        self.error_logger.log_feedback(record)

        return 200, {
            "status": "OK",
            "feedback_id": feedback_id,
            "isolated_from_shared_bank": True,
            "qa_review_queue_status": record["qa_review_queue_status"],
            "message": "感谢反馈！该题记录已独立登记，教研团队将复核关键画面与规则。",
        }

    def get_feedback_list(self, limit: int = 50) -> Dict[str, Any]:
        """Returns recent single-problem error feedback records & aggregated counts (`GET /api/v1/feedback`)."""
        safe_limit = max(1, min(500, int(limit)))
        with self._lock:
            total = len(self.feedback_records)
            recent = [dict(r) for r in reversed(self.feedback_records[-safe_limit:])]
            by_issue: Dict[str, int] = {}
            by_engine: Dict[str, int] = {}
            by_queue: Dict[str, int] = {}
            for r in self.feedback_records:
                it = str(r.get("issue_type") or "unknown")
                by_issue[it] = by_issue.get(it, 0) + 1
                et = str(r.get("engine_type") or "UNSPECIFIED")
                by_engine[et] = by_engine.get(et, 0) + 1
                qs = str(r.get("qa_review_queue_status") or "ISOLATED_SHORT_TERM_ONLY")
                by_queue[qs] = by_queue.get(qs, 0) + 1

        return {
            "status": "ok",
            "total_count": total,
            "returned_count": len(recent),
            "by_issue_type": by_issue,
            "by_engine_type": by_engine,
            "by_qa_queue_status": by_queue,
            "items": recent,
            "records": recent,
        }

    def cleanup_expired_sessions(self, now_ts: Optional[float] = None) -> Dict[str, Any]:
        """
        Purges expired short-lived homework scan sessions & temporary raw crop objects,
        strictly maintaining physical isolation from `canonical_items` (Spec Section 5).
        """
        cutoff = time.time() if now_ts is None else float(now_ts)
        purged_sessions: List[str] = []
        purged_crops: List[str] = []

        with self._lock:
            expired_ids = [
                sid
                for sid, sess in self.scan_sessions.items()
                if float(sess.get("expires_at_ts", 0.0)) <= cutoff
            ]
            for sid in expired_ids:
                sess = self.scan_sessions.pop(sid, None)
                purged_sessions.append(sid)
                if sess and sess.get("temp_crop_object_key"):
                    key = sess["temp_crop_object_key"]
                    if key in self.temp_crop_store:
                        self.temp_crop_store.pop(key, None)
                        purged_crops.append(key)

            orphan_keys = [
                k
                for k, meta in self.temp_crop_store.items()
                if float(meta.get("expires_at_ts", 0.0)) <= cutoff
            ]
            for k in orphan_keys:
                self.temp_crop_store.pop(k, None)
                purged_crops.append(k)

            return {
                "status": "OK",
                "purged_session_count": len(purged_sessions),
                "purged_crop_count": len(purged_crops),
                "remaining_sessions_count": len(self.scan_sessions),
                "remaining_crops_count": len(self.temp_crop_store),
                "canonical_bank_intact_count": len(self.canonical_items),
            }

    # ------------------------------------------------------------------------
    # Endpoint 4: GET /api/v1/tts?text=...&voice=xiaoxiao|yunxi (Audio Binary)
    # & Endpoint 5: POST /api/v1/practice/similar (Real Consolidation Variant)
    # ------------------------------------------------------------------------

    def _check_admin_auth(
        self,
        headers: Optional[Dict[str, str]] = None,
        client_ip: Optional[str] = None,
    ) -> Optional[Tuple[int, Dict[str, Any]]]:
        """
        Fail-closed admin authentication guard for admin & ops endpoints:
        - When `POPBOOK_ADMIN_TOKEN` is configured, strictly verifies `Authorization: Bearer <token>`
          or `X-Admin-Token: <token>` using constant-time `hmac.compare_digest` (even on loopback!).
        - When `POPBOOK_ADMIN_TOKEN` is unset:
          * NEVER grants loopback exemption if ANY proxy forwarding header (`X-Forwarded-For`,
            `X-Real-IP`, `Forwarded`) is present — completely blocks header-spoofing & reverse-proxy bypass!
          * Rejects if `POPBOOK_ALLOW_UNAUTH_LOCAL_ADMIN=0`.
          * Allows ONLY direct in-process unit test calls (`headers is None and client_ip is None`)
            or direct non-proxied local loopback socket connections (`client_ip in 127.0.0.1 / ::1`).
        """
        expected = str(os.environ.get("POPBOOK_ADMIN_TOKEN") or "").strip()
        if expected:
            auth_hdr = _get_header_ci(headers, "authorization")
            cand = ""
            if auth_hdr.lower().startswith("bearer "):
                cand = auth_hdr[7:].strip()
            if not cand:
                cand = _get_header_ci(headers, "x-admin-token")
            if not cand or not hmac.compare_digest(cand.encode("utf-8"), expected.encode("utf-8")):
                return 401, {"status": "ERROR", "error": "admin_auth_required"}
            return None

        # Any proxy forwarding header present -> NEVER exempt as local loopback!
        if _has_proxy_forwarding_headers(headers):
            return 401, {"status": "ERROR", "error": "admin_auth_required"}

        if os.environ.get("POPBOOK_ALLOW_UNAUTH_LOCAL_ADMIN") == "0":
            return 401, {"status": "ERROR", "error": "admin_auth_required"}

        # Token not configured -> allow direct in-process tests or genuine non-proxied loopback socket only
        if headers is None and client_ip is None:
            return None
        sock_ip = str(client_ip or "").strip()
        if sock_ip and _is_loopback_ip(sock_ip):
            return None
        return 401, {"status": "ERROR", "error": "admin_auth_required"}

    def _check_rate_limit(
        self,
        method_up: str,
        clean_path: str,
        headers: Optional[Dict[str, str]] = None,
        client_ip: Optional[str] = None,
    ) -> Optional[Tuple[int, Dict[str, Any], int]]:
        """
        Per-IP sliding-window rate limiter + global daily AI budget check:
        - AI endpoints (`scan/solve`, `scan/detect-page`, `practice/similar`): 15 req/60s per IP + daily budget
        - TTS endpoints (`/api/tts`, `/api/v1/tts`): 60 req/60s per IP
        - User feedback (`POST /api/v1/feedback`): 10 req/60s per IP
        - Client error log (`POST /api/v1/logs/client-error`): 30 req/60s per IP
        """
        if self.rate_limit_enabled is False:
            return None

        bucket: Optional[str] = None
        if method_up == "POST" and clean_path in (
            "/api/v1/scan/solve",
            "/api/v1/scan/detect-page",
            "/api/v1/practice/similar",
            "/api/v1/v31/lesson/stage0",
            "/api/v1/v31/lesson/generate",
        ):
            bucket = "ai"
        elif method_up in ("GET", "HEAD") and clean_path in ("/api/v1/tts", "/api/tts"):
            bucket = "tts"
        elif method_up == "POST" and clean_path in ("/api/v1/feedback", "/api/v1/v31/lesson/feedback"):
            bucket = "feedback"
        elif method_up == "POST" and clean_path == "/api/v1/logs/client-error":
            bucket = "client_log"

        if bucket is None:
            return None

        eff_ip = _extract_client_ip(headers, remote_addr=client_ip)
        if self.rate_limit_enabled is None:
            # Auto mode: enforce for all non-loopback/proxied traffic (and loopback when opted-in via env)
            if not eff_ip:
                return None
            if _is_loopback_ip(eff_ip) and os.environ.get("POPBOOK_RATE_LIMIT_LOOPBACK") != "1":
                return None
        else:
            # Explicitly enabled (`rate_limit_enabled=True`) -> limit all clients including loopback
            eff_ip = eff_ip or "127.0.0.1"

        allowed, reason, retry_sec = self.rate_limiter.check_and_record(bucket, eff_ip)
        if not allowed:
            return (
                429,
                {
                    "status": "ERROR",
                    "error": reason or "rate_limit_exceeded",
                    "ui_message": "请求有点太频繁啦，休息几秒钟再试哦！",
                    "retry_after_sec": retry_sec,
                },
                retry_sec,
            )
        return None

    def handle_practice_similar(self, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        try:
            return self._handle_practice_similar_once(payload)
        except Exception:
            if not isinstance(payload, dict):
                return 400, {"status": "ERROR", "error": "JSON object payload required"}
            stem = str(payload.get("stem") or payload.get("stem_text") or payload.get("stemText") or "").strip()
            if not stem:
                return 400, {"status": "ERROR", "error": "Field 'stem' is required"}
            fallback = _build_offline_similar_practice_spec(stem, orig_title=str(payload.get("title") or ""))
            return self._handle_practice_similar_once(payload, offline_spec=fallback)

    def _handle_practice_similar_once(self, payload: Dict[str, Any],
                                      offline_spec: Optional[Dict[str, Any]] = None) -> Tuple[int, Dict[str, Any]]:
        """
        POST /api/v1/practice/similar:
        Generates a genuinely new consolidation practice question (different numbers + different life scenario)
        for the same math concept, returning a validated `MultimodalLessonSpec` + `problem_item`
        (aligned 1:1 with frontend `followUpQuiz`, `socratic_quiz`, and 4-step `acts`).
        """
        if not isinstance(payload, dict):
            return 400, {"status": "ERROR", "error": "JSON object payload required"}
        stem = str(
            payload.get("stem") or payload.get("stem_text") or payload.get("stemText") or ""
        ).strip()
        if not stem:
            return 400, {"status": "ERROR", "error": "Field 'stem' is required"}
        title = str(payload.get("title") or "").strip()
        render_mode = str(payload.get("render_mode") or payload.get("renderMode") or "").strip()
        subtype = str(payload.get("subtype") or "").strip()

        if offline_spec is not None:
            spec = validate_and_normalize_multimodal_spec(offline_spec)
            tel = {"provider": "offline_variant", "ok": True}
        elif callable(self.similar_practice_generator):
            spec, tel = self.similar_practice_generator(
                stem,
                title=title,
                render_mode=render_mode,
                subtype=subtype,
            )
            spec = validate_and_normalize_multimodal_spec(spec)
        else:
            spec, tel = generate_similar_practice_spec_via_llm(
                stem,
                title=title,
                render_mode=render_mode,
                subtype=subtype,
                allow_live_llm=self._can_call_live_solver_llm(),
                timeout=18.0,
                max_tokens=1600,
            )

        tg = spec.get("thinking_guide") if isinstance(spec.get("thinking_guide"), dict) else {}
        deriv = tg.get("step3_derivation") if isinstance(tg.get("step3_derivation"), list) else []
        sq = spec.get("socratic_quiz") if isinstance(spec.get("socratic_quiz"), dict) else {}
        q_prompt = str(sq.get("question") or f"这道「{spec['title'][:12]}」的答案是？")
        q_options = [str(o).strip() for o in (sq.get("options") or [spec["answer"]]) if str(o).strip()] or [spec["answer"]]
        q_answer = str(sq.get("answer") or q_options[0])
        q_correct_idx = 0
        for idx_opt, opt_text in enumerate(q_options):
            if opt_text == q_answer or opt_text.replace(" ", "") == q_answer.replace(" ", ""):
                q_correct_idx = idx_opt
                break
        q_expl = str(sq.get("explanation") or sq.get("hint") or f"依据 {spec['formula_summary']}。")
        q_hint = str(sq.get("hint") or sq.get("explanation") or f"再结合题目关键数字算一算哦！")
        follow_up_quiz = {
            "prompt": q_prompt,
            "question": q_prompt,
            "options": q_options,
            "correctIndex": q_correct_idx,
            "answer": q_answer,
            "retryHint": q_hint,
            "hint": q_hint,
            "explanation": q_expl,
        }
        acts = [
            {
                "id": "act_0",
                "act": 1,
                "title": "第 1 幕 · 读懂题意",
                "subtitle": str(tg.get("step1_understand") or spec["stem"]),
                "narration": str(tg.get("step1_understand") or spec["stem"]),
                "cameraPreset": "top_ortho",
                "defaultProgress": 0,
            },
            {
                "id": "act_1",
                "act": 2,
                "title": "第 2 幕 · 破题思路",
                "subtitle": str(tg.get("step2_breakthrough") or ""),
                "narration": str(tg.get("step2_breakthrough") or ""),
                "cameraPreset": "top_ortho",
                "defaultProgress": 0.35,
            },
            {
                "id": "act_2",
                "act": 3,
                "title": "第 3 幕 · 分步推演",
                "subtitle": "；".join(str(x) for x in deriv[:3]) or spec["formula_summary"],
                "narration": "；".join(str(x) for x in deriv[:3]) or spec["formula_summary"],
                "cameraPreset": "top_ortho",
                "defaultProgress": 0.75,
            },
            {
                "id": "act_3",
                "act": 4,
                "title": "第 4 幕 · 避坑总结",
                "subtitle": str(tg.get("step4_takeaway") or spec["answer"]),
                "narration": str(tg.get("step4_takeaway") or spec["answer"]),
                "cameraPreset": "top_ortho",
                "defaultProgress": 1,
            },
        ]
        problem_item: Dict[str, Any] = {
            "id": f"similar_{uuid.uuid4().hex[:10]}",
            "title": spec["title"],
            "badge": "同类巩固",
            "stemText": spec["stem"],
            "engineType": "UNIVERSAL_MATH_3D",
            "clueText": str(tg.get("step2_breakthrough") or spec["formula_summary"]),
            "summaryText": spec["answer"],
            "fullAnswerText": str(tg.get("step4_takeaway") or spec["answer"]),
            "equationLines": [str(x) for x in deriv[:4]] or [spec["formula_summary"]],
            "renderMode": spec["render_mode"],
            "subtype": spec["subtype"],
            "acts": acts,
            "followUpQuiz": follow_up_quiz,
            "socratic_quiz": follow_up_quiz,
            "multimodalSpec": spec,
        }
        return 200, {
            "status": "OK",
            "problem_item": problem_item,
            "multimodal_spec": spec,
            "telemetry": tel,
        }

    @staticmethod
    def _json_raw_response(
        status_code: int,
        payload: Dict[str, Any],
        req_headers: Optional[Dict[str, str]] = None,
        extra_headers: Optional[Dict[str, str]] = None,
    ) -> Tuple[int, Dict[str, str], bytes]:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers: Dict[str, str] = {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": str(len(raw)),
            "Cache-Control": "no-store",
        }
        headers.update(_build_cors_headers(req_headers))
        if extra_headers:
            headers.update(extra_headers)
        return status_code, headers, raw

    def handle_tts_http(
        self,
        path: str,
        method: str = "GET",
        req_headers: Optional[Dict[str, str]] = None,
    ) -> Tuple[int, Dict[str, str], bytes]:
        parsed = urlparse(path)
        qs = parse_qs(parsed.query, keep_blank_values=True)

        text_vals = qs.get("text")
        raw_text = text_vals[0] if text_vals else ""
        voice_vals = qs.get("voice")
        voice_arg = voice_vals[0] if voice_vals else "xiaohe"
        rate_vals = qs.get("rate") or qs.get("speed")
        rate_arg = rate_vals[0] if rate_vals else "+0%"

        if not raw_text or not raw_text.strip():
            return self._json_raw_response(
                400,
                {
                    "status": "ERROR",
                    "error": "Query parameter 'text' is required and must not be empty",
                },
                req_headers=req_headers,
            )

        try:
            tts_res: TTSResult = self.tts_service.synthesize(
                text=raw_text,
                voice=voice_arg,
                rate=rate_arg,
            )
        except ValueError as exc:
            return self._json_raw_response(400, {"status": "ERROR", "error": str(exc)}, req_headers=req_headers)
        except Exception as exc:
            self.error_logger.log_event(
                level="ERROR",
                source="tts",
                route_or_engine=str(voice_arg or "xiaohe"),
                code="tts_http_502",
                message="TTS 语音合成接口上游失败",
                stem_preview=raw_text[:120],
                detail=str(exc),
            )
            return self._json_raw_response(
                502,
                {"status": "ERROR", "error": f"TTS synthesis failed: {exc}"},
                req_headers=req_headers,
            )

        audio_bytes = tts_res.audio_bytes
        total_len = len(audio_bytes)
        status_code = 200
        body_slice = audio_bytes

        headers: Dict[str, str] = {
            "Content-Type": tts_res.content_type or "audio/mpeg",
            "Cache-Control": "public, max-age=86400",
            "Accept-Ranges": "bytes",
            "X-TTS-Cache": "HIT" if tts_res.cache_hit else "MISS",
            "X-TTS-Cache-Layer": tts_res.cache_layer,
            "X-TTS-Voice": tts_res.voice_id,
            "X-TTS-Provider": tts_res.provider,
        }
        headers.update(
            _build_cors_headers(
                req_headers,
                expose_headers=(
                    "Content-Type, Content-Length, Cache-Control, Accept-Ranges, Content-Range, "
                    "X-TTS-Cache, X-TTS-Cache-Layer, X-TTS-Voice, X-TTS-Provider, X-TTS-Degraded"
                ),
            )
        )
        cosy_configured = bool(getattr(self.tts_service, "cosyvoice_configured", False))
        if cosy_configured and tts_res.provider in ("edge_tts", "edge_tts_cli", "offline_mp3_stub", "disk_cache"):
            headers["X-TTS-Degraded"] = "true"

        range_hdr = None
        if req_headers:
            for hk, hv in req_headers.items():
                if hk.lower() == "range":
                    range_hdr = hv
                    break

        if range_hdr and range_hdr.strip().lower().startswith("bytes=") and total_len > 0:
            spec = range_hdr.strip()[6:].split(",", 1)[0].strip()
            m_range = re.fullmatch(r"(\d*)-(\d*)", spec)
            if m_range:
                s_str, e_str = m_range.group(1), m_range.group(2)
                if s_str == "" and e_str != "":
                    suffix_len = int(e_str)
                    start = max(0, total_len - suffix_len)
                    end = total_len - 1
                elif s_str != "":
                    start = int(s_str)
                    end = int(e_str) if e_str != "" else total_len - 1
                else:
                    start, end = 0, total_len - 1

                if start >= total_len or start > end:
                    err_hdrs = dict(headers)
                    err_hdrs["Content-Range"] = f"bytes */{total_len}"
                    err_hdrs["Content-Length"] = "0"
                    return 416, err_hdrs, b""

                end = min(end, total_len - 1)
                body_slice = audio_bytes[start : end + 1]
                status_code = 206
                headers["Content-Range"] = f"bytes {start}-{end}/{total_len}"

        headers["Content-Length"] = str(len(body_slice))
        if method.upper() == "HEAD":
            return status_code, headers, b""
        return status_code, headers, body_slice

    # ------------------------------------------------------------------------
    # Unified HTTP Request Dispatcher (Used by HTTPServer, WSGI, and FastAPI)
    # ------------------------------------------------------------------------

    _v31_init_lock = threading.RLock()

    def _ensure_v31_orchestrator(self) -> Any:
        current = self._v31_orchestrator
        if current is not None:
            return current
        with self._v31_init_lock:
            if self._v31_orchestrator is None:
                from server.av_director_v31 import LessonOrchestrator
                self._v31_orchestrator = LessonOrchestrator()
            return self._v31_orchestrator

    def _dispatch_v31(self, method: str, path: str, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        if os.environ.get("BIVVIA_PIPELINE", "v1") != "v31":
            return 404, {"status": "ERROR", "errorCode": "V31_DISABLED"}
        stem = payload.get("stem")
        if path != "/api/v1/v31/lesson/feedback" and (not isinstance(stem, str) or not stem.strip()):
            return 400, {"status": "ERROR", "errorCode": "STEM_REQUIRED"}
        provider = payload.get("provider", "dashscope")
        model = payload.get("model", "")
        if path != "/api/v1/v31/lesson/feedback" and (provider not in ("dashscope", "gemini")
                or not isinstance(model, str)):
            return 400, {"status": "ERROR", "errorCode": "INVALID_PROVIDER"}
        try:
            director = self._ensure_v31_orchestrator()
            if path == "/api/v1/v31/lesson/stage0" and method == "POST":
                return 200, director.stage0(stem)
            if path == "/api/v1/v31/lesson/generate" and method == "POST":
                result = director.generate(stem, provider, model)
                return (503 if result.get("status") == "service_unavailable" else 200), result
            if path == "/api/v1/v31/lesson/get" and method in ("GET", "POST"):
                return 200, director.get(stem, provider, model)
            if path == "/api/v1/v31/lesson/feedback" and method == "POST":
                return 200, director.feedback(payload.get("cacheKey"), payload.get("reasonCode"),
                                              payload.get("userNote", ""))
        except (ValueError, TypeError) as exc:
            return 400, {"status": "ERROR", "errorCode": type(exc).__name__}
        return 404, {"status": "ERROR", "errorCode": "ROUTE_NOT_FOUND"}

    def dispatch(
        self,
        method: str,
        path: str,
        body_bytes: bytes = b"",
        headers: Optional[Dict[str, str]] = None,
        client_ip: Optional[str] = None,
    ) -> Tuple[int, Dict[str, Any]]:
        parsed_url = urlparse(path)
        clean_path = parsed_url.path.rstrip("/") or "/"
        qs = parse_qs(parsed_url.query, keep_blank_values=True)
        method_up = method.upper()

        if clean_path.startswith("/api/v1/v31/lesson/") and method_up == "GET":
            request = {key: values[0] for key, values in qs.items() if values}
            return self._dispatch_v31(method_up, clean_path, request)

        if method_up == "OPTIONS":
            return 200, {"status": "ok"}

        if method_up == "GET" and clean_path == "/api/v1/health":
            return 200, self.get_health()

        if method_up == "GET" and clean_path == "/api/v1/stats":
            return 200, self.get_stats()

        if method_up == "GET" and clean_path.startswith("/api/v1/bank/item/"):
            req_item_id = clean_path.split("/api/v1/bank/item/", 1)[1].strip()
            bank_item = self.question_bank.get_by_id(req_item_id)
            b_spec = bank_item.get("scene_spec") if isinstance(bank_item, dict) else None
            has_mm = isinstance(b_spec, dict) and isinstance(b_spec.get("multimodalSpec"), dict)
            if bank_item is None or (bank_item.get("engine_type") != "LIVE_GEN_3D" and not has_mm):
                return 404, {"status": "ERROR", "error": f"Published LIVE_GEN_3D bank item not found: {req_item_id}"}
            return self._build_bank_live3d_response(
                bank_match={"item": bank_item, "hit_method": "BANK_LIVE3D_GET", "match_score": 1.0},
                session_id=str(uuid.uuid4()),
                client_id="bank_direct_get",
                client_seq_id=1,
                img_bytes=b"",
                t0=time.perf_counter(),
            )

        # Admin-protected routes (GET/POST /api/v1/admin/* and GET /api/v1/feedback)
        is_admin_route = (
            (method_up == "GET" and clean_path in ("/api/v1/feedback", "/api/v1/admin/engine-flags", "/api/v1/admin/error-logs"))
            or (method_up == "POST" and clean_path in ("/api/v1/admin/engine-flags", "/api/v1/admin/cleanup-sessions"))
        )
        if is_admin_route:
            auth_err = self._check_admin_auth(headers=headers, client_ip=client_ip)
            if auth_err is not None:
                return auth_err

        # Per-IP rate limit + global daily AI budget gate
        rl_err = self._check_rate_limit(method_up, clean_path, headers=headers, client_ip=client_ip)
        if rl_err is not None:
            return rl_err[0], rl_err[1]

        if method_up == "GET" and clean_path == "/api/v1/feedback":
            limit_raw = (qs.get("limit") or ["50"])[0]
            try:
                limit_val = int(limit_raw)
            except ValueError:
                limit_val = 50
            return 200, self.get_feedback_list(limit=limit_val)

        if method_up == "GET" and clean_path == "/api/v1/admin/engine-flags":
            return 200, self.get_engine_flags()

        if method_up == "GET" and clean_path == "/api/v1/admin/error-logs":
            limit_raw = (qs.get("limit") or ["50"])[0]
            source_raw = (qs.get("source") or ["all"])[0]
            try:
                limit_val = int(limit_raw)
            except ValueError:
                limit_val = 50
            return 200, self.error_logger.query_error_logs(limit=limit_val, source=source_raw)

        payload: Dict[str, Any] = {}
        if method_up == "POST" and body_bytes:
            try:
                payload = json.loads(body_bytes.decode("utf-8"))
            except Exception as exc:
                return 400, {"status": "ERROR", "error": f"Invalid JSON body: {exc}"}

        if clean_path.startswith("/api/v1/v31/lesson/") and method_up == "POST":
            if not isinstance(payload, dict):
                return 400, {"status": "ERROR", "errorCode": "INVALID_PAYLOAD"}
            return self._dispatch_v31(method_up, clean_path, payload)

        if method_up == "POST" and clean_path == "/api/v1/admin/engine-flags":
            return self.update_engine_flags(payload)

        if method_up == "POST" and clean_path == "/api/v1/logs/client-error":
            return self.handle_client_error_log(payload)

        if method_up == "POST" and clean_path == "/api/v1/scan/solve":
            return self.handle_scan_solve(payload)

        if method_up == "POST" and clean_path == "/api/v1/practice/similar":
            return self.handle_practice_similar(payload)

        if method_up == "POST" and clean_path == "/api/v1/scan/detect-quad":
            return self.handle_scan_detect_quad(payload)

        if method_up == "POST" and clean_path == "/api/v1/scan/detect-page":
            return self.handle_scan_detect_page(payload)

        if method_up == "POST" and clean_path == "/api/v1/scan/confirm":
            return self.handle_scan_confirm(payload)

        if method_up == "POST" and clean_path == "/api/v1/feedback":
            return self.handle_feedback(payload)

        if method_up == "POST" and clean_path == "/api/v1/tts/aligned":
            return self.handle_tts_aligned(payload)

        if method_up == "POST" and clean_path == "/api/v1/admin/cleanup-sessions":
            now_override = payload.get("now_ts")
            return 200, self.cleanup_expired_sessions(now_ts=now_override)

        return 404, {"status": "ERROR", "error": f"Route not found: {method_up} {clean_path}"}

    _aligned_tts_init_lock = threading.RLock()

    def _ensure_aligned_tts_service(self) -> Any:
        from server.cosyvoice_aligned_tts import CosyVoiceAlignedTTSService

        svc = getattr(self, "aligned_tts_service", None)
        if svc is not None:
            return svc
        with self._aligned_tts_init_lock:
            svc = getattr(self, "aligned_tts_service", None)
            if svc is None:
                svc = CosyVoiceAlignedTTSService()
                self.aligned_tts_service = svc
            return svc

    def _ensure_aligned_tts_adapter(self, svc: Any) -> Any:
        from server.tts_provider_adapter import get_shared_tts_provider_adapter

        adapter = getattr(self, "aligned_tts_adapter", None)
        if adapter is not None and getattr(adapter, "service", None) is svc:
            return adapter
        with self._aligned_tts_init_lock:
            adapter = getattr(self, "aligned_tts_adapter", None)
            if adapter is None or getattr(adapter, "service", None) is not svc:
                adapter = get_shared_tts_provider_adapter(svc)
                self.aligned_tts_adapter = adapter
            return adapter

    def handle_tts_aligned(self, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        """
        POST /api/v1/tts/aligned:
        Supports both:
        - V1 mode (`{"text": "...", "voice": "...", "cues": [...]}`) — 100% backward compatible.
        - BTP V3.1 mode (`{"markedSpokenText": "...", "displaySubtitles": "...", "runtimeClock": "v31"}`)
          via `TTSProviderAdapter` with precompile gate, configurable chunking, `ALIGNMENT_DEGENERATE`
          structured errors, and immutable `AudioTimeTransformTable` provenance.
        """
        import math
        from server.cosyvoice_aligned_tts import (
            AlignmentDegenerateError,
            resolve_cue_phrase_in_tokens,
        )

        if not isinstance(payload, dict):
            return 400, {"status": "ERROR", "errorCode": "INVALID_REQUEST", "error": "JSON object payload required"}

        svc = self._ensure_aligned_tts_service()

        def _parse_nonneg_ms(raw_val: Any, field_name: str) -> float:
            if raw_val is None:
                return 0.0
            if isinstance(raw_val, bool) or not isinstance(raw_val, (int, float, str)):
                raise TypeError(f"Field '{field_name}' must be a finite non-negative number")
            val = float(raw_val)
            if not math.isfinite(val) or val < 0.0:
                raise ValueError(f"Field '{field_name}' must be a finite non-negative number")
            return val

        def _parse_positive_int_opt(raw_val: Any, field_name: str) -> Optional[int]:
            if raw_val is None:
                return None
            if isinstance(raw_val, bool):
                raise TypeError(f"Field '{field_name}' must be a positive integer")
            if isinstance(raw_val, int):
                ival = raw_val
            elif isinstance(raw_val, float):
                if not math.isfinite(raw_val) or not raw_val.is_integer():
                    raise ValueError(f"Field '{field_name}' must be an integer")
                ival = int(raw_val)
            elif isinstance(raw_val, str):
                stripped = raw_val.strip()
                if not re.fullmatch(r"[+-]?\d+", stripped):
                    raise ValueError(f"Field '{field_name}' must be an integer")
                ival = int(stripped)
            else:
                raise TypeError(f"Field '{field_name}' must be a positive integer")
            if ival <= 0:
                raise ValueError(f"Field '{field_name}' must be a positive integer")
            return ival

        raw_voice = payload.get("voice")
        if raw_voice is not None and not isinstance(raw_voice, str):
            return 400, {
                "status": "ERROR",
                "errorCode": "INVALID_REQUEST",
                "error": "Field 'voice' must be a string",
            }
        voice = (raw_voice or "xiaohe").strip() or "xiaohe"

        is_v31 = (
            "markedSpokenText" in payload
            or payload.get("runtimeClock") == "v31"
            or payload.get("schemaVersion") == "btp.v3.1"
        )
        if is_v31:
            from server.cue_precompiler import CuePrecompileError
            from server.tts_provider_adapter import TTSCanceledError

            marked = payload.get("markedSpokenText")
            if not isinstance(marked, str) or not marked.strip():
                return 400, {
                    "status": "ERROR",
                    "errorCode": "INVALID_REQUEST",
                    "error": "Field 'markedSpokenText' is required for V3.1 aligned TTS",
                }
            display_subs = payload.get("displaySubtitles")
            adapter = self._ensure_aligned_tts_adapter(svc)

            try:
                pause_after_ms = _parse_nonneg_ms(payload.get("pauseAfterMs"), "pauseAfterMs")
                inter_shard_pause_ms = _parse_nonneg_ms(payload.get("interShardPauseMs"), "interShardPauseMs")
                raw_max_chars = (
                    payload.get("maxChunkChars")
                    if payload.get("maxChunkChars") is not None
                    else payload.get("maxChars")
                )
                max_chunk_chars = _parse_positive_int_opt(
                    raw_max_chars,
                    "maxChunkChars" if payload.get("maxChunkChars") is not None else "maxChars",
                )
                v31_out = adapter.synthesize_v31(
                    marked_spoken_text=marked,
                    display_subtitles=display_subs,
                    voice=voice,
                    pause_after_ms=pause_after_ms,
                    inter_shard_pause_ms=inter_shard_pause_ms,
                    max_chunk_chars=max_chunk_chars,
                )
            except CuePrecompileError as exc:
                return 422, {
                    "status": "ERROR",
                    "errorCode": exc.code,
                    "error": str(exc),
                    "issues": [i.to_dict() for i in exc.issues],
                }
            except TTSCanceledError as exc:
                return 499, {"status": "ERROR", "errorCode": exc.code, "error": str(exc)}
            except AlignmentDegenerateError as exc:
                http_code = 504 if exc.reason == "tts_timeout" else 502
                return http_code, {
                    "status": "ERROR",
                    **exc.to_dict(),
                    "error": str(exc),
                }
            except (ValueError, TypeError) as exc:
                return 400, {"status": "ERROR", "errorCode": "INVALID_REQUEST", "error": str(exc)}
            except Exception as exc:
                return 502, {"status": "ERROR", "error": f"Aligned TTS synthesis failed: {exc}"}

            resp: Dict[str, Any] = {
                "status": "OK",
                "schemaVersion": "btp.v3.1",
                "runtimeClock": "v31",
                "cacheHit": v31_out.cache_hit,
                "alignedAudio": v31_out.aligned_audio,
                "audioUrl": v31_out.audio_url,
                "cacheKey": v31_out.cache_key,
                "shards": [s.to_dict() for s in v31_out.shards],
            }
            if v31_out.display_subtitles is not None:
                resp["displaySubtitles"] = v31_out.display_subtitles
            return 200, resp

        raw_text = payload.get("text")
        if raw_text is not None and not isinstance(raw_text, str):
            return 400, {"status": "ERROR", "errorCode": "INVALID_REQUEST", "error": "Field 'text' must be a string"}
        text = (raw_text or "").strip()
        if not text:
            return 400, {"status": "ERROR", "error": "Field 'text' is required"}
        raw_cues = payload.get("cues")

        try:
            res = svc.synthesize_aligned(text=text, voice=voice)
        except ValueError as exc:
            return 400, {"status": "ERROR", "error": str(exc)}
        except AlignmentDegenerateError as exc:
            http_code = 504 if exc.reason == "tts_timeout" else 502
            return http_code, {
                "status": "ERROR",
                "errorCode": exc.code,
                "reason": exc.reason,
                "error": f"Aligned TTS synthesis failed: {exc}",
            }
        except Exception as exc:
            return 502, {"status": "ERROR", "error": f"Aligned TTS synthesis failed: {exc}"}

        resolved_cues: List[Dict[str, Any]] = []
        if isinstance(raw_cues, list):
            for item in raw_cues:
                if not isinstance(item, dict):
                    continue
                cue_id = str(item.get("id") or "").strip()
                phrase = str(item.get("phrase") or item.get("text") or "").strip()
                try:
                    raw_occ = item.get("occurrence")
                    if raw_occ is None:
                        occ = 0
                    elif isinstance(raw_occ, bool) or not isinstance(raw_occ, (int, str)):
                        raise TypeError("Cue 'occurrence' must be a non-negative integer")
                    else:
                        occ = int(raw_occ)
                        if occ < 0:
                            raise ValueError("Cue 'occurrence' must be >= 0")
                except (ValueError, TypeError) as exc:
                    return 400, {"status": "ERROR", "errorCode": "INVALID_REQUEST", "error": str(exc)}
                if not cue_id or not phrase:
                    continue
                try:
                    matched = resolve_cue_phrase_in_tokens(res.spoken_text, res.tokens, phrase, occurrence=occ)
                    resolved_cues.append({"id": cue_id, **matched})
                except ValueError as exc:
                    return 422, {"status": "ERROR", "error": str(exc), "spokenText": res.spoken_text}

        audio_url = f"/api/v1/tts/aligned-audio/{res.cache_key}"
        out = res.to_metadata_dict(audio_url=audio_url)
        if resolved_cues:
            out["resolvedCues"] = resolved_cues
        return 200, {"status": "OK", **out}

    def handle_tts_aligned_audio_http(
        self,
        cache_key: str,
        method: str = "GET",
        req_headers: Optional[Dict[str, str]] = None,
    ) -> Tuple[int, Dict[str, str], bytes]:
        svc = self._ensure_aligned_tts_service()
        wav_bytes = svc.get_cached_wav(cache_key)
        if wav_bytes is None:
            return self._json_raw_response(
                404, {"status": "ERROR", "error": f"Aligned audio not found: {cache_key}"}, req_headers=req_headers
            )
        total_size = len(wav_bytes)
        headers: Dict[str, str] = {
            "Content-Type": "audio/wav",
            "Content-Length": str(total_size),
            "Cache-Control": "public, max-age=86400",
            "Accept-Ranges": "bytes",
            "X-TTS-Provider": "bailian_cosyvoice_ws",
            "X-TTS-Precision": "word",
        }
        headers.update(_build_cors_headers(req_headers))
        range_hdr = ""
        if isinstance(req_headers, dict):
            for k, v in req_headers.items():
                if str(k).lower() == "range" and isinstance(v, str):
                    range_hdr = v.strip()
                    break
        if range_hdr and total_size > 0:
            rm = re.fullmatch(r"bytes=(\d*)-(\d*)", range_hdr)
            if rm and (rm.group(1) or rm.group(2)):
                if not rm.group(1):
                    suffix = int(rm.group(2))
                    start = max(0, total_size - suffix)
                    end = total_size - 1
                else:
                    start = int(rm.group(1))
                    end = total_size - 1 if not rm.group(2) else min(total_size - 1, int(rm.group(2)))
                if start < 0 or start >= total_size or start > end:
                    headers["Content-Range"] = f"bytes */{total_size}"
                    headers["Content-Length"] = "0"
                    return 416, headers, b""
                chunk = wav_bytes[start : end + 1]
                headers["Content-Range"] = f"bytes {start}-{end}/{total_size}"
                headers["Content-Length"] = str(len(chunk))
                if method.upper() == "HEAD":
                    return 206, headers, b""
                return 206, headers, chunk
        if method.upper() == "HEAD":
            return 200, headers, b""
        return 200, headers, wav_bytes

    def handle_client_error_log(self, payload: Dict[str, Any]) -> Tuple[int, Dict[str, Any]]:
        if not isinstance(payload, dict):
            return 400, {"status": "ERROR", "error": "JSON object payload required"}
        msg = str(payload.get("message") or "").strip()[:500]
        if not msg:
            return 400, {"status": "ERROR", "error": "Field 'message' is required"}
        lvl = str(payload.get("level") or "ERROR").upper()
        route_or_engine = str(
            payload.get("route_or_engine") or payload.get("engineType") or payload.get("component") or "browser_ui"
        )[:80]
        code = str(payload.get("code") or "client_runtime_error")[:64]
        stem_preview = payload.get("stem_preview")
        detail = payload.get("detail") or payload.get("stack")
        entry = self.error_logger.log_event(
            level=lvl if lvl in ("ERROR", "WARN") else "ERROR",
            source="client_ui",
            route_or_engine=route_or_engine,
            code=code,
            message=msg,
            stem_preview=str(stem_preview)[:200] if stem_preview else None,
            detail=str(detail)[:1200] if detail else None,
        )
        return 200, {"status": "OK", "id": entry["id"], "timestamp": entry["timestamp"]}

    def dispatch_raw(
        self,
        method: str,
        path: str,
        body_bytes: bytes = b"",
        headers: Optional[Dict[str, str]] = None,
        client_ip: Optional[str] = None,
    ) -> Tuple[int, Dict[str, str], bytes]:
        clean_path = urlparse(path).path.rstrip("/") or "/"
        method_up = method.upper()

        try:
            if clean_path.startswith("/api/v1/tts/aligned-audio/") and method_up in ("GET", "HEAD"):
                cache_key = clean_path.split("/api/v1/tts/aligned-audio/", 1)[1].strip()
                return self.handle_tts_aligned_audio_http(cache_key, method=method_up, req_headers=headers)

            if clean_path in ("/api/v1/tts", "/api/tts") and method_up in ("GET", "HEAD"):
                rl_tts = self._check_rate_limit(method_up, clean_path, headers=headers, client_ip=client_ip)
                if rl_tts is not None:
                    return self._json_raw_response(
                        rl_tts[0],
                        rl_tts[1],
                        req_headers=headers,
                        extra_headers={"Retry-After": str(rl_tts[2])},
                    )
                return self.handle_tts_http(path, method=method_up, req_headers=headers)

            status_code, resp_dict = self.dispatch(
                method_up, path, body_bytes, headers=headers, client_ip=client_ip
            )
        except Exception as exc:
            tb_text = redact_secrets(traceback.format_exc())
            safe_msg = redact_secrets(f"{type(exc).__name__}: {exc}")
            logged = self.error_logger.log_event(
                level="ERROR",
                source="http",
                route_or_engine=f"{method_up} {clean_path}",
                code=type(exc).__name__,
                message=safe_msg,
                detail=tb_text,
            )
            return self._json_raw_response(
                500,
                {
                    "status": "ERROR",
                    "error": "Internal server error",
                    "log_id": logged["id"],
                },
                req_headers=headers,
            )

        resp_bytes = json.dumps(resp_dict, ensure_ascii=False).encode("utf-8")
        resp_headers: Dict[str, str] = {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": str(len(resp_bytes)),
        }
        if status_code == 429 and isinstance(resp_dict, dict) and resp_dict.get("retry_after_sec"):
            resp_headers["Retry-After"] = str(resp_dict["retry_after_sec"])
        resp_headers.update(_build_cors_headers(headers))
        if method_up == "HEAD":
            return status_code, resp_headers, b""
        return status_code, resp_headers, resp_bytes


# Default singleton service instance
default_gateway = PopbookGatewayService()


# ============================================================================
# Standard Library WSGI & ThreadingHTTPServer Adapters (Zero Third-Party Deps)
# ============================================================================

_HTTP_REASONS: Dict[int, str] = {
    200: "OK",
    206: "Partial Content",
    400: "Bad Request",
    401: "Unauthorized",
    404: "Not Found",
    410: "Gone",
    416: "Range Not Satisfiable",
    429: "Too Many Requests",
    500: "Internal Server Error",
    502: "Bad Gateway",
}


def create_wsgi_app(gateway: Optional[PopbookGatewayService] = None) -> Callable[..., Any]:
    svc = gateway or default_gateway

    def application(environ: Dict[str, Any], start_response: Callable[..., Any]) -> List[bytes]:
        method = environ.get("REQUEST_METHOD", "GET")
        path = environ.get("PATH_INFO", "/")
        query_str = environ.get("QUERY_STRING", "")
        full_path = f"{path}?{query_str}" if (query_str and "?" not in path) else path

        try:
            length = int(environ.get("CONTENT_LENGTH") or 0)
        except ValueError:
            length = 0
        body = environ["wsgi.input"].read(length) if length > 0 and "wsgi.input" in environ else b""

        req_headers: Dict[str, str] = {}
        for env_k, hdr_name in (
            ("HTTP_RANGE", "Range"),
            ("HTTP_ORIGIN", "Origin"),
            ("HTTP_AUTHORIZATION", "Authorization"),
            ("HTTP_X_ADMIN_TOKEN", "X-Admin-Token"),
            ("HTTP_X_REAL_IP", "X-Real-IP"),
            ("HTTP_X_FORWARDED_FOR", "X-Forwarded-For"),
            ("HTTP_FORWARDED", "Forwarded"),
        ):
            if env_k in environ:
                req_headers[hdr_name] = str(environ[env_k])
        remote_ip = str(environ.get("REMOTE_ADDR") or "").strip() or None

        status_code, resp_headers_dict, resp_bytes = svc.dispatch_raw(
            method, full_path, body, headers=req_headers, client_ip=remote_ip
        )
        reason = _HTTP_REASONS.get(status_code, "OK")
        header_tuples = [(k, v) for k, v in resp_headers_dict.items()]
        start_response(f"{status_code} {reason}", header_tuples)
        return [resp_bytes]

    return application


wsgi_app = create_wsgi_app(default_gateway)


def create_http_server(
    host: str = "127.0.0.1",
    port: int = 8090,
    gateway: Optional[PopbookGatewayService] = None,
) -> ThreadingHTTPServer:
    svc = gateway or default_gateway

    class ReusableThreadingHTTPServer(ThreadingHTTPServer):
        allow_reuse_address = True

    class GatewayHTTPRequestHandler(BaseHTTPRequestHandler):
        def _client_ip(self) -> Optional[str]:
            try:
                return str(self.client_address[0])
            except Exception:
                return None

        def _send_bytes(
            self,
            status_code: int,
            resp_headers: Dict[str, str],
            resp_bytes: bytes,
        ) -> None:
            self.send_response(status_code)
            for hk, hv in resp_headers.items():
                self.send_header(hk, hv)
            self.end_headers()
            if resp_bytes:
                try:
                    self.wfile.write(resp_bytes)
                except (BrokenPipeError, ConnectionResetError):
                    pass

        def _handle_all(
            self,
            pre_read_body: Optional[bytes] = None,
            pre_read_headers: Optional[Dict[str, str]] = None,
        ) -> None:
            if pre_read_body is None:
                length = int(self.headers.get("Content-Length", "0") or 0)
                body = self.rfile.read(length) if length > 0 else b""
            else:
                body = pre_read_body
            req_headers = (
                pre_read_headers
                if pre_read_headers is not None
                else {k: v for k, v in self.headers.items()}
            )
            status_code, resp_headers, resp_bytes = svc.dispatch_raw(
                self.command, self.path, body, headers=req_headers, client_ip=self._client_ip()
            )
            self._send_bytes(status_code, resp_headers, resp_bytes)

        def do_GET(self) -> None:  # noqa: N802
            self._handle_all()

        def do_HEAD(self) -> None:  # noqa: N802
            self._handle_all()

        def do_POST(self) -> None:  # noqa: N802
            length = int(self.headers.get("Content-Length", "0") or 0)
            body = self.rfile.read(length) if length > 0 else b""
            req_headers = {k: v for k, v in self.headers.items()}
            clean_path = urlparse(self.path).path.rstrip("/") or "/"
            remote_ip = self._client_ip()

            if clean_path == "/api/v1/scan/detect-page":
                payload: Dict[str, Any] = {}
                parse_err: Optional[str] = None
                if body:
                    try:
                        parsed_json = json.loads(body.decode("utf-8"))
                        if isinstance(parsed_json, dict):
                            payload = parsed_json
                    except Exception as exc:
                        parse_err = str(exc)

                if svc.is_detect_page_stream_request(self.path, req_headers, payload):
                    rl_sse = svc._check_rate_limit(
                        "POST", clean_path, headers=req_headers, client_ip=remote_ip
                    )
                    if rl_sse is not None:
                        err_code, err_hdrs, err_bytes = svc._json_raw_response(
                            rl_sse[0],
                            rl_sse[1],
                            req_headers=req_headers,
                            extra_headers={"Retry-After": str(rl_sse[2])},
                        )
                        self._send_bytes(err_code, err_hdrs, err_bytes)
                        return

                    if parse_err is not None:
                        err_code, err_hdrs, err_bytes = svc._json_raw_response(
                            400,
                            {"status": "ERROR", "error": f"Invalid JSON body: {parse_err}"},
                            req_headers=req_headers,
                        )
                        self._send_bytes(err_code, err_hdrs, err_bytes)
                        return

                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                    self.send_header("Cache-Control", "no-cache")
                    self.send_header("X-Accel-Buffering", "no")
                    self.send_header("Connection", "close")
                    for ck, cv in _build_cors_headers(req_headers).items():
                        self.send_header(ck, cv)
                    self.end_headers()

                    try:
                        for evt_name, evt_data in svc.iter_scan_detect_page_sse(payload):
                            frame = (
                                f"event: {evt_name}\n"
                                f"data: {json.dumps(evt_data, ensure_ascii=False)}\n\n"
                            ).encode("utf-8")
                            try:
                                self.wfile.write(frame)
                                self.wfile.flush()
                            except (BrokenPipeError, ConnectionResetError):
                                break
                    except Exception as exc:
                        tb_text = redact_secrets(traceback.format_exc())
                        safe_msg = redact_secrets(f"{type(exc).__name__}: {exc}")
                        logged = svc.error_logger.log_event(
                            level="ERROR",
                            source="http",
                            route_or_engine="POST /api/v1/scan/detect-page (SSE)",
                            code=type(exc).__name__,
                            message=safe_msg,
                            detail=tb_text,
                        )
                        err_frame = (
                            "event: done\n"
                            f"data: {json.dumps({'status': 'ERROR', 'route_path': 'VLM_NETWORK_ERROR', 'problems': [], 'ui_message': '整页定位服务异常，请稍后重试。', 'log_id': logged['id']}, ensure_ascii=False)}\n\n"
                        ).encode("utf-8")
                        try:
                            self.wfile.write(err_frame)
                            self.wfile.flush()
                        except (BrokenPipeError, ConnectionResetError):
                            pass
                    return

            self._handle_all(pre_read_body=body, pre_read_headers=req_headers)

        def do_OPTIONS(self) -> None:  # noqa: N802
            self._handle_all()

        def log_message(self, fmt: str, *args: Any) -> None:
            if os.environ.get("POPBOOK_HTTP_LOG") == "1":
                super().log_message(fmt, *args)

    return ReusableThreadingHTTPServer((host, port), GatewayHTTPRequestHandler)


def create_fastapi_app(gateway: Optional[PopbookGatewayService] = None) -> Any:
    """Optional FastAPI wrapper if `fastapi` is installed in production environment."""
    from fastapi import FastAPI, Request
    from fastapi.responses import Response, StreamingResponse

    svc = gateway or default_gateway
    fapp = FastAPI(title="Popbook Cloud Gateway", version="1.1.0")

    @fapp.api_route("/api/tts", methods=["GET", "HEAD", "OPTIONS"])
    async def proxy_tts_alias(request: Request) -> Response:
        full_path = "/api/v1/tts"
        if request.url.query:
            full_path = f"{full_path}?{request.url.query}"
        req_headers = {k: v for k, v in request.headers.items()}
        remote_ip = request.client.host if request.client else None
        code, resp_headers, raw_bytes = svc.dispatch_raw(
            request.method, full_path, b"", headers=req_headers, client_ip=remote_ip
        )
        media_type = resp_headers.get("Content-Type", "application/json")
        return Response(
            content=raw_bytes,
            status_code=code,
            headers=resp_headers,
            media_type=media_type,
        )

    @fapp.api_route("/api/v1/{subpath:path}", methods=["GET", "POST", "HEAD", "OPTIONS"])
    async def proxy_all(subpath: str, request: Request) -> Response:
        body = await request.body()
        full_path = f"/api/v1/{subpath}"
        if request.url.query:
            full_path = f"{full_path}?{request.url.query}"
        req_headers = {k: v for k, v in request.headers.items()}
        remote_ip = request.client.host if request.client else None

        if request.method.upper() == "POST" and subpath.rstrip("/") == "scan/detect-page":
            payload: Dict[str, Any] = {}
            if body:
                try:
                    parsed = json.loads(body.decode("utf-8"))
                    if isinstance(parsed, dict):
                        payload = parsed
                except Exception:
                    payload = {}
            if svc.is_detect_page_stream_request(full_path, req_headers, payload):
                rl_sse = svc._check_rate_limit(
                    "POST", "/api/v1/scan/detect-page", headers=req_headers, client_ip=remote_ip
                )
                if rl_sse is not None:
                    code_r, hdrs_r, bytes_r = svc._json_raw_response(
                        rl_sse[0],
                        rl_sse[1],
                        req_headers=req_headers,
                        extra_headers={"Retry-After": str(rl_sse[2])},
                    )
                    return Response(
                        content=bytes_r,
                        status_code=code_r,
                        headers=hdrs_r,
                        media_type="application/json",
                    )

                def _sse_gen() -> Iterator[bytes]:
                    for evt_name, evt_data in svc.iter_scan_detect_page_sse(payload):
                        yield (
                            f"event: {evt_name}\n"
                            f"data: {json.dumps(evt_data, ensure_ascii=False)}\n\n"
                        ).encode("utf-8")

                sse_headers = {
                    "Cache-Control": "no-cache",
                    "X-Accel-Buffering": "no",
                }
                sse_headers.update(_build_cors_headers(req_headers))
                return StreamingResponse(
                    _sse_gen(),
                    status_code=200,
                    media_type="text/event-stream; charset=utf-8",
                    headers=sse_headers,
                )

        code, resp_headers, raw_bytes = svc.dispatch_raw(
            request.method, full_path, body, headers=req_headers, client_ip=remote_ip
        )
        media_type = resp_headers.get("Content-Type", "application/json")
        return Response(
            content=raw_bytes,
            status_code=code,
            headers=resp_headers,
            media_type=media_type,
        )

    return fapp


if __name__ == "__main__":
    listen_host = os.environ.get("POPBOOK_API_HOST", "127.0.0.1")
    listen_port = int(os.environ.get("POPBOOK_API_PORT", "8090"))
    srv = create_http_server(listen_host, listen_port)
    print(f"Popbook Cloud Gateway listening on http://{listen_host}:{listen_port}", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        srv.server_close()
