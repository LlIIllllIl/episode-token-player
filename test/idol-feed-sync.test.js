"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIdolFeedSyncService,
  isBlockedAddress,
  parseFeedDocument,
  readBodyWithLimit,
  resolveAndValidateFeedUrl,
  rewriteMediaProxy,
  validateFeedUrl,
} = require("../src/server/services/idol-feed-sync");

const NOW = 1787443200000;

test("SSRF 校验拦截内网、保留地址与非法协议", async () => {
  for (const url of [
    "file:///etc/passwd",
    "ftp://example.com/feed.xml",
    "http://user:pass@example.com/feed.xml",
    "http://localhost/feed.xml",
    "http://LOCALHOST./feed.xml",
    "http://127.0.0.1/feed.xml",
    "http://10.1.2.3/feed.xml",
    "http://172.16.0.9/feed.xml",
    "http://192.168.1.8/feed.xml",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]/feed.xml",
    "http://[fe80::1]/feed.xml",
    "http://[fd00::1]/feed.xml",
    "http://router.local/feed.xml",
    "http://service.internal/feed.xml",
  ]) {
    assert.throws(() => validateFeedUrl(url), /不允许|只支持|格式|账号密码|内网|保留/, url);
  }

  assert.equal(isBlockedAddress("8.8.8.8"), false);
  assert.equal(isBlockedAddress("2001:4860:4860::8888"), false);
  assert.equal(isBlockedAddress("::ffff:127.0.0.1"), true);
  assert.equal(isBlockedAddress("127.1.2.3"), true);

  await assert.rejects(
    () => resolveAndValidateFeedUrl("https://feeds.example/rss.xml", {
      resolver: async () => [{ address: "127.0.0.1", family: 4 }],
    }),
    /内网地址/,
  );
  await assert.rejects(
    () => resolveAndValidateFeedUrl("https://feeds.example/rss.xml", {
      resolver: async () => { throw new Error("ENOTFOUND"); },
    }),
    /解析失败/,
  );
  const url = await resolveAndValidateFeedUrl("https://feeds.example/rss.xml", {
    resolver: async () => [{ address: "8.8.4.4", family: 4 }],
  });
  assert.equal(url.toString(), "https://feeds.example/rss.xml");
});

test("RSS 2.0 解析会剥离 HTML/脚本并提取媒体、话题与发布时间", () => {
  const rss = `<?xml version="1.0"?>
  <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
    <channel>
      <title>官方动态</title>
      <item>
        <title><![CDATA[罗曼城彩排]]></title>
        <description><![CDATA[<p>今晚见 &amp; 一起唱</p><script>alert(1)</script>]]></description>
        <link>https://weibo.com/post/1</link>
        <guid>wb-1</guid>
        <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
        <category>十万伏特</category>
        <media:content url="https://img.example/a.jpg" />
        <enclosure url="https://cdn.example/b.mp4" type="video/mp4" />
      </item>
    </channel>
  </rss>`;

  const [item] = parseFeedDocument(rss, "rss", { now: () => NOW });
  assert.equal(item.externalPostId, "wb-1");
  assert.equal(item.textContent, "今晚见 & 一起唱");
  assert.equal(item.originalUrl, "https://weibo.com/post/1");
  assert.equal(item.publishedAt, Date.parse("Tue, 01 Dec 2026 10:00:00 GMT"));
  assert.deepEqual(item.hashtags, ["十万伏特"]);
  assert.deepEqual(item.media.map((media) => media.type), ["image", "video"]);
  assert.equal(item.media[1].provider, "direct");
  assert.ok(!item.textContent.includes("alert"));
});

test("Atom 与 JSON Feed 解析可提取正文、链接和媒体", () => {
  const atom = `<?xml version="1.0"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <id>atom-1</id>
      <title>圣所星海</title>
      <summary type="html">&lt;p&gt;今晚的灯海很美&lt;/p&gt;</summary>
      <link rel="alternate" href="https://x.com/JJ_Lin/status/1" />
      <published>2026-12-01T12:00:00Z</published>
    </entry>
  </feed>`;
  const [atomItem] = parseFeedDocument(atom, "atom", { now: () => NOW });
  assert.equal(atomItem.textContent, "今晚的灯海很美");
  assert.equal(atomItem.originalUrl, "https://x.com/JJ_Lin/status/1");

  const json = JSON.stringify({
    version: "https://jsonfeed.org/version/1.1",
    author: { name: "Official" },
    items: [{
      id: "json-1",
      url: "https://example.com/post/1",
      content_text: "Pure text",
      date_published: "2026-12-01T12:00:00Z",
      image: "https://img.example/cover.png",
      tags: ["JJ20"],
    }],
  });
  const [jsonItem] = parseFeedDocument(json, "json", { now: () => NOW });
  assert.equal(jsonItem.textContent, "Pure text");
  assert.equal(jsonItem.authorName, "Official");
  assert.deepEqual(jsonItem.hashtags, ["JJ20"]);
  assert.equal(jsonItem.media[0].url, "https://img.example/cover.png");
  assert.throws(() => parseFeedDocument("{broken", "json"), /JSON Feed/);
});

test("YouTube 官方 Atom Feed 解析视频、封面与简介，忽略废弃 Flash 地址", () => {
  const atom = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom"
        xmlns:yt="http://www.youtube.com/xml/schemas/2015"
        xmlns:media="http://search.yahoo.com/mrss/">
    <title>JJ Lin - Topic</title>
    <entry>
      <id>yt:video:abc12345678</id>
      <yt:videoId>abc12345678</yt:videoId>
      <title>Official MV</title>
      <link rel="alternate" href="https://www.youtube.com/watch?v=abc12345678" />
      <author>
        <name>JJ Lin</name>
        <uri>https://www.youtube.com/channel/UC-test</uri>
      </author>
      <published>2026-12-01T12:00:00+00:00</published>
      <media:group>
        <media:title>Official MV</media:title>
        <media:content url="https://www.youtube.com/v/abc12345678?version=3&amp;f=swf" type="application/x-shockwave-flash" />
        <media:thumbnail url="https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg" width="1280" height="720" />
        <media:description>First line
Second line</media:description>
      </media:group>
    </entry>
  </feed>`;

  const [item] = parseFeedDocument(atom, "rss", { now: () => NOW });
  assert.equal(item.externalPostId, "yt:video:abc12345678");
  assert.equal(item.authorName, "JJ Lin");
  assert.match(item.textContent, /^Official MV\n/);
  assert.match(item.textContent, /First line/);
  assert.equal(item.media.length, 1);
  const [video] = item.media;
  assert.deepEqual(
    { type: video.type, provider: video.provider, videoId: video.videoId },
    { type: "video", provider: "youtube", videoId: "abc12345678" },
  );
  assert.equal(video.url, "https://www.youtube.com/watch?v=abc12345678");
  assert.equal(video.embedUrl, "https://www.youtube-nocookie.com/embed/abc12345678?rel=0&playsinline=1");
  assert.equal(video.thumbUrl, "https://i.ytimg.com/vi/abc12345678/maxresdefault.jpg");
  assert.equal(item.media.some((media) => media.url.includes("shockwave") || media.url.includes("/v/")), false);
});

test("Bilibili RSS 解析 BV 号、播放器嵌入地址与简介封面", () => {
  const rss = `<rss><channel><item>
    <title>B站投稿</title>
    <link>https://www.bilibili.com/video/BV1xx411c7mD</link>
    <guid>bv-1</guid>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
    <description><![CDATA[<p>舞台直拍</p><img src="https://i0.hdslb.com/bfs/cover.jpg" />]]></description>
  </item></channel></rss>`;

  const [item] = parseFeedDocument(rss, "rss", { now: () => NOW });
  assert.equal(item.media.length, 1);
  const [video] = item.media;
  assert.equal(video.type, "video");
  assert.equal(video.provider, "bilibili");
  assert.equal(video.videoId, "BV1xx411c7mD");
  assert.equal(video.url, "https://www.bilibili.com/video/BV1xx411c7mD");
  assert.equal(
    video.embedUrl,
    "https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&page=1&high_quality=1&danmaku=0",
  );
  assert.equal(video.thumbUrl, "https://i0.hdslb.com/bfs/cover.jpg");
});

test("RSSHub YouTube RSS 2.0 也会解析为视频媒体", () => {
  const rss = `<rss version="2.0">
    <channel>
      <item>
        <title>RSSHub 视频</title>
        <link>https://www.youtube.com/watch?v=abc12345678</link>
        <guid isPermaLink="false">yt:video:abc12345678</guid>
        <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
        <description><![CDATA[
          <p>RSS 简介</p>
          <img src="https://i.ytimg.com/vi/abc12345678/hqdefault.jpg" />
        ]]></description>
      </item>
    </channel>
  </rss>`;

  const [item] = parseFeedDocument(rss, "rss", { now: () => NOW });
  assert.equal(item.textContent, "RSS 简介");
  assert.equal(item.originalUrl, "https://www.youtube.com/watch?v=abc12345678");
  assert.equal(item.media.length, 1);
  const [video] = item.media;
  assert.deepEqual(
    { type: video.type, provider: video.provider, videoId: video.videoId },
    { type: "video", provider: "youtube", videoId: "abc12345678" },
  );
  assert.equal(video.embedUrl, "https://www.youtube-nocookie.com/embed/abc12345678?rel=0&playsinline=1");
  assert.equal(video.thumbUrl, "https://i.ytimg.com/vi/abc12345678/hqdefault.jpg");
});

test("订阅格式按响应体自动探测，仅特征不明时回退配置", () => {
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><entry><id>a-1</id><title>Atom 正文</title></entry></feed>`;
  assert.equal(parseFeedDocument(atom, "rss", { now: () => NOW })[0].textContent, "Atom 正文");

  const rss = `<rss><channel><item><title>RSS 正文</title><guid>r-1</guid></item></channel></rss>`;
  assert.equal(parseFeedDocument(rss, "atom", { now: () => NOW })[0].textContent, "RSS 正文");

  const json = JSON.stringify({ items: [{ id: "j-1", content_text: "JSON 正文" }] });
  assert.equal(parseFeedDocument(json, "rss", { now: () => NOW })[0].textContent, "JSON 正文");
});

test("同步服务跟随受控重定向，并在每一跳重新校验内网地址", async () => {
  const rss = `<rss><channel><item><title>重定向成功</title><guid>r-1</guid></item></channel></rss>`;
  const fetched = [];
  const service = createIdolFeedSyncService({
    store: {
      async ingest(items) { return { inserted: items.length, updated: 0, skipped: 0 }; },
      async updateSourceStatus() { return true; },
    },
    config: { idolFeedSyncTimeoutMs: 5000 },
    resolver: async (hostname) => {
      assert.equal(hostname, "feeds.example");
      return [{ address: "8.8.8.8", family: 4 }];
    },
    fetchImpl: async (url) => {
      fetched.push(url);
      if (fetched.length === 1) {
        return new Response("", { status: 302, headers: { location: "/feed-step-2" } });
      }
      if (fetched.length === 2) {
        return new Response("", { status: 301, headers: { location: "https://feeds.example/final.xml" } });
      }
      return new Response(rss, { status: 200 });
    },
    now: () => NOW,
    logger: { warn() {} },
  });

  const result = await service.syncSource({
    id: "source-redirect",
    idolId: "sulong",
    platform: "youtube",
    format: "rss",
    feedUrl: "https://feeds.example/start.xml",
  });
  assert.equal(result.status, "ok");
  assert.deepEqual(fetched, [
    "https://feeds.example/start.xml",
    "https://feeds.example/feed-step-2",
    "https://feeds.example/final.xml",
  ]);

  const blockedFetches = [];
  const blockedService = createIdolFeedSyncService({
    store: {
      async ingest() { throw new Error("不应入库"); },
      async updateSourceStatus() { return true; },
    },
    config: { idolFeedSyncTimeoutMs: 5000 },
    resolver: async (hostname) => (
      hostname === "internal.example"
        ? [{ address: "127.0.0.1", family: 4 }]
        : [{ address: "8.8.8.8", family: 4 }]
    ),
    fetchImpl: async (url) => {
      blockedFetches.push(url);
      return new Response("", { status: 302, headers: { location: "https://internal.example/feed.xml" } });
    },
    now: () => NOW,
    logger: { warn() {} },
  });
  const blocked = await blockedService.syncSource({
    id: "source-blocked",
    idolId: "sulong",
    platform: "weibo",
    format: "rss",
    feedUrl: "https://feeds.example/start.xml",
  });
  assert.equal(blocked.status, "error");
  assert.match(blocked.error, /内网地址/);
  assert.deepEqual(blockedFetches, ["https://feeds.example/start.xml"]);
});

test("视频媒体代理只重写封面，不改写播放页与 embedUrl", () => {
  const base = "https://img-proxy.example.com/?url=";
  const originalUrl = "https://www.bilibili.com/video/BV1xx411c7mD";
  const embedUrl = "https://player.bilibili.com/player.html?bvid=BV1xx411c7mD&page=1";
  const thumbUrl = "https://i0.hdslb.com/bfs/cover.jpg";
  const [video] = rewriteMediaProxy(
    [{ type: "video", provider: "bilibili", videoId: "BV1xx411c7mD", url: originalUrl, embedUrl, thumbUrl }],
    base,
  );
  assert.equal(video.url, originalUrl);
  assert.equal(video.embedUrl, embedUrl);
  assert.equal(video.thumbUrl, `${base}${encodeURIComponent(thumbUrl)}`);
});

test("响应体 2MB 上限会中断超大订阅源", async () => {
  const oversized = {
    headers: { get: () => "0" },
    body: null,
    async text() {
      return "x".repeat(64);
    },
  };
  await assert.rejects(() => readBodyWithLimit(oversized, 32), /2MB/);

  const declared = {
    headers: { get: () => String(3 * 1024 * 1024) },
    body: null,
    async text() {
      return "";
    },
  };
  await assert.rejects(() => readBodyWithLimit(declared), /2MB/);
});

test("同步服务写入清洗后的动态、回写状态并重写图片代理", async () => {
  const ingested = [];
  const statuses = [];
  const store = {
    async ingest(items, options) {
      ingested.push({ items, options });
      return { inserted: items.length, updated: 0, skipped: 0 };
    },
    async updateSourceStatus(id, status) {
      statuses.push({ id, status });
      return true;
    },
  };
  const rss = `<rss><channel><item>
    <title>测试</title>
    <description><![CDATA[<p>你好</p>]]></description>
    <link>https://weibo.com/post/1</link>
    <guid>wb-1</guid>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
    <media:content url="https://img.example/a.jpg" />
  </item></channel></rss>`;
  const service = createIdolFeedSyncService({
    store,
    config: {
      idolFeedSyncTimeoutMs: 5000,
      idolFeedMediaProxyBase: "https://img-proxy.example.com/?url=",
    },
    resolver: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async () => new Response(rss, { status: 200 }),
    now: () => NOW,
    logger: { warn() {} },
  });

  const result = await service.syncSource({
    id: "source-1",
    idolId: "sulong",
    platform: "weibo",
    format: "rss",
    feedUrl: "https://feeds.example/rss.xml",
  });

  assert.deepEqual(result, {
    sourceId: "source-1",
    status: "ok",
    fetched: 1,
    upserted: 1,
    skipped: 0,
  });
  assert.equal(ingested[0].items[0].idolId, "sulong");
  assert.equal(ingested[0].items[0].platform, "weibo");
  assert.match(ingested[0].items[0].media[0].url, /img-proxy\.example\.com/);
  assert.equal(ingested[0].options.sourceKind, "rss");
  assert.equal(statuses[0].status.lastStatus, "ok");
});

test("同步写入全部被跳过时返回错误状态并记录首条原因", async () => {
  const statuses = [];
  const rss = `<rss><channel><item>
    <title>无法入库的动态</title>
    <guid>bad-1</guid>
  </item></channel></rss>`;
  const service = createIdolFeedSyncService({
    store: {
      async ingest() {
        return { inserted: 0, updated: 0, skipped: 1, firstError: "动态平台不合法" };
      },
      async updateSourceStatus(id, status) {
        statuses.push({ id, status });
        return true;
      },
    },
    config: { idolFeedSyncTimeoutMs: 5000 },
    resolver: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async () => new Response(rss, { status: 200 }),
    now: () => NOW,
    logger: { warn() {} },
  });

  const result = await service.syncSource({
    id: "source-all-skipped",
    idolId: "sulong",
    platform: "youtube",
    format: "rss",
    feedUrl: "https://feeds.example/rss.xml",
  });

  assert.equal(result.status, "error");
  assert.match(result.error, /动态平台不合法/);
  assert.equal(statuses.length, 1);
  assert.equal(statuses[0].status.lastStatus, "error");
  assert.match(statuses[0].status.lastError, /动态平台不合法/);
});

test("同步失败会记录错误状态而不是抛出", async () => {
  const statuses = [];
  const service = createIdolFeedSyncService({
    store: {
      async ingest() {
        throw new Error("should not ingest");
      },
      async updateSourceStatus(id, status) {
        statuses.push({ id, status });
        return true;
      },
    },
    config: { idolFeedSyncTimeoutMs: 5000 },
    resolver: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async () => new Response("nope", { status: 500 }),
    now: () => NOW,
    logger: { warn() {} },
  });

  const result = await service.syncSource({
    id: "source-2",
    idolId: "pangbao",
    platform: "x",
    format: "rss",
    feedUrl: "https://feeds.example/rss.xml",
  });
  assert.equal(result.status, "error");
  assert.match(result.error, /HTTP 500/);
  assert.equal(statuses[0].status.lastStatus, "error");
  assert.match(statuses[0].status.lastError, /HTTP 500/);
});

test("媒体代理支持 ?url= 基址、thumbUrl 与重复代理保护", () => {
  const original = "https://img.example/a.jpg?x=1";
  const encoded = encodeURIComponent(original);
  const withQuery = rewriteMediaProxy(
    [{ type: "image", url: original, thumbUrl: original }],
    "https://img-proxy.example.com/?url=",
  );
  assert.equal(withQuery[0].url, `https://img-proxy.example.com/?url=${encoded}`);
  assert.equal(withQuery[0].thumbUrl, `https://img-proxy.example.com/?url=${encoded}`);
  assert.ok(!withQuery[0].url.includes("url=url="));

  const alreadyProxied = rewriteMediaProxy(
    [{ type: "image", url: withQuery[0].url }],
    "https://img-proxy.example.com/?url=",
  );
  assert.equal(alreadyProxied[0].url, withQuery[0].url, "已代理地址不得重复包裹");

  const plainBase = rewriteMediaProxy(
    [{ type: "image", url: original }],
    "https://img-proxy.example.com",
  );
  assert.equal(plainBase[0].url, `https://img-proxy.example.com?url=${encoded}`);

  const queryBase = rewriteMediaProxy(
    [{ type: "image", url: original }],
    "https://img-proxy.example.com/fetch?token=abc",
  );
  assert.equal(queryBase[0].url, `https://img-proxy.example.com/fetch?token=abc&url=${encoded}`);

  const unsafe = rewriteMediaProxy(
    [{ type: "image", url: "javascript:alert(1)" }, { type: "image", url: "https://user:pass@img.example/a.jpg" }],
    "https://img-proxy.example.com/?url=",
  );
  assert.equal(unsafe[0].url, "javascript:alert(1)");
  assert.equal(unsafe[1].url, "https://user:pass@img.example/a.jpg");
});

test("解析器省略 now 参数时使用函数默认值而不是数字", () => {
  const rss = `<?xml version="1.0"?><rss><channel><item>
    <title>缺省时间</title>
    <guid>no-date-1</guid>
  </item></channel></rss>`;
  const before = Date.now();
  const [item] = parseFeedDocument(rss, "rss");
  assert.ok(item.publishedAt >= before && item.publishedAt <= Date.now() + 1000);

  const atom = `<?xml version="1.0"?><feed><entry><id>no-date-2</id><title>缺省时间</title></entry></feed>`;
  const [atomItem] = parseFeedDocument(atom, "atom");
  assert.ok(atomItem.publishedAt >= before);

  const json = JSON.stringify({ items: [{ id: "no-date-3", content_text: "缺省时间" }] });
  const [jsonItem] = parseFeedDocument(json, "json");
  assert.ok(jsonItem.publishedAt >= before);
});

test("超过 50 条的 RSS 同步会截断入库而不是整源失败", async () => {
  const itemXml = (index) => `<item>
    <title>动态 ${index}</title>
    <guid>bulk-${index}</guid>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
  </item>`;
  const rss = `<rss><channel>${Array.from({ length: 60 }, (_, index) => itemXml(index)).join("")}</channel></rss>`;
  let ingested = null;
  const service = createIdolFeedSyncService({
    store: {
      async ingest(items) {
        if (items.length > 50) {
          throw new Error("单次最多写入 50 条动态");
        }
        ingested = items;
        return { inserted: items.length, updated: 0, skipped: 0 };
      },
      async updateSourceStatus() {
        return true;
      },
    },
    config: { idolFeedSyncTimeoutMs: 5000 },
    resolver: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async () => new Response(rss, { status: 200 }),
    now: () => NOW,
    logger: { warn() {} },
  });

  const result = await service.syncSource({
    id: "source-bulk",
    idolId: "sulong",
    platform: "weibo",
    format: "rss",
    feedUrl: "https://feeds.example/rss.xml",
  });

  assert.equal(result.status, "ok");
  assert.equal(result.fetched, 60);
  assert.equal(result.upserted, 50);
  assert.equal(ingested.length, 50);
  assert.equal(ingested[0].externalPostId, "bulk-0");
  assert.equal(ingested[49].externalPostId, "bulk-49");
});
