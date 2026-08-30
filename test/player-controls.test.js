"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

test("播放器不暴露快捷切集控制并保留可访问的选集语义", async () => {
  const [templateSource, appSource, viewSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/templates/player-template.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/views/player-view.js"), "utf8"),
  ]);

  assert.doesNotMatch(templateSource, /id="(?:prev|next)Button"/);
  assert.doesNotMatch(templateSource, /aria-keyshortcuts=/);
  assert.match(templateSource, /id="playerSourceList"[^>]*role="tablist"/);
  assert.match(templateSource, /id="episodeList"[^>]*role="listbox"/);
  assert.match(templateSource, /id="playerStatus"[^>]*aria-live="polite"/);
  assert.match(templateSource, /<media-player[\s\S]*<media-video-layout>/);
  assert.doesNotMatch(templateSource, /<media-player\b[^>]*\scontrols(?:\s|=)[^>]*>/);
  assert.doesNotMatch(appSource, /handlePlayerKeydown|playPrev|playNext/);
  assert.match(viewSource, /button\.setAttribute\("role", "option"\)/);
  assert.match(viewSource, /button\.setAttribute\("aria-selected", String\(isActive\)\)/);
  assert.match(viewSource, /button\.setAttribute\("role", "tab"\)/);
  assert.match(viewSource, /onPlaybackError\?\.\(payload\)/);
  assert.match(viewSource, /clearUnifiedMediaSource\(dom\.player\);\s*onPlaybackError/);
  assert.match(appSource, /findDyttCloudFallback\(/);
  assert.match(appSource, /handlePlaybackError/);
  assert.match(appSource, /error\?\.code === "HLS_SEEK_STALL"/);
  assert.match(appSource, /播放地址可能已失效，请切换播放源或重新选择本集/);
});
