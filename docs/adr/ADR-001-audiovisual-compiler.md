# ADR-001: 采用 Bivvia Audiovisual Compiler 统一语义时间轴替代粗粒度 Beat / 百分比驱动

- **状态**：已接受（实验分支 `exp/av-compiler-v1` 实现并验证；生产发布待项目负责人完成真机体验审核后批准）
- **日期**：2026-11-30
- **关联文档**：[ARCHITECTURE.md](../ARCHITECTURE.md)、[TEACHING_CHOREOGRAPHER_SPEC.md](../TEACHING_CHOREOGRAPHER_SPEC.md)、[ANIMATION_QUALITY_STANDARD.md](../ANIMATION_QUALITY_STANDARD.md)、[AGENTS.md](../../AGENTS.md)

---

## 1. 背景与问题

在 Popbook 前两代视听方案中，我们依次经历了：
1. **v1 粗粒度 4 步协议（`POPBOOK_SYNC`）**：整段 10–33 秒语音仅对应一次静态状态切换，实录静止率高达 `64.6%–96.5%`，且存在 `setTimeout(5400)` 腰斩语音。
2. **v2 分拍音频时钟（`teachingChoreographer.ts` + `PopbookSandboxBridge v2`）**：虽然将静止率降至 `0%`、连贯句间衔接压至 `43ms`，但仍存在三项结构性天花板：
   - **以“整拍播放百分比 `beatProgress (0..1)`”近似语义时机**：每句话内部各个数学关键词的实际发声时刻仍靠比例推断，动作仍带有“配朗读的教具感”；
   - **强迫将连贯教学拆碎为 10+ 个短音频段**：影响真人自然呼吸与整段情感起伏；
   - **缺乏统一多轨状态机与确定性反跳**：拖动时间轴回看时无法按绝对时间纯函数还原完整画面。

---

## 2. 架构决策

引入并生产级加固 **Bivvia Audiovisual Compiler V1**（`src/core/avCompiler/` + `server/cosyvoice_aligned_tts.py`），确立以下不可违背的核心架构决定：

1. **真实字级时间戳唯一来源**：
   - 经在线实测，阿里云百炼 **CosyVoice 3.0 HTTP REST** 不返回字级时间戳，但 **CosyVoice 3.0 WebSocket（`wss://dashscope.aliyuncs.com/api-ws/v1/inference`，`cosyvoice-v3-flash`，`format: "pcm"`, `sample_rate: 24000`, `word_timestamp_enabled: true`）** 直接返回逐字毫秒级 `{text, begin_index, end_index, begin_time, end_time}`，且无 MP3 帧填充偏移；
   - 经实听与 RMS 声学校验，默认选用 **`longanhuan`**（自然笑意与起伏最佳，与真实 WAV 起音偏差约 `+10–20ms`），同时兼容 `longxiaoxia_v3` / `longxiaochun_v3`；
   - 针对实测抓出的两项上游特性——**① 数字口语归一化（`8→八`, `2→两`, `16→十六`）** 与 **② 单段超 ~100 字 / ~22 秒后 CTC 对齐器出现 `6ms` 退化坍塌**——落地 **确定性词边界验证映射器（`resolve_cue_phrase_in_tokens`）** 与 **`<= 88` 字句界自动分片拼接**，绝不按字数比例猜测时间戳。

2. **单一统一时钟与严格零双时钟**：
   - `UniversalMultimodalStage` 在检测到 `spec.avPlan` 时，独占挂载 `AvCompiledMultimodalStage`（内部仅实例化一个 `avCompiler.Player` 与一条私有 `MessageChannel` `SandboxBridge`）；旧版 `teachingChoreographer.ts` 与 `ttsClient.speak()` 完全不启动，从根本上消灭双时钟竞争与漂移。
   - 保留生产级体验能力：
     - **输出延迟补偿**：读取 `AudioContext.outputLatency + baseLatency`（钳制 `[0, 250ms]` 并支持设备标定覆盖），让可见帧与扬声器发声对齐；
     - **保调变速（`0.75x / 1.0x / 1.25x`）**：`1.0x` 走采样级 `AudioBufferSourceNode`；`rate !== 1.0` 时由同一拼接后的 `AudioBuffer` 无损封装内存 WAV Blob，交由 `HTMLAudioElement (preservesPitch = true)` 在同一 `Player` 时钟下播放，杜绝花栗鼠变调；
     - **自动采样率重采样与边界防爆音淡入淡出**（兼容 24kHz CosyVoice 与 48kHz Mac/iPhone 设备）；
     - **分段预缓冲地平线（`ProgressiveAudioBufferTracker`）**：后续段落未就绪时自动进入 `buffering` 暂停音画，绝不允许声音独跑而画面冻结。

3. **绝对时间纯函数渲染与模型无关 AI 导演**：
   - 所有多轨状态（语音、镜头 `camZoom/Pan`、角色/物体、图形变化、公式槽、焦点、字幕、程序化音效 `sfx`、互动门禁 `gates`）经 `compile(plan)` 静态检验并编译为确定性 `Timeline`，任意时刻仅由 `evaluate(timeline, timeMs)` 还原；
   - 沙盒 iframe 严格维持 `sandbox="allow-scripts"`（禁止 `allow-same-origin`）+ 零外联 CSP + 私有 `MessageChannel` 限流（`<= 120 msg/s`）+ 静态安全审计；
   - AI 教学导演（`server/av_director_service.py`）保持 OpenAI 兼容模型无关接口（默认阿里百炼 `qwen3.5-plus`，严禁火山引擎 API），严禁退回固定题型动画模板库。

---

## 3. 遗留与后续演进

- 旧版 4 步/v2 播放链路暂保留用于兼容题库中尚未重新编译的历史题目，严禁围绕旧版 Beat 同步继续修补功能；
- 生产环境上线前，须由项目负责人在真实物理 iPhone / Android 手机上核验端到端音画观感与同步延迟后再合并至 `main` 并部署。
