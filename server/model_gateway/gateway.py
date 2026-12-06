"""Unified capability gateway and cross-cloud image failover."""

from __future__ import annotations

import os
import time
from dataclasses import replace
from typing import Any, Optional, Sequence

from .dashscope_adapter import DashScopeAdapter
from .gemini_adapter import GeminiAdapter
from .types import GatewayError, ModelRequest, ModelResponse, effective_images


class ModelGateway:
    def __init__(self, dashscope: Optional[DashScopeAdapter] = None,
                 gemini: Optional[GeminiAdapter] = None) -> None:
        self.dashscope = dashscope or DashScopeAdapter()
        self.gemini = gemini or GeminiAdapter()

    def understand_image(self, image: str, prompt: str, *, model: Optional[str] = None,
                         timeout_sec: float = 30.0, cancel_event=None,
                         json_output: bool = True) -> ModelResponse:
        return self._capability("understand_image", prompt, model=model or "", image=image,
                                json_output=json_output, timeout_sec=timeout_sec,
                                cancel_event=cancel_event)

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
    def _fallback_candidates(provider: str, model: str, *,
                             has_images: bool = False) -> list[tuple[str, str]]:
        gemini_model = os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash")
        dash_only = (provider == "dashscope" and
                     os.environ.get("BIVVIA_DISABLE_GEMINI_FALLBACK", "").strip().lower()
                     in ("1", "true", "yes"))
        if dash_only:
            candidates = ([
                ("dashscope", os.environ.get("DASHSCOPE_VLM_MODEL", "qwen4-35b-a3b")),
                ("dashscope", "qwen4-35b-a3b"),
                ("dashscope", "qwen4-max"),
                ("dashscope", "qwen-vl-ocr"),
            ] if has_images else [
                ("dashscope", "qwen4-35b-a3b"),
                ("dashscope", "qwen-flash"),
                ("dashscope", "qwen-plus"),
                ("dashscope", "qwen4-max"),
            ])
            return list(dict.fromkeys((p, m) for p, m in candidates if (p, m) != (provider, model)))
        if has_images:
            dash_vlm = os.environ.get("DASHSCOPE_VLM_MODEL", "qwen3-vl-plus")
            candidates = ([("dashscope", dash_vlm), ("dashscope", "qwen3.8-flash")] if dash_only else
                          [("dashscope", "qwen3.8-flash"), ("gemini", gemini_model)]
                          if provider == "dashscope" else
                          [("dashscope", dash_vlm), ("dashscope", "qwen3.8-flash")])
        else:
            dash_model = os.environ.get("DASHSCOPE_MATH_MODEL", "qwen3.5-plus")
            candidates = ([("dashscope", "qwen-plus"), ("dashscope", "qwen3.5-flash"),
                           ("dashscope", "qwen3.8-flash"), ("dashscope", dash_model)] if dash_only else
                          [("dashscope", "qwen3.8-flash"), ("gemini", gemini_model)]
                          if provider == "dashscope" else
                          [("dashscope", dash_model), ("dashscope", "qwen3.8-flash")])
        return list(dict.fromkeys((p, m) for p, m in candidates if (p, m) != (provider, model)))

    def _capability(self, capability: str, prompt: str, *, provider: str = "dashscope",
                    model: str = "", image: Optional[str] = None,
                    images: Optional[Sequence[str]] = None, json_output: bool = True,
                    timeout_sec: float = 30.0, cancel_event=None) -> ModelResponse:
        adapters = {"dashscope": self.dashscope, "gemini": self.gemini}
        if provider not in adapters:
            raise ValueError("Unsupported provider")
        if images is not None and not isinstance(images, (list, tuple)):
            raise GatewayError("UPSTREAM_ERROR", provider, "invalid response", retryable=False)
        images_tuple = tuple(images) if images is not None else ()
        request = ModelRequest(capability, prompt, model, image, json_output,
                               False, timeout_sec, cancel_event,
                               images=images_tuple, provider=provider)
        has_images = bool(effective_images(request))
        strict_qwen4 = provider == "dashscope" and os.environ.get("BIVVIA_DISABLE_GEMINI_FALLBACK", "").strip().lower() in ("1", "true", "yes")
        primary_model = model or (
            (os.environ.get("DASHSCOPE_VLM_MODEL", "qwen4-35b-a3b" if strict_qwen4 else "qwen3-vl-plus") if has_images else "qwen4-35b-a3b" if strict_qwen4 else "qwen-plus")
            if provider == "dashscope" else
            (self.gemini.pro_model if capability in ("audit_multimodal", "repair_artifact")
             else self.gemini.fast_model))
        candidates = [(provider, primary_model)] + self._fallback_candidates(
            provider, primary_model, has_images=has_images)
        last_error: Optional[GatewayError] = None
        for candidate_index, (candidate_provider, candidate_model) in enumerate(candidates):
            adapter = adapters[candidate_provider]
            candidate_request = replace(request, model=candidate_model,
                                        provider=candidate_provider)
            try:
                resp = self._generate_with_retries(adapter, candidate_request,
                                                   candidate_provider, cancel_event)
                resp.requested_provider = provider
                resp.requested_model = primary_model
                resp.fallback_used = ((candidate_index > 0) or (resp.provider != provider)
                                      or (resp.model != primary_model))
                return resp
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

    def audit_multimodal(self, prompt: str, *, images: Optional[Sequence[str]] = None,
                         **kwargs) -> ModelResponse:
        return self._capability("audit_multimodal", prompt, images=images, **kwargs)

    def repair_artifact(self, prompt: str, **kwargs) -> ModelResponse:
        return self._capability("repair_artifact", prompt, **kwargs)
