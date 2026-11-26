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
  // hls.js 默认 frontBufferFlushThreshold 为 Infinity，往回 seek 后前方旧缓冲
  // 永不回收；实际阈值取 max(maxBufferLength, 本值)，故与前向深度对齐即可封顶。
  assert.match(hlsSource, /frontBufferFlushThreshold: 120/);
  assert.match(hlsSource, /HLS_MOBILE_BUFFER_CONFIG/);
  assert.match(hlsSource, /HLS_SAVE_DATA_BUFFER_CONFIG/);
  assert.match(hlsSource, /export function getHlsBufferConfig/);
  assert.match(hlsSource, /export const HLS_CONSTRUCTOR = Hls/);
  assert.match(unifiedSource, /provider\.library = HLS_CONSTRUCTOR/);
  assert.match(unifiedSource, /provider\.config = getHlsBufferConfig\(\)/);
  assert.match(unifiedSource, /createHlsSeekRecoveryMonitor\(\{/);
  assert.match(unifiedSource, /forceReloadMediaSource\(player, \{/);
  assert.match(unifiedSource, /addEventListener\("hls-instance", handleHlsInstance\)/);
  assert.match(unifiedSource, /controller\.monitor\.deactivate\(\)/);
  assert.match(unifiedSource, /controller\.monitor\.dispose\(\)/);
  assert.match(unifiedSource, /controller\.hlsInstance\?\.stopLoad\?\.\(\)/);
  assert.match(unifiedSource, /controller\.hlsInstance\.startLoad\(time\)/);
  assert.match(unifiedSource, /controller\.hlsInstance\.bufferingEnabled === false/);
  assert.doesNotMatch(unifiedSource, /controller\.hlsInstance\.resumeBuffering\?\.\(\)/);
  // Safari ManagedMediaSource 在 endstreaming 后暂停 hls.js buffering；只有来源追踪器
  // 确认这次暂停来自 endstreaming 时，seek 才能在 Vidstack 写 currentTime 前恢复。
  assert.match(unifiedSource, /createManagedMediaSourceSeekRecovery\(instance\)/);
  assert.match(
    unifiedSource,
    /if \(instance === controller\.hlsSeekRecoveryInstance\) \{\s*return;\s*\}/,
    "onInstance 与 hls-instance 的同一实例双信号不能重复包装 tracker",
  );
  assert.match(unifiedSource, /controller\.hlsSeekRecovery\?\.resumeForSeek\(\)/);
  assert.match(unifiedSource, /controller\.hlsSeekRecovery\?\.dispose\(\)/);
  for (const type of ["media-seek-request", "media-live-edge-request"]) {
    assert.match(unifiedSource, new RegExp(`addEventListener\\("${type}", handleSeekStart, \\{ capture: true \\}\\)`));
    assert.match(unifiedSource, new RegExp(`removeEventListener\\("${type}", handleSeekStart, \\{ capture: true \\}\\)`));
  }
  assert.match(unifiedSource, /media\.addEventListener\("seeking", handleSeekStart\)/);
  assert.match(unifiedSource, /media\.removeEventListener\("seeking", handleSeekStart\)/);
  assert.match(unifiedSource, /if \(event\.isTrusted\) \{\s*handlePauseIntent\(\);\s*\}/);
  assert.match(unifiedSource, /addEventListener\("pause", handleNativePauseIntent\)/);
  assert.match(unifiedSource, /removeEventListener\("pause", handleNativePauseIntent\)/);
  assert.match(unifiedSource, /bindSeekMedia\(controller\.acceptedProvider\)/);
  assert.doesNotMatch(unifiedSource, /player\.addEventListener\("seeking", handleSeekStart\)/);
  assert.match(unifiedSource, /Play: "播放"/);
  assert.match(unifiedSource, /applyPlayerTranslations\(player\)/);
  assert.doesNotMatch(unifiedSource, /player\.provider(?:\?|\.)\.destroy/);
  assert.match(unifiedSource, /player\.src = ""/);
  assert.match(playerSource, /showUnifiedPlaybackSurface\(dom\)/);
  assert.match(playerSource, /getHlsMediaUrl\(episode\)/);
  assert.match(playerSource, /useUnifiedVideo\(dom, directVideoUrl/);
  assert.match(playerSource, /clearUnifiedMediaSource\(dom\.player\);\s*onPlaybackError\?\.\(payload\)/);
  assert.match(uiSource, /clearUnifiedMediaSource\(dom\.player\)/);
  // hls→hls 换源时 Vidstack 复用 provider：不发 provider-change、不重跑 setup()，
  // src setter 后必须主动把 provider.instance 重新绑定回 controller，
  // 否则 hlsInstance 永久为 null，seek 恢复监控整体失效（切集往返后拖动卡死）。
  assert.match(unifiedSource, /rebindProviderInstance\(player, controller\)/);
  assert.match(unifiedSource, /controller\.hlsInstance = provider\.instance \|\| null/);
  assert.match(unifiedSource, /provider\.onInstance\?\.\(\(instance\) => \{[\s\S]*?controller\.hlsInstance = instance/);
  // hls-instance 事件守卫不能依赖 awaitingHlsInstance（复用路径下该标志永不满足）。
  assert.doesNotMatch(unifiedSource, /\|\|\s*!controller\.awaitingHlsInstance\s*\)/);
  // 两个视图都只经由懒加载器接触播放器，版本串仍须同步 bump。
  const playerImport = playerSource.match(/unified-media-player-loader\.js\?v=([^";]+)/)?.[1];
  const uiImport = uiSource.match(/unified-media-player-loader\.js\?v=([^";]+)/)?.[1];
  assert.ok(playerImport, "player-view 必须经由懒加载器导入播放器");
  assert.equal(playerImport, uiImport);
  assert.match(templateSource, /<media-player[\s\S]*<media-provider>/);
  assert.match(indexSource, /<script type="importmap">[\s\S]*"fscreen"/);
  assert.match(indexSource, /"lit-html\/"/);
  assert.match(indexSource, /"@floating-ui\/utils\/dom"/);
  assert.match(indexSource, /vidstack-1\.15\.6\/default\/layouts\/video\.css/);
});
