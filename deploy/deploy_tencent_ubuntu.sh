#!/usr/bin/env bash
# One-click incremental deployment script for Popbook -> Tencent Cloud Ubuntu (43.155.250.238)
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REMOTE_HOST="${POPBOOK_REMOTE_HOST:-ubuntu@43.155.250.238}"
SSH_KEY="${POPBOOK_SSH_KEY:-$HOME/.ssh/popbook_deploy_ed25519}"
REMOTE_DIR="/opt/popbook"
SSH_OPTS=(-i "$SSH_KEY" -o BatchMode=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10)

cd "$ROOT_DIR"

echo "==> 1. Syncing dist/, server/, deploy/, data/, package.json to $REMOTE_HOST:$REMOTE_DIR ..."
rsync -az --delete \
  --exclude '__pycache__' \
  --exclude '*.pyc' \
  --exclude 'test_*.py' \
  -e "ssh ${SSH_OPTS[*]}" \
  dist server deploy data package.json \
  "$REMOTE_HOST:$REMOTE_DIR/"

if [ -f "$ROOT_DIR/.env" ]; then
  echo "==> 2. Syncing .env (chmod 600) ..."
  scp "${SSH_OPTS[@]}" "$ROOT_DIR/.env" "$REMOTE_HOST:$REMOTE_DIR/.env" >/dev/null
  ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" "chmod 600 $REMOTE_DIR/.env"
fi

echo "==> 3. Configuring systemd services (popbook-api & popbook-web) and Nginx (:80 gzip proxy) ..."
ssh "${SSH_OPTS[@]}" "$REMOTE_HOST" 'bash -s' <<'REMOTE_EOF'
set -euo pipefail

API_PYTHON="/usr/bin/python3"
API_PATH="/home/ubuntu/.local/bin:/usr/local/bin:/usr/bin:/bin"
if [ -x /opt/popbook/.venv/bin/python3 ]; then
  API_PYTHON="/opt/popbook/.venv/bin/python3"
  API_PATH="/opt/popbook/.venv/bin:${API_PATH}"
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
        proxy_read_timeout 120s;
        proxy_send_timeout 120s;
    }
}
NGINX
fi

sudo rm -f /etc/nginx/sites-enabled/default
sudo ln -sf /etc/nginx/sites-available/popbook /etc/nginx/sites-enabled/popbook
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

sleep 2
echo "=== SYSTEMD STATUS ==="
systemctl is-active popbook-api popbook-web nginx
echo "=== LOCAL HEALTH CHECK ==="
curl -sf http://127.0.0.1/api/v1/health && echo ""
curl -sfI http://127.0.0.1/ | head -n 6
REMOTE_EOF

echo "==> Deployment complete!"
