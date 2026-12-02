"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { importTs } = require("./helpers/import-ts");

test("DYTT M3U8 播放失败时选择电影天堂云作为兜底", async () => {
  const { findDyttCloudFallback } = await importTs("src/client/media/playbackFallback.ts");

  const fallback = findDyttCloudFallback({
    detailUrl: "/dytt/vod/83819.html",
    currentSourceId: "dyttm3u8",
    sources: [
      { sourceId: "dyttm3u8", sourceName: "电影天堂 M3U8", count: 7 },
      { sourceId: "dytt", sourceName: "电影天堂云", count: 7 },
    ],
  });

  assert.equal(fallback?.sourceId, "dytt");
  assert.equal(
    findDyttCloudFallback({
      detailUrl: "/other/vod/83819.html",
      currentSourceId: "dyttm3u8",
      sources: [{ sourceId: "dytt", sourceName: "电影天堂云", count: 7 }],
    }),
    null,
  );
  assert.equal(
    findDyttCloudFallback({
      detailUrl: "/dytt/vod/83819.html",
      currentSourceId: "dytt",
      sources: [{ sourceId: "dytt", sourceName: "电影天堂云", count: 7 }],
    }),
    null,
  );
  assert.equal(
    findDyttCloudFallback({
      detailUrl: "https://api.example/dytt/vod/83819.html",
      currentSourceId: "dyttm3u8",
      sources: [{ sourceId: "dytt", sourceName: "电影天堂云", count: 7 }],
    }),
    null,
  );
});

test("跨播放源切集优先按集号匹配而不是沿用旧下标", async () => {
  const { findMatchingEpisodeIndex } = await importTs("src/client/media/playbackFallback.ts");
  const episodes = [
    { number: 2, title: "第 02 集" },
    { number: 1, title: "第 01 集" },
    { number: 4, title: "第 04 集" },
  ];

  assert.equal(
    findMatchingEpisodeIndex(episodes, { index: 3, number: 4, title: "第04集" }),
    2,
  );
  assert.equal(
    findMatchingEpisodeIndex(
      [{ number: 1, title: "上篇" }, { number: 1, title: "下篇" }],
      { index: 1, number: 1, title: "下篇" },
    ),
    1,
  );
  assert.equal(
    findMatchingEpisodeIndex([{ number: 1, title: "第 01 集" }], {
      index: 3,
      number: 4,
      title: "第 04 集",
    }),
    -1,
  );
});
