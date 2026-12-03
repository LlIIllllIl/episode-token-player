#!/usr/bin/env bash
# 调用站内同步接口，拉取所有已启用的动态订阅源。
# 由 systemd timer 每小时触发，也可手动执行：
#   bash scripts/sync-idol-feed.sh
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/episode-token-player}"
ENV_FILE="${ENV_FILE:-$APP_DIR/.runtime.env}"

if [[ -f "$ENV_FILE" ]]; then
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
fi

: "${PLAYER_TOKEN:?PLAYER_TOKEN 未配置，无法调用同步接口}"

LISTEN_HOST="${HOST:-127.0.0.1}"
case "$LISTEN_HOST" in
  0.0.0.0|::|\[::\]|"") LISTEN_HOST="127.0.0.1" ;;
esac
PORT="${PORT:-3000}"

# 服务端会 decodeURIComponent(Bearer Token)，这里按客户端同样的规则编码。
urlencode() {
  local LC_ALL=C
  local input="$1" output="" char hex index
  for ((index = 0; index < ${#input}; index += 1)); do
    char="${input:index:1}"
    case "$char" in
      [a-zA-Z0-9.~_-]) output+="$char" ;;
      *)
        printf -v hex '%%%02X' "'$char"
        output+="$hex"
        ;;
    esac
  done
  printf '%s' "$output"
}

TOKEN_ENCODED="$(urlencode "$PLAYER_TOKEN")"
SYNC_URL="http://${LISTEN_HOST}:${PORT}/api/idol-feed/sync"

echo "==> $(date -Is) 同步动态订阅源：$SYNC_URL"
curl --fail-with-body --silent --show-error --max-time 300 \
  -X POST "$SYNC_URL" \
  -H "Authorization: Bearer ${TOKEN_ENCODED}" \
  -H "Content-Type: application/json" \
  -d '{}'
echo
echo "==> $(date -Is) 同步完成"
