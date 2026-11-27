"""
UVDoc Curved-Page Flattener & 18x18 Adaptive White-Balance Page Enhancer (`server/uvdoc_flattener.py`)

Faithful 1:1 Python/OpenCV/NumPy port of the PaperLens/UVDoc C engine (`engine.c`):
1. `UVDocFlattener`:
   - Runs `UVDoc_grid.onnx` (input `"image"` `(1, 3, 720, 496)` RGB `/ 255.0`, output `"grid_2d"` `(1, 2, 45, 31)`).
   - Strictly anchors outer rows and columns (`engine.c` L54-74) so the learned unwarping grid
     NEVER re-crops marginal text/notes on an already corner-cropped page, with safety fallback
     whenever any row `width < 0.2` or column `height < 0.2` or non-finite values occur.
   - Exact corner-aligned bilinear upsampling + `cv2.remap` unwarping (`engine.c` L98-120).
   - Model lookup priority: explicit `model_path` -> `POPBOOK_UVDOC_ONNX` env ->
     `<repo>/models/uvdoc/UVDoc_grid.onnx`; graceful no-op fallback if ONNX Runtime or model is absent.
2. `enhance_page_rgb`:
   - Vectorized 1:1 port of `engine.c` L121-188: `18x18` local-block 86th-percentile white-paper
     white balance (`luminance > 115`, `spread < 54`, `paper_count > 22%`) + gentle contrast (`1.09`
     for color / `1.24` for gray), preserving colorful illustrations while lifting shadowed/warm
     physical textbook paper cleanly to bright neutral white.
   - Includes a digital clean-white-page gate (`respect_clean_gate=True`) so pristine pure-white
     screenshots / PDFs remain untouched.
"""

from __future__ import annotations

import math
import os
import threading
import time
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

try:
    import numpy as np  # type: ignore
except ImportError:  # pragma: no cover
    np = None  # type: ignore

try:
    import cv2  # type: ignore
except ImportError:  # pragma: no cover
    cv2 = None  # type: ignore


UVDOC_INPUT_W = 496
UVDOC_INPUT_H = 720
UVDOC_GRID_COLS = 31
UVDOC_GRID_ROWS = 45


def _resolve_uvdoc_model_path(
    model_path: Optional[UnionPath] = None,
    project_root: Optional[Path] = None,
) -> Path:
    if model_path is not None and str(model_path).strip():
        return Path(str(model_path).strip())
    env_path = os.environ.get("POPBOOK_UVDOC_ONNX", "").strip()
    if env_path:
        return Path(env_path)
    root = project_root or Path(__file__).resolve().parent.parent
    return root / "models" / "uvdoc" / "UVDoc_grid.onnx"


UnionPath = Any  # Path | str


def _exact_q86_u8(arr_1d: Any) -> int:
    """
    Bit-exact equivalent of `engine.c` L152-157 histogram 86th-percentile scan:
      total += hist[k]; if (total >= count * 0.86) break;
    Uses O(N) `np.partition` for fast vectorized execution.
    """
    n = int(arr_1d.size)
    if n <= 0:
        return 0
    idx = min(n - 1, max(0, int(math.ceil(n * 0.86)) - 1))
    return int(np.partition(arr_1d, idx)[idx])


def _is_already_clean_digital_white_page(rgb: Any) -> bool:
    """
    Clean-page gate: returns True when the page is already a clean, bright, neutral-white
    digital PDF / screenshot (`p90(L) >= 242`, median highlight chroma `<= 4.5`, and central
    background uniformity `std <= 6.5`) so digital pages are never over-processed.
    """
    if cv2 is None or np is None or rgb is None:
        return True
    if not isinstance(rgb, np.ndarray) or rgb.ndim != 3 or rgb.shape[2] != 3:
        return True
    h, w = int(rgb.shape[0]), int(rgb.shape[1])
    if h < 32 or w < 32:
        return True

    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    L_u8 = lab[:, :, 0]
    a_u8 = lab[:, :, 1]
    b_u8 = lab[:, :, 2]

    p90_L = float(np.percentile(L_u8, 90))
    if p90_L < 242.0:
        return False

    # Measure highlight paper neutrality (chroma in LAB)
    hi_mask = L_u8 >= 225
    if int(np.count_nonzero(hi_mask)) < 64:
        return False
    da = a_u8[hi_mask].astype(np.float32) - 128.0
    db = b_u8[hi_mask].astype(np.float32) - 128.0
    hi_chroma = float(np.median(np.sqrt(da * da + db * db)))
    if hi_chroma > 4.5:
        return False

    # Check central 84% illumination uniformity via coarse morphological closing
    scale = min(1.0, 200.0 / float(max(w, h)))
    sw = max(24, int(round(w * scale)))
    sh = max(24, int(round(h * scale)))
    L_small = cv2.resize(L_u8, (sw, sh), interpolation=cv2.INTER_AREA) if scale < 0.999 else L_u8
    k = max(9, int(round(min(sw, sh) * 0.07)) | 1)
    bg_small = cv2.morphologyEx(
        L_small, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    )
    my = max(2, int(round(sh * 0.08)))
    mx = max(2, int(round(sw * 0.08)))
    inner_bg = bg_small[my : max(my + 1, sh - my), mx : max(mx + 1, sw - mx)]
    bg_std = float(np.std(inner_bg)) if inner_bg.size >= 16 else float(np.std(bg_small))
    return bg_std <= 6.5


def enhance_page_rgb(
    rgb: Any,
    *,
    gray: bool = False,
    respect_clean_gate: bool = True,
) -> Tuple[Any, bool]:
    """
    Vectorized 1:1 port of `engine.c:enhance_page` (L121-188):
    - Divides the page into a local grid with `step = max(16, min(w, h) // 18)` (`~18x18` blocks).
    - At every grid node, samples a stride-3 neighborhood `[cy-step..cy+step, cx-step..cx+step]`,
      finds the 86th-percentile luminance `k` and neutral paper pixels (`lum > 115`, `spread < 54`).
    - When `paper_count > 22%` (color mode), estimates per-channel white balance
      `estimate_c = k + 0.86 * clip(q86_paper_c - k, -24, +24)` to neutralize warm/cool paper cast
      while keeping colorful illustrations natural.
    - Bilinearly interpolates the 3-channel white field across `(H, W)`, applies capped gain
      (`<= 1.38` color / `<= 1.65` gray towards `247`) and gentle contrast (`1.09` color / `1.24`
      gray centered at `0.78`).
    - When `respect_clean_gate=True`, cleanly skips already pure-white digital pages (`returns rgb, False`).
    """
    if cv2 is None or np is None or rgb is None:
        return rgb, False
    if not isinstance(rgb, np.ndarray) or rgb.ndim != 3 or rgb.shape[2] != 3:
        return rgb, False
    h, w = int(rgb.shape[0]), int(rgb.shape[1])
    if h < 32 or w < 32:
        return rgb, False

    if respect_clean_gate and not gray and _is_already_clean_digital_white_page(rgb):
        return rgb, False

    step = max(16, min(w, h) // 18)
    cols = (w - 1) // step + 2
    rows = (h - 1) // step + 2
    light = np.zeros((3, rows, cols), dtype=np.float32)

    # Precompute BT.709 integer luminance and RGB spread once (`engine.c` L122, L143-144)
    r_u16 = rgb[:, :, 0].astype(np.uint16)
    g_u16 = rgb[:, :, 1].astype(np.uint16)
    b_u16 = rgb[:, :, 2].astype(np.uint16)
    lum_full = ((54 * r_u16 + 183 * g_u16 + 19 * b_u16) >> 8).astype(np.uint8)
    max_rgb = np.maximum(np.maximum(rgb[:, :, 0], rgb[:, :, 1]), rgb[:, :, 2])
    min_rgb = np.minimum(np.minimum(rgb[:, :, 0], rgb[:, :, 1]), rgb[:, :, 2])
    spread_full = (max_rgb - min_rgb).astype(np.uint8)
    paper_full = (lum_full > 115) & (spread_full < 54)

    for j in range(rows):
        cy = min(h - 1, j * step)
        y0 = max(0, cy - step)
        y1 = min(h - 1, cy + step)
        for i in range(cols):
            cx = min(w - 1, i * step)
            x0 = max(0, cx - step)
            x1 = min(w - 1, cx + step)

            lum_sub = lum_full[y0 : y1 + 1 : 3, x0 : x1 + 1 : 3]
            count = int(lum_sub.size)
            if count <= 0:
                light[:, j, i] = 247.0
                continue

            k_val = _exact_q86_u8(lum_sub.ravel())
            if not gray:
                paper_sub = paper_full[y0 : y1 + 1 : 3, x0 : x1 + 1 : 3]
                paper_count = int(np.count_nonzero(paper_sub))
                if paper_count > count * 0.22:
                    rgb_paper = rgb[y0 : y1 + 1 : 3, x0 : x1 + 1 : 3][paper_sub]
                    p_idx = min(paper_count - 1, max(0, int(math.ceil(paper_count * 0.86)) - 1))
                    v_vals = np.partition(rgb_paper, p_idx, axis=0)[p_idx].astype(np.float32)
                    diffs = np.clip(v_vals - float(k_val), -24.0, 24.0)
                    light[:, j, i] = float(k_val) + 0.86 * diffs
                    continue

            light[:, j, i] = float(k_val)

    # Exact bilinear sampling of `light` grid matching `engine.c` L174-179: `u = x / step, v = y / step`
    u_lin = (np.arange(w, dtype=np.float32) / float(step)).astype(np.float32)
    v_lin = (np.arange(h, dtype=np.float32) / float(step)).astype(np.float32)
    map_u = np.broadcast_to(u_lin[None, :], (h, w))
    map_v = np.broadcast_to(v_lin[:, None], (h, w))

    gain_cap = 1.65 if gray else 1.38
    contrast = 1.24 if gray else 1.09
    pivot_shift = (contrast - 1.0) * 0.78

    out = np.empty((h, w, 3), dtype=np.uint8)
    lum_f = lum_full.astype(np.float32) if gray else None

    for c in range(3):
        white_c = cv2.remap(
            light[c],
            map_u,
            map_v,
            interpolation=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_REPLICATE,
        )
        gain = np.minimum(gain_cap, 247.0 / np.maximum(white_c, 1.0))
        src_c = lum_f if gray else rgb[:, :, c].astype(np.float32)
        z = (src_c * gain) / 255.0
        mapped = (z * contrast - pivot_shift) * 255.0
        out[:, :, c] = np.clip(np.rint(mapped), 0.0, 255.0).astype(np.uint8)

    return out, True


class UVDocFlattener:
    """
    Thread-safe `UVDoc_grid.onnx` curved book-page flattener (`engine.c` L7-120).
    Gracefully degrades to a safe no-op whenever `onnxruntime`, `cv2`, or `UVDoc_grid.onnx`
    is unavailable.
    """

    def __init__(
        self,
        model_path: Optional[UnionPath] = None,
        *,
        project_root: Optional[Path] = None,
        onnx_session: Any = None,
        intra_threads: int = 2,
    ) -> None:
        self.project_root = project_root or Path(__file__).resolve().parent.parent
        self.model_path = _resolve_uvdoc_model_path(model_path, project_root=self.project_root)
        self.intra_threads = max(1, int(intra_threads))
        self._lock = threading.Lock()
        self._onnx_session: Any = onnx_session
        self._onnx_load_attempted: bool = onnx_session is not None
        self._onnx_init_error: Optional[str] = None

    @staticmethod
    def _check_onnx_runtime_importable() -> bool:
        try:
            import onnxruntime  # type: ignore  # noqa: F401

            return True
        except Exception:
            return False

    def _has_companion_weights(self) -> bool:
        if not self.model_path.exists():
            return False
        try:
            if self.model_path.stat().st_size >= 1_000_000:
                return True
        except OSError:
            return False
        data_file = self.model_path.parent / f"{self.model_path.name}.data"
        return data_file.exists()

    def _ensure_onnx_session(self) -> Any:
        if self._onnx_session is not None:
            return self._onnx_session
        with self._lock:
            if self._onnx_session is not None:
                return self._onnx_session
            if self._onnx_load_attempted:
                return None
            self._onnx_load_attempted = True
            if not self.model_path.exists():
                self._onnx_init_error = f"UVDoc model file not found: {self.model_path}"
                return None
            if not self._has_companion_weights():
                self._onnx_init_error = f"UVDoc external weights missing: {self.model_path.name}.data"
                return None
            try:
                import onnxruntime as ort  # type: ignore

                sess_opts = ort.SessionOptions()
                sess_opts.intra_op_num_threads = self.intra_threads
                sess_opts.inter_op_num_threads = 1
                sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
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
        """Health/readiness telemetry for `/api/v1/health`."""
        cv2_ok = cv2 is not None and np is not None
        model_present = self.model_path.exists()
        weights_present = self._has_companion_weights() if model_present else False
        onnx_rt_ok = self._check_onnx_runtime_importable()
        onnx_ready = bool(self._onnx_session is not None or (onnx_rt_ok and weights_present))
        return {
            "available": bool(cv2_ok and onnx_ready),
            "onnx_available": onnx_ready,
            "cv2_available": cv2_ok,
            "model_path": str(self.model_path) if self.model_path else None,
            "model_present": model_present,
            "weights_present": weights_present,
            "backend": "uvdoc_onnx" if (cv2_ok and onnx_ready) else "unavailable",
        }

    def predict_grid(self, rgb: Any) -> Tuple[Optional[Any], Dict[str, Any]]:
        """
        Runs `UVDoc_grid.onnx` on an already corner-cropped RGB page and applies strict four-edge
        anchoring (`engine.c` L54-74) so outer marginal notes can never be re-cropped.
        Returns `(anchored_grid_2x45x31, info_dict)` or `(None, info_dict)` on fallback.
        """
        t0 = time.perf_counter()
        if cv2 is None or np is None or rgb is None:
            return None, {"applied": False, "reason": "cv2_or_numpy_unavailable", "latency_ms": 0.0}
        if not isinstance(rgb, np.ndarray) or rgb.ndim != 3 or rgb.shape[2] != 3:
            return None, {"applied": False, "reason": "invalid_rgb_array", "latency_ms": 0.0}
        h, w = int(rgb.shape[0]), int(rgb.shape[1])
        if w < 32 or h < 32:
            return None, {"applied": False, "reason": "image_too_small", "latency_ms": 0.0}

        session = self._ensure_onnx_session()
        if session is None:
            return None, {
                "applied": False,
                "reason": self._onnx_init_error or "uvdoc_unavailable",
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }

        try:
            interp = cv2.INTER_AREA if (w > UVDOC_INPUT_W or h > UVDOC_INPUT_H) else cv2.INTER_LINEAR
            resized = cv2.resize(rgb, (UVDOC_INPUT_W, UVDOC_INPUT_H), interpolation=interp)
            # `engine.c` L23-25 feeds RGB channels normalized to [0, 1] with shape (1, 3, 720, 496)
            blob = np.transpose(resized, (2, 0, 1)).astype(np.float32)[None] / 255.0

            in_name = "image"
            try:
                inputs_meta = session.get_inputs()
                if inputs_meta and getattr(inputs_meta[0], "name", None):
                    in_name = str(inputs_meta[0].name)
            except Exception:
                in_name = "image"

            out_names = None
            try:
                outputs_meta = session.get_outputs()
                if outputs_meta:
                    names = [str(o.name) for o in outputs_meta if getattr(o, "name", None)]
                    if "grid_2d" in names:
                        out_names = ["grid_2d"]
            except Exception:
                out_names = None

            outputs = session.run(out_names, {in_name: blob})
            if not outputs:
                return None, {
                    "applied": False,
                    "reason": "empty_onnx_output",
                    "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                }

            raw_grid = np.asarray(outputs[0], dtype=np.float32)
            if raw_grid.size != 2 * UVDOC_GRID_ROWS * UVDOC_GRID_COLS:
                return None, {
                    "applied": False,
                    "reason": f"unexpected_grid_shape_{tuple(raw_grid.shape)}",
                    "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                }
            grid = raw_grid.reshape(2, UVDOC_GRID_ROWS, UVDOC_GRID_COLS).copy()
        except Exception as exc:
            return None, {
                "applied": False,
                "reason": f"onnx_error:{type(exc).__name__}",
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }

        if not bool(np.all(np.isfinite(grid))):
            return None, {
                "applied": False,
                "reason": "non_finite_grid",
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }

        # Exact 1:1 port of `engine.c` L54-74: anchor outer rows & columns to [-1, +1]
        gx = grid[0]
        left = gx[:, 0:1]
        widths = gx[:, -1:] - left
        if bool(np.any(widths < 0.2)):
            return None, {
                "applied": False,
                "reason": "degenerate_grid_width",
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }
        gx = 2.0 * (gx - left) / widths - 1.0

        gy = grid[1]
        top = gy[0:1, :]
        heights = gy[-1:, :] - top
        if bool(np.any(heights < 0.2)):
            return None, {
                "applied": False,
                "reason": "degenerate_grid_height",
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }
        gy = 2.0 * (gy - top) / heights - 1.0

        anchored = np.stack([gx, gy], axis=0).astype(np.float32)
        if not bool(np.all(np.isfinite(anchored))):
            return None, {
                "applied": False,
                "reason": "non_finite_anchored_grid",
                "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
            }

        # Compute curvature displacement telemetry relative to the flat identity grid
        id_x = np.linspace(-1.0, 1.0, UVDOC_GRID_COLS, dtype=np.float32)[None, :]
        id_y = np.linspace(-1.0, 1.0, UVDOC_GRID_ROWS, dtype=np.float32)[:, None]
        disp = np.sqrt((gx - id_x) ** 2 + (gy - id_y) ** 2) * 0.5
        return anchored, {
            "applied": True,
            "reason": "ok",
            "mean_disp_norm": round(float(np.mean(disp)), 4),
            "max_disp_norm": round(float(np.max(disp)), 4),
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    def flatten_page_rgb(self, rgb: Any) -> Tuple[Any, Dict[str, Any]]:
        """
        Flattens a curved book page RGB image using `UVDoc_grid.onnx` + exact corner-aligned
        bilinear grid remapping (`engine.c` L98-120).
        Always returns `(result_rgb, info_dict)` and gracefully returns `(rgb, {"applied": False, ...})`
        whenever UVDoc is unavailable or rejects a degenerate grid.
        """
        t0 = time.perf_counter()
        grid, info = self.predict_grid(rgb)
        if grid is None or not info.get("applied"):
            return rgb, info

        h, w = int(rgb.shape[0]), int(rgb.shape[1])
        # Exact corner-aligned upsampling of (45, 31) grid -> (h, w) matching `engine.c` L102-110
        u_lin = np.linspace(0.0, float(UVDOC_GRID_COLS - 1), w, dtype=np.float32)
        v_lin = np.linspace(0.0, float(UVDOC_GRID_ROWS - 1), h, dtype=np.float32)
        map_u = np.broadcast_to(u_lin[None, :], (h, w))
        map_v = np.broadcast_to(v_lin[:, None], (h, w))

        sx_norm = cv2.remap(
            grid[0], map_u, map_v, interpolation=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE
        )
        sy_norm = cv2.remap(
            grid[1], map_u, map_v, interpolation=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE
        )
        map_x = np.clip((sx_norm + 1.0) * 0.5 * float(w - 1), 0.0, float(w - 1)).astype(np.float32)
        map_y = np.clip((sy_norm + 1.0) * 0.5 * float(h - 1), 0.0, float(h - 1)).astype(np.float32)

        flattened = cv2.remap(
            rgb,
            map_x,
            map_y,
            interpolation=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_REPLICATE,
        )
        info["latency_ms"] = round((time.perf_counter() - t0) * 1000.0, 2)
        return flattened, info
