import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import preact from "@preact/preset-vite";
import { defineConfig, type Plugin } from "vite";

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_ROOT = path.resolve(ROOT_DIR, "src/client");
const OUT_DIR = path.resolve(ROOT_DIR, "dist/client");
const LEGACY_JS_DIR = path.resolve(ROOT_DIR, "public/assets/js");
const LEGACY_CSS_DIR = path.resolve(ROOT_DIR, "public/assets/css");
const LEGACY_IMG_DIR = path.resolve(ROOT_DIR, "public/assets/img");

const IMAGE_MIME: Record<string, string> = {
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".ico": "image/x-icon",
};

function stripLegacyVersionQuery(): Plugin {
  return {
    name: "strip-legacy-version-query",
    enforce: "pre",
    async resolveId(source, importer, options) {
      if (!source.includes("?v=")) {
        return null;
      }
      const cleanSource = source.split("?")[0];
      const isLegacyImporter = importer?.startsWith(LEGACY_JS_DIR) || importer?.startsWith(LEGACY_CSS_DIR);
      if (isLegacyImporter || cleanSource.startsWith("@legacy")) {
        return this.resolve(cleanSource, importer, { ...options, skipSelf: true });
      }
      return null;
    },
  };
}

function copyDecorImages(): Plugin {
  return {
    name: "copy-decor-images",
    configureServer(server) {
      server.middlewares.use("/assets/img", (req, res, next) => {
        const pathname = decodeURIComponent((req.url || "/").split("?")[0]);
        const target = path.resolve(LEGACY_IMG_DIR, `.${path.sep}${pathname}`);
        if (target !== LEGACY_IMG_DIR && !target.startsWith(`${LEGACY_IMG_DIR}${path.sep}`)) {
          res.statusCode = 403;
          res.end("Forbidden");
          return;
        }
        fs.readFile(target, (err, data) => {
          if (err) {
            next();
            return;
          }
          res.setHeader("Content-Type", IMAGE_MIME[path.extname(target)] || "application/octet-stream");
          res.end(data);
        });
      });
    },
    async closeBundle() {
      const destDir = path.join(OUT_DIR, "assets/img");
      await fsp.mkdir(path.dirname(destDir), { recursive: true });
      await fsp.cp(LEGACY_IMG_DIR, destDir, { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  root: CLIENT_ROOT,
  publicDir: path.join(CLIENT_ROOT, "static"),
  base: "/",
  plugins: [preact(), stripLegacyVersionQuery(), copyDecorImages()],
  resolve: {
    alias: [
      { find: "@legacy-css", replacement: LEGACY_CSS_DIR },
      { find: "@legacy", replacement: LEGACY_JS_DIR },
      { find: /^fscreen$/, replacement: path.join(LEGACY_JS_DIR, "vendor/fscreen-1.2.0/fscreen.esm.js") },
      { find: /^lit-html$/, replacement: path.join(LEGACY_JS_DIR, "vendor/lit-html-2.8.0/lit-html.js") },
      { find: /^lit-html\/(.*)$/, replacement: `${path.join(LEGACY_JS_DIR, "vendor/lit-html-2.8.0")}/$1` },
      { find: /^@floating-ui\/dom$/, replacement: path.join(LEGACY_JS_DIR, "vendor/floating-ui-1.8.0/dom.mjs") },
      { find: /^@floating-ui\/core$/, replacement: path.join(LEGACY_JS_DIR, "vendor/floating-ui-1.8.0/core.mjs") },
      { find: /^@floating-ui\/utils\/dom$/, replacement: path.join(LEGACY_JS_DIR, "vendor/floating-ui-1.8.0/utils-dom.mjs") },
      { find: /^@floating-ui\/utils$/, replacement: path.join(LEGACY_JS_DIR, "vendor/floating-ui-1.8.0/utils.mjs") },
      { find: /^media-captions$/, replacement: path.join(LEGACY_JS_DIR, "vendor/media-captions-1.0.4/prod.js") },
    ],
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:4174",
    },
  },
  build: {
    outDir: OUT_DIR,
    emptyOutDir: true,
    target: "es2020",
    cssCodeSplit: true,
    chunkSizeWarningLimit: 1100,
  },
});
