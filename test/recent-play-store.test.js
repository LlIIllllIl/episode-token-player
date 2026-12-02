"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");
const { MAX_PLAYBACK_SECONDS, createRecentPlayStore, normalizeRecentPlay } = require("../src/server/services/recent-play-store");
const { main: migratePlaybackProgress } = require("../scripts/migrate-playback-progress");

const NOW = 1722744000000;
const BASE_COLUMNS = [
  "id", "detail_url", "drama_name", "source_id", "episode_index", "episode_number", "episode_title", "updated_at",
].map((columnName) => ({ columnName }));
const PLAY_INPUT = {
  detailUrl: `/dytt/vod/101.html`,
  dramaName: "繁花",
  sourceId: "1",
  episodeIndex: 2,
  episodeNumber: 3,
  episodeTitle: "第 03 集",
};
const PROGRESS_COLUMNS = ["progress_seconds", "duration_seconds"].map((columnName) => ({
  columnName, dataType: "double", columnType: "double", isNullable: "NO", columnDefault: 0, extra: "",
}));
const COVER_COLUMNS = [{
  columnName: "cover",
  dataType: "varchar",
  columnType: "varchar(2048)",
  maxLength: 2048,
  isNullable: "NO",
  columnDefault: "",
  extra: "",
}];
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
  { indexName: "recent_plays_status_updated_at_idx", seqInIndex: 1, columnName: "status", nonUnique: 1, subPart: null, indexType: "BTREE" },
  { indexName: "recent_plays_status_updated_at_idx", seqInIndex: 2, columnName: "updated_at", nonUnique: 1, subPart: null, indexType: "BTREE" },
];
const DRAMA_NAME_INDEX = [
  { indexName: "recent_plays_drama_name_uq", seqInIndex: 1, columnName: "drama_name", nonUnique: 0, subPart: null, indexType: "BTREE" },
];
const SCHEMA_INDEXES = {
  recent_plays_status_updated_at_idx: SOFT_DELETE_INDEX,
  recent_plays_drama_name_uq: DRAMA_NAME_INDEX,
};

function createFakePool({
  rows = [],
  storedRows = [],
  schemaRows = [],
  schemaColumns = [...BASE_COLUMNS, ...SOFT_DELETE_COLUMNS, ...PROGRESS_COLUMNS, ...COVER_COLUMNS],
  schemaIndexes = SCHEMA_INDEXES,
  failInsert = false,
  failRollback = false,
  failSqlOnce = null,
  acquireLock = true,
} = {}) {
  const calls = [];
  const columns = schemaColumns.map((column) => ({ ...column }));
  const indexes = Object.fromEntries(Object.entries(schemaIndexes).map(([name, rows]) => [name, rows.map((row) => ({ ...row }))]));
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
      if (failSqlOnce?.test(sql)) {
        failSqlOnce = null;
        throw new Error("schema statement failed");
      }
      if (/information_schema\.COLUMNS/.test(sql)) {
        return [columns.map((column) => ({ ...column })), []];
      }
      if (/information_schema\.STATISTICS/.test(sql)) {
        return [indexes[params[0]] || [], []];
      }
      if (/CREATE TABLE IF NOT EXISTS recent_plays/.test(sql)) {
        assert.equal(columns.length, 0, "已有表应先预检，不应执行 CREATE TABLE");
        columns.push(...BASE_COLUMNS, ...SOFT_DELETE_COLUMNS, ...PROGRESS_COLUMNS, ...COVER_COLUMNS);
        Object.assign(indexes, SCHEMA_INDEXES);
        return [{ affectedRows: 0 }, []];
      }
      const addColumn = sql.match(/ALTER TABLE recent_plays ADD COLUMN (\w+)/);
      if (addColumn) {
        const columnName = addColumn[1];
        assert.equal(columns.some((column) => column.columnName === columnName), false, `重复补列 ${columnName}`);
        const definition = [...SOFT_DELETE_COLUMNS, ...PROGRESS_COLUMNS, ...COVER_COLUMNS].find((column) => column.columnName === columnName);
        assert.ok(definition, `未识别的列 ${columnName}`);
        columns.push({ ...definition });
      }
      const addIndex = sql.match(/ADD (?:UNIQUE )?INDEX (\w+)/);
      if (addIndex) {
        assert.equal(Boolean(indexes[addIndex[1]]?.length), false, `重复添加索引 ${addIndex[1]}`);
        indexes[addIndex[1]] = SCHEMA_INDEXES[addIndex[1]];
      }
      if (failInsert && /INSERT INTO recent_plays/.test(sql)) {
        throw new Error("insert failed");
      }
      if (/SELECT id, drama_name AS dramaName/.test(sql)) {
        return [schemaRows, []];
      }
      if (/^\s*SELECT id, cover\s+FROM recent_plays\s+WHERE drama_name/.test(sql)) {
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
        assert.fail("结构修改必须在持有迁移锁的连接内执行");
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
      detailUrl: `/dytt/vod/101.html`,
      dramaName: " 《繁花》 ",
      sourceId: "2",
      episodeIndex: 4,
      episodeNumber: 5,
      episodeTitle: "第 05 集",
    },
  );

  assert.equal(item.detailUrl, `/dytt/vod/101.html`);
  assert.equal(item.dramaName, "繁花");
  assert.equal(item.episodeIndex, 4);
  assert.match(item.id, /^[a-f0-9]{64}$/);

  const nestedTitleItem = normalizeRecentPlay({ ...item, dramaName: "《《繁花》》" });
  assert.equal(nestedTitleItem.dramaName, "《繁花》");

  assert.throws(
    () => normalizeRecentPlay({ ...item, detailUrl: "https://evil.example/detail/101.html" }),
    /不属于允许的片库/,
  );
  assert.throws(() => normalizeRecentPlay({ ...item, episodeIndex: -1 }), /集数索引/);
});

test("封面 URL 仅接受 http/https 无凭据地址，非法值静默降级为空串", () => {
  const valid = normalizeRecentPlay({ ...PLAY_INPUT, cover: "https://img.example.com/cover.jpg" });
  assert.equal(valid.cover, "https://img.example.com/cover.jpg");
  const invalidCovers = [
    "javascript:alert(1)",
    "ftp://img.example.com/cover.jpg",
    "https://user:pass@img.example.com/cover.jpg",
    "not a url",
    `https://img.example.com/${"a".repeat(2048)}`,
    "",
    null,
    42,
    {},
  ];
  for (const cover of invalidCovers) {
    const item = normalizeRecentPlay({ ...PLAY_INPUT, cover });
    assert.equal(item.cover, "", `非法封面应降级：${String(cover).slice(0, 40)}`);
  }
});

test("updateCover 仅回填合法封面并忽略非法值", async () => {
  const fake = createFakePool();
  const store = createRecentPlayStore({ pool: fake.pool });
  assert.equal(await store.updateCover("a".repeat(64), "https://img.example.com/poster.jpg"), true);
  const update = fake.calls.find((call) => /UPDATE recent_plays\s+SET cover/.test(call.sql || ""));
  assert.deepEqual(update.params, ["https://img.example.com/poster.jpg", "a".repeat(64), "active"]);
  assert.equal(await store.updateCover("a".repeat(64), "javascript:alert(1)"), false);
  assert.equal(await store.updateCover("bad-id", "https://img.example.com/poster.jpg"), false);
});

test("独立进度迁移只补进度列，不会补 cover 列", async () => {
  const fake = createFakePool({ schemaColumns: BASE_COLUMNS, schemaIndexes: {} });
  await createRecentPlayStore({ pool: fake.pool }).migratePlaybackProgress();
  const alterations = fake.calls.filter((call) => /ALTER TABLE recent_plays/.test(call.sql || ""));
  assert.equal(alterations.some((call) => /ADD COLUMN cover/.test(call.sql)), false);
  assert.ok(alterations.some((call) => /ADD COLUMN progress_seconds/.test(call.sql)));
});

test("播放秒数保留小数和零值，兼容旧缺字段，并按已知时长裁剪进度", () => {
  assert.equal(MAX_PLAYBACK_SECONDS, 604800);
  for (const input of [PLAY_INPUT, { ...PLAY_INPUT, progressSeconds: null, durationSeconds: "" }]) {
    const item = normalizeRecentPlay(input);
    assert.equal(item.progressSeconds, 0);
    assert.equal(item.durationSeconds, 0);
  }
  for (const value of [0, 0.125, 91.75, "120.5", MAX_PLAYBACK_SECONDS]) {
    const item = normalizeRecentPlay({ ...PLAY_INPUT, progressSeconds: value, durationSeconds: value });
    assert.equal(item.progressSeconds, Number(value));
    assert.equal(item.durationSeconds, Number(value));
  }
  const clamped = normalizeRecentPlay({ ...PLAY_INPUT, progressSeconds: 201.75, durationSeconds: 120.5 });
  assert.equal(clamped.progressSeconds, 120.5);
  assert.equal(clamped.durationSeconds, 120.5);
  const unknownDuration = normalizeRecentPlay({ ...PLAY_INPUT, progressSeconds: 120.5 });
  assert.equal(unknownDuration.progressSeconds, 120.5);
  assert.equal(unknownDuration.durationSeconds, 0);
});

test("播放秒数拒绝负值、非有限值、非标量和超上限输入，且不访问数据库", async () => {
  const fake = createFakePool();
  const store = createRecentPlayStore({ pool: fake.pool, });
  for (const field of ["progressSeconds", "durationSeconds"]) {
    for (const value of [-0.01, Infinity, -Infinity, NaN, "Infinity", "NaN", "broken", 1e300, "1e999", MAX_PLAYBACK_SECONDS + 0.01, true, false, [], [12], {}, 12n]) {
      await assert.rejects(store.upsert({ ...PLAY_INPUT, [field]: value }), (error) => {
        assert.equal(error.statusCode, 400);
        assert.match(error.message, /有限秒数/);
        return true;
      }, `${field}: ${String(value)}`);
    }
  }
  for (const input of [null, undefined, [], 1, "invalid"]) {
    await assert.rejects(store.upsert(input), { statusCode: 400 });
  }
  assert.deepEqual(fake.calls, []);
});

test("空库建表和全部结构预检均在同一个迁移锁连接内", async () => {
  const fake = createFakePool({ schemaColumns: [], schemaIndexes: {} });
  const store = createRecentPlayStore({ pool: fake.pool, });
  await store.initialize();
  const createTable = fake.calls.find((call) => /CREATE TABLE IF NOT EXISTS/.test(call.sql || ""));
  assert.equal(createTable.type, "connection-execute");
  assert.match(createTable.sql, /cover VARCHAR\(2048\) NOT NULL DEFAULT ''/);
  assert.match(createTable.sql, /progress_seconds DOUBLE NOT NULL DEFAULT 0/);
  assert.match(createTable.sql, /duration_seconds DOUBLE NOT NULL DEFAULT 0/);
  assert.match(createTable.sql, /status VARCHAR\(16\) NOT NULL DEFAULT 'active'/);
  assert.match(createTable.sql, /deleted_at BIGINT UNSIGNED NULL DEFAULT NULL/);
  assert.match(createTable.sql, /UNIQUE KEY recent_plays_drama_name_uq \(drama_name\)/);
  const acquired = fake.calls.findIndex((call) => /GET_LOCK/.test(call.sql || ""));
  const released = fake.calls.findIndex((call) => /RELEASE_LOCK/.test(call.sql || ""));
  for (const call of fake.calls.filter((call) => /information_schema|CREATE TABLE/.test(call.sql || ""))) {
    assert.ok(fake.calls.indexOf(call) > acquired);
    assert.ok(fake.calls.indexOf(call) < released);
  }
  assert.equal(fake.calls.some((call) => /ALTER TABLE|DELETE|UPDATE recent_plays/.test(call.sql || "")), false);
  fake.calls.length = 0;
  await store.initialize();
  assert.equal(fake.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE)/.test(call.sql || "")), false);
});

test("MySQL 仓库按剧名写入并裁剪旧记录", async () => {
  const fake = createFakePool({ storedRows: [{ id: "a".repeat(64) }] });
  const store = createRecentPlayStore({
    pool: fake.pool,
    
    maxItems: 3,
    now: () => NOW,
  });

  await store.initialize();
  const item = await store.upsert({
    detailUrl: `/dytt/vod/101.html`,
    dramaName: "繁花",
    sourceId: "1",
    episodeIndex: 2,
    episodeNumber: 3,
    episodeTitle: "第 03 集",
  });

  assert.equal(item.updatedAt, NOW);
  assert.equal(item.id, "a".repeat(64));
  assert.equal(item.progressSeconds, 0);
  assert.equal(item.durationSeconds, 0);
  assert.equal(fake.calls.some((call) => /CREATE TABLE/.test(call.sql || "")), false);
  const insert = fake.calls.find((call) => call.type === "connection-execute" && /INSERT INTO recent_plays/.test(call.sql));
  assert.match(insert.sql, /status = \?/);
  assert.match(insert.sql, /deleted_at = NULL/);
  assert.equal(insert.params.at(-1), "active");
  assert.doesNotMatch(insert.sql, /\n\s+id = \?/);
  const stored = fake.calls.find((call) => /^\s*SELECT id, cover\s+FROM recent_plays\s+WHERE drama_name/.test(call.sql || ""));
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
    schemaColumns: BASE_COLUMNS,
    schemaIndexes: {},
    schemaRows: [{ id: "a".repeat(64), dramaName: rawDramaName }],
  });
  const store = createRecentPlayStore({ pool: fake.pool, });

  await store.initialize();

  const alterations = fake.calls.filter((call) => /ALTER TABLE recent_plays/.test(call.sql || ""));
  assert.equal(alterations.length, 7);
  assert.ok(alterations.some((call) => /ADD COLUMN cover VARCHAR\(2048\) NOT NULL DEFAULT '' AFTER episode_title/.test(call.sql)));
  assert.ok(alterations.some((call) => /ADD COLUMN progress_seconds DOUBLE NOT NULL DEFAULT 0/.test(call.sql)));
  assert.ok(alterations.some((call) => /ADD COLUMN duration_seconds DOUBLE NOT NULL DEFAULT 0/.test(call.sql)));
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
  const metadataReads = fake.calls.filter((call) => /information_schema\.(COLUMNS|STATISTICS)/.test(call.sql || ""));
  assert.equal(metadataReads.length, 3);
  assert.ok(metadataReads.every((call) => fake.calls.indexOf(call) < fake.calls.indexOf(alterations[0])));
  fake.calls.length = 0;
  await store.initialize();
  assert.equal(fake.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE)/.test(call.sql || "")), false);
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
    () => createRecentPlayStore({ pool: incompatibleColumn.pool, }).initialize(),
    /status 字段结构不兼容/,
  );
  await assert.rejects(
    () => createRecentPlayStore({ pool: incompatibleIndex.pool, }).initialize(),
    /索引结构不兼容/,
  );
  await assert.rejects(
    () => createRecentPlayStore({ pool: incompatibleDramaNameIndex.pool, }).initialize(),
    /索引结构不兼容/,
  );
  for (const fake of [incompatibleColumn, incompatibleIndex, incompatibleDramaNameIndex]) {
    assert.ok(fake.calls.some((call) => call.type === "release"));
    assert.ok(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql || "")));
    assert.equal(fake.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE|INSERT)/.test(call.sql || "")), false);
  }
});

test("进度迁移先报告所有不兼容字段及索引，拒绝 nullable FLOAT 和无默认值等定义", async () => {
  const incompatibleDefinitions = [
    { dataType: "float", columnType: "float", isNullable: "YES" },
    { dataType: "float", columnType: "float" },
    { dataType: "decimal", columnType: "decimal(4, 1)" },
    { dataType: "int", columnType: "int" },
    { columnType: "double(5,2)" },
    { isNullable: "YES" },
    { columnDefault: null },
    { columnDefault: "" },
    { columnDefault: 1 },
    { extra: "STORED GENERATED" },
  ];
  for (const method of ["initialize", "migratePlaybackProgress"]) {
    for (const invalid of incompatibleDefinitions) {
      const fake = createFakePool({
        // progress_seconds 缺失；后面的 duration_seconds 不兼容时，不能先补 progress_seconds。
        schemaColumns: [...BASE_COLUMNS, { ...PROGRESS_COLUMNS[1], ...invalid }],
        schemaIndexes: {},
      });
      await assert.rejects(
        createRecentPlayStore({ pool: fake.pool, })[method](),
        /recent_plays\.duration_seconds 字段结构不兼容/,
      );
      assert.equal(fake.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE)/.test(call.sql || "")), false);
      assert.ok(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql || "")));
    }
    const fake = createFakePool({
      schemaColumns: [
        ...BASE_COLUMNS,
        ...PROGRESS_COLUMNS.map((column) => ({ ...column, columnDefault: null })),
        { ...SOFT_DELETE_COLUMNS[0], columnDefault: "deleted" },
        { ...SOFT_DELETE_COLUMNS[1], columnDefault: 1 },
      ],
      schemaIndexes: {
        recent_plays_status_updated_at_idx: SOFT_DELETE_INDEX.map((row) => ({ ...row, nonUnique: 0 })),
        recent_plays_drama_name_uq: [{ ...DRAMA_NAME_INDEX[0], subPart: 20 }],
      },
    });
    await assert.rejects(createRecentPlayStore({ pool: fake.pool, })[method](), (error) => {
      for (const name of ["progress_seconds", "duration_seconds", "status", "deleted_at", ...Object.keys(SCHEMA_INDEXES)]) {
        assert.ok(error.message.includes(name), `遗漏不兼容项 ${name}`);
      }
      return true;
    });
    assert.equal(fake.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE)/.test(call.sql || "")), false);
    const badProgress = createFakePool({
      schemaColumns: [...BASE_COLUMNS, ...SOFT_DELETE_COLUMNS, { ...PROGRESS_COLUMNS[0], columnDefault: null }],
    });
    await assert.rejects(createRecentPlayStore({ pool: badProgress.pool, })[method](), /recent_plays\.progress_seconds 字段结构不兼容/);
    assert.equal(badProgress.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE)/.test(call.sql || "")), false);
  }
});

test("软删除字段或同名索引不兼容时不会提前补进度列", async () => {
  for (const method of ["initialize", "migratePlaybackProgress"]) {
    for (const overrides of [
      { schemaColumns: [...BASE_COLUMNS, { ...SOFT_DELETE_COLUMNS[0], extra: "VIRTUAL GENERATED" }] },
      { schemaColumns: [...BASE_COLUMNS, { ...SOFT_DELETE_COLUMNS[1], columnType: "bigint" }] },
      { schemaIndexes: { recent_plays_status_updated_at_idx: [{ ...SOFT_DELETE_INDEX[0], columnName: "updated_at" }] } },
      { schemaIndexes: { recent_plays_drama_name_uq: [{ ...DRAMA_NAME_INDEX[0], nonUnique: 1 }] } },
      { schemaIndexes: { recent_plays_drama_name_uq: [{ ...DRAMA_NAME_INDEX[0], indexType: "FULLTEXT" }] } },
    ]) {
      const fake = createFakePool({ schemaColumns: BASE_COLUMNS, schemaIndexes: {}, ...overrides });
      await assert.rejects(createRecentPlayStore({ pool: fake.pool, })[method](), /结构不兼容/);
      assert.equal(fake.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE)/.test(call.sql || "")), false);
      assert.ok(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql || "")));
    }
  }
});

test("字段或索引元数据读取失败时不做任何结构修改，并允许重试", async () => {
  for (const method of ["initialize", "migratePlaybackProgress"]) {
    for (const failSqlOnce of [/information_schema\.COLUMNS/, /information_schema\.STATISTICS/]) {
      const fake = createFakePool({ schemaColumns: BASE_COLUMNS, schemaIndexes: {}, failSqlOnce });
      const store = createRecentPlayStore({ pool: fake.pool, });
      await assert.rejects(store[method](), /schema statement failed/);
      assert.equal(fake.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE)/.test(call.sql || "")), false);
      assert.ok(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql || "")));
      await store[method]();
    }
  }
});

test("已部分迁移的表只补缺失进度字段，再次执行不写 schema 或数据", async () => {
  for (const method of ["initialize", "migratePlaybackProgress"]) {
    for (const existingProgress of [[], [PROGRESS_COLUMNS[0]], [PROGRESS_COLUMNS[1]], PROGRESS_COLUMNS]) {
      const fake = createFakePool({
        schemaColumns: [...BASE_COLUMNS, ...SOFT_DELETE_COLUMNS, ...COVER_COLUMNS, ...existingProgress.map((column) => ({ ...column, columnDefault: "0.0" }))],
      });
      const store = createRecentPlayStore({ pool: fake.pool, });
      await store[method]();
      const alterations = fake.calls.filter((call) => /ALTER TABLE/.test(call.sql || ""));
      const missing = PROGRESS_COLUMNS.filter((column) => !existingProgress.includes(column));
      assert.deepEqual(alterations.map((call) => call.sql), missing.map((column) => `ALTER TABLE recent_plays ADD COLUMN ${column.columnName} DOUBLE NOT NULL DEFAULT 0`));
      assert.equal(fake.calls.some((call) => /DELETE stale|UPDATE recent_plays SET drama_name|ADD.*INDEX/.test(call.sql || "")), false);
      fake.calls.length = 0;
      await store[method]();
      assert.equal(fake.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE)/.test(call.sql || "")), false);
    }
  }
});

test("迁移中断保留已成功 DDL，重试仅补未完成部分并释放迁移锁", async () => {
  for (const method of ["initialize", "migratePlaybackProgress"]) {
    const fake = createFakePool({ schemaColumns: [...BASE_COLUMNS, ...SOFT_DELETE_COLUMNS, ...COVER_COLUMNS], failSqlOnce: /ADD COLUMN duration_seconds/ });
    const store = createRecentPlayStore({ pool: fake.pool, });
    await assert.rejects(store[method](), /schema statement failed/);
    assert.ok(fake.calls.some((call) => /ADD COLUMN progress_seconds/.test(call.sql || "")));
    assert.ok(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql || "")));
    assert.ok(fake.calls.some((call) => call.type === "release"));
    assert.equal(fake.calls.some((call) => ["begin", "commit", "rollback"].includes(call.type)), false);
    fake.calls.length = 0;
    await store[method]();
    assert.deepEqual(fake.calls.filter((call) => /ALTER TABLE/.test(call.sql || "")).map((call) => call.sql), [
      "ALTER TABLE recent_plays ADD COLUMN duration_seconds DOUBLE NOT NULL DEFAULT 0",
    ]);
  }
});

test("剧名唯一索引创建中断后重试不重复补列，完成后不重复清理数据", async () => {
  const fake = createFakePool({
    schemaColumns: BASE_COLUMNS,
    schemaIndexes: {},
    failSqlOnce: /ADD UNIQUE INDEX recent_plays_drama_name_uq/,
  });
  const store = createRecentPlayStore({ pool: fake.pool, });
  await assert.rejects(store.initialize(), /schema statement failed/);
  fake.calls.length = 0;
  await store.initialize();
  const alterations = fake.calls.filter((call) => /ALTER TABLE/.test(call.sql || ""));
  assert.equal(alterations.length, 1);
  assert.match(alterations[0].sql, /ADD UNIQUE INDEX recent_plays_drama_name_uq/);
  fake.calls.length = 0;
  await store.initialize();
  assert.equal(fake.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE)/.test(call.sql || "")), false);
});

test("迁移脚本共用 schema 锁但不执行旧表去重、软删除或索引升级", async () => {
  const fake = createFakePool({
    schemaColumns: BASE_COLUMNS,
    schemaIndexes: {},
    schemaRows: [{ id: "a".repeat(64), dramaName: "《繁花》" }, { id: "b".repeat(64), dramaName: "繁花" }],
  });
  const messages = [];
  const config = { };
  const options = {
    config,
    poolFactory(receivedConfig) {
      assert.equal(receivedConfig, config);
      return fake.pool;
    },
    log: (message) => messages.push(message),
  };
  await migratePlaybackProgress(options);
  const alterations = fake.calls.filter((call) => /ALTER TABLE/.test(call.sql || ""));
  assert.deepEqual(alterations.map((call) => call.sql), PROGRESS_COLUMNS.map((column) => (
    `ALTER TABLE recent_plays ADD COLUMN ${column.columnName} DOUBLE NOT NULL DEFAULT 0`
  )));
  assert.equal(fake.calls.some((call) => /^\s*(UPDATE|DELETE|INSERT|CREATE)/.test(call.sql || "")), false);
  assert.equal(fake.calls.some((call) => /SELECT id, drama_name/.test(call.sql || "")), false);
  assert.ok(fake.calls.some((call) => /GET_LOCK/.test(call.sql || "") && call.params[0] === "episode-player:recent-plays-schema"));
  assert.equal(fake.calls.at(-1).type, "end");
  assert.equal(messages.length, 1);
  assert.match(messages[0], /未执行旧表剧名去重/);
  fake.calls.length = 0;
  await migratePlaybackProgress(options);
  assert.equal(fake.calls.some((call) => /^\s*(CREATE|ALTER|UPDATE|DELETE)/.test(call.sql || "")), false);
});

test("迁移脚本支持空库，失败时关闭池且不报告成功", async () => {
  const empty = createFakePool({ schemaColumns: [], schemaIndexes: {} });
  await migratePlaybackProgress({ config: { }, poolFactory: () => empty.pool, log() {} });
  assert.equal(empty.calls.filter((call) => /CREATE TABLE/.test(call.sql || "")).length, 1);
  assert.equal(empty.calls.at(-1).type, "end");
  for (const fake of [
    createFakePool({ acquireLock: false }),
    createFakePool({ schemaColumns: [...BASE_COLUMNS, { ...PROGRESS_COLUMNS[1], isNullable: "YES" }] }),
    createFakePool({ schemaColumns: BASE_COLUMNS, failSqlOnce: /ADD COLUMN duration_seconds/ }),
  ]) {
    const messages = [];
    await assert.rejects(migratePlaybackProgress({
      config: { },
      poolFactory: () => fake.pool,
      log: (message) => messages.push(message),
    }));
    assert.deepEqual(messages, []);
    assert.equal(fake.calls.at(-1).type, "end");
    assert.ok(fake.calls.some((call) => call.type === "release"));
  }
});

test("迁移锁获取失败时初始化与独立迁移均不执行结构查询或写入", async () => {
  for (const method of ["initialize", "migratePlaybackProgress"]) {
    const fake = createFakePool({ acquireLock: false, schemaColumns: [], schemaIndexes: {} });
    await assert.rejects(createRecentPlayStore({ pool: fake.pool, })[method](), { statusCode: 503 });
    assert.equal(fake.calls.filter((call) => call.sql).length, 1);
    assert.match(fake.calls.find((call) => call.sql).sql, /GET_LOCK/);
    assert.equal(fake.calls.at(-1).type, "release");
  }
});

test("MySQL 写入失败会回滚并释放连接", async () => {
  const fake = createFakePool({ failInsert: true });
  const store = createRecentPlayStore({ pool: fake.pool, });

  await assert.rejects(
    store.upsert({
      detailUrl: `/dytt/vod/101.html`,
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
  const store = createRecentPlayStore({ pool: fake.pool, });

  await assert.rejects(
    store.upsert({
      detailUrl: `/dytt/vod/101.html`,
      dramaName: "繁花",
      episodeIndex: 0,
    }),
    /insert failed/,
  );

  assert.equal(consoleError.mock.callCount(), 1);
  assert.match(consoleError.mock.calls[0].arguments[0], /最近播放事务回滚失败/);
  assert.ok(fake.calls.some((call) => call.type === "release"));
});

test("进度和时长在 INSERT 及重复键更新分支都使用独立的绑定参数", async () => {
  const fake = createFakePool();
  const store = createRecentPlayStore({ pool: fake.pool, now: () => NOW });
  for (const [progressSeconds, durationSeconds] of [[123.75, 2400.125], [0, 0]]) {
    const item = await store.upsert({ ...PLAY_INPUT, progressSeconds, durationSeconds });
    assert.equal(item.progressSeconds, progressSeconds);
    assert.equal(item.durationSeconds, durationSeconds);
    const insert = fake.calls.filter((call) => /INSERT INTO/.test(call.sql || "")).at(-1);
    assert.match(insert.sql, /episode_title, cover, progress_seconds, duration_seconds,/);
    assert.match(insert.sql, /cover = IF\(VALUES\(cover\) <> '', VALUES\(cover\), cover\)/);
    assert.match(insert.sql, /progress_seconds = \?,\s*duration_seconds = \?/);
    assert.equal((insert.sql.match(/\?/g) || []).length, insert.params.length);
    assert.deepEqual(insert.params, [
      item.id, PLAY_INPUT.detailUrl, "繁花", "1", 2, 3, "第 03 集", "", progressSeconds, durationSeconds, NOW, "active",
      PLAY_INPUT.detailUrl, "繁花", "1", 2, 3, "第 03 集", progressSeconds, durationSeconds, NOW, "active",
    ]);
  }
});

test("空封面进度上报会带回数据库保留的封面", async () => {
  const fake = createFakePool({
    storedRows: [{ id: "a".repeat(64), cover: "https://img.example/cover.jpg" }],
  });
  const store = createRecentPlayStore({ pool: fake.pool, now: () => NOW });

  const item = await store.upsert({ ...PLAY_INPUT, progressSeconds: 12.5, cover: "" });
  assert.equal(item.cover, "https://img.example/cover.jpg");
  assert.equal(item.progressSeconds, 12.5);
  const stored = fake.calls.find((call) => /^\s*SELECT id, cover\s+FROM recent_plays\s+WHERE drama_name/.test(call.sql || ""));
  assert.ok(stored);
});

test("MySQL 查询结果映射为前端字段", async () => {
  const fake = createFakePool({
    rows: [
      {
        id: "a".repeat(64),
        detailUrl: `/dytt/vod/101.html`,
        dramaName: "《繁花》电视剧高清完整版在线观看 - 星空影院",
        sourceId: "1",
        episodeIndex: 9,
        episodeNumber: 10,
        episodeTitle: "第 10 集",
        cover: "https://img.example.com/cover.jpg",
        updatedAt: "1722744000000",
      },
    ],
  });
  const store = createRecentPlayStore({ pool: fake.pool, });

  const items = await store.list();

  assert.equal(items[0].episodeIndex, 9);
  assert.equal(items[0].dramaName, "繁花");
  assert.equal(items[0].updatedAt, 1722744000000);
  assert.equal(items[0].cover, "https://img.example.com/cover.jpg");
  assert.equal(items[0].progressSeconds, 0);
  assert.equal(items[0].durationSeconds, 0);
  const select = fake.calls.find((call) => call.type === "pool-execute");
  assert.match(select.sql, /episode_title AS episodeTitle,\s*cover,/);
  assert.match(select.sql, /progress_seconds AS progressSeconds/);
  assert.match(select.sql, /duration_seconds AS durationSeconds/);
  assert.match(select.sql, /WHERE status = \?/);
  assert.deepEqual(select.params, ["active"]);
});

test("历史行进度映射会转换数值字符串，并为缺失、非法或超大秒数兜底", async () => {
  for (const [progressSeconds, durationSeconds, expectedProgress, expectedDuration] of [
    ["123.75", "2400.125", 123.75, 2400.125],
    [undefined, undefined, 0, 0],
    [null, null, 0, 0],
    [Infinity, "NaN", 0, 0],
    [-5, -10, 0, 0],
    [1e300, 1e300, 0, 0],
    [MAX_PLAYBACK_SECONDS, MAX_PLAYBACK_SECONDS, MAX_PLAYBACK_SECONDS, MAX_PLAYBACK_SECONDS],
    [120.5, 100.25, 100.25, 100.25],
    [120.5, 0, 120.5, 0],
  ]) {
    const fake = createFakePool({ rows: [{ ...PLAY_INPUT, id: "a".repeat(64), updatedAt: NOW, progressSeconds, durationSeconds }] });
    const [item] = await createRecentPlayStore({ pool: fake.pool, }).list();
    assert.equal(item.progressSeconds, expectedProgress);
    assert.equal(item.durationSeconds, expectedDuration);
  }
});

test("SQL 参考与 store 的 DOUBLE 定义一致且不使用不受支持的幂等 DDL", async () => {
  const sql = await fs.readFile(path.join(__dirname, "../migrations/001_add_playback_progress.sql"), "utf8");
  const executable = sql.split("\n").filter((line) => !line.trim().startsWith("--")).join("\n");
  assert.match(executable, /ADD COLUMN progress_seconds DOUBLE NOT NULL DEFAULT 0/);
  assert.match(executable, /ADD COLUMN duration_seconds DOUBLE NOT NULL DEFAULT 0/);
  assert.doesNotMatch(executable, /IF NOT EXISTS|FLOAT|CREATE INDEX|START TRANSACTION|ROLLBACK/);
});

test("MySQL 命名锁获取失败时仍释放连接", async () => {
  const fake = createFakePool({ acquireLock: false });
  const store = createRecentPlayStore({ pool: fake.pool, });

  await assert.rejects(
    store.upsert({
      detailUrl: `/dytt/vod/101.html`,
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
  const store = createRecentPlayStore({ pool: fake.pool, now: () => NOW });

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
