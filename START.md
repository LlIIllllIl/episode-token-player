# 🚀 快速启动指南

## PM2 启动（推荐生产环境）

### 方式1：使用配置文件（最简单）
```bash
pm2 start ecosystem.config.js
pm2 save
```

### 方式2：命令行指定环境文件
```bash
pm2 start server.js --name episode-player --env-file .runtime.env
pm2 save
```

### 方式3：手动加载环境变量
```bash
set -a && source .runtime.env && set +a
pm2 start server.js --name episode-player
pm2 save
```

---

## NPM 启动（推荐开发环境）
```bash
npm start
```

---

## 验证启动成功
```bash
pm2 logs episode-player
```

应该看到：
- ✅ recent_plays 表已就绪
- ✅ source_quality_metrics 表已就绪
- ✅ 服务器运行在 http://0.0.0.0:4174

---

## 常用命令
```bash
pm2 list              # 查看进程列表
pm2 logs episode-player   # 查看日志
pm2 stop episode-player   # 停止服务
pm2 restart episode-player  # 重启服务
pm2 delete episode-player   # 删除进程
```
