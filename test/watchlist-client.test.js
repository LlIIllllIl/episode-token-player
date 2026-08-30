"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

const ITEM = {
  id: "a".repeat(64),
  detailUrl: "https://tskscn.com/mobile/ob/101.html#episode",
  dramaName: "繁花",
  updatedAt: 10,
};

test("前端待看模型会规范化、去重并把最新条目置顶", async () => {
  const {
    canonicalWatchlistUrl,
    findWatchlistItem,
    mergeWatchlistItem,
    normalizeWatchlistItems,
  } = await import("../public/assets/js/core/watchlist.js");
  const second = {
    ...ITEM,
    id: "b".repeat(64),
    detailUrl: "https://tskscn.com/mobile/ob/102.html",
    dramaName: "漫长的季节",
    updatedAt: 20,
  };
  const sameDramaFromNewUrl = {
    ...ITEM,
    id: "c".repeat(64),
    detailUrl: "https://tskscn.com/mobile/ob/103.html",
    updatedAt: 30,
  };

  const normalized = normalizeWatchlistItems([ITEM, second, sameDramaFromNewUrl, { broken: true }]);
  assert.deepEqual(normalized.map((item) => item.id), [sameDramaFromNewUrl.id, second.id]);
  assert.equal(canonicalWatchlistUrl(`${ITEM.detailUrl}#other`), "https://tskscn.com/mobile/ob/101.html");
  assert.equal(canonicalWatchlistUrl("/gs/vod/44327.html"), "/gs/vod/44327.html");
  assert.equal(canonicalWatchlistUrl("/gs/vod/44327.html?source=other"), "");
  assert.equal(canonicalWatchlistUrl("https://tskscn.com/gs/vod/44327.html"), "");
  assert.equal(findWatchlistItem(normalized, ITEM.detailUrl), null);
  assert.equal(findWatchlistItem(normalized, sameDramaFromNewUrl.detailUrl)?.dramaName, "繁花");

  const merged = mergeWatchlistItem(normalized, { ...second, dramaName: "新剧", updatedAt: 40 });
  assert.deepEqual(merged.map((item) => item.id), [second.id, sameDramaFromNewUrl.id]);
  assert.equal(merged[0].dramaName, "新剧");
});

test("待看 UI 使用独立按钮和 API 路径，避免结果卡片嵌套按钮", async () => {
  const [searchSource, templateSource, playerTemplateSource, uiSource, appSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/views/search-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/templates/search-template.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/templates/player-template.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/views/ui-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
  ]);

  assert.match(searchSource, /article\.className = "result-item"/);
  assert.match(searchSource, /className = "result-play"/);
  assert.match(searchSource, /result-watchlist-toggle/);
  assert.match(templateSource, /id="librarySection"/);
  assert.match(templateSource, /id="watchlistTab"/);
  assert.match(templateSource, /id="watchlistSection"/);
  assert.match(playerTemplateSource, /id="watchlistButton"/);
  assert.match(uiSource, /\.result-item button, \.source-switch/);
  assert.match(appSource, /apiRequest\("\/api\/watchlist"/);
  assert.match(appSource, /apiRequest\(`\/api\/watchlist\/\$\{encodeURIComponent/);
});
