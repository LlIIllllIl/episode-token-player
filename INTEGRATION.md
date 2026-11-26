# UI 性能与移动交互集成说明

## 已完成模块

### 1. 虚拟化选集列表 (`features/virtual-episode-list.js`)
**`mountVirtualEpisodeList(container, options)`**

- **参数**：
  - `list`: 选集容器 DOM 节点
  - `count`: 总集数
  - `createItem(index)`: 创建单集 DOM 节点
  - `updateItem(button, index)`: 更新已存在节点的状态
  - `onActivate(index)`: 点击/键盘激活回调
  - `activeIndex`: 初始活动集索引
  - `threshold`: 超过该集数才启用虚拟化（默认 100）
  - `overscan`: 视口外额外渲染的行数（默认 2）
  - `scrollElement`: 滚动容器（默认最近的 `.episode-body`）

- **返回**: `{ update(index), setActive(index), refresh({ reveal }), destroy() }`
  - `update(index)`: 刷新指定索引的状态（通过 `data-index` 定位，不依赖 DOM 顺序）
  - `setActive(index)`: 切换活动集并保持可见
  - `refresh({ reveal })`: 重新测量列数/行高，ResizeObserver 触发时自动调用
  - `destroy()`: 断开监听器

- **行为**：
  - 100+ 集自动启用虚拟化，按网格行回收 DOM
  - 键盘方向键、Home/End 在逻辑索引上导航，焦点保持但不触发播放
  - 响应 ResizeObserver 重新计算列数，保持当前集可见
  - 所有状态更新使用 `dataset.index`，切集时不会因 DOM 回收而更新错误的集

---

### 2. 触摸手势 (`features/touch-gestures.js`)

#### **`mountTouchGestures(playerElement, options)`**
- **参数**：
  - `playerElement`: 播放器 DOM 节点
  - `options.onSeek(nextTime, { delta, trigger })`: seek 回调，`delta` 为 ±10 秒
  - `options.threshold`: 水平滑动阈值（默认 48px）
  - `options.isEnabled()`: 启用判断函数

- **返回**: `{ destroy() }`

- **行为**：
  - 单指水平滑动 ±10 秒，仅非全屏时生效
  - 自动排除控制条、多指触摸、垂直滚动
  - 点击隔离：手势结束后 900ms 内抑制同位置的 click 事件

#### **`mountLongPress(root, options)`**
- **参数**：
  - `root`: 容器节点
  - `selector`: 目标选择器（如 `".episode-button"`）
  - `onLongPress(target, { clientX, clientY, originalEvent })`: 长按回调
  - `delay`: 长按阈值（默认 550ms）
  - `tolerance`: 移动容差（默认 12px）
  - `isEnabled(target, event)`: 启用判断

- **返回**: `{ cancel(), consume(target), destroy() }`

- **行为**：
  - 长按触发后，自动抑制后续的 click 和 contextmenu 事件
  - 多指、移动超容差或滚动时取消

#### **`mountPullToRefresh(root, options)`**
- **参数**：
  - `root`: 刷新容器
  - `onRefresh()`: 刷新回调
  - `threshold`: 下拉阈值（默认 84px）
  - `isEnabled()`: 启用判断
  - `scrollElement`: 滚动容器（默认自动查找 `.shell` 或 `document.scrollingElement`）
  - `onError(error)`: 错误处理

- **返回**: `{ destroy() }`

- **行为**：
  - 仅页面顶部单指下拉触发，排除嵌套滚动容器和多指
  - 默认使用 `.shell` 作为滚动参照，避免固定头部干扰

---

### 3. 上下文菜单 (`features/context-menu.js`)

#### **`mountContextMenu(root, options)`**
- **参数**：
  - `root`: 容器节点
  - `selector`: 触发选择器（如 `".episode-button[data-index]"`）
  - `getItems(button)`: 返回菜单项数组，每项 `{ label, disabled, run() }`
  - `isEnabled(target, event)`: 启用判断
  - `onMessage(text)`: 成功消息回调
  - `onError(error)`: 错误处理
  - `longPressDelay`: 长按延迟（可选，默认继承 `mountLongPress`）

- **返回**: `{ open(target, position), close({ restoreFocus }), destroy() }`

- **行为**：
  - 长按、右键、Shift+F10、ContextMenu 键触发
  - 方向键、Home/End 导航，Escape 关闭
  - 菜单打开时焦点移入，关闭后恢复到触发元素
  - 自动排除已禁用按钮和 `aria-busy="true"` 容器

#### **辅助导出**
- `safeActionUrl(value, base)`: 验证并返回 HTTP(S) URL
- `copyAddress(value, doc)`: 复制到剪贴板（兼容非 HTTPS）
- `shareEpisodeAddress({ url, title }, doc)`: 优先调用 Web Share API，失败时复制
- `createDeviceWatchedStore(win)`: 本地已看标记（localStorage，上限 2000 集）

---

### 4. 移动选集抽屉 (`features/episode-drawer.js`)

#### **`mountEpisodeDrawer(dom, options)`**
- **参数**：
  - `dom`: 包含 `dom.episodeList` 的对象，自动查找 `.playlist-card` 父容器
  - `options.mediaQuery`: 抽屉启用媒体查询（默认 `"(max-width: 639px), (max-height: 500px) and (pointer: coarse)"`）
  - `options.onOpen()`: 打开回调（可选）
  - `options.onClose()`: 关闭回调（可选）

- **返回**: `{ open(), close({ restoreFocus }), isOpen(), destroy() }`

- **行为**：
  - 原地移动 `.playlist-card`（不克隆，保留 ID、事件、虚拟滚动状态）
  - 桌面尺寸自动关闭并恢复内联显示
  - 抽屉打开时焦点移入关闭按钮，关闭后恢复到触发按钮或原焦点
  - 原生 `<dialog>` 模态，背景点击、Escape 关闭
  - `destroy()` 后完全移除抽屉和触发按钮，卡片恢复原位置

---

### 5. 播放器视图增强 (`views/player-view.js`)

#### **新增导出**
- **`supportsPlaybackProgress(episode)`**: 判断选集是否支持进度跟踪（HLS 或直接视频 URL）

#### **保留接口**
- `renderPlayback(dom, state, options)`: 
  - `options.startTime`: 起播时间（秒）
  - `options.onReady`: 播放器就绪回调（底层 `can-play` 事件透传）
  - `options.onError`: 播放器加载或播放失败回调（与 `onPlaybackError` 独立，见下）
  - `options.onMessage(text)`: 状态消息回调
  - `options.onWatchedChange({ episode, index, watched, detailUrl, sourceId })`: 已看标记变更回调
  - `options.onShareEpisode(episode, index, { detailUrl, sourceId, url })`: 分享回调（可选）
  - `options.getEpisodeShareUrl(episode, index)`: 返回分享 URL（可选）

#### **回调链说明**
- **`onPlaybackError(payload)`**: 播放失败时**必定**触发，payload 包含 `{ index, sourceId, episodeUrl, detailUrl, error, mediaUrl }`
  - 动态导入播放器失败时也会调用（`error` 为 import rejection，`mediaUrl` 为目标 URL）
- **`options.onError(error)`**: 仅在 `useUnifiedVideo` 内部的 `attachUnifiedSource` 错误时触发（播放器模块加载成功，但源附加失败）
  - 动态导入失败时**也会**调用，与 `onPlaybackError` 并列而非链式

#### **iframe 模式跟踪**
- 非同源 iframe 无法访问 `contentWindow.currentTime`，**不支持进度跟踪**
- 当前实现未使用 iframe（直接 Vidstack 或 `<video>`），同源 iframe 理论可访问但未测试

---

### 6. 搜索视图增强 (`views/search-view.js`)

#### **新增导出**
- **`renderSearchLoading(message = "正在加载…")`**: 展示搜索加载状态，返回清理函数
  - 调用后必须手动调用返回的 `cleanup()` 或在渲染搜索结果时自动清理

#### **行为**
- 封面图片渐进淡入（`opacity: 0 → 1`）
- 加载失败显示占位图标（剧集）、空状态背景（非 `<img>` 元素）
- 搜索卡片长按菜单：加入待看列表、复制地址（需主任务提供 `onAddToWatchlist` 等回调）

---

### 7. 样式增强 (`public/assets/css/enhancements.css`)

**独立样式表**，不修改 `main.css`。包含：
- 虚拟列表加载骨架屏
- 上下文菜单（深色背景、毛玻璃、弹跳动画）
- 选集抽屉（从底部滑入、原生 `<dialog>` 背景遮罩）
- 触摸手势视觉反馈（长按类名 `.has-long-press`、滑动类名 `.has-touch-seek`）
- 下拉刷新指示器
- 平板/横屏响应式（768px+ 双列选集、`max-height` 媒体查询避免强制全屏）
- 显式全屏控制按钮（`.player-fullscreen-action`，仅在用户点击时请求全屏）

---

## 测试结果

**离线行为测试**（`test/ui-enhancements.test.js`）：
- 覆盖真实 DOM 几何、ResizeObserver、键盘导航、虚拟化索引稳定性、长按/点击隔离、已看持久化、抽屉、播放器回调契约
- 需要 Playwright；未安装时该项整体跳过（带 `skip` 原因），不影响 `npm test` 其余部分

运行方式：

```bash
PLAYWRIGHT_MODULE=/path/to/node_modules/playwright \
  node --test --test-concurrency=1 test/ui-enhancements.test.js
```

**现有回归测试**（player-controls / player-memory / player-lazy-load / episode-nav）随 `npm test` 一起运行。

---

## 集成检查清单

1. **主 app.js**：
   - 在搜索结果渲染前调用 `supportsPlaybackProgress(episode)` 判断是否支持续播
   - `renderPlayback` 前决定续播选择逻辑（不再由 player-view 判断）
   - 传递 `onPlaybackError`、`onWatchedChange`、`onShareEpisode` 等回调
   - 可选挂载 `mountEpisodeDrawer(dom, { onOpen, onClose })`、`mountTouchGestures(dom.player, { onSeek })`

2. **版本同步**：修改任一前端模块后，所有 `import` 它的地方必须同步 bump `?v=`。
   `test/docs-consistency.test.js` 会校验同一模块在各 import 方之间的版本串一致，
   不一致直接失败。

3. **E2E 测试**：
   - 真实片源/HLS 回放（测试中已 mock）
   - 多集自动推进（现有 episode-nav 已覆盖）
   - 移动设备全屏行为（测试中已验证显式控制按钮，未验证 iOS 内联播放策略）

4. **CSS 加载**：
   - 确认 `enhancements.css` 在模板中引入（`<link>` 或动态注入）

---

## 已交付文件

- `public/assets/js/features/virtual-episode-list.js`
- `public/assets/js/features/touch-gestures.js`
- `public/assets/js/features/context-menu.js`
- `public/assets/js/features/episode-drawer.js`
- `public/assets/js/views/player-view.js`（增强）
- `public/assets/js/views/search-view.js`（增强）
- `public/assets/css/enhancements.css`（新增）
- `test/ui-enhancements.test.js`（新增，16 子测试）

**未修改**：app.js、templates、core/constants、services/unified-media-player.js、main.css

---

## 限制与注意事项

1. **iframe 回退**：采集接口返回非直链（既非 HLS 也非 MP4/WebM/MOV）时走 iframe 播放。
   此路径无法访问 `currentTime`，因此不支持进度跟踪与续播。
2. **真实网络**：测试中未拉取真实片源/数据库，E2E 需主任务验证。
3. **依赖**：未新增外部依赖，所有功能使用原生 Web API（ResizeObserver、IntersectionObserver、`<dialog>`、Web Share）。
4. **浏览器兼容**：
   - `<dialog>` 不支持时抽屉降级为内联显示
   - Web Share API 不支持时自动 fallback 到剪贴板复制
   - iOS Safari 已通过 webkit 全屏 API 检测（`webkitDisplayingFullscreen`）
5. **已看标记**：仅本地 localStorage，上限 2000 集，不同步到服务器。
6. **下拉刷新**：保守策略，仅页面顶部（`.shell` 或 `scrollingElement`）且排除嵌套滚动。

---

## 后续扩展接口（可选）

- `options.onAddToWatchlist(episode, index)`: 搜索卡片长按"加入待看"
- `refreshEpisodeLayout(dom)`: 手动触发虚拟列表重排（窗口 resize 已自动监听）
- `mountTouchGestures` 的 `onSeek` 回调可接管 Vidstack 的 seek 请求，实现自定义进度保存

---

**集成完成后请运行完整 E2E 套件验证真实浏览器行为。**
