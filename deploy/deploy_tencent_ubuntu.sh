#!/usr/bin/env bash
# One-click incremental deployment script for Popbook -> Tencent Cloud Ubuntu (43.155.250.238)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REMOTE_HOST="${POPBOOK_REMOTE_HOST:-ubuntu@43.155.250.238}"
SSH_KEY="${POPBOOK_SSH_KEY:-$HOME/.ssh/popbook_deploy_ed25519}"
REMOTE_DIR="/opt/popbook"
REMOTE_PIPELINE="${POPBOOK_REMOTE_PIPELINE:-v31}"
SSH_OPTS=(-i "$SSH_KEY" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)

case "$REMOTE_PIPELINE" in
  v1|v31) ;;
  *) echo "Invalid POPBOOK_REMOTE_PIPELINE (expected v1 or v31)" >&2; exit 2 ;;
esac

cd "$ROOT_DIR"

echo "==> 1. Backing up existing remote deployment ..."
ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" 'sudo bash -s' <<'BACKUP_EOF'
set -euo pipefail
backup_dir=/opt/popbook_backups
remote_dir=/opt/popbook
mkdir -p "$backup_dir"
chmod 700 "$backup_dir"
if [ -d "$remote_dir" ]; then
  paths=()
  for name in dist server contracts deploy package.json .env; do
    if [ -e "$remote_dir/$name" ]; then
      paths+=("$name")
    fi
  done
  if [ "${#paths[@]}" -gt 0 ]; then
    archive="$backup_dir/predeploy_$(date +%Y%m%d_%H%M%S).tar.gz"
    tar -C "$remote_dir" -czf "$archive" "${paths[@]}"
    chmod 600 "$archive"
  fi
fi
find "$backup_dir" -maxdepth 1 -type f -name 'predeploy_*.tar.gz' -printf '%T@ %p\n' |
  sort -rn | tail -n +6 | cut -d' ' -f2- |
  while IFS= read -r archive; do rm -f -- "$archive"; done
BACKUP_EOF

echo "==> 2. Syncing application files to $REMOTE_HOST:$REMOTE_DIR ..."
rsync -az --delete \
  --exclude '__pycache__' \
  --exclude '*.pyc' \
  --exclude 'test_*.py' \
  --exclude '.bin' \
  --exclude 'cache' \
  --exclude 'backups' \
  -e "ssh ${SSH_OPTS[*]}" \
  dist server contracts deploy pipeline package.json AGENTS.md \
  "$REMOTE_HOST:$REMOTE_DIR/"

if [ "${POPBOOK_SYNC_BANK:-0}" = "1" ] ||
   ! ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" "test -f $REMOTE_DIR/data/popbook_bank.sqlite"; then
  echo "==> 3. Syncing approved bank files ..."
  ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" "mkdir -p $REMOTE_DIR/data"
  rsync -az -e "ssh ${SSH_OPTS[*]}" \
    data/popbook_bank.sqlite data/textbook_page_index.json \
    "$REMOTE_HOST:$REMOTE_DIR/data/"
fi

echo "==> 4. Merging deployment environment ..."
REMOTE_ENV_PY=$(cat <<'PY'
import json
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

incoming = json.load(sys.stdin)
path = Path("/opt/popbook/.env")
lines = path.read_text(encoding="utf-8").splitlines(keepends=True) if path.exists() else []
key_pattern = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=")
merged = {match.group(1) for line in lines if (match := key_pattern.match(line))}
kept = [line for line in lines if not ((match := key_pattern.match(line)) and match.group(1) in incoming)]
if kept and not kept[-1].endswith("\n"):
    kept[-1] += "\n"
kept.extend(f"{key}={value}\n" for key, value in incoming.items())
merged.update(incoming)
if path.exists():
    shutil.copy2(path, path.with_name(".env.bak"))
    os.chmod(path.with_name(".env.bak"), 0o600)
fd, temporary = tempfile.mkstemp(prefix=".env.", dir=path.parent)
try:
    with os.fdopen(fd, "w", encoding="utf-8") as output:
        output.writelines(kept)
    os.chmod(temporary, 0o600)
    os.replace(temporary, path)
finally:
    if os.path.exists(temporary):
        os.unlink(temporary)
print(sorted(merged))
PY
)
python3 - "$ROOT_DIR/.env" "$REMOTE_PIPELINE" <<'PY' | ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" "python3 -c '$REMOTE_ENV_PY'"
import json
import re
import sys
from pathlib import Path

allowed = {
    "DASHSCOPE_API_KEY", "DASHSCOPE_VLM_MODEL", "GEMINI_API_KEY",
    "OPENAI_API_KEY", "DEEPSEEK_API_KEY", "POPBOOK_SOLVER_API_KEY",
    "POPBOOK_SOLVER_BASE_URL", "POPBOOK_SOLVER_MODEL",
    "BIVVIA_V31_SIGNING_KEY", "BIVVIA_PIPELINE",
    "BIVVIA_DISABLE_GEMINI_FALLBACK", "BIVVIA_DIRECTOR_MODEL", "BIVVIA_MATH_MODEL_A",
    "BIVVIA_PATH_B_PROVIDER", "BIVVIA_PATH_B_MODEL", "BIVVIA_PRACTICE_MODEL",
    "BIVVIA_REPAIR_MODEL", "BIVVIA_TTS_VOICE",
    "DASHSCOPE_VLM_MODEL",
}
values = {}
path = Path(sys.argv[1])
if path.exists():
    for line in path.read_text(encoding="utf-8").splitlines():
        match = re.match(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$", line)
        if match and match.group(1) in allowed:
            value = match.group(2).strip()
            if value and value not in ('""', "''"):
                values[match.group(1)] = value
values["BIVVIA_PIPELINE"] = sys.argv[2]
if sys.argv[2] == "v31":
    values["BIVVIA_DISABLE_GEMINI_FALLBACK"] = "1"
    values["BIVVIA_DIRECTOR_MODEL"] = "qwen4-35b-a3b"
    values["BIVVIA_MATH_MODEL_A"] = "qwen4-35b-a3b"
    values["BIVVIA_PATH_B_PROVIDER"] = "dashscope"
    values["BIVVIA_PATH_B_MODEL"] = "qwen-flash"
    values["BIVVIA_REPAIR_MODEL"] = "qwen4-max"
    values["BIVVIA_PRACTICE_MODEL"] = "qwen4-35b-a3b"
    values["DASHSCOPE_VLM_MODEL"] = "qwen4-35b-a3b"
    values["BIVVIA_TTS_VOICE"] = "longanhuan"
json.dump(values, sys.stdout)
PY

echo "==> 5. Configuring systemd services (popbook-api & popbook-web) and Nginx ..."
ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" "bash -s -- $REMOTE_PIPELINE" <<'REMOTE_EOF'
set -euo pipefail
REMOTE_PIPELINE="$1"

mkdir -p /opt/popbook/logs

API_PYTHON="/usr/bin/python3"
API_PATH="/home/ubuntu/.local/bin:/usr/local/bin:/usr/bin:/bin"
if [ -x /opt/popbook/.venv/bin/python3 ]; then
  API_PYTHON="/opt/popbook/.venv/bin/python3"
  API_PATH="/opt/popbook/.venv/bin:${API_PATH}"
  if ! "/opt/popbook/.venv/bin/python3" -c "import aiohttp, pydantic, jsonschema, sympy" >/dev/null 2>&1; then
    "/opt/popbook/.venv/bin/pip" install -q aiohttp==3.12.15 pydantic==2.10.6 jsonschema==4.23.0 sympy==1.13.3
  fi
fi
echo "==> Using Python runtime for popbook-api: ${API_PYTHON}"

sudo tee /etc/systemd/system/popbook-api.service >/dev/null <<UNIT
[Unit]
Description=Popbook Python Cloud Math & TTS Gateway (:8090)
After=network.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/opt/popbook
Environment=PYTHONUNBUFFERED=1
Environment=PATH=${API_PATH}
Environment=POPBOOK_API_HOST=127.0.0.1
Environment=POPBOOK_API_PORT=8090
ExecStart=${API_PYTHON} -m server.api
Restart=always
RestartSec=3
StandardOutput=append:/opt/popbook/logs/api.log
StandardError=append:/opt/popbook/logs/api.log

[Install]
WantedBy=multi-user.target
UNIT

sudo tee /etc/systemd/system/popbook-web.service >/dev/null <<'UNIT'
[Unit]
Description=Popbook Unified Production Web & Proxy Server (:4173)
After=network.target popbook-api.service

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/opt/popbook
Environment=NODE_ENV=production
Environment=HOST=0.0.0.0
Environment=PORT=4173
Environment=POPBOOK_API_UPSTREAM_HOST=127.0.0.1
Environment=POPBOOK_API_PORT=8090
ExecStart=/usr/bin/node /opt/popbook/deploy/prod_server.mjs
Restart=always
RestartSec=3
StandardOutput=append:/opt/popbook/logs/web.log
StandardError=append:/opt/popbook/logs/web.log

[Install]
WantedBy=multi-user.target
UNIT

# Preserve HTTPS/SNI Nginx config if SSL cert is already installed; otherwise write plain HTTP :80 config
if [ ! -f /etc/nginx/ssl/bivvia.com_bundle.crt ]; then
sudo tee /etc/nginx/sites-available/popbook >/dev/null <<'NGINX'
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    client_max_body_size 16m;

    gzip on;
    gzip_vary on;
    gzip_min_length 512;
    gzip_comp_level 6;
    gzip_types
        text/plain
        text/css
        application/json
        application/javascript
        application/octet-stream
        image/svg+xml
        model/gltf-binary;

    location / {
        proxy_pass http://127.0.0.1:4173;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 180s;
        proxy_send_timeout 180s;
    }
}
NGINX
fi

sudo rm -f /etc/nginx/sites-enabled/default
sudo ln -sf /etc/nginx/sites-available/popbook /etc/nginx/sites-enabled/popbook
if [ -f /etc/nginx/sites-available/popbook ]; then
  sudo sed -i 's/proxy_read_timeout 120s;/proxy_read_timeout 180s;/g; s/proxy_send_timeout 120s;/proxy_send_timeout 180s;/g' /etc/nginx/sites-available/popbook
fi
sudo nginx -t

sudo systemctl daemon-reload
sudo systemctl enable --now popbook-api popbook-web nginx
sudo systemctl restart popbook-api popbook-web
sudo systemctl reload nginx

# Ensure UFW allows 80/4173 only if UFW is active (never disturb 22 or 443)
if command -v ufw >/dev/null 2>&1 && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow 80/tcp >/dev/null || true
  sudo ufw allow 4173/tcp >/dev/null || true
fi

ready=0
for attempt in {1..15}; do
  if curl -sf http://127.0.0.1:4173/api/v1/health >/dev/null; then
    ready=1
    break
  fi
  sleep 1
done
if [ "$ready" -ne 1 ]; then
  echo "Local API health check did not become ready within 15 seconds" >&2
  exit 1
fi
echo "=== SYSTEMD STATUS ==="
systemctl is-active popbook-api popbook-web nginx
echo "=== LOCAL HEALTH CHECK ==="
curl -sf http://127.0.0.1:4173/api/v1/health && echo ""
curl -sfI http://127.0.0.1:4173/ | head -n 6
if [ "$REMOTE_PIPELINE" = "v31" ]; then
  echo "=== STAGE-0 VERIFICATION ==="
  curl -sf -X POST http://127.0.0.1:4173/api/v1/v31/lesson/stage0 \
    -H "Content-Type: application/json" \
    -d '{"stem":"三年级有男生18人，女生14人，平均分成4组，每组有多少人？","provider":"dashscope"}' |
    python3 -c 'import json, sys; response = json.load(sys.stdin); assert response.get("status") == "stage0_ready" and response.get("solutionStatus") == "verified", "Stage-0 verification failed"; print("Stage-0 verified")'
fi
REMOTE_EOF

echo "==> Deployment complete!"
