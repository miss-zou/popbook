# Popbook 全域小学数学 3D 讲题系统 · 生产构建与部署指南

本文档提供 **Popbook（小学 1～6 年级全科 13 引擎 3D 动画讲题系统）** 在本地家庭局域网扫码试用、Linux 云服务器裸机部署以及 Docker 容器化一键上线的标准操作手册。

---

## 1. 生产运行拓扑架构

生产环境下，系统通过单端口同源入口对外提供 WebGL 3D 课堂、拍题多模态解析与神经网络语音合成，手机/平板无需配置复杂跨域即可开箱即用：

```mermaid
flowchart LR
  Client["📱 手机 / iPad / 桌面浏览器\nhttp://<Server_IP>:4173"]
  ProdWeb["🌐 Node 生产网关\ndeploy/prod_server.mjs (:4173)"]
  StaticDist["📦 前端静态构建产物\ndist/ (React 19 + Three.js 13引擎)"]
  ApiGateway["🧠 Python 确定性数学与识题网关\nserver/api.py (127.0.0.1:8090)"]
  VLM["☁️ 双路 VLM 纯条件抽取\n百炼 Qwen-VL / 方舟 Doubao-Vision"]
  TTS["🔊 神经语音合成与磁盘缓存\nedge-tts + .tts_cache/"]

  Client -->|"GET / & /assets/*"| ProdWeb
  Client -->|"POST /api/v1/* & GET /api/tts"| ProdWeb
  ProdWeb --> StaticDist
  ProdWeb -->|"同源反向代理"| ApiGateway
  ApiGateway -->|"仅传裁剪图提取结构化条件"| VLM
  ApiGateway --> TTS
```

> [!IMPORTANT]
> **确定性求解安全红线**：云端多模态大模型（VLM）仅负责提取结构化题干参数与置信度，**严禁直接输出数学答案**；全部 1～6 年级数学计算、几何落点、相对面、排水体积与分步 3D 运镜脚本 100% 由服务端与前端同构确定性求解器算出。

---

## 2. 方式一：本机 / 局域网手机扫码一键生产启动

适合教研演示、家庭局域网 iPad/手机真机试用或单台 Linux 主机快速启动。

### 2.1 环境要求
- **Node.js**：`>= 18.0`（推荐 Node 20+ LTS）
- **Python**：`>= 3.9`（后端网关基于 Python 标准库零第三方强依赖即可运行；可选安装 `pip3 install edge-tts` 开启晓晓/云希神经网络自然语音）

### 2.2 一键构建并启动

在项目根目录执行 [start_prod.sh](file:///Users/josen/.gemini/antigravity/scratch/popbook/start_prod.sh)：

```bash
# 1. 零密钥模式一键打包启动（内置北师大版 22 门标准课 + 指纹秒回 + 中文题干直解 + 离线同构容灾）
./start_prod.sh

# 2. 生产实拍全开模式（注入阿里云百炼与火山方舟视觉抽取密钥）
DASHSCOPE_API_KEY="sk-your-bailian-key" \
ARK_API_KEY="your-volcengine-ark-key" \
./start_prod.sh
```

启动成功后，终端会自动打印如下访问信息：
- **本机访问地址**：`http://127.0.0.1:4173`
- **局域网手机/平板扫码地址**：`http://<本机局域网IP>:4173`（将手机连接同一 Wi-Fi，用浏览器或系统相机打开该地址即可直接试用 13 套 3D 引擎）
- **网关健康检查**：`http://127.0.0.1:4173/api/v1/health`

---

## 3. 方式二：云服务器 Docker 一键镜像构建上线（推荐）

项目根目录已配备多阶段生产 [Dockerfile](file:///Users/josen/.gemini/antigravity/scratch/popbook/Dockerfile)，自动完成 TypeScript 编译、Three.js 拆包构建与 `edge-tts` 神经语音运行环境封装。

### 3.1 构建生产镜像

```bash
docker build -t popbook-3d-tutor:1.0.0 -t popbook-3d-tutor:latest .
```

### 3.2 启动生产容器

准备环境变量文件 `.env.prod`（**切勿提交到 Git**）：

```ini
# 阿里云百炼 Qwen-VL 主路多模态抽取密钥
DASHSCOPE_API_KEY=sk-xxxxxxxxxxxxxxxxxxxxxxxx
# 可选指定百炼视觉模型（默认 qwen-vl-max-latest）
DASHSCOPE_VLM_MODEL=qwen-vl-max-latest

# 火山引擎方舟 Doubao-Vision 备路容灾密钥
ARK_API_KEY=xxxxxxxxxxxxxxxxxxxxxxxx
# 可选指定方舟视觉模型（默认 doubao-1-5-vision-pro-32k）
ARK_VLM_MODEL=doubao-1-5-vision-pro-32k

# 对外服务端口
PORT=4173
```

一键运行容器并挂载语音缓存卷：

```bash
docker run -d \
  --name popbook-prod \
  -p 4173:4173 \
  --env-file .env.prod \
  -v popbook_tts_cache:/app/.tts_cache \
  --restart unless-stopped \
  popbook-3d-tutor:latest
```

### 3.3 容器运维与健康核验

```bash
# 查看启动日志与密钥挂载状态（密钥本身已脱敏为布尔值）
docker logs -f popbook-prod

# 验证网关健康度、题库数量、VLM 密钥布尔状态与 TTS 缓存命中率
curl -s http://127.0.0.1:4173/api/v1/health | python3 -m json.tool
curl -s http://127.0.0.1:4173/api/v1/stats | python3 -m json.tool
```

---

## 4. 生产环境变量说明表

| 环境变量名 | 必填 | 默认值 | 用途说明 |
|---|---|---|---|
| `DASHSCOPE_API_KEY` | 生产推荐 | 空（自动降级离线解析） | 阿里云百炼 API Key，用于真实作业拍照首路视觉条件抽取 |
| `ARK_API_KEY` | 可选容灾 | 空 | 火山方舟 API Key，当主路超时或异常时自动无缝切换备路抽取 |
| `DASHSCOPE_VLM_MODEL` | 可选 | `qwen-vl-max-latest` | 百炼多模态模型名称 |
| `ARK_VLM_MODEL` | 可选 | `doubao-1-5-vision-pro-32k` | 火山方舟多模态模型名称 |
| `PORT` | 可选 | `4173` | 前端生产服务与同源 API 反向代理对外监听端口 |
| `POPBOOK_API_PORT` | 可选 | `8090` | 后端 Python 网关内部监听端口 |

---

## 5. 公网域名与 HTTPS 相机权限配置建议（Nginx 反向代理）

> [!TIP]
> 在 iOS Safari / 微信内置浏览器 / Android Chrome 中，**调用手机摄像头实时拍题（`navigator.mediaDevices.getUserMedia`）在非 `localhost` 环境下要求启用 HTTPS**（若为 HTTP 局域网 IP，系统仍支持「拍照上传相册图片」方式完整识题）。公网部署建议前置 Nginx + SSL 证书：

```nginx
server {
    listen 443 ssl http2;
    server_name math3d.example.com;

    ssl_certificate     /etc/nginx/ssl/fullchain.pem;
    ssl_certificate_key /etc/nginx/ssl/privkey.pem;

    client_max_body_size 12m;

    location / {
        proxy_pass http://127.0.0.1:4173;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 30s;
    }
}
```

---

## 6. 上线前全量自动化验收清单

每次发版上线前，可执行以下三条命令完成 **全仓单测 + 120 题全科盲测 + 生产构建冒烟验证**：

```bash
# 1. 生成小学 1～6 年级 120 道全科盲测报告（要求 100% 零拒答 & 100% 算对 & 100% 零违禁符号）
npx vite-node benchmarks/run_all_elementary_eval.ts

# 2. 运行 Vitest 全仓回归单测（含 13 引擎求解器、口播清洗、60题首轮盲测与 120题全科盲测）
npx vitest run

# 3. 验证一键生产脚本依赖检查与静态打包完整性
./start_prod.sh --check-only
```
