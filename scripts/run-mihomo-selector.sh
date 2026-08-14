#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NODE_BINARY="${NODE_BINARY:-node}"
SELECTOR_SCRIPT="${MIHOMO_SELECTOR_SCRIPT:-$SCRIPT_DIR/select-mihomo-node.js}"
LOCK_FILE="${MIHOMO_SELECTOR_LOCK_FILE:-/run/lock/episode-mihomo-selector.lock}"
WAIT_SECONDS="${MIHOMO_SELECTOR_LOCK_WAIT_SECONDS:-45}"
FLOCK_BINARY="${FLOCK_BINARY:-flock}"

if [[ "${MIHOMO_SELECTOR_LOCK_HELD:-0}" == "1" ]]; then
  :
elif command -v "$FLOCK_BINARY" >/dev/null 2>&1; then
  mkdir -p "$(dirname "$LOCK_FILE")"
  exec 9>"$LOCK_FILE"
  if ! "$FLOCK_BINARY" -w "$WAIT_SECONDS" 9; then
    echo "mihomo selector: 等待其他选点任务超时" >&2
    exit 75
  fi
else
  echo "mihomo selector: 当前系统没有 flock，跳过跨进程选点锁" >&2
fi

exec "$NODE_BINARY" "$SELECTOR_SCRIPT" "$@"
