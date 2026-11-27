# Popbook — 3D 交互动画讲题与智能纸页扫描平台

Popbook 是一个面向小学数学实体课本与练习册的 **「拍题扫描 → 曲面展平增强 → 精准题框定位 → 3D 交互动画分步讲题」** 全栈应用。

用户在手机浏览器（如 iPhone Safari）中直接拍摄真实纸质课本或作业页，系统自动完成纸页四角识别与 2.5× 放大镜微调、书脊曲面展平与保色增白、整页多题框定位与课本题库秒级匹配，并为每道题生成可旋转/缩放、带中文语音同步解说的 Three.js 3D 动画演示。

---

## 核心特性

### 1. 扫描全能王级纸页扫描管线
- **无损拍照 + 自适应 3 路四角检测（`POST /api/v1/scan/detect-quad`）**：
  - 拍照保留完整 `1280px` 原始画面，不做破坏性前置裁切。
  - 云端运行 `DocAligner fastvit_sa24` ONNX + 多峰凸四边形几何筛选，针对手机 9:16 竖屏自动启用 **保比例方形 Letterbox 补边 → 90° 旋转兜底 → OpenCV LAB 高对比度兜底**，在 11 张真机实体书评测集上达到 **`9/11` 达标**（中位 `IoU 0.965`，中位最大角点误差 `2.09%`）。
- **交互式四角微调（`PageCornerAdjuster.tsx`）**：
  - 支持 `48×48px` 触控手柄拖拽、凸四边形防打结约束与 **`112px` 2.5× 圆形十字放大镜**。
  - 高置信度（`≥ 0.80`）自动 `1.2s` 倒计时进入下一步（任意触碰即暂停）；低置信度则暂停等待人工微调，结果页也可随时点 **「调整四角」** 返工。
- **曲面书脊展平 + 保色增白（`server/uvdoc_flattener.py`）**：
  - 集成 **`UVDoc_grid.onnx`** 四边锚定反扭曲网格，将摊开课本的弧形书脊拉平。
  - 采用 **`18×18` 局部 86 分位纸面白平衡增白算法**（`gain ≤ 1.38`，`contrast = 1.09`），去除阴影发黄的同时保留课本彩色插图与铅笔手写字迹，纯白电子页自动跳过。

### 2. 整页题框识别与极速题库匹配
- **SSE 流式识别（`POST /api/v1/scan/detect-page?stream=1`）**：优先回传展平增强图（`event: rectified`），再逐题流式回传题框（`event: box`）与最终结果（`event: done`）。
- **多层识别加速**：RapidOCR 本地文字定位 + 离线课本页码指纹检索（`data/textbook_page_index.json`）+ 精选本地题库匹配，未命中时平滑降级至多模态 VLM 解析。

### 3. 3D 交互动画讲题与语音同步
- 基于 **React 19 + Three.js + React Three Fiber (`@react-three/fiber` / `@react-three/drei`)** 渲染可交互 3D 几何体、数轴、计数器、积木与情景动画。
- 内置后端数学求解核（`server/math_kernel.py` + `server/solvers_py.py`）校验答案正确性，结合 TTS 语音合成服务（`server/tts_service.py`）实现步骤高亮与语音同步播报。

---

## 系统架构

```mermaid
flowchart LR
    A["手机/桌面浏览器\nReact + Vite + R3F"] -->|1. 原图拍照| B["POST /api/v1/scan/detect-quad\nfastvit_sa24 E2 + Letterbox"]
    B -->|四角坐标 + 置信度| C["PageCornerAdjuster\n2.5x 放大镜微调 + 透视裁剪"]
    C -->|2. 裁切图 SSE| D["POST /api/v1/scan/detect-page?stream=1"]
    D --> E["UVDoc_grid.onnx 曲面展平\n+ 18x18 局部保色增白"]
    E --> F["RapidOCR + 离线课本索引\n+ 题库/VLM 题框定位"]
    F -->|流式返回题框与解析| G["3D 动画讲题播放器\nThree.js + TTS 语音同步"]
```

---

## 目录结构

```text
popbook/
├── src/                        # 前端源码（React 19 + TypeScript + Three.js）
│   ├── components/             # 相机扫描、PageCornerAdjuster、题框叠加层、3D 舞台等组件
│   ├── core/                   # API 客户端、四角透视变换、场景引擎与音频同步
│   └── ...
├── server/                     # Python 后端服务（HTTP/SSE API、CV/ONNX 推理、数学核与 TTS）
│   ├── api.py                  # 主服务入口与全部 REST / SSE 路由
│   ├── doc_rectifier.py        # DocAligner 四角检测、透视矫正与 OpenCV 兜底
│   ├── uvdoc_flattener.py      # UVDoc 曲面展平 ONNX 推理与 18x18 纸面增白
│   ├── local_ocr_detector.py   # RapidOCR 本地文字检测与行聚合
│   ├── math_kernel.py          # 数学题解析与校验核心
│   ├── vlm_adapter.py          # 多模态大模型适配层
│   ├── tts_service.py          # 语音合成与缓存服务
│   └── test_*.py               # 后端单元测试套件（83 项）
├── public/                     # 静态资源（课本目录、3D 模型与切片资源）
├── pipeline/                   # 离线课本题库编译、审校与页码索引构建脚本
├── eval/                       # 文档四角检测 11 张真机评测集与基准脚本
├── deploy/                     # 生产部署脚本、Node 静态代理与部署手册
├── start_prod.sh               # 本地/生产一体化启动脚本
├── Dockerfile                  # 容器化构建配置
└── package.json                # 前端依赖与脚本定义
```

---

## 快速开始

### 环境要求
- **Node.js** `>= 20`
- **Python** `>= 3.11`（推荐 3.12）
- 推荐安装 Python CV 依赖：`onnxruntime`、`opencv-python-headless`、`numpy`、`pillow`、`rapidocr-onnxruntime`

### 1. 安装前端依赖
```bash
npm install
```

### 2. 配置环境变量
在项目根目录创建 `.env`（**请勿提交真实密钥**）：
```bash
DASHSCOPE_API_KEY=your_api_key_here
# 可选：自定义 ONNX 模型路径
# POPBOOK_DOCALIGNER_MODEL=/path/to/fastvit_sa24_h_e_bifpn_256_fp32.onnx
# POPBOOK_UVDOC_MODEL=/path/to/UVDoc_grid.onnx
```

### 3. 准备 ONNX 模型权重（可选但强烈推荐）
由于单个模型权重文件较大，仓库未直接提交 `.onnx` 二进制文件。如需启用完整云端四角检测与曲面展平，请将以下权重放入 `eval/models/` 或通过环境变量指定路径：
- **四角检测模型**：`fastvit_sa24_h_e_bifpn_256_fp32.onnx`（DocAligner）
- **曲面展平模型**：`UVDoc_grid.onnx` 及配套外部权重 `UVDoc_grid.onnx.data`

> 未放置 ONNX 权重时，系统会自动降级至 OpenCV 兜底模式，核心服务仍可正常运行。

### 4. 本地启动
```bash
# 终端 1：启动 Python 后端（默认监听 8787）
python3 server/api.py

# 终端 2：启动前端开发服务器（默认监听 5173）
npm run dev
```

---

## 核心 API 接口

| 接口 | 方法 | 说明 |
| :--- | :--- | :--- |
| `/api/v1/health` | `GET` | 服务健康状态，返回 `doc_rectifier`、`uvdoc_flattener`、`local_ocr` 就绪信息 |
| `/api/v1/scan/detect-quad` | `POST` | 接收拍照图，返回归一化四角坐标 `detected_quad` 与校准置信度 `quad_confidence` |
| `/api/v1/scan/detect-page?stream=1` | `POST` | SSE 流式执行曲面展平、纸面增白与整页多题框识别（支持 `client_rectified` / `enhance_scan` / `flatten_curved`） |

---

## 测试与验证

```bash
# 前端类型检查、构建与 Vitest 单测（22 个测试文件 / 155 项用例）
npm run build
npm test

# 后端单元测试（83 项用例）
python3 -m unittest discover -s server -p 'test_*.py'
```

---

## 生产部署

详见 [deploy/DEPLOY_GUIDE.md](deploy/DEPLOY_GUIDE.md) 及 [deploy/deploy_tencent_ubuntu.sh](deploy/deploy_tencent_ubuntu.sh)，支持 `systemd` + `nginx` 反向代理部署，在 2 vCPU / 2 GB 内存云主机上三套 ONNX 模型热驻留仅占约 `420 MB` RSS。
