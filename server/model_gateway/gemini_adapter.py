"""Gemini REST adapter with header-only API-key authentication."""

from __future__ import annotations

import base64
import binascii
import json
import os
import re
import time
import urllib.error
from typing import Any, Callable, Dict, Optional
from urllib.parse import quote

from server.multimodal_lesson_schema import is_forbidden_volcengine_endpoint
from ._http import post_json
from .types import GatewayError, ModelRequest, ModelResponse, TokenUsage, effective_images

DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models"


class GeminiAdapter:
    def __init__(self, api_key: Optional[str] = None, base_url: str = DEFAULT_BASE_URL,
                 transport: Optional[Callable[..., Dict[str, Any]]] = None) -> None:
        self.api_key = api_key if api_key is not None else os.environ.get("GEMINI_API_KEY", "")
        self.base_url = base_url.rstrip("/")
        self.transport = transport or post_json
        self.fast_model = os.environ.get("GEMINI_FAST_MODEL", "gemini-3.5-flash")
        self.pro_model = os.environ.get("GEMINI_PRO_MODEL", "gemini-3.1-pro-preview")

    def generate(self, request: ModelRequest) -> ModelResponse:
        imgs = effective_images(request)
        if (is_forbidden_volcengine_endpoint(self.base_url)
                or any(is_forbidden_volcengine_endpoint(image) for image in imgs)):
            raise GatewayError("FORBIDDEN_ENDPOINT", "gemini")
        if not self.api_key:
            raise GatewayError("MISSING_API_KEY", "gemini")
        model = request.model or (self.pro_model if request.capability in
                                  ("audit_multimodal", "repair_artifact") else self.fast_model)
        parts: list = [{"text": request.prompt}]
        for image in imgs:
            if image.startswith("data:"):
                try:
                    header, encoded = image.split(",", 1)
                except ValueError:
                    raise GatewayError("UPSTREAM_ERROR", "gemini", "invalid response") from None
                mime = header[5:].split(";", 1)[0]
                try:
                    base64.b64decode(encoded, validate=True)
                except (ValueError, binascii.Error):
                    raise GatewayError("UPSTREAM_ERROR", "gemini", "invalid response") from None
                parts.append({"inline_data": {"mime_type": mime, "data": encoded}})
            elif image.startswith(("https://", "http://")):
                # REST supports file_data for public image URLs.
                parts.append({"file_data": {"mime_type": "image/jpeg", "file_uri": image}})
            else:
                raise GatewayError("UPSTREAM_ERROR", "gemini", "invalid response")
        payload: Dict[str, Any] = {"contents": [{"role": "user", "parts": parts}],
                                   "generationConfig": {"maxOutputTokens": request.max_tokens}}
        if not request.enable_thinking:
            payload["generationConfig"]["thinkingConfig"] = (
                {"thinkingBudget": 0} if "flash" in model.lower() else {"thinkingLevel": "low"}
            )
        if request.json_output:
            payload["generationConfig"]["responseMimeType"] = "application/json"
        url = self.base_url + "/" + quote(model, safe="") + ":generateContent"
        start = time.perf_counter()
        try:
            body = self.transport(url, {"x-goog-api-key": self.api_key,
                                        "Content-Type": "application/json"}, payload,
                                  request.timeout_sec, request.cancel_event, "gemini")
        except GatewayError:
            raise
        except urllib.error.HTTPError as exc:
            raise GatewayError("RATE_LIMITED" if exc.code == 429 else "UPSTREAM_ERROR", "gemini",
                               retryable=exc.code in (429, 500, 502, 503, 504)) from None
        except TimeoutError:
            raise GatewayError("TIMEOUT", "gemini", retryable=True) from None
        except urllib.error.URLError:
            raise GatewayError("UPSTREAM_ERROR", "gemini", retryable=True) from None
        except Exception:
            raise GatewayError("UPSTREAM_ERROR", "gemini") from None
        try:
            candidate = body["candidates"][0]
            text = "".join(part.get("text", "") for part in candidate["content"]["parts"]
                           if not part.get("thought"))
            usage = body.get("usageMetadata") or {}
            json_text = re.sub(r"^```(?:json)?\s*\n?([\s\S]*?)\s*```$", r"\1", text.strip(),
                               flags=re.IGNORECASE) if request.json_output else text
            if request.json_output:
                try:
                    parsed = json.loads(json_text, strict=False)
                except json.JSONDecodeError:
                    # Escape stray invalid backslashes (e.g., `\'` or `\<newline>` inside embedded JS code)
                    repaired = re.sub(r'\\(?![\\"/bfnrtu])', r'\\\\', json_text)
                    parsed = json.loads(repaired, strict=False)
            else:
                parsed = None
            if request.json_output and not isinstance(parsed, (dict, list)):
                raise ValueError("non-object JSON")
            return ModelResponse("gemini", model, request.capability,
                                 round((time.perf_counter() - start) * 1000, 2),
                                 TokenUsage(int(usage.get("promptTokenCount") or 0),
                                            int(usage.get("candidatesTokenCount") or 0),
                                            int(usage.get("totalTokenCount") or
                                                ((usage.get("promptTokenCount") or 0) + (usage.get("candidatesTokenCount") or 0)))),
                                 text, parsed, candidate.get("finishReason"), body.get("responseId"))
        except (ValueError, json.JSONDecodeError):
            raise GatewayError("INVALID_JSON_OUTPUT", "gemini", retryable=True) from None
        except (KeyError, IndexError, TypeError):
            raise GatewayError("UPSTREAM_ERROR", "gemini", "invalid response", retryable=True) from None
