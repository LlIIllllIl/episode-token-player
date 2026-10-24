"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createVodSourceManager } = require("../src/server/services/vod-source-manager");
const { normalizeCatalogDetailUrl } = require("../src/server/utils/detail-url");

function createManager(sources = [], responses = new Map()) {
  const requests = [];
  const manager = createVodSourceManager({
    store: { async list() { return sources; } },
    config: {},
    createFetcher() {
      return {
        async fetchText(url) {
          requests.push(url);
          const body = responses.get(new URL(url).hostname);
          if (body instanceof Error) throw body;
          return { body: JSON.stringify(body || { code: 1, list: [], pagecount: 1 }), finalUrl: url };
        },
        close() {},
      };
    },
    logger: { warn() {} },
  });
  return { manager, requests };
}

function source(sourceId, enabled = true) {
  return {
    sourceId,
    name: sourceId,
    apiBaseUrl: `https://${sourceId}.example/api.php/provide/vod/`,
    enabled,
    priority: 10,
  };
}

test("空采集片源注册表明确报错且不会请求外部片库", async (t) => {
  const { manager, requests } = createManager();
  t.after(() => manager.close());
  await manager.initialize();
  await assert.rejects(manager.search("繁花"), /没有可用片源/);
  assert.deepEqual(requests, []);
});

test("采集接口返回空结果时保持为空，全部失败时明确报错", async (t) => {
  const { manager, requests } = createManager([source("empty")]);
  t.after(() => manager.close());
  await manager.initialize();
  assert.deepEqual((await manager.search("繁花")).results, []);
  assert.equal(requests.length, 1);

  const failed = createManager([source("broken")], new Map([["broken.example", new Error("接口超时")]]));
  t.after(() => failed.manager.close());
  await failed.manager.initialize();
  await assert.rejects(failed.manager.search("繁花"), /所有片源搜索失败/);
});

test("未知或跨域分页、详情链接不会进入任何网络请求", async (t) => {
  const { manager, requests } = createManager([source("api"), source("disabled", false)]);
  t.after(() => manager.close());
  await manager.initialize();
  for (const pageUrl of [
    "https://retired.example/search?wd=繁花&page=1",
    "https://retired.example/all/search?wd=繁花&page=1",
    "/unknown/search?wd=繁花&page=1",
    "/disabled/search?wd=繁花&page=1",
    "/all/search?wd=别的剧&page=1",
    "/all/search?wd=繁花&page=2",
  ]) {
    await assert.rejects(manager.search("繁花", { page: 1, pageUrl }), { statusCode: 400 });
  }
  for (const detailUrl of ["https://retired.example/detail/1", "/unknown/vod/1.html"]) {
    await assert.rejects(manager.getDetail(detailUrl), { statusCode: 400 });
    await assert.rejects(manager.importSource(detailUrl, "m3u8"), { statusCode: 400 });
  }
  assert.deepEqual(requests, []);
});

test("详情地址仅接受采集片源内部路由", () => {
  assert.equal(normalizeCatalogDetailUrl(" /api/vod/42.html "), "/api/vod/42.html");
  for (const value of [
    "https://catalog.example/detail/42",
    "https://catalog.example/api/vod/42.html",
    "//catalog.example/api/vod/42.html",
    "/api/vod/42.html?source=1",
    "/api/vod/9007199254740992.html",
  ]) {
    assert.equal(normalizeCatalogDetailUrl(value), "");
  }
});

test("前端只保留可直接播放的选集和采集片源内部链接", async () => {
  const { normalizePlaylist } = await import("../public/assets/js/core/normalizers.js");
  const { canonicalCatalogDetailUrl } = await import("../public/assets/js/core/catalog-url.js");
  const { normalizeRecentPlays } = await import("../public/assets/js/core/recent-plays.js");
  const playlist = normalizePlaylist({
    episodes: [
      { number: 1, playUrl: "https://retired.example/play/1" },
      { number: 2, url: "https://media.example/2.m3u8" },
    ],
  });
  assert.deepEqual(playlist.episodes.map((episode) => episode.number), [2]);
  assert.equal(canonicalCatalogDetailUrl("https://retired.example/detail/1"), "");
  assert.equal(canonicalCatalogDetailUrl("/api/vod/9007199254740992.html"), "");
  assert.deepEqual(normalizeRecentPlays([{
    id: "a".repeat(64), detailUrl: "https://retired.example/detail/1",
    dramaName: "旧记录", episodeIndex: 0,
  }]), []);
});

test("最近播放与待看读取过滤外部详情链接且不删除历史行", async () => {
  const { createRecentPlayStore } = require("../src/server/services/recent-play-store");
  const { createWatchlistStore } = require("../src/server/services/watchlist-store");
  for (const createStore of [createRecentPlayStore, createWatchlistStore]) {
    const statements = [];
    const rows = [
      { id: "a".repeat(64), detailUrl: "https://retired.example/detail/1", episodeIndex: 0 },
      { id: "b".repeat(64), detailUrl: "/api/vod/42.html", episodeIndex: 1 },
    ];
    const store = createStore({ pool: { async execute(sql) {
      statements.push(sql);
      return [rows, []];
    } } });
    assert.deepEqual((await store.list()).map((item) => item.detailUrl), ["/api/vod/42.html"]);
    assert.equal(statements.length, 1);
    assert.match(statements[0], /^SELECT/);
  }
});
