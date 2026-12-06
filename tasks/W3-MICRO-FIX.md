# W3-MICRO-FIX：导演门禁与语音拥塞微修

## 0. 状态

- 当前状态：`INDEPENDENT_REVIEW`（2026-12-03：BACKLOG → PLANNING → IN_PROGRESS → TESTING → INDEPENDENT_REVIEW）
- 实现：Codex；独立审核：待独立会话
- 所属批次：第 2 批复审修复

## 1. 目标与边界

- 兼容纯文本最终结论和 G6 返回的合法 Tier-1 场景；为真实 TTS 重试与逐题生成加固定退避。
- 依据：ADR-002 D1、D6、D12；不涉及生产部署或盲测。
- 只读：项目章程、研发说明书、验收标准及现有场景契约。
- 允许修改：`server/av_director_v31/gates.py`、`server/av_director_v31/orchestrator.py`、`server/cosyvoice_aligned_tts.py`、`server/tts_provider_adapter.py`、`pipeline/generate_v31_lessons.py`、`server/test_av_director_v31.py`、本任务卡。
- 禁止触碰：`main`、线上、`.env`、`blind_set`。

## 2. 验收与交接

- 纯文本结论接受含关系标记的后续公式行；数值结论仍检查等号右侧。
- 仅合法无代码的 Tier-1 场景可补全 tier；显式 Tier-2 仍拒绝。
- 三层重试/批处理间隔分别为 2.0、1.5、1.5 秒。
- 运行用户指定的两组单测及后端语法检查；如实记录结果。
- 状态停留在 `INDEPENDENT_REVIEW`，直到独立审核完成。
- 自测：指定的 `unittest` 52/52 通过；六个改动 Python 文件的 `py_compile` 通过。尚未完成独立审核、真实 WebSocket 连续批量合成验证。
