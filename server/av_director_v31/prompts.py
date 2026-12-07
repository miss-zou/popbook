from __future__ import annotations

from fractions import Fraction
import json
import re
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
    return ("只输出 JSON 教学规划。像自然生动的小学名师一对一讲课，善用‘你看黑板上’‘咱们一起数一数’等引导词。"
            "严格规划四幕苏格拉底顺序：第 1 幕审题摆条件，零剧透最终答案；第 2 幕动态操作发现规律，"
            "揭晓最终得数前以问号结尾提出关键思考问句，绑定 interactionGates[0].cueId 并停下等孩子选；"
            "第 3 幕顺承互动逐步列式揭晓答案；第 4 幕逆向代入验算与口诀总结。"
            "严禁干瘪念题，严禁同一口气里自问自答。输出 cognitiveDifficulty、acts、stateContracts"
            "（每幕含 stateId、invariant、entryState 对象如 {\"stage\": \"...\"}、exitState 对象如 {\"stage\": \"...\"}、transitionMode）、"
            "primitiveId、subMode、interactionGates。"
            "互动卡有 gateId、cueId、prompt、2–3 options、correctOptionIndex、gentleHint。"
            "cueId 必须出现在随后 AVScript 的某段口语 cue 标签中。不得改动已验证解答。\n"
            + pedagogy_catalog_prompt() + "\n题干：" + stem + "\n权威解："
            + json.dumps(solution, ensure_ascii=False) + "\n可参考讲法结构："
            + json.dumps(exemplars, ensure_ascii=False) + _promoted_note(promoted_lessons)
            + _strategy_note(strategy_directive))


def script_prompt(stem: str, solution: dict, plan: dict, *, strategy_directive: str = "") -> str:
    return ("只输出 JSON AVScript，顶层字段为 segments、learningObjectives、stateContracts"
            "（其中 segments 必须为包含 3–4 段对象的非空数组，严禁输出空数组 segments: []！）。"
            "learningObjectives 为非空字符串列表，如 [\"目标1\"]。"
            "每段 segmentId、markedSpokenText、displaySubtitles、spans、interactions、expectedRelations；"
            "spans 格式为 [{\"cueId\": \"c1\", \"intent\": \"视觉动作意图\"}]，"
            "interactions 格式为 [{\"gateId\": \"g1\", \"intent\": \"互动提问意图\"}]（无互动则为 []）。"
            "口语稿用 <cue id=\"c1\">动作词</cue>，字幕可保留算式；每个核心推导都有视觉动作，"
            "且每隔 5–8 秒至少有一个 <cue id=\"cN\">动作词</cue>（相邻 cue 间隔及结尾段尾留白均不超过 9 秒）。"
            "四幕严格按审题摆条件、动态操作加关键问句并等待互动、顺承互动列式揭晓、逆向验算和口诀总结。"
            "<cue>标签内必须是自然口语词，严禁写‘思考提问’‘观察’‘推导’‘检验’等舞台指令词；"
            "第二幕互动<cue>必须包住句末提问分句直至问号前，绑定 interactionGates[0].cueId，不能自己回答。"
            "自然生动地一对一讲，善用‘你看黑板上’‘咱们一起数一数’，严禁干瘪念题或同一口气自问自答，"
            "不要写‘剩下几块？对，是四块’或‘为什么减1呢？回答正确！’。"
            "算式尽量拆成两步短算式，如 5 + 3 = 8、12 - 8 = 4；三项综合算式必须写全括号，"
            "如 12 - (5 + 3) = 4、300 ÷ (60 + 40) = 3。"
            "首句只讲已知，不剧透结论。全部 segment 的口播可见汉字合计控制在 100–380 字；"
            "讲清各步推导与逆向验算，不得靠标点凑数。\n题干：" + stem + "\n解答："
            + json.dumps(solution, ensure_ascii=False) + "\n规划："
            + json.dumps(plan, ensure_ascii=False) + _strategy_note(strategy_directive))


def _format_final_answer_hint(value: object) -> str:
    text = str(value).strip() if value is not None else ""
    if not text:
        return ""
    compact = re.sub(r"\s*/\s*", "/", text)
    if re.fullmatch(r"-?\d+/[1-9]\d*", compact):
        try:
            frac = Fraction(compact)
            if frac.denominator > 1:
                d = frac.denominator
                c2 = c5 = 0
                while d % 2 == 0:
                    d //= 2
                    c2 += 1
                while d % 5 == 0:
                    d //= 5
                    c5 += 1
                if d == 1:
                    scale = max(c2, c5)
                    sign = "-" if frac < 0 else ""
                    scaled = abs(frac.numerator) * (10 ** scale) // frac.denominator
                    whole, rem = divmod(scaled, 10 ** scale)
                    frac_part = str(rem).zfill(scale).rstrip("0")
                    dec = f"{sign}{whole}.{frac_part}" if frac_part else f"{sign}{whole}"
                    return f"{text}（即小数 {dec}）"
        except (ValueError, ZeroDivisionError):
            pass
    return text


def scene_prompt(stem: str, solution: dict, plan: dict, script: dict,
                 promoted_lessons: list | None = None, *, strategy_directive: str = "") -> str:
    primary = plan.get("primitiveId") if isinstance(plan, dict) else None
    entity_keys = sorted(str(k) for k in (solution.get("entities") or {}).keys()) if isinstance(solution, dict) else []
    cue_ids: list[str] = []
    if isinstance(script, dict):
        for seg in script.get("segments") or []:
            if isinstance(seg, dict):
                cue_ids.extend(re.findall(r'<cue\s+id="([^"]+)">', str(seg.get("markedSpokenText") or "")))
    final_hint = _format_final_answer_hint(
        (solution.get("finalAnswer") or {}).get("value", "") if isinstance(solution, dict) else ""
    )
    return ("只输出单个 JSON SceneArtifact 对象，顶层必须包含 sceneId、tier(\"tier1_ir\")、dataBindings、sceneTree。"
            "sceneTree 内必须包含 primitiveId、subMode、knownPills、primitiveConfig、formulas、interactionGates，"
            "绝不能把 primitiveId/primitiveConfig/formulas 放在顶层漏写 sceneTree；不得生成示例题数值或虚构节点属性。\n"
            "可用权威实体键（所有 $sol.entities.<key> 只能从下列键中选取）：" + json.dumps(entity_keys, ensure_ascii=False) + "\n"
            "可用口语锚点 cueId（所有 cueId 只能从下列 ID 中选取）：" + json.dumps(cue_ids, ensure_ascii=False) + "\n"
            "sceneTree.primitiveConfig 必须选用对应图元 Config 的完整字段；数学量逐一绑定 verifiedSolution.entities。"
            "选择能直接展示该题关键关系的通用图元，不按题名选模板。"
            "包含排除/排队重叠优先 relation_graph_venn（venn_overlap）或 object_cluster（queue_group）；"
            "队列分段人数之和必须等于已验证总人数；polygon_merge 外围边数乘单位边长必须等于已验证周长。"
            "sceneTree.formulas 必须有 2–4 行递进推导，第 2 行起至少有一行包含 ' = ' 且等号右侧明确写出最终答案 "
            + final_hint
            + "（分数题优先直接引用对应分数实体键），每行用真实 cueId 解锁。"
            "植树两端/间隔才用 interval_boundary_ruler；多步倒推/逆向还原优先 number_bond_tree（nodes 链）或 segment_bar（多段条形）。"
            + focused_scene_catalog_prompt(primary) + "\n题干：" + stem + "\n解答："
            + json.dumps(solution, ensure_ascii=False) + "\n规划："
            + json.dumps(plan, ensure_ascii=False) + "\n剧本："
            + json.dumps(script, ensure_ascii=False) + _promoted_note(promoted_lessons)
            + _strategy_note(strategy_directive))
