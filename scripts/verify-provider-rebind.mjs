// 验证 hls→hls 换源时 Vidstack 的 provider 复用行为与 rebindProviderInstance 修复效果。
// 不需要后端：静态托管 public/，服务器直接生成假 m3u8 清单与最小 MPEG-TS 分片。
// 用法：
//   node scripts/verify-provider-rebind.mjs            # 当前代码（应 PASS）
//   BEFORE_FIX=1 node scripts/verify-provider-rebind.mjs  # 去掉 rebind 的对照（应 FAIL）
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
const PORT = 3458;
const BEFORE_FIX = process.env.BEFORE_FIX === "1";

let publicDir = path.join(REPO, "public");
if (BEFORE_FIX) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "etp-control-"));
  cpSync(publicDir, path.join(tmp, "public"), { recursive: true });
  const target = path.join(tmp, "public/assets/js/services/unified-media-player.js");
  const src = readFileSync(target, "utf8");
  const patched = src.replace("rebindProviderInstance(player, controller);", "// rebind removed (control)");
  if (patched === src) throw new Error("control patch failed: rebind call not found");
  writeFileSync(target, patched);
  publicDir = path.join(tmp, "public");
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  // floating-ui 的模块是 .mjs；缺这条会被当作 octet-stream，Chromium 拒绝
  // 执行，整条 app.js import 链（vidstack UI → @floating-ui/dom）失败。
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

// 最小 MPEG-TS 包序列。transmuxer 解析不出有效流会报 fragParsingError，
// 但 manifest/frag 网络层与 FRAG_LOADED 生命周期不受影响——本验证只关心
// provider/hlsInstance 的捕获。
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

function mediaPlaylist(ep) {
  return "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0\n"
    + Array.from({ length: 20 }, (_, i) => `#EXTINF:6.0,\n/stream/ep${ep}-seg${i}.ts`).join("\n")
    + "\n#EXT-X-ENDLIST\n";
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
      : mediaPlaylist(ep);
    res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl", "cache-control": "no-store" });
    res.end(body);
    return;
  }

  let file = parsed.pathname === "/"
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

// 服务内自检：模块图完整性（任何 404 都会让浏览器端动态 import 整体失败）。
for (const f of [
  "/assets/js/app.js", "/assets/js/main.js",
  "/assets/js/services/unified-media-player.js",
  "/assets/js/services/hls-seek-recovery.js",
  "/assets/js/services/hls-playback.js",
]) {
  const res = await fetch(`http://127.0.0.1:${PORT}${f}`);
  if (res.status !== 200) console.log(`[probe] WARN ${res.status} ${f}`);
}

const browser = await chromium.launch();
const page = await browser.newPage();
page.on("console", (msg) => {
  const text = msg.text();
  if (text.includes("[probe]")) console.log(text);
});
page.on("pageerror", (err) => console.log("[pageerror]", String(err).slice(0, 300)));
page.on("requestfailed", (req) => console.log("[requestfailed]", req.url().slice(0, 120), "|", req.failure()?.errorText));

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

// main.js 静默失败时手动驱动：直接 import app 模块并 mountApp，报错可见。
const bootError = await page.evaluate(async () => {
  try {
    const mod = await import("/assets/js/app.js?v=provider-rebind-20260831");
    mod.mountApp();
    return null;
  } catch (error) {
    return String(error?.stack || error).slice(0, 500);
  }
});
if (bootError) console.log("[probe] boot error:", bootError);
await page.waitForTimeout(300);
await page.waitForSelector("#player", { state: "attached", timeout: 10_000 });

const report = await page.evaluate(async () => {
  const log = (...args) => console.log("[probe]", ...args);
  const events = [];
  const player = document.querySelector("#player");

  for (const type of ["provider-change", "hls-instance", "source-change"]) {
    player.addEventListener(type, (e) => {
      const detail = e.detail;
      events.push(`${type}:${detail?.type ?? (typeof detail === "string" ? detail.slice(0, 30) : "")}`);
    });
  }

  const { setUnifiedMediaSource } = await import("/assets/js/services/unified-media-player.js?v=provider-rebind-20260831");
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const snapshot = () => ({
    hlsInstance: Boolean(player.__unifiedMediaPlayer.hlsInstance),
    provider: player.provider?.type ?? null,
  });

  setUnifiedMediaSource(player, "/ep1/master.m3u8", { autoplay: false });
  await wait(1200);
  const s1 = snapshot();
  log("EP1 first:", JSON.stringify(s1));

  setUnifiedMediaSource(player, "/ep2/master.m3u8", { autoplay: false });
  await wait(1200);
  const s2 = snapshot();
  log("EP2 switch:", JSON.stringify(s2));

  setUnifiedMediaSource(player, "/ep1/master.m3u8", { autoplay: false });
  await wait(1200);
  const s3 = snapshot();
  log("EP1 back:", JSON.stringify(s3));

  return { s1, s2, s3, events };
});

console.log(`\n=== RESULT (${BEFORE_FIX ? "CONTROL: rebind removed" : "WITH FIX"}) ===`);
console.log("EP1 first mount: hlsInstance =", report.s1.hlsInstance, "| provider =", report.s1.provider);
console.log("EP2 switch:      hlsInstance =", report.s2.hlsInstance, "| provider =", report.s2.provider);
console.log("EP1 switch back: hlsInstance =", report.s3.hlsInstance, "| provider =", report.s3.provider);
console.log("\nevent sequence:");
console.log(report.events.slice(0, 25).map((e) => "  " + e).join("\n"));

const pass = report.s1.hlsInstance && report.s2.hlsInstance && report.s3.hlsInstance;
console.log(`\nVERDICT: ${pass ? "PASS" : "FAIL"} — ${BEFORE_FIX ? "（对照：旧行为应丢实例）" : "切集往返后 hlsInstance 均存活"}`);

await browser.close();
server.close();
process.exit(pass ? 0 : 1);
