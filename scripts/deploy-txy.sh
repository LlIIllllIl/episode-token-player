#!/usr/bin/env bash
# 发布当前本地代码到 txy 服务器。
# 流程：本地检查+测试 -> 远端整目录备份 -> rsync 同步 -> 远端验证 -> 重启服务 -> 线上探测。
# 用法：
#   bash scripts/deploy-txy.sh            # 正常发布
#   bash scripts/deploy-txy.sh --no-test  # 跳过本地测试（应急时）
# 可选：DEPLOY_BACKUP_KEEP=3（默认保留包含本次在内的最新 3 个备份）
set -euo pipefail

REMOTE_HOST="${DEPLOY_HOST:-txy}"
REMOTE_DIR="${DEPLOY_DIR:-/opt/episode-token-player}"
SERVICE_NAME="${DEPLOY_SERVICE:-episode-token-player.service}"
BACKUP_KEEP="${DEPLOY_BACKUP_KEEP:-3}"
SKIP_TEST="${1:-}"
SSH_OPTIONS=(
  -o ConnectTimeout=90
  -o ServerAliveInterval=10
  -o ServerAliveCountMax=12
  -o IPQoS=none
)
RSYNC_SSH="ssh -o ConnectTimeout=90 -o ServerAliveInterval=10 -o ServerAliveCountMax=12 -o IPQoS=none"

if ! [[ "$BACKUP_KEEP" =~ ^[1-9][0-9]*$ ]]; then
  echo "DEPLOY_BACKUP_KEEP 必须是正整数" >&2
  exit 1
fi

cd "$(dirname "$0")/.."

remote() {
  ssh "${SSH_OPTIONS[@]}" "$REMOTE_HOST" "$@"
}

echo "==> [1/6] 本地检查与测试"
npm run check
if [ "$SKIP_TEST" != "--no-test" ]; then
  npm test
fi

echo "==> [2/6] 远端备份"
TS=$(date +%Y%m%d-%H%M%S)
remote "bash -s -- '$REMOTE_DIR' '$TS' '$BACKUP_KEEP'" <<'REMOTE_BACKUP'
set -euo pipefail

REMOTE_DIR="$1"
TS="$2"
BACKUP_KEEP="$3"

if [[ "$REMOTE_DIR" != /* || "$REMOTE_DIR" == "/" ]]; then
  echo "拒绝使用不安全的发布目录：$REMOTE_DIR" >&2
  exit 1
fi

BACKUP_ROOT="$REMOTE_DIR/backups"
mkdir -p "$BACKUP_ROOT"
BACKUP_DIR="$BACKUP_ROOT/${TS}-pre-deploy"
mkdir -p "$BACKUP_DIR"
(cd "$REMOTE_DIR" && tar cf - \
  --exclude=backups --exclude=logs --exclude=tmp --exclude=output \
  --exclude=__pycache__ --exclude=.DS_Store .) | tar xf - -C "$BACKUP_DIR"

if [[ ! -f "$BACKUP_DIR/server.js" || ! -f "$BACKUP_DIR/package.json" ]]; then
  echo "备份内容校验失败：$BACKUP_DIR" >&2
  exit 1
fi
# tar 会恢复项目根目录的时间戳，显式刷新目录时间供保留策略排序。
touch "$BACKUP_DIR"
echo "备份完成: $BACKUP_DIR"

mapfile -d '' -t BACKUPS < <(
  find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\0' | sort -z -nr
)
for ((index = BACKUP_KEEP; index < ${#BACKUPS[@]}; index += 1)); do
  OLD_BACKUP="${BACKUPS[$index]#* }"
  case "$OLD_BACKUP" in
    "$BACKUP_ROOT"/*)
      echo "删除旧备份: $OLD_BACKUP"
      rm -rf -- "$OLD_BACKUP"
      ;;
    *)
      echo "拒绝删除备份目录外路径：$OLD_BACKUP" >&2
      exit 1
      ;;
  esac
done
echo "备份保留策略完成：最新 $BACKUP_KEEP 个"
REMOTE_BACKUP

echo "==> [3/6] 同步代码"
RSYNC_RSH="$RSYNC_SSH" rsync -a --delete \
  --exclude ".DS_Store" --exclude "__pycache__" \
  --exclude ".git" --exclude "node_modules" --exclude "logs" \
  --exclude "backups" --exclude "tmp" --exclude "output" \
  --exclude ".runtime.env" \
  ./src ./public ./scripts ./test ./deploy ./mihomo ./server.js ./package.json ./package-lock.json ./README.md \
  "$REMOTE_HOST:$REMOTE_DIR/"

echo "==> [4/6] 远端检查"
remote "set -e; cd '$REMOTE_DIR'; npm run check"

echo "==> [5/6] 重启服务"
remote "systemctl restart '$SERVICE_NAME'"
sleep 3
remote "systemctl is-active '$SERVICE_NAME'"

echo "==> [6/6] 线上探测"
LISTEN=$(remote "grep -oP '(?<=^HOST=).*' '$REMOTE_DIR/.runtime.env' 2>/dev/null || echo 172.17.0.1")
PORT=$(remote "grep -oP '(?<=^PORT=).*' '$REMOTE_DIR/.runtime.env' 2>/dev/null || echo 18082")
remote "curl -s -m 5 http://$LISTEN:$PORT/api/health && echo && curl -s -o /dev/null -w 'GET / -> %{http_code}\n' http://$LISTEN:$PORT/"

echo "✅ 发布完成：$TS"
