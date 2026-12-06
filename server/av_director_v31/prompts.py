from __future__ import annotations

import json
from .catalog_prompt import focused_scene_catalog_prompt, pedagogy_catalog_prompt

PROMPT_VERSION = "director-v31-wave4-2"


def _promoted_note(promoted_lessons: list | None) -> str:
    if not promoted_lessons:
        return ""
    return "\n已验证教学原则：" + json.dumps([
        {"domain": x.get("domain", "通用"), "strategy": x.get("fix_strategy", "")}
        for x in promoted_lessons
    ], ensure_ascii=False)


def _strategy_note(strategy_directive: str = "") -> str:
    cleaned = strategy_directive.strip() if isinstance(strategy_directive, str) else ""
    if not cleaned:
        return ""
    return "\n本次教学创作探索方向（保持权威解不变）：" + cleaned


def pedagogy_prompt(stem: str, solution: dict, exemplars: list,
                    promoted_lessons: list | None = None, *, strategy_directive: str = "") -> str:
    return ("只输出 JSON 教学规划。先诊断认知难点，规划 3–4 幕：审题建模、视觉操作发现关系、"
            "列式推导、互动检验与逆向验算。输出 cognitiveDifficulty、acts、stateContracts"
            "（每幕含 stateId、invariant、entryState 对象如 {\"stage\": \"...\"}、exitState 对象如 {\"stage\": \"...\"}、transitionMode）、"
            "primitiveId、subMode、interactionGates。"
            "互动卡有 gateId、cueId、prompt、2–3 options、correctOptionIndex、gentleHint。"
            "cueId 必须出现在随后 AVScript 的某段口语 cue 标签中。不得改动已验证解答。\n"
            + pedagogy_catalog_prompt() + "\n题干：" + stem + "\n权威解："
            + json.dumps(solution, ensure_ascii=False) + "\n可参考讲法结构："
            + json.dumps(exemplars, ensure_ascii=False) + _promoted_note(promoted_lessons)
            + _strategy_note(strategy_directive))


def script_prompt(stem: str, solution: dict, plan: dict, *, strategy_directive: str = "") -> str:
    return ("只输出 JSON AVScript，字段 learningObjectives、stateContracts、segments。"
            "learningObjectives 为非空字符串列表，如 [\"目标1\"]。"
            "每段 segmentId、markedSpokenText、displaySubtitles、spans、interactions、expectedRelations；"
            "spans 格式为 [{\"cueId\": \"c1\", \"intent\": \"视觉动作意图\"}]，"
            "interactions 格式为 [{\"gateId\": \"g1\", \"intent\": \"互动提问意图\"}]（无互动则为 []）。"
            "口语稿用 <cue id=\"c1\">动作词</cue>，字幕可保留算式；每个核心推导都有视觉动作，"
            "且每隔 5–8 秒至少有一个 <cue id=\"cN\">动作词</cue>（相邻 cue 间隔及结尾段尾留白均不超过 9 秒）。"
            "首句只讲已知，不剧透结论。全部 segment 的口播可见汉字合计控制在 100–380 字；"
            "讲清各步推导与逆向验算，不得靠标点凑数。\n题干：" + stem + "\n解答："
            + json.dumps(solution, ensure_ascii=False) + "\n规划："
            + json.dumps(plan, ensure_ascii=False) + _strategy_note(strategy_directive))


def scene_prompt(stem: str, solution: dict, plan: dict, script: dict,
                 promoted_lessons: list | None = None, *, strategy_directive: str = "") -> str:
    primary = plan.get("primitiveId") if isinstance(plan, dict) else None
    return ("只输出 JSON SceneArtifact，遵循下列真实渲染契约；不得生成示例题数值或虚构节点属性。\n"
            "sceneTree.primitiveConfig 必须选用对应图元 Config 的完整字段；数学量逐一绑定 verifiedSolution.entities。"
            "选择能直接展示该题关键关系的通用图元，不按题名选模板。"
            "包含排除/排队重叠优先 relation_graph_venn（venn_overlap）或 object_cluster（queue_group）；"
            "队列分段人数之和必须等于已验证总人数；polygon_merge 外围边数乘单位边长必须等于已验证周长。"
            "sceneTree.formulas 至少 2–3 行递进推导，包含关键推导式和最终等式，用真实 cueId 解锁。"
            "植树两端/间隔才用 interval_boundary_ruler；多步倒推/逆向还原优先 number_bond_tree（nodes 链）或 segment_bar（多段条形）。"
            + focused_scene_catalog_prompt(primary) + "\n题干：" + stem + "\n解答："
            + json.dumps(solution, ensure_ascii=False) + "\n规划："
            + json.dumps(plan, ensure_ascii=False) + "\n剧本："
            + json.dumps(script, ensure_ascii=False) + _promoted_note(promoted_lessons)
            + _strategy_note(strategy_directive))
