# 快速开始 - 播放增强功能

## 🚀 一键部署

### 1. 运行数据库迁移

```bash
node --env-file=.runtime.env scripts/migrate-playback-progress.js
```

**预期输出：**
```
连接数据库: 127.0.0.1
执行迁移脚本...
✓ 迁移完成

已添加字段:
  - progress_seconds: float (默认: 0)
  - duration_seconds: float (默认: 0)
```

### 2. 启动应用

```bash
node --env-file=.runtime.env server.js
```

### 3. 测试功能

访问 `http://localhost:3000` 并：

1. ✅ 调整音量，刷新页面，验证音量恢复
2. ✅ 播放视频 30 秒，查看最近播放列表
3. ✅ 切换剧集后返回，验证续播提示

---

## 📋 功能清单

| 功能 | 说明 | 触发条件 |
|------|------|---------|
| 记忆音量 | 自动保存音量设置 | 调整音量时自动保存 |
| 进度显示 | 显示播放进度条 | 最近播放列表中显示 |
| 自动保存 | 定期保存播放位置 | 播放时每 10 秒保存 |
| 续播提示 | 提示继续播放 | 打开有进度的剧集时 |

---

## 🔧 故障排查

### 迁移失败

**问题：** `recent_plays 表不存在`

**解决：** 先启动应用一次，创建基础表结构
```bash
node --env-file=.runtime.env server.js
```

### 进度不显示

**检查：**
1. 数据库迁移是否成功
2. 浏览器控制台是否有错误
3. 清除浏览器缓存并刷新

### 音量不记忆

**检查：**
1. localStorage 是否被浏览器禁用
2. 隐私模式会禁用 localStorage

---

## 📖 详细文档

- [完整功能文档](./docs/PLAYBACK_ENHANCEMENTS.md)
- [项目说明](./README.md)
- [集成指南](./INTEGRATION.md)

---

**提示：** 所有功能都是渐进增强，失败不影响基础播放。
