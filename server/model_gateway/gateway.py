"""Unified capability gateway and cross-cloud image failover."""

from __future__ import annotations

import os
import time
from dataclasses import replace
from typing import Optional

from .dashscope_adapter import DashScopeAdapter
from .gemini_adapter import GeminiAdapter
from .types import GatewayError, ModelRequest, ModelResponse


class ModelGateway:
    def __init__(self, dashscope: Optional[DashScopeAdapter] = None,
                 gemini: Optional[GeminiAdapter] = None) -> None:
        self.dashscope = dashscope or DashScopeAdapter()
        self.gemini = gemini or GeminiAdapter()

    def understand_image(self, image: str, prompt: str, *, model: Optional[str] = None,
                         timeout_sec: float = 30.0, cancel_event=None,
                         json_output: bool = True) -> ModelResponse:
        candidates = [model or os.environ.get("DASHSCOPE_VLM_MODEL", "qwen3-vl-plus"),
                      "qwen3.8-flash"]
        last_error: Optional[GatewayError] = None
        for candidate in dict.fromkeys(candidates):
            try:
                return self._generate_with_retries(
                    self.dashscope,
                    ModelRequest("understand_image", prompt, candidate, image, json_output,
                                 False, timeout_sec, cancel_event),
                    "dashscope", cancel_event,
                )
            except GatewayError as exc:
                if exc.code in ("CANCELLED", "FORBIDDEN_ENDPOINT"):
                    raise
                last_error = exc
        try:
            return self._generate_with_retries(
                self.gemini,
                ModelRequest("understand_image", prompt,
                             os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash"),
                             image, json_output, False, timeout_sec, cancel_event),
                "gemini", cancel_event,
            )
        except GatewayError as exc:
            if exc.code == "CANCELLED":
                raise
            raise exc from last_error

    @staticmethod
    def _wait_retry(delay: float, provider: str, cancel_event=None) -> None:
        if cancel_event is not None:
            if cancel_event.wait(delay):
                raise GatewayError("CANCELLED", provider)
        else:
            time.sleep(delay)

    def _generate_with_retries(self, adapter: Any, request: ModelRequest,
                               provider: str, cancel_event=None) -> ModelResponse:
        for attempt in range(3):
            if cancel_event is not None and cancel_event.is_set():
                raise GatewayError("CANCELLED", provider)
            try:
                return adapter.generate(request)
            except GatewayError as exc:
                if not exc.retryable or exc.code == "CANCELLED":
                    raise
                if attempt == 2:
                    raise
                self._wait_retry(1.5 if attempt == 0 else 3.0, provider, cancel_event)
        raise GatewayError("UPSTREAM_ERROR", provider)  # pragma: no cover

    @staticmethod
    def _fallback_candidates(provider: str, model: str) -> list[tuple[str, str]]:
        dash_model = os.environ.get("DASHSCOPE_MATH_MODEL", "qwen3.5-plus")
        gemini_model = os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash")
        candidates = ([("dashscope", "qwen3.8-flash"), ("gemini", gemini_model)]
                      if provider == "dashscope" else
                      [("dashscope", dash_model), ("dashscope", "qwen3.8-flash")])
        return list(dict.fromkeys((p, m) for p, m in candidates if (p, m) != (provider, model)))

    def _capability(self, capability: str, prompt: str, *, provider: str = "dashscope",
                    model: str = "", image: Optional[str] = None, json_output: bool = True,
                    timeout_sec: float = 30.0, cancel_event=None) -> ModelResponse:
        adapters = {"dashscope": self.dashscope, "gemini": self.gemini}
        if provider not in adapters:
            raise ValueError("Unsupported provider")
        request = ModelRequest(capability, prompt, model, image, json_output,
                               False, timeout_sec, cancel_event)
        candidates = [(provider, model)] + self._fallback_candidates(provider, model)
        last_error: Optional[GatewayError] = None
        for candidate_provider, candidate_model in candidates:
            adapter = adapters[candidate_provider]
            candidate_request = replace(request, model=candidate_model)
            try:
                return self._generate_with_retries(adapter, candidate_request,
                                                   candidate_provider, cancel_event)
            except GatewayError as exc:
                if exc.code in ("CANCELLED", "FORBIDDEN_ENDPOINT"):
                    raise
                last_error = exc
        if last_error is not None:
            raise last_error
        raise GatewayError("UPSTREAM_ERROR", provider)  # pragma: no cover

    def solve_math(self, prompt: str, **kwargs) -> ModelResponse:
        return self._capability("solve_math", prompt, **kwargs)

    def plan_pedagogy(self, prompt: str, **kwargs) -> ModelResponse:
        return self._capability("plan_pedagogy", prompt, **kwargs)

    def generate_av_script(self, prompt: str, **kwargs) -> ModelResponse:
        return self._capability("generate_av_script", prompt, **kwargs)

    def generate_scene(self, prompt: str, **kwargs) -> ModelResponse:
        kwargs.setdefault("provider", "gemini")
        return self._capability("generate_scene", prompt, **kwargs)

    def audit_multimodal(self, prompt: str, **kwargs) -> ModelResponse:
        return self._capability("audit_multimodal", prompt, **kwargs)

    def repair_artifact(self, prompt: str, **kwargs) -> ModelResponse:
        return self._capability("repair_artifact", prompt, **kwargs)
