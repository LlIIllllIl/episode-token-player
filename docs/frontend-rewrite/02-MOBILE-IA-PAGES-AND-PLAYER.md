# 02 · 移动端信息架构、核心页面与自研播放引擎规范

> 本篇详述移动端导航拓扑、每一核心页面的线框布局、交互状态机，以及完全脱离 legacy/Vidstack 的**自研移动端剧场播放引擎**设计。

---

## 1. 移动端路由与导航拓扑

采用 Hash 路由确保刷新不 404、兼容静态托管、支持浏览器/系统返回手势并保留各 Tab 滚动位置：

| 路由 Hash | 视图模块 | 底栏显示 | 说明 |
| :--- | :--- | :---: | :--- |
| `#/stage`（默认，兼容旧 `#/search` 自动重定向） | `StageHomeView` | 显示 | **星光大厅**：概念舞台 Hero + 快捷搜片 + 续播轨 + 动态精选 + 今日签入口 |
| `#/feed` | `IdolFeedView` | 显示 | **偶像动态流**：多偶像 Ins / X / 微博 独立信息流（详参第 04 篇） |
| `#/concert` | `ConcertHallView` | 显示 | **超话企划馆**：荧光棒/灯牌、倒计时、电子票工坊、弹幕墙与娱乐大厅（详参第 03 篇） |
| `#/library` | `LibraryView` | 显示 | **我的片单册**：继续观看 / 待看片单 / 收藏动态 / 纪念票根手账 |
| `#/play` | `PlayerView` | **隐藏** | **沉浸观影剧场**：全宽剧场播放器 + 选集面板 + 星光陪看席（顶栏返回原来源 Tab） |

### 全局 Chrome 布局（375px 移动端基准）

```text
┌─────────────────────────────────────┐ ← safe-area-inset-top
│ [✦ STARLIGHT ▾]        [AI] [设置]  │ ← 56px 极简毛玻璃顶栏（Era 唱片按钮 + AI 入口 + 更多/退出）
├─────────────────────────────────────┤
│                                     │
│           主视图滚动区域             │ ← 留足底部 padding: calc(var(--tabbar-height) + var(--safe-bottom) + 16px)
│                                     │
├─────────────────────────────────────┤
│  ✦星光厅   ◎动态流   ★企划馆   ▤片单 │ ← 64px + safe-area-inset-bottom 固定底部 Tab Bar
└─────────────────────────────────────┘
```

- **底部 Tab Bar 严格 4 项**（符合移动端 ≤5 项规范），全部为 `lucide-preact`/定制 SVG 图标 + 2–3 字中文标签，点击面积均 ≥ 64×48px；激活态底部呈现细香槟金星芒光点 + 主题高亮色。
- **AI 应援搭子快捷入口**：置于顶栏右侧（或在非播放页右下角可选微悬浮双宝光环按钮），当 `aiChatEnabled === false` 时平滑隐藏，不留残缺按钮。

---

## 2. 丝绒帷幕入场页（`AuthGateView`）

替代旧版白底卡片登录，打造 Taylor Swift / 星光盛典 VIP 后台通行证的入场仪式：

```text
┌─────────────────────────────────────┐
│       [✦ STARLIGHT ▾]               │ ← 游客也可提前切换 Era（如深夜护眼或画报日间）
│                                     │
│          · 0917 × 0327 ·            │ ← 细追踪英文/数字眉标
│        STARLIGHT SANCTUARY          │ ← Display Serif 居中大标
│           發發的放映室               │
│                                     │
│     ( 素龙粉光舱 )  ( 胖宝紫光舱 )    │ ← 双宝潮玩徽章座（轻呼吸悬浮，reduced-motion 静止）
│                                     │
│  ┌───────────────────────────────┐  │
│  │  BACKSTAGE PASS · 黎明换来什么  │  │ ← 丝绒卡片 + 细金线框
│  │  [ 请输入通行暗号        👁 ]  │  │ ← font-size: 16px，支持显示/隐藏切换
│  │  [     ✦ 检票入场 · ENTER    ] │  │ ← 烫金主按钮，提交中显示 spinner + 禁用
│  │  错误/限流状态提示区            │  │ ← aria-live="polite"
│  └───────────────────────────────┘  │
└─────────────────────────────────────┘
```

### 鉴权容错红线（沿袭 Phase 4 严格行为）
- 启动 `boot()` 读取 `localStorage` 中已存 token，调用 `GET /api/verify`：
  - `200 OK`：进入主站，拉取 `/api/idols`、`/api/recent-plays`、`/api/watchlist`，若有未读 `announcement` 则弹出 `UpdateAnnouncementModal`。
  - **`401 Unauthorized`**：清除本地 token，停留在入场页并提示「暗号已失效，请重新输入」。
  - **`429 Too Many Requests` 或网络超时/断网**：**严禁清除本地 token**，保留输入框回填值并提示「尝试过多/网络异常，请稍后重试」，点击按钮可直接重试。
- 首次通过校验成功时，在非纯净模式下触发 **检票打孔微动效 + 星芒粒子轻散**（≤ 300ms，不阻塞操作）。

---

## 3. Tab 1：星光大厅与搜片（`StageHomeView`）

采用「**概念舞台首屏 + 追剧极速直达**」双核结构，保证打开 App 一屏内即可搜索、续播、看动态摘要：

```text
┌─────────────────────────────────────┐
│ ┌─ HERO STAGE (高度约 210px) ─────┐ │
│ │ ROMANOVA × SANCTUARY · LIVE     │ │
│ │ 忙忙碌碌寻宝藏                   │ │ ← Display Serif + 柔和左右双聚光灯
│ │ [素龙舱]   距离 03.27 还有 XX 天 [胖宝舱] │ ← 点击双宝直接唤起对应 AI 聊天；长按/连点出彩蛋气泡
│ └─────────────────────────────────┘ │
│                                     │
│ ┌─────────────────────────────────┐ │
│ │ 🔍 搜剧名、演员，或输入 0917 暗号 │ │ ← 粘性搜索框（右侧内置「片源」设置 icon 按钮）
│ └─────────────────────────────────┘ │
│  最近搜索: [难哄 ×] [滤镜 ×] [清空]  │
│                                     │
│ ── 继续观看 ────────────── 全部 › ── │ ← 仅在有记录时展示；横向 snap 滑动卡
│ ┌──────────────────┐ ┌────────────┐ │
│ │ 剧名 · 第12集     │ │ 剧名 · 第3集│ │
│ │ ▓▓▓▓▓░░░ 24:10   │ │ ▓▓░░░░░    │ │
│ └──────────────────┘ └────────────┘ │
│                                     │
│ ── 偶像最新动态 ────────── 动态流 › ─ │ ← 1-2 条精简动态预览卡（点击直达 #/feed）
│ │ [IG] 汪苏泷 · 2小时前 · 罗曼城彩排…│
│                                     │
│ ── 今夜星光营业 ────────── 企划馆 › ─ │ ← 双列紧凑入口卡：今日应援签 + 荧光棒/电子票
│ ┌───────────────┐ ┌───────────────┐ │
│ │ ✦ 今日星光签   │ │ ✦ 演唱会企划   │ │
│ │ 撕开双宝寄语   │ │ 荧光棒·定制票  │ │
│ └───────────────┘ └───────────────┘ │
└─────────────────────────────────────┘
```

### 搜索结果态（同一视图原地切换，支持一键返回大厅）
- 输入并提交搜索词（或点击历史芯片/按签搜剧/AI 搜剧跳转）：
  - 若触发暗号彩蛋（`0917`、`0327`、`09170327`、`汪苏泷`、`林俊杰`、`十万伏特`、`圣所`、`罗曼城`、`jj20`、`miracle`、`双担`），在非纯净模式下触发星光粒子爆发 + 解锁 Vault 彩蛋，**同时正常执行影片搜索**。
  - 搜索中展示骨架屏（`SearchSkeletonList`），禁止整页空白闪烁。
  - 每条结果卡片包含：电影比例封面（`aspect-ratio: 2/3`，带首字丝绒优雅占位与加载失败兜底）、剧名、更新备注/片源标签、主演、简介 2 行截断、右上角一键「加入/移出待看」星标按钮（≥44×44px 热区）。
  - 支持**长按 500ms / 右键**呼出快捷底部菜单（`立即播放` / `加入或移出待看` / `复制片库地址`）。
  - 底部分页控件：上一页 / 省略号页码 / 下一页，翻页中加 `aria-busy` 禁用态。
  - 顶部保留「清空并返回大厅」操作。

---

## 4. 沉浸式观影剧场与自研播放引擎（`PlayerView` + `src/client/media/`）

本模块是应用核心生命线，**完全从零用 TypeScript 重写，彻底移除 Vidstack 与 `public/assets/js` 依赖，但 100% 继承并强化既有线上排坑成果**。

### 4.1 播放页面布局（移动端竖屏优先）

```text
┌─────────────────────────────────────┐
│ ← 返回   剧名（单行省略）    [☆待看] │ ← 极简顶栏
├─────────────────────────────────────┤
│ ┌─────────────────────────────────┐ │
│ │                                 │ │
│ │     16:9 剧场视频区 / iframe     │ │ ← 外框在非纯净模式下随应援情绪呈现细腻边缘星光晕
│ │     (自定义手势与极简控制覆盖层)   │ │
│ │                                 │ │
│ └─────────────────────────────────┘ │
├─────────────────────────────────────┤
│ 正在播放 · 第 12 集   [倍速 1.25×]   │ ← 剧集标题 + 快捷工具条
│ [上一集] [下一集] [+90s跳片头] [换源]│
│ ── 线路: [电影天堂·32集] [云播·32集] │ ← 横向可滑线路胶囊
├─────────────────────────────────────┤
│  [   选集剧场 (32)   |  ✦ 星光陪看席 ]│ ← 分段 Tab（纯净模式下隐藏陪看席）
├─────────────────────────────────────┤
│  选集：倒序/定位当前 + 分段虚拟网格    │
│  或 陪看席：值班搭子 + 4应援打Call +  │
│  双宝悄悄话流 + 高能时间点书签 +      │
│  打孔存票根 + 带着这集找TA聊          │
└─────────────────────────────────────┘
```

### 4.2 自研播放引擎架构（`src/client/media/`）

彻底替代旧 `unified-media-player.js` + 5 个 Vidstack vendor 目录，拆分为 6 个纯 TypeScript 模块：

1. **`hlsUrl.ts`**（零外部依赖）：
   - `isHlsUrl(rawUrl)`: 识别 `.m3u8` 路径或查询参数。
   - `getHlsMediaUrl(episode)`: 依次从 `mediaUrl`、包装 URL 的 `?url=`、`url` 提取真实 HLS 地址。
   - `isDirectPlayableVideo(url)`: 识别 `.m3u8`、`.mp4`、`.webm`、`.mov`、`.ogg`；否则判定为 `iframe` 模式。

2. **`hlsConfig.ts`**：
   - 三档缓冲策略（与经过线上验证的参数严格一致）：
     - `HLS_SAVE_DATA_BUFFER_CONFIG`（`navigator.connection.saveData` 或 `2g/3g`）：`maxBufferLength: 15`, `maxMaxBufferLength: 30`, `maxBufferSize: 16MB`, `backBufferLength: 10`, `frontBufferFlushThreshold: 15`。
     - `HLS_MOBILE_BUFFER_CONFIG`（`pointer: coarse` 或 `innerWidth <= 900`）：`maxBufferLength: 30`, `maxMaxBufferLength: 60`, `maxBufferSize: 32MB`, `backBufferLength: 15`, `frontBufferFlushThreshold: 30`。
     - `HLS_DESKTOP_BUFFER_CONFIG`：`maxBufferLength: 120`, `maxMaxBufferLength: 120`, `maxBufferSize: 128MB`, `backBufferLength: 30`, `frontBufferFlushThreshold: 120`。

3. **`hlsSeekRecovery.ts`（关键资产，必须 100% 保留行为并通过单测）**：
   - `createManagedMediaSourceSeekRecovery(hls)`: 针对 iOS 17.1+ Safari `ManagedMediaSource` 触发 `endstreaming` 后 `hls.js` 调用 `pauseBuffering()` 导致拖动卡死的根因，精确包装 `bufferController._onEndStreaming`、`hls.pauseBuffering`、`hls.resumeBuffering`，在用户触发 `seeking` 时同步 `resumeForSeek()` 恢复缓冲，同时绝不越权干扰主动暂停。
   - `createHlsSeekRecoveryMonitor(...)`: 三阶段自适应看门狗（`seekSettleMs: 250` → `initialStallMs: 8000` 触发 `startLoad(time)` → `restartGraceMs: 6000` 触发整源重挂 `reloadSource` → `reloadGraceMs: 12000` 报告 `HLS_SEEK_STALL` 供上层触发切源兜底）；含 `stallProbeMs: 1000` 低频停滞探针与 `fragGrantLimit: 3` 分片到达宽限续期，避免慢网络被误杀。

4. **`videoEngine.ts`**：
   - 仅当需要播放 `.m3u8` 且非纯原生模式时，执行 `const { default: Hls } = await import("hls.js")` 动态懒加载（**首屏零加载**）。
   - **平台策略矩阵**：
     - 若 `Hls.isSupported()`（桌面浏览器、Android Chrome、支持 MMS 的 iOS 17.1+ Safari）：使用 `hls.js` + `getHlsBufferConfig()` + `createManagedMediaSourceSeekRecovery()` + `createHlsSeekRecoveryMonitor()`。
     - 否则若 `video.canPlayType("application/vnd.apple.mpegurl")`（旧版 iOS Safari）：使用 `<video>` 原生 HLS 播放，保留基础 stall/error 监控与时间恢复。
     - MP4/WebM/MOV 直链：直接赋值给 `<video src>`。
     - 非直链：切换 `surfaceMode = "iframe"`，沙箱安全呈现 iframe 并禁用仅限直链的倍速/精确 seek 控件。
   - **移动端剧场手势（`TheaterControlsOverlay.tsx`）**：
     - 单击视频区：显隐自定义星光控制栏（3.5s 无操作自动收起）。
     - 左侧/右侧双击：后退/快进 `10s`，显示柔光图标反馈。
     - 长按视频区（≥ 400ms 且移动 < 10px）：临时 **2.0× 倍速播放**（顶部显示香槟金胶囊「2.0× 倍速播放中」），松手恢复原倍速。
     - 水平拖动进度条：实时预览目标时间戳，松手通过统一 `seekTo()` 触发 `resumeForSeek()` 与恢复监控。
     - 支持原生全屏（含 iOS `video.webkitEnterFullscreen()` 兼容！）与画中画（PiP）。
     - **严禁拦截系统边缘返回手势**（屏幕左右边缘 24px 留给 iOS/Android 系统返回）。

5. **`playbackFallback.ts` & `sourceQuality.ts`**：
   - 完整保留 `findDyttCloudFallback()`（电影天堂 m3u8 失败自动切云播）、`findMatchingEpisodeIndex()`（跨线路按集数/标题精准对齐集数）。
   - 完整保留 `createSourceQualitySession()`：真实播放满 30 秒上报 `PUT /api/source-metrics` `outcome: "success"`，终端错误上报 `"failure"`（每会话至多上报一次，拖动快进不计入播放时长）。

6. **进度同步、续播与连播生命周期（`stores/player.ts`）**：
   - 播放中节流上报 `PUT /api/recent-plays`（每 12 秒），在暂停、`visibilitychange: hidden`、`pagehide` 时强制 `keepalive: true` 保存。
   - 进度超过本集 65% 或手动点击「打孔存票根」时，自动在 `journal` 签发当日该集纪念票根（去重合并心情数）。
   - 存在有效断点（> 15s 且距结尾 > 30s）时显示轻量底部浮条 `ResumePrompt`（5 秒或手动点「从 xx:xx 续播」）。
   - 集末自动弹出 `AutoplayCountdown`（5 秒倒计时切下一集，可一键立即播或取消）。

---

## 5. 星光陪看席（`CompanionPanel`）

位于播放器下方 Tab 2（纯净模式下自动隐藏），增强追剧粉丝情感陪伴：
- **值班搭子选择**：`素龙` / `胖宝` / `双宝轮班`（多偶像模式下可扩展展示当前激活偶像的陪看态）。
- **四大应援打 Call 键**（采用定制 SVG 图标 + 计数）：
  1. **十万伏特（高能）** → 粉金星芒粒子 + 播放器边晕脉冲 + 记录高能时间点书签
  2. **续杯咖啡（发糖）** → 星海紫金火花 + 边晕脉冲 + 记录发糖时间点
  3. **喂片叶子（爆笑）** → 嫩叶粒子 + 咔嚓微音效 + 记录爆笑时间点
  4. **递纸巾（泪目）** → 柔紫微光 + 记录泪目时间点
  *(若为 iframe 源无法读取精确秒数，自动降级为本集心情贴纸并写入票根)*
- **双宝悄悄话实时流**：响应打 Call、切集、加载等待（>3s 安抚）、暂停（>12s 提醒），呈现简短有温度的台词。
- **高能时间点书签列表**：点击时间点一键跳回该秒数重温，支持单条删除。
- **双动作 CTA**：`打孔存票根`（签发/更新当前集纪念票根） + `带着这集找 TA 聊`（打开 AI 聊天并携带只读 `watchContext`）。
- 底部保留合规标识：`AI 应援搭子受公开舞台形象启发，非艺人本人或团队`。

---

## 6. Tab 4：我的片单与观影手账（`LibraryView`）

由旧版抽屉升级为独立一级页面，含 4 个分段 Tab：

1. **继续观看 (`recent`)**：服务端 `GET /api/recent-plays` 同步，显示进度条、集数、上次观看时间，支持一键续播、单条移除、全部清空（二次确认）。
2. **待看片单 (`watchlist`)**：服务端 `GET /api/watchlist` 同步，电影画报卡片列表，支持一键开播、移出、清空。
3. **收藏动态 (`saved-feed`)**：**新增**！汇集用户在动态信息流中点星收藏的偶像 Ins/X/微博 动态（存本机 `localStorage` 并支持随手账 JSON 一起备份/恢复），点击可展开大图或直接发给 AI 搭子聊。
4. **观影手账与烫金票根 (`journal`)**：
   - 顶部为**3D 倾角互动烫金纪念票根**轮播（左右滑动/按钮切换，支持编辑 ≤24 字纪念短评）。
   - **一键生成杂志风高清纪念票根海报（`750×1334` PNG）**：按需懒加载 `services/ticketPoster.ts`，根据当前 Era 渲染暗夜烫金或高定画报风格票根（仅绘制同源双宝立绘与矢量装饰，绝不跨域污染 Canvas）；在 iOS Safari 自动打开 `TicketPreviewSheet` 引导长按保存相册，桌面/安卓直接触发下载。
   - **双担端水统计 + Vault 徽章墙入口**（展示已点亮 `X / 12` 枚星章，点击打开完整 `TheVaultSheet`）。
   - **数据备份**：`导出手账 JSON` / `导入恢复` / `清空本机手账`（退出登录不清空本机手账）。

---

## 7. AI 应援搭子聊天（`MascotChatSheet`）

升级为全高移动端丝绒对话抽屉（`height: 92dvh`，圆角顶边，键盘弹起自适应 `visualViewport` 高度）：

- **模式切换分段条**：`素龙` | `胖宝` | `双宝同屏`（流式解析 `[素龙]:` / `[胖宝]:` 交替气泡，分别带对应粉/紫细边与独立朗读按钮）。
- **双上下文胶囊（新增动态联动）**：
  - `watchContext`：从播放页带入当前剧集与进度（可点击 `×` 解除）。
  - **`feedContext`（新增）**：从偶像动态流点击「找 TA 聊聊这条动态」时，顶部显示精简动态引用条（偶像名 + 平台标 + 摘要），并自动给出 2 条针对该动态的快捷开场问句，同时把清洗后的只读 `feedContext` 随 `/api/chat` 发往服务端。
- **富交互能力完整保留**：
  - 流式 SSE 接收 `delta` / `activity`（联网检索/绘图中状态胶囊）/ `image`（AI 生图大图预览）/ `results`（站内搜剧可点击卡片 + 翻页，点击直接关闭抽屉并跳播放/搜索）。
  - 图片附件：支持相册选择/粘贴，前端自动压缩至长边 ≤ 1568px JPEG（单张 ≤ 1MB，单条最多 4 张）。
  - **纯 DOM 安全 Markdown**：重写 `services/markdown.ts`（无 `innerHTML`）。
  - **浏览器本地语音朗读**：重写 `services/speech.ts`（分句 ≤120 字防 Chrome 15s 截断、监听 `voiceschanged`、仅手势触发兼容 iOS Safari、关闭/切角色立即停止）。
  - 对话记录按既有设计保持**内存态**（不持久化到 localStorage，刷新即清空，保障隐私与轻量）。

---

## 8. 次级抽屉与全局系统组件

- **Era 时代与灯光控台 (`EraConsoleSheet`)**：点击顶栏 `✦ STARLIGHT ▾` 展开。采用 **黑胶唱片/星盘式 4 档 Era 选择器**（`星光双星夜场` / `罗曼城·十万伏特` / `圣所·星海 JJ20` / `高定画报日间`），下方含：`纯净观影模式`开关、`聚光灯与粒子动效`开关、`舞台微音效`开关、`本机昵称`（默认 `發發`，≤16字）、以及连点控台标题 5 次的 Vault 隐藏彩蛋；底部提供「VOD 片源管理」「偶像与动态配置」「退出登录」次级入口。
- **VOD 片源管理 (`VodSourceSheet`)**：完整保留 `GET / PUT / DELETE /api/vod-sources` 增删改启停与优先级调整。
- **更新公告 (`UpdateAnnouncementModal`)**：鉴权后展示服务端 `announcement`，支持丝绒星光样式与本设备 Cookie 已读记录。
