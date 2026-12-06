"""DashScope OpenAI-compatible model adapter."""

from __future__ import annotations

import json
import os
import time
import urllib.error
from typing import Any, Callable, Dict, Optional

from server.multimodal_lesson_schema import is_forbidden_volcengine_endpoint
from ._http import post_json
from .types import GatewayError, ModelRequest, ModelResponse, TokenUsage, effective_images

DEFAULT_ENDPOINT = "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions"


class DashScopeAdapter:
    def __init__(self, api_key: Optional[str] = None, endpoint: str = DEFAULT_ENDPOINT,
                 transport: Optional[Callable[..., Dict[str, Any]]] = None) -> None:
        self.api_key = api_key if api_key is not None else os.environ.get("DASHSCOPE_API_KEY", "")
        self.endpoint = endpoint
        self.transport = transport or post_json

    def generate(self, request: ModelRequest) -> ModelResponse:
        imgs = effective_images(request)
        if (is_forbidden_volcengine_endpoint(self.endpoint)
                or any(is_forbidden_volcengine_endpoint(image) for image in imgs)):
            raise GatewayError("FORBIDDEN_ENDPOINT", "dashscope")
        if not self.api_key:
            raise GatewayError("MISSING_API_KEY", "dashscope")
        model = request.model or (os.environ.get("DASHSCOPE_VLM_MODEL", "qwen3-vl-plus") if imgs else "qwen-plus")
        content: Any = request.prompt
        if imgs:
            content = ([{"type": "image_url", "image_url": {"url": image}} for image in imgs]
                       + [{"type": "text", "text": request.prompt}])
        payload: Dict[str, Any] = {
            "model": model, "messages": [{"role": "user", "content": content}],
            "max_tokens": request.max_tokens,
            "enable_thinking": bool(request.enable_thinking),
        }
        if request.json_output:
            payload["response_format"] = {"type": "json_object"}
        start = time.perf_counter()
        try:
            body = self.transport(self.endpoint, {"Authorization": "Bearer " + self.api_key,
                                                  "Content-Type": "application/json"}, payload,
                                  request.timeout_sec, request.cancel_event, "dashscope")
        except GatewayError:
            raise
        except urllib.error.HTTPError as exc:
            raise GatewayError("RATE_LIMITED" if exc.code == 429 else "UPSTREAM_ERROR", "dashscope",
                               retryable=exc.code in (429, 500, 502, 503, 504)) from None
        except TimeoutError:
            raise GatewayError("TIMEOUT", "dashscope", retryable=True) from None
        except urllib.error.URLError:
            raise GatewayError("UPSTREAM_ERROR", "dashscope", retryable=True) from None
        except Exception:
            raise GatewayError("UPSTREAM_ERROR", "dashscope") from None
        try:
            choice = body["choices"][0]
            raw_content = choice["message"]["content"]
            text = "".join(str(item.get("text", "")) for item in raw_content if isinstance(item, dict)) if isinstance(raw_content, list) else str(raw_content)
            usage = body.get("usage") or {}
            parsed = json.loads(text) if request.json_output else None
            if (request.json_output and isinstance(parsed, list) and len(parsed) == 1
                    and isinstance(parsed[0], dict) and isinstance(parsed[0].get("text"), str)):
                try:
                    inner_text = parsed[0]["text"]
                    inner = json.loads(inner_text)
                    if isinstance(inner, (dict, list)):
                        parsed = inner
                        text = inner_text
                except (ValueError, TypeError):
                    pass
            if request.json_output and not isinstance(parsed, (dict, list)):
                raise ValueError("non-object JSON")
            return ModelResponse("dashscope", model, request.capability,
                                 round((time.perf_counter() - start) * 1000, 2),
                                 TokenUsage(int(usage.get("prompt_tokens") or 0),
                                            int(usage.get("completion_tokens") or 0),
                                            int(usage.get("total_tokens") or
                                                ((usage.get("prompt_tokens") or 0) + (usage.get("completion_tokens") or 0)))),
                                 text, parsed, choice.get("finish_reason"), body.get("id"))
        except (ValueError, json.JSONDecodeError):
            raise GatewayError("INVALID_JSON_OUTPUT", "dashscope", retryable=True) from None
        except (KeyError, IndexError, TypeError):
            raise GatewayError("UPSTREAM_ERROR", "dashscope", "invalid response", retryable=True) from None
