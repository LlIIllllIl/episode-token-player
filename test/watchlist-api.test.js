"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { createApiHandler } = require("../src/server/http/api-handler");

const TOKEN = "watch-token";
const ITEM = {
  id: "b".repeat(64),
  detailUrl: "https://tskscn.com/mobile/ob/202.html",
  dramaName: "漫长的季节",
  cover: "https://img.example/202.webp",
  remark: "完结",
  meta: "12 集",
  actors: "主演：范伟",
  createdAt: 1787443200000,
  updatedAt: 1787443200000,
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

function authHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${encodeURIComponent(TOKEN)}`,
    ...extra,
  };
}

async function withApiServer(store, callback) {
  const handler = createApiHandler({
    config: { playerToken: TOKEN },
    recentPlayStore: {},
    watchlistStore: store,
    announcementStore: { async getCurrent() { return null; } },
    aiChatService: null,
    tskscnService: {},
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

test("待看 API 需要鉴权并支持列表、加入、移除和清空", async () => {
  const store = createStore();
  await withApiServer(store, async (origin) => {
    const unauthorized = await fetch(`${origin}/api/watchlist`);
    assert.equal(unauthorized.status, 401);

    const listResponse = await fetch(`${origin}/api/watchlist`, { headers: authHeaders() });
    assert.equal(listResponse.status, 200);
    assert.deepEqual((await listResponse.json()).items, [ITEM]);

    const putResponse = await fetch(`${origin}/api/watchlist`, {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ detailUrl: ITEM.detailUrl, dramaName: ITEM.dramaName }),
    });
    assert.equal(putResponse.status, 200);

    const removeResponse = await fetch(`${origin}/api/watchlist/${ITEM.id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    assert.equal(removeResponse.status, 200);

    const clearResponse = await fetch(`${origin}/api/watchlist`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    assert.equal(clearResponse.status, 200);
  });

  assert.equal(store.calls.filter(([name]) => name === "list").length, 1);
  assert.equal(store.calls.filter(([name]) => name === "upsert").length, 1);
  assert.deepEqual(store.calls.find(([name]) => name === "remove"), ["remove", ITEM.id]);
  assert.ok(store.calls.some(([name]) => name === "clear"));
});

test("待看 API 拒绝非法 JSON 和错误方法", async () => {
  const store = createStore();
  await withApiServer(store, async (origin) => {
    const invalidJson = await fetch(`${origin}/api/watchlist`, {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: "{broken",
    });
    assert.equal(invalidJson.status, 400);

    const wrongMethod = await fetch(`${origin}/api/watchlist`, {
      method: "POST",
      headers: authHeaders(),
    });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "GET, HEAD, PUT, DELETE");

    const wrongItemMethod = await fetch(`${origin}/api/watchlist/${ITEM.id}`, {
      method: "GET",
      headers: authHeaders(),
    });
    assert.equal(wrongItemMethod.status, 405);
    assert.equal(wrongItemMethod.headers.get("allow"), "DELETE");
  });
});
