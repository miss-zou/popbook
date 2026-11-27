#!/usr/bin/env bash
# ==============================================================================
# Popbook 全域小学数学 3D 讲题系统 — 一键生产构建与启动脚本
#
# 功能：
#   1. 检查运行环境依赖（Node.js / npm / Python3 / 可选 edge-tts 神经语音）
#   2. 执行前端 TypeScript 类型检查与 Vite 生产打包（`npm run build`，支持 `--no-build` 跳过）
#   3. 启动后端云端识题与确定性数学核验网关（`server/api.py`）
#   4. 启动前端静态生产资源与同源反向代理服务（`deploy/prod_server.mjs`）
#   5. 自动探测并打印本机地址与局域网手机/iPad 扫码试用 IP 地址，说明生产密钥注入方式
# ==============================================================================

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

SKIP_BUILD=0
CHECK_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --no-build|--skip-build)
      SKIP_BUILD=1
      ;;
    --check-only)
      CHECK_ONLY=1
      ;;
    -h|--help)
      echo "用法: ./start_prod.sh [--no-build] [--check-only]"
      echo "  --no-build    若 dist/ 已存在则跳过 npm run build（常用于 Docker 镜像启动）"
      echo "  --check-only  仅检查环境依赖与构建产物后退出"
      exit 0
      ;;
  esac
done

# 自动从项目根目录 .env 加载未在当前 Shell 显式设置的密钥与模型配置（忽略注释与空行，绝不回显明文）
if [[ -f "$ROOT_DIR/.env" ]]; then
  while IFS= read -r raw_line || [[ -n "$raw_line" ]]; do
    line="${raw_line#"${raw_line%%[![:space:]]*}"}"
    line="${line%"${line##*[![:space:]]}"}"
    [[ -z "$line" || "${line:0:1}" == "#" ]] && continue
    if [[ "$line" == export[[:space:]]* ]]; then
      line="${line#export}"
      line="${line#"${line%%[![:space:]]*}"}"
    fi
    if [[ "$line" == *=* ]]; then
      env_key="${line%%=*}"
      env_val="${line#*=}"
      env_key="${env_key%"${env_key##*[![:space:]]}"}"
      env_val="${env_val#"${env_val%%[![:space:]]*}"}"
      env_val="${env_val%"${env_val##*[![:space:]]}"}"
      if [[ "${#env_val}" -ge 2 ]]; then
        if [[ ( "${env_val:0:1}" == '"' && "${env_val: -1}" == '"' ) || ( "${env_val:0:1}" == "'" && "${env_val: -1}" == "'" ) ]]; then
          env_val="${env_val:1:${#env_val}-2}"
        fi
      fi
      if [[ "$env_key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] && [[ -z "${!env_key:-}" ]]; then
        export "$env_key=$env_val"
      fi
    fi
  done < "$ROOT_DIR/.env"
fi

export PORT="${PORT:-4173}"
export HOST="${HOST:-0.0.0.0}"
export POPBOOK_API_HOST="${POPBOOK_API_HOST:-127.0.0.1}"
export POPBOOK_API_PORT="${POPBOOK_API_PORT:-8090}"

echo "========================================================================"
echo "  🚀 Popbook 全域小学数学 3D 讲题系统 · 生产环境自检与启动器"
echo "========================================================================"

# 1. 环境依赖检查
if ! command -v node >/dev/null 2>&1; then
  echo "❌ [错误] 未检测到 node，请先安装 Node.js >= 18 LTS。"
  exit 1
fi

if ! command -v python3 >/dev/null 2>&1; then
  echo "❌ [错误] 未检测到 python3，请先安装 Python >= 3.9。"
  exit 1
fi

NODE_VER="$(node -v)"
PY_VER="$(python3 --version 2>&1)"
echo "✅ 运行时就绪: Node.js ${NODE_VER} | ${PY_VER}"

if python3 -c "import edge_tts" >/dev/null 2>&1; then
  echo "✅ 神经网络语音 (edge_tts): 已安装（支持晓晓/云希自然老师语音合成与缓存）"
else
  echo "ℹ️  神经网络语音 (edge_tts): 未安装（已自动启用命中缓存 + 浏览器离线语音无缝兜底；如需开启可执行: pip3 install edge-tts）"
fi

# 2. VLM 生产环境变量注入检测（绝不回显明文密钥）
if [[ -n "${DASHSCOPE_API_KEY:-}" ]]; then
  BAILIAN_STATUS="✅ 已注入（阿里云百炼 Qwen-VL 主路视觉抽取已激活）"
else
  BAILIAN_STATUS="⚪ 未设置（自动启用题库指纹 + 中文算式解析 + 离线同构确定性求解兜底）"
fi

if [[ -n "${ARK_API_KEY:-}" ]]; then
  ARK_STATUS="✅ 已注入（火山方舟 Doubao-Vision 备路容灾抽取已激活）"
else
  ARK_STATUS="⚪ 未设置（如需双云容灾可注入 ARK_API_KEY）"
fi

echo "🔑 VLM 密钥状态:"
echo "   - DASHSCOPE_API_KEY : ${BAILIAN_STATUS}"
echo "   - ARK_API_KEY       : ${ARK_STATUS}"

# 3. 前端生产构建
if [[ "$SKIP_BUILD" -eq 1 && -f "$ROOT_DIR/dist/index.html" ]]; then
  echo "⏭️  检测到 --no-build 且 dist/index.html 已存在，跳过重新打包。"
else
  if ! command -v npm >/dev/null 2>&1; then
    echo "❌ [错误] 需要执行前端构建但未找到 npm。"
    exit 1
  fi
  if [[ ! -d "$ROOT_DIR/node_modules" ]]; then
    echo "📦 正在安装前端依赖 (npm ci)..."
    npm ci
  fi
  echo "🔨 正在执行生产构建 (npm run build)..."
  npm run build
fi

if [[ ! -f "$ROOT_DIR/dist/index.html" ]]; then
  echo "❌ [错误] 构建产物 dist/index.html 不存在，启动中止。"
  exit 1
fi

mkdir -p "$ROOT_DIR/.tts_cache"

if [[ "$CHECK_ONLY" -eq 1 ]]; then
  echo "✅ [--check-only] 环境依赖与 dist/ 生产构建产物校验全部通过！"
  exit 0
fi

# 4. 自动探测局域网手机试用 IPv4 地址
detect_lan_ip() {
  local ip=""
  if command -v ipconfig >/dev/null 2>&1; then
    ip="$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)"
  fi
  if [[ -z "$ip" ]] && command -v hostname >/dev/null 2>&1; then
    ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  fi
  if [[ -z "$ip" ]]; then
    ip="$(python3 -c '
import socket
try:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    s.connect(("8.8.8.8", 80))
    print(s.getsockname()[0])
    s.close()
except Exception:
    print("127.0.0.1")
' 2>/dev/null || echo "127.0.0.1")"
  fi
  echo "${ip:-127.0.0.1}"
}

LAN_IP="$(detect_lan_ip)"

API_PID=""
WEB_PID=""

cleanup() {
  trap - EXIT INT TERM
  echo ""
  echo "🛑 正在优雅停止 Popbook 生产服务..."
  if [[ -n "$WEB_PID" ]] && kill -0 "$WEB_PID" 2>/dev/null; then
    kill "$WEB_PID" 2>/dev/null || true
  fi
  if [[ -n "$API_PID" ]] && kill -0 "$API_PID" 2>/dev/null; then
    kill "$API_PID" 2>/dev/null || true
  fi
  wait 2>/dev/null || true
  echo "✅ Popbook 服务已安全退出。"
  exit 0
}
trap cleanup EXIT INT TERM

# 5. 启动云端识题与确定性核验网关
echo "🧠 正在启动后端云端网关并预热课本切片指纹索引 (http://${POPBOOK_API_HOST}:${POPBOOK_API_PORT})..."
PYTHONPATH="$ROOT_DIR${PYTHONPATH:+:$PYTHONPATH}" python3 "$ROOT_DIR/server/api.py" &
API_PID=$!

# 等待网关健康检查就绪（首次预热多裁剪窗口 dHash 指纹约需 5~20 秒，最多等待 45 秒）
GATEWAY_READY=0
for _ in $(seq 1 90); do
  if ! kill -0 "$API_PID" 2>/dev/null; then
    break
  fi
  if python3 -c "import urllib.request; opener = urllib.request.build_opener(urllib.request.ProxyHandler({})); opener.open('http://127.0.0.1:${POPBOOK_API_PORT}/api/v1/health', timeout=1)" >/dev/null 2>&1; then
    GATEWAY_READY=1
    break
  fi
  sleep 0.5
done

if [[ "$GATEWAY_READY" -ne 1 ]]; then
  echo "❌ [错误] 云端网关启动超时，请检查端口 ${POPBOOK_API_PORT} 是否被占用。"
  exit 1
fi

# 6. 启动前端静态服务与反向代理网关
echo "🌐 正在启动前端静态生产服务 (http://${HOST}:${PORT})..."
node "$ROOT_DIR/deploy/prod_server.mjs" &
WEB_PID=$!
sleep 0.3

if ! kill -0 "$WEB_PID" 2>/dev/null; then
  echo "❌ [错误] 前端生产服务启动失败，请检查端口 ${PORT} 是否被占用。"
  exit 1
fi

echo ""
echo "========================================================================"
echo "  🎉 Popbook 全域小学数学 3D 讲题系统已成功上线！"
echo "------------------------------------------------------------------------"
echo "  💻 本机浏览器访问地址 : http://127.0.0.1:${PORT}"
echo "  📱 局域网手机/平板试用 : http://${LAN_IP}:${PORT}  （同一 Wi-Fi 下直接打开或生成二维码扫码体验）"
echo "  🩺 云端网关健康监控   : http://127.0.0.1:${PORT}/api/v1/health"
echo "------------------------------------------------------------------------"
echo "  💡 生产环境实拍多模态识题 API Key 注入方式："
echo "     DASHSCOPE_API_KEY=\"sk-xxx\" ARK_API_KEY=\"xxx\" ./start_prod.sh"
echo "     （密钥仅驻留服务端内存，严禁写入前端代码或提交至 Git 仓库）"
echo "========================================================================"
echo "按 Ctrl+C 可随时安全停止全部服务..."

# 保持前台守护并在任一子进程意外退出时联动退出
while kill -0 "$API_PID" 2>/dev/null && kill -0 "$WEB_PID" 2>/dev/null; do
  sleep 2
done

exit 1
