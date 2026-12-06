"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIdolFeedSyncService,
  isAllowedPrivateFeedUrl,
  isAlwaysBlockedAddress,
  isBlockedAddress,
  isPrivateAddress,
  parseAllowedPrivateHosts,
  parseFeedDocument,
  readBodyWithLimit,
  resolveAndValidateFeedUrl,
  rewriteMediaProxy,
  stripHtml,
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

test("内网 RSS 白名单按主机、端口与协议精准放行，并保留元数据硬拦截", async () => {
  const allowed = ["127.0.0.1:1200", "localhost:1200", "rsshub.internal:1200"];

  assert.equal(
    validateFeedUrl("http://127.0.0.1:1200/feed.xml", { allowedPrivateHosts: allowed }).toString(),
    "http://127.0.0.1:1200/feed.xml",
  );
  assert.equal(
    validateFeedUrl("http://LOCALHOST.:1200/feed.xml", { allowedPrivateHosts: allowed }).toString(),
    "http://localhost.:1200/feed.xml",
  );
  assert.equal(
    validateFeedUrl("https://rsshub.internal:1200/feed.xml", { allowedPrivateHosts: allowed }).toString(),
    "https://rsshub.internal:1200/feed.xml",
  );
  assert.equal(
    isAllowedPrivateFeedUrl("http://127.0.0.1:1200/feed.xml", allowed),
    true,
  );

  // 同 IP 不同端口、未列入白名单的私网 IP 仍然拒绝。
  assert.throws(
    () => validateFeedUrl("http://127.0.0.1:3306/feed.xml", { allowedPrivateHosts: allowed }),
    /内网|白名单/,
  );
  assert.throws(
    () => validateFeedUrl("http://10.0.4.12:1200/feed.xml", { allowedPrivateHosts: allowed }),
    /内网|白名单/,
  );

  // 不带端口时放行该主机任意 http/https 端口；带协议时约束协议。
  assert.doesNotThrow(() => validateFeedUrl("http://127.0.0.1:3306/feed.xml", {
    allowedPrivateHosts: ["127.0.0.1"],
  }));
  assert.doesNotThrow(() => validateFeedUrl("https://127.0.0.1:8443/feed.xml", {
    allowedPrivateHosts: ["127.0.0.1"],
  }));
  assert.throws(() => validateFeedUrl("https://127.0.0.1:1200/feed.xml", {
    allowedPrivateHosts: ["http://127.0.0.1:1200"],
  }), /内网|白名单/);
  assert.doesNotThrow(() => validateFeedUrl("http://127.0.0.1:1200/feed.xml", {
    allowedPrivateHosts: ["http://127.0.0.1:1200"],
  }));

  // 云元数据 / 链路本地地址即使写入白名单也必须拦截。
  for (const metadata of [
    "http://169.254.0.23/feed.xml",
    "http://169.254.169.254/latest/meta-data",
    "http://[fe80::1]/feed.xml",
    "http://[ff02::1]/feed.xml",
    "http://[0:0:0:0:0:ffff:169.254.0.23]/feed.xml",
  ]) {
    assert.throws(
      () => validateFeedUrl(metadata, {
        allowedPrivateHosts: [
          "169.254.0.23",
          "169.254.169.254",
          "[fe80::1]",
          "[ff02::1]",
          "[0:0:0:0:0:ffff:169.254.0.23]",
        ],
      }),
      /元数据|链路本地|保留|内网|组播/,
      metadata,
    );
  }

  assert.equal(isAlwaysBlockedAddress("169.254.0.23"), true);
  assert.equal(isAlwaysBlockedAddress("169.254.169.254"), true);
  assert.equal(isAlwaysBlockedAddress("fe80::1"), true);
  assert.equal(isAlwaysBlockedAddress("8.8.8.8"), false);
  assert.equal(isPrivateAddress("127.0.0.1"), true);
  assert.equal(isPrivateAddress("172.17.0.1"), true);
  assert.equal(isPrivateAddress("8.8.8.8"), false);

  assert.deepEqual(
    parseAllowedPrivateHosts(["127.0.0.1:1200", "http://rss.local:8443", "[::1]:1200"]),
    [
      { host: "127.0.0.1", port: 1200, protocol: null },
      { host: "rss.local", port: 8443, protocol: "http:" },
      { host: "::1", port: 1200, protocol: null },
    ],
  );
  assert.throws(() => parseAllowedPrivateHosts(["*"]), /通配符/);
  assert.throws(() => parseAllowedPrivateHosts(["127.0.0.1:1200/feed"]), /路径|凭据|片段/);

  // 白名单域名解析到普通私网/回环 IP 放行；解析到元数据地址仍拒绝。
  const resolved = await resolveAndValidateFeedUrl("http://rsshub.internal:1200/feed.xml", {
    allowedPrivateHosts: allowed,
    resolver: async () => [{ address: "172.17.0.1", family: 4 }],
  });
  assert.equal(resolved.toString(), "http://rsshub.internal:1200/feed.xml");

  await assert.rejects(
    () => resolveAndValidateFeedUrl("http://rsshub.internal:1200/feed.xml", {
      allowedPrivateHosts: allowed,
      resolver: async () => [{ address: "169.254.0.23", family: 4 }],
    }),
    /元数据|链路本地|保留|内网/,
  );
  await assert.rejects(
    () => resolveAndValidateFeedUrl("http://unlisted.internal:1200/feed.xml", {
      allowedPrivateHosts: allowed,
      resolver: async () => [{ address: "172.17.0.1", family: 4 }],
    }),
    /内网/,
  );
});

test("白名单解析严格校验端口并规范化非标准 IPv4/IPv6 写法", () => {
  for (const invalid of [
    "127.0.0.1:abc",
    "127.0.0.1:",
    "[::1]:abc",
    "[::1]:",
    "foo:bar",
    "[not-ipv6]",
  ]) {
    assert.throws(
      () => parseAllowedPrivateHosts([invalid]),
      /IDOL_FEED_ALLOWED_PRIVATE_HOSTS/,
      invalid,
    );
  }

  assert.deepEqual(
    parseAllowedPrivateHosts(["0:0:0:0:0:0:0:0"]),
    [{ host: "::", port: null, protocol: null }],
  );
  assert.deepEqual(
    parseAllowedPrivateHosts(["0:0:0:0:0:ffff:169.254.0.23"]),
    [{ host: "::ffff:a9fe:17", port: null, protocol: null }],
  );
  assert.deepEqual(
    parseAllowedPrivateHosts(["[0000::0001]:1200"]),
    [{ host: "::1", port: 1200, protocol: null }],
  );
  assert.deepEqual(
    parseAllowedPrivateHosts(["[::1]"]),
    [{ host: "::1", port: null, protocol: null }],
  );
  assert.deepEqual(
    parseAllowedPrivateHosts(["2851995671"]),
    [{ host: "169.254.0.23", port: null, protocol: null }],
  );
  // 显式端口必须保留精确约束。
  assert.deepEqual(
    parseAllowedPrivateHosts(["127.0.0.1:80"]),
    [{ host: "127.0.0.1", port: 80, protocol: null }],
  );

  assert.equal(isAlwaysBlockedAddress("ff02::1"), true);
  assert.equal(isAlwaysBlockedAddress("0:0:0:0:0:0:0:0"), true);
  assert.equal(isAlwaysBlockedAddress("0:0:0:0:0:ffff:169.254.0.23"), true);
  assert.equal(isPrivateAddress("0:0:0:0:0:0:0:1"), true);
  // "1.2.3." 的末段为空，不能被 Number("") === 0 误判为公网。
  assert.equal(isBlockedAddress("1.2.3."), true);
  assert.equal(isBlockedAddress("010.0.0.1"), true);
  assert.equal(isBlockedAddress("8.8.8.8"), false);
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

test("stripHtml 保留安全超链接与段落换行，拒绝危险协议与脚本", () => {
  const html = [
    "<p>今晚的舞台<br>灯光很暖</p>",
    '<p>详情见 <a href="https://example.com/live?a=1&amp;b=2" target="_blank">官方直播</a>。</p>',
    '<p><a href="javascript:alert(1)">危险链接</a> 与 <a href="https://user:pass@example.com/x">带凭据</a></p>',
    '<img src=x onerror="alert(1)">',
    "<script>alert(2)</script>",
    "<style>.x{color:red}</style>",
  ].join("");

  const text = stripHtml(html);
  assert.match(text, /今晚的舞台\n灯光很暖/);
  assert.match(text, /\[官方直播\]\(https:\/\/example\.com\/live\?a=1&b=2\)/);
  assert.match(text, /危险链接/);
  assert.doesNotMatch(text, /javascript:/);
  assert.doesNotMatch(text, /user:pass/);
  assert.doesNotMatch(text, /onerror|alert|<script|color:red/i);
  assert.doesNotMatch(text, /\n{3,}/);

  const rss = `<rss><channel><item>
    <title>超链接动态</title>
    <guid>link-1</guid>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
    <description><![CDATA[<p>看这里 <a href="https://example.com/tour">巡演详情</a></p><script>alert(1)</script>]]></description>
  </item></channel></rss>`;
  const [item] = parseFeedDocument(rss, "rss", { now: () => NOW });
  assert.equal(item.textContent, "看这里 [巡演详情](https://example.com/tour)");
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

test("公网订阅源重定向到内网白名单地址仍被拦截，内网源可正常同步", async () => {
  const rss = `<rss><channel><item><title>内网源动态</title><guid>private-1</guid></item></channel></rss>`;

  // 公网源 302 跳内网：即使内网主机在白名单内，也必须按空白名单重新校验。
  const publicFetches = [];
  const publicService = createIdolFeedSyncService({
    store: {
      async ingest() { throw new Error("不应入库"); },
      async updateSourceStatus() { return true; },
    },
    config: {
      idolFeedSyncTimeoutMs: 5000,
      idolFeedAllowedPrivateHosts: ["127.0.0.1:1200"],
    },
    resolver: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url) => {
      publicFetches.push(url);
      return new Response("", {
        status: 302,
        headers: { location: "http://127.0.0.1:1200/feed.xml" },
      });
    },
    now: () => NOW,
    logger: { warn() {} },
  });
  const blocked = await publicService.syncSource({
    id: "source-public",
    idolId: "sulong",
    platform: "weibo",
    format: "rss",
    feedUrl: "https://feeds.example/start.xml",
  });
  assert.equal(blocked.status, "error");
  assert.match(blocked.error, /内网/);
  assert.deepEqual(publicFetches, ["https://feeds.example/start.xml"]);

  // 初始订阅源本身命中白名单时，允许直接访问该内网地址并入库。
  const internalFetches = [];
  const ingested = [];
  const internalService = createIdolFeedSyncService({
    store: {
      async ingest(items) {
        ingested.push(...items);
        return { inserted: items.length, updated: 0, skipped: 0 };
      },
      async updateSourceStatus() { return true; },
    },
    config: {
      idolFeedSyncTimeoutMs: 5000,
      idolFeedAllowedPrivateHosts: ["127.0.0.1:1200"],
    },
    fetchImpl: async (url) => {
      internalFetches.push(url);
      return new Response(rss, { status: 200 });
    },
    now: () => NOW,
    logger: { warn() {} },
  });
  const ok = await internalService.syncSource({
    id: "source-internal",
    idolId: "sulong",
    platform: "weibo",
    format: "rss",
    feedUrl: "http://127.0.0.1:1200/feed.xml",
  });
  assert.equal(ok.status, "ok");
  assert.equal(ok.upserted, 1);
  assert.deepEqual(internalFetches, ["http://127.0.0.1:1200/feed.xml"]);
  assert.equal(ingested.length, 1);
  assert.equal(ingested[0].textContent, "内网源动态");
});

test("内网源经公网再跳回内网会被链式重定向拦截", async () => {
  const fetched = [];
  const service = createIdolFeedSyncService({
    store: {
      async ingest() { throw new Error("不应入库"); },
      async updateSourceStatus() { return true; },
    },
    config: {
      idolFeedSyncTimeoutMs: 5000,
      idolFeedAllowedPrivateHosts: ["127.0.0.1:1200"],
    },
    resolver: async (hostname) => {
      assert.equal(hostname, "feeds.example");
      return [{ address: "8.8.8.8", family: 4 }];
    },
    fetchImpl: async (url) => {
      fetched.push(url);
      if (fetched.length === 1) {
        return new Response("", {
          status: 302,
          headers: { location: "https://feeds.example/next.xml" },
        });
      }
      return new Response("", {
        status: 302,
        headers: { location: "http://127.0.0.1:1200/final.xml" },
      });
    },
    now: () => NOW,
    logger: { warn() {} },
  });

  const result = await service.syncSource({
    id: "source-chain",
    idolId: "sulong",
    platform: "weibo",
    format: "rss",
    feedUrl: "http://127.0.0.1:1200/start.xml",
  });
  assert.equal(result.status, "error");
  assert.match(result.error, /内网/);
  // 第二跳已到公网，第三跳回内网必须被拦截，不能再发起请求。
  assert.deepEqual(fetched, [
    "http://127.0.0.1:1200/start.xml",
    "https://feeds.example/next.xml",
  ]);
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
    duplicates: 0,
    filteredOld: 0,
  });
  assert.equal(ingested[0].items[0].idolId, "sulong");
  assert.equal(ingested[0].items[0].platform, "weibo");
  assert.match(ingested[0].items[0].media[0].url, /img-proxy\.example\.com/);
  assert.equal(ingested[0].options.sourceKind, "rss");
  assert.equal(ingested[0].options.sourceId, "source-1", "同步必须把动态归属写回订阅源");
  assert.equal(ingested[0].options.skipExisting, true, "订阅源同步必须跳过已入库动态");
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
        return {
          inserted: 0,
          updated: 0,
          skipped: 1,
          duplicates: 0,
          failed: 1,
          firstError: "动态平台不合法",
        };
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
  assert.equal(result.skipped, 10, "超出单次上限的条目应计入跳过");
  assert.equal(ingested.length, 50);
  assert.equal(ingested[0].externalPostId, "bulk-0");
  assert.equal(ingested[49].externalPostId, "bulk-49");
});

test("同步只保留最近 30 天内发布的动态", async () => {
  const recentDate = new Date(NOW - 10 * 24 * 60 * 60 * 1000).toUTCString();
  const oldDate = new Date(NOW - 40 * 24 * 60 * 60 * 1000).toUTCString();
  const rss = `<rss><channel>
    <item><title>最近动态</title><guid>recent-1</guid><pubDate>${recentDate}</pubDate></item>
    <item><title>陈旧动态</title><guid>old-1</guid><pubDate>${oldDate}</pubDate></item>
  </channel></rss>`;
  const ingested = [];
  const service = createIdolFeedSyncService({
    store: {
      async ingest(items, options) {
        ingested.push({ items, options });
        return { inserted: items.length, updated: 0, skipped: 0, duplicates: 0, failed: 0 };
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
    id: "source-window",
    idolId: "sulong",
    platform: "weibo",
    format: "rss",
    feedUrl: "https://feeds.example/rss.xml",
  });

  assert.equal(result.status, "ok");
  assert.equal(result.fetched, 2);
  assert.equal(result.upserted, 1);
  assert.equal(result.filteredOld, 1);
  assert.equal(result.skipped, 1);
  assert.equal(ingested.length, 1);
  assert.deepEqual(
    ingested[0].items.map((item) => item.externalPostId),
    ["recent-1"],
  );
});

test("youtube / bilibili 视频订阅源不受 30 天窗口过滤，仍按发布时间倒序入库", async () => {
  const day = 24 * 60 * 60 * 1000;
  const oldDate = new Date(NOW - 90 * day).toUTCString();
  const recentDate = new Date(NOW - 2 * day).toUTCString();
  const rss = `<rss><channel>
    <item><title>九十天前的视频</title><guid>video-old</guid><pubDate>${oldDate}</pubDate></item>
    <item><title>两天前的视频</title><guid>video-new</guid><pubDate>${recentDate}</pubDate></item>
  </channel></rss>`;

  for (const platform of ["youtube", "bilibili"]) {
    const ingested = [];
    const service = createIdolFeedSyncService({
      store: {
        async ingest(items) {
          ingested.push(items);
          return { inserted: items.length, updated: 0, skipped: 0, duplicates: 0, failed: 0 };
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
      id: `source-video-${platform}`,
      idolId: "sulong",
      platform,
      format: "rss",
      feedUrl: "https://feeds.example/videos.xml",
    });

    assert.equal(result.status, "ok", platform);
    assert.equal(result.fetched, 2, platform);
    assert.equal(result.filteredOld, 0, `${platform} 不应按 30 天窗口过滤`);
    assert.equal(result.upserted, 2, platform);
    assert.equal(result.skipped, 0, platform);
    assert.deepEqual(
      ingested[0].map((item) => item.externalPostId),
      ["video-new", "video-old"],
      `${platform} 入库顺序应为发布时间倒序`,
    );
  }
});

test("同步会跳过同一批次内重复的动态", async () => {
  const date = new Date(NOW - 5 * 24 * 60 * 60 * 1000).toUTCString();
  const itemXml = `<item>
    <title>重复动态</title>
    <guid>dup-1</guid>
    <pubDate>${date}</pubDate>
  </item>`;
  const rss = `<rss><channel>${itemXml}${itemXml}</channel></rss>`;
  const ingested = [];
  const service = createIdolFeedSyncService({
    store: {
      async ingest(items) {
        ingested.push(items);
        return { inserted: items.length, updated: 0, skipped: 0, duplicates: 0, failed: 0 };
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
    id: "source-dup",
    idolId: "sulong",
    platform: "weibo",
    format: "rss",
    feedUrl: "https://feeds.example/rss.xml",
  });

  assert.equal(result.status, "ok");
  assert.equal(result.fetched, 2);
  assert.equal(result.upserted, 1);
  assert.equal(result.duplicates, 1);
  assert.equal(result.skipped, 1);
  assert.equal(ingested[0].length, 1);
});

test("缺少 guid/link 的动态使用内容指纹生成稳定编号", () => {
  const rss = `<rss><channel><item>
    <title>无编号动态</title>
    <description>同样的正文</description>
  </item></channel></rss>`;
  const [first] = parseFeedDocument(rss, "rss", { now: () => NOW });
  const [second] = parseFeedDocument(rss, "rss", { now: () => NOW + 60_000 });
  assert.match(first.externalPostId, /^rss-/);
  assert.equal(first.externalPostId, second.externalPostId, "重复解析必须得到相同编号");

  const json = JSON.stringify({
    items: [
      { content_text: "无编号正文 A" },
      { content_text: "无编号正文 B" },
    ],
  });
  const [a, b] = parseFeedDocument(json, "json", { now: () => NOW });
  assert.match(a.externalPostId, /^json-/);
  assert.notEqual(a.externalPostId, b.externalPostId, "同一批次的无编号条目不能互相覆盖");
});

test("微博双井号话题不会把 Markdown 链接尾巴误解析成脏标签", () => {
  const rss = `<rss><channel><item>
    <title>话题动态</title>
    <guid>wb-tag-1</guid>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
    <description><![CDATA[
      <p><a href="https://m.weibo.cn/search?containerid=100103type%3D1%26q%3DMLB">#MLB由我燃场限时空间#</a> 今晚舞台见</p>
    ]]></description>
  </item></channel></rss>`;

  const [item] = parseFeedDocument(rss, "rss", { now: () => NOW });
  assert.deepEqual(item.hashtags, ["MLB由我燃场限时空间"]);
  assert.equal(
    item.hashtags.some((tag) => tag.includes("://") || /^[\]()]/.test(tag)),
    false,
    "不得解析出 ](https://m.weibo.cn/sea 这类脏标签",
  );
});

test("裸 URL 中的 #anchor 不会被误提取为话题", () => {
  const rss = `<rss><channel><item>
    <title>裸链动态</title>
    <guid>wb-tag-2</guid>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
    <description><![CDATA[<p>详情见 https://example.com/page#section 与 #正常话题#</p>]]></description>
  </item></channel></rss>`;

  const [item] = parseFeedDocument(rss, "rss", { now: () => NOW });
  assert.deepEqual(item.hashtags, ["正常话题"]);
});

test("裸链紧贴中文标点时会停止扫描，后续 #话题# 不被吞掉", () => {
  const rss = `<rss><channel><item>
    <title>裸链紧贴话题</title>
    <guid>wb-tag-3</guid>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
    <description><![CDATA[<p>看https://example.com/a#b，一起看#罗曼城#</p>]]></description>
  </item></channel></rss>`;

  const [item] = parseFeedDocument(rss, "rss", { now: () => NOW });
  assert.deepEqual(item.hashtags, ["罗曼城"]);
  assert.equal(item.hashtags.includes("b，一起看"), false, "URL 锚点不得吞掉后续中文与话题");
});

test("RSSHub 微博视频提取真实 poster 封面与视频页链接，过滤摄像机小图标并剥离 video 兜底文案", () => {
  const rss = `<rss version="2.0"><channel><item>
    <title>明日档案 15</title>
    <link>https://weibo.com/1625646585/Rt9jkhNoA</link>
    <guid isPermaLink="false">https://weibo.com/1625646585/Rt9jkhNoA</guid>
    <pubDate>Thu, 26 Nov 2026 04:00:01 GMT</pubDate>
    <description>明日档案 15&lt;br&gt;杭州 六天都见&lt;br&gt;&lt;a href=&quot;https://video.weibo.com/show?fid=1034:5369279072370807&quot;&gt;&lt;span class=&quot;url-icon&quot;&gt;&lt;img style=&quot;width: 1rem;height: 1rem&quot; src=&quot;https://h5.sinaimg.cn/upload/2015/09/25/3/timeline_card_small_video_default.png&quot; referrerpolicy=&quot;no-referrer&quot;&gt;&lt;/span&gt;&lt;span class=&quot;surl-text&quot;&gt;汪苏泷的微博视频&lt;/span&gt;&lt;/a&gt;&lt;video controls=&quot;controls&quot; poster=&quot;https://tvax3.sinaimg.cn/orj480/001M12Wdly1ijeuc4oo8zj60u0140hay02.jpg&quot; style=&quot;width: 100%&quot;&gt;&lt;source src=&quot;https://f.video.weibocdn.com/o0/0xp7XTMmlx08CEvYGbEI01041200gTp60E010.mp4?label=mp4_720p&amp;amp;Expires=1796299745&amp;amp;ssig=abc&quot;&gt;&lt;p&gt;视频无法显示，请前往&lt;a href=&quot;https://video.weibo.com/show?fid=1034%3A5369279072370807&amp;amp;launchid=10000360-page_H5&quot;&gt;微博视频&lt;/a&gt;观看。&lt;/p&gt;&lt;/video&gt;</description>
  </item></channel></rss>`;

  const [item] = parseFeedDocument(rss, "rss", { now: () => NOW });
  assert.equal(item.media.length, 1);
  assert.deepEqual(item.media[0], {
    type: "video",
    url: "https://video.weibo.com/show?fid=1034%3A5369279072370807&launchid=10000360-page_H5",
    thumbUrl: "https://tvax3.sinaimg.cn/orj480/001M12Wdly1ijeuc4oo8zj60u0140hay02.jpg",
  });
  assert.equal(item.media[0].provider, undefined, "会过期且校验 Referer 的微博视频直链不能按 direct 直播入库");
  assert.doesNotMatch(item.textContent, /视频无法显示/);
  assert.match(item.textContent, /明日档案 15/);
});

test("普通 HTML video 与 JSON Feed content_html 支持直连视频与 poster 去重，同时过滤装饰小图标", () => {
  const rss = `<rss version="2.0"><channel><item>
    <title>直连视频</title>
    <guid>direct-vid-1</guid>
    <link>https://example.com/posts/1</link>
    <pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate>
    <description><![CDATA[
      <p>彩排花絮
        <span class="url-icon"><img src="https://h5.sinaimg.cn/upload/2015/09/25/3/timeline_card_small_web_default.png" /></span>
        <img src="https://face.t.sinajs.cn/t4/appstyle/expression/ext/normal/a1/smile.png" />
        <img width="16" height="16" src="https://cdn.example.com/tiny-icon.png" />
      </p>
      <video poster="https://cdn.example.com/poster.jpg">
        <source src="https://cdn.example.com/clip.mp4" type="video/mp4" />
      </video>
      <img src="https://cdn.example.com/poster.jpg" />
      <img width="1080" height="1440" src="https://tvax2.sinaimg.cn/mw2000/real-photo.jpg" />
    ]]></description>
  </item></channel></rss>`;

  const [item] = parseFeedDocument(rss, "rss", { now: () => NOW });
  assert.deepEqual(item.media, [
    {
      type: "video",
      provider: "direct",
      url: "https://cdn.example.com/clip.mp4",
      thumbUrl: "https://cdn.example.com/poster.jpg",
    },
    {
      type: "image",
      url: "https://tvax2.sinaimg.cn/mw2000/real-photo.jpg",
    },
  ]);

  const json = JSON.stringify({
    items: [{
      id: "json-weibo-video",
      url: "https://weibo.com/1625646585/Rt9jkhNoA",
      date_published: "2026-12-01T12:00:00Z",
      content_html: '<p>现场视频</p><video poster="https://tvax3.sinaimg.cn/orj480/cover.jpg"><source src="https://f.video.weibocdn.com/o0/a.mp4?Expires=1&ssig=x"></video>',
    }],
  });
  const [jsonItem] = parseFeedDocument(json, "json", { now: () => NOW });
  assert.deepEqual(jsonItem.media, [{
    type: "video",
    url: "https://weibo.com/1625646585/Rt9jkhNoA",
    thumbUrl: "https://tvax3.sinaimg.cn/orj480/cover.jpg",
  }]);
});

test("多源同步按有界并发执行、保持结果顺序且超时返回可读中文提示", async () => {
  let active = 0;
  let peakActive = 0;
  const sources = [1, 2, 3, 4, 5].map((n) => ({
    id: `src-${n}`,
    idolId: "sulong",
    platform: "weibo",
    format: "rss",
    enabled: true,
    feedUrl: `https://feeds.example/s-${n}.xml`,
  }));
  const rss = (n) => `<rss><channel><item><title>动态 ${n}</title><guid>g-${n}</guid><pubDate>${new Date(NOW - 1000).toUTCString()}</pubDate></item></channel></rss>`;

  const service = createIdolFeedSyncService({
    store: {
      async listSources() {
        return sources;
      },
      async ingest(items) {
        return { inserted: items.length, updated: 0, skipped: 0, duplicates: 0, failed: 0 };
      },
      async updateSourceStatus() {
        return true;
      },
    },
    config: { idolFeedSyncTimeoutMs: 40, idolFeedSyncConcurrency: 3 },
    resolver: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async (url, init) => {
      active += 1;
      peakActive = Math.max(peakActive, active);
      try {
        if (url.includes("s-2.xml")) {
          await new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => {
              reject(new DOMException("aborted", "AbortError"));
            }, { once: true });
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 15));
        const match = url.match(/s-(\d)\.xml/);
        return new Response(rss(match ? match[1] : "0"), { status: 200 });
      } finally {
        active -= 1;
      }
    },
    now: () => NOW,
    logger: { warn() {} },
  });

  const results = await service.sync();
  assert.deepEqual(results.map((r) => r.sourceId), ["src-1", "src-2", "src-3", "src-4", "src-5"]);
  assert.ok(peakActive >= 2 && peakActive <= 3, `并发度应在 2~3 之间，实际峰值 ${peakActive}`);
  assert.equal(results[1].status, "error");
  assert.match(results[1].error, /订阅源请求超时/);
  assert.equal(results[0].status, "ok");
  assert.equal(results[4].status, "ok");
});

test("Apify 订阅源按批合并单次调用，并支持 formats 与 excludeFormats 过滤", async () => {
  const sources = [
    {
      id: "src-wb",
      idolId: "sulong",
      platform: "weibo",
      name: "汪苏泷微博",
      format: "rss",
      enabled: true,
      feedUrl: "https://feeds.example/wb.xml",
    },
    {
      id: "src-ig-1",
      idolId: "pangbao",
      platform: "instagram",
      name: "林俊杰",
      format: "apify",
      enabled: true,
      feedUrl: "https://www.instagram.com/jjlin/",
    },
    {
      id: "src-ig-2",
      idolId: "sulong",
      platform: "instagram",
      name: "汪苏泷",
      format: "apify",
      enabled: true,
      feedUrl: "https://www.instagram.com/silencewang.0917/",
    },
  ];
  const rss = `<rss><channel><item><title>微博新动态</title><guid>wb-1</guid><pubDate>${new Date(NOW - 1000).toUTCString()}</pubDate></item></channel></rss>`;
  const apifyCalls = [];
  const ingested = [];
  const statusUpdates = [];

  const service = createIdolFeedSyncService({
    store: {
      async listSources() { return sources; },
      async getSource(id) { return sources.find((s) => s.id === id) || null; },
      async ingest(items, options) {
        ingested.push({ items, options });
        return { inserted: items.length, updated: 0, skipped: 0, duplicates: 0, failed: 0 };
      },
      async updateSourceStatus(id, status) {
        statusUpdates.push({ id, ...status });
        return true;
      },
    },
    config: { idolFeedSyncTimeoutMs: 5000, apifyToken: "test-apify-token" },
    resolver: async () => [{ address: "8.8.8.8", family: 4 }],
    fetchImpl: async () => new Response(rss, { status: 200 }),
    apifyRunner: async ({ usernames }) => {
      apifyCalls.push(usernames);
      return {
        run: { id: "run-batch", status: "SUCCEEDED", usageTotalUsd: 0.0052 },
        profiles: [
          {
            username: "jjlin",
            fullName: "JJ Lin",
            latestPosts: [{
              id: "ig-1",
              type: "Image",
              timestamp: new Date(NOW - 3600_000).toISOString(),
              caption: "JJ post",
              displayUrl: "https://scontent.cdninstagram.com/v/jj.jpg",
            }],
          },
          {
            username: "silencewang.0917",
            fullName: "Silence Wang",
            latestPosts: [{
              id: "ig-2",
              type: "Image",
              timestamp: new Date(NOW - 7200_000).toISOString(),
              caption: "福州📡",
              displayUrl: "https://scontent.cdninstagram.com/v/sl.jpg",
            }],
          },
        ],
      };
    },
    now: () => NOW,
    logger: { warn() {} },
  });

  // 1) excludeFormats: ["apify"] 只跑 RSS，绝不调用 Apify。
  const rssOnly = await service.sync({ excludeFormats: ["apify"] });
  assert.deepEqual(rssOnly.map((r) => r.sourceId), ["src-wb"]);
  assert.equal(apifyCalls.length, 0);

  // 2) formats: ["apify"] 将两个 IG 源合并进一次 Apify 调用。
  const apifyOnly = await service.sync({ formats: ["apify"] });
  assert.deepEqual(apifyOnly.map((r) => r.sourceId), ["src-ig-1", "src-ig-2"]);
  assert.equal(apifyCalls.length, 1);
  assert.deepEqual(apifyCalls[0], ["jjlin", "silencewang.0917"]);
  assert.equal(apifyOnly[0].status, "ok");
  assert.equal(apifyOnly[0].upserted, 1);
  assert.equal(apifyOnly[1].status, "ok");
  assert.equal(apifyOnly[1].upserted, 1);
  assert.ok(ingested.some((batch) => batch.options.sourceId === "src-ig-2" && batch.options.skipExisting === false));

  // 3) 未配置 APIFY_TOKEN 时给出清晰报错并回写源状态。
  const noTokenService = createIdolFeedSyncService({
    store: {
      async listSources() { return [sources[1]]; },
      async ingest() { throw new Error("不应入库"); },
      async updateSourceStatus(id, status) {
        statusUpdates.push({ id, ...status });
        return true;
      },
    },
    config: { idolFeedSyncTimeoutMs: 5000 },
    fetchImpl: async () => new Response("", { status: 200 }),
    now: () => NOW,
    logger: { warn() {} },
  });
  const missingTokenRes = await noTokenService.sync({ formats: ["apify"] });
  assert.equal(missingTokenRes[0].status, "error");
  assert.match(missingTokenRes[0].error, /APIFY_TOKEN/);
});
