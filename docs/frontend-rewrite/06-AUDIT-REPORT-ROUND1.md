# 06 · 第一轮审计验收报告（Audit Round 1）

> **审计对象**：Claude Session `2068b007-3e87-46ae-a3b1-2f44e535205e` 交付物（工作区当前实现）  
> **审计基准**：`docs/frontend-rewrite/00` 至 `05` 全套规范与 A1–E6 验收矩阵  
> **审计手段**：静态代码审计、安全红线扫描、构建与包体核验、全量单测实跑（376/377 通过，0 失败）、本地 Mock 服务端 + 移动端真机视口实测（`375×812`、`430×932`、`1280×800`）与逐页视觉截图审查。

---

## 一、总体结论：**有条件暂缓放行（Conditional Hold）**

**亮点肯定**：
- **架构与工程质量非常扎实**：彻底清除 `@legacy` 与 `public/assets/` 前端耦合；零 `innerHTML` / `dangerouslySetInnerHTML`；零 Emoji 结构图标；`npm run check && npm run build && npm test`（含 `docs-consistency.test.js` 与自研 `hlsSeekRecovery` / `playbackFallback` / `sourceQuality` 单测）全绿。
- **包体控制优秀**：入口 `index.js` `34.61 kB` gzip + `framework` `9.03 kB` + `icons` `11.22 kB`（首屏 JS 远低于 90 kB 红线）；`hls.js`（`158.19 kB` gzip）、`ticketPoster`（`4.40 kB` gzip）及五大路由/抽屉均严格懒加载拆包，首屏实测零加载 `hls.js`。
- **移动端视觉完成度极高**：`375×812` 与 `430×932` 全页面 0 横向溢出，桌面端 `1280×800` 居中精确锁定 `460px`；Auth Gate、Starlight Gala、Editorial Daylight、动态流、企划馆、AI 对话的暗夜丝绒 + 杂志衬线 + 烫金质感高度贴合四大参考站。

**阻断原因**：发现 **2 项 P0 阻断缺陷**（安全鉴权绕过锁定 + 播放器控条卸载与重叠）及 **9 项 P1 核心缺陷**，需由执行 Agent 修复后提交第二轮复验放行。

---

## 二、A1–E6 验收矩阵逐项打分

| 编号 | 级别 | 审计项 | 状态 | 实测证据 / 问题索引 |
| :--- | :---: | :--- | :---: | :--- |
| A1 | P0 | 零 Legacy 依赖 | **PASS** | `src/client`、`vite.config.mts`、`tsconfig.json` 零命中 `@legacy` / `public/assets/` |
| A2 | P0 | 构建与检查全绿 | **PASS** | `npm run check`、`npm run build`、`npm test`（376 pass / 0 fail / 1 skip）全绿 |
| A3 | P0 | 首屏包体与懒加载 | **PASS** | 首屏 JS 合计 ~59 KB gzip ≤ 90 KB；`hls.js` 与 `ticketPoster` 独立异步 chunk |
| A4 | P0 | API 文档与路由一致 | **PASS** | `README.md` 已同步 11 条新路由，`test/docs-consistency.test.js` 通过 |
| A5 | P1 | 部署脚本兼容 | **PASS** | `check:server` / `check:client` / `check:shell` 与 `dist/client/index.html` 均兼容 |
| B1 | P0 | 零 XSS / `innerHTML` | **PASS** | 全 `src/client/` 零 `innerHTML` / `dangerouslySetInnerHTML`，纯 DOM Markdown 安全 |
| B2 | P0 | SSRF 防护 | **PASS** | 拦截内网 IPv4/IPv6/映射地址/保留域名，DNS 解析后复检，`redirect: "error"`，2MB 上限 |
| B3 | P0 | 鉴权边界正确 | **FAIL** | 见 **P0-1**（`X-Ingest-Token` 绕过防爆破锁定 + 不支持 Bearer 独立密钥）与 **P1-5**（游客态控台菜单泄漏） |
| B4 | P1 | 存储异常兜底 | **PASS** | `storage.ts` 完整 `try/catch` 兜底 |
| C1 | P0 | 零 Emoji 结构图标 | **PASS** | 全 `src/client/` Unicode Emoji 扫描 0 命中，统一 `lucide-preact` + 定制 SVG |
| C2 | P0 | 4 套 Era 主题对比度 | **PARTIAL** | 主视觉与日间画报对比度优秀；但见 **P1-8**（端水条粉紫写反 + 8–10px 超小字）与 **P1-9**（底栏/Toast 过透） |
| C3 | P0 | 移动端零横向溢出与安全区 | **PASS** | `375×812` & `430×932` 全部页面 `scrollWidth === innerWidth`，所有输入控件 `>= 16px` |
| C4 | P0 | 触控热区与无障碍 | **PASS** | 关键控件热区 ≥ 44px、`aria-label` 完备、`prefers-reduced-motion` 完整覆盖 |
| C5 | P1 | 签名质感达标 | **PARTIAL** | 整体惊艳，修复 **P0-2 / P1-8 / P1-9** 后可达发布级 |
| C6 | P1 | 桌面端壳优雅兜底 | **PASS** | `1280×800` 下 `.app-frame` 精确 `460px` 居中（`x = 410`） |
| D1 | P0 | 搜片 → 播放 → 续播闭环 | **PASS** | 完整打通且底栏在 `#/play` 正确隐藏 |
| D2 | P0 | Safari MMS Seek 恢复 | **PASS** | `hlsSeekRecovery.ts` 完整实现并监听 `timeupdate` + `time-update`，单测全过 |
| D3 | P0 | 异常回退与片源上报 | **PASS** | `playbackFallback.ts`、`sourceQuality.ts` 与 iframe 回退均已到位 |
| D4 | P1 | 移动端剧场手势与控条 | **FAIL** | 见 **P0-2**（`!seekable && !visible` 卸载点击层导致控条永久失灵 + 加载态/播放钮/进度条视觉重叠） |
| E1 | P0 | 多偶像动态配置生效 | **FAIL** | 见 **P1-3**（编辑已有偶像会清空 `mascotAvatarUrl` 与 `aiPersonaId`） |
| E2 | P0 | 动态流核心功能与无裂图 | **FAIL** | 见 **P1-1 / P1-2 / P1-6**（代理双 `url=`、RSS 默认 `now` 崩溃与 >50 条报错、筛选为空误切 Mock） |
| E3 | P0 | 动态联动 AI 聊天 | **PARTIAL** | `feedContext` 透传与胶囊 UI 完好，但见 **P1-4**（非 200 JSON 错被吞掉 + 图片压缩上限 8MB 与后端 1MB 冲突） |
| E4 | P0 | 企划馆四大核心玩法 | **PARTIAL** | 荧光棒/90° LED 灯牌/3D 电子票/弹幕墙均可用，见 **P1-7**（`YYYY-MM-DD` 巡演日期未解析、首页今日签跳转错 Tab） |
| E5 | P1 | 娱乐大厅与 Vault 12 徽章 | **PASS** | 12 枚徽章、22 题歌词挑战、12 张盲盒小卡、每日签、投喂均已实现 |
| E6 | P1 | 纯净模式一致性 | **PASS** | 开关联动 `is-quiet` 与陪看席自动退回选集 |

---

## 三、整改清单（按优先级交由执行 Agent 逐项修复）

### P0 · 阻断缺陷（必须全部修复）

#### P0-1 · `X-Ingest-Token` 鉴权绕过暴力破解锁定且未支持 Bearer 独立密钥
- **文件**：`src/server/http/api-handler.js`（L401–L436）
- **问题**：
  1. `POST /api/idol-feed/ingest` 携带错误 `X-Ingest-Token` 时直接 `sendJson(res, 401)` 返回，**完全绕过了 `authFailures` 15 分钟 IP 锁定**；未配置 `IDOL_FEED_INGEST_TOKEN` 时 `ingestSecret` 回退为 `PLAYER_TOKEN`，导致攻击者可无限爆破主站口令。
  2. 配置了独立 `IDOL_FEED_INGEST_TOKEN` 时，通过 `Authorization: Bearer <IDOL_FEED_INGEST_TOKEN>` 访问会被 L423 拒绝（与 04 篇 §3.4 约定不符）。
- **修复要求**：
  - 将 `authFailures.getRetryAfterSeconds(clientIp)` 检查前移到所有鉴权分支之前。
  - 对于 `isIngestRequest`：允许 `X-Ingest-Token` 或 `Authorization: Bearer` 匹配 `ingestSecret`（若未配置独立 `IDOL_FEED_INGEST_TOKEN` 则匹配 `playerToken`；若配置了独立密钥，建议同时允许 `playerToken` 或仅允许 `ingestSecret` 与 `playerToken` 且在文档明确）。任何错误凭证都必须调用 `authFailures.recordFailure(clientIp)`，达到阈值返回 `429 + retry-after`。
  - 在 `test/idol-feed-api.test.js` 补充爆破锁定与 Bearer 独立密钥单测。

#### P0-2 · 播放器控条在 `!seekable && !visible` 时卸载热区 + 缓冲/播放钮/进度条重叠
- **文件**：
  - `src/client/components/player/TheaterControlsOverlay.tsx`（L183–L185、L209–L223）
  - `src/client/components/player/TheaterVideoSurface.tsx`（L49–L63）
  - `src/client/styles/player.css`（L237–L342）
- **问题**：
  1. `if (!seekable && !visible) return null;` 会卸载 `.theater-hit-area`，一旦在 `!seekable` 期间控条自动隐藏，用户永远无法单击恢复控条。
  2. 实机 `375×812` 截图证实：加载态 `.theater-buffering`（`星幕加载中…`）、居中 `.theater-play-center` 与 `.theater-progress-row` 在 16:9 盒内重叠；且 `.theater-ui-top` / `.theater-ui-bottom` 在非全屏卡片内不必要地叠加了 `var(--safe-top)` / `var(--safe-bottom)`。
- **修复要求**：
  - 删除 `if (!seekable && !visible) return null;`，始终保持 `.theater-hit-area` 挂载。
  - `isBuffering.value` 为真时隐藏 `.theater-play-center`（仅展示 `.theater-buffering`）。
  - 非全屏模式下 `.theater-ui-top` / `.theater-ui-bottom` 取消 `var(--safe-top)` / `var(--safe-bottom)`，将 `.theater-ui-bottom` 收紧至不与中心 58px 播放钮重叠（例如 `padding: 10px 10px 6px`，中心播放钮略上移至 `top: 44%` 或在 `<= 240px` 高度时缩小至 `48px`），仅在全屏态（`:fullscreen` / 网页全屏）叠加安全区。

---

### P1 · 核心缺陷（需本轮一并闭环）

#### P1-1 · `rewriteMediaProxy` 拼接重复 `url=` 参数
- **文件**：`src/server/services/idol-feed-sync.js`（L389–L413）
- **问题**：当 `IDOL_FEED_MEDIA_PROXY_BASE=https://img-proxy.example.com/?url=` 时，L407 产出 `.../?url=url=https%3A%2F%2F...`；且未处理 `thumbUrl` 与避免重复代理。
- **修复要求**：封装单 URL 重写函数：`if (url.startsWith(base)) return url;`；`base.endsWith("=")` 时直接拼接 `${base}${encodeURIComponent(url)}`，否则 `${base}${joiner}url=${encodeURIComponent(url)}`；同时对 `url` 与 `thumbUrl` 生效，补充对应单测。

#### P1-2 · RSS/Atom/JSON 解析默认 `now` 参数崩溃 & 超 50 条同步失败
- **文件**：`src/server/services/idol-feed-sync.js`（L297、L326、L351、L494–L504）
- **问题**：默认参数写为 `now = Date.now()`（数字），却在函数内执行 `now()`；此外 RSS 上游返回 > 50 条时调用 `store.ingest(items)` 抛 400 导致整条订阅源同步失败。
- **修复要求**：默认参数统一改为 `now = Date.now`；`syncSource` 中对超过 50 条的结果按 50 条分批或截断 `.slice(0, 50)` 入库；补充单测覆盖无参数调用与 60 条 RSS 同步。

#### P1-3 · 编辑已有偶像丢失 `mascotAvatarUrl`、`aiPersonaId` 与 `theme.accentSoft`
- **文件**：`src/client/components/feed/FeedManageSheet.tsx`（L283–L309、L657）
- **问题**：编辑汪苏泷/林俊杰后保存，未透传既有 `mascotAvatarUrl`、`aiPersonaId`、`theme.accentSoft`，覆盖后立绘和 AI 单聊映射永久丢失；另 L657 `badgeText` `maxLength={20}` 超出后端上限 `16`。
- **修复要求**：编辑已有偶像时完整保留 `mascotAvatarUrl`、`aiPersonaId`、`theme.accentSoft`（最好同时开放可选头像链接输入）；`badgeText` `maxLength` 改为 `16`。

#### P1-4 · `/api/chat` 非 200 错误被吞掉 & 前端图片压缩上限超后端 1MB
- **文件**：`src/client/stores/chat.ts`（L54、L315–L318、L470–L477）、`src/client/services/imageProcessor.ts`（L4、L65–L68）
- **问题**：`apiRequest(..., { rawResponse: true })` 返回 400/429/503 JSON 时未检查 `response.ok` 直接进 `consumeSse`，导致真实错误文案丢失；前端图片允许 `2048px / 8MB`，而后端 `ai-chat-service.js` 严格限单张 `1MB`（`1024 * 1024`）。
- **修复要求**：在 `consumeSse` 前检查 `if (!response.ok)`，读取 JSON `message` 抛出；将 `imageProcessor.ts` `MAX_DIMENSION` 改为 `1568`，单张目标字符数上限对齐后端 `1024 * 1024`（超限时自动降 quality 如 `0.82 → 0.68 → 0.55` 重压后再校验）。

#### P1-5 · 游客态「星光时代控台」暴露已登录管理项与退出按钮
- **文件**：`src/client/components/layout/EraConsoleSheet.tsx`（L209–L248）
- **问题**：未登录游客点击登录页顶栏打开控台时，仍展示「VOD 片源管理」「偶像与动态配置」「退出放映室」。
- **修复要求**：读取 `authStatus.value === "authenticated"`，游客态隐藏上述三项，展示轻量提示「登录后即可管理片源、偶像阵容与同步动态」。

#### P1-6 · 真实动态库非空时，筛选结果为空误回退为 Mock 示例动态
- **文件**：`src/server/services/idol-feed-store.js`（L550–L577）、`src/client/stores/feed.ts`（L81–L97、L405）
- **问题**：后端 `totalStored` 套用了当前筛选条件，前端 `feedUsingPreview` 又以 `feedPosts.value.length === 0` 判断，导致有真实微博动态时点 IG 筛选反而展示假示例动态；另 `resetFeed` 未调用 `registerSessionReset(resetFeed)`。
- **修复要求**：`totalStored` 始终返回 `SELECT COUNT(*) FROM idol_feed_posts` 全局存储数；`feedUsingPreview` 仅在 `feedMode === "mock" || (feedMode === "auto" && feedLoaded && feedTotalStored === 0)` 时为真；注册 `registerSessionReset(resetFeed)`。

#### P1-7 · 首页「今日星光签」跳转落错子 Tab & `nextEventDate` 未支持 `YYYY-MM-DD`
- **文件**：`src/client/components/stage/StageHomeView.tsx`（L49–L61）、`src/client/stores/concert.ts`（L133–L161）
- **问题**：点击首页「今日星光签」停在 `live` Tab 而非 `arcade`；`nextEventDate` 填 `2026-12-20` 时被 `parseMonthDay` 丢弃。
- **修复要求**：点击「今日星光签」前调用 `setConcertTab("arcade")`；`concert.ts` 兼容解析 `YYYY-MM-DD` 与 `MM-DD` 两种格式。

#### P1-8 · 手账「双担端水条」粉紫配色写反 + 多处 8–10px 超小字 + 衬线统计数字歧义
- **文件**：`src/client/styles/library.css`（L12、L60、L93、L879–L925）、`src/client/styles/concert.css`（L994–L1024）
- **问题**：`.journal-balance-sulong` 用了紫色 `--accent-secondary`、`.journal-balance-pangbao` 用了粉色 `--accent-primary`（与 素龙粉 / 胖宝紫 相反）；多处可读文案小至 `8px–10px`；统计数字使用衬线字体导致 `1` 酷似罗马数字 `I`。
- **修复要求**：对调 `.journal-balance-sulong` 与 `.journal-balance-pangbao` 的主题色；可读说明字号统一 ≥ `11px`（眉标）/ ≥ `12px`（正文/注释）；统计数字强制 `font-family: var(--font-mono); font-variant-numeric: tabular-nums`。

#### P1-9 · 移动端视觉通透度与排版微瑕
- **文件**：`src/client/styles/navigation.css`、`src/client/styles/primitives.css`、`src/client/styles/feed.css`、`src/client/styles/concert.css`
- **修复要求**：
  1. 提高 `.tabbar` 底部导航不透明度至 `rgba(..., 0.92–0.95)`，防止滚动内容透字干扰导航图标。
  2. 提高 `.toast` 实底不透明度与清晰边框，保证在模态抽屉打开时依然清晰可读。
  3. `IdolFeedView` 眉标避免在 `375px` 孤立断行出 `× 0327`。
  4. `DailyOracleCard` 主签文加 `text-wrap: balance`，消除单字孤行。

---

### P2 · 顺手优化（建议一并打磨）
1. `src/server/services/idol-feed-store.js:575`：分页查询改为 `LIMIT safeLimit + 1`，精准判断 `hasMore` 避免边界多余空请求。
2. `src/client/stores/feed.ts:196`：`openFeedChat` 同步触发 `feed-collector` 徽章条件（对齐 03 篇「收藏 ≥ 3 条或发给 AI 热聊」定义），`FeedTimelineCard` 对 `originalUrl` 增加前端 `http/https` 安全协议二次校验。
3. `src/client/components/layout/EraConsoleSheet.tsx:61`：连点 5 次控台标题彩蛋可直接打开 `TheVaultSheet` 或触发 `star-code` 彩蛋记录。
