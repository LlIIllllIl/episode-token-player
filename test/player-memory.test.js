"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

test("统一播放器复用 HLS 缓冲配置并在离开页面时清理", async () => {
  const [hlsSource, playerSource, unifiedSource, uiSource, templateSource, indexSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/services/hls-playback.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/views/player-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/services/unified-media-player.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/views/ui-view.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/templates/player-template.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/index.html"), "utf8"),
  ]);

  assert.match(hlsSource, /backBufferLength: 30/);
  assert.match(hlsSource, /maxBufferLength: 120/);
  assert.match(hlsSource, /maxMaxBufferLength: 120/);
  assert.match(hlsSource, /maxBufferSize: 128 \* 1024 \* 1024/);
  assert.match(hlsSource, /export const HLS_CONSTRUCTOR = Hls/);
  assert.match(unifiedSource, /provider\.library = HLS_CONSTRUCTOR/);
  assert.match(unifiedSource, /provider\.config = \{ \.\.\.HLS_BUFFER_CONFIG \}/);
  assert.match(unifiedSource, /createHlsSeekRecoveryMonitor\(\{/);
  assert.match(unifiedSource, /forceReloadMediaSource\(player, \{/);
  assert.match(unifiedSource, /addEventListener\("hls-instance", handleHlsInstance\)/);
  assert.match(unifiedSource, /controller\.monitor\.deactivate\(\)/);
  assert.match(unifiedSource, /controller\.monitor\.dispose\(\)/);
  assert.match(unifiedSource, /controller\.hlsInstance\?\.stopLoad\?\.\(\)/);
  assert.match(unifiedSource, /controller\.hlsInstance\.startLoad\(time\)/);
  assert.match(unifiedSource, /Play: "播放"/);
  assert.match(unifiedSource, /applyPlayerTranslations\(player\)/);
  assert.doesNotMatch(unifiedSource, /player\.provider(?:\?|\.)\.destroy/);
  assert.match(unifiedSource, /player\.src = ""/);
  assert.match(playerSource, /showUnifiedPlaybackSurface\(dom\)/);
  assert.match(playerSource, /getHlsMediaUrl\(episode\)/);
  assert.match(playerSource, /useUnifiedVideo\(dom, directVideoUrl/);
  assert.match(playerSource, /clearUnifiedMediaSource\(dom\.player\);\s*onPlaybackError\?\.\(payload\)/);
  assert.match(uiSource, /clearUnifiedMediaSource\(dom\.player\)/);
  const playerImport = playerSource.match(/unified-media-player\.js\?v=([^";]+)/)?.[1];
  const uiImport = uiSource.match(/unified-media-player\.js\?v=([^";]+)/)?.[1];
  assert.equal(playerImport, uiImport);
  assert.match(templateSource, /<media-player[\s\S]*<media-provider>/);
  assert.match(indexSource, /<script type="importmap">[\s\S]*"fscreen"/);
  assert.match(indexSource, /"lit-html\/"/);
  assert.match(indexSource, /"@floating-ui\/utils\/dom"/);
  assert.match(indexSource, /vidstack-1\.15\.6\/default\/layouts\/video\.css/);
});
