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
  assert.equal(proxyConfig.upstreamProxyRequired, true);
  assert.equal(proxyConfig.upstreamProxy, "http://127.0.0.1:9999");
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
