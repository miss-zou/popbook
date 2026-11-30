# Popbook / Bivvia 研发交接文档（HANDOFF）

> **交接分支**：`exp/av-compiler-v1`（基于 `main` `3711c8e` 切出；`main` 与线上 `https://bivvia.com` 保持原样未动）  
> **必读架构与规范**：
> - [AGENTS.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/AGENTS.md)（项目铁律，含严禁火山引擎、严禁回退 Beat/百分比同步、严禁双时钟）
> - [docs/ARCHITECTURE.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/ARCHITECTURE.md)（新旧架构对照、文件替换清单、数据流与安全边界）
> - [docs/adr/ADR-001-audiovisual-compiler.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/adr/ADR-001-audiovisual-compiler.md)（核心架构决策记录）
> - [docs/ANIMATION_QUALITY_STANDARD.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/ANIMATION_QUALITY_STANDARD.md)（含 `F-11` / `F-12` / `F-13` 经验库）
> - [docs/AUDIOVISUAL_TEACHING_AUDIT.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/AUDIOVISUAL_TEACHING_AUDIT.md)（第五节：AV Compiler V1 完整实录、偏差与 10 题评测）

---

## 一、如何立即在真实手机上验收本实验分支

### 1. 启动本地静态预览服务器（支持同一 Wi-Fi 下真实手机访问）

```bash
cd /Users/josen/.gemini/antigravity/scratch/popbook
npm run build
npx vite preview --host 0.0.0.0 --port 4173
```

### 2. 打开预览链接（电脑或同局域网真机将 `localhost` 换成 Mac 局域网 IP）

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

### 1. 前端核心模块（`src/core/avCompiler/`）

- [compiler.ts](file:///Users/josen/.gemini/antigravity/scratch/popbook/src/core/avCompiler/compiler.ts)：语义时间轴编译器 + 确定性 `evaluateTimeline(compiled, t)` + DoS 资源上限保护
- [audio.ts](file:///Users/josen/.gemini/antigravity/scratch/popbook/src/core/avCompiler/audio.ts)：自动重采样（24kHz→48kHz）+ 6ms/12ms 无咔哒声跨段淡入淡出 + WAV Blob 编码
- [player.ts](file:///Users/josen/.gemini/antigravity/scratch/popbook/src/core/avCompiler/player.ts)：单主时钟 + `outputLatency + baseLatency` 延迟补偿 + `preservesPitch` 变速后端 + SFX 合成 + `enterExplore/exitExploreAndResume`
- [bridge.ts](file:///Users/josen/.gemini/antigravity/scratch/popbook/src/core/avCompiler/bridge.ts)：私有 `MessageChannel` 沙盒桥 + `<=120 msg/s` 限流 + 静态安全审计 + 严格 CSP 注入
- [AvCompiledMultimodalStage.tsx](file:///Users/josen/.gemini/antigravity/scratch/popbook/src/engines/multimodal/AvCompiledMultimodalStage.tsx)：唯一播放舞台（与旧版 `teachingChoreographer` 在 `UniversalMultimodalStage.tsx` 中互斥，严禁双时钟）

### 2. 后端服务与编译脚本

- [server/cosyvoice_aligned_tts.py](file:///Users/josen/.gemini/antigravity/scratch/popbook/server/cosyvoice_aligned_tts.py)：CosyVoice 3.0 WS 24kHz PCM + 字级时间戳 + `≤88` 字分句 + 数字中文对齐 + 本地磁盘缓存（接口：`POST /api/v1/tts/aligned`）
- [server/av_director_service.py](file:///Users/josen/.gemini/antigravity/scratch/popbook/server/av_director_service.py)：模型无关 AI 视听导演原型（当前接百炼 `qwen3.5-plus`，顶层 `enable_thinking: false`，严禁火山引擎）
- [pipeline/compile_chicken_rabbit_av_v1.py](file:///Users/josen/.gemini/antigravity/scratch/popbook/pipeline/compile_chicken_rabbit_av_v1.py)：重新编译鸡兔同笼 AV v1 JSON 与 WAV
- [pipeline/eval_10_unseen_av_lessons.py](file:///Users/josen/.gemini/antigravity/scratch/popbook/pipeline/eval_10_unseen_av_lessons.py)：重跑 10 道陌生题自主生成评测

### 3. 全量测试命令

```bash
# 前端单测 + 构建
npm test && npm run build

# 后端单测
python3 -m unittest discover -s server -p 'test_*.py'
```

---

## 三、下一阶段开发优先级建议（供接手 Agent / 工程师）

1. **P0（上线门禁 · AI 自主生成可靠性升级）**：
   - 将 `BIVVIA_AV_INIT` 私有 `MessageChannel` 握手框架从 LLM 生成内容中剥离，由 `bridge.ts` / 宿主安全骨架统一注入，LLM 只负责写无状态 `window.renderScene(state)`（直接根治 `u03/u09` 握手失灵）；
   - 在 `server/av_director_service.py` 中将 `mathCheck` 放到 JSON Schema 首位并接入独立 Python 算术求解校验 + `cue.phrase` 预检纠偏（根治 `u02/u09`）；
   - 为生成后 HTML 增加自动无头布局自检（SVG 文本 bbox 重叠、占位文案、对象数量一致性与跨时间像素变化率），不通过自动反馈错误重试 1 次（根治 `u04/u06/u07/u08/u10`）。
2. **P1（标杆扩展）**：
   - 将鸡兔同笼的 3 处慢启动缓动（`legend_in`、`fence_fade`、`lift_legs`）改为更干脆的 `easeOut` 首帧加速度，把全集 13 点原始 P95 也压至 `<= 100ms`；
   - 待项目负责人真机审核鸡兔同笼后，将既有其余 4 个实验室（`ring_toss_52`、`cube_fold_3d`、`fraction_lab`、`day_night_orbit`）及拍书题库统一迁移至 Audiovisual Compiler V1，逐步下线 Beat v2 旧路径。
3. **P2（合并与发布）**：
   - 仅在项目负责人明确批准后，再将 `exp/av-compiler-v1` 合并回 `main` 并部署到 `https://bivvia.com`。
