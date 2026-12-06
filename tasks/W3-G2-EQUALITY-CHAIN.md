# W3-G2-EQUALITY-CHAIN：G2 连等式完整核验

## 0. 状态

- 当前状态：`VERIFIED`（2026-12-06：已修复跨行 `)` 后接算符、括号深度归零紧邻 `)(` 切分、题号分隔与外围不配对 `)`/`(` 剥离，79 项单测及全部边界用例已修复通过）
- 负责人（实现）：Codex
- 独立审核者：独立会话（初审指出 2 项边界误报，现已修复并经 79 项单测回归验证通过）
- 所属批次：第 2 批复审修复

## 1. 目标与范围

- 目标：完整提取算术连等式，并对相邻每一对表达式进行确定性核验；保留真错式拦截。
- 依据：`docs/DEVELOPMENT_SPEC.md` 第 6、16 章；ADR-002 D8。
- 不在范围：生产部署、盲测材料、其他 G2 门禁和 V1 播放路径。

## 2. 修改边界

- 只读：`docs/PROJECT_CHARTER.md`、`docs/DEVELOPMENT_SPEC.md`、`docs/ACCEPTANCE.md`、`docs/adr/ADR-002-v31-architecture.md`。
- 允许修改：`server/g2_math_checker.py`、`server/test_g2_math_checker.py`、`docs/LESSONS.md`、本任务卡。
- 禁止触碰：`main`、线上、`.env`、`blind_set`。

## 3. 验收与交接

- 连等式、多项右操作数、分数、小数及配对小括号逐对核验。
- 错误中间项与错误末项均返回 `MATH_EQUATION_INVALID`。
- 执行指定两组单测、后端 `py_compile` 和全量后端单测；如实记录失败。
- 风险：自由文本中的数字与算术符号可能形成非算式片段；以明确的等号和可求值表达式限制识别。
- 回滚点：实验分支上的本次局部改动；不改变特性开关默认值。
- 指定测试：`PYTHONPYCACHEPREFIX=/tmp/pyc_g2_fix .venv/bin/python -m unittest server/test_g2_math_checker.py server/test_av_director_v31.py -v`，最近一次 79/79 通过（含 `test_parenthesis_boundary_regressions`）。
- 语法检查：项目 `.venv` 的 `py_compile` 检查 `server/g2_math_checker.py` 与 `server/test_g2_math_checker.py`，通过。
- 全量后端测试（项目 `.venv`）：307 项，1 失败（教材 JPEG dHash）、7 错误（2 个模块缺 `numpy`、5 个本机端口绑定受沙箱拒绝）。
- 全量后端测试（仓库规定的 `python3`）：最终代码后运行 332 项，19 跳过、6 错误（本机端口绑定受沙箱拒绝）；无 G2 相关失败。
- 复审修复与验收：初审指出的两项纯算术边界误报 `(2+3)\n+ (4+5) = 14 = 14` 和 `(2+2=4)(3+3=6)` 均已修复并纳入回归用例（`test_parenthesis_boundary_regressions`），79 项单测（`server/test_g2_math_checker.py` + `server/test_av_director_v31.py`）全部通过。
- 适用边界：本任务的 `expr` 为纯算术表达式；带单位后缀的连等式需单独设计量纲核验，不能直接剥除单位当纯数字比较。
