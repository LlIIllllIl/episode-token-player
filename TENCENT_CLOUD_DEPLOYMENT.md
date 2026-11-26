# 腾讯云部署指南（systemd 单实例）

本文与仓库里的 `scripts/deploy-txy.sh` 保持一致：生产使用 **systemd** 管理进程，
**rsync 增量发布**，单实例运行。历史文档中的 PM2 / 端口 4174 写法已废弃。

## 前提条件

- 腾讯云服务器，建议 2 核 4G 或以上
- Node.js >= 18
- MySQL >= 5.7（推荐 8.0）
- 可选：域名 + 证书（如需 HTTPS）

---

## 一、初始化服务器

```bash
ssh root@your-server-ip

# Node.js
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt-get install -y nodejs git nginx mysql-server rsync

node -v   # 需要 >= 18
```

> 不需要安装 PM2。仓库根目录的 `ecosystem.config.js` 仅为历史遗留，**不要用它启动**：
> 它没有加载 systemd 环境文件，也不会执行发布脚本里的校验与备份步骤。

---

## 二、部署代码

### 1. 首次拉取

```bash
mkdir -p /opt/episode-token-player
cd /opt/episode-token-player
git clone <your-repo-url> .
```

### 2. 安装依赖

```bash
npm ci --omit=dev   # 只有 dotenv / mysql2 两个运行时依赖；播放器依赖已在 public/assets/js/vendor 内自托管
```

### 3. 配置环境文件

```bash
cp .runtime.env.example .runtime.env
chmod 600 .runtime.env
vim .runtime.env
```

必填项：

```dotenv
PLAYER_TOKEN=<访问口令>
HOST=0.0.0.0
# 示例端口；必须与 systemd、Nginx 配置中的端口一致。程序默认 3000，
# 发布脚本在读取不到远端 PORT 时也回退到 18082。
PORT=18082
MYSQL_HOST=127.0.0.1
MYSQL_USER=episode_player
MYSQL_PASSWORD=<强密码>
MYSQL_DATABASE=episode_player
```

可选但常用：

```dotenv
# 在 Nginx/Caddy 之后部署时设为代理层数，否则访问日志和 AI 限流会记成 127.0.0.1
ACCESS_LOG_TRUSTED_PROXY_HOPS=1
# AI 角色对话；三项必须同时填或同时留空
AI_BASE_URL=https://api.example.com/v1
AI_API_KEY=<服务端密钥>
AI_MODEL=<模型名>
```

### 4. 创建数据库与账号

服务启动时会自动建表，但**不会**自动创建数据库和账号。先用管理员账号执行：

```sql
CREATE DATABASE episode_player CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'episode_player'@'127.0.0.1' IDENTIFIED BY '<强密码>';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER
  ON episode_player.* TO 'episode_player'@'127.0.0.1';
FLUSH PRIVILEGES;
```

服务启动时会自动创建/升级这些表：

```text
recent_plays, watchlist_items, update_announcements, chat_user_messages,
access_logs, vod_api_sources, vod_api_registry_meta,
source_quality_metrics, source_quality_sessions
```

启动日志出现 `播放器服务已启动` 即表示数据库初始化完成。相关说明与字段定义见
`migrations/README.md`。

---

## 三、systemd 托管

创建 `/etc/systemd/system/episode-token-player.service`：

```ini
[Unit]
Description=Episode Token Player
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/episode-token-player
Environment=NODE_ENV=production
EnvironmentFile=/opt/episode-token-player/.runtime.env
ExecStart=/usr/bin/node /opt/episode-token-player/server.js
Restart=always
RestartSec=3
# 服务收到 SIGTERM 会先排空访问日志、关闭 MySQL 连接池
TimeoutStopSec=15

[Install]
WantedBy=multi-user.target
```

```bash
systemctl daemon-reload
systemctl enable --now episode-token-player.service
systemctl is-active episode-token-player.service

# 验证（端口取 .runtime.env 中的 PORT，下同）
curl -s http://127.0.0.1:18082/api/health
```

`/api/health` **不需要鉴权**，其余接口都需要 `Authorization: Bearer <PLAYER_TOKEN>`。

---

## 四、Nginx 反向代理

```bash
vim /etc/nginx/sites-available/episode-player
```

```nginx
server {
    listen 80;
    server_name your-domain.com;

    access_log /var/log/nginx/episode-player.access.log;
    error_log  /var/log/nginx/episode-player.error.log;

    location / {
        proxy_pass http://127.0.0.1:18082;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # AI 对话使用 SSE（/api/chat）。默认 proxy_read_timeout 60s 会在
        # 模型思考静默期掐断流，必须显式放宽并关闭缓冲。
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
}
```

```bash
ln -s /etc/nginx/sites-available/episode-player /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

部署在代理之后时，**务必**在 `.runtime.env` 里设置
`ACCESS_LOG_TRUSTED_PROXY_HOPS=1`（两层代理用 `2`）。否则所有请求都会被记成
`127.0.0.1`，AI 限流也会退化成全站共享一份配额。

> 不要给静态资源单独加 `expires 7d` 缓存规则：前端靠 `?v=` 版本串做缓存失效，
> 静态处理器已用 ETag + `no-cache` 协商缓存，长缓存会让版本更新后仍拿到旧文件。

---

## 五、发布更新

推荐使用仓库自带的发布脚本（本地执行，自动完成检查→备份→同步→重启→探测）：

```bash
# 在本地仓库根目录
bash scripts/deploy-txy.sh            # 正常发布
bash scripts/deploy-txy.sh --no-test  # 应急跳过本地测试
```

脚本流程：

```text
[1/6] 本地 npm run check + npm test
[2/6] 远端整目录备份到 /opt/episode-token-player/backups/<时间戳>-pre-deploy
[3/6] rsync 同步（排除 .runtime.env、logs、node_modules、backups）
[4/6] 清理历史代理相关 systemd 单元与残留环境变量
[5/6] 远端 npm run check
[6/6] systemctl restart + is-active + /api/health 探测
```

可通过环境变量覆盖：`DEPLOY_HOST`（默认 `txy`）、`DEPLOY_DIR`、
`DEPLOY_SERVICE`、`DEPLOY_BACKUP_KEEP`（默认保留 3 份备份）。

手动发布（不使用脚本时）：

```bash
cd /opt/episode-token-player
git pull origin main
npm ci --omit=dev
systemctl restart episode-token-player.service
systemctl is-active episode-token-player.service
journalctl -u episode-token-player.service -n 50 --no-pager
```

### 回滚

```bash
ls /opt/episode-token-player/backups/
# 选择目标备份目录后逐个同步回去，或：
rsync -a --delete /opt/episode-token-player/backups/<时间戳>-pre-deploy/ \
  /opt/episode-token-player/ --exclude=.runtime.env --exclude=logs --exclude=node_modules
systemctl restart episode-token-player.service
```

---

## 六、日志

| 日志 | 位置 |
|---|---|
| 应用标准输出/错误 | `journalctl -u episode-token-player.service` |
| 访问日志（JSONL） | `/opt/episode-token-player/logs/access.log` |
| 访问日志（数据库） | MySQL `access_logs` 表 |

安装轮转配置（`copytruncate` 保证追加写入不中断）：

```bash
sudo install -m 644 /opt/episode-token-player/deploy/logrotate/episode-token-player \
  /etc/logrotate.d/episode-token-player
logrotate -d /etc/logrotate.d/episode-token-player   # 预演
```

数据库访问日志**不会自动清理**，需要时按保留期手工归档：

```sql
DELETE FROM access_logs WHERE occurred_at < (UNIX_TIMESTAMP() - 90 * 86400) * 1000 LIMIT 10000;
```

---

## 七、备份

```bash
cat > /root/backup-episode-player.sh << 'BACKUP'
#!/bin/bash
set -euo pipefail
DATE=$(date +%Y%m%d_%H%M%S)
BACKUP_DIR=/var/backups/episode-player
mkdir -p "$BACKUP_DIR"
mysqldump --single-transaction -u episode_player -p"$MYSQL_PASSWORD" \
  episode_player > "$BACKUP_DIR/episode_player_$DATE.sql"
find "$BACKUP_DIR" -name "*.sql" -mtime +7 -delete
BACKUP
chmod +x /root/backup-episode-player.sh
```

建议把密码放在 `/root/.my.cnf`（权限 600）而不是脚本里，然后省略 `-p` 参数。

```bash
(crontab -l 2>/dev/null; echo "0 2 * * * /root/backup-episode-player.sh") | crontab -
```

---

## 八、故障排查

### 服务无法启动

```bash
journalctl -u episode-token-player.service -n 100 --no-pager
```

常见原因（启动期校验会直接报中文原因）：

| 报错 | 处理 |
|---|---|
| `请设置环境变量 PLAYER_TOKEN` | `.runtime.env` 缺失或 `EnvironmentFile` 路径错误 |
| `启用 AI 对话时必须同时设置 ...` | AI 三项只填了部分 |
| `AI_REASONING_EFFORT 只支持 ...` | 取值不在允许枚举里 |
| `ACCESS_LOG_TRUSTED_PROXY_HOPS 必须是 0 至 10 的整数` | 填了非整数 |
| `MYSQL_PORT 必须是有效端口` | 端口非法 |

### 数据库连接失败

```bash
mysql -h 127.0.0.1 -u episode_player -p episode_player -e "SELECT 1;"
```

注意授权主机必须与 `MYSQL_HOST` 一致（`'episode_player'@'127.0.0.1'` 与
`'episode_player'@'localhost'` 在 MySQL 中是两个不同账号）。

### 访问返回 502

```bash
systemctl is-active episode-token-player.service
ss -lntp | grep 18082        # 端口是否与 Nginx proxy_pass 一致
curl -s http://127.0.0.1:18082/api/health
```

### AI 对话到一半断开

Nginx 的 `proxy_read_timeout` 必须放宽到 ≥ `AI_REQUEST_TIMEOUT_MS`（默认 60s），
并设置 `proxy_buffering off`。Caddy 默认对 `text/event-stream` 逐写冲刷，无需额外配置。

### 采集片源搜索失败

```bash
journalctl -u episode-token-player.service | grep -i "搜索失败"
```

单个渠道失败只会跳过该渠道并记录警告；全部失败才会向客户端返回错误。
片源配置在网页「片源」面板维护（存 MySQL `vod_api_sources`），重启不会覆盖手改内容。

---

## 九、性能与容量

### MySQL

```ini
[mysqld]
innodb_buffer_pool_size = 1G       # 约为内存的 50%-70%
max_connections = 200
```

### 单实例约束（重要）

**本服务不支持多实例/集群部署。** 以下状态都保存在进程内：

- AI 对话限流计数（`AI_RATE_LIMIT_MAX` 按客户端 IP 分桶）
- 采集结果的 TTL 缓存与详情 SWR
- VOD 片源快照与 mutation 队列

多开实例会导致限流被放大 N 倍、缓存命中率下降、片源配置变更无法及时传播到所有进程。
扩容量级应优先考虑加内存和放宽 `MYSQL_CONNECTION_LIMIT`，而不是加进程。

视频流量不经过服务器（浏览器直连第三方地址），因此带宽瓶颈通常在第三方源，
不在本服务。
