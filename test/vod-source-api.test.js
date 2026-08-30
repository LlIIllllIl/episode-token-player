"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { createApiHandler } = require("../src/server/http/api-handler");

const TOKEN = "vod-source-token";
const ITEM = {
  sourceId: "dytt",
  name: "电影天堂",
  apiBaseUrl: "https://caiji.example/api.php/provide/vod/",
  enabled: true,
  priority: 10,
  transportMode: "direct",
  hedgeEnabled: false,
  hedgeDelayMs: 300,
  hedgeMaxProxies: 5,
  publicSearchEnabled: false,
  publicSearchOrigin: "",
};

function authHeaders(extra = {}) {
  return { authorization: `Bearer ${encodeURIComponent(TOKEN)}`, ...extra };
}

async function withServer(manager, callback) {
  const handler = createApiHandler({
    config: { playerToken: TOKEN },
    recentPlayStore: {},
    watchlistStore: {},
    announcementStore: {},
    chatUserMessageStore: {},
    aiChatService: null,
    tskscnService: {},
    vodSourceManager: manager,
  });
  const server = http.createServer((req, res) => void handler(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await callback(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("VOD 片源 API 需要鉴权并支持列表、保存和删除", async () => {
  const calls = [];
  const manager = {
    async listSources() {
      calls.push(["list"]);
      return [ITEM];
    },
    async upsertSource(input) {
      calls.push(["upsert", input]);
      return { ...ITEM, ...input };
    },
    async removeSource(sourceId) {
      calls.push(["remove", sourceId]);
      return true;
    },
  };

  await withServer(manager, async (origin) => {
    assert.equal((await fetch(`${origin}/api/vod-sources`)).status, 401);

    const listed = await fetch(`${origin}/api/vod-sources`, { headers: authHeaders() });
    assert.deepEqual((await listed.json()).items, [ITEM]);

    const saved = await fetch(`${origin}/api/vod-sources`, {
      method: "PUT",
      headers: authHeaders({ "content-type": "application/json" }),
      body: JSON.stringify({ ...ITEM, priority: 20 }),
    });
    assert.equal(saved.status, 200);

    const removed = await fetch(`${origin}/api/vod-sources/dytt`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    assert.equal(removed.status, 200);
  });

  assert.deepEqual(calls.map(([name]) => name), ["list", "upsert", "remove"]);
});

test("VOD 片源 API 返回校验错误、缺失资源和方法约束", async () => {
  const manager = {
    async listSources() { return []; },
    async upsertSource() {
      const error = new Error("来源 ID 格式不正确");
      error.statusCode = 400;
      throw error;
    },
    async removeSource() { return false; },
  };

  await withServer(manager, async (origin) => {
    const invalid = await fetch(`${origin}/api/vod-sources`, {
      method: "PUT",
      headers: authHeaders({ "content-type": "application/json" }),
      body: JSON.stringify(ITEM),
    });
    assert.equal(invalid.status, 400);
    assert.match((await invalid.json()).message, /来源 ID/);

    const missing = await fetch(`${origin}/api/vod-sources/missing`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    assert.equal(missing.status, 404);

    const wrongMethod = await fetch(`${origin}/api/vod-sources`, {
      method: "POST",
      headers: authHeaders(),
    });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "GET, HEAD, PUT");
  });
});
