"""
Popbook Deterministic Isomorphic Solvers & Keyframe Scene Invariant Verifier.

100% mathematically and structurally aligned with frontend `src/core/solvers.ts` & `src/core/cubeRollSolver.ts`:
1. `solve_grid_fold`      (GRID_FOLD_2D3D)
2. `solve_linear_motion`  (LINEAR_MOTION) + `sample_linear_motion`
3. `solve_cube_net`       (CUBE_NET_FOLD — all 11 valid hexomino nets + 田/凹/一线超四格 overlap detection)
4. `solve_solid_slice`    (SOLID_SLICE — Cylinder & Cube 0°~90° + eccentric offset, incl. 80° truncated_ellipse)
5. `solve_cube_roll`      (CUBE_ROLL_STAMP — SO(3) bottom-edge pivot rolling, quaternion pose & stamp tracker)
6. `verify_scene_invariants(problem_family, params, solution)` — Pre-dispatch conservation & consistency fuse.
"""

from __future__ import annotations

import math
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Dict, List, Literal, Optional, Set, Tuple, Union

try:
    from server.math_kernel import (
        ALL_16_FAMILIES,
        check_discrete_non_integer_violation,
        normalize_vlm_or_client_params,
        solve_balance_logic,
        solve_bar_fraction,
        solve_clock_time_money,
        solve_counters_blocks,
        solve_data_coords,
        solve_motion_extended,
        solve_pie_pigeonhole,
        solve_plane_morpher,
        solve_protractor_shadow,
        solve_universal_math,
        solve_voxel_container,
        verify_extended_engine_invariants,
    )
except ImportError:  # pragma: no cover
    from math_kernel import (  # type: ignore
        ALL_16_FAMILIES,
        check_discrete_non_integer_violation,
        normalize_vlm_or_client_params,
        solve_balance_logic,
        solve_bar_fraction,
        solve_clock_time_money,
        solve_counters_blocks,
        solve_data_coords,
        solve_motion_extended,
        solve_pie_pigeonhole,
        solve_plane_morpher,
        solve_protractor_shadow,
        solve_universal_math,
        solve_voxel_container,
        verify_extended_engine_invariants,
    )

SOLID_CYL_R: float = 0.8
SOLID_CYL_H: float = 1.8
SOLID_CUBE_S: float = 1.54
SOLID_OFFSET_SCALE: float = 0.58

SUPPORTED_FAMILIES = ALL_16_FAMILIES + ("LIVE_GEN_3D",)


def _js_round_int(val: float) -> int:
    """Match JavaScript Math.round(x) semantics (`floor(x + 0.5)`)."""
    return int(math.floor(val + 0.5))


def _js_fixed_num(val: float, digits: int) -> Union[int, float]:
    """Match JavaScript `Number(val.toFixed(digits))` formatting & rounding."""
    q = Decimal(10) ** (-digits) if digits > 0 else Decimal(1)
    rounded = float(Decimal(str(val)).quantize(q, rounding=ROUND_HALF_UP))
    if rounded == 0.0:
        return 0
    if float(rounded).is_integer():
        return int(rounded)
    return rounded


def _js_num_str(val: Union[int, float], digits: Optional[int] = None) -> str:
    """Match JavaScript `${Number(val.toFixed(digits))}` string interpolation."""
    v = _js_fixed_num(float(val), digits) if digits is not None else val
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


def _norm_cell(c: Any) -> Dict[str, int]:
    if isinstance(c, dict):
        return {"row": int(c["row"]), "col": int(c["col"])}
    if isinstance(c, (list, tuple)) and len(c) == 2:
        return {"row": int(c[0]), "col": int(c[1])}
    raise ValueError(f"Invalid GridCell representation: {c!r}")


def _cell_key(c: Dict[str, int]) -> Tuple[int, int]:
    return (c["row"], c["col"])


# ============================================================================
# 1. GRID_FOLD_2D3D Deterministic Solver
# ============================================================================


def solve_grid_fold(params: Dict[str, Any]) -> Dict[str, Any]:
    """100% isomorphic mirror of TS `solveGridFold(params)`."""
    rows = int(params["rows"])
    cols = int(params["cols"])
    fold_orientation: str = params.get("foldOrientation") or params.get("fold_orientation", "vertical")
    fold_index = int(params["foldIndex"] if "foldIndex" in params else params["fold_index"])
    fold_direction: str = params.get("foldDirection") or params.get("fold_direction", "high_to_low")
    raw_shaded = params.get("shadedCells") if "shadedCells" in params else params.get("shaded_cells", [])
    shaded_cells: List[Dict[str, int]] = [_norm_cell(c) for c in raw_shaded]
    shaded_set: Set[Tuple[int, int]] = {_cell_key(c) for c in shaded_cells}

    def is_moving_cell(r: int, c: int) -> bool:
        coord = c if fold_orientation == "vertical" else r
        return coord >= fold_index if fold_direction == "high_to_low" else coord < fold_index

    def reflect_cell(r: int, c: int) -> Dict[str, int]:
        if fold_orientation == "vertical":
            return {"row": r, "col": 2 * fold_index - 1 - c}
        return {"row": 2 * fold_index - 1 - r, "col": c}

    pairs: List[Dict[str, Any]] = []
    landed_shaded_targets: Set[Tuple[int, int]] = set()
    overlap_cells: List[Dict[str, int]] = []
    mismatch_cells: List[Dict[str, int]] = []

    for r in range(rows):
        for c in range(cols):
            if not is_moving_cell(r, c):
                continue
            source = {"row": r, "col": c}
            landing = reflect_cell(r, c)
            source_shaded = (r, c) in shaded_set
            target_in_bounds = 0 <= landing["row"] < rows and 0 <= landing["col"] < cols
            target_shaded = target_in_bounds and _cell_key(landing) in shaded_set

            status = "empty"
            if source_shaded and target_in_bounds and target_shaded:
                status = "overlap_ok"
                overlap_cells.append(landing)
                landed_shaded_targets.add(_cell_key(landing))
            elif source_shaded and target_in_bounds and not target_shaded:
                status = "mismatch_source_only"
                mismatch_cells.append(landing)
                landed_shaded_targets.add(_cell_key(landing))
            elif source_shaded and not target_in_bounds:
                status = "out_of_bounds_shaded"
                mismatch_cells.append(source)

            pairs.append(
                {
                    "source": source,
                    "landing": landing,
                    "sourceShaded": source_shaded,
                    "targetInBounds": target_in_bounds,
                    "targetShaded": target_shaded,
                    "status": status,
                }
            )

    unpaired_static_shaded: List[Dict[str, int]] = []
    for r in range(rows):
        for c in range(cols):
            if is_moving_cell(r, c):
                continue
            here = {"row": r, "col": c}
            if (r, c) in shaded_set and (r, c) not in landed_shaded_targets:
                unpaired_static_shaded.append(here)
                mismatch_cells.append(here)

    has_shaded_cells = len(shaded_cells) > 0
    is_full_overlap = has_shaded_cells and len(mismatch_cells) == 0
    if not has_shaded_cells:
        summary_text = "当前没有涂色格，请先点击纸面方格涂色后再折合验证。"
    elif is_full_overlap:
        summary_text = f"全部 {len(overlap_cells)} 组涂色格一一对应、完全重合！"
    else:
        summary_text = f"未完全重合：重合 {len(overlap_cells)} 处，存在 {len(mismatch_cells)} 处差异格。"

    return {
        "pairs": pairs,
        "unpairedStaticShaded": unpaired_static_shaded,
        "overlapCells": overlap_cells,
        "mismatchCells": mismatch_cells,
        "hasShadedCells": has_shaded_cells,
        "isFullOverlap": is_full_overlap,
        "summaryText": summary_text,
    }


# ============================================================================
# 2. LINEAR_MOTION Deterministic Solver & Keyframe Sampler
# ============================================================================


def solve_linear_motion(params: Dict[str, Any]) -> Dict[str, Any]:
    """100% isomorphic mirror of TS `solveLinearMotion(params)`."""
    mode: str = params["mode"]
    total_distance_m = float(params["totalDistanceM"] if "totalDistanceM" in params else params["total_distance_m"])
    actor_a_name: str = params.get("actorAName") or params.get("actor_a_name", "甲")
    actor_b_name: str = params.get("actorBName") or params.get("actor_b_name", "乙")
    speed_a = float(params["speedAMPerMin"] if "speedAMPerMin" in params else params["speed_a_m_per_min"])
    speed_b = float(params["speedBMPerMin"] if "speedBMPerMin" in params else params["speed_b_m_per_min"])
    unit_label: str = params.get("unitLabel") or params.get("unit_label", "m")
    time_unit_label: str = params.get("timeUnitLabel") or params.get("time_unit_label", "分")
    landmarks: List[Dict[str, Any]] = list(params.get("landmarks") or [])

    d_str = _js_num_str(total_distance_m)
    va_str = _js_num_str(speed_a)
    vb_str = _js_num_str(speed_b)

    if mode == "meet":
        rel = _js_fixed_num(speed_a + speed_b, 6)
        can_meet = rel > 0 and total_distance_m >= 0
        event_time_min = _js_fixed_num(total_distance_m / rel, 4) if can_meet else 0
        event_position_m = _js_fixed_num(speed_a * float(event_time_min), 4)

        equation_lines = [
            f"等量关系：{actor_a_name}路程 + {actor_b_name}路程 = 总路程 {d_str}{unit_label}",
            f"设出发后 x {time_unit_label}相遇：{va_str}x + {vb_str}x = {d_str}",
            f"{_js_num_str(rel)}x = {d_str}  ⇒  x = {_js_num_str(event_time_min, 2)}（{time_unit_label}）",
            f"相遇位置距{actor_a_name}起点：{va_str} × {_js_num_str(event_time_min, 2)} = {_js_num_str(event_position_m, 1)}{unit_label}",
        ]

        nearest_hint: Optional[str] = None
        if landmarks:
            sorted_lms = sorted(
                landmarks,
                key=lambda lm: abs(float(lm["positionM"]) - float(event_position_m)),
            )
            nearest = sorted_lms[0]
            diff = _js_round_int(abs(float(nearest["positionM"]) - float(event_position_m)))
            nearest_hint = (
                f"恰好在「{nearest['name']}」处相遇"
                if diff == 0
                else f"相遇点在「{nearest['name']}」附近（差 {diff}{unit_label}）"
            )

        res: Dict[str, Any] = {
            "canMeetOrCatch": can_meet,
            "eventTimeMin": event_time_min,
            "eventPositionM": event_position_m,
            "relativeSpeedMPerMin": rel,
            "equationLines": equation_lines,
            "maxTimeMin": max(event_time_min, 1),
        }
        if nearest_hint is not None:
            res["nearestLandmarkHint"] = nearest_hint
        return res

    # mode == 'pursuit'
    rel = _js_fixed_num(speed_a - speed_b, 6)
    can_catch = rel > 0 and total_distance_m >= 0
    event_time_min = _js_fixed_num(total_distance_m / rel, 4) if can_catch else 0
    event_position_m = _js_fixed_num(speed_a * float(event_time_min), 4) if can_catch else 0

    if can_catch:
        equation_lines = [
            f"等量关系：{actor_a_name}路程 - {actor_b_name}路程 = 初始相距 {d_str}{unit_label}",
            f"设出发后 x {time_unit_label}追上：{va_str}x - {vb_str}x = {d_str}",
            f"{_js_num_str(rel)}x = {d_str}  ⇒  x = {_js_num_str(event_time_min, 2)}（{time_unit_label}）",
            f"追上位置距{actor_a_name}起点：{va_str} × {_js_num_str(event_time_min, 2)} = {_js_num_str(event_position_m, 1)}{unit_label}",
        ]
        nearest_hint = f"出发后 {_js_num_str(event_time_min, 1)}{time_unit_label}在 {_js_num_str(event_position_m, 0)}{unit_label} 处追上"
    else:
        equation_lines = [
            f"同向出发：{actor_a_name}速度（{va_str}）≤ {actor_b_name}速度（{vb_str}）",
            f"每{time_unit_label}距离不会缩短，无法追上！",
        ]
        nearest_hint = None

    res = {
        "canMeetOrCatch": can_catch,
        "eventTimeMin": event_time_min,
        "eventPositionM": event_position_m,
        "relativeSpeedMPerMin": rel,
        "equationLines": equation_lines,
        "maxTimeMin": max(event_time_min, 1) if can_catch else 5,
    }
    if nearest_hint is not None:
        res["nearestLandmarkHint"] = nearest_hint
    return res


def sample_linear_motion(
    params: Dict[str, Any],
    solution: Dict[str, Any],
    progress: float,
) -> Dict[str, Any]:
    """100% isomorphic mirror of TS `sampleLinearMotion(params, solution, progress)`."""
    clamped = max(0.0, min(1.0, float(progress)))
    max_time = float(solution["maxTimeMin"])
    total_dist = float(params["totalDistanceM"] if "totalDistanceM" in params else params["total_distance_m"])
    speed_a = float(params["speedAMPerMin"] if "speedAMPerMin" in params else params["speed_a_m_per_min"])
    speed_b = float(params["speedBMPerMin"] if "speedBMPerMin" in params else params["speed_b_m_per_min"])

    t_min = _js_fixed_num(clamped * max_time, 3)
    dist_walked_a = _js_fixed_num(speed_a * float(t_min), 2)
    dist_walked_b = _js_fixed_num(speed_b * float(t_min), 2)

    can_event = bool(solution["canMeetOrCatch"])
    event_t = float(solution["eventTimeMin"])

    if params["mode"] == "meet":
        pos_a = min(_js_fixed_num(total_dist, 4), dist_walked_a)
        pos_b = max(0, _js_fixed_num(total_dist - float(dist_walked_b), 2))
        gap_m = _js_fixed_num(max(0.0, total_dist - float(dist_walked_a) - float(dist_walked_b)), 2)
    else:
        pos_a = dist_walked_a
        pos_b = _js_fixed_num(total_dist + float(dist_walked_b), 2)
        gap_m = _js_fixed_num(max(0.0, float(pos_b) - float(pos_a)), 2)

    return {
        "tMin": t_min,
        "posAM": pos_a,
        "posBM": pos_b,
        "distWalkedAM": dist_walked_a,
        "distWalkedBM": dist_walked_b,
        "gapM": gap_m,
        "hasReachedEvent": can_event and float(t_min) >= event_t - 1e-3,
    }


# ============================================================================
# 3. CUBE_NET_FOLD Deterministic 3D Hinge Frame Solver
# ============================================================================

Vec3 = List[int]

# Canonical catalogue of all 11 valid hexomino cube nets (6x 1-4-1, 3x 2-3-1, 1x 2-2-2, 1x 3-3)
CANONICAL_11_CUBE_NETS: Dict[str, List[Tuple[int, int]]] = {
    "1-4-1_A": [(0, 0), (1, 0), (1, 1), (1, 2), (1, 3), (2, 0)],
    "1-4-1_B": [(0, 0), (1, 0), (1, 1), (1, 2), (1, 3), (2, 1)],
    "1-4-1_C": [(0, 0), (1, 0), (1, 1), (1, 2), (1, 3), (2, 2)],
    "1-4-1_D": [(0, 0), (1, 0), (1, 1), (1, 2), (1, 3), (2, 3)],
    "1-4-1_E": [(0, 1), (1, 0), (1, 1), (1, 2), (1, 3), (2, 1)],
    "1-4-1_F": [(0, 2), (1, 0), (1, 1), (1, 2), (1, 3), (2, 1)],  # BSDB 5B P14
    "2-3-1_A": [(0, 0), (0, 1), (1, 1), (1, 2), (1, 3), (2, 1)],
    "2-3-1_B": [(0, 0), (0, 1), (1, 1), (1, 2), (1, 3), (2, 2)],
    "2-3-1_C": [(0, 0), (0, 1), (1, 1), (1, 2), (1, 3), (2, 3)],
    "2-2-2":   [(0, 0), (0, 1), (1, 1), (1, 2), (2, 2), (2, 3)],
    "3-3":     [(0, 0), (0, 1), (0, 2), (1, 2), (1, 3), (1, 4)],
}


def _round_vec(v: Tuple[float, float, float]) -> Vec3:
    return [_js_round_int(v[0]), _js_round_int(v[1]), _js_round_int(v[2])]


def solve_cube_net(params: Dict[str, Any]) -> Dict[str, Any]:
    """
    100% isomorphic mirror of TS `solveCubeNet(params)`.
    Recognizes all 11 valid hexomino cube nets (across any rotation/reflection) and
    accurately detects collisions on 田字格, 凹字型, 一线超四格, L型重折, and disconnected nets.
    """
    faces: List[Dict[str, Any]] = [
        {
            "id": int(f["id"]),
            "row": int(f["row"]),
            "col": int(f["col"]),
            "label": str(f.get("label", f["id"])),
            **({"color": f["color"]} if "color" in f else {}),
        }
        for f in params.get("faces", [])
    ]

    if not faces:
        return {
            "hingeTree": None,
            "isValidCube": False,
            "overlappingFacePairs": [],
            "oppositeMap": {},
            "faceNormalsAtFolded": {},
            "summaryText": "不能围成正方体：未提供展开图面片",
        }

    by_pos: Dict[Tuple[int, int], Dict[str, Any]] = {}
    by_id: Dict[int, Dict[str, Any]] = {}
    flat_overlap_pairs: List[List[int]] = []
    for f in faces:
        pos = (f["row"], f["col"])
        if pos in by_pos:
            flat_overlap_pairs.append([by_pos[pos]["id"], f["id"]])
        else:
            by_pos[pos] = f
        by_id[f["id"]] = f

    root_id = int(params.get("rootFaceId") if "rootFaceId" in params else params.get("root_face_id", faces[0]["id"]))
    root_face = by_id.get(root_id, faces[0])
    visited: Set[int] = {root_face["id"]}

    dirs = [
        (0, 1, "right"),
        (0, -1, "left"),
        (1, 0, "down"),
        (-1, 0, "up"),
    ]

    def build_tree(face: Dict[str, Any], parent_id: Optional[int], attach_dir: str) -> Dict[str, Any]:
        children: List[Dict[str, Any]] = []
        for dr, dc, dname in dirs:
            nb = by_pos.get((face["row"] + dr, face["col"] + dc))
            if nb is not None and nb["id"] not in visited:
                visited.add(nb["id"])
                children.append(build_tree(nb, face["id"], dname))
        return {
            "face": face,
            "parentId": parent_id,
            "attachDir": attach_dir,
            "children": children,
        }

    hinge_tree = build_tree(root_face, None, "root")
    face_normals: Dict[int, Vec3] = {}

    def fold_dfs(
        node: Dict[str, Any],
        right: Tuple[int, int, int],
        down: Tuple[int, int, int],
        up: Tuple[int, int, int],
    ) -> None:
        face_normals[node["face"]["id"]] = _round_vec((-up[0], -up[1], -up[2]))
        for child in node["children"]:
            ad = child["attachDir"]
            if ad == "right":
                nr, nd, nu = up, down, (-right[0], -right[1], -right[2])
            elif ad == "left":
                nr, nd, nu = (-up[0], -up[1], -up[2]), down, right
            elif ad == "down":
                nr, nd, nu = right, up, (-down[0], -down[1], -down[2])
            else:  # "up"
                nr, nd, nu = right, (-up[0], -up[1], -up[2]), down
            fold_dfs(child, nr, nd, nu)

    fold_dfs(hinge_tree, (1, 0, 0), (0, 1, 0), (0, 0, 1))

    normal_buckets: Dict[Tuple[int, int, int], List[int]] = {}
    for fid in sorted(face_normals.keys()):
        n = face_normals[fid]
        key = (n[0], n[1], n[2])
        normal_buckets.setdefault(key, []).append(fid)

    overlapping_face_pairs: List[List[int]] = list(flat_overlap_pairs)
    for ids in normal_buckets.values():
        if len(ids) > 1:
            for i in range(len(ids)):
                for j in range(i + 1, len(ids)):
                    overlapping_face_pairs.append([ids[i], ids[j]])

    is_valid_cube = (
        len(visited) == 6
        and len(faces) == 6
        and len(by_pos) == 6
        and len(normal_buckets) == 6
    )

    opposite_map: Dict[int, int] = {}
    if is_valid_cube:
        for f in faces:
            n = face_normals[f["id"]]
            opp_ids = normal_buckets.get((-n[0], -n[1], -n[2]))
            if opp_ids and len(opp_ids) == 1:
                opposite_map[f["id"]] = opp_ids[0]

    unique_pairs: List[str] = []
    if is_valid_cube:
        seen: Set[int] = set()
        for f in sorted(faces, key=lambda item: item["id"]):
            fid = f["id"]
            if fid in seen:
                continue
            opp_id = opposite_map.get(fid)
            if opp_id is not None:
                seen.add(fid)
                seen.add(opp_id)
                opp_label = by_id[opp_id]["label"] if opp_id in by_id else str(opp_id)
                unique_pairs.append(f"{f['label']}号面 ⇔ {opp_label}号面")

    if is_valid_cube:
        summary_text = "，".join(unique_pairs)
    elif overlapping_face_pairs:
        collision_desc = "、".join(
            f"{by_id.get(a, {}).get('label', a)}号与{by_id.get(b, {}).get('label', b)}号面重叠撞车"
            for a, b in overlapping_face_pairs
        )
        summary_text = f"不能围成正方体：{collision_desc}"
    else:
        summary_text = "不能围成正方体：展开图未连通或面数不足6个"

    return {
        "hingeTree": hinge_tree,
        "isValidCube": is_valid_cube,
        "overlappingFacePairs": overlapping_face_pairs,
        "oppositeMap": opposite_map,
        "faceNormalsAtFolded": face_normals,
        "summaryText": summary_text,
    }


# ============================================================================
# 4. SOLID_SLICE Deterministic 3D/2D Cross-Section Solver
# ============================================================================


def solve_solid_slice(params: Dict[str, Any]) -> Dict[str, Any]:
    """
    100% isomorphic mirror of TS `solveSolidSlice(params)`.
    Computes exact cross-section boundary of plane n·x = d (n = (sin α, cos α, 0))
    with Cylinder (R=0.8, H=1.8) or Cube (S=1.54), including 0°~90° tilt and eccentric offsets.
    """
    solid: str = params["solid"]
    tilt_deg = float(params.get("tiltAngleDeg") if "tiltAngleDeg" in params else params.get("tilt_angle_deg", 0.0))
    offset_norm = float(
        params.get("offsetNormalized") if "offsetNormalized" in params else params.get("offset_normalized", 0.0)
    )

    clamped_deg = max(0.0, min(90.0, abs(tilt_deg)))
    alpha = (clamped_deg * math.pi) / 180.0
    sin_a = math.sin(alpha)
    cos_a = math.cos(alpha)
    d = offset_norm * SOLID_OFFSET_SCALE

    if solid == "cylinder":
        r_cyl = SOLID_CYL_R
        h = SOLID_CYL_H / 2.0

        u_rad_lo = (-r_cyl - d * sin_a) / cos_a if cos_a > 1e-5 else -100.0
        u_rad_hi = (r_cyl - d * sin_a) / cos_a if cos_a > 1e-5 else 100.0
        u_cap_lo = (d * cos_a - h) / sin_a if sin_a > 1e-5 else -100.0
        u_cap_hi = (d * cos_a + h) / sin_a if sin_a > 1e-5 else 100.0

        u_lo = max(u_rad_lo, u_cap_lo)
        u_hi = min(u_rad_hi, u_cap_hi)

        if (
            (cos_a <= 1e-5 and abs(d * sin_a) >= r_cyl - 1e-3)
            or (sin_a <= 1e-5 and abs(d * cos_a) >= h - 1e-3)
            or (u_hi - u_lo < 1e-3)
        ):
            return {
                "sectionShapeName": "未切到实体",
                "sectionShapeEn": "empty",
                "cutsTopCap": False,
                "cutsBottomCap": False,
                "outline2D": [],
                "widthWorld": 0,
                "heightWorld": 0,
                "aspectRatioWidthToHeight": 1,
                "explanation": "当前切面偏离立体外部，未产生截面。",
            }

        cuts_top_cap = sin_a > 1e-4 and u_cap_lo > u_rad_lo + 1e-3
        cuts_bottom_cap = sin_a > 1e-4 and u_cap_hi < u_rad_hi - 1e-3

        steps = 48
        outline_2d: List[List[float]] = []
        max_z = 0.0
        for i in range(steps + 1):
            u = u_lo + ((u_hi - u_lo) * i) / steps
            xw = d * sin_a + u * cos_a
            z_max = math.sqrt(max(0.0, r_cyl * r_cyl - xw * xw))
            if z_max > max_z:
                max_z = z_max
            outline_2d.append([u, z_max])
        for i in range(steps, -1, -1):
            u = u_lo + ((u_hi - u_lo) * i) / steps
            xw = d * sin_a + u * cos_a
            z_max = math.sqrt(max(0.0, r_cyl * r_cyl - xw * xw))
            outline_2d.append([u, -z_max])

        width_world = _js_fixed_num(max_z * 2.0, 3)
        height_world = _js_fixed_num(u_hi - u_lo, 3)
        ratio = _js_fixed_num(float(width_world) / max(0.05, float(height_world)), 3)
        deg_int = _js_round_int(clamped_deg)

        if clamped_deg < 2.0:
            return {
                "sectionShapeName": "圆形",
                "sectionShapeEn": "circle",
                "cutsTopCap": False,
                "cutsBottomCap": False,
                "outline2D": outline_2d,
                "widthWorld": width_world,
                "heightWorld": height_world,
                "aspectRatioWidthToHeight": 1,
                "explanation": "平行于圆柱底面水平横切（0°），截面到中心轴处处等距，是一个正圆形。",
            }

        if clamped_deg > 88.5:
            is_sq = abs(float(width_world) - float(height_world)) < 0.04
            return {
                "sectionShapeName": "正方形" if is_sq else "长方形",
                "sectionShapeEn": "square" if is_sq else "rectangle",
                "cutsTopCap": True,
                "cutsBottomCap": True,
                "outline2D": outline_2d,
                "widthWorld": width_world,
                "heightWorld": height_world,
                "aspectRatioWidthToHeight": ratio,
                "explanation": "垂直于底面竖切（90°），上下底面各切出一条直弦，两侧柱面切出两条笔直母线，围成长方形。",
            }

        if not cuts_top_cap and not cuts_bottom_cap:
            return {
                "sectionShapeName": "椭圆形",
                "sectionShapeEn": "ellipse",
                "cutsTopCap": False,
                "cutsBottomCap": False,
                "outline2D": outline_2d,
                "widthWorld": width_world,
                "heightWorld": height_world,
                "aspectRatioWidthToHeight": ratio,
                "explanation": f"沿 {deg_int}° 斜切圆柱侧面且尚未碰到底面边缘（就像圆柱水杯微斜时的水面），截面是完整的椭圆形。",
            }

        if cuts_top_cap and cuts_bottom_cap:
            return {
                "sectionShapeName": "截口椭圆（上下直边鼓形）",
                "sectionShapeEn": "truncated_ellipse",
                "cutsTopCap": True,
                "cutsBottomCap": True,
                "outline2D": outline_2d,
                "widthWorld": width_world,
                "heightWorld": height_world,
                "aspectRatioWidthToHeight": ratio,
                "explanation": f"倾角达 {deg_int}°（超过临界角 48°），切刀已同时切穿上下两个底面！上下两端切出平行直边，左右两侧切在曲面上仍微弯（到 90° 时两侧才彻底变直成长方形）。",
            }

        return {
            "sectionShapeName": "单侧截口椭圆（拱形）",
            "sectionShapeEn": "arch_ellipse",
            "cutsTopCap": cuts_top_cap,
            "cutsBottomCap": cuts_bottom_cap,
            "outline2D": outline_2d,
            "widthWorld": width_world,
            "heightWorld": height_world,
            "aspectRatioWidthToHeight": ratio,
            "explanation": f"沿 {deg_int}° 斜切并触及其中一个底面，切到底面的一端形成平直弦边，其余边缘为椭圆弧线。",
        }

    # Cube (S = 1.54)
    h = SOLID_CUBE_S / 2.0
    u_x_lo = (-h - d * sin_a) / cos_a if cos_a > 1e-5 else -100.0
    u_x_hi = (h - d * sin_a) / cos_a if cos_a > 1e-5 else 100.0
    u_y_lo = (d * cos_a - h) / sin_a if sin_a > 1e-5 else -100.0
    u_y_hi = (d * cos_a + h) / sin_a if sin_a > 1e-5 else 100.0

    u_lo = max(u_x_lo, u_y_lo)
    u_hi = min(u_x_hi, u_y_hi)

    if (
        (cos_a <= 1e-5 and abs(d * sin_a) >= h - 1e-3)
        or (sin_a <= 1e-5 and abs(d * cos_a) >= h - 1e-3)
        or (u_hi - u_lo < 1e-3)
    ):
        return {
            "sectionShapeName": "未切到实体",
            "sectionShapeEn": "empty",
            "cutsTopCap": False,
            "cutsBottomCap": False,
            "outline2D": [],
            "widthWorld": 0,
            "heightWorld": 0,
            "aspectRatioWidthToHeight": 1,
            "explanation": "当前切面偏离正方体外部。",
        }

    outline_2d = [
        [u_lo, h],
        [u_hi, h],
        [u_hi, -h],
        [u_lo, -h],
    ]
    width_world = _js_fixed_num(2.0 * h, 3)
    height_world = _js_fixed_num(u_hi - u_lo, 3)
    ratio = _js_fixed_num(float(width_world) / max(0.05, float(height_world)), 3)
    is_parallel_face = clamped_deg < 1.5 or clamped_deg > 88.5
    is_sq = is_parallel_face and abs(float(width_world) - float(height_world)) < 0.02
    deg_int = _js_round_int(clamped_deg)

    return {
        "sectionShapeName": "正方形" if is_sq else "长方形",
        "sectionShapeEn": "square" if is_sq else "rectangle",
        "cutsTopCap": sin_a > 1e-4 and u_y_lo > u_x_lo + 1e-3,
        "cutsBottomCap": sin_a > 1e-4 and u_y_hi < u_x_hi - 1e-3,
        "outline2D": outline_2d,
        "widthWorld": width_world,
        "heightWorld": height_world,
        "aspectRatioWidthToHeight": ratio,
        "explanation": (
            f"平行于正方体表面切开（{deg_int}°），四条交线均与正方体棱等长且互相垂直，截面是正方形。"
            if is_sq
            else f"沿 {deg_int}° 斜切正方体，一对边等于正方体棱长（{_js_num_str(width_world)}），另一对斜截边长度变为 {_js_num_str(height_world)}（两邻边不等长），因此截面是长方形。"
        ),
    }


# ============================================================================
# 4b. CUBE_ROLL_STAMP Deterministic SO(3) Edge-Pivot Rolling & Stamp Solver
# ============================================================================


def _roll_cube_faces_once(faces: Dict[str, str], direction: str) -> Dict[str, str]:
    if direction == "right":
        return {
            "top": faces["left"],
            "bottom": faces["right"],
            "front": faces["front"],
            "back": faces["back"],
            "left": faces["bottom"],
            "right": faces["top"],
        }
    if direction == "left":
        return {
            "top": faces["right"],
            "bottom": faces["left"],
            "front": faces["front"],
            "back": faces["back"],
            "left": faces["top"],
            "right": faces["bottom"],
        }
    if direction == "down":
        return {
            "top": faces["back"],
            "bottom": faces["front"],
            "front": faces["top"],
            "back": faces["bottom"],
            "left": faces["left"],
            "right": faces["right"],
        }
    if direction == "up":
        return {
            "top": faces["front"],
            "bottom": faces["back"],
            "front": faces["bottom"],
            "back": faces["top"],
            "left": faces["left"],
            "right": faces["right"],
        }
    raise ValueError(f"Invalid RollDirection: {direction!r}")


def _step_kinematics_meta(direction: str) -> Dict[str, Any]:
    if direction == "right":
        return {"d_row": 0, "d_col": 1, "pivot_edge": "right_bottom", "axis": [0, 0, 1], "angle_sign": -1}
    if direction == "left":
        return {"d_row": 0, "d_col": -1, "pivot_edge": "left_bottom", "axis": [0, 0, 1], "angle_sign": 1}
    if direction == "down":
        return {"d_row": 1, "d_col": 0, "pivot_edge": "front_bottom", "axis": [1, 0, 0], "angle_sign": 1}
    if direction == "up":
        return {"d_row": -1, "d_col": 0, "pivot_edge": "back_bottom", "axis": [1, 0, 0], "angle_sign": -1}
    raise ValueError(f"Invalid RollDirection: {direction!r}")


def _quat_from_axis_angle(axis: List[int], angle_rad: float) -> List[float]:
    half = angle_rad / 2.0
    s = math.sin(half)
    return [axis[0] * s, axis[1] * s, axis[2] * s, math.cos(half)]


def _multiply_quat(a: List[float], b: List[float]) -> List[float]:
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]


def _normalize_quat(q: List[float]) -> List[float]:
    norm = math.hypot(q[0], q[1], q[2], q[3]) or 1.0
    return [q[0] / norm, q[1] / norm, q[2] / norm, q[3] / norm]


def _get_roll_cell_title(row: int, col: int, cell_labels: Optional[Dict[str, str]]) -> str:
    if cell_labels is not None:
        custom = cell_labels.get(f"{row},{col}")
        if custom is not None:
            return str(custom)
    return f"({row + 1},{col + 1})"


def _normalize_roll_direction(raw_dir: Any) -> str:
    s = str(raw_dir or "").strip().lower()
    if s in ("right", "e", "east", "右", "向右", "往右"):
        return "right"
    if s in ("left", "w", "west", "左", "向左", "往左"):
        return "left"
    if s in ("down", "s", "south", "forward", "下", "前", "向下", "向前", "往前"):
        return "down"
    if s in ("up", "n", "north", "backward", "上", "后", "向上", "向后", "往后"):
        return "up"
    return str(raw_dir)


def _classify_stamp_shape(width_x: float, depth_z: float) -> str:
    return "正方形" if abs(float(width_x) - float(depth_z)) < 1e-4 else "长方形"


def _resolve_initial_box_dims(solid_kind: str, raw_box_dims: Any) -> List[Union[int, float]]:
    if solid_kind != "cuboid":
        return [1, 1, 1]
    if isinstance(raw_box_dims, (list, tuple)) and len(raw_box_dims) == 3:
        try:
            vals = [float(v) for v in raw_box_dims]
            if all(math.isfinite(v) and v > 0.05 for v in vals):
                return [_js_fixed_num(vals[0], 4), _js_fixed_num(vals[1], 4), _js_fixed_num(vals[2], 4)]
        except (TypeError, ValueError):
            pass
    return [1, 0.55, 1]


def _build_default_cuboid_faces(box_dims: List[Union[int, float]]) -> Dict[str, str]:
    wx, hy, dz = float(box_dims[0]), float(box_dims[1]), float(box_dims[2])
    tb = _classify_stamp_shape(wx, dz)
    fb = _classify_stamp_shape(wx, hy)
    lr = _classify_stamp_shape(dz, hy)
    return {
        "top": tb,
        "bottom": tb,
        "front": fb,
        "back": fb,
        "left": lr,
        "right": lr,
    }


def _roll_box_dims_and_center_once(
    cur_dims: List[Union[int, float]],
    cur_center: List[Union[int, float]],
    direction: str,
) -> Tuple[List[Union[int, float]], List[Union[int, float]]]:
    cur_x, cur_y, cur_z = float(cur_dims[0]), float(cur_dims[1]), float(cur_dims[2])
    cx, _, cz = float(cur_center[0]), float(cur_center[1]), float(cur_center[2])
    if direction == "right":
        next_dims: List[Union[int, float]] = [_js_fixed_num(cur_y, 4), _js_fixed_num(cur_x, 4), _js_fixed_num(cur_z, 4)]
        next_cx = _js_fixed_num(cx + (cur_x + cur_y) / 2.0, 4)
        return next_dims, [next_cx, _js_fixed_num(float(next_dims[1]) / 2.0, 4), _js_fixed_num(cz, 4)]
    if direction == "left":
        next_dims = [_js_fixed_num(cur_y, 4), _js_fixed_num(cur_x, 4), _js_fixed_num(cur_z, 4)]
        next_cx = _js_fixed_num(cx - (cur_x + cur_y) / 2.0, 4)
        return next_dims, [next_cx, _js_fixed_num(float(next_dims[1]) / 2.0, 4), _js_fixed_num(cz, 4)]
    if direction == "down":
        next_dims = [_js_fixed_num(cur_x, 4), _js_fixed_num(cur_z, 4), _js_fixed_num(cur_y, 4)]
        next_cz = _js_fixed_num(cz + (cur_z + cur_y) / 2.0, 4)
        return next_dims, [_js_fixed_num(cx, 4), _js_fixed_num(float(next_dims[1]) / 2.0, 4), next_cz]
    if direction == "up":
        next_dims = [_js_fixed_num(cur_x, 4), _js_fixed_num(cur_z, 4), _js_fixed_num(cur_y, 4)]
        next_cz = _js_fixed_num(cz - (cur_z + cur_y) / 2.0, 4)
        return next_dims, [_js_fixed_num(cx, 4), _js_fixed_num(float(next_dims[1]) / 2.0, 4), next_cz]
    raise ValueError(f"Invalid RollDirection: {direction!r}")


def normalize_cube_roll_params(params: Dict[str, Any]) -> Dict[str, Any]:
    """Normalizes full or shorthand CubeRollParams into canonical CubeRollParams."""
    solid_kind = (
        "cuboid"
        if str(params.get("solidKind") or params.get("solid_kind") or "cube").strip().lower() == "cuboid"
        else "cube"
    )
    box_dims = _resolve_initial_box_dims(solid_kind, params.get("boxDims") or params.get("box_dims"))

    raw_steps = params.get("steps")
    if isinstance(raw_steps, list):
        steps = [_normalize_roll_direction(s) for s in raw_steps]
    else:
        default_cnt = 3 if solid_kind == "cuboid" else 6
        step_count = max(0, int(params.get("stepCount", params.get("step_count", default_cnt))))
        steps = ["right"] * step_count

    target_face_label: Optional[str] = (
        str(params["targetFaceLabel"])
        if params.get("targetFaceLabel") is not None
        else (
            str(params["target_face_label"])
            if params.get("target_face_label") is not None
            else ("正方形" if solid_kind == "cuboid" else "蓝")
        )
    )
    question_slot = "top" if params.get("questionSlot", params.get("question_slot")) == "top" else "bottom"

    if solid_kind == "cuboid" and "rows" not in params and "cols" not in params:
        r_cur, c_cur = 0, 0
        min_r = max_r = 0
        min_c = max_c = 0
        delta_map = {"right": (0, 1), "left": (0, -1), "down": (1, 0), "up": (-1, 0)}
        for s in steps:
            dr, dc = delta_map.get(s, (0, 1))
            r_cur += dr
            c_cur += dc
            min_r, max_r = min(min_r, r_cur), max(max_r, r_cur)
            min_c, max_c = min(min_c, c_cur), max(max_c, c_cur)
        rows = max(5, (max_r - min_r) + 5)
        cols = max(6, (max_c - min_c) + 3)
        start_row = int(params.get("startRow", params.get("start_row", -min_r + 2)))
        start_col = int(params.get("startCol", params.get("start_col", -min_c + 1)))
    else:
        rows = int(params.get("rows", 3))
        cols = int(params["cols"]) if "cols" in params else max(len(steps) + 1, 2)
        start_row = int(params.get("startRow", params.get("start_row", 1 if rows >= 2 else 0)))
        start_col = int(params.get("startCol", params.get("start_col", 0)))

    raw_faces = params.get("initialFaces") or params.get("initial_faces")
    face_keys = ("top", "bottom", "front", "back", "left", "right")
    if isinstance(raw_faces, dict) and all(k in raw_faces for k in face_keys):
        initial_faces = {k: str(raw_faces[k]) for k in face_keys}
    elif solid_kind == "cuboid":
        initial_faces = _build_default_cuboid_faces(box_dims)
    else:
        top_lbl = target_face_label or "蓝"
        initial_faces = {
            "top": top_lbl,
            "bottom": "底",
            "front": "前",
            "back": "后",
            "left": "左",
            "right": "右",
        }

    raw_labels = params.get("cellLabels") if "cellLabels" in params else params.get("cell_labels")
    if isinstance(raw_labels, dict):
        cell_labels: Optional[Dict[str, str]] = {str(k): str(v) for k, v in raw_labels.items()}
    elif solid_kind == "cuboid":
        cell_labels = {f"{start_row},{start_col}": "第1次"}
        r_ptr, c_ptr = start_row, start_col
        delta_map = {"right": (0, 1), "left": (0, -1), "down": (1, 0), "up": (-1, 0)}
        for idx_s, s_dir in enumerate(steps, start=2):
            dr, dc = delta_map.get(s_dir, (0, 1))
            r_ptr += dr
            c_ptr += dc
            cell_labels[f"{r_ptr},{c_ptr}"] = "第3次(?)" if idx_s == 3 else f"第{idx_s}次"
    elif start_col == 0 and all(s == "right" for s in steps):
        cell_labels = {f"{start_row},0": "起点"}
        for c in range(1, cols):
            cell_labels[f"{start_row},{c}"] = str(c)
    else:
        cell_labels = None

    norm: Dict[str, Any] = {
        "rows": rows,
        "cols": cols,
        "startRow": start_row,
        "startCol": start_col,
        "initialFaces": initial_faces,
        "steps": steps,
        "questionSlot": question_slot,
        "solidKind": solid_kind,
        "boxDims": box_dims,
    }
    if params.get("altDirectionDemo") is not None or params.get("alt_direction_demo") is not None:
        norm["altDirectionDemo"] = bool(params.get("altDirectionDemo", params.get("alt_direction_demo")))
    elif solid_kind == "cuboid":
        norm["altDirectionDemo"] = True
    if params.get("targetFace") is not None:
        norm["targetFace"] = params["targetFace"]
    if target_face_label is not None:
        norm["targetFaceLabel"] = target_face_label
    if cell_labels is not None:
        norm["cellLabels"] = cell_labels
    if isinstance(params.get("faceColors"), dict):
        norm["faceColors"] = dict(params["faceColors"])
    return norm


def solve_cube_roll(params: Dict[str, Any]) -> Dict[str, Any]:
    """
    100% isomorphic mirror of TS `solveCubeRoll(params)` in `src/core/cubeRollSolver.ts`.
    Supports both `'cube'` (unit cube / die) and `'cuboid'` (rectangular box rolling stamp shapes).
    """
    p = normalize_cube_roll_params(params)
    rows: int = p["rows"]
    cols: int = p["cols"]
    start_row: int = p["startRow"]
    start_col: int = p["startCol"]
    initial_faces: Dict[str, str] = p["initialFaces"]
    steps: List[str] = p["steps"]
    solid_kind: str = p.get("solidKind", "cube")
    init_dims: List[Union[int, float]] = list(p.get("boxDims") or [1, 1, 1])
    target_face_label: Optional[str] = p.get("targetFaceLabel")
    question_slot: str = p.get("questionSlot", "bottom")
    cell_labels: Optional[Dict[str, str]] = p.get("cellLabels")

    initial_quat: List[float] = [0.0, 0.0, 0.0, 1.0]
    start_title = _get_roll_cell_title(start_row, start_col, cell_labels)
    start_cx = _js_fixed_num(start_col - (cols - 1) / 2.0, 4)
    start_cz = _js_fixed_num(start_row - (rows - 1) / 2.0, 4)
    init_center: List[Union[int, float]] = [
        start_cx,
        _js_fixed_num(float(init_dims[1]) / 2.0, 4),
        start_cz,
    ]
    init_stamp_shape = _classify_stamp_shape(float(init_dims[0]), float(init_dims[2]))
    init_stamp_dims: List[Union[int, float]] = [init_dims[0], init_dims[2]]

    states: List[Dict[str, Any]] = [
        {
            "stepIndex": 0,
            "direction": None,
            "pivotEdge": None,
            "rotationAxis": None,
            "rotationAngleRad": 0,
            "row": start_row,
            "col": start_col,
            "cellTitle": start_title,
            "faces": dict(initial_faces),
            "stampLabel": init_stamp_shape if solid_kind == "cuboid" else initial_faces["bottom"],
            "topLabel": init_stamp_shape if solid_kind == "cuboid" else initial_faces["top"],
            "isTargetStamp": False,
            "quaternion": list(initial_quat),
            "curDims": list(init_dims),
            "worldCenter": list(init_center),
            "stampShape": init_stamp_shape,
            "stampDims": list(init_stamp_dims),
        }
    ]

    stamps_by_cell: Dict[str, Dict[str, Any]] = {}
    if solid_kind == "cuboid":
        stamps_by_cell[f"{start_row},{start_col}"] = {
            "row": start_row,
            "col": start_col,
            "cellTitle": start_title,
            "stampLabel": init_stamp_shape,
            "stepIndex": 0,
            "isTargetStamp": init_stamp_shape == "正方形",
            "stampShape": init_stamp_shape,
            "stampDims": list(init_stamp_dims),
            "worldCenter": list(init_center),
        }

    target_stamp_steps: List[int] = []
    target_stamp_cell_titles: List[str] = []
    out_of_bounds_step_index: Optional[int] = None

    cur_row = start_row
    cur_col = start_col
    cur_faces = dict(initial_faces)
    cur_quat = list(initial_quat)
    cur_dims = list(init_dims)
    cur_center = list(init_center)

    for i, direction in enumerate(steps):
        meta = _step_kinematics_meta(direction)
        next_row = cur_row + int(meta["d_row"])
        next_col = cur_col + int(meta["d_col"])

        if out_of_bounds_step_index is None and (
            next_row < 0 or next_row >= rows or next_col < 0 or next_col >= cols
        ):
            out_of_bounds_step_index = i + 1

        next_faces = _roll_cube_faces_once(cur_faces, direction)
        next_dims, next_center = _roll_box_dims_and_center_once(cur_dims, cur_center, direction)
        stamp_shape = _classify_stamp_shape(float(next_dims[0]), float(next_dims[2]))
        stamp_dims: List[Union[int, float]] = [next_dims[0], next_dims[2]]
        signed_angle = float(meta["angle_sign"]) * (math.pi / 2.0)
        dq = _quat_from_axis_angle(meta["axis"], signed_angle)
        next_quat = _normalize_quat(_multiply_quat(dq, cur_quat))
        step_index = i + 1
        cell_title = _get_roll_cell_title(next_row, next_col, cell_labels)
        eff_stamp_label = stamp_shape if solid_kind == "cuboid" else next_faces["bottom"]
        eff_top_label = stamp_shape if solid_kind == "cuboid" else next_faces["top"]
        is_target_stamp = (
            (stamp_shape == "正方形")
            if solid_kind == "cuboid"
            else (target_face_label is not None and next_faces["bottom"] == target_face_label)
        )

        step_state: Dict[str, Any] = {
            "stepIndex": step_index,
            "direction": direction,
            "pivotEdge": meta["pivot_edge"],
            "rotationAxis": list(meta["axis"]),
            "rotationAngleRad": signed_angle,
            "row": next_row,
            "col": next_col,
            "cellTitle": cell_title,
            "faces": next_faces,
            "stampLabel": eff_stamp_label,
            "topLabel": eff_top_label,
            "isTargetStamp": is_target_stamp,
            "quaternion": next_quat,
            "curDims": list(next_dims),
            "worldCenter": list(next_center),
            "stampShape": stamp_shape,
            "stampDims": stamp_dims,
        }

        states.append(step_state)
        stamps_by_cell[f"{next_row},{next_col}"] = {
            "row": next_row,
            "col": next_col,
            "cellTitle": cell_title,
            "stampLabel": eff_stamp_label,
            "stepIndex": step_index,
            "isTargetStamp": is_target_stamp,
            "stampShape": stamp_shape,
            "stampDims": stamp_dims,
            "worldCenter": list(next_center),
        }

        if is_target_stamp:
            target_stamp_steps.append(step_index)
            target_stamp_cell_titles.append(cell_title)

        cur_row = next_row
        cur_col = next_col
        cur_faces = next_faces
        cur_quat = next_quat
        cur_dims = next_dims
        cur_center = next_center

    final_state = states[-1]
    opposite_pairs: List[List[str]] = [
        [final_state["faces"]["top"], final_state["faces"]["bottom"]],
        [final_state["faces"]["front"], final_state["faces"]["back"]],
        [final_state["faces"]["left"], final_state["faces"]["right"]],
    ]

    if solid_kind == "cuboid":
        stamp_shapes: List[str] = [str(st.get("stampShape") or "长方形") for st in states]
        if len(states) >= 3:
            third_stamp_shape = str(states[2]["stampShape"])
        else:
            ref_dir = steps[0] if steps else "right"
            r1_dims, r1_ctr = _roll_box_dims_and_center_once(init_dims, init_center, ref_dir)
            r2_dims, _ = _roll_box_dims_and_center_once(r1_dims, r1_ctr, ref_dir)
            third_stamp_shape = _classify_stamp_shape(float(r2_dims[0]), float(r2_dims[2]))

        has_sq_face = (
            abs(float(init_dims[0]) - float(init_dims[2])) < 1e-4
            or abs(float(init_dims[0]) - float(init_dims[1])) < 1e-4
            or abs(float(init_dims[2]) - float(init_dims[1])) < 1e-4
        )
        alt_explain = (
            "换一个方向滚：若从平躺的正方形底面改向前/后滚，同样呈现「正方形 → 长方形 → 正方形 → 长方形」交替规律；若把立在窄长方形侧面的纸盒改向前/后绕侧面一圈滚，则会连续印出「长方形 → 长方形 → 长方形 → 长方形」！"
            if has_sq_face
            else "换一个方向滚：由于长方体长、宽、高各不相等，六个面都是长方形，换方向滚动时同样由另外两组不同宽窄的长方形面两两交替印出「长方形 → 长方形 → 长方形 → 长方形」！"
        )

        if len(steps) == 0:
            summary_text = f"长方体纸盒平放在起点，第1次底面印出「{states[0]['stampShape']}」。"
        elif len(states) >= 2:
            summary_text = (
                f"第1次印出{states[0]['stampShape']}，第2次印出{states[1]['stampShape']}，"
                f"接下来第3次印出的面是「{third_stamp_shape}」！沿该方向滚动依次印出「{' → '.join(stamp_shapes)}」交替规律。{alt_explain}"
            )
        else:
            summary_text = (
                f"第1次印出{states[0]['stampShape']}，第2次印出长方形，接下来第3次印出的面是「{third_stamp_shape}」！{alt_explain}"
            )

        return {
            "totalSteps": len(steps),
            "states": states,
            "stampsByCell": stamps_by_cell,
            "targetStampSteps": target_stamp_steps,
            "targetStampCellTitles": target_stamp_cell_titles,
            "oppositePairs": opposite_pairs,
            "finalState": final_state,
            "outOfBoundsStepIndex": out_of_bounds_step_index,
            "summaryText": summary_text,
            "solidKind": solid_kind,
            "boxDims": init_dims,
            "stampShapes": stamp_shapes,
            "thirdStampShape": third_stamp_shape,
            "altDirectionExplanation": alt_explain,
        }

    if len(steps) == 0:
        summary_text = f"正方体停在「{start_title}」，当前顶面是「{initial_faces['top']}」，底面是「{initial_faces['bottom']}」。"
    elif question_slot == "top":
        summary_text = (
            f"共翻滚 {len(steps)} 步到达「{final_state['cellTitle']}」，"
            f"最终顶面是「{final_state['topLabel']}」，底面印迹是「{final_state['stampLabel']}」。"
        )
    elif target_stamp_cell_titles:
        joined_titles = "、".join(target_stamp_cell_titles)
        summary_text = (
            f"共翻滚 {len(steps)} 步到达「{final_state['cellTitle']}」："
            f"「{target_face_label}」面共贴地印出 {len(target_stamp_cell_titles)} 次，依次落在 {joined_titles} 上！"
        )
    elif target_face_label:
        summary_text = (
            f"共翻滚 {len(steps)} 步到达「{final_state['cellTitle']}」，"
            f"底面印出「{final_state['stampLabel']}」，顶面朝上为「{final_state['topLabel']}」（「{target_face_label}」面尚未贴地）。"
        )
    else:
        summary_text = (
            f"共翻滚 {len(steps)} 步到达「{final_state['cellTitle']}」，"
            f"底面印出「{final_state['stampLabel']}」，顶面朝上为「{final_state['topLabel']}」。"
        )

    return {
        "totalSteps": len(steps),
        "states": states,
        "stampsByCell": stamps_by_cell,
        "targetStampSteps": target_stamp_steps,
        "targetStampCellTitles": target_stamp_cell_titles,
        "oppositePairs": opposite_pairs,
        "finalState": final_state,
        "outOfBoundsStepIndex": out_of_bounds_step_index,
        "summaryText": summary_text,
    }


def solve_by_family(problem_family: str, params: Dict[str, Any]) -> Dict[str, Any]:
    """Unified dispatcher mapping all 16 problem_family engines -> deterministic solver."""
    if problem_family == "GRID_FOLD_2D3D":
        return solve_grid_fold(params)
    if problem_family == "LINEAR_MOTION":
        return solve_linear_motion(params)
    if problem_family == "CUBE_NET_FOLD":
        return solve_cube_net(params)
    if problem_family == "SOLID_SLICE":
        return solve_solid_slice(params)
    if problem_family == "CUBE_ROLL_STAMP":
        return solve_cube_roll(params)
    if problem_family == "COUNTERS_BLOCKS_3D":
        return solve_counters_blocks(params)
    if problem_family == "BAR_FRACTION_3D":
        return solve_bar_fraction(params)
    if problem_family == "BALANCE_LOGIC_3D":
        return solve_balance_logic(params)
    if problem_family == "MOTION_EXTENDED_3D":
        return solve_motion_extended(params)
    if problem_family == "PLANE_MORPHER_3D":
        return solve_plane_morpher(params)
    if problem_family == "VOXEL_CONTAINER_3D":
        return solve_voxel_container(params)
    if problem_family == "DATA_COORDS_3D":
        return solve_data_coords(params)
    if problem_family == "UNIVERSAL_MATH_3D":
        return solve_universal_math(params)
    if problem_family == "CLOCK_TIME_MONEY_3D":
        return solve_clock_time_money(params)
    if problem_family == "PROTRACTOR_SHADOW_3D":
        return solve_protractor_shadow(params)
    if problem_family == "PIE_PIGEONHOLE_3D":
        return solve_pie_pigeonhole(params)
    if problem_family == "LIVE_GEN_3D":
        steps = list(params.get("steps") or [])
        eq_lines = list(params.get("equationLines") or [])
        return {
            "isValid": bool(str(params.get("sceneCode") or "").strip()) and len(steps) >= 1,
            "title": str(params.get("title") or "实时 3D 互动讲题"),
            "summaryText": str(params.get("summaryText") or ""),
            "fullAnswerText": str(params.get("fullAnswerText") or ""),
            "equationLines": eq_lines,
            "steps": steps,
            "sceneCode": str(params.get("sceneCode") or ""),
            "generatedModel": params.get("generatedModel"),
        }
    raise ValueError(f"Unsupported problem_family for deterministic solver: {problem_family!r}")


# ============================================================================
# 5. Pre-Dispatch Keyframe & Geometric Conservation Verifier (Circuit Breaker)
# ============================================================================


def _polygon_area_abs(pts: List[List[float]]) -> float:
    if len(pts) < 3:
        return 0.0
    acc = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1 = float(pts[i][0]), float(pts[i][1])
        x2, y2 = float(pts[(i + 1) % n][0]), float(pts[(i + 1) % n][1])
        acc += x1 * y2 - x2 * y1
    return 0.5 * abs(acc)


def verify_scene_invariants(
    problem_family: str,
    params: Dict[str, Any],
    solution: Dict[str, Any],
    stem_text: str = "",
) -> Dict[str, Any]:
    """
    Executes strict geometric/kinematic conservation checks before dispatching any
    scene payload to the client:
    - GRID_FOLD_2D3D: grid bounds, reflection involution bijection, shaded-cell count conservation
      (`2 * |overlap| + |mismatch| == |unique_shaded|`), verdict flag consistency.
    - LINEAR_MOTION: t=0 initial gap conservation, t=event coordinate coincidence (`|posA - posB| ~ 0`),
      and distance sum/difference conservation.
    - CUBE_NET_FOLD: unit-square count conservation, unit normal norm=1, closed-cube Gauss surface
      vector sum (`sum(n_i) == [0,0,0]`), symmetric non-conflicting opposite faces (`n_i + n_opp == 0`).
    - SOLID_SLICE: positive shoelace section area, outline2D bounding-box == (heightWorld, widthWorld),
      physical solid envelope bounds, and shape-classification consistency.
    """
    violations: List[str] = []
    checked: List[str] = []

    if not isinstance(params, dict) or not isinstance(solution, dict):
        return {
            "passed": False,
            "violations": ["params or solution is not a valid dictionary"],
            "checked_invariants": [],
        }

    if problem_family == "GRID_FOLD_2D3D":
        checked.extend(
            [
                "grid_dimensions_and_crease_bounds",
                "reflection_involution_bijection",
                "shaded_cell_count_conservation",
                "verdict_consistency",
            ]
        )
        rows = int(params.get("rows", 0))
        cols = int(params.get("cols", 0))
        orientation = params.get("foldOrientation") or params.get("fold_orientation", "vertical")
        fold_idx = int(params.get("foldIndex") if "foldIndex" in params else params.get("fold_index", 0))
        max_crease = (cols - 1) if orientation == "vertical" else (rows - 1)
        if rows < 1 or cols < 1 or rows > 24 or cols > 24:
            violations.append(f"Grid dimensions out of valid range: {rows}x{cols}")
        if orientation not in ("vertical", "horizontal"):
            violations.append(f"Unsupported foldOrientation: {orientation!r} (diagonal fold is out of V1 scope)")
        if not (1 <= fold_idx <= max_crease):
            violations.append(f"foldIndex={fold_idx} out of interior crease bounds [1, {max_crease}]")

        raw_shaded = params.get("shadedCells") if "shadedCells" in params else params.get("shaded_cells", [])
        shaded_set: Set[Tuple[int, int]] = set()
        for raw_c in raw_shaded:
            c = _norm_cell(raw_c)
            if not (0 <= c["row"] < rows and 0 <= c["col"] < cols):
                violations.append(f"Shaded cell ({c['row']},{c['col']}) outside {rows}x{cols} grid")
            shaded_set.add((c["row"], c["col"]))

        # Reflection involution check on every mapped pair
        pairs = solution.get("pairs", [])
        for p in pairs:
            src = p["source"]
            lnd = p["landing"]
            if orientation == "vertical":
                back_col = 2 * fold_idx - 1 - lnd["col"]
                if lnd["row"] != src["row"] or back_col != src["col"]:
                    violations.append(f"Reflection non-involutive for pair {src} -> {lnd}")
            else:
                back_row = 2 * fold_idx - 1 - lnd["row"]
                if back_row != src["row"] or lnd["col"] != src["col"]:
                    violations.append(f"Reflection non-involutive for pair {src} -> {lnd}")

        overlap = solution.get("overlapCells", [])
        mismatch = solution.get("mismatchCells", [])
        # Exact shaded-area conservation law: 2 * |overlap| + |mismatch| == |unique_shaded|
        if 2 * len(overlap) + len(mismatch) != len(shaded_set):
            violations.append(
                f"Shaded cell conservation violated: 2*{len(overlap)} + {len(mismatch)} != {len(shaded_set)}"
            )

        expected_full = len(shaded_set) > 0 and len(mismatch) == 0
        if bool(solution.get("isFullOverlap")) != expected_full:
            violations.append(
                f"isFullOverlap={solution.get('isFullOverlap')} contradicts mismatch count={len(mismatch)}"
            )

    elif problem_family == "LINEAR_MOTION":
        checked.extend(
            [
                "positive_distance_and_non_negative_speeds",
                "t0_initial_separation_keyframe",
                "event_instant_coordinate_coincidence",
                "distance_equation_conservation",
            ]
        )
        mode = params.get("mode")
        total_d = float(params.get("totalDistanceM") if "totalDistanceM" in params else params.get("total_distance_m", -1))
        va = float(params.get("speedAMPerMin") if "speedAMPerMin" in params else params.get("speed_a_m_per_min", -1))
        vb = float(params.get("speedBMPerMin") if "speedBMPerMin" in params else params.get("speed_b_m_per_min", -1))

        if mode not in ("meet", "pursuit"):
            violations.append(f"Invalid motion mode: {mode!r}")
        if total_d <= 0 or va < 0 or vb < 0:
            violations.append(f"Non-physical motion parameters: d={total_d}, va={va}, vb={vb}")

        if not violations:
            snap0 = sample_linear_motion(params, solution, 0.0)
            if abs(float(snap0["gapM"]) - total_d) > 0.05:
                violations.append(f"t=0 gapM ({snap0['gapM']}) != totalDistanceM ({total_d})")

            can_event = bool(solution.get("canMeetOrCatch"))
            ev_t = float(solution.get("eventTimeMin", 0.0))
            ev_pos = float(solution.get("eventPositionM", 0.0))
            max_t = float(solution.get("maxTimeMin", 1.0))

            if can_event:
                if ev_t <= 0 or max_t < ev_t - 1e-4:
                    violations.append(f"Invalid eventTimeMin={ev_t} / maxTimeMin={max_t}")
                else:
                    snap_ev = sample_linear_motion(params, solution, ev_t / max_t)
                    if abs(float(snap_ev["posAM"]) - float(snap_ev["posBM"])) > 0.15:
                        violations.append(
                            f"Event coordinate mismatch: posA={snap_ev['posAM']} vs posB={snap_ev['posBM']}"
                        )
                    if abs(float(snap_ev["posAM"]) - ev_pos) > 0.15:
                        violations.append(
                            f"eventPositionM={ev_pos} disagrees with sampled posAM={snap_ev['posAM']}"
                        )
                    if mode == "meet":
                        if abs((va + vb) * ev_t - total_d) > 0.1:
                            violations.append("Meet distance sum (va+vb)*t != totalDistanceM")
                        if not (-0.05 <= ev_pos <= total_d + 0.05):
                            violations.append(f"Meeting position {ev_pos} outside segment [0, {total_d}]")
                    else:
                        if abs((va - vb) * ev_t - total_d) > 0.1:
                            violations.append("Pursuit distance diff (va-vb)*t != totalDistanceM")
            else:
                if mode == "meet" and (va + vb) > 0 and total_d > 0:
                    violations.append("Meet problem with positive relative speed marked canMeetOrCatch=False")
                if mode == "pursuit" and (va - vb) > 0 and total_d > 0:
                    violations.append("Catchable pursuit marked canMeetOrCatch=False")

    elif problem_family == "CUBE_NET_FOLD":
        checked.extend(
            [
                "six_unit_squares_area_conservation",
                "unit_normal_orthogonality",
                "closed_polyhedron_normal_sum_zero",
                "opposite_face_antiparallel_symmetry",
            ]
        )
        faces = params.get("faces", [])
        if len(faces) != 6:
            violations.append(f"Cube net requires exactly 6 unit square faces, got {len(faces)}")

        coords = {(int(f["row"]), int(f["col"])) for f in faces}
        if len(coords) != len(faces):
            violations.append("Duplicate 2D (row, col) coordinates in flat net")

        normals = solution.get("faceNormalsAtFolded", {})
        for fid, n in normals.items():
            norm_sq = int(n[0]) ** 2 + int(n[1]) ** 2 + int(n[2]) ** 2
            if norm_sq != 1:
                violations.append(f"Face {fid} normal {n} is not a unit axis vector")

        is_valid = bool(solution.get("isValidCube"))
        opp_map: Dict[Any, Any] = solution.get("oppositeMap", {})
        overlaps = solution.get("overlappingFacePairs", [])

        if is_valid:
            if len(normals) != 6 or len(overlaps) > 0:
                violations.append("isValidCube=True despite missing normals or overlapping face pairs")
            # Gauss closed-surface vector conservation: sum of 6 unit normals MUST equal (0, 0, 0)
            sx = sum(int(n[0]) for n in normals.values())
            sy = sum(int(n[1]) for n in normals.values())
            sz = sum(int(n[2]) for n in normals.values())
            if (sx, sy, sz) != (0, 0, 0):
                violations.append(f"Closed cube normal vector sum != (0,0,0): got {(sx, sy, sz)}")

            norm_opp = {int(k): int(v) for k, v in opp_map.items()}
            if len(norm_opp) != 6:
                violations.append(f"Valid cube must have 6 oppositeMap entries, got {len(norm_opp)}")
            for fid, oid in norm_opp.items():
                if fid == oid or norm_opp.get(oid) != fid:
                    violations.append(f"Non-symmetric oppositeMap entry: {fid} <-> {oid}")
                nf = normals.get(fid) or normals.get(str(fid))
                no = normals.get(oid) or normals.get(str(oid))
                if nf and no and [nf[0] + no[0], nf[1] + no[1], nf[2] + no[2]] != [0, 0, 0]:
                    violations.append(f"Opposite faces {fid} and {oid} normals are not antiparallel: {nf} vs {no}")
        else:
            if len(opp_map) > 0:
                violations.append("Invalid cube net must not expose fake oppositeMap pairs")

    elif problem_family == "SOLID_SLICE":
        checked.extend(
            [
                "solid_type_and_angle_bounds",
                "positive_section_shoelace_area",
                "outline2d_bbox_matches_world_dimensions",
                "solid_envelope_and_shape_label_consistency",
            ]
        )
        solid = params.get("solid")
        tilt = abs(float(params.get("tiltAngleDeg") if "tiltAngleDeg" in params else params.get("tilt_angle_deg", 0.0)))
        if solid not in ("cylinder", "cube"):
            violations.append(f"Unsupported solid type: {solid!r}")
        if tilt > 90.0 + 1e-6:
            violations.append(f"tiltAngleDeg={tilt} exceeds [0, 90] range")

        shape_en = solution.get("sectionShapeEn")
        outline = solution.get("outline2D", [])
        w_world = float(solution.get("widthWorld", 0.0))
        h_world = float(solution.get("heightWorld", 0.0))

        if shape_en != "empty":
            if len(outline) < 4:
                violations.append("Non-empty cross section has fewer than 4 boundary vertices")
            else:
                area = _polygon_area_abs(outline)
                if area <= 1e-5:
                    violations.append(f"Cross-section polygon area is non-positive: {area}")
                us = [float(p[0]) for p in outline]
                zs = [float(p[1]) for p in outline]
                span_u = max(us) - min(us)
                span_z = max(zs) - min(zs)
                if abs(span_u - h_world) > 0.02 or abs(span_z - w_world) > 0.02:
                    violations.append(
                        f"outline2D bbox ({span_z:.3f}, {span_u:.3f}) != (widthWorld={w_world}, heightWorld={h_world})"
                    )

            if solid == "cylinder":
                max_diag = math.hypot(2.0 * SOLID_CYL_R, SOLID_CYL_H) + 0.02
                if w_world > 2.0 * SOLID_CYL_R + 0.02 or h_world > max_diag:
                    violations.append(f"Cylinder section ({w_world}, {h_world}) exceeds physical cylinder envelope")
                if bool(solution.get("cutsTopCap")) and bool(solution.get("cutsBottomCap")) and tilt <= 88.5:
                    if shape_en != "truncated_ellipse":
                        violations.append(
                            f"Cylinder cut piercing both caps at {tilt}° must be truncated_ellipse, got {shape_en}"
                        )
            elif solid == "cube":
                max_slope = math.sqrt(2.0) * SOLID_CUBE_S + 0.02
                if w_world > SOLID_CUBE_S + 0.02 or h_world > max_slope:
                    violations.append(f"Cube section ({w_world}, {h_world}) exceeds physical cube envelope")
                if 2.0 <= tilt <= 88.0 and shape_en == "square":
                    violations.append(f"Oblique {tilt}° slice of cube cannot be a square")

    elif problem_family == "CUBE_ROLL_STAMP":
        checked.extend(
            [
                "grid_bounds_and_step_count",
                "so3_unit_quaternion_conservation",
                "six_face_bijection_and_opposite_pair_invariance",
                "target_stamp_step_consistency",
            ]
        )
        p_norm = normalize_cube_roll_params(params)
        rows = int(p_norm["rows"])
        cols = int(p_norm["cols"])
        s_row = int(p_norm["startRow"])
        s_col = int(p_norm["startCol"])
        steps = p_norm["steps"]

        if rows < 1 or cols < 1 or rows > 32 or cols > 64:
            violations.append(f"Cube roll grid dimensions out of range: {rows}x{cols}")
        if not (0 <= s_row < rows and 0 <= s_col < cols):
            violations.append(f"Start cell ({s_row},{s_col}) outside {rows}x{cols} grid")
        if len(steps) > 64:
            violations.append(f"Too many roll steps: {len(steps)}")
        for d in steps:
            if d not in ("right", "left", "down", "up"):
                violations.append(f"Invalid roll direction: {d!r}")

        if solution.get("outOfBoundsStepIndex") is not None:
            violations.append(f"Cube rolled out of bounds at step {solution['outOfBoundsStepIndex']}")

        states = solution.get("states", [])
        total_steps = int(solution.get("totalSteps", -1))
        if total_steps != len(steps) or len(states) != len(steps) + 1:
            violations.append(f"State count {len(states)} != totalSteps + 1 ({len(steps) + 1})")

        init_faces = p_norm["initialFaces"]
        init_face_multiset = sorted(init_faces.values())
        init_opp_set = {
            tuple(sorted((init_faces["top"], init_faces["bottom"]))),
            tuple(sorted((init_faces["front"], init_faces["back"]))),
            tuple(sorted((init_faces["left"], init_faces["right"]))),
        }

        for st in states:
            q = st.get("quaternion", [0, 0, 0, 0])
            if len(q) != 4 or abs(math.hypot(q[0], q[1], q[2], q[3]) - 1.0) > 1e-4:
                violations.append(f"Step {st.get('stepIndex')} quaternion {q} violates unit norm")
            f = st.get("faces", {})
            if sorted(f.values()) != init_face_multiset:
                violations.append(f"Step {st.get('stepIndex')} face labels not conserved: {f}")
            opp_here = {
                tuple(sorted((f.get("top", ""), f.get("bottom", "")))),
                tuple(sorted((f.get("front", ""), f.get("back", "")))),
                tuple(sorted((f.get("left", ""), f.get("right", "")))),
            }
            if opp_here != init_opp_set:
                violations.append(f"Step {st.get('stepIndex')} opposite face pairs violated conservation")

        expected_target_steps = [int(st["stepIndex"]) for st in states[1:] if st.get("isTargetStamp")]
        if list(solution.get("targetStampSteps", [])) != expected_target_steps:
            violations.append(
                f"targetStampSteps={solution.get('targetStampSteps')} != {expected_target_steps}"
            )
    elif problem_family == "LIVE_GEN_3D":
        try:
            from server.live_3d_generator import validate_scene_code_security_and_syntax
        except ImportError:  # pragma: no cover
            from live_3d_generator import validate_scene_code_security_and_syntax  # type: ignore

        checked.extend(
            [
                "live_3d_scene_code_non_empty",
                "live_3d_steps_present",
                "live_3d_js_security_and_v8_syntax",
            ]
        )
        scene_code = str(params.get("sceneCode") or solution.get("sceneCode") or "").strip()
        steps_list = params.get("steps") if isinstance(params.get("steps"), list) else solution.get("steps")
        if not isinstance(steps_list, list) or len(steps_list) < 1:
            violations.append("LIVE_GEN_3D requires at least 1 step in steps[]")
        ok_js, err_js = validate_scene_code_security_and_syntax(scene_code)
        if not ok_js:
            violations.append(err_js or "Invalid LIVE_GEN_3D sceneCode")
    elif problem_family in (
        "COUNTERS_BLOCKS_3D",
        "BAR_FRACTION_3D",
        "BALANCE_LOGIC_3D",
        "MOTION_EXTENDED_3D",
        "PLANE_MORPHER_3D",
        "VOXEL_CONTAINER_3D",
        "DATA_COORDS_3D",
        "UNIVERSAL_MATH_3D",
        "CLOCK_TIME_MONEY_3D",
        "PROTRACTOR_SHADOW_3D",
        "PIE_PIGEONHOLE_3D",
    ):
        return verify_extended_engine_invariants(problem_family, params, solution, stem_text=stem_text)
    else:
        violations.append(f"Unknown problem_family: {problem_family!r}")

    return {
        "passed": len(violations) == 0,
        "violations": violations,
        "checked_invariants": checked,
    }


# Legacy compatibility alias for `solve_grid_fold_py`
def solve_grid_fold_py(
    rows: int,
    cols: int,
    fold_orientation: Literal["vertical", "horizontal"],
    fold_index: int,
    fold_direction: Literal["high_to_low", "low_to_high"],
    shaded_cells: List[Tuple[int, int]],
) -> Dict[str, Any]:
    sol = solve_grid_fold(
        {
            "rows": rows,
            "cols": cols,
            "foldOrientation": fold_orientation,
            "foldIndex": fold_index,
            "foldDirection": fold_direction,
            "shadedCells": [{"row": r, "col": c} for r, c in shaded_cells],
        }
    )
    return {
        "overlap_cells": [(c["row"], c["col"]) for c in sol["overlapCells"]],
        "mismatch_cells": [(c["row"], c["col"]) for c in sol["mismatchCells"]],
        "is_full_overlap": sol["isFullOverlap"],
    }


# CamelCase exports matching TypeScript naming if desired by callers
solveGridFold = solve_grid_fold
solveLinearMotion = solve_linear_motion
sampleLinearMotion = sample_linear_motion
solveCubeNet = solve_cube_net
solveSolidSlice = solve_solid_slice
solveCubeRoll = solve_cube_roll
solveCountersBlocks = solve_counters_blocks
solveBarFraction = solve_bar_fraction
solveBalanceLogic = solve_balance_logic
solveMotionExtended = solve_motion_extended
solvePlaneMorpher = solve_plane_morpher
solveVoxelContainer = solve_voxel_container
solveDataCoords = solve_data_coords
solveUniversalMath = solve_universal_math
solveClockTimeMoney = solve_clock_time_money
solveProtractorShadow = solve_protractor_shadow
solvePiePigeonhole = solve_pie_pigeonhole
