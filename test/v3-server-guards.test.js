"use strict";

// 从旧 mobile-phase4 测试迁移保留的后端护栏：安全响应头与路径参数边界。

const test = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { sendJson } = require("../src/server/http/response");
const { createApiHandler } = require("../src/server/http/api-handler");

const TOKEN = "v3-guard-token";

function invoke(handler, url, options = {}) {
  return new Promise((resolve, reject) => {
    const req = Readable.from(options.body ? [options.body] : []);
    req.url = url;
    req.method = options.method || "GET";
    req.headers = Object.fromEntries(new Headers({
      authorization: `Bearer ${encodeURIComponent(TOKEN)}`,
      ...options.headers,
    }));
    req.socket = { remoteAddress: "198.51.100.40" };
    const headers = new Headers();
    let statusCode = 200;
    const chunks = [];
    const res = {
      setHeader(name, value) { headers.set(name, value); },
      writeHead(code, nextHeaders = {}) {
        statusCode = code;
        for (const [key, value] of Object.entries(nextHeaders)) {
          headers.set(key, value);
        }
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        const body = Buffer.concat(chunks).toString("utf8");
        resolve({
          status: statusCode,
          headers,
          body,
          json: () => JSON.parse(body),
        });
      },
    };
    Promise.resolve(handler(req, res)).catch(reject);
  });
}

test("v3 sendJson 输出安全响应头并禁止嗅探与缓存", () => {
  let code = 0;
  let headers = {};
  let body = "";
  sendJson({
    writeHead(status, next) { code = status; headers = next; },
    end(payload) { body = payload; },
  }, 200, { ok: true });

  assert.equal(code, 200);
  assert.equal(headers["content-type"], "application/json; charset=utf-8");
  assert.equal(headers["cache-control"], "no-store");
  assert.equal(headers["x-content-type-options"], "nosniff");
  assert.equal(headers["referrer-policy"], "no-referrer");
  assert.deepEqual(JSON.parse(body), { ok: true });
});

test("v3 后端校验 DELETE 路径参数编码与边界，并限制过长搜索词", async () => {
  const calls = [];
  const handler = createApiHandler({
    config: { playerToken: TOKEN },
    recentPlayStore: { async remove(id) { calls.push(["recent", id]); return true; } },
    watchlistStore: { async remove(id) { calls.push(["watchlist", id]); return true; } },
    vodSourceManager: { async removeSource(id) { calls.push(["vod", id]); return true; } },
    announcementStore: { async getCurrent() { return null; } },
    catalogService: { async search(kw) { calls.push(["search", kw]); return { results: [] }; } },
  });

  const valid = await invoke(handler, "/api/watchlist/%E6%B5%8B%E8%AF%95id", { method: "DELETE" });
  assert.equal(valid.status, 200);
  assert.deepEqual(calls.at(-1), ["watchlist", "测试id"]);

  for (const badPath of [
    "/api/watchlist/",
    "/api/recent-plays/",
    "/api/vod-sources/",
    "/api/watchlist/%E0%A4%A",
    "/api/vod-sources/foo%2Fbar",
    "/api/recent-plays/%00bad",
  ]) {
    const res = await invoke(handler, badPath, { method: "DELETE" });
    assert.equal(res.status, 400, badPath);
    assert.equal(res.json().message, "资源标识无效", badPath);
  }

  const tooLong = "爱".repeat(101);
  const longRes = await invoke(handler, `/api/search?wd=${encodeURIComponent(tooLong)}`);
  assert.equal(longRes.status, 400);
  assert.match(longRes.json().message, /100 字以内/);
  assert.equal(calls.some(([name]) => name === "search"), false);
});
