# 星光放映室 · Episode Token Player

一个带口令门禁保护的个人追剧、多偶像动态聚合与应援互动全栈 Web 应用。

项目前端采用 **Preact 11 + Signals + TypeScript + Vite 8** 构建（支持移动端手账视图与桌面/宽屏自适应布局，含顶栏导航、分栏动态流与双栏剧场播放器），后端基于零框架的 **Node.js 原生 HTTP 服务 + MySQL** 实现。服务端负责口令鉴权、多片源并行聚合搜剧、数据持久化、动态订阅同步、防盗链图床签名代理与 AI 应援对话流式转发；**视频流默认由浏览器直连播放，仅微博 RSS 视频经签名代理按需中转**。

---

## 核心功能

### 1. 星光厅（`#/stage`）与星光剧场播放页（`#/play`）
- **多源聚合搜剧**：并发查询已启用的采集片源并支持公开站补索引，按片源历史质量自动排序。
- **片源动态管理**：内置片源管理面板，支持在线新增、编辑、排序、启停和删除采集源。
- **自适应播放器**：使用原生 `<video>` 搭配按需懒加载的 `hls.js`（`1.6.16`）解析 HLS/m3u8 流，无法直连时自动降级到 iframe 线路兜底；支持自适应宽卡片选集、自动连播下一集、异常自动切源与客户端片源质量指标上报（`/api/source-metrics`）。
- **播放断点持久化**：最近播放记录与精确到小数秒的播放进度（`progressSeconds` / `durationSeconds`）持久化在 MySQL，支持自动补齐缺失封面。

### 2. 星光动态志（`#/feed`）
- **多偶像 / 多平台聚合**：支持自定义偶像档案，聚合微博、B 站、YouTube、X、Instagram 5 个平台的动态；提供时间轴与画报双视图、按偶像/平台/关键词筛选，以及浏览器本地收藏。
- **安全富文本与内联媒体**：动态正文、话题标签与链接均采用纯 DOM 构建（零 `innerHTML`）；YouTube、B 站链接及微博 RSS 签名代理视频均支持单实例内联播放。
- **多元采集方式**：
  - 支持外部爬虫 / 自动化工具通过 Webhook 批量推送（`POST /api/idol-feed/ingest`，可配置独立 `IDOL_FEED_INGEST_TOKEN`）；
  - 支持新增、编辑、启停与删除 RSS / Atom / JSON Feed 订阅源并自动同步（含 30 天图文动态窗口，支持通过内网白名单对接自建 RSSHub；删除订阅源时在同一 MySQL 事务内级联清理该源同步的动态）；
  - 动态流卡片优先展示订阅源配置的名称，而非偶像名，便于区分同一偶像的多个来源。
- **内建防盗链图床与微博视频代理**：
  - `GET /api/idol-feed/media-proxy` 采用 HMAC-SHA256 确定性签名与严格图床域名白名单（微博、B 站、Instagram、X、YouTube 图床），在接口响应层透明重写外链图片地址而不篡改数据库原值，自动注入合法 `Referer` 与浏览器 `User-Agent`，彻底解决微博/B 站外链防盗链裂图问题。
  - `GET /api/idol-feed/video-proxy` 针对微博 RSS 视频提供独立 HMAC 签名与按需流式 `Range` / `206` 代理：自动向对应订阅源刷新最新视频直链并做内存 TTL 缓存与并发去重，在站内原生 `<video>` 直接播放（不修改数据库原值，也保留原帖跳转兜底）。

### 3. 超话演唱会企划馆（`#/concert`）与我的片单册（`#/library`）
- **演唱会互动企划**：演唱会/活动倒计时（默认留空，支持自定义站次并精确到分钟倒计时，随时增删）、互动荧光棒、全屏 LED 应援灯牌、3D 烫金电子票与海报图导出、每日星光签、歌词接龙，以及 **The Vault**（12 枚收藏星章）。
- **片单与手账管理**：集中管理继续观看、待看片单与动态收藏夹，支持本地手账和票根数据的 JSON 导入与导出。

### 4. AI 应援搭子（素龙 & 胖宝）
- **双模式对话**：支持与单角色对话或开启「双宝小剧场」，通过 SSE 流式返回回复与心跳保活。
- **OpenAI Responses API 与工具调用**：对接 `POST {AI_BASE_URL}/responses`，默认启用 `web_search`（联网检索）、`image_generation`（画图）与 `drama_search`（站内搜剧，返回结果卡片并可一键跳回搜剧）。
- **多模态与语音**：支持上传图片（客户端自动压缩至最长边 1568px / 1MB 以内）与基于浏览器 Web Speech API 的本地语音朗读。
- **隐私边界**：对话上下文仅保存在浏览器内存中（刷新即清空）；后端会将本次新增的用户文本写入 `chat_user_messages` 用于审计（写入失败会中止本次对话），不保存图片内容和模型回复。

### 5. 主题系统与更新公告
- **4 套 Era 主题**：内置**奶油手账**（`editorial`）、**樱粉漫画刊**（`romanova`）、**雾面黑胶**（`starlight`）、**圣所星海**（`sanctuary`）四套完整配色与排版，支持纯净模式与主题控制台实时切换。
- **版本更新公告**：支持在 MySQL `update_announcements` 表发布公告，用户验证口令后按公告 ID 自动提示一次。

---

## 技术栈与架构

| 层级 | 技术选型 | 说明 |
| --- | --- | --- |
| 前端应用 | Preact 11、@preact/signals、TypeScript、Vite 8 | 构建产物输出至 `dist/client/`，响应式适配移动端手账与桌面宽屏（最大 1280px / 播放页 1480px 双栏剧场） |
| 图标与播放 | `lucide-preact`、原生 `<video>`、`hls.js` 1.6.16 | `hls.js` 动态按需加载，不阻塞首屏；异常自动切源或降级 iframe |
| 后端服务 | Node.js（>= 18，CommonJS 原生 `http` 模块） | 零外部 Web 框架，内置静态资源缓存、SSE 流式转发与优雅关闭 |
| 数据存储 | MySQL（`mysql2/promise` 连接池） | 启动时自动建表与幂等补列，关键结构升级使用 MySQL 命名锁防并发冲突 |
| 前端回退 | `public/` 静态目录 | 存在 `dist/client/index.html` 时默认启用构建版；设 `FRONTEND_MODE=legacy` 可切回旧版 |

---

## 目录结构

```text
.
├── server.js                      # 服务入口：加载 .runtime.env、启动监听与优雅关闭
├── vite.config.mts                # Vite 构建配置（输入 src/client，输出 dist/client）
├── tsconfig.json                  # TypeScript 类型检查配置
├── .runtime.env.example           # 运行时环境变量模板（真实配置保存为 .runtime.env）
├── src/
│   ├── client/                    # V3.5 Preact + TypeScript 前端源码
│   │   ├── App.tsx                # 根组件、路由分发与懒加载弹窗/视图
│   │   ├── components/            # 视图与弹窗组件（auth/stage/feed/concert/library/player/chat/layout/announcement/primitives/icons）
│   │   ├── config/                # Era 主题、偶像预设与应援内容配置
│   │   ├── media/                 # HLS 配置、起播/寻址恢复、切源兜底与视频引擎
│   │   ├── services/              # API 客户端、SSE、安全富文本、Markdown、图片压缩、本地语音、票根海报
│   │   ├── stores/                # 基于 @preact/signals 的状态管理
│   │   ├── styles/                # Era / 恒暗舞台设计令牌与按路由懒加载拆包的样式表
│   │   └── types/ & utils/        # TypeScript 类型与通用工具
│   └── server/                    # Node.js 后端源码
│       ├── app.js                 # 服务装配、MySQL 初始化、静态与 API 路由分发
│       ├── config.js              # 环境变量解析与严格启动校验
│       ├── http/                  # API 路由处理器、静态资源服务、JSON 解析与访问日志
│       ├── services/              # 片库检索、片源质量、动态流/同步/图床与微博视频代理、AI 对话、各 MySQL Store
│       └── utils/                 # 口令常时比对、详情地址规范化、HTML 解析与局域网地址探测
├── public/                        # Legacy 经典版前端静态资源（FRONTEND_MODE=legacy 时启用）
├── migrations/                    # 独立数据库迁移说明与 SQL 参考（如播放进度字段迁移）
├── scripts/                       # 订阅源定时同步（sync-idol-feed.sh）、日志回填、进度迁移与验证脚本
├── deploy/                        # 生产运维配置模板（logrotate/ 日志轮转、systemd/ 定时同步服务）
└── test/                          # 基于 node:test 的服务端、前端逻辑、安全与文档一致性测试套件
```

---

## 快速开始

### 1. 环境要求
- **Node.js**：>= 18（推荐 20 LTS 或更高版本）
- **MySQL**：8.0 / 8.4（需支持 `JSON` 字段与 `utf8mb4`）

### 2. 安装依赖

```bash
npm install
```

### 3. 准备 MySQL 数据库

先在 MySQL 中创建数据库与专用账号：

```sql
CREATE DATABASE IF NOT EXISTS episode_player
  DEFAULT CHARACTER SET utf8mb4
  DEFAULT COLLATE utf8mb4_unicode_ci;

CREATE USER IF NOT EXISTS 'episode_player'@'127.0.0.1'
  IDENTIFIED BY '改成你的数据库强密码';

GRANT ALL PRIVILEGES ON episode_player.* TO 'episode_player'@'127.0.0.1';
FLUSH PRIVILEGES;
```

服务启动时会自动创建并维护以下 12 张核心数据表（已存在表自动幂等补列，无需手工初始化）：

| 数据表 | 用途 |
| --- | --- |
| `recent_plays` | 最近播放记录与断点进度（支持软删除与剧名唯一索引） |
| `watchlist_items` | 待看片单 |
| `vod_api_sources` / `vod_api_registry_meta` | 采集片源配置与元数据 |
| `source_quality_metrics` / `source_quality_sessions` | 片源播放成功率、起播耗时统计与去重会话 |
| `idols` | 多偶像档案配置 |
| `idol_feed_posts` / `idol_feed_sources` | 偶像动态条目与 RSS/Atom/JSON 订阅源（动态通过 `source_id` 关联，删除源时级联清理） |
| `chat_user_messages` | AI 聊天用户文本审计记录 |
| `update_announcements` | 前端版本更新公告 |
| `access_logs` | HTTP 访问日志（与 `logs/access.log` 双写） |

> 如果是从不含进度字段的早期历史库升级，可先参考 [migrations/README.md](migrations/README.md) 执行幂等迁移脚本。Node.js 20.6+ 可直接使用 `node --env-file=.runtime.env scripts/migrate-playback-progress.js`；Node.js 18 需先导出 `MYSQL_*` 环境变量，再执行 `node scripts/migrate-playback-progress.js`。

### 4. 配置 `.runtime.env`

复制模板文件并填入真实口令与数据库凭据：

```bash
cp .runtime.env.example .runtime.env
```

`server.js` 启动时优先通过 `dotenv` 加载项目根目录的 `.runtime.env`（已存在的系统环境变量优先，不会被覆盖）；若远端环境暂未安装 `dotenv`，在 Node.js 20.12+/22 下会自动回退到内置 `process.loadEnvFile` 或直接沿用 systemd `EnvironmentFile`。**切勿将 `.runtime.env` 提交到代码仓库**。

最小可运行配置只需设置：

```dotenv
PLAYER_TOKEN=改成高强度随机访问口令
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=episode_player
MYSQL_PASSWORD=改成你的数据库强密码
MYSQL_DATABASE=episode_player
```

### 5. 本地开发与构建启动

**开发模式**（终端 1 启动后端并匹配 `vite.config.mts` 中 `/api` 代理端口 `4174`，终端 2 启动 Vite 热更新开发服务器）：

```bash
PORT=4174 npm start
npm run dev:client
```

**生产模式**（构建前端产物并由 Node.js 统一提供服务）：

```bash
npm run build
npm start
```

默认监听 `http://0.0.0.0:3000`（可通过 `HOST` / `PORT` 调整）。

### 6. 检查与测试

```bash
npm run check         # 依次执行服务端语法、legacy 前端语法、TypeScript 类型与 Shell 脚本检查
npm test              # 运行全量 node:test 测试套件（含 API、安全、SSRF、前端逻辑与文档路由一致性校验）
```

也可按需执行单项检查：`npm run check:server`、`npm run check:client`、`npm run check:ts`、`npm run check:shell`。

---

## 核心模块配置指南

### 多偶像动态流、自建 RSSHub 与防盗链图床代理

1. **订阅源同步与 SSRF 防护**
   - 订阅源支持标准 RSS 2.0、Atom 与 JSON Feed，单次同步默认抓取最近 30 天内的图文动态。
   - 可在动态管理面板新增、编辑、启停与删除订阅源；修改名称后动态流卡片会立即使用新的订阅源名称展示。
   - 同步器内置严格的 SSRF 校验：默认拦截所有回环、私网与链路本地地址，并会对重定向链路逐跳复验 DNS 解析结果。
   - 如需对接同机或内网自建的 RSSHub（例如监听在 `127.0.0.1:1200`），可在 `.runtime.env` 中显式配置白名单：
     ```dotenv
     IDOL_FEED_ALLOWED_PRIVATE_HOSTS=127.0.0.1:1200,localhost:1200
     ```
   - 无论如何配置白名单，云厂商元数据地址（如 `169.254.169.254`）、链路本地地址与多播地址均会被永久硬拦截。
   - 删除订阅源（`DELETE /api/idol-feed/sources/:id`）时，后端会在同一数据库事务内同时清理该订阅源同步进来的全部动态，并返回 `removedPosts` 清理数量。

2. **内建防盗链图片代理（开箱即用）**
   - 微博（`sinaimg.cn` / `sinaimg.com`）、B 站（`hdslb.com` / `biliimg.com`）等图床对外部页面存在严格的 `Referer` 与 `User-Agent` 防盗链校验，浏览器直接加载外链会出现 403 裂图。
   - 后端默认启用 `/api/idol-feed/media-proxy`：在 `GET /api/idol-feed` 返回响应时，对命中白名单（`sinaimg.cn`、`sinaimg.com`、`hdslb.com`、`biliimg.com`、`cdninstagram.com`、`fbcdn.net`、`pbs.twimg.com`、`ytimg.com`）的图片地址自动附带基于 `PLAYER_TOKEN` 派生的 HMAC-SHA256 确定性签名，**不修改 MySQL 原始图片地址**，存量动态也会立即生效。
   - 代理接口拒绝非图片响应、拒绝 `image/svg+xml`、限制单图最大 10MB、限制重定向次数并逐跳防 SSRF；微博图片自动派生 `orj480`（列表缩略图），点开灯箱自动加载原图（支持缩略图占位与相邻预加载），同时内置 L1 内存热缓存 + L2 本地磁盘 LRU 缓存（默认 `tmp/media-cache`，512MB / 7 天）并支持 `ETag` / `304` 协商缓存与 7 天浏览器缓存。
   - 若你部署了独立的外部图片反代，可设置 `IDOL_FEED_MEDIA_PROXY_BASE`（如 `https://img-proxy.example.com/?url=`）优先使用外部代理。

3. **外部 Webhook 推送**
   - 外部采集脚本可调用 `POST /api/idol-feed/ingest` 批量推送（单次最多 50 条）。
   - 建议单独配置 `IDOL_FEED_INGEST_TOKEN`，并通过 `X-Ingest-Token` 请求头鉴权；未配置时自动兼容复用 `PLAYER_TOKEN`。

### AI 应援搭子（OpenAI Responses API）

- 同时设置 `AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL` 三项即可启用；三项全部留空则关闭 AI 功能；只填部分会拒绝启动。
- `AI_BASE_URL` 可填到 `/v1` 或完整的 `/responses` 地址，后端统一请求 `POST {AI_BASE_URL}/responses`。
- `AI_TOOLS` 默认启用 `web_search,image_generation,drama_search`，留空可关闭全部工具。
- `AI_REASONING_EFFORT` 支持 `none | minimal | low | medium | high | xhigh | max`（默认 `xhigh`），显式设空则不下发 `reasoning` 参数。
- `AI_REQUEST_TIMEOUT_MS` 为**空闲超时**（默认 60 秒）：只要上游持续输出数据就不会中断；同时由 `AI_HEARTBEAT_MS`（默认 15 秒）定时发送 SSE 心跳注释行，防止反向代理断连。

### 发布版本更新公告

直接向 `update_announcements` 表插入一条 `is_active = 1` 的记录即可，前端在用户验证口令时读取最新一条并按 `id` 在本地去重提示：

```sql
INSERT INTO update_announcements (id, label, title, summary, items, is_active, published_at, updated_at)
VALUES (
  '2026-12-03-feed-proxy',
  '星光动态志升级',
  '微博与 B 站图床现已支持防盗链自动代理',
  '本次更新修复了动态流外链图床裂图、删源残留动态以及话题标签解析问题。',
  JSON_ARRAY(
    '新增签名图片代理，微博与 B 站原图可直接稳定加载',
    '删除 RSS 订阅源时自动事务级联清理对应历史动态',
    '优化移动端星光厅布局与弹窗反馈层级'
  ),
  1,
  UNIX_TIMESTAMP() * 1000,
  UNIX_TIMESTAMP() * 1000
);
```

### 访问日志与历史回填

- 每次 HTTP 请求默认同时写入本地 JSONL 文件（`logs/access.log`）与 MySQL `access_logs` 表，可通过 `ACCESS_LOG_ENABLED` / `ACCESS_LOG_DB_ENABLED` 分别控制开关。
- 如需把历史 `logs/access.log` 文件回填导入 MySQL：
  ```bash
  npm run access-logs:backfill
  ```

---

## API 概览

**鉴权说明**：
- `GET /api/health` 无需鉴权，用于容器/监控探活。
- `GET /api/idol-feed/media-proxy` 与 `GET /api/idol-feed/video-proxy` 无需 Bearer 口令（`<img>` / `<video>` 无法携带请求头），改由 URL 中的 `sig` 参数执行各自独立上下文的 HMAC-SHA256 签名校验。
- `POST /api/idol-feed/ingest` 支持 `X-Ingest-Token`（优先校验 `IDOL_FEED_INGEST_TOKEN`）或主站 `Authorization: Bearer <PLAYER_TOKEN>`。
- 其余全部 `/api/*` 接口均需携带 `Authorization: Bearer <PLAYER_TOKEN>`，且所有鉴权入口共享基于客户端 IP 的失败防爆破锁定机制。

```text
GET /api/health                                                          # 服务健康检查（无需鉴权）
GET /api/verify                                                          # 验证口令，返回当前更新公告与 AI 开关
GET /api/search?wd=剧名[&page=1][&pageUrl=...]                           # 多片源并行聚合搜剧（含公开站补索引）
GET /api/import?detailUrl=详情页URL&sourceId=片源ID[&dramaName=剧名]      # 解析剧集详情与全部播放线路

GET /api/recent-plays                                                    # 读取最近播放与断点进度（自动补齐缺失封面）
PUT /api/recent-plays                                                    # 新增或更新最近播放记录与秒级进度
DELETE /api/recent-plays/:id                                             # 软删除单条最近播放记录
DELETE /api/recent-plays                                                 # 清空全部最近播放记录

GET /api/watchlist                                                       # 读取待看片单
PUT /api/watchlist                                                       # 新增或更新待看片单
DELETE /api/watchlist/:id                                                # 删除单条待看片单
DELETE /api/watchlist                                                    # 清空待看片单

GET /api/vod-sources                                                     # 列出全部采集片源配置
PUT /api/vod-sources                                                     # 新增或更新采集片源
DELETE /api/vod-sources/:sourceId                                        # 删除指定采集片源
PUT /api/source-metrics                                                  # 上报客户端播放成功率与起播耗时等质量指标

GET /api/idols                                                           # 列出偶像档案（可选 ?includeDisabled=1）
PUT /api/idols                                                           # 新增或更新偶像档案
DELETE /api/idols/:id                                                    # 删除指定偶像

GET /api/idol-feed?idolId=all&platform=all&limit=20                      # 分页读取动态流（支持 q / cursor，自动重写签名媒体代理）
GET /api/idol-feed/media-proxy?url=图床URL&sig=签名                      # HMAC 签名防盗链图床代理（支持 GET / HEAD）
GET /api/idol-feed/video-proxy?postId=动态ID&sig=签名                    # HMAC 签名微博视频流式 Range 代理（支持 GET / HEAD）
DELETE /api/idol-feed/items/:id                                          # 删除单条动态
POST /api/idol-feed/ingest                                               # Webhook 批量推送动态（单次最多 50 条）
GET /api/idol-feed/sources                                               # 列出动态订阅源（RSS / Atom / JSON）
PUT /api/idol-feed/sources                                               # 新增或更新动态订阅源
DELETE /api/idol-feed/sources/:id                                        # 删除订阅源并事务级联清理对应动态
POST /api/idol-feed/sync                                                 # 触发全量或指定 sourceId 的订阅源同步

POST /api/chat                                                           # AI 应援搭子流式对话（text/event-stream）
```

---

## 环境变量说明

### 基础服务与鉴权

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `PLAYER_TOKEN` | 无（**必填**） | 主站访问口令，同时作为内置图片代理与微博视频代理的 HMAC 签名派生密钥 |
| `HOST` | `0.0.0.0` | HTTP 服务监听地址 |
| `PORT` | `3000` | HTTP 服务监听端口 |
| `NODE_ENV` | `development` | 运行环境标识（`development` / `production`） |
| `FRONTEND_MODE` | 自动 | 默认优先托管 `dist/client/`；设为 `legacy` 切回 `public/` |
| `SHUTDOWN_TIMEOUT_MS` | `5000` | 收到 `SIGINT` / `SIGTERM` 后优雅停机的最大等待时间（ms） |

### MySQL 数据库

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `MYSQL_HOST` | `127.0.0.1` | MySQL 主机地址 |
| `MYSQL_PORT` | `3306` | MySQL 端口 |
| `MYSQL_USER` | `episode_player` | MySQL 用户名 |
| `MYSQL_PASSWORD` | 空 | MySQL 密码 |
| `MYSQL_DATABASE` | `episode_player` | 数据库名 |
| `MYSQL_CONNECTION_LIMIT` | `5` | 连接池最大连接数 |
| `MYSQL_CONNECT_TIMEOUT_MS` | `10000` | 建立连接超时（ms） |
| `MYSQL_SSL` | `0` | 设为 `1` / `true` 启用 TLS 连接 |

### AI 应援搭子

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `AI_BASE_URL` | 空 | OpenAI Responses API 基地址（填到 `/v1` 或 `/responses`） |
| `AI_API_KEY` | 空 | 上游 API 密钥（仅后端持有） |
| `AI_MODEL` | 空 | 模型名称（与上两项同填启用、同空关闭） |
| `AI_TIME_ZONE` | `Asia/Shanghai` | 注入系统提示词的 IANA 时区 |
| `AI_TOOLS` | `web_search,image_generation,drama_search` | 启用的工具列表，逗号分隔；显式留空关闭全部工具 |
| `AI_REASONING_EFFORT` | `xhigh` | 思考深度：`none`/`minimal`/`low`/`medium`/`high`/`xhigh`/`max`，留空不下发 |
| `AI_REQUEST_TIMEOUT_MS` | `60000` | 上游流式响应空闲超时（ms） |
| `AI_HEARTBEAT_MS` | `15000` | SSE 心跳间隔（ms）；`0` 关闭 |
| `AI_RATE_LIMIT_MAX` | `20` | 单 IP 窗口内最大请求数 |
| `AI_RATE_LIMIT_WINDOW_MS` | `60000` | AI 限流窗口时长（ms） |

### 动态流、订阅同步与图床代理

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `IDOL_FEED_INGEST_TOKEN` | 空 | Webhook 推送专用密钥（`X-Ingest-Token`）；留空复用 `PLAYER_TOKEN` |
| `IDOL_FEED_MEDIA_PROXY_BASE` | 空 | 可选外部图片代理前缀；留空时自动使用内建 `/api/idol-feed/media-proxy` |
| `IDOL_FEED_MEDIA_CACHE_DIR` | `tmp/media-cache` | 内建图片代理本地磁盘 LRU 缓存目录；显式设空可关闭落盘 |
| `IDOL_FEED_MEDIA_CACHE_MAX_BYTES` | `536870912` | 内建图片代理磁盘缓存总上限（字节，默认 512MB）；`0` 关闭 |
| `IDOL_FEED_MEDIA_CACHE_TTL_MS` | `604800000` | 内建图片代理磁盘缓存过期时间（ms，默认 7 天） |
| `IDOL_FEED_ALLOWED_PRIVATE_HOSTS` | 空 | 允许同步的内网 RSS 白名单（逗号分隔，如 `127.0.0.1:1200,localhost:1200`）；留空拦截全部私网 |
| `IDOL_FEED_SYNC_TIMEOUT_MS` | `15000` | 订阅源单次拉取超时（ms） |
| `IDOL_FEED_SYNC_RATE_MAX` | `6` | 单 IP 同步接口限流次数 |
| `IDOL_FEED_SYNC_RATE_WINDOW_MS` | `60000` | 同步接口限流窗口时长（ms） |
| `APIFY_TOKEN` | 空 | 可选：Apify Personal API Token；设置后可在订阅源管理中添加 `apify` 格式的 Instagram 订阅源，免小号自动同步公开主页 |
| `APIFY_INSTAGRAM_WINDOW_DAYS` | `30` | Apify Instagram 同步窗口天数（`0` 表示不限制时间窗口） |
| `APIFY_INSTAGRAM_ACTOR` | `apify~instagram-profile-scraper` | 可选覆盖 Apify Actor 标识 |
| `APIFY_INSTAGRAM_TIMEOUT_MS` | `90000` | Apify 单次同步等待超时（ms） |

### 片库检索与上游请求

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `DYTT_API_BASE_URL` | `https://caiji.dyttzyapi.com/api.php/provide/vod/` | 默认主采集源接口地址 |
| `DYTT_PUBLIC_SEARCH_ENABLED` | `1` | 是否开启公开站补索引检索（`0` / `false` 关闭） |
| `DYTT_PUBLIC_SEARCH_ORIGIN` | `https://dyttzyw.com` | 公开站补索引源站地址 |
| `DYTT_PUBLIC_SEARCH_CACHE_TTL_MS` | `900000` | 公开站补索引缓存时间（ms，默认 15 分钟） |
| `UPSTREAM_NODE_INSECURE_TLS` | `1` | 是否宽容采集站自签/过期证书（`0` / `false` 开启严格校验） |
| `UPSTREAM_REQUEST_TIMEOUT_MS` | `25000` | 通用上游请求超时（ms） |
| `SEARCH_REQUEST_TIMEOUT_MS` | `12000` | 搜剧请求超时（ms） |
| `DETAIL_REQUEST_TIMEOUT_MS` | `12000` | 详情解析请求超时（ms） |
| `SEARCH_CACHE_TTL_MS` | `300000` | 搜索结果内存缓存时长（ms，默认 5 分钟） |
| `DETAIL_CACHE_TTL_MS` | `300000` | 剧集详情内存缓存时长（ms，默认 5 分钟） |
| `DETAIL_STALE_TTL_MS` | `1800000` | 上游故障时的陈旧详情兜底窗口（ms，默认 30 分钟） |

### 访问日志与反向代理信任

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `ACCESS_LOG_ENABLED` | `1` | 是否写入本地 JSONL 访问日志文件 |
| `ACCESS_LOG_DB_ENABLED` | `1` | 是否同步写入 MySQL `access_logs` 表 |
| `ACCESS_LOG_FILE` | `logs/access.log` | 本地访问日志文件路径 |
| `ACCESS_LOG_TRUSTED_PROXY_HOPS` | `0` | 反向代理层数（`0`–`10`）。裸直连保持 `0` 防止伪造 `X-Forwarded-For`；单层 Nginx/Caddy 设为 `1` |

---

## 生产部署与运维

### 构建与同步发布

在本地或 CI 环境执行校验与构建，再将源码与 `dist/client/` 产物同步至服务器（同步时请排除服务器本地的 `.runtime.env`、`logs/`、`node_modules/` 与备份目录；若 `package.json` 依赖有增删，同步后务必在远端执行 `npm ci --omit=dev`）：

```bash
npm run check && npm run build && npm test
```

在服务器安装生产依赖并重启服务：

```bash
npm ci --omit=dev
systemctl restart episode-token-player.service
systemctl is-active episode-token-player.service
curl -s http://127.0.0.1:3000/api/health
```

> 如需个人一键发布脚本，可在本地维护 `scripts/deploy-txy.sh`（已纳入 `.gitignore`，不会提交到仓库）。

### systemd 服务参考

```ini
[Unit]
Description=Episode Token Player
After=network-online.target mysql.service
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/episode-token-player
EnvironmentFile=/opt/episode-token-player/.runtime.env
ExecStart=/usr/bin/node /opt/episode-token-player/server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

### 动态订阅源定时同步

仓库内置 `deploy/systemd/episode-feed-sync.service` 与 `.timer`，由 `scripts/sync-idol-feed.sh` 每小时调用一次 `POST /api/idol-feed/sync`，同步所有已启用的订阅源。脚本所需 `PLAYER_TOKEN`、`HOST`、`PORT` 由 systemd 的 `EnvironmentFile` 从 `.runtime.env` 注入，无需把口令写进 unit 文件；本地手动执行时脚本会改用 `node` + 项目内 `dotenv` 读取 `.runtime.env`，不会把该文件当作 shell 脚本 `source`。Token 通过 `curl --config -`（stdin）传入，不会出现在进程 argv 中。

```bash
sudo install -m 644 deploy/systemd/episode-feed-sync.service /etc/systemd/system/
sudo install -m 644 deploy/systemd/episode-feed-sync.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now episode-feed-sync.timer

# 立即执行一次并查看结果
sudo systemctl start episode-feed-sync.service
journalctl -u episode-feed-sync.service -n 50 --no-pager
systemctl list-timers episode-feed-sync.timer
```

需要调整频率时修改 `.timer` 的 `OnCalendar`（例如 `OnCalendar=*:0/30` 表示每 30 分钟）。同步接口默认限流为每 IP 每分钟 6 次，小时级调度不会触发限流。若服务器上的 `node` 不在默认 `PATH` 中，请通过 systemd drop-in（如 `/etc/systemd/system/episode-feed-sync.service.d/10-node.conf`）设置 `Environment=NODE_BIN=...` 或 `PATH`，避免直接修改仓库模板。

### Nginx 反向代理要点（SSE 必备）

若前端经由 Nginx 对外提供 HTTPS，请务必在 `.runtime.env` 中设置 `ACCESS_LOG_TRUSTED_PROXY_HOPS=1`，并为 `/api/chat` 关闭缓冲以保证流式输出实时到达：

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}

location = /api/chat {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_cache off;
    proxy_read_timeout 300s;
    add_header X-Accel-Buffering no;
}
```

### 日志轮转

可将 `deploy/logrotate/episode-token-player` 复制到 `/etc/logrotate.d/episode-token-player`，按日轮转 `logs/access.log` 并控制磁盘占用。

---

## 注意事项

- **不要提交敏感凭据**：`PLAYER_TOKEN`、`MYSQL_PASSWORD`、`AI_API_KEY`、`IDOL_FEED_INGEST_TOKEN` 等只保存在 `.runtime.env` 或宿主机环境变量中。
- **HTTPS 与播放混合内容**：站点建议通过 HTTPS 访问；若个别第三方采集片源返回 `http://` 视频流，现代浏览器可能因混合内容策略阻止加载，此时播放器会自动尝试切换到其他 HTTPS 线路或降级兜底线路。
- **本地数据与云端数据边界**：播放记录、待看片单、片源列表、偶像档案、动态流、更新公告与访问日志存储在 MySQL；主题偏好、动态收藏、演唱会倒计时、应援手账与 The Vault 星章保存在浏览器 `localStorage`（支持在片单册中导入/导出备份）。
