# M0-001 基线复跑与回归夹具冻结报告（BASELINE_REPORT）

> **任务编号**：M0-001（A 部分：基线复跑与回归夹具冻结）  
> **执行日期**：2026-12-02  
> **基准仓库**：`/Users/josen/.gemini/antigravity/scratch/popbook`（分支 `exp/av-compiler-v1`，HEAD `f8f2770ce67eab3e1f119c84b0eef60f78590724`）  
> **环境信息**：见 [ENVIRONMENT.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/ENVIRONMENT.md)

---

## 一、旧报告 vs 本次实测对照表

### 1. 工程测试、构建与标杆资产指标

| 验收项 | 旧报告（`STATUS.md` / `AUDIOVISUAL_TEACHING_AUDIT.md`） | 本次实测结果（2026-12-02） | 是否一致 / 差异级别 |
|---|---|---|---|
| **Vitest 文件数 / 用例数** | `29/29` 文件，`215/215` 用例通过 | `29/29` 文件，`215/215` 用例通过（耗时 `27.50s`） | ✅ 完全一致 |
| **前端生产构建主包大小** | `dist/assets/index-*.js` = `279.85 kB`（`273K ≤ 300 KB`） | `dist/assets/index-BAvY7mtq.js` = `279.85 kB`（gzip `89.16 kB`，`ls -lh` 显示 `273K`；耗时 `3.41s`） | ✅ 完全一致 |
| **Python `unittest` 通过/跳过/失败** | 记为：`107 项通过，0 失败，0 错误` | `Ran 107 tests in 29.778s` — **实际通过 88 项，跳过 19 项，0 失败，0 错误**（`OK (skipped=19)`） | ⚠️ **口径差异**：旧报告未标注 19 项因缺 `cv2` 被跳过 |
| **鸡兔同笼标杆资产校验** | `5` clips / `34` cues / `48` spans / `1` gate / `73,095 ms` | TS `compile(plan)` 实测：`5` clips / `34` cues / `48` spans / `1` gate / `73,095 ms`（日志：[chicken_rabbit_compile.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/chicken_rabbit_compile.log)） | ✅ 完全一致 |

### 2. 10 道陌生题自主生成流水线（`pipeline/eval_10_unseen_av_lessons.py`）

> 本次隔离复跑输出至 `docs/baseline/M0/rerun_unseen/`（生成时间 `2026-12-02 08:35:35`，总耗时 `235.62s`），**未覆盖** `public/av_lessons/unseen/`（该目录已先行完整冻结至 `fixtures/regression/v1_unseen/`，SHA256 校验全部 OK）。

| 指标 / 题号 | 冻结旧基线（2026-11-30，`fixtures/regression/v1_unseen/`） | 本次隔离复跑实测（2026-12-02，[unseen_10_report.json](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/rerun_unseen/unseen_10_report.json)） | 差异与说明 |
|---|---|---|---|
| **编译 + 安全校验通过数** | `9/10` | **`10/10`** | ⬆️ 本次 `u02` 第 2 次重试后通过编译（含随机性） |
| **数学正确数（严格按 `answer` 字段）** | `8/10`（旧脚本误记 `9/10`） | **`9/10`**（脚本 `passedMathAndCompile` 仍误记为 `10/10`） | ⚠️ `u09` 依旧把 `answer` 幻觉写成 `"绿色"` |
| `u01_trees_both_ends`（预期 `5`） | ✅ 编译通过 · ✅ `answer='5 棵'`（1 att, `51.48s`, 7 cues / 11 spans） | ✅ 编译通过 · ✅ `answer='5 棵'`（2 att, `92.97s`, 7 cues / 7 spans, `21665ms`） | ⚠️ 另注：此前单题试跑曾幻觉输出 `answer='6 棵'`，存在随机性 |
| `u02_sum_diff`（预期 `15`） | ❌ 编译拒绝（2 att, `106.85s`, cue `'拿走 6 颗'` 边界未匹配） | ✅ 编译通过 · ✅ `answer='哥哥 15 颗，妹妹 9 颗'`（2 att, `110.02s`, 7 cues / 10 spans, `17885ms`） | ⬆️ 本次经 2 次尝试匹配成功 |
| `u03_meet_motion`（预期 `3`） | ✅ 编译通过 · ✅ `answer='3 分钟'`（1 att, `46.37s`, 7 cues / 8 spans；旧版 HTML 握手 `ready=False`） | ✅ 编译通过 · ✅ `answer='3 分钟'`（1 att, `61.94s`, 8 cues / 9 spans, `20365ms`） | 静态检查含 `BIVVIA_AV_INIT` 与 `READY`（未跑无头浏览器渲染） |
| `u04_age_diff`（预期 `5`） | ✅ 编译通过 · ✅ `answer='5 年'`（1 att, `66.02s`, 9 cues / 11 spans；旧版含 `"审题标题"`） | ✅ 编译通过 · ✅ `answer='5 年'`（1 att, `65.11s`, 7 cues / 10 spans, `23455ms`） | 新生成 HTML 已无 `"审题标题"` 字样 |
| `u05_cake_fraction`（预期 `3/8`） | ✅ 编译通过 · ✅ `answer='3/8'`（1 att, `43.71s`, 8 cues / 8 spans） | ✅ 编译通过 · ✅ `answer='3/8'`（1 att, `46.94s`, 8 cues / 9 spans, `16335ms`） | 一致通过 |
| `u06_rect_cut_perimeter`（预期 `24`） | ✅ 编译通过 · ✅ `answer='24 厘米'`（1 att, `59.23s`, 7 cues / 8 spans） | ✅ 编译通过 · ✅ `answer='24 厘米'`（1 att, `46.7s`, 7 cues / 9 spans, `19895ms`） | 一致通过 |
| `u07_surplus_deficit`（预期 `22`） | ✅ 编译通过 · ✅ `answer='6 个小朋友，22 个苹果'`（1 att, `55.73s`, 7 cues / 9 spans） | ✅ 编译通过 · ✅ `answer='6 个小朋友，22 个苹果'`（1 att, `51.96s`, 7 cues / 9 spans, `18245ms`） | 一致通过 |
| `u08_reverse_water`（预期 `20`） | ✅ 编译通过 · ✅ `answer='20 升'`（1 att, `56.5s`, 7 cues / 10 spans） | ✅ 编译通过 · ✅ `answer='20 升'`（1 att, `56.95s`, 7 cues / 10 spans, `20225ms`） | 一致通过 |
| `u09_periodic_beads`（预期 `蓝`） | ✅ 编译通过 · ❌ **`answer='绿色'`**（2 att, `121.99s`, 7 cues / 7 spans；旧脚本误判 `mathMatch=true`，建议错误码：`MATH_ANSWER_MISMATCH`） | ✅ 编译通过 · ❌ **`answer='绿色'`**（1 att, `62.46s`, 7 cues / 10 spans, `18555ms`；脚本仍误判 `mathMatch=true`，建议错误码：`MATH_ANSWER_MISMATCH`） | 🔴 **复现同一缺陷**：`answer` 先幻觉写 `'绿色'`，`mathCheck` 后自检纠偏为 `'蓝色'` 但无法回写 `answer` |
| `u10_queue_overlap`（预期 `10`） | ✅ 编译通过 · ✅ `answer='10 个'`（1 att, `54.59s`, 9 cues / 12 spans） | ✅ 编译通过 · ✅ `answer='10 个'`（1 att, `56.6s`, 7 cues / 9 spans, `16485ms`） | 一致通过 |

---

## 二、所有差异逐条说明与可能原因

1. **【口径差异】Python `unittest` 实测为 `88 passed + 19 skipped`（旧 `STATUS.md` 写为 `107 项通过`）**
   - `unittest` 输出 `Ran 107 tests in 29.778s` / `OK (skipped=19)`。107 是总收集用例数，其中 88 项实际执行通过，19 项因当前 Python 3.9.6 环境未安装 OpenCV (`cv2`) 而被 `@unittest.skipIf` 跳过，并非 107 项全部实际执行通过。

2. **【核心缺陷复现】`u09_periodic_beads` 再次暴露 Schema 顺序与评测脚本双重漏洞（真实数学 `9/10`，脚本误报 `10/10`）**
   - 在本次重跑产出的 [u09_periodic_beads.json](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/rerun_unseen/u09_periodic_beads.json) 中：
     - 排在前面的 `answer` 字段输出为 **`"绿色"`**（错误，正确应为 `"蓝"` / `"蓝色"`）；
     - 紧随其后的 `mathCheck` 字段原文出现明显自我纠偏：*“等等，我之前的直觉答案写了绿色？让我重新严格验算……最终答案修正为：蓝色。”* 但由于 JSON 流式生成顺序不可回改，最终落盘的 `answer` 仍为 `"绿色"`；
     - 同时 `pipeline/eval_10_unseen_av_lessons.py` 第 98 行（加 `--out-dir` 后）以 `expectedAnswer in answer or expectedAnswer in mathCheck` 判断 `mathMatch`，导致 `mathCheck` 含 `"蓝"` 字再次将错题误标为 `PASS`（注：冻结的旧 `unseen_10_report.json` 与本次复跑 JSON 中均未标注该错误，不改动冻结文件，建议在后续结构化报告中为该类 `answer` 矛盾标注错误码 `MATH_ANSWER_MISMATCH`）。
   - **随机性观察**：在网络恢复后、正式 10 题全跑前执行单题 `u01_trees_both_ends` 链路验证时（原始输出见 [u01_smoke_test.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/u01_smoke_test.log)），`u01` 也曾把 `answer` 幻觉写成 `'6 棵'`（而 `mathCheck` 中含 `5` 也被脚本误判为 `PASS`），随后全量重跑时 `u01` 经 2 次尝试恢复输出 `'5 棵'`。说明大模型直出 `answer` 在前置 Schema 下具有明显非确定性风险。

3. **【大模型随机性正常波动】`u02` 编译通过率由旧 `9/10` 变为本次 `10/10`**
   - 旧次运行中 `u02_sum_diff` 因 LLM 输出 `'拿走 6 颗'` 与旁白语序不匹配被编译器确定性拦截；本次重跑 `u02` 经过 2 次尝试后成功生成可匹配 token 边界的 cue 短语并通过编译。此类跨次波动属于大语言模型生成的正常非确定性差异。

4. **【说明】本次重跑仅涵盖生成与编译，未执行无头 Chromium 视觉/握手巡检**
   - 本次 M0 复跑仅运行 `pipeline/eval_10_unseen_av_lessons.py`（LLM + CosyVoice WS + TS `compile()` + 静态 HTML 安全审计）。静态文本核查显示 10 个新 `.html` 均包含 `BIVVIA_AV_INIT`、`READY`、`FRAME`，且均未残留 `"审题标题"` 字样；但是否完全消除字叠、画面空洞、图数不符等视觉/运行时交互问题，尚需后续无头浏览器 QA 验证。

---

## 三、Python `unittest` 被跳过的 19 项测试完整清单

全部 **19 项**均位于文档扫描纠偏与展平测试套件，跳过原因统一为装饰器条件：`@unittest.skipIf(cv2 is None, "OpenCV (cv2) not installed in current Python runtime")`。当前默认 `python3` 运行时未安装 `cv2`（`opencv-python`）。

### 1. `server/test_doc_rectifier.py`（共 13 项）
1. `test_01_opencv_quad_dark_border_trapezoid_18deg` (`TestDocumentRectifier`, line 79) — 缺 `cv2`
2. `test_02_opencv_deskew_full_frame_10deg_text_lines` (`TestDocumentRectifier`, line 140) — 缺 `cv2`
3. `test_03_flat_full_frame_page_skipped_by_safety_gate` (`TestDocumentRectifier`, line 177) — 缺 `cv2`
4. `test_08_borderless_white_page_inner_crop_guard_and_dark_desk_passthrough` (`TestDocumentRectifier`, line 528) — 缺 `cv2`
5. `test_09_stage0b_nested_white_page_inside_laptop_wps_screen` (`TestDocumentRectifier`, line 617) — 缺 `cv2`
6. `test_10_stage25_smart_content_crop_remapping_and_sse_done_integration` (`TestDocumentRectifier`, line 663) — 缺 `cv2`
7. `test_11_stage25_skips_already_full_frame_page` (`TestDocumentRectifier`, line 784) — 缺 `cv2`
8. `test_12_scan_enhancement_snow_white_color_preservation_and_clean_gate` (`TestDocumentRectifier`, line 798) — 缺 `cv2`
9. `test_13_client_rectified_skips_outer_crop_and_enhances_via_api` (`TestDocumentRectifier`, line 864) — 缺 `cv2`
10. `test_14_dual_axis_deskew_and_deshear_illustrated_page_under_1deg` (`TestDocumentRectifier`, line 936) — 缺 `cv2`
11. `test_16_detect_screen_toolbar_crop_bounds_trims_wps_and_statusbar` (`TestDocumentRectifier`, line 1099) — 缺 `cv2`
12. `test_17_api_closed_loop_ocr_deskew_reocr_and_toolbar_trim_e2e` (`TestDocumentRectifier`, line 1160) — 缺 `cv2`
13. `test_18_ocr_perspective_fan_keystone_homography_under_0_5deg` (`TestDocumentRectifier`, line 1352) — 缺 `cv2`

### 2. `server/test_uvdoc_flattener.py`（共 6 项）
14. `test_01_uvdoc_grid_anchoring_degenerate_rejection_and_remap` (`TestUVDocFlattenerAndDetectQuad`, line 105) — 缺 `cv2`
15. `test_02_enhance_page_rgb_lifts_shadowed_paper_preserves_color_and_clean_gate` (`TestUVDocFlattenerAndDetectQuad`, line 164) — 缺 `cv2`
16. `test_03_api_detect_quad_endpoint_e2_confidence_and_health_telemetry` (`TestUVDocFlattenerAndDetectQuad`, line 204) — 缺 `cv2`
17. `test_04_detect_page_client_rectified_invokes_uvdoc_and_enhance_page` (`TestUVDocFlattenerAndDetectQuad`, line 282) — 缺 `cv2`
18. `test_05_uvdoc_flattened_skips_closed_loop_ocr_deskew_and_preserves_flattened_flag` (`TestUVDocFlattenerAndDetectQuad`, line 339) — 缺 `cv2`
19. `test_06_detect_quad_9x16_letterbox_pass2_rot90_pass3_and_opencv_fallback` (`TestUVDocFlattenerAndDetectQuad`, line 456) — 缺 `cv2`

*(另注：代码中虽存在 `node` / `popbook_bank.sqlite` 相关的条件 `skipTest` 保护，但本次运行环境中 `node` 与 `data/popbook_bank.sqlite` 均可用，这些测试已全部正常执行通过。)*

---

## 四、环境故障诊断与恢复实录（SSL EOF 事件记录）

在首次执行第 4 步隔离复跑时，所有 10 题均在 HTTPS 请求百炼接口时报错 `<urlopen error EOF occurred in violation of protocol (_ssl.c:1129)>`（0/10，日志已改名保留于 [unseen_rerun_ssl_fail.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/unseen_rerun_ssl_fail.log)）。

1. **排查过程**：
   - `curl -sv https://dashscope.aliyuncs.com/compatible-mode/v1/models -o /dev/null` 实测 DNS 解析为 Fake-IP `198.18.0.255`（IPv6 `2001:2::104`），发出 `Client hello` 后约 20 秒断流报 `LibreSSL SSL_connect: SSL_ERROR_SYSCALL`；
   - `scutil --proxy` 各项系统代理均为 `0`，`env | grep -i proxy` 为空；
   - 本机仅 `/usr/bin/python3`（Python 3.9.6 / `LibreSSL 2.8.3`），无 Homebrew Python 或项目虚拟环境；
   - 确认属宿主机 Fake-IP（Clash 类 TUN 模式）网络转发故障后立即止步，未改动任何系统网络配置或业务代码。
2. **恢复验证与重跑**：
   - 经项目负责人处理宿主机网络后，`curl -sI https://dashscope.aliyuncs.com/compatible-mode/v1/models` 立即返回 `HTTP/2 404`（`server: istio-envoy`），确认 TLS 连通恢复；
   - 先单题运行 `u01_trees_both_ends` 确认 `LLM → CosyVoice WS → TS compile` 全链路走通（`52.2s`），再使用 `/usr/bin/python3` 完整隔离重跑 10 题至 `docs/baseline/M0/rerun_unseen/`。

---

## 五、日志与产物路径索引

### 日志与基线文档（`docs/baseline/M0/`）
- 环境记录：[ENVIRONMENT.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/ENVIRONMENT.md)
- 本报告：[BASELINE_REPORT.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/BASELINE_REPORT.md)
- Vitest 全量日志：[vitest.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/vitest.log)
- Vitest 含特性开关全量日志（M0-001-B r2 归档，`30/30` 文件、`221/221` 用例）：[vitest_with_flags.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/vitest_with_flags.log)
- 前端构建日志：[build.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/build.log)
- Python 单元测试日志：[python_unittest.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/python_unittest.log)
- Python 含特性开关全量日志（M0-001-B r2 归档，`112` 项、`OK (skipped=19)`）：[python_unittest_with_flags.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/python_unittest_with_flags.log)
- 鸡兔同笼标杆 `compile()` 校验日志：[chicken_rabbit_compile.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/chicken_rabbit_compile.log)
- 10 题隔离复跑成功日志（最新）：[unseen_rerun.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/unseen_rerun.log)
- 首次 SSL 故障日志留存：[unseen_rerun_ssl_fail.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/unseen_rerun_ssl_fail.log)
- `u01` 单题试跑日志：[u01_smoke_test.log](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/logs/u01_smoke_test.log)
- 10 题隔离复跑 JSON 报告：[rerun_unseen/unseen_10_report.json](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/rerun_unseen/unseen_10_report.json)
- 10 题隔离复跑全产物 SHA256 清单（51 项，含 `.json`/`.html`/`.wav`/报告）：[rerun_unseen/MANIFEST.sha256](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/baseline/M0/rerun_unseen/MANIFEST.sha256)

### 冻结的回归夹具与标杆校验（`fixtures/regression/`）
- 10 题夹具目录：`fixtures/regression/v1_unseen/`（含 19 个原样文件，SHA256 校验通过）
- 10 题 SHA256 清单：[MANIFEST.sha256](file:///Users/josen/.gemini/antigravity/scratch/popbook/fixtures/regression/v1_unseen/MANIFEST.sha256)
- 10 题本地音频 SHA256 清单（29 个 `.wav`，被 `.gitignore` 仅本地存在）：[AUDIO_MANIFEST.sha256](file:///Users/josen/.gemini/antigravity/scratch/popbook/fixtures/regression/v1_unseen/AUDIO_MANIFEST.sha256)
- 10 题原始故障与音频说明：[fixtures/regression/v1_unseen/README.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/fixtures/regression/v1_unseen/README.md)
- 鸡兔同笼标杆资产 SHA256 清单：[chicken_rabbit_av_v1.MANIFEST.sha256](file:///Users/josen/.gemini/antigravity/scratch/popbook/fixtures/regression/chicken_rabbit_av_v1.MANIFEST.sha256)

### 唯一非文档源码微调
- [eval_10_unseen_av_lessons.py](file:///Users/josen/.gemini/antigravity/scratch/popbook/pipeline/eval_10_unseen_av_lessons.py)：仅新增 `--out-dir` 参数（默认仍为 `public/av_lessons/unseen`），用于隔离第 4 步复跑输出。

---

## 六、产品体验官补充发现

> 来源：产品体验官第 0 批桌面模拟验收报告（[M0_ACCEPTANCE_REPORT.md](file:///Users/josen/.gemini/antigravity/brain/ebb62089-4eb2-4697-9570-6bf352125b3c/acceptance/M0/M0_ACCEPTANCE_REPORT.md)），对“编译通过 + 握手成功”与真实浏览器教学体验之间的缺口补充如下：

1. **`u01` 运行时 `t1El` `ReferenceError` 但 `ready=true`（3 条算式全丢）**：
   - `u01_trees_both_ends` 在静态安全审计与编译阶段均通过且沙盒握手 `ready=true`，但在实播到 `00:09.8` 之后，HTML `render()` 引用了未定义变量 `t1El` 触发 `ReferenceError`，导致后续 `f1`（`20÷5=4`）、`f2`（`4+1=5`）、`f3`（`答：一共 5 棵`）3 条核心算式全部丢失，并导致整体仅得 `1.25` 分未过关。
2. **`u03`/`u09` 单行 `<script>` 内 `//` 注释导致语法崩溃 `ready=false`**：
   - `u03_meet_motion`（`// Visual flash for sound effect`）与 `u09_periodic_beads`（`// Channels from initial/actions`）的 HTML 单行 `<script>` 中出现 `//` 行注释，将同一行后续事件监听与 `port.onmessage` 代码全部注释截断，直接造成 JS 语法崩溃、沙盒未发出 `READY`（`ready=false`），整片全程画面 `0%` 变化（死屏）。
3. **公共外壳 `findActiveClipAt` 在 `gapAfterMs` 停顿期返回末段 clip（标杆课亦受影响）**：
   - `src/core/avCompiler/compiler.ts` 中的 `findActiveClipAt` 在段间停顿（`gapAfterMs` 区间）回退返回末段 `t.clips.at(-1)`，导致字幕卡片突然剧透终段内容、顶部章节误跳至 `④ 巩固` 并闪出巩固 Quiz（如鸡兔同笼标杆课在 `00:15.5–00:16.3`、`00:28.4–00:28.5` 均触发该剧透闪跳，`u01`/`u03`/`u05`/`u07`/`u10` 同样受影响）。
