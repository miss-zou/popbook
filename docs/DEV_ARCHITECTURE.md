# Popbook 开发架构与工程说明书

> **版本**：v1.0（对应提交 `52139ca`，2026-11-30）  
> **仓库**：`https://github.com/miss-zou/popbook`  
> **生产环境**：`https://bivvia.com`（Ubuntu 2 vCPU / 2 GB RAM，`systemd` + `nginx`）

---

## 1. 技术栈与系统架构

### 1.1 技术栈总览
- **前端**：React 19 + TypeScript + Vite 6 + Three.js (`@react-three/fiber` / `@react-three/drei`) + HTML5 HiDPI Canvas + Vitest
- **后端**：Python 3.12（兼容 3.9+ 标准库 `ThreadingHTTPServer` / 可选 FastAPI）+ SQLite (`data/popbook_bank.sqlite`) + ONNX Runtime + OpenCV + RapidOCR
- **AI 与语音服务（硬约束：100% 阿里百炼，永久禁用火山引擎 Ark）**：
  - 视觉识题（OCR / VLM）：阿里百炼 `qwen3-vl-plus`（自动故障转移 `qwen3.8-flash` / `qwen3.5-plus` / `qwen3.5-flash`）
  - 整页多题框检测：`qwen3.8-flash`（视觉）+ RapidOCR 本地定位 + 离线页码指纹
  - 动画脚本与解题模型：`qwen3.8-flash`（`enable_thinking: false`，JSON 模式）
  - 语音合成（TTS）：阿里百炼 `cosyvoice-v3-flash`（`longxiaoxia_v3` / `longxiaochun_v3` / `longanyang`，24kHz MP3 磁盘缓存）

### 1.2 核心数据流
```mermaid
flowchart LR
    UI["前端 Web/Mobile\nPopbookHomeView / App.tsx"] -->|1. 拍照四角检测| QUAD["POST /api/v1/scan/detect-quad\nDocAligner ONNX + OpenCV"]
    UI -->|2. 整页展平与框题 SSE| PAGE["POST /api/v1/scan/detect-page?stream=1\nUVDoc ONNX + RapidOCR + qwen3.8-flash"]
    UI -->|3. 单题/纯文本求解| SOLVE["POST /api/v1/scan/solve\n题库撞库 -> 数学核 -> VLM/qwen3.8-flash"]
    SOLVE -->|MultimodalLessonSpec| STAGE["UniversalMultimodalStage\n四步自动连播状态机"]
    STAGE -->|音画双锁| ENGINE["4大渲染引擎\nPlanar25D(含dynamic_scene) / Spatial3D / StoryCinema / Whiteboard"]
    STAGE -->|预取+朗读| TTS["GET /api/tts\nBailian CosyVoice 3.0 + MP3 缓存"]
```

---

## 2. 核心目录与代码规模清单

| 路径 | 职责 | 现状规模（实测行数） |
| :--- | :--- | :--- |
| `src/components/PopbookHomeView.tsx` | 1:1 `Popbook.html` 极简首页 + 昼夜交替 SVG 弹窗 | 820 行 |
| `src/App.tsx` | 主应用状态机（首页 / 扫题 / 选框 / 教材库 / 播放器 / 运维台） | **6,725 行（严重超标）** |
| `src/core/apiClient.ts` | 云端 API 封装、离线降级、图像压缩与题型映射 | **6,047 行（严重超标）** |
| `src/core/renderModeRouter.ts` | 前端 4 模式毫秒级路由器 | 334 行 |
| `src/core/multimodalSpecAdapter.ts` | 多模态规格适配、旧白板自动升级、`dynamic_scene` 本地解析 | 2,462 行 |
| `src/core/spokenText.ts` | 中文数学符号转自然口语（与后端 `tts_service.py` 1:1 同构） | 350+ 行 |
| `src/core/ttsClient.ts` | TTS 客户端、iOS Audio 解锁、LRU Blob 缓存与预取 | 645 行 |
| `src/engines/UniversalMultimodalStage.tsx` | 四步自动连播状态机 + 44px Mini 老师条 + 统一播放器壳 | 934 行 |
| `src/engines/multimodal/PlanarObjectAnimations.tsx` | `GroupMultiplesCanvas`、`ObjectActionCanvas`、`DynamicSceneCanvas` | 2,234 行 |
| `src/engines/multimodal/Planar25DView.tsx` | 2.5D 平面教具总调度（十格阵/钟表/直尺/分数/数轴/通用舞台） | 1,133 行 |
| `src/engines/multimodal/{Spatial3D,StoryCinema,WhiteboardTutor}View.tsx` | 其余三大统一呈现引擎 | 合计 ~2,100 行 |
| `src/engines/*.tsx`（14 个历史专用 3D 舞台） | 专用 3D 引擎（折纸、正方体展开、切块、滚骰子、行程等） | 合计 ~18,000 行 |
| `server/api.py` | HTTP/SSE 网关、全部 REST 路由、会话/反馈/运维逻辑 | **6,187 行（严重超标）** |
| `server/math_kernel.py` | 小学数学规则求解核与代数校验器（含 G9b 配对求解） | **8,239 行（严重超标）** |
| `server/multimodal_lesson_schema.py` | 4 模式路由、`MultimodalLessonSpec` 校验、百炼 Prompt 与兜底 | 2,505 行 |
| `server/vlm_adapter.py` | 阿里百炼视觉识题与多模型故障转移 | 1,305 行 |
| `server/tts_service.py` | CosyVoice 3.0 合成、口语标准化与防静默降级头 `X-TTS-Degraded` | 1,777 行 |
| `server/doc_rectifier.py` & `server/uvdoc_flattener.py` | 纸页四角检测、曲面展平与保色增白 | ~3,800 行 |
| `server/text_parser.py` | 中文题干正则解析与条件完整性检查 | 1,503 行 |
| `data/popbook_bank.sqlite` & `public/book_catalogs/*.json` | 北师大 12 册题库（3,828 题，共 41MB SQLite + 30MB JSON） | 71 MB 数据 |

---

## 3. 核心数据契约：`MultimodalLessonSpec`（v1.1）

所有讲题数据经后端 `validate_and_normalize_multimodal_spec()` 归一化、前端 `resolveMultimodalSpecForProblem()` 二次适配后，统一为以下结构：

```json
{
  "schema_version": "1.1",
  "render_mode": "planar_25d | spatial_3d | story_cinema | whiteboard_tutor",
  "subtype": "dynamic_scene | group_multiples | object_action | make_ten | ...",
  "title": "套圈凑52分配对",
  "stem": "精简完整题干",
  "answer": "小鹿+小羊；小兔+小猫；小狗+小猴",
  "formula_summary": "11+41=52, 16+36=52, 20+32=52",
  "thinking_guide": {
    "key_clues": ["两个不同动物", "总得分52分"],
    "step1_understand": "<=36字，大白话说清已知与所求",
    "step2_breakthrough": "<=48字，一句话点破核心思路",
    "step3_derivation": ["① 算式+现实含义", "② 算式+现实含义"],
    "step4_takeaway": "<=42字，避坑口诀+带单位答案"
  },
  "socratic_quiz": {
    "question": "紧扣易错点的互动提问",
    "options": ["正确项", "干扰项1", "干扰项2"],
    "answer": "正确项",
    "explanation": "简短口语解析"
  },
  "payload": {}
}
```

### 3.1 `dynamic_scene` 通用导演舞台负载规范
当 `render_mode == "planar_25d"` 且 `subtype == "dynamic_scene"` 时，`payload`（同时镜像于 `payload.params`）包含：
- `backdrop`: `"carnival" | "meadow" | "shop" | "classroom" | "track"`
- `banner`: 顶部目标横幅（≤ 28 字）
- `entities`: 2～10 个实体 `{ id, label, value, emoji }`
- `sceneSteps`: 严格 4 步导演关键帧，每步支持 `caption`、`highlightIds`、`ringIds`（抛物线飞圈）、`arcs`（分色防碰撞弧线与算式胶囊）、`groups`（彩色虚线分组框）、`crossIds`（排除项变暗打叉）。

---

## 4. API 接口清单

| 接口 | 方法 | 说明 | 当前鉴权/限流状态 |
| :--- | :--- | :--- | :--- |
| `/api/v1/health` | `GET` | 健康检查（CV/ONNX/OCR 状态） | 公开（合理） |
| `/api/v1/scan/detect-quad` | `POST` | 纸页四角坐标与置信度检测 | 无鉴权 / **无限流** |
| `/api/v1/scan/detect-page?stream=1` | `POST` | 曲面展平增强 + 整页多题框 SSE 流 | 无鉴权 / **无限流** |
| `/api/v1/scan/solve` | `POST` | 图片或纯文本单题求解（返回 `multimodalSpec`） | 无鉴权 / **无限流（高风险）** |
| `/api/v1/scan/confirm` | `POST` | 局部微确认二次求解 | 无鉴权 / 无限流 |
| `/api/tts` & `/api/v1/tts` | `GET/HEAD` | CosyVoice 3.0 语音流（含 `X-TTS-Provider` / `X-TTS-Degraded`） | 无鉴权 / **无限流（高风险）** |
| `/api/v1/feedback` | `GET/POST` | 错题反馈提交与列表查询 | **`GET` 无鉴权（高风险）** |
| `/api/v1/admin/engine-flags` | `GET/POST` | 引擎特性开关读写 | **无鉴权裸奔（严重漏洞）** |
| `/api/v1/admin/error-logs` | `GET` | 服务端与客户端错误日志查询 | **无鉴权裸奔（严重漏洞）** |
| `/api/v1/admin/cleanup-sessions` | `POST` | 会话清理 | **无鉴权裸奔（严重漏洞）** |

---

## 5. 本地开发、测试与部署运维

### 5.1 环境变量（`.env`，权限 `600`，严禁入库）
```bash
DASHSCOPE_API_KEY=sk-xxx        # 阿里百炼（视觉 + 解题 + CosyVoice 3.0 唯一密钥）
# 永久禁令：严禁配置或调用任何 volces.com / ARK_API_KEY 接口
```

### 5.2 构建与全量测试命令
```bash
# 前端：类型检查 + 生产构建 + Vitest 全量单测（当前 25 文件 / 182 用例）
npm run build && npm test

# 后端：Python 3.12 完整 CV 环境（当前 99 用例）
source .env && /path/to/cv_venv/bin/python -m unittest discover -s server -p 'test_*.py'

# 后端：系统 Python 3.9 降级兼容测试
python3 -m unittest discover -s server -p 'test_*.py'
```

### 5.3 生产部署拓扑
- 节点：`ubuntu@43.155.250.238`（`/opt/popbook/`）
- 进程：`systemd` 托管 `popbook-api.service`（8787）与 `popbook-web.service`（静态资源代理），前置 `nginx` HTTPS 终止于 `https://bivvia.com`。
- 禁止使用 `pkill` 裸杀，统一使用 `sudo systemctl restart popbook-api popbook-web` 并校验 `systemctl is-active` 及 `/var/log/nginx/error.log`。

---

## 6. 工程质量红线（开发合格标准）
1. **单文件复杂度红线**：核心业务文件不超过 800～1,000 行，禁止上帝组件与上帝脚本继续膨胀。
2. **单一真源（SSOT）**：路由规则、口语规则、数据模型不得在前后端手工复制两份；应通过共享 JSON 规则表或后端权威输出消除漂移。
3. **默认安全与成本护栏**：所有 `/api/v1/admin/*` 与 `GET /api/v1/feedback` 必须强制校验管理员 Token；公网 AI/TTS 接口必须按 IP 限流与日配额熔断；CORS 必须收敛到白名单域名（`https://bivvia.com`）。
4. **首屏性能预算**：首页首屏主 JS 包体（gzip 前）应控制在 `≤ 300 KB`，重型 3D/扫题/运维模块必须按需懒加载。
5. **零静默降级**：语音降级、模型超时兜底必须可观测（响应头 + 日志告警），文档与代码变更同步更新。
6. **视听编排与真实音频时钟红线（2026-11-30 新增）**：所有互动教学动画及未来 AI 实时生成动画必须接入 `AI Teaching Choreographer`（`src/core/teachingChoreographer.ts`）与 `PopbookSandboxBridge v2`，以真实 `HTMLAudioElement.currentTime / duration` 为唯一进度基准，严禁固定延时猜测语音进度，且须通过完整音画录屏与帧差验收（详见 [TEACHING_CHOREOGRAPHER_SPEC.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/TEACHING_CHOREOGRAPHER_SPEC.md)、[ANIMATION_QUALITY_STANDARD.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/ANIMATION_QUALITY_STANDARD.md) 与 [AUDIOVISUAL_TEACHING_AUDIT.md](file:///Users/josen/.gemini/antigravity/scratch/popbook/docs/AUDIOVISUAL_TEACHING_AUDIT.md)）。
