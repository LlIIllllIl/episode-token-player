#!/usr/bin/env bash
# 发布当前本地代码到 txy 服务器。
# 流程：本地检查+测试 -> 远端整目录备份 -> rsync 同步 -> 远端验证 -> 重启服务 -> 线上探测。
# 用法：
#   bash scripts/deploy-txy.sh            # 正常发布
#   bash scripts/deploy-txy.sh --no-test  # 跳过本地测试（应急时）
set -euo pipefail

REMOTE_HOST="${DEPLOY_HOST:-txy}"
REMOTE_DIR="${DEPLOY_DIR:-/opt/episode-token-player}"
SERVICE_NAME="${DEPLOY_SERVICE:-episode-token-player.service}"
SKIP_TEST="${1:-}"

cd "$(dirname "$0")/.."

echo "==> [1/6] 本地检查与测试"
npm run check
if [ "$SKIP_TEST" != "--no-test" ]; then
  npm test
fi

echo "==> [2/6] 远端备份"
TS=$(date +%Y%m%d-%H%M%S)
ssh "$REMOTE_HOST" "set -e
  mkdir -p '$REMOTE_DIR/backups'
  BK='$REMOTE_DIR/backups/${TS}-pre-deploy'
  mkdir -p \"\$BK\"
  (cd '$REMOTE_DIR' && tar cf - --exclude=backups --exclude=logs --exclude=tmp --exclude=output --exclude=__pycache__ --exclude=.DS_Store .) | tar xf - -C \"\$BK\"
  echo \"备份完成: \$BK\"
"

echo "==> [3/6] 同步代码"
rsync -a --delete \
  --exclude ".DS_Store" --exclude "__pycache__" \
  --exclude ".git" --exclude "node_modules" --exclude "logs" \
  --exclude "backups" --exclude "tmp" --exclude "output" \
  --exclude ".runtime.env" \
  ./src ./public ./scripts ./test ./deploy ./mihomo ./server.js ./package.json ./package-lock.json ./README.md \
  "$REMOTE_HOST:$REMOTE_DIR/"

echo "==> [4/6] 远端检查"
ssh "$REMOTE_HOST" "set -e; cd '$REMOTE_DIR'; npm run check"

echo "==> [5/6] 重启服务"
ssh "$REMOTE_HOST" "systemctl restart '$SERVICE_NAME'"
sleep 3
ssh "$REMOTE_HOST" "systemctl is-active '$SERVICE_NAME'"

echo "==> [6/6] 线上探测"
LISTEN=$(ssh "$REMOTE_HOST" "grep -oP '(?<=^HOST=).*' '$REMOTE_DIR/.runtime.env' 2>/dev/null || echo 172.17.0.1")
PORT=$(ssh "$REMOTE_HOST" "grep -oP '(?<=^PORT=).*' '$REMOTE_DIR/.runtime.env' 2>/dev/null || echo 18082")
ssh "$REMOTE_HOST" "curl -s -m 5 http://$LISTEN:$PORT/api/health && echo && curl -s -o /dev/null -w 'GET / -> %{http_code}\n' http://$LISTEN:$PORT/"

echo "✅ 发布完成：$TS"
