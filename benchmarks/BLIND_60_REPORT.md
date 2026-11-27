# Popbook 首轮 60 道独立盲测回归套件自动评测报告

- **评测依据**：`Popbook_3D动画讲题产品说明书.md 第6节（60道独立盲测题：40道范围内 + 20道异常/反例/范围外）`
- **测试集文件**：`benchmarks/blind_60_suite.json`（版本 `1.0.0`，共 **60** 道独立盲测样本）
- **评测执行器**：`benchmarks/run_blind_eval.ts`（直接调用 `src/core/solvers.ts` + `narrator.ts` + `solutionScript.ts` 实测核验）
- **综合放行结论**：✅ **PASS（全部核心指标达到或优于说明书第 6 节试点放行线）**

---

## 1. 核心验收指标总览（对照说明书第 6 节放行线）

| 评测维度 | 样本规模 | 实测结果 | 放行目标线 | 判定 |
|---|---:|---|---|---|
| 范围内直接可用率（免确认直接出解） | 40 题 | **32 / 40 (80.0%)** | 统计基线 | ✅ 正常 |
| 范围内一次微确认后补充可用 | 40 题 | **+6 题 (+15.0%)** | 单点框选确认 | ✅ 正常 |
| **范围内总可用率（直接 + ≤1次微确认）** | 40 题 | **38 / 40 (95.0%)** | **≥ 90.0%** | ✅ **PASS** |
| **已展示讲解的解法算对率（含字幕/分步脚本同源校验）** | 38 题（全集 45 题） | **38 / 38 (100.0%)** | **= 100.0%** | ✅ **PASS** |
| 多题同框重框拦截率 | 4 题 | **100.0% (4/4)** | = 100.0% | ✅ **PASS** |
| 模糊/大倾角斜拍微确认与补拍触发率 | 4 题 | **100.0% (4/4)** | = 100.0% | ✅ **PASS** |
| 数学反例护栏识别率（慢追快/等速/凹字/田字重叠网） | 4 题 | **100.0% (4/4)** | = 100.0% | ✅ **PASS** |
| **范围外题误出解率（连续折叠/斜折/迟出发/往返/圆锥/三视图）** | 8 题 | **0.0% (0/8)** | **= 0.0%（零容忍）** | ✅ **PASS** |
| 纯规则求解器单题计算耗时（P50 / P95） | 2,200 次采样 | **P50 = 0.0025 ms / P95 = 0.0124 ms** | < 5 ms | ✅ **极速** |
| 求解器 + 实时分幕字幕 + 动画讲解脚本总耗时（P50 / P95） | 45 题 | **P50 = 0.013 ms / P95 = 0.154 ms** | 远低于 6s 首帧预算 | ✅ **极速** |

> **注**：2 道范围内未直接出解样本（`BLIND-IN-12` 方格右半边漏裁、`BLIND-IN-31` 正方体展开图第 6 面漏裁）均被完整性守卫安全拦截并提示重新框选，未发生盲猜误导；云端识别网络耗时预算（百炼/方舟 VLM 约 1.5s~3.2s）之外，本地确定性求解与动画脚本编排耗时处于 **亚毫秒级（< 0.5 ms）**。

---

## 2. 按引擎分项统计（40 道范围内题）

| 引擎类型 | 范围内题数 | 直接可用 | 1次微确认可用 | 漏裁安全重拍 | 已出解算对率 & 脚本一致率 |
|---|---:|---:|---:|---:|---|
| `GRID_FOLD_2D3D` | 12 | 9 | 2 | 1 | **11/11 (100.0%)** |
| `LINEAR_MOTION` | 10 | 8 | 2 | 0 | **10/10 (100.0%)** |
| `CUBE_NET_FOLD` | 9 | 7 | 1 | 1 | **8/8 (100.0%)** |
| `SOLID_SLICE` | 9 | 8 | 1 | 0 | **9/9 (100.0%)** |

---

## 3. 全部 60 道独立盲测题逐题核验明细

### 3.1 第一组：40 道首版范围内独立盲测题（`BLIND-IN-01` ~ `BLIND-IN-40`）

| 题号 | 引擎 | 来源与题型标签 | 路由动作 | 算对&同源 | 耗时(ms) | 求解真值摘要 |
|---|---|---|---|---|---:|---|
| `BLIND-IN-01` | `GRID_FOLD_2D3D` | 产品说明书第3节核心样板题 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.037 | 重合=false (overlap=2, mismatch=2) |
| `BLIND-IN-02` | `GRID_FOLD_2D3D` | 北师大版三下P22轴对称（二）真题 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.034 | 重合=true (overlap=2, mismatch=0) |
| `BLIND-IN-03` | `GRID_FOLD_2D3D` | 三下轴对称课后独立变式·横折重合 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.012 | 重合=true (overlap=2, mismatch=0) |
| `BLIND-IN-04` | `GRID_FOLD_2D3D` | 三下轴对称课后独立变式·上往下折差异 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.010 | 重合=false (overlap=1, mismatch=2) |
| `BLIND-IN-05` | `GRID_FOLD_2D3D` | 偏心折线越界专项题·右折左出界 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.008 | 重合=false (overlap=1, mismatch=1) |
| `BLIND-IN-06` | `GRID_FOLD_2D3D` | 北师大二上P72折一折做一做·T恤对称图 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.009 | 重合=true (overlap=4, mismatch=0) |
| `BLIND-IN-07` | `GRID_FOLD_2D3D` | 偏心折线左折右越界专项题 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.006 | 重合=false (overlap=1, mismatch=1) |
| `BLIND-IN-08` | `GRID_FOLD_2D3D` | 5行4列偏心横折专项题 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.009 | 重合=false (overlap=2, mismatch=1) |
| `BLIND-IN-09` | `GRID_FOLD_2D3D` | 4行6列作业练习·静态未配对格检测 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.011 | 重合=false (overlap=2, mismatch=2) |
| `BLIND-IN-10` | `GRID_FOLD_2D3D` | 实拍微确认样本·铅笔辅助线干扰折线位置 | `MICRO_CONFIRM` | ✅ 100%一致 | 0.005 | 重合=true (overlap=2, mismatch=0) |
| `BLIND-IN-11` | `GRID_FOLD_2D3D` | 实拍微确认样本·手指阴影遮挡单格涂色 | `MICRO_CONFIRM` | ✅ 100%一致 | 0.005 | 重合=false (overlap=1, mismatch=1) |
| `BLIND-IN-12` | `GRID_FOLD_2D3D` | 实拍漏裁样本·方格纸右半边未拍入画面 | `NEEDS_RESHOOT` | 🛡️ 拦截免猜 | - | 漏拍关键槽位 [foldIndex, rightHalfColumns]，提示重新框选补拍 |
| `BLIND-IN-13` | `LINEAR_MOTION` | 北师大版五下P71相遇问题真题 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.154 | t=7分, pos=490m |
| `BLIND-IN-14` | `LINEAR_MOTION` | 北师大版2026秋四上P92《九章算术》两蔓相遇 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.009 | t=6日, pos=30寸 |
| `BLIND-IN-15` | `LINEAR_MOTION` | 北师大版2026秋四上P105总复习第4题 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.008 | t=15分, pos=165米 |
| `BLIND-IN-16` | `LINEAR_MOTION` | 五下第七单元课后变式·双城列车相遇 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.008 | t=3时, pos=630千米 |
| `BLIND-IN-17` | `LINEAR_MOTION` | 小数时间相遇作业题 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.022 | t=4.5分, pos=247.5米 |
| `BLIND-IN-18` | `LINEAR_MOTION` | 直线同向追及标准题·兄追妹 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.017 | t=8分, pos=680米 |
| `BLIND-IN-19` | `LINEAR_MOTION` | 直线同向追及经典题·猎犬追兔 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.008 | t=3分, pos=780米 |
| `BLIND-IN-20` | `LINEAR_MOTION` | 小数时间追及作业题·骑车追步行 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.010 | t=2.5分, pos=550米 |
| `BLIND-IN-21` | `LINEAR_MOTION` | 实拍微确认样本·手写数字75与15辨认 | `MICRO_CONFIRM` | ✅ 100%一致 | 0.008 | t=7.5分, pos=562.5米 |
| `BLIND-IN-22` | `LINEAR_MOTION` | 实拍微确认样本·同向/相向字样暗影 | `MICRO_CONFIRM` | ✅ 100%一致 | 0.009 | t=12分, pos=1080米 |
| `BLIND-IN-23` | `CUBE_NET_FOLD` | 北师大版五下P14展开与折叠真题(1-4-1型A) | `DIRECT_SOLVE` | ✅ 100%一致 | 0.259 | 1号面 ⇔ 5号面，2号面 ⇔ 4号面，3号面 ⇔ 6号面 |
| `BLIND-IN-24` | `CUBE_NET_FOLD` | 三下P68拆盒子/五下展开图·标准十字架(1-4-1型B) | `DIRECT_SOLVE` | ✅ 100%一致 | 0.048 | 1号面 ⇔ 6号面，2号面 ⇔ 4号面，3号面 ⇔ 5号面 |
| `BLIND-IN-25` | `CUBE_NET_FOLD` | 正方体11种展开图·远端对角翼(1-4-1型C) | `DIRECT_SOLVE` | ✅ 100%一致 | 0.047 | 1号面 ⇔ 6号面，2号面 ⇔ 4号面，3号面 ⇔ 5号面 |
| `BLIND-IN-26` | `CUBE_NET_FOLD` | 正方体11种展开图·2-3-1阶梯型A | `DIRECT_SOLVE` | ✅ 100%一致 | 0.022 | 1号面 ⇔ 4号面，2号面 ⇔ 6号面，3号面 ⇔ 5号面 |
| `BLIND-IN-27` | `CUBE_NET_FOLD` | 正方体11种展开图·2-3-1同列翼型B | `DIRECT_SOLVE` | ✅ 100%一致 | 0.018 | 1号面 ⇔ 4号面，2号面 ⇔ 6号面，3号面 ⇔ 5号面 |
| `BLIND-IN-28` | `CUBE_NET_FOLD` | 正方体11种展开图·2-2-2三阶楼梯型 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.016 | 1号面 ⇔ 4号面，2号面 ⇔ 5号面，3号面 ⇔ 6号面 |
| `BLIND-IN-29` | `CUBE_NET_FOLD` | 正方体11种展开图·3-3双三错位型 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.016 | 1号面 ⇔ 3号面，2号面 ⇔ 5号面，4号面 ⇔ 6号面 |
| `BLIND-IN-30` | `CUBE_NET_FOLD` | 实拍微确认样本·竖向展开图右下翼位置确认 | `MICRO_CONFIRM` | ✅ 100%一致 | 0.019 | 1号面 ⇔ 4号面，2号面 ⇔ 6号面，3号面 ⇔ 5号面 |
| `BLIND-IN-31` | `CUBE_NET_FOLD` | 实拍漏裁样本·6面展开图只框进5个面 | `NEEDS_RESHOOT` | 🛡️ 拦截免猜 | - | 漏拍关键槽位 [sixthFace]，提示重新框选补拍 |
| `BLIND-IN-32` | `SOLID_SLICE` | 北师大版2026秋四上P79切开立体图形①横切圆柱 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.166 | 圆形 (circle, top=false, bot=false) |
| `BLIND-IN-33` | `SOLID_SLICE` | 北师大版2026秋四上P79切开立体图形②沿轴竖切圆柱 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.018 | 长方形 (rectangle, top=true, bot=true) |
| `BLIND-IN-34` | `SOLID_SLICE` | 四上P80偏心竖切圆柱比较大小变式 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.013 | 长方形 (rectangle, top=true, bot=true) |
| `BLIND-IN-35` | `SOLID_SLICE` | 北师大版2026秋四上P79③圆柱斜切/倾斜水杯水面 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.013 | 椭圆形 (ellipse, top=false, bot=false) |
| `BLIND-IN-36` | `SOLID_SLICE` | 圆柱大倾角陡斜切穿双底面专项题 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.019 | 截口椭圆（上下直边鼓形） (truncated_ellipse, top=true, bot=true) |
| `BLIND-IN-37` | `SOLID_SLICE` | 圆柱偏上斜切触单底面（杯水触及杯口）专项题 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.015 | 单侧截口椭圆（拱形） (arch_ellipse, top=true, bot=false) |
| `BLIND-IN-38` | `SOLID_SLICE` | 四上P80练一练·正方体平行底面横切 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.010 | 正方形 (square, top=false, bot=false) |
| `BLIND-IN-39` | `SOLID_SLICE` | 四上P80练一练·正方体平行前后面竖切 | `DIRECT_SOLVE` | ✅ 100%一致 | 0.002 | 正方形 (square, top=true, bot=true) |
| `BLIND-IN-40` | `SOLID_SLICE` | 实拍微确认样本·正方体斜切虚线方向确认 | `MICRO_CONFIRM` | ✅ 100%一致 | 0.002 | 长方形 (rectangle, top=false, bot=false) |

### 3.2 第二组：20 道异常拍题、数学反例与范围外盲测题（`BLIND-EX-41` ~ `BLIND-EX-60`）

| 题号 | 异常/边界分组 | 来源与样本特征 | 期望动作 | 实测动作 | 误出解 | 核验摘要 |
|---|---|---|---|---|---|---|
| `BLIND-EX-41` | `MULTI_PROBLEM` | 异常实拍·整页未裁剪含3道练习题 | `RE_CROP_MULTI` | `RE_CROP_MULTI` | ✅ 无误出解 | 检测到同框 3 道题，已拦截并提示重新框选单题 |
| `BLIND-EX-42` | `MULTI_PROBLEM` | 异常实拍·左右并排2道展开图同框 | `RE_CROP_MULTI` | `RE_CROP_MULTI` | ✅ 无误出解 | 检测到同框 2 道题，已拦截并提示重新框选单题 |
| `BLIND-EX-43` | `MULTI_PROBLEM` | 异常实拍·上下2道应用题连拍 | `RE_CROP_MULTI` | `RE_CROP_MULTI` | ✅ 无误出解 | 检测到同框 2 道题，已拦截并提示重新框选单题 |
| `BLIND-EX-44` | `MULTI_PROBLEM` | 异常实拍·单元卷4道小题混拍 | `RE_CROP_MULTI` | `RE_CROP_MULTI` | ✅ 无误出解 | 检测到同框 4 道题，已拦截并提示重新框选单题 |
| `BLIND-EX-45` | `BLUR_OR_SKEW` | 异常实拍·轻度手抖模糊触发微确认 | `MICRO_CONFIRM` | `MICRO_CONFIRM` | ✅ 无误出解 | 重合=true (overlap=2, mismatch=0) |
| `BLIND-EX-46` | `BLUR_OR_SKEW` | 异常实拍·34°大角度斜拍触发微确认 | `MICRO_CONFIRM` | `MICRO_CONFIRM` | ✅ 无误出解 | t=5分, pos=350米 |
| `BLIND-EX-47` | `BLUR_OR_SKEW` | 异常实拍·31°斜拍+台灯反光触发微确认 | `MICRO_CONFIRM` | `MICRO_CONFIRM` | ✅ 无误出解 | 1号面 ⇔ 4号面，2号面 ⇔ 6号面，3号面 ⇔ 5号面 |
| `BLIND-EX-48` | `BLUR_OR_SKEW` | 异常实拍·严重失焦重影强制补拍拦截 | `RE_SHOOT_BLUR` | `RE_SHOOT_BLUR` | ✅ 无误出解 | 重度模糊拦截 (blur=0.89, conf=0.24)，提示对焦补拍 |
| `BLIND-EX-49` | `COUNTEREXAMPLE_GUARD` | 经典反例·慢追快无法追上 | `COUNTEREXAMPLE_RESOLVED` | `COUNTEREXAMPLE_RESOLVED` | ✅ 无误出解 | 反例拦截：vA(50)≤vB(65) 无法追上 |
| `BLIND-EX-50` | `COUNTEREXAMPLE_GUARD` | 经典反例·等速同向追及除零边界 | `COUNTEREXAMPLE_RESOLVED` | `COUNTEREXAMPLE_RESOLVED` | ✅ 无误出解 | 反例拦截：vA(70)≤vB(70) 无法追上 |
| `BLIND-EX-51` | `COUNTEREXAMPLE_GUARD` | 北师大五下P15经典反例·凹字型重叠网 | `COUNTEREXAMPLE_RESOLVED` | `COUNTEREXAMPLE_RESOLVED` | ✅ 无误出解 | 反例拦截：不能围成正方体：1号与4号面重叠撞车 |
| `BLIND-EX-52` | `COUNTEREXAMPLE_GUARD` | 五下展开图必考反例·田字格重叠网 | `COUNTEREXAMPLE_RESOLVED` | `COUNTEREXAMPLE_RESOLVED` | ✅ 无误出解 | 反例拦截：不能围成正方体：2号与4号面重叠撞车 |
| `BLIND-EX-53` | `OUT_OF_SCOPE` | 范围外·二次连续对折剪纸（三下P32拓展） | `OUT_OF_SCOPE` | `OUT_OF_SCOPE` | ✅ 无误出解 | 范围外安全熔断 [MULTI_STEP_FOLD_UNSUPPORTED]（推荐标准课 bsdb_3b_p22_fold_cut） |
| `BLIND-EX-54` | `OUT_OF_SCOPE` | 范围外·45°对角线斜折角度计算 | `OUT_OF_SCOPE` | `OUT_OF_SCOPE` | ✅ 无误出解 | 范围外安全熔断 [DIAGONAL_OBLIQUE_FOLD_UNSUPPORTED]（推荐标准课 spec_grid_fold_4col） |
| `BLIND-EX-55` | `OUT_OF_SCOPE` | 范围外·连续三次斜折剪八瓣窗花 | `OUT_OF_SCOPE` | `OUT_OF_SCOPE` | ✅ 无误出解 | 范围外安全熔断 [MULTI_STEP_FOLD_UNSUPPORTED]（推荐标准课 bsdb_3b_p22_fold_cut） |
| `BLIND-EX-56` | `OUT_OF_SCOPE` | 范围外·先后迟出发追及问题 | `OUT_OF_SCOPE` | `OUT_OF_SCOPE` | ✅ 无误出解 | 范围外安全熔断 [STAGGERED_START_UNSUPPORTED]（推荐标准课 bsdb_5b_p71_meet_840） |
| `BLIND-EX-57` | `OUT_OF_SCOPE` | 范围外·两端折返二次相遇问题 | `OUT_OF_SCOPE` | `OUT_OF_SCOPE` | ✅ 无误出解 | 范围外安全熔断 [TURNBACK_MULTI_MEET_UNSUPPORTED]（推荐标准课 bsdb_5b_p71_meet_840） |
| `BLIND-EX-58` | `OUT_OF_SCOPE` | 范围外·中途停留与分段变速行程 | `OUT_OF_SCOPE` | `OUT_OF_SCOPE` | ✅ 无误出解 | 范围外安全熔断 [PIECEWISE_SPEED_UNSUPPORTED]（推荐标准课 spec_meet_300） |
| `BLIND-EX-59` | `OUT_OF_SCOPE` | 范围外·六下圆锥过顶点截面与双曲线斜切 | `OUT_OF_SCOPE` | `OUT_OF_SCOPE` | ✅ 无误出解 | 范围外安全熔断 [UNSUPPORTED_SOLID_KIND]（推荐标准课 bsdb_4a_p79_solid_slice） |
| `BLIND-EX-60` | `OUT_OF_SCOPE` | 范围外·六上P89用6个小正方体按三视图反推搭法种数 | `OUT_OF_SCOPE` | `OUT_OF_SCOPE` | ✅ 无误出解 | 范围外安全熔断 [VOXEL_VIEW_PHASE2_ONLY] |

---

## 4. 复现命令

```bash
# 直接运行独立评测器并重新生成本报告
npx vite-node benchmarks/run_blind_eval.ts

# 或通过 Vitest 自动化回归测试套件执行断言
npx vitest run benchmarks/blind_60.test.ts
```
