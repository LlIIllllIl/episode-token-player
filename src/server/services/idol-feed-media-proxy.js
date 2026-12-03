"use strict";

const crypto = require("node:crypto");
const dns = require("node:dns");
const { safeCompare } = require("../utils/auth");
const { resolveAndValidateFeedUrl } = require("./idol-feed-sync");

const MEDIA_PROXY_PATH = "/api/idol-feed/media-proxy";
// 签名派生上下文：与目标 URL 一起参与 HMAC，避免把 PLAYER_TOKEN 直接暴露在图片地址里。
const SIGNING_CONTEXT = "idol-feed-media-proxy-v1";
const SIGNATURE_LENGTH = 32;
const MAX_REDIRECTS = 5;
const DEFAULT_TIMEOUT_MS = 12000;
const DEFAULT_MAX_BYTES = 10 * 1024 * 1024;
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
          next.thumbUrl = rewrite(next.thumbUrl);
        }
        return next;
      }
      if (typeof next.url === "string") {
        next.url = rewrite(next.url);
      }
      if (typeof next.thumbUrl === "string") {
        next.thumbUrl = rewrite(next.thumbUrl);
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

function successHeaders(mime, length) {
  return {
    "content-type": mime,
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox",
    "referrer-policy": "no-referrer",
    "cache-control": "private, max-age=86400",
    ...(length > 0 ? { "content-length": String(length) } : {}),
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
async function readBodyWithLimit(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== "function") {
    if (typeof response.arrayBuffer !== "function") {
      return null;
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    return buffer.length > maxBytes ? null : buffer;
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
        return null;
      }
      chunks.push(Buffer.from(value));
    }
  } catch {
    try {
      await reader.cancel();
    } catch {
      // 忽略取消异常。
    }
    return null;
  }
  return Buffer.concat(chunks);
}

function createIdolFeedMediaProxyService({
  secret,
  fetchImpl = globalThis.fetch,
  resolver = dns.promises.lookup,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  maxBytes = DEFAULT_MAX_BYTES,
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("idol feed media proxy requires fetch");
  }
  const signingSecret = String(secret || "");
  const limit = Number.isSafeInteger(maxBytes) && maxBytes > 0 ? maxBytes : DEFAULT_MAX_BYTES;
  const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS;

  async function proxy({ url = "", sig = "", method = "GET" } = {}) {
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

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    timer.unref?.();
    try {
      let currentUrl = String(url).trim();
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
          return errorResult(502, "图片上游请求失败");
        }
        if (!REDIRECT_STATUSES.includes(response.status)) {
          break;
        }
        if (hop === MAX_REDIRECTS) {
          return errorResult(502, "图片重定向次数过多");
        }
        const location = response.headers?.get?.("location");
        if (!location) {
          return errorResult(502, `图片上游返回 HTTP ${response.status}`);
        }
        let nextUrl;
        try {
          nextUrl = new URL(location, validated).toString();
        } catch {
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
        return { status: 200, headers: successHeaders(mime, 0), body: null };
      }

      const body = await readBodyWithLimit(response, limit);
      if (!body) {
        return errorResult(502, "图片超过大小上限");
      }
      return { status: 200, headers: successHeaders(mime, body.length), body };
    } finally {
      clearTimeout(timer);
    }
  }

  return { proxy };
}

module.exports = {
  DEFAULT_MAX_BYTES,
  MEDIA_PROXY_PATH,
  buildMediaProxyUrl,
  createIdolFeedMediaProxyService,
  isProxyableMediaUrl,
  matchMediaHost,
  rewritePostMediaForProxy,
  signMediaProxyUrl,
  verifyMediaProxySignature,
};
