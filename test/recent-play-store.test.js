"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createRecentPlayStore, normalizeRecentPlay } = require("../src/server/services/recent-play-store");

const SEARCH_ORIGIN = "https://tskscn.com";
const NOW = 1722744000000;
const SOFT_DELETE_COLUMNS = [
  {
    columnName: "status",
    dataType: "varchar",
    columnType: "varchar(16)",
    maxLength: 16,
    isNullable: "NO",
    columnDefault: "active",
  },
  {
    columnName: "deleted_at",
    dataType: "bigint",
    columnType: "bigint unsigned",
    maxLength: null,
    isNullable: "YES",
    columnDefault: null,
  },
];
const SOFT_DELETE_INDEX = [
  { indexName: "recent_plays_status_updated_at_idx", seqInIndex: 1, columnName: "status", nonUnique: 1 },
  { indexName: "recent_plays_status_updated_at_idx", seqInIndex: 2, columnName: "updated_at", nonUnique: 1 },
];
const DRAMA_NAME_INDEX = [
  { indexName: "recent_plays_drama_name_uq", seqInIndex: 1, columnName: "drama_name", nonUnique: 0 },
];
const SCHEMA_INDEXES = {
  recent_plays_status_updated_at_idx: SOFT_DELETE_INDEX,
  recent_plays_drama_name_uq: DRAMA_NAME_INDEX,
};

function createFakePool({
  rows = [],
  storedRows = [],
  schemaRows = [],
  schemaColumns = SOFT_DELETE_COLUMNS,
  schemaIndexes = SCHEMA_INDEXES,
  failInsert = false,
  failRollback = false,
  acquireLock = true,
} = {}) {
  const calls = [];
  const connection = {
    async beginTransaction() {
      calls.push({ type: "begin" });
    },
    async execute(sql, params = []) {
      calls.push({ type: "connection-execute", sql, params });
      if (/GET_LOCK/.test(sql)) {
        return [[{ acquired: acquireLock ? 1 : 0 }], []];
      }
      if (/RELEASE_LOCK/.test(sql)) {
        return [[{ released: 1 }], []];
      }
      if (/information_schema\.COLUMNS/.test(sql)) {
        return [schemaColumns, []];
      }
      if (/information_schema\.STATISTICS/.test(sql)) {
        return [schemaIndexes[params[0]] || [], []];
      }
      if (failInsert && /INSERT INTO recent_plays/.test(sql)) {
        throw new Error("insert failed");
      }
      if (/SELECT id, drama_name AS dramaName/.test(sql)) {
        return [schemaRows, []];
      }
      if (/^\s*SELECT id\s+FROM recent_plays\s+WHERE drama_name/.test(sql)) {
        return [storedRows, []];
      }
      return [{ affectedRows: 1 }, []];
    },
    async commit() {
      calls.push({ type: "commit" });
    },
    async rollback() {
      calls.push({ type: "rollback" });
      if (failRollback) {
        throw new Error("rollback failed");
      }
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
        if (/^SELECT/.test(sql.trim())) {
          return [rows, []];
        }
        return [{ affectedRows: 1 }, []];
      },
      async getConnection() {
        calls.push({ type: "get-connection" });
        return connection;
      },
      async end() {
        calls.push({ type: "end" });
      },
    },
  };
}

test("最近播放输入会规范化并拒绝跨域详情地址", () => {
  const item = normalizeRecentPlay(
    {
      detailUrl: `${SEARCH_ORIGIN}/mobile/ob/101.html#episode`,
      dramaName: " 《繁花》 ",
      sourceId: "2",
      episodeIndex: 4,
      episodeNumber: 5,
      episodeTitle: "第 05 集",
    },
    SEARCH_ORIGIN,
  );

  assert.equal(item.detailUrl, `${SEARCH_ORIGIN}/mobile/ob/101.html`);
  assert.equal(item.dramaName, "繁花");
  assert.equal(item.episodeIndex, 4);
  assert.match(item.id, /^[a-f0-9]{64}$/);

  const nestedTitleItem = normalizeRecentPlay({ ...item, dramaName: "《《繁花》》" }, SEARCH_ORIGIN);
  assert.equal(nestedTitleItem.dramaName, "《繁花》");

  assert.throws(
    () => normalizeRecentPlay({ ...item, detailUrl: "https://evil.example/mobile/ob/101.html" }, SEARCH_ORIGIN),
    /不属于允许的片库/,
  );
  assert.throws(() => normalizeRecentPlay({ ...item, episodeIndex: -1 }, SEARCH_ORIGIN), /集数索引/);
});

test("MySQL 仓库按剧名写入并裁剪旧记录", async () => {
  const fake = createFakePool({ storedRows: [{ id: "a".repeat(64) }] });
  const store = createRecentPlayStore({
    pool: fake.pool,
    searchOrigin: SEARCH_ORIGIN,
    maxItems: 3,
    now: () => NOW,
  });

  await store.initialize();
  const item = await store.upsert({
    detailUrl: `${SEARCH_ORIGIN}/mobile/ob/101.html`,
    dramaName: "繁花",
    sourceId: "1",
    episodeIndex: 2,
    episodeNumber: 3,
    episodeTitle: "第 03 集",
  });

  assert.equal(item.updatedAt, NOW);
  assert.equal(item.id, "a".repeat(64));
  const createTable = fake.calls.find((call) => call.type === "query" && /CREATE TABLE IF NOT EXISTS/.test(call.sql));
  assert.match(createTable.sql, /status VARCHAR\(16\) NOT NULL DEFAULT 'active'/);
  assert.match(createTable.sql, /deleted_at BIGINT UNSIGNED/);
  assert.match(createTable.sql, /UNIQUE KEY recent_plays_drama_name_uq \(drama_name\)/);
  const insert = fake.calls.find((call) => call.type === "connection-execute" && /INSERT INTO recent_plays/.test(call.sql));
  assert.match(insert.sql, /status = \?/);
  assert.match(insert.sql, /deleted_at = NULL/);
  assert.equal(insert.params.at(-1), "active");
  assert.doesNotMatch(insert.sql, /\n\s+id = \?/);
  const stored = fake.calls.find((call) => /^\s*SELECT id\s+FROM recent_plays\s+WHERE drama_name/.test(call.sql || ""));
  assert.deepEqual(stored.params, ["繁花"]);
  const prune = fake.calls.find((call) => call.type === "connection-execute" && /retained_recent_plays/.test(call.sql));
  assert.match(prune.sql, /^UPDATE recent_plays/);
  assert.match(prune.sql, /WHERE status = \?/);
  assert.match(prune.sql, /LIMIT 3/);
  assert.deepEqual(prune.params, ["deleted", NOW, "active", "active"]);
  assert.equal(fake.calls.some((call) => /DELETE FROM recent_plays/.test(call.sql || "")), false);
  assert.equal(fake.calls.some((call) => /ALTER TABLE recent_plays/.test(call.sql || "")), false);
  assert.ok(fake.calls.some((call) => call.type === "connection-execute" && /GET_LOCK/.test(call.sql)));
  assert.ok(fake.calls.some((call) => call.type === "connection-execute" && /RELEASE_LOCK/.test(call.sql)));
  assert.ok(fake.calls.some((call) => call.type === "commit"));
  assert.ok(fake.calls.some((call) => call.type === "release"));
});

test("现有表会在迁移锁内补齐软删除结构和剧名唯一索引", async () => {
  const rawDramaName = "《繁花》电视剧高清完整版在线观看 - 星空影院";
  const fake = createFakePool({
    schemaColumns: [],
    schemaIndexes: {},
    schemaRows: [{ id: "a".repeat(64), dramaName: rawDramaName }],
  });
  const store = createRecentPlayStore({ pool: fake.pool, searchOrigin: SEARCH_ORIGIN });

  await store.initialize();

  const alterations = fake.calls.filter((call) => /ALTER TABLE recent_plays/.test(call.sql || ""));
  assert.equal(alterations.length, 4);
  assert.ok(alterations.some((call) => /ADD COLUMN status/.test(call.sql)));
  assert.ok(alterations.some((call) => /ADD COLUMN deleted_at/.test(call.sql)));
  assert.ok(alterations.some((call) => /ADD INDEX recent_plays_status_updated_at_idx/.test(call.sql)));
  assert.ok(alterations.some((call) => /ADD UNIQUE INDEX recent_plays_drama_name_uq/.test(call.sql)));
  const deduplicate = fake.calls.find((call) => /DELETE stale/.test(call.sql || ""));
  const addIndex = alterations.find((call) => /ADD UNIQUE INDEX recent_plays_drama_name_uq/.test(call.sql));
  const normalizeName = fake.calls.find((call) => /UPDATE recent_plays SET drama_name/.test(call.sql || ""));
  assert.deepEqual(normalizeName.params, ["繁花", "a".repeat(64), rawDramaName]);
  assert.match(deduplicate.sql, /stale\.drama_name = keeper\.drama_name/);
  assert.ok(fake.calls.indexOf(normalizeName) < fake.calls.indexOf(deduplicate));
  assert.ok(fake.calls.indexOf(deduplicate) < fake.calls.indexOf(addIndex));
  assert.ok(fake.calls.some((call) => (
    /GET_LOCK/.test(call.sql || "")
    && call.params[0] === "episode-player:recent-plays-schema"
  )));
  assert.ok(fake.calls.some((call) => call.type === "release"));
});

test("迁移拒绝不兼容的软删除字段和同名索引", async () => {
  const incompatibleColumn = createFakePool({
    schemaColumns: [
      { ...SOFT_DELETE_COLUMNS[0], columnDefault: "deleted" },
      SOFT_DELETE_COLUMNS[1],
    ],
  });
  const incompatibleIndex = createFakePool({
    schemaIndexes: {
      ...SCHEMA_INDEXES,
      recent_plays_status_updated_at_idx: [
        { ...SOFT_DELETE_INDEX[0], columnName: "updated_at" },
        { ...SOFT_DELETE_INDEX[1], columnName: "status" },
      ],
    },
  });
  const incompatibleDramaNameIndex = createFakePool({
    schemaIndexes: {
      ...SCHEMA_INDEXES,
      recent_plays_drama_name_uq: [{ ...DRAMA_NAME_INDEX[0], nonUnique: 1 }],
    },
  });

  await assert.rejects(
    () => createRecentPlayStore({ pool: incompatibleColumn.pool, searchOrigin: SEARCH_ORIGIN }).initialize(),
    /status 字段结构不兼容/,
  );
  await assert.rejects(
    () => createRecentPlayStore({ pool: incompatibleIndex.pool, searchOrigin: SEARCH_ORIGIN }).initialize(),
    /索引结构不兼容/,
  );
  await assert.rejects(
    () => createRecentPlayStore({ pool: incompatibleDramaNameIndex.pool, searchOrigin: SEARCH_ORIGIN }).initialize(),
    /索引结构不兼容/,
  );
  assert.ok(incompatibleColumn.calls.some((call) => call.type === "release"));
  assert.ok(incompatibleIndex.calls.some((call) => call.type === "release"));
  assert.ok(incompatibleDramaNameIndex.calls.some((call) => call.type === "release"));
});

test("MySQL 写入失败会回滚并释放连接", async () => {
  const fake = createFakePool({ failInsert: true });
  const store = createRecentPlayStore({ pool: fake.pool, searchOrigin: SEARCH_ORIGIN });

  await assert.rejects(
    store.upsert({
      detailUrl: `${SEARCH_ORIGIN}/mobile/ob/101.html`,
      dramaName: "繁花",
      episodeIndex: 0,
    }),
    /insert failed/,
  );
  assert.ok(fake.calls.some((call) => call.type === "rollback"));
  assert.ok(fake.calls.some((call) => call.type === "release"));
  assert.equal(fake.calls.some((call) => call.type === "commit"), false);
});

test("MySQL 回滚失败不会覆盖最近播放的原始写入错误", async (t) => {
  const consoleError = t.mock.method(console, "error", () => {});
  const fake = createFakePool({ failInsert: true, failRollback: true });
  const store = createRecentPlayStore({ pool: fake.pool, searchOrigin: SEARCH_ORIGIN });

  await assert.rejects(
    store.upsert({
      detailUrl: `${SEARCH_ORIGIN}/mobile/ob/101.html`,
      dramaName: "繁花",
      episodeIndex: 0,
    }),
    /insert failed/,
  );

  assert.equal(consoleError.mock.callCount(), 1);
  assert.match(consoleError.mock.calls[0].arguments[0], /最近播放事务回滚失败/);
  assert.ok(fake.calls.some((call) => call.type === "release"));
});

test("MySQL 查询结果映射为前端字段", async () => {
  const fake = createFakePool({
    rows: [
      {
        id: "a".repeat(64),
        detailUrl: `${SEARCH_ORIGIN}/mobile/ob/101.html`,
        dramaName: "《繁花》电视剧高清完整版在线观看 - 星空影院",
        sourceId: "1",
        episodeIndex: 9,
        episodeNumber: 10,
        episodeTitle: "第 10 集",
        updatedAt: "1722744000000",
      },
    ],
  });
  const store = createRecentPlayStore({ pool: fake.pool, searchOrigin: SEARCH_ORIGIN });

  const items = await store.list();

  assert.equal(items[0].episodeIndex, 9);
  assert.equal(items[0].dramaName, "繁花");
  assert.equal(items[0].updatedAt, 1722744000000);
  const select = fake.calls.find((call) => call.type === "pool-execute");
  assert.match(select.sql, /WHERE status = \?/);
  assert.deepEqual(select.params, ["active"]);
});

test("MySQL 命名锁获取失败时仍释放连接", async () => {
  const fake = createFakePool({ acquireLock: false });
  const store = createRecentPlayStore({ pool: fake.pool, searchOrigin: SEARCH_ORIGIN });

  await assert.rejects(
    store.upsert({
      detailUrl: `${SEARCH_ORIGIN}/mobile/ob/101.html`,
      dramaName: "繁花",
      episodeIndex: 0,
    }),
    /写入繁忙/,
  );

  assert.ok(fake.calls.some((call) => call.type === "release"));
  assert.equal(fake.calls.some((call) => call.type === "begin"), false);
  assert.equal(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql || "")), false);
});

test("单删和清空会软删除活动记录并持有 MySQL 命名锁", async () => {
  const fake = createFakePool();
  const store = createRecentPlayStore({ pool: fake.pool, searchOrigin: SEARCH_ORIGIN, now: () => NOW });

  assert.equal(await store.remove("a".repeat(64)), true);
  assert.equal(await store.clear(), 1);

  const acquiredCount = fake.calls.filter((call) => /GET_LOCK/.test(call.sql || "")).length;
  const releasedCount = fake.calls.filter((call) => /RELEASE_LOCK/.test(call.sql || "")).length;
  const connectionReleases = fake.calls.filter((call) => call.type === "release").length;
  assert.equal(acquiredCount, 2);
  assert.equal(releasedCount, 2);
  assert.equal(connectionReleases, 2);
  const updates = fake.calls.filter((call) => /^UPDATE recent_plays/.test(String(call.sql || "").trim()));
  assert.equal(updates.length, 2);
  assert.deepEqual(updates[0].params, ["deleted", NOW, "a".repeat(64), "active"]);
  assert.deepEqual(updates[1].params, ["deleted", NOW, "active"]);
  assert.equal(fake.calls.some((call) => /DELETE FROM recent_plays/.test(call.sql || "")), false);
});
