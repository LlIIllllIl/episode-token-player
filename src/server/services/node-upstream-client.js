"use strict";

const http = require("http");
const https = require("https");
const net = require("net");
const tls = require("tls");
const vm = require("vm");
const zlib = require("zlib");
const { normalizeDramaName } = require("../utils/html");

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/149.0.0.0 Safari/537.36";
const CHROME_ACCEPT =
  "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8,application/signed-exchange;v=b3;q=0.7";
const DEFAULT_TIMEOUT_MS = 25000;

class NodeUpstreamError extends Error {
  constructor(message, code = "EUPSTREAM") {
    super(message);
    this.name = "NodeUpstreamError";
    this.code = code;
  }
}

class CookieJar {
  constructor(initialCookie = "") {
    this.cookies = new Map();

    if (initialCookie) {
      this.addCookieHeader(initialCookie);
    }
  }

  addCookieHeader(rawCookie) {
    for (const part of String(rawCookie || "").split(";")) {
      const trimmed = part.trim();
      const equalIndex = trimmed.indexOf("=");

      if (equalIndex <= 0) {
        continue;
      }

      this.cookies.set(trimmed.slice(0, equalIndex), trimmed.slice(equalIndex + 1));
    }
  }

  addSetCookie(rawSetCookie) {
    const values = Array.isArray(rawSetCookie) ? rawSetCookie : [rawSetCookie];

    for (const value of values.filter(Boolean)) {
      const first = String(value).split(";")[0];
      const equalIndex = first.indexOf("=");

      if (equalIndex > 0) {
        this.cookies.set(first.slice(0, equalIndex).trim(), first.slice(equalIndex + 1).trim());
      }
    }
  }

  header() {
    return Array.from(this.cookies.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }
}

function stripTags(value) {
  return String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function getAttr(attrs, name) {
  const pattern = new RegExp(`${name}\\s*=\\s*(["'])(.*?)\\1`, "i");
  return String(attrs || "").match(pattern)?.[2] || "";
}

function absoluteUrl(rawUrl, baseUrl) {
  try {
    return new URL(rawUrl, baseUrl).toString();
  } catch {
    return "";
  }
}

function buildSearchUrl(keyword, searchOrigin) {
  return `${searchOrigin.replace(/\/$/, "")}/mobile/search/-------------.html?wd=${encodeURIComponent(keyword.trim())}&submit=`;
}

function parseSearchResults(html, searchOrigin) {
  const blocks = String(html || "")
    .split(/<div\s+class=["']hl-item-div["'][^>]*>/i)
    .slice(1)
    .map((part) => `<div class="hl-item-div">${part.split(/<div\s+class=["']hl-rb-head|<footer|<div\s+class=["']hl-page/i)[0]}`);
  const seen = new Set();
  const results = [];

  for (const block of blocks) {
    const titleLink =
      block.match(/<div[^>]*class=["'][^"']*hl-item-title[^"']*["'][\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>/i) ||
      block.match(/<a\b([^>]*href=["'][^"']*\/mobile\/ob\/\d+\.html[^"']*["'][^>]*)>([\s\S]*?)<\/a>/i);

    if (!titleLink) {
      continue;
    }

    const detailUrl = absoluteUrl(getAttr(titleLink[1], "href"), searchOrigin);

    if (!detailUrl || seen.has(detailUrl) || !/\/mobile\/ob\/\d+\.html$/.test(new URL(detailUrl).pathname)) {
      continue;
    }

    seen.add(detailUrl);
    results.push({
      title: normalizeDramaName(stripTags(titleLink[2]) || getAttr(titleLink[1], "title")),
      detailUrl,
    });
  }

  return results;
}

function parseOriginHealth(statusCode, finalUrl) {
  return {
    ok: statusCode === 200,
    statusCode,
    finalUrl,
  };
}

function maskProxy(rawProxy) {
  if (!rawProxy) {
    return "direct";
  }

  const parsed = new URL(rawProxy);

  if (!parsed.username) {
    return rawProxy;
  }

  return `${parsed.protocol}//${decodeURIComponent(parsed.username)}:***@${parsed.hostname}${parsed.port ? `:${parsed.port}` : ""}${parsed.search}`;
}

function buildHeaders({ referer, jar }) {
  const headers = {
    accept: CHROME_ACCEPT,
    "accept-language": "zh-CN,zh;q=0.9",
    "cache-control": "no-cache",
    pragma: "no-cache",
    priority: "u=0, i",
    "sec-ch-ua": '"Google Chrome";v="149", "Chromium";v="149", "Not)A;Brand";v="24"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"macOS"',
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    "sec-fetch-site": referer ? "same-origin" : "none",
    "sec-fetch-user": "?1",
    "sec-gpc": "1",
    "upgrade-insecure-requests": "1",
    "user-agent": CHROME_UA,
    connection: "close",
  };

  if (referer) {
    headers.referer = referer;
  }

  const cookie = jar.header();

  if (cookie) {
    headers.cookie = cookie;
  }

  return headers;
}

function decodeBody(buffer, headers) {
  const encoding = String(headers["content-encoding"] || "").toLowerCase();

  if (encoding.includes("gzip")) {
    return zlib.gunzipSync(buffer).toString("utf8");
  }

  if (encoding.includes("br")) {
    return zlib.brotliDecompressSync(buffer).toString("utf8");
  }

  if (encoding.includes("deflate")) {
    return zlib.inflateSync(buffer).toString("utf8");
  }

  return buffer.toString("utf8");
}

function parseHeaders(rawHeaders) {
  const lines = rawHeaders.split(/\r?\n/);
  const statusLine = lines.shift() || "";
  const statusCode = Number(statusLine.match(/\s(\d{3})\s/)?.[1] || 0);
  const headers = {};

  for (const line of lines) {
    const index = line.indexOf(":");

    if (index <= 0) {
      continue;
    }

    const name = line.slice(0, index).trim().toLowerCase();
    const value = line.slice(index + 1).trim();

    if (name === "set-cookie") {
      headers[name] = headers[name] ? [].concat(headers[name], value) : [value];
    } else if (headers[name]) {
      headers[name] = `${headers[name]}, ${value}`;
    } else {
      headers[name] = value;
    }
  }

  return { statusCode, headers };
}

function decodeChunked(buffer) {
  let offset = 0;
  const chunks = [];

  while (offset < buffer.length) {
    const lineEnd = buffer.indexOf("\r\n", offset);

    if (lineEnd < 0) {
      break;
    }

    const sizeText = buffer.slice(offset, lineEnd).toString("ascii").split(";")[0].trim();
    const size = Number.parseInt(sizeText, 16);

    if (!Number.isFinite(size) || size < 0) {
      break;
    }

    offset = lineEnd + 2;

    if (size === 0) {
      break;
    }

    chunks.push(buffer.slice(offset, offset + size));
    offset += size + 2;
  }

  return Buffer.concat(chunks);
}

function parseRawResponse(buffer) {
  const splitIndex = buffer.indexOf("\r\n\r\n");

  if (splitIndex < 0) {
    throw new NodeUpstreamError("响应头不完整", "EUPSTREAM");
  }

  const { statusCode, headers } = parseHeaders(buffer.slice(0, splitIndex).toString("latin1"));
  let bodyBuffer = buffer.slice(splitIndex + 4);

  if (String(headers["transfer-encoding"] || "").toLowerCase().includes("chunked")) {
    bodyBuffer = decodeChunked(bodyBuffer);
  }

  return {
    statusCode,
    headers,
    body: decodeBody(bodyBuffer, headers),
  };
}

function createAbortError() {
  return new NodeUpstreamError("请求已取消", "EABORT");
}

function createProxyConnection(proxyUrl, targetUrl, { timeoutMs, insecureTls, signal }) {
  return new Promise((resolve, reject) => {
    const proxy = new URL(proxyUrl);
    const target = new URL(targetUrl);
    const proxyPort = Number(proxy.port || (proxy.protocol === "https:" ? 443 : 80));
    const targetPort = Number(target.port || (target.protocol === "https:" ? 443 : 80));
    const proxyServername = proxy.searchParams.get("sni") || (net.isIP(proxy.hostname) ? undefined : proxy.hostname);
    const rawSocket =
      proxy.protocol === "https:"
        ? tls.connect({
            host: proxy.hostname,
            port: proxyPort,
            servername: proxyServername,
            rejectUnauthorized: !insecureTls,
          })
        : net.connect({ host: proxy.hostname, port: proxyPort });
    let buffer = Buffer.alloc(0);
    let settled = false;

    const abort = () => fail(createAbortError());

    if (signal?.aborted) {
      abort();
      return;
    }

    signal?.addEventListener("abort", abort, { once: true });
    rawSocket.once("close", () => signal?.removeEventListener("abort", abort));

    function fail(error) {
      if (settled) {
        return;
      }

      settled = true;
      rawSocket.destroy();
      reject(error);
    }

    rawSocket.setTimeout(timeoutMs, () => fail(new NodeUpstreamError("代理 CONNECT 超时", "EPROXY_CONNECT")));
    rawSocket.once("error", (error) => fail(new NodeUpstreamError(`代理连接失败：${error.message}`, "EPROXY_CONNECT")));
    rawSocket.on("connect", () => {
      const auth =
        proxy.username || proxy.password
          ? `Proxy-Authorization: Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64")}\r\n`
          : "";
      rawSocket.write(
        `CONNECT ${target.hostname}:${targetPort} HTTP/1.1\r\n` +
          `Host: ${target.hostname}:${targetPort}\r\n` +
          auth +
          "Proxy-Connection: close\r\n" +
          "Connection: close\r\n\r\n",
      );
    });
    rawSocket.on("data", (chunk) => {
      if (settled) {
        return;
      }

      buffer = Buffer.concat([buffer, chunk]);
      const headerEnd = buffer.indexOf("\r\n\r\n");

      if (headerEnd < 0) {
        return;
      }

      const statusLine = buffer.slice(0, buffer.indexOf("\r\n")).toString("latin1");

      if (!/\s200\s/.test(statusLine)) {
        fail(new NodeUpstreamError(`CONNECT 失败：${statusLine || "无响应"}`, "EPROXY_CONNECT"));
        return;
      }

      settled = true;
      rawSocket.removeAllListeners("data");
      rawSocket.removeAllListeners("error");
      rawSocket.setTimeout(0);

      const tlsSocket = tls.connect({
        socket: rawSocket,
        servername: target.hostname,
        ALPNProtocols: ["http/1.1"],
        rejectUnauthorized: !insecureTls,
      });

      tlsSocket.setTimeout(timeoutMs, () => {
        tlsSocket.destroy(new NodeUpstreamError("目标 TLS 请求超时", "EPROXY_CONNECT"));
      });
      tlsSocket.once("secureConnect", () => resolve(tlsSocket));
      tlsSocket.once("error", (error) => reject(new NodeUpstreamError(`代理连接失败：${error.message}`, "EPROXY_CONNECT")));
    });
  });
}

function rawHttpsRequestViaProxy(rawUrl, { proxy, headers, timeoutMs, insecureTls, signal }) {
  return new Promise((resolve, reject) => {
    createProxyConnection(proxy, rawUrl, { timeoutMs, insecureTls, signal })
      .then((socket) => {
        const abort = () => socket.destroy(createAbortError());
        socket.once("error", (error) =>
          reject(error instanceof NodeUpstreamError ? error : new NodeUpstreamError(`代理连接失败：${error.message}`, "EPROXY_CONNECT")),
        );

        if (signal?.aborted) {
          abort();
          return;
        }

        signal?.addEventListener("abort", abort, { once: true });
        socket.once("close", () => signal?.removeEventListener("abort", abort));
        const target = new URL(rawUrl);
        const path = `${target.pathname || "/"}${target.search || ""}`;
        const headerLines = Object.entries({ host: target.host, ...headers })
          .map(([name, value]) => `${name}: ${value}`)
          .join("\r\n");
        let response = Buffer.alloc(0);

        socket.on("data", (chunk) => {
          response = Buffer.concat([response, chunk]);
        });
        socket.once("end", () => {
          try {
            resolve(parseRawResponse(response));
          } catch (error) {
            reject(error);
          }
        });
        socket.write(`GET ${path} HTTP/1.1\r\n${headerLines}\r\n\r\n`);
      })
      .catch(reject);
  });
}

function nodeRequest(rawUrl, { proxy, headers, timeoutMs, insecureTls, signal }) {
  if (proxy && new URL(rawUrl).protocol === "https:") {
    return rawHttpsRequestViaProxy(rawUrl, { proxy, headers, timeoutMs, insecureTls, signal });
  }

  return new Promise((resolve, reject) => {
    const target = new URL(rawUrl);
    const requestModule = target.protocol === "https:" ? https : http;
    const requestOptions = {
      method: "GET",
      headers,
      timeout: timeoutMs,
      rejectUnauthorized: !insecureTls,
    };
    let requestTarget = rawUrl;

    if (proxy && target.protocol === "http:") {
      const parsedProxy = new URL(proxy);
      requestOptions.hostname = parsedProxy.hostname;
      requestOptions.port = parsedProxy.port || 80;
      requestOptions.path = rawUrl;
      requestTarget = requestOptions;

      if (parsedProxy.username || parsedProxy.password) {
        requestOptions.headers = {
          ...headers,
          "proxy-authorization": `Basic ${Buffer.from(`${decodeURIComponent(parsedProxy.username)}:${decodeURIComponent(parsedProxy.password)}`).toString("base64")}`,
        };
      }
    }

    const request = requestModule.request(requestTarget, requestOptions, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => {
        try {
          resolve({
            statusCode: response.statusCode || 0,
            finalUrl: rawUrl,
            headers: response.headers,
            body: decodeBody(Buffer.concat(chunks), response.headers),
          });
        } catch (error) {
          reject(error);
        }
      });
    });

    request.on("timeout", () => request.destroy(new NodeUpstreamError("请求超时", "EUPSTREAM_TIMEOUT")));
    const abort = () => request.destroy(createAbortError());
    signal?.addEventListener("abort", abort, { once: true });
    request.once("close", () => signal?.removeEventListener("abort", abort));
    if (signal?.aborted) {
      abort();
      return;
    }
    request.on("error", (error) => {
      reject(error instanceof NodeUpstreamError ? error : new NodeUpstreamError(`代理连接失败：${error.message}`, proxy ? "EPROXY_CONNECT" : "EUPSTREAM"));
    });
    request.end();
  });
}

function solveCdndefendCookie(body) {
  if (!/cdndefend_js_cookie|Protected by cdndefend/i.test(body)) {
    return "";
  }

  const script = String(body || "").match(/<script[^>]*>([\s\S]*?)<\/script>/i)?.[1] || "";

  if (!script) {
    return "";
  }

  let cookie = "";
  const sandbox = {
    document: {
      set cookie(value) {
        cookie = String(value || "");
      },
      get cookie() {
        return cookie;
      },
    },
    location: { reload() {} },
    setTimeout() {},
    clearTimeout() {},
    console: { log() {}, warn() {}, error() {} },
  };
  sandbox.window = sandbox;

  const context = vm.createContext(sandbox);
  vm.runInContext(script, context, { timeout: 5000 });

  if (typeof sandbox.onload === "function") {
    vm.runInContext("window.onload()", context, { timeout: 5000 });
  }

  return String(cookie || "").split(";")[0];
}

function classifyHttpError(response) {
  if (response.statusCode === 702 || /访问代码:\s*702|触发防火墙规则/i.test(response.body)) {
    const rule = String(response.body || "").match(/触发防火墙规则\((\d+)\)/i)?.[1];
    return new NodeUpstreamError(`目标站防火墙拦截了后端请求（HTTP 702${rule ? `，规则 ${rule}` : ""}），当前代理出口 IP 暂不可用`, "EUPSTREAM_WAF");
  }

  if (response.statusCode === 403 || response.statusCode === 429) {
    return new NodeUpstreamError(`目标站拒绝当前代理请求：HTTP ${response.statusCode}`, "EUPSTREAM_WAF");
  }

  if (response.statusCode >= 500) {
    return new NodeUpstreamError(`目标站暂时不可用：HTTP ${response.statusCode}`, "EUPSTREAM");
  }

  if (response.statusCode >= 400) {
    return new NodeUpstreamError(`目标站请求失败：HTTP ${response.statusCode}`, "EUPSTREAM");
  }

  return null;
}

async function requestText(rawUrl, { proxy = "", referer = "", jar, timeoutMs = DEFAULT_TIMEOUT_MS, insecureTls = true, maxRedirects = 5, cdnRetry = true, signal }) {
  const response = await nodeRequest(rawUrl, {
    proxy,
    headers: buildHeaders({ referer, jar }),
    timeoutMs,
    insecureTls,
    signal,
  });
  jar.addSetCookie(response.headers["set-cookie"]);

  if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location && maxRedirects > 0) {
    return requestText(new URL(response.headers.location, rawUrl).toString(), {
      proxy,
      referer,
      jar,
      timeoutMs,
      insecureTls,
      maxRedirects: maxRedirects - 1,
      cdnRetry,
      signal,
    });
  }

  const solvedCookie = cdnRetry ? solveCdndefendCookie(response.body) : "";

  if (solvedCookie) {
    jar.addCookieHeader(solvedCookie);
    return requestText(rawUrl, { proxy, referer, jar, timeoutMs, insecureTls, maxRedirects, cdnRetry: false, signal });
  }

  const error = classifyHttpError(response);

  if (error) {
    throw error;
  }

  return {
    statusCode: response.statusCode,
    finalUrl: response.finalUrl || rawUrl,
    body: response.body,
  };
}

async function nodeOriginCheck({ proxy = "", searchOrigin = "https://tskscn.com", timeoutMs = DEFAULT_TIMEOUT_MS, insecureTls = true, initialCookie = process.env.UPSTREAM_INITIAL_COOKIE || "" }) {
  const origin = searchOrigin.replace(/\/$/, "");
  const originUrl = `${origin}/`;
  const jar = new CookieJar(initialCookie);
  const startedAt = Date.now();
  const { finalUrl, statusCode } = await requestText(originUrl, {
    proxy,
    referer: "",
    jar,
    timeoutMs,
    insecureTls,
  });
  const health = parseOriginHealth(statusCode, finalUrl || originUrl);

  return {
    ...health,
    ms: Date.now() - startedAt,
  };
}

async function nodeSearch({ keyword, proxy = "", searchOrigin = "https://tskscn.com", timeoutMs = DEFAULT_TIMEOUT_MS, insecureTls = true, initialCookie = process.env.UPSTREAM_INITIAL_COOKIE || "" }) {
  const origin = searchOrigin.replace(/\/$/, "");
  const originUrl = `${origin}/`;
  const searchUrl = buildSearchUrl(keyword, origin);
  const jar = new CookieJar(initialCookie);
  const startedAt = Date.now();

  await requestText(originUrl, {
    proxy,
    referer: "",
    jar,
    timeoutMs,
    insecureTls,
  });
  const { body, finalUrl } = await requestText(searchUrl, {
    proxy,
    referer: originUrl,
    jar,
    timeoutMs,
    insecureTls,
  });
  const results = parseSearchResults(body, origin);

  return {
    ok: results.length > 0,
    count: results.length,
    first: results[0]?.title || "",
    finalUrl,
    ms: Date.now() - startedAt,
  };
}

module.exports = {
  CookieJar,
  NodeUpstreamError,
  buildSearchUrl,
  maskProxy,
  nodeOriginCheck,
  nodeRequest,
  nodeSearch,
  parseOriginHealth,
  parseSearchResults,
  requestText,
};
