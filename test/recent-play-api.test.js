"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { createApiHandler } = require("../src/server/http/api-handler");

const TOKEN = "test-token";
const ITEM = {
  id: "a".repeat(64),
  detailUrl: "https://tskscn.com/mobile/ob/101.html",
  dramaName: "繁花",
  sourceId: "1",
  episodeIndex: 2,
  episodeNumber: 3,
  episodeTitle: "第 03 集",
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

async function withApiServer(
  store,
  callback,
  announcementStore = { async getCurrent() { return ANNOUNCEMENT; } },
  tskscnService = {},
) {
  const handler = createApiHandler({
    config: { playerToken: TOKEN },
    recentPlayStore: store,
    announcementStore,
    tskscnService,
  });
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((error) => {
      res.writeHead(500);
      res.end(error.message);
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("鉴权成功后返回数据库中的当前公告", async () => {
  const store = createStore();
  await withApiServer(store, async (origin) => {
    const unauthorized = await fetch(`${origin}/api/verify`);
    assert.equal(unauthorized.status, 401);

    const response = await fetch(`${origin}/api/verify`, { headers: authHeaders() });
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(data, { ok: true, announcement: ANNOUNCEMENT, aiChatEnabled: false });
  });
});

test("公告查询失败不会阻断鉴权", async (t) => {
  t.mock.method(console, "error", () => {});
  const store = createStore();
  const announcementStore = {
    async getCurrent() {
      throw new Error("database unavailable");
    },
  };

  await withApiServer(store, async (origin) => {
    const response = await fetch(`${origin}/api/verify`, { headers: authHeaders() });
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

  await withApiServer(createStore(), async (origin) => {
    const response = await fetch(
      `${origin}/api/import?detailUrl=${encodeURIComponent(ITEM.detailUrl)}&sourceId=2&dramaName=${encodeURIComponent("八仙")}`,
      { headers: authHeaders() },
    );

    assert.equal(response.status, 200);
    assert.deepEqual(calls, [[ITEM.detailUrl, "2", "八仙"]]);
  }, undefined, service);
});

function authHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${encodeURIComponent(TOKEN)}`,
    ...extra,
  };
}

test("最近播放 API 需要鉴权并返回列表", async () => {
  const store = createStore();
  await withApiServer(store, async (origin) => {
    const unauthorized = await fetch(`${origin}/api/recent-plays`);
    assert.equal(unauthorized.status, 401);

    const response = await fetch(`${origin}/api/recent-plays`, { headers: authHeaders() });
    const data = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(data.items, [ITEM]);
  });
});

test("最近播放 API 支持写入、单删和清空", async () => {
  const store = createStore();
  await withApiServer(store, async (origin) => {
    const putResponse = await fetch(`${origin}/api/recent-plays`, {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ ...ITEM, id: undefined, updatedAt: undefined }),
    });
    assert.equal(putResponse.status, 200);

    const removeResponse = await fetch(`${origin}/api/recent-plays/${ITEM.id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    assert.equal(removeResponse.status, 200);

    const clearResponse = await fetch(`${origin}/api/recent-plays`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    assert.equal(clearResponse.status, 200);
  });

  assert.equal(store.calls.filter(([name]) => name === "upsert").length, 1);
  assert.deepEqual(store.calls.find(([name]) => name === "remove"), ["remove", ITEM.id]);
  assert.ok(store.calls.some(([name]) => name === "clear"));
});

test("最近播放 API 拒绝非法 JSON 和错误方法", async () => {
  const store = createStore();
  await withApiServer(store, async (origin) => {
    const invalidJson = await fetch(`${origin}/api/recent-plays`, {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: "{broken",
    });
    assert.equal(invalidJson.status, 400);

    const wrongMethod = await fetch(`${origin}/api/recent-plays`, {
      method: "POST",
      headers: authHeaders(),
    });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "GET, HEAD, PUT, DELETE");
  });
});
