"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { assertConfig, loadConfig } = require("../src/server/config");

test("基础配置默认使用直连上游", () => {
  const config = loadConfig({ PLAYER_TOKEN: "test-token" });

  assert.equal(config.nodeEnv, "development");
  assert.equal(config.upstreamNodeInsecureTls, true);
  assert.equal(config.upstreamRequestTimeoutMs, 25000);
  assert.equal(config.accessLogEnabled, true);
  assert.equal(config.accessLogDbEnabled, true);
});

test("生产环境保留裸直连采集配置", () => {
  const config = loadConfig({ NODE_ENV: "production", PLAYER_TOKEN: "test-token" });

  assert.equal(config.upstreamNodeInsecureTls, true);
  assert.equal(config.upstreamRequestTimeoutMs, 25000);
  assert.equal(config.mysqlHost, "127.0.0.1");
  assert.equal(config.mysqlPort, 3306);
  assert.equal(config.mysqlDatabase, "episode_player");
});

test("上游直连超时支持环境变量覆盖", () => {
  const config = loadConfig({
    PLAYER_TOKEN: "test-token",
    UPSTREAM_REQUEST_TIMEOUT_MS: "2500",
  });

  assert.equal(config.upstreamRequestTimeoutMs, 2500);
  assert.doesNotThrow(() => assertConfig(config));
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

test("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 默认空并解析自建内网 RSS 白名单", () => {
  const defaults = loadConfig({ PLAYER_TOKEN: "test-token" });
  assert.deepEqual(defaults.idolFeedAllowedPrivateHosts, []);
  assert.doesNotThrow(() => assertConfig(defaults));

  const config = loadConfig({
    PLAYER_TOKEN: "test-token",
    IDOL_FEED_ALLOWED_PRIVATE_HOSTS: [
      "127.0.0.1:1200",
      " localhost:1200 ",
      "http://rss.local:8443",
      "[::1]:1200",
      "rsshub.internal",
      "127.0.0.1:1200",
      "[0000::0001]:1200",
    ].join(","),
  });
  assert.deepEqual(config.idolFeedAllowedPrivateHosts, [
    "127.0.0.1:1200",
    "localhost:1200",
    "http://rss.local:8443",
    "[::1]:1200",
    "rsshub.internal",
    "[0000::0001]:1200",
  ]);
  assert.doesNotThrow(() => assertConfig(config));

  for (const invalid of [
    "*",
    "127.0.0.1:1200/feed.xml",
    "http://127.0.0.1:1200/feed.xml?token=x",
    "127.0.0.1:abc",
    "127.0.0.1:",
    "[::1]:abc",
    "foo:bar",
    "169.254.169.254",
    "169.254.0.23",
    "fe80::1",
    // 非规范写法必须先规范化再命中元数据硬拦截。
    "0:0:0:0:0:0:0:0",
    "0:0:0:0:0:ffff:169.254.0.23",
    "2851995671",
    "ff02::1",
  ]) {
    const bad = loadConfig({
      PLAYER_TOKEN: "test-token",
      IDOL_FEED_ALLOWED_PRIVATE_HOSTS: invalid,
    });
    assert.throws(() => assertConfig(bad), /IDOL_FEED_ALLOWED_PRIVATE_HOSTS/, invalid);
  }
});

test("可信代理跳数默认关闭并拒绝非法取值", () => {
  const config = loadConfig({ PLAYER_TOKEN: "test-token" });
  assert.equal(config.accessLogTrustedProxyHops, 0);
  assert.doesNotThrow(() => assertConfig(config));

  const behindProxy = loadConfig({
    PLAYER_TOKEN: "test-token",
    ACCESS_LOG_TRUSTED_PROXY_HOPS: "1",
  });
  assert.equal(behindProxy.accessLogTrustedProxyHops, 1);
  assert.doesNotThrow(() => assertConfig(behindProxy));

  for (const invalid of ["-1", "1.5", "11", "abc"]) {
    const bad = loadConfig({
      PLAYER_TOKEN: "test-token",
      ACCESS_LOG_TRUSTED_PROXY_HOPS: invalid,
    });
    assert.throws(() => assertConfig(bad), /ACCESS_LOG_TRUSTED_PROXY_HOPS/);
  }
});

test("图片代理磁盘缓存配置提供安全默认值并支持关闭与校验", () => {
  const defaults = loadConfig({ PLAYER_TOKEN: "test-token" });
  assert.match(defaults.idolFeedMediaCacheDir, /tmp[/\\]media-cache$/);
  assert.equal(defaults.idolFeedMediaCacheMaxBytes, 512 * 1024 * 1024);
  assert.equal(defaults.idolFeedMediaCacheTtlMs, 7 * 24 * 60 * 60 * 1000);
  assert.doesNotThrow(() => assertConfig(defaults));

  const disabled = loadConfig({
    PLAYER_TOKEN: "test-token",
    IDOL_FEED_MEDIA_CACHE_DIR: "",
    IDOL_FEED_MEDIA_CACHE_MAX_BYTES: "0",
  });
  assert.equal(disabled.idolFeedMediaCacheDir, "");
  assert.equal(disabled.idolFeedMediaCacheMaxBytes, 0);
  assert.doesNotThrow(() => assertConfig(disabled));

  const emptyMaxBytesFallsBack = loadConfig({
    PLAYER_TOKEN: "test-token",
    IDOL_FEED_MEDIA_CACHE_MAX_BYTES: "",
  });
  assert.equal(emptyMaxBytesFallsBack.idolFeedMediaCacheMaxBytes, 512 * 1024 * 1024);

  const badMax = loadConfig({
    PLAYER_TOKEN: "test-token",
    IDOL_FEED_MEDIA_CACHE_MAX_BYTES: "-10",
  });
  assert.throws(() => assertConfig(badMax), /IDOL_FEED_MEDIA_CACHE_MAX_BYTES/);

  const badTtl = loadConfig({
    PLAYER_TOKEN: "test-token",
    IDOL_FEED_MEDIA_CACHE_TTL_MS: "500",
  });
  assert.throws(() => assertConfig(badTtl), /IDOL_FEED_MEDIA_CACHE_TTL_MS/);
});
