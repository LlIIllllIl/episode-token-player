import path from "node:path";
import { fileURLToPath } from "node:url";
import preact from "@preact/preset-vite";
import { defineConfig } from "vite";

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_ROOT = path.resolve(ROOT_DIR, "src/client");
const OUT_DIR = path.resolve(ROOT_DIR, "dist/client");

export default defineConfig({
  root: CLIENT_ROOT,
  publicDir: path.join(CLIENT_ROOT, "static"),
  base: "/",
  plugins: [preact()],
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
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        // hls.js 只在进入播放时动态 import；单独拆包确保首屏永不请求。
        manualChunks(id) {
          if (id.includes("node_modules/hls.js")) {
            return "hls";
          }
          if (id.includes("node_modules/preact") || id.includes("node_modules/@preact/signals")) {
            return "framework";
          }
          if (id.includes("node_modules/lucide-preact")) {
            return "icons";
          }
          return undefined;
        },
      },
    },
  },
});
