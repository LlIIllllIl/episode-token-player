"use strict";

const dns = require("node:dns");

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_LENGTH = 8000;
const MAX_MEDIA_ITEMS = 9;
const MAX_REDIRECTS = 5;
// 与 idol-feed-store 的单次入库上限保持一致；上游一次返回过多时截断，避免整源同步失败。
const MAX_SYNC_ITEMS = 50;
const HOST_SUFFIX_BLOCKS = Object.freeze([".local", ".internal", ".localhost"]);

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function isBlockedIpv4(address) {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isBlockedIpv6(address) {
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (normalized === "::1" || normalized === "::") {
    return true;
  }
  if (normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")) {
    return true;
  }
  const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) {
    return isBlockedIpv4(mapped[1]);
  }
  const hexMapped = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const high = Number.parseInt(hexMapped[1], 16);
    const low = Number.parseInt(hexMapped[2], 16);
    return isBlockedIpv4(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);
  }
  return false;
}

function isBlockedAddress(address) {
  const value = String(address || "").trim();
  if (!value) {
    return true;
  }
  return value.includes(":") ? isBlockedIpv6(value) : isBlockedIpv4(value);
}

function isBlockedHostname(hostname) {
  const host = String(hostname || "").trim().toLowerCase().replace(/\.$/, "");
  if (!host) {
    return true;
  }
  if (host === "localhost" || host === "localhost.localdomain") {
    return true;
  }
  if (HOST_SUFFIX_BLOCKS.some((suffix) => host.endsWith(suffix))) {
    return true;
  }
  return false;
}

function validateFeedUrl(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw || raw.length > 1024) {
    throw validationError("订阅源地址无效");
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw validationError("订阅源地址格式不正确");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw validationError("订阅源只支持 http/https 地址");
  }
  if (url.username || url.password) {
    throw validationError("订阅源地址不能包含账号密码");
  }
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isBlockedHostname(hostname)) {
    throw validationError("订阅源地址不允许指向本机或内网");
  }
  // IP 字面量在这里立即拦截；域名要等 DNS 解析后再复检。
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(":")) {
    if (isBlockedAddress(hostname)) {
      throw validationError("订阅源地址不允许指向内网或保留地址");
    }
  }
  return url;
}

async function resolveAndValidateFeedUrl(rawUrl, {
  resolver = dns.promises.lookup,
} = {}) {
  const url = validateFeedUrl(rawUrl);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(":")) {
    return url;
  }
  let records;
  try {
    records = await resolver(hostname, { all: true, verbatim: true });
  } catch {
    const error = new Error("订阅源域名解析失败");
    error.statusCode = 502;
    throw error;
  }
  const addresses = Array.isArray(records) ? records : [records];
  if (addresses.length === 0) {
    const error = new Error("订阅源域名没有可用地址");
    error.statusCode = 502;
    throw error;
  }
  for (const record of addresses) {
    const address = typeof record === "string" ? record : record?.address;
    if (isBlockedAddress(address)) {
      const error = new Error("订阅源域名解析到内网地址，已拦截");
      error.statusCode = 400;
      throw error;
    }
  }
  return url;
}

function decodeEntities(text) {
  return String(text || "")
    .replace(/&#(\d+);/g, (_, code) => {
      const value = Number(code);
      return Number.isSafeInteger(value) && value > 0 && value <= 0x10ffff
        ? String.fromCodePoint(value)
        : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => {
      const value = Number.parseInt(code, 16);
      return Number.isSafeInteger(value) && value > 0 && value <= 0x10ffff
        ? String.fromCodePoint(value)
        : "";
    })
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function stripHtml(input) {
  return decodeEntities(
    String(input || "")
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/[ \t ]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim()
    .slice(0, MAX_TEXT_LENGTH);
}

function extractTag(block, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(block || "").match(
    new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`, "i"),
  );
  if (!match) {
    return "";
  }
  return decodeEntities(match[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1").trim());
}

function extractAllTags(block, tagName) {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const out = [];
  const pattern = new RegExp(`<${escaped}\\b[^>]*>([\\s\\S]*?)<\\/${escaped}>`, "gi");
  for (const match of String(block || "").matchAll(pattern)) {
    out.push(decodeEntities(match[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, "$1").trim()));
  }
  return out;
}

function extractAttributeUrls(block) {
  const urls = [];
  const patterns = [
    /<media:content\b[^>]*\burl="([^"]+)"/gi,
    /<media:thumbnail\b[^>]*\burl="([^"]+)"/gi,
    /<enclosure\b[^>]*\burl="([^"]+)"/gi,
  ];
  for (const pattern of patterns) {
    for (const match of String(block || "").matchAll(pattern)) {
      urls.push(decodeEntities(match[1]));
    }
  }
  for (const match of String(block || "").matchAll(/<img\b[^>]*\bsrc="([^"]+)"/gi)) {
    urls.push(decodeEntities(match[1]));
  }
  return urls;
}

function safeMediaUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return "";
    }
    if (url.username || url.password) {
      return "";
    }
    return url.toString();
  } catch {
    return "";
  }
}

function mediaType(url) {
  return /\.(mp4|webm)(\?|$)/i.test(url) ? "video" : "image";
}

function buildMedia(urls) {
  const seen = new Set();
  const media = [];
  for (const raw of urls) {
    const url = safeMediaUrl(raw);
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);
    const type = mediaType(url);
    media.push(type === "video" ? { type, provider: "direct", url } : { type, url });
    if (media.length >= MAX_MEDIA_ITEMS) {
      break;
    }
  }
  return media;
}

function extractFirstImageUrl(html) {
  for (const match of String(html || "").matchAll(/<img\b[^>]*\bsrc="([^"]+)"/gi)) {
    const url = safeMediaUrl(decodeEntities(match[1]));
    if (url) {
      return url;
    }
  }
  return "";
}

function extractYoutubeVideoId(block, link) {
  const tagId = extractTag(block, "yt:videoId").trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(tagId)) {
    return tagId;
  }
  const haystack = `${link || ""} ${extractTag(block, "id")} ${extractTag(block, "guid")}`;
  for (const pattern of [
    /yt:video:([A-Za-z0-9_-]{11})/,
    /[?&]v=([A-Za-z0-9_-]{11})/,
    /youtu\.be\/([A-Za-z0-9_-]{11})/,
    /\/shorts\/([A-Za-z0-9_-]{11})/,
    /\/embed\/([A-Za-z0-9_-]{11})/,
  ]) {
    const match = haystack.match(pattern);
    if (match) {
      return match[1];
    }
  }
  return "";
}

function extractMediaThumbnail(block) {
  for (const match of String(block || "").matchAll(/<media:thumbnail\b[^>]*\burl="([^"]+)"/gi)) {
    const url = safeMediaUrl(decodeEntities(match[1]));
    if (url) {
      return url;
    }
  }
  return "";
}

function extractAtomAuthorName(block) {
  const authorBlock = extractTag(block, "author");
  if (!authorBlock) {
    return "";
  }
  const name = extractTag(authorBlock, "name");
  return stripHtml(name || authorBlock);
}

function applyBilibiliVideo(item, contextText) {
  const match = String(contextText || "").match(/bilibili\.com\/video\/(BV[0-9A-Za-z]+)/);
  if (!match) {
    return item;
  }
  const bvid = match[1];
  const cover = extractFirstImageUrl(contextText)
    || item.media.find((media) => media.type === "image")?.url
    || "";
  const video = {
    type: "video",
    provider: "bilibili",
    videoId: bvid,
    url: `https://www.bilibili.com/video/${bvid}`,
    embedUrl: `https://player.bilibili.com/player.html?bvid=${bvid}&page=1&high_quality=1&danmaku=0`,
  };
  if (cover) {
    video.thumbUrl = cover;
  }
  const directVideos = item.media.filter((media) => media.type === "video" && media.provider === "direct");
  return { ...item, media: [video, ...directVideos].slice(0, MAX_MEDIA_ITEMS) };
}

function extractHashtags(text, categories) {
  const tags = [];
  const seen = new Set();
  for (const raw of categories || []) {
    const tag = String(raw || "").replace(/^#/, "").trim().slice(0, 40);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  }
  for (const match of String(text || "").matchAll(/#([^\s#]{1,24})/g)) {
    const tag = match[1];
    if (!seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  }
  return tags.slice(0, 30);
}

function timestampOrZero(value) {
  if (value === undefined || value === null || value === "") {
    return 0;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 10_000_000_000 ? Math.round(value) : Math.round(value * 1000);
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function extractLinkHref(block) {
  const match = String(block || "").match(/<link\b([^>]*)\/?>/i);
  if (!match) {
    return "";
  }
  const attrs = match[1];
  const href = attrs.match(/\bhref="([^"]+)"/i);
  if (!href) {
    return "";
  }
  const rel = attrs.match(/\brel="([^"]+)"/i);
  if (rel && !/alternate/i.test(rel[1])) {
    return "";
  }
  return decodeEntities(href[1]);
}

function parseRss(xml, { now = Date.now } = {}) {
  const items = [];
  for (const match of String(xml || "").matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const block = match[1];
    const description = extractTag(block, "description");
    const content = extractTag(block, "content:encoded") || extractTag(block, "content");
    const text = stripHtml(content || description);
    const linkTag = extractTag(block, "link");
    const guid = extractTag(block, "guid");
    const publishedAt = timestampOrZero(
      extractTag(block, "pubDate")
      || extractTag(block, "published")
      || extractTag(block, "updated")
      || extractTag(block, "dc:date"),
    ) || Number(now());
    const title = stripHtml(extractTag(block, "title"));
    const item = {
      externalPostId: guid || linkTag || `rss-${publishedAt}-${title.slice(0, 40)}`,
      textContent: text || title,
      media: buildMedia([...extractAttributeUrls(block), ...extractAttributeUrls(description)]),
      hashtags: extractHashtags(text, extractAllTags(block, "category")),
      originalUrl: linkTag || "",
      authorName: stripHtml(extractTag(block, "dc:creator") || extractTag(block, "author")),
      publishedAt,
    };
    const youtubeId = extractYoutubeVideoId(block, linkTag);
    if (youtubeId) {
      const videoUrl = linkTag || `https://www.youtube.com/watch?v=${youtubeId}`;
      const thumbUrl = extractMediaThumbnail(block)
        || extractFirstImageUrl(description)
        || `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;
      const directVideos = item.media.filter((media) => media.type === "video" && media.provider === "direct");
      items.push({
        ...item,
        media: [{
          type: "video",
          provider: "youtube",
          videoId: youtubeId,
          url: videoUrl,
          embedUrl: `https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0&playsinline=1`,
          thumbUrl,
        }, ...directVideos].slice(0, MAX_MEDIA_ITEMS),
        originalUrl: videoUrl,
      });
      continue;
    }
    items.push(applyBilibiliVideo(item, `${linkTag}\n${guid}\n${description}\n${content}`));
  }
  return items;
}

function parseAtom(xml, { now = Date.now } = {}) {
  const items = [];
  for (const match of String(xml || "").matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)) {
    const block = match[1];
    const title = stripHtml(extractTag(block, "title"));
    const content = extractTag(block, "content") || extractTag(block, "summary");
    const text = stripHtml(content);
    const link = extractLinkHref(block);
    const id = extractTag(block, "id");
    const publishedAt = timestampOrZero(
      extractTag(block, "published") || extractTag(block, "updated"),
    ) || Number(now());
    const youtubeId = extractYoutubeVideoId(block, link);
    if (youtubeId) {
      const description = stripHtml(extractTag(block, "media:description"));
      const textContent = description && description !== title
        ? (description.includes(title) ? description : `${title}\n${description}`)
        : (description || title);
      const videoUrl = link || `https://www.youtube.com/watch?v=${youtubeId}`;
      const thumbUrl = extractMediaThumbnail(block) || `https://i.ytimg.com/vi/${youtubeId}/hqdefault.jpg`;
      items.push({
        externalPostId: id || link || `youtube-${youtubeId}`,
        textContent: textContent || text,
        media: [{
          type: "video",
          provider: "youtube",
          videoId: youtubeId,
          url: videoUrl,
          embedUrl: `https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0&playsinline=1`,
          thumbUrl,
        }],
        hashtags: extractHashtags(textContent || text, extractAllTags(block, "category")),
        originalUrl: videoUrl,
        authorName: extractAtomAuthorName(block),
        publishedAt,
      });
      continue;
    }
    const item = {
      externalPostId: id || link || `atom-${publishedAt}-${title.slice(0, 40)}`,
      textContent: text || title,
      media: buildMedia([...extractAttributeUrls(block), ...extractAttributeUrls(content)]),
      hashtags: extractHashtags(text, extractAllTags(block, "category")),
      originalUrl: link,
      authorName: extractAtomAuthorName(block),
      publishedAt,
    };
    items.push(applyBilibiliVideo(item, `${link}\n${text}\n${content}`));
  }
  return items;
}

function parseJsonFeed(payload, { now = Date.now } = {}) {
  let data;
  try {
    data = JSON.parse(String(payload || ""));
  } catch {
    const error = new Error("JSON Feed 格式不正确");
    error.statusCode = 502;
    throw error;
  }
  const list = Array.isArray(data?.items) ? data.items : [];
  return list.map((item) => {
    const text = stripHtml(item?.content_text || item?.content_html || item?.summary || "");
    const attachmentUrls = Array.isArray(item?.attachments)
      ? item.attachments.map((attachment) => attachment?.url).filter(Boolean)
      : [];
    const publishedAt = timestampOrZero(item?.date_published || item?.date_modified) || Number(now());
    const parsed = {
      externalPostId: String(item?.id || item?.url || `json-${publishedAt}`).slice(0, 160),
      textContent: text || stripHtml(item?.title || ""),
      media: buildMedia([...(item?.image ? [item.image] : []), ...attachmentUrls]),
      hashtags: extractHashtags(text, Array.isArray(item?.tags) ? item.tags : []),
      originalUrl: String(item?.url || ""),
      authorName: stripHtml(data?.author?.name || ""),
      publishedAt,
    };
    return applyBilibiliVideo(
      parsed,
      `${item?.url || ""}\n${item?.content_html || ""}\n${item?.summary || ""}\n${item?.content_text || ""}`,
    );
  });
}

function detectFeedFormat(body) {
  const text = String(body || "").replace(/^﻿/, "").trimStart();
  if (text.startsWith("{")) {
    return "json";
  }
  if (/<feed\b/i.test(text) && /<entry\b/i.test(text)) {
    return "atom";
  }
  if (/<rss\b/i.test(text) || /<item\b/i.test(text)) {
    return "rss";
  }
  return "";
}

function parseFeedDocument(body, format, options = {}) {
  // 自动探测优先于配置：同一订阅地址可能从 RSS 迁移到 Atom，避免整源解析为空。
  const effectiveFormat = detectFeedFormat(body) || format;
  if (effectiveFormat === "json") {
    return parseJsonFeed(body, options);
  }
  if (effectiveFormat === "atom") {
    return parseAtom(body, options);
  }
  return parseRss(body, options);
}

function rewriteProxyUrl(url, base) {
  const raw = String(url || "");
  if (!/^https?:\/\//i.test(raw) || raw.startsWith(base)) {
    return raw;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) {
      return raw;
    }
    // 代理基址已带 `?url=`（或以 `=` 结尾）时直接追加编码后的原始地址，避免生成 `url=url=`。
    if (base.endsWith("=")) {
      return `${base}${encodeURIComponent(raw)}`;
    }
    const joiner = base.includes("?") ? "&" : "?";
    return `${base}${joiner}url=${encodeURIComponent(raw)}`;
  } catch {
    return raw;
  }
}

function rewriteMediaProxy(media, proxyBase) {
  const base = String(proxyBase || "").trim();
  if (!base || !Array.isArray(media)) {
    return media;
  }
  return media.map((item) => {
    if (!item || typeof item !== "object") {
      return item;
    }
    const next = { ...item };
    if (next.type === "video") {
      // 视频播放页与 embedUrl 必须保持原始白名单地址，只代理封面图。
      if (typeof next.thumbUrl === "string") {
        next.thumbUrl = rewriteProxyUrl(next.thumbUrl, base);
      }
      return next;
    }
    if (typeof next.url === "string") {
      next.url = rewriteProxyUrl(next.url, base);
    }
    if (typeof next.thumbUrl === "string") {
      next.thumbUrl = rewriteProxyUrl(next.thumbUrl, base);
    }
    return next;
  });
}

async function readBodyWithLimit(response, maxBytes = MAX_RESPONSE_BYTES) {
  const declared = Number(response.headers?.get?.("content-length") || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error("订阅源响应超过 2MB 上限");
  }
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error("订阅源响应超过 2MB 上限");
    }
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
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
        // 忽略。
      }
      throw new Error("订阅源响应超过 2MB 上限");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString("utf8");
}

function createIdolFeedSyncService({
  store,
  config = {},
  fetchImpl = globalThis.fetch,
  resolver = dns.promises.lookup,
  now = Date.now,
  logger = console,
} = {}) {
  if (!store) {
    throw new Error("idol feed sync requires a feed store");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("idol feed sync requires fetch");
  }
  const timeoutMs = Number(config.idolFeedSyncTimeoutMs || 15000);
  const mediaProxyBase = String(config.idolFeedMediaProxyBase || "");

  async function fetchSource(source) {
    let url = await resolveAndValidateFeedUrl(source.feedUrl, { resolver });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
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
        if (![301, 302, 303, 307, 308].includes(response.status)) {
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
        // 旧响应体不再读取，先取消以释放连接，再校验并请求下一跳。
        await response.body?.cancel?.().catch(() => {});
        // 每一跳都重新做完整 SSRF 校验，禁止重定向到内网或非 http/https。
        url = await resolveAndValidateFeedUrl(nextUrl.toString(), { resolver });
      }
      if (!response.ok) {
        throw new Error(`订阅源返回 HTTP ${response.status}`);
      }
      const body = await readBodyWithLimit(response);
      return parseFeedDocument(body, source.format, { now });
    } finally {
      clearTimeout(timer);
    }
  }

  async function syncSource(source) {
    const sourceId = source.id;
    try {
      const parsed = await fetchSource(source);
      const items = parsed
        .filter((item) => String(item.textContent || "").trim())
        .slice(0, MAX_SYNC_ITEMS)
        .map((item) => ({
          ...item,
          idolId: source.idolId,
          platform: source.platform,
          media: rewriteMediaProxy(item.media, mediaProxyBase),
        }));
      const result = items.length > 0
        ? await store.ingest(items, { sourceKind: "rss", fetchedAt: now() })
        : { inserted: 0, updated: 0, skipped: 0 };
      if (items.length > 0 && result.inserted + result.updated === 0 && result.skipped > 0) {
        const message = `动态写入全部失败${result.firstError ? `：${result.firstError}` : ""}`.slice(0, 300);
        logger?.warn?.(`动态订阅源 ${sourceId} 写入失败：${message}`);
        await store.updateSourceStatus(sourceId, {
          lastSyncedAt: now(),
          lastStatus: "error",
          lastError: message,
        });
        return {
          sourceId,
          status: "error",
          fetched: parsed.length,
          upserted: 0,
          skipped: result.skipped,
          error: message,
        };
      }
      await store.updateSourceStatus(sourceId, {
        lastSyncedAt: now(),
        lastStatus: "ok",
        lastError: "",
      });
      return {
        sourceId,
        status: "ok",
        fetched: parsed.length,
        upserted: result.inserted + result.updated,
        skipped: result.skipped,
      };
    } catch (error) {
      const causeDetail = [error?.cause?.code, error?.cause?.message]
        .filter((value) => typeof value === "string" && value.trim())
        .join(" / ");
      const message = `${error?.message || "同步失败"}${causeDetail ? `（${causeDetail}）` : ""}`.slice(0, 300);
      logger?.warn?.(`动态订阅源 ${sourceId} 同步失败：${message}`);
      try {
        await store.updateSourceStatus(sourceId, {
          lastSyncedAt: now(),
          lastStatus: "error",
          lastError: message,
        });
      } catch {
        // 状态写回失败不影响结果返回。
      }
      return { sourceId, status: "error", fetched: 0, upserted: 0, error: message };
    }
  }

  async function sync({ sourceId } = {}) {
    let sources;
    if (sourceId) {
      const source = await store.getSource(sourceId);
      if (!source) {
        const error = new Error("订阅源不存在");
        error.statusCode = 404;
        throw error;
      }
      sources = [source];
    } else {
      sources = (await store.listSources()).filter((source) => source.enabled);
    }
    const results = [];
    for (const source of sources) {
      results.push(await syncSource(source));
    }
    return results;
  }

  return { sync, syncSource };
}

module.exports = {
  MAX_RESPONSE_BYTES,
  createIdolFeedSyncService,
  isBlockedAddress,
  parseFeedDocument,
  readBodyWithLimit,
  resolveAndValidateFeedUrl,
  rewriteMediaProxy,
  stripHtml,
  validateFeedUrl,
};
