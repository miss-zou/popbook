"""
Targeted Parallel Repair Workflow for specific item IDs flagged by 21-frame Anti-Teleport or real-compiler checks.
"""

import json
import subprocess
from pathlib import Path

ROOT = Path("/Users/josen/.gemini/antigravity/scratch/popbook")
BOOK_ID = str(args.get("book", "2A"))
BESPOKE_DIR = ROOT / "pipeline" / ("grade1_bespoke" if BOOK_ID.startswith("1") else "grade2_bespoke")
ITEMS_TO_FIX = args.get("items", {})  # { id: reason }

catalog = json.loads((ROOT / "public" / "book_catalogs" / f"{BOOK_ID}.json").read_text(encoding="utf-8"))
item_by_id = {it["id"]: it for it in catalog["items"]}

REPAIR_SCHEMA = {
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
}

phase(f"Targeted Smooth-Motion Repair for {len(ITEMS_TO_FIX)} items in {BOOK_ID}")

repaired = await parallel(
    list(ITEMS_TO_FIX.items()),
    lambda pair: agent(
        f"""请修复题目 `{pair[0]}` 的 3D 动画脚本，彻底消除报错与任何瞬间移动！
失败原因：{pair[1]}
原题信息：
- 标题：{item_by_id[pair[0]].get('title')}
- 题干：{item_by_id[pair[0]].get('stemText')}
- 当前已核验答案：{item_by_id[pair[0]].get('summaryText')} | 算式：{item_by_id[pair[0]].get('equationLines')} | 详解：{item_by_id[pair[0]].get('fullAnswerText')}

【慢动作丝滑移动绝对铁律】：
1. 任何可见物体在单步内移动的距离必须分散在 `>= 75%` 步长内（例如 `const t = kit.ease(kit.window(sp, 0.08, 0.92)); kit.lerpVec(obj, startPos, endPos, t);`），**绝对禁止**把移动挤在 0.1~0.2 极窄窗口内，更禁止 `if (sp > 0.15) pos = ...` 或跨步直接跳回/瞬移！
2. 如果某个物体只在某步中出现，请在它可见前就固定在其起始位置，再通过缩放/透明度淡入，绝不要在可见状态下突然跨越 1.4 单位以上！
3. 保持该题独一无二的绘本 3D 场景设计（绝不套通用模板），`return {{ update(stepIndex, stepProgress, totalProgress, elapsedSec) {{ ... }} }};`，只使用 `THREE, root, kit` 标准方法（两点连杆用 `kit.segment3D`，禁止 `window.`/`document.`）。
直接调用 finish 返回单题 JSON。""",
        schema=REPAIR_SCHEMA,
        role=f"丝滑修复 {pair[0]}",
        model="flash",
    ),
)

# Patch directly into matching bespoke batch JSONs (or dedicated repair file loaded last)
out_file = BESPOKE_DIR / f"{BOOK_ID.lower()}_z_repairs.json"
existing = []
if out_file.exists():
    try:
        existing = json.loads(out_file.read_text(encoding="utf-8")).get("scenes", [])
    except Exception:
        existing = []
by_id = {sc["id"]: sc for sc in existing}
for sc in repaired:
    by_id[sc["id"]] = sc
out_file.write_text(json.dumps({"bookId": BOOK_ID, "scenes": list(by_id.values())}, ensure_ascii=False, indent=2), encoding="utf-8")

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
gate_proc = subprocess.run(
    ["node", str(ROOT / "pipeline" / "gate_bespoke_grade1.mjs"), str(ROOT / "public" / "book_catalogs" / f"{BOOK_ID}.json"), "--check-motion"],
    capture_output=True,
    text=True,
)
log("Merge:", merge_proc.stdout.strip())
log("21-Frame Gate:", gate_proc.stdout.strip())
{"repaired": [sc["id"] for sc in repaired], "gateExit": gate_proc.returncode}
