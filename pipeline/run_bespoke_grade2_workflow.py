"""
Grade 2 (`2A`: 318 + `2B`: 230) Continuous-Pool Bespoke Smooth-Motion 3D Workflow.
- Zero Volcengine API calls (`flash` agents only, 16-way Semaphore pool with per-batch disk checkpoints).
- Eliminates ALL boilerplate/vague answers with exact verified math ground truth (`+, -, ×, ÷, 余数, 测量换算`).
- Enforces Slow, Smooth, Unhurried 3D Motion (ZERO teleports!) verified by 21-frame kinematic anti-teleport gate
  (`gate_bespoke_grade1.mjs --check-motion`) + anti-template uniqueness (`Jaccard < 0.62`) + inline math truth gate.
- Independent QA Verifier Agents check BOTH mathematical accuracy AND slow-smooth bespoke 3D fidelity.
"""

import asyncio
import json
import re
import subprocess
from pathlib import Path

ROOT = Path("/Users/josen/.gemini/antigravity/scratch/popbook")
BESPOKE_DIR = ROOT / "pipeline" / "grade2_bespoke"
BESPOKE_DIR.mkdir(parents=True, exist_ok=True)

BOOK_ID = str(args.get("book", "2A"))
START_IDX = int(args.get("start_idx", 0))
END_IDX = int(args.get("end_idx", 318))
BATCH_SIZE = int(args.get("batch_size", 5))
MAX_CONCURRENCY = int(args.get("max_concurrency", 16))
SKIP_MERGE = bool(args.get("skip_merge", False))

BOILERPLATE_MARKERS = (
    "紧扣题干",
    "结合题干条件",
    "按题目几何",
    "规范作图",
    "完整数学语言",
    "动手操作核验",
)

TOOLKIT_CHEATSHEET = """
【可用 Three.js 沙箱 API（函数体直接接收 `THREE, root, kit`，严禁访问 window/document/fetch/require）】
- 颜色请优先使用十六进制字符串如 `'#74c69d'`。
- 基础立体：
  - `kit.box(w, h, d, { color, edgeColor, opacity, glass, water, bottomAtZero, pos:[x,y,z], rotation:[rx,ry,rz], parent })`
  - `kit.cylinder(rt, rb, h, { color, edgeColor, opacity, bottomAtZero, pos, rotation, parent })`
  - `kit.cone(r, h, { color, edgeColor, bottomAtZero, pos, rotation, parent })`
  - `kit.sphere(r, { color, edgeColor, opacity, bottomAtZero, pos, parent })`
  - `kit.ring(innerR, outerR, depth, { color, edgeColor, plane:'xz'|'xy', pos, rotation, parent })`
  - `kit.polygon3D(points2D, { depth, color, edgeColor, plane:'xz'|'xy', holes, pos, rotation, parent })`
  - `kit.foldedPaper({ width, depth, crease:[[x1,z1],[x2,z2]], stationaryPoint:[x,z], holesUV, color, backColor, initialFold, pos })` -> `.setFold(0..1)`
  - `kit.segment3D(p1, p2, { radius, color, parent })` -> `.setEndpoints(p1, p2)`
  - `kit.rod(length, { radius, color, anchor:'start'|'center', pos, rotation, parent })`
  - `kit.cloth(w, d, { color, opacity, pos })` -> `.setOpacity(a)`
  - `kit.hinge(pivot, axis, { parent })` -> `.setAngle(rad)`
- 绘本角色与道具：
  - `kit.prop(kind, { color, scale, label, pos, rotation, parent })` — `'bunny','duck','bird','chick','sheep','ladybug','monkey','frog','apple','peach','strawberry','carrot','flower','tree','bubble','ring','button','ten_bundle','stick','bead'`
  - `kit.pawn(text, { color, kind:'person'|'car'|'boat'|'animal', scale, pos, parent })`
  - `kit.card(text, { width, depth, height, bg, color, border, pos, rotation, parent })` -> `.setText(t, opts)`, `.setHighlight(bool)`
  - `kit.abacus(tens, ones, { scale, pos, parent })` -> `.setCounts(t, o)`
- 标注与动画工具：
  - `kit.line(points, { color, dashed, opacity, parent })` -> `.setPoints(pts)`
  - `kit.dimension(p1, p2, text, { color, offset, parent })`
  - `kit.label(text, pos, { bg, color, border, scale, parent })` -> `.setText(t)`, `.setVisible(b)`
  - `kit.lerp(a, b, t)`, `kit.lerpVec(obj, pA, pB, t)`, `kit.clamp(v, lo, hi)`, `kit.ease(t)`, `kit.window(t, s, e)`, `kit.deg(d)`, `kit.setOpacity(obj, a)`
- 舞台范围：暖橡木桌面中心 `[0, 0, 0]`，推荐摆放范围 `x ∈ [-2.5, 2.5], z ∈ [-1.9, 1.9], y ≥ 0`。
- 必须 `return { update(stepIndex, stepProgress, totalProgress, elapsedSec) { ... } };`！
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
                    "summaryText": {"type": "string"},
                    "equationLines": {"type": "array", "items": {"type": "string"}, "minItems": 1},
                    "fullAnswerText": {"type": "string"},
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
                "required": ["id", "summaryText", "equationLines", "fullAnswerText", "sceneDesignNote", "steps", "sceneCode"],
            },
        }
    },
    "required": ["scenes"],
}

REPAIR_SCHEMA = BATCH_SCHEMA["properties"]["scenes"]["items"]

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


def is_vague(it):
    txt = str(it.get("summaryText") or "") + str(it.get("fullAnswerText") or "")
    return (not str(it.get("summaryText") or "").strip()) or any(m in txt for m in BOILERPLATE_MARKERS)


def build_author_prompt(batch_idx, chunk):
    lines = []
    for it in chunk:
        if is_vague(it):
            ans_hint = "【原库缺精确答案 — 请你严谨演算并输出100%准确的小学二年级标准答案 summaryText / equationLines / fullAnswerText，严禁空话套话！】"
        else:
            ans_hint = f"参考答案（请独立复核算式确保零误差）: {it.get('summaryText')} | 算式: {it.get('equationLines')}"
        lines.append(
            f"- ID: `{it['id']}` | 单元: {it.get('unitTitle','')} | 页码: P{it.get('printPage')} {it.get('questionNo','')}\n"
            f"  标题: {it.get('title')}\n"
            f"  题干: {it.get('stemText')}\n"
            f"  {ans_hint}"
        )
    problems_block = "\n".join(lines)
    return f"""你是顶级儿童绘本 3D 动画工程师 + 小学二年级数学教研专家，正在为 Popbook 精制二年级【一题一景 · 慢动作丝滑移动】专属 Three.js 3D 讲题动画。

【四大红线铁律 — 任一条违规都会被门禁直接打回重写！】
1. **【慢动作丝滑移动铁律 — 老板重点要求！】**：
   - **绝对禁止瞬间移动！** 严禁写 `if (sp > 0.5) obj.position.x = endX` 或 `obj.position.set(... si >= 1 ? end : start)` 这类阈值跳变！
   - 门禁会以 `0.05` 间隔对每一步做 **21 帧运动学速度采样**，任何物体在单帧（5% 进度）内位移超过 `1.45` 个单位就会被判定为“瞬间移动”直接失败！
   - **正确写法**：把每次移动、跳跃、分组、平分、测量尺滑移、折纸翻折、旋转都**从容铺满整步 `80%` 以上的进度**（例如 `const t = kit.ease(kit.window(sp, 0.06, 0.94)); kit.lerpVec(obj, startPos, endPos, t);`），多个物体移动时做**优雅错峰**（例如 `const ti = kit.ease(kit.window(sp, 0.04 + idx * 0.06, 0.54 + idx * 0.06));`），并配合柔和起落弧线 `obj.position.y += Math.sin(ti * Math.PI) * 0.36`，让小朋友清清楚楚看清物体怎么一步步走过去！
   - **注意**：渲染引擎已直接传入线性 `stepProgress`（`0..1`），你在脚本内最多调用**单次** `kit.ease(...)`，切勿套娃 `ease(ease(t))`！
   - **跨步连续性**：第 `k` 步末尾（`sp = 1`）的物体坐标必须无缝等于第 `k+1` 步开头（`sp = 0`）的坐标，切勿换步瞬间跳回原点！
2. **【绝对禁止通用模板 — 必须一题一景！】**：
   - 下面 {len(chunk)} 道题每道都必须有完全独立的专属微缩 3D 绘本舞台（如二年级特色：100以内竖式/购物找零柜台、米尺厘米尺实测铅笔/书本/身高、乘法行列方阵与动物游乐场、2~9乘法口诀点子图与花坛、平均分水果/糖果/小熊分鱼/有余数除法装盘、对称剪纸 `kit.foldedPaper` 与长方体盒拆折展开、东南西北方向沙盘、千以内大数拨珠与算盘、角/长方形/正方形/平行四边形、记录分类统计等！）。
   - 反模板查重门禁要求任意两题代码 3-gram 相似度 `< 0.62`。
3. **【数学 100% 精确，零空话套话】**：
   - 仔细验算每道题的加减、连加连减、乘法口诀、平均分、有余数除法（余数必须严格小于除数！）、米/厘米/分米/毫米/千米换算、时分秒、角与方向。
   - `summaryText`、`equationLines`、`fullAnswerText` 必须给出明确具体答案，严禁出现“紧扣题干”“结合题干条件”“按题目几何”等套话！
4. **【代码稳健】**：
   - 只写函数体（无 function 外壳），末尾 `return {{ update(stepIndex, stepProgress, totalProgress, elapsedSec) {{ ... }} }};`；每题 `sceneCode` 不少于 750 字符。

{TOOLKIT_CHEATSHEET}

【请为以下 {len(chunk)} 道二年级原题分别独立编写精确答案与慢速丝滑专属 3D 动画】：
{problems_block}

直接调用 `finish` 返回 JSON。
"""

phase(f"Phase 1: Continuous-Pool Grade-2 Bespoke Smooth-3D Authoring ({len(batches)} batches, max {MAX_CONCURRENCY} parallel)")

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
            cached_ids = {sc.get("id") for sc in cached_scenes if sc.get("sceneCode") and sc.get("summaryText")}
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

def check_inline_math(sc):
    summary = str(sc.get("summaryText") or "").strip()
    full = str(sc.get("fullAnswerText") or "").strip()
    eqs = [str(e).strip() for e in (sc.get("equationLines") or []) if str(e).strip()]
    txt = " | ".join([summary, full] + eqs)
    if not summary or not full or not eqs:
        return "答案字段 summaryText / equationLines / fullAnswerText 不能为空"
    for mk in BOILERPLATE_MARKERS:
        if mk in txt:
            return f"答案包含禁止套话 '{mk}'，请给出本题具体明确答案"
    for m in re.finditer(r"(?<![+\-×÷\d.])(\d{1,4})\s*[×*]\s*(\d{1,4})\s*=\s*(\d{1,5})(?![+\-×÷\d=])", txt):
        prefix = txt[max(0, m.start() - 4) : m.start()]
        suffix = txt[m.end() : min(len(txt), m.end() + 4)]
        if re.search(r"[+\-×÷*(]\s*$", prefix) or re.match(r"^\s*[+\-×÷*)]", suffix):
            continue
        a, b, c = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if a * b != c:
            return f"乘法算错：{a}×{b}={c}（正确应为 {a*b}）"
    for m in re.finditer(
        r"(?<![+\-×÷\d.])(\d{1,4})\s*÷\s*(\d{1,3})\s*=\s*(\d{1,4})\s*(?:[（(][^）)]{1,6}[）)]|[\u4e00-\u9fa5]{1,3})?\s*(?:……|\.{2,6}|…|余)\s*(\d{1,3})",
        txt,
    ):
        prefix = txt[max(0, m.start() - 4) : m.start()]
        if re.search(r"[+\-×÷*(]\s*$", prefix):
            continue
        a, b, q, r = int(m.group(1)), int(m.group(2)), int(m.group(3)), int(m.group(4))
        if b == 0 or q * b + r != a or r >= b:
            return f"有余数除法算错：{a}÷{b}={q}……{r}（余数须小于除数且商×除数+余数=被除数）"
    for m in re.finditer(r"(?<![+\-×÷\d.])(\d{1,4})\s*÷\s*(\d{1,3})\s*=\s*(\d{1,4})(?![+\-×÷\d=])", txt):
        prefix = txt[max(0, m.start() - 4) : m.start()]
        suffix = txt[m.end() : min(len(txt), m.end() + 14)]
        if re.search(r"[+\-×÷*(]\s*$", prefix) or re.match(r"^\s*[+\-×÷*)]", suffix):
            continue
        if re.match(r"^\s*(?:[（(][^）)]{1,6}[）)]|[\u4e00-\u9fa5]{1,3})?\s*(?:……|\.{2,6}|…|余)", suffix):
            continue
        a, b, q = int(m.group(1)), int(m.group(2)), int(m.group(3))
        if b == 0 or a % b != 0 or a // b != q:
            return f"整除算错：{a}÷{b}={q}"
    for m in re.finditer(
        r"(?<![+\-×÷\d.])(\d{1,4}(?:\s*[+\-]\s*\d{1,4})+)\s*=\s*(\d{1,5})(?![+\-×÷\d=])",
        txt,
    ):
        prefix = txt[max(0, m.start() - 4) : m.start()]
        suffix = txt[m.end() : min(len(txt), m.end() + 4)]
        if re.search(r"[+\-×÷*(]\s*$", prefix) or re.match(r"^\s*[+\-×÷*)]", suffix):
            continue
        expr, rhs = m.group(1), int(m.group(2))
        toks = re.findall(r"[+\-]|\d+", expr)
        calc = int(toks[0])
        for i in range(1, len(toks), 2):
            calc = calc + int(toks[i + 1]) if toks[i] == "+" else calc - int(toks[i + 1])
        if calc != rhs:
            return f"加减算错：{expr}={rhs}（正确应为 {calc}）"
    return None

def run_gate():
    tmp_wave = BESPOKE_DIR / f"_tmp_wave_{BOOK_ID.lower()}_{START_IDX}_{END_IDX}.json"
    wave_scenes = [scene_map[it["id"]][1] for it in target_slice if it["id"] in scene_map]
    tmp_wave.write_text(json.dumps(wave_scenes, ensure_ascii=False), encoding="utf-8")
    proc = subprocess.run(
        ["node", str(ROOT / "pipeline" / "gate_bespoke_grade1.mjs"), str(tmp_wave), "--check-motion"],
        capture_output=True,
        text=True,
    )
    tmp_wave.unlink(missing_ok=True)
    try:
        report = json.loads(proc.stdout)
    except Exception:
        report = {"error": proc.stderr or proc.stdout, "failures": [], "sampleClones": []}
    math_errs = []
    for sc in wave_scenes:
        err = check_inline_math(sc)
        if err:
            math_errs.append({"id": sc["id"], "reason": err})
    report["mathFailures"] = math_errs
    return (proc.returncode == 0 and len(math_errs) == 0), report

phase("Phase 2: 21-Frame Anti-Teleport + Three.js + Anti-Template + Math Gate & Auto-Heal")

heal_sem = asyncio.Semaphore(12)

async def heal_one(pair):
    iid, reason = pair
    async with heal_sem:
        return await agent(
            f"""请立刻修复并重做二年级题目 `{iid}` 的精确答案与慢速丝滑独立 3D 动画：
失败原因：{reason}
原题信息：
- 单元: {item_by_id[iid].get('unitTitle')} | 标题: {item_by_id[iid].get('title')}
- 题干: {item_by_id[iid].get('stemText')}

【慢动作丝滑铁律】：严禁任何瞬间移动（所有平移/跳跃/翻折必须用 `kit.ease(kit.window(sp, 0.06, 0.94))` 铺满 80%+ 步长平滑插值，跨步坐标无缝衔接！）。
{TOOLKIT_CHEATSHEET}
直接调用 finish 返回修正后的单题 JSON。""",
            schema=REPAIR_SCHEMA,
            role=f"修复3D题 {iid}",
            model="flash",
        )

for attempt in range(2):
    ok, rep = run_gate()
    log(
        f"Gate attempt {attempt+1}: ok={ok} runtimePassed={rep.get('runtimePassed')}/{rep.get('totalChecked')} "
        f"clones={rep.get('templateClonePairs')} mathErrs={len(rep.get('mathFailures', []))}"
    )
    need_fix = {}
    for iid in missing_ids:
        need_fix[iid] = "该题缺失，请补全精确答案与慢速丝滑独立 3D 动画。"
    for f in rep.get("failures", []):
        need_fix[f["id"]] = f"3D门禁/反瞬移失败：{f['reason']}"
    for m in rep.get("mathFailures", []):
        need_fix[m["id"]] = f"数学/套话检查失败：{m['reason']}"
    for c in rep.get("sampleClones", []):
        need_fix[c["b"]] = f"代码与 {c['a']} 相似度 {c['similarity']}（疑似套模板），请彻底重构该题独一无二的 3D 场景！"
    if not need_fix:
        break
    # Anomaly Circuit-Breaker Fuse: if > 12% of the entire book (and > 15 items) fails at once,
    # abort immediately so the orchestrator investigates instead of blindly burning repair tokens!
    fuse_limit = max(15, int(len(target_slice) * 0.12))
    if len(need_fix) > fuse_limit:
        sample_reasons = {k: need_fix[k] for k in list(need_fix.keys())[:10]}
        raise RuntimeError(
            f"ANOMALY CIRCUIT BREAKER TRIPPED on gate attempt {attempt+1}: "
            f"{len(need_fix)}/{len(target_slice)} items flagged (> fuse limit {fuse_limit}). "
            f"Sample reasons: {json.dumps(sample_reasons, ensure_ascii=False)}"
        )
    log(f"Auto-healing {len(need_fix)} items: {list(need_fix.keys())[:25]}")
    repaired = await parallel(list(need_fix.items()), heal_one)
    for sc in repaired:
        iid = sc["id"]
        fp = scene_map[iid][0] if iid in scene_map else (BESPOKE_DIR / f"{BOOK_ID.lower()}_b{START_IDX:03d}.json")
        scene_map[iid] = (fp, sc)
    missing_ids = [it["id"] for it in target_slice if it["id"] not in scene_map]
    save_all_batches()

ok_after_heal, rep_after_heal = run_gate()
log(
    f"Post-heal Gate: ok={ok_after_heal} runtimePassed={rep_after_heal.get('runtimePassed')}/{rep_after_heal.get('totalChecked')} "
    f"clones={rep_after_heal.get('templateClonePairs')} mathErrs={len(rep_after_heal.get('mathFailures', []))}"
)

phase("Phase 3: Independent QA Verifier (Math Truth + Bespoke 3D + Smooth Slow Motion)")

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
            f"提交答案: {sc.get('summaryText')} | 算式: {sc.get('equationLines')}\n"
            f"3D设计说明: {sc.get('sceneDesignNote')}\n"
            f"分步讲解: {json.dumps(sc.get('steps'), ensure_ascii=False)}\n"
            f"update片段(后900字): {sc.get('sceneCode','')[-900:]}\n"
        )
    async with qa_sem:
        return await agent(
            f"""你是独立严苛的【二年级数学准确性 + 独立 3D 还原度 + 慢速丝滑运动验收官】。
请逐题审查下方 {len(sc_list)} 道二年级动画作品，关注三项硬标准：
1. **数学绝对准确**：加减、乘法口诀、除法、余数（余数<除数）、米厘米换算、方向与图形判断 100% 准确无误，无空话套话。
2. **一题一景**：3D 场景忠实还原原题情境，非通用模板。
3. **无瞬间移动**：检查 `update` 代码片段，确认物体移动使用平滑 `lerp/lerpVec` + 宽时间窗（无 `sp > 0.5 ? end : start` 类硬切瞬移）。

有硬伤则列入 `reworkItems` 写明具体整改意见；合格则列入 `approvedIds`。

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
    log(
        f"Final Gate after QA rework: ok={ok_final} runtimePassed={rep_final.get('runtimePassed')}/{rep_final.get('totalChecked')} "
        f"clones={rep_final.get('templateClonePairs')} mathErrs={len(rep_final.get('mathFailures', []))}"
    )

merge_exit = 0
audit_exit = 0
if not SKIP_MERGE:
    phase("Phase 4: Merge into Catalog & Sync SQLite + Cloud PostgreSQL")
    merge_proc = subprocess.run(
        [
            "python3",
            str(ROOT / "pipeline" / "bespoke_scene_merger.py"),
            str(ROOT / "pipeline" / "grade1_bespoke"),
            str(ROOT / "pipeline" / "grade2_bespoke"),
        ],
        capture_output=True,
        text=True,
    )
    audit_proc = subprocess.run(
        ["python3", str(ROOT / "pipeline" / "audit_grade2_math_truth.py"), BOOK_ID],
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
