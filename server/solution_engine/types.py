from __future__ import annotations

from typing import Any, Callable, Protocol


class LLMCaller(Protocol):
    def __call__(self, path: str, prompt: str, problem: str) -> dict[str, Any]: ...


MathFormalIR = dict[str, Any]
Caller = Callable[[str, str, str], MathFormalIR]
