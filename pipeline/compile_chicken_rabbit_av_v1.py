"""
Compiles the Video-Grade 鸡兔同笼 (Chicken-Rabbit 8 heads, 26 legs) Audiovisual Compiler V1 Benchmark
using REAL Aliyun Bailian CosyVoice 3.0 WebSocket (`cosyvoice-v3-flash / longanhuan`) word-level timestamps!

Pipeline:
1. Synthesizes 4 natural multi-sentence teaching paragraphs via `CosyVoiceAlignedTTSService`.
2. Saves lossless 24kHz RIFF WAV files into `public/av_lessons/audio/`.
3. Deterministically maps EVERY semantic anchor phrase onto exact provider word-token UTF-16 boundaries
   (NEVER guesses timestamps by character length or audio percentage!).
4. Assembles a 22-channel multi-track `Plan` (camera zoom/pan, wooden fence, 1->8 head counting,
   leg scan, legend, whistle wave + SFX, staggered leg lift with -80ms anticipation, lifted counter,
   chick unmask & sit, spotlight dim, 26-16=10 difference bar, 1->5 dashed pair ovals & bunny reveal,
   legs down & verification, 4 zero-spoiler formula slots, and interactive whistle gate).
5. Verifies compilation directly through the REAL TypeScript `src/core/avCompiler/compiler.ts` via Node+esbuild!
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.cosyvoice_aligned_tts import (
    CosyVoiceAlignedTTSService,
    resolve_cue_phrase_in_tokens,
)


def main() -> None:
    out_dir = ROOT / "public" / "av_lessons"
    audio_dir = out_dir / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)

    svc = CosyVoiceAlignedTTSService()

    # 4 Natural narrative acts (flowing teacher speech — zero choppy sentence cuts!)
    paragraphs = [
        {
            "id": "p1_observe",
            "stepIndex": 0,
            "gapAfterMs": 850,  # Natural thinking pause after "你先想想看！"
            "text": "哎呀，笼子被木板挡住啦！咱们先数数上面露出的8个小脑袋。再往底下瞧瞧，一共站着26条腿呢！每只鸡两条腿，每只兔4条腿。鸡和兔混在一起数不清，怎么一眼看出有几只兔呢？你先想想看！",
            "cues": [
                {"id": "c_fence", "phrase": "木板挡住"},
                {"id": "c_heads", "phrase": "8个小脑袋"},
                {"id": "c_below", "phrase": "再往底下瞧瞧"},
                {"id": "c_26legs", "phrase": "26条腿"},
                {"id": "c_legend_start", "phrase": "每只鸡两条腿"},
                {"id": "c_legend_end", "phrase": "每只兔4条腿"},
                {"id": "c_mixed", "phrase": "混在一起"},
                {"id": "c_think", "phrase": "你先想想看"},
            ],
        },
        {
            "id": "p2_whistle_idea",
            "stepIndex": 1,
            "gapAfterMs": 120,
            "text": "哈哈，老师教你一招超好玩的吹哨魔法！吹一声哨子，让每只小动物都乖乖抬起两条腿！现在轮到你当小小驯兽师啦，快点一下画面里的吹哨按钮吧！",
            "cues": [
                {"id": "c_magic", "phrase": "吹哨魔法"},
                {"id": "c_blow", "phrase": "吹一声哨子"},
                {"id": "c_preview_lift", "phrase": "抬起两条腿"},
                {"id": "c_gate_end", "phrase": "吹哨按钮吧"},
            ],
        },
        {
            "id": "p3a_lift_chicks",
            "stepIndex": 2,
            "gapAfterMs": 140,
            "text": "嘀！快看哪，8只小动物齐刷刷抬起了两条腿，一共抬起8乘2等于16条腿！哈哈你看小鸡，它本来只有两条腿，一抬脚全噗通坐草地上啦，地上0条腿！",
            "cues": [
                {"id": "c_di", "phrase": "嘀"},
                {"id": "c_lift_start", "phrase": "抬起了"},
                {"id": "c_lift_legs", "phrase": "两条腿", "occurrence": 0},
                {"id": "c_8x2", "phrase": "8乘2"},
                {"id": "c_16legs", "phrase": "16条腿"},
                {"id": "c_chick_look", "phrase": "看小鸡"},
                {"id": "c_chick_sit", "phrase": "坐草地上啦"},
                {"id": "c_zero_legs", "phrase": "0条腿"},
            ],
        },
        {
            "id": "p3b_rabbits_group",
            "stepIndex": 2,
            "gapAfterMs": 220,
            "text": "所以地上还站着的26减16等于10条腿，全都是小兔子的！每只小兔还剩两条腿稳稳站着，咱们把地上10条腿每两条圈成一只兔，10除以2，正好圈出5只小兔子！",
            "cues": [
                {"id": "c_remain_stand", "phrase": "地上还站着的"},
                {"id": "c_26minus16", "phrase": "26减16"},
                {"id": "c_10legs_rem", "phrase": "10条腿", "occurrence": 0},
                {"id": "c_all_rabbits", "phrase": "全都是小兔子的"},
                {"id": "c_each_rab_2", "phrase": "每只小兔还剩两条腿"},
                {"id": "c_group_start", "phrase": "每两条圈成"},
                {"id": "c_10div2", "phrase": "10除以2"},
                {"id": "c_5rabbits", "phrase": "圈出5只小兔"},
            ],
        },
        {
            "id": "p4_verify_quiz",
            "stepIndex": 3,
            "gapAfterMs": 0,
            "text": "8只里减去5只兔，剩下的3只就是小鸡啦！把脚都放下验算一下，6加20正好26条腿！记住口诀：总脚减两倍头，再除以2就是兔！那考考你，地上剩下的10条腿是谁的呀？",
            "cues": [
                {"id": "c_8minus5", "phrase": "8只里减去5只兔"},
                {"id": "c_3chicks", "phrase": "剩下的3只"},
                {"id": "c_put_down", "phrase": "把脚都放下"},
                {"id": "c_verify_26", "phrase": "正好26条腿"},
                {"id": "c_mnemonic", "phrase": "记住口诀"},
                {"id": "c_quiz_q", "phrase": "那考考你"},
            ],
        },
    ]

    clips: List[Dict[str, Any]] = []
    cues: List[Dict[str, Any]] = []
    raw_audit: List[Dict[str, Any]] = []

    for para in paragraphs:
        print(f"Synthesizing {para['id']} via REAL CosyVoice 3.0 WebSocket (longanhuan)...")
        res = svc.synthesize_aligned(para["text"], voice="xiaohe")
        wav_name = f"cr_av_v1_{para['id']}.wav"
        (audio_dir / wav_name).write_bytes(res.wav_bytes)

        clip_obj = {
            "id": para["id"],
            "stepIndex": para["stepIndex"],
            "text": res.spoken_text,
            "durationMs": round(res.duration_ms, 2),
            "trimStartMs": round(res.trim_start_ms, 2),
            "trimEndMs": round(res.trim_end_ms, 2),
            "gapAfterMs": para["gapAfterMs"],
            "audioUrl": f"/av_lessons/audio/{wav_name}",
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
        clips.append(clip_obj)

        for cq in para["cues"]:
            matched = resolve_cue_phrase_in_tokens(
                res.spoken_text, res.tokens, cq["phrase"], occurrence=cq.get("occurrence", 0)
            )
            cues.append(
                {
                    "id": cq["id"],
                    "clipId": para["id"],
                    "startChar": matched["startChar"],
                    "endChar": matched["endChar"],
                    "text": matched["text"],
                }
            )
            print(f"  ✓ cue {cq['id']:16s} -> '{matched['text']}' [{matched['startChar']}:{matched['endChar']}]")

        raw_audit.append(
            {
                "clipId": para["id"],
                "provider": res.provider,
                "model": res.model,
                "voice": res.voice,
                "precision": res.precision,
                "inputText": para["text"],
                "spokenText": res.spoken_text,
                "durationMs": round(res.duration_ms, 2),
                "trimStartMs": round(res.trim_start_ms, 2),
                "trimEndMs": round(res.trim_end_ms, 2),
                "warnings": res.warnings,
                "rawWordsCount": len(res.raw_words),
            }
        )

    def a(cue_id: str, edge: str = "start", offset_ms: int = 0) -> Dict[str, Any]:
        out: Dict[str, Any] = {"cue": cue_id, "edge": edge}
        if offset_ms != 0:
            out["offsetMs"] = offset_ms
        return out

    plan: Dict[str, Any] = {
        "clips": clips,
        "cues": cues,
        "initial": {
            "camZoom": 1.0,
            "camPanX": 0,
            "camPanY": 0,
            "fenceOpacity": 1,
            "headCount": 0,
            "legScan": 0,
            "legLegend": 0,
            "whistleWave": 0,
            "liftWave": 0,
            "showLiftBadge": 0,
            "liftedCount": 0,
            "chicksReveal": 0,
            "chicksSit": 0,
            "chicksDim": 0,
            "diffBar": 0,
            "rabbitPairs": 0,
            "rabbitsReveal": 0,
            "legsDown": 0,
            "verifyBadge": 0,
            "f1": "",
            "f2": "",
            "f3": "",
            "f4": "",
            "caption": "① 审题：先观察木板上下露出的头和脚",
            "sfx": "",
        },
        "actions": [
            # === ACT 1: Observe 8 mystery heads & 26 legs ===
            {"id": "heads_count", "channel": "headCount", "from": a("c_heads", "start", -120), "to": a("c_heads", "end", 180), "value": 8, "easing": "linear"},
            {"id": "sfx_heads", "channel": "sfx", "from": a("c_heads", "start"), "to": a("c_heads", "start"), "value": "pop", "easing": "step"},
            {"id": "leg_scan_in", "channel": "legScan", "from": a("c_below", "start"), "to": a("c_26legs", "end"), "value": 1, "easing": "easeOut"},
            {"id": "legend_in", "channel": "legLegend", "from": a("c_legend_start", "start", -60), "to": a("c_legend_end", "end"), "value": 1, "easing": "easeOut"},
            {"id": "cap_2", "channel": "caption", "from": a("c_mixed", "start"), "to": a("c_mixed", "start"), "value": "② 思考：鸡兔混在一起，怎么一眼分出来？", "easing": "step"},
            {"id": "fence_fade", "channel": "fenceOpacity", "from": a("c_mixed", "start"), "to": a("c_think", "end"), "value": 0, "easing": "easeOut"},
            {"id": "leg_scan_out", "channel": "legScan", "from": a("c_mixed", "start"), "to": a("c_mixed", "end"), "value": 0, "easing": "smooth"},

            # === ACT 2: Introduce Whistle Magic + Interactive Gate ===
            {"id": "cap_whistle", "channel": "caption", "from": a("c_magic", "start"), "to": a("c_magic", "start"), "value": "② 妙招：吹一声神奇哨子，全体抬起 2 条腿！", "easing": "step"},
            {"id": "legend_out", "channel": "legLegend", "from": a("c_magic", "start"), "to": a("c_magic", "end"), "value": 0, "easing": "smooth"},
            {"id": "whistle_preview", "channel": "whistleWave", "from": a("c_blow", "start", -60), "to": a("c_preview_lift", "end"), "value": 1, "easing": "linear"},
            {"id": "sfx_preview", "channel": "sfx", "from": a("c_blow", "start"), "to": a("c_blow", "start"), "value": "chime", "easing": "step"},
            {"id": "whistle_reset", "channel": "whistleWave", "from": a("c_gate_end", "start"), "to": a("c_gate_end", "start"), "value": 0, "easing": "step"},
            {"id": "head_num_clear", "channel": "headCount", "from": a("c_gate_end", "start"), "to": a("c_gate_end", "end"), "value": 0, "easing": "linear"},

            # === ACT 3: Word-Precise Visual Deduction! ===
            {"id": "cap_lift", "channel": "caption", "from": a("c_di", "start"), "to": a("c_di", "start"), "value": "③ 推演：8 只动物各抬 2 条腿 → 8 × 2 = 16 条", "easing": "step"},
            {"id": "sfx_whistle", "channel": "sfx", "from": a("c_di", "start"), "to": a("c_di", "start"), "value": "whistle", "easing": "step"},
            {"id": "whistle_blast", "channel": "whistleWave", "from": a("c_di", "start", -40), "to": a("c_lift_legs", "end"), "value": 1, "easing": "easeOut"},
            # Exact word-locked anticipation (-80ms before "抬起了" -> end of "两条腿")!
            {"id": "lift_legs", "channel": "liftWave", "from": a("c_lift_start", "start", -80), "to": a("c_lift_legs", "end", 120), "value": 1, "easing": "smooth"},
            {"id": "lift_badge_in", "channel": "showLiftBadge", "from": a("c_lift_start", "start"), "to": a("c_lift_legs", "end"), "value": 1, "easing": "easeOut"},
            {"id": "count_16", "channel": "liftedCount", "from": a("c_8x2", "start", -60), "to": a("c_16legs", "end"), "value": 16, "easing": "linear"},
            {"id": "formula_1", "channel": "f1", "from": a("c_8x2", "start"), "to": a("c_8x2", "start"), "value": "8 × 2 = 16 条", "easing": "step"},

            # Chicks reveal & sit right on "看小鸡" -> "坐草地上啦"
            {"id": "cap_chicks", "channel": "caption", "from": a("c_chick_look", "start"), "to": a("c_chick_look", "start"), "value": "③ 发现：小鸡只有 2 条腿，一抬脚全坐地上啦！", "easing": "step"},
            {"id": "lift_badge_off", "channel": "showLiftBadge", "from": a("c_chick_look", "start"), "to": a("c_chick_look", "end"), "value": 0, "easing": "linear"},
            {"id": "cam_chick_z", "channel": "camZoom", "from": a("c_chick_look", "start", -60), "to": a("c_chick_sit", "start"), "value": 1.09, "easing": "easeInOut"},
            {"id": "cam_chick_x", "channel": "camPanX", "from": a("c_chick_look", "start", -60), "to": a("c_chick_sit", "start"), "value": 24, "easing": "easeInOut"},
            {"id": "cam_chick_y", "channel": "camPanY", "from": a("c_chick_look", "start", -60), "to": a("c_chick_sit", "start"), "value": 18, "easing": "easeInOut"},
            {"id": "chick_reveal", "channel": "chicksReveal", "from": a("c_chick_look", "start", -60), "to": a("c_chick_look", "end", 180), "value": 1, "easing": "easeOut"},
            {"id": "chick_sit", "channel": "chicksSit", "from": a("c_chick_sit", "start", -80), "to": a("c_zero_legs", "end"), "value": 1, "easing": "easeOut"},
            {"id": "sfx_sit", "channel": "sfx", "from": a("c_chick_sit", "start"), "to": a("c_chick_sit", "start"), "value": "pop", "easing": "step"},

            # Dim chicks + 26 - 16 = 10 subtraction bar right on "26减16" -> "10条腿"
            {"id": "cap_diff", "channel": "caption", "from": a("c_remain_stand", "start"), "to": a("c_remain_stand", "start"), "value": "③ 关键：地上剩下的 26 - 16 = 10 条腿全归兔子！", "easing": "step"},
            {"id": "chick_dim", "channel": "chicksDim", "from": a("c_remain_stand", "start", -60), "to": a("c_26minus16", "start"), "value": 1, "easing": "smooth"},
            {"id": "cam_rab_z", "channel": "camZoom", "from": a("c_remain_stand", "start"), "to": a("c_10legs_rem", "start"), "value": 1.0, "easing": "easeInOut"},
            {"id": "cam_rab_x", "channel": "camPanX", "from": a("c_remain_stand", "start"), "to": a("c_10legs_rem", "start"), "value": 0, "easing": "easeInOut"},
            {"id": "cam_rab_y", "channel": "camPanY", "from": a("c_remain_stand", "start"), "to": a("c_10legs_rem", "start"), "value": -6, "easing": "easeInOut"},
            {"id": "diff_bar_in", "channel": "diffBar", "from": a("c_26minus16", "start", -80), "to": a("c_all_rabbits", "end"), "value": 1, "easing": "easeOut"},
            {"id": "formula_2", "channel": "f2", "from": a("c_26minus16", "start"), "to": a("c_26minus16", "start"), "value": "26 - 16 = 10 条", "easing": "step"},

            # Circle 5 pairs of 2 legs -> Reveal 5 rabbits right on "每两条圈成" -> "圈出5只兔"
            {"id": "cap_group", "channel": "caption", "from": a("c_each_rab_2", "start"), "to": a("c_each_rab_2", "start"), "value": "③ 顿悟：每 2 条腿圈成 1 只兔 → 10 ÷ 2 = 5 只兔！", "easing": "step"},
            {"id": "diff_bar_out", "channel": "diffBar", "from": a("c_group_start", "start"), "to": a("c_group_start", "end"), "value": 0, "easing": "smooth"},
            {"id": "pairs_circle", "channel": "rabbitPairs", "from": a("c_group_start", "start", -80), "to": a("c_5rabbits", "end"), "value": 5, "easing": "linear"},
            {"id": "rabbits_show", "channel": "rabbitsReveal", "from": a("c_group_start", "start"), "to": a("c_5rabbits", "end"), "value": 5, "easing": "linear"},
            {"id": "formula_3", "channel": "f3", "from": a("c_10div2", "start"), "to": a("c_10div2", "start"), "value": "10 ÷ 2 = 5 只兔", "easing": "step"},
            {"id": "sfx_rabbits", "channel": "sfx", "from": a("c_5rabbits", "start"), "to": a("c_5rabbits", "start"), "value": "chime", "easing": "step"},

            # === ACT 4: Find 3 Chicks, Put Legs Down & Verify 6 + 20 = 26 ===
            {"id": "cap_verify", "channel": "caption", "from": a("c_8minus5", "start"), "to": a("c_8minus5", "start"), "value": "④ 验算：8 - 5 = 3 只鸡，3×2 + 5×4 = 26 条腿！", "easing": "step"},
            {"id": "cam_reset_y", "channel": "camPanY", "from": a("c_8minus5", "start"), "to": a("c_3chicks", "end"), "value": 0, "easing": "easeInOut"},
            {"id": "formula_4", "channel": "f4", "from": a("c_3chicks", "start"), "to": a("c_3chicks", "start"), "value": "8 - 5 = 3 只鸡", "easing": "step"},
            {"id": "legs_down", "channel": "legsDown", "from": a("c_put_down", "start", -80), "to": a("c_put_down", "end", 200), "value": 1, "easing": "easeOut"},
            {"id": "verify_on", "channel": "verifyBadge", "from": a("c_verify_26", "start", -80), "to": a("c_verify_26", "end"), "value": 1, "easing": "easeOut"},
            {"id": "sfx_verify", "channel": "sfx", "from": a("c_verify_26", "start"), "to": a("c_verify_26", "start"), "value": "celebrate", "easing": "step"},
            {"id": "cap_quiz", "channel": "caption", "from": a("c_quiz_q", "start"), "to": a("c_quiz_q", "start"), "value": "④ 考考你：抬脚后地上剩下的 10 条腿全都是谁的？", "easing": "step"},
        ],
        "gates": [
            {
                "id": "gate_whistle",
                "at": a("c_gate_end", "end"),
                "prompt": "👆 轮到你当小小驯兽师啦！点画面里的「📣 吹哨」按钮",
                "skipLabel": "帮我吹哨 →",
            }
        ],
    }

    lesson_pkg = {
        "version": "av_v1",
        "sceneUrl": "/interactive_widgets/chicken_rabbit_av_v1.html",
        "interactiveHint": "字级时间戳多轨同步 · 支持任意拖动回看、保调变速与自由实验",
        "chapters": [
            {"stepIndex": 0, "label": "① 审题", "clipId": "p1_observe"},
            {"stepIndex": 1, "label": "② 思路", "clipId": "p2_whistle_idea"},
            {"stepIndex": 2, "label": "③ 推演", "clipId": "p3a_lift_chicks"},
            {"stepIndex": 3, "label": "④ 巩固", "clipId": "p4_verify_quiz"},
        ],
        "ttsMeta": {
            "provider": "bailian_cosyvoice_ws",
            "model": "cosyvoice-v3-flash",
            "voice": "longanhuan",
            "precision": "word",
        },
        "plan": plan,
        "audit": raw_audit,
    }

    out_path = out_dir / "chicken_rabbit_av_v1.json"
    out_path.write_text(json.dumps(lesson_pkg, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nSaved compiled package -> {out_path}")

    # Strictly validate through REAL TypeScript compile() & evaluate() via Node + esbuild!
    verify_js = f"""
    const fs = require('fs');
    const esbuild = require('esbuild');
    const res = esbuild.buildSync({{
      entryPoints: ['src/core/avCompiler/compiler.ts'],
      bundle: true, platform: 'node', format: 'cjs', write: false
    }});
    const mod = {{ exports: {{}} }};
    new Function('exports', 'require', 'module', res.outputFiles[0].text)(mod.exports, require, mod);
    const pkg = JSON.parse(fs.readFileSync({json.dumps(str(out_path))}, 'utf8'));
    const tl = mod.exports.compile(pkg.plan);
    const s0 = mod.exports.evaluate(tl, 0);
    const sMid = mod.exports.evaluate(tl, tl.cues.c_lift_legs.endMs);
    const sEnd = mod.exports.evaluate(tl, tl.durationMs);
    console.log(JSON.stringify({{
      compiledOk: true,
      totalDurationMs: Math.round(tl.durationMs),
      clipsCount: tl.clips.length,
      cuesCount: Object.keys(tl.cues).length,
      spansCount: tl.spans.length,
      gates: tl.gates,
      keyCuesMs: {{
        c_heads: tl.cues.c_heads,
        c_26legs: tl.cues.c_26legs,
        c_di: tl.cues.c_di,
        c_lift_start: tl.cues.c_lift_start,
        c_lift_legs: tl.cues.c_lift_legs,
        c_chick_sit: tl.cues.c_chick_sit,
        c_26minus16: tl.cues.c_26minus16,
        c_group_start: tl.cues.c_group_start,
        c_5rabbits: tl.cues.c_5rabbits,
        c_verify_26: tl.cues.c_verify_26
      }},
      sampleEval: {{
        t0_fence: s0.fenceOpacity,
        t0_f1: s0.f1,
        atLiftEnd_liftWave: Number(sMid.liftWave.toFixed(3)),
        atEnd_f4: sEnd.f4,
        atEnd_verify: sEnd.verifyBadge
      }}
    }}, null, 2));
    """
    proc = subprocess.run(["node", "-e", verify_js], cwd=str(ROOT), capture_output=True, text=True)
    if proc.returncode != 0:
        print("TS COMPILER VALIDATION FAILED!\nSTDERR:", proc.stderr)
        sys.exit(1)
    print("\n=== REAL TYPESCRIPT compile(plan) VERIFICATION ===")
    print(proc.stdout)


if __name__ == "__main__":
    main()
