"""Offline contract tests for the two cloud adapters and gateway failover."""

from __future__ import annotations

import json
import os
import tempfile
import threading
import unittest
import urllib.error
from types import SimpleNamespace
from unittest import mock

from server.model_gateway import (ExecutionLedger, GatewayError, ModelGateway,
                                  ModelRequest, ModelResponse, TokenUsage, effective_images)
from server.model_gateway.dashscope_adapter import DashScopeAdapter
from server.model_gateway.gemini_adapter import GeminiAdapter


class ModelGatewayTests(unittest.TestCase):
    def test_dashscope_only_fallback_switch_and_default_chain(self):
        with mock.patch.dict(os.environ, {"BIVVIA_DISABLE_GEMINI_FALLBACK": "1"}):
            images = ModelGateway._fallback_candidates("dashscope", "qwen4-35b-a3b", has_images=True)
            text = ModelGateway._fallback_candidates("dashscope", "qwen4-35b-a3b")
        self.assertEqual(images, [("dashscope", "qwen4-max"), ("dashscope", "qwen-vl-ocr")])
        self.assertEqual(text, [("dashscope", "qwen-flash"), ("dashscope", "qwen-plus"), ("dashscope", "qwen4-max")])
        self.assertTrue(all(provider == "dashscope" and "qwen3" not in model for provider, model in (*images, *text)))
        with mock.patch.dict(os.environ, {"BIVVIA_DISABLE_GEMINI_FALLBACK": ""}):
            self.assertIn(("gemini", os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash")),
                          ModelGateway._fallback_candidates("dashscope", "qwen3.5-plus"))

    def test_dashscope_unwraps_qwen4_max_content_blocks(self):
        def transport_list(url, headers, body, timeout, cancel, provider):
            return {"id": "req-q4-list", "choices": [{"message": {"content": [{"type": "text", "text": '{"ok":true}'}]},
                                                      "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 1, "completion_tokens": 2, "total_tokens": 3}}

        def transport_wrapped(url, headers, body, timeout, cancel, provider):
            return {"id": "req-q4-wrap", "choices": [{"message": {"content": '[{"text":"{\\"ok\\":true}"}]'},
                                                      "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 1, "completion_tokens": 2, "total_tokens": 3}}

        r1 = DashScopeAdapter("test-key", transport=transport_list).generate(
            ModelRequest("repair_artifact", "return JSON", model="qwen4-max", json_output=True))
        r2 = DashScopeAdapter("test-key", transport=transport_wrapped).generate(
            ModelRequest("repair_artifact", "return JSON", model="qwen4-max", json_output=True))
        self.assertEqual(r1.parsed_json, {"ok": True})
        self.assertEqual(r2.parsed_json, {"ok": True})

    def test_dashscope_top_level_thinking_and_usage(self):
        captured = {}

        def transport(url, headers, body, timeout, cancel, provider):
            captured.update(body)
            self.assertIn("Bearer ", headers["Authorization"])
            return {"id": "req-1", "choices": [{"message": {"content": '{"ok":true}'},
                                                      "finish_reason": "stop"}],
                    "usage": {"prompt_tokens": 2, "completion_tokens": 3, "total_tokens": 5}}

        result = DashScopeAdapter("test-key", transport=transport).generate(
            ModelRequest("solve_math", "return JSON", json_output=True, enable_thinking=False))
        self.assertIn("enable_thinking", captured)
        self.assertIs(captured["enable_thinking"], False)
        self.assertEqual(result.usage.total_tokens, 5)
        self.assertEqual(result.parsed_json, {"ok": True})
        self.assertNotIn("test-key", json.dumps(result.audit_record()))

    def test_gemini_header_image_and_usage(self):
        seen = {}

        def transport(url, headers, body, timeout, cancel, provider):
            seen.update(url=url, headers=headers, body=body)
            return {"responseId": "g-1", "candidates": [{"content": {"parts": [{"text": '{"x":1}'}]},
                                                               "finishReason": "STOP"}],
                    "usageMetadata": {"promptTokenCount": 7, "candidatesTokenCount": 8,
                                      "totalTokenCount": 15}}

        result = GeminiAdapter("secret", transport=transport).generate(
            ModelRequest("understand_image", "extract", image="data:image/png;base64,YQ==", json_output=True))
        self.assertNotIn("secret", seen["url"])
        self.assertEqual(seen["headers"]["x-goog-api-key"], "secret")
        self.assertEqual(seen["body"]["contents"][0]["parts"][1]["inline_data"],
                         {"mime_type": "image/png", "data": "YQ=="})
        self.assertEqual(seen["body"]["generationConfig"]["responseMimeType"], "application/json")
        self.assertEqual(result.usage.total_tokens, 15)

    def test_three_stage_image_failover(self):
        attempts = []

        def dash(url, headers, body, timeout, cancel, provider):
            attempts.append((provider, body["model"]))
            raise GatewayError("UPSTREAM_ERROR", provider)

        def google(url, headers, body, timeout, cancel, provider):
            attempts.append((provider, "gemini"))
            return {"candidates": [{"content": {"parts": [{"text": "{}"}]}}]}

        gateway = ModelGateway(DashScopeAdapter("key", transport=dash),
                               GeminiAdapter("key", transport=google))
        with mock.patch("server.model_gateway.gateway.time.sleep"):
            result = gateway.understand_image("data:image/png;base64,YQ==", "extract", model="qwen3-vl-plus")
        self.assertEqual(attempts, [("dashscope", "qwen3-vl-plus")] * 3
                         + [("dashscope", "qwen3.8-flash")] * 3 + [("gemini", "gemini")])
        self.assertEqual(result.provider, "gemini")

    def test_default_candidates_exclude_retired_models(self):
        retired = ("qwen-vl-plus", "qwen-vl-max", "gemini-2.5-flash")
        attempts = []

        def dash(url, headers, body, timeout, cancel, provider):
            attempts.append(body["model"])
            raise GatewayError("UPSTREAM_ERROR", provider)

        def google(url, headers, body, timeout, cancel, provider):
            attempts.append(url)
            return {"candidates": [{"content": {"parts": [{"text": "{}"}]}}]}

        with mock.patch.dict(os.environ, {}, clear=True), \
                mock.patch("server.model_gateway.gateway.time.sleep"):
            ModelGateway(DashScopeAdapter("key", transport=dash),
                         GeminiAdapter("key", transport=google)).understand_image(
                    "data:image/png;base64,YQ==", "extract")
            self.assertEqual(attempts[:4], ["qwen3-vl-plus"] * 3 + ["qwen3.8-flash"])
            captured = []
            DashScopeAdapter("key", transport=lambda u, h, b, t, c, p: captured.append(b["model"]) or {
                "choices": [{"message": {"content": "{}"}}]}).generate(
                ModelRequest("understand_image", "x", None, "data:image/png;base64,YQ=="))
            self.assertEqual(captured, ["qwen3-vl-plus"])
            self.assertEqual(GeminiAdapter("key").fast_model, "gemini-3.5-flash")
            self.assertEqual(GeminiAdapter("key").pro_model, "gemini-3.1-pro-preview")
        for name in (*attempts, *captured):
            for bad in retired:
                self.assertNotIn(bad, name)

    def test_vlm_and_probe_defaults_exclude_retired_models(self):
        from server.vlm_adapter import DualVLMAdapter
        from pipeline.extract_book_problems import build_dashscope_probe_candidates
        retired = ("qwen-vl-plus", "qwen-vl-max", "gemini-2.5-flash")
        with mock.patch.dict(os.environ, {}, clear=True):
            probes = build_dashscope_probe_candidates()
        self.assertEqual(probes, ["qwen3-vl-plus", "qwen3.8-flash"])
        self.assertEqual(DualVLMAdapter.BACKUP_MODEL, "qwen4-max")
        for name in (*probes, DualVLMAdapter.BACKUP_MODEL, *DualVLMAdapter.BAILIAN_MODEL_CANDIDATES):
            self.assertNotIn(name, retired)

    def test_forbidden_endpoint_and_cancel(self):
        with self.assertRaises(GatewayError) as blocked:
            DashScopeAdapter("key", endpoint=("https://"
                "ark.cn-beijing.volces.com")).generate(
                ModelRequest("solve_math", "x"))
        self.assertEqual(blocked.exception.code, "FORBIDDEN_ENDPOINT")
        event = threading.Event()
        event.set()
        from server.model_gateway._http import post_json
        with self.assertRaises(GatewayError) as cancelled:
            post_json("https://example.org", {}, {}, 1, event, "test")
        self.assertEqual(cancelled.exception.code, "CANCELLED")

    def test_invalid_json_and_audit_redaction(self):
        def malformed(url, headers, body, timeout, cancel, provider):
            return {"choices": [{"message": {"content": "not JSON"}}]}

        with self.assertRaises(GatewayError) as invalid:
            DashScopeAdapter("key", transport=malformed).generate(
                ModelRequest("solve_math", "x", json_output=True))
        self.assertEqual(invalid.exception.code, "INVALID_JSON_OUTPUT")

        from server.model_gateway.types import ModelResponse
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "sample-secret-123456"}):
            record = ModelResponse("gemini", "gemini-3.5-flash", "audit_multimodal", 2.0,
                                   request_id="trace-sample-secret-123456").audit_record()
        self.assertNotIn("sample-secret-123456", json.dumps(record))

    def test_tts_endpoint_override_is_blocked_before_network(self):
        from server.tts_service import SynthesizeTTSService
        import urllib.request

        blocked_url = ("https://"
                       "ark.cn-beijing.volces.com/api/v1/tts")
        with tempfile.TemporaryDirectory() as temp:
            service = SynthesizeTTSService(
                cache_dir=temp, provider_mode="bailian_cosyvoice", dashscope_api_key="test-key",
                cosyvoice_endpoint=blocked_url, allow_stub_fallback=False)
            with mock.patch.object(urllib.request, "urlopen") as spy_open:
                with self.assertRaises(ValueError) as blocked:
                    service._synthesize_cosyvoice("你好", "longxiaoxia_v3", "+0%")
                self.assertEqual(str(blocked.exception), "forbidden_volcengine_api")
                self.assertEqual(spy_open.call_count, 0)

    def test_standard_transport_error_codes(self):
        def timed_out(*args):
            raise TimeoutError("transport timeout")

        with self.assertRaises(GatewayError) as timeout:
            GeminiAdapter("key", transport=timed_out).generate(ModelRequest("solve_math", "x"))
        self.assertEqual(timeout.exception.code, "TIMEOUT")
        self.assertTrue(timeout.exception.retryable)

        def limited(url, *args):
            raise urllib.error.HTTPError(url, 429, "rate limit", hdrs=None, fp=None)

        with self.assertRaises(GatewayError) as rate:
            DashScopeAdapter("key", transport=limited).generate(ModelRequest("solve_math", "x"))
        self.assertEqual(rate.exception.code, "RATE_LIMITED")

    def test_two_exponential_retries_then_dashscope_model_failover(self):
        attempts = []

        def primary(url, headers, body, timeout, cancel, provider):
            attempts.append((provider, body["model"]))
            if body["model"] == "qwen3.8-flash":
                return {"choices": [{"message": {"content": "{}"}}]}
            raise urllib.error.HTTPError(url, 503, "temporary", hdrs=None, fp=None)

        gateway = ModelGateway(DashScopeAdapter("key", transport=primary), GeminiAdapter("key"))
        with mock.patch("server.model_gateway.gateway.time.sleep") as sleep:
            result = gateway.plan_pedagogy("x", provider="dashscope", model="qwen3.5-plus")
        self.assertEqual(result.provider, "dashscope")
        self.assertEqual(result.model, "qwen3.8-flash")
        self.assertEqual(attempts, [("dashscope", "qwen3.5-plus")] * 3
                         + [("dashscope", "qwen3.8-flash")])
        self.assertEqual([call.args[0] for call in sleep.call_args_list], [1.5, 3.0])

    def test_gemini_primary_falls_back_to_dashscope_after_retries(self):
        attempts = []

        def google(url, headers, body, timeout, cancel, provider):
            attempts.append("gemini")
            raise TimeoutError("temporary")

        def dash(url, headers, body, timeout, cancel, provider):
            attempts.append(body["model"])
            return {"choices": [{"message": {"content": "{}"}}]}

        gateway = ModelGateway(DashScopeAdapter("key", transport=dash),
                               GeminiAdapter("key", transport=google))
        with mock.patch("server.model_gateway.gateway.time.sleep"):
            result = gateway.plan_pedagogy("x", provider="gemini", model="gemini-3.5-flash")
        self.assertEqual((result.provider, result.model), ("dashscope", "qwen3.5-plus"))
        self.assertEqual(attempts, ["gemini"] * 3 + ["qwen3.5-plus"])

    def test_non_transient_http_error_skips_retry_but_still_fails_over(self):
        attempts = []

        def bad_request(url, headers, body, timeout, cancel, provider):
            attempts.append(body["model"])
            raise urllib.error.HTTPError(url, 400, "bad request", hdrs=None, fp=None)

        def google(url, headers, body, timeout, cancel, provider):
            attempts.append("gemini")
            return {"candidates": [{"content": {"parts": [{"text": "{}"}]}}]}

        gateway = ModelGateway(DashScopeAdapter("key", transport=bad_request),
                               GeminiAdapter("key", transport=google))
        result = gateway.plan_pedagogy("x", model="qwen3.5-plus")
        self.assertEqual(result.provider, "gemini")
        self.assertEqual(attempts, ["qwen3.5-plus", "qwen3.8-flash", "gemini"])

    def test_invalid_json_and_empty_candidates_are_retryable_and_fail_over(self):
        for malformed in ("not-json", None):
            attempts = []

            def dash(url, headers, body, timeout, cancel, provider):
                attempts.append("dashscope")
                if malformed is None:
                    return {"choices": []}
                return {"choices": [{"message": {"content": malformed}}]}

            def google(url, headers, body, timeout, cancel, provider):
                attempts.append("gemini")
                return {"candidates": [{"content": {"parts": [{"text": "{}"}]}}]}

            gateway = ModelGateway(DashScopeAdapter("key", transport=dash),
                                   GeminiAdapter("key", transport=google))
            with mock.patch("server.model_gateway.gateway.time.sleep"):
                result = gateway.plan_pedagogy("x", provider="dashscope", model="qwen3.5-plus")
            self.assertEqual(result.provider, "gemini")
            self.assertEqual(attempts, ["dashscope"] * 3 + ["dashscope"] * 3 + ["gemini"])

    def test_transient_retry_and_cancelled_request(self):
        attempts = []

        def flaky(url, headers, body, timeout, cancel, provider):
            attempts.append(body["model"])
            if len(attempts) == 1:
                raise TimeoutError("temporary")
            return {"choices": [{"message": {"content": "{}"}}]}

        gateway = ModelGateway(DashScopeAdapter("key", transport=flaky), GeminiAdapter("key"))
        with mock.patch("server.model_gateway.gateway.time.sleep") as sleep:
            result = gateway.plan_pedagogy("x", model="qwen-plus")
        self.assertEqual(result.parsed_json, {})
        self.assertEqual(attempts, ["qwen-plus", "qwen-plus"])
        sleep.assert_called_once_with(1.5)

        event = threading.Event()
        event.set()
        with self.assertRaises(GatewayError) as cancelled:
            gateway.plan_pedagogy("x", cancel_event=event)
        self.assertEqual(cancelled.exception.code, "CANCELLED")


    def test_multi_image_gemini_and_dashscope_order(self):
        images = tuple(f"data:image/png;base64,{encoded}" for encoded in
                       ("YQ==", "Yg==", "Yw==", "ZA==", "ZQ==", "Zg=="))
        seen = {}

        def google(url, headers, body, timeout, cancel, provider):
            seen["parts"] = body["contents"][0]["parts"]
            return {"candidates": [{"content": {"parts": [{"text": "{}"}]}}]}

        def dash(url, headers, body, timeout, cancel, provider):
            seen["content"] = body["messages"][0]["content"]
            seen["model"] = body["model"]
            return {"choices": [{"message": {"content": "{}"}}]}

        request = ModelRequest("audit_multimodal", "check frames", images=images)
        GeminiAdapter("key", transport=google).generate(request)
        DashScopeAdapter("key", transport=dash).generate(request)
        self.assertEqual(seen["parts"], [{"text": "check frames"}] + [
            {"inline_data": {"mime_type": "image/png", "data": image.split(",", 1)[1]}}
            for image in images])
        self.assertEqual(seen["content"], [
            {"type": "image_url", "image_url": {"url": image}} for image in images
        ] + [{"type": "text", "text": "check frames"}])
        self.assertEqual(seen["model"], "qwen3-vl-plus")

    def test_multi_image_blocks_volcengine_and_overlimit(self):
        image = "data:image/png;base64,YQ=="
        forbidden = "https://ark.cn-beijing." + "vol" + "ces.com/image.png"
        for adapter in (GeminiAdapter("key"), DashScopeAdapter("key")):
            with self.subTest(adapter=type(adapter).__name__):
                with self.assertRaises(GatewayError) as blocked:
                    adapter.generate(ModelRequest("audit_multimodal", "x",
                                                  images=(image, image, image, forbidden)))
                self.assertEqual(blocked.exception.code, "FORBIDDEN_ENDPOINT")
                with self.assertRaises(GatewayError) as overlimit:
                    adapter.generate(ModelRequest("audit_multimodal", "x", images=(image,) * 13))
                self.assertEqual(overlimit.exception.code, "UPSTREAM_ERROR")
                self.assertFalse(overlimit.exception.retryable)

    def test_audit_multimodal_failover_uses_vlm_and_records_actual_model(self):
        attempts = []
        images = ("data:image/png;base64,YQ==",) * 6

        def google(url, headers, body, timeout, cancel, provider):
            attempts.append((provider, "gemini", len(body["contents"][0]["parts"]) - 1))
            raise GatewayError("UPSTREAM_ERROR", provider, retryable=False)

        def dash(url, headers, body, timeout, cancel, provider):
            model = body["model"]
            attempts.append((provider, model, len(body["messages"][0]["content"]) - 1))
            if model == "qwen3-vl-plus":
                raise GatewayError("UPSTREAM_ERROR", provider, retryable=False)
            return {"choices": [{"message": {"content": "{}"}}]}

        gateway = ModelGateway(DashScopeAdapter("key", transport=dash),
                               GeminiAdapter("key", transport=google))
        with mock.patch.dict(os.environ, {}, clear=True):
            resp = gateway.audit_multimodal("check", provider="gemini",
                                           model="gemini-3.1-pro-preview", images=images)
        self.assertEqual(attempts, [("gemini", "gemini", 6),
                                    ("dashscope", "qwen3-vl-plus", 6),
                                    ("dashscope", "qwen3.8-flash", 6)])
        self.assertNotIn("qwen3.5-plus", [attempt[1] for attempt in attempts])
        self.assertEqual(resp.requested_provider, "gemini")
        self.assertEqual(resp.requested_model, "gemini-3.1-pro-preview")
        self.assertEqual((resp.provider, resp.model), ("dashscope", "qwen3.8-flash"))
        self.assertIs(resp.fallback_used, True)

    def test_default_audit_model_same_cloud_fallback_is_recorded(self):
        attempts = []
        image = "data:image/png;base64,YQ=="

        def dash(url, headers, body, timeout, cancel, provider):
            attempts.append(body["model"])
            if body["model"] == "qwen3-vl-plus":
                raise GatewayError("UPSTREAM_ERROR", provider, retryable=False)
            return {"choices": [{"message": {"content": "{}"}}]}

        gateway = ModelGateway(DashScopeAdapter("key", transport=dash), GeminiAdapter("key"))
        with mock.patch.dict(os.environ, {}, clear=True):
            resp = gateway.audit_multimodal("check", provider="dashscope", model="",
                                           images=(image,))
        ledger = ExecutionLedger()
        ledger.record(resp)
        self.assertEqual(attempts, ["qwen3-vl-plus", "qwen3.8-flash"])
        self.assertEqual(resp.requested_model, "qwen3-vl-plus")
        self.assertIs(resp.fallback_used, True)
        self.assertEqual(ledger.summary()["fallback_count"], 1)

    def test_effective_images_rejects_false_non_sequences(self):
        for images in ("", {}):
            with self.subTest(images=images), self.assertRaises(GatewayError) as caught:
                effective_images(ModelRequest("audit_multimodal", "check", images=images))
            self.assertEqual(caught.exception.code, "UPSTREAM_ERROR")
            self.assertEqual(caught.exception.detail, "invalid response")
            self.assertIs(caught.exception.retryable, False)

    def test_understand_image_records_fallback_telemetry(self):
        def dash(url, headers, body, timeout, cancel, provider):
            raise GatewayError("UPSTREAM_ERROR", provider, retryable=False)

        def google(url, headers, body, timeout, cancel, provider):
            return {"candidates": [{"content": {"parts": [{"text": "{}"}]}}]}

        gateway = ModelGateway(DashScopeAdapter("key", transport=dash),
                               GeminiAdapter("key", transport=google))
        resp = gateway.understand_image("data:image/png;base64,YQ==", "extract",
                                        model="qwen3-vl-plus")
        self.assertEqual(resp.requested_provider, "dashscope")
        self.assertEqual(resp.requested_model, "qwen3-vl-plus")
        self.assertEqual(resp.provider, "gemini")
        self.assertIs(resp.fallback_used, True)

    def test_execution_ledger_summary_and_redaction(self):
        ledger = ExecutionLedger()
        response = ModelResponse("dashscope", "qwen3.8-flash", "audit_multimodal", 1.234,
                                 TokenUsage(2, 3, 5), request_id="trace-sample-secret-123456",
                                 requested_provider="gemini", requested_model="gemini-pro",
                                 fallback_used=True)
        stub = SimpleNamespace(provider="dashscope", model="qwen3.8-flash",
                               capability="step-sample-secret-123456", latency_ms=2.345,
                               usage=SimpleNamespace(prompt_tokens=4, completion_tokens=6,
                                                     total_tokens=10),
                               requested_provider="dashscope", requested_model="qwen3-vl-plus",
                               fallback_used=False)
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "sample-secret-123456"}):
            ledger.record(response)
            ledger.record(stub)
        summary = ledger.summary()
        self.assertEqual(summary["total_calls"], 2)
        self.assertEqual((summary["total_tokens"], summary["prompt_tokens"],
                          summary["completion_tokens"]), (15, 6, 9))
        self.assertEqual(summary["total_latency_ms"], 3.58)
        self.assertEqual(summary["executed_models"], ["dashscope:qwen3.8-flash"])
        self.assertEqual(summary["requested_models"], ["gemini:gemini-pro",
                                                        "dashscope:qwen3-vl-plus"])
        self.assertEqual(summary["fallback_count"], 1)
        self.assertEqual(summary["records"][0]["step"], "audit_multimodal")
        self.assertNotIn("sample-secret-123456", json.dumps(summary))


if __name__ == "__main__":
    unittest.main()
