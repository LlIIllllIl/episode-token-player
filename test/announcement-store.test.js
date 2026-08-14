"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createAnnouncementStore,
  normalizeAnnouncement,
} = require("../src/server/services/announcement-store");

const NOW = 1785859200000;
const ANNOUNCEMENT = {
  id: "recent-plays-20260805",
  label: "更新公告 · 2026.08",
  title: "最近播放已上线",
  summary: "播放进度现在会自动同步。",
  items: ["自动记录剧名与当前集数", "跨设备同步"],
  publishedAt: NOW,
};

function createFakePool({
  rows = [],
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
      if (failInsert && /INSERT INTO update_announcements/.test(sql)) {
        throw new Error("insert failed");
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
        return [rows, []];
      },
      async getConnection() {
        calls.push({ type: "get-connection" });
        return connection;
      },
    },
  };
}

test("公告输入会规范化并拒绝非法编号和过多要点", () => {
  const normalized = normalizeAnnouncement({
    ...ANNOUNCEMENT,
    title: ` ${ANNOUNCEMENT.title} `,
  });

  assert.equal(normalized.title, ANNOUNCEMENT.title);
  assert.deepEqual(normalized.items, ANNOUNCEMENT.items);
  assert.throws(() => normalizeAnnouncement({ ...ANNOUNCEMENT, id: "非法 编号" }), /公告编号/);
  assert.throws(
    () => normalizeAnnouncement({ ...ANNOUNCEMENT, items: Array.from({ length: 9 }, () => "要点") }),
    /最多 8 项/,
  );
});

test("公告仓库建表并返回当前活动公告", async () => {
  const fake = createFakePool({
    rows: [{ ...ANNOUNCEMENT, publishedAt: String(NOW), items: JSON.stringify(ANNOUNCEMENT.items) }],
  });
  const store = createAnnouncementStore({ pool: fake.pool, now: () => NOW });

  await store.initialize();
  const current = await store.getCurrent();

  assert.deepEqual(current, ANNOUNCEMENT);
  assert.ok(fake.calls.some((call) => call.type === "query" && /update_announcements/.test(call.sql)));
  const select = fake.calls.find((call) => call.type === "pool-execute");
  assert.match(select.sql, /is_active = 1/);
  assert.deepEqual(select.params, [NOW]);
});

test("没有活动公告时返回 null", async () => {
  const fake = createFakePool();
  const store = createAnnouncementStore({ pool: fake.pool, now: () => NOW });

  assert.equal(await store.getCurrent(), null);
});

test("发布公告会在同一事务中激活新公告并停用旧公告", async () => {
  const fake = createFakePool();
  const store = createAnnouncementStore({ pool: fake.pool, now: () => NOW });

  const published = await store.publish({ ...ANNOUNCEMENT, publishedAt: undefined });

  assert.equal(published.publishedAt, NOW);
  assert.ok(fake.calls.some((call) => /GET_LOCK/.test(call.sql || "")));
  assert.ok(fake.calls.some((call) => /INSERT INTO update_announcements/.test(call.sql || "")));
  assert.ok(fake.calls.some((call) => /SET is_active = 0/.test(call.sql || "")));
  assert.ok(fake.calls.some((call) => call.type === "commit"));
  assert.ok(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql || "")));
  assert.ok(fake.calls.some((call) => call.type === "release"));
});

test("发布未来公告会在获取连接前被拒绝", async () => {
  const fake = createFakePool();
  const store = createAnnouncementStore({ pool: fake.pool, now: () => NOW });

  await assert.rejects(
    () => store.publish({ ...ANNOUNCEMENT, publishedAt: NOW + 1 }),
    /不支持发布未来生效/,
  );
  assert.equal(fake.calls.some((call) => call.type === "get-connection"), false);
});

test("公告写入失败会回滚并释放连接", async () => {
  const fake = createFakePool({ failInsert: true });
  const store = createAnnouncementStore({ pool: fake.pool, now: () => NOW });

  await assert.rejects(() => store.publish(ANNOUNCEMENT), /insert failed/);
  assert.ok(fake.calls.some((call) => call.type === "rollback"));
  assert.ok(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql || "")));
  assert.ok(fake.calls.some((call) => call.type === "release"));
  assert.equal(fake.calls.some((call) => call.type === "commit"), false);
});

test("公告回滚失败不会覆盖原始写入错误", async (t) => {
  const consoleError = t.mock.method(console, "error", () => {});
  const fake = createFakePool({ failInsert: true, failRollback: true });
  const store = createAnnouncementStore({ pool: fake.pool, now: () => NOW });

  await assert.rejects(() => store.publish(ANNOUNCEMENT), /insert failed/);
  assert.equal(consoleError.mock.callCount(), 1);
  assert.match(consoleError.mock.calls[0].arguments[0], /公告事务回滚失败/);
  assert.ok(fake.calls.some((call) => /RELEASE_LOCK/.test(call.sql || "")));
  assert.ok(fake.calls.some((call) => call.type === "release"));
});
