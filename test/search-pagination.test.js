"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createTskscnService, parseSearchPage } = require("../src/server/services/tskscn-service");

const SEARCH_ORIGIN = "https://tskscn.com";
const PAGE_TWO_URL = `${SEARCH_ORIGIN}/mobile/search/----------2---.html?wd=%E7%B9%81%E8%8A%B1`;

function createSearchHtml() {
  return `
    <div class="hl-item-div">
      <div class="hl-item-title"><a href="/mobile/ob/101.html" title="《繁花》电视剧高清完整版在线观看 - 星空影院">繁花</a></div>
      <a class="hl-item-thumb" data-original="/upload/fanhua.jpg"></a>
      <p class="hl-item-sub">剧情 / 2023</p>
    </div>
    <div class="hl-page-wrap">
      <ul class="hl-page">
        <li><a href="/mobile/search/-------------.html?wd=%E7%B9%81%E8%8A%B1">上一页</a></li>
        <li><a href="/mobile/search/-------------.html?wd=%E7%B9%81%E8%8A%B1">1</a></li>
        <li class="active"><span>2</span></li>
        <li><a href="/mobile/search/----------3---.html?wd=%E7%B9%81%E8%8A%B1">3</a></li>
        <li><a href="/mobile/search/----------3---.html?wd=%E7%B9%81%E8%8A%B1">下一页</a></li>
        <li><a href="https://evil.example/mobile/search/----------4---.html?wd=x">4</a></li>
      </ul>
    </div>
  `;
}

function createService(fetchText) {
  return createTskscnService({
    searchOrigin: SEARCH_ORIGIN,
    defaultParsePlayer: "https://player.example/?url=",
    fetchText,
    searchRequestTimeoutMs: 1000,
    searchRetryLimit: 0,
    searchCacheTtlMs: 60000,
    detailCacheTtlMs: 60000,
    detailRequestTimeoutMs: 1000,
    detailRetryLimit: 0,
    resolveCacheTtlMs: 60000,
    resolveRequestTimeoutMs: 1000,
    resolveRetryLimit: 0,
  });
}

test("搜索页解析结果与分页导航", () => {
  const page = parseSearchPage(createSearchHtml(), SEARCH_ORIGIN, 2);

  assert.equal(page.results.length, 1);
  assert.equal(page.results[0].title, "繁花");
  assert.equal(page.pagination.currentPage, 2);
  assert.equal(page.pagination.totalPages, 3);
  assert.deepEqual(
    page.pagination.pages.map(({ page: number, current }) => [number, current]),
    [
      [1, false],
      [2, true],
      [3, false],
    ],
  );
  assert.equal(page.pagination.previous.page, 1);
  assert.equal(page.pagination.next.page, 3);
  assert.ok(page.pagination.pages.filter((item) => item.url).every((item) => item.url.startsWith(SEARCH_ORIGIN)));
  assert.equal(page.pagination.pages.some((item) => item.page === 4), false);
});

test("翻页搜索使用已校验的上游链接和独立缓存", async () => {
  const requests = [];
  const service = createService(async (url, options) => {
    requests.push({ url, options });
    return { body: createSearchHtml(), finalUrl: url, upstreamProxy: "direct" };
  });

  const first = await service.search("繁花");
  const second = await service.search("繁花", { page: 2, pageUrl: PAGE_TWO_URL });
  await service.search("繁花", { page: 2, pageUrl: PAGE_TWO_URL });

  assert.equal(first.pagination.currentPage, 2);
  assert.equal(second.pagination.currentPage, 2);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, PAGE_TWO_URL);
  assert.match(requests[1].options.referer, /\/mobile\/search\//);
});

test("聚合翻页没有上游链接时按页码生成原站搜索地址", async () => {
  const requests = [];
  const service = createService(async (url) => {
    requests.push(url);
    return { body: createSearchHtml(), finalUrl: url, upstreamProxy: "direct" };
  });

  await service.search("繁花", { page: 2 });

  assert.equal(requests[0], `${SEARCH_ORIGIN}/mobile/search/----------2---.html?wd=%E7%B9%81%E8%8A%B1&submit=`);
});

test("翻页搜索拒绝跨域和非搜索路径", async () => {
  const service = createService(async () => {
    throw new Error("不应发起请求");
  });

  await assert.rejects(
    service.search("繁花", { page: 2, pageUrl: "https://evil.example/mobile/search/----------2---.html" }),
    /只允许/,
  );
  await assert.rejects(
    service.search("繁花", { page: 2, pageUrl: `${SEARCH_ORIGIN}/mobile/ob/101.html` }),
    /只允许/,
  );
});

test("导入播放源优先使用列表页携带的真实剧名", async () => {
  const detailUrl = `${SEARCH_ORIGIN}/mobile/ob/101.html`;
  const service = createService(async () => ({
    body: `
      <title>《错误的详情页标题》电影高清完整版在线观看 - 星空影院</title>
      <a href="/mobile/play/101-1-1.html">第1集</a>
    `,
    finalUrl: detailUrl,
    upstreamProxy: "direct",
  }));

  const imported = await service.importSource(detailUrl, "1", "《繁花》");

  assert.equal(imported.dramaName, "繁花");
  assert.equal(imported.episodePanelTitle, "繁花 · 播放1");
  assert.equal(imported.episodes.length, 1);
});
