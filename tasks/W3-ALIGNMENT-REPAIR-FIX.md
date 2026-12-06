# W3-ALIGNMENT-REPAIR-FIX：语音分片与 G2 证据修复

## 0. 状态

- 当前状态：`INDEPENDENT_REVIEW`（2026-12-03：BACKLOG → PLANNING → IN_PROGRESS → TESTING → INDEPENDENT_REVIEW）
- 实现：Codex；独立审核：待独立会话
- 所属批次：第 2 批复审修复

## 1. 目标与边界

- 目标：长分片 CTC 坍缩后精确二分重合成；放宽 V3.1 口播上限；将 G2 算式错误证据交给 G6。
- 依据：ADR-002 D1、D6、D12；不触碰生产部署或盲测。
- 允许修改：`server/cosyvoice_aligned_tts.py`、`server/tts_provider_adapter.py`、`server/av_director_v31/{orchestrator,director,gates,prompts}.py`、`server/test_cosyvoice_aligned.py`、`server/test_av_director_v31.py`、`docs/LESSONS.md`、本任务卡。
- 禁止触碰：`main`、线上、`.env`、`blind_set`、`test_02` 的严格 `<20ms` 判定。

## 2. 验收

- 75–85 字风险段按最多 46 字自然切分；坍缩时精确保留 cleanText，时间戳单调且仍严格拦截 `<20ms`。
- 口播可见字数范围 100–380；G2 失败的实际证据和预期值进入局部修复请求。
- 运行指定三组单测、`py_compile` 与后端全量单测；如实报告失败。
- 实现自测后进入 `INDEPENDENT_REVIEW`，未经独立审核不标 `DONE`。

## 3. 自测与交接

- 指定单测：87 项全部通过；原始输出：`/tmp/popbook-w3-alignment-targeted.log`。
- 修改路径 `py_compile` 与 `git diff --check` 通过。
- 后端全量：304 项中 1 个失败、7 个错误；原始输出：`/tmp/popbook-w3-alignment-full.log`。失败为教材 JPEG dHash 匹配；错误为缺少 `numpy` 的 2 个模块导入和沙箱禁止本机端口绑定的 5 个 HTTP 用例。未改动这些测试或门禁。
- 真实 CosyVoice WebSocket 连续合成、录屏和独立审核尚未完成；本次不宣称生产验收通过。
