"use strict";

const net = require("node:net");
const path = require("path");

const DEFAULT_ACCESS_LOG_TRUSTED_PROXIES = "127.0.0.1,::1";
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

function parseTrustedProxyIps(value) {
  return String(value || DEFAULT_ACCESS_LOG_TRUSTED_PROXIES)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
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

function isValidAiBaseUrl(value) {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && Boolean(url.hostname) && !url.hash;
  } catch {
    return false;
  }
}

function loadConfig(env = process.env) {
  const rootDir = path.resolve(__dirname, "../..");
  const nodeEnv = String(env.NODE_ENV || "development").trim().toLowerCase();
  const upstreamProxyMode = String(
    env.UPSTREAM_PROXY_MODE || (nodeEnv === "production" ? "proxy" : "direct"),
  ).trim().toLowerCase();
  const upstreamProxyEnabled = upstreamProxyMode === "proxy";
  const defaultSelectorCommand = upstreamProxyEnabled ? path.join(rootDir, "scripts/run-mihomo-selector.sh") : "";
  const defaultVodSelectorCommand = path.join(rootDir, "scripts/run-mihomo-selector.sh");
  const configuredProxyPool = env.UPSTREAM_PROXY
    || "http://127.0.0.1:7891,http://127.0.0.1:7892,http://127.0.0.1:7893,http://127.0.0.1:7894,http://127.0.0.1:7895";

  return {
    rootDir,
    nodeEnv,
    publicDir: path.join(rootDir, "public"),
    port: Number(env.PORT || 3000),
    host: env.HOST || "0.0.0.0",
    accessLogEnabled: !/^(0|false)$/i.test(env.ACCESS_LOG_ENABLED || "1"),
    accessLogDbEnabled: !/^(0|false)$/i.test(env.ACCESS_LOG_DB_ENABLED || "1"),
    accessLogFile: env.ACCESS_LOG_FILE || path.join(rootDir, "logs", "access.log"),
    accessLogTrustedProxies: parseTrustedProxyIps(env.ACCESS_LOG_TRUSTED_PROXIES),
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
    mysqlHost: env.MYSQL_HOST || "127.0.0.1",
    mysqlPort: Number(env.MYSQL_PORT || 3306),
    mysqlUser: env.MYSQL_USER || "episode_player",
    mysqlPassword: env.MYSQL_PASSWORD || "",
    mysqlDatabase: env.MYSQL_DATABASE || "episode_player",
    mysqlConnectionLimit: Number(env.MYSQL_CONNECTION_LIMIT || 5),
    mysqlConnectTimeoutMs: Number(env.MYSQL_CONNECT_TIMEOUT_MS || 10000),
    mysqlSsl: /^(1|true)$/i.test(env.MYSQL_SSL || "0"),
    searchOrigin: env.SEARCH_ORIGIN || "https://tskscn.com",
    dyttApiBaseUrl: String(
      env.DYTT_API_BASE_URL || "https://caiji.dyttzyapi.com/api.php/provide/vod/",
    ).trim(),
    dyttPublicSearchEnabled: !/^(0|false)$/i.test(env.DYTT_PUBLIC_SEARCH_ENABLED || "1"),
    dyttPublicSearchOrigin: String(env.DYTT_PUBLIC_SEARCH_ORIGIN || "https://dyttzyw.com").trim(),
    dyttPublicSearchCacheTtlMs: Number(env.DYTT_PUBLIC_SEARCH_CACHE_TTL_MS || 15 * 60 * 1000),
    dyttPublicSearchMinIntervalMs: Number(env.DYTT_PUBLIC_SEARCH_MIN_INTERVAL_MS || 3000),
    defaultParsePlayer: env.DEFAULT_PARSE_PLAYER || "https://vip.vipuuvip.com/?url=",
    upstreamProxyMode,
    upstreamProxy: upstreamProxyEnabled ? configuredProxyPool : "",
    vodUpstreamProxy: configuredProxyPool,
    upstreamHedgeDelayMs: Number(env.UPSTREAM_HEDGE_DELAY_MS || 300),
    upstreamAffinityHedgeDelayMs: Number(env.UPSTREAM_AFFINITY_HEDGE_DELAY_MS || 2500),
    upstreamHedgeMaxProxies: Number(env.UPSTREAM_HEDGE_MAX_PROXIES || 5),
    upstreamClient: env.UPSTREAM_CLIENT || "curl_cffi",
    upstreamPythonPath: env.UPSTREAM_PYTHON_PATH || "python3",
    upstreamWorkerReadyTimeoutMs: Number(env.UPSTREAM_WORKER_READY_TIMEOUT_MS || 5000),
    upstreamWorkerPrewarmEnabled: !/^(0|false)$/i.test(env.UPSTREAM_WORKER_PREWARM || "1"),
    upstreamCurlImpersonate: env.UPSTREAM_CURL_IMPERSONATE || "chrome142",
    upstreamProxyRegion: env.UPSTREAM_PROXY_REGION || "香港/台湾/新加坡",
    upstreamProxyRequired: upstreamProxyEnabled,
    upstreamProxyTimeoutFailureLimit: Number(env.UPSTREAM_PROXY_TIMEOUT_FAILURE_LIMIT || 3),
    upstreamProxyTimeoutCooldownMs: Number(env.UPSTREAM_PROXY_TIMEOUT_COOLDOWN_MS || 15 * 60 * 1000),
    upstreamProxyPolicyFailureLimit: Number(env.UPSTREAM_PROXY_POLICY_FAILURE_LIMIT || 1),
    upstreamProxyPolicyCooldownMs: Number(env.UPSTREAM_PROXY_POLICY_COOLDOWN_MS || 2 * 60 * 1000),
    mihomoSelectorCommand:
      env.MIHOMO_SELECTOR_COMMAND === undefined ? defaultSelectorCommand : env.MIHOMO_SELECTOR_COMMAND,
    vodMihomoSelectorCommand:
      env.MIHOMO_SELECTOR_COMMAND === undefined ? defaultVodSelectorCommand : env.MIHOMO_SELECTOR_COMMAND,
    mihomoSelectorCooldownMs: Number(env.MIHOMO_SELECTOR_COOLDOWN_MS || 5 * 60 * 1000),
    mihomoSelectorFailureLimit: Number(env.MIHOMO_SELECTOR_FAILURE_LIMIT || 2),
    mihomoSelectorTimeoutMs: Number(env.MIHOMO_SELECTOR_TIMEOUT_MS || 55 * 1000),
    mihomoRecoveryNodeTimeoutMs: Number(env.MIHOMO_RECOVERY_NODE_TIMEOUT_MS || 12 * 1000),
    mihomoRecoveryFailureLimit: Number(env.MIHOMO_RECOVERY_FAILURE_LIMIT || 4),
    mihomoRecoveryHedgeNodeCount: Number(env.MIHOMO_RECOVERY_HEDGE_NODE_COUNT || 1),
    mihomoSelectionFile: env.MIHOMO_SELECTION_FILE || "/etc/mihomo/episode-selection.json",
    mihomoRefreshCommand: env.MIHOMO_REFRESH_COMMAND || path.join(rootDir, "scripts", "refresh-mihomo-provider.sh"),
    mihomoRefreshCheckFile: env.MIHOMO_REFRESH_CHECK_FILE || "/etc/mihomo/provider-last-check",
    mihomoRefreshIntervalMs: Number(env.MIHOMO_REFRESH_INTERVAL_MS || 30 * 60 * 1000),
    mihomoRefreshTimeoutMs: Number(env.MIHOMO_REFRESH_TIMEOUT_MS || 10 * 60 * 1000),
    upstreamNodeInsecureTls: !/^(0|false)$/i.test(env.UPSTREAM_NODE_INSECURE_TLS || "1"),
    upstreamRequestTimeoutMs: Number(env.UPSTREAM_REQUEST_TIMEOUT_MS || 25000),
    searchRequestTimeoutMs: Number(env.SEARCH_REQUEST_TIMEOUT_MS || 12000),
    searchRetryLimit: Number(env.SEARCH_RETRY_LIMIT || 0),
    detailRequestTimeoutMs: Number(env.DETAIL_REQUEST_TIMEOUT_MS || 12000),
    detailRetryLimit: Number(env.DETAIL_RETRY_LIMIT || 1),
    resolveRequestTimeoutMs: Number(env.RESOLVE_REQUEST_TIMEOUT_MS || 12000),
    resolveRetryLimit: Number(env.RESOLVE_RETRY_LIMIT || 0),
    upstreamInitialCookie: env.UPSTREAM_INITIAL_COOKIE || "",
    upstreamCdnChallengeRetries: Number(env.UPSTREAM_CDN_CHALLENGE_RETRIES || 2),
    fetchRetryLimit: Number(env.FETCH_RETRY_LIMIT || 2),
    upstreamMinIntervalMs: Number(env.UPSTREAM_MIN_INTERVAL_MS || 800),
    upstreamJitterMs: Number(env.UPSTREAM_JITTER_MS || 300),
    searchCacheTtlMs: Number(env.SEARCH_CACHE_TTL_MS || 5 * 60 * 1000),
    detailCacheTtlMs: Number(env.DETAIL_CACHE_TTL_MS || 5 * 60 * 1000),
    detailStaleTtlMs: Number(env.DETAIL_STALE_TTL_MS || 30 * 60 * 1000),
    resolveCacheTtlMs: Number(env.RESOLVE_CACHE_TTL_MS || 30 * 60 * 1000),
  };
}

function assertConfig(config) {
  if (!config.playerToken) {
    throw new Error("启动失败：请设置环境变量 PLAYER_TOKEN，例如：PLAYER_TOKEN='改成你的访问口令' node server.js");
  }

  if (!new Set(["direct", "proxy"]).has(config.upstreamProxyMode)) {
    throw new Error("启动失败：UPSTREAM_PROXY_MODE 仅支持 direct 或 proxy");
  }

  if (
    !Number.isSafeInteger(config.upstreamWorkerReadyTimeoutMs)
    || config.upstreamWorkerReadyTimeoutMs < 100
    || config.upstreamWorkerReadyTimeoutMs > MAX_TIMER_DELAY_MS
  ) {
    throw new Error(
      `启动失败：UPSTREAM_WORKER_READY_TIMEOUT_MS 必须是 100 至 ${MAX_TIMER_DELAY_MS} 的整数`,
    );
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
    ["DYTT_PUBLIC_SEARCH_MIN_INTERVAL_MS", config.dyttPublicSearchMinIntervalMs, 0],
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

  if (!Array.isArray(config.accessLogTrustedProxies)
    || config.accessLogTrustedProxies.some((ip) => net.isIP(ip) === 0)) {
    throw new Error("启动失败：ACCESS_LOG_TRUSTED_PROXIES 只能包含逗号分隔的 IP 地址");
  }
}

module.exports = {
  assertConfig,
  loadConfig,
};
