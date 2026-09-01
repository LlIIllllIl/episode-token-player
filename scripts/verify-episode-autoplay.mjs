// 验证自动连播走真实链路：真实 HLS 播到片尾 → ended → handlePlaybackEnded
// → playEpisode(next) → 播放器切到下一集的源并继续播放。
//
// 不桩 handlePlaybackEnded，也不手动调 playEpisode：整个应用按正常启动路径跑，
// 播放列表用 localStorage 播种（episode 带 url + resolved，绕开需要后端的解析），
// /api/verify 由本地服务器伪造。这样断言的是用户真正会走的那条路。
//
// 用法：node scripts/verify-episode-autoplay.mjs
import http from "node:http";
import { readFile } from "node:fs/promises";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("/Users/lzn/.npm/_npx/420ff84f11983ee5/node_modules/playwright");

const REPO = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "..");
const PORT = 3462;
const publicDir = path.join(REPO, "public");
const MEDIA_DIR = mkdtempSync(path.join(os.tmpdir(), "etp-autoplay-"));
const EPISODE_COUNT = 3;

// 必须是能真正解码的 HLS：伪造的 TS 包解不出时长，ended 永远不会自然到来。
// 3 秒 × 3 集足够跑完两次连播且不至于让脚本太慢。
for (let ep = 1; ep <= EPISODE_COUNT; ep += 1) {
  const dir = path.join(MEDIA_DIR, `ep${ep}`);
  mkdirSync(dir, { recursive: true });
  execFileSync("ffmpeg", [
    "-v", "error", "-y",
    "-f", "lavfi", "-i", `color=c=black:s=160x90:d=3:r=10`,
    "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono",
    "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-g", "10",
    "-c:a", "aac",
    "-f", "hls", "-hls_time", "1", "-hls_list_size", "0",
    "-hls_segment_filename", path.join(dir, "seg%d.ts"),
    path.join(dir, "media.m3u8"),
  ]);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  // floating-ui 是 .mjs；缺这条会被当 octet-stream 拒绝执行，整条 import 链断。
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".m3u8": "application/vnd.apple.mpegurl",
  ".ts": "video/mp2t",
};

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://127.0.0.1:${PORT}`);

  if (parsed.pathname === "/api/verify") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, announcement: null, aiChatEnabled: false }));
    return;
  }
  if (parsed.pathname.startsWith("/api/")) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  const isMedia = parsed.pathname.startsWith("/media/");
  const file = isMedia
    ? path.join(MEDIA_DIR, path.normalize(parsed.pathname.slice("/media/".length)))
    : parsed.pathname === "/"
      ? path.join(publicDir, "index.html")
      : path.join(publicDir, path.normalize(parsed.pathname));

  try {
    const data = await readFile(file);
    res.writeHead(200, {
      "content-type": MIME[path.extname(file)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end("nf");
  }
});

await new Promise((resolve) => server.listen(PORT, "127.0.0.1", resolve));

const browser = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
const page = await browser.newPage();
await page.setViewportSize({ width: 1280, height: 900 });
page.on("pageerror", (err) => console.log("[pageerror]", String(err).slice(0, 300)));
page.on("response", (r) => {
  if (r.status() >= 400) console.log("[http]", r.status(), r.url().slice(0, 110));
});

// 先播种再首次导航：boot() 只在启动时读 localStorage。
await page.addInitScript(() => {
  localStorage.setItem("episode-player-token", "verify-token");
  localStorage.setItem("episode-player-current-episode-v2", "0");
  localStorage.setItem("episode-player-current-playlist-v2", JSON.stringify({
    ok: true,
    dramaName: "连播验证",
    sourceId: "1",
    sourceName: "播放1",
    lazyResolve: false,
    // 3 集是关键：2 集测不出"跳集"——一次自然播完会连发两次 ended，
    // 去重失效时会从 01 直接跳到 03。
    episodes: [
      { number: 1, title: "第 01 集", url: "/media/ep1/media.m3u8", resolved: true },
      { number: 2, title: "第 02 集", url: "/media/ep2/media.m3u8", resolved: true },
      { number: 3, title: "第 03 集", url: "/media/ep3/media.m3u8", resolved: true },
    ],
  }));
});

await page.goto(`http://127.0.0.1:${PORT}/#/play`, { waitUntil: "networkidle" });
await page.waitForTimeout(2500);

const out = await page.evaluate(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const player = document.querySelector("#player");
  const panel = document.querySelector("#playerPanel");
  const result = {
    playerPanelVisible: panel ? !panel.classList.contains("hidden") : null,
    // 覆盖层与倒计时必须已从产物中彻底消失。
    overlayInDom: Boolean(document.querySelector("[data-etp-next-overlay], .player-next-overlay")),
  };

  const activeEpisode = () => {
    const active = document.querySelector(".episode-button.is-active");
    return active ? active.querySelector("small")?.textContent?.trim() : null;
  };
  // 关键：media-player 上的 duration/currentTime/currentSrc 在换源后会停在旧值
  // （currentSrc 还是对象，String() 出来是 [object Object]）。底层 <video> 才准。
  const media = () => player.provider?.video ?? null;
  // hls.js 下 <video>.currentSrc 是 MediaSource blob URL，不含集号：
  // 它只能用来判断"换没换源"。集数身份要看 hls 实例加载的清单 URL。
  const srcOf = () => String(media()?.currentSrc || media()?.src || "");
  const manifestOf = () => String(player.__unifiedMediaPlayer?.hlsInstance?.url || "");

  // 只观测，不驱动：等真实 ended 自己发生。
  const endedLog = [];
  player.addEventListener("ended", () => {
    const m = media();
    endedLog.push({ src: srcOf().slice(-12), ct: Number(m?.currentTime).toFixed(2) });
  }, true);

  result.episodeBefore = activeEpisode();
  await player.play?.().catch(() => {});
  await wait(1200);
  result.durationEp1 = Number(media()?.duration);
  result.playingEp1 = Boolean(media()) && !media().paused;

  // 逐集推进：每次跳到接近片尾让它自然播完，切源一发生就立刻取高亮，
  // 不留出让下一集也播完的窗口，否则末集状态会污染断言。
  const seen = [];
  for (let step = 0; step < 2; step += 1) {
    const before = srcOf();
    const m = media();
    if (m && Number.isFinite(m.duration) && m.duration > 0) {
      m.currentTime = Math.max(0, m.duration - 0.4);
    }
    let switched = false;
    for (let i = 0; i < 60; i += 1) {
      await wait(200);
      if (srcOf() && srcOf() !== before) { switched = true; break; }
    }
    await wait(900);
    seen.push({
      switched,
      episode: activeEpisode(),
      manifest: manifestOf(),
      playing: Boolean(media()) && !media().paused,
    });
  }
  result.steps = seen;
  result.endedLog = endedLog;

  // 末集播完应停住并给出提示，而不是继续乱跳。
  const last = media();
  if (last && Number.isFinite(last.duration) && last.duration > 0) {
    last.currentTime = Math.max(0, last.duration - 0.4);
  }
  await wait(2200);
  result.episodeAtEnd = activeEpisode();
  result.statusAtEnd = document.querySelector("#playerSourceStatus")?.textContent?.trim() || "";
  return result;
});

console.log("[report]", JSON.stringify(out, null, 2));

const [s1, s2] = out.steps ?? [];
const checks = [
  ["播放页已渲染", out.playerPanelVisible === true],
  ["连播覆盖层已从 DOM 移除", out.overlayInDom === false],
  ["第 1 集正常起播", out.playingEp1 === true && out.durationEp1 > 0],
  ["真实 ended 已触发（未伪造）", (out.endedLog?.length ?? 0) >= 1],
  ["01 播完自动切到 02", s1?.switched === true && s1?.manifest.includes("ep2")],
  ["02 高亮正确（未跳集）", s1?.episode === "02"],
  ["02 自动继续播放", s1?.playing === true],
  ["02 播完自动切到 03", s2?.switched === true && s2?.manifest.includes("ep3")],
  ["03 高亮正确（未跳集）", s2?.episode === "03"],
  ["末集播完停在 03", out.episodeAtEnd === "03"],
  ["末集给出提示", out.statusAtEnd === "已经是最后一集了"],
];

let failed = 0;
for (const [label, ok] of checks) {
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}`);
}

await browser.close();
server.close();
rmSync(MEDIA_DIR, { recursive: true, force: true });
console.log(failed === 0
  ? "\nVERDICT: PASS — 自动连播逐集推进不跳集，末集停住"
  : `\nVERDICT: FAIL (${failed})`);
process.exit(failed === 0 ? 0 : 1);
