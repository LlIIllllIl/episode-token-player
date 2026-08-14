"use strict";

const { readJsonBody } = require("./json-body");
const { sendJson } = require("./response");
const { getBearerToken, safeCompare } = require("../utils/auth");

function sendMethodNotAllowed(res, methods) {
  res.setHeader("allow", methods.join(", "));
  sendJson(res, 405, { ok: false, message: "请求方法不允许" });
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

// 优先读取校验层标注的 statusCode；正则只兜底识别旧格式错误（如“分页链接与搜索关键词不匹配”）。
function errorStatus(error, fallbackMessage) {
  if (Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode <= 499) {
    return error.statusCode;
  }

  return /URL|只允许|分页链接/.test(error?.message || "") ? 400 : 502;
}

function createApiHandler({ config, recentPlayStore, announcementStore, tskscnService }) {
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

    const token = getBearerToken(req);

    if (!safeCompare(token, config.playerToken)) {
      sendJson(res, 401, { ok: false, message: "暗号错误, 拒绝接收！" });
      return;
    }

    if (parsed.pathname === "/api/recent-plays") {
      try {
        if (readMethod) {
          const items = await recentPlayStore.list();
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

    if (parsed.pathname.startsWith("/api/recent-plays/")) {
      if (req.method !== "DELETE") {
        sendMethodNotAllowed(res, ["DELETE"]);
        return;
      }

      try {
        const id = parsed.pathname.slice("/api/recent-plays/".length);
        const removed = await recentPlayStore.remove(id);
        sendJson(res, 200, { ok: true, removed });
      } catch (error) {
        sendRecentPlayError(res, error);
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
      sendJson(res, 200, { ok: true, announcement });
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

      if (!Number.isSafeInteger(page) || page < 1) {
        sendJson(res, 400, { ok: false, message: "搜索页码不正确" });
        return;
      }

      tskscnService
        .search(keyword, { page, pageUrl })
        .then((data) => {
          sendJson(res, 200, { ok: true, ...data });
        })
        .catch((error) => {
          sendJson(res, errorStatus(error, "搜索失败"), { ok: false, message: error.message || "搜索失败" });
        });
      return;
    }

    if (parsed.pathname === "/api/detail") {
      tskscnService
        .getDetail(String(parsed.searchParams.get("detailUrl") || ""))
        .then((data) => {
          sendJson(res, 200, { ok: true, ...data });
        })
        .catch((error) => {
          sendJson(res, errorStatus(error, "详情解析失败"), { ok: false, message: error.message || "详情解析失败" });
        });
      return;
    }

    if (parsed.pathname === "/api/resolve") {
      const playUrl = String(parsed.searchParams.get("playUrl") || "");

      tskscnService
        .resolveEpisode(playUrl)
        .then((data) => {
          sendJson(res, 200, { ok: true, ...data });
        })
        .catch((error) => {
          sendJson(res, errorStatus(error, "解析本集失败"), { ok: false, message: error.message || "解析本集失败" });
        });
      return;
    }

    if (parsed.pathname === "/api/import") {
      const detailUrl = String(parsed.searchParams.get("detailUrl") || "");
      const requestedSourceId = String(parsed.searchParams.get("sourceId") || "");
      const requestedDramaName = String(parsed.searchParams.get("dramaName") || "");

      tskscnService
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
