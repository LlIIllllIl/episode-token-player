"use strict";

const { readJsonBody } = require("./json-body");
const { sendJson } = require("./response");
const { getClientIp } = require("./access-logger");
const { getBearerToken, safeCompare } = require("../utils/auth");
const {
  createIdolFeedMediaProxyService,
  rewritePostMediaForProxy,
} = require("../services/idol-feed-media-proxy");
const {
  attachVideoProxyToPost,
  createIdolFeedVideoProxyService,
} = require("../services/idol-feed-video-proxy");

// 图片上传：单请求最多 6MB Base64(MAX_INPUT_IMAGE_TOTAL_CHARS) + 16KB 文本历史 + JSON 转义开销。
const CHAT_REQUEST_MAX_BYTES = 7 * 1024 * 1024;

function sendMethodNotAllowed(res, methods) {
  res.setHeader("allow", methods.join(", "));
  sendJson(res, 405, { ok: false, message: "请求方法不允许" });
}

function decodePathSegment(rawSegment) {
  if (!rawSegment) {
    return null;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(rawSegment);
  } catch {
    return null;
  }
  if (!decoded || decoded.includes("/") || decoded.includes("\0")) {
    return null;
  }
  return decoded;
}

function createAuthFailureTracker({
  windowMs = 15 * 60 * 1000,
  maxFailures = 10,
  maxClients = 1000,
  now = Date.now,
} = {}) {
  for (const value of [windowMs, maxFailures, maxClients]) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new TypeError("鉴权失败窗口、次数和客户端容量必须为正整数");
    }
  }

  const clients = new Map();
  const retryAfter = (expiresAt, currentTime) => Math.max(1, Math.ceil((expiresAt - currentTime) / 1000));

  function getRetryAfterSeconds(clientIp) {
    const currentTime = now();
    const failures = (clients.get(clientIp) || []).filter((time) => time > currentTime - windowMs);
    return failures.length >= maxFailures ? retryAfter(failures[0] + windowMs, currentTime) : 0;
  }

  function recordFailure(clientIp) {
    const currentTime = now();
    const cutoff = currentTime - windowMs;
    const failures = (clients.get(clientIp) || []).filter((time) => time > cutoff);

    if (failures.length === 0 && clients.size >= maxClients) {
      let earliestExpiry = Infinity;
      for (const [key, times] of clients) {
        const expiresAt = times[times.length - 1] + windowMs;
        if (expiresAt <= currentTime) {
          clients.delete(key);
        } else {
          earliestExpiry = Math.min(earliestExpiry, expiresAt);
        }
      }
      // 不淘汰活跃 IP，避免轮换地址挤掉旧记录、绕过限制；正确认证仍可通过。
      if (!clients.has(clientIp) && clients.size >= maxClients) {
        return retryAfter(earliestExpiry, currentTime);
      }
    }

    // 达到阈值后不再追加时间戳，限制单个 IP 的内存占用且不为被拒重试续期。
    if (failures.length >= maxFailures) {
      clients.set(clientIp, failures);
      return retryAfter(failures[0] + windowMs, currentTime);
    }

    failures.push(currentTime);
    clients.set(clientIp, failures);
    return failures.length >= maxFailures ? retryAfter(failures[0] + windowMs, currentTime) : 0;
  }

  return {
    getRetryAfterSeconds,
    recordFailure,
    clear(clientIp) { clients.delete(clientIp); },
  };
}

function sendRecentPlayError(res, error) {
  const statusCode = Number(error.statusCode || 503);
  if (statusCode >= 500) {
    console.error(`最近播放数据库操作失败：${error.message}`);
  }
  sendJson(res, statusCode, {
    ok: false,
    message: statusCode >= 500 ? "最近播放服务暂时不可用" : error.message,
  });
}

function sendWatchlistError(res, error) {
  const statusCode = Number(error.statusCode || 503);
  if (statusCode >= 500) {
    console.error(`待看清单数据库操作失败：${error.message}`);
  }
  sendJson(res, statusCode, {
    ok: false,
    message: statusCode >= 500 ? "待看清单暂时不可用" : error.message,
  });
}

function sendVodSourceError(res, error) {
  const statusCode = Number(error?.statusCode || 503);
  if (statusCode >= 500) {
    console.error(`VOD 片源配置操作失败：${error?.message || "unknown error"}`);
  }
  sendJson(res, statusCode, {
    ok: false,
    message: statusCode >= 500 ? "片源配置服务暂时不可用" : error.message,
  });
}

function sendIdolError(res, error, label = "偶像配置") {
  const statusCode = Number(error?.statusCode || 503);
  if (statusCode >= 500) {
    console.error(`${label}操作失败：${error?.message || "unknown error"}`);
  }
  sendJson(res, statusCode, {
    ok: false,
    message: statusCode >= 500 ? `${label}服务暂时不可用` : error.message,
  });
}

function sendFeedError(res, error, label = "动态流") {
  const statusCode = Number(error?.statusCode || 503);
  if (statusCode >= 500) {
    console.error(`${label}操作失败：${error?.message || "unknown error"}`);
  }
  sendJson(res, statusCode, {
    ok: false,
    message: statusCode >= 500 ? `${label}服务暂时不可用` : error.message,
  });
}

function createSyncRateLimiter({ windowMs = 60_000, max = 6, now = Date.now } = {}) {
  const clients = new Map();
  return function allow(clientKey) {
    const currentTime = now();
    const cutoff = currentTime - windowMs;
    const attempts = (clients.get(clientKey) || []).filter((time) => time > cutoff);
    if (attempts.length >= max) {
      clients.set(clientKey, attempts);
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((attempts[0] + windowMs - currentTime) / 1000)) };
    }
    attempts.push(currentTime);
    clients.set(clientKey, attempts);
    return { allowed: true, retryAfterSeconds: 0 };
  };
}

async function readOptionalJsonBody(req, options) {
  const declaredLength = Number(req.headers["content-length"] || 0);
  const hasBody = declaredLength > 0 || Boolean(req.headers["transfer-encoding"]);
  if (!hasBody) {
    return {};
  }
  return readJsonBody(req, options);
}

function waitForDrain(res, signal) {
  if (res.destroyed || res.writableEnded || signal?.aborted) {
    return Promise.resolve(false);
  }

  return new Promise((resolve) => {
    let settled = false;
    const cleanup = () => {
      res.removeListener("drain", handleDrain);
      res.removeListener("close", handleClose);
      res.removeListener("error", handleClose);
      signal?.removeEventListener("abort", handleClose);
    };
    const settle = (value) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(value);
    };
    const handleDrain = () => settle(true);
    const handleClose = () => settle(false);

    res.once("drain", handleDrain);
    res.once("close", handleClose);
    res.once("error", handleClose);
    signal?.addEventListener("abort", handleClose, { once: true });

    if (res.destroyed || res.writableEnded || signal?.aborted) {
      handleClose();
    }
  });
}

async function sendSse(res, event, payload, signal) {
  if (res.destroyed || res.writableEnded || signal?.aborted) {
    return false;
  }

  try {
    const writable = res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    return writable ? true : waitForDrain(res, signal);
  } catch {
    return false;
  }
}

function sendChatError(res, error) {
  const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 502;
  if (error?.chatUserMessageWriteFailed) {
    console.error(`用户输入数据库写入失败：${error.cause?.message || "unknown error"}`);
  } else if (statusCode >= 500) {
    const upstreamDetails = error?.upstreamStatus ? `（上游 HTTP ${error.upstreamStatus}）` : "";
    console.error(`AI 对话失败：${error?.message || "unknown error"}${upstreamDetails}`);
  }
  if (error?.retryAfterSeconds) {
    res.setHeader("retry-after", String(error.retryAfterSeconds));
  }
  sendJson(res, statusCode, { ok: false, message: error?.message || "AI 对话暂时不可用" });
}

async function handleChatRequest(req, res, { config, aiChatService, chatUserMessageStore }) {
  if (!aiChatService || typeof aiChatService.openStream !== "function") {
    sendJson(res, 503, { ok: false, message: "AI 对话暂未配置" });
    return;
  }

  let streamStarted = false;
  // catch 块要用同一个 signal 写 error 事件，声明提到 try 外。
  let controller = null;
  // SSE 注释行按规范对客户端不可见，用于防止反向代理在思考静默期空闲断连。
  let heartbeat = null;
  const stopHeartbeat = () => {
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };
  try {
    // 图片随历史每轮重传，请求体要容纳 MAX_INPUT_IMAGE_TOTAL_CHARS(6MB) 的
     // Base64 加上文本历史与 JSON 转义开销；超限由服务层给出具体的中文提示。
    const clientIp = getClientIp(req, {
      trustedProxyHops: config.accessLogTrustedProxyHops,
    });
    const input = await readJsonBody(req, { maxBytes: CHAT_REQUEST_MAX_BYTES });
    controller = new AbortController();
    req.once("aborted", () => controller.abort());
    res.once("close", () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    const stream = await aiChatService.openStream(input, {
      clientKey: clientIp,
      signal: controller.signal,
      onUserInputAccepted: typeof chatUserMessageStore?.append === "function"
        ? async (message) => {
          try {
            await chatUserMessageStore.append({ ...message, ip: clientIp });
          } catch (cause) {
            const error = new Error("对话记录服务暂时不可用", { cause });
            error.statusCode = 503;
            error.chatUserMessageWriteFailed = true;
            throw error;
          }
        }
        : undefined,
    });

    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
    });
    streamStarted = true;
    // 提前刷出响应头：思考静默期没有任何数据块时，客户端 fetch 也能立刻拿到
    // 200 + SSE 头进入读取状态，而不是挂起等首个 write。
    res.flushHeaders?.();

    if (config.aiHeartbeatMs > 0) {
      heartbeat = setInterval(() => {
        if (res.destroyed || res.writableEnded || controller.signal.aborted) {
          stopHeartbeat();
          controller.abort();
          return;
        }
        try {
          res.write(": ping\n\n");
        } catch {
          stopHeartbeat();
          controller.abort();
        }
      }, config.aiHeartbeatMs);
      heartbeat.unref?.();
    }

    for await (const event of stream) {
      const payload = event?.type === "activity"
        ? { action: event.action, query: event.query || "" }
        : event?.type === "image"
          ? { result: event.result }
          : event?.type === "results"
            ? {
              items: Array.isArray(event.items) ? event.items : [],
              ...(event.keyword ? { keyword: String(event.keyword) } : {}),
              ...(event.pagination ? { pagination: event.pagination } : {}),
            }
            : { content: event?.content ?? "" };
      if (!await sendSse(res, event?.type === "delta" ? "delta" : event?.type || "delta", payload, controller.signal)) {
        controller.abort();
        return;
      }
    }
    if (await sendSse(res, "done", {}, controller.signal)) {
      res.end();
    }
  } catch (error) {
    if (error?.name === "AbortError" || res.destroyed) {
      return;
    }
    if (!streamStarted) {
      sendChatError(res, error);
      return;
    }

    console.error(`AI 对话流中断：${error?.message || "unknown error"}`);
    if (await sendSse(res, "error", { message: error?.message || "AI 回应中断，请重试" }, controller?.signal)) {
      res.end();
    }
  } finally {
    stopHeartbeat();
  }
}

// 优先读取校验层标注的 statusCode；正则只兜底识别旧格式错误（如“分页链接与搜索关键词不匹配”）。
function errorStatus(error, fallbackMessage) {
  if (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode <= 499) {
    return error.statusCode;
  }

  return /URL|只允许|分页链接/.test(error?.message || "") ? 400 : 502;
}

function createApiHandler({
  config,
  recentPlayStore,
  watchlistStore,
  announcementStore,
  chatUserMessageStore,
  aiChatService,
  catalogService,
  vodSourceManager,
  sourceQualityTracker,
  idolStore,
  idolFeedStore,
  idolFeedSyncService,
  idolFeedMediaProxyService,
  idolFeedVideoProxyService,
  authFailureLimit = {},
  now = Date.now,
}) {
  const authFailures = createAuthFailureTracker({ ...authFailureLimit, now });
  // 图片代理走独立签名，不依赖 Bearer；无口令（单元测试）时不创建服务。
  const mediaProxyService = idolFeedMediaProxyService
    || (config.playerToken
      ? createIdolFeedMediaProxyService({
        secret: config.playerToken,
        diskCacheDir: config.idolFeedMediaCacheDir,
        diskCacheMaxBytes: config.idolFeedMediaCacheMaxBytes,
        diskCacheTtlMs: config.idolFeedMediaCacheTtlMs,
      })
      : null);
  const videoProxyService = idolFeedVideoProxyService
    || (idolFeedStore && typeof idolFeedStore.getPost === "function" && config.playerToken
      ? createIdolFeedVideoProxyService({
        store: idolFeedStore,
        secret: config.playerToken,
        config,
      })
      : null);
  const rewriteFeedPost = (post) => attachVideoProxyToPost(
    rewritePostMediaForProxy(post, {
      secret: config.playerToken,
      mediaProxyBase: config.idolFeedMediaProxyBase,
    }),
    {
      secret: config.playerToken,
      enabled: Boolean(videoProxyService),
    },
  );
  const syncRateLimit = createSyncRateLimiter({
    windowMs: Number(config.idolFeedSyncRateWindowMs || 60_000),
    max: Number(config.idolFeedSyncRateMax || 6),
    now,
  });
  const aiChatEnabled = typeof aiChatService?.isConfigured === "function"
    ? Boolean(aiChatService.isConfigured())
    : Boolean(aiChatService);

  return async function handleApi(req, res) {
    const parsed = new URL(req.url, "http://127.0.0.1");
    const readMethod = req.method === "GET" || req.method === "HEAD";

    if (parsed.pathname === "/api/health") {
      if (!readMethod) {
        sendMethodNotAllowed(res, ["GET", "HEAD"]);
        return;
      }
      sendJson(res, 200, { ok: true, service: "episode-token-player" });
      return;
    }

    // 图片代理必须在 Bearer 鉴权门之前：<img> 无法携带 Authorization，
    // 改用签名校验；签名错误直接 403，不触发主站口令防爆破锁定。
    if (parsed.pathname === "/api/idol-feed/media-proxy") {
      if (!readMethod) {
        sendMethodNotAllowed(res, ["GET", "HEAD"]);
        return;
      }
      if (!mediaProxyService) {
        sendJson(res, 503, { ok: false, message: "图片代理暂未配置" });
        return;
      }
      const controller = new AbortController();
      // 浏览器离开页面或取消图片请求时立刻中止上游下载，避免死连接继续占满带宽。
      const onClientClose = () => {
        if (!res.writableFinished) {
          controller.abort();
        }
      };
      res.on("close", onClientClose);
      try {
        const result = await mediaProxyService.proxy({
          url: parsed.searchParams.get("url") || "",
          sig: parsed.searchParams.get("sig") || "",
          method: req.method,
        }, {
          signal: controller.signal,
          ifNoneMatch: req.headers["if-none-match"] || "",
        });
        if (res.destroyed || res.writableEnded) {
          return;
        }
        res.writeHead(result.status, result.headers);
        if (req.method === "HEAD" || result.status === 304 || !result.body) {
          res.end();
        } else {
          res.end(result.body);
        }
      } catch (error) {
        console.error(`图片代理请求失败：${error?.message || "unknown error"}`);
        if (!res.headersSent && !res.destroyed && !res.writableEnded) {
          sendJson(res, 502, { ok: false, message: "图片代理暂时不可用" });
        }
      } finally {
        res.off("close", onClientClose);
      }
      return;
    }

    // 微博视频代理同样在 Bearer 鉴权门之前：<video> 无法携带 Authorization，
    // 改用按 postId 派生的独立 HMAC 签名校验并按需透传 Range 流。
    if (parsed.pathname === "/api/idol-feed/video-proxy") {
      if (!readMethod) {
        sendMethodNotAllowed(res, ["GET", "HEAD"]);
        return;
      }
      if (!videoProxyService) {
        sendJson(res, 503, { ok: false, message: "视频代理暂未配置" });
        return;
      }
      try {
        await videoProxyService.stream({
          postId: parsed.searchParams.get("postId") || "",
          sig: parsed.searchParams.get("sig") || "",
          method: req.method,
          rangeHeader: req.headers.range || "",
          res,
        });
      } catch (error) {
        console.error(`视频代理请求失败：${error?.message || "unknown error"}`);
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          sendJson(res, 502, { ok: false, message: "视频代理暂时不可用" });
        }
      }
      return;
    }

    const clientIp = getClientIp(req, {
      trustedProxyHops: config.accessLogTrustedProxyHops,
    });

    // 所有鉴权分支（含 X-Ingest-Token）先统一检查 IP 锁定，避免绕过防爆破限流。
    const retryAfterSeconds = authFailures.getRetryAfterSeconds(clientIp);
    if (retryAfterSeconds > 0) {
      res.setHeader("retry-after", String(retryAfterSeconds));
      sendJson(res, 429, { ok: false, message: "尝试次数过多，请稍后再试" });
      return;
    }

    // 外部爬虫可用独立 X-Ingest-Token 或 Bearer 推送；未设置独立密钥时回退复用主站口令。
    // 主站 PLAYER_TOKEN 始终保留访问权，兼容既有部署。
    const isIngestRequest = parsed.pathname === "/api/idol-feed/ingest" && req.method === "POST";
    const ingestHeader = String(req.headers["x-ingest-token"] || "").trim();
    const bearerToken = getBearerToken(req);
    const ingestSecret = config.idolFeedIngestToken || config.playerToken;
    let authorized = false;

    if (isIngestRequest) {
      const candidates = [ingestHeader, bearerToken].filter(Boolean);
      authorized = candidates.some((candidate) => (
        safeCompare(candidate, ingestSecret) || safeCompare(candidate, config.playerToken)
      ));
      if (!authorized) {
        const recordRetryAfter = authFailures.recordFailure(clientIp);
        if (recordRetryAfter > 0) {
          res.setHeader("retry-after", String(recordRetryAfter));
          sendJson(res, 429, { ok: false, message: "尝试次数过多，请稍后再试" });
          return;
        }
        sendJson(res, 401, { ok: false, message: "动态推送密钥错误" });
        return;
      }
    } else if (!safeCompare(bearerToken, config.playerToken)) {
      const recordRetryAfter = authFailures.recordFailure(clientIp);
      if (recordRetryAfter > 0) {
        res.setHeader("retry-after", String(recordRetryAfter));
        sendJson(res, 429, { ok: false, message: "尝试次数过多，请稍后再试" });
        return;
      }
      sendJson(res, 401, { ok: false, message: "暗号错误，请重试" });
      return;
    }

    // 仅未锁定且认证成功时清除失败计数。
    authFailures.clear(clientIp);

    if (parsed.pathname === "/api/source-metrics") {
      if (req.method !== "PUT") {
        sendMethodNotAllowed(res, ["PUT"]);
        return;
      }
      try {
        const input = await readJsonBody(req);
        const result = sourceQualityTracker
          ? await sourceQualityTracker.record(input)
          : { accepted: false, reason: "unavailable" };
        sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        sendJson(res, error.statusCode === 400 ? 400 : 503, {
          ok: false, message: error.statusCode === 400 ? error.message : "片源反馈暂时不可用",
        });
      }
      return;
    }

    if (parsed.pathname === "/api/chat") {
      if (req.method !== "POST") {
        sendMethodNotAllowed(res, ["POST"]);
        return;
      }
      await handleChatRequest(req, res, { config, aiChatService, chatUserMessageStore });
      return;
    }

    if (parsed.pathname === "/api/idols") {
      if (!idolStore) {
        sendJson(res, 503, { ok: false, message: "偶像配置服务暂时不可用" });
        return;
      }
      try {
        if (readMethod) {
          const items = await idolStore.list({
            includeDisabled: parsed.searchParams.get("includeDisabled") === "1",
          });
          sendJson(res, 200, { ok: true, items });
          return;
        }
        if (req.method === "PUT") {
          const input = await readJsonBody(req, { maxBytes: 64 * 1024 });
          const item = await idolStore.upsert(input);
          sendJson(res, 200, { ok: true, item });
          return;
        }
        sendMethodNotAllowed(res, ["GET", "HEAD", "PUT"]);
      } catch (error) {
        sendIdolError(res, error);
      }
      return;
    }

    if (parsed.pathname.startsWith("/api/idols/")) {
      if (!idolStore) {
        sendJson(res, 503, { ok: false, message: "偶像配置服务暂时不可用" });
        return;
      }
      if (req.method !== "DELETE") {
        sendMethodNotAllowed(res, ["DELETE"]);
        return;
      }
      const id = decodePathSegment(parsed.pathname.slice("/api/idols/".length));
      if (!id) {
        sendJson(res, 400, { ok: false, message: "偶像标识无效" });
        return;
      }
      try {
        const removed = await idolStore.remove(id);
        if (!removed) {
          sendJson(res, 404, { ok: false, message: "偶像不存在" });
          return;
        }
        sendJson(res, 200, { ok: true, removed: true });
      } catch (error) {
        sendIdolError(res, error);
      }
      return;
    }

    if (parsed.pathname === "/api/idol-feed") {
      if (!idolFeedStore) {
        sendJson(res, 503, { ok: false, message: "动态流服务暂时不可用" });
        return;
      }
      if (!readMethod) {
        sendMethodNotAllowed(res, ["GET", "HEAD"]);
        return;
      }
      try {
        const rawLimit = Number(parsed.searchParams.get("limit") || 20);
        const result = await idolFeedStore.list({
          idolId: parsed.searchParams.get("idolId") || "all",
          platform: parsed.searchParams.get("platform") || "all",
          q: parsed.searchParams.get("q") || "",
          cursor: parsed.searchParams.get("cursor") || null,
          limit: Number.isSafeInteger(rawLimit) ? rawLimit : 20,
        });
        sendJson(res, 200, {
          ok: true,
          ...result,
          items: Array.isArray(result?.items)
            ? result.items.map(rewriteFeedPost)
            : result?.items,
        });
      } catch (error) {
        sendFeedError(res, error, "动态流");
      }
      return;
    }

    if (parsed.pathname.startsWith("/api/idol-feed/items/")) {
      if (!idolFeedStore) {
        sendJson(res, 503, { ok: false, message: "动态流服务暂时不可用" });
        return;
      }
      if (req.method !== "DELETE") {
        sendMethodNotAllowed(res, ["DELETE"]);
        return;
      }
      const id = decodePathSegment(parsed.pathname.slice("/api/idol-feed/items/".length));
      if (!id) {
        sendJson(res, 400, { ok: false, message: "动态编号无效" });
        return;
      }
      try {
        const removed = await idolFeedStore.removePost(id);
        if (!removed) {
          sendJson(res, 404, { ok: false, message: "动态不存在" });
          return;
        }
        sendJson(res, 200, { ok: true, removed: true });
      } catch (error) {
        sendFeedError(res, error, "动态流");
      }
      return;
    }

    // 发布动态接口已移除：显式返回 404，避免 POST 落入全局 405 兜底。
    if (parsed.pathname === "/api/idol-feed/items") {
      sendJson(res, 404, { ok: false, message: "接口不存在" });
      return;
    }

    if (parsed.pathname === "/api/idol-feed/ingest") {
      if (!idolFeedStore) {
        sendJson(res, 503, { ok: false, message: "动态流服务暂时不可用" });
        return;
      }
      if (req.method !== "POST") {
        sendMethodNotAllowed(res, ["POST"]);
        return;
      }
      try {
        const input = await readJsonBody(req, { maxBytes: 1024 * 1024 });
        if (!Array.isArray(input.items)) {
          sendJson(res, 400, { ok: false, message: "items 必须是动态数组" });
          return;
        }
        if (input.items.length > 50) {
          sendJson(res, 400, { ok: false, message: "单次最多推送 50 条动态" });
          return;
        }
        const result = await idolFeedStore.ingest(input.items, { sourceKind: "webhook" });
        sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        sendFeedError(res, error, "动态流");
      }
      return;
    }

    if (parsed.pathname === "/api/idol-feed/sources") {
      if (!idolFeedStore) {
        sendJson(res, 503, { ok: false, message: "动态订阅服务暂时不可用" });
        return;
      }
      try {
        if (readMethod) {
          const items = await idolFeedStore.listSources();
          sendJson(res, 200, { ok: true, items });
          return;
        }
        if (req.method === "PUT") {
          const input = await readJsonBody(req, { maxBytes: 64 * 1024 });
          const item = await idolFeedStore.upsertSource(input);
          sendJson(res, 200, { ok: true, item });
          return;
        }
        sendMethodNotAllowed(res, ["GET", "HEAD", "PUT"]);
      } catch (error) {
        sendFeedError(res, error, "动态订阅");
      }
      return;
    }

    if (parsed.pathname.startsWith("/api/idol-feed/sources/")) {
      if (!idolFeedStore) {
        sendJson(res, 503, { ok: false, message: "动态订阅服务暂时不可用" });
        return;
      }
      if (req.method !== "DELETE") {
        sendMethodNotAllowed(res, ["DELETE"]);
        return;
      }
      const id = decodePathSegment(parsed.pathname.slice("/api/idol-feed/sources/".length));
      if (!id) {
        sendJson(res, 400, { ok: false, message: "订阅源标识无效" });
        return;
      }
      try {
        const result = await idolFeedStore.removeSource(id);
        if (!result?.removed) {
          sendJson(res, 404, { ok: false, message: "订阅源不存在" });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          removed: true,
          removedPosts: Number(result.removedPosts) || 0,
        });
      } catch (error) {
        sendFeedError(res, error, "动态订阅");
      }
      return;
    }

    if (parsed.pathname === "/api/idol-feed/sync") {
      if (!idolFeedSyncService) {
        sendJson(res, 503, { ok: false, message: "动态同步服务暂时不可用" });
        return;
      }
      if (req.method !== "POST") {
        sendMethodNotAllowed(res, ["POST"]);
        return;
      }
      const rate = syncRateLimit(clientIp);
      if (!rate.allowed) {
        res.setHeader("retry-after", String(rate.retryAfterSeconds));
        sendJson(res, 429, { ok: false, message: "同步过于频繁，请稍后再试" });
        return;
      }
      try {
        const input = await readOptionalJsonBody(req, { maxBytes: 8 * 1024 });
        const sourceId = typeof input.sourceId === "string" ? input.sourceId.trim() : "";
        const validFormats = new Set(["rss", "atom", "json", "apify"]);
        const parseFormatFilter = (raw, label) => {
          if (raw === undefined) {
            return undefined;
          }
          if (!Array.isArray(raw)) {
            const error = new Error(`${label} 必须是格式数组`);
            error.statusCode = 400;
            throw error;
          }
          const cleaned = [...new Set(raw.map((item) => String(item || "").trim().toLowerCase()).filter(Boolean))];
          for (const format of cleaned) {
            if (!validFormats.has(format)) {
              const error = new Error(`${label} 包含不支持的格式：${format}`);
              error.statusCode = 400;
              throw error;
            }
          }
          return cleaned;
        };
        const syncOptions = sourceId ? { sourceId } : {};
        const formats = parseFormatFilter(input.formats, "formats");
        const excludeFormats = parseFormatFilter(input.excludeFormats, "excludeFormats");
        if (formats) {
          syncOptions.formats = formats;
        }
        if (excludeFormats) {
          syncOptions.excludeFormats = excludeFormats;
        }
        const results = await idolFeedSyncService.sync(syncOptions);
        sendJson(res, 200, { ok: true, results });
      } catch (error) {
        sendFeedError(res, error, "动态同步");
      }
      return;
    }

    if (parsed.pathname === "/api/recent-plays") {
      try {
        if (readMethod) {
          const items = await recentPlayStore.list();
          const missingCovers = items.filter((item) => !item.cover);
          if (missingCovers.length > 0) {
            // 先用待看片单的本地封面补齐，避免为老记录额外发起远程请求。
            try {
              const watchItems = await watchlistStore.list();
              const coverByDetailUrl = new Map();
              const coverByDramaName = new Map();
              for (const entry of Array.isArray(watchItems) ? watchItems : []) {
                if (!entry?.cover) {
                  continue;
                }
                if (entry.detailUrl) {
                  coverByDetailUrl.set(String(entry.detailUrl), entry.cover);
                }
                if (entry.dramaName) {
                  coverByDramaName.set(String(entry.dramaName), entry.cover);
                }
              }
              for (const item of missingCovers) {
                const cover = coverByDetailUrl.get(item.detailUrl) || coverByDramaName.get(item.dramaName);
                if (cover) {
                  item.cover = cover;
                }
              }
            } catch {
              // 待看片单不可用时继续尝试片源详情，不影响最近播放列表。
            }

            // 单次最多补 6 条详情封面；任一失败静默忽略，绝不阻断列表响应。
            const stillMissing = items.filter((item) => !item.cover).slice(0, 6);
            if (stillMissing.length > 0 && typeof catalogService?.getDetail === "function") {
              await Promise.all(stillMissing.map(async (item) => {
                try {
                  const detail = await catalogService.getDetail(item.detailUrl);
                  const cover = typeof detail?.cover === "string" ? detail.cover : "";
                  if (cover) {
                    item.cover = cover;
                    Promise.resolve(recentPlayStore.updateCover(item.id, cover)).catch(() => {});
                  }
                } catch {
                  // 详情页暂时不可达时保留空封面。
                }
              }));
            }
          }
          sendJson(res, 200, { ok: true, items });
          return;
        }

        if (req.method === "PUT") {
          const input = await readJsonBody(req);
          const item = await recentPlayStore.upsert(input);
          sendJson(res, 200, { ok: true, item });
          return;
        }

        if (req.method === "DELETE") {
          const deletedCount = await recentPlayStore.clear();
          sendJson(res, 200, { ok: true, deletedCount });
          return;
        }

        sendMethodNotAllowed(res, ["GET", "HEAD", "PUT", "DELETE"]);
      } catch (error) {
        sendRecentPlayError(res, error);
      }
      return;
    }

    if (parsed.pathname === "/api/watchlist") {
      try {
        if (readMethod) {
          const items = await watchlistStore.list();
          sendJson(res, 200, { ok: true, items });
          return;
        }

        if (req.method === "PUT") {
          const input = await readJsonBody(req);
          const item = await watchlistStore.upsert(input);
          sendJson(res, 200, { ok: true, item });
          return;
        }

        if (req.method === "DELETE") {
          const deletedCount = await watchlistStore.clear();
          sendJson(res, 200, { ok: true, deletedCount });
          return;
        }

        sendMethodNotAllowed(res, ["GET", "HEAD", "PUT", "DELETE"]);
      } catch (error) {
        sendWatchlistError(res, error);
      }
      return;
    }

    if (parsed.pathname.startsWith("/api/watchlist/")) {
      if (req.method !== "DELETE") {
        sendMethodNotAllowed(res, ["DELETE"]);
        return;
      }

      const id = decodePathSegment(parsed.pathname.slice("/api/watchlist/".length));
      if (!id) {
        sendJson(res, 400, { ok: false, message: "资源标识无效" });
        return;
      }

      try {
        const removed = await watchlistStore.remove(id);
        sendJson(res, 200, { ok: true, removed });
      } catch (error) {
        sendWatchlistError(res, error);
      }
      return;
    }

    if (parsed.pathname.startsWith("/api/recent-plays/")) {
      if (req.method !== "DELETE") {
        sendMethodNotAllowed(res, ["DELETE"]);
        return;
      }

      const id = decodePathSegment(parsed.pathname.slice("/api/recent-plays/".length));
      if (!id) {
        sendJson(res, 400, { ok: false, message: "资源标识无效" });
        return;
      }

      try {
        const removed = await recentPlayStore.remove(id);
        sendJson(res, 200, { ok: true, removed });
      } catch (error) {
        sendRecentPlayError(res, error);
      }
      return;
    }

    if (parsed.pathname === "/api/vod-sources") {
      try {
        if (readMethod) {
          const items = await vodSourceManager.listSources();
          sendJson(res, 200, { ok: true, items });
          return;
        }

        if (req.method === "PUT") {
          const input = await readJsonBody(req);
          const item = await vodSourceManager.upsertSource(input);
          sendJson(res, 200, { ok: true, item });
          return;
        }

        sendMethodNotAllowed(res, ["GET", "HEAD", "PUT"]);
      } catch (error) {
        sendVodSourceError(res, error);
      }
      return;
    }

    if (parsed.pathname.startsWith("/api/vod-sources/")) {
      if (req.method !== "DELETE") {
        sendMethodNotAllowed(res, ["DELETE"]);
        return;
      }

      const sourceId = decodePathSegment(parsed.pathname.slice("/api/vod-sources/".length));
      if (!sourceId) {
        sendJson(res, 400, { ok: false, message: "资源标识无效" });
        return;
      }

      try {
        const removed = await vodSourceManager.removeSource(sourceId);
        if (!removed) {
          sendJson(res, 404, { ok: false, message: "片源不存在" });
          return;
        }
        sendJson(res, 200, { ok: true, removed: true });
      } catch (error) {
        sendVodSourceError(res, error);
      }
      return;
    }

    if (!readMethod) {
      sendMethodNotAllowed(res, ["GET", "HEAD"]);
      return;
    }

    if (parsed.pathname === "/api/verify") {
      let announcement = null;
      try {
        announcement = await announcementStore.getCurrent();
      } catch (error) {
        console.error(`更新公告数据库查询失败：${error.message}`);
      }
      sendJson(res, 200, { ok: true, announcement, aiChatEnabled });
      return;
    }

    if (parsed.pathname === "/api/search") {
      const keyword = String(parsed.searchParams.get("wd") || "").trim();
      const rawPage = String(parsed.searchParams.get("page") || "").trim();
      const page = rawPage ? Number(rawPage) : 1;
      const pageUrl = String(parsed.searchParams.get("pageUrl") || "").trim();

      if (!keyword) {
        sendJson(res, 400, { ok: false, message: "请输入剧名关键词" });
        return;
      }

      if (keyword.length > 100) {
        sendJson(res, 400, { ok: false, message: "搜索关键词过长，请控制在 100 字以内" });
        return;
      }

      if (!Number.isSafeInteger(page) || page < 1) {
        sendJson(res, 400, { ok: false, message: "搜索页码不正确" });
        return;
      }

      catalogService
        .search(keyword, { page, pageUrl })
        .then((data) => {
          sendJson(res, 200, { ok: true, ...data });
        })
        .catch((error) => {
          sendJson(res, errorStatus(error, "搜索失败"), { ok: false, message: error.message || "搜索失败" });
        });
      return;
    }

    if (parsed.pathname === "/api/import") {
      const detailUrl = String(parsed.searchParams.get("detailUrl") || "");
      const requestedSourceId = String(parsed.searchParams.get("sourceId") || "");
      const requestedDramaName = String(parsed.searchParams.get("dramaName") || "");

      catalogService
        .importSource(detailUrl, requestedSourceId, requestedDramaName)
        .then((data) => {
          sendJson(res, 200, { ok: true, ...data });
        })
        .catch((error) => {
          sendJson(res, errorStatus(error, "导入播放列表失败"), { ok: false, message: error.message || "导入播放列表失败" });
        });
      return;
    }

    sendJson(res, 404, { ok: false, message: "接口不存在" });
  };
}

module.exports = {
  createApiHandler,
};
