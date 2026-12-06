"use strict";

const fs = require("fs");
const path = require("path");
const {
  isAlwaysBlockedAddress,
  parseAllowedPrivateHostEntry,
} = require("./services/idol-feed-sync");

const MAX_TIMER_DELAY_MS = 2_147_483_647;
// Responses API 工具：前两个由上游服务端执行；drama_search 是自定义 function，
// 由本服务本地执行；置空可整体关闭。
const SUPPORTED_AI_TOOLS = Object.freeze(["web_search", "image_generation", "drama_search"]);
// OpenAI Responses reasoning.effort 官方枚举；并非所有模型都支持全部值。
const AI_REASONING_EFFORTS = Object.freeze(["none", "minimal", "low", "medium", "high", "xhigh", "max"]);

function parseAiTools(value) {
  if (value === undefined) {
    return [...SUPPORTED_AI_TOOLS];
  }
  // 去重：重复项会让上游收到同名工具定义两次。
  return [...new Set(
    String(value)
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
  )];
}

function parseAiReasoningEffort(value) {
  // 未设置用默认 xhigh；显式设空表示不下发 reasoning 字段。
  if (value === undefined) {
    return "xhigh";
  }
  return String(value).trim().toLowerCase();
}

function normalizeAiBaseUrl(value) {
  const rawValue = String(value || "").trim();
  if (!rawValue) {
    return "";
  }

  try {
    const url = new URL(rawValue);
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    return url.toString();
  } catch {
    return rawValue;
  }
}

// 逗号分隔的内网 RSS 白名单；规范化去空格与重复项，具体格式在 assertConfig 中校验。
function parseAllowedPrivateHostList(value) {
  if (value === undefined || value === null || value === "") {
    return [];
  }
  return [...new Set(
    String(value)
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
  )];
}

function isValidAiBaseUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname) && !url.hash;
  } catch {
    return false;
  }
}

function parseOptionalNonNegativeInt(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return fallback;
  }
  return Number(value);
}

function resolveMediaCacheDir(value, rootDir) {
  if (value === undefined) {
    return path.join(rootDir, "tmp", "media-cache");
  }
  const trimmed = String(value).trim();
  if (!trimmed) {
    return "";
  }
  return path.resolve(rootDir, trimmed);
}

function loadConfig(env = process.env) {
  const rootDir = path.resolve(__dirname, "../..");
  const nodeEnv = String(env.NODE_ENV || "development").trim().toLowerCase();
  const legacyPublicDir = path.join(rootDir, "public");
  const distPublicDir = path.join(rootDir, "dist", "client");
  const frontendMode = String(env.FRONTEND_MODE || "").trim().toLowerCase();
  const useDistPublic = frontendMode !== "legacy"
    && fs.existsSync(path.join(distPublicDir, "index.html"));

  return {
    rootDir,
    nodeEnv,
    legacyPublicDir,
    distPublicDir,
    publicDir: useDistPublic ? distPublicDir : legacyPublicDir,
    port: Number(env.PORT || 3000),
    host: env.HOST || "0.0.0.0",
    accessLogEnabled: !/^(0|false)$/i.test(env.ACCESS_LOG_ENABLED || "1"),
    accessLogDbEnabled: !/^(0|false)$/i.test(env.ACCESS_LOG_DB_ENABLED || "1"),
    accessLogFile: env.ACCESS_LOG_FILE || path.join(rootDir, "logs", "access.log"),
    // 反向代理层数。0（默认）表示裸直连，只信 TCP 地址；Nginx/Caddy 单层部署设为 1。
    accessLogTrustedProxyHops: Number(env.ACCESS_LOG_TRUSTED_PROXY_HOPS || 0),
    playerToken: env.PLAYER_TOKEN || "",
    aiBaseUrl: normalizeAiBaseUrl(env.AI_BASE_URL),
    aiApiKey: String(env.AI_API_KEY || "").trim(),
    aiModel: String(env.AI_MODEL || "").trim(),
    aiTimeZone: String(env.AI_TIME_ZONE || "").trim() || "Asia/Shanghai",
    aiTools: parseAiTools(env.AI_TOOLS),
    aiReasoningEffort: parseAiReasoningEffort(env.AI_REASONING_EFFORT),
    aiRequestTimeoutMs: Number(env.AI_REQUEST_TIMEOUT_MS || 60000),
    aiHeartbeatMs: Number(env.AI_HEARTBEAT_MS ?? 15000),
    aiRateLimitMax: Number(env.AI_RATE_LIMIT_MAX || 20),
    aiRateLimitWindowMs: Number(env.AI_RATE_LIMIT_WINDOW_MS || 60 * 1000),
    idolFeedIngestToken: String(env.IDOL_FEED_INGEST_TOKEN || "").trim(),
    idolFeedMediaProxyBase: String(env.IDOL_FEED_MEDIA_PROXY_BASE || "").trim(),
    idolFeedMediaCacheDir: resolveMediaCacheDir(env.IDOL_FEED_MEDIA_CACHE_DIR, rootDir),
    idolFeedMediaCacheMaxBytes: parseOptionalNonNegativeInt(
      env.IDOL_FEED_MEDIA_CACHE_MAX_BYTES,
      512 * 1024 * 1024,
    ),
    idolFeedMediaCacheTtlMs: parseOptionalNonNegativeInt(
      env.IDOL_FEED_MEDIA_CACHE_TTL_MS,
      7 * 24 * 60 * 60 * 1000,
    ),
    idolFeedAllowedPrivateHosts: parseAllowedPrivateHostList(env.IDOL_FEED_ALLOWED_PRIVATE_HOSTS),
    idolFeedSyncTimeoutMs: Number(env.IDOL_FEED_SYNC_TIMEOUT_MS || 15000),
    idolFeedSyncRateMax: Number(env.IDOL_FEED_SYNC_RATE_MAX || 6),
    idolFeedSyncRateWindowMs: Number(env.IDOL_FEED_SYNC_RATE_WINDOW_MS || 60 * 1000),
    apifyToken: String(env.APIFY_TOKEN || "").trim(),
    apifyInstagramActor: String(env.APIFY_INSTAGRAM_ACTOR || "apify~instagram-profile-scraper").trim()
      || "apify~instagram-profile-scraper",
    apifyInstagramWindowDays: parseOptionalNonNegativeInt(env.APIFY_INSTAGRAM_WINDOW_DAYS, 30),
    apifyInstagramTimeoutMs: parseOptionalNonNegativeInt(env.APIFY_INSTAGRAM_TIMEOUT_MS, 90000),
    mysqlHost: env.MYSQL_HOST || "127.0.0.1",
    mysqlPort: Number(env.MYSQL_PORT || 3306),
    mysqlUser: env.MYSQL_USER || "episode_player",
    mysqlPassword: env.MYSQL_PASSWORD || "",
    mysqlDatabase: env.MYSQL_DATABASE || "episode_player",
    mysqlConnectionLimit: Number(env.MYSQL_CONNECTION_LIMIT || 5),
    mysqlConnectTimeoutMs: Number(env.MYSQL_CONNECT_TIMEOUT_MS || 10000),
    mysqlSsl: /^(1|true)$/i.test(env.MYSQL_SSL || "0"),
    dyttApiBaseUrl: String(
      env.DYTT_API_BASE_URL || "https://caiji.dyttzyapi.com/api.php/provide/vod/",
    ).trim(),
    dyttPublicSearchEnabled: !/^(0|false)$/i.test(env.DYTT_PUBLIC_SEARCH_ENABLED || "1"),
    dyttPublicSearchOrigin: String(env.DYTT_PUBLIC_SEARCH_ORIGIN || "https://dyttzyw.com").trim(),
    dyttPublicSearchCacheTtlMs: Number(env.DYTT_PUBLIC_SEARCH_CACHE_TTL_MS || 15 * 60 * 1000),
    upstreamNodeInsecureTls: !/^(0|false)$/i.test(env.UPSTREAM_NODE_INSECURE_TLS || "1"),
    upstreamRequestTimeoutMs: Number(env.UPSTREAM_REQUEST_TIMEOUT_MS || 25000),
    searchRequestTimeoutMs: Number(env.SEARCH_REQUEST_TIMEOUT_MS || 12000),
    detailRequestTimeoutMs: Number(env.DETAIL_REQUEST_TIMEOUT_MS || 12000),
    searchCacheTtlMs: Number(env.SEARCH_CACHE_TTL_MS || 5 * 60 * 1000),
    detailCacheTtlMs: Number(env.DETAIL_CACHE_TTL_MS || 5 * 60 * 1000),
    detailStaleTtlMs: Number(env.DETAIL_STALE_TTL_MS || 30 * 60 * 1000),
  };
}

function assertConfig(config) {
  if (!config.playerToken) {
    throw new Error("启动失败：请设置环境变量 PLAYER_TOKEN，例如：PLAYER_TOKEN='改成你的访问口令' node server.js");
  }

  const aiConfigValues = [config.aiBaseUrl, config.aiApiKey, config.aiModel];
  const aiConfigValueCount = aiConfigValues.filter(Boolean).length;
  if (aiConfigValueCount > 0 && aiConfigValueCount < aiConfigValues.length) {
    throw new Error("启动失败：启用 AI 对话时必须同时设置 AI_BASE_URL、AI_API_KEY 和 AI_MODEL");
  }

  if (config.aiBaseUrl && !isValidAiBaseUrl(config.aiBaseUrl)) {
    throw new Error("启动失败：AI_BASE_URL 必须是有效且不含片段标识的 http/https 地址");
  }

  try {
    new Intl.DateTimeFormat("zh-CN", { timeZone: config.aiTimeZone });
  } catch {
    throw new Error("启动失败：AI_TIME_ZONE 必须是有效的 IANA 时区，例如 Asia/Shanghai");
  }

  const unknownTools = (config.aiTools || []).filter((tool) => !SUPPORTED_AI_TOOLS.includes(tool));
  if (unknownTools.length > 0) {
    throw new Error(
      `启动失败：AI_TOOLS 只支持 ${SUPPORTED_AI_TOOLS.join("、")}，无法识别：${unknownTools.join("、")}`,
    );
  }

  if (config.aiReasoningEffort && !AI_REASONING_EFFORTS.includes(config.aiReasoningEffort)) {
    throw new Error(
      `启动失败：AI_REASONING_EFFORT 只支持 ${AI_REASONING_EFFORTS.join("、")}`,
    );
  }

  if (
    !Number.isSafeInteger(config.aiRequestTimeoutMs) ||
    config.aiRequestTimeoutMs < 1000 ||
    config.aiRequestTimeoutMs > MAX_TIMER_DELAY_MS
  ) {
    throw new Error(`启动失败：AI_REQUEST_TIMEOUT_MS 必须是 1000 至 ${MAX_TIMER_DELAY_MS} 的整数`);
  }

  if (
    !Number.isSafeInteger(config.aiHeartbeatMs) ||
    (config.aiHeartbeatMs !== 0 &&
      (config.aiHeartbeatMs < 1000 || config.aiHeartbeatMs > MAX_TIMER_DELAY_MS))
  ) {
    throw new Error(`启动失败：AI_HEARTBEAT_MS 必须是 0（关闭）或 1000 至 ${MAX_TIMER_DELAY_MS} 的整数`);
  }

  if (!Number.isSafeInteger(config.aiRateLimitMax) || config.aiRateLimitMax < 1) {
    throw new Error("启动失败：AI_RATE_LIMIT_MAX 必须是正整数");
  }

  if (
    !Number.isSafeInteger(config.aiRateLimitWindowMs) ||
    config.aiRateLimitWindowMs < 1000 ||
    config.aiRateLimitWindowMs > MAX_TIMER_DELAY_MS
  ) {
    throw new Error(`启动失败：AI_RATE_LIMIT_WINDOW_MS 必须是 1000 至 ${MAX_TIMER_DELAY_MS} 的整数`);
  }

  if (config.idolFeedMediaProxyBase) {
    try {
      const proxyUrl = new URL(config.idolFeedMediaProxyBase);
      if (
        !new Set(["http:", "https:"]).has(proxyUrl.protocol)
        || !proxyUrl.hostname
        || proxyUrl.username
        || proxyUrl.password
        || proxyUrl.hash
      ) {
        throw new Error("invalid proxy url");
      }
    } catch {
      throw new Error("启动失败：IDOL_FEED_MEDIA_PROXY_BASE 必须是不含凭据和片段的 http/https 地址");
    }
  }

  if (
    !Number.isSafeInteger(config.idolFeedMediaCacheMaxBytes)
    || config.idolFeedMediaCacheMaxBytes < 0
  ) {
    throw new Error("启动失败：IDOL_FEED_MEDIA_CACHE_MAX_BYTES 必须是大于等于 0 的整数");
  }

  if (
    !Number.isSafeInteger(config.idolFeedMediaCacheTtlMs)
    || config.idolFeedMediaCacheTtlMs < 1000
    || config.idolFeedMediaCacheTtlMs > MAX_TIMER_DELAY_MS
  ) {
    throw new Error(`启动失败：IDOL_FEED_MEDIA_CACHE_TTL_MS 必须是 1000 至 ${MAX_TIMER_DELAY_MS} 的整数`);
  }

  // 内网 RSS 白名单必须逐项精确合法；元数据/链路本地地址永远不可放行。
  const allowedPrivateHosts = Array.isArray(config.idolFeedAllowedPrivateHosts)
    ? config.idolFeedAllowedPrivateHosts
    : [];
  for (const item of allowedPrivateHosts) {
    let entry;
    try {
      entry = parseAllowedPrivateHostEntry(item);
    } catch (error) {
      throw new Error(
        `启动失败：IDOL_FEED_ALLOWED_PRIVATE_HOSTS 配置无效（${error.message}）：${item}`,
      );
    }
    if (isAlwaysBlockedAddress(entry.host)) {
      throw new Error(
        `启动失败：IDOL_FEED_ALLOWED_PRIVATE_HOSTS 不允许云元数据/链路本地地址：${item}`,
      );
    }
  }

  if (
    !Number.isSafeInteger(config.idolFeedSyncTimeoutMs) ||
    config.idolFeedSyncTimeoutMs < 1000 ||
    config.idolFeedSyncTimeoutMs > MAX_TIMER_DELAY_MS
  ) {
    throw new Error(`启动失败：IDOL_FEED_SYNC_TIMEOUT_MS 必须是 1000 至 ${MAX_TIMER_DELAY_MS} 的整数`);
  }

  if (!Number.isSafeInteger(config.idolFeedSyncRateMax) || config.idolFeedSyncRateMax < 1) {
    throw new Error("启动失败：IDOL_FEED_SYNC_RATE_MAX 必须是正整数");
  }

  if (
    !Number.isSafeInteger(config.idolFeedSyncRateWindowMs) ||
    config.idolFeedSyncRateWindowMs < 1000 ||
    config.idolFeedSyncRateWindowMs > MAX_TIMER_DELAY_MS
  ) {
    throw new Error(`启动失败：IDOL_FEED_SYNC_RATE_WINDOW_MS 必须是 1000 至 ${MAX_TIMER_DELAY_MS} 的整数`);
  }

  if (
    !Number.isSafeInteger(config.apifyInstagramWindowDays)
    || config.apifyInstagramWindowDays < 0
  ) {
    throw new Error("启动失败：APIFY_INSTAGRAM_WINDOW_DAYS 必须是大于等于 0 的整数");
  }

  if (
    !Number.isSafeInteger(config.apifyInstagramTimeoutMs)
    || config.apifyInstagramTimeoutMs < 1000
    || config.apifyInstagramTimeoutMs > MAX_TIMER_DELAY_MS
  ) {
    throw new Error(`启动失败：APIFY_INSTAGRAM_TIMEOUT_MS 必须是 1000 至 ${MAX_TIMER_DELAY_MS} 的整数`);
  }

  if (!config.mysqlHost || !config.mysqlUser || !config.mysqlDatabase) {
    throw new Error("启动失败：请完整设置 MYSQL_HOST、MYSQL_USER 和 MYSQL_DATABASE");
  }

  try {
    const dyttApiUrl = new URL(config.dyttApiBaseUrl);
    if (
      !new Set(["http:", "https:"]).has(dyttApiUrl.protocol)
      || !dyttApiUrl.hostname
      || dyttApiUrl.username
      || dyttApiUrl.password
      || dyttApiUrl.search
      || dyttApiUrl.hash
    ) {
      throw new Error("invalid DYTT API URL");
    }
  } catch {
    throw new Error("启动失败：DYTT_API_BASE_URL 必须是不含凭据、查询和片段的 http/https URL");
  }

  try {
    const publicSearchOrigin = new URL(config.dyttPublicSearchOrigin);
    if (
      !new Set(["http:", "https:"]).has(publicSearchOrigin.protocol)
      || !publicSearchOrigin.hostname
      || publicSearchOrigin.username
      || publicSearchOrigin.password
      || publicSearchOrigin.pathname !== "/"
      || publicSearchOrigin.search
      || publicSearchOrigin.hash
    ) {
      throw new Error("invalid DYTT public search origin");
    }
  } catch {
    throw new Error("启动失败：DYTT_PUBLIC_SEARCH_ORIGIN 必须是有效的 http/https 站点源地址");
  }

  const publicSearchTimers = [
    ["DYTT_PUBLIC_SEARCH_CACHE_TTL_MS", config.dyttPublicSearchCacheTtlMs, 1000],
  ];
  for (const [name, value, minimum] of publicSearchTimers) {
    if (!Number.isSafeInteger(value) || value < minimum || value > MAX_TIMER_DELAY_MS) {
      throw new Error(`启动失败：${name} 必须是 ${minimum} 至 ${MAX_TIMER_DELAY_MS} 的整数`);
    }
  }

  if (!Number.isSafeInteger(config.mysqlPort) || config.mysqlPort < 1 || config.mysqlPort > 65535) {
    throw new Error("启动失败：MYSQL_PORT 必须是有效端口");
  }

  if (!Number.isSafeInteger(config.mysqlConnectionLimit) || config.mysqlConnectionLimit < 1) {
    throw new Error("启动失败：MYSQL_CONNECTION_LIMIT 必须是正整数");
  }

  if (!Number.isSafeInteger(config.mysqlConnectTimeoutMs) || config.mysqlConnectTimeoutMs < 1) {
    throw new Error("启动失败：MYSQL_CONNECT_TIMEOUT_MS 必须是正整数");
  }

  // 错误的跳数会让访问日志和 AI 限流记到错的 IP，宁可启动失败也不静默降级。
  if (
    !Number.isSafeInteger(config.accessLogTrustedProxyHops)
    || config.accessLogTrustedProxyHops < 0
    || config.accessLogTrustedProxyHops > 10
  ) {
    throw new Error("启动失败：ACCESS_LOG_TRUSTED_PROXY_HOPS 必须是 0 至 10 的整数");
  }

}

module.exports = {
  assertConfig,
  loadConfig,
};
