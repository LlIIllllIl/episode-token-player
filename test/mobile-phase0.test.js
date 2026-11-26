"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

const PUBLIC_DIR = path.join(__dirname, "../public");

test("Phase 0: 吉祥物移动端图片显著瘦身", async () => {
  const decorDir = path.join(PUBLIC_DIR, "assets/img/decor");
  const [sulongSm, pangbaoSm, sulongLg, pangbaoLg] = await Promise.all([
    fs.stat(path.join(decorDir, "sulong-mascot-v3-sm.webp")),
    fs.stat(path.join(decorDir, "pangbao-mascot-v4-sm.webp")),
    fs.stat(path.join(decorDir, "sulong-mascot-v3.webp")),
    fs.stat(path.join(decorDir, "pangbao-mascot-v4.webp")),
  ]);

  assert.ok(sulongSm.size < 25 * 1024, `素龙移动端小图过大：${sulongSm.size}B`);
  assert.ok(pangbaoSm.size < 25 * 1024, `胖宝移动端小图过大：${pangbaoSm.size}B`);
  assert.ok(sulongLg.size < 60 * 1024, `素龙高清图过大：${sulongLg.size}B`);
  assert.ok(pangbaoLg.size < 60 * 1024, `胖宝高清图过大：${pangbaoLg.size}B`);
});

test("Phase 0 (B1): 最近播放进度条通过 --progress-width 控制真实进度而非写死 100%", async () => {
  const [recentViewSource, immersiveCss] = await Promise.all([
    fs.readFile(path.join(PUBLIC_DIR, "assets/js/views/recent-view.js"), "utf8"),
    fs.readFile(path.join(PUBLIC_DIR, "assets/css/immersive.css"), "utf8"),
  ]);

  assert.match(recentViewSource, /progressBar\.style\.setProperty\("--progress-width"/);
  assert.doesNotMatch(recentViewSource, /progressBar\.style\.width\s*=/);
  assert.match(immersiveCss, /\.recent-progress-bar::before\s*\{[\s\S]*?width:\s*var\(--progress-width,\s*0%\)/);
});

test("Phase 0 (B2/B3): 连播倒计时与续播弹窗 DOM 结构与样式类对齐", async () => {
  const [countdownSource, resumeSource] = await Promise.all([
    fs.readFile(path.join(PUBLIC_DIR, "assets/js/features/autoplay-countdown.js"), "utf8"),
    fs.readFile(path.join(PUBLIC_DIR, "assets/js/features/resume-prompt.js"), "utf8"),
  ]);

  assert.match(countdownSource, /autoplay-countdown-content/);
  assert.match(countdownSource, /autoplay-countdown-ring/);
  assert.match(countdownSource, /autoplay-countdown-number/);
  assert.match(countdownSource, /autoplay-countdown-actions/);
  assert.match(countdownSource, /autoplay-countdown-play/);
  assert.match(resumeSource, /title\.className\s*=\s*"resume-prompt-title"/);
});

test("Phase 0 (B4/B5/B6/B7): app.js 正确接线虚拟选集刷新、骨架屏、Vidstack 手势链并移除失效横屏全屏", async () => {
  const [appSource, enhancementsCss] = await Promise.all([
    fs.readFile(path.join(PUBLIC_DIR, "assets/js/app.js"), "utf8"),
    fs.readFile(path.join(PUBLIC_DIR, "assets/css/enhancements.css"), "utf8"),
  ]);

  assert.match(appSource, /refreshEpisodeLayout\(dom,\s*\{\s*reveal:\s*true\s*\}\)/);
  assert.match(appSource, /renderSearchLoading\(dom,/);
  assert.doesNotMatch(appSource, /addEventListener\("orientationchange"/);

  const gestureBlock = appSource.slice(
    appSource.indexOf("mountTouchGestures("),
    appSource.indexOf("playEpisode(state.currentIndex", appSource.indexOf("mountTouchGestures(")),
  );
  assert.ok(gestureBlock);
  assert.doesNotMatch(gestureBlock, /onSeek:/, "不应覆写 onSeek 绕过 Vidstack remoteControl.seek 恢复链");

  assert.doesNotMatch(enhancementsCss, /\.episode-drawer\s*\{\s*display:\s*none;/);
});

test("Phase 0 (B8): storage.js 在存储不可用/超限时安全降级不抛错", async () => {
  const originalStorage = globalThis.localStorage;
  globalThis.localStorage = {
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); },
    removeItem() { throw new Error("SecurityError"); },
  };

  try {
    const storage = await import(`../public/assets/js/services/storage.js?test=${Date.now()}`);
    assert.doesNotThrow(() => storage.saveToken("demo"));
    assert.doesNotThrow(() => storage.saveCurrentEpisode(3));
    assert.doesNotThrow(() => storage.savePlaylist({ dramaName: "测试", episodes: [] }));
    assert.doesNotThrow(() => storage.saveSourceDetail({ detailUrl: "/a", sources: [] }));
    assert.doesNotThrow(() => storage.clearPlaybackCache());
    assert.equal(storage.restorePlaylist(), null);
    assert.equal(storage.restoreSourceDetail("x"), null);
  } finally {
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
  }
});

test("Phase 0: HLS 缓冲策略按桌面/移动端/省流模式自适应分级", async () => {
  const {
    HLS_BUFFER_CONFIG,
    HLS_MOBILE_BUFFER_CONFIG,
    HLS_SAVE_DATA_BUFFER_CONFIG,
    getHlsBufferConfig,
  } = await import("../public/assets/js/services/hls-playback.js");

  const desktop = getHlsBufferConfig({
    innerWidth: 1440,
    matchMedia: () => ({ matches: false }),
    navigator: {},
  });
  assert.equal(desktop.maxBufferLength, HLS_BUFFER_CONFIG.maxBufferLength);
  assert.equal(desktop.maxBufferSize, HLS_BUFFER_CONFIG.maxBufferSize);

  const mobile = getHlsBufferConfig({
    innerWidth: 390,
    matchMedia: (query) => ({ matches: query.includes("coarse") }),
    navigator: {},
  });
  assert.equal(mobile.maxBufferLength, HLS_MOBILE_BUFFER_CONFIG.maxBufferLength);
  assert.equal(mobile.maxBufferSize, HLS_MOBILE_BUFFER_CONFIG.maxBufferSize);

  const saveData = getHlsBufferConfig({
    innerWidth: 1440,
    matchMedia: () => ({ matches: false }),
    navigator: { connection: { saveData: true } },
  });
  assert.equal(saveData.maxBufferLength, HLS_SAVE_DATA_BUFFER_CONFIG.maxBufferLength);
  assert.equal(saveData.maxBufferSize, HLS_SAVE_DATA_BUFFER_CONFIG.maxBufferSize);
});
