# Popbook / Bivvia 研发交接文档（HANDOFF）

> **交接分支**：`exp/av-compiler-v1`（基于 `main` `3711c8e` 切出并推送至 GitHub 同名实验分支；`main` 与线上 `https://bivvia.com` 保持原样未动）  
> **必读架构与规范**：
> - [AGENTS.md](AGENTS.md)（项目铁律，含严禁火山引擎、严禁回退 Beat/百分比同步、严禁双时钟、无状态恢复必读清单）
> - [docs/AGENT_DEVELOPMENT_PLAN.md](docs/AGENT_DEVELOPMENT_PLAN.md)（Agent 7 天开发方案、已完成底座与 4 大待推进拼图）
> - [docs/DEVELOPMENT_SPEC.md](docs/DEVELOPMENT_SPEC.md)（V3.1 技术规范原文）
> - [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)（新旧架构对照、文件替换清单、数据流与安全边界）
> - [docs/adr/ADR-001-audiovisual-compiler.md](docs/adr/ADR-001-audiovisual-compiler.md)、[docs/adr/ADR-002-v31-architecture.md](docs/adr/ADR-002-v31-architecture.md)（核心架构决策记录）
> - [docs/ANIMATION_QUALITY_STANDARD.md](docs/ANIMATION_QUALITY_STANDARD.md)（含 `F-11` / `F-12` / `F-13` 经验库）
> - [docs/AUDIOVISUAL_TEACHING_AUDIT.md](docs/AUDIOVISUAL_TEACHING_AUDIT.md)（第五节：AV Compiler V1 完整实录、偏差与 10 题评测）

---

## 〇、V3.1 阶段交接（2026-12-02 最新更新，优先阅读）

> **当前阶段**：
> 1. **第 0 批 `M0-001`**：✅ **已完成并通过独立代码审核 + 产品体验官终审 `PASS`**（[tasks/M0-001.md](tasks/M0-001.md)）；
> 2. **先导核心件「黑板画图工具箱（`src/core/creativeSdk/`）」**：✅ **已提前完工并通过代码审核官 + 产品体验官双关 `PASS`**（40 大标准图元模块 · 69 种动态画法 · 100% 覆盖 5 大领域 39 个核心专题 · 覆盖全库 `3,771 / 3,828 = 98.5%` 真题 + Tier-2 `< 1.5%`；预览入口 `/?toolkit=1`；待与 `M1-002` 沙箱及 `M2-002` 导演联调后结卡）。
> **分支与安全红线**：当前仅操作实验分支 `exp/av-compiler-v1`；**严禁切换、合并或推送 `main` 分支与线上环境 `bivvia.com`**。  
> **回滚锚点**：本地标签 `baseline/v1-f8f2770`；特性开关默认 `v1`。

### 1. 无状态恢复必读清单（按 `AGENTS.md` “无状态恢复协议”）

1. [docs/PROJECT_CHARTER.md](docs/PROJECT_CHARTER.md)　2. [docs/DEVELOPMENT_SPEC.md](docs/DEVELOPMENT_SPEC.md)　3. [docs/AGENT_DEVELOPMENT_PLAN.md](docs/AGENT_DEVELOPMENT_PLAN.md)　4. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)　5. [docs/adr/ADR-001-audiovisual-compiler.md](docs/adr/ADR-001-audiovisual-compiler.md)、[docs/adr/ADR-002-v31-architecture.md](docs/adr/ADR-002-v31-architecture.md)　6. [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md)　7. [docs/ROADMAP.md](docs/ROADMAP.md)　8. [docs/LESSONS.md](docs/LESSONS.md)　9. [docs/ROLLBACK.md](docs/ROLLBACK.md)　10. [STATUS.md](STATUS.md)、本文件　11. `tasks/<ID>.md`（模板 [tasks/TEMPLATE.md](tasks/TEMPLATE.md)）　12. `git status --short` / `git diff --stat` 实证核对

### 2. 检阅「黑板画图工具箱」全部 40 图元 · 69 画法 · 39 核心专题（`/?toolkit=1`）

```bash
# 方式 A：开发模式热启动（推荐本地开发调试）
npm run dev
# 浏览器打开：http://localhost:5173/?toolkit=1

# 方式 B：生产构建预览（支持同一 Wi-Fi 下手机真机或局域网浏览）
npm run build
npx vite preview --host 0.0.0.0 --port 4173
# 电脑打开：http://localhost:4173/?toolkit=1
# 手机打开：http://<你的Mac局域网IP>:4173/?toolkit=1
```

进入 `/?toolkit=1`（源码：[src/components/CreativeToolkitWorkbench.tsx](src/components/CreativeToolkitWorkbench.tsx) 与 [src/core/creativeSdk/index.ts](src/core/creativeSdk/index.ts)）可现场检阅：
- **5 大领域 · 39 个核心专题直达面板**（数与代数 10 项、图形与几何 10 项、量与计量 6 项、统计与概率 6 项、数学思维 7 项）；
- **40 大标准图元 × 69 种动态画法**：支持时间轴播放/拖动、子模式切换、极端压力文本模式（`stressMode`）与 BBox 碰撞热区可视化；
- **Tier-2 自由画布原型**：正方体 3D 展开折合、组合月牙阴影割补旋转演示；
- **受控沙箱熔断演练**：对比展示 `u01` `ReferenceError`、`u03` 单行 `//` 注释截断与越权超时看门狗熔断。

### 3. M0-001 与 Creative SDK 交接明细

| 字段 | 内容 |
|---|---|
| 已交付里程碑 | `M0-001`（基线复跑 ∥ 治理与架构，[tasks/M0-001.md](tasks/M0-001.md)，**DONE**） + Creative SDK 主体（[src/core/creativeSdk/](src/core/creativeSdk/)，[tasks/M2-003.md](tasks/M2-003.md) 工具箱主体已双关 `PASS`） |
| 所属分支 | `exp/av-compiler-v1`（已规范整理并推送 GitHub，未触碰 `main`） |
| 关联 ADR 与审计 | ADR-001、ADR-002；题库覆盖率审计归档于 [docs/curriculum_audit/CURRICULUM_COVERAGE_AUDIT.md](docs/curriculum_audit/CURRICULUM_COVERAGE_AUDIT.md) 与 [EXHAUSTIVE_GAP_CHECK.md](docs/curriculum_audit/EXHAUSTIVE_GAP_CHECK.md) |
| 全量测试与构建验证 | Vitest **`38/38` 文件、`271/271` 用例通过**；`npm run build` 主包 **`280.26 kB <= 300 kB`**；Python `unittest` **`112` 项（93 通过 + 19 缺 `cv2` 跳过）**；Creative SDK 反模板命名扫描 **0 命中**、70 流 × 25 帧 = 1,750 帧全扫描 **0 碰撞 0 越界** |
| 待负责人注意项 | 火山残留清理（[tasks/M1-004.md](tasks/M1-004.md)）完成后，代码将不再读取 `.env` 中的 `ARK_API_KEY`、`ARK_VLM_MODEL`、`DOUBAO_TTS_*`、`VOLC_TTS_*`，负责人可自行清理 `.env`（Agent 不读取、不打印、不删除 `.env`） |
| **下一紧邻任务清单（4 大拼图）** | **拼图 ①**：双模型网关（百炼 + Gemini）与全仓清零火山（`M1-004` + `M2-002` 网关底座）<br>**拼图 ②**：独立双路 `SymPy` 解题真值锁与 Stage-0 导读卡（`M2-001` + Stage-0）<br>**拼图 ③**：托管沙箱收口 + 内联 `<cue>` 语音对齐 + 自动审片自修（`M1-001` 进行中 → `M1-002` → `M1-003` 修 `L-010` → `G1–G4 Lite + G5-Fast + G6` + 图文兜底）<br>**拼图 ④**：`agent_memory.sqlite` 同题 1 秒缓存与报错隔离重修飞轮 + 10 题对比实播（≥ 3.0 分）& 20 题冻结盲测 |

> ⚠️ 下文第一至三节为 **AV Compiler V1（2026-11-30）交接内容，作为“待复验基线”保留**；其中“下一阶段优先级建议”已被 V3.1 路线图（[docs/ROADMAP.md](docs/ROADMAP.md)）与 [docs/AGENT_DEVELOPMENT_PLAN.md](docs/AGENT_DEVELOPMENT_PLAN.md) 取代，尤其“迁移其余 4 个实验室”在 V3.1 第 2.2 节明确**暂不执行**。

---

## 一、如何立即在真实手机上验收本实验分支（V1 待复验基线）

### 1. 启动本地静态预览服务器（支持同一 Wi-Fi 下真实手机访问）

```bash
npm run build
npx vite preview --host 0.0.0.0 --port 4173
```

### 2. 打开预览链接（电脑或同局域网真机将 `localhost` 换成 Mac 局域网 IP）

- **黑板画图工具箱（40 图元 · 69 画法 · 39 专题）**：`http://<你的Mac局域网IP>:4173/?toolkit=1`
- **鸡兔同笼 AV Compiler V1 标杆**：`http://<你的Mac局域网IP>:4173/?av_lesson=chicken_rabbit_av_v1`
- **陌生题自主生成示例（已生成且视觉较佳的 2 题）**：
  - 植树问题（两端都种）：`http://<你的Mac局域网IP>:4173/?av_lesson=unseen/u01_trees_both_ends`
  - 分数减法（西瓜 3/8）：`http://<你的Mac局域网IP>:4173/?av_lesson=unseen/u05_cake_fraction`

### 3. 真机重点手测清单（建议 3 分钟）

1. **首次点击播放**：确认 iOS Safari / Android Chrome 下 Web Audio 自动解锁且无静音或爆音；
2. **声画咬合听感**：重点听「8 个小脑袋」「26 条腿」「嘀！」「抬起两条腿（提前 80ms 起动）」「小鸡噗通坐地上」「每两条圈成 1 只兔」与画面动作是否自然严丝合缝；
3. **互动门禁**：在 `0:28.2` 自动停在吹哨关卡，直接点击画布内橙色「📣 吹哨！」按钮，确认立刻继续讲解；
4. **进度条任意拖动与变速**：拖到 `0:55` 再倒拖回 `0:32`，确认画面精确复原；切换 `0.75x / 1x / 1.25x` 确认人声不变调、不漂移；
5. **自由探索打断**：点击画布底部「自由试吹 / 调整头兔数」，确认自动暂停讲解并弹出「回到老师讲解」，点击后无缝原位续讲。

---

## 二、核心代码入口与常用命令

### 1. 前端核心模块（`src/core/avCompiler/` 与 `src/core/creativeSdk/`）

- [index.ts](src/core/creativeSdk/index.ts)：Creative SDK 全量出口（40 大标准图元 · 69 种画法 · 39 核心专题直达表 + 三区防重叠排版引擎 + Tier-2 画布）
- [CreativeToolkitWorkbench.tsx](src/components/CreativeToolkitWorkbench.tsx)：`/?toolkit=1` 交互检阅工作台
- [compiler.ts](src/core/avCompiler/compiler.ts)：语义时间轴编译器 + 确定性 `evaluateTimeline(compiled, t)` + DoS 资源上限保护
- [audio.ts](src/core/avCompiler/audio.ts)：自动重采样（24kHz→48kHz）+ 6ms/12ms 无咔哒声跨段淡入淡出 + WAV Blob 编码
- [player.ts](src/core/avCompiler/player.ts)：单主时钟 + `outputLatency + baseLatency` 延迟补偿 + `preservesPitch` 变速后端 + SFX 合成 + `enterExplore/exitExploreAndResume`
- [bridge.ts](src/core/avCompiler/bridge.ts)：私有 `MessageChannel` 沙盒桥 + `<=120 msg/s` 限流 + 静态安全审计 + 严格 CSP 注入
- [AvCompiledMultimodalStage.tsx](src/engines/multimodal/AvCompiledMultimodalStage.tsx)：唯一播放舞台（与旧版 `teachingChoreographer` 在 `UniversalMultimodalStage.tsx` 中互斥，严禁双时钟）

### 2. 后端服务与编译脚本

- [server/cosyvoice_aligned_tts.py](server/cosyvoice_aligned_tts.py)：CosyVoice 3.0 WS 24kHz PCM + 字级时间戳 + `≤88` 字分句 + 数字中文对齐 + 本地磁盘缓存（接口：`POST /api/v1/tts/aligned`）
- [server/av_director_service.py](server/av_director_service.py)：模型无关 AI 视听导演原型（当前接百炼 `qwen3.5-plus`，顶层 `enable_thinking: false`，严禁火山引擎）
- [server/requirements-v31.txt](server/requirements-v31.txt)：V3.1 Python 固定版本依赖清单（`pydantic`、`jsonschema`、`sympy`、`playwright`）
- [pipeline/compile_chicken_rabbit_av_v1.py](pipeline/compile_chicken_rabbit_av_v1.py)：重新编译鸡兔同笼 AV v1 JSON 与 WAV
- [pipeline/eval_10_unseen_av_lessons.py](pipeline/eval_10_unseen_av_lessons.py)：重跑 10 道陌生题自主生成评测（支持 `--out-dir` 隔离输出）

### 3. 全量测试命令

```bash
# 前端单测 + 构建
npm test && npm run build

# 后端单测
python3 -m unittest discover -s server -p 'test_*.py'
```

---

## 三、历史阶段优先级记录（V1 遗留，仅作背景参考）

### M1-004 / M2-002 网关底座交接（2026-12-02，实验分支）

火山 Ark、豆包识图/TTS 与离线抽题的真实调用已从本轮指定路径清除；识图由百炼主备与 Gemini 跨云兜底承担，Live 3D 改用 Gemini，TTS 备用改用百炼 CosyVoice。全仓源码扫描由 `server/test_no_volcengine_calls.py` 守护；原有火山端点拦截逻辑仍保留。项目负责人可自行清理本地 `.env` 中遗留的 `ARK_API_KEY`、`DOUBAO_TTS_*` 变量；代码未触碰该文件。当前为 `TESTING`，真实云接口、音频试听和宿主机可绑定端口的后端全量测试尚待补证，不可据离线单测部署生产。

1. **P0（上线门禁 · AI 自主生成可靠性升级）**：已演进为 V3.1 拼图 ①–③（见 [docs/AGENT_DEVELOPMENT_PLAN.md](docs/AGENT_DEVELOPMENT_PLAN.md)）。
2. **P1（标杆扩展）**：已纳入 V3.1 路线图，旧 4 个固定实验室暂不迁移。
3. **P2（合并与发布）**：仅在项目负责人明确批准后，再将 `exp/av-compiler-v1` 合并回 `main` 并部署到 `https://bivvia.com`。
