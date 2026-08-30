"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createVodApiStore,
  normalizeVodApiSource,
} = require("../src/server/services/vod-api-store");

const NOW = 1787443200000;
const SOURCE = {
  sourceId: "dytt",
  name: "电影天堂",
  apiBaseUrl: "https://caiji.example/api.php/provide/vod/",
  enabled: true,
  priority: 10,
  transportMode: "direct",
  hedgeEnabled: false,
  hedgeDelayMs: 300,
  hedgeMaxProxies: 5,
  publicSearchEnabled: true,
  publicSearchOrigin: "https://public.example",
};

function createFakePool({ seedInserted = true, rows = [], deleteCount = 1 } = {}) {
  const calls = [];
  const connection = {
    async execute(sql, params = []) {
      calls.push({ type: "connection-execute", sql, params });
      if (/GET_LOCK/.test(sql)) {
        return [[{ acquired: 1 }], []];
      }
      if (/RELEASE_LOCK/.test(sql)) {
        return [[{ released: 1 }], []];
      }
      if (/INSERT INTO vod_api_sources/.test(sql)) {
        return [{ affectedRows: 1 }, []];
      }
      if (/SELECT created_at/.test(sql)) {
        return [[{ createdAt: NOW }], []];
      }
      if (/DELETE FROM vod_api_sources/.test(sql)) {
        return [{ affectedRows: deleteCount }, []];
      }
      return [[], []];
    },
    async beginTransaction() {
      calls.push({ type: "begin" });
    },
    async commit() {
      calls.push({ type: "commit" });
    },
    async rollback() {
      calls.push({ type: "rollback" });
    },
    release() {
      calls.push({ type: "release" });
    },
  };
  return {
    calls,
    pool: {
      async query(sql) {
        calls.push({ type: "query", sql });
        return [[], []];
      },
      async execute(sql, params = []) {
        calls.push({ type: "pool-execute", sql, params });
        if (/INSERT IGNORE INTO vod_api_registry_meta/.test(sql)) {
          return [{ affectedRows: seedInserted ? 1 : 0 }, []];
        }
        if (/FROM vod_api_sources/.test(sql)) {
          return [rows, []];
        }
        return [[], []];
      },
      async getConnection() {
        calls.push({ type: "get-connection" });
        return connection;
      },
    },
  };
}

test("VOD 片源配置会校验并规范化来源级请求策略", () => {
  const item = normalizeVodApiSource({
    ...SOURCE,
    sourceId: "  Dytt_2  ",
    transportMode: "proxy",
    hedgeEnabled: true,
    hedgeMaxProxies: 3,
  });

  assert.equal(item.sourceId, "dytt_2");
  assert.equal(item.apiBaseUrl, SOURCE.apiBaseUrl);
  assert.equal(item.transportMode, "proxy");
  assert.equal(item.hedgeMaxProxies, 3);
  assert.throws(() => normalizeVodApiSource({ ...SOURCE, sourceId: "2bad" }), /来源 ID/);
  assert.throws(() => normalizeVodApiSource({ ...SOURCE, apiBaseUrl: "file:///tmp/a" }), /地址不正确/);
  assert.throws(
    () => normalizeVodApiSource({ ...SOURCE, publicSearchOrigin: "https://public.example/path" }),
    /http\/https 源地址/,
  );
});

test("VOD 片源仓库只在首次建表时写入默认来源", async () => {
  const first = createFakePool({ seedInserted: true });
  const firstStore = createVodApiStore({ pool: first.pool, defaultSource: SOURCE, now: () => NOW });
  await firstStore.initialize();

  assert.equal(
    first.calls.filter((call) => /INSERT INTO vod_api_sources/.test(call.sql || "")).length,
    1,
  );
  assert.ok(first.calls.some((call) => call.type === "commit"));

  const existing = createFakePool({ seedInserted: false });
  const existingStore = createVodApiStore({ pool: existing.pool, defaultSource: SOURCE, now: () => NOW });
  await existingStore.initialize();
  assert.equal(
    existing.calls.some((call) => /INSERT INTO vod_api_sources/.test(call.sql || "")),
    false,
  );
});

test("VOD 片源仓库支持列表、更新和删除", async () => {
  const fake = createFakePool({
    rows: [{
      ...SOURCE,
      enabled: 1,
      hedgeEnabled: 0,
      publicSearchEnabled: 1,
      createdAt: NOW,
      updatedAt: NOW,
    }],
  });
  const store = createVodApiStore({ pool: fake.pool, now: () => NOW });

  const listed = await store.list();
  const saved = await store.upsert(SOURCE);
  const removed = await store.remove(SOURCE.sourceId);

  assert.equal(listed[0].name, SOURCE.name);
  assert.equal(listed[0].enabled, true);
  assert.equal(listed[0].hedgeEnabled, false);
  assert.equal(saved.updatedAt, NOW);
  assert.equal(removed, true);
  assert.ok(fake.calls.some((call) => /ON DUPLICATE KEY UPDATE/.test(call.sql || "")));
  assert.ok(fake.calls.some((call) => /DELETE FROM vod_api_sources/.test(call.sql || "")));
});
