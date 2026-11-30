# Bivvia / Popbook 视频级视听编译与实时教学架构总览（`ARCHITECTURE.md`）

> **当前版本**：Audiovisual Compiler V1（实验分支 `exp/av-compiler-v1`）  
> **最高研发目标**：**让 AI 自主创造像专业教学视频一样自然流畅、且具备实时交互能力的教学动画，绝不退回固定题型模板库，不绑定单一大模型，不将所有动画预渲染为 MP4。**  
> **关联 ADR**：[ADR-001-audiovisual-compiler.md](adr/ADR-001-audiovisual-compiler.md)

---

## 一、端到端视频级视听编译数据流

```mermaid
flowchart LR
    Q["任意小学数学题\n拍书 / 文本 / 题库"] --> DIR["AI 教学导演\nserver/av_director_service.py\n模型无关: Qwen3.5 / Gemini / GPT / Claude\n(永久禁用火山引擎)"]
    DIR -->|"一次同步产出\n数学验算 + 自然旁白 + cue短语\n+ 多轨动作 + 纯state HTML"| TTS["真实字级时间戳 TTS\nserver/cosyvoice_aligned_tts.py\nCosyVoice 3.0 WS (24kHz PCM)\nword_timestamp_enabled=true"]
    TTS -->|"WAV + 逐字毫秒 tokens\n+ 确定性短语边界校验\n+ 声学 RMS 裁剪"| COMP["Audiovisual Compiler V1\nsrc/core/avCompiler/compiler.ts\ncompile(plan) + 静态安全审计"]
    COMP -->|"确定性多轨 Timeline\n(语音/镜头/物体/图形/公式/焦点/字幕/音效/门禁)"| PLAY["单一统一时钟 Player\nsrc/core/avCompiler/player.ts\nWeb Audio + outputLatency 补偿\n+ 保调变速 + 分段预缓冲"]
    PLAY -->|"私有 MessageChannel\nFRAME(timeMs, state, status)"| SBX["零信任沙盒 Iframe\nsandbox=allow-scripts + 严格 CSP\n纯绝对时间 render(state)"]
    SBX -->|"GATE_COMPLETE / USER_INTERACT / HEIGHT"| PLAY
```

---

## 二、新旧模块职责对照与替换方案（严禁双时钟共存）

| 模块 / 文件 | 旧版职责与局限 | 新版架构定位 | 替换 / 保留策略 |
|---|---|---|---|
| `src/core/avCompiler/compiler.ts` | 无（旧版用 `beatProgress 0..1` 近似整句进度） | **新增核心**：真实字级时间戳编译、多轨冲突检测、资源限额、纯绝对时间 `evaluate(timeline, timeMs)` | **新增，作为唯一时间轴真源** |
| `src/core/avCompiler/audio.ts` | 分散在 `ttsClient.ts` 的单拍 Buffer 播放 | **新增核心**：多段 PCM 自动重采样拼接、边界防爆音淡入淡出、无损 WAV 编码（保调变速）、`ProgressiveAudioBufferTracker` | **新增，统一媒体拼装层** |
| `src/core/avCompiler/player.ts` | `teachingChoreographer.ts` + `ttsClient.ts` 双层状态同步 | **新增核心**：单一音频时钟、`outputLatency` 输出延迟补偿、保调变速（`0.75x/1x/1.25x`）、程序化 `sfx` 轨道、门禁/探索打断与无缝续播 | **新增，彻底取代旧版 Beat 状态机控制权** |
| `src/core/avCompiler/bridge.ts` | `PopbookSandboxBridge v1/v2` 全局 `window.postMessage` | **新增核心**：私有 `MessageChannel` 通信、入站洪泛限流（`<=120/s`）、严格 `GATE_COMPLETE` 校验、静态 HTML 安全审计 + 零外联 CSP 注入 | **新增，供所有 `av_v1` 场景独占使用** |
| `src/engines/multimodal/AvCompiledMultimodalStage.tsx` | 无 | **新增核心**：单时钟视频级播放器 UI（连续可拖动时间轴、章节跳转、保调变速胶囊、互动门禁、零剧透巩固测验） | **新增，挂载于 `UniversalMultimodalStage` 最高优先级分支** |
| `server/cosyvoice_aligned_tts.py` | `server/tts_service.py` 仅走 HTTP REST（无字级时间戳） | **新增核心**：CosyVoice 3.0 WebSocket `word_timestamp_enabled=true` + 24kHz PCM + `<=88` 字防 CTC 退化自动分片 + 中文数字口语确定性对齐验证 | **新增，提供 `/api/v1/tts/aligned` 与 WAV 音频路由** |
| `server/av_director_service.py` | 静态人工样板或 4 步书面文案生成器 | **新增核心**：模型无关 AI 教学导演，一次性产出数学验算 + 旁白 + 语义 cue + 多轨计划 + 纯 `state` HTML，并串行通过 TS 编译器与安全门禁 | **新增，支撑任意陌生题自主创作** |
| `src/engines/UniversalMultimodalStage.tsx` | 挂载 `ChoreographedMultimodalStage` / `LegacyFourStepMultimodalStage` | **单时钟路由总控**：存在 `spec.avPlan` 时仅渲染 `AvCompiledMultimodalStage`，严禁同时启动旧版时钟 | **保留并升级路由守卫** |
| `src/engines/multimodal/InteractiveSandboxStage.tsx` | 承载旧版 `v1/v2` 沙盒与 `SANDBOX_IFRAME_POLICY` | 保留安全策略常量 `SANDBOX_IFRAME_POLICY = 'allow-scripts'` 与遗留题库兼容 | **保留兼容，禁止新增旧版 Beat 特性** |
| `src/core/teachingChoreographer.ts` | v2 11 拍 `beatProgress` 编排器 | **已冻结（Legacy）**：仅用于旧版对比与尚未迁移的存量入口 | **冻结，不再在其上新增功能或小修小补** |
| `src/core/ttsClient.ts` | 单句 TTS 客户端（含移动端 Audio 解锁、`toSpokenText`） | 保留供旧版题库/口播兜底使用，不参与 `av_v1` 主播放时钟 | **保留底层能力，与 `avCompiler.Player` 严格解耦** |
| `src/core/multimodalSpecAdapter.ts` | 多模态规格适配 | 扩展可选字段 `avPlan?: AvCompiledLessonSpec` | **向后兼容扩展** |

---

## 三、多轨语义通道约定（非固定题型枚举，AI 可自由扩展）

编译器本身对通道名完全开放（最多 `64` 条并发独立通道），AI 导演可按任意题目自由定义，推荐语义分组：
- **语音轨**：`clips[]`（真实 CosyVoice 字级时间戳 + 显式思考留白 `gapAfterMs`）
- **镜头轨**：`camZoom`, `camPanX`, `camPanY`
- **角色与物体动作轨**：任意自由命名数值通道（如 `liftWave`, `chicksSit`, `trainX`, `waterLevel`）
- **图形与几何变化轨**：任意自由命名数值通道（如 `diffBar`, `rabbitPairs`, `angleSweep`, `cutProgress`）
- **数学公式轨**：`f1`, `f2`, `f3`, `f4`（离散 `step` 随关键算式发声瞬间点亮，严禁推导前剧透）
- **视觉焦点轨**：`chicksDim`, `spotlightId`, `legScan`
- **字幕轨**：`caption` + 实时音频段口语文本
- **音效轨**：`sfx`（`'whistle' | 'pop' | 'chime' | 'celebrate'`，在播放态由 Web Audio 程序化触发，拖动 seek 时静默）
- **互动事件轨**：`gates[]`（在语义锚点精确暂停音画，仅接受私有 `MessagePort` 匹配的 `GATE_COMPLETE` 后继续）

---

## 四、安全隔离与生产防线

1. **沙盒硬策略**：`<iframe sandbox="allow-scripts">`，永久禁止 `allow-same-origin`、`allow-top-navigation`、`allow-popups`。
2. **零外联 CSP**：自动注入 `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`。
3. **静态安全审计（`auditSandboxHtmlSecurity`）**：拒绝外部脚本、外链样式、`fetch`、`XMLHttpRequest`、`WebSocket`、`sendBeacon`、`eval`/`new Function`、`setInterval`、`localStorage`/`document.cookie`、`window.top`。
4. **运行时防洪泛与资源上限**：`SandboxBridge` 限制 iframe 入站消息 `<= 120 msg/s`；`compile()` 强制限制 `MAX_CLIPS=32, MAX_CUES=256, MAX_ACTIONS=512, MAX_CHANNELS=64, MAX_GATES=16, MAX_DURATION_MS=600_000`。
