"use strict";

const crypto = require("node:crypto");
const dns = require("node:dns");
const { safeCompare } = require("../utils/auth");
const { resolveAndValidateFeedUrl } = require("./idol-feed-sync");
const { createMediaDiskCache } = require("./media-disk-cache");

const MEDIA_PROXY_PATH = "/api/idol-feed/media-proxy";
// 签名派生上下文：与目标 URL 一起参与 HMAC，避免把 PLAYER_TOKEN 直接暴露在图片地址里。
const SIGNING_CONTEXT = "idol-feed-media-proxy-v1";
const SIGNATURE_LENGTH = 32;
const MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 15000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_MAX_CONCURRENT_FETCHES = 8;
// L1 内存热缓存：提高单图上限到 6MB，让活跃灯箱里的微博原图也能命中热缓存，
// 更长期的大容量持久化交给 L2 磁盘 LRU 缓存。
const DEFAULT_CACHE_MAX_BYTES = 32 * 1024 * 1024;
const DEFAULT_CACHE_MAX_ENTRY_BYTES = 6 * 1024 * 1024;
const DEFAULT_CACHE_TTL_MS = 10 * 60 * 1000;
const DEFAULT_DISK_CACHE_MAX_BYTES = 512 * 1024 * 1024;
const DEFAULT_DISK_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MEDIA_BROWSER_CACHE_CONTROL = "private, max-age=604800";
// 浏览器 UA 是绕过微博/B站图床防盗链的必要条件；带自定义 UA 会被直接 403。
const BROWSER_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
  + "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";
const IMAGE_ACCEPT = "image/avif,image/webp,image/apng,image/*,*/*;q=0.8";
const REDIRECT_STATUSES = Object.freeze([301, 302, 303, 307, 308]);

// 严格图床白名单：主机精确匹配或 `.domain` 后缀匹配；referer 为空表示不伪造来源。
const MEDIA_HOST_RULES = Object.freeze([
  { domain: "sinaimg.cn", referer: "https://weibo.com/" },
  { domain: "sinaimg.com", referer: "https://weibo.com/" },
  { domain: "hdslb.com", referer: "https://www.bilibili.com/" },
  { domain: "biliimg.com", referer: "https://www.bilibili.com/" },
  { domain: "cdninstagram.com", referer: "" },
  { domain: "fbcdn.net", referer: "" },
  { domain: "pbs.twimg.com", referer: "" },
  { domain: "ytimg.com", referer: "" },
]);

function normalizeHostname(hostname) {
  return String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
}

function matchMediaHost(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) {
    return null;
  }
  for (const rule of MEDIA_HOST_RULES) {
    if (host === rule.domain || host.endsWith(`.${rule.domain}`)) {
      return rule;
    }
  }
  return null;
}

// 解析并校验可代理图片地址：仅 http/https、无账号凭据、主机命中图床白名单。
function parseProxyableMediaUrl(rawUrl) {
  const raw = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!raw || raw.length > 4096) {
    return null;
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return null;
  }
  if (url.username || url.password) {
    return null;
  }
  const rule = matchMediaHost(url.hostname);
  if (!rule) {
    return null;
  }
  return { url, rule };
}

function isProxyableMediaUrl(rawUrl) {
  return Boolean(parseProxyableMediaUrl(rawUrl));
}

function deriveSigningKey(secret) {
  return crypto.createHmac("sha256", String(secret)).update(SIGNING_CONTEXT).digest();
}

// 对目标 URL 生成确定性签名；同一图片永远得到同一地址，可稳定命中浏览器缓存。
function signMediaProxyUrl(rawUrl, secret) {
  if (!secret) {
    return "";
  }
  const raw = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!isProxyableMediaUrl(raw)) {
    return "";
  }
  return crypto
    .createHmac("sha256", deriveSigningKey(secret))
    .update(raw)
    .digest("hex")
    .slice(0, SIGNATURE_LENGTH);
}

function verifyMediaProxySignature(rawUrl, sig, secret) {
  const expected = signMediaProxyUrl(rawUrl, secret);
  if (!expected) {
    return false;
  }
  const provided = typeof sig === "string" ? sig.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{32}$/.test(provided)) {
    return false;
  }
  return safeCompare(provided, expected);
}

function buildMediaProxyUrl(rawUrl, secret) {
  const raw = typeof rawUrl === "string" ? rawUrl.trim() : "";
  const sig = signMediaProxyUrl(raw, secret);
  if (!sig) {
    return "";
  }
  return `${MEDIA_PROXY_PATH}?url=${encodeURIComponent(raw)}&sig=${sig}`;
}

// 微博原图（mw2000 / large 等）单张可达 2~6MB，时间轴/画报并发加载会打满服务器带宽；
// 在不改写数据库原值的前提下派生轻量 orj480 缩略图供列表使用、mw1024 中大图供灯箱默认查看，原图按需加载。
function deriveWeiboThumbUrl(rawUrl) {
  const parsed = parseProxyableMediaUrl(rawUrl);
  if (!parsed) {
    return "";
  }
  if (parsed.rule.domain !== "sinaimg.cn" && parsed.rule.domain !== "sinaimg.com") {
    return "";
  }
  const nextPath = parsed.url.pathname.replace(
    /^\/(?:large|mw2000|mw1024|mw690)\//i,
    "/orj480/",
  );
  if (nextPath === parsed.url.pathname) {
    return "";
  }
  const clone = new URL(parsed.url.toString());
  clone.pathname = nextPath;
  return clone.toString();
}

function deriveWeiboMediumUrl(rawUrl) {
  const parsed = parseProxyableMediaUrl(rawUrl);
  if (!parsed) {
    return "";
  }
  if (parsed.rule.domain !== "sinaimg.cn" && parsed.rule.domain !== "sinaimg.com") {
    return "";
  }
  const nextPath = parsed.url.pathname.replace(
    /^\/(?:large|mw2000)\//i,
    "/mw1024/",
  );
  if (nextPath === parsed.url.pathname) {
    return "";
  }
  const clone = new URL(parsed.url.toString());
  clone.pathname = nextPath;
  return clone.toString();
}

// 接口返回层重写：不改写 MySQL 原始数据，存量动态也能立即走代理。
// 显式配置了外部代理基址时保持原样，由同步层负责外部代理地址。
function rewritePostMediaForProxy(post, { secret, mediaProxyBase } = {}) {
  if (!post || typeof post !== "object") {
    return post;
  }
  if (String(mediaProxyBase || "").trim()) {
    return post;
  }
  if (!secret) {
    return post;
  }

  const rewrite = (value) => {
    if (typeof value !== "string") {
      return value;
    }
    const proxied = buildMediaProxyUrl(value, secret);
    return proxied || value;
  };

  const media = Array.isArray(post.media)
    ? post.media.map((item) => {
      if (!item || typeof item !== "object") {
        return item;
      }
      const next = { ...item };
      if (next.type === "video") {
        // 视频播放页与 embedUrl 必须保持原始白名单地址，只代理封面图。
        if (typeof next.thumbUrl === "string") {
          const thumbSource = deriveWeiboThumbUrl(next.thumbUrl) || next.thumbUrl;
          next.thumbUrl = rewrite(thumbSource);
        }
        return next;
      }
      const rawUrl = typeof next.url === "string" ? next.url : "";
      if (rawUrl) {
        next.url = rewrite(rawUrl);
      }
      if (typeof next.mediumUrl === "string" && next.mediumUrl.trim()) {
        next.mediumUrl = rewrite(next.mediumUrl);
      } else if (rawUrl) {
        const derivedMedium = deriveWeiboMediumUrl(rawUrl);
        if (derivedMedium) {
          next.mediumUrl = rewrite(derivedMedium);
        }
      }
      if (typeof next.thumbUrl === "string" && next.thumbUrl.trim()) {
        next.thumbUrl = rewrite(next.thumbUrl);
      } else if (rawUrl) {
        const derivedThumb = deriveWeiboThumbUrl(rawUrl);
        if (derivedThumb) {
          next.thumbUrl = rewrite(derivedThumb);
        }
      }
      return next;
    })
    : post.media;

  return {
    ...post,
    media,
    authorAvatarUrl: typeof post.authorAvatarUrl === "string"
      ? rewrite(post.authorAvatarUrl)
      : post.authorAvatarUrl,
  };
}

function errorResult(status, message, extraHeaders = {}) {
  return {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      ...extraHeaders,
    },
    body: Buffer.from(JSON.stringify({ ok: false, message })),
  };
}

function computeImageEtag(body) {
  if (!Buffer.isBuffer(body) || body.length === 0) {
    return "";
  }
  const digest = crypto.createHash("sha256").update(body).digest("hex").slice(0, 24);
  return `"${digest}"`;
}

function matchesIfNoneMatch(headerValue, etag) {
  if (!headerValue || !etag) {
    return false;
  }
  const normalizedTarget = String(etag).trim().replace(/^W\//i, "");
  return String(headerValue)
    .split(",")
    .some((part) => {
      const token = part.trim();
      return token === "*" || token.replace(/^W\//i, "") === normalizedTarget;
    });
}

function successHeaders(mime, length, etag = "") {
  return {
    "content-type": mime,
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "referrer-policy": "no-referrer",
    "cache-control": MEDIA_BROWSER_CACHE_CONTROL,
    ...(etag ? { etag } : {}),
    ...(length > 0 ? { "content-length": String(length) } : {}),
  };
}

function notModifiedHeaders(mime, etag) {
  return {
    ...(mime ? { "content-type": mime } : {}),
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "referrer-policy": "no-referrer",
    "cache-control": MEDIA_BROWSER_CACHE_CONTROL,
    ...(etag ? { etag } : {}),
  };
}

async function cancelBody(response) {
  try {
    await response?.body?.cancel?.();
  } catch {
    // 连接已关闭时忽略。
  }
}

// 流式读取并累加字节数，超过上限立即取消读取，避免把超大图完整拉进内存。
// 区分“超过上限”与“上游读取中断/超时”，避免把超时误报成体积超限。
async function readBodyWithLimit(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== "function") {
    if (typeof response.arrayBuffer !== "function") {
      return { ok: false, reason: "read_error" };
    }
    try {
      const buffer = Buffer.from(await response.arrayBuffer());
      return buffer.length > maxBytes
        ? { ok: false, reason: "too_large" }
        : { ok: true, buffer };
    } catch {
      return { ok: false, reason: "read_error" };
    }
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // 忽略取消异常。
        }
        return { ok: false, reason: "too_large" };
      }
      chunks.push(Buffer.from(value));
    }
  } catch {
    try {
      await reader.cancel();
    } catch {
      // 忽略取消异常。
    }
    return { ok: false, reason: "read_error" };
  }
  return { ok: true, buffer: Buffer.concat(chunks) };
}

function createIdolFeedMediaProxyService({
  secret,
  fetchImpl = globalThis.fetch,
  resolver = dns.promises.lookup,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_BYTES,
  maxConcurrentFetches = DEFAULT_MAX_CONCURRENT_FETCHES,
  cacheMaxBytes = DEFAULT_CACHE_MAX_BYTES,
  cacheMaxEntryBytes = DEFAULT_CACHE_MAX_ENTRY_BYTES,
  cacheTtlMs = DEFAULT_CACHE_TTL_MS,
  diskCache = null,
  diskCacheDir = "",
  diskCacheMaxBytes = DEFAULT_DISK_CACHE_MAX_BYTES,
  diskCacheTtlMs = DEFAULT_DISK_CACHE_TTL_MS,
  now = Date.now,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("idol feed media proxy requires fetch");
  }
  const signingSecret = String(secret || "");
  const limit = Number.isSafeInteger(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_MAX_BYTES;
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;
  const concurrencyLimit = Number.isSafeInteger(maxConcurrentFetches) && maxConcurrentFetches > 0
    ? maxConcurrentFetches
    : DEFAULT_MAX_CONCURRENT_FETCHES;
  const maxCacheTotal = Number.isSafeInteger(cacheMaxBytes) && cacheMaxBytes >= 0
    ? cacheMaxBytes
    : DEFAULT_CACHE_MAX_BYTES;
  const maxCacheEntry = Number.isSafeInteger(cacheMaxEntryBytes) && cacheMaxEntryBytes > 0
    ? cacheMaxEntryBytes
    : DEFAULT_CACHE_MAX_ENTRY_BYTES;
  const ttlMs = Number.isFinite(cacheTtlMs) && cacheTtlMs > 0 ? cacheTtlMs : DEFAULT_CACHE_TTL_MS;
  const resolvedDiskCache = diskCache
    || (diskCacheDir && Number.isSafeInteger(diskCacheMaxBytes) && diskCacheMaxBytes > 0
      ? createMediaDiskCache({
        dir: diskCacheDir,
        maxBytes: diskCacheMaxBytes,
        maxEntryBytes: limit,
        ttlMs: diskCacheTtlMs,
        now,
      })
      : null);

  // L1 有界内存 LRU 热缓存 + L2 有界本地磁盘 LRU + 进行中请求去重 + 上游并发限流。
  const cache = new Map();
  let cacheBytes = 0;
  const inflight = new Map();
  let activeFetches = 0;
  const waitQueue = [];

  function deleteCacheKey(key) {
    const existing = cache.get(key);
    if (!existing) {
      return;
    }
    cacheBytes = Math.max(0, cacheBytes - existing.body.length);
    cache.delete(key);
  }

  function getCachedImage(key) {
    if (maxCacheTotal <= 0) {
      return null;
    }
    const entry = cache.get(key);
    if (!entry) {
      return null;
    }
    if (Number(now()) >= entry.expiresAt) {
      deleteCacheKey(key);
      return null;
    }
    // 命中后刷新 LRU 顺序。
    cache.delete(key);
    cache.set(key, entry);
    return entry;
  }

  function setCachedImage(key, mime, body, etag = "") {
    if (maxCacheTotal <= 0 || !body || body.length === 0 || body.length > maxCacheEntry || body.length > maxCacheTotal) {
      return;
    }
    deleteCacheKey(key);
    while (cacheBytes + body.length > maxCacheTotal && cache.size > 0) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      deleteCacheKey(oldestKey);
    }
    cache.set(key, {
      mime,
      etag,
      body,
      expiresAt: Number(now()) + ttlMs,
    });
    cacheBytes += body.length;
  }

  function buildImageResponse({ mime, body, etag }, method, ifNoneMatch) {
    if (etag && matchesIfNoneMatch(ifNoneMatch, etag)) {
      return { status: 304, headers: notModifiedHeaders(mime, etag), body: null };
    }
    return method === "HEAD"
      ? { status: 200, headers: successHeaders(mime, 0, etag), body: null }
      : { status: 200, headers: successHeaders(mime, body.length, etag), body };
  }

  function releaseSlot() {
    activeFetches = Math.max(0, activeFetches - 1);
    while (waitQueue.length > 0 && activeFetches < concurrencyLimit) {
      const next = waitQueue.shift();
      if (!next || next.done) {
        continue;
      }
      next.done = true;
      next.cleanup();
      activeFetches += 1;
      next.resolve(releaseSlot);
      return;
    }
  }

  function acquireSlot(signal) {
    if (signal?.aborted) {
      return Promise.reject(new Error("aborted"));
    }
    if (activeFetches < concurrencyLimit) {
      activeFetches += 1;
      return Promise.resolve(releaseSlot);
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        done: false,
        resolve,
        cleanup() {
          signal?.removeEventListener("abort", onAbort);
        },
      };
      const onAbort = () => {
        if (waiter.done) {
          return;
        }
        waiter.done = true;
        waiter.cleanup();
        const index = waitQueue.indexOf(waiter);
        if (index >= 0) {
          waitQueue.splice(index, 1);
        }
        reject(new Error("aborted"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      waitQueue.push(waiter);
    });
  }

  async function fetchUpstreamImage(targetUrl, method, controller) {
    let release = null;
    try {
      release = await acquireSlot(controller.signal);
    } catch {
      return errorResult(504, "图片加载超时");
    }

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeout);
    timer.unref?.();

    try {
      let currentUrl = targetUrl;
      let response = null;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        let validated;
        try {
          // 每一跳都重新做完整 SSRF 校验；图片代理永不放行内网/回环/元数据地址。
          validated = await resolveAndValidateFeedUrl(currentUrl, {
            resolver,
            allowedPrivateHosts: [],
            // 与 parseProxyableMediaUrl 的 4096 上限保持一致，避免长签名图床链接被误拒。
            maxLength: 4096,
          });
        } catch {
          return errorResult(400, "图片地址校验失败");
        }
        const rule = matchMediaHost(validated.hostname);
        if (!rule) {
          return errorResult(400, "图片地址不在允许的图床白名单内");
        }
        const headers = {
          "user-agent": BROWSER_USER_AGENT,
          accept: IMAGE_ACCEPT,
        };
        if (rule.referer) {
          headers.referer = rule.referer;
        }
        try {
          response = await fetchImpl(validated.toString(), {
            method: "GET",
            redirect: "manual",
            signal: controller.signal,
            headers,
          });
        } catch {
          return errorResult(timedOut ? 504 : 502, timedOut ? "图片上游请求超时" : "图片上游请求失败");
        }
        if (!REDIRECT_STATUSES.includes(response.status)) {
          break;
        }
        if (hop === MAX_REDIRECTS) {
          await cancelBody(response);
          return errorResult(502, "图片重定向次数过多");
        }
        const location = response.headers?.get?.("location");
        if (!location) {
          await cancelBody(response);
          return errorResult(502, `图片上游返回 HTTP ${response.status}`);
        }
        let nextUrl;
        try {
          nextUrl = new URL(location, validated).toString();
        } catch {
          await cancelBody(response);
          return errorResult(502, "图片重定向地址无效");
        }
        await cancelBody(response);
        currentUrl = nextUrl;
      }

      if (response.status === 404) {
        await cancelBody(response);
        return errorResult(404, "图片不存在");
      }
      if (!response.ok) {
        await cancelBody(response);
        return errorResult(502, `图片上游返回 HTTP ${response.status}`);
      }

      const rawContentType = String(response.headers?.get?.("content-type") || "");
      const mime = rawContentType.split(";")[0].trim().toLowerCase();
      if (!mime.startsWith("image/") || mime === "image/svg+xml") {
        await cancelBody(response);
        return errorResult(502, "图片上游返回了不支持的媒体类型");
      }

      const declared = Number(response.headers?.get?.("content-length") || 0);
      if (Number.isFinite(declared) && declared > limit) {
        await cancelBody(response);
        return errorResult(502, "图片超过大小上限");
      }

      if (method === "HEAD") {
        await cancelBody(response);
        return { status: 200, headers: successHeaders(mime, 0), body: null, mime };
      }

      const bodyResult = await readBodyWithLimit(response, limit);
      if (!bodyResult.ok) {
        if (bodyResult.reason === "too_large") {
          return errorResult(502, "图片超过大小上限");
        }
        return errorResult(timedOut ? 504 : 502, timedOut ? "图片读取超时" : "图片上游读取中断");
      }
      const etag = computeImageEtag(bodyResult.buffer);
      setCachedImage(targetUrl, mime, bodyResult.buffer, etag);
      if (resolvedDiskCache) {
        await resolvedDiskCache.set(targetUrl, {
          mime,
          etag,
          body: bodyResult.buffer,
        });
      }
      return {
        status: 200,
        headers: successHeaders(mime, bodyResult.buffer.length, etag),
        body: bodyResult.buffer,
        mime,
        etag,
      };
    } finally {
      clearTimeout(timer);
      release?.();
    }
  }

  function joinOrStartInflight(targetUrl, signal) {
    let entry = inflight.get(targetUrl);
    if (!entry) {
      const controller = new AbortController();
      const created = { controller, promise: null, waiters: 0, settled: false };
      created.promise = fetchUpstreamImage(targetUrl, "GET", controller).finally(() => {
        created.settled = true;
        if (inflight.get(targetUrl) === created) {
          inflight.delete(targetUrl);
        }
      });
      entry = created;
      inflight.set(targetUrl, entry);
    }

    entry.waiters += 1;
    let released = false;
    const detach = () => {
      if (released) {
        return;
      }
      released = true;
      entry.waiters = Math.max(0, entry.waiters - 1);
      // 只有当所有等待同一张图的客户端都断开连接且上游尚未结束时，才中断共享的上游请求。
      if (entry.waiters === 0 && !entry.settled && !entry.controller.signal.aborted) {
        entry.controller.abort();
      }
    };
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        detach();
        resolve(result);
      };
      const onClientAbort = () => finish(errorResult(499, "客户端已取消"));
      if (signal) {
        if (signal.aborted) {
          onClientAbort();
          return;
        }
        signal.addEventListener("abort", onClientAbort, { once: true });
      }
      entry.promise.then(
        (result) => {
          signal?.removeEventListener("abort", onClientAbort);
          finish(result);
        },
        () => {
          signal?.removeEventListener("abort", onClientAbort);
          finish(errorResult(502, "图片上游请求失败"));
        },
      );
    });
  }

  async function proxy(
    { url = "", sig = "", method = "GET", signal: inputSignal } = {},
    { signal: optionSignal, ifNoneMatch = "" } = {},
  ) {
    const signal = optionSignal || inputSignal;
    if (method !== "GET" && method !== "HEAD") {
      return errorResult(405, "请求方法不允许", { allow: "GET, HEAD" });
    }
    if (!signingSecret) {
      return errorResult(503, "图片代理暂未配置");
    }
    // 先判断白名单再验签：非法域名统一 400，避免把签名校验当作主机探测通道。
    if (!isProxyableMediaUrl(url)) {
      return errorResult(400, "图片地址不在允许的图床白名单内");
    }
    if (!verifyMediaProxySignature(url, sig, signingSecret)) {
      return errorResult(403, "图片签名无效");
    }
    if (signal?.aborted) {
      return errorResult(499, "客户端已取消");
    }

    const targetUrl = String(url).trim();
    const cached = getCachedImage(targetUrl);
    if (cached) {
      return buildImageResponse(cached, method, ifNoneMatch);
    }

    if (resolvedDiskCache) {
      const diskCached = await resolvedDiskCache.get(targetUrl);
      if (signal?.aborted) {
        return errorResult(499, "客户端已取消");
      }
      if (diskCached) {
        const etag = diskCached.etag || computeImageEtag(diskCached.body);
        setCachedImage(targetUrl, diskCached.mime, diskCached.body, etag);
        return buildImageResponse({ ...diskCached, etag }, method, ifNoneMatch);
      }
    }

    if (method === "HEAD") {
      // 如果已有同 URL 的 GET 在途，复用其结果并仅返回头信息；否则直接发起轻量 HEAD 校验。
      if (inflight.has(targetUrl)) {
        const shared = await joinOrStartInflight(targetUrl, signal);
        if (shared.status === 200 && shared.mime) {
          return buildImageResponse(
            { mime: shared.mime, body: shared.body || Buffer.alloc(0), etag: shared.etag || "" },
            "HEAD",
            ifNoneMatch,
          );
        }
        return { status: shared.status, headers: shared.headers, body: null };
      }
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      try {
        const result = await fetchUpstreamImage(targetUrl, "HEAD", controller);
        return { status: result.status, headers: result.headers, body: null };
      } finally {
        signal?.removeEventListener("abort", onAbort);
      }
    }

    const result = await joinOrStartInflight(targetUrl, signal);
    if (result.status === 200 && result.etag && matchesIfNoneMatch(ifNoneMatch, result.etag)) {
      return { status: 304, headers: notModifiedHeaders(result.mime, result.etag), body: null };
    }
    return { status: result.status, headers: result.headers, body: result.body };
  }

  return {
    proxy,
    diskCacheStats: () => (resolvedDiskCache ? resolvedDiskCache.stats() : null),
  };
}

module.exports = {
  DEFAULT_DISK_CACHE_MAX_BYTES,
  DEFAULT_DISK_CACHE_TTL_MS,
  DEFAULT_MAX_BYTES,
  MEDIA_BROWSER_CACHE_CONTROL,
  MEDIA_PROXY_PATH,
  buildMediaProxyUrl,
  createIdolFeedMediaProxyService,
  deriveWeiboMediumUrl,
  deriveWeiboThumbUrl,
  isProxyableMediaUrl,
  matchMediaHost,
  rewritePostMediaForProxy,
  signMediaProxyUrl,
  verifyMediaProxySignature,
};
