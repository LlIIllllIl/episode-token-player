"use strict";

const net = require("node:net");
const path = require("path");

const DEFAULT_ACCESS_LOG_TRUSTED_PROXIES = "127.0.0.1,::1";

function parseTrustedProxyIps(value) {
  return String(value || DEFAULT_ACCESS_LOG_TRUSTED_PROXIES)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function loadConfig(env = process.env) {
  const rootDir = path.resolve(__dirname, "../..");
  const nodeEnv = String(env.NODE_ENV || "development").trim().toLowerCase();
  const upstreamProxyMode = String(
    env.UPSTREAM_PROXY_MODE || (nodeEnv === "production" ? "proxy" : "direct"),
  ).trim().toLowerCase();
  const upstreamProxyEnabled = upstreamProxyMode === "proxy";
  const defaultSelectorCommand = upstreamProxyEnabled ? path.join(rootDir, "scripts/run-mihomo-selector.sh") : "";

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
    mysqlHost: env.MYSQL_HOST || "127.0.0.1",
    mysqlPort: Number(env.MYSQL_PORT || 3306),
    mysqlUser: env.MYSQL_USER || "episode_player",
    mysqlPassword: env.MYSQL_PASSWORD || "",
    mysqlDatabase: env.MYSQL_DATABASE || "episode_player",
    mysqlConnectionLimit: Number(env.MYSQL_CONNECTION_LIMIT || 5),
    mysqlConnectTimeoutMs: Number(env.MYSQL_CONNECT_TIMEOUT_MS || 10000),
    mysqlSsl: /^(1|true)$/i.test(env.MYSQL_SSL || "0"),
    searchOrigin: env.SEARCH_ORIGIN || "https://tskscn.com",
    defaultParsePlayer: env.DEFAULT_PARSE_PLAYER || "https://vip.vipuuvip.com/?url=",
    upstreamProxyMode,
    upstreamProxy: upstreamProxyEnabled
      ? env.UPSTREAM_PROXY ||
        "http://127.0.0.1:7891,http://127.0.0.1:7892,http://127.0.0.1:7893,http://127.0.0.1:7894,http://127.0.0.1:7895"
      : "",
    upstreamHedgeDelayMs: Number(env.UPSTREAM_HEDGE_DELAY_MS || 300),
    upstreamAffinityHedgeDelayMs: Number(env.UPSTREAM_AFFINITY_HEDGE_DELAY_MS || 2500),
    upstreamHedgeMaxProxies: Number(env.UPSTREAM_HEDGE_MAX_PROXIES || 5),
    upstreamClient: env.UPSTREAM_CLIENT || "curl_cffi",
    upstreamPythonPath: env.UPSTREAM_PYTHON_PATH || "python3",
    upstreamCurlImpersonate: env.UPSTREAM_CURL_IMPERSONATE || "chrome142",
    upstreamProxyRegion: env.UPSTREAM_PROXY_REGION || "香港/台湾/新加坡",
    upstreamProxyRequired: upstreamProxyEnabled,
    upstreamProxyTimeoutFailureLimit: Number(env.UPSTREAM_PROXY_TIMEOUT_FAILURE_LIMIT || 3),
    upstreamProxyTimeoutCooldownMs: Number(env.UPSTREAM_PROXY_TIMEOUT_COOLDOWN_MS || 15 * 60 * 1000),
    upstreamProxyPolicyFailureLimit: Number(env.UPSTREAM_PROXY_POLICY_FAILURE_LIMIT || 1),
    upstreamProxyPolicyCooldownMs: Number(env.UPSTREAM_PROXY_POLICY_COOLDOWN_MS || 2 * 60 * 1000),
    mihomoSelectorCommand:
      env.MIHOMO_SELECTOR_COMMAND === undefined ? defaultSelectorCommand : env.MIHOMO_SELECTOR_COMMAND,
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

  if (!config.mysqlHost || !config.mysqlUser || !config.mysqlDatabase) {
    throw new Error("启动失败：请完整设置 MYSQL_HOST、MYSQL_USER 和 MYSQL_DATABASE");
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
