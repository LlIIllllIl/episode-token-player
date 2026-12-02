"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  SEED_IDOLS,
  createIdolStore,
  normalizeIdolInput,
} = require("../src/server/services/idol-store");

const NOW = 1787443200000;

function createFakePool() {
  const idols = new Map();
  const calls = [];

  function rowFromParams(params) {
    return {
      id: params[0],
      name: params[1],
      englishName: params[2],
      stageTitle: params[3],
      fandomName: params[4],
      mascotName: params[5],
      mascotAvatarUrl: params[6],
      aiPersonaId: params[7],
      birthday: params[8],
      nextEventLabel: params[9],
      nextEventDate: params[10],
      themeJson: JSON.parse(params[11]),
      socialAccountsJson: JSON.parse(params[12]),
      supportSlogansJson: JSON.parse(params[13]),
      favoriteTreatJson: JSON.parse(params[14]),
      sortOrder: params[15],
      enabled: params[16],
      createdAt: params[17],
      updatedAt: params[18],
    };
  }

  const pool = {
    calls,
    async query(sql) {
      calls.push({ type: "query", sql });
      return [[], []];
    },
    async execute(sql, params = []) {
      calls.push({ type: "execute", sql, params });
      if (/SELECT COUNT\(\*\) AS count FROM idols WHERE enabled = 1/.test(sql)) {
        return [[{ count: [...idols.values()].filter((row) => Number(row.enabled) === 1).length }], []];
      }
      if (/SELECT COUNT\(\*\) AS count FROM idols/.test(sql)) {
        return [[{ count: idols.size }], []];
      }
      if (/INSERT INTO idols/.test(sql)) {
        const row = rowFromParams(params);
        idols.set(row.id, row);
        return [{ affectedRows: 1 }, []];
      }
      if (/SELECT[\s\S]*FROM idols WHERE id = \?/.test(sql)) {
        const row = idols.get(params[0]);
        return [row ? [row] : [], []];
      }
      if (/FROM idols\s+WHERE enabled = 1/.test(sql)) {
        return [[...idols.values()]
          .filter((row) => Number(row.enabled) === 1)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))];
      }
      if (/FROM idols\s+ORDER BY/.test(sql)) {
        return [[...idols.values()].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))];
      }
      if (/DELETE FROM idols WHERE id = \?/.test(sql)) {
        const existed = idols.delete(params[0]);
        return [{ affectedRows: existed ? 1 : 0 }, []];
      }
      return [[], []];
    },
  };

  return { pool, idols, calls };
}

const VALID_INPUT = {
  name: "测试偶像",
  englishName: "Test Idol",
  stageTitle: "星光测试站",
  fandomName: "测试粉",
  mascotName: "小测",
  mascotAvatarUrl: "/assets/img/decor/sulong-mascot-v3-sm.webp",
  aiPersonaId: null,
  birthday: "12-31",
  theme: {
    accentColor: "#ABC123",
    accentSoft: "#DDEEFF",
    eraId: "starlight",
    eraName: "测试 Era",
    badgeText: "1231",
  },
  socialAccounts: {
    instagram: { handle: "@test", url: "https://instagram.com/test/" },
    evil: { handle: "x", url: "https://example.com/" },
  },
  supportSlogans: ["测试口号"],
  favoriteTreat: { id: "candy", label: "测试糖" },
  sortOrder: 30,
};

test("偶像输入会严格规范化并拒绝非法字段", () => {
  const normalized = normalizeIdolInput(
    { ...VALID_INPUT, id: "test-idol" },
    { now: () => NOW, generateId: () => "generated-id" },
  );

  assert.equal(normalized.id, "test-idol");
  assert.equal(normalized.theme.accentColor, "#ABC123");
  assert.equal(normalized.birthday, "12-31");
  assert.equal(normalized.socialAccounts.instagram.handle, "@test");
  assert.equal(normalized.socialAccounts.evil, undefined);
  assert.equal(normalized.enabled, true);
  assert.equal(normalized.updatedAt, NOW);

  assert.throws(() => normalizeIdolInput({ ...VALID_INPUT, id: "Bad ID" }), /偶像标识/);
  assert.throws(() => normalizeIdolInput({ ...VALID_INPUT, birthday: "13-40" }), /生日/);
  assert.throws(
    () => normalizeIdolInput({ ...VALID_INPUT, theme: { accentColor: "red" } }),
    /应援主题色/,
  );
  assert.throws(
    () => normalizeIdolInput({
      ...VALID_INPUT,
      socialAccounts: { weibo: { handle: "@x", url: "javascript:alert(1)" } },
    }),
    /http\/https/,
  );
  assert.throws(
    () => normalizeIdolInput({ ...VALID_INPUT, mascotAvatarUrl: "javascript:alert(1)" }),
    /http\/https/,
  );
});

test("偶像仓库初始化会建表并在空库写入默认双担种子", async () => {
  const fake = createFakePool();
  const store = createIdolStore({ pool: fake.pool, now: () => NOW });

  await store.initialize();

  assert.equal(fake.idols.size, 2);
  const list = await store.list();
  assert.deepEqual(list.map((item) => item.id), SEED_IDOLS.map((item) => item.id));
  assert.equal(list[0].name, "汪苏泷");
  assert.equal(list[1].theme.eraId, "sanctuary");
  assert.ok(fake.calls.some((call) => call.type === "query" && /CREATE TABLE IF NOT EXISTS idols/.test(call.sql)));

  // 表非空时再次 initialize 不会重复播种或覆盖用户修改。
  await store.initialize();
  assert.equal(fake.idols.size, 2);
});

test("偶像仓库支持新增、更新、筛选与删除保护", async () => {
  const fake = createFakePool();
  const store = createIdolStore({
    pool: fake.pool,
    now: () => NOW,
    generateId: () => "third-idol",
  });
  await store.initialize();

  const created = await store.upsert({ ...VALID_INPUT });
  assert.equal(created.id, "third-idol");
  assert.equal((await store.list()).length, 3);

  const updated = await store.upsert({
    ...VALID_INPUT,
    id: "third-idol",
    name: "改名偶像",
    theme: { ...VALID_INPUT.theme, accentColor: "#000000" },
  });
  assert.equal(updated.name, "改名偶像");
  assert.equal(updated.theme.accentColor, "#000000");
  assert.equal(updated.createdAt, NOW);

  const disabled = await store.upsert({ ...VALID_INPUT, id: "third-idol", enabled: false });
  assert.equal(disabled.enabled, false);
  assert.equal((await store.list()).length, 2);
  assert.equal((await store.list({ includeDisabled: true })).length, 3);
  assert.equal((await store.list({ includeDisabled: true })).length, 3);

  assert.equal(await store.remove("third-idol"), true);
  assert.equal(await store.remove("third-idol"), false);

  // 双担种子是最后两个启用偶像：依次删到只剩一个后，再删必须被拒绝。
  assert.equal(await store.remove("sulong"), true);
  await assert.rejects(() => store.remove("pangbao"), /最后一个启用的偶像/);
  assert.equal(fake.idols.size, 1);
});

test("禁止把最后一个启用偶像直接禁用", async () => {
  const fake = createFakePool();
  const store = createIdolStore({ pool: fake.pool, now: () => NOW });
  await store.initialize();

  await store.remove("sulong");
  await assert.rejects(
    () => store.upsert({
      ...VALID_INPUT,
      id: "pangbao",
      name: "林俊杰",
      theme: { ...VALID_INPUT.theme },
      enabled: false,
    }),
    /至少需要保留一个启用的偶像/,
  );
});
