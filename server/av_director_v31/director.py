from __future__ import annotations

"""Two stage teaching director. Model output remains untrusted until gates run."""

import ast
import json
import os
import re
from typing import Any

from server.cue_precompiler import normalize_marked_spoken_math, precompile_marked_spoken_text
from .catalog_prompt import PRIMITIVES
from .gates import ALLOWED_SCENE_TREE_KEYS
from .prompts import pedagogy_prompt, scene_prompt, script_prompt

MIN_SPOKEN_CHARS = 100
MAX_SPOKEN_CHARS = 380

_MARKUP_TAG_SPLIT_RE = re.compile(
    r'(<(?:/[A-Za-z_][A-Za-z0-9_:-]*\s*|[A-Za-z_][A-Za-z0-9_:-]*(?:(?=[ \t\r\n/>])(?:[^<>"\']|"[^"]*"|\'[^\']*\')*))>)'
)
_CUE_TAG_OPEN_OR_SELF_RE = re.compile(
    r'<cue(?=[ \t\r\n/>])((?:[^<>"\']|"[^"]*"|\'[^\']*\')*)>'
)
_CUE_ATTRS_STRICT_RE = re.compile(
    r'(?:\s+[A-Za-z_][A-Za-z0-9_:-]*\s*=\s*(?:"[^"<>]*"|\'[^\'<>]*\'))*\s*'
)
_CUE_ATTR_PAIR_RE = re.compile(
    r'([A-Za-z_][A-Za-z0-9_:-]*)\s*=\s*(?:"([^"<>]*)"|\'([^\'<>]*)\')'
)
_VALID_CUE_ID_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_-]{0,63}$")
_EMPTY_CUE_RANGE_RE = re.compile(r'<cue id="([A-Za-z_][A-Za-z0-9_-]{0,63})">\s*</cue\s*>')
_NUM_LT_NUM_RE = re.compile(r"(?<![A-Za-z_0-9.])(\d+(?:\.\d+)?)[ \t]*[<＜][ \t]*(?=\d+(?:\.\d+)?(?![A-Za-z_]))")
_NUM_GT_NUM_RE = re.compile(r"(?<![A-Za-z_0-9.])(\d+(?:\.\d+)?)[ \t]*[>＞][ \t]*(?=\d+(?:\.\d+)?(?![A-Za-z_]))")


def _sanitize_llm_cue_markup(marked: str) -> str:
    """确定性清洗 LLM 偶发畸形 cue 属性、空区间标签与标签外数字间比较符，绝不自动补全未闭合 cue 标签。"""
    if not isinstance(marked, str) or not marked:
        return marked
    parts = _MARKUP_TAG_SPLIT_RE.split(marked)
    for idx in range(0, len(parts), 2):
        if parts[idx]:
            chunk = _NUM_LT_NUM_RE.sub(r"\1小于", parts[idx])
            parts[idx] = _NUM_GT_NUM_RE.sub(r"\1大于", chunk)
    text = "".join(parts)

    def _normalize_cue_tag(match: re.Match[str]) -> str:
        attrs = match.group(1)
        self_closing = attrs.rstrip().endswith("/")
        attr_body = attrs.rstrip()[:-1] if self_closing else attrs
        if not _CUE_ATTRS_STRICT_RE.fullmatch(attr_body):
            return match.group(0)
        id_values = [
            dq if dq != "" else sq
            for name, dq, sq in _CUE_ATTR_PAIR_RE.findall(attr_body)
            if name == "id"
        ]
        if len(id_values) != 1 or not _VALID_CUE_ID_RE.fullmatch(id_values[0]):
            return match.group(0)
        cue_id = id_values[0]
        return f'<cue id="{cue_id}"/>' if self_closing else f'<cue id="{cue_id}">'

    text = _CUE_TAG_OPEN_OR_SELF_RE.sub(_normalize_cue_tag, text)
    text = _EMPTY_CUE_RANGE_RE.sub(r'<cue id="\1"/>', text)
    return text


def _join_subtitle_parts(parts: list[Any]) -> str:
    joined = ""
    for item in parts:
        chunk = str(item or "").strip()
        if not chunk:
            continue
        if not joined:
            joined = chunk
        elif joined[-1] in "，。！？；：,.!?;:、—…":
            joined += chunk
        else:
            joined += "，" + chunk
    return joined


def _clean_display_subtitles(raw: Any, marked: str) -> str:
    if isinstance(raw, list):
        raw_text = _join_subtitle_parts(raw)
    else:
        raw_text = str(raw or "").strip()
        if raw_text.startswith("[") and raw_text.endswith("]"):
            try:
                parsed = ast.literal_eval(raw_text)
                if isinstance(parsed, list) and all(isinstance(x, (str, int, float)) for x in parsed):
                    raw_text = _join_subtitle_parts(parsed)
            except (ValueError, SyntaxError):
                pass
    sub = re.sub(r"</?cue(?=[ \t\r\n/>])[^<>]*>", "", raw_text).strip()
    if sub.replace("\\$", "").count("$") % 2:
        sub = sub.replace("$", "")
    if not sub:
        pre = precompile_marked_spoken_text(marked)
        sub = pre.clean_text or marked
    return sub


def _json_response(response: Any) -> dict:
    value = getattr(response, "parsed_json", None)
    if not isinstance(value, (dict, list)):
        raw = getattr(response, "text", "")
        if isinstance(raw, str):
            raw = raw.strip()
            if raw.startswith("```"):
                raw = raw.split("\n", 1)[-1].rsplit("```", 1)[0].strip()
            for candidate in (raw, raw[raw.find("{"):raw.rfind("}") + 1] if "{" in raw and "}" in raw else ""):
                if not candidate:
                    continue
                try:
                    value = json.loads(candidate)
                    break
                except (ValueError, TypeError):
                    pass
    if isinstance(value, list):
        preferred = next(
            (item for item in value if isinstance(item, dict)
             and any(k in item for k in ("sceneTree", "sceneArtifact", "segments", "avScript", "acts"))),
            None,
        )
        value = preferred or next((item for item in value if isinstance(item, dict)), value)
    if not isinstance(value, dict):
        raise ValueError("INVALID_DIRECTOR_JSON")
    return value


class TeachingDirector:
    def __init__(self, gateway: Any, provider: str = "dashscope", model: str = "",
                 ledger: Any = None) -> None:
        if provider not in ("dashscope", "gemini"):
            raise ValueError("INVALID_PROVIDER")
        self.gateway = gateway
        self.provider = provider
        self.model = model or ((os.environ.get("BIVVIA_DIRECTOR_MODEL", "").strip() or "qwen3.5-plus")
                               if provider == "dashscope" else "gemini-3.5-flash")
        self.ledger = ledger

    def _call(self, capability: str, prompt: str) -> dict:
        method = getattr(self.gateway, capability)
        cur_prompt = prompt
        for attempt in range(3):
            resp = method(cur_prompt, provider=self.provider, model=self.model,
                          json_output=True, timeout_sec=60.0)
            if self.ledger is not None:
                self.ledger.record(resp, step=capability)
            try:
                return _json_response(resp)
            except ValueError:
                if attempt == 2:
                    raise
                cur_prompt = prompt + "\n注意：必须只输出单个顶层 JSON 对象 {...}，禁止输出数组、Markdown 或多余文字。"
        raise ValueError("INVALID_DIRECTOR_JSON")

    def plan_pedagogy(self, stem: str, solution: dict, exemplars: list,
                      promoted_lessons: list | None = None, *, strategy_directive: str = "") -> dict:
        plan = self._call("plan_pedagogy", pedagogy_prompt(
            stem, solution, exemplars, promoted_lessons, strategy_directive=strategy_directive))
        if not isinstance(plan.get("acts"), list) or not plan["acts"]:
            plan = self._call(
                "plan_pedagogy",
                pedagogy_prompt(stem, solution, exemplars, promoted_lessons,
                                strategy_directive=strategy_directive)
                + "\n注意：必须包含 cognitiveDifficulty、非空 acts 数组（3-4 幕）与 stateContracts 数组。",
            )
        if not isinstance(plan.get("acts"), list) or not 1 <= len(plan["acts"]) <= 8:
            raise ValueError("INVALID_PEDAGOGY_PLAN")
        if not plan.get("cognitiveDifficulty"):
            plan["cognitiveDifficulty"] = str(plan.get("difficulty") or "理解题干数量关系")
        if not isinstance(plan.get("stateContracts"), list) or not plan["stateContracts"]:
            plan["stateContracts"] = [{
                "stateId": "state_0",
                "invariant": "教学对象与数量关系保持一致",
                "entryState": {},
                "exitState": {},
            }]
        for state in plan["stateContracts"]:
            if not isinstance(state, dict):
                raise ValueError("INVALID_STATE_CONTRACT")
            state.setdefault("entryState", {})
            state.setdefault("exitState", {})
        return plan

    def generate_av_script(self, stem: str, solution: dict, plan: dict,
                           enforce_length: bool = True, *, strategy_directive: str = "") -> dict:
        base_prompt = script_prompt(stem, solution, plan, strategy_directive=strategy_directive)
        prompt = base_prompt
        for attempt in range(3):
            repair_model = os.environ.get("BIVVIA_REPAIR_MODEL", "").strip()
            if attempt == 2 and self.provider == "dashscope" and repair_model:
                resp = self.gateway.generate_av_script(
                    prompt, provider=self.provider, model=repair_model,
                    json_output=True, timeout_sec=60.0,
                )
                if self.ledger is not None:
                    self.ledger.record(resp, step="generate_av_script")
                script = _json_response(resp)
            else:
                script = self._call("generate_av_script", prompt)
            if isinstance(script.get("avScript"), dict) and not script.get("segments"):
                script = script["avScript"]
            if (not script.get("segments") and isinstance(script.get("acts"), list)
                    and any(isinstance(a, dict) and (a.get("markedSpokenText") or a.get("spokenText"))
                            for a in script["acts"])):
                script["segments"] = script["acts"]
            segments = script.get("segments")
            valid_segments = isinstance(segments, list) and bool(segments)
            if valid_segments:
                for segment in segments:
                    if not isinstance(segment, dict):
                        valid_segments = False
                        break
                    raw_marked = segment.get("markedSpokenText")
                    if isinstance(raw_marked, list):
                        segment["markedSpokenText"] = "".join(str(x or "") for x in raw_marked)
                    elif not isinstance(raw_marked, str) or not raw_marked.strip():
                        fallback_spoken = segment.get("spokenText")
                        if isinstance(fallback_spoken, str) and fallback_spoken.strip():
                            segment["markedSpokenText"] = fallback_spoken
                        else:
                            valid_segments = False
                            break
            if not valid_segments:
                if attempt < 2:
                    prompt = (
                        base_prompt
                        + "\n错误纠正：你刚才输出的 segments 为空或缺少 markedSpokenText！"
                        + "必须输出包含 3–4 个非空段落对象的 segments 数组，每段必须含非空字符串 "
                        + "markedSpokenText（带 <cue id=\"cN\">动作词</cue>）与 displaySubtitles，严禁输出 segments: []！"
                    )
                    continue
                raise ValueError("INVALID_AV_SCRIPT")
            spoken_chars = 0
            precompile_ok = True
            for segment in segments:
                segment["markedSpokenText"] = normalize_marked_spoken_math(
                    _sanitize_llm_cue_markup(segment["markedSpokenText"])
                )
                segment["displaySubtitles"] = _clean_display_subtitles(
                    segment.get("displaySubtitles"), segment["markedSpokenText"])
                pre = precompile_marked_spoken_text(segment["markedSpokenText"])
                if pre.ok:
                    spoken_chars += len(re.sub(r"[\s\W_]+", "", pre.clean_text, flags=re.UNICODE))
                else:
                    precompile_ok = False
            if not precompile_ok:
                return script
            if not enforce_length or MIN_SPOKEN_CHARS <= spoken_chars <= MAX_SPOKEN_CHARS:
                return script
            prompt = (base_prompt
                      + f"\n当前口播可见汉字为 {spoken_chars} 字，必须调整为 {MIN_SPOKEN_CHARS}–{MAX_SPOKEN_CHARS} 字；"
                      + "只调整通用讲解篇幅，保留全部 cue、已知条件、推导与互动，不得改变权威解。")
        raise ValueError("INVALID_AV_SCRIPT_LENGTH")

    def generate_scene(self, stem: str, solution: dict, plan: dict, script: dict,
                       promoted_lessons: list | None = None, *, strategy_directive: str = "") -> dict:
        scene = self._call("generate_scene", scene_prompt(
            stem, solution, plan, script, promoted_lessons, strategy_directive=strategy_directive))
        if isinstance(scene.get("sceneArtifact"), dict) and "sceneTree" not in scene:
            scene = scene["sceneArtifact"]
        if ("sceneTree" not in scene and "moduleCode" not in scene
                and scene.get("primitiveId") in PRIMITIVES):
            scene = {
                **scene,
                "sceneTree": {k: v for k, v in scene.items() if k in ALLOWED_SCENE_TREE_KEYS},
            }
        return scene
