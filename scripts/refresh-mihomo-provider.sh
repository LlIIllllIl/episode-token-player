#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SUBSCRIPTION_URL="${MIHOMO_SUBSCRIPTION_URL:-}"
PROVIDER_FILE="${MIHOMO_PROVIDER_FILE:-/etc/mihomo/providers/igg.yaml}"
CONFIG_FILE="${MIHOMO_CONFIG_FILE:-/etc/mihomo/episode-config.yaml}"
MIHOMO_HOME="${MIHOMO_HOME:-$(dirname "$CONFIG_FILE")}"
MIHOMO_BINARY="${MIHOMO_BINARY:-mihomo}"
MIHOMO_API="${MIHOMO_API:-http://127.0.0.1:9090}"
MIHOMO_SERVICE_NAME="${MIHOMO_SERVICE_NAME:-episode-mihomo.service}"
SELECTOR_COMMAND="${MIHOMO_SELECTOR_COMMAND:-$SCRIPT_DIR/run-mihomo-selector.sh}"
LOCK_FILE="${MIHOMO_REFRESH_LOCK_FILE:-/run/lock/episode-mihomo-provider-refresh.lock}"
SELECTOR_LOCK_FILE="${MIHOMO_SELECTOR_LOCK_FILE:-/run/lock/episode-mihomo-selector.lock}"
SELECTOR_LOCK_WAIT_SECONDS="${MIHOMO_SELECTOR_LOCK_WAIT_SECONDS:-60}"
CHECK_FILE="${MIHOMO_REFRESH_CHECK_FILE:-/etc/mihomo/provider-last-check}"
SELECTION_FILE="${MIHOMO_SELECTION_FILE:-/etc/mihomo/episode-selection.json}"
WAIT_SECONDS="${MIHOMO_REFRESH_WAIT_SECONDS:-0}"
API_WAIT_SECONDS="${MIHOMO_API_WAIT_SECONDS:-30}"
PROVIDER_OWNER="${MIHOMO_PROVIDER_OWNER-root:root}"
CURL_BINARY="${CURL_BINARY:-curl}"
SYSTEMCTL_BINARY="${SYSTEMCTL_BINARY:-systemctl}"
FLOCK_BINARY="${FLOCK_BINARY:-flock}"

if [[ -z "$SUBSCRIPTION_URL" ]]; then
  echo "mihomo provider maintenance: 缺少 MIHOMO_SUBSCRIPTION_URL" >&2
  exit 64
fi

if ! command -v "$FLOCK_BINARY" >/dev/null 2>&1; then
  echo "mihomo provider maintenance: 找不到 flock，无法保证跨进程安全" >&2
  exit 69
fi

mkdir -p \
  "$(dirname "$PROVIDER_FILE")" \
  "$(dirname "$LOCK_FILE")" \
  "$(dirname "$SELECTOR_LOCK_FILE")" \
  "$(dirname "$CHECK_FILE")"
tmp_file="$(mktemp "${PROVIDER_FILE}.new.XXXXXX")"
check_tmp_file="$(mktemp "${CHECK_FILE}.new.XXXXXX")"
backup_file=""
selection_backup_file=""
had_provider=0
had_selection=0
rollback_required=0

reload_mihomo() {
  local payload
  payload=$(printf '{"path":"%s"}' "$CONFIG_FILE")
  if "$CURL_BINARY" --fail --silent --show-error --max-time 15 \
    -X PUT "${MIHOMO_API%/}/configs?force=true" \
    -H 'Content-Type: application/json' -d "$payload"; then
    return 0
  fi

  echo "mihomo provider maintenance: API 重载失败，改为重启服务" >&2
  "$SYSTEMCTL_BINARY" restart "$MIHOMO_SERVICE_NAME"
}

wait_for_mihomo() {
  local attempt
  for ((attempt = 0; attempt < API_WAIT_SECONDS; attempt += 1)); do
    if "$CURL_BINARY" --fail --silent --max-time 2 "${MIHOMO_API%/}/version" >/dev/null; then
      return 0
    fi
    sleep 1
  done

  echo "mihomo provider maintenance: Mihomo API 恢复超时" >&2
  return 1
}

restore_provider() {
  if [[ "$had_provider" == "1" ]]; then
    if [[ -z "$backup_file" || ! -f "$backup_file" ]]; then
      echo "mihomo provider maintenance: 上一版 provider 备份不存在" >&2
      return 1
    fi
    mv -f "$backup_file" "$PROVIDER_FILE"
    backup_file=""
    return 0
  fi

  rm -f "$PROVIDER_FILE"
}

restore_selection_state() {
  if [[ "$had_selection" == "1" ]]; then
    if [[ -z "$selection_backup_file" || ! -f "$selection_backup_file" ]]; then
      echo "mihomo provider maintenance: 上一版选点状态备份不存在" >&2
      return 1
    fi
    mv -f "$selection_backup_file" "$SELECTION_FILE"
    selection_backup_file=""
    return 0
  fi

  rm -f "$SELECTION_FILE"
}

cleanup() {
  local exit_code=$?
  trap - EXIT INT TERM
  set +e
  rm -f "$tmp_file"
  rm -f "$check_tmp_file"

  if [[ "$rollback_required" == "1" ]]; then
    echo "mihomo provider maintenance: 维护失败，恢复上一版 provider" >&2
    if ! restore_provider || ! restore_selection_state; then
      echo "mihomo provider maintenance: 严重错误：provider 或选点状态自动回滚失败" >&2
    elif ! reload_mihomo >/dev/null 2>&1 || ! wait_for_mihomo >/dev/null 2>&1; then
      echo "mihomo provider maintenance: 严重错误：旧 provider 已恢复，但 Mihomo 未恢复健康" >&2
    elif ! MIHOMO_SELECTOR_LOCK_HELD=1 "$SELECTOR_COMMAND" --restore-state >/dev/null 2>&1; then
      echo "mihomo provider maintenance: 严重错误：旧 provider 已恢复，但出口分组恢复失败" >&2
    fi
  fi

  [[ -z "$backup_file" ]] || rm -f "$backup_file"
  [[ -z "$selection_backup_file" ]] || rm -f "$selection_backup_file"
  exit "$exit_code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

exec 9>"$LOCK_FILE"
if [[ "$WAIT_SECONDS" != "0" ]]; then
  lock_args=(-w "$WAIT_SECONDS")
else
  lock_args=(-n)
fi

if ! "$FLOCK_BINARY" "${lock_args[@]}" 9; then
  echo "mihomo provider maintenance: 已有维护任务运行，跳过"
  exit 0
fi

"$CURL_BINARY" --fail --silent --show-error --location \
  --retry 2 --retry-delay 3 --connect-timeout 10 --max-time 45 \
  --user-agent 'clash.meta' \
  "$SUBSCRIPTION_URL" -o "$tmp_file"

if ! grep -qE '^proxies:[[:space:]]*$' "$tmp_file" || \
  ! grep -qE '^[[:space:]]*-[[:space:]]+name:' "$tmp_file"; then
  echo "mihomo provider maintenance: 下载内容不是包含节点的 Clash YAML" >&2
  exit 65
fi

provider_changed=1
if [[ -s "$PROVIDER_FILE" ]] && cmp -s "$tmp_file" "$PROVIDER_FILE"; then
  provider_changed=0
  echo "mihomo provider maintenance: 订阅内容未变化，继续验证目标站"
fi

# provider 替换和 selector 分组写入必须共用一把跨进程锁。
exec 8>"$SELECTOR_LOCK_FILE"
if ! "$FLOCK_BINARY" -w "$SELECTOR_LOCK_WAIT_SECONDS" 8; then
  echo "mihomo provider maintenance: 等待其他选点任务超时" >&2
  exit 75
fi

if [[ "$provider_changed" == "1" ]]; then
  if ! command -v "$MIHOMO_BINARY" >/dev/null 2>&1; then
    echo "mihomo provider maintenance: 找不到 Mihomo 可执行文件：$MIHOMO_BINARY" >&2
    exit 69
  fi

  if [[ -e "$PROVIDER_FILE" ]]; then
    had_provider=1
    backup_file="$(mktemp "${PROVIDER_FILE}.backup.XXXXXX")"
    cp -p "$PROVIDER_FILE" "$backup_file"
  fi
  if [[ -e "$SELECTION_FILE" ]]; then
    had_selection=1
    selection_backup_file="$(mktemp "${SELECTION_FILE}.backup.XXXXXX")"
    cp -p "$SELECTION_FILE" "$selection_backup_file"
  fi

  chmod 600 "$tmp_file"
  if [[ -n "$PROVIDER_OWNER" ]]; then
    chown "$PROVIDER_OWNER" "$tmp_file"
  fi
  mv -f "$tmp_file" "$PROVIDER_FILE"
  rollback_required=1

  # 使用完整生产配置验证候选 provider；失败时 EXIT trap 会自动恢复旧文件。
  "$MIHOMO_BINARY" -t -d "$MIHOMO_HOME" -f "$CONFIG_FILE"
  reload_mihomo
  wait_for_mihomo
fi

# gstatic 健康检查只代表能联网；维护成功必须真实通过目标站搜索探针。
MIHOMO_REQUIRE_VERIFIED=1 \
  MIHOMO_PROVIDER_CHANGED="$provider_changed" \
  MIHOMO_SELECTION_BUDGET_MS="${MIHOMO_MAINTENANCE_SELECTION_BUDGET_MS:-480000}" \
  MIHOMO_SELECTOR_LOCK_HELD=1 \
  "$SELECTOR_COMMAND" --require-verified

touch "$check_tmp_file"
mv -f "$check_tmp_file" "$CHECK_FILE"
check_tmp_file=""
rollback_required=0
[[ -z "$backup_file" ]] || rm -f "$backup_file"
backup_file=""
[[ -z "$selection_backup_file" ]] || rm -f "$selection_backup_file"
selection_backup_file=""

if [[ "$provider_changed" == "1" ]]; then
  echo "mihomo provider maintenance: provider 更新、重载和目标站验证完成"
else
  echo "mihomo provider maintenance: 目标站验证完成"
fi
