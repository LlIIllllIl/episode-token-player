# 05 · 分阶段开发路线图、执行 Agent 指引与验收审计清单

> 本篇分为两部分：
> 1. **执行路线图（给执行 Agent）**：拆解为 7 个可独立编译、测试、提交的 Milestone（M0–M6），每个阶段目标清晰、依赖明确。
> 2. **审计验收矩阵（给架构审计 Agent）**：实现完成后，由规划/审计 Agent 逐项实测打分，所有 **P0 项必须 100% 通过**方可准予上线发布。

---

## 第一部分：执行 Agent 分阶段路线图（M0 → M6）

> **执行铁律**：
> - 严禁跳过前序 Milestone 的验证直接堆叠代码；每完成一个阶段，必须跑通该阶段指定的自检命令。
> - 严格遵守第 00–04 篇的全部设计 Token、API 契约、安全红线与零 Emoji 图标规范。
> - 任何前端样式修改必须在移动端视口（`375×812` 与 `430×932`）下验证无横向滚动条、无文字裁切、无安全区遮挡。

### Milestone M0 · 工程地基重置与静态资源迁移
**目标**：解除一切 legacy 前端耦合，建立干净的从零重写工程骨架。
- **改动清单**：
  1. 安装依赖：`npm install hls.js@^1.6.16 lucide-preact`。
  2. 复制 `public/assets/img/decor/{sulong-mascot-v3,sulong-mascot-v3-sm,pangbao-mascot-v4,pangbao-mascot-v4-sm}.webp` 至 `src/client/static/assets/img/decor/`。
  3. 重写 `vite.config.mts` 与 `tsconfig.json`：移除 `@legacy`、`@legacy-css` 及 5 个 vendor 别名、移除 `stripLegacyVersionQuery` 与 `copyDecorImages` 插件；配置 `build.rollupOptions.output.manualChunks` 确保 `hls.js` 独立拆包。
  4. 更新 `src/client/index.html` 与 `manifest.webmanifest`（`theme-color: #0B0812`，加载异步 `font-display: swap` 字体链接与系统高定回退栈）。
  5. 搭建 `src/client/styles/` 全部 CSS Layer 骨架与 `tokens.css`（完整落盘 4 套 Era Token）。
  6. 编写无依赖基础工具：`src/client/services/{apiClient,storage,markdown,speech,soundEngine,haptics}.ts` 及 `src/client/types/*`、`src/client/config/*`。
- **阶段门禁**：`npm run check:ts` 通过；确认 `grep -r "@legacy" src/client vite.config.mts tsconfig.json` 返回空。

### Milestone M1 · 后端多偶像与社交动态流服务（含文档与单测）
**目标**：完成后端全部增量接口，保持旧接口 100% 兼容。
- **改动清单**：
  1. 新增 `src/server/services/idol-store.js`（`idols` 表建表、双担种子初始化、严格校验与 CRUD）。
  2. 新增 `src/server/services/idol-feed-store.js`（`idol_feed_posts` & `idol_feed_sources` 建表、游标分页查询、单条与批量幂等入库、删除）。
  3. 新增 `src/server/services/idol-feed-sync.js`（RSS 2.0 / Atom / JSON Feed 解析、SSRF 防护、2MB 响应上限、HTML 清洗、媒体代理前缀重写）。
  4. 扩展 `src/server/config.js`、`.runtime.env.example`、`src/server/app.js`、`src/server/http/api-handler.js`（注册 `/api/idols*` 与 `/api/idol-feed*` 全部路由，支持 `IDOL_FEED_INGEST_TOKEN` 与同步限流）。
  5. 扩展 `src/server/services/ai-chat-service.js`：支持可选只读 `feedContext`（向后兼容）。
  6. 同步更新 `README.md` API 概览表。
  7. 新增后端单元测试：`test/idol-store.test.js`、`test/idol-feed-store.test.js`、`test/idol-feed-sync.test.js`（含 SSRF 拦截测试）、`test/idol-feed-api.test.js`。
- **阶段门禁**：`npm run check:server` 通过；新增后端测试 + 全部既有服务端测试 + `test/docs-consistency.test.js` 全部通过。

### Milestone M2 · 星光壳层、4 套 Era 切换与丝绒入场页
**目标**：完成应用骨架、视觉主题引擎、鉴权门禁与全局通用原语组件。
- **改动清单**：
  1. 实现基础原语：`components/icons/*`（定制矢量标）、`components/primitives/{Button,BottomSheet,ConfirmSheet,ToastHost,Skeleton,ErrorBoundary,FoilCard,ImageWithFallback}.tsx`。
  2. 实现状态：`stores/{router,auth,era,idols,ui}.ts`（兼容 `#/search` → `#/stage`；401 清除 token、429/断网保留 token）。
  3. 实现壳层：`components/layout/{AppShell,StageBackdropCanvas,TopBar,BottomTabBar,EraConsoleSheet,FloatingCompanionOrb}.tsx`。
  4. 实现 `components/auth/AuthGateView.tsx` 与 `components/announcement/UpdateAnnouncementModal.tsx`。
  5. 验证 4 套 Era（`starlight` / `romanova` / `sanctuary` / `editorial`）瞬时切换、`theme-color` 同步、`prefers-reduced-motion` 与纯净模式降级。
- **阶段门禁**：`npm run check:ts && npm run build` 通过；移动端 375px 下入场页与底栏无溢出。

### Milestone M3 · 星光大厅、搜片、片单手账与 VOD 片源管理
**目标**：打通核心找剧、搜片、待看、续播、片源管理与观影手账全链路。
- **改动清单**：
  1. 实现状态：`stores/{search,library,journal}.ts`（保留写入序列化队列与防并发竞争逻辑）。
  2. 实现 `components/stage/{StageHomeView,StageHero,SpotlightSearchBar,ContinueWatchingRail,FeedTeaserStrip,SearchResultsPanel,VodSourceSheet}.tsx`。
  3. 实现 `components/library/{LibraryView,RecentPlaysTab,WatchlistTab,SavedFeedTab,JournalTicketsTab,TicketPreviewSheet}.tsx`。
  4. 实现按需懒加载的 `services/ticketPoster.ts`（`750×1334` 暗夜烫金/画报双风格票根 Canvas，仅用同源素材，绘制后归零释放显存）。
- **阶段门禁**：搜索、分页、长按快捷菜单、待看切换、片源增删改、票根生成与 JSON 导入导出均可正常跑通。

### Milestone M4 · 自研移动端剧场播放引擎与星光陪看席
**目标**：彻底用纯 TypeScript 实现无 Vidstack 依赖的移动端剧场播放体验，零播放能力退化。
- **改动清单**：
  1. 实现 `src/client/media/{hlsUrl,hlsConfig,hlsSeekRecovery,playbackFallback,sourceQuality,videoEngine}.ts`。
  2. 实现 `stores/{player,companion}.ts`（进度节流 + `keepalive` 退后台保存、65% 自动签票、续播提示、5 秒自动连播、错误自动切云播）。
  3. 实现 `components/player/{PlayerView,TheaterVideoSurface,TheaterControlsOverlay,ResumePrompt,AutoplayCountdown,EpisodePanel,CompanionPanel}.tsx`（含双击 ±10s、长按 2× 倍速、iOS `webkitEnterFullscreen`、留出系统返回侧滑边缘、iframe 回退）。
  4. 新增播放引擎专项测试：`test/v3-hls-seek-recovery.test.js`、`test/v3-playback-fallback.test.js`、`test/v3-source-quality.test.js`。
- **阶段门禁**：构建产物确认 `hls.js` 被独立拆分为懒加载 chunk（不出现在入口 JS）；播放引擎单测 100% 通过。

### Milestone M5 · 偶像动态流 + 超话演唱会企划馆 + AI 应援搭子升级
**目标**：落地全部粉丝向王牌体验模块。
- **改动清单**：
  1. 实现 `stores/feed.ts` 与 `components/feed/{IdolFeedView,IdolFilterRail,PlatformFilterBar,FeedTimelineCard,FeedLookbookCard,MediaLightbox,FeedManageSheet}.tsx`（含时间轴/画报双视图、无裂图降级、真实数据空态、站内录入/订阅源/多偶像管理、点赞收藏与 AI 联动）。
  2. 实现 `stores/concert.ts` 与 `components/concert/{ConcertHallView,LightstickStudio,LedBannerFullscreen,MilestoneCountdown,ConcertTicketForge,StarlightDanmakuWall,DailyOracleCard,EraGachaBox,MascotTreatsBar,LyricChallengeGame,TheVaultSheet}.tsx`（3D 倾角反光电子票、90° 竖握横显 LED 灯牌、生日庆典态、歌词挑战与 12 枚 Vault 星章）。
  3. 实现 `stores/chat.ts` 与 `components/chat/{MascotChatSheet,ChatMessageItem,ChatWatchContextPill,ChatFeedContextPill}.tsx`（SSE 流式解析、`watchContext` + `feedContext`、图片压缩、纯 DOM Markdown、分句朗读 TTS）。
- **阶段门禁**：动态流双视图、收藏、AI 带动态热聊、荧光棒/LED 横屏灯牌、3D 门票导出、弹幕发射、每日签、盲盒、投喂与歌词小游戏全部端到端可用。

### Milestone M6 · 遗留测试迁移、构建瘦身与发布门禁收尾
**目标**：清理与旧前端耦合的冗余/冲突测试，补齐 v3 全面测试与移动端真实浏览器验证。
- **改动清单**：
  1. 评估与处理 `test/` 中强绑定旧 `src/client` DOM/CSS 或旧 `public/assets/js` 的测试文件：
     - 保留并确保全部后端测试通过；
     - 将旧前端客户端单测（如 `redesign-v2.test.js`、`fan-phase1/2-client.test.js`、`mobile-phase1..4.test.js`）全面迁移升级为覆盖 v3 架构的新测试套件（覆盖 Era 切换、Auth 401/429、动态流筛选与收藏、企划馆与 Vault 12 徽章、纯 DOM Markdown XSS 防护、Web Speech 分句、播放引擎恢复）。
  2. 若移除 `public/assets/js` 与旧版静态页，需同步调整 `package.json` 的 `check:client` 与 `src/server/config.js`（默认只服务 `dist/client`，确保 `scripts/deploy-txy.sh` 远端验证命令 100% 通过）——**如果暂保留 `public/` 作为历史归档则需保证 `check:client` 与 `docs-consistency.test.js` 依然通过**。
  3. 执行移动端真实渲染冒烟（`375×812` & `430×932`）：验证首屏加载、4 个一级 Tab 切换、Era 切换、搜索、进入播放页、打开动态流、打开企划馆、打开 AI 聊天无 console error、无水平滚动条、无布局遮挡。
  4. 最终门禁：`npm run check && npm run build && npm test` 全绿，核查 `dist/client` 包体。

---

## 第二部分：审计与验收矩阵（Audit & Acceptance Matrix）

> 当执行 Agent 完成开发后，交回本架构师进行审计验收。验收严格按以下清单逐项核验：
> - **P0（阻断项）**：任一项不通过即打回整改，禁止发布。
> - **P1（核心体验项）**：允许记录清单并要求闭环修复后放行。
> - **P2（锦上添花项）**：可作为后续迭代建议。

### A. 架构与工程健康度
| 编号 | 级别 | 审计项 | 验收标准与验证方式 |
| :--- | :---: | :--- | :--- |
| A1 | **P0** | 零 Legacy 依赖 | `src/client/`、`vite.config.mts`、`tsconfig.json` 中不存在 `@legacy`、`public/assets/` 引用 |
| A2 | **P0** | 构建与检查全绿 | `npm run check && npm run build && npm test` 退出码均为 `0`，零 TS 错误 |
| A3 | **P0** | 首屏包体与懒加载 | 入口 JS chunk（gzip）≤ `90KB`；`hls.js` 与 `ticketPoster` 必须拆为独立异步 chunk，首屏不请求 |
| A4 | **P0** | API 文档与路由一致 | `test/docs-consistency.test.js` 通过，`README.md` 完整记录全部 `/api/idols*` 与 `/api/idol-feed*` 路由 |
| A5 | **P1** | 部署脚本兼容 | `scripts/deploy-txy.sh` 中的检查指令（`check:server`, `check:client`, `check:shell`, `test -f dist/client/index.html`）可直接运行成功 |

### B. 安全与健壮性
| 编号 | 级别 | 审计项 | 验收标准与验证方式 |
| :--- | :---: | :--- | :--- |
| B1 | **P0** | 零 XSS / `innerHTML` | 全 `src/client/` 无 `dangerouslySetInnerHTML` 与 `innerHTML =`；Markdown/动态/弹幕对 `<script>` 与 `javascript:` 链接免疫 |
| B2 | **P0** | SSRF 防护 | `/api/idol-feed/sources` 与 `sync` 拒绝 `127.0.0.1`、`localhost`、`169.254.169.254`、`10.x`、`192.168.x`、`file://` 等非法地址 |
| B3 | **P0** | 鉴权边界正确 | 未授权访问新增接口一律 401；`boot()` 仅 401 清 token，429/网络错保留 token；`IDOL_FEED_INGEST_TOKEN` 使用常量时间比对 |
| B4 | **P1** | 存储异常兜底 | `localStorage` 抛 `SecurityError`/`QuotaExceededError` 时页面不崩溃，回退内存态正常运行 |

### C. 视觉工艺与移动端体验
| 编号 | 级别 | 审计项 | 验收标准与验证方式 |
| :--- | :---: | :--- | :--- |
| C1 | **P0** | 零 Emoji 结构图标 | 核查导航栏、按钮、筛选器、Tab、抽屉标题：零原生 Emoji 充当 UI 图标，统一 SVG 风格 |
| C2 | **P0** | 4 套 Era 主题对比度 | 逐一在 `starlight` / `romanova` / `sanctuary` / `editorial` 下审查截图：正文对比度 ≥ 4.5:1，日间画报态边框/卡片清晰分离，无暗字撞暗底 |
| C3 | **P0** | 移动端零横向溢出与安全区 | 在 `375×812`（iPhone SE/Mini）与 `430×932` 下检查所有页面：`scrollWidth <= innerWidth`，顶栏/底栏正确叠加 `safe-area-inset`，所有 `<input>` 字号 ≥ 16px |
| C4 | **P0** | 触控热区与无障碍 | 主要按钮与底栏项热区 ≥ 44×44px；图标按钮均有 `aria-label`；支持 `prefers-reduced-motion` |
| C5 | **P1** | 签名质感达标 | 视觉明显脱离“旧版手账漫画风”，呈现暗夜丝绒星光舞台 + 杂志衬线 + 烫金细线质感；双宝立绘自然融入陈列舱无生硬白底 |
| C6 | **P1** | 桌面端壳优雅兜底 | 桌面宽屏打开时居中锁定 `≤ 460px` 星光移动框，不拉伸变形；全屏视频与横屏灯牌可正常全屏 |

### D. 核心观影播放引擎
| 编号 | 级别 | 审计项 | 验收标准与验证方式 |
| :--- | :---: | :--- | :--- |
| D1 | **P0** | 搜片 → 播放 → 续播闭环 | 搜索、分页、选集、切源、待看同步、进度自动保存与退后台 `keepalive` 全部正常 |
| D2 | **P0** | Safari MMS Seek 恢复与看门狗 | `hlsSeekRecovery.ts` 单测完整覆盖 `endstreaming → pauseBuffering → seeking → resumeForSeek` 与三阶段恢复升级 |
| D3 | **P0** | 异常回退与片源上报 | `dytt` 云播回退、iframe 回退、30s 播放质量上报均正常工作，无死循环 |
| D4 | **P1** | 移动端剧场手势 | 单击显隐控条、左右双击 ±10s、长按 2× 倍速、跳过片头 +90s、连播倒计时、留出系统侧滑边缘 |

### E. 多偶像动态流、演唱会企划与 AI 搭子
| 编号 | 级别 | 审计项 | 验收标准与验证方式 |
| :--- | :---: | :--- | :--- |
| E1 | **P0** | 多偶像动态配置生效 | 默认预置汪苏泷 + 林俊杰；在管理抽屉新增第 3 位偶像并录入动态后，动态流筛选栏、倒计时与企划馆同步生效 |
| E2 | **P0** | 动态流核心功能与无裂图 | Ins/X/微博筛选、时间轴/画报双视图、大图 Lightbox、点赞、收藏进手账、图片加载失败优雅降级为杂志引语卡（零裂图）、空库展示引导式空态且禁止回退示例数据 |
| E3 | **P0** | 动态联动 AI 聊天 | 点击动态「找 TA 聊」正确带入对应角色与 `feedContext` 胶囊，SSE 流式对话、双宝同屏、站内搜剧卡与分句朗读正常 |
| E4 | **P0** | 企划馆四大核心玩法 | 里程碑倒计时（含自定义站次与生日庆典态）、荧光棒 4 模式 + 横屏 90° LED 灯牌、3D 倾角烫金电子票 + `750×1334` PNG 无跨域报错导出、星光弹幕墙发布与持久化 |
| E5 | **P1** | 娱乐大厅与 Vault 12 徽章 | 每日应援签翻牌搜剧、Era 盲盒抽卡与图鉴、双宝投喂/错喂彩蛋、歌词接龙挑战（≥20 题）、12 枚 Vault 徽章可正常解锁并支持 JSON 备份恢复 |
| E6 | **P1** | 纯净模式一致性 | 开启纯净模式后，粒子/自动动画/微音效静默，播放页陪看席自动收起回选集 |
