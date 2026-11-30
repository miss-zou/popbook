"""
Bivvia AI Teaching Director — Model-Agnostic Autonomous Audiovisual Lesson Generator.

Strictly obeys AGENTS.md & Bivvia Audiovisual Compiler V1 Architecture:
- ZERO Volcengine / `volces.com` / `ARK_API_KEY` calls (hard-blocked).
- Model-agnostic OpenAI-compatible client (defaults to Aliyun Bailian `qwen3.5-plus` via
  `DASHSCOPE_API_KEY`; swap to Gemini / GPT / Claude via env vars without code changes).
- ZERO problem-type templates: AI simultaneously designs mathematical verification, natural spoken
  paragraphs, semantic cue phrases, multi-track animation channels, interactive gate, AND a pure
  absolute-time `render(state)` standalone HTML/SVG scene.
- Binds every animation span to REAL CosyVoice 3.0 WebSocket word-level timestamps and compiles
  through the real TypeScript `compile(plan)` + static HTML security audit.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import time
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from server.cosyvoice_aligned_tts import (
    CosyVoiceAlignedTTSService,
    resolve_cue_phrase_in_tokens,
)
from server.tts_service import _load_dotenv_if_present

ROOT = Path(__file__).resolve().parent.parent

DEFAULT_DIRECTOR_BASE_URL = "https://dashscope.aliyuncs.com/compatible-mode/v1"
DEFAULT_DIRECTOR_MODEL = "qwen3.5-plus"

FORBIDDEN_HOSTS = ("volces.com", "volcengine.com", "bytedance.com")


def resolve_director_llm_config() -> Tuple[str, str, str]:
    _load_dotenv_if_present()
    base_url = (
        os.environ.get("POPBOOK_AV_DIRECTOR_BASE_URL")
        or os.environ.get("POPBOOK_SOLVER_BASE_URL")
        or DEFAULT_DIRECTOR_BASE_URL
    ).strip().rstrip("/")
    for bad in FORBIDDEN_HOSTS:
        if bad in base_url.lower():
            raise RuntimeError(f"AGENTS.md Iron Rule #1 violation: forbidden endpoint {base_url}")

    api_key = (
        os.environ.get("POPBOOK_AV_DIRECTOR_API_KEY")
        or os.environ.get("POPBOOK_SOLVER_API_KEY")
        or os.environ.get("DASHSCOPE_API_KEY")
        or ""
    ).strip()
    if not api_key:
        raise RuntimeError("No allowed LLM API key configured (set DASHSCOPE_API_KEY or POPBOOK_AV_DIRECTOR_API_KEY)")

    model = (
        os.environ.get("POPBOOK_AV_DIRECTOR_MODEL")
        or DEFAULT_DIRECTOR_MODEL
    ).strip()
    return base_url, api_key, model


DIRECTOR_SYSTEM_PROMPT = """你是 Bivvia AI 教学导演（结合 3Blue1Brown 的直观几何/数量视觉推导与 Math Antics 的低龄友好节奏）。
给你任意一道小学数学题，你必须【一次性】同时创作：
1. 严谨验算的数学解答（mathCheck 必须包含每一步算式验算，严禁算错！）；
2. 2～3 段自然、温暖、像坐在孩子身边讲绘本一样的口语旁白（paragraphs）；
3. 精准绑定在旁白关键词上的语义标记（cues），每条 cue.phrase 必须是该段 paragraph.text 里的原样连续子串（2～10字，不含生僻符号，确保 TTS 字级时间戳可精确匹配）；
4. 多轨连续动画通道（initial + actions），包含镜头(camZoom)、物体/图形变化、高亮焦点、算式逐步出现(f1,f2,f3)、字幕(caption)、音效(sfx)；
5. 100% 自包含、纯绝对时间函数 `render(state)` 驱动的独立 SVG/HTML 教学动画（htmlCode）。

严格技术红线（任一违反会被编译器直接拒绝）：
- 动作起止点只能引用 cue 的 id（`from: {cue, edge: "start"|"end", offsetMs?}`, `to: ...`），严禁手填毫秒时间，严禁 `offsetMs` 导致超出时间轴（第一段开头 cue 禁止用负 offsetMs，最后一段末尾 cue 禁止用正 offsetMs！）。
- 同一个 channel 内的多个 action 时间区间绝不能重叠！建议每个视觉元素/阶段使用独立 channel（如 `step1P`, `step2P`, `moveP`, `highlightP`, `formula1`, `formula2`, `formula3`, `caption`, `camZoom`, `sfx`），这样永不冲突！
- 数值插值 action（`linear` / `smooth` / `easeOut`）要求 `initial[channel]` 与 `action.value` 都是有限数字，且 `to` 时刻严格大于 `from` 时刻（例如从某个词 `start` 到稍后另一个词 `end`，或同一个多字词的 `start` 到 `end`）！
- 离散切换 action（字符串如 `caption`/`f1`/`sfx` 或布尔值）使用 `easing: "step"`，且 `from` 与 `to` 可为同一个锚点。
- `htmlCode` 必须极其精简优雅（SVG viewBox="0 0 680 380"，不超过 140 行）：
  - 严禁外部 `<script src>`、外部 CSS、`fetch`、`XMLHttpRequest`、`WebSocket`、`eval`、`setInterval`、`setTimeout` 推进动画、`localStorage`、`window.top`；
  - 必须通过 `window.addEventListener('message', e => { if (e.source !== parent || e.data?.type !== 'BIVVIA_AV_INIT' || e.data.version !== 1 || !e.ports[0]) return; ... })` 接收私有 `MessagePort`，回复 `port.postMessage({ type: 'READY', version: 1 })`，收到 `FRAME` 时调用纯函数 `render(ev.data.state)`；
  - 审题阶段（t=0）绝不剧透最终答案！画布字号清晰（>= 15px），配色清新明亮，画面用直观图形（线段图、方阵、时钟、圆饼、路程轨、天平、实物图标等）真正表达这道题的数学关系！
  - 禁止无意义的持续抖动/闪烁！

必须严格输出纯 JSON 对象（不要用 markdown 代码块包裹，直接输出 JSON）：
{
  "title": "简短标题（<=14字）",
  "answer": "带单位最终答案",
  "mathCheck": "完整分步算式与逆向验算",
  "quiz": {
    "prompt": "紧扣本题核心思路的互动提问",
    "options": ["正确项", "干扰项1", "干扰项2"],
    "correct_index": 0,
    "feedback_correct": "鼓励语+核心原理"
  },
  "paragraphs": [
    {
      "id": "p1",
      "stepIndex": 0,
      "gapAfterMs": 600,
      "text": "第一段自然口语旁白（审题+思考，35-65字，数字可用阿拉伯数字）",
      "cues": [
        {"id": "q1", "phrase": "原样短语1"},
        {"id": "q2", "phrase": "原样短语2"}
      ]
    },
    {
      "id": "p2",
      "stepIndex": 2,
      "gapAfterMs": 200,
      "text": "第二段自然口语旁白（核心图形推导+算式，45-78字，每段务必 <= 82字以保证字级时间戳最高精度）",
      "cues": [
        {"id": "q3", "phrase": "原样短语3"},
        {"id": "q4", "phrase": "原样短语4"},
        {"id": "q5", "phrase": "原样短语5"}
      ]
    },
    {
      "id": "p3",
      "stepIndex": 3,
      "gapAfterMs": 0,
      "text": "第三段自然口语旁白（结论验算+小口诀，25-45字）",
      "cues": [
        {"id": "q6", "phrase": "原样短语6"},
        {"id": "q7", "phrase": "原样短语7"}
      ]
    }
  ],
  "initial": {
    "camZoom": 1,
    "p1Reveal": 0,
    "p2Action": 0,
    "p3Verify": 0,
    "f1": "",
    "f2": "",
    "caption": "审题标题",
    "sfx": ""
  },
  "actions": [
    {"id": "a1", "channel": "p1Reveal", "from": {"cue": "q1", "edge": "start"}, "to": {"cue": "q2", "edge": "end"}, "value": 1, "easing": "smooth"}
  ],
  "gates": [],
  "htmlCode": "<!doctype html><html lang=\"zh-CN\">...</html>"
}"""


def _extract_json_object(raw: str) -> Dict[str, Any]:
    s = raw.strip()
    if s.startswith("```"):
        s = re.sub(r"^```(?:json)?\s*", "", s)
        s = re.sub(r"\s*```$", "", s)
    start = s.find("{")
    end = s.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("LLM response does not contain a JSON object")
    return json.loads(s[start : end + 1])


def _call_director_llm(messages: List[Dict[str, str]], timeout_sec: float = 90.0) -> str:
    base_url, api_key, model = resolve_director_llm_config()
    url = f"{base_url}/chat/completions"
    payload = json.dumps(
        {
            "model": model,
            "messages": messages,
            "temperature": 0.3,
            "max_tokens": 3600,
            "enable_thinking": False,
            "response_format": {"type": "json_object"},
        },
        ensure_ascii=False,
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return str(data["choices"][0]["message"]["content"])


def validate_compiled_plan_and_security_via_ts(plan: Dict[str, Any], html_code: str) -> Dict[str, Any]:
    """Runs the REAL TypeScript `compile(plan)`, `evaluate()`, and `auditSandboxHtmlSecurity()`."""
    check_js = """
    const fs = require('fs');
    const esbuild = require('esbuild');
    const res = esbuild.buildSync({
      entryPoints: ['src/core/avCompiler/index.ts'],
      bundle: true, platform: 'node', format: 'cjs', write: false
    });
    const mod = { exports: {} };
    new Function('exports', 'require', 'module', res.outputFiles[0].text)(mod.exports, require, mod);
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    const sec = mod.exports.auditSandboxHtmlSecurity(input.htmlCode);
    if (!sec.passed) {
      throw new Error('Security audit failed: ' + sec.violations.join(', '));
    }
    const tl = mod.exports.compile(input.plan);
    const s0 = mod.exports.evaluate(tl, 0);
    const sMid = mod.exports.evaluate(tl, tl.durationMs * 0.5);
    const sEnd = mod.exports.evaluate(tl, tl.durationMs);
    const sBack = mod.exports.evaluate(tl, tl.durationMs * 0.5);
    if (JSON.stringify(sMid) !== JSON.stringify(sBack)) {
      throw new Error('Non-deterministic reverse seek evaluation');
    }
    const safeHtml = mod.exports.injectStrictSandboxCsp(input.htmlCode);
    console.log(JSON.stringify({
      ok: true,
      durationMs: Math.round(tl.durationMs),
      clips: tl.clips.length,
      cues: Object.keys(tl.cues).length,
      spans: tl.spans.length,
      gates: tl.gates.length,
      safeHtmlLength: safeHtml.length,
      safeHtml,
      timelineCues: tl.cues
    }));
    """
    proc = subprocess.run(
        ["node", "-e", check_js],
        input=json.dumps({"plan": plan, "htmlCode": html_code}, ensure_ascii=False),
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        timeout=30,
    )
    if proc.returncode != 0:
        raise ValueError((proc.stderr or proc.stdout).strip()[:800])
    return json.loads(proc.stdout)


def generate_autonomous_av_lesson(
    problem_stem: str,
    problem_id: str,
    out_dir: Path,
    voice: str = "xiaohe",
    max_attempts: int = 2,
) -> Dict[str, Any]:
    """
    End-to-end autonomous creation for an UNSEEN math problem:
    LLM Director -> Real CosyVoice WS word timestamps -> Deterministic cue verification ->
    Real TypeScript compile() + security audit -> Persisted reproducible lesson artifact.
    """
    t0 = time.perf_counter()
    tts_svc = CosyVoiceAlignedTTSService()
    audio_dir = out_dir / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)

    messages: List[Dict[str, str]] = [
        {"role": "system", "content": DIRECTOR_SYSTEM_PROMPT},
        {
            "role": "user",
            "content": (
                f"请为下面这道小学数学题从零创作一部视频级多轨互动教学动画：\n\n"
                f"题目：{problem_stem}\n\n"
                f"提醒：先独立把数学算式算对并验算，再同步写旁白、精确 cue 短语、不冲突的多轨动画与自包含 SVG 渲染程序。"
            ),
        },
    ]

    last_error = ""
    attempts_log: List[Dict[str, Any]] = []

    for attempt in range(1, max_attempts + 1):
        a_t0 = time.perf_counter()
        try:
            raw_reply = _call_director_llm(messages)
            draft = _extract_json_object(raw_reply)

            paragraphs = draft.get("paragraphs")
            if not isinstance(paragraphs, list) or len(paragraphs) < 2:
                raise ValueError("paragraphs must contain at least 2 narrative clips")

            clips: List[Dict[str, Any]] = []
            cues: List[Dict[str, Any]] = []
            tts_audit: List[Dict[str, Any]] = []

            for p_idx, para in enumerate(paragraphs):
                pid = str(para.get("id") or f"p{p_idx + 1}")
                ptext = str(para.get("text") or "").strip()
                if not ptext:
                    raise ValueError(f"Empty paragraph text in {pid}")
                res = tts_svc.synthesize_aligned(ptext, voice=voice)
                wav_file = f"{problem_id}_{pid}.wav"
                (audio_dir / wav_file).write_bytes(res.wav_bytes)

                clips.append(
                    {
                        "id": pid,
                        "stepIndex": int(para.get("stepIndex", min(3, p_idx))),
                        "text": res.spoken_text,
                        "durationMs": round(res.duration_ms, 2),
                        "trimStartMs": round(res.trim_start_ms, 2),
                        "trimEndMs": round(res.trim_end_ms, 2),
                        "gapAfterMs": max(0, int(para.get("gapAfterMs", 250 if p_idx < len(paragraphs) - 1 else 0))),
                        "audioUrl": f"/av_lessons/unseen/audio/{wav_file}",
                        "precision": res.precision,
                        "tokens": [
                            {
                                "startChar": t.start_char,
                                "endChar": t.end_char,
                                "startMs": round(t.start_ms, 2),
                                "endMs": round(t.end_ms, 2),
                                "text": t.text,
                            }
                            for t in res.tokens
                        ],
                    }
                )
                tts_audit.append(
                    {
                        "clipId": pid,
                        "voice": res.voice,
                        "model": res.model,
                        "precision": res.precision,
                        "durationMs": round(res.duration_ms, 2),
                        "trimStartMs": round(res.trim_start_ms, 2),
                        "trimEndMs": round(res.trim_end_ms, 2),
                        "warnings": res.warnings,
                    }
                )

                for cq in para.get("cues") or []:
                    cid = str(cq.get("id") or "").strip()
                    phrase = str(cq.get("phrase") or cq.get("text") or "").strip()
                    occ = int(cq.get("occurrence") or 0)
                    matched = resolve_cue_phrase_in_tokens(res.spoken_text, res.tokens, phrase, occurrence=occ)
                    cues.append(
                        {
                            "id": cid,
                            "clipId": pid,
                            "startChar": matched["startChar"],
                            "endChar": matched["endChar"],
                            "text": matched["text"],
                        }
                    )

            plan = {
                "clips": clips,
                "cues": cues,
                "initial": draft.get("initial") or {},
                "actions": draft.get("actions") or [],
                "gates": draft.get("gates") or [],
            }
            html_code = str(draft.get("htmlCode") or "")
            ts_ver = validate_compiled_plan_and_security_via_ts(plan, html_code)

            artifact = {
                "problemId": problem_id,
                "stem": problem_stem,
                "title": str(draft.get("title") or problem_id),
                "answer": str(draft.get("answer") or ""),
                "mathCheck": str(draft.get("mathCheck") or ""),
                "quiz": draft.get("quiz") or {},
                "version": "av_v1",
                "htmlCode": ts_ver["safeHtml"],
                "plan": plan,
                "compiledSummary": {
                    "durationMs": ts_ver["durationMs"],
                    "clips": ts_ver["clips"],
                    "cues": ts_ver["cues"],
                    "spans": ts_ver["spans"],
                    "gates": ts_ver["gates"],
                    "timelineCues": ts_ver["timelineCues"],
                },
                "ttsAudit": tts_audit,
                "attempts": attempt,
                "elapsedSec": round(time.perf_counter() - t0, 2),
                "model": resolve_director_llm_config()[2],
            }
            (out_dir / f"{problem_id}.json").write_text(
                json.dumps(artifact, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            (out_dir / f"{problem_id}.html").write_text(ts_ver["safeHtml"], encoding="utf-8")
            attempts_log.append({"attempt": attempt, "ok": True, "sec": round(time.perf_counter() - a_t0, 2)})
            artifact["attemptsLog"] = attempts_log
            return artifact

        except Exception as exc:
            last_error = str(exc)
            attempts_log.append(
                {"attempt": attempt, "ok": False, "error": last_error[:300], "sec": round(time.perf_counter() - a_t0, 2)}
            )
            if attempt < max_attempts:
                messages.append(
                    {
                        "role": "user",
                        "content": (
                            f"上一版未通过严格视听编译器/安全校验，具体报错如下：\n{last_error}\n\n"
                            f"请针对性修复后重新输出完整纯 JSON（确保 cue.phrase 严格出现在对应段 text 中、同通道 action 不重叠、数值插值起止时间严格递增、offsetMs 不越界、htmlCode 含 BIVVIA_AV_INIT 且无外链/setInterval）。"
                        ),
                    }
                )

    return {
        "problemId": problem_id,
        "stem": problem_stem,
        "failed": True,
        "error": last_error,
        "attemptsLog": attempts_log,
        "elapsedSec": round(time.perf_counter() - t0, 2),
    }
