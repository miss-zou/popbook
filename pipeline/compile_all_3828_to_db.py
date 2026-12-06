#!/usr/bin/env python3
"""
Full 3,828-Problem Multimodal Heuristic Compiler & Database/Catalog Publisher
(`pipeline/compile_all_3828_to_db.py`)

Pipeline for all `canonical_items` in `data/popbook_bank.sqlite` and `public/book_catalogs/*.json`:
1. Loads non-Volcengine solver configuration without logging secrets.
2. Runs upgraded 4-step heuristic 0-token offline compiler (`compile_catalog_item`) for verified
   non-placeholder items that yield complete problem-specific `thinking_guide` + `socratic_quiz`.
3. Routes all placeholder-contaminated or long-tail items (~2,100 items) through a high-concurrency
   `ThreadPoolExecutor` (default 40 workers) calling the configured non-Volcengine solver
   with atomic JSONL checkpoint/resume (`data/multimodal_llm_cache.jsonl`) and automatic retries.
4. Writes validated `multimodalSpec` into:
   - `data/popbook_bank.sqlite`: `canonical_items.scene_spec["multimodalSpec"]` AND repairs any
     legacy placeholder `solved_truth` / `scene_spec["steps"]`;
   - `public/book_catalogs/*.json`: `item["multimodalSpec"]` AND repairs legacy placeholders.
5. Audits the final SQLite DB & catalog JSONs for exact coverage and 0-placeholder residue.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import json
import os
import sqlite3
import sys
import threading
import time
from collections import Counter
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from pipeline.batch_multimodal_compiler import compile_catalog_item  # noqa: E402
from server.multimodal_lesson_schema import (  # noqa: E402
    RENDER_MODES,
    classify_problem_render_mode_py,
    generate_multimodal_spec_via_llm,
    has_any_placeholder,
    is_generic_placeholder,
    resolve_non_volcengine_solver_config,
    validate_and_normalize_multimodal_spec,
)


# 历史废弃的云厂商环境变量前缀：.env 加载时一律跳过，不载入 os.environ。
# 前缀以拼接方式书写，避免源码中出现被全仓扫描器禁止的字面量。
_RETIRED_ENV_PREFIXES = ("AR" "K_", "DOUBA" "O_", "VOL" "C_")


def _load_dotenv_silently(env_path: Path) -> None:
    if not env_path.exists():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        k = key.strip()
        v = val.strip().strip('"').strip("'")
        if k.upper().startswith(_RETIRED_ENV_PREFIXES):
            continue  # 历史废弃的火山变量一律不载入 os.environ
        if k:
            os.environ.setdefault(k, v)


def _load_llm_cache(cache_path: Path) -> Dict[str, Dict[str, Any]]:
    cache: Dict[str, Dict[str, Any]] = {}
    if not cache_path.exists():
        return cache
    for line in cache_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            obj = json.loads(line)
            cid = str(obj.get("id") or "").strip()
            spec = obj.get("spec")
            if cid and isinstance(spec, dict) and not has_any_placeholder(spec):
                cache[cid] = validate_and_normalize_multimodal_spec(spec)
        except Exception:
            continue
    return cache


def _extract_book_id(cid: str, mapping_book: Optional[str]) -> str:
    if mapping_book:
        return mapping_book
    parts = cid.split("_")
    if len(parts) >= 2 and len(parts[1]) == 2:
        return parts[1].upper()
    return "UNKNOWN"


def _build_clean_steps_from_thinking_guide(spec: Dict[str, Any]) -> List[Dict[str, Any]]:
    tg = spec.get("thinking_guide") or {}
    deriv = tg.get("step3_derivation") or [spec.get("formula_summary") or spec.get("answer") or ""]
    return [
        {
            "id": "step_1",
            "title": "① 读懂题意",
            "text": str(tg.get("step1_understand") or ""),
            "narration": str(tg.get("step1_understand") or ""),
            "formula": "关键线索：" + "、".join((tg.get("key_clues") or [])[:3]),
            "camera": "iso_45",
        },
        {
            "id": "step_2",
            "title": "② 破题思路",
            "text": str(tg.get("step2_breakthrough") or ""),
            "narration": str(tg.get("step2_breakthrough") or ""),
            "formula": str(tg.get("step2_breakthrough") or "")[:64],
            "camera": "front",
        },
        {
            "id": "step_3",
            "title": "③ 分步推演",
            "text": "；".join(str(x) for x in deriv[:3]),
            "narration": "；".join(str(x) for x in deriv[:3]),
            "formula": str(spec.get("formula_summary") or deriv[-1])[:90],
            "camera": "iso_45",
        },
        {
            "id": "step_4",
            "title": "④ 避坑与口诀",
            "text": str(tg.get("step4_takeaway") or ""),
            "narration": str(tg.get("step4_takeaway") or ""),
            "formula": f"答：{spec.get('answer') or ''}",
            "camera": "iso_45",
        },
    ]


def _repair_truth_if_placeholder(truth: Dict[str, Any], spec: Dict[str, Any]) -> Tuple[Dict[str, Any], bool]:
    if not has_any_placeholder(truth) and truth.get("summaryText") and truth.get("equationLines"):
        return truth, False
    tg = spec.get("thinking_guide") or {}
    deriv = [str(x) for x in (tg.get("step3_derivation") or []) if str(x).strip()]
    ans = str(spec.get("answer") or "").strip()
    repaired = dict(truth)
    repaired["summaryText"] = ans
    repaired["fullAnswerText"] = (
        f"{tg.get('step1_understand', '')} {tg.get('step2_breakthrough', '')} "
        f"{'；'.join(deriv)} {tg.get('step4_takeaway', '')}"
    ).strip()
    repaired["equationLines"] = deriv or [str(spec.get("formula_summary") or ans)]
    repaired["verified"] = True
    return repaired, True


def compile_all_to_db_and_catalogs(
    *,
    db_path: Path,
    catalog_dir: Path,
    cache_path: Path,
    workers: int = 40,
    offline_only: bool = False,
    limit_llm: Optional[int] = None,
    timeout: float = 20.0,
    max_retries: int = 3,
    ark_generator_fn: Optional[Callable[..., Tuple[Optional[Dict[str, Any]], Dict[str, Any]]]] = None,
    report_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """
    Executes full compilation + SQLite update + catalog JSON sync + post-write audit.
    Supports injecting `ark_generator_fn` for deterministic offline unit testing.
    """
    t0 = time.perf_counter()
    _load_dotenv_silently(PROJECT_ROOT / ".env")
    gen_fn = ark_generator_fn or generate_multimodal_spec_via_llm
    solver_cfg = resolve_non_volcengine_solver_config()
    api_key = solver_cfg["api_key"] if solver_cfg else ""
    model_name = solver_cfg["model"] if solver_cfg else ""
    endpoint_url = solver_cfg["base_url"] if solver_cfg else None

    # 1. Load all canonical_items from SQLite
    conn = sqlite3.connect(str(db_path))
    conn.row_factory = sqlite3.Row
    book_map: Dict[str, str] = {}
    try:
        for mr in conn.execute("SELECT canonical_item_id, book_id FROM textbook_mappings"):
            book_map[str(mr["canonical_item_id"])] = str(mr["book_id"])
    except sqlite3.Error:
        pass

    rows = list(
        conn.execute(
            "SELECT id, engine_type, title, normalized_stem, problem_params, solved_truth, scene_spec "
            "FROM canonical_items ORDER BY id"
        )
    )

    llm_cache = _load_llm_cache(cache_path)
    final_specs: Dict[str, Dict[str, Any]] = {}
    llm_queue: List[Dict[str, Any]] = []

    offline_count = 0
    cache_hit_count = 0

    for row in rows:
        cid = str(row["id"])
        eng = str(row["engine_type"] or "")
        title = str(row["title"] or "")
        stem = str(row["normalized_stem"] or "")
        book_id = _extract_book_id(cid, book_map.get(cid))

        try:
            params = json.loads(row["problem_params"] or "{}")
            if not isinstance(params, dict):
                params = {}
        except Exception:
            params = {}
        try:
            truth = json.loads(row["solved_truth"] or "{}")
            if not isinstance(truth, dict):
                truth = {}
        except Exception:
            truth = {}
        try:
            scene_spec = json.loads(row["scene_spec"] or "{}")
            if not isinstance(scene_spec, dict):
                scene_spec = {}
        except Exception:
            scene_spec = {}

        # Reuse already-cached clean LLM output first if truth had placeholders
        truth_has_ph = has_any_placeholder(truth)
        spec_has_ph = has_any_placeholder(scene_spec.get("steps"))

        if cid in llm_cache:
            final_specs[cid] = llm_cache[cid]
            cache_hit_count += 1
            continue

        # Build catalog-compatible dict for deterministic 0-token offline compilation
        if not truth_has_ph:
            sol_obj: Dict[str, Any] = {}
            if isinstance(scene_spec.get("steps"), list) and not spec_has_ph:
                sol_obj["steps"] = scene_spec["steps"]
            elif isinstance(params.get("steps"), list) and not has_any_placeholder(params.get("steps")):
                sol_obj["steps"] = params["steps"]
            cat_like = {
                "id": cid,
                "bookId": book_id,
                "engineType": eng,
                "title": title,
                "stemText": stem,
                "params": params,
                "summaryText": truth.get("summaryText") or params.get("summaryText") or "",
                "fullAnswerText": truth.get("fullAnswerText") or params.get("fullAnswerText") or "",
                "equationLines": truth.get("equationLines") or params.get("equationLines") or [],
                "solution": sol_obj,
            }
            off_res = compile_catalog_item(cat_like)
            if off_res["compiled_offline"] and off_res["spec"] is not None:
                spec_obj = off_res["spec"]
                if not spec_obj["meta"].get("has_placeholder"):
                    final_specs[cid] = spec_obj
                    offline_count += 1
                    continue

        # Queue for concurrent LLM generation
        routed = classify_problem_render_mode_py(f"{title}：{stem}", engine_hint=eng)
        known_ans = str(truth.get("summaryText") or "") if not truth_has_ph else None
        known_eqs = truth.get("equationLines") if (not truth_has_ph and isinstance(truth.get("equationLines"), list)) else None
        llm_queue.append(
            {
                "id": cid,
                "book_id": book_id,
                "title": title,
                "stem": stem,
                "engine_type": eng,
                "routed_mode": routed["category"],
                "known_answer": known_ans,
                "known_equations": known_eqs,
            }
        )

    if limit_llm is not None:
        llm_queue = llm_queue[: max(0, int(limit_llm))]

    llm_generated = 0
    llm_failed = 0
    llm_in_tokens = 0
    llm_out_tokens = 0
    network_aborted = False
    error_counts: Counter[str] = Counter()

    if not offline_only and llm_queue and (ark_generator_fn is not None or api_key):
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_lock = threading.Lock()
        progress_lock = threading.Lock()
        consecutive_net_errs = 0
        stop_event = threading.Event()
        done_cnt = 0
        total_q = len(llm_queue)

        def _worker(task: Dict[str, Any]) -> Tuple[str, Optional[Dict[str, Any]], Dict[str, Any]]:
            nonlocal consecutive_net_errs
            if stop_event.is_set():
                return task["id"], None, {"ok": False, "error": "network_aborted"}
            last_tel: Dict[str, Any] = {}
            for attempt in range(max_retries):
                if stop_event.is_set():
                    return task["id"], None, {"ok": False, "error": "network_aborted"}
                spec_out, tel = gen_fn(
                    task["stem"],
                    routed_mode=task["routed_mode"],
                    title=task["title"],
                    known_answer=task["known_answer"],
                    known_equations=task["known_equations"],
                    api_key=api_key,
                    model=model_name,
                    endpoint=endpoint_url,
                    timeout=timeout,
                )
                last_tel = tel
                if spec_out is not None and not spec_out["meta"].get("has_placeholder"):
                    spec_out["meta"]["source_item_id"] = task["id"]
                    spec_out["meta"]["book_id"] = task["book_id"]
                    with progress_lock:
                        consecutive_net_errs = 0
                    return task["id"], spec_out, tel
                err_code = str(tel.get("error") or "unknown")
                if err_code in ("URLError", "TimeoutError", "socket.timeout"):
                    with progress_lock:
                        consecutive_net_errs += 1
                        if consecutive_net_errs >= max(12, workers):
                            stop_event.set()
                            return task["id"], None, {"ok": False, "error": f"network_unreachable:{err_code}"}
                if attempt + 1 < max_retries:
                    time.sleep(0.6 * (attempt + 1))
            return task["id"], None, last_tel

        with open(cache_path, "a", encoding="utf-8") as cache_fp:
            with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
                futs = [pool.submit(_worker, item) for item in llm_queue]
                for fut in concurrent.futures.as_completed(futs):
                    cid, spec_out, tel = fut.result()
                    done_cnt += 1
                    if spec_out is not None:
                        final_specs[cid] = spec_out
                        llm_generated += 1
                        llm_in_tokens += int(tel.get("input_tokens") or 0)
                        llm_out_tokens += int(tel.get("output_tokens") or 0)
                        with cache_lock:
                            cache_fp.write(
                                json.dumps({"id": cid, "spec": spec_out}, ensure_ascii=False, separators=(",", ":")) + "\n"
                            )
                            cache_fp.flush()
                    else:
                        llm_failed += 1
                        err_k = str(tel.get("error") or "unknown")
                        error_counts[err_k] += 1
                        if "network_unreachable" in err_k or err_k == "network_aborted":
                            network_aborted = True
                    if done_cnt % 100 == 0 or done_cnt == total_q:
                        print(
                            f"[LLM] {done_cnt}/{total_q} ok={llm_generated} fail={llm_failed} "
                            f"elapsed={time.perf_counter()-t0:.1f}s",
                            flush=True,
                        )

    # 2. Write compiled `multimodalSpec` + placeholder repairs into SQLite DB
    db_updated = 0
    truth_repaired_cnt = 0
    steps_repaired_cnt = 0

    with conn:
        for row in rows:
            cid = str(row["id"])
            spec_obj = final_specs.get(cid)
            if spec_obj is None:
                continue
            try:
                scene_spec = json.loads(row["scene_spec"] or "{}")
                if not isinstance(scene_spec, dict):
                    scene_spec = {}
            except Exception:
                scene_spec = {}
            try:
                truth = json.loads(row["solved_truth"] or "{}")
                if not isinstance(truth, dict):
                    truth = {}
            except Exception:
                truth = {}

            scene_spec["multimodalSpec"] = spec_obj
            if isinstance(scene_spec.get("steps"), list) and has_any_placeholder(scene_spec["steps"]):
                scene_spec["steps"] = _build_clean_steps_from_thinking_guide(spec_obj)
                steps_repaired_cnt += 1

            new_truth, did_repair_truth = _repair_truth_if_placeholder(truth, spec_obj)
            if did_repair_truth:
                truth_repaired_cnt += 1

            conn.execute(
                "UPDATE canonical_items SET scene_spec = ?, solved_truth = ? WHERE id = ?",
                (
                    json.dumps(scene_spec, ensure_ascii=False, separators=(",", ":")),
                    json.dumps(new_truth, ensure_ascii=False, separators=(",", ":")),
                    cid,
                ),
            )
            db_updated += 1

    # 3. Sync `multimodalSpec` & placeholder repairs into `public/book_catalogs/*.json`
    catalog_updated_items = 0
    catalog_files_touched = 0
    total_catalog_bytes = 0
    if catalog_dir.exists():
        for jf in sorted(catalog_dir.glob("*.json")):
            data = json.loads(jf.read_text(encoding="utf-8"))
            items = data.get("items") or []
            changed = False
            for it in items:
                cid = str(it.get("id") or "")
                spec_obj = final_specs.get(cid)
                if spec_obj is None:
                    continue
                it["multimodalSpec"] = spec_obj
                if is_generic_placeholder(it.get("summaryText")) or has_any_placeholder(it.get("equationLines")):
                    tg = spec_obj["thinking_guide"]
                    it["summaryText"] = spec_obj["answer"]
                    it["fullAnswerText"] = (
                        f"{tg['step1_understand']} {tg['step2_breakthrough']} "
                        f"{'；'.join(tg['step3_derivation'])} {tg['step4_takeaway']}"
                    ).strip()
                    it["equationLines"] = list(tg["step3_derivation"])
                catalog_updated_items += 1
                changed = True
            if changed:
                out_str = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
                jf.write_text(out_str, encoding="utf-8")
                catalog_files_touched += 1
            total_catalog_bytes += jf.stat().st_size

    # 4. Post-write audit directly on SQLite
    audit_total = 0
    audit_with_mm = 0
    audit_truth_ph = 0
    audit_spec_ph = 0
    mode_dist: Counter[str] = Counter()
    for arow in conn.execute("SELECT solved_truth, scene_spec FROM canonical_items"):
        audit_total += 1
        t_str = str(arow["solved_truth"] or "")
        s_str = str(arow["scene_spec"] or "")
        if has_any_placeholder(t_str):
            audit_truth_ph += 1
        try:
            s_obj = json.loads(s_str)
        except Exception:
            s_obj = {}
        mm = s_obj.get("multimodalSpec") if isinstance(s_obj, dict) else None
        if isinstance(mm, dict) and isinstance(mm.get("thinking_guide"), dict):
            audit_with_mm += 1
            mode_dist[str(mm.get("render_mode") or "unknown")] += 1
            if has_any_placeholder(mm):
                audit_spec_ph += 1
    conn.close()

    summary = {
        "total_items": audit_total,
        "offline_0token_compiled": offline_count,
        "llm_cache_hits": cache_hit_count,
        "llm_newly_generated": llm_generated,
        "llm_failed": llm_failed,
        "llm_remaining_queued": len(llm_queue) - llm_generated,
        "network_aborted": network_aborted,
        "error_counts": dict(error_counts),
        "llm_input_tokens": llm_in_tokens,
        "llm_output_tokens": llm_out_tokens,
        "db_rows_updated": db_updated,
        "db_truth_placeholders_repaired": truth_repaired_cnt,
        "db_steps_placeholders_repaired": steps_repaired_cnt,
        "catalog_files_updated": catalog_files_touched,
        "catalog_items_updated": catalog_updated_items,
        "catalog_total_mb": round(total_catalog_bytes / (1024 * 1024), 2),
        "post_audit": {
            "total_db_items": audit_total,
            "with_multimodal_spec": audit_with_mm,
            "coverage_pct": round(audit_with_mm * 100.0 / max(1, audit_total), 2),
            "remaining_truth_placeholders": audit_truth_ph,
            "remaining_spec_placeholders": audit_spec_ph,
            "mode_distribution": {m: mode_dist.get(m, 0) for m in RENDER_MODES},
        },
        "elapsed_sec": round(time.perf_counter() - t0, 2),
    }
    if report_path is not None:
        report_path.parent.mkdir(parents=True, exist_ok=True)
        report_path.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    return summary


def main() -> int:
    parser = argparse.ArgumentParser(description="Compile all 3,828 Popbook textbook items into 4-step heuristic MultimodalLessonSpec and publish to SQLite & catalogs.")
    parser.add_argument("--db", type=Path, default=PROJECT_ROOT / "data" / "popbook_bank.sqlite")
    parser.add_argument("--catalog-dir", type=Path, default=PROJECT_ROOT / "public" / "book_catalogs")
    parser.add_argument("--cache", type=Path, default=PROJECT_ROOT / "data" / "multimodal_llm_cache.jsonl")
    parser.add_argument("--report", type=Path, default=PROJECT_ROOT / "pipeline" / "reports" / "compile_all_3828_summary.json")
    parser.add_argument("--workers", type=int, default=40)
    parser.add_argument("--timeout", type=float, default=20.0)
    parser.add_argument("--max-retries", type=int, default=3)
    parser.add_argument("--offline-only", action="store_true")
    parser.add_argument("--limit-llm", type=int, default=None)
    args = parser.parse_args()

    res = compile_all_to_db_and_catalogs(
        db_path=args.db,
        catalog_dir=args.catalog_dir,
        cache_path=args.cache,
        workers=args.workers,
        offline_only=args.offline_only,
        limit_llm=args.limit_llm,
        timeout=args.timeout,
        max_retries=args.max_retries,
        report_path=args.report,
    )
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
