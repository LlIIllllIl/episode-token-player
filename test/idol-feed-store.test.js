"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  computePostId,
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
    sourceId: null,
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
        // INSERT IGNORE 命中已有行时不会改写原记录，模拟真实 MySQL 语义。
        if (affectedRows === 0 && posts.has(params[0])) {
          return [{ affectedRows }, []];
        }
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
          sourceId: params[17],
          publishedAt: params[18],
          fetchedAt: params[19],
          createdAt: params[20],
          updatedAt: params[21],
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
      if (/SELECT[\s\S]*FROM idol_feed_sources\s+WHERE idol_id = \? AND platform = \? AND feed_url = \?/.test(sql)) {
        const row = [...sources.values()].find(
          (source) => source.idolId === params[0]
            && source.platform === params[1]
            && source.feedUrl === params[2],
        );
        return [row ? [row] : [], []];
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
      if (/UPDATE idol_feed_posts SET source_id = \?/.test(sql)) {
        const row = posts.get(params[1]);
        // 只认领迁移前由 RSS 写入的无归属动态，手动/Webhook 动态必须保持原样。
        if (!row || row.sourceId || !/source_kind = 'rss'/.test(sql) || row.sourceKind !== "rss") {
          return [{ affectedRows: 0 }, []];
        }
        row.sourceId = params[0];
        return [{ affectedRows: 1 }, []];
      }
      if (/UPDATE idol_feed_posts\s+SET text_content = \?, media_json = \?/.test(sql)) {
        const row = posts.get(params[3]);
        const mediaText = typeof row?.mediaJson === "string"
          ? row.mediaJson
          : JSON.stringify(row?.mediaJson ?? []);
        const isBrokenMedia = mediaText === "[]"
          || mediaText.includes("timeline_card_small_")
          || mediaText.includes("face.t.sinajs.cn")
          || mediaText.includes("/emoticon/");
        if (!row || row.sourceKind !== "rss" || !isBrokenMedia) {
          return [{ affectedRows: 0 }, []];
        }
        row.textContent = params[0];
        row.mediaJson = params[1];
        row.updatedAt = params[2];
        return [{ affectedRows: 1 }, []];
      }
      if (/DELETE FROM idol_feed_posts WHERE source_id = \?/.test(sql)) {
        let affectedRows = 0;
        for (const [id, row] of posts) {
          if (row.sourceId === params[0]) {
            posts.delete(id);
            affectedRows += 1;
          }
        }
        return [{ affectedRows }, []];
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
  assert.match(
    listCall.sql,
    /source_id IN \(SELECT id FROM idol_feed_sources WHERE name LIKE \?/,
    "关键词搜索必须覆盖订阅源配置名称",
  );
  assert.equal(
    listCall.params.filter((value) => value === "%罗曼城%").length,
    4,
    "正文、作者、话题与订阅源名称应各绑定一次关键词",
  );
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

test("动态列表批量附带订阅源配置名称，未关联订阅源时保持为空", async () => {
  const rssRow = postRow({
    id: "b".repeat(64),
    sourceKind: "rss",
    sourceId: "source-1",
  });
  const manualRow = postRow({
    id: "c".repeat(64),
    sourceKind: "manual",
    sourceId: null,
  });
  const fake = createFakePool({
    rows: [rssRow, manualRow],
    count: 2,
    sourceRows: [{ id: "source-1", name: "微博 · 汪苏泷工作室" }],
  });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });
  await store.initialize();

  const page = await store.list({ limit: 20 });
  assert.equal(page.items[0].sourceName, "微博 · 汪苏泷工作室", "RSS 动态应展示订阅源名称");
  assert.equal(page.items[1].sourceName, "", "手动 / Webhook 动态不应伪造订阅源名称");
  const sourceCall = fake.calls.find((call) => /FROM idol_feed_sources WHERE id IN/.test(call.sql || ""));
  assert.ok(sourceCall, "应一次批量查询本页命中的订阅源，避免逐条查询");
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

  const insertedId = computePostId("sulong", "instagram", "ig-1");
  assert.equal(await store.removePost(insertedId), true);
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

test("订阅源同步的动态记录归属，删除订阅源时级联清理内容", async () => {
  const fake = createFakePool({ rows: [], count: 0, insertResults: [1] });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });

  const source = await store.upsertSource({
    idolId: "sulong",
    platform: "weibo",
    name: "官方 RSS",
    feedUrl: "https://feeds.example/rss.xml",
    format: "rss",
  });
  assert.match(source.id, /^[a-f0-9]{32}$/, "新建订阅源必须使用随机主键");

  const result = await store.ingest([
    { idolId: "sulong", platform: "weibo", textContent: "订阅动态", externalPostId: "wb-1" },
  ], { sourceKind: "rss", sourceId: source.id, skipExisting: true });
  assert.equal(result.inserted, 1);

  const insertCall = fake.calls.find((call) => /INSERT IGNORE INTO idol_feed_posts/.test(call.sql || ""));
  assert.equal(insertCall.params[17], source.id, "source_id 必须随动态一起写入");
  assert.equal(fake.posts.size, 1);

  assert.deepEqual(await store.removeSource(source.id), { removed: true, removedPosts: 1 });
  assert.equal(fake.posts.size, 0, "删除订阅源必须同步删除它写入的动态");
  assert.equal(fake.sources.has(source.id), false);
});

test("订阅源编辑保持主键稳定，拒绝重复地址与偶像/平台变更", async () => {
  const fake = createFakePool();
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });

  const created = await store.upsertSource({
    idolId: "sulong",
    platform: "weibo",
    name: "官方 RSS",
    feedUrl: "https://feeds.example/a.xml",
    format: "rss",
  });
  assert.match(created.id, /^[a-f0-9]{32}$/);

  await assert.rejects(
    () => store.upsertSource({
      idolId: "sulong",
      platform: "weibo",
      name: "重复地址",
      feedUrl: "https://feeds.example/a.xml",
      format: "rss",
    }),
    /已存在相同订阅地址/,
    "同一偶像与平台下重复的新源必须被拒绝，不能静默覆写",
  );

  await assert.rejects(
    () => store.upsertSource({
      id: "missing-source",
      idolId: "sulong",
      platform: "weibo",
      name: "不存在",
      feedUrl: "https://feeds.example/missing.xml",
      format: "rss",
    }),
    (error) => error.statusCode === 404 && /不存在/.test(error.message),
    "显式传入的 id 必须已存在",
  );

  const renamed = await store.upsertSource({
    id: created.id,
    idolId: "sulong",
    platform: "weibo",
    name: "改名后的源",
    feedUrl: "https://feeds.example/b.xml",
    format: "atom",
  });
  assert.equal(renamed.id, created.id, "编辑不得更换主键");
  assert.equal(renamed.name, "改名后的源");
  assert.equal(renamed.feedUrl, "https://feeds.example/b.xml");
  assert.equal(renamed.format, "atom");

  await assert.rejects(
    () => store.upsertSource({
      id: created.id,
      idolId: "another-idol",
      platform: "weibo",
      name: "改偶像",
      feedUrl: "https://feeds.example/b.xml",
      format: "atom",
    }),
    /切换偶像/,
  );
  await assert.rejects(
    () => store.upsertSource({
      id: created.id,
      idolId: "sulong",
      platform: "x",
      name: "改平台",
      feedUrl: "https://feeds.example/b.xml",
      format: "atom",
    }),
    /切换平台/,
  );

  const other = await store.upsertSource({
    idolId: "sulong",
    platform: "weibo",
    name: "另一个源",
    feedUrl: "https://feeds.example/c.xml",
    format: "rss",
  });
  await assert.rejects(
    () => store.upsertSource({
      id: created.id,
      idolId: "sulong",
      platform: "weibo",
      name: "冲突地址",
      feedUrl: other.feedUrl,
      format: "atom",
    }),
    /已被其他订阅源使用/,
  );

  // 原源改走新地址后，旧地址可以被新源复用，且不会覆盖原源。
  const reused = await store.upsertSource({
    idolId: "sulong",
    platform: "weibo",
    name: "旧地址新源",
    feedUrl: "https://feeds.example/a.xml",
    format: "rss",
  });
  assert.notEqual(reused.id, created.id);
  assert.equal(fake.sources.get(created.id).feedUrl, "https://feeds.example/b.xml");
  assert.equal(fake.sources.get(reused.id).feedUrl, "https://feeds.example/a.xml");
});

test("迁移前的旧动态在再次同步时补记订阅源归属", async () => {
  const legacyId = computePostId("sulong", "weibo", "wb-legacy");
  const fake = createFakePool({
    rows: [postRow({ id: legacyId, platform: "weibo", externalPostId: "wb-legacy", sourceKind: "rss", sourceId: null })],
    insertResults: [0],
  });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });

  const result = await store.ingest([
    { idolId: "sulong", platform: "weibo", textContent: "旧动态", externalPostId: "wb-legacy" },
  ], { sourceKind: "rss", sourceId: "source-1", skipExisting: true });
  assert.equal(result.duplicates, 1);
  assert.equal(fake.posts.get(legacyId).sourceId, "source-1", "命中旧动态时应补记归属");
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
  assert.deepEqual(await store.removeSource("source-1"), { removed: true, removedPosts: 0 });
  assert.deepEqual(await store.removeSource("source-1"), { removed: false, removedPosts: 0 });
});

test("读取动态时过滤历史库中损坏的话题标签", async () => {
  const fake = createFakePool({
    rows: [postRow({
      hashtagsJson: JSON.stringify([
        "罗曼城",
        "](https://m.weibo.cn/sea",
        "https://m.weibo.cn/search",
        "(坏标签",
        "#十万伏特",
      ]),
    })],
  });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });

  const page = await store.list({});
  assert.deepEqual(page.items[0].hashtags, ["罗曼城", "#十万伏特"]);
});

test("旧动态认领只作用于 RSS 动态，不会误认领手动或 Webhook 动态", async () => {
  const manualId = computePostId("sulong", "weibo", "wb-manual");
  const fake = createFakePool({
    rows: [postRow({
      id: manualId,
      platform: "weibo",
      externalPostId: "wb-manual",
      sourceKind: "manual",
      sourceId: null,
    })],
    insertResults: [0],
  });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });

  const result = await store.ingest([
    { idolId: "sulong", platform: "weibo", textContent: "手动动态", externalPostId: "wb-manual" },
  ], { sourceKind: "rss", sourceId: "source-1", skipExisting: true });

  assert.equal(result.duplicates, 1);
  assert.equal(fake.posts.get(manualId).sourceId, null, "非 RSS 动态不得被订阅源认领");
  const claimCall = fake.calls.find((call) => /UPDATE idol_feed_posts SET source_id = \?/.test(call.sql || ""));
  assert.ok(claimCall);
  assert.match(claimCall.sql, /source_kind = 'rss'/);
});

test("读取动态时过滤历史误抓的微博小图标，重同步自动修复历史 RSS 视频动态", async () => {
  const postId = computePostId("sulong", "weibo", "https://weibo.com/1625646585/Rt9jkhNoA");
  const brokenRow = postRow({
    id: postId,
    platform: "weibo",
    externalPostId: "https://weibo.com/1625646585/Rt9jkhNoA",
    sourceKind: "rss",
    sourceId: "source-wb",
    textContent: "明日档案 15\n\n视频无法显示，请前往微博视频观看。",
    mediaJson: JSON.stringify([
      { type: "image", url: "https://h5.sinaimg.cn/upload/2015/09/25/3/timeline_card_small_video_default.png" },
      { type: "image", url: "https://face.t.sinajs.cn/t4/appstyle/expression/ext/normal/a1/smile.png" },
    ]),
  });
  const fake = createFakePool({ rows: [brokenRow], insertResults: [0, 0] });
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });

  // 修复前读取即应隐藏小图标，避免放大显示。
  const before = await store.list({});
  assert.deepEqual(before.items[0].media, []);

  // 再次同步时命中已存在的坏视频动态，自动修复正文与视频封面，并计入 updated。
  const repaired = await store.ingest([{
    idolId: "sulong",
    platform: "weibo",
    externalPostId: "https://weibo.com/1625646585/Rt9jkhNoA",
    textContent: "明日档案 15",
    media: [{
      type: "video",
      url: "https://video.weibo.com/show?fid=1034:5369279072370807",
      thumbUrl: "https://tvax3.sinaimg.cn/orj480/001M12Wdly1ijeuc4oo8zj60u0140hay02.jpg",
    }],
  }], { sourceKind: "rss", sourceId: "source-wb", skipExisting: true });
  assert.equal(repaired.updated, 1);
  assert.equal(repaired.duplicates, 0);
  assert.equal(fake.posts.get(postId).textContent, "明日档案 15");
  assert.deepEqual(JSON.parse(fake.posts.get(postId).mediaJson), [{
    type: "video",
    url: "https://video.weibo.com/show?fid=1034:5369279072370807",
    thumbUrl: "https://tvax3.sinaimg.cn/orj480/001M12Wdly1ijeuc4oo8zj60u0140hay02.jpg",
  }]);

  // 已修复的动态再次同步不会重复改写，回归 duplicates。
  const repeat = await store.ingest([{
    idolId: "sulong",
    platform: "weibo",
    externalPostId: "https://weibo.com/1625646585/Rt9jkhNoA",
    textContent: "明日档案 15",
    media: [{
      type: "video",
      url: "https://video.weibo.com/show?fid=1034:5369279072370807",
      thumbUrl: "https://tvax3.sinaimg.cn/orj480/001M12Wdly1ijeuc4oo8zj60u0140hay02.jpg",
    }],
  }], { sourceKind: "rss", sourceId: "source-wb", skipExisting: true });
  assert.equal(repeat.updated, 0);
  assert.equal(repeat.duplicates, 1);
});

test("订阅源支持 apify 格式：规范化 Instagram 用户名/主页链接并仅允许 instagram 平台", async () => {
  const fake = createFakePool();
  const store = createIdolFeedStore({ pool: fake.pool, now: () => NOW });

  const saved = await store.upsertSource({
    idolId: "sulong",
    platform: "instagram",
    name: "汪苏泷",
    feedUrl: "@silencewang.0917",
    format: "apify",
  });
  assert.equal(saved.format, "apify");
  assert.equal(saved.feedUrl, "https://www.instagram.com/silencewang.0917/");

  // 非 Instagram 平台不允许选择 apify。
  await assert.rejects(
    () => store.upsertSource({
      idolId: "sulong",
      platform: "weibo",
      name: "误选 Apify",
      feedUrl: "silencewang.0917",
      format: "apify",
    }),
    /仅支持 Instagram/,
  );

  // 非公开主页路径（如单帖 /p/...）被拒绝。
  await assert.rejects(
    () => store.upsertSource({
      idolId: "sulong",
      platform: "instagram",
      name: "非法链接",
      feedUrl: "https://www.instagram.com/p/DgaPNMCAFN1/",
      format: "apify",
    }),
    /有效的 Instagram 用户名或公开主页链接/,
  );
});
