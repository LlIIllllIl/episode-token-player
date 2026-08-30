"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

test("片源管理抽屉提供动态 CRUD 与来源级请求策略控件", async () => {
  const { createSearchTemplate, createVodSourceDrawerTemplate } = await import(
    "../public/assets/js/templates/search-template.js"
  );
  const [searchTemplate, drawerTemplate, featureSource, styleSource] = await Promise.all([
    createSearchTemplate(),
    createVodSourceDrawerTemplate(),
    fs.readFile(path.join(__dirname, "../public/assets/js/features/vod-source-drawer.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/css/search.css"), "utf8"),
  ]);

  assert.match(searchTemplate, /id="openVodSourcesButton"/);
  assert.match(searchTemplate, /aria-controls="vodSourceDrawer"/);
  assert.match(drawerTemplate, /id="vodSourceDrawerPanel"/);
  assert.match(drawerTemplate, /role="dialog"/);
  assert.match(drawerTemplate, /name="transportMode"[^>]+value="direct"/);
  assert.match(drawerTemplate, /name="transportMode"[^>]+value="proxy"/);
  assert.match(drawerTemplate, /id="vodSourceHedgeEnabled"/);
  assert.match(drawerTemplate, /id="vodSourcePublicSearchEnabled"/);
  assert.match(featureSource, /apiRequest\("\/api\/vod-sources"/);
  assert.match(featureSource, /method: "DELETE"/);
  assert.doesNotMatch(featureSource, /\.innerHTML\s*=/);
  assert.match(styleSource, /\.vod-source-drawer-panel[\s\S]*width: min\(100%, 620px\)/);
  assert.match(styleSource, /\.vod-source-segmented input:checked \+ span/);
});

test("片源列表只在管理抽屉打开后加载", async () => {
  const source = await fs.readFile(
    path.join(__dirname, "../public/assets/js/features/vod-source-drawer.js"),
    "utf8",
  );
  const openStart = source.indexOf("function open()");
  const resetStart = source.indexOf("function reset()", openStart);
  const openSource = source.slice(openStart, resetStart);

  assert.match(openSource, /void loadSources\(\)/);
  assert.equal(Array.from(source.matchAll(/loadSources\(\)/g)).length, 2);
});
