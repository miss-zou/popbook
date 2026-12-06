"""Shared bounded HTTP transport; no secret-bearing exception text escapes."""

from __future__ import annotations

import json
import queue
import threading
import time
import urllib.error
import urllib.request
from typing import Any, Dict, Optional

from .types import GatewayError


def post_json(url: str, headers: Dict[str, str], payload: Dict[str, Any],
              timeout_sec: float, cancel_event: Optional[Any], provider: str) -> Dict[str, Any]:
    if cancel_event is not None and cancel_event.is_set():
        raise GatewayError("CANCELLED", provider)
    result_queue: queue.Queue = queue.Queue(maxsize=1)

    def worker() -> None:
        try:
            req = urllib.request.Request(url, json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                                         headers=headers, method="POST")
            with urllib.request.urlopen(req, timeout=timeout_sec) as response:
                result_queue.put((json.loads(response.read().decode("utf-8")), None))
        except Exception as exc:
            result_queue.put((None, exc))

    threading.Thread(target=worker, daemon=True).start()
    deadline = time.monotonic() + max(0.01, timeout_sec)
    while True:
        if cancel_event is not None and cancel_event.is_set():
            raise GatewayError("CANCELLED", provider)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise GatewayError("TIMEOUT", provider)
        try:
            body, exc = result_queue.get(timeout=min(0.05, remaining))
            break
        except queue.Empty:
            pass
    if exc is not None:
        if isinstance(exc, urllib.error.HTTPError):
            retryable = exc.code in (429, 500, 502, 503, 504)
            raise GatewayError("RATE_LIMITED" if exc.code == 429 else "UPSTREAM_ERROR",
                               provider, retryable=retryable) from None
        if isinstance(exc, TimeoutError) or (
            isinstance(exc, urllib.error.URLError) and isinstance(exc.reason, TimeoutError)
        ):
            raise GatewayError("TIMEOUT", provider) from None
        if isinstance(exc, urllib.error.URLError):
            raise GatewayError("UPSTREAM_ERROR", provider, retryable=True) from None
        raise GatewayError("UPSTREAM_ERROR", provider, retryable=False) from None
    if not isinstance(body, dict):
        raise GatewayError("UPSTREAM_ERROR", provider, "invalid response")
    return body
