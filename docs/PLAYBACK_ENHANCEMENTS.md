# 播放增强功能文档

本文档描述播放增强功能。当前实现以源码为准，本文只记录行为契约。

## 已实现功能（Sprint 1 & 2）

### 1. 记忆音量 ✅

**功能描述：** 
- 自动记住用户设置的音量和静音状态
- 下次打开时自动恢复

**实现位置：**
- `/public/assets/js/services/storage.js` - `saveVolume/restoreVolume`、`saveMuted/restoreMuted`
- `/public/assets/js/services/unified-media-player.js` - 播放器事件里调用上述读写

**存储位置：** 
- `localStorage['episode-player-volume']` - 音量值 (0-1)
- `localStorage['episode-player-muted']` - 静音状态 (true/false)

**使用方式：** 无需任何操作，自动工作

---

### 2. 播放进度显示 ✅

**功能描述：**
- 最近播放列表显示每集的播放进度
- 进度条可视化（彩色进度条 + 时间文本）
- 格式：`已播放时间 / 总时长` (例如: `12:35 / 45:20`)

**实现位置：**
- `/src/server/services/recent-play-store.js` - 后端存储
- `/public/assets/js/views/recent-view.js` - 前端渲染
- `/public/assets/css/immersive.css` - 进度条样式

**数据库字段：**
- `progress_seconds` - 当前播放位置（秒）
- `duration_seconds` - 视频总时长（秒）

**样式特点：**
- 粉色渐变进度条（符合项目主题）
- 等宽数字字体（`font-variant-numeric: tabular-nums`）
- 移动端友好

---

### 3. 播放进度自动保存 ✅

**功能描述：**
- 播放时每 10 秒自动保存进度到服务器
- 智能过滤：跳过开头 5 秒和结尾 30 秒
- 异步保存，不阻塞播放

**实现位置：**
- `/public/assets/js/app.js` - `time-update` 事件监听
- `/public/assets/js/app.js` - `recordRecentPlay()` 函数增强

**更新策略：**
- 最小间隔：10 秒
- 忽略条件：视频 < 10 秒，播放位置 < 5 秒，剩余时间 < 30 秒
- 失败不提示，不影响播放体验

---

### 4. 断点续播提示 ✅

**功能描述：**
- 进入播放页检测到有播放进度时，自动显示提示弹窗
- 显示上次播放位置和进度百分比
- 提供"继续播放"和"从头播放"两个选项
- ESC 键或点击遮罩默认为继续播放

**实现位置：**
- `/public/assets/js/features/resume-prompt.js` - 续播提示组件
- `/public/assets/js/app.js` - 集成到播放流程
- `/public/assets/css/immersive.css` - 弹窗样式

**显示条件：**
- 至少播放了 10 秒
- 剩余时间 > 30 秒（未播完）
- 当前集与保存的记录匹配

**交互特点：**
- 延迟 1 秒显示，避免加载时闪现
- 动画进入（缩放 + 淡入）
- 自动聚焦到"继续播放"按钮
- 移动端响应式布局（竖向排列按钮）

**示例文案：**
```
继续观看
上次看到 12:35（35%），要继续播放吗？

[从头播放]  [继续播放]
```

---

## 数据库迁移

### 运行迁移

```bash
# 确保数据库配置正确
node --env-file=.runtime.env scripts/migrate-playback-progress.js
```

### 迁移内容

为 `recent_plays` 表补齐两个进度字段：

| 字段 | 类型 | 默认值 |
| --- | --- | --- |
| `progress_seconds` | `DOUBLE NOT NULL` | `0` |
| `duration_seconds` | `DOUBLE NOT NULL` | `0` |

不新增进度索引：列表查询走 `(status, updated_at)`。字段类型、可空性、默认值的
完整约束与不兼容结构的处理方式见 `migrations/README.md`。

### 幂等性保证

- 脚本与服务启动时的 `recentPlayStore.initialize()` 共用命名锁
  `episode-player:recent-plays-schema`
- 已存在的兼容字段直接跳过；发现不兼容定义会一次性报告并退出，不会先补一半
- 注意：MySQL DDL 会隐式提交，不能用事务回滚

---

## API 变更

### PUT /api/recent-plays

**请求体新增字段：**
```json
{
  "detailUrl": "...",
  "dramaName": "...",
  "episodeIndex": 0,
  "progressSeconds": 125.5,    // 新增：播放进度（秒）
  "durationSeconds": 2700.0    // 新增：视频总时长（秒）
}
```

### GET /api/recent-plays

**响应体新增字段：**
```json
{
  "items": [
    {
      "id": "...",
      "dramaName": "...",
      "episodeTitle": "第1集",
      "progressSeconds": 125.5,    // 新增
      "durationSeconds": 2700.0,   // 新增
      "updatedAt": 1693900000000
    }
  ]
}
```

---

## 测试建议

### 手动测试流程

1. **音量记忆测试：**
   - 打开播放器，调整音量到 50%
   - 刷新页面
   - ✅ 确认音量恢复到 50%

2. **进度显示测试：**
   - 播放一集视频超过 30 秒
   - 打开最近播放列表
   - ✅ 确认显示进度条和时间文本

3. **进度保存测试：**
   - 播放视频 20 秒后关闭页面
   - 重新打开页面，查看最近播放
   - ✅ 确认进度已保存（约 20 秒）

4. **断点续播提示测试：**
   - 播放视频到 1 分钟位置
   - 切换到其他剧集或关闭页面
   - 重新打开该剧集
   - ✅ 确认显示"上次看到 1:00"的提示弹窗
   - 点击"继续播放"
   - ✅ 确认自动跳转到 1 分钟位置开始播放
   
5. **从头播放测试：**
   - 在续播提示中点击"从头播放"
   - ✅ 确认从 0:00 开始播放

6. **ESC 键测试：**
   - 触发续播提示
   - 按 ESC 键
   - ✅ 确认默认执行"继续播放"

7. **边界测试：**
   - 播放前 5 秒：不应保存进度，不显示续播提示
   - 播放最后 30 秒：不应显示续播提示
   - 短视频（< 10 秒）：不应保存进度

---

## 待实现功能（未来 Sprint）

### Sprint 3 - 自动播放优化
- [ ] 倒计时跳过功能（10 秒倒计时，可取消）
- [ ] 片源质量反馈

### Sprint 4 - 性能优化
- [ ] 虚拟滚动（长选集列表）
- [ ] 图片渐进加载
- [ ] 加载超时提示

### Sprint 5 - UI/UX 改进
- [ ] 加载骨架屏
- [ ] 手势操作（移动端）
- [ ] 响应式优化

### Sprint 6 - 通知系统
- [ ] 浏览器通知
- [ ] 更新提醒

---

## 技术细节

### 音量存储格式

```javascript
// 存储
localStorage.setItem('episode-player-volume', '0.5');
localStorage.setItem('episode-player-muted', 'true');

// 读取
const volume = parseFloat(localStorage.getItem('episode-player-volume'));
const muted = localStorage.getItem('episode-player-muted') === 'true';
```

### 进度条 CSS 变量

```css
.recent-progress-bar::before {
  width: var(--progress-width, 0%);  /* 由 JS 设置百分比 */
  background: linear-gradient(90deg, var(--wang-pink), var(--wang-pink-deep));
}
```

实际使用：
```javascript
progressBar.style.width = `${percentage}%`;
```

### 时间格式化

```javascript
function formatTime(seconds) {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

// 示例：
// formatTime(125) => "2:05"
// formatTime(3661) => "61:01"
```

---

## 已知限制

1. **播放进度精度：** 10 秒间隔，非实时保存
2. **短视频：** < 10 秒的视频不保存进度
3. **网络失败：** 进度保存失败时静默处理，不影响播放
4. **存储空间：** localStorage 有 5-10MB 限制（实际使用极小）

---

## 版本历史

- **v1.1 (2024-09-05):** Sprint 2 完成
  - 断点续播提示弹窗
  - 自动跳转到上次播放位置
  - "从头播放" 选项
  
- **v1.0 (2024-09-05):** Sprint 1 完成
  - 记忆音量
  - 播放进度显示
  - 自动保存进度
