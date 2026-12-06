"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  MAX_INGEST_BATCH,
  extractHashtags,
  extractInstagramUsername,
  extractPostMedia,
  mapApifyProfileToPosts,
  normalizeInstagramApifyUrl,
  parseInstagramAccounts,
  pushPostsToIngest,
  resolveIngestEndpoint,
  runApifyInstagramProfiles,
  syncInstagramViaApify,
} = require("../src/server/services/apify-instagram-sync");
const { normalizePostInput } = require("../src/server/services/idol-feed-store");

test("parseInstagramAccounts 解析账号映射、去重并拒绝非法格式", () => {
  assert.deepEqual(
    parseInstagramAccounts("pangbao:@JJLin:林俊杰, pangbao:jfj_productions:JFJ, pangbao:jjlin:重复"),
    [
      { idolId: "pangbao", username: "jjlin", displayName: "林俊杰" },
      { idolId: "pangbao", username: "jfj_productions", displayName: "JFJ" },
    ],
  );
  assert.deepEqual(parseInstagramAccounts("sulong:silencetwang"), [
    { idolId: "sulong", username: "silencetwang", displayName: "" },
  ]);
  assert.deepEqual(parseInstagramAccounts("  "), []);

  assert.throws(() => parseInstagramAccounts("invalid_entry"), /格式不正确/);
  assert.throws(() => parseInstagramAccounts("bad idol:jjlin"), /偶像标识不正确/);
  assert.throws(() => parseInstagramAccounts("pangbao:bad/user"), /Instagram 用户名不正确/);
});

test("extractInstagramUsername 与 normalizeInstagramApifyUrl 规范化用户名与主页链接并拒绝非法路径", () => {
  assert.equal(extractInstagramUsername("silencewang.0917"), "silencewang.0917");
  assert.equal(extractInstagramUsername("@JJLin"), "jjlin");
  assert.equal(extractInstagramUsername("https://www.instagram.com/jfj_productions/?hl=zh-cn"), "jfj_productions");
  assert.equal(extractInstagramUsername("instagram.com/silencewang.0917"), "silencewang.0917");
  assert.equal(
    normalizeInstagramApifyUrl("@silencewang.0917"),
    "https://www.instagram.com/silencewang.0917/",
  );

  assert.equal(extractInstagramUsername("https://www.instagram.com/p/DgaPNMCAFN1/"), "");
  assert.equal(extractInstagramUsername("https://www.instagram.com/stories/jjlin/"), "");
  assert.equal(extractInstagramUsername("https://example.com/jjlin/"), "");
  assert.equal(extractInstagramUsername("..bad"), "");
  assert.equal(normalizeInstagramApifyUrl("https://www.instagram.com/reel/abc/"), "");
});

test("resolveIngestEndpoint 规范化回环与 IPv6 地址", () => {
  assert.equal(resolveIngestEndpoint({ host: "0.0.0.0", port: "18082" }), "http://127.0.0.1:18082/api/idol-feed/ingest");
  assert.equal(resolveIngestEndpoint({ host: "::", port: "3000" }), "http://127.0.0.1:3000/api/idol-feed/ingest");
  assert.equal(resolveIngestEndpoint({ host: "172.17.0.1", port: "18082" }), "http://172.17.0.1:18082/api/idol-feed/ingest");
  assert.equal(resolveIngestEndpoint({ host: "::1", port: "3000" }), "http://[::1]:3000/api/idol-feed/ingest");
});

test("extractPostMedia 正确映射单图、轮播多图（上限 9）、混合视频与直链视频", () => {
  const videoMedia = extractPostMedia({
    type: "Video",
    videoUrl: "https://instagram.fngo4-2.fna.fbcdn.net/o1/v/t2/f2/m86/clip.mp4",
    displayUrl: "https://instagram.fngo4-2.fna.fbcdn.net/v/t51.82787-15/poster.jpg",
    dimensionsWidth: 1215,
    dimensionsHeight: 2160,
    alt: "Reels preview",
  });
  assert.deepEqual(videoMedia, [
    {
      type: "video",
      provider: "direct",
      url: "https://instagram.fngo4-2.fna.fbcdn.net/o1/v/t2/f2/m86/clip.mp4",
      thumbUrl: "https://instagram.fngo4-2.fna.fbcdn.net/v/t51.82787-15/poster.jpg",
      width: 1215,
      height: 2160,
      alt: "Reels preview",
    },
  ]);

  const sidecarChildren = Array.from({ length: 12 }, (_, idx) => ({
    type: idx === 1 ? "Video" : "Image",
    displayUrl: `https://scontent.cdninstagram.com/v/img-${idx}.jpg`,
    ...(idx === 1 ? { videoUrl: `https://scontent.cdninstagram.com/v/vid-${idx}.mp4` } : {}),
    dimensionsWidth: 1080,
    dimensionsHeight: 1350,
  }));
  const sidecarMedia = extractPostMedia({
    type: "Sidecar",
    childPosts: sidecarChildren,
  });
  assert.equal(sidecarMedia.length, 9);
  assert.equal(sidecarMedia[0].type, "image");
  assert.equal(sidecarMedia[1].type, "video");
  assert.equal(sidecarMedia[1].provider, "direct");
  assert.equal(sidecarMedia[1].thumbUrl, "https://scontent.cdninstagram.com/v/img-1.jpg");
});

test("extractHashtags 去重、去 # 并可在缺失 hashtags 数组时从正文兜底提取", () => {
  assert.deepEqual(
    extractHashtags(["#ChromeHearts", "chromehearts", "JJ20"], "ignored #other"),
    ["ChromeHearts", "JJ20"],
  );
  assert.deepEqual(
    extractHashtags([], "LDN ⛓\n\n#chromehearts #london"),
    ["chromehearts", "london"],
  );
});

test("mapApifyProfileToPosts 输出完全通过 idol-feed-store 严格校验，并处理空文案/隐藏赞/时间窗口/置顶", () => {
  const fixedNow = Date.parse("2026-12-06T05:00:00.000Z");
  const profile = {
    username: "jjlin",
    fullName: "JJ Lin",
    profilePicUrlHD: "https://scontent.cdninstagram.com/v/avatar.jpg",
    latestPosts: [
      {
        id: "4042610492487783285",
        type: "Video",
        shortCode: "DgaPNMCAFN1",
        url: "https://www.instagram.com/p/DgaPNMCAFN1/",
        timestamp: "2026-12-01T14:55:19.000Z",
        caption: "Ciao, Como 🇮🇹 #lakecomo",
        hashtags: ["lakecomo"],
        likesCount: -1, // Instagram 隐藏点赞数时会返回 -1
        commentsCount: 579,
        locationName: "Passalacqua Lake Como",
        isPinned: true, // 不应继承置顶
        dimensionsWidth: 1215,
        dimensionsHeight: 2160,
        displayUrl: "https://instagram.fngo4-2.fna.fbcdn.net/v/poster.jpg",
        videoUrl: "https://instagram.fngo4-2.fna.fbcdn.net/v/clip.mp4",
      },
      {
        id: "4041675690600601286",
        type: "Image",
        shortCode: "DgW6qB7lJbG",
        timestamp: "2026-11-30T07:55:09.000Z",
        caption: "",
        alt: "",
        likesCount: 39954,
        commentsCount: 485,
        displayUrl: "https://instagram.fngo4-2.fna.fbcdn.net/v/photo.jpg",
      },
      {
        id: "4000000000000000000",
        type: "Image",
        shortCode: "OldPost123",
        timestamp: "2026-10-01T00:00:00.000Z",
        caption: "超过 30 天的旧动态",
        displayUrl: "https://instagram.fngo4-2.fna.fbcdn.net/v/old.jpg",
      },
    ],
  };

  const mapped = mapApifyProfileToPosts(
    profile,
    { idolId: "pangbao", username: "jjlin", displayName: "林俊杰" },
    { now: () => fixedNow, windowDays: 30 },
  );

  assert.equal(mapped.fetched, 3);
  assert.equal(mapped.filteredOld, 1);
  assert.equal(mapped.items.length, 2);

  const [first, second] = mapped.items;
  assert.equal(first.externalPostId, "4042610492487783285");
  assert.equal(first.authorHandle, "@jjlin");
  assert.equal(first.authorName, "林俊杰");
  assert.equal(first.likeCount, null);
  assert.equal(first.commentCount, 579);
  assert.equal(first.isPinned, false);
  assert.equal(first.locationLabel, "Passalacqua Lake Como");

  assert.equal(second.textContent, "@jjlin 发布了新动态");
  assert.equal(second.originalUrl, "https://www.instagram.com/p/DgW6qB7lJbG/");
  assert.equal(second.likeCount, 39954);

  // 校验所有映射输出均可直接通过后端入库校验
  for (const item of mapped.items) {
    const normalized = normalizePostInput(item, { defaultSourceKind: "webhook" });
    assert.equal(normalized.platform, "instagram");
    assert.equal(normalized.idolId, "pangbao");
    assert.equal(normalized.externalPostId, item.externalPostId);
  }
});

test("runApifyInstagramProfiles 显式关闭 includeAboutSection 并支持轮询直到 SUCCEEDED", async () => {
  const calls = [];
  let pollCount = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body, auth: init.headers.Authorization });
    if (url.includes("/acts/") && init.method === "POST") {
      return {
        ok: true,
        status: 201,
        json: async () => ({ data: { id: "run-123", status: "RUNNING" } }),
      };
    }
    if (url.includes("/actor-runs/run-123")) {
      pollCount += 1;
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            id: "run-123",
            status: pollCount >= 2 ? "SUCCEEDED" : "RUNNING",
            defaultDatasetId: "ds-456",
            usageTotalUsd: 0.0052,
            chargedEventCounts: { profile: 2, "about-account": 0 },
          },
        }),
      };
    }
    if (url.includes("/datasets/ds-456/items")) {
      return {
        ok: true,
        status: 200,
        json: async () => ([{ username: "jjlin", latestPosts: [] }]),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const result = await runApifyInstagramProfiles({
    token: "apify_test_token",
    usernames: ["JJLin", "@jjlin", "jfj_productions"],
    fetchImpl,
    sleepImpl: async () => {},
  });

  assert.equal(result.run.id, "run-123");
  assert.equal(result.run.usageTotalUsd, 0.0052);
  assert.equal(result.profiles.length, 1);
  assert.equal(pollCount, 2);

  const startBody = JSON.parse(calls[0].body);
  assert.deepEqual(startBody, {
    usernames: ["jjlin", "jfj_productions"],
    includeAboutSection: false,
  });
  assert.equal(calls[0].auth, "Bearer apify_test_token");
});

test("pushPostsToIngest 自动按 50 条上限分批推送并编码非 ASCII 口令到 Bearer 头", async () => {
  const sentBatches = [];
  const fetchImpl = async (url, init) => {
    assert.equal(url, "http://127.0.0.1:18082/api/idol-feed/ingest");
    assert.equal(init.headers.Authorization, `Bearer ${encodeURIComponent("中文口令-secret")}`);
    const parsed = JSON.parse(init.body);
    sentBatches.push(parsed.items.length);
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        ok: true,
        inserted: parsed.items.length,
        updated: 0,
        skipped: 0,
        duplicates: 0,
        failed: 0,
      }),
    };
  };

  const items = Array.from({ length: MAX_INGEST_BATCH + 12 }, (_, idx) => ({
    idolId: "pangbao",
    platform: "instagram",
    externalPostId: String(idx + 1),
    textContent: `post ${idx + 1}`,
  }));

  const totals = await pushPostsToIngest({
    endpoint: "http://127.0.0.1:18082/api/idol-feed/ingest",
    ingestToken: "中文口令-secret",
    items,
    fetchImpl,
  });

  assert.deepEqual(sentBatches, [50, 12]);
  assert.equal(totals.batches, 2);
  assert.equal(totals.inserted, 62);
});

test("syncInstagramViaApify 串联拉取、映射、过滤与推送，支持 dryRun", async () => {
  const fixedNow = Date.parse("2026-12-06T05:00:00.000Z");
  let ingestCalls = 0;
  const fetchImpl = async (url, init) => {
    if (url.includes("/acts/")) {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          data: {
            id: "run-999",
            status: "SUCCEEDED",
            defaultDatasetId: "ds-999",
            usageTotalUsd: 0.0026,
          },
        }),
      };
    }
    if (url.includes("/datasets/ds-999/items")) {
      return {
        ok: true,
        status: 200,
        json: async () => ([
          {
            username: "jjlin",
            fullName: "JJ Lin",
            latestPosts: [
              {
                id: "1001",
                type: "Image",
                timestamp: "2026-12-05T10:00:00.000Z",
                caption: "New post",
                displayUrl: "https://scontent.cdninstagram.com/v/1.jpg",
              },
            ],
          },
          {
            username: "jfj_productions",
            fullName: "JFJ",
            latestPosts: [],
          },
        ]),
      };
    }
    if (url.endsWith("/api/idol-feed/ingest")) {
      ingestCalls += 1;
      const body = JSON.parse(init.body);
      assert.equal(body.items.length, 1);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          ok: true,
          inserted: 1,
          updated: 0,
          skipped: 0,
          duplicates: 0,
          failed: 0,
        }),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const dryRes = await syncInstagramViaApify({
    apifyToken: "tok",
    accounts: "pangbao:jjlin:林俊杰,pangbao:jfj_productions:JFJ",
    ingestEndpoint: "http://127.0.0.1:3000/api/idol-feed/ingest",
    ingestToken: "ingest-tok",
    dryRun: true,
    fetchImpl,
    now: () => fixedNow,
  });
  assert.equal(dryRes.ingest.dryRun, true);
  assert.equal(dryRes.ingest.sent, 1);
  assert.equal(ingestCalls, 0);

  const liveRes = await syncInstagramViaApify({
    apifyToken: "tok",
    accounts: "pangbao:jjlin:林俊杰,pangbao:jfj_productions:JFJ",
    ingestEndpoint: "http://127.0.0.1:3000/api/idol-feed/ingest",
    ingestToken: "ingest-tok",
    fetchImpl,
    now: () => fixedNow,
  });
  assert.equal(ingestCalls, 1);
  assert.equal(liveRes.ingest.inserted, 1);
  assert.deepEqual(liveRes.missingUsernames, []);
  assert.deepEqual(liveRes.failedProfiles, []);
});

test("syncInstagramViaApify 识别 Apify 返回的主页级错误（如 not_found）并记入 failedProfiles", async () => {
  const fixedNow = Date.parse("2026-12-06T05:00:00.000Z");
  const fetchImpl = async (url) => {
    if (url.includes("/acts/")) {
      return {
        ok: true,
        status: 201,
        json: async () => ({
          data: { id: "run-err", status: "SUCCEEDED", defaultDatasetId: "ds-err" },
        }),
      };
    }
    if (url.includes("/datasets/ds-err/items")) {
      return {
        ok: true,
        status: 200,
        json: async () => ([
          {
            username: "jjlin",
            fullName: "JJ Lin",
            latestPosts: [
              {
                id: "1001",
                type: "Image",
                timestamp: "2026-12-05T10:00:00.000Z",
                caption: "Valid post",
                displayUrl: "https://scontent.cdninstagram.com/v/1.jpg",
              },
            ],
          },
          {
            username: "silencetwang",
            error: "not_found",
            errorDescription: "Profile does not exist",
          },
        ]),
      };
    }
    if (url.endsWith("/api/idol-feed/ingest")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, inserted: 1, updated: 0, skipped: 0, duplicates: 0, failed: 0 }),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const res = await syncInstagramViaApify({
    apifyToken: "tok",
    accounts: "pangbao:jjlin,sulong:silencetwang",
    ingestEndpoint: "http://127.0.0.1:3000/api/idol-feed/ingest",
    ingestToken: "ingest-tok",
    fetchImpl,
    now: () => fixedNow,
  });

  assert.equal(res.ingest.inserted, 1);
  assert.deepEqual(res.failedProfiles, [
    { username: "silencetwang", error: "Profile does not exist" },
  ]);
  assert.equal(res.accounts[1].status, "error");
});
