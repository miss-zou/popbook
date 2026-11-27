"""
Popbook Stage 0 Automatic Document Edge Detection, Cropping & Perspective Rectification Engine
(`server/doc_rectifier.py`).

Zero-bloat dual-engine document rectifier (`onnxruntime` + `cv2` + `numpy` + `PIL`):
1. Primary Engine: Open-source `DocAligner` ONNX (`lcnet100_h_e_bifpn_256_fp32.onnx`, Apache-2.0)
   - Lookup order: `POPBOOK_DOCALIGNER_ONNX` env -> `<repo>/models/docaligner/lcnet100_h_e_bifpn_256_fp32.onnx`.
   - Lazy `CPUExecutionProvider` session (`intra_op_num_threads=2, inter_op_num_threads=1`).
   - Exact `DocsaidLab/DocAligner` heatmap pre/post-processing (BGR 256x256, channel threshold 0.3,
     Otsu binarization, largest contour `cv2.moments` centroid) + `(1, 8)` point-regressor fallback.
   - Gracefully degrades to OpenCV whenever `onnxruntime` or the ONNX file is unavailable.
2. Fallback Engine A (`_detect_quad_opencv`):
   - Multi-cue paper/screen page quadrilateral detection (<25ms CPU):
     (1) LAB L-channel Otsu / high-luminance / neutral-paper segmentation (defeats dark tables & laptop bezels)
     (2) Bilateral/Gaussian smoothing + multi-threshold Canny + morphological closing contours
   - `cv2.approxPolyDP` (`eps in [0.015, 0.02, 0.03, 0.04]`) on both raw contours and convex hulls,
     ranked by area ratio, corner regularity, fill fidelity, and inside-vs-outside luminance contrast.
3. Fallback Engine B (`_detect_skew_angle_opencv`):
   - When the page fills the frame (no outer paper border) but tilts `2.0 deg <= |angle| <= 22.0 deg`,
     estimates text-line orientation via horizontal morphological dilation + `minAreaRect` long-edge
     orientation & `HoughLinesP`, gated by strict consensus (`>= 5` lines and `IQR <= 3.5 deg`),
     and deskews with canvas expansion + light-paper border fill so corner questions are never clipped.
4. Ironclad Anti-Overcrop Safety Gates:
   - Strictly convex quadrilateral, all 4 interior angles in `[45, 135]` deg,
     `0.15 <= area_ratio <= 0.985`, each edge `>= 0.18 * min(W, H)`, target aspect in `[0.35, 2.5]`.
   - Only applies warp if significant background is trimmed (`area_ratio < 0.92`) OR significant
     tilt/trapezoid distortion exists (edge tilt `>= 2.0 deg` or opposite-edge length ratio `>= 1.04`).
   - 1.5% outward safety padding around centroid prior to `warpPerspective` to protect edge numbering.
   - Dual-resolution JPEG outputs: `960px (q=85)` for UI/RapidOCR and `640px (q=78)` for Tier 2 VLM.
"""

from __future__ import annotations

import base64
import io
import itertools
import math
import os
import re
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

try:
    import numpy as np  # type: ignore
except ImportError:  # pragma: no cover
    np = None  # type: ignore

try:
    import cv2  # type: ignore
except ImportError:  # pragma: no cover
    cv2 = None  # type: ignore

try:
    from PIL import Image, ImageOps  # type: ignore
except ImportError:  # pragma: no cover
    Image = None  # type: ignore
    ImageOps = None  # type: ignore

try:
    from server.uvdoc_flattener import UVDocFlattener, enhance_page_rgb
except ImportError:
    try:
        from uvdoc_flattener import UVDocFlattener, enhance_page_rgb  # type: ignore
    except ImportError:  # pragma: no cover
        UVDocFlattener = None  # type: ignore
        enhance_page_rgb = None  # type: ignore


DEFAULT_DOCALIGNER_PRIMARY_REL_PATH = Path("models") / "docaligner" / "fastvit_sa24_h_e_bifpn_256_fp32.onnx"
DEFAULT_DOCALIGNER_FALLBACK_REL_PATH = Path("models") / "docaligner" / "lcnet100_h_e_bifpn_256_fp32.onnx"
DEFAULT_DOCALIGNER_REL_PATH = DEFAULT_DOCALIGNER_PRIMARY_REL_PATH


def _decode_image_bytes(image_base64_or_bytes: Union[bytes, str]) -> Optional[bytes]:
    if isinstance(image_base64_or_bytes, (bytes, bytearray)):
        return bytes(image_base64_or_bytes) if len(image_base64_or_bytes) >= 16 else None
    if not isinstance(image_base64_or_bytes, str):
        return None
    raw = image_base64_or_bytes.strip()
    if not raw or raw.startswith(("http://", "https://")):
        return None
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1].strip()
    try:
        data = base64.b64decode(re.sub(r"\s+", "", raw), validate=False)
        return data if len(data) >= 16 else None
    except Exception:
        return None


def _load_rgb_image(img_bytes: bytes) -> Optional[Any]:
    """Decodes image bytes into an EXIF-oriented `(H, W, 3)` uint8 RGB NumPy array."""
    if np is None or not img_bytes:
        return None

    # 1) Pillow with EXIF orientation normalization (respects mobile portrait EXIF tags)
    if Image is not None and ImageOps is not None:
        try:
            with Image.open(io.BytesIO(img_bytes)) as raw_im:
                im = ImageOps.exif_transpose(raw_im)
                rgb = im.convert("RGB")
                arr = np.asarray(rgb, dtype=np.uint8)
                if arr.ndim == 3 and arr.shape[2] == 3 and arr.shape[0] >= 16 and arr.shape[1] >= 16:
                    return arr
        except Exception:
            pass

    # 2) OpenCV fallback (cv2.IMREAD_COLOR applies EXIF orientation by default in OpenCV 4.x)
    if cv2 is not None:
        try:
            buf = np.frombuffer(img_bytes, dtype=np.uint8)
            bgr = cv2.imdecode(buf, cv2.IMREAD_COLOR)
            if bgr is not None and bgr.ndim == 3 and bgr.shape[0] >= 16 and bgr.shape[1] >= 16:
                return cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        except Exception:
            pass

    return None


def _resize_rgb(rgb: Any, max_dim: int) -> Any:
    h, w = int(rgb.shape[0]), int(rgb.shape[1])
    if max(w, h) <= max_dim:
        return rgb
    scale = float(max_dim) / float(max(w, h))
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))
    if cv2 is not None:
        interp = cv2.INTER_AREA if scale < 1.0 else cv2.INTER_CUBIC
        return cv2.resize(rgb, (nw, nh), interpolation=interp)
    if Image is not None:
        pil_im = Image.fromarray(rgb)
        resample = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.BICUBIC)
        return np.asarray(pil_im.resize((nw, nh), resample), dtype=np.uint8)
    return rgb


def _encode_rgb_to_jpeg_data_url(
    rgb: Any,
    *,
    max_dim: int = 960,
    quality: int = 85,
) -> Tuple[Optional[str], int, int]:
    """Resizes RGB array to `max_dim` and encodes to a JPEG `data:image/jpeg;base64,...` URL."""
    resized = _resize_rgb(rgb, max_dim=max_dim)
    h, w = int(resized.shape[0]), int(resized.shape[1])

    if cv2 is not None:
        try:
            bgr = cv2.cvtColor(resized, cv2.COLOR_RGB2BGR)
            ok, enc = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
            if ok and enc is not None:
                b64 = base64.b64encode(enc.tobytes()).decode("ascii")
                return f"data:image/jpeg;base64,{b64}", w, h
        except Exception:
            pass

    if Image is not None:
        try:
            out_buf = io.BytesIO()
            Image.fromarray(resized).save(out_buf, format="JPEG", quality=int(quality), optimize=True)
            b64 = base64.b64encode(out_buf.getvalue()).decode("ascii")
            return f"data:image/jpeg;base64,{b64}", w, h
        except Exception:
            pass

    return None, w, h


def _signed_polygon_area(pts: Any) -> float:
    """Shoelace signed area in image coordinates (+X right, +Y down); > 0 means clockwise."""
    s = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1 = float(pts[i][0]), float(pts[i][1])
        x2, y2 = float(pts[(i + 1) % n][0]), float(pts[(i + 1) % n][1])
        s += x1 * y2 - x2 * y1
    return 0.5 * s


def _order_quad_tl_tr_br_bl(pts: Any) -> Any:
    """
    Deterministically orders 4 quadrilateral corner points into clockwise `[TL, TR, BR, BL]`
    without duplicate indices, horizontal mirroring, or accidental 90-degree rotation.
    """
    arr = np.asarray(pts, dtype=np.float32).reshape(4, 2)
    cx = float(np.mean(arr[:, 0]))
    cy = float(np.mean(arr[:, 1]))

    # Step 1: Sort strictly clockwise around centroid in image coordinates (+X right, +Y down)
    angles = np.arctan2(arr[:, 1] - cy, arr[:, 0] - cx)
    ring = arr[np.argsort(angles)]
    if _signed_polygon_area(ring) < 0.0:
        ring = ring[::-1].copy()

    # Step 2: Among the 4 clockwise cyclic shifts, pick the orientation where TL is top-left
    # (minimizing x+y while guarding against 90-deg rotation: TR right of TL, BL below TL).
    best_shift = 0
    best_key: Optional[Tuple[int, float]] = None
    for shift in range(4):
        cand = np.roll(ring, -shift, axis=0)
        tl, tr, br, bl = cand[0], cand[1], cand[2], cand[3]
        dx_top = float(tr[0] - tl[0])
        dy_top = float(tr[1] - tl[1])
        dx_left = float(bl[0] - tl[0])
        dy_left = float(bl[1] - tl[1])

        # Orientation guard: top edge runs predominantly left->right, left edge top->bottom
        valid_orient = (
            dx_top > 0.0
            and dy_left > 0.0
            and dx_top >= abs(dy_top) * 0.45
            and dy_left >= abs(dx_left) * 0.45
            and float(tr[0] + br[0]) > float(tl[0] + bl[0])
            and float(bl[1] + br[1]) > float(tl[1] + tr[1])
        )
        # Prefer valid upright orientation first, then smallest (TL.x + TL.y) + (TR.y - TR.x) tie-breaker
        tl_score = float(tl[0] + tl[1]) + 0.15 * float(tr[1] - tr[0])
        key = (0 if valid_orient else 1, tl_score)
        if best_key is None or key < best_key:
            best_key = key
            best_shift = shift

    ordered = np.roll(ring, -best_shift, axis=0).astype(np.float32)
    return ordered


def _is_strictly_convex_quad(quad: Any) -> bool:
    """Checks strict convexity via consistent non-zero cross-product signs (+ OpenCV check if available)."""
    arr = np.asarray(quad, dtype=np.float32).reshape(4, 2)
    if not np.all(np.isfinite(arr)):
        return False

    cross_signs: List[float] = []
    for i in range(4):
        p0 = arr[i]
        p1 = arr[(i + 1) % 4]
        p2 = arr[(i + 2) % 4]
        v1x, v1y = float(p1[0] - p0[0]), float(p1[1] - p0[1])
        v2x, v2y = float(p2[0] - p1[0]), float(p2[1] - p1[1])
        cross = v1x * v2y - v1y * v2x
        if abs(cross) < 1e-3:
            return False
        cross_signs.append(cross)

    all_pos = all(c > 0.0 for c in cross_signs)
    all_neg = all(c < 0.0 for c in cross_signs)
    if not (all_pos or all_neg):
        return False

    if cv2 is not None:
        try:
            if not cv2.isContourConvex(arr.reshape(4, 1, 2)):
                return False
        except Exception:
            pass
    return True


def _quad_interior_angles_deg(quad: Any) -> List[float]:
    arr = np.asarray(quad, dtype=np.float32).reshape(4, 2)
    angles: List[float] = []
    for i in range(4):
        prev_p = arr[(i - 1) % 4]
        cur_p = arr[i]
        next_p = arr[(i + 1) % 4]
        u = prev_p - cur_p
        v = next_p - cur_p
        nu = float(np.linalg.norm(u))
        nv = float(np.linalg.norm(v))
        if nu < 1e-6 or nv < 1e-6:
            return [0.0, 0.0, 0.0, 0.0]
        cos_a = float(np.dot(u, v)) / (nu * nv)
        cos_a = max(-1.0, min(1.0, cos_a))
        angles.append(math.degrees(math.acos(cos_a)))
    return angles


def _validate_quad_geometry(
    quad: Any,
    img_w: int,
    img_h: int,
    *,
    min_area_ratio: float = 0.15,
    max_area_ratio: float = 0.985,
    min_edge_ratio: float = 0.18,
    min_aspect: float = 0.35,
    max_aspect: float = 2.5,
) -> Optional[Dict[str, Any]]:
    """
    Applies all ironclad anti-overcrop geometry gates to an ordered `[TL, TR, BR, BL]` quad.
    Returns rich geometric metrics dict (including `needs_rectify`) or `None` if rejected.
    """
    if img_w < 32 or img_h < 32:
        return None
    ordered = _order_quad_tl_tr_br_bl(quad)
    if not _is_strictly_convex_quad(ordered):
        return None

    # Allow slight out-of-frame corner predictions (<= 6% margin) before clamping
    margin_x = 0.06 * img_w
    margin_y = 0.06 * img_h
    if (
        float(np.min(ordered[:, 0])) < -margin_x
        or float(np.max(ordered[:, 0])) > (img_w - 1 + margin_x)
        or float(np.min(ordered[:, 1])) < -margin_y
        or float(np.max(ordered[:, 1])) > (img_h - 1 + margin_y)
    ):
        return None

    clamped = ordered.copy()
    clamped[:, 0] = np.clip(clamped[:, 0], 0.0, float(img_w - 1))
    clamped[:, 1] = np.clip(clamped[:, 1], 0.0, float(img_h - 1))
    if not _is_strictly_convex_quad(clamped):
        return None

    angles = _quad_interior_angles_deg(clamped)
    if not all(45.0 <= a <= 135.0 for a in angles):
        return None

    area = abs(_signed_polygon_area(clamped))
    area_ratio = area / float(img_w * img_h)
    if not (min_area_ratio <= area_ratio <= max_area_ratio):
        return None

    tl, tr, br, bl = clamped[0], clamped[1], clamped[2], clamped[3]
    top_len = float(np.linalg.norm(tr - tl))
    right_len = float(np.linalg.norm(br - tr))
    bottom_len = float(np.linalg.norm(br - bl))
    left_len = float(np.linalg.norm(bl - tl))

    min_dim = float(min(img_w, img_h))
    if min(top_len, right_len, bottom_len, left_len) < min_edge_ratio * min_dim:
        return None

    dst_w = max(top_len, bottom_len)
    dst_h = max(left_len, right_len)
    if dst_w < 64.0 or dst_h < 64.0:
        return None

    aspect = dst_w / dst_h
    if not (min_aspect <= aspect <= max_aspect):
        return None

    # Edge tilt angles relative to ideal horizontal / vertical axes
    top_tilt_signed = math.degrees(math.atan2(float(tr[1] - tl[1]), float(tr[0] - tl[0])))
    bot_tilt_signed = math.degrees(math.atan2(float(br[1] - bl[1]), float(br[0] - bl[0])))
    left_tilt = abs(math.degrees(math.atan2(float(bl[0] - tl[0]), float(bl[1] - tl[1]))))
    right_tilt = abs(math.degrees(math.atan2(float(br[0] - tr[0]), float(br[1] - tr[1]))))
    max_edge_tilt_deg = max(abs(top_tilt_signed), abs(bot_tilt_signed), left_tilt, right_tilt)
    skew_angle_deg = 0.5 * (top_tilt_signed + bot_tilt_signed)

    horiz_ratio = max(top_len, bottom_len) / max(1e-6, min(top_len, bottom_len))
    vert_ratio = max(left_len, right_len) / max(1e-6, min(left_len, right_len))
    max_opp_ratio = max(horiz_ratio, vert_ratio)

    # Stricter Stage 0A trigger threshold: avoid claiming `applied=True` when only trimming ~5% keyboard edge
    needs_rectify = bool(
        area_ratio < 0.88 or max_edge_tilt_deg >= 2.5 or max_opp_ratio >= 1.05
    )

    return {
        "quad": clamped,
        "angles_deg": angles,
        "area_ratio": float(area_ratio),
        "dst_w": int(round(dst_w)),
        "dst_h": int(round(dst_h)),
        "aspect": float(aspect),
        "skew_angle_deg": float(skew_angle_deg),
        "max_edge_tilt_deg": float(max_edge_tilt_deg),
        "max_opp_ratio": float(max_opp_ratio),
        "needs_rectify": needs_rectify,
    }


def _expand_quad_with_padding(
    quad: Any,
    img_w: int,
    img_h: int,
    *,
    pad_ratio: float = 0.015,
) -> Any:
    """
    Expands all 4 corners outward from the quadrilateral centroid by `pad_ratio` (default 1.5%)
    and clamps to `[0, W-1] x [0, H-1]` so edge question numbers (`1.`, `2.`) are never clipped.
    """
    arr = np.asarray(quad, dtype=np.float32).reshape(4, 2)
    centroid = np.mean(arr, axis=0, keepdims=True)
    expanded = centroid + (arr - centroid) * (1.0 + float(pad_ratio))
    expanded[:, 0] = np.clip(expanded[:, 0], 0.0, float(img_w - 1))
    expanded[:, 1] = np.clip(expanded[:, 1], 0.0, float(img_h - 1))
    return expanded.astype(np.float32)


def _vec_angle_deg(v1: Any, v2: Any) -> float:
    n1 = float(np.linalg.norm(v1))
    n2 = float(np.linalg.norm(v2))
    if n1 < 1e-6 or n2 < 1e-6:
        return 180.0
    cos_v = max(-1.0, min(1.0, float(np.dot(v1, v2)) / (n1 * n2)))
    return math.degrees(math.acos(cos_v))


def _extract_top_k_heatmap_peaks(
    hm_2d: Any,
    *,
    k: int = 3,
    min_val: float = 0.15,
    nms_radius: int = 7,
) -> List[Tuple[float, float, float]]:
    """
    Extracts up to `k` local-maximum corner peak candidates `(x_norm, y_norm, peak_val)`
    from a single heatmap channel using 2D NMS + local weighted centroid refinement.
    Works with OpenCV (`cv2.dilate`) and also falls back cleanly to pure NumPy when `cv2` is absent.
    """
    if np is None or hm_2d is None:
        return []
    hm = np.asarray(hm_2d, dtype=np.float32)
    if hm.ndim != 2:
        return []
    if not np.all(np.isfinite(hm)):
        hm = np.nan_to_num(hm, nan=0.0, posinf=0.0, neginf=0.0)
    hh, hw = int(hm.shape[0]), int(hm.shape[1])
    if hh < 4 or hw < 4:
        return []

    max_v = float(hm.max())
    if max_v < min_val:
        return []
    if max_v > 1.01:
        hm = hm / max_v

    # Scale NMS & centroid patch radii cleanly for both 64x64 and 128x128 heatmaps
    r_nms = max(2, int(round(nms_radius * float(min(hh, hw)) / 128.0)))
    r_patch = max(2, int(round(4.0 * float(min(hh, hw)) / 128.0)))

    peaks: List[Tuple[float, float, float]] = []
    if cv2 is not None:
        kernel = np.ones((2 * r_nms + 1, 2 * r_nms + 1), dtype=np.uint8)
        dilated = cv2.dilate(hm, kernel)
        ys, xs = np.where((hm == dilated) & (hm >= min_val))
        if len(ys) == 0:
            return []
        order = np.argsort(-hm[ys, xs])
        cand_coords = [(int(ys[idx]), int(xs[idx]), float(hm[ys[idx], xs[idx]])) for idx in order]
    else:
        # Pure-NumPy greedy NMS fallback (zero cv2 dependency)
        work = hm.copy()
        cand_coords = []
        for _ in range(k * 4):
            flat_idx = int(np.argmax(work))
            v = float(work.flat[flat_idx])
            if v < min_val:
                break
            py, px = divmod(flat_idx, hw)
            cand_coords.append((py, px, v))
            work[max(0, py - r_nms) : min(hh, py + r_nms + 1), max(0, px - r_nms) : min(hw, px + r_nms + 1)] = 0.0

    for y, x, v in cand_coords:
        if any(abs(x - int(px * hw)) <= r_nms and abs(y - int(py * hh)) <= r_nms for px, py, _ in peaks):
            continue
        x0, x1 = max(0, x - r_patch), min(hw, x + r_patch + 1)
        y0, y1 = max(0, y - r_patch), min(hh, y + r_patch + 1)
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


def _quad_has_bright_ink_both_vertical_sides(
    rgb: Any,
    quad_px: Any,
    area_ratio: float,
) -> bool:
    """
    General interior-illustration lock detector (zero per-image rules):
    When a relatively small candidate quad (`area_ratio < 0.45`) has bright white paper WITH
    printed text ink BOTH immediately above its top edge AND immediately below its bottom edge
    (e.g., locking onto a colorful cartoon banner in the middle of a math textbook page),
    flags the quad as a suspected interior sub-block so confidence drops below auto-pass.
    """
    if cv2 is None or np is None or rgb is None or area_ratio >= 0.45:
        return False
    h, w = int(rgb.shape[0]), int(rgb.shape[1])
    if h < 80 or w < 80:
        return False

    arr = np.asarray(quad_px, dtype=np.float32).reshape(4, 2)
    qx1 = max(0, min(w - 1, int(round(float(np.min(arr[:, 0]))))))
    qx2 = max(qx1 + 1, min(w, int(round(float(np.max(arr[:, 0]))))))
    qy1 = max(0, min(h - 1, int(round(float(np.min(arr[:, 1]))))))
    qy2 = max(qy1 + 1, min(h, int(round(float(np.max(arr[:, 1]))))))
    qh = qy2 - qy1
    qw = qx2 - qx1
    if qw < w * 0.20 or qh < h * 0.08:
        return False

    # Require enough room above and below the candidate quad to inspect exterior paper strips
    band_h = max(18, int(round(h * 0.11)))
    if qy1 < int(h * 0.10) or (h - qy2) < int(h * 0.10):
        return False

    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    sx1 = max(0, qx1 + int(qw * 0.05))
    sx2 = min(w, qx2 - int(qw * 0.05))
    if sx2 <= sx1 + 16:
        return False

    top_strip = gray[max(0, qy1 - band_h) : max(1, qy1 - 4), sx1:sx2]
    bot_strip = gray[min(h - 1, qy2 + 4) : min(h, qy2 + band_h), sx1:sx2]
    if top_strip.size < 200 or bot_strip.size < 200:
        return False

    top_med = float(np.median(top_strip))
    bot_med = float(np.median(bot_strip))
    top_ink = float(np.mean(top_strip < 145))
    bot_ink = float(np.mean(bot_strip < 145))
    # Printed page text immediately above AND below on bright neutral paper -> inner illustration block!
    return top_med >= 170.0 and bot_med >= 170.0 and top_ink >= 0.020 and bot_ink >= 0.020


def _decode_docaligner_with_confidence(
    raw_output: Any,
    orig_w: int,
    orig_h: int,
    *,
    rgb: Optional[Any] = None,
    heatmap_thresh: float = 0.15,
    min_avg_peak: float = 0.45,
    min_score: float = 0.55,
    strict_channel_order: bool = True,
    min_area_ratio: float = 0.12,
    min_edge_ratio: float = 0.14,
    area_ref_ratio: float = 0.55,
) -> Tuple[Optional[Any], float, Dict[str, Any]]:
    """
    E2 Multi-Peak Convex Geometric Decoder for `DocsaidLab/DocAligner` (`fastvit_sa24` / `lcnet100`):
    - Heatmap `(1, 4, H_hm, W_hm)` / `(4, H_hm, W_hm)`: extracts Top-3 local peaks per channel,
      evaluates all <= 81 strictly clockwise convex combinations (channel order 0->1->2->3,
      interior angles 45..135 deg, area_ratio in [0.12, 0.96], opposite-edge ratio >= 0.45),
      and selects the highest-scoring quad by corner confidence + rectangularity + area preference.
    - Returns `(quad_px_4x2 | None, calibrated_confidence_0_1, meta_dict)`.
    - Returns `(None, 0.0, ...)` whenever no valid convex quad meets `min_score` (never emits
      crossed or concave quads!).
    """
    if np is None or raw_output is None:
        return None, 0.0, {"reason": "empty_output"}

    arr = np.asarray(raw_output, dtype=np.float32)
    if arr.size == 0:
        return None, 0.0, {"reason": "empty_array"}

    # Mode A: Heatmap output (1, 4, H_hm, W_hm) or (4, H_hm, W_hm)
    if arr.ndim == 4 and arr.shape[0] >= 1 and arr.shape[1] == 4:
        heatmaps = arr[0]
    elif arr.ndim == 3 and arr.shape[0] == 4:
        heatmaps = arr
    else:
        heatmaps = None

    if heatmaps is not None:
        _, hm_h, hm_w = heatmaps.shape
        if hm_h < 4 or hm_w < 4:
            return None, 0.0, {"reason": "small_heatmap"}

        cand_lists = [
            _extract_top_k_heatmap_peaks(heatmaps[ch], k=3, min_val=heatmap_thresh, nms_radius=7)
            for ch in range(4)
        ]
        if any(len(c) == 0 for c in cand_lists):
            return None, 0.0, {"reason": "missing_channel_peak"}

        best_score = -1.0
        best_pts_px: Optional[Any] = None
        best_meta: Dict[str, Any] = {}
        min_edge = float(min_edge_ratio) * float(min(orig_w, orig_h))
        img_area = float(max(1, orig_w * orig_h))
        area_ref = max(0.05, float(area_ref_ratio))

        for combo in itertools.product(*cand_lists):
            pts_n = np.array([[p[0], p[1]] for p in combo], dtype=np.float64)
            vals = [p[2] for p in combo]
            pts = np.stack([pts_n[:, 0] * float(orig_w), pts_n[:, 1] * float(orig_h)], axis=1)
            if not strict_channel_order:
                pts = _order_quad_tl_tr_br_bl(pts).astype(np.float64)

            # Hard gate 1: strict clockwise convexity in channel order (0=TL -> 1=TR -> 2=BR -> 3=BL)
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

            # Hard gate 2: area bounds & opposite-edge length balance
            x_c, y_c = pts[:, 0], pts[:, 1]
            area = 0.5 * abs(float(np.dot(x_c, np.roll(y_c, -1)) - np.dot(y_c, np.roll(x_c, -1))))
            area_ratio = area / img_area
            if not (min_area_ratio <= area_ratio <= 0.96):
                continue
            lt, lr, lb, ll = edge_lens
            if min(lt, lb) / max(lt, lb) < 0.45 or min(ll, lr) / max(ll, lr) < 0.45:
                continue

            avg_v = sum(vals) / 4.0
            min_v = min(vals)
            if avg_v < min_avg_peak:
                continue

            tb_div = _vec_angle_deg(pts[1] - pts[0], pts[2] - pts[3])
            lr_div = _vec_angle_deg(pts[3] - pts[0], pts[2] - pts[1])
            ae = sum(abs(a - 90.0) for a in angles) / 4.0
            max_ae = max(abs(a - 90.0) for a in angles)
            max_div = max(tb_div, lr_div)

            conf_s = 0.85 * avg_v + 0.15 * min_v
            rect_s = max(0.0, 1.0 - (0.50 * ae + 0.30 * max_ae + 0.20 * max_div) / 28.0)
            area_s = min(1.0, area_ratio / area_ref)
            score = 0.38 * conf_s + 0.42 * rect_s + 0.20 * area_s

            if score > best_score:
                best_score = score
                best_pts_px = pts.astype(np.float32)
                best_meta = {
                    "score": round(score, 4),
                    "avg_peak": round(avg_v, 3),
                    "min_peak": round(min_v, 3),
                    "rect_score": round(rect_s, 3),
                    "area_ratio": round(area_ratio, 4),
                    "angle_err": round(ae, 2),
                }

        # Fallback for scrambled-channel heatmaps (e.g. rotated/permuted channel tests where all 4
        # channels have sharp dominant peaks >= 0.65 that form a clean convex rectangle once ordered).
        if best_pts_px is None and all(len(c) >= 1 and c[0][2] >= 0.65 for c in cand_lists):
            top1_pts = np.array(
                [[c[0][0] * float(orig_w), c[0][1] * float(orig_h)] for c in cand_lists],
                dtype=np.float32,
            )
            ordered_top1 = _order_quad_tl_tr_br_bl(top1_pts)
            if _is_strictly_convex_quad(ordered_top1):
                angs_fb = _quad_interior_angles_deg(ordered_top1)
                lens_fb = [
                    float(np.linalg.norm(ordered_top1[(i + 1) % 4] - ordered_top1[i]))
                    for i in range(4)
                ]
                area_fb = abs(_signed_polygon_area(ordered_top1)) / img_area
                if (
                    all(45.0 <= a <= 135.0 for a in angs_fb)
                    and min(lens_fb) >= min_edge
                    and (min_area_ratio <= area_fb <= 0.96)
                    and min(lens_fb[0], lens_fb[2]) / max(lens_fb[0], lens_fb[2]) >= 0.45
                    and min(lens_fb[1], lens_fb[3]) / max(lens_fb[1], lens_fb[3]) >= 0.45
                ):
                    vals_fb = [c[0][2] for c in cand_lists]
                    avg_v = sum(vals_fb) / 4.0
                    min_v = min(vals_fb)
                    ae = sum(abs(a - 90.0) for a in angs_fb) / 4.0
                    max_ae = max(abs(a - 90.0) for a in angs_fb)
                    tb_div = _vec_angle_deg(ordered_top1[1] - ordered_top1[0], ordered_top1[2] - ordered_top1[3])
                    lr_div = _vec_angle_deg(ordered_top1[3] - ordered_top1[0], ordered_top1[2] - ordered_top1[1])
                    rect_s = max(0.0, 1.0 - (0.50 * ae + 0.30 * max_ae + 0.20 * max(tb_div, lr_div)) / 28.0)
                    conf_s = 0.85 * avg_v + 0.15 * min_v
                    best_score = 0.38 * conf_s + 0.42 * rect_s + 0.20 * min(1.0, area_fb / area_ref)
                    best_pts_px = ordered_top1
                    best_meta = {
                        "score": round(best_score, 4),
                        "avg_peak": round(avg_v, 3),
                        "min_peak": round(min_v, 3),
                        "rect_score": round(rect_s, 3),
                        "area_ratio": round(area_fb, 4),
                        "angle_err": round(ae, 2),
                        "channel_reordered": True,
                    }

        if best_pts_px is None or best_score < min_score:
            return None, 0.0, {"reason": "uncertain_geometry", "best_score": round(max(0.0, best_score), 4)}

        # Calibrated confidence for frontend auto-pass (>= 0.82) vs manual corner adjustment (< 0.70):
        # All verified E2 passes score >= 0.65 (mapped to [0.84, 0.98]); borderline [0.55..0.62) pauses (< 0.70).
        area_r_val = float(best_meta["area_ratio"])
        if best_score >= 0.62:
            calibrated_conf = min(0.98, 0.82 + (best_score - 0.62) * 0.65)
        else:
            calibrated_conf = 0.55 + max(0.0, (best_score - 0.55) / 0.07) * 0.14

        # Exterior bright-paper ink veto: if candidate looks like an interior illustration sub-block
        # (bright paper with printed ink BOTH immediately above and below), drop confidence < 0.50!
        if rgb is not None and _quad_has_bright_ink_both_vertical_sides(rgb, best_pts_px, area_r_val):
            calibrated_conf = min(calibrated_conf, 0.45)
            best_meta["interior_ink_veto"] = True

        ordered = _order_quad_tl_tr_br_bl(best_pts_px)
        return ordered, round(calibrated_conf, 4), best_meta

    # Mode B: Point-regressor output (1, 8), (8,), (1, 4, 2), or (4, 2)
    flat = arr.reshape(-1)
    if flat.size == 8:
        pts_arr = flat.reshape(4, 2).astype(np.float32)
        max_c = float(np.max(np.abs(pts_arr)))
        if max_c <= 1.5:
            pts_arr[:, 0] *= float(orig_w)
            pts_arr[:, 1] *= float(orig_h)
        else:
            pts_arr[:, 0] *= float(orig_w) / 256.0
            pts_arr[:, 1] *= float(orig_h) / 256.0
        ordered = _order_quad_tl_tr_br_bl(pts_arr)
        return ordered, 0.72, {"mode": "point_reg"}

    return None, 0.0, {"reason": "unsupported_shape"}


def _decode_docaligner_output(
    raw_output: Any,
    orig_w: int,
    orig_h: int,
    *,
    heatmap_thresh: float = 0.15,
) -> Optional[Any]:
    """
    Backward-compatible wrapper returning ordered `[TL, TR, BR, BL]` original-image pixel coords
    via the E2 multi-peak convex geometric decoder (`_decode_docaligner_with_confidence`).
    """
    quad, _conf, _meta = _decode_docaligner_with_confidence(
        raw_output,
        orig_w,
        orig_h,
        heatmap_thresh=heatmap_thresh,
        strict_channel_order=False,
    )
    return quad


def _warp_perspective_quad(
    rgb: Any,
    quad: Any,
    *,
    pad_ratio: float = 0.015,
) -> Optional[Any]:
    """Applies 1.5% outward safety padding and warps the quadrilateral into a flat upright rectangle."""
    if cv2 is None or np is None:
        return None
    h, w = int(rgb.shape[0]), int(rgb.shape[1])
    padded = _expand_quad_with_padding(quad, w, h, pad_ratio=pad_ratio)
    tl, tr, br, bl = padded[0], padded[1], padded[2], padded[3]
    dst_w = max(64, int(round(max(float(np.linalg.norm(tr - tl)), float(np.linalg.norm(br - bl))))))
    dst_h = max(64, int(round(max(float(np.linalg.norm(bl - tl)), float(np.linalg.norm(br - tr))))))

    dst_pts = np.array(
        [
            [0.0, 0.0],
            [float(dst_w - 1), 0.0],
            [float(dst_w - 1), float(dst_h - 1)],
            [0.0, float(dst_h - 1)],
        ],
        dtype=np.float32,
    )
    M = cv2.getPerspectiveTransform(padded.astype(np.float32), dst_pts)
    warped = cv2.warpPerspective(
        rgb,
        M,
        (dst_w, dst_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_REPLICATE,
    )
    return warped


def _deskew_rotate_rgb(rgb: Any, skew_angle_deg: float) -> Optional[Any]:
    """
    Rotates an RGB page image by `skew_angle_deg` (counter-clockwise for positive angle,
    flattening text lines that slant downward to the right) with canvas expansion and
    light-paper border fill so corner questions are never clipped.
    """
    if cv2 is None or np is None:
        return None
    h, w = int(rgb.shape[0]), int(rgb.shape[1])
    cx, cy = w * 0.5, h * 0.5
    M = cv2.getRotationMatrix2D((cx, cy), float(skew_angle_deg), 1.0)
    cos_v = abs(float(M[0, 0]))
    sin_v = abs(float(M[0, 1]))
    new_w = max(w, int(math.ceil(h * sin_v + w * cos_v)))
    new_h = max(h, int(math.ceil(h * cos_v + w * sin_v)))
    M[0, 2] += (new_w - w) * 0.5
    M[1, 2] += (new_h - h) * 0.5

    # Estimate light paper background color (85th percentile of border pixels, clamped bright)
    border_samples = np.concatenate(
        [
            rgb[0, :, :],
            rgb[-1, :, :],
            rgb[:, 0, :],
            rgb[:, -1, :],
        ],
        axis=0,
    )
    fill_rgb = tuple(int(max(230, min(255, round(float(np.percentile(border_samples[:, c], 85)))))) for c in range(3))

    rotated = cv2.warpAffine(
        rgb,
        M,
        (new_w, new_h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=fill_rgb,
    )
    return rotated


def _deshear_vertical_rgb(rgb: Any, shear_angle_deg: float) -> Optional[Any]:
    """
    Strictly horizontal-preserving vertical de-shear transform:
    Leaves every horizontal line (`y' = y`, 0 deg) untouched while straightening slanted
    vertical page borders / table dividers back to exact 90.0 deg vertical.
    Convention: `shear_angle_deg = degrees(atan2(dx, dy))` along top-to-bottom (`dy > 0`).
    When vertical edges lean right as `y` increases (`sh = dx/dy > 0`), mapping
      `x' = x - sh * (y - cy) + pad_x`, `y' = y`
    brings top and bottom points onto the exact same `x'`, expanding width with bright
    paper fill so no left/right question text is ever clipped.
    """
    if cv2 is None or np is None or rgb is None:
        return None
    h, w = int(rgb.shape[0]), int(rgb.shape[1])
    if h < 32 or w < 32:
        return None

    sh = math.tan(math.radians(float(shear_angle_deg)))
    if not math.isfinite(sh) or abs(sh) < 1e-4 or abs(sh) > 0.35:
        return None

    cy = h * 0.5
    pad_x = int(math.ceil(abs(sh) * h * 0.5))
    new_w = w + 2 * pad_x
    M = np.array(
        [
            [1.0, -sh, sh * cy + float(pad_x)],
            [0.0, 1.0, 0.0],
        ],
        dtype=np.float32,
    )

    border_samples = np.concatenate(
        [
            rgb[0, :, :],
            rgb[-1, :, :],
            rgb[:, 0, :],
            rgb[:, -1, :],
        ],
        axis=0,
    )
    fill_rgb = tuple(
        int(max(230, min(255, round(float(np.percentile(border_samples[:, c], 85))))))
        for c in range(3)
    )

    desheared = cv2.warpAffine(
        rgb,
        M,
        (new_w, h),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=fill_rgb,
    )
    return desheared


def _estimate_scan_lab_context(rgb: Any) -> Optional[Dict[str, Any]]:
    """
    Fast (<4ms) LAB + downsampled local-illumination background field estimator shared by
    `_needs_scan_enhancement` and `enhance_document_scan` to avoid duplicate color/morph passes.
    """
    if cv2 is None or np is None or rgb is None:
        return None
    if not isinstance(rgb, np.ndarray) or rgb.ndim != 3 or rgb.shape[2] != 3:
        return None
    h, w = int(rgb.shape[0]), int(rgb.shape[1])
    if h < 32 or w < 32:
        return None

    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    L_u8 = lab[:, :, 0]
    a_u8 = lab[:, :, 1]
    b_u8 = lab[:, :, 2]

    # Downscale L to max side <= 240px for fast large-kernel morphological closing + blur
    bg_scale = min(1.0, 240.0 / float(max(h, w)))
    bw = max(24, int(round(w * bg_scale)))
    bh = max(24, int(round(h * bg_scale)))
    L_small = (
        cv2.resize(L_u8, (bw, bh), interpolation=cv2.INTER_AREA)
        if bg_scale < 0.999
        else L_u8
    )

    k_size = max(13, min(21, int(round(min(bw, bh) * 0.08)) | 1))
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_size, k_size))
    bg_closed = cv2.morphologyEx(L_small, cv2.MORPH_CLOSE, kernel)
    bg_small = cv2.GaussianBlur(bg_closed, (0, 0), sigmaX=9.0, sigmaY=9.0)

    # Stats for smart trigger gate (computed cheaply on small/subsampled arrays).
    # Measure background uniformity on the central 84% paper region so a colored digital PDF
    # top/bottom header banner doesn't falsely look like camera vignetting/shadows.
    p90_L = float(np.percentile(L_small, 90))
    my_bg = max(1, int(round(bh * 0.08)))
    mx_bg = max(1, int(round(bw * 0.04)))
    inner_bg = bg_small[my_bg : max(my_bg + 1, bh - my_bg), mx_bg : max(mx_bg + 1, bw - mx_bg)]
    bg_std = float(np.std(inner_bg)) if inner_bg.size >= 16 else float(np.std(bg_small))

    a_small = (
        cv2.resize(a_u8, (bw, bh), interpolation=cv2.INTER_AREA)
        if bg_scale < 0.999
        else a_u8
    )
    b_small = (
        cv2.resize(b_u8, (bw, bh), interpolation=cv2.INTER_AREA)
        if bg_scale < 0.999
        else b_u8
    )
    hi_mask = L_small >= max(210.0, p90_L - 10.0)
    if int(np.count_nonzero(hi_mask)) >= 32:
        da_hi = a_small[hi_mask].astype(np.float32) - 128.0
        db_hi = b_small[hi_mask].astype(np.float32) - 128.0
        hi_chroma = float(np.median(np.sqrt(da_hi * da_hi + db_hi * db_hi)))
    else:
        hi_chroma = 0.0

    return {
        "L_u8": L_u8,
        "a_u8": a_u8,
        "b_u8": b_u8,
        "bg_small": bg_small,
        "p90_L": p90_L,
        "bg_std": bg_std,
        "hi_chroma": hi_chroma,
        "w": w,
        "h": h,
    }


def _needs_scan_enhancement(rgb: Any, *, _ctx: Optional[Dict[str, Any]] = None) -> bool:
    """
    Smart trigger gate: skips enhancement for already-clean pure-white digital PDF screenshots
    (`p90(L) >= 246`, uniform background `std(bg) <= 6.5`, neutral highlight chroma `<= 3.5`),
    while triggering on dim/shadowed/color-cast camera & screen photos.
    """
    ctx = _ctx if _ctx is not None else _estimate_scan_lab_context(rgb)
    if ctx is None:
        return False
    is_clean_digital = (
        ctx["p90_L"] >= 246.0
        and ctx["bg_std"] <= 6.5
        and ctx["hi_chroma"] <= 3.5
    )
    return not is_clean_digital


def enhance_document_scan(
    rgb: Any,
    *,
    respect_clean_gate: bool = False,
) -> Tuple[Any, bool]:
    """
    Color-Preserving Snow-White Document Enhancement & Sharpening Filter (CamScanner "Enhance & Sharpen"):
    Pure OpenCV + NumPy (<18ms CPU on 960px pages).
    1. Local illumination background division in LAB L-channel (eliminates gray screen cast,
       vignetting, desk lamp shadows, and LCD moire).
    2. Soft dynamic-range stretch + neutral-paper white knee push (brightens paper cleanly to
       RGB ~255 while preserving light pencil/print answer boxes `□` and crisp dark ink).
    3. Paper white-balance cast neutralization (strips cold-blue laptop / warm-yellow lamp cast
       on near-neutral bright paper) + 1.12x color-preserving vibrancy boost on illustrations
       (red apples, cartoon cats, badges stay vivid, NEVER bleached into ugly B&W!).
    4. Gentle Unsharp Mask on luminance (`1.28 * L - 0.28 * blur(L, sigma=1.0)`) for crisp
       digits, formulas, and higher RapidOCR accuracy.
    Returns `(enhanced_rgb, applied_bool)`.
    """
    if cv2 is None or np is None or rgb is None:
        return rgb, False

    ctx = _estimate_scan_lab_context(rgb)
    if ctx is None:
        return rgb, False

    if respect_clean_gate and not _needs_scan_enhancement(rgb, _ctx=ctx):
        return rgb, False

    L_u8 = ctx["L_u8"]
    a_u8 = ctx["a_u8"]
    b_u8 = ctx["b_u8"]
    bg_small = ctx["bg_small"]
    w, h = ctx["w"], ctx["h"]

    # 1. Local illumination normalization via division
    bg_L = cv2.resize(bg_small, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    L_f = L_u8.astype(np.float32)
    L_div = np.clip((L_f / np.maximum(bg_L, 24.0)) * 246.0, 0.0, 255.0)

    # 2. Chrominance preparation: neutral paper white-balance cast removal + illustration chroma map
    da = a_u8.astype(np.float32) - 128.0
    db = b_u8.astype(np.float32) - 128.0
    raw_chroma = np.sqrt(da * da + db * db)

    # Estimate global paper color cast (e.g. warm yellow lamp or cool blue laptop screen) on bright near-neutral pixels
    # Use 2x stride subsampling for fast median/percentile statistics (<1ms even on 960px pages)
    L_div_sub = L_div[::2, ::2]
    da_sub = da[::2, ::2]
    db_sub = db[::2, ::2]
    chroma_sub = raw_chroma[::2, ::2]
    paper_sample_mask = (L_div_sub >= 224.0) & (chroma_sub <= 24.0)
    if int(np.count_nonzero(paper_sample_mask)) >= 64:
        a_cast = float(np.clip(np.median(da_sub[paper_sample_mask]), -14.0, 14.0))
        b_cast = float(np.clip(np.median(db_sub[paper_sample_mask]), -14.0, 14.0))
        da = da - 0.78 * a_cast
        db = db - 0.78 * b_cast
        chroma = np.sqrt(da * da + db * db)
    else:
        chroma = raw_chroma

    # 3. Gentle percentile stretch + pure-white paper knee + crisp neutral-black text contrast
    #    Keep `black_pt` moderate so vivid colored illustrations (red apples/birds/orange badges)
    #    stay bright & lively rather than darkening into brown, while neutral gray-black ink gets crisp!
    p2, p92 = (float(v) for v in np.percentile(L_div_sub, [2.0, 92.0]))
    black_pt = min(86.0, max(12.0, p2 * 0.48))
    white_pt = max(black_pt + 75.0, min(244.0, p92 - 2.0))
    t = np.clip((L_div - black_pt) / (white_pt - black_pt), 0.0, 1.0)
    L_out = t * 255.0

    # Deepen gray-black printed text/formulas strictly on near-neutral ink (`chroma < 18`),
    # while gently lifting colored illustration midtones (`chroma > 18`) for CamScanner-grade clarity!
    ink_neutral_w = np.clip((195.0 - L_out) / 95.0, 0.0, 1.0) * np.clip((18.0 - chroma) / 10.0, 0.0, 1.0)
    L_out = np.clip(L_out - 46.0 * ink_neutral_w * (L_out / 195.0), 0.0, 255.0)
    color_lift_w = np.clip((chroma - 16.0) / 12.0, 0.0, 1.0) * np.clip((190.0 - L_out) / 120.0, 0.0, 1.0)
    L_out = np.clip(L_out + 18.0 * color_lift_w, 0.0, 255.0)

    # Smooth paper-white push on near-neutral highlights (`L >= 224`) while preserving light boxes `□` & colored art
    w_white = np.clip((L_out - 224.0) / 22.0, 0.0, 1.0)
    paper_neutral_w = np.clip((20.0 - chroma) / 10.0, 0.0, 1.0)
    L_out = L_out + (255.0 - L_out) * (0.92 * w_white * w_white * paper_neutral_w)

    # 4. Neutralize residual screen tint on white paper + preserve & gently boost colorful illustrations (~1.16x)
    w_neutral = np.clip((L_out - 226.0) / 16.0, 0.0, 1.0) * np.clip((18.0 - chroma) / 9.0, 0.0, 1.0)
    w_color = np.clip((chroma - 14.0) / 10.0, 0.0, 1.0)
    sat_gain = 1.0 + 0.16 * w_color
    chroma_scale = (1.0 - 0.94 * w_neutral) * sat_gain
    a_out = np.clip(128.0 + da * chroma_scale, 0.0, 255.0)
    b_out = np.clip(128.0 + db * chroma_scale, 0.0, 255.0)

    # 5. Gentle Unsharp Mask on luminance for razor-sharp printed numerals & Chinese strokes
    L_blur = cv2.GaussianBlur(L_out, (0, 0), 1.0)
    L_sharp = np.clip(1.28 * L_out - 0.28 * L_blur, 0.0, 255.0)

    lab_out = np.stack(
        [
            L_sharp.astype(np.uint8),
            a_out.astype(np.uint8),
            b_out.astype(np.uint8),
        ],
        axis=2,
    )
    enhanced_rgb = cv2.cvtColor(lab_out, cv2.COLOR_LAB2RGB)
    return enhanced_rgb, True


def _quad_clips_borderless_white_page(
    rgb: Any,
    quad: Any,
    area_ratio: float,
) -> bool:
    """
    Anti-overcrop guard preventing `docaligner_onnx` / `opencv_quad` from cropping into an
    inner sub-region of a clean borderless white digital/flat-scanned page (e.g. album photo):
    1. Borderless-white-page rule: if >= 3 of the 4 outer 3% strips are uniform bright paper
       (`mean >= 228` and `std <= 22`), AND `interior_mean - exterior_mean < 18` AND
       `exterior_median >= 215` -> reject inner quad crop (defer to deskew / keep full page).
    2. Bright-background ink-clipping rule: if `area_ratio < 0.90` AND `exterior_median >= 210`
       AND dark ink pixels (`gray < 140`) outside the quad occupy `>= 1.2%` of exterior area ->
       quad is slicing real printed questions/figures off a white page -> reject crop!
    Dark-desk / laptop-bezel angled shots have `exterior_median << 210` and strong contrast,
    so they pass through untouched.
    """
    if cv2 is None or np is None or rgb is None:
        return False

    orig_h, orig_w = int(rgb.shape[0]), int(rgb.shape[1])
    if orig_w < 32 or orig_h < 32:
        return False

    work_scale = min(1.0, 420.0 / float(max(orig_w, orig_h)))
    work_w = max(32, int(round(orig_w * work_scale)))
    work_h = max(32, int(round(orig_h * work_scale)))
    work_rgb = (
        cv2.resize(rgb, (work_w, work_h), interpolation=cv2.INTER_AREA)
        if work_scale < 0.999
        else rgb
    )
    gray = cv2.cvtColor(work_rgb, cv2.COLOR_RGB2GRAY)

    # 1. Inspect the 4 outer 3% border strips for uniform clean white paper margins
    sh = max(3, int(round(work_h * 0.03)))
    sw = max(3, int(round(work_w * 0.03)))
    strips = (
        gray[:sh, :],
        gray[-sh:, :],
        gray[:, :sw],
        gray[:, -sw:],
    )
    clean_white_edges = 0
    for strip in strips:
        if float(np.mean(strip)) >= 228.0 and float(np.std(strip)) <= 22.0:
            clean_white_edges += 1

    # Build interior vs exterior masks for the candidate quadrilateral
    q_work = np.asarray(quad, dtype=np.float32).reshape(4, 2).copy()
    q_work[:, 0] *= float(work_w) / float(orig_w)
    q_work[:, 1] *= float(work_h) / float(orig_h)
    poly_mask = np.zeros((work_h, work_w), dtype=np.uint8)
    cv2.fillConvexPoly(poly_mask, np.round(q_work).astype(np.int32), 255)

    interior_vals = gray[poly_mask == 255]
    exterior_vals = gray[poly_mask == 0]
    if interior_vals.size < 32 or exterior_vals.size < 32:
        return False

    interior_mean = float(np.mean(interior_vals))
    exterior_mean = float(np.mean(exterior_vals))
    exterior_median = float(np.median(exterior_vals))

    # Rule 1: Outer perimeter is already clean borderless white paper with minimal contrast
    if (
        clean_white_edges >= 3
        and (interior_mean - exterior_mean) < 18.0
        and exterior_median >= 215.0
    ):
        return True

    # Rule 2: Bright-paper background outside quad contains significant printed ink (>= 1.2%)
    if area_ratio < 0.90 and exterior_median >= 210.0:
        ext_ink_ratio = float(np.mean(exterior_vals < 140))
        if ext_ink_ratio >= 0.012:
            return True

    return False


def _normalize_quad_01(quad: Any, img_w: int, img_h: int) -> List[List[float]]:
    arr = np.asarray(quad, dtype=np.float32).reshape(4, 2)
    out: List[List[float]] = []
    for pt in arr:
        nx = max(0.0, min(1.0, float(pt[0]) / float(max(1, img_w))))
        ny = max(0.0, min(1.0, float(pt[1]) / float(max(1, img_h))))
        out.append([round(nx, 4), round(ny, 4)])
    return out


class DocumentRectifier:
    """
    Popbook Stage 0 Automatic Document Edge Detection, Cropping & Perspective Rectification Engine.
    Thread-safe, lazily initialized, gracefully degrades when `onnxruntime` / ONNX model / `cv2`
    are unavailable.
    """

    def __init__(
        self,
        project_root: Optional[Path] = None,
        model_path: Optional[Union[str, Path]] = None,
        onnx_session: Optional[Any] = None,
        uvdoc_flattener: Optional[Any] = None,
    ) -> None:
        self.project_root = project_root or Path(__file__).resolve().parent.parent
        env_model = os.environ.get("POPBOOK_DOCALIGNER_ONNX", "").strip()
        if model_path is not None:
            self.model_path = Path(model_path)
        elif env_model:
            self.model_path = Path(env_model)
        else:
            primary_path = self.project_root / DEFAULT_DOCALIGNER_PRIMARY_REL_PATH
            fallback_path = self.project_root / DEFAULT_DOCALIGNER_FALLBACK_REL_PATH
            if primary_path.exists():
                self.model_path = primary_path
            elif fallback_path.exists():
                self.model_path = fallback_path
            else:
                self.model_path = primary_path

        self.uvdoc_flattener = uvdoc_flattener
        self._lock = threading.RLock()
        self._onnx_session: Optional[Any] = onnx_session
        self._onnx_init_attempted: bool = onnx_session is not None
        self._onnx_init_error: Optional[str] = None
        self._onnx_runtime_available: Optional[bool] = None

    def _check_onnx_runtime_importable(self) -> bool:
        if self._onnx_session is not None:
            return True
        if self._onnx_runtime_available is not None:
            return self._onnx_runtime_available
        try:
            import onnxruntime  # type: ignore  # noqa: F401

            self._onnx_runtime_available = True
        except Exception:
            self._onnx_runtime_available = False
        return self._onnx_runtime_available

    def _ensure_onnx_session(self) -> Optional[Any]:
        if self._onnx_session is not None:
            return self._onnx_session
        with self._lock:
            if self._onnx_session is not None:
                return self._onnx_session
            if self._onnx_init_attempted:
                return None
            self._onnx_init_attempted = True
            if not self.model_path.exists():
                self._onnx_init_error = f"Model file not found: {self.model_path}"
                return None
            try:
                import onnxruntime as ort  # type: ignore

                self._onnx_runtime_available = True
                sess_opts = ort.SessionOptions()
                sess_opts.intra_op_num_threads = 2
                sess_opts.inter_op_num_threads = 1
                self._onnx_session = ort.InferenceSession(
                    str(self.model_path),
                    sess_options=sess_opts,
                    providers=["CPUExecutionProvider"],
                )
                self._onnx_init_error = None
                return self._onnx_session
            except Exception as exc:
                self._onnx_init_error = f"{type(exc).__name__}: {exc}"
                return None

    def get_status(self) -> Dict[str, Any]:
        """Returns health/readiness telemetry for `/api/v1/health`."""
        cv2_ok = cv2 is not None and np is not None
        model_present = self.model_path.exists()
        onnx_rt_ok = self._check_onnx_runtime_importable()
        onnx_ready = bool(self._onnx_session is not None or (onnx_rt_ok and model_present))
        if onnx_ready and cv2_ok:
            backend = "docaligner_onnx+opencv"
        elif cv2_ok:
            backend = "opencv_fallback"
        elif onnx_ready:
            backend = "docaligner_onnx_only"
        else:
            backend = "unavailable"
        return {
            "available": bool(cv2_ok or onnx_ready),
            "onnx_available": onnx_ready,
            "cv2_available": cv2_ok,
            "model_path": str(self.model_path) if self.model_path else None,
            "model_present": model_present,
            "backend": backend,
        }

    def _detect_quad_docaligner_with_conf(
        self, rgb: Any
    ) -> Tuple[Optional[Any], float, Dict[str, Any]]:
        """
        Primary engine: Adaptive 3-pass DocAligner ONNX (`fastvit_sa24` -> `lcnet100`) with E2
        multi-peak convex geometric selection & confidence calibration:
        - Pass 1 (direct `256x256` `INTER_LINEAR` resize): fast path with 0ms extra overhead when
          `conf >= 0.78`, geometry is valid, and no `interior_ink_veto` is raised.
        - Pass 2 (aspect-preserving square Letterbox `side = round(max(h, w) * 1.12)` with dark gray
          `(24, 24, 24)` borders): eliminates severe 9:16 portrait aspect-ratio distortion that drops
          corner peaks; maps decoded coordinates back to original image space and validates geometry
          + exterior-ink veto on the original image, picking the better candidate over Pass 1.
        - Pass 3 (`rot90_ccw` on the Letterbox square, ONLY when both Pass 1 & Pass 2 fail): rescues
          sideways / rotated books and maps corners back to original image coordinates.
        """
        session = self._ensure_onnx_session()
        if session is None or np is None:
            return None, 0.0, {"reason": "onnx_unavailable"}
        h, w = int(rgb.shape[0]), int(rgb.shape[1])

        try:
            input_name = session.get_inputs()[0].name
        except Exception as exc:
            return None, 0.0, {"reason": f"onnx_error:{type(exc).__name__}"}

        def _run_onnx(img_rgb: Any) -> Optional[Any]:
            if cv2 is not None:
                bgr = cv2.cvtColor(img_rgb, cv2.COLOR_RGB2BGR)
                # Strictly `cv2.INTER_LINEAR` directly from input image (eval proved INTER_AREA degrades accuracy)
                resized = cv2.resize(bgr, (256, 256), interpolation=cv2.INTER_LINEAR)
            elif Image is not None:
                pil_resized = np.asarray(Image.fromarray(img_rgb).resize((256, 256)), dtype=np.uint8)
                resized = pil_resized[:, :, ::-1]
            else:
                return None
            blob = np.transpose(resized, (2, 0, 1)).astype(np.float32)[None] / 255.0
            outputs = session.run(None, {input_name: blob})
            return outputs[0] if outputs else None

        try:
            # Pass 1: Direct 256x256 resize (fast path — 0ms extra cost on well-framed 4:3 shots)
            out1 = _run_onnx(rgb)
            if out1 is None:
                return None, 0.0, {"reason": "empty_onnx_output"}
            q1, c1, m1 = _decode_docaligner_with_confidence(out1, w, h, rgb=rgb)
            g1 = _validate_quad_geometry(q1, w, h) if q1 is not None else None
            if g1 is not None and c1 >= 0.78 and not m1.get("interior_ink_veto"):
                return g1["quad"], c1, m1

            # Pass 2: Aspect-preserving square Letterbox (`side = round(max(h, w) * 1.12)`, fill `(24, 24, 24)`)
            side = max(64, int(round(max(h, w) * 1.12)))
            left = (side - w) // 2
            top = (side - h) // 2
            lb_rgb = np.full((side, side, 3), (24, 24, 24), dtype=np.uint8)
            lb_rgb[top : top + h, left : left + w] = rgb
            orig_area_frac = float(w * h) / float(max(1, side * side))
            pad_area_ref = max(0.15, 0.55 * orig_area_frac)

            def _decode_letterbox(
                out_sq: Optional[Any], *, unrotate_ccw: bool = False
            ) -> Tuple[Optional[Any], float, Dict[str, Any]]:
                if out_sq is None:
                    return None, 0.0, {"reason": "empty_onnx_output"}
                q_sq, c_sq, m_sq = _decode_docaligner_with_confidence(
                    out_sq,
                    side,
                    side,
                    rgb=None,
                    min_area_ratio=0.06,
                    min_edge_ratio=0.10,
                    area_ref_ratio=pad_area_ref,
                )
                if q_sq is None:
                    return None, 0.0, m_sq

                pts_sq = np.asarray(q_sq, dtype=np.float32).reshape(4, 2)
                if unrotate_ccw:
                    # Inverse of `ROTATE_90_COUNTERCLOCKWISE` on a `(side, side)` square:
                    # forward: (x_r, y_r) = (y, side - x)  =>  inverse: (x, y) = (side - y_r, x_r)
                    pts_sq = np.stack([float(side) - pts_sq[:, 1], pts_sq[:, 0]], axis=1).astype(np.float32)

                # Reject hallucinations that lock deep inside the artificial dark letterbox margin
                margin_tol = 0.08 * float(side)
                if (
                    float(np.min(pts_sq[:, 0])) < float(left) - margin_tol
                    or float(np.max(pts_sq[:, 0])) > float(left + w) + margin_tol
                    or float(np.min(pts_sq[:, 1])) < float(top) - margin_tol
                    or float(np.max(pts_sq[:, 1])) > float(top + h) + margin_tol
                ):
                    return None, 0.0, {"reason": "letterbox_margin_out_of_bounds"}

                pts_orig = np.stack(
                    [
                        np.clip(pts_sq[:, 0] - float(left), 0.0, float(w - 1)),
                        np.clip(pts_sq[:, 1] - float(top), 0.0, float(h - 1)),
                    ],
                    axis=1,
                ).astype(np.float32)
                pts_orig = _order_quad_tl_tr_br_bl(pts_orig)
                g_orig = _validate_quad_geometry(pts_orig, w, h)
                if g_orig is None or not (0.12 <= float(g_orig["area_ratio"]) <= 0.96):
                    return None, 0.0, {"reason": "letterbox_orig_invalid_geometry"}

                conf_out = float(c_sq)
                meta_out = dict(m_sq)
                meta_out["area_ratio"] = round(float(g_orig["area_ratio"]), 4)
                if _quad_has_bright_ink_both_vertical_sides(rgb, g_orig["quad"], g_orig["area_ratio"]):
                    conf_out = min(conf_out, 0.45)
                    meta_out["interior_ink_veto"] = True
                return g_orig["quad"], round(conf_out, 4), meta_out

            q2, c2, m2 = _decode_letterbox(_run_onnx(lb_rgb), unrotate_ccw=False)

            candidates: List[Tuple[int, float, Any, Dict[str, Any], bool]] = []
            if g1 is not None:
                candidates.append((0 if m1.get("interior_ink_veto") else 1, float(c1), g1["quad"], m1, False))
            if q2 is not None:
                candidates.append((0 if m2.get("interior_ink_veto") else 1, float(c2), q2, m2, True))

            if candidates:
                candidates.sort(key=lambda item: (item[0], item[1]), reverse=True)
                _, best_c, best_q, best_m, is_pad = candidates[0]
                if is_pad:
                    best_m = dict(best_m)
                    best_m["letterbox_pad"] = True
                return best_q, best_c, best_m

            # Pass 3: `rot90_ccw` on the Letterbox square (ONLY when both Pass 1 & Pass 2 return None)
            if cv2 is not None:
                lb_rot = cv2.rotate(lb_rgb, cv2.ROTATE_90_COUNTERCLOCKWISE)
            else:
                lb_rot = np.ascontiguousarray(np.rot90(lb_rgb, k=1))
            q3, c3, m3 = _decode_letterbox(_run_onnx(lb_rot), unrotate_ccw=True)
            if q3 is not None:
                m3 = dict(m3)
                m3["letterbox_pad"] = True
                m3["rot90_fallback"] = True
                return q3, c3, m3

            return None, 0.0, m3 if m3 else (m2 if m2 else m1)
        except Exception as exc:
            return None, 0.0, {"reason": f"onnx_error:{type(exc).__name__}"}

    def _detect_quad_docaligner(self, rgb: Any) -> Optional[Any]:
        """Primary engine: DocAligner ONNX inference returning ordered pixel quad or None."""
        quad, conf, meta = self._detect_quad_docaligner_with_conf(rgb)
        if quad is None:
            return None
        # Reject interior illustration locks in autonomous Stage 0 cropping
        if meta.get("interior_ink_veto") or conf < 0.50:
            return None
        return quad

    def detect_quad(
        self,
        image_base64_or_bytes: Union[bytes, str],
    ) -> Dict[str, Any]:
        """
        Dedicated document corner detector for `POST /api/v1/scan/detect-quad` (consumed by
        frontend `PageCornerAdjuster.tsx`):
        - Applies EXIF orientation normalization via `_load_rgb_image` (`ImageOps.exif_transpose`).
        - Runs local E2 (`fastvit_sa24` / `lcnet100` ONNX + multi-peak convex geometric selection
          + bright-paper exterior-ink veto) by default (zero external API cost).
        - Returns calibrated `quad_confidence` in `[0.0, 1.0]`:
          * `>= 0.80` -> high-confidence clean page outer boundary (frontend 1.2s auto-continue);
          * `< 0.80` or `detected_quad=None` -> uncertain/borderline (frontend pauses for manual corner drag).
        """
        t0 = time.perf_counter()

        def _ret(
            quad_norm: Optional[List[List[float]]],
            conf: float,
            method: str,
        ) -> Dict[str, Any]:
            return {
                "status": "OK",
                "detected_quad": quad_norm,
                "quad_confidence": round(max(0.0, min(1.0, float(conf))), 4),
                "method": method,
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }

        if np is None:
            return _ret(None, 0.0, "unavailable")

        img_bytes = _decode_image_bytes(image_base64_or_bytes)
        if not img_bytes:
            return _ret(None, 0.0, "invalid_image")

        rgb = _load_rgb_image(img_bytes)
        if rgb is None:
            return _ret(None, 0.0, "decode_failed")

        orig_h, orig_w = int(rgb.shape[0]), int(rgb.shape[1])
        if orig_w < 64 or orig_h < 64:
            return _ret(None, 0.0, "too_small")

        # 1. Primary local E2 (`fastvit_sa24` / `lcnet100` ONNX 3-pass: direct -> letterbox -> rot90)
        onnx_attempted = self._ensure_onnx_session() is not None
        if onnx_attempted:
            quad_px, conf, meta = self._detect_quad_docaligner_with_conf(rgb)
            if quad_px is not None:
                geom = _validate_quad_geometry(quad_px, orig_w, orig_h)
                if geom is not None:
                    # Borderless pure-white screenshot guard -> downgrade confidence so user isn't over-cropped
                    if _quad_clips_borderless_white_page(rgb, geom["quad"], geom["area_ratio"]):
                        conf = min(conf, 0.40)
                    quad_norm = _normalize_quad_01(geom["quad"], orig_w, orig_h)
                    model_stem = self.model_path.stem.lower()
                    tag = "docaligner_fastvit_sa24_e2" if "fastvit_sa24" in model_stem else "docaligner_onnx_e2"
                    if meta.get("rot90_fallback"):
                        tag = f"{tag}_rot90"
                    elif meta.get("letterbox_pad"):
                        tag = f"{tag}_pad"
                    if meta.get("interior_ink_veto"):
                        tag = f"{tag}_uncertain"
                    return _ret(quad_norm, conf, tag)

        # 2. OpenCV fallback (capped <= 0.72 so UI pauses for manual confirmation instead of auto-cropping).
        # When falling back after ONNX 3-pass failed, enforce a strong luminance-contrast & area gate
        # so cluttered scenes never get mis-cropped while clear bright-page-on-dark-desk shots succeed.
        cv_geom = self._detect_quad_opencv(rgb)
        if cv_geom is not None and not _quad_clips_borderless_white_page(
            rgb, cv_geom["quad"], cv_geom["area_ratio"]
        ):
            angle_dev = sum(abs(a - 90.0) for a in cv_geom["angles_deg"]) / 4.0
            strong_contrast_ok = (
                not onnx_attempted
                or (
                    float(cv_geom.get("contrast_L", 0.0)) >= 28.0
                    and 0.15 <= float(cv_geom["area_ratio"]) <= 0.88
                    and angle_dev <= 18.0
                )
            )
            if strong_contrast_ok:
                quad_norm = _normalize_quad_01(cv_geom["quad"], orig_w, orig_h)
                cv_conf = min(0.72, max(0.35, 0.75 - angle_dev / 45.0))
                return _ret(quad_norm, cv_conf, "opencv_quad_fallback")

        return _ret(None, 0.0, "docaligner_uncertain" if onnx_attempted else "none")

    def _detect_quad_opencv(self, rgb: Any) -> Optional[Dict[str, Any]]:
        """
        Fallback Engine A (<25ms CPU): Multi-cue OpenCV quadrilateral detector combining
        LAB luminance Otsu/bright-paper masks (defeating dark desks & laptop bezels) and
        bilateral/Gaussian + Canny edge contours, ranked by area, angle regularity, fill
        fidelity, and inside-vs-outside luminance contrast.
        """
        if cv2 is None or np is None:
            return None
        orig_h, orig_w = int(rgb.shape[0]), int(rgb.shape[1])
        max_side = max(orig_w, orig_h)
        work_scale = min(1.0, 420.0 / float(max_side))
        work_w = max(64, int(round(orig_w * work_scale)))
        work_h = max(64, int(round(orig_h * work_scale)))
        work_rgb = (
            cv2.resize(rgb, (work_w, work_h), interpolation=cv2.INTER_AREA)
            if work_scale < 0.999
            else rgb
        )
        work_bgr = cv2.cvtColor(work_rgb, cv2.COLOR_RGB2BGR)
        lab = cv2.cvtColor(work_bgr, cv2.COLOR_BGR2LAB)
        L_chan = lab[:, :, 0]
        A_chan = lab[:, :, 1].astype(np.int16) - 128
        B_chan = lab[:, :, 2].astype(np.int16) - 128
        chroma = np.sqrt((A_chan * A_chan + B_chan * B_chan).astype(np.float32))
        L_blur = cv2.GaussianBlur(L_chan, (5, 5), 0)

        candidate_masks: List[Tuple[str, Any]] = []

        # Cue 1: LAB L-channel Otsu & bright-neutral paper segmentation (strong against dark screens/desks)
        otsu_t, otsu_mask = cv2.threshold(L_blur, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
        k_close_lg = cv2.getStructuringElement(cv2.MORPH_RECT, (11, 11))
        k_open_sm = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
        otsu_clean = cv2.morphologyEx(otsu_mask, cv2.MORPH_CLOSE, k_close_lg)
        otsu_clean = cv2.morphologyEx(otsu_clean, cv2.MORPH_OPEN, k_open_sm)
        candidate_masks.append(("lab_otsu", otsu_clean))

        # High-threshold bright mask (separates white paper from grey desks or dark toolbars)
        hi_t = int(min(225, max(otsu_t + 16, float(np.percentile(L_blur, 45)) + 14)))
        _, hi_mask = cv2.threshold(L_blur, hi_t, 255, cv2.THRESH_BINARY)
        hi_mask = cv2.morphologyEx(hi_mask, cv2.MORPH_CLOSE, k_close_lg)
        hi_mask = cv2.morphologyEx(hi_mask, cv2.MORPH_OPEN, k_open_sm)
        candidate_masks.append(("lab_high", hi_mask))

        # Neutral low-chroma bright page mask (isolates white/ivory paper from colored tables/UI)
        neutral_mask = ((L_blur >= max(95, int(otsu_t) - 6)) & (chroma <= 26.0)).astype(np.uint8) * 255
        neutral_mask = cv2.morphologyEx(neutral_mask, cv2.MORPH_CLOSE, k_close_lg)
        neutral_mask = cv2.morphologyEx(neutral_mask, cv2.MORPH_OPEN, k_open_sm)
        candidate_masks.append(("lab_neutral", neutral_mask))

        # Cue 2: Bilateral filter + multi-threshold Canny + morphological close contours
        gray = cv2.cvtColor(work_bgr, cv2.COLOR_BGR2GRAY)
        bil = cv2.bilateralFilter(gray, 5, 45, 45)
        k_close_md = cv2.getStructuringElement(cv2.MORPH_RECT, (9, 9))
        for tag, lo, hi in (("canny_lo", 30, 100), ("canny_hi", 55, 160)):
            edges = cv2.Canny(bil, lo, hi)
            closed = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, k_close_md)
            closed = cv2.dilate(closed, cv2.getStructuringElement(cv2.MORPH_RECT, (3, 3)), iterations=1)
            candidate_masks.append((tag, closed))

        inv_scale_x = float(orig_w) / float(work_w)
        inv_scale_y = float(orig_h) / float(work_h)
        work_area = float(work_w * work_h)
        k_ring = cv2.getStructuringElement(cv2.MORPH_RECT, (17, 17))
        seen_quad_keys = set()

        best_score = -1.0
        best_geom: Optional[Dict[str, Any]] = None

        for cue_name, mask in candidate_masks:
            contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
            if not contours:
                continue
            contours_sorted = sorted(contours, key=cv2.contourArea, reverse=True)[:6]
            for cnt in contours_sorted:
                cnt_area = float(cv2.contourArea(cnt))
                if cnt_area < 0.12 * work_area or cnt_area > 0.99 * work_area:
                    continue

                hull = cv2.convexHull(cnt)
                for poly_src in (cnt, hull):
                    peri = float(cv2.arcLength(poly_src, True))
                    if peri < 1e-3:
                        continue
                    for eps in (0.015, 0.02, 0.03, 0.04):
                        approx = cv2.approxPolyDP(poly_src, eps * peri, True)
                        if len(approx) != 4:
                            continue

                        pts_work = approx.reshape(4, 2).astype(np.float32)
                        quad_work_area = abs(_signed_polygon_area(pts_work))
                        if quad_work_area < 1e-3:
                            continue
                        fill_ratio = cnt_area / quad_work_area
                        # For region masks (LAB), require strong fill fidelity; Canny contour area equals enclosed area
                        if fill_ratio < 0.72 or fill_ratio > 1.25:
                            continue

                        q_key = (
                            cue_name.startswith("lab_"),
                            tuple(int(round(v / 3.0)) for v in pts_work.reshape(-1)),
                        )
                        if q_key in seen_quad_keys:
                            continue
                        seen_quad_keys.add(q_key)

                        pts_orig = pts_work.copy()
                        pts_orig[:, 0] *= inv_scale_x
                        pts_orig[:, 1] *= inv_scale_y
                        geom = _validate_quad_geometry(pts_orig, orig_w, orig_h)
                        if geom is None:
                            continue

                        # Compute inside vs surrounding ring luminance contrast on work L channel
                        poly_mask = np.zeros((work_h, work_w), dtype=np.uint8)
                        ordered_work = geom["quad"].copy()
                        ordered_work[:, 0] /= inv_scale_x
                        ordered_work[:, 1] /= inv_scale_y
                        cv2.fillConvexPoly(poly_mask, np.round(ordered_work).astype(np.int32), 255)

                        inside_vals = L_chan[poly_mask == 255]
                        if inside_vals.size < 64:
                            continue
                        mean_in = float(np.mean(inside_vals))
                        # Reject dark background regions mistakenly selected as document
                        if mean_in < 85.0:
                            continue

                        dil_ring = cv2.dilate(poly_mask, k_ring)
                        ring_mask = (dil_ring == 255) & (poly_mask == 0)
                        outside_vals = L_chan[ring_mask]
                        if outside_vals.size >= 32:
                            mean_out = float(np.mean(outside_vals))
                        else:
                            non_in = L_chan[poly_mask == 0]
                            mean_out = float(np.mean(non_in)) if non_in.size >= 16 else mean_in
                        contrast = max(0.0, (mean_in - mean_out) / 120.0)
                        contrast_score = min(1.0, contrast)

                        # Angle regularity (1.0 for 90 deg corners, gracefully accepts 65..115 deg perspective)
                        angle_dev = sum(abs(a - 90.0) for a in geom["angles_deg"]) / 4.0
                        angle_score = max(0.0, 1.0 - angle_dev / 45.0)

                        # Area preference (sweet spot 0.25..0.90)
                        ar = geom["area_ratio"]
                        area_score = min(1.0, ar / 0.65) if ar <= 0.90 else max(0.4, 1.0 - (ar - 0.90) * 4.0)

                        # Fill fidelity
                        fill_score = max(0.0, 1.0 - abs(1.0 - fill_ratio) * 2.0)

                        # Slight bonus for LAB bright-paper cues when contrast is strong
                        cue_bonus = 0.06 if (cue_name.startswith("lab_") and contrast > 0.15) else 0.0

                        score = (
                            0.30 * area_score
                            + 0.28 * contrast_score
                            + 0.24 * angle_score
                            + 0.18 * fill_score
                            + cue_bonus
                        )
                        if score > best_score:
                            best_score = score
                            best_geom = dict(geom)
                            best_geom["contrast_L"] = round(mean_in - mean_out, 2)
                            best_geom["cv_score"] = round(score, 4)

        if best_geom is None or best_score < 0.42:
            return None
        return best_geom

    def _detect_skew_angle_radon(self, rgb: Any) -> Optional[Tuple[float, float]]:
        """
        Method A (<12ms): Radon / horizontal projection variance peak detector.
        Completely immune to cartoon trees, clouds, and short isolated arithmetic boxes.
        Uses a rotationally symmetric inscribed circular mask to prevent rectangular-frame
        chord-length artifacts, coarse-scanning `[-18, +18]` (step 1.5 deg) then fine-scanning
        `+/-1.5 deg` (step 0.25 deg).
        Returns `(angle_deg, variance_gain)` iff `|angle| >= 1.2 deg` and `gain >= 1.18`.
        """
        if cv2 is None or np is None or rgb is None:
            return None
        orig_h, orig_w = int(rgb.shape[0]), int(rgb.shape[1])
        if orig_w < 64 or orig_h < 64:
            return None
        scale = min(1.0, 320.0 / float(max(orig_w, orig_h)))
        ww = max(64, int(round(orig_w * scale)))
        wh = max(64, int(round(orig_h * scale)))
        small = (
            cv2.resize(rgb, (ww, wh), interpolation=cv2.INTER_AREA)
            if (ww != orig_w or wh != orig_h)
            else rgb
        )
        wh, ww = int(small.shape[0]), int(small.shape[1])
        gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)
        bw = cv2.adaptiveThreshold(
            gray,
            255,
            cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
            cv2.THRESH_BINARY_INV,
            21,
            10,
        )
        # Strip outer 2% border noise
        mx = max(2, int(ww * 0.02))
        my = max(2, int(wh * 0.02))
        bw[:my, :] = 0
        bw[-my:, :] = 0
        bw[:, :mx] = 0
        bw[:, -mx:] = 0

        # Apply an inscribed circular mask centered in a square canvas so row projection variance
        # is strictly rotation-invariant with zero rectangular-boundary bias.
        side = min(ww, wh)
        cx, cy = ww * 0.5, wh * 0.5
        yy, xx = np.ogrid[:wh, :ww]
        radius = side * 0.46
        circ_mask = ((xx - cx) ** 2 + (yy - cy) ** 2) <= (radius * radius)
        bw_circ = np.where(circ_mask, bw, 0).astype(np.uint8)
        if int(np.count_nonzero(bw_circ)) < 120:
            return None

        def _proj_var(ang_deg: float) -> float:
            if abs(ang_deg) < 1e-6:
                rot = bw_circ
            else:
                M = cv2.getRotationMatrix2D((cx, cy), ang_deg, 1.0)
                rot = cv2.warpAffine(
                    bw_circ, M, (ww, wh), flags=cv2.INTER_NEAREST, borderValue=0
                )
            row_sums = rot.sum(axis=1, dtype=np.float32)
            return float(np.var(row_sums))

        zero_var = _proj_var(0.0)
        if zero_var <= 1e-3:
            return None

        # Coarse scan: [-18.0, +18.0] step 1.5 deg
        best_coarse_ang = 0.0
        best_coarse_var = zero_var
        for step_i in range(-12, 13):
            ang = step_i * 1.5
            v = _proj_var(ang)
            if v > best_coarse_var:
                best_coarse_var = v
                best_coarse_ang = ang

        # Fine scan: +/-1.5 deg around coarse peak (step 0.25 deg)
        best_ang = best_coarse_ang
        best_var = best_coarse_var
        for f_i in range(-6, 7):
            ang = best_coarse_ang + f_i * 0.25
            if abs(ang) > 18.5:
                continue
            v = _proj_var(ang)
            if v > best_var:
                best_var = v
                best_ang = ang

        gain = best_var / zero_var
        if abs(best_ang) >= 1.2 and gain >= 1.18:
            return round(best_ang, 2), round(gain, 4)
        return None

    def _detect_skew_angle_morph(self, rgb: Any) -> Optional[float]:
        """
        Method B: Morphological horizontal text-line strips (`minAreaRect` long-edge) + `HoughLinesP`
        supplement, gated by strict consensus (`>= 5` segments, `IQR <= 3.5 deg`, `1.2 <= |ang| <= 22.0`).
        """
        if cv2 is None or np is None or rgb is None:
            return None
        orig_h, orig_w = int(rgb.shape[0]), int(rgb.shape[1])
        if orig_w < 64 or orig_h < 64:
            return None
        work_scale = min(1.0, 640.0 / float(max(orig_w, orig_h)))
        work_w = max(64, int(round(orig_w * work_scale)))
        work_h = max(64, int(round(orig_h * work_scale)))
        work_rgb = (
            cv2.resize(rgb, (work_w, work_h), interpolation=cv2.INTER_AREA)
            if (work_w != orig_w or work_h != orig_h)
            else rgb
        )
        work_h, work_w = int(work_rgb.shape[0]), int(work_rgb.shape[1])
        gray = cv2.cvtColor(work_rgb, cv2.COLOR_RGB2GRAY)

        bw = cv2.adaptiveThreshold(
            gray,
            255,
            cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
            cv2.THRESH_BINARY_INV,
            25,
            12,
        )
        mx = max(2, int(work_w * 0.02))
        my = max(2, int(work_h * 0.02))
        bw[:my, :] = 0
        bw[-my:, :] = 0
        bw[:, :mx] = 0
        bw[:, -mx:] = 0

        kx = max(13, int(round(work_w / 26.0)))
        kernel_line = cv2.getStructuringElement(cv2.MORPH_RECT, (kx, 3))
        dilated = cv2.morphologyEx(bw, cv2.MORPH_CLOSE, kernel_line)
        dilated = cv2.dilate(dilated, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 1)), iterations=1)

        contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        min_line_len = max(32.0, work_w * 0.09)
        angles: List[float] = []

        for cnt in contours:
            if len(cnt) < 5:
                continue
            rect = cv2.minAreaRect(cnt)
            rw, rh = float(rect[1][0]), float(rect[1][1])
            long_side = max(rw, rh)
            short_side = max(1.0, min(rw, rh))
            if long_side < min_line_len or (long_side / short_side) < 2.6:
                continue
            if short_side > work_h * 0.16:
                continue

            box = cv2.boxPoints(rect)
            e0 = box[1] - box[0]
            e1 = box[2] - box[1]
            vec = e0 if float(np.linalg.norm(e0)) >= float(np.linalg.norm(e1)) else e1
            dx, dy = float(vec[0]), float(vec[1])
            if dx < 0.0:
                dx, dy = -dx, -dy
            if abs(dx) < 1e-6:
                continue
            ang = math.degrees(math.atan2(dy, dx))
            if abs(ang) <= 26.0:
                angles.append(ang)

        if len(angles) < 5:
            hough_lines = cv2.HoughLinesP(
                dilated,
                rho=1.0,
                theta=math.pi / 360.0,
                threshold=max(40, int(work_w * 0.08)),
                minLineLength=int(min_line_len),
                maxLineGap=max(10, int(work_w * 0.03)),
            )
            if hough_lines is not None:
                for seg in hough_lines.reshape(-1, 4):
                    x1, y1, x2, y2 = (float(v) for v in seg)
                    dx, dy = x2 - x1, y2 - y1
                    if dx < 0.0:
                        dx, dy = -dx, -dy
                    if math.hypot(dx, dy) < min_line_len or abs(dx) < 1e-6:
                        continue
                    ang = math.degrees(math.atan2(dy, dx))
                    if abs(ang) <= 26.0:
                        angles.append(ang)

        if len(angles) < 5:
            return None

        ang_arr = np.asarray(angles, dtype=np.float32)
        q25, med, q75 = (float(v) for v in np.percentile(ang_arr, [25, 50, 75]))
        iqr = q75 - q25
        if iqr > 3.5:
            return None
        if not (1.2 <= abs(med) <= 22.0):
            return None
        return round(med, 3)

    def _detect_skew_angle_opencv(self, rgb: Any) -> Optional[float]:
        """
        Dual-engine horizontal skew detector (<18ms):
        Fuses Method A (Radon horizontal projection variance peak, immune to cartoon illustrations)
        with Method B (morphological text-line strips + HoughLinesP, min angle 1.2 deg).
        """
        if cv2 is None or np is None or rgb is None:
            return None
        radon_res = self._detect_skew_angle_radon(rgb)
        morph_ang = self._detect_skew_angle_morph(rgb)

        if radon_res is not None:
            r_ang, r_gain = radon_res
            if morph_ang is not None and (r_ang * morph_ang > 0.0) and abs(r_ang - morph_ang) <= 3.5:
                return round(0.65 * r_ang + 0.35 * morph_ang, 2)
            return round(r_ang, 2)

        return round(morph_ang, 2) if morph_ang is not None else None

    def _detect_vertical_shear_opencv(self, rgb: Any) -> Optional[float]:
        """
        Detects residual vertical shear angle `sh_deg = atan2(dx, dy)` on a horizontally
        leveled page (`1.8 <= |sh_deg| <= 14.0 deg`) by combining:
        (1) Vertical `HoughLinesP` long borders/table dividers (`>= 4` lines, `IQR <= 2.5 deg`),
        (2) Vertical column-projection variance scan (`[-12, +12]` step `0.5 deg`, `gain >= 1.15`).
        """
        if cv2 is None or np is None or rgb is None:
            return None
        orig_h, orig_w = int(rgb.shape[0]), int(rgb.shape[1])
        if orig_w < 64 or orig_h < 64:
            return None

        scale = min(1.0, 360.0 / float(max(orig_w, orig_h)))
        ww = max(64, int(round(orig_w * scale)))
        wh = max(64, int(round(orig_h * scale)))
        small = (
            cv2.resize(rgb, (ww, wh), interpolation=cv2.INTER_AREA)
            if scale < 0.999
            else rgb
        )
        gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)

        # Cue 1: Vertical HoughLinesP segments on Canny edges (page borders, box vertical edges, dividers)
        blur = cv2.GaussianBlur(gray, (3, 3), 0)
        edges = cv2.Canny(blur, 35, 115)
        mx = max(2, int(ww * 0.015))
        my = max(2, int(wh * 0.015))
        edges[:my, :] = 0
        edges[-my:, :] = 0
        edges[:, :mx] = 0
        edges[:, -mx:] = 0

        min_v_len = max(34, int(round(wh * 0.095)))
        hough_sh: Optional[float] = None
        lines = cv2.HoughLinesP(
            edges,
            rho=1.0,
            theta=math.pi / 360.0,
            threshold=max(28, int(round(wh * 0.08))),
            minLineLength=min_v_len,
            maxLineGap=max(6, int(round(wh * 0.025))),
        )
        v_angles: List[float] = []
        if lines is not None:
            for seg in lines.reshape(-1, 4):
                x1, y1, x2, y2 = (float(v) for v in seg)
                if y2 < y1:
                    x1, y1, x2, y2 = x2, y2, x1, y1
                dx = x2 - x1
                dy = y2 - y1
                if dy < min_v_len * 0.85:
                    continue
                sh_ang = math.degrees(math.atan2(dx, dy))
                if abs(sh_ang) <= 16.0:
                    v_angles.append(sh_ang)

        if len(v_angles) >= 4:
            va = np.asarray(v_angles, dtype=np.float32)
            q25, med, q75 = (float(v) for v in np.percentile(va, [25, 50, 75]))
            if (q75 - q25) <= 2.5 and (1.8 <= abs(med) <= 14.0):
                hough_sh = round(med, 2)

        # Cue 2: Vertical column-projection variance scan across shear angles [-14, +14] step 0.5 deg.
        # Keep strictly near-vertical gradient energy (`|SobelX| >= 1.25 * |SobelY|`) and project
        # onto an expanded canvas so page left/right borders & book edges are preserved with zero clipping!
        proj_sh: Optional[float] = None
        sobel_x = np.abs(cv2.Sobel(blur, cv2.CV_32F, 1, 0, ksize=3))
        sobel_y = np.abs(cv2.Sobel(blur, cv2.CV_32F, 0, 1, ksize=3))
        s_thr = max(22.0, float(np.percentile(sobel_x, 87)))
        v_edge_bin = ((sobel_x >= s_thr) & (sobel_x >= sobel_y * 1.25)).astype(np.uint8) * 255
        v_edge_bin[:my, :] = 0
        v_edge_bin[-my:, :] = 0
        v_edge_bin[:, :mx] = 0
        v_edge_bin[:, -mx:] = 0

        if int(np.count_nonzero(v_edge_bin)) >= 100:
            cy = wh * 0.5
            max_pad_x = int(math.ceil(math.tan(math.radians(14.5)) * wh * 0.5)) + 2
            canvas_w = ww + 2 * max_pad_x

            def _col_var(sh_deg: float) -> float:
                s_val = math.tan(math.radians(sh_deg))
                M = np.array(
                    [[1.0, -s_val, s_val * cy + float(max_pad_x)], [0.0, 1.0, 0.0]],
                    dtype=np.float32,
                )
                warped = cv2.warpAffine(
                    v_edge_bin, M, (canvas_w, wh), flags=cv2.INTER_NEAREST, borderValue=0
                )
                col_sums = warped.sum(axis=0, dtype=np.float32)
                return float(np.var(col_sums))

            zero_cv = _col_var(0.0)
            if zero_cv > 1e-3:
                best_sh = 0.0
                best_cv = zero_cv
                for si in range(-28, 29):
                    ang = si * 0.5
                    cv_val = _col_var(ang)
                    if cv_val > best_cv:
                        best_cv = cv_val
                        best_sh = ang
                gain_v = best_cv / zero_cv
                min_gain = 1.15 if hough_sh is not None else 1.22
                if (1.8 <= abs(best_sh) <= 14.0) and gain_v >= min_gain:
                    proj_sh = round(best_sh, 2)

        if hough_sh is not None and proj_sh is not None:
            if (hough_sh * proj_sh > 0.0) and abs(hough_sh - proj_sh) <= 3.5:
                return round(0.65 * hough_sh + 0.35 * proj_sh, 2)
            return hough_sh
        if hough_sh is not None:
            return hough_sh
        return proj_sh

    def deskew_and_deshear_rgb(
        self,
        rgb: Any,
        *,
        forced_h_angle: Optional[float] = None,
        allow_deshear: bool = True,
        min_h_angle: float = 1.2,
        max_h_angle: float = 22.0,
    ) -> Tuple[Any, Dict[str, Any]]:
        """
        Unified two-axis page straightener:
        1. Horizontal deskew (uses `forced_h_angle` e.g. from RapidOCR text polygons when
           provided, else dual-engine `_detect_skew_angle_opencv`).
        2. Vertical de-shear (`_detect_vertical_shear_opencv` + `_deshear_vertical_rgb`)
           on the horizontally leveled image, straightening slanted vertical edges back to 90 deg
           while keeping horizontal lines strictly at 0 deg.
        Returns `(straightened_rgb, {"applied": bool, "h_angle_deg": float, "v_shear_deg": float})`.
        """
        if cv2 is None or np is None or rgb is None:
            return rgb, {"applied": False, "h_angle_deg": 0.0, "v_shear_deg": 0.0}
        if not hasattr(rgb, "shape") or len(rgb.shape) < 2 or int(rgb.shape[0]) < 64 or int(rgb.shape[1]) < 64:
            return rgb, {"applied": False, "h_angle_deg": 0.0, "v_shear_deg": 0.0}

        cur_rgb = rgb
        applied_h = 0.0
        applied_v = 0.0
        did_any = False

        # Step 1: Horizontal rotation leveling
        h_angle: Optional[float] = None
        if forced_h_angle is not None and math.isfinite(float(forced_h_angle)):
            if min_h_angle <= abs(float(forced_h_angle)) <= max_h_angle:
                h_angle = round(float(forced_h_angle), 2)
        else:
            det_h = self._detect_skew_angle_opencv(cur_rgb)
            if det_h is not None and min_h_angle <= abs(det_h) <= max_h_angle:
                h_angle = det_h

        if h_angle is not None:
            rot = _deskew_rotate_rgb(cur_rgb, h_angle)
            if rot is not None:
                cur_rgb = rot
                applied_h = h_angle
                did_any = True

        # Step 2: Vertical shear straightening (strictly preserves 0 deg horizontals)
        if allow_deshear:
            v_shear = self._detect_vertical_shear_opencv(cur_rgb)
            if v_shear is not None and 1.8 <= abs(v_shear) <= 14.0:
                desh = _deshear_vertical_rgb(cur_rgb, v_shear)
                if desh is not None:
                    cur_rgb = desh
                    applied_v = v_shear
                    did_any = True

        return cur_rgb, {
            "applied": did_any,
            "h_angle_deg": round(applied_h, 2),
            "v_shear_deg": round(applied_v, 2),
        }

    def _detect_vertical_edge_angle(self, rgb: Any) -> Optional[float]:
        """
        Detects dominant vertical book/page/table edge tilt `v_deg = degrees(atan2(dx, dy))`
        (`dy > 0`, top-to-bottom) using Canny + `HoughLinesP` (`dy >= 0.09 * H`, excluding pure
        `0.0 deg` image-frame borders via `0.6 <= |ang| <= 16.0 deg`).
        Returns median angle in degrees iff `>= 3` long vertical segments agree within `IQR <= 3.8 deg`.
        """
        if cv2 is None or np is None or rgb is None:
            return None
        if not hasattr(rgb, "shape") or len(rgb.shape) < 2:
            return None
        orig_h, orig_w = int(rgb.shape[0]), int(rgb.shape[1])
        if orig_w < 64 or orig_h < 64:
            return None

        scale = min(1.0, 480.0 / float(max(orig_w, orig_h)))
        ww = max(64, int(round(orig_w * scale)))
        wh = max(64, int(round(orig_h * scale)))
        small = (
            cv2.resize(rgb, (ww, wh), interpolation=cv2.INTER_AREA)
            if (ww != orig_w or wh != orig_h)
            else rgb
        )
        wh, ww = int(small.shape[0]), int(small.shape[1])
        gray = cv2.cvtColor(small, cv2.COLOR_RGB2GRAY)
        blur = cv2.GaussianBlur(gray, (3, 3), 0)
        edges = cv2.Canny(blur, 35, 115)
        mx = max(2, int(ww * 0.015))
        my = max(2, int(wh * 0.015))
        edges[:my, :] = 0
        edges[-my:, :] = 0
        edges[:, :mx] = 0
        edges[:, -mx:] = 0

        min_v_len = max(32, int(round(wh * 0.09)))
        lines = cv2.HoughLinesP(
            edges,
            rho=1.0,
            theta=math.pi / 360.0,
            threshold=max(26, int(round(wh * 0.075))),
            minLineLength=min_v_len,
            maxLineGap=max(6, int(round(wh * 0.025))),
        )
        v_angles: List[float] = []
        if lines is not None:
            for seg in lines.reshape(-1, 4):
                x1, y1, x2, y2 = (float(v) for v in seg)
                if y2 < y1:
                    x1, y1, x2, y2 = x2, y2, x1, y1
                dx = x2 - x1
                dy = y2 - y1
                if dy < min_v_len:
                    continue
                ang = math.degrees(math.atan2(dx, dy))
                if 0.6 <= abs(ang) <= 16.0:
                    v_angles.append(ang)

        if len(v_angles) < 3:
            return None
        va = np.asarray(v_angles, dtype=np.float32)
        q25, med, q75 = (float(v) for v in np.percentile(va, [25, 50, 75]))
        if (q75 - q25) > 3.8:
            return None
        return round(med, 2)

    def rectify_perspective_from_slopes(
        self,
        rgb: Any,
        top_deg: float,
        bot_deg: float,
        vertical_deg: Optional[float] = None,
    ) -> Tuple[Optional[Any], Dict[str, Any]]:
        """
        Single-pass 4-line Keystone Homography rectifier (`<10ms` CPU):
        Simultaneously levels a 3D perspective horizontal fan (`top_deg` at `y=0` -> `bot_deg` at `y=H`)
        AND slanted vertical page/table edges (`vertical_deg`, auto-detected via Hough when `None` or
        falling back to orthogonal `-mid_deg` for pure rigid rotation) via one `cv2.warpPerspective`
        pass with automatic bounding-box translation & bright paper fill (zero double-blur, zero clip).
        """
        no_op_info: Dict[str, Any] = {
            "applied": False,
            "h_angle_deg": 0.0,
            "v_shear_deg": 0.0,
            "keystone": False,
        }
        if cv2 is None or np is None or rgb is None:
            return None, no_op_info
        if not hasattr(rgb, "shape") or len(rgb.shape) < 2:
            return None, no_op_info
        h, w = int(rgb.shape[0]), int(rgb.shape[1])
        if w < 64 or h < 64:
            return None, no_op_info

        try:
            top_f = float(top_deg)
            bot_f = float(bot_deg)
        except (TypeError, ValueError):
            return None, no_op_info
        if not (math.isfinite(top_f) and math.isfinite(bot_f)):
            return None, no_op_info
        if abs(top_f) > 22.0 or abs(bot_f) > 22.0 or abs(bot_f - top_f) > 14.0:
            return None, no_op_info

        mid_deg = 0.5 * (top_f + bot_f)
        sh_top = math.tan(math.radians(top_f))
        sh_bot = math.tan(math.radians(bot_f))

        det_v: Optional[float] = None
        if vertical_deg is not None:
            try:
                vf = float(vertical_deg)
                if math.isfinite(vf) and abs(vf) <= 18.0:
                    det_v = vf
            except (TypeError, ValueError):
                det_v = None
        else:
            det_v = self._detect_vertical_edge_angle(rgb)

        if det_v is not None:
            v_deg_eff = det_v
            sv_med = math.tan(math.radians(v_deg_eff))
        else:
            # Orthogonal pure-rotation fallback (`sv = -tan(mid_deg)` keeps 90 deg aspect undistorted)
            v_deg_eff = -mid_deg
            sv_med = -math.tan(math.radians(mid_deg))

        wf = float(w)
        hf = float(h)
        L_top = (-sh_top, 1.0, -sh_top * wf * 0.5)
        L_bot = (-sh_bot, 1.0, hf - sh_bot * wf * 0.5)
        L_left = (1.0, -sv_med, -sv_med * hf * 0.5)
        L_right = (1.0, -sv_med, wf - sv_med * hf * 0.5)

        def _intersect(
            l1: Tuple[float, float, float], l2: Tuple[float, float, float]
        ) -> Optional[Tuple[float, float]]:
            a1, b1, c1 = l1
            a2, b2, c2 = l2
            det = a1 * b2 - a2 * b1
            if not math.isfinite(det) or abs(det) < 1e-6:
                return None
            ix = (c1 * b2 - c2 * b1) / det
            iy = (a1 * c2 - a2 * c1) / det
            if not (math.isfinite(ix) and math.isfinite(iy)):
                return None
            return ix, iy

        tl = _intersect(L_top, L_left)
        tr = _intersect(L_top, L_right)
        br = _intersect(L_bot, L_right)
        bl = _intersect(L_bot, L_left)
        if tl is None or tr is None or br is None or bl is None:
            return None, no_op_info

        src_q = np.array([tl, tr, br, bl], dtype=np.float32)
        dst_q = np.array([[0.0, 0.0], [wf, 0.0], [wf, hf], [0.0, hf]], dtype=np.float32)
        M = cv2.getPerspectiveTransform(src_q, dst_q)
        if M is None or not np.all(np.isfinite(M)):
            return None, no_op_info

        frame_corners = np.array(
            [[[0.0, 0.0]], [[wf, 0.0]], [[wf, hf]], [[0.0, hf]]], dtype=np.float32
        )
        proj = cv2.perspectiveTransform(frame_corners, M)
        if proj is None or not np.all(np.isfinite(proj)):
            return None, no_op_info
        pts_p = proj.reshape(-1, 2)
        min_x = float(np.min(pts_p[:, 0]))
        max_x = float(np.max(pts_p[:, 0]))
        min_y = float(np.min(pts_p[:, 1]))
        max_y = float(np.max(pts_p[:, 1]))

        out_w = int(math.ceil(max_x - min_x))
        out_h = int(math.ceil(max_y - min_y))
        if (
            out_w < 64
            or out_h < 64
            or out_w > int(math.ceil(wf * 1.45))
            or out_h > int(math.ceil(hf * 1.45))
        ):
            return None, no_op_info

        T = np.array([[1.0, 0.0, -min_x], [0.0, 1.0, -min_y], [0.0, 0.0, 1.0]], dtype=np.float64)
        M_adj = T @ M.astype(np.float64)

        border_samples = np.concatenate(
            [rgb[0, :, :], rgb[-1, :, :], rgb[:, 0, :], rgb[:, -1, :]], axis=0
        )
        fill_rgb = tuple(
            int(max(242, min(255, round(float(np.percentile(border_samples[:, c], 88))))))
            for c in range(3)
        )
        warped = cv2.warpPerspective(
            rgb,
            M_adj,
            (out_w, out_h),
            flags=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=fill_rgb,
        )
        if warped is None or warped.size == 0:
            return None, no_op_info

        v_shear_excess = round(v_deg_eff - (-mid_deg), 2)
        return warped, {
            "applied": True,
            "h_angle_deg": round(mid_deg, 2),
            "top_deg": round(top_f, 2),
            "bot_deg": round(bot_f, 2),
            "v_edge_deg": round(v_deg_eff, 2),
            "v_shear_deg": v_shear_excess,
            "keystone": True,
        }

    def straighten_image_with_angle(
        self,
        image_raw: Union[str, bytes, Any],
        *,
        forced_h_angle: Optional[float] = None,
        top_deg: Optional[float] = None,
        bot_deg: Optional[float] = None,
        vertical_deg: Optional[float] = None,
        allow_deshear: bool = True,
        enhance_scan: bool = True,
        prev_rectification: Optional[Dict[str, Any]] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Closed-loop secondary straightener called after RapidOCR measures residual text tilt
        (`top_deg`/`bot_deg` 3D keystone fan OR scalar `forced_h_angle`) or vertical shear on the
        working page. When a horizontal perspective fan (`|bot_deg - top_deg| >= 1.2 deg`) OR
        significant non-orthogonal vertical slant (`|v_deg - (-mid_deg)| >= 1.8 deg`) is present,
        executes single-pass 4-line Keystone Homography (`rectify_perspective_from_slopes`) for
        0.00 deg / 90.00 deg ortho fidelity; otherwise falls back to `deskew_and_deshear_rgb`.
        """
        if cv2 is None or np is None:
            return None
        t0 = time.perf_counter()

        if isinstance(image_raw, np.ndarray) and image_raw.ndim == 3 and image_raw.shape[2] == 3:
            rgb = image_raw
        else:
            img_bytes = _decode_image_bytes(image_raw)
            if not img_bytes:
                return None
            rgb = _load_rgb_image(img_bytes)
            if rgb is None:
                return None

        out_rgb: Optional[Any] = None
        info: Dict[str, Any] = {"applied": False, "h_angle_deg": 0.0, "v_shear_deg": 0.0}
        used_keystone = False

        if top_deg is not None and bot_deg is not None:
            t_f = float(top_deg)
            b_f = float(bot_deg)
            mid_f = 0.5 * (t_f + b_f)
            fan_diff = abs(b_f - t_f)
            det_v = (
                float(vertical_deg)
                if (vertical_deg is not None and math.isfinite(float(vertical_deg)))
                else self._detect_vertical_edge_angle(rgb)
            )
            has_sig_v = (det_v is not None) and (abs(det_v - (-mid_f)) >= 1.8)
            if fan_diff >= 1.2 or has_sig_v:
                k_rgb, k_info = self.rectify_perspective_from_slopes(
                    rgb, t_f, b_f, vertical_deg=det_v
                )
                if k_rgb is not None and k_info.get("applied"):
                    out_rgb = k_rgb
                    info = k_info
                    used_keystone = True
            if out_rgb is None and forced_h_angle is None:
                forced_h_angle = mid_f

        if out_rgb is None:
            out_rgb, info = self.deskew_and_deshear_rgb(
                rgb,
                forced_h_angle=forced_h_angle,
                allow_deshear=allow_deshear,
            )

        if not info.get("applied") or out_rgb is None:
            return None

        prev_enhanced = bool(prev_rectification and prev_rectification.get("enhanced"))
        prev_flattened = bool(prev_rectification and prev_rectification.get("flattened"))
        did_enhance = False
        if enhance_scan and not prev_enhanced:
            out_rgb, did_enhance = enhance_document_scan(out_rgb, respect_clean_gate=True)

        b64_960, out_w, out_h = _encode_rgb_to_jpeg_data_url(out_rgb, max_dim=960, quality=86)
        b64_640, _, _ = _encode_rgb_to_jpeg_data_url(out_rgb, max_dim=640, quality=78)
        if not b64_960:
            return None

        prev_applied = bool(prev_rectification and prev_rectification.get("applied"))
        prev_method = str(prev_rectification.get("method") or "none") if prev_rectification else "none"
        if used_keystone:
            tag = "ocr_deskew+keystone"
        else:
            tag = "ocr_deskew" if (forced_h_angle is not None or top_deg is not None) else "deshear"
            if info.get("v_shear_deg") and tag == "ocr_deskew":
                tag = "ocr_deskew+deshear"
        method_name = (
            f"{prev_method}+{tag}" if (prev_applied and prev_method and prev_method != "none") else tag
        )
        prev_skew = float(prev_rectification.get("skew_angle_deg") or 0.0) if prev_applied else 0.0
        prev_area = float(prev_rectification.get("crop_area_ratio") or 1.0) if prev_applied else 1.0
        prev_ms = float(prev_rectification.get("latency_ms") or 0.0) if prev_rectification else 0.0
        dt_ms = (time.perf_counter() - t0) * 1000.0

        return {
            "applied": True,
            "enhanced": bool(prev_enhanced or did_enhance),
            "keystone": used_keystone,
            "h_angle_deg": info["h_angle_deg"],
            "v_shear_deg": info["v_shear_deg"],
            "rectified_image_base64": b64_960,
            "rectified_detect_base64": b64_640 or b64_960,
            "rectification": {
                "applied": True,
                "enhanced": bool(prev_enhanced or did_enhance),
                "flattened": prev_flattened,
                "method": method_name,
                "quad": prev_rectification.get("quad") if isinstance(prev_rectification, dict) else None,
                "skew_angle_deg": round(prev_skew + float(info["h_angle_deg"]), 2),
                "v_shear_deg": round(float(info["v_shear_deg"]), 2),
                "crop_area_ratio": round(prev_area, 4),
                "output_width": out_w,
                "output_height": out_h,
                "latency_ms": round(prev_ms + dt_ms, 2),
            },
        }

    def _detect_inner_white_page_quad(self, rgb: Any) -> Optional[Dict[str, Any]]:
        """
        Stage 0B (<12ms CPU): Detects a bright neutral white textbook/worksheet page nested inside
        a laptop screen (WPS/PDF reader with gray canvas, top toolbar, macOS Dock) or wide desk photo.
        Skipped immediately if the frame is already a clean borderless white page.
        """
        if cv2 is None or np is None or rgb is None:
            return None

        orig_h, orig_w = int(rgb.shape[0]), int(rgb.shape[1])
        if orig_w < 80 or orig_h < 80:
            return None

        work_scale = min(1.0, 420.0 / float(max(orig_w, orig_h)))
        work_w = max(64, int(round(orig_w * work_scale)))
        work_h = max(64, int(round(orig_h * work_scale)))
        work_rgb = (
            cv2.resize(rgb, (work_w, work_h), interpolation=cv2.INTER_AREA)
            if work_scale < 0.999
            else rgb
        )
        work_bgr = cv2.cvtColor(work_rgb, cv2.COLOR_RGB2BGR)
        lab = cv2.cvtColor(work_bgr, cv2.COLOR_BGR2LAB)
        L_chan = lab[:, :, 0]
        A_chan = lab[:, :, 1].astype(np.int16) - 128
        B_chan = lab[:, :, 2].astype(np.int16) - 128
        chroma = np.sqrt((A_chan * A_chan + B_chan * B_chan).astype(np.float32))
        L_blur = cv2.GaussianBlur(L_chan, (5, 5), 0)

        # Skip Stage 0B if the frame is ALREADY a full-frame clean white page (>=3 clean white edges)
        sh = max(3, int(round(work_h * 0.03)))
        sw = max(3, int(round(work_w * 0.03)))
        clean_white_edges = sum(
            1
            for strip in (L_chan[:sh, :], L_chan[-sh:, :], L_chan[:, :sw], L_chan[:, -sw:])
            if float(np.mean(strip)) >= 228.0 and float(np.std(strip)) <= 22.0
        )
        if clean_white_edges >= 3 and float(np.median(L_chan)) >= 220.0:
            return None

        work_area = float(work_w * work_h)
        inv_sx = float(orig_w) / float(work_w)
        inv_sy = float(orig_h) / float(work_h)

        k_open_sq = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))
        k_open_vbridge = cv2.getStructuringElement(cv2.MORPH_RECT, (3, 9))
        k_close_fill = cv2.getStructuringElement(cv2.MORPH_RECT, (15, 15))
        k_ring_outer = cv2.getStructuringElement(cv2.MORPH_RECT, (23, 23))
        k_ring_inner = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5))

        seen_keys = set()
        best_score = -1.0
        best_geom: Optional[Dict[str, Any]] = None

        # Multi-tier high-luminance low-chroma paper masks (`p in 55, 65, 75`)
        # Opening breaks thin vertical bridges to top toolbars; closing absorbs colored illustrations inside page
        p_vals = [float(v) for v in np.percentile(L_blur, [55, 65, 75])]
        thresholds: List[int] = []
        for pv in p_vals:
            t_val = int(min(242, max(185, round(pv))))
            if t_val not in thresholds:
                thresholds.append(t_val)
        # Also test a slightly higher separation threshold when screen gray canvas is bright (~205-225)
        hi_sep = int(min(244, max(195, round(float(np.percentile(L_blur, 82))))))
        if hi_sep not in thresholds:
            thresholds.append(hi_sep)

        for thr_L in thresholds:
            raw_mask = ((L_blur >= thr_L) & (chroma <= 24.0)).astype(np.uint8) * 255
            # Close interior text/illustration holes, then open to sever thin toolbar bridges
            closed = cv2.morphologyEx(raw_mask, cv2.MORPH_CLOSE, k_close_fill)
            cleaned = cv2.morphologyEx(closed, cv2.MORPH_OPEN, k_open_sq)
            bridged_cut = cv2.morphologyEx(cleaned, cv2.MORPH_OPEN, k_open_vbridge)

            for mask_variant in (cleaned, bridged_cut):
                contours, _ = cv2.findContours(mask_variant, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
                if not contours:
                    continue
                for cnt in sorted(contours, key=cv2.contourArea, reverse=True)[:6]:
                    cnt_area = float(cv2.contourArea(cnt))
                    if cnt_area < 0.08 * work_area or cnt_area > 0.80 * work_area:
                        continue

                    hull = cv2.convexHull(cnt)
                    hull_area = max(1.0, float(cv2.contourArea(hull)))
                    solidity = cnt_area / hull_area

                    cand_quads_work: List[Any] = []
                    for poly_src in (cnt, hull):
                        peri = float(cv2.arcLength(poly_src, True))
                        if peri < 1e-3:
                            continue
                        for eps in (0.015, 0.02, 0.03, 0.04):
                            approx = cv2.approxPolyDP(poly_src, eps * peri, True)
                            if len(approx) == 4:
                                cand_quads_work.append(approx.reshape(4, 2).astype(np.float32))

                    # High-rectangularity minAreaRect candidate (`solidity >= 0.84` & `rect_fill >= 0.80`)
                    if solidity >= 0.84:
                        mrect = cv2.minAreaRect(cnt)
                        rw, rh = float(mrect[1][0]), float(mrect[1][1])
                        rect_area = rw * rh
                        if rect_area > 1.0 and (cnt_area / rect_area) >= 0.80:
                            cand_quads_work.append(cv2.boxPoints(mrect).astype(np.float32))

                    for pts_work in cand_quads_work:
                        q_area_w = abs(_signed_polygon_area(pts_work))
                        if q_area_w < 1e-3:
                            continue
                        fill_ratio = cnt_area / q_area_w
                        if fill_ratio < 0.76 or fill_ratio > 1.18:
                            continue

                        q_key = tuple(int(round(v / 3.0)) for v in pts_work.reshape(-1))
                        if q_key in seen_keys:
                            continue
                        seen_keys.add(q_key)

                        pts_orig = pts_work.copy()
                        pts_orig[:, 0] *= inv_sx
                        pts_orig[:, 1] *= inv_sy

                        geom = _validate_quad_geometry(
                            pts_orig,
                            orig_w,
                            orig_h,
                            min_area_ratio=0.10,
                            max_area_ratio=0.78,
                            min_edge_ratio=0.16,
                            min_aspect=0.45,
                            max_aspect=1.50,
                        )
                        if geom is None:
                            continue

                        # Build interior & surrounding 8..18px ring masks in work space
                        ordered_w = geom["quad"].copy()
                        ordered_w[:, 0] /= inv_sx
                        ordered_w[:, 1] /= inv_sy
                        poly_mask = np.zeros((work_h, work_w), dtype=np.uint8)
                        cv2.fillConvexPoly(poly_mask, np.round(ordered_w).astype(np.int32), 255)

                        interior_L = L_chan[poly_mask == 255]
                        if interior_L.size < 120:
                            continue
                        interior_median = float(np.median(interior_L))
                        if interior_median < 185.0:
                            continue

                        # Content-ink gate: reject blank ceiling/white wall (require >= 1.8% printed ink L < 165)
                        ink_ratio = float(np.mean(interior_L < 165))
                        if ink_ratio < 0.018:
                            continue

                        # Contrast gate against 8..18px outer ring OR >= 3 edges having dark/gray exterior border
                        outer_dil = cv2.dilate(poly_mask, k_ring_outer)
                        inner_dil = cv2.dilate(poly_mask, k_ring_inner)
                        ring_mask = (outer_dil == 255) & (inner_dil == 0)
                        ring_L = L_chan[ring_mask]
                        ring_median = float(np.median(ring_L)) if ring_L.size >= 32 else interior_median
                        ring_contrast = interior_median - ring_median

                        # Per-edge local exterior contrast check across all 4 sides
                        contrast_edges = 0
                        centroid_w = np.mean(ordered_w, axis=0)
                        for e_i in range(4):
                            p_a = ordered_w[e_i]
                            p_b = ordered_w[(e_i + 1) % 4]
                            e_vec = p_b - p_a
                            e_len = float(np.linalg.norm(e_vec))
                            if e_len < 12.0:
                                continue
                            # Outward unit normal pointing away from centroid
                            normal = np.array([-e_vec[1] / e_len, e_vec[0] / e_len], dtype=np.float32)
                            mid = 0.5 * (p_a + p_b)
                            if float(np.dot(normal, mid - centroid_w)) < 0.0:
                                normal = -normal
                            out_samples: List[float] = []
                            in_samples: List[float] = []
                            for frac in (0.2, 0.35, 0.5, 0.65, 0.8):
                                base_pt = p_a + e_vec * frac
                                for off in (8.0, 13.0):
                                    ox = int(round(float(base_pt[0] + normal[0] * off)))
                                    oy = int(round(float(base_pt[1] + normal[1] * off)))
                                    if 0 <= ox < work_w and 0 <= oy < work_h:
                                        out_samples.append(float(L_chan[oy, ox]))
                                for off in (6.0, 10.0):
                                    ix = int(round(float(base_pt[0] - normal[0] * off)))
                                    iy = int(round(float(base_pt[1] - normal[1] * off)))
                                    if 0 <= ix < work_w and 0 <= iy < work_h:
                                        in_samples.append(float(L_chan[iy, ix]))
                            if out_samples and in_samples:
                                if (float(np.median(in_samples)) - float(np.median(out_samples))) >= 10.0:
                                    contrast_edges += 1

                        if ring_contrast < 10.0 and contrast_edges < 3:
                            continue

                        # Protect against cropping inside an already-clean white page
                        if _quad_clips_borderless_white_page(rgb, geom["quad"], geom["area_ratio"]):
                            continue

                        angle_dev = sum(abs(a - 90.0) for a in geom["angles_deg"]) / 4.0
                        angle_score = max(0.0, 1.0 - angle_dev / 40.0)
                        contrast_score = min(1.0, max(ring_contrast / 50.0, contrast_edges / 4.0))
                        ink_score = min(1.0, ink_ratio / 0.10)
                        fill_score = max(0.0, 1.0 - abs(1.0 - fill_ratio) * 2.0)
                        area_pref = min(1.0, geom["area_ratio"] / 0.45)

                        score = (
                            0.32 * contrast_score
                            + 0.24 * ink_score
                            + 0.20 * angle_score
                            + 0.14 * fill_score
                            + 0.10 * area_pref
                        )
                        if score > best_score:
                            best_score = score
                            best_geom = geom

        if best_geom is None or best_score < 0.48:
            return None
        return best_geom

    def rectify_image(
        self,
        image_base64_or_bytes: Union[bytes, str],
        *,
        client_rectified: bool = False,
        enhance_scan: bool = True,
        flatten_curved: bool = True,
        uvdoc_flattener: Optional[Any] = None,
    ) -> Dict[str, Any]:
        """
        Runs Stage 0 automatic document cropping, curved-page flattening (`UVDoc_grid.onnx`),
        perspective/skew rectification, and color-preserving snow-white scan enhancement:
        - When `client_rectified=True` (frontend `PageCornerAdjuster` already warped the 4 corners):
          skips Stage 0A/0B outer cropping, runs `UVDocFlattener.flatten_page_rgb` (when available),
          light residual deskew/de-shear, and `engine.c`-faithful `enhance_page_rgb`
          (`method="client_quad+uvdoc+enhance"` / `"client_quad+enhance"`).
        - When `client_rectified=False`:
          Stage 0A (`DocAligner` E2 ONNX -> OpenCV multi-cue; NO double inner-crop on `docaligner_onnx`)
          -> Fallback B (`opencv_deskew`) -> optional flat-photo `scan_enhance`.
        Always returns a structured result dict and never raises on missing models/deps.
        """
        t0 = time.perf_counter()

        def _no_op(
            *,
            quad_norm: Optional[List[List[float]]] = None,
            skew_deg: float = 0.0,
            v_shear_deg: float = 0.0,
            area_ratio: float = 1.0,
            out_w: Optional[int] = None,
            out_h: Optional[int] = None,
        ) -> Dict[str, Any]:
            return {
                "applied": False,
                "enhanced": False,
                "flattened": False,
                "method": "none",
                "quad": quad_norm,
                "skew_angle_deg": round(float(skew_deg), 2),
                "v_shear_deg": round(float(v_shear_deg), 2),
                "crop_area_ratio": round(float(area_ratio), 4),
                "output_width": out_w,
                "output_height": out_h,
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                "rectified_image_base64": None,
                "rectified_detect_base64": None,
            }

        def _maybe_enhance(img_rgb: Any, *, use_engine_c: bool = False) -> Tuple[Any, bool]:
            if not enhance_scan:
                return img_rgb, False
            if use_engine_c and callable(enhance_page_rgb):
                return enhance_page_rgb(img_rgb, gray=False, respect_clean_gate=True)
            return enhance_document_scan(img_rgb, respect_clean_gate=True)

        if cv2 is None or np is None:
            return _no_op()

        img_bytes = _decode_image_bytes(image_base64_or_bytes)
        if not img_bytes:
            return _no_op()

        rgb = _load_rgb_image(img_bytes)
        if rgb is None:
            return _no_op()

        orig_h, orig_w = int(rgb.shape[0]), int(rgb.shape[1])
        if orig_w < 64 or orig_h < 64:
            return _no_op(out_w=orig_w, out_h=orig_h)

        # Fast path when frontend PageCornerAdjuster / live camera already perspective-warped the quad:
        # NEVER double-crop via Stage 0A/0B; run UVDoc curved-page flattening -> residual deskew -> engine.c enhance!
        if client_rectified:
            work_img = rgb
            method_parts = ["client_quad"]
            did_uvdoc = False
            flattener = uvdoc_flattener if uvdoc_flattener is not None else self.uvdoc_flattener
            if flatten_curved and flattener is not None:
                try:
                    flat_img, flat_info = flattener.flatten_page_rgb(work_img)
                    if isinstance(flat_info, dict) and flat_info.get("applied") and flat_img is not None:
                        work_img = flat_img
                        did_uvdoc = True
                        method_parts.append("uvdoc")
                except Exception:
                    pass

            applied_skew = 0.0
            applied_shear = 0.0
            did_deskew = False
            # When UVDoc curved-page flattening already ran, follow `Processing.swift` directly
            # (`perspective -> UVDoc flatten -> enhance_page`) without re-rotating stylized artwork!
            if not did_uvdoc:
                work_img, dd_info = self.deskew_and_deshear_rgb(
                    work_img,
                    allow_deshear=True,
                    min_h_angle=1.2,
                    max_h_angle=18.0,
                )
                applied_skew = float(dd_info["h_angle_deg"])
                applied_shear = float(dd_info["v_shear_deg"])
                did_deskew = bool(dd_info["applied"])
                if abs(applied_skew) > 0.0:
                    method_parts.append("deskew")
                if abs(applied_shear) > 0.0:
                    method_parts.append("deshear")

            work_img, did_enhance = _maybe_enhance(work_img, use_engine_c=True)
            if did_enhance:
                method_parts.append("enhance")

            if did_uvdoc or did_deskew or did_enhance:
                b64_960, out_w, out_h = _encode_rgb_to_jpeg_data_url(work_img, max_dim=960, quality=86)
                b64_640, _, _ = _encode_rgb_to_jpeg_data_url(work_img, max_dim=640, quality=78)
                if b64_960:
                    return {
                        "applied": True,
                        "enhanced": did_enhance,
                        "flattened": did_uvdoc,
                        "method": "+".join(method_parts),
                        "quad": None,
                        "skew_angle_deg": round(applied_skew, 2),
                        "v_shear_deg": round(applied_shear, 2),
                        "crop_area_ratio": 1.0,
                        "output_width": out_w,
                        "output_height": out_h,
                        "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                        "rectified_image_base64": b64_960,
                        "rectified_detect_base64": b64_640 or b64_960,
                    }
            return _no_op(out_w=orig_w, out_h=orig_h)

        # Stage 0A: Outer document/screen quadrilateral detection (DocAligner E2 ONNX -> OpenCV multi-cue)
        chosen_method: Optional[str] = None
        chosen_geom: Optional[Dict[str, Any]] = None

        doc_quad = self._detect_quad_docaligner(rgb)
        if doc_quad is not None:
            geom = _validate_quad_geometry(doc_quad, orig_w, orig_h)
            if geom is not None and not _quad_clips_borderless_white_page(
                rgb, geom["quad"], geom["area_ratio"]
            ):
                chosen_geom = geom
                chosen_method = "docaligner_onnx"

        if chosen_geom is None:
            cv_geom = self._detect_quad_opencv(rgb)
            if cv_geom is not None and not _quad_clips_borderless_white_page(
                rgb, cv_geom["quad"], cv_geom["area_ratio"]
            ):
                chosen_geom = cv_geom
                chosen_method = "opencv_quad"

        if chosen_geom is not None and chosen_method is not None and chosen_geom["needs_rectify"]:
            quad_norm = _normalize_quad_01(chosen_geom["quad"], orig_w, orig_h)
            warped = _warp_perspective_quad(rgb, chosen_geom["quad"], pad_ratio=0.015)
            if warped is not None:
                final_img = warped
                final_method = chosen_method
                final_area = float(chosen_geom["area_ratio"])
                final_skew = float(chosen_geom["skew_angle_deg"])
                final_v_shear = 0.0
                final_quad_norm = quad_norm

                # Stage 0B `+inner_page` ONLY for OpenCV fallback (e.g. wide laptop screen without ONNX).
                # NEVER double-crop on top of `docaligner_onnx` (eval showed it destroyed IMG_3795 0.98->0.56!).
                if chosen_method == "opencv_quad":
                    inner_geom = self._detect_inner_white_page_quad(warped)
                    if inner_geom is not None:
                        inner_warped = _warp_perspective_quad(warped, inner_geom["quad"], pad_ratio=0.015)
                        if inner_warped is not None:
                            final_img = inner_warped
                            final_method = f"{chosen_method}+inner_page"
                            final_area = float(chosen_geom["area_ratio"]) * float(inner_geom["area_ratio"])
                            final_skew = float(chosen_geom["skew_angle_deg"]) + float(inner_geom["skew_angle_deg"])

                # Residual two-axis fine straightening after perspective warp (eliminates
                # remaining horizontal rotation + vertical parallelogram shear from imperfect quads)
                final_img, post_dd = self.deskew_and_deshear_rgb(
                    final_img,
                    allow_deshear=True,
                    min_h_angle=1.2,
                    max_h_angle=16.0,
                )
                if post_dd["applied"]:
                    final_skew += float(post_dd["h_angle_deg"])
                    final_v_shear = float(post_dd["v_shear_deg"])

                final_img, did_enhance = _maybe_enhance(final_img)
                b64_960, out_w, out_h = _encode_rgb_to_jpeg_data_url(final_img, max_dim=960, quality=86)
                b64_640, _, _ = _encode_rgb_to_jpeg_data_url(final_img, max_dim=640, quality=78)
                if b64_960:
                    return {
                        "applied": True,
                        "enhanced": did_enhance,
                        "method": final_method,
                        "quad": final_quad_norm,
                        "skew_angle_deg": round(final_skew, 2),
                        "v_shear_deg": round(final_v_shear, 2),
                        "crop_area_ratio": round(final_area, 4),
                        "output_width": out_w,
                        "output_height": out_h,
                        "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                        "rectified_image_base64": b64_960,
                        "rectified_detect_base64": b64_640 or b64_960,
                    }

        # Stage 0B standalone: when Stage 0A skipped (e.g. wide ceiling+screen shot where outer quad
        # was absent or trimmed <12%), try directly isolating the nested white textbook page!
        inner_standalone = self._detect_inner_white_page_quad(rgb)
        if inner_standalone is not None:
            inner_warped = _warp_perspective_quad(rgb, inner_standalone["quad"], pad_ratio=0.015)
            if inner_warped is not None:
                inner_skew = float(inner_standalone["skew_angle_deg"])
                inner_v_shear = 0.0
                inner_warped, inner_dd = self.deskew_and_deshear_rgb(
                    inner_warped,
                    allow_deshear=True,
                    min_h_angle=1.2,
                    max_h_angle=16.0,
                )
                if inner_dd["applied"]:
                    inner_skew += float(inner_dd["h_angle_deg"])
                    inner_v_shear = float(inner_dd["v_shear_deg"])

                inner_warped, did_enhance = _maybe_enhance(inner_warped)
                b64_960, out_w, out_h = _encode_rgb_to_jpeg_data_url(inner_warped, max_dim=960, quality=86)
                b64_640, _, _ = _encode_rgb_to_jpeg_data_url(inner_warped, max_dim=640, quality=78)
                if b64_960:
                    return {
                        "applied": True,
                        "enhanced": did_enhance,
                        "method": "opencv_inner_page",
                        "quad": _normalize_quad_01(inner_standalone["quad"], orig_w, orig_h),
                        "skew_angle_deg": round(inner_skew, 2),
                        "v_shear_deg": round(inner_v_shear, 2),
                        "crop_area_ratio": round(float(inner_standalone["area_ratio"]), 4),
                        "output_width": out_w,
                        "output_height": out_h,
                        "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                        "rectified_image_base64": b64_960,
                        "rectified_detect_base64": b64_640 or b64_960,
                    }

        # Fallback Engine B: Dual-axis Radon+Morph horizontal deskew & vertical de-shear (for full-frame tilted pages)
        if chosen_geom is None or chosen_geom["needs_rectify"]:
            deskewed, fb_dd = self.deskew_and_deshear_rgb(
                rgb,
                allow_deshear=True,
                min_h_angle=1.2,
                max_h_angle=22.0,
            )
            if fb_dd["applied"]:
                deskewed, did_enhance = _maybe_enhance(deskewed)
                b64_960, out_w, out_h = _encode_rgb_to_jpeg_data_url(deskewed, max_dim=960, quality=86)
                b64_640, _, _ = _encode_rgb_to_jpeg_data_url(deskewed, max_dim=640, quality=78)
                if b64_960:
                    fb_method = (
                        "opencv_deskew"
                        if abs(float(fb_dd["h_angle_deg"])) > 0.0
                        else "opencv_deshear"
                    )
                    return {
                        "applied": True,
                        "enhanced": did_enhance,
                        "method": fb_method,
                        "quad": None,
                        "skew_angle_deg": round(float(fb_dd["h_angle_deg"]), 2),
                        "v_shear_deg": round(float(fb_dd["v_shear_deg"]), 2),
                        "crop_area_ratio": 1.0,
                        "output_width": out_w,
                        "output_height": out_h,
                        "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                        "rectified_image_base64": b64_960,
                        "rectified_detect_base64": b64_640 or b64_960,
                    }

        # Flat upright camera photo with dim/shadowed/color-cast paper: apply pure scan enhancement!
        # (Clean digital pure-white PDF screenshots fail `_needs_scan_enhancement` and stay no-op.)
        enh_img, did_enhance = _maybe_enhance(rgb)
        if did_enhance:
            b64_960, out_w, out_h = _encode_rgb_to_jpeg_data_url(enh_img, max_dim=960, quality=86)
            b64_640, _, _ = _encode_rgb_to_jpeg_data_url(enh_img, max_dim=640, quality=78)
            if b64_960:
                return {
                    "applied": True,
                    "enhanced": True,
                    "method": "scan_enhance",
                    "quad": (
                        _normalize_quad_01(chosen_geom["quad"], orig_w, orig_h)
                        if chosen_geom is not None
                        else None
                    ),
                    "skew_angle_deg": (
                        round(float(chosen_geom["skew_angle_deg"]), 2)
                        if chosen_geom is not None
                        else 0.0
                    ),
                    "v_shear_deg": 0.0,
                    "crop_area_ratio": (
                        round(float(chosen_geom["area_ratio"]), 4)
                        if chosen_geom is not None
                        else 1.0
                    ),
                    "output_width": out_w,
                    "output_height": out_h,
                    "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                    "rectified_image_base64": b64_960,
                    "rectified_detect_base64": b64_640 or b64_960,
                }

        if chosen_geom is not None and not chosen_geom["needs_rectify"]:
            return _no_op(
                quad_norm=_normalize_quad_01(chosen_geom["quad"], orig_w, orig_h),
                skew_deg=chosen_geom["skew_angle_deg"],
                area_ratio=chosen_geom["area_ratio"],
                out_w=orig_w,
                out_h=orig_h,
            )

        return _no_op(out_w=orig_w, out_h=orig_h)

    def crop_to_detected_problems(
        self,
        image_raw: Union[str, bytes, Any],
        problems: List[Dict[str, Any]],
        prev_rectification: Optional[Dict[str, Any]] = None,
        *,
        enhance_scan: bool = True,
        forced_trim_bounds: Optional[Dict[str, float]] = None,
    ) -> Optional[Dict[str, Any]]:
        """
        Stage 2.5 Smart Content-Cluster Cropping, WPS Toolbar Trimming & 1:1 BBox Remapping:
        Guaranteed safety net after Tier 1 / Tier 2 problem localization. Whenever the detected
        problem union occupies `< 62%` of the frame, OR any dead margin exceeds `20%`, OR
        `forced_trim_bounds` (`{"trim_top": ..., "trim_bottom": ...}`) detects residual WPS/PDF
        screen toolbars or bottom status bars, tightly crops around the problem cluster with
        breathing padding + paper-aware edge snap (strictly respecting `forced_trim_bounds`) and
        1:1 remaps every problem's `bbox` into `[0, 1]`.
        Returns `None` when the page is already full-frame with no toolbars to trim.
        """
        if cv2 is None or np is None or not problems:
            return None

        t0 = time.perf_counter()

        # 1. Extract valid normalized problem boxes and compute union bounding box
        valid_bboxes: List[Tuple[int, float, float, float, float]] = []
        for idx_p, prob in enumerate(problems):
            if not isinstance(prob, dict):
                continue
            bb = prob.get("bbox")
            if not isinstance(bb, (list, tuple)) or len(bb) != 4:
                continue
            try:
                x1, y1, x2, y2 = (float(v) for v in bb)
            except (TypeError, ValueError):
                continue
            if not all(math.isfinite(v) for v in (x1, y1, x2, y2)):
                continue
            x1 = max(0.0, min(1.0, x1))
            y1 = max(0.0, min(1.0, y1))
            x2 = max(0.0, min(1.0, x2))
            y2 = max(0.0, min(1.0, y2))
            if x2 <= x1 + 0.01 or y2 <= y1 + 0.01:
                continue
            valid_bboxes.append((idx_p, x1, y1, x2, y2))

        if not valid_bboxes:
            return None

        ux1 = min(t[1] for t in valid_bboxes)
        uy1 = min(t[2] for t in valid_bboxes)
        ux2 = max(t[3] for t in valid_bboxes)
        uy2 = max(t[4] for t in valid_bboxes)
        uw = ux2 - ux1
        uh = uy2 - uy1
        union_area = uw * uh

        left_margin = ux1
        top_margin = uy1
        right_margin = 1.0 - ux2
        bottom_margin = 1.0 - uy2
        max_dead_margin = max(left_margin, top_margin, right_margin, bottom_margin)

        # Parse optional screen toolbar / status bar forced trim bounds (strictly safe w.r.t. problem boxes)
        trim_top = 0.0
        trim_bottom = 1.0
        if isinstance(forced_trim_bounds, dict):
            raw_tt = forced_trim_bounds.get("trim_top")
            raw_tb = forced_trim_bounds.get("trim_bottom")
            if raw_tt is not None:
                try:
                    tt_val = float(raw_tt)
                    if math.isfinite(tt_val):
                        trim_top = max(0.0, min(0.45, tt_val))
                except (TypeError, ValueError):
                    pass
            if raw_tb is not None:
                try:
                    tb_val = float(raw_tb)
                    if math.isfinite(tb_val):
                        trim_bottom = max(0.55, min(1.0, tb_val))
                except (TypeError, ValueError):
                    pass
            # Never slice into any detected problem box
            if trim_top > max(0.0, uy1 - 0.01):
                trim_top = max(0.0, uy1 - 0.01)
            if trim_bottom < min(1.0, uy2 + 0.01):
                trim_bottom = min(1.0, uy2 + 0.01)
            if (trim_bottom - trim_top) < 0.30:
                trim_top, trim_bottom = 0.0, 1.0

        has_forced_trim = (trim_top >= 0.025) or (trim_bottom <= 0.975)
        needs_cluster_crop = not (union_area >= 0.62 and max_dead_margin <= 0.20)

        # Trigger ONLY when substantial dead background OR detected screen toolbars surround the problems
        if not needs_cluster_crop and not has_forced_trim:
            return None

        # Decode current working RGB image
        if isinstance(image_raw, np.ndarray) and image_raw.ndim == 3 and image_raw.shape[2] == 3:
            rgb = image_raw
        else:
            img_bytes = _decode_image_bytes(image_raw)
            if not img_bytes:
                return None
            rgb = _load_rgb_image(img_bytes)
            if rgb is None:
                return None

        orig_h, orig_w = int(rgb.shape[0]), int(rgb.shape[1])
        if orig_w < 64 or orig_h < 64:
            return None

        # 2. Compute crop window
        if needs_cluster_crop:
            pad_x = max(0.04, min(0.09, uw * 0.12))
            pad_y = max(0.04, min(0.09, uh * 0.12))
            cx1 = max(0.0, ux1 - pad_x)
            cy1 = max(trim_top, uy1 - pad_y)
            cx2 = min(1.0, ux2 + pad_x)
            cy2 = min(trim_bottom, uy2 + pad_y)

            # 3. Paper-aware micro-expansion (up to +5% per side) to keep adjacent headers/page numbers
            #    while strictly stopping before dark bezels, ceilings, macOS Dock, or forced toolbar bounds!
            try:
                bgr_full = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
                lab_full = cv2.cvtColor(bgr_full, cv2.COLOR_BGR2LAB)
                L_full = lab_full[:, :, 0]
                A_full = lab_full[:, :, 1].astype(np.int16) - 128
                B_full = lab_full[:, :, 2].astype(np.int16) - 128
                C_full = np.sqrt((A_full * A_full + B_full * B_full).astype(np.float32))

                upx1, upx2 = int(round(ux1 * orig_w)), int(round(ux2 * orig_w))
                upy1, upy2 = int(round(uy1 * orig_h)), int(round(uy2 * orig_h))
                u_L = L_full[max(0, upy1) : max(1, upy2), max(0, upx1) : max(1, upx2)]
                u_C = C_full[max(0, upy1) : max(1, upy2), max(0, upx1) : max(1, upx2)]
                if u_L.size >= 64:
                    paper_L = float(np.percentile(u_L, 80))
                    paper_C = float(np.percentile(u_C, 30))
                    if paper_L >= 165.0:
                        max_extra = 0.05
                        step = 0.01
                        l_floor = paper_L - 18.0
                        c_ceil = max(20.0, paper_C + 14.0)
                        dark_thr = paper_L - 42.0

                        def _strip_is_clean_paper(sy1: int, sy2: int, sx1: int, sx2: int) -> bool:
                            sL = L_full[sy1:sy2, sx1:sx2]
                            sC = C_full[sy1:sy2, sx1:sx2]
                            if sL.size < 16:
                                return False
                            med_l = float(np.median(sL))
                            med_c = float(np.median(sC))
                            dark_frac = float(np.mean(sL < dark_thr))
                            return med_l >= l_floor and med_c <= c_ceil and dark_frac < 0.16

                        # Top expansion (strictly clamped at `trim_top` so WPS toolbar never re-enters)
                        extra = 0.0
                        while extra < max_extra and cy1 > trim_top + step:
                            ny1 = max(trim_top, cy1 - step)
                            y_a, y_b = int(round(ny1 * orig_h)), max(int(round(ny1 * orig_h)) + 1, int(round(cy1 * orig_h)))
                            x_a, x_b = int(round(cx1 * orig_w)), max(int(round(cx1 * orig_w)) + 1, int(round(cx2 * orig_w)))
                            if _strip_is_clean_paper(y_a, y_b, x_a, x_b):
                                cy1 = ny1
                                extra += step
                            else:
                                break

                        # Bottom expansion (strictly clamped at `trim_bottom` so status bar never re-enters)
                        extra = 0.0
                        while extra < max_extra and cy2 < trim_bottom - step:
                            ny2 = min(trim_bottom, cy2 + step)
                            y_a, y_b = int(round(cy2 * orig_h)), max(int(round(cy2 * orig_h)) + 1, int(round(ny2 * orig_h)))
                            x_a, x_b = int(round(cx1 * orig_w)), max(int(round(cx1 * orig_w)) + 1, int(round(cx2 * orig_w)))
                            if _strip_is_clean_paper(y_a, y_b, x_a, x_b):
                                cy2 = ny2
                                extra += step
                            else:
                                break

                        # Left expansion (capped at +3% to avoid creeping into wide gray WPS canvas)
                        extra = 0.0
                        while extra < 0.03 and cx1 > step:
                            nx1 = max(0.0, cx1 - step)
                            y_a, y_b = int(round(cy1 * orig_h)), max(int(round(cy1 * orig_h)) + 1, int(round(cy2 * orig_h)))
                            x_a, x_b = int(round(nx1 * orig_w)), max(int(round(nx1 * orig_w)) + 1, int(round(cx1 * orig_w)))
                            if _strip_is_clean_paper(y_a, y_b, x_a, x_b):
                                cx1 = nx1
                                extra += step
                            else:
                                break

                        # Right expansion (capped at +3%)
                        extra = 0.0
                        while extra < 0.03 and cx2 < 1.0 - step:
                            nx2 = min(1.0, cx2 + step)
                            y_a, y_b = int(round(cy1 * orig_h)), max(int(round(cy1 * orig_h)) + 1, int(round(cy2 * orig_h)))
                            x_a, x_b = int(round(cx2 * orig_w)), max(int(round(cx2 * orig_w)) + 1, int(round(nx2 * orig_w)))
                            if _strip_is_clean_paper(y_a, y_b, x_a, x_b):
                                cx2 = nx2
                                extra += step
                            else:
                                break
            except Exception:
                pass
        else:
            # Pure screen toolbar / status bar trim on an already full-width page
            cx1, cx2 = 0.0, 1.0
            cy1, cy2 = trim_top, trim_bottom

        # 4. Enforce crop protection bounds (must trim meaningful background and remain readable)
        px1 = max(0, min(orig_w - 2, int(round(cx1 * orig_w))))
        py1 = max(0, min(orig_h - 2, int(round(cy1 * orig_h))))
        px2 = max(px1 + 2, min(orig_w, int(round(cx2 * orig_w))))
        py2 = max(py1 + 2, min(orig_h, int(round(cy2 * orig_h))))

        real_cx1 = px1 / float(orig_w)
        real_cy1 = py1 / float(orig_h)
        real_cx2 = px2 / float(orig_w)
        real_cy2 = py2 / float(orig_h)
        real_cw = real_cx2 - real_cx1
        real_ch = real_cy2 - real_cy1
        crop_area = real_cw * real_ch

        max_allowed_crop_area = 0.975 if has_forced_trim else 0.84
        if real_cw < 0.18 or real_ch < 0.18 or crop_area > max_allowed_crop_area:
            return None

        # 5. Exact 1:1 coordinate remapping for every problem box
        remapped_problems: List[Dict[str, Any]] = []
        for prob in problems:
            if not isinstance(prob, dict):
                continue
            p_copy = dict(prob)
            bb = prob.get("bbox")
            if isinstance(bb, (list, tuple)) and len(bb) == 4:
                x1, y1, x2, y2 = (float(v) for v in bb)
                nx1 = max(0.0, min(1.0, (x1 - real_cx1) / real_cw))
                ny1 = max(0.0, min(1.0, (y1 - real_cy1) / real_ch))
                nx2 = max(0.0, min(1.0, (x2 - real_cx1) / real_cw))
                ny2 = max(0.0, min(1.0, (y2 - real_cy1) / real_ch))
                if (nx2 - nx1) <= 0.01 or (ny2 - ny1) <= 0.01:
                    return None
                p_copy["bbox"] = [round(nx1, 4), round(ny1, 4), round(nx2, 4), round(ny2, 4)]
            remapped_problems.append(p_copy)

        if not remapped_problems:
            return None

        # 6. High-quality crop encoding + optional snow-white scan enhancement if not yet enhanced
        cropped = rgb[py1:py2, px1:px2]
        prev_enhanced = bool(prev_rectification and prev_rectification.get("enhanced"))
        prev_flattened = bool(prev_rectification and prev_rectification.get("flattened"))
        did_stage25_enhance = False
        if enhance_scan and not prev_enhanced:
            cropped, did_stage25_enhance = enhance_document_scan(cropped, respect_clean_gate=True)

        crop_h_px, crop_w_px = int(cropped.shape[0]), int(cropped.shape[1])
        max_crop_side = max(crop_h_px, crop_w_px)
        if max_crop_side < 480:
            target_side = min(960, int(round(max_crop_side * 1.5)))
            up_scale = float(target_side) / float(max(1, max_crop_side))
            up_w = max(1, int(round(crop_w_px * up_scale)))
            up_h = max(1, int(round(crop_h_px * up_scale)))
            cropped_out = cv2.resize(cropped, (up_w, up_h), interpolation=cv2.INTER_CUBIC)
        else:
            cropped_out = cropped

        b64_crop, out_w, out_h = _encode_rgb_to_jpeg_data_url(cropped_out, max_dim=960, quality=86)
        if not b64_crop:
            return None

        prev_applied = bool(prev_rectification and prev_rectification.get("applied"))
        prev_method = str(prev_rectification.get("method") or "none") if prev_rectification else "none"
        if has_forced_trim and not needs_cluster_crop:
            suffix = "toolbar_trim"
        elif has_forced_trim and needs_cluster_crop:
            suffix = "content_crop+toolbar_trim"
        else:
            suffix = "content_crop"
        if prev_applied and prev_method and prev_method != "none":
            method_name = f"{prev_method}+{suffix}"
        else:
            method_name = "toolbar_trim" if suffix == "toolbar_trim" else (
                "smart_content_crop+toolbar_trim" if has_forced_trim else "smart_content_crop"
            )
        prev_area = float(prev_rectification.get("crop_area_ratio") or 1.0) if prev_applied else 1.0
        prev_skew = float(prev_rectification.get("skew_angle_deg") or 0.0) if prev_applied else 0.0
        prev_v_shear = float(prev_rectification.get("v_shear_deg") or 0.0) if prev_applied else 0.0
        prev_ms = float(prev_rectification.get("latency_ms") or 0.0) if prev_rectification else 0.0
        stage25_ms = (time.perf_counter() - t0) * 1000.0

        rcx1_r = round(real_cx1, 4)
        rcy1_r = round(real_cy1, 4)
        rcx2_r = round(real_cx2, 4)
        rcy2_r = round(real_cy2, 4)

        return {
            "applied": True,
            "crop_box": [rcx1_r, rcy1_r, rcx2_r, rcy2_r],
            "remapped_problems": remapped_problems,
            "rectified_image_base64": b64_crop,
            "rectification": {
                "applied": True,
                "enhanced": bool(prev_enhanced or did_stage25_enhance),
                "flattened": prev_flattened,
                "method": method_name,
                "quad": [[rcx1_r, rcy1_r], [rcx2_r, rcy1_r], [rcx2_r, rcy2_r], [rcx1_r, rcy2_r]],
                "skew_angle_deg": round(prev_skew, 2),
                "v_shear_deg": round(prev_v_shear, 2),
                "crop_area_ratio": round(prev_area * crop_area, 4),
                "output_width": out_w,
                "output_height": out_h,
                "latency_ms": round(prev_ms + stage25_ms, 2),
            },
        }
