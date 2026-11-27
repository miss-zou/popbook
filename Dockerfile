# ==============================================================================
# Popbook 全域小学数学 3D 讲题系统 — 生产级多阶段构建 Dockerfile
#
# 构建镜像:
#   docker build -t popbook-3d-tutor:latest .
#
# 启动容器（注入百炼/方舟多模态识题密钥并持久化 TTS 语音缓存）:
#   docker run -d --name popbook \
#     -p 4173:4173 \
#     -e DASHSCOPE_API_KEY="your_bailian_key" \
#     -e ARK_API_KEY="your_volc_ark_key" \
#     -v popbook_tts_cache:/app/.tts_cache \
#     --restart unless-stopped \
#     popbook-3d-tutor:latest
# ==============================================================================

# ------------------------------------------------------------------------------
# Stage 1: 前端 TypeScript 编译与 Three.js / R3F 生产分包构建
# ------------------------------------------------------------------------------
FROM node:20-bookworm-slim AS frontend-builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json vite.config.ts ./
COPY public ./public
COPY src ./src

RUN npm run build

# ------------------------------------------------------------------------------
# Stage 2: 轻量生产运行时（Node 静态反代网关 + Python3 确定性数学/VLM/TTS 网关）
# ------------------------------------------------------------------------------
FROM node:20-bookworm-slim AS production-runtime

ENV DEBIAN_FRONTEND=noninteractive \
    NODE_ENV=production \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=4173 \
    POPBOOK_API_HOST=127.0.0.1 \
    POPBOOK_API_PORT=8090

RUN apt-get update && \
    apt-get install -y --no-install-recommends \
      bash \
      ca-certificates \
      curl \
      python3 \
      python3-pip && \
    pip3 install --no-cache-dir --break-system-packages edge-tts && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

# 复制前端生产构建产物与运行时必需模块（不含 node_modules 与开发态源码）
COPY --from=frontend-builder /app/dist ./dist
COPY package.json ./package.json
COPY public ./public
COPY data ./data
COPY pipeline ./pipeline
COPY server ./server
COPY deploy ./deploy
COPY start_prod.sh ./start_prod.sh

RUN mkdir -p /app/.tts_cache && chmod +x /app/start_prod.sh /app/deploy/prod_server.mjs

EXPOSE 4173

HEALTHCHECK --interval=30s --timeout=5s --start-period=35s --retries=3 \
  CMD curl -fsS http://127.0.0.1:4173/api/v1/health || exit 1

CMD ["./start_prod.sh", "--no-build"]
