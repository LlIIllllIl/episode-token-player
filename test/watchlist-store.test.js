"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createWatchlistStore,
  normalizeWatchlistItem,
} = require("../src/server/services/watchlist-store");

const SEARCH_ORIGIN = "https://tskscn.com";
const NOW = 1787443200000;

function createFakePool(options = {}) {
  const calls = [];
  const rows = options.rows || [];
  const connection = {
    async execute(sql, params = []) {
      calls.push({ type: "connection-execute", sql, params });
      if (/GET_LOCK/.test(sql)) {
        return [[{ acquired: options.lockAcquired === false ? 0 : 1 }], []];
      }
      if (/RELEASE_LOCK/.test(sql)) {
        return [[{ released: 1 }], []];
      }
      if (/INSERT INTO watchlist_items/.test(sql)) {
        if (options.failInsert) {
          throw new Error("insert failed");
        }
        return [{ affectedRows: 1 }, []];
      }
      if (/DELETE FROM watchlist_items/.test(sql)) {
        return [{ affectedRows: options.deleteCount ?? 1 }, []];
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
        return [rows, []];
      },
      async getConnection() {
        calls.push({ type: "get-connection" });
        return connection;
      },
    },
  };
}

const INPUT = {
  detailUrl: `${SEARCH_ORIGIN}/mobile/ob/101.html#episode`,
  dramaName: "《繁花》",
  cover: "https://img.example/cover.webp",
  remark: "更新至 30 集",
  meta: "2024 · 国产剧",
  actors: "主演：胡歌",
};

test("待看条目会规范化详情地址和展示字段", () => {
  const item = normalizeWatchlistItem(INPUT, SEARCH_ORIGIN);

  assert.equal(item.detailUrl, `${SEARCH_ORIGIN}/mobile/ob/101.html`);
  assert.equal(item.dramaName, "繁花");
  assert.match(item.id, /^[a-f0-9]{64}$/);
  assert.equal(item.cover, "https://img.example/cover.webp");
  assert.throws(
    () => normalizeWatchlistItem({ ...INPUT, detailUrl: "https://evil.example/drama" }, SEARCH_ORIGIN),
    /不属于允许的片库/,
  );
  assert.throws(
    () => normalizeWatchlistItem({ ...INPUT, cover: "javascript:alert(1)" }, SEARCH_ORIGIN),
    /封面地址不正确/,
  );
});

test("待看仓库初始化、幂等写入、查询和删除使用独立表", async () => {
  const fake = createFakePool({ rows: [{
    id: "a".repeat(64),
    detailUrl: `${SEARCH_ORIGIN}/mobile/ob/101.html`,
    dramaName: "繁花",
    cover: "",
    remark: "",
    meta: "",
    actors: "",
    createdAt: NOW,
    updatedAt: NOW,
  }] });
  const store = createWatchlistStore({
    pool: fake.pool,
    searchOrigin: SEARCH_ORIGIN,
    now: () => NOW,
  });

  await store.initialize();
  const item = await store.upsert(INPUT);
  const listed = await store.list();
  const removed = await store.remove(item.id);
  const cleared = await store.clear();

  assert.equal(item.updatedAt, NOW);
  assert.equal(listed[0].dramaName, "繁花");
  assert.equal(removed, true);
  assert.equal(cleared, 1);
  assert.ok(fake.calls.some((call) => call.type === "query" && /CREATE TABLE IF NOT EXISTS watchlist_items/.test(call.sql)));
  assert.ok(fake.calls.some((call) => call.type === "connection-execute" && /INSERT INTO watchlist_items/.test(call.sql)));
  assert.ok(fake.calls.some((call) => call.type === "connection-execute" && /DELETE FROM watchlist_items/.test(call.sql)));
  assert.ok(fake.calls.filter((call) => call.type === "release").length >= 3);
  assert.ok(fake.calls.some((call) => call.type === "commit"));
});

test("待看仓库写入失败会回滚并释放连接", async () => {
  const fake = createFakePool({ failInsert: true });
  const store = createWatchlistStore({ pool: fake.pool, searchOrigin: SEARCH_ORIGIN });

  await assert.rejects(() => store.upsert(INPUT), /insert failed/);
  assert.ok(fake.calls.some((call) => call.type === "rollback"));
  assert.ok(fake.calls.some((call) => call.type === "release"));
  assert.equal(fake.calls.some((call) => call.type === "commit"), false);
});

test("待看仓库在命名锁不可用时返回 503", async () => {
  const fake = createFakePool({ lockAcquired: false });
  const store = createWatchlistStore({ pool: fake.pool, searchOrigin: SEARCH_ORIGIN });

  await assert.rejects(
    () => store.upsert(INPUT),
    (error) => error.statusCode === 503 && /写入繁忙/.test(error.message),
  );
  assert.ok(fake.calls.some((call) => call.type === "release"));
});
