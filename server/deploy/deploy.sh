#!/usr/bin/env bash
# Deploys server/ to the VPS: ./deploy/deploy.sh slavik@2.29.210.164
set -euo pipefail
HOST=${1:-slavik@2.29.210.164}
cd "$(dirname "$0")/../.."
tar czf - data.js server/package.json server/package-lock.json server/src server/deploy | ssh "$HOST" 'rm -rf ~/apex-bridge-upload && mkdir ~/apex-bridge-upload && tar xzf - -C ~/apex-bridge-upload'
ssh -t "$HOST" 'sudo bash -s' <<'EOF'
set -e
id apexbridge >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin apexbridge
mkdir -p /opt/apex-bridge/data
cp -r /home/*/apex-bridge-upload/* /opt/apex-bridge/
cd /opt/apex-bridge/server && npm ci --omit=dev --silent
chown -R apexbridge:apexbridge /opt/apex-bridge/data
cp deploy/apex-bridge.service /etc/systemd/system/apex-bridge.service
systemctl daemon-reload && systemctl enable --now apex-bridge && systemctl restart apex-bridge
EOF
