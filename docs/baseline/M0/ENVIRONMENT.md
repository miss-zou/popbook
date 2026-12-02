# M0-001 基线运行环境记录（ENVIRONMENT）

> 记录时间：2026-12-02  
> 仓库路径：`/Users/josen/.gemini/antigravity/scratch/popbook`

## 1. Git 状态

- **当前分支 (`git branch --show-current`)**：`exp/av-compiler-v1`
- **当前提交 (`git rev-parse HEAD`)**：`f8f2770ce67eab3e1f119c84b0eef60f78590724`
- **工作区状态 (`git status --short`)**：空（clean，无未提交改动；注：为 `2026-12-02 08:22` 开工前快照，后续按任务分工产生了未提交工作区文件）
- **Diff 统计 (`git diff --stat`)**：空（`2026-12-02 08:22` 开工前快照）

## 2. 特性开关与流水线版本配置（E6）

- **特性开关默认值**：
  - 前端 `VITE_BIVVIA_PIPELINE`（[src/config/featureFlags.ts](file:///Users/josen/.gemini/antigravity/scratch/popbook/src/config/featureFlags.ts)）：默认回落 `v1`（仅支持 `v1` | `v31`，缺省或非法值回落 `v1`）
  - 后端 `BIVVIA_PIPELINE`（[server/feature_flags.py](file:///Users/josen/.gemini/antigravity/scratch/popbook/server/feature_flags.py)）：默认回落 `v1`（取值 `v1` | `v31`，缺省或非法值回落 `v1`）
- **10 题流水线模型与语音配置**：
  - AI 导演大模型：阿里云百炼 `qwen3.5-plus`（`enable_thinking: false`，`https://dashscope.aliyuncs.com/compatible-mode/v1`）
  - 语音合成（TTS）：`cosyvoice-v3-flash`，实际合成音色 `longanhuan`（24kHz WAV，字级时间戳；`eval_10_unseen_av_lessons.py` 请求参数为 `voice="xiaohe"`，TTS 服务内部路由/映射为 `longanhuan`）
- **`promptVersion`**：V1 无 `promptVersion`，按 git 提交 `f8f2770` 中 [server/av_director_service.py](file:///Users/josen/.gemini/antigravity/scratch/popbook/server/av_director_service.py) 提示词为准（该文件 SHA256：`3e97eabc713073fae041b8995ad0bea496cdad4c6315b7c61fbe3a8003aa110c`）

## 3. 运行时版本

- **操作系统**：macOS (Darwin)
- **Node.js (`node -v`)**：`v26.13.1`
- **npm (`npm -v`)**：`11.20.0`
- **Python (`python3 --version`)**：`Python 3.9.6`（`ssl.OPENSSL_VERSION`: `LibreSSL 2.8.3`）

## 4. `package.json` 关键依赖声明

### `dependencies`
| 包名 | 版本范围 |
|---|---|
| `@react-three/drei` | `^10.0.0` |
| `@react-three/fiber` | `^9.0.0` |
| `lucide-react` | `^0.475.0` |
| `react` | `^19.0.0` |
| `react-dom` | `^19.0.0` |
| `three` | `^0.173.0` |

### `devDependencies`
| 包名 | 版本范围 |
|---|---|
| `@types/node` | `^22.10.0` |
| `@types/react` | `^19.0.0` |
| `@types/react-dom` | `^19.0.0` |
| `@types/three` | `^0.173.0` |
| `@vitejs/plugin-react` | `^4.3.4` |
| `typescript` | `^5.7.2` |
| `vite` | `^6.1.0` |
| `vitest` | `^3.0.5` |

### `scripts`
- `dev`: `vite --host 0.0.0.0 --port 5173`
- `build`: `tsc -b && vite build`
- `preview`: `vite preview --port 4173`
- `test`: `vitest run`
