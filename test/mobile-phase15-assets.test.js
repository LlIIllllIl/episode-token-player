"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const ROOT_DIR = path.resolve(__dirname, "..");
const CLIENT_DIR = path.join(ROOT_DIR, "src/client");
const CLIENT_STATIC_DIR = path.join(CLIENT_DIR, "static");
const DIST_CLIENT_DIR = path.join(ROOT_DIR, "dist/client");

function assertShell(html) {
  const links = html.match(/<link\b[^>]*>/gi) || [];
  for (const [rel, href] of [
    ["icon", "/favicon.svg"],
    ["apple-touch-icon", "/assets/img/decor/sulong-mascot-v3.webp"],
    ["manifest", "/manifest.webmanifest"],
  ]) {
    assert.ok(
      links.some((link) => link.includes(`rel="${rel}"`) && link.includes(`href="${href}"`)),
      `expected ${rel} link to ${href}`,
    );
  }
  assert.match(html, /<meta\b[^>]*name="theme-color"[^>]*content="#fff7f9"/);
  for (const fontName of ["Caveat", "Patrick+Hand", "Permanent+Marker", "ZCOOL+KuaiLe"]) {
    assert.ok(html.includes(fontName), `expected original Google Font ${fontName}`);
  }
  assert.doesNotMatch(html, /importmap|unified-media-player|vidstack/i, "player assets must remain lazy");
  assert.doesNotMatch(html, /serviceWorker|service-worker|notification-sw/i);
}

function assertManifest(manifest) {
  assert.equal(manifest.name, "發發的放映室 · SANCTUARY");
  assert.equal(manifest.short_name, "SANCTUARY");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#fff7f9");
  assert.equal(manifest.background_color, "#fff7f5");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0);
  assert.ok(manifest.icons.some((icon) => (
    icon.src === "/favicon.svg" && icon.type === "image/svg+xml" && icon.sizes === "any"
  )), "manifest should declare the scalable SVG icon");
}

function readBuiltFile(filename) {
  const filePath = path.join(DIST_CLIENT_DIR, filename);
  assert.ok(fs.existsSync(filePath), `run npm run build first: missing dist/client/${filename}`);
  assert.ok(fs.statSync(filePath).isFile(), `expected a regular file: ${filename}`);
  return fs.readFileSync(filePath);
}

// 只在临时项目中执行脚本副本；网络和构建命令全部使用记录替身，
// 不会真正发布，也不会读取运行环境文件。
function runMockDeployment(t, args = [], buildExitCode = 0) {
  const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "episode-phase15-deploy-"));
  t.after(() => fs.rmSync(fixtureDir, { recursive: true, force: true }));
  const binDir = path.join(fixtureDir, "bin");
  const scriptsDir = path.join(fixtureDir, "scripts");
  const logPath = path.join(fixtureDir, "commands.jsonl");
  fs.mkdirSync(binDir);
  fs.mkdirSync(scriptsDir);
  const scriptPath = path.join(scriptsDir, "deploy-txy.sh");
  fs.copyFileSync(path.join(ROOT_DIR, "scripts/deploy-txy.sh"), scriptPath);

  const stub = `#!${process.execPath}
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const command = path.basename(process.argv[1]);
const args = process.argv.slice(2);
fs.appendFileSync(process.env.PHASE15_COMMAND_LOG, JSON.stringify({ command, args }) + "\\n");
if (command === "npm" && args.join(" ") === "run build") {
  process.exit(Number(process.env.PHASE15_BUILD_EXIT));
}
`;
  for (const command of ["npm", "ssh", "rsync", "sleep"]) {
    fs.writeFileSync(path.join(binDir, command), stub, { mode: 0o755 });
  }

  const result = spawnSync("bash", [scriptPath, ...args], {
    cwd: fixtureDir,
    encoding: "utf8",
    timeout: 20_000,
    env: {
      PATH: `${binDir}${path.delimiter}/usr/bin${path.delimiter}/bin`,
      PHASE15_COMMAND_LOG: logPath,
      PHASE15_BUILD_EXIT: String(buildExitCode),
      DEPLOY_HOST: "phase15.invalid",
      DEPLOY_DIR: "/opt/phase15-fixture",
      DEPLOY_SERVICE: "phase15-fixture.service",
      DEPLOY_BACKUP_KEEP: "3",
    },
  });
  assert.ifError(result.error);
  const calls = fs.readFileSync(logPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  return { result, calls };
}

test("Phase 1.5 source: shell preserves theme and four fonts without eager player loading", () => {
  assertShell(fs.readFileSync(path.join(CLIENT_DIR, "index.html"), "utf8"));
});

test("Phase 1.5 source: static assets define the compact pink-purple S identity and manifest", () => {
  const favicon = fs.readFileSync(path.join(CLIENT_STATIC_DIR, "favicon.svg"), "utf8");
  assert.match(favicon, /<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*viewBox="0 0 64 64"/);
  assert.match(favicon, /<path\b[^>]*stroke="url\(#s\)"/);
  assert.match(favicon, /stop-color="#ec9ac1"/);
  assert.match(favicon, /stop-color="#a78bda"/);
  assert.ok(Buffer.byteLength(favicon) < 1024, "favicon should remain compact");
  assert.doesNotMatch(favicon, /<script\b|<foreignObject\b/i);
  assertManifest(JSON.parse(fs.readFileSync(path.join(CLIENT_STATIC_DIR, "manifest.webmanifest"), "utf8")));
});

test("Phase 1.5 source: Vite discovers the ESM config and copies only client static assets", async () => {
  assert.equal(fs.existsSync(path.join(ROOT_DIR, "vite.config.ts")), false);
  const tsconfig = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "tsconfig.json"), "utf8"));
  assert.ok(tsconfig.include.includes("vite.config.mts"));
  assert.ok(!tsconfig.include.includes("vite.config.ts"));

  // 仅加载配置，不构建应用或启动服务。
  const { loadConfigFromFile } = await import("vite");
  const loaded = await loadConfigFromFile({ command: "build", mode: "test" }, undefined, ROOT_DIR, "silent");
  assert.ok(loaded, "Vite should automatically find vite.config.mts");
  assert.equal(loaded.path, path.join(ROOT_DIR, "vite.config.mts"));
  assert.equal(loaded.config.root, CLIENT_DIR);
  assert.equal(loaded.config.publicDir, CLIENT_STATIC_DIR);
  assert.equal(loaded.config.build.outDir, DIST_CLIENT_DIR);
  assert.equal(loaded.config.build.emptyOutDir, true);
  assert.equal(loaded.config.build.cssCodeSplit, true);
});

test("Phase 1.5 deploy: local checks, build, and tests precede every remote operation", (t) => {
  const { result, calls } = runMockDeployment(t);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls.slice(0, 3), [
    { command: "npm", args: ["run", "check"] },
    { command: "npm", args: ["run", "build"] },
    { command: "npm", args: ["test"] },
  ]);
  assert.ok(calls.findIndex((call) => call.command === "ssh") >= 3);
  const remoteCommands = calls.filter((call) => call.command === "ssh").map((call) => call.args.at(-1));
  assert.ok(remoteCommands.includes(
    "set -e; cd '/opt/phase15-fixture'; npm run check:server && npm run check:client && npm run check:shell && test -f dist/client/index.html",
  ), "远端仅执行无需 devDependencies 的检查，并确认构建入口存在");
  for (const command of remoteCommands) {
    assert.doesNotMatch(command, /npm run check(?=\s|$)|npm run check:ts|npm run build|\btsc\b|\bvite\b/);
  }

  const syncs = calls.filter((call) => call.command === "rsync");
  assert.equal(syncs.length, 2);
  const codeArgs = syncs[0].args;
  assert.ok(!codeArgs.some((arg) => arg.startsWith("--delete")), "non-dist directories must not be delete-synced");
  for (const source of ["./src", "./public", "./tsconfig.json", "./vite.config.mts"]) {
    assert.ok(codeArgs.includes(source), `deployment should include ${source}`);
  }
  assert.ok(codeArgs.some((arg, index) => arg === "--exclude" && codeArgs[index + 1] === ".runtime.env"));
  assert.ok(!codeArgs.includes("./.runtime.env"));
  assert.equal(codeArgs.at(-1), "phase15.invalid:/opt/phase15-fixture/");
  assert.deepEqual(syncs[1].args, [
    "-a", "--delete", "./dist/", "phase15.invalid:/opt/phase15-fixture/dist/",
  ], "stale build deletion must be confined to the remote dist directory");
});

test("Phase 1.5 deploy: --no-test still builds before syncing dist", (t) => {
  const { result, calls } = runMockDeployment(t, ["--no-test"]);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(calls.filter((call) => call.command === "npm").map((call) => call.args), [
    ["run", "check"], ["run", "build"],
  ]);
  assert.ok(calls.findIndex((call) => call.command === "rsync") > 1);
});

test("Phase 1.5 deploy: a failed local build prevents backups, syncs, and restarts", (t) => {
  const { result, calls } = runMockDeployment(t, [], 23);
  assert.equal(result.status, 23);
  assert.deepEqual(calls, [
    { command: "npm", args: ["run", "check"] },
    { command: "npm", args: ["run", "build"] },
  ]);
});

test("Phase 1.5 source: authorized server DS_Store has been removed", () => {
  assert.equal(fs.existsSync(path.join(ROOT_DIR, "src/server/.DS_Store")), false);
});

test("Phase 1.5 dist: root favicon and manifest are copied unchanged with valid icon targets", () => {
  for (const filename of ["favicon.svg", "manifest.webmanifest"]) {
    assert.deepEqual(readBuiltFile(filename), fs.readFileSync(path.join(CLIENT_STATIC_DIR, filename)));
  }
  const manifest = JSON.parse(readBuiltFile("manifest.webmanifest").toString("utf8"));
  assertManifest(manifest);
  for (const icon of manifest.icons) {
    assert.match(icon.src, /^\/[^?#]+$/);
    readBuiltFile(icon.src.slice(1));
  }
  readBuiltFile("assets/img/decor/sulong-mascot-v3.webp");
});

test("Phase 1.5 dist: built shell keeps branding, theme, fonts, and no eager player preload", () => {
  assertShell(readBuiltFile("index.html").toString("utf8"));
});
