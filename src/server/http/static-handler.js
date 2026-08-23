"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const NO_STORE_EXTS = new Set([".html"]);

// 静态资源在运行期不会变化，读取结果连同内容哈希 ETag 一起常驻内存。
const FILE_CACHE = new Map();
const FILE_CACHE_MAX_ENTRIES = 200;

function trimFileCache() {
  while (FILE_CACHE.size > FILE_CACHE_MAX_ENTRIES) {
    FILE_CACHE.delete(FILE_CACHE.keys().next().value);
  }
}

function decodeRequestPath(rawPathname) {
  try {
    return decodeURIComponent(rawPathname);
  } catch {
    return "";
  }
}

function createStaticHandler({ publicDir }) {
  return function sendStatic(req, res) {
    const requestUrl = new URL(req.url, "http://127.0.0.1");
    const rawPath = decodeRequestPath(requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname);

    if (!rawPath) {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }

    const normalized = path.normalize(rawPath).replace(/^(\.\.[/\\])+/, "");
    const filePath = path.join(publicDir, normalized);

    if (!filePath.startsWith(publicDir)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404);
        res.end("Not Found");
        return;
      }

      const ext = path.extname(filePath);
      const cacheControl = NO_STORE_EXTS.has(ext) ? "no-store" : "no-cache";
      const cached = FILE_CACHE.get(filePath);
      const unchanged = cached !== undefined && cached.data.equals(data);
      const etag = unchanged ? cached.etag : `"${crypto.createHash("sha1").update(data).digest("hex")}"`;
      if (!unchanged) {
        FILE_CACHE.set(filePath, { data, etag });
        trimFileCache();
      }

      // 命中协商缓存时直接回 304，不再传输文件内容。
      if (req.method !== "HEAD" && req.headers["if-none-match"] === etag) {
        res.writeHead(304, { "cache-control": cacheControl, etag });
        res.end();
        return;
      }

      res.writeHead(200, {
        "content-type": MIME_TYPES[ext] || "application/octet-stream",
        "cache-control": cacheControl,
        etag,
        "x-content-type-options": "nosniff",
      });
      res.end(req.method === "HEAD" ? undefined : data);
    });
  };
}

module.exports = {
  createStaticHandler,
};
