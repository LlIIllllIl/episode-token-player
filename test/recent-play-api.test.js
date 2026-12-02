"use strict";

const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const test = require("node:test");
const { createApiHandler } = require("../src/server/http/api-handler");
const { MAX_PLAYBACK_SECONDS, createRecentPlayStore } = require("../src/server/services/recent-play-store");

const TOKEN = "test-token";
const ITEM = {
  id: "a".repeat(64),
  detailUrl: "/dytt/vod/101.html",
  dramaName: "繁花",
  sourceId: "1",
  episodeIndex: 2,
  episodeNumber: 3,
  episodeTitle: "第 03 集",
  cover: "",
  updatedAt: 1722744000000,
};
const ANNOUNCEMENT = {
  id: "recent-plays-20260805",
  label: "更新公告 · 2026.08",
  title: "最近播放已上线",
  summary: "播放进度现在会自动同步。",
  items: ["自动记录剧名与当前集数"],
  publishedAt: 1785859200000,
};

function createStore() {
  const calls = [];
  return {
    calls,
    async list() {
      calls.push(["list"]);
      return [ITEM];
    },
    async upsert(input) {
      calls.push(["upsert", input]);
      return { ...ITEM, ...input };
    },
    async remove(id) {
      calls.push(["remove", id]);
      return true;
    },
    async clear() {
      calls.push(["clear"]);
      return 1;
    },
  };
}

// 直接使用请求流和实际 API handler，不监听端口、不启停服务。
async function withApiHandler(
  store,
  callback,
  announcementStore = { async getCurrent() { return ANNOUNCEMENT; } },
  catalogService = {},
  handlerOptions = {},
) {
  const handler = createApiHandler({
    config: { playerToken: TOKEN },
    recentPlayStore: store,
    announcementStore,
    catalogService,
    ...handlerOptions,
  });
  const request = (url, options = {}) => new Promise((resolve, reject) => {
    const req = Readable.from(options.body ? [options.body] : []);
    req.url = url;
    req.method = options.method || "GET";
    req.headers = Object.fromEntries(new Headers(options.headers));
    req.socket = { remoteAddress: options.remoteAddress || "198.51.100.7" };
    const headers = new Headers();
    const res = {
      statusCode: 200,
      setHeader(name, value) {
        headers.set(name, value);
      },
      writeHead(statusCode, values = {}) {
        this.statusCode = statusCode;
        for (const [name, value] of Object.entries(values)) headers.set(name, value);
      },
      end(body) {
        resolve(new Response(req.method === "HEAD" ? null : body, { status: this.statusCode, headers }));
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
  return callback(request);
}

function withAuthHandler(options, callback) {
  return withApiHandler(createStore(), callback, undefined, undefined, options);
}

function authHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${encodeURIComponent(TOKEN)}`,
    ...extra,
  };
}

function putOptions(input) {
  return {
    method: "PUT",
    headers: authHeaders({ "Content-Type": "application/json" }),
    body: JSON.stringify(input),
  };
}

// 只模拟本测试使用的 SQL；真实 store 负责校验、绑定参数、映射和事务。
// 缺列时模拟 MySQL 的 ER_BAD_FIELD_ERROR，避免只靠回显 input 的假 roundtrip。
function createMemoryPool({ progressColumns = true } = {}) {
  const columns = new Map([
    ...["id", "detail_url", "drama_name", "source_id", "episode_index", "episode_number", "episode_title", "updated_at"].map((columnName) => [columnName, { columnName }]),
    ["status", { columnName: "status", dataType: "varchar", maxLength: 16, isNullable: "NO", columnDefault: "active" }],
    ["deleted_at", { columnName: "deleted_at", dataType: "bigint", columnType: "bigint unsigned", isNullable: "YES", columnDefault: null }],
    ["cover", { columnName: "cover", dataType: "varchar", columnType: "varchar(2048)", maxLength: 2048, isNullable: "NO", columnDefault: "", extra: "" }],
  ]);
  const addProgressColumn = (columnName) => columns.set(columnName, {
    columnName, dataType: "double", columnType: "double", isNullable: "NO", columnDefault: 0, extra: "",
  });
  if (progressColumns) {
    addProgressColumn("progress_seconds");
    addProgressColumn("duration_seconds");
  }
  const records = new Map();
  const calls = [];
  let lock = null;
  const requireColumn = (name) => {
    if (!columns.has(name)) {
      const error = new Error(`Unknown column '${name}' in 'field list'`);
      error.code = "ER_BAD_FIELD_ERROR";
      throw error;
    }
  };
  const execute = async (sql, params = []) => {
    calls.push({ sql, params });
    if (/GET_LOCK/.test(sql)) {
      assert.equal(lock, null);
      lock = params[0];
      return [[{ acquired: 1 }], []];
    }
    if (/RELEASE_LOCK/.test(sql)) {
      assert.equal(lock, params[0]);
      lock = null;
      return [[{ released: 1 }], []];
    }
    if (/information_schema\.COLUMNS/.test(sql)) {
      assert.equal(lock, "episode-player:recent-plays-schema");
      return [[...columns.values()], []];
    }
    if (/information_schema\.STATISTICS/.test(sql)) {
      const unique = params[0] === "recent_plays_drama_name_uq";
      return [(unique ? ["drama_name"] : ["status", "updated_at"]).map((columnName, index) => ({
        columnName, seqInIndex: index + 1, nonUnique: unique ? 0 : 1, subPart: null, indexType: "BTREE",
      })), []];
    }
    const addColumn = sql.match(/^ALTER TABLE recent_plays ADD COLUMN (\w+) DOUBLE NOT NULL DEFAULT 0$/);
    if (addColumn) {
      assert.equal(lock, "episode-player:recent-plays-schema");
      assert.equal(columns.has(addColumn[1]), false);
      addProgressColumn(addColumn[1]);
      for (const row of records.values()) row[addColumn[1]] = 0;
      return [{ affectedRows: 0 }, []];
    }
    const addCover = sql.match(/^ALTER TABLE recent_plays ADD COLUMN cover VARCHAR\(2048\) NOT NULL DEFAULT '' AFTER episode_title$/);
    if (addCover) {
      assert.equal(lock, "episode-player:recent-plays-schema");
      assert.equal(columns.has("cover"), false);
      columns.set("cover", { columnName: "cover", dataType: "varchar", columnType: "varchar(2048)", maxLength: 2048, isNullable: "NO", columnDefault: "", extra: "" });
      for (const row of records.values()) row.cover = "";
      return [{ affectedRows: 0 }, []];
    }
    const insert = sql.match(/INSERT INTO recent_plays\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)\s*ON DUPLICATE KEY UPDATE([\s\S]+)/);
    if (insert) {
      assert.equal(lock, "episode-player:recent-plays");
      let offset = 0;
      const valueOf = (binding) => {
        if (binding.trim() === "?") return params[offset++];
        assert.equal(binding.trim(), "NULL");
        return null;
      };
      const names = insert[1].split(",").map((name) => name.trim());
      const values = insert[2].split(",").map(valueOf);
      names.forEach(requireColumn);
      const candidate = Object.fromEntries(names.map((name, index) => [name, values[index]]));
      const existing = [...records.values()].find((row) => row.id === candidate.id || row.drama_name === candidate.drama_name);
      const updates = {};
      const assignments = [];
      let depth = 0;
      let current = "";
      for (const char of insert[3]) {
        if (char === "(") depth += 1;
        else if (char === ")") depth -= 1;
        if (char === "," && depth === 0) {
          assignments.push(current);
          current = "";
        } else {
          current += char;
        }
      }
      if (current.trim()) {
        assignments.push(current);
      }
      for (const assignment of assignments) {
        const eq = assignment.indexOf("=");
        assert.ok(eq > 0, `无法解析更新子句：${assignment}`);
        const name = assignment.slice(0, eq).trim();
        const binding = assignment.slice(eq + 1).trim();
        requireColumn(name);
        if (/^IF\(VALUES\(cover\)\s*<>\s*''\s*,\s*VALUES\(cover\)\s*,\s*cover\)$/.test(binding)) {
          updates.cover = candidate.cover !== "" ? candidate.cover : (existing?.cover ?? "");
        } else {
          updates[name] = valueOf(binding);
        }
      }
      assert.equal(offset, params.length);
      const stored = existing ? { ...existing, ...updates } : candidate;
      records.set(stored.id, stored);
      return [{ affectedRows: existing ? 2 : 1 }, []];
    }
    if (/^\s*SELECT id, cover\s+FROM recent_plays\s+WHERE drama_name/.test(sql)) {
      const row = [...records.values()].find((record) => record.drama_name === params[0]);
      return [row ? [{ id: row.id, cover: row.cover }] : [], []];
    }
    if (/retained_recent_plays/.test(sql)) {
      return [{ affectedRows: 0 }, []];
    }
    const select = sql.match(/^\s*SELECT\s+([\s\S]+?)\s+FROM recent_plays\s+WHERE status/);
    if (select) {
      const selected = select[1].split(",").map((value) => value.trim().split(/\s+AS\s+/i));
      selected.forEach(([name]) => requireColumn(name));
      return [[...records.values()].filter((row) => row.status === params[0]).map((row) => Object.fromEntries(
        selected.map(([name, alias = name]) => [alias, row[name]]),
      )), []];
    }
    throw new Error(`Unexpected memory SQL: ${sql}`);
  };
  const connection = {
    execute,
    async beginTransaction() { calls.push({ type: "begin" }); },
    async commit() { calls.push({ type: "commit" }); },
    async rollback() { calls.push({ type: "rollback" }); },
    release() { assert.equal(lock, null); calls.push({ type: "release" }); },
  };
  return {
    calls,
    records,
    pool: {
      execute,
      async getConnection() { return connection; },
    },
  };
}

test("鉴权第九次失败后正确暗号清零，第十次锁定后正确暗号也须等待窗口过期", async () => {
  let currentTime = 10000;
  await withAuthHandler({ now: () => currentTime }, async (request) => {
    const paths = [
      "/api/verify", "/api/recent-plays", "/api/watchlist", "/api/chat", "/api/search",
      "/api/import", "/api/vod-sources", "/api/source-metrics", "/api/missing",
    ];
    for (const [index, url] of paths.entries()) {
      const headers = index === 0 ? {} : { authorization: index === 1 ? "Bearer %E0%A4%A" : "Bearer wrong" };
      const response = await request(url, { headers });
      assert.equal(response.status, 401, url);
      assert.deepEqual(await response.json(), { ok: false, message: "暗号错误，请重试" });
      assert.equal(response.headers.get("retry-after"), null);
      assert.equal(response.headers.get("cache-control"), "no-store");
    }

    assert.equal((await request("/api/verify", { headers: authHeaders() })).status, 200);
    for (let index = 0; index < 9; index += 1) {
      assert.equal((await request("/api/verify")).status, 401, "未锁定时认证成功清空此前九次失败");
    }
    const limited = await request("/api/verify");
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("retry-after"), "900");
    assert.deepEqual(await limited.json(), { ok: false, message: "尝试次数过多，请稍后再试" });
    assert.equal((await request("/api/verify", { remoteAddress: "198.51.100.8" })).status, 401);
    assert.equal((await request("/api/health")).status, 200);
    assert.equal((await request("/api/verify")).status, 429, "健康检查不重置失败计数");
    for (const elapsed of [0, 1234, 899999]) {
      currentTime = 10000 + elapsed;
      const locked = await request("/api/verify", { headers: authHeaders() });
      assert.equal(locked.status, 429, "锁定期内正确暗号不能绕过限流");
      assert.equal(locked.headers.get("retry-after"), String(Math.ceil((900000 - elapsed) / 1000)));
      assert.deepEqual(await locked.json(), { ok: false, message: "尝试次数过多，请稍后再试" });
    }
    currentTime = 910000;
    assert.equal((await request("/api/verify", { headers: authHeaders() })).status, 200, "锁定检查不续期，窗口边界恢复认证");
    assert.equal((await request("/api/verify")).status, 401);
  });
});

test("并发鉴权失败不会漏计，认证成功在业务异步操作前清除计数", async () => {
  let releaseAnnouncement;
  const announcement = new Promise((resolve) => { releaseAnnouncement = resolve; });
  await withAuthHandler({
    now: () => 10000,
    announcementStore: { getCurrent() { return announcement; } },
  }, async (request) => {
    const responses = await Promise.all(Array.from({ length: 32 }, () => request("/api/verify")));
    assert.equal(responses.filter((response) => response.status === 401).length, 9);
    assert.equal(responses.filter((response) => response.status === 429).length, 23);
    for (const response of responses.filter((item) => item.status === 429)) {
      assert.equal(response.headers.get("retry-after"), "900");
    }

    const remoteAddress = "198.51.100.8";
    for (let index = 0; index < 9; index += 1) {
      assert.equal((await request("/api/verify", { remoteAddress })).status, 401);
    }
    const success = request("/api/verify", { remoteAddress, headers: authHeaders() });
    try {
      assert.equal((await request("/api/verify", { remoteAddress })).status, 401);
      assert.equal((await request("/api/verify", { headers: authHeaders() })).status, 429, "其他 IP 成功不解锁本 IP");
    } finally {
      releaseAnnouncement(null);
    }
    assert.equal((await success).status, 200);
  });
});

test("鉴权失败按滑动窗口逐次过期，在窗口边界清理且限流重试不续期", async () => {
  let currentTime = 0;
  await withAuthHandler({
    now: () => currentTime,
    authFailureLimit: { windowMs: 1000, maxFailures: 3 },
  }, async (request) => {
    assert.equal((await request("/api/verify")).status, 401);
    currentTime = 600;
    assert.equal((await request("/api/verify")).status, 401);
    currentTime = 999;
    const limited = await request("/api/verify");
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("retry-after"), "1", "不足一秒向上取整");
    currentTime = 1000;
    assert.equal((await request("/api/verify")).status, 429, "旧窗口起点过期不清空后续失败");
    currentTime = 1900;
    assert.equal((await request("/api/verify")).status, 429);
    currentTime = 2000;
    assert.equal((await request("/api/verify")).status, 401, "恰好过期的记录不再计入");
  });
});

test("鉴权失败容量满时不淘汰活跃 IP，成功认证释放容量且到期回收", async () => {
  let currentTime = 0;
  await withAuthHandler({
    now: () => currentTime,
    authFailureLimit: { windowMs: 1500, maxFailures: 2, maxClients: 2 },
  }, async (request) => {
    const requestAs = (remoteAddress, headers) => request("/api/verify", { remoteAddress, headers });
    assert.equal((await requestAs("198.51.100.1")).status, 401);
    currentTime = 100;
    assert.equal((await requestAs("198.51.100.2")).status, 401);
    currentTime = 200;
    const overflow = await requestAs("198.51.100.3");
    assert.equal(overflow.status, 429);
    assert.equal(overflow.headers.get("retry-after"), "2");
    assert.equal((await requestAs("198.51.100.1")).status, 429, "新 IP 不得挤掉已有计数");
    assert.equal((await requestAs("198.51.100.3", authHeaders())).status, 200, "容量满也不拒绝正确认证");
    assert.equal((await requestAs("198.51.100.3")).status, 429);
    assert.equal((await requestAs("198.51.100.1", authHeaders())).status, 429, "已锁定 IP 不能通过正确暗号释放槽位");
    assert.equal((await requestAs("198.51.100.2", authHeaders())).status, 200);
    assert.equal((await requestAs("198.51.100.3")).status, 401, "未锁定 IP 认证成功释放该 IP 的槽位");
    assert.equal((await requestAs("198.51.100.1")).status, 429, "成功认证只清理对应 IP");
    currentTime = 1700;
    assert.equal((await requestAs("198.51.100.4")).status, 401, "容量检查先回收过期 IP");
    assert.equal((await requestAs("198.51.100.5")).status, 401);
    assert.equal((await requestAs("198.51.100.6")).status, 429, "回收后仍遵守容量限制");
  });
});

test("鉴权限流默认忽略伪造的转发头，并复用 IPv4 映射地址归一化", async () => {
  await withAuthHandler({ authFailureLimit: { maxFailures: 2 } }, async (request) => {
    assert.equal((await request("/api/verify", {
      headers: { "x-forwarded-for": "203.0.113.1", "x-real-ip": "203.0.113.2" },
    })).status, 401);
    assert.equal((await request("/api/verify", {
      remoteAddress: "::ffff:198.51.100.7",
      headers: { "x-forwarded-for": "203.0.113.3", "x-real-ip": "203.0.113.4" },
    })).status, 429);
    assert.equal((await request("/api/verify", {
      remoteAddress: "::ffff:198.51.100.7", headers: authHeaders(),
    })).status, 429);
    assert.equal((await request("/api/verify")).status, 429);
  });
});

test("鉴权限流按现有可信代理跳数取 IP，不信任转发链左侧伪造条目", async () => {
  await withAuthHandler({
    config: { playerToken: TOKEN, accessLogTrustedProxyHops: 1 },
    authFailureLimit: { maxFailures: 2 },
  }, async (request) => {
    const forwarded = (chain) => request("/api/verify", { headers: { "x-forwarded-for": chain } });
    assert.equal((await forwarded("192.0.2.1, 203.0.113.9")).status, 401);
    assert.equal((await forwarded("192.0.2.2, 203.0.113.9")).status, 429);
    assert.equal((await forwarded("192.0.2.1, 203.0.113.10")).status, 401);
  });
  await withAuthHandler({
    config: { playerToken: TOKEN, accessLogTrustedProxyHops: 2 },
    authFailureLimit: { maxFailures: 2 },
  }, async (request) => {
    const forwarded = (chain) => request("/api/verify", { headers: { "x-forwarded-for": chain } });
    assert.equal((await forwarded("203.0.113.1")).status, 401);
    assert.equal((await forwarded("203.0.113.2")).status, 429, "链长不足时退回 TCP 地址");
  });
});

test("鉴权限流拒绝无效注入参数，避免无上限 Map 或失败数组", () => {
  for (const key of ["windowMs", "maxFailures", "maxClients"]) {
    for (const value of [0, -1, NaN, Infinity, 1.5]) {
      assert.throws(() => createApiHandler({
        config: { playerToken: TOKEN }, authFailureLimit: { [key]: value },
      }), /必须为正整数/);
    }
  }
});

test("鉴权成功后返回数据库中的当前公告", async () => {
  await withApiHandler(createStore(), async (request) => {
    const unauthorized = await request("/api/verify");
    assert.equal(unauthorized.status, 401);
    const response = await request("/api/verify", { headers: authHeaders() });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, announcement: ANNOUNCEMENT, aiChatEnabled: false });
  });
});

test("公告查询失败不会阻断鉴权", async (t) => {
  t.mock.method(console, "error", () => {});
  const announcementStore = {
    async getCurrent() { throw new Error("database unavailable"); },
  };
  await withApiHandler(createStore(), async (request) => {
    const response = await request("/api/verify", { headers: authHeaders() });
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.announcement, null);
    assert.equal(data.aiChatEnabled, false);
  }, announcementStore);
});

test("播放源导入接口会透传列表页剧名", async () => {
  const calls = [];
  const service = {
    async importSource(...args) {
      calls.push(args);
      return { dramaName: args[2], episodes: [] };
    },
  };
  await withApiHandler(createStore(), async (request) => {
    const response = await request(
      `/api/import?detailUrl=${encodeURIComponent(ITEM.detailUrl)}&sourceId=2&dramaName=${encodeURIComponent("八仙")}`,
      { headers: authHeaders() },
    );
    assert.equal(response.status, 200);
    assert.deepEqual(calls, [[ITEM.detailUrl, "2", "八仙"]]);
  }, undefined, service);
});

test("最近播放 API 需要鉴权并返回列表", async () => {
  const store = createStore();
  await withApiHandler(store, async (request) => {
    const unauthorized = await request("/api/recent-plays");
    assert.equal(unauthorized.status, 401);
    const response = await request("/api/recent-plays", { headers: authHeaders() });
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).items, [ITEM]);
  });
});

test("最近播放列表先用待看封面兜底，再用详情封面回填并静默写库", async () => {
  const watchCover = "https://img.example.com/watch.jpg";
  const detailCover = "https://img.example.com/detail.jpg";
  const items = [
    { ...ITEM, id: "b".repeat(64), detailUrl: "/dytt/vod/201.html", dramaName: "待看剧", cover: "" },
    { ...ITEM, id: "c".repeat(64), detailUrl: "/dytt/vod/202.html", dramaName: "详情剧", cover: "" },
  ];
  const updates = [];
  const store = {
    async list() { return items; },
    async updateCover(id, cover) {
      updates.push([id, cover]);
      return true;
    },
  };
  const watchlistStore = {
    async list() {
      return [{ detailUrl: items[0].detailUrl, dramaName: items[0].dramaName, cover: watchCover }];
    },
  };
  const catalogService = {
    async getDetail(detailUrl) {
      assert.equal(detailUrl, items[1].detailUrl);
      return { cover: detailCover };
    },
  };
  await withApiHandler(store, async (request) => {
    const response = await request("/api/recent-plays", { headers: authHeaders() });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.items[0].cover, watchCover);
    assert.equal(data.items[1].cover, detailCover);
  }, undefined, catalogService, { watchlistStore });
  assert.deepEqual(updates, [[items[1].id, detailCover]]);
});

test("最近播放 API 支持写入、单删和清空", async () => {
  const store = createStore();
  await withApiHandler(store, async (request) => {
    const putResponse = await request("/api/recent-plays", putOptions({ ...ITEM, id: undefined, updatedAt: undefined }));
    assert.equal(putResponse.status, 200);
    const removeResponse = await request(`/api/recent-plays/${ITEM.id}`, { method: "DELETE", headers: authHeaders() });
    assert.equal(removeResponse.status, 200);
    const clearResponse = await request("/api/recent-plays", { method: "DELETE", headers: authHeaders() });
    assert.equal(clearResponse.status, 200);
  });
  assert.equal(store.calls.filter(([name]) => name === "upsert").length, 1);
  assert.deepEqual(store.calls.find(([name]) => name === "remove"), ["remove", ITEM.id]);
  assert.ok(store.calls.some(([name]) => name === "clear"));
});

test("最近播放 API 拒绝非法 JSON 和错误方法", async () => {
  await withApiHandler(createStore(), async (request) => {
    const invalidJson = await request("/api/recent-plays", {
      method: "PUT", headers: authHeaders({ "Content-Type": "application/json" }), body: "{broken",
    });
    assert.equal(invalidJson.status, 400);
    const wrongMethod = await request("/api/recent-plays", { method: "POST", headers: authHeaders() });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "GET, HEAD, PUT, DELETE");
  });
});

test("真实 store 的 API PUT→GET roundtrip 保留小数进度，更新同名剧与零值", async () => {
  const fake = createMemoryPool();
  const store = createRecentPlayStore({ pool: fake.pool, now: () => ITEM.updatedAt });
  await store.initialize();
  await withApiHandler(store, async (request) => {
    let previousId;
    for (const input of [
      { ...ITEM, progressSeconds: 123.75, durationSeconds: 2400.125 },
      { ...ITEM, detailUrl: "/dytt/vod/102.html", progressSeconds: "234.5", durationSeconds: "2500.75" },
      { ...ITEM, progressSeconds: 0, durationSeconds: 0 },
      { ...ITEM, progressSeconds: MAX_PLAYBACK_SECONDS, durationSeconds: MAX_PLAYBACK_SECONDS },
    ]) {
      const put = await request("/api/recent-plays", putOptions(input));
      assert.equal(put.status, 200);
      const { item } = await put.json();
      assert.equal(item.progressSeconds, Number(input.progressSeconds));
      assert.equal(item.durationSeconds, Number(input.durationSeconds));
      assert.equal(item.detailUrl, input.detailUrl);
      if (previousId) assert.equal(item.id, previousId);
      previousId = item.id;
      const get = await request("/api/recent-plays", { headers: authHeaders() });
      assert.equal(get.status, 200);
      assert.deepEqual(await get.json(), { ok: true, items: [item] });
      assert.equal(fake.records.size, 1);
      assert.equal(fake.records.get(item.id).progress_seconds, item.progressSeconds);
      assert.equal(fake.records.get(item.id).duration_seconds, item.durationSeconds);
    }
  });
});

test("API 旧客户端缺失进度字段按零保存，已知时长时裁剪超出进度", async () => {
  const fake = createMemoryPool();
  const store = createRecentPlayStore({ pool: fake.pool, now: () => ITEM.updatedAt });
  await withApiHandler(store, async (request) => {
    for (const [input, progressSeconds, durationSeconds] of [
      [{ ...ITEM, progressSeconds: 150.75, durationSeconds: 100.25 }, 100.25, 100.25],
      [ITEM, 0, 0],
      [{ ...ITEM, progressSeconds: 120.5 }, 120.5, 0],
      [{ ...ITEM, progressSeconds: null, durationSeconds: null }, 0, 0],
    ]) {
      const put = await request("/api/recent-plays", putOptions(input));
      assert.equal(put.status, 200);
      const { item } = await put.json();
      assert.equal(item.progressSeconds, progressSeconds);
      assert.equal(item.durationSeconds, durationSeconds);
      const get = await request("/api/recent-plays", { headers: authHeaders() });
      assert.equal(get.status, 200);
      assert.deepEqual((await get.json()).items, [item]);
    }
  });
});

test("API 拒绝非法或过大秒数并返回 400，不写入数据库", async () => {
  const fake = createMemoryPool();
  const store = createRecentPlayStore({ pool: fake.pool, });
  await withApiHandler(store, async (request) => {
    for (const field of ["progressSeconds", "durationSeconds"]) {
      for (const value of [-1, "NaN", "Infinity", "-Infinity", "bad", true, false, [], [12], {}, 1e300, MAX_PLAYBACK_SECONDS + 0.25]) {
        const response = await request("/api/recent-plays", putOptions({ ...ITEM, [field]: value }));
        assert.equal(response.status, 400, `${field}: ${JSON.stringify(value)}`);
        const data = await response.json();
        assert.equal(data.ok, false);
        assert.match(data.message, /有限秒数/);
      }
      // JSON 的指数数字会被解析为 Infinity，不能经过 JSON.stringify（它会转成 null）。
      const response = await request("/api/recent-plays", {
        ...putOptions(ITEM),
        body: `${JSON.stringify(ITEM).slice(0, -1)},"${field}":1e999}`,
      });
      assert.equal(response.status, 400);
    }
    const unauthorized = await request("/api/recent-plays", { method: "PUT", body: JSON.stringify(ITEM) });
    assert.equal(unauthorized.status, 401);
  });
  assert.deepEqual(fake.calls, []);
  assert.equal(fake.records.size, 0);
});

test("旧表缺进度列会返回脱敏 503，锁内补列后 API roundtrip 恢复", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const fake = createMemoryPool({ progressColumns: false });
  fake.records.set(ITEM.id, {
    id: ITEM.id,
    detail_url: ITEM.detailUrl,
    drama_name: ITEM.dramaName,
    source_id: ITEM.sourceId,
    episode_index: ITEM.episodeIndex,
    episode_number: ITEM.episodeNumber,
    episode_title: ITEM.episodeTitle,
    updated_at: ITEM.updatedAt,
    status: "active",
    deleted_at: null,
  });
  const store = createRecentPlayStore({ pool: fake.pool, now: () => ITEM.updatedAt });
  await withApiHandler(store, async (request) => {
    const failed = await request("/api/recent-plays", { headers: authHeaders() });
    assert.equal(failed.status, 503);
    assert.deepEqual(await failed.json(), { ok: false, message: "最近播放服务暂时不可用" });
    assert.match(errors.mock.calls[0].arguments[0], /Unknown column 'progress_seconds'/);
    const failedPut = await request("/api/recent-plays", putOptions({ ...ITEM, progressSeconds: 10.5, durationSeconds: 100.25 }));
    assert.equal(failedPut.status, 503);
    assert.deepEqual(await failedPut.json(), { ok: false, message: "最近播放服务暂时不可用" });
    assert.ok(fake.calls.some((call) => call.type === "rollback"));
    assert.equal(fake.records.get(ITEM.id).progress_seconds, undefined);
    assert.equal(fake.calls.some((call) => /ALTER TABLE/.test(call.sql || "")), false);
    await store.initialize();
    assert.equal(fake.calls.filter((call) => /ADD COLUMN/.test(call.sql || "")).length, 2);
    const oldRows = await request("/api/recent-plays", { headers: authHeaders() });
    assert.equal(oldRows.status, 200);
    assert.deepEqual((await oldRows.json()).items, [{ ...ITEM, progressSeconds: 0, durationSeconds: 0 }]);
    const put = await request("/api/recent-plays", putOptions({ ...ITEM, progressSeconds: 123.75, durationSeconds: 2400.125 }));
    assert.equal(put.status, 200);
    const { item } = await put.json();
    const get = await request("/api/recent-plays", { headers: authHeaders() });
    assert.equal(get.status, 200);
    assert.deepEqual((await get.json()).items, [item]);
  });
});
