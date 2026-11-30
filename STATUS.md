# Popbook / Bivvia 项目运行状态（STATUS）

> **更新时间**：2026-11-30  
> **线上生产分支**：`main`（`3711c8e`，运行于 `https://bivvia.com`，**保持未动**）  
> **当前实验分支**：`exp/av-compiler-v1`（Bivvia Audiovisual Compiler V1 集成与验证完成，**等待项目负责人真机审核与批准**）

---

## 一、分支与环境隔离现状

| 环境 / 分支 | 当前状态 | 音画引擎 | 备注 |
|---|---|---|---|
| **线上生产（`main` / `https://bivvia.com`）** | 🟢 稳定运行（未触碰） | Beat v2（`qwen3-tts-flash` + 11 拍 `beatProgress`） | 严禁未经批准合并或部署 |
| **实验分支（`exp/av-compiler-v1`）** | 🟡 实验验收完成，待真机审核 | **Audiovisual Compiler V1**（CosyVoice 3.0 WS 真实字级时间戳 + 多轨绝对时间轴 + 统一音频时钟 + 私有 `MessageChannel`） | 可通过 `/?av_lesson=chicken_rabbit_av_v1` 独立预览 |

---

## 二、核心交付与验证指标总览（`exp/av-compiler-v1`）

| 验收项 | 实测结果 | 证据文件 |
|---|---|---|
| **前端全量单测（Vitest）** | ✅ **`29/29` 文件，`215/215` 用例通过**（含新增 8 组 AV Compiler 核心单测） | `npm test` |
| **后端全量单测（Python `unittest`）** | ✅ **`107` 项通过，0 失败，0 错误**（含新增 4 项 CosyVoice 字级时间戳与容错测试） | `python3 -m unittest discover -s server -p 'test_*.py'` |
| **前端生产构建与包体预算** | ✅ **`dist/assets/index-*.js` = `279.85 kB`（`273K ≤ 300 KB`）** | `npm run build` |
| **真实语音字级时间戳（CosyVoice 3.0 WS）** | ✅ `cosyvoice-v3-flash / longanhuan` 返回真实字级毫秒时间戳，声学起音实测 `+10~20ms`；鸡兔同笼 5 段音频 **34 个 `precision: "word"` 锚点、48 条多轨 Span、0 告警** | [chicken_rabbit_av_v1.json](file:///Users/josen/.gemini/antigravity/scratch/popbook/public/av_lessons/chicken_rabbit_av_v1.json) |
| **鸡兔同笼新旧版本录屏对比** | ✅ 20 FPS 完整音画实录完成（桌面 Chromium `390×844 @2x` 模拟视口，**非真机**） | 旧：[audit_after_chicken_rabbit.mp4](file:///Users/josen/.gemini/antigravity/brain/ebb62089-4eb2-4697-9570-6bf352125b3c/audit_after_chicken_rabbit.mp4)<br>新：[audit_av_v1_chicken_rabbit.mp4](file:///Users/josen/.gemini/antigravity/brain/ebb62089-4eb2-4697-9570-6bf352125b3c/audit_av_v1_chicken_rabbit.mp4) |
| **真实可见像素同步偏差（非日志）** | ✅ **10 个明确起音节点：`P50 = 24.5 ms`，`P95 = 67.0 ms ≤ 100 ms`**<br>⚠️ 全集 13 点（含 3 个长时慢淡入/三次方缓入）：`P50 = 41.3 ms`，`P95 = 186.0 ms` | [av_v1_sync_report.json](file:///Users/josen/.gemini/antigravity/brain/ebb62089-4eb2-4697-9570-6bf352125b3c/scratch/audit_av_v1_chicken_rabbit/av_v1_sync_report.json) |
| **交互控制与沙盒安全（6/6）** | ✅ 倒拖 `32s→55s→32s` 像素差 **`0.0%`** · 真暂停 `0ms` 漂移 · `0.75x/1.25x` 保调变速 · 画布吹哨门禁 · 探索打断与恢复 · `sandbox="allow-scripts"` · `0` 报错 | 同上 |
| **10 道陌生题自主生成（零模板）** | 🟡 **9/10 编译通过** · **8/10 数学精确** · **7/9 完成握手渲染** · 实测暴露 4 类生产前必补门禁（cue 预检、独立算术校验、宿主注入握手、视觉重叠检测） | [unseen_10_report.json](file:///Users/josen/.gemini/antigravity/scratch/popbook/public/av_lessons/unseen/unseen_10_report.json) |

---

## 三、合并上线前的明确阻塞项（Production Blockers）

在将 `exp/av-compiler-v1` 合并至 `main` 或开放线上实时自主生成前，**必须完成以下 3 项**：

1. **真实物理手机硬件验真（最高优先级）**：目前仅完成了桌面 Chromium `390×844` 模拟视口录屏，尚未在真实 iPhone Safari / Android Chrome 上验证 AudioContext 解锁、`0.75x/1.25x` 保调变速听感与手指触控交互。
2. **补齐 AI 自主生成 4 道生产质量门禁**（基于 10 道陌生题实测结果）：
   - TTS 前确定性 `cue.phrase` 预检与自动修正（解决 `u02`）；
   - `mathCheck` 置前 Schema + 独立算术求值器 + 图元数量一致性校验（解决 `u09`、`u10`）；
   - 宿主运行时统一注入 `BIVVIA_AV_INIT` 握手外壳，LLM 只输出纯 `render(state)`（解决 `u03`、`u09` 的 `ready=False`）；
   - 自动化无头视觉重叠 / 占位符 / 运动量 QA 门禁（解决 `u04/u06/u07/u08`）。
3. **项目负责人显式批准**：确认标杆效果及门禁计划后，再分批迁移既有 5 个实验室并决定是否合并部署至 `https://bivvia.com`。
