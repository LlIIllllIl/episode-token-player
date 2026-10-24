# 🚀 部署检查清单

## 前置条件

- [ ] 已备份生产数据库
- [ ] 已确认 Node.js 版本 >= 16
- [ ] 已确认 MySQL 版本 >= 5.7
- [ ] 已准备回滚方案

---

## 部署步骤

### 1. 数据库迁移 (5 分钟)

```bash
# 备份当前数据库
mysqldump -u root -p episode_player > backup_$(date +%Y%m%d_%H%M%S).sql

# 运行迁移脚本（幂等安全）
node scripts/migrate-playback-progress.js

# 验证新字段
mysql -u root -p episode_player -e "DESC recent_plays" | grep progress
mysql -u root -p episode_player -e "SHOW TABLES LIKE 'source_quality%'"

# 预期输出：
# progress_seconds DOUBLE DEFAULT 0
# duration_seconds DOUBLE DEFAULT 0
# source_quality_metrics
# source_quality_sessions
```

**回滚方案**:
```sql
-- 仅在迁移失败时执行
ALTER TABLE recent_plays 
  DROP COLUMN progress_seconds,
  DROP COLUMN duration_seconds;
DROP TABLE IF EXISTS source_quality_metrics;
DROP TABLE IF EXISTS source_quality_sessions;
```

---

### 2. 代码部署 (2 分钟)

```bash
# 拉取最新代码
git pull origin main

# 验证语法
npm run check:client
npm run check:server

# 预期输出：无错误信息

# 运行测试（可选，建议在 staging 环境）
npm test

# 预期输出：348/349 tests pass
```

---

### 3. 服务重启 (1 分钟)

```bash
# 使用 PM2
pm2 restart episode-player

# 或使用 systemd
sudo systemctl restart episode-player

# 查看启动日志
pm2 logs episode-player --lines 50
# 或
journalctl -u episode-player -n 50

# 预期日志：
# "服务器运行在 http://127.0.0.1:4174"
# "recent_plays 表已就绪"
# "source_quality_metrics 表已就绪"
```

---

### 4. 健康检查 (3 分钟)

```bash
# 检查服务状态
curl -I http://localhost:4174/
# 预期：HTTP/1.1 200 OK

# 检查 API 端点
curl http://localhost:4174/api/recent-plays \
  -H "Authorization: Bearer YOUR_TOKEN"
# 预期：{"items":[...]} 或空数组

# 检查静态资源
curl -I http://localhost:4174/assets/js/app.js
# 预期：HTTP/1.1 200 OK, Content-Type: application/javascript
```

---

### 5. 功能验证 (10 分钟)

#### A. 基础功能
- [ ] 访问首页 http://localhost:4174
- [ ] 使用 token 登录
- [ ] 搜索剧集（检查封面渐进加载）
- [ ] 查看详情页

#### B. 播放功能
- [ ] 播放视频
- [ ] 检查断点续播提示（刷新页面）
- [ ] 验证音量记忆（调整音量 → 刷新）
- [ ] 切集时使用已导入的播放地址（Network 面板）
- [ ] 播放到结尾验证倒计时

#### C. 移动端（使用 Chrome DevTools 模拟）
- [ ] 切换到移动视图（375x667）
- [ ] 打开播放页，验证选集抽屉
- [ ] 测试触摸手势（在播放器区域左右滑动）
- [ ] 长按选集按钮，验证上下文菜单

#### D. 平板适配
- [ ] 切换到平板视图（768x1024）
- [ ] 验证网格布局（3列搜索结果，4列选集）
- [ ] 切换到 iPad Pro（1024x1366）
- [ ] 验证大屏布局（4列搜索，5列选集）

#### E. 数据持久化
- [ ] 查看"最近播放"，确认进度条显示
- [ ] 播放 30 秒后检查片源质量记录：
```sql
SELECT * FROM source_quality_sessions ORDER BY created_at DESC LIMIT 5;
```
- [ ] 预期：有新会话记录

---

## 性能验证

### 虚拟滚动测试
1. 导入 200+ 集的剧集
2. 打开 Chrome DevTools → Performance
3. 录制选集列表滚动
4. 检查 DOM 节点数：
   - **预期**: ~600 个 .episode-button（虚拟化后）
   - **优化前**: ~4,000+ 个（全量渲染）

### 采集播放验证
1. 搜索并导入任意剧集
2. 打开 Network 面板并切换选集
3. **预期**: 浏览器直接请求该集媒体 URL，搜索和详情仅使用采集接口

---

## 监控指标

### 关键日志
```bash
# 监控错误日志
pm2 logs episode-player --err

# 监控数据库慢查询
tail -f /var/log/mysql/slow.log | grep source_quality
```

### 数据库查询
```sql
-- 播放进度统计
SELECT COUNT(*), AVG(progress_seconds), AVG(duration_seconds)
FROM recent_plays 
WHERE progress_seconds > 0;

-- 片源质量统计
SELECT 
  COUNT(*) as sessions,
  SUM(CASE WHEN outcome = 'success' THEN 1 ELSE 0 END) as success,
  SUM(CASE WHEN outcome = 'failure' THEN 1 ELSE 0 END) as failure
FROM source_quality_sessions
WHERE created_at > UNIX_TIMESTAMP() - 86400;
```

---

## 回滚方案

### 完全回滚（恢复到上一版本）
```bash
# 1. 停止服务
pm2 stop episode-player

# 2. 回滚代码
git reset --hard <previous-commit-hash>

# 3. 恢复数据库（如果迁移出现问题）
mysql -u root -p episode_player < backup_YYYYMMDD_HHMMSS.sql

# 4. 重启服务
pm2 start episode-player
```

### 部分回滚（仅禁用新功能）
如果只是某个功能有问题，可以保留代码但不影响旧功能：
- 新增字段有默认值，旧代码兼容
- fail-open 设计确保功能故障不影响播放
- 前端模块按需加载，可单独禁用

---

## 灰度发布建议

### 方案 A: Nginx 流量分流
```nginx
upstream episode_player {
  server 127.0.0.1:4174 weight=1;  # 新版本
  server 127.0.0.1:4175 weight=9;  # 旧版本
}
```

### 方案 B: 基于用户 ID 分流
```javascript
// 在 app.js 开头
const userId = getUserIdFromToken();
const enableNewFeatures = (userId % 10) === 0; // 10% 用户

if (!enableNewFeatures) {
  // 禁用新功能
  state.features = { ...state.features, virtualScroll: false };
}
```

---

## 已知问题与限制

1. **iframe 播放**: 非同源无法跟踪进度
2. **Safari 某些版本**: HLS seek 需要 ManagedMediaSource 补丁
3. **片源健康分**: 需 ≥5 样本才生效
4. **横屏全屏**: 某些浏览器可能拒绝自动全屏

---

## 支持与维护

### 常见问题排查

**Q: 断点续播提示不显示**
- 检查 `recent_plays` 表是否有 `progress_seconds` 字段
- 确认播放进度 > 5% 且 < 95%
- 查看浏览器控制台是否有错误

**Q: 虚拟滚动未启用**
- 确认剧集数量 >= 100
- 检查 `player-view.js` 是否已更新
- 清除浏览器缓存

**Q: 移动端手势不生效**
- 确认不在 iframe 播放模式
- 检查是否在播放状态（暂停时禁用）
- 验证触摸事件是否被其他元素拦截

---

## 联系方式

遇到问题请查看：
- 📝 项目说明: `README.md`
- 🔧 集成指南: `INTEGRATION.md`
- 📊 测试报告: `npm test`

---

**✅ 部署完成后，请在本清单上标记所有完成项！**
