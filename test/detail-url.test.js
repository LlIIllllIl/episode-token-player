"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  normalizeCatalogDetailUrl,
  parseInternalVodDetailRoute,
} = require("../src/server/utils/detail-url");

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

test("片库详情地址仅接受内部采集路由", () => {
  assert.equal(
    normalizeCatalogDetailUrl("/gs/vod/44327.html"),
    "/gs/vod/44327.html",
  );
  assert.equal(
    normalizeCatalogDetailUrl("https://catalog.example/detail/101.html#episode"),
    "",
  );
  assert.equal(
    normalizeCatalogDetailUrl("https://catalog.example/gs/vod/44327.html"),
    "",
  );
  assert.equal(
    normalizeCatalogDetailUrl("https://evil.example/detail/101.html"),
    "",
  );
});
