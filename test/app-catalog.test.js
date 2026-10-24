"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createApp } = require("../src/server/app");
const { loadConfig } = require("../src/server/config");

function createStore() {
  return { async initialize() {} };
}

test("应用装配使用动态 VOD 注册表处理搜索和导入", async () => {
  const calls = [];
  const vodSourceManager = {
    async initialize() {},
    async close() {},
    async search(keyword) {
      calls.push(["vod", keyword]);
      return { results: [{ title: "DYTT 命中" }], pagination: {} };
    },
    async importSource(detailUrl, sourceId, dramaName) {
      calls.push(["vod-import", detailUrl, sourceId, dramaName]);
      return { dramaName, detailUrl, sourceId: "dyttm3u8", episodes: [] };
    },
    async listSources() { return []; },
  };
  const server = createApp(
    loadConfig({
      PLAYER_TOKEN: "test-token",
      ACCESS_LOG_ENABLED: "0",
      ACCESS_LOG_DB_ENABLED: "0",
    }),
    {
      vodSourceManager,
      recentPlayStore: createStore(),
      watchlistStore: createStore(),
      announcementStore: createStore(),
      chatUserMessageStore: createStore(),
      accessLogStore: null,
      aiChatService: { isConfigured: () => false },
    },
  );

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/api/search?wd=%E7%B9%81%E8%8A%B1`, {
      headers: { authorization: "Bearer test-token" },
    });
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.results[0].title, "DYTT 命中");
    const detailUrl = "/dytt/vod/83819.html";
    const importResponse = await fetch(
      `http://127.0.0.1:${address.port}/api/import?detailUrl=${encodeURIComponent(detailUrl)}` +
        `&sourceId=dyttm3u8&dramaName=${encodeURIComponent("繁花")}`,
      { headers: { authorization: "Bearer test-token" } },
    );
    const imported = await importResponse.json();

    assert.equal(importResponse.status, 200);
    assert.equal(imported.detailUrl, detailUrl);
    const removedResponse = await fetch(`http://127.0.0.1:${address.port}/api/resolve`, {
      headers: { authorization: "Bearer test-token" },
    });
    assert.equal(removedResponse.status, 404);
    assert.deepEqual(calls, [
      ["vod", "繁花"],
      ["vod-import", detailUrl, "dyttm3u8", "繁花"],
    ]);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await server.dispose();
  }
});

test("应用仅创建采集片源请求器并遵循独立直连配置", async () => {
  const fetcherConfigs = [];
  const dyttRequests = [];
  const closedFetchers = [];
  const createFetcher = (fetcherConfig) => {
    fetcherConfigs.push(fetcherConfig);
    return {
      async fetchText(url) {
        dyttRequests.push(url);

        const requestUrl = new URL(url);
        if (requestUrl.origin === "https://dyttzyw.com") {
          return {
            body: `
              <a href="/index.php/vod/detail/id/83819.html">
                <div class="group-hover:text-blue-500">演员命中影片</div>
              </a>
              <div>共1条数据,当前1/1页</div>
            `,
            finalUrl: url,
          };
        }
        if (requestUrl.searchParams.get("ac") === "detail") {
          return {
            body: JSON.stringify({
              code: 1,
              list: [{
                vod_id: 83819,
                vod_name: "演员命中影片",
                vod_actor: "邱以太",
                vod_pic: "https://img.example/actor.webp",
              }],
            }),
            finalUrl: url,
          };
        }
        return {
          body: JSON.stringify({ code: 1, page: 1, pagecount: 1, total: 0, list: [] }),
          finalUrl: url,
        };
      },
      close() {
        closedFetchers.push("dytt-direct");
      },
    };
  };
  const vodApiStore = {
    async initialize() {},
    async list() {
      return [{
        sourceId: "dytt",
        name: "电影天堂",
        apiBaseUrl: "https://caiji.dyttzyapi.com/api.php/provide/vod/",
        enabled: true,
        priority: 10,
        publicSearchEnabled: true,
        publicSearchOrigin: "https://dyttzyw.com",
      }];
    },
  };
  const server = createApp(
    loadConfig({
      PLAYER_TOKEN: "test-token",
      NODE_ENV: "production",
      ACCESS_LOG_ENABLED: "0",
      ACCESS_LOG_DB_ENABLED: "0",
    }),
    {
      createUpstreamFetcher: createFetcher,
      vodApiStore,
      recentPlayStore: createStore(),
      watchlistStore: createStore(),
      announcementStore: createStore(),
      chatUserMessageStore: createStore(),
      accessLogStore: null,
      aiChatService: { isConfigured: () => false },
    },
  );

  await server.initialize();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/search?wd=${encodeURIComponent("邱以太")}`,
      { headers: { authorization: "Bearer test-token" } },
    );
    const data = await response.json();

    assert.equal(response.status, 200);
    assert.equal(data.results[0].actors, "邱以太");
    assert.equal(fetcherConfigs.length, 1);
    assert.equal(fetcherConfigs[0].upstreamOrigin, "https://caiji.dyttzyapi.com");
    assert.deepEqual(
      dyttRequests.map((url) => new URL(url).origin),
      ["https://caiji.dyttzyapi.com", "https://dyttzyw.com", "https://caiji.dyttzyapi.com"],
    );
    assert.ok(dyttRequests.every((url) => new URL(url).pathname !== "/"));
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await server.dispose();
  }

  assert.deepEqual(closedFetchers, ["dytt-direct"]);
});
