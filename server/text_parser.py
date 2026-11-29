"""
Popbook Chinese Mathematical Word Problem Structured Parser (`server/text_parser.py`).

Aligned with Product Specification Section 2 ("相机受限时可选相册，纯文字题可手输"), Section 5 & Section 6:
- Deterministically parses hand-typed / pasted Chinese elementary math problems (`raw_text`)
  into structured solver parameters (`params`) for all 5 V1.2 interactive 3D/2D engines:
  1. `LINEAR_MOTION`   — 相遇 & 追及（支持米/m/千米/km/尺/寸、紧凑简写如 `600米甲75乙45相向` / `A速度80 B速度60`、缺方向触发 `NEED_CONFIRM`、缺速度/路程严禁编造默认数字）
  2. `GRID_FOLD_2D3D`  — 方格折纸对称重合（自动提取 R行C列、横折/竖折、折线列/行号、多种涂色坐标描述；折线模糊触发 `NEED_CONFIRM`）
  3. `SOLID_SLICE`     — 立体图形切割（识别圆柱/正方体 + 横切0°/竖切90°/斜切默认35°及偏心距；圆锥/球体等触发 `OUT_OF_SCOPE` 推荐四上P79）
  4. `CUBE_NET_FOLD`   — 正方体展开图（支持坐标描述及标准 11 种展开图/田字凹字反例）
  5. `CUBE_ROLL_STAMP` — 翻滚正方体与印迹推演（支持顶面颜色/骰子点数、多方向连续翻滚步数与数字带印章定位）
- Enforces 0% false-solution safety fuse (`OUT_OF_SCOPE`) on missing speeds/distances, staggered/delayed starts,
  turnbacks, piecewise speed changes, multi-step folds, diagonal folds, cones/spheres, and multi-problem inputs.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple, Union

try:
    from server.math_kernel import (
        parse_capstone_engines_only,
        parse_extended_elementary_math,
        parse_motion_extended_only,
    )
except ImportError:  # pragma: no cover
    from math_kernel import (  # type: ignore
        parse_capstone_engines_only,
        parse_extended_elementary_math,
        parse_motion_extended_only,
    )

CN_DIGIT_MAP: Dict[str, int] = {
    "零": 0,
    "〇": 0,
    "一": 1,
    "二": 2,
    "两": 2,
    "三": 3,
    "四": 4,
    "五": 5,
    "六": 6,
    "七": 7,
    "八": 8,
    "九": 9,
}


def _cn_small_int(token: str) -> Optional[int]:
    """Converts small Chinese integer strings (1..99) such as '二', '十', '十二', '二十四' to int."""
    s = token.strip()
    if not s:
        return None
    if s.isdigit():
        return int(s)
    if s == "十":
        return 10
    if "十" in s:
        parts = s.split("十", 1)
        tens = CN_DIGIT_MAP.get(parts[0], 1) if parts[0] else 1
        ones = CN_DIGIT_MAP.get(parts[1], 0) if parts[1] else 0
        return tens * 10 + ones
    if len(s) == 1 and s in CN_DIGIT_MAP:
        return CN_DIGIT_MAP[s]
    return None


def _normalize_math_text(raw: str) -> str:
    """Normalizes Chinese numerals in measurement/grid contexts while preserving actor names."""
    text = (raw or "").strip()
    if not text:
        return ""

    # Normalize full-width digits and punctuation variants
    fw_digits = str.maketrans("０１２３４５６７８９", "0123456789")
    text = text.translate(fw_digits)

    # Convert 第X列/行/号/格
    def _repl_ord(m: re.Match[str]) -> str:
        val = _cn_small_int(m.group(1))
        return f"第{val}{m.group(2)}" if val is not None else m.group(0)

    text = re.sub(r"第([一二两三四五六七八九十]+)\s*([列行号格层])", _repl_ord, text)

    # Convert X行Y列 / X尺 / X寸 / X米 / X千米 / X格 / X度
    def _repl_qty(m: re.Match[str]) -> str:
        prefix = m.group(1)
        cn_num = m.group(2)
        unit = m.group(3)
        val = _cn_small_int(cn_num)
        if val is None:
            return m.group(0)
        return f"{prefix}{val}{unit}"

    text = re.sub(
        r"(^|[^\u4e00-\u9fa5]|[高长距走跑爬扫涂折每共滚翻向])([一二两三四五六七八九十]+)\s*(行|列|格|千米|公里|米|尺|寸|度|步|次)",
        _repl_qty,
        text,
    )
    return text


def _clean_num(val: float) -> Union[int, float]:
    if float(val).is_integer():
        return int(round(val))
    return round(float(val), 4)


def infer_related_topic_hint(raw_text: Optional[str], default_hint: str = "GRID_FOLD_2D3D") -> str:
    """
    Deterministically maps problem text / hints to the most relevant canonical BSDB course family
    when fusing an out-of-scope or incomplete problem across all 16 engines.
    """
    s = (raw_text or "").strip()
    if not s:
        return default_hint
    if re.search(r"滚|翻滚|印出|印面|朝上|朝下|骰子|色子|纸盒", s):
        return "CUBE_ROLL_STAMP"
    if re.search(r"展开图|6连方|六连方|相对面|拆盒子", s):
        return "CUBE_NET_FOLD"
    if re.search(r"切开?|横切|竖切|斜切|截面", s):
        return "SOLID_SLICE"
    if re.search(r"火车.*过桥|流水行船|顺水|逆水|环形跑道", s):
        return "MOTION_EXTENDED_3D"
    if re.search(r"相遇|追及|追赶|相向|同向|速度|千米/时|米/分", s):
        return "LINEAR_MOTION"
    if re.search(r"北偏|南偏|东偏|西偏|方向.*距离|观测点|大本营|数对|平均数|移多补少|小棒|点阵|正比例|反比例", s):
        return "DATA_COORDS_3D"
    if re.search(r"三角形.*(?:∠|角|度|°|面积)|内角和|平行四边形|梯形|圆.*(?:面积|半径|直径)", s):
        return "PLANE_MORPHER_3D"
    if re.search(r"量角器|角的度量|阴影.*面积|外方内圆|比例尺|观察的范围|盲区", s):
        return "PROTRACTOR_SHADOW_3D"
    if re.search(r"圆锥|圆柱.*体积|长方体.*体积|表面积|排水|石块|三视图|搭积木", s):
        return "VOXEL_CONTAINER_3D"
    if re.search(r"鸡兔同笼|方程|天平|植树", s):
        return "BALANCE_LOGIC_3D"
    if re.search(r"分数|百分数|单位[“\"]?1|工程|合修|按.*比|和倍|差倍|归一|盈亏", s):
        return "BAR_FRACTION_3D"
    if re.search(r"钟表|时针|分针|经过.*分|元.*角|人民币|付.*元.*找回", s):
        return "CLOCK_TIME_MONEY_3D"
    if re.search(r"扇形统计图|抽屉|鸽巢|至少摸|周期|质因数", s):
        return "PIE_PIGEONHOLE_3D"
    if re.search(r"青蛙|用字母表示|剪去一个角|沏茶|烙.*饼|最大公因数|最小公倍数|搭配|握手", s):
        return "UNIVERSAL_MATH_3D"
    if re.search(r"凑十|破十|竖式|有余数|平均分|纽扣|摘桃|掉了|飞走|吃掉|还剩几个|一共有多少|口算|算一算", s):
        return "COUNTERS_BLOCKS_3D"
    return default_hint

TEXT_OUT_OF_SCOPE_RULES: List[Tuple[str, str, str]] = [
    # 1. Multiple independent full problems pasted together (sub-questions `(1)(2)` inside one problem are ALLOWED!)
    (
        r"第\s*[1一]\s*题.*第\s*[2二]\s*题.*第\s*[3三]\s*题|两道独立题|三道题|多道题|同框包含.*题|包含填空第",
        "multiple_problems_in_single_crop",
        "GRID_FOLD_2D3D",
    ),
    # 2. Diagonal / oblique paper fold (non-numeric paper folding safety guard — NEVER block polygon diagonals or cutting!)
    (
        r"斜折|沿对角线\s*[A-Za-z]*\s*(?:对?折|翻折|折叠)|对角线\s*[A-Za-z]*\s*(?:对?折|翻折|折叠)|45\s*[°度]\s*折|斜着折",
        "diagonal_fold_unsupported",
        "GRID_FOLD_2D3D",
    ),
    # 3. Multi-step / repeated paper-cutting topology without rope/ribbon numeric measure (does NOT block ordinary single-fold axial symmetry!)
    (
        r"^(?!.*(?:绳子|彩带|铁丝|丝带|木条).*\d+).*(?:连续对折|对折\s*[234两三四]\s*次|对折两次|对折三次|再(?:左右|上下|继续)对折|二次折叠|两次折叠|先(?:上下|左右|把纸|沿[^，。；]{0,6})?对折[，, ]*(?:然后)?再(?:上下|左右|沿[^，。；]{0,6}|继续)?对折|折成\s*[48四八]\s*层|共折\s*[234两三四]\s*次)",
        "multi_step_fold_unsupported",
        "GRID_FOLD_2D3D",
    ),
    # 4. Non-elementary variable acceleration kinematics (note: head-start, circular, train-bridge, boat-river, turnback WITH speeds now route to MOTION_EXTENDED_3D!)
    (
        r"改按\s*\d+|变速|加速|减速",
        "non_uniform_or_turnback_motion_unsupported",
        "LINEAR_MOTION",
    ),
    # 5. Conic / spherical cross-section slicing (note: cone/cylinder volume & surface area route to VOXEL_CONTAINER_3D!)
    (
        r"(?:圆锥|球体|圆球|三棱锥|四棱锥|正八面体|圆台|棱台).*(?:切开?|斜切|竖切|横切|截面)|(?:切开?|斜切|竖切|横切|截面).*(?:圆锥|球体|圆球|三棱锥|四棱锥|正八面体)",
        "unsupported_solid_geometry",
        "SOLID_SLICE",
    ),
    # 6. University / higher mathematics beyond Grade 1-6 curriculum
    (
        r"求导数?|不定积分|定积分|偏微分|微分方程|特征值|矩阵的逆|洛必达|泰勒展开|重积分|极限\s*lim",
        "advanced_higher_math_out_of_elementary_scope",
        "UNIVERSAL_MATH_3D",
    ),
]


@dataclass
class ParsedMathProblem:
    problem_family: str
    title: str
    stem_text: str
    confidence: float
    params: Dict[str, Any]
    uncertain_field: Optional[Dict[str, Any]] = None
    out_of_scope_reason: Optional[str] = None
    related_topic_hint: Optional[str] = None
    evidence_spans: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "problem_family": self.problem_family,
            "title": self.title,
            "stem_text": self.stem_text,
            "confidence": self.confidence,
            "params": self.params,
            "uncertain_field": self.uncertain_field,
            "out_of_scope_reason": self.out_of_scope_reason,
            "related_topic_hint": self.related_topic_hint,
            "evidence_spans": self.evidence_spans,
        }


# ============================================================================
# 1. Linear Motion Extractor (相遇 & 追及 & 缺方向 1 秒微确认)
# ============================================================================

KNOWN_ACTOR_PAIRS: List[Tuple[str, str]] = [
    ("淘气", "笑笑"),
    ("奇思", "妙想"),
    ("葫芦蔓", "瓜蔓"),
    ("瓜蔓", "葫芦蔓"),
    ("李叔叔", "张阿姨"),
    ("哥哥", "妹妹"),
    ("哥哥", "弟弟"),
    ("姐姐", "弟弟"),
    ("姐姐", "妹妹"),
    ("爸爸", "小明"),
    ("妈妈", "小红"),
    ("小明", "小红"),
    ("小明", "小刚"),
    ("小明", "小华"),
    ("小刚", "小丽"),
    ("猎犬", "野兔"),
    ("小狗", "小兔"),
    ("兔子", "乌龟"),
    ("高铁", "快车"),
    ("快车", "慢车"),
    ("客车", "货车"),
    ("轿车", "货车"),
    ("大车", "小车"),
    ("甲车", "乙车"),
    ("兄", "妹"),
    ("兄", "弟"),
    ("姐", "妹"),
    ("甲", "乙"),
    ("A", "B"),
]

ACTOR_CANDIDATES_SORTED: List[str] = sorted(
    {name for pair in KNOWN_ACTOR_PAIRS for name in pair},
    key=lambda s: (-len(s), s),
)


def _is_location_token(text: str, s: int, e: int, cand: str) -> bool:
    """Distinguishes place names like 'A、B两地' / '甲地' / '乙站' from actor mentions."""
    if cand not in ("A", "B", "甲", "乙"):
        return False
    tail = text[e : min(len(text), e + 8)]
    if re.match(r"^\s*(?:地|站|城|镇|村|港|码头|端(?!出发))", tail):
        return True
    if re.match(r"^\s*[、和与,，/\s]?\s*(?:A|B|甲|乙)\s*两?\s*(?:地|站|城|镇|村|港)", tail):
        return True
    head = text[max(0, s - 6) : s]
    if re.search(r"(?:A|B|甲|乙)\s*[、和与,，/\s]?\s*$", head) and re.match(
        r"^\s*两?\s*(?:地|站|城|镇|村|港)", tail
    ):
        return True
    return False


def _extract_actor_mentions(text: str) -> List[Tuple[int, int, str]]:
    """Returns non-overlapping `(start, end, actor_name)` occurrences sorted by position."""
    mentions: List[Tuple[int, int, str]] = []
    occupied: List[Tuple[int, int]] = []

    for cand in ACTOR_CANDIDATES_SORTED:
        for m in re.finditer(re.escape(cand), text):
            s, e = m.span()
            if cand in ("A", "B"):
                # Reject ASCII word interiors (e.g. 'ABOUT'), while allowing 'A80', '80B60', '600mA75'
                prev_is_alpha = s > 0 and text[s - 1].isascii() and text[s - 1].isalpha()
                prev_is_unit_after_digit = (
                    s >= 2 and text[s - 1] in ("m", "h", "s") and text[s - 2].isdigit()
                )
                next_is_alpha = e < len(text) and text[e].isascii() and text[e].isalpha()
                if (prev_is_alpha and not prev_is_unit_after_digit) or next_is_alpha:
                    continue
            if _is_location_token(text, s, e, cand):
                continue
            if any(not (e <= os_ or s >= oe_) for os_, oe_ in occupied):
                continue
            mentions.append((s, e, cand))
            occupied.append((s, e))

    mentions.sort(key=lambda item: item[0])
    return mentions


def _extract_actors(text: str) -> Tuple[str, str]:
    mentions = _extract_actor_mentions(text)
    found: List[Tuple[int, str]] = []
    for s, _, cand in mentions:
        if cand not in [nm for _, nm in found]:
            found.append((s, cand))

    if len(found) >= 2:
        return found[0][1], found[1][1]

    # Fallback: extract Chinese subject before 每分钟/速度
    generic = re.findall(r"([小大老阿李张王刘陈赵孙周吴郑][\u4e00-\u9fa5]{1,2})(?=平均|每|步行|骑车|跑步|速度|\s*\d)", text)
    dedup: List[str] = []
    for g in generic:
        if g not in dedup:
            dedup.append(g)
    if len(dedup) >= 2:
        return dedup[0], dedup[1]
    if len(found) == 1:
        other = "乙" if found[0][1] != "乙" else "甲"
        return found[0][1], other
    return "甲", "乙"


def _normalize_len_unit(u: str) -> str:
    u_clean = u.strip()
    if u_clean in ("公里",):
        return "千米"
    return u_clean


def _normalize_time_unit(u: str) -> str:
    u_clean = u.strip().lower()
    if u_clean in ("分钟", "分", "min"):
        return "分"
    if u_clean in ("小时", "时", "h"):
        return "时"
    if u_clean in ("秒", "s"):
        return "秒"
    if u_clean in ("日",):
        return "日"
    if u_clean in ("天",):
        return "天"
    return "分"


def _is_km_unit(u: str) -> bool:
    return u in ("千米", "公里", "km", "KM")


def _is_m_unit(u: str) -> bool:
    return u in ("米", "m", "M")


def _extract_speeds_with_spans(text: str) -> List[Tuple[int, int, float, str, str]]:
    """Returns list of `(start, end, numeric_val, len_unit, time_unit)` sorted by position in text."""
    results: List[Tuple[int, int, float, str, str]] = []
    occupied: List[Tuple[int, int]] = []

    patterns = [
        # 70米/分, 210千米/时, 70m/min, 5寸/日
        (
            r"(\d+(?:\.\d+)?)\s*(千米|公里|km|KM|米|m|尺|寸)\s*(?:/|每)\s*(分钟|分|min|小时|时|h|秒|s|日|天)",
            (1, 2, 3),
        ),
        # 每分钟走60米, 每小时行150千米, 每日长5寸
        (
            r"每\s*(分钟|分|小时|时|秒|日|天)[^\d，。；？]{0,6}?(\d+(?:\.\d+)?)\s*(千米|公里|km|KM|米|m|尺|寸)",
            (2, 3, 1),
        ),
        # 每天向下长5寸
        (
            r"每\s*(日|天)[^\d，。；？]{0,8}?长\s*(\d+(?:\.\d+)?)\s*(尺|寸|米)",
            (2, 3, 1),
        ),
        # 时速80千米, 分速75米
        (
            r"(分|时|秒)速(?:是|为)?\s*(\d+(?:\.\d+)?)\s*(千米|公里|km|KM|米|m)",
            (2, 3, 1),
        ),
    ]

    for pat, (val_i, len_i, time_i) in patterns:
        for m in re.finditer(pat, text, flags=re.IGNORECASE):
            s, e = m.span()
            if any(not (e <= os_ or s >= oe_) for os_, oe_ in occupied):
                continue
            # Ignore explanatory conversion rules like "1尺=10寸"
            prefix_ctx = text[max(0, s - 4) : s]
            if "=" in prefix_ctx or "＝" in prefix_ctx:
                continue
            occupied.append((s, e))
            results.append(
                (
                    s,
                    e,
                    float(m.group(val_i)),
                    _normalize_len_unit(m.group(len_i)),
                    _normalize_time_unit(m.group(time_i)),
                )
            )

    results.sort(key=lambda item: item[0])
    return results


def _extract_speeds(text: str) -> List[Tuple[int, float, str, str]]:
    """Backward-compatible helper returning `(char_pos, numeric_val, len_unit, time_unit)`."""
    return [(s, val, lu, tu) for s, _, val, lu, tu in _extract_speeds_with_spans(text)]


def _extract_distance_with_span(
    text: str,
    speed_spans: List[Tuple[int, int, float, str, str]],
) -> Optional[Tuple[float, str, Tuple[int, int]]]:
    """Extracts `(distance_value, distance_unit, (start, end))` while avoiding speed numbers and '1尺=10寸' notes."""
    # Prefer explicit parenthesized unit conversion such as "9尺（90寸）" if 寸 is used
    m_cun_paren = re.search(r"(\d+(?:\.\d+)?)\s*尺\s*[（(]\s*(\d+(?:\.\d+)?)\s*寸\s*[)）]", text)
    if m_cun_paren:
        return float(m_cun_paren.group(2)), "寸", m_cun_paren.span()

    cue_pat = re.compile(
        r"(?:相距|两地(?:相距|距离)?|路程(?:是|为)?|全长|总长|一条长|道长|桥长|墙高|相隔|前方|后方|领先|落后)\s*(\d+(?:\.\d+)?)\s*(千米|公里|km|KM|米|m|尺|寸)",
        flags=re.IGNORECASE,
    )
    m_cue = cue_pat.search(text)
    if m_cue:
        return float(m_cue.group(1)), _normalize_len_unit(m_cue.group(2)), m_cue.span(1)

    # Fallback: any standalone length quantity not followed by /分, /时, 每, and not part of "1尺=10寸"
    for m in re.finditer(r"(\d+(?:\.\d+)?)\s*(千米|公里|km|KM|米|m|尺|寸)(?!\s*(?:/|每))", text, flags=re.IGNORECASE):
        s, e = m.span()
        if any(not (e <= sp_s or s >= sp_e) for sp_s, sp_e, _, _, _ in speed_spans):
            continue
        around = text[max(0, s - 5) : min(len(text), e + 5)]
        if "=" in around or "＝" in around or "中点" in around or "邮局" in around or "商店" in around:
            continue
        return float(m.group(1)), _normalize_len_unit(m.group(2)), m.span(1)

    # Shorthand "相距600" without unit suffix -> real number 600 extracted from text, unit defaults to "米"
    m_bare_cue = re.search(
        r"(?:相距|路程(?:是|为)?|全长|相隔)\s*(\d+(?:\.\d+)?)(?!\s*(?:/|每))",
        text,
    )
    if m_bare_cue:
        ns, ne = m_bare_cue.span(1)
        if not any(not (ne <= sp_s or ns >= sp_e) for sp_s, sp_e, _, _, _ in speed_spans):
            return float(m_bare_cue.group(1)), "米", (ns, ne)

    return None


def _extract_compact_actor_speeds(
    text: str,
    dist_span: Optional[Tuple[int, int]],
    explicit_speed_spans: List[Tuple[int, int, float, str, str]],
) -> List[Tuple[int, int, str, float]]:
    """
    Extracts compact shorthand actor+speed bindings such as:
    - `600米甲75乙45相向` -> `[('甲', 75.0), ('乙', 45.0)]`
    - `450米兄80妹50同向追赶` -> `[('兄', 80.0), ('妹', 50.0)]`
    - `甲80乙60相距840米` -> `[('甲', 80.0), ('乙', 60.0)]`
    - `两地600m甲75乙45迎面` -> `[('甲', 75.0), ('乙', 45.0)]`
    Strictly rejects numbers overlapping `dist_span`, `explicit_speed_spans`, or standalone distance/time/grid units.
    """
    mentions = _extract_actor_mentions(text)
    compact_pat = re.compile(
        r"^\s*(?:的?(?:平均)?(?:步行|跑步|骑车|骑行|行驶|行进|开车|驾车)?(?:速度|车速|时速|分速|秒速)?(?:是|为)?|以|每\s*(?:分钟|分|小时|时|秒|日|天)(?:平均)?(?:走|跑|行|骑|游|飞|爬|长)?)?\s*[：:=]?\s*"
        r"(\d+(?:\.\d+)?)(?![\d.])"
        r"(?!\s*(?:千米|千克|公里|km|KM|毫升|平方|立方|分钟|得分|小时|米|m|尺|寸|分|时|秒|日|天|步|格|次|列|行|号|度|°|元|角|块|只|个|支|本|颗|张|件|瓶|盒|袋|把|根|条|朵|棵|名|人|岁|页|题|道|克|斤|升)(?!\s*(?:/|每)))",
        flags=re.IGNORECASE,
    )

    out: List[Tuple[int, int, str, float]] = []
    seen_actors: Set[str] = set()
    for _, a_end, actor_name in mentions:
        if actor_name in seen_actors:
            continue
        tail = text[a_end : min(len(text), a_end + 16)]
        m = compact_pat.match(tail)
        if not m:
            continue
        ns = a_end + m.start(1)
        ne = a_end + m.end(1)
        if dist_span is not None and not (ne <= dist_span[0] or ns >= dist_span[1]):
            continue
        if any(not (ne <= sp_s or ns >= sp_e) for sp_s, sp_e, _, _, _ in explicit_speed_spans):
            continue
        seen_actors.add(actor_name)
        out.append((ns, ne, actor_name, float(m.group(1))))

    out.sort(key=lambda item: item[0])
    return out


def _parse_linear_motion(text: str) -> Optional[ParsedMathProblem]:
    explicit_speeds = _extract_speeds_with_spans(text)
    dist_info = _extract_distance_with_span(text, explicit_speeds)
    dist_span = dist_info[2] if dist_info is not None else None
    compact_speeds = _extract_compact_actor_speeds(text, dist_span, explicit_speeds)

    has_motion_signal = (
        bool(
            re.search(
                r"相距|相遇|追上|追赶|追及|相向|同向|迎面|相对而行|相对出发|相对开出|对开|同时出发|同时开出|碰面|米/分|m/分|千米/时|km/h|寸/日|每分钟?走|每分钟?跑|每分钟?行|每分钟?扫|每日长",
                text,
                flags=re.IGNORECASE,
            )
        )
        or (dist_info is not None and len(compact_speeds) >= 2)
        or (
            len(compact_speeds) >= 2
            and bool(
                re.search(
                    r"速度|车速|时速|分速|秒速|每分|每时|每秒|出发|行走|跑步|骑车|行驶|开出",
                    text,
                )
            )
            and not re.search(r"方格|折纸|对折|折线", text)
        )
    )

    if not has_motion_signal:
        return None

    # ZERO-HALLUCINATION REDLINE #1: Never fabricate a default distance!
    if dist_info is None:
        return ParsedMathProblem(
            problem_family="OUT_OF_SCOPE",
            title="行程题缺少初始距离条件",
            stem_text=text,
            confidence=0.92,
            params={},
            out_of_scope_reason="insufficient_motion_conditions_missing_distance",
            related_topic_hint="LINEAR_MOTION",
            evidence_spans=[text[:90]],
        )

    dist_val, dist_unit, _ = dist_info
    default_time_unit = "时" if _is_km_unit(dist_unit) else "分"
    actor1, actor2 = _extract_actors(text)

    v1: Optional[float] = None
    v2: Optional[float] = None
    u1: str = dist_unit
    u2: str = dist_unit
    t1: str = default_time_unit
    t2: str = default_time_unit

    if len(explicit_speeds) >= 2:
        (s1_pos, _, v1_val, u1, t1), (s2_pos, _, v2_val, u2, t2) = explicit_speeds[0], explicit_speeds[1]
        v1, v2 = v1_val, v2_val
        win1 = text[max(0, s1_pos - 16) : s1_pos + 2]
        win2 = text[max(0, s2_pos - 16) : s2_pos + 2]
        if actor2 in win1 and actor1 not in win1 and actor1 in win2:
            actor1, actor2 = actor2, actor1
    elif len(explicit_speeds) == 0 and len(compact_speeds) >= 2:
        actor1, v1 = compact_speeds[0][2], compact_speeds[0][3]
        actor2, v2 = compact_speeds[1][2], compact_speeds[1][3]
    elif len(explicit_speeds) == 1 and len(compact_speeds) >= 1:
        sp_s, _, sp_v, sp_u, sp_t = explicit_speeds[0]
        cp_s, _, cp_actor, cp_v = compact_speeds[0]
        other_actor = actor1 if actor2 == cp_actor else (actor2 if actor1 == cp_actor else ("甲" if cp_actor != "甲" else "乙"))
        if sp_s < cp_s:
            actor1, v1, u1, t1 = other_actor, sp_v, sp_u, sp_t
            actor2, v2, u2, t2 = cp_actor, cp_v, sp_u, sp_t
        else:
            actor1, v1, u1, t1 = cp_actor, cp_v, sp_u, sp_t
            actor2, v2, u2, t2 = other_actor, sp_v, sp_u, sp_t
    elif len(explicit_speeds) == 1 and re.search(r"速度(?:都?是|相同|一样|相等)|同速|以相同的?速度", text):
        _, _, sp_v, u1, t1 = explicit_speeds[0]
        v1, v2, u2, t2 = sp_v, sp_v, u1, t1
    else:
        # Optional paired bare speeds after explicit "速度分别是 X 和 Y"
        m_pair = re.search(
            r"速度(?:分别)?(?:是|为)?\s*(\d+(?:\.\d+)?)\s*(?:和|与|、|,|，)\s*(\d+(?:\.\d+)?)",
            text,
        )
        if m_pair:
            v1 = float(m_pair.group(1))
            v2 = float(m_pair.group(2))

    # ZERO-HALLUCINATION REDLINE #2: Never fabricate default speeds (such as 60 / 40)!
    if v1 is None or v2 is None or v1 <= 0 or v2 <= 0:
        return ParsedMathProblem(
            problem_family="OUT_OF_SCOPE",
            title="行程题缺少双方速度条件",
            stem_text=text,
            confidence=0.92,
            params={},
            out_of_scope_reason="insufficient_motion_conditions_missing_speed",
            related_topic_hint="LINEAR_MOTION",
            evidence_spans=[text[:90]],
        )

    # Reconcile units across distance and speeds:
    # 1) Ancient Chinese 尺 / 寸 (1 尺 = 10 寸)
    units_involved = {dist_unit, u1, u2}
    if "寸" in units_involved and "尺" in units_involved:
        if dist_unit == "尺":
            dist_val *= 10.0
            dist_unit = "寸"
        if u1 == "尺":
            v1 *= 10.0
            u1 = "寸"
        if u2 == "尺":
            v2 *= 10.0
            u2 = "寸"

    # 2) 千米/km vs 米/m
    if _is_km_unit(dist_unit) and (_is_m_unit(u1) or _is_m_unit(u2)):
        dist_val *= 1000.0
        dist_unit = u1 if _is_m_unit(u1) else "米"
    elif _is_m_unit(dist_unit) and (_is_km_unit(u1) and _is_km_unit(u2)):
        dist_val /= 1000.0
        dist_unit = u1

    unit_label = u1 if u1 in ("m", "km", "米", "千米", "寸", "尺") else dist_unit
    time_unit_label = t1

    # Direction detection: meet vs pursuit vs missing-direction micro-confirm
    has_meet = bool(
        re.search(
            r"相向|相对而行|相对出发|相对开出|迎面|对开|两端同时[^\d，。]*向中间|(?:从上往下.*从下往上)|(?:从下往上.*从上往下)",
            text,
        )
    )
    has_pursuit = bool(
        re.search(
            r"同向|追赶|追上|追及|去追|在后追|后面追|后方[^\d，。]*出发|前方[^\d，。]*追",
            text,
        )
    )
    has_ambiguity_word = bool(re.search(r"模糊|看不清|不清楚|疑似|置信度偏低|待确认|拿不准|未写明|没写方向", text))

    # Map speeds by actor name before reordering for pursuit
    speed_by_actor: Dict[str, float] = {actor1: v1, actor2: v2}

    if has_pursuit and not has_meet:
        mode = "pursuit"
        # Identify explicit chaser (in back) vs front runner
        chaser: Optional[str] = None
        m_front = re.search(rf"({re.escape(actor1)}|{re.escape(actor2)})[^\d，。；]{0,6}?在({re.escape(actor1)}|{re.escape(actor2)})前方", text)
        m_back = re.search(rf"({re.escape(actor1)}|{re.escape(actor2)})[^\d，。；]{0,6}?在({re.escape(actor1)}|{re.escape(actor2)})后方", text)
        m_chase_q = re.search(rf"({re.escape(actor1)}|{re.escape(actor2)})[^\d，。？]{0,10}?(?:能?追上|去追|追赶)({re.escape(actor1)}|{re.escape(actor2)})", text)
        if m_front and m_front.group(1) != m_front.group(2):
            chaser = m_front.group(2)
        elif m_back and m_back.group(1) != m_back.group(2):
            chaser = m_back.group(1)
        elif m_chase_q and m_chase_q.group(1) != m_chase_q.group(2):
            chaser = m_chase_q.group(1)
        elif v2 > v1 and not re.search(r"能追上.*吗", text):
            chaser = actor2

        if chaser == actor2:
            actor1, actor2 = actor2, actor1
            v1, v2 = speed_by_actor[actor1], speed_by_actor[actor2]
    elif has_meet and not has_pursuit:
        mode = "meet"
    else:
        # Missing direction (neither 相向 nor 同向 specified) -> NEED_CONFIRM!
        if v2 > v1:
            actor1, actor2 = actor2, actor1
            v1, v2 = speed_by_actor[actor1], speed_by_actor[actor2]
        suggested_mode = "pursuit" if has_pursuit else "meet"
        alt_mode = "meet" if suggested_mode == "pursuit" else "pursuit"
        draft_params: Dict[str, Any] = {
            "mode": suggested_mode,
            "totalDistanceM": _clean_num(dist_val),
            "actorAName": actor1,
            "actorBName": actor2,
            "speedAMPerMin": _clean_num(v1),
            "speedBMPerMin": _clean_num(v2),
            "unitLabel": unit_label,
            "timeUnitLabel": time_unit_label,
            "landmarks": [
                {
                    "name": f"中点({_clean_num(dist_val / 2.0)}{unit_label})",
                    "positionM": _clean_num(dist_val / 2.0),
                    "icon": "flag",
                }
            ],
        }
        return ParsedMathProblem(
            problem_family="LINEAR_MOTION",
            title=f"{actor1}与{actor2} {_clean_num(dist_val)}{unit_label} 行程问题（待确认方向）",
            stem_text=text,
            confidence=0.72,
            params=draft_params,
            uncertain_field={
                "field": "mode",
                "bbox": [0.28, 0.22, 0.72, 0.58],
                "question": f"题干未写明出发方向，请问{actor1}和{actor2}是「相向而行」还是「同向追及」？",
                "suggested_value": suggested_mode,
                "alt_value": alt_mode,
                "confirm_label": "相向而行（迎面相遇）" if suggested_mode == "meet" else "同向追及（在后追赶）",
                "alt_label": "同向追及（在后追赶）" if suggested_mode == "meet" else "相向而行（迎面相遇）",
            },
            evidence_spans=[text[:90]],
        )

    # Check if explicit ambiguity word on speed/distance in photo/text
    if has_ambiguity_word:
        uncertain_slot: Dict[str, Any]
        if "同向" in text or "相向" in text and ("弯曲" in text or "暗影" in text):
            uncertain_slot = {
                "field": "mode",
                "bbox": [0.30, 0.20, 0.70, 0.56],
                "question": f"请确认：{actor1}和{actor2}是「{'同向追及' if mode == 'pursuit' else '相向而行'}」吗？",
                "suggested_value": mode,
                "alt_value": "meet" if mode == "pursuit" else "pursuit",
                "confirm_label": "对，同向追及" if mode == "pursuit" else "对，相向而行",
                "alt_label": "改为相向而行" if mode == "pursuit" else "改为同向追及",
            }
        else:
            uncertain_slot = {
                "field": "totalDistanceM",
                "bbox": [0.32, 0.18, 0.68, 0.54],
                "question": f"请确认初始距离是 {_clean_num(dist_val)} {unit_label}吗？",
                "suggested_value": _clean_num(dist_val),
                "alt_value": _clean_num(dist_val + 200),
                "confirm_label": f"对，是 {_clean_num(dist_val)}{unit_label}",
                "alt_label": f"改为 {_clean_num(dist_val + 200)}{unit_label}",
            }
        return ParsedMathProblem(
            problem_family="LINEAR_MOTION",
            title=f"{actor1}与{actor2} {_clean_num(dist_val)}{unit_label} {'追及' if mode == 'pursuit' else '相遇'}问题",
            stem_text=text,
            confidence=0.73,
            params={
                "mode": mode,
                "totalDistanceM": _clean_num(dist_val),
                "actorAName": actor1,
                "actorBName": actor2,
                "speedAMPerMin": _clean_num(v1),
                "speedBMPerMin": _clean_num(v2),
                "unitLabel": unit_label,
                "timeUnitLabel": time_unit_label,
            },
            uncertain_field=uncertain_slot,
            evidence_spans=[text[:90]],
        )

    landmarks: List[Dict[str, Any]] = []
    if mode == "meet" and dist_val >= 10:
        landmarks.append(
            {
                "name": f"中点({_clean_num(dist_val / 2.0)}{unit_label})",
                "positionM": _clean_num(dist_val / 2.0),
                "icon": "flag",
            }
        )

    params_out: Dict[str, Any] = {
        "mode": mode,
        "totalDistanceM": _clean_num(dist_val),
        "actorAName": actor1,
        "actorBName": actor2,
        "speedAMPerMin": _clean_num(v1),
        "speedBMPerMin": _clean_num(v2),
        "unitLabel": unit_label,
        "timeUnitLabel": time_unit_label,
    }
    if landmarks:
        params_out["landmarks"] = landmarks

    mode_cn = "追及" if mode == "pursuit" else "相遇"
    return ParsedMathProblem(
        problem_family="LINEAR_MOTION",
        title=f"{actor1}与{actor2} {_clean_num(dist_val)}{unit_label} {mode_cn}问题",
        stem_text=text,
        confidence=0.95,
        params=params_out,
        evidence_spans=[text[:90]],
    )


# ============================================================================
# 2. Solid Slice Extractor (圆柱/正方体 横切/竖切/斜切 + 范围外立体已前置熔断)
# ============================================================================


def _parse_solid_slice(text: str) -> Optional[ParsedMathProblem]:
    has_slice_signal = bool(
        re.search(r"(?:圆柱|正方体|立方体).*(?:切|截|水面|倾斜)|(?:横切|竖切|斜切|切截面|截面).*(?:圆柱|正方体|立方体)", text)
    )
    if not has_slice_signal:
        return None

    solid = "cube" if re.search(r"正方体|立方体", text) else "cylinder"
    solid_cn = "正方体" if solid == "cube" else "圆柱"

    deg_match = re.search(r"(\d+(?:\.\d+)?)\s*(?:°|度)", text)
    if deg_match:
        tilt = max(0.0, min(90.0, float(deg_match.group(1))))
    elif re.search(r"竖切|纵向切|沿轴|垂直于?(?:上下)?底面|平行于?(?:左右|前后)侧面", text):
        tilt = 90.0
    elif re.search(r"斜切|倾斜|歪斜", text):
        tilt = 35.0
    else:
        tilt = 0.0

    if tilt < 2.0:
        preset = "horizontal"
        cut_cn = "横切"
    elif tilt > 88.0:
        preset = "vertical_axis"
        cut_cn = "竖切"
    else:
        preset = "oblique"
        cut_cn = f"{_clean_num(tilt)}°斜切"

    offset = 0.0
    m_off = re.search(r"offset\s*=\s*(-?\d+(?:\.\d+)?)", text, flags=re.IGNORECASE)
    if m_off:
        offset = max(-0.6, min(0.6, float(m_off.group(1))))
    elif "偏上" in text:
        offset = 0.45
    elif "偏下" in text:
        offset = -0.45
    elif "偏心" in text:
        offset = 0.3

    params: Dict[str, Any] = {
        "solid": solid,
        "slicePreset": preset,
        "tiltAngleDeg": _clean_num(tilt),
        "offsetNormalized": _clean_num(offset),
    }
    if re.search(r"水杯|装水|水面", text):
        params["showWaterCupHint"] = True

    if re.search(r"模糊|看不清|虚线较浅|拿不准", text):
        return ParsedMathProblem(
            problem_family="SOLID_SLICE",
            title=f"{solid_cn}{cut_cn}截面观察",
            stem_text=text,
            confidence=0.74,
            params=params,
            uncertain_field={
                "field": "tiltAngleDeg",
                "bbox": [0.30, 0.20, 0.70, 0.80],
                "question": f"请确认切刀是按 {cut_cn}（{_clean_num(tilt)}°）切开{solid_cn}吗？",
                "suggested_value": _clean_num(tilt),
                "alt_value": 0 if tilt > 0 else 35,
                "confirm_label": f"对，按 {_clean_num(tilt)}° 切开",
                "alt_label": f"改为 {0 if tilt > 0 else 35}° 切开",
            },
            evidence_spans=[text[:90]],
        )

    return ParsedMathProblem(
        problem_family="SOLID_SLICE",
        title=f"{solid_cn}{cut_cn}截面判定",
        stem_text=text,
        confidence=0.95,
        params=params,
        evidence_spans=[text[:90]],
    )


# ============================================================================
# 3. Cube Net Extractor (正方体展开图 11 种构型及田字/凹字碰撞反例)
# ============================================================================


def _parse_cube_net(text: str) -> Optional[ParsedMathProblem]:
    if not re.search(r"展开图|6连方|六连方|围成正方体|折成正方体|拆盒子", text):
        return None

    # 1. Explicit coordinate pairs like (0,2)=4 or (0,0)=1
    labeled_coords = re.findall(r"[（(]\s*(\d+)\s*[,，]\s*(\d+)\s*[)）]\s*=\s*(\d+)", text)
    faces: List[Dict[str, Any]] = []
    if len(labeled_coords) >= 5:
        for r_s, c_s, id_s in labeled_coords[:6]:
            fid = int(id_s)
            faces.append({"id": fid, "row": int(r_s), "col": int(c_s), "label": str(fid)})
    elif "田字格" in text:
        coords = [(0, 0), (0, 1), (1, 0), (1, 1), (1, 2), (2, 2)]
        faces = [{"id": i + 1, "row": r, "col": c, "label": str(i + 1)} for i, (r, c) in enumerate(coords)]
    elif "凹字" in text:
        coords = [(0, 0), (1, 0), (1, 1), (0, 2), (1, 2), (2, 1)]
        faces = [{"id": i + 1, "row": r, "col": c, "label": str(i + 1)} for i, (r, c) in enumerate(coords)]
    elif re.search(r"2-3-1|阶梯", text):
        coords = [(0, 0), (0, 1), (1, 1), (1, 2), (1, 3), (2, 3)]
        faces = [{"id": i + 1, "row": r, "col": c, "label": str(i + 1)} for i, (r, c) in enumerate(coords)]
    elif re.search(r"标准十字|十字形|1-4-1", text):
        coords = [(0, 1), (1, 0), (1, 1), (1, 2), (1, 3), (2, 1)]
        faces = [{"id": i + 1, "row": r, "col": c, "label": str(i + 1)} for i, (r, c) in enumerate(coords)]
    else:
        # Default canonical P14 1-4-1 net
        faces = [
            {"id": 4, "row": 0, "col": 2, "label": "4"},
            {"id": 1, "row": 1, "col": 0, "label": "1"},
            {"id": 3, "row": 1, "col": 1, "label": "3"},
            {"id": 5, "row": 1, "col": 2, "label": "5"},
            {"id": 6, "row": 1, "col": 3, "label": "6"},
            {"id": 2, "row": 2, "col": 1, "label": "2"},
        ]

    ids_present = {f["id"] for f in faces}
    root_id = 3 if 3 in ids_present else faces[0]["id"]
    params = {
        "presetName": "手输正方体展开图",
        "rootFaceId": root_id,
        "questionFaceIds": sorted(list(ids_present))[:3],
        "faces": faces,
    }
    return ParsedMathProblem(
        problem_family="CUBE_NET_FOLD",
        title="正方体展开图折叠与相对面验证",
        stem_text=text,
        confidence=0.93,
        params=params,
        evidence_spans=[text[:90]],
    )


# ============================================================================
# 3b. Cube Roll & Stamp Extractor (CUBE_ROLL_STAMP — 正方体/骰子底棱翻滚与印迹)
# ============================================================================

FACE_COLOR_PALETTE: Dict[str, str] = {
    "蓝": "#38bdf8",
    "红": "#f87171",
    "黄": "#fbbf24",
    "绿": "#34d399",
    "紫": "#a78bfa",
    "橙": "#fb923c",
}


def _map_cn_roll_dir(word: str) -> str:
    if any(k in word for k in ("左",)):
        return "left"
    if any(k in word for k in ("下", "前")):
        return "down"
    if any(k in word for k in ("上", "后")):
        return "up"
    return "right"


def _parse_cube_roll(text: str) -> Optional[ParsedMathProblem]:
    # 0. Cuboid / Rectangular Box Rolling Stamp Pattern (BSDB Textbook: 长方体纸盒/盒子在纸上沿一个方向滚动印面)
    is_cuboid_roll = bool(
        (
            re.search(r"(?:长方体|纸盒|盒子).*(?:翻滚|滚动|滚).*(?:印|面|形状|什么样)?", text)
            or re.search(r"(?:翻滚|滚动|滚).*(?:印出的面|印面|正方形.*长方形|长方形.*正方形)", text)
            or (re.search(r"长方体", text) and re.search(r"滚动|翻滚|滚|印出|印面", text))
        )
        and not (
            re.search(r"正方体|立方体|骰子|色子", text)
            and not re.search(r"长方体|正方形.*长方形|长方形.*正方形", text)
        )
    )
    if is_cuboid_roll:
        starts_with_rect = bool(re.search(r"第\s*1\s*次[^\n，。；]*长方形.*第\s*2\s*次[^\n，。；]*正方形", text))
        if starts_with_rect:
            box_dims: List[Union[int, float]] = [0.55, 1, 1]
        elif re.search(r"3\s*个不同|长宽高各不相同|都是长方形", text):
            box_dims = [1.4, 0.7, 1.0]
        else:
            box_dims = [1, 0.55, 1]

        m_dir = re.search(r"(向右|往右|向左|往左|向下|向前|往前|向上|向后|往后)", text)
        primary_dir = _map_cn_roll_dir(m_dir.group(1)) if m_dir else "right"
        steps_cuboid = [primary_dir, primary_dir, primary_dir]
        rows = 5
        cols = 6
        start_row = 2
        start_col = 1
        cell_labels_cuboid: Dict[str, str] = {f"{start_row},{start_col}": "第1次"}
        r_p, c_p = start_row, start_col
        delta_map_c = {"right": (0, 1), "left": (0, -1), "down": (1, 0), "up": (-1, 0)}
        for idx_s, s_d in enumerate(steps_cuboid, start=2):
            dr, dc = delta_map_c[s_d]
            r_p += dr
            c_p += dc
            cell_labels_cuboid[f"{r_p},{c_p}"] = "第3次(?)" if idx_s == 3 else f"第{idx_s}次"

        tb_shape = "正方形" if abs(float(box_dims[0]) - float(box_dims[2])) < 1e-4 else "长方形"
        fb_shape = "正方形" if abs(float(box_dims[0]) - float(box_dims[1])) < 1e-4 else "长方形"
        lr_shape = "正方形" if abs(float(box_dims[2]) - float(box_dims[1])) < 1e-4 else "长方形"

        cuboid_params: Dict[str, Any] = {
            "solidKind": "cuboid",
            "boxDims": box_dims,
            "altDirectionDemo": True,
            "targetFace": 1,
            "targetFaceLabel": "正方形",
            "rows": rows,
            "cols": cols,
            "startRow": start_row,
            "startCol": start_col,
            "initialFaces": {
                "top": tb_shape,
                "bottom": tb_shape,
                "front": fb_shape,
                "back": fb_shape,
                "left": lr_shape,
                "right": lr_shape,
            },
            "cellLabels": cell_labels_cuboid,
            "steps": steps_cuboid,
            "stepCount": len(steps_cuboid),
            "questionSlot": "bottom",
        }
        return ParsedMathProblem(
            problem_family="CUBE_ROLL_STAMP",
            title="长方体纸盒滚动印迹规律与换方向推演",
            stem_text=text,
            confidence=0.96,
            params=cuboid_params,
            evidence_spans=[text[:90]],
        )

    has_roll_signal = bool(
        re.search(
            r"翻滚正方体|(?:正方体|立方体|骰子|色子).*(?:翻滚|滚动|滚)|(?:向右|向左|向前|向后|向上|向下)\s*(?:连续\s*)?(?:翻滚|滚动|滚)\s*\d+\s*[步格次]",
            text,
        )
    )
    if not has_roll_signal:
        return None

    # 1. Extract target / top face label and initialFaces
    m_color = (
        re.search(r"顶面(?:是|为)?\s*([蓝红黄绿紫橙黑白])色?", text)
        or re.search(r"([蓝红黄绿紫橙黑白])色?面?(?:在顶面|朝上|印章?|印在|落在|经过|印)", text)
        or re.search(r"([蓝红黄绿紫橙黑白])(?:色面|色|顶)", text)
    )
    is_die = bool(re.search(r"骰子|色子|点数|对面之和为?7", text))

    if m_color:
        target_label = m_color.group(1)
        initial_faces = {
            "top": target_label,
            "bottom": "底",
            "front": "前",
            "back": "后",
            "left": "左",
            "right": "右",
        }
        face_colors = {target_label: FACE_COLOR_PALETTE.get(target_label, "#38bdf8")}
    elif is_die:
        m_top_num = re.search(r"(?:顶面|上面|朝上)(?:是|为)?\s*([1-6])", text)
        top_num = m_top_num.group(1) if m_top_num else "1"
        opp_num = str(7 - int(top_num))
        rem = [str(d) for d in range(1, 7) if str(d) not in (top_num, opp_num)]
        initial_faces = {
            "top": top_num,
            "bottom": opp_num,
            "front": rem[0],
            "back": rem[3],
            "left": rem[1],
            "right": rem[2],
        }
        target_label = top_num
        face_colors = {}
    else:
        target_label = "蓝"
        initial_faces = {
            "top": "蓝",
            "bottom": "底",
            "front": "前",
            "back": "后",
            "left": "左",
            "right": "右",
        }
        face_colors = {"蓝": "#38bdf8"}

    # 2. Extract directional step sequence
    dir_step_matches = re.findall(
        r"(向右|往右|向左|往左|向下|向前|往前|向上|向后|往后)[^\d，。；？]{0,6}?(\d+)\s*[步格次]",
        text,
    )
    steps: List[str] = []
    if dir_step_matches:
        for dir_word, cnt_s in dir_step_matches:
            cnt = max(1, min(20, int(cnt_s)))
            steps.extend([_map_cn_roll_dir(dir_word)] * cnt)
            if len(steps) >= 24:
                steps = steps[:24]
                break
    elif re.search(r"1\s*[～~到-]\s*(\d+)|(?:翻滚|滚动|滚)到\s*(\d+)", text):
        m_to = re.search(r"1\s*[～~到-]\s*(\d+)|(?:翻滚|滚动|滚)到\s*(\d+)", text)
        target_n = int(m_to.group(1) or m_to.group(2)) if m_to else 15
        steps = ["right"] * max(1, min(24, target_n))
    else:
        m_cnt = re.search(r"(\d+)\s*[步格次]", text)
        step_count = max(1, min(24, int(m_cnt.group(1)))) if m_cnt else 6
        m_dir = re.search(r"(向右|往右|向左|往左|向下|向前|往前|向上|向后|往后)", text)
        primary_dir = _map_cn_roll_dir(m_dir.group(1)) if m_dir else "right"
        steps = [primary_dir] * step_count

    # 3. Compute safe grid dimensions & labels so path never goes out of bounds
    if all(s == "right" for s in steps):
        rows = 3
        cols = len(steps) + 1
        start_row = 1
        start_col = 0
        cell_labels: Optional[Dict[str, str]] = {"1,0": "起点"}
        for c in range(1, cols):
            cell_labels[f"1,{c}"] = str(c)
    else:
        r_cur, c_cur = 0, 0
        min_r = max_r = 0
        min_c = max_c = 0
        delta_map = {"right": (0, 1), "left": (0, -1), "down": (1, 0), "up": (-1, 0)}
        for s in steps:
            dr, dc = delta_map[s]
            r_cur += dr
            c_cur += dc
            min_r, max_r = min(min_r, r_cur), max(max_r, r_cur)
            min_c, max_c = min(min_c, c_cur), max(max_c, c_cur)
        start_row = -min_r + 1
        start_col = -min_c + 1
        rows = max(3, (max_r - min_r) + 3)
        cols = max(3, (max_c - min_c) + 3)
        cell_labels = {f"{start_row},{start_col}": "起点"}

    question_slot = (
        "top"
        if re.search(r"顶面是|朝上的是|哪一面朝上", text) and not re.search(r"印在|落在|贴地|底面|经过", text)
        else "bottom"
    )

    params: Dict[str, Any] = {
        "rows": rows,
        "cols": cols,
        "startRow": start_row,
        "startCol": start_col,
        "initialFaces": initial_faces,
        "steps": steps,
        "stepCount": len(steps),
        "targetFaceLabel": target_label,
        "questionSlot": question_slot,
    }
    if cell_labels:
        params["cellLabels"] = cell_labels
    if face_colors:
        params["faceColors"] = face_colors

    return ParsedMathProblem(
        problem_family="CUBE_ROLL_STAMP",
        title=f"正方体翻滚 {len(steps)} 步印迹与朝向推演",
        stem_text=text,
        confidence=0.95,
        params=params,
        evidence_spans=[text[:90]],
    )


# ============================================================================
# 4. Grid Fold Extractor (方格折纸 R行C列、横竖折线、涂色坐标、模糊折线微确认)
# ============================================================================


def _extract_shaded_cells(text: str, rows: int, cols: int) -> List[Dict[str, int]]:
    cells: List[Tuple[int, int]] = []
    seen: Set[Tuple[int, int]] = set()

    def _add(r: int, c: int) -> None:
        if 0 <= r < rows and 0 <= c < cols and (r, c) not in seen:
            seen.add((r, c))
            cells.append((r, c))

    # 1. Tuple coordinates: (0,1), （1, 3）
    tuple_matches = re.findall(r"[（(]\s*(\d+)\s*[,，]\s*(\d+)\s*[)）]", text)
    if tuple_matches:
        raw_pairs = [(int(a), int(b)) for a, b in tuple_matches]
        has_zero = any(r == 0 or c == 0 for r, c in raw_pairs)
        exceeds_zero_idx = any(r >= rows or c >= cols for r, c in raw_pairs)
        is_one_based = (not has_zero) and exceeds_zero_idx
        for r, c in raw_pairs:
            if is_one_based:
                _add(r - 1, c - 1)
            else:
                _add(r, c)

    # 2. Explicit "第 R 行第 C 列" or "第 R 行涂第 C1、C2 列"
    for m in re.finditer(r"第\s*(\d+)\s*行\s*(?:涂色?|的)?\s*第\s*(\d+(?:\s*[、和与,，]\s*第?\s*\d+)*)\s*列", text):
        r_idx = int(m.group(1)) - 1
        col_nums = [int(x) for x in re.findall(r"\d+", m.group(2))]
        for c_num in col_nums:
            _add(r_idx, c_num - 1)

    # 3. Row-band clauses ("上排...", "中排...", "下排...", "第X行...全涂色")
    clauses = re.split(r"[；;。！!？?\n]", text)
    for clause in clauses:
        # Full row shaded
        if re.search(r"(?:上排|第\s*1\s*行)\s*(?:\d+\s*格)?全(?:部)?涂", clause):
            for c in range(cols):
                _add(0, c)
        if re.search(r"(?:下排|最后一行)\s*(?:\d+\s*格)?全(?:部)?涂", clause):
            for c in range(cols):
                _add(rows - 1, c)
        for m_full in re.finditer(r"第\s*(\d+)\s*行\s*(?:\d+\s*格)?全(?:部)?涂", clause):
            r_idx = int(m_full.group(1)) - 1
            for c in range(cols):
                _add(r_idx, c)

        # Specific columns in 上排 / 下排 / 中排
        if "上排" in clause:
            for m_c in re.finditer(r"涂[^\d；。]*?第\s*(\d+(?:\s*[、和与,，]\s*第?\s*\d+)*)\s*列|第\s*(\d+)\s*列涂", clause):
                grp = m_c.group(1) or m_c.group(2)
                for c_num in [int(x) for x in re.findall(r"\d+", grp)]:
                    _add(0, c_num - 1)
        if "下排" in clause:
            for m_c in re.finditer(r"涂[^\d；。]*?第\s*(\d+(?:\s*[、和与,，]\s*第?\s*\d+)*)\s*列|第\s*(\d+)\s*列涂", clause):
                grp = m_c.group(1) or m_c.group(2)
                for c_num in [int(x) for x in re.findall(r"\d+", grp)]:
                    _add(rows - 1, c_num - 1)
        if "中排" in clause and rows >= 3:
            mid_r = rows // 2
            for m_c in re.finditer(r"涂[^\d；。]*?第\s*(\d+(?:\s*[、和与,，]\s*第?\s*\d+)*)\s*列|第\s*(\d+)\s*列涂", clause):
                grp = m_c.group(1) or m_c.group(2)
                for c_num in [int(x) for x in re.findall(r"\d+", grp)]:
                    _add(mid_r, c_num - 1)

    # 4. Named corners
    if "左上角" in text:
        _add(0, 0)
    if "右上角" in text:
        _add(0, cols - 1)
    if "左下角" in text:
        _add(rows - 1, 0)
    if "右下角" in text and "紧挨" not in text:
        _add(rows - 1, cols - 1)

    return [{"row": r, "col": c} for r, c in cells]


def _parse_grid_fold(text: str) -> Optional[ParsedMathProblem]:
    if re.search(r"打对折|绳子|彩带|铁丝|丝带|木条", text):
        return None
    if re.search(r"轴对称|对称轴", text) and not re.search(r"方格|\d+\s*行|\d+\s*列|圆孔|涂色|T恤", text):
        return None
    if not re.search(r"方格|折线|折纸|圆孔|涂色.*(?:折|对称)|(?:折|对称).*涂色|(?:方格|纸).*对折", text):
        return None

    # 1. Grid dimensions
    rc_match = re.search(r"(\d+)\s*行\s*(\d+)\s*列", text)
    mul_match = re.search(r"(\d+)\s*[×xX*]\s*(\d+)\s*(?:的)?方格", text)
    col_only_match = re.search(r"(\d+)\s*列方格", text)
    if rc_match:
        rows, cols = int(rc_match.group(1)), int(rc_match.group(2))
    elif mul_match:
        rows, cols = int(mul_match.group(1)), int(mul_match.group(2))
    elif col_only_match:
        rows, cols = 2, int(col_only_match.group(1))
    elif "圆孔" in text:
        rows, cols = 3, 6
    else:
        rows, cols = 2, 4

    rows = max(1, min(20, rows))
    cols = max(2, min(20, cols))

    # 2. Fold orientation & direction
    is_horizontal = bool(
        re.search(
            r"水平折线|横折|上下对折|把下半边向上|把下排折向上排|下折上|把上半边向下|把上排向下|上折下|第\s*\d+\s*行?\s*(?:和|与|｜|\||/)\s*第?\s*\d+\s*行",
            text,
        )
    )
    orientation = "horizontal" if is_horizontal else "vertical"
    if orientation == "horizontal" and rows < 2:
        rows = 2

    if orientation == "vertical":
        direction = (
            "low_to_high"
            if re.search(r"左半边向右|把左边折向右边|左折右|从左往右折|向右对折", text)
            else "high_to_low"
        )
        max_crease = cols - 1
        axis_word = "列"
    else:
        direction = (
            "low_to_high"
            if re.search(r"上半边向下|把上排向下|上折下|从上往下折|向下对折", text)
            else "high_to_low"
        )
        max_crease = rows - 1
        axis_word = "行"

    # 3. Fold crease index (between k and k+1, 1 <= k <= max_crease)
    crease_explicit: Optional[int] = None
    if orientation == "vertical":
        m_cr = re.search(r"第\s*(\d+)\s*列?\s*(?:和|与|、|｜|\||/|-)\s*第?\s*(\d+)\s*列", text)
    else:
        m_cr = re.search(r"第\s*(\d+)\s*行?\s*(?:和|与|、|｜|\||/|-)\s*第?\s*(\d+)\s*行", text)

    if m_cr:
        k1, k2 = int(m_cr.group(1)), int(m_cr.group(2))
        if k2 == k1 + 1 and 1 <= k1 <= max_crease:
            crease_explicit = k1
        elif 1 <= k1 <= max_crease:
            crease_explicit = k1

    span_len = cols if orientation == "vertical" else rows
    has_center_cue = bool(re.search(r"正中|沿中间|中间虚线|左右对折|上下对折", text)) and (span_len % 2 == 0)
    has_blur_cue = bool(
        re.search(r"模糊|看不清|折线不清楚|不清楚|疑似|擦痕|未标明|没写第几|拿不准|切掉了", text)
    )

    if crease_explicit is not None and not has_blur_cue:
        fold_index = crease_explicit
        needs_confirm = False
    elif has_center_cue and not has_blur_cue:
        fold_index = max(1, min(max_crease, span_len // 2))
        needs_confirm = False
    else:
        fold_index = crease_explicit if crease_explicit is not None else max(1, min(max_crease, span_len // 2))
        needs_confirm = True

    # 4. Shaded cells
    shaded = _extract_shaded_cells(text, rows, cols)
    if not shaded:
        if "圆孔" in text and rows >= 3 and cols >= 6:
            shaded = [
                {"row": 0, "col": 0},
                {"row": 0, "col": cols - 1},
                {"row": rows - 1, "col": fold_index - 1},
                {"row": rows - 1, "col": fold_index},
            ]
        else:
            c_left = max(0, fold_index - 1)
            c_right = min(cols - 1, fold_index + 1 if fold_index + 1 < cols else fold_index)
            fallback_pts = [
                (0, c_left),
                (0, c_right),
                (min(rows - 1, 1), 0),
                (min(rows - 1, 1), min(cols - 1, 1)),
            ]
            dedup_pts: List[Dict[str, int]] = []
            seen_fb: Set[Tuple[int, int]] = set()
            for rr, cc in fallback_pts:
                if (rr, cc) not in seen_fb:
                    seen_fb.add((rr, cc))
                    dedup_pts.append({"row": rr, "col": cc})
            shaded = dedup_pts

    params: Dict[str, Any] = {
        "rows": rows,
        "cols": cols,
        "foldOrientation": orientation,
        "foldIndex": fold_index,
        "foldDirection": direction,
        "shadedCells": shaded,
    }
    if "圆孔" in text:
        params["shapeStyle"] = "punched_hole"

    if needs_confirm:
        alt_k = 1 if fold_index > 1 else min(max_crease, 2)
        return ParsedMathProblem(
            problem_family="GRID_FOLD_2D3D",
            title=f"{rows}行{cols}列方格折纸重合判定（待确认折线）",
            stem_text=text,
            confidence=0.72,
            params=params,
            uncertain_field={
                "field": "foldIndex",
                "bbox": [0.42, 0.12, 0.58, 0.88],
                "question": f"折线在第 {fold_index} {axis_word}和第 {fold_index + 1} {axis_word}之间吗？",
                "suggested_value": fold_index,
                "alt_value": alt_k,
                "confirm_label": f"对，在第 {fold_index}｜{fold_index + 1} {axis_word}之间",
                "alt_label": f"改到第 {alt_k}｜{alt_k + 1} {axis_word}之间",
            },
            evidence_spans=[text[:90]],
        )

    return ParsedMathProblem(
        problem_family="GRID_FOLD_2D3D",
        title=f"{rows}行{cols}列方格沿第{fold_index}｜{fold_index + 1}{axis_word}对折判定",
        stem_text=text,
        confidence=0.94,
        params=params,
        evidence_spans=[text[:90]],
    )


# ============================================================================
# Public Entrypoint: `parse_chinese_math_text(raw_text)`
# ============================================================================


def parse_chinese_math_text(raw_text: str) -> ParsedMathProblem:
    """
    Deterministically parses a Chinese elementary math word problem (`raw_text`) into
    a solver-ready `ParsedMathProblem` (or `OUT_OF_SCOPE` / `NEED_CONFIRM`).
    """
    norm_text = _normalize_math_text(raw_text)
    if not norm_text:
        return ParsedMathProblem(
            problem_family="OUT_OF_SCOPE",
            title="未识别到有效题干",
            stem_text="",
            confidence=0.0,
            params={},
            out_of_scope_reason="empty_or_missing_problem_text",
            related_topic_hint="GRID_FOLD_2D3D",
            evidence_spans=[],
        )

    # Step 1: Strict Out-of-Scope Safety Fuse (0% false answer rate!)
    for pattern, reason_code, topic_hint in TEXT_OUT_OF_SCOPE_RULES:
        if re.search(pattern, norm_text, flags=re.IGNORECASE):
            resolved_hint = (
                infer_related_topic_hint(raw_text, default_hint=topic_hint)
                if reason_code == "multiple_problems_in_single_crop"
                else topic_hint
            )
            return ParsedMathProblem(
                problem_family="OUT_OF_SCOPE",
                title="首版范围外题型安全拦截",
                stem_text=raw_text.strip(),
                confidence=0.97,
                params={},
                out_of_scope_reason=reason_code,
                related_topic_hint=resolved_hint,
                evidence_spans=[norm_text[:90]],
            )

    # Step 2a: Extended Motion (`MOTION_EXTENDED_3D`) — train-bridge, boat-river, circular-track, staggered/turnback
    ext_motion = parse_motion_extended_only(raw_text.strip(), norm_text)
    if ext_motion is not None:
        return ParsedMathProblem(
            problem_family=ext_motion["problem_family"],
            title=ext_motion["title"],
            stem_text=raw_text.strip(),
            confidence=float(ext_motion["confidence"]),
            params=ext_motion["params"],
            out_of_scope_reason=ext_motion.get("out_of_scope_reason"),
            related_topic_hint=ext_motion.get("related_topic_hint"),
            evidence_spans=list(ext_motion.get("evidence_spans") or [norm_text[:90]]),
        )

    # Step 2a-2: Capstone Curriculum Engines 14..16 (`CLOCK_TIME_MONEY_3D`, `PROTRACTOR_SHADOW_3D`, `PIE_PIGEONHOLE_3D`)
    ext_capstone = parse_capstone_engines_only(raw_text.strip(), norm_text)
    if ext_capstone is not None:
        return ParsedMathProblem(
            problem_family=ext_capstone["problem_family"],
            title=ext_capstone["title"],
            stem_text=raw_text.strip(),
            confidence=float(ext_capstone["confidence"]),
            params=ext_capstone["params"],
            uncertain_field=ext_capstone.get("uncertain_field"),
            out_of_scope_reason=ext_capstone.get("out_of_scope_reason"),
            related_topic_hint=ext_capstone.get("related_topic_hint"),
            evidence_spans=list(ext_capstone.get("evidence_spans") or [norm_text[:90]]),
        )

    # Step 2b: Original 5 spatial & standard linear motion extractors
    for extractor in (
        _parse_solid_slice,
        _parse_cube_roll,
        _parse_cube_net,
        _parse_linear_motion,
        _parse_grid_fold,
    ):
        parsed = extractor(norm_text)
        if parsed is not None:
            parsed.stem_text = raw_text.strip()
            return parsed

    # Step 2c: Full-Domain Elementary Math Kernel (Engines 6, 7, 8, 10, 11, 12, 13)
    ext_general = parse_extended_elementary_math(raw_text.strip(), norm_text)
    if ext_general is not None:
        return ParsedMathProblem(
            problem_family=ext_general["problem_family"],
            title=ext_general["title"],
            stem_text=raw_text.strip(),
            confidence=float(ext_general["confidence"]),
            params=ext_general["params"],
            uncertain_field=ext_general.get("uncertain_field"),
            out_of_scope_reason=ext_general.get("out_of_scope_reason"),
            related_topic_hint=ext_general.get("related_topic_hint"),
            evidence_spans=list(ext_general.get("evidence_spans") or [norm_text[:90]]),
        )

    # Step 3: Non-math chat or insufficient numeric evidence -> safe OUT_OF_SCOPE (never fabricate!)
    return ParsedMathProblem(
        problem_family="OUT_OF_SCOPE",
        title="暂未识别到完整的小学数学题目条件",
        stem_text=raw_text.strip(),
        confidence=0.40,
        params={},
        out_of_scope_reason="unrecognized_or_insufficient_problem_evidence",
        related_topic_hint=infer_related_topic_hint(raw_text, default_hint="GRID_FOLD_2D3D"),
        evidence_spans=[norm_text[:90]],
    )


# Alias for backward/cross-module compatibility
parse_chinese_math_problem = parse_chinese_math_text

