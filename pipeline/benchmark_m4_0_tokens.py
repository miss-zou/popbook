"""Measure prompt size on the ten existing V3.1 unseen lesson artifacts."""

from __future__ import annotations

import glob
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.av_director_v31.catalog_prompt import (
    catalog_prompt, focused_scene_catalog_prompt, pedagogy_catalog_prompt,
)
from server.av_director_v31.prompts import pedagogy_prompt, scene_prompt


OUTPUT = ROOT / "docs/baseline/M4/m4_0_prompt_benchmark.json"


def measure(value: str) -> dict:
    chars = len(value)
    return {"characters": chars, "approxTokens": (chars + 3) // 4}


def main() -> None:
    rows = []
    for number in range(1, 11):
        paths = glob.glob(str(ROOT / f"public/av_lessons/v31_unseen/u{number:02d}_*.json"))
        if len(paths) != 1:
            raise ValueError(f"expected one real u{number:02d} artifact, got {len(paths)}")
        path = Path(paths[0])
        bundle = json.loads(path.read_text(encoding="utf-8"))["bundle"]
        stem = bundle["problemSpec"]["statementText"]
        solution = bundle["verifiedSolution"]
        script = bundle["avScript"]
        primitive = bundle["sceneArtifact"]["sceneTree"]["primitiveId"]
        plan = {"primitiveId": primitive}
        new_pedagogy = pedagogy_prompt(stem, solution, [])
        new_scene = scene_prompt(stem, solution, plan, script)
        old_pedagogy = new_pedagogy.replace(pedagogy_catalog_prompt(), catalog_prompt(), 1)
        old_scene = new_scene.replace(focused_scene_catalog_prompt(primitive), catalog_prompt(), 1)
        rows.append({"fixture": path.name, "primitiveId": primitive,
                     "old": {"pedagogy": measure(old_pedagogy), "scene": measure(old_scene)},
                     "new": {"pedagogy": measure(new_pedagogy), "scene": measure(new_scene)}})
    totals = {}
    for kind in ("old", "new"):
        totals[kind] = {metric: sum(row[kind][part][metric] for row in rows
                                     for part in ("pedagogy", "scene"))
                        for metric in ("characters", "approxTokens")}
    output = {"method": "Real u01–u10 artifact stems, verified solutions, AV scripts and selected primitives; no exemplars or promoted lessons. Legacy prompt reconstructed by replacing the catalog block in the same wrapper. Approximate tokens = ceil(characters/4) per prompt; not provider usage.",
              "count": len(rows), "rows": rows, "totals": totals,
              "characterSavingsRatio": round(1 - totals["new"]["characters"] / totals["old"]["characters"], 6),
              "approxTokenSavingsRatio": round(1 - totals["new"]["approxTokens"] / totals["old"]["approxTokens"], 6)}
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"count": output["count"], "old": totals["old"],
                      "new": totals["new"], "characterSavingsRatio": output["characterSavingsRatio"],
                      "approxTokenSavingsRatio": output["approxTokenSavingsRatio"]}, ensure_ascii=False))


if __name__ == "__main__":
    main()
