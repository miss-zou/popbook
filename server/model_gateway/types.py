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

    def to_dict(self) -> Dict[str, Any]:
        return {
            "provider": self.provider, "model": self.model,
            "capability": self.capability, "latency_ms": self.latency_ms,
            "usage": self.usage.to_dict(), "text": self.text,
            "parsed_json": self.parsed_json,
            "raw_finish_reason": self.raw_finish_reason,
            "request_id": self.request_id,
        }

    def audit_record(self) -> Dict[str, Any]:
        """Safe telemetry: excludes prompts, images, response bodies and credentials."""
        def safe(value: Optional[str]) -> Optional[str]:
            if value is None:
                return None
            cleaned = str(value)
            for name, secret in os.environ.items():
                if (name.endswith(("_API_KEY", "_ACCESS_TOKEN", "_SECRET"))
                        and len(secret) >= 6):
                    cleaned = cleaned.replace(secret, "[REDACTED]")
            cleaned = re.sub(r"(?i)(?:sk|AIza)[A-Za-z0-9_-]{12,}", "[REDACTED]", cleaned)
            return cleaned
        return {
            "provider": safe(self.provider), "model": safe(self.model),
            "capability": safe(self.capability), "latency_ms": self.latency_ms,
            "usage": vars(self.usage).copy(), "request_id": safe(self.request_id),
        }
