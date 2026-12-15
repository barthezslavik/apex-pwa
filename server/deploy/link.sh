#!/usr/bin/env bash
# One-time sign-in link for the app:  sudo /opt/apex-bridge/server/deploy/link.sh justin@apexlocallabs.com [hours]
set -euo pipefail
cd /opt/apex-bridge/server
exec runuser -u apexbridge -- env $(grep -E '^[A-Z_]+=' /opt/apex-bridge/.env | xargs) node --disable-warning=ExperimentalWarning src/cli.mjs link "$@"
