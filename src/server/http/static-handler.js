"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".woff2": "font/woff2",
};

const NO_STORE_EXTS = new Set([".html"]);
const COMPRESSIBLE_EXTS = new Set([".html", ".css", ".js", ".mjs", ".json", ".webmanifest", ".svg"]);
const COMPRESS_MIN_BYTES = 1024;
const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
const HASHED_BUNDLE_PATTERN = /^\/assets\/.+-[A-Za-z0-9_-]{8,}\.(?:js|mjs|css|woff2|webp|png|svg)$/;
const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

// 每次先校验文件元数据；内容、哈希及压缩结果只在 mtimeMs 或 size 改变时重建。
const FILE_CACHE = new Map();
const FILE_CACHE_MAX_ENTRIES = 200;

function trimFileCache() {
  while (FILE_CACHE.size > FILE_CACHE_MAX_ENTRIES) {
    FILE_CACHE.delete(FILE_CACHE.keys().next().value);
  }
}

function getFileEntry(filePath, stats) {
  const cached = FILE_CACHE.get(filePath);
  if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
    return cached.ready;
  }

  const entry = {
    mtimeMs: stats.mtimeMs,
    size: stats.size,
    data: null,
    baseHash: "",
    gzip: null,
    br: null,
  };
  // 同一版本的并发请求共享读取任务；旧读取完成时不会覆盖新版本的缓存。
  entry.ready = new Promise((resolve, reject) => {
    fs.readFile(filePath, (error, data) => {
      if (error) {
        reject(error);
        return;
      }
      entry.data = data;
      entry.baseHash = crypto.createHash("sha1").update(data).digest("hex");
      resolve(entry);
    });
  }).catch((error) => {
    if (FILE_CACHE.get(filePath) === entry) {
      FILE_CACHE.delete(filePath);
    }
    throw error;
  });
  FILE_CACHE.set(filePath, entry);
  trimFileCache();
  return entry.ready;
}

function decodeRequestPath(rawPathname) {
  try {
    return decodeURIComponent(rawPathname);
  } catch {
    return "";
  }
}

function selectEncoding(acceptEncodingHeader, compressible) {
  if (!compressible || typeof acceptEncodingHeader !== "string" || !acceptEncodingHeader) {
    return "";
  }
  if (/\bbr\b/i.test(acceptEncodingHeader)) {
    return "br";
  }
  if (/\bgzip\b/i.test(acceptEncodingHeader)) {
    return "gzip";
  }
  return "";
}

function resolveCacheControl(ext, rawPath, requestUrl) {
  if (NO_STORE_EXTS.has(ext)) {
    return "no-store";
  }
  if (
    requestUrl.searchParams.has("v")
    || HASHED_BUNDLE_PATTERN.test(rawPath)
    || rawPath.startsWith("/assets/js/vendor/")
    || rawPath.startsWith("/assets/css/vendor/")
  ) {
    return IMMUTABLE_CACHE_CONTROL;
  }
  return "no-cache";
}

function getCompressedPayload(entry, encoding) {
  if (encoding === "br") {
    if (!entry.br) {
      entry.br = zlib.brotliCompressSync(entry.data, {
        params: {
          [zlib.constants.BROTLI_PARAM_QUALITY]: 5,
        },
      });
    }
    return entry.br;
  }
  if (encoding === "gzip") {
    if (!entry.gzip) {
      entry.gzip = zlib.gzipSync(entry.data, { level: 6 });
    }
    return entry.gzip;
  }
  return entry.data;
}

function createStaticHandler({ publicDir }) {
  const rootDir = path.resolve(publicDir);
  return function sendStatic(req, res) {
    const method = req.method || "GET";
    const sendError = (status, message, headers = {}) => {
      res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
      res.end(method === "HEAD" ? undefined : message);
    };
    if (method !== "GET" && method !== "HEAD") {
      sendError(405, "Method Not Allowed", { allow: "GET, HEAD" });
      return;
    }

    const requestUrl = new URL(req.url, "http://127.0.0.1");
    const rawPath = decodeRequestPath(requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname);

    if (!rawPath || rawPath.includes("\0")) {
      sendError(400, "Bad Request");
      return;
    }

    // resolve 后按目录边界比较：startsWith 纯前缀匹配会把 /public-evil 这类
    // 同级目录也放进来，因此必须补上分隔符（或直接等于 publicDir）。
    const filePath = path.resolve(rootDir, `.${path.sep}${rawPath}`);

    if (filePath !== rootDir && !filePath.startsWith(`${rootDir}${path.sep}`)) {
      sendError(403, "Forbidden");
      return;
    }

    fs.stat(filePath, (err, stats) => {
      if (err || !stats.isFile()) {
        FILE_CACHE.delete(filePath);
        sendError(404, "Not Found");
        return;
      }

      getFileEntry(filePath, stats).then((entry) => {
        const ext = path.extname(filePath);
        const compressible = COMPRESSIBLE_EXTS.has(ext) && entry.data.length >= COMPRESS_MIN_BYTES;
        const encoding = selectEncoding(req.headers?.["accept-encoding"], compressible);
        const etag = encoding ? `"${entry.baseHash}-${encoding}"` : `"${entry.baseHash}"`;
        const headers = {
          ...SECURITY_HEADERS,
          "cache-control": resolveCacheControl(ext, rawPath, requestUrl),
          etag,
          "content-type": MIME_TYPES[ext] || "application/octet-stream",
        };
        if (compressible) {
          headers.vary = "Accept-Encoding";
        }
        if (encoding) {
          headers["content-encoding"] = encoding;
        }

        // GET 与 HEAD 均参与协商缓存，304 和 HEAD 都不返回响应体。
        if (req.headers?.["if-none-match"] === etag) {
          res.writeHead(304, headers);
          res.end();
          return;
        }

        const payload = getCompressedPayload(entry, encoding);
        res.writeHead(200, headers);
        res.end(method === "HEAD" ? undefined : payload);
      }, () => sendError(404, "Not Found"));
    });
  };
}

module.exports = {
  createStaticHandler,
};
