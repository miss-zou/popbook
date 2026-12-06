"""
Unit & Integration Tests for Stage 0 Document Auto-Crop & Perspective Rectification
(`server/doc_rectifier.py`), `/api/v1/scan/detect-page` SSE `rectified` integration,
`/api/v1/health` rectifier status, and bounded LRU `latest_client_seq` tracking.
"""

from __future__ import annotations

import base64
import json
import math
import threading
import unittest
import urllib.request
from collections import OrderedDict
from typing import Any, Dict, Iterator, List, Tuple

import numpy as np

from server.api import PopbookGatewayService, create_http_server
from server.doc_rectifier import (
    DocumentRectifier,
    _decode_docaligner_output,
    _expand_quad_with_padding,
    _needs_scan_enhancement,
    _order_quad_tl_tr_br_bl,
    _validate_quad_geometry,
    cv2,
    enhance_document_scan,
)
from server.live_3d_generator import Live3DSceneGenerator
from server.local_ocr_detector import (
    LocalOCRPageDetector,
    detect_screen_toolbar_crop_bounds,
    estimate_ocr_perspective_fan,
    estimate_ocr_text_skew_angle,
    normalize_rapidocr_output,
)


TINY_PNG_URL = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
)


def _encode_bgr_jpeg(bgr: Any, quality: int = 92) -> bytes:
    assert cv2 is not None
    ok, enc = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    assert ok and enc is not None
    return enc.tobytes()


def _make_clean_math_page_bgr(w: int = 560, h: int = 760) -> Any:
    """Synthesizes a crisp bright-paper math worksheet with numbered text lines and equations."""
    assert cv2 is not None
    page = np.full((h, w, 3), 248, dtype=np.uint8)
    # Draw crisp dark heading + 9 printed math-like text rows so OCR/skew cues have realistic density
    cv2.putText(page, "UNIT 2 MATH PRACTICE", (50, 58), cv2.FONT_HERSHEY_SIMPLEX, 0.95, (25, 25, 25), 2)
    cv2.line(page, (40, 74), (w - 40, 74), (70, 70, 70), 2)
    rows = [
        "1. Calculate: 12 + 25 = [  ],  36 - 14 = [  ]",
        "2. Compare numbers: 7 ( ) 3,  2 > [ ],  5 = [ ]",
        "3. Monkeys share 306 peaches equally among 3",
        "   monkeys. How many peaches per monkey?",
        "4. Solve: 48 / 6 = [  ],  72 / 8 = [  ], 9 x 7 =",
        "5. A train travels 65 km per hour for 4 hours.",
        "   Find the total distance from City A to City B.",
        "6. Fill blanks: 15 + 28 = 43,  90 - 37 = 53",
        "7. Perimeter of rectangle: L = 12cm, W = 8cm",
    ]
    for idx, line in enumerate(rows):
        y = 128 + idx * 66
        cv2.putText(page, line, (44, y), cv2.FONT_HERSHEY_SIMPLEX, 0.56, (20, 20, 20), 2, cv2.LINE_AA)
    return page


class TestDocumentRectifier(unittest.TestCase):
    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_01_opencv_quad_dark_border_trapezoid_18deg(self) -> None:
        assert cv2 is not None
        page_bgr = _make_clean_math_page_bgr(520, 700)
        ph, pw = page_bgr.shape[:2]

        # Dark desk / laptop screen bezel background (840 x 1020)
        canvas_w, canvas_h = 840, 1020
        bg = np.full((canvas_h, canvas_w, 3), (26, 30, 38), dtype=np.uint8)

        # Perspective trapezoid rotated ~18 degrees + foreshortened top edge
        dst_quad = np.array(
            [
                [240.0, 130.0],  # TL
                [675.0, 265.0],  # TR (~17.2 deg tilt)
                [565.0, 885.0],  # BR
                [85.0, 720.0],   # BL
            ],
            dtype=np.float32,
        )
        src_quad = np.array(
            [[0.0, 0.0], [float(pw - 1), 0.0], [float(pw - 1), float(ph - 1)], [0.0, float(ph - 1)]],
            dtype=np.float32,
        )
        M = cv2.getPerspectiveTransform(src_quad, dst_quad)
        warped_page = cv2.warpPerspective(page_bgr, M, (canvas_w, canvas_h))
        mask = np.zeros((canvas_h, canvas_w), dtype=np.uint8)
        cv2.fillConvexPoly(mask, np.round(dst_quad).astype(np.int32), 255)
        scene = bg.copy()
        scene[mask == 255] = warped_page[mask == 255]

        rectifier = DocumentRectifier(model_path="/nonexistent/docaligner.onnx")
        res = rectifier.rectify_image(_encode_bgr_jpeg(scene))

        self.assertTrue(res["applied"], msg=f"Expected rectification applied, got: {res}")
        self.assertEqual(res["method"], "opencv_quad")
        self.assertIsNotNone(res["quad"])
        self.assertEqual(len(res["quad"]), 4)
        self.assertTrue(0.15 <= res["crop_area_ratio"] < 0.92)
        self.assertGreater(abs(res["skew_angle_deg"]), 10.0)
        self.assertTrue(str(res["rectified_image_base64"]).startswith("data:image/jpeg;base64,"))
        self.assertTrue(str(res["rectified_detect_base64"]).startswith("data:image/jpeg;base64,"))
        self.assertLessEqual(max(res["output_width"], res["output_height"]), 960)
        aspect = res["output_width"] / float(res["output_height"])
        self.assertTrue(0.50 <= aspect <= 1.05, msg=f"Unexpected rectified aspect: {aspect}")

        # Verify output image is clean bright paper with dark readable text strokes (dark border trimmed!)
        out_bytes = base64.b64decode(res["rectified_image_base64"].split(",", 1)[1])
        out_bgr = cv2.imdecode(np.frombuffer(out_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        self.assertIsNotNone(out_bgr)
        out_gray = cv2.cvtColor(out_bgr, cv2.COLOR_BGR2GRAY)
        self.assertGreater(float(np.mean(out_gray)), 200.0)
        # Ensure printed dark text survived clearly (>0.5% dark stroke pixels)
        dark_ratio = float(np.mean(out_gray < 120))
        self.assertGreater(dark_ratio, 0.005)

        # Verify 640px detection copy respects 640px max side
        det_bytes = base64.b64decode(res["rectified_detect_base64"].split(",", 1)[1])
        det_bgr = cv2.imdecode(np.frombuffer(det_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        self.assertLessEqual(max(det_bgr.shape[0], det_bgr.shape[1]), 640)

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_02_opencv_deskew_full_frame_10deg_text_lines(self) -> None:
        assert cv2 is not None
        # Create an oversized white sheet with printed math rows, rotate 10 deg, and center-crop
        # so the paper fills 100% of the frame (no dark outer border for quad detection).
        big_page = _make_clean_math_page_bgr(1100, 1400)
        bh, bw = big_page.shape[:2]
        # Negative rotation in cv2.getRotationMatrix2D tilts horizontal text lines +10 deg clockwise (down-right)
        M_rot = cv2.getRotationMatrix2D((bw * 0.5, bh * 0.5), -10.0, 1.0)
        rotated_big = cv2.warpAffine(
            big_page,
            M_rot,
            (bw, bh),
            flags=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=(248, 248, 248),
        )
        # Crop inner 760x960 region completely inside the white sheet
        cx, cy = bw // 2, bh // 2
        tilted_full_frame = rotated_big[cy - 480 : cy + 480, cx - 380 : cx + 380]

        rectifier = DocumentRectifier(model_path="/nonexistent/docaligner.onnx")
        res = rectifier.rectify_image(_encode_bgr_jpeg(tilted_full_frame))

        self.assertTrue(res["applied"], msg=f"Expected deskew applied, got: {res}")
        self.assertEqual(res["method"], "opencv_deskew")
        self.assertIsNone(res["quad"])
        self.assertAlmostEqual(res["skew_angle_deg"], 10.0, delta=2.0)
        self.assertTrue(str(res["rectified_image_base64"]).startswith("data:image/jpeg;base64,"))

        # Re-measuring skew on the deskewed output must show the tilt was eliminated (< 2.0 deg -> None)
        out_bytes = base64.b64decode(res["rectified_image_base64"].split(",", 1)[1])
        out_bgr = cv2.imdecode(np.frombuffer(out_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        out_rgb = cv2.cvtColor(out_bgr, cv2.COLOR_BGR2RGB)
        residual = rectifier._detect_skew_angle_opencv(out_rgb)
        self.assertIsNone(residual, msg=f"Residual skew should be < 2.0 deg, got {residual}")

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_03_flat_full_frame_page_skipped_by_safety_gate(self) -> None:
        assert cv2 is not None
        flat_page = _make_clean_math_page_bgr(760, 960)
        rectifier = DocumentRectifier(model_path="/nonexistent/docaligner.onnx")
        res = rectifier.rectify_image(_encode_bgr_jpeg(flat_page))

        self.assertFalse(res["applied"], msg=f"Flat full-frame page must NOT be warped: {res}")
        self.assertEqual(res["method"], "none")
        self.assertIsNone(res["rectified_image_base64"])
        self.assertIsNone(res["rectified_detect_base64"])

    def test_04_geometry_gate_rejects_malformed_non_convex_tiny_and_bad_angles(self) -> None:
        W, H = 1000, 1000

        # 1) Non-convex (arrowhead / self-indented) quad -> MUST reject
        concave = np.array([[100, 100], [900, 100], [420, 420], [100, 900]], dtype=np.float32)
        self.assertIsNone(_validate_quad_geometry(concave, W, H))

        # 2) Tiny quad (area = 4% < 15%) -> MUST reject
        tiny = np.array([[400, 400], [600, 400], [600, 600], [400, 600]], dtype=np.float32)
        self.assertIsNone(_validate_quad_geometry(tiny, W, H))

        # 3) Extreme acute/obtuse interior angles (< 45 deg or > 135 deg) -> MUST reject
        skewed_bad = np.array([[100, 200], [500, 200], [920, 420], [520, 420]], dtype=np.float32)
        self.assertIsNone(_validate_quad_geometry(skewed_bad, W, H))

        # 4) Extreme aspect ratio (> 2.5) -> MUST reject
        ultra_wide = np.array([[50, 350], [950, 350], [950, 620], [50, 620]], dtype=np.float32)
        self.assertIsNone(_validate_quad_geometry(ultra_wide, W, H))

        # 5) Already upright full-frame quad (area=96% >= 92%, tilt=0 deg, ratio=1.0) -> needs_rectify=False
        upright_full = np.array([[10, 10], [990, 10], [990, 990], [10, 990]], dtype=np.float32)
        geom_full = _validate_quad_geometry(upright_full, W, H)
        self.assertIsNotNone(geom_full)
        assert geom_full is not None
        self.assertFalse(geom_full["needs_rectify"])

        # 6) Shuffled clockwise/counter-clockwise corner ordering always restores `[TL, TR, BR, BL]`
        true_quad = np.array([[180, 120], [820, 160], [780, 880], [140, 840]], dtype=np.float32)
        for perm in ([2, 0, 3, 1], [3, 2, 1, 0], [1, 3, 0, 2]):
            ordered = _order_quad_tl_tr_br_bl(true_quad[perm])
            np.testing.assert_allclose(ordered, true_quad, atol=1e-3)

        # 7) 1.5% outward padding expands around centroid and clamps to `[0, W-1] x [0, H-1]`
        padded = _expand_quad_with_padding(true_quad, W, H, pad_ratio=0.015)
        self.assertLess(padded[0][0], true_quad[0][0])
        self.assertLess(padded[0][1], true_quad[0][1])
        self.assertGreater(padded[2][0], true_quad[2][0])
        self.assertGreater(padded[2][1], true_quad[2][1])
        self.assertTrue(np.all(padded >= 0.0) and np.all(padded <= 999.0))

    def test_05_mock_onnx_heatmap_centroid_padding_and_warp_e2e(self) -> None:
        # Build synthetic (1, 4, 64, 64) DocAligner heatmaps with 4 Gaussian peaks + <0.3 background noise
        hm_h, hm_w = 64, 64
        orig_w, orig_h = 800, 1000
        # Intentionally pass peaks in scrambled channel order to verify `_order_quad_tl_tr_br_bl`
        peaks_hm = [
            (52.0, 54.0),  # BR
            (12.0, 10.0),  # TL
            (10.0, 56.0),  # BL
            (50.0, 14.0),  # TR
        ]
        heatmaps = np.full((1, 4, hm_h, hm_w), 0.12, dtype=np.float32)  # noise < 0.3 must be zeroed
        yy, xx = np.mgrid[0:hm_h, 0:hm_w]
        for ch, (px, py) in enumerate(peaks_hm):
            gauss = 0.96 * np.exp(-((xx - px) ** 2 + (yy - py) ** 2) / (2.0 * 2.2**2))
            heatmaps[0, ch] = np.maximum(heatmaps[0, ch], gauss.astype(np.float32))

        decoded = _decode_docaligner_output(heatmaps, orig_w, orig_h)
        self.assertIsNotNone(decoded)
        assert decoded is not None
        expected_ordered = np.array(
            [
                [12.0 * orig_w / hm_w, 10.0 * orig_h / hm_h],  # TL
                [50.0 * orig_w / hm_w, 14.0 * orig_h / hm_h],  # TR
                [52.0 * orig_w / hm_w, 54.0 * orig_h / hm_h],  # BR
                [10.0 * orig_w / hm_w, 56.0 * orig_h / hm_h],  # BL
            ],
            dtype=np.float32,
        )
        np.testing.assert_allclose(decoded, expected_ordered, atol=16.0)

        # NaN / Inf boundary hardening: all-NaN channel returns None safely; localized NaNs still decode accurately
        all_nan_hm = heatmaps.copy()
        all_nan_hm[0, 1, :, :] = np.nan
        self.assertIsNone(_decode_docaligner_output(all_nan_hm, orig_w, orig_h))

        partial_nan_hm = heatmaps.copy()
        partial_nan_hm[0, 0, 0:4, 0:4] = np.nan
        partial_nan_hm[0, 2, 60:64, 60:64] = -np.inf
        decoded_nan_safe = _decode_docaligner_output(partial_nan_hm, orig_w, orig_h)
        self.assertIsNotNone(decoded_nan_safe)
        assert decoded_nan_safe is not None
        np.testing.assert_allclose(decoded_nan_safe, expected_ordered, atol=16.0)

        # Also verify point-regressor `(1, 8)` normalized output compatibility
        pt_reg = np.array([[0.15, 0.12, 0.85, 0.15, 0.82, 0.88, 0.12, 0.85]], dtype=np.float32)
        decoded_pts = _decode_docaligner_output(pt_reg, orig_w, orig_h)
        self.assertIsNotNone(decoded_pts)
        assert decoded_pts is not None
        np.testing.assert_allclose(decoded_pts[0], [120.0, 120.0], atol=1e-2)
        np.testing.assert_allclose(decoded_pts[2], [656.0, 880.0], atol=1e-2)

        # Full end-to-end ONNX session -> warpPerspective verification (when cv2 is available)
        if cv2 is not None:
            captured_inputs: List[Tuple[str, Tuple[int, ...], float, float]] = []

            class _FakeInputMeta:
                name = "img"

            class _FakeOnnxSession:
                def get_inputs(self) -> List[Any]:
                    return [_FakeInputMeta()]

                def run(self, _out_names: Any, feed: Dict[str, Any]) -> List[Any]:
                    for k, v in feed.items():
                        captured_inputs.append((k, tuple(v.shape), float(v.min()), float(v.max())))
                    return [heatmaps]

            scene = np.full((orig_h, orig_w, 3), (30, 30, 30), dtype=np.uint8)
            cv2.fillConvexPoly(scene, np.round(expected_ordered).astype(np.int32), (245, 245, 245))
            # Draw corner markers right inside the page boundary to verify 1.5% safety padding preserves them
            cv2.putText(scene, "1.", (int(expected_ordered[0][0]) + 18, int(expected_ordered[0][1]) + 42),
                        cv2.FONT_HERSHEY_SIMPLEX, 1.0, (10, 10, 10), 2)

            rectifier = DocumentRectifier(onnx_session=_FakeOnnxSession())
            status = rectifier.get_status()
            self.assertTrue(status["available"])
            self.assertTrue(status["onnx_available"])
            self.assertEqual(status["backend"], "docaligner_onnx+opencv")

            res = rectifier.rectify_image(_encode_bgr_jpeg(scene))
            self.assertEqual(len(captured_inputs), 1)
            inp_name, inp_shape, inp_min, inp_max = captured_inputs[0]
            self.assertEqual(inp_name, "img")
            self.assertEqual(inp_shape, (1, 3, 256, 256))
            self.assertGreaterEqual(inp_min, 0.0)
            self.assertLessEqual(inp_max, 1.0)

            self.assertTrue(res["applied"])
            self.assertEqual(res["method"], "docaligner_onnx")
            self.assertIsNotNone(res["quad"])
            self.assertTrue(str(res["rectified_image_base64"]).startswith("data:image/jpeg;base64,"))
            self.assertTrue(str(res["rectified_detect_base64"]).startswith("data:image/jpeg;base64,"))

    def test_06_detect_page_sse_and_json_rectified_event_integration(self) -> None:
        # Distinct valid PNG data URLs to prove Tier 1 receives 960px rectified and Tier 2 receives 640px rectified!
        rect_960_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP8z4APMOGVHbHSAEEsAROxCnMTAAAAAElFTkSuQmCC"
        )
        rect_640_url = (
            "data:image/png;base64,"
            "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAADklEQVQI12P4//8/AzYAAf8H/9p4S+QAAAAASUVORK5CYII="
        )

        class _FakeRectifier:
            def get_status(self) -> Dict[str, Any]:
                return {
                    "available": True,
                    "onnx_available": False,
                    "cv2_available": True,
                    "model_path": None,
                    "model_present": False,
                    "backend": "opencv_fallback",
                }

            def rectify_image(self, _raw: Any) -> Dict[str, Any]:
                return {
                    "applied": True,
                    "method": "opencv_quad",
                    "quad": [[0.12, 0.08], [0.88, 0.11], [0.84, 0.91], [0.09, 0.87]],
                    "skew_angle_deg": 4.25,
                    "crop_area_ratio": 0.612,
                    "output_width": 720,
                    "output_height": 960,
                    "latency_ms": 11.4,
                    "rectified_image_base64": rect_960_url,
                    "rectified_detect_base64": rect_640_url,
                }

        tier1_received: List[str] = []
        tier2_received_img_urls: List[str] = []

        class _TrackingMissLocalOCR(LocalOCRPageDetector):
            def detect_page_local_fast(self, image_bytes_or_b64: Any, question_bank: Any = None) -> Any:
                tier1_received.append(str(image_bytes_or_b64))
                return None

        def fake_chunk_stream(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Iterator[Tuple[str, int, int]]:
            user_parts = payload["messages"][1]["content"]
            tier2_received_img_urls.append(str(user_parts[0]["image_url"]["url"]))
            pieces = [
                '{"status":"OK","problems":[',
                '{"label":"第1题","bbox":"80,120,920,340","stem_preview":"3猴4兔,3○4"},',
                '{"label":"第2题","bbox":"60,520,940,760","stem_preview":"7○3,2>□"}',
                ']}',
            ]
            for i_p, p_s in enumerate(pieces):
                yield p_s, 300, (i_p + 1) * 40

        gw = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                gemini_api_key="dummy-key", chunk_stream_transport=fake_chunk_stream
            ),
            local_ocr_detector=_TrackingMissLocalOCR(),
            doc_rectifier=_FakeRectifier(),  # type: ignore[arg-type]
        )

        # 1) Verify `/api/v1/health` exposes `doc_rectifier` status
        health = gw.get_health()
        self.assertIn("doc_rectifier", health)
        self.assertTrue(health["doc_rectifier"]["available"])
        self.assertEqual(health["doc_rectifier"]["backend"], "opencv_fallback")

        # 2) Real HTTP SSE request -> `event: rectified` emitted FIRST, followed by `box`, `box`, `done`
        srv = create_http_server("127.0.0.1", 0, gateway=gw)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            req_sse = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/v1/scan/detect-page?stream=1",
                data=json.dumps(
                    {"client_id": "rect_sse_cli", "client_seq_id": 1, "image_base64": TINY_PNG_URL}
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req_sse, timeout=5.0) as resp:
                self.assertIn("text/event-stream", resp.headers.get("Content-Type", ""))
                raw_sse = resp.read().decode("utf-8")

            events: List[Tuple[str, Dict[str, Any]]] = []
            for block in raw_sse.strip().split("\n\n"):
                if not block.strip():
                    continue
                ev = "message"
                d_lines: List[str] = []
                for ln in block.splitlines():
                    if ln.startswith("event:"):
                        ev = ln[6:].strip()
                    elif ln.startswith("data:"):
                        d_lines.append(ln[5:].strip())
                if d_lines:
                    events.append((ev, json.loads("\n".join(d_lines))))

            self.assertEqual([e[0] for e in events], ["rectified", "box", "box", "done"])
            rect_evt = events[0][1]
            self.assertEqual(rect_evt["rectified_image_base64"], rect_960_url)
            self.assertTrue(rect_evt["rectification"]["applied"])
            self.assertEqual(rect_evt["rectification"]["method"], "opencv_quad")
            self.assertNotIn("rectified_image_base64", rect_evt["rectification"])

            # Verify Tier 1 received 960px rectified page & Tier 2 received 640px rectified page
            self.assertEqual(tier1_received[-1], rect_960_url)
            self.assertEqual(tier2_received_img_urls[-1], rect_640_url)

            done_evt = events[-1][1]
            self.assertEqual(done_evt["status"], "OK")
            # SSE bandwidth optimization: `event: done` carries lightweight `rectification` meta
            # without duplicating ~100KB `rectified_image_base64` already sent in `event: rectified`!
            self.assertNotIn("rectified_image_base64", done_evt)
            self.assertTrue(done_evt["rectification"]["applied"])
            self.assertEqual(done_evt["rectification"]["method"], "opencv_quad")

            # 3) Plain JSON POST -> re-attaches `rectified_image_base64` for 100% non-SSE compatibility!
            req_json = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/v1/scan/detect-page",
                data=json.dumps(
                    {"client_id": "rect_sse_cli", "client_seq_id": 2, "image_base64": TINY_PNG_URL}
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req_json, timeout=5.0) as resp_j:
                self.assertIn("application/json", resp_j.headers.get("Content-Type", ""))
                body_j = json.loads(resp_j.read().decode("utf-8"))
            self.assertEqual(body_j["status"], "OK")
            self.assertEqual(body_j["rectified_image_base64"], rect_960_url)
            self.assertTrue(body_j["rectification"]["applied"])
            self.assertEqual(len(body_j["problems"]), 2)
        finally:
            srv.shutdown()
            srv.server_close()

        # 4) Stage 0 exception MUST gracefully fall back to original image without failing scan
        class _ExplodingRectifier:
            def get_status(self) -> Dict[str, Any]:
                return {"available": True, "onnx_available": False, "model_path": None, "model_present": False, "backend": "err"}

            def rectify_image(self, _raw: Any) -> Dict[str, Any]:
                raise RuntimeError("simulated cv2 crash")

        gw_err = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                gemini_api_key="dummy-key", chunk_stream_transport=fake_chunk_stream
            ),
            local_ocr_detector=_TrackingMissLocalOCR(),
            doc_rectifier=_ExplodingRectifier(),  # type: ignore[arg-type]
        )
        code_fb, res_fb = gw_err.handle_scan_detect_page(
            {"client_id": "rect_fb_cli", "client_seq_id": 1, "image_base64": TINY_PNG_URL}
        )
        self.assertEqual(code_fb, 200)
        self.assertEqual(res_fb["status"], "OK")
        self.assertFalse(res_fb["rectification"]["applied"])
        self.assertNotIn("rectified_image_base64", res_fb)

    def test_07_latest_client_seq_lru_eviction_and_anti_race_preserved(self) -> None:
        gw = PopbookGatewayService()
        self.assertIsInstance(gw.latest_client_seq, OrderedDict)
        self.assertEqual(gw.MAX_CLIENT_SEQ_TRACKED, 4096)

        # Tighten cap on this instance to exercise exact LRU eviction semantics
        gw.MAX_CLIENT_SEQ_TRACKED = 4

        for cid in ("dev_s1", "dev_s2", "dev_s3", "dev_s4"):
            ok, seq = gw._check_and_advance_seq(cid, 5)
            self.assertTrue(ok)
            self.assertEqual(seq, 5)
        self.assertEqual(len(gw.latest_client_seq), 4)

        # Touch `dev_s1` (even with stale seq=2) so `dev_s1` stays hot and `dev_s2` becomes LRU!
        ok_stale, latest_s1 = gw._check_and_advance_seq("dev_s1", 2)
        self.assertFalse(ok_stale)
        self.assertEqual(latest_s1, 5)

        # Insert 5th session `dev_s5` -> must evict `dev_s2` (oldest untouched), keeping size == 4
        ok_5, seq_5 = gw._check_and_advance_seq("dev_s5", 1)
        self.assertTrue(ok_5)
        self.assertEqual(seq_5, 1)
        self.assertEqual(len(gw.latest_client_seq), 4)
        self.assertNotIn("dev_s2", gw.latest_client_seq)
        self.assertIn("dev_s1", gw.latest_client_seq)

        # Anti-race on active `dev_s1` still rejects seq=4 < 5, accepts seq=6
        self.assertEqual(gw._check_and_advance_seq("dev_s1", 4), (False, 5))
        self.assertEqual(gw._check_and_advance_seq("dev_s1", 6), (True, 6))

        # Safari refresh with a new bootId (`dev_s6`) starts cleanly at seq=1 with zero STALE_DISCARDED
        self.assertEqual(gw._check_and_advance_seq("dev_s6", 1), (True, 1))
        self.assertEqual(len(gw.latest_client_seq), 4)

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_08_borderless_white_page_inner_crop_guard_and_dark_desk_passthrough(self) -> None:
        assert cv2 is not None

        def _make_fake_onnx_session(norm_quad: List[Tuple[float, float]]) -> Any:
            hm_h, hm_w = 64, 64
            hms = np.zeros((1, 4, hm_h, hm_w), dtype=np.float32)
            yy, xx = np.mgrid[0:hm_h, 0:hm_w]
            for ch, (nx, ny) in enumerate(norm_quad):
                px, py = nx * hm_w, ny * hm_h
                hms[0, ch] = (0.96 * np.exp(-((xx - px) ** 2 + (yy - py) ** 2) / (2.0 * 2.0**2))).astype(
                    np.float32
                )

            class _FakeIn:
                name = "img"

            class _FakeSess:
                def get_inputs(self) -> List[Any]:
                    return [_FakeIn()]

                def run(self, _o: Any, _f: Dict[str, Any]) -> List[Any]:
                    return [hms]

            return _FakeSess()

        # 1) Clean borderless white digital page (e.g. album 1A P26) with multiple problem boxes inside:
        #    Mock DocAligner mistakenly locks onto an inner ~0.56 area sub-region -> MUST be rejected!
        white_page = _make_clean_math_page_bgr(680, 920)
        # Add boxed inner content panels mimicking textbook exercise cards
        cv2.rectangle(white_page, (60, 160), (620, 440), (180, 210, 235), 3)
        cv2.rectangle(white_page, (60, 480), (620, 740), (220, 195, 175), 3)
        inner_056_quad = [(0.12, 0.16), (0.88, 0.16), (0.88, 0.90), (0.12, 0.90)]  # ~0.562 area ratio

        rect_white = DocumentRectifier(onnx_session=_make_fake_onnx_session(inner_056_quad))
        res_white = rect_white.rectify_image(_encode_bgr_jpeg(white_page))
        self.assertFalse(res_white["applied"], msg=f"Borderless white page must NOT be inner-cropped: {res_white}")
        self.assertEqual(res_white["method"], "none")
        self.assertIsNone(res_white["rectified_image_base64"])

        # 2) Bright white page whose top & bottom 3% edges have colorful headers (only 2 clean white edges),
        #    yet exterior bright paper has printed questions (`ink >= 1.2%`) -> Rule 2 ink-clipping guard MUST reject!
        decorated_white_page = _make_clean_math_page_bgr(680, 920)
        decorated_white_page[:32, :] = (160, 190, 230)  # colored top banner
        decorated_white_page[-32:, :] = (170, 210, 180)  # colored footer banner
        # Dense printed math rows near top & bottom outside the inner 0.45 box
        for y_extra in (62, 92, 815, 855):
            cv2.putText(
                decorated_white_page,
                "Exercise: 12 + 34 = 46, 56 - 18 = 38, 9 x 7 = 63",
                (35, y_extra),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.70,
                (15, 15, 15),
                3,
            )
        inner_045_quad = [(0.14, 0.22), (0.86, 0.22), (0.86, 0.80), (0.14, 0.80)]
        rect_dec = DocumentRectifier(onnx_session=_make_fake_onnx_session(inner_045_quad))
        res_dec = rect_dec.rectify_image(_encode_bgr_jpeg(decorated_white_page))
        self.assertFalse(res_dec["applied"], msg=f"Bright-paper ink-clipping inner quad must be rejected: {res_dec}")
        self.assertEqual(res_dec["method"], "none")

        # 3) Dark desk 20-deg angled photo -> MUST STILL pass through and rectify via `docaligner_onnx`!
        page_bgr = _make_clean_math_page_bgr(520, 700)
        ph, pw = page_bgr.shape[:2]
        cw, ch = 840, 1020
        dark_desk = np.full((ch, cw, 3), (32, 36, 44), dtype=np.uint8)
        dst_quad = np.array(
            [[245.0, 125.0], [690.0, 285.0], [555.0, 895.0], [75.0, 710.0]],
            dtype=np.float32,
        )
        src_quad = np.array(
            [[0.0, 0.0], [float(pw - 1), 0.0], [float(pw - 1), float(ph - 1)], [0.0, float(ph - 1)]],
            dtype=np.float32,
        )
        M = cv2.getPerspectiveTransform(src_quad, dst_quad)
        warped_page = cv2.warpPerspective(page_bgr, M, (cw, ch))
        pmask = np.zeros((ch, cw), dtype=np.uint8)
        cv2.fillConvexPoly(pmask, np.round(dst_quad).astype(np.int32), 255)
        angled_scene = dark_desk.copy()
        angled_scene[pmask == 255] = warped_page[pmask == 255]

        norm_angled = [(float(pt[0]) / cw, float(pt[1]) / ch) for pt in dst_quad]
        rect_dark = DocumentRectifier(onnx_session=_make_fake_onnx_session(norm_angled))
        res_dark = rect_dark.rectify_image(_encode_bgr_jpeg(angled_scene))
        self.assertTrue(res_dark["applied"], msg=f"Dark-desk 20-deg angled photo must pass through: {res_dark}")
        self.assertEqual(res_dark["method"], "docaligner_onnx")
        self.assertGreater(abs(res_dark["skew_angle_deg"]), 15.0)

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_09_stage0b_nested_white_page_inside_laptop_wps_screen(self) -> None:
        assert cv2 is not None
        # Synthesize wide-angle photo of a laptop running WPS PDF:
        # ceiling + curtain top + black laptop bezel + gray WPS canvas & colorful toolbar + white page + purple Dock
        cw, ch = 900, 1100
        scene = np.full((ch, cw, 3), (118, 124, 122), dtype=np.uint8)  # dim ceiling & wall
        # Curtain folds on upper-left
        for x_c in range(20, 260, 28):
            cv2.rectangle(scene, (x_c, 0), (x_c + 12, 290), (88, 92, 96), -1)

        # Black MacBook bezel
        cv2.rectangle(scene, (36, 300), (864, 1070), (22, 24, 28), -1)
        # Laptop screen inner area: gray WPS canvas
        cv2.rectangle(scene, (56, 326), (844, 1046), (168, 170, 174), -1)
        # macOS top menu bar + notch
        cv2.rectangle(scene, (56, 326), (844, 352), (190, 180, 215), -1)
        cv2.rectangle(scene, (390, 326), (510, 352), (18, 18, 22), -1)
        # Colorful WPS ribbon toolbar
        cv2.rectangle(scene, (56, 352), (844, 426), (205, 208, 214), -1)
        for ix in range(80, 810, 56):
            cv2.rectangle(scene, (ix, 370), (ix + 34, 408), (185, 130, 80), -1)
        # Purple macOS Dock at bottom
        cv2.rectangle(scene, (120, 992), (780, 1042), (180, 95, 135), -1)
        for ix in range(145, 760, 48):
            cv2.circle(scene, (ix, 1017), 16, (210, 150, 60), -1)

        # Nested bright white textbook page on right-center of WPS canvas (x=420..780, y=456..946 -> ~17.8% of frame)
        page = _make_clean_math_page_bgr(360, 490)
        scene[456:946, 420:780] = page

        rectifier = DocumentRectifier(model_path="/nonexistent/docaligner.onnx")
        res = rectifier.rectify_image(_encode_bgr_jpeg(scene))

        self.assertTrue(res["applied"], msg=f"Stage 0B must extract nested white page: {res}")
        self.assertIn("inner_page", res["method"])
        self.assertLess(res["crop_area_ratio"], 0.35)

        out_bytes = base64.b64decode(res["rectified_image_base64"].split(",", 1)[1])
        out_bgr = cv2.imdecode(np.frombuffer(out_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
        self.assertIsNotNone(out_bgr)
        out_gray = cv2.cvtColor(out_bgr, cv2.COLOR_BGR2GRAY)
        # Ceiling, bezel, gray WPS canvas, and purple Dock are trimmed away -> bright clean worksheet
        self.assertGreater(float(np.mean(out_gray)), 205.0)
        self.assertGreater(float(np.mean(out_gray < 140)), 0.008)

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_10_stage25_smart_content_crop_remapping_and_sse_done_integration(self) -> None:
        assert cv2 is not None
        # Wide shot matching the 09:49 layout: problems clustered in [0.49..0.80, 0.54..0.85]
        cw, ch = 800, 1000
        scene = np.full((ch, cw, 3), (125, 130, 128), dtype=np.uint8)  # ceiling
        cv2.rectangle(scene, (20, 400), (780, 960), (175, 178, 182), -1)  # gray WPS screen
        cv2.rectangle(scene, (20, 915), (780, 995), (165, 85, 130), -1)  # purple Dock
        # White textbook page covering [0.46..0.84, 0.50..0.89]
        px1, py1, px2, py2 = int(0.46 * cw), int(0.50 * ch), int(0.84 * cw), int(0.89 * ch)
        scene[py1:py2, px1:px2] = _make_clean_math_page_bgr(px2 - px1, py2 - py1)
        scene_b64 = "data:image/jpeg;base64," + base64.b64encode(_encode_bgr_jpeg(scene)).decode("ascii")

        problems = [
            {"index": 1, "label": "第1题", "bbox": [0.49, 0.54, 0.80, 0.61], "stem_preview": "看图列算式"},
            {"index": 2, "label": "第2题", "bbox": [0.49, 0.62, 0.79, 0.70], "stem_preview": "说一说 3+2=5"},
            {"index": 3, "label": "第3题", "bbox": [0.49, 0.71, 0.78, 0.77], "stem_preview": "数一数填一填"},
            {"index": 4, "label": "第4题", "bbox": [0.49, 0.78, 0.80, 0.85], "stem_preview": "5+2= 6-1= 4-2="},
        ]

        rectifier = DocumentRectifier(model_path="/nonexistent/docaligner.onnx")
        res25 = rectifier.crop_to_detected_problems(scene_b64, problems)
        self.assertIsNotNone(res25)
        assert res25 is not None
        self.assertTrue(res25["applied"])
        self.assertEqual(res25["rectification"]["method"], "smart_content_crop")
        cx1, cy1, cx2, cy2 = res25["crop_box"]
        self.assertTrue(0.40 <= cx1 <= 0.48, msg=f"Unexpected cx1={cx1}")
        self.assertTrue(0.81 <= cx2 <= 0.90, msg=f"Unexpected cx2={cx2}")
        self.assertTrue(0.44 <= cy1 <= 0.52, msg=f"Unexpected cy1={cy1}")
        self.assertTrue(0.86 <= cy2 <= 0.94, msg=f"Unexpected cy2={cy2}")

        # Verify exact 1:1 coordinate remapping formula for every box
        rcw, rch = cx2 - cx1, cy2 - cy1
        for orig_p, new_p in zip(problems, res25["remapped_problems"]):
            ox1, oy1, ox2, oy2 = orig_p["bbox"]
            nx1, ny1, nx2, ny2 = new_p["bbox"]
            self.assertAlmostEqual(nx1, (ox1 - cx1) / rcw, places=3)
            self.assertAlmostEqual(ny1, (oy1 - cy1) / rch, places=3)
            self.assertAlmostEqual(nx2, (ox2 - cx1) / rcw, places=3)
            self.assertAlmostEqual(ny2, (oy2 - cy1) / rch, places=3)
            self.assertTrue(0.02 <= nx1 < nx2 <= 0.98)
            self.assertTrue(0.02 <= ny1 < ny2 <= 0.98)

        # End-to-end SSE test: Stage 0 no-op -> Tier 2 emits 4 clustered boxes -> Stage 2.5 fires in `done`!
        class _Stage0NoopRealStage25(DocumentRectifier):
            def rectify_image(self, _raw: Any) -> Dict[str, Any]:
                return {
                    "applied": False,
                    "method": "none",
                    "quad": None,
                    "skew_angle_deg": 0.0,
                    "crop_area_ratio": 1.0,
                    "output_width": cw,
                    "output_height": ch,
                    "latency_ms": 2.0,
                    "rectified_image_base64": None,
                    "rectified_detect_base64": None,
                }

        def fake_wide_stream(
            url: str,
            headers: Dict[str, str],
            payload: Dict[str, Any],
            chunk_timeout: float,
            total_timeout: float,
        ) -> Iterator[Tuple[str, int, int]]:
            yield json.dumps({"status": "OK", "problems": problems}, ensure_ascii=False), 320, 140

        gw = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                gemini_api_key="dummy-key", chunk_stream_transport=fake_wide_stream
            ),
            local_ocr_detector=LocalOCRPageDetector(ocr_engine=lambda _img: ([], [])),
            doc_rectifier=_Stage0NoopRealStage25(model_path="/nonexistent/docaligner.onnx"),
        )
        srv = create_http_server("127.0.0.1", 0, gateway=gw)
        port = srv.server_address[1]
        th = threading.Thread(target=srv.serve_forever, daemon=True)
        th.start()
        try:
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/v1/scan/detect-page?stream=1",
                data=json.dumps(
                    {"client_id": "s25_cli", "client_seq_id": 1, "image_base64": scene_b64}
                ).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=5.0) as resp:
                raw_sse = resp.read().decode("utf-8")

            evts: List[Tuple[str, Dict[str, Any]]] = []
            for block in raw_sse.strip().split("\n\n"):
                if not block.strip():
                    continue
                ev = "message"
                dl = []
                for ln in block.splitlines():
                    if ln.startswith("event:"):
                        ev = ln[6:].strip()
                    elif ln.startswith("data:"):
                        dl.append(ln[5:].strip())
                if dl:
                    evts.append((ev, json.loads("\n".join(dl))))

            self.assertEqual(evts[-1][0], "done")
            done = evts[-1][1]
            self.assertEqual(done["status"], "OK")
            self.assertTrue(done["rectification"]["applied"])
            self.assertEqual(done["rectification"]["method"], "smart_content_crop")
            self.assertTrue(str(done.get("rectified_image_base64") or "").startswith("data:image/jpeg;base64,"))
            # All 4 problems in `done` are remapped to fill the tightly cropped page!
            remapped_union_w = max(p["bbox"][2] for p in done["problems"]) - min(
                p["bbox"][0] for p in done["problems"]
            )
            self.assertGreater(remapped_union_w, 0.60)
        finally:
            srv.shutdown()
            srv.server_close()

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_11_stage25_skips_already_full_frame_page(self) -> None:
        assert cv2 is not None
        flat_page = _make_clean_math_page_bgr(760, 960)
        page_b64 = "data:image/jpeg;base64," + base64.b64encode(_encode_bgr_jpeg(flat_page)).decode("ascii")
        # Problems already cover 75.6% of the frame with <= 8% margins
        full_problems = [
            {"index": 1, "label": "第1题", "bbox": [0.05, 0.08, 0.95, 0.34], "stem_preview": "第1题"},
            {"index": 2, "label": "第2题", "bbox": [0.05, 0.37, 0.95, 0.64], "stem_preview": "第2题"},
            {"index": 3, "label": "第3题", "bbox": [0.05, 0.67, 0.95, 0.92], "stem_preview": "第3题"},
        ]
        rectifier = DocumentRectifier(model_path="/nonexistent/docaligner.onnx")
        self.assertIsNone(rectifier.crop_to_detected_problems(page_b64, full_problems))

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_12_scan_enhancement_snow_white_color_preservation_and_clean_gate(self) -> None:
        assert cv2 is not None
        # 1) Clean pure-white digital PDF page MUST be skipped by `_needs_scan_enhancement`
        clean_bgr = _make_clean_math_page_bgr(640, 860)
        clean_rgb = cv2.cvtColor(clean_bgr, cv2.COLOR_BGR2RGB)
        self.assertFalse(_needs_scan_enhancement(clean_rgb))
        out_clean, enh_clean = enhance_document_scan(clean_rgb, respect_clean_gate=True)
        self.assertFalse(enh_clean)
        self.assertIs(out_clean, clean_rgb)

        # 2) Dim shadowed laptop-screen photo with cool-blue tint + vivid red apple illustration
        h, w = 800, 620
        page_rgb = np.full((h, w, 3), (176, 184, 198), dtype=np.uint8)  # dim gray-blue screen cast
        # Diagonal uneven lighting gradient (vignette / lamp shadow from bottom-left to top-right)
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        illum = 0.78 + 0.28 * ((xx / w) * 0.6 + (1.0 - yy / h) * 0.4)
        page_rgb = np.clip(page_rgb.astype(np.float32) * illum[:, :, None], 0, 255).astype(np.uint8)

        # Draw printed math equations (dark gray on dim paper)
        for idx in range(5):
            cv2.putText(
                page_rgb,
                f"{idx + 1}. Calculate: {12 + idx} + {23 + idx} = [  ]",
                (42, 340 + idx * 78),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.72,
                (55, 58, 65),
                2,
                cv2.LINE_AA,
            )
        # Draw vivid red apple + green leaf illustration (must stay vividly colorful!)
        cv2.circle(page_rgb, (190, 175), 52, (205, 48, 42), -1)  # red apple in RGB
        cv2.ellipse(page_rgb, (215, 118), (22, 10), -25, 0, 360, (48, 158, 62), -1)  # green leaf

        self.assertTrue(_needs_scan_enhancement(page_rgb))
        enhanced_rgb, applied = enhance_document_scan(page_rgb, respect_clean_gate=True)
        self.assertTrue(applied)

        # Paper background lifted cleanly to snow white (p90(L) >= 242) with neutral white balance
        lab_before = cv2.cvtColor(page_rgb, cv2.COLOR_RGB2LAB)
        lab_after = cv2.cvtColor(enhanced_rgb, cv2.COLOR_RGB2LAB)
        self.assertLess(float(np.percentile(lab_before[:, :, 0], 90)), 215.0)
        self.assertGreaterEqual(float(np.percentile(lab_after[:, :, 0], 90)), 242.0)

        # Text contrast improved significantly (paper-to-dark-ink dynamic range widens sharply)
        text_band_before = lab_before[315:700, 35:580, 0]
        text_band_after = lab_after[315:700, 35:580, 0]
        before_contrast = float(np.percentile(text_band_before, 90) - np.percentile(text_band_before, 0.5))
        after_contrast = float(np.percentile(text_band_after, 90) - np.percentile(text_band_after, 0.5))
        self.assertGreater(after_contrast, before_contrast + 45.0)

        # Red apple stays vividly red (NOT bleached into B&W / gray!)
        apple_patch = enhanced_rgb[155:195, 170:210]
        mean_r = float(np.mean(apple_patch[:, :, 0]))
        mean_g = float(np.mean(apple_patch[:, :, 1]))
        mean_b = float(np.mean(apple_patch[:, :, 2]))
        self.assertGreater(mean_r - mean_g, 70.0, msg=f"Red apple lost redness: RGB=({mean_r},{mean_g},{mean_b})")
        self.assertGreater(mean_r - mean_b, 70.0)

        # Highlight paper pixels lost their cool-blue screen cast (near-neutral a,b ~ 128)
        hi_mask = lab_after[:, :, 0] >= 240
        da_after = lab_after[:, :, 1][hi_mask].astype(np.float32) - 128.0
        db_after = lab_after[:, :, 2][hi_mask].astype(np.float32) - 128.0
        self.assertLess(float(np.median(np.sqrt(da_after * da_after + db_after * db_after))), 4.0)

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_13_client_rectified_skips_outer_crop_and_enhances_via_api(self) -> None:
        assert cv2 is not None
        # Simulate a dim gray pre-warped worksheet sent by the mobile live-camera quad cropper
        page_bgr = _make_clean_math_page_bgr(620, 820)
        dim_bgr = np.clip(page_bgr.astype(np.float32) * 0.78, 0, 255).astype(np.uint8)
        # Add mild blue tint typical of screen capture
        dim_bgr[:, :, 0] = np.clip(dim_bgr[:, :, 0].astype(np.int16) + 12, 0, 255).astype(np.uint8)
        dim_b64 = "data:image/jpeg;base64," + base64.b64encode(_encode_bgr_jpeg(dim_bgr)).decode("ascii")

        outer_crop_calls = 0

        class _SpyRectifier(DocumentRectifier):
            def _detect_quad_docaligner(self, rgb: Any) -> Any:
                nonlocal outer_crop_calls
                outer_crop_calls += 1
                return super()._detect_quad_docaligner(rgb)

            def _detect_quad_opencv(self, rgb: Any) -> Any:
                nonlocal outer_crop_calls
                outer_crop_calls += 1
                return super()._detect_quad_opencv(rgb)

        rect = _SpyRectifier(model_path="/nonexistent/docaligner.onnx")
        res = rect.rectify_image(dim_b64, client_rectified=True, enhance_scan=True)
        self.assertEqual(outer_crop_calls, 0, msg="client_rectified=True MUST skip Stage 0A outer cropping!")
        self.assertTrue(res["applied"])
        self.assertTrue(res["enhanced"])
        self.assertEqual(res["method"], "client_quad+enhance")
        self.assertTrue(str(res["rectified_image_base64"]).startswith("data:image/jpeg;base64,"))

        # Verify `/api/v1/scan/detect-page` forwards `client_rectified` & `enhance_scan` and exposes `enhanced`
        def fake_full_stream(*_args: Any, **_kwargs: Any) -> Iterator[Tuple[str, int, int]]:
            yield (
                json.dumps(
                    {
                        "status": "OK",
                        "problems": [
                            {"label": "第1题", "bbox": [50, 80, 950, 460], "stem_preview": "12+25=37"},
                            {"label": "第2题", "bbox": [50, 500, 950, 920], "stem_preview": "7○3,2>□"},
                        ],
                    },
                    ensure_ascii=False,
                ),
                310,
                90,
            )

        gw = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                gemini_api_key="dummy-key", chunk_stream_transport=fake_full_stream
            ),
            local_ocr_detector=LocalOCRPageDetector(ocr_engine=lambda _img: ([], [])),
            doc_rectifier=_SpyRectifier(model_path="/nonexistent/docaligner.onnx"),
        )
        code, body = gw.handle_scan_detect_page(
            {
                "client_id": "cli_rect_test",
                "client_seq_id": 1,
                "image_base64": dim_b64,
                "client_rectified": True,
                "enhance_scan": True,
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["status"], "OK")
        self.assertEqual(outer_crop_calls, 0)
        self.assertTrue(body["rectification"]["applied"])
        self.assertTrue(body["rectification"]["enhanced"])
        self.assertEqual(body["rectification"]["method"], "client_quad+enhance")
        self.assertTrue(str(body.get("rectified_image_base64") or "").startswith("data:image/jpeg;base64,"))

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_14_dual_axis_deskew_and_deshear_illustrated_page_under_1deg(self) -> None:
        assert cv2 is not None
        # Synthesize a realistic cartoon-illustrated elementary math page (like Grade 2 P5)
        w, h = 640, 860
        page = np.full((h, w, 3), 248, dtype=np.uint8)
        # Page vertical left/right margins + boxed arithmetic problems (strong H & V cues)
        cv2.rectangle(page, (44, 48), (w - 44, h - 48), (150, 150, 150), 2)
        cv2.putText(page, "UNIT 1 COMPARE & ADD", (85, 96), cv2.FONT_HERSHEY_SIMPLEX, 0.85, (28, 28, 28), 2)
        # Two vertical boxed workspaces (like 26+17= and 9+38=)
        cv2.rectangle(page, (110, 125), (305, 325), (65, 65, 65), 2)
        cv2.rectangle(page, (335, 125), (530, 325), (65, 65, 65), 2)
        cv2.putText(page, "26 + 17 =", (130, 175), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (20, 20, 20), 2)
        cv2.putText(page, "9 + 38 =", (360, 175), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (20, 20, 20), 2)
        # Horizontal divider + 4 arithmetic pills row
        cv2.line(page, (75, 365), (w - 75, 365), (80, 80, 80), 2)
        for idx, eq in enumerate(["27+24=", "35+15=", "69-11=", "38+19="]):
            bx = 78 + idx * 124
            cv2.rectangle(page, (bx, 395), (bx + 112, 442), (75, 75, 75), 2)
            cv2.putText(page, eq, (bx + 10, 428), cv2.FONT_HERSHEY_SIMPLEX, 0.58, (25, 25, 25), 2)
        # 3 large green cartoon trees (previously broke pure morphological deskew)
        for tx in (155, 320, 485):
            cv2.circle(page, (tx, 545), 52, (130, 215, 110), -1)
            cv2.circle(page, (tx - 26, 565), 34, (130, 215, 110), -1)
            cv2.circle(page, (tx + 26, 565), 34, (130, 215, 110), -1)
            cv2.rectangle(page, (tx - 9, 595), (tx + 9, 665), (90, 60, 35), -1)
            cv2.putText(page, "47+6", (tx - 28, 555), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (25, 25, 25), 2)
        # Bottom text rows
        cv2.putText(page, "4. 43 beads + 19 beads + 38 beads = ?", (85, 725), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (25, 25, 25), 2)
        cv2.putText(page, "Answer: 70 beads make one necklace.", (85, 770), cv2.FONT_HERSHEY_SIMPLEX, 0.65, (25, 25, 25), 2)

        # Apply BOTH -6.0 deg vertical shear AND -5.0 deg horizontal tilt (simulating angled screen shot)
        # Step A: forward shear x' = x + tan(+6 deg) * (y - cy) so vertical edges lean by +6 deg
        sh = math.tan(math.radians(6.0))
        cy = h * 0.5
        pad_s = int(math.ceil(abs(sh) * h * 0.5)) + 30
        M_shear = np.array([[1.0, sh, -sh * cy + pad_s], [0.0, 1.0, 0.0]], dtype=np.float32)
        sheared = cv2.warpAffine(
            page,
            M_shear,
            (w + 2 * pad_s, h),
            flags=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=(248, 248, 248),
        )
        # Step B: rotate by +5.0 deg in cv2 convention so text lines slope UP-RIGHT at -5.0 deg!
        sh_h, sh_w = sheared.shape[:2]
        M_rot = cv2.getRotationMatrix2D((sh_w * 0.5, sh_h * 0.5), +5.0, 1.0)
        distorted = cv2.warpAffine(
            sheared,
            M_rot,
            (sh_w, sh_h),
            flags=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=(248, 248, 248),
        )
        distorted_rgb = cv2.cvtColor(distorted, cv2.COLOR_BGR2RGB)

        rect = DocumentRectifier(model_path="/nonexistent/docaligner.onnx")
        out_rgb, info = rect.deskew_and_deshear_rgb(distorted_rgb, allow_deshear=True)
        self.assertTrue(info["applied"])
        self.assertAlmostEqual(info["h_angle_deg"], -5.0, delta=1.0)
        self.assertAlmostEqual(info["v_shear_deg"], 6.0, delta=1.5)

        # Independently verify residual horizontal & vertical angles on the straightened output (< 0.8 H / < 1.0 V)
        gray_out = cv2.cvtColor(out_rgb, cv2.COLOR_RGB2GRAY)
        edges_out = cv2.Canny(cv2.GaussianBlur(gray_out, (3, 3), 0), 40, 120)
        lines = cv2.HoughLinesP(
            edges_out,
            1.0,
            math.pi / 360.0,
            threshold=45,
            minLineLength=60,
            maxLineGap=8,
        )
        self.assertIsNotNone(lines)
        h_res: List[float] = []
        v_res: List[float] = []
        for x1, y1, x2, y2 in lines.reshape(-1, 4):
            dx, dy = float(x2 - x1), float(y2 - y1)
            if abs(dx) >= abs(dy):
                if dx < 0:
                    dx, dy = -dx, -dy
                ang = math.degrees(math.atan2(dy, dx))
                if abs(ang) <= 15.0:
                    h_res.append(ang)
            else:
                if dy < 0:
                    dx, dy = -dx, -dy
                ang = math.degrees(math.atan2(dx, dy))
                if abs(ang) <= 15.0:
                    v_res.append(ang)
        self.assertGreaterEqual(len(h_res), 4)
        self.assertGreaterEqual(len(v_res), 4)
        self.assertLess(abs(float(np.median(h_res))), 0.8, msg=f"Residual H tilt too large: {np.median(h_res)}")
        self.assertLess(abs(float(np.median(v_res))), 1.0, msg=f"Residual V shear too large: {np.median(v_res)}")
        self.assertIsNone(rect._detect_skew_angle_opencv(out_rgb))
        self.assertIsNone(rect._detect_vertical_shear_opencv(out_rgb))

        # Regression guard: very narrow strip (200x40, short side < 64px) must safely no-op without broadcast ValueError
        narrow_rgb = np.full((40, 200, 3), 245, dtype=np.uint8)
        cv2.line(narrow_rgb, (10, 20), (190, 25), (20, 20, 20), 2)
        self.assertIsNone(rect._detect_skew_angle_radon(narrow_rgb))
        self.assertIsNone(rect._detect_skew_angle_morph(narrow_rgb))
        narrow_out, narrow_info = rect.deskew_and_deshear_rgb(narrow_rgb, allow_deshear=True)
        self.assertFalse(narrow_info["applied"])
        self.assertEqual(narrow_out.shape, (40, 200, 3))

    def test_15_estimate_ocr_text_skew_angle_tilted_and_level(self) -> None:
        # Build 6 realistic RapidOCR 4-point polygons tilted at -4.2 deg (up-right)
        ang_rad = math.radians(-4.2)
        cos_a, sin_a = math.cos(ang_rad), math.sin(ang_rad)

        def _make_poly(x0: float, y0: float, w: float, h: float) -> List[List[float]]:
            tl = [x0, y0]
            tr = [x0 + w * cos_a, y0 + w * sin_a]
            br = [tr[0] - h * sin_a, tr[1] + h * cos_a]
            bl = [x0 - h * sin_a, y0 + h * cos_a]
            return [tl, tr, br, bl]

        raw_tilted = (
            [
                [_make_poly(60, 120, 260, 24), "男孩们摘得多还是女孩们摘得多？", 0.97],
                [_make_poly(80, 210, 120, 22), "26 + 17 =", 0.96],
                [_make_poly(260, 200, 120, 22), "9 + 38 =", 0.96],
                [_make_poly(70, 380, 190, 22), "用竖式算一算。", 0.95],
                [_make_poly(70, 440, 320, 22), "27+24= 35+15= 69-11= 38+19=", 0.94],
                [_make_poly(90, 620, 280, 24), "哪两袋珠子合起来够穿一条项链？", 0.96],
                # Tiny single digit should be ignored without corrupting median
                [[[580, 600], [592, 600], [592, 616], [580, 616]], "5", 0.90],
            ],
            [0.12],
        )
        norm_lines = normalize_rapidocr_output(raw_tilted, img_width=640, img_height=860)
        self.assertEqual(len(norm_lines), 7)
        self.assertIn("poly", norm_lines[0])
        self.assertEqual(norm_lines[0]["poly_img_size"], [640, 860])

        est = estimate_ocr_text_skew_angle(norm_lines)
        self.assertIsNotNone(est)
        self.assertAlmostEqual(float(est), -4.2, delta=0.25)

        # Raw RapidOCR tuple input works directly too
        est_raw = estimate_ocr_text_skew_angle(raw_tilted)
        self.assertIsNotNone(est_raw)
        self.assertAlmostEqual(float(est_raw), -4.2, delta=0.25)

        # Level 0.0 deg lines -> must return None (below 1.5 deg threshold)
        level_lines = [
            {"t": f"line {i}", "b": [0.1, 0.1 + i * 0.12, 0.7, 0.14 + i * 0.12], "poly": [[64, 80 + i * 90], [448, 80 + i * 90], [448, 108 + i * 90], [64, 108 + i * 90]]}
            for i in range(6)
        ]
        self.assertIsNone(estimate_ocr_text_skew_angle(level_lines))

        # High-variance conflicting angles -> IQR > 3.2 deg -> must return None
        chaotic_lines = [
            {"t": "a", "poly": [[50, 100], [250, 100], [250, 124], [50, 124]]},
            {"t": "b", "poly": [[50, 200], [250, 165], [250, 189], [50, 224]]},
            {"t": "c", "poly": [[50, 300], [250, 335], [250, 359], [50, 324]]},
            {"t": "d", "poly": [[50, 400], [250, 360], [250, 384], [50, 424]]},
        ]
        self.assertIsNone(estimate_ocr_text_skew_angle(chaotic_lines))

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_16_detect_screen_toolbar_crop_bounds_trims_wps_and_statusbar(self) -> None:
        assert cv2 is not None
        ocr_lines = [
            {"t": "增强文本", "b": [0.02, 0.04, 0.14, 0.09], "c": 0.96},
            {"t": "高清化", "b": [0.18, 0.04, 0.27, 0.09], "c": 0.95},
            {"t": "去手写字", "b": [0.29, 0.04, 0.39, 0.09], "c": 0.95},
            {"t": "纠偏矫正", "b": [0.41, 0.04, 0.51, 0.09], "c": 0.96},
            {"t": "识别文字", "b": [0.64, 0.04, 0.74, 0.09], "c": 0.97},
            {"t": "男孩们摘得多还是女孩们摘得多？", "b": [0.16, 0.16, 0.78, 0.20], "c": 0.98},
            {"t": "27+24= 35+15= 69-11= 38+19=", "b": [0.14, 0.48, 0.88, 0.54], "c": 0.95},
            {"t": "本地备份开", "b": [0.02, 0.95, 0.16, 0.985], "c": 0.93},
        ]
        problems = [
            {"index": 1, "label": "第1题", "bbox": [0.08, 0.15, 0.92, 0.42], "stem_preview": "26+17= 9+38="},
            {"index": 2, "label": "第2题", "bbox": [0.08, 0.46, 0.92, 0.90], "stem_preview": "27+24= 35+15="},
        ]
        bounds = detect_screen_toolbar_crop_bounds(ocr_lines, problem_boxes=problems)
        self.assertIsNotNone(bounds)
        assert bounds is not None
        self.assertGreaterEqual(bounds["trim_top"], 0.09)
        self.assertLess(bounds["trim_top"], 0.15)
        self.assertLessEqual(bounds["trim_bottom"], 0.95)
        self.assertGreater(bounds["trim_bottom"], 0.90)

        # Even though problems span >62% area (union_area = 0.84*0.75 = 0.63), forced_trim_bounds triggers trim!
        page_bgr = _make_clean_math_page_bgr(620, 860)
        page_rgb = cv2.cvtColor(page_bgr, cv2.COLOR_BGR2RGB)
        rect = DocumentRectifier(model_path="/nonexistent/docaligner.onnx")
        res = rect.crop_to_detected_problems(
            page_rgb,
            problems,
            prev_rectification={"applied": True, "enhanced": True, "method": "client_quad+enhance"},
            enhance_scan=False,
            forced_trim_bounds=bounds,
        )
        self.assertIsNotNone(res)
        assert res is not None
        self.assertTrue(res["applied"])
        self.assertIn("toolbar_trim", res["rectification"]["method"])
        # Crop box removed top toolbar and bottom status bar cleanly, keeping full width
        cx1, cy1, cx2, cy2 = res["crop_box"]
        self.assertAlmostEqual(cx1, 0.0, delta=0.01)
        self.assertAlmostEqual(cx2, 1.0, delta=0.01)
        self.assertGreaterEqual(cy1, 0.09)
        self.assertLessEqual(cy2, 0.95)
        # 1:1 box remapping integrity
        for orig_p, new_p in zip(problems, res["remapped_problems"]):
            ox1, oy1, ox2, oy2 = orig_p["bbox"]
            nx1, ny1, nx2, ny2 = new_p["bbox"]
            self.assertAlmostEqual(nx1, ox1, delta=0.01)
            self.assertAlmostEqual(ny1, (oy1 - cy1) / (cy2 - cy1), delta=0.01)
            self.assertAlmostEqual(ny2, (oy2 - cy1) / (cy2 - cy1), delta=0.01)

        # Clean math page mentioning "工具" inside a problem must NOT falsely trim!
        clean_ocr = [
            {"t": "1. 小明买画图工具花了12元，还剩8元", "b": [0.10, 0.14, 0.85, 0.19], "c": 0.98},
            {"t": "2. 计算 25 + 17 =", "b": [0.10, 0.45, 0.55, 0.50], "c": 0.98},
        ]
        self.assertIsNone(detect_screen_toolbar_crop_bounds(clean_ocr, problem_boxes=problems))

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_17_api_closed_loop_ocr_deskew_reocr_and_toolbar_trim_e2e(self) -> None:
        assert cv2 is not None
        import tempfile
        from pathlib import Path

        # Build a clean worksheet image (Stage 0 returns no-op so we specifically exercise
        # the RapidOCR closed-loop tilt detection -> straighten_image_with_angle -> re-OCR -> toolbar trim loop!)
        page_bgr = _make_clean_math_page_bgr(620, 840)
        page_b64 = "data:image/jpeg;base64," + base64.b64encode(_encode_bgr_jpeg(page_bgr)).decode("ascii")

        ang_rad = math.radians(-4.5)
        cos_a, sin_a = math.cos(ang_rad), math.sin(ang_rad)

        def _tilted_poly(x0: float, y0: float, w: float, h: float) -> List[List[float]]:
            tr = [x0 + w * cos_a, y0 + w * sin_a]
            br = [tr[0] - h * sin_a, tr[1] + h * cos_a]
            bl = [x0 - h * sin_a, y0 + h * cos_a]
            return [[x0, y0], tr, br, bl]

        def _level_poly(x0: float, y0: float, w: float, h: float) -> List[List[float]]:
            return [[x0, y0], [x0 + w, y0], [x0 + w, y0 + h], [x0, y0 + h]]

        ocr_calls: List[int] = []

        def fake_ocr_engine(img_input: Any) -> Tuple[List[Any], List[float]]:
            call_no = len(ocr_calls) + 1
            ocr_calls.append(call_no)
            if isinstance(img_input, np.ndarray) and img_input.ndim >= 2:
                ih, iw = float(img_input.shape[0]), float(img_input.shape[1])
            else:
                iw, ih = 472.0, 640.0

            def _tpoly(nx: float, ny: float, nw: float, nh: float) -> List[List[float]]:
                return _tilted_poly(nx * iw, ny * ih, nw * iw, nh * ih)

            def _lpoly(nx: float, ny: float, nw: float, nh: float) -> List[List[float]]:
                return _level_poly(nx * iw, ny * ih, nw * iw, nh * ih)

            if call_no == 1:
                # Pass 1: -4.5 deg tilted polygons + WPS toolbar at top
                return (
                    [
                        [_tpoly(0.04, 0.03, 0.18, 0.03), "增强文本", 0.96],
                        [_tpoly(0.24, 0.02, 0.16, 0.03), "高清化", 0.96],
                        [_tpoly(0.42, 0.01, 0.18, 0.03), "纠偏矫正", 0.96],
                        [_tpoly(0.12, 0.18, 0.60, 0.035), "男孩们摘得多还是女孩们摘得多？", 0.98],
                        [_tpoly(0.16, 0.28, 0.24, 0.03), "26 + 17 =", 0.97],
                        [_tpoly(0.45, 0.27, 0.23, 0.03), "9 + 38 =", 0.97],
                        [_tpoly(0.12, 0.51, 0.70, 0.035), "27+24= 35+15= 69-11= 38+19=", 0.96],
                        [_tpoly(0.12, 0.76, 0.66, 0.035), "哪两袋珠子合起来够穿一条项链？", 0.96],
                    ],
                    [0.05],
                )
            # Pass 2 (after closed-loop straightening): level 0.0 deg polygons + WPS toolbar still at top
            return (
                [
                    [_lpoly(0.04, 0.03, 0.18, 0.03), "增强文本", 0.96],
                    [_lpoly(0.24, 0.03, 0.16, 0.03), "高清化", 0.96],
                    [_lpoly(0.42, 0.03, 0.18, 0.03), "纠偏矫正", 0.96],
                    [_lpoly(0.12, 0.18, 0.60, 0.035), "男孩们摘得多还是女孩们摘得多？", 0.98],
                    [_lpoly(0.16, 0.28, 0.24, 0.03), "26 + 17 =", 0.97],
                    [_lpoly(0.45, 0.28, 0.23, 0.03), "9 + 38 =", 0.97],
                    [_lpoly(0.12, 0.51, 0.70, 0.035), "27+24= 35+15= 69-11= 38+19=", 0.96],
                    [_lpoly(0.12, 0.76, 0.66, 0.035), "哪两袋珠子合起来够穿一条项链？", 0.96],
                ],
                [0.05],
            )

        with tempfile.TemporaryDirectory() as tmpdir:
            idx_path = Path(tmpdir) / "textbook_page_index.json"
            idx_payload = {
                "pages": [
                    {
                        "page_id": "bsdb_2a_p5",
                        "page_label": "北师大版 二年级上册 P5",
                        "lines": [
                            {"t": "男孩们摘得多还是女孩们摘得多？", "b": [0.12, 0.18, 0.72, 0.22]},
                            {"t": "26 + 17 =", "b": [0.16, 0.28, 0.40, 0.32]},
                            {"t": "9 + 38 =", "b": [0.45, 0.28, 0.68, 0.32]},
                            {"t": "27+24= 35+15= 69-11= 38+19=", "b": [0.12, 0.51, 0.82, 0.56]},
                            {"t": "哪两袋珠子合起来够穿一条项链？", "b": [0.12, 0.76, 0.78, 0.80]},
                        ],
                        "items": [
                            {"id": "p5_q1", "label": "第1题", "bbox": [0.08, 0.16, 0.90, 0.45], "stem_preview": "男孩们摘得多还是女孩们摘得多？26+17= 9+38="},
                            {"id": "p5_q2", "label": "第2题", "bbox": [0.08, 0.48, 0.90, 0.62], "stem_preview": "27+24= 35+15= 69-11= 38+19="},
                            {"id": "p5_q4", "label": "第3题", "bbox": [0.08, 0.72, 0.90, 0.92], "stem_preview": "哪两袋珠子合起来够穿一条项链？"},
                        ],
                    }
                ]
            }
            idx_path.write_text(json.dumps(idx_payload, ensure_ascii=False), encoding="utf-8")

            local_det = LocalOCRPageDetector(index_path=idx_path, ocr_engine=fake_ocr_engine)
            gw = PopbookGatewayService(
                live_3d_generator=Live3DSceneGenerator(gemini_api_key=""),
                local_ocr_detector=local_det,
                doc_rectifier=DocumentRectifier(model_path="/nonexistent/docaligner.onnx"),
            )

            events = list(
                gw.iter_scan_detect_page_sse(
                    {
                        "client_id": "cli_closed_loop_ocr",
                        "client_seq_id": 1,
                        "image_base64": page_b64,
                        "client_rectified": False,
                        "enhance_scan": False,
                    }
                )
            )

        self.assertEqual(len(ocr_calls), 2, msg=f"Expected 2 RapidOCR calls (tilt detect + post-straighten re-OCR), got {ocr_calls}")
        rect_evts = [data for evt, data in events if evt == "rectified"]
        self.assertGreaterEqual(len(rect_evts), 1, msg="Closed-loop OCR deskew MUST push an updated `event: rectified` immediately!")
        self.assertIn("ocr_deskew", rect_evts[-1]["rectification"]["method"])
        self.assertTrue(str(rect_evts[-1].get("rectified_image_base64") or "").startswith("data:image/jpeg;base64,"))
        evt_names = [evt for evt, _ in events]
        self.assertLess(evt_names.index("rectified"), evt_names.index("done"))

        done_evts = [data for evt, data in events if evt == "done"]
        self.assertEqual(len(done_evts), 1)
        done = done_evts[0]
        self.assertEqual(done["status"], "OK")
        self.assertFalse(done["telemetry"]["vlm_called"])
        self.assertEqual(done["page_label"], "北师大版 二年级上册 P5")
        self.assertEqual(len(done["problems"]), 3)
        # `event: done` MUST carry the freshly toolbar-trimmed image (Stage 2.5)!
        self.assertTrue(
            str(done.get("rectified_image_base64") or "").startswith("data:image/jpeg;base64,"),
            msg="Stage 2.5 toolbar trim MUST emit fresh rectified_image_base64 in event: done!",
        )
        self.assertTrue(done["rectification"]["applied"])
        self.assertIn("ocr_deskew", done["rectification"]["method"])
        self.assertIn("toolbar_trim", done["rectification"]["method"])
        self.assertAlmostEqual(done["rectification"]["skew_angle_deg"], -4.5, delta=0.3)
        for p in done["problems"]:
            x1, y1, x2, y2 = p["bbox"]
            self.assertTrue(0.0 <= x1 < x2 <= 1.0 and 0.0 <= y1 < y2 <= 1.0)

        # Also verify non-streaming `handle_scan_detect_page` re-attaches the latest closed-loop
        # `event: rectified` image when no toolbar/Stage 2.5 crop fires in `done` (zero duplication in SSE, 100% compat in JSON)
        ocr_calls_no_tb: List[int] = []

        def fake_ocr_no_toolbar(img_input: Any) -> Tuple[List[Any], List[float]]:
            c_no = len(ocr_calls_no_tb) + 1
            ocr_calls_no_tb.append(c_no)
            if isinstance(img_input, np.ndarray) and img_input.ndim >= 2:
                ih, iw = float(img_input.shape[0]), float(img_input.shape[1])
            else:
                iw, ih = 472.0, 640.0
            fn = (
                (lambda nx, ny, nw, nh: _tilted_poly(nx * iw, ny * ih, nw * iw, nh * ih))
                if c_no == 1
                else (lambda nx, ny, nw, nh: _level_poly(nx * iw, ny * ih, nw * iw, nh * ih))
            )
            return (
                [
                    [fn(0.12, 0.18, 0.60, 0.035), "男孩们摘得多还是女孩们摘得多？", 0.98],
                    [fn(0.16, 0.28, 0.24, 0.03), "26 + 17 =", 0.97],
                    [fn(0.45, 0.28, 0.23, 0.03), "9 + 38 =", 0.97],
                    [fn(0.12, 0.51, 0.70, 0.035), "27+24= 35+15= 69-11= 38+19=", 0.96],
                    [fn(0.12, 0.76, 0.66, 0.035), "哪两袋珠子合起来够穿一条项链？", 0.96],
                ],
                [0.05],
            )

        with tempfile.TemporaryDirectory() as tmpdir2:
            idx_path2 = Path(tmpdir2) / "textbook_page_index.json"
            idx_path2.write_text(json.dumps(idx_payload, ensure_ascii=False), encoding="utf-8")
            gw2 = PopbookGatewayService(
                live_3d_generator=Live3DSceneGenerator(gemini_api_key=""),
                local_ocr_detector=LocalOCRPageDetector(index_path=idx_path2, ocr_engine=fake_ocr_no_toolbar),
                doc_rectifier=DocumentRectifier(model_path="/nonexistent/docaligner.onnx"),
            )
            code_ns, body_ns = gw2.handle_scan_detect_page(
                {
                    "client_id": "cli_closed_loop_json",
                    "client_seq_id": 1,
                    "image_base64": page_b64,
                    "client_rectified": False,
                    "enhance_scan": False,
                }
            )
        self.assertEqual(code_ns, 200)
        self.assertEqual(body_ns["status"], "OK")
        self.assertIn("ocr_deskew", body_ns["rectification"]["method"])
        self.assertTrue(
            str(body_ns.get("rectified_image_base64") or "").startswith("data:image/jpeg;base64,"),
            msg="Non-streaming JSON response MUST inherit latest closed-loop event: rectified image!",
        )

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_18_ocr_perspective_fan_keystone_homography_under_0_5deg(self) -> None:
        assert cv2 is not None
        # 1. Synthesize an orthogonal math worksheet with strong top/mid/bot H & left/mid/right V lines
        w, h = 640, 860
        page = np.full((h, w, 3), 250, dtype=np.uint8)
        # Strong vertical page margins & central workspace box verticals
        cv2.rectangle(page, (56, 52), (w - 56, h - 52), (60, 60, 60), 2)
        cv2.rectangle(page, (118, 128), (305, 338), (55, 55, 55), 2)
        cv2.rectangle(page, (335, 128), (522, 338), (55, 55, 55), 2)
        # Strong top, middle, and bottom horizontal lines + arithmetic rows
        for hy in (96, 382, 446, 636, 756):
            cv2.line(page, (74, hy), (w - 74, hy), (50, 50, 50), 2)
        cv2.putText(page, "26 + 17 =        9 + 38 =", (128, 178), cv2.FONT_HERSHEY_SIMPLEX, 0.72, (20, 20, 20), 2)
        cv2.putText(page, "27+24=   35+15=   69-11=   38+19=", (84, 424), cv2.FONT_HERSHEY_SIMPLEX, 0.62, (20, 20, 20), 2)
        cv2.putText(page, "43 beads + 19 beads + 38 beads = 100", (88, 728), cv2.FONT_HERSHEY_SIMPLEX, 0.64, (20, 20, 20), 2)

        # 2. Construct exact 3D keystone distortion: top=-5.5 deg, bot=+0.5 deg, vertical=+9.0 deg
        sh_top = math.tan(math.radians(-5.5))
        sh_bot = math.tan(math.radians(+0.5))
        sv = math.tan(math.radians(+9.0))
        wf, hf = float(w), float(h)
        L_top = (-sh_top, 1.0, -sh_top * wf * 0.5)
        L_bot = (-sh_bot, 1.0, hf - sh_bot * wf * 0.5)
        L_left = (1.0, -sv, -sv * hf * 0.5)
        L_right = (1.0, -sv, wf - sv * hf * 0.5)

        def _ix(l1: Tuple[float, float, float], l2: Tuple[float, float, float]) -> Tuple[float, float]:
            a1, b1, c1 = l1
            a2, b2, c2 = l2
            det = a1 * b2 - a2 * b1
            return (c1 * b2 - c2 * b1) / det, (a1 * c2 - a2 * c1) / det

        keystone_quad = np.array(
            [_ix(L_top, L_left), _ix(L_top, L_right), _ix(L_bot, L_right), _ix(L_bot, L_left)],
            dtype=np.float32,
        )
        # Shift keystone_quad cleanly inside an expanded canvas so no borders clip
        pad_x = 100.0
        pad_y = 60.0
        dst_w = int(w + 2 * pad_x)
        dst_h = int(h + 2 * pad_y)
        keystone_shifted = keystone_quad + np.array([pad_x, pad_y], dtype=np.float32)
        src_rect = np.array([[0.0, 0.0], [wf, 0.0], [wf, hf], [0.0, hf]], dtype=np.float32)
        M_fwd = cv2.getPerspectiveTransform(src_rect, keystone_shifted)
        warped_bgr = cv2.warpPerspective(
            page,
            M_fwd,
            (dst_w, dst_h),
            flags=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=(250, 250, 250),
        )
        warped_rgb = cv2.cvtColor(warped_bgr, cv2.COLOR_BGR2RGB)

        # Project 8 slender text lines through M_fwd + inject 3 noisy 0-deg short 2-digit boxes ("47","36","86")
        raw_ocr_items: List[Any] = []
        for idx_y, y0 in enumerate([90.0, 170.0, 270.0, 390.0, 480.0, 580.0, 690.0, 770.0]):
            poly_src = np.array(
                [[[90.0, y0]], [[540.0, y0]], [[540.0, y0 + 24.0]], [[90.0, y0 + 24.0]]],
                dtype=np.float32,
            )
            poly_dst = cv2.perspectiveTransform(poly_src, M_fwd).reshape(4, 2).tolist()
            raw_ocr_items.append([poly_dst, f"第{idx_y + 1}行数学算式测试文本", 0.97])

        # Short 2-digit noise boxes with 0 deg orientation (width ~24px, ratio ~1.1) -> MUST be filtered out!
        for nx, ny, txt in [(240.0, 500.0, "47"), (390.0, 510.0, "36"), (520.0, 505.0, "86")]:
            raw_ocr_items.append(
                [[[nx, ny], [nx + 24.0, ny], [nx + 24.0, ny + 22.0], [nx, ny + 22.0]], txt, 0.94]
            )

        norm_lines = normalize_rapidocr_output((raw_ocr_items, [0.05]), img_width=dst_w, img_height=dst_h)
        fan = estimate_ocr_perspective_fan(norm_lines)
        self.assertIsNotNone(fan)
        assert fan is not None
        self.assertEqual(fan["line_count"], 8, msg="Short 2-digit 0-deg boxes must be excluded from fan fit!")
        # Verify fan direction & accuracy (note slight y padding shift from pad_y=60 on dst_h=980)
        self.assertLess(fan["top_deg"], -4.5)
        self.assertGreater(fan["bot_deg"], -0.6)
        self.assertGreater(fan["fan_deg"], 4.5)

        # 3. Single-pass 4-line Keystone Homography rectification (auto-detects vertical_deg ~ +9.0 deg)
        rect = DocumentRectifier(model_path="/nonexistent/docaligner.onnx")
        out_rgb, info = rect.rectify_perspective_from_slopes(warped_rgb, fan["top_deg"], fan["bot_deg"])
        self.assertIsNotNone(out_rgb)
        assert out_rgb is not None
        self.assertTrue(info["applied"])
        self.assertTrue(info["keystone"])
        self.assertAlmostEqual(info["v_edge_deg"], 9.0, delta=1.2)

        # 4. Independently measure top H, bottom H, and V line residuals on rectified image (< 0.6 deg!)
        out_h, out_w = out_rgb.shape[:2]
        gray_out = cv2.cvtColor(out_rgb, cv2.COLOR_RGB2GRAY)
        edges_out = cv2.Canny(cv2.GaussianBlur(gray_out, (3, 3), 0), 40, 120)
        lines = cv2.HoughLinesP(
            edges_out,
            1.0,
            math.pi / 360.0,
            threshold=45,
            minLineLength=70,
            maxLineGap=8,
        )
        self.assertIsNotNone(lines)
        h_top: List[float] = []
        h_bot: List[float] = []
        v_all: List[float] = []
        for x1, y1, x2, y2 in lines.reshape(-1, 4):
            dx, dy = float(x2 - x1), float(y2 - y1)
            if abs(dx) >= abs(dy):
                if dx < 0:
                    dx, dy = -dx, -dy
                ang = math.degrees(math.atan2(dy, dx))
                if abs(ang) <= 15.0:
                    ym = 0.5 * (y1 + y2)
                    if ym < out_h * 0.5:
                        h_top.append(ang)
                    else:
                        h_bot.append(ang)
            else:
                if dy < 0:
                    dx, dy = -dx, -dy
                ang = math.degrees(math.atan2(dx, dy))
                if abs(ang) <= 15.0:
                    v_all.append(ang)

        self.assertGreaterEqual(len(h_top), 3)
        self.assertGreaterEqual(len(h_bot), 3)
        self.assertGreaterEqual(len(v_all), 4)
        self.assertLess(abs(float(np.median(h_top))), 0.6, msg=f"Top H residual too large: {np.median(h_top)}")
        self.assertLess(abs(float(np.median(h_bot))), 0.6, msg=f"Bot H residual too large: {np.median(h_bot)}")
        self.assertLess(abs(float(np.median(v_all))), 0.6, msg=f"Vertical residual too large: {np.median(v_all)}")

        # 5. Verify `straighten_image_with_angle` selects single-pass keystone homography
        warped_b64 = "data:image/jpeg;base64," + base64.b64encode(_encode_bgr_jpeg(warped_bgr)).decode("ascii")
        str_res = rect.straighten_image_with_angle(
            warped_b64,
            top_deg=fan["top_deg"],
            bot_deg=fan["bot_deg"],
            enhance_scan=False,
        )
        self.assertIsNotNone(str_res)
        assert str_res is not None
        self.assertTrue(str_res["applied"])
        self.assertTrue(str_res["keystone"])
        self.assertIn("keystone", str_res["rectification"]["method"])


if __name__ == "__main__":
    unittest.main()
