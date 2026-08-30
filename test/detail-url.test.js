"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  convertLegacyVodDetailUrl,
  normalizeCatalogDetailUrl,
  parseInternalVodDetailRoute,
} = require("../src/server/utils/detail-url");

const SEARCH_ORIGIN = "https://tskscn.com";

test("动态 VOD 详情路由只接受无查询参数的内部相对地址", () => {
  assert.deepEqual(parseInternalVodDetailRoute("/gs/vod/44327.html"), {
    route: "/gs/vod/44327.html",
    providerId: "gs",
    vodId: 44327,
  });
  assert.equal(parseInternalVodDetailRoute("//gs/vod/44327.html"), null);
  assert.equal(parseInternalVodDetailRoute("/gs/vod/44327.html?source=x"), null);
  assert.equal(parseInternalVodDetailRoute("/GS/vod/44327.html"), null);
});

test("片库详情地址保留内部路由与原站绝对地址，拒绝旧动态绝对地址", () => {
  assert.equal(
    normalizeCatalogDetailUrl("/gs/vod/44327.html", SEARCH_ORIGIN),
    "/gs/vod/44327.html",
  );
  assert.equal(
    normalizeCatalogDetailUrl(`${SEARCH_ORIGIN}/mobile/ob/101.html#episode`, SEARCH_ORIGIN),
    `${SEARCH_ORIGIN}/mobile/ob/101.html`,
  );
  assert.equal(
    normalizeCatalogDetailUrl(`${SEARCH_ORIGIN}/gs/vod/44327.html`, SEARCH_ORIGIN),
    "",
  );
  assert.equal(
    normalizeCatalogDetailUrl("https://evil.example/mobile/ob/101.html", SEARCH_ORIGIN),
    "",
  );
});

test("迁移转换仅识别同源且无查询片段的旧动态绝对地址", () => {
  assert.equal(
    convertLegacyVodDetailUrl(`${SEARCH_ORIGIN}/gs/vod/44327.html`, SEARCH_ORIGIN),
    "/gs/vod/44327.html",
  );
  assert.equal(
    convertLegacyVodDetailUrl(`${SEARCH_ORIGIN}/mobile/ob/101.html`, SEARCH_ORIGIN),
    "",
  );
  assert.equal(
    convertLegacyVodDetailUrl(`${SEARCH_ORIGIN}/gs/vod/44327.html?x=1`, SEARCH_ORIGIN),
    "",
  );
});
