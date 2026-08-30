# 轻量鉴权搜索播放器

服务器负责页面、鉴权、片库搜索和播放地址整理；视频流仍由浏览器直接请求第三方播放 URL。
搜索会并行聚合所有启用的采集渠道，并把原 tskscn 片库作为独立渠道参与返回。

当前播放流程已经统一为：

```text
鉴权 -> 待看清单 / 最近播放续播 / 搜索剧名 -> 选择播放源 -> 直链播放或按集懒解析 -> MySQL 同步
```

浏览器端使用自托管 Vidstack 1.15.6 统一承载 MP4 与 HLS 播放，并复用项目内的 hls.js
缓冲配置；第三方解析页仍保留 iframe 回退。Vidstack 及其运行时依赖通过 import map
自托管，不依赖播放器 CDN。

同一服务实例使用一个 `PLAYER_TOKEN`，因此持有该口令的设备共享最近 10 部剧的
播放进度和待看清单。待看条目按剧保存详情地址、剧名和展示元数据，不保存容易过期的视频直链。
搜索结果和播放页都可以一键加入/移出待看，搜索页会显示可直接打开的待看清单。
最近播放的单条移除、全部清空以及超过 10 条后的自动裁剪都采用软删除：记录保留在数据库中，
`status` 更新为 `deleted` 并写入 `deleted_at`；再次播放同一部剧会恢复为 `active`。

## MySQL 准备

应用启动时会自动创建 `recent_plays`、`watchlist_items`、`update_announcements`、
`chat_user_messages` 和 `access_logs` 表，
并为旧版 `recent_plays` 表补齐软删除字段和索引，但不会自动创建数据库或账号。
首次部署先用管理员账号执行：

```sql
CREATE DATABASE episode_player CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'episode_player'@'127.0.0.1' IDENTIFIED BY '换成强密码';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER
  ON episode_player.* TO 'episode_player'@'127.0.0.1';
FLUSH PRIVILEGES;
```

MySQL 在其他服务器时，把授权主机和 `MYSQL_HOST` 改成实际内网地址，并按部署要求
开启 `MYSQL_SSL=1`。生产密码只放在权限为 `600` 的 `.runtime.env` 中。

## 更新公告

公告内容以 MySQL `update_announcements` 表为唯一数据源，直接用 SQL 维护：
`is_active=1` 的最新一条会在用户鉴权成功后由 `/api/verify` 返回；浏览器 Cookie
只记录本设备已读的公告编号，不保存公告正文。应用不会在启动时覆盖已发布内容。

## 角色 AI 对话

鉴权后点击搜索页顶部的素龙或胖宝，可以打开对应角色的 AI 对话框：

- 素龙使用受汪苏泷公开舞台形象启发的角色设定；
- 胖宝使用受林俊杰公开舞台形象启发的角色设定；
- 两者都是 AI 角色扮演，不是艺人本人，也不代表本人或其团队；
- 两个角色的对话分别保存在页面内存中：关闭再打开对话框、切换角色都会保留（含生成的图片），刷新页面或关闭标签页即清空；
- 浏览器只请求本服务的 `/api/chat`，不会接触 AI API Key。
- 服务端会把每个通过校验和限流的请求中新追加的用户文本写入 MySQL
  `chat_user_messages`，同时记录按可信代理规则解析的客户端 IP；不会保存 AI 输出，
  也不会重复保存请求携带的历史消息。

后端调用 OpenAI **Responses API**：

```text
POST {AI_BASE_URL}/responses
Authorization: Bearer <AI_API_KEY>
```

`AI_BASE_URL` 可以配置到版本前缀（例如 `https://api.example.com/v1`），也可以直接配置完整的
`.../responses` 地址。模型由 `AI_MODEL` 指定。环境变量示例：

```dotenv
AI_BASE_URL=https://api.example.com/v1
AI_API_KEY=换成服务端密钥
AI_MODEL=换成兼容服务提供的模型名
AI_TIME_ZONE=Asia/Shanghai
AI_TOOLS=web_search,image_generation,drama_search
AI_REASONING_EFFORT=xhigh
AI_REQUEST_TIMEOUT_MS=60000
AI_HEARTBEAT_MS=15000
AI_RATE_LIMIT_MAX=20
AI_RATE_LIMIT_WINDOW_MS=60000
```

每次请求都会把 `AI_TIME_ZONE`（默认 `Asia/Shanghai`）下的当前时间写进 `instructions`，模型因此能
正确回答"今天几号"。

`AI_TOOLS` 控制可用工具；前两个由**上游服务端执行**，`drama_search` 由**本服务本地执行**：

- `web_search` — 联网检索，回答训练截止日期之后的事实（上游执行）
- `image_generation` — 让角色画图，生成的图片直接显示在对话里（上游执行）
- `drama_search` — 搜索本站影片库：用户问「有没有某部剧」时，AI 调用本地函数执行站内
  搜索，结果以可点击卡片显示在对话里，点击卡片自动跳到搜索页执行完整搜索

默认三个全开（`tool_choice: auto`，模型按需自行决定是否调用）；留空（`AI_TOOLS=`）关闭全部。
前两个工具的代价是单次调用的 token 消耗和首字延迟明显增加，且能否生效取决于
`AI_BASE_URL` 背后的账号类型。

`AI_REASONING_EFFORT` 控制思考深度，取值 `none|minimal|low|medium|high|xhigh|max`，默认
`xhigh`（思考更深但更慢更贵）；留空则不下发 `reasoning` 字段，交给上游用模型默认值。

`AI_REQUEST_TIMEOUT_MS` 是**空闲超时**：上游连续这么久没有数据到达才中止请求；只要回答还在
持续生成（包括思考阶段的心跳进度事件），就不会中断。`AI_HEARTBEAT_MS` 控制服务端在静默期向
客户端发送 SSE 心跳注释行（`: ping`）的间隔，用于防止反向代理在思考静默期空闲断连，默认
`15000`，设为 `0` 关闭；客户端按 SSE 规范忽略注释行，无需任何改动。

**注意**：Responses 是 OpenAI 系专有协议。`AI_BASE_URL` 必须指向支持 `/v1/responses` 的端点
（各类中转站通常支持）；DeepSeek、智谱、通义等厂商的官方 API 只提供 Chat Completions，不能直接
指向它们。

`AI_BASE_URL`、`AI_API_KEY`、`AI_MODEL` 三项全部不填时，播放器可正常启动，`/api/verify` 会返回
`aiChatEnabled: false`，点击头像只保留原有互动气泡，不会弹出对话框；只填写一部分会阻止服务
启动，以免部署后静默失败。默认按客户端 IP 每分钟最多发起 20 次 AI 请求，可通过后两项限流
变量调整。上游返回的错误正文不会写入日志，只记录 HTTP 状态码。真实密钥只放在权限为 `600`
的 `.runtime.env` 中，不要写入前端文件或提交到 Git。

## 本地启动

```bash
cd /path/to/episode-token-player
PLAYER_TOKEN='改成你的访问口令' \
MYSQL_USER='episode_player' \
MYSQL_PASSWORD='换成强密码' \
MYSQL_DATABASE='episode_player' \
HOST=0.0.0.0 npm start
```

本地未设置 `NODE_ENV` 时默认为开发环境，上游请求直接连接目标站，不依赖
`127.0.0.1:7891` 至 `127.0.0.1:7895`。如需在本地调试代理，可显式设置
`UPSTREAM_PROXY_MODE=proxy`。

访问：

```text
http://127.0.0.1:3000
# 手机/局域网设备访问启动日志里的局域网地址，例如：http://192.168.x.x:3000
```

检查代码结构和语法：

```bash
npm run check
```

## 搜索播放流程

1. 输入 token 后进入搜索页 `#/search`。
2. 在搜索页输入剧名并点击搜索结果卡片。
3. 系统自动选择第一个可用播放源并进入播放页 `#/play`。
4. 采集 API 结果直接导入接口返回的播放地址，M3U8 由 Vidstack / hls.js 播放。
5. 原站结果继续通过 `/api/resolve` 按需解析当前集。
6. 切换选集时，只解析被点击的那一集。
7. 切换播放源时，会沿用当前集数。
8. 当前集成功解析后，进度写入 MySQL；其他设备回到搜索页即可看到更新。

说明：

- 前端不会跳转到搜索站点详情页，避免打开广告页。
- 点击搜索页的“片源”可新增、编辑、启停或删除采集 API；配置保存在 MySQL
  `vod_api_sources` 表。
- 启用的采集 API 按优先级稳定排序后并行搜索，结果按渠道保留并显示来源；单个渠道失败只跳过该渠道。
- 聚合搜索结果使用统一分页链接；翻页时会并行请求所有渠道的对应页码，渠道详情地址仍按来源独立路由。
- 每个采集 API 可独立选择直连或代理池；代理池还可独立开启出口竞速并设置间隔和出口数。
- 禁用片源只是不再参与新搜索，已有详情链接仍可打开；删除片源才会移除其运行时路由。
- 公开演员搜索按用户点击的页码加载并独立缓存，不会后台预取其他页面。
- 搜索结果中的渠道标识仅用于展示和详情路由，不改变导入接口中播放源 `sourceId` 的语义。
- 后端只解析页面和生成播放地址，不代理视频流。
- 最终播放时，浏览器会直接请求第三方播放地址。
- 后端带 TTL 缓存，重复解析同一集会直接命中缓存。

## 访问日志

服务会把播放器主入口和 API 访问同时写入 MySQL `access_logs` 表，并追加写入
`logs/access.log`，文件中一行一条 JSON：

```json
{"time":"2026-07-06T12:00:00.000Z","ip":"192.168.1.23","method":"GET","path":"/api/search","params":{"wd":"剧名"},"statusCode":200,"durationMs":3,"closedEarly":false}
```

说明：

- `time` 使用 ISO 时间；仅当 Node 的直接上游 IP 位于 `ACCESS_LOG_TRUSTED_PROXIES` 精确白名单时，`ip` 才读取代理设置的 `X-Real-IP` / `X-Forwarded-For`，否则使用 TCP 连接地址。
- 只记录 `GET/HEAD /`、`GET/HEAD /index.html` 和所有 `/api/*`，不记录 JS、CSS、图片等静态资源请求。
- 日志会记录查询参数到 `params`，但不会记录请求头；口令、Cookie、会话、API Key、签名等敏感参数会自动打码。
- 数据库写入在响应结束后异步执行；写入失败只告警，不影响正常请求。
- `access_logs.occurred_at` 保存毫秒时间戳，数据库日志不会自动删除。
- 设置 `ACCESS_LOG_DB_ENABLED=0` 可只保留文件日志；设置 `ACCESS_LOG_ENABLED=0` 会同时关闭两种日志。

文件日志默认只增不减，建议安装轮转配置（`copytruncate` 保证追加写入不因轮转中断）：

```bash
sudo install -m 644 deploy/logrotate/episode-token-player /etc/logrotate.d/episode-token-player
```

查看最近 100 条数据库日志：

```sql
SELECT
  id,
  FROM_UNIXTIME(occurred_at / 1000) AS occurred_at,
  ip,
  method,
  path,
  params,
  status_code,
  duration_ms,
  closed_early
FROM access_logs
ORDER BY occurred_at DESC, id DESC
LIMIT 100;
```

## API 概览

```text
GET /api/verify
GET /api/health
POST /api/chat
GET /api/search?wd=剧名
GET /api/search?wd=剧名&page=2&pageUrl=上一次响应中的分页链接
GET /api/detail?detailUrl=详情页URL
GET /api/import?detailUrl=详情页URL&sourceId=播放源ID
GET /api/resolve?playUrl=播放页URL
GET /api/recent-plays
PUT /api/recent-plays
DELETE /api/recent-plays/:id
DELETE /api/recent-plays
GET /api/watchlist
PUT /api/watchlist
DELETE /api/watchlist/:id
DELETE /api/watchlist
```

`/api/search` 的聚合结果会为每条记录附带 `channelId`、`channelName` 和展示用
`sourceName`；分页响应中的 `pageUrl` 可能是内部聚合地址，客户端应原样回传。

所有 API 都需要请求头：

```text
Authorization: Bearer <PLAYER_TOKEN>
```

## 项目结构

```text
episode-token-player/
├── server.js                  # 服务启动入口，保持部署命令简单
├── src/server/                # 后端源码
│   ├── app.js                 # HTTP 服务组装
│   ├── config.js              # 环境变量和路径配置
│   ├── http/                  # API / 静态文件处理
│   ├── services/              # 目标站解析、缓存、上游请求
│   └── utils/                 # HTML、鉴权、局域网工具
├── public/
│   ├── index.html             # 纯挂载壳
│   ├── assets/css/            # 分层样式：tokens / base / layout / search / player
│   └── assets/js/             # 前端模块：core / services / templates / views
└── package.json               # npm 脚本
```

前端使用原生 ES Modules，不需要打包器；鉴权、搜索页、播放页职责分离；后端使用
Node.js 内置模块与 `mysql2` 连接池访问 MySQL。

## 环境变量

```text
PLAYER_TOKEN              必填，访问口令
NODE_ENV                  可选，本地默认 development；远端设为 production
PORT                      可选，默认 3000
HOST                      可选，默认 0.0.0.0
ACCESS_LOG_ENABLED        可选，是否记录访问日志，默认 1
ACCESS_LOG_DB_ENABLED     可选，是否同时写入 MySQL access_logs 表，默认 1
ACCESS_LOG_FILE           可选，访问日志文件，默认 logs/access.log
ACCESS_LOG_TRUSTED_PROXIES 可选，可信反向代理 IP，逗号分隔，默认 127.0.0.1,::1
MYSQL_HOST                可选，MySQL 主机，默认 127.0.0.1
MYSQL_PORT                可选，MySQL 端口，默认 3306
MYSQL_USER                可选，MySQL 用户，默认 episode_player
MYSQL_PASSWORD            可选，MySQL 密码，默认空
MYSQL_DATABASE            可选，数据库名，默认 episode_player
MYSQL_CONNECTION_LIMIT    可选，连接池上限，默认 5
MYSQL_CONNECT_TIMEOUT_MS  可选，连接超时，默认 10000
MYSQL_SSL                 可选，设为 1 时校验 TLS 证书，默认 0
SEARCH_ORIGIN             可选，默认 https://tskscn.com
DYTT_API_BASE_URL         首次初始化默认片源使用，默认 https://caiji.dyttzyapi.com/api.php/provide/vod/
DYTT_PUBLIC_SEARCH_ENABLED 首次初始化默认片源使用；默认 1，设为 0 可关闭
DYTT_PUBLIC_SEARCH_ORIGIN 首次初始化默认片源使用，默认 https://dyttzyw.com
DYTT_PUBLIC_SEARCH_CACHE_TTL_MS 可选，公开搜索缓存时间，默认 900000ms（15min）
DYTT_PUBLIC_SEARCH_MIN_INTERVAL_MS 可选，公开搜索最小请求间隔，默认 3000ms
DEFAULT_PARSE_PLAYER      可选，默认 https://vip.vipuuvip.com/?url=
UPSTREAM_PROXY_MODE       可选，direct 或 proxy；开发环境默认 direct，生产环境默认 proxy
UPSTREAM_PROXY            共享代理池，原站或 VOD 选择代理时使用；默认 127.0.0.1:7891 至 7895
UPSTREAM_HEDGE_DELAY_MS   可选，后续竞速出口加入间隔，默认 300ms
UPSTREAM_AFFINITY_HEDGE_DELAY_MS 可选，同链路备用出口加入间隔，默认 2500ms
UPSTREAM_HEDGE_MAX_PROXIES 可选，单次竞速最多使用的代理数，默认 5
UPSTREAM_CLIENT           可选，上游客户端，默认 curl_cffi；可设 node 回退
UPSTREAM_PYTHON_PATH      可选，Python 解释器路径，默认 python3
UPSTREAM_WORKER_PREWARM   可选，启动时预建必要 worker 并等待 ready，默认 1；设为 0 关闭
UPSTREAM_WORKER_READY_TIMEOUT_MS 可选，worker ready 握手超时，默认 5000ms
UPSTREAM_CURL_IMPERSONATE 可选，curl_cffi 浏览器指纹，默认 chrome142
UPSTREAM_PROXY_REGION     可选，运行时提示用地区名，默认 香港/台湾/新加坡
MIHOMO_API                可选，默认 http://127.0.0.1:9090
MIHOMO_PROXY_URL          可选，默认 http://127.0.0.1:7890
MIHOMO_SUBSCRIPTION_URL   代理模式必填，Clash 格式订阅地址；应只保存在服务器环境文件
MIHOMO_SELECTOR_COMMAND   可选，自动重选脚本；生产代理模式默认 scripts/run-mihomo-selector.sh，设为空可关闭
MIHOMO_SELECTOR_COOLDOWN_MS 可选，节点重选冷却时间，默认 300000ms（5min）
MIHOMO_SELECTOR_FAILURE_LIMIT 可选，连续失败几次后触发节点重选，默认 2
MIHOMO_SELECTOR_TIMEOUT_MS 可选，当次自动重选最多等待时间，默认 55000ms
MIHOMO_RECOVERY_NODE_TIMEOUT_MS 可选，恢复选点时单节点探针超时，默认 12000ms
MIHOMO_RECOVERY_FAILURE_LIMIT 可选，恢复选点连续失败告警阈值，默认 4；达到后仍继续扫描
MIHOMO_RECOVERY_HEDGE_NODE_COUNT 可选，恢复所需验证节点数，默认 1
MIHOMO_SELECTION_BUDGET_MS 可选，手动选点总预算，默认 480000ms；故障恢复会按父进程超时自动收紧
MIHOMO_MAINTENANCE_SELECTION_BUDGET_MS 可选，定时维护选点总预算，默认 480000ms
MIHOMO_SELECTION_FILE     可选，选点状态文件，默认 /etc/mihomo/episode-selection.json
MIHOMO_REFRESH_COMMAND    可选，请求前执行的 iGG 刷新脚本
MIHOMO_REFRESH_CHECK_FILE 可选，最近成功检查时间文件，默认 /etc/mihomo/provider-last-check
MIHOMO_REFRESH_INTERVAL_MS 可选，请求前更新检查间隔，默认 1800000ms（30min）
MIHOMO_REFRESH_TIMEOUT_MS 可选，后台维护任务上限，默认 600000ms（10min）
UPSTREAM_NODE_INSECURE_TLS 可选，Node 上游请求是否放宽 TLS 校验，默认 1
UPSTREAM_REQUEST_TIMEOUT_MS 可选，Node 上游请求超时，默认 25000ms
SEARCH_REQUEST_TIMEOUT_MS 可选，搜索请求超时，默认 12000ms
SEARCH_RETRY_LIMIT         可选，双出口均失败后的搜索重试次数，默认 0
DETAIL_REQUEST_TIMEOUT_MS 可选，详情/播放源目录请求超时，默认 12000ms
DETAIL_RETRY_LIMIT         可选，详情/播放源目录失败重试次数，默认 1
RESOLVE_REQUEST_TIMEOUT_MS 可选，单集播放页请求超时，默认 12000ms
RESOLVE_RETRY_LIMIT        可选，双出口均失败后的单集重试次数，默认 0
UPSTREAM_PROXY_TIMEOUT_FAILURE_LIMIT 可选，单个代理连续超时几次后临时禁用，默认 3
UPSTREAM_PROXY_TIMEOUT_COOLDOWN_MS 可选，连续超时后临时禁用多久，默认 900000ms（15min）
UPSTREAM_PROXY_POLICY_FAILURE_LIMIT 可选，连续 CDN/WAF 拒绝几次后临时禁用，默认 1
UPSTREAM_PROXY_POLICY_COOLDOWN_MS 可选，CDN/WAF 拒绝后临时禁用多久，默认 120000ms（2min）
UPSTREAM_INITIAL_COOKIE   可选，目标站初始 Cookie，用于导入浏览器已通过验证的 Cookie
UPSTREAM_CDN_CHALLENGE_RETRIES 可选，单次请求最多计算 CDN 挑战次数，默认 2，范围 1–3
UPSTREAM_MIN_INTERVAL_MS  可选，上游请求最小间隔，默认 800ms
UPSTREAM_JITTER_MS        可选，上游请求随机抖动，默认 300ms
SEARCH_CACHE_TTL_MS       可选，搜索结果缓存时间，默认 5 分钟
FETCH_RETRY_LIMIT         可选，上游请求失败重试次数，默认 2
DETAIL_CACHE_TTL_MS       可选，详情缓存时间，默认 5 分钟
DETAIL_STALE_TTL_MS       可选，详情过期后允许先回旧值再后台刷新的窗口，默认 30 分钟；设为 0 关闭
RESOLVE_CACHE_TTL_MS      可选，单集解析缓存时间，默认 30 分钟
SHUTDOWN_TIMEOUT_MS       可选，优雅停机（SIGTERM 排空日志、关闭连接池）的超时上限，默认 5000ms
```

`DYTT_*` 的地址与开关只在 VOD 配置表第一次初始化时写入默认片源。之后以搜索页
“片源”面板中的 MySQL 配置为准，重启不会覆盖手动修改，也不会恢复已删除的默认片源。

历史访问日志可先执行只读预演，再在服务停止写入日志期间正式回填：

```bash
node --env-file=.runtime.env scripts/backfill-access-logs.js --dry-run
systemctl stop episode-token-player.service
node --env-file=.runtime.env scripts/backfill-access-logs.js \
  --apply --confirm-service-stopped
systemctl start episode-token-player.service
```

回填会按完整日志内容及出现次数核对数据库，只补录缺少的记录。任何无效 JSON
或字段校验失败都会导致整批终止；正式回填使用事务和 MySQL 命名锁。

原站在生产环境或显式设置 `UPSTREAM_PROXY_MODE=proxy` 时，VOD 片源在面板选择
“代理池”时，通过 Mihomo 的 `127.0.0.1:7891` 至 `127.0.0.1:7895` 独立出口请求；
`127.0.0.1:7890` 仅用于节点可用性测试。开发环境的原站默认直连，VOD 仍以
片源面板中的单独配置为准。
后端不会直接消费订阅节点，也不会关联本地 `sub-select-server`。订阅地址通常
包含访问凭据，必须通过服务器环境文件传入：

```bash
sudo install -m 600 .runtime.env.example /opt/episode-token-player/.runtime.env
# 编辑 .runtime.env，填写真实 MIHOMO_SUBSCRIPTION_URL
```

维护脚本通过 `User-Agent: clash.meta` 请求订阅。候选文件先交给 Mihomo 完整
校验，再原子替换并重载；重载或目标站验证失败会恢复上一版 provider。订阅内容
未变化时也会执行目标站搜索探针，避免“订阅能下载，但现有出口已被 CDN 拒绝”
被误判为健康。provider 层只保留香港、台湾、新加坡节点。
因此 socks5、vmess、http、anytls、tuic 等协议仍由 Mihomo 内核负责。

使用项目配置启动 Mihomo（路径可按部署环境调整）：

```bash
mihomo -d /etc/mihomo -f ./mihomo/config.yaml
```

强制维护 provider；内容变化时重载，随后严格选择真实可用节点：

```bash
npm run proxy:refresh
```

节点选择逻辑：

```text
systemd timer 每 30 分钟维护 iGG file provider
  └── provider 过滤香港/台湾/新加坡节点
      └── 无论订阅是否变化，selector 都严格验证目标站
          └── 通过 127.0.0.1:7890 以 curl_cffi 搜索测试关键词
              └── 选择最多五个不同的可用节点
                  └── 分别绑定到 7891–7895 五个竞速出口
```

请求时主出口立即执行；尚未完成时，其余出口按 `UPSTREAM_HEDGE_DELAY_MS`
依次加入。首个成功响应胜出，后端会取消其他连接。正常快速请求仍只产生
一次上游访问。

搜索成功后会记录获胜出口；详情和单集解析优先复用该出口的 IP、Cookie 与
Referer。亲和出口在 `UPSTREAM_AFFINITY_HEDGE_DELAY_MS` 内未成功时，才加入
其余出口容错。默认播放源跟随详情页“立即播放”链接，而不是 HTML 列表顺序。

只重新测试并选择当前 provider 中的节点：

```bash
npm run proxy:select
```

服务器使用 `episode-mihomo-provider-refresh.timer` 每 30 分钟执行完整维护。
部署模板位于 `deploy/systemd/`。每次上游请求前也会检查同一个成功时间文件；
已超过 30 分钟时在后台启动一次并发去重的维护，当前请求继续使用最后一次成功节点，
不会等待维护脚本。运行时遇到连续传输失败、CDN 浏览器验证失败
或目标站 WAF 拒绝时，会触发严格节点重选；严格模式只接纳本轮真实搜索成功的节点，
重选后重建 `curl_cffi` 会话并自动重试当前请求。

定时器安装与检查：

```bash
sudo install -m 644 deploy/systemd/episode-mihomo-provider-refresh.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now episode-mihomo-provider-refresh.timer
systemctl list-timers episode-mihomo-provider-refresh.timer
journalctl -u episode-mihomo-provider-refresh.service -n 100 --no-pager
```

为降低代理 IP 被目标站误判为机器人，后端会：

- 默认通过每个代理出口独立的持久 `curl_cffi` worker 使用 Chrome TLS/HTTP 指纹；
  Node 继续负责竞速、超时、刷新、健康管理和进程回收。
- 启动时只预建启用渠道所需的 worker 并等待 `ready` 握手，不访问根地址、不发搜索请求，
  也不触发 provider 刷新；首个真实请求直接请求目标 URL。
- 自动计算 cdndefend 的 JS 验证 Cookie，并在同一出口 Session 内复用。
- 可用 `UPSTREAM_INITIAL_COOKIE` 导入 Chrome 里复制出的目标站 Cookie，
  避免新 Session 从零开始触发验证。
- 持久保存同一代理下的目标站 cookie，避免每次都重新触发 CDN 验证。
- 访问详情、播放页时逐级携带上一页 `referer`，并优先沿用上一阶段成功的代理出口。
- 对上游请求做串行节流和随机抖动，避免短时间高频请求。
- 单个代理连续超时达到阈值后，会在运行时临时标记不可用，冷却后再自动重试。
- CDN/WAF 拒绝会立即熔断对应出口；相同真实节点即使映射到多个本地端口，也只请求一次。
- 缓存搜索结果，重复搜索同一关键词不会反复打目标站。

## 反向代理示例（Nginx / Caddy）

### Nginx

```nginx
server {
    listen 80;
    server_name your-domain.com;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # SSE（AI 对话）必需：默认的 proxy_read_timeout 60s 会在思考静默期掐断流。
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
}
```

### Caddy

Caddy 默认配置对 SSE 开箱即用：响应 `Content-Type: text/event-stream` 时自动禁用缓冲、
逐写即时冲刷；`read_timeout`/`stream_timeout` 默认无超时，思考静默期不会断连。
`reverse_proxy` 也会自动带上 `X-Forwarded-For`/`X-Forwarded-Proto`，无需额外头配置：

```caddyfile
your-domain.com {
    reverse_proxy 127.0.0.1:3000
}
```

可选：显式声明低延迟模式（禁用一切响应缓冲），语义上更稳：

```caddyfile
your-domain.com {
    reverse_proxy 127.0.0.1:3000 {
        flush_interval -1
    }
}
```

注意：不要给 Caddy 设置全局 `servers { timeouts { write … } }` 或 `stream_timeout`——
它们作用于 TCP/流层面，会掐断长时间持续输出的 SSE 响应；保持默认（无超时）即可。

反向代理运行在 Docker 中时，将直接连接 Node 的代理容器 IP 加入
`ACCESS_LOG_TRUSTED_PROXIES`。应填写精确 IP，不要填写整个私网网段；未命中白名单的
请求不会采信客户端自行设置的转发头。

## systemd 示例

```ini
[Unit]
Description=Episode Token Player
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/opt/episode-token-player
Environment=PORT=3000
Environment=HOST=0.0.0.0
Environment=NODE_ENV=production
EnvironmentFile=/opt/episode-token-player/.runtime.env
ExecStart=/usr/bin/node /opt/episode-token-player/server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

## 重要说明

- 这个方案不会代理视频，所以不消耗你服务器的视频流量。
- 用户通过鉴权后，浏览器里仍然能看到最终播放地址。
- 如果要彻底限制视频传播，需要视频源本身支持签名 URL、防盗链或过期链接。
