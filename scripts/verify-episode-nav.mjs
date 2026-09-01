// 验证上/下集按钮注入控制条、模板重渲染后自愈、首末集禁用边界，
// 以及播放中背景粒子 rAF 是否真的停摆。
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("/Users/lzn/.npm/_npx/420ff84f11983ee5/node_modules/playwright");

const REPO = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const PORT = 3461;
const publicDir = path.join(REPO, "public");
const VERSION = "lazy-player-frontflush-20260901";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

function makeTs() {
  const packet = (pid) => {
    const buf = Buffer.alloc(188);
    buf[0] = 0x47;
    buf[1] = (pid >> 8) & 0x1f;
    buf[2] = pid & 0xff;
    buf[3] = 0x10;
    return buf;
  };
  return Buffer.concat([packet(0), packet(0x1000), packet(0x1001), packet(0x1001)]);
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (parsed.pathname.startsWith("/stream/")) {
    res.writeHead(200, { "content-type": "video/mp2t", "cache-control": "no-store" });
    res.end(makeTs());
    return;
  }
  const m = parsed.pathname.match(/^\/ep(\d+)\/(master|media)\.m3u8$/);
  if (m) {
    const [, ep, kind] = m;
    const body = kind === "master"
      ? `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000\n/ep${ep}/media.m3u8\n`
      : "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n"
        + Array.from({ length: 20 }, (_, i) => `#EXTINF:6.0,\n/stream/ep${ep}-seg${i}.ts`).join("\n")
        + "\n#EXT-X-ENDLIST\n";
    res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl", "cache-control": "no-store" });
    res.end(body);
    return;
  }
  const file = parsed.pathname === "/" ? path.join(publicDir, "index.html") : path.join(publicDir, path.normalize(parsed.pathname));
  try {
    const data = await readFile(file);
    res.writeHead(200, { "content-type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("nf");
  }
});

await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setViewportSize({ width: 1280, height: 900 });
page.on("pageerror", (err) => console.log("[pageerror]", String(err).slice(0, 300)));
await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle" });
await page.waitForTimeout(800);

// 粒子检查必须在加载播放器模块之前：vidstack 升级后的 <media-player> 收到
// 伪造的 play（缺 triggers）会内部抛错并补发一个真实 pause，把循环又唤醒，
// 那是测试假象而非实现缺陷。这里用 rAF 计数直接判定循环存亡。
const scene = await page.evaluate(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const canvas = document.querySelector("#ambientCanvas");
  const player = document.querySelector("#player");
  if (!canvas || !player) return { skipped: true };

  const context = canvas.getContext("2d", { willReadFrequently: true });
  const painted = () => {
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] !== 0) return true;
    }
    return false;
  };

  const out = { skipped: false, playerUpgraded: player.constructor.name !== "HTMLElement" };
  await wait(400);
  out.paintedWhileIdle = painted();

  let rafHits = 0;
  const originalRaf = window.requestAnimationFrame;
  window.requestAnimationFrame = function (callback) {
    rafHits += 1;
    return originalRaf.call(window, callback);
  };

  await wait(500);
  out.rafWhileIdle = rafHits;

  rafHits = 0;
  player.dispatchEvent(new Event("play"));
  await wait(500);
  out.rafWhilePlaying = rafHits;
  out.paintedWhilePlaying = painted();

  rafHits = 0;
  player.dispatchEvent(new Event("pause"));
  await wait(500);
  out.rafAfterPause = rafHits;
  out.paintedAfterPause = painted();

  window.requestAnimationFrame = originalRaf;
  return out;
});

console.log("[scene]", JSON.stringify(scene));

const report = await page.evaluate(async ({ version }) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = {};

  const view = await import(`/assets/js/views/player-view.js?v=${version}`);
  const loader = await import("/assets/js/services/unified-media-player-loader.js?v=lazy-player-frontflush-20260901");
  const player = document.querySelector("#player");

  const clicks = [];
  view.mountEpisodeControls({ player }, {
    onPrev: () => clicks.push("prev"),
    onNext: () => clicks.push("next"),
  });

  document.querySelector("#playerPanel")?.classList.remove("hidden");
  player.style.width = "1100px";
  player.style.height = "620px";
  const module = await loader.loadUnifiedMediaPlayer();
  module.setUnifiedMediaSource(player, "/ep1/master.m3u8", { autoplay: false });
  await wait(1800);

  const navOf = () => [...player.querySelectorAll("[data-etp-episode-nav]")];
  // 只比 DOM 顺序会漏掉真实错位：小屏模板给播放键加了 translateY(25%) 且单独
  // 开回 pointer-events，跟不上就会既错位又点不动。这里改比几何与可点击性。
  const geometry = () => {
    const play = player.querySelector("media-play-button");
    const nav = navOf();
    const measure = (el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        centerY: Math.round(rect.top + rect.height / 2),
        size: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
        pointerEvents: style.pointerEvents,
        transform: style.transform,
      };
    };
    return { play: measure(play), prev: measure(nav[0]), next: measure(nav[1]) };
  };
  const orderOf = () => {
    const playBtn = player.querySelector("media-play-button");
    const group = playBtn?.closest("media-controls-group");
    if (!group) return [];
    return [...group.children].map((child) => (
      child.getAttribute?.("data-etp-episode-nav")
      || (child.contains(playBtn) ? "PLAY" : child.localName)
    ));
  };

  // 中间集：两侧都该可用，且 prev/next 紧贴播放键两边。
  view.syncEpisodeControls({ episodes: [{}, {}, {}], currentIndex: 1 });
  await wait(120);
  out.largeOrder = orderOf();
  out.largeCount = navOf().length;
  out.largeGeometry = geometry();
  out.middle = navOf().map((b) => b.disabled);

  view.syncEpisodeControls({ episodes: [{}, {}, {}], currentIndex: 0 });
  await wait(60);
  out.firstEpisode = navOf().map((b) => b.disabled);

  view.syncEpisodeControls({ episodes: [{}, {}, {}], currentIndex: 2 });
  await wait(60);
  out.lastEpisode = navOf().map((b) => b.disabled);

  // 回到中间集再点，确认回调路由正确。
  view.syncEpisodeControls({ episodes: [{}, {}, {}], currentIndex: 1 });
  await wait(60);
  navOf()[0].click();
  navOf()[1].click();
  out.clicks = [...clicks];

  // 缩窄触发小屏模板整树重渲染，注入必须自愈且不重复。
  player.style.width = "420px";
  player.style.height = "260px";
  await wait(900);
  out.smallOrder = orderOf();
  out.smallCount = navOf().length;
  out.smallLayoutActive = Boolean(player.querySelector("media-video-layout")?.hasAttribute("data-sm"));
  out.smallGeometry = geometry();

  player.style.width = "1100px";
  player.style.height = "620px";
  await wait(900);
  out.backOrder = orderOf();
  out.backCount = navOf().length;

  // 样式一致性：注入按钮的关键视觉属性必须与 vidstack 播放键对齐，
  // 否则会像截图那样带着 base.css 的粉底和 42px 高度格格不入。
  const pick = (el) => {
    const s = getComputedStyle(el);
    return {
      bg: s.backgroundColor,
      shadow: s.boxShadow,
      minHeight: s.minHeight,
      borderWidth: s.borderTopWidth,
      width: s.width,
      height: s.height,
      color: s.color,
    };
  };
  out.playStyle = pick(player.querySelector("media-play-button"));
  out.navStyle = pick(navOf()[0]);

  // 倒计时已移除：播放器内不应再有覆盖层，view 也不应再导出相关入口。
  out.overlayGone = player.querySelector(".etp-next-countdown") === null;
  out.countdownExportsGone = ["startNextEpisodeCountdown", "cancelNextEpisodeCountdown"]
    .every((name) => typeof view[name] === "undefined");

  return out;
}, { version: "episode-autoplay-20260901" });

console.log("[large] order  :", report.largeOrder.join(" | "));
console.log("[large] navCount:", report.largeCount, " middle disabled:", report.middle);
console.log("[first] disabled:", report.firstEpisode, " [last] disabled:", report.lastEpisode);
console.log("[click] routed :", report.clicks);
console.log("[small] order  :", report.smallOrder.join(" | "), " count:", report.smallCount);
const geoLine = (label, geo) => {
  const fmt = (k) => `${k}: cy=${geo[k].centerY} ${geo[k].size} pe=${geo[k].pointerEvents} tf=${geo[k].transform}`;
  console.log(`[geo:${label}] ${fmt("play")}\n              ${fmt("prev")}\n              ${fmt("next")}`);
};
geoLine("large", report.largeGeometry);
geoLine("small", report.smallGeometry);
console.log("[back]  order  :", report.backOrder.join(" | "), " count:", report.backCount);
console.log("[countdown] overlayGone:", report.overlayGone, " exportsGone:", report.countdownExportsGone);

// 视觉留证：控制条截图，便于人工确认与播放键的观感一致。
if (process.env.SHOT) {
  await page.evaluate(async () => {
    const player = document.querySelector("#player");
    player.querySelector("media-controls")?.setAttribute("data-visible", "true");
    const view = await import("/assets/js/views/player-view.js?v=episode-autoplay-20260901");
    view.syncEpisodeControls({ episodes: [{}, {}, {}], currentIndex: 1 });
    await new Promise((r) => setTimeout(r, 200));
  });
  await page.locator("#player").screenshot({ path: "/tmp/etp-controls.png" });
  console.log("[shot] /tmp/etp-controls.png");
}

await browser.close();
server.close();

const failures = [];
const expectOrder = (order, label) => {
  const i = order.indexOf("PLAY");
  if (i < 1 || order[i - 1] !== "prev" || order[i + 1] !== "next") {
    failures.push(`${label} 按钮未紧贴播放键两侧：${order.join(" | ")}`);
  }
};
expectOrder(report.largeOrder, "大屏");
expectOrder(report.smallOrder, "小屏");
expectOrder(report.backOrder, "回到大屏");
for (const [label, count] of [["大屏", report.largeCount], ["小屏", report.smallCount], ["回到大屏", report.backCount]]) {
  if (count !== 2) failures.push(`${label} 注入按钮数应为 2，实际 ${count}（重复注入或丢失）`);
}
if (String(report.middle) !== "false,false") failures.push(`中间集两侧都应可用，实际 ${report.middle}`);
if (String(report.firstEpisode) !== "true,false") failures.push(`首集应禁用上一集，实际 ${report.firstEpisode}`);
if (String(report.lastEpisode) !== "false,true") failures.push(`末集应禁用下一集，实际 ${report.lastEpisode}`);
if (String(report.clicks) !== "prev,next") failures.push(`点击回调路由错误：${report.clicks}`);

// 样式必须与播放键一致：截图里的不协调就来自 base.css 裸 button 的粉底与高度。
for (const key of ["bg", "shadow", "minHeight", "borderWidth", "width", "height", "color"]) {
  if (report.navStyle[key] !== report.playStyle[key]) {
    failures.push(`按钮样式与播放键不一致 ${key}：nav=${report.navStyle[key]} play=${report.playStyle[key]}`);
  }
}

// 几何对齐：只比 DOM 顺序会漏掉小屏那次 12px 错位与 pointer-events 失效。
if (!report.smallLayoutActive) {
  failures.push("缩窄后未进入小屏模板，几何断言失去意义");
}
for (const [label, geo] of [["大屏", report.largeGeometry], ["小屏", report.smallGeometry]]) {
  for (const side of ["prev", "next"]) {
    const drift = Math.abs(geo[side].centerY - geo.play.centerY);
    if (drift > 1) {
      failures.push(`${label} ${side} 与播放键垂直错位 ${drift}px（nav=${geo[side].centerY} play=${geo.play.centerY}）`);
    }
    if (geo[side].pointerEvents !== "auto") {
      failures.push(`${label} ${side} pointer-events=${geo[side].pointerEvents}，无法点击`);
    }
    if (geo[side].transform !== geo.play.transform) {
      failures.push(`${label} ${side} transform 与播放键不一致：${geo[side].transform} vs ${geo.play.transform}`);
    }
  }
}

if (!report.overlayGone) failures.push("倒计时覆盖层已移除，播放器内不应再出现");
if (!report.countdownExportsGone) failures.push("player-view 仍导出倒计时入口");
if (!scene.skipped) {
  if (scene.playerUpgraded) {
    failures.push("粒子检查须在播放器升级前进行，否则 vidstack 会补发 pause 干扰结论");
  }
  if (!scene.paintedWhileIdle) failures.push("空闲时画布应有粒子");
  if (!(scene.rafWhileIdle > 10)) failures.push(`空闲时 rAF 应持续排队，实际 ${scene.rafWhileIdle}`);
  if (scene.rafWhilePlaying !== 0) failures.push(`播放中 rAF 应完全停止，实际 ${scene.rafWhilePlaying}`);
  if (scene.paintedWhilePlaying) failures.push("播放中画布应清空，不留冻结的最后一帧");
  if (!(scene.rafAfterPause > 10)) failures.push(`暂停后 rAF 应恢复，实际 ${scene.rafAfterPause}`);
  if (!scene.paintedAfterPause) failures.push("暂停后粒子应重新绘制");
}

console.log("\n=== RESULT ===");
if (failures.length) {
  console.log(`VERDICT: FAIL\n  - ${failures.join("\n  - ")}`);
  process.exitCode = 1;
} else {
  console.log("VERDICT: PASS — 按钮紧贴播放键、两套模板切换后自愈不重复、边界禁用正确、播放中粒子停摆");
}

