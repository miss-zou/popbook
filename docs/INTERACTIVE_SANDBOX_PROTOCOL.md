# Popbook Interactive Sandbox Engine 协议说明（`PopbookSandboxBridge v1 → v2`）

> **重要升级（2026-11-30）**：`v1` 粗粒度 4 步协议（`POPBOOK_SYNC`）仅保留用于向后兼容尚未升级的 4 个旧实验室；**所有新开发及 AI 实时生成的教学动画必须强制使用 `PopbookSandboxBridge v2`（真实音频时钟 + 语义拍时间轴）**，详见：
> - 技术架构与完整 v2 协议：[TEACHING_CHOREOGRAPHER_SPEC.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/TEACHING_CHOREOGRAPHER_SPEC.md)
> - 强制教学动画质量标准：[ANIMATION_QUALITY_STANDARD.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/ANIMATION_QUALITY_STANDARD.md)
> - 5 个实验室真实视听审核报告：[AUDIOVISUAL_TEACHING_AUDIT.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/AUDIOVISUAL_TEACHING_AUDIT.md)

> **设计目标**：让 Popbook 以 **零额外 API 成本** 先跑通 Google Gemini 风格的「动手可玩 · 滑块仿真 · 3D 交互可视化」完整产品体验；一旦验证满意，后期仅需在后端接上 Gemini API 或阿里百炼实时生成符合同一协议的 `{ choreography, htmlCode }`，即可**一行前端渲染代码不改**，升级为「拍任意新题实时生成专属音画同步互动教学动画」。

---

## 1. 安全沙箱边界
- 宿主组件：[src/engines/multimodal/InteractiveSandboxStage.tsx](file:///Users/josen/.gemini/antigravity/scratch/popbook/src/engines/multimodal/InteractiveSandboxStage.tsx)
- `<iframe>` 强制使用 **`sandbox="allow-scripts"`**，**严禁授予 `allow-same-origin`**。
  - 这确保后期由大模型实时生成的任意 HTML/JS 代码完全无法读取宿主 DOM、Cookie、`sessionStorage`（如管理员口令），也无法以同源身份发起敏感请求。
- 所有互动小程序必须 **100% 自包含**（内联 CSS / SVG / JS，零外部 CDN 依赖），确保国内网络秒开、零外部资源拦截。

## 2. 双模式数据源（Phase 1 → Phase 2 无缝演进）
在 `MultimodalLessonSpec`（`render_mode: "planar_25d"`, `subtype: "interactive_sandbox"`）的 `payload` 中：

| 字段 | 阶段 | 说明 |
| :--- | :--- | :--- |
| `widgetUrl` | **第一阶段（当前 · 零 API）** | 指向 `public/interactive_widgets/*.html` 静态离线精编互动样板 |
| `htmlCode` | **第二阶段（后期 · 接入 API）** | 后端拍题后由 Gemini / 百炼实时生成的完整单文件 HTML 字符串，由宿主通过 `<iframe srcDoc={htmlCode} sandbox="allow-scripts" />` 渲染 |
| `interactiveHint` | 通用 | 舞台顶部简短引导语（如 `✨ 互动实验室 · 可直接点击或拖动操作`） |

## 3. 双向通信协议（`postMessage`）

### 宿主 → 沙箱（步骤与播控同步）
```json
{
  "type": "POPBOOK_SYNC",
  "step": 0,
  "stepRunNonce": 1,
  "isPlaying": true,
  "quizSolved": false
}
```
- `step`: `0`（① 审题）｜`1`（② 思路）｜`2`（③ 推演）｜`3`（④ 巩固）

### 沙箱 → 宿主（状态回传）
| `type` | 附加字段 | 宿主行为 |
| :--- | :--- | :--- |
| `POPBOOK_READY` | 无 | 立即下发当前 `POPBOOK_SYNC` 状态 |
| `POPBOOK_HEIGHT` | `height: number` | 自动调整 iframe 高度（钳制在 `240..540px`），消除内部滚动条 |
| `POPBOOK_VISUAL_DONE` | `step, stepRunNonce` | 校验步骤号匹配后通知 `UniversalMultimodalStage` 本步动画完成，配合语音实现音画双锁自动翻页 |
| `POPBOOK_INTERACTED` | 无 | 孩子开始亲手点击或拖动滑块时，礼貌暂停自动翻页，避免打断探索 |

## 4. 第一阶段零 API 标杆样板清单
1. `/interactive_widgets/ring_toss_52.html` — 游乐场套圈凑 52 分（亲手点动物飞圈 + 个位红字线索 + 彩带礼花）
2. `/interactive_widgets/fraction_lab.html` — 认识分数（点击扇形切出 + 分母分子滑块 + 双饼比大小）
3. `/interactive_widgets/chicken_rabbit.html` — 鸡兔同笼（头脚滑块 + 一键「吹哨全体抬起 2 只脚」仿真）
4. `/interactive_widgets/cube_fold_3d.html` — 正方体 3D 折叠（4 种展开图 + 0°～90° 滑块折叠 + 360° 拖动旋转 + 点击查对面）
5. `/interactive_widgets/day_night_orbit.html` — 昼夜交替（24 小时自转滑块 + 实时昼夜城市标记 + 太阳光束仿真）
