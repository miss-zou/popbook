# Popbook / Bivvia 项目运行状态（STATUS）

> **当前正式发布版本**：**`v3.1.15`**（2026-12-08，已同步至 `main` / `exp/av-compiler-v1` 与线上 `https://bivvia.com`，详见 [CHANGELOG.md](CHANGELOG.md)）
> **当前架构**：纯净 **Bivvia V3.1 AI 视听导演**（40 图元黑板工具箱 + CosyVoice 3.0 逐字 `<cue>` 单时钟同步 + 双路独立形式化求解）+ **M4 离线教学进化引擎（M4-0 ～ M4-3，全部通过跨族独立终审 `VERDICT: PASS`）**
> **旧版历史归档回滚锚点**：Git 标签 `backup/prod-main-3711c8e`（原 `3711c8e`）与本地标签 `baseline/v1-f8f2770`
> **线上运行开关**：`VITE_BIVVIA_PIPELINE=v31` / `BIVVIA_PIPELINE=v31`（`/api/v1/health` 实时汇报 `"version": "3.1.15", "pipeline": "v31"`）

---

## 历史里程碑记录（2026-12-02 M0 基线归档）

## 〇、V3.1 研发进度（2026-12-02）

| 批次 / 任务 | 状态 | 说明 |
|---|---|---|
| **第 0 批 M0-001-A** 基线复跑 | ✅ `DONE`（双关 PASS） | 最终基线：Vitest `215/215` → 加开关后 `221/221`；Python `88` 通过 + `19` 跳过 → 加开关后 `93` 通过 + `19` 跳过；主包 `279.85 kB`；10 题复跑 `10/10` 编译、按 `answer` 判定 `9/10` 正确（`u09` 答“绿色”错误，原评测脚本误报 `10/10`）；证据 `docs/baseline/M0/`、`fixtures/regression/` |
| **第 0 批 M0-001-B** 治理与架构 | ✅ `DONE`（双关 PASS） | 治理文档、[ADR-002](docs/adr/ADR-002-v31-architecture.md)、特性开关、回滚锚点、任务卡体系已建立并完成全部文档修订（[tasks/M0-001.md](tasks/M0-001.md)） |
| **关卡 0** | ✅ 已通过（双关 PASS） | 独立代码审核官与产品体验官已终审签收 `PASS`（2026-12-02，全部 5 项原始证据、SHA-256 清单与 6 项手册修订核验通过） |
| **先导核心件：黑板画图工具箱**（`M2-003` 主体） | ✅ 提前完工并通过双关 `PASS` | [src/core/creativeSdk/](src/core/creativeSdk/)：**40 大标准图元模块 · 69 种动态画法 · 100% 覆盖 5 大领域 39 个核心专题**，标准图元直接覆盖全库 `3,771 / 3,828 = 98.5%` 真题 + Tier-2 自由画布 `< 1.5%`；三区零碰撞排版引擎 1,750 帧扫描 0 碰撞 0 越界，反模板扫描 0 命中；工作台预览入口 `/?toolkit=1`。全仓 Vitest `38/38` 文件、`271/271` 用例通过，主包 `280.26 kB <= 300 kB`。待与 `M1-002` 宿主沙箱及 `M2-002` 导演联调后结卡（[tasks/M2-003.md](tasks/M2-003.md)） |
| **待推进拼图 ①–③**（第 1 批 + 第 2 批合流） | 🔵 `M1-001` 进行中；其余待推进 | ① 双模型网关与全仓清零火山（`M1-004` + `M2-002` 网关底座）；② 独立双路 `SymPy` 解题真值锁与 Stage-0 导读卡（`M2-001`）；③ 托管沙箱收口（`M1-002`）+ 内联 `<cue>` 语音对齐与修 `L-010`（`M1-003`）+ 自动审片自修闭环（`G1–G4 Lite + G5-Fast + G6`）。详见 [docs/AGENT_DEVELOPMENT_PLAN.md](docs/AGENT_DEVELOPMENT_PLAN.md) 与 [docs/ROADMAP.md](docs/ROADMAP.md) |
| **待推进拼图 ④**（记忆飞轮 + 10 题对比 + 20 题盲测） | ⚪ 待推进 | `agent_memory.sqlite` 同题 `≤ 1.5s` 缓存与报错 `quarantined` 隔离重修飞轮 + 旧版 10 题对比实播（≥ 3.0 分）+ 20 道北师大冻结盲测 & 负责人真机 5 分钟终审；M4 / M6 待后续另批 |

**产品体验官视觉教学基线（`[桌面模拟] 390×844 @2x`，8 维评分 0–4 分，过关线均分 ≥ 3.0 且 ★ 三项 ≥ 3）**：
- 标杆课 `chicken_rabbit_av_v1`：**`3.88`**（✅ 过关；惟公共外壳 `findActiveClipAt` 停顿期闪现末段字幕/Quiz，已立项 `L-010` 于 `M1-003` 修复）
- 旧版 AI 课 6 题实播抽检（**`0/6` 过关**，诊断均分 `1.13`）：`u01_trees_both_ends` **`1.25`**（❌ `t1El` `ReferenceError` 丢 3 条算式）、`u03_meet_motion` **`1.00`**（🔴 红线 #3，`//` 注释崩溃致 `ready=false` 全片死屏）、`u05_cake_fraction` **`1.50`**（❌ 压图、无图例、提前剧透、3.1s 静止）、`u07_surplus_deficit` **`1.13`**（❌ 首帧剧透 6 人、前 4.5s 死屏、叠字遮挡）、`u09_periodic_beads` **`0.75`**（🔴 红线 #1+#3，`answer='绿色'` 错 + `//` 注释崩溃死屏）、`u10_queue_overlap` **`1.13`**（🔴 红线 #1，算 10 人却画 12 圆、`=10` 压圆）。详见 [docs/baseline/M0/BASELINE_REPORT.md](docs/baseline/M0/BASELINE_REPORT.md) 第六节及第 0 批体验官终审报告 `M0_ACCEPTANCE_REPORT.md`。

**最新全量自测结果（2026-12-02，归档入库前实测）**：
- 前端 Vitest：**`38/38` 文件、`271/271` 用例通过**（含全量 Creative SDK A–G 40 图元 · 69 画法 · 39 专题测试及 1,750 帧零碰撞扫描）；
- 前端生产构建（`npm run build`）：主包 **`dist/assets/index-*.js = 280.26 kB`**（gzip `89.30 kB`，`<= 300 kB`；`CreativeToolkitWorkbench` 独立异步分包 `534.28 kB` 不影响主包）；
- 后端 `unittest`：共 **`112` 项、`OK (skipped=19)`**（93 通过 + 19 项因系统 Python 缺 `cv2` 跳过）。

> ⚠️ 下文第一至三节为 **AV Compiler V1（2026-11-30）历史报告数据，作为“待复验基线”保留**，以 M0-001-A 的复跑证据（`docs/baseline/M0/`）为准。已核实：V1 报告“后端 107 项通过”实为 107 项含 19 项跳过（88 通过）。

---

## 一、分支与环境隔离现状（V1 待复验基线）

| 环境 / 分支 | 当前状态 | 音画引擎 | 备注 |
|---|---|---|---|
| **线上生产（`main` / `https://bivvia.com`）** | 🟢 稳定运行（未触碰） | Beat v2（`qwen3-tts-flash` + 11 拍 `beatProgress`） | 严禁未经批准合并或部署 |
| **实验分支（`exp/av-compiler-v1`）** | 🟡 实验开发中，待后续真机审核 | **Audiovisual Compiler V1** + **Creative SDK 40 图元**（`/?toolkit=1`） | 可通过 `/?av_lesson=chicken_rabbit_av_v1` 与 `/?toolkit=1` 独立预览 |

---

## 二、核心交付与验证指标总览（`exp/av-compiler-v1`，V1 待复验基线）

| 验收项 | 实测结果 | 证据文件 |
|---|---|---|
| **前端全量单测（Vitest）** | ✅ **`29/29` 文件，`215/215` 用例通过**（V1 基线；最新已增至 `38/38` 文件、`271/271` 用例） | `npm test` |
| **后端全量单测（Python `unittest`）** | ✅ **共 `107` 项（88 通过 + 19 缺 `cv2` 跳过），0 失败，0 错误**（最新共 `112` 项：93 通过 + 19 跳过） | `python3 -m unittest discover -s server -p 'test_*.py'` |
| **前端生产构建与包体预算** | ✅ **`dist/assets/index-*.js` = `279.85 kB`**（最新 `280.26 kB <= 300 kB`） | `npm run build` |
| **真实语音字级时间戳（CosyVoice 3.0 WS）** | ✅ `cosyvoice-v3-flash / longanhuan` 返回真实字级毫秒时间戳，声学起音实测 `+10~20ms`；鸡兔同笼 5 段音频 **34 个 `precision: "word"` 锚点、48 条多轨 Span、0 告警** | [chicken_rabbit_av_v1.json](public/av_lessons/chicken_rabbit_av_v1.json) |
| **鸡兔同笼新旧版本录屏对比** | ✅ 20 FPS 完整音画实录完成（桌面 Chromium `390×844 @2x` 模拟视口，**非真机**） | 本地验收归档：`audit_after_chicken_rabbit.mp4` / `audit_av_v1_chicken_rabbit.mp4` |
| **真实可见像素同步偏差（非日志）** | ✅ **10 个明确起音节点：`P50 = 24.5 ms`，`P95 = 67.0 ms ≤ 100 ms`**<br>⚠️ 全集 13 点（含 3 个长时慢淡入/三次方缓入）：`P50 = 41.3 ms`，`P95 = 186.0 ms` | 本地验收归档：`av_v1_sync_report.json` |
| **交互控制与沙盒安全（6/6）** | ✅ 倒拖 `32s→55s→32s` 像素差 **`0.0%`** · 真暂停 `0ms` 漂移 · `0.75x/1.25x` 保调变速 · 画布吹哨门禁 · 探索打断与恢复 · `sandbox="allow-scripts"` · `0` 报错 | 同上 |
| **10 道陌生题自主生成（零模板）** | 🟡 **9/10 编译通过** · **8/10 数学精确** · **7/9 完成握手渲染**（实播抽检 0/6 过关，均分 1.13）· 实测暴露 4 类生产前必补门禁（cue 预检、独立算术校验、宿主注入握手、视觉重叠检测） | [unseen_10_report.json](public/av_lessons/unseen/unseen_10_report.json) |

---

## 三、合并上线前的明确阻塞项（Production Blockers，V1 阶段记录；V3.1 对应机制见 ADR-002）

在将 `exp/av-compiler-v1` 合并至 `main` 或开放线上实时自主生成前，**必须完成以下 3 项**：

1. **真实物理手机硬件验真（最高优先级）**：目前仅完成了桌面 Chromium `390×844` 模拟视口录屏，尚未在真实 iPhone Safari / Android Chrome 上验证 AudioContext 解锁、`0.75x/1.25x` 保调变速听感与手指触控交互。
2. **补齐 AI 自主生成 4 道生产质量门禁**（基于 10 道陌生题实测结果）：
   - TTS 前确定性 `cue.phrase` 预检与自动修正（解决 `u02`）；
   - `mathCheck` 置前 Schema + 独立算术求值器 + 图元数量一致性校验（解决 `u09`、`u10`）；
   - 宿主运行时统一注入 `BIVVIA_AV_INIT` 握手外壳，LLM 只输出纯声明式/受控场景（解决 `u03`、`u09` 的 `ready=False`）；
   - 自动化无头视觉重叠 / 占位符 / 运动量 QA 门禁（解决 `u04/u06/u07/u08`）。
3. **项目负责人显式批准**：确认标杆效果及门禁计划后，再分批迁移既有 5 个实验室并决定是否合并部署至 `https://bivvia.com`。
