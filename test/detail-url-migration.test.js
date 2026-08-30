"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  hashDetailUrl,
  migrateLegacyVodDetailUrls,
  planTableMigration,
} = require("../src/server/services/detail-url-migration");
const { parseArgs } = require("../scripts/migrate-detail-urls");

const SEARCH_ORIGIN = "https://tskscn.com";
const LEGACY_URL = `${SEARCH_ORIGIN}/gs/vod/44327.html`;
const DETAIL_URL = "/gs/vod/44327.html";

function createFakePool({ recentRows = [], watchlistRows = [], updateCount = 1 } = {}) {
  const calls = [];
  const connection = {
    async beginTransaction() { calls.push({ type: "begin" }); },
    async commit() { calls.push({ type: "commit" }); },
    async rollback() { calls.push({ type: "rollback" }); },
    async query(sql) {
      calls.push({ type: "query", sql });
      return [/recent_plays/.test(sql) ? recentRows : watchlistRows, []];
    },
    async execute(sql, params = []) {
      calls.push({ type: "execute", sql, params });
      if (/GET_LOCK/.test(sql)) {
        return [[{ acquired: 1 }], []];
      }
      if (/RELEASE_LOCK/.test(sql)) {
        return [[{ released: 1 }], []];
      }
      return [{ affectedRows: updateCount }, []];
    },
    release() { calls.push({ type: "release" }); },
  };
  return {
    calls,
    pool: { async getConnection() { return connection; } },
  };
}

test("详情地址迁移计划只转换旧动态绝对地址并重算主键", () => {
  const rows = [
    { id: hashDetailUrl(LEGACY_URL), detail_url: LEGACY_URL },
    { id: "a".repeat(64), detail_url: `${SEARCH_ORIGIN}/mobile/ob/101.html` },
  ];
  const plan = planTableMigration(rows, SEARCH_ORIGIN);

  assert.equal(plan.length, 1);
  assert.equal(plan[0].detailUrl, DETAIL_URL);
  assert.equal(plan[0].nextId, hashDetailUrl(DETAIL_URL));
  assert.equal(plan[0].conflict, false);
});

test("正式迁移先备份，再在事务内更新两个仓库", async () => {
  const recentRow = { id: hashDetailUrl(LEGACY_URL), detail_url: LEGACY_URL, drama_name: "测试剧" };
  recentRow.status = "active";
  const deletedRecentRow = {
    ...recentRow,
    id: "c".repeat(64),
    detail_url: `${SEARCH_ORIGIN}/dytt/vod/83819.html`,
    status: "deleted",
  };
  const watchlistRow = { ...recentRow, id: "b".repeat(64) };
  const fake = createFakePool({
    recentRows: [recentRow, deletedRecentRow],
    watchlistRows: [watchlistRow],
  });
  const backups = [];

  const result = await migrateLegacyVodDetailUrls({
    pool: fake.pool,
    searchOrigin: SEARCH_ORIGIN,
    apply: true,
    backupFile: "/tmp/detail-url-backup.json",
    async writeBackup(...args) { backups.push(args); },
  });

  assert.equal(result.recentPlays, 1);
  assert.equal(result.watchlistItems, 1);
  assert.equal(backups.length, 1);
  assert.equal(fake.calls.filter((call) => /^UPDATE /.test(call.sql || "")).length, 2);
  assert.ok(fake.calls.some((call) => call.type === "begin"));
  assert.ok(fake.calls.some((call) => call.type === "commit"));
  assert.equal(fake.calls.some((call) => call.type === "rollback"), false);
  assert.equal(fake.calls.at(-1).type, "release");
});

test("目标主键已存在时拒绝迁移并回滚", async () => {
  const targetId = hashDetailUrl(DETAIL_URL);
  const fake = createFakePool({
    recentRows: [
      { id: hashDetailUrl(LEGACY_URL), detail_url: LEGACY_URL, status: "active" },
      { id: targetId, detail_url: DETAIL_URL, status: "active" },
    ],
  });

  await assert.rejects(
    () => migrateLegacyVodDetailUrls({
      pool: fake.pool,
      searchOrigin: SEARCH_ORIGIN,
      apply: true,
      backupFile: "/tmp/detail-url-backup.json",
      async writeBackup() {},
    }),
    /主键冲突/,
  );
  assert.ok(fake.calls.some((call) => call.type === "rollback"));
  assert.equal(fake.calls.some((call) => /^UPDATE /.test(call.sql || "")), false);
});

test("迁移命令正式模式要求停服确认和备份文件", () => {
  assert.deepEqual(parseArgs(["node", "script", "--dry-run"]), {
    apply: false,
    backupFile: "",
    serviceStopped: false,
  });
  assert.throws(() => parseArgs(["node", "script", "--apply"]), /必须停止服务/);
  assert.equal(parseArgs([
    "node",
    "script",
    "--apply",
    "--confirm-service-stopped",
    "--backup-file",
    "/tmp/backup.json",
  ]).apply, true);
});
