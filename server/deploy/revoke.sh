#!/usr/bin/env bash
# Revoke app access immediately (ends all sessions, blocks new links):
#   sudo /opt/apex-bridge/server/deploy/revoke.sh someone@apexlocallabs.com
set -euo pipefail
cd /opt/apex-bridge/server
exec runuser -u apexbridge -- env $(grep -E '^[A-Z_]+=' /opt/apex-bridge/.env | xargs) node --disable-warning=ExperimentalWarning src/cli.mjs revoke "$@"
