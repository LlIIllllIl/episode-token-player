// 验证播放器懒加载：首屏不拉 vidstack/hls.js，进入播放页才拉，且拉取期间
// 离页不会残留播放意图。需要真实浏览器——静态图分析证明不了运行时抓取行为。
// 用法：
//   node scripts/verify-lazy-player.mjs
//   EAGER=1 node scripts/verify-lazy-player.mjs   # 还原静态导入的对照（应 FAIL）
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { mkdtempSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";

const require = createRequire(import.meta.url);
const { chromium } = require("/Users/lzn/.npm/_npx/420ff84f11983ee5/node_modules/playwright");

const REPO = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const PORT = 3459;
const EAGER = process.env.EAGER === "1";
const VERSION = "lazy-player-frontflush-20260901";

let publicDir = path.join(REPO, "public");
if (EAGER) {
  // 对照组：把 ui-view 的懒加载导入换回静态导入，首屏应立刻拉满播放器全栈。
  const tmp = mkdtempSync(path.join(os.tmpdir(), "etp-eager-"));
  cpSync(publicDir, path.join(tmp, "public"), { recursive: true });
  const target = path.join(tmp, "public/assets/js/views/ui-view.js");
  const src = readFileSync(target, "utf8");
  const patched = src.replace(
    /import \{\s*clearUnifiedMediaSource,\s*preloadUnifiedMediaPlayer,\s*\} from "[^"]+";/,
    `import { clearUnifiedMediaSource } from "../services/unified-media-player.js?v=${VERSION}";\n`
    + "const preloadUnifiedMediaPlayer = () => {};",
  );
  if (patched === src) throw new Error("control patch failed: loader import not found");
  writeFileSync(target, patched);
  publicDir = path.join(tmp, "public");
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  // floating-ui 的模块是 .mjs；缺这条会被当作 octet-stream，Chromium 拒绝执行。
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

  const file = parsed.pathname === "/"
    ? path.join(publicDir, "index.html")
    : path.join(publicDir, path.normalize(parsed.pathname));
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

// 只统计 JS 模块：index.html 里的 vidstack 样式表体积小且不产生解析/字节码
// 开销，本次优化的目标是 JS，把 CSS 算进来会掩盖真实信号。
const isPlayerStackUrl = (u) => /\.m?js(\?|$)/.test(u) && (
  u.includes("/vendor/vidstack-")
  || u.includes("/vendor/hls-")
  || u.includes("/services/unified-media-player.js")
  || u.includes("/services/hls-playback.js")
);

const browser = await chromium.launch();
const page = await browser.newPage();
const playerStackRequests = [];
page.on("request", (req) => {
  if (isPlayerStackUrl(req.url())) playerStackRequests.push(req.url());
});
page.on("pageerror", (err) => console.log("[pageerror]", String(err).slice(0, 300)));
page.on("response", (res) => {
  if (res.status() >= 400) console.log("[http]", res.status(), res.url().slice(0, 110));
});

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);

const eagerCount = playerStackRequests.length;
console.log(`\n[1] 首屏静态图抓取的播放器模块数：${eagerCount}`);
if (eagerCount) {
  console.log("    样例：", playerStackRequests.slice(0, 3).map((u) => u.replace(/^.*\/assets/, "assets")));
}

// 首屏之后再判定懒加载行为，避免把 goto 阶段的抓取算进来。
playerStackRequests.length = 0;

const report = await page.evaluate(async ({ version }) => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const loader = await import(`/assets/js/services/unified-media-player-loader.js?v=${version}`);
  const player = document.querySelector("#player");
  const out = { hasPlayerElement: Boolean(player) };

  // 未加载时 clear 必须安全空转，不能碰未升级的自定义元素属性。
  out.loadedBeforePreload = loader.isUnifiedMediaPlayerLoaded();
  try {
    loader.clearUnifiedMediaSource(player);
    out.clearBeforeLoadThrew = false;
  } catch (error) {
    out.clearBeforeLoadThrew = String(error).slice(0, 120);
  }

  // 意图守卫：clear 之后旧意图必须失效，否则导入完成会在搜索页突然出声。
  const staleIntent = loader.beginPlaybackIntent();
  loader.clearUnifiedMediaSource(player);
  out.staleIntentInvalidated = loader.isCurrentPlaybackIntent(staleIntent) === false;

  const module = await loader.loadUnifiedMediaPlayer();
  out.loadedAfterPreload = loader.isUnifiedMediaPlayerLoaded();

  const liveIntent = loader.beginPlaybackIntent();
  out.liveIntentValid = loader.isCurrentPlaybackIntent(liveIntent);
  module.setUnifiedMediaSource(player, "/ep1/master.m3u8", { autoplay: false });
  await wait(1500);
  out.hlsInstance = Boolean(player.__unifiedMediaPlayer?.hlsInstance);
  out.providerType = player.provider?.type ?? null;
  out.frontFlush = player.provider?.config?.frontBufferFlushThreshold ?? null;
  out.backBuffer = player.provider?.config?.backBufferLength ?? null;
  return out;
}, { version: VERSION });

const lazyCount = playerStackRequests.length;
console.log(`[2] 调用懒加载器后抓取的播放器模块数：${lazyCount}`);
console.log(`[3] 运行时断言：${JSON.stringify(report)}`);

await browser.close();
server.close();

const failures = [];
if (EAGER) {
  if (eagerCount === 0) failures.push("对照组应在首屏就抓取播放器全栈，实际为 0");
} else if (eagerCount !== 0) {
  failures.push(`首屏不应抓取播放器模块，实际 ${eagerCount} 个`);
}
if (!EAGER && lazyCount === 0) failures.push("懒加载调用后应抓取播放器模块，实际为 0");
if (!report.hasPlayerElement) failures.push("页面缺少 #player");
if (report.loadedBeforePreload !== false) failures.push("预热前不应处于已加载状态");
if (report.clearBeforeLoadThrew !== false) failures.push(`未加载时 clear 抛错：${report.clearBeforeLoadThrew}`);
if (!report.staleIntentInvalidated) failures.push("clear 未使在途播放意图失效");
if (!report.loadedAfterPreload) failures.push("加载后状态未翻转");
if (!report.liveIntentValid) failures.push("新建播放意图应有效");
if (!report.hlsInstance) failures.push("懒加载后播放未建立 hls 实例");
if (report.providerType !== "hls") failures.push(`provider 应为 hls，实际 ${report.providerType}`);
if (report.frontFlush !== 120) failures.push(`frontBufferFlushThreshold 应为 120，实际 ${report.frontFlush}`);
if (report.backBuffer !== 30) failures.push(`backBufferLength 应为 30，实际 ${report.backBuffer}`);

console.log(`\n=== RESULT (${EAGER ? "EAGER CONTROL" : "LAZY"}) ===`);
if (failures.length) {
  console.log(`VERDICT: FAIL\n  - ${failures.join("\n  - ")}`);
  process.exitCode = 1;
} else {
  console.log(EAGER
    ? `VERDICT: PASS（对照组如期回归静态导入：首屏抓取 ${eagerCount} 个模块，说明检测确实有效）`
    : "VERDICT: PASS — 首屏零播放器抓取，进入播放页后按需加载并正常起播");
}
