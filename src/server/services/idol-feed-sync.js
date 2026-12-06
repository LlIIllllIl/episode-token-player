"use strict";

const crypto = require("node:crypto");
const dns = require("node:dns");
const net = require("node:net");
const {
  DEFAULT_APIFY_ACTOR,
  DEFAULT_WINDOW_DAYS,
  extractInstagramUsername,
  mapApifyProfileToPosts,
  runApifyInstagramProfiles,
} = require("./apify-instagram-sync");

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_TEXT_LENGTH = 8000;
const MAX_MEDIA_ITEMS = 9;
const MAX_REDIRECTS = 5;
// 与 idol-feed-store 的单次入库上限保持一致；上游一次返回过多时截断，避免整源同步失败。
const MAX_SYNC_ITEMS = 50;
const DEFAULT_MAX_CONCURRENT_SYNCS = 4;
// 社交媒体图文平台只同步最近 30 天发布的动态，避免首次订阅历史源时把陈旧内容整批入库。
const SYNC_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
// 视频平台频道更新频率低，官方 Feed 通常只返回最新约 15 条，硬套 30 天窗口会误杀大量内容。
const VIDEO_PLATFORMS = Object.freeze(new Set(["youtube", "bilibili"]));
const HOST_SUFFIX_BLOCKS = Object.freeze([".local", ".internal", ".localhost"]);

function validationError(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

const DEFAULT_PORTS = Object.freeze({ "http:": 80, "https:": 443 });
const ALWAYS_BLOCKED_HINT = "订阅源地址不允许指向内网或保留地址（云元数据/链路本地地址不可通过白名单放行）";
const PRIVATE_BLOCKED_HINT = "订阅源地址不允许指向本机或内网；如为自建内网 RSS，请在服务端配置 IDOL_FEED_ALLOWED_PRIVATE_HOSTS 白名单";

function parseIpv4(address) {
  const segments = String(address || "").split(".");
  // 先做严格十进制校验，避免 Number("") === 0 把 "1.2.3." 误判成公网地址。
  if (
    segments.length !== 4
    || !segments.every((segment) => /^(?:0|[1-9]\d{0,2})$/.test(segment))
  ) {
    return null;
  }
  const parts = segments.map(Number);
  if (parts.some((part) => part > 255)) {
    return null;
  }
  return parts;
}

// 云元数据、链路本地、未指定与组播地址：任何白名单都不允许放行。
function isAlwaysBlockedIpv4(parts) {
  const [a, b] = parts;
  if (a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a >= 224) return true;
  return false;
}

// 回环、RFC1918、CGNAT 与 ULA 私网：默认拦截，命中白名单可放行。
function isPrivateIpv4(parts) {
  const [a, b] = parts;
  if (a === 10 || a === 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function classifyIpv4(address) {
  const parts = parseIpv4(address);
  if (!parts) {
    return "invalid";
  }
  if (isAlwaysBlockedIpv4(parts)) {
    return "always";
  }
  return isPrivateIpv4(parts) ? "private" : "public";
}

// 借助 WHATWG URL 把合法 IPv6 规范化为压缩形式（如 0:0:...:0 → ::、
// IPv4 映射地址 → ::ffff:a9fe:17），避免非规范写法逃逸分类。
function normalizeIpv6Literal(address) {
  const raw = String(address || "").trim().replace(/^\[|\]$/g, "");
  if (!net.isIPv6(raw)) {
    return "";
  }
  try {
    return new URL(`http://[${raw}]/`).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return "";
  }
}

function classifyIpv6(address) {
  const normalized = normalizeIpv6Literal(address);
  if (!normalized) {
    return "invalid";
  }
  if (normalized === "::") {
    return "always";
  }
  if (normalized === "::1") {
    return "private";
  }
  const mapped = normalized.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) {
    return classifyIpv4(mapped[1]);
  }
  const hexMapped = normalized.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const high = Number.parseInt(hexMapped[1], 16);
    const low = Number.parseInt(hexMapped[2], 16);
    return classifyIpv4(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);
  }
  const firstGroup = normalized.split(":")[0];
  if (/^[0-9a-f]{1,4}$/.test(firstGroup)) {
    const value = Number.parseInt(firstGroup, 16);
    if ((value & 0xff00) === 0xff00) {
      return "always"; // ff00::/8 组播，与 IPv4 >= 224 保持一致
    }
    if ((value & 0xffc0) === 0xfe80) {
      return "always"; // fe80::/10 链路本地
    }
    if ((value & 0xfe00) === 0xfc00) {
      return "private"; // fc00::/7 ULA
    }
  }
  return "public";
}

function classifyAddress(address) {
  const value = String(address || "").trim();
  if (!value) {
    return "invalid";
  }
  return value.includes(":") ? classifyIpv6(value) : classifyIpv4(value);
}

function isAlwaysBlockedAddress(address) {
  return classifyAddress(address) === "always";
}

function isPrivateAddress(address) {
  return classifyAddress(address) === "private";
}

// 向后兼容：旧的 isBlockedAddress 把私网、保留与非法地址一并视为拦截。
function isBlockedAddress(address) {
  return classifyAddress(address) !== "public";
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

function isIpLiteral(hostname) {
  return /^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(":");
}

function normalizeAllowedHost(value) {
  return String(value || "").trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
}

// 白名单主机名规范化：IPv6 压缩、十进制/十六进制 IPv4 转点分十进制，
// 同时拒绝 URL 解析器无法接受的非法主机名。
function canonicalizeAllowedHost(hostText) {
  const raw = String(hostText || "").trim();
  if (!raw) {
    return "";
  }
  if (net.isIPv6(raw)) {
    return normalizeIpv6Literal(raw);
  }
  try {
    const url = new URL(`http://${raw}/`);
    if (url.username || url.password || url.port || url.pathname !== "/" || url.search || url.hash) {
      return "";
    }
    return normalizeAllowedHost(url.hostname);
  } catch {
    return "";
  }
}

function defaultPortForProtocol(protocol) {
  return DEFAULT_PORTS[protocol] ?? null;
}

// 解析单个白名单项：host:port、host、[::1]:port 或完整 http(s)://host:port。
function parseAllowedPrivateHostEntry(rawEntry) {
  const raw = String(rawEntry ?? "").trim();
  if (!raw) {
    throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 不能包含空项");
  }
  if (raw.includes("*")) {
    throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 不允许通配符");
  }
  if (/\s/.test(raw)) {
    throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 项不能包含空白字符");
  }

  let protocol = null;
  let hostname = "";
  let port = null;

  if (/^https?:\/\//i.test(raw)) {
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 包含无效地址");
    }
    if (
      url.username
      || url.password
      || url.search
      || url.hash
      || (url.pathname && url.pathname !== "/")
    ) {
      throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 项不能包含路径、凭据或片段");
    }
    protocol = url.protocol;
    hostname = normalizeAllowedHost(url.hostname);
    port = url.port ? Number(url.port) : defaultPortForProtocol(protocol);
  } else {
    if (/[/\\?#@]/.test(raw)) {
      throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 项不能包含路径、凭据或片段");
    }
    let hostText = "";
    if (raw.startsWith("[")) {
      const bracketed = raw.match(/^\[([^\]]+)\](?::(.*))?$/);
      if (!bracketed || !net.isIPv6(bracketed[1])) {
        throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 包含无效的 IPv6 地址");
      }
      hostText = bracketed[1];
      if (bracketed[2] !== undefined) {
        // 显式写了冒号就必须带合法端口，`[::1]:` 与 `[::1]:abc` 一律拒绝。
        if (!/^\d+$/.test(bracketed[2])) {
          throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 端口必须是 1-65535 的整数");
        }
        port = Number(bracketed[2]);
      }
    } else if (net.isIPv6(raw)) {
      // 裸 IPv6 不拆分端口，后续由 URL 统一压缩。
      hostText = raw;
    } else {
      const lastColon = raw.lastIndexOf(":");
      if (lastColon >= 0) {
        const hostPart = raw.slice(0, lastColon);
        const portPart = raw.slice(lastColon + 1);
        if (!hostPart || hostPart.includes(":")) {
          throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 包含无效的主机或端口");
        }
        if (!/^\d+$/.test(portPart)) {
          throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 端口必须是 1-65535 的整数");
        }
        hostText = hostPart;
        port = Number(portPart);
      } else {
        hostText = raw;
      }
    }
    hostname = canonicalizeAllowedHost(hostText);
  }

  if (!hostname) {
    throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 项缺少主机名");
  }
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 端口必须在 1-65535 之间");
  }
  return Object.freeze({ host: hostname, port, protocol });
}

function parseAllowedPrivateHosts(value) {
  if (value === undefined || value === null || value === "") {
    return [];
  }
  const items = Array.isArray(value) ? value : String(value).split(",");
  const entries = [];
  const seen = new Set();
  for (const item of items) {
    let entry;
    if (item && typeof item === "object") {
      const host = normalizeAllowedHost(item.host || item.hostname);
      if (!host) {
        throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 项缺少主机名");
      }
      const port = item.port === undefined ? null : item.port;
      if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) {
        throw validationError("IDOL_FEED_ALLOWED_PRIVATE_HOSTS 端口必须在 1-65535 之间");
      }
      entry = Object.freeze({ host, port, protocol: item.protocol || null });
    } else {
      entry = parseAllowedPrivateHostEntry(item);
    }
    const key = `${entry.protocol || ""}|${entry.host}|${entry.port ?? ""}`;
    if (!seen.has(key)) {
      seen.add(key);
      entries.push(entry);
    }
  }
  return entries;
}

function matchesAllowedPrivateHost(url, entries) {
  if (!entries || entries.length === 0) {
    return false;
  }
  const host = normalizeAllowedHost(url.hostname);
  const effectivePort = url.port ? Number(url.port) : defaultPortForProtocol(url.protocol);
  return entries.some((entry) => {
    if (entry.host !== host) {
      return false;
    }
    if (entry.protocol && entry.protocol !== url.protocol) {
      return false;
    }
    if (entry.port !== null && entry.port !== undefined && entry.port !== effectivePort) {
      return false;
    }
    return true;
  });
}

function isAllowedPrivateFeedUrl(rawUrl, allowedPrivateHosts = []) {
  let url;
  try {
    url = rawUrl instanceof URL ? rawUrl : new URL(String(rawUrl || ""));
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return false;
  }
  const entries = Array.isArray(allowedPrivateHosts)
    && allowedPrivateHosts.every((entry) => entry && typeof entry === "object")
    ? allowedPrivateHosts
    : parseAllowedPrivateHosts(allowedPrivateHosts);
  return matchesAllowedPrivateHost(url, entries);
}

function validateFeedUrl(rawUrl, { allowedPrivateHosts = [], maxLength = 1024 } = {}) {
  const raw = String(rawUrl || "").trim();
  // 订阅源默认 1024 上限；图片代理传 4096 以容纳 Instagram/Meta 带签名图床链接。
  if (!raw || raw.length > maxLength) {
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
  const entries = parseAllowedPrivateHosts(allowedPrivateHosts);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  // 元数据/链路本地地址是硬底线，即使命中白名单也强制拦截。
  if (isIpLiteral(hostname) && isAlwaysBlockedAddress(hostname)) {
    throw validationError(ALWAYS_BLOCKED_HINT);
  }
  const whitelisted = matchesAllowedPrivateHost(url, entries);
  if (!whitelisted) {
    if (isBlockedHostname(hostname)) {
      throw validationError(PRIVATE_BLOCKED_HINT);
    }
    // IP 字面量在这里立即拦截；域名要等 DNS 解析后再复检。
    if (isIpLiteral(hostname) && isBlockedAddress(hostname)) {
      throw validationError(PRIVATE_BLOCKED_HINT);
    }
  }
  return url;
}

async function resolveAndValidateFeedUrl(rawUrl, {
  resolver = dns.promises.lookup,
  allowedPrivateHosts = [],
  maxLength = 1024,
} = {}) {
  const entries = parseAllowedPrivateHosts(allowedPrivateHosts);
  const url = validateFeedUrl(rawUrl, { allowedPrivateHosts: entries, maxLength });
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  if (isIpLiteral(hostname)) {
    return url;
  }
  const whitelisted = matchesAllowedPrivateHost(url, entries);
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
    const classification = classifyAddress(address);
    if (classification === "always") {
      const error = new Error(ALWAYS_BLOCKED_HINT);
      error.statusCode = 400;
      throw error;
    }
    if (classification === "invalid") {
      const error = new Error("订阅源域名解析到无效地址，已拦截");
      error.statusCode = 400;
      throw error;
    }
    if (classification === "private" && !whitelisted) {
      const error = new Error(`${PRIVATE_BLOCKED_HINT}（域名解析到内网地址，已拦截）`);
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

// 把安全的 <a href="http(s)://..."> 转成 Markdown 链接；危险协议或带凭据的地址
// 只保留文案。文案为空或与 href 相同时直接输出裸链接。
function anchorToMarkdown(attributes, label) {
  const hrefMatch = String(attributes || "").match(
    /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
  );
  const rawHref = hrefMatch ? decodeEntities(hrefMatch[1] ?? hrefMatch[2] ?? "").trim() : "";
  const text = String(label || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!rawHref) {
    return text;
  }
  let href = "";
  try {
    const url = new URL(rawHref);
    if ((url.protocol === "http:" || url.protocol === "https:")
      && !url.username && !url.password) {
      href = rawHref;
    }
  } catch {
    href = "";
  }
  if (!href) {
    return text;
  }
  if (!text || text === href) {
    return href;
  }
  // Markdown 链接语法不能包含裸方括号，替换成全角字符避免破坏解析。
  const safeText = text.replace(/\[/g, "［").replace(/\]/g, "］");
  return `[${safeText}](${href})`;
}

function stripHtml(input) {
  const withoutCode = String(input || "")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    // <video>/<audio> 内部通常是“视频无法显示，请前往…”兜底提示，不能混入动态正文。
    .replace(/<video\b[\s\S]*?<\/video>/gi, " ")
    .replace(/<audio\b[\s\S]*?<\/audio>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");

  const withLinks = withoutCode.replace(
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi,
    (_, attributes, label) => anchorToMarkdown(attributes, label),
  );

  return decodeEntities(
    withLinks
      .replace(/<br\b[^>]*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|blockquote|h[1-6]|section|article|tr)\s*>/gi, "\n")
      .replace(/<[^>]*>/g, " "),
  )
    .replace(/[ \t\u00a0]+/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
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

function decodeHtmlAttr(attrs, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(attrs || "").match(
    new RegExp(`\\b${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i"),
  );
  return match ? decodeEntities(match[1] ?? match[2] ?? "").trim() : "";
}

// 识别微博等平台正文里的内联装饰图标/表情（如摄像机小图标 timeline_card_small_video_default.png），
// 避免被误抓成动态主图放大展示。
function isDecorativeIconUrl(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw) {
    return false;
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const pathname = url.pathname.toLowerCase();
  if (host === "face.t.sinajs.cn") {
    return true;
  }
  if (host === "img.t.sinajs.cn" && pathname.includes("/expression/")) {
    return true;
  }
  if (
    host === "h5.sinaimg.cn"
    && (
      pathname.includes("timeline_card_small_")
      || pathname.includes("/emoticon/")
      || pathname.includes("/face/")
    )
  ) {
    return true;
  }
  return false;
}

function isDecorativeImgTag(attrs, srcUrl) {
  if (isDecorativeIconUrl(srcUrl)) {
    return true;
  }
  const style = decodeHtmlAttr(attrs, "style");
  if (
    style
    && /\bwidth\s*:\s*(?:0?\.\d+|1(?:\.0+)?)r?em\b/i.test(style)
    && /\bheight\s*:\s*(?:0?\.\d+|1(?:\.0+)?)r?em\b/i.test(style)
  ) {
    return true;
  }
  const width = Number(decodeHtmlAttr(attrs, "width"));
  const height = Number(decodeHtmlAttr(attrs, "height"));
  if (
    Number.isFinite(width) && width > 0 && width <= 32
    && Number.isFinite(height) && height > 0 && height <= 32
  ) {
    return true;
  }
  return false;
}

// 微博等平台的视频直链带有 Referer 防盗链与约 1 小时 Expires 签名，不能作为永久直播源入库。
function isEphemeralOrProtectedVideoUrl(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw) {
    return false;
  }
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    host === "weibocdn.com" || host.endsWith(".weibocdn.com")
    || host === "miaopai.com" || host.endsWith(".miaopai.com")
    || host === "sinaimg.cn" || host.endsWith(".sinaimg.cn")
    || host === "sinaimg.com" || host.endsWith(".sinaimg.com")
    || host === "weibo.com" || host.endsWith(".weibo.com")
    || host === "weibo.cn" || host.endsWith(".weibo.cn")
  ) {
    return true;
  }
  return url.searchParams.has("Expires") && url.searchParams.has("ssig");
}

function extractXmlMediaUrls(block) {
  const urls = [];
  const patterns = [
    /<media:content\b[^>]*\burl=(?:"([^"]+)"|'([^']+)')/gi,
    /<media:thumbnail\b[^>]*\burl=(?:"([^"]+)"|'([^']+)')/gi,
    /<enclosure\b[^>]*\burl=(?:"([^"]+)"|'([^']+)')/gi,
  ];
  for (const pattern of patterns) {
    for (const match of String(block || "").matchAll(pattern)) {
      urls.push(decodeEntities(match[1] ?? match[2] ?? ""));
    }
  }
  return urls;
}

function extractWeiboVideoPageUrl(html) {
  for (const match of String(html || "").matchAll(/<a\b([^>]*)>/gi)) {
    const href = safeMediaUrl(decodeHtmlAttr(match[1], "href"));
    if (!href) {
      continue;
    }
    try {
      const url = new URL(href);
      const host = url.hostname.toLowerCase().replace(/\.$/, "");
      if (host === "video.weibo.com" || (host === "m.weibo.cn" && url.pathname.startsWith("/s/video/"))) {
        return href;
      }
    } catch {
      // 忽略无效链接。
    }
  }
  return "";
}

function extractHtmlVideos(html, { fallbackUrl = "" } = {}) {
  const sourceHtml = String(html || "");
  const fallback = safeMediaUrl(fallbackUrl);
  const pageWeiboVideoUrl = extractWeiboVideoPageUrl(sourceHtml);
  const videos = [];

  for (const match of sourceHtml.matchAll(/<video\b([^>]*)>([\s\S]*?)<\/video>|<video\b([^>]*)\/?>/gi)) {
    const attrs = match[1] ?? match[3] ?? "";
    const inner = match[2] ?? "";
    const rawPoster = safeMediaUrl(decodeHtmlAttr(attrs, "poster"));
    const poster = rawPoster && !isDecorativeIconUrl(rawPoster) ? rawPoster : "";

    const sourceCandidates = [];
    const directAttrSrc = safeMediaUrl(decodeHtmlAttr(attrs, "src"));
    if (directAttrSrc) {
      sourceCandidates.push({ url: directAttrSrc, type: "" });
    }
    for (const srcMatch of inner.matchAll(/<source\b([^>]*)>/gi)) {
      const srcUrl = safeMediaUrl(decodeHtmlAttr(srcMatch[1], "src"));
      if (srcUrl) {
        sourceCandidates.push({
          url: srcUrl,
          type: decodeHtmlAttr(srcMatch[1], "type").toLowerCase(),
        });
      }
    }

    let innerLink = "";
    for (const anchorMatch of inner.matchAll(/<a\b([^>]*)>/gi)) {
      const href = safeMediaUrl(decodeHtmlAttr(anchorMatch[1], "href"));
      if (href) {
        innerLink = href;
        break;
      }
    }

    const playable = sourceCandidates.find(
      (candidate) => (
        !isEphemeralOrProtectedVideoUrl(candidate.url)
        && (mediaType(candidate.url) === "video" || candidate.type.startsWith("video/"))
      ),
    );

    if (playable) {
      const item = { type: "video", provider: "direct", url: playable.url };
      if (poster) {
        item.thumbUrl = poster;
      }
      videos.push(item);
      continue;
    }

    const watchUrl = innerLink || pageWeiboVideoUrl || fallback;
    if (watchUrl) {
      const item = { type: "video", url: watchUrl };
      if (poster) {
        item.thumbUrl = poster;
      }
      videos.push(item);
    } else if (poster) {
      videos.push({ type: "image", url: poster });
    }
  }

  return videos;
}

function extractHtmlImages(html) {
  // 先剔除链接小图标容器和 <video> 兜底块，再扫描正文配图。
  const cleaned = String(html || "")
    .replace(/<span\b[^>]*\bclass\s*=\s*(?:"[^"]*\burl-icon\b[^"]*"|'[^']*\burl-icon\b[^']*')[^>]*>[\s\S]*?<\/span>/gi, " ")
    .replace(/<video\b[\s\S]*?<\/video>/gi, " ");
  const urls = [];
  for (const match of cleaned.matchAll(/<img\b([^>]*)>/gi)) {
    const attrs = match[1];
    const url = safeMediaUrl(decodeHtmlAttr(attrs, "src"));
    if (!url || isDecorativeImgTag(attrs, url)) {
      continue;
    }
    urls.push(url);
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
  return /\.(mp4|webm|m4v)(\?|$)/i.test(url) ? "video" : "image";
}

function buildMedia(urls, { videos = [] } = {}) {
  const seen = new Set();
  const videoThumbs = new Set();
  const media = [];

  for (const rawVideo of videos) {
    if (!rawVideo || typeof rawVideo !== "object") {
      continue;
    }
    const url = safeMediaUrl(rawVideo.url);
    if (!url || seen.has(url)) {
      continue;
    }
    seen.add(url);
    const entry = { ...rawVideo, url };
    if (entry.thumbUrl) {
      const thumbUrl = safeMediaUrl(entry.thumbUrl);
      if (thumbUrl && !isDecorativeIconUrl(thumbUrl)) {
        entry.thumbUrl = thumbUrl;
        videoThumbs.add(thumbUrl);
      } else {
        delete entry.thumbUrl;
      }
    }
    media.push(entry);
    if (media.length >= MAX_MEDIA_ITEMS) {
      return media;
    }
  }

  for (const raw of urls) {
    const url = safeMediaUrl(raw);
    if (!url || seen.has(url) || videoThumbs.has(url) || isDecorativeIconUrl(url)) {
      continue;
    }
    const type = mediaType(url);
    if (type === "video" && isEphemeralOrProtectedVideoUrl(url)) {
      continue;
    }
    seen.add(url);
    media.push(type === "video" ? { type, provider: "direct", url } : { type, url });
    if (media.length >= MAX_MEDIA_ITEMS) {
      break;
    }
  }
  return media;
}

function extractFirstImageUrl(html) {
  return extractHtmlImages(html)[0] || "";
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

// 与前端 feedRichText 的 TAG_PATTERN 对齐：支持微博双井号，排除标点与括号，
// 可选的闭合 `#` 会被一并消耗，避免 `#MLB#` 的尾部井号触发二次误匹配。
const HASHTAG_PATTERN = /#([^\s#，。！？；：、,.!?;:()（）\[\]【】「」《》"'`]{1,24})#?/g;
const MARKDOWN_LINK_PATTERN = /\[([^\]\n]{1,200})\]\(([^)\s]{1,2048})\)/g;
// 只吃 ASCII URL 字符，遇到中文标点/汉字立即停止，避免吞掉紧跟其后的 #话题#。
const BARE_URL_PATTERN = /https?:\/\/[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]+/gi;

function isDirtyHashtag(tag) {
  return !tag || tag.includes("://") || /^[\]()]/.test(tag);
}

function extractHashtags(text, categories) {
  const tags = [];
  const seen = new Set();
  const push = (raw) => {
    const cleaned = String(raw || "").replace(/^#/, "").trim();
    if (isDirtyHashtag(cleaned)) {
      return;
    }
    const tag = cleaned.slice(0, 40);
    if (seen.has(tag)) {
      return;
    }
    seen.add(tag);
    tags.push(tag);
  };
  for (const raw of categories || []) {
    push(raw);
  }
  // 先折叠 Markdown 链接为文案并剥离裸 URL：否则 `[#话题#](url)` 的 `](https://...)`
  // 会被当成新话题起点，URL 里的 `#anchor` 也会被误识别。
  const normalized = String(text || "")
    .replace(MARKDOWN_LINK_PATTERN, "$1")
    .replace(BARE_URL_PATTERN, " ");
  for (const match of normalized.matchAll(HASHTAG_PATTERN)) {
    push(match[1]);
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

// 缺少 guid/link 时用内容指纹兜底：同一篇内容在多次同步中会得到相同编号，
// 避免因为把当前时间当作发布时间而反复插入重复动态。
function contentExternalId(prefix, ...parts) {
  const digest = crypto
    .createHash("sha256")
    .update(parts.map((part) => String(part ?? "")).join("\n"))
    .digest("hex")
    .slice(0, 40);
  return `${prefix}-${digest}`;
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
    const htmlBody = [content, description].filter(Boolean).join("\n");
    const text = stripHtml(content || description);
    const linkTag = extractTag(block, "link");
    const guid = extractTag(block, "guid");
    const publishedTimestamp = timestampOrZero(
      extractTag(block, "pubDate")
      || extractTag(block, "published")
      || extractTag(block, "updated")
      || extractTag(block, "dc:date"),
    );
    const publishedAt = publishedTimestamp || Number(now());
    const title = stripHtml(extractTag(block, "title"));
    const item = {
      externalPostId: guid || linkTag || contentExternalId("rss", title, text, publishedTimestamp),
      textContent: text || title,
      media: buildMedia(
        [...extractXmlMediaUrls(block), ...extractHtmlImages(htmlBody)],
        { videos: extractHtmlVideos(htmlBody, { fallbackUrl: linkTag }) },
      ),
      hashtags: extractHashtags(text, extractAllTags(block, "category")),
      originalUrl: linkTag || "",
      authorName: stripHtml(extractTag(block, "dc:creator") || extractTag(block, "author")),
      publishedAt,
    };
    const youtubeId = extractYoutubeVideoId(block, linkTag);
    if (youtubeId) {
      const videoUrl = linkTag || `https://www.youtube.com/watch?v=${youtubeId}`;
      const thumbUrl = extractMediaThumbnail(block)
        || extractFirstImageUrl(htmlBody)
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
    const publishedTimestamp = timestampOrZero(
      extractTag(block, "published") || extractTag(block, "updated"),
    );
    const publishedAt = publishedTimestamp || Number(now());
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
      externalPostId: id || link || contentExternalId("atom", title, text, publishedTimestamp),
      textContent: text || title,
      media: buildMedia(
        [...extractXmlMediaUrls(block), ...extractHtmlImages(content)],
        { videos: extractHtmlVideos(content, { fallbackUrl: link }) },
      ),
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
    const htmlBody = String(item?.content_html || "");
    const text = stripHtml(item?.content_text || htmlBody || item?.summary || "");
    const attachmentUrls = Array.isArray(item?.attachments)
      ? item.attachments.map((attachment) => attachment?.url).filter(Boolean)
      : [];
    const publishedTimestamp = timestampOrZero(item?.date_published || item?.date_modified);
    const publishedAt = publishedTimestamp || Number(now());
    const originalUrl = String(item?.url || "");
    const parsed = {
      externalPostId: String(
        item?.id
        || item?.url
        || contentExternalId("json", item?.title || "", text, publishedTimestamp),
      ).slice(0, 160),
      textContent: text || stripHtml(item?.title || ""),
      media: buildMedia(
        [...(item?.image ? [item.image] : []), ...attachmentUrls, ...extractHtmlImages(htmlBody)],
        { videos: extractHtmlVideos(htmlBody, { fallbackUrl: originalUrl }) },
      ),
      hashtags: extractHashtags(text, Array.isArray(item?.tags) ? item.tags : []),
      originalUrl,
      authorName: stripHtml(data?.author?.name || ""),
      publishedAt,
    };
    return applyBilibiliVideo(
      parsed,
      `${originalUrl}\n${htmlBody}\n${item?.summary || ""}\n${item?.content_text || ""}`,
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
  apifyRunner = null,
} = {}) {
  if (!store) {
    throw new Error("idol feed sync requires a feed store");
  }
  if (typeof fetchImpl !== "function") {
    throw new Error("idol feed sync requires fetch");
  }
  const timeoutMs = Number(config.idolFeedSyncTimeoutMs || 15000);
  const rawConcurrency = Number(config.idolFeedSyncConcurrency || DEFAULT_MAX_CONCURRENT_SYNCS);
  const maxConcurrentSyncs = Number.isSafeInteger(rawConcurrency) && rawConcurrency > 0
    ? Math.min(rawConcurrency, 8)
    : DEFAULT_MAX_CONCURRENT_SYNCS;
  const mediaProxyBase = String(config.idolFeedMediaProxyBase || "");
  const apifyToken = String(config.apifyToken || "").trim();
  const apifyActor = String(config.apifyInstagramActor || DEFAULT_APIFY_ACTOR).trim()
    || DEFAULT_APIFY_ACTOR;
  const apifyWindowDays = Number.isSafeInteger(Number(config.apifyInstagramWindowDays))
    && Number(config.apifyInstagramWindowDays) >= 0
    ? Number(config.apifyInstagramWindowDays)
    : DEFAULT_WINDOW_DAYS;
  // HTTP 同步请求受服务端 120s requestTimeout 约束，单次 Apify 等待默认上限 90s，留足安全余量。
  const apifyTimeoutMs = Math.min(
    105_000,
    Math.max(10_000, Number(config.apifyInstagramTimeoutMs || 90_000)),
  );
  const allowedPrivateHosts = parseAllowedPrivateHosts(config.idolFeedAllowedPrivateHosts || []);

  async function fetchSource(source) {
    const rawFeedUrl = String(source.feedUrl || "");
    // 只有初始订阅源本身命中内网白名单，重定向跳才允许继续访问白名单内网；
    // 公网源一旦 302 跳内网必须按空白名单重新校验，阻断 Open Redirect SSRF。
    const initialWhitelisted = isAllowedPrivateFeedUrl(rawFeedUrl, allowedPrivateHosts);
    let redirectAllowedPrivateHosts = initialWhitelisted ? allowedPrivateHosts : [];
    let url = await resolveAndValidateFeedUrl(rawFeedUrl, {
      resolver,
      allowedPrivateHosts: redirectAllowedPrivateHosts,
    });
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    timer.unref?.();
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
        url = await resolveAndValidateFeedUrl(nextUrl.toString(), {
          resolver,
          allowedPrivateHosts: redirectAllowedPrivateHosts,
        });
        // 一旦离开白名单跳到公网，后续跳转不得再借白名单回到内网，
        // 阻断「内网源 → 公网 → 另一白名单内网服务」的链式跳板。
        if (
          redirectAllowedPrivateHosts.length > 0
          && !isAllowedPrivateFeedUrl(url, allowedPrivateHosts)
        ) {
          redirectAllowedPrivateHosts = [];
        }
      }
      if (!response.ok) {
        throw new Error(`订阅源返回 HTTP ${response.status}`);
      }
      const body = await readBodyWithLimit(response);
      return parseFeedDocument(body, source.format, { now });
    } catch (error) {
      if (timedOut) {
        const seconds = Math.max(1, Math.round(timeoutMs / 1000));
        const timeoutError = new Error(`订阅源请求超时（超过 ${seconds} 秒）`);
        timeoutError.statusCode = 504;
        throw timeoutError;
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  async function recordSourceError(sourceId, message) {
    const cleanMessage = String(message || "同步失败").slice(0, 300);
    logger?.warn?.(`动态订阅源 ${sourceId} 同步失败：${cleanMessage}`);
    try {
      await store.updateSourceStatus(sourceId, {
        lastSyncedAt: Number(now()),
        lastStatus: "error",
        lastError: cleanMessage,
      });
    } catch {
      // 状态写回失败不影响结果返回。
    }
    return {
      sourceId,
      status: "error",
      fetched: 0,
      upserted: 0,
      skipped: 0,
      duplicates: 0,
      filteredOld: 0,
      error: cleanMessage,
    };
  }

  // 把同一批次的全部 Apify Instagram 订阅源合并进一次 Actor 运行，
  // 既减少等待耗时，又避免多个账号重复启动 Actor。
  async function syncApifySources(apifySources) {
    if (!Array.isArray(apifySources) || apifySources.length === 0) {
      return [];
    }
    if (!apifyRunner && !apifyToken) {
      const results = [];
      for (const source of apifySources) {
        results.push(await recordSourceError(
          source.id,
          "服务端未配置 APIFY_TOKEN，无法同步 Apify 订阅源",
        ));
      }
      return results;
    }

    const prepared = apifySources.map((source) => ({
      source,
      username: extractInstagramUsername(source.feedUrl),
    }));
    const validEntries = prepared.filter((entry) => entry.username);
    const resultsBySourceId = new Map();

    for (const entry of prepared) {
      if (!entry.username) {
        resultsBySourceId.set(
          entry.source.id,
          await recordSourceError(entry.source.id, "Apify Instagram 订阅源缺少有效用户名"),
        );
      }
    }

    if (validEntries.length > 0) {
      let runResult;
      try {
        const usernames = [...new Set(validEntries.map((entry) => entry.username))];
        runResult = apifyRunner
          ? await apifyRunner({
            usernames,
            actor: apifyActor,
            timeoutMs: apifyTimeoutMs,
          })
          : await runApifyInstagramProfiles({
            token: apifyToken,
            usernames,
            actor: apifyActor,
            waitForFinishSecs: Math.min(90, Math.max(15, Math.floor(apifyTimeoutMs / 1000))),
            timeoutMs: apifyTimeoutMs,
            fetchImpl,
            now,
          });
      } catch (error) {
        const message = `Apify 同步失败：${error?.message || error || "未知错误"}`;
        for (const entry of validEntries) {
          resultsBySourceId.set(
            entry.source.id,
            await recordSourceError(entry.source.id, message),
          );
        }
        return apifySources.map((source) => resultsBySourceId.get(source.id));
      }

      const profiles = Array.isArray(runResult?.profiles) ? runResult.profiles : [];
      const profileByUsername = new Map();
      for (const profile of profiles) {
        const key = String(profile?.username || "").trim().replace(/^@+/, "").toLowerCase();
        if (key && !profileByUsername.has(key)) {
          profileByUsername.set(key, profile);
        }
      }

      for (const { source, username } of validEntries) {
        const sourceId = source.id;
        try {
          const profile = profileByUsername.get(username);
          if (!profile) {
            resultsBySourceId.set(
              sourceId,
              await recordSourceError(sourceId, `Apify 未返回 @${username} 的主页数据`),
            );
            continue;
          }
          if (profile.error) {
            const detail = String(profile.errorDescription || profile.error || "未知错误").trim();
            resultsBySourceId.set(
              sourceId,
              await recordSourceError(sourceId, `Apify 抓取 @${username} 失败：${detail}`),
            );
            continue;
          }

          const fetchedAt = Number(now());
          const mapped = mapApifyProfileToPosts(
            profile,
            { idolId: source.idolId, username, displayName: source.name },
            { now: () => fetchedAt, windowDays: apifyWindowDays },
          );
          const selected = mapped.items.slice(0, MAX_SYNC_ITEMS);
          const overflowSkipped = mapped.items.length - selected.length;
          const items = selected.map((item) => ({
            ...item,
            media: rewriteMediaProxy(item.media, mediaProxyBase),
          }));

          // Apify 返回的 Instagram CDN 图床链接带短期签名，使用 skipExisting: false
          // 在刷新点赞/评论的同时续期图片链接，并自动认领此前 webhook 入库的无归属同帖。
          const result = items.length > 0
            ? await store.ingest(items, {
              sourceKind: "rss",
              sourceId,
              fetchedAt,
              skipExisting: false,
            })
            : { inserted: 0, updated: 0, skipped: 0, duplicates: 0, failed: 0 };

          const failed = Number(result.failed || 0);
          const inserted = Number(result.inserted || 0);
          const updated = Number(result.updated || 0);
          const duplicates = Number(result.duplicates || 0);
          if (items.length > 0 && inserted + updated === 0 && failed > 0) {
            const message = `动态写入全部失败${result.firstError ? `：${result.firstError}` : ""}`.slice(0, 300);
            resultsBySourceId.set(sourceId, await recordSourceError(sourceId, message));
            continue;
          }

          await store.updateSourceStatus(sourceId, {
            lastSyncedAt: fetchedAt,
            lastStatus: "ok",
            lastError: "",
          });
          resultsBySourceId.set(sourceId, {
            sourceId,
            status: "ok",
            fetched: mapped.fetched,
            // 仅把真正新入库的帖子计入 upserted，已有帖子刷新链接/点赞数记在 updated。
            upserted: inserted,
            updated,
            skipped: duplicates + failed + mapped.filteredOld + mapped.skippedInvalid + overflowSkipped,
            duplicates,
            filteredOld: mapped.filteredOld,
          });
        } catch (error) {
          resultsBySourceId.set(
            sourceId,
            await recordSourceError(sourceId, error?.message || "同步失败"),
          );
        }
      }
    }

    return apifySources.map((source) => resultsBySourceId.get(source.id));
  }

  async function syncSource(source) {
    if (String(source?.format || "").toLowerCase() === "apify") {
      const [singleResult] = await syncApifySources([source]);
      return singleResult;
    }
    const sourceId = source.id;
    try {
      const parsed = await fetchSource(source);
      const fetchedAt = Number(now());
      const cutoff = fetchedAt - SYNC_WINDOW_MS;
      // youtube / bilibili 不做发布时间截断；图文平台继续沿用 30 天窗口。
      const skipWindow = VIDEO_PLATFORMS.has(String(source.platform || "").toLowerCase());
      const seen = new Set();
      const candidates = [];
      let filteredOld = 0;
      let batchDuplicates = 0;
      let emptySkipped = 0;
      for (const item of parsed) {
        if (!String(item.textContent || "").trim()) {
          emptySkipped += 1;
          continue;
        }
        // 发布时间缺失时解析器已回退为抓取时间，这里只拦截明确早于窗口的条目。
        const publishedAt = Number(item.publishedAt);
        if (!skipWindow && (!Number.isFinite(publishedAt) || publishedAt < cutoff)) {
          filteredOld += 1;
          continue;
        }
        if (seen.has(item.externalPostId)) {
          batchDuplicates += 1;
          continue;
        }
        seen.add(item.externalPostId);
        candidates.push(item);
      }
      // 先按发布时间倒序再截断，保证 50 条上限优先保留最新动态。
      candidates.sort((a, b) => Number(b.publishedAt) - Number(a.publishedAt));
      const selected = candidates.slice(0, MAX_SYNC_ITEMS);
      const overflowSkipped = candidates.length - selected.length;
      const items = selected.map((item) => ({
        ...item,
        idolId: source.idolId,
        platform: source.platform,
        media: rewriteMediaProxy(item.media, mediaProxyBase),
      }));
      const result = items.length > 0
        ? await store.ingest(items, {
          sourceKind: "rss",
          sourceId,
          fetchedAt,
          skipExisting: true,
        })
        : { inserted: 0, updated: 0, skipped: 0, duplicates: 0, failed: 0 };
      const duplicates = Number(result.duplicates || 0) + batchDuplicates;
      const failed = Number(result.failed || 0);
      const skipped = Number(result.skipped || 0)
        + batchDuplicates + filteredOld + emptySkipped + overflowSkipped;
      // 重复动态被跳过属于正常同步结果；只有全部条目都写入失败才标记订阅源异常。
      if (items.length > 0 && result.inserted + result.updated === 0 && failed > 0) {
        const message = `动态写入全部失败${result.firstError ? `：${result.firstError}` : ""}`.slice(0, 300);
        logger?.warn?.(`动态订阅源 ${sourceId} 写入失败：${message}`);
        await store.updateSourceStatus(sourceId, {
          lastSyncedAt: fetchedAt,
          lastStatus: "error",
          lastError: message,
        });
        return {
          sourceId,
          status: "error",
          fetched: parsed.length,
          upserted: 0,
          skipped,
          duplicates,
          filteredOld,
          error: message,
        };
      }
      await store.updateSourceStatus(sourceId, {
        lastSyncedAt: fetchedAt,
        lastStatus: "ok",
        lastError: "",
      });
      return {
        sourceId,
        status: "ok",
        fetched: parsed.length,
        upserted: result.inserted + result.updated,
        skipped,
        duplicates,
        filteredOld,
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
      return {
        sourceId,
        status: "error",
        fetched: 0,
        upserted: 0,
        skipped: 0,
        duplicates: 0,
        filteredOld: 0,
        error: message,
      };
    }
  }

  async function sync({ sourceId, formats, excludeFormats } = {}) {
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
      if (Array.isArray(formats) && formats.length > 0) {
        const allowSet = new Set(formats.map((item) => String(item || "").trim().toLowerCase()));
        sources = sources.filter((source) => allowSet.has(String(source.format || "").toLowerCase()));
      }
      if (Array.isArray(excludeFormats) && excludeFormats.length > 0) {
        const denySet = new Set(excludeFormats.map((item) => String(item || "").trim().toLowerCase()));
        sources = sources.filter((source) => !denySet.has(String(source.format || "").toLowerCase()));
      }
    }
    if (sources.length === 0) {
      return [];
    }

    const results = new Array(sources.length);
    const feedEntries = [];
    const apifyEntries = [];
    for (let index = 0; index < sources.length; index += 1) {
      const source = sources[index];
      if (String(source.format || "").toLowerCase() === "apify") {
        apifyEntries.push({ index, source });
      } else {
        feedEntries.push({ index, source });
      }
    }

    const tasks = [];
    if (feedEntries.length > 0) {
      // 有界并发同步：多个 RSS 源按固定并发度并行拉取同时保持返回顺序稳定。
      const workerCount = Math.min(feedEntries.length, maxConcurrentSyncs);
      let nextIndex = 0;
      async function worker() {
        while (nextIndex < feedEntries.length) {
          const entry = feedEntries[nextIndex];
          nextIndex += 1;
          results[entry.index] = await syncSource(entry.source);
        }
      }
      tasks.push(Promise.all(Array.from({ length: workerCount }, () => worker())));
    }
    if (apifyEntries.length > 0) {
      tasks.push(
        syncApifySources(apifyEntries.map((entry) => entry.source)).then((apifyResults) => {
          apifyEntries.forEach((entry, idx) => {
            results[entry.index] = apifyResults[idx];
          });
        }),
      );
    }

    await Promise.all(tasks);
    return results;
  }

  return { sync, syncSource };
}

module.exports = {
  MAX_RESPONSE_BYTES,
  SYNC_WINDOW_MS,
  createIdolFeedSyncService,
  decodeEntities,
  decodeHtmlAttr,
  extractTag,
  isAllowedPrivateFeedUrl,
  isAlwaysBlockedAddress,
  isBlockedAddress,
  isDecorativeIconUrl,
  isPrivateAddress,
  parseAllowedPrivateHostEntry,
  parseAllowedPrivateHosts,
  parseFeedDocument,
  readBodyWithLimit,
  resolveAndValidateFeedUrl,
  rewriteMediaProxy,
  stripHtml,
  validateFeedUrl,
};
