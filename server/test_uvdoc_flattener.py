"""
Unit & HTTP Integration Tests for:
1. `server/uvdoc_flattener.py` (`UVDoc_grid.onnx` 4-edge anchoring, `cv2.remap`, `engine.c:enhance_page`)
2. `DocumentRectifier.detect_quad` (E2 multi-peak convex geometric selection & confidence calibration)
3. `POST /api/v1/scan/detect-quad` and `/api/v1/health` (`uvdoc_flattener` status)
4. `POST /api/v1/scan/detect-page` with `client_rectified=True` invoking `UVDocFlattener` + `enhance_page_rgb`.
"""

from __future__ import annotations

import base64
import json
import math
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Iterator, List, Tuple

import numpy as np

from server.api import PopbookGatewayService, create_http_server
from server.doc_rectifier import DocumentRectifier, cv2
from server.live_3d_generator import Live3DSceneGenerator
from server.local_ocr_detector import LocalOCRPageDetector
from server.uvdoc_flattener import (
    UVDOC_GRID_COLS,
    UVDOC_GRID_ROWS,
    UVDocFlattener,
    enhance_page_rgb,
)


def _encode_rgb_jpeg_b64(rgb: Any, quality: int = 92) -> str:
    assert cv2 is not None
    bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
    ok, enc = cv2.imencode(".jpg", bgr, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    assert ok and enc is not None
    return "data:image/jpeg;base64," + base64.b64encode(enc.tobytes()).decode("ascii")


def _make_mock_uvdoc_session(grid_2x45x31: np.ndarray) -> Any:
    class _Meta:
        def __init__(self, name: str) -> None:
            self.name = name

    class _FakeUVDocSession:
        def __init__(self) -> None:
            self.calls = 0

        def get_inputs(self) -> List[Any]:
            return [_Meta("image")]

        def get_outputs(self) -> List[Any]:
            return [_Meta("grid_2d")]

        def run(self, _out: Any, feed: Dict[str, Any]) -> List[Any]:
            self.calls += 1
            blob = next(iter(feed.values()))
            assert blob.shape == (1, 3, 720, 496)
            return [grid_2x45x31[None].astype(np.float32)]

    return _FakeUVDocSession()


def _make_curved_grid(*, x_lo: float = -0.82, x_hi: float = 0.78, y_lo: float = -0.85, y_hi: float = 0.80) -> np.ndarray:
    """Synthesizes a realistic curved UVDoc (2, 45, 31) grid whose outer edges sit inside [-1, 1]."""
    xs = np.linspace(x_lo, x_hi, UVDOC_GRID_COLS, dtype=np.float32)
    ys = np.linspace(y_lo, y_hi, UVDOC_GRID_ROWS, dtype=np.float32)
    gx, gy = np.meshgrid(xs, ys)
    # Add gentle spine bow along middle rows
    bow = 0.04 * np.sin(np.pi * np.linspace(0.0, 1.0, UVDOC_GRID_ROWS, dtype=np.float32))[:, None]
    gy = gy + bow * (1.0 - np.linspace(0.0, 1.0, UVDOC_GRID_COLS, dtype=np.float32)[None, :])
    return np.stack([gx, gy], axis=0).astype(np.float32)


def _make_multipeak_docaligner_session(
    peaks_per_channel: List[List[Tuple[float, float, float]]],
    hm_size: int = 128,
) -> Any:
    hm = np.zeros((1, 4, hm_size, hm_size), dtype=np.float32)
    yy, xx = np.mgrid[0:hm_size, 0:hm_size]
    for ch, pks in enumerate(peaks_per_channel):
        for nx, ny, amp in pks:
            px, py = nx * hm_size - 0.5, ny * hm_size - 0.5
            g = amp * np.exp(-((xx - px) ** 2 + (yy - py) ** 2) / (2.0 * 3.0**2))
            hm[0, ch] = np.maximum(hm[0, ch], g.astype(np.float32))

    class _Meta:
        name = "img"

    class _FakeDocSession:
        def get_inputs(self) -> List[Any]:
            return [_Meta()]

        def run(self, _out: Any, _feed: Dict[str, Any]) -> List[Any]:
            return [hm]

    return _FakeDocSession()


class TestUVDocFlattenerAndDetectQuad(unittest.TestCase):
    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_01_uvdoc_grid_anchoring_degenerate_rejection_and_remap(self) -> None:
        assert cv2 is not None
        rgb = np.full((640, 480, 3), 240, dtype=np.uint8)
        cv2.putText(rgb, "26 + 17 = 43", (80, 180), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (25, 25, 25), 2)
        cv2.rectangle(rgb, (40, 40), (440, 600), (60, 130, 70), 3)

        # 1. Valid curved grid whose outer borders sit at [-0.82, 0.78] x [-0.85, 0.80] -> MUST anchor to [-1, +1]
        curved_grid = _make_curved_grid()
        fake_sess = _make_mock_uvdoc_session(curved_grid)
        flattener = UVDocFlattener(onnx_session=fake_sess)
        anchored, info = flattener.predict_grid(rgb)
        self.assertIsNotNone(anchored)
        self.assertTrue(info["applied"])
        assert anchored is not None
        self.assertEqual(anchored.shape, (2, UVDOC_GRID_ROWS, UVDOC_GRID_COLS))
        np.testing.assert_allclose(anchored[0, :, 0], -1.0, atol=1e-5)
        np.testing.assert_allclose(anchored[0, :, -1], 1.0, atol=1e-5)
        np.testing.assert_allclose(anchored[1, 0, :], -1.0, atol=1e-5)
        np.testing.assert_allclose(anchored[1, -1, :], 1.0, atol=1e-5)

        out_rgb, flat_info = flattener.flatten_page_rgb(rgb)
        self.assertTrue(flat_info["applied"])
        self.assertEqual(out_rgb.shape, rgb.shape)
        self.assertEqual(out_rgb.dtype, np.uint8)

        # 2. Degenerate row width < 0.2 -> MUST reject safely and return input unchanged
        bad_w_grid = _make_curved_grid(x_lo=0.0, x_hi=0.15)
        bad_w_flattener = UVDocFlattener(onnx_session=_make_mock_uvdoc_session(bad_w_grid))
        out_bad_w, info_bad_w = bad_w_flattener.flatten_page_rgb(rgb)
        self.assertFalse(info_bad_w["applied"])
        self.assertEqual(info_bad_w["reason"], "degenerate_grid_width")
        self.assertIs(out_bad_w, rgb)

        # 3. Degenerate col height < 0.2 -> MUST reject safely
        bad_h_grid = _make_curved_grid(y_lo=0.1, y_hi=0.25)
        bad_h_flattener = UVDocFlattener(onnx_session=_make_mock_uvdoc_session(bad_h_grid))
        out_bad_h, info_bad_h = bad_h_flattener.flatten_page_rgb(rgb)
        self.assertFalse(info_bad_h["applied"])
        self.assertEqual(info_bad_h["reason"], "degenerate_grid_height")
        self.assertIs(out_bad_h, rgb)

        # 4. NaN grid -> MUST reject safely
        nan_grid = _make_curved_grid()
        nan_grid[0, 10, 10] = np.nan
        nan_flattener = UVDocFlattener(onnx_session=_make_mock_uvdoc_session(nan_grid))
        _, info_nan = nan_flattener.flatten_page_rgb(rgb)
        self.assertFalse(info_nan["applied"])
        self.assertEqual(info_nan["reason"], "non_finite_grid")

        # 5. Missing `.data` companion file guard in get_status()
        with tempfile.TemporaryDirectory() as tmpdir:
            orphan_onnx = Path(tmpdir) / "UVDoc_grid.onnx"
            orphan_onnx.write_bytes(b"small_placeholder_without_data")
            st = UVDocFlattener(model_path=orphan_onnx).get_status()
            self.assertTrue(st["model_present"])
            self.assertFalse(st["weights_present"])
            self.assertFalse(st["available"])

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_02_enhance_page_rgb_lifts_shadowed_paper_preserves_color_and_clean_gate(self) -> None:
        assert cv2 is not None
        h, w = 720, 560
        # Clean digital pure-white page -> clean gate skips enhancement
        clean_rgb = np.full((h, w, 3), 253, dtype=np.uint8)
        cv2.putText(clean_rgb, "1. 25 + 17 = 42", (60, 140), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (22, 22, 22), 2)
        cv2.putText(clean_rgb, "2. 69 - 11 = 58", (60, 260), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (22, 22, 22), 2)
        _, did_clean = enhance_page_rgb(clean_rgb, respect_clean_gate=True)
        self.assertFalse(did_clean, msg="Clean digital pure-white page must be skipped by clean gate")

        # Real shadowed warm-cast colorful textbook page (red apple + green banner + dark equations)
        grad = np.linspace(0.70, 0.88, w, dtype=np.float32)[None, :, None]
        warm = np.array([[[238.0, 226.0, 206.0]]], dtype=np.float32)
        photo_rgb = np.clip(warm * grad, 0, 255).astype(np.uint8)
        photo_rgb = np.broadcast_to(photo_rgb, (h, w, 3)).copy()
        # Vivid red apple + green textbook banner + dark equations
        cv2.circle(photo_rgb, (160, 180), 42, (205, 42, 36), -1)
        cv2.rectangle(photo_rgb, (260, 130), (480, 210), (115, 185, 92), -1)
        cv2.putText(photo_rgb, "1. 27 + 24 = 51", (60, 380), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (24, 24, 24), 2)
        cv2.putText(photo_rgb, "2. 36 + 29 = 65", (60, 470), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (24, 24, 24), 2)

        enh_rgb, did_enh = enhance_page_rgb(photo_rgb, gray=False, respect_clean_gate=True)
        self.assertTrue(did_enh)
        self.assertEqual(enh_rgb.shape, photo_rgb.shape)

        # Shadowed paper brightened cleanly
        paper_before = float(np.mean(photo_rgb[560:640, 60:180]))
        paper_after = float(np.mean(enh_rgb[560:640, 60:180]))
        self.assertGreater(paper_after, paper_before + 35.0)
        self.assertGreaterEqual(paper_after, 215.0)

        # Red apple preserved vividly in color (NOT washed into monochrome!)
        apple_patch = enh_rgb[160:200, 140:180]
        mean_r = float(np.mean(apple_patch[:, :, 0]))
        mean_g = float(np.mean(apple_patch[:, :, 1]))
        mean_b = float(np.mean(apple_patch[:, :, 2]))
        self.assertGreater(mean_r - mean_g, 80.0)
        self.assertGreater(mean_r - mean_b, 80.0)

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_03_api_detect_quad_endpoint_e2_confidence_and_health_telemetry(self) -> None:
        assert cv2 is not None
        # Dark sofa scene with a clean slanted textbook sheet -> multi-peak E2 picks the true convex quad
        h, w = 640, 480
        scene = np.full((h, w, 3), (65, 52, 46), dtype=np.uint8)
        true_pts = np.array([[72, 96], [420, 118], [396, 562], [58, 536]], dtype=np.int32)
        cv2.fillConvexPoly(scene, true_pts, (240, 238, 232))
        cv2.putText(scene, "26 + 17 = 43", (120, 240), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (25, 25, 25), 2)
        scene_b64 = _encode_rgb_jpeg_b64(scene)

        # Inject a cross-page decoy peak in ch1 (high amp=0.80, skewed) alongside true corner (0.65)
        fake_doc_sess = _make_multipeak_docaligner_session(
            [
                [(72 / w, 96 / h, 0.90)],
                [(455 / w, 30 / h, 0.80), (420 / w, 118 / h, 0.65)],
                [(396 / w, 562 / h, 0.92)],
                [(58 / w, 536 / h, 0.91)],
            ]
        )
        fake_uvdoc = UVDocFlattener(onnx_session=_make_mock_uvdoc_session(_make_curved_grid()))
        gw = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(gemini_api_key=""),
            local_ocr_detector=LocalOCRPageDetector(ocr_engine=lambda _img: ([], [])),
            doc_rectifier=DocumentRectifier(
                model_path="/tmp/fastvit_sa24_h_e_bifpn_256_fp32.onnx",
                onnx_session=fake_doc_sess,
                uvdoc_flattener=fake_uvdoc,
            ),
            uvdoc_flattener=fake_uvdoc,
        )

        server = create_http_server(gateway=gw, host="127.0.0.1", port=0)
        port = server.server_address[1]
        th = threading.Thread(target=server.serve_forever, daemon=True)
        th.start()
        try:
            # 1. `/api/v1/health` exposes `uvdoc_flattener` readiness
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/v1/health", timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                health = json.loads(resp.read().decode("utf-8"))
            self.assertIn("uvdoc_flattener", health)
            self.assertTrue(health["uvdoc_flattener"]["available"])

            # 2. `POST /api/v1/scan/detect-quad` returns valid 4-corner quad + confidence >= 0.80
            req = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/v1/scan/detect-quad",
                data=json.dumps({"client_id": "cli_dq_1", "image_base64": scene_b64}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=5) as resp:
                self.assertEqual(resp.status, 200)
                body = json.loads(resp.read().decode("utf-8"))
            self.assertEqual(body["status"], "OK")
            self.assertIsInstance(body["detected_quad"], list)
            self.assertEqual(len(body["detected_quad"]), 4)
            self.assertGreaterEqual(body["quad_confidence"], 0.80)
            self.assertIn("fastvit_sa24", body["method"])
            # TR corner selected must be the true geometric corner (~420/480=0.875, 118/640=0.184), NOT the skewed decoy
            tr = body["detected_quad"][1]
            self.assertAlmostEqual(tr[0], 420 / w, delta=0.04)
            self.assertAlmostEqual(tr[1], 118 / h, delta=0.04)

            # 3. Missing image returns HTTP 400 cleanly
            bad_req = urllib.request.Request(
                f"http://127.0.0.1:{port}/api/v1/scan/detect-quad",
                data=json.dumps({"client_id": "cli_dq_2"}).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with self.assertRaises(urllib.error.HTTPError) as ctx:
                urllib.request.urlopen(bad_req, timeout=5)
            self.assertEqual(ctx.exception.code, 400)
        finally:
            server.shutdown()
            server.server_close()

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_04_detect_page_client_rectified_invokes_uvdoc_and_enhance_page(self) -> None:
        assert cv2 is not None
        # Shadowed perspective-cropped page sent with `client_rectified=True`
        h, w = 680, 520
        dim_rgb = np.full((h, w, 3), (186, 178, 166), dtype=np.uint8)
        cv2.putText(dim_rgb, "1. 27 + 24 = 51", (55, 180), cv2.FONT_HERSHEY_SIMPLEX, 0.85, (28, 28, 28), 2)
        cv2.putText(dim_rgb, "2. 69 - 11 = 58", (55, 340), cv2.FONT_HERSHEY_SIMPLEX, 0.85, (28, 28, 28), 2)
        dim_b64 = _encode_rgb_jpeg_b64(dim_rgb)

        fake_uvdoc_sess = _make_mock_uvdoc_session(_make_curved_grid())
        uvdoc = UVDocFlattener(onnx_session=fake_uvdoc_sess)

        def fake_stream(*_args: Any, **_kwargs: Any) -> Iterator[Tuple[str, int, int]]:
            yield (
                json.dumps(
                    {
                        "status": "OK",
                        "problems": [
                            {"label": "第1题", "bbox": [60, 120, 940, 440], "stem_preview": "27+24=51"},
                            {"label": "第2题", "bbox": [60, 470, 940, 820], "stem_preview": "69-11=58"},
                        ],
                    },
                    ensure_ascii=False,
                ),
                200,
                80,
            )

        gw = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                gemini_api_key="dummy-key", chunk_stream_transport=fake_stream
            ),
            local_ocr_detector=LocalOCRPageDetector(ocr_engine=lambda _img: ([], [])),
            doc_rectifier=DocumentRectifier(model_path="/nonexistent/doc.onnx", uvdoc_flattener=uvdoc),
            uvdoc_flattener=uvdoc,
        )

        code, body = gw.handle_scan_detect_page(
            {
                "client_id": "cli_uvdoc_e2e",
                "client_seq_id": 1,
                "image_base64": dim_b64,
                "client_rectified": True,
                "enhance_scan": True,
                "flatten_curved": True,
            }
        )
        self.assertEqual(code, 200)
        self.assertEqual(body["status"], "OK")
        self.assertEqual(fake_uvdoc_sess.calls, 1, msg="UVDocFlattener MUST run once on client_rectified=True")
        self.assertTrue(body["rectification"]["applied"])
        self.assertTrue(body["rectification"]["flattened"])
        self.assertTrue(body["rectification"]["enhanced"])
        self.assertEqual(body["rectification"]["method"], "client_quad+uvdoc+enhance")
        self.assertTrue(str(body.get("rectified_image_base64") or "").startswith("data:image/jpeg;base64,"))

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_05_uvdoc_flattened_skips_closed_loop_ocr_deskew_and_preserves_flattened_flag(self) -> None:
        assert cv2 is not None
        from unittest import mock
        import server.api as api_mod

        h, w = 680, 520
        dim_rgb = np.full((h, w, 3), (188, 180, 168), dtype=np.uint8)
        cv2.putText(dim_rgb, "1. 27 + 24 = 51", (55, 180), cv2.FONT_HERSHEY_SIMPLEX, 0.85, (28, 28, 28), 2)
        cv2.putText(dim_rgb, "2. 69 - 11 = 58", (55, 340), cv2.FONT_HERSHEY_SIMPLEX, 0.85, (28, 28, 28), 2)
        dim_b64 = _encode_rgb_jpeg_b64(dim_rgb)

        fake_uvdoc_sess = _make_mock_uvdoc_session(_make_curved_grid())
        uvdoc = UVDocFlattener(onnx_session=fake_uvdoc_sess)

        # Build tilted (-4.5 deg) RapidOCR polygons that WOULD normally trigger `ocr_deskew+keystone`
        ang_rad = math.radians(-4.5)
        cos_a, sin_a = math.cos(ang_rad), math.sin(ang_rad)

        def _tilted_poly(x0: float, y0: float, pw: float, ph: float) -> List[List[float]]:
            tr = [x0 + pw * cos_a, y0 + pw * sin_a]
            br = [tr[0] - ph * sin_a, tr[1] + ph * cos_a]
            bl = [x0 - ph * sin_a, y0 + ph * cos_a]
            return [[x0, y0], tr, br, bl]

        ocr_calls: List[int] = []

        def fake_tilted_ocr(img_input: Any) -> Tuple[List[Any], List[float]]:
            ocr_calls.append(1)
            ih, iw = (float(img_input.shape[0]), float(img_input.shape[1])) if isinstance(img_input, np.ndarray) else (680.0, 520.0)
            return (
                [
                    [_tilted_poly(0.10 * iw, 0.14 * ih, 0.72 * iw, 0.035 * ih), "第一行测试题目算式 27+24=", 0.98],
                    [_tilted_poly(0.10 * iw, 0.30 * ih, 0.68 * iw, 0.035 * ih), "第二行测试题目算式 69-11=", 0.97],
                    [_tilted_poly(0.10 * iw, 0.48 * ih, 0.70 * iw, 0.035 * ih), "第三行测试题目算式 35+15=", 0.97],
                    [_tilted_poly(0.10 * iw, 0.68 * ih, 0.66 * iw, 0.035 * ih), "第四行测试题目算式 38+19=", 0.96],
                ],
                [0.05],
            )

        straighten_calls = 0

        class _SpyRectifier(DocumentRectifier):
            def straighten_image_with_angle(self, *args: Any, **kwargs: Any) -> Any:
                nonlocal straighten_calls
                straighten_calls += 1
                return super().straighten_image_with_angle(*args, **kwargs)

        def fake_stream(*_args: Any, **_kwargs: Any) -> Iterator[Tuple[str, int, int]]:
            yield (
                json.dumps(
                    {
                        "status": "OK",
                        "problems": [
                            {"label": "第1题", "bbox": [60, 120, 940, 440], "stem_preview": "27+24=51"},
                            {"label": "第2题", "bbox": [60, 470, 940, 820], "stem_preview": "69-11=58"},
                        ],
                    },
                    ensure_ascii=False,
                ),
                200,
                80,
            )

        gw = PopbookGatewayService(
            live_3d_generator=Live3DSceneGenerator(
                gemini_api_key="dummy-key", chunk_stream_transport=fake_stream
            ),
            local_ocr_detector=LocalOCRPageDetector(ocr_engine=fake_tilted_ocr),
            doc_rectifier=_SpyRectifier(model_path="/nonexistent/doc.onnx", uvdoc_flattener=uvdoc),
            uvdoc_flattener=uvdoc,
        )

        with mock.patch.object(
            api_mod, "estimate_ocr_perspective_fan", wraps=api_mod.estimate_ocr_perspective_fan
        ) as spy_fan:
            events = list(
                gw.iter_scan_detect_page_sse(
                    {
                        "client_id": "cli_uvdoc_no_ocr_deskew",
                        "client_seq_id": 1,
                        "image_base64": dim_b64,
                        "client_rectified": True,
                        "enhance_scan": True,
                        "flatten_curved": True,
                    }
                )
            )

        self.assertEqual(len(ocr_calls), 1, msg="RapidOCR should run once without re-OCR after deskew")
        self.assertEqual(
            spy_fan.call_count,
            0,
            msg="estimate_ocr_perspective_fan MUST be skipped when rect_meta['flattened'] is True",
        )
        self.assertEqual(
            straighten_calls,
            0,
            msg="straighten_image_with_angle MUST NOT be called when rect_meta['flattened'] is True",
        )

        rect_evts = [data for evt, data in events if evt == "rectified"]
        self.assertEqual(len(rect_evts), 1)
        self.assertTrue(rect_evts[0]["rectification"]["flattened"])
        self.assertEqual(rect_evts[0]["rectification"]["method"], "client_quad+uvdoc+enhance")

        done_evts = [data for evt, data in events if evt == "done"]
        self.assertEqual(len(done_evts), 1)
        done = done_evts[0]
        self.assertEqual(done["status"], "OK")
        self.assertTrue(done["rectification"]["applied"])
        self.assertTrue(done["rectification"]["flattened"])
        self.assertTrue(done["rectification"]["enhanced"])
        self.assertNotIn("ocr_deskew", done["rectification"]["method"])
        self.assertNotIn("keystone", done["rectification"]["method"])
        self.assertEqual(done["rectification"]["method"], "client_quad+uvdoc+enhance")

    @unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")
    def test_06_detect_quad_9x16_letterbox_pass2_rot90_pass3_and_opencv_fallback(self) -> None:
        assert cv2 is not None
        # Synthesize a 9:16 portrait scene (720x1280) resembling a white book page on a dark sofa
        w, h = 720, 1280
        scene_rgb = np.full((h, w, 3), (42, 46, 54), dtype=np.uint8)
        true_quad_px = np.array(
            [[120.0, 280.0], [585.0, 290.0], [575.0, 990.0], [110.0, 980.0]],
            dtype=np.float32,
        )
        cv2.fillConvexPoly(scene_rgb, np.round(true_quad_px).astype(np.int32), (242, 240, 236))
        cv2.putText(scene_rgb, "1. 27 + 24 = 51", (165, 420), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (25, 25, 25), 2)
        cv2.putText(scene_rgb, "2. 69 - 11 = 58", (165, 580), cv2.FONT_HERSHEY_SIMPLEX, 1.0, (25, 25, 25), 2)
        scene_b64 = _encode_rgb_jpeg_b64(scene_rgb)

        side = int(round(max(h, w) * 1.12))  # 1434
        left = (side - w) // 2
        top = (side - h) // 2

        def _build_hm(pts_norm_4: List[Tuple[float, float, float]], hm_size: int = 128) -> np.ndarray:
            hm = np.zeros((1, 4, hm_size, hm_size), dtype=np.float32)
            yy, xx = np.mgrid[0:hm_size, 0:hm_size]
            for ch, (nx, ny, amp) in enumerate(pts_norm_4):
                if amp <= 0.0:
                    continue
                px, py = nx * hm_size - 0.5, ny * hm_size - 0.5
                g = amp * np.exp(-((xx - px) ** 2 + (yy - py) ** 2) / (2.0 * 3.0**2))
                hm[0, ch] = np.maximum(hm[0, ch], g.astype(np.float32))
            return hm

        # Letterbox normalized coordinates for true_quad_px
        lb_pts_norm = [
            ((float(pt[0]) + left) / side, (float(pt[1]) + top) / side, 0.92)
            for pt in true_quad_px
        ]
        # Pass 1 simulated failure (channel 2 corner peak collapsed to 0.09 < 0.15 due to 9:16 stretch)
        hm_pass1_fail = _build_hm(
            [
                (120.0 / w, 280.0 / h, 0.90),
                (585.0 / w, 290.0 / h, 0.90),
                (575.0 / w, 990.0 / h, 0.09),  # missing channel peak!
                (110.0 / w, 980.0 / h, 0.88),
            ]
        )
        hm_pass2_ok = _build_hm(lb_pts_norm)

        class _Meta:
            name = "img"

        class _ScriptedDocSession:
            def __init__(self, outputs_by_call: List[np.ndarray]) -> None:
                self._outputs = outputs_by_call
                self.calls = 0
                self.seen_edge_means: List[float] = []

            def get_inputs(self) -> List[Any]:
                return [_Meta()]

            def run(self, _out: Any, feed: Dict[str, Any]) -> List[Any]:
                blob = next(iter(feed.values()))
                # Track left-column mean intensity to verify Pass 2 uses dark (24,24,24) letterbox padding
                self.seen_edge_means.append(float(blob[0, :, :, 0].mean() * 255.0))
                idx = min(self.calls, len(self._outputs) - 1)
                self.calls += 1
                return [self._outputs[idx]]

        # Case A: Pass 1 fails on 9:16 portrait -> Pass 2 Letterbox rescues with high confidence & exact coords!
        sess_p2 = _ScriptedDocSession([hm_pass1_fail, hm_pass2_ok])
        rect_p2 = DocumentRectifier(
            model_path="/tmp/fastvit_sa24_h_e_bifpn_256_fp32.onnx",
            onnx_session=sess_p2,
        )
        res_p2 = rect_p2.detect_quad(scene_b64)
        self.assertEqual(sess_p2.calls, 2, msg="Pass 2 success MUST NOT invoke Pass 3 rot90")
        self.assertLess(sess_p2.seen_edge_means[1], 28.0, msg="Pass 2 MUST feed (24,24,24) dark letterbox")
        self.assertEqual(res_p2["status"], "OK")
        self.assertEqual(res_p2["method"], "docaligner_fastvit_sa24_e2_pad")
        self.assertGreaterEqual(res_p2["quad_confidence"], 0.85)
        self.assertIsNotNone(res_p2["detected_quad"])
        got_q = np.array(res_p2["detected_quad"], dtype=np.float32)
        exp_q = np.stack([true_quad_px[:, 0] / w, true_quad_px[:, 1] / h], axis=1)
        np.testing.assert_allclose(got_q, exp_q, atol=0.025)

        # Case B: Pass 1 & Pass 2 fail -> Pass 3 (rot90_ccw) rescues & inverse-maps corners accurately!
        # Forward `ROTATE_90_COUNTERCLOCKWISE` maps square (x, y) -> (x_r, y_r) = (y, side - x).
        # Under CCW 90 deg rotation, clockwise corners cycle: TR->TL, BR->TR, BL->BR, TL->BL.
        rot_corners_cw = [true_quad_px[1], true_quad_px[2], true_quad_px[3], true_quad_px[0]]
        rot_pts_norm = [
            ((float(pt[1]) + top) / side, (side - (float(pt[0]) + left)) / side, 0.91)
            for pt in rot_corners_cw
        ]
        hm_pass3_ok = _build_hm(rot_pts_norm)
        hm_empty = np.zeros((1, 4, 128, 128), dtype=np.float32)

        sess_p3 = _ScriptedDocSession([hm_empty, hm_empty, hm_pass3_ok])
        rect_p3 = DocumentRectifier(
            model_path="/tmp/fastvit_sa24_h_e_bifpn_256_fp32.onnx",
            onnx_session=sess_p3,
        )
        res_p3 = rect_p3.detect_quad(scene_b64)
        self.assertEqual(sess_p3.calls, 3)
        self.assertEqual(res_p3["method"], "docaligner_fastvit_sa24_e2_rot90")
        self.assertGreaterEqual(res_p3["quad_confidence"], 0.82)
        got_q3 = np.array(res_p3["detected_quad"], dtype=np.float32)
        np.testing.assert_allclose(got_q3, exp_q, atol=0.025)

        # Case C: All 3 ONNX passes fail -> falls through to strong-contrast OpenCV fallback (conf <= 0.72)!
        sess_all_fail = _ScriptedDocSession([hm_empty, hm_empty, hm_empty])
        rect_fb = DocumentRectifier(
            model_path="/tmp/fastvit_sa24_h_e_bifpn_256_fp32.onnx",
            onnx_session=sess_all_fail,
        )
        res_fb = rect_fb.detect_quad(scene_b64)
        self.assertEqual(sess_all_fail.calls, 3)
        self.assertEqual(res_fb["method"], "opencv_quad_fallback")
        self.assertIsNotNone(res_fb["detected_quad"])
        self.assertGreaterEqual(res_fb["quad_confidence"], 0.35)
        self.assertLessEqual(res_fb["quad_confidence"], 0.72)


if __name__ == "__main__":
    unittest.main()
