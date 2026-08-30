"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createPreferredCatalogService } = require("../src/server/services/video-catalog-service");

function createPrimary(overrides = {}) {
  return {
    ownsSearchPageUrl: (url) => String(url).startsWith("/dytt/search?"),
    ownsDetailUrl: (url) => /^\/dytt\/vod\/[1-9]\d*\.html$/.test(String(url)),
    ownsPlayUrl: () => false,
    async search() {
      return { results: [{ title: "DYTT 结果" }] };
    },
    async getDetail(url) {
      return { provider: "dytt", url };
    },
    async importSource(url) {
      return { provider: "dytt", url };
    },
    ...overrides,
  };
}

function createFallback(calls) {
  return {
    async search(...args) {
      calls.push(["search", ...args]);
      return { results: [{ title: "原站结果" }] };
    },
    async getDetail(url) {
      calls.push(["getDetail", url]);
      return { provider: "original", url };
    },
    async importSource(url) {
      calls.push(["importSource", url]);
      return { provider: "original", url };
    },
    async resolveEpisode(url) {
      calls.push(["resolveEpisode", url]);
      return { provider: "original", url };
    },
  };
}

test("组合片库在 DYTT 命中时不请求原站", async () => {
  const calls = [];
  const service = createPreferredCatalogService({
    primaryService: createPrimary(),
    fallbackService: createFallback(calls),
    logger: { warn() {} },
  });

  const result = await service.search("繁花");

  assert.equal(result.results[0].title, "DYTT 结果");
  assert.deepEqual(calls, []);
});

test("组合片库在 DYTT 空结果或失败时回退原站", async () => {
  const emptyCalls = [];
  const emptyService = createPreferredCatalogService({
    primaryService: createPrimary({ async search() { return { results: [] }; } }),
    fallbackService: createFallback(emptyCalls),
    logger: { warn() {} },
  });
  const failedCalls = [];
  const warnings = [];
  const failedService = createPreferredCatalogService({
    primaryService: createPrimary({ async search() { throw new Error("DYTT unavailable"); } }),
    fallbackService: createFallback(failedCalls),
    logger: { warn(message) { warnings.push(message); } },
  });

  assert.equal((await emptyService.search("繁花")).results[0].title, "原站结果");
  assert.equal((await failedService.search("繁花")).results[0].title, "原站结果");
  assert.equal(emptyCalls[0][0], "search");
  assert.equal(failedCalls[0][0], "search");
  assert.match(warnings[0], /回退原片库/);
});

test("演员关键词在 DYTT 无结果时由原站演员搜索返回", async () => {
  const calls = [];
  const fallback = createFallback(calls);
  fallback.search = async (keyword) => {
    calls.push(["search", keyword]);
    return {
      results: [{
        title: "演员命中影片",
        actors: "演员甲 / 邱以太",
        cover: "https://img.example/actor-result.webp",
        desc: "演员搜索结果简介",
      }],
    };
  };
  const service = createPreferredCatalogService({
    primaryService: createPrimary({ async search() { return { results: [] }; } }),
    fallbackService: fallback,
    logger: { warn() {} },
  });

  const result = await service.search("邱以太");

  assert.equal(result.results[0].actors, "演员甲 / 邱以太");
  assert.equal(result.results[0].cover, "https://img.example/actor-result.webp");
  assert.deepEqual(calls, [["search", "邱以太"]]);
});

test("组合片库的分页和详情始终按内部 URL 路由", async () => {
  const calls = [];
  const primaryCalls = [];
  const primary = createPrimary({
    async search(...args) {
      primaryCalls.push(["search", ...args]);
      return { results: [{ title: "DYTT 分页" }] };
    },
    async getDetail(url) {
      primaryCalls.push(["getDetail", url]);
      return { provider: "dytt" };
    },
    async importSource(url) {
      primaryCalls.push(["importSource", url]);
      return { provider: "dytt" };
    },
  });
  const service = createPreferredCatalogService({
    primaryService: primary,
    fallbackService: createFallback(calls),
    logger: { warn() {} },
  });
  const dyttPage = "/dytt/search?wd=x&page=2";
  const originalPage = "https://tskscn.com/mobile/search/---2.html?wd=x";
  const dyttDetail = "/dytt/vod/1.html";
  const originalDetail = "https://tskscn.com/mobile/ob/1.html";

  await service.search("x", { page: 2, pageUrl: dyttPage });
  await service.search("x", { page: 2, pageUrl: originalPage });
  assert.equal((await service.getDetail(dyttDetail)).provider, "dytt");
  assert.equal((await service.getDetail(originalDetail)).provider, "original");
  assert.equal((await service.importSource(dyttDetail)).provider, "dytt");
  assert.equal((await service.resolveEpisode("https://tskscn.com/mobile/play/1-1-1.html")).provider, "original");

  assert.deepEqual(primaryCalls.map((call) => call[0]), ["search", "getDetail", "importSource"]);
  assert.deepEqual(calls.map((call) => call[0]), ["search", "getDetail", "resolveEpisode"]);
});
