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
