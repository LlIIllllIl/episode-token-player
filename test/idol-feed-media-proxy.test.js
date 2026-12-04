"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  MEDIA_BROWSER_CACHE_CONTROL,
  createIdolFeedMediaProxyService,
  deriveWeiboMediumUrl,
  deriveWeiboThumbUrl,
  isProxyableMediaUrl,
  rewritePostMediaForProxy,
  signMediaProxyUrl,
  verifyMediaProxySignature,
} = require("../src/server/services/idol-feed-media-proxy");
const { createMediaDiskCache, hashCacheKey } = require("../src/server/services/media-disk-cache");

const SECRET = "media-proxy-test-token";
const WEIBO_IMAGE = "https://tvax2.sinaimg.cn/large/abc.jpg";
const BILIBILI_IMAGE = "https://i0.hdslb.com/bfs/cover.jpg";

const publicResolver = async () => [{ address: "8.8.8.8", family: 4 }];

function imageResponse(bytes = [1, 2, 3], contentType = "image/jpeg") {
  return new Response(Uint8Array.from(bytes), {
    status: 200,
    headers: { "content-type": contentType },
  });
}

test("图片代理只放行白名单图床且大小写不敏感", () => {
  assert.equal(isProxyableMediaUrl(WEIBO_IMAGE), true);
  assert.equal(isProxyableMediaUrl("https://TVAX2.SINAIMG.CN/a.jpg"), true);
  assert.equal(isProxyableMediaUrl(BILIBILI_IMAGE), true);
  assert.equal(isProxyableMediaUrl("https://scontent.cdninstagram.com/a.jpg"), true);
  assert.equal(isProxyableMediaUrl("https://pbs.twimg.com/media/a.jpg"), true);
  assert.equal(isProxyableMediaUrl("https://i.ytimg.com/vi/a/hq.jpg"), true);

  for (const unsafe of [
    "https://evil.example/a.jpg",
    "https://sinaimg.cn.evil.example/a.jpg",
    "https://evilpbs.twimg.com/a.jpg",
    "http://user:pass@tvax2.sinaimg.cn/a.jpg",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "",
    null,
  ]) {
    assert.equal(isProxyableMediaUrl(unsafe), false, String(unsafe));
  }
});

test("图片代理签名确定、可校验，篡改地址或签名全部拒绝", () => {
  const sig = signMediaProxyUrl(WEIBO_IMAGE, SECRET);
  assert.match(sig, /^[a-f0-9]{32}$/);
  assert.equal(signMediaProxyUrl(WEIBO_IMAGE, SECRET), sig, "同一地址必须得到稳定签名");
  assert.notEqual(signMediaProxyUrl(BILIBILI_IMAGE, SECRET), sig);

  assert.equal(verifyMediaProxySignature(WEIBO_IMAGE, sig, SECRET), true);
  assert.equal(verifyMediaProxySignature(WEIBO_IMAGE, sig.toUpperCase(), SECRET), true);
  assert.equal(verifyMediaProxySignature(`${WEIBO_IMAGE}?x=1`, sig, SECRET), false);
  assert.equal(verifyMediaProxySignature(WEIBO_IMAGE, "0".repeat(32), SECRET), false);
  assert.equal(verifyMediaProxySignature(WEIBO_IMAGE, "", SECRET), false);
  assert.equal(verifyMediaProxySignature(WEIBO_IMAGE, sig, "other-secret"), false);
  assert.equal(signMediaProxyUrl("https://evil.example/a.jpg", SECRET), "", "非白名单地址不生成签名");
});

test("图片代理按图床注入 Referer，并返回安全响应头", async () => {
  const requests = [];
  const service = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: publicResolver,
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return imageResponse([9, 8, 7], "image/jpeg; charset=binary");
    },
  });

  const weibo = await service.proxy({
    url: WEIBO_IMAGE,
    sig: signMediaProxyUrl(WEIBO_IMAGE, SECRET),
    method: "GET",
  });
  assert.equal(weibo.status, 200);
  assert.equal(weibo.headers["content-type"], "image/jpeg");
  assert.equal(weibo.headers["x-content-type-options"], "nosniff");
  assert.match(weibo.headers["content-security-policy"], /default-src 'none'/);
  assert.equal(weibo.headers["referrer-policy"], "no-referrer");
  assert.equal(weibo.headers["cache-control"], MEDIA_BROWSER_CACHE_CONTROL);
  assert.match(weibo.headers.etag, /^"[a-f0-9]{24}"$/);
  assert.deepEqual([...weibo.body], [9, 8, 7]);
  assert.equal(requests[0].init.headers.referer, "https://weibo.com/");

  const notModified = await service.proxy(
    {
      url: WEIBO_IMAGE,
      sig: signMediaProxyUrl(WEIBO_IMAGE, SECRET),
      method: "GET",
    },
    { ifNoneMatch: weibo.headers.etag },
  );
  assert.equal(notModified.status, 304);
  assert.equal(notModified.body, null);
  assert.equal(notModified.headers.etag, weibo.headers.etag);
  assert.equal(requests.length, 1, "ETag 命中 304 不得回源");
  assert.match(requests[0].init.headers["user-agent"], /Mozilla\/5\.0/);
  assert.match(requests[0].init.headers.accept, /image\/avif/);
  assert.equal(requests[0].init.redirect, "manual");

  const bilibili = await service.proxy({
    url: BILIBILI_IMAGE,
    sig: signMediaProxyUrl(BILIBILI_IMAGE, SECRET),
    method: "GET",
  });
  assert.equal(bilibili.status, 200);
  assert.equal(requests[1].init.headers.referer, "https://www.bilibili.com/");

  const head = await service.proxy({
    url: WEIBO_IMAGE,
    sig: signMediaProxyUrl(WEIBO_IMAGE, SECRET),
    method: "HEAD",
  });
  assert.equal(head.status, 200);
  assert.equal(head.body, null, "HEAD 不得写响应体");
});

test("图片代理拒绝非白名单地址、缺失签名与非法方法", async () => {
  let fetched = 0;
  const service = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: publicResolver,
    fetchImpl: async () => {
      fetched += 1;
      return imageResponse();
    },
  });

  const notAllowed = await service.proxy({ url: "https://evil.example/a.jpg", sig: "x", method: "GET" });
  assert.equal(notAllowed.status, 400);

  const missingSig = await service.proxy({ url: WEIBO_IMAGE, method: "GET" });
  assert.equal(missingSig.status, 403);

  const tampered = await service.proxy({
    url: `${WEIBO_IMAGE}?x=1`,
    sig: signMediaProxyUrl(WEIBO_IMAGE, SECRET),
    method: "GET",
  });
  assert.equal(tampered.status, 403);

  const wrongMethod = await service.proxy({ url: WEIBO_IMAGE, sig: "x", method: "POST" });
  assert.equal(wrongMethod.status, 405);
  assert.equal(fetched, 0, "校验失败时不得发起上游请求");
});

test("图片代理逐跳校验 SSRF，内网解析与重定向全部拦截", async () => {
  let fetched = 0;
  const internalService = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: async () => [{ address: "127.0.0.1", family: 4 }],
    fetchImpl: async () => {
      fetched += 1;
      return imageResponse();
    },
  });
  const internal = await internalService.proxy({
    url: WEIBO_IMAGE,
    sig: signMediaProxyUrl(WEIBO_IMAGE, SECRET),
    method: "GET",
  });
  assert.equal(internal.status, 400);
  assert.equal(fetched, 0, "域名解析到内网时不得发起请求");

  const redirects = [];
  const redirectService = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: publicResolver,
    fetchImpl: async (url) => {
      redirects.push(url);
      if (redirects.length === 1) {
        return new Response("", { status: 302, headers: { location: "http://127.0.0.1/admin.png" } });
      }
      return imageResponse();
    },
  });
  const internalRedirect = await redirectService.proxy({
    url: WEIBO_IMAGE,
    sig: signMediaProxyUrl(WEIBO_IMAGE, SECRET),
    method: "GET",
  });
  assert.equal(internalRedirect.status, 400);
  assert.equal(redirects.length, 1, "重定向到内网后不得继续请求");

  const offlist = [];
  const offlistService = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: publicResolver,
    fetchImpl: async (url) => {
      offlist.push(url);
      return new Response("", { status: 302, headers: { location: "https://evil.example/a.jpg" } });
    },
  });
  const blockedRedirect = await offlistService.proxy({
    url: WEIBO_IMAGE,
    sig: signMediaProxyUrl(WEIBO_IMAGE, SECRET),
    method: "GET",
  });
  assert.equal(blockedRedirect.status, 400);
  assert.equal(offlist.length, 1, "重定向到非白名单域名后不得继续请求");
});

test("图片代理拒绝 HTML / SVG、超大响应与上游 404", async () => {
  const service = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: publicResolver,
    maxBytes: 8,
    fetchImpl: async (url) => {
      if (url.includes("html")) {
        return imageResponse([1], "text/html; charset=utf-8");
      }
      if (url.includes("svg")) {
        return imageResponse([1], "image/svg+xml");
      }
      if (url.includes("missing")) {
        return new Response("", { status: 404 });
      }
      if (url.includes("declared")) {
        return {
          status: 200,
          ok: true,
          headers: {
            get(name) {
              if (name === "content-type") return "image/png";
              if (name === "content-length") return "999999";
              return null;
            },
          },
          body: null,
        };
      }
      return new Response(Uint8Array.from({ length: 64 }, () => 1), {
        status: 200,
        headers: { "content-type": "image/png" },
      });
    },
  });

  const sign = (path) => {
    const url = `https://tvax2.sinaimg.cn/${path}.jpg`;
    return { url, sig: signMediaProxyUrl(url, SECRET), method: "GET" };
  };

  assert.equal((await service.proxy(sign("html"))).status, 502);
  assert.equal((await service.proxy(sign("svg"))).status, 502);
  assert.equal((await service.proxy(sign("missing"))).status, 404);
  assert.equal((await service.proxy(sign("declared"))).status, 502);
  assert.equal((await service.proxy(sign("oversized"))).status, 502);
});

test("图片代理拒绝超过 10MB 的声明长度", async () => {
  const service = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: publicResolver,
    fetchImpl: async () => ({
      status: 200,
      ok: true,
      headers: {
        get(name) {
          if (name === "content-type") return "image/jpeg";
          if (name === "content-length") return String(10 * 1024 * 1024 + 1);
          return null;
        },
      },
      body: null,
    }),
  });
  const result = await service.proxy({
    url: WEIBO_IMAGE,
    sig: signMediaProxyUrl(WEIBO_IMAGE, SECRET),
    method: "GET",
  });
  assert.equal(result.status, 502);
});

test("rewritePostMediaForProxy 只重写受保护图片，不改视频播放地址", () => {
  const videoUrl = "https://www.bilibili.com/video/BV1xx411c7mD";
  const embedUrl = "https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&page=1";
  const post = {
    id: "p-1",
    media: [
      { type: "image", url: WEIBO_IMAGE, thumbUrl: "https://wx1.sinaimg.cn/thumb.jpg" },
      {
        type: "video",
        provider: "bilibili",
        videoId: "BV1xx411c7mD",
        url: videoUrl,
        embedUrl,
        thumbUrl: BILIBILI_IMAGE,
      },
      { type: "image", url: "https://evil.example/not-allow.jpg" },
    ],
    authorAvatarUrl: "https://tvax1.sinaimg.cn/avatar.jpg",
  };

  const rewritten = rewritePostMediaForProxy(post, { secret: SECRET });
  assert.notEqual(rewritten, post, "不得原地修改接口数据");
  assert.equal(post.media[0].url, WEIBO_IMAGE, "原始对象保持未改写");

  for (const value of [rewritten.media[0].url, rewritten.media[0].thumbUrl, rewritten.media[1].thumbUrl, rewritten.authorAvatarUrl]) {
    assert.match(value, /^\/api\/idol-feed\/media-proxy\?url=/);
    const parsed = new URL(value, "http://localhost");
    assert.equal(parsed.pathname, "/api/idol-feed/media-proxy");
    assert.equal(
      verifyMediaProxySignature(parsed.searchParams.get("url"), parsed.searchParams.get("sig"), SECRET),
      true,
      "重写后的签名必须可通过校验",
    );
  }
  assert.equal(rewritten.media[1].url, videoUrl, "视频播放页不得代理");
  assert.equal(rewritten.media[1].embedUrl, embedUrl, "embedUrl 不得代理");
  assert.equal(rewritten.media[2].url, "https://evil.example/not-allow.jpg", "非白名单图片保持原样");

  const external = rewritePostMediaForProxy(post, {
    secret: SECRET,
    mediaProxyBase: "https://img-proxy.example.com/?url=",
  });
  assert.equal(external, post, "配置外部代理基址时不得覆盖");
});

test("超过 1024 字符的 Instagram 图床链接仍可正常代理", async () => {
  const longUrl = `https://scontent.cdninstagram.com/v/${"x".repeat(1100)}.jpg`;
  assert.ok(longUrl.length > 1024, "用例必须超过订阅源的 1024 字符上限");
  assert.ok(longUrl.length < 4096);

  const requests = [];
  const service = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: publicResolver,
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return imageResponse([4, 5, 6]);
    },
  });

  const result = await service.proxy({
    url: longUrl,
    sig: signMediaProxyUrl(longUrl, SECRET),
    method: "GET",
  });
  assert.equal(result.status, 200);
  assert.deepEqual([...result.body], [4, 5, 6]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].init.headers.referer, undefined, "Instagram 图床不伪造 Referer");
});

test("图片代理错误响应同样带 nosniff 与 no-referrer 安全头", async () => {
  const service = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: publicResolver,
    fetchImpl: async () => imageResponse(),
  });

  for (const result of [
    await service.proxy({ url: "https://evil.example/a.jpg", sig: "x", method: "GET" }),
    await service.proxy({ url: WEIBO_IMAGE, method: "GET" }),
    await service.proxy({ url: WEIBO_IMAGE, sig: "x", method: "POST" }),
  ]) {
    assert.ok(result.status >= 400);
    assert.equal(result.headers["x-content-type-options"], "nosniff");
    assert.equal(result.headers["referrer-policy"], "no-referrer");
  }
});

test("rewritePostMediaForProxy 为微博大图自动派生 orj480 缩略图与 mw1024 中大图，并保留原图按需查看", () => {
  assert.equal(
    deriveWeiboThumbUrl("https://tvax2.sinaimg.cn/mw2000/abc.jpg"),
    "https://tvax2.sinaimg.cn/orj480/abc.jpg",
  );
  assert.equal(
    deriveWeiboThumbUrl("https://tvax2.sinaimg.cn/large/abc.jpg"),
    "https://tvax2.sinaimg.cn/orj480/abc.jpg",
  );
  assert.equal(
    deriveWeiboThumbUrl("https://tvax2.sinaimg.cn/orj480/abc.jpg"),
    "",
  );
  assert.equal(
    deriveWeiboThumbUrl("https://scontent.cdninstagram.com/v/large/abc.jpg"),
    "",
  );
  assert.equal(
    deriveWeiboMediumUrl("https://tvax2.sinaimg.cn/mw2000/abc.jpg"),
    "https://tvax2.sinaimg.cn/mw1024/abc.jpg",
  );
  assert.equal(
    deriveWeiboMediumUrl("https://tvax2.sinaimg.cn/large/abc.jpg"),
    "https://tvax2.sinaimg.cn/mw1024/abc.jpg",
  );
  assert.equal(
    deriveWeiboMediumUrl("https://tvax2.sinaimg.cn/mw1024/abc.jpg"),
    "",
    "本身已是 mw1024 时不再派生重复档",
  );
  assert.equal(
    deriveWeiboMediumUrl("https://scontent.cdninstagram.com/v/large/abc.jpg"),
    "",
  );

  const post = {
    id: "p-wb",
    media: [
      { type: "image", url: "https://tvax1.sinaimg.cn/mw2000/photo.jpg" },
      { type: "video", url: "https://video.weibo.com/show?fid=1034:1", thumbUrl: "https://tvax3.sinaimg.cn/large/poster.jpg" },
      { type: "image", url: "https://scontent.cdninstagram.com/v/ig.jpg" },
    ],
  };

  const rewritten = rewritePostMediaForProxy(post, { secret: SECRET });
  const fullUrl = new URL(rewritten.media[0].url, "http://localhost").searchParams.get("url");
  const mediumUrl = new URL(rewritten.media[0].mediumUrl, "http://localhost").searchParams.get("url");
  const thumbUrl = new URL(rewritten.media[0].thumbUrl, "http://localhost").searchParams.get("url");
  assert.equal(fullUrl, "https://tvax1.sinaimg.cn/mw2000/photo.jpg", "url 保留原图");
  assert.equal(mediumUrl, "https://tvax1.sinaimg.cn/mw1024/photo.jpg", "自动派生 mw1024 中大图供灯箱默认查看");
  assert.equal(thumbUrl, "https://tvax1.sinaimg.cn/orj480/photo.jpg", "自动派生轻量 orj480 缩略图");
  assert.equal(
    new URL(rewritten.media[1].thumbUrl, "http://localhost").searchParams.get("url"),
    "https://tvax3.sinaimg.cn/orj480/poster.jpg",
    "微博视频封面同步降级为 orj480",
  );
  assert.equal(rewritten.media[2].mediumUrl, undefined, "非微博图床不派生 mediumUrl");
  assert.equal(rewritten.media[2].thumbUrl, undefined, "非微博图床不强行改写缩略图");
});

test("图片代理支持单飞去重、热缓存、并发上限与客户端断连取消", async () => {
  let inFlight = 0;
  let peakInFlight = 0;
  let fetchCount = 0;
  const service = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: publicResolver,
    maxConcurrentFetches: 2,
    cacheMaxBytes: 1024,
    fetchImpl: async (url, init) => {
      fetchCount += 1;
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      try {
        await new Promise((resolve, reject) => {
          const t = setTimeout(resolve, 25);
          init.signal?.addEventListener("abort", () => {
            clearTimeout(t);
            reject(new DOMException("aborted", "AbortError"));
          }, { once: true });
        });
        return imageResponse([1, 2, 3, 4], "image/jpeg");
      } finally {
        inFlight -= 1;
      }
    },
  });

  // 同 URL 并发请求合并为 1 次上游抓取，随后命中内存热缓存。
  const sig = signMediaProxyUrl(WEIBO_IMAGE, SECRET);
  const [r1, r2] = await Promise.all([
    service.proxy({ url: WEIBO_IMAGE, sig, method: "GET" }),
    service.proxy({ url: WEIBO_IMAGE, sig, method: "GET" }),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(fetchCount, 1, "同 URL 并发请求应单飞去重");

  const r3 = await service.proxy({ url: WEIBO_IMAGE, sig, method: "GET" });
  assert.equal(r3.status, 200);
  assert.equal(fetchCount, 1, "热缓存命中时不得再次请求上游");

  // 多 URL 并发抓取受 maxConcurrentFetches=2 限制。
  const urls = [1, 2, 3, 4].map((n) => `https://tvax2.sinaimg.cn/orj480/img-${n}.jpg`);
  const batch = await Promise.all(
    urls.map((u) => service.proxy({ url: u, sig: signMediaProxyUrl(u, SECRET), method: "GET" })),
  );
  assert.ok(batch.every((item) => item.status === 200));
  assert.ok(peakInFlight <= 2, `并发上游请求峰值应 <= 2，实际为 ${peakInFlight}`);

  // 客户端断连立刻中止唯一等待者的上游请求。
  const abortUrl = "https://tvax2.sinaimg.cn/orj480/cancel-me.jpg";
  const clientController = new AbortController();
  const pending = service.proxy({
    url: abortUrl,
    sig: signMediaProxyUrl(abortUrl, SECRET),
    method: "GET",
    signal: clientController.signal,
  });
  clientController.abort();
  const cancelled = await pending;
  assert.equal(cancelled.status, 499);
});

test("图片代理上游超时返回 504 而不是误报超过大小上限", async () => {
  const service = createIdolFeedMediaProxyService({
    secret: SECRET,
    resolver: publicResolver,
    timeoutMs: 30,
    fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => {
        reject(new DOMException("aborted", "AbortError"));
      }, { once: true });
    }),
  });
  const result = await service.proxy({
    url: WEIBO_IMAGE,
    sig: signMediaProxyUrl(WEIBO_IMAGE, SECRET),
    method: "GET",
  });
  assert.equal(result.status, 504);
  const payload = JSON.parse(result.body.toString("utf8"));
  assert.match(payload.message, /超时/);
});

test("图片代理 L2 本地磁盘缓存跨实例持久化，支持大图落盘、ETag 304、LRU 淘汰、过期与损坏自愈", async () => {
  const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "etp-media-cache-"));
  let clock = 1_700_000_000_000;
  try {
    let fetchCount = 0;
    const bigBytes = Uint8Array.from({ length: 2048 }, (_, idx) => idx % 251);
    const serviceA = createIdolFeedMediaProxyService({
      secret: SECRET,
      resolver: publicResolver,
      // L1 单图上限设为 128 字节，验证超过 L1 上限的大图仍会稳定进入 L2 磁盘缓存。
      cacheMaxBytes: 512,
      cacheMaxEntryBytes: 128,
      diskCacheDir: tempDir,
      diskCacheMaxBytes: 8192,
      diskCacheTtlMs: 60_000,
      now: () => clock,
      fetchImpl: async () => {
        fetchCount += 1;
        return imageResponse(bigBytes, "image/webp");
      },
    });

    const sig = signMediaProxyUrl(WEIBO_IMAGE, SECRET);
    const first = await serviceA.proxy({ url: WEIBO_IMAGE, sig, method: "GET" });
    assert.equal(first.status, 200);
    assert.equal(first.headers["content-type"], "image/webp");
    assert.equal(first.body.length, 2048);
    assert.equal(fetchCount, 1);

    // 模拟进程重启：新建实例指向同一缓存目录，不访问上游即命中磁盘缓存与 304。
    let coldFetchCount = 0;
    const serviceB = createIdolFeedMediaProxyService({
      secret: SECRET,
      resolver: publicResolver,
      cacheMaxBytes: 0,
      diskCacheDir: tempDir,
      diskCacheMaxBytes: 8192,
      diskCacheTtlMs: 60_000,
      now: () => clock + 1000,
      fetchImpl: async () => {
        coldFetchCount += 1;
        return imageResponse([7, 7, 7], "image/jpeg");
      },
    });

    const fromDisk = await serviceB.proxy({ url: WEIBO_IMAGE, sig, method: "GET" });
    assert.equal(fromDisk.status, 200);
    assert.equal(fromDisk.headers["content-type"], "image/webp");
    assert.equal(fromDisk.headers.etag, first.headers.etag);
    assert.deepEqual([...fromDisk.body], [...bigBytes]);
    assert.equal(coldFetchCount, 0, "冷启动命中磁盘缓存时不得回源");

    const diskNotModified = await serviceB.proxy(
      { url: WEIBO_IMAGE, sig, method: "GET" },
      { ifNoneMatch: first.headers.etag },
    );
    assert.equal(diskNotModified.status, 304);
    assert.equal(diskNotModified.body, null);
    assert.equal(coldFetchCount, 0);

    // 磁盘缓存损坏时自动清理并回源重建，不向客户端抛错。
    const cacheFile = path.join(tempDir, `${hashCacheKey(WEIBO_IMAGE)}.cache`);
    await fsp.writeFile(cacheFile, Buffer.from("corrupted-bytes"));
    const recovered = await serviceB.proxy({ url: WEIBO_IMAGE, sig, method: "GET" });
    assert.equal(recovered.status, 200);
    assert.deepEqual([...recovered.body], [7, 7, 7]);
    assert.equal(coldFetchCount, 1, "损坏缓存文件应回源重建");

    // 超过 TTL 后自动失效并重新回源。
    clock += 120_000;
    const expired = await serviceB.proxy({ url: WEIBO_IMAGE, sig, method: "GET" });
    assert.equal(expired.status, 200);
    assert.equal(coldFetchCount, 2, "过期后应重新抓取");

    // 独立验证磁盘 LRU 按容量上限淘汰最旧文件。
    const lruDir = path.join(tempDir, "lru");
    const diskCache = createMediaDiskCache({
      dir: lruDir,
      maxBytes: 1200,
      maxEntryBytes: 600,
      ttlMs: 60_000,
      now: () => clock,
    });
    const chunkA = Buffer.alloc(400, 1);
    const chunkB = Buffer.alloc(400, 2);
    const chunkC = Buffer.alloc(400, 3);
    assert.equal(await diskCache.set("url-a", { mime: "image/jpeg", body: chunkA }), true);
    assert.equal(await diskCache.set("url-b", { mime: "image/jpeg", body: chunkB }), true);
    // 读取 url-a 提升为最近使用，写入 url-c 时应淘汰更旧的 url-b。
    assert.ok(await diskCache.get("url-a"));
    assert.equal(await diskCache.set("url-c", { mime: "image/jpeg", body: chunkC }), true);
    assert.ok(await diskCache.get("url-a"), "最近访问过的 url-a 应保留");
    assert.equal(await diskCache.get("url-b"), null, "最久未访问的 url-b 应被淘汰");
    assert.ok(await diskCache.get("url-c"), "新写入的 url-c 应保留");
    assert.equal(fs.existsSync(path.join(lruDir, `${hashCacheKey("url-b")}.cache`)), false);
  } finally {
    await fsp.rm(tempDir, { recursive: true, force: true });
  }
});
