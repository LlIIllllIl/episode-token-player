"use strict";

const fs = require("fs");
const net = require("node:net");
const path = require("path");

const MAX_PARAM_VALUE_LENGTH = 1000;
const SENSITIVE_PARAM_PATTERN = /(authorization|auth|password|passwd|secret|token|cookie|credential|session|jwt|api[_-]?key|signature)/i;

function normalizeIp(rawIp) {
  let ip = String(rawIp || "").trim();

  if (!ip) {
    return "";
  }

  if (ip.startsWith("[")) {
    const endIndex = ip.indexOf("]");
    ip = endIndex >= 0 ? ip.slice(1, endIndex) : ip;
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.replace(/:\d+$/, "");
  }

  const normalized = ip.startsWith("::ffff:") ? ip.slice("::ffff:".length) : ip;
  return net.isIP(normalized) ? normalized : "";
}

function getRemoteIp(req) {
  return [req.socket?.remoteAddress, req.connection?.remoteAddress]
    .map(normalizeIp)
    .find(Boolean) || "";
}

// 只有明确声明位于反向代理之后时才读取转发头。默认关闭：裸直连时任何
// X-Forwarded-For 都是客户端可伪造的，直接采信会让 AI 限流被轻易绕过。
// 取值是可信代理跳数（通常是 1，即 Nginx/Caddy 单层）；从右往左跳过这么多跳，
// 取第一个非可信地址，客户端在左侧追加的伪造条目因此不会被选中。
function resolveClientIp(req, trustedProxyHops = 0) {
  const remoteIp = getRemoteIp(req);
  const hops = Number(trustedProxyHops);
  if (!Number.isSafeInteger(hops) || hops <= 0) {
    return remoteIp || "unknown";
  }

  const forwarded = String(req.headers?.["x-forwarded-for"] || "")
    .split(",")
    .map(normalizeIp)
    .filter(Boolean);
  // 链长度不足以覆盖可信跳数时（直连打进来的伪造头），退回 TCP 地址。
  if (forwarded.length < hops) {
    return remoteIp || "unknown";
  }

  const clientIp = forwarded[forwarded.length - hops];
  return clientIp || remoteIp || "unknown";
}

function getClientIp(req, options) {
  return resolveClientIp(req, options?.trustedProxyHops);
}

function getRequestPath(req) {
  try {
    return new URL(req.url || "/", "http://127.0.0.1").pathname;
  } catch {
    return String(req.url || "").split("?")[0] || "/";
  }
}

function normalizeParamValue(name, value) {
  if (SENSITIVE_PARAM_PATTERN.test(name)) {
    return "***masked***";
  }

  const text = String(value || "");

  if (text.length <= MAX_PARAM_VALUE_LENGTH) {
    return text;
  }

  return `${text.slice(0, MAX_PARAM_VALUE_LENGTH)}...<truncated:${text.length}>`;
}

function getRequestParams(req) {
  const params = {};

  try {
    const requestUrl = new URL(req.url || "/", "http://127.0.0.1");

    for (const [name, value] of requestUrl.searchParams.entries()) {
      const normalizedValue = normalizeParamValue(name, value);

      if (Object.prototype.hasOwnProperty.call(params, name)) {
        params[name] = Array.isArray(params[name]) ? [...params[name], normalizedValue] : [params[name], normalizedValue];
      } else {
        params[name] = normalizedValue;
      }
    }
  } catch {
    return {};
  }

  return params;
}

function shouldLogAccess(req) {
  const method = String(req.method || "GET").toUpperCase();
  const pathname = getRequestPath(req);

  // 只记录播放器主入口和 API，避免 JS、CSS、图片等静态资源刷屏。
  if (pathname.startsWith("/api/")) {
    return true;
  }

  return (method === "GET" || method === "HEAD") && (pathname === "/" || pathname === "/index.html");
}

function createAccessLogger({
  accessLogEnabled = true,
  accessLogFile,
  accessLogTrustedProxyHops = 0,
}, { accessLogStore } = {}) {
  const logFile = accessLogFile ? path.resolve(accessLogFile) : "";
  const logDir = logFile ? path.dirname(logFile) : "";
  const hasDatabaseStore = typeof accessLogStore?.append === "function";

  if (!accessLogEnabled || (!logFile && !hasDatabaseStore)) {
    return function noopAccessLogger() {};
  }

  function createWarnOnce(message) {
    let warned = false;

    return function warnOnce(error) {
      if (warned) {
        return;
      }

      warned = true;
      console.warn(`${message}：${error?.message || String(error)}`);
    };
  }

  const warnFileOnce = createWarnOnce("访问日志文件写入失败");
  const warnDatabaseOnce = createWarnOnce("访问日志数据库写入失败");

  function appendAccessLogFile(entry) {
    if (!logFile) {
      return;
    }

    const line = `${JSON.stringify(entry)}\n`;

    // 日志失败不影响正常访问，只在首次失败时给出提示。
    fs.mkdir(logDir, { recursive: true }, (mkdirError) => {
      if (mkdirError) {
        warnFileOnce(mkdirError);
        return;
      }

      fs.appendFile(logFile, line, (appendError) => {
        if (appendError) {
          warnFileOnce(appendError);
        }
      });
    });
  }

  function appendAccessLogDatabase(entry) {
    if (!hasDatabaseStore) {
      return;
    }

    // 不等待数据库响应，但同步登记在途任务，供服务停机时排空。
    try {
      void Promise.resolve(accessLogStore.append(entry)).catch(warnDatabaseOnce);
    } catch (error) {
      warnDatabaseOnce(error);
    }
  }

  function appendAccessLog(entry) {
    appendAccessLogFile(entry);
    appendAccessLogDatabase(entry);
  }

  return function logAccess(req, res) {
    if (!shouldLogAccess(req)) {
      return;
    }

    const startedAt = Date.now();
    const entryBase = {
      time: new Date(startedAt).toISOString(),
      ip: getClientIp(req, { trustedProxyHops: accessLogTrustedProxyHops }),
      method: req.method || "GET",
      path: getRequestPath(req),
      params: getRequestParams(req),
    };
    let logged = false;

    function finish(closedEarly) {
      if (logged) {
        return;
      }

      logged = true;
      appendAccessLog({
        ...entryBase,
        statusCode: closedEarly && !res.headersSent ? 0 : res.statusCode,
        durationMs: Date.now() - startedAt,
        closedEarly,
      });
    }

    res.once("finish", () => finish(false));
    res.once("close", () => {
      if (!res.writableEnded) {
        finish(true);
      }
    });
  };
}

module.exports = {
  createAccessLogger,
  getClientIp,
  getRequestParams,
  getRemoteIp,
  normalizeIp,
  resolveClientIp,
  shouldLogAccess,
};
