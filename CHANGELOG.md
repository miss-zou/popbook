# Changelog

All notable changes to **Popbook / Bivvia** are documented in this file.

## [v3.1.17] - 2026-12-08

### V3.1 根治 `object_cluster` (`currency_coins`) 多同值实体绑定 `UNBOUND_SCENE_COUNT` 与前端缺省渲染兜底
- **`object_cluster` 语义择优实体绑定与零幻觉守卫（`server/av_director_v31/orchestrator.py` / `server/av_director_v31/gates.py`）**：
  - 新增 `_repair_object_cluster_config` 并在 `_scene_shape` 中对 `primitiveConfig` / `clusterConfig` 生效，自动对齐 `mode` 与 `rows`/`segments` 字段，对同值多实体（如 `yuan_part=1`、`jiao_part=1`、`fen_part=1`）按货币/长度中英拼音语义加权与未用优先精准绑定 `row["count"]`；仅允许绑定已有同值整数实体或题干明示整数，幻觉数字（如 `count: 99`）一律保持未绑定交由 G3 严格拦截 `UNBOUND_SCENE_COUNT`。
  - 在 `gates.py` 兼容 `config.get("mode") or mode` 判断 `object_cluster` 数组键与总人数校验，并在 `repair_artifact` 的 `rule` 中补充 `object_cluster` 严禁裸数字 `count` 的指引。
- **前端 `currency_coins` / `queue_group` 缺省展示字段兜底（`src/core/creativeSdk/declarativeRenderer.ts`）**：在 `adaptPrimitiveConfig` 为 `currency_coins` 补齐 `segments → rows` 迁移、`summaryLabel`、`key`、`shape`、`faceLabel`、`subtotalLabel`、`color`/`fillColor`，为 `queue_group` 补齐 `key`/`labelText`，杜绝缺省标签渲染异常或 `"undefined"`。
- **前后端回归单测（`server/test_av_director_v31.py` / `src/core/creativeSdk/declarativeRenderer.test.ts`）**：新增 `1.11元` 多同值实体 `G1`–`G5-Fast` 全绿、幻觉计数 `99` 拒绝 `UNBOUND_SCENE_COUNT` 及前端缺省字段安全渲染单测。

## [v3.1.16] - 2026-12-08

### V3.1 双问口播长度预算、场景 `dataBindings`/`knownPills` 确定性对齐与 G3 诊断透传
- **双问教材题口播长度上限调整（`server/av_director_v31/director.py`）**：将 `MAX_SPOKEN_CHARS` 由 `380` 放宽至 `560`（保持 `MIN_SPOKEN_CHARS = 100` 及超 `560` 字严格触发 `INVALID_AV_SCRIPT_LENGTH`），消除《1.11元与1.11米》等双问教材题自然展开讲解被误判过长的问题。
- **场景 `knownPills` / `$sol.<key>` 简写 / 顶层 `dataBindings` 确定性对齐（`server/av_director_v31/orchestrator.py`）**：
  - `_scene_shape` 在 `knownPills` 缺失 `text` 时依次兼容 `label`/`title`（可选拼接 `value`）与 `content`，绝不截断条数（`>3` 条仍交由 G4-Lite 严格拦截 `ZONE_DENSITY_EXCEEDED`）。
  - 对 `sceneTree` 中真实存在于 `verifiedSolution.entities` 且非原型链键的合法简写 `$sol.<key>` 自动补全为 `$sol.entities.<key>`，对不在 `entities` 中的非法引用（如 `$sol.finalAnswer.value`、`$sol.entities.ghost_key`）原样保留交由 G3 拦截。
  - 将顶层 `dataBindings` 对齐 `verifiedSolution.entities`：规范化裸键名/简写/可绑定数值，过滤原型链键与无法映射的描述性冗余条目，并补齐 `sceneTree` 已引用的合法实体登记；同时在 `repair_artifact` 的 `rule` 中补充 `INVALID_DATA_BINDING` / `UNBOUND_SCENE_COUNT` / `ZONE_DENSITY_EXCEEDED` 修复指引。
- **G3 门禁诊断透传与树级畸形 `$sol` 守卫（`server/av_director_v31/gates.py`）**：在不放宽任何门禁校验的前提下，为 `INVALID_DATA_BINDING`、`MISSING_PRIMITIVE_FIELD`、`UNBOUND_SCENE_COUNT`、`INVALID_SUBMODE`、`UNKNOWN_PRIMITIVE_ID` 填充清晰的 `actual` 与 `expected` 诊断透传给自动修复器，并在 `server/test_av_director_v31.py` 补充全套正负向回归单测。

## [v3.1.15] - 2026-12-08

### V3.1 题首题号安全清洗、不变量闭合诊断增强与 LLM `<cue>` 标记确定性前置净化
- **拍题题首题号安全剥离（`server/api.py`）**：在 `_clean_v31_scanned_stem` 中新增 `1..20` 练习卷/教材题首题号前缀剥离（如 `"1. 妈妈烤了 15 块曲奇饼干"`、`"2、有多少人"`、`"1.利用附图1"`），同时严格保留小数开头（`"1.11元是什么意思？"`、`"3.5 + 1.2 = ?"`、`"0.5米"`）与整数数量开头（`"12个苹果平均分给3个小朋友"`）。
- **不变量闭合报错诊断与 IR 契约强化（`server/solution_engine/rational_solver.py` / `server/solution_engine/formalizer.py`）**：`solve_ir` 在不变量闭合失败时保留 `"invariant closure failed"` 前缀并附带首个失败不变量与当前环境取值摘要；在 `_JSON_CONTRACT` 与 `build_ir_repair_prompt` 中明确禁止在 `let_bindings` 中硬编码待求量猜测数值，要求改为引用已知量的算术表达式或线性方程求解。
- **LLM `<cue>` 标记确定性前置净化与 G1 诊断透传（`server/av_director_v31/director.py` / `server/av_director_v31/orchestrator.py`）**：
  - 新增 `_sanitize_llm_cue_markup` 并在 `director.py` 及 `orchestrator.py` 修复后链路复用：将数字间比较符 `<`/`>` 转为中文 `"小于"`/`"大于"`，剥离合法 `<cue id="...">` 标签的多余属性并将空区间 `<cue id="cN"> </cue>` 转为合法瞬时锚点 `<cue id="cN"/>`（绝不自动补全未闭合 `<cue>` 标签，保持 G1 严格兜底）。
  - 在 `orchestrator.py:_precheck` 与 `generate` 修复分支补齐 `segmentId`、详细 `actual` 诊断信息、G1 cue 修复指引及修复后 `displaySubtitles` 再清洗。

## [v3.1.14] - 2026-12-08

### V3.1 G2 LaTeX/小数展开与设问尾缀兼容、修复指引增强及 Path B 部署配置升级
- **G2 校验支持 LaTeX 算式归一化与精确教学尾缀（`server/g2_math_checker.py` / `server/test_g2_math_checker.py`）**：
  - 在 `_norm` 中增加 `\frac{a}{b}` → `(a/b)`、`\times`/`\cdot` → `×`、`\div` → `÷` 及非 `$sol.` 的 `$` 定界符清理，使 `$1.11 = 1 + \frac{1}{10} + \frac{1}{100}$`、`$2 \times 7 = 14$` 等合法 LaTeX 等式被真实求值校验（错误 LaTeX 等式仍严格拦截）。
  - 统一 `_equality_matches` 的 `end_pos` 精确锚定，并新增 `_has_valid_socratic_tail` / `_has_valid_verbal_math_tail`（配合 `_SOCRATIC_TAIL_RE` / `_VERBAL_MATH_TAIL_RE`、括号配对与同分句禁含等号校验），在严格校验前缀算式合法性（含除零与语法错误拦截）的前提下，精准放行 `1.11 = 1 + ？`、`10 = 6 + ( )`、`10 = 6 + （？）`、`1.11 = 1 + 十分之一 + 百分之一`、`1.11 = 1 + 零点一 + 零点零一`、`1.11 = 1 + 一角 + 一分` 等教学设问与中文小数/单位展开式；裸悬空运算符、错等式、除零算式、未配对括号、同分句续接等号链（如 `1 + 1 = 2 + ？ = 999`）与非数学尾缀（如 `3 + 4 = 7 + 苹果`）仍严格触发 `MATH_EQUATION_INVALID`。
- **自动修复指引与 IR 闭合修复提示增强（`server/av_director_v31/orchestrator.py` / `server/solution_engine/formalizer.py`）**：
  - 在 `repair_artifact` 规则中扩展悬空运算符（`+ - × ÷ * /`）结尾的定向改写说明；在 `build_ir_repair_prompt` 中补充 `invariant closure failed` 逐条核验指引，避免将总数误赋给单份变量。
- **部署脚本 Path B 默认模型升级（`deploy/deploy_tencent_ubuntu.sh`）**：将 `v31` 部署环境中的 `BIVVIA_PATH_B_MODEL` 由 `qwen-plus` 统一升级为 `qwen4-max`。

## [v3.1.13] - 2026-12-08

### V3.1 双路求解纯常量折叠、离散计数近义量词对齐与 `uncertain` 防毒化缓存
- **双路求解器仿射纯常量折叠（`server/solution_engine/rational_solver.py`）**：在 `_affine` 中补齐纯常量 `ast.FloorDiv`（`//`）、`ast.Mod`（`%`）以及 `Fraction` / `abs` / `min` / `max` / `mod` / `gcd` / `lcm` / `union_count` 的精确有理数纯常量折叠，根治实拍简单除法题（如 `15 ÷ 3 = 5`）因方程或绑定引用 `total_cookies // num_plates` / `gcd(...)` 误抛 `not an affine expression` 的问题；含未知数的非线性调用（如 `x // 3`、`abs(x)`）及除零/非法参数仍严格拒绝。
- **离散计数近义量词扩充与双量纲兼容（`server/solution_engine/units.py`）**：将 `"count"` 近义量词表扩充至覆盖全部小学教材常见量词（含 `块`、`盘`、`袋`、`盒`、`箱`、`瓶`、`杯`、`碗`、`辆`、`份`、`组`、`行`、`列`、`排`、`队`、`道`、`题`、`次`、`轮` 等），同时保留 `"块"` 的 `("money", 100)` 与新增 `("count", 1)` 双量纲候选，与 `"分"` 的 `time` + `money` 机制完全一致。
- **消除 `uncertain` 毒化 `_warm` 缓存（`server/av_director_v31/orchestrator.py`）**：将 `_solution` 的 `_inflight` 升级为共享句柄 `holder = {"event", "result"}`，仅将 `status == "verified"` 的求解结果写入 `_warm` 缓存；并发跟随请求仍复用同一在途结果不重复求解，而单次偶发 `uncertain` 后点击「重新编排声画动画」立即真实重算。

## [v3.1.12] - 2026-12-08

### V3.1 拍照识题直通快车道、前端点框透传 `stemHint` 与 40 图元全量精确字段契约
- **后端 V3.1 拍照识图直通快车道（`server/api.py`）**：新增 `_clean_v31_scanned_stem` 剥离翻拍屏幕混入的 `"3·秒开3D："` / `"秒开3D"` / `"点框讲题"` 等 UI 角标噪声；在 `BIVVIA_PIPELINE=v31` 下新增 `_try_v31_photo_ocr_solve` 经 `ModelGateway.understand_image`（默认 `qwen4-35b-a3b`）将实拍教材配图题/多小问框完整转写为自洽题干直通返回 `V31_VISION_STEM`（命中已发布精做题库时优先直返 `BANK_HIT`），绕开旧版 16 引擎规则熔断误杀，同时严格拦截非数学图片为 `FUSED_OUT_OF_SCOPE`（`non_math_image`）。
- **前端整页点框透传清洗后 `stemHint`（`src/core/apiClient.ts` / `src/App.tsx`）**：`CloudScanSolveInput` 新增 `stemHint?: string`，点框裁剪调用 `solveScanViaCloud` 时透传 `problem.stem_preview` 并在发往 `/api/v1/scan/solve` 前自动剥离屏幕 UI 角标噪声。
- **40 图元全量精确字段契约与 `hundred_grid_percent` 渲染安全兜底（`server/av_director_v31/catalog_prompt.py` / `src/core/creativeSdk/declarativeRenderer.ts`）**：补齐全部 40 个标准图元的真实 `Config` 字段契约（`PRIMITIVE_FIELD_SPECS` 零占位退回），明确 `hundred_grid_percent` 仅适用 `1..100` 格并引导多位小数/元角分优先选用 `object_cluster/currency_coins` 或 `place_value_abacus`；在 `adaptPrimitiveConfig` 为 `hundred_grid_percent`（含 `highlightRows` / 缺省字段）补充数值夹紧与非空字符串安全兜底，彻底杜绝 `"NaN%"` / `"undefined"` 污染画布。

## [v3.1.11] - 2026-12-07

### 修复前端防剧透契约误杀第 2 段序数词与大数子串（`ASSEMBLY_REJECTED`）
- **独立边界匹配与分段防剧透策略（`AvCompiledMultimodalStage.tsx`）**：新增 `matchesStandaloneCandidate` 独立数字边界校验，重构 `openingSubtitleLeaksAnswer`，区分首帧（`startMs <= 0`）与推演段（`0 < startMs < earlyCutoffMs`）并清洗序数词（如 `"第4轮"`），彻底消除因第 2 段序数词（`"第4轮"`）或大数包含个位数字（如 `"12"` 含 `"2"`）触发裸 `.includes()` 误报 `ASSEMBLY_REJECTED` 的问题，同时保持对首帧剧透及早期显式结论（如 `"所以答案 = 4"`）的严格拦截。
- **补充前端回归单测（`AvCompiledMultimodalStage.test.ts`）**：新增序数词放行、大数子串放行及首帧剧透/早期显式结论严格拦截回归用例。

### 强化拍照教材概念/小数题双路求解、小数/单位等价门禁兼容与前端分数实体解析
- **双路求解与超时收敛（`rational_solver.py` / `formalizer.py` / `orchestrator.py`）**：升级 `_expr_text` 对引号外含中文（含 `"1元1角1分"`、`"1元 + 1角 + 1分"` 等数字与中文混排）表达式做确定性字符串化，同时保留 `seq_at(["红", "黄"], 5)` 等合法表达式原样；在 `_JSON_CONTRACT` 明确教材概念/小数/单位意义题必须以精确数值配 `units.py` 标准单位作为 `answer.expression` 并禁止纯常数恒等式；将 `_solve` 单次超时由 `60s` 收敛至 `25s`、修复上限由 3 次收敛至 2 次。
- **门禁与导演提示词小数/单位等价兼容（`gates.py` / `prompts.py`）**：`_validate_primitive_config` 支持 `Fraction` 解析 `"111/100"` 等分数实体绑定避免误报 `INVALID_SCENE_COUNT`；`answer_leaks_for_context` 对题干已完整明示的目标量（含有限小数等价）首帧读题放行且仍严格拦截显式结论剧透；`G3: MISSING_FINAL_DERIVATION` 支持等式/结论右侧 `Fraction` 等值与 `same_quantity` 跨单位换算（如 `111 分 == 1.11 元`）；`scene_prompt` 对有限小数分数同步提示小数形式（如 `111/100（即小数 1.11）`）。
- **前端分数实体解析与小数题干防剧透（`solBinding.ts` / `AvCompiledMultimodalStage.tsx`）**：`resolveSolNumber` 新增 `"a/b"` 分数字符串解析杜绝 `SolBindingError`；`openingSubtitleLeaksAnswer` 扩展有限小数等价形式匹配题干目标量（首帧读题放行、显式结论如 `"答案是 1.11元"` 严格拦截），并补齐后端与前端全套回归单测。

## [v3.1.10] - 2026-12-07

### 修复 G2 校验误杀启发式设问算式（如 `4 + 4 + 4 = ？`）
- **精准放行等号后教学设问占位符（`g2_math_checker.py`）**：先对等号左侧表达式做严格求值（保留左式除零如 `5 ÷ 0 = ？` 与语法错误拦截），若等号右侧紧跟教学设问占位符（`?`/`？`/`几`/`多少`/`□`/`( )`/`（ ）`/`___`）则合法放行，同时保持对裸悬空等号（`3 + 4 = `）及错误等式（`4 + 4 + 4 = 10`）的严格拦截，根治启发式口播或板书设问导致整课被 `G2: MATH_EQUATION_INVALID` 误杀退回静态讲义卡的问题。
- **补充自动修复指引与回归单测（`orchestrator.py` / `test_g2_math_checker.py`）**：在 `repair_artifact` 规则中补充对裸悬空等号的定向修正说明，并新增设问占位符正反用例回归单测。

## [v3.1.9] - 2026-12-07

### 修复 `generate_av_script` 空 `segments: []` 未重试缺陷
- **强化 `AVScript` 段落重试与兜底（`director.py` / `prompts.py`）**：将 `segments` 置顶并明确禁止空数组 `[]`；当模型偶发输出 `segments: []` 或列表型 `markedSpokenText` 时，自动解包并在 3 次循环内追加纠错提示重试（第 3 次在生产环境升档至 `BIVVIA_REPAIR_MODEL` 兜底），根治简单应用题（如《12 个苹果平均分给 3 个小朋友》）偶发 `INVALID_AV_SCRIPT` 直接退回静态讲义卡的问题。

## [v3.1.8] - 2026-12-07

### 修复教材题双路标签误杀、消除多元素图元 G4-Lite 碰撞熔断并增强图元动态切分动画
- **双路求解器兼容平行 `answer_labels` 列表与空值（`rational_solver.py` / `formalizer.py`）**：根治 `qwen-plus` 在教材数数题与乘法意义题中将 `answer_labels` 输出为平行数组（如 `["小兔只数"]`）导致整题误报 `uncertain_fallback` 无法进入图元动画的问题。
- **前端 `object_cluster` 自动多行防碰撞与标签防叠（`primitivesA.ts` / `declarativeRenderer.ts` / `orchestrator.py`）**：超过 14 个离散元素（如 `2×7` 对比图共 28 项）时自动换行排布并保持安全间距，彻底消除 `G4_LITE_REJECTED` 熔断降级为静态讲义卡；补齐 `object_cluster` 在 `primitiveConfig` 下的 `convergeStartMs` 收敛时间回填与分段弹出窗口舒展。
- **圆饼图元动态逐刀切分与缺省字段保护（`primitivesA.ts` / `declarativeRenderer.ts`）**：`fraction_pie_grid` 由静态整圆升级为“整圆底盘 → 逐刀顺时针等分标号 → 逐块外移退淡变色 → 剩余高亮折线延伸”四阶段清晰动画；为 `segment_bar`、`fraction_pie_grid`、`formula_stack` 补齐 `groupKeys` 与图例文字缺省兜底，杜绝部分缺省配置触发 `SCENE_RUNTIME_ERROR`。

## [v3.1.7] - 2026-12-07

### 根治同类巩固题 `AttributeError` 异常回退与分数推导 `G3: MISSING_FINAL_DERIVATION` 误拒
- **全链路空值/畸形 JSON 防御（`orchestrator.py` / `gates.py`）**：对 `repair_artifact` 与导演返回中的 `dataBindings: null/[]`、`avScript: null`、`sceneArtifact: null`、`annotations: ["..."]`、字符串 `formulas` 行或 token 以及顶层扁平 `SceneArtifact` 均做确定性归一与类型守卫；将 `AttributeError` 纳入 `_build` / `_audit` 局部捕获，杜绝异常穿透导致 `gateResults: []` 直接回退静态讲义卡。
- **精确兼容分数等式推导与斜杠空格归一化（`gates.py` / `prompts.py`）**：在 `G3` 推导校验中对分数表达式斜杠两侧空白（如 `$sol.entities.remaining_slices / $sol.entities.total_slices` 展开为 `3 / 10`）执行归一，并在已存在前置算术等式步骤时支持末行分数占比结论（仍严格拦截缺失最终分数结论的产物），同时向 `repair_artifact` 透传 `expected`/`actual` 诊断信息并强化 `scene_prompt` 最终答案等式要求；补充 `tokens` 级防互动前剧透守卫。
- **回归单测与本地实测**：新增分数推导与畸形修复负载防 `AttributeError` 回归单测，并通过全量 V3.1 后端测试、Vitest 与真机 `390×844` 同类巩固题动态课堂验收。

## [v3.1.6] - 2026-12-06

### 消除 Path B 双路分歧、收拢顶层 SceneTree、清洗字幕数组与修正章节胶囊高亮
- **双路数学求解升级为 `qwen4-35b-a3b × qwen-plus`（零 `3.x` 模型）**：经实测基准对比，将 Path B 从易产生双路分歧的 `qwen-flash` 升级为滚动旗舰 `qwen-plus`，三道代表题双路一致率由 `33%` 提升至 `100%`（`6.7s–8.3s`）。
- **顶层 `SceneArtifact` 自动收拢与 `cueId` 容错（`director.py` / `orchestrator.py` / `prompts.py`）**：在 `scene_prompt` 显式列出可用 `$sol.entities.*` 键名与 `<cue>` ID 集合并锁死顶层 `sceneTree` 结构；同时兼容模型偶发平铺输出自动收拢进 `sceneTree`、公式/图元越界 `cueId` 安全回退至实测锚点，并将 `_build()` 详细异常原因透传给 `qwen4-max` 修复器。
- **字幕列表清洗与四步章节胶囊精准同步（`director.py` / `AvCompiledMultimodalStage.tsx`）**：修复 `displaySubtitles` 为列表时渲染出 `['...']` 原始数组字符串的问题（后端拼接 + 前端缓存防御双保险）；`segmentAt(index)` 改为优先按 `compiledTimeline.subtitles[index].startMs` 定位四幕起点，修复第 1 幕就误点亮 `④ 验算` 的胶囊错位。

## [v3.1.5] - 2026-12-06

### 根治门禁点击后续播卡顿、补齐 HTTP 206 音频寻址与消除分数题 G2 误杀
- **修复门禁点击后音频被静音占位覆盖的根因（`src/core/v31AudioUnlock.ts`）**：一旦绑定真实课程音频 `bindV31LessonAudio(url)`，立即标记 `lessonBound = true` 并解绑全局手势监听，杜绝在门禁暂停态（`audio.paused === true`）点击选项时被 `pointerdown` 覆写为 `SILENT_WAV_URI` 导致续播卡在门禁时刻；同时为 `AvCompiledStageV31` 的 `readyState < 3` 缓冲等待补齐 6s 上界守卫。
- **全链路补齐 HTTP `206 Partial Content` 字节范围寻址（`deploy/prod_server.mjs` + `server/api.py`）**：静态 `.wav` 与 `/api/v1/tts/aligned-audio/<hash>` 均完整支持 `Range: bytes=start-end` 与 `Accept-Ranges: bytes`，彻底修复 Chromium / iOS Safari 拖动进度条与门禁断点精准续播。
- **修复多步分数题 G2 已知总量陈述误判（`server/g2_math_checker.py`）**：区分显式终值关键词（`答案`/`结果`/`得数`）与上下文总量词（`一共`/`总共`/`所以`）——仅当数字属于已验证实体/步骤且全文已出现正确终值时豁免“总共10块”类已知条件陈述误报，保持一切错误答案、未验证数字与除零表达式 100% 严格拦截。

## [v3.1.4] - 2026-12-06

### 对齐《生成式 AI 教学系统开发说明书》全面重构视听体验与千问 4 代加速
- **进题免手点自动有声播放 & 根治播一半无声**：
  - 新增 `src/core/v31AudioUnlock.ts` 手势预解锁单例，点击首页题卡或提交题目时立即激活音频会话；`AvCompiledStageV31` 默认 `autoPlay = true`，进入题目即自动开始声画同步讲解，无需再次手动点播放。
  - 修复原 `600ms` 首包与 `450ms` 缓冲超时直接执行 `audio.pause()` 掐死真人声音的致命缺陷（放宽至 `8000ms` 首包与 `6000ms` 缓冲等待并展示 `🔊 语音加载中…`），同时补充浏览器拦截自动播放时的轻触开启横幅。
  - 适配 `390×844` 手机窄屏画布自适应宽度（`canvas.style.maxWidth = '100%'`），彻底消除右侧裁切。
- **全量重制 6 节首页精选课 & 互动问句绝不半句切音**：
  - 按开发说明书与盲测结论统一采用真人微笑音色 `longanhuan`、自然整句分片（`150ms` 句间呼吸 + `8ms` 余弦淡入淡出防爆音），并在 `cue_precompiler.py` 清除中数间多余半角空格（根除 `F-09` 机械断字）。
  - 在 `orchestrator.py` 新增 `_align_gate_cue_to_question_end()` 确定性对齐互动 `<cue>` 至问句句末，彻底杜绝半句话切音与念出“思考提问/提问”舞台指令词；首页 6 节精选课全部升级为严格四幕苏格拉底启发顺序（先观察提问暂停互动，再列式揭晓答案，最后逆向验算）并采用哈希音频名防旧缓存污染。
  - 时间轴由线性斜坡升级为逐 `<cue>` 分段卡点 `progress` 关键帧，算式解锁改至 `cue.startMs + 80ms` 准点亮出（含防互动前剧透守卫）。
- **千问 4 代全链路提速 & 披萨分数题括号确定性自愈**：
  - 生产全链路切换至最新千问 4 代模型（`qwen4-35b-a3b` 负责导演/主求解/同类巩固/VLM、`qwen4-max` 负责高阶修复、`qwen-flash` 负责独立双路 B，清零全部 `qwen3.*` 路由；兼容 `qwen4-max` 多模态内容块解包），并发执行 `generate_scene` 与 `synthesize_v31`（TTS 分片 2 路并发遵循 `F-10` 闸门）。
  - 新增 `_auto_heal_missing_parens_in_text()` 0-Token 括号自愈（如将 `12 - 5 + 3 = 4` 自动补全为 `12 - (5 + 3) = 4`）与 `displaySubtitles` 标签净化，彻底消除披萨分数类应用题误触发 `G2: MATH_EQUATION_INVALID` 降级静态讲义卡。

## [v3.1.3] - 2026-12-06

### 手机端互动体验打磨、新题实时提速与旧版 3D 残余彻底清零
- **新题实时生成提速 & 缓存命中修复**：
  - 修复 `GET /api/v1/v31/lesson/get` 路由仅放行 `POST` 导致前端缓存查询返回 `404` 的缺陷，同时前端统一传 `effectiveStem`，实现已学题目 `<10ms` 秒开。
  - `LessonOrchestrator._solution()` 新增按题干粒度的 single-flight 并发去重锁，避免 `/stage0` 与 `/generate` 并发重复打 4 路模型请求。
  - `ModelGateway` 新增 `BIVVIA_DISABLE_GEMINI_FALLBACK=1` 国内机房容灾开关，彻底消除 DashScope 重试切往 `googleapis.com` 触发 180 秒黑洞超时；导演与求解链路支持 `BIVVIA_DIRECTOR_MODEL` / `BIVVIA_MATH_MODEL_A`（生产配置 `qwen-plus` × `qwen3.5-flash` 异构双路，代理与 Nginx 超时同步放宽至 `180s`）。
- **手机端 `390×844` 播放器体验升级**：
  - 黑板初始化在保持单时钟 `timeMs = 0` 不变的前提下渲染安全预览帧，彻底告别空白首帧；舞台正中央新增高对比度 `▶ 点击开始声画同步讲题` 大按钮，时间轴左侧补充内联播控键，未看完前弱化巩固题次级按钮视觉权重。
  - 互动门禁卡片改为黑板底部屏内悬浮（选项热区 `>=44px`、答对/答错红绿明确状态反馈），并将门禁冻结帧前移至揭晓前安全时刻，彻底杜绝提前剧透画布答案。
  - `html, body, #root` 与 `.mobile-shell` 加固 `overflow-x: hidden`，消除窄屏撑宽缩放。
- **教材库纯净 V3.1 化 & `V31VerifiedStepsCard` 防剧透美化**：
  - 彻底清除教材库中全部旧版 `⚡ 实时生成 3D 动画讲题`、`Three.js`、`标准教具预置动画` 等残余文案与慢速绕路请求，统一为一键直达 `🎬 进入 V3.1 声画同步讲题`，并自动净化旧题干中的 `用 3D ...` 指令；年级筛选改为自适应多行排布零截断。
  - `V31VerifiedStepsCard` 过滤 `独立双路结果 / uncertain` 内部调试占位，默认折叠分步推演与参考答案防剧透，并美化底部操作按钮。
- **`40图元画板`、首页窄屏与同类巩固题根治**：
  - `40图元画板`（`/?toolkit=1`）左上角新增 `← 返回首页` 按钮并加固 `390px` 响应式零横向溢出；首页顶栏与 6 张精选课卡片消除窄屏单字孤行折行。
  - `handleOpenPrebuiltAvLesson` 停止继承旧方格折叠题 `POPBOOK_LIBRARY[0]` 的 `gridFold`/`followUpQuiz`，打开新题自动滚回顶部；`/api/v1/practice/similar` 默认切至稳定 `qwen-plus` 并增加异常平滑兜底，根除 `HTTP 500` 与错跳方格题弹窗。

## [v3.1.2] - 2026-12-06

### 主流程彻底去旧 3D 化与国内机房双路加速
- **输入题目 0ms 直入 V3.1 导演播放器**：`TextProblemInput.tsx` 在 V3.1 模式下不再请求旧 `/api/v1/scan/solve` Three.js 生成链路，输入或点选示例后 0ms 直达 V3.1 播放器（已缓存题 9ms 秒开，新题 2.5s 出 Stage-0 审题先导卡）。
- **拍题主流程禁用旧版 `live_3d_generator`**：`App.tsx` 与 `server/api.py` 在 `BIVVIA_PIPELINE=v31` 下全面关闭旧版 Gemini Three.js 场景生成，拍照识题仅做快速 OCR/题库题干抽取后直接交由 V3.1 视听导演编排，消除大陆机房直连 Google 超时熔断。
- **大陆机房异构双路加速**：`orchestrator.py` 支持通过 `BIVVIA_PATH_B_PROVIDER` / `BIVVIA_PATH_B_MODEL` 配置 Path B 模型，腾讯云部署默认以 `qwen3.5-plus`（代数方程视角）× `qwen-plus`（量纲算术视角）双路独立验算，大幅降低 Stage-0 首屏等待。

## [v3.1.1] - 2026-12-06

### 生产构建期关键修复
- 修复 `src/config/featureFlags.ts` 中 `readBuildEnv()` 使用动态 `meta.env` 导致 Vite 生产构建无法静态内联 `VITE_BIVVIA_PIPELINE="v31"` 的问题，确保生产环境 `isV31Pipeline()` 准确返回 `true`（主站拍题/搜题/教材库全部直入 V3.1 实时导演路径，播放器顶栏切换为 `Bivvia V3.1 · 逐字同步` 胶囊）。
- 隐藏 V3.1 播放器底部重复的旧版反馈链接，统一使用 V3.1 舞台内置的隔离自愈 `报错` 入口。

## [v3.1.0] - 2026-12-06

### 重大架构与主站切换（Bivvia V3.1 + M4 离线教学进化引擎）
- **主站全面切换至纯净 Bivvia V3.1 AI 视听导演**：
  - 首页升级为纯净 Bivvia V3.1 入口，提供 **6 门纯 `btp.v3.1` 逐字声画同步黑板示范课**即点即播与 **`40图元画板`**（`/?toolkit=1`）直达入口；彻底清退旧版首页 3 张老示例卡、昼夜交替弹窗、旧版 `av_v1` 混搭、旧版 16 引擎 3D 幕条与旧版 `xiaohe` 分段语音回退页。
  - 主站拍题、输入题目与教材库主链路直连 `/api/v1/v31/lesson/{get,stage0,generate}`：优先毫秒级命中本地可信缓存；冷启动并行展示 **Stage-0 审题先导卡** 与实时编排 **40 图元动态黑板 + CosyVoice 3.0 逐字 `<cue>` 单时钟声画同步**；多问/看表缺图题自动呈现统一的 V3.1 安全验证步骤讲义卡（零旧时钟冲突）。
  - 后端启动自动将 10 门预置 V3.1 精品课重签写入 `data/agent_memory.sqlite` 实现毫秒级秒回，并增强教材并列双算式题形式化求解能力。
  - `/api/v1/health` 升级返回 `"version": "3.1.0"` 与 `"pipeline": "v31"`，页面标题升级为 `Bivvia V3.1 · AI 视听导演讲题`。
- **M4 离线教学进化引擎（M4-0 ～ M4-3，全部通过跨族独立代码终审 `VERDICT: PASS`）**：
  - **M4-0**：多图 `ModelGateway`（`<=12` 图、纯 VLM 跨云容灾、`ExecutionLedger` 实执模型台账）、`AgentMemoryStore` 全量回归触发器锁与不可变策略包原子回滚、40 图元按需裁剪保留自主重选型（导演 Prompt 字符下降 **61.82%**）、线上快速播放与全局缓存准入分层重签。
  - **M4-1**：无依赖 Headless Chrome 事件驱动抓帧与 4px 内缩舞台哈希静态检测、`G5-Deep` 跨云异构评审与匿名双盲 AB/BA 交换一致对比（真实 5 类 6 对校准达成 **100% 交换一致、0 位置偏差、6/6 排位全中**）。
  - **M4-2**：假设驱动候选探索、`preview_only` 严格隔离、7 要素去隐私可迁移教学原理提炼、教材库只读数学骨架去重采样与 A/B/C 消融实验验证。
  - **M4-3**：线上负向反馈隔离修复器 `QuarantineRepairWorker`、39 专题覆盖缺口分析器、10 维防退化回归门禁、HMAC-SHA256 人工审批令牌 CLI（`pipeline/evolution/promote_cli.py`）与 5 阶段晋升—停用—原子回滚演练。
- **生产部署与安全基线**：
  - 全面清零历史废弃云供应商调用（百炼 + Gemini 双云容灾，零火山源码守卫 100% 通过）。
  - 加固 `deploy/deploy_tencent_ubuntu.sh`（部署前自动快照、补齐 `contracts/` 与 `pipeline/`、移除 `data/` 危险 `--delete`、正向白名单无损合并 `.env`、反向代理超时对齐至 `118s`）。
  - 旧版生产基线完整归档于 Git 标签 `backup/prod-main-3711c8e`（提交 `3711c8e`），可随时一键回退。

## [v1.0.0] - 2026-11-30 (Archived at tag `backup/prod-main-3711c8e`)
- 初始 Popbook 3D 讲题网关、北师大 1～6 年级 12 册题库与 Beat v2 语音播讲基线。
