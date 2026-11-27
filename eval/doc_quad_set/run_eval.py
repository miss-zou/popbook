#!/usr/bin/env python3
"""
Document Quad Detection Benchmark Suite (`eval/doc_quad_set/run_eval.py`)

Evaluates 6+ document corner detection candidates on 11 EXIF-upright real iPhone photos
(`IMG_3788.jpg` .. `IMG_3798.jpg`) against `gt.json`:
  A. Frontend handwritten tracker (`src/core/liveDocQuadTracker.ts` via Node + esbuild)
     - A (`180x240` / `240x180`) + A_prod (`144x192` / `192x144`, exact online resolution)
  B. Current Server Stage 0 (`server/doc_rectifier.py` `DocumentRectifier` with `lcnet100` -> `opencv_quad`)
  C. DocAligner `lcnet100` standalone (official `heatmap_reg/infer.py`)
  D. DocAligner `fastvit_t8` standalone (official `heatmap_reg/infer.py`)
  E. DocAligner `fastvit_sa24` standalone (official `heatmap_reg/infer.py`)
  E2. DocAligner `fastvit_sa24` + general multi-peak convex geometric post-processing
  F. DocAligner `lcnet050` point regression standalone (official `point_reg/infer.py`)
  G. TextIn `crop_enhance_image` (`only_position=1`, cached in `cache_textin/`, keys from `~/.popbook_textin.env`)

Pass criterion per image:
  IoU >= 0.90 AND GT area coverage >= 0.97 (<= 3% of target page clipped).
"""

from __future__ import annotations

import argparse
import io
import itertools
import json
import math
import statistics
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageOps

REPO_ROOT = Path("/Users/josen/.gemini/antigravity/scratch/popbook")
EVAL_DIR = REPO_ROOT / "eval" / "doc_quad_set"
RAW_DIR = EVAL_DIR / "raw"
MODELS_DIR = REPO_ROOT / "eval" / "models"
GT_PATH = EVAL_DIR / "gt.json"
TEXTIN_ENV_PATH = Path.home() / ".popbook_textin.env"
TEXTIN_CACHE_DIR = EVAL_DIR / "cache_textin"
TEXTIN_API_URL = (
    "https://api.textin.com/ai/service/v1/crop_enhance_image"
    "?crop_image=1&only_position=1&enhance_mode=-1&correct_direction=0&dewarp_image=0"
)

sys.path.insert(0, str(REPO_ROOT))
from server.doc_rectifier import (  # noqa: E402
    DocumentRectifier,
    _quad_clips_borderless_white_page,
    _validate_quad_geometry,
    _warp_perspective_quad,
)


# ============================================================================
# 1. Upright Image Loading & Exact Geometry Metrics
# ============================================================================


def load_upright_rgb(path: Path) -> np.ndarray:
    """Loads an image and strictly applies EXIF orientation so pixels are upright RGB."""
    with Image.open(path) as im:
        im_up = ImageOps.exif_transpose(im).convert("RGB")
        return np.asarray(im_up, dtype=np.uint8)


def order_quad_cw(pts: np.ndarray) -> np.ndarray:
    """Orders 4 points clockwise starting from TL in image coordinates (+X right, +Y down)."""
    pts = np.asarray(pts, dtype=np.float64).reshape(4, 2)
    cx, cy = float(np.mean(pts[:, 0])), float(np.mean(pts[:, 1]))
    # Clockwise in image coords (+Y down) = increasing atan2(y - cy, x - cx)
    angles = np.arctan2(pts[:, 1] - cy, pts[:, 0] - cx)
    order = np.argsort(angles)
    cw = pts[order]
    # Rotate cyclic list so TL (min x+y) is index 0
    tl_idx = int(np.argmin(cw[:, 0] + cw[:, 1]))
    return np.roll(cw, -tl_idx, axis=0)


def polygon_iou_and_coverage(
    pred_quad: np.ndarray,
    gt_quad: np.ndarray,
    raster_size: int = 1000,
) -> Tuple[float, float, float]:
    """
    Computes exact (iou, gt_coverage, pred_area_ratio) between predicted quad and GT quad
    in normalized [0, 1] coordinates via high-resolution polygon rasterization (1000x1000,
    precision < 0.0005 and completely safe even for concave/self-intersecting predictions).
    Also supports out-of-bounds predicted coordinates by mapping [-0.5, 1.5] onto canvas.
    """
    # Map [-0.5, 1.5] -> [0, 2*raster_size] so slightly OOB predicted corners don't clip union!
    span = 2.0
    offset = 0.5
    S = raster_size * 2

    def _to_canvas(q: np.ndarray) -> np.ndarray:
        scaled = (np.asarray(q, dtype=np.float64) + offset) / span * S
        return np.round(scaled).astype(np.int32)

    m_gt = np.zeros((S, S), dtype=np.uint8)
    m_pr = np.zeros((S, S), dtype=np.uint8)
    cv2.fillPoly(m_gt, [_to_canvas(gt_quad)], 1)
    cv2.fillPoly(m_pr, [_to_canvas(pred_quad)], 1)

    gt_px = int(np.count_nonzero(m_gt))
    pr_px = int(np.count_nonzero(m_pr))
    if gt_px == 0:
        return 0.0, 0.0, 0.0
    inter_px = int(np.count_nonzero(m_gt & m_pr))
    union_px = gt_px + pr_px - inter_px
    iou = float(inter_px) / float(union_px) if union_px > 0 else 0.0
    gt_cov = float(inter_px) / float(gt_px)
    pred_area = float(pr_px) / float(raster_size * raster_size)
    return iou, gt_cov, pred_area


def max_corner_error_pct(
    pred_quad: np.ndarray,
    gt_quad: np.ndarray,
    img_w: int,
    img_h: int,
) -> float:
    """
    Computes maximum Euclidean corner distance as a percentage of image pixel diagonal `hypot(W, H)`.
    Tests all 4 cyclic rotations of clockwise-ordered predicted quad against GT quad.
    """
    diag = math.hypot(float(img_w), float(img_h))
    if diag <= 1e-6:
        return 100.0
    pr = order_quad_cw(pred_quad)
    gt = order_quad_cw(gt_quad)
    scale = np.array([float(img_w), float(img_h)], dtype=np.float64)
    best = 1e9
    for shift in range(4):
        cand = np.roll(pr, shift, axis=0)
        dists = np.linalg.norm((cand - gt) * scale, axis=1)
        m = float(np.max(dists)) / diag * 100.0
        if m < best:
            best = m
    return best


def evaluate_prediction(
    pred_quad: Optional[np.ndarray],
    gt_rec: Dict[str, Any],
) -> Dict[str, Any]:
    """Evaluates predicted quad against GT (and optional `alt` quad on dual-page spreads)."""
    w, h = int(gt_rec["width"]), int(gt_rec["height"])
    gt_primary = np.asarray(gt_rec["quad"], dtype=np.float64)
    gt_alt = np.asarray(gt_rec["alt"], dtype=np.float64) if "alt" in gt_rec else None

    if pred_quad is None or np.asarray(pred_quad).shape != (4, 2):
        return {
            "detected": False,
            "passed": False,
            "iou": 0.0,
            "gt_cov": 0.0,
            "max_err_pct": 100.0,
            "matched_target": "none",
            "pred_quad": None,
        }

    pq = order_quad_cw(np.asarray(pred_quad, dtype=np.float64))

    def _score_one(target: np.ndarray, tag: str) -> Dict[str, Any]:
        iou, cov, _ = polygon_iou_and_coverage(pq, target)
        err = max_corner_error_pct(pq, target, w, h)
        passed = (iou >= 0.90) and (cov >= 0.97)
        return {
            "detected": True,
            "passed": passed,
            "iou": round(iou, 4),
            "gt_cov": round(cov, 4),
            "max_err_pct": round(err, 2),
            "matched_target": tag,
            "pred_quad": [[round(float(x), 4), round(float(y), 4)] for x, y in pq.tolist()],
        }

    res_p = _score_one(gt_primary, "primary")
    if gt_alt is not None:
        res_a = _score_one(gt_alt, "alt")
        if (res_a["passed"] and not res_p["passed"]) or (
            res_a["passed"] == res_p["passed"] and res_a["iou"] > res_p["iou"]
        ):
            return res_a
    return res_p


# ============================================================================
# 2. Candidate Method Runners (A, B, C, D, E, F)
# ============================================================================


def run_frontend_ts_tracker(
    images: Dict[str, np.ndarray],
    *,
    short_side: int = 180,
    long_side: int = 240,
) -> Dict[str, Dict[str, Any]]:
    """
    Candidate A: Bundles real `src/core/liveDocQuadTracker.ts` via esbuild (read-only)
    and executes `detectDocumentQuadFromRgba` in Node.js on resized RGBA buffers.
    """
    esbuild_bin = REPO_ROOT / "node_modules" / ".bin" / "esbuild"
    ts_src = REPO_ROOT / "src" / "core" / "liveDocQuadTracker.ts"

    with tempfile.TemporaryDirectory(prefix="popbook_eval_ts_") as tmpdir:
        tmp = Path(tmpdir)
        bundle_js = tmp / "tracker.cjs"
        subprocess.run(
            [
                str(esbuild_bin),
                str(ts_src),
                "--bundle",
                "--platform=node",
                "--format=cjs",
                f"--outfile={bundle_js}",
            ],
            check=True,
            capture_output=True,
        )

        manifest = []
        for name, rgb in sorted(images.items()):
            h, w = rgb.shape[:2]
            tw = long_side if w >= h else short_side
            th = short_side if w >= h else long_side
            small = cv2.resize(rgb, (tw, th), interpolation=cv2.INTER_AREA)
            rgba = np.concatenate([small, np.full((th, tw, 1), 255, dtype=np.uint8)], axis=2)
            raw_path = tmp / f"{name}.rgba"
            raw_path.write_bytes(rgba.tobytes())
            manifest.append({"name": name, "path": str(raw_path), "w": tw, "h": th})

        runner_js = tmp / "run.js"
        runner_js.write_text(
            f"""
const fs = require('fs');
const {{ performance }} = require('perf_hooks');
const {{ detectDocumentQuadFromRgba }} = require({json.dumps(str(bundle_js))});
const items = {json.dumps(manifest)};

// Warm up V8 JIT on first 2 frames
for (let k = 0; k < 2; k++) {{
  const it = items[k % items.length];
  const buf = fs.readFileSync(it.path);
  detectDocumentQuadFromRgba(new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength), it.w, it.h);
}}

const out = {{}};
for (const it of items) {{
  const buf = fs.readFileSync(it.path);
  const rgba = new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength);
  const t0 = performance.now();
  const res = detectDocumentQuadFromRgba(rgba, it.w, it.h);
  const ms = performance.now() - t0;
  out[it.name] = {{
    quad: res ? res.quad : null,
    score: res ? res.score : null,
    latency_ms: Math.round(ms * 100) / 100,
    note: res ? `score=${{res.score.toFixed(2)}}` : 'null',
  }};
}}
process.stdout.write(JSON.stringify(out));
""",
            encoding="utf-8",
        )
        proc = subprocess.run(["node", str(runner_js)], check=True, capture_output=True, text=True)
        parsed = json.loads(proc.stdout)

    results: Dict[str, Dict[str, Any]] = {}
    for name, rec in parsed.items():
        results[name] = {
            "quad": np.asarray(rec["quad"], dtype=np.float64) if rec["quad"] is not None else None,
            "latency_ms": float(rec["latency_ms"]),
            "note": rec.get("note", ""),
        }
    return results


def run_server_stage0_rectifier(
    images: Dict[str, np.ndarray],
    model_path: Path,
) -> Dict[str, Dict[str, Any]]:
    """
    Candidate B: Current server `DocumentRectifier` Stage 0 quad selection
    (`docaligner_onnx` lcnet100 -> `opencv_quad` fallback -> Stage 0B `inner_page`).
    If Stage 0B `inner_page` also triggers on Stage 0A's warped image, maps the Stage 0B quad
    back to original image coordinates so the evaluated quad reflects the exact cropped region!
    """
    rect = DocumentRectifier(model_path=str(model_path))
    # Warm up ONNX session
    rect._ensure_onnx_session()

    results: Dict[str, Dict[str, Any]] = {}
    for name, rgb in sorted(images.items()):
        h, w = rgb.shape[:2]
        t0 = time.perf_counter()

        chosen_method = "none"
        chosen_geom: Optional[Dict[str, Any]] = None

        doc_quad = rect._detect_quad_docaligner(rgb)
        if doc_quad is not None:
            geom = _validate_quad_geometry(doc_quad, w, h)
            if geom is not None and not _quad_clips_borderless_white_page(rgb, geom["quad"], geom["area_ratio"]):
                chosen_geom = geom
                chosen_method = "docaligner_onnx"

        if chosen_geom is None:
            cv_geom = rect._detect_quad_opencv(rgb)
            if cv_geom is not None and not _quad_clips_borderless_white_page(rgb, cv_geom["quad"], cv_geom["area_ratio"]):
                chosen_geom = cv_geom
                chosen_method = "opencv_quad"

        final_quad_norm: Optional[np.ndarray] = None
        if chosen_geom is not None and chosen_geom["needs_rectify"]:
            src_q = np.asarray(chosen_geom["quad"], dtype=np.float32).reshape(4, 2)
            final_quad_norm = np.stack([src_q[:, 0] / float(w), src_q[:, 1] / float(h)], axis=1)

            # Mirror Stage 0B chained on Stage 0A output
            warped = _warp_perspective_quad(rgb, src_q, pad_ratio=0.015)
            if warped is not None:
                inner_geom = rect._detect_inner_white_page_quad(warped)
                if inner_geom is not None:
                    chosen_method = f"{chosen_method}+inner_page"
                    # Back-project inner quad from warped coords into original image coords
                    wh, ww = warped.shape[:2]
                    # Reconstruct the same padded quad used by `_warp_perspective_quad`
                    from server.doc_rectifier import _expand_quad_with_padding  # noqa: E402

                    padded = _expand_quad_with_padding(src_q, w, h, pad_ratio=0.015).astype(np.float32)
                    dst_rect = np.array(
                        [[0, 0], [ww - 1, 0], [ww - 1, wh - 1], [0, wh - 1]], dtype=np.float32
                    )
                    M_inv = cv2.getPerspectiveTransform(dst_rect, padded)
                    iq = np.asarray(inner_geom["quad"], dtype=np.float32).reshape(4, 1, 2)
                    orig_iq = cv2.perspectiveTransform(iq, M_inv).reshape(4, 2)
                    final_quad_norm = np.stack(
                        [orig_iq[:, 0] / float(w), orig_iq[:, 1] / float(h)], axis=1
                    )
        else:
            # Mirror Stage 0B standalone when Stage 0A didn't crop
            inner_standalone = rect._detect_inner_white_page_quad(rgb)
            if inner_standalone is not None:
                iq = np.asarray(inner_standalone["quad"], dtype=np.float32).reshape(4, 2)
                final_quad_norm = np.stack([iq[:, 0] / float(w), iq[:, 1] / float(h)], axis=1)
                chosen_method = "opencv_inner_page"
            elif chosen_geom is not None:
                # Stage 0A found a quad but needs_rectify=False (already near full-frame)
                sq = np.asarray(chosen_geom["quad"], dtype=np.float32).reshape(4, 2)
                final_quad_norm = np.stack([sq[:, 0] / float(w), sq[:, 1] / float(h)], axis=1)
                chosen_method = f"{chosen_method}(skip)"

        ms = (time.perf_counter() - t0) * 1000.0
        results[name] = {
            "quad": final_quad_norm,
            "latency_ms": round(ms, 2),
            "note": chosen_method,
        }
    return results


def _docaligner_heatmap_postprocess_official(
    heatmap: np.ndarray,
    orig_h: int,
    orig_w: int,
    heatmap_threshold: float = 0.3,
) -> Optional[np.ndarray]:
    """
    Exact replica of official `DocsaidLab/DocAligner` `docaligner/heatmap_reg/infer.py`:
      for ii, pred in enumerate(preds[0]):
          pred = cv2.resize(pred, (orig_w, orig_h), INTER_LINEAR)
          pred[pred < 0.3] = 0
          pred = np.uint8(pred * 255)
          _, pred = cv2.threshold(pred, 0, 255, THRESH_BINARY + THRESH_OTSU)
          # largest contour centroid
    Returns normalized [0, 1] `(4, 2)` quad or None if < 4 corners detected.
    """
    pts: List[List[float]] = []
    for ii in range(min(4, int(heatmap.shape[1]))):
        pred = cv2.resize(
            heatmap[0, ii].astype(np.float32),
            (orig_w, orig_h),
            interpolation=cv2.INTER_LINEAR,
        )
        pred[pred < heatmap_threshold] = 0.0
        pred_u8 = np.uint8(np.clip(pred * 255.0, 0, 255))
        if int(np.max(pred_u8)) == 0:
            continue
        _, binary = cv2.threshold(pred_u8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            continue
        best_cnt = max(contours, key=cv2.contourArea)
        M = cv2.moments(best_cnt)
        if M["m00"] > 1e-6:
            cx = M["m10"] / M["m00"]
            cy = M["m01"] / M["m00"]
        else:
            mean_pt = np.mean(best_cnt.reshape(-1, 2), axis=0)
            cx, cy = float(mean_pt[0]), float(mean_pt[1])
        pts.append([cx / float(orig_w), cy / float(orig_h)])
    if len(pts) != 4:
        return None
    return np.asarray(pts, dtype=np.float64)


def run_docaligner_heatmap_onnx(
    images: Dict[str, np.ndarray],
    model_path: Path,
    *,
    resize_interp: int = cv2.INTER_LINEAR,
    pre_max_side: Optional[int] = None,
    intra_threads: int = 2,
) -> Dict[str, Dict[str, Any]]:
    """
    Candidates C / D / E: Official `heatmap_reg/infer.py` ONNX inference on CPUExecutionProvider.
    """
    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = intra_threads
    sess_opts.inter_op_num_threads = 1
    sess = ort.InferenceSession(str(model_path), sess_options=sess_opts, providers=["CPUExecutionProvider"])
    in_name = sess.get_inputs()[0].name

    # Warmup (2 runs)
    dummy = np.zeros((1, 3, 256, 256), dtype=np.float32)
    for _ in range(2):
        sess.run(None, {in_name: dummy})

    results: Dict[str, Dict[str, Any]] = {}
    for name, rgb in sorted(images.items()):
        h, w = rgb.shape[:2]
        t0 = time.perf_counter()
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        if pre_max_side is not None and max(w, h) > pre_max_side:
            sc = float(pre_max_side) / float(max(w, h))
            bgr = cv2.resize(
                bgr,
                (int(round(w * sc)), int(round(h * sc))),
                interpolation=cv2.INTER_AREA,
            )
        inp_img = cv2.resize(bgr, (256, 256), interpolation=resize_interp)
        blob = np.transpose(inp_img, (2, 0, 1)).astype(np.float32)[None] / 255.0
        outputs = sess.run(None, {in_name: blob})
        heatmap = outputs[0]
        quad = _docaligner_heatmap_postprocess_official(heatmap, h, w, heatmap_threshold=0.3)
        ms = (time.perf_counter() - t0) * 1000.0
        peaks = [round(float(np.max(heatmap[0, c])), 2) for c in range(4)]
        results[name] = {
            "quad": quad,
            "latency_ms": round(ms, 2),
            "note": f"peaks={peaks}",
        }
    return results


def run_docaligner_point_onnx(
    images: Dict[str, np.ndarray],
    model_path: Path,
    *,
    resize_interp: int = cv2.INTER_LINEAR,
    intra_threads: int = 2,
) -> Dict[str, Dict[str, Any]]:
    """
    Candidate F: Official `point_reg/infer.py` (`lcnet050`) ONNX inference on CPUExecutionProvider.
    """
    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = intra_threads
    sess_opts.inter_op_num_threads = 1
    sess = ort.InferenceSession(str(model_path), sess_options=sess_opts, providers=["CPUExecutionProvider"])
    in_name = sess.get_inputs()[0].name
    out_names = [o.name for o in sess.get_outputs()]

    dummy = np.zeros((1, 3, 256, 256), dtype=np.float32)
    for _ in range(2):
        sess.run(None, {in_name: dummy})

    results: Dict[str, Dict[str, Any]] = {}
    for name, rgb in sorted(images.items()):
        t0 = time.perf_counter()
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        inp_img = cv2.resize(bgr, (256, 256), interpolation=resize_interp)
        blob = np.transpose(inp_img, (2, 0, 1)).astype(np.float32)[None] / 255.0
        outs = dict(zip(out_names, sess.run(None, {in_name: blob})))
        has_obj = float(np.asarray(outs["has_obj"]).reshape(-1)[0])
        if has_obj > 0.5:
            pts = np.asarray(outs["points"], dtype=np.float64).reshape(4, 2)
        else:
            pts = None
        ms = (time.perf_counter() - t0) * 1000.0
        results[name] = {
            "quad": pts,
            "latency_ms": round(ms, 2),
            "note": f"obj={has_obj:.2f}",
        }
    return results


def _extract_top_k_heatmap_peaks(
    hm_2d: np.ndarray,
    *,
    k: int = 3,
    min_val: float = 0.15,
    nms_radius: int = 7,
) -> List[Tuple[float, float, float]]:
    """
    Extracts up to `k` local-maximum peak candidates `(x_norm, y_norm, peak_val)` directly on
    the 128x128 heatmap using 2D non-maximum suppression + local weighted centroid refinement.
    """
    hm = hm_2d.astype(np.float32)
    hh, hw = hm.shape
    kernel = np.ones((2 * nms_radius + 1, 2 * nms_radius + 1), dtype=np.uint8)
    dilated = cv2.dilate(hm, kernel)
    ys, xs = np.where((hm == dilated) & (hm >= min_val))
    if len(ys) == 0:
        return []
    order = np.argsort(-hm[ys, xs])
    peaks: List[Tuple[float, float, float]] = []
    for idx in order:
        y, x, v = int(ys[idx]), int(xs[idx]), float(hm[ys[idx], xs[idx]])
        if any(abs(x - px) <= nms_radius and abs(y - py) <= nms_radius for px, py, _ in peaks):
            continue
        x0, x1 = max(0, x - 4), min(hw, x + 5)
        y0, y1 = max(0, y - 4), min(hh, y + 5)
        patch = hm[y0:y1, x0:x1]
        weights = np.where(patch >= max(min_val, v * 0.5), patch, 0.0)
        sw = float(weights.sum())
        if sw > 1e-6:
            gy, gx = np.mgrid[y0:y1, x0:x1]
            cx = float((gx * weights).sum() / sw) + 0.5
            cy = float((gy * weights).sum() / sw) + 0.5
        else:
            cx, cy = float(x) + 0.5, float(y) + 0.5
        peaks.append((cx / float(hw), cy / float(hh), v))
        if len(peaks) >= k:
            break
    return peaks


def _vec_angle_deg(v1: np.ndarray, v2: np.ndarray) -> float:
    n1 = float(np.linalg.norm(v1))
    n2 = float(np.linalg.norm(v2))
    if n1 < 1e-6 or n2 < 1e-6:
        return 180.0
    cos_v = float(np.clip(float(np.dot(v1, v2)) / (n1 * n2), -1.0, 1.0))
    return math.degrees(math.acos(cos_v))


def _docaligner_heatmap_postprocess_multipeak(
    heatmap: np.ndarray,
    orig_h: int,
    orig_w: int,
    *,
    top_k: int = 3,
    min_peak_val: float = 0.15,
    min_avg_peak: float = 0.45,
    min_score: float = 0.55,
) -> Tuple[Optional[np.ndarray], str]:
    """
    Candidate E2 general geometric multi-peak decoder:
    1. Extracts top-3 local maxima per heatmap channel directly on 128x128 (zero full-res Otsu).
    2. Searches all <= 3^4 = 81 corner combinations in strict channel order (0=TL,1=TR,2=BR,3=BL).
    3. Hard geometric validity gates: strictly clockwise convex & non-self-intersecting,
       all interior angles in [45 deg, 135 deg], min edge >= 14% short side, area ratio in
       [0.12, 0.96], opposite edge length ratio >= 0.45, mean corner confidence >= 0.45.
    4. Scores valid quads by corner confidence + rectangularity/parallelism + area preference.
    5. Returns `(None, "uncertain")` if no valid quad passes `min_score` (never emits crossed quads).
    """
    cand_lists = [
        _extract_top_k_heatmap_peaks(heatmap[0, ch], k=top_k, min_val=min_peak_val, nms_radius=7)
        for ch in range(min(4, int(heatmap.shape[1])))
    ]
    if len(cand_lists) != 4 or any(len(c) == 0 for c in cand_lists):
        return None, "uncertain:missing_peak"

    best_score = -1.0
    best_quad: Optional[np.ndarray] = None
    best_dbg = "uncertain:no_valid_quad"
    min_edge = 0.14 * float(min(orig_w, orig_h))
    img_area = float(orig_w * orig_h)

    for combo in itertools.product(*cand_lists):
        pts_n = np.array([[p[0], p[1]] for p in combo], dtype=np.float64)
        vals = [p[2] for p in combo]
        pts = np.stack([pts_n[:, 0] * orig_w, pts_n[:, 1] * orig_h], axis=1)

        # Hard gate 1: strict clockwise convexity + interior angles 45..135 deg + min edge length
        valid = True
        angles: List[float] = []
        edge_lens: List[float] = []
        for i in range(4):
            prev_p = pts[(i + 3) % 4]
            curr_p = pts[i]
            next_p = pts[(i + 1) % 4]
            e_in = curr_p - prev_p
            e_out = next_p - curr_p
            cross = float(e_in[0] * e_out[1] - e_in[1] * e_out[0])
            if cross <= 1e-3:
                valid = False
                break
            e_len = float(np.linalg.norm(e_out))
            if e_len < min_edge:
                valid = False
                break
            edge_lens.append(e_len)
            ang = _vec_angle_deg(prev_p - curr_p, next_p - curr_p)
            if ang < 45.0 or ang > 135.0:
                valid = False
                break
            angles.append(ang)
        if not valid:
            continue

        # Hard gate 2: reasonable area ratio & opposite-side length balance
        x_c, y_c = pts[:, 0], pts[:, 1]
        area = 0.5 * abs(float(np.dot(x_c, np.roll(y_c, -1)) - np.dot(y_c, np.roll(x_c, -1))))
        area_ratio = area / img_area
        if not (0.12 <= area_ratio <= 0.96):
            continue
        lt, lr, lb, ll = edge_lens
        if min(lt, lb) / max(lt, lb) < 0.45 or min(ll, lr) / max(ll, lr) < 0.45:
            continue

        avg_v = sum(vals) / 4.0
        min_v = min(vals)
        if avg_v < min_avg_peak:
            continue

        # General scoring: corner confidence + perspective rectangle regularity + area preference
        tb_div = _vec_angle_deg(pts[1] - pts[0], pts[2] - pts[3])
        lr_div = _vec_angle_deg(pts[3] - pts[0], pts[2] - pts[1])
        ae = sum(abs(a - 90.0) for a in angles) / 4.0
        max_ae = max(abs(a - 90.0) for a in angles)
        max_div = max(tb_div, lr_div)

        conf_s = 0.85 * avg_v + 0.15 * min_v
        rect_s = max(0.0, 1.0 - (0.50 * ae + 0.30 * max_ae + 0.20 * max_div) / 28.0)
        area_s = min(1.0, area_ratio / 0.55)
        score = 0.38 * conf_s + 0.42 * rect_s + 0.20 * area_s

        if score > best_score:
            best_score = score
            best_quad = pts_n
            best_dbg = (
                f"s={score:.3f}(c={conf_s:.2f},r={rect_s:.2f},a={area_ratio:.2f},ae={ae:.1f})"
            )

    if best_quad is None or best_score < min_score:
        return None, f"uncertain({best_dbg})"
    return best_quad, best_dbg


def run_docaligner_fastvit_sa24_post(
    images: Dict[str, np.ndarray],
    model_path: Path,
    *,
    intra_threads: int = 2,
) -> Dict[str, Dict[str, Any]]:
    """
    Candidate E2: `fastvit_sa24` (83MB) + general multi-peak convex geometric post-processing.
    """
    sess_opts = ort.SessionOptions()
    sess_opts.intra_op_num_threads = intra_threads
    sess_opts.inter_op_num_threads = 1
    sess = ort.InferenceSession(str(model_path), sess_options=sess_opts, providers=["CPUExecutionProvider"])
    in_name = sess.get_inputs()[0].name

    dummy = np.zeros((1, 3, 256, 256), dtype=np.float32)
    for _ in range(2):
        sess.run(None, {in_name: dummy})

    results: Dict[str, Dict[str, Any]] = {}
    for name, rgb in sorted(images.items()):
        h, w = rgb.shape[:2]
        t0 = time.perf_counter()
        bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
        inp_img = cv2.resize(bgr, (256, 256), interpolation=cv2.INTER_LINEAR)
        blob = np.transpose(inp_img, (2, 0, 1)).astype(np.float32)[None] / 255.0
        heatmap = sess.run(None, {in_name: blob})[0]
        quad, dbg = _docaligner_heatmap_postprocess_multipeak(heatmap, h, w)
        ms = (time.perf_counter() - t0) * 1000.0
        results[name] = {
            "quad": quad,
            "latency_ms": round(ms, 2),
            "note": dbg,
        }
    return results


def _load_textin_credentials(env_path: Path = TEXTIN_ENV_PATH) -> Optional[Tuple[str, str]]:
    """
    Reads `TEXTIN_APP_ID` and `TEXTIN_SECRET_CODE` strictly from `~/.popbook_textin.env`.
    NEVER prints, logs, or writes secret values anywhere.
    """
    if not env_path.exists() or not env_path.is_file():
        return None
    kv: Dict[str, str] = {}
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            if line.startswith("export "):
                line = line[len("export ") :].strip()
            k, v = line.split("=", 1)
            k = k.strip()
            v = v.strip().strip('"').strip("'")
            if k and v:
                kv[k] = v
    except OSError:
        return None
    app_id = kv.get("TEXTIN_APP_ID", "")
    secret_code = kv.get("TEXTIN_SECRET_CODE", "")
    if not app_id or not secret_code:
        return None
    return app_id, secret_code


def _strip_base64_images(obj: Any) -> Any:
    """Recursively strips large base64 `image` / `image_base64` payloads before caching JSON."""
    if isinstance(obj, dict):
        cleaned: Dict[str, Any] = {}
        for k, v in obj.items():
            if k in ("image", "image_base64") and isinstance(v, str) and len(v) > 128:
                cleaned[k] = f"<stripped_base64_len={len(v)}>"
            else:
                cleaned[k] = _strip_base64_images(v)
        return cleaned
    if isinstance(obj, list):
        return [_strip_base64_images(item) for item in obj]
    return obj


def _parse_textin_position_quad(
    payload: Dict[str, Any],
    fallback_w: int,
    fallback_h: int,
) -> Tuple[Optional[np.ndarray], str]:
    """
    Extracts normalized [0, 1] `(4, 2)` quad from official TextIn `crop_enhance_image` response:
      result.origin_width / origin_height
      result.image_list[i].position -> [x0, y0, x1, y1, x2, y2, x3, y3]
    """
    code = payload.get("code")
    if code is not None and int(code) != 200:
        return None, f"api_err_code={code}"
    result = payload.get("result")
    if not isinstance(result, dict):
        return None, "missing_result"

    ow = float(result.get("origin_width") or payload.get("sent_width") or fallback_w)
    oh = float(result.get("origin_height") or payload.get("sent_height") or fallback_h)
    if ow <= 1.0 or oh <= 1.0:
        ow, oh = float(fallback_w), float(fallback_h)

    img_list = result.get("image_list")
    raw_positions: List[Any] = []
    if isinstance(img_list, list) and img_list:
        for item in img_list:
            if isinstance(item, dict) and item.get("position") is not None:
                raw_positions.append(item["position"])
    elif result.get("position") is not None:
        raw_positions.append(result["position"])

    if not raw_positions:
        return None, "no_position"

    parsed_quads: List[np.ndarray] = []
    for pos in raw_positions:
        pts_px: Optional[np.ndarray] = None
        if isinstance(pos, list) and len(pos) == 8 and all(isinstance(v, (int, float)) for v in pos):
            pts_px = np.array(pos, dtype=np.float64).reshape(4, 2)
        elif (
            isinstance(pos, list)
            and len(pos) == 4
            and all(isinstance(p, (list, tuple)) and len(p) >= 2 for p in pos)
        ):
            pts_px = np.array([[float(p[0]), float(p[1])] for p in pos], dtype=np.float64)
        if pts_px is not None and np.all(np.isfinite(pts_px)):
            q_norm = np.stack([pts_px[:, 0] / ow, pts_px[:, 1] / oh], axis=1)
            parsed_quads.append(q_norm)

    if not parsed_quads:
        return None, "bad_position_format"

    # If TextIn returned multiple sub-pages in image_list, choose the one closest to center & largest
    if len(parsed_quads) == 1:
        return parsed_quads[0], f"n_items=1({int(ow)}x{int(oh)})"

    best_q = max(
        parsed_quads,
        key=lambda q: (
            0.5 * abs(float(np.dot(q[:, 0], np.roll(q[:, 1], -1)) - np.dot(q[:, 1], np.roll(q[:, 0], -1))))
            - 0.25 * math.hypot(float(np.mean(q[:, 0])) - 0.5, float(np.mean(q[:, 1])) - 0.5)
        ),
    )
    return best_q, f"n_items={len(parsed_quads)}({int(ow)}x{int(oh)})"


def run_textin_crop_enhance(
    images: Dict[str, np.ndarray],
) -> Optional[Dict[str, Dict[str, Any]]]:
    """
    Candidate G: TextIn `crop_enhance_image` (`only_position=1`, upright EXIF-stripped JPEG bytes).
    Caches every response (without base64 images) in `eval/doc_quad_set/cache_textin/` so each
    image is called at most once. Returns `None` cleanly if `~/.popbook_textin.env` is absent
    and uncached images remain.
    """
    creds = _load_textin_credentials(TEXTIN_ENV_PATH)
    TEXTIN_CACHE_DIR.mkdir(parents=True, exist_ok=True)

    missing_cache = [
        name for name in sorted(images.keys()) if not (TEXTIN_CACHE_DIR / f"{Path(name).stem}.json").exists()
    ]
    if missing_cache and creds is None:
        print(
            f"[SKIP] G_textin: {TEXTIN_ENV_PATH} not found or incomplete "
            f"(need TEXTIN_APP_ID & TEXTIN_SECRET_CODE; {len(missing_cache)} uncached images)."
        )
        return None

    results: Dict[str, Dict[str, Any]] = {}
    for name, rgb in sorted(images.items()):
        h, w = rgb.shape[:2]
        cache_file = TEXTIN_CACHE_DIR / f"{Path(name).stem}.json"

        if cache_file.exists():
            cached = json.loads(cache_file.read_text(encoding="utf-8"))
            quad, note = _parse_textin_position_quad(cached, fallback_w=w, fallback_h=h)
            results[name] = {
                "quad": quad,
                "latency_ms": float(cached.get("client_latency_ms") or cached.get("duration") or 0.0),
                "note": f"cached:{note}",
            }
            continue

        assert creds is not None
        app_id, secret_code = creds
        # Encode upright RGB to clean JPEG bytes (zero EXIF orientation tag -> exact upright pixel coords!)
        buf = io.BytesIO()
        Image.fromarray(rgb).save(buf, format="JPEG", quality=92)
        jpg_bytes = buf.getvalue()

        req = urllib.request.Request(
            TEXTIN_API_URL,
            data=jpg_bytes,
            method="POST",
            headers={
                "x-ti-app-id": app_id,
                "x-ti-secret-code": secret_code,
                "Content-Type": "application/octet-stream",
            },
        )
        t0 = time.perf_counter()
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                raw_body = resp.read().decode("utf-8", errors="replace")
                http_status = int(getattr(resp, "status", 200))
            client_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            parsed = json.loads(raw_body)
        except urllib.error.HTTPError as exc:
            client_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            err_body = exc.read().decode("utf-8", errors="replace")[:300]
            print(f"[WARN] TextIn HTTP {exc.code} on {name}: {err_body}")
            results[name] = {"quad": None, "latency_ms": client_ms, "note": f"http_{exc.code}"}
            continue
        except Exception as exc:
            client_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            print(f"[WARN] TextIn call failed on {name}: {type(exc).__name__}")
            results[name] = {"quad": None, "latency_ms": client_ms, "note": f"err_{type(exc).__name__}"}
            continue

        cleaned_cache = _strip_base64_images(parsed)
        if isinstance(cleaned_cache, dict):
            cleaned_cache["http_status"] = http_status
            cleaned_cache["client_latency_ms"] = client_ms
            cleaned_cache["sent_width"] = w
            cleaned_cache["sent_height"] = h
            # Cache only valid HTTP 200 responses with code 200 so transient auth errors aren't frozen
            if http_status == 200 and int(cleaned_cache.get("code") or 0) == 200:
                cache_file.write_text(
                    json.dumps(cleaned_cache, ensure_ascii=False, indent=2),
                    encoding="utf-8",
                )
            quad, note = _parse_textin_position_quad(cleaned_cache, fallback_w=w, fallback_h=h)
        else:
            quad, note = None, "non_dict_response"

        results[name] = {
            "quad": quad,
            "latency_ms": client_ms,
            "note": note,
        }

    return results


# ============================================================================
# 3. 11-Panel Visual Comparison Grid Renderer
# ============================================================================


def render_method_grid(
    method_label: str,
    out_path: Path,
    images: Dict[str, np.ndarray],
    gt_data: Dict[str, Any],
    eval_rows: Dict[str, Dict[str, Any]],
    summary: Dict[str, Any],
) -> None:
    cell_w, cell_h = 440, 500
    inner_h = cell_h - 46
    panels = []

    for name, rec in sorted(gt_data["images"].items()):
        rgb = images[name]
        h, w = rgb.shape[:2]
        vis = rgb.copy()
        row = eval_rows[name]

        # Draw GT in bright green (and alt in cyan if present)
        gt_pts = np.array([[int(round(x * w)), int(round(y * h))] for x, y in rec["quad"]], dtype=np.int32)
        cv2.polylines(vis, [gt_pts], True, (30, 225, 90), 8, cv2.LINE_AA)
        if "alt" in rec:
            alt_pts = np.array([[int(round(x * w)), int(round(y * h))] for x, y in rec["alt"]], dtype=np.int32)
            cv2.polylines(vis, [alt_pts], True, (0, 210, 235), 5, cv2.LINE_AA)

        # Draw prediction in bright red
        if row["pred_quad"] is not None:
            pr_pts = np.array([[int(round(x * w)), int(round(y * h))] for x, y in row["pred_quad"]], dtype=np.int32)
            cv2.polylines(vis, [pr_pts], True, (255, 40, 40), 7, cv2.LINE_AA)
            for px, py in pr_pts:
                cv2.circle(vis, (int(px), int(py)), 11, (255, 40, 40), -1)

        scale = min(cell_w / float(w), inner_h / float(h))
        nw, nh = int(round(w * scale)), int(round(h * scale))
        resized = cv2.resize(vis, (nw, nh), interpolation=cv2.INTER_AREA)

        canvas = np.full((cell_h, cell_w, 3), 24, dtype=np.uint8)
        ox = (cell_w - nw) // 2
        oy = 46 + (inner_h - nh) // 2
        canvas[oy : oy + nh, ox : ox + nw] = resized

        # Header banner
        ok = row["passed"]
        banner_col = (20, 95, 45) if ok else (120, 30, 30)
        cv2.rectangle(canvas, (0, 0), (cell_w, 44), banner_col, -1)
        status_txt = "PASS" if ok else ("MISS" if not row["detected"] else "FAIL")
        alt_tag = "(alt)" if row["matched_target"] == "alt" else ""
        line1 = f"{name}  [{status_txt}{alt_tag}]  {row['latency_ms']:.1f}ms"
        line2 = f"IoU={row['iou']:.3f}  Cov={row['gt_cov']*100:.1f}%  MaxErr={row['max_err_pct']:.1f}%"
        cv2.putText(canvas, line1, (8, 17), cv2.FONT_HERSHEY_SIMPLEX, 0.48, (255, 255, 255), 1, cv2.LINE_AA)
        cv2.putText(canvas, line2, (8, 37), cv2.FONT_HERSHEY_SIMPLEX, 0.47, (235, 245, 255), 1, cv2.LINE_AA)
        panels.append(canvas)

    # 12th cell: summary & legend
    legend = np.full((cell_h, cell_w, 3), 24, dtype=np.uint8)
    cv2.putText(legend, f"Method: {method_label}", (18, 62), cv2.FONT_HERSHEY_SIMPLEX, 0.64, (255, 255, 255), 2, cv2.LINE_AA)
    cv2.putText(legend, f"Pass: {summary['pass_count']} / {summary['total']} (IoU>=0.90 & Cov>=97%)", (18, 118), cv2.FONT_HERSHEY_SIMPLEX, 0.50, (120, 255, 150), 1, cv2.LINE_AA)
    cv2.putText(legend, f"Mean IoU   : {summary['mean_iou']:.4f}", (18, 160), cv2.FONT_HERSHEY_SIMPLEX, 0.56, (255, 255, 255), 1, cv2.LINE_AA)
    cv2.putText(legend, f"Median IoU : {summary['median_iou']:.4f}", (18, 195), cv2.FONT_HERSHEY_SIMPLEX, 0.56, (255, 255, 255), 1, cv2.LINE_AA)
    cv2.putText(legend, f"Mean Cov   : {summary['mean_cov']*100:.2f}%", (18, 230), cv2.FONT_HERSHEY_SIMPLEX, 0.56, (255, 255, 255), 1, cv2.LINE_AA)
    cv2.putText(legend, f"Med MaxErr : {summary['median_err_pct']:.2f}% diag", (18, 265), cv2.FONT_HERSHEY_SIMPLEX, 0.56, (255, 255, 255), 1, cv2.LINE_AA)
    cv2.putText(legend, f"Med Latency: {summary['median_ms']:.1f} ms", (18, 300), cv2.FONT_HERSHEY_SIMPLEX, 0.56, (255, 230, 140), 1, cv2.LINE_AA)
    cv2.putText(legend, "Green = Ground Truth", (18, 375), cv2.FONT_HERSHEY_SIMPLEX, 0.54, (50, 230, 100), 2, cv2.LINE_AA)
    cv2.putText(legend, "Cyan  = Alt GT (IMG_3790)", (18, 408), cv2.FONT_HERSHEY_SIMPLEX, 0.52, (0, 215, 235), 2, cv2.LINE_AA)
    cv2.putText(legend, "Red   = Predicted Quad", (18, 441), cv2.FONT_HERSHEY_SIMPLEX, 0.54, (255, 70, 70), 2, cv2.LINE_AA)
    panels.append(legend)

    rows = [np.hstack(panels[r * 4 : (r + 1) * 4]) for r in range(3)]
    grid = np.vstack(rows)
    cv2.imwrite(str(out_path), cv2.cvtColor(grid, cv2.COLOR_RGB2BGR), [int(cv2.IMWRITE_JPEG_QUALITY), 88])


# ============================================================================
# 4. Main Benchmark Orchestrator
# ============================================================================


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate document quad detection methods.")
    parser.add_argument(
        "--only",
        type=str,
        default="",
        help="Comma-separated method prefixes/slugs to run (e.g. 'E2,G' or 'G'). Merges with existing results.json.",
    )
    args = parser.parse_args()
    only_tokens = [tok.strip() for tok in args.only.split(",") if tok.strip()]

    gt_data = json.loads(GT_PATH.read_text(encoding="utf-8"))
    image_names = sorted(gt_data["images"].keys())
    images: Dict[str, np.ndarray] = {}
    for name in image_names:
        rgb = load_upright_rgb(RAW_DIR / name)
        h, w = rgb.shape[:2]
        assert (w, h) == (gt_data["images"][name]["width"], gt_data["images"][name]["height"]), (
            f"Size mismatch for {name}: got {(w, h)}"
        )
        images[name] = rgb

    lcnet100_path = MODELS_DIR / "lcnet100_h_e_bifpn_256_fp32.onnx"
    fastvit_t8_path = MODELS_DIR / "fastvit_t8_h_e_bifpn_256_fp32.onnx"
    fastvit_sa24_path = MODELS_DIR / "fastvit_sa24_h_e_bifpn_256_fp32.onnx"
    lcnet050_path = MODELS_DIR / "lcnet050_p_multi_decoder_l3_d64_256_fp32.onnx"

    candidates: List[Tuple[str, str, Callable[[], Optional[Dict[str, Dict[str, Any]]]], bool]] = [
        (
            "A_frontend_180x240",
            "A. Frontend TS (180x240)",
            lambda: run_frontend_ts_tracker(images, short_side=180, long_side=240),
            True,
        ),
        (
            "A_frontend_144x192",
            "A_prod. Frontend TS (144x192)",
            lambda: run_frontend_ts_tracker(images, short_side=144, long_side=192),
            True,
        ),
        (
            "B_server_stage0",
            "B. Server Stage 0 (lcnet100->cv)",
            lambda: run_server_stage0_rectifier(images, lcnet100_path),
            True,
        ),
        (
            "C_lcnet100",
            "C. DocAligner lcnet100 (official)",
            lambda: run_docaligner_heatmap_onnx(images, lcnet100_path, resize_interp=cv2.INTER_LINEAR),
            True,
        ),
        (
            "D_fastvit_t8",
            "D. DocAligner fastvit_t8 (13MB)",
            lambda: run_docaligner_heatmap_onnx(images, fastvit_t8_path, resize_interp=cv2.INTER_LINEAR),
            True,
        ),
        (
            "E_fastvit_sa24",
            "E. DocAligner fastvit_sa24 (83MB)",
            lambda: run_docaligner_heatmap_onnx(images, fastvit_sa24_path, resize_interp=cv2.INTER_LINEAR),
            True,
        ),
        (
            "E2_fastvit_sa24_post",
            "E2. fastvit_sa24 + multi-peak post",
            lambda: run_docaligner_fastvit_sa24_post(images, fastvit_sa24_path),
            True,
        ),
        (
            "F_lcnet050_point",
            "F. DocAligner lcnet050 (point)",
            lambda: run_docaligner_point_onnx(images, lcnet050_path, resize_interp=cv2.INTER_LINEAR),
            True,
        ),
        (
            "G_textin",
            "G. TextIn crop_enhance_image",
            lambda: run_textin_crop_enhance(images),
            True,
        ),
        # Input resize / downscale sensitivity probes (INTER_AREA anti-aliased vs official INTER_LINEAR)
        (
            "C_lcnet100_area",
            "C_area. lcnet100 (INTER_AREA)",
            lambda: run_docaligner_heatmap_onnx(images, lcnet100_path, resize_interp=cv2.INTER_AREA),
            False,
        ),
        (
            "D_fastvit_t8_area",
            "D_area. fastvit_t8 (INTER_AREA)",
            lambda: run_docaligner_heatmap_onnx(images, fastvit_t8_path, resize_interp=cv2.INTER_AREA),
            False,
        ),
        (
            "E_fastvit_sa24_area",
            "E_area. fastvit_sa24 (INTER_AREA)",
            lambda: run_docaligner_heatmap_onnx(images, fastvit_sa24_path, resize_interp=cv2.INTER_AREA),
            False,
        ),
        (
            "D_fastvit_t8_pre640",
            "D_640. fastvit_t8 (pre-640->256)",
            lambda: run_docaligner_heatmap_onnx(
                images, fastvit_t8_path, resize_interp=cv2.INTER_LINEAR, pre_max_side=640
            ),
            False,
        ),
    ]

    results_path = EVAL_DIR / "results.json"
    all_results: Dict[str, Any] = {}
    if only_tokens and results_path.exists():
        all_results = json.loads(results_path.read_text(encoding="utf-8"))

    def _matches_only(slug: str) -> bool:
        if not only_tokens:
            return True
        for tok in only_tokens:
            if slug == tok or slug.startswith(f"{tok}_"):
                return True
        return False

    for slug, label, fn, save_img in candidates:
        if not _matches_only(slug):
            continue
        raw_preds = fn()
        if raw_preds is None:
            continue
        eval_rows: Dict[str, Dict[str, Any]] = {}
        ious, covs, errs, times = [], [], [], []
        pass_cnt = 0
        det_cnt = 0

        for name in image_names:
            pred_info = raw_preds[name]
            ev = evaluate_prediction(pred_info["quad"], gt_data["images"][name])
            ev["latency_ms"] = pred_info["latency_ms"]
            ev["note"] = pred_info.get("note", "")
            eval_rows[name] = ev
            ious.append(ev["iou"])
            covs.append(ev["gt_cov"])
            errs.append(ev["max_err_pct"])
            times.append(ev["latency_ms"])
            if ev["detected"]:
                det_cnt += 1
            if ev["passed"]:
                pass_cnt += 1

        summary = {
            "total": len(image_names),
            "detected_count": det_cnt,
            "pass_count": pass_cnt,
            "mean_iou": round(statistics.mean(ious), 4),
            "median_iou": round(statistics.median(ious), 4),
            "mean_cov": round(statistics.mean(covs), 4),
            "median_err_pct": round(statistics.median(errs), 2),
            "median_ms": round(statistics.median(times), 2),
            "mean_ms": round(statistics.mean(times), 2),
        }
        all_results[slug] = {"label": label, "summary": summary, "per_image": eval_rows}

        if save_img:
            out_img = EVAL_DIR / f"out_{slug}.jpg"
            render_method_grid(label, out_img, images, gt_data, eval_rows, summary)

    # Preserve canonical display order in results.json & console summary
    ordered_slugs = [slug for slug, _, _, _ in candidates if slug in all_results]
    ordered_results = {slug: all_results[slug] for slug in ordered_slugs}
    results_path.write_text(
        json.dumps(ordered_results, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print("\n================ SUMMARY TABLE ================")
    print(f"{'Method':<36} | {'Pass':>6} | {'Det':>5} | {'MeanIoU':>7} | {'MedIoU':>6} | {'MeanCov':>7} | {'MedErr%':>7} | {'MedMs':>7}")
    print("-" * 105)
    for slug in ordered_slugs:
        rec = ordered_results[slug]
        s = rec["summary"]
        print(
            f"{rec['label']:<36} | {s['pass_count']:>2}/{s['total']:<3} | {s['detected_count']:>2}/{s['total']:<2} | "
            f"{s['mean_iou']:>7.4f} | {s['median_iou']:>6.4f} | {s['mean_cov']*100:>6.2f}% | "
            f"{s['median_err_pct']:>6.2f}% | {s['median_ms']:>6.1f}ms"
        )

    focus_slugs = [
        s
        for s in ["E_fastvit_sa24", "E2_fastvit_sa24_post", "G_textin"]
        if s in ordered_results
    ]
    if focus_slugs:
        print("\n================ FOCUS DETAIL: E vs E2 vs G ================")
        hdr = f"{'Image':<12} | " + " | ".join(f"{s:<25}" for s in focus_slugs)
        print(hdr)
        print("-" * len(hdr))
        for name in image_names:
            cells = []
            for s in focus_slugs:
                r = ordered_results[s]["per_image"][name]
                st = "OK" if r["passed"] else ("--" if not r["detected"] else "NO")
                cells.append(f"{r['iou']:.3f}/{r['gt_cov']*100:5.1f}%/{r['max_err_pct']:5.1f}% {st:<2}")
            print(f"{name:<12} | " + " | ".join(f"{c:<25}" for c in cells))

    if "E2_fastvit_sa24_post" in ordered_results:
        print("\n================ E2 NOTES ================")
        for name in image_names:
            r = ordered_results["E2_fastvit_sa24_post"]["per_image"][name]
            print(f"  {name}: pass={str(r['passed']):<5} det={str(r['detected']):<5} IoU={r['iou']:.4f} Cov={r['gt_cov']*100:5.1f}% Err={r['max_err_pct']:5.1f}% {r['latency_ms']:5.1f}ms | {r['note']}")

    if "G_textin" in ordered_results:
        print("\n================ G (TextIn) NOTES ================")
        for name in image_names:
            r = ordered_results["G_textin"]["per_image"][name]
            print(f"  {name}: pass={str(r['passed']):<5} det={str(r['detected']):<5} IoU={r['iou']:.4f} Cov={r['gt_cov']*100:5.1f}% Err={r['max_err_pct']:5.1f}% {r['latency_ms']:6.1f}ms | {r['note']}")


if __name__ == "__main__":
    main()
