# 腾讯云部署指南

## 前提条件

- 已有腾讯云服务器（推荐 2核4G 或以上）
- 已安装 Node.js >= 16.x
- 已安装 MySQL >= 5.7
- 已配置域名和 SSL 证书（可选）

---

## 一、准备工作

### 1. 登录服务器
```bash
ssh root@your-server-ip
```

### 2. 安装依赖
```bash
# 安装 Node.js（如果未安装）
curl -fsSL https://deb.nodesource.com/setup_18.x | bash -
apt-get install -y nodejs

# 安装 PM2（进程管理器）
npm install -g pm2

# 安装 Git（如果未安装）
apt-get install -y git

# 验证安装
node -v  # 应该 >= 16
npm -v
pm2 -v
```

---

## 二、部署步骤

### 1. 克隆或上传代码
```bash
# 方式 A: 从 Git 仓库克隆
cd /var/www
git clone <your-repo-url> episode-token-player
cd episode-token-player

# 方式 B: 手动上传
# 使用 scp 或 FTP 工具上传整个项目文件夹到服务器
```

### 2. 安装项目依赖
```bash
cd /var/www/episode-token-player
npm install --production
```

### 3. 配置环境变量
```bash
# 复制示例配置
cp .runtime.env.example .runtime.env

# 编辑配置文件
vim .runtime.env
```

**必需配置**:
```bash
# 访问令牌（必需）
PLAYER_TOKEN='your-secret-token-here'

# MySQL 配置（如果不在本地）
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=your-mysql-password
MYSQL_DATABASE=episode_player

# 服务器端口（可选，默认 4174）
PORT=4174
HOST=0.0.0.0

# 首次初始化的默认采集 API，之后由网页“片源”面板管理
DYTT_API_BASE_URL=https://caiji.dyttzyapi.com/api.php/provide/vod/
```

### 4. 数据库初始化

**重要**: 启动服务时会**自动执行数据库迁移**，无需手动运行！

服务启动流程会自动：
1. ✅ 创建 `recent_plays` 表（如果不存在）
2. ✅ 添加 `progress_seconds` 和 `duration_seconds` 字段
3. ✅ 创建 `source_quality_metrics` 表
4. ✅ 创建 `source_quality_sessions` 表
5. ✅ 创建所有必需的索引

**源码确认**:
```javascript
// src/server/app.js:142-150
server.initialize = async () => {
  await sourceQualityTracker?.initialize?.();  // 自动创建片源质量表
  await recentPlayStore.initialize?.();        // 自动扩展播放进度字段
  await watchlistStore.initialize?.();
  await announcementStore.initialize?.();
  // ...
};

// server.js:161
await server.initialize?.();  // 启动时自动调用
```

**验证自动迁移**:
```bash
# 启动服务后，检查日志
pm2 logs episode-player

# 应该看到类似输出：
# "recent_plays 表已就绪"
# "source_quality_metrics 表已就绪"
```

**如果需要手动迁移**（仅当自动迁移失败时）:
```bash
node scripts/migrate-playback-progress.js
```

---

## 三、启动服务

### 1. 使用 PM2 启动（推荐）
```bash
# 启动服务
pm2 start server.js --name episode-player

# 设置开机自启
pm2 startup
pm2 save

# 查看状态
pm2 status

# 查看日志
pm2 logs episode-player
```

### 2. 验证服务运行
```bash
# 本地测试
curl http://localhost:4174/

# 应该返回 HTML 页面
```

---

## 四、配置 Nginx 反向代理

### 1. 安装 Nginx
```bash
apt-get install -y nginx
```

### 2. 配置站点
```bash
vim /etc/nginx/sites-available/episode-player
```

**配置内容**:
```nginx
server {
    listen 80;
    server_name your-domain.com;

    # 如果有 SSL 证书，取消注释并配置：
    # listen 443 ssl http2;
    # ssl_certificate /path/to/cert.pem;
    # ssl_certificate_key /path/to/key.pem;

    # 日志
    access_log /var/log/nginx/episode-player.access.log;
    error_log /var/log/nginx/episode-player.error.log;

    # 代理到 Node.js 服务
    location / {
        proxy_pass http://127.0.0.1:4174;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache_bypass $http_upgrade;
        
        # 超时设置
        proxy_connect_timeout 60s;
        proxy_send_timeout 60s;
        proxy_read_timeout 60s;
    }

    # 静态资源缓存
    location ~* \.(js|css|png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot)$ {
        proxy_pass http://127.0.0.1:4174;
        expires 7d;
        add_header Cache-Control "public, immutable";
    }

    # Gzip 压缩
    gzip on;
    gzip_types text/plain text/css application/json application/javascript text/xml application/xml application/xml+rss text/javascript;
}
```

### 3. 启用站点并重启 Nginx
```bash
# 创建符号链接
ln -s /etc/nginx/sites-available/episode-player /etc/nginx/sites-enabled/

# 测试配置
nginx -t

# 重启 Nginx
systemctl restart nginx

# 设置开机自启
systemctl enable nginx
```

---

## 五、安全配置

### 1. 防火墙配置
```bash
# 安装 UFW（如果未安装）
apt-get install -y ufw

# 允许 SSH、HTTP、HTTPS
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp

# 启用防火墙
ufw enable

# 查看状态
ufw status
```

### 2. MySQL 安全加固
```bash
# 运行 MySQL 安全脚本
mysql_secure_installation

# 创建专用数据库用户（不使用 root）
mysql -u root -p << SQL
CREATE USER 'episode_player'@'localhost' IDENTIFIED BY 'strong-password-here';
CREATE DATABASE IF NOT EXISTS episode_player CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL PRIVILEGES ON episode_player.* TO 'episode_player'@'localhost';
FLUSH PRIVILEGES;
SQL
```

更新 `.runtime.env`:
```bash
MYSQL_USER=episode_player
MYSQL_PASSWORD=strong-password-here
```

### 3. 限制文件权限
```bash
# 设置项目所有者
chown -R www-data:www-data /var/www/episode-token-player

# 限制配置文件权限
chmod 600 /var/www/episode-token-player/.runtime.env
```

---

## 六、更新部署

### 1. 拉取最新代码
```bash
cd /var/www/episode-token-player
git pull origin main

# 或使用 scp/FTP 上传新文件覆盖
```

### 2. 安装新依赖（如果有）
```bash
npm install --production
```

### 3. 重启服务
```bash
pm2 restart episode-player

# 查看日志确认启动成功
pm2 logs episode-player --lines 50
```

**注意**: 数据库迁移会在服务重启时**自动执行**，无需手动操作！

---

## 七、监控与维护

### 1. PM2 监控
```bash
# 实时监控
pm2 monit

# 查看详细信息
pm2 show episode-player

# 查看日志
pm2 logs episode-player

# 清理旧日志
pm2 flush
```

### 2. 数据库备份
```bash
# 创建备份脚本
cat > /root/backup-episode-player.sh << 'BACKUP'
#!/bin/bash
DATE=$(date +%Y%m%d_%H%M%S)
BACKUP_DIR=/var/backups/episode-player
mkdir -p $BACKUP_DIR

mysqldump -u episode_player -p'your-password' episode_player > $BACKUP_DIR/episode_player_$DATE.sql

# 保留最近 7 天的备份
find $BACKUP_DIR -name "*.sql" -mtime +7 -delete
BACKUP

chmod +x /root/backup-episode-player.sh

# 添加到 crontab（每天凌晨 2 点备份）
(crontab -l 2>/dev/null; echo "0 2 * * * /root/backup-episode-player.sh") | crontab -
```

### 3. 日志轮转
```bash
# 配置 PM2 日志轮转
pm2 install pm2-logrotate
pm2 set pm2-logrotate:max_size 10M
pm2 set pm2-logrotate:retain 7
```

---

## 八、故障排查

### 问题 1: 服务无法启动
```bash
# 检查日志
pm2 logs episode-player --err

# 常见原因：
# - PLAYER_TOKEN 未设置 → 检查 .runtime.env
# - MySQL 连接失败 → 检查 MySQL 配置和服务状态
# - 端口被占用 → 修改 PORT 配置或停止占用进程
```

### 问题 2: 数据库迁移失败
```bash
# 查看错误日志
pm2 logs episode-player | grep -i error

# 手动执行迁移（带详细输出）
node scripts/migrate-playback-progress.js

# 检查数据库权限
mysql -u episode_player -p -e "SHOW GRANTS;"
```

### 问题 3: 访问返回 502 Bad Gateway
```bash
# 检查 Node.js 服务状态
pm2 status

# 检查 Nginx 日志
tail -f /var/log/nginx/error.log

# 检查端口是否监听
netstat -tlnp | grep 4174
```

---

## 九、性能优化

### 1. MySQL 优化
```bash
# 编辑 MySQL 配置
vim /etc/mysql/mysql.conf.d/mysqld.cnf

# 添加/修改以下参数（根据服务器配置调整）:
[mysqld]
innodb_buffer_pool_size = 1G
max_connections = 200
query_cache_size = 0
query_cache_type = 0
innodb_flush_log_at_trx_commit = 2
```

### 2. Node.js 集群模式（可选）
```bash
# 启动多个实例（根据 CPU 核心数）
pm2 start server.js -i 2 --name episode-player

# 或使用最大核心数
pm2 start server.js -i max --name episode-player
```

---

## 十、核心差异总结

### ✅ 自动化迁移（腾讯云部署优势）

**无需手动运行迁移脚本**！服务启动时会自动：
1. 检查并创建所有必需的表
2. 检测并添加缺失的字段
3. 创建所有必需的索引
4. 幂等安全（重复执行不会出错）

**验证方式**:
```bash
# 启动服务后立即检查
pm2 logs episode-player | grep "表已就绪"

# 或查询数据库
mysql -u episode_player -p episode_player -e "
  DESC recent_plays;
  SHOW TABLES LIKE 'source_quality%';
"
```

---

## 附录：完整部署命令速查

```bash
# 1. 安装环境
curl -fsSL https://deb.nodesource.com/setup_18.x | bash -
apt-get install -y nodejs git nginx mysql-server
npm install -g pm2

# 2. 克隆代码
cd /var/www
git clone <repo> episode-token-player
cd episode-token-player

# 3. 安装依赖
npm install --production

# 4. 配置环境
cp .runtime.env.example .runtime.env
vim .runtime.env  # 填写 PLAYER_TOKEN 和 MySQL 配置

# 5. 启动服务（自动执行数据库迁移）
pm2 start server.js --name episode-player
pm2 startup
pm2 save

# 6. 配置 Nginx
# （参考上文 Nginx 配置）

# 7. 验证
curl http://localhost:4174/
pm2 logs episode-player
```

---

**🎉 部署完成！服务会自动处理数据库迁移，无需手动干预。**
