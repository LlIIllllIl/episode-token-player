"use strict";

const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const test = require("node:test");
const { computePostId } = require("../src/server/services/idol-feed-store");
const {
  VIDEO_PROXY_PATH,
  attachVideoProxyToPost,
  buildVideoProxyUrl,
  createIdolFeedVideoProxyService,
  extractWeiboStatusBid,
  extractWeiboVideoFid,
  extractWeiboVideoStreamsFromFeed,
  isProxyableVideoStreamUrl,
  rankVideoStreamCandidates,
  sanitizeRangeHeader,
  signVideoProxy,
  verifyVideoProxySignature,
} = require("../src/server/services/idol-feed-video-proxy");

const SECRET = "test-video-secret";
const NOW = 1796296000000;
const POST_URL = "https://weibo.com/1625646585/Rt9jkhNoA";
const POST_ID = computePostId("sulong", "weibo", POST_URL);
const STREAM_720P = "https://f.video.weibocdn.com/o0/720p.mp4?label=mp4_720p&Expires=1796299745&ssig=good720";
const STREAM_HD = "https://f.video.weibocdn.com/o0/hd.mp4?label=mp4_hd&Expires=1796299745&ssig=goodhd";

function sampleRssXml({ stream720 = STREAM_720P, streamHd = STREAM_HD } = {}) {
  const esc = (value) => value.replace(/&/g, "&amp;amp;");
  return `<rss version="2.0"><channel><item>
    <title>明日档案 15</title>
    <link>${POST_URL}</link>
    <guid isPermaLink="false">${POST_URL}</guid>
    <description>明日档案 15&lt;video poster=&quot;https://tvax3.sinaimg.cn/orj480/cover.jpg&quot;&gt;&lt;source src=&quot;${esc(streamHd)}&quot;&gt;&lt;source src=&quot;${esc(stream720)}&quot;&gt;&lt;p&gt;视频无法显示，请前往&lt;a href=&quot;https://video.weibo.com/show?fid=1034%3A5369279072370807&quot;&gt;微博视频&lt;/a&gt;&lt;/p&gt;&lt;/video&gt;</description>
  </item></channel></rss>`;
}

function createMockResponse() {
  const res = new EventEmitter();
  res.statusCode = 0;
  res.headers = {};
  res.headersSent = false;
  res.writableEnded = false;
  res.writableFinished = false;
  res.destroyed = false;
  const chunks = [];
  res.writeHead = (status, headers = {}) => {
    res.statusCode = status;
    res.headersSent = true;
    for (const [k, v] of Object.entries(headers)) {
      res.headers[k.toLowerCase()] = String(v);
    }
    return res;
  };
  res.write = (chunk) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    return true;
  };
  res.end = (chunk) => {
    if (chunk !== undefined) {
      res.write(chunk);
    }
    res.writableEnded = true;
    res.writableFinished = true;
    res.emit("finish");
    res.emit("close");
    return res;
  };
  res.destroy = () => {
    res.destroyed = true;
    res.emit("close");
  };
  res.bodyBuffer = () => Buffer.concat(chunks);
  res.bodyJson = () => JSON.parse(Buffer.concat(chunks).toString("utf8"));
  return res;
}

function createFakeStore({
  post = {
    id: POST_ID,
    idolId: "sulong",
    platform: "weibo",
    externalPostId: POST_URL,
    originalUrl: POST_URL,
    sourceKind: "rss",
    sourceId: "src-wb",
    textContent: "明日档案 15",
    media: [{
      type: "video",
      url: "https://video.weibo.com/show?fid=1034%3A5369279072370807",
      thumbUrl: "https://tvax3.sinaimg.cn/orj480/cover.jpg",
    }],
  },
  source = {
    id: "src-wb",
    idolId: "sulong",
    platform: "weibo",
    feedUrl: "http://127.0.0.1:1200/weibo/user/1625646585",
    format: "rss",
    enabled: true,
  },
} = {}) {
  return {
    async getPost(id) {
      return post && post.id === id ? post : null;
    },
    async getSource(id) {
      return source && source.id === id ? source : null;
    },
    async listSources() {
      return source ? [source] : [];
    },
  };
}

test("视频代理签名校验、域名白名单与 Range 清洗行为严格正确", () => {
  assert.equal(isProxyableVideoStreamUrl(STREAM_720P), true);
  assert.equal(isProxyableVideoStreamUrl("https://g.us.sinaimg.cn/clip.mp4"), true);
  assert.equal(isProxyableVideoStreamUrl("https://evil.example/video.mp4"), false);
  assert.equal(isProxyableVideoStreamUrl("https://user:pass@f.video.weibocdn.com/a.mp4"), false);
  assert.equal(isProxyableVideoStreamUrl("http://127.0.0.1/video.mp4"), false);

  const sig = signVideoProxy(POST_ID, SECRET);
  assert.match(sig, /^[a-f0-9]{32}$/);
  assert.equal(verifyVideoProxySignature(POST_ID, sig, SECRET), true);
  assert.equal(verifyVideoProxySignature(POST_ID, sig, "other-secret"), false);
  assert.equal(verifyVideoProxySignature("bad-id", sig, SECRET), false);
  assert.equal(buildVideoProxyUrl(POST_ID, SECRET), `${VIDEO_PROXY_PATH}?postId=${POST_ID}&sig=${sig}`);

  assert.equal(sanitizeRangeHeader("bytes=0-65535"), "bytes=0-65535");
  assert.equal(sanitizeRangeHeader("bytes=0-"), "bytes=0-");
  assert.equal(sanitizeRangeHeader("bytes=-512"), "bytes=-512");
  assert.equal(sanitizeRangeHeader("bytes=-"), "");
  assert.equal(sanitizeRangeHeader("items=0-1"), "");

  assert.equal(extractWeiboStatusBid(POST_URL), "Rt9jkhNoA");
  assert.equal(extractWeiboStatusBid("https://m.weibo.cn/detail/Rt9jkhNoA"), "Rt9jkhNoA");
  assert.equal(extractWeiboVideoFid("https://video.weibo.com/show?fid=1034%3A5369279072370807"), "1034:5369279072370807");
  assert.deepEqual(
    rankVideoStreamCandidates([STREAM_HD, STREAM_720P, "https://evil.example/a.mp4"]),
    [STREAM_720P, STREAM_HD],
  );
});

test("attachVideoProxyToPost 只为微博 RSS 视频附加 streamUrl，不影响图片或其他平台", () => {
  const weiboPost = {
    id: POST_ID,
    platform: "weibo",
    sourceKind: "rss",
    sourceId: "src-wb",
    media: [{
      type: "video",
      url: "https://video.weibo.com/show?fid=1034:5369279072370807",
      thumbUrl: "/api/idol-feed/media-proxy?url=a&sig=b",
    }],
  };
  const rewritten = attachVideoProxyToPost(weiboPost, { secret: SECRET, enabled: true });
  assert.equal(rewritten.media[0].streamUrl, buildVideoProxyUrl(POST_ID, SECRET));
  assert.equal(rewritten.media[0].url, weiboPost.media[0].url, "原视频跳转链接必须保留");

  const ytPost = {
    ...weiboPost,
    platform: "youtube",
    media: [{
      type: "video",
      provider: "youtube",
      url: "https://www.youtube.com/watch?v=abc12345678",
      embedUrl: "https://www.youtube-nocookie.com/embed/abc12345678",
    }],
  };
  assert.equal(attachVideoProxyToPost(ytPost, { secret: SECRET }).media[0].streamUrl, undefined);

  const manualPost = { ...weiboPost, sourceKind: "manual", sourceId: null };
  assert.equal(attachVideoProxyToPost(manualPost, { secret: SECRET }).media[0].streamUrl, undefined);
});

test("extractWeiboVideoStreamsFromFeed 支持双层转义 RSS 与 JSON Feed 并优先 720p", () => {
  const rssEntries = extractWeiboVideoStreamsFromFeed(sampleRssXml(), "rss");
  assert.equal(rssEntries.length, 1);
  assert.equal(rssEntries[0].statusBid, "Rt9jkhNoA");
  assert.equal(rssEntries[0].videoFid, "1034:5369279072370807");
  assert.deepEqual(rssEntries[0].candidates, [STREAM_720P, STREAM_HD]);

  const jsonFeed = JSON.stringify({
    items: [{
      id: POST_URL,
      url: POST_URL,
      content_html: `<video><source src="${STREAM_HD}"><source src="${STREAM_720P}"></video>`,
    }],
  });
  const jsonEntries = extractWeiboVideoStreamsFromFeed(jsonFeed, "json");
  assert.equal(jsonEntries.length, 1);
  assert.deepEqual(jsonEntries[0].candidates, [STREAM_720P, STREAM_HD]);
});

test("视频代理按需解析 RSSHub、合并并发请求，并透传 206 Range 流与 HEAD 探测", async () => {
  let feedCalls = 0;
  const cdnRequests = [];
  const sampleMp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);

  const service = createIdolFeedVideoProxyService({
    store: createFakeStore(),
    secret: SECRET,
    config: { idolFeedAllowedPrivateHosts: ["127.0.0.1:1200"] },
    resolver: async () => [{ address: "110.242.68.66", family: 4 }],
    now: () => NOW,
    logger: { warn() {} },
    fetchImpl: async (url, options = {}) => {
      if (url.startsWith("http://127.0.0.1:1200/")) {
        feedCalls += 1;
        return new Response(sampleRssXml(), { status: 200, headers: { "content-type": "application/xml" } });
      }
      cdnRequests.push({ url, headers: options.headers || {} });
      if (options.headers?.range === "bytes=0-0") {
        return new Response(sampleMp4.subarray(0, 1), {
          status: 206,
          headers: {
            "content-type": "video/mp4",
            "content-length": "1",
            "content-range": `bytes 0-0/${sampleMp4.length}`,
          },
        });
      }
      return new Response(sampleMp4.subarray(0, 4), {
        status: 206,
        headers: {
          "content-type": "video/mp4",
          "content-length": "4",
          "content-range": `bytes 0-3/${sampleMp4.length}`,
        },
      });
    },
  });

  const sig = signVideoProxy(POST_ID, SECRET);
  const res1 = createMockResponse();
  const res2 = createMockResponse();
  await Promise.all([
    service.stream({ postId: POST_ID, sig, method: "GET", rangeHeader: "bytes=0-3", res: res1 }),
    service.stream({ postId: POST_ID, sig, method: "GET", rangeHeader: "bytes=0-3", res: res2 }),
  ]);

  assert.equal(feedCalls, 1, "并发播放探测必须合并为单次 RSSHub 刷新");
  assert.equal(res1.statusCode, 206);
  assert.equal(res1.headers["content-type"], "video/mp4");
  assert.equal(res1.headers["content-range"], "bytes 0-3/8");
  assert.equal(res1.headers["accept-ranges"], "bytes");
  assert.equal(res1.headers["x-accel-buffering"], "no");
  assert.deepEqual(res1.bodyBuffer(), sampleMp4.subarray(0, 4));
  assert.equal(cdnRequests[0].url, STREAM_720P);
  assert.equal(cdnRequests[0].headers.referer, "https://weibo.com/");
  assert.equal(cdnRequests[0].headers.range, "bytes=0-3");

  // 后续 HEAD 请求直接命中缓存，不重复请求 RSSHub，并返回完整文件长度与空响应体。
  const headRes = createMockResponse();
  await service.stream({ postId: POST_ID, sig, method: "HEAD", rangeHeader: "", res: headRes });
  assert.equal(feedCalls, 1);
  assert.equal(headRes.statusCode, 200);
  assert.equal(headRes.headers["content-length"], String(sampleMp4.length));
  assert.equal(headRes.bodyBuffer().length, 0);
});

test("缓存视频直链返回 403 时自动刷新一次订阅源并重试成功", async () => {
  let feedVersion = 0;
  const fresh720 = "https://f.video.weibocdn.com/o0/fresh720.mp4?label=mp4_720p&Expires=1796303000&ssig=fresh";
  const freshHd = "https://f.video.weibocdn.com/o0/freshhd.mp4?label=mp4_hd&Expires=1796303000&ssig=fresh2";
  const payload = Buffer.from("mp4-ok");

  const service = createIdolFeedVideoProxyService({
    store: createFakeStore(),
    secret: SECRET,
    config: { idolFeedAllowedPrivateHosts: ["127.0.0.1:1200"] },
    resolver: async () => [{ address: "110.242.68.66", family: 4 }],
    now: () => NOW,
    logger: { warn() {} },
    fetchImpl: async (url) => {
      if (url.startsWith("http://127.0.0.1:1200/")) {
        feedVersion += 1;
        return new Response(
          feedVersion === 1
            ? sampleRssXml()
            : sampleRssXml({ stream720: fresh720, streamHd: freshHd }),
          { status: 200 },
        );
      }
      if (url === fresh720) {
        return new Response(payload, {
          status: 200,
          headers: { "content-type": "video/mp4", "content-length": String(payload.length) },
        });
      }
      if (feedVersion === 1 && url === STREAM_720P) {
        return new Response(payload, {
          status: 200,
          headers: { "content-type": "video/mp4", "content-length": String(payload.length) },
        });
      }
      return new Response("expired", { status: 403, headers: { "content-type": "text/html" } });
    },
  });

  const sig = signVideoProxy(POST_ID, SECRET);
  // 第一次先写入缓存。
  const warmRes = createMockResponse();
  await service.stream({ postId: POST_ID, sig, method: "GET", res: warmRes });
  assert.equal(warmRes.statusCode, 200);
  assert.equal(feedVersion, 1);

  // 让旧链接模拟提前 403：先令 feedVersion 切到“旧链接失效”，再验证缓存命中失败后会强制刷新一次。
  // 这里换一个新服务，先预热缓存再让旧链接在第二次请求返回 403。
  let cdnCalls = 0;
  let sourceRefreshes = 0;
  const retryService = createIdolFeedVideoProxyService({
    store: createFakeStore(),
    secret: SECRET,
    config: { idolFeedAllowedPrivateHosts: ["127.0.0.1:1200"] },
    resolver: async () => [{ address: "110.242.68.66", family: 4 }],
    now: () => NOW,
    logger: { warn() {} },
    fetchImpl: async (url) => {
      if (url.startsWith("http://127.0.0.1:1200/")) {
        sourceRefreshes += 1;
        return new Response(
          sourceRefreshes === 1
            ? sampleRssXml()
            : sampleRssXml({ stream720: fresh720, streamHd: freshHd }),
          { status: 200 },
        );
      }
      cdnCalls += 1;
      if (cdnCalls === 1 && url === STREAM_720P) {
        return new Response(payload, { status: 200, headers: { "content-type": "video/mp4" } });
      }
      if (url === fresh720) {
        return new Response(payload, { status: 200, headers: { "content-type": "video/mp4" } });
      }
      return new Response("forbidden", { status: 403, headers: { "content-type": "text/html" } });
    },
  });

  const first = createMockResponse();
  await retryService.stream({ postId: POST_ID, sig, method: "GET", res: first });
  assert.equal(first.statusCode, 200);
  assert.equal(sourceRefreshes, 1);

  const second = createMockResponse();
  await retryService.stream({ postId: POST_ID, sig, method: "GET", res: second });
  assert.equal(sourceRefreshes, 2, "旧缓存 403 后必须自动重拉一次订阅源");
  assert.equal(second.statusCode, 200);
  assert.deepEqual(second.bodyBuffer(), payload);
});

test("视频代理拒绝无效签名、私网重定向、非视频 MIME 与超出并发上限", async () => {
  const service = createIdolFeedVideoProxyService({
    store: createFakeStore(),
    secret: SECRET,
    config: { idolFeedAllowedPrivateHosts: ["127.0.0.1:1200"] },
    resolver: async (host) => (
      host.includes("weibocdn.com")
        ? [{ address: "110.242.68.66", family: 4 }]
        : [{ address: "127.0.0.1", family: 4 }]
    ),
    now: () => NOW,
    logger: { warn() {} },
    fetchImpl: async (url) => {
      if (url.startsWith("http://127.0.0.1:1200/")) {
        return new Response(sampleRssXml(), { status: 200 });
      }
      return new Response("<html>not a video</html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    },
  });

  const badId = createMockResponse();
  await service.stream({ postId: "not-hex", sig: "a".repeat(32), res: badId });
  assert.equal(badId.statusCode, 400);

  const badSig = createMockResponse();
  await service.stream({ postId: POST_ID, sig: "0".repeat(32), res: badSig });
  assert.equal(badSig.statusCode, 403);

  const htmlRes = createMockResponse();
  await service.stream({ postId: POST_ID, sig: signVideoProxy(POST_ID, SECRET), res: htmlRes });
  assert.equal(htmlRes.statusCode, 502, "text/html 响应不得当作视频透传");

  // 并发限制校验。
  let releaseStream;
  const blockedPromise = new Promise((resolve) => {
    releaseStream = resolve;
  });
  const limitedService = createIdolFeedVideoProxyService({
    store: createFakeStore(),
    secret: SECRET,
    config: { idolFeedAllowedPrivateHosts: ["127.0.0.1:1200"] },
    maxConcurrentStreams: 1,
    resolver: async () => [{ address: "110.242.68.66", family: 4 }],
    now: () => NOW,
    logger: { warn() {} },
    fetchImpl: async (url) => {
      if (url.startsWith("http://127.0.0.1:1200/")) {
        return new Response(sampleRssXml(), { status: 200 });
      }
      await blockedPromise;
      return new Response(Buffer.from("ok"), { status: 200, headers: { "content-type": "video/mp4" } });
    },
  });

  const sig = signVideoProxy(POST_ID, SECRET);
  const firstRes = createMockResponse();
  const pendingFirst = limitedService.stream({ postId: POST_ID, sig, res: firstRes });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const secondRes = createMockResponse();
  await limitedService.stream({ postId: POST_ID, sig, res: secondRes });
  assert.equal(secondRes.statusCode, 503);
  assert.equal(secondRes.headers["retry-after"], "3");

  releaseStream();
  await pendingFirst;
  assert.equal(firstRes.statusCode, 200);
});
