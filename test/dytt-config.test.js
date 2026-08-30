"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { assertConfig, loadConfig } = require("../src/server/config");

test("DYTT API 默认启用 HTTPS 地址并支持覆盖", () => {
  const defaults = loadConfig({ PLAYER_TOKEN: "test-token" });
  const custom = loadConfig({
    PLAYER_TOKEN: "test-token",
    DYTT_API_BASE_URL: "http://example.test/api.php/provide/vod/",
  });

  assert.equal(defaults.dyttApiBaseUrl, "https://caiji.dyttzyapi.com/api.php/provide/vod/");
  assert.equal(defaults.dyttPublicSearchEnabled, true);
  assert.equal(defaults.dyttPublicSearchOrigin, "https://dyttzyw.com");
  assert.equal(defaults.dyttPublicSearchCacheTtlMs, 900000);
  assert.equal(defaults.dyttPublicSearchMinIntervalMs, 3000);
  assert.equal(custom.dyttApiBaseUrl, "http://example.test/api.php/provide/vod/");
  assert.doesNotThrow(() => assertConfig(defaults));
  assert.doesNotThrow(() => assertConfig(custom));
});

test("DYTT 公开搜索支持关闭，并校验站点源地址和风控计时配置", () => {
  const disabled = loadConfig({
    PLAYER_TOKEN: "test-token",
    DYTT_PUBLIC_SEARCH_ENABLED: "0",
    DYTT_PUBLIC_SEARCH_ORIGIN: "http://example.test",
    DYTT_PUBLIC_SEARCH_CACHE_TTL_MS: "1000",
    DYTT_PUBLIC_SEARCH_MIN_INTERVAL_MS: "0",
  });

  assert.equal(disabled.dyttPublicSearchEnabled, false);
  assert.doesNotThrow(() => assertConfig(disabled));

  for (const value of ["file:///tmp/search", "https://user:pass@example.test", "https://example.test/path"]) {
    const config = loadConfig({ PLAYER_TOKEN: "test-token", DYTT_PUBLIC_SEARCH_ORIGIN: value });
    assert.throws(() => assertConfig(config), /DYTT_PUBLIC_SEARCH_ORIGIN/);
  }

  const invalidTimer = loadConfig({
    PLAYER_TOKEN: "test-token",
    DYTT_PUBLIC_SEARCH_MIN_INTERVAL_MS: "-1",
  });
  assert.throws(() => assertConfig(invalidTimer), /DYTT_PUBLIC_SEARCH_MIN_INTERVAL_MS/);
});

test("DYTT_API_BASE_URL 拒绝非 HTTP 协议、凭据、查询和片段", () => {
  const invalidValues = [
    "file:///tmp/dytt.json",
    "https://user:pass@example.test/api/",
    "https://example.test/api/?token=secret",
    "https://example.test/api/#fragment",
  ];

  for (const value of invalidValues) {
    const config = loadConfig({ PLAYER_TOKEN: "test-token", DYTT_API_BASE_URL: value });
    assert.throws(() => assertConfig(config), /DYTT_API_BASE_URL/);
  }
});
