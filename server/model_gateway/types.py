"""Provider-neutral request, response and error contracts."""

from __future__ import annotations

from dataclasses import dataclass, field
import os
import re
from typing import Any, Dict, Optional

ERROR_CODES = frozenset({
    "MISSING_API_KEY", "FORBIDDEN_ENDPOINT", "TIMEOUT", "CANCELLED",
    "RATE_LIMITED", "UPSTREAM_ERROR", "INVALID_JSON_OUTPUT",
})


class GatewayError(Exception):
    def __init__(self, code: str, provider: str = "", detail: str = "",
                 retryable: bool | None = None) -> None:
        if code not in ERROR_CODES:
            raise ValueError("Unknown gateway error code")
        self.code = code
        self.provider = provider
        self.retryable = (code in ("TIMEOUT", "RATE_LIMITED", "UPSTREAM_ERROR")
                          if retryable is None else retryable)
        # Never retain upstream exception text: it may include a credential or request URL.
        self.detail = detail if detail in ("", "invalid response", "no candidates") else ""
        super().__init__(f"{provider}: {code}")


@dataclass
class TokenUsage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0

    def to_dict(self) -> Dict[str, int]:
        return vars(self).copy()

    def __getitem__(self, name: str) -> int:
        return self.to_dict()[name]


@dataclass
class ModelRequest:
    capability: str
    prompt: str
    model: str = ""
    image: Optional[str] = None
    json_output: bool = False
    enable_thinking: bool = False
    timeout_sec: float = 30.0
    cancel_event: Optional[Any] = None
    max_tokens: int = 8192
    provider: str = ""
    images: tuple[str, ...] = ()


def effective_images(request: ModelRequest) -> list[str]:
    """Return the legacy image followed by any additional images."""
    invalid = GatewayError("UPSTREAM_ERROR", request.provider or "gateway",
                           "invalid response", retryable=False)
    images: list[str] = []
    if request.image is not None:
        if not isinstance(request.image, str) or not request.image:
            raise invalid
        images.append(request.image)
    if request.images is not None:
        if not isinstance(request.images, (tuple, list)):
            raise invalid
        if any(not isinstance(image, str) or not image for image in request.images):
            raise invalid
        images.extend(request.images)
    if len(images) > 12:
        raise invalid
    return images


def _safe_audit_string(value: Any) -> Optional[str]:
    if value is None:
        return None
    cleaned = str(value)
    for name, secret in os.environ.items():
        if (name.endswith(("_API_KEY", "_ACCESS_TOKEN", "_SECRET"))
                and len(secret) >= 6):
            cleaned = cleaned.replace(secret, "[REDACTED]")
    return re.sub(r"(?i)(?:sk|AIza)[A-Za-z0-9_-]{12,}", "[REDACTED]", cleaned)


@dataclass
class ModelResponse:
    provider: str
    model: str
    capability: str
    latency_ms: float
    usage: TokenUsage = field(default_factory=TokenUsage)
    text: str = ""
    parsed_json: Optional[Any] = None
    raw_finish_reason: Optional[str] = None
    request_id: Optional[str] = None
    requested_provider: str = ""
    requested_model: str = ""
    fallback_used: bool = False

    def to_dict(self) -> Dict[str, Any]:
        return {
            "provider": self.provider, "model": self.model,
            "capability": self.capability, "latency_ms": self.latency_ms,
            "usage": self.usage.to_dict(), "text": self.text,
            "parsed_json": self.parsed_json,
            "raw_finish_reason": self.raw_finish_reason,
            "request_id": self.request_id,
            "requested_provider": self.requested_provider,
            "requested_model": self.requested_model,
            "fallback_used": self.fallback_used,
        }

    def audit_record(self) -> Dict[str, Any]:
        """Safe telemetry: excludes prompts, images, response bodies and credentials."""
        return {
            "provider": _safe_audit_string(self.provider),
            "model": _safe_audit_string(self.model),
            "capability": _safe_audit_string(self.capability),
            "latency_ms": self.latency_ms,
            "usage": vars(self.usage).copy(),
            "request_id": _safe_audit_string(self.request_id),
            "requested_provider": _safe_audit_string(self.requested_provider),
            "requested_model": _safe_audit_string(self.requested_model),
            "fallback_used": self.fallback_used,
        }


class ExecutionLedger:
    """Accumulate safe, response-only execution telemetry for one workflow."""

    def __init__(self) -> None:
        self._records: list[Dict[str, Any]] = []

    def record(self, response: Any, *, step: str = "") -> None:
        audit = getattr(response, "audit_record", None)
        if callable(audit):
            rec = dict(audit())
        else:
            usage = getattr(response, "usage", None)
            if isinstance(usage, dict):
                usage_dict = {key: usage.get(key, 0) for key in
                              ("prompt_tokens", "completion_tokens", "total_tokens")}
            else:
                usage_dict = {key: getattr(usage, key, 0) for key in
                              ("prompt_tokens", "completion_tokens", "total_tokens")}
            rec = {
                "provider": _safe_audit_string(getattr(response, "provider", "")),
                "model": _safe_audit_string(getattr(response, "model", "")),
                "capability": _safe_audit_string(getattr(response, "capability", "")),
                "latency_ms": getattr(response, "latency_ms", 0),
                "usage": usage_dict,
                "requested_provider": _safe_audit_string(getattr(response, "requested_provider", "")),
                "requested_model": _safe_audit_string(getattr(response, "requested_model", "")),
                "fallback_used": bool(getattr(response, "fallback_used", False)),
            }
        rec["step"] = _safe_audit_string(step or rec.get("capability", ""))
        self._records.append(rec)

    def summary(self) -> Dict[str, Any]:
        def number(value: Any) -> float:
            try:
                return float(value or 0)
            except (TypeError, ValueError, OverflowError):
                return 0.0

        def usage_total(key: str) -> int:
            return sum(int(number((rec.get("usage") or {}).get(key)))
                       for rec in self._records)

        def models(provider_key: str, model_key: str) -> list[str]:
            return list(dict.fromkeys(
                f"{rec[provider_key]}:{rec[model_key]}" for rec in self._records
                if rec.get(provider_key) and rec.get(model_key)
            ))

        return {
            "total_calls": len(self._records),
            "total_tokens": usage_total("total_tokens"),
            "prompt_tokens": usage_total("prompt_tokens"),
            "completion_tokens": usage_total("completion_tokens"),
            "total_latency_ms": round(sum(number(rec.get("latency_ms"))
                                          for rec in self._records), 2),
            "executed_models": models("provider", "model"),
            "requested_models": models("requested_provider", "requested_model"),
            "fallback_count": sum(rec.get("fallback_used") is True for rec in self._records),
            "records": list(self._records),
        }
