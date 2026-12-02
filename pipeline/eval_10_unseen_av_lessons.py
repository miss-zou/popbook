"""
Stage 5 Benchmark Runner: 10 Unseen Elementary Math Problems Autonomous Generation & Audit.

Runs the model-agnostic AI Teaching Director (`server/av_director_service.py` -> Aliyun Bailian `qwen3.5-plus`)
+ REAL CosyVoice 3.0 WebSocket word-level timestamps + REAL TypeScript `compile(plan)` + HTML security audit
across 10 diverse unseen elementary math problems (ZERO templates, ZERO Volcengine).
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import sys
import time
from pathlib import Path
from typing import Any, Dict, List

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.av_director_service import generate_autonomous_av_lesson

UNSEEN_10_PROBLEMS: List[Dict[str, str]] = [
    {
        "id": "u01_trees_both_ends",
        "topic": "植树问题（两端都种）",
        "stem": "一条笔直的小路长 20 米，在路的一侧每隔 5 米种一棵树，两端都种，一共要种多少棵树？",
        "expectedAnswer": "5",
    },
    {
        "id": "u02_sum_diff",
        "topic": "和差问题",
        "stem": "哥哥和妹妹一共有 24 颗糖，哥哥比妹妹多 6 颗，哥哥和妹妹各有多少颗糖？",
        "expectedAnswer": "15",
    },
    {
        "id": "u03_meet_motion",
        "topic": "行程相遇问题",
        "stem": "小明和小红从相距 300 米的甲乙两地同时相向出发，小明每分钟走 60 米，小红每分钟走 40 米，几分钟后两人相遇？",
        "expectedAnswer": "3",
    },
    {
        "id": "u04_age_diff",
        "topic": "年龄差不变问题",
        "stem": "今年爸爸 34 岁，儿子 8 岁，再过几年爸爸的年龄正好是儿子的 3 倍？",
        "expectedAnswer": "5",
    },
    {
        "id": "u05_cake_fraction",
        "topic": "分数减法与剩余",
        "stem": "一个大西瓜平均切成 8 块，妹妹吃了 3 块，哥哥吃了 2 块，还剩下这个西瓜的几分之几？",
        "expectedAnswer": "3/8",
    },
    {
        "id": "u06_rect_cut_perimeter",
        "topic": "正方形拼长方形周长",
        "stem": "把两个边长都是 4 厘米的正方形拼成一个大长方形，大长方形的周长是多少厘米？",
        "expectedAnswer": "24",
    },
    {
        "id": "u07_surplus_deficit",
        "topic": "盈亏问题",
        "stem": "老师给小朋友分苹果，每人分 3 个还多 4 个，每人分 4 个还少 2 个，一共有几个小朋友、多少个苹果？",
        "expectedAnswer": "22",
    },
    {
        "id": "u08_reverse_water",
        "topic": "倒推还原问题",
        "stem": "一桶牛奶先倒出一半，再倒出剩下的一半，最后桶里还剩 5 升，原来这桶牛奶有多少升？",
        "expectedAnswer": "20",
    },
    {
        "id": "u09_periodic_beads",
        "topic": "周期余数找规律",
        "stem": "一串彩珠按“红、黄、蓝、绿”4 颗一组循环排列，第 19 颗彩珠是什么颜色？",
        "expectedAnswer": "蓝",
    },
    {
        "id": "u10_queue_overlap",
        "topic": "排队重叠问题",
        "stem": "小朋友们排成一队，从前往后数乐乐排第 6 个，从后往前数乐乐排第 5 个，这一队一共有多少个小朋友？",
        "expectedAnswer": "10",
    },
]


def _run_one(item: Dict[str, str], out_dir: Path) -> Dict[str, Any]:
    res = generate_autonomous_av_lesson(
        problem_stem=item["stem"],
        problem_id=item["id"],
        out_dir=out_dir,
        voice="xiaohe",
        max_attempts=2,
    )
    ok = not res.get("failed", False)
    ans_str = str(res.get("answer", ""))
    math_match = ok and (item["expectedAnswer"] in ans_str or item["expectedAnswer"] in str(res.get("mathCheck", "")))
    summary = {
        "id": item["id"],
        "topic": item["topic"],
        "expectedAnswer": item["expectedAnswer"],
        "ok": ok,
        "mathMatch": math_match,
        "answer": ans_str,
        "title": res.get("title", ""),
        "attempts": res.get("attempts", len(res.get("attemptsLog", []))),
        "elapsedSec": res.get("elapsedSec", 0),
        "compiledSummary": res.get("compiledSummary"),
        "ttsAudit": res.get("ttsAudit"),
        "error": res.get("error"),
    }
    status_icon = "PASS" if (ok and math_match) else ("MATH_WARN" if ok else "FAIL")
    print(
        f"[{status_icon}] {item['id']} ({item['topic']}) | ans={ans_str!r} | "
        f"attempts={summary['attempts']} | {summary['elapsedSec']}s | "
        f"{'spans=' + str(summary['compiledSummary']['spans']) + ' cues=' + str(summary['compiledSummary']['cues']) if ok else summary['error'][:120]}",
        flush=True,
    )
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Run 10 unseen AV lessons benchmark.")
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=ROOT / "public" / "av_lessons" / "unseen",
        help="Output directory for generated lessons, audio, and report.",
    )
    args = parser.parse_args()

    t0 = time.perf_counter()
    out_dir = args.out_dir.resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    # Concurrency=3 runs LLM generation swiftly while CosyVoiceAlignedTTSService internally gates WS via Semaphore(2)
    results: List[Dict[str, Any]] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        futs = [pool.submit(_run_one, item, out_dir) for item in UNSEEN_10_PROBLEMS]
        for fut in futs:
            results.append(fut.result())

    passed_compile = sum(1 for r in results if r["ok"])
    passed_math = sum(1 for r in results if r["ok"] and r["mathMatch"])
    report = {
        "generatedAt": time.strftime("%Y-%m-%d %H:%M:%S"),
        "totalProblems": len(results),
        "passedCompileAndSecurity": passed_compile,
        "passedMathAndCompile": passed_math,
        "totalElapsedSec": round(time.perf_counter() - t0, 2),
        "results": results,
    }
    report_path = out_dir / "unseen_10_report.json"
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(
        f"\n=== 10 UNSEEN PROBLEMS SUMMARY ===\n"
        f"Compile+Security Passed: {passed_compile}/{len(results)}\n"
        f"Math+Compile Passed    : {passed_math}/{len(results)}\n"
        f"Total Time             : {report['totalElapsedSec']}s\n"
        f"Report                 : {report_path}"
    )


if __name__ == "__main__":
    main()
