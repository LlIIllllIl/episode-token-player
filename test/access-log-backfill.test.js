"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  BACKFILL_LOCK_NAME,
  MAX_FILE_ENTRIES,
  backfillAccessLogs,
  createAccessLogSignature,
  createBackfillPlan,
  readAccessLogFile,
} = require("../src/server/services/access-log-backfill");
const { parseArgs } = require("../scripts/backfill-access-logs");

const ENTRY = {
  closedEarly: 0,
  durationMs: 12,
  ip: "203.0.113.10",
  method: "GET",
  occurredAt: Date.parse("2026-08-06T00:00:00.000Z"),
  params: JSON.stringify({ b: 2, a: { y: 2, x: 1 } }),
  path: "/api/health",
  statusCode: 200,
};

function toDatabaseRow(entry, params = JSON.parse(entry.params)) {
  return {
    closed_early: entry.closedEarly,
    duration_ms: entry.durationMs,
    ip: entry.ip,
    method: entry.method,
    occurred_at: entry.occurredAt,
    params,
    path: entry.path,
    status_code: entry.statusCode,
  };
}

function toFileEntry(entry) {
  return {
    closedEarly: Boolean(entry.closedEarly),
    durationMs: entry.durationMs,
    ip: entry.ip,
    method: entry.method,
    params: JSON.parse(entry.params),
    path: entry.path,
    statusCode: entry.statusCode,
    time: new Date(entry.occurredAt).toISOString(),
  };
}

function createFakePool(databaseRows, { failInsert = false } = {}) {
  const calls = [];
  const connection = {
    async beginTransaction() {
      calls.push({ type: "begin" });
    },
    async commit() {
      calls.push({ type: "commit" });
    },
    async execute(sql, params = []) {
      calls.push({ params, sql, type: "execute" });
      if (/GET_LOCK/.test(sql)) return [[{ acquired: 1 }]];
      if (/RELEASE_LOCK/.test(sql)) return [[{ released: 1 }]];
      if (/^\s*SELECT occurred_at/.test(sql)) return [databaseRows];
      if (/^\s*INSERT INTO access_logs/.test(sql)) {
        if (failInsert) throw new Error("insert failed");
        return [{ affectedRows: params.length / 8 }];
      }
      throw new Error(`未处理 SQL：${sql}`);
    },
    release() {
      calls.push({ type: "release" });
    },
    async rollback() {
      calls.push({ type: "rollback" });
    },
  };

  return {
    calls,
    pool: {
      async getConnection() {
        calls.push({ type: "getConnection" });
        return connection;
      },
    },
  };
}

async function withLogFile(lines, callback) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "access-log-backfill-"));
  const filePath = path.join(directory, "access.log");
  try {
    await fs.writeFile(filePath, lines.join("\n"), "utf8");
    return await callback(filePath);
  } finally {
    await fs.rm(directory, { force: true, recursive: true });
  }
}

test("签名忽略 JSON 对象键顺序", () => {
  const reordered = { ...ENTRY, params: JSON.stringify({ a: { x: 1, y: 2 }, b: 2 }) };
  assert.equal(createAccessLogSignature(ENTRY), createAccessLogSignature(reordered));
});

test("回填计划按重复记录出现次数补足差额", () => {
  const second = { ...ENTRY, occurredAt: ENTRY.occurredAt + 1 };
  const plan = createBackfillPlan(
    [ENTRY, ENTRY, second],
    [toDatabaseRow(ENTRY), toDatabaseRow({ ...ENTRY, occurredAt: ENTRY.occurredAt + 2 })],
  );

  assert.equal(plan.alreadyPresent, 1);
  assert.equal(plan.duplicateFileRows, 1);
  assert.equal(plan.uniqueFileEntries, 2);
  assert.equal(plan.wouldInsert, 2);
  assert.deepEqual(plan.pendingEntries, [ENTRY, second]);
});

test("日志文件存在坏行时整批拒绝", async () => {
  await withLogFile([
    JSON.stringify(toFileEntry(ENTRY)),
    "{bad-json}",
  ], async (filePath) => {
    await assert.rejects(readAccessLogFile(filePath), /第 2 行无效/);
  });
});

test("日志文件超过条目上限时拒绝继续读取", async () => {
  await withLogFile([
    JSON.stringify(toFileEntry(ENTRY)),
    JSON.stringify(toFileEntry(ENTRY)),
  ], async (filePath) => {
    await assert.rejects(readAccessLogFile(filePath, { maxEntries: 1 }), /超过 1 条/);
  });
  assert.equal(MAX_FILE_ENTRIES, 250000);
});

test("正式模式必须单独指定并确认服务已停止", () => {
  assert.throws(
    () => parseArgs(["node", "script", "--apply"]),
    /必须停止日志写入服务/,
  );
  assert.throws(
    () => parseArgs(["node", "script", "--dry-run", "--apply", "--confirm-service-stopped"]),
    /不能重复或组合/,
  );
  assert.throws(
    () => parseArgs(["node", "script", "--apply", "--dry-run", "--confirm-service-stopped"]),
    /不能重复或组合/,
  );
  assert.deepEqual(
    parseArgs(["node", "script", "--apply", "--confirm-service-stopped"]),
    { apply: true, filePath: "", serviceStopped: true },
  );
});

test("只读预演不加锁、不启动事务也不插入", async () => {
  await withLogFile([JSON.stringify(toFileEntry(ENTRY))], async (filePath) => {
    const fake = createFakePool([toDatabaseRow(ENTRY)]);
    const result = await backfillAccessLogs({ filePath, pool: fake.pool });

    assert.equal(result.applied, false);
    assert.equal(result.alreadyPresent, 1);
    assert.equal(result.wouldInsert, 0);
    assert.ok(!fake.calls.some((call) => call.type === "begin"));
    assert.ok(!fake.calls.some((call) => /GET_LOCK|INSERT INTO/.test(call.sql || "")));
  });
});

test("正式回填在命名锁和事务内仅插入缺失记录", async () => {
  const second = { ...ENTRY, occurredAt: ENTRY.occurredAt + 1 };
  await withLogFile([
    JSON.stringify(toFileEntry(ENTRY)),
    JSON.stringify(toFileEntry(second)),
  ], async (filePath) => {
    const fake = createFakePool([toDatabaseRow(ENTRY)]);
    const result = await backfillAccessLogs({ apply: true, filePath, pool: fake.pool });
    const insert = fake.calls.find((call) => /^\s*INSERT INTO access_logs/.test(call.sql || ""));
    const lock = fake.calls.find((call) => /GET_LOCK/.test(call.sql || ""));
    const releaseLock = fake.calls.find((call) => /RELEASE_LOCK/.test(call.sql || ""));

    assert.deepEqual(lock.params, [BACKFILL_LOCK_NAME]);
    assert.deepEqual(releaseLock.params, [BACKFILL_LOCK_NAME]);
    assert.equal(insert.params.length, 8);
    assert.equal(result.inserted, 1);
    assert.ok(fake.calls.some((call) => call.type === "commit"));
    assert.ok(!fake.calls.some((call) => call.type === "rollback"));
  });
});

test("插入失败时回滚事务并释放命名锁", async () => {
  await withLogFile([JSON.stringify(toFileEntry(ENTRY))], async (filePath) => {
    const fake = createFakePool([], { failInsert: true });
    await assert.rejects(
      backfillAccessLogs({ apply: true, filePath, pool: fake.pool }),
      /insert failed/,
    );

    assert.ok(fake.calls.some((call) => call.type === "rollback"));
    assert.ok(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql || "")));
    assert.equal(fake.calls.at(-1).type, "release");
  });
});
