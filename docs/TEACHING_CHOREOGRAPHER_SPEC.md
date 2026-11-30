# Popbook AI Teaching Choreographer 技术架构规范（v2.0 → 升级演进至 Audiovisual Compiler V1）

> **⚠️ 重要架构演进通知（2026-11-30）**：本文件记录的 v2.0 粗粒度分拍 `beatProgress (0..1)` 架构已于实验分支 `exp/av-compiler-v1` **正式冻结为 Legacy 兼容层**，并由 **Bivvia Audiovisual Compiler V1**（真实 CosyVoice 3.0 WebSocket 字级时间戳 + 多轨绝对时间 `evaluate(timeline, timeMs)` + 单一音频时钟 `Player` + 私有 `MessageChannel` `SandboxBridge`）全面接棒。  
> **新开发与 AI 自主生成教学动画请以以下权威文档为准**：
> - 新架构与模块替换方案：[ARCHITECTURE.md](ARCHITECTURE.md)
> - 架构决策记录：[ADR-001-audiovisual-compiler.md](adr/ADR-001-audiovisual-compiler.md)
> - 严禁围绕旧版 `teachingChoreographer.ts` 的 `beatProgress` 百分比同步继续小修小补！

> 文档状态：Legacy 兼容归档（2026-11-30）  
> 适用范围：尚未迁移至 `av_v1` 的存量旧实验室向后兼容。  
> 核心目标：**以真实音频播放进度为唯一时间基准，彻底终结“固定延时猜测语音进度”和“长段朗读配静态教具”的音画脱节架构。**

---

## 1. 架构痛点复盘：为什么 v1 架构必然导致音画脱节？

在 `PopbookSandboxBridge v1`（2026-11-30 审核基线）中，系统存在四处结构性缺陷：

1. **粗粒度步骤同步（仅 4 步 `step: 0..3`）**：宿主只在切到 `①审题 / ②思路 / ③推演 / ④巩固` 时发送一次 `POPBOOK_SYNC`，单步语音长达 `10s–33.65s`，但沙盒内只有 1 次 `0.3s–1.9s` 的动画，随后全程静止（实测 5 个实验室语音期间画面静止率高达 **`64.6%–96.5%`**）。
2. **固定延时猜测语音进度**：沙盒内部依赖 `setTimeout(750)` / `setTimeout(5400)` 盲推或盲播动画，完全不知道教师语音当前讲到哪一个词、哪一个公式。例如 `day_night_orbit` 在 `PopbookHomeView.tsx` 中硬编码 `scheduleAdvance(5400)`，导致 9.58 秒的 CosyVoice 教师语音在 `00:05.35` 被强行腰斩。
3. **伪暂停（Pause = Stop）**：旧版 `UniversalMultimodalStage` 暂停时直接调用 `tts.stop()` 销毁音频，恢复时只能重头再念一整步，无法做到在某句话中间暂停并原位续播。
4. **`POPBOOK_HEIGHT` 高度消息风暴**：沙盒内 `ResizeObserver` 在 iframe `height 0.22s ease` 过渡期间每帧反复上报高度，单个 17 秒实验室即产生 30+ 次无效重排。

---

## 2. CosyVoice 语音时间戳能力实测结论

2026-11-30 在生产环境同源接口上对阿里云百炼 **`cosyvoice-v3-flash`（音色 `longxiaoxia_v3`）** 进行了真实探测：

- **测试接口**：`POST https://dashscope.aliyuncs.com/api/v1/services/audio/tts/SpeechSynthesizer`（附带 `word_timestamp_enabled: true`）
- **实测结果**：`HTTP 200`，返回体 `output` 仅含 `['audio', 'finish_reason']`，`audio` 仅含 `['data', 'expires_at', 'id', 'url']`，**`has_timestamps_field = False`**。
- **官方能力边界核实**：百炼 CosyVoice 字级/句级时间戳仅通过 **流式 WebSocket SDK（`dashscope.audio.tts_v2`）** 推送，非当前零依赖标准库 HTTP REST 链路提供。

### 关键架构决策：**分拍语义音频（Segmented Beats） + 真实 `HTMLAudioElement` 60fps 时钟**

在零新增外部依赖且保持秒级首音的前提下，确立如下**通用时间轴方案**：

1. **语音与剧本同源拆拍**：禁止先生成一整段 15–30 秒解题文案再去猜节点。每道题的讲解被编排为 **8–14 个语义节拍（`TeachingBeat`）**，每拍语音严格控制在 **12–34 字（真实音频时长约 `2.5s–5.5s`）**，每拍对应**一个清晰的视觉教学动作（`cue`）**。
2. **双拍预取消除句间卡顿**：播放 `beats[i]` 时，编排器立刻并行预取 `beats[i+1]` 与 `beats[i+2]` 的 CosyVoice MP3 音频到浏览器 Blob 缓存，句间切换零等待。
3. **真实音频时钟驱动 60fps 动画进度**：`ttsClient` 通过 `requestAnimationFrame` 持续读取真实 `HTMLAudioElement.currentTime / duration`，计算精确的归一化进度 `beatProgress ∈ [0, 1]`，经由 `PopbookSandboxBridge v2` 实时驱动沙盒内每一帧补间动画。
4. **未来无痛升级 WebSocket 字级时间戳**：因为沙盒只消费标准化的 `POPBOOK_BEAT_START` 与 `POPBOOK_TIMELINE_TICK (beatProgress, audioTimeMs, audioDurationMs)`，未来若后端接入百炼流式 WebSocket 字时间戳，只需在 `TeachingChoreographer` 内部追加可选 `wordCue` 事件，**所有沙盒 HTML 与 Generative UI 合约 100% 向前兼容，无需重写。**

---

## 3. 核心模块职责划分

### 3.1 `src/core/ttsClient.ts` 与 `server/tts_service.py`（Qwen3-TTS-Flash 真人感音色 + Web Audio 静音裁剪无缝引擎）

针对“音色机械死板（播音腔）”与“分拍句间卡顿”两大听感痛点，2026-11-30 完成端云协同双升级：

1. **云端主音色升级为 `qwen3-tts-flash`（`Cherry / Serena / Ethan`）与并发限流保护**：
   - 经实听盲测对比，旧版 `cosyvoice-v3-flash` 的 `longxiaoxia_v3` 缺乏微笑感与起伏，接近机械播音/客服腔；升级后的百炼 **`qwen3-tts-flash`**（默认 `xiaohe → Cherry 芊悦`，`xiaoxiao → Serena 苏瑶`，`yunxi → Ethan 晨煦`）自带自然呼吸、微笑感与抑扬顿挫，且保留 `cosyvoice-v3-flash` 为异常自动兜底链。
   - 输出 24kHz 无损 `audio/wav`（`server/api.py` 按载荷魔数自动返回 `Content-Type: audio/wav`），在浏览器端 `AudioContext.decodeAudioData()` 解码 `< 1ms` 且彻底消除 MP3 编码器帧填充延迟；服务端合成前自动经 `polish_natural_chinese_tts_text()` 清除中数间人工空格，消除“露出的[停顿]8[停顿]个”机械断句。
   - **高并发防卡死机制**：服务端对 `qwen3-tts-flash` 施加 `Semaphore(2)` 并发闸门 + `220ms` 发车错峰 + `8.5s` 单次超时 + `HTTP 429`/网络超时自动重试；前端编排器将 `beat[i+2]` 串联到 `prepareNext(beat[i+1])` 之后预取（单客户端并发恒 `<= 2`）；`ttsClient.speak()` 严格区分共享预取超时与用户主动 `stop()`，并在 `decodeAudioData`（`2.5s`）与 `AudioContext.resume()`（`400ms`）加硬超时兜底，数学级杜绝 `tts=loading` 死锁。
2. **自动首尾静音裁剪（`detectActiveSpeechWindow`）**：
   - 实测 CosyVoice 3.0 每段 MP3 自带 **`87–480ms` 首部静音**与 **`86–478ms` 尾部静音**，直接首尾相接叠加上 `<audio>` 切源解码会产生高达 `937–1,484ms` 的句间断层。
   - `prefetch()` / `prepareNext()` 在后台提前将 MP3 解码为内存 `AudioBuffer` 并按 `10ms` RMS 窗口（阈值 `-37 dB`）计算精确有效发声窗 `[speechStartSec, speechEndSec]`，保留 **`30ms` 自然起音 + `60ms` 自然尾音**，外加 `8ms` 淡入 / `18ms` 淡出 `GainNode` 包络，零爆音、零吞字。
2. **零卡顿采样级衔接（`rate === 1.0x` 默认走 Web Audio `AudioBufferSourceNode`）**：
   - 上一拍到达 `speechEndSec` 触发 `onended` 时，若下一拍 `pauseAfterMs <= 30` 且已完成预解码，编排器同步在同一事件循环内启动下一拍 `source.start(now, speechStartSec, activeDur)`，实测连贯句间衔接延迟仅 **`1–6ms`**（全片连贯衔接平均 **`45ms`**）。
   - `finishOnce()` 先触发 `onEnd` 再判断 `sessionSeq`，无缝切拍期间不发出瞬态 `idle` 状态，彻底消除教师状态条闪烁。
   - 变速播放（`0.75x / 1.25x`）或无 `AudioContext` 环境自动回落至 `HTMLAudioElement`（保留 `preservesPitch = true`）。
3. **真实音频时钟与毫秒级断点续播**：
   - `onProgress({ currentTimeMs, durationMs, ratio })` 仅按有效发声窗 `[speechStartSec, speechEndSec]` 实时映射 `0..1`，确保动画严格从“第一个字发声”开始动、在“最后一个字落音”收口。
   - `pause()` / `resume()` 同时支持 Web Audio 与 `HTMLAudioElement` 的原位毫秒断点暂停与恢复（实测漂移 `0.000s`）。

### 3.2 `src/core/teachingChoreographer.ts`（通用教学编排状态机）

导出纯状态机 `createTeachingChoreographerController`，不耦合任何具体题型，数据契约如下：

```ts
export interface TeachingInteractiveGate {
  id: string;        // 例: "gate_whistle_lift"
  prompt: string;    // 面向学生的温和互动邀请文案
  skipLabel?: string;// 兜底代操作按钮，如 "帮我吹哨 →"
}

export interface TeachingBeat {
  id: string;                            // 唯一拍 ID，如 "b6_lift_legs_count_16"
  stepIndex: 0 | 1 | 2 | 3;              // 映射至顶部四步导航 ①审题/②思路/③推演/④巩固
  narration: string;                     // 本拍口语化教师语音（<= 34 字）
  caption: string;                       // 屏幕上方高可读焦点标题
  cue: string;                           // 语义动作指令名（驱动沙盒具体动画）
  cueParams?: Record<string, unknown>;   // 可选结构化参数
  pedagogicalGoal: string;               // 教学目标：这一拍学生要看懂什么
  pauseAfterMs?: number;                 // 刻意留白/学生思考停顿（默认 380ms，思考拍可设 900–1200ms）
  interactiveGate?: TeachingInteractiveGate; // 互动关卡：本拍讲完自动停住等学生动手
}

export interface TeachingChoreography {
  version: '2.0';
  beats: TeachingBeat[];
}
```

#### 状态机硬性不变量（全部覆盖于 `teachingChoreographer.test.ts`）
1. **有声模式下绝对禁止用固定延时推进到下一拍**：只认真实 `audio.onEnd`（若遇到音频错误走受控兜底）。
2. **思考停顿（`pauseAfterMs`）与互动关卡（`interactiveGate`）严格在语音播完后触发**，不会提前打断句子。
3. **自由探索打断与无缝续讲**：学生在讲解中途操作沙盒（拖动滑块、点击物体）触发 `POPBOOK_INTERACTED` → 编排器调用 `handleUserInteracted()` 原位暂停语音并切入 `userExploring: true` → 点击「▶ 回到老师讲解」调用 `resumeGuidedFromExploration()`，发送 `reason: 'resume_guided'`，沙盒自动复位引导参数，语音从原毫秒断点继续。
4. **跳转防串台**：`goBeat(idx)` / `goStep(stepIdx)` 立即递增 `runSeq`、中止旧拍音频与计时器、重置进度并同步下发新拍 `POPBOOK_BEAT_START`。

### 3.3 `PopbookSandboxBridge v2`（`src/engines/multimodal/InteractiveSandboxStage.tsx`）

严格维持零信任安全沙盒隔离：**`<iframe sandbox="allow-scripts">`**（严禁 `allow-same-origin`、`allow-top-navigation`、`allow-popups`），所有双向消息校验 `event.source === iframe.contentWindow`。

#### 宿主 → 沙盒（Host → Iframe）

| 消息 `type` | 触发时机 | 关键字段 | 沙盒职责 |
|---|---|---|---|
| `POPBOOK_BEAT_START` | 切拍 / `POPBOOK_READY` 首次握手 / 跳拍 | `beatId, beatIndex, totalBeats, stepIndex, cue, cueParams, narration, caption, isPlaying, interactiveGate, beatProgress` | 切换场景舞台到该语义 `cue` 的初始态，退出自由探索态，更新公式槽与聚焦镜头 |
| `POPBOOK_TIMELINE_TICK` | 音频播放期间 60fps | `beatId, cue, audioTimeMs, audioDurationMs, beatProgress (0..1), isPlaying` | **直接用 `beatProgress` 驱动本拍动画关键帧**（如波浪扫过 1→8、计数器滚动、差值条展开、虚线圈出） |
| `POPBOOK_PLAYBACK_STATE` | 暂停 / 恢复 / 退出自由探索 | `isPlaying, reason?: 'normal' \| 'resume_guided'` | 暂停时冻结舞台补间；收到 `resume_guided` 时复位手动滑块并无缝回到老师引导态 |
| `POPBOOK_SYNC`（v1 兼容） | 尚未升级 v2 的旧实验室 | `step, stepRunNonce, isPlaying, quizSolved` | 100% 保持既有 4 步实验室兼容，零回归 |

#### 沙盒 → 宿主（Iframe → Host）

| 消息 `type` | 触发时机 | 关键字段 | 宿主职责 |
|---|---|---|---|
| `POPBOOK_READY` | 沙盒脚本初始化完成 | 无 | 立即推送当前拍 `POPBOOK_BEAT_START`（若已有进度同时补发 `POPBOOK_TIMELINE_TICK`） |
| `POPBOOK_HEIGHT` | 沙盒内容高度真实变化 | `height` | **去重防风暴**：仅当 `Math.abs(clamped - lastAppliedHeight) >= 4px` 时更新 iframe 高度 |
| `POPBOOK_GATE_COMPLETED` | 学生在互动关卡点击指定元素（如吹哨按钮） | `gateId` | 核验 `gateId` 匹配当前等待关卡后，自动推进到下一拍并恢复老师语音 |
| `POPBOOK_INTERACTED` | 学生在非关卡时主动拖动参数/自由探索 | 无 | 原位暂停教师语音，弹出「✨ 自由探索中 · ▶ 回到老师讲解」提示条 |
| `POPBOOK_VISUAL_DONE`（v1 兼容） | 旧版 4 步实验室 | `step, stepRunNonce` | 严格校验 `step` 与 `stepRunNonce` 后触发旧版步进 |

### 3.4 零剧透舞台布局策略（`UniversalMultimodalStage` + `Planar25DView`）

- 当 `spec.choreography` 存在时：
  - 顶部显示：四步进度条 → 44px 林老师状态条 → **可点击分拍实时进度胶囊条**（每拍宽度按真实 `beatProgress` 填充，互动关卡标琥珀色）→ **当前句焦点字幕卡** → 沙盒画布。
  - **严格零剧透**：在 Step ①/②/③（推演完成前）隐藏底部会剧透全部推导步骤与最终答案的 `ThinkingStepInsightCard`，仅在进入 Step ④（巩固考考你）时展示交互测验与口诀卡片。

---

## 4. 对 Phase-2 Generative UI 自由代码生成的兼容性

本架构**绝不退回固定题型动画模板**。未来接入实时 Generative UI 大模型生成任意题目的交互教学动画时，LLM 只需一次性输出标准 JSON 包：

```json
{
  "choreography": {
    "version": "2.0",
    "beats": [
      {
        "id": "b1_...",
        "stepIndex": 0,
        "narration": "……",
        "caption": "……",
        "cue": "scene_setup",
        "pedagogicalGoal": "……",
        "pauseAfterMs": 400
      }
    ]
  },
  "htmlCode": "<!DOCTYPE html>...监听 POPBOOK_BEAT_START 与 POPBOOK_TIMELINE_TICK，根据 cue + beatProgress 绘制 60fps 教学动画..."
}
```

前端直接将 `choreography` 交给 `TeachingChoreographer`，将 `htmlCode` 注入 `<iframe sandbox="allow-scripts" srcDoc={htmlCode} />`，即可让任意新题天生具备**真实音频时钟驱动、逐句音画同步、思考留白、互动关卡与自由探索打断**能力。
