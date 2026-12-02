# ADR-002: V3.1 架构修正——可信编译约束生成式创作

- **状态**：已接受（2026-12-02 项目负责人批准 V3.1 说明书生效；按决策逐项在第 1–2 批落地，M3 后半 / M4 / M6 相关部分待另批）
- **日期**：2026-12-02
- **继承**：[ADR-001](ADR-001-audiovisual-compiler.md)（真实字级时间戳、单时钟、私有 `MessageChannel`、零火山）全部继续有效；本 ADR 只修正与扩展，不推翻。
- **依据**：[DEVELOPMENT_SPEC.md](../DEVELOPMENT_SPEC.md) 第 03–14 章；开工规划第二节 P1–P8；[LESSONS.md](../LESSONS.md) L-005–L-009。
- **关联**：[PROJECT_CHARTER.md](../PROJECT_CHARTER.md)、[ROADMAP.md](../ROADMAP.md)、[ROLLBACK.md](../ROLLBACK.md)

## 1. 背景

AV Compiler V1 证明了“真实时间戳 + 单时钟 + 沙箱”可行，但 10 道陌生题只有 2/10 达到教学雏形（来源：[AUDIOVISUAL_TEACHING_AUDIT.md](../AUDIOVISUAL_TEACHING_AUDIT.md) 第 5.5 节与 `unseen_10_report.json`；M0-001-A 复跑：10/10 编译、按 `answer` 判定 9/10 正确，`u09` 答“绿色”错误）。失败集中在三类：**模型手写通信握手**（`u03/u09`）、**模型自报数学与手写图元数量**（`u09/u10`）、**模型直接出像素坐标**（`u04–u08`），外加**模型手写锚点短语**（`u02`）。共同根因：V1 让不可信的生成模型承担了本应由可信程序承担的职责。

## 2. 决策总表

| # | 决策 | 主要落地任务 |
|---|---|---|
| D1 | 不可信生成侧 / 可信宿主侧划分 | 全部 |
| D2 | BTP V3.1 版本化契约，V1 只读兼容，禁止同一作品混用时钟 | M1-001 |
| D3 | 宿主托管 Bootstrap + 一次性 Nonce + 专用端口 | M1-002 |
| D4 | 双轨 `<cue>` 内联标注 + 可信预编译 | M1-003 |
| D5 | 唯一 `AudioTimeTransformTable` | M1-003 |
| D6 | Tier-1 声明式 IR + 确定性约束布局（默认）/ Tier-2 受控代码逃生舱 | M2-003 |
| D7 | `$sol.entities` 构造期单源绑定 | M2-001 / M2-003 |
| D8 | 独立求解：双路形式化 + SymPy 精确求解 + 逆向代入，不一致即 `uncertain` | M2-001 |
| D9 | Gemini 作为第二供应商，并承担独立评审 | M2-002（G5-Deep 待另批） |
| D10 | KaTeX 只进沙箱能力包，不进主包 | M1-002 / M2-003 |
| D11 | 性能目标如实分档报告，不拿热缓存冒充冷启动 | 全部（M4 正式考核） |
| D12 | 双速门禁：线上极速必过 + 后台异步深度准入 | M3（第 2 批先落 G1/G2 快检） |
| D13 | 特性开关 `v1`/`v31` + 本地回滚标签 | M0-001 |

---

## 3. 逐项决策

### D1 不可信生成侧 vs 可信宿主侧
- **决定**：生成侧 = 大模型识题草稿、导演剧本、场景描述 / Tier-2 代码；可信侧 = 独立数学求解器、`<cue>` 预编译器、声明式渲染与布局引擎、沙箱宿主、分层门禁、签发服务。模型输出中的任何自报断言（如 `mathCheck: true`）一律视为建议，**最终放行权只属于可信服务**。
- **理由**：V1 全部 4 类失败都源于把握手、数量、坐标、锚点交给模型（第 1 节）。
- **否决方案**：① 加强提示词让模型“更小心”——不可证明、不可回归；② 模型自评自修——同源盲点（`u09` 子串检查即被模型自报字段骗过）。
- **影响**：所有新模块按信任侧归属放置；`server/av_director_service.py` 现有“一次性产出数学验算 + 旁白 + cue + 多轨 + HTML”的流程在 `v31` 路径下被拆分（V1 路径保留不动）。

### D2 BTP V3.1 契约与 V1 兼容
- **决定**：引入显式 `schemaVersion: "btp.v3.1"`；契约对象见说明书 3.2 节（`ProblemSpec`、`VerifiedSolution`、`AVScript`、`SceneArtifact`、`AlignedAudio`、`CompiledTimeline`、`GateResult`、`ApprovedArtifact`）。V1 作品（`avPlan.version === 'av_v1'`）通过适配器**只读**加载并继续走 V1 运行时；**同一作品只能整体走 V1 或整体走 V3.1 时钟，禁止混用**。前后端边界统一严格校验，未知版本 fail-closed。TS 类型与 Python schema 共用同源夹具；缓存键必含 `problemHash + modelVersion + promptVersion + protocolVersion + validatorVersion`。
- **理由**：双时钟是 ADR-001 已禁止的结构性风险；版本显式化才能让新旧作品共存、可回滚。
- **否决方案**：① 原地修改 V1 `AvCompiledLessonSpec` 字段——会破坏鸡兔同笼标杆与历史作品；② 把 V1 作品自动升级为 V3.1 并在 V3.1 时钟下播放——V1 场景 HTML 自带握手逻辑，与 D3 冲突，且等同混用。
- **影响**：`src/core/avCompiler/avLessonTypes.ts` 只追加、不改 V1 字段；新增 V3.1 类型与适配器（路径由 M1-001 定，建议 `src/core/btp/`，新建）；`src/engines/UniversalMultimodalStage.tsx` 的 `avPlan` 单时钟分流保持不破坏；后端新增 schema 校验模块（新建）。Python 需在项目本地虚拟环境安装 `pydantic` / `jsonschema`（当前系统 Python 未安装）。

### D3 宿主托管 Bootstrap + Nonce 端口
- **决定**：宿主按 `SceneArtifact.requiredRuntimes`（白名单 `ir-core`、`katex-lite`、`svg-helper`、`three-lite`）从本地静态产物读取脚本，与可信 Bootstrap 一次性内联组装为 `srcdoc` / 受控 `Blob`。挂载时注入一次性 `sessionNonce`，握手后移交专用 `MessagePort`，后续只认该端口；消息强制 `{ protocolVersion, sessionId, seq, type, payload }`，校验字节上限、序号连续、速率与状态机合法性，只放行 `SceneArtifact` 中声明过的 `gateId`。统一 `SceneModule` 生命周期 `init / renderAt / resize / inspectSceneGraph / dispose`（可选 `onUserAction`），`renderAt` 必须纯函数可重建。状态机 `BOOTING → INIT → READY → RENDERING ⇄ PAUSED_AT_GATE → DISPOSED`（异常 `FAULTED`）；`READY` 仅由 Bootstrap 发出；初始化超时 2000 ms、帧看门狗 250 ms，超时即同步暂停音频、销毁 iframe、切换图文视图。沙箱 `sandbox="allow-scripts"`（永不加 `allow-same-origin` 等），CSP 按说明书 4.1 第 5 步。场景层严禁自建定时器、调用 `window.parent.postMessage`、自发 `READY`。
- **理由**：根治 `u03/u09`（L-006）；消除 F-02/F-03 类定时器失控。
- **否决方案**：① 继续让模型输出完整握手 HTML 再加更严审计——仍会漏；② 同源 iframe 直接调用——破坏零信任隔离；③ 用 `window.postMessage` 全局通道——可被冒用，V1 已改为私有通道。
- **影响**：`src/core/avCompiler/bridge.ts`（V1 `SandboxBridge`、`STRICT_SANDBOX_CSP` 保留供 V1 路径）；新增宿主 Bootstrap 与能力包构建（新建）；`src/engines/multimodal/AvCompiledMultimodalStage.tsx` 在 `v31` 路径下接入新宿主。CSP：保留 V1 `form-action 'none'; base-uri 'none'`，仅按需叠加说明书 4.1 第 5 步的 `blob:` 与 `font-src data:`（2026-12-02 总调度确认按更严合并），M1-002 须写测试。

### D4 双轨 `<cue>` 内联预编译
- **决定**：导演输出 `markedSpokenText`（纯口语中文，内联 `<cue id="...">…</cue>`）与配对 `displaySubtitles`（可含 `$...$`）。TTS 前强制检查：无裸数学符号与阿拉伯数字、标签闭合、`cueId` 段内唯一、无交叉。可信预编译器剥离标签得 `cleanText`，确定性计算 Unicode **码点**左闭右开区间。映射歧义返回结构化错误交导演重写，严禁按字数比例伪造。
- **理由**：根治 `u02`（L-005）与数字中文化错位（L-001）。
- **否决方案**：① 模型手填字符下标——V1 已证明不可靠；② 另写锚点短语再模糊匹配——`u02` 即此方案失败；③ 运行时线性插值——违反 ADR-001。
- **影响**：`src/core/avCompiler/compiler.ts` 的 `resolveCuePhraseOnTokens` 与 `server/cosyvoice_aligned_tts.py` 的 `resolve_cue_phrase_in_tokens` 保留给 V1；新增预编译器（前后端各一份或单侧实现 + 同源夹具，由 M1-003 决定，新建）。码点（非 UTF-16 下标）需在 TS 侧显式处理。

### D5 唯一 `AudioTimeTransformTable`
- **决定**：首尾静音裁剪、重采样、分片拼接、`pauseAfterMs` 统一登记进一张不可变变换表；cue、Span、字幕切片、音频哈希一次性经同一表映射到作品绝对媒体时间。编译器求解相对语义绑定（如 `c_lift.start - 80ms`、`minDurationMs`），观察时长不足时插入受控教学停顿或退回导演，**禁止机械加速**。播放器以 `AudioContext.currentTime` 为唯一主时钟，延迟补偿只做一次。
- **理由**：L-002、L-003：裁剪 / 拼接后沿用旧偏移是错位主因。
- **否决方案**：各环节各自维护偏移量（V1 现状，分散在 `audio.ts` 与后端 trim 字段）——难审计、易重复补偿。
- **影响**：`server/cosyvoice_aligned_tts.py`（`trimStartMs/trimEndMs`、`≤ 88` 字分片改为可配置策略）、`src/core/avCompiler/audio.ts` / `player.ts` 在 `v31` 路径消费变换表；V1 行为不变。

### D6 Tier-1 声明式 IR + 约束布局 / Tier-2 逃生舱
- **决定**：默认 Tier-1——模型只输出通用声明式场景图（`MathFormula`、`Shape2D`、`ObjectCluster`、`NumberLine`、`GridTable`、`RelationArrow` 等，带稳定 `id`/`role`），由宿主 `DeclarativeSceneRenderer` 渲染、约束布局引擎（`SafeZoneViewport`、`FlexStack`、`GridFlow`、`RelativeAnchor`、`AutoFitText`、`CollisionAvoidance`）在 < 20 ms 内解算像素坐标并输出溢出 / 碰撞诊断；`inspectSceneGraph()` 由宿主原生实现。仅当 Tier-1 确实无法表达（复杂 3D、非标准连续裁剪）时导演显式声明 Tier-2 受控代码，Tier-2 线上强制 G4-Full。目录 `src/core/creativeSdk/`，CI 反模板扫描禁止题材命名。
- **理由**：根治 `u04–u08`（L-009），同时保留创作上限。
- **否决方案**：① 全部 Tier-2 自由代码 + 截图审核——首过率低、审核慢；② 题型模板库——违反红线 R2；③ 只给模型“布局建议”提示词——无法保证。
- **影响**：新建 `src/core/creativeSdk/`（当前不存在）；需在主包外独立打包（D10）；`vite.config.ts` 的 `manualChunks` 可能需调整（M2-003 评估）。

### D7 `$sol.entities` 单源绑定
- **决定**：`VerifiedSolution.entities` 输出可绑定字典与 `invariants[]`；剧本与 Tier-1 场景中与题目数量 / 数值相关的对象必须写 `$sol.entities.<key>` 绑定，由可信渲染器展开；`SceneArtifact.dataBindings` 显式登记；Schema 校验 `$sol.*` 路径合法；G2 用 `inspectSceneGraph()` 真实节点计数比对，不依赖场景自报 `getState`。
- **理由**：根治 `u10`（L-008）：数量不能再由模型手写循环决定。
- **否决方案**：生成后截图计数再打回——事后补救、成本高，且 Tier-1 下可从构造期直接消灭。
- **影响**：M2-001 产出 `entities`；M2-003 渲染器实现绑定展开；M1-001 契约含 `dataBindings` 字段与路径校验。

### D8 独立求解：双路形式化 + SymPy + 逆向代入（规划 P5）
- **决定**：SymPy 读不懂中文应用题，故采用：**两条独立形式化路径**（不同提示词，优先不同模型家族：百炼 qwen 与 Gemini）各自把 `ProblemSpec` 翻译成方程 / 约束 → **SymPy 精确有理数求解** → 两路解集必须一致 **且** 逆向代入原条件闭合 → 才签发 `status: "verified"`；任一不一致、无法形式化或多解未闭合 → `uncertain`，走图文降级 / 请求确认，**绝不猜测**。求解路径与导演生成完全隔离；可复用 `server/math_kernel.py` 的有理数工具。
- **理由**：“独立”的关键在形式化这一步也会出错，必须交叉验证；SymPy 只保证计算正确。
- **否决方案**：① 单一模型列式 + SymPy——形式化错误无法发现；② 让导演模型自带 `mathCheck`——`u09` 已证伪；③ 纯规则解析器——覆盖面不足，且易滑向题型路由。
- **影响**：新建 `SolutionEngine`（建议 `server/solution_engine/`，新建）；项目本地虚拟环境安装 `sympy`（当前未安装）；形式化调用经 Model Gateway（D9），在 M2-002 网关就绪前可先用最小适配。

### D9 Gemini 作为第二供应商与独立评审（规划 P1）
- **决定**：Model Gateway 统一封装 `understandImage / solveMath / planPedagogy / generateAVScript / generateScene / auditMultimodal / repairArtifact`；首期接入百炼（`DASHSCOPE_API_KEY`）与 Google Gemini（`GEMINI_API_KEY`），切换供应商无需改编译器 / 播放器 / 门禁。独立性规则：D8 的两路形式化尽量跨家族；G5 类评审器必须与被评作品的生成模型不同家族。密钥只在服务端读取，前端、日志、沙箱、文档中只出现变量名。供应商特有参数（如 `enable_thinking` 顶层，L-004）由 Adapter 负责。
- **理由**：说明书 7.1 / 10.2 节要求；负责人 2026-12-02 决定提供 Gemini。
- **否决方案**：百炼平台上的非 qwen 模型充当第二家族——同一网关，独立性打折（规划 P1 方案 B，已被负责人决定取代）。
- **影响**：新建网关模块（建议 `server/model_gateway/`，新建）；`server/av_director_service.py::_call_director_llm` 在 `v31` 路径改走网关，V1 不动。**注意**：`server/vlm_adapter.py` 的火山 Ark 识图兜底与 `vite.config.ts` 的豆包 TTS 端点与 V3.1 “零火山依赖”冲突；负责人已于 2026-12-02 决定在第 1 批由 [M1-004](../../tasks/M1-004.md) 全部清除；其中 `server/live_3d_generator.py` 的 3D 生成改用 Gemini 经网关调用，网关未建好时由 M1-004 先建接口一致的最小 Gemini 适配函数，M2-002 负责并入（见第 4 节）。

### D10 KaTeX 只进沙箱能力包（规划 P7）
- **决定**：`katex` 作为 `katex-lite` 运行时能力包单独构建，只由宿主按 `requiredRuntimes` 注入沙箱，**不进入主包**；主包预算保持 ≤ 300 KB（V1 报告 279.85 kB）。KaTeX 宏需限制以防 DoS（M4 专项渗透另批）。
- **理由**：主包预算紧；沙箱零网络，必须内联离线包。
- **否决方案**：主包直接 `import katex`——超预算；CDN 加载——违反 `connect-src 'none'`。
- **影响**：`package.json` 新增依赖（M1-002/M2-003 执行）；能力包构建脚本（新建）；`npm run build` 后须核对主包体积。

### D11 性能如实报告（规划 P6）
- **决定**：说明书 12.2 节目标（Stage-0 冷启动 P50 ≤ 3.5 s；Tier-1 首幕冷启动 P50 ≤ 10 s 等）作为目标而非首期验收硬线；首期实测冷 / 热分档、全样本 P50 / P95 如实报告，**绝不拿热缓存冒充冷启动**，是否放宽由负责人看数据决定。用分幕流式 + Stage-0 导读卡掩盖等待（M4 另批）。
- **理由**：V1 `qwen3.5-plus` 一整课生成 40–55 s，首期大概率达不到。
- **否决方案**：预热缓存后测“冷启动”、剔除超时样本——违反红线 R6。
- **影响**：所有评测脚本输出必须带 `cache: cold|warm` 标注与全样本分母。

### D12 双速门禁
- **决定**：统一入口 `evaluateGates(artifact, context, mode) -> GateResult[]`，默认 fail-closed。线上极速必过：G1、G2、G3、G4-Lite（Tier-1 < 80 ms）、G5-Fast（Tier-2 另加 G4-Full）；后台异步深度：G4-Full（Tier-1）+ G5-Deep，仅决定 `cacheEligible` 与离线修复，不阻塞首播。按负责人范围切分，第 2 批先落 G1/G2 剧本级快检与 G4-Lite 几何自检的最小可用版，M3-002/003 待另批。
- **理由**：同时满足 10 s 级响应与视频级品质。
- **否决方案**：全部门禁同步串行——延迟不可接受；只做异步——残次品会先播给孩子。
- **影响**：新建门禁模块（M3 定路径）；`GateResult` 字段在 M1-001 契约中先定义。

### D13 特性开关与回滚锚点
- **决定**：前端 `VITE_BIVVIA_PIPELINE`、后端 `BIVVIA_PIPELINE`，取值 `v1 | v31`，默认 `v1`，非法值回落 `v1`；URL `?pipeline=` 仅开发模式生效。本地标签 `baseline/v1-f8f2770`。所有 V3.1 新路径必须挂在 `v31` 后，`v1` 默认行为不得改变。
- **理由**：V3.1 改动面大（契约、宿主、预编译、SDK、求解、网关），必须能在不改代码的情况下秒级退回已验证的 V1 行为；默认 `v1` + 非法值回落保证误配置不会把未验收路径暴露给用户；URL 覆盖仅限开发预览，避免生产用户被链接参数切到实验路径。本地标签为代码级回滚提供不可变锚点。
- **否决方案**：① 长期分叉分支（`exp/v31`）替代开关——新旧代码无法在同一构建中并行对比，合流成本高；② 运行时远程配置中心——引入网络依赖与新权限，超出当前授权（M4 另议）；③ 生产构建也允许 `?pipeline=` 覆盖——任何人可通过链接进入未审核路径；④ 推送远端标签——未经负责人批准不扩大远端变更。
- **影响**：新增 `src/config/featureFlags.ts`、`server/feature_flags.py` 及单测；本阶段不接入业务分流。见 [ROLLBACK.md](../ROLLBACK.md)。

## 4. 负责人决定与已知不一致

1. `server/vlm_adapter.py` 的 `DualVLMAdapter` 仍以火山 Ark（`ARK_API_KEY`）为识图兜底；`vite.config.ts` 开发中间件含豆包 TTS 端点（`openspeech.bytedance.com`）。现有 `AGENTS.md` 铁律 #1 只禁止“解题 / 批量生成题解”调用火山，V3.1 第 1.3 节为“所有大模型与 TTS 零火山依赖”。`v31` 路径一律不使用。**已决定（2026-12-02 负责人，做法 A：全部清除）**：盘点发现真实调用不止上述两处，还包括 `server/tts_service.py`（豆包/火山 TTS）、`server/live_3d_generator.py`（Ark）、`pipeline/extract_book_problems.py`（Ark）及 `start_prod.sh` / `Dockerfile` 的 ARK 提示。处理：识图兜底与离线抽题 → 百炼 qwen-vl；备用 TTS → 百炼 CosyVoice；3D 生成 → Gemini（经网关）；删除豆包端点与部署脚本 ARK 提示（仅实验分支，合并 `main` 另批）。拦截 / 脱敏防护代码保留，列入受测试约束的白名单；全仓库扫描白名单外 0 命中。识图主备同属百炼的跨云缺口由 M2-002 网关接入 Gemini 识图补齐。见 [M1-004](../../tasks/M1-004.md)。
2. 说明书 2.1 节写“5 题构图/遮挡/图数错误”，但列出 6 个题号（`u04/u05/u06/u07/u08/u10`），以 M0-001-A 复跑证据为准（已复跑：10/10 编译，按 `answer` 判定 9/10 正确，`u09` 答“绿色”错误）。
3. 说明书 2.1 节“真正达到教学雏形 2/10”与 `STATUS.md` 原记录“7/9 完成握手渲染”口径不同，以 M0-001-A 复跑结果为准；另 M0-001-A 发现原评测脚本对 `u09` 误报为正确（脚本报 10/10），已在基线报告中记录。

## 5. 后果

- 正面：四类历史失败各有结构性根治机制；新旧路径由开关隔离，可一键回退。
- 代价：新增模块多（契约、宿主、预编译、SDK、求解、网关），短期代码量与依赖增加；必须由第 2 批“肉眼可见提升”关卡证明值得。
