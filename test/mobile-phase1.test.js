const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadConfig } = require("../src/server/config");
const { createStaticHandler } = require("../src/server/http/static-handler");

const ROOT_DIR = path.resolve(__dirname, "..");
const CLIENT_SRC_DIR = path.join(ROOT_DIR, "src/client");
const DIST_CLIENT_DIR = path.join(ROOT_DIR, "dist/client");
const DIST_ASSETS_DIR = path.join(DIST_CLIENT_DIR, "assets");

function walkFiles(dir, predicate = () => true) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, predicate));
    } else if (predicate(fullPath, entry)) {
      results.push(fullPath);
    }
  }
  return results;
}

function invokeStaticHandler(handler, urlPath) {
  return new Promise((resolve) => {
    const headers = {};
    let statusCode = 0;
    const chunks = [];
    const req = {
      method: "GET",
      url: urlPath,
      headers: {},
    };
    const res = {
      writeHead(code, nextHeaders = {}) {
        statusCode = code;
        for (const [key, val] of Object.entries(nextHeaders)) {
          headers[key.toLowerCase()] = val;
        }
      },
      setHeader(key, val) {
        headers[key.toLowerCase()] = val;
      },
      end(chunk) {
        if (chunk) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        resolve({
          statusCode,
          headers,
          body: Buffer.concat(chunks),
        });
      },
    };
    handler(req, res);
  });
}

test("Phase 1 dist/client/index.html preserves Google Fonts and avoids eager player preload", () => {
  const indexPath = path.join(DIST_CLIENT_DIR, "index.html");
  assert.equal(fs.existsSync(indexPath), true, "dist/client/index.html should exist");
  const html = fs.readFileSync(indexPath, "utf8");

  assert.match(html, /<div id="app"><\/div>/);
  for (const fontName of ["Caveat", "Patrick+Hand", "Permanent+Marker", "ZCOOL+KuaiLe"]) {
    assert.ok(html.includes(fontName), `expected Google Font ${fontName} in built index.html`);
  }

  assert.doesNotMatch(html, /importmap/i);
  assert.doesNotMatch(html, /unified-media-player/i);
  assert.doesNotMatch(html, /vidstack/i);
});

test("Phase 1 entry chunks isolate Vidstack and HLS into lazy chunks", () => {
  const assetFiles = fs.readdirSync(DIST_ASSETS_DIR);
  const entryJsFile = assetFiles.find((name) => /^index-.*\.js$/.test(name));
  const entryCssFile = assetFiles.find((name) => /^index-.*\.css$/.test(name));
  const lazyPlayerJsFile = assetFiles.find((name) => /^unified-media-player-.*\.js$/.test(name));
  const lazyThemeCssFile = assetFiles.find((name) => /^theme-.*\.css$/.test(name));
  const lazyVideoCssFile = assetFiles.find((name) => /^video-.*\.css$/.test(name));
  const lazyOverridesCssFile = assetFiles.find((name) => /^player-overrides-.*\.css$/.test(name));

  assert.ok(entryJsFile, "entry JS bundle should exist");
  assert.ok(entryCssFile, "entry CSS bundle should exist");
  assert.ok(lazyPlayerJsFile, "lazy unified-media-player chunk should exist");
  assert.ok(lazyThemeCssFile, "lazy Vidstack theme CSS chunk should exist");
  assert.ok(lazyVideoCssFile, "lazy Vidstack video layout CSS chunk should exist");
  assert.ok(lazyOverridesCssFile, "lazy player-overrides CSS chunk should exist");

  const entryJs = fs.readFileSync(path.join(DIST_ASSETS_DIR, entryJsFile), "utf8");
  const entryCss = fs.readFileSync(path.join(DIST_ASSETS_DIR, entryCssFile), "utf8");
  const lazyPlayerJs = fs.readFileSync(path.join(DIST_ASSETS_DIR, lazyPlayerJsFile), "utf8");
  const lazyOverridesCss = fs.readFileSync(path.join(DIST_ASSETS_DIR, lazyOverridesCssFile), "utf8");

  const staticImports = entryJs.match(/import\s*[^;]*from\s*["'][^"']+["']/g) || [];
  for (const imp of staticImports) {
    assert.doesNotMatch(imp, /unified-media-player|vidstack/, "entry must not statically import player chunks");
  }

  assert.doesNotMatch(entryCss, /\.vds-/, "entry CSS must not contain Vidstack rules");
  assert.match(lazyOverridesCss, /\.vds-video-layout/);
  assert.ok(lazyPlayerJs.length > 100 * 1024, "lazy player bundle should hold media engine code");
});

test("Phase 1 copies responsive mascot webp assets to dist/client/assets/img/decor", () => {
  const decorDir = path.join(DIST_ASSETS_DIR, "img/decor");
  for (const filename of [
    "sulong-mascot-v3-sm.webp",
    "sulong-mascot-v3.webp",
    "pangbao-mascot-v4-sm.webp",
    "pangbao-mascot-v4.webp",
  ]) {
    assert.equal(
      fs.existsSync(path.join(decorDir, filename)),
      true,
      `expected ${filename} in dist/client/assets/img/decor/`,
    );
  }
});

test("Phase 1 source unlocks root document scroll and avoids window.confirm", () => {
  const resetCss = fs.readFileSync(path.join(CLIENT_SRC_DIR, "styles/reset.css"), "utf8");
  assert.doesNotMatch(
    resetCss,
    /(?:html|body)[^{]*\{[^}]*overflow\s*:\s*hidden/i,
    "reset.css must not lock html or body with overflow: hidden",
  );

  const clientCodeFiles = walkFiles(CLIENT_SRC_DIR, (file) => /\.(ts|tsx|js|jsx)$/.test(file));
  assert.ok(clientCodeFiles.length > 0);
  for (const filePath of clientCodeFiles) {
    const content = fs.readFileSync(filePath, "utf8");
    assert.doesNotMatch(
      content,
      /\bwindow\.confirm\s*\(/,
      `${path.relative(ROOT_DIR, filePath)} should use ConfirmSheet instead of window.confirm`,
    );
  }
});

test("Phase 1 server config switches between dist/client and FRONTEND_MODE=legacy", () => {
  const defaultConfig = loadConfig({ ...process.env, FRONTEND_MODE: "" });
  assert.equal(defaultConfig.publicDir, DIST_CLIENT_DIR);

  const legacyConfig = loadConfig({ ...process.env, FRONTEND_MODE: "legacy" });
  assert.equal(legacyConfig.publicDir, path.join(ROOT_DIR, "public"));
});

test("Phase 1 static-handler serves dist index.html as no-store and hashed bundles as immutable", async () => {
  const handler = createStaticHandler({ publicDir: DIST_CLIENT_DIR });
  const assetFiles = fs.readdirSync(DIST_ASSETS_DIR);
  const entryJsFile = assetFiles.find((name) => /^index-.*\.js$/.test(name));
  assert.ok(entryJsFile);

  const rootRes = await invokeStaticHandler(handler, "/");
  assert.equal(rootRes.statusCode, 200);
  assert.equal(rootRes.headers["cache-control"], "no-store");
  assert.match(rootRes.body.toString("utf8"), /<div id="app"><\/div>/);

  const bundleRes = await invokeStaticHandler(handler, `/assets/${entryJsFile}`);
  assert.equal(bundleRes.statusCode, 200);
  assert.equal(bundleRes.headers["cache-control"], "public, max-age=31536000, immutable");
});
