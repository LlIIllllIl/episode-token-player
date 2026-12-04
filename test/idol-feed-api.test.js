"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const test = require("node:test");
const { createApiHandler } = require("../src/server/http/api-handler");

const TOKEN = "feed-test-token";
const INGEST_TOKEN = "ingest-only-token";
const IDOL = {
  id: "sulong",
  name: "汪苏泷",
  theme: { accentColor: "#F05A97", eraId: "romanova", eraName: "罗曼城", badgeText: "0917" },
  sortOrder: 10,
  enabled: true,
};
const POST = {
  id: "d".repeat(64),
  idolId: "sulong",
  platform: "instagram",
  textContent: "动态",
  publishedAt: 1787443200000,
};

function authHeaders(extra = {}) {
  return {
    Authorization: `Bearer ${encodeURIComponent(TOKEN)}`,
    ...extra,
  };
}

function createDeps() {
  const calls = [];
  return {
    calls,
    idolStore: {
      async list(options) {
        calls.push(["idol:list", options]);
        return [IDOL];
      },
      async upsert(input) {
        calls.push(["idol:upsert", input]);
        return { ...IDOL, ...input };
      },
      async remove(id) {
        calls.push(["idol:remove", id]);
        return true;
      },
    },
    idolFeedStore: {
      async list(query) {
        calls.push(["feed:list", query]);
        return { items: [POST], nextCursor: "cursor-1", totalStored: 1 };
      },
      async removePost(id) {
        calls.push(["feed:remove", id]);
        return true;
      },
      async ingest(items, options) {
        calls.push(["feed:ingest", items.length, options]);
        return { inserted: items.length, updated: 0, skipped: 0 };
      },
      async listSources() {
        calls.push(["source:list"]);
        return [{ id: "source-1" }];
      },
      async upsertSource(input) {
        calls.push(["source:upsert", input]);
        return { id: input.id || "source-1", ...input };
      },
      async removeSource(id) {
        calls.push(["source:remove", id]);
        return { removed: true, removedPosts: 3 };
      },
    },
    idolFeedSyncService: {
      async sync(input) {
        calls.push(["sync", input]);
        return [{ sourceId: "source-1", status: "ok", fetched: 1, upserted: 1 }];
      },
    },
  };
}

async function withApiServer(deps, callback) {
  const handler = createApiHandler({
    config: {
      playerToken: TOKEN,
      idolFeedIngestToken: INGEST_TOKEN,
      idolFeedSyncRateMax: 2,
      idolFeedSyncRateWindowMs: 60_000,
      accessLogTrustedProxyHops: 0,
    },
    recentPlayStore: {},
    watchlistStore: {},
    announcementStore: { async getCurrent() { return null; } },
    aiChatService: null,
    catalogService: {},
    authFailureLimit: { maxFailures: 100 },
    ...deps,
  });
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((error) => {
      res.writeHead(500);
      res.end(error.message);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await callback(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  }
}

test("多偶像与动态接口全部要求鉴权", async () => {
  const deps = createDeps();
  await withApiServer(deps, async (origin) => {
    const requests = [
      ["GET", "/api/idols"],
      ["PUT", "/api/idols"],
      ["DELETE", `/api/idols/${IDOL.id}`],
      ["GET", "/api/idol-feed"],
      ["POST", "/api/idol-feed/items"],
      ["DELETE", `/api/idol-feed/items/${POST.id}`],
      ["POST", "/api/idol-feed/ingest"],
      ["GET", "/api/idol-feed/sources"],
      ["PUT", "/api/idol-feed/sources"],
      ["DELETE", "/api/idol-feed/sources/source-1"],
      ["POST", "/api/idol-feed/sync"],
    ];
    for (const [method, path] of requests) {
      const response = await fetch(`${origin}${path}`, { method });
      assert.equal(response.status, 401, `${method} ${path}`);
    }
  });
});

test("发布动态接口已移除，POST /api/idol-feed/items 返回 404", async () => {
  const deps = createDeps();
  await withApiServer(deps, async (origin) => {
    const response = await fetch(`${origin}/api/idol-feed/items`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ items: [] }),
    });
    assert.equal(response.status, 404);
    const data = await response.json();
    assert.equal(data.ok, false);
    assert.equal(data.message, "接口不存在");
    assert.equal(
      deps.calls.some(([name]) => name === "feed:ingest"),
      false,
      "已移除的发布接口不应再写入动态",
    );
  });
});

test("偶像 CRUD 与动态流查询按契约工作", async () => {
  const deps = createDeps();
  await withApiServer(deps, async (origin) => {
    const idols = await fetch(`${origin}/api/idols?includeDisabled=1`, { headers: authHeaders() });
    assert.equal(idols.status, 200);
    assert.equal((await idols.json()).items[0].id, "sulong");
    assert.deepEqual(deps.calls.find(([name]) => name === "idol:list"), ["idol:list", { includeDisabled: true }]);

    const put = await fetch(`${origin}/api/idols`, {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ id: "third", name: "第三位偶像", theme: { accentColor: "#123456" } }),
    });
    assert.equal(put.status, 200);
    assert.equal((await put.json()).item.name, "第三位偶像");

    const removed = await fetch(`${origin}/api/idols/third`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    assert.equal(removed.status, 200);
    assert.deepEqual(deps.calls.find(([name]) => name === "idol:remove"), ["idol:remove", "third"]);

    const feed = await fetch(
      `${origin}/api/idol-feed?idolId=sulong&platform=weibo&q=%E7%BD%97%E6%9B%BC&cursor=c1&limit=5`,
      { headers: authHeaders() },
    );
    assert.equal(feed.status, 200);
    const feedData = await feed.json();
    assert.equal(feedData.nextCursor, "cursor-1");
    assert.equal(feedData.items[0].id, POST.id);
    assert.deepEqual(deps.calls.find(([name]) => name === "feed:list")[1], {
      idolId: "sulong",
      platform: "weibo",
      q: "罗曼",
      cursor: "c1",
      limit: 5,
    });

    const deleteItem = await fetch(`${origin}/api/idol-feed/items/${POST.id}`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    assert.equal(deleteItem.status, 200);
  });
});

test("动态推送支持独立 Ingest Token 且保留主站 Bearer 通道", async () => {
  const deps = createDeps();
  await withApiServer(deps, async (origin) => {
    const wrong = await fetch(`${origin}/api/idol-feed/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ingest-Token": "wrong",
      },
      body: JSON.stringify({ items: [] }),
    });
    assert.equal(wrong.status, 401);

    const ingestBody = JSON.stringify({
      items: [{ idolId: "sulong", platform: "x", textContent: "外部动态", externalPostId: "x-1" }],
    });
    const viaIngest = await fetch(`${origin}/api/idol-feed/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ingest-Token": INGEST_TOKEN,
      },
      body: ingestBody,
    });
    assert.equal(viaIngest.status, 200);
    assert.deepEqual(await viaIngest.json(), { ok: true, inserted: 1, updated: 0, skipped: 0 });

    const viaBearer = await fetch(`${origin}/api/idol-feed/ingest`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: ingestBody,
    });
    assert.equal(viaBearer.status, 200);

    const tooMany = await fetch(`${origin}/api/idol-feed/ingest`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        items: Array.from({ length: 51 }, (_, index) => ({
          idolId: "sulong",
          platform: "x",
          textContent: `批量 ${index}`,
        })),
      }),
    });
    assert.equal(tooMany.status, 400);
    assert.equal(deps.calls.filter(([name]) => name === "feed:ingest").length, 2);
  });
});

test("订阅源管理与同步触发受频率限制", async () => {
  const deps = createDeps();
  await withApiServer(deps, async (origin) => {
    const list = await fetch(`${origin}/api/idol-feed/sources`, { headers: authHeaders() });
    assert.equal(list.status, 200);
    assert.equal((await list.json()).items[0].id, "source-1");

    const put = await fetch(`${origin}/api/idol-feed/sources`, {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        idolId: "sulong",
        platform: "instagram",
        name: "官方 RSS",
        feedUrl: "https://feeds.example/rss.xml",
        format: "rss",
      }),
    });
    assert.equal(put.status, 200);

    const remove = await fetch(`${origin}/api/idol-feed/sources/source-1`, {
      method: "DELETE",
      headers: authHeaders(),
    });
    assert.equal(remove.status, 200);
    assert.deepEqual(await remove.json(), { ok: true, removed: true, removedPosts: 3 });

    const first = await fetch(`${origin}/api/idol-feed/sync`, {
      method: "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ sourceId: "source-1" }),
    });
    assert.equal(first.status, 200);
    assert.deepEqual((await first.json()).results[0].status, "ok");
    assert.deepEqual(deps.calls.find(([name]) => name === "sync")[1], { sourceId: "source-1" });

    const second = await fetch(`${origin}/api/idol-feed/sync`, {
      method: "POST",
      headers: authHeaders(),
    });
    assert.equal(second.status, 200);

    const third = await fetch(`${origin}/api/idol-feed/sync`, {
      method: "POST",
      headers: authHeaders(),
    });
    assert.equal(third.status, 429);
    assert.ok(Number(third.headers.get("retry-after")) >= 1);
  });
});

test("无存储依赖时新接口返回 503 而非崩溃", async () => {
  await withApiServer({
    idolStore: null,
    idolFeedStore: null,
    idolFeedSyncService: null,
  }, async (origin) => {
    const response = await fetch(`${origin}/api/idols`, { headers: authHeaders() });
    assert.equal(response.status, 503);
  });
});

test("Ingest 错误密钥计入防爆破锁定，锁定期内正确密钥也返回 429", async () => {
  let clock = 1_000_000;
  const deps = createDeps();
  await withApiServer({
    ...deps,
    authFailureLimit: { maxFailures: 2, windowMs: 60_000 },
    now: () => clock,
  }, async (origin) => {
    const body = JSON.stringify({ items: [{ idolId: "sulong", platform: "x", textContent: "锁定测试" }] });
    const send = (headers) => fetch(`${origin}/api/idol-feed/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body,
    });

    const first = await send({ "X-Ingest-Token": "wrong" });
    assert.equal(first.status, 401);
    const second = await send({ "X-Ingest-Token": "wrong" });
    assert.equal(second.status, 429, "第二次错误后达到阈值");
    assert.ok(Number(second.headers.get("retry-after")) >= 1);

    const lockedCorrect = await send({ "X-Ingest-Token": INGEST_TOKEN });
    assert.equal(lockedCorrect.status, 429, "锁定期内正确 Ingest Token 不得绕过");
    assert.equal((await send(authHeaders())).status, 429, "锁定期内主站 Bearer 同样被锁定");
    assert.equal(deps.calls.filter(([name]) => name === "feed:ingest").length, 0);

    clock += 60_001;
    const recovered = await send({ "X-Ingest-Token": INGEST_TOKEN });
    assert.equal(recovered.status, 200, "窗口结束后应自动解锁");
    assert.equal(deps.calls.filter(([name]) => name === "feed:ingest").length, 1);
  });
});

test("Ingest 支持独立 Token 的 Bearer 通道且不影响普通接口鉴权", async () => {
  const deps = createDeps();
  await withApiServer(deps, async (origin) => {
    const body = JSON.stringify({ items: [{ idolId: "sulong", platform: "x", textContent: "Bearer 测试" }] });
    const viaIngestBearer = await fetch(`${origin}/api/idol-feed/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${INGEST_TOKEN}`,
      },
      body,
    });
    assert.equal(viaIngestBearer.status, 200);
    assert.equal((await viaIngestBearer.json()).inserted, 1);

    const onNormalRoute = await fetch(`${origin}/api/idols`, {
      headers: { Authorization: `Bearer ${INGEST_TOKEN}` },
    });
    assert.equal(onNormalRoute.status, 401, "Ingest Token 不能越权访问普通接口");

    const wrongBearer = await fetch(`${origin}/api/idol-feed/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer wrong-bearer",
      },
      body,
    });
    assert.equal(wrongBearer.status, 401);
  });
});

test("图片代理在 Bearer 鉴权之前按签名放行 GET/HEAD，透传 If-None-Match 并支持 304，其他方法返回 405", async () => {
  const calls = [];
  const optionsLog = [];
  const proxyUrl = `${"https://tvax2.sinaimg.cn/a.jpg"}`;
  await withApiServer({
    idolFeedMediaProxyService: {
      async proxy(input, options) {
        calls.push(input);
        optionsLog.push(options);
        if (options?.ifNoneMatch === '"etag-1"') {
          return {
            status: 304,
            headers: { "content-type": "image/png", etag: '"etag-1"' },
            body: null,
          };
        }
        return {
          status: 200,
          headers: { "content-type": "image/png", etag: '"etag-1"' },
          body: Buffer.from([1, 2, 3]),
        };
      },
    },
  }, async (origin) => {
    const requestUrl = `${origin}/api/idol-feed/media-proxy?url=${encodeURIComponent(proxyUrl)}&sig=abc`;

    const get = await fetch(requestUrl);
    assert.equal(get.status, 200, "图片代理不得要求 Bearer 鉴权");
    assert.equal(get.headers.get("content-type"), "image/png");
    assert.equal(get.headers.get("etag"), '"etag-1"');
    assert.deepEqual([...new Uint8Array(await get.arrayBuffer())], [1, 2, 3]);
    assert.deepEqual(calls[0], { url: proxyUrl, sig: "abc", method: "GET" });

    const notModified = await fetch(requestUrl, {
      headers: { "If-None-Match": '"etag-1"' },
    });
    assert.equal(notModified.status, 304);
    assert.equal((await notModified.arrayBuffer()).byteLength, 0, "304 不得返回响应体");
    assert.equal(optionsLog[1]?.ifNoneMatch, '"etag-1"');

    const head = await fetch(requestUrl, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal((await head.arrayBuffer()).byteLength, 0, "HEAD 不得返回响应体");
    assert.equal(calls[2].method, "HEAD");

    const post = await fetch(requestUrl, { method: "POST" });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get("allow"), "GET, HEAD");
    assert.equal(calls.length, 3, "非 GET/HEAD 不得调用代理服务");
  });
});

test("动态列表把受保护图床改写为签名代理地址", async () => {
  const proxiedPost = {
    ...POST,
    media: [{
      type: "image",
      url: "https://tvax2.sinaimg.cn/a.jpg",
      thumbUrl: "https://wx1.sinaimg.cn/thumb.jpg",
    }],
    authorAvatarUrl: "https://tvax1.sinaimg.cn/avatar.jpg",
  };
  await withApiServer({
    idolFeedStore: {
      async list() {
        return { items: [proxiedPost], nextCursor: null, totalStored: 1 };
      },
    },
  }, async (origin) => {
    const feed = await fetch(`${origin}/api/idol-feed`, { headers: authHeaders() });
    assert.equal(feed.status, 200);
    const data = await feed.json();
    for (const value of [
      data.items[0].media[0].url,
      data.items[0].media[0].thumbUrl,
      data.items[0].authorAvatarUrl,
    ]) {
      assert.match(value, /^\/api\/idol-feed\/media-proxy\?url=/);
      const parsed = new URL(value, origin);
      assert.equal(parsed.pathname, "/api/idol-feed/media-proxy");
      assert.match(parsed.searchParams.get("sig"), /^[a-f0-9]{32}$/);
    }
    assert.equal(
      new URL(data.items[0].media[0].url, origin).searchParams.get("url"),
      "https://tvax2.sinaimg.cn/a.jpg",
    );
  });
});

test("视频代理在 Bearer 鉴权之前放行 GET/HEAD 并透传 Range，微博 RSS 视频列表附带签名 streamUrl", async () => {
  const calls = [];
  const weiboVideoPost = {
    ...POST,
    platform: "weibo",
    sourceKind: "rss",
    sourceId: "src-wb",
    media: [{
      type: "video",
      url: "https://video.weibo.com/show?fid=1034:5369279072370807",
      thumbUrl: "https://tvax3.sinaimg.cn/orj480/cover.jpg",
    }],
  };
  await withApiServer({
    idolFeedStore: {
      async list() {
        return { items: [weiboVideoPost], nextCursor: null, totalStored: 1 };
      },
      async getPost() {
        return weiboVideoPost;
      },
    },
    idolFeedVideoProxyService: {
      async stream({ postId, sig, method, rangeHeader, res }) {
        calls.push({ postId, sig, method, rangeHeader });
        res.writeHead(rangeHeader ? 206 : 200, {
          "content-type": "video/mp4",
          "accept-ranges": "bytes",
        });
        res.end(method === "HEAD" ? undefined : Buffer.from([1, 2, 3, 4]));
      },
    },
  }, async (origin) => {
    const feed = await fetch(`${origin}/api/idol-feed`, { headers: authHeaders() });
    assert.equal(feed.status, 200);
    const data = await feed.json();
    const media = data.items[0].media[0];
    assert.equal(media.url, "https://video.weibo.com/show?fid=1034:5369279072370807");
    assert.match(media.thumbUrl, /^\/api\/idol-feed\/media-proxy\?url=/);
    assert.match(media.streamUrl, /^\/api\/idol-feed\/video-proxy\?postId=[a-f0-9]{64}&sig=[a-f0-9]{32}$/);

    const videoGet = await fetch(`${origin}${media.streamUrl}`, {
      headers: { Range: "bytes=0-3" },
    });
    assert.equal(videoGet.status, 206, "视频代理不得要求 Bearer 鉴权");
    assert.equal(videoGet.headers.get("content-type"), "video/mp4");
    assert.deepEqual([...new Uint8Array(await videoGet.arrayBuffer())], [1, 2, 3, 4]);
    assert.equal(calls[0].rangeHeader, "bytes=0-3");
    assert.equal(calls[0].method, "GET");

    const videoHead = await fetch(`${origin}${media.streamUrl}`, { method: "HEAD" });
    assert.equal(videoHead.status, 200);
    assert.equal((await videoHead.arrayBuffer()).byteLength, 0);
    assert.equal(calls[1].method, "HEAD");

    const videoPost = await fetch(`${origin}${media.streamUrl}`, { method: "POST" });
    assert.equal(videoPost.status, 405);
    assert.equal(videoPost.headers.get("allow"), "GET, HEAD");
  });
});
