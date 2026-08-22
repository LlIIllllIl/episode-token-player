"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

test("HLS 播放限制为两分钟前向缓冲并在离开页面时销毁", async () => {
  const [hlsSource, playerSource, uiSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/services/hls-playback.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/views/player-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/views/ui-view.js"), "utf8"),
  ]);

  assert.match(hlsSource, /backBufferLength: 30/);
  assert.match(hlsSource, /maxBufferLength: 120/);
  assert.match(hlsSource, /maxMaxBufferLength: 120/);
  assert.match(hlsSource, /maxBufferSize: 128 \* 1024 \* 1024/);
  assert.match(hlsSource, /hls\.destroy\(\)/);
  assert.match(playerSource, /getHlsMediaUrl\(episode\)/);
  assert.match(playerSource, /useHlsVideo\(dom, hlsMediaUrl/);
  assert.match(uiSource, /destroyHlsPlayback\(dom\.player\)/);
});
