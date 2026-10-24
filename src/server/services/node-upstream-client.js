"use strict";

const http = require("http");
const https = require("https");
const zlib = require("zlib");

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

function buildHeaders() {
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
    "sec-fetch-site": "none",
    "sec-fetch-user": "?1",
    "sec-gpc": "1",
    "upgrade-insecure-requests": "1",
    "user-agent": CHROME_UA,
    connection: "close",
  };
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

function createAbortError() {
  return new NodeUpstreamError("请求已取消", "EABORT");
}

function nodeRequest(rawUrl, { headers, timeoutMs, insecureTls, signal }) {
  return new Promise((resolve, reject) => {
    const target = new URL(rawUrl);
    const requestModule = target.protocol === "https:" ? https : http;
    const requestOptions = {
      method: "GET",
      headers,
      timeout: timeoutMs,
      rejectUnauthorized: !insecureTls,
    };

    const request = requestModule.request(rawUrl, requestOptions, (response) => {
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
      reject(error instanceof NodeUpstreamError ? error : new NodeUpstreamError(`上游连接失败：${error.message}`, "EUPSTREAM"));
    });
    request.end();
  });
}

function classifyHttpError(response) {
  if (response.statusCode === 702 || /访问代码:\s*702|触发防火墙规则/i.test(response.body)) {
    const rule = String(response.body || "").match(/触发防火墙规则\((\d+)\)/i)?.[1];
    return new NodeUpstreamError(`目标站防火墙拦截了请求（HTTP 702${rule ? `，规则 ${rule}` : ""}）`, "EUPSTREAM_WAF");
  }

  if (response.statusCode === 403 || response.statusCode === 429) {
    return new NodeUpstreamError(`目标站拒绝请求：HTTP ${response.statusCode}`, "EUPSTREAM_WAF");
  }

  if (response.statusCode >= 500) {
    return new NodeUpstreamError(`目标站暂时不可用：HTTP ${response.statusCode}`, "EUPSTREAM");
  }

  if (response.statusCode >= 400) {
    return new NodeUpstreamError(`目标站请求失败：HTTP ${response.statusCode}`, "EUPSTREAM");
  }

  return null;
}

async function requestText(rawUrl, { timeoutMs = DEFAULT_TIMEOUT_MS, insecureTls = true, maxRedirects = 5, signal } = {}) {
  const response = await nodeRequest(rawUrl, {
    headers: buildHeaders(),
    timeoutMs,
    insecureTls,
    signal,
  });

  if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location && maxRedirects > 0) {
    return requestText(new URL(response.headers.location, rawUrl).toString(), {
      timeoutMs,
      insecureTls,
      maxRedirects: maxRedirects - 1,
      signal,
    });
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

module.exports = {
  NodeUpstreamError,
  nodeRequest,
  requestText,
};
