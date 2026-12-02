#!/bin/bash
# Developer-mode gateway: no Rauthy, no login, one built-in test account.
#
#   deploy/multiuser/dev-gateway.sh
#
# Then open http://127.0.0.1:8090 — you are immediately "signed in" as the
# dev user (default 开发测试用户 <dev@localhost>). Everything still runs in
# the same per-user process-isolation architecture, so this is a faithful
# stand-in for real deployments when iterating on the UI or runtime.
#
# Knobs (all optional):
#   JW_GW_PORT           listen port            (default 8090)
#   JW_GW_STATE_DIR      user data root         (default ~/.jw-gateway-dev)
#   JW_GW_DEV_USER_NAME  test user display name (default 开发测试用户)
#   JW_GW_DEV_USER_EMAIL test user email        (default dev@localhost)
#
# WARNING: never use this mode on a network-reachable deployment — anyone
# who can open the gateway IS the test user, with full access to its data.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

PYTHON="${JW_GW_PYTHON:-$REPO_ROOT/.venv/bin/python}"
DIST="${JW_GW_WEBUI_DIST:-$REPO_ROOT/webui/dist}"

if [ ! -x "$PYTHON" ]; then
  echo "error: repo venv python not found at $PYTHON" >&2
  echo "hint: create the venv first (uv sync / python -m venv .venv)" >&2
  exit 1
fi
if [ ! -f "$DIST/server.js" ]; then
  echo "error: webui dist not found at $DIST" >&2
  echo "hint: build it once with: cd webui && npm run build" >&2
  exit 1
fi

export JW_GW_DEV_MODE=1
export JW_GW_HOST="${JW_GW_HOST:-127.0.0.1}"
export JW_GW_PORT="${JW_GW_PORT:-8090}"
export JW_GW_STATE_DIR="${JW_GW_STATE_DIR:-$HOME/.jw-gateway-dev}"
export JW_GW_PUBLIC_ORIGIN="${JW_GW_PUBLIC_ORIGIN:-http://127.0.0.1:$JW_GW_PORT}"
export JW_GW_WEBUI_DIST="$DIST"
export JW_GW_PYTHON="$PYTHON"

echo "dev gateway: http://$JW_GW_HOST:$JW_GW_PORT  (state: $JW_GW_STATE_DIR)"
cd "$REPO_ROOT"
exec "$PYTHON" -m jw.multiuser
