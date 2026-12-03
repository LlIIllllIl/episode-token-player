"use strict";

const crypto = require("node:crypto");
const dns = require("node:dns");
const { safeCompare } = require("../utils/auth");
const { computePostId } = require("./idol-feed-store");
const {
  decodeEntities,
  decodeHtmlAttr,
  extractTag,
  isAllowedPrivateFeedUrl,
  parseAllowedPrivateHosts,
  readBodyWithLimit,
  resolveAndValidateFeedUrl,
} = require("./idol-feed-sync");

const VIDEO_PROXY_PATH = "/api/idol-feed/video-proxy";
// 独立于图片代理的签名派生上下文，避免两套签名互相复用。
const SIGNING_CONTEXT = "idol-feed-video-proxy-v1";
const SIGNATURE_LENGTH = 32;
const POST_ID_PATTERN = /^[a-f0-9]{64}$/;
const RANGE_HEADER_PATTERN = /^bytes=(?:\d+-\d*|\d*-\d+)(?:,\s*(?:\d+-\d*|\d*-\d+))*$/i;
const REDIRECT_STATUSES = Object.freeze([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;
const DEFAULT_SOURCE_TIMEOUT_MS = 15_000;
const DEFAULT_HEADER_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const DEFAULT_MAX_CONCURRENT_STREAMS = 8;
const MAX_CACHE_ENTRIES = 200;
const CACHE_EXPIRY_SAFETY_MS = 120_000;
const MAX_CACHE_TTL_MS = 30 * 60 * 1000;
const BROWSER_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
  + "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

// 严格视频 CDN 白名单：微博视频只允许向已确认的视频 CDN 拉流，绝不充当开放代理。
const VIDEO_STREAM_HOST_RULES = Object.freeze([
  { domain: "weibocdn.com", referer: "https://weibo.com/" },
  { domain: "miaopai.com", referer: "https://weibo.com/" },
  { domain: "us.sinaimg.cn", referer: "https://weibo.com/" },
]);

function normalizeHostname(hostname) {
  return String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
}

function matchVideoStreamHost(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) {
    return null;
  }
  for (const rule of VIDEO_STREAM_HOST_RULES) {
    if (host === rule.domain || host.endsWith(`.${rule.domain}`)) {
      return rule;
    }
  }
  return null;
}

function parseProxyableVideoStreamUrl(rawUrl) {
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
  const rule = matchVideoStreamHost(url.hostname);
  if (!rule) {
    return null;
  }
  return { url, rule };
}

function isProxyableVideoStreamUrl(rawUrl) {
  return Boolean(parseProxyableVideoStreamUrl(rawUrl));
}

function deriveSigningKey(secret) {
  return crypto.createHmac("sha256", String(secret)).update(SIGNING_CONTEXT).digest();
}

function signVideoProxy(postId, secret) {
  if (!secret) {
    return "";
  }
  const id = String(postId || "").trim().toLowerCase();
  if (!POST_ID_PATTERN.test(id)) {
    return "";
  }
  return crypto
    .createHmac("sha256", deriveSigningKey(secret))
    .update(id)
    .digest("hex")
    .slice(0, SIGNATURE_LENGTH);
}

function verifyVideoProxySignature(postId, sig, secret) {
  const expected = signVideoProxy(postId, secret);
  if (!expected) {
    return false;
  }
  const provided = typeof sig === "string" ? sig.trim().toLowerCase() : "";
  if (!/^[a-f0-9]{32}$/.test(provided)) {
    return false;
  }
  return safeCompare(provided, expected);
}

function buildVideoProxyUrl(postId, secret) {
  const id = String(postId || "").trim().toLowerCase();
  const sig = signVideoProxy(id, secret);
  if (!sig) {
    return "";
  }
  return `${VIDEO_PROXY_PATH}?postId=${encodeURIComponent(id)}&sig=${sig}`;
}

// 为来源于 RSS 订阅的微博视频动态附加同源签名流地址，不修改 MySQL 原值，
// 也不把会过期的 CDN 地址或订阅源密钥暴露给浏览器。
function attachVideoProxyToPost(post, { secret, enabled = true } = {}) {
  if (!enabled || !secret || !post || typeof post !== "object") {
    return post;
  }
  if (post.platform !== "weibo" || !POST_ID_PATTERN.test(String(post.id || ""))) {
    return post;
  }
  if (post.sourceKind !== "rss" && !post.sourceId) {
    return post;
  }
  if (!Array.isArray(post.media) || post.media.length === 0) {
    return post;
  }
  const streamUrl = buildVideoProxyUrl(post.id, secret);
  if (!streamUrl) {
    return post;
  }
  let changed = false;
  const media = post.media.map((item) => {
    if (
      !item
      || typeof item !== "object"
      || item.type !== "video"
      || item.embedUrl
      || item.provider === "direct"
      || item.streamUrl
    ) {
      return item;
    }
    changed = true;
    return { ...item, streamUrl };
  });
  return changed ? { ...post, media } : post;
}

function extractWeiboStatusBid(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw) {
    return "";
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    return "";
  }
  const host = normalizeHostname(url.hostname);
  if (host === "weibo.com" || host === "www.weibo.com") {
    const match = url.pathname.match(/^\/\d+\/([A-Za-z0-9]+)(?:\/|$)/);
    return match ? match[1] : "";
  }
  if (host === "m.weibo.cn") {
    const match = url.pathname.match(/^\/(?:detail|status)\/([A-Za-z0-9]+)(?:\/|$)/);
    return match ? match[1] : "";
  }
  return "";
}

function extractWeiboVideoFid(text) {
  const match = String(text || "").match(/\bfid=([0-9]+(?:%3A|:)[0-9]+)/i);
  if (!match) {
    return "";
  }
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function scoreVideoCandidate(rawUrl) {
  const lower = String(rawUrl || "").toLowerCase();
  if (lower.includes("mp4_1080p") || lower.includes("1080p")) return 40;
  if (lower.includes("mp4_720p") || lower.includes("720p")) return 30;
  if (lower.includes("mp4_hd")) return 20;
  if (lower.includes("mp4_ld")) return 10;
  return 15;
}

function rankVideoStreamCandidates(urls) {
  const seen = new Set();
  const valid = [];
  for (const raw of urls) {
    const parsed = parseProxyableVideoStreamUrl(raw);
    if (!parsed) {
      continue;
    }
    const normalized = parsed.url.toString();
    if (seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    valid.push(normalized);
  }
  return valid.sort((a, b) => scoreVideoCandidate(b) - scoreVideoCandidate(a));
}

function extractVideoSourcesFromHtml(html) {
  const urls = [];
  for (const match of String(html || "").matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>|<video\b([^>]*)\/?>/gi)) {
    const attrs = match[1] ?? match[3] ?? "";
    const inner = match[2] ?? "";
    const direct = decodeHtmlAttr(attrs, "src");
    if (direct) {
      urls.push(direct);
    }
    for (const srcMatch of inner.matchAll(/<source\b([^>]*)>/gi)) {
      const src = decodeHtmlAttr(srcMatch[1], "src");
      if (src) {
        urls.push(src);
      }
    }
  }
  return rankVideoStreamCandidates(urls);
}

function extractWeiboVideoStreamsFromFeed(body, format = "rss") {
  const text = String(body || "").replace(/^\uFEFF/, "").trimStart();
  const entries = [];

  if (text.startsWith("{") || format === "json") {
    try {
      const data = JSON.parse(text);
      for (const item of Array.isArray(data?.items) ? data.items : []) {
        const html = String(item?.content_html || "");
        const candidates = extractVideoSourcesFromHtml(html);
        if (candidates.length === 0) {
          continue;
        }
        const originalUrl = String(item?.url || "");
        const externalPostId = String(item?.id || originalUrl || "");
        entries.push({
          externalPostId,
          originalUrl,
          statusBid: extractWeiboStatusBid(originalUrl) || extractWeiboStatusBid(externalPostId),
          videoFid: extractWeiboVideoFid(html),
          candidates,
        });
      }
    } catch {
      // JSON 解析失败时返回空列表，由上层按 404/502 处理。
    }
    return entries;
  }

  const itemPattern = /<feed\b/i.test(text) && /<entry\b/i.test(text)
    ? /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi
    : /<item\b[^>]*>([\s\S]*?)<\/item>/gi;

  for (const match of text.matchAll(itemPattern)) {
    const block = match[1];
    const description = extractTag(block, "description");
    const content = extractTag(block, "content:encoded") || extractTag(block, "content") || extractTag(block, "summary");
    const html = [content, description].filter(Boolean).join("\n");
    const candidates = extractVideoSourcesFromHtml(html);
    if (candidates.length === 0) {
      continue;
    }
    const linkMatch = block.match(/<link\b[^>]*\bhref=(?:"([^"]+)"|'([^']+)')/i);
    const link = extractTag(block, "link")
      || (linkMatch ? decodeEntities(linkMatch[1] ?? linkMatch[2] ?? "") : "");
    const guid = extractTag(block, "guid") || extractTag(block, "id");
    entries.push({
      externalPostId: guid || link,
      originalUrl: link,
      statusBid: extractWeiboStatusBid(link) || extractWeiboStatusBid(guid),
      videoFid: extractWeiboVideoFid(html),
      candidates,
    });
  }

  return entries;
}

function parseStreamExpiresAt(rawUrl, fallbackMs) {
  try {
    const url = new URL(rawUrl);
    const rawExpires = Number(url.searchParams.get("Expires"));
    if (Number.isFinite(rawExpires) && rawExpires > 1_000_000_000) {
      return rawExpires * 1000;
    }
  } catch {
    // 忽略。
  }
  return fallbackMs;
}

function sanitizeRangeHeader(raw) {
  const value = String(raw || "").trim();
  if (!value || value.length > 128) {
    return "";
  }
  return RANGE_HEADER_PATTERN.test(value) ? value : "";
}

function sendJsonError(res, status, message, extraHeaders = {}) {
  if (res.headersSent || res.writableEnded || res.destroyed) {
    return;
  }
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    ...extraHeaders,
  });
  res.end(JSON.stringify({ ok: false, message }));
}

async function cancelBody(response) {
  try {
    await response?.body?.cancel?.();
  } catch {
    // 连接已关闭时忽略。
  }
}

function parseContentType(rawHeader) {
  const mime = String(rawHeader || "").split(";")[0].trim().toLowerCase();
  if (!mime) {
    return "";
  }
  if (mime.startsWith("video/")) {
    return mime;
  }
  if (mime === "application/octet-stream") {
    return "video/mp4";
  }
  return "";
}

function parseTotalLengthFromContentRange(contentRange) {
  const match = String(contentRange || "").match(/\/(\d+)$/);
  if (!match) {
    return 0;
  }
  const total = Number(match[1]);
  return Number.isSafeInteger(total) && total > 0 ? total : 0;
}

function createIdolFeedVideoProxyService({
  store,
  secret,
  config = {},
  fetchImpl = globalThis.fetch,
  resolver = dns.promises.lookup,
  now = Date.now,
  maxBytes = DEFAULT_MAX_VIDEO_BYTES,
  maxConcurrentStreams = DEFAULT_MAX_CONCURRENT_STREAMS,
  headerTimeoutMs = DEFAULT_HEADER_TIMEOUT_MS,
  sourceTimeoutMs = Number(config.idolFeedSyncTimeoutMs || DEFAULT_SOURCE_TIMEOUT_MS),
  logger = console,
} = {}) {
  if (!store) {
    throw new Error("idol feed video proxy requires a feed store");
  }
  if (!secret) {
    throw new Error("idol feed video proxy requires a signing secret");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("idol feed video proxy requires fetch");
  }

  const allowedPrivateHosts = parseAllowedPrivateHosts(config.idolFeedAllowedPrivateHosts || []);
  const streamCache = new Map();
  const inflightSourceFetches = new Map();
  let activeStreams = 0;

  function setCacheEntry(postId, entry) {
    if (!postId) {
      return;
    }
    if (streamCache.has(postId)) {
      streamCache.delete(postId);
    } else if (streamCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = streamCache.keys().next().value;
      if (oldestKey) {
        streamCache.delete(oldestKey);
      }
    }
    streamCache.set(postId, entry);
  }

  function getFreshCacheEntry(postId) {
    const entry = streamCache.get(postId);
    if (!entry) {
      return null;
    }
    const current = Number(now());
    if (
      current >= entry.expiresAt - CACHE_EXPIRY_SAFETY_MS
      || current - entry.fetchedAt >= MAX_CACHE_TTL_MS
    ) {
      streamCache.delete(postId);
      return null;
    }
    return entry;
  }

  async function fetchFeedBody(source) {
    const rawFeedUrl = String(source.feedUrl || "");
    const initialWhitelisted = isAllowedPrivateFeedUrl(rawFeedUrl, allowedPrivateHosts);
    let redirectAllowedPrivateHosts = initialWhitelisted ? allowedPrivateHosts : [];
    let url = await resolveAndValidateFeedUrl(rawFeedUrl, {
      resolver,
      allowedPrivateHosts: redirectAllowedPrivateHosts,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), sourceTimeoutMs);
    try {
      let response;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        response = await fetchImpl(url.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            accept: "application/rss+xml, application/atom+xml, application/feed+json, application/json, text/xml;q=0.9, */*;q=0.5",
            "user-agent": "Mozilla/5.0 (compatible; StarlightFeedFetcher/3.1)",
          },
        });
        if (!REDIRECT_STATUSES.includes(response.status)) {
          break;
        }
        if (hop === MAX_REDIRECTS) {
          throw new Error("订阅源重定向次数过多");
        }
        const location = response.headers?.get?.("location");
        if (!location) {
          throw new Error(`订阅源返回 HTTP ${response.status}`);
        }
        let nextUrl;
        try {
          nextUrl = new URL(location, url);
        } catch {
          throw new Error("订阅源重定向地址无效");
        }
        await cancelBody(response);
        url = await resolveAndValidateFeedUrl(nextUrl.toString(), {
          resolver,
          allowedPrivateHosts: redirectAllowedPrivateHosts,
        });
        if (
          redirectAllowedPrivateHosts.length > 0
          && !isAllowedPrivateFeedUrl(url, allowedPrivateHosts)
        ) {
          redirectAllowedPrivateHosts = [];
        }
      }
      if (!response?.ok) {
        throw new Error(`订阅源返回 HTTP ${response?.status || 502}`);
      }
      return await readBodyWithLimit(response);
    } finally {
      clearTimeout(timer);
    }
  }

  function fetchSourceVideoEntries(source) {
    const key = String(source.id || source.feedUrl);
    if (inflightSourceFetches.has(key)) {
      return inflightSourceFetches.get(key);
    }
    const promise = (async () => {
      const body = await fetchFeedBody(source);
      const entries = extractWeiboVideoStreamsFromFeed(body, source.format);
      const fetchedAt = Number(now());
      // 顺带预热同一订阅源里其他视频条目的缓存，连续观看多条视频时无需反复拉取 RSSHub。
      for (const entry of entries) {
        if (!entry.externalPostId || !source.idolId) {
          continue;
        }
        const computedId = computePostId(source.idolId, "weibo", entry.externalPostId);
        const expiresAt = parseStreamExpiresAt(entry.candidates[0], fetchedAt + MAX_CACHE_TTL_MS);
        setCacheEntry(computedId, {
          candidates: entry.candidates,
          expiresAt,
          fetchedAt,
        });
      }
      return entries;
    })().finally(() => {
      inflightSourceFetches.delete(key);
    });
    inflightSourceFetches.set(key, promise);
    return promise;
  }

  function matchPostEntry(post, entries) {
    const targetExternalId = String(post.externalPostId || "").trim();
    const targetOriginalUrl = String(post.originalUrl || "").trim();
    const targetBid = extractWeiboStatusBid(targetOriginalUrl) || extractWeiboStatusBid(targetExternalId);
    const targetVideoUrl = (post.media || []).find((item) => item?.type === "video")?.url || "";
    const targetFid = extractWeiboVideoFid(targetVideoUrl) || extractWeiboVideoFid(post.textContent);

    return entries.find((entry) => (
      (targetExternalId && entry.externalPostId === targetExternalId)
      || (targetOriginalUrl && entry.originalUrl === targetOriginalUrl)
      || (targetBid && entry.statusBid === targetBid)
      || (targetFid && entry.videoFid === targetFid)
    )) || null;
  }

  async function resolveStreamCandidates(post, { forceRefresh = false } = {}) {
    if (!forceRefresh) {
      const cached = getFreshCacheEntry(post.id);
      if (cached && cached.candidates.length > 0) {
        return { candidates: cached.candidates, fromCache: true };
      }
    } else {
      streamCache.delete(post.id);
    }

    const sourcesToTry = [];
    if (post.sourceId && typeof store.getSource === "function") {
      const owned = await store.getSource(post.sourceId);
      if (owned && owned.platform === "weibo") {
        sourcesToTry.push(owned);
      }
    }
    if (sourcesToTry.length === 0 && typeof store.listSources === "function") {
      const allSources = await store.listSources();
      for (const candidate of Array.isArray(allSources) ? allSources : []) {
        if (
          candidate?.enabled
          && candidate.platform === "weibo"
          && (!post.idolId || candidate.idolId === post.idolId)
        ) {
          sourcesToTry.push(candidate);
        }
      }
    }

    for (const source of sourcesToTry) {
      try {
        const entries = await fetchSourceVideoEntries(source);
        const matched = matchPostEntry(post, entries);
        if (matched && matched.candidates.length > 0) {
          const fetchedAt = Number(now());
          const expiresAt = parseStreamExpiresAt(matched.candidates[0], fetchedAt + MAX_CACHE_TTL_MS);
          setCacheEntry(post.id, {
            candidates: matched.candidates,
            expiresAt,
            fetchedAt,
          });
          return { candidates: matched.candidates, fromCache: false };
        }
      } catch (error) {
        logger?.warn?.(`微博视频源刷新失败：${error?.message || "unknown error"}`);
      }
    }

    return { candidates: [], fromCache: false };
  }

  async function openUpstreamVideoStream(rawStreamUrl, { rangeHeader, controller }) {
    let current = parseProxyableVideoStreamUrl(rawStreamUrl);
    if (!current) {
      return { status: 403, response: null };
    }
    let currentUrl = await resolveAndValidateFeedUrl(current.url.toString(), {
      resolver,
      allowedPrivateHosts: [],
      maxLength: 4096,
    });

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const headers = {
        "user-agent": BROWSER_USER_AGENT,
        accept: "*/*",
        ...(current.rule.referer ? { referer: current.rule.referer } : {}),
        ...(rangeHeader ? { range: rangeHeader } : {}),
      };
      const response = await fetchImpl(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers,
      });

      if (!REDIRECT_STATUSES.includes(response.status)) {
        return { status: response.status, response };
      }
      if (hop === MAX_REDIRECTS) {
        await cancelBody(response);
        return { status: 502, response: null };
      }
      const location = response.headers?.get?.("location");
      await cancelBody(response);
      if (!location) {
        return { status: 502, response: null };
      }
      let nextUrl;
      try {
        nextUrl = new URL(location, currentUrl);
      } catch {
        return { status: 502, response: null };
      }
      const nextParsed = parseProxyableVideoStreamUrl(nextUrl.toString());
      if (!nextParsed) {
        return { status: 403, response: null };
      }
      current = nextParsed;
      currentUrl = await resolveAndValidateFeedUrl(nextParsed.url.toString(), {
        resolver,
        allowedPrivateHosts: [],
        maxLength: 4096,
      });
    }

    return { status: 502, response: null };
  }

  async function tryOpenFromCandidates(candidates, { rangeHeader, controller }) {
    let lastStatus = 502;
    for (const candidateUrl of candidates) {
      let opened;
      try {
        opened = await openUpstreamVideoStream(candidateUrl, { rangeHeader, controller });
      } catch {
        continue;
      }
      const { status, response } = opened;
      lastStatus = status;
      if (status === 416) {
        return { status, response };
      }
      if ((status === 200 || status === 206) && response) {
        const mime = parseContentType(response.headers?.get?.("content-type"));
        if (!mime) {
          await cancelBody(response);
          lastStatus = 502;
          continue;
        }
        return { status, response, mime };
      }
      await cancelBody(response);
    }
    return { status: lastStatus, response: null, mime: "" };
  }

  async function pipeUpstreamToResponse(upstream, res) {
    if (!upstream.body || typeof upstream.body.getReader !== "function") {
      if (typeof upstream.arrayBuffer !== "function") {
        res.end();
        return;
      }
      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (buffer.length > maxBytes) {
        res.destroy();
        return;
      }
      res.end(buffer);
      return;
    }

    const reader = upstream.body.getReader();
    let total = 0;
    try {
      while (true) {
        if (res.destroyed || res.writableEnded) {
          await reader.cancel().catch(() => {});
          return;
        }
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          res.destroy();
          return;
        }
        const canContinue = res.write(Buffer.from(value));
        if (!canContinue) {
          await new Promise((resolve) => {
            const onDone = () => {
              res.off("drain", onDone);
              res.off("close", onDone);
              res.off("error", onDone);
              resolve();
            };
            res.once("drain", onDone);
            res.once("close", onDone);
            res.once("error", onDone);
          });
        }
      }
      if (!res.destroyed && !res.writableEnded) {
        res.end();
      }
    } catch {
      await reader.cancel().catch(() => {});
      if (!res.destroyed && !res.writableEnded) {
        res.destroy();
      }
    }
  }

  async function stream({ postId, sig, method = "GET", rangeHeader = "", res }) {
    const normalizedId = String(postId || "").trim().toLowerCase();
    if (!POST_ID_PATTERN.test(normalizedId)) {
      sendJsonError(res, 400, "视频编号无效");
      return;
    }
    if (!verifyVideoProxySignature(normalizedId, sig, secret)) {
      sendJsonError(res, 403, "视频签名无效");
      return;
    }

    if (activeStreams >= maxConcurrentStreams) {
      sendJsonError(res, 503, "视频通道繁忙，请稍后再试", { "retry-after": "3" });
      return;
    }

    activeStreams += 1;
    const controller = new AbortController();
    // 仅在响应未正常结束时关闭上游拉流，兼容 Node 18+ GET 请求体立即触发 req close 的行为。
    const onClientClose = () => {
      if (!res.writableFinished) {
        controller.abort();
      }
    };
    res.on("close", onClientClose);

    let headerTimer = null;
    try {
      const post = await store.getPost(normalizedId);
      if (!post || post.platform !== "weibo") {
        sendJsonError(res, 404, "视频动态不存在");
        return;
      }
      const hasVideo = Array.isArray(post.media) && post.media.some((item) => item?.type === "video");
      if (!hasVideo) {
        sendJsonError(res, 404, "该动态不包含可播视频");
        return;
      }

      const clientRange = sanitizeRangeHeader(rangeHeader);
      // HEAD 统一用单字节 Range 探测，避免部分微博 CDN 拒绝 HEAD 请求同时精确拿回总字节数。
      const upstreamRange = method === "HEAD" ? (clientRange || "bytes=0-0") : clientRange;

      let resolved = await resolveStreamCandidates(post, { forceRefresh: false });
      if (resolved.candidates.length === 0) {
        sendJsonError(res, 404, "未找到可播放的微博视频流，请前往原帖观看");
        return;
      }

      headerTimer = setTimeout(() => controller.abort(), headerTimeoutMs);
      let opened = await tryOpenFromCandidates(resolved.candidates, {
        rangeHeader: upstreamRange,
        controller,
      });

      // 命中缓存但上游返回 403/410（签名提前失效）时强制向订阅源刷新一次再试。
      if (
        !opened.response
        && resolved.fromCache
        && (opened.status === 403 || opened.status === 410)
        && !controller.signal.aborted
      ) {
        clearTimeout(headerTimer);
        headerTimer = null;
        resolved = await resolveStreamCandidates(post, { forceRefresh: true });
        if (resolved.candidates.length > 0 && !controller.signal.aborted) {
          headerTimer = setTimeout(() => controller.abort(), headerTimeoutMs);
          opened = await tryOpenFromCandidates(resolved.candidates, {
            rangeHeader: upstreamRange,
            controller,
          });
        }
      }

      clearTimeout(headerTimer);
      headerTimer = null;

      if (opened.status === 416 && opened.response) {
        const contentRange = opened.response.headers?.get?.("content-range") || "";
        await cancelBody(opened.response);
        res.writeHead(416, {
          ...(contentRange ? { "content-range": contentRange } : {}),
          "accept-ranges": "bytes",
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
        });
        res.end();
        return;
      }

      if (!opened.response) {
        sendJsonError(res, opened.status === 404 ? 404 : 502, "微博视频暂时无法拉取，请前往原帖观看");
        return;
      }

      const upstream = opened.response;
      const upstreamLength = Number(upstream.headers?.get?.("content-length") || 0);
      const upstreamRangeHeader = upstream.headers?.get?.("content-range") || "";
      const totalFromRange = parseTotalLengthFromContentRange(upstreamRangeHeader);

      if (
        (Number.isFinite(upstreamLength) && upstreamLength > maxBytes)
        || (totalFromRange > maxBytes)
      ) {
        await cancelBody(upstream);
        sendJsonError(res, 502, "视频文件过大");
        return;
      }

      const baseHeaders = {
        "content-type": opened.mime,
        "accept-ranges": "bytes",
        "cache-control": "private, max-age=300",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "x-accel-buffering": "no",
      };

      if (method === "HEAD") {
        await cancelBody(upstream);
        const headStatus = clientRange ? opened.status : 200;
        const headLength = clientRange
          ? (upstreamLength > 0 ? upstreamLength : 0)
          : (totalFromRange > 0 ? totalFromRange : upstreamLength);
        res.writeHead(headStatus, {
          ...baseHeaders,
          ...(clientRange && upstreamRangeHeader ? { "content-range": upstreamRangeHeader } : {}),
          ...(headLength > 0 ? { "content-length": String(headLength) } : {}),
        });
        res.end();
        return;
      }

      res.writeHead(opened.status, {
        ...baseHeaders,
        ...(opened.status === 206 && upstreamRangeHeader ? { "content-range": upstreamRangeHeader } : {}),
        ...(upstreamLength > 0 ? { "content-length": String(upstreamLength) } : {}),
      });

      await pipeUpstreamToResponse(upstream, res);
    } catch (error) {
      if (!controller.signal.aborted) {
        logger?.warn?.(`微博视频代理失败：${error?.message || "unknown error"}`);
      }
      sendJsonError(res, 502, "微博视频暂时不可用");
    } finally {
      if (headerTimer) {
        clearTimeout(headerTimer);
      }
      res.off("close", onClientClose);
      activeStreams = Math.max(0, activeStreams - 1);
    }
  }

  return {
    stream,
    resolveStreamCandidates,
    clearCache() {
      streamCache.clear();
    },
  };
}

module.exports = {
  VIDEO_PROXY_PATH,
  attachVideoProxyToPost,
  buildVideoProxyUrl,
  createIdolFeedVideoProxyService,
  extractWeiboStatusBid,
  extractWeiboVideoFid,
  extractWeiboVideoStreamsFromFeed,
  isProxyableVideoStreamUrl,
  parseProxyableVideoStreamUrl,
  parseStreamExpiresAt,
  rankVideoStreamCandidates,
  sanitizeRangeHeader,
  signVideoProxy,
  verifyVideoProxySignature,
};
