"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { assertConfig, loadConfig } = require("../src/server/config");
const { createUpstreamProxyStore } = require("../src/server/services/upstream-proxy-store");

test("开发环境默认使用上游直连", () => {
  const config = loadConfig({ PLAYER_TOKEN: "test-token" });

  assert.equal(config.nodeEnv, "development");
  assert.equal(config.upstreamProxyMode, "direct");
  assert.equal(config.upstreamProxyRequired, false);
  assert.equal(config.upstreamProxy, "");
  assert.match(config.vodUpstreamProxy, /127\.0\.0\.1:7891/);
  assert.equal(config.upstreamWorkerPrewarmEnabled, true);
  assert.equal(config.upstreamWorkerReadyTimeoutMs, 5000);
  assert.equal(config.accessLogEnabled, true);
  assert.equal(config.accessLogDbEnabled, true);
  assert.deepEqual(config.accessLogTrustedProxies, ["127.0.0.1", "::1"]);
});

test("生产环境默认使用五路上游代理", () => {
  const config = loadConfig({ NODE_ENV: "production", PLAYER_TOKEN: "test-token" });

  assert.equal(config.upstreamProxyMode, "proxy");
  assert.equal(config.upstreamProxyRequired, true);
  assert.match(config.upstreamProxy, /127\.0\.0\.1:7891/);
  assert.match(config.upstreamProxy, /127\.0\.0\.1:7895/);
  assert.equal(config.mihomoSelectorCommand, path.join(config.rootDir, "scripts/run-mihomo-selector.sh"));
  assert.equal(config.mihomoRefreshTimeoutMs, 10 * 60 * 1000);
  assert.equal(config.upstreamProxyPolicyFailureLimit, 1);
  assert.equal(config.upstreamCdnChallengeRetries, 2);
  assert.equal(config.mysqlHost, "127.0.0.1");
  assert.equal(config.mysqlPort, 3306);
  assert.equal(config.mysqlDatabase, "episode_player");
});

test("UPSTREAM_PROXY_MODE 可以覆盖环境默认行为", () => {
  const directConfig = loadConfig({
    NODE_ENV: "production",
    PLAYER_TOKEN: "test-token",
    UPSTREAM_PROXY_MODE: "direct",
    UPSTREAM_PROXY: "http://127.0.0.1:9999",
  });
  const proxyConfig = loadConfig({
    NODE_ENV: "development",
    PLAYER_TOKEN: "test-token",
    UPSTREAM_PROXY_MODE: "proxy",
    UPSTREAM_PROXY: "http://127.0.0.1:9999",
  });

  assert.equal(directConfig.upstreamProxyRequired, false);
  assert.equal(directConfig.upstreamProxy, "");
  assert.equal(directConfig.vodUpstreamProxy, "http://127.0.0.1:9999");
  assert.equal(proxyConfig.upstreamProxyRequired, true);
  assert.equal(proxyConfig.upstreamProxy, "http://127.0.0.1:9999");
});

test("worker 启动预建和 ready 超时支持环境变量覆盖", () => {
  const config = loadConfig({
    PLAYER_TOKEN: "test-token",
    UPSTREAM_WORKER_PREWARM: "0",
    UPSTREAM_WORKER_READY_TIMEOUT_MS: "2500",
  });

  assert.equal(config.upstreamWorkerPrewarmEnabled, false);
  assert.equal(config.upstreamWorkerReadyTimeoutMs, 2500);
  assert.doesNotThrow(() => assertConfig(config));
  assert.throws(
    () => assertConfig(loadConfig({
      PLAYER_TOKEN: "test-token",
      UPSTREAM_WORKER_READY_TIMEOUT_MS: "invalid",
    })),
    /UPSTREAM_WORKER_READY_TIMEOUT_MS/,
  );
});

test("直连模式提供单一的直连上游通道", () => {
  const store = createUpstreamProxyStore({
    upstreamProxy: "",
    upstreamProxyRegion: "",
    upstreamProxyRequired: false,
  });

  assert.deepEqual(store.getProxies(), [{ proxy: "", name: "直连" }]);
});

test("非法代理模式在启动校验时失败", () => {
  const config = loadConfig({
    PLAYER_TOKEN: "test-token",
    UPSTREAM_PROXY_MODE: "sometimes",
  });

  assert.throws(() => assertConfig(config), /仅支持 direct 或 proxy/);
});

test("可以显式关闭生产环境的自动节点重选", () => {
  const config = loadConfig({
    NODE_ENV: "production",
    PLAYER_TOKEN: "test-token",
    MIHOMO_SELECTOR_COMMAND: "",
  });

  assert.equal(config.mihomoSelectorCommand, "");
});

test("MySQL 连接配置支持环境变量并校验端口", () => {
  const config = loadConfig({
    PLAYER_TOKEN: "test-token",
    MYSQL_HOST: "db.internal",
    MYSQL_PORT: "3307",
    MYSQL_USER: "player",
    MYSQL_PASSWORD: "secret",
    MYSQL_DATABASE: "watch_history",
    MYSQL_CONNECTION_LIMIT: "8",
    MYSQL_SSL: "1",
  });

  assert.equal(config.mysqlHost, "db.internal");
  assert.equal(config.mysqlPort, 3307);
  assert.equal(config.mysqlUser, "player");
  assert.equal(config.mysqlDatabase, "watch_history");
  assert.equal(config.mysqlConnectionLimit, 8);
  assert.equal(config.mysqlSsl, true);

  assert.throws(() => assertConfig({ ...config, mysqlPort: 0 }), /MYSQL_PORT/);
});

test("访问日志文件和数据库写入可以统一或单独关闭", () => {
  const disabled = loadConfig({
    PLAYER_TOKEN: "test-token",
    ACCESS_LOG_ENABLED: "0",
  });
  const fileOnly = loadConfig({
    PLAYER_TOKEN: "test-token",
    ACCESS_LOG_DB_ENABLED: "false",
  });

  assert.equal(disabled.accessLogEnabled, false);
  assert.equal(disabled.accessLogDbEnabled, true);
  assert.equal(fileOnly.accessLogEnabled, true);
  assert.equal(fileOnly.accessLogDbEnabled, false);
});

test("OpenAI 兼容 AI 配置必须成套提供", () => {
  const disabled = loadConfig({ PLAYER_TOKEN: "test-token" });
  const partial = loadConfig({
    PLAYER_TOKEN: "test-token",
    AI_BASE_URL: "https://ai.example/v1/",
  });
  const enabled = loadConfig({
    PLAYER_TOKEN: "test-token",
    AI_BASE_URL: "https://ai.example/v1/",
    AI_API_KEY: "secret",
    AI_MODEL: "model-name",
    AI_REQUEST_TIMEOUT_MS: "45000",
    AI_RATE_LIMIT_MAX: "12",
    AI_RATE_LIMIT_WINDOW_MS: "30000",
  });

  assert.equal(disabled.aiBaseUrl, "");
  assert.doesNotThrow(() => assertConfig(disabled));
  assert.throws(() => assertConfig(partial), /必须同时设置/);
  assert.equal(enabled.aiBaseUrl, "https://ai.example/v1");
  assert.equal(
    loadConfig({
      PLAYER_TOKEN: "test-token",
      AI_BASE_URL: "https://ai.example/v1/?tenant=foo",
      AI_API_KEY: "secret",
      AI_MODEL: "model-name",
    }).aiBaseUrl,
    "https://ai.example/v1?tenant=foo",
  );
  assert.equal(enabled.aiApiKey, "secret");
  assert.equal(enabled.aiModel, "model-name");
  assert.equal(enabled.aiRequestTimeoutMs, 45000);
  assert.equal(enabled.aiRateLimitMax, 12);
  assert.equal(enabled.aiRateLimitWindowMs, 30000);
  assert.doesNotThrow(() => assertConfig(enabled));
  assert.throws(() => assertConfig({ ...enabled, aiBaseUrl: "file:///tmp/model" }), /AI_BASE_URL/);
  assert.throws(() => assertConfig({ ...enabled, aiBaseUrl: "http://[::1" }), /AI_BASE_URL/);
  assert.throws(() => assertConfig({ ...enabled, aiBaseUrl: "https://ai.example/v1#fragment" }), /AI_BASE_URL/);
});

test("AI_TOOLS 默认全部工具并拒绝未知名称", () => {
  const defaults = loadConfig({ PLAYER_TOKEN: "test-token" });
  assert.deepEqual(defaults.aiTools, ["web_search", "image_generation", "drama_search"]);
  assert.doesNotThrow(() => assertConfig(defaults));

  const custom = loadConfig({ PLAYER_TOKEN: "test-token", AI_TOOLS: "web_search" });
  assert.deepEqual(custom.aiTools, ["web_search"]);
  assert.doesNotThrow(() => assertConfig(custom));

  const invalid = loadConfig({ PLAYER_TOKEN: "test-token", AI_TOOLS: "web_search,file_reader" });
  assert.throws(() => assertConfig(invalid), /AI_TOOLS/);

  const cleared = loadConfig({ PLAYER_TOKEN: "test-token", AI_TOOLS: "" });
  assert.deepEqual(cleared.aiTools, []);
  assert.doesNotThrow(() => assertConfig(cleared));

  // 重复名称去重：否则会向上游下发重复的工具定义。
  const duplicated = loadConfig({
    PLAYER_TOKEN: "test-token",
    AI_TOOLS: "web_search, web_search ,drama_search,web_search",
  });
  assert.deepEqual(duplicated.aiTools, ["web_search", "drama_search"]);
  assert.doesNotThrow(() => assertConfig(duplicated));
});

test("AI_REASONING_EFFORT 默认 xhigh 并校验官方枚举", () => {
  const defaults = loadConfig({ PLAYER_TOKEN: "test-token" });
  assert.equal(defaults.aiReasoningEffort, "xhigh");

  const low = loadConfig({ PLAYER_TOKEN: "test-token", AI_REASONING_EFFORT: "low" });
  assert.equal(low.aiReasoningEffort, "low");
  assert.doesNotThrow(() => assertConfig(low));

  const unset = loadConfig({ PLAYER_TOKEN: "test-token", AI_REASONING_EFFORT: "" });
  assert.equal(unset.aiReasoningEffort, "");
  assert.doesNotThrow(() => assertConfig(unset));

  const invalid = loadConfig({ PLAYER_TOKEN: "test-token", AI_REASONING_EFFORT: "turbo" });
  assert.throws(() => assertConfig(invalid), /AI_REASONING_EFFORT/);
});

test("AI_HEARTBEAT_MS 默认 15000，可为 0（关闭）且拒绝非法值", () => {
  const defaults = loadConfig({ PLAYER_TOKEN: "test-token" });
  assert.equal(defaults.aiHeartbeatMs, 15000);
  assert.doesNotThrow(() => assertConfig(defaults));

  const disabled = loadConfig({ PLAYER_TOKEN: "test-token", AI_HEARTBEAT_MS: "0" });
  assert.equal(disabled.aiHeartbeatMs, 0);
  assert.doesNotThrow(() => assertConfig(disabled));

  const custom = loadConfig({ PLAYER_TOKEN: "test-token", AI_HEARTBEAT_MS: "30000" });
  assert.equal(custom.aiHeartbeatMs, 30000);
  assert.doesNotThrow(() => assertConfig(custom));

  const tooSmall = loadConfig({ PLAYER_TOKEN: "test-token", AI_HEARTBEAT_MS: "50" });
  assert.throws(() => assertConfig(tooSmall), /AI_HEARTBEAT_MS/);

  const notNumber = loadConfig({ PLAYER_TOKEN: "test-token", AI_HEARTBEAT_MS: "often" });
  assert.throws(() => assertConfig(notNumber), /AI_HEARTBEAT_MS/);
});

test("访问日志可信代理支持精确 IP 列表并拒绝非法值", () => {
  const config = loadConfig({
    PLAYER_TOKEN: "test-token",
    ACCESS_LOG_TRUSTED_PROXIES: "127.0.0.1, ::1, 172.18.0.5",
  });
  const invalid = loadConfig({
    PLAYER_TOKEN: "test-token",
    ACCESS_LOG_TRUSTED_PROXIES: "172.18.0.0/16",
  });

  assert.deepEqual(config.accessLogTrustedProxies, ["127.0.0.1", "::1", "172.18.0.5"]);
  assert.doesNotThrow(() => assertConfig(config));
  assert.throws(() => assertConfig(invalid), /ACCESS_LOG_TRUSTED_PROXIES/);
});
