from __future__ import annotations

"""Creative SDK inventory. Names and modes mirror the parameterized renderers."""

from typing import Sequence

PRIMITIVES = {
    "object_cluster": ("实物、钱币和点阵分组", "queue_group,currency_coins"),
    "segment_bar": ("比较线段与盈亏关系", "sum_diff,surplus_deficit"),
    "fraction_pie_grid": ("等分圆与网格", ""),
    "number_line_shape_2d": ("数轴跳格与平面拼合", "polygon_merge,number_line_jump"),
    "formula_stack": ("逐步显隐算式", ""),
    "interaction_gate": ("课堂选项互动", ""),
    "vertical_calc_grid": ("数位竖式", "long_div,carry_add,short_div"),
    "measure_dial": ("天平与表盘", "equation_balance,clock_elapsed"),
    "chart_bar_line": ("条形与折线统计", "bar_average,line_trend"),
    "number_bond_tree": ("数的分合", ""),
    "relation_graph_venn": ("二部连线与集合交叠", "venn_overlap,bipartite_match"),
    "coord_grid_plane": ("方格旋转与方位", "grid_rotate,compass_bearing"),
    "matrix_grid_board": ("二维数表", ""),
    "solid_voxel_3d": ("体素三视图与展开", "voxel_3views,cylinder_unroll"),
    "place_value_abacus": ("计数器与位值", ""),
    "vertical_calc_advanced": ("退位、错位乘、小数竖式", "sub_borrow,mul_indent,decimal_align"),
    "clever_calc_visualizer": ("简便运算可视化", "pair_arch,distributive_rect"),
    "hundred_grid_percent": ("百格分数小数百分数", ""),
    "proportion_graph": ("正反比例关系图", "direct_line,inverse_curve"),
    "solid_cross_section": ("立体截面", "cylinder_cuts,cut_add_faces"),
    "protractor_angle": ("量角器", "acute_65_measure"),
    "polygon_area_derive": ("平面面积割补", "parallelogram_cut,triangle_double"),
    "circle_sector_rect": ("圆扇形拼合", "sector_12_interlock"),
    "volume_water_displace": ("排水与容积", "stone_displace,cone_to_cylinder"),
    "symmetry_and_translate": ("轴对称和平移", "axial_symmetry,grid_translate"),
    "ruler_and_cm2_measure": ("尺与面积格", "broken_ruler,cm2_grid_sheet"),
    "mass_and_liquid_kit": ("秤与量杯", "spring_scale_kg,beaker_ml_liter"),
    "unit_stair_converter": ("单位进率阶梯", "length_stair,area_mass_stair"),
    "stat_table_and_pie": ("复式表和扇形图", "cross_table,sector_pie"),
    "probability_spinner_bag": ("转盘与摸球", "spinner_and_bag"),
    "pattern_cycle_gnomon": ("周期分组与点阵规律", "periodic_group,square_gnomon"),
    "criteria_Partition_bins": ("多标准分类", ""),
    "interval_boundary_ruler": ("间隔与端点", "both_ends,neither_or_loop"),
    "dual_motion_track": ("双动点轨迹", "meet_opposite,chase_same_dir"),
    "logic_exclusion_matrix": ("真值排除矩阵", ""),
    "solid_revolution_3d": ("旋转成体", "rect_to_cylinder,tri_to_cone"),
    "ray_sight_occlusion_2d": ("视线与遮挡", "blind_zone_ray,lamp_shadow_len"),
    "fraction_cross_and_make10": ("交叉网格与凑十", "fraction_mul_grid,make_ten_add"),
    "thermometer_and_set_square": ("温度计与三角尺", "zero_thermometer,set_square_angles"),
    "parallel_gantt_flow": ("并发工序甘特流", ""),
}

assert len(PRIMITIVES) == 40

SCENE_CONTRACT = """sceneArtifact.tier="tier1_ir"；sceneTree 是平面对象，必须有 primitiveId、
subMode（有子模式时）、primitiveConfig（object_cluster 兼容 clusterConfig）、knownPills、formulas。
dataBindings 为 {语义名:"$sol.entities.<key>"}。所有代表题目真实数量、长度、人数、
周期、速度、分母分子、比率、结果的字段必须使用完整的 "$sol.entities.<key>"，
不得手写数字或复制样例值。先检查 verifiedSolution.entities 中确实有该键；缺键不得猜测。
primitiveConfig 必须至少包含一个完整的 "$sol.entities.<key>" 核心数量引用；禁止整个配置只写字面量。
primitiveConfig 中任意层级的动画条目加 "cueId":"c1"，必须指向 AVScript 的真实 cue；
后端递归回填真实语音 startMs/endMs，首项 startMs=0。公式行必须加 cueId，
后端据真实音频回填 unlockMs，结论行在视觉动作后解锁。不要猜毫秒时间。
所有标注回调字段（topStatusAt、bottomSummaryAt、rightCaptionAt、pairBadgeFormatter 等）
写普通字符串，可用 {0}、{1} 表示函数入参；不能输出 JS 函数。
knownPills 最多 3 条；formulas 必须有 2–3 行递进推导，包含关键推导式与最终等式，不能只给一行已知条件；最多 4 行，每行形如
{cueId:"c2",prefix:"观察：",tokens:[{text:"$sol.entities.count",color:"#2563EB",group:"quantity",pill:true}]}。
interactionGates 每项含 gateId、cueId、prompt、2–3 options、correctOptionIndex、gentleHint。
首帧只显示题干已知，不放答案或等号结论。以下模板字段名与真实渲染器接口一致：

object_cluster/queue_group: {mode:"queue_group",segments:[{key:"a",cueId:"c1",count:"$sol.entities.countA",labelText:"甲组",labelPlacement:"topLeft",color:"#2563EB"}],convergeStartMs:0,convergeEndMs:0,totalGroupKey:"all"}；队列各不重叠分段（含主角）count 总和必须等于已验证队伍总人数，不能只画含主角的名次或一部分队员；表达交叠可改用 relation_graph_venn/venn_overlap。currency_coins 改为 rows:[{key:"a",cueId:"c1",shape:"coin",faceLabel:"一元",count:"$sol.entities.coinCount",subtotalLabel:"小计",color:"#2563EB",fillColor:"#DBEAFE"}],summaryLabel:"合计"。排队重叠/包含排除必须使用 object_cluster 或 relation_graph_venn，严禁误用 interval_boundary_ruler。
segment_bar/sum_diff: {mode:"sum_diff",baseValue:"$sol.entities.base",diffValue:"$sol.entities.diff",totalValue:"$sol.entities.total",remainEqualSum:"$sol.entities.equalSum",labelA:"甲",labelB:"乙",unitSuffix:"个",diffMarkLabel:"差",diffDetachedLabel:"移走差额",equalResolvedLabel:"同样多",groupKeys:{base:"base",diff:"diff",total:"total"},cueId:"c1"}；surplus_deficit: {mode:"surplus_deficit",labelPlanA:"方案甲",labelPlanB:"方案乙",planABarText:"$sol.entities.planA",planBBarText:"$sol.entities.planB",surplusTag:"$sol.entities.surplus",deficitTag:"$sol.entities.deficit",topStatusAt:"比较两方案",bottomConclusionAt:"求出差额",groupKeys:{surplus:"a",deficit:"b",totalGap:"gap",recipients:"n"},cueId:"c1"}。
segment_bar 多条比较可用 {mode:"sum_diff",bars:[{label:"甲",value:"$sol.entities.amountA",cueId:"c1"},{label:"乙",value:"$sol.entities.amountB",cueId:"c2"},{label:"丙",value:"$sol.entities.amountC",cueId:"c3"}]}；bars 为 2–8 项对象数组，value:number 绑定，逐项 cue 驱动显隐。不得补画未在配置中出现的条。
fraction_pie_grid: {totalParts:"$sol.entities.denominator",removedParts:"$sol.entities.numerator",remainParts:"$sol.entities.remainingParts",removedLegendText:"已取走",remainLegendText:"剩余",groupKeys:{whole:"whole",removed:"removed",remain:"remain"},cueId:"c1"}。totalParts 必须为 2..16 的明确整体份数，removedParts/remainParts 均须为正且互补；多步倒推、逆向还原优先 number_bond_tree（nodes 链）或 segment_bar（多段条形），禁止把 20 等份圆饼用于多步倒推。
number_line_shape_2d/polygon_merge: {mode:"polygon_merge",sideLengthLabel:"$sol.entities.sideLength",outerEdgeCount:"$sol.entities.outerEdges",initialPromptText:"先看原图",seamHiddenText:"拼合边不计",tracingProgressTemplate:"第{0}/{1}条边",tracedCompleteText:"描完外边",cueId:"c1"}；outerEdgeCount 是外围单位边条数 3..12，必须满足它乘以边长等于已验证周长，不能绑成长方形的长或周长值。number_line_jump: {mode:"number_line_jump",minTick:"$sol.entities.minTick",maxTick:"$sol.entities.maxTick",meetingTick:"$sol.entities.meetingTick",tracks:[{id:"a",startTick:"$sol.entities.startA",stepDelta:"$sol.entities.stepA",hopCount:"$sol.entities.hops",color:"#2563EB",stepBadge:"甲",groupKey:"a"}],topStatusAt:"逐格推进",bottomSummaryText:"观察终点",cueId:"c1"}。
interval_boundary_ruler/both_ends: {mode:"both_ends",intervalCount:"$sol.entities.intervalCount",unitLengthLabel:"$sol.entities.unitLength",pairBadgeFormatter:"第{0}段",closingBadgeText:"终点",nodeLabelFormatter:"第{0}点",segmentColors:["#2563EB"],topStatusAt:"逐段配对",bottomSummaryAt:"再数端点",cueId:"c1"}；neither_or_loop: {mode:"neither_or_loop",intervalCount:"$sol.entities.intervalCount",boundaryBlockLabel:"边界",openInteriorTitle:"不含端点",openFormulaBadge:"$sol.entities.interiorCount",closedLoopTitle:"闭合环",closedFormulaBadge:"$sol.entities.loopCount",segmentColors:["#2563EB"],topStatusAt:"观察端点",bottomSummaryAt:"核对配对",cueId:"c1"}。
dual_motion_track/meet_opposite: {mode:"meet_opposite",totalDistance:"$sol.entities.distance",leftRate:"$sol.entities.speedA",rightRate:"$sol.entities.speedB",stepCount:"$sol.entities.meetTime",leftVectorBadge:"甲",rightVectorBadge:"乙",convergeFlagBadge:"相遇",distanceUnitSuffix:"米",topStatusAt:"双向推进",bottomSummaryAt:"核对路程",cueId:"c1"}；chase_same_dir: {mode:"chase_same_dir",totalTrackScale:"$sol.entities.trackScale",initialGap:"$sol.entities.gap",fastRate:"$sol.entities.fastRate",slowRate:"$sol.entities.slowRate",stepCount:"$sol.entities.catchTime",fastLaneBadge:"快",slowLaneBadge:"慢",initialGapBadge:"初始差",catchUpBadge:"追上",distanceUnitSuffix:"米",topStatusAt:"同向推进",bottomSummaryAt:"核对速度差",cueId:"c1"}。
pattern_cycle_gnomon/periodic_group: {mode:"periodic_group",totalCount:"$sol.entities.targetIndex",cycleStates:"$sol.entities.cycleStates",legendPrefix:"周期",groupTagFormatter:"第{0}组",remainderGroupTag:"余数组",targetCalloutText:"目标位置",topStatusAt:"逐组推进",bottomSummaryAt:"看余数",cueId:"c1"}；现有 BTP entities 仅允许 number/string，因此 cycleStates 实体值须为真实序列的 JSON 数组字符串（如 "[\"蓝\",\"红\"]"），渲染器可信解析为数组；不能虚构颜色序列。square_gnomon: {mode:"square_gnomon",gridOrder:"$sol.entities.order",layers:[{layerIndex:"$sol.entities.layer",color:"#2563EB",bgTint:"#DBEAFE",deltaBadge:"新增",squareBadge:"方阵",cueId:"c1"}],topStatusAt:"逐层添点",bottomSummaryAt:"观察总数"}。
relation_graph_venn/venn_overlap: {mode:"venn_overlap",leftSetTitle:"甲",rightSetTitle:"乙",intersectionTitle:"两者都有",leftTotal:"$sol.entities.leftTotal",rightTotal:"$sol.entities.rightTotal",overlapCount:"$sol.entities.overlap",unitSuffix:"人",topStatusAt:"观察交叠",bottomSummaryText:"去重计数",cueId:"c1"}；bipartite_match: {mode:"bipartite_match",topNodes:"$sol.entities.topNodes",bottomNodes:"$sol.entities.bottomNodes",bundleColors:["#2563EB"],topStatusAt:"逐条连线",bottomSummaryText:"统计搭配",cueId:"c1"}。
number_bond_tree: 任意多步链优先 {nodes:[{value:"$sol.entities.node0",cueId:"c1"},{value:"$sol.entities.node1",cueId:"c2"}],mode:"forward"或"reverse"}；传统分合树可用 {minuend:"$sol.entities.minuend",subtrahend:"$sol.entities.subtrahend",splitTen:"$sol.entities.splitTen",splitOnes:"$sol.entities.splitOnes",tenDiff:"$sol.entities.tenDiff",finalResult:"$sol.entities.result",rightCaptionAt:"逆向核对",cueId:"c1"}。
其他参数化图元同样使用 primitiveConfig：vertical_calc_grid、vertical_calc_advanced、measure_dial、chart_bar_line、polygon_area_derive、volume_water_displace、unit_stair_converter、parallel_gantt_flow 等；字段名以各图元 Config 接口为准，核心数量全部绑定 entities，样式颜色可用默认值。若实体不足以填写真实数学参数，安全降级为已验证图文。"""

EXTRA_CONFIG_CONTRACT = """
以下八类也直接透传到对应 render* 的 Config。示例中 $sol 引用经解析后须得到指定类型；
string 字段可填真实题意标签，topStatusAt 等回调只填 string。每个配置都要加 cueId:string。
vertical_calc_grid/carry_add: {mode:"carry_add",augendTens:"$sol.entities.augendTens",augendOnes:"$sol.entities.augendOnes",addendTens:"$sol.entities.addendTens",addendOnes:"$sol.entities.addendOnes",carryValue:"$sol.entities.carry",resultTens:"$sol.entities.resultTens",resultOnes:"$sol.entities.resultOnes",bundleBadgeText:"进位",bottomCaptionAt:"逐位相加",cueId:"c1"}。全部数位字段解析为 number；long_div 字段为 dividendTens,dividendOnes,divisor,quotientTens,firstProduct,firstRemainder,combinedSubDividend,quotientOnes,secondProductTens,secondProductOnes,finalRemainder:number 引用，stepCallouts:{maskAndTryTens,subAndCheckRem,elevatorDropOnes,finalQuotientRem}:string，verifySummaryText:string；short_div 字段 numA,numB,factor1,midA,midB,factor2,coprimeA,coprimeB,gcdValue,lcmValue:number 引用，gcdCardText,lcmCardText:string。
vertical_calc_advanced/decimal_align: {mode:"decimal_align",placeHeaders:["个",".","十分","百分"],augendWhole:"$sol.entities.augendWhole",augendTenths:"$sol.entities.augendTenths",paddedHundredths:"$sol.entities.paddedHundredths",addendWhole:"$sol.entities.addendWhole",addendTenths:"$sol.entities.addendTenths",addendHundredths:"$sol.entities.addendHundredths",carryOnes:"$sol.entities.carryOnes",resultWhole:"$sol.entities.resultWhole",resultTenths:"$sol.entities.resultTenths",resultHundredths:"$sol.entities.resultHundredths",sideCard1TextAt:"对齐数位",sideCard2TextAt:"逐位运算",topStatusAt:"看小数点",bottomSummaryText:"核对结果",cueId:"c1"}。数位字段为 number；sub_borrow 与 mul_indent 需按原语 Config 提供 number 数位数组、每位进退位状态与同样三条文字回调。
measure_dial/clock_elapsed: {mode:"clock_elapsed",startHour:"$sol.entities.startHour",startMinute:"$sol.entities.startMinute",firstSweepMinutes:"$sol.entities.firstSweep",secondSweepMinutes:"$sol.entities.secondSweep",step1CardText:"跨整点前",step2CardText:"跨整点后",topStatusAt:"表盘推进",bottomSummaryText:"求总时长",cueId:"c1"}。四个时间量为 number；equation_balance 则为 unknownSymbol:string,unknownCount:number 引用,initialRightTotalLabel,deductValueLabel,remainingTotalLabel,singleShareLabel,bottomConclusionText:string,topStatusAt:string。
chart_bar_line/line_trend: {mode:"line_trend",xLabels:"$sol.entities.xLabels",upperSeries:"$sol.entities.upperSeries",lowerSeries:"$sol.entities.lowerSeries",upperName:"甲",lowerName:"乙",minY:"$sol.entities.minY",maxY:"$sol.entities.maxY",focusIndex:"$sol.entities.focusIndex",deltaBadgeText:"差值",topStatusAt:"读两条折线",bottomSummaryText:"比较同一横坐标",cueId:"c1"}。三数组解析为 string[]/number[]/number[]，轴界和焦点为 number；bar_average 需 barValues:number[],barLabels:string[],targetMean,maxAxisValue:number，transfers:{fromCol,fromUnitIndex,toCol,toUnitIndex:number}[],meanLineBadge,topStatusAt,bottomSummaryText:string。
polygon_area_derive/parallelogram_cut: {mode:"parallelogram_cut",baseValue:"$sol.entities.base",heightValue:"$sol.entities.height",baseLabel:"底",heightLabel:"高",rectDimLabel:"拼成长方形",topStatusAt:"沿高剪拼",bottomSummaryText:"面积守恒",cueId:"c1"}。baseValue,heightValue:number；triangle_double 还需 halfRuleLabel:string。
volume_water_displace/stone_displace: {mode:"stone_displace",lengthCm:"$sol.entities.length",widthCm:"$sol.entities.width",tankHeightCm:"$sol.entities.tankHeight",initialWaterCm:"$sol.entities.initialHeight",finalWaterCm:"$sol.entities.finalHeight",baseDimLabel:"底面",riseHeightLabel:"上升",volumeResultLabel:"排开体积",topStatusAt:"观察水位",bottomSummaryText:"底面积乘上升高度",cueId:"c1"}。五个尺寸为 number；cone_to_cylinder 使用 coneLabel,cylinderLabel,equalBaseHeightLabel,pourFormulaLabel,topStatusAt,bottomSummaryText:string。
unit_stair_converter/length_stair: {mode:"length_stair",units:["米","分米","厘米"],stepRateBadge:"进率十",fromIndex:"$sol.entities.fromIndex",toIndex:"$sol.entities.toIndex",hopSummaryLabel:"跨级",digits:"$sol.entities.digits",dotFromSlot:"$sol.entities.dotFrom",dotToSlot:"$sol.entities.dotTo",finalResultBadge:"$sol.entities.result",topStatusAt:"数单位阶梯",bottomSummaryText:"核对小数点",cueId:"c1"}。units,digits:string[]，四个索引/槽位:number；其余为 string。
parallel_gantt_flow: {tasks:[{id:"a",label:"准备",shortLabel:"备",duration:"$sol.entities.durationA",color:"#2563EB",softBg:"#DBEAFE",laneRole:"prep",groupKey:"a"},{id:"b",label:"主流程",shortLabel:"主",duration:"$sol.entities.durationB",color:"#059669",softBg:"#D1FAE5",laneRole:"main",groupKey:"b"}],unitLabel:"分钟",serialTotal:"$sol.entities.serialTotal",parallelTotal:"$sol.entities.parallelTotal",topBannerInitial:"顺序安排",topBannerMoving:"允许并行",topBannerOptimized:"完成",botBannerText:"比较耗时",cueId:"c1"}。tasks 为对象数组，duration/serialTotal/parallelTotal:number，其余 string；laneRole 只能 prep/main/parallel。
"""


def catalog_prompt() -> str:
    rows = [f"- {name}: {description}; subMode={modes or '默认'}"
            for name, (description, modes) in PRIMITIVES.items()]
    return "40 个标准图元及真实子模式：\n" + "\n".join(rows) + "\n" + SCENE_CONTRACT + EXTRA_CONFIG_CONTRACT


CONTRACT_VERSION = "catalog-v31-m4-1"
PRIMITIVE_INDEX_BLOCK = "40 个标准图元及真实子模式：\n" + "\n".join(
    f"- {name}: {description}; subMode={modes or '默认'}"
    for name, (description, modes) in PRIMITIVES.items()
)
GLOBAL_SCENE_SAFETY_CONTRACT = SCENE_CONTRACT.split("\nobject_cluster/queue_group:", 1)[0]


def _field_specs() -> dict[str, str]:
    """Keep renderer field examples beside their original, stable contracts."""
    specs: dict[str, list[str]] = {name: [] for name in PRIMITIVES}
    for contract in (SCENE_CONTRACT, EXTRA_CONFIG_CONTRACT):
        for line in contract.splitlines():
            name = line.split("/", 1)[0].split(":", 1)[0].split(" ", 1)[0]
            if name in specs and (line.startswith(name + "/") or line.startswith(name + ":")
                                  or line.startswith(name + " ")):
                specs[name].append(line)
    # The existing contract delegates these renderers to their Config interface.
    # State that delegation explicitly instead of inventing unverified field names.
    for name, lines in specs.items():
        if not lines:
            lines.append(f"{name}: 按该图元真实 Config 接口填写字段；核心数学量绑定 $sol.entities.<key>，每个动画条目填写真实 cueId。")
    return {name: "\n".join(lines) for name, lines in specs.items()}


PRIMITIVE_FIELD_SPECS: dict[str, str] = _field_specs()
RELATED_PRIMITIVES: dict[str, tuple[str, ...]] = {
    "relation_graph_venn": ("object_cluster",),
    "object_cluster": ("relation_graph_venn", "segment_bar"),
    "segment_bar": ("number_bond_tree", "fraction_pie_grid"),
    "interval_boundary_ruler": ("object_cluster", "number_line_shape_2d"),
    "number_line_shape_2d": ("polygon_area_derive", "interval_boundary_ruler"),
    "fraction_pie_grid": ("number_bond_tree", "segment_bar"),
    "number_bond_tree": ("segment_bar", "fraction_pie_grid"),
    "dual_motion_track": ("number_line_shape_2d",),
    "pattern_cycle_gnomon": ("object_cluster", "matrix_grid_board"),
    "vertical_calc_grid": ("vertical_calc_advanced",),
    "vertical_calc_advanced": ("vertical_calc_grid",),
    "chart_bar_line": ("stat_table_and_pie",),
    "polygon_area_derive": ("number_line_shape_2d",),
    "volume_water_displace": ("solid_cross_section",),
    "unit_stair_converter": ("ruler_and_cm2_measure",),
    "parallel_gantt_flow": ("dual_motion_track",),
}


def pedagogy_catalog_prompt() -> str:
    return (PRIMITIVE_INDEX_BLOCK
            + "\n选能直观呈现核心数学关系的图元；排队重叠优先 relation_graph_venn 或 object_cluster；"
            "剪拼周长 polygon_merge 的 outerEdgeCount 是外围边条数；"
            "多步逆推优先 number_bond_tree 或 segment_bar。")


def focused_scene_catalog_prompt(primary_primitive: str | None = None,
                                 extra_primitives: Sequence[str] = ()) -> str:
    if primary_primitive not in PRIMITIVES:
        return catalog_prompt()
    names = dict.fromkeys((primary_primitive, *RELATED_PRIMITIVES.get(primary_primitive, ()),
                           *extra_primitives))
    fields = "\n".join(PRIMITIVE_FIELD_SPECS[name] for name in names if name in PRIMITIVES)
    return (PRIMITIVE_INDEX_BLOCK + "\n" + GLOBAL_SCENE_SAFETY_CONTRACT
            + "\n若你结合已生成剧本后判断另一标准图元更能直观呈现算理，允许自主改选其他合法 primitiveId，并严格按该图元 Config 字段使用 `$sol.entities.<key>` 绑定。"
            + "\n按需图元 Config 字段契约：\n" + fields)
