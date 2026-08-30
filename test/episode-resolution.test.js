"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("已有旧播放地址的选集仍通过播放页重新解析", async () => {
  const { resolveEpisodePlayback } = await import(
    "../public/assets/js/core/episode-resolution.js"
  );
  const calls = [];
  const currentEpisode = {
    index: 1,
    number: 2,
    title: "第 02 集",
    playUrl: "https://tskscn.com/mobile/play/1-5-2.html",
    mediaUrl: "https://media.example/old.m3u8",
    url: "https://player.example/?url=old",
    resolved: true,
  };

  const result = await resolveEpisodePlayback(currentEpisode, async (playUrl) => {
    calls.push(playUrl);
    return {
      playUrl,
      mediaUrl: "https://media.example/new.m3u8",
      url: "https://player.example/?url=new",
      resolved: true,
    };
  });

  assert.deepEqual(calls, [currentEpisode.playUrl]);
  assert.equal(result.didResolve, true);
  assert.equal(result.episode.url, "https://player.example/?url=new");
  assert.equal(result.episode.mediaUrl, "https://media.example/new.m3u8");
  assert.notEqual(result.episode, currentEpisode);
});

test("没有播放页地址的直链选集继续直接播放", async () => {
  const { resolveEpisodePlayback } = await import(
    "../public/assets/js/core/episode-resolution.js"
  );
  const currentEpisode = {
    url: "https://media.example/direct.mp4",
    playUrl: "",
    resolved: true,
  };
  let requested = false;

  const result = await resolveEpisodePlayback(currentEpisode, async () => {
    requested = true;
    return {};
  });

  assert.equal(requested, false);
  assert.equal(result.didResolve, false);
  assert.equal(result.episode, currentEpisode);
});

test("既没有播放页也没有直链的选集会明确报错", async () => {
  const { resolveEpisodePlayback } = await import(
    "../public/assets/js/core/episode-resolution.js"
  );

  await assert.rejects(
    resolveEpisodePlayback({ playUrl: "", url: "" }, async () => ({})),
    /本集缺少播放页地址/,
  );
});
