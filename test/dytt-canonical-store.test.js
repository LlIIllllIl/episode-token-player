"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { normalizeRecentPlay } = require("../src/server/services/recent-play-store");
const { normalizeWatchlistItem } = require("../src/server/services/watchlist-store");

const SEARCH_ORIGIN = "https://tskscn.com";
const DETAIL_URL = "/dytt/vod/83819.html";

test("动态 VOD 内部详情路由可写入最近播放和待看清单", () => {
  const recent = normalizeRecentPlay({
    detailUrl: DETAIL_URL,
    dramaName: "测试剧",
    sourceId: "dyttm3u8",
    episodeIndex: 0,
    episodeNumber: 1,
    episodeTitle: "第1集",
  }, SEARCH_ORIGIN);
  const watchlist = normalizeWatchlistItem({
    detailUrl: DETAIL_URL,
    dramaName: "测试剧",
    cover: "https://img.example/cover.webp",
  }, SEARCH_ORIGIN);

  assert.equal(recent.detailUrl, DETAIL_URL);
  assert.equal(recent.sourceId, "dyttm3u8");
  assert.equal(watchlist.detailUrl, DETAIL_URL);
  assert.equal(recent.id, watchlist.id);

  assert.throws(
    () => normalizeRecentPlay({ ...recent, detailUrl: `${SEARCH_ORIGIN}${DETAIL_URL}` }, SEARCH_ORIGIN),
    /不属于允许的片库/,
  );
  assert.throws(
    () => normalizeWatchlistItem({ ...watchlist, detailUrl: `${SEARCH_ORIGIN}${DETAIL_URL}` }, SEARCH_ORIGIN),
    /不属于允许的片库/,
  );
});
