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

function createFakePool({ rows = [] } = {}) {
  const calls = [];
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
