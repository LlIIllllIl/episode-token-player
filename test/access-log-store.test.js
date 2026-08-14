"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createAccessLogStore,
  normalizeAccessLogEntry,
} = require("../src/server/services/access-log-store");

const ENTRY = {
  time: "2026-08-06T05:11:55.000Z",
  ip: "203.0.113.8",
  method: "GET",
  path: "/api/search",
  params: { wd: "测试剧", token: "***masked***" },
  statusCode: 200,
  durationMs: 23,
  closedEarly: false,
};

function createFakePool() {
  const calls = [];

  return {
    calls,
    pool: {
      async query(sql) {
        calls.push({ type: "query", sql });
        return [[], []];
      },
      async execute(sql, params = []) {
        calls.push({ type: "execute", sql, params });
        return [{ affectedRows: 1 }, []];
      },
    },
  };
}

test("访问日志仓库会建表并参数化写入完整记录", async () => {
  const fake = createFakePool();
  const store = createAccessLogStore({ pool: fake.pool });

  await store.initialize();
  await store.append(ENTRY);

  const createTable = fake.calls.find((call) => call.type === "query");
  assert.match(createTable.sql, /CREATE TABLE IF NOT EXISTS access_logs/);
  assert.match(createTable.sql, /params JSON NOT NULL/);
  assert.match(createTable.sql, /access_logs_occurred_at_idx/);

  const insert = fake.calls.find((call) => call.type === "execute");
  assert.match(insert.sql, /INSERT INTO access_logs/);
  assert.deepEqual(insert.params, [
    Date.parse(ENTRY.time),
    ENTRY.ip,
    ENTRY.method,
    ENTRY.path,
    JSON.stringify(ENTRY.params),
    ENTRY.statusCode,
    ENTRY.durationMs,
    0,
  ]);
});

test("访问日志仓库限制短字段长度并校验数值", () => {
  const normalized = normalizeAccessLogEntry({
    ...ENTRY,
    ip: "x".repeat(300),
    method: "CUSTOM-METHOD-TOO-LONG",
    closedEarly: true,
  });

  assert.equal(normalized.ip.length, 255);
  assert.equal(normalized.method.length, 16);
  assert.equal(normalized.closedEarly, 1);
  assert.throws(
    () => normalizeAccessLogEntry({ ...ENTRY, durationMs: -1 }),
    /访问日志耗时不正确/,
  );
  assert.throws(
    () => normalizeAccessLogEntry({ ...ENTRY, time: "invalid" }),
    /访问日志时间不正确/,
  );
});

test("访问日志仓库排空时会等待所有在途写入", async () => {
  let finishWrite;
  const pool = {
    async query() {
      return [[], []];
    },
    execute() {
      return new Promise((resolve) => {
        finishWrite = resolve;
      });
    },
  };
  const store = createAccessLogStore({ pool });
  const writePromise = store.append(ENTRY);
  let flushed = false;
  const flushPromise = store.flush().then(() => {
    flushed = true;
  });

  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(flushed, false);

  finishWrite([{ affectedRows: 1 }, []]);
  await Promise.all([writePromise, flushPromise]);
  assert.equal(flushed, true);
});
