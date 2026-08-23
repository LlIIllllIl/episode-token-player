"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

test("播放器暴露上下集快捷键和可访问的选集语义", async () => {
  const [templateSource, appSource, viewSource] = await Promise.all([
    fs.readFile(path.join(__dirname, "../public/assets/js/templates/player-template.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/app.js"), "utf8"),
    fs.readFile(path.join(__dirname, "../public/assets/js/views/player-view.js"), "utf8"),
  ]);

  assert.match(templateSource, /id="prevButton"[\s\S]*aria-keyshortcuts="ArrowLeft \["/);
  assert.match(templateSource, /id="nextButton"[\s\S]*aria-keyshortcuts="ArrowRight \]"/);
  assert.match(templateSource, /id="playerSourceList"[^>]*role="tablist"/);
  assert.match(templateSource, /id="episodeList"[^>]*role="listbox"/);
  assert.match(templateSource, /id="playerStatus"[^>]*aria-live="polite"/);
  assert.match(templateSource, /<media-player[\s\S]*<media-video-layout>/);
  assert.match(appSource, /window\.addEventListener\("keydown", handlePlayerKeydown\)/);
  assert.match(appSource, /ArrowLeft: playPrev/);
  assert.match(appSource, /ArrowRight: playNext/);
  assert.match(appSource, /Home: \(\) => playEpisode\(0, true\)/);
  assert.match(appSource, /End: \(\) => playEpisode\(Math\.max\(state\.episodes\.length - 1, 0\), true\)/);
  assert.match(appSource, /dom\.player\.contains\(targetNode\)/);
  assert.match(viewSource, /button\.setAttribute\("role", "option"\)/);
  assert.match(viewSource, /button\.setAttribute\("aria-selected", String\(isActive\)\)/);
  assert.match(viewSource, /button\.setAttribute\("role", "tab"\)/);
});
