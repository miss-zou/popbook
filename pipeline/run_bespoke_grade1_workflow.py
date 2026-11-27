"""
Checkpointed Continuous-Pool Parallel Workflow for Per-Problem Bespoke 3D Scenes (`一题一景`).
- Zero Volcengine API calls (`flash` agents only, max concurrency guarded by asyncio.Semaphore).
- Disk checkpointing per 5-item batch: completed batches are automatically reused if re-run.
- Automated Three.js Runtime + Anti-Template Uniqueness Gate (`Jaccard < 0.62`) + Auto-Heal.
- Independent QA Verifier Agents + Auto-Rework + Live Catalog & Cloud DB Sync.
"""

import asyncio
import json
import subprocess
from pathlib import Path

ROOT = Path("/Users/josen/.gemini/antigravity/scratch/popbook")
BESPOKE_DIR = ROOT / "pipeline" / "grade1_bespoke"
BESPOKE_DIR.mkdir(parents=True, exist_ok=True)

BOOK_ID = str(args.get("book", "1A"))
START_IDX = int(args.get("start_idx", 55))
END_IDX = int(args.get("end_idx", 231))
BATCH_SIZE = int(args.get("batch_size", 5))
MAX_CONCURRENCY = int(args.get("max_concurrency", 16))
SKIP_MERGE = bool(args.get("skip_merge", False))

TOOLKIT_CHEATSHEET = """
【可用 Three.js 沙箱 API（函数体直接接收 `THREE, root, kit`，严禁访问 window/document/fetch/require）】
- 颜色请优先使用十六进制字符串如 `'#74c69d'`（也兼容 `0x74c69d`）。
- 基础立体：
  - `kit.box(w, h, d, { color, edgeColor, opacity, glass, water, bottomAtZero, pos:[x,y,z], rotation:[rx,ry,rz], parent })`
  - `kit.cylinder(rt, rb, h, { color, edgeColor, opacity, bottomAtZero, pos, rotation, parent })`
  - `kit.cone(r, h, { color, edgeColor, bottomAtZero, pos, rotation, parent })`
  - `kit.sphere(r, { color, edgeColor, opacity, bottomAtZero, pos, parent })`
  - `kit.ring(innerR, outerR, depth, { color, edgeColor, plane:'xz'|'xy', pos, rotation, parent })`
  - `kit.polygon3D(points2D, { depth, color, edgeColor, plane:'xz'|'xy', holes, pos, rotation, parent })`
  - `kit.foldedPaper({ width, depth, crease:[[x1,z1],[x2,z2]], stationaryPoint:[x,z], holesUV, color, backColor, initialFold, pos })` -> `.setFold(0..1)`
  - `kit.segment3D(p1, p2, { radius, color, parent })` -> `.setEndpoints(p1, p2)`（两点间连杆优先用 `segment3D`！）
  - `kit.rod(length, { radius, color, anchor:'start'|'center', pos, rotation, parent })`
  - `kit.cloth(w, d, { color, opacity, pos })` -> `.setOpacity(a)`
  - `kit.hinge(pivot, axis, { parent })` -> `.setAngle(rad)`
- 绘本角色与道具（务必叠加自定义几何体搭出专属情境舞台：停车场车道、荷叶池塘、冰山企鹅、教室书桌、水果店货架、糖葫芦、小火车、天平、钟表、七巧板、沙滩脚印、百数表灯板等！）：
  - `kit.prop(kind, { color, scale, label, pos, rotation, parent })` — 内置 kind: `'bunny','duck','bird','chick','sheep','ladybug','monkey','frog','apple','peach','strawberry','carrot','flower','tree','bubble','ring','button','ten_bundle','stick','bead'`
  - `kit.pawn(text, { color, kind:'person'|'car'|'boat'|'animal', scale, pos, parent })`
  - `kit.card(text, { width, depth, height, bg, color, border, pos, rotation, parent })` -> `.setText(t, opts)`, `.setHighlight(bool)`
  - `kit.abacus(tens, ones, { scale, pos, parent })` -> `.setCounts(t, o)`
- 标注与动画工具：
  - `kit.line(points, { color, dashed, opacity, parent })` -> `.setPoints(pts)`
  - `kit.dimension(p1, p2, text, { color, offset, parent })`
  - `kit.label(text, pos, { bg, color, border, scale, parent })` -> `.setText(t)`, `.setVisible(b)`
  - `kit.lerp(a, b, t)`, `kit.lerpVec(obj, pA, pB, t)`, `kit.clamp(v, lo, hi)`, `kit.ease(t)`, `kit.window(t, s, e)`, `kit.deg(d)`, `kit.setOpacity(obj, a)`
- 舞台范围：暖橡木桌面中心在 `[0, 0, 0]`，推荐摆放范围 `x ∈ [-2.5, 2.5], z ∈ [-1.9, 1.9], y ≥ 0`（底面紧贴桌面或场景地台，绝不穿模悬浮）。
- 必须 `return { update(stepIndex, stepProgress, totalProgress, elapsedSec) { ... } };` 驱动每一幕丝滑 3D 动画！
"""

BATCH_SCHEMA = {
    "type": "object",
    "properties": {
        "scenes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "sceneDesignNote": {"type": "string"},
                    "steps": {
                        "type": "array",
                        "minItems": 3,
                        "maxItems": 4,
                        "items": {
                            "type": "object",
                            "properties": {
                                "title": {"type": "string"},
                                "formula": {"type": "string"},
                                "narration": {"type": "string"},
                                "cameraPreset": {"type": "string", "enum": ["iso_45", "top_ortho", "side_low"]},
                            },
                            "required": ["title", "formula", "narration", "cameraPreset"],
                        },
                    },
                    "sceneCode": {"type": "string"},
                },
                "required": ["id", "sceneDesignNote", "steps", "sceneCode"],
            },
        }
    },
    "required": ["scenes"],
}

REPAIR_SCHEMA = {
    "type": "object",
    "properties": {
        "id": {"type": "string"},
        "sceneDesignNote": {"type": "string"},
        "steps": BATCH_SCHEMA["properties"]["scenes"]["items"]["properties"]["steps"],
        "sceneCode": {"type": "string"},
    },
    "required": ["id", "sceneDesignNote", "steps", "sceneCode"],
}

QA_SCHEMA = {
    "type": "object",
    "properties": {
        "approvedIds": {"type": "array", "items": {"type": "string"}},
        "reworkItems": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "issue": {"type": "string"},
                },
                "required": ["id", "issue"],
            },
        },
    },
    "required": ["approvedIds", "reworkItems"],
}

catalog = json.loads((ROOT / "public" / "book_catalogs" / f"{BOOK_ID}.json").read_text(encoding="utf-8"))
all_items = catalog["items"]
target_slice = all_items[START_IDX:END_IDX]
item_by_id = {it["id"]: it for it in target_slice}

batches = []
for i in range(0, len(target_slice), BATCH_SIZE):
    chunk = target_slice[i : i + BATCH_SIZE]
    batches.append((START_IDX + i, chunk))

log(f"Loaded {BOOK_ID}[{START_IDX}:{END_IDX}] = {len(target_slice)} items across {len(batches)} batches (pool={MAX_CONCURRENCY})")

phase(f"Phase 1: Continuous-Pool Bespoke 3D Authoring ({len(batches)} batches, max {MAX_CONCURRENCY} parallel)")

def build_author_prompt(batch_idx, chunk):
    lines = []
    for it in chunk:
        lines.append(
            f"- ID: `{it['id']}` | 页码: P{it.get('printPage')} {it.get('questionNo','')} | 标题: {it.get('title')}\n"
            f"  题干: {it.get('stemText')}\n"
            f"  已核验标准答案: {it.get('summaryText')} | 算式: {it.get('equationLines')} | 详解: {it.get('fullAnswerText')}"
        )
    problems_block = "\n".join(lines)
    return f"""你是顶级儿童绘本 3D 动画工程师，正在为 Popbook 独立定制小学数学【一题一景】专属 Three.js 3D 讲题动画。

【红线铁律 — 违者直接被打回重写！】
1. **绝对禁止套通用模板！** 下面这 {len(chunk)} 道题，每一道都必须拥有**完全独立的专属 3D 绘本舞台世界与专属结构设计**（程序门禁会计算任意两题的代码 3-gram 相似度，相似度 `≥ 0.62` 会直接失败打回！）。
2. **高度忠实还原原题情境与具体物品！**
   - 停车场就搭沥青泊车位+标线+多彩3D小汽车驶入；
   - 荷叶青蛙就搭碧绿荷叶池塘+涟漪+青蛙抛物线入水；
   - 冰山企鹅就搭冰雪浮冰山+半透明冰山体+企鹅依次藏入/走出；
   - 整理分类/房间整理就搭真实书架/衣柜/分类收纳箱/超市货架/四色垃圾桶；
   - 立体图形就搭真实积木城堡/门桥/滚球斜面/沙滩脚印拓印；
   - 钟表/数轴/百数表/数独/计数器/折纸/七巧板/买文具/套圈/买衣服等每题都按题干精确造出独一无二的微缩 3D 场景与专属交互动画！
3. **分步 3D 动画与数学真值 100% 严丝合缝**：
   - `steps` 写 3～4 步贴合一年级孩子的生动分步讲解，每步动画与 `stepIndex / stepProgress` 紧密联动。
   - **数量、算式、顺序、答案必须严格等于给定标准答案，绝不擅自改动或算错！**
4. **代码安全与稳健**：
   - 只写函数体（不要写 `function(...)` 外壳），末尾 `return {{ update(stepIndex, stepProgress, totalProgress, elapsedSec) {{ ... }} }};`
   - 严禁 `window.`、`document.`、`fetch(`、`require(`、`eval(`；
   - 两点连杆请使用 `kit.segment3D(p1, p2, opts)`；颜色尽量用 `'#rrggbb'` 字符串；每题 `sceneCode` 不少于 700 字符。

{TOOLKIT_CHEATSHEET}

【请为以下 {len(chunk)} 道题分别独立编写专属 3D 动画（按原 ID 顺序全部输出，不要遗漏任何一题）】：
{problems_block}

直接调用 `finish` 返回 JSON。
"""

sem = asyncio.Semaphore(MAX_CONCURRENCY)
scene_map = {}

async def run_one_batch(b):
    b_start, chunk = b
    out_file = BESPOKE_DIR / f"{BOOK_ID.lower()}_b{b_start:03d}.json"
    expected_ids = [it["id"] for it in chunk]
    if out_file.exists():
        try:
            cached = json.loads(out_file.read_text(encoding="utf-8"))
            cached_scenes = cached.get("scenes") or []
            cached_ids = {sc.get("id") for sc in cached_scenes if sc.get("sceneCode")}
            if all(eid in cached_ids for eid in expected_ids):
                log(f"Checkpoint HIT: {out_file.name} ({len(cached_scenes)} scenes)")
                return (b_start, out_file, cached_scenes)
        except Exception:
            pass
    async with sem:
        res = await agent(
            build_author_prompt(b_start, chunk),
            schema=BATCH_SCHEMA,
            role=f"3D精制 {BOOK_ID}[{b_start}-{b_start+len(chunk)-1}]",
            model="flash",
        )
        scenes = res.get("scenes", [])
        out_file.write_text(
            json.dumps({"bookId": BOOK_ID, "startIdx": b_start, "scenes": scenes}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        return (b_start, out_file, scenes)

batch_outputs = await parallel(batches, run_one_batch)

for b_start, out_file, scenes in batch_outputs:
    for sc in scenes:
        if sc.get("id") in item_by_id:
            scene_map[sc["id"]] = (out_file, sc)

missing_ids = [it["id"] for it in target_slice if it["id"] not in scene_map]
log(f"Phase 1 produced {len(scene_map)}/{len(target_slice)} scenes (missing={len(missing_ids)})")

def save_all_batches():
    by_file = {}
    for iid, (fp, sc) in scene_map.items():
        by_file.setdefault(fp, []).append(sc)
    for fp, scs in by_file.items():
        fp.write_text(json.dumps({"bookId": BOOK_ID, "scenes": scs}, ensure_ascii=False, indent=2), encoding="utf-8")

def run_gate():
    tmp_wave = BESPOKE_DIR / f"_tmp_wave_{BOOK_ID.lower()}_{START_IDX}_{END_IDX}.json"
    tmp_wave.write_text(
        json.dumps([scene_map[it["id"]][1] for it in target_slice if it["id"] in scene_map], ensure_ascii=False),
        encoding="utf-8",
    )
    proc = subprocess.run(
        ["node", str(ROOT / "pipeline" / "gate_bespoke_grade1.mjs"), str(tmp_wave)],
        capture_output=True,
        text=True,
    )
    tmp_wave.unlink(missing_ok=True)
    try:
        report = json.loads(proc.stdout)
    except Exception:
        report = {"error": proc.stderr or proc.stdout, "failures": [], "sampleClones": []}
    return proc.returncode == 0, report

phase("Phase 2: Automated Three.js Runtime + Anti-Template Uniqueness Gate & Auto-Heal")

heal_sem = asyncio.Semaphore(12)

async def heal_one(pair):
    iid, reason = pair
    async with heal_sem:
        return await agent(
            f"""请立刻修复并重做题目 `{iid}` 的独立 3D 动画脚本：
失败原因：{reason}
原题信息：
- 标题: {item_by_id[iid].get('title')}
- 题干: {item_by_id[iid].get('stemText')}
- 标准答案: {item_by_id[iid].get('summaryText')} | 详解: {item_by_id[iid].get('fullAnswerText')}

{TOOLKIT_CHEATSHEET}
务必严格避开报错原因，打造独一无二、绝不与他题雷同的 3D 微缩场景，直接调用 finish 返回单题 JSON。""",
            schema=REPAIR_SCHEMA,
            role=f"修复3D题 {iid}",
            model="flash",
        )

for attempt in range(2):
    ok, rep = run_gate()
    log(f"Gate attempt {attempt+1}: ok={ok} runtimePassed={rep.get('runtimePassed')}/{rep.get('totalChecked')} clones={rep.get('templateClonePairs')}")
    need_fix = {}
    for iid in missing_ids:
        need_fix[iid] = "该题缺失，请立即补全独立 3D 场景脚本。"
    for f in rep.get("failures", []):
        need_fix[f["id"]] = f"Three.js 门禁失败：{f['reason']}"
    for c in rep.get("sampleClones", []):
        need_fix[c["b"]] = f"代码与 {c['a']} 相似度高达 {c['similarity']}（疑似套模板！），请彻底重新构思该题独一无二的 3D 场景与交互结构！"
    if not need_fix:
        break
    log(f"Auto-healing {len(need_fix)} items: {list(need_fix.keys())}")
    repaired = await parallel(list(need_fix.items()), heal_one)
    for sc in repaired:
        iid = sc["id"]
        fp = scene_map[iid][0] if iid in scene_map else (BESPOKE_DIR / f"{BOOK_ID.lower()}_b{START_IDX:03d}.json")
        scene_map[iid] = (fp, sc)
    missing_ids = [it["id"] for it in target_slice if it["id"] not in scene_map]
    save_all_batches()

ok_after_heal, rep_after_heal = run_gate()
log(f"Post-heal Gate: ok={ok_after_heal} runtimePassed={rep_after_heal.get('runtimePassed')}/{rep_after_heal.get('totalChecked')} clones={rep_after_heal.get('templateClonePairs')}")

phase("Phase 3: Independent QA Verifier (Math Accuracy + Story 3D Fidelity)")

ordered_scenes = [scene_map[it["id"]][1] for it in target_slice if it["id"] in scene_map]
qa_chunks = [ordered_scenes[i : i + 18] for i in range(0, len(ordered_scenes), 18)]
qa_sem = asyncio.Semaphore(10)

async def run_qa_bundle(pair):
    idx, sc_list = pair
    rows = []
    for sc in sc_list:
        orig = item_by_id[sc["id"]]
        rows.append(
            f"### {sc['id']} | {orig.get('title')}\n"
            f"题干: {orig.get('stemText')}\n"
            f"标准答案: {orig.get('summaryText')}\n"
            f"3D设计说明: {sc.get('sceneDesignNote')}\n"
            f"分步讲解: {json.dumps(sc.get('steps'), ensure_ascii=False)}\n"
            f"sceneCode前500字: {sc.get('sceneCode','')[:500]}\n"
        )
    async with qa_sem:
        return await agent(
            f"""你是独立严苛的【一年级数学准确性与 3D 绘本还原度验收官】。
请逐题审查下方 {len(sc_list)} 道已完成的三维动画作品，只关注两项硬标准：
1. **数学绝对准确**：steps 中的数字、数量、算式、顺序、答案与题干及标准答案 100% 一致。
2. **真正的一题一景**：3D 场景确实搭建了该题特有的情境物体，而不是通用方块/圆点！

若某题存在硬伤（算错数、场景与题干严重不符或纯通用占位），填入 `reworkItems` 并写明整改要求；符合标准则填入 `approvedIds`。

{"".join(rows)}""",
            schema=QA_SCHEMA,
            role=f"独立验收官 {BOOK_ID}组#{idx+1}",
            model="flash",
        )

qa_results = await parallel(list(enumerate(qa_chunks)), run_qa_bundle)

rework_map = {}
approved_count = 0
for qr in qa_results:
    approved_count += len(qr.get("approvedIds", []))
    for rw in qr.get("reworkItems", []):
        if rw["id"] in item_by_id:
            rework_map[rw["id"]] = rw["issue"]

log(f"QA Review complete: approved={approved_count}, rework={len(rework_map)}")

if rework_map:
    log(f"Reworking {len(rework_map)} QA-flagged items: {list(rework_map.keys())}")
    reworked = await parallel(list(rework_map.items()), heal_one)
    for sc in reworked:
        iid = sc["id"]
        fp = scene_map[iid][0]
        scene_map[iid] = (fp, sc)
    save_all_batches()
    ok_final, rep_final = run_gate()
    log(f"Final Gate after QA rework: ok={ok_final} runtimePassed={rep_final.get('runtimePassed')}/{rep_final.get('totalChecked')} clones={rep_final.get('templateClonePairs')}")

merge_exit = 0
audit_exit = 0
if not SKIP_MERGE:
    phase("Phase 4: Merge into Catalog & Sync SQLite + Cloud PostgreSQL")
    merge_proc = subprocess.run(
        ["python3", str(ROOT / "pipeline" / "bespoke_scene_merger.py"), str(BESPOKE_DIR)],
        capture_output=True,
        text=True,
    )
    audit_proc = subprocess.run(
        ["python3", str(ROOT / "pipeline" / "audit_grade1_math_truth.py")],
        capture_output=True,
        text=True,
    )
    merge_exit = merge_proc.returncode
    audit_exit = audit_proc.returncode
    log("Merge output:", merge_proc.stdout.strip())
    log("Math audit exit:", audit_exit, audit_proc.stdout.strip())

{
    "bookId": BOOK_ID,
    "range": [START_IDX, END_IDX],
    "totalProduced": len(scene_map),
    "qaApprovedFirstPass": approved_count,
    "qaReworked": len(rework_map),
    "mergeExit": merge_exit,
    "auditExit": audit_exit,
}
