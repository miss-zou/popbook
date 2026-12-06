# W3-REVIEW-FIX：第 3 波复审精确修复

## 0. 状态

- 当前状态：`INDEPENDENT_REVIEW`（2026-12-03：PLANNING → IN_PROGRESS → TESTING → INDEPENDENT_REVIEW）
- 负责人（实现）：Codex
- 独立审核者：待独立会话复审
- 所属批次：第 2 批复审修复

## 1. 目标与范围

- 目标：修正周期颜色、移动端标签与互动、G2/G3 图数一致性、公式终态、签名与 V3.1 限流，并增加离线回归测试。
- 依据：DEVELOPMENT_SPEC 第 3、8、10、16 章；ADR-002 D1、D6、D7、D12。
- 不在范围：读取盲测材料、联网重生成课程、生产部署、合并 main。

## 2. 修改边界

允许修改：`src/core/creativeSdk/{declarativeRenderer.ts,declarativeRenderer.test.ts,primitivesA.ts,primitivesF.ts}`；`src/engines/multimodal/{AvCompiledMultimodalStage.tsx,AvCompiledMultimodalStage.test.ts,v31Unseen10E2E.test.ts}`；`server/{api.py,g2_math_checker.py,test_av_director_v31.py,test_g2_math_checker.py}`；`server/av_director_v31/{gates.py,orchestrator.py,director.py,prompts.py,catalog_prompt.py}`；本任务卡与 `docs/LESSONS.md`。

禁止触碰：`main`、线上、`.env`、任何 blind_set 目录或盲测文件。

## 3. 验收

- G2/G3 拦截错误的外围边数及队列总数，且受控派生的外围边数正确。
- 公式至少含递进推导与最终算式，最终关键帧全部解锁。
- 篡改 sourceImage 验签失败；V3.1 限流默认策略与其他 API 一致。
- 离线 Python 全量单测与指定 Vitest 组件单测通过；后端 py_compile 通过。

## 4. 风险与交接

- 现有工作区包含大量未提交变更，修复只做局部叠加。
- 回滚点：`VITE_BIVVIA_PIPELINE=v1`、`BIVVIA_PIPELINE=v1`。
- 状态：完成自测后进入 `INDEPENDENT_REVIEW`，未经独立审核不标 `DONE`。
- 自测：相关 Python 69/69 通过；指定 Vitest 106/106 通过；`py_compile` 与 `tsc --noEmit` 通过。全量 Python 300 项有 1 个教材 JPEG 匹配失败、2 个因缺 numpy 导致模块导入错误、5 个因沙箱禁止本机端口绑定导致错误。旧课程 E2E 仍暴露外围边数、队列总人数两项旧产物错误，待宿主重生成。
