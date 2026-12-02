# 00 · 总体架构与前端重写蓝图

> **项目名称**：發發的放映室 · Starlight Sanctuary（v3 移动端星光重写版）  
> **目标仓库**：`episode-token-player`  
> **文档受众**：执行开发 Agent（按本套规范逐阶段实现）与架构审计 Agent（按第 05 篇清单验收）  
> **配套文档**：
> - `00-OVERVIEW-AND-ARCHITECTURE.md`（本篇：愿景、技术栈、工程结构、边界约束）
> - `01-DESIGN-SYSTEM-AND-MOTION.md`（星光大赏视觉体系、4 套 Era 时代主题 Token、字体、动效与移动端规范）
> - `02-MOBILE-IA-PAGES-AND-PLAYER.md`（移动端信息架构、页面线框、自研播放内核与陪看/AI/片单规范）
> - `03-FAN-CONCERT-CAMPAIGN-AND-ENTERTAINMENT.md`（超话演唱会企划馆、虚拟荧光棒、电子票、弹幕墙与娱乐大厅规范）
> - `04-MULTI-IDOL-SOCIAL-FEED-SPEC.md`（可配置多偶像架构 + Ins/X/微博动态信息流前后端与 MySQL 契约）
> - `05-IMPLEMENTATION-ROADMAP-AND-AUDIT-CHECKLIST.md`（分阶段执行路线图、执行红线与审计验收矩阵）

---

## 1. 产品愿景与设计基因融合

本次重写将原有「暖纸手账风」观影工具，全面升级为 **移动端优先、演唱会星光大赏级视觉与粉丝向深度互动** 的私密双核平台——既保证**追剧搜片与播放体验零妥协、极速直达**，又提供**官网概念站级美学、独立多偶像社交动态信息流、超话演唱会企划体验与 AI 应援搭子**。

### 四大参考标杆的精准提炼

| 参考标杆 | 提取的核心设计语言与体验机制 | 在本项目的具体落点 |
| :--- | :--- | :--- |
| **Taylor Swift 官网** | **Era 时代宇宙切换**、高定衬线与现代无衬线混排、**The Vault 秘密金库**彩蛋机制、仪式感倒计时 | 顶栏 Era 唱片切换器（4 套时代宇宙实时切换全站光影与主题）、Vault 12 枚隐藏星章秘库、纪念日/巡演倒计时 |
| **李敏镐官网概念站** | 杂志大片式构图、光影层次与留白呼吸感、高质感画报陈列、精致的个人档案与动态浏览节奏 | 偶像动态流提供「时间轴 / 高定画报」双视图；卡片采用杂志级排版与细金线画框；剧集/票根呈现电影画报质感 |
| **天猫星光大赏** | 暗夜丝绒红毯/颁奖舞台、柔光聚光灯束、香槟金金属箔边框、流光微粒、星光热力打卡仪式感 | 默认暗夜黑紫丝绒主视觉 + 粉金/星海紫双侧聚光灯、金属箔高光按钮与 3D 倾角烫金票根、星光热力值与打榜仪式 |
| **超话演唱会企划** | 强粉丝归属感与现场参与感：虚拟荧光棒/应援灯海、定制巡演电子票、大屏弹幕应援、歌词挑战与每日签 | 独立「企划馆」一级频道：虚拟荧光棒 + 横屏 LED 滚动应援灯牌、3D 烫金门票工坊、大屏应援弹幕墙、歌词接龙、盲盒抽卡 |

### 默认多偶像体系（可配置扩展）

系统采用**可配置多偶像架构**，默认预置当前粉紫双担并保留全部情感资产，同时支持在后端/管理抽屉动态新增或编辑任意偶像（如 Taylor Swift、李敏镐等）：

1. **汪苏泷（`sulong`）**：企划吉祥物「素龙」（`sulong-mascot-v3.webp`）、生日 `09-17`、应援主题 `罗曼城 · 十万伏特（粉金）`、粉丝名 `小泷包`、投喂物 `嫩叶`、AI 角色 `sulong`。
2. **林俊杰（`pangbao`）**：企划吉祥物「胖宝」（`pangbao-mascot-v4.webp`）、生日 `03-27`、应援主题 `圣所 · JJ20（星海紫）`、粉丝名 `JM`、投喂物 `Miracle 咖啡`、AI 角色 `pangbao`。

> **吉祥物视觉融合策略**：双宝不再以“手绘漫画贴纸 + 粗黑描边”出现，而是升级为 **高定巡演潮玩吉祥物（Art Toy Mascots）**——安放在丝绒聚光灯徽章座、毛玻璃陈列舱与烫金票根印章中，赋予对应 Era 的边缘轮廓光（Rim Light），兼顾高级舞台质感与粉丝情感温度。

---

## 2. 技术栈与从零重写策略

按照确认方案，**前端工程彻底从零重写，全面移除对 `public/assets/js` 和 `public/assets/css` legacy 代码的一切依赖**；同时严格匹配移动端极速首屏与仓库既有构建/部署链路。

### 2.1 前端核心栈

| 层级 | 选型 | 选型理由 |
| :--- | :--- | :--- |
| **UI 框架与状态** | `Preact 11` + `@preact/signals` + `TypeScript 7 (strict)` | 已在 `package.json` 就位；运行体积极小（移动端冷启极快）；Signals 细粒度响应天然适配视频进度、倒计时、荧光棒节拍、SSE 流式输出，不触发整树重绘 |
| **构建工具** | `Vite 8` + `@preact/preset-vite` | 极速构建与 ESM 代码分割；产物输出至 `dist/client`，与 `server.js` 及 `scripts/deploy-txy.sh` 原生兼容 |
| **样式架构** | 原生 CSS Cascade Layers (`@layer reset, tokens, base, components, views, utilities`) + CSS Custom Properties | 零运行时 CSS-in-JS 开销；`[data-era="..."]` 切换 4 套时代主题做到 0ms 重排；原生支持 `env(safe-area-inset-*)`、`100dvh`、`backdrop-filter`、`prefers-reduced-motion` |
| **图标系统** | `lucide-preact`（需新增依赖） + 极简定制品牌 SVG 组件 | 严格遵循无 Emoji 结构图标规范；统一 `1.5px` 描边语言；Ins / X / 微博 / 荧光棒 / 星芒 / 嫩叶 / 咖啡使用统一尺寸定制 SVG |
| **视频播放内核** | `hls.js`（需新增依赖，**严格动态懒加载**） + 自研移动端剧场 `<video>` 控制器（`src/client/media/`） | **彻底摆脱 `public/assets/js/vendor/vidstack-*` 5 个历史 vendor 目录与 Shadow DOM 样式冲突**；保留 100% 经过线上验证的 iOS Safari `ManagedMediaSource` seek 恢复算法、移动端/省流分级缓冲、iframe 回退与片源质量上报 |
| **动效与特效** | CSS GPU 合成动效 (`transform`/`opacity`) + Web Animations API + 轻量 2D Canvas 星光/粒子引擎 | 移动端稳定 60fps，零大体积动效库负担；全链路尊重 `prefers-reduced-motion` 与「纯净观影模式」 |
| **音频与海报** | 原生 Web Audio API 合成舞台微音效 + 离屏 Canvas 2D（`750×1334` 烫金票根海报，动态按需加载） | 无外链音频/图片跨域风险，iOS Safari 兼容安全 |

### 2.2 需要新增与清理的依赖/配置

- **新增运行时依赖**：
  - `hls.js`（锁定 `^1.6.16`，与现有经过实测的 `ManagedMediaSource` 恢复逻辑完全兼容）
  - `lucide-preact`（图标库，按需 tree-shaking）
- **移除旧耦合**：
  - `vite.config.mts`：移除 `@legacy`、`@legacy-css`、`fscreen`、`lit-html`、`@floating-ui/*`、`media-captions` 全部别名，移除 `stripLegacyVersionQuery()` 与 `copyDecorImages()`。
  - `tsconfig.json`：移除 `@legacy/*` 和 `@legacy-css/*` path 映射。
  - **静态资源迁移**：将 `public/assets/img/decor/{sulong-mascot-v3,sulong-mascot-v3-sm,pangbao-mascot-v4,pangbao-mascot-v4-sm}.webp` 复制到 `src/client/static/assets/img/decor/`，由 Vite `publicDir` 原生托管。
  - **部署脚本与检查脚本兼容**：
    - `scripts/deploy-txy.sh` 远端检查执行 `npm run check:server && npm run check:client && npm run check:shell && test -f dist/client/index.html`。
    - 若彻底移除 `public/assets/js`，需同步将 `package.json` 的 `check:client` 改为检查新前端构建或空安全脚本（如 `node -e "console.log('client checked via tsc & vite build')"`），或归档清理 legacy 测试并确保 `npm run check && npm run build && npm test` 全绿。

---

## 3. 移动端优先策略与桌面端壳策略

依据需求确认（**主要面向移动端，精致打磨，桌面端大屏可忽略或最低优先级**）：

1. **主画布规格**：围绕 `360px – 430px` 竖屏移动设备（iPhone SE / iPhone 15 / 16 Pro Max / 主流安卓全面屏）精细排版。
2. **视口与安全区**：
   - 使用 `100dvh` / `min-height: 100dvh`，禁止用 `100vh` 造成 iOS Safari 地址栏遮挡。
   - 顶栏、底栏、全屏模态层与底部抽屉必须正确叠加 `env(safe-area-inset-top)` 与 `env(safe-area-inset-bottom)`。
   - `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />`（**禁止 `user-scalable=no`**，保障无障碍缩放）。
   - 输入框字号 **≥ 16px**，防止 iOS Safari 聚焦自动放大页面。
3. **桌面端优雅兜底（零额外开发成本）**：
   - 当视口宽度 `>= 520px` 时，页面主体居中限制在 `max-width: 460px`（`margin: 0 auto`）的「星光移动剧场框」内，左右两侧呈现柔和的暗夜聚光灯丝绒背景，框线采用 `1px solid var(--border-hairline)`。
   - 例外：视频进入原生全屏 / 网页全屏、以及「横屏 LED 应援灯牌」模式时，自动突破 `460px` 占满当前视口。
4. **单手拇指热区设计**：
   - 主导航置底（4 项 Tab Bar，固定高度 `64px + safe-area-inset-bottom`）。
   - 所有弹窗、选择器、管理面板在移动端均采用**底部抽屉（BottomSheet）**并支持下拉关闭手柄与遮罩点击关闭。
   - 所有可点击热区 **≥ 44×44px**，相邻可点击元素间距 **≥ 8px**。

---

## 4. 目标目录结构

### 4.1 前端全量重写目录 (`src/client/`)

```text
src/client/
├── index.html                        # 移动端 PWA 入口、主题色与离线友好字体配置
├── main.tsx                          # 应用挂载点与全局样式层导入
├── App.tsx                           # 根壳层、路由调度、全局遮罩与星光背景
├── vite-env.d.ts
├── static/                           # Vite publicDir，直接输出到 dist/client/
│   ├── favicon.svg
│   ├── manifest.webmanifest
│   └── assets/img/decor/             # 自托管吉祥物 WebP（脱离 legacy public/）
│       ├── sulong-mascot-v3.webp
│       ├── sulong-mascot-v3-sm.webp
│       ├── pangbao-mascot-v4.webp
│       └── pangbao-mascot-v4-sm.webp
├── types/                            # 纯 TypeScript 领域类型
│   ├── index.ts                      # 聚合导出
│   ├── auth.ts                       # 鉴权与公告类型
│   ├── catalog.ts                    # 搜片、片源、剧集、最近播放、待看类型
│   ├── idol.ts                       # 多偶像配置、Era 主题、里程碑类型
│   ├── feed.ts                       # Ins/X/微博动态流、订阅源、分页与管理类型
│   ├── fan.ts                        # 演唱会企划、荧光棒、弹幕、票根、徽章、游戏类型
│   └── chat.ts                       # AI 角色聊天、SSE 事件、watchContext & feedContext
├── config/                           # 静态默认配置与策划数据
│   ├── idols.ts                      # 默认双担偶像配置（汪苏泷/林俊杰）与扩展兜底
│   ├── eras.ts                       # 4 套 Era 时代元数据（starlight/romanova/sanctuary/editorial）
│   ├── fanContent.ts                 # 歌词库、每日签、盲盒剧风、歌词接龙题库、双宝相声库、12 徽章定义
│   └── mockFeed.ts                   # 高拟真多平台（Ins/X/微博）预置示例动态（降级与联调使用）
├── services/                         # 纯数据与基础设施层（无 UI 依赖）
│   ├── apiClient.ts                  # Bearer Token 请求器、超时控制、AbortSignal、错误处理
│   ├── storage.ts                    # 安全 localStorage 封装（隐私模式/配额异常零崩溃）
│   ├── markdown.ts                   # 纯 DOM 安全 Markdown 渲染器（严禁 innerHTML）
│   ├── speech.ts                     # Web Speech 分句朗读引擎（含 Chrome 15s 截断 & iOS 手势保护）
│   ├── soundEngine.ts                # Web Audio API 舞台微音效合成器
│   ├── haptics.ts                    # 触觉反馈封装（navigator.vibrate 安全降级）
│   └── ticketPoster.ts               # 动态懒加载的 750×1334 烫金杂志票根 Canvas 导出器
├── media/                            # 从零重写的独立视频播放引擎（无 legacy/vidstack 依赖）
│   ├── hlsUrl.ts                     # 纯字符串 .m3u8 判定与包装 URL 解包（不引入 hls.js）
│   ├── hlsConfig.ts                  # 桌面 / 移动 / 省流（saveData/2G/3G）三级缓冲配置
│   ├── hlsSeekRecovery.ts            # iOS Safari ManagedMediaSource seek 恢复与停滞看门狗
│   ├── playbackFallback.ts           # dytt 云播回退与跨片源剧集匹配算法
│   ├── sourceQuality.ts              # 30 秒有效播放/失败片源质量埋点（/api/source-metrics）
│   └── videoEngine.ts                # 统一播放控制器（动态加载 hls.js / 原生 HLS / MP4 / iframe）
├── stores/                           # @preact/signals 领域状态中心
│   ├── router.ts                     # Hash 路由（#/stage #/feed #/concert #/library #/play）+ 滚动记忆
│   ├── auth.ts                       # Token、/api/verify 引导、公告已读 Cookie、401/429 容错
│   ├── era.ts                        # Era 时代主题、纯净模式、灯效、音效、昵称、Vault 彩蛋
│   ├── idols.ts                      # 多偶像列表加载（/api/idols）、当前聚焦偶像、CRUD 同步
│   ├── feed.ts                       # 偶像动态流分页、筛选、双视图、本机点赞/收藏、管理与同步
│   ├── search.ts                     # 搜片状态、分页、搜索历史、暗号彩蛋触发
│   ├── library.ts                    # 最近播放、待看清单、VOD 片源同步与冲突序列化队列
│   ├── player.ts                     # 播放会话状态机、进度持久化、连播倒计时、续播提示、倍速
│   ├── companion.ts                  # 陪看值班搭子、4 种应援打 Call、氛围光效、剧集台词流
│   ├── journal.ts                    # 票根、高能书签、徽章解锁、抽卡图鉴、JSON 导入导出
│   ├── concert.ts                    # 荧光棒状态、LED 弹幕/灯牌、自定义倒计时、歌词游戏战绩
│   ├── chat.ts                       # AI 对话 SSE 流、图片压缩上传、watchContext & feedContext
│   └── ui.ts                         # 全局 Toast、ConfirmSheet、各 BottomSheet 开关状态
├── styles/                           # CSS Layers 模块化设计系统
│   ├── index.css                     # @layer 声明与有序导入
│   ├── reset.css                     # 现代移动端 Reset、100dvh、touch-action: manipulation
│   ├── tokens.css                    # 4 套 Era 完整语义 Token、字阶、间距、圆角、Z-Index、动效曲线
│   ├── surfaces.css                  # 聚光灯背景、丝绒噪点、香槟金细线、毛玻璃、烫金箔材质
│   ├── primitives.css                # Button / Pill / Card / Input / BottomSheet / Toast / Skeleton
│   ├── navigation.css                # TopBar / BottomTabBar / FloatingMascotDock
│   ├── stage.css                     # Auth Gate + StageHome + Search 视图样式
│   ├── feed.css                      # IdolFeed 时间轴 / 画报双视图 / Lightbox / 管理抽屉样式
│   ├── concert.css                   # 企划馆 / 荧光棒 / LED 横屏灯牌 / 3D 烫金门票 / 弹幕墙 / 游戏样式
│   ├── player.css                    # 自定义移动端剧场播放器 / 手势反馈 / 选集 / 陪看席样式
│   ├── library.css                   # 片单 / 收藏动态 / 观影手账 / Vault 徽章墙样式
│   └── chat.css                      # AI 应援搭子聊天抽屉 / 双宝同屏气泡样式
└── components/
    ├── icons/                        # 定制品牌 SVG（Starlight/Instagram/X/Weibo/Lightstick/Leaf/Coffee）
    ├── primitives/                   # Button, BottomSheet, ConfirmSheet, ToastHost, Skeleton, ErrorBoundary, FoilCard, ImageWithFallback
    ├── layout/                       # AppShell, StageBackdropCanvas, TopBar, BottomTabBar, EraConsoleSheet, FloatingCompanionOrb
    ├── auth/                         # AuthGateView（丝绒帷幕入场页）
    ├── stage/                        # StageHomeView, StageHero, SpotlightSearchBar, ContinueWatchingRail, FeedTeaserStrip, SearchResultsPanel, VodSourceSheet
    ├── feed/                         # IdolFeedView, IdolFilterRail, PlatformFilterBar, FeedTimelineCard, FeedLookbookCard, MediaLightbox, FeedManageSheet
    ├── concert/                      # ConcertHallView, LightstickStudio, LedBannerFullscreen, MilestoneCountdown, ConcertTicketForge, StarlightDanmakuWall, DailyOracleCard, EraGachaBox, MascotTreatsBar, LyricChallengeGame, TheVaultSheet
    ├── player/                       # PlayerView, TheaterVideoSurface, TheaterControlsOverlay, ResumePrompt, AutoplayCountdown, EpisodePanel, CompanionPanel
    ├── library/                      # LibraryView, RecentPlaysTab, WatchlistTab, SavedFeedTab, JournalTicketsTab, TicketPreviewSheet
    ├── chat/                         # MascotChatSheet, ChatMessageItem, ChatWatchContextPill, ChatFeedContextPill
    └── announcement/                 # UpdateAnnouncementModal
```

### 4.2 后端增量模块 (`src/server/`)

保持现有 Node.js 原生 HTTP + MySQL 架构风格，新增 3 个高内聚服务模块，不引入重型 Web 框架：

```text
src/server/
├── config.js                         # 新增 IDOL_FEED_* 环境变量（含可选 INGEST_TOKEN、MEDIA_PROXY_BASE、SYNC_TIMEOUT_MS）
├── app.js                            # 组装 idolStore、idolFeedStore、idolFeedSyncService 并注册 initialize()
├── http/api-handler.js               # 新增 /api/idols 与 /api/idol-feed/* 路由
└── services/
    ├── idol-store.js                 # MySQL `idols` 表管理 + 默认双担初始化种子 + 校验
    ├── idol-feed-store.js            # MySQL `idol_feed_posts` & `idol_feed_sources` 表管理 + 游标分页 + 幂等批量入库
    ├── idol-feed-sync.js             # RSS 2.0 / Atom / JSON Feed 解析与安全拉取器（含 SSRF 校验与超时控制）
    └── ai-chat-service.js            # 扩展可选只读 `feedContext`（与 `watchContext` 同级，100% 向后兼容）
```

---

## 5. 不可突破的工程红线

执行 Agent 在实现任何阶段时，必须遵守以下 8 条硬约束（验收时逐项核查）：

1. **零 Legacy 引用**：`src/client/` 内不得出现任何 `@legacy`、`@legacy-css` 或 `public/assets/` 的源码级导入；`vite.config.mts` 保持纯净。
2. **零外部播放器 CDN**：`hls.js` 必须通过本地 npm 打包且**仅在进入播放/预加载时动态 `import()`**，不得打入首屏入口 chunk。
3. **零 Emoji 结构图标**：导航栏、按钮、筛选器、状态标签、弹窗标题一律使用 `lucide-preact` 或 `components/icons/` 矢量 SVG，不得使用原生 Emoji 充当 UI 图标。
4. **零 `innerHTML` / XSS 风险**：AI 对话 Markdown、社交动态正文、用户弹幕、自定义昵称/短评均必须通过纯文本节点或安全 DOM 构建器渲染，外链一律校验 `http:` / `https:` 协议并附加 `rel="noopener noreferrer nofollow"`。
5. **零后端回归 + 文档同步**：现有全部 `/api/*` 契约与状态码（401 清除 token、429 保留 token）不可破坏；新增任何 `/api/*` 路由必须同步写入 `README.md` 的 API 概览表，确保 `test/docs-consistency.test.js` 持续通过。
6. **iOS Safari 铁律**：所有播放器 seek 恢复逻辑必须覆盖 `ManagedMediaSource` 暂停缓冲场景；所有输入控件 font-size ≥ 16px；语音朗读与 Web Audio 仅在用户手势调用栈内触发；离屏 Canvas 导出后立即置 `width = 0; height = 0` 释放显存。
7. **无外网代理友好**：字体使用离线优雅降级栈（不阻塞首屏渲染）；社交动态图片使用 `referrerPolicy="no-referrer"` + 可选代理前缀 + 优雅加载失败画报卡片降级，绝不出现裂图。
8. **完整测试与发布门禁**：每个 Milestone 结束必须通过 `npm run check && npm run build && npm test`，且保证 `scripts/deploy-txy.sh` 的检查命令可无痛运行。
