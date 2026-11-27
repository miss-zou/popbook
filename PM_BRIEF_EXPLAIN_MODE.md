# 需求交接：扫题后「动画讲解」模式（解答说明 × 动画 严格同步）

## 1. 问题（用户原话提炼）
现在扫题进入播放器后只有「4 幕 + 猜一猜 + 拖滑杆」的**探究式交互**，学生要自己摸索，**不够主动、不能完整帮学生解出这道题**。
需要新增：**针对当前这道题的完整解答说明 + 配套动画**，要求：
- 解答说明与动画**逐句一致**（说到哪、动画就演到哪，字幕文本 = 步骤文本，同一份数据）。
- 动画**该停顿时停顿**（关键结论处停住，等学生看清 / 语音读完）。
- 动画**该闪亮时闪亮**（讲到哪个格子/人物/面/切口，就让它在 3D 场景里闪烁高亮）。
- 目的：配合解题思路，让学生更容易看懂解答过程。

## 2. 产品方案
### 2.1 入口与模式
- 播放器顶部新增分段开关：`🎬 动画讲解` | `🧩 自己探究`（现有 4 幕交互保留为「自己探究」）。
- **从扫题进入（scan_modal → player）默认进入「动画讲解」并自动播放**（约 0.7s 延迟等 3D 场景加载）；从首页/教材库进入默认「自己探究」。
- 切到「动画讲解」即从第 1 步自动播放；讲解针对**当前参数**（学生在探究里改过涂色/折线/速度/展开图，讲解按改后的题生成）。

### 2.2 讲解模式界面（390×667 首屏优先）
1. 步骤分段进度条（n 段，当前段高亮）。
2. **字幕条**（替代原蓝色幕字幕）：`步骤标签` + 当前步骤说明文字 + 可选公式行（醒目样式）。
3. 3D 舞台（复用现有 4 个引擎）+ 舞台浮层：关键步停顿时显示「⏸ 停一停，看清楚」chip；停顿期间底部倒计时细条（CSS 动画，时长 = 停顿时长/倍速）。
4. 控制条：⏮ 上一步 / ▶ 播放·⏸ 暂停·↺ 重播 / ⏭ 下一步 / 倍速 0.75x·1x·1.25x / 「第 i/n 步」。
5. **解答说明列表**：完整列出所有步骤（已讲 ✓ 灰显、当前高亮、未讲可见），点任一步跳转。
6. 播完后显示答案卡 + 按钮「🧩 自己动手试一试」（切回探究）与「✏️ 同原理小题」。
- 讲解模式下隐藏：幕 Tab、幕字幕、参数 What-If 栏、猜一猜、提示/解法/小题按钮行、重置按钮；`revealVerdict=true`；GridFold `interactiveEdit=false`。
- 学生在讲解中拖动引擎滑杆/预设按钮 → 自动暂停。

### 2.3 时间轴（每一步的数据结构）
```ts
interface SolutionStep {
  id: string; label: string;          // 如「④ 折起 90°」
  text: string;                       // 字幕 = 说明列表 = 语音，三处同一字符串
  formula?: string;
  camera?: CameraPreset;              // 进入该步切换机位
  from?: number;                      // 进入时先瞬移到此进度
  to: number; moveMs: number;         // 进度补间（easeInOut）
  holdMs: number;                     // 到达后停顿；默认 max(2600, 字数×165ms)
  spotlight?: SpotlightSpec;          // 闪亮目标
  slicePatch?: Partial<SolidSliceParams>; // 立体切割切换刀角
  selectFace?: number | null;         // 正方体选中面
  keyMoment?: boolean;                // 关键停顿（显示“停一停”）
}
```
播放状态机：进入步骤 →（moving：补间进度）→ 到达时触发**闪烁爆发**（3 次快闪 ~1.6s，之后呼吸常亮）→ holding 停顿 ≥ holdMs/倍速，**且语音读完**（开启语音时；兜底超时 +8s）→ 下一步。暂停时取消语音、恢复后顺延计时。暂停状态下点上/下一步：直接显示该步终态并闪烁。

### 2.4 闪亮（Spotlight）能力——给 4 个引擎加可选 `spotlight` prop
`spotlight = { ...spec, phase: 'moving'|'holding', pulseKey }`，用 `key={pulseKey}` 重挂载以重启闪烁；颜色 tone：focus 琥珀 / ok 绿 / bad 红；3D 高亮建议 `depthTest=false` 置顶可见。
| 引擎 | 可闪亮目标 |
|---|---|
| GridFold | 折痕 `crease`；静态格 `cells[{row,col,tone}]`（世界坐标，可越界画在纸外）；翻折侧格 `movingCells`（放在 hinge group 内随纸翻转，正反面各一层）；距离尺 `distanceCells`（格心→折痕连线 + “k格”标签）。有 spotlight 时隐藏内置落地判定脉冲，避免冲突。 |
| LinearMotion | `actors['A','B']` 脚下光环；`walked` 已走路段；`gap` 剩余距离（3D 红条 + SVG 虚线闪）；`event` 相遇点；`landmarkName`；`equationLines[]` 方程卡行高亮；`revealEquationLines` 讲到哪行才显示哪行。 |
| CubeNet | `faceIds[]` 面闪烁（在 HingeBranch 内，随折叠运动）。 |
| SolidSlice | `knife` 刀面（强制可见并闪）；`section` 截面（3D 橙色截面叠加闪 + 下方 2D 截面卡 CSS 闪）。 |
HTML/SVG 闪烁用 styles.css 新增 `.pb-flash` / `.pb-flash-bg` keyframes（3 次快闪后呼吸）。

### 2.5 讲解脚本内容（`src/core/solutionScript.ts`，全部由 solver 结果实时生成，保证与动画/判定一致）
**方格对折（普通折叠）**：① 读题（闪折痕）→ ② 找规律：到折线距离不变，列出“第 k 列离折线 d 格→落到第 x 列”，公式 `落点列 = 2f+1 − 原列`（闪距离尺）→ ③ 盯住关键格（优先 targetTrackCell / 第一个没对上的格）→ ④ 折起 90°（iso，补间到 0.5）→ ⑤ 折合（俯视，补间到 1，落点闪绿/红，关键停顿）→ ⑥ 绿色 n 处重合 → ⑦ 红色 m 处没对上并说明原因（落空白/落纸外/无配对）→ ✅ 结论（= liveNarration.fullAnswerText）。
**三下 P22 剪孔展开（进度 1→0）**：读题（闪 2 个孔并说明离折痕距离）→ 规律“两层一起剪，1 孔变 2 孔且关于折痕对称”→ 掀开 90° → 完全展开（4 孔闪绿，关键停顿）→ 距离尺对照“都离折痕 3 格 / 都紧挨折痕”→ 结论选③。
**相遇/追及**：读题（闪两人）→ 走 1 分钟（闪已走路段，公式速度和/差）→ 剩余距离与每分钟缩短量（闪 gap）→ 列等量关系与方程（逐行显示方程卡）→ 解方程 x = T → 拨到第 T 分钟验证相遇（闪相遇点，关键停顿）→ 相遇地点 `vA×T` 及最近地标、为什么在中点哪侧 → 结论。追不上：演示距离越拉越大 → 结论。
**正方体展开图**：固定底面（闪）→ 直接相连的面是“墙”→ 折起 60° → 合拢（选中底面，闪底面+顶面，关键停顿）→ 逐对相对面讲理由：同行/同列“隔一相对”或“Z 字两端” → 结论。反例网：指出 1、4 号 → 折 60° 靠拢 → 合拢重叠（闪红，关键停顿）→ 结论。
**圆柱/正方体切割**：横切（slicePatch 0°，闪刀面）→ 拉开（闪截面，用 solveSolidSlice 的 explanation）→ 竖切 90° → 拉开 → 斜切 35° → 拉开 → 结论。

### 2.6 建议文件
- `src/core/schema.ts`：新增 `SpotlightTone`、`SolutionSpotlight`，4 个 StageProps 加 `spotlight?`。
- `src/core/solutionScript.ts`：`buildSolutionScript(item, ctx)`（+ vitest 单测：每种题型步骤数、文本含关键数字、最后一步 = 完整解答）。
- `src/core/useSolutionPlayer.ts`：rAF 补间 + 停顿 + 语音同步状态机。
- `src/engines/Spotlight.tsx`：`flashLevel()`、`FlashMesh`、`FlashSquare`、`FlashDisc`。
- `src/components/SolutionWalkthrough.tsx`：字幕条、控制条、说明列表、答案卡。
- `src/App.tsx`：`tutorMode`、扫题默认讲解+自动播放、关闭原幕字幕语音、讲解中拖动即暂停。
- 脚本 useMemo 依赖注意：立体切割只依赖 `solid/offset`（刀角由 slicePatch 改变，不能触发脚本重置）；播放器只在 `script.key` 变化时重置。

## 3. 验收标准
1. 从扫题三种场景进入，均自动进入讲解并播放；字幕、说明列表当前项、语音三者文本完全一致。
2. 每一步动画状态与文字一致（文字说“折起 90°”时折叠角正在到 90°；说“第 7 分相遇”时时间轴停在 7 分且两人重合）。
3. 关键步有可感知停顿（“停一停”+倒计时），讲到的对象有 3 次快闪后常亮。
4. 暂停/继续/上一步/下一步/跳步/重播/倍速均正确；开启语音时等读完再进入下一步。
5. 切回「自己探究」原有功能无回归；`npx tsc -b`、`npx vitest run`、`npm run build` 全部通过。
6. 390×667 移动视口下字幕条与舞台在首屏可见，用浏览器实际走查 5 道题。
