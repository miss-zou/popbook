# V1 Unseen 10 题回归夹具说明（冻结基线）

> 冻结日期：2026-12-02  
> 源目录：`public/av_lessons/unseen/`（来自 `exp/av-compiler-v1` @ `f8f2770`）  
> 校验清单：[MANIFEST.sha256](file:///Users/josen/.gemini/antigravity/scratch/popbook/fixtures/regression/v1_unseen/MANIFEST.sha256)

## 1. 夹具包含内容

本目录原样冻结了 `public/av_lessons/unseen/` 下的全部 `.json`、`.html` 与 `unseen_10_report.json`（共 19 个文件：`u01`、`u03`–`u10` 各 1 个 `.json` + 1 个 `.html`，以及 `unseen_10_report.json`；`u02_sum_diff` 因编译阶段被确定性拦截，未生成 `.json`/`.html`）。

### 关于音频 WAV 文件
- `.gitignore` 第 34 行配置了 `public/av_lessons/unseen/audio/*.wav`，因此 10 题生成的 WAV 音频不会纳入 Git 版本库，也未复制进本夹具目录。
- **本地存在性核查与哈希清单**：截至冻结时刻，本地 `public/av_lessons/unseen/audio/` 目录**存在** 29 个 `.wav` 文件（`u01`、`u03`–`u10` 各 `p1/p2/p3` 共 27 个，以及 `u02_sum_diff_p1.wav`、`u02_sum_diff_p2.wav` 共 2 个）。其 SHA256 已记录于 [AUDIO_MANIFEST.sha256](file:///Users/josen/.gemini/antigravity/scratch/popbook/fixtures/regression/v1_unseen/AUDIO_MANIFEST.sha256)（注明：对应 `.wav` 文件被 `.gitignore`，仅本地存在）。

---

## 2. 10 题逐题状态与原始故障记录

根据冻结的 `unseen_10_report.json` 与旧审计报告（[docs/AUDIOVISUAL_TEACHING_AUDIT.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/AUDIOVISUAL_TEACHING_AUDIT.md) 第 5.5 节），各题基线表现及原始故障如下：

| 题号 | 题型 | 编译/TTS 夹具文件 | 基线状态与原始故障说明 |
|---|---|---|---|
| `u01_trees_both_ends` | 植树问题（两端都种） | `u01_trees_both_ends.json` / `.html` | 🟢 **通过**：编译通过（3 clips / 7 cues / 11 spans），答案 `5 棵` 正确，Chromium 握手 `ready=True`，5 棵树与 4 段间隔直观。 |
| `u02_sum_diff` | 和差问题 | *无（仅本地 `p1/p2` WAV）* | ❌ **cue 短语倒写被拒**：2 次尝试均失败。TTS 旁白文本为「先把多出的六颗拿走...」，而 cue 短语写为 `'拿走 6 颗'`（语序倒置），编译器无法匹配精确 token 边界，确定性拒绝并阻止伪造时间戳。 |
| `u03_meet_motion` | 行程相遇问题 | `u03_meet_motion.json` / `.html` | 🔴 **握手 `ready=False`**：编译通过（3 clips / 7 cues / 8 spans），答案 `3 分钟` 正确；但 LLM 自写 `MessageChannel` 握手逻辑不兼容宿主协议（未正确回传或处理握手，导致 `ready=False`），画面两圆点滞留两端未动。 |
| `u04_age_diff` | 年龄差不变问题 | `u04_age_diff.json` / `.html` | 🟡 **占位符残留且画面空**：编译通过（3 clips / 9 cues / 11 spans），答案 `5 年` 正确、`ready=True`；但 HTML 残留 `"审题标题"` 占位符文案且画面偏空简陋。 |
| `u05_cake_fraction` | 分数减法与剩余 | `u05_cake_fraction.json` / `.html` | 🟢 **轻微字叠**：编译通过（3 clips / 8 cues / 8 spans），答案 `3/8` 正确、`ready=True`；8 等分西瓜饼图整体良好，但算式 `8-5=3` 存在轻微文字重叠。 |
| `u06_rect_cut_perimeter` | 正方形拼长方形周长 | `u06_rect_cut_perimeter.json` / `.html` | 🟡 **构图偏差**：编译通过（3 clips / 7 cues / 8 spans），答案 `24 厘米` 正确、`ready=True`；末帧仅画单块 `8 cm` 方形，未完整呈现两块 `4 cm` 正方形拼接周长边。 |
| `u07_surplus_deficit` | 盈亏问题 | `u07_surplus_deficit.json` / `.html` | 🟡 **文字被遮挡**：编译通过（3 clips / 7 cues / 9 spans），答案 `6 个小朋友，22 个苹果` 正确、`ready=True`；`6 人·22 苹果` 文字与头像及 `少2个` 圆点发生叠压遮挡。 |
| `u08_reverse_water` | 倒推还原问题 | `u08_reverse_water.json` / `.html` | 🟡 **文字被遮挡（且含占位符）**：编译通过（3 clips / 7 cues / 10 spans），答案 `20 升` 正确、`ready=True`；橙色向上箭头遮挡了 `10 × 2 = 20` 与验算文字（HTML 中同样存在 `"审题标题"` 默认文案）。 |
| `u09_periodic_beads` | 周期余数找规律 | `u09_periodic_beads.json` / `.html` | 🔴 **双故障（握手 `ready=False` + 答案错误）**：虽 2 次尝试后编译通过（3 clips / 7 cues / 7 spans），但：① `answer` 字段幻觉写成 `"绿色"`，而 `mathCheck` 与正确答案应为 `"蓝"`（`19 ÷ 4 = 4...3`，第 3 颗为蓝色；answer 字段未命中正确答案，但 mathCheck 文本含‘蓝’，eval 脚本因此误判通过）；② HTML 握手失败 `ready=False`（如回传 `{type: 'FRAME_DONE'}`、监听 `state.p1Reveal` 而非 `state.channels` 等），沙盒未动。 |
| `u10_queue_overlap` | 排队重叠问题 | `u10_queue_overlap.json` / `.html` | 🟡 **图数不符**：编译通过（3 clips / 9 cues / 12 spans），`answer` 为 `"10 个"`（算式 `6+5-1=10` 正确），`ready=True`；但画面画出 `1..12` 共 12 个圆圈而非 10 人，且 `=10` 有轻微叠压。 |

*(注：旧 `unseen_10_report.json` 中记录 `u09_periodic_beads` 的 `mathMatch: true` 是因为旧版评测脚本或报告生成时 `mathCheck` 文本中包含了 `"蓝"` 子串；但 `u09` 的 `answer` 实际为 `"绿色"`，属于明确的字段矛盾故障。)*

---

## 3. 鸡兔同笼标杆资产校验记录

- **SHA256 清单**：[chicken_rabbit_av_v1.MANIFEST.sha256](file:///Users/josen/.gemini/antigravity/scratch/popbook/fixtures/regression/chicken_rabbit_av_v1.MANIFEST.sha256)
  - `public/av_lessons/chicken_rabbit_av_v1.json`: `bc57dbc7360e5f160a64cb36feb74331f835bfc5a2aa66d09b3615de4cde01e7`
  - `public/av_lessons/audio/cr_av_v1_p1_observe.wav`: `36b049f0ae923c8b09dc8f868aac39b305b30af1a4a1851a3abaf0afeb01c8e8`
  - `public/av_lessons/audio/cr_av_v1_p2_whistle_idea.wav`: `4bfc03a8610429a94676022caec4f12e34a5743c0d56a9d6c1f1a4d3eda9a22a`
  - `public/av_lessons/audio/cr_av_v1_p3a_lift_chicks.wav`: `ad6c0adb4e0edaa773185dc425265b88ca0ea877b2515d84466b3e22f16f6f11`
  - `public/av_lessons/audio/cr_av_v1_p3b_rabbits_group.wav`: `7df3a01a88803bd1665dc11ca78d87ada5d32a04604acda5354c47663c9c3ee3`
  - `public/av_lessons/audio/cr_av_v1_p4_verify_quiz.wav`: `a8c62b32c562cf51debf36779eaad81da827c9e44c0999b9abb58be1611d380c`
- **TypeScript `compile(plan)` 实测核对结果**：
  - `clips`: `5`
  - `cues`: `34`
  - `spans`: `48`
  - `gates`: `1`
  - `durationMs`: `73095`
