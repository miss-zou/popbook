# 回滚手册（ROLLBACK）

> 生效：2026-12-02｜关联：[ADR-002](adr/ADR-002-v31-architecture.md) D13、[PROJECT_CHARTER.md](PROJECT_CHARTER.md)
> 目标：任何时候都能在 1 分钟内回到 AV Compiler V1 行为（`f8f2770`）。

## 1. 回滚锚点

| 锚点 | 指向 | 说明 |
|---|---|---|
| 本地 git 标签 `baseline/v1-f8f2770` | `f8f2770`（`exp/av-compiler-v1` 上的 AV Compiler V1 集成提交） | **只建于本地，未 push**。如需团队共享，须负责人批准后再推送 |
| 线上生产 `main` | `3711c8e` | 与 V3.1 无关，始终不动 |

校验：

```bash
git rev-parse baseline/v1-f8f2770^{commit}   # 应输出 f8f2770ce67eab3e1f119c84b0eef60f78590724
git tag -l 'baseline/*'
```

## 2. 一键切回 V1：特性开关（首选，零代码改动）

| 层 | 变量 | 取值 | 默认 | 生效时机 |
|---|---|---|---|---|
| 前端 | `VITE_BIVVIA_PIPELINE` | `v1` / `v31` | `v1` | **构建期**注入，改后须重新 `npm run build` |
| 前端（仅开发预览） | URL `?pipeline=v1` | `v1` / `v31` | — | 仅 `npm run dev`（`import.meta.env.DEV`）或构建时设 `VITE_BIVVIA_PIPELINE_URL_OVERRIDE=1` 的本地预览包；生产构建忽略 |
| 后端 | `BIVVIA_PIPELINE` | `v1` / `v31` | `v1` | 进程启动时读取，改后须重启服务 |

任何缺省、空值或非法值都回落 `v1`（fail-safe）。

```bash
# 前端：回到 V1
unset VITE_BIVVIA_PIPELINE            # 或 export VITE_BIVVIA_PIPELINE=v1
npm run build

# 后端：回到 V1
unset BIVVIA_PIPELINE                 # 或 export BIVVIA_PIPELINE=v1
# 重启后端进程（start_prod.sh 中为 PYTHONPATH=<仓库根> python3 server/api.py）

# 开发预览临时切换（不改环境变量）
npm run dev   # 然后访问 http://localhost:5173/?pipeline=v1
```

> 当前阶段（第 0 批）开关**尚未接入任何业务分流**，取值不会改变运行行为；从第 1 批起，所有 V3.1 新路径必须挂在 `v31` 之后。

## 3. 代码级回滚（开关失效或需要彻底回退时）

**以下操作会改变工作区，执行前必须：① 确认 `git status` 无未保存的他人改动；② 经总调度确认。严禁对他人未提交改动使用 `git reset --hard` / `git checkout -- .`。**

```bash
# 只读查看 V1 版本（不改当前分支）
git worktree add ../popbook-v1-baseline baseline/v1-f8f2770

# 对比当前与 V1 的差异
git diff baseline/v1-f8f2770 --stat

# 从 V1 锚点拉出回滚分支（不改 exp/av-compiler-v1）
git switch -c rollback/v1-<日期> baseline/v1-f8f2770
```

## 4. 注意事项

1. **禁止混用时钟**：同一作品只能整体走 V1 或整体走 V3.1；切换开关不得导致同一播放器双挂载（`UniversalMultimodalStage` 的 `avPlan` 分流保持互斥）。
2. **前后端取值应一致**：前端 `v1` + 后端 `v31`（或反之）属于未定义组合，切换时两端同时改；验收报告须记录两端取值（[ACCEPTANCE.md](ACCEPTANCE.md) E6）。
3. **缓存**：V3.1 缓存键含 `protocolVersion`，切回 V1 不会命中 V3.1 产物；不要手工删除缓存目录来“回滚”。
4. **回滚后验证**：`npm test`、`npm run build`（主包 ≤ 300 KB）、`python3 -m unittest discover -s server -p 'test_*.py'`，并打开 `/?av_lesson=chicken_rabbit_av_v1` 确认 V1 标杆正常播放。
5. **说明书第 13 章的“降级至安全图文模式”**（吊销 `validatorVersion`）属于 M4 范围，尚未实现；当前回滚只回到 V1，不等于安全图文模式。
6. 本手册不涉及 `main` 与线上部署；生产回滚另行制定（M4/M6）。
