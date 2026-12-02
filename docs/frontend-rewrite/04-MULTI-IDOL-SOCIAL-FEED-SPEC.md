# 04 · 可配置多偶像架构与 Ins / X / 微博动态流前后端规范

> 本篇定义 **Tab 2「动态流」（`#/feed`）** 以及支撑它的 **可配置多偶像系统（Multi-Idol Registry）** 与 **社交动态聚合/存储后端接口**。  
> 设计充分考虑当前生产环境特征：**腾讯云国内节点、无常驻外网代理、MySQL 8/5.7 InnoDB、`PLAYER_TOKEN` 单口令私密站点**。

---

## 1. 数据链路全景（适配国内无代理服务器）

由于 Instagram 与 X 在中国大陆服务器无法直连，微博也存在严格 Cookie/风控限制，后端采用 **「统一存储中心 + 多源接入通道 + 前端无裂图降级」** 的四通道弹性架构：

```text
  [通道 1: 外部采集器 / GitHub Actions / n8n / Apify / 自建海外爬虫]
         │  POST /api/idol-feed/ingest (Bearer 或 X-Ingest-Token)
         ▼
  [通道 2: 可配置 RSSHub / Atom / JSON Feed 订阅源]
         │  POST /api/idol-feed/sync (含 SSRF 防护与超时控制)
         ▼
┌──────────────────────────────────────────────────────────┐
│  Node.js 后端 + MySQL (`idols`, `idol_feed_posts`, `idol_feed_sources`) │
└──────────────────────────────────────────────────────────┘
         ▲  POST /api/idol-feed/items (站内手动录入/贴链接快录)
         │  [通道 3: 站内「动态管理」抽屉人工精选]
         │
         │  GET /api/idol-feed (游标分页 + 偶像/平台/关键词筛选)
         ▼
  [前端 IdolFeedView] ── 只读取真实动态库；空库展示引导式空态，
                         不注入任何示例动态数据。
```

---

## 2. 数据库 Schema（MySQL DDL）

所有表在 `server.initialize()` 时通过 `CREATE TABLE IF NOT EXISTS` 自动建表，统一使用 `InnoDB` 与 `utf8mb4_unicode_ci`（完整支持 Emoji 与多语种字符）。

### 2.1 可配置偶像表 (`idols`)

```sql
CREATE TABLE IF NOT EXISTS idols (
  id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(80) NOT NULL,
  english_name VARCHAR(120) NOT NULL DEFAULT '',
  stage_title VARCHAR(120) NOT NULL DEFAULT '',
  fandom_name VARCHAR(60) NOT NULL DEFAULT '',
  mascot_name VARCHAR(60) NOT NULL DEFAULT '',
  mascot_avatar_url VARCHAR(500) NOT NULL DEFAULT '',
  ai_persona_id VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin DEFAULT NULL,
  birthday CHAR(5) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
  next_event_label VARCHAR(120) NOT NULL DEFAULT '',
  next_event_date VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
  theme_json JSON NOT NULL,
  social_accounts_json JSON NOT NULL,
  support_slogans_json JSON NOT NULL,
  favorite_treat_json JSON NOT NULL,
  sort_order INT NOT NULL DEFAULT 100,
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  created_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY idols_enabled_sort_idx (enabled, sort_order, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

**默认种子数据（仅当表为空时自动插入，不覆盖用户修改）**：
1. `id: "sulong"` — `name: "汪苏泷"`, `englishName: "Silence Wang"`, `stageTitle: "罗曼城 · 十万伏特主理人"`, `fandomName: "小泷包"`, `mascotName: "素龙"`, `mascotAvatarUrl: "/assets/img/decor/sulong-mascot-v3.webp"`, `aiPersonaId: "sulong"`, `birthday: "09-17"`, `theme: { accentColor: "#F05A97", accentSoft: "#FFD8E9", eraId: "romanova", eraName: "十万伏特 · 罗曼城", badgeText: "0917" }`, `socialAccounts: { instagram: { handle: "@silencetwang", url: "https://www.instagram.com/silencetwang/" }, x: { handle: "@SilenceWang", url: "https://x.com/search?q=%E6%B1%AA%E8%8B%8F%E6%B3%B7" }, weibo: { handle: "@汪苏泷", url: "https://weibo.com/u/1751675285" } }`, `favoriteTreat: { id: "leaf", label: "嫩叶" }`, `sortOrder: 10`。
2. `id: "pangbao"` — `name: "林俊杰"`, `englishName: "JJ Lin"`, `stageTitle: "圣所 · JJ20 星海引路人"`, `fandomName: "JM"`, `mascotName: "胖宝"`, `mascotAvatarUrl: "/assets/img/decor/pangbao-mascot-v4.webp"`, `aiPersonaId: "pangbao"`, `birthday: "03-27"`, `theme: { accentColor: "#A682F5", accentSoft: "#E9DCF6", eraId: "sanctuary", eraName: "圣所 · JJ20", badgeText: "0327" }`, `socialAccounts: { instagram: { handle: "@jjlin", url: "https://www.instagram.com/jjlin/" }, x: { handle: "@JJ_Lin", url: "https://x.com/JJ_Lin" }, weibo: { handle: "@林俊杰", url: "https://weibo.com/u/1195354434" } }`, `favoriteTreat: { id: "coffee", label: "Miracle 咖啡" }`, `sortOrder: 20`。

### 2.2 社交动态主表 (`idol_feed_posts`)

```sql
CREATE TABLE IF NOT EXISTS idol_feed_posts (
  id CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idol_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  platform ENUM('instagram', 'x', 'weibo') NOT NULL,
  external_post_id VARCHAR(160) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  author_handle VARCHAR(120) NOT NULL DEFAULT '',
  author_name VARCHAR(120) NOT NULL DEFAULT '',
  author_avatar_url VARCHAR(1024) NOT NULL DEFAULT '',
  text_content TEXT NOT NULL,
  media_json JSON NOT NULL,
  hashtags_json JSON NOT NULL,
  original_url VARCHAR(1024) NOT NULL DEFAULT '',
  location_label VARCHAR(120) NOT NULL DEFAULT '',
  like_count INT UNSIGNED DEFAULT NULL,
  comment_count INT UNSIGNED DEFAULT NULL,
  repost_count INT UNSIGNED DEFAULT NULL,
  is_pinned TINYINT(1) NOT NULL DEFAULT 0,
  source_kind ENUM('manual', 'webhook', 'rss') NOT NULL DEFAULT 'manual',
  published_at BIGINT UNSIGNED NOT NULL,
  fetched_at BIGINT UNSIGNED NOT NULL,
  created_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY idol_feed_dedup_uq (idol_id, platform, external_post_id),
  KEY idol_feed_timeline_idx (is_pinned, published_at, id),
  KEY idol_feed_idol_platform_idx (idol_id, platform, published_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

- `id` 计算规则：`sha256(`${idolId}:${platform}:${externalPostId}`)`（64 位十六进制 ASCII），天然幂等去重！
- `media_json` 数组结构：`Array<{ type: "image" | "video_cover"; url: string; thumbUrl?: string; width?: number; height?: number; alt?: string }>`（单条动态最多 9 项媒体）。

### 2.3 动态订阅源配置表 (`idol_feed_sources`)

```sql
CREATE TABLE IF NOT EXISTS idol_feed_sources (
  id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  idol_id VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  platform ENUM('instagram', 'x', 'weibo') NOT NULL,
  name VARCHAR(120) NOT NULL,
  feed_url VARCHAR(1024) NOT NULL,
  format ENUM('rss', 'atom', 'json') NOT NULL DEFAULT 'rss',
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  last_synced_at BIGINT UNSIGNED DEFAULT NULL,
  last_status VARCHAR(32) NOT NULL DEFAULT 'idle',
  last_error VARCHAR(300) NOT NULL DEFAULT '',
  created_at BIGINT UNSIGNED NOT NULL,
  updated_at BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (id),
  KEY idol_feed_sources_idol_idx (idol_id, platform, enabled)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
```

---

## 3. 后端 REST API 契约

> **鉴权规则**：除下方标注允许 `X-Ingest-Token` 的推送接口外，所有接口均受既有 `Authorization: Bearer <PLAYER_TOKEN>` 保护，返回安全头 `nosniff` / `no-store` / `no-referrer`。  
> **文档一致性红线**：实现后必须把以下所有新路由同步写入 `README.md` 的 API 概览表，确保 `test/docs-consistency.test.js` 通过！

### 3.1 多偶像管理接口

| 方法与路径 | 说明 | 请求体 / 查询参数 | 响应示例 |
| :--- | :--- | :--- | :--- |
| `GET /api/idols` | 获取所有配置偶像（按 `sortOrder` 排序） | 可选 `?includeDisabled=1` | `{ ok: true, items: IdolProfile[] }` |
| `PUT /api/idols` | 新增或更新一个偶像配置 | `IdolProfileInput`（含严格字段校验） | `{ ok: true, item: IdolProfile }` |
| `DELETE /api/idols/:id` | 删除指定偶像（禁止删除最后一个启用偶像，返回 400） | 路径参数 `:id` | `{ ok: true, removed: true }` |

### 3.2 社交动态流与采集接口

| 方法与路径 | 说明 | 请求体 / 查询参数 | 响应示例 |
| :--- | :--- | :--- | :--- |
| `GET /api/idol-feed` | 游标分页拉取动态流 | `?idolId=all\|<id>&platform=all\|instagram\|x\|weibo&q=<kw>&cursor=<base64>&limit=20`（limit 限制 1–50） | `{ ok: true, items: IdolFeedPost[], nextCursor: string \| null, totalStored: number }` |
| `POST /api/idol-feed/items` | 站内手动录入/更新单条动态 | `{ idolId, platform, textContent, media?, hashtags?, originalUrl?, locationLabel?, publishedAt?, isPinned?, externalPostId? }` | `{ ok: true, item: IdolFeedPost }` |
| `DELETE /api/idol-feed/items/:id` | 删除单条动态 | 路径参数 `:id`（64 位 hex） | `{ ok: true, removed: true }` |
| `POST /api/idol-feed/ingest` | 外部爬虫/Webhook 批量幂等写入 | `{ items: IngestPostInput[] }`（单次最多 50 条） | `{ ok: true, inserted: number, updated: number, skipped: number }` |
| `GET /api/idol-feed/sources` | 列出配置的 RSS/Atom/JSON 订阅源 | — | `{ ok: true, items: IdolFeedSource[] }` |
| `PUT /api/idol-feed/sources` | 新增或更新订阅源（含严格 SSRF URL 校验） | `{ id?, idolId, platform, name, feedUrl, format, enabled }` | `{ ok: true, item: IdolFeedSource }` |
| `DELETE /api/idol-feed/sources/:id` | 删除订阅源 | 路径参数 `:id` | `{ ok: true, removed: true }` |
| `POST /api/idol-feed/sync` | 触发服务端主动拉取已启用订阅源 | 可选 `{ sourceId?: string }`（单 IP 60s 内最多 6 次防刷） | `{ ok: true, results: Array<{ sourceId, status, fetched, upserted, error? }> }` |

### 3.3 环境变量扩展（`.runtime.env.example` & `src/server/config.js`）

```dotenv
# 可选：为外部爬虫/Webhook（POST /api/idol-feed/ingest）配置独立密钥；不设则复用 PLAYER_TOKEN
IDOL_FEED_INGEST_TOKEN=
# 可选：图片代理前缀（如自建 Cloudflare Worker: https://img-proxy.example.com/?url=），
# 配置后仅对非本站域名的 Ins/X 图片地址做安全拼接，便于国内移动端加载
IDOL_FEED_MEDIA_PROXY_BASE=
# 订阅源单次同步超时（毫秒），默认 15000
IDOL_FEED_SYNC_TIMEOUT_MS=15000
```

### 3.4 安全与防注入要求（后端强制）

1. **SSRF 严格防护（`idol-feed-sync.js` 与 `idol-feed-sources` 校验）**：
   - `feedUrl` 仅允许 `http:` / `https:`，禁止带凭据（`username`/`password`）。
   - 必须校验主机名**禁止** `localhost`、`127.0.0.0/8`、`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16`、`169.254.0.0/16`、`::1`、`fc00::/7`、`fe80::/10`、`*.local`、`*.internal`（含 DNS 解析后复检或在测试中可注入 resolver）。
   - 响应体大小上限 `2MB`，避免恶意大 XML/JSON 耗尽内存。
2. **HTML / XSS 清洗**：
   - 解析 RSS/Atom 描述时，剥离全部 HTML 标签并反转义基础实体，只保留纯文本 `textContent` 与经过协议白名单（`http:`/`https:`）校验的媒体 URL。
3. **独立 Ingest Token**：
   - 若配置了 `IDOL_FEED_INGEST_TOKEN`，`POST /api/idol-feed/ingest` 支持通过 `X-Ingest-Token` 或 `Authorization: Bearer` 验证（`safeCompare` 常量时间比对），与 `PLAYER_TOKEN` 隔离权限，防止外部脚本泄露主站观看口令！

### 3.5 AI 聊天接口可选扩展（`POST /api/chat`）

在 `src/server/services/ai-chat-service.js` 中，参照已有 `normalizeWatchContext` 的安全模式，新增可选只读字段 `feedContext`：
```ts
export interface ChatFeedContext {
  idolName: string;       // 清洗限长 40
  platform: "instagram" | "x" | "weibo";
  publishedAtText?: string; // 清洗限长 30
  excerpt: string;        // 清洗限长 240，去换行与控制字符
}
```
- 仅注入系统 `instructions` 供模型参考（例如：`用户正在浏览 ${idolName} 在 ${platform} 发布的一条动态摘要：${excerpt}`），**绝不写入 `chat_user_messages` 持久化表**，也不影响无 `feedContext` 的既有请求。

---

## 4. 前端 Tab 2：偶像动态信息流 UI 与交互规范（`IdolFeedView`）

### 4.1 移动端视图线框

```text
┌─────────────────────────────────────┐
│  IDOL FEED · 星光动态志   [▦画报] [⚙]│ ← 顶栏标题 + 时间轴/画报切换 + 管理/同步按钮
├─────────────────────────────────────┤
│  [ ✦ 全部 ] [ ○ 汪苏泷 ] [ ○ 林俊杰 ] │ ← 可横滑偶像头像胶囊栏（头像外圈为偶像应援色光环）
│  [全部平台] [IG] [X] [微博]          │ ← 平台矢量徽标筛选条 + 关键词搜索切换
├─────────────────────────────────────┤
│ ┌─ 动态卡片 (时间轴模式) ─────────┐ │
│ │ [头像] 汪苏泷 @silencetwang     │ │
│ │       [IG标] · 2小时前 · 置顶   │ │
│ │                                 │ │
│ │ 罗曼城彩排结束！十万伏特的能量    │ │ ← 正文（超过 4 行折叠，点击展开）
│ │ 已经准备好了 #十万伏特 #罗曼城   │ │ ← #话题 高亮胶囊，点击按话题筛选
│ │                                 │ │
│ │ ┌─────────────┬─────────────┐   │ │ ← 1图宽幅 / 2-4图宫格 / 多图横滑画廊
│ │ │   封面图 1   │   封面图 2   │   │ │   点击任意图打开全屏 Lightbox（双指/双击缩放）
│ │ └─────────────┴─────────────┘   │ │
│ │                                 │ │
│ │ [♥ 12.8k] [☆收藏] [💬聊这条] [↗]│ │ ← 互动底栏：本机点赞、收藏进手账、AI热聊、原帖外链
│ └─────────────────────────────────┘ │
└─────────────────────────────────────┘
```

### 4.2 双视图模式（李敏镐官网概念画报灵感）
1. **时间轴流（Timeline）**：经典高可读卡片流，突出图文完整阅读、话题筛选与互动操作，支持「加载更多」游标翻页与下拉/按钮刷新。
2. **高定画报流（Editorial Lookbook）**：双列瀑布/杂志画报网格（优先展示带图动态；纯文动态渲染为暗夜丝绒金边引语卡），底部压印极简衬线日期戳与平台印章，点击即弹出全屏杂志详情抽屉/Lightbox。

### 4.3 深度粉丝联动交互
1. **一键找 AI 素龙 / 胖宝聊这条动态**：
   - 点击卡片底部的「找 TA 聊」图标按钮（`MessageCircle`）：
   - 自动映射该动态所属偶像的 `aiPersonaId`（汪苏泷 → 素龙，林俊杰 → 胖宝，其他自定义偶像 → 双宝同屏），打开 `MascotChatSheet` 并顶部挂载只读 `feedContext` 引用卡 + 快捷提问芯片（例如「帮我解读一下这条动态的彩蛋」「这条好帅！陪我夸两句」）。
2. **收藏动态进手账**：
   - 点击「星标收藏」将整条动态快照存入本机 `savedFeedPosts`（最多 100 条），实时同步显示在「我的片单册 → 收藏动态」Tab，并累计解锁 Vault「追星手账家」星章。
3. **无裂图优雅降级（国内网络关键保障）**：
   - 所有动态图片均带 `loading="lazy" decoding="async" referrerPolicy="no-referrer"`。
   - 若图片受国内网络/防盗链加载失败（`onError`），**绝不展示浏览器默认裂图图标**；自动平滑替换为一张「杂志暗纹引语占位卡」（显示平台矢量标 + 偶像名 + 柔和渐变底 + 「前往原帖查看媒体 ↗」按钮）。

### 4.4 站内「动态与偶像管理」抽屉（`FeedManageSheet`）
点击动态页右上角设置图标展开，提供 3 个清爽 Tab（全部仅在已鉴权状态可用）：
1. **快速发布动态**：选择偶像、选择平台（Ins / X / 微博）、填入正文、粘贴图片链接（支持多行）、原帖链接、是否置顶 → 提交 `POST /api/idol-feed/items` 立即上墙！
2. **订阅源与一键同步**：新增/启停/删除 RSSHub/Atom/JSON 订阅源，点击「立即同步全部源」调用 `POST /api/idol-feed/sync` 并展示每条源的拉取结果；底部附带折叠式 **外部 Webhook 接入示例（`curl` / JSON 格式）** 方便用户自行挂接 GitHub Actions / n8n / Apify。
3. **多偶像配置管理**：查看现有偶像列表，支持编辑（如更新下次巡演日期与站名）或 **「+ 添加新偶像」**（填写姓名、英文名、应援主题色、生日 `MM-DD`、Ins/X/微博账号与口号），提交后全站动态流筛选器、倒计时与企划馆即时生效！

### 4.5 空库策略（No Mock Data）
动态流只展示 `GET /api/idol-feed` 返回的真实数据，不再内置或回退任何示例动态。`totalStored === 0` 时展示引导式空态，提示用户录入第一条动态或配置 RSS / Atom / JSON 订阅源；动态库非空但当前筛选无结果时，展示独立的筛选空态并提供「清除筛选」。首页动态小卡同样只读取真实动态，无数据时整段隐藏。
