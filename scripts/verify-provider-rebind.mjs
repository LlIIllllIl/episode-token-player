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
  "/assets/js/services/unified-media-player-loader.js",
  "/assets/js/services/hls-seek-recovery.js",
  "/assets/js/services/hls-playback.js",
  "/assets/js/services/hls-url.js",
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

// main.js 静默失败时才手动驱动；正常入口已挂载时不能重复替换页面壳，
// 否则旧 player/controller 会被 document 监听器保留并污染验证。
const bootError = await page.evaluate(async () => {
  try {
    if (!document.querySelector("#player")) {
      const mod = await import("/assets/js/app.js?v=lazy-player-frontflush-20260901");
      mod.mountApp();
    }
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

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const snapshot = () => ({
    hlsInstance: Boolean(player.__unifiedMediaPlayer.hlsInstance),
    provider: player.provider?.type ?? null,
  });

  // Chromium 没有 ManagedMediaSource。必须在 hls.js 实例创建前把原生
  // MediaSource 暂时作为 MMS 构造器，令 hls.js 与应用 tracker 都走真实
  // endstreaming/startstreaming 绑定路径，而不是事后伪造 buffering 状态。
  const mediaSourceCtor = globalThis.MediaSource || globalThis.WebKitMediaSource;
  const hadManagedMediaSource = Object.hasOwn(globalThis, "ManagedMediaSource");
  const savedManagedMediaSource = globalThis.ManagedMediaSource;
  Object.defineProperty(globalThis, "ManagedMediaSource", {
    configurable: true,
    value: mediaSourceCtor,
  });

  const { setUnifiedMediaSource } = await import("/assets/js/services/unified-media-player.js?v=lazy-player-frontflush-20260901");
  const { forceReloadMediaSource } = await import("/assets/js/services/hls-seek-recovery.js?v=safari-mms-seek-callback-20260831");
  setUnifiedMediaSource(player, "/ep1/master.m3u8", { autoplay: false });
  await wait(1200);
  const s1 = snapshot();
  log("EP1 first:", JSON.stringify(s1));

  // provider.setCurrentTime 观测点锁定关键顺序：seek 捕获监听必须先恢复，
  // Vidstack 才能写 currentTime 并让 hls.js 立即调度目标分片。
  const firstHls = player.__unifiedMediaPlayer.hlsInstance;
  const firstProvider = player.provider;
  const firstMediaSource = firstHls.bufferController.mediaSource;
  const originalSetCurrentTime = firstProvider.setCurrentTime.bind(firstProvider);
  let bufferingAtSetCurrentTime = null;
  firstProvider.setCurrentTime = (time) => {
    bufferingAtSetCurrentTime = firstHls.bufferingEnabled;
    return originalSetCurrentTime(time);
  };
  firstMediaSource.dispatchEvent(new Event("endstreaming"));
  firstMediaSource.dispatchEvent(new Event("endstreaming"));
  const seekBufferingBefore = firstHls.bufferingEnabled;
  player.dispatchEvent(new CustomEvent("media-seek-request", {
    detail: 36,
    bubbles: true,
    composed: true,
  }));
  const seekBufferingAfter = firstHls.bufferingEnabled;
  firstProvider.setCurrentTime = originalSetCurrentTime;

  // Safari MMS 上也可能由 interstitial 调度器主动暂停。该暂停不来自
  // endstreaming，普通 seek 绝不能改写它。
  firstHls.pauseBuffering();
  const interstitialBufferingBefore = firstHls.bufferingEnabled;
  player.dispatchEvent(new CustomEvent("media-seek-request", {
    detail: 42,
    bubbles: true,
    composed: true,
  }));
  const interstitialBufferingAfter = firstHls.bufferingEnabled;

  // 直接 currentTime/启动恢复/原生控件不一定派发 media-seek-request；底层
  // seeking 必须在 hls.js 自己处理前消费另一次真实 endstreaming 资格。
  firstHls.resumeBuffering();
  firstMediaSource.dispatchEvent(new Event("endstreaming"));
  firstMediaSource.dispatchEvent(new Event("endstreaming"));
  const nativeSeekBufferingBefore = firstHls.bufferingEnabled;
  firstProvider.media.dispatchEvent(new Event("seeking"));
  const nativeSeekBufferingAfter = firstHls.bufferingEnabled;

  log("seek buffering:", JSON.stringify({
    seekBufferingBefore,
    bufferingAtSetCurrentTime,
    seekBufferingAfter,
    interstitialBufferingBefore,
    interstitialBufferingAfter,
    nativeSeekBufferingBefore,
    nativeSeekBufferingAfter,
  }));

  const verifyCurrentSeekRecovery = (kind, targetTime) => {
    const hls = player.__unifiedMediaPlayer.hlsInstance;
    const provider = player.provider;
    const mediaSource = hls?.bufferController?.mediaSource;
    if (!hls || !provider || !mediaSource) {
      return { before: null, atSetCurrentTime: null, after: null };
    }

    let atSetCurrentTime = null;
    let restoreSetCurrentTime = null;
    if (kind === "request") {
      const original = provider.setCurrentTime.bind(provider);
      provider.setCurrentTime = (time) => {
        atSetCurrentTime = hls.bufferingEnabled;
        return original(time);
      };
      restoreSetCurrentTime = () => {
        provider.setCurrentTime = original;
      };
    }

    hls.resumeBuffering();
    mediaSource.dispatchEvent(new Event("endstreaming"));
    mediaSource.dispatchEvent(new Event("endstreaming"));
    const before = hls.bufferingEnabled;
    if (kind === "request") {
      player.dispatchEvent(new CustomEvent("media-seek-request", {
        detail: targetTime,
        bubbles: true,
        composed: true,
      }));
    } else {
      provider.media.dispatchEvent(new Event("seeking"));
    }
    const after = hls.bufferingEnabled;
    restoreSetCurrentTime?.();
    return { before, atSetCurrentTime, after };
  };

  setUnifiedMediaSource(player, "/ep2/master.m3u8", { autoplay: false });
  await wait(1200);
  const s2 = snapshot();
  const ep2Seek = verifyCurrentSeekRecovery("request", 54);
  log("EP2 switch:", JSON.stringify({ ...s2, seek: ep2Seek }));

  setUnifiedMediaSource(player, "/ep1/master.m3u8", { autoplay: false });
  await wait(1200);
  const s3 = snapshot();
  const ep1BackSeek = verifyCurrentSeekRecovery("native", 60);
  log("EP1 back:", JSON.stringify({ ...s3, seek: ep1BackSeek }));

  // 同 URL 强制重载会清空并重建 provider/HLS。验证新实例重新获得 tracker，
  // 而不是只检查 hlsInstance 非空。
  const reloadController = player.__unifiedMediaPlayer;
  const reloadSession = reloadController.session;
  const reloadCleanup = await forceReloadMediaSource(player, {
    source: { ...reloadSession.source },
    time: 66,
    shouldResume: false,
    isCurrent: () => reloadController.session === reloadSession,
  });
  await wait(1200);
  reloadCleanup?.();
  const s4 = snapshot();
  const reloadSeek = verifyCurrentSeekRecovery("request", 72);
  log("EP1 reload:", JSON.stringify({ ...s4, seek: reloadSeek }));

  if (hadManagedMediaSource) {
    Object.defineProperty(globalThis, "ManagedMediaSource", {
      configurable: true,
      value: savedManagedMediaSource,
    });
  } else {
    delete globalThis.ManagedMediaSource;
  }

  return {
    s1,
    s2,
    s3,
    s4,
    seekBufferingBefore,
    bufferingAtSetCurrentTime,
    seekBufferingAfter,
    interstitialBufferingBefore,
    interstitialBufferingAfter,
    nativeSeekBufferingBefore,
    nativeSeekBufferingAfter,
    ep2Seek,
    ep1BackSeek,
    reloadSeek,
    events,
  };
});

console.log(`\n=== RESULT (${BEFORE_FIX ? "CONTROL: rebind removed" : "WITH FIX"}) ===`);
console.log("EP1 first mount: hlsInstance =", report.s1.hlsInstance, "| provider =", report.s1.provider);
console.log(
  "Safari seek:     buffering =",
  report.seekBufferingBefore,
  "→ setCurrentTime:",
  report.bufferingAtSetCurrentTime,
  "→",
  report.seekBufferingAfter,
);
console.log(
  "Interstitial:    buffering =",
  report.interstitialBufferingBefore,
  "→",
  report.interstitialBufferingAfter,
);
console.log(
  "Native seeking:  buffering =",
  report.nativeSeekBufferingBefore,
  "→",
  report.nativeSeekBufferingAfter,
);
const formatSeek = (seek) => `${seek.before} → setCurrentTime:${seek.atSetCurrentTime} → ${seek.after}`;
console.log("EP2 switch:      hlsInstance =", report.s2.hlsInstance, "| provider =", report.s2.provider, "| seek =", formatSeek(report.ep2Seek));
console.log("EP1 switch back: hlsInstance =", report.s3.hlsInstance, "| provider =", report.s3.provider, "| native seek =", `${report.ep1BackSeek.before} → ${report.ep1BackSeek.after}`);
console.log("EP1 force reload:hlsInstance =", report.s4.hlsInstance, "| provider =", report.s4.provider, "| seek =", formatSeek(report.reloadSeek));
console.log("\nevent sequence:");
console.log(report.events.slice(0, 25).map((e) => "  " + e).join("\n"));

const pass = report.s1.hlsInstance
  && report.seekBufferingBefore === false
  && report.bufferingAtSetCurrentTime === true
  && report.seekBufferingAfter === true
  && report.interstitialBufferingBefore === false
  && report.interstitialBufferingAfter === false
  && report.nativeSeekBufferingBefore === false
  && report.nativeSeekBufferingAfter === true
  && report.s2.hlsInstance
  && report.ep2Seek.before === false
  && report.ep2Seek.atSetCurrentTime === true
  && report.ep2Seek.after === true
  && report.s3.hlsInstance
  && report.ep1BackSeek.before === false
  && report.ep1BackSeek.after === true
  && report.s4.hlsInstance
  && report.reloadSeek.before === false
  && report.reloadSeek.atSetCurrentTime === true
  && report.reloadSeek.after === true;
console.log(`\nVERDICT: ${pass ? "PASS" : "FAIL"} — ${BEFORE_FIX ? "（对照：旧行为应丢实例）" : "Safari seek 在首次、切集往返及 provider 重载后均即时恢复"}`);

await browser.close();
server.close();
process.exit(pass ? 0 : 1);
