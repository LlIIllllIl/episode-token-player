"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIdolFeedStore,
  decodeCursor,
  encodeCursor,
  normalizePostInput,
} = require("../src/server/services/idol-feed-store");

const NOW = 1787443200000;

function postRow(overrides = {}) {
  return {
    id: "a".repeat(64),
    idolId: "sulong",
    platform: "instagram",
    externalPostId: "ig-1",
    authorHandle: "@silencetwang",
    authorName: "汪苏泷",
    authorAvatarUrl: "",
    textContent: "测试动态",
    mediaJson: [],
    hashtagsJson: [],
    originalUrl: "",
    locationLabel: "",
    likeCount: null,
    commentCount: null,
    repostCount: null,
    isPinned: 0,
    sourceKind: "manual",
    publishedAt: NOW,
    fetchedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function createFakePool({
  rows = [postRow()],
  count = 1,
  insertResults = [1],
  sourceRows = [],
  platformColumnRows = [],
} = {}) {
  const calls = [];
  const posts = new Map(rows.map((row) => [row.id, row]));
  const sources = new Map(sourceRows.map((row) => [row.id, row]));
  let insertIndex = 0;

  const pool = {
    calls,
    async query(sql) {
      calls.push({ type: "query", sql });
      if (/information_schema\.COLUMNS/.test(sql)) {
        return [platformColumnRows.map((row) => ({ ...row })), []];
      }
      return [[], []];
    },
    async execute(sql, params = []) {
      calls.push({ type: "execute", sql, params });
      if (/INSERT (?:IGNORE )?INTO idol_feed_posts/.test(sql)) {
        const affectedRows = insertResults[Math.min(insertIndex, insertResults.length - 1)];
        insertIndex += 1;
        const row = postRow({
          id: params[0],
          idolId: params[1],
          platform: params[2],
          externalPostId: params[3],
          authorHandle: params[4],
          authorName: params[5],
          authorAvatarUrl: params[6],
          textContent: params[7],
          mediaJson: params[8],
          hashtagsJson: params[9],
          originalUrl: params[10],
          locationLabel: params[11],
          likeCount: params[12],
          commentCount: params[13],
          repostCount: params[14],
          isPinned: params[15],
          sourceKind: params[16],
          publishedAt: params[17],
          fetchedAt: params[18],
          createdAt: params[19],
          updatedAt: params[20],
        });
        posts.set(row.id, row);
        return [{ affectedRows }, []];
      }
      if (/SELECT[\s\S]*FROM idol_feed_posts WHERE id = \?/.test(sql)) {
        const row = posts.get(params[0]);
        return [row ? [row] : [], []];
      }
      if (/SELECT COUNT\(\*\) AS count FROM idol_feed_posts/.test(sql)) {
        return [[{ count: params.length === 0 ? count : Math.min(count, rows.length) }], []];
      }
      if (/SELECT[\s\S]*FROM idol_feed_posts[\s\S]*LIMIT \d+/.test(sql)) {
        return [rows, []];
      }
      if (/INSERT INTO idol_feed_sources/.test(sql)) {
        const row = {
          id: params[0],
          idolId: params[1],
          platform: params[2],
          name: params[3],
          feedUrl: params[4],
          format: params[5],
          enabled: params[6],
          lastSyncedAt: params[7],
          lastStatus: params[8],
          lastError: params[9],
          createdAt: params[10],
          updatedAt: params[11],
        };
        sources.set(row.id, row);
        return [{ affectedRows: 1 }, []];
      }
      if (/SELECT[\s\S]*FROM idol_feed_sources WHERE id = \?/.test(sql)) {
        const row = sources.get(params[0]);
        return [row ? [row] : [], []];
      }
      if (/SELECT[\s\S]*FROM idol_feed_sources/.test(sql)) {
        return [[...sources.values()], []];
      }
      if (/UPDATE idol_feed_sources/.test(sql)) {
        const row = sources.get(params[4]);
        if (!row) {
          return [{ affectedRows: 0 }, []];
        }
        row.lastSyncedAt = params[0];
        row.lastStatus = params[1];
        row.lastError = params[2];
        row.updatedAt = params[3];
        return [{ affectedRows: 1 }, []];
      }
      if (/DELETE FROM idol_feed_posts/.test(sql)) {
        return [{ affectedRows: posts.delete(params[0]) ? 1 : 0 }, []];
      }
      if (/DELETE FROM idol_feed_sources/.test(sql)) {
        return [{ affectedRows: sources.delete(params[0]) ? 1 : 0 }, []];
      }
      return [[], []];
    },
  };

  return { pool, calls, posts, sources };
}

test("动态输入会生成稳定 64 位编号并清洗媒体与话题", () => {
  const normalized = normalizePostInput({
    idolId: "sulong",
    platform: "instagram",
    textContent: "  今晚的罗曼城  ",
    media: [{ type: "image", url: "https://img.example/a.webp" }],
    hashtags: ["#十万伏特", "十万伏特", "#罗曼城"],
    externalPostId: "ig-1",
    isPinned: true,
  }, { now: () => NOW });

  assert.match(normalized.id, /^[a-f0-9]{64}$/);
  assert.equal(normalized.textContent, "今晚的罗曼城");
  assert.deepEqual(normalized.hashtags, ["十万伏特", "罗曼城"]);
  assert.equal(normalized.media[0].url, "https://img.example/a.webp");
  assert.equal(normalized.isPinned, true);

  const same = normalizePostInput({
    idolId: "sulong",
    platform: "instagram",
    textContent: "今晚的罗曼城",
    externalPostId: "ig-1",
  }, { now: () => NOW });
  assert.equal(same.id, normalized.id);

  assert.throws(
    () => normalizePostInput({
      idolId: "sulong",
      platform: "instagram",
      textContent: "x",
      media: [{ type: "image", url: "javascript:alert(1)" }],
    }),
    /http\/https/,
  );
  assert.throws(
    () => normalizePostInput({ idolId: "sulong", platform: "douyin", textContent: "x" }),
    /平台/,
  );
});

test("五平台与视频媒体通过校验，embedUrl 仅允许白名单地址", () => {
  for (const platform of ["youtube", "bilibili"]) {
    const normalized = normalizePostInput({
      idolId: "sulong",
      platform,
      textContent: "视频动态",
      externalPostId: `${platform}-1`,
    }, { now: () => NOW });
    assert.equal(normalized.platform, platform);
  }

  const video = normalizePostInput({
    idolId: "sulong",
    platform: "youtube",
    textContent: "官方 MV",
    externalPostId: "yt-1",
    media: [{
      type: "video",
      provider: "youtube",
      videoId: "abc12345678",
      url: "https://www.youtube.com/watch?v=abc12345678",
      embedUrl: "https://www.youtube-nocookie.com/embed/abc12345678?rel=0&playsinline=1",
      thumbUrl: "https://i.ytimg.com/vi/abc12345678/hqdefault.jpg",
    }],
  }, { now: () => NOW });
  assert.equal(video.media[0].type, "video");
  assert.equal(video.media[0].provider, "youtube");
  assert.equal(video.media[0].videoId, "abc12345678");
  assert.match(video.media[0].embedUrl, /^https:\/\/www\.youtube-nocookie\.com\/embed\//);

  assert.throws(
    () => normalizePostInput({
      idolId: "sulong",
      platform: "bilibili",
      textContent: "坏视频",
      media: [{ type: "video", provider: "bilibili", url: "https://www.bilibili.com/video/BV1xx411c7mD", embedUrl: "https://evil.example/embed/BV1xx411c7mD" }],
    }),
    /白名单/,
  );
  assert.throws(
    () => normalizePostInput({
      idolId: "sulong",
      platform: "youtube",
      textContent: "坏平台",
      media: [{ type: "video", provider: "douyin", url: "https://example.com/a.mp4" }],
    }),
    /视频平台/,
  );
  assert.throws(
    () => normalizePostInput({ idolId: "sulong", platform: "douyin", textContent: "x" }),
    /平台/,
  );
});

test("存量表 platform ENUM 缺少新平台时自动迁移，已含新平台则不重复 DDL", async () => {
  const fake = createFakePool({
    platformColumnRows: [
      { tableName: "idol_feed_posts", columnType: "enum('instagram','x','weibo')" },
      { tableName: "idol_feed_sources", columnType: "enum('instagram','x','weibo','youtube','bilibili')" },
    ],
  });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });
  await store.initialize();

  const postAlter = fake.calls.filter((call) => /ALTER TABLE idol_feed_posts[\s\S]*MODIFY COLUMN platform/.test(call.sql || ""));
  assert.equal(postAlter.length, 1);
  assert.match(postAlter[0].sql, /ENUM\('instagram', 'x', 'weibo', 'youtube', 'bilibili'\) NOT NULL/);
  assert.equal(
    fake.calls.some((call) => /ALTER TABLE idol_feed_sources[\s\S]*MODIFY COLUMN platform/.test(call.sql || "")),
    false,
  );

  const createPost = fake.calls.find((call) => /CREATE TABLE IF NOT EXISTS idol_feed_posts/.test(call.sql || ""));
  assert.match(createPost.sql, /platform ENUM\('instagram', 'x', 'weibo', 'youtube', 'bilibili'\) NOT NULL/);

  const complete = createFakePool({
    platformColumnRows: [
      { tableName: "idol_feed_posts", columnType: "enum('instagram','x','weibo','youtube','bilibili')" },
      { tableName: "idol_feed_sources", columnType: "enum('instagram','x','weibo','youtube','bilibili')" },
    ],
  });
  await createIdolFeedStore({ pool: complete.pool, now: () => NOW }).initialize();
  assert.equal(complete.calls.some((call) => /MODIFY COLUMN platform/.test(call.sql || "")), false);
});

test("游标分页编码可逆，非法游标返回 400", () => {
  const cursor = encodeCursor({ isPinned: true, publishedAt: NOW, id: "b".repeat(64) });
  assert.deepEqual(decodeCursor(cursor), { pinned: 1, publishedAt: NOW, id: "b".repeat(64) });
  assert.throws(() => decodeCursor("not-a-cursor"), /游标/);
});

test("动态仓库初始化两张表并按偶像、平台、关键词与游标查询", async () => {
  const fake = createFakePool();
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });
  await store.initialize();

  const cursor = encodeCursor({ isPinned: 0, publishedAt: NOW, id: "c".repeat(64) });
  const page = await store.list({
    idolId: "sulong",
    platform: "weibo",
    q: "罗曼城",
    cursor,
    limit: 999,
  });

  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].textContent, "测试动态");
  assert.equal(page.nextCursor, null);
  assert.equal(page.totalStored, 1);

  const listCall = fake.calls.find((call) => /FROM idol_feed_posts[\s\S]*LIMIT \d+/.test(call.sql || ""));
  assert.ok(listCall);
  assert.match(listCall.sql, /idol_id = \?/);
  assert.match(listCall.sql, /platform = \?/);
  assert.match(listCall.sql, /text_content LIKE/);
  assert.match(listCall.sql, /is_pinned < \?/);
  assert.match(listCall.sql, /LIMIT 51\b/, "多取一条判断 hasMore");
  assert.doesNotMatch(listCall.sql, /LIMIT \?/, "LIMIT 必须内联整数，避免 mysql2 将参数编码为 DOUBLE");
  assert.equal(listCall.params.includes(51), false, "limit 不应进入绑定参数");
  const countCall = fake.calls.find((call) => /SELECT COUNT\(\*\) AS count FROM idol_feed_posts/.test(call.sql || ""));
  assert.ok(countCall);
  assert.equal(countCall.params.length, 0, "totalStored 必须是全库计数，不受筛选条件影响");
  assert.ok(fake.calls.some((call) => /CREATE TABLE IF NOT EXISTS idol_feed_posts/.test(call.sql || "")));
  assert.ok(fake.calls.some((call) => /CREATE TABLE IF NOT EXISTS idol_feed_sources/.test(call.sql || "")));
});

test("分页只在确实存在下一页时返回游标", async () => {
  const rows = Array.from({ length: 21 }, (_, index) => postRow({
    id: String(index).padStart(64, "0"),
    publishedAt: NOW - index,
  }));
  const fake = createFakePool({ rows, count: rows.length });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });
  await store.initialize();

  const first = await store.list({ limit: 20 });
  assert.equal(first.items.length, 20);
  assert.ok(first.nextCursor, "21 条数据应返回下一页游标");

  const exactRows = rows.slice(0, 20);
  const exactFake = createFakePool({ rows: exactRows, count: exactRows.length });
  const exactStore = createIdolFeedStore({ pool: exactFake.pool, now: () => NOW });
  await exactStore.initialize();
  const exact = await exactStore.list({ limit: 20 });
  assert.equal(exact.items.length, 20);
  assert.equal(exact.nextCursor, null, "刚好整页时不应再发空请求");
});

test("动态批量入库区分新增、更新与跳过，并支持删除", async (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  const fake = createFakePool({ insertResults: [1, 2, 0] });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });

  const result = await store.ingest([
    { idolId: "sulong", platform: "instagram", textContent: "第一条", externalPostId: "ig-1" },
    { idolId: "sulong", platform: "instagram", textContent: "第二条", externalPostId: "ig-2" },
    { idolId: "sulong", platform: "instagram", textContent: "第三条", externalPostId: "ig-3" },
    { idolId: "sulong", platform: "bad", textContent: "非法" },
  ]);
  assert.equal(result.inserted, 1);
  assert.equal(result.updated, 1);
  assert.equal(result.duplicates, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.skipped, 2);
  assert.match(result.firstError, /动态平台/);
  assert.equal(warn.mock.callCount(), 1);

  const updateSql = fake.calls.find((call) => /INSERT INTO idol_feed_posts/.test(call.sql || ""));
  assert.match(updateSql.sql, /text_content = VALUES\(text_content\)/, "默认入库仍允许更新已有动态");
  assert.doesNotMatch(updateSql.sql, /INSERT IGNORE/, "skipExisting=false 必须保留 upsert 语义");

  const post = await store.upsertPost({
    idolId: "sulong",
    platform: "weibo",
    textContent: "单条手动动态",
    externalPostId: "wb-1",
  });
  assert.equal(post.textContent, "单条手动动态");
  assert.equal(await store.removePost(post.id), true);
  await assert.rejects(() => store.removePost("bad-id"), /动态编号/);
});

test("skipExisting 批量入库不改写已有动态，重复条目计入 duplicates", async () => {
  const fake = createFakePool({ insertResults: [1, 0] });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });

  const result = await store.ingest([
    { idolId: "sulong", platform: "instagram", textContent: "新动态", externalPostId: "ig-new" },
    { idolId: "sulong", platform: "instagram", textContent: "旧动态", externalPostId: "ig-old" },
  ], { skipExisting: true });

  assert.deepEqual(result, {
    inserted: 1,
    updated: 0,
    skipped: 1,
    duplicates: 1,
    failed: 0,
  });

  const insertCalls = fake.calls.filter((call) => /INSERT (?:IGNORE )?INTO idol_feed_posts/.test(call.sql || ""));
  assert.equal(insertCalls.length, 2);
  for (const call of insertCalls) {
    assert.match(call.sql, /INSERT IGNORE INTO idol_feed_posts/);
    assert.doesNotMatch(call.sql, /ON DUPLICATE KEY UPDATE/);
    assert.doesNotMatch(call.sql, /text_content = VALUES/);
  }
});

test("订阅源仓库按白名单放行内网 RSS，未命中仍拒绝", async () => {
  const fake = createFakePool();
  const store = createIdolFeedStore({
    pool: fake.pool,
    now: () => NOW,
    allowedPrivateHosts: ["127.0.0.1:1200"],
  });

  const saved = await store.upsertSource({
    idolId: "sulong",
    platform: "weibo",
    name: "自建 RSS",
    feedUrl: "http://127.0.0.1:1200/feed.xml",
    format: "rss",
  });
  assert.equal(saved.feedUrl, "http://127.0.0.1:1200/feed.xml");
  assert.ok(fake.sources.has(saved.id));

  await assert.rejects(
    () => store.upsertSource({
      idolId: "sulong",
      platform: "weibo",
      name: "端口不符",
      feedUrl: "http://127.0.0.1:3306/feed.xml",
      format: "rss",
    }),
    /内网|白名单/,
  );
});

test("订阅源配置执行 SSRF 校验并支持状态写回", async () => {
  const fake = createFakePool({
    sourceRows: [{
      id: "source-1",
      idolId: "sulong",
      platform: "instagram",
      name: "测试源",
      feedUrl: "https://feeds.example/rss.xml",
      format: "rss",
      enabled: 1,
      lastSyncedAt: null,
      lastStatus: "idle",
      lastError: "",
      createdAt: NOW,
      updatedAt: NOW,
    }],
  });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });

  await assert.rejects(
    () => store.upsertSource({
      idolId: "sulong",
      platform: "x",
      name: "坏源",
      feedUrl: "http://127.0.0.1/feed.xml",
      format: "rss",
    }),
    /内网|本机/,
  );
  await assert.rejects(
    () => store.upsertSource({
      idolId: "sulong",
      platform: "x",
      name: "坏源",
      feedUrl: "file:///etc/passwd",
      format: "rss",
    }),
    /http\/https/,
  );

  const sources = await store.listSources();
  assert.equal(sources.length, 1);
  assert.equal(sources[0].lastSyncedAt, null);

  assert.equal(await store.updateSourceStatus("source-1", {
    lastSyncedAt: NOW,
    lastStatus: "ok",
    lastError: "",
  }), true);
  assert.equal(fake.sources.get("source-1").lastStatus, "ok");
  assert.equal(await store.removeSource("source-1"), true);
});
