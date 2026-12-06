# Changelog

All notable changes to **Popbook / Bivvia** are documented in this file.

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
