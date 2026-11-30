# Popbook Project Engineering Rules (`AGENTS.md`)

> All engineers, coding agents, and offline pipeline scripts operating in this repository MUST obey these permanent engineering iron rules without exception.

---

## 🚫 永久铁律 #1：严禁使用火山引擎 API 进行解题或批量生成题解

- **绝对禁止**在任何线上解题接口（`POST /api/v1/scan/solve`、`server/api.py`、`server/multimodal_lesson_schema.py`、`server/vlm_adapter.py`）或离线批量生成题解管线（`pipeline/compile_all_3828_to_db.py` 等）中调用 **火山引擎 API（Volcengine Ark / `*.volces.com` / `volcengine.com` / `ARK_API_KEY`）** 进行解题、推理或生成 `MultimodalLessonSpec`！
- 后端代码层已落实硬性门禁：
  1. `server/multimodal_lesson_schema.py` 中的 `is_forbidden_volcengine_endpoint()` 与 `resolve_non_volcengine_solver_config()` 永远不读取 `ARK_API_KEY`，且只要 `base_url` 含 `volces.com` / `volcengine.com` 一律直接拒绝（返回 `forbidden_volcengine_api`）；
  2. `server/api.py` 中的 `_can_call_live_solver_llm()` 与 `_is_live_3d_blocked_by_volcengine_policy()` 在实时解题路径彻底拦截对 `volces.com` 的真实外网调用；
  3. 仅允许使用**非火山**的 OpenAI 兼容解题大模型环境变量：
     - `POPBOOK_SOLVER_API_KEY` + `POPBOOK_SOLVER_BASE_URL`（严禁含 `volces.com`）+ `POPBOOK_SOLVER_MODEL`
     - 或 `DASHSCOPE_API_KEY`（阿里百炼通义千问）
     - 或 `DEEPSEEK_API_KEY`（DeepSeek）
     - 或 `OPENAI_API_KEY`（OpenAI）
  4. 未配置上述非火山 API 时，统一走 **本地已审核题库（`data/popbook_bank.sqlite`）+ 本地确定性求解器与 0-Token 编译器**，绝不私自回退到火山 API。

---

## 🎯 核心产品与质量铁律

1. **讲透解题思路（四步启发式教学）**：每道题的 `MultimodalLessonSpec` 必须包含 `thinking_guide`（`key_clues`、`step1_understand` 读懂题意、`step2_breakthrough` 破题思路、`step3_derivation` 带现实含义的分步推演、`step4_takeaway` 避坑与口诀）与紧扣易错点的 `socratic_quiz`，严禁只扔干巴巴的算式。
2. **零通用模板 / 零空洞占位符红线**：严禁输出或落库任何空洞套话（如 `【...】结合题干条件有序观察`、`紧扣题干各小题`、`规范作图或动手操作核验`），`has_any_placeholder()` 必须为 `False`。
3. **数字强一致校验**：所有算式、单位、答案与参数必须经过确定性校验与验算，严禁把未验算的启发式猜测答案喂给大模型。
4. **慢速丝滑 3D 动画标准**：3D 教学模型强制开启清晰棱线（`crisp_edges: True`）与平滑过渡镜头。
5. **验证门禁**：任何后端改动后必须运行 `py_compile` 与全量 `python3 -m unittest discover -s server -p 'test_*.py'`，如实汇报结果。

---

## 🎬 永久铁律 #2：视听同步架构最高原则（禁止退回粗粒度 Beat / 百分比猜测）

1. **唯一架构方向（Bivvia Audiovisual Compiler）**：所有新建教学动画与 AI 自主生成教学作品，必须采用 `src/core/avCompiler/`（真实字级时间戳编译 + 多轨绝对时间 `evaluate(timeline, timeMs)` + 单一音频时钟 `Player` + 私有 `MessageChannel` `SandboxBridge`），**严禁再围绕旧版 `teachingChoreographer.ts` 的粗粒度 Beat / `beatProgress` 百分比或 `setTimeout` 进行小修小补或新开发**。
2. **严禁伪造时间戳**：所有语义锚点必须来自真实 TTS 字级/词级时间戳（如 `server/cosyvoice_aligned_tts.py` 经 CosyVoice 3.0 WebSocket 实测获取并校验），**禁止用字数比例、固定延时或整句百分比冒充字级同步**。
3. **严禁双时钟冲突**：同一教学动画只允许一个音频时钟驱动画面与声音，禁止新旧两套时钟同时运行。
4. **保持 Generative UI 自由创作与模型无关**：禁止将编译器退化为固定题型模板库，禁止通过无意义的画面持续晃动/闪烁刷“运动率”，禁止将所有动画预渲染成静态 MP4。
5. **验收红线与生产门禁**：禁止把单元测试通过或内部事件日志等同于教学体验与真实音画同步达标；未经完整音画录屏对比、陌生题泛化验证、真机同步核验及项目负责人批准，**严禁将实验架构直接部署至生产环境**（详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 与 [docs/adr/ADR-001-audiovisual-compiler.md](docs/adr/ADR-001-audiovisual-compiler.md)）。
