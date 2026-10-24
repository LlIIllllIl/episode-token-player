"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const test = require("node:test");

const CLIENT = path.join(__dirname, "../public/assets/js");

test("上/下集按钮注入控制条内部且严格幂等", async () => {
  const source = await fs.readFile(path.join(CLIENT, "services/player-episode-controls.js"), "utf8");

  // 必须注入播放器内部：全屏时 <media-player> 是全屏元素，外部 DOM 不可见。
  assert.match(source, /player\.querySelector\("media-play-button"\)/);
  assert.match(source, /playButton\?\.closest\("media-controls-group"\)/);
  // 播放键被 media-tooltip 包着，锚点取控制条的那个直接子节点。
  assert.match(source, /\[\.\.\.group\.children\]\.find\(\(child\) => child\.contains\(playButton\)\)/);

  // observer 回调由自身 insertBefore 触发，判据必须是与锚点的相邻关系；
  // 用 previousElementSibling === null 会在小屏布局（播放键前有 spacer）自激。
  assert.match(source, /if \(anchor\.previousElementSibling !== prevButton\) \{\s*group\.insertBefore\(prevButton, anchor\);/);
  assert.match(source, /if \(anchor\.nextElementSibling !== nextButton\) \{\s*group\.insertBefore\(nextButton, anchor\.nextSibling\);/);
  assert.doesNotMatch(source, /previousElementSibling !== null/);

  // 两套模板切换会整树重渲染，必须 subtree 观察才能自愈。
  assert.match(source, /observer\.observe\(player, \{ childList: true, subtree: true \}\)/);
  assert.match(source, /observer\.disconnect\(\)/);

  // 复用 vidstack 的 .vds-button 以继承尺寸、hover 与全屏放大。
  assert.match(source, /className = "vds-button etp-episode-nav"/);
  assert.match(source, /class="vds-icon"/);
});

test("小屏模板下按钮跟随播放键的位移并恢复可点击", async () => {
  const styles = await fs.readFile(path.join(__dirname, "../public/assets/css/player.css"), "utf8");
  const rule = styles.match(/\.vds-video-layout\[data-sm\] \.etp-episode-nav \{([^}]*)\}/)?.[1] || "";

  assert.ok(rule, "缺少小屏模板的按钮适配规则");
  // 播放键在小屏被 translateY(25%) 下推，不跟随就会高出约 12px。
  assert.match(rule, /transform: translateY\(25%\)/);
  // 小屏那一组带内联 pointer-events: none，vidstack 只给 .vds-play-button 开回
  // auto；不显式恢复，这两个按钮在移动端完全点不动。
  assert.match(rule, /pointer-events: auto/);
  // 等高才能让 25% 的位移量与播放键一致。
  assert.match(rule, /--media-button-size: var\(--video-sm-play-button-size, 45px\)/);
  // hover 变量必须一起覆盖，否则 transform 被 scale\(1.05\) 整体替换，按钮上跳。
  assert.match(rule, /--media-button-hover-transform: translateY\(25%\)/);
});

test("连播只在自然播完时推进，且不与换源兜底叠加", async () => {
  const source = await fs.readFile(path.join(CLIENT, "app.js"), "utf8");

  assert.match(source, /dom\.player\.addEventListener\("ended", handlePlaybackEnded\)/);
  assert.match(source, /mountEpisodeControls\(dom, \{\s*onPrev: \(\) => playEpisodeByOffset\(-1\),\s*onNext: \(\) => playEpisodeByOffset\(1\),/);

  // 越界保护：offset 落在选集范围外时不得触发解析。
  assert.match(source, /if \(target < 0 \|\| target >= state\.episodes\.length\) \{\s*return;\s*\}/);

  // seek 恢复会重挂 source，个别情况下也会冒出 ended；只有确实播到尾部才推进。
  assert.match(source, /if \(!Number\.isFinite\(duration\) \|\| duration <= 0\) \{\s*return;\s*\}/);
  assert.match(source, /currentTime < duration - 1\.5/);

  // 最后一集停下提示，不循环。
  assert.match(source, /nextIndex >= state\.episodes\.length/);

  // 新倒计时完成后自动起播，但不能再弹出下一集的旧进度确认。
  assert.match(source, /void playEpisode\(nextIndex, true, \{ resume: false \}\)/);
  assert.match(source, /playbackSession !== session \|\| session\.serial !== state\.resolveSerial/);

  // 播放失败不由连播接管：handlePlaybackError 负责换源兜底，叠加自动跳集会
  // 掩盖真实故障，整源挂掉时还会连环跳过所有选集。
  const endedHandler = source.match(/function handlePlaybackEnded\(\)[\s\S]*?\n\}/)?.[0] || "";
  assert.ok(endedHandler, "未找到 handlePlaybackEnded");
  assert.doesNotMatch(endedHandler, /findDyttCloudFallback|handlePlaybackError/);
});

test("新倒计时不重新引入已删除的旧模块与样式", async () => {
  const app = await fs.readFile(path.join(CLIENT, "app.js"), "utf8");
  const view = await fs.readFile(path.join(CLIENT, "views/player-view.js"), "utf8");
  const styles = await fs.readFile(path.join(__dirname, "../public/assets/css/player.css"), "utf8");

  await assert.rejects(
    () => fs.access(path.join(CLIENT, "services/player-next-countdown.js")),
    "倒计时模块应已删除",
  );

  // 残留的 import 会让整条模块链 404 并连带播放页白屏，值得单独钉死。
  for (const [label, source] of [["app.js", app], ["player-view.js", view]]) {
    assert.doesNotMatch(source, /player-next-countdown|NextEpisodeCountdown|onAdvance/, `${label} 仍有死引用`);
  }
  assert.doesNotMatch(styles, /etp-next-countdown/);
});

test("播放页状态提示不再被模板自带的 hidden 永久藏住", async () => {
  const source = await fs.readFile(path.join(CLIENT, "views/ui-view.js"), "utf8");
  const template = await fs.readFile(path.join(CLIENT, "templates/player-template.js"), "utf8");

  // 模板给 #playerSourceStatus 写死了 hidden，此前无人摘除，导致「正在解析当前
  // 选集…」「已解析」「已经是最后一集了」全部隐形。
  assert.match(template, /id="playerSourceStatus"[^>]*class="[^"]*hidden/);
  assert.match(source, /element\.classList\.toggle\("hidden", !text\)/);
});

test("控制条按钮状态随切集统一同步", async () => {
  const source = await fs.readFile(path.join(CLIENT, "views/player-view.js"), "utf8");

  // refreshActiveEpisode 是所有切集路径的汇聚点。
  assert.match(source, /export function refreshActiveEpisode\(dom, state\) \{[\s\S]*?syncEpisodeControls\(state\);/);
  assert.match(source, /hasPrev: total > 0 && index > 0/);
  assert.match(source, /hasNext: total > 0 && index < total - 1/);
  // 重复挂载要先释放旧实例，否则旧按钮会残留在控制条里。
  assert.match(source, /episodeControls\?\.dispose\(\);/);
});
