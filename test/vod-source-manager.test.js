"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createSourceFetcherConfig,
  createVodSourceManager,
} = require("../src/server/services/vod-source-manager");

const CONFIG = {
  searchOrigin: "https://catalog.example",
  upstreamProxy: "http://127.0.0.1:7891,http://127.0.0.1:7892",
  upstreamHedgeDelayMs: 300,
  upstreamHedgeMaxProxies: 5,
  mihomoSelectorCommand: "/scripts/select.sh",
  mihomoRefreshCommand: "/scripts/refresh.sh",
};

function source(sourceId, overrides = {}) {
  return {
    sourceId,
    name: sourceId.toUpperCase(),
    apiBaseUrl: `https://${sourceId}.example/api.php/provide/vod/`,
    enabled: true,
    priority: 100,
    transportMode: "direct",
    hedgeEnabled: false,
    hedgeDelayMs: 300,
    hedgeMaxProxies: 5,
    publicSearchEnabled: false,
    publicSearchOrigin: "",
    ...overrides,
  };
}

function createMemoryStore(initialItems) {
  let items = initialItems.map((item) => ({ ...item }));
  return {
    async initialize() {},
    async list() {
      return items.map((item) => ({ ...item }));
    },
    async upsert(item) {
      const index = items.findIndex((candidate) => candidate.sourceId === item.sourceId);
      if (index >= 0) {
        items[index] = { ...item };
      } else {
        items.push({ ...item });
      }
      return { ...item };
    },
    async remove(sourceId) {
      const previousLength = items.length;
      items = items.filter((item) => item.sourceId !== sourceId);
      return items.length !== previousLength;
    },
  };
}

test("VOD 来源请求配置会严格隔离直连、单出口代理和竞速代理", () => {
  const direct = createSourceFetcherConfig(CONFIG, source("direct"));
  const singleProxy = createSourceFetcherConfig(CONFIG, source("single", {
    transportMode: "proxy",
    hedgeEnabled: false,
  }));
  const hedgeProxy = createSourceFetcherConfig(CONFIG, source("hedge", {
    transportMode: "proxy",
    hedgeEnabled: true,
    hedgeDelayMs: 180,
    hedgeMaxProxies: 2,
  }));

  assert.equal(direct.upstreamProxyRequired, false);
  assert.equal(direct.upstreamProxy, "");
  assert.equal(direct.mihomoSelectorCommand, "");
  assert.equal(singleProxy.upstreamProxyRequired, true);
  assert.equal(singleProxy.upstreamHedgeMaxProxies, 1);
  assert.equal(hedgeProxy.upstreamHedgeDelayMs, 180);
  assert.equal(hedgeProxy.upstreamHedgeMaxProxies, 2);

  const sourceProxyWhileOriginalIsDirect = createSourceFetcherConfig({
    ...CONFIG,
    upstreamProxy: "",
    vodUpstreamProxy: "http://127.0.0.1:7999",
  }, source("isolated", { transportMode: "proxy" }));
  assert.equal(sourceProxyWhileOriginalIsDirect.upstreamProxy, "http://127.0.0.1:7999");
});

test("动态 VOD 请求直接命中 API 且不改变兜底服务", async () => {
  const vodRequests = [];
  const fallbackCalls = [];
  const manager = createVodSourceManager({
    store: createMemoryStore([source("api")]),
    fallbackService: {
      async search(keyword) {
        fallbackCalls.push(keyword);
        return { results: [{ title: "原站" }] };
      },
    },
    config: CONFIG,
    createFetcher() {
      return {
        async fetchText(rawUrl, options) {
          vodRequests.push([rawUrl, options]);
          return { body: "{}" };
        },
        close() {},
      };
    },
    createService(options) {
      return {
        ownsDetailUrl: () => false,
        ownsPlayUrl: () => false,
        ownsSearchPageUrl: () => false,
        async search() {
          await options.fetchText("https://api.example/vod", { referer: "https://api.example/" });
          return { results: [] };
        },
      };
    },
  });

  await manager.initialize();
  assert.equal((await manager.search("测试")).results[0].title, "原站");
  assert.deepEqual(vodRequests, [[
    "https://api.example/vod",
    { referer: "https://api.example/" },
  ]]);
  assert.deepEqual(fallbackCalls, ["测试"]);
  await manager.close();
});

test("启动时只为启用的动态渠道预建上游 worker", async () => {
  const initialized = [];
  const manager = createVodSourceManager({
    store: createMemoryStore([
      source("enabled", { enabled: true }),
      source("disabled", { enabled: false }),
    ]),
    fallbackService: { async search() { return { results: [] }; } },
    config: CONFIG,
    createFetcher(fetcherConfig) {
      const sourceId = new URL(fetcherConfig.searchOrigin).hostname.split(".")[0];
      return {
        async initialize() {
          initialized.push(sourceId);
        },
        close() {},
      };
    },
    createService() {
      return {
        ownsDetailUrl: () => false,
        ownsPlayUrl: () => false,
        ownsSearchPageUrl: () => false,
      };
    },
  });

  await manager.initialize();
  assert.deepEqual(initialized, ["enabled"]);
  await manager.close();
});

test("VOD 注册表聚合所有启用渠道，禁用后跳过并保留来源标注", async () => {
  const calls = [];
  const closed = [];
  const store = createMemoryStore([
    source("empty", { priority: 10 }),
    source("hit", { priority: 20 }),
  ]);
  const fallbackService = {
    async search(keyword) {
      calls.push(["fallback", keyword]);
      return { results: [{ title: "原站" }] };
    },
  };
  const manager = createVodSourceManager({
    store,
    fallbackService,
    config: CONFIG,
    createFetcher(fetcherConfig) {
      const id = new URL(fetcherConfig.searchOrigin).hostname.split(".")[0];
      return { fetchText() {}, close() { closed.push(id); } };
    },
    createService(options) {
      return {
        ownsDetailUrl: () => false,
        ownsPlayUrl: () => false,
        ownsSearchPageUrl: () => false,
        async search(keyword) {
          calls.push([options.providerId, keyword]);
          return options.providerId === "hit"
            ? {
              results: [
                { title: "命中", detailUrl: "/hit/1" },
                { title: "命中重复", detailUrl: "/hit/1" },
              ],
            }
            : { results: [{ title: "空渠道也有结果", detailUrl: "/empty/1" }] };
        },
      };
    },
  });

  await manager.initialize();
  const aggregated = await manager.search("繁花");
  assert.deepEqual(aggregated.results.map((item) => [item.title, item.channelId, item.channelName]), [
    ["空渠道也有结果", "empty", "EMPTY"],
    ["命中", "hit", "HIT"],
    ["原站", "tskscn", "原片库"],
  ]);
  assert.deepEqual(calls, [["empty", "繁花"], ["hit", "繁花"], ["fallback", "繁花"]]);

  await manager.upsertSource(source("hit", { priority: 20, enabled: false }));
  calls.length = 0;
  const afterDisable = await manager.search("繁花");
  assert.deepEqual(afterDisable.results.map((item) => item.channelId), ["empty", "tskscn"]);
  assert.deepEqual(calls, [["empty", "繁花"], ["fallback", "繁花"]]);
  assert.ok(closed.includes("empty"));
  assert.ok(closed.includes("hit"));
  await manager.close();
});

test("聚合搜索隔离单渠道失败并生成统一分页链接", async () => {
  const calls = [];
  const warnings = [];
  const manager = createVodSourceManager({
    store: createMemoryStore([
      source("broken", { priority: 10 }),
      source("healthy", { priority: 20 }),
    ]),
    fallbackService: {
      async search(keyword, options) {
        calls.push(["fallback", keyword, options.page, options.pageUrl]);
        return {
          results: [{ title: "原站结果", detailUrl: "https://tskscn.com/mobile/ob/1.html" }],
          pagination: { currentPage: 2, totalPages: 4 },
        };
      },
    },
    config: CONFIG,
    logger: { warn(message) { warnings.push(message); } },
    createFetcher() {
      return { fetchText() {}, close() {} };
    },
    createService(options) {
      return {
        ownsDetailUrl: () => false,
        ownsPlayUrl: () => false,
        ownsSearchPageUrl: () => false,
        async search(keyword, searchOptions) {
          calls.push([options.providerId, keyword, searchOptions.page, searchOptions.pageUrl]);
          if (options.providerId === "broken") {
            throw new Error("接口超时");
          }
          return {
            results: [{ title: "动态结果", detailUrl: "/healthy/vod/1.html" }],
            pagination: { currentPage: 2, totalPages: 3 },
          };
        },
      };
    },
  });

  await manager.initialize();
  const result = await manager.search("繁花", {
    page: 2,
    pageUrl: "/all/search?wd=%E7%B9%81%E8%8A%B1&page=2",
  });

  assert.deepEqual(result.results.map((item) => item.title), ["动态结果", "原站结果"]);
  assert.equal(result.results[0].channelName, "HEALTHY");
  assert.equal(result.results[1].channelName, "原片库");
  assert.equal(result.pagination.currentPage, 2);
  assert.equal(result.pagination.totalPages, 4);
  assert.equal(result.pagination.next.url, "/all/search?wd=%E7%B9%81%E8%8A%B1&page=3");
  assert.deepEqual(calls, [
    ["broken", "繁花", 2, ""],
    ["healthy", "繁花", 2, ""],
    ["fallback", "繁花", 2, ""],
  ]);
  assert.match(warnings[0], /BROKEN.*接口超时/);
  await manager.close();
});

test("同剧名聚合各渠道且原片库在组内最后，原片库独有剧名随后追加", async () => {
  const manager = createVodSourceManager({
    store: createMemoryStore([
      source("channel-b", { name: "B 渠道", priority: 10 }),
      source("channel-a", { name: "A 渠道", priority: 20 }),
    ]),
    fallbackService: {
      async search() {
        return {
          results: [
            { title: "剧A", detailUrl: "https://tskscn.com/mobile/ob/1.html" },
            { title: "剧B", detailUrl: "https://tskscn.com/mobile/ob/2.html" },
            { title: "剧C", detailUrl: "https://tskscn.com/mobile/ob/3.html" },
          ],
        };
      },
    },
    config: CONFIG,
    createFetcher() {
      return { fetchText() {}, close() {} };
    },
    createService(options) {
      return {
        ownsDetailUrl: () => false,
        ownsPlayUrl: () => false,
        ownsSearchPageUrl: () => false,
        async search() {
          return {
            results: [{
              title: "剧B",
              detailUrl: `/${options.providerId}/vod/2.html`,
            }],
          };
        },
      };
    },
  });

  await manager.initialize();
  const result = await manager.search("关键词");

  assert.deepEqual(result.results.map((item) => [item.title, item.channelName]), [
    ["剧B", "A 渠道"],
    ["剧B", "B 渠道"],
    ["剧B", "原片库"],
    ["剧A", "原片库"],
    ["剧C", "原片库"],
  ]);
  await manager.close();
});

test("VOD 注册表切换配置时会等待旧快照中的请求完成再关闭请求器", async () => {
  let finishSearch;
  const closed = [];
  const store = createMemoryStore([source("slow")]);
  const manager = createVodSourceManager({
    store,
    fallbackService: { async search() { return { results: [] }; } },
    config: CONFIG,
    createFetcher() {
      const revision = closed.length;
      return { fetchText() {}, close() { closed.push(revision); } };
    },
    createService() {
      return {
        ownsDetailUrl: () => false,
        ownsPlayUrl: () => false,
        ownsSearchPageUrl: () => false,
        search() {
          return new Promise((resolve) => {
            finishSearch = () => resolve({ results: [{ title: "完成" }] });
          });
        },
      };
    },
  });

  await manager.initialize();
  const pendingSearch = manager.search("测试");
  await Promise.resolve();
  await manager.upsertSource(source("slow", { priority: 50 }));
  assert.deepEqual(closed, []);
  let closeSettled = false;
  const closing = manager.close().then(() => {
    closeSettled = true;
  });
  await Promise.resolve();
  assert.equal(closeSettled, false);
  finishSearch();
  assert.equal((await pendingSearch).results[0].title, "完成");
  await closing;
  assert.equal(closed.length, 2);
});
